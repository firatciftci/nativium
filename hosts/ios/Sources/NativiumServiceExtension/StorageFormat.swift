import Foundation
import SQLite3

public struct StorageFailure: LocalizedError {
  public enum Reason: Sendable { case full, newer, other }

  public var message: String
  public var reason: Reason

  public var errorDescription: String? { message }

  public init(message: String, reason: Reason = .other) {
    self.message = message
    self.reason = reason
  }

  public init(_ database: OpaquePointer?, _ code: Int32) {
    self.init(message: String(cString: sqlite3_errmsg(database)), reason: code == SQLITE_FULL ? .full : .other)
  }
}

public enum StorageFormat {
  public static let current = 1

  public static func check(_ format: Int) throws {
    if format <= current { return }
    throw StorageFailure(
      message:
        "The stored data was saved by a newer version of this app (storage format \(format); this version reads \(current))",
      reason: .newer)
  }

  public static func checked(_ path: String) throws -> Int {
    let files = FileManager.default
    guard files.fileExists(atPath: path) else { return 0 }
    let format: Int
    do {
      format = try read(path, SQLITE_OPEN_READONLY)
    } catch where !files.fileExists(atPath: path + "-wal") {
      format = try read(path, SQLITE_OPEN_READWRITE)
    }
    try check(format)
    return format
  }

  private static func read(_ path: String, _ flags: Int32) throws -> Int {
    var database: OpaquePointer?
    defer { sqlite3_close(database) }
    var code = sqlite3_open_v2(path, &database, flags | SQLITE_OPEN_NOMUTEX, nil)
    guard code == SQLITE_OK else { throw StorageFailure(database, code) }
    sqlite3_busy_timeout(database, 2000)
    var statement: OpaquePointer?
    defer { sqlite3_finalize(statement) }
    code = sqlite3_prepare_v2(database, "PRAGMA user_version", -1, &statement, nil)
    if code == SQLITE_OK { code = sqlite3_step(statement) }
    guard code == SQLITE_ROW else { throw StorageFailure(database, code) }
    return Int(sqlite3_column_int(statement, 0))
  }
}
