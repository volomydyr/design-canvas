@file:JvmName("Option2PickACity")

package designcanvas.explore.trips.first_trip.o2_pick_a_city

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.trips.ui.AppButton
import com.example.trips.ui.AppTextField
import designcanvas.OptionInfo

val option = OptionInfo(label = "Start From a City", note = "One field asks where to, and planning starts once a city is typed")

val states: Map<String, @Composable (Map<String, Any?>) -> Unit> = mapOf(
    "default" to @Composable { _: Map<String, Any?> ->
        var city by remember { mutableStateOf("") }
        Column(Modifier.fillMaxWidth().padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Where to next?", style = MaterialTheme.typography.headlineSmall)
            AppTextField(value = city, onValueChange = { city = it }, label = "City", modifier = Modifier.fillMaxWidth(), placeholder = "Lisbon")
            AppButton("Start planning", onClick = {}, modifier = Modifier.fillMaxWidth(), enabled = city.isNotBlank())
        }
    },
)
