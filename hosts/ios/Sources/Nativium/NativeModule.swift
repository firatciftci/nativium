import Foundation
import OSLog
import NativiumEngine
import UIKit

private let log = Logger(subsystem: "dev.nativium", category: "native")

@MainActor
public protocol NativeModule: AnyObject, Sendable {
  init()
  static var nativeName: String { get }
  static var nativeHash: String { get }
  func nativeSlots() -> Array<NativeSlot>
}

public enum NativeSlot {
  case sync(@MainActor (NativeArguments) throws -> NativeResult)
  case async(@MainActor (NativeArguments) throws -> @MainActor () async throws -> NativeResult)
  case stream(@MainActor (NativeArguments) throws -> NativeStream)
  case event(@MainActor (Bool, NativeObject?) -> Void)
}

public protocol NativeClass {
  static var nativeModuleName: String { get }
}

@MainActor
public protocol NativeViewInstance: AnyObject {
  func close() throws
}

@MainActor
public protocol NativeFrameObserver: AnyObject {
  func nativeFrame()
}

@MainActor
public protocol NativePresentingView: UIView {}

@MainActor
open class NativeObject: Equatable {
  var nativeHandle = 0.0
  var nativeBase = 0
  weak var nativeOwner: NativeModules?
  private var presenting: UIView?

  public init() {}

  var nativeView: NativiumView? { nativeOwner?.host }

  nonisolated public static func == (left: NativeObject, right: NativeObject) -> Bool {
    left === right
  }

  open var nativeSize: Int { 0 }

  @discardableResult
  public func nativeEmit(_ slot: Int, _ writer: NativeWriter?) -> Data? {
    nativeOwner?.emit(slot, writer?.bytes, from: nativeBase, object: nativeHandle)
  }

  public func nativePost(_ slot: Int, _ writer: NativeWriter?) {
    nativeOwner?.post(slot, writer?.bytes, from: nativeBase, object: nativeHandle)
  }

  public func nativeChanged(_ slot: Int) {
    nativeLatest { nativePost(slot, nil) }
  }

  public func nativeLatest(_ key: String = "", _ emit: () -> Void) {
    nativeOwner?.latest(key, emit)
  }

  public func nativeWriter() -> NativeWriter {
    NativeWriter(owner: nativeOwner)
  }

  public func nativeAnswer<T>(_ data: Data?, _ read: (inout NativeReader) throws -> T) -> T? {
    nativeOwner?.answer(data, read)
  }

  public func nativeEmbed(_ view: UIView?, node: Int) {
    guard let node = UInt32(exactly: node) else { return }
    guard view is NativePresentingView || (view == nil && presenting != nil) else {
      nativeOwner?.embed(view, node: node)
      return
    }
    if let presenting { nativeOwner?.observe(presenting, isObserved: false) }
    presenting = view
    if let view { nativeOwner?.observe(view, isObserved: true) }
  }

  public func nativeMeasure(_ view: UIView) -> (width: Double, height: Double) {
    let size = view.intrinsicContentSize
    return (max(0, size.width), max(0, size.height))
  }

  public func nativePresenter() -> UIViewController? {
    nativeView?.presenter()
  }

  public func nativeController() -> UIViewController? {
    nativeView?.hostController
  }

  public func nativeAnchor(_ node: NativeNode) -> (frame: CGRect, view: UIView)? {
    guard let view = nativeView?.nodeView(node.id), view.window != nil else { return nil }
    return (view.convert(view.bounds, to: nil), view)
  }

  public func nativeHit(at point: CGPoint, in view: UIView) -> Array<NativeNode> {
    guard let owner = nativeView else { return [] }
    let surface = (view as? NativeSurface)?.surface ?? noNode
    var id = owner.hit(at: surface == noNode ? view.convert(point, to: owner) : point, surface: surface)
    var path: Array<NativeNode> = []
    while id != noNode {
      path.append(NativeNode(id: id))
      id = owner.parentNode(of: id)
    }
    return path
  }

  public func nativeImage(_ node: NativeNode, size: CGSize) -> UIImage? {
    nativeView?.svgImage(node.id, size: size)
  }

  public func nativeFailed(_ error: Error) {
    log.error("\(String(describing: Self.self), privacy: .public) failed to encode an event: \(String(describing: error), privacy: .public)")
  }
}

public struct NativeNode: Sendable, Hashable {
  public let id: UInt32
}

public struct BlobRef: Sendable, Equatable {
  public var type: String
  public var data: Data
  public var name: String?
  public var lastModified: Date?

  public init(type: String = "", data: Data, name: String? = nil, lastModified: Date? = nil) {
    self.type = type
    self.data = data
    self.name = name
    self.lastModified = lastModified
  }
}

enum NativeStreamEvent {
  case chunk(NativeResult)
  case done
  case failed(Error)
}

public struct NativeStream {
  let run: @MainActor (AsyncStream<Void>, @escaping @MainActor (NativeStreamEvent) -> Void) async -> Void

