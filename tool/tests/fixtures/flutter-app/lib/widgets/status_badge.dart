import 'package:flutter/material.dart';

import '../theme.dart';

enum Tone { neutral, success, warning }

/// A short word about where something stands, on a tinted pill.
class StatusBadge extends StatelessWidget {
  const StatusBadge({super.key, required this.label, this.tone = Tone.neutral});

  final String label;
  final Tone tone;

  @override
  Widget build(BuildContext context) {
    final (Color fill, Color ink) = switch (tone) {
      Tone.neutral => (TripsColors.neutral, TripsColors.onNeutral),
      Tone.success => (TripsColors.success, TripsColors.onSuccess),
      Tone.warning => (TripsColors.warning, TripsColors.onWarning),
    };
    return DecoratedBox(
      decoration: BoxDecoration(color: fill, borderRadius: BorderRadius.circular(999)),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        child: Text(label, style: Theme.of(context).textTheme.labelMedium?.copyWith(color: ink)),
      ),
    );
  }
}
