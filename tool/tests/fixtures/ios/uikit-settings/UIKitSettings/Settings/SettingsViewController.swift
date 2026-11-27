import UIKit

final class SettingsViewController: UITableViewController {
  private struct Row {
    let title: String
    var value: String?
    var opensAbout = false
    var toggle = false
  }

  private let sections: [(title: String, rows: [Row])] = [
    ("Account", [Row(title: "Name", value: "Sam Lee"), Row(title: "Email", value: "sam@example.com")]),
    ("Notifications", [Row(title: "Order updates", toggle: true)]),
    ("About", [Row(title: "About this app", opensAbout: true)]),
  ]

  init() {
    super.init(style: .insetGrouped)
  }

  required init?(coder: NSCoder) {
    return nil
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    title = "Settings"
    tableView.register(UITableViewCell.self, forCellReuseIdentifier: "row")
    let banner = PlanBannerView(plan: "Free", used: "2 GB of 5 GB used")
    tableView.tableHeaderView = banner
    tableView.tableFooterView = footer()
  }

  /// The header and footer are sized by their content, at the table's width.
  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    for view in [tableView.tableHeaderView, tableView.tableFooterView].compactMap({ $0 }) {
      let size = view.systemLayoutSizeFitting(
        CGSize(width: tableView.bounds.width, height: UIView.layoutFittingCompressedSize.height),
        withHorizontalFittingPriority: .required,
        verticalFittingPriority: .fittingSizeLevel
      )
      guard view.frame.size.height != size.height else { continue }
      view.frame.size = CGSize(width: tableView.bounds.width, height: size.height)
      if view === tableView.tableHeaderView { tableView.tableHeaderView = view } else { tableView.tableFooterView = view }
    }
  }

  private func footer() -> UIView {
    let signOut = ActionButton(title: "Sign out", style: .secondary)
    signOut.addTarget(self, action: #selector(confirmSignOut), for: .primaryActionTriggered)
    let support = UIButton(type: .system)
    support.setTitle("Contact support", for: .normal)
    let stack = UIStackView(arrangedSubviews: [signOut, support])
    stack.axis = .vertical
    stack.spacing = 12
    stack.translatesAutoresizingMaskIntoConstraints = false
    let footer = UIView()
    footer.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.leadingAnchor.constraint(equalTo: footer.layoutMarginsGuide.leadingAnchor),
      stack.trailingAnchor.constraint(equalTo: footer.layoutMarginsGuide.trailingAnchor),
      stack.topAnchor.constraint(equalTo: footer.topAnchor, constant: 16),
      stack.bottomAnchor.constraint(equalTo: footer.bottomAnchor, constant: -16),
    ])
    return footer
  }

  @objc private func confirmSignOut() {
    let alert = UIAlertController(title: "Sign out?", message: "You can sign in again at any time", preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
    alert.addAction(UIAlertAction(title: "Sign out", style: .destructive))
    present(alert, animated: true)
  }

  @objc private func orderUpdatesChanged(_ toggle: UISwitch) {
    UserDefaults.standard.set(toggle.isOn, forKey: "orderUpdates")
  }

  override func numberOfSections(in tableView: UITableView) -> Int { sections.count }

  override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { sections[section].rows.count }

  override func tableView(_ tableView: UITableView, titleForHeaderInSection section: Int) -> String? { sections[section].title }

  override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
    let row = sections[indexPath.section].rows[indexPath.row]
    let cell = tableView.dequeueReusableCell(withIdentifier: "row", for: indexPath)
    var content = UIListContentConfiguration.valueCell()
    content.text = row.title
    content.secondaryText = row.value
    cell.contentConfiguration = content
    cell.accessoryType = row.opensAbout ? .disclosureIndicator : .none
    cell.selectionStyle = row.opensAbout ? .default : .none
    if row.toggle {
      let toggle = UISwitch()
      toggle.isOn = UserDefaults.standard.bool(forKey: "orderUpdates")
      toggle.addTarget(self, action: #selector(orderUpdatesChanged(_:)), for: .valueChanged)
      cell.accessoryView = toggle
    } else {
      cell.accessoryView = nil
    }
    return cell
  }

  override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
    tableView.deselectRow(at: indexPath, animated: true)
    if sections[indexPath.section].rows[indexPath.row].opensAbout {
      navigationController?.pushViewController(AboutViewController(), animated: true)
    }
  }
}