  @MainActor
  public init<T: Sendable>(
    _ source: AsyncThrowingStream<T, Error>, latest: Bool, encode: @escaping @MainActor (T) throws -> NativeResult
  ) {
    run = { pulls, send in
      var iterator = (latest ? conflated(source) : source).makeAsyncIterator()
      for await _ in pulls {
        do {
          guard let item = try await iterator.next(isolation: #isolation) else {
            if !Task.isCancelled { send(.done) }
            return
          }
          send(.chunk(try encode(item)))
        } catch {
          if !Task.isCancelled { send(.failed(error)) }
          return
        }
      }
      _ = try? await iterator.next(isolation: #isolation)
    }
  }
}

@MainActor
private func conflated<T: Sendable>(_ source: AsyncThrowingStream<T, Error>) -> AsyncThrowingStream<T, Error> {
  let (output, input) = AsyncThrowingStream<T, Error>.makeStream(bufferingPolicy: .bufferingNewest(1))
  let task = Task { @MainActor in
    do {
      for try await item in source { input.yield(item) }
      input.finish()
    } catch {
      input.finish(throwing: error)
    }
  }
  input.onTermination = { _ in task.cancel() }
  return output
}

final class NativeCallbacks: @unchecked Sendable {
  @MainActor weak var engine: SNEngine?
  @MainActor var generation = 0

  @MainActor func release(_ id: Double, generation: Int) {
    guard generation == self.generation else { return }
    engine?.releaseNative(id)
  }
}

public final class JSFunction<Argument: Sendable, Result: Sendable>: Sendable {
  private let id: Double
  private let generation: Int
  private let callbacks: NativeCallbacks
  private let encode: @Sendable (inout NativeWriter, Argument) throws -> Void
  private let decode: @Sendable (inout NativeReader) throws -> Result

  @MainActor
  init(
    id: Double, callbacks: NativeCallbacks, encode: @escaping @Sendable (inout NativeWriter, Argument) throws -> Void,
    decode: @escaping @Sendable (inout NativeReader) throws -> Result
  ) {
    self.id = id
    self.generation = callbacks.generation
    self.callbacks = callbacks
    self.encode = encode
    self.decode = decode
  }

  @MainActor
  public func callSync(_ argument: Argument) throws -> Result {
    guard let engine = callbacks.engine, callbacks.generation == generation else {
      throw DOMError.invalidState("the app reloaded, so this callback is gone")
    }
    var writer = NativeWriter()
    try encode(&writer, argument)
    let data =
      writer.bytes.isEmpty
      ? engine.invokeNative(id, bytes: nil, length: 0)
      : writer.bytes.withUnsafeBytes { engine.invokeNative(id, bytes: $0.baseAddress, length: $0.count) }
    guard let data else { throw DOMError.invalidState("the callback didn't run") }
    return try data.withUnsafeBytes { raw in
      var reader = NativeReader(raw)
      if try reader.u8() != 0 { throw DOMError.named(try reader.string(), try reader.string()) }
      return try decode(&reader)
    }
  }

  public func callAsFunction(_ argument: Argument) async throws -> Result {
    try await MainActor.run { try self.callSync(argument) }
  }

  deinit {
    let id = id
    let generation = generation
    let callbacks = callbacks
    Task { @MainActor in callbacks.release(id, generation: generation) }
  }
}

extension JSFunction where Argument == Void {
  @MainActor
  public func callSync() throws -> Result {
    try callSync(())
  }

  public func callAsFunction() async throws -> Result {
    try await callAsFunction(())
  }
}

public enum NativeResult: Sendable {
  case void
  case number(Double)
  case bool(Bool)
  case string(String)
  case bytes(Array<UInt8>)
}

public struct NativeViewClosed: Error {
  let name: String

  public init(name: String) {
    self.name = name
  }
}

public enum DOMError: Error, Sendable {
  case notAllowed(String)
  case notFound(String)
  case notSupported(String)
  case invalidState(String)
  case abort(String)
  case network(String)
  case timeout(String)
  case data(String)
  case security(String)
  case operation(String)
  case quotaExceeded(String)
  case unknown(String)

  public static func named(_ name: String, _ message: String) -> DOMError {
    switch name {
    case "NotAllowedError": .notAllowed(message)
    case "NotFoundError": .notFound(message)
    case "NotSupportedError": .notSupported(message)
    case "InvalidStateError": .invalidState(message)
    case "AbortError": .abort(message)
    case "NetworkError": .network(message)
    case "TimeoutError": .timeout(message)
    case "DataError": .data(message)
    case "SecurityError": .security(message)
    case "QuotaExceededError": .quotaExceeded(message)
    case "UnknownError": .unknown(message)
    default: .operation(message)
    }
  }

  init(_ error: Error) {
    switch error {
    case let error as DOMError: self = error
    case is CancellationError: self = .abort("the operation was canceled")
    case let error as NativeViewClosed: self = .invalidState("the \(error.name) view isn't mounted")
    default: self = .operation(error.localizedDescription)
    }
  }

  var name: String {
    switch self {
    case .notAllowed: "NotAllowedError"
    case .notFound: "NotFoundError"
    case .notSupported: "NotSupportedError"
    case .invalidState: "InvalidStateError"
    case .abort: "AbortError"
    case .network: "NetworkError"
    case .timeout: "TimeoutError"
    case .data: "DataError"
    case .security: "SecurityError"
    case .operation: "OperationError"
    case .quotaExceeded: "QuotaExceededError"
    case .unknown: "UnknownError"
    }
  }

