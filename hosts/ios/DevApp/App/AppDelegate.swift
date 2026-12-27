@_spi(Dev) import Nativium
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  func application(
    _ application: UIApplication, didFinishLaunchingWithOptions options: Dictionary<UIApplication.LaunchOptionsKey, Any>?
  ) -> Bool {
    registerAppModules()
    return true
  }

  func application(
    _ application: UIApplication,
    configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = SceneDelegate.self
    return configuration
  }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  private static let serverKey = "nativiumServer"
  private static let knownKey = "nativiumServers"

  var window: UIWindow?
  private weak var question: UIAlertController?
  private var sessions: Array<HubSessions> = []

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    self.window = window
    let launchLink = UserDefaults.standard.string(forKey: "nativiumLink").flatMap(URL.init(string:))
    let linked = Self.server(in: options.urlContexts) ?? launchLink.flatMap(Self.server(from:))
    let launched = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)[Self.serverKey] as? String
    if let server = linked.flatMap({ Self.isKnown($0) ? $0 : nil }) ?? launched.flatMap(URL.init(string:)) {
      connect(server, in: window)
    } else {
      let saved = UserDefaults.standard.string(forKey: Self.serverKey).flatMap(URL.init(string:))
      open(saved ?? URL(string: "http://localhost:5173")!, in: window)
    }
    window.makeKeyAndVisible()
    if let linked, !Self.isKnown(linked) { ask(linked, in: window) }
  }

  func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    guard let window, let server = Self.server(in: contexts) else { return }
    if Self.isKnown(server) { connect(server, in: window) } else { ask(server, in: window) }
  }

  private static var known: Array<String> {
    UserDefaults.standard.stringArray(forKey: knownKey) ?? []
  }

  private static func isKnown(_ server: URL) -> Bool {
    known.contains(server.absoluteString)
  }

  private func ask(_ server: URL, in window: UIWindow) {
    question?.dismiss(animated: false)
    let question = UIAlertController(
      title: "Connect to this dev server?",
      message:
        "\(server.origin ?? "")\n\nA link asked to connect to it. Its code can do everything this app is allowed to do, so connect only to a server you started.",
      preferredStyle: .alert)
    question.addAction(UIAlertAction(title: "Cancel", style: .cancel))
    question.addAction(
      UIAlertAction(title: "Connect", style: .default) { [weak self, weak window] _ in
        if let window { self?.connect(server, in: window) }
      })
    self.question = question
    DispatchQueue.main.async { [weak window] in
      var presenter = window?.rootViewController
      while let next = presenter?.presentedViewController, !next.isBeingDismissed { presenter = next }
      presenter?.present(question, animated: true)
    }
  }

  private static func server(in contexts: Set<UIOpenURLContext>) -> URL? {
    contexts.lazy.compactMap { server(from: $0.url) }.first
  }

  private static func server(from link: URL) -> URL? {
    let components = URLComponents(url: link, resolvingAgainstBaseURL: false)
    guard components?.host == "connect",
      let value = components?.queryItems?.first(where: { $0.name == "url" })?.value,
      let server = URL(string: value), server.scheme == "http" || server.scheme == "https",
      server.origin != nil
    else { return nil }
    return server
  }

  private func connect(_ server: URL, in window: UIWindow) {
    UserDefaults.standard.set(server.absoluteString, forKey: Self.serverKey)
    if !Self.isKnown(server) { UserDefaults.standard.set(Self.known + [server.absoluteString], forKey: Self.knownKey) }
    open(server, in: window)
  }

  private func open(_ server: URL, in window: UIWindow) {
    for session in sessions { session.stop() }
    let name = server.origin ?? server.absoluteString
    let base = URL(string: "\(name)/")
    let page = server.withoutToken
    let count = UserDefaults.standard.integer(forKey: "nativiumWindows")
    let ids = count > 1 ? (1...count).map(String.init) : ["main"]
    let panes = ids.map { id in
      let make = { (url: URL) in NativiumView(origin: name, baseURL: base, url: url, window: id) }
      let view = make(page)
      let controller = NativiumHostController()
      controller.view = view
      let dev = HubSessions(server: server, controller: controller, make: make) { session in
        let (client, response) = try await session.data(from: page.appending(path: "__nativium/client.js"))
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return (client, "nativium-client.js")
      }
      return (controller: controller, view: view, dev: dev)
    }
    let roots = panes.map { NativiumNavigationController(root: $0.controller) }
    window.rootViewController = roots.count == 1 ? roots[0] : SplitController(panes: roots)
    sessions = panes.map(\.dev)
    for pane in panes { pane.dev.start(pane.view) }
  }
}

final class SplitController: UIViewController {
  private let panes: Array<UIViewController>

  init(panes: Array<UIViewController>) {
    self.panes = panes
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    for pane in panes {
      addChild(pane)
      pane.didMove(toParent: self)
    }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    let width = view.bounds.width / CGFloat(panes.count)
    for (index, pane) in panes.enumerated() {
      if pane.view.superview !== view { view.addSubview(pane.view) }
      pane.view.frame = CGRect(x: width * CGFloat(index), y: 0, width: width, height: view.bounds.height)
    }
  }
}
