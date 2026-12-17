import NativiumCore
import UIKit

@MainActor
final class Transitions {
  private struct Shot: Decodable {
    let id: UInt32
    let image: String
    let exclude: Array<UInt32>
    let viewport: Bool
    let opacity: Float
  }

  private struct Request: Decodable {
    let op: String
    let id: UInt32?
    let image: String?
    let exclude: Array<UInt32>?
    let viewport: Bool?
    let opacity: Float?
    let live: Bool?
  }

  private struct Canvas {
    let context: CGContext
    let rect: CGRect
    let scale: CGFloat
  }

  private static let damageLimit = 32

  let layer: UIView = {
    let view = UIView()
    view.isUserInteractionEnabled = false
    return view
  }()

  private var images: Dictionary<String, CGImage> = [:]
  private var viewers: Dictionary<String, Weak> = [:]
  private var live: Array<Shot> = []
  private var canvases: Dictionary<String, Canvas> = [:]
  private var damage: Dictionary<String, CGRect> = [:]
  private var lagging: Dictionary<String, CGRect> = [:]
  private var isChanged = false

  private final class Weak {
    weak var view: NodeView?
    init(_ view: NodeView) { self.view = view }
  }

  func image(_ url: String) -> CGImage? { images[url] }

  func show(_ url: String, in view: NodeView) {
    viewers[url] = Weak(view)
    view.showImage(images[url])
  }

  func request(_ text: String, renderer: Renderer) {
    guard let request = try? JSONDecoder().decode(Request.self, from: Data(text.utf8)) else { return }
    switch request.op {
    case "capture":
      guard let id = request.id, let image = request.image else { return }
      let shot = Shot(
        id: id, image: image, exclude: request.exclude ?? [], viewport: request.viewport ?? false,
        opacity: request.opacity ?? 1)
      if request.live == true {
        live.append(shot)
        isChanged = true
      } else {
        capture(shot, renderer: renderer, damage: nil)
      }
    case "release":
      let prefix = request.image ?? ""
      images = images.filter { !$0.key.hasPrefix(prefix) }
      viewers = viewers.filter { !$0.key.hasPrefix(prefix) }
      canvases = canvases.filter { !$0.key.hasPrefix(prefix) }
      damage = damage.filter { !$0.key.hasPrefix(prefix) }
      lagging = lagging.filter { !$0.key.hasPrefix(prefix) }
      live.removeAll { $0.image.hasPrefix(prefix) }
    default:
      break
    }
  }

  func contentChanged() {
    isChanged = !live.isEmpty
  }

  func scrolled() {
    for shot in live { damage[shot.image] = .infinite }
  }

  func damage(_ changes: SnChanges, renderer: Renderer) {
    guard !live.isEmpty, changes.count > 0 || changes.removed_count > 0 else { return }
    let sent = UnsafeBufferPointer(start: changes.nodes, count: changes.count)
    let isBounded = changes.removed_count == 0 && sent.count <= Self.damageLimit
    for shot in live where damage[shot.image] != .infinite {
      guard isBounded, let source = area(shot, renderer)?.source else {
        damage[shot.image] = .infinite
        continue
      }
      var rect = damage[shot.image] ?? .null
      for node in sent {
        guard let view = drawn(node.id, renderer) else { continue }
        for layer in [view.layer, view.shownLayer] where Self.isWithin(layer, source) {
          rect = rect.union(Effecter.extent(of: layer, in: source))
        }
      }
      damage[shot.image] = rect
    }
  }

  func refresh(renderer: Renderer, stale: Set<UInt32>) {
    let ticking = live.isEmpty ? [] : NodeView.ticking
    for shot in live where isChanged || stale.contains(shot.id) {
      var dirty = isChanged ? CGRect.infinite : damage[shot.image] ?? .infinite
      if dirty != .infinite, !ticking.isEmpty {
        dirty = dirty.union(tickingExtent(ticking, shot, renderer))
      }
      capture(shot, renderer: renderer, damage: dirty.isNull ? .infinite : dirty)
    }
    damage = [:]
    isChanged = false
  }

  private func tickingExtent(_ ticking: Array<NodeView>, _ shot: Shot, _ renderer: Renderer) -> CGRect {
    guard let source = area(shot, renderer)?.source else { return .infinite }
    var rect = CGRect.null
    for view in ticking {
      let drawn = outermostSnapshot(above: view) ?? view
      for layer in [drawn.layer, drawn.shownLayer] where Self.isWithin(layer, source) {
        rect = rect.union(Effecter.extent(of: layer, in: source))
      }
    }
    return rect
  }

  private func area(_ shot: Shot, _ renderer: Renderer) -> (source: CALayer, rect: CGRect, view: UIView?)? {
    guard let view = renderer.entries[shot.id]?.view else { return nil }
    if shot.viewport { return (renderer.root.layer, renderer.root.bounds, renderer.root) }
    return (view.shownLayer, view.bounds, view.shownLayer === view.layer ? view : nil)
  }