  var message: String {
    switch self {
    case .notAllowed(let message), .notFound(let message), .notSupported(let message), .invalidState(let message),
      .abort(let message), .network(let message), .timeout(let message), .data(let message), .security(let message),
      .operation(let message), .quotaExceeded(let message), .unknown(let message):
      message
    }
  }
}

public protocol NativeEnum: RawRepresentable<String>, CaseIterable, Equatable, Sendable
where AllCases: RandomAccessCollection {}

extension NativeEnum {
  public var nativeIndex: Int {
    let cases = Self.allCases
    return cases.firstIndex(of: self).map { cases.distance(from: cases.startIndex, to: $0) } ?? 0
  }

  public init(nativeIndex: Int) throws {
    let cases = Self.allCases
    guard nativeIndex >= 0, nativeIndex < cases.count else {
      throw DOMError.data("\(Self.self) has no case \(nativeIndex)")
    }
    self = cases[cases.index(cases.startIndex, offsetBy: nativeIndex)]
  }
}

public protocol NativeRecord: Sendable {
  init(reading r: inout NativeReader) throws
  func write(to w: inout NativeWriter) throws
}

public enum JSONValue: Sendable, Equatable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array(Array<JSONValue>)
  case object(Dictionary<String, JSONValue>)
}

public struct NativeArguments {
  let values: UnsafeBufferPointer<SNValue>
  let scratch: UnsafeRawBufferPointer
  let modules: NativeModules?

  public var reader: NativeReader { NativeReader(scratch, modules: modules) }

  private func value(_ index: Int) throws -> SNValue {
    guard index < values.count else { throw DOMError.data("argument \(index) is missing") }
    return values[index]
  }

  public func number(_ index: Int) throws -> Double {
    let value = try value(index)
    guard value.tag == .number else { throw DOMError.data("argument \(index) is not a number") }
    return value.number
  }

  public func int(_ index: Int) throws -> Int {
    let number = try number(index)
    guard let int = Int32(exactly: number) else {
      throw DOMError.data("argument \(index) is \(number), not a 32-bit integer")
    }
    return Int(int)
  }

  public func bool(_ index: Int) throws -> Bool {
    let value = try value(index)
    guard value.tag == .bool else { throw DOMError.data("argument \(index) is not a boolean") }
    return value.number != 0
  }

  public func string(_ index: Int) throws -> String {
    let value = try value(index)
    guard value.tag == .string else { throw DOMError.data("argument \(index) is not a string") }
    return String(decoding: UnsafeRawBufferPointer(start: value.pointer, count: value.length), as: UTF8.self)
  }

  public func buffer(_ index: Int) throws -> Data {
    let value = try value(index)
    guard value.tag == .bytes else { throw DOMError.data("argument \(index) is not a buffer") }
    guard let pointer = value.pointer else { return Data() }
    return Data(bytes: pointer, count: value.length)
  }

  public func withSpan<R>(_ index: Int, _ body: (RawSpan) throws -> R) throws -> R {
    let value = try value(index)
    guard value.tag == .bytes else { throw DOMError.data("argument \(index) is not a buffer") }
    return try body(UnsafeRawBufferPointer(start: value.pointer, count: value.length).bytes)
  }

  public func enumeration<T: NativeEnum>(_ index: Int, _ type: T.Type) throws -> T {
    try T(nativeIndex: try int(index))
  }

  @MainActor
  public func callback<A: Sendable, R: Sendable>(
    _ index: Int, encode: @escaping @Sendable (inout NativeWriter, A) throws -> Void,
    decode: @escaping @Sendable (inout NativeReader) throws -> R
  ) throws -> JSFunction<A, R> {
    guard let modules else { throw DOMError.notSupported("a function can't cross into a worker") }
    return JSFunction(id: try number(index), callbacks: modules.callbacks, encode: encode, decode: decode)
  }

  @MainActor
  public func object<T: NativeObject>(_ index: Int, _ type: T.Type) throws -> T {
    guard let found = try optionalObject(index, type) else { throw DOMError.data("argument \(index) is null") }
    return found
  }

  @MainActor
  public func optionalObject<T: NativeObject>(_ index: Int, _ type: T.Type) throws -> T? {
    guard let modules else { throw DOMError.notSupported("a native object can't cross into a worker") }
    return try modules.object(try number(index), type)
  }

  public func unsupported(_ index: Int) throws -> Never {
    throw DOMError.notSupported("argument \(index) has a type this release can't pass")
  }
}

public struct NativeReader {
  private let bytes: UnsafeRawBufferPointer
  private let modules: NativeModules?
  private var offset = 0

  init(_ bytes: UnsafeRawBufferPointer, modules: NativeModules? = nil) {
    self.bytes = bytes
    self.modules = modules
  }

  public mutating func object<T: NativeObject>(_ type: T.Type) throws -> T {
    let handle = try f64()
    guard Thread.isMainThread, let modules else {
      throw DOMError.invalidState("a native object can only cross on the main thread during a module call")
    }
    guard let found = try MainActor.assumeIsolated({ try modules.object(handle, type) }) else {
      throw DOMError.data("a native object is null")
    }
    return found
  }

