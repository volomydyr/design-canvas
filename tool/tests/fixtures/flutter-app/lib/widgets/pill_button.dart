import 'package:flutter/material.dart';

import '../theme.dart';
import 'app_button.dart';

/// The rounded, full-width button of the notification settings: the app's button drawn as a pill.
class PillButton extends AppButton {
  const PillButton({super.key, required super.label, required super.onPressed}) : super(expand: true);

  @override
  Widget build(BuildContext context) {
    return FilledButton(
      onPressed: onPressed,
      style: FilledButton.styleFrom(
        backgroundColor: TripsColors.primary,
        foregroundColor: TripsColors.onPrimary,
        minimumSize: const Size.fromHeight(48),
        shape: const StadiumBorder(),
      ),
      child: Text(label),
    );
  }
}
