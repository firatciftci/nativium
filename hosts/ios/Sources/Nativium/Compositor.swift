import QuartzCore
import NativiumCore

@MainActor
final class Compositor {
  private struct Track {
    var node: UInt32
    var scroller: UInt32?
    var isVertical: Bool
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

  func sync(_ list: SnTracks, lag: CFTimeInterval, renderer: Renderer) {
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

  func scrolled(_ id: UInt32, renderer: Renderer) {
    for (key, track) in tracks where track.scroller == id {
      guard let layer = installed[key] else { continue }
      install(track, key: key, on: layer, renderer: renderer)
    }
  }

  private func layer(for track: Track, _ renderer: Renderer) -> CALayer? {
    renderer.entries[track.node]?.view?.layer
  }

  private func install(_ track: Track, key: UInt64, on layer: CALayer, renderer: Renderer) {
    let scale = track.isTransform ? 1 : Float(renderer.entries[track.node]?.effects.opacity ?? 1)
    let value = { (values: Array<Float>) -> Any in
      track.isTransform ? NSValue(caTransform3D: Self.transform(values)) : NSNumber(value: values[0] * scale)
    }
    let keyPath = track.isTransform ? "transform" : "opacity"
    if let scroller = track.scroller {
      let offset = renderer.scrollOffset(scroller)
      let position = Double(abs(track.isVertical ? offset.y : offset.x))
      let scrub = CAKeyframeAnimation(keyPath: keyPath)
      scrub.values = track.values.map(value)
      scrub.keyTimes = track.times
      scrub.calculationMode = .linear
      scrub.duration = 1
      scrub.speed = 0
      scrub.timeOffset = track.period > 0 ? min(max(position / track.period, 0), 1) : 0
      scrub.fillMode = .both
      scrub.isRemovedOnCompletion = false
      layer.add(scrub, forKey: Self.name(key, "period"))
      return
    }
    let begin = layer.convertTime(track.begin + lag, from: nil)
    let now = layer.convertTime(CACurrentMediaTime(), from: nil)

    if begin > now {
      let before = CABasicAnimation(keyPath: keyPath)
      before.fromValue = value(track.before)
      before.toValue = before.fromValue
      before.beginTime = now
      before.duration = begin - now
      before.isRemovedOnCompletion = false
      layer.add(before, forKey: Self.name(key, "before"))
    }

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
    let scroller = raw.scroller == UInt32.max ? nil : raw.scroller
    let scale: Double = scroller == nil ? 1000 : 1
    return Track(
      node: raw.node, scroller: scroller, isVertical: raw.vertical, isTransform: isTransform, times: times,
      values: values, before: pad(raw.before), after: raw.has_after ? pad(raw.after) : nil, begin: raw.begin / scale,
      period: raw.period / scale, repeatCount: raw.repeat.isInfinite ? .infinity : Float(raw.repeat))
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