  public mutating func surface() throws -> NativeSurface {
    let id = try f64()
    guard Thread.isMainThread, let modules else {
      throw DOMError.invalidState("an element can only cross on the main thread during a module call")
    }
    guard let node = UInt32(exactly: id), let surface = MainActor.assumeIsolated({ modules.host?.surface(for: node) }) else {
      throw DOMError.data("the element isn't in this document")
    }
    return surface
  }

  public mutating func node() throws -> NativeNode {
    guard let id = UInt32(exactly: try f64()) else { throw DOMError.data("the element isn't in this document") }
    return NativeNode(id: id)
  }

  private mutating func take(_ size: Int) throws -> Int {
    let at = offset
    guard at + size <= bytes.count else { throw DOMError.data("the arguments ended early") }
    offset = at + size
    return at
  }

  public mutating func u8() throws -> UInt8 {
    bytes[try take(1)]
  }

  public mutating func bool() throws -> Bool {
    try u8() != 0
  }

  mutating func u32() throws -> UInt32 {
    UInt32(littleEndian: bytes.loadUnaligned(fromByteOffset: try take(4), as: UInt32.self))
  }

  public mutating func int() throws -> Int {
    Int(Int32(littleEndian: bytes.loadUnaligned(fromByteOffset: try take(4), as: Int32.self)))
  }

  public mutating func i64() throws -> Int64 {
    Int64(littleEndian: bytes.loadUnaligned(fromByteOffset: try take(8), as: Int64.self))
  }

  public mutating func f64() throws -> Double {
    Double(bitPattern: UInt64(littleEndian: bytes.loadUnaligned(fromByteOffset: try take(8), as: UInt64.self)))
  }

  public mutating func string() throws -> String {
    let count = Int(try u32())
    let at = try take(count * 2)
    var units = Array<UInt16>(repeating: 0, count: count)
    for index in 0..<count {
      units[index] = UInt16(littleEndian: bytes.loadUnaligned(fromByteOffset: at + index * 2, as: UInt16.self))
    }
    return String(decoding: units, as: UTF16.self)
  }

  public mutating func buffer() throws -> Data {
    let count = Int(try u32())
    let at = try take(count)
    return Data(bytes[at..<at + count])
  }

  public mutating func blob() throws -> BlobRef {
    BlobRef(type: try string(), data: try buffer())
  }

  public mutating func file() throws -> BlobRef {
    var blob = try blob()
    blob.name = try string()
    blob.lastModified = try date()
    return blob
  }

  public mutating func date() throws -> Date {
    Date(timeIntervalSince1970: try f64() / 1000)
  }

  public mutating func url() throws -> URL {
    let text = try string()
    guard let url = URL(string: text) else { throw DOMError.data("\(text) is not a URL") }
    return url
  }

  public mutating func enumeration<T: NativeEnum>(_ type: T.Type) throws -> T {
    try T(nativeIndex: Int(try u8()))
  }

  public mutating func array<T>(_ item: (inout NativeReader) throws -> T) throws -> Array<T> {
    let count = Int(try u32())
    var out: Array<T> = []
    out.reserveCapacity(count)
    for _ in 0..<count { out.append(try item(&self)) }
    return out
  }

  public mutating func map<T>(_ item: (inout NativeReader) throws -> T) throws -> Dictionary<String, T> {
    let count = Int(try u32())
    var out: Dictionary<String, T> = [:]
    for _ in 0..<count {
      let key = try string()
      out[key] = try item(&self)
    }
    return out
  }

  public mutating func optional<T>(_ item: (inout NativeReader) throws -> T) throws -> T? {
    try u8() == 0 ? nil : try item(&self)
  }

  public mutating func json() throws -> JSONValue {
    switch try u8() {
    case 0: return .null
    case 1: return .bool(false)
    case 2: return .bool(true)
    case 3: return .number(try f64())
    case 4: return .string(try string())
    case 5: return .array(try array { try $0.json() })
    case 6: return .object(try map { try $0.json() })
    default: throw DOMError.data("unknown JSON tag")
    }
  }

  public mutating func unsupported() throws -> Never {
    throw DOMError.notSupported("this release can't pass that type")
  }
}

public struct NativeWriter {
  public private(set) var bytes: Array<UInt8> = []
  private let owner: NativeModules?

  public init() {
    owner = nil
  }

  init(owner: NativeModules?) {
    self.owner = owner
  }

  public mutating func object(_ value: NativeObject) throws {
    guard Thread.isMainThread, let owner else {
      throw DOMError.invalidState("a native object can only cross on the main thread during a module call")
    }
    f64(try MainActor.assumeIsolated { try owner.send(value) })
  }

  public mutating func u8(_ value: UInt8) {
    bytes.append(value)
  }

  public mutating func bool(_ value: Bool) {
    bytes.append(value ? 1 : 0)
  }

  mutating func u32(_ value: UInt32) {
    withUnsafeBytes(of: value.littleEndian) { bytes.append(contentsOf: $0) }
  }

  public mutating func int(_ value: Int) throws {
    guard let narrow = Int32(exactly: value) else { throw DOMError.data("\(value) doesn't fit in an Int") }
    withUnsafeBytes(of: narrow.littleEndian) { bytes.append(contentsOf: $0) }
  }

