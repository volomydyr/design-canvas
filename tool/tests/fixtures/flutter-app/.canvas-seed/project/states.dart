// design-canvas: the named states. The trips live in one object for as long as the app runs (TripRepository.instance, no
// server and no database), and every screen reads it as it builds, so a pin replaces its list before the app's root is built
// again.

import 'package:trips/data/trip_repository.dart';

import '../flutter/design_canvas.dart';

final Map<String, CanvasStatePin> canvasStates = <String, CanvasStatePin>{
  'empty': () => TripRepository.instance.replaceAll(const []),
};
