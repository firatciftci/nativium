import PhotosUI
import UIKit
import UniformTypeIdentifiers

final class FilesHost: NSObject, SnFilesSpec, PHPickerViewControllerDelegate, UIDocumentPickerDelegate {
  private var picking: Double?
  private weak var picker: UIViewController?

  override init() {
    super.init()
  }

  isolated deinit {
    picker?.dismiss(animated: false)
  }

  func pick(node: Double, accept: String, isMultiple: Bool, capture: String?) {
    guard let presenter = nativeView?.presenter() else {
      emitPicked(PickedFiles(node: node))
      return
    }
    picking = node
    let tokens = accept.split(separator: ",")
      .map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
    let hasImages = tokens.contains { $0.hasPrefix("image/") }
    let hasVideos = tokens.contains { $0.hasPrefix("video/") }
    let controller: UIViewController
    if !tokens.isEmpty, tokens.allSatisfy({ $0.hasPrefix("image/") || $0.hasPrefix("video/") }) {
      var configuration = PHPickerConfiguration()
      configuration.selectionLimit = isMultiple ? 0 : 1
      configuration.preferredAssetRepresentationMode = .current
      configuration.filter = hasImages && hasVideos ? .any(of: [.images, .videos]) : hasVideos ? .videos : .images
      let photos = PHPickerViewController(configuration: configuration)
      photos.delegate = self
      controller = photos
    } else {
      let documents = UIDocumentPickerViewController(forOpeningContentTypes: Self.contentTypes(tokens), asCopy: true)
      documents.allowsMultipleSelection = isMultiple
      documents.delegate = self
      controller = documents
    }
    picker = controller
    presenter.present(controller, animated: true)
  }

  func complete(files: [BlobRef]) -> Bool {
    guard picking != nil, let picker else { return false }
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let urls = files.map { file in
      let url = directory.appendingPathComponent(file.name ?? "file")
      try? file.data.write(to: url)
      return url
    }
    if let document = picker as? UIDocumentPickerViewController {
      document.dismiss(animated: false)
      documentPicker(document, didPickDocumentsAt: urls)
      return true
    }
    picker.dismiss(animated: false)
    deliver(
      urls.compactMap { url in
        let provider = NSItemProvider(contentsOf: url)
        provider?.suggestedName = url.deletingPathExtension().lastPathComponent
        return provider
      })
    return true
  }

  func save(file: BlobRef) {
    guard let presenter = nativeView?.presenter() else { return }
    let name = file.name.flatMap { $0.isEmpty ? nil : $0 } ?? "download"
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let url = directory.appendingPathComponent(name)
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      try file.data.write(to: url)
    } catch {
      return
    }
    presenter.present(UIDocumentPickerViewController(forExporting: [url], asCopy: true), animated: true)
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: Array<PHPickerResult>) {
    picker.dismiss(animated: true)
    deliver(results.map(\.itemProvider))
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: Array<URL>) {
    deliver(
      urls.compactMap { url -> BlobRef? in
        guard let data = try? Data(contentsOf: url) else { return nil }
        let modified = (try? url.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        return BlobRef(
          type: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "", data: data,
          name: url.lastPathComponent, lastModified: modified ?? Date())
      })
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    deliver(nil)
  }

  private func deliver(_ files: Array<BlobRef>?) {
    guard let node = picking else { return }
    picking = nil
    emitPicked(PickedFiles(node: node, files: files?.isEmpty == false ? files : nil))
  }

  private func deliver(_ providers: Array<NSItemProvider>) {
    Task { @MainActor [weak self] in
      var files: Array<BlobRef> = []
      for provider in providers {
        if let file = await Self.load(provider) { files.append(file) }
      }
      self?.deliver(files)
    }
  }

  private static let wildcards: Dictionary<String, UTType> = [
    "image/*": .image, "video/*": .movie, "audio/*": .audio, "text/*": .text,
  ]

  private static func contentTypes(_ accept: Array<String>) -> Array<UTType> {
    let types = accept.compactMap { token -> UTType? in
      if token.hasPrefix(".") { return UTType(filenameExtension: String(token.dropFirst())) }
      return wildcards[token] ?? UTType(mimeType: token)
    }
    return types.isEmpty ? [.item] : types
  }

  private static func load(_ provider: NSItemProvider) async -> BlobRef? {
    let types = provider.registeredContentTypes
    guard let type = types.first(where: { $0.conforms(to: .image) || $0.conforms(to: .movie) }) ?? types.first
    else { return nil }
    let suggested = provider.suggestedName
    return await withCheckedContinuation { continuation in
      _ = provider.loadFileRepresentation(for: type, openInPlace: false) { url, _, _ in
        guard let url, let data = try? Data(contentsOf: url) else {
          continuation.resume(returning: nil)
          return
        }
        let name = suggested.map { url.pathExtension.isEmpty ? $0 : "\($0).\(url.pathExtension)" }
        continuation.resume(
          returning: BlobRef(
            type: type.preferredMIMEType ?? "application/octet-stream", data: data,
            name: name ?? url.lastPathComponent, lastModified: Date()))
      }
    }
  }
}
