// design-canvas: an app's accessibility snapshot as plain JSON, close to what XCUITest reports and with nothing decided: every
// element with its type name, identifier, label, title, value, placeholder, frame in points, enabled, selected, focus and children.
// Which elements become nodes and what their roles are is decided by the client (treeOf in tool/drivers/xcuitest.mjs), where it
// is tested against snapshots recorded from this runner.
//
// DELETE WITH: the design-canvas/ folder.

import Foundation
import XCTest

enum CanvasSnapshot {
    static func json(_ element: XCUIElementSnapshot) -> [String: Any] {
        var out: [String: Any] = [
            "type": typeName(element.elementType),
            "frame": frame(element.frame),
            "enabled": element.isEnabled,
            "selected": element.isSelected,
            "focused": element.hasFocus,
        ]
        if !element.identifier.isEmpty { out["identifier"] = element.identifier }
        if !element.label.isEmpty { out["label"] = element.label }
        if !element.title.isEmpty { out["title"] = element.title }
        if let value = element.value {
            let text = "\(value)"
            if !text.isEmpty { out["value"] = text }
        }
        if let placeholder = element.placeholderValue, !placeholder.isEmpty { out["placeholder"] = placeholder }
        let children = element.children.map { json($0) }
        if !children.isEmpty { out["children"] = children }
        return out
    }

    private static func frame(_ rect: CGRect) -> [String: Double] {
        let clean = { (value: CGFloat) -> Double in value.isFinite ? Double(value) : 0 }
        return ["x": clean(rect.origin.x), "y": clean(rect.origin.y), "w": clean(rect.size.width), "h": clean(rect.size.height)]
    }

    /// The element type's name as XCUITest spells it, so the client reads names, never numbers that could move.
    static func typeName(_ type: XCUIElement.ElementType) -> String {
        switch type {
        case .any: return "any"
        case .other: return "other"
        case .application: return "application"
        case .group: return "group"
        case .window: return "window"
        case .sheet: return "sheet"
        case .drawer: return "drawer"
        case .alert: return "alert"
        case .dialog: return "dialog"
        case .button: return "button"
        case .radioButton: return "radioButton"
        case .radioGroup: return "radioGroup"
        case .checkBox: return "checkBox"
        case .disclosureTriangle: return "disclosureTriangle"
        case .popUpButton: return "popUpButton"
        case .comboBox: return "comboBox"
        case .menuButton: return "menuButton"
        case .toolbarButton: return "toolbarButton"
        case .popover: return "popover"
        case .keyboard: return "keyboard"
        case .key: return "key"
        case .navigationBar: return "navigationBar"
        case .tabBar: return "tabBar"
        case .tabGroup: return "tabGroup"
        case .toolbar: return "toolbar"
        case .statusBar: return "statusBar"
        case .table: return "table"
        case .tableRow: return "tableRow"
        case .tableColumn: return "tableColumn"
        case .outline: return "outline"
        case .outlineRow: return "outlineRow"
        case .browser: return "browser"
        case .collectionView: return "collectionView"
        case .slider: return "slider"
        case .pageIndicator: return "pageIndicator"
        case .progressIndicator: return "progressIndicator"
        case .activityIndicator: return "activityIndicator"
        case .segmentedControl: return "segmentedControl"
        case .picker: return "picker"
        case .pickerWheel: return "pickerWheel"
        case .switch: return "switch"
        case .toggle: return "toggle"
        case .link: return "link"
        case .image: return "image"
        case .icon: return "icon"
        case .searchField: return "searchField"
        case .scrollView: return "scrollView"
        case .scrollBar: return "scrollBar"
        case .staticText: return "staticText"
        case .textField: return "textField"
        case .secureTextField: return "secureTextField"
        case .datePicker: return "datePicker"
        case .textView: return "textView"
        case .menu: return "menu"
        case .menuItem: return "menuItem"
        case .menuBar: return "menuBar"
        case .menuBarItem: return "menuBarItem"
        case .map: return "map"
        case .webView: return "webView"
        case .stepper: return "stepper"
        case .cell: return "cell"
        case .tab: return "tab"
        default: return "other"
        }
    }
}
