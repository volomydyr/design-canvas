// design-canvas: the canvas's part inside an iPhone app.
//
// One local line starts it, first thing in the app:
//
//   init() { DesignCanvas.start() } // design-canvas:local                     (the SwiftUI App)
//   DesignCanvas.start() // design-canvas:local                                (UIKit: first line of didFinishLaunching)
//
// It does nothing at all unless the canvas launched the app. The canvas passes one frame address as a launch argument
// (`-designCanvasAddress`), the press count of an Open (`-designCanvasPress`) and the frame's network rules as JSON in the
// environment (`DESIGN_CANVAS_NETWORK`): the names in tool/drivers/contract.mjs. The address is the web frame's own:
//
//   /orders?canvas=<state>                                   the screen with a pinned state
//   /checkout?explore=<canvas>/<question>/<option>&state=<s> an exploration's option drawn in the real screen (CanvasSlot)
//   /design-canvas/explore/<canvas>/<question>/<option>      an option that is a whole new screen
//   /design-canvas/system/<set>,<set>?cell=<key>             the Design System's parts, drawn alone
//
// What it does when launched by the canvas:
//   - animations off, so a picture is the screen at rest
//   - the pinned state applied before the first view, through `DesignCanvasStates` (design-canvas/project/states.swift)
//   - network rules answered by a URLProtocol, in URLSession.shared and in every session made from the default or ephemeral
//     configuration; every write (a non-GET request, a GraphQL mutation) is aborted unless the canvas allows writes, or until
//     the Open that launched the app releases it (`DesignCanvasRelease`): its presses replayed, the app is the person's
//   - an option page, the specimen sheet or a pinned route (`DesignCanvasRoutes`, design-canvas/project/routes.swift) shown in
//     a window over the app, so the app's own files need no second line
//   - the boxes of the Design System's parts on screen (`DesignCanvasPart`, two local lines in each part's file), written to the
//     app's temporary folder when the canvas asks, so a screen picture records where each part sits
//   - marks as accessibility identifiers the canvas's driver reads: `canvas-pinned` (or `canvas-pinned:unknown`),
//     `explore-state:<key>:<state>`, `canvas-cell:<set>/<variant>/<state>`, `canvas-system-ready`
//
// The registries are found by their Objective-C names, so each one is optional and the app builds without any of them:
// `DesignCanvasStates`, `DesignCanvasRoutes`, `DesignCanvasOptions` (generated/ios/CanvasOptions.swift) and
// `DesignCanvasSpecimens` (generated/ios/CanvasSpecimens.swift), each a class conforming to the protocol below with its name.
//
// Needs Swift 6.1 or later (Xcode 16.3): `nonisolated` on a type keeps the parts that run off the main thread working in an
// app whose default isolation is the main actor.
//
// DELETE WITH: the design-canvas/ folder.

import Foundation

#if canImport(ObjectiveC)
import ObjectiveC
#endif
#if canImport(notify)
import notify
#endif
#if canImport(UIKit)
import SwiftUI
import UIKit
#endif

// MARK: - Launch inputs and marks

/// Where the canvas's launch inputs arrive. A `-name value` launch argument lands in UserDefaults under `name`.
nonisolated enum DesignCanvasLaunch {
  static let addressKey = "designCanvasAddress"
  static let pressKey = "designCanvasPress"
  static let networkVariable = "DESIGN_CANVAS_NETWORK"

  /// The address as launched, or nil when the canvas did not launch the app.
  static var address: String? { UserDefaults.standard.string(forKey: addressKey).flatMap { $0.isEmpty ? nil : $0 } }
  static var network: String? { ProcessInfo.processInfo.environment[networkVariable].flatMap { $0.isEmpty ? nil : $0 } }
}

/// The mark words, identical to MARKS in tool/drivers/contract.mjs.
nonisolated enum DesignCanvasMarks {
  static let pinned = "canvas-pinned"
  static let pinnedUnknown = "canvas-pinned:unknown"
  static let systemReady = "canvas-system-ready"
  static func exploreState(_ key: String, _ state: String) -> String { "explore-state:\(key):\(state)" }
  static func cell(_ set: String, _ variant: String, _ state: String) -> String { "canvas-cell:\(set)/\(variant)/\(state)" }
}

// MARK: - The address

/// One frame's address, read exactly as `parseCanvasAddress` in tool/drivers/contract.mjs reads it, field by field.
nonisolated struct DesignCanvasAddress: Equatable, Sendable {
  nonisolated enum Kind: String, Sendable {
    case screen, option, system
  }

  nonisolated struct Explore: Equatable, Sendable {
    let slug: String
    let question: String
    let option: String
    let state: String?
    var key: String { "\(slug)/\(question)/\(option)" }
  }

  nonisolated struct System: Equatable, Sendable {
    let sets: [String]
    let cell: String?
  }

  nonisolated struct Refusal: Error, CustomStringConvertible, Sendable {
    let description: String
  }

  let kind: Kind
  /// The app's own address with the canvas's parameters taken out.
  let route: String
  let path: String
  let query: [String: String]
  let hash: String
  /// The pinned state (`?canvas=`).
  let state: String?
  let explore: Explore?
  let system: System?

  private static let optionPage = try! NSRegularExpression(pattern: "^(.*?)/design-canvas/explore/([^/?#]+)/([^/?#]+)/([^/?#]+?)/?$")
  private static let systemPage = try! NSRegularExpression(pattern: "^(.*?)/design-canvas/system(?:/([^/?#]*))?/?$")

  private static func decode(_ text: String) -> String {
    text.replacingOccurrences(of: "+", with: " ").removingPercentEncoding ?? text
  }

  private static func quoted(_ text: String) -> String {
    let data = (try? JSONSerialization.data(withJSONObject: text, options: [.fragmentsAllowed])) ?? Data()
    return String(decoding: data, as: UTF8.self)
  }

  /// The capture groups of a whole-string match, nil for a group that took no part.
  private static func groups(_ pattern: NSRegularExpression, _ text: String) -> [String?]? {
    let whole = NSRange(text.startIndex..., in: text)
    guard let found = pattern.firstMatch(in: text, range: whole) else { return nil }
    return (1..<found.numberOfRanges).map { at in
      let range = found.range(at: at)
      guard range.location != NSNotFound, let bounds = Range(range, in: text) else { return nil }
      return String(text[bounds])
    }
  }

  static func parse(_ address: String) throws -> DesignCanvasAddress {
    var text = address.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.range(of: "^https?://", options: [.regularExpression, .caseInsensitive]) != nil {
      guard let parts = URLComponents(string: text) else { throw Refusal(description: "address \(quoted(address)): not a readable address") }
      let path = parts.percentEncodedPath.isEmpty ? "/" : parts.percentEncodedPath
      text = path + (parts.percentEncodedQuery.map { "?\($0)" } ?? "") + (parts.percentEncodedFragment.map { "#\($0)" } ?? "")
    }
    guard text.hasPrefix("/") else {
      throw Refusal(description: "address \(quoted(address)): an address is a route starting with /, as the declaration writes it")
    }
    let hashStart = text.firstIndex(of: "#")
    let hash = hashStart.map { String(text[$0...]) } ?? ""
    let beforeHash = hashStart.map { String(text[..<$0]) } ?? text
    let queryStart = beforeHash.firstIndex(of: "?")
    let pathPart = queryStart.map { String(beforeHash[..<$0]) } ?? beforeHash
    let search = queryStart.map { String(beforeHash[beforeHash.index(after: $0)...]) } ?? ""
    let pairs: [(raw: String, key: String, value: String)] = search.split(separator: "&", omittingEmptySubsequences: true).map { piece in
      let raw = String(piece)
      guard let equals = raw.firstIndex(of: "=") else { return (raw, decode(raw), "") }
      return (raw, decode(String(raw[..<equals])), decode(String(raw[raw.index(after: equals)...])))
    }
    func valueOf(_ key: String) -> String? { pairs.first { $0.key == key }?.value }

    let option = groups(optionPage, pathPart)
    let system = option == nil ? groups(systemPage, pathPart) : nil
    let slotted = valueOf("explore")
    let ownState = option == nil && slotted == nil
    var canvasKeys: Set<String> = ["canvas", "explore", "design-canvas-open"]
    if !ownState { canvasKeys.insert("state") }
    if system != nil { canvasKeys.insert("cell") }
    let kept = pairs.filter { !canvasKeys.contains($0.key) }

    var kind = Kind.screen
    var path = pathPart
    var explore: Explore?
    var specimen: System?
    if let option {
      kind = .option
      path = option[0].flatMap { $0.isEmpty ? nil : $0 } ?? "/"
      explore = Explore(slug: decode(option[1] ?? ""), question: decode(option[2] ?? ""), option: decode(option[3] ?? ""), state: valueOf("state"))
    } else if let system {
      let sets = decode(system[1] ?? "").split(separator: ",", omittingEmptySubsequences: false)
        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        .filter { !$0.isEmpty }
      if sets.isEmpty { throw Refusal(description: "address \(address): /design-canvas/system/ names no set") }
      kind = .system
      path = system[0].flatMap { $0.isEmpty ? nil : $0 } ?? "/"
      specimen = System(sets: sets, cell: valueOf("cell"))
    } else if let slotted {
      let parts = slotted.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
      if parts.count != 3 || parts.contains(where: \.isEmpty) {
        throw Refusal(description: "address \(address): explore=\(slotted) is not <canvas>/<question>/<option>")
      }
      explore = Explore(slug: parts[0], question: parts[1], option: parts[2], state: valueOf("state"))
    }
    let keptSearch = kept.map(\.raw).joined(separator: "&")
    var query: [String: String] = [:]
    for pair in kept { query[pair.key] = pair.value }
    return DesignCanvasAddress(
      kind: kind,
      route: path + (keptSearch.isEmpty ? "" : "?\(keptSearch)") + hash,
      path: path,
      query: query,
      hash: hash,
      state: valueOf("canvas"),
      explore: explore,
      system: specimen
    )
  }
}

