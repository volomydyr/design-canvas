import 'package:flutter/material.dart';

import '../theme.dart';

enum ButtonVariant { primary, secondary }

enum ButtonSize { medium, small }

/// The app's button: a filled primary action or an outlined secondary one, in two heights. A null [onPressed] draws it
/// disabled.
class AppButton extends StatelessWidget {
  const AppButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.variant = ButtonVariant.primary,
    this.size = ButtonSize.medium,
    this.loading = false,
    this.expand = false,
  });

  final String label;
  final VoidCallback? onPressed;
  final ButtonVariant variant;
  final ButtonSize size;
  final bool loading;
  final bool expand;

  @override
  Widget build(BuildContext context) {
    final double height = size == ButtonSize.small ? 36 : 48;
    final Size minimum = Size(expand ? double.infinity : 64, height);
    final OutlinedBorder shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(12));
    final Widget child = loading ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2)) : Text(label);
    final VoidCallback? action = loading ? null : onPressed;
    return switch (variant) {
      ButtonVariant.primary => FilledButton(
        onPressed: action,
        style: FilledButton.styleFrom(backgroundColor: TripsColors.primary, foregroundColor: TripsColors.onPrimary, minimumSize: minimum, shape: shape),
        child: child,
      ),
      ButtonVariant.secondary => OutlinedButton(
        onPressed: action,
        style: OutlinedButton.styleFrom(foregroundColor: TripsColors.primary, minimumSize: minimum, shape: shape),
        child: child,
      ),
    };
  }
}
