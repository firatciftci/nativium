import UIKit

private final class ValidationBubble: UIView {
  init(message: String) {
    super.init(frame: .zero)
    backgroundColor = .systemBackground
    layer.cornerRadius = 8
    layer.shadowColor = UIColor.black.cgColor
    layer.shadowOpacity = 0.25
    layer.shadowRadius = 6
    layer.shadowOffset = CGSize(width: 0, height: 2)
    let icon = UIImageView(image: UIImage(systemName: "exclamationmark.square.fill"))
    icon.tintColor = .systemOrange
    icon.setContentHuggingPriority(.required, for: .horizontal)
    let label = UILabel()
    label.text = message
    label.numberOfLines = 0
    label.font = .preferredFont(forTextStyle: .subheadline)
    let stack = UIStackView(arrangedSubviews: [icon, label])
    stack.spacing = 8
    stack.alignment = .center
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(stack)
    NSLayoutConstraint.activate([
      stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
      stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
      stack.topAnchor.constraint(equalTo: topAnchor, constant: 8),
      stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
    ])
    isAccessibilityElement = true
    accessibilityLabel = message
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }
}

final class FormsHost: SnFormsSpec {
  private var selections: Dictionary<UInt32, (start: Int, end: Int, anchor: Int)> = [:]
  private var bubble: UIView?
  private var bubbleGeneration = 0
  private var valuePicker: ValuePicker?

  isolated deinit {
    bubble?.removeFromSuperview()
    valuePicker?.controller?.dismiss(animated: false)
  }

  func select(node: Double, start: Double, end: Double, direction: String) {
    let id = UInt32(node)
    guard let control = nativeView?.textControl(id) else { return }
    let lower = Int(start)
    let upper = max(lower, Int(end))
    selections[id] = (lower, upper, direction == "backward" ? upper : lower)
    let range = NSRange(location: lower, length: upper - lower)
    control.requestedSelection = range
    control.select(range)
  }

  func selection(of id: UInt32) -> NSRange? {
    guard let kept = selections[id] else { return nil }
    return NSRange(location: kept.start, length: kept.end - kept.start)
  }

  func selectionChanged(_ control: any TextControl) {
    guard let range = control.selectedTextRange else { return }
    let start = control.offset(from: control.beginningOfDocument, to: range.start)
    let end = control.offset(from: control.beginningOfDocument, to: range.end)
    var anchor = start
    if let last = selections[control.nodeID], start != end {
      if start == last.start, end == last.end { anchor = last.anchor } else if end == last.end { anchor = end }
    }
    selections[control.nodeID] = (start, end, anchor)
    emitSelected(
      FieldSelection(node: Double(control.nodeID), anchor: Double(anchor), focus: Double(anchor == start ? end : start)))
  }

  func showBubble(node: Double, message: String, box: FieldBox, limit: Double) {
    guard let host = nativeView else { return }
    hideBubble(node: node)
    let anchor = CGRect(x: box.x, y: box.y, width: box.width, height: box.height)
    let view = ValidationBubble(message: message)
    let width = min(host.bounds.width - 32, 320)
    let size = view.systemLayoutSizeFitting(
      CGSize(width: width, height: 0), withHorizontalFittingPriority: .fittingSizeLevel,
      verticalFittingPriority: .fittingSizeLevel)
    let fitted = min(size.width, width)
    let x = min(max(16, anchor.minX), host.bounds.width - 16 - fitted)
    let below = anchor.maxY + 6
    let floor = min(host.bounds.height - host.bottomInset, CGFloat(limit))
    let y = below + size.height > floor ? anchor.minY - 6 - size.height : below
    view.frame = CGRect(x: x, y: y, width: fitted, height: size.height)
    host.addSubview(view)
    bubble = view
    bubbleGeneration += 1
    let generation = bubbleGeneration
    Task { @MainActor [weak self] in
      try? await Task.sleep(for: .seconds(5))
      guard let self, bubbleGeneration == generation else { return }
      hideBubble(node: node)
    }
  }

  func hideBubble(node: Double) {
    bubble?.removeFromSuperview()
    bubble = nil
  }

