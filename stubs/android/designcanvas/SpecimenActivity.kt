/*
 * design-canvas: the canvas's own pages inside the app, reached only through the canvas's door link
 * `designcanvas://<package>/open?address=...&press=...&network=...` (declared in the debug manifest), and read only when the
 * shell opened it (`CanvasState.fromCanvas`), as the driver's `adb shell am start` does:
 *
 *   /design-canvas/system/<set>,<set>             the Design System's cells, each part drawn alone in the app's theme, one under
 *                                                 the other, each marked `canvas-cell:<set>/<variant>/<state>` and the page
 *                                                 marked `canvas-system-ready` once drawn; the capture cuts each cell from the
 *                                                 screen by its box and scrolls the page to reach the rest
 *   /design-canvas/explore/<canvas>/<q>/<option>  an exploration option on a page of its own, in the app's theme
 *
 * The cells and the theme come from generated/android/System.kt and the options from generated/android/Explore.kt, which the
 * canvas writes; states a part takes no parameter for are forced by the generated code (`canvasPressed()` below holds a part
 * pressed).
 *
 * DELETE WITH: the design-canvas/ folder.
 */
package designcanvas

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

/** The marks the Design System capture reads, the web's `data-system-*` (MARKS in tool/drivers/contract.mjs). */
internal const val SYSTEM_READY = "canvas-system-ready"
internal fun cellMark(set: String, variant: String, state: String) = "canvas-cell:$set/$variant/$state"

class SpecimenActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        /* The door link is the canvas's only when the shell opened it (`adb shell am start`); from anywhere else it asks nothing. */
        val link = intent?.data?.takeIf { it.scheme == "designcanvas" && CanvasState.fromCanvas(this) }
        CanvasState.apply(
            link?.getQueryParameter("address"),
            link?.getQueryParameter("press"),
            DesignCanvasProvider.decodeText(link?.getQueryParameter("network")),
            applicationContext,
        )
        /* What the page cannot draw is said before it draws, so the driver's open fails with the reason. */
        val asked = CanvasState.parsed
        when {
            asked?.kind == "system" && CanvasRegistry.system == null ->
                CanvasState.problem = "no Design System cells (generated/android/System.kt): run the Design System's generate step and rebuild the debug build"
            asked?.kind == "option" -> CanvasState.optionFor(asked.explore!!)
        }
        setContent { Specimen(asked) }
    }
}

/** The room around each cell, so a part's shadow and focus ring are inside its cut. */
private val ROOM = 16.dp

@Composable
private fun Themed(content: @Composable () -> Unit) {
    val system = CanvasRegistry.system
    if (system == null) content() else system.Theme(content)
}

@Composable
private fun Specimen(address: CanvasAddress?) {
    when (address?.kind) {
        "system" -> SystemPage(address.system!!)
        "option" -> OptionPage(address.explore!!)
        else -> BasicText("This page draws the design canvas's own pages only")
    }
}

@Composable
private fun SystemPage(asked: CanvasSystem) {
    val cells = CanvasRegistry.system?.cells.orEmpty().filter { cell ->
        cell.set in asked.sets && (asked.cell == null || asked.cell == "${cell.variant}/${cell.state}" || asked.cell == cell.variant)
    }
    var drawn by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { drawn = true }
    Themed {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).then(if (drawn) Modifier.testTag(SYSTEM_READY) else Modifier),
        ) {
            for (cell in cells) {
                Box(Modifier.padding(ROOM).testTag(cellMark(cell.set, cell.variant, cell.state))) { cell.draw() }
            }
        }
    }
}

@Composable
private fun OptionPage(explore: CanvasExplore) {
    val draw = remember(explore) { CanvasState.optionFor(explore) } ?: return
    Themed {
        Box(Modifier.fillMaxSize().testTag(exploreMark(explore.key, explore.state ?: ""))) { draw(emptyMap()) }
    }
}

/**
 * An interaction source that holds a press, for a cell whose part takes `interactionSource`: the part draws its pressed look and
 * keeps it, since the press is never released.
 */
@Composable
fun canvasPressed(): MutableInteractionSource {
    val source = remember { MutableInteractionSource() }
    LaunchedEffect(source) { source.emit(PressInteraction.Press(Offset.Zero)) }
    return source
}
