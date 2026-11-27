// ignore_for_file: file_names

import 'package:flutter/material.dart';
import 'package:trips/widgets/app_button.dart';
import 'package:trips/widgets/app_text_field.dart';

import '../../../../flutter/design_canvas.dart';

const OptionInfo option = OptionInfo(label: 'Start From a City', note: 'One field asks where to, and planning starts once a city is typed');

final Map<String, CanvasOptionState> states = <String, CanvasOptionState>{
  'default': (Map<String, Object?> props) => const _PickACity(),
};

class _PickACity extends StatefulWidget {
  const _PickACity();

  @override
  State<_PickACity> createState() => _PickACityState();
}

class _PickACityState extends State<_PickACity> {
  String _city = '';

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Text('Where to next?', style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: 12),
          AppTextField(label: 'City', hint: 'Lisbon', onChanged: (value) => setState(() => _city = value)),
          const SizedBox(height: 12),
          AppButton(label: 'Start planning', expand: true, onPressed: _city.trim().isEmpty ? null : () {}),
        ],
      ),
    );
  }
}
