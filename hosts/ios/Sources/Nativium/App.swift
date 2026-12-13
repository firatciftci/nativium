import OSLog
import UIKit

private let log = Logger(subsystem: "dev.nativium", category: "app")

open class NativiumAppDelegate: UIResponder, UIApplicationDelegate {
  open func application(
    _ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    NotificationResponses.shared.install()
    return true
  }

  open func application(
    _ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
  ) {
    PushRegistration.shared.registered(deviceToken)
  }

  open func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    PushRegistration.shared.failed(error)
  }

  open func application(
    _ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
    fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
  ) {
    PushRegistration.shared.received(userInfo, completion: completionHandler)
  }

  open func application(
    _ application: UIApplication,
    configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = NativiumSceneDelegate.self
    return configuration
  }
}

public final class NativiumSceneDelegate: UIResponder, UIWindowSceneDelegate {
  public var window: UIWindow?

  public func scene(
    _ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions
  ) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    window.rootViewController = NativiumViewController()
    window.makeKeyAndVisible()
    self.window = window
  }
}

public final class NativiumViewController: NativiumHostController {
  private let files: URL
  private let origin: URL
  private let server: URL?
  private var script: Data?
  private var hub: HubSession?

  public init(bundle: Bundle = .main) {
    files = bundle.bundleURL.appending(path: "app")
    origin =
      (bundle.object(forInfoDictionaryKey: "nativiumOrigin") as? String).flatMap(URL.init(string:))
      ?? URL(string: "https://localhost")!
    server =
      bundle.object(forInfoDictionaryKey: "nativiumDriver") as? Bool == true
      ? UserDefaults.standard.string(forKey: "nativiumServer").flatMap(URL.init(string:)) : nil
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override public func loadView() {
    let base = URL(string: "/", relativeTo: origin)!.absoluteURL
    let view = NativiumView(
      origin: origin.absoluteString, baseURL: base, url: base, files: files)
    self.view = view
    if let server {
      let file = files.appending(path: "main.hbc")
      let hub = HubSession(server: server, view: view) { _ in
        (try Data(contentsOf: file, options: .alwaysMapped), "main.js")
      }
      self.hub = hub
      hub.start()
      return
    }
    view.onReload = { [weak view, weak self] in
      guard let view, let self else { return }
      view.reset()
      run(view)
    }
    run(view)
  }

  private func run(_ view: NativiumView) {
    let file = files.appending(path: "main.hbc")
    do {
      let script = try self.script ?? Data(contentsOf: file, options: .alwaysMapped)
      self.script = script
      view.load(script, sourceURL: "main.js")
    } catch {
      log.error(
        "\(file.path, privacy: .public) could not be read: \(error.localizedDescription, privacy: .public)"
      )
    }
  }
}
