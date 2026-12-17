// Generated from media.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import dev.nativium.SnMediaView
import androidx.annotation.Keep
import dev.nativium.BlobRef
import dev.nativium.DOMException
import dev.nativium.JSFunction
import dev.nativium.JSONValue
import dev.nativium.NativeModule
import dev.nativium.NativeNode
import dev.nativium.NativeObject
import dev.nativium.NativeReader
import dev.nativium.NativeRecord
import dev.nativium.NativeResult
import dev.nativium.NativeSurface
import dev.nativium.NativeViewInstance
import dev.nativium.NativeWriter
import dev.nativium.nativeEnum
import kotlinx.coroutines.flow.Flow
import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal data class MediaCueShadow(
  val x: Double,
  val y: Double,
  val blur: Double,
  val color: List<Double>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.x)
    w.f64(this.y)
    w.f64(this.blur)
    w.array(this.color) { x1 -> this.f64(x1) }
  }

  companion object {
    fun read(r: NativeReader): MediaCueShadow = MediaCueShadow(x = r.f64(), y = r.f64(), blur = r.f64(), color = r.array { this.f64() })
  }
}

internal data class MediaCueRun(
  val text: String,
  val bold: Boolean,
  val italic: Boolean,
  val underline: Boolean,
  val through: Boolean,
  val color: List<Double>,
  val background: List<Double>,
  val size: Double,
  val family: String,
  val shadows: List<MediaCueShadow>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.text)
    w.bool(this.bold)
    w.bool(this.italic)
    w.bool(this.underline)
    w.bool(this.through)
    w.array(this.color) { x1 -> this.f64(x1) }
    w.array(this.background) { x1 -> this.f64(x1) }
    w.f64(this.size)
    w.string(this.family)
    w.array(this.shadows) { x1 -> x1.write(this) }
  }

  companion object {
    fun read(r: NativeReader): MediaCueRun = MediaCueRun(text = r.string(), bold = r.bool(), italic = r.bool(), underline = r.bool(), through = r.bool(), color = r.array { this.f64() }, background = r.array { this.f64() }, size = r.f64(), family = r.string(), shadows = r.array { MediaCueShadow.read(this) })
  }
}

internal data class MediaCueOutline(
  val start: Double,
  val end: Double,
  val width: Double,
  val offset: Double,
  val style: String,
  val color: List<Double>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.start)
    w.f64(this.end)
    w.f64(this.width)
    w.f64(this.offset)
    w.string(this.style)
    w.array(this.color) { x1 -> this.f64(x1) }
  }

  companion object {
    fun read(r: NativeReader): MediaCueOutline = MediaCueOutline(start = r.f64(), end = r.f64(), width = r.f64(), offset = r.f64(), style = r.string(), color = r.array { this.f64() })
  }
}

internal data class MediaCue(
  val runs: List<MediaCueRun>,
  val outlines: List<MediaCueOutline>,
  val left: Double,
  val width: Double,
  val textAlign: String,
  val line: Double,
  val snapToLines: Boolean,
  val lineAlign: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.array(this.runs) { x1 -> x1.write(this) }
    w.array(this.outlines) { x1 -> x1.write(this) }
    w.f64(this.left)
    w.f64(this.width)
    w.string(this.textAlign)
    w.f64(this.line)
    w.bool(this.snapToLines)
    w.string(this.lineAlign)
  }

  companion object {
    fun read(r: NativeReader): MediaCue = MediaCue(runs = r.array { MediaCueRun.read(this) }, outlines = r.array { MediaCueOutline.read(this) }, left = r.f64(), width = r.f64(), textAlign = r.string(), line = r.f64(), snapToLines = r.bool(), lineAlign = r.string())
  }
}

internal data class MediaMetadata(
  val duration: Double,
  val live: Boolean,
  val width: Double,
  val height: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.duration)
    w.bool(this.live)
    w.f64(this.width)
    w.f64(this.height)
  }

  companion object {
    fun read(r: NativeReader): MediaMetadata = MediaMetadata(duration = r.f64(), live = r.bool(), width = r.f64(), height = r.f64())
  }
}

