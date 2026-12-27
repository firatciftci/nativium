import NativiumServiceExtension
import OSLog
import UIKit
@preconcurrency import UserNotifications

private let log = Logger(subsystem: "dev.nativium", category: "app")

open class NativiumAppDelegate: UIResponder, UIApplicationDelegate {
  open func application(
    _ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    _ = CookieCopy.shared
    NotificationResponses.shared.install()
    BackgroundSync.register()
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
    _ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
    completionHandler: @escaping () -> Void
  ) {
    BackgroundFetches.shared.resume(completion: completionHandler)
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

  open func application(_ application: UIApplication, didDiscardSceneSessions sessions: Set<UISceneSession>) {
    let open = Set(application.connectedScenes.map(\.session.persistentIdentifier))
    for id in sessions.map(\.persistentIdentifier) where !open.contains(id) { Restoration.discard(id) }
  }
}

public final class NativiumSceneDelegate: UIResponder, UIWindowSceneDelegate {
  public var window: UIWindow?

  public func scene(
    _ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions
  ) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    let link = options.urlContexts.first?.url ?? options.userActivities.lazy.compactMap(\.webpageURL).first
    let launch = link ?? options.shortcutItem.flatMap { URL(string: $0.type) }
    let isRestoring = launch == nil && session.stateRestorationActivity?.activityType == Restoration.activityType
    window.rootViewController = NativiumNavigationController(
      root: NativiumViewController(
        launch: launch, isShortcut: link == nil, isRestoring: isRestoring, window: session.persistentIdentifier))
    window.makeKeyAndVisible()
    self.window = window
  }

  public func stateRestorationActivity(for scene: UIScene) -> NSUserActivity? {
    NSUserActivity(activityType: Restoration.activityType)
  }

  private var controller: NativiumViewController? {
    (window?.rootViewController as? UINavigationController)?.viewControllers.first as? NativiumViewController
  }

  public func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
    if let url = contexts.first?.url { controller?.open(url) }
  }

  public func scene(_ scene: UIScene, continue activity: NSUserActivity) {
    if let url = activity.webpageURL { controller?.open(url) }
  }

  public func windowScene(
    _ scene: UIWindowScene, performActionFor item: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    let url = URL(string: item.type)
    if let url { controller?.open(url, isShortcut: true) }
    completionHandler(url != nil)
  }
}

open class NativiumNavigationController: UINavigationController {
  private var bars: [UIView]?

  public init(root: UIViewController) {
    super.init(rootViewController: root)
    isNavigationBarHidden = true
    isToolbarHidden = true
  }

  @available(*, unavailable)
  required public init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  override open func viewDidLoad() {
    super.viewDidLoad()
    interactivePopGestureRecognizer?.isEnabled = false
  }

  override open func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    guard let page = topViewController?.viewIfLoaded, page.isDescendant(of: view) else { return }
    let containers = bars ?? view.subviews.filter { $0 !== navigationBar && !page.isDescendant(of: $0) }
    bars = containers
    let areHidden = isNavigationBarHidden && isToolbarHidden
    for bar in containers { bar.accessibilityElementsHidden = areHidden }
  }

  override open var childForStatusBarStyle: UIViewController? { topViewController }
  override open var childForStatusBarHidden: UIViewController? { topViewController }
  override open var childForHomeIndicatorAutoHidden: UIViewController? { topViewController }
  override open var childForScreenEdgesDeferringSystemGestures: UIViewController? { topViewController }

  override open var supportedInterfaceOrientations: UIInterfaceOrientationMask {
    topViewController?.supportedInterfaceOrientations ?? super.supportedInterfaceOrientations
  }
}

struct WebAppLaunch {
  let origin: URL
  let start: URL
  let display: String
  let handlers: [(scheme: String, template: String)]

  init(bundle: Bundle, origin: URL) {
    self.origin = origin
    let start = (bundle.object(forInfoDictionaryKey: "nativiumStartURL") as? String).flatMap(URL.init(string:))
    self.start =
      start.flatMap { $0.host == origin.host && $0.scheme == origin.scheme ? $0 : nil }
      ?? URL(string: "/", relativeTo: origin)!.absoluteURL
    display = bundle.object(forInfoDictionaryKey: "nativiumDisplay") as? String ?? "standalone"
    handlers = (bundle.object(forInfoDictionaryKey: "nativiumProtocolHandlers") as? [[String: String]] ?? [])
      .compactMap { entry in
        guard let scheme = entry["protocol"], let template = entry["url"] else { return nil }
        return (scheme, template)
      }
  }

  private static let component = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~!'()*"))

  func target(for url: URL) -> URL? {
    if url.scheme == origin.scheme, url.host == origin.host, url.port == origin.port { return url }
    guard let scheme = url.scheme?.lowercased(),
      let handler = handlers.first(where: { $0.scheme == scheme }),
      let encoded = url.absoluteString.addingPercentEncoding(withAllowedCharacters: Self.component)
    else { return nil }
    return URL(string: handler.template.replacingOccurrences(of: "%s", with: encoded), relativeTo: origin)?
      .absoluteURL
  }
}