// MARK: - Network rules

/// The frame's network rules, as tool/network.mjs applies them in the browser: `hold` (never answered), `fail` (an address: 500
/// with `{ "error": message }`; a GraphQL operation: `{ "data": null, "errors": [{ "message" }] }`), `answer` (200 with `data`,
/// or a GraphQL payload), and `{ "writes": "allow" }`. A rule naming something with a `/` matches a part of the request's
/// address; any other name is a GraphQL operation. Everything a rule does not name and that only reads goes out untouched.
nonisolated enum DesignCanvasNetwork {
  static let defaultFailMessage = "The capture made this request fail"
  static let handledKey = "DesignCanvasHandled"
  static let reportName = "design-canvas-network.json"

  struct Rule: Sendable {
    let kind: String
    let target: String
    let address: Bool
    let status: Int
    let body: Data
    var label: String { "\(kind) \(target)" }
  }

  struct Setup: Sendable {
    let active: Bool
    let rules: [Rule]
    let writesAllowed: Bool
  }

  /// Read once: the launch inputs never change while the app runs.
  static let setup: Setup = {
    let active = DesignCanvasLaunch.address != nil || DesignCanvasLaunch.network != nil
    guard active, let text = DesignCanvasLaunch.network, let list = (try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? [[String: Any]] else {
      return Setup(active: active, rules: [], writesAllowed: false)
    }
    var rules: [Rule] = []
    var writesAllowed = false
    for entry in list {
      if let writes = entry["writes"] as? String {
        writesAllowed = writes == "allow"
        continue
      }
      guard let kind = ["hold", "fail", "answer"].first(where: { entry[$0] is String }), let target = entry[kind] as? String else { continue }
      let address = target.contains("/")
      let message = entry["message"] as? String ?? defaultFailMessage
      let data = entry["data"] ?? NSNull()
      var payload: Any
      if address {
        payload = kind == "fail" ? ["error": message] : data
      } else if kind == "fail" {
        payload = ["data": NSNull(), "errors": [["message": message]]]
      } else {
        var graph: [String: Any] = ["data": data]
        if let errors = entry["errors"] { graph["errors"] = errors }
        payload = graph
      }
      let body = (try? JSONSerialization.data(withJSONObject: payload, options: [.fragmentsAllowed, .sortedKeys])) ?? Data("null".utf8)
      rules.append(Rule(kind: kind, target: target, address: address, status: address && kind == "fail" ? 500 : 200, body: body))
    }
    return Setup(active: true, rules: rules, writesAllowed: writesAllowed)
  }()

  private static let installation: Bool = {
    guard setup.active else { return false }
    DesignCanvasRelease.shared.listen()
    URLProtocol.registerClass(DesignCanvasURLProtocol.self)
    addProtocol(to: "defaultSessionConfiguration")
    addProtocol(to: "ephemeralSessionConfiguration")
    DesignCanvasHits.shared.write()
    return true
  }()

  /// Registers the protocol once, when the canvas launched the app; does nothing otherwise.
  static func install() {
    _ = installation
  }

  /// Sessions built from their own configuration never consult URLProtocol's registered classes, so the two configuration
  /// factories are made to list the canvas's protocol first. A configuration made with its plain initializer is not covered.
  private static func addProtocol(to selectorName: String) {
    #if canImport(ObjectiveC)
    let selector = NSSelectorFromString(selectorName)
    guard let method = class_getClassMethod(URLSessionConfiguration.self, selector) else { return }
    typealias Factory = @convention(c) (AnyObject, Selector) -> URLSessionConfiguration
    let original = unsafeBitCast(method_getImplementation(method), to: Factory.self)
    let replacement: @convention(block) (AnyObject) -> URLSessionConfiguration = { owner in
      let configuration = original(owner, selector)
      var classes = configuration.protocolClasses ?? []
      if !classes.contains(where: { ObjectIdentifier($0) == ObjectIdentifier(DesignCanvasURLProtocol.self) }) {
        classes.insert(DesignCanvasURLProtocol.self, at: 0)
      }
      configuration.protocolClasses = classes
      return configuration
    }
    method_setImplementation(method, imp_implementationWithBlock(replacement))
    #endif
  }

  enum Verdict {
    case pass
    case rule(Rule)
    case abort(String)
    /// A GraphQL request whose operation is in its body: decided once the body is read.
    case read
  }

  static let readMethods: Set<String> = ["GET", "HEAD", "OPTIONS"]

  /// Whether a write may go: the canvas allows writes, or the Open that launched the app has released it.
  static var writesAllowed: Bool { setup.writesAllowed || DesignCanvasRelease.shared.released }

  static func isGraphql(_ url: URL) -> Bool { url.path.range(of: "graphql", options: .caseInsensitive) != nil }

  static func place(_ url: URL) -> String {
    "\(url.host ?? "")\(url.port.map { ":\($0)" } ?? "")\(url.path)"
  }

  /// What to do with a request. `body` is nil until it has been read (canInit never reads a body, which would use it up).
  static func verdict(_ request: URLRequest, body: Data?) -> Verdict {
    guard setup.active, let url = request.url, let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { return .pass }
    if URLProtocol.property(forKey: handledKey, in: request) != nil { return .pass }
    let method = (request.httpMethod ?? "GET").uppercased()
    if method == "OPTIONS" { return .pass }
    let text = url.absoluteString
    if let rule = setup.rules.first(where: { $0.address && text.contains($0.target) }) { return .rule(rule) }
    if isGraphql(url) {
      var operations: [DesignCanvasGraphql.Operation]
      var named: String?
      if method == "GET" {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        operations = DesignCanvasGraphql.operations(items.first { $0.name == "query" }?.value ?? "")
        named = items.first { $0.name == "operationName" }?.value
      } else {
        guard let body else {
          let ruled = setup.rules.contains { !$0.address }
          return ruled || !writesAllowed ? .read : .pass
        }
        (operations, named) = DesignCanvasGraphql.read(body: body, contentType: request.value(forHTTPHeaderField: "Content-Type"))
      }
      let name = named.flatMap { $0.isEmpty ? nil : $0 } ?? (operations.count == 1 ? operations[0].name : nil)
      if operations.count <= 1, let name, let rule = setup.rules.first(where: { !$0.address && $0.target == name }) { return .rule(rule) }
      if !writesAllowed {
        let saves = operations.filter { $0.type != "query" && $0.type != "subscription" }
        if !saves.isEmpty { return .abort(saves.map { "\($0.type) \($0.name ?? "(anonymous)")" }.joined(separator: ", ")) }
        if operations.isEmpty && !readMethods.contains(method) { return .abort("\(method) \(place(url)) (no readable operation)") }
      }
      return .pass
    }
    if !writesAllowed && !readMethods.contains(method) { return .abort("\(method) \(place(url))") }
    return .pass
  }

  /// The request's body, from `httpBody` or read whole from its stream (URLSession hands a protocol the stream).
  static func bodyOf(_ request: URLRequest) -> Data {
    if let body = request.httpBody { return body }
    guard let stream = request.httpBodyStream else { return Data() }
    var data = Data()
    stream.open()
    defer { stream.close() }
    var buffer = [UInt8](repeating: 0, count: 16_384)
    while stream.hasBytesAvailable {
      let count = stream.read(&buffer, maxLength: buffer.count)
      if count <= 0 { break }
      data.append(buffer, count: count)
    }
    return data
  }
}

/// The GraphQL operations of a document, top level only, as `listOperations` in tool/network.mjs reads them.
nonisolated enum DesignCanvasGraphql {
  struct Operation: Sendable {
    let type: String
    let name: String?
  }

  /// `(operations, operationName)` of a request body: JSON `{ query, operationName }`, a JSON batch (its operations together),
  /// or an `application/graphql` document.
  static func read(body: Data, contentType: String?) -> ([Operation], String?) {
    let parsed = try? JSONSerialization.jsonObject(with: body)
    if let one = parsed as? [String: Any] {
      return (operations(one["query"] as? String ?? ""), one["operationName"] as? String)
    }
    if let batch = parsed as? [[String: Any]] {
      return (batch.flatMap { operations($0["query"] as? String ?? "") }, nil)
    }
    if contentType?.lowercased().contains("graphql") == true { return (operations(String(decoding: body, as: UTF8.self)), nil) }
    return ([], nil)
  }

  static func operations(_ source: String) -> [Operation] {
    let text = Array(source.unicodeScalars)
    var found: [Operation] = []
    var at = 0
    var braces = 0
    var parens = 0
    var pending: Operation?
    var fragment = false
    func isStart(_ at: Int) -> Bool { at < text.count && (CharacterSet.letters.contains(text[at]) || text[at] == "_") }
    func isWord(_ at: Int) -> Bool { at < text.count && (CharacterSet.alphanumerics.contains(text[at]) || text[at] == "_") }
    func word(_ from: Int, _ to: Int) -> String { String(String.UnicodeScalarView(text[from..<to])) }
    while at < text.count {
      let char = text[at]
      if char == "#" {
        while at < text.count && text[at] != "\n" && text[at] != "\r" { at += 1 }
        continue
      }
      if char == "\"" {
        if at + 2 < text.count && text[at + 1] == "\"" && text[at + 2] == "\"" {
          at += 3
          while at < text.count && !(at + 2 < text.count && text[at] == "\"" && text[at + 1] == "\"" && text[at + 2] == "\"") { at += 1 }
          at += 3
        } else {
          at += 1
          while at < text.count && text[at] != "\"" { at += text[at] == "\\" ? 2 : 1 }
          at += 1
        }
        continue
      }
      if char == "(" {
        parens += 1
      } else if char == ")" {
        parens = max(0, parens - 1)
      } else if char == "{" {
        if braces == 0 && parens == 0 {
          if let declared = pending {
            found.append(declared)
          } else if !fragment {
            found.append(Operation(type: "query", name: nil))
          }
          pending = nil
          fragment = false
        }
        braces += 1
      } else if char == "}" {
        braces = max(0, braces - 1)
      } else if braces == 0 && parens == 0 && isStart(at) {
        var end = at
        while isWord(end) { end += 1 }
        let keyword = word(at, end)
        if keyword == "query" || keyword == "mutation" || keyword == "subscription" {
          var next = end
          while next < text.count && (CharacterSet.whitespacesAndNewlines.contains(text[next]) || text[next] == ",") { next += 1 }
          var name: String?
          if isStart(next) {
            var stop = next
            while isWord(stop) { stop += 1 }
            name = word(next, stop)
            end = stop
          }
          pending = Operation(type: keyword, name: name)
        } else if keyword == "fragment" {
          fragment = true
          pending = nil
        }
        at = end
        continue
      }
      at += 1
    }
    return found
  }
}

/// The save guard given back after an Open: the canvas replays a frame's presses with every write aborted, then posts a Darwin
/// notification named for that Open's press (`releaseNotice` in tool/drivers/contract.mjs), and from then on the app's writes go
/// out as the person makes them. The frame's data rules stay, as on the web. Only the press the app was launched with counts, so
/// an older Open's release never reaches a later launch.
nonisolated final class DesignCanvasRelease: @unchecked Sendable {
  static let shared = DesignCanvasRelease()
  static let prefix = "design-canvas.release."
  private let lock = NSLock()
  private var done = false

  var released: Bool {
    lock.lock()
    defer { lock.unlock() }
    return done
  }

  func listen() {
    guard let press = UserDefaults.standard.string(forKey: DesignCanvasLaunch.pressKey), !press.isEmpty else { return }
    var registered: Int32 = 0
    _ = notify_register_dispatch(Self.prefix + press, &registered, DispatchQueue.global(qos: .utility)) { [self] _ in
      lock.lock()
      done = true
      lock.unlock()
    }
  }
}

/// How many requests each rule matched and which writes were aborted, written to the app's temporary folder
/// (`tmp/design-canvas-network.json` in its data container) after every change, where the canvas's tools read it.
nonisolated final class DesignCanvasHits: @unchecked Sendable {
  static let shared = DesignCanvasHits()
  private let lock = NSLock()
  private var hits: [String: Int] = [:]
  private var aborted: [String] = []

  func hit(_ rule: DesignCanvasNetwork.Rule) {
    lock.lock()
    hits[rule.label, default: 0] += 1
    lock.unlock()
    write()
  }

  func abort(_ label: String) {
    lock.lock()
    aborted.append(label)
    lock.unlock()
    write()
  }

  func write() {
    lock.lock()
    let rules = DesignCanvasNetwork.setup.rules.map { ["rule": $0.label, "hits": hits[$0.label] ?? 0] as [String: Any] }
    let report: [String: Any] = ["rules": rules, "aborted": aborted]
    let data = try? JSONSerialization.data(withJSONObject: report, options: [.sortedKeys])
    let file = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent(DesignCanvasNetwork.reportName)
    try? data?.write(to: file, options: .atomic)
    lock.unlock()
  }
}

/// Answers, holds or aborts what the rules name; forwards a GraphQL read it had to open to see its operation.
nonisolated final class DesignCanvasURLProtocol: URLProtocol, @unchecked Sendable {
  private var forwarded: URLSessionDataTask?

  private static let forwarder = URLSession(configuration: .default)

  override class func canInit(with request: URLRequest) -> Bool {
    if case .pass = DesignCanvasNetwork.verdict(request, body: nil) { return false }
    return true
  }

  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

  override func startLoading() {
    var verdict = DesignCanvasNetwork.verdict(request, body: nil)
    var body: Data?
    if case .read = verdict {
      body = DesignCanvasNetwork.bodyOf(request)
      verdict = DesignCanvasNetwork.verdict(request, body: body)
    }
    switch verdict {
    case .rule(let rule):
      DesignCanvasHits.shared.hit(rule)
      if rule.kind == "hold" { return }
      guard let url = request.url, let response = HTTPURLResponse(url: url, statusCode: rule.status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"]) else { return }
      client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
      client?.urlProtocol(self, didLoad: rule.body)
      client?.urlProtocolDidFinishLoading(self)
    case .abort(let label):
      DesignCanvasHits.shared.abort(label)
      client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
    case .pass, .read:
      forward(body: body)
    }
  }

  override func stopLoading() {
    forwarded?.cancel()
  }

  private func forward(body: Data?) {
    guard let copy = (request as NSURLRequest).mutableCopy() as? NSMutableURLRequest else { return }
    if let body { copy.httpBody = body }
    URLProtocol.setProperty(true, forKey: DesignCanvasNetwork.handledKey, in: copy)
    let task = Self.forwarder.dataTask(with: copy as URLRequest) { [weak self] data, response, error in
      guard let self else { return }
      if let error {
        self.client?.urlProtocol(self, didFailWithError: error)
        return
      }
      if let response { self.client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed) }
      if let data { self.client?.urlProtocol(self, didLoad: data) }
      self.client?.urlProtocolDidFinishLoading(self)
    }
    forwarded = task
    task.resume()
  }
}

#if canImport(UIKit)

// MARK: - Registries (each optional)

/// design-canvas/project/states.swift: `@objc(DesignCanvasStates) final class CanvasStates: NSObject, DesignCanvasStateSource`.
/// `apply` sets the app's store, defaults or session to the named state and says whether it knows the name.
@MainActor protocol DesignCanvasStateSource: AnyObject {
  static func apply(_ state: String) -> Bool
}

/// design-canvas/project/routes.swift: a screen no press or link reaches, shown as the whole app for its address.
@MainActor protocol DesignCanvasRouteSource: AnyObject {
  static func view(for address: DesignCanvasAddress) -> AnyView?
}

/// generated/ios/CanvasOptions.swift: an option's state by `<canvas>/<question>/<option>`, with the slot's props.
@MainActor protocol DesignCanvasOptionSource: AnyObject {
  static func view(_ key: String, state: String, props: [String: Any]) -> AnyView?
}

/// generated/ios/CanvasSpecimens.swift: the cells of the named sets. The sheet itself turns a cell's `disabled`, `dark` and
/// `large-text` state on; a generated cell supplies the part's arguments (its busy arguments for `busy`).
@MainActor protocol DesignCanvasSpecimenSource: AnyObject {
  static func cells(_ sets: [String]) -> [DesignCanvasCell]
}

struct DesignCanvasCell: Identifiable {
  let set: String
  let variant: String
  let state: String
  let view: AnyView
  var id: String { "\(set)/\(variant)/\(state)" }
}

// MARK: - The runtime

@MainActor enum DesignCanvas {
  /// The frame this launch was made for, or nil for every real launch.
  private(set) static var address: DesignCanvasAddress?
  /// The press count of an Open, as launched.
  private(set) static var press: String?
  private(set) static var marks: [String] = []
  private static var started = false

  static var isActive: Bool { DesignCanvasNetwork.setup.active }

  /// The one call the app makes. Inert unless the canvas launched the app.
  static func start() {
    guard !started else { return }
    started = true
    guard isActive else { return }
    press = UserDefaults.standard.string(forKey: DesignCanvasLaunch.pressKey)
    UIView.setAnimationsEnabled(false)
    DesignCanvasNetwork.install()
    if let raw = DesignCanvasLaunch.address {
      do {
        address = try DesignCanvasAddress.parse(raw)
      } catch {
        NSLog("design-canvas: %@", "\(error)")
      }
    }
    if let state = address?.state {
      let source = NSClassFromString("DesignCanvasStates") as? any DesignCanvasStateSource.Type
      mark(source?.apply(state) == true ? DesignCanvasMarks.pinned : DesignCanvasMarks.pinnedUnknown)
    }
    DesignCanvasOverlay.prepare()
    DesignCanvasPartBoxes.listen()
  }

  /// A mark the canvas's driver reads in the accessibility tree.
  static func mark(_ word: String) {
    guard !marks.contains(word) else { return }
    marks.append(word)
    DesignCanvasOverlay.showMark(word)
  }

  /// The option this launch draws in the slot named `<canvas>/<question>`, with its mark, or nil for the real content.
  static func slotted(_ name: String, props: [String: Any]) -> AnyView? {
    guard let address, address.kind == .screen, let explore = address.explore, let state = explore.state,
      "\(explore.slug)/\(explore.question)" == name, let view = optionView(explore.key, state: state, props: props)
    else { return nil }
    return AnyView(view.accessibilityElement(children: .contain).accessibilityIdentifier(DesignCanvasMarks.exploreState(explore.key, state)))
  }

  static func optionView(_ key: String, state: String, props: [String: Any]) -> AnyView? {
    (NSClassFromString("DesignCanvasOptions") as? any DesignCanvasOptionSource.Type)?.view(key, state: state, props: props)
  }

  /// What covers the app for this address: an option page, the specimen sheet or a pinned route; nil to show the app.
  static func cover() -> AnyView? {
    guard let address else { return nil }
    switch address.kind {
    case .option:
      guard let explore = address.explore else { return nil }
      let state = explore.state ?? "default"
      let drawn = optionView(explore.key, state: state, props: [:]) ?? AnyView(Text("No option \(explore.key) in generated/ios/CanvasOptions.swift").padding())
      return AnyView(
        drawn.accessibilityElement(children: .contain)
          .accessibilityIdentifier(DesignCanvasMarks.exploreState(explore.key, state))
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      )
    case .system:
      guard let system = address.system else { return nil }
      var cells = (NSClassFromString("DesignCanvasSpecimens") as? any DesignCanvasSpecimenSource.Type)?.cells(system.sets) ?? []
      if let only = system.cell { cells = cells.filter { $0.id == only } }
      /* `?column=pressed`: only the cells of that column (the ones the canvas photographs while a press is held). */
      if let column = address.query["column"] { cells = cells.filter { $0.state == column } }
      /* `?render=<token>`: every other cell drawn to a picture by the app itself, no screen photographed. */
      if let token = address.query["render"] { return AnyView(DesignCanvasCellRenderer(cells: cells.filter { $0.state != "pressed" }, token: token)) }
      return AnyView(DesignCanvasSpecimenSheet(cells: cells))
    case .screen:
      return (NSClassFromString("DesignCanvasRoutes") as? any DesignCanvasRouteSource.Type)?.view(for: address)
    }
  }
}

// MARK: - Windows over the app

/// The canvas's windows: one over the whole app when the address asks for something the app does not draw, and one
/// transparent point at the top left that carries the marks. Added when the app's scene first becomes active.
@MainActor enum DesignCanvasOverlay {
  private static var windows: [UIWindow] = []
  private static var marksController: DesignCanvasMarksController?
  private static var attached = false
  private static var observer: NSObjectProtocol?

  static func prepare() {
    observer = NotificationCenter.default.addObserver(forName: UIScene.didActivateNotification, object: nil, queue: .main) { note in
      let scene = note.object as? UIWindowScene
      MainActor.assumeIsolated {
        if let scene { attach(scene) }
      }
    }
  }

  static func attach(_ scene: UIWindowScene) {
    guard !attached else { return }
    attached = true
    if let observer { NotificationCenter.default.removeObserver(observer) }
    if let content = DesignCanvas.cover() {
      let window = UIWindow(windowScene: scene)
      window.windowLevel = .alert + 1
      let host = UIHostingController(rootView: content)
      host.view.backgroundColor = .systemBackground
      window.rootViewController = host
      window.makeKeyAndVisible()
      windows.append(window)
    }
    let marks = UIWindow(windowScene: scene)
    marks.windowLevel = .alert + 2
    marks.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
    marks.isUserInteractionEnabled = false
    marks.backgroundColor = .clear
    let controller = DesignCanvasMarksController()
    marks.rootViewController = controller
    marks.isHidden = false
    windows.append(marks)
    marksController = controller
    for word in DesignCanvas.marks { controller.show(word) }
    tagCovered(scene)
    for name in [UIWindow.didBecomeVisibleNotification, UIWindow.didBecomeHiddenNotification] {
      _ = NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { tagCovered(scene) }
      }
    }
  }

  /// The accessibility identifier a window carries while an opaque window above it holds its whole frame, so the canvas's driver
  /// leaves out the words of a window nobody can see (the app's own window under the canvas's window, `COVERED_WINDOW` in
  /// tool/drivers/xcuitest.mjs). The rule is the parts' `covered` one (`DesignCanvasPartBoxes.seen`): a higher window level, not
  /// hidden, alpha 1, an opaque background. A window with an identifier of its own keeps it and is not tagged.
  static let coveredWindow = "design-canvas-covered"
  private static var tagged: Set<ObjectIdentifier> = []

  static func tagCovered(_ scene: UIWindowScene) {
    let all = scene.windows
    for window in all {
      let covered = all.contains { other in
        other !== window && other.windowLevel > window.windowLevel && !other.isHidden && other.alpha >= 0.99 && other.frame.contains(window.frame)
          && (DesignCanvasPartBoxes.opaque(other.backgroundColor) || DesignCanvasPartBoxes.opaque(other.rootViewController?.view.backgroundColor))
      }
      let id = ObjectIdentifier(window)
      if covered, !tagged.contains(id), (window.accessibilityIdentifier ?? "").isEmpty {
        window.accessibilityIdentifier = coveredWindow
        tagged.insert(id)
      } else if !covered, tagged.contains(id) {
        window.accessibilityIdentifier = nil
        tagged.remove(id)
      }
    }
  }

  static func showMark(_ word: String) {
    marksController?.show(word)
  }
}

