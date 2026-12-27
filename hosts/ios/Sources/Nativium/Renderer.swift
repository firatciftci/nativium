import NativiumCore
import UIKit

let noNode = UInt32.max
let transitionRoot = "::view-transition"
let snapshotScheme = "nativium-snapshot:"

final class NodeData {
  let raw: OpaquePointer

  init(_ raw: OpaquePointer) {
    self.raw = raw
  }

  deinit {
    sn_node_data_release(raw)
  }

  @MainActor func filter(_ index: Int, _ rect: CGRect, _ pixels: inout Pixels) {
    guard !rect.isNull else { return }
    pixels.withBytes { bytes, width, height in
      _ = sn_node_data_svg_filter(
        raw, UInt32(index), Float(rect.minX), Float(rect.minY), Float(rect.width), Float(rect.height), width, height,
        bytes)
    }
  }

  func attribute(_ name: String) -> String? {
    var name = name
    return name.withUTF8 { bytes in
      let value = sn_node_data_attribute(raw, SnStr(ptr: bytes.baseAddress, len: bytes.count))
      return value.ptr == nil ? nil : String(value)
    }
  }
}

final class Snap {
  let raw: OpaquePointer

  init(_ raw: OpaquePointer) {
    self.raw = raw
  }

  deinit {
    sn_snap_release(raw)
  }

  func land(at position: CGPoint, fling: CGPoint) -> (target: CGPoint, areas: Array<UInt32>)? {
    var out: Array<Float> = [0, 0]
    var areas: Array<UInt32> = [0, 0]
    guard
      sn_snap_land(raw, Float(position.x), Float(position.y), Float(fling.x), Float(fling.y), &areas, &out)
    else { return nil }
    return (CGPoint(x: CGFloat(out[0]), y: CGFloat(out[1])), areas)
  }
}

final class Pin {
  let raw: OpaquePointer
  let scrollers: Array<UInt32>

  init(_ raw: OpaquePointer) {
    self.raw = raw
    let ids = sn_pin_scrollers(raw)
    scrollers = ids.ptr.map { Array(UnsafeBufferPointer(start: $0, count: ids.len)) } ?? []
  }

  deinit {
    sn_pin_release(raw)
  }

  func shift(_ offsets: Dictionary<UInt32, CGPoint>) -> CGPoint {
    var flat: Array<Float> = []
    flat.reserveCapacity(scrollers.count * 2)
    for id in scrollers {
      let offset = offsets[id] ?? .zero
      flat.append(Float(offset.x))
      flat.append(Float(offset.y))
    }
    var out: Array<Float> = [0, 0]
    sn_pin_shift(raw, flat, &out)
    return CGPoint(x: CGFloat(out[0]), y: CGFloat(out[1]))
  }
}

final class Entry {
  var node: Node
  var data: NodeData?
  var svg: SvgDrawing?
  var children: Array<UInt32> = []
  var layers: Array<UInt32> = []
  var painted: Array<UInt32> = []
  var view: NodeView?
  var proxies: Array<ClipProxy> = []
  var stamp = 0
  var effects = Effects.none
  var pieces: (key: UInt64, context: UInt32, list: Array<Piece>) = (0, 0, [])
  var clip: (key: UInt64, path: CGPath?) = (0, nil)
  var mask: (key: UInt64, value: (image: CGImage, rect: CGRect)?) = (0, nil)
  var shift = CGPoint.zero

  init(_ node: Node) {
    self.node = node
  }

  var outer: UIView? { proxies.first ?? view }
}

@MainActor
final class Renderer {
  let root: Scroller
  let images = Images()
  let transitions = Transitions()
  let compositor = Compositor()
  let highlight = SelectionHighlight()
  var timing = (core: 0.0, host: 0.0)
  private(set) var entries: Dictionary<UInt32, Entry> = [:]

  func showImages() {
    for entry in entries.values where !entry.node.image.isEmpty {
      guard let view = entry.view else { continue }
      images.show(entry.node.id, in: view, rect: entry.node.drawnRect, scale: scale)
    }
  }
  private var pieced: Set<UInt32> = []
  private unowned let owner: NativiumView
  private let text: TextEngine
  private var top = UInt32(0)
  private var pools: Dictionary<ViewKind, Array<NodeView>> = [:]
  private var regions: Dictionary<UInt32, CGRect> = [:]
  private var waiting: Dictionary<URL, Set<UInt32>> = [:]
  private var masks: Dictionary<URL, Array<String>> = [:]
  private var allowed: Dictionary<String, Bool> = [:]
  private var offsets: Dictionary<UInt32, CGPoint> = [:]
  private var scrolls: Dictionary<UInt32, CGPoint> = [:]
  private var pins: Dictionary<UInt32, Pin> = [:]
  private var culled: Dictionary<UInt32, CGPoint> = [:]
  private var pinned: Set<UInt32> = []
  private let tearing = NSHashTable<Scroller>.weakObjects()
  private var kept: Set<UInt32> = []
  private var proxied: Set<UInt32> = []
  private var stamp = 0
  private var scale: CGFloat = 1
  private var tint = (light: UIColor.tintColor.cgColor, dark: UIColor.tintColor.cgColor)
  private var isBusy = false
  private var realized = 0
  private(set) var body = noNode
  private var configured = 0
  private var last = (changed: 0, removed: 0, configured: 0)

