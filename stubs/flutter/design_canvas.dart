// design-canvas: the canvas's part inside a Flutter app, for the canvas's own entrypoint only.
//
// The app is started from design-canvas/flutter/canvas_main.dart (`flutter run -t ...`), which calls DesignCanvas.install()
// before the app's own main. Nothing in lib/ changes: the install puts a host above the app's root widget through the binding
// that runApp already asks for the root view, and the app runs exactly as it does for everyone else until a tool asks.
//
// What it gives the tools (tool/drivers/flutter.mjs is the other half, and the wire format is written down there):
//
//   - Service extensions on the Dart VM service: open a frame's address with its pinned state, network rules and a fresh
//     root; read the semantics tree; act on a node; say whether the app is idle; say which project widgets drew what; draw
//     one Design System part alone (RenderRepaintBoundary.toImage).
//   - The marks the capture waits on, as semantics identifiers: canvas-pinned (or canvas-pinned:unknown), explore-state:<key>:
//     <state>, canvas-cell:<set>/<variant>/<state>, canvas-system-ready. The same words as the web's data attributes.
//   - CanvasSlot: an exploration option drawn in place of one element of a real screen, from two local lines in the app's file.
//   - Network rules through HttpOverrides.global: requests held, failed or answered as the frame declares, and every write
//     aborted unless the canvas allows it or an Open releases it once its presses are replayed (ext.designCanvas.release), so
//     exploring the app cannot change the account behind it. A client that does not go
//     through dart:io's HttpClient (a platform HTTP stack, a WebSocket) is not seen.
//
// Nothing here runs in a release build.
//
// DELETE WITH: the design-canvas/ folder.

import 'dart:async';
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io' hide BytesBuilder;
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';

/// A named state: what puts the app's stores and data into it, run before the app's root is built again.
typedef CanvasStatePin = FutureOr<void> Function();

/// One state of an exploration option, drawn with the props the real screen hands its slot.
typedef CanvasOptionState = Widget Function(Map<String, Object?> props);

/// What an option file says about itself.
class OptionInfo {
  const OptionInfo({required this.label, this.note, this.pros, this.cons, this.page = false});

  final String label;
  final String? note;

  /// What the option does well and what it gives up, when the question map asks for notes.
  final String? pros;
  final String? cons;

  /// True when the option composes a whole page rather than one part of a screen.
  final bool page;
}

/// One exploration option: its description and its states. design-canvas/generated/explore.dart lists them by
/// `<canvas>/<question>/<option>`.
class CanvasOption {
  const CanvasOption({required this.info, required this.states});

  final OptionInfo info;
  final Map<String, CanvasOptionState> states;
}

/// The mark words, the contract's (tool/drivers/contract.mjs MARKS).
class CanvasMarks {
  static const String pinned = 'canvas-pinned';
  static const String pinnedUnknown = 'canvas-pinned:unknown';
  static const String systemReady = 'canvas-system-ready';
  static String exploreState(String key, String state) => 'explore-state:$key:$state';
  static String cell(String set, String variant, String state) => 'canvas-cell:$set/$variant/$state';
}

/// A frame's address, read the way tool/drivers/contract.mjs `parseCanvasAddress` reads it, field by field.
class CanvasAddress {
  const CanvasAddress({
    required this.kind,
    required this.route,
    required this.path,
    required this.query,
    required this.hash,
    this.state,
    this.explore,
    this.system,
  });

  /// screen, option or system.
  final String kind;

  /// The app's own address, the canvas's parameters taken out.
  final String route;
  final String path;
  final Map<String, String> query;
  final String hash;

  /// The pinned state (`canvas=`).
  final String? state;
  final CanvasExploreAddress? explore;
  final CanvasSystemAddress? system;

  static final RegExp _optionPage = RegExp(r'^(.*?)/design-canvas/explore/([^/?#]+)/([^/?#]+)/([^/?#]+?)/?$');
  static final RegExp _systemPage = RegExp(r'^(.*?)/design-canvas/system(?:/([^/?#]*))?/?$');

  static String _decode(String text) {
    try {
      return Uri.decodeQueryComponent(text);
    } catch (_) {
      return text;
    }
  }

  /// The address read, or a FormatException with the reason, in the reference parser's words.
  static CanvasAddress parse(String address) {
    var text = address.trim();
    if (RegExp(r'^https?://', caseSensitive: false).hasMatch(text)) {
      final uri = Uri.parse(text);
      text = '${uri.path.isEmpty ? '/' : uri.path}${uri.hasQuery ? '?${uri.query}' : ''}${uri.hasFragment ? '#${uri.fragment}' : ''}';
    }
    if (!text.startsWith('/')) {
      throw FormatException('address ${jsonEncode(address)}: an address is a route starting with /, as the declaration writes it');
    }
    final hashAt = text.indexOf('#');
    final hash = hashAt == -1 ? '' : text.substring(hashAt);
    final beforeHash = hashAt == -1 ? text : text.substring(0, hashAt);
    final queryAt = beforeHash.indexOf('?');
    final pathPart = queryAt == -1 ? beforeHash : beforeHash.substring(0, queryAt);
    final rawQuery = queryAt == -1 ? '' : beforeHash.substring(queryAt + 1);
    final pairs = <({String raw, String key, String value})>[];
    for (final raw in rawQuery.split('&')) {
      if (raw.isEmpty) continue;
      final at = raw.indexOf('=');
      pairs.add((raw: raw, key: _decode(at == -1 ? raw : raw.substring(0, at)), value: _decode(at == -1 ? '' : raw.substring(at + 1))));
    }
    String? valueOf(String key) {
      for (final pair in pairs) {
        if (pair.key == key) return pair.value;
      }
      return null;
    }

    final optionPage = _optionPage.firstMatch(pathPart);
    final systemPage = optionPage == null ? _systemPage.firstMatch(pathPart) : null;
    final slotted = valueOf('explore');
    final ownState = optionPage == null && slotted == null;
    final canvasKeys = <String>{'canvas', 'explore', 'design-canvas-open', if (!ownState) 'state', if (systemPage != null) 'cell'};
    final kept = pairs.where((pair) => !canvasKeys.contains(pair.key)).toList();

    var kind = 'screen';
    var path = pathPart;
    CanvasExploreAddress? explore;
    CanvasSystemAddress? system;
    if (optionPage != null) {
      kind = 'option';
      path = optionPage.group(1)!.isEmpty ? '/' : optionPage.group(1)!;
      explore = CanvasExploreAddress(
        slug: _decode(optionPage.group(2)!),
        question: _decode(optionPage.group(3)!),
        option: _decode(optionPage.group(4)!),
        state: valueOf('state'),
      );
    } else if (systemPage != null) {
      final sets = _decode(systemPage.group(2) ?? '').split(',').map((one) => one.trim()).where((one) => one.isNotEmpty).toList();
      if (sets.isEmpty) throw FormatException('address $address: /design-canvas/system/ names no set');
      kind = 'system';
      path = (systemPage.group(1) ?? '').isEmpty ? '/' : systemPage.group(1)!;
      system = CanvasSystemAddress(sets: sets, cell: valueOf('cell'));
    } else if (slotted != null) {
      final parts = slotted.split('/');
      if (parts.length != 3 || parts.any((part) => part.isEmpty)) {
        throw FormatException('address $address: explore=$slotted is not <canvas>/<question>/<option>');
      }
      explore = CanvasExploreAddress(slug: parts[0], question: parts[1], option: parts[2], state: valueOf('state'));
    }
    final search = kept.map((pair) => pair.raw).join('&');
    return CanvasAddress(
      kind: kind,
      route: '$path${search.isEmpty ? '' : '?$search'}$hash',
      path: path,
      query: <String, String>{for (final pair in kept) pair.key: pair.value},
      hash: hash,
      state: valueOf('canvas'),
      explore: explore,
      system: system,
    );
  }
}

