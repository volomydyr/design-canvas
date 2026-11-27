// design-canvas: the canvas driver. One UI test that does not end on its own: it serves commands on a local port and drives
// whichever installed app it is told to, by bundle id, so the start of a test run is paid once per run, not once per frame.
//
// It is started by `xcodebuild test-without-building` with three values that xcodebuild hands the runner with their
// `TEST_RUNNER_` prefix taken off: CANVAS_PORT (the port to listen on, on this Mac's loopback, which the simulator shares),
// CANVAS_APP (the app's bundle id) and CANVAS_TOKEN (the run's token, which every request carries; CanvasServer.swift refuses
// the rest). Each request is one HTTP POST whose body is one JSON command; the reply is one JSON object, always with `ok`, and
// `why` in words when it is false. tool/drivers/xcuitest.mjs is the client.
//
//   alive                               { ok, app, state }
//   launch { app?, args, env }          the app started fresh with these launch arguments and environment; `alert` names a
//                                       system alert that was answered (below)
//   openurl { url }                     a link opened in the app
//   tap { x, y }                        a press at a point, in points from the app window's top-left
//   hold { x, y, ms }                   a press held at a point for ms milliseconds, then let go
//   type { x?, y?, text, clear? }       a press at the point when given, `clear` deletes, then the text typed
//   key { name }                        Enter, Tab, Delete, Escape, Space, or one character
//   swipe { x, y, toX, toY }            a drag from one point to the other, held at the end so it stops there
//   tree                                { ok, tree }: the app's accessibility snapshot (CanvasSnapshot.swift); `alert` as for launch
//   quit                                the test ends, and the runner with it
//
// A system alert (a permission prompt, a notification request) is drawn by SpringBoard over the app, outside the app's tree, and
// would be in the picture. Right after a launch and before each tree, an alert that is there is answered with its last button
// (the allowing one on a two-button permission prompt) and the reply says which, so the client can tell it happened.
//
// DELETE WITH: the design-canvas/ folder.

import Foundation
import XCTest

final class CanvasDriverTests: XCTestCase {
    /// Failures XCTest records while a command runs, read back by the command as its `why`.
    nonisolated(unsafe) static var issues: [String] = []

    override func setUp() {
        super.setUp()
        // A failed press is an answer to the client, never the end of the run.
        continueAfterFailure = true
    }

    override func record(_ issue: XCTIssue) {
        CanvasDriverTests.issues.append(issue.compactDescription)
        super.record(issue)
    }

    @MainActor
    func testServe() throws {
        let environment = ProcessInfo.processInfo.environment
        guard let portText = environment["CANVAS_PORT"], let port = UInt16(portText) else {
            XCTFail("CANVAS_PORT is not set: start the runner with TEST_RUNNER_CANVAS_PORT=<port>")
            return
        }
        guard let token = environment["CANVAS_TOKEN"], !token.isEmpty else {
            XCTFail("CANVAS_TOKEN is not set: start the runner with TEST_RUNNER_CANVAS_TOKEN=<the run's token>")
            return
        }
        let driver = CanvasDriver(bundleId: environment["CANVAS_APP"] ?? "")
        let server = try CanvasServer(port: port, token: token) { command in driver.handle(command) }
        server.start()
        print("design-canvas driver listening on 127.0.0.1:\(port) for \(driver.bundleId)")
        // The main run loop serves the commands (they run on the main queue, as XCUITest requires) until one says quit.
        while !driver.finished {
            _ = RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.2))
        }
        server.stop()
    }
}

@MainActor
final class CanvasDriver {
    private(set) var bundleId: String
    private(set) var finished = false
    private var app: XCUIApplication?

    init(bundleId: String) {
        self.bundleId = bundleId
    }

    private func current() -> XCUIApplication {
        if let app { return app }
        let made = XCUIApplication(bundleIdentifier: bundleId)
        app = made
        return made
    }

    func handle(_ command: [String: Any]) -> [String: Any] {
        CanvasDriverTests.issues.removeAll()
        let name = command["cmd"] as? String ?? ""
        var reply: [String: Any]
        switch name {
        case "alive": reply = alive()
        case "launch": reply = launch(command)
        case "openurl": reply = openURL(command)
        case "tap": reply = tap(command)
        case "hold": reply = hold(command)
        case "type": reply = type(command)
        case "key": reply = key(command)
        case "swipe": reply = swipe(command)
        case "tree": reply = tree()
        case "quit":
            finished = true
            reply = ["ok": true]
        default: reply = ["ok": false, "why": "the canvas driver has no command \"\(name)\""]
        }
        if let issue = CanvasDriverTests.issues.first, reply["ok"] as? Bool == true {
            reply = ["ok": false, "why": issue]
        }
        return reply
    }

    private func alive() -> [String: Any] {
        ["ok": true, "app": bundleId, "state": stateName(app?.state ?? .unknown)]
    }

