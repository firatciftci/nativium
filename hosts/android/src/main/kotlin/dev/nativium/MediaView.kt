package dev.nativium

import android.app.Activity
import android.app.Dialog
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.view.TextureView
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.mediacodec.MediaCodecDecoderException
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.flac.FlacExtractor
import androidx.media3.extractor.mkv.MatroskaExtractor
import androidx.media3.extractor.mp3.Mp3Extractor
import androidx.media3.extractor.mp4.FragmentedMp4Extractor
import androidx.media3.extractor.mp4.Mp4Extractor
import androidx.media3.extractor.ogg.OggExtractor
import androidx.media3.extractor.ts.AdtsExtractor
import androidx.media3.extractor.wav.WavExtractor
import androidx.media3.ui.PlayerControlView
import androidx.media3.ui.PlayerView
import dev.nativium.specs.MediaAction
import dev.nativium.specs.MediaBuffered
import dev.nativium.specs.MediaFailure
import dev.nativium.specs.MediaFrame
import dev.nativium.specs.MediaFullscreen
import dev.nativium.specs.MediaLevel
import dev.nativium.specs.MediaMetadata
import dev.nativium.specs.MediaPicture
import dev.nativium.specs.MediaPoster
import dev.nativium.specs.MediaQuality
import dev.nativium.specs.MediaSourceFormat
import dev.nativium.specs.MediaTime
import dev.nativium.specs.SnMediaChanges
import dev.nativium.specs.SnMediaEvents
import dev.nativium.specs.SnMediaProps
import dev.nativium.specs.SnMediaViewSpec
import java.nio.ByteBuffer
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

internal fun mediaAttributes(): AudioAttributes =
  AudioAttributes.Builder().setUsage(AudioSessionPolicy.usage).setContentType(AudioSessionPolicy.contentType).build()

