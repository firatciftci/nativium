package dev.nativium

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.MaskFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PointF
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Rect
import android.graphics.RectF
import android.os.Build
import android.text.TextPaint
import android.view.View
import android.view.ViewGroup
import android.view.ViewParent
import android.view.ViewTreeObserver
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

@SuppressLint("ViewConstructor")
internal class NodeView(context: Context, nodeId: Int, private val root: NativiumView) : NodeGroup(context) {
  var nodeId = nodeId
    private set
  var parentId = NONE
  var layerParent = NONE
    private set
  var chainId = NONE
    private set
  var proxies = 0
    private set
  private var piecesKey = 0
  var pieceContext = 0
    private set
  var pieces: List<PlanePiece>? = null
    private set
  private var clipKey = 0
  var clipPaths: List<Path>? = null
    private set
  private var maskKey = 0
  var mask: NodeMask? = null
    private set
  var index = 0
    private set
  var absoluteX = Float.NaN
  var absoluteY = Float.NaN
  var containerX = 0f
    private set
  var containerY = 0f
    private set
  var frameLeft = 0
  var frameTop = 0
  var frameRight = 0
  var frameBottom = 0
  var text: String? = null
    private set
  var flags = 0
    private set
  var control = 0
    private set
  var scrollAxes = 0
    private set
  var contentWidth = 0f
    private set
  var contentHeight = 0f
    private set
  var scrollOriginX = 0f
    private set
  var scrollOriginY = 0f
    private set
  var paintOrder = 0
    private set
  private val transform = FloatArray(9)
  private var transformed = false
  private val placed = Matrix()
  var trackMatrix: Matrix? = null
    private set
  var played: FloatArray? = null
    private set
  private var trackAlpha: Float? = null
  var composited = false
  var isQuiet = false
    private set
  private val previous = IntArray(STRIDE)
  private var previousStrings: List<String?> = emptyList()
  private var scaledTo = root.density
  private var compositing = false
  private var outlineWidth = 0f
  private var outlineStyle = 0
  private var outlineColor = 0
  private var outlineOffset = 0f
  private val outlineShades = IntArray(2)
  private var resizer = 0
  var blend = 0
    private set
  private var groupAlpha = 1f
  private var backgroundJobs = emptyList<Loading>()
  private var rendering = false
  private var backdrop: Bitmap? = null
  private val captureBackdrop = ViewTreeObserver.OnPreDrawListener { captureBackdrop(); true }
  private var softBlend = 0
  private var blendBackdrop: Bitmap? = null
  private val captureBlend = ViewTreeObserver.OnPreDrawListener { captureBlendBackdrop(); true }
  var overscroll = 0
    private set
  private var pointerEvents = true
  private var opacity = 1f
  private var effects = Effects.NONE

  private var relativeX = 0f
  private var relativeY = 0f
  private var boxWidth = 0f
  private var boxHeight = 0f
  private var orientation = 0
  private var pixelated = false
  private var imageOrientation = 0
  private val lineWidth get() = if (orientation in 1..4) boxHeight else boxWidth
  private val lineBlock get() = if (orientation in 1..4) boxWidth else boxHeight
  var fillColor = 0
    private set
  private val borderWidth = FloatArray(4)
  private val borderColor = IntArray(4)
  private val borderStyle = IntArray(4)
  private val radiusX = FloatArray(4)
  private val radiusY = FloatArray(4)
  private val borderInner = IntArray(4)
  private val padding = FloatArray(4)
  private val clipInset = FloatArray(4)
  private val clipRadii = FloatArray(8)
  private val shapes = FloatArray(4) { 1f }
  private var color = 0
  private var family = ""
  private var fontSize = 0f
  private var fontWeight = 400
  private var letterSpacing = 0f
  private var numeric = 0
  private var features = ""
  private var baseline = 0f
  private var wordSpacing = 0f
  private var lineHeight = -1f
  private var textAlign = 0
  private var accent = 0
  private var placeholderColor = 0
  private var placeholderFamily = ""
  private var placeholderSize = 0f
  private var placeholderWeight = 400
  private var placeholderItalic = false
  private var placeholderLetterSpacing = 0f
  private var caretColor = 0
  private var decor: TextDecor? = null
  private var ink: TextInk? = null
  private var inkKey: List<Any?>? = null
  private var restoreX = 0f
  private var restoreY = 0f
  private var image: String? = null
  private val imageRect = FloatArray(4)
  private var imageKey: String? = null
  private var imageJob: Loading? = null
  private var bitmap: Bitmap? = null
  private var live: ((Canvas, RectF) -> Unit)? = null
  private var svgKey = 0L
  private var svg: SvgDrawing? = null
  private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
  private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
  private val picture = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
  private val pixelPicture = Paint().apply { isFilterBitmap = false }
  private val snapshotPaint = Paint(Paint.FILTER_BITMAP_FLAG)

  var scroll: ScrollBox? = null
    private set
  var field: TextField? = null
    private set
  var embedded: View? = null
    private set
  private val scrollRect = Rect()
  private val fieldRect = Rect()
  private val embeddedRect = Rect()

  val isDisabled get() = flags and DISABLED != 0
  val isToggle get() = control == CHECKBOX || control == RADIO
  val isDark get() = flags and DARK != 0
  val nativeStyle get() = NativeStyle(accent.takeIf { it ushr 24 != 0 }, isDark, if (fontSize > 0) fontSize / 16f else 1f)
  val kind get() = kindOf(nodeId, control, scrollAxes, text, image, svgKey != 0L)
  val container: NodeGroup get() = scroll?.content ?: this

  init {
    setWillNotDraw(false)
    clipChildren = false
    clipToPadding = false
  }

  fun bind(id: Int) {
    nodeId = id
    field?.nodeId = id
    scroll?.nodeId = id
  }

  private fun forgetScaled() {
    applyEffects(Effects.NONE)
    piecesKey = 0
    pieces = null
    clipKey = 0
    clipPaths = null
    maskKey = 0
    mask = null
    svgKey = 0L
    showSvg(null)
  }

  fun recycle() {
    for (isTransform in Tracks.PLAYED) play(isTransform, null)
    flags = 0
    clip = null
    blend = 0
    forgetScaled()
    decor = null
    ink = null
    inkKey = null
    imageJob?.dispose()
    imageJob = null
    imageKey = null
    image = null
    bitmap = null
    text = null
    absoluteX = Float.NaN
    absoluteY = Float.NaN
    field?.let { if (it.isFocused) it.clearFocus() }
    embed(null)
    scroll?.let {
      it.restore(0, 0)
      it.reportedX = Float.NaN
    }
  }

