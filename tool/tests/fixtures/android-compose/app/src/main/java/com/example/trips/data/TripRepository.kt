package com.example.trips.data

/**
 * The trips kept on this phone. The app has no server: the list starts from the trips below and lives for as long as the
 * process does.
 */
object TripRepository {
    private val starting = listOf(
        Trip(1, "Lisbon", "Portugal", "Jun 12 to Jun 16", 4, "Casa do Rio, Alfama", TripStatus.Booked),
        Trip(2, "Kyoto", "Japan", "Sep 3 to Sep 10", 7, "Gion guesthouse", TripStatus.Booked),
        Trip(3, "Chicago", "United States", "Oct 18 to Oct 20", 2, "Not booked yet", TripStatus.Planning),
        Trip(4, "Denver", "United States", "Mar 2 to Mar 5", 3, "Union Station hotel", TripStatus.Past),
        Trip(5, "Boston", "United States", "Jan 9 to Jan 11", 2, "Back Bay inn", TripStatus.Past),
    )

    var trips: List<Trip> = starting
        private set

    fun find(id: Int): Trip? = trips.firstOrNull { it.id == id }

    fun replaceAll(trips: List<Trip>) {
        this.trips = trips
    }

    fun clearPast() {
        trips = trips.filter { it.status != TripStatus.Past }
    }
}
