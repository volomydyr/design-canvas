// design-canvas: the probe app the driver's end-to-end test drives. It shows the canvas launch inputs it was given (the address
// and press count from UserDefaults, the network rules from the environment), a field, a pushed screen and an alert, each
// with an accessibility identifier the test finds it by. Never part of the driver's build.
//
// DELETE WITH: the design-canvas/ folder.

import SwiftUI

@main
struct CanvasProbeApp: App {
    var body: some Scene {
        WindowGroup { ProbeHome() }
    }
}

struct ProbeHome: View {
    @State private var name = ""
    @State private var alert = false
    private let address = UserDefaults.standard.string(forKey: "designCanvasAddress") ?? "none"
    private let press = UserDefaults.standard.string(forKey: "designCanvasPress") ?? "none"
    private let network = ProcessInfo.processInfo.environment["DESIGN_CANVAS_NETWORK"] ?? "none"

    var body: some View {
        NavigationStack {
            List {
                Section("Launch inputs") {
                    Text(address).accessibilityIdentifier("probe-address")
                    Text(press).accessibilityIdentifier("probe-press")
                    Text(network).accessibilityIdentifier("probe-network")
                }
                Section("Controls") {
                    TextField("Name", text: $name)
                        .accessibilityIdentifier("probe-field")
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.never)
                    NavigationLink("Next") {
                        Text("Second screen")
                            .accessibilityIdentifier("probe-second")
                            .navigationTitle("Second")
                    }
                    Button("Show alert") { alert = true }
                }
            }
            .navigationTitle("Probe")
            .alert("Probe alert", isPresented: $alert) {
                Button("OK") {}
            }
        }
    }
}
