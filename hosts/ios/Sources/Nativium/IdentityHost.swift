import UIKit
import WebKit

private struct Sheet: Decodable {
  struct Account: Decodable {
    let name: String
    let email: String
    let picture: String
  }

  let title: String
  let accounts: Array<Account>
  let button: String
  let disclosure: String
  let message: String
  let login: String
}

private func loginScript(_ provider: String) -> String {
  """
(function () {
  var isProvider = self.origin === "\(provider)";
  var post = function (message) { if (isProvider) window.webkit.messageHandlers.nativiumIdentity.postMessage(message); };
  var login = navigator.login || {};
  login.setStatus = function (status) { post({ status: String(status), around: Array.from(location.ancestorOrigins) }); return Promise.resolve(); };
  if (!navigator.login) Object.defineProperty(Navigator.prototype, "login", { get: function () { return login; }, configurable: true });
  var provider = window.IdentityProvider || function IdentityProvider() { throw new TypeError("Illegal constructor"); };
  provider.close = function () { post({ close: true }); };
  provider.resolve = function (token) {
    post({ token: String(token), close: true });
    return isProvider ? Promise.resolve() : Promise.reject(new DOMException("Not allowed to provide a token.", "NotAllowedError"));
  };
  window.IdentityProvider = provider;
})();
"""
}

@MainActor
private final class AccountSheet: UIViewController, UIAdaptivePresentationControllerDelegate {
  private let sheet: Sheet
  private let finish: (Int) -> Void
  private var isDone = false

  init(sheet: Sheet, finish: @escaping (Int) -> Void) {
    self.sheet = sheet
    self.finish = finish
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  func done(_ value: Int) {
    guard !isDone else { return }
    isDone = true
    finish(value)
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    let stack = UIStackView()
    stack.axis = .vertical
    stack.spacing = 16
    stack.translatesAutoresizingMaskIntoConstraints = false
    let title = UILabel()
    title.text = sheet.title
    title.font = .preferredFont(forTextStyle: .headline)
    title.adjustsFontForContentSizeCategory = true
    title.numberOfLines = 0
    title.accessibilityTraits = .header
    stack.addArrangedSubview(title)
    for (index, account) in sheet.accounts.enumerated() {
      var configuration = UIButton.Configuration.gray()
      configuration.title = account.name
      configuration.subtitle = account.email
      configuration.titleAlignment = .leading
      configuration.image = UIImage(systemName: "person.crop.circle")
      configuration.imagePadding = 12
      configuration.contentInsets = NSDirectionalEdgeInsets(top: 12, leading: 12, bottom: 12, trailing: 12)
      let row = UIButton(configuration: configuration, primaryAction: UIAction { [weak self] _ in self?.choose(index) })
      row.contentHorizontalAlignment = .leading
      stack.addArrangedSubview(row)
    }
    if !sheet.message.isEmpty {
      let message = UILabel()
      message.text = sheet.message
      message.font = .preferredFont(forTextStyle: .body)
      message.adjustsFontForContentSizeCategory = true
      message.numberOfLines = 0
      stack.addArrangedSubview(message)
    }
    let primary = sheet.login.isEmpty ? sheet.button : sheet.login
    if !primary.isEmpty {
      var configuration = UIButton.Configuration.borderedProminent()
      configuration.title = primary
      configuration.buttonSize = .large
      let action = UIAction { [weak self] _ in
        guard let self else { return }
        self.choose(self.sheet.login.isEmpty ? 0 : -2)
      }
      stack.addArrangedSubview(UIButton(configuration: configuration, primaryAction: action))
    }
    if !sheet.disclosure.isEmpty {
      let disclosure = UILabel()
      disclosure.text = sheet.disclosure
      disclosure.font = .preferredFont(forTextStyle: .footnote)
      disclosure.adjustsFontForContentSizeCategory = true
      disclosure.textColor = .secondaryLabel
      disclosure.numberOfLines = 0
      stack.addArrangedSubview(disclosure)
    }
    view.addSubview(stack)
    let guide = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      stack.topAnchor.constraint(equalTo: guide.topAnchor, constant: 24),
      stack.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 20),
      stack.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -20),
    ])
    stack.layoutIfNeeded()
    let height = stack.systemLayoutSizeFitting(
      CGSize(width: view.bounds.width - 40, height: UIView.layoutFittingCompressedSize.height)
    ).height + 72
    sheetPresentationController?.detents = [.custom { _ in height }]
    sheetPresentationController?.prefersGrabberVisible = true
  }

  private func choose(_ value: Int) {
    done(value)
    dismiss(animated: true)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    done(-1)
  }
}