  public mutating func i64(_ value: Int64) {
    withUnsafeBytes(of: value.littleEndian) { bytes.append(contentsOf: $0) }
  }

  public mutating func f64(_ value: Double) {
    withUnsafeBytes(of: value.bitPattern.littleEndian) { bytes.append(contentsOf: $0) }
  }

  public mutating func string(_ value: String) {
    let units = value.utf16
    u32(UInt32(units.count))
    bytes.reserveCapacity(bytes.count + units.count * 2)
    for unit in units { withUnsafeBytes(of: unit.littleEndian) { bytes.append(contentsOf: $0) } }
  }

  public mutating func buffer(_ value: Data) {
    u32(UInt32(value.count))
    bytes.append(contentsOf: value)
  }

  public mutating func blob(_ value: BlobRef) {
    string(value.type)
    buffer(value.data)
  }

  public mutating func file(_ value: BlobRef) {
    blob(value)
    string(value.name ?? "")
    date(value.lastModified ?? Date())
  }

  public mutating func date(_ value: Date) {
    f64(value.timeIntervalSince1970 * 1000)
  }

  public mutating func url(_ value: URL) {
    string(value.absoluteString)
  }

  public mutating func enumeration<T: NativeEnum>(_ value: T) {
    u8(UInt8(value.nativeIndex))
  }

  public mutating func array<T>(_ values: Array<T>, _ item: (inout NativeWriter, T) throws -> Void) throws {
    u32(UInt32(values.count))
    for value in values { try item(&self, value) }
  }

  public mutating func map<T>(_ values: Dictionary<String, T>, _ item: (inout NativeWriter, T) throws -> Void) throws {
    u32(UInt32(values.count))
    for (key, value) in values {
      string(key)
      try item(&self, value)
    }
  }

  public mutating func optional<T>(_ value: T?, _ item: (inout NativeWriter, T) throws -> Void) throws {
    guard let value else {
      u8(0)
      return
    }
    u8(1)
    try item(&self, value)
  }

  public mutating func json(_ value: JSONValue) {
    switch value {
    case .null: u8(0)
    case .bool(let flag): u8(flag ? 2 : 1)
    case .number(let number):
      u8(3)
      f64(number)
    case .string(let text):
      u8(4)
      string(text)
    case .array(let items):
      u8(5)
      u32(UInt32(items.count))
      for item in items { json(item) }
    case .object(let entries):
      u8(6)
      u32(UInt32(entries.count))
      for (key, item) in entries {
        string(key)
        json(item)
      }
    }
  }

  public mutating func unsupported() throws -> Never {
    throw DOMError.notSupported("this release can't pass that type")
  }
}

extension NativeModule {
  @discardableResult
  public func nativeEmit(_ slot: Int, _ writer: NativeWriter?) -> Data? {
    guard let binding = NativeModules.bindings[ObjectIdentifier(self)] else { return nil }
    return binding.owner.emit(slot, writer?.bytes, from: binding.base)
  }

  public func nativePost(_ slot: Int, _ writer: NativeWriter?) {
    guard let binding = NativeModules.bindings[ObjectIdentifier(self)] else { return }
    binding.owner.post(slot, writer?.bytes, from: binding.base)
  }

  public func nativeChanged(_ slot: Int) {
    nativeLatest { nativePost(slot, nil) }
  }

  public func nativeLatest(_ key: String = "", _ emit: () -> Void) {
    NativeModules.bindings[ObjectIdentifier(self)]?.owner.latest(key, emit)
  }

  func nativeUnanswered(_ emit: () -> Void) {
    NativeModules.bindings[ObjectIdentifier(self)]?.owner.unanswered(emit)
  }

  func nativeDelivered(_ body: @escaping @MainActor () -> Void) {
    NativeModules.bindings[ObjectIdentifier(self)]?.owner.delivered(body)
  }

  public func nativeAnswer<T>(_ data: Data?, _ read: (inout NativeReader) throws -> T) -> T? {
    NativeModules.bindings[ObjectIdentifier(self)]?.owner.answer(data, read)
  }

  public func nativeWriter() -> NativeWriter {
    NativeWriter(owner: NativeModules.bindings[ObjectIdentifier(self)]?.owner)
  }

  public func nativeSend(_ object: NativeObject?) throws -> Double {
    guard let object else { return 0 }
    guard let binding = NativeModules.bindings[ObjectIdentifier(self)] else {
      throw DOMError.invalidState("\(Self.nativeName) is not attached to an app")
    }
    return try binding.owner.send(object)
  }

  @MainActor var nativeView: NativiumView? {
    NativeModules.bindings[ObjectIdentifier(self)]?.owner.host
  }

  @MainActor var nativePage: NativePage? {
    NativeModules.bindings[ObjectIdentifier(self)]?.owner.page
  }

  @MainActor package var nativeRoot: UIView? { nativeView }

  @MainActor public var nativeWindow: UIWindow? { nativeView?.window }

  @MainActor public var nativePresenter: UIViewController? { nativeView?.presenter() }

  public func nativeFailed(_ error: Error) {
    log.error("\(Self.nativeName, privacy: .public) failed to encode an event: \(String(describing: error), privacy: .public)")
  }
}

struct NativePage {
  let origin: String
  let windowId: String
  let data: DataStore
}

