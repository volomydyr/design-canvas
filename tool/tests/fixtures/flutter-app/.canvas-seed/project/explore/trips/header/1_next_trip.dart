// ignore_for_file: file_names

import 'package:flutter/material.dart';
import 'package:trips/data/trip.dart';
import 'package:trips/widgets/status_badge.dart';

import '../../../../flutter/design_canvas.dart';

const OptionInfo option = OptionInfo(label: 'Next Trip First', note: 'The header names the next departure and its dates instead of counting trips');

final Map<String, CanvasOptionState> states = <String, CanvasOptionState>{
  'default': (Map<String, Object?> props) {
    final next = props['nextTrip'] as Trip?;
    return Builder(
      builder: (context) {
        final text = Theme.of(context).textTheme;
        return Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text('Next up', style: text.labelMedium),
              if (next == null)
                Text('Nothing booked yet', style: text.titleMedium)
              else ...<Widget>[
                Row(
                  children: <Widget>[
                    Text('${next.city}, ${next.country}', style: text.titleMedium),
                    const SizedBox(width: 8),
                    StatusBadge(label: next.status.label, tone: next.status == TripStatus.booked ? Tone.success : Tone.warning),
                  ],
                ),
                Text(next.dates, style: text.bodyMedium),
              ],
            ],
          ),
        );
      },
    );
  },
};
