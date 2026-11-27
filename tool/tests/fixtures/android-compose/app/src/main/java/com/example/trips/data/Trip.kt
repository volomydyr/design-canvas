package com.example.trips.data

/** Where a trip stands: still being planned, booked, or already taken. */
enum class TripStatus { Planning, Booked, Past }

data class Trip(
    val id: Int,
    val city: String,
    val country: String,
    val dates: String,
    val nights: Int,
    val stay: String,
    val status: TripStatus,
)
