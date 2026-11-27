import 'package:flutter/material.dart';

/// A one-line text field with its label above the text, as every form in the app has it.
class AppTextField extends StatelessWidget {
  const AppTextField({super.key, required this.label, this.controller, this.onChanged, this.hint, this.enabled = true});

  final String label;
  final TextEditingController? controller;
  final ValueChanged<String>? onChanged;
  final String? hint;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: controller,
      onChanged: onChanged,
      enabled: enabled,
      decoration: InputDecoration(
        labelText: label,
        hintText: hint,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
      ),
    );
  }
}
