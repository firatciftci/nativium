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
  var window: UIWindow?
  private var session: HubSessions?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let server =
      UserDefaults.standard.string(forKey: "nativiumServer").flatMap(URL.init(string:))
      ?? URL(string: "http://localhost:5173")!
    var origin = URLComponents()
    origin.scheme = server.scheme
    origin.host = server.host
    origin.port = server.port
    let name = origin.string ?? server.absoluteString
    origin.path = "/"
    let base = origin.url
    let make = { (url: URL) in NativiumView(origin: name, baseURL: base, url: url) }
    let view = make(server)
    let controller = NativiumHostController()
    controller.view = view
    let dev = HubSessions(server: server, controller: controller, make: make) { session in
      let (client, response) = try await session.data(from: server.appending(path: "__nativium/client.js"))
      guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
      return (client, "nativium-client.js")
    }
    let window = UIWindow(windowScene: scene)
    window.rootViewController = controller
    window.makeKeyAndVisible()
    self.window = window
    self.session = dev
    dev.start(view)
  }
}