internal data class MediaLevel(
  val level: Int,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.int(this.level)
  }

  companion object {
    fun read(r: NativeReader): MediaLevel = MediaLevel(level = r.int())
  }
}

internal data class MediaBuffered(
  val buffered: List<List<Double>>,
  val seekable: List<List<Double>>,
  val done: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.array(this.buffered) { x1 -> this.array(x1) { x2 -> this.f64(x2) } }
    w.array(this.seekable) { x1 -> this.array(x1) { x2 -> this.f64(x2) } }
    w.bool(this.done)
  }

  companion object {
    fun read(r: NativeReader): MediaBuffered = MediaBuffered(buffered = r.array { this.array { this.f64() } }, seekable = r.array { this.array { this.f64() } }, done = r.bool())
  }
}

internal data class MediaTime(
  val time: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.time)
  }

  companion object {
    fun read(r: NativeReader): MediaTime = MediaTime(time = r.f64())
  }
}

internal data class MediaFailure(
  val code: Int,
  val message: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.int(this.code)
    w.string(this.message)
  }

  companion object {
    fun read(r: NativeReader): MediaFailure = MediaFailure(code = r.int(), message = r.string())
  }
}

internal data class MediaAction(
  val action: String,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.action)
  }

  companion object {
    fun read(r: NativeReader): MediaAction = MediaAction(action = r.string())
  }
}

internal data class MediaVolume(
  val volume: Double,
  val muted: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.volume)
    w.bool(this.muted)
  }

  companion object {
    fun read(r: NativeReader): MediaVolume = MediaVolume(volume = r.f64(), muted = r.bool())
  }
}

internal data class MediaFullscreen(
  val active: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.bool(this.active)
  }

  companion object {
    fun read(r: NativeReader): MediaFullscreen = MediaFullscreen(active = r.bool())
  }
}

internal data class MediaPoster(
  val width: Double,
  val height: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.width)
    w.f64(this.height)
  }

  companion object {
    fun read(r: NativeReader): MediaPoster = MediaPoster(width = r.f64(), height = r.f64())
  }
}

internal data class MediaPicture(
  val active: Boolean,
  val width: Double,
  val height: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.bool(this.active)
    w.f64(this.width)
    w.f64(this.height)
  }

  companion object {
    fun read(r: NativeReader): MediaPicture = MediaPicture(active = r.bool(), width = r.f64(), height = r.f64())
  }
}

internal data class MediaFrame(
  val id: Int,
  val width: Int,
  val height: Int,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.int(this.id)
    w.int(this.width)
    w.int(this.height)
  }

  companion object {
    fun read(r: NativeReader): MediaFrame = MediaFrame(id = r.int(), width = r.int(), height = r.int())
  }
}

internal data class MediaQuality(
  val total: Int,
  val dropped: Int,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.int(this.total)
    w.int(this.dropped)
  }

  companion object {
    fun read(r: NativeReader): MediaQuality = MediaQuality(total = r.int(), dropped = r.int())
  }
}

internal data class MediaSourceFormat(
  val kind: String,
  val codec: String,
  val config: ByteArray,
  val width: Double,
  val height: Double,
  val channels: Double,
  val rate: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.kind)
    w.string(this.codec)
    w.buffer(this.config)
    w.f64(this.width)
    w.f64(this.height)
    w.f64(this.channels)
    w.f64(this.rate)
  }

  companion object {
    fun read(r: NativeReader): MediaSourceFormat = MediaSourceFormat(kind = r.string(), codec = r.string(), config = r.buffer(), width = r.f64(), height = r.f64(), channels = r.f64(), rate = r.f64())
  }
}

