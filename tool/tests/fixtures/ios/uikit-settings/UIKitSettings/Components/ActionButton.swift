import UIKit

/// The app's button: a filled or tinted rounded button at full width.
final class ActionButton: UIButton {
  enum Style {
    case primary, secondary
  }

  init(title: String, style: Style = .primary) {
    super.init(frame: .zero)
    var configuration: UIButton.Configuration = style == .primary ? .filled() : .tinted()
    configuration.title = title
    configuration.cornerStyle = .large
    configuration.buttonSize = .large
    self.configuration = configuration
    translatesAutoresizingMaskIntoConstraints = false
    heightAnchor.constraint(greaterThanOrEqualToConstant: 50).isActive = true
  }

  required init?(coder: NSCoder) {
    return nil
  }
}

#Preview {
  let stack = UIStackView(arrangedSubviews: [ActionButton(title: "Upgrade"), ActionButton(title: "Sign out", style: .secondary)])
  stack.axis = .vertical
  stack.spacing = 12
  return stack
}
