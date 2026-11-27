package com.example.trips.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

enum class Tone { Neutral, Success, Warning }

/** A short word about where something stands, on a tinted pill. */
@Composable
fun StatusBadge(text: String, modifier: Modifier = Modifier, tone: Tone = Tone.Neutral) {
    val (fill, ink) =
        when (tone) {
            Tone.Neutral -> TripsColors.Neutral to TripsColors.OnNeutral
            Tone.Success -> TripsColors.Success to TripsColors.OnSuccess
            Tone.Warning -> TripsColors.Warning to TripsColors.OnWarning
        }
    Text(
        text = text,
        color = ink,
        style = MaterialTheme.typography.labelMedium,
        modifier = modifier.background(fill, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp),
    )
}
