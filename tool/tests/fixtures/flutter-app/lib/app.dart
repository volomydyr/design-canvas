import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import 'screens/notification_settings_screen.dart';
import 'screens/settings_screen.dart';
import 'screens/trip_detail_screen.dart';
import 'screens/trips_screen.dart';
import 'theme.dart';

/// The app's screens. A link from outside the app opens one trip: fixture://open/trips/<id> (the platforms hand go_router the
/// link's path).
final GoRouter router = GoRouter(
  initialLocation: '/trips',
  routes: <RouteBase>[
    GoRoute(path: '/', redirect: (context, state) => '/trips'),
    GoRoute(
      path: '/trips',
      builder: (context, state) => const TripsScreen(),
      routes: <RouteBase>[
        GoRoute(
          path: ':id',
          builder: (context, state) => TripDetailScreen(tripId: int.tryParse(state.pathParameters['id'] ?? '') ?? 0),
        ),
      ],
    ),
    GoRoute(
      path: '/settings',
      builder: (context, state) => const SettingsScreen(),
      routes: <RouteBase>[
        GoRoute(path: 'notifications', builder: (context, state) => const NotificationSettingsScreen()),
      ],
    ),
  ],
);

class TripsApp extends StatelessWidget {
  const TripsApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp.router(title: 'Trips', theme: tripsTheme(), routerConfig: router, debugShowCheckedModeBanner: false);
  }
}