@MainActor
final class NativeModules {
  static var registered: Array<any NativeModule.Type> = [
    PermissionsHost.self, SystemHost.self, StorageHost.self, ClipboardHost.self, SocketsHost.self, UploadsHost.self,
    FilesHost.self, ShareHost.self, GamepadHost.self, DeviceHost.self, SensorsHost.self, FormsHost.self, EditorHost.self, SnFrameViewModule.self, SnCanvasViewModule.self, SnMenuViewModule.self,
    SnMediaViewModule.self, MediaSessionHost.self, NotificationsHost.self, PushHost.self, BackgroundFetchHost.self, AudioSessionHost.self, SpeechHost.self, UpdatesHost.self,
    SecureStorageHost.self, HapticsHost.self, CrashReportsHost.self, ExtensionStorageHost.self, AuthHost.self, IdentityHost.self, LaunchHost.self,
  ]
  fileprivate static var bindings: Dictionary<ObjectIdentifier, (owner: NativeModules, base: Int)> = [:]
  private static var nextObject = 0.0

  let page: NativePage
  private weak var engine: SNEngine?
  private(set) weak var host: NativiumView?
  private var views: Dictionary<UInt32, UIView> = [:]
  private let observers = NSHashTable<AnyObject>.weakObjects()
  private var instances: Array<any NativeModule> = []
  private var workerInstances: Array<any NativeWorkerModule> = []
  private var slots: Array<NativeSlot> = []
  private var bases: Dictionary<String, Int> = [:]
  private var tasks: Dictionary<Double, Task<Void, Never>> = [:]
  private var streams: Dictionary<Double, (task: Task<Void, Never>, pulls: AsyncStream<Void>.Continuation)> = [:]
  private var objects: Dictionary<Double, (object: NativeObject, refs: Int)> = [:]
  let callbacks = NativeCallbacks()
  private let encoder = ResultEncoder()
  private var latest: String?
  private var isUnanswered = false
  private var isLeaving = false

  init(page: NativePage) {
    self.page = page
  }

  func attach(_ engine: SNEngine, to host: NativiumView) {
    self.engine = engine
    self.host = host
    callbacks.engine = engine
    SNSetWorkerNatives(workerNatives)
    engine.setNative(
      bind: nativeBindEntry, call: nativeCallEntry, observe: nativeObserveEntry, control: nativeControlEntry,
      context: Unmanaged.passUnretained(self).toOpaque())
  }

  func leave() {
    for (object, _) in objects.values { try? (object as? NativeViewInstance)?.close() }
    views = [:]
    observers.removeAllObjects()
    instance(LaunchHost.self)?.leave()
    host = nil
    isLeaving = true
  }

  func close() {
    for task in tasks.values { task.cancel() }
    tasks = [:]
    for stream in streams.values {
      stream.pulls.finish()
      stream.task.cancel()
    }
    streams = [:]
    callbacks.generation += 1
    objects = [:]
    for instance in instances { Self.bindings[ObjectIdentifier(instance)] = nil }
    instances = []
    for instance in workerInstances { NativeBindings.unbind(instance) }
    workerInstances = []
  }

  func bind(_ name: String, hash: String) -> Double {
    if let type = Self.registered.first(where: { $0.nativeName == name }) {
      guard type.nativeHash == hash else { return -2 }
      if let base = bases[name] { return Double(base) }
      let instance = type.init()
      let base = slots.count
      slots.append(contentsOf: instance.nativeSlots())
      instances.append(instance)
      bases[name] = base
      Self.bindings[ObjectIdentifier(instance)] = (self, base)
      return Double(base)
    }
    guard let type = NativeBindings.workerTypes.first(where: { $0.nativeName == name }) else { return -1 }
    guard type.nativeHash == hash else { return -2 }
    if let base = bases[name] { return Double(base) }
    let instance = type.init()
    let base = slots.count
    slots.append(contentsOf: instance.nativeSlots().map(\.onMain))
    workerInstances.append(instance)
    bases[name] = base
    NativeBindings.bind(instance, to: PageSink(self), base: base)
    return Double(base)
  }

  func emit(_ slot: Int, _ bytes: Array<UInt8>?, from base: Int, object: Double = 0) -> Data? {
    if isUnanswered {
      post(slot, bytes, from: base, object: object)
      return nil
    }
    return withBytes(bytes) {
      engine?.emitNative(UInt32(base + slot), object: object, source: UInt32(base), bytes: $0, length: $1)
    }
  }

  func post(_ slot: Int, _ bytes: Array<UInt8>?, from base: Int, object: Double = 0) {
    withBytes(bytes) {
      engine?.postNative(
        UInt32(base + slot), object: object, source: UInt32(base), latest: latest, bytes: $0, length: $1)
    }
  }

  func latest(_ key: String, _ emit: () -> Void) {
    latest = key
    defer { latest = nil }
    emit()
  }

  func unanswered(_ emit: () -> Void) {
    isUnanswered = true
    defer { isUnanswered = false }
    emit()
  }

  func delivered(_ body: @escaping @MainActor () -> Void) {
    engine?.afterPosted(body)
  }

