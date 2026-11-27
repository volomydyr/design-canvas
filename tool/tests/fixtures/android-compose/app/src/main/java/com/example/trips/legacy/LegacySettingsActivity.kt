package com.example.trips.legacy

import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import com.example.trips.R

/** Notification settings, a screen the app still builds with views and an XML layout. */
class LegacySettingsActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_legacy_settings)
        findViewById<PillButton>(R.id.save).setOnClickListener { finish() }
    }
}