@MainActor
private final class LoginSheet: UIViewController, WKNavigationDelegate, WKScriptMessageHandler,
  UIAdaptivePresentationControllerDelegate
{
  private let url: URL
  private let provider: String
  private let finish: (String) -> Void
  private var statuses: Array<Dictionary<String, Any>> = []
  private var token = ""
  private var isDone = false
  private var web: WKWebView?
  private let site = UILabel()

  init(url: URL, finish: @escaping (String) -> Void) {
    self.url = url
    provider = url.origin ?? ""
    self.finish = finish
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()
    configuration.userContentController.add(self, name: "nativiumIdentity")
    configuration.userContentController.addUserScript(
      WKUserScript(source: loginScript(provider), injectionTime: .atDocumentStart, forMainFrameOnly: false))
    let web = WKWebView(frame: view.bounds, configuration: configuration)
    web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    web.navigationDelegate = self
    view.addSubview(web)
    self.web = web
    site.font = .preferredFont(forTextStyle: .headline)
    site.lineBreakMode = .byTruncatingHead
    navigationItem.titleView = site
    name(url)
    navigationItem.leftBarButtonItem = UIBarButtonItem(
      systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.close() })
    web.load(URLRequest(url: url))
  }

  private func name(_ page: URL?) {
    site.text = page?.host()
    site.sizeToFit()
  }

  func done() {
    guard !isDone else { return }
    isDone = true
    web?.configuration.userContentController.removeScriptMessageHandler(forName: "nativiumIdentity")
    let answer = try? JSONSerialization.data(withJSONObject: ["statuses": statuses, "token": token])
    finish(String(decoding: answer ?? Data("{}".utf8), as: UTF8.self))
  }

  func close() {
    done()
    navigationController?.dismiss(animated: true)
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    let source = message.frameInfo.securityOrigin
    let port = source.port == 0 ? "" : ":\(source.port)"
    guard "\(source.protocol)://\(source.host)\(port)" == provider,
      let body = message.body as? Dictionary<String, Any>
    else { return }
    if body["status"] is String { statuses.append(body) }
    if let value = body["token"] as? String { token = value }
    if body["close"] as? Bool == true { close() }
  }

  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    name(webView.url)
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
    decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void
  ) {
    if navigationResponse.isForMainFrame, let response = navigationResponse.response as? HTTPURLResponse,
      response.url?.origin == provider,
      let value = response.value(forHTTPHeaderField: "Set-Login")
    {
      statuses.append(["status": value.trimmingCharacters(in: .whitespaces), "around": Array<String>()])
    }
    decisionHandler(.allow)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    done()
  }
}

final class IdentityHost: SnIdentitySpec {
  private var cancelOpen: (() -> Void)?

  private func presenter() -> UIViewController? {
    var top = nativeWindow?.rootViewController
    while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
    return top
  }

  @MainActor func choose(request: String) async throws -> Double {
    guard let sheet = try? JSONDecoder().decode(Sheet.self, from: Data(request.utf8)),
      let presenter = presenter()
    else { return -1 }
    let value = await withCheckedContinuation { (continuation: CheckedContinuation<Int, Never>) in
      let controller = AccountSheet(sheet: sheet) { [weak self] value in
        self?.cancelOpen = nil
        continuation.resume(returning: value)
      }
      controller.modalPresentationStyle = .pageSheet
      controller.presentationController?.delegate = controller
      cancelOpen = { [weak controller] in
        controller?.done(-1)
        controller?.dismiss(animated: true)
      }
      presenter.present(controller, animated: true)
    }
    if value == -2 { try? await Task.sleep(for: .milliseconds(400)) }
    return Double(value)
  }

  @MainActor func signIn(url: String) async throws -> String {
    guard let target = URL(string: url), let presenter = presenter() else { return "{}" }
    await CookieSync.shared.ready()
    let answer = await withCheckedContinuation { (continuation: CheckedContinuation<String, Never>) in
      let controller = LoginSheet(url: target) { [weak self] answer in
        self?.cancelOpen = nil
        continuation.resume(returning: answer)
      }
      let navigation = UINavigationController(rootViewController: controller)
      navigation.modalPresentationStyle = .pageSheet
      navigation.presentationController?.delegate = controller
      cancelOpen = { [weak controller] in controller?.close() }
      presenter.present(navigation, animated: true)
    }
    try? await Task.sleep(for: .milliseconds(150))
    await CookieSync.shared.ready()
    return answer
  }

  @MainActor func cancel() throws {
    cancelOpen?()
  }
}