  init(owner: NativiumView, root: Scroller, text: TextEngine) {
    self.owner = owner
    self.root = root
    self.text = text
    images.backgroundLoaded = { [weak self] url in self?.loaded(url) }
    images.displayed = { [weak self] in self?.transitions.contentChanged() }
    images.measured = { [weak self] id in self?.reconfigure([id]) }
  }

  func want(_ sources: String) {
    for source in sources.split(separator: "\n").map(String.init) {
      guard let url = cssImageURL(source) else { continue }
      if !deliver(source, url) { masks[url, default: []].append(source) }
    }
  }

  private func deliver(_ source: String, _ url: URL) -> Bool {
    switch images.background(url) {
    case .bitmap(let image): owner.setImage(source, image)
    case .vector(let vector): owner.setImageData(source, vector.data)
    case nil: return false
    }
    return true
  }

  private func loaded(_ url: URL) {
    transitions.contentChanged()
    if let sources = masks.removeValue(forKey: url) {
      let waiting = sources.filter { !deliver($0, url) }
      if !waiting.isEmpty, !images.didFail(url) { masks[url] = waiting }
    }
    guard let ids = waiting.removeValue(forKey: url) else { return }
    reconfigure(ids)
  }

  private func reconfigure(_ ids: some Sequence<UInt32>) {
    begin()
    defer { isBusy = false }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for id in ids {
      if let entry = entries[id], let view = entry.view { configure(entry, view) }
    }
    NodeView.flush()
    CATransaction.commit()
  }

  func view(_ id: UInt32) -> NodeView? {
    entries[id]?.view
  }

  func parent(of id: UInt32) -> UInt32 {
    entries[id]?.node.parent ?? noNode
  }

  func node(_ id: UInt32) -> Node? {
    entries[id]?.node
  }

  func scroller(_ id: UInt32) -> Scroller? {
    id == 0 ? root : entries[id]?.view?.scroller
  }

  func reset() {
    for entry in entries.values {
      entry.view?.removeFromSuperview()
      entry.proxies.first?.removeFromSuperview()
    }
    entries = [:]
    pools = [:]
    offsets = [:]
    culled = [:]
    pinned = []
    kept = []
    proxied = []
    pins = [:]
    scrolls = [:]
    waiting = [:]
    masks = [:]
    tearing.removeAllObjects()
    highlight.clear()
    realized = 0
    allowed = [:]
    images.removeAll()
  }

  func apply(_ commit: OpaquePointer) -> Bool {
    let changes = sn_commit_changes(commit)
    begin()
    defer { isBusy = false }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }

    var dirty = Set<UInt32>()
    var labels = Set<UInt32>()
    let start = configured
    let removed = UnsafeBufferPointer(start: changes.removed, count: changes.removed_count)
    for id in removed {
      if let entry = entries[id], entry.view != nil { unrealize(entry) }
    }
    for id in removed {
      guard let entry = entries.removeValue(forKey: id) else { continue }
      if !entry.node.text.isEmpty, let parent = entries[entry.node.parent], let button = button(of: parent) {
        labels.insert(button)
      }
      images.remove(id)
      dirty.insert(entry.node.parent)
      if entry.node.proxies > 0 { dirty.insert(entry.node.layerParent) }
      offsets[id] = nil
      culled[id] = nil
    }

    var repinned: Array<UInt32> = []
    for index in 0..<sn_commit_pin_count(commit) {
      var id: UInt32 = 0
      let pin = sn_commit_pin(commit, index, &id).map(Pin.init)
      pins[id] = pin
      repinned.append(id)
    }