@OptIn(UnstableApi::class)
internal class SnMediaView(
  context: Context,
  private val events: SnMediaEvents,
) : FrameLayout(context), Player.Listener, TextureView.SurfaceTextureListener, SnMediaViewSpec {
  private val failedDecoders = HashSet<String>()
  private val tap = AudioTap()
  private var tapSource = 0
  private var hasRenderedFrame = false

  @Suppress("DEPRECATION")
  private val player =
    ExoPlayer.Builder(
      context,
      ChromiumRenderers(context, failedDecoders, tap),
      DefaultMediaSourceFactory(
        DataSource.Factory { BlobDataSource(context, DefaultDataSource.Factory(context).createDataSource()) },
        ExtractorsFactory {
          arrayOf(
            FragmentedMp4Extractor(),
            Mp4Extractor(),
            MatroskaExtractor(),
            OggExtractor(),
            Mp3Extractor(),
            AdtsExtractor(),
            WavExtractor(),
            FlacExtractor(),
          )
        },
      ),
    ).build()
  private val texture = TextureView(context)
  private val stream = TrackSurface(context) { fitVideo() }
  private val posterView = ImageView(context)
  private val cueOverlay = CueOverlay(context)
  private val controls = PlayerControlView(context)
  private val main = Handler(Looper.getMainLooper())
  private val transform = Matrix()
  private var source = ""
  private var hasMetadata = false
  private var isSeeking = false
  private var isApplying = false
  private var level = 0
  private val root get() = events.instance.nativeView
  private var posterBitmap: Bitmap? = null
  private var posterLoading: Loading? = null
  private var dialog: Dialog? = null
  private var pictureSession: PictureInPictureSession? = null
  private var sourcePlayer: SourcePlayer? = null
  private val activePlayer: ExoPlayer get() = sourcePlayer?.exo ?: player
  private val ticker = object : Runnable {
    override fun run() {
      if (hasMetadata && !isSeeking) {
        time(player.currentPosition / 1000.0)
        buffered()
      }
      if (player.isPlaying) main.postDelayed(this, 250)
    }
  }

  var kind = "video"
    set(value) {
      field = value
      texture.visibility = if (value == "audio") GONE else VISIBLE
    }

  var showsControls = false
    set(value) {
      field = value
      controls.visibility = if (value) VISIBLE else GONE
      if (value) controls.show()
    }

  var poster = ""
    set(value) {
      if (value == field) return
      field = value
      loadPoster(value)
    }

  var showsPoster = true
    set(value) {
      field = value
      posterView.visibility = if (value && posterBitmap != null) VISIBLE else GONE
    }

  var wantsPlaying = false
    set(value) {
      if (value == field) return
      field = value
      apply()
    }

  var isMuted = false
    set(value) {
      field = value
      player.volume = if (value) 0f else volume
      updateTaps()
      sourcePlayer?.setVolume(player.volume)
    }

  var volume = 1f
    set(value) {
      field = value
      player.volume = if (isMuted) 0f else value
      updateTaps()
      sourcePlayer?.setVolume(player.volume)
    }

  var rate = 1f
    set(value) {
      field = value
      if (value > 0) player.setPlaybackSpeed(value)
      sourcePlayer?.setRate(value)
    }

  var fit = "contain"
    set(value) {
      field = value
      fitVideo()
    }

  var position = listOf(0.5, 0.5)
    set(value) {
      field = value
      fitVideo()
    }

  init {
    setBackgroundColor(Color.TRANSPARENT)
    player.setAudioAttributes(mediaAttributes(), false)
    player.addListener(this)
    texture.surfaceTextureListener = this
    player.setVideoTextureView(texture)
    addView(texture, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    stream.visibility = INVISIBLE
    addView(stream, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    posterView.scaleType = ImageView.ScaleType.FIT_CENTER
    posterView.visibility = GONE
    addView(posterView, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    addView(cueOverlay, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    controls.player = player
    controls.showTimeoutMs = 3000
    controls.visibility = GONE
    @Suppress("DEPRECATION")
    controls.setOnFullScreenModeChangedListener { isFull -> fullscreen(isFull) }
    addView(controls, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    setOnClickListener { if (showsControls) controls.show() }
  }

  override fun update(props: SnMediaProps, changed: SnMediaChanges) {
    if (changed.kind) kind = props.kind
    if (changed.controls) showsControls = props.controls
    if (changed.controlsList) applyControlsList(props.controlsList)
    if (changed.poster) poster = props.poster
    if (changed.showPoster) showsPoster = props.showPoster
    if (changed.muted) isMuted = props.muted
    if (changed.volume) volume = props.volume.toFloat()
    if (changed.rate) rate = props.rate.toFloat()
    if (changed.fit) fit = props.fit
    if (changed.position) position = props.position
    if (changed.cues) cueOverlay.cues = props.cues
    if (changed.tap) {
      tapSource = props.tap
      updateTaps()
    }
    if (changed.src) load(props.src)
    if (changed.source) attachSource(props.source)
    sourcePlayer?.let { source ->
      if (changed.source || changed.sourceDuration) source.setDuration(props.sourceDuration)
      if (changed.source || changed.sourceEnded) source.setEnded(props.sourceEnded)
      if (changed.source || changed.sourceTracks) source.setExpected(props.sourceTracks)
    }
    if (changed.track) stream.track = props.track
    if (changed.playing) wantsPlaying = props.playing
  }

  private fun updateTaps() {
    for (each in listOfNotNull(tap, sourcePlayer?.tap)) {
      each.source = tapSource
      each.gain = player.volume
    }
  }

  private fun attachSource(id: Int) {
    sourcePlayer?.close(texture)
    sourcePlayer = null
    if (id == 0) {
      player.setVideoTextureView(texture)
      controls.player = player
      return
    }
    player.clearVideoTextureView(texture)
    val source = SourcePlayer(context, texture)
    source.onTime = ::time
    source.onSeeked = { time -> events.seeked(MediaTime(time)) }
    source.onEnded = { events.ended() }
    source.onError = { message -> events.error(MediaFailure(3, message)) }
    source.onSize = { fitVideo() }
    source.setVolume(if (isMuted) 0f else volume)
    source.setRate(rate)
    sourcePlayer = source
    updateTaps()
    controls.player = source.exo
    apply()
  }

  override fun sourceFormat(track: Int, format: Int, described: MediaSourceFormat) {
    sourcePlayer?.format(track, format, described)
  }

  override fun sourceFrames(track: Int, packed: ByteBuffer) {
    sourcePlayer?.frames(track, packed)
  }

  override fun sourceRemove(track: Int, ids: ByteBuffer) {
    sourcePlayer?.remove(track, ids)
  }

  private fun load(src: String) {
    if (src == source) return
    source = src
    hasMetadata = false
    hasRenderedFrame = false
    failedDecoders.clear()
    level = 0
    if (src.isEmpty()) {
      player.clearMediaItems()
      return
    }
    player.setMediaItem(MediaItem.fromUri(root?.appFiles?.uri(src) ?: src))
    player.prepare()
  }

  private fun apply() {
    sourcePlayer?.let { source ->
      if (wantsPlaying) source.exo.setAudioAttributes(mediaAttributes(), false)
      source.setPlaying(wantsPlaying)
      return
    }
    isApplying = true
    if (wantsPlaying) player.setAudioAttributes(mediaAttributes(), false)
    player.playWhenReady = wantsPlaying && hasMetadata
    isApplying = false
    if (player.playWhenReady) main.post(ticker)
  }

  override fun onPlaybackStateChanged(playbackState: Int) {
    when (playbackState) {
      Player.STATE_READY -> {
        if (!hasMetadata) {
          hasMetadata = true
          val duration = player.duration
          val (width, height) = naturalSize()
          events.metadata(
            MediaMetadata(
              if (duration == C.TIME_UNSET) 0.0 else duration / 1000.0,
              duration == C.TIME_UNSET,
              width,
              height,
            ),
          )
          buffered()
          apply()
        }
        if (isSeeking) {
          isSeeking = false
          events.seeked(MediaTime(player.currentPosition / 1000.0))
          level = 0
          apply()
        }
        ready(4)
      }
      Player.STATE_BUFFERING -> if (hasMetadata) ready(2)
      Player.STATE_ENDED -> events.ended()
      else -> Unit
    }
  }

  private fun naturalSize(): Pair<Double, Double> {
    val size = player.videoSize
    if (size.width > 0 && size.height > 0) return size.width * size.pixelWidthHeightRatio.toDouble() to size.height.toDouble()
    val group = player.currentTracks.groups.firstOrNull { it.type == C.TRACK_TYPE_VIDEO && it.isSelected } ?: return 0.0 to 0.0
    val format = (0 until group.length).firstOrNull(group::isTrackSelected)?.let(group::getTrackFormat) ?: return 0.0 to 0.0
    if (format.width <= 0 || format.height <= 0) return 0.0 to 0.0
    val width = format.width * format.pixelWidthHeightRatio.toDouble()
    val height = format.height.toDouble()
    return if (format.rotationDegrees % 180 == 0) width to height else height to width
  }

  private fun ready(next: Int) {
    if (next == level) return
    level = next
    events.ready(MediaLevel(next))
  }

  private fun time(seconds: Double) = events.instance.nativeLatest { events.time(MediaTime(seconds)) }

  private fun buffered() {
    val duration = player.duration.takeIf { it != C.TIME_UNSET }?.div(1000.0) ?: 0.0
    val end = player.bufferedPosition / 1000.0
    val ranges = MediaBuffered(listOf(listOf(0.0, end)), listOf(listOf(0.0, duration)), duration > 0 && end >= duration - 0.05)
    events.instance.nativeLatest { events.buffered(ranges) }
  }

  override fun onRenderedFirstFrame() {
    hasRenderedFrame = true
  }

  override fun onPlayerError(error: PlaybackException) {
    val decoder = generateSequence<Throwable>(error) { it.cause }.filterIsInstance<MediaCodecDecoderException>().firstOrNull()?.codecInfo?.name
    if (decoder != null && !hasRenderedFrame && failedDecoders.add(decoder)) {
      player.prepare()
      return
    }
    val code = when {
      !hasMetadata -> 4
      error.errorCode in 2000..2999 -> 2
      else -> 3
    }
    events.error(MediaFailure(code, error.message ?: "MEDIA_ELEMENT_ERROR: Format error"))
  }

  override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) {
    if (isApplying || !hasMetadata || reason != Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST) return
    if (playWhenReady == wantsPlaying) return
    wantsPlaying = playWhenReady
    events.user(MediaAction(if (playWhenReady) "play" else "pause"))
  }

  override fun onIsPlayingChanged(isPlaying: Boolean) {
    if (isPlaying) main.post(ticker)
  }

  override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
    if (reason != Player.DISCONTINUITY_REASON_SEEK || isSeeking || !hasMetadata) return
    val time = newPosition.positionMs / 1000.0
    events.seek(MediaTime(time))
    events.seeked(MediaTime(time))
  }

  override fun onVideoSizeChanged(videoSize: VideoSize) {
    fitVideo()
  }

  override fun seek(time: Double) {
    sourcePlayer?.let { source ->
      source.seek(time)
      return
    }
    isSeeking = true
    player.seekTo((time * 1000).toLong())
  }

  override fun fullscreen(isActive: Boolean) {
    if (!isActive) {
      dialog?.dismiss()
      return
    }
    if (dialog != null || kind != "video") return
    val activity = (context as? android.app.Activity) ?: return
    val full = PlayerView(activity)
    full.setBackgroundColor(Color.BLACK)
    full.player = player
    full.setFullscreenButtonState(true)
    full.setFullscreenButtonClickListener { dialog?.dismiss() }
    val opened = Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
    opened.setContentView(full, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    opened.setOnDismissListener {
      full.player = null
      player.setVideoTextureView(texture)
      dialog = null
      events.fullscreen(MediaFullscreen(false))
    }
    dialog = opened
    opened.show()
    events.fullscreen(MediaFullscreen(true))
  }

  private fun applyControlsList(value: String) {
    val tokens = value.lowercase().split(Regex("\\s+")).toSet()
    @Suppress("DEPRECATION")
    controls.setOnFullScreenModeChangedListener(
      if ("nofullscreen" in tokens) null else PlayerControlView.OnFullScreenModeChangedListener { isFull -> fullscreen(isFull) },
    )
  }

  override fun pictureInPicture(isActive: Boolean) {
    val activity = context as? Activity
    val current = pictureSession
    if (!isActive) {
      if (current == null) events.picture(MediaPicture(false, 0.0, 0.0)) else PictureInPictureActivity.close(current)
      return
    }
    if (activity == null || Build.VERSION.SDK_INT < 30 || kind != "video" || stream.track != 0) {
      events.picture(MediaPicture(false, 0.0, 0.0))
      return
    }
    if (current != null && PictureInPictureActivity.report(current)) return
    val session =
      current
        ?: PictureInPictureSession(
          attach = { surface -> activePlayer.setVideoTextureView(surface) },
          detach = { activePlayer.setVideoTextureView(texture) },
          changed = { active, width, height ->
            if (!active) pictureSession = null
            events.picture(MediaPicture(active, width, height))
          },
          dismissed = { events.user(MediaAction("pause")) },
          aspect = { pictureAspect() },
        )
    pictureSession = session
    val bounds = Rect()
    getGlobalVisibleRect(bounds)
    PictureInPictureActivity.open(activity, session, bounds)
  }

  private fun pictureAspect(): Rational {
    val size = activePlayer.videoSize
    if (size.width <= 0 || size.height <= 0) return Rational(16, 9)
    val value = size.width.toFloat() * size.pixelWidthHeightRatio / size.height
    return when {
      value > 2.39f -> Rational(239, 100)
      value < 1 / 2.39f -> Rational(100, 239)
      else -> Rational((value * 1000).toInt(), 1000)
    }
  }

  override fun quality(): MediaQuality {
    val counters = activePlayer.videoDecoderCounters ?: return MediaQuality(0, 0)
    counters.ensureUpdated()
    val dropped = counters.droppedBufferCount
    return MediaQuality(counters.renderedOutputBufferCount + counters.skippedOutputBufferCount + dropped, dropped)
  }

  override fun frame(previous: Int): MediaFrame? {
    val id = previous
    if (stream.isAttached) return stream.frame(id)
    val frameWidth = activePlayer.videoSize.width
    val frameHeight = activePlayer.videoSize.height
    if (frameWidth <= 0 || frameHeight <= 0 || !texture.isAvailable) return null
    val bitmap = texture.getBitmap(frameWidth, frameHeight) ?: return null
    val buffer = ByteBuffer.allocateDirect(bitmap.byteCount)
    bitmap.copyPixelsToBuffer(buffer)
    bitmap.recycle()
    val stored = CanvasBridge.putImage(id, frameWidth, frameHeight, buffer)
    return if (stored == 0) null else MediaFrame(stored, frameWidth, frameHeight)
  }

  private fun fitVideo() {
    val size = activePlayer.videoSize
    val boxWidth = width.toFloat()
    val boxHeight = height.toFloat()
    val videoWidth = if (stream.isAttached) stream.videoWidth.toFloat() else size.width * size.pixelWidthHeightRatio
    val videoHeight = if (stream.isAttached) stream.videoHeight.toFloat() else size.height.toFloat()
    if (videoWidth <= 0 || videoHeight <= 0 || boxWidth <= 0 || boxHeight <= 0) return
    val contain = min(boxWidth / videoWidth, boxHeight / videoHeight)
    val density = resources.displayMetrics.density
    val scale = when (fit) {
      "fill" -> 0f
      "cover" -> max(boxWidth / videoWidth, boxHeight / videoHeight)
      "none" -> density
      "scale-down" -> min(contain, density)
      else -> contain
    }
    val drawnWidth = if (scale == 0f) boxWidth else videoWidth * scale
    val drawnHeight = if (scale == 0f) boxHeight else videoHeight * scale
    val left = (boxWidth - drawnWidth) * (position.getOrNull(0) ?: 0.5).toFloat()
    val top = (boxHeight - drawnHeight) * (position.getOrNull(1) ?: 0.5).toFloat()
    transform.setScale(drawnWidth / boxWidth, drawnHeight / boxHeight)
    transform.postTranslate(left, top)
    texture.setTransform(transform)
    stream.setTransform(transform)
    posterView.scaleType = when (fit) {
      "fill" -> ImageView.ScaleType.FIT_XY
      "cover" -> ImageView.ScaleType.CENTER_CROP
      else -> ImageView.ScaleType.FIT_CENTER
    }
  }

  override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
    super.onSizeChanged(width, height, oldWidth, oldHeight)
    fitVideo()
  }

  private fun loadPoster(url: String) {
    posterLoading?.dispose()
    posterBitmap = null
    posterView.setImageDrawable(null)
    posterView.visibility = GONE
    if (url.isEmpty()) return
    val images = root?.images ?: return
    val density = resources.displayMetrics.density
    posterLoading = images.picture(
      url,
      {},
      { vector ->
        val bitmap = vector.render(
          vector.naturalWidth,
          vector.naturalHeight,
          ceil(vector.naturalWidth * density).toInt(),
          ceil(vector.naturalHeight * density).toInt(),
        )
        showPoster(url, bitmap, vector.naturalWidth, vector.naturalHeight)
      },
    ) { bitmap -> showPoster(url, bitmap, bitmap.width.toFloat(), bitmap.height.toFloat()) }
  }

  private fun showPoster(url: String, bitmap: Bitmap?, width: Float, height: Float) {
    if (poster != url || bitmap == null) return
    posterBitmap = bitmap
    posterView.setImageBitmap(bitmap)
    posterView.visibility = if (showsPoster) VISIBLE else GONE
    events.poster(MediaPoster(width.toDouble(), height.toDouble()))
  }

  override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) = fitVideo()

  override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) = fitVideo()

  override fun onSurfaceTextureDestroyed(surface: SurfaceTexture) = true

  override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit

  override fun close() {
    pictureSession?.let { PictureInPictureActivity.close(it) }
    sourcePlayer?.close(texture)
    sourcePlayer = null
    stream.close()
    posterLoading?.dispose()
    main.removeCallbacks(ticker)
    dialog?.dismiss()
    controls.player = null
    player.removeListener(this)
    player.release()
  }
}