/// One transparent point per mark, each an accessibility element named by its identifier only, so no mark is read as words.
@MainActor final class DesignCanvasMarksController: UIViewController {
  override func loadView() {
    let root = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
    root.backgroundColor = .clear
    root.isUserInteractionEnabled = false
    view = root
  }

  func show(_ word: String) {
    loadViewIfNeeded()
    let mark = UIView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
    mark.backgroundColor = .clear
    mark.isAccessibilityElement = true
    mark.accessibilityIdentifier = word
    view.addSubview(mark)
  }
}

// MARK: - The specimen sheet

/// Every requested cell alone, one under another, each tagged `canvas-cell:<set>/<variant>/<state>` on the part itself and
/// set on its own background (dark for the Dark column) wider than the capture's cut.
struct DesignCanvasSpecimenSheet: View {
  let cells: [DesignCanvasCell]

  var body: some View {
    ScrollView {
      Group {
        if #available(iOS 16.0, *) {
          DesignCanvasFlow(spacing: 8) {
            ForEach(cells) { cell in
              DesignCanvasCellView(cell: cell)
            }
          }
        } else {
          VStack(alignment: .leading, spacing: 8) {
            ForEach(cells) { cell in
              DesignCanvasCellView(cell: cell)
            }
          }
        }
      }
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .background(Color(uiColor: .systemBackground))
    .onAppear {
      DispatchQueue.main.async { DesignCanvas.mark(DesignCanvasMarks.systemReady) }
    }
  }
}

