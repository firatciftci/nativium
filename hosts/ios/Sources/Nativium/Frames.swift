import UIKit
import UniformTypeIdentifiers
import WebKit

private let handlerName = "nativium"
private let mirrorScheme = "nativium"
private let framedSchemes: Set<String> = ["http", "https", "about", "data", "blob", "javascript", mirrorScheme]

private final class Relay: NSObject, WKScriptMessageHandler {
  weak var frame: SnFrameView?

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let text = message.body as? String else { return }
    frame?.events.message(FrameMessage(data: text))
  }
}

private func moved(_ url: URL, to scheme: String) -> URL? {
  var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
  parts?.scheme = scheme
  return parts?.url
}

private final class AppFiles: NSObject, WKURLSchemeHandler {
  weak var root: NativiumView?
  private var loads: Dictionary<ObjectIdentifier, Task<Void, Never>> = [:]

  func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
    guard let url = task.request.url, let scheme = root?.baseURL?.scheme, let target = moved(url, to: scheme) else {
      task.didFailWithError(URLError(.badURL))
      return
    }
    let method = task.request.httpMethod ?? "GET"
    if method == "GET" || method == "HEAD", let file = root?.bundled(target),
      let data = try? Data(contentsOf: file, options: .alwaysMapped)
    {
      let type = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
      respond(task, url: url, status: 200, headers: ["Content-Type": type, "Content-Length": String(data.count)])
      if method == "GET" { task.didReceive(data) }
      task.didFinish()
      return
    }
    var request = task.request
    request.url = target
    let key = ObjectIdentifier(task)
    loads[key] = Task { @MainActor [weak self] in
      do {
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let self, loads.removeValue(forKey: key) != nil else { return }
        let http = response as? HTTPURLResponse
        var headers: Dictionary<String, String> = [:]
        for (name, value) in http?.allHeaderFields ?? [:] {
          guard let name = name as? String, let value = value as? String else { continue }
          let lower = name.lowercased()
          if lower != "content-encoding" && lower != "content-length" { headers[name] = value }
        }
        respond(task, url: url, status: http?.statusCode ?? 200, headers: headers)
        task.didReceive(data)
        task.didFinish()
      } catch {
        guard let self, loads.removeValue(forKey: key) != nil else { return }
        task.didFailWithError(error)
      }
    }
  }

  func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
    loads.removeValue(forKey: ObjectIdentifier(task))?.cancel()
  }

  private func respond(
    _ task: any WKURLSchemeTask, url: URL, status: Int, headers: Dictionary<String, String>
  ) {
    guard let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)
    else { return }
    task.didReceive(response)
  }
}

final class SnFrameView: WKWebView, WKNavigationDelegate, WKUIDelegate, SnFrameViewSpec {
  let events: SnFrameEvents
  private let files: AppFiles
  private var page: (url: URL, html: String)?
  private var isLoadingPage = false

  init(events: SnFrameEvents) {
    self.events = events
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()
    configuration.allowsInlineMediaPlayback = true
    configuration.mediaTypesRequiringUserActionForPlayback = .audio
    let relay = Relay()
    configuration.userContentController.add(relay, name: handlerName)
    files = AppFiles()
    files.root = events.instance?.nativeView
    configuration.setURLSchemeHandler(files, forURLScheme: mirrorScheme)
    super.init(frame: .zero, configuration: configuration)
    relay.frame = self
    isOpaque = false
    backgroundColor = .clear
    scrollView.backgroundColor = .clear
    scrollView.isScrollEnabled = false
    scrollView.bounces = false
    scrollView.contentInsetAdjustmentBehavior = .never
    accessibilityContainerType = .semanticGroup
    navigationDelegate = self
    uiDelegate = self
    #if DEBUG
      isInspectable = true
    #endif
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  func update(_ props: SnFrameProps, changed: SnFrameProps.Changed) {
    if changed.contains(.page) { load(props.page) }
  }

  private func load(_ next: Array<String>) {
    guard next.count >= 2, let url = URL(string: next[0]) else { return }
    let isLocal = next.count > 2 && next[2] == "local"
    page = ((isLocal ? mirrored(url) : nil) ?? url, next[1])
    Task { @MainActor [weak self] in
      await CookieSync.shared.ready()
      self?.reloadPage()
    }
  }

  private func mirrored(_ url: URL) -> URL? {
    guard let root = files.root, root.files != nil, let base = root.baseURL, url.scheme == base.scheme,
      url.host == base.host, url.port == base.port
    else { return nil }
    return moved(url, to: mirrorScheme)
  }

  private func outward(_ url: URL) -> URL {
    guard url.scheme == mirrorScheme, let scheme = files.root?.baseURL?.scheme else { return url }
    return moved(url, to: scheme) ?? url
  }

  private func reloadPage() {
    guard let page else { return }
    isLoadingPage = true
    loadHTMLString(page.html, baseURL: page.url)
  }

  func run(script: String) {
    evaluateJavaScript(script, completionHandler: nil)
  }

  func evaluate(script: String) async throws -> String {
    await withCheckedContinuation { continuation in
      evaluateJavaScript(script) { result, _ in continuation.resume(returning: result as? String ?? "") }
    }
  }

  func insert(_ text: String) {
    func responder(in view: UIView) -> (any UIKeyInput)? {
      if view.isFirstResponder, let input = view as? any UIKeyInput { return input }
      for child in view.subviews {
        if let found = responder(in: child) { return found }
      }
      return nil
    }
    responder(in: self)?.insertText(text)
  }

  func close() {
    stopLoading()
    configuration.userContentController.removeScriptMessageHandler(forName: handlerName)
    navigationDelegate = nil
    uiDelegate = nil
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void
  ) {
    let url = action.request.url.map(outward)
    if action.targetFrame?.isMainFrame == true {
      if isLoadingPage {
        isLoadingPage = false
        decisionHandler(.allow)
        return
      }
      events.navigate(FrameLink(url: url?.absoluteString ?? ""))
      decisionHandler(.cancel)
      return
    }
    if let url, let scheme = url.scheme?.lowercased(), !framedSchemes.contains(scheme) {
      events.open(FrameLink(url: url.absoluteString))
      decisionHandler(.cancel)
      return
    }
    decisionHandler(.allow)
  }

  func webView(
    _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = action.request.url.map(outward)?.absoluteString, !url.isEmpty { events.open(FrameLink(url: url)) }
    return nil
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    reloadPage()
  }
}