  func showSuggestions(node: Double, options: [Suggestion], box: FieldBox) {
    guard let field = nativeView?.textControl(UInt32(node)) as? TextField else { return }
    let bar = field.inputAccessoryView as? SuggestionBar ?? SuggestionBar()
    bar.show(options.map { (value: $0.value, label: $0.label) }) { [weak self] value in
      self?.emitSuggested(FieldValue(node: node, value: value))
    }
    if field.inputAccessoryView !== bar {
      field.inputAccessoryView = bar
      field.reloadInputViews()
    }
  }

  func hideSuggestions(node: Double) {
    guard let field = nativeView?.textControl(UInt32(node)) as? TextField, field.inputAccessoryView != nil else {
      return
    }
    field.inputAccessoryView = nil
    field.reloadInputViews()
  }

  func openPicker(node: Double, request: PickerRequest) {
    valuePicker?.complete(nil)
    let picker = ValuePicker(type: request.type, value: request.value) { [weak self] value in
      guard let self else { return }
      valuePicker = nil
      emitChosen(FieldChoice(node: node, value: value))
    }
    guard let host = nativeView, let presenter = host.presenter() else {
      emitChosen(FieldChoice(node: node))
      return
    }
    valuePicker = picker
    let box = request.box
    picker.present(
      from: presenter, in: host, anchor: CGRect(x: box.x, y: box.y, width: box.width, height: box.height),
      low: request.min, high: request.max, step: request.step)
  }

  func completePicker(value: String?) -> Bool {
    guard let valuePicker else { return false }
    valuePicker.complete(value)
    return true
  }
}

final class SuggestionBar: UIInputView {
  private let scroll = UIScrollView()
  private let stack = UIStackView()

  init() {
    super.init(frame: CGRect(x: 0, y: 0, width: 0, height: 52), inputViewStyle: .default)
    backgroundColor = .clear
    allowsSelfSizing = true
    scroll.showsHorizontalScrollIndicator = false
    stack.axis = .horizontal
    stack.spacing = 4
    let glass = UIVisualEffectView(effect: UIGlassEffect())
    glass.cornerConfiguration = .capsule()
    glass.translatesAutoresizingMaskIntoConstraints = false
    scroll.translatesAutoresizingMaskIntoConstraints = false
    stack.translatesAutoresizingMaskIntoConstraints = false
    addSubview(glass)
    glass.contentView.addSubview(scroll)
    scroll.addSubview(stack)
    NSLayoutConstraint.activate([
      heightAnchor.constraint(equalToConstant: 52),
      glass.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
      glass.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -8),
      glass.topAnchor.constraint(equalTo: topAnchor, constant: 4),
      glass.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -4),
      scroll.leadingAnchor.constraint(equalTo: glass.contentView.leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: glass.contentView.trailingAnchor),
      scroll.topAnchor.constraint(equalTo: glass.contentView.topAnchor),
      scroll.bottomAnchor.constraint(equalTo: glass.contentView.bottomAnchor),
      stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 8),
      stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -8),
      stack.topAnchor.constraint(equalTo: scroll.frameLayoutGuide.topAnchor),
      stack.bottomAnchor.constraint(equalTo: scroll.frameLayoutGuide.bottomAnchor),
    ])
  }

  required init?(coder: NSCoder) { nil }

  func show(_ options: Array<(value: String, label: String)>, pick: @escaping (String) -> Void) {
    for view in stack.arrangedSubviews { view.removeFromSuperview() }
    for option in options {
      var configuration = UIButton.Configuration.plain()
      configuration.title = option.value
      configuration.subtitle = option.label.isEmpty ? nil : option.label
      configuration.titleAlignment = .center
      configuration.baseForegroundColor = .label
      let button = UIButton(configuration: configuration, primaryAction: UIAction { _ in pick(option.value) })
      button.accessibilityLabel = option.label.isEmpty ? option.value : "\(option.value), \(option.label)"
      stack.addArrangedSubview(button)
    }
    scroll.contentOffset = .zero
  }
}
