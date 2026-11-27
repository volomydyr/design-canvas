@file:JvmName("Option1NextTrip")

package designcanvas.explore.trips.header.o1_next_trip

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.trips.data.Trip
import com.example.trips.data.TripStatus
import com.example.trips.ui.StatusBadge
import com.example.trips.ui.Tone
import designcanvas.OptionInfo

val option = OptionInfo(label = "Next Trip First", note = "The header names the next departure and its dates instead of counting trips")

val states: Map<String, @Composable (Map<String, Any?>) -> Unit> = mapOf(
    "default" to @Composable { props: Map<String, Any?> ->
        val next = props["nextTrip"] as? Trip
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
            Text("Next up", style = MaterialTheme.typography.labelMedium)
            if (next == null) {
                Text("Nothing booked yet", style = MaterialTheme.typography.titleMedium)
            } else {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${next.city}, ${next.country}", style = MaterialTheme.typography.titleMedium)
                    StatusBadge(text = next.status.name, tone = if (next.status == TripStatus.Booked) Tone.Success else Tone.Warning)
                }
                Text(next.dates, style = MaterialTheme.typography.bodyMedium)
            }
        }
    },
)
