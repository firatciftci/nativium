import UIKit
import WebKit

private let handlerName = "nativium"

private final class Relay: NSObject, WKScriptMessageHandler {
  weak var frame: SnFrameView?

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let text = message.body as? String else { return }
    frame?.events.message(FrameMessage(data: text))
  }
}

final class SnFrameView: WKWebView, WKNavigationDelegate, WKUIDelegate, SnFrameViewSpec {
  let events: SnFrameEvents
  private var page: (url: URL, html: String)?
  private var isLoadingPage = false
  private var schemes: Set<String> = []

  init(events: SnFrameEvents) {
    self.events = events
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .default()
    configuration.allowsInlineMediaPlayback = true
    configuration.mediaTypesRequiringUserActionForPlayback = .audio
    let relay = Relay()
    configuration.userContentController.add(relay, name: handlerName)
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
    if changed.contains(.schemes) { schemes = Set(props.schemes) }
    if changed.contains(.page) { load(props.page) }
  }

  private func load(_ next: Array<String>) {
    guard next.count >= 2, let url = URL(string: next[0]) else { return }
    page = (url, next[1])
    Task { @MainActor [weak self] in
      await CookieSync.shared.ready()
      self?.reloadPage()
    }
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
    let url = action.request.url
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
    guard let url, let scheme = url.scheme?.lowercased(), !schemes.isEmpty else {
      decisionHandler(.cancel)
      return
    }
    if !schemes.contains(scheme) {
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
    if let url = action.request.url?.absoluteString, !url.isEmpty { events.open(FrameLink(url: url)) }
    return nil
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    reloadPage()
  }
}
