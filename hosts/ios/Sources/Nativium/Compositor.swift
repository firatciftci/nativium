import QuartzCore
import NativiumCore

@MainActor
final class Compositor {
  private struct Track {
    var node: UInt32
    var isTransform: Bool
    var times: Array<NSNumber>
    var values: Array<Array<Float>>
    var before: Array<Float>
    var after: Array<Float>?
    var begin: CFTimeInterval
    var period: CFTimeInterval
    var repeatCount: Float
  }

  private static let phases = ["before", "period", "after"]

  private var tracks: Dictionary<UInt64, Track> = [:]
  private var installed: Dictionary<UInt64, CALayer> = [:]
  private var lag: CFTimeInterval = 0

  private(set) var count = 0

  func sync(_ core: OpaquePointer, lag: CFTimeInterval, renderer: Renderer) {
    let list = sn_core_tracks(core)
    var changed = Set<UInt64>()
    for raw in UnsafeBufferPointer(start: list.tracks, count: list.count) {
      let key = UInt64(raw.node) << 8 | UInt64(raw.property)
      changed.insert(key)
      tracks[key] = raw.count == 0 ? nil : Self.track(raw)
    }
    self.lag = lag
    reconcile(renderer, changed: changed)
  }

  func reconcile(_ renderer: Renderer, changed: Set<UInt64> = []) {
    var wanted: Dictionary<UInt64, CALayer> = [:]
    for (key, track) in tracks {
      if let layer = layer(for: track, renderer) { wanted[key] = layer }
    }
    for (key, layer) in installed where wanted[key] !== layer || changed.contains(key) {
      for phase in Self.phases { layer.removeAnimation(forKey: Self.name(key, phase)) }
      installed[key] = nil
    }
    for (key, layer) in wanted where installed[key] == nil {
      guard let track = tracks[key] else { continue }
      install(track, key: key, on: layer, renderer: renderer)
      installed[key] = layer
    }
    count = installed.count
    NodeView.watchAnimations()
  }

  private func layer(for track: Track, _ renderer: Renderer) -> CALayer? {
    guard let entry = renderer.entries[track.node], let view = entry.view,
      entry.effects.filters.isEmpty, entry.effects.backdrop.isEmpty
    else { return nil }
    return view.layer
  }

  private func install(_ track: Track, key: UInt64, on layer: CALayer, renderer: Renderer) {
    let scale = track.isTransform ? 1 : Float(renderer.entries[track.node]?.effects.opacity ?? 1)
    let value = { (values: Array<Float>) -> Any in
      track.isTransform ? NSValue(caTransform3D: Self.transform(values)) : NSNumber(value: values[0] * scale)
    }
    let keyPath = track.isTransform ? "transform" : "opacity"
    let begin = layer.convertTime(track.begin + lag, from: nil)
    let now = layer.convertTime(CACurrentMediaTime(), from: nil)

    let before = CABasicAnimation(keyPath: keyPath)
    before.fromValue = value(track.before)
    before.toValue = before.fromValue
    before.beginTime = now
    before.duration = max(begin - now, 1e-3)
    before.fillMode = .both
    before.isRemovedOnCompletion = false
    layer.add(before, forKey: Self.name(key, "before"))

    let period = CAKeyframeAnimation(keyPath: keyPath)
    period.values = track.values.map(value)
    period.keyTimes = track.times
    period.calculationMode = .linear
    period.beginTime = begin
    period.duration = track.period
    period.repeatCount = track.repeatCount
    period.fillMode = .forwards
    period.isRemovedOnCompletion = false
    layer.add(period, forKey: Self.name(key, "period"))

    guard let after = track.after, track.repeatCount.isFinite else { return }
    let hold = CABasicAnimation(keyPath: keyPath)
    hold.fromValue = value(after)
    hold.toValue = hold.fromValue
    hold.beginTime = begin + track.period * Double(track.repeatCount)
    hold.duration = 1e-3
    hold.fillMode = .forwards
    hold.isRemovedOnCompletion = false
    layer.add(hold, forKey: Self.name(key, "after"))
  }

  private static func name(_ key: UInt64, _ phase: String) -> String {
    "sn.\(key & 0xff == 0 ? "transform" : "opacity").\(phase)"
  }

  private static func track(_ raw: SnTrack) -> Track {
    let isTransform = raw.property == 0
    let stride = isTransform ? 9 : 1
    let count = Int(raw.count)
    let times = UnsafeBufferPointer(start: raw.times, count: count).map { NSNumber(value: $0) }
    let flat = UnsafeBufferPointer(start: raw.values, count: count * stride)
    let values = (0..<count).map { Array(flat[($0 * stride)..<($0 * stride + stride)]) }
    let pad = { (tuple: (Float, Float, Float, Float, Float, Float, Float, Float, Float)) in
      Array([tuple.0, tuple.1, tuple.2, tuple.3, tuple.4, tuple.5, tuple.6, tuple.7, tuple.8].prefix(stride))
    }
    return Track(
      node: raw.node, isTransform: isTransform, times: times, values: values, before: pad(raw.before),
      after: raw.has_after ? pad(raw.after) : nil, begin: raw.begin / 1000, period: raw.period / 1000,
      repeatCount: raw.repeat.isInfinite ? .infinity : Float(raw.repeat))
  }

  private static func transform(_ m: Array<Float>) -> CATransform3D {
    var out = CATransform3DIdentity
    out.m11 = CGFloat(m[0])
    out.m12 = CGFloat(m[1])
    out.m14 = CGFloat(m[2])
    out.m21 = CGFloat(m[3])
    out.m22 = CGFloat(m[4])
    out.m24 = CGFloat(m[5])
    out.m41 = CGFloat(m[6])
    out.m42 = CGFloat(m[7])
    out.m44 = CGFloat(m[8])
    return out
  }
}
