import Foundation
import NativiumServiceExtension
import Synchronization

final class FileSystemHost: SnFsSpec {
  private struct Lock {
    var key: String
    var mode: String
    var owner: ObjectIdentifier
  }

  private struct Table {
    var next = 1
    var files: Dictionary<Int, (handle: FileHandle, owner: ObjectIdentifier)> = [:]
    var locks: Dictionary<Int, Lock> = [:]
  }

  private static let table = Mutex(Table())
  private static let isChecked = Mutex(false)

  init() {}

  func nativeTerminated() {
    let owner = ObjectIdentifier(self)
    Self.table.withLock { table in
      table.locks = table.locks.filter { $0.value.owner != owner }
    }
  }

  deinit {
    let owner = ObjectIdentifier(self)
    let handles = Self.table.withLock { table in
      table.locks = table.locks.filter { $0.value.owner != owner }
      let mine = table.files.filter { $0.value.owner == owner }
      for key in mine.keys { table.files[key] = nil }
      return mine.values.map(\.handle)
    }
    for handle in handles { try? handle.close() }
  }

  func kind(origin: String, path: String) throws -> String? {
    var isDirectory: ObjCBool = false
    guard FileManager.default.fileExists(atPath: try url(origin, path).path, isDirectory: &isDirectory) else { return nil }
    return isDirectory.boolValue ? "directory" : "file"
  }

  func list(origin: String, path: String) throws -> [FileEntry] {
    let folder = try url(origin, path)
    return try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted().map { name in
      var isDirectory: ObjCBool = false
      FileManager.default.fileExists(atPath: folder.appending(path: name).path, isDirectory: &isDirectory)
      return FileEntry(name: name, isDirectory: isDirectory.boolValue)
    }
  }

  func createDirectory(origin: String, path: String) throws {
    try FileManager.default.createDirectory(at: try url(origin, path), withIntermediateDirectories: true)
  }

  func createFile(origin: String, path: String) throws {
    let file = try url(origin, path)
    guard !FileManager.default.fileExists(atPath: file.path) else { return }
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    guard FileManager.default.createFile(atPath: file.path, contents: nil) else {
      throw DOMError.unknown("couldn't create \(path)")
    }
  }

  func remove(origin: String, path: String) throws {
    try FileManager.default.removeItem(at: try url(origin, path))
  }

  func move(origin: String, from: String, to: String) throws {
    let target = try url(origin, to)
    guard Darwin.rename(try url(origin, from).path, target.path) == 0 else {
      throw DOMError.unknown("couldn't move \(from) to \(to): \(String(cString: strerror(errno)))")
    }
  }

  func copy(origin: String, from: String, to: String) throws {
    let target = try url(origin, to)
    if FileManager.default.fileExists(atPath: target.path) { try FileManager.default.removeItem(at: target) }
    try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
    try FileManager.default.copyItem(at: try url(origin, from), to: target)
  }

  func modified(origin: String, path: String) throws -> Double {
    let attributes = try FileManager.default.attributesOfItem(atPath: try url(origin, path).path)
    return ((attributes[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0) * 1000
  }

  func `open`(origin: String, path: String) throws -> Int {
    let handle = try FileHandle(forUpdating: try url(origin, path))
    let owner = ObjectIdentifier(self)
    return Self.table.withLock { table in
      let id = table.next
      table.next += 1
      table.files[id] = (handle, owner)
      return id
    }
  }

  func close(file: Int) throws {
    let handle = Self.table.withLock { $0.files.removeValue(forKey: file)?.handle }
    try handle?.close()
  }

  func read(file: Int, offset: Double, length: Int) throws -> Data {
    let handle = try handle(file)
    try handle.seek(toOffset: UInt64(offset))
    return try handle.read(upToCount: length) ?? Data()
  }

  func write(file: Int, offset: Double, data: RawSpan) throws {
    let handle = try handle(file)
    try handle.seek(toOffset: UInt64(offset))
    try handle.write(contentsOf: data.withUnsafeBytes { Data($0) })
  }

  func truncate(file: Int, size: Double) throws {
    try handle(file).truncate(atOffset: UInt64(size))
  }

  func size(file: Int) throws -> Double {
    Double(try handle(file).seekToEnd())
  }

  func flush(file: Int) throws {
    try handle(file).synchronize()
  }

  func lock(origin: String, path: String, mode: String) throws -> Int {
    let key = "\(origin)\n\(path)"
    let owner = ObjectIdentifier(self)
    return Self.table.withLock { table in
      let held = table.locks.values.filter { $0.key == key }
      guard held.allSatisfy({ $0.mode == mode && mode != "exclusive" }) else { return 0 }
      let id = table.next
      table.next += 1
      table.locks[id] = Lock(key: key, mode: mode, owner: owner)
      return id
    }
  }

  func unlock(token: Int) throws {
    _ = Self.table.withLock { $0.locks.removeValue(forKey: token) }
  }

  func isLocked(origin: String, path: String) throws -> Bool {
    let key = "\(origin)\n\(path)"
    return Self.table.withLock { table in
      table.locks.values.contains { $0.key == key || $0.key.hasPrefix(key + "/") }
    }
  }

  private func handle(_ file: Int) throws -> FileHandle {
    guard let handle = Self.table.withLock({ $0.files[file]?.handle }) else {
      throw DOMError.invalidState("the file was already closed")
    }
    return handle
  }

  private static func checkFormat(in folder: URL) throws {
    if isChecked.withLock({ $0 }) { return }
    let file = folder.appending(path: "format", directoryHint: .notDirectory)
    if FileManager.default.fileExists(atPath: file.path) {
      let text = try String(contentsOf: file, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
      do { try StorageFormat.check(Int(text) ?? 0) } catch { throw StorageHost.error(error) }
    }
    isChecked.withLock { $0 = true }
  }

  private func url(_ origin: String, _ path: String) throws -> URL {
    let name = origin.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "default"
    let base = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let folder = base.appending(path: "Nativium/FileSystem", directoryHint: .isDirectory)
    if origin != "nativium-launch" { try Self.checkFormat(in: folder) }
    return folder.appending(path: "\(name)/\(path)", directoryHint: .notDirectory)
  }
}