struct DesignCanvasCellView: View {
  let cell: DesignCanvasCell

  var body: some View {
    switch cell.state {
    case "disabled": framed(cell.view.disabled(true))
    case "dark": framed(cell.view).environment(\.colorScheme, .dark)
    case "large-text": framed(cell.view.dynamicTypeSize(.accessibility2))
    default: framed(cell.view)
    }
  }

  private func framed(_ part: some View) -> some View {
    part
      .fixedSize(horizontal: false, vertical: true)
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier(DesignCanvasMarks.cell(cell.set, cell.variant, cell.state))
      .padding(12)
      .background(Color(uiColor: .systemBackground))
  }
}

/// Cells side by side while they fit the width, a new row when the next does not: a small part (a badge, a swatch) takes a
/// fraction of a screen, so more cells are photographed per screen picture.
@available(iOS 16.0, *)
struct DesignCanvasFlow: Layout {
  var spacing: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? 370
    let rows = rowsOf(subviews, width: width)
    let height = rows.reduce(CGFloat(0)) { $0 + $1.height } + spacing * CGFloat(max(rows.count - 1, 0))
    return CGSize(width: width, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in rowsOf(subviews, width: bounds.width) {
      var x = bounds.minX
      for (index, size) in zip(row.items, row.sizes) {
        subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(width: size.width, height: size.height))
        x += size.width + spacing
      }
      y += row.height + spacing
    }
  }

  private struct Row { var items: [Int] = []; var sizes: [CGSize] = []; var width: CGFloat = 0; var height: CGFloat = 0 }

  private func rowsOf(_ subviews: Subviews, width: CGFloat) -> [Row] {
    var rows: [Row] = []
    var row = Row()
    for index in subviews.indices {
      var size = subviews[index].sizeThatFits(ProposedViewSize(width: width, height: nil))
      size.width = min(size.width, width)
      if !row.items.isEmpty && row.width + spacing + size.width > width {
        rows.append(row)
        row = Row()
      }
      row.width += (row.items.isEmpty ? 0 : spacing) + size.width
      row.height = max(row.height, size.height)
      row.items.append(index)
      row.sizes.append(size)
    }
    if !row.items.isEmpty { rows.append(row) }
    return rows
  }
}