public final class NativiumViewController: NativiumHostController {
  private let files: URL
  private let origin: URL
  private let server: URL?
  private var script: Data?
  private var hub: HubSessions?
  private let web: WebAppLaunch
  private let launches: LaunchConfig
  private let launch: URL?
  private let windowId: String

  public init(
    bundle: Bundle = .main, launch: URL? = nil, isShortcut: Bool = false, isRestoring: Bool = false, window: String = "main"
  ) {
    windowId = window
    Restoration.begin(window, isRestoring: isRestoring)
    files = BundleUpdates.launch(bundle)
    origin =
      (bundle.object(forInfoDictionaryKey: "nativiumOrigin") as? String).flatMap(URL.init(string:))
      ?? URL(string: "https://localhost")!
    server =
      bundle.object(forInfoDictionaryKey: "nativiumDriver") as? Bool == true
      ? UserDefaults.standard.string(forKey: "nativiumServer").flatMap(URL.init(string:)) : nil
    web = WebAppLaunch(bundle: bundle, origin: origin)
    let launches = LaunchConfig(bundle: bundle, web: web)
    self.launches = launches
    let pending = launch.flatMap { launches.launch(for: $0, isShortcut: isShortcut) }
    self.launch = pending?.url
    super.init(nibName: nil, bundle: nil)
    Launches.begin(isRestoring: isRestoring)
    if !isRestoring { Restoration.state(window).queue(pending ?? PendingLaunch(url: web.start)) }
  }

  override public var prefersStatusBarHidden: Bool {
    web.display == "fullscreen" || super.prefersStatusBarHidden
  }

  override public var prefersHomeIndicatorAutoHidden: Bool {
    web.display == "fullscreen" || super.prefersHomeIndicatorAutoHidden
  }

  func open(_ url: URL, isShortcut: Bool = false) {
    guard let pending = launches.launch(for: url, isShortcut: isShortcut) else { return }
    if launches.isFocusExisting, isViewLoaded {
      Restoration.state(windowId).focused.deliver(pending)
      return
    }
    Restoration.state(windowId).queue(pending)
    (view as? NativiumView)?.navigate(to: pending.url)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  private func makeView(_ url: URL?) -> NativiumView {
    NativiumView(
      origin: origin.absoluteString, baseURL: URL(string: "/", relativeTo: origin)!.absoluteURL, url: url,
      files: files, window: windowId)
  }

  override public func loadView() {
    let view = makeView(launch ?? web.start)
    self.view = view
    if let server {
      let file = files.appending(path: "main.hbc")
      let hub = HubSessions(server: server, controller: self, make: makeView) { _ in
        (try Data(contentsOf: file, options: .alwaysMapped), "main.js")
      }
      self.hub = hub
      hub.start(view)
      if let push = UserDefaults.standard.string(forKey: "nativiumServicePush") { ServiceProbe.push(push) }
      if let states = UserDefaults.standard.string(forKey: "nativiumServiceWake") { ServiceProbe.wake(states) }
      return
    }
    let prerenders = Prerenders(controller: self, make: makeView) { [weak self] view in
      view.reset()
      self?.run(view)
    }
    self.prerenders = prerenders
    prerenders.attach(view)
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

@MainActor
enum ServiceProbe {
  private static let limit = Duration.seconds(25)
  private nonisolated static let wakes = SyncWakes()
  private static var service: NativiumNotificationService?

  private static func parse(_ json: String) -> [String: Any]? {
    Data(base64Encoded: json).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
  }

  static func wake(_ json: String) {
    let states = (parse(json) ?? [:]).compactMapValues { try? JSONSerialization.data(withJSONObject: $0) }
    wakes.run { @Sendable in
      wakes.runFetches(states, body: { _, _ in nil }) { log.notice("service probe: woke | ") }
    }
  }

  static func push(_ json: String) {
    guard let info = parse(json) else { return }
    let original = UNMutableNotificationContent()
    let alert = (info["aps"] as? [String: Any])?["alert"] as? [String: Any]
    original.title = alert?["title"] as? String ?? ""
    original.body = alert?["body"] as? String ?? ""
    original.userInfo = info
    let service = NativiumNotificationService()
    self.service = service
    service.serve(original) { @Sendable content in
      log.notice("service probe: \(content.title, privacy: .public) | \(content.body, privacy: .public)")
      guard !content.title.isEmpty else { return }
      let id = content.userInfo[NotificationContents.keyKey] as? String ?? UUID().uuidString
      UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: nil))
    }
    Task {
      try? await Task.sleep(for: limit)
      service.serviceExtensionTimeWillExpire()
    }
  }
}
