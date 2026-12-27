import AVFoundation
import GameController
import OSLog
import NativiumCore
import NativiumEngine
import UIKit
import UIKit.UIGestureRecognizerSubclass

private let log = Logger(subsystem: "dev.nativium", category: "host")

private let measure: SnMeasure = { context, text, font in
  guard let context, let font else { return SnMeasured() }
  return Unmanaged<TextEngine>.fromOpaque(context).takeUnretainedValue().measure(text, font.pointee)
}

private let carets: SnCarets = { context, text, font, rtl, out, count in
  guard let context, let font, let out else { return }
  Unmanaged<TextEngine>.fromOpaque(context).takeUnretainedValue()
    .carets(text, font.pointee, rtl, UnsafeMutableBufferPointer(start: out, count: count))
}

final class CoreSide: @unchecked Sendable {
  let text = TextEngine()
  private var fontGeneration = UInt32(0)
  private let lock = NSLock()
  private var shown: Array<WebFace>?
  private var produced = 0.0

  func produce(_ core: OpaquePointer) -> OpaquePointer? {
    let start = CACurrentMediaTime()
    syncFonts(core)
    let commit = sn_core_commit(core, true, true)
    lock.withLock { produced = CACurrentMediaTime() - start }
    return commit
  }

  func syncFonts(_ core: OpaquePointer) {
    let faces = sn_core_font_faces(core)
    guard faces.generation != fontGeneration else { return }
    fontGeneration = faces.generation
    text.show(UnsafeBufferPointer(start: faces.faces, count: faces.count).map(WebFace.init))
    sn_core_invalidate_fonts(core)
    let all = text.all
    lock.withLock { shown = all }
  }

  func taken() -> (faces: Array<WebFace>?, seconds: Double) {
    lock.withLock {
      defer { shown = nil }
      return (shown, produced)
    }
  }
}

final class Answer<Value>: @unchecked Sendable {
  var value: Value?
}