  fun update(
    frame: IntArray,
    at: Int,
    text: String?,
    family: String?,
    image: String?,
    features: String?,
    placeholderFamily: String?,
    parent: NodeView?,
  ) {
    if (scaledTo != root.density) {
      scaledTo = root.density
      forgetScaled()
      previousStrings = emptyList()
    }
    val strings = listOf(text, family, image, features, placeholderFamily)
    var isSame = strings == previousStrings
    for (k in 0 until STRIDE) {
      val isPlayed = (k == OPACITY && trackAlpha != null) || (trackMatrix != null && (k in 54..59 || k in 73..75))
      if (frame[at + k] != previous[k] && !isPlayed) isSame = false
      previous[k] = frame[at + k]
    }
    previousStrings = strings
    isQuiet = isSame
    parentId = frame[at + 1]
    layerParent = frame[at + 91]
    chainId = frame[at + 92]
    proxies = frame[at + 38]
    if (frame[at + 39] != piecesKey) {
      piecesKey = frame[at + 39]
      pieces = if (piecesKey == 0) null else readPieces(root.pieces(nodeId))
    }
    if (frame[at + 40] != clipKey) {
      clipKey = frame[at + 40]
      clipPaths = if (clipKey == 0) null else readClip(root.clip(nodeId))
      (this.parent as? View)?.invalidate()
    }
    if (frame[at + 89] != maskKey) {
      maskKey = frame[at + 89]
      mask = if (maskKey == 0) null else readMask(root.mask(nodeId))
      (this.parent as? View)?.invalidate()
    }
    relativeX = Float.fromBits(frame[at + 2])
    relativeY = Float.fromBits(frame[at + 3])
    boxWidth = Float.fromBits(frame[at + 4])
    boxHeight = Float.fromBits(frame[at + 5])
    orientation = frame[at + 93] and 0xff
    pixelated = (frame[at + 93] and 0x100) != 0
    imageOrientation = (frame[at + 93] shr 9) and 0xf
    flags = frame[at + 6]
    opacity = Float.fromBits(frame[at + 7])
    fillColor = frame[at + 8]
    for (side in 0 until 4) {
      borderWidth[side] = Float.fromBits(frame[at + 9 + side])
      borderColor[side] = frame[at + 13 + side]
      borderStyle[side] = frame[at + 72] ushr (side * 8) and 0xff
      radiusX[side] = Float.fromBits(frame[at + 17 + side])
      radiusY[side] = Float.fromBits(frame[at + 76 + side])
      borderInner[side] = frame[at + 80 + side]
      padding[side] = Float.fromBits(frame[at + 27 + side])
      imageRect[side] = Float.fromBits(frame[at + 42 + side])
      clipInset[side] = Float.fromBits(frame[at + 94 + side])
    }
    for (k in 0 until 8) clipRadii[k] = Float.fromBits(frame[at + 98 + k])
    for (k in 0 until 4) shapes[k] = Float.fromBits(frame[at + 106 + k])
    color = frame[at + 21]
    fontSize = Float.fromBits(frame[at + 22])
    fontWeight = frame[at + 23]
    letterSpacing = Float.fromBits(frame[at + 24])
    lineHeight = Float.fromBits(frame[at + 25])
    textAlign = frame[at + 26]
    control = frame[at + 31]
    accent = frame[at + 32]
    placeholderColor = frame[at + 33]
    placeholderSize = Float.fromBits(frame[at + 69])
    placeholderWeight = frame[at + 70] and 0xffff
    placeholderItalic = frame[at + 70] shr 16 != 0
    placeholderLetterSpacing = Float.fromBits(frame[at + 71])
    this.placeholderFamily = placeholderFamily ?: ""
    caretColor = frame[at + 34]
    scrollAxes = frame[at + 35]
    contentWidth = Float.fromBits(frame[at + 36])
    contentHeight = Float.fromBits(frame[at + 37])
    scrollOriginX = Float.fromBits(frame[at + 87])
    scrollOriginY = Float.fromBits(frame[at + 88])
    index = frame[at + 41]
    restoreX = Float.fromBits(frame[at + 46])
    restoreY = Float.fromBits(frame[at + 47])
    baseline = Float.fromBits(frame[at + 48])
    wordSpacing = Float.fromBits(frame[at + 49])
    numeric = frame[at + 50]
    paintOrder = frame[at + 53]
    val wasTransformed = transformed
    var moved = false
    for (k in 0 until 9) {
      val value = Float.fromBits(frame[at + if (k < 6) 54 + k else 67 + k])
      if (transform[k] != value) moved = true
      transform[k] = value
    }
    transformed = !transform.contentEquals(IDENTITY)
    if (moved || wasTransformed != transformed) (this.parent as? View)?.invalidate()
    outlineWidth = Float.fromBits(frame[at + 61])
    outlineStyle = frame[at + 62]
    outlineColor = frame[at + 63]
    outlineOffset = Float.fromBits(frame[at + 64])
    overscroll = frame[at + 65]
    resizer = frame[at + 90]
    pointerEvents = frame[at + 60] != 0
    outlineShades[0] = frame[at + 84]
    outlineShades[1] = frame[at + 85]
    val effectBits = frame[at + 66]
    val effectsKey = (frame[at + 67].toLong() and 0xffffffffL) or (frame[at + 68].toLong() shl 32)
    val textual = effectBits and TEXT_EFFECT != 0
    val boxKey = if (textual || effectBits == 0) 0L else effectsKey
    val blending = frame[at + 86]
    if (boxKey != effects.key || blending != blend) {
      blend = blending
      applyEffects(if (boxKey == 0L) Effects.NONE else if (boxKey == effects.key) effects else Effects(boxKey, root.paint(nodeId)))
      parent?.refreshLayer()
    }
    val textKey = if (textual) effectsKey else 0L
    if (textKey != (decor?.key ?: 0L)) decor = if (textKey == 0L) null else TextDecor(textKey, root.textPaint(nodeId))
    val key = (frame[at + 51].toLong() and 0xffffffffL) or (frame[at + 52].toLong() shl 32)
    if (key != svgKey) showSvg(if (key == 0L) null else SvgDrawing(root.svg(nodeId), root.svgPixels(nodeId)))
    svgKey = key
    this.text = text
    this.family = family ?: ""
    this.features = features ?: ""
    this.image = image
    updateInk()
    applyAlpha()
    configureField()
    place(parent)
    updateImage()
    invalidate()
    isQuiet = false
  }

  private fun readClip(values: FloatArray): List<Path> {
    val reader = SvgDrawing.Reader(values)
    val scale = Matrix().apply { setScale(root.density, root.density) }
    return List(reader.int()) {
      val level = Path()
      repeat(reader.int()) {
        val (path, transform) = reader.path()
        path.transform(transform)
        level.op(path, Path.Op.UNION)
      }
      level.apply { transform(scale) }
    }
  }

  private fun readMask(bytes: ByteArray): NodeMask? {
    val header = ByteBuffer.wrap(bytes, 0, 24).order(ByteOrder.nativeOrder()).asFloatBuffer()
    val width = header[0].toInt()
    val height = header[1].toInt()
    if (width == 0 || height == 0) return null
    val colors = IntArray((width + 2) * (height + 2))
    val rows = if (height == 1) 0..2 else 1..height
    val columns = if (width == 1) 0..2 else 1..width
    for (row in rows) {
      val source = 24 + (row - 1).coerceIn(0, height - 1) * width
      for (column in columns) colors[row * (width + 2) + column] = (bytes[source + (column - 1).coerceIn(0, width - 1)].toInt() and 0xff) shl 24
    }
    val d = root.density
    val rect = RectF(header[2] * d, header[3] * d, (header[2] + header[4]) * d, (header[3] + header[5]) * d)
    return NodeMask(Bitmap.createBitmap(colors, width + 2, height + 2, Bitmap.Config.ARGB_8888), rect)
  }

  private fun readPieces(values: FloatArray): List<PlanePiece> {
    pieceContext = values[0].toRawBits()
    val d = root.density
    val list = ArrayList<PlanePiece>()
    var at = 1
    while (at < values.size) {
      val count = values[at + 1].toInt()
      val path =
        if (count == 0) {
          null
        } else {
          Path().apply {
            for (point in 0 until count) {
              val x = values[at + 2 + point * 2] * d
              val y = values[at + 3 + point * 2] * d
              if (point == 0) moveTo(x, y) else lineTo(x, y)
            }
            close()
          }
        }
      list.add(PlanePiece(values[at], path))
      at += 2 + count * 2
    }
    return list
  }

  private fun applyAlpha() {
    groupAlpha = (trackAlpha ?: opacity) * effects.opacity
    val next = if (groupAlpha < 1f && (overflow() > 0f || blend != 0)) 1f else groupAlpha
    if (next == 1f && alpha == 1f) invalidate()
    alpha = next
  }

  fun play(isTransform: Boolean, values: FloatArray?) = if (isTransform) playTransform(values) else playOpacity(values?.get(0))

  @SuppressLint("NewApi")
  private fun playTransform(values: FloatArray?) {
    played = values
    if (values == null) {
      if (trackMatrix == null) return
      trackMatrix = null
      setAnimationMatrix(null)
      (parent as? View)?.invalidate()
      return
    }
    val matrix = trackMatrix ?: Matrix().also {
      trackMatrix = it
      (parent as? View)?.invalidate()
    }
    val d = root.density
    matrix.setValues(floatArrayOf(values[0], values[3], values[6] * d, values[1], values[4], values[7] * d, values[2] / d, values[5] / d, values[8]))
    isQuiet = true
    setAnimationMatrix(matrix)
    isQuiet = false
  }

  private fun playOpacity(value: Float?) {
    if (value == trackAlpha) return
    trackAlpha = value
    isQuiet = true
    applyAlpha()
    isQuiet = false
  }

  fun compositedAlpha(track: Float?): Float = (track ?: opacity) * effects.opacity

