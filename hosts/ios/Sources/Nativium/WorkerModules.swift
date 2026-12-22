import Foundation
import OSLog
import NativiumEngine
import Synchronization

private let log = Logger(subsystem: "dev.nativium", category: "native")

public protocol NativeWorkerModule: AnyObject, Sendable {
  init()
  static var nativeName: String { get }
  static var nativeHash: String { get }
  func nativeSlots() -> Array<NativeWorkerSlot>
  func nativeTerminated()
}

public enum NativeWorkerSlot: Sendable {
  case sync(@Sendable (NativeArguments) throws -> NativeResult)
  case async(@Sendable (NativeArguments) throws -> @Sendable () async throws -> NativeResult)
  case event(@Sendable (Bool, NativeObject?) -> Void)

  @MainActor var onMain: NativeSlot {
    switch self {
    case .sync(let body):
      .sync { try body($0) }
    case .async(let body):
      .async { arguments in
        let work = try body(arguments)
        return { try await work() }
      }
    case .event(let body):
      .event { body($0, $1) }
    }
  }
}

extension NativeWorkerModule {
  public func nativeTerminated() {}

  @discardableResult
  public func nativeEmit(_ slot: Int, _ writer: NativeWriter?) -> Data? {
    guard let binding = NativeBindings.binding(of: self) else { return nil }
    return binding.sink.emit(slot, writer?.bytes, from: binding.base)
  }

  public func nativePost(_ slot: Int, _ writer: NativeWriter?) {
    guard let binding = NativeBindings.binding(of: self) else { return }
    binding.sink.post(slot, writer?.bytes, from: binding.base, latest: nil)
  }

  public func nativeChanged(_ slot: Int) {
    guard let binding = NativeBindings.binding(of: self) else { return }
    binding.sink.post(slot, nil, from: binding.base, latest: "")
  }

  public func nativeAnswer<T>(_ data: Data?, _ read: (inout NativeReader) throws -> T) -> T? {
    guard let data else { return nil }
    return data.withUnsafeBytes { bytes in
      var reader = NativeReader(bytes)
      do {
        return try read(&reader)
      } catch {
        log.error("an event's answer didn't decode: \(String(describing: error), privacy: .public)")
        return nil
      }
    }
  }

  public func nativeWriter() -> NativeWriter {
    NativeWriter()
  }

  public func nativeFailed(_ error: Error) {
    log.error("\(Self.nativeName, privacy: .public) failed to encode an event: \(String(describing: error), privacy: .public)")
  }
}

protocol NativeSink: AnyObject, Sendable {
  func emit(_ slot: Int, _ bytes: Array<UInt8>?, from base: Int) -> Data?
  func post(_ slot: Int, _ bytes: Array<UInt8>?, from base: Int, latest: String?)
}

enum NativeBindings {
  nonisolated(unsafe) static var workerTypes: Array<any NativeWorkerModule.Type> = [FileSystemHost.self]
  private static let table = Mutex<Dictionary<ObjectIdentifier, (sink: any NativeSink, base: Int)>>([:])

  static func bind(_ module: some NativeWorkerModule, to sink: any NativeSink, base: Int) {
    table.withLock { $0[ObjectIdentifier(module)] = (sink, base) }
  }

  static func unbind(_ module: any NativeWorkerModule) {
    _ = table.withLock { $0.removeValue(forKey: ObjectIdentifier(module)) }
  }

  static func binding(of module: some NativeWorkerModule) -> (sink: any NativeSink, base: Int)? {
    table.withLock { $0[ObjectIdentifier(module)] }
  }
}

final class PageSink: NativeSink, @unchecked Sendable {
  nonisolated(unsafe) private weak var modules: NativeModules?
  private let generation: Int

  @MainActor init(_ modules: NativeModules) {
    self.modules = modules
    generation = modules.callbacks.generation
  }

  func emit(_ slot: Int, _ bytes: Array<UInt8>?, from base: Int) -> Data? {
    guard Thread.isMainThread else {
      onMain { _ = $0.emit(slot, bytes, from: base) }
      return nil
    }
    return MainActor.assumeIsolated { modules?.emit(slot, bytes, from: base) }
  }

  func post(_ slot: Int, _ bytes: Array<UInt8>?, from base: Int, latest: String?) {
    let post: @MainActor @Sendable (NativeModules) -> Void = { modules in
      guard let latest else { return modules.post(slot, bytes, from: base) }
      modules.latest(latest) { modules.post(slot, bytes, from: base) }
    }
    guard Thread.isMainThread else { return onMain(post) }
    MainActor.assumeIsolated {
      if let modules { post(modules) }
    }
  }

  private func onMain(_ body: @escaping @MainActor @Sendable (NativeModules) -> Void) {
    DispatchQueue.main.async { [self] in
      MainActor.assumeIsolated {
        guard let modules, modules.callbacks.generation == generation else { return }
        body(modules)
      }
    }
  }
}

final class WorkerModules: NativeSink, @unchecked Sendable {
  private let link: SNWorkerLink
  private let encoder = ResultEncoder()
  private var instances: Array<any NativeWorkerModule> = []
  private var slots: Array<NativeWorkerSlot> = []
  private var bases: Dictionary<String, Int> = [:]
  private let tasks = Mutex<Dictionary<Double, Task<Void, Never>>>([:])
  private let held = Mutex<Array<any NativeWorkerModule>>([])