internal data class SnMediaProps(
  val kind: String,
  val src: String,
  val track: Int,
  val controls: Boolean,
  val controlsList: String,
  val poster: String,
  val showPoster: Boolean,
  val playing: Boolean,
  val muted: Boolean,
  val volume: Double,
  val rate: Double,
  val preload: String,
  val fit: String,
  val position: List<Double>,
  val rendering: String,
  val cues: List<MediaCue>,
  val source: Int,
  val tap: Int,
  val sourceDuration: Double,
  val sourceEnded: Boolean,
  val sourceTracks: Int,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.kind)
    w.string(this.src)
    w.int(this.track)
    w.bool(this.controls)
    w.string(this.controlsList)
    w.string(this.poster)
    w.bool(this.showPoster)
    w.bool(this.playing)
    w.bool(this.muted)
    w.f64(this.volume)
    w.f64(this.rate)
    w.string(this.preload)
    w.string(this.fit)
    w.array(this.position) { x1 -> this.f64(x1) }
    w.string(this.rendering)
    w.array(this.cues) { x1 -> x1.write(this) }
    w.int(this.source)
    w.int(this.tap)
    w.f64(this.sourceDuration)
    w.bool(this.sourceEnded)
    w.int(this.sourceTracks)
  }

  companion object {
    fun read(r: NativeReader): SnMediaProps = SnMediaProps(kind = r.string(), src = r.string(), track = r.int(), controls = r.bool(), controlsList = r.string(), poster = r.string(), showPoster = r.bool(), playing = r.bool(), muted = r.bool(), volume = r.f64(), rate = r.f64(), preload = r.string(), fit = r.string(), position = r.array { this.f64() }, rendering = r.string(), cues = r.array { MediaCue.read(this) }, source = r.int(), tap = r.int(), sourceDuration = r.f64(), sourceEnded = r.bool(), sourceTracks = r.int())
  }
}

internal data class SnMediaSize(
  val width: Double,
  val height: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.width)
    w.f64(this.height)
  }

  companion object {
    fun read(r: NativeReader): SnMediaSize = SnMediaSize(width = r.f64(), height = r.f64())
  }
}

internal abstract class SnMediaSpec : NativeModule("sn.media", "7354f1d152af64d6") {
  final override val nativeSignatures: Array<String> = arrayOf("(I)D", "(DI)[B", "(D)V", "(DD)V", "(DZ)V", "(DI)[B", "(DZ)V", "(D)[B", "(DII)V", "(DILjava/nio/ByteBuffer;)V", "(DILjava/nio/ByteBuffer;)V", "", "", "", "", "", "", "", "", "", "", "", "", "", "")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      11 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Metadata, active)
      12 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Ready, active)
      13 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Buffered, active)
      14 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Time, active)
      15 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Seeked, active)
      16 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Ended, active)
      17 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Error, active)
      18 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.User, active)
      19 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Volume, active)
      20 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Seek, active)
      21 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Fullscreen, active)
      22 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Poster, active)
      23 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Picture, active)
      24 -> nativeObject<SnMediaInstanceSpec>(target)?.observe(SnMediaInstanceObservable.Resize, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Int): Double {
    val r = nativeReader()
    val a1 = SnMediaProps.read(r)
    return nativeSend(SnMediaInstance(a0, a1))
  }

  @Keep
  protected fun __sn1(o: Double, a0: Int): ByteArray {
    val self = nativeRequire<SnMediaInstanceSpec>(o)
    val r = nativeReader()
    val a1 = SnMediaProps.read(r)
    val value = self.update(a0, a1)
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn2(o: Double) {
    val self = nativeRequire<SnMediaInstanceSpec>(o)
    self.close()
  }

  @Keep
  protected fun __sn3(o: Double, a0: Double) {
    val self = nativeRequire<SnMediaInstanceSpec>(o)
    self.seek(a0)
  }

  @Keep
  protected fun __sn4(o: Double, a0: Boolean) {
    val self = nativeRequire<SnMediaInstanceSpec>(o)
    self.fullscreen(a0)
  }

  @Keep
  protected fun __sn5(o: Double, a0: Int): ByteArray {
    val self = nativeRequire<SnMediaInstanceSpec>(o)
    val value = self.frame(a0)
    val w = nativeWriter()
    w.optional(value) { x1 -> x1.write(this) }
    return w.bytes()
  }

  @Keep
  protected fun __sn6(o: Double, a0: Boolean) {
    val self = nativeRequire<SnMediaInstanceSpec>(o)
    self.pictureInPicture(a0)
  }

  @Keep
  protected fun __sn7(o: Double): ByteArray {
    val self = nativeRequire<SnMediaInstanceSpec>(o)
    val value = self.quality()
    val w = nativeWriter()
    value.write(w)
    return w.bytes()
  }

  @Keep
  protected fun __sn8(o: Double, a0: Int, a1: Int) {
    val self = nativeRequire<SnMediaInstanceSpec>(o)
    val r = nativeReader()
    val a2 = MediaSourceFormat.read(r)
    self.sourceFormat(a0, a1, a2)
  }

  @Keep
  protected fun __sn9(o: Double, a0: Int, a1: java.nio.ByteBuffer) {
    val self = nativeRequire<SnMediaInstanceSpec>(o)
    self.sourceFrames(a0, a1)
  }

  @Keep
  protected fun __sn10(o: Double, a0: Int, a1: java.nio.ByteBuffer) {
    val self = nativeRequire<SnMediaInstanceSpec>(o)
    self.sourceRemove(a0, a1)
  }
}