  private func withBytes<T>(_ bytes: Array<UInt8>?, _ body: (UnsafeRawPointer?, Int) -> T) -> T {
    guard let bytes else { return body(nil, 0) }
    return bytes.withUnsafeBytes { body($0.baseAddress, $0.count) }
  }

  func answer<T>(_ data: Data?, _ read: (inout NativeReader) throws -> T) -> T? {
    guard let data else { return nil }
    return data.withUnsafeBytes { bytes in
      var reader = NativeReader(bytes, modules: self)
      do {
        return try read(&reader)
      } catch {
        log.error("an event's answer didn't decode: \(String(describing: error), privacy: .public)")
        return nil
      }
    }
  }

  func embed(_ view: UIView?, node: UInt32) {
    if let view {
      views[node] = view
      if let observer = view as? NativeFrameObserver { observers.add(observer) }
    } else {
      if let observer = views[node] as? NativeFrameObserver { observers.remove(observer) }
      views[node]?.removeFromSuperview()
      views[node] = nil
    }
    host?.embed(node)
  }

  func observe(_ view: UIView, isObserved: Bool) {
    guard let observer = view as? NativeFrameObserver else { return }
    if isObserved { observers.add(observer) } else { observers.remove(observer) }
  }

  func frame() {
    for observer in observers.allObjects { (observer as? NativeFrameObserver)?.nativeFrame() }
  }

  func view(for node: UInt32) -> UIView? {
    views[node]
  }

  func instance<Module: NativeModule>(_ type: Module.Type) -> Module? {
    instances.lazy.compactMap { $0 as? Module }.first
  }

  private func base(of object: NativeObject) throws -> Int {
    guard let name = (type(of: object) as? any NativeClass.Type)?.nativeModuleName,
      let module = Self.registered.first(where: { $0.nativeName == name })
    else { throw DOMError.notSupported("\(type(of: object)) belongs to no linked module") }
    return Int(bind(name, hash: module.nativeHash))
  }

  func send(_ object: NativeObject) throws -> Double {
    if object.nativeHandle == 0 {
      let base = try base(of: object)
      Self.nextObject += 1
      object.nativeHandle = Self.nextObject
      object.nativeBase = base
      object.nativeOwner = self
    } else if object.nativeOwner !== self {
      throw DOMError.invalidState("a native object belongs to the app runtime that first received it")
    }
    if isLeaving, objects[object.nativeHandle] == nil { try? (object as? NativeViewInstance)?.close() }
    objects[object.nativeHandle, default: (object, 0)].refs += 1
    return object.nativeHandle
  }

  func object<T: NativeObject>(_ handle: Double, _ type: T.Type) throws -> T? {
    guard handle != 0 else { return nil }
    guard let found = objects[handle]?.object else { throw DOMError.invalidState("the native object was released") }
    guard let typed = found as? T else { throw DOMError.data("expected a \(T.self)") }
    return typed
  }

  func call(_ slot: Int, _ arguments: NativeArguments) -> SNValue {
    guard slot < slots.count else { return encoder.failure(DOMError.notFound("no native slot \(slot)")) }
    let generation = callbacks.generation
    do {
      switch slots[slot] {
      case .sync(let body):
        return encoder.value(try body(arguments))
      case .async(let body):
        let call = try arguments.number(0)
        let work = try body(arguments)
        tasks[call] = Task { @MainActor [weak self] in
          let outcome: Result<NativeResult, Error>
          do {
            outcome = .success(try await work())
          } catch {
            outcome = .failure(error)
          }
          guard let self, generation == self.callbacks.generation, self.tasks.removeValue(forKey: call) != nil
          else { return }
          self.settle(call, outcome)
        }
        return encoder.value(.void)
      case .stream(let body):
        let id = try arguments.number(0)
        let stream = try body(arguments)
        let (pulls, pull) = AsyncStream<Void>.makeStream()
        let task = Task { @MainActor [weak self] in
          await stream.run(pulls) { event in
            guard let self, generation == self.callbacks.generation else { return }
            self.deliver(id, event)
          }
        }
        streams[id] = (task, pull)
        return encoder.value(.void)
      case .event:
        return encoder.failure(DOMError.notSupported("slot \(slot) is an event"))
      }
    } catch is NativeViewClosed where isLeaving {
      return encoder.value(.void)
    } catch {
      return encoder.failure(error)
    }
  }

  private func settle(_ call: Double, _ outcome: Result<NativeResult, Error>) {
    guard let engine else { return }
    switch outcome {
    case .success(let result): engine.settleNative(call, value: encoder.value(result))
    case .failure(let error): engine.settleNative(call, value: encoder.failure(error))
    }
  }

  private func deliver(_ id: Double, _ event: NativeStreamEvent) {
    guard let engine, streams[id] != nil else { return }
    switch event {
    case .chunk(let result):
      engine.streamNative(id, state: 0, value: encoder.value(result))
    case .done:
      streams[id] = nil
      engine.streamNative(id, state: 1, value: encoder.value(.void))
    case .failed(let error):
      streams[id] = nil
      engine.streamNative(id, state: 2, value: encoder.failure(error))
    }
  }