  fun isComposable(): Boolean =
    flags and VISIBLE != 0 && proxies == 0 && pieces == null && clipPaths == null && mask == null && blend == 0 && softBlend == 0 &&
      !effects.needsSoftware && placedTransform() == null && embedded == null && !Backdrop.skips(this)

  fun passesThrough(): Boolean =
    isComposable() && scroll == null && flags and CLIPS == 0 && groupAlpha == 1f && alpha == 1f && animationMatrix == null && matrix.isIdentity &&
      resizer == 0 && (outlineStyle == 0 || outlineColor ushr 24 == 0)

  fun recordComposited(canvas: Canvas, dx: Float, dy: Float) {
    compositing = true
    try {
      canvas.translate(dx, dy)
      draw(canvas)
    } finally {
      compositing = false
    }
  }

  fun placedTransform(): Matrix? {
    if (!transformed || trackMatrix != null) return null
    val d = root.density
    placed.setValues(
      floatArrayOf(transform[0], transform[2], transform[4] * d, transform[1], transform[3], transform[5] * d, transform[6] / d, transform[7] / d, transform[8]),
    )
    placed.preTranslate(-frameLeft.toFloat(), -frameTop.toFloat())
    placed.postTranslate(frameLeft.toFloat(), frameTop.toFloat())
    return placed
  }

  private var svgJobs: List<Loading> = emptyList()

  private fun loaded() {
    root.transitions.contentChanged()
    invalidate()
  }

  private fun showSvg(drawing: SvgDrawing?) {
    for (job in svgJobs) job.dispose()
    svg = drawing
    svgJobs =
      drawing?.hrefs?.map { href ->
        root.images.picture(
          href,
          onError = {
            root.images.broken?.let { drawing.pictures[href] = it }
            drawing.broken.add(href)
            loaded()
          },
          onVector = { vector ->
            drawing.place(href, vector, root.density)
            loaded()
          },
        ) { bitmap ->
          drawing.pictures[href] = bitmap
          loaded()
        }
      } ?: emptyList()
  }

