/*
 * design-canvas: what a canvas frame asked this app for, held for the whole process: the address (a route with its pinned state,
 * an option, or the Design System), the press count of the Open that started it, and the frame's network rules. Filled before
 * the first activity is created (DesignCanvasProvider reads the launch extras), or by the specimen activity from its link.
 *
 * Read from the app's own code through two calls, each one local line marked `design-canvas:local` that never reaches a commit:
 *
 *   canvasStateId()      the pinned state's id, or null for every real user
 *   CanvasNav.bind(...)  beside the app's navController, so a frame's route is navigated to once the graph exists
 *
 * The project's states, options and Design System cells live in files the canvas writes next to the app's (design-canvas/project
 * and design-canvas/generated/android, added to the debug source set by one local Gradle line). They are found by name at run
 * time, so these files compile in an app that has none of them yet.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
package designcanvas

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.Composable
import org.json.JSONArray

/** The project's pinned states (design-canvas/project/CanvasStates.kt, `object CanvasStates`): what each one sets before a screen. */
interface CanvasStateSource {
    val states: Map<String, (Context) -> Unit>
}

/** An exploration option's label and note, as the option file declares them; pros and cons when the question map asks for notes. */
class OptionInfo(val label: String, val note: String? = null, val pros: String? = null, val cons: String? = null)

/** One option: its info and each of its states, drawn with the real screen's props. */
class CanvasOption(val info: OptionInfo, val states: Map<String, @Composable (Map<String, Any?>) -> Unit>)

/** Every option of every question (generated/android/Explore.kt, `object CanvasExplore`), by `<canvas>/<question>/<option>`. */
interface CanvasOptionSource {
    val options: Map<String, CanvasOption>
}

/** One Design System cell: a part's variant in one state, drawn alone. */
class CanvasCell(val set: String, val variant: String, val state: String, val draw: @Composable () -> Unit)

/** The Design System's cells and the app's theme around them (generated/android/System.kt, `object CanvasSystem`). */
interface CanvasSystemSource {
    val cells: List<CanvasCell>

    @Composable
    fun Theme(content: @Composable () -> Unit)
}

/** The project's files, found by class name: none of them has to exist for the app to build. */
internal object CanvasRegistry {
    val states: CanvasStateSource? by lazy { load<CanvasStateSource>("designcanvas.project.CanvasStates") }
    val options: CanvasOptionSource? by lazy { load<CanvasOptionSource>("designcanvas.generated.CanvasExplore") }
    val system: CanvasSystemSource? by lazy { load<CanvasSystemSource>("designcanvas.generated.CanvasSystem") }

    private inline fun <reified T> load(name: String): T? =
        try {
            Class.forName(name).getField("INSTANCE").get(null) as? T
        } catch (error: ReflectiveOperationException) {
            null
        } catch (error: LinkageError) {
            null
        }
}

object CanvasState {
    /** The launch extras' names, the same as LAUNCH.android in tool/drivers/contract.mjs. */
    const val EXTRA_ADDRESS = "designcanvas.address"
    const val EXTRA_PRESS = "designcanvas.press"
    const val EXTRA_NETWORK = "designcanvas.network"
    /** The package Android names as the starter of an `adb shell am start`, which is how the canvas's driver opens the app. */
    const val SHELL_PACKAGE = "com.android.shell"

    /**
     * Whether the canvas's driver started this activity, so its launch extras or its door link are the canvas's to read: the
     * system's own record of the package that started it (`Activity.referrer`), which is the shell for `adb shell am start`. A
     * sender may write a referrer into the intent (EXTRA_REFERRER, EXTRA_REFERRER_NAME), and `referrer` would return that
     * instead, so an intent that carries one is never the canvas's. Another app, or a link in the phone's browser, opens the app
     * as every user sees it.
     */
    fun fromCanvas(activity: Activity): Boolean {
        val intent = activity.intent ?: return false
        val written = try {
            intent.hasExtra(Intent.EXTRA_REFERRER) || intent.hasExtra(Intent.EXTRA_REFERRER_NAME)
        } catch (error: RuntimeException) {
            /* Extras that cannot be read are no canvas launch. */
            true
        }
        if (written) return false
        val referrer = activity.referrer ?: return false
        return referrer.scheme == "android-app" && referrer.host == SHELL_PACKAGE
    }

    @Volatile var address: String? = null
        private set
    @Volatile var press: String? = null
        private set
    @Volatile var parsed: CanvasAddress? = null
        private set
    /** The frame's network rules, as the declaration's JSON list; null when the frame has none. */
    @Volatile var network: JSONArray? = null
        private set
    /** Whether the project's states file has the pinned state. */
    @Volatile var pinnedKnown: Boolean = true
        private set
    /** Why the app cannot show what the address asks for; the driver's open fails with it. */
    @Volatile var problem: String? = null
    /** Set by the network hook (CanvasOkHttp) when the app's client carries it. */
    @Volatile var networkHooked: Boolean = false