internal enum class SnMediaInstanceObservable {
  Metadata,
  Ready,
  Buffered,
  Time,
  Seeked,
  Ended,
  Error,
  User,
  Volume,
  Seek,
  Fullscreen,
  Poster,
  Picture,
  Resize,
}

internal abstract class SnMediaInstanceSpec : NativeObject() {
  final override val nativeModuleName: String = "sn.media"

  abstract fun update(changed: Int, props: SnMediaProps): SnMediaSize

  abstract fun close()

  abstract fun seek(time: Double)

  abstract fun fullscreen(isActive: Boolean)

  abstract fun frame(previous: Int): MediaFrame?

  abstract fun pictureInPicture(isActive: Boolean)

  abstract fun quality(): MediaQuality

  abstract fun sourceFormat(track: Int, format: Int, described: MediaSourceFormat)

  abstract fun sourceFrames(track: Int, packed: java.nio.ByteBuffer)

  abstract fun sourceRemove(track: Int, ids: java.nio.ByteBuffer)

  open fun observe(member: SnMediaInstanceObservable, active: Boolean) {}

  fun emitMetadata(detail: MediaMetadata) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(11, w)
  }

  fun emitReady(detail: MediaLevel) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(12, w)
  }

  fun emitBuffered(detail: MediaBuffered) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(13, w)
  }

  fun emitTime(detail: MediaTime) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(14, w)
  }

  fun emitSeeked(detail: MediaTime) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(15, w)
  }

  fun emitEnded() {
    nativeEmit(16, null)
  }

  fun emitError(detail: MediaFailure) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(17, w)
  }

  fun emitUser(detail: MediaAction) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(18, w)
  }

  fun emitVolume(detail: MediaVolume) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(19, w)
  }

  fun emitSeek(detail: MediaTime) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(20, w)
  }

  fun emitFullscreen(detail: MediaFullscreen) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(21, w)
  }

  fun emitPoster(detail: MediaPoster) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(22, w)
  }

  fun emitPicture(detail: MediaPicture) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(23, w)
  }

  fun emitResize(detail: SnMediaSize) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(24, w)
  }
}

@JvmInline
internal value class SnMediaChanges(val bits: Int) {
  val kind: Boolean get() = bits and 1 != 0
  val src: Boolean get() = bits and 2 != 0
  val track: Boolean get() = bits and 4 != 0
  val controls: Boolean get() = bits and 8 != 0
  val controlsList: Boolean get() = bits and 16 != 0
  val poster: Boolean get() = bits and 32 != 0
  val showPoster: Boolean get() = bits and 64 != 0
  val playing: Boolean get() = bits and 128 != 0
  val muted: Boolean get() = bits and 256 != 0
  val volume: Boolean get() = bits and 512 != 0
  val rate: Boolean get() = bits and 1024 != 0
  val preload: Boolean get() = bits and 2048 != 0
  val fit: Boolean get() = bits and 4096 != 0
  val position: Boolean get() = bits and 8192 != 0
  val rendering: Boolean get() = bits and 16384 != 0
  val cues: Boolean get() = bits and 32768 != 0
  val source: Boolean get() = bits and 65536 != 0
  val tap: Boolean get() = bits and 131072 != 0
  val sourceDuration: Boolean get() = bits and 262144 != 0
  val sourceEnded: Boolean get() = bits and 524288 != 0
  val sourceTracks: Boolean get() = bits and 1048576 != 0

  companion object {
    val All = SnMediaChanges(2097151)
  }
}

