import BackgroundTasks
import NativiumServiceExtension
import UIKit

@MainActor
enum BackgroundSync {
  static var pages = 0
  private static var isRegistered = false
  private static let grace: TimeInterval = 25

  static func register() {
    let permitted = Bundle.main.object(forInfoDictionaryKey: "BGTaskSchedulerPermittedIdentifiers") as? [String] ?? []
    guard permitted.contains(SyncWakes.identifier) else { return }
    isRegistered = BGTaskScheduler.shared.register(forTaskWithIdentifier: SyncWakes.identifier, using: .main) { task in
      MainActor.assumeIsolated { wake(task) }
    }
  }

  static func schedule() {
    guard isRegistered else { return }
    guard let soonest = SyncWakes.soonest() else {
      return BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: SyncWakes.identifier)
    }
    let request = BGAppRefreshTaskRequest(identifier: SyncWakes.identifier)
    request.earliestBeginDate = soonest
    try? BGTaskScheduler.shared.submit(request)
  }

  private static func wake(_ task: BGTask) {
    let wake = Wake(task)
    guard pages == 0 else {
      task.expirationHandler = { Task { @MainActor in wake.finish() } }
      DispatchQueue.main.asyncAfter(deadline: .now() + grace) { wake.finish() }
      return
    }
    let wakes = SyncWakes()
    task.expirationHandler = { wakes.stop() }
    wakes.run { Task { @MainActor in wake.finish() } }
  }
}

@MainActor
private final class Wake: Sendable {
  nonisolated(unsafe) private let task: BGTask
  private var isDone = false

  init(_ task: BGTask) {
    self.task = task
  }

  func finish() {
    guard !isDone else { return }
    isDone = true
    BackgroundSync.schedule()
    task.setTaskCompleted(success: true)
  }
}
