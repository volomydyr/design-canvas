/*
 * design-canvas: an exploration option drawn inside the real screen. A question about a screen that exists names its slot; two
 * local lines wrap that part of the screen in the app's own file, the screen's code untouched between them:
 *
 *   CanvasSlot("<canvas>/<question>", props = mapOf("trips" to trips)) { // design-canvas:local
 *       TripsHeader(trips)
 *   } // design-canvas:local
 *
 * On a canvas frame whose address names one of the slot's options (`?explore=<canvas>/<question>/<option>&state=<state>`), that
 * option's state is drawn here with the screen's real props, marked `explore-state:<option id>:<state>` for the capture to find;
 * for every real user, and whenever the address names nothing for this slot, the real content is drawn and nothing else changes.
 *
 * A screen built with Views takes the same option through `canvasSlotView`, which hands back a ComposeView holding the option
 * in place of the real view, or the real view itself.
 *
 * DELETE WITH: the design-canvas/ folder.
 */
package designcanvas

import android.view.View
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.testTag

/** The mark an option drawn by the canvas carries, the web's `data-explore-state`. */
internal fun exploreMark(option: String, state: String) = "explore-state:$option:$state"

/** The drawing a frame asks of the slot named `name`, or null when it asks nothing of it. */
private fun askedOf(name: String): Pair<CanvasExplore, @Composable (Map<String, Any?>) -> Unit>? {
    val explore = canvasExplore() ?: return null
    if (!explore.key.startsWith("$name/") || explore.state == null) return null
    val draw = CanvasState.optionFor(explore) ?: return null
    return explore to draw
}

@Composable
fun CanvasSlot(name: String, props: Map<String, Any?> = emptyMap(), content: @Composable () -> Unit) {
    val asked = askedOf(name)
    if (asked == null) {
        content()
        return
    }
    val (explore, draw) = asked
    key(explore.key, explore.state) {
        Box(Modifier.testTag(exploreMark(explore.key, explore.state ?: ""))) { draw(props) }
    }
}

/** The Views counterpart: the option in a ComposeView when the frame asks for one, else the real view, unchanged. */
fun canvasSlotView(name: String, real: View, props: Map<String, Any?> = emptyMap()): View {
    if (askedOf(name) == null) return real
    return ComposeView(real.context).apply {
        id = real.id
        layoutParams = real.layoutParams
        setContent { CanvasSlot(name, props) {} }
    }
}
