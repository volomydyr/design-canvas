package com.example.trips

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import com.example.trips.legacy.LegacySettingsActivity
import com.example.trips.ui.TripsTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            TripsTheme {
                TripsApp(onOpenNotifications = { startActivity(Intent(this, LegacySettingsActivity::class.java)) })
            }
        }
    }
}
