import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../widgets/pill_button.dart';

class NotificationSettingsScreen extends StatefulWidget {
  const NotificationSettingsScreen({super.key});

  @override
  State<NotificationSettingsScreen> createState() => _NotificationSettingsScreenState();
}

class _NotificationSettingsScreenState extends State<NotificationSettingsScreen> {
  bool _email = true;
  bool _push = true;
  bool _sms = false;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Notification settings')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: <Widget>[
          Text('Choose how Trips reaches you before you leave', style: Theme.of(context).textTheme.bodyMedium),
          const SizedBox(height: 16),
          SwitchListTile(title: const Text('Email'), value: _email, onChanged: (value) => setState(() => _email = value)),
          SwitchListTile(title: const Text('Push notifications'), value: _push, onChanged: (value) => setState(() => _push = value)),
          SwitchListTile(title: const Text('Text messages'), value: _sms, onChanged: (value) => setState(() => _sms = value)),
          const SizedBox(height: 24),
          PillButton(label: 'Save', onPressed: () => context.pop()),
        ],
      ),
    );
  }
}
