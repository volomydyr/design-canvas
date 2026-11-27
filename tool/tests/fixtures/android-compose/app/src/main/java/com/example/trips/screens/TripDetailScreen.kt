package com.example.trips.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.example.trips.data.TripRepository
import com.example.trips.ui.AppButton
import com.example.trips.ui.StatusBadge

@Composable
fun TripDetailScreen(tripId: Int) {
    val trip = TripRepository.find(tripId)
    Scaffold { padding ->
        if (trip == null) {
            Text("This trip is no longer on this phone", modifier = Modifier.padding(padding).padding(16.dp))
            return@Scaffold
        }
        Column(
            Modifier.padding(padding).fillMaxSize().padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("${trip.city}, ${trip.country}", style = MaterialTheme.typography.headlineSmall)
            StatusBadge(text = trip.status.label, tone = trip.status.tone)
            Text(trip.dates, style = MaterialTheme.typography.bodyLarge)
            Text("${trip.nights} nights", style = MaterialTheme.typography.bodyLarge)
            Text("Stay: ${trip.stay}", style = MaterialTheme.typography.bodyLarge)
            AppButton("Check in", onClick = {}, modifier = Modifier.fillMaxWidth(), enabled = false)
            Text("Check-in opens 24 hours before departure", style = MaterialTheme.typography.bodySmall)
        }
    }
}
