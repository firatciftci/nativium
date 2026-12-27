import Foundation
import OSLog
import NativiumServiceExtension
import SQLite3

private let log = Logger(subsystem: "dev.nativium", category: "storage")
private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

private enum Value {
  case text(String)
  case blob(Data)
  case null

  init(_ text: String?) { self = text.map(Value.text) ?? .null }
}

private final class Database {
  private let file: URL
  private let schema: String
  private var handle: OpaquePointer?

  init(_ file: URL, schema: String) {
    self.file = file
    self.schema = schema
  }

  deinit {
    close()
  }

  static let folder = URL.applicationSupportDirectory.appending(path: "Nativium/Storage", directoryHint: .isDirectory)

  func transaction(isStrict: Bool = false, _ body: () throws -> Void) throws {
    let log = isStrict ? try openLog() : nil
    defer { if let log { Darwin.close(log) } }
    try exec("BEGIN IMMEDIATE")
    do {
      try body()
      try exec("COMMIT")
    } catch {
      try? exec("ROLLBACK")
      throw error
    }
    if let log, fcntl(log, F_FULLFSYNC) != 0, fsync(log) != 0 { throw Self.logFailure() }
  }

  func run(_ sql: String, _ values: Value..., row: (OpaquePointer) -> Void = { _ in }) throws {
    let database = try open()
    var statement: OpaquePointer?
    let prepared = sqlite3_prepare_v2(database, sql, -1, &statement, nil)
    guard prepared == SQLITE_OK, let statement else { throw StorageFailure(database, prepared) }
    defer { sqlite3_finalize(statement) }
    for (index, value) in values.enumerated() {
      let bound = Self.bind(value, to: statement, at: Int32(index + 1))
      if bound != SQLITE_OK { throw StorageFailure(database, bound) }
    }
    while true {
      let code = sqlite3_step(statement)
      if code == SQLITE_DONE { return }
      guard code == SQLITE_ROW else { throw StorageFailure(database, code) }
      row(statement)
    }
  }

  func recovering<T>(
    startsAgain: Bool = true, carry: (Database) throws -> Void = { _ in }, _ body: () throws -> T
  ) throws -> T {
    do {
      return try body()
    } catch let first as StorageFailure where first.reason == .damaged {
      close()
      return try StoreLock.held(file.path, isExclusive: true) {
        do {
          return try body()
        } catch let error as StorageFailure where error.reason == .damaged {
          let files = FileManager.default
          for suffix in ["", "-wal", "-shm"] where files.fileExists(atPath: carried.path + suffix) {
            try files.removeItem(atPath: carried.path + suffix)
          }
          let next = Database(carried, schema: schema)
          defer { next.close() }
          try carry(next)
          if next.handle != nil { try next.exec("PRAGMA journal_mode = DELETE") }
          next.close()
          if files.fileExists(atPath: carried.path + "-wal") {
            throw StorageFailure(message: "what \(file.path) held couldn't be copied")
          }
          try? files.removeItem(atPath: carried.path + "-shm")
          close()
          let isCarried = files.fileExists(atPath: carried.path)
          try files.createDirectory(at: aside, withIntermediateDirectories: true)
          try setAside()
          log.error(
            """
            \(self.file.path, privacy: .public) is damaged (\(error.message, privacy: .public)), so it was moved to \
            \(self.damaged.path, privacy: .public), and \
            \(isCarried ? "all items were carried over" : "the storage starts empty", privacy: .public)
            """)
          if !startsAgain { throw error }
          return try body()
        }
      }
    }
  }

  private var aside: URL { file.appendingPathExtension("damaging") }
  private var damaged: URL { file.appendingPathExtension("damaged") }
  private var carried: URL { file.appendingPathExtension("carried") }

  private func setAside() throws {
    let files = FileManager.default
    let kept = aside.appending(path: file.lastPathComponent).path
    if !files.fileExists(atPath: kept), files.fileExists(atPath: file.path) {
      try files.moveItem(atPath: file.path, toPath: kept)
    }
    if !files.fileExists(atPath: file.path) {
      if files.fileExists(atPath: file.path + "-wal") {
        try files.moveItem(atPath: file.path + "-wal", toPath: kept + "-wal")
      }
      try? files.removeItem(atPath: file.path + "-shm")
      if files.fileExists(atPath: carried.path) { try files.moveItem(at: carried, to: file) }
    }
    if files.fileExists(atPath: damaged.path) { try files.removeItem(at: damaged) }
    try files.moveItem(at: aside, to: damaged)
  }

  private func close() {
    sqlite3_close(handle)
    handle = nil
  }

  private func openLog() throws -> Int32? {
    _ = try open()
    let log = Darwin.open(file.path + "-wal", O_RDONLY)
    guard log >= 0 else { throw Self.logFailure() }
    return log
  }

  private static func logFailure() -> StorageFailure {
    StorageFailure(message: "syncing the storage failed: \(String(cString: strerror(errno)))")
  }

