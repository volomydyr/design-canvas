@file:JvmName("Option2CountBadges")

package designcanvas.explore.trips.header.o2_count_badges

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.trips.ui.StatusBadge
import com.example.trips.ui.Tone
import designcanvas.OptionInfo

val option = OptionInfo(label = "Counts as Badges", note = "The title stays, and the upcoming and past counts sit beside it as two badges")

val states: Map<String, @Composable (Map<String, Any?>) -> Unit> = mapOf(
    "default" to @Composable { props: Map<String, Any?> ->
        val upcoming = props["upcoming"] as? Int ?: 0
        val past = props["past"] as? Int ?: 0
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Your trips", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            StatusBadge(text = "$upcoming upcoming", tone = Tone.Success)
            StatusBadge(text = "$past past")
        }
    },
)