@MainActor
@_spi(Dev) public final class NativiumView: UIView, SNEngineDelegate, TextControlOwner, UIScrollViewDelegate,
  UIGestureRecognizerDelegate
{
  public var onSend: ((String) -> Void)?
  public var onReload: (() -> Void)?
  public var onPrerender: ((URL) -> Void)?
  public var onCancelPrerender: ((URL) -> Void)?
  public private(set) var isPrerendering = false
  let baseURL: URL?
  let files: URL?
  public private(set) var url: URL?

  private var coreSide = CoreSide()
  let drawText = TextEngine()
  private let fonts: FontLoader
  private let stores: [Storage]
  let data: DataStore
  private var name: String {
    let device =
      UserDefaults.standard.string(forKey: "nativiumDevice") ?? ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"]
      ?? UIDevice.current.name
    return windowId == "main" ? device : "\(device) \(windowId)"
  }
  private let root = Scroller(nodeID: 0)
  private let touches = TouchRecognizer()
  private let grip = ResizeGrip()
  private let longPress = UILongPressGestureRecognizer()
  let selectionOverlay = TextSelectionOverlay()
  private let tapHighlightView = TapHighlightView()
  private var pendingTap: TapHighlight?
  let contentEditor = ContentEditor()
  private let edge = UIScreenEdgePanGestureRecognizer()
  private lazy var swipe = BackSwipe(owner: self) { [unowned self] animated in engine?.back(animated) ?? false }
  private let connections = Connections()
  private(set) var transport: Transport!
  private var renderer: Renderer!
  private lazy var modules = makeModules()
  private(set) lazy var accessibility = Accessibility(
    commit: { [unowned self] in if isEvaluated { render() } },
    engine: { [unowned self] in engine },
    later: { [unowned self] in later($0) },
    find: { [unowned self] from, key, forward in
      run { core in
        var name = key
        return name.withUTF8 { sn_core_a11y_find(core, from, SnStr(ptr: $0.baseAddress, len: $0.count), forward) }
      } ?? 0
    },
    control: { [unowned self] in renderer.view($0)?.control },
    keep: { [unowned self] in renderer.keep($0) },
    embedded: { [unowned self] in embedded($0) },
    container: { [unowned self] surface in surface == noNode ? self : surfaceContainer(surface) })
  private var sweep: FrameProbe?
  private var core: OpaquePointer
  private var staleCaptures: Set<UInt32> = []
  private let embeddedSurfaces = NSMapTable<NSNumber, NativeSurface>.strongToWeakObjects()
  private var snaps: Dictionary<UInt32, Snap> = [:]
  private var engine: SNEngine? {
    didSet { inspector.engine = engine }
  }
  nonisolated let inspector = Inspector()
  private var script: (data: Data, sourceURL: String)?
  private var isEvaluated = false
  private var isDrawn = false
  private var reported: Dictionary<UInt32, CGPoint> = [:]
  private var settling: Set<UInt32> = []
  private var env: SnEnv?
  private var fontScale: Float?
  private var reducedMotion: Bool?
  private var pressed: UInt32?
  private var lastTouch = CGPoint.zero
  private var touchStart = CGPoint.zero
  private var focusedControl: (any TextControl)?
  private var history: (control: any TextControl, kind: String)?
  private var pendingFocus: UInt32?
  private var isProgrammatic = false
  private var keyboardInset: CGFloat = 0
  private var keyboardOverlap: CGFloat = 0
  private var keyboardAnimation: (duration: Double, curve: UInt) = (0, 7)
  private var keyboardMode: UInt8?
  private var resizedByKeyboard: CGFloat = 0
  private var isCovered = true
  private var wanted: Array<WebFace> = []
  let storageOrigin: String
  let windowId: String

  public init(
    origin: String = Bundle.main.bundleIdentifier ?? "app", baseURL: URL? = nil, url: URL? = nil, files: URL? = nil,
    window: String = "main"
  ) {
    CrashMonitor.begin()
    Backups.excludeCookies()
    _ = CookieCopy.shared
    storageOrigin = origin
    windowId = window
    stores = [Storage.of(origin: origin), Storage.engine(origin: origin)]
    data = DataStore.of(origin: "\(origin) data")
    BackgroundSync.pages += 1
    self.baseURL = baseURL
    self.url = url ?? baseURL
    self.files = files
    fonts = FontLoader(base: baseURL)
    core = sn_core_new(Unmanaged.passUnretained(coreSide.text).toOpaque(), measure, carets)
    super.init(frame: .zero)
    AppleColors.apply(to: core)
    coreSide.text.thread = SNEngine.javaScriptThread
    coreSide.text.want = { [weak self] face in DispatchQueue.main.async { self?.want(face) } }
    drawText.want = { [weak self] face in self?.want(face) }
    CanvasText.install()
    fonts.local = { [weak self] url in self?.bundled(url) }
    fonts.decode = { [weak self] data in self?.decodeFont(data) ?? Data() }
    fonts.onLoad = { [weak self] in self?.fontsLoaded() }
    fonts.onStatus = { [weak self] face in self?.fontStatus(face) }
    fonts.allows = { [weak self] directive, url in self?.allowsLoad(directive, url) ?? true }
    renderer = Renderer(owner: self, root: root, text: drawText)
    renderer.images.deliver = { [weak self] results in self?.engine?.images(results) }
    backgroundColor = .white
    isMultipleTouchEnabled = false
    root.delegate = self
    addSubview(root)
    addSubview(renderer.transitions.layer)
    addSubview(tapHighlightView)
    touches.onBegan = { [weak self] point in self?.pressed = self?.press(at: point) }
    touches.onPencil = { [weak self] in
      guard let self, !self.hasPencil else { return }
      self.hasPencil = true
      self.syncEnv()
    }
    touches.onMoved = { [weak self] point in
      guard let self, let target = pressed else { return }
      move(target, to: point)
    }
    touches.onEnded = { [weak self] point in
      guard let self, let target = pressed else { return }
      pressed = nil
      release(target, at: point)
    }
    addGestureRecognizer(touches)
    grip.owner = self
    addSubview(contentEditor)
    addSubview(selectionOverlay)
    selectionOverlay.module = { [unowned self] in modules.instance(EditorHost.self) }
    contentEditor.module = selectionOverlay.module
    selectionOverlay.presenter = { [unowned self] in presenter() }
    touches.ignores = { [unowned self] touch in selectionOverlay.handle(at: touch.location(in: selectionOverlay)) != nil }
    longPress.cancelsTouchesInView = false
    longPress.delegate = self
    longPress.addTarget(self, action: #selector(longPressed(_:)))
    addGestureRecognizer(longPress)
    edge.edges = .left
    edge.addTarget(self, action: #selector(edgeSwiped(_:)))
    addGestureRecognizer(edge)
    engine = makeEngine()
    registerForTraitChanges([
      UITraitUserInterfaceStyle.self, UITraitPreferredContentSizeCategory.self, UITraitDisplayScale.self,
    ]) {
      (view: NativiumView, _: UITraitCollection) in view.syncEnv()
    }
    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(keyboardChanged(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil
    )
    center.addObserver(
      self, selector: #selector(keyboardChanged(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
    center.addObserver(
      self, selector: #selector(didEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
    center.addObserver(
      self, selector: #selector(willEnterForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
    center.addObserver(
      self, selector: #selector(flushStorage), name: UIApplication.willTerminateNotification, object: nil)
    center.addObserver(
      self, selector: #selector(memoryWarning), name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
    for name in [
      UIAccessibility.reduceMotionStatusDidChangeNotification,
      UIAccessibility.darkerSystemColorsStatusDidChangeNotification,
      UIAccessibility.reduceTransparencyStatusDidChangeNotification,
      UIAccessibility.invertColorsStatusDidChangeNotification,
      AVPlayer.eligibleForHDRPlaybackDidChangeNotification,
      .GCMouseDidConnect,
      .GCMouseDidDisconnect,
    ] {
      center.addObserver(self, selector: #selector(accessibilityChanged), name: name, object: nil)
    }
    center.addObserver(self, selector: #selector(willUndo(_:)), name: .NSUndoManagerWillUndoChange, object: nil)
    center.addObserver(self, selector: #selector(willRedo(_:)), name: .NSUndoManagerWillRedoChange, object: nil)
    center.addObserver(self, selector: #selector(didChangeHistory(_:)), name: .NSUndoManagerDidUndoChange, object: nil)
    center.addObserver(self, selector: #selector(didChangeHistory(_:)), name: .NSUndoManagerDidRedoChange, object: nil)
  }

  @objc private func memoryWarning() { engine?.purge() }

  @objc private func willUndo(_ notification: Notification) { willChangeHistory(notification, "undo") }

  @objc private func willRedo(_ notification: Notification) { willChangeHistory(notification, "redo") }

  private func willChangeHistory(_ notification: Notification, _ kind: String) {
    guard let control = focusedControl, let manager = notification.object as? UndoManager, manager === control.undoManager
    else { return }
    history = (control, kind)
    control.isSilent = true
  }

  @objc private func didChangeHistory(_ notification: Notification) {
    guard case let (control, kind)? = history,
      notification.object as? UndoManager === control.undoManager
    else { return }
    history = nil
    control.isSilent = false
    guard let engine else { return }
    #if DEBUG
      if FieldLink.planted == "undo" {
        textControlDidChange(control)
        return
      }
    #endif
    control.send { engine.history(control.nodeID, kind: kind, from: $0, to: $1, answer: $2) }
  }

  private var hasPencil = false

  @objc private func accessibilityChanged() {
    syncEnv()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) is not supported")
  }

  isolated deinit {
    BackgroundSync.pages -= 1
    let connections = connections
    closePage { connections.invalidate() }
  }

  private func makeModules() -> NativeModules {
    NativeModules(page: NativePage(origin: storageOrigin, windowId: windowId, data: data))
  }

  private func closePage(_ finished: @escaping () -> Void = {}) {
    let modules = modules
    let transport: Transport = transport
    modules.leave()
    transport.leave()
    engine?.close(
      stopped: { transport.stop() },
      finished: {
        transport.finish()
        modules.close()
        finished()
      })
    engine = nil
  }

  private func makeEngine() -> SNEngine {
    IntlFacts.install(files: files)
    transport = Transport(connections)
    transport.local = { [weak self] url, method in self?.route(url, method: method) }
    let engine = SNEngine(
      core: core, name: name, baseURL: baseURL?.absoluteString ?? "", url: url?.absoluteString ?? "",
      files: files?.path ?? "", requests: transport, delegate: self)
    engine.produce = { [coreSide] core in coreSide.produce(core) }
    transport.engine = engine
    modules.attach(engine, to: self)
    if isPrerendering { engine.markPrerendering() }
    return engine
  }

  public func prerender() {
    isPrerendering = true
    engine?.markPrerendering()
  }

  public func activate() {
    guard isPrerendering else { return }
    isPrerendering = false
    engine?.activate()
  }

  nonisolated func route(_ url: URL, method: String) -> LocalRoute? {
    guard files != nil, let baseURL, url.scheme == baseURL.scheme, url.host == baseURL.host, url.port == baseURL.port
    else { return nil }
    if method == "GET" || method == "HEAD", let file = bundled(url) { return .file(file) }
    let isServed = !(baseURL.scheme == "https" && baseURL.host == "localhost" && baseURL.port == nil)
    return isServed ? nil : .missing
  }

  nonisolated func bundled(_ url: URL) -> URL? {
    guard let files, let baseURL, url.scheme == baseURL.scheme, url.host == baseURL.host, url.port == baseURL.port
    else { return nil }
    let file = files.appending(path: String(url.path.drop { $0 == "/" }))
    var isDirectory: ObjCBool = false
    guard file.standardized.path.hasPrefix(files.standardized.path),
      FileManager.default.fileExists(atPath: file.path, isDirectory: &isDirectory), !isDirectory.boolValue
    else { return nil }
    return file
  }

  public func load(_ script: Data, sourceURL: String) {
    self.script = (script, sourceURL)
    evaluateIfReady()
  }

  public func reset() {
    if let focusedControl { programmatic { _ = focusedControl.resignFirstResponder() } }
    contentEditor.end()
    sweep?.stop()
    sweep = nil
    closePage()
    modules = makeModules()
    coreSide = CoreSide()
    coreSide.text.thread = SNEngine.javaScriptThread
    coreSide.text.want = { [weak self] face in DispatchQueue.main.async { self?.want(face) } }
    core = sn_core_new(Unmanaged.passUnretained(coreSide.text).toOpaque(), measure, carets)
    AppleColors.apply(to: core)
    engine = makeEngine()
    renderer.reset()
    accessibility.reset()
    drawText.show([])
    reported = [:]
    keyboardMode = nil
    env = nil
    pressed = nil
    pendingFocus = nil
    snaps = [:]
    settling = []
    staleCaptures = []
    wanted = []
    script = nil
    isEvaluated = false
    root.contentOffset = root.offset(for: .zero)
    syncEnv()
  }

  public func receive(_ text: String) {
    if text.contains("\"op\":\"answer\"") {
      answerDialog(text)
      return
    }
    engine?.receive(text)
  }

  private func answerDialog(_ text: String) {
    guard let message = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
      let id = message["id"] as? Int
    else { return }
    let args = message["args"] as? [String] ?? []
    var reply: [String: Any] = ["channel": "result", "id": id]
    if let open = openDialog {
      if args.first == "accept" {
        let typed = args.count > 1 ? args[1] : open.controller.textFields?.first?.text ?? ""
        open.state.answer = open.kind == 2 ? typed : ""
      }
      open.state.isAnswered = true
      open.controller.dismiss(animated: false)
      reply["value"] = ["answered": args.first ?? ""]
    } else {
      reply["error"] = "no dialog is open"
    }
    guard let data = try? JSONSerialization.data(withJSONObject: reply) else { return }
    engineSend(String(decoding: data, as: UTF8.self))
  }

  override public func layoutSubviews() {
    super.layoutSubviews()
    if swipe.layout() { return }
    let stage = self.stage
    let origin = CGPoint(x: -stage.minX, y: -stage.minY)
    if bounds.origin != origin { bounds.origin = origin }
    let frame = CGRect(origin: .zero, size: stage.size)
    for view in [root, renderer.transitions.layer, selectionOverlay, tapHighlightView, contentEditor] as Array<UIView>
    where view.frame != frame {
      view.frame = frame
    }
    syncEnv()
    evaluateIfReady()
  }

  override public func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    updateInsets()
    if isCovered { syncEnv() } else { setNeedsLayout() }
  }

  private var stage: CGRect {
    let full = CGRect(origin: .zero, size: bounds.size)
    return isCovered ? full : full.inset(by: safeAreaInsets)
  }

  private var scriptSpan = (-1, -1)

  private func evaluateIfReady() {
    guard !isEvaluated, let script, bounds.width > 0, bounds.height > 0 else { return }
    isEvaluated = true
    syncEnv()
    let started = Self.sinceLaunch()
    let sourceURL = script.sourceURL
    engine?.evaluate(script.data, sourceURL: sourceURL) { [weak self] ok in
      if !ok { log.error("evaluating \(sourceURL, privacy: .public) failed") }
      self?.scriptSpan = (started, Self.sinceLaunch())
    }
  }

  private func syncEnv() {
    let size = stage.size
    guard size.width > 0, size.height > 0 else { return }
    let safe = safeAreaInsets
    let next = SnEnv(
      width: Float(size.width),
      height: Float(size.height - resizedByKeyboard),
      font_scale: fontScale ?? Self.scale(of: traitCollection.preferredContentSizeCategory),
      dark: traitCollection.userInterfaceStyle == .dark,
      hover: false,
      coarse_pointer: true,
      any_hover: !GCMouse.mice().isEmpty,
      any_fine_pointer: hasPencil || !GCMouse.mice().isEmpty,
      reduced_motion: reducedMotion ?? UIAccessibility.isReduceMotionEnabled,
      more_contrast: UIAccessibility.isDarkerSystemColorsEnabled,
      reduced_transparency: UIAccessibility.isReduceTransparencyEnabled,
      inverted_colors: UIAccessibility.isInvertColorsEnabled,
      high_dynamic_range: AVPlayer.eligibleForHDRPlayback,
      safe_area: (Float(safe.top), Float(safe.right), Float(safe.bottom), Float(safe.left)),
      scale: Float(traitCollection.displayScale))
    guard env.map({ !$0.matches(next) }) ?? true else { return }
    let isResize = env.map { $0.width != next.width || $0.height != next.height } ?? false
    let scale = max(traitCollection.displayScale, 1)
    let contentSize = Self.category(for: next.font_scale)
    drawText.scale = scale
    drawText.contentSize = contentSize
    let previous = env?.scale
    env = next
    later { [coreSide] core in
      coreSide.text.scale = scale
      coreSide.text.contentSize = contentSize
      sn_core_set_env(core, next)
    }
    if let previous, previous != next.scale { modules.instance(SystemHost.self)?.emitScaled(Double(next.scale)) }
    engine?.setScreen(width: Double(bounds.width), height: Double(bounds.height))
    engine?.setViewport(width: Double(next.width), height: Double(next.height))
    guard isEvaluated else { return }
    render()
    engine?.environmentChanged(isResize)
  }

  private static func scale(of category: UIContentSizeCategory) -> Float {
    let traits = UITraitCollection(preferredContentSizeCategory: category)
    return Float(UIFontMetrics.default.scaledValue(for: 100, compatibleWith: traits) / 100)
  }

  private static let categories: Array<(category: UIContentSizeCategory, scale: Float)> = [
    UIContentSizeCategory.extraSmall, .small, .medium, .large, .extraLarge, .extraExtraLarge, .extraExtraExtraLarge,
    .accessibilityMedium, .accessibilityLarge, .accessibilityExtraLarge, .accessibilityExtraExtraLarge,
    .accessibilityExtraExtraExtraLarge,
  ].map { ($0, scale(of: $0)) }

  static func category(for scale: Float) -> UIContentSizeCategory {
    categories.min { abs($0.scale - scale) < abs($1.scale - scale) }?.category ?? .large
  }

  func svgImage(_ id: UInt32, size: CGSize) -> UIImage? {
    let (width, height) = (Float(size.width), Float(size.height))
    guard
      let drawing = run({ core -> SvgDrawing? in
        guard let image = sn_core_svg_image(core, id, width, height) else { return nil }
        defer { sn_svg_image_free(image) }
        return SvgDrawing(sn_svg_image_svg(image))
      }) ?? nil
    else { return nil }
    return drawing.image(size: size)
  }

  func setImage(_ source: String, _ image: CGImage) {
    let (width, height) = (image.width, image.height)
    var pixels = Array<UInt8>(repeating: 0, count: width * height * 4)
    let drawn = pixels.withUnsafeMutableBytes { buffer in
      guard let space = CGColorSpace(name: CGColorSpace.sRGB),
        let context = CGContext(
          data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
          space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      else { return false }
      context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
      return true
    }
    let drawnPixels = pixels
    later { core in
      var source = source
      source.withUTF8 { url in
        drawnPixels.withUnsafeBufferPointer { data in
          sn_core_set_image(
            core, SnStr(ptr: url.baseAddress, len: url.count), UInt32(width), UInt32(height),
            drawn ? data.baseAddress : nil)
        }
      }
    }
    scheduleRender()
  }

  func setImageData(_ source: String, _ data: Data) {
    later { core in
      var source = source
      source.withUTF8 { url in
        data.withUnsafeBytes { bytes in
          sn_core_set_image_data(
            core, SnStr(ptr: url.baseAddress, len: url.count), bytes.baseAddress?.assumingMemoryBound(to: UInt8.self),
            bytes.count)
        }
      }
    }
    scheduleRender()
  }

  private func decodeFont(_ data: Data) -> Data {
    data.withUnsafeBytes { bytes in
      let decoded = sn_decode_font(bytes.baseAddress?.assumingMemoryBound(to: UInt8.self), bytes.count)
      guard let pointer = decoded.ptr, decoded.len > 0 else { return Data() }
      return Data(bytes: pointer, count: decoded.len)
    }
  }

  private func fontsLoaded() {
    drawText.reset()
    later { [coreSide] core in
      coreSide.text.reset()
      sn_core_invalidate_fonts(core)
    }
    guard isEvaluated else { return }
    render()
    renderer.refreshControls()
    engine?.fontsChanged()
  }

  private func fontStatus(_ face: WebFace) {
    let (index, status) = (UInt32(face.index), face.status)
    later { core in sn_core_set_font_status(core, index, status) }
    guard face.status == 1 else { return }
    DispatchQueue.main.async { [weak self] in self?.engine?.fontsChanged() }
  }


  private func want(_ face: WebFace) {
    if wanted.isEmpty { scheduleRender() }
    wanted.append(face)
  }

  private func loadWanted() -> Bool {
    guard !wanted.isEmpty else { return false }
    let faces = wanted
    wanted = []
    for face in faces { fonts.load(face) }
    return true
  }

  private func render() {
    engine?.render()
  }

  private func later(_ block: @escaping @Sendable (OpaquePointer) -> Void) {
    engine?.later(block)
  }

  private func run<Value>(_ body: @escaping @Sendable (OpaquePointer) -> Value) -> Value? {
    guard let engine else { return nil }
    let answer = Answer<Value>()
    engine.now { core in answer.value = body(core) }
    return answer.value
  }

  private func apply(_ commit: OpaquePointer) {
    defer { sn_commit_free(commit) }
    let (faces, produced) = coreSide.taken()
    if let faces { drawText.show(faces) }
    let changes = sn_commit_changes(commit)
    let stale = sn_commit_stale_captures(commit)
    if let base = stale.ptr { staleCaptures.formUnion(UnsafeBufferPointer(start: base, count: stale.len)) }
    let maskImages = String(sn_commit_wanted_images(commit))
    let applied = CACurrentMediaTime()
    CATransaction.begin()
    renderer.transitions.damage(changes, renderer: renderer)
    let canvas = renderer.apply(commit)
    renderer.transitions.damage(changes, renderer: renderer)
    if !maskImages.isEmpty { renderer.want(maskImages) }
    renderer.compositor.sync(sn_commit_tracks(commit), lag: engine?.frameLag ?? 0, renderer: renderer)
    CATransaction.commit()
    renderer.timing = (produced, CACurrentMediaTime() - applied)
    if canvas, let html = renderer.node(0) {
      let body = renderer.node(renderer.body)
      let fill = [html.background, body?.background].compactMap { $0 }.first { $0.a > 0 }
      let dark = SnColor(r: 18 / 255, g: 18 / 255, b: 18 / 255, a: 1)
      let base = html.isDark ? dark : SnColor(r: 1, g: 1, b: 1, a: 1)
      let canvas = fill ?? base
      backgroundColor = UIColor(snColor: canvas)
      let blend = { (top: Float, bottom: Float) in top * canvas.a + bottom * (1 - canvas.a) }
      let isDark = SnColor(r: blend(canvas.r, base.r), g: blend(canvas.g, base.g), b: blend(canvas.b, base.b), a: 1).luminance <= 0.5
      if let controller = hostController as? NativiumHostController, controller.isCanvasDark != isDark {
        controller.isCanvasDark = isDark
        controller.setNeedsStatusBarAppearanceUpdate()
      }
    }
    renderer.highlight(commit)
    selectionOverlay.alpha = renderer.highlight.isHidden ? 0 : 1
    selectionOverlay.clip = renderer.highlightClip(in: self)
    accessibility.take(commit)
    syncViewportMeta(commit)
    for index in 0..<sn_commit_scroll_count(commit) {
      var id: UInt32 = 0
      var offset: Array<Float> = [0, 0]
      sn_commit_scroll(commit, index, &id, &offset)
      applyScroll(id, x: Double(offset[0]), y: Double(offset[1]))
    }
    for index in 0..<sn_commit_snap_count(commit) {
      var id: UInt32 = 0
      let snap = sn_commit_snap(commit, index, &id)
      snaps[id] = snap.map(Snap.init)
    }
    if let id = pendingFocus, let control = renderer.view(id)?.control {
      pendingFocus = nil
      if !focusKeepingSelection(control), control.isFirstResponder { textControlDidChangeSelection(control) }
    }
    for surface in embeddedSurfaces.objectEnumerator()?.allObjects ?? [] { (surface as? NativeSurface)?.rendered() }
    modules.frame()
    if loadWanted() { render() }
    accessibility.refresh()
    renderer.transitions.refresh(renderer: renderer, stale: staleCaptures)
    staleCaptures.removeAll()
    swipe.didApply()
    if !isDrawn, renderer.entries.count > 3 {
      isDrawn = true
      DispatchQueue.main.async { [self] in
        let (started, ended) = scriptSpan
        log.notice("first frame \(Self.sinceLaunch(), privacy: .public) ms, script \(started, privacy: .public) to \(ended, privacy: .public) ms")
      }
    }
  }

  private func scrollDidEnd(_ scroller: Scroller) {
    engine?.scrollEnded(scroller.nodeID)
    if renderer.scrollEnded(scroller) { render() }
  }

  func allowsLoad(_ directive: String, _ url: String) -> Bool {
    engine?.allowsLoad(directive, url: url) ?? true
  }

  func backgroundPainted(_ id: UInt32, _ source: String, _ natural: CGSize) {
    let (width, height, now) = (Float(natural.width), Float(natural.height), CACurrentMediaTime() * 1000)
    later { core in
      var source = source
      source.withUTF8 { url in
        sn_core_background(core, id, SnStr(ptr: url.baseAddress, len: url.count), width, height, now)
      }
    }
  }

  func scheduleRender() {
    DispatchQueue.main.async { [weak self] in
      guard let self, isEvaluated else { return }
      render()
    }
  }

  func surfaceContainer(_ id: UInt32) -> UIView? {
    embeddedSurfaces.object(forKey: NSNumber(value: id))
  }

  func surface(for id: UInt32) -> NativeSurface {
    if let found = embeddedSurfaces.object(forKey: NSNumber(value: id)) { return found }
    let created = NativeSurface(surface: id, owner: self, isEmbedded: true)
    embeddedSurfaces.setObject(created, forKey: NSNumber(value: id))
    return created
  }

  func setSurface(_ id: UInt32, width: CGFloat, insets: Array<Float>?) {
    let laid = Float(width)
    later { core in
      if let insets {
        insets.withUnsafeBufferPointer { sn_core_set_surface(core, id, laid, $0.baseAddress) }
      } else {
        sn_core_set_surface(core, id, laid, nil)
      }
    }
  }

  func size(_ id: UInt32) -> CGSize? {
    renderer.node(id)?.frame.size
  }

  func attachSurface(_ id: UInt32) {
    renderer.attachSurface(id)
  }

  func detachSurface(_ id: UInt32) {
    renderer.detachSurface(id)
  }

  func background(_ id: UInt32) -> UIColor? {
    guard let color = renderer.node(id)?.background, color.a > 0 else { return nil }
    return UIColor(snColor: color)
  }

  func nodeView(_ id: UInt32) -> NodeView? {
    renderer.view(id)
  }

  func parentNode(of id: UInt32) -> UInt32 {
    renderer.parent(of: id)
  }

  func placeMenuButton(_ button: UIButton, anchor: UInt32) -> Bool {
    guard let view = renderer.view(anchor), view.window != nil else { return false }
    if button.superview !== self { addSubview(button) }
    button.frame = view.convert(view.bounds, to: self)
    return true
  }

  func hit(at point: CGPoint, surface: UInt32) -> UInt32 {
    let (x, y) = (Float(point.x), Float(point.y))
    return run { core in
      surface == noNode ? sn_core_hit_test(core, x, y) : sn_core_hit_test_surface(core, surface, x, y)
    } ?? noNode
  }

  func allowsPan(at point: CGPoint, along delta: CGPoint) -> Bool {
    let id = hit(at: point, surface: noNode)
    guard id != noNode else { return true }
    let needed: UInt8 =
      switch (abs(delta.x) > abs(delta.y), delta.x > 0, delta.y > 0) {
      case _ where delta == .zero: 15
      case (true, true, _): 1
      case (true, false, _): 2
      case (false, _, true): 4
      case (false, _, false): 8
      }
    return (run { core in sn_core_touch_action(core, id) } ?? 15) & needed != 0
  }

  func hitView(at point: CGPoint, surface: UInt32) -> UIView? {
    if !grip.isDragging, isResizer(at: point, surface: surface),
      let space = surface == noNode ? self : surfaceContainer(surface)
    {
      grip.surface = surface
      if grip.superview !== space { space.addSubview(grip) }
      return grip
    }
    let target = hit(at: point, surface: surface)
    var id = target
    while id != noNode {
      if let view = renderer.view(id) {
        if id == target, let embedded = view.embedded, !embedded.isHidden {
          return embedded.hitTest(convert(point, to: embedded), with: nil) ?? embedded
        }
        if id == target, let control = view.control, control.isUsable { return control }
        if let scroller = view.scroller { return scroller }
      }
      id = renderer.parent(of: id)
    }
    return nil
  }

  override public func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    guard isEvaluated, self.point(inside: point, with: event) else { return super.hitTest(point, with: event) }
    if let handle = selectionOverlay.handle(at: point) { return handle }
    return hitView(at: point, surface: noNode) ?? root
  }

  func press(at point: CGPoint, surface: UInt32 = noNode) -> UInt32 {
    let target = hit(at: point, surface: surface)
    pendingTap = target == noNode ? nil : run { core in TapHighlight(sn_core_tap_highlight(core, target)) } ?? nil
    later { core in sn_core_press(core, target) }
    lastTouch = point
    touchStart = point
    if target != noNode { engine?.dispatch(target, type: "pointerdown", x: point.x, y: point.y) }
    render()
    return target
  }

  func move(_ target: UInt32, to point: CGPoint) {
    guard target != noNode, point != lastTouch else { return }
    lastTouch = point
    engine?.dispatch(target, type: "pointermove", x: point.x, y: point.y)
    render()
  }

  func release(_ target: UInt32, at point: CGPoint?, surface: UInt32 = noNode) {
    later { core in sn_core_press(core, noNode) }
    let at = point ?? lastTouch
    if target != noNode {
      engine?.dispatch(target, type: point == nil ? "pointercancel" : "pointerup", x: at.x, y: at.y)
    }
    render()
    let highlight = pendingTap
    pendingTap = nil
    guard target != noNode, let point, hypot(point.x - touchStart.x, point.y - touchStart.y) <= tapSlop,
      hit(at: point, surface: surface) == target
    else { return }
    if let highlight { tapHighlightView.flash(highlight) }
    engine?.dispatch(target, type: "click", x: point.x, y: point.y)
  }

  func isResizer(at point: CGPoint, surface: UInt32) -> Bool {
    let (x, y) = (Float(point.x), Float(point.y))
    return run { core in sn_core_resizer_at(core, surface, x, y) != noNode } ?? false
  }

  func beginResize(at point: CGPoint, surface: UInt32) -> UInt32 {
    let (x, y) = (Float(point.x), Float(point.y))
    return run { core in sn_core_resize_begin(core, surface, x, y) } ?? noNode
  }

  func resize(_ target: UInt32, to point: CGPoint) {
    engine?.resize(target, x: Float(point.x), y: Float(point.y))
    render()
  }

  func tapResizer(at point: CGPoint, surface: UInt32) {
    let target = hit(at: point, surface: surface)
    guard target != noNode else { return }
    engine?.dispatch(target, type: "click", x: point.x, y: point.y)
    render()
    if let control = renderer.view(target)?.control, control.isUsable, !control.isFirstResponder {
      _ = control.becomeFirstResponder()
    }
  }

  func resign(_ control: any TextControl) {
    programmatic { _ = control.resignFirstResponder() }
  }

  private func programmatic(_ body: () -> Void) {
    let was = isProgrammatic
    isProgrammatic = true
    body()
    isProgrammatic = was
  }

  private func scroller(for id: UInt32) -> Scroller? {
    renderer.scroller(id)
  }

  private func updateInsets() {
    let safe = isCovered ? safeAreaInsets : .zero
    root.contentInset.bottom = keyboardInset
    root.verticalScrollIndicatorInsets = UIEdgeInsets(
      top: safe.top, left: 0, bottom: max(safe.bottom, keyboardInset), right: 0)
    root.horizontalScrollIndicatorInsets = UIEdgeInsets(
      top: 0, left: safe.left, bottom: max(safe.bottom, keyboardInset), right: safe.right)
  }

  private func revealFocused() {
    guard let control = focusedControl, keyboardInset > 0, control.isDescendant(of: root) else { return }
    let rect = control.convert(control.bounds, to: root)
    let margin: CGFloat = 8
    let safe = isCovered ? safeAreaInsets : .zero
    let top = safe.top
    let bottom = root.bounds.height - max(keyboardInset, safe.bottom)
    var y = root.contentOffset.y
    if rect.maxY + margin > y + bottom { y = rect.maxY + margin - bottom }
    if rect.minY - margin < y + top { y = rect.minY - margin - top }
    let target = root.clamp(CGPoint(x: root.contentOffset.x, y: y))
    if target != root.contentOffset { root.contentOffset = target }
  }

  @objc private func keyboardChanged(_ notification: Notification) {
    guard let info = notification.userInfo else { return }
    var overlap: CGFloat = 0
    if notification.name != UIResponder.keyboardWillHideNotification,
      let end = (info[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
    {
      let frame = convert(end, from: nil)
      let visible = CGRect(origin: .zero, size: stage.size)
      if frame.intersects(visible) { overlap = max(0, visible.maxY - frame.minY) }
    }
    guard overlap != keyboardOverlap else { return }
    keyboardOverlap = overlap
    keyboardAnimation = (
      info[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25,
      info[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt ?? 7
    )
    applyKeyboard()
  }

  private func applyKeyboard() {
    let resized = keyboardMode == 1 ? keyboardOverlap : 0
    if resized != resizedByKeyboard {
      resizedByKeyboard = resized
      syncEnv()
    }
    engine?.keyboard(Double(keyboardOverlap))
    let inset = keyboardMode == 2 ? 0 : keyboardOverlap
    let (duration, curve) = keyboardAnimation
    UIView.animate(withDuration: duration, delay: 0, options: UIView.AnimationOptions(rawValue: curve << 16)) {
      self.keyboardInset = inset
      self.updateInsets()
      if inset > 0 { self.revealFocused() }
    }
  }

  private func syncViewportMeta(_ commit: OpaquePointer) {
    let covered = sn_commit_viewport_fit(commit) == 2
    if covered != isCovered {
      isCovered = covered
      updateInsets()
      setNeedsLayout()
    }
    let mode = sn_commit_keyboard_mode(commit)
    guard mode != keyboardMode else { return }
    keyboardMode = mode
    guard keyboardOverlap > 0 else { return }
    keyboardAnimation = (0, 7)
    DispatchQueue.main.async { self.applyKeyboard() }
  }

  @objc private func flushStorage() {
    for store in stores { store.flush() }
    CookieCopy.shared.save()
  }

  private static func saveState() {
    BackgroundSync.schedule()
    Restoration.save()
  }

  @objc private func didEnterBackground() {
    flushStorage()
    Self.saveState()
    guard let engine else { return }
    let task = BackgroundTask(named: "dev.nativium.storage")
    engine.visibility(true) { [stores, data] in
      for store in stores { store.flush() }
      DispatchQueue.main.async {
        Self.saveState()
        DispatchQueue.main.asyncAfter(deadline: .now() + transactionGrace) {
          data.settled { DispatchQueue.main.async { task.end() } }
        }
      }
    }
  }

  @objc private func willEnterForeground() {
    engine?.visibility(false) {}
  }

  @objc private func edgeSwiped(_ pan: UIScreenEdgePanGestureRecognizer) {
    switch pan.state {
    case .began:
      if let target = pressed {
        pressed = nil
        release(target, at: nil)
      }
      _ = swipe.begin()
    case .changed:
      swipe.move(pan.translation(in: self).x)
    case .ended where swipe.isActive:
      swipe.end(velocity: pan.velocity(in: self).x)
    case .ended:
      guard swipe.action == .close,
        pan.translation(in: self).x > bounds.width / 3 || pan.velocity(in: self).x > 500
      else { return }
      engine?.postBack()
    case .cancelled, .failed:
      swipe.cancel()
    default:
      break
    }
  }

  func textControlDidChange(_ control: any TextControl) {
    guard let engine else { return }
    let isFocused = control.isFirstResponder
    control.send { engine.edit(control.nodeID, from: $0, to: $1, focused: isFocused, answer: $2) }
  }

  func textControlDidReturn(_ control: any TextControl) {
    guard let engine else { return }
    control.ask { engine.returned(control.nodeID, answer: $0) }
  }

  func textControlShouldReturn(_ control: any TextControl) -> Bool {
    engine?.key(control.nodeID, key: "Enter") ?? true
  }

  func textControlShouldPaste(_ control: any TextControl) -> Bool {
    engine?.action(control.nodeID, name: "paste", value: Clipboard.pasteValue()) ?? true
  }

  func textControlDidChangeSelection(_ control: any TextControl) {
    guard let engine, let forms = modules.instance(FormsHost.self) else { return }
    control.send { _, next, answer in
      let (anchor, focus) = forms.ends(next.selection, of: control.nodeID)
      engine.selected(
        control.nodeID, anchor: anchor, focus: focus, length: (next.text as NSString).length, answer: answer)
    }
  }

  func textControlDidBeginEditing(_ control: any TextControl) {
    focusedControl = control
    renderer.pin(control.nodeID)
    if !isProgrammatic { engine?.focused(Int32(control.nodeID)) }
    UIView.animate(withDuration: 0.25) { self.revealFocused() }
  }

  func textControlDidEndEditing(_ control: any TextControl) {
    if focusedControl === control {
      focusedControl = nil
      renderer.pin(nil)
    }
    if !isProgrammatic { engine?.focused(-1) }
  }

  public func scrollViewDidScroll(_ scrollView: UIScrollView) {
    guard let scroller = scrollView as? Scroller else { return }
    let offset = scroller.position
    setScroll(scroller.nodeID, x: offset.x, y: offset.y)
    renderer.scrolled(scroller)
    modules.frame()
    let position = reportable(scroller)
    guard reported[scroller.nodeID] != position else { return }
    reported[scroller.nodeID] = position
    engine?.scrolled(scroller.nodeID, x: position.x, y: position.y)
  }

  public func scrollViewWillEndDragging(
    _ scrollView: UIScrollView, withVelocity velocity: CGPoint, targetContentOffset: UnsafeMutablePointer<CGPoint>
  ) {
    guard let scroller = scrollView as? Scroller else { return }
    let position = scroller.position
    let fling = CGPoint(
      x: targetContentOffset.pointee.x - scroller.contentOffset.x,
      y: targetContentOffset.pointee.y - scroller.contentOffset.y)
    guard let landing = snaps[scroller.nodeID]?.land(at: position, fling: fling) else { return }
    let (id, areas) = (scroller.nodeID, landing.areas)
    later { core in sn_core_snapped(core, id, areas) }
    let target = scroller.offset(for: landing.target)
    guard velocity == .zero else {
      targetContentOffset.pointee = target
      return
    }
    targetContentOffset.pointee = scroller.contentOffset
    guard target != scroller.contentOffset else { return }
    settling.insert(scroller.nodeID)
    DispatchQueue.main.async { scroller.setContentOffset(target, animated: true) }
  }

  public func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    guard let scroller = scrollView as? Scroller else { return }
    settling.remove(scroller.nodeID)
    if renderer.scrollBegan(scroller) { selectionOverlay.alpha = 0 }
  }

  public func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
    guard let scroller = scrollView as? Scroller, !decelerate, !settling.contains(scroller.nodeID) else { return }
    scrollDidEnd(scroller)
  }

  public func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) {
    guard let scroller = scrollView as? Scroller else { return }
    scrollDidEnd(scroller)
  }

  public func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
    guard let scroller = scrollView as? Scroller, settling.remove(scroller.nodeID) != nil else { return }
    scrollDidEnd(scroller)
  }

  private func reportable(_ scroller: Scroller) -> CGPoint {
    let offset = scroller.contentOffset
    let limit = CGPoint(
      x: max(0, scroller.contentSize.width - scroller.bounds.width),
      y: max(0, scroller.contentSize.height - scroller.bounds.height))
    return CGPoint(
      x: min(max(0, offset.x), limit.x) - scroller.origin.x, y: min(max(0, offset.y), limit.y) - scroller.origin.y)
  }

  public func engineApply(_ commit: OpaquePointer, from page: SNEngine) {
    #if DEBUG
      assert(page === engine || FieldLink.planted == "page", "a frame arrived from a page that's gone")
    #endif
    apply(commit)
  }

  private static func sinceLaunch() -> Int {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var name = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    guard sysctl(&name, 4, &info, &size, nil, 0) == 0 else { return -1 }
    let start = info.kp_proc.p_un.__p_starttime
    let started = Double(start.tv_sec) * 1000 + Double(start.tv_usec) / 1000
    return Int((Date().timeIntervalSince1970 * 1000 - started).rounded())
  }

  public func engineLayout() -> Data {
    var layout = Data()
    engine?.borrow { core in layout = renderer.layout(core) }
    return layout
  }

  nonisolated public func engineRequestSync(
    _ method: String, url: String, headers: Array<Array<String>>, body: Data?, timeout: Double, credentials: Bool
  ) -> Array<Any> {
    Transport.requestSync(
      method, url: url, headers: headers, body: body, timeout: timeout, credentials: credentials,
      local: URL(string: url).flatMap { route($0, method: method) })
  }

  func editorBlurred() {
    contentEditor.end()
    if window != nil, focusedControl == nil { _ = becomeFirstResponder() }
  }

  var hostController: UIViewController? {
    var responder = next
    while let current = responder {
      if let controller = current as? UIViewController { return controller }
      responder = current.next
    }
    return nil
  }

  func presenter() -> UIViewController? {
    var top = window?.rootViewController ?? hostController?.presentedViewController
    while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
    return top
  }

  func textControl(_ node: UInt32) -> (any TextControl)? {
    renderer.view(node)?.control
  }

  var visibleSize: CGSize {
    let size = stage.size
    return CGSize(width: size.width, height: size.height - max(keyboardInset, isCovered ? safeAreaInsets.bottom : 0))
  }

  var displayScale: Double {
    Double(env?.scale ?? Float(traitCollection.displayScale))
  }

  @objc private func longPressed(_ gesture: UILongPressGestureRecognizer) {
    guard gesture.state == .began else { return }
    let point = gesture.location(in: self)
    guard let editor = modules.instance(EditorHost.self) else { return }
    let press = Press(x: point.x, y: point.y, claimed: claimsContextMenu(at: point))
    editor.nativeUnanswered { editor.emitPress(press) }
  }

  public func gestureRecognizer(
    _ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool {
    gestureRecognizer === longPress
  }

  public func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    !(touch.view is ResizeGrip)
  }

  override public func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    guard gestureRecognizer === edge else { return super.gestureRecognizerShouldBegin(gestureRecognizer) }
    return swipe.action != .none
  }

  public func engineLoadFont(_ index: UInt32) {
    engine?.borrow { core in coreSide.syncFonts(core) }
    let all = coreSide.text.all
    guard Int(index) < all.count else { return }
    fonts.load(all[Int(index)])
  }

  public func engineStats() -> Dictionary<String, NSNumber> {
    renderer.stats.merging(accessibility.stats) { first, _ in first }
  }

  public func engineSweep(
    _ target: UInt32, dy: Double, duration: Double, completion: @escaping (Dictionary<String, NSNumber>) -> Void
  ) {
    guard let scroller = scroller(for: target) else {
      completion([:])
      return
    }
    sweep?.stop()
    sweep = FrameProbe(scroller: scroller, dy: dy, duration: duration / 1000) { [weak self] result in
      guard let self else { return }
      sweep = nil
      completion(result.merging(engineStats()) { first, _ in first })
    }
  }

  private func claimsContextMenu(at point: CGPoint) -> Bool {
    var view = hitTest(point, with: nil)
    while let current = view {
      if !(current is UIControl) {
        for case let interaction as UIContextMenuInteraction in current.interactions {
          let location = convert(point, to: current)
          if interaction.delegate?.contextMenuInteraction(interaction, configurationForMenuAtLocation: location) != nil {
            return true
          }
        }
      }
      if current === self { break }
      view = current.superview
    }
    return false
  }

  public func engineReader() -> String {
    accessibility.readerJSON()
  }

  override public var isAccessibilityElement: Bool {
    get { false }
    set {}
  }

  override public var accessibilityElements: Array<Any>? {
    get { accessibility.list(noNode) }
    set {}
  }

  override public var canBecomeFirstResponder: Bool { true }

  private let noKeyboard = UIView()

  override public var inputView: UIView? { noKeyboard }

  override public var keyCommands: Array<UIKeyCommand>? {
    [UIKeyModifierFlags(), .shift].map { flags in
      let command = UIKeyCommand(input: "\t", modifierFlags: flags, action: #selector(tabKey(_:)))
      command.wantsPriorityOverSystemBehavior = true
      return command
    }
  }

  override public func didMoveToWindow() {
    super.didMoveToWindow()
    if let screen = window?.windowScene?.screen { Images.budget(for: screen) }
    if window != nil, focusedControl == nil, !contentEditor.isEditing { _ = becomeFirstResponder() }
  }

  @objc private func tabKey(_ command: UIKeyCommand) {
    let modifiers: Int32 = command.modifierFlags.contains(.shift) ? 1 : 0
    engine?.postKey("Tab", key: "Tab", down: true, modifiers: modifiers)
    engine?.postKey("Tab", key: "Tab", down: false, modifiers: modifiers)
    if focusedControl == nil, !contentEditor.isEditing, !isFirstResponder { _ = becomeFirstResponder() }
  }

  private var isCapsLocked = false

  public func enginePress(_ keys: String, held: Bool) {
    let codes = keys.split(separator: "+").map(String.init)
    guard let main = codes.last else { return }
    let modifierCodes = codes.dropLast()
    if main == "CapsLock" { isCapsLocked.toggle() }
    var modifiers: Int32 = isCapsLocked ? 16 : 0
    func send(_ code: String, down: Bool, repeat isRepeat: Bool = false) {
      let isUpper = modifiers & 1 != 0 || (code.hasPrefix("Key") && modifiers & 16 != 0)
      let key = HardwareKeys.typedKey(code, isShift: isUpper)
      _ = engine?.hardwareKey(code, key: key, down: down, modifiers: modifiers, repeat: isRepeat)
    }
    for code in modifierCodes {
      modifiers |= HardwareKeys.held[code] ?? 0
      send(code, down: true)
    }
    send(main, down: true)
    if held { send(main, down: true, repeat: true) }
    send(main, down: false)
    for code in modifierCodes.reversed() {
      modifiers &= ~(HardwareKeys.held[code] ?? 0)
      send(code, down: false)
    }
    if focusedControl == nil, !contentEditor.isEditing, !isFirstResponder { _ = becomeFirstResponder() }
  }

  private var routedPresses: Dictionary<ObjectIdentifier, Bool> = [:]

  func routeKey(_ press: UIPress, down: Bool) -> Bool {
    guard let key = press.key else { return false }
    let id = ObjectIdentifier(press)
    let (code, name, modifiers) = HardwareKeys.event(key)
    guard down else {
      guard let isHandled = routedPresses.removeValue(forKey: id) else { return false }
      engine?.postKey(code, key: name, down: false, modifiers: modifiers)
      return isHandled
    }
    guard routedPresses[id] == nil else { return false }
    routedPresses[id] = false
    let isHandled = engine?.hardwareKey(code, key: name, down: true, modifiers: modifiers, repeat: false) ?? false
    routedPresses[id] = isHandled
    return isHandled
  }

  override public func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    let rest = presses.filter { !routeKey($0, down: true) }
    if !rest.isEmpty { super.pressesBegan(rest, with: event) }
  }

  override public func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    let rest = presses.filter { !routeKey($0, down: false) }
    if !rest.isEmpty { super.pressesEnded(rest, with: event) }
  }

  override public func pressesCancelled(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
    let rest = presses.filter { !routeKey($0, down: false) }
    if !rest.isEmpty { super.pressesCancelled(rest, with: event) }
  }

  public func engineSnapshot(_ request: String) {
    renderer.transitions.request(request, renderer: renderer)
  }

  private var printTitle = ""

  public func engineBeginPrint(scope: UInt32, title: String) {
    let paper = printPaper()
    var margins = Array(repeating: Float(96 / 2.54), count: 4)
    printTitle = title
    engine?.borrow { core in sn_core_begin_print(core, Float(paper.width), Float(paper.height), &margins, scope) }
  }

  public func engineLoadLazyImages() {
    renderer.images.startAll()
  }

  public func engineEndPrint() {
    var ended: PrintJob?
    engine?.borrow { core in
      ended = printJob(core)
      sn_core_end_print(core)
    }
    scheduleRender()
    guard let job = ended else { return }
    let title = printTitle
    Task { @MainActor in
      let deadline = Date().addingTimeInterval(10)
      while Date() < deadline {
        job.printer.showImages()
        if job.printer.images.isSettled { break }
        try? await Task.sleep(for: .milliseconds(50))
      }
      job.target.layoutIfNeeded()
      let info = UIPrintInfo(dictionary: nil)
      info.jobName = title
      info.outputType = .general
      let controller = UIPrintInteractionController.shared
      controller.printInfo = info
      controller.printingItem = job.pdf()
      controller.present(animated: true)
    }
  }

  private struct PrintJob {
    let printer: Renderer
    let target: UIView
    let origin: CGPoint
    let pages: Array<Array<CGFloat>>
    let repeated: Array<UInt32>
    let margins: Array<(page: Int, line: CTLine, origin: CGPoint, color: CGColor?)>

    @MainActor func pdf() -> Data {
      let first = pages[0]
      let points = 72.0 / 96.0
      let bounds = CGRect(x: 0, y: 0, width: first[1] * points, height: first[2] * points)
      return UIGraphicsPDFRenderer(bounds: bounds).pdfData { context in
        for (index, page) in pages.enumerated() {
          context.beginPage(withBounds: CGRect(x: 0, y: 0, width: page[1] * points, height: page[2] * points), pageInfo: [:])
          let canvas = context.cgContext
          canvas.scaleBy(x: points, y: points)
          canvas.clip(to: CGRect(x: 0, y: 0, width: page[1], height: page[2]))
          canvas.saveGState()
          canvas.translateBy(x: origin.x, y: origin.y - page[0])
          target.layer.render(in: canvas)
          canvas.restoreGState()
          for margin in margins where margin.page == index {
            guard let color = margin.color else { continue }
            canvas.saveGState()
            canvas.setFillColor(color)
            canvas.translateBy(x: margin.origin.x, y: margin.origin.y)
            canvas.scaleBy(x: 1, y: -1)
            canvas.textPosition = .zero
            CTLineDraw(margin.line, canvas)
            canvas.restoreGState()
          }
          guard page[0] > first[0] else { continue }
          for id in repeated {
            guard let view = printer.view(id) else { continue }
            let frame = view.convert(view.bounds, to: target)
            canvas.saveGState()
            canvas.translateBy(x: origin.x + frame.minX, y: origin.y + frame.minY - first[0])
            view.layer.render(in: canvas)
            canvas.restoreGState()
          }
        }
      }
    }
  }

  private func printJob(_ core: OpaquePointer) -> PrintJob? {
    let geometry = sn_core_page_geometry(core)
    let values = UnsafeBufferPointer(start: geometry.ptr, count: geometry.len).map { CGFloat($0) }
    let pages = stride(from: 0, to: values.count - 6, by: 7).map { Array(values[$0 ..< $0 + 7]) }
    guard let first = pages.first, let last = pages.last else { return nil }
    let repeats = sn_core_page_repeats(core)
    let repeated = Array(UnsafeBufferPointer(start: repeats.ptr, count: repeats.len))
    let root = sn_core_print_root(core)
    let placed = sn_core_page_margins(core)
    let margins = UnsafeBufferPointer(start: placed.ptr, count: placed.len).map { margin in
      (
        page: Int(margin.page), line: drawText.line(String(margin.text), style: TextStyle(margin.font)),
        origin: CGPoint(x: CGFloat(margin.x), y: CGFloat(margin.baseline)), color: margin.color.cgColor
      )
    }
    let sheet = Scroller(nodeID: 0)
    sheet.frame = CGRect(x: 0, y: 0, width: pages.map { $0[1] }.max() ?? first[1], height: last[0] + last[2])
    let printer = Renderer(owner: self, root: sheet, text: drawText)
    if let commit = sn_core_print_commit(core) {
      _ = printer.apply(commit)
      sn_commit_free(commit)
    }
    sheet.layoutIfNeeded()
    guard root.node != UInt32.max else {
      return PrintJob(
        printer: printer, target: sheet, origin: .zero, pages: pages, repeated: repeated, margins: margins)
    }
    guard let target = printer.view(root.node) else { return nil }
    return PrintJob(
      printer: printer, target: target, origin: CGPoint(x: CGFloat(root.x), y: CGFloat(root.y)), pages: pages,
      repeated: repeated, margins: margins)
  }

  private func printPaper() -> CGSize {
    let letter: Set<String> = ["US", "CA", "MX", "PH", "CL", "CO", "VE", "PR"]
    if let region = Locale.current.region?.identifier, letter.contains(region) {
      return CGSize(width: 816, height: 1056)
    }
    return CGSize(width: 210 / 25.4 * 96, height: 297 / 25.4 * 96)
  }

  public func engineScreenshot() -> String {
    let format = UIGraphicsImageRendererFormat(for: traitCollection)
    format.preferredRange = .standard
    let png = UIGraphicsImageRenderer(bounds: bounds, format: format).pngData { context in
      if let window, window.rootViewController?.presentedViewController != nil {
        let origin = convert(CGPoint.zero, to: window)
        let frame = CGRect(origin: CGPoint(x: -origin.x, y: -origin.y), size: window.bounds.size)
        let windows = (window.windowScene?.windows ?? [window]).filter { !$0.isHidden }
        for each in windows.sorted(by: { $0.windowLevel < $1.windowLevel }) {
          _ = each.drawHierarchy(in: frame, afterScreenUpdates: true)
        }
      } else if window == nil || !drawHierarchy(in: bounds, afterScreenUpdates: true) {
        layer.render(in: context.cgContext)
      }
    }
    return png.base64EncodedString()
  }

  func embed(_ node: UInt32) {
    renderer.embed(node)
  }

  func embedded(_ node: UInt32) -> UIView? {
    modules.view(for: node)
  }

  public func engineMeasure(_ node: UInt32, width: Float, height: Float, known: Bool, fontSize: Float) -> CGSize {
    measureEmbedded(node, width: width, height: height, isWidthKnown: known, fontSize: fontSize)
      ?? CGSize(width: -1, height: -1)
  }

  func measureEmbedded(_ node: UInt32, width: Float, height: Float, isWidthKnown: Bool, fontSize: Float) -> CGSize? {
    guard let view = modules.view(for: node) else { return nil }
    NodeView.scaleText(of: view, to: CGFloat(fontSize))
    view.updateTraitsIfNeeded()
    let proposal = CGSize(
      width: width.isFinite ? CGFloat(width) : .infinity, height: height.isFinite ? CGFloat(height) : .infinity)
    if let sizing = view as? NativeSizing { return sizing.nativeSize(fitting: proposal) }
    return view.systemLayoutSizeFitting(
      CGSize(width: width.isFinite ? CGFloat(width) : 0, height: 0),
      withHorizontalFittingPriority: isWidthKnown ? .required : .fittingSizeLevel,
      verticalFittingPriority: .fittingSizeLevel)
  }

  public func engineTap(x: Double, y: Double, surface: UInt32) {
    let point = CGPoint(x: x, y: y)
    let space: UIView? = surface == noNode ? self : surfaceContainer(surface)
    if SNTouches.isAvailable, renderer.view(hit(at: point, surface: surface))?.embedded != nil, let space,
      let window = space.window
    {
      let at = space.convert(point, to: window)
      SNTouches.send(.began, at: at, in: window)
      SNTouches.send(.ended, at: at, in: window)
      return
    }
    let target = press(at: point, surface: surface)
    release(target, at: point, surface: surface)
    if let control = renderer.view(target)?.control, control.isUsable, !control.isFirstResponder {
      _ = control.becomeFirstResponder()
    }
  }

  func scroller(at point: CGPoint, along delta: CGPoint) -> Scroller? {
    var found: Scroller?
    func visit(_ view: UIView) {
      for child in view.subviews where !child.isHidden {
        let local = child.convert(point, from: self)
        let inside = child.bounds.contains(local)
        if let scroller = child as? Scroller, inside, scroller.isScrollEnabled,
          delta.x != 0 && scroller.contentSize.width > scroller.bounds.width
            || delta.y != 0 && scroller.contentSize.height > scroller.bounds.height
        {
          found = scroller
        }
        if inside || !child.clipsToBounds { visit(child) }
      }
    }
    visit(self)
    return found
  }

  public func engineDrag(x: Double, y: Double, toX: Double, toY: Double, duration: Double, surface: UInt32) {
    let drag = Drag(
      view: self, from: CGPoint(x: x, y: y), to: CGPoint(x: toX, y: toY), steps: max(2, Int(duration / 16)),
      surface: surface)
    drag.send(drag.from, .began)
    drag.timer = Timer.scheduledTimer(withTimeInterval: duration / 1000 / Double(drag.steps), repeats: true) { _ in
      MainActor.assumeIsolated { drag.advance() }
    }
  }

  public func engineSetEnv(_ env: Dictionary<String, NSNumber>) {
    if let reduced = env["reducedMotion"]?.boolValue {
      reducedMotion = reduced
    }
    if let dark = env["dark"]?.boolValue {
      overrideUserInterfaceStyle = dark ? .dark : .light
    }
    if let scale = env["fontScale"]?.floatValue {
      fontScale = scale
      traitOverrides.preferredContentSizeCategory = Self.category(for: scale)
    }
    updateTraitsIfNeeded()
    syncEnv()
  }

  public func engineSend(_ text: String) {
    onSend?(text)
  }

  public func navigate(to url: URL) {
    if engineReload(url.absoluteString) { engineLeave() }
  }

  private func sameOrigin(_ url: String) -> URL? {
    guard let next = URL(string: url, relativeTo: baseURL)?.absoluteURL,
      baseURL.map({ $0.scheme == next.scheme && $0.host == next.host && $0.port == next.port }) ?? true
    else { return nil }
    return next
  }

  public func engineReload(_ url: String?) -> Bool {
    if let url {
      guard let next = sameOrigin(url) else { return false }
      self.url = next
    }
    return true
  }

  public func engineLeave() {
    DispatchQueue.main.async { [weak self] in self?.onReload?() }
  }

  public func enginePrerender(_ url: String) {
    guard let next = sameOrigin(url) else { return }
    DispatchQueue.main.async { [weak self] in self?.onPrerender?(next) }
  }

  public func engineCancelPrerender(_ url: String) {
    guard let next = sameOrigin(url) else { return }
    DispatchQueue.main.async { [weak self] in self?.onCancelPrerender?(next) }
  }

  public func engineCookie(_ url: String) -> String {
    Transport.cookie(for: url)
  }

  public func engineCookieList(_ url: String) -> String {
    Transport.cookieList(for: url)
  }

  public func engineSetCookie(_ cookie: String, url: String) {
    Transport.setCookie(cookie, for: url)
  }

  private var openDialog: (controller: UIAlertController, state: DialogState, kind: Int)?

  public func engineDialog(_ kind: Int, message: String, value: String, title: String) -> Array<String>? {
    guard !isPrerendering, let presenter = presenter() else { return [] }
    guard presenter.presentedViewController == nil, !presenter.isBeingPresented, !presenter.isBeingDismissed,
      presenter.viewIfLoaded?.window != nil
    else { return nil }
    let strings = Bundle(for: UIApplication.self)
    let controller = UIAlertController(title: title.isEmpty ? nil : title, message: message, preferredStyle: .alert)
    let state = DialogState()
    if kind == 2 {
      controller.addTextField { field in field.text = value }
    }
    if kind != 0 {
      controller.addAction(
        UIAlertAction(title: strings.localizedString(forKey: "Cancel", value: "Cancel", table: nil), style: .cancel) { _ in
          state.isAnswered = true
        })
    }
    controller.addAction(
      UIAlertAction(title: strings.localizedString(forKey: "OK", value: "OK", table: nil), style: .default) { [weak controller] _ in
        state.answer = kind == 2 ? controller?.textFields?.first?.text ?? "" : ""
        state.isAnswered = true
      })
    presenter.present(controller, animated: !UIAccessibility.isReduceMotionEnabled)
    openDialog = (controller, state, kind)
    defer { openDialog = nil }
    while !state.isAnswered, controller.presentingViewController != nil || controller.isBeingPresented {
      _ = CFRunLoopRunInMode(.defaultMode, 0.1, true)
    }
    return state.answer.map { [$0] } ?? []
  }

  public func engineSetHistory(step: Int32, action: Int32) {
    swipe.report(step: step, action: action)
  }

  public func engineOpenURL(_ url: String) {
    guard let target = URL(string: url) else { return }
    UIApplication.shared.open(target)
  }

  public func engineFocus(_ target: UInt32) -> SNFieldText? {
    if renderer.view(target) == nil, renderer.node(target) != nil { renderer.reveal(target) }
    guard let control = renderer.view(target)?.control else {
      pendingFocus = target
      return nil
    }
    pendingFocus = nil
    guard !control.isFirstResponder else { return nil }
    let hadCaret = focusKeepingSelection(control)
    return hadCaret || !control.isFirstResponder ? nil : control.current
  }

  private func focusKeepingSelection(_ control: any TextControl) -> Bool {
    let kept = modules.instance(FormsHost.self)?.selection(of: control.nodeID)
    let wasSilent = control.isSilent
    control.isSilent = true
    programmatic { _ = control.becomeFirstResponder() }
    control.isSilent = wasSilent
    control.remember()
    guard let kept else { return false }
    control.select(kept)
    return true
  }

  public func engineBlur(_ target: UInt32) {
    if pendingFocus == target { pendingFocus = nil }
    guard let control = renderer.view(target)?.control, control.isFirstResponder else { return }
    programmatic { _ = control.resignFirstResponder() }
    if window != nil, !contentEditor.isEditing { _ = becomeFirstResponder() }
  }

  private func applyScroll(_ target: UInt32, x: Double, y: Double) {
    guard let scroller = scroller(for: target) else {
      renderer.restore(target, at: CGPoint(x: x, y: y))
      renderer.scroll(target, to: CGPoint(x: x, y: y))
      return
    }
    let next = scroller.offset(for: CGPoint(x: x, y: y))
    if next != scroller.contentOffset { scroller.setContentOffset(next, animated: false) }
  }

  public func engineScrollBy(_ target: UInt32, dx: Double, dy: Double) {
    guard let scroller = scroller(for: target) else { return }
    let current = scroller.contentOffset
    let next = scroller.clamp(CGPoint(x: current.x + dx, y: current.y + dy))
    if next != current { scroller.setContentOffset(next, animated: false) }
    let position = reportable(scroller)
    reported[target] = position
    setScroll(target, x: next.x - scroller.origin.x, y: next.y - scroller.origin.y)
    engine?.scrolledNow(target, x: position.x, y: position.y)
  }

  private func setScroll(_ target: UInt32, x: Double, y: Double) {
    renderer.scroll(target, to: CGPoint(x: x, y: y))
    engine?.setScroll(target, x: x, y: y)
  }

  private var typingTarget: (any UIView & UITextInput)? {
    focusedControl ?? (contentEditor.isEditing ? contentEditor : nil)
  }

  public func engineKeys(_ steps: Array<String>, gap milliseconds: Double, planted: String) {
    #if DEBUG
      FieldLink.planted = planted
    #endif
    for (index, step) in steps.enumerated() {
      DispatchQueue.main.asyncAfter(deadline: .now() + Double(index) * milliseconds / 1000) { [weak self] in
        self?.press(step)
      }
    }
  }

  public func engineField() -> String? {
    guard let target = typingTarget, let all = target.textRange(from: target.beginningOfDocument, to: target.endOfDocument),
      let selection = target.selectedTextRange
    else { return nil }
    let start = target.offset(from: target.beginningOfDocument, to: selection.start)
    let end = target.offset(from: target.beginningOfDocument, to: selection.end)
    return "\(start),\(end),\(target.text(in: all) ?? "")"
  }

  private func press(_ step: String) {
    guard let colon = step.firstIndex(of: ":") else { return }
    let value = String(step[step.index(after: colon)...])
    if step[..<colon] == "hold" {
      Thread.sleep(forTimeInterval: (Double(value) ?? 0) / 1000)
      render()
      return
    }
    guard let target = typingTarget else { return }
    let insert = { if let control = target as? any TextControl { control.insert(value) } else { target.insertText(value) } }
    switch step[..<colon] {
    case "insert": insert()
    case "delete": target.deleteBackward()
    case "enter": if let control = target as? any TextControl { control.pressReturn() } else { target.insertText("\n") }
    case "paste": target.paste(nil)
    case "undo": target.undoManager?.undo()
    case "mark": target.setMarkedText(value, selectedRange: NSRange(location: (value as NSString).length, length: 0))
    case "unmark": target.unmarkText()
    case "caret":
      guard let at = target.position(from: target.beginningOfDocument, offset: Int(value) ?? 0) else { return }
      target.selectedTextRange = target.textRange(from: at, to: at)
    case "correct":
      guard let caret = target.selectedTextRange?.end,
        let from = target.position(from: caret, offset: -(value as NSString).length),
        let range = target.textRange(from: from, to: caret)
      else { return }
      target.replace(range, withText: value)
    case "hardware":
      if engine?.hardwareKey("", key: value, down: true, modifiers: 0, repeat: false) != true { insert() }
      _ = engine?.hardwareKey("", key: value, down: false, modifiers: 0, repeat: false)
    default: break
    }
  }

  public func engineType(_ target: UInt32, text: String, marked: Array<String>) {
    if let frame = renderer.view(target)?.embedded as? SnFrameView {
      frame.insert(text)
      return
    }
    guard let control = renderer.view(target)?.control, control.isUsable else { return }
    if !control.isFirstResponder { _ = control.becomeFirstResponder() }
    if !marked.isEmpty {
      control.compose(text, marked: marked)
      return
    }
    for (index, part) in text.split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
      if index > 0 { control.pressReturn() }
      if !part.isEmpty { control.insert(String(part)) }
    }
  }

  public func engineStorageLoad(_ scope: Int) -> Any {
    do { return try stores[scope].load() } catch { return Self.named(error) }
  }

  public func engineStorageSet(_ key: String, value: String?, scope: Int) {
    stores[scope].set(key, value: value)
  }

  public func engineStorageSwap(_ key: String, from: String?, to: String?, scope: Int) -> Any {
    do { return try stores[scope].swap(key, from: from, to: to) } catch { return Self.named(error) }
  }

  private static func named(_ error: Error) -> NSError {
    let error = StorageHost.error(error)
    return NSError(domain: error.name, code: 0, userInfo: [NSLocalizedDescriptionKey: error.message])
  }

  public func engineStorageVersion(_ scope: Int) -> Double {
    stores[scope].version
  }

  public func engineStorageClear(_ scope: Int) {
    stores[scope].clear()
  }
}

private let tapSlop: CGFloat = 10

private let transactionGrace = 1.0

@MainActor
final class BackgroundTask {
  private var id = UIBackgroundTaskIdentifier.invalid

  init(named name: String) {
    id = UIApplication.shared.beginBackgroundTask(withName: name) { self.end() }
  }

  func end() {
    if id == .invalid { return }
    UIApplication.shared.endBackgroundTask(id)
    id = .invalid
  }
}

final class ResizeGrip: UIView {
  weak var owner: NativiumView?
  var surface = noNode
  private var target = noNode
  private var start = CGPoint.zero
  private var isTap = false

  var isDragging: Bool { target != noNode }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    guard target == noNode, let owner, let point = touches.first?.location(in: superview) else { return }
    target = owner.beginResize(at: point, surface: surface)
    start = point
    isTap = true
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
    guard target != noNode, let point = touches.first?.location(in: superview) else { return }
    if hypot(point.x - start.x, point.y - start.y) > tapSlop { isTap = false }
    owner?.resize(target, to: point)
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    guard target != noNode else { return }
    let resized = target
    target = noNode
    if isTap {
      owner?.tapResizer(at: start, surface: surface)
    } else if let point = touches.first?.location(in: superview) {
      owner?.resize(resized, to: point)
    }
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
    target = noNode
  }
}

final class TouchRecognizer: UIGestureRecognizer {
  var ignores: ((UITouch) -> Bool)?
  var onBegan: ((CGPoint) -> Void)?
  var onPencil: (() -> Void)?
  var onEnded: ((CGPoint?) -> Void)?
  var onMoved: ((CGPoint) -> Void)?
  private var tracked: UITouch?

  init() {
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    if touches.contains(where: { $0.type == .pencil }) { onPencil?() }
    for touch in touches {
      if tracked == nil, !(touch.view is ResizeGrip), ignores?(touch) != true {
        tracked = touch
        onBegan?(touch.location(in: view))
      } else {
        ignore(touch, for: event)
      }
    }
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
    guard let tracked, touches.contains(tracked) else { return }
    onMoved?(tracked.location(in: view))
  }

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
    finish(touches, cancelled: false)
  }

  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
    finish(touches, cancelled: true)
  }

  private func finish(_ touches: Set<UITouch>, cancelled: Bool) {
    guard let tracked, touches.contains(tracked) else { return }
    self.tracked = nil
    onEnded?(cancelled ? nil : tracked.location(in: view))
    state = .failed
  }

  override func reset() {
    super.reset()
    guard tracked != nil else { return }
    tracked = nil
    onEnded?(nil)
  }

  override func canPrevent(_ preventedGestureRecognizer: UIGestureRecognizer) -> Bool {
    false
  }

  override func canBePrevented(by preventingGestureRecognizer: UIGestureRecognizer) -> Bool {
    preventingGestureRecognizer is UIPanGestureRecognizer && preventingGestureRecognizer.view is UIScrollView
  }
}

extension SnEnv {
  fileprivate func matches(_ other: SnEnv) -> Bool {
    width == other.width && height == other.height && font_scale == other.font_scale && dark == other.dark
      && hover == other.hover && coarse_pointer == other.coarse_pointer && any_hover == other.any_hover
      && any_fine_pointer == other.any_fine_pointer && reduced_motion == other.reduced_motion
      && more_contrast == other.more_contrast && reduced_transparency == other.reduced_transparency
      && inverted_colors == other.inverted_colors && high_dynamic_range == other.high_dynamic_range
      && safe_area == other.safe_area && scale == other.scale
  }
}

@MainActor
private final class Drag {
  weak var view: NativiumView?
  let from: CGPoint
  let to: CGPoint
  let steps: Int
  let surface: UInt32
  let window: UIWindow?
  let scroller: Scroller?
  let offset: CGPoint
  var target = noNode
  var resizing = noNode
  var step = 0
  var timer: Timer?
  var samples: Array<(CFTimeInterval, CGPoint)> = []

  init(view: NativiumView, from: CGPoint, to: CGPoint, steps: Int, surface: UInt32) {
    self.view = view
    self.from = from
    self.to = to
    self.steps = steps
    self.surface = surface
    window = SNTouches.isAvailable && surface == noNode ? view.window : nil
    let delta = CGPoint(x: to.x - from.x, y: to.y - from.y)
    let grips = view.isResizer(at: from, surface: surface)
    scroller = !grips && view.allowsPan(at: from, along: delta) ? view.scroller(at: from, along: delta) : nil
    offset = scroller?.contentOffset ?? .zero
  }

  func send(_ point: CGPoint, _ phase: UITouch.Phase) {
    guard let view else { return }
    if let scroller {
      pan(scroller, to: point, phase, delegate: view)
      return
    }
    if let window {
      SNTouches.send(phase, at: view.convert(point, to: window), in: window)
      return
    }
    switch phase {
    case .began:
      resizing = view.beginResize(at: point, surface: surface)
      if resizing == noNode { target = view.press(at: point, surface: surface) }
    case _ where resizing != noNode:
      view.resize(resizing, to: point)
    case .ended: view.release(target, at: point, surface: surface)
    default: view.move(target, to: point)
    }
  }

  private func pan(_ scroller: Scroller, to point: CGPoint, _ phase: UITouch.Phase, delegate: UIScrollViewDelegate) {
    let now = CACurrentMediaTime()
    if phase == .began {
      samples = []
      delegate.scrollViewWillBeginDragging?(scroller)
    }
    scroller.contentOffset = scroller.clamp(CGPoint(x: offset.x - point.x + from.x, y: offset.y - point.y + from.y))
    samples.append((now, scroller.contentOffset))
    samples = samples.filter { now - $0.0 <= 0.1 }
    guard phase == .ended, let first = samples.first else { return }
    let elapsed = max(now - first.0, 0.001)
    let velocity = CGPoint(
      x: (scroller.contentOffset.x - first.1.x) / elapsed / 1000, y: (scroller.contentOffset.y - first.1.y) / elapsed / 1000)
    let rate = scroller.decelerationRate.rawValue
    var target = scroller.clamp(
      CGPoint(
        x: scroller.contentOffset.x + velocity.x * rate / (1 - rate),
        y: scroller.contentOffset.y + velocity.y * rate / (1 - rate)))
    let isFling = abs(velocity.x) > 0.05 || abs(velocity.y) > 0.05
    delegate.scrollViewWillEndDragging?(scroller, withVelocity: isFling ? velocity : .zero, targetContentOffset: &target)
    delegate.scrollViewDidEndDragging?(scroller, willDecelerate: isFling && target != scroller.contentOffset)
    guard isFling, target != scroller.contentOffset else { return }
    UIView.animate(
      withDuration: 0.4, delay: 0, options: [.curveEaseOut, .allowUserInteraction],
      animations: { scroller.contentOffset = target },
      completion: { _ in delegate.scrollViewDidEndDecelerating?(scroller) })
  }

  func advance() {
    step += 1
    let progress = CGFloat(step) / CGFloat(steps)
    let point = CGPoint(x: from.x + (to.x - from.x) * progress, y: from.y + (to.y - from.y) * progress)
    send(point, step < steps ? .moved : .ended)
    if step >= steps { timer?.invalidate() }
  }
}

@MainActor
private final class DialogState {
  var answer: String?
  var isAnswered = false
}