  private func drawn(_ id: UInt32, _ renderer: Renderer) -> NodeView? {
    var cursor = renderer.entries[id]
    while let entry = cursor {
      if let view = entry.view { return outermostSnapshot(above: view) ?? view }
      cursor = renderer.entries[entry.node.parent]
    }
    return nil
  }

  private func outermostSnapshot(above view: NodeView) -> NodeView? {
    var found: NodeView?
    var cursor: UIView? = view
    while let current = cursor {
      if let node = current as? NodeView, node.isSnapshotted { found = node }
      cursor = current.superview
    }
    return found
  }

  private static func isWithin(_ layer: CALayer, _ source: CALayer) -> Bool {
    var cursor: CALayer? = layer
    while let current = cursor {
      if current === source { return true }
      cursor = current.superlayer
    }
    return false
  }

  private func backdrops(touching dirty: CGRect, in source: CALayer) -> CGRect {
    var rect = CGRect.null
    for view in NodeView.backdrops.allObjects where Self.isWithin(view.layer, source) {
      let sampled = source.convert(view.backdropArea, from: view.layer)
      if sampled.intersects(dirty) { rect = rect.union(Effecter.extent(of: view.layer, in: source)) }
    }
    return rect
  }

  private func capture(_ shot: Shot, renderer: Renderer, damage dirty: CGRect?) {
    guard let view = renderer.entries[shot.id]?.view, let area = area(shot, renderer) else { return }
    let target = view.shownLayer
    var saved: Array<(CALayer, Float)> = [(target, target.opacity)]
    target.opacity = shot.opacity
    for id in shot.exclude {
      guard let excluded = renderer.entries[id]?.view?.shownLayer else { continue }
      saved.append((excluded, excluded.opacity))
      excluded.opacity = 0
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    Effecter.display(area.source)
    let scale = view.traitCollection.displayScale
    var image: CGImage?
    if let dirty {
      image = draw(shot.image, area.source, rect: area.rect, scale: scale, damage: dirty)
    } else if let source = area.view, source.window != nil, shot.exclude.isEmpty, shot.opacity == 1 {
      image = Effecter.hierarchy(source, rect: area.rect, scale: scale)
    } else {
      image = Effecter.snapshot(area.source, rect: area.rect, scale: scale)
    }
    for (layer, opacity) in saved.reversed() { layer.opacity = opacity }
    CATransaction.commit()
    images[shot.image] = image
    viewers[shot.image]?.view?.showImage(image)
  }

  private func draw(_ key: String, _ source: CALayer, rect: CGRect, scale: CGFloat, damage dirty: CGRect) -> CGImage? {
    let width = Int((rect.width * scale).rounded(.up))
    let height = Int((rect.height * scale).rounded(.up))
    guard width > 0, height > 0 else { return nil }
    let kept = canvases[key].flatMap { $0.rect == rect && $0.scale == scale && dirty != .infinite ? $0 : nil }
    var pixels = CGRect(x: 0, y: 0, width: width, height: height)
    let touched = kept == nil ? CGRect.infinite : dirty.union(lagging[key] ?? .null)
    let behind = backdrops(touching: touched, in: source)
    lagging[key] = behind.isNull ? nil : behind
    var culled: Array<CALayer> = []
    if kept != nil {
      let visible = touched.union(behind).insetBy(dx: -1, dy: -1).intersection(rect)
      guard !visible.isNull, !visible.isEmpty else { return images[key] }
      let left = max(0, Int(((visible.minX - rect.minX) * scale).rounded(.down)))
      let top = max(0, Int(((visible.minY - rect.minY) * scale).rounded(.down)))
      let right = min(width, Int(((visible.maxX - rect.minX) * scale).rounded(.up)))
      let bottom = min(height, Int(((visible.maxY - rect.minY) * scale).rounded(.up)))
      guard right > left, bottom > top else { return images[key] }
      pixels = CGRect(x: left, y: height - bottom, width: right - left, height: bottom - top)
      Self.cull(source, outside: visible, in: source, into: &culled)
    }
    guard
      let context = kept?.context
        ?? CGContext(
          data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: Effecter.space,
          bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    else { return nil }
    canvases[key] = Canvas(context: context, rect: rect, scale: scale)
    context.saveGState()
    context.clip(to: pixels)
    context.clear(pixels)
    context.translateBy(x: 0, y: CGFloat(height))
    context.scaleBy(x: scale, y: -scale)
    context.translateBy(x: -rect.minX, y: -rect.minY)
    UIGraphicsPushContext(context)
    source.render(in: context)
    UIGraphicsPopContext()
    context.restoreGState()
    for layer in culled { layer.isHidden = false }
    return context.makeImage()
  }

  private static func cull(
    _ layer: CALayer, outside visible: CGRect, in source: CALayer, into culled: inout Array<CALayer>
  ) {
    for sublayer in layer.sublayers ?? [] where !sublayer.isHidden {
      if Effecter.extent(of: sublayer, in: source).intersects(visible) {
        cull(sublayer, outside: visible, in: source, into: &culled)
      } else {
        sublayer.isHidden = true
        culled.append(sublayer)
      }
    }
  }
}
