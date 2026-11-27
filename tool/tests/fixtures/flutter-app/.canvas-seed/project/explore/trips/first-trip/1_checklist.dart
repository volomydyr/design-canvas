// ignore_for_file: file_names

import 'package:flutter/material.dart';
import 'package:trips/widgets/app_button.dart';

import '../../../../flutter/design_canvas.dart';

const OptionInfo option = OptionInfo(label: 'Three Steps', note: 'A short checklist of what a trip needs, and one button to start the first one');

final Map<String, CanvasOptionState> states = <String, CanvasOptionState>{
  'default': (Map<String, Object?> props) => Builder(
    builder: (context) {
      final text = Theme.of(context).textTheme;
      return Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Text('Plan your first trip', style: text.headlineSmall),
            const SizedBox(height: 12),
            Text('1. Pick a city', style: text.bodyLarge),
            Text('2. Choose your dates', style: text.bodyLarge),
            Text('3. Add where you will stay', style: text.bodyLarge),
            const SizedBox(height: 16),
            AppButton(label: 'Add a trip', expand: true, onPressed: () {}),
          ],
        ),
      );
    },
  ),
};
