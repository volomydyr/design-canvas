package com.example.trips.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/** The app's few colors, shared by its parts. */
object TripsColors {
    val Primary = Color(0xFF1F6F8B)
    val OnPrimary = Color(0xFFFFFFFF)
    val Neutral = Color(0xFFE7ECEF)
    val OnNeutral = Color(0xFF33424A)
    val Success = Color(0xFFDDF1E4)
    val OnSuccess = Color(0xFF1C5B33)
    val Warning = Color(0xFFFCEBCF)
    val OnWarning = Color(0xFF7A4A07)
}

@Composable
fun TripsTheme(darkTheme: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val colors =
        if (darkTheme) darkColorScheme(primary = TripsColors.Primary, onPrimary = TripsColors.OnPrimary)
        else lightColorScheme(primary = TripsColors.Primary, onPrimary = TripsColors.OnPrimary)
    MaterialTheme(colorScheme = colors, content = content)
}
