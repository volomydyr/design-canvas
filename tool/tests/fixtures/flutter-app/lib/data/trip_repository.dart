import 'trip.dart';

/// The trips kept on this phone. The app has no server: the list starts from the trips below and lives for as long as the
/// app runs.
class TripRepository {
  TripRepository._();

  static final TripRepository instance = TripRepository._();

  static const List<Trip> _starting = <Trip>[
    Trip(id: 1, city: 'Lisbon', country: 'Portugal', dates: 'Jun 12 to Jun 16', nights: 4, stay: 'Casa do Rio, Alfama', status: TripStatus.booked),
    Trip(id: 2, city: 'Kyoto', country: 'Japan', dates: 'Sep 3 to Sep 10', nights: 7, stay: 'Gion guesthouse', status: TripStatus.booked),
    Trip(id: 3, city: 'Chicago', country: 'United States', dates: 'Oct 18 to Oct 20', nights: 2, stay: 'Not booked yet', status: TripStatus.planning),
    Trip(id: 4, city: 'Denver', country: 'United States', dates: 'Mar 2 to Mar 5', nights: 3, stay: 'Union Station hotel', status: TripStatus.past),
    Trip(id: 5, city: 'Boston', country: 'United States', dates: 'Jan 9 to Jan 11', nights: 2, stay: 'Back Bay inn', status: TripStatus.past),
  ];

  List<Trip> _trips = List<Trip>.of(_starting);

  List<Trip> get trips => List<Trip>.unmodifiable(_trips);

  Trip? find(int id) {
    for (final trip in _trips) {
      if (trip.id == id) return trip;
    }
    return null;
  }

  void replaceAll(List<Trip> trips) {
    _trips = List<Trip>.of(trips);
  }

  void clearPast() {
    _trips = _trips.where((trip) => trip.status != TripStatus.past).toList();
  }
}