// MARK: - The Design System drawn to pictures by the app

/// Every cell drawn alone to a PNG by the app, one after another, in `tmp/design-canvas-cells/<token>/` of its data container:
/// each at the width a screen gives it, with 6 points of its own background around it (the capture's room), in its column's
/// state (disabled, dark, large text), drawn again until two drawings agree (an animation settles), at most `tries` times.
/// `progress.txt` counts the cells done; `index.json` lists them when all are done. No screen picture, no accessibility tree.
struct DesignCanvasCellRenderer: View {
  let cells: [DesignCanvasCell]
  let token: String
  static let room: CGFloat = 6
  static let tries = 6

  var body: some View {
    Color(uiColor: .systemBackground)
      .ignoresSafeArea()
      .background(DesignCanvasRenderAnchor(cells: cells, token: token))
  }
}

private struct DesignCanvasRenderAnchor: UIViewRepresentable {
  let cells: [DesignCanvasCell]
  let token: String
  func makeUIView(context: Context) -> UIView {
    let view = UIView()
    DispatchQueue.main.async { Task { @MainActor in await DesignCanvasRender.run(cells: cells, token: token, in: view) } }
    return view
  }
  func updateUIView(_ uiView: UIView, context: Context) {}
}

@MainActor enum DesignCanvasRender {
  /// A page of cells at a time, as many as fit the screen one under another: each page waits for the screen once, then every
  /// cell on it is drawn until two drawings agree.
  static func run(cells: [DesignCanvasCell], token: String, in anchor: UIView) async {
    let dir = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("design-canvas-cells").appendingPathComponent(token)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    for _ in 0..<60 where anchor.window == nil { try? await Task.sleep(nanoseconds: 50_000_000) }
    guard let window = anchor.window else { return }
    let room = DesignCanvasCellRenderer.room
    let width = window.bounds.width - 32
    let top = window.safeAreaInsets.top + 8
    let bottom = window.bounds.height - window.safeAreaInsets.bottom
    let format = UIGraphicsImageRendererFormat()
    format.scale = window.screen.scale
    /* 8-bit sRGB, as a screen picture is: the canvas reads no wide-range PNG. */
    format.preferredRange = .standard
    var listed: [[String: Any]] = Array(repeating: [:], count: cells.count)
    var next = 0
    var done = 0
    let started = Date()
    while next < cells.count {
      var page: [(at: Int, host: UIHostingController<AnyView>, size: CGSize)] = []
      var y = top
      while next < cells.count {
        let cell = cells[next]
        /* The cell about to be drawn, so a part that stops the app is known by name. */
        try? cell.id.write(to: dir.appendingPathComponent("doing.txt"), atomically: false, encoding: .utf8)
        let host = UIHostingController(rootView: AnyView(framed(cell)))
        host.overrideUserInterfaceStyle = cell.state == "dark" ? .dark : .light
        host.view.backgroundColor = .clear
        /* No safe area: the cell is drawn as it is, never pushed down by the status bar it is not under. */
        if #available(iOS 16.4, *) { host.safeAreaRegions = [] }
        var size = host.sizeThatFits(in: CGSize(width: width + room * 2, height: 4000))
        size.width = min(ceil(size.width), width + room * 2)
        size.height = min(ceil(size.height), 4000)
        if !page.isEmpty && y + size.height > bottom { break }
        listed[next] = ["id": cell.id]
        if size.width >= 1, size.height >= 1 {
          host.view.frame = CGRect(origin: CGPoint(x: 16 - room, y: y), size: size)
          window.addSubview(host.view)
          page.append((next, host, size))
          y += size.height + 8
        }
        next += 1
      }
      for one in page { one.host.view.layoutIfNeeded() }
      var last: [Int: Data] = [:]
      var stable: Set<Int> = []
      for attempt in 0..<DesignCanvasCellRenderer.tries {
        try? await Task.sleep(nanoseconds: attempt == 0 ? 50_000_000 : 90_000_000)
        for one in page where !stable.contains(one.at) {
          let view = one.host.view!
          let picture = UIGraphicsImageRenderer(bounds: view.bounds, format: format).pngData { _ in
            _ = view.drawHierarchy(in: view.bounds, afterScreenUpdates: attempt == 0)
          }
          if picture == last[one.at] { stable.insert(one.at) }
          last[one.at] = picture
        }
        if stable.count == page.count { break }
      }
      for one in page {
        /* A small copy at one pixel a point: what the canvas reads the part's look and emptiness from, quickly. */
        let view = one.host.view!
        let small = UIGraphicsImageRendererFormat()
        small.scale = 1
        small.preferredRange = .standard
        let smallPicture = UIGraphicsImageRenderer(bounds: view.bounds, format: small).pngData { _ in
          _ = view.drawHierarchy(in: view.bounds, afterScreenUpdates: false)
        }
        one.host.view.removeFromSuperview()
        guard let picture = last[one.at] else { continue }
        let file = "\(one.at).png"
        try? picture.write(to: dir.appendingPathComponent(file), options: .atomic)
        try? smallPicture.write(to: dir.appendingPathComponent("\(one.at)-1x.png"), options: .atomic)
        listed[one.at]["small"] = "\(one.at)-1x.png"
        listed[one.at]["file"] = file
        listed[one.at]["w"] = Double(one.size.width)
        listed[one.at]["h"] = Double(one.size.height)
        listed[one.at]["stable"] = stable.contains(one.at)
      }
      done = next
      /* Each finished cell as a line, so the cells drawn before a stop are kept. */
      let lines = page.compactMap { one -> String? in
        guard let data = try? JSONSerialization.data(withJSONObject: listed[one.at], options: [.sortedKeys]) else { return nil }
        return String(decoding: data, as: UTF8.self)
      }
      if !lines.isEmpty, let data = (lines.joined(separator: "\n") + "\n").data(using: .utf8) {
        let file = dir.appendingPathComponent("cells.jsonl")
        if let handle = try? FileHandle(forWritingTo: file) {
          handle.seekToEndOfFile()
          handle.write(data)
          try? handle.close()
        } else {
          try? data.write(to: file)
        }
      }
      try? "\(done)".write(to: dir.appendingPathComponent("progress.txt"), atomically: true, encoding: .utf8)
    }
    let index: [String: Any] = ["scale": Double(window.screen.scale), "room": Double(room), "ms": Int(Date().timeIntervalSince(started) * 1000), "cells": listed]
    if let data = try? JSONSerialization.data(withJSONObject: index, options: [.sortedKeys]) {
      try? data.write(to: dir.appendingPathComponent("index.json"), options: .atomic)
    }
    DesignCanvas.mark(DesignCanvasMarks.systemReady)
  }

