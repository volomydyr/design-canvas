import 'package:flutter/material.dart';

/// The app's few colors, shared by its widgets.
abstract final class TripsColors {
  static const Color primary = Color(0xFF1F6F8B);
  static const Color onPrimary = Color(0xFFFFFFFF);
  static const Color neutral = Color(0xFFE7ECEF);
  static const Color onNeutral = Color(0xFF33424A);
  static const Color success = Color(0xFFDDF1E4);
  static const Color onSuccess = Color(0xFF1C5B33);
  static const Color warning = Color(0xFFFCEBCF);
  static const Color onWarning = Color(0xFF7A4A07);
}

ThemeData tripsTheme() {
  return ThemeData(
    colorScheme: ColorScheme.fromSeed(seedColor: TripsColors.primary, primary: TripsColors.primary, onPrimary: TripsColors.onPrimary),
    scaffoldBackgroundColor: Colors.white,
    appBarTheme: const AppBarTheme(backgroundColor: Colors.white, surfaceTintColor: Colors.transparent),
  );
}