  func control(_ target: Double, op: Int32) -> Double {
    switch op {
    case 1:
      streams[target]?.pulls.yield(())
    case 2:
      guard let entry = objects[target] else { break }
      objects[target] = entry.refs > 1 ? (entry.object, entry.refs - 1) : nil
    case 3:
      return Double(objects[target]?.object.nativeSize ?? 0)
    default:
      if let stream = streams.removeValue(forKey: target) {
        stream.pulls.finish()
        stream.task.cancel()
      }
      tasks.removeValue(forKey: target)?.cancel()
    }
    return 0
  }

  func observe(_ slot: Int, active: Bool, object: Double) {
    guard slot < slots.count, case .event(let body) = slots[slot] else { return }
    if object == 0 {
      body(active, nil)
    } else if let found = objects[object]?.object {
      body(active, found)
    }
  }
}

final class ResultEncoder {
  private let result = ResultStorage()
  private let errorName = ResultStorage()

  func failure(_ error: Error) -> SNValue {
    let error = DOMError(error)
    let name = errorName.store(error.name.utf8)
    let message = result.store(error.message.utf8)
    return SNValue(
      tag: .error, number: 0, pointer: name, length: error.name.utf8.count, message: message,
      messageLength: error.message.utf8.count)
  }

  func value(_ value: NativeResult) -> SNValue {
    var out = SNValue(tag: .void, number: 0, pointer: nil, length: 0, message: nil, messageLength: 0)
    switch value {
    case .void: break
    case .number(let number):
      out.tag = .number
      out.number = number
    case .bool(let flag):
      out.tag = .bool
      out.number = flag ? 1 : 0
    case .string(let text):
      out.tag = .string
      out.pointer = result.store(text.utf8)
      out.length = text.utf8.count
    case .bytes(let bytes):
      out.tag = .bytes
      out.pointer = result.store(bytes)
      out.length = bytes.count
    }
    return out
  }
}

private final class ResultStorage {
  private var pointer = UnsafeMutableRawPointer.allocate(byteCount: 256, alignment: 8)
  private var capacity = 256

  func store(_ bytes: some Collection<UInt8>) -> UnsafeRawPointer {
    if bytes.count > capacity {
      pointer.deallocate()
      capacity = max(bytes.count, capacity * 2)
      pointer = UnsafeMutableRawPointer.allocate(byteCount: capacity, alignment: 8)
    }
    UnsafeMutableRawBufferPointer(start: pointer, count: capacity).copyBytes(from: bytes)
    return UnsafeRawPointer(pointer)
  }

  deinit {
    pointer.deallocate()
  }
}

extension SNValue: @unchecked @retroactive Sendable {}

private func onMain<T: Sendable>(_ fallback: @autoclosure () -> T, _ body: @MainActor () -> T) -> T {
  guard pthread_main_np() != 0 else { return fallback() }
  #if DEBUG
    return MainActor.assumeIsolated(body)
  #else
    return withoutActuallyEscaping(body) { unsafeBitCast($0, to: (() -> T).self)() }
  #endif
}

private let offMainName: StaticString = "InvalidStateError"
private let offMainMessage: StaticString = "native modules run on the main thread, and this call came from another thread"

private var offMain: SNValue {
  SNValue(
    tag: .error, number: 0, pointer: UnsafeRawPointer(offMainName.utf8Start),
    length: offMainName.utf8CodeUnitCount, message: UnsafeRawPointer(offMainMessage.utf8Start),
    messageLength: offMainMessage.utf8CodeUnitCount)
}

private func nativeBindEntry(
  context: UnsafeMutableRawPointer, name: UnsafePointer<CChar>, hash: UnsafePointer<CChar>
) -> Double {
  nonisolated(unsafe) let context = context
  let name = String(cString: name)
  let hash = String(cString: hash)
  return onMain(-1) {
    Unmanaged<NativeModules>.fromOpaque(context).takeUnretainedValue().bind(name, hash: hash)
  }
}

private func nativeCallEntry(
  context: UnsafeMutableRawPointer, slot: UInt32, args: UnsafePointer<SNValue>, count: Int,
  scratch: UnsafePointer<UInt8>?, scratchLength: Int
) -> SNValue {
  nonisolated(unsafe) let context = context
  nonisolated(unsafe) let values = UnsafeBufferPointer(start: args, count: count)
  nonisolated(unsafe) let bytes = UnsafeRawBufferPointer(start: scratch, count: scratchLength)
  return onMain(offMain) {
    let modules = Unmanaged<NativeModules>.fromOpaque(context).takeUnretainedValue()
    return modules.call(Int(slot), NativeArguments(values: values, scratch: bytes, modules: modules))
  }
}

private func nativeObserveEntry(context: UnsafeMutableRawPointer, slot: UInt32, active: Bool, object: Double) {
  nonisolated(unsafe) let context = context
  onMain(()) {
    Unmanaged<NativeModules>.fromOpaque(context).takeUnretainedValue().observe(Int(slot), active: active, object: object)
  }
}

private func nativeControlEntry(context: UnsafeMutableRawPointer, target: Double, op: Int32) -> Double {
  nonisolated(unsafe) let context = context
  return onMain(0) {
    Unmanaged<NativeModules>.fromOpaque(context).takeUnretainedValue().control(target, op: op)
  }
}

@MainActor
public func registerNativeModules(_ modules: any NativeModule.Type...) {
  NativeModules.registered.append(contentsOf: modules)
}