  /// A cell as it is drawn: its column's state, then its room on its own background.
  private static func framed(_ cell: DesignCanvasCell) -> some View {
    Group {
      switch cell.state {
      case "disabled": cell.view.disabled(true)
      case "large-text": cell.view.dynamicTypeSize(.accessibility2)
      default: cell.view
      }
    }
    .fixedSize(horizontal: false, vertical: true)
    .padding(DesignCanvasCellRenderer.room)
    .background(Color(uiColor: .systemBackground))
    .environment(\.colorScheme, cell.state == "dark" ? .dark : .light)
  }
}

// MARK: - The Design System's samples and tokens

/// What a sample in project/samples.swift is handed: the state of the cell it draws, so a part that takes its own disabled or
/// busy value is drawn with it.
struct DesignCanvasSampleState {
  let disabled: Bool
  let busy: Bool
  init(disabled: Bool = false, busy: Bool = false) {
    self.disabled = disabled
    self.busy = busy
  }
}

/// The samples of project/samples.swift, each a static function of an extension of this.
@MainActor enum DesignCanvasSamples {}

/// Stand-in content for a part that wraps what it is given: a container, a view modifier.
struct DesignCanvasSampleContent: View {
  var body: some View {
    Text("Content")
      .font(.subheadline)
      .foregroundColor(Color(uiColor: .secondaryLabel))
      .lineLimit(1)
      .fixedSize()
      .frame(maxWidth: .infinity, minHeight: 56)
      .background(RoundedRectangle(cornerRadius: 8).fill(Color(uiColor: .secondarySystemFill)))
  }
}

/// A part that fills what holds it (a sheet, a list that scrolls), laid out in the phone's own size below its status bar, its top
/// first, as the app shows it; on its own it would take whatever height it is offered and show the middle of its list.
struct DesignCanvasPhoneSize<Content: View>: View {
  let content: Content
  init(@ViewBuilder _ content: () -> Content) { self.content = content() }
  var body: some View {
    let screen = UIScreen.main.bounds.size
    content.frame(width: screen.width - 32, height: screen.height - 150, alignment: .top).clipped()
  }
}