    var changed: Array<UInt32> = []
    changed.reserveCapacity(changes.count)
    var needsCull = false
    var canvas = body != sn_commit_body(commit)
    body = sn_commit_body(commit)
    for (index, raw) in UnsafeBufferPointer(start: changes.nodes, count: changes.count).enumerated() {
      let node = Node(raw)
      let data = sn_commit_node_data(commit, index).map(NodeData.init)
      if node.parent == noNode, node.id == 0 { top = node.id }
      if node.id == 0 || node.id == body { canvas = true }
      if let entry = entries[node.id] {
        let old = entry.node
        if old.parent != node.parent {
          if entry.view != nil { unrealize(entry) }
          dirty.insert(old.parent)
          dirty.insert(node.parent)
          entries[node.parent]?.children.append(node.id)
        } else if old.index != node.index {
          dirty.insert(node.parent)
        }
        if entry.view != nil, old.frame != node.frame || !CATransform3DEqualToTransform(old.transform, node.transform), !entry.children.isEmpty {
          needsCull = true
        }
        if old.paintOrder != node.paintOrder { dirty.insert(node.parent) }
        let was = old.proxies > 0 ? old.layerParent : noNode
        let host = node.proxies > 0 ? node.layerParent : noNode
        if was != host || old.proxies != node.proxies {
          if entry.view != nil { unrealize(entry) }
          dirty.insert(was)
          dirty.insert(host)
          if was != host { entries[host]?.layers.append(node.id) }
        }
        if node.proxies > 0, old.index != node.index || old.paintOrder != node.paintOrder {
          dirty.insert(node.layerParent)
        }
        entry.node = node
        entry.data = data
        if old.image != node.image { source(entry) }
        refresh(entry)
      } else {
        let entry = Entry(node)
        entry.data = data
        entries[node.id] = entry
        entries[node.parent]?.children.append(node.id)
        dirty.insert(node.parent)
        if node.proxies > 0 {
          entries[node.layerParent]?.layers.append(node.id)
          dirty.insert(node.layerParent)
        }
        if !node.image.isEmpty { source(entry) }
        refresh(entry)
      }
      changed.append(node.id)
    }

    for id in dirty {
      guard let entry = entries[id] else { continue }
      entry.children = entry.children.filter { entries[$0]?.node.parent == id }.sorted { order($0) < order($1) }
      entry.layers = entry.layers.filter { child in
        entries[child].map { $0.node.proxies > 0 && $0.node.layerParent == id } ?? false
      }
      entry.painted =
        entry.layers.isEmpty && !entry.children.contains(where: { entries[$0]?.node.proxies ?? 0 > 0 })
        ? entry.children
        : (entry.children.filter { entries[$0]?.node.proxies == 0 } + entry.layers).sorted { order($0) < order($1) }
    }

