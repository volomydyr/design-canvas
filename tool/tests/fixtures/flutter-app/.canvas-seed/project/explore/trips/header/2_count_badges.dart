// ignore_for_file: file_names

import 'package:flutter/material.dart';
import 'package:trips/widgets/status_badge.dart';

import '../../../../flutter/design_canvas.dart';

const OptionInfo option = OptionInfo(label: 'Counts as Badges', note: 'The title stays, and the upcoming and past counts sit beside it as two badges');

final Map<String, CanvasOptionState> states = <String, CanvasOptionState>{
  'default': (Map<String, Object?> props) {
    final upcoming = props['upcoming'] as int? ?? 0;
    final past = props['past'] as int? ?? 0;
    return Builder(
      builder: (context) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        child: Row(
          children: <Widget>[
            Expanded(child: Text('Your trips', style: Theme.of(context).textTheme.titleMedium)),
            StatusBadge(label: '$upcoming upcoming', tone: Tone.success),
            const SizedBox(width: 8),
            StatusBadge(label: '$past past'),
          ],
        ),
      ),
    );
  },
};