/// The design code drawn: a swatch per color, a line of text per font and text style, a bar per spacing, a corner per radius,
/// a box per size, a bar as long as each duration and the curve of each animation.
@MainActor enum DesignCanvasToken {
  static func color<S: ShapeStyle>(_ style: S) -> some View {
    RoundedRectangle(cornerRadius: 8).fill(style).frame(width: 72, height: 44)
      .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color(uiColor: .separator), lineWidth: 1))
  }
  static func color(_ color: UIColor) -> some View { self.color(Color(uiColor: color)) }
  /// A line of text in the font, wrapped at the cell's width, so a large font is never cut at the cell's edges.
  static func font(_ font: Font) -> some View {
    Text("The quick brown fox jumps").font(font).fixedSize(horizontal: false, vertical: true).frame(maxWidth: 320, alignment: .leading)
  }
  static func font(_ font: UIFont) -> some View { self.font(Font(font)) }
  static func text(_ text: some View) -> some View { text.fixedSize(horizontal: false, vertical: true).frame(maxWidth: 320, alignment: .leading) }
  static func spacing(_ value: CGFloat) -> some View {
    Rectangle().fill(Color.accentColor).frame(width: max(1, min(value, 320)), height: 16)
  }
  static func radius(_ value: CGFloat) -> some View {
    RoundedRectangle(cornerRadius: max(0, value)).stroke(Color(uiColor: .label), lineWidth: 1.5).frame(width: 72, height: 72)
  }
  enum Axis { case horizontal, vertical, square }
  /// The accent mixed into the page's background at 18 percent, as one solid color: a light accent wash that stays opaque in
  /// light and dark appearance alike.
  static let accentWash = Color(uiColor: UIColor { traits in
    let accent = UIColor(Color.accentColor).resolvedColor(with: traits)
    let ground = UIColor.systemBackground.resolvedColor(with: traits)
    var (ar, ag, ab, aa): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    var (gr, gg, gb, ga): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
    accent.getRed(&ar, green: &ag, blue: &ab, alpha: &aa)
    ground.getRed(&gr, green: &gg, blue: &gb, alpha: &ga)
    let share: CGFloat = 0.18
    return UIColor(red: gr + (ar - gr) * share, green: gg + (ag - gg) * share, blue: gb + (ab - gb) * share, alpha: 1)
  })
  /// A length drawn as a dimension: a bar that long across (or upright for a height, a square for an icon size) with its
  /// number beside it, the same for every size and spacing.
  static func dimension(_ value: CGFloat, axis: Axis) -> some View {
    let length = max(1, min(value, 320))
    let number = Text(value == value.rounded() ? "\(Int(value)) pt" : String(format: "%.1f pt", Double(value)))
      .font(.caption.monospacedDigit()).foregroundColor(Color(uiColor: .secondaryLabel)).fixedSize()
    return Group {
      switch axis {
      case .horizontal:
        VStack(alignment: .leading, spacing: 4) {
          DesignCanvasMeasure(axis: .horizontal).frame(width: length, height: 10)
          number
        }
      case .vertical:
        HStack(alignment: .center, spacing: 6) {
          DesignCanvasMeasure(axis: .vertical).frame(width: 10, height: length)
          number
        }
      case .square:
        HStack(alignment: .center, spacing: 6) {
          Rectangle().fill(accentWash).overlay(Rectangle().stroke(Color.accentColor, lineWidth: 1)).frame(width: length, height: length)
          number
        }
      }
    }
  }
  static func size(_ value: CGFloat) -> some View {
    Group {
      if value <= 120 {
        Rectangle().stroke(Color(uiColor: .label), lineWidth: 1).frame(width: max(1, value), height: max(1, value))
      } else {
        Rectangle().fill(Color(uiColor: .label)).frame(width: min(value, 320), height: 4)
      }
    }
  }
  static func duration(_ seconds: Double) -> some View {
    Capsule().fill(Color.accentColor).frame(width: max(2, min(CGFloat(seconds) * 200, 320)), height: 10)
  }
  /// An easing curve, time across and progress up: linear, ease in, ease out, ease in and out, or a spring's overshoot.
  static func curve(_ name: String) -> some View {
    DesignCanvasCurve(name: name).stroke(Color.accentColor, lineWidth: 2).frame(width: 72, height: 48)
      .overlay(Rectangle().stroke(Color(uiColor: .separator), lineWidth: 1))
  }
}

/// A measuring line: a bar with a tick at each end, across or upright.
struct DesignCanvasMeasure: View {
  let axis: DesignCanvasToken.Axis
  var body: some View {
    GeometryReader { box in
      Path { path in
        if axis == .vertical {
          path.move(to: CGPoint(x: 0, y: 0)); path.addLine(to: CGPoint(x: box.size.width, y: 0))
          path.move(to: CGPoint(x: box.size.width / 2, y: 0)); path.addLine(to: CGPoint(x: box.size.width / 2, y: box.size.height))
          path.move(to: CGPoint(x: 0, y: box.size.height)); path.addLine(to: CGPoint(x: box.size.width, y: box.size.height))
        } else {
          path.move(to: CGPoint(x: 0, y: 0)); path.addLine(to: CGPoint(x: 0, y: box.size.height))
          path.move(to: CGPoint(x: 0, y: box.size.height / 2)); path.addLine(to: CGPoint(x: box.size.width, y: box.size.height / 2))
          path.move(to: CGPoint(x: box.size.width, y: 0)); path.addLine(to: CGPoint(x: box.size.width, y: box.size.height))
        }
      }
      .stroke(Color.accentColor, lineWidth: 1.5)
    }
  }
}

struct DesignCanvasCurve: Shape {
  let name: String
  nonisolated func path(in rect: CGRect) -> Path {
    let points: (CGPoint, CGPoint)
    switch name {
    case "easeIn": points = (CGPoint(x: 0.42, y: 0), CGPoint(x: 1, y: 1))
    case "easeOut": points = (CGPoint(x: 0, y: 0), CGPoint(x: 0.58, y: 1))
    case "easeInOut": points = (CGPoint(x: 0.42, y: 0), CGPoint(x: 0.58, y: 1))
    case "spring", "interactiveSpring", "bouncy", "snappy", "smooth": points = (CGPoint(x: 0.3, y: 1.35), CGPoint(x: 0.6, y: 0.95))
    default: points = (CGPoint(x: 0.33, y: 0.33), CGPoint(x: 0.66, y: 0.66))
    }
    let at = { (p: CGPoint) in CGPoint(x: rect.minX + p.x * rect.width, y: rect.maxY - p.y * rect.height * 0.8) }
    var path = Path()
    path.move(to: at(.zero))
    path.addCurve(to: at(CGPoint(x: 1, y: 1)), control1: at(points.0), control2: at(points.1))
    return path
  }
}

// MARK: - Slots

/// An exploration's option drawn in the real screen, in place of the element it wraps (two local lines):
///
///   CanvasSlot("checkout/summary", props: ["order": order]) { // design-canvas:local
///     OrderSummary(order: order)
///   } // design-canvas:local
///
/// The real content renders for every launch that does not name one of this slot's options.
struct CanvasSlot<Content: View>: View {
  private let name: String
  private let props: [String: Any]
  private let content: Content

  init(_ name: String, props: [String: Any] = [:], @ViewBuilder content: () -> Content) {
    self.name = name
    self.props = props
    self.content = content()
  }

  var body: some View {
    if let option = DesignCanvas.slotted(name, props: props) {
      option
    } else {
      content
    }
  }
}

/// The UIKit form: wraps the real view, or hosts the SwiftUI option in its place.
@MainActor final class CanvasSlotView: UIView {
  private var host: UIHostingController<AnyView>?

  init(_ name: String, props: [String: Any] = [:], content: UIView) {
    super.init(frame: .zero)
    if let option = DesignCanvas.slotted(name, props: props) {
      let host = UIHostingController(rootView: option)
      if #available(iOS 16.0, *) { host.sizingOptions = .intrinsicContentSize }
      host.view.backgroundColor = .clear
      self.host = host
      embed(host.view)
    } else {
      embed(content)
    }
  }

  required init?(coder: NSCoder) {
    return nil
  }

  private func embed(_ child: UIView) {
    child.translatesAutoresizingMaskIntoConstraints = false
    addSubview(child)
    NSLayoutConstraint.activate([
      child.leadingAnchor.constraint(equalTo: leadingAnchor),
      child.trailingAnchor.constraint(equalTo: trailingAnchor),
      child.topAnchor.constraint(equalTo: topAnchor),
      child.bottomAnchor.constraint(equalTo: bottomAnchor),
    ])
  }
}

// MARK: - Where the Design System's parts sit

