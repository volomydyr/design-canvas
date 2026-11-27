// design-canvas: the entrypoint the canvas runs the app from, so nothing in lib/ changes.
//
//   flutter run -d <device> -t design-canvas/flutter/canvas_main.dart \
//     --pid-file design-canvas/rounds/flutter.pid --vmservice-out-file design-canvas/rounds/vm-service.txt
//
// The installer writes the app's package name in place of __APP_PACKAGE__ (the `name:` in pubspec.yaml). The canvas is
// installed before the app's own main, so its host and its service extensions exist before the first frame; the app's main
// then runs exactly as it always does.
//
// DELETE WITH: the design-canvas/ folder.

import 'package:__APP_PACKAGE__/main.dart' as app;

import '../generated/explore.dart' as explore;
import '../project/states.dart' as project;
import 'design_canvas.dart';

void main() {
  DesignCanvas.install(states: project.canvasStates, options: explore.canvasOptions);
  app.main();
}
