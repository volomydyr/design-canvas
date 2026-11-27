/*
 * design-canvas: what each pinned state sets up before the app's first screen. The trips live in one object for the whole
 * process (TripRepository, no server and no database), so a pin replaces its list before the first activity is created and
 * every screen reads the pinned list as it is drawn.
 */
package designcanvas.project

import android.content.Context
import com.example.trips.data.TripRepository
import designcanvas.CanvasStateSource

object CanvasStates : CanvasStateSource {
    override val states: Map<String, (Context) -> Unit> = mapOf(
        "empty" to { _: Context -> TripRepository.replaceAll(emptyList()) },
    )
}
