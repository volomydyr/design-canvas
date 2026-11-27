/*
 * design-canvas: which composables drew what on the screen, read from Compose's inspection tables (the record Android Studio's
 * Layout Inspector reads): each composable's name, the file and line it was called from, its box and the parameters it was
 * handed. tool/drivers/compose.mjs turns the groups into the canvas's `drew`, `parts` and `copies`.
 *
 * This is internal Compose API, and the part of the canvas most likely to break with a Compose release, so every step can say no
 * instead of failing the app: the tables are switched on before each Compose root composes (the `inspection_slot_table_set` tag
 * and `isDebugInspectorInfoEnabled`), and they are read by name through `androidx.compose.ui.tooling.data` (in the app's debug
 * build through `androidx.compose.ui:ui-tooling`, which the Android Studio templates add) so this file compiles without it.
 * When anything is missing, `hello` and `drew` say why, and the canvas reads what drew what from its pictures and the source
 * index instead.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
package designcanvas

import android.app.Activity
import android.view.View
import androidx.compose.runtime.tooling.CompositionData
import androidx.compose.ui.platform.isDebugInspectorInfoEnabled
import org.json.JSONArray
import org.json.JSONObject
import java.lang.reflect.Method
import java.util.Collections
import java.util.WeakHashMap

internal object CanvasInspection {
    private const val TREE_READER = "androidx.compose.ui.tooling.data.SlotTreeKt"
    /** The most groups one answer carries: a whole screen, never an unbounded list. */
    private const val MOST_GROUPS = 6000

    /** Switches Compose's parameter records on for every composition that starts from now. */
    fun install() {
        isDebugInspectorInfoEnabled = true
    }

    private fun tagId(view: View): Int = view.resources.getIdentifier("inspection_slot_table_set", "id", view.context.packageName)

    /** Gives a new Compose root the set its compositions record themselves into, before it composes. */
    fun prepare(view: View) {
        val id = tagId(view)
        if (id == 0 || view.getTag(id) != null) return
        view.setTag(id, Collections.newSetFromMap(WeakHashMap<CompositionData, Boolean>()))
    }

    private val asTree: Method? by lazy {
        try {
            Class.forName(TREE_READER).getMethod("asTree", CompositionData::class.java)
        } catch (error: ReflectiveOperationException) {
            null
        } catch (error: LinkageError) {
            null
        }
    }

    /** Null when the tables can be read on this screen, else why not. */
    fun unavailable(activity: Activity?): String? {
        if (asTree == null) return "the debug build lacks androidx.compose.ui:ui-tooling (its tooling-data reader)"
        if (activity == null) return null
        val roots = CanvasSemantics.windows(activity).flatMap { it.roots }
        if (roots.isEmpty()) return null
        val recorded = roots.any { root -> (root.view.getTag(tagId(root.view)) as? Set<*>)?.isNotEmpty() == true }
        return if (recorded) null else "Compose recorded no composition in the inspection tables"
    }

    private fun call(target: Any?, name: String): Any? = target?.javaClass?.getMethod(name)?.invoke(target)

    /** A parameter's value as the driver keeps it: plain values as they are, an enum by its type and constant, others by kind. */
    private fun paramJson(parameter: Any): JSONObject {
        val out = JSONObject().put("name", call(parameter, "getName") as? String ?: "")
        if (call(parameter, "getFromDefault") == true) out.put("default", true)
        when (val value = call(parameter, "getValue")) {
            null -> out.put("kind", "null")
            is String -> out.put("kind", "string").put("value", value.take(200))
            is Boolean -> out.put("kind", "boolean").put("value", value)
            is Int, is Long, is Short, is Byte -> out.put("kind", "number").put("value", (value as Number).toLong())
            is Float, is Double -> (value as Number).toDouble().let { if (it.isFinite()) out.put("kind", "number").put("value", it) else out.put("kind", "object") }
            is Enum<*> -> out.put("kind", "enum").put("type", value.declaringJavaClass.name.replace('$', '.')).put("value", value.name)
            is Function<*> -> out.put("kind", "lambda")
            else -> out.put("kind", "object").put("type", value.javaClass.name)
        }
        return out
    }

    /** The `drew` answer: every group of every Compose root on screen, parents first. Runs on the main thread. */
    fun drew(activity: Activity?): JSONObject {
        unavailable(activity)?.let { return JSONObject().put("ok", true).put("inspection", false).put("why", it) }
        if (activity == null) return JSONObject().put("ok", false).put("why", "no activity of the app is showing")
        val groups = JSONArray()
        var next = 0
        fun add(group: Any, parent: Int?, origin: IntArray) {
            if (next >= MOST_GROUPS) return
            val id = next++
            val location = call(group, "getLocation")
            val box = call(group, "getBox")
            val left = call(box, "getLeft") as Int
            val top = call(box, "getTop") as Int
            val right = call(box, "getRight") as Int
            val bottom = call(box, "getBottom") as Int
            val params = JSONArray()
            (call(group, "getParameters") as? List<*>)?.forEach { one -> if (one != null) params.put(paramJson(one)) }
            groups.put(
                JSONObject()
                    .put("id", id)
                    .put("parent", parent ?: JSONObject.NULL)
                    .put("name", (call(group, "getName") as? String) ?: JSONObject.NULL)
                    .put("file", (call(location, "getSourceFile") as? String) ?: JSONObject.NULL)
                    .put("line", (call(location, "getLineNumber") as? Int) ?: JSONObject.NULL)
                    .put("box", JSONArray().put(left + origin[0]).put(top + origin[1]).put(right + origin[0]).put(bottom + origin[1]))
                    .put("params", params),
            )
            (call(group, "getChildren") as? Collection<*>)?.forEach { child -> if (child != null) add(child, id, origin) }
        }
        for (window in CanvasSemantics.windows(activity)) {
            /* A group's box is in its window's coordinates (tooling-data reads positionInWindow). */
            val origin = IntArray(2)
            window.decor.getLocationOnScreen(origin)
            for (root in window.roots) {
                val tables = root.view.getTag(tagId(root.view)) as? Set<*> ?: continue
                for (data in tables.toList()) if (data is CompositionData) asTree?.invoke(null, data)?.let { add(it, null, origin) }
            }
        }
        return JSONObject()
            .put("ok", true)
            .put("inspection", true)
            .put("density", activity.resources.displayMetrics.density.toDouble())
            .put("groups", groups)
    }
}