  private func open() throws -> OpaquePointer {
    if let handle { return handle }
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    if FileManager.default.fileExists(atPath: aside.path) {
      try StoreLock.held(file.path, isExclusive: true) { try setAside() }
    }
    let format = try StorageFormat.checked(file.path)
    var opened: OpaquePointer?
    let flags = SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_NOMUTEX
    var code = sqlite3_open_v2(file.path, &opened, flags, nil)
    if code == SQLITE_OK {
      sqlite3_busy_timeout(opened, 2000)
      code = sqlite3_exec(opened, "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;", nil, nil, nil)
    }
    if code == SQLITE_OK, format == 0 {
      code = sqlite3_exec(
        opened,
        """
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS \(schema) WITHOUT ROWID;
        PRAGMA user_version = \(StorageFormat.current);
        COMMIT;
        """, nil, nil, nil)
    }
    guard code == SQLITE_OK, let opened else {
      let failure = StorageFailure(opened, code)
      sqlite3_close(opened)
      throw failure
    }
    handle = opened
    return opened
  }

  private func exec(_ sql: String) throws {
    let database = try open()
    let code = sqlite3_exec(database, sql, nil, nil, nil)
    if code != SQLITE_OK { throw StorageFailure(database, code) }
  }

  private static func bind(_ value: Value, to statement: OpaquePointer, at position: Int32) -> Int32 {
    switch value {
    case .null: sqlite3_bind_null(statement, position)
    case .text(let text):
      text.withCString { sqlite3_bind_text(statement, position, $0, Int32(text.utf8.count), transient) }
    case .blob(let data) where data.isEmpty:
      sqlite3_bind_zeroblob(statement, position, 0)
    case .blob(let data):
      data.withUnsafeBytes { sqlite3_bind_blob(statement, position, $0.baseAddress, Int32($0.count), transient) }
    }
  }
}

private struct Writes {
  var isCleared = false
  var items: Dictionary<String, String?> = [:]

  var isEmpty: Bool { !isCleared && items.isEmpty }

  mutating func add(_ later: Writes) {
    if later.isCleared { self = later } else { items.merge(later.items) { $1 } }
  }
}

final class Storage: @unchecked Sendable {
  private static let lock = NSLock()
  nonisolated(unsafe) private static var stores: Dictionary<String, Storage> = [:]
  private let queue = DispatchQueue(label: "dev.nativium.storage")
  private let database: Database
  private let pendingLock = NSLock()
  private var pending = Writes()
  private var isQueued = false
  private var isRetrying = false
  private var live: Dictionary<String, String>?
  private(set) var version = 0.0

  static func of(origin: String) -> Storage {
    open(origin, in: Database.folder)
  }

  static func engine(origin: String) -> Storage {
    Backups.exclude(AppGroup.folder)
    return open("\(origin) cache", in: SharedCache.folder)
  }

  private static func open(_ scope: String, in folder: URL) -> Storage {
    lock.withLock {
      if let store = stores[scope] { return store }
      let store = Storage(scope, in: folder)
      stores[scope] = store
      return store
    }
  }

  private init(_ scope: String, in folder: URL) {
    let name = scope.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "default"
    database = Database(
      folder.appending(path: "\(name).sqlite"),
      schema: "items (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)")
  }

  func load() throws -> String {
    try queue.sync {
      drain()
      var items = try database.recovering(carry: carry, stored)
      live = items
      let unwritten = pendingLock.withLock { pending }
      if unwritten.isCleared { items = [:] }
      for (key, value) in unwritten.items { items[key] = value }
      return String(decoding: try JSONSerialization.data(withJSONObject: items), as: UTF8.self)
    }
  }

  private func stored() throws -> Dictionary<String, String> {
    var items: Dictionary<String, String> = [:]
    try database.run("SELECT key, value FROM items") { statement in
      items[Self.column(statement, 0)] = Self.column(statement, 1)
    }
    return items
  }

  private func carry(to next: Database) throws {
    var found = live
    do { found = try stored() } catch let error as StorageFailure where error.reason == .damaged {}
    guard let items = found else { return }
    try next.transaction {
      for (key, value) in items {
        try next.run("INSERT INTO items (key, value) VALUES (?, ?)", .text(key), .text(value))
      }
    }
  }

  func set(_ key: String, value: String?) {
    enqueue(Writes(items: [key: value]))
  }

  func swap(_ key: String, from: String?, to: String?) throws -> Bool {
    let isSwapped = try queue.sync {
      drain()
      if pendingLock.withLock({ pending.isCleared || pending.items[key] != nil }) {
        throw StorageFailure(message: "an earlier change to the storage isn't saved yet")
      }
      let isSwapped = try database.recovering(carry: carry) {
        var isSwapped = false
        try database.run(SharedCache.swapQuery(from: from, to: to), .text(key), Value(from), Value(to)) { _ in isSwapped = true }
        return isSwapped
      }
      if isSwapped { live?[key] = to }
      return isSwapped
    }
    if isSwapped, from != to { version += 1 }
    return isSwapped
  }

  func clear() {
    enqueue(Writes(isCleared: true))
  }

  func flush() {
    queue.sync { drain() }
  }