internal class SnMediaEvents internal constructor(internal val instance: SnMediaInstance) {
  fun metadata(detail: MediaMetadata) = instance.emitMetadata(detail)

  fun ready(detail: MediaLevel) = instance.emitReady(detail)

  fun buffered(detail: MediaBuffered) = instance.emitBuffered(detail)

  fun time(detail: MediaTime) = instance.emitTime(detail)

  fun seeked(detail: MediaTime) = instance.emitSeeked(detail)

  fun ended() = instance.emitEnded()

  fun error(detail: MediaFailure) = instance.emitError(detail)

  fun user(detail: MediaAction) = instance.emitUser(detail)

  fun volume(detail: MediaVolume) = instance.emitVolume(detail)

  fun seek(detail: MediaTime) = instance.emitSeek(detail)

  fun fullscreen(detail: MediaFullscreen) = instance.emitFullscreen(detail)

  fun poster(detail: MediaPoster) = instance.emitPoster(detail)

  fun picture(detail: MediaPicture) = instance.emitPicture(detail)

  fun invalidateSize() = instance.invalidateSize()
}

internal interface SnMediaViewSpec {
  fun update(props: SnMediaProps, changed: SnMediaChanges)

  fun close() {}

  fun seek(time: Double)

  fun fullscreen(isActive: Boolean)

  fun frame(previous: Int): MediaFrame?

  fun pictureInPicture(isActive: Boolean)

  fun quality(): MediaQuality

  fun sourceFormat(track: Int, format: Int, described: MediaSourceFormat)

  fun sourceFrames(track: Int, packed: java.nio.ByteBuffer)

  fun sourceRemove(track: Int, ids: java.nio.ByteBuffer)
}

internal class SnMediaViewModule : SnMediaSpec()

internal class SnMediaInstance(private val node: Int, @Suppress("UNUSED_PARAMETER") props: SnMediaProps) : SnMediaInstanceSpec(), NativeViewInstance {
  private val events = SnMediaEvents(this)
  private var view: SnMediaView? = null

  override fun update(changed: Int, props: SnMediaProps): SnMediaSize {
    val current = view
    if (current != null) {
      current.update(props, SnMediaChanges(changed))
    } else {
      val created = SnMediaView(nativeContext(), events).also { it.update(props, SnMediaChanges.All) }
      view = created
      nativeEmbed(created, node) { invalidateSize() }
    }
    return measured()
  }

  override fun close() {
    view?.close()
    nativeEmbed(null, node) {}
    view = null
  }

  internal fun invalidateSize() {
    emitResize(measured())
  }

  private fun measured(): SnMediaSize {
    val current = view ?: return SnMediaSize(0.0, 0.0)
    val (width, height) = nativeMeasure(current)
    return SnMediaSize(width, height)
  }

  private fun mounted(): SnMediaView = view ?: throw DOMException.invalidState("the sn.media view isn't mounted")

  override fun seek(time: Double) = mounted().seek(time)

  override fun fullscreen(isActive: Boolean) = mounted().fullscreen(isActive)

  override fun frame(previous: Int): MediaFrame? = mounted().frame(previous)

  override fun pictureInPicture(isActive: Boolean) = mounted().pictureInPicture(isActive)

  override fun quality(): MediaQuality = mounted().quality()

  override fun sourceFormat(track: Int, format: Int, described: MediaSourceFormat) = mounted().sourceFormat(track, format, described)

  override fun sourceFrames(track: Int, packed: java.nio.ByteBuffer) = mounted().sourceFrames(track, packed)

  override fun sourceRemove(track: Int, ids: java.nio.ByteBuffer) = mounted().sourceRemove(track, ids)
}
