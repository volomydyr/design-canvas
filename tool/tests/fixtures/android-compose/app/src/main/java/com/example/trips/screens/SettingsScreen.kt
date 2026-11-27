package com.example.trips.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.trips.ui.AppButton
import com.example.trips.ui.AppTextField
import com.example.trips.ui.ButtonVariant
import com.example.trips.ui.TripsColors

@Composable
fun SettingsScreen(onOpenNotifications: () -> Unit) {
    var reminders by rememberSaveable { mutableStateOf(true) }
    var priceAlerts by rememberSaveable { mutableStateOf(false) }
    var homeCity by rememberSaveable { mutableStateOf("Portland") }
    var signedOut by rememberSaveable { mutableStateOf(false) }

    Scaffold { padding ->
        Column(
            Modifier.padding(padding).fillMaxSize().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Settings", style = MaterialTheme.typography.headlineSmall)
            SettingSwitch("Trip reminders", "A note the day before you leave", reminders) { reminders = it }
            SettingSwitch("Price alerts", "When a saved stay gets cheaper", priceAlerts) { priceAlerts = it }
            AppTextField(value = homeCity, onValueChange = { homeCity = it }, label = "Home city", modifier = Modifier.fillMaxWidth())
            AppButton("Notification settings", onClick = onOpenNotifications, modifier = Modifier.fillMaxWidth(), variant = ButtonVariant.Secondary)
            Spacer(Modifier.weight(1f))
            if (signedOut) Text("Signed out on this phone", style = MaterialTheme.typography.bodyMedium)
            Button(
                onClick = { signedOut = true },
                modifier = Modifier.fillMaxWidth().height(48.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(containerColor = TripsColors.Primary, contentColor = TripsColors.OnPrimary),
            ) {
                Text("Sign out")
            }
        }
    }
}

@Composable
private fun SettingSwitch(title: String, note: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Text(note, style = MaterialTheme.typography.bodySmall)
        }
        Switch(checked = checked, onCheckedChange = onChange)
    }
}
