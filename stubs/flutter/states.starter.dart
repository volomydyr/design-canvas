// design-canvas: the named states, and the only file that touches this app's stores or data. Installed as
// design-canvas/project/states.dart.
//
// Optional. A state is what a person would have had to do to see a screen that way: an empty list, a failed load, a signed-out
// user. The canvas names one in a frame's address (`?canvas=<id>`) and runs its pin before the app's root is built again, so
// every screen reads the pinned data as it builds. A name this map does not have marks the frame canvas-pinned:unknown, and the
// capture fails that frame rather than photograph the default under the state's name.
//
// Write down the facts each pin relies on, each one verified in the code: which stores are singletons the pin can set, which
// are created inside the widget tree (rebuilt fresh on every frame, so a pin cannot reach them), and which data comes from a
// network request (a frame's network rules answer those instead of a pin).
//
// DELETE WITH: the design-canvas/ folder.

import '../flutter/design_canvas.dart';

/// Every state the declaration may name. Replace with one entry per named state.
final Map<String, CanvasStatePin> canvasStates = <String, CanvasStatePin>{};
