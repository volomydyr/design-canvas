import UIKit

/// The plan the account is on, at the top of Settings.
final class PlanBannerView: UIView {
  let upgradeButton = ActionButton(title: "Upgrade")

  init(plan: String, used: String) {
    super.init(frame: .zero)
    let title = UILabel()
    title.text = "\(plan) plan"
    title.font = .preferredFont(forTextStyle: .title3)
    title.adjustsFontForContentSizeCategory = true
    let detail = UILabel()
    detail.text = used
    detail.textColor = .secondaryLabel
    detail.font = .preferredFont(forTextStyle: .subheadline)
    detail.adjustsFontForContentSizeCategory = true
    detail.numberOfLines = 0
    let stack = UIStackView(arrangedSubviews: [title, detail, upgradeButton])
    stack.axis = .vertical
    stack.spacing = 8
    stack.setCustomSpacing(16, after: detail)
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    NSLayoutConstraint.activate([
      stack.leadingAnchor.constraint(equalTo: layoutMarginsGuide.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: layoutMarginsGuide.trailingAnchor),
      stack.topAnchor.constraint(equalTo: topAnchor, constant: 16),
      stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
    ])
  }

  required init?(coder: NSCoder) {
    return nil
  }
}

#Preview {
  PlanBannerView(plan: "Free", used: "2 GB of 5 GB used")
}
