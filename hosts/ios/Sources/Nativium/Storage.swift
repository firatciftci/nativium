import Foundation
import OSLog
import NativiumServiceExtension
import SQLite3

private let log = Logger(subsystem: "dev.nativium", category: "storage")
private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

final class Storage: @unchecked Sendable {
  private static let lock = NSLock()
  nonisolated(unsafe) private static var stores: Dictionary<String, Storage> = [:]
  private let queue = DispatchQueue(label: "dev.nativium.storage")
  private let name: String
  private let isShared: Bool
  private var database: OpaquePointer?
  private(set) var version = 0.0

  static func of(origin: String, isShared: Bool = false) -> Storage {
    lock.withLock {
      if let store = stores[origin] { return store }
      let store = Storage(origin: origin, isShared: isShared)
      stores[origin] = store
      return store
    }
  }

  private init(origin: String, isShared: Bool) {
    name = origin.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "default"
    self.isShared = isShared
    queue.async { [self] in _ = open() }
  }

  deinit {
    sqlite3_close(database)
  }

  func load() -> String {
    queue.sync {
      var items: Dictionary<String, String> = [:]
      run("SELECT key, value FROM items") { statement in
        while sqlite3_step(statement) == SQLITE_ROW {
          items[Self.column(statement, 0)] = Self.column(statement, 1)
        }
      }
      guard let data = try? JSONSerialization.data(withJSONObject: items) else { return "{}" }
      return String(decoding: data, as: UTF8.self)
    }
  }

  func set(_ key: String, value: String?) {
    version += 1
    queue.async { [self] in
      if let value {
        run("INSERT OR REPLACE INTO items (key, value) VALUES (?, ?)", key, value) { sqlite3_step($0) }
      } else {
        run("DELETE FROM items WHERE key = ?", key) { sqlite3_step($0) }
      }
    }
  }

  func clear() {
    version += 1
    queue.async { [self] in
      run("DELETE FROM items") { sqlite3_step($0) }
    }
  }

  func flush() {
    queue.sync {}
  }

  private func open() -> OpaquePointer? {
    if let database { return database }
    let files = FileManager.default
    guard
      let base = (isShared ? AppGroup.container : nil)
        ?? (try? files.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true))
    else { return nil }
    let folder = base.appending(path: "Nativium/Storage", directoryHint: .isDirectory)
    try? files.createDirectory(at: folder, withIntermediateDirectories: true)
    var handle: OpaquePointer?
    let path = folder.appending(path: "\(name).sqlite").path
    guard
      sqlite3_open_v2(path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOMUTEX, nil) == SQLITE_OK
    else {
      log.error("opening \(path, privacy: .public) failed")
      sqlite3_close(handle)
      return nil
    }
    sqlite3_exec(
      handle,
      """
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS items (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) WITHOUT ROWID;
      """, nil, nil, nil)
    database = handle
    return handle
  }

  private func run(_ sql: String, _ values: String..., body: (OpaquePointer) -> Void) {
    guard let database = open() else { return }
    var statement: OpaquePointer?
    guard sqlite3_prepare_v2(database, sql, -1, &statement, nil) == SQLITE_OK, let statement else {
      log.error("\(String(cString: sqlite3_errmsg(database)), privacy: .public)")
      return
    }
    defer { sqlite3_finalize(statement) }
    for (index, value) in values.enumerated() {
      _ = value.withCString { sqlite3_bind_text(statement, Int32(index + 1), $0, Int32(value.utf8.count), transient) }
    }
    body(statement)
  }

  private static func column(_ statement: OpaquePointer, _ index: Int32) -> String {
    guard let text = sqlite3_column_text(statement, index) else { return "" }
    return String(
      decoding: UnsafeBufferPointer(start: text, count: Int(sqlite3_column_bytes(statement, index))), as: UTF8.self)
  }
}

final class DataStore: @unchecked Sendable {
  struct Failure: Error {
    var message: String
    var isQuota: Bool
  }

  private static let lock = NSLock()
  nonisolated(unsafe) private static var stores: Dictionary<String, DataStore> = [:]

  static func of(origin: String) -> DataStore {
    lock.withLock {
      if let store = stores[origin] { return store }
      let store = DataStore(origin: origin)
      stores[origin] = store
      return store
    }
  }

  private let queue = DispatchQueue(label: "dev.nativium.data")
  private let file: URL?
  private var database: OpaquePointer?

  private init(origin: String) {
    let name = origin.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "default"
    let files = FileManager.default
    let base = try? files.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    let folder = base?.appending(path: "Nativium/Storage", directoryHint: .isDirectory)
    if let folder { try? files.createDirectory(at: folder, withIntermediateDirectories: true) }
    file = folder?.appending(path: "\(name).sqlite")
  }

  deinit {
    sqlite3_close(database)
  }

