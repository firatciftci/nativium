import AVFoundation
import Foundation
import NativiumCore
import UniformTypeIdentifiers

enum Blobs {
  struct Entry {
    var type: String
    var data: Data
  }

  static func read(_ url: URL) -> Entry? {
    guard url.scheme == "blob" else { return nil }
    var address = url.absoluteString
    return address.withUTF8 { bytes -> Entry? in
      var blob = SnBlob()
      guard sn_blobs_read(SnStr(ptr: bytes.baseAddress, len: bytes.count), &blob) else { return nil }
      let type =
        blob.kind.ptr == nil
        ? "" : String(decoding: UnsafeBufferPointer(start: blob.kind.ptr, count: blob.kind.len), as: UTF8.self)
      let data = blob.data.ptr == nil ? Data() : Data(bytes: blob.data.ptr, count: blob.data.len)
      return Entry(type: type, data: data)
    }
  }

  static func uniformType(of entry: Entry) -> String {
    let mime = entry.type.split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
    if !mime.isEmpty, let type = UTType(mimeType: mime) { return type.identifier }
    let head = Array(entry.data.prefix(12))
    if head.count >= 8, head[4...7].elementsEqual([0x66, 0x74, 0x79, 0x70]) { return UTType.mpeg4Movie.identifier }
    if head.count >= 12, head[0...3].elementsEqual([0x52, 0x49, 0x46, 0x46]),
      head[8...11].elementsEqual([0x57, 0x41, 0x56, 0x45]) {
      return UTType.wav.identifier
    }
    if head.starts(with: [0x49, 0x44, 0x33]) || head.starts(with: [0xFF, 0xFB]) { return UTType.mp3.identifier }
    return UTType.mpeg4Movie.identifier
  }
}

final class BlobResourceLoader: NSObject, AVAssetResourceLoaderDelegate, Sendable {
  private let entry: Blobs.Entry
  let queue = DispatchQueue(label: "dev.nativium.blob")

  init(entry: Blobs.Entry) {
    self.entry = entry
  }

  func resourceLoader(
    _ resourceLoader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource request: AVAssetResourceLoadingRequest
  ) -> Bool {
    if let info = request.contentInformationRequest {
      info.contentType = Blobs.uniformType(of: entry)
      info.contentLength = Int64(entry.data.count)
      info.isByteRangeAccessSupported = true
    }
    if let wanted = request.dataRequest {
      let start = Int(wanted.currentOffset)
      let end =
        wanted.requestsAllDataToEndOfResource
        ? entry.data.count : min(entry.data.count, Int(wanted.requestedOffset) + wanted.requestedLength)
      if start < end { wanted.respond(with: entry.data.subdata(in: start..<end)) }
    }
    request.finishLoading()
    return true
  }
}