/// A slotted option (`explore=<canvas>/<question>/<option>&state=`) or an option page.
class CanvasExploreAddress {
  const CanvasExploreAddress({required this.slug, required this.question, required this.option, this.state});

  final String slug;
  final String question;
  final String option;
  final String? state;

  String get key => '$slug/$question/$option';
  String get slot => '$slug/$question';
}

/// The Design System specimen (`/design-canvas/system/<sets>?cell=`).
class CanvasSystemAddress {
  const CanvasSystemAddress({required this.sets, this.cell});

  final List<String> sets;
  final String? cell;
}

/// The canvas inside the app. Everything is static: there is one app and one canvas.
class DesignCanvas {
  DesignCanvas._();

  static Map<String, CanvasStatePin> _states = const <String, CanvasStatePin>{};
  static Map<String, CanvasOption> _options = const <String, CanvasOption>{};
  static Map<String, Widget Function()> _specimens = const <String, Widget Function()>{};
  static SemanticsHandle? _semantics;
  static bool _installed = false;

  /// The address of the frame being shown, null for everyone using the app. CanvasSlot listens to it.
  static final ValueNotifier<CanvasAddress?> current = ValueNotifier<CanvasAddress?>(null);

  /// Install the canvas before the app's own main: `states` from design-canvas/project/states.dart, `options` from
  /// design-canvas/generated/explore.dart, and `specimens` (`<set>/<variant>` or `<set>/<variant>/<state>` to a builder) when
  /// the Design System's registry draws parts the screens do not hold.
  static void install({
    Map<String, CanvasStatePin> states = const <String, CanvasStatePin>{},
    Map<String, CanvasOption> options = const <String, CanvasOption>{},
    Map<String, Widget Function()> specimens = const <String, Widget Function()>{},
  }) {
    if (kReleaseMode || _installed) return;
    _installed = true;
    _states = states;
    _options = options;
    _specimens = specimens;
    _CanvasBinding.ensure();
    _semantics = SemanticsBinding.instance.ensureSemantics();
    HttpOverrides.global = _CanvasHttpOverrides(HttpOverrides.current);
    _Runtime.register();
  }

  /// Whether the semantics tree is kept on for the tools.
  static bool get semanticsOn => _semantics != null;
}

/// The binding runApp uses: the app's root widget goes under the canvas's host, which can rebuild it from nothing.
class _CanvasBinding extends WidgetsFlutterBinding {
  static void ensure() {
    if (BindingBase.debugBindingType() == null) _CanvasBinding();
  }

  @override
  Widget wrapWithDefaultView(Widget rootWidget) => super.wrapWithDefaultView(_CanvasHost(child: rootWidget));
}

class _CanvasHost extends StatefulWidget {
  const _CanvasHost({required this.child});

  final Widget child;

  @override
  State<_CanvasHost> createState() => _CanvasHostState();
}

class _CanvasHostState extends State<_CanvasHost> {
  int _generation = 0;
  String? _mark;

  @override
  void initState() {
    super.initState();
    _Runtime.host = this;
  }

  @override
  void dispose() {
    if (identical(_Runtime.host, this)) _Runtime.host = null;
    super.dispose();
  }

  @override
  void reassemble() {
    super.reassemble();
    _Runtime.reassembled += 1;
  }

  /// A new key under the host: every State below starts again, as a page reload does on the web.
  void rebuild() => setState(() {
        _generation += 1;
        _mark = null;
      });

  void mark(String? word) => setState(() => _mark = word);

  @override
  Widget build(BuildContext context) {
    return Semantics(
      container: true,
      identifier: _mark ?? '',
      child: KeyedSubtree(key: ValueKey<int>(_generation), child: widget.child),
    );
  }
}

/// An exploration option drawn in place of one element of a real screen. Local lines wrap that element in the app's file,
/// each marked `design-canvas:local`, the element itself untouched between them:
///
/// ```dart
/// CanvasSlot(name: 'trips/header', props: {'trips': trips}, child: // design-canvas:local
///   TripsHeader(trips: trips),
/// ), // design-canvas:local
/// ```
///
/// A file under lib/ cannot reach this file by a relative import (it sits outside lib/), so its import line names the file's
/// own `file:` address, which is why it stays a local line.
///
/// On a frame whose address names one of this slot's options and a state, that state is drawn here with the screen's props;
/// everywhere else, and for every real user, the element itself.
class CanvasSlot extends StatelessWidget {
  const CanvasSlot({super.key, required this.name, this.props = const <String, Object?>{}, required this.child});

  final String name;
  final Map<String, Object?> props;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<CanvasAddress?>(
      valueListenable: DesignCanvas.current,
      child: child,
      builder: (BuildContext context, CanvasAddress? address, Widget? real) {
        final explore = address?.explore;
        final state = explore?.state;
        if (address == null || address.kind != 'screen' || explore == null || state == null || explore.slot != name) return real!;
        final draw = DesignCanvas._options[explore.key]?.states[state];
        if (draw == null) return real!;
        return Semantics(
          container: true,
          identifier: CanvasMarks.exploreState(explore.key, state),
          child: KeyedSubtree(key: ValueKey<String>('${explore.key}:$state'), child: draw(props)),
        );
      },
    );
  }
}

/// A standalone option, pushed on the app's own navigator so it has the app's theme and localizations.
class _OptionPage extends StatelessWidget {
  const _OptionPage({required this.keyName, required this.state, required this.option});

  final String keyName;
  final String state;
  final CanvasOption option;

  @override
  Widget build(BuildContext context) {
    final drawn = option.states[state]!(const <String, Object?>{});
    return Semantics(
      container: true,
      identifier: CanvasMarks.exploreState(keyName, state),
      child: option.info.page
          ? drawn
          : Material(child: SafeArea(child: Padding(padding: const EdgeInsets.all(32), child: Align(alignment: Alignment.topLeft, child: drawn)))),
    );
  }
}

/// The room around a part drawn alone, in logical pixels, so its shadow and focus ring are in the picture.
const double _room = 16;

/// The text size of the Large text column, the iPhone lane's: SwiftUI's accessibility2 size, body text 33 points over 17.
const double _largeText = 33 / 17;

/// The Design System specimen for a system address: each cell of the named sets the registry can draw, marked.
class _SpecimenPage extends StatelessWidget {
  const _SpecimenPage({required this.cells});

