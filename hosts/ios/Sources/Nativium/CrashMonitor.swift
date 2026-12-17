import Darwin
import Foundation
import NativiumEngine
import UIKit

private let crashSignals: [Int32] = [SIGABRT, SIGBUS, SIGFPE, SIGILL, SIGSEGV, SIGTRAP]
nonisolated(unsafe) private var markerDescriptor: Int32 = -1
nonisolated(unsafe) private let savedActions = UnsafeMutablePointer<sigaction>.allocate(capacity: Int(NSIG))

private func crashed(_ signal: Int32) {
  if markerDescriptor >= 0 {
    var byte: UInt8 = 1
    _ = write(markerDescriptor, &byte, 1)
  }
  sigaction(signal, savedActions + Int(signal), nil)
  raise(signal)
}

@MainActor enum CrashMonitor {
  private struct Session: Codable {
    var url = ""
    var data = "{}"
    var visible = false
    var build = ""
    var system = ""
    var boot = 0
    var pressure = false
  }

  private static var session = Session()
  private static var pending: [CrashRecord] = []
  private static var isStarted = false

  private static var directory: URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appending(path: "dev.nativium.crashes")
  }

  private static var sessionFile: URL { directory.appending(path: "session.json") }
  private static var markerFile: URL { directory.appending(path: "crashed") }
  private static var hangFile: URL { directory.appending(path: "hang.json") }
  private static var oomFile: URL { directory.appending(path: "oom") }

  static func begin() {
    guard !isStarted else { return }
    isStarted = true
    try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let previous = (try? Data(contentsOf: sessionFile)).flatMap { try? JSONDecoder().decode(Session.self, from: $0) }
    let marker = try? FileManager.default.attributesOfItem(atPath: markerFile.path)
    let isCrashed = (marker?[.size] as? Int ?? 0) > 0
    let updated =
      (try? FileManager.default.attributesOfItem(atPath: sessionFile.path))?[.modificationDate] as? Date
    let hang = try? String(contentsOf: hangFile, encoding: .utf8)
    let isOutOfMemory = FileManager.default.fileExists(atPath: oomFile.path)
    try? FileManager.default.removeItem(at: hangFile)
    try? FileManager.default.removeItem(at: oomFile)
    session = Session(
      visible: UIApplication.shared.applicationState != .background, build: build(), system: system(),
      boot: bootTime())
    if let previous {
      session.url = previous.url
      let isKilledInFront =
        previous.visible && previous.build == session.build && previous.system == session.system
        && previous.boot == session.boot
      if isCrashed || isKilledInFront || isOutOfMemory {
        let time = (isCrashed ? marker?[.modificationDate] as? Date : updated) ?? Date()
        let reason: CrashReason
        if isOutOfMemory || (!isCrashed && hang == nil && previous.pressure) {
          reason = .oom
        } else if !isCrashed && hang != nil {
          reason = .unresponsive
        } else {
          reason = .empty
        }
        pending.append(
          CrashRecord(
            reason: reason, visible: previous.visible, url: previous.url, data: previous.data,
            time: time.timeIntervalSince1970 * 1000, trace: reason == .unresponsive ? hang ?? "" : ""))
      }
    }
    save()
    SNWatchHealth(directory.path)
    markerDescriptor = open(markerFile.path, O_WRONLY | O_CREAT | O_TRUNC, 0o600)
    for signal in crashSignals {
      var action = sigaction()
      action.__sigaction_u.__sa_handler = crashed
      sigemptyset(&action.sa_mask)
      sigaction(signal, &action, savedActions + Int(signal))
    }
    let center = NotificationCenter.default
    center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { visible(false) }
    }
    center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { visible(true) }
    }
    center.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated { underPressure() }
    }
  }

  static func remember(url: String, data: String) {
    guard session.url != url || session.data != data else { return }
    session.url = url
    session.data = data
    save()
  }

  static func takeCrashes() -> [CrashRecord] {
    defer { pending = [] }
    return pending
  }

  private static func visible(_ isVisible: Bool) {
    session.visible = isVisible
    session.pressure = false
    save()
  }

  private static func underPressure() {
    guard !session.pressure else { return }
    session.pressure = true
    save()
  }

  private static func save() {
    guard let data = try? JSONEncoder().encode(session) else { return }
    try? data.write(to: sessionFile, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  private static func build() -> String {
    let executable = Bundle.main.executableURL.flatMap {
      try? FileManager.default.attributesOfItem(atPath: $0.path)[.modificationDate] as? Date
    }
    let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
    return "\(version) \(executable?.timeIntervalSince1970 ?? 0)"
  }

  private static func system() -> String {
    ProcessInfo.processInfo.operatingSystemVersionString
  }

  private static func bootTime() -> Int {
    var time = timeval()
    var size = MemoryLayout<timeval>.size
    var name: [Int32] = [CTL_KERN, KERN_BOOTTIME]
    guard sysctl(&name, 2, &time, &size, nil, 0) == 0 else { return 0 }
    return time.tv_sec
  }
}

final class CrashReportsHost: SnCrashReportsSpec {
  func remember(url: String, data: String) throws {
    CrashMonitor.remember(url: url, data: data)
  }

  @concurrent func takeCrashes() async throws -> [CrashRecord] {
    await CrashMonitor.takeCrashes()
  }
}
