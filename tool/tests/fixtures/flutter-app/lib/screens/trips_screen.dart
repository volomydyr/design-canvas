import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../data/trip.dart';
import '../data/trip_repository.dart';
import '../widgets/app_button.dart';
import '../widgets/app_text_field.dart';
import '../widgets/status_badge.dart';

/// How the list is ordered.
enum TripSort {
  soonest('Soonest first'),
  city('City name');

  const TripSort(this.label);

  final String label;
}

/// The tone of a trip's status badge.
Tone toneOf(TripStatus status) => switch (status) {
  TripStatus.planning => Tone.warning,
  TripStatus.booked => Tone.success,
  TripStatus.past => Tone.neutral,
};

class TripsScreen extends StatefulWidget {
  const TripsScreen({super.key});

  @override
  State<TripsScreen> createState() => _TripsScreenState();
}

class _TripsScreenState extends State<TripsScreen> with SingleTickerProviderStateMixin {
  late final TabController _tabs = TabController(length: 2, vsync: this)
    ..addListener(() {
      if (!_tabs.indexIsChanging) setState(() {});
    });
  String _query = '';
  TripSort _sort = TripSort.soonest;

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  Future<void> _confirmClear(int count) {
    return showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Clear past trips?'),
        content: Text('$count past trips will be removed from this phone.'),
        actions: <Widget>[
          AppButton(label: 'Keep them', variant: ButtonVariant.secondary, onPressed: () => Navigator.of(context).pop()),
          AppButton(
            label: 'Clear',
            onPressed: () {
              TripRepository.instance.clearPast();
              Navigator.of(context).pop();
              setState(() {});
            },
          ),
        ],
      ),
    );
  }

  Future<void> _pickSort() {
    return showModalBottomSheet<void>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: <Widget>[
            Padding(
              padding: const EdgeInsets.all(16),
              child: Text('Sort trips', style: Theme.of(context).textTheme.titleMedium),
            ),
            for (final sort in TripSort.values)
              ListTile(
                title: Text(sort.label),
                selected: sort == _sort,
                trailing: sort == _sort ? const Icon(Icons.check) : null,
                onTap: () {
                  setState(() => _sort = sort);
                  Navigator.of(context).pop();
                },
              ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final trips = TripRepository.instance.trips;
    final upcoming = trips.where((trip) => trip.status != TripStatus.past).toList();
    final past = trips.where((trip) => trip.status == TripStatus.past).toList();
    final query = _query.trim().toLowerCase();
    final shown = (_tabs.index == 0 ? upcoming : past)
        .where((trip) => query.isEmpty || trip.city.toLowerCase().contains(query) || trip.country.toLowerCase().contains(query))
        .toList();
    if (_sort == TripSort.city) shown.sort((a, b) => a.city.compareTo(b.city));

    return Scaffold(
      appBar: AppBar(
        title: const Text('Trips'),
        actions: <Widget>[
          Padding(
            padding: const EdgeInsets.only(right: 8),
            child: AppButton(label: 'Settings', variant: ButtonVariant.secondary, size: ButtonSize.small, onPressed: () => context.go('/settings')),
          ),
        ],
      ),
      body: trips.isEmpty
          ? const _EmptyTrips()
          : Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: <Widget>[
                _TripsHeader(upcoming: upcoming.length, past: past.length),
                TabBar(controller: _tabs, tabs: const <Widget>[Tab(text: 'Upcoming'), Tab(text: 'Past')]),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                  child: Row(
                    children: <Widget>[
                      Expanded(child: AppTextField(label: 'Search trips', onChanged: (value) => setState(() => _query = value))),
                      const SizedBox(width: 8),
                      AppButton(label: 'Sort', variant: ButtonVariant.secondary, size: ButtonSize.small, onPressed: _pickSort),
                    ],
                  ),
                ),
                Expanded(
                  child: shown.isEmpty
                      ? Padding(padding: const EdgeInsets.all(16), child: Text('No trips match "$_query"'))
                      : ListView(children: <Widget>[for (final trip in shown) _TripRow(trip: trip)]),
                ),
                if (_tabs.index == 1 && past.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: AppButton(
                      label: 'Clear past trips',
                      variant: ButtonVariant.secondary,
                      expand: true,
                      onPressed: () => _confirmClear(past.length),
                    ),
                  ),
              ],
            ),
    );
  }
}

class _TripsHeader extends StatelessWidget {
  const _TripsHeader({required this.upcoming, required this.past});

  final int upcoming;
  final int past;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text('Your trips', style: text.titleMedium),
          Text('$upcoming upcoming, $past past', style: text.bodyMedium),
        ],
      ),
    );
  }
}

class _TripRow extends StatelessWidget {
  const _TripRow({required this.trip});

  final Trip trip;

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return InkWell(
      onTap: () => context.go('/trips/${trip.id}'),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              children: <Widget>[
                Expanded(child: Text('${trip.city}, ${trip.country}', style: text.titleSmall)),
                StatusBadge(label: trip.status.label, tone: toneOf(trip.status)),
              ],
            ),
            Text(trip.dates, style: text.bodyMedium),
          ],
        ),
      ),
    );
  }
}

class _EmptyTrips extends StatelessWidget {
  const _EmptyTrips();

  @override
  Widget build(BuildContext context) {
    final text = Theme.of(context).textTheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Text('No trips yet', style: text.titleLarge),
            const SizedBox(height: 8),
            Text('Trips you book or plan show up here', style: text.bodyMedium),
          ],
        ),
      ),
    );
  }
}
