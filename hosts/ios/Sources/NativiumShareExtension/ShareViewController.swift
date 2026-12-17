import UIKit
import UniformTypeIdentifiers

private struct SharedFile: Codable, Sendable {
  var path: String
  var name: String
  var type: String
}

private struct Shared: Codable, Sendable {
  var title: String
  var text: String
  var files: [SharedFile]
}

open class NativiumShareViewController: UIViewController {
  override open func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
  }

  override open func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    Task { await self.share() }
  }

  private func share() async {
    let bundle = Bundle.main
    guard let group = bundle.object(forInfoDictionaryKey: "nativiumAppGroup") as? String,
      let scheme = bundle.object(forInfoDictionaryKey: "nativiumShareScheme") as? String,
      let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return finish() }
    let id = UUID().uuidString
    let folder = container.appending(path: "Shares/\(id)", directoryHint: .isDirectory)
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    var title = ""
    var content = ""
    var texts: [String] = []
    var links: [String] = []
    var files: [SharedFile] = []
    for item in extensionContext?.inputItems as? [NSExtensionItem] ?? [] {
      if title.isEmpty { title = item.attributedTitle?.string ?? "" }
      if content.isEmpty { content = item.attributedContentText?.string ?? "" }
      for provider in item.attachments ?? [] {
        let types = provider.registeredTypeIdentifiers.compactMap(UTType.init)
        if let link = types.first(where: { $0.conforms(to: .url) && !$0.conforms(to: .fileURL) }) {
          if let url = await Self.load(provider, link) { links.append(url) }
        } else if provider.suggestedName == nil, let text = types.first(where: { $0.conforms(to: .plainText) }) {
          if let value = await Self.load(provider, text) { texts.append(value) }
        } else if let type = types.first(where: { $0.conforms(to: .data) }),
          let file = await Self.copy(provider, type, into: folder, index: files.count)
        {
          files.append(file)
        }
      }
    }
    if links.isEmpty {
      if !content.isEmpty { texts.insert(content, at: 0) }
    } else if title.isEmpty {
      title = content
    }
    let shared = Shared(title: title, text: (texts + links).joined(separator: " "), files: files)
    guard let data = try? JSONEncoder().encode(shared),
      (try? data.write(to: folder.appending(path: "share.json"))) != nil,
      let url = URL(string: "\(scheme)://share?id=\(id)")
    else { return finish() }
    open(url)
    finish()
  }

  private static func load(_ provider: NSItemProvider, _ type: UTType) async -> String? {
    await withCheckedContinuation { (continuation: CheckedContinuation<String?, Never>) in
      let done: @Sendable (NSItemProviderReading?, (any Error)?) -> Void = { value, _ in
        continuation.resume(returning: (value as? NSURL)?.absoluteString ?? (value as? NSString).map { $0 as String })
      }
      if type.conforms(to: .url) {
        _ = provider.loadObject(ofClass: NSURL.self, completionHandler: done)
      } else {
        _ = provider.loadObject(ofClass: NSString.self, completionHandler: done)
      }
    }
  }

  private static func copy(_ provider: NSItemProvider, _ type: UTType, into folder: URL, index: Int) async -> SharedFile? {
    let suggested = provider.suggestedName
    return await withCheckedContinuation { (continuation: CheckedContinuation<SharedFile?, Never>) in
      _ = provider.loadFileRepresentation(for: type, openInPlace: false) { @Sendable url, _, _ in
        guard let url else { return continuation.resume(returning: nil) }
        var name = (suggested ?? url.deletingPathExtension().lastPathComponent).replacingOccurrences(of: "/", with: "_")
        if let ext = type.preferredFilenameExtension ?? (url.pathExtension.isEmpty ? nil : url.pathExtension),
          !name.lowercased().hasSuffix(".\(ext.lowercased())")
        {
          name += ".\(ext)"
        }
        let path = "\(index)/\(name)"
        let target = folder.appending(path: path)
        do {
          try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
          try FileManager.default.copyItem(at: url, to: target)
          continuation.resume(returning: SharedFile(path: path, name: name, type: type.preferredMIMEType ?? "application/octet-stream"))
        } catch {
          continuation.resume(returning: nil)
        }
      }
    }
  }

  private func open(_ url: URL) {
    typealias Open = @convention(c) (AnyObject, Selector, NSURL, NSDictionary, AnyObject?) -> Void
    let selector = NSSelectorFromString("openURL:options:completionHandler:")
    var responder: UIResponder? = self
    while let current = responder {
      if current is UIApplication, let method = class_getMethodImplementation(type(of: current), selector) {
        unsafeBitCast(method, to: Open.self)(current, selector, url as NSURL, NSDictionary(), nil)
        return
      }
      responder = current.next
    }
  }

  private func finish() {
    extensionContext?.completeRequest(returningItems: [], completionHandler: nil)
  }
}
