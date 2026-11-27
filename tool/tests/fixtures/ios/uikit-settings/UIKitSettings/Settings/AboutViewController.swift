import UIKit

final class AboutViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    title = "About"
    view.backgroundColor = .systemBackground
    let name = UILabel()
    name.text = "Settings Fixture"
    name.font = .preferredFont(forTextStyle: .title2)
    let version = UILabel()
    version.text = "Version 1.0"
    version.textColor = .secondaryLabel
    let stack = UIStackView(arrangedSubviews: [name, version])
    stack.axis = .vertical
    stack.alignment = .center
    stack.spacing = 6
    stack.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
    ])
  }
}
