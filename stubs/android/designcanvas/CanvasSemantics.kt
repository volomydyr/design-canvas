/*
 * design-canvas: the screen as the canvas's driver reads it, and the presses it makes, through Compose's own semantics (the tree
 * accessibility services and Compose's test rule read). Every Compose root is collected as it is created, through the hook
 * Compose's test rule uses (ViewRootForTest.onViewCreatedCallback); the windows of the resumed activity are read: the activity's
 * own first, then each dialog, sheet and popup above it.
 *
 * Boxes are in screen pixels; tool/drivers/compose.mjs turns them into dp, the web's role words and the driver's actions. A node's
 * id is unique in the process (Compose numbers semantics nodes globally), so `<window>:<id>` names it until it is gone.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
package designcanvas

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.os.SystemClock
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import androidx.compose.runtime.Recomposer
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.text.AnnotatedString
import org.json.JSONArray
import org.json.JSONObject
import java.lang.ref.WeakReference

internal object CanvasSemantics {
    private val created = mutableListOf<WeakReference<ViewRootForTest>>()

    /** Collects every Compose root from now on; a hook already set (a test rule's) still runs. */
    fun install() {
        val before = ViewRootForTest.onViewCreatedCallback
        ViewRootForTest.onViewCreatedCallback = { root ->
            synchronized(created) { created.add(WeakReference(root)) }
            CanvasInspection.prepare(root.view)
            before?.invoke(root)
        }
    }

    /** The Compose roots attached to a window now, oldest first. */
    fun roots(): List<ViewRootForTest> = synchronized(created) {
        created.removeAll { it.get() == null }
        created.mapNotNull { it.get() }.filter { it.view.isAttachedToWindow }
    }

    /** A window of the resumed activity with the Compose roots in it. */
    class Window(val key: String, val kind: String, val decor: View, val roots: List<ViewRootForTest>)

    private fun activityOf(context: Context?): Activity? {
        var at = context
        while (at != null) {
            if (at is Activity) return at
            at = (at as? ContextWrapper)?.baseContext
        }
        return null
    }

    private fun keyOf(view: View) = "r" + Integer.toHexString(System.identityHashCode(view))

    private fun kindOf(root: View, decor: View, activity: Activity): String {
        if (decor === activity.window.decorView) return "activity"
        var at: View? = root
        while (at != null) {
            val name = at.javaClass.name
            if (name.contains("BottomSheet")) return "sheet"
            if (name.contains("Popup")) return "popup"
            at = at.parent as? View
        }
        val type = (decor.layoutParams as? WindowManager.LayoutParams)?.type ?: 0
        return if (type >= WindowManager.LayoutParams.FIRST_SUB_WINDOW && type <= WindowManager.LayoutParams.LAST_SUB_WINDOW) "popup" else "dialog"
    }

    /** The resumed activity's windows that hold Compose: its own first, the ones above it after, in the order they appeared. */
    fun windows(activity: Activity): List<Window> {
        val byDecor = LinkedHashMap<View, MutableList<ViewRootForTest>>()
        val own = activity.window.decorView
        byDecor[own] = mutableListOf()
        for (root in roots()) {
            val decor = root.view.rootView
            if (!decor.isShown) continue
            if (decor !== own && activityOf(root.view.context) !== activity) continue
            byDecor.getOrPut(decor) { mutableListOf() }.add(root)
        }
        return byDecor.map { (decor, roots) -> Window(keyOf(decor), if (roots.isEmpty()) "activity" else kindOf(roots[0].view, decor, activity), decor, roots) }
            .filter { it.decor === own || it.roots.isNotEmpty() }
    }

    private fun walk(node: SemanticsNode, out: MutableList<SemanticsNode>) {
        out.add(node)
        for (child in node.children) walk(child, out)
    }

    private fun nodesOf(window: Window): List<SemanticsNode> {
        val out = mutableListOf<SemanticsNode>()
        for (root in window.roots) walk(root.semanticsOwner.rootSemanticsNode, out)
        return out
    }

    private fun screenRect(node: SemanticsNode, decor: View): JSONArray {
        val at = IntArray(2)
        decor.getLocationOnScreen(at)
        val box = node.boundsInWindow
        return JSONArray().put((box.left + at[0]).toInt()).put((box.top + at[1]).toInt()).put((box.right + at[0]).toInt()).put((box.bottom + at[1]).toInt())
    }

    private val ACTIONS = listOf(
        "OnClick" to SemanticsActions.OnClick,
        "SetText" to SemanticsActions.SetText,
        "RequestFocus" to SemanticsActions.RequestFocus,
        "OnImeAction" to SemanticsActions.OnImeAction,
        "ScrollBy" to SemanticsActions.ScrollBy,
    )

    /** One node as the driver reads it, or null when it says and does nothing (a plain layout box). */
    private fun nodeJson(node: SemanticsNode, window: Window): JSONObject? {
        if (!node.layoutInfo.isPlaced) return null
        val config = node.config
        val text = config.getOrNull(SemanticsProperties.Text)?.map { it.text }.orEmpty()
        val described = config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()
        val editable = config.getOrNull(SemanticsProperties.EditableText)?.text
        val tag = config.getOrNull(SemanticsProperties.TestTag)
        val role = config.getOrNull(SemanticsProperties.Role)?.toString()
        val actions = ACTIONS.filter { (_, key) -> config.contains(key) }.map { it.first }
        val heading = config.contains(SemanticsProperties.Heading)
        val toggle = config.getOrNull(SemanticsProperties.ToggleableState)?.name
        if (text.isEmpty() && described.isEmpty() && editable == null && tag == null && role == null && actions.isEmpty() && !heading && toggle == null) return null
        return JSONObject().apply {
            put("id", node.id)
            put("window", window.key)
            put("tag", tag ?: JSONObject.NULL)
            put("role", role ?: JSONObject.NULL)
            put("text", JSONArray(text))
            if (described.isNotEmpty()) put("contentDescription", JSONArray(described))
            if (editable != null) put("editable", editable)
            config.getOrNull(SemanticsProperties.StateDescription)?.let { put("stateDescription", it) }
            if (heading) put("heading", true)
            if (toggle != null) put("toggle", toggle)
            config.getOrNull(SemanticsProperties.Selected)?.let { put("selected", it) }
            config.getOrNull(SemanticsProperties.Focused)?.let { put("focused", it) }
            if (config.contains(SemanticsProperties.Password)) put("password", true)
            put("enabled", !config.contains(SemanticsProperties.Disabled))
            put("actions", JSONArray(actions))
            put("bounds", screenRect(node, window.decor))
        }
    }

    /**
     * A window's title: its first heading's words, else its first words, else the pane title its content declares. Material's
     * dialogs and sheets declare a generic pane title ("Dialog", "Bottom Sheet"), so the words a person reads come first.
     */
    private fun titleOf(nodes: List<SemanticsNode>): String? {
        nodes.firstOrNull { it.config.contains(SemanticsProperties.Heading) }?.config?.getOrNull(SemanticsProperties.Text)?.firstOrNull()?.text?.let { return it }
        nodes.firstNotNullOfOrNull { it.config.getOrNull(SemanticsProperties.Text)?.firstOrNull()?.text }?.let { return it }
        return nodes.firstNotNullOfOrNull { it.config.getOrNull(SemanticsProperties.PaneTitle) }
    }

    /** The `tree` answer. Runs on the main thread. */
    fun tree(activity: Activity?): JSONObject {
        if (activity == null) return JSONObject().put("ok", false).put("why", "no activity of the app is showing")
        val windows = windows(activity)
        if (windows.all { it.roots.isEmpty() }) return JSONObject().put("ok", false).put("why", "no Compose content is showing in ${activity.javaClass.simpleName}")
        val nodes = JSONArray()
        val listed = JSONArray()
        for (window in windows) {
            val all = nodesOf(window)
            val loc = IntArray(2)
            window.decor.getLocationOnScreen(loc)
            listed.put(
                JSONObject()
                    .put("key", window.key)
                    .put("kind", window.kind)
                    .put("title", if (window.kind == "activity") JSONObject.NULL else (titleOf(all) ?: JSONObject.NULL))
                    .put("bounds", JSONArray().put(loc[0]).put(loc[1]).put(loc[0] + window.decor.width).put(loc[1] + window.decor.height)),
            )
            for (node in all) nodeJson(node, window)?.let { nodes.put(it) }
        }
        val pinned = canvasStateId()?.let { JSONObject().put("state", it).put("known", CanvasState.pinnedKnown) }
        return JSONObject()
            .put("ok", true)
            .put("density", activity.resources.displayMetrics.density.toDouble())
            .put("route", CanvasNav.route() ?: JSONObject.NULL)
            .put("pinned", pinned ?: JSONObject.NULL)
            .put("windows", listed)
            .put("nodes", nodes)
    }

    private fun find(activity: Activity, id: String): Pair<SemanticsNode, Window>? {
        val at = id.lastIndexOf(':')
        if (at <= 0) return null
        val window = windows(activity).firstOrNull { it.key == id.substring(0, at) } ?: return null
        val number = id.substring(at + 1).toIntOrNull() ?: return null
        return nodesOf(window).firstOrNull { it.id == number }?.let { it to window }
    }

    private fun focused(activity: Activity): Pair<SemanticsNode, Window>? =
        windows(activity).asReversed().firstNotNullOfOrNull { window -> nodesOf(window).firstOrNull { it.config.getOrNull(SemanticsProperties.Focused) == true }?.let { it to window } }

    private val KEYS = mapOf(
        "Enter" to KeyEvent.KEYCODE_ENTER,
        "Tab" to KeyEvent.KEYCODE_TAB,
        "Escape" to KeyEvent.KEYCODE_BACK,
        "Back" to KeyEvent.KEYCODE_BACK,
        "Backspace" to KeyEvent.KEYCODE_DEL,
        "Delete" to KeyEvent.KEYCODE_FORWARD_DEL,
        "Space" to KeyEvent.KEYCODE_SPACE,
        " " to KeyEvent.KEYCODE_SPACE,
        "ArrowUp" to KeyEvent.KEYCODE_DPAD_UP,
        "ArrowDown" to KeyEvent.KEYCODE_DPAD_DOWN,
        "ArrowLeft" to KeyEvent.KEYCODE_DPAD_LEFT,
        "ArrowRight" to KeyEvent.KEYCODE_DPAD_RIGHT,
    )

    private fun describe(node: SemanticsNode): String {
        val words = node.config.getOrNull(SemanticsProperties.Text)?.joinToString(" ") { it.text }
            ?: node.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString(" ")
        return if (words.isNullOrBlank()) "the node ${node.id}" else "\"$words\""
    }

    private fun fail(why: String) = JSONObject().put("ok", false).put("why", why)
    private fun done(ran: Boolean?, what: String) = if (ran == true) JSONObject().put("ok", true) else fail("$what did not happen")

    /** The `act` answer: `{ id?, action, text? }` done through the node's semantics actions. Runs on the main thread. */
    fun act(activity: Activity?, request: JSONObject): JSONObject {
        if (activity == null) return fail("no activity of the app is showing")
        val action = request.optString("action")
        val text = if (request.has("text")) request.getString("text") else null
        val id = if (request.has("id")) request.getString("id") else null
        val found = if (id != null) find(activity, id) ?: return fail("the node $id is not on the screen any more") else null
        val node = found?.first
        val config = node?.config
        when (action) {
            "tap" -> {
                if (config == null) return fail("tap needs a node")
                if (config.contains(SemanticsProperties.Disabled)) return fail("${describe(node)} is disabled")
                val click = config.getOrNull(SemanticsActions.OnClick) ?: return fail("${describe(node)} offers no tap")
                return done(click.action?.invoke(), "the tap on ${describe(node)}")
            }
            "setText" -> {
                if (config == null) return fail("setText needs a node")
                val set = config.getOrNull(SemanticsActions.SetText) ?: return fail("${describe(node)} takes no text")
                return done(set.action?.invoke(AnnotatedString(text ?: "")), "setting the text of ${describe(node)}")
            }
            "focus" -> {
                if (config == null) return fail("focus needs a node")
                val focus = config.getOrNull(SemanticsActions.RequestFocus) ?: return fail("${describe(node)} cannot take the focus")
                return done(focus.action?.invoke(), "focusing ${describe(node)}")
            }
            "key" -> {
                val name = text ?: return fail("key needs the key's name")
                val target = found ?: focused(activity)
                if (name == "Enter") {
                    target?.first?.config?.getOrNull(SemanticsActions.OnImeAction)?.action?.let { return done(it.invoke(), "Enter on ${describe(target.first)}") }
                }
                val code = KEYS[name] ?: return fail("the key $name is not one the canvas presses: ${KEYS.keys.filter { it != " " }.joinToString(", ")}")
                val decor = target?.second?.decor ?: activity.window.decorView
                val now = SystemClock.uptimeMillis()
                val down = decor.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0))
                decor.dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, code, 0))
                return if (down || code == KeyEvent.KEYCODE_BACK) JSONObject().put("ok", true) else fail("nothing took the key $name")
            }
            "scroll" -> {
                if (node == null) return fail("scroll needs a node")
                if (text == "down" || text == "up") {
                    val scroll = config?.getOrNull(SemanticsActions.ScrollBy) ?: return fail("${describe(node)} does not scroll")
                    val page = node.boundsInRoot.height * 0.8f
                    return done(scroll.action?.invoke(0f, if (text == "down") page else -page), "scrolling ${describe(node)}")
                }
                var holder = node.parent
                while (holder != null && !holder.config.contains(SemanticsActions.ScrollBy)) holder = holder.parent
                if (holder == null) return JSONObject().put("ok", true).put("why", "nothing around ${describe(node)} scrolls")
                val box = node.boundsInRoot
                val view = holder.boundsInRoot
                val vertical = holder.config.contains(SemanticsProperties.VerticalScrollAxisRange) || !holder.config.contains(SemanticsProperties.HorizontalScrollAxisRange)
                val dx = if (vertical) 0f else box.left - view.left
                val dy = if (vertical) box.top - view.top else 0f
                return done(holder.config.getOrNull(SemanticsActions.ScrollBy)?.action?.invoke(dx, dy), "scrolling to ${describe(node)}")
            }
        }
        return fail("the canvas cannot $action: the actions are tap, setText, key, scroll, focus")
    }

    /** Whether Compose has work left: a recomposition, a layout or a frame anything waits for. Runs on the main thread. */
    fun busy(): Boolean =
        roots().any { it.hasPendingMeasureOrLayout } || Recomposer.runningRecomposers.value.any { it.hasPendingWork }
}
