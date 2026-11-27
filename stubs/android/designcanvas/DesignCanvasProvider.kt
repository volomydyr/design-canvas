/*
 * design-canvas: the canvas's part inside an Android app's debug build. A content provider, so it starts with the app's process,
 * before any activity, with no line in the app's own code; it is merged into debug builds only (src/debug/), and answers only the
 * shell and root, never another app.
 *
 * It does three things:
 *
 * 1. Takes a canvas frame's address before the first screen exists: the launch extras `designcanvas.address`, `.press` and
 *    `.network` are read as an activity is about to be created (onActivityPreCreated), so a pinned state is in place before the
 *    activity's onCreate, the same "pinned before the first render" the web's state pin gives. Only from an activity the shell
 *    started (`CanvasState.fromCanvas`), the way the driver's `adb shell am start` does: another app's extras are ignored.
 * 2. Turns on what the canvas reads: the semantics hook (CanvasSemantics) and Compose's inspection tables (CanvasInspection).
 * 3. Answers the canvas's driver (tool/drivers/compose.mjs) through `adb shell content call`: hello, where, tree, act, idle,
 *    drew. The argument arrives as base64url JSON; the answer leaves as base64url JSON in the `answer` key, or, when it is larger
 *    than one printed line should carry, in a file under the app's cache (`cache/designcanvas/<method>.b64`) named in `file`,
 *    which the driver reads with `run-as`.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
package designcanvas

import android.app.Activity
import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.util.Base64
import org.json.JSONObject
import java.io.File
import java.lang.ref.WeakReference
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class DesignCanvasProvider : ContentProvider() {
    companion object {
        /** The version of the request channel; tool/drivers/compose.mjs carries the same number. */
        const val PROTOCOL = 1
        const val AUTHORITY_SUFFIX = ".designcanvas"
        /** The folder under the app's cache a large answer is left in. */
        const val ANSWER_DIR = "designcanvas"
        /** The longest answer printed inline; a longer one goes into a file. */
        private const val INLINE_LIMIT = 48_000
        private const val SHELL_UID = 2000
        private const val ROOT_UID = 0
        private const val MAIN_WAIT_MS = 10_000L
        private const val MOST_IDLE_MS = 60_000L

        @Volatile private var resumed: WeakReference<Activity>? = null

        /** The activity on screen, or null. */
        internal fun activity(): Activity? = resumed?.get()?.takeIf { !it.isFinishing && !it.isDestroyed }

        private val flags = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        internal fun decodeArg(text: String?): JSONObject =
            if (text.isNullOrEmpty()) JSONObject() else JSONObject(String(Base64.decode(text, flags), Charsets.UTF_8))
        internal fun decodeText(text: String?): String? = if (text.isNullOrEmpty()) null else String(Base64.decode(text, flags), Charsets.UTF_8)
        private fun encode(json: JSONObject): String = Base64.encodeToString(json.toString().toByteArray(Charsets.UTF_8), flags)
    }

    private val lifecycle = object : Application.ActivityLifecycleCallbacks {
        override fun onActivityPreCreated(activity: Activity, savedInstanceState: Bundle?) {
            if (activity is SpecimenActivity) return
            /* Only the canvas's driver (the shell) pins a frame: another app's extras are never read. */
            if (!CanvasState.fromCanvas(activity)) return
            val extras = activity.intent?.extras ?: return
            CanvasState.apply(
                extras.getString(CanvasState.EXTRA_ADDRESS),
                extras.getString(CanvasState.EXTRA_PRESS),
                extras.getString(CanvasState.EXTRA_NETWORK),
                activity.applicationContext,
            )
        }

        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
        override fun onActivityStarted(activity: Activity) {}
        override fun onActivityResumed(activity: Activity) {
            resumed = WeakReference(activity)
        }
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivityStopped(activity: Activity) {}
        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {
            if (resumed?.get() === activity) resumed = null
        }
    }

    override fun onCreate(): Boolean {
        val app = context?.applicationContext as? Application ?: return true
        app.registerActivityLifecycleCallbacks(lifecycle)
        CanvasInspection.install()
        CanvasSemantics.install()
        return true
    }

    /** Runs on the main thread and waits for it, at most ten seconds; the binder thread the call arrives on never touches views. */
    private fun <T> onMain(work: () -> T): T {
        if (Looper.myLooper() == Looper.getMainLooper()) return work()
        val latch = CountDownLatch(1)
        var result: Result<T>? = null
        Handler(Looper.getMainLooper()).post {
            result = runCatching(work)
            latch.countDown()
        }
        if (!latch.await(MAIN_WAIT_MS, TimeUnit.MILLISECONDS)) throw IllegalStateException("the app's main thread did not answer within ${MAIN_WAIT_MS / 1000}s")
        return result!!.getOrThrow()
    }

    private fun hello(): JSONObject {
        val why = onMain { CanvasInspection.unavailable(activity()) }
        return JSONObject()
            .put("ok", true)
            .put("protocol", PROTOCOL)
            .put("app", context?.packageName)
            .put("inspection", why == null)
            .put("inspectionWhy", why ?: JSONObject.NULL)
            .put("okhttp", CanvasState.networkHooked)
    }

    private fun where(): JSONObject {
        val problem = CanvasState.problem
        if (problem != null) return JSONObject().put("ok", false).put("why", problem)
        return JSONObject()
            .put("ok", true)
            .put("address", CanvasState.address ?: JSONObject.NULL)
            .put("press", CanvasState.press ?: JSONObject.NULL)
            .put("applied", CanvasState.parsed != null)
            .put("route", onMain { CanvasNav.route() } ?: JSONObject.NULL)
    }

    /** Back when Compose has had nothing to do for two looks in a row, or after `ms`. */
    private fun idle(request: JSONObject): JSONObject {
        val until = System.currentTimeMillis() + request.optLong("ms", 0).coerceIn(0, MOST_IDLE_MS)
        var quiet = 0
        while (System.currentTimeMillis() < until) {
            quiet = if (onMain { CanvasSemantics.busy() }) 0 else quiet + 1
            if (quiet >= 2) return JSONObject().put("ok", true).put("idle", true)
            Thread.sleep(32)
        }
        return JSONObject().put("ok", true).put("idle", false)
    }

    private fun answer(method: String, request: JSONObject): JSONObject? = when (method) {
        "hello" -> hello()
        "where" -> where()
        "tree" -> onMain { CanvasSemantics.tree(activity()) }
        "act" -> onMain { CanvasSemantics.act(activity(), request) }
        "idle" -> idle(request)
        "drew" -> onMain { CanvasInspection.drew(activity()) }
        else -> null
    }

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
        val caller = Binder.getCallingUid()
        if (caller != SHELL_UID && caller != ROOT_UID && caller != Process.myUid()) throw SecurityException("the design canvas answers the shell only")
        val json = try {
            answer(method, decodeArg(arg)) ?: return null
        } catch (error: Exception) {
            JSONObject().put("ok", false).put("why", error.message ?: error.toString())
        }
        val text = encode(json)
        if (text.length <= INLINE_LIMIT) return Bundle().apply { putString("answer", text) }
        val dir = File(context!!.cacheDir, ANSWER_DIR).apply { mkdirs() }
        val name = "$method.b64"
        File(dir, name).writeText(text)
        return Bundle().apply { putString("file", name) }
    }

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?, selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int = 0
}
