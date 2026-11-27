// design-canvas: the exploration options this build holds, by `<canvas>/<question>/<option>`. Installed as
// design-canvas/generated/explore.dart and written again by each round; a hot reload brings a new round's options into the
// running app with no build.
//
// DELETE WITH: the design-canvas/ folder.

import '../flutter/design_canvas.dart';

final Map<String, CanvasOption> canvasOptions = <String, CanvasOption>{};