  init(link: SNWorkerLink) {
    self.link = link
  }

  func bind(_ name: String, hash: String) -> Double {
    guard let type = NativeBindings.workerTypes.first(where: { $0.nativeName == name }) else { return -1 }
    guard type.nativeHash == hash else { return -2 }
    if let base = bases[name] { return Double(base) }
    let instance = type.init()
    let base = slots.count
    slots.append(contentsOf: instance.nativeSlots())
    instances.append(instance)
    held.withLock { $0.append(instance) }
    bases[name] = base
    NativeBindings.bind(instance, to: self, base: base)
    return Double(base)
  }

  func call(_ slot: Int, _ arguments: NativeArguments) -> SNValue {
    guard slot < slots.count else { return encoder.failure(DOMError.notFound("no native slot \(slot)")) }
    do {
      switch slots[slot] {
      case .sync(let body):
        return encoder.value(try body(arguments))
      case .async(let body):
        let call = try arguments.number(0)
        let work = try body(arguments)
        tasks.withLock {
          $0[call] = Task.detached { [weak self] in
            let outcome: Result<NativeResult, Error>
            do {
              outcome = .success(try await work())
            } catch {
              outcome = .failure(error)
            }
            guard let self, self.tasks.withLock({ $0.removeValue(forKey: call) }) != nil else { return }
            withNativeValue(outcome) { self.link.settle(call, value: $0) }
          }
        }
        return encoder.value(.void)
      case .event:
        return encoder.failure(DOMError.notSupported("slot \(slot) is an event"))
      }
    } catch {
      return encoder.failure(error)
    }
  }

  func observe(_ slot: Int, active: Bool) {
    guard slot < slots.count, case .event(let body) = slots[slot] else { return }
    body(active, nil)
  }

  func control(_ target: Double, op: Int32) {
    guard op == 0 else { return }
    tasks.withLock { $0.removeValue(forKey: target) }?.cancel()
  }

  func emit(_ slot: Int, _ bytes: Array<UInt8>?, from base: Int) -> Data? {
    guard let bytes else { return link.emit(UInt32(base + slot), bytes: nil, length: 0) }
    return bytes.withUnsafeBytes { link.emit(UInt32(base + slot), bytes: $0.baseAddress, length: $0.count) }
  }

  func post(_ slot: Int, _ bytes: Array<UInt8>?, from base: Int, latest: String?) {
    _ = emit(slot, bytes, from: base)
  }

  func close() {
    let running = tasks.withLock { tasks in
      defer { tasks = [:] }
      return Array(tasks.values)
    }
    for task in running { task.cancel() }
    for instance in instances { NativeBindings.unbind(instance) }
    instances = []
    held.withLock { $0 = [] }
  }

  func release() {
    for module in held.withLock({ $0 }) { module.nativeTerminated() }
  }
}

private func withNativeValue(_ outcome: Result<NativeResult, Error>, _ body: (SNValue) -> Void) {
  func bytes(_ tag: SNValueTag, _ data: Array<UInt8>) {
    data.withUnsafeBytes {
      body(SNValue(tag: tag, number: 0, pointer: $0.baseAddress, length: $0.count, message: nil, messageLength: 0))
    }
  }
  switch outcome {
  case .success(.void):
    body(SNValue(tag: .void, number: 0, pointer: nil, length: 0, message: nil, messageLength: 0))
  case .success(.number(let number)):
    body(SNValue(tag: .number, number: number, pointer: nil, length: 0, message: nil, messageLength: 0))
  case .success(.bool(let flag)):
    body(SNValue(tag: .bool, number: flag ? 1 : 0, pointer: nil, length: 0, message: nil, messageLength: 0))
  case .success(.string(let text)):
    bytes(.string, Array(text.utf8))
  case .success(.bytes(let data)):
    bytes(.bytes, data)
  case .failure(let error):
    let error = DOMError(error)
    Array(error.name.utf8).withUnsafeBytes { name in
      Array(error.message.utf8).withUnsafeBytes { message in
        body(
          SNValue(
            tag: .error, number: 0, pointer: name.baseAddress, length: name.count, message: message.baseAddress,
            messageLength: message.count))
      }
    }
  }
}

private func workerModules(_ context: UnsafeMutableRawPointer) -> WorkerModules {
  Unmanaged<WorkerModules>.fromOpaque(context).takeUnretainedValue()
}

let workerNatives = SNWorkerNatives(
  open: { link in Unmanaged.passRetained(WorkerModules(link: link)).toOpaque() },
  close: { context in Unmanaged<WorkerModules>.fromOpaque(context).takeRetainedValue().close() },
  release: { context in workerModules(context).release() },
  bind: { context, name, hash in workerModules(context).bind(String(cString: name), hash: String(cString: hash)) },
  call: { context, slot, args, count, scratch, scratchLength in
    workerModules(context).call(
      Int(slot),
      NativeArguments(
        values: UnsafeBufferPointer(start: args, count: count),
        scratch: UnsafeRawBufferPointer(start: scratch, count: scratchLength), modules: nil))
  },
  observe: { context, slot, active, _ in workerModules(context).observe(Int(slot), active: active) },
  control: { context, target, op in
    workerModules(context).control(target, op: op)
    return 0
  })

public func registerNativeWorkerModules(_ modules: any NativeWorkerModule.Type...) {
  NativeBindings.workerTypes.append(contentsOf: modules)
}