    private func launch(_ command: [String: Any]) -> [String: Any] {
        if let other = command["app"] as? String, !other.isEmpty, other != bundleId {
            bundleId = other
            app = nil
        }
        guard !bundleId.isEmpty else { return ["ok": false, "why": "no app to launch: start the runner with TEST_RUNNER_CANVAS_APP=<bundle id>"] }
        let app = current()
        app.launchArguments = command["args"] as? [String] ?? []
        app.launchEnvironment = command["env"] as? [String: String] ?? [:]
        // launch() stops a running copy first, so every Open starts from a fresh app.
        app.launch()
        let alert = answerSystemAlert()
        let state = app.state
        if state != .runningForeground {
            return ["ok": false, "why": "\(bundleId) did not come to the front after its launch (it is \(stateName(state)))"]
        }
        var reply: [String: Any] = ["ok": true, "state": stateName(state)]
        if let alert { reply["alert"] = alert }
        return reply
    }

    /// A system alert over the app, answered: SpringBoard's first alert, if one is showing, pressed on its last button. Returns
    /// what was pressed, in words, or nil when no alert was there.
    private func answerSystemAlert() -> String? {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let alert = springboard.alerts.firstMatch
        guard alert.exists else { return nil }
        let buttons = alert.buttons
        guard buttons.count > 0 else { return nil }
        let last = buttons.element(boundBy: buttons.count - 1)
        let title = alert.label
        let label = last.label
        last.tap()
        return "a system alert (\"\(title)\") was answered with \"\(label)\""
    }

    private func openURL(_ command: [String: Any]) -> [String: Any] {
        guard let text = command["url"] as? String, let url = URL(string: text) else { return ["ok": false, "why": "openurl needs a url"] }
        current().open(url)
        return ["ok": true]
    }

    /// A point in the app's window, from the snapshot's coordinates (the window's top-left is the screen's on a phone).
    private func point(_ command: [String: Any], _ xKey: String = "x", _ yKey: String = "y") -> XCUICoordinate? {
        guard let x = number(command[xKey]), let y = number(command[yKey]) else { return nil }
        let app = current()
        let origin = app.frame.origin
        return app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: x - origin.x, dy: y - origin.y))
    }

    private func tap(_ command: [String: Any]) -> [String: Any] {
        guard let at = point(command) else { return ["ok": false, "why": "tap needs x and y"] }
        at.tap()
        return ["ok": true]
    }

    /// A press held down at a point for `ms` milliseconds, then let go: the Design System's Pressed state is photographed by the
    /// canvas while the press is held, from outside the runner.
    private func hold(_ command: [String: Any]) -> [String: Any] {
        guard let at = point(command) else { return ["ok": false, "why": "hold needs x and y"] }
        let ms = number(command["ms"]) ?? 700
        at.press(forDuration: max(0.1, ms / 1000))
        return ["ok": true]
    }

    private func type(_ command: [String: Any]) -> [String: Any] {
        guard let text = command["text"] as? String else { return ["ok": false, "why": "type needs text"] }
        if command["x"] != nil || command["y"] != nil {
            guard let at = point(command) else { return ["ok": false, "why": "type takes x and y together"] }
            at.tap()
        }
        let app = current()
        if let clear = number(command["clear"]), clear > 0 {
            app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: Int(clear)))
        }
        if !text.isEmpty { app.typeText(text) }
        return ["ok": true]
    }

    private func key(_ command: [String: Any]) -> [String: Any] {
        guard let name = command["name"] as? String, !name.isEmpty else { return ["ok": false, "why": "key needs a name"] }
        let typed: String
        switch name.lowercased() {
        case "enter", "return": typed = "\n"
        case "tab": typed = "\t"
        case "backspace", "delete": typed = XCUIKeyboardKey.delete.rawValue
        case "escape": typed = XCUIKeyboardKey.escape.rawValue
        case "space": typed = " "
        default:
            guard name.count == 1 else { return ["ok": false, "why": "no key named \"\(name)\": Enter, Tab, Delete, Escape, Space or one character"] }
            typed = name
        }
        current().typeText(typed)
        return ["ok": true]
    }

    private func swipe(_ command: [String: Any]) -> [String: Any] {
        guard let from = point(command), let to = point(command, "toX", "toY") else { return ["ok": false, "why": "swipe needs x, y, toX and toY"] }
        from.press(forDuration: 0.05, thenDragTo: to, withVelocity: .default, thenHoldForDuration: 0.1)
        return ["ok": true]
    }

    private func tree() -> [String: Any] {
        let app = current()
        let alert = answerSystemAlert()
        do {
            let snapshot = try app.snapshot()
            var reply: [String: Any] = ["ok": true, "state": stateName(app.state), "tree": CanvasSnapshot.json(snapshot)]
            if let alert { reply["alert"] = alert }
            return reply
        } catch {
            return ["ok": false, "why": "the app's tree could not be read: \(error.localizedDescription)"]
        }
    }

    private func number(_ value: Any?) -> CGFloat? {
        if let value = value as? NSNumber { return CGFloat(truncating: value) }
        return nil
    }
}

func stateName(_ state: XCUIApplication.State) -> String {
    switch state {
    case .notRunning: return "notRunning"
    case .runningBackgroundSuspended: return "runningBackgroundSuspended"
    case .runningBackground: return "runningBackground"
    case .runningForeground: return "runningForeground"
    default: return "unknown"
    }
}
