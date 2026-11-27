import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../theme.dart';
import '../widgets/app_button.dart';
import '../widgets/app_text_field.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key});

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final TextEditingController _homeCity = TextEditingController(text: 'Portland');
  bool _reminders = true;
  bool _priceAlerts = false;
  bool _signedOut = false;

  @override
  void dispose() {
    _homeCity.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Settings')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: <Widget>[
          SwitchListTile(
            title: const Text('Trip reminders'),
            subtitle: const Text('A note the day before you leave'),
            value: _reminders,
            onChanged: (value) => setState(() => _reminders = value),
          ),
          SwitchListTile(
            title: const Text('Price alerts'),
            subtitle: const Text('When a saved stay gets cheaper'),
            value: _priceAlerts,
            onChanged: (value) => setState(() => _priceAlerts = value),
          ),
          const SizedBox(height: 12),
          AppTextField(label: 'Home city', controller: _homeCity),
          const SizedBox(height: 12),
          AppButton(
            label: 'Notification settings',
            variant: ButtonVariant.secondary,
            expand: true,
            onPressed: () => context.go('/settings/notifications'),
          ),
          const SizedBox(height: 32),
          if (_signedOut) const Padding(padding: EdgeInsets.only(bottom: 8), child: Text('Signed out on this phone')),
          ElevatedButton(
            onPressed: () => setState(() => _signedOut = true),
            style: ElevatedButton.styleFrom(
              backgroundColor: TripsColors.primary,
              foregroundColor: TripsColors.onPrimary,
              minimumSize: const Size.fromHeight(48),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
              elevation: 0,
            ),
            child: const Text('Sign out'),
          ),
        ],
      ),
    );
  }
}
