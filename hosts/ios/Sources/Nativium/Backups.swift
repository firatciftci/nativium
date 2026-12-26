import Foundation
import os

private let log = Logger(subsystem: "dev.nativium", category: "backups")

enum Backups {
  static func excludeCookies() {
    for name in ["Cookies", "HTTPStorages", "WebKit"] { exclude(.libraryDirectory.appending(path: name)) }
  }

  static func exclude(_ folder: URL) {
    var folder = folder
    guard (try? folder.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup != true else { return }
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      try folder.setResourceValues(values)
    } catch {
      log.error("keeping \(folder.lastPathComponent, privacy: .public) out of backups failed: \(error.localizedDescription, privacy: .public)")
    }
  }
}
