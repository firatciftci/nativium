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

  let layer: UIView = {
    let view = UIView()
    view.isUserInteractionEnabled = false
    return view
  }()

  private var images: Dictionary<String, CGImage> = [:]
  private var viewers: Dictionary<String, Weak> = [:]
  private var live: Array<Shot> = []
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
        capture(shot, renderer: renderer)
      }
    case "release":
      let prefix = request.image ?? ""
      images = images.filter { !$0.key.hasPrefix(prefix) }
      viewers = viewers.filter { !$0.key.hasPrefix(prefix) }
      live.removeAll { $0.image.hasPrefix(prefix) }
    default:
      break
    }
  }

  func contentChanged() {
    isChanged = !live.isEmpty
  }

  func refresh(renderer: Renderer, stale: Set<UInt32>) {
    for shot in live where isChanged || stale.contains(shot.id) { capture(shot, renderer: renderer) }
    isChanged = false
  }

  private func capture(_ shot: Shot, renderer: Renderer) {
    guard let view = renderer.entries[shot.id]?.view else { return }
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
    let source = shot.viewport ? renderer.root.layer : target
    let rect = shot.viewport ? renderer.root.bounds : view.bounds
    Effecter.display(source)
    let image = Effecter.snapshot(source, rect: rect, scale: view.traitCollection.displayScale)
    for (layer, opacity) in saved.reversed() { layer.opacity = opacity }
    CATransaction.commit()
    images[shot.image] = image
    viewers[shot.image]?.view?.showImage(image)
  }
}
