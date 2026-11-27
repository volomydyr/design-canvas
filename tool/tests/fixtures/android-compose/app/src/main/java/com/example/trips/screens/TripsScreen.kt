package com.example.trips.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.example.trips.data.Trip
import com.example.trips.data.TripRepository
import com.example.trips.data.TripStatus
import com.example.trips.ui.AppButton
import com.example.trips.ui.AppTextField
import com.example.trips.ui.ButtonSize
import com.example.trips.ui.ButtonVariant
import com.example.trips.ui.StatusBadge
import com.example.trips.ui.Tone

/** How the list is ordered. */
enum class TripSort(val label: String) { Soonest("Soonest first"), City("City name") }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TripsScreen(onOpenTrip: (Int) -> Unit, onOpenSettings: () -> Unit) {
    var trips by remember { mutableStateOf(TripRepository.trips) }
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var query by rememberSaveable { mutableStateOf("") }
    var sort by rememberSaveable { mutableStateOf(TripSort.Soonest) }
    var confirmClear by remember { mutableStateOf(false) }
    var sorting by remember { mutableStateOf(false) }

    val upcoming = trips.filter { it.status != TripStatus.Past }
    val past = trips.filter { it.status == TripStatus.Past }
    val shown =
        (if (tab == 0) upcoming else past)
            .filter { query.isBlank() || it.city.contains(query, ignoreCase = true) || it.country.contains(query, ignoreCase = true) }
            .let { list -> if (sort == TripSort.City) list.sortedBy { it.city } else list }

    Scaffold(topBar = { TopBar(onOpenSettings) }) { padding ->
        if (trips.isEmpty()) {
            EmptyTrips(Modifier.padding(padding))
            return@Scaffold
        }
        Column(Modifier.padding(padding).fillMaxSize()) {
            TripsHeader(upcoming = upcoming.size, past = past.size)
            TabRow(selectedTabIndex = tab) {
                Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text("Upcoming") })
                Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text("Past") })
            }
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AppTextField(value = query, onValueChange = { query = it }, label = "Search trips", modifier = Modifier.weight(1f))
                AppButton("Sort", onClick = { sorting = true }, variant = ButtonVariant.Secondary, size = ButtonSize.Small)
            }
            if (shown.isEmpty()) {
                Text("No trips match \"$query\"", modifier = Modifier.padding(16.dp))
            } else {
                LazyColumn(Modifier.weight(1f)) {
                    items(shown, key = { it.id }) { trip -> TripRow(trip, onClick = { onOpenTrip(trip.id) }) }
                }
            }
            if (tab == 1 && past.isNotEmpty()) {
                AppButton(
                    "Clear past trips",
                    onClick = { confirmClear = true },
                    modifier = Modifier.fillMaxWidth().padding(16.dp),
                    variant = ButtonVariant.Secondary,
                )
            }
        }
    }

    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            title = { Text("Clear past trips?") },
            text = { Text("${past.size} past trips will be removed from this phone.") },
            confirmButton = {
                AppButton("Clear", onClick = {
                    TripRepository.clearPast()
                    trips = TripRepository.trips
                    confirmClear = false
                })
            },
            dismissButton = { AppButton("Keep them", onClick = { confirmClear = false }, variant = ButtonVariant.Secondary) },
        )
    }
    if (sorting) {
        ModalBottomSheet(onDismissRequest = { sorting = false }) {
            Column(Modifier.padding(bottom = 32.dp)) {
                Text("Sort trips", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(16.dp))
                for (option in TripSort.entries) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .selectable(selected = sort == option, role = Role.RadioButton, onClick = {
                                sort = option
                                sorting = false
                            })
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = sort == option, onClick = null)
                        Text(option.label, modifier = Modifier.padding(start = 12.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun TopBar(onOpenSettings: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 12.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("Trips", style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f))
        AppButton("Settings", onClick = onOpenSettings, variant = ButtonVariant.Secondary, size = ButtonSize.Small)
    }
}

@Composable
private fun TripsHeader(upcoming: Int, past: Int) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Text("Your trips", style = MaterialTheme.typography.titleMedium)
        Text("$upcoming upcoming, $past past", style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun TripRow(trip: Trip, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("${trip.city}, ${trip.country}", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
            StatusBadge(text = trip.status.label, tone = trip.status.tone)
        }
        Text(trip.dates, style = MaterialTheme.typography.bodyMedium)
    }
    HorizontalDivider()
}

@Composable
private fun EmptyTrips(modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("No trips yet", style = MaterialTheme.typography.titleLarge)
        Text("Trips you book or plan show up here", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 8.dp))
    }
}

/** A trip's status in the list's words, and the tone of its badge. */
val TripStatus.label: String
    get() =
        when (this) {
            TripStatus.Planning -> "Planning"
            TripStatus.Booked -> "Booked"
            TripStatus.Past -> "Past"
        }

val TripStatus.tone: Tone
    get() =
        when (this) {
            TripStatus.Planning -> Tone.Warning
            TripStatus.Booked -> Tone.Success
            TripStatus.Past -> Tone.Neutral
        }