  func read(
    _ range: Data, limit: Int?, isReverse: Bool, done: @escaping @Sendable (Result<Data, Failure>) -> Void
  ) {
    queue.async { [self] in
      let parts = Self.split(range)
      guard parts.count >= 2, parts.count % 2 == 0 else { return done(.success(Data())) }
      let order = isReverse ? "DESC" : "ASC"
      let bound = limit.map { " LIMIT \(max(0, $0))" } ?? ""
      done(
        Result {
          var out = Data()
          for start in stride(from: 0, to: parts.count, by: 2) {
            if start > 0 {
              Self.append(Data(), to: &out)
              Self.append(Data(), to: &out)
            }
            try run(
              "SELECT key, value FROM entries WHERE key >= ?1 AND key < ?2 ORDER BY key \(order)\(bound)",
              [parts[start], parts[start + 1]]
            ) { statement in
              while sqlite3_step(statement) == SQLITE_ROW {
                Self.append(Self.blob(statement, 0), to: &out)
                Self.append(Self.blob(statement, 1), to: &out)
              }
              return SQLITE_DONE
            }
          }
          return out
        }.mapError { $0 as? Failure ?? Failure(message: "\($0)", isQuota: false) })
    }
  }

  func write(_ ops: Data, done: @escaping @Sendable (Failure?) -> Void) {
    queue.async { [self] in
      do {
        try exec("BEGIN IMMEDIATE")
        do {
          var offset = ops.startIndex
          while offset < ops.endIndex {
            let op = ops[offset]
            offset += 1
            let first = Self.take(ops, &offset)
            let second = Self.take(ops, &offset)
            switch op {
            case 0: try run("INSERT OR REPLACE INTO entries (key, value) VALUES (?1, ?2)", [first, second]) { sqlite3_step($0) }
            case 1: try run("DELETE FROM entries WHERE key = ?1", [first]) { sqlite3_step($0) }
            default: try run("DELETE FROM entries WHERE key >= ?1 AND key < ?2", [first, second]) { sqlite3_step($0) }
            }
          }
          try exec("COMMIT")
          done(nil)
        } catch {
          try? exec("ROLLBACK")
          throw error
        }
      } catch {
        done(error as? Failure ?? Failure(message: "\(error)", isQuota: false))
      }
    }
  }

  func estimate() -> Dictionary<String, Any> {
    var usage = 0
    if let file {
      for suffix in ["", "-wal"] {
        let path = file.path + suffix
        usage += (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? Int) ?? 0
      }
    }
    let capacity = (try? file?.resourceValues(forKeys: [.volumeTotalCapacityKey]).volumeTotalCapacity) ?? 0
    return ["usage": usage, "quota": Int(Double(capacity) * 0.6)]
  }

  private func open() throws -> OpaquePointer {
    if let database { return database }
    guard let file else { throw Failure(message: "no storage folder", isQuota: false) }
    var handle: OpaquePointer?
    guard
      sqlite3_open_v2(file.path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOMUTEX, nil)
        == SQLITE_OK, let handle
    else {
      sqlite3_close(handle)
      throw Failure(message: "opening \(file.path) failed", isQuota: false)
    }
    sqlite3_exec(
      handle,
      """
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS entries (key BLOB PRIMARY KEY NOT NULL, value BLOB NOT NULL) WITHOUT ROWID;
      """, nil, nil, nil)
    database = handle
    return handle
  }

  private func failure(_ database: OpaquePointer, _ code: Int32) -> Failure {
    Failure(message: String(cString: sqlite3_errmsg(database)), isQuota: code == SQLITE_FULL)
  }

  private func exec(_ sql: String) throws {
    let database = try open()
    let code = sqlite3_exec(database, sql, nil, nil, nil)
    if code != SQLITE_OK { throw failure(database, code) }
  }

  private func run(_ sql: String, _ values: Array<Data>, body: (OpaquePointer) -> Int32) throws {
    let database = try open()
    var statement: OpaquePointer?
    let prepared = sqlite3_prepare_v2(database, sql, -1, &statement, nil)
    guard prepared == SQLITE_OK, let statement else { throw failure(database, prepared) }
    defer { sqlite3_finalize(statement) }
    for (index, value) in values.enumerated() {
      let position = Int32(index + 1)
      if value.isEmpty {
        sqlite3_bind_zeroblob(statement, position, 0)
      } else {
        _ = value.withUnsafeBytes {
          sqlite3_bind_blob(statement, position, $0.baseAddress, Int32($0.count), transient)
        }
      }
    }
    let code = body(statement)
    if code != SQLITE_DONE && code != SQLITE_ROW { throw failure(database, code) }
  }

  private static func blob(_ statement: OpaquePointer, _ index: Int32) -> Data {
    let count = Int(sqlite3_column_bytes(statement, index))
    guard count > 0, let bytes = sqlite3_column_blob(statement, index) else { return Data() }
    return Data(bytes: bytes, count: count)
  }

  private static func append(_ value: Data, to out: inout Data) {
    var length = UInt32(value.count).littleEndian
    withUnsafeBytes(of: &length) { out.append(contentsOf: $0) }
    out.append(value)
  }

  private static func take(_ data: Data, _ offset: inout Data.Index) -> Data {
    guard offset + 4 <= data.endIndex else {
      offset = data.endIndex
      return Data()
    }
    var length: UInt32 = 0
    for shift in 0..<4 { length |= UInt32(data[offset + shift]) << (8 * UInt32(shift)) }
    let start = offset + 4
    let end = min(data.endIndex, start + Int(length))
    offset = end
    return data.subdata(in: start..<end)
  }

  private static func split(_ data: Data) -> Array<Data> {
    var parts: Array<Data> = []
    var offset = data.startIndex
    while offset < data.endIndex { parts.append(take(data, &offset)) }
    return parts
  }
}
