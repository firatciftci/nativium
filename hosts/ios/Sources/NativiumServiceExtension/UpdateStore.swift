import Foundation
import NativiumCore

public struct UpdateStore: Sendable {
  public let url: URL
  public let keys: [String]
  public let root = AppGroup.folder.appending(path: "Updates")
  public let embedded: URL
  public var running: String?
  private let manifest: String

  public init?(app: Bundle) {
    embedded = app.bundleURL.appending(path: "app")
    guard let entry = app.object(forInfoDictionaryKey: "nativiumUpdates") as? [String: Any],
      let url = (entry["url"] as? String).flatMap(URL.init(string:)), let keys = entry["publicKeys"] as? [String],
      let manifest = try? String(contentsOf: embedded.appending(path: "update.json"), encoding: .utf8)
    else { return nil }
    self.url = url.hasDirectoryPath ? url : url.appending(path: "")
    self.keys = keys
    self.manifest = manifest
  }

  public func run(_ op: String, _ more: [String: any Sendable] = [:]) throws -> Data {
    var request: [String: Any] = ["op": op, "root": root.path, "embedded": manifest, "keys": keys]
    if let running { request["running"] = running }
    request.merge(more) { $1 }
    return try JSONSerialization.data(withJSONObject: request).withUnsafeBytes { bytes in
      let answer = sn_updates_run(SnStr(ptr: bytes.bindMemory(to: UInt8.self).baseAddress, len: bytes.count))
      return Data(UnsafeBufferPointer(start: answer.ptr, count: answer.len))
    }
  }

  var folder: String? {
    (try? run("peek")).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["folder"] as? String
  }
}
