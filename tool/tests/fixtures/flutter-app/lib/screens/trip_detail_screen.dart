import 'package:flutter/material.dart';

import '../data/trip_repository.dart';
import '../widgets/app_button.dart';
import '../widgets/status_badge.dart';
import 'trips_screen.dart';

class TripDetailScreen extends StatelessWidget {
  const TripDetailScreen({super.key, required this.tripId});

  final int tripId;

  @override
  Widget build(BuildContext context) {
    final trip = TripRepository.instance.find(tripId);
    final text = Theme.of(context).textTheme;
    return Scaffold(
      appBar: AppBar(title: Text(trip?.city ?? 'Trip')),
      body: trip == null
          ? const Padding(padding: EdgeInsets.all(16), child: Text('This trip is no longer on this phone'))
          : ListView(
              padding: const EdgeInsets.all(16),
              children: <Widget>[
                Text('${trip.city}, ${trip.country}', style: text.headlineSmall),
                const SizedBox(height: 12),
                Align(alignment: Alignment.centerLeft, child: StatusBadge(label: trip.status.label, tone: toneOf(trip.status))),
                const SizedBox(height: 12),
                Text(trip.dates, style: text.bodyLarge),
                Text('${trip.nights} nights', style: text.bodyLarge),
                Text('Stay: ${trip.stay}', style: text.bodyLarge),
                const SizedBox(height: 24),
                const AppButton(label: 'Check in', onPressed: null, expand: true),
                const SizedBox(height: 8),
                Text('Check-in opens 24 hours before departure', style: text.bodySmall),
              ],
            ),
    );
  }
}
