// design-canvas: one exploration option, design-canvas/project/explore/<canvas>/<question>/<n>_<name>.dart (the option's id
// stays <n>-<name>). Made only of the app's own widgets, so the picture is the product's real code.
//
// `states` draws each state the question map names, with the props the real screen hands its slot (an empty map on an option
// page). `page: true` when the option composes a whole page rather than one part of a screen.
//
// DELETE WITH: the design-canvas/ folder.

// An option's file name starts with its number, which Dart's file naming lint does not expect.
// ignore_for_file: file_names

import 'package:flutter/widgets.dart';

import '../../../../flutter/design_canvas.dart';

const OptionInfo option = OptionInfo(label: 'Replace with the option in a few words', note: 'What it changes, in one sentence');

final Map<String, CanvasOptionState> states = <String, CanvasOptionState>{
  'default': (Map<String, Object?> props) => const SizedBox.shrink(),
};