    for id in changed {
      guard let entry = entries[id] else { continue }
      if entry.stamp != stamp, entry.node.parent == noNode || entries[entry.node.parent]?.view != nil {
        place(entry)
      }
      if !entry.node.text.isEmpty, entry.node.tag != "button", let button = button(of: entry) {
        labels.insert(button)
      }
    }
    for id in repinned {
      guard let entry = entries[id], let view = entry.view, entry.stamp != stamp, entry.shift != shift(id) else {
        continue
      }
      configure(entry, view)
    }
    if needsCull, let entry = entries[top] { cull(entry) }
    for id in dirty { reorder(id) }
    for id in labels {
      guard let entry = entries[id], let view = entry.view, entry.stamp != stamp else { continue }
      view.accessibilityLabel = label(entry)
    }
    arrangePieces()
    shapeProxies()
    NodeView.flush()
    last = (changes.count, removed.count, configured - start)
    return canvas
  }

  func highlight(_ commit: OpaquePointer) {
    let selection = sn_commit_selection(commit)
    if selection.changed { highlight.show(selection) }
    for moving in tearing.allObjects where scroller(moving.nodeID) !== moving { tearing.remove(moving) }
    highlight.isHidden = !tearing.allObjects.isEmpty
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    seatHighlight()
    CATransaction.commit()
  }

  func scrollBegan(_ scroller: Scroller) -> Bool {
    guard !highlight.isEmpty,
      highlight.scrollers.contains(where: { isBelowHighlight(scroller.nodeID, around: $0) })
    else { return false }
    tearing.add(scroller)
    highlight.isHidden = true
    return true
  }

  func scrollEnded(_ scroller: Scroller) -> Bool {
    guard tearing.contains(scroller) else { return false }
    tearing.remove(scroller)
    return true
  }

  func highlightClip(in page: UIView) -> CGRect? {
    guard let start = highlight.superview else { return nil }
    return sequence(first: start, next: \.superview).prefix { $0 !== page && $0 !== root }
      .filter(\.clipsToBounds)
      .reduce(nil) { clip, view in
        let box = view.convert(view.bounds, to: page)
        return clip?.intersection(box) ?? box
      }
  }

  private func isBelowHighlight(_ id: UInt32, around end: UInt32) -> Bool {
    var current = end
    while current != noNode, current != highlight.container {
      if current == id { return true }
      current = parent(of: current)
    }
    return false
  }

  private func seatHighlight() {
    guard !highlight.isEmpty, let entry = entries[highlight.container == 0 ? top : highlight.container],
      let view = entry.view
    else {
      highlight.removeFromSuperview()
      return
    }
    let space = view.contentView
    let above = entry.painted.reversed().prefix { pins[$0] != nil }
      .compactMap { entries[$0]?.outer }.last { $0.superview === space }
    let siblings = space.subviews
    let end = above.flatMap { siblings.firstIndex(of: $0) } ?? siblings.endIndex
    if end == 0 || siblings[end - 1] !== highlight {
      if let above { space.insertSubview(highlight, belowSubview: above) } else { space.addSubview(highlight) }
    }
    let start = entry.node.id == top ? CGPoint(x: -entry.node.frame.minX, y: -entry.node.frame.minY) : .zero
    let origin = view.childFrame(CGRect(origin: start, size: .zero)).origin
    if highlight.frame.origin != origin { highlight.frame.origin = origin }
  }

  func restore(_ id: UInt32, at offset: CGPoint) {
    guard id != 0 else { return }
    transitions.scrolled()
    offsets[id] = offset
    if let view = entries[id]?.view { view.clipOffset = offset }
  }

  func scrolled(_ scroller: Scroller) {
    transitions.scrolled()
    guard !isBusy else { return }
    let id = scroller.nodeID
    let offset = scroller.contentOffset
    if id != 0 { offsets[id] = scroller.position }
    shapeProxies()
    if NodeView.backdrops.count > 0 {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      NodeView.flush()
      CATransaction.commit()
    }
    let previous = culled[id] ?? CGPoint(x: CGFloat.infinity, y: .infinity)
    let size = scroller.bounds.size
    guard abs(offset.x - previous.x) > size.width / 4 || abs(offset.y - previous.y) > size.height / 4,
      let entry = entries[id == 0 ? top : id], entry.view != nil
    else { return }
    culled[id] = offset
    begin()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    cull(entry)
    seatHighlight()
    compositor.reconcile(self)
    CATransaction.commit()
    isBusy = false
  }

  func scrollOffset(_ id: UInt32) -> CGPoint {
    scrolls[id] ?? .zero
  }

  func scroll(_ id: UInt32, to offset: CGPoint) {
    if offset == .zero { scrolls[id] = nil } else { scrolls[id] = offset }
    compositor.scrolled(id, renderer: self)
    guard !isBusy, !pins.isEmpty else { return }
    var moved: Array<Entry> = []
    for id in pins.keys {
      guard let entry = entries[id], entry.view != nil, entry.shift != shift(id) else { continue }
      moved.append(entry)
    }
    guard !moved.isEmpty else { return }
    begin()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    for entry in moved {
      if let view = entry.view { configure(entry, view) }
    }
    shapeProxies()
    NodeView.flush()
    CATransaction.commit()
    isBusy = false
  }

  private func shift(_ id: UInt32) -> CGPoint {
    pins[id]?.shift(scrolls) ?? .zero
  }

  func pin(_ id: UInt32?) {
    pinned = []
    var cursor = id
    while let current = cursor, current != noNode {
      pinned.insert(current)
      cursor = entries[current]?.node.parent
    }
  }

  func keep(_ ids: Set<UInt32>) {
    var next: Set<UInt32> = []
    for id in ids {
      var cursor: UInt32? = id
      while let current = cursor, current != noNode, next.insert(current).inserted {
        cursor = entries[current]?.node.parent
      }
    }
    guard next != kept else { return }
    kept = next
    recull()
  }

  func reveal(_ id: UInt32) {
    pin(id)
    recull()
  }

  private func recull() {
    guard let entry = entries[top] else { return }
    begin()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    cull(entry)
    seatHighlight()
    compositor.reconcile(self)
    CATransaction.commit()
    isBusy = false
  }

  func embed(_ id: UInt32) {
    guard let entry = entries[id], let view = entry.view else { return }
    embed(view, entry.node)
  }

  private func embed(_ view: NodeView, _ node: Node) {
    view.embed(
      owner.embedded(node.id), accent: node.accent.cgColor, isDark: node.isDark, fontSize: node.textStyle.size)
  }

  func attachSurface(_ id: UInt32) {
    guard let entry = entries[id], entry.view == nil else { return }
    begin()
    defer { isBusy = false }
    realize(entry)
  }

  func detachSurface(_ id: UInt32) {
    guard let entry = entries[id], entry.view != nil else { return }
    begin()
    defer { isBusy = false }
    unrealize(entry)
  }

  func layout(_ core: OpaquePointer) -> Data {
    var values: Array<Double> = []
    values.reserveCapacity(entries.count * 5)
    var rect: Array<Float> = [0, 0, 0, 0]
    for id in entries.keys where sn_core_rect(core, id, &rect) {
      values.append(contentsOf: [Double(id), Double(rect[0]), Double(rect[1]), Double(rect[2]), Double(rect[3])])
    }
    return values.withUnsafeBufferPointer { Data(buffer: $0) }
  }

  var stats: Dictionary<String, NSNumber> {
    var pooled = 0
    for pool in pools.values { pooled += pool.count }
    return [
      "nodes": NSNumber(value: entries.count),
      "realized": NSNumber(value: realized),
      "pooled": NSNumber(value: pooled),
      "compositorTracks": NSNumber(value: compositor.count),
      "images": NSNumber(value: images.count),
      "imageCacheBytes": NSNumber(value: images.cacheBytes),
      "imageCacheLimit": NSNumber(value: images.cacheLimit),
      "lastChanged": NSNumber(value: last.changed),
      "lastRemoved": NSNumber(value: last.removed),
      "lastConfigured": NSNumber(value: last.configured),
      "lastCoreMilliseconds": NSNumber(value: timing.core * 1000),
      "lastHostMilliseconds": NSNumber(value: timing.host * 1000),
    ]
  }

  private func refresh(_ entry: Entry) {
    let node = entry.node
    let data = entry.data?.raw
    if node.svg != entry.svg?.key {
      entry.svg = node.svg == 0 ? nil : SvgDrawing(sn_node_data_svg(data))
    }
    if node.pieces != entry.pieces.key {
      let (context, list) = node.pieces == 0 ? (0, []) : Piece.list(sn_node_data_pieces(data))
      entry.pieces = (node.pieces, context, list)
      if node.pieces == 0 { pieced.remove(node.id) } else { pieced.insert(node.id) }
    }
    if node.clip != entry.clip.key {
      entry.clip = (node.clip, node.clip == 0 ? nil : SvgDrawing.clip(sn_node_data_clip(data)))
    }
    if node.mask != entry.mask.key {
      entry.mask = (node.mask, node.mask == 0 ? nil : SvgDrawing.mask(sn_node_data_mask(data)))
    }
    guard node.effectsKey != entry.effects.key else { return }
    var effects =
      node.hasBoxEffects
      ? Effects(sn_node_data_paint(data), key: node.effectsKey, svg: entry.data.map { data in { data.filter($0, $1, &$2) } }) : .none
    effects.key = node.effectsKey
    effects.text = node.hasTextPaint ? TextPaint(sn_node_data_text_paint(data)) : nil
    entry.effects = effects
  }

  func refreshControls() {
    for entry in entries.values {
      if let view = entry.view, view.control != nil { configure(entry, view) }
    }
  }

  private func begin() {
    isBusy = true
    stamp += 1
    regions.removeAll(keepingCapacity: true)
    scale = root.traitCollection.displayScale
    tint = (
      owner.tintColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light)).cgColor,
      owner.tintColor.resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark)).cgColor
    )
  }

  private func source(_ entry: Entry) {
    let node = entry.node
    guard !node.image.isEmpty, !node.image.hasPrefix(snapshotScheme) else {
      images.remove(node.id)
      return
    }
    let url = imageURL(node.image)
    images.source(node.id, url: url, eager: entry.data?.attribute("loading")?.lowercased() != "lazy")
  }

  private func place(_ entry: Entry) {
    let shows = shows(entry)
    if let view = entry.view {
      if !shows {
        unrealize(entry)
      } else if view.kind != entry.node.kind || (view.clipper != nil) != entry.node.wantsClipper
        || entry.proxies.count != entry.node.proxies
      {
        unrealize(entry)
        realize(entry)
      } else {
        configure(entry, view)
      }
    } else if shows {
      realize(entry)
    }
  }

  private func shows(_ entry: Entry) -> Bool {
    let node = entry.node
    if node.parent == noNode {
      return node.id == top || node.tag == transitionRoot || owner.surfaceContainer(node.id) != nil
    }
    if node.kind == .scroller || pinned.contains(node.id) || kept.contains(node.id) { return true }
    let region = region(node.parent)
    let reach = max(
      entry.effects.shadows.map(\.reach).max() ?? 0,
      entry.effects.text?.reach(node.frame.size, baseline: node.baseline) ?? 0)
    let shift = shift(node.id)
    let frame = node.paintedFrame.offsetBy(dx: shift.x, dy: shift.y).insetBy(
      dx: -reach - node.outlineWidth, dy: -reach - node.outlineWidth)
    return frame.minX <= region.maxX && frame.maxX >= region.minX && frame.minY <= region.maxY
      && frame.maxY >= region.minY
  }

  private func region(_ id: UInt32) -> CGRect {
    if let found = regions[id] { return found }
    guard let entry = entries[id] else { return .null }
    let node = entry.node
    let found: CGRect =
      if node.parent == noNode, node.id != top {
        .infinite
      } else if node.parent == noNode {
        visible(root, inset: .zero, axes: node.scroll).offsetBy(dx: -node.frame.minX, dy: -node.frame.minY)
      } else if !CATransform3DIsIdentity(node.transform) {
        .infinite
      } else if let view = entry.view, let scroller = view.scroller {
        visible(scroller, inset: view.inset, axes: node.scroll)
      } else {
        region(node.parent).offsetBy(dx: -node.frame.minX - shift(id).x, dy: -node.frame.minY - shift(id).y)
      }
    regions[id] = found
    return found
  }

  private func visible(_ scroller: Scroller, inset: UIEdgeInsets, axes: UInt8) -> CGRect {
    let size = scroller.bounds.size
    let dx = axes & 1 != 0 ? size.width : 0
    let dy = axes & 2 != 0 ? size.height : 0
    let offset = scroller.position
    return CGRect(
      x: inset.left + offset.x - dx, y: inset.top + offset.y - dy, width: size.width + 2 * dx,
      height: size.height + 2 * dy)
  }

  private func cull(_ entry: Entry) {
    for id in entry.children {
      guard let child = entries[id] else { continue }
      let shows = shows(child)
      if child.view != nil {
        if shows { cull(child) } else { unrealize(child) }
      } else if shows {
        realize(child)
      }
    }
  }

  private func realize(_ entry: Entry) {
    let kind = entry.node.kind
    let view = pools[kind]?.popLast() ?? NodeView()
    view.kind = kind
    entry.view = view
    realized += 1
    configure(entry, view)
    insert(entry, view)
    for id in entry.children {
      guard let child = entries[id], child.view == nil, shows(child) else { continue }
      realize(child)
    }
  }

  private func unrealize(_ entry: Entry) {
    guard let view = entry.view else { return }
    for id in entry.children {
      if let child = entries[id], child.view != nil { unrealize(child) }
    }
    entry.view = nil
    realized -= 1
    regions[entry.node.id] = nil
    if let control = view.control, control.isFirstResponder { owner.resign(control) }
    view.embed(nil)
    view.clearPieces()
    view.removeFromSuperview()
    entry.proxies.first?.removeFromSuperview()
    entry.proxies = []
    proxied.remove(entry.node.id)
    if !entry.node.image.isEmpty { images.hide(entry.node.id) }
    guard view.kind.isReusable, view.scroller == nil, view.control == nil else { return }
    view.prepareForReuse()
    if pools[view.kind, default: []].count < 256 { pools[view.kind, default: []].append(view) }
  }

  private func configure(_ entry: Entry, _ view: NodeView) {
    let node = entry.node
    entry.stamp = stamp
    configured += 1
    entry.shift = shift(node.id)
    let frame = (entries[node.parent]?.view?.childFrame(node.frame) ?? node.frame).offsetBy(
      dx: entry.shift.x, dy: entry.shift.y)
    let owner = owner
    let data = entry.data
    let field =
      node.isTextControl
      ? FieldConfig(
        node, font: text.font(for: node.textStyle) as UIFont,
        placeholderFont: text.font(for: node.placeholderStyle) as UIFont, inForm: isInForm(entry),
        attribute: { data?.attribute($0) })
      : nil
    let value = node.isTextControl ? data?.attribute("value") ?? "" : nil
    var effects = entry.effects
    for index in effects.backgrounds.indices where effects.backgrounds[index].kind == 1 {
      placeBackground(&effects.backgrounds[index], for: node.id)
    }
    if let border = effects.borderImage, border.layer.kind == 1 {
      effects.borderImage = placeBorderImage(border, for: node.id)
    }
    view.pieces = entry.pieces.list
    view.pieceContext = entry.pieces.context
    view.clipPath = entry.clip.path
    view.maskImage = entry.mask.value
    view.update(
      node, effects: effects, frame: frame, scale: scale, tint: tint, text: text, field: field, value: value,
      owner: owner)
    embed(view, node)
    view.clipOffset = offsets[node.id] ?? .zero
    if let scroller = view.scroller, let offset = offsets[node.id] {
      let next = scroller.offset(for: offset)
      if next != scroller.contentOffset {
        let delegate = scroller.delegate
        scroller.delegate = nil
        scroller.contentOffset = next
        scroller.delegate = delegate
      }
    }
    accessibility(entry, view)
    if node.image.hasPrefix(snapshotScheme) {
      transitions.show(node.image, in: view)
    } else if !node.image.isEmpty {
      images.show(node.id, in: view, rect: node.drawnRect, scale: scale)
    }
    view.showSvg(node, scale: scale, text: text, load: { entry.svg ?? SvgDrawing(sn_node_data_svg(nil)) }, picture: { svgPicture($0, rect: $1, transform: $2, align: $3, for: node.id) })
    if node.id == top {
      root.update(content: node.contentSize, origin: node.scrollOrigin, axes: node.scroll, overscroll: node.overscroll)
    }
    NodeView.invalidate(from: view)
  }

  private func imageURL(_ source: String) -> URL? {
    let allowed = CharacterSet.urlQueryAllowed.union(CharacterSet(charactersIn: "#%"))
    let isData = source.prefix(5).lowercased() == "data:"
    let text = isData ? source.addingPercentEncoding(withAllowedCharacters: allowed) ?? source : source
    return URL(string: text, relativeTo: owner.baseURL).map { owner.bundled($0.absoluteURL) ?? $0.absoluteURL }
  }

  private func cssImageURL(_ source: String) -> URL? {
    if allowed[source] == nil {
      let isData = source.prefix(5).lowercased() == "data:"
      let href = isData ? source : URL(string: source, relativeTo: owner.baseURL)?.absoluteURL.absoluteString ?? source
      allowed[source] = owner.allowsLoad("img-src", href)
    }
    return allowed[source] == true ? imageURL(source) : nil
  }

  private func backgroundImage(_ source: String, for id: UInt32) -> CGImage? {
    guard let url = cssImageURL(source) else { return nil }
    switch images.background(url) {
    case .bitmap(let image):
      return image
    case .vector(let vector):
      let (image, isReady) = images.raster(vector, url: url, size: vector.natural, scale: scale)
      if !isReady { waiting[url, default: []].insert(id) }
      return image
    case nil:
      waiting[url, default: []].insert(id)
      return nil
    }
  }

  private func placeBackground(_ background: inout Background, for id: UInt32) {
    guard let url = cssImageURL(background.url) else { return }
    switch images.background(url) {
    case .bitmap(let upright):
      let image = background.raw.unoriented ? images.unoriented(url) ?? upright : upright
      background.place(image)
      owner.backgroundPainted(id, background.url, CGSize(width: image.width, height: image.height))
    case .vector(let vector):
      background.place(vector)
      owner.backgroundPainted(id, background.url, vector.natural)
      let (image, isReady) = images.raster(vector, url: url, size: background.tile.size, scale: scale)
      background.image = image
      if !isReady { waiting[url, default: []].insert(id) }
    case nil:
      waiting[url, default: []].insert(id)
    }
  }

  private func placeBorderImage(_ border: BorderImage, for id: UInt32) -> BorderImage {
    var border = border
    guard let url = cssImageURL(border.layer.url) else { return border }
    switch images.background(url) {
    case .bitmap(let upright):
      let image = border.layer.raw.unoriented ? images.unoriented(url) ?? upright : upright
      border.image = image
      border.natural = CGSize(width: image.width, height: image.height)
    case .vector(let vector):
      let (image, isReady) = images.raster(vector, url: url, size: vector.natural, scale: scale)
      border.image = image
      border.natural = vector.natural
      if !isReady { waiting[url, default: []].insert(id) }
    case nil:
      waiting[url, default: []].insert(id)
    }
    return border
  }

  private func svgPicture(
    _ source: String, rect: CGRect, transform: CGAffineTransform, align: UInt8, for id: UInt32
  ) -> SvgPicture? {
    if let url = cssImageURL(source), case .vector(let vector) = images.background(url) {
      let pixels = CGSize(
        width: rect.width * hypot(transform.a, transform.b) * scale,
        height: rect.height * hypot(transform.c, transform.d) * scale)
      let size = align == 0 ? vector.concrete(rect.size) : rect.size
      let (image, isReady) = images.raster(vector, url: url, size: size, pixels: pixels)
      if !isReady { waiting[url, default: []].insert(id) }
      return image.map { SvgPicture(image: $0, isVector: true) }
    }
    if let image = backgroundImage(source, for: id) { return SvgPicture(image: image, isVector: false) }
    guard let url = cssImageURL(source), images.didFail(url) else { return nil }
    return Images.broken.map { SvgPicture(image: $0, isVector: false) }
  }

  private func insert(_ entry: Entry, _ view: NodeView) {
    let node = entry.node
    let parent = entries[node.proxies > 0 ? node.layerParent : node.parent]
    let container =
      parent?.view?.contentView
      ?? (node.id == top
        ? root.content : node.tag == transitionRoot ? transitions.layer : owner.surfaceContainer(node.id))
    guard let container else { return }
    let outer = wrap(entry, view)
    defer { placeFilters(in: container) }
    guard let siblings = parent?.painted else {
      container.addSubview(outer)
      return
    }
    var position = node.index
    if position >= siblings.count || siblings[position] != node.id {
      position = siblings.firstIndex(of: node.id) ?? siblings.count
    }
    var before = position - 1
    var after = position + 1
    while before >= 0 || after < siblings.count {
      if after < siblings.count, let next = entries[siblings[after]]?.outer, next.superview === container {
        container.insertSubview(outer, belowSubview: next)
        return
      }
      if before >= 0, let previous = entries[siblings[before]]?.outer, previous.superview === container {
        container.insertSubview(outer, aboveSubview: previous)
        return
      }
      before -= 1
      after += 1
    }
    container.addSubview(outer)
  }

  private func wrap(_ entry: Entry, _ view: NodeView) -> UIView {
    let count = entry.node.proxies
    if entry.proxies.count != count {
      entry.proxies.first?.removeFromSuperview()
      entry.proxies = (0..<count).map { _ in ClipProxy() }
      for (above, below) in zip(entry.proxies, entry.proxies.dropFirst()) { above.content.addSubview(below) }
    }
    guard let inner = entry.proxies.last else { return view }
    if view.superview !== inner.content { inner.content.addSubview(view) }
    proxied.insert(entry.node.id)
    return entry.proxies[0]
  }

  private func order(_ id: UInt32) -> (Int, Int) {
    entries[id].map { ($0.node.paintOrder, $0.node.index) } ?? (0, 0)
  }

  private func shapeProxies() {
    guard !proxied.isEmpty else { return }
    let ordered = proxied.compactMap { entries[$0] }.sorted { $0.proxies.count < $1.proxies.count }
    for entry in ordered { shape(entry) }
  }

  private func shape(_ entry: Entry) {
    guard let outer = entry.proxies.first, outer.superview != nil else { return }
    var clippers: Array<NodeView> = []
    var id = entry.node.chain
    while clippers.count < entry.proxies.count, let clipper = entries[id], let view = clipper.view {
      clippers.append(view)
      id = clipper.node.chain
    }
    outer.isHidden = clippers.count < entry.proxies.count
    guard !outer.isHidden else { return }
    for (proxy, clipper) in zip(entry.proxies, clippers.reversed()) { clipper.shape(proxy) }
  }

  private func reorder(_ id: UInt32) {
    guard let parent = entries[id], let view = parent.view else { return }
    let container = view.contentView
    let wanted = parent.painted.compactMap { entries[$0]?.outer }.filter { $0.superview === container }
    let current = container.subviews.filter { $0 is NodeView || $0 is ClipProxy }
    if !wanted.elementsEqual(current, by: ===) {
      for child in wanted { container.bringSubviewToFront(child) }
    }
    placeFilters(in: container)
  }

  private func arrangePieces() {
    var containers: Array<UIView> = []
    for id in pieced {
      guard let container = entries[id]?.view?.superview, !containers.contains(where: { $0 === container }) else {
        continue
      }
      containers.append(container)
    }
    for container in containers {
      let members = container.subviews.compactMap { $0 as? NodeView }.filter { !$0.pieces.isEmpty }
      for context in Set(members.map(\.pieceContext)) {
        let items = members.filter { $0.pieceContext == context }
          .flatMap { view in
            view.pieces.enumerated().map { at, piece in
              (piece.order, at == 0 ? view.shownLayer : view.pieceLayers[at - 1], at == 0)
            }
          }
          .sorted { $0.0 < $1.0 }
        var previous: CALayer?
        for (_, layer, live) in items {
          if !live, let previous { container.layer.insertSublayer(layer, above: previous) }
          previous = layer
        }
      }
    }
  }

  private func placeFilters(in container: UIView) {
    guard NodeView.filtered > 0 else { return }
    for child in container.subviews { (child as? NodeView)?.placeFilter() }
  }

  private func accessibility(_ entry: Entry, _ view: NodeView) {
    let node = entry.node
    let isButton = node.tag == "button"
    let isToggle = [3, 4, 7, 8].contains(node.control)
    let isLabelPart = !isButton && !node.text.isEmpty && button(of: entry) != nil
    view.isAccessibilityElement =
      node.visible && (isButton || isToggle || (!isLabelPart && !node.text.isEmpty && !node.isTextControl))
    view.accessibilityLabel =
      isToggle
      ? entry.data?.attribute("aria-label")
      : isButton ? label(entry) : node.text.trimmingCharacters(in: .whitespacesAndNewlines)
    var traits: UIAccessibilityTraits = isButton || isToggle ? .button : node.text.isEmpty ? .none : .staticText
    if node.disabled, isButton || isToggle { traits.insert(.notEnabled) }
    if isToggle, node.checked { traits.insert(.selected) }
    view.accessibilityTraits = traits
  }

  private func button(of entry: Entry) -> UInt32? {
    var cursor: Entry? = entry
    while let current = cursor {
      if current.node.tag == "button" { return current.node.id }
      cursor = entries[current.node.parent]
    }
    return nil
  }

  private func isInForm(_ entry: Entry) -> Bool {
    var cursor = entries[entry.node.parent]
    while let current = cursor {
      if current.node.tag == "form" { return true }
      cursor = entries[current.node.parent]
    }
    return false
  }

  private func label(_ entry: Entry) -> String {
    var parts: Array<String> = []
    var stack = [entry]
    while let current = stack.popLast() {
      if !current.node.text.isEmpty, current.node.visible {
        parts.append(current.node.text.trimmingCharacters(in: .whitespacesAndNewlines))
      }
      stack.append(contentsOf: current.children.reversed().compactMap { entries[$0] })
    }
    return parts.joined(separator: " ")
  }
}