  private fun applyEffects(next: Effects) {
    if (next !== effects) {
      for (job in backgroundJobs) job.dispose()
      backgroundJobs =
        next.layers.mapNotNull { layer ->
          layer.url?.let { url ->
            root.images.layer(url, layer) { width, height ->
              root.backgroundPainted(nodeId, url, width, height)
              loaded()
            }
          }
        } +
        listOfNotNull(
          next.borderImage?.let { border ->
            border.layer.url?.let { url ->
              root.images.layer(url, border.layer) { width, height ->
                border.natural = floatArrayOf(width, height)
                loaded()
              }
            }
          },
        )
    }
    if (next.backdrop.isNotEmpty() != effects.backdrop.isNotEmpty()) {
      if (next.backdrop.isEmpty()) {
        root.viewTreeObserver.removeOnPreDrawListener(captureBackdrop)
        backdrop = null
      } else {
        root.viewTreeObserver.addOnPreDrawListener(captureBackdrop)
      }
      if (next.backdrop.isEmpty() && softBlend == 0) sampling.remove(this) else sampling.add(this)
    }
    effects = next
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      setRenderEffect(if (next.needsSoftware) null else next.renderEffect(next.filters, root.density))
    }
    refreshLayer()
  }

  fun refreshLayer() {
    isolates = flags and STACKING != 0 && container.nodes().any { it.blend != 0 }
    val filter = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S || effects.needsSoftware) null else effects.colorFilter()
    blender = blendPaint(blend)?.apply { colorFilter = filter }
    underlay =
      if (blend == 1 && Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        Paint().apply {
          xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_OVER)
          colorFilter = filter
        }
      } else {
        null
      }
    setSoftBlend(if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q && blend in SoftBlend.MODES) blend else 0)
    if (blender != null || filter == null) {
      if (layerType != LAYER_TYPE_NONE) setLayerType(LAYER_TYPE_NONE, null)
      return
    }
    setLayerType(LAYER_TYPE_HARDWARE, Paint().apply { colorFilter = filter })
  }

  private var blender: Paint? = null
  private var isolates = false
  private var underlay: Paint? = null

  override fun draw(canvas: Canvas) {
    if (rendering) return super.draw(canvas)
    if (composited && !compositing && canvas.isHardwareAccelerated) return
    if (Backdrop.skips(this)) return
    if (!isolates) return drawBlended(canvas)
    val isolated = canvas.saveLayer(isolationBounds(), null)
    drawBlended(canvas)
    canvas.restoreToCount(isolated)
  }

  private fun isolationBounds(): RectF {
    val reach = overflow()
    val bounds = RectF(-reach, -reach, width + reach, height + reach)
    for (child in container.nodes()) {
      val inset = child.overflow()
      bounds.union(child.left - inset, child.top - inset, child.right + inset, child.bottom + inset)
    }
    return bounds
  }

  private fun drawBlended(canvas: Canvas) {
    val reach = overflow()
    val bounds = RectF(-reach, -reach, width + reach, height + reach)
    if (softBlend != 0) return drawSoftBlend(canvas, bounds, ceil(reach).toInt())
    val blender = blender ?: return drawFaded(canvas, bounds)
    val blended = canvas.saveLayer(bounds, blender)
    drawFaded(canvas, bounds)
    val underlay = underlay
    if (underlay != null) canvas.drawColor(Color.WHITE, PorterDuff.Mode.DST_OVER)
    canvas.restoreToCount(blended)
    if (underlay == null) return
    val under = canvas.saveLayer(bounds, underlay)
    drawFaded(canvas, bounds)
    canvas.restoreToCount(under)
  }

  private fun stackingHost(): NodeView? {
    var cursor = parent
    while (cursor != null) {
      if (cursor is NodeView && cursor.flags and STACKING != 0) return cursor
      cursor = cursor.parent
    }
    return null
  }

  private fun setSoftBlend(mode: Int) {
    if ((mode != 0) != (softBlend != 0)) {
      if (mode == 0) {
        root.viewTreeObserver.removeOnPreDrawListener(captureBlend)
        blendBackdrop = null
      } else {
        root.viewTreeObserver.addOnPreDrawListener(captureBlend)
      }
    }
    softBlend = mode
    if (mode == 0 && effects.backdrop.isEmpty()) sampling.remove(this) else sampling.add(this)
  }

  private fun captureBlendBackdrop() {
    if (!isAttachedToWindow || flags and VISIBLE == 0 || width == 0 || height == 0) return
    val group: View = stackingHost() ?: root
    val margin = ceil(overflow()).toInt()
    val bitmap = Bitmap.createBitmap(width + margin * 2, height + margin * 2, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val mine = IntArray(2).also { getLocationInWindow(it) }
    val base = IntArray(2).also { group.getLocationInWindow(it) }
    canvas.translate((margin - (mine[0] - base[0])).toFloat(), (margin - (mine[1] - base[1])).toFloat())
    Backdrop.capture(this) { group.draw(canvas) }
    if (blendBackdrop?.sameAs(bitmap) == true) return
    blendBackdrop = bitmap
    invalidate()
  }

  private fun drawSoftBlend(canvas: Canvas, bounds: RectF, margin: Int) {
    val backdrop = blendBackdrop
    if (backdrop == null || backdrop.width != width + margin * 2 || backdrop.height != height + margin * 2) {
      return drawFaded(canvas, bounds)
    }
    val source = Bitmap.createBitmap(backdrop.width, backdrop.height, Bitmap.Config.ARGB_8888)
    val offscreen = Canvas(source)
    offscreen.translate(margin.toFloat(), margin.toFloat())
    rendering = true
    try {
      drawFaded(offscreen, bounds)
    } finally {
      rendering = false
    }
    val size = source.width * source.height
    val pixels = IntArray(size).also { source.getPixels(it, 0, source.width, 0, 0, source.width, source.height) }
    val under = IntArray(size).also { backdrop.getPixels(it, 0, source.width, 0, 0, source.width, source.height) }
    SoftBlend.apply(softBlend, pixels, under)
    source.setPixels(pixels, 0, source.width, 0, 0, source.width, source.height)
    canvas.drawBitmap(source, -margin.toFloat(), -margin.toFloat(), null)
  }

  private fun drawFaded(canvas: Canvas, bounds: RectF) {
    val count = if (groupAlpha < 1f && alpha == 1f && !compositing) canvas.saveLayerAlpha(bounds, (groupAlpha * 255).roundToInt()) else -1
    if (effects.needsSoftware) drawFiltered(canvas) else super.draw(canvas)
    if (count >= 0) canvas.restoreToCount(count)
  }

  internal val reach: Float get() = overflow() + effects.reach(root.density)

  internal val sampledReach: Float get() = max(backdropReach(), overflow())

  internal val redrawsWhole: Boolean
    get() = effects.needsSoftware || isolates || softBlend != 0 || effects.layers.any { it.clip == CLIP_TEXT }

  private fun overflow(): Float {
    val outline = if (outlineStyle == 0) 0f else max(0f, (max(outlineWidth, 2f) + outlineOffset) * root.density)
    return max(effects.shadowReach(root.density), ink?.reach ?: 0f) + outline
  }

  private fun drawFiltered(canvas: Canvas) {
    val margin = ceil(effects.reach(root.density) + effects.shadowReach(root.density)).toInt()
    val bitmap = Bitmap.createBitmap(width + margin * 2, height + margin * 2, Bitmap.Config.ARGB_8888)
    val offscreen = Canvas(bitmap)
    offscreen.translate(margin.toFloat(), margin.toFloat())
    rendering = true
    try {
      super.draw(offscreen)
    } finally {
      rendering = false
    }
    val density = root.density
    val area = floatArrayOf(-margin / density, -margin / density, bitmap.width / density, bitmap.height / density)
    val filtered = Software.apply(bitmap, effects.filters, density) { index, image -> root.svgFilter(nodeId, index, area, image) }
    canvas.drawBitmap(filtered, -margin.toFloat(), -margin.toFloat(), picture)
  }

  private fun backdropReach(): Float = effects.backdrop.sumOf { it.reach.toDouble() }.toFloat() * root.density

  private fun captureBackdrop() {
    if (!isAttachedToWindow || flags and VISIBLE == 0 || width == 0 || height == 0) return
    val density = root.density
    val reach = ceil(backdropReach())
    val sigma = effects.backdrop.filter { it.kind == Effects.BLUR }.maxOfOrNull { it.amount * density } ?: 0f
    val scale = (sigma / 3f).coerceIn(1f, 8f)
    val mine = IntArray(2).also { getLocationInWindow(it) }
    val base = IntArray(2).also { root.getLocationInWindow(it) }
    val bitmap =
      Bitmap.createBitmap(ceil((width + reach * 2) / scale).toInt(), ceil((height + reach * 2) / scale).toInt(), Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    canvas.scale(1f / scale, 1f / scale)
    canvas.translate(reach - (mine[0] - base[0]), reach - (mine[1] - base[1]))
    Backdrop.capture(this) { root.draw(canvas) }
    val filtered = Software.apply(bitmap, effects.backdrop, density / scale)
    if (backdrop?.sameAs(filtered) == true) return
    backdrop = filtered
    invalidate()
  }

  private fun drawBackdrop(canvas: Canvas, image: Bitmap, w: Float, h: Float) {
    val reach = ceil(backdropReach())
    canvas.save()
    canvas.clipPath(box(FloatArray(4), w, h))
    canvas.drawBitmap(image, null, RectF(-reach, -reach, w + reach, h + reach), picture)
    canvas.restore()
  }

  override fun onDescendantInvalidated(child: View, target: View) {
    super.onDescendantInvalidated(child, target)
    if (effects.needsSoftware || effects.layers.any { it.clip == CLIP_TEXT }) invalidate()
  }

  fun place(parent: NodeView?) {
    val x = (parent?.absoluteX ?: 0f) + relativeX
    val y = (parent?.absoluteY ?: 0f) + relativeY
    val originX = parent?.containerX ?: 0f
    val originY = parent?.containerY ?: 0f
    val oldX = containerX
    val oldY = containerY
    val moved = x != absoluteX || y != absoluteY
    absoluteX = x
    absoluteY = y
    val parentLeft = px(originX)
    val parentTop = px(originY)
    frameLeft = px(absoluteX) - parentLeft
    frameTop = px(absoluteY) - parentTop
    frameRight = px(absoluteX + boxWidth) - parentLeft
    frameBottom = px(absoluteY + boxHeight) - parentTop
    measureFrame()
    layoutFrame()
    updateScroll()
    placeField()
    placeEmbedded()
    if (moved || oldX != containerX || oldY != containerY) {
      for (child in container.nodes()) if (child.proxies == 0) child.place(this)
      for (child in root.proxied) if (child.parentId == nodeId) child.place(this)
    }
  }

  private fun px(value: Float) = (value * root.density).roundToInt()

  private fun palette() =
    when {
      flags and DARK != 0 -> if (flags and PRESSED != 0) DARK_PRESSED else DARK_PALETTE
      flags and PRESSED != 0 -> LIGHT_PRESSED
      else -> LIGHT
    }

  fun measureFrame() =
    measure(
      MeasureSpec.makeMeasureSpec(frameRight - frameLeft, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(frameBottom - frameTop, MeasureSpec.EXACTLY),
    )

  fun layoutFrame() = layout(frameLeft, frameTop, frameRight, frameBottom)

  private fun updateScroll() {
    if (nodeId == 0 || scrollAxes == 0) {
      containerX = absoluteX
      containerY = absoluteY
      scroll?.let {
        removeView(it)
        root.forgetScroll(it)
      }
      scroll = null
      return
    }
    val inner = FloatArray(4) { if (flags and CLIP_CONTENT != 0) padding[it] else 0f }
    containerX = absoluteX + borderWidth[3] + inner[3]
    containerY = absoluteY + borderWidth[0] + inner[0]
    val fresh = scroll == null
    val box = scroll ?: root.createScroll(nodeId).also { scroll = it; addView(it, 0) }
    box.overscroll(overscroll and 0xff, overscroll shr 8)
    box.scrollbars(scrollAxes)
    box.isTouchable = pointerEvents
    val left = px(absoluteX)
    val top = px(absoluteY)
    scrollRect.set(
      px(containerX) - left,
      px(containerY) - top,
      px(absoluteX + boxWidth - borderWidth[1] - inner[1]) - left,
      px(absoluteY + boxHeight - borderWidth[2] - inner[2]) - top,
    )
    val width = scrollRect.width()
    val height = scrollRect.height()
    box.place(
      scrollRect.left,
      scrollRect.top,
      scrollRect.right,
      scrollRect.bottom,
      if (scrollAxes and HORIZONTAL != 0) {
        max(width, ceil((contentWidth - inner[1] - inner[3]) * root.density).toInt())
      } else {
        width
      },
      if (scrollAxes and VERTICAL != 0) {
        max(height, ceil((contentHeight - inner[0] - inner[2]) * root.density).toInt())
      } else {
        height
      },
      (scrollOriginX * root.density).roundToInt(),
      (scrollOriginY * root.density).roundToInt(),
    )
    box.returnToKept(root.density)
    if (fresh || box.reportedX.isNaN()) {
      box.restoreExact(restoreX, restoreY, root.density)
      box.reportedX = restoreX
      box.reportedY = restoreY
    }
  }

  fun refreshField() {
    if (field != null) configureField()
  }

  private fun configureField() {
    if (control != TEXT_FIELD && control != TEXT_AREA) {
      field?.let {
        removeView(it)
        field = null
      }
      return
    }
    val input = field ?: TextField(context, nodeId, root).also { field = it; addView(it, 0) }
    val attribute = { name: String -> root.attribute(nodeId, name) }
    val paint = textPaint()
    val hint = root.typesetter.paint(placeholderFamily, placeholderSize, placeholderWeight, placeholderItalic, placeholderLetterSpacing)
    input.configure(
      TextField.Options(
        multiline = control == TEXT_AREA,
        type = if (control == TEXT_AREA) "textarea" else attribute("type")?.lowercase() ?: "text",
        inputMode = attribute("inputmode")?.lowercase(),
        enterKeyHint = attribute("enterkeyhint"),
        autocapitalize = attribute("autocapitalize"),
        autocorrect = attribute("autocorrect"),
        spellcheck = attribute("spellcheck"),
        autocomplete = attribute("autocomplete"),
        maxLength = attribute("maxlength")?.trim()?.toIntOrNull()?.takeIf { it >= 0 } ?: -1,
        readOnly = flags and READONLY != 0,
        disabled = isDisabled,
      ),
      TextField.Look(
        typeface = paint.typeface,
        locales = paint.textLocales,
        textSize = paint.textSize,
        letterSpacing = paint.letterSpacing,
        lineHeight = if (lineHeight < 0) -1f else lineHeight * root.density,
        color = color,
        caretColor = caretColor,
        placeholderColor = placeholderColor,
        placeholderTypeface = hint.typeface,
        placeholderTextSize = hint.textSize,
        textAlign = textAlign,
      ),
      attribute("value"),
      attribute("placeholder"),
    )
  }

  private fun placeField() {
    val input = field ?: return
    val left = px(absoluteX)
    val top = px(absoluteY)
    fieldRect.set(
      px(absoluteX + borderWidth[3] + padding[3]) - left,
      px(absoluteY + borderWidth[0] + padding[0]) - top,
      px(absoluteX + boxWidth - borderWidth[1] - padding[1]) - left,
      px(absoluteY + boxHeight - borderWidth[2] - padding[2]) - top,
    )
    input.measure(
      MeasureSpec.makeMeasureSpec(fieldRect.width().coerceAtLeast(0), MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(fieldRect.height().coerceAtLeast(0), MeasureSpec.EXACTLY),
    )
    input.layout(fieldRect.left, fieldRect.top, fieldRect.right, fieldRect.bottom)
  }

  fun embed(view: View?) {
    if (embedded !== view) {
      embedded?.let { if (it.parent === this) removeView(it) }
      embedded = view
    }
    if (view == null) return
    if (view.parent !== this) {
      (view.parent as? ViewGroup)?.removeView(view)
      addView(view, 0)
    }
    placeEmbedded()
  }

  private fun placeEmbedded() {
    val view = embedded ?: return
    val left = px(absoluteX)
    val top = px(absoluteY)
    embeddedRect.set(
      px(absoluteX + borderWidth[3] + padding[3]) - left,
      px(absoluteY + borderWidth[0] + padding[0]) - top,
      px(absoluteX + boxWidth - borderWidth[1] - padding[1]) - left,
      px(absoluteY + boxHeight - borderWidth[2] - padding[2]) - top,
    )
    if (!view.isAttachedToWindow) return requestLayout()
    view.measure(
      MeasureSpec.makeMeasureSpec(embeddedRect.width().coerceAtLeast(0), MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(embeddedRect.height().coerceAtLeast(0), MeasureSpec.EXACTLY),
    )
    view.layout(embeddedRect.left, embeddedRect.top, embeddedRect.right, embeddedRect.bottom)
  }

  fun showSnapshot(snapshot: Bitmap?) {
    live = null
    bitmap = snapshot
    invalidate()
  }

  fun showLive(draw: (Canvas, RectF) -> Unit) {
    bitmap = null
    live = draw
    invalidate()
  }

  internal fun fillPrintImage() {
    val source = image ?: return
    if (bitmap != null || source.startsWith(SNAPSHOT_SCHEME)) return
    val width = (imageRect[2] * root.density).roundToInt()
    val height = (imageRect[3] * root.density).roundToInt()
    if (width <= 0 || height <= 0) return
    bitmap = root.images.cachedBitmap(root.images.resolve(source), width, height)
  }

  private fun updateImage() {
    val source = image
    if (source != null && source.startsWith(SNAPSHOT_SCHEME)) {
      imageJob?.dispose()
      imageJob = null
      if (imageKey != source) {
        imageKey = source
        root.transitions.show(source, this)
      }
      return
    }
    live = null
    if (source == null) {
      imageJob?.dispose()
      imageJob = null
      imageKey = null
      bitmap = null
      return
    }
    val turned = imageOrientation >= 5
    val width = (imageRect[if (turned) 3 else 2] * root.density).roundToInt()
    val height = (imageRect[if (turned) 2 else 3] * root.density).roundToInt()
    if (width <= 0 || height <= 0) return
    val url = root.images.resolve(source)
    val key = "$width $height $url"
    if (key == imageKey) return
    imageKey = key
    imageJob?.dispose()
    imageJob =
      root.images.fetch(url, width, height) { loaded ->
        if (imageKey != key) return@fetch
        bitmap = loaded
        loaded()
      }
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(frameRight - frameLeft, frameBottom - frameTop)
    for (index in 0 until childCount) (getChildAt(index) as? NodeView)?.measureFrame()
    scroll?.measure(
      MeasureSpec.makeMeasureSpec(scrollRect.width(), MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(scrollRect.height(), MeasureSpec.EXACTLY),
    )
    field?.measure(
      MeasureSpec.makeMeasureSpec(fieldRect.width().coerceAtLeast(0), MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(fieldRect.height().coerceAtLeast(0), MeasureSpec.EXACTLY),
    )
    embedded?.measure(
      MeasureSpec.makeMeasureSpec(embeddedRect.width().coerceAtLeast(0), MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(embeddedRect.height().coerceAtLeast(0), MeasureSpec.EXACTLY),
    )
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    for (index in 0 until childCount) (getChildAt(index) as? NodeView)?.layoutFrame()
    scroll?.layout(scrollRect.left, scrollRect.top, scrollRect.right, scrollRect.bottom)
    field?.layout(fieldRect.left, fieldRect.top, fieldRect.right, fieldRect.bottom)
    embedded?.layout(embeddedRect.left, embeddedRect.top, embeddedRect.right, embeddedRect.bottom)
  }

  override fun onDraw(canvas: Canvas) {
    val w = (frameRight - frameLeft).toFloat()
    val h = (frameBottom - frameTop).toFloat()
    if (flags and VISIBLE == 0) return
    backdrop?.let { drawBackdrop(canvas, it, w, h) }
    val density = root.density
    val area = if (effects.hasArea) FloatArray(4) { effects.area[it] * density } else floatArrayOf(0f, 0f, w, h)
    val decorated = canvas.save()
    canvas.translate(area[0], area[1])
    if (effects.shadows.isNotEmpty()) canvas.drawOuterShadows(effects.shadows, area[2], area[3], outerRadii(), density, fill, shapes)
    val native = flags and APPEARANCE != 0
    when {
      native && isToggle -> drawToggle(canvas, w, h)
      native && (field != null || control == MENU_LIST) -> drawField(canvas, w, h)
      else -> drawBox(canvas, area[2], area[3])
    }
    canvas.restoreToCount(decorated)
    if (native && (control == MENU_LIST || control == MENU_LIST_BUTTON)) drawMenuArrow(canvas, w, h)
    canvas.drawTableEdges(effects.edges, effects.holes, density, fill)
    bitmap?.let { drawImage(canvas, it, w, h) }
    live?.let { it(canvas, imageTarget()) }
    svg?.let { drawSvg(canvas, it, w, h) }
    text?.let {
      val shift = clip?.takeIf { flags and CLIPS != 0 && scroll == null }
      if (shift == null) return@let drawText(canvas, it, shadows = true)
      val count = canvas.save()
      clipOverflow(canvas)
      canvas.translate(-shift.x, -shift.y)
      drawText(canvas, it, shadows = true)
      canvas.restoreToCount(count)
    }
  }

  private fun drawBox(canvas: Canvas, w: Float, h: Float) {
    val border = borders()
    val outer = outerRadii()
    val cells = canvas.save()
    if (effects.clips.isNotEmpty()) {
      val density = root.density
      val path = Path()
      for (clip in effects.clips) path.addRect(clip[0] * density, clip[1] * density, (clip[0] + clip[2]) * density, (clip[1] + clip[3]) * density, Path.Direction.CW)
      canvas.clipPath(path)
    }
    if (effects.layers.isEmpty() && effects.shadows.none { it.inset }) {
      if (fillColor ushr 24 != 0) {
        fill.color = fillColor
        if (outer.all { it == 0f }) canvas.drawRect(0f, 0f, w, h, fill) else canvas.drawPath(box(FloatArray(4), w, h), fill)
      }
    } else {
      drawLayers(canvas, w, h, border, outer)
    }
    if (effects.layers.any { it.clip == CLIP_TEXT }) drawClippedText(canvas, w, h, outer)
    canvas.restoreToCount(cells)
    val clipped = canvas.save()
    if (effects.holes.isNotEmpty()) {
      val density = root.density
      val dx = if (effects.hasArea) effects.area[0] else 0f
      val dy = if (effects.hasArea) effects.area[1] else 0f
      for (hole in effects.holes) {
        canvas.clipOutRect((hole[0] - dx) * density, (hole[1] - dy) * density, (hole[0] - dx + hole[2]) * density, (hole[1] - dy + hole[3]) * density)
      }
    }
    val image = effects.borderImage?.takeIf { it.isReady }
    if (image != null) {
      canvas.drawBorderImage(image, root.density, root::borderImagePieces)
    } else {
      canvas.drawBorders(0f, 0f, w, h, outer, Edges(border, borderColor, borderInner, borderStyle), fill, shapes)
    }
    canvas.restoreToCount(clipped)
  }

  private fun drawClippedText(canvas: Canvas, w: Float, h: Float, outer: FloatArray) {
    val bounds = RectF(0f, 0f, w, h)
    val count = canvas.saveLayer(bounds, null)
    drawTextMask(canvas)
    canvas.saveLayer(bounds, Paint().apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.SRC_IN) })
    val box = box(FloatArray(4), w, h)
    if (fillColor ushr 24 != 0 && effects.layers.lastOrNull()?.clip == CLIP_TEXT) {
      fill.color = fillColor
      canvas.drawPath(box, fill)
    }
    for (layer in effects.layers.asReversed()) if (layer.clip == CLIP_TEXT) canvas.drawLayer(layer, box, bounds, root.density, fill)
    canvas.restoreToCount(count)
  }

  private fun drawTextMask(canvas: Canvas) {
    text?.let { drawText(canvas, it, Color.BLACK) }
    for (child in nodes()) {
      if (child.flags and VISIBLE == 0) continue
      canvas.save()
      canvas.translate(child.left.toFloat(), child.top.toFloat())
      child.drawTextMask(canvas)
      canvas.restore()
    }
  }

  private fun drawLayers(canvas: Canvas, w: Float, h: Float, border: FloatArray, outer: FloatArray) {
    val density = root.density
    val boxes =
      listOf(
        FloatArray(4),
        border,
        FloatArray(4) { border[it] + padding[it] * density },
      )
    fun area(kind: Int): Pair<RectF, Path> {
      val edges = boxes[kind.coerceIn(0, 2)]
      val rect = RectF(edges[3], edges[0], w - edges[1], h - edges[2])
      return rect to box(edges, w, h)
    }
    val base = effects.layers.lastOrNull()?.clip ?: 0
    val isolated = if (effects.layers.any { it.blend != 0 }) canvas.saveLayer(null, null) else null
    if (fillColor ushr 24 != 0 && base != CLIP_TEXT) {
      fill.color = fillColor
      canvas.drawPath(area(base).second, fill)
    }
    for (layer in effects.layers.asReversed()) {
      if (layer.clip > 2) continue
      val (rect, path) = area(layer.clip)
      canvas.drawLayer(layer, path, rect, density, fill)
    }
    isolated?.let(canvas::restoreToCount)
    canvas.drawInsetShadows(
      effects.shadows,
      area(1).first,
      insetRadii(outer, border),
      density,
      fill,
      Shape(RectF(0f, 0f, w, h), outer, shapes, border).takeIf { shapes.any { it != 1f } },
    )
  }

  val geometricParent: ViewParent?
    get() = if (proxies > 0) root.nodeView(parentId)?.container ?: parent else parent

  fun clipProxies(canvas: Canvas, group: View): Boolean {
    val clippers = ArrayList<NodeView>(proxies)
    var id = chainId
    while (clippers.size < proxies) {
      val clipper = root.nodeView(id) ?: return false
      clippers.add(clipper)
      id = clipper.chainId
    }
    for (clipper in clippers.asReversed()) {
      val (x, y) = offsetIn(clipper, group) ?: return false
      canvas.translate(x, y)
      if (clipper.flags and CLIPS != 0) clipper.clipOverflow(canvas)
      clipper.clipPaths?.forEach(canvas::clipPath)
      canvas.translate(-x, -y)
    }
    val (x, y) = offsetIn(clippers[0].container, group) ?: return false
    canvas.translate(x, y)
    return true
  }

  private fun clipOverflow(canvas: Canvas) {
    val w = (frameRight - frameLeft).toFloat()
    val h = (frameBottom - frameTop).toFloat()
    val d = root.density
    val radii = FloatArray(8) { clipRadii[it] * d }
    canvas.clipPath(
      shapedPath(0f, 0f, w, h, outerRadii(), shapes, FloatArray(4) { clipInset[it] * d })
        ?: roundRect(clipInset[3] * d, clipInset[0] * d, w - clipInset[1] * d, h - clipInset[2] * d, radii),
    )
  }

  private fun offsetIn(view: View, ancestor: View): Pair<Float, Float>? {
    var x = 0f
    var y = 0f
    var cursor = view
    while (cursor !== ancestor) {
      val above = ((cursor as? NodeView)?.geometricParent ?: cursor.parent) as? View ?: return null
      x += cursor.left + cursor.translationX - above.scrollX
      y += cursor.top + cursor.translationY - above.scrollY
      cursor = above
    }
    return x to y
  }

  override fun onDrawForeground(canvas: Canvas) {
    super.onDrawForeground(canvas)
    if (flags and VISIBLE != 0 && resizer != 0) drawResizer(canvas)
    if (flags and VISIBLE == 0 || outlineStyle == 0 || outlineColor ushr 24 == 0) return
    if (outlineWidth <= 0f && outlineStyle != 1) return
    val w = (frameRight - frameLeft).toFloat()
    val h = (frameBottom - frameTop).toFloat()
    canvas.drawOutline(outlineWidth, outlineStyle, outlineColor, outlineShades, outlineOffset, w, h, outerRadii(), root.density, fill)
  }

  private fun drawResizer(canvas: Canvas) {
    val density = root.density
    val border = borders()
    val side = (15 * density).roundToInt().toFloat()
    val isLeft = resizer and RESIZER_LEFT != 0
    val left = if (isLeft) border[3] else frameRight - frameLeft - border[1] - side
    val top = frameBottom - frameTop - border[2] - side
    val spacing = max(1f, min((2 * density).roundToInt().toFloat(), floor(side / 4)))
    val large = max(1f, min((7 * density).roundToInt().toFloat(), side - spacing))
    val small = max(1f, floor(large / 2))
    val stroke = ceil(density)
    val edge = side - spacing
    val anchor = if (isLeft) spacing else edge
    val direction = if (isLeft) 1f else -1f
    resizerPaint.strokeWidth = stroke
    for ((shift, color) in listOf(0f to RESIZER_DARK, stroke to RESIZER_LIGHT)) {
      resizerPaint.color = color
      for (length in floatArrayOf(large, small)) {
        canvas.drawLine(
          left + anchor, top + edge - length + shift, left + anchor + direction * (length - shift), top + edge,
          resizerPaint,
        )
      }
    }
  }

  private fun clipContent(canvas: Canvas, w: Float, h: Float) {
    val border = borders()
    val inset = FloatArray(4) { border[it] + padding[it] * root.density }
    canvas.clipPath(box(inset, w, h))
  }

  private fun imageTarget(): RectF {
    val x = px(absoluteX)
    val y = px(absoluteY)
    return RectF(
      (px(absoluteX + imageRect[0]) - x).toFloat(),
      (px(absoluteY + imageRect[1]) - y).toFloat(),
      (px(absoluteX + imageRect[0] + imageRect[2]) - x).toFloat(),
      (px(absoluteY + imageRect[1] + imageRect[3]) - y).toFloat(),
    )
  }

  private fun drawImage(canvas: Canvas, image: Bitmap, w: Float, h: Float) {
    canvas.save()
    if (imageKey?.startsWith(SNAPSHOT_SCHEME) != true) clipContent(canvas, w, h)
    val target = imageTarget()
    val paint =
      when {
        imageKey?.startsWith(SNAPSHOT_SCHEME) == true -> snapshotPaint
        pixelated -> pixelPicture
        else -> picture
      }
    val matrix = undo(imageOrientation)
    val drawn = if (image.config == Bitmap.Config.HARDWARE && !canvas.isHardwareAccelerated) image.copy(Bitmap.Config.ARGB_8888, false) else image
    if (matrix == null) {
      canvas.drawBitmap(drawn, null, target, paint)
    } else {
      val (halfWidth, halfHeight) =
        if (imageOrientation >= 5) target.height() / 2 to target.width() / 2 else target.width() / 2 to target.height() / 2
      canvas.translate(target.centerX(), target.centerY())
      canvas.concat(matrix)
      canvas.drawBitmap(drawn, null, RectF(-halfWidth, -halfHeight, halfWidth, halfHeight), paint)
    }
    canvas.restore()
  }

  private fun drawSvg(canvas: Canvas, drawing: SvgDrawing, w: Float, h: Float) {
    val count = canvas.save()
    if (flags and CLIPS != 0) clipContent(canvas, w, h)
    canvas.scale(root.density, root.density)
    drawing.draw(canvas, root.typesetter, root.density)
    canvas.restoreToCount(count)
  }

  private fun drawField(canvas: Canvas, w: Float, h: Float) {
    val density = root.density
    val corner = 2 * density
    val line = max(1f, floor(density))
    if (fillColor ushr 24 != 0) {
      fill.color = fillColor
      canvas.drawRoundRect(0f, 0f, w, h, corner, corner, fill)
    }
    stroke.strokeWidth = line
    val palette = palette()
    stroke.color = if (isDisabled) palette.disabledBorder else palette.border
    canvas.drawRoundRect(line / 2, line / 2, w - line / 2, h - line / 2, corner, corner, stroke)
  }

  private fun drawToggle(canvas: Canvas, w: Float, h: Float) {
    val density = root.density
    val checked = flags and CHECKED != 0
    val palette = palette()
    val tint = if (accent ushr 24 == 0) palette.accent else accent or (0xFF shl 24)
    val line = max(1f, floor(density))
    val box = RectF(line / 2, line / 2, w - line / 2, h - line / 2)
    val on = if (isDisabled) palette.disabledAccent else tint
    val edge = if (isDisabled) palette.disabledBorder else palette.border
    val surface = if (isDisabled) palette.disabledFill else palette.fill
    stroke.strokeWidth = line
    if (control == CHECKBOX) {
      val mixed = flags and INDETERMINATE != 0
      val marked = checked || mixed
      val corner = 2 * density
      fill.color = if (marked) on else surface
      canvas.drawRoundRect(box, corner, corner, fill)
      stroke.color = if (marked) on else edge
      canvas.drawRoundRect(box, corner, corner, stroke)
      if (!marked) return
      val mark =
        Path().apply {
          if (mixed) {
            moveTo(w * 0.25f, h * 0.5f)
            lineTo(w * 0.75f, h * 0.5f)
          } else {
            moveTo(w * 0.2f, h * 0.5f)
            rLineTo(w * 0.2f, h * 0.2f)
            lineTo(w * 0.8f, h * 0.3f)
          }
        }
      stroke.strokeWidth = h * 0.16f
      stroke.color = if (isDisabled) palette.fill else contrasting(tint, palette.darkMark)
      canvas.drawPath(mark, stroke)
      return
    }
    fill.color = surface
    canvas.drawOval(box, fill)
    stroke.color = if (checked) on else edge
    canvas.drawOval(box, stroke)
    if (!checked) return
    fill.color = on
    canvas.drawOval(RectF(w * 0.2f, h * 0.2f, w * 0.8f, h * 0.8f), fill)
  }

  private var clip: PointF? = null

  fun clipOffset(offset: PointF?) {
    if (clip == offset) return
    clip = offset
    invalidate()
  }

  override fun dispatchDraw(canvas: Canvas) {
    val clips = flags and CLIPS != 0 && scroll == null
    if (clips) {
      canvas.save()
      clipOverflow(canvas)
      clip?.let { canvas.translate(-it.x, -it.y) }
    }
    super.dispatchDraw(canvas)
    if (clips) canvas.restore()
  }

  private fun drawMenuArrow(canvas: Canvas, w: Float, h: Float) {
    val zoom = root.density
    val scaled = (MENU_ARROW_BOX * zoom).roundToInt()
    val box = if (zoom < scaled / MENU_ARROW_BOX) scaled.toFloat() else MENU_ARROW_BOX * zoom
    val size = (8f * box / MENU_ARROW_BOX).toInt()
    val border = borders()
    val left = if (flags and RTL != 0) (border[3].toInt() + (box - size) / 2f).toInt() else (w.toInt() - border[1].toInt() - (box + size) / 2f).toInt()
    val height = size / 2
    val top = h.toInt() / 2 - height / 2
    val path = Path().apply {
      moveTo(left.toFloat(), top.toFloat())
      lineTo((left + size / 2).toFloat(), (top + height).toFloat())
      lineTo((left + size).toFloat(), top.toFloat())
    }
    val arrow = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = 2f
      strokeCap = Paint.Cap.BUTT
      strokeJoin = Paint.Join.MITER
      color = this@NodeView.color
    }
    canvas.drawPath(path, arrow)
  }

  private fun borders(): FloatArray =
    FloatArray(4) { side ->
      val value = borderWidth[side] * root.density
      if (value <= 0f) 0f else max(1f, floor(value))
    }

  private fun outerRadii(): FloatArray {
    val d = root.density
    return FloatArray(8) { (if (it % 2 == 0) radiusX[it / 2] else radiusY[it / 2]) * d }
  }

  private fun roundRect(l: Float, t: Float, r: Float, b: Float, radii: FloatArray) = roundedPath(l, t, r, b, radii)

  private fun box(edges: FloatArray, w: Float, h: Float): Path {
    val outer = outerRadii()
    return shapedPath(0f, 0f, w, h, outer, shapes, edges)
      ?: roundRect(edges[3], edges[0], w - edges[1], h - edges[2], insetRadii(outer, edges))
  }

  fun textWidths(): Pair<Float, Float> {
    val out = FloatArray(1)
    root.typesetter.measure(text ?: "", family, fontSize, fontWeight, flags and ITALIC != 0, letterSpacing, numeric, features, out)
    return lineWidth to out[0]
  }

  private fun textPaint(): TextPaint =
    root.typesetter.paint(family, fontSize, fontWeight, flags and ITALIC != 0, letterSpacing, numeric, features)

  private fun updateInk() {
    val decor = decor
    val text = text
    if (decor == null || text == null) {
      ink = null
      inkKey = null
      return
    }
    val paint = textPaint()
    val density = root.density
    val key = listOf(decor, text, paint, family, lineWidth, lineBlock, baseline, wordSpacing, flags and RTL, density)
    if (key == inkKey) return
    inkKey = key
    ink =
      TextLayout(
        text, root.typesetter, paint, family, fontWeight, flags and ITALIC != 0, lineWidth * density, lineBlock * density, baseline,
        flags and RTL != 0, wordSpacing * density, density,
      ).ink(decor)
  }

  private fun drawText(canvas: Canvas, text: String, tint: Int = color, shadows: Boolean = false) {
    val density = root.density
    canvas.save()
    when (orientation) {
      1, 3, 4 -> {
        canvas.translate(boxWidth * density, 0f)
        canvas.rotate(90f)
      }
      2 -> {
        canvas.translate(0f, boxHeight * density)
        canvas.rotate(-90f)
      }
      5 -> {
        val natural = textPaint().measureText(text)
        if (natural > boxWidth * density) canvas.scale(boxWidth * density / natural, 1f)
      }
    }
    drawLine(canvas, text, tint, shadows)
    canvas.restore()
  }

  private fun glyphs(canvas: Canvas, text: String, paint: TextPaint, gaps: IntArray, gapSizes: FloatArray) {
    val density = root.density
    if (orientation == 3 || orientation == 4) {
      root.typesetter.drawVertical(
        canvas, text, paint, family, fontWeight, flags and ITALIC != 0, baseline * density, orientation == 4,
      )
      return
    }
    root.typesetter.draw(
      canvas, text, paint, family, fontWeight, flags and ITALIC != 0, lineWidth * density, baseline * density, flags and RTL != 0,
      wordSpacing * density, gaps, gapSizes,
    )
  }

  private fun drawLine(canvas: Canvas, text: String, tint: Int, shadows: Boolean) {
    val ink = ink
    if (shadows && ink != null) {
      val density = root.density
      for (shadow in ink.decor.shadows.asReversed()) {
        if (shadow.color ushr 24 == 0) continue
        canvas.save()
        canvas.translate(shadow.x * density, shadow.y * density)
        drawInk(canvas, text, ink, shadow.color, shadow.color, blur(shadow.blur / 2f * density))
        canvas.restore()
      }
    }
    drawInk(canvas, text, ink, tint, null, null, shadows)
  }

  private fun drawInk(
    canvas: Canvas,
    text: String,
    ink: TextInk?,
    glyphColor: Int,
    shadowColor: Int?,
    mask: MaskFilter?,
    highlighted: Boolean = false,
  ) {
    val density = root.density
    val lines = ink?.lines.orEmpty()
    val highlights = if (highlighted) decor?.highlights.orEmpty() else emptyList()
    val vertical = orientation in 1..4
    for (span in highlights) {
      if (span.isText) continue
      fill.color = span.color
      val top = if (vertical) 0f else span.y
      val bottom = if (vertical) boxWidth else span.y + span.height
      canvas.drawRect(span.x * density, top * density, (span.x + span.width) * density, bottom * density, fill)
    }
    fill.maskFilter = mask
    for (line in lines) if (!line.overText) drawInkLine(canvas, line, shadowColor)
    val paint = textPaint()
    paint.maskFilter = mask
    val gaps = ink?.decor?.gaps ?: IntArray(0)
    val gapSizes = ink?.decor?.gapSizes?.let { sizes -> FloatArray(sizes.size) { sizes[it] * density } } ?: FloatArray(0)
    val texts = highlights.filter { it.isText }
    canvas.save()
    for (span in texts) canvas.clipOutRect(span.x * density, -REACH, (span.x + span.width) * density, REACH)
    drawGlyphRun(canvas, text, paint, glyphColor, shadowColor ?: ink?.decor?.strokeColor, gaps, gapSizes)
    canvas.restore()
    for (span in texts) {
      canvas.save()
      canvas.clipRect(span.x * density, -REACH, (span.x + span.width) * density, REACH)
      drawGlyphRun(canvas, text, paint, span.color, ink?.decor?.strokeColor, gaps, gapSizes)
      canvas.restore()
    }
    paint.maskFilter = null
    for (line in lines) if (line.overText) drawInkLine(canvas, line, shadowColor)
    fill.maskFilter = null
    val marker = ink?.markPaint ?: return
    marker.color = shadowColor ?: ink.decor.markColor
    marker.maskFilter = mask
    for (x in ink.marks) {
      canvas.save()
      canvas.translate(x, 0f)
      root.typesetter.draw(canvas, ink.decor.mark, marker, family, fontWeight, flags and ITALIC != 0, ink.markWidth, ink.markBaseline, false, 0f)
      canvas.restore()
    }
    marker.maskFilter = null
  }

  private fun drawGlyphRun(
    canvas: Canvas,
    text: String,
    paint: TextPaint,
    color: Int,
    strokeColor: Int?,
    gaps: IntArray,
    gapSizes: FloatArray,
  ) {
    paint.color = color
    glyphs(canvas, text, paint, gaps, gapSizes)
    val stroke = decor?.strokeWidth ?: 0f
    if (stroke > 0f) {
      paint.style = Paint.Style.STROKE
      paint.strokeWidth = stroke * root.density
      paint.strokeJoin = Paint.Join.MITER
      paint.color = strokeColor ?: color
      glyphs(canvas, text, paint, gaps, gapSizes)
      paint.style = Paint.Style.FILL
      paint.strokeWidth = 0f
    }
  }

  private fun drawInkLine(canvas: Canvas, line: InkLine, shadowColor: Int?) {
    fill.color = shadowColor ?: line.color
    canvas.drawPath(line.path, fill)
  }

  companion object {
    const val NONE = -1
    val sampling: MutableSet<NodeView> = java.util.Collections.newSetFromMap(java.util.WeakHashMap())
    private const val REACH = 1e6f
    private const val RESIZER_LEFT = 4
    private const val RESIZER_DARK = 0x99000000.toInt()
    private const val RESIZER_LIGHT = 0x99ffffff.toInt()
    private val resizerPaint = Paint().apply { style = Paint.Style.STROKE }
    const val STRIDE = 110
    private const val OPACITY = 7
    private val IDENTITY = floatArrayOf(1f, 0f, 0f, 1f, 0f, 0f, 0f, 0f, 1f)
    const val SLOTS = 6
    const val BOX = 0
    const val TEXT = 1
    const val FIELD = 2
    const val TOGGLE = 3
    const val SCROLL = 4
    const val IMAGE = 5
    const val VECTOR = 6

    fun kindOf(id: Int, control: Int, scroll: Int, text: String?, image: String?, vector: Boolean): Int =
      when {
        control == TEXT_FIELD || control == TEXT_AREA -> FIELD
        control == CHECKBOX || control == RADIO -> TOGGLE
        scroll != 0 && id != 0 -> SCROLL
        image != null -> IMAGE
        vector -> VECTOR
        text != null -> TEXT
        else -> BOX
      }
    const val VISIBLE = 1
    const val CLIPS = 1 shl 1
    const val ITALIC = 1 shl 2
    const val DISABLED = 1 shl 3
    const val RTL = 1 shl 4
    const val CHECKED = 1 shl 5
    const val PRESSED = 1 shl 6
    private const val CLIP_TEXT = 3
    const val READONLY = 1 shl 7
    const val APPEARANCE = 1 shl 8
    const val TEXT_FIELD = 1
    const val TEXT_AREA = 2
    const val CHECKBOX = 3
    const val RADIO = 4
    const val MENU_LIST = 5
    const val MENU_LIST_BUTTON = 6
    const val MENU_ARROW_BOX = 15f
    const val HORIZONTAL = 1
    const val VERTICAL = 2
    private const val TEXT_EFFECT = 32
    const val DARK = 1 shl 9
    const val INDETERMINATE = 1 shl 11
    const val STACKING = 1 shl 10
    const val CLIP_CONTENT = 1 shl 12

    private class Palette(
      val accent: Int,
      val border: Int,
      val fill: Int,
      val disabledBorder: Int,
      val disabledAccent: Int,
      val disabledFill: Int,
      val darkMark: Int,
    )

    private val LIGHT =
      Palette(
        accent = 0xFF0075FF.toInt(),
        border = 0xFF767676.toInt(),
        fill = Color.WHITE,
        disabledBorder = 0x4D767676,
        disabledAccent = 0x4D767676,
        disabledFill = 0x99EFEFEF.toInt(),
        darkMark = 0xFF202124.toInt(),
      )

    private val LIGHT_PRESSED =
      Palette(
        accent = 0xFF3793FF.toInt(),
        border = 0xFF8D8D8D.toInt(),
        fill = Color.WHITE,
        disabledBorder = 0x4D767676,
        disabledAccent = 0x4D767676,
        disabledFill = 0x99EFEFEF.toInt(),
        darkMark = 0xFF202124.toInt(),
      )

    private val DARK_PRESSED =
      Palette(
        accent = 0xFF61A9FF.toInt(),
        border = 0xFF6E6E6E.toInt(),
        fill = 0xFF3B3B3B.toInt(),
        disabledBorder = 0x4D858585,
        disabledAccent = 0x4D858585,
        disabledFill = 0x4D3B3B3B,
        darkMark = 0xFF3B3B3B.toInt(),
      )

    private val DARK_PALETTE =
      Palette(
        accent = 0xFF99C8FF.toInt(),
        border = 0xFF858585.toInt(),
        fill = 0xFF3B3B3B.toInt(),
        disabledBorder = 0x4D858585,
        disabledAccent = 0x4D858585,
        disabledFill = 0x4D3B3B3B,
        darkMark = 0xFF3B3B3B.toInt(),
      )

    private fun luminance(color: Int): Double {
      fun channel(value: Int): Double {
        val c = value / 255.0
        return if (c <= 0.03928) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
      }
      return 0.2126 * channel(Color.red(color)) + 0.7152 * channel(Color.green(color)) + 0.0722 * channel(Color.blue(color))
    }

    private fun contrasting(background: Int, dark: Int): Int {
      val light = luminance(background)
      val withWhite = 1.05 / (light + 0.05)
      val withDark = (light + 0.05) / (luminance(dark) + 0.05)
      return if (withWhite >= withDark) Color.WHITE else dark
    }
  }
}

internal const val SNAPSHOT_SCHEME = "nativium-snapshot:"
