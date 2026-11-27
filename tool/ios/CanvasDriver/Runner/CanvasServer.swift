// design-canvas: the runner's port. A small HTTP/1.1 server on the loopback interface: one POST per connection, its body one
// JSON command, the reply one JSON object, then the connection closes. Requests are read on the listener's own queue and
// handled on the main queue, where XCUITest must run.
//
// Only the canvas's driver is answered (`refusal`): the run's token in the X-Canvas-Token header (handed to the runner in its
// environment beside the port), no Origin or Sec-Fetch-Site header (a browser sends one, so no web page reaches the port), and a
// Host of 127.0.0.1 or localhost on this port (a rebound host name is refused). Anything else is a 403 and runs nothing.
//
// DELETE WITH: the design-canvas/ folder.

import Foundation
import Network

final class CanvasServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "design-canvas.driver.port")
    private let handle: @MainActor ([String: Any]) -> [String: Any]
    private let port: UInt16
    private let token: String

    init(port: UInt16, token: String, handle: @escaping @MainActor ([String: Any]) -> [String: Any]) throws {
        guard !token.isEmpty else { throw CanvasServerError.token }
        let parameters = NWParameters.tcp
        parameters.requiredInterfaceType = .loopback
        parameters.allowLocalEndpointReuse = true
        guard let at = NWEndpoint.Port(rawValue: port) else { throw CanvasServerError.port(port) }
        listener = try NWListener(using: parameters, on: at)
        self.handle = handle
        self.port = port
        self.token = token
    }

    /// Why a request is not the canvas's driver's, or nil when it is. Header names are compared without case.
    static func refusal(_ headers: [String: String], port: UInt16, token: String) -> String? {
        if headers["origin"] != nil || headers["sec-fetch-site"] != nil { return "a request from a web page" }
        let host = (headers["host"] ?? "").lowercased()
        if host != "127.0.0.1:\(port)" && host != "localhost:\(port)" { return "a request for another host" }
        guard let given = headers["x-canvas-token"], same(Array(given.utf8), Array(token.utf8)) else { return "a request without the run's token" }
        return nil
    }

    /// The two byte strings are equal, compared in a time that does not depend on where they first differ.
    private static func same(_ one: [UInt8], _ other: [UInt8]) -> Bool {
        var differ = UInt8(one.count == other.count ? 0 : 1)
        for index in 0..<max(one.count, other.count) {
            differ |= (index < one.count ? one[index] : 0) ^ (index < other.count ? other[index] : 0)
        }
        return differ == 0
    }

    func start() {
        listener.newConnectionHandler = { [weak self] connection in self?.accept(connection) }
        listener.start(queue: queue)
    }

    func stop() {
        listener.cancel()
    }

    private func accept(_ connection: NWConnection) {
        connection.start(queue: queue)
        read(connection, Data())
    }

    /// Reads until the headers and the body their Content-Length names have arrived.
    private func read(_ connection: NWConnection, _ sofar: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, complete, error in
            guard let self else { return }
            var buffer = sofar
            if let data { buffer.append(data) }
            /* Refused as soon as its headers are in: a stranger's body is never waited for. */
            if let head = Request.head(buffer), let why = CanvasServer.refusal(head.headers, port: self.port, token: self.token) {
                self.send(connection, ["ok": false, "why": why], status: "403 Forbidden")
            } else if let request = Request(buffer) {
                self.answer(connection, request)
            } else if complete || error != nil {
                connection.cancel()
            } else {
                self.read(connection, buffer)
            }
        }
    }

    private func answer(_ connection: NWConnection, _ request: Request) {
        let command: [String: Any]
        if request.body.isEmpty {
            command = ["cmd": "alive"]
        } else if let parsed = try? JSONSerialization.jsonObject(with: request.body) as? [String: Any] {
            command = parsed
        } else {
            send(connection, ["ok": false, "why": "the request body is not a JSON object"])
            return
        }
        DispatchQueue.main.async {
            let reply = MainActor.assumeIsolated { self.handle(command) }
            self.send(connection, reply)
        }
    }

    private func send(_ connection: NWConnection, _ reply: [String: Any], status: String = "200 OK") {
        let body = (try? JSONSerialization.data(withJSONObject: reply)) ?? Data("{\"ok\":false,\"why\":\"the reply could not be written as JSON\"}".utf8)
        var head = "HTTP/1.1 \(status)\r\nContent-Type: application/json\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n"
        if reply.isEmpty { head = "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n" }
        var data = Data(head.utf8)
        data.append(body)
        connection.send(content: data, completion: .contentProcessed { _ in connection.cancel() })
    }
}

enum CanvasServerError: Error {
    case port(UInt16)
    case token
}

/// One request, once all of it has arrived: its headers (names in lower case) and its body (empty for a GET).
private struct Request {
    let headers: [String: String]
    let body: Data

    /// The headers, once all of them have arrived, and where the body starts.
    static func head(_ data: Data) -> (headers: [String: String], start: Data.Index)? {
        guard let end = data.range(of: Data("\r\n\r\n".utf8)) else { return nil }
        let text = String(decoding: data[data.startIndex..<end.lowerBound], as: UTF8.self)
        var fields: [String: String] = [:]
        for line in text.split(separator: "\r\n").dropFirst() {
            let parts = line.split(separator: ":", maxSplits: 1)
            if parts.count == 2 { fields[parts[0].trimmingCharacters(in: .whitespaces).lowercased()] = parts[1].trimmingCharacters(in: .whitespaces) }
        }
        return (fields, end.upperBound)
    }

    init?(_ data: Data) {
        guard let head = Request.head(data) else { return nil }
        let start = head.start
        let length = max(0, Int(head.headers["content-length"] ?? "") ?? 0)
        guard data.count - (start - data.startIndex) >= length else { return nil }
        headers = head.headers
        body = data[start..<(start + length)]
    }
}
