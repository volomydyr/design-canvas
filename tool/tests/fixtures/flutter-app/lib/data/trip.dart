/// Where a trip stands: still being planned, booked, or already taken.
enum TripStatus {
  planning('Planning'),
  booked('Booked'),
  past('Past');

  const TripStatus(this.label);

  final String label;
}

class Trip {
  const Trip({
    required this.id,
    required this.city,
    required this.country,
    required this.dates,
    required this.nights,
    required this.stay,
    required this.status,
  });

  final int id;
  final String city;
  final String country;
  final String dates;
  final int nights;
  final String stay;
  final TripStatus status;
}