  final List<({String set, String variant, String state, Widget widget})> cells;

  @override
  Widget build(BuildContext context) {
    return Material(
      child: SafeArea(
        child: Semantics(
          container: true,
          identifier: CanvasMarks.systemReady,
          child: ListView(
            padding: const EdgeInsets.all(_room),
            children: <Widget>[
              for (final cell in cells)
                Padding(
                  padding: const EdgeInsets.only(bottom: _room),
                  child: Semantics(
                    container: true,
                    identifier: CanvasMarks.cell(cell.set, cell.variant, cell.state),
                    child: Align(alignment: Alignment.topLeft, child: Padding(padding: const EdgeInsets.all(_room), child: cell.widget)),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// One part alone, in a repaint boundary that gives its exact picture.
class _PartPage extends StatelessWidget {
  const _PartPage({required this.boundary, required this.scope, required this.part, required this.dark, required this.textScale});

  final GlobalKey boundary;
  final FocusScopeNode scope;
  final Widget part;
  final ThemeData? dark;
  final double textScale;

  @override
  Widget build(BuildContext context) {
    Widget drawn = part;
    if (dark != null) drawn = Theme(data: dark!, child: drawn);
    final media = MediaQuery.of(context);
    drawn = MediaQuery(
      data: media.copyWith(
        platformBrightness: dark != null ? Brightness.dark : media.platformBrightness,
        textScaler: textScale == 1 ? media.textScaler : TextScaler.linear(textScale),
      ),
      child: drawn,
    );
    return Material(
      type: MaterialType.transparency,
      child: Align(
        alignment: Alignment.topLeft,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: media.size.width),
          child: RepaintBoundary(
            key: boundary,
            child: Material(
              color: dark?.colorScheme.surface ?? Theme.of(context).colorScheme.surface,
              child: Padding(padding: const EdgeInsets.all(_room), child: FocusScope(node: scope, child: drawn)),
            ),
          ),
        ),
      ),
    );
  }
}

/// A route that shows its page at once, with no transition, over the app's own navigator.
PageRoute<void> _canvasRoute(WidgetBuilder builder) => PageRouteBuilder<void>(
      pageBuilder: (BuildContext context, Animation<double> _, Animation<double> _) => builder(context),
      transitionDuration: Duration.zero,
      reverseTransitionDuration: Duration.zero,
    );

/// A route scope on screen: where the app's own page, a dialog, a sheet or a menu begins in the semantics tree.
class _Scope {
  _Scope(this.kind, this.route, this.semanticsId, this.modal);

  final String kind;
  final int route;
  final int semanticsId;
  final ModalRoute<Object?>? modal;
}

/// One project widget on screen, while the elements are walked.
class _Drawn {
  _Drawn(this.name, this.rect, this.json);

  final String name;
  final Rect rect;
  final Map<String, Object?> json;
}

/// The extensions and everything they share.
class _Runtime {
  static _CanvasHostState? host;
  static int reassembled = 0;
  static final String session = '${DateTime.now().microsecondsSinceEpoch}-${math.Random().nextInt(1 << 30)}';
  static String? press;
  static int _pointer = 9000;

  /// The widgets the last `drew` saw, by type and by what they were handed: what `part` draws alone.
  static final Map<String, Map<String, Widget>> kept = <String, Map<String, Widget>>{};

  static const String _prefix = 'ext.designCanvas.';

  static void register() {
    _extension('ext.designCanvas.open', _open);
    _extension('ext.designCanvas.tree', (_) async => _tree());
    _extension('ext.designCanvas.act', _act);
    _extension('ext.designCanvas.where', (_) async => _where());
    _extension('ext.designCanvas.drew', _drew);
    _extension('ext.designCanvas.part', _part);
    _extension('ext.designCanvas.release', _release);
  }

  /// The app given back to the person after an Open's presses: its writes go out again, the frame's data rules stay, as on the
  /// web. The next `open` sets the guard again.
  static Future<Map<String, Object?>> _release(Map<String, String> params) async {
    _Network.writesAllowed = true;
    return <String, Object?>{'ok': true};
  }

  /// One extension: its answer as one JSON object, or the error's own words as the details of an extension error.
  static void _extension(String name, Future<Map<String, Object?>> Function(Map<String, String> params) handler) {
    assert(name.startsWith(_prefix));
    developer.registerExtension(name, (String method, Map<String, String> params) async {
      try {
        final answer = await handler(params);
        return developer.ServiceExtensionResponse.result(jsonEncode(<String, Object?>{'type': '_extensionType', 'method': method, ...answer}));
      } catch (error) {
        return developer.ServiceExtensionResponse.error(developer.ServiceExtensionResponse.extensionError, '$error');
      }
    });
  }

  static Object? _json(String? text) => text == null || text.isEmpty ? null : jsonDecode(text);

  static Future<void> _frame() => WidgetsBinding.instance.endOfFrame;

  static Future<void> _frames(int count) async {
    for (var i = 0; i < count; i += 1) {
      await _frame();
    }
  }

  /* ---------------------------------------------------------------- open */

  static Future<Map<String, Object?>> _open(Map<String, String> params) async {
    final address = CanvasAddress.parse(params['address'] ?? '');
    final state = host;
    if (state == null) return <String, Object?>{'ok': false, 'why': 'the app has not called runApp yet'};
    _Network.configure(_json(params['network']), _json(params['allow']));
    press = params['press'];

    var known = true;
    if (address.kind == 'option') {
      final explore = address.explore!;
      final option = DesignCanvas._options[explore.key];
      if (option == null) return <String, Object?>{'ok': false, 'why': 'no option ${explore.key} in this build: hot reload after the round writes it'};
      final optionState = explore.state ?? (option.states.isEmpty ? null : option.states.keys.first);
      if (optionState == null || !option.states.containsKey(optionState)) {
        return <String, Object?>{'ok': false, 'why': 'the option ${explore.key} has no state ${optionState ?? '(none)'}; it has ${option.states.keys.join(', ')}'};
      }
    } else if (address.state != null) {
      final pin = DesignCanvas._states[address.state];
      if (pin == null) {
        known = false;
      } else {
        await pin();
      }
    }

    DesignCanvas.current.value = address;
    state.rebuild();
    await _frames(2);

    switch (address.kind) {
      case 'option':
        final explore = address.explore!;
        final option = DesignCanvas._options[explore.key]!;
        final optionState = explore.state ?? option.states.keys.first;
        if (address.path != '/') await _navigate(address.path);
        final navigator = _rootNavigator();
        if (navigator == null) return <String, Object?>{'ok': false, 'why': 'the app has no Navigator to show the option on'};
        unawaited(navigator.push(_canvasRoute((_) => _OptionPage(keyName: explore.key, state: optionState, option: option))));
      case 'system':
        final navigator = _rootNavigator();
        if (navigator == null) return <String, Object?>{'ok': false, 'why': 'the app has no Navigator to show the specimen on'};
        final cells = _specimenCells(address.system!);
        unawaited(navigator.push(_canvasRoute((_) => _SpecimenPage(cells: cells))));
      default:
        await _navigate(address.route);
    }
    await _frames(2);
    state.mark(known ? CanvasMarks.pinned : CanvasMarks.pinnedUnknown);
    await _frame();
    return <String, Object?>{'ok': true, 'known': known, 'route': _routeNow()};
  }

  /// To an app route the way a deep link arrives: the platform's own navigation message, which a Router (go_router included)
  /// and a plain Navigator both take. A Navigator with no Router already starts at its home, so "/" is not pushed again.
  static Future<void> _navigate(String location) async {
    if (location == '/' && _router() == null) return;
    final message = SystemChannels.navigation.codec.encodeMethodCall(
      MethodCall('pushRouteInformation', <String, Object?>{'location': location, 'state': null}),
    );
    final done = Completer<void>();
    ui.channelBuffers.push(SystemChannels.navigation.name, message, (ByteData? _) {
      if (!done.isCompleted) done.complete();
    });
    await done.future.timeout(const Duration(seconds: 5), onTimeout: () {});
    await _frames(2);
  }

  static Element? get _rootElement => WidgetsBinding.instance.rootElement;

  /// Every element, in order, until `visit` says stop.
  static void _walk(bool Function(Element element) visit) {
    var going = true;
    void step(Element element) {
      if (!going) return;
      if (!visit(element)) {
        going = false;
        return;
      }
      element.visitChildren(step);
    }

    final root = _rootElement;
    if (root != null) step(root);
  }

  static NavigatorState? _rootNavigator() {
    NavigatorState? found;
    _walk((Element element) {
      if (element is StatefulElement && element.state is NavigatorState) {
        found = element.state as NavigatorState;
        return false;
      }
      return true;
    });
    return found;
  }

  static Router<Object?>? _router() {
    Router<Object?>? found;
    _walk((Element element) {
      final widget = element.widget;
      if (widget is Router<Object?>) {
        found = widget;
        return false;
      }
      return true;
    });
    return found;
  }

  /// The app's current route: the Router's location, else the name of the page on top.
  static String? _routeNow() {
    final router = _router();
    final uri = router?.routeInformationProvider?.value.uri;
    if (uri != null) return uri.toString();
    String? name;
    for (final scope in _scopes()) {
      if (scope.kind == 'page' && (scope.modal?.isCurrent ?? false)) name = scope.modal?.settings.name ?? name;
    }
    return name;
  }

  /* ---------------------------------------------------------------- the semantics tree */

  static RenderView? get _view => RendererBinding.instance.renderViews.isEmpty ? null : RendererBinding.instance.renderViews.first;

  /// Where each route begins in the semantics tree, and what kind of surface it is.
  static List<_Scope> _scopes() {
    final scopes = <_Scope>[];
    final seen = <int>{};
    _walk((Element element) {
      final widget = element.widget;
      if (widget is Semantics && (widget.properties.scopesRoute ?? false)) {
        RenderObject? render = element.renderObject;
        while (render != null && render.debugSemantics == null) {
          render = render.parent;
        }
        final node = render?.debugSemantics;
        if (node != null && seen.add(node.id)) {
          final drawer = element.findAncestorWidgetOfExactType<Drawer>();
          final modal = ModalRoute.of(element);
          scopes.add(_Scope(_scopeKind(drawer != null, modal), identityHashCode(drawer ?? modal ?? element), node.id, modal));
        }
      }
      return true;
    });
    return scopes;
  }

  static String _scopeKind(bool inDrawer, ModalRoute<Object?>? route) {
    if (inDrawer) return 'sheet';
    if (route == null) return 'page';
    final type = route.runtimeType.toString();
    if (type.contains('BottomSheet') || type.contains('ModalPopup')) return 'sheet';
    if (route is PopupRoute) return type.contains('Menu') || type.contains('Dropdown') ? 'menu' : 'dialog';
    return 'page';
  }

  static Map<String, Object?> _tree() {
    final view = _view;
    final owner = view?.owner?.semanticsOwner;
    final root = owner?.rootSemanticsNode;
    final scale = view?.flutterView.devicePixelRatio ?? 1;
    final scopes = <int, _Scope>{for (final scope in _scopes()) scope.semanticsId: scope};
    final nodes = <Map<String, Object?>>[];
    void visit(SemanticsNode node, int? parent, Matrix4 above) {
      final transform = node.transform == null ? above : (above.clone()..multiply(node.transform!));
      final rect = MatrixUtils.transformRect(transform, node.rect);
      final data = node.getSemanticsData();
      final scope = scopes[node.id];
      nodes.add(<String, Object?>{
        'id': node.id,
        'parent': parent,
        'identifier': data.identifier,
        'label': data.label,
        'value': data.value,
        'hint': data.hint,
        'rect': <double>[rect.left / scale, rect.top / scale, rect.right / scale, rect.bottom / scale],
        'flags': data.flagsCollection.toStrings(),
        'actions': <String>[for (final action in SemanticsAction.values) if (data.hasAction(action)) action.name],
        'role': data.role.name,
        if (scope != null) 'scope': scope.kind,
        if (scope != null) 'route': scope.route,
      });
      if (node.mergeAllDescendantsIntoThisNode) return;
      node.visitChildren((SemanticsNode child) {
        visit(child, node.id, transform);
        return true;
      });
    }

    if (root != null) visit(root, null, Matrix4.identity());
    return <String, Object?>{'route': _routeNow(), 'scale': scale, 'nodes': nodes};
  }

  static SemanticsNode? _node(int id) {
    final root = _view?.owner?.semanticsOwner?.rootSemanticsNode;
    SemanticsNode? found;
    bool look(SemanticsNode node) {
      if (node.id == id) {
        found = node;
        return false;
      }
      node.visitChildren(look);
      return found == null;
    }

    if (root != null) look(root);
    return found;
  }

  /* ---------------------------------------------------------------- acting */

  static const Map<String, SemanticsAction> _actions = <String, SemanticsAction>{
    'tap': SemanticsAction.tap,
    'setText': SemanticsAction.setText,
    'focus': SemanticsAction.focus,
    'showOnScreen': SemanticsAction.showOnScreen,
    'scrollUp': SemanticsAction.scrollUp,
    'scrollDown': SemanticsAction.scrollDown,
  };

  static Future<Map<String, Object?>> _act(Map<String, String> params) async {
    final name = params['action'] ?? '';
    final owner = _view?.owner?.semanticsOwner;
    if (owner == null) return <String, Object?>{'ok': false, 'why': 'the app has no semantics tree yet'};
    final id = int.tryParse(params['id'] ?? '');
    if (name == 'key') return _key(params['text'] ?? '', id, owner);
    final action = _actions[name];
    if (action == null) return <String, Object?>{'ok': false, 'why': 'the app takes no action $name'};
    if (id == null) return <String, Object?>{'ok': false, 'why': '$name needs a node'};
    var node = _node(id);
    if (node == null) return <String, Object?>{'ok': false, 'why': 'node $id is not on the screen any more'};
    // A text field takes text only while it has the focus: it is focused (or tapped) first.
    if (action == SemanticsAction.setText && !node.getSemanticsData().hasAction(action)) {
      final data = node.getSemanticsData();
      final first = data.hasAction(SemanticsAction.focus) ? SemanticsAction.focus : SemanticsAction.tap;
      if (!data.hasAction(first)) return <String, Object?>{'ok': false, 'why': 'node $id takes no text'};
      owner.performAction(id, first);
      await _frames(2);
      node = _node(id);
      if (node == null || !node.getSemanticsData().hasAction(action)) return <String, Object?>{'ok': false, 'why': 'node $id took the focus but no text'};
    }
    if (action != SemanticsAction.showOnScreen && !node.getSemanticsData().hasAction(action)) {
      return <String, Object?>{'ok': false, 'why': 'node $id offers no ${action.name}'};
    }
    owner.performAction(id, action, action == SemanticsAction.setText ? (params['text'] ?? '') : null);
    await _frames(2);
    return <String, Object?>{'ok': true};
  }

  /// Enter is the focused field's own done action (what the keyboard's button does); Tab moves the focus on.
  static Future<Map<String, Object?>> _key(String key, int? id, SemanticsOwner owner) async {
    if (id != null) {
      owner.performAction(id, SemanticsAction.focus);
      await _frames(2);
    }
    final focus = FocusManager.instance.primaryFocus;
    if (key == 'Tab') {
      if (focus == null) return <String, Object?>{'ok': false, 'why': 'nothing has the focus to move on from'};
      focus.nextFocus();
    } else if (key == 'Enter') {
      final field = focus?.context?.findAncestorStateOfType<EditableTextState>();
      if (field == null) return <String, Object?>{'ok': false, 'why': 'no text field has the focus to press Enter in'};
      field.performAction(field.widget.textInputAction ?? (field.widget.maxLines == 1 ? TextInputAction.done : TextInputAction.newline));
    } else {
      return <String, Object?>{'ok': false, 'why': 'the app presses only Enter and Tab, not $key'};
    }
    await _frames(2);
    return <String, Object?>{'ok': true};
  }

  /* ---------------------------------------------------------------- where */

  static Map<String, Object?> _where() {
    final scheduler = SchedulerBinding.instance;
    final idle = !scheduler.hasScheduledFrame && scheduler.schedulerPhase == SchedulerPhase.idle && scheduler.transientCallbackCount == 0;
    return <String, Object?>{
      'route': _routeNow(),
      'idle': idle,
      'reassembled': reassembled,
      'session': session,
      'press': press,
      'blocked': List<String>.of(_Network.blocked),
    };
  }

  /* ---------------------------------------------------------------- what the screen drew */

  /// Where a widget was created (debug builds track it): `{file, line}`, or null.
  static Map<String, Object?>? _location(Widget widget) {
    if (!debugIsWidgetLocalCreation(widget)) return null;
    final json = widget.toDiagnosticsNode().toJsonMap(
          InspectorSerializationDelegate(service: WidgetInspectorService.instance, subtreeDepth: 0),
        );
    final location = json['creationLocation'];
    return location is Map<String, Object?> ? location : null;
  }

  /// A file of the project (under its root, not a package's), as a path from the root; null for anything else.
  static String? _projectFile(Object? file, String root) {
    if (file is! String || root.isEmpty) return null;
    final path = file.startsWith('file://') ? Uri.parse(file).toFilePath() : file;
    if (!path.startsWith('$root/')) return null;
    final relative = path.substring(root.length + 1);
    if (relative.startsWith('.dart_tool/') || relative.startsWith('build/') || relative.contains('/.pub-cache/')) return null;
    return relative;
  }

  static String _typeName(Widget widget) {
    final name = widget.runtimeType.toString();
    final generic = name.indexOf('<');
    return generic == -1 ? name : name.substring(0, generic);
  }

  /// What a widget was handed, from its diagnostics: plain values as themselves, enums by name, callbacks as "fn".
  static Map<String, Object?> _props(Widget widget) {
    final out = <String, Object?>{};
    for (final property in widget.toDiagnosticsNode().getProperties()) {
      final name = property.name;
      if (name == null || name == 'key' || property.level == DiagnosticLevel.hidden || out.length >= 12) continue;
      final value = property.value;
      if (value == null) continue;
      if (value is String || value is num || value is bool) {
        out[name] = value;
      } else if (value is Enum) {
        out[name] = value.name;
      } else if (value is Function) {
        out[name] = 'fn';
      } else {
        out[name] = property.toDescription();
      }
    }
    return out;
  }

  static String _signature(Map<String, Object?> props) {
    final keys = props.keys.toList()..sort();
    return jsonEncode(<String, Object?>{for (final key in keys) key: props[key]});
  }

  static Rect? _rectOf(Element element) {
    final render = element.findRenderObject();
    if (render is! RenderBox || !render.attached || !render.hasSize) return null;
    return MatrixUtils.transformRect(render.getTransformTo(null), Offset.zero & render.size);
  }

  static List<double> _list(Rect rect) => <double>[rect.left, rect.top, rect.right, rect.bottom];

  static bool _sameBox(Rect a, Rect b) =>
      (a.left - b.left).abs() <= 2 && (a.top - b.top).abs() <= 2 && (a.right - b.right).abs() <= 2 && (a.bottom - b.bottom).abs() <= 2;

  /// Each project widget on screen and each framework control the project's code created, with its box in logical pixels.
  static Future<Map<String, Object?>> _drew(Map<String, String> params) async {
    final root = params['root'] ?? '';
    final names = (_json(params['names']) as List<Object?>?)?.whereType<String>().toSet();
    final raw = (_json(params['raw']) as Map<String, Object?>?) ?? const <String, Object?>{};
    final rootWords = <String, String>{'button': 'button', 'text field': 'input', 'select': 'select', 'dialog': 'dialog', 'table': 'table'};
    final items = <Map<String, Object?>>[];
    final controls = <Map<String, Object?>>[];
    kept.clear();

    void visit(Element element, List<_Drawn> around) {
      final widget = element.widget;
      var inner = around;
      final location = _location(widget);
      final file = location == null ? null : _projectFile(location['file'], root);
      if (file != null) {
        final type = _typeName(widget);
        final rect = _rectOf(element);
        final at = '$file:${location!['line']}';
        Element? first;
        element.visitChildren((Element child) => first ??= child);
        final childLocation = first == null ? null : _location(first!.widget);
        final defined = childLocation == null ? null : _projectFile(childLocation['file'], root);
        final project = names != null
            ? names.contains(type)
            : element is ComponentElement && (widget is StatelessWidget || widget is StatefulWidget) && !type.startsWith('_') && defined != null;
        if (project && rect != null) {
          final props = _props(widget);
          final owner = around.isEmpty ? null : around.last;
          final json = <String, Object?>{
            'name': type,
            'at': at,
            'defined': defined,
            'rect': _list(rect),
            'props': props,
            'root': null,
            'in': owner != null && _sameBox(owner.rect, rect) ? owner.name : null,
            'by': owner?.name,
          };
          items.add(json);
          kept.putIfAbsent(type, () => <String, Widget>{}).putIfAbsent(_signature(props), () => widget);
          inner = <_Drawn>[...around, _Drawn(type, rect, json)];
        } else if (raw.containsKey(type) && rect != null) {
          final owner = around.isEmpty ? null : around.last;
          controls.add(<String, Object?>{'type': type, 'at': at, 'rect': _list(rect), 'by': owner?.name});
          // What the nearest project widget draws at its root, when this control fills most of it.
          if (owner != null && owner.json['root'] == null && rect.width * rect.height >= 0.8 * owner.rect.width * owner.rect.height) {
            owner.json['root'] = rootWords[raw[type]] ?? type;
          }
        }
      }
      element.visitChildren((Element child) => visit(child, inner));
    }

    final start = _rootElement;
    if (start != null) visit(start, const <_Drawn>[]);
    return <String, Object?>{'scale': _view?.flutterView.devicePixelRatio ?? 1, 'items': items, 'raw': controls};
  }

  /* ---------------------------------------------------------------- one part alone */

  static List<({String set, String variant, String state, Widget widget})> _specimenCells(CanvasSystemAddress system) {
    final cells = <({String set, String variant, String state, Widget widget})>[];
    final only = system.cell == null ? null : RegExp(r'^variants/([^/]+)/([^/]+)$').firstMatch(system.cell!);
    for (final entry in DesignCanvas._specimens.entries) {
      final parts = entry.key.split('/');
      if (parts.length < 2 || !system.sets.contains(parts[0])) continue;
      final state = parts.length > 2 ? parts[2] : 'default';
      if (only != null && (only.group(1) != parts[1] || only.group(2) != state)) continue;
      cells.add((set: parts[0], variant: parts[1], state: state, widget: entry.value()));
    }
    return cells;
  }

  static ThemeData? _darkTheme() {
    ThemeData? found;
    _walk((Element element) {
      final widget = element.widget;
      if (widget is MaterialApp) {
        found = widget.darkTheme ?? ThemeData(brightness: Brightness.dark, colorSchemeSeed: widget.theme?.colorScheme.primary);
        return false;
      }
      return true;
    });
    return found ?? ThemeData(brightness: Brightness.dark);
  }

  static Future<Map<String, Object?>> _part(Map<String, String> params) async {
    final set = params['set'] ?? '';
    final variant = params['variant'] ?? '';
    final column = params['state'] ?? 'default';
    final scale = double.tryParse(params['scale'] ?? '') ?? 2;
    Widget? part = DesignCanvas._specimens['$set/$variant/$column']?.call();
    final ownColumn = part != null;
    part ??= DesignCanvas._specimens['$set/$variant']?.call();
    final name = params['name'];
    if (part == null && name != null) {
      final byProps = kept[name];
      final props = _json(params['props']);
      if (byProps != null && props is Map<String, Object?>) part = byProps[_signature(props)];
      if (part == null && byProps != null && byProps.isNotEmpty) part = byProps.values.first;
    }
    if (part == null) {
      throw StateError('no widget kept for $set/$variant: open a screen that draws it first, or name it in the specimen registry');
    }
    if (!ownColumn) {
      switch (column) {
        case 'default' || 'pressed' || 'focus' || 'focused' || 'hover' || 'dark' || 'large-text' || 'large text' || 'large':
          break;
        case 'disabled':
          return <String, Object?>{'missing': 'a part kept from a screen cannot be drawn disabled: the specimen registry draws $set/$variant/disabled'};
        default:
          return <String, Object?>{'missing': 'the app draws no $column column for a part'};
      }
    }

    final navigator = _rootNavigator();
    if (navigator == null) throw StateError('the app has no Navigator to draw the part on');
    final boundary = GlobalKey();
    final scope = FocusScopeNode(debugLabel: 'design canvas part');
    final dark = column == 'dark' ? _darkTheme() : null;
    final textScale = column == 'large-text' || column == 'large text' || column == 'large' ? _largeText : 1.0;
    final route = _canvasRoute((_) => _PartPage(boundary: boundary, scope: scope, part: part!, dark: dark, textScale: textScale));
    unawaited(navigator.push(route));
    await _frames(3);
    final strategy = FocusManager.instance.highlightStrategy;
    final undo = <void Function()>[];
    try {
      final box = boundary.currentContext?.findRenderObject();
      if (box is! RenderRepaintBoundary) throw StateError('the part did not draw');
      final center = box.localToGlobal(box.size.center(Offset.zero));
      final pointer = _pointer += 1;
      if (!ownColumn && column == 'pressed') {
        GestureBinding.instance.handlePointerEvent(PointerDownEvent(pointer: pointer, position: center));
        undo.add(() => GestureBinding.instance.handlePointerEvent(PointerCancelEvent(pointer: pointer, position: center)));
        await Future<void>.delayed(const Duration(milliseconds: 350));
      } else if (!ownColumn && column == 'hover') {
        const device = 77;
        GestureBinding.instance.handlePointerEvent(PointerAddedEvent(device: device, position: center, kind: PointerDeviceKind.mouse));
        GestureBinding.instance.handlePointerEvent(PointerHoverEvent(device: device, position: center, kind: PointerDeviceKind.mouse));
        undo.add(() => GestureBinding.instance.handlePointerEvent(PointerRemovedEvent(device: device, position: center, kind: PointerDeviceKind.mouse)));
        await Future<void>.delayed(const Duration(milliseconds: 350));
      } else if (!ownColumn && (column == 'focus' || column == 'focused')) {
        FocusManager.instance.highlightStrategy = FocusHighlightStrategy.alwaysTraditional;
        undo.add(() => FocusManager.instance.highlightStrategy = strategy);
        final first = scope.traversalDescendants.where((FocusNode node) => node.canRequestFocus).firstOrNull;
        if (first == null) return <String, Object?>{'missing': 'the part takes no focus'};
        first.requestFocus();
        await Future<void>.delayed(const Duration(milliseconds: 250));
      }
      await _frames(2);
      final image = await box.toImage(pixelRatio: scale);
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      image.dispose();
      if (bytes == null) throw StateError('the part gave no picture');
      return <String, Object?>{'png': base64Encode(bytes.buffer.asUint8List(bytes.offsetInBytes, bytes.lengthInBytes)), 'scale': scale};
    } finally {
      for (final step in undo.reversed) {
        step();
      }
      if (route.isActive) navigator.removeRoute(route);
      await _frame();
      scope.dispose();
    }
  }
}

/* ------------------------------------------------------------------ network rules */

/// The frame's network rules, as tool/network.mjs reads them: a rule names a GraphQL operation, or with a `/` a part of a
/// request's address. Writes are aborted unless the canvas allows them or the address holds a part of `allowWrites`.
class _Network {
  static List<Map<String, Object?>> rules = const <Map<String, Object?>>[];
  static List<String> allow = const <String>[];
  static bool writesAllowed = false;
  static final List<String> blocked = <String>[];

  /// The message a failed request carries when the rule gives none, the capture's own (network.mjs DEFAULT_FAIL_MESSAGE).
  static const String failMessage = 'The capture made this request fail';

  static void configure(Object? given, Object? allowed) {
    final list = given is List ? given.whereType<Map<String, Object?>>().toList() : <Map<String, Object?>>[];
    writesAllowed = list.any((rule) => rule['writes'] == 'allow');
    rules = list.where((rule) => !rule.containsKey('writes')).toList();
    allow = allowed is List ? allowed.whereType<String>().toList() : <String>[];
    blocked.clear();
  }

  static bool get active => DesignCanvas.current.value != null;

  /// The GraphQL operations a body carries: `{type, name}` each; empty when it is not GraphQL.
  static List<({String type, String? name})> operations(Uri url, List<int> body) {
    Object? payload;
    try {
      payload = body.isEmpty ? null : jsonDecode(utf8.decode(body));
    } catch (_) {
      payload = null;
    }
    if (payload == null && url.queryParameters.containsKey('query')) {
      payload = <String, Object?>{'query': url.queryParameters['query'], 'operationName': url.queryParameters['operationName']};
    }
    final list = payload is List ? payload : <Object?>[payload];
    final out = <({String type, String? name})>[];
    for (final one in list) {
      if (one is! Map || one['query'] is! String) continue;
      final document = (one['query'] as String).trim();
      final found = RegExp(r'^(query|mutation|subscription)\b\s*(\w+)?').firstMatch(document);
      final type = document.startsWith('{') ? 'query' : (found?.group(1) ?? 'unknown');
      out.add((type: type, name: (one['operationName'] as String?) ?? found?.group(2)));
    }
    return out;
  }

  /// The rule for a request, or null.
  static Map<String, Object?>? ruleFor(Uri url, List<({String type, String? name})> operations) {
    final address = url.toString();
    for (final rule in rules) {
      for (final kind in const <String>['hold', 'fail', 'answer']) {
        final value = rule[kind];
        if (value is! String) continue;
        final matches = value.contains('/') ? address.contains(value) : operations.any((one) => one.name == value);
        if (matches) return <String, Object?>{...rule, 'kind': kind, 'url': value.contains('/')};
      }
    }
    return null;
  }

  /// A write the canvas aborts: its label, or null when it may go.
  static String? writeOf(String method, Uri url, List<({String type, String? name})> operations) {
    if (writesAllowed || allow.any((part) => url.toString().contains(part))) return null;
    if (operations.isNotEmpty) {
      final saves = operations.where((one) => one.type != 'query').toList();
      return saves.isEmpty ? null : saves.map((one) => '${one.type} ${one.name ?? '(unnamed)'}').join(', ');
    }
    const reads = <String>{'GET', 'HEAD', 'OPTIONS'};
    return reads.contains(method.toUpperCase()) ? null : '${method.toUpperCase()} ${url.host}${url.path}';
  }

  /// What the server would have said for an answer or a fail.
  static ({int status, Object? body}) bodyOf(Map<String, Object?> rule) {
    final url = rule['url'] == true;
    if (rule['kind'] == 'fail') {
      final message = (rule['message'] as String?) ?? failMessage;
      return url
          ? (status: 500, body: <String, Object?>{'error': message})
          : (status: 200, body: <String, Object?>{'data': null, 'errors': <Object?>[<String, Object?>{'message': message}]});
    }
    if (url) return (status: 200, body: rule['data']);
    return (status: 200, body: <String, Object?>{'data': rule['data'], if (rule['errors'] != null) 'errors': rule['errors']});
  }
}

class _CanvasHttpOverrides extends HttpOverrides {
  _CanvasHttpOverrides(this._previous);

  final HttpOverrides? _previous;

  @override
  HttpClient createHttpClient(SecurityContext? context) =>
      _CanvasHttpClient(_previous?.createHttpClient(context) ?? super.createHttpClient(context));
}

/// The app's HttpClient, unchanged, except that each request it opens decides at its close what the canvas does with it.
class _CanvasHttpClient implements HttpClient {
  _CanvasHttpClient(this._inner);

  final HttpClient _inner;

  @override
  bool get autoUncompress => _inner.autoUncompress;
  @override
  set autoUncompress(bool value) => _inner.autoUncompress = value;
  @override
  Duration? get connectionTimeout => _inner.connectionTimeout;
  @override
  set connectionTimeout(Duration? value) => _inner.connectionTimeout = value;
  @override
  Duration get idleTimeout => _inner.idleTimeout;
  @override
  set idleTimeout(Duration value) => _inner.idleTimeout = value;
  @override
  int? get maxConnectionsPerHost => _inner.maxConnectionsPerHost;
  @override
  set maxConnectionsPerHost(int? value) => _inner.maxConnectionsPerHost = value;
  @override
  String? get userAgent => _inner.userAgent;
  @override
  set userAgent(String? value) => _inner.userAgent = value;
  @override
  void addCredentials(Uri url, String realm, HttpClientCredentials credentials) => _inner.addCredentials(url, realm, credentials);
  @override
  void addProxyCredentials(String host, int port, String realm, HttpClientCredentials credentials) =>
      _inner.addProxyCredentials(host, port, realm, credentials);
  @override
  set authenticate(Future<bool> Function(Uri url, String scheme, String? realm)? f) => _inner.authenticate = f;
  @override
  set authenticateProxy(Future<bool> Function(String host, int port, String scheme, String? realm)? f) => _inner.authenticateProxy = f;
  @override
  set badCertificateCallback(bool Function(X509Certificate cert, String host, int port)? callback) => _inner.badCertificateCallback = callback;
  @override
  set connectionFactory(Future<ConnectionTask<Socket>> Function(Uri url, String? proxyHost, int? proxyPort)? f) => _inner.connectionFactory = f;
  @override
  set findProxy(String Function(Uri url)? f) => _inner.findProxy = f;
  @override
  set keyLog(Function(String line)? callback) => _inner.keyLog = callback;
  @override
  void close({bool force = false}) => _inner.close(force: force);

  Future<HttpClientRequest> _wrap(Future<HttpClientRequest> opened) async => _CanvasRequest(await opened);

  @override
  Future<HttpClientRequest> open(String method, String host, int port, String path) => _wrap(_inner.open(method, host, port, path));
  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) => _wrap(_inner.openUrl(method, url));
  @override
  Future<HttpClientRequest> get(String host, int port, String path) => _wrap(_inner.get(host, port, path));
  @override
  Future<HttpClientRequest> getUrl(Uri url) => _wrap(_inner.getUrl(url));
  @override
  Future<HttpClientRequest> post(String host, int port, String path) => _wrap(_inner.post(host, port, path));
  @override
  Future<HttpClientRequest> postUrl(Uri url) => _wrap(_inner.postUrl(url));
  @override
  Future<HttpClientRequest> put(String host, int port, String path) => _wrap(_inner.put(host, port, path));
  @override
  Future<HttpClientRequest> putUrl(Uri url) => _wrap(_inner.putUrl(url));
  @override
  Future<HttpClientRequest> delete(String host, int port, String path) => _wrap(_inner.delete(host, port, path));
  @override
  Future<HttpClientRequest> deleteUrl(Uri url) => _wrap(_inner.deleteUrl(url));
  @override
  Future<HttpClientRequest> patch(String host, int port, String path) => _wrap(_inner.patch(host, port, path));
  @override
  Future<HttpClientRequest> patchUrl(Uri url) => _wrap(_inner.patchUrl(url));
  @override
  Future<HttpClientRequest> head(String host, int port, String path) => _wrap(_inner.head(host, port, path));
  @override
  Future<HttpClientRequest> headUrl(Uri url) => _wrap(_inner.headUrl(url));
}

/// A request whose body is kept until it is closed, so a GraphQL operation can be read before anything is sent: the headers
/// and body go out only when the canvas lets the request through.
class _CanvasRequest implements HttpClientRequest {
  _CanvasRequest(this._inner);

  final HttpClientRequest _inner;
  final BytesBuilder _body = BytesBuilder(copy: true);
  final Completer<HttpClientResponse> _done = Completer<HttpClientResponse>();

  @override
  bool get bufferOutput => _inner.bufferOutput;
  @override
  set bufferOutput(bool value) => _inner.bufferOutput = value;
  @override
  int get contentLength => _inner.contentLength;
  @override
  set contentLength(int value) => _inner.contentLength = value;
  @override
  Encoding get encoding => _inner.encoding;
  @override
  set encoding(Encoding value) => _inner.encoding = value;
  @override
  bool get followRedirects => _inner.followRedirects;
  @override
  set followRedirects(bool value) => _inner.followRedirects = value;
  @override
  int get maxRedirects => _inner.maxRedirects;
  @override
  set maxRedirects(int value) => _inner.maxRedirects = value;
  @override
  bool get persistentConnection => _inner.persistentConnection;
  @override
  set persistentConnection(bool value) => _inner.persistentConnection = value;
  @override
  HttpConnectionInfo? get connectionInfo => _inner.connectionInfo;
  @override
  List<Cookie> get cookies => _inner.cookies;
  @override
  HttpHeaders get headers => _inner.headers;
  @override
  String get method => _inner.method;
  @override
  Uri get uri => _inner.uri;
  @override
  Future<HttpClientResponse> get done => _done.future;

  @override
  void abort([Object? exception, StackTrace? stackTrace]) {
    _inner.abort(exception, stackTrace);
    if (!_done.isCompleted) _done.completeError(exception ?? const HttpException('aborted'), stackTrace);
  }

  @override
  void add(List<int> data) => _body.add(data);
  @override
  void addError(Object error, [StackTrace? stackTrace]) => _inner.addError(error, stackTrace);
  @override
  Future<void> addStream(Stream<List<int>> stream) => stream.forEach(_body.add);
  @override
  Future<void> flush() async {}
  @override
  void write(Object? object) => _body.add(encoding.encode('$object'));
  @override
  void writeAll(Iterable<Object?> objects, [String separator = '']) => write(objects.join(separator));
  @override
  void writeCharCode(int charCode) => write(String.fromCharCode(charCode));
  @override
  void writeln([Object? object = '']) => write('$object\n');

  @override
  Future<HttpClientResponse> close() {
    if (_done.isCompleted) return _done.future;
    final body = _body.takeBytes();
    if (!_Network.active) {
      _send(body);
      return _done.future;
    }
    final operations = _Network.operations(uri, body);
    final rule = _Network.ruleFor(uri, operations);
    if (rule != null) {
      _inner.abort();
      if (rule['kind'] == 'hold') return _done.future;
      final answer = _Network.bodyOf(rule);
      _done.complete(_CanvasResponse(answer.status, utf8.encode(jsonEncode(answer.body))));
      return _done.future;
    }
    final write = _Network.writeOf(method, uri, operations);
    if (write != null) {
      _inner.abort();
      _Network.blocked.add(write);
      if (_Network.blocked.length > 20) _Network.blocked.removeAt(0);
      _done.completeError(HttpException('the design canvas blocked a write while it photographs the app: $write', uri: uri));
      return _done.future;
    }
    _send(body);
    return _done.future;
  }

  void _send(List<int> body) {
    if (body.isNotEmpty) _inner.add(body);
    _inner.close().then(_done.complete, onError: _done.completeError);
  }
}

/// The canvas's own answer to a request, a JSON body.
class _CanvasResponse extends StreamView<List<int>> implements HttpClientResponse {
  _CanvasResponse(this.statusCode, List<int> body)
      : _length = body.length,
        super(Stream<List<int>>.value(body));

  final int _length;

  @override
  final int statusCode;
  @override
  final HttpHeaders headers = _CanvasHeaders();
  @override
  X509Certificate? get certificate => null;
  @override
  HttpClientResponseCompressionState get compressionState => HttpClientResponseCompressionState.notCompressed;
  @override
  HttpConnectionInfo? get connectionInfo => null;
  @override
  int get contentLength => _length;
  @override
  List<Cookie> get cookies => const <Cookie>[];
  @override
  Future<Socket> detachSocket() => Future<Socket>.error(const HttpException('the design canvas answered this request itself'));
  @override
  bool get isRedirect => false;
  @override
  bool get persistentConnection => false;
  @override
  String get reasonPhrase => statusCode == 200 ? 'OK' : 'Internal Server Error';
  @override
  Future<HttpClientResponse> redirect([String? method, Uri? url, bool? followLoops]) =>
      Future<HttpClientResponse>.error(const HttpException('the design canvas answered this request itself'));
  @override
  List<RedirectInfo> get redirects => const <RedirectInfo>[];
}

/// The headers of the canvas's own answer: a JSON body, nothing else.
class _CanvasHeaders implements HttpHeaders {
  final Map<String, List<String>> _values = <String, List<String>>{
    HttpHeaders.contentTypeHeader: <String>['application/json; charset=utf-8'],
  };

  @override
  bool chunkedTransferEncoding = false;
  @override
  int contentLength = -1;
  @override
  ContentType? contentType = ContentType.json;
  @override
  DateTime? date;
  @override
  DateTime? expires;
  @override
  String? host;
  @override
  DateTime? ifModifiedSince;
  @override
  bool persistentConnection = false;
  @override
  int? port;

  @override
  List<String>? operator [](String name) => _values[name.toLowerCase()];
  @override
  String? value(String name) => _values[name.toLowerCase()]?.join(',');
  @override
  void add(String name, Object value, {bool preserveHeaderCase = false}) =>
      _values.putIfAbsent(name.toLowerCase(), () => <String>[]).add('$value');
  @override
  void set(String name, Object value, {bool preserveHeaderCase = false}) => _values[name.toLowerCase()] = <String>['$value'];
  @override
  void remove(String name, Object value) => _values[name.toLowerCase()]?.remove('$value');
  @override
  void removeAll(String name) => _values.remove(name.toLowerCase());
  @override
  void forEach(void Function(String name, List<String> values) action) => _values.forEach(action);
  @override
  void noFolding(String name) {}
  @override
  void clear() => _values.clear();
}
