@file:JvmName("Option1Checklist")

package designcanvas.explore.trips.first_trip.o1_checklist

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.trips.ui.AppButton
import designcanvas.OptionInfo

val option = OptionInfo(label = "Three Steps", note = "A short checklist of what a trip needs, and one button to start the first one")

val states: Map<String, @Composable (Map<String, Any?>) -> Unit> = mapOf(
    "default" to @Composable { _: Map<String, Any?> ->
        Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Plan your first trip", style = MaterialTheme.typography.headlineSmall)
            Text("1. Pick a city", style = MaterialTheme.typography.bodyLarge)
            Text("2. Choose your dates", style = MaterialTheme.typography.bodyLarge)
            Text("3. Add where you will stay", style = MaterialTheme.typography.bodyLarge)
            AppButton("Add a trip", onClick = {}, modifier = Modifier.fillMaxWidth())
        }
    },
)