/// A Design System part's body, wrapped by two local lines the canvas writes into the part's own file:
///
///   var body: some View {
///     DesignCanvasPart("RecordCard") { // design-canvas:local
///     ...the body as the team wrote it...
///     } // design-canvas:local
///   }
///
/// It draws the body exactly as written. When the canvas launched the app, it also keeps the part's box on screen, in points,
/// for as long as it is shown, so a screen picture records where each part sits (`DesignCanvasPartBoxes`).
///
/// A box alone does not say the part is seen: SwiftUI lays out and reports a frame for content that is mounted but not drawn
/// (a tab kept in a ZStack at opacity 0, a view under `.hidden()`), and a frame can arrive after the view has gone (a removal
/// transition). Two signals mark an instance as shown:
///   - appeared: between its `onAppear` and `onDisappear`. That covers the unselected pages of a TabView, the layers of a
///     NavigationStack under the top one, and a view taken out of the hierarchy; a frame arriving after `onDisappear` is kept
///     but not reported.
///   - visible: a zero-size UIKit probe drawn behind the part. SwiftUI has to apply every enclosing opacity and hidden state to
///     a platform view's layers to draw it, so the probe's layer chain up to its window carries what SwiftUI keeps private;
///     a probe with no window means UIKit took the part's screen out (a pushed or covered controller), and an opaque window
///     above the probe's own that holds the part's box covers it (the canvas's window over the app when an address draws a
///     route or an option there).
struct DesignCanvasPart<Content: View>: View {
  private let name: String
  private let content: Content
  @State private var id = UUID()

  init(_ name: String, @ViewBuilder content: () -> Content) {
    self.name = name
    self.content = content()
  }

  var body: some View {
    if DesignCanvas.isActive {
      if #available(iOS 16.0, *) {
        content
          .background(alignment: .topLeading) {
            DesignCanvasPartProbe(id: id)
              .frame(width: 0, height: 0)
              .allowsHitTesting(false)
              .accessibilityHidden(true)
          }
          .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { box in
            DesignCanvasPartBoxes.place(id, name: name, box: box)
          }
          .onAppear { DesignCanvasPartBoxes.appear(id, name: name) }
          .onDisappear { DesignCanvasPartBoxes.disappear(id) }
      } else {
        content
      }
    } else {
      content
    }
  }
}

/// The zero-size UIKit view behind a part whose layer chain says whether the part is drawn (see `DesignCanvasPart`).
private struct DesignCanvasPartProbe: UIViewRepresentable {
  let id: UUID

  func makeUIView(context: Context) -> UIView {
    let view = UIView(frame: .zero)
    view.isUserInteractionEnabled = false
    view.isAccessibilityElement = false
    view.backgroundColor = .clear
    DesignCanvasPartBoxes.attach(id, probe: view)
    return view
  }

  func updateUIView(_ uiView: UIView, context: Context) {
    DesignCanvasPartBoxes.attach(id, probe: uiView)
  }
}

/// The boxes of the parts on screen, written to `tmp/design-canvas-parts.json` in the app's data container when the canvas posts
/// the Darwin notification `design-canvas.parts` (`PARTS_NOTICE` in tool/drivers/xcuitest.mjs): the screen's size and, by part
/// name, each instance's box in points. A SwiftUI part is known by its wrapper and written as
/// `{ "box": [x, y, w, h], "appeared": Bool, "visible": Bool, "why": String? }`, shown or not, so the driver decides and a
/// report says why an instance was left out; a UIKit view of the app's own module is known by its class, read from the windows
/// at that moment, and written as a plain `[x, y, w, h]` (only views drawn are read).
@MainActor enum DesignCanvasPartBoxes {
  static let notice = "design-canvas.parts"
  static let fileName = "design-canvas-parts.json"
  /// Below this combined opacity a part counts as not drawn.
  static let unseen: Float = 0.01

  private struct Entry {
    var name: String
    var box: CGRect? = nil
    var appeared = false
    weak var probe: UIView? = nil
  }

  private static var entries: [UUID: Entry] = [:]
  private static var token: Int32 = 0

  static func place(_ id: UUID, name: String, box: CGRect) {
    var one = entries[id] ?? Entry(name: name)
    one.name = name
    one.box = box
    entries[id] = one
  }

  static func appear(_ id: UUID, name: String) {
    var one = entries[id] ?? Entry(name: name)
    one.name = name
    one.appeared = true
    entries[id] = one
  }

  static func disappear(_ id: UUID) {
    entries[id]?.appeared = false
  }

  /// The probe can be made before the part's first frame or appearance, so it may open the instance's entry, nameless until then.
  static func attach(_ id: UUID, probe: UIView) {
    var one = entries[id] ?? Entry(name: "")
    guard one.probe !== probe else { return }
    one.probe = probe
    entries[id] = one
  }

  /// Whether the probe is drawn: in a window, with no hidden or transparent layer between it and the window, and no opaque
  /// window above its own holding the part's box (the canvas's window over the app, a full-screen window the app adds).
  static func seen(_ probe: UIView?, box: CGRect) -> (visible: Bool, why: String?) {
    guard let probe else { return (true, "no-probe") }
    guard let window = probe.window else { return (false, "off-window") }
    if window.isHidden { return (false, "hidden") }
    var opacity: Float = 1
    var layer: CALayer? = probe.layer
    while let one = layer {
      if one.isHidden { return (false, "hidden") }
      opacity *= one.opacity
      if opacity < unseen { return (false, "transparent") }
      if one === window.layer { break }
      layer = one.superlayer
    }
    let onScreen = window.convert(box, to: nil)
    for other in window.windowScene?.windows ?? [] where other !== window && other.windowLevel > window.windowLevel {
      if other.isHidden || other.alpha < 0.99 || !other.frame.contains(onScreen) { continue }
      if opaque(other.backgroundColor) || opaque(other.rootViewController?.view.backgroundColor) { return (false, "covered") }
    }
    return (true, nil)
  }

  static func opaque(_ color: UIColor?) -> Bool {
    guard let color else { return false }
    return color.cgColor.alpha >= 0.99
  }

  static func listen() {
    _ = notify_register_dispatch(notice, &token, DispatchQueue.main) { _ in
      MainActor.assumeIsolated { write() }
    }
  }

  static func write() {
    let screen = UIScreen.main.bounds
    var parts: [String: [Any]] = [:]
    func onScreen(_ box: CGRect) -> Bool { box.width > 0 && box.height > 0 && box.intersects(screen) }
    func numbers(_ box: CGRect) -> [Double] { [box.minX, box.minY, box.width, box.height].map { Double($0) } }
    /* An instance gone for good (not shown and its probe released) is forgotten. */
    entries = entries.filter { $0.value.appeared || $0.value.probe != nil }
    for (_, one) in entries {
      guard !one.name.isEmpty, let box = one.box, onScreen(box) else { continue }
      let shown = seen(one.probe, box: box)
      var entry: [String: Any] = ["box": numbers(box), "appeared": one.appeared, "visible": shown.visible]
      if let why = shown.why { entry["why"] = why }
      parts[one.name, default: []].append(entry)
    }
    /* The app's own UIKit views, by class: the module is the one this file is compiled into. */
    let module = String(reflecting: DesignCanvasPartBoxes.self).split(separator: ".").first.map(String.init) ?? ""
    for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
      for window in scene.windows where !window.isHidden && window.windowLevel < .alert {
        var stack: [UIView] = [window]
        while let view = stack.popLast() {
          guard !view.isHidden, view.alpha > 0 else { continue }
          let type = String(reflecting: Swift.type(of: view))
          if type.hasPrefix("\(module).") {
            let name = String(type.dropFirst(module.count + 1))
            let box = view.convert(view.bounds, to: nil)
            if !name.hasPrefix("DesignCanvas"), !name.contains("<"), !name.contains("."), onScreen(box) { parts[name, default: []].append(numbers(box)) }
          }
          stack.append(contentsOf: view.subviews)
        }
      }
    }
    let report: [String: Any] = ["w": Double(screen.width), "h": Double(screen.height), "parts": parts]
    let file = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent(fileName)
    if let data = try? JSONSerialization.data(withJSONObject: report, options: [.sortedKeys]) { try? data.write(to: file, options: .atomic) }
  }
}

#endif