  private func enqueue(_ writes: Writes) {
    version += 1
    let isFirst = pendingLock.withLock {
      let isFirst = !isQueued
      isQueued = true
      pending.add(writes)
      return isFirst
    }
    if isFirst { queue.async { [self] in drain() } }
  }

  private func drain() {
    var writes = pendingLock.withLock {
      let taken = pending
      pending = Writes()
      isQueued = false
      return taken
    }
    if writes.isEmpty { return }
    do {
      try database.recovering(carry: carry) {
        try database.transaction {
          if writes.isCleared { try database.run("DELETE FROM items") }
          for (key, value) in writes.items {
            if let value {
              try database.run("INSERT OR REPLACE INTO items (key, value) VALUES (?, ?)", .text(key), .text(value))
            } else {
              try database.run("DELETE FROM items WHERE key = ?", .text(key))
            }
          }
        }
      }
      if writes.isCleared, live != nil { live = [:] }
      for (key, value) in writes.items { live?[key] = value }
    } catch let error as StorageFailure where error.reason == .newer {
      log.error("a change wasn't saved: \(error.message, privacy: .public)")
    } catch {
      pendingLock.withLock {
        writes.add(pending)
        pending = writes
      }
      log.error("saving localStorage failed, and is tried again: \(error.localizedDescription, privacy: .public)")
      retry()
    }
  }

  private func retry() {
    if isRetrying { return }
    isRetrying = true
    queue.asyncAfter(deadline: .now() + 5) { [self] in
      isRetrying = false
      drain()
    }
  }

  private static func column(_ statement: OpaquePointer, _ index: Int32) -> String {
    guard let text = sqlite3_column_text(statement, index) else { return "" }
    return String(
      decoding: UnsafeBufferPointer(start: text, count: Int(sqlite3_column_bytes(statement, index))), as: UTF8.self)
  }
}

final class DataStore: @unchecked Sendable {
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
  private let file: URL
  private let database: Database
  private var isOpened = false
  private var damage: StorageFailure?

  private init(origin: String) {
    let name = origin.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "default"
    file = Database.folder.appending(path: "\(name).sqlite")
    database = Database(file, schema: "entries (key BLOB PRIMARY KEY NOT NULL, value BLOB NOT NULL)")
  }

  private func using<T>(_ body: () throws -> T) throws -> T {
    if let damage { throw damage }
    if !isOpened {
      try database.recovering { try database.run("SELECT key FROM entries LIMIT 1") }
      isOpened = true
    }
    do {
      return try database.recovering(startsAgain: false, body)
    } catch let error as StorageFailure where error.reason == .damaged {
      damage = error
      throw error
    }
  }

  func read(
    _ range: Data, limit: Int?, isReverse: Bool, done: @escaping @Sendable (Result<Data, Error>) -> Void
  ) {
    queue.async { [self] in
      let parts = Self.split(range)
      guard parts.count >= 2, parts.count % 2 == 0 else { return done(.success(Data())) }
      let order = isReverse ? "DESC" : "ASC"
      let bound = limit.map { " LIMIT \(max(0, $0))" } ?? ""
      done(
        Result {
          try using {
            var out = Data()
            for start in stride(from: 0, to: parts.count, by: 2) {
              if start > 0 {
                Self.append(Data(), to: &out)
                Self.append(Data(), to: &out)
              }
              try database.run(
                "SELECT key, value FROM entries WHERE key >= ?1 AND key < ?2 ORDER BY key \(order)\(bound)",
                .blob(parts[start]), .blob(parts[start + 1])
              ) { statement in
                Self.append(Self.blob(statement, 0), to: &out)
                Self.append(Self.blob(statement, 1), to: &out)
              }
            }
            return out
          }
        })
    }
  }

  func write(_ ops: Data, isStrict: Bool, done: @escaping @Sendable (Error?) -> Void) {
    queue.async { [self] in
      do {
        try using { try database.transaction(isStrict: isStrict) { try apply(ops) } }
        done(nil)
      } catch {
        done(error)
      }
    }
  }

  private func apply(_ ops: Data) throws {
    var offset = ops.startIndex
    while offset < ops.endIndex {
      let op = ops[offset]
      offset += 1
      let first = Self.take(ops, &offset)
      let second = Self.take(ops, &offset)
      switch op {
      case 0:
        try database.run("INSERT OR REPLACE INTO entries (key, value) VALUES (?1, ?2)", .blob(first), .blob(second))
      case 1: try database.run("DELETE FROM entries WHERE key = ?1", .blob(first))
      default: try database.run("DELETE FROM entries WHERE key >= ?1 AND key < ?2", .blob(first), .blob(second))
      }
    }
  }

  func settled(_ done: @escaping @Sendable () -> Void) {
    queue.async(execute: done)
  }

  func estimate() -> Dictionary<String, Any> {
    var usage = 0
    for suffix in ["", "-wal"] {
      let path = file.path + suffix
      usage += (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? Int) ?? 0
    }
    let capacity = (try? file.resourceValues(forKeys: [.volumeTotalCapacityKey]).volumeTotalCapacity) ?? 0
    return ["usage": usage, "quota": Int(Double(capacity) * 0.6)]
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