    /**
     * Takes a frame's address: read, its pinned state's setup run before any screen exists, and remembered for `where`. A second
     * call with the same address and press changes nothing; a null address leaves the app as every real user sees it.
     */
    @Synchronized
    fun apply(address: String?, press: String?, network: String?, context: Context) {
        if (address == null) return
        if (address == this.address && press == this.press) return
        this.address = address
        this.press = press
        problem = null
        this.network = try {
            if (network.isNullOrBlank()) null else JSONArray(network)
        } catch (error: org.json.JSONException) {
            problem = "the frame's network rules are not a JSON list: ${error.message}"
            null
        }
        val read = try {
            CanvasAddress.parse(address)
        } catch (error: IllegalArgumentException) {
            problem = error.message
            null
        }
        parsed = read
        pinnedKnown = true
        val pinned = read?.takeIf { it.kind == "screen" }?.state ?: return
        val setup = CanvasRegistry.states?.states?.get(pinned)
        if (setup == null) {
            pinnedKnown = false
            return
        }
        try {
            setup(context.applicationContext)
        } catch (error: RuntimeException) {
            problem = "the state $pinned failed while it was set up: $error"
        }
    }

    /** The option a frame names, with the drawing for its state, or null; a missing one is the open's problem. */
    internal fun optionFor(explore: CanvasExplore): (@Composable (Map<String, Any?>) -> Unit)? {
        val option = CanvasRegistry.options?.options?.get(explore.key)
        val draw = option?.states?.get(explore.state ?: "")
        if (draw == null) {
            problem = if (option == null) "no option ${explore.key} in the registry (generated/android/Explore.kt): write it with snap --explore and rebuild the debug build"
            else "the option ${explore.key} has no state ${explore.state}"
        }
        return draw
    }
}

/** The state a canvas frame pins, or null for every real user: the counterpart of the web's `?canvas=`. */
fun canvasStateId(): String? = CanvasState.parsed?.takeIf { it.kind == "screen" }?.state

/** The option a canvas frame draws inside a real screen, or null. */
fun canvasExplore(): CanvasExplore? = CanvasState.parsed?.takeIf { it.kind == "screen" }?.explore

/**
 * The app's navigation, bound by one local line beside its navController (Navigation Compose shown; any navigator works):
 *
 *   CanvasNav.bind({ navController.navigate(it) }) { navController.currentBackStackEntry?.let { designcanvas.CanvasNav.filled(it.destination.route, it.arguments) } } // design-canvas:local
 *
 * A frame's route (its path and the app's own query, the leading slash dropped) is navigated to once per Open, after the current
 * composition, when the graph exists. The current route is what the driver's tree reports.
 */
object CanvasNav {
    @Volatile private var navigate: ((String) -> Unit)? = null
    @Volatile private var current: (() -> String?)? = null
    @Volatile private var done: String? = null

    fun bind(navigate: (String) -> Unit, current: () -> String?) {
        this.navigate = navigate
        this.current = current
        go()
    }

    /**
     * A destination's route pattern with the entry's arguments filled in ("trips/{id}" and id 2 is "trips/2"), so the route the
     * app reports is one the canvas can open again. A query pair whose argument is absent is left out; a path argument that is
     * absent keeps its pattern.
     */
    fun filled(route: String?, arguments: android.os.Bundle?): String? {
        if (route == null) return null
        val queryAt = route.indexOf('?')
        val path = if (queryAt < 0) route else route.substring(0, queryAt)
        fun valueOf(name: String): String? = arguments?.get(name)?.toString()
        val filledPath = Regex("\\{([^}]+)\\}").replace(path) { match -> valueOf(match.groupValues[1])?.let { android.net.Uri.encode(it) } ?: match.value }
        if (queryAt < 0) return filledPath
        val pairs = route.substring(queryAt + 1).split("&").filter { it.isNotEmpty() }.mapNotNull { pair ->
            val named = Regex("^([^=]+)=\\{([^}]+)\\}$").find(pair) ?: return@mapNotNull pair
            valueOf(named.groupValues[2])?.let { "${named.groupValues[1]}=${android.net.Uri.encode(it)}" }
        }
        return if (pairs.isEmpty()) filledPath else "$filledPath?${pairs.joinToString("&")}"
    }

    /** The route the app shows now, or null when nothing was bound. */
    fun route(): String? = try {
        current?.invoke()
    } catch (error: RuntimeException) {
        null
    }

    private fun go() {
        val read = CanvasState.parsed?.takeIf { it.kind == "screen" } ?: return
        val once = "${CanvasState.address}#${CanvasState.press}"
        if (done == once) return
        done = once
        val target = read.route.removePrefix("/")
        if (target.isEmpty() || target.startsWith("?") || target.startsWith("#")) return
        Handler(Looper.getMainLooper()).post {
            try {
                navigate?.invoke(target)
            } catch (error: RuntimeException) {
                CanvasState.problem = "the app has no screen at ${read.route}: ${error.message}"
            }
        }
    }
}
