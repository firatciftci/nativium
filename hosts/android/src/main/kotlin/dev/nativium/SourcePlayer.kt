package dev.nativium

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.TextureView
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackGroup
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.TransferListener
import androidx.media3.decoder.DecoderInputBuffer
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.FormatHolder
import androidx.media3.exoplayer.LoadingInfo
import androidx.media3.exoplayer.SeekParameters
import androidx.media3.exoplayer.mediacodec.MediaCodecDecoderException
import androidx.media3.exoplayer.source.BaseMediaSource
import androidx.media3.exoplayer.source.MediaPeriod
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.source.SampleStream
import androidx.media3.exoplayer.source.SinglePeriodTimeline
import androidx.media3.exoplayer.source.TrackGroupArray
import androidx.media3.exoplayer.trackselection.ExoTrackSelection
import androidx.media3.exoplayer.upstream.Allocator
import androidx.media3.extractor.AvcConfig
import androidx.media3.extractor.HevcConfig
import dev.nativium.specs.MediaSourceFormat
import java.nio.ByteBuffer
import java.nio.ByteOrder

@OptIn(UnstableApi::class)
private class SourceFrame(
  val id: Int,
  val format: Int,
  val isSync: Boolean,
  val ptsUs: Long,
  val dtsUs: Long,
  val durationUs: Long,
  val data: ByteArray,
)

@OptIn(UnstableApi::class)
private class SourceTrack(val id: Int) {
  val formats = HashMap<Int, Format>()
  val lengths = HashMap<Int, Int>()
  val frames = ArrayList<SourceFrame>()
  var cursor = 0
  var sentFormat = -1
  var group: TrackGroup? = null
}

@OptIn(UnstableApi::class)
private class SourceStore {
  val tracks = LinkedHashMap<Int, SourceTrack>()
  var isEnded = false
  var expected = 0
  var period: SourcePeriod? = null
}

private fun annexB(data: ByteArray, length: Int): ByteArray {
  if (length != 4) return data
  val out = data.copyOf()
  var at = 0
  while (at + 4 <= out.size) {
    val size = ((out[at].toInt() and 0xff) shl 24) or ((out[at + 1].toInt() and 0xff) shl 16) or
      ((out[at + 2].toInt() and 0xff) shl 8) or (out[at + 3].toInt() and 0xff)
    out[at] = 0
    out[at + 1] = 0
    out[at + 2] = 0
    out[at + 3] = 1
    at += 4 + size
  }
  return out
}

private fun audioConfig(esds: ByteArray): ByteArray? {
  var at = 4
  while (at < esds.size - 1) {
    if (esds[at].toInt() == 0x05) {
      var cursor = at + 1
      var size = 0
      var more = true
      while (more && cursor < at + 5) {
        val byte = esds.getOrNull(cursor)?.toInt() ?: return null
        cursor += 1
        size = (size shl 7) or (byte and 0x7f)
        more = byte and 0x80 != 0
      }
      return if (cursor + size <= esds.size) esds.copyOfRange(cursor, cursor + size) else null
    }
    at += 1
  }
  return null
}

@OptIn(UnstableApi::class)
private fun buildFormat(described: MediaSourceFormat, id: Int): Pair<Format, Int>? {
  val builder = Format.Builder().setId(id.toString()).setCodecs(described.codec)
  val codec = described.codec
  if (described.kind == "video") {
    builder.setWidth(described.width.toInt()).setHeight(described.height.toInt())
    return when {
      codec.startsWith("avc") -> {
        val config = AvcConfig.parse(ParsableByteArray(described.config))
        builder.setSampleMimeType(MimeTypes.VIDEO_H264).setInitializationData(config.initializationData)
          .setPixelWidthHeightRatio(config.pixelWidthHeightRatio)
        builder.build() to config.nalUnitLengthFieldLength
      }
      codec.startsWith("hvc1") || codec.startsWith("hev1") -> {
        val config = HevcConfig.parse(ParsableByteArray(described.config))
        builder.setSampleMimeType(MimeTypes.VIDEO_H265).setInitializationData(config.initializationData)
        builder.build() to config.nalUnitLengthFieldLength
      }
      codec.startsWith("vp09") -> builder.setSampleMimeType(MimeTypes.VIDEO_VP9).build() to 0
      codec.startsWith("av01") -> builder.setSampleMimeType(MimeTypes.VIDEO_AV1).setInitializationData(listOf(described.config)).build() to 0
      else -> null
    }
  }
  if (!codec.startsWith("mp4a")) return null
  val config = audioConfig(described.config) ?: return null
  return builder.setSampleMimeType(MimeTypes.AUDIO_AAC).setChannelCount(described.channels.toInt())
    .setSampleRate(described.rate.toInt()).setInitializationData(listOf(config)).build() to 0
}

@OptIn(UnstableApi::class)
private class SourceStream(private val store: SourceStore, private val track: SourceTrack) : SampleStream {
  override fun isReady(): Boolean = synchronized(store) { track.cursor < track.frames.size || store.isEnded }

  override fun maybeThrowError() = Unit

  override fun readData(formatHolder: FormatHolder, buffer: DecoderInputBuffer, readFlags: Int): Int = synchronized(store) {
    val frame = track.frames.getOrNull(track.cursor)
    if (frame == null) {
      if (!store.isEnded) return C.RESULT_NOTHING_READ
      buffer.setFlags(C.BUFFER_FLAG_END_OF_STREAM)
      return C.RESULT_BUFFER_READ
    }
    val format = track.formats[frame.format] ?: return C.RESULT_NOTHING_READ
    if (readFlags and SampleStream.FLAG_REQUIRE_FORMAT != 0 || track.sentFormat != frame.format) {
      formatHolder.format = format
      if (readFlags and SampleStream.FLAG_PEEK == 0) track.sentFormat = frame.format
      return C.RESULT_FORMAT_READ
    }
    buffer.timeUs = frame.ptsUs
    buffer.setFlags(if (frame.isSync) C.BUFFER_FLAG_KEY_FRAME else 0)
    if (readFlags and SampleStream.FLAG_OMIT_SAMPLE_DATA == 0) {
      val data = annexB(frame.data, track.lengths[frame.format] ?: 0)
      buffer.ensureSpaceForWrite(data.size)
      buffer.data?.put(data)
    }
    if (readFlags and SampleStream.FLAG_PEEK == 0) track.cursor += 1
    C.RESULT_BUFFER_READ
  }

  override fun skipData(positionUs: Long): Int = synchronized(store) {
    var skipped = 0
    while (track.cursor < track.frames.size && track.frames[track.cursor].ptsUs < positionUs) {
      track.cursor += 1
      skipped += 1
    }
    skipped
  }
}

@OptIn(UnstableApi::class)
private class SourcePeriod(private val store: SourceStore, private val looper: Looper) : MediaPeriod {
  private var callback: MediaPeriod.Callback? = null
  private var isPrepared = false
  private var groups = TrackGroupArray.EMPTY
  private val handler = Handler(looper)

  fun poke() {
    handler.post {
      if (!isPrepared) tryPrepare() else callback?.onContinueLoadingRequested(this)
    }
  }

  private fun tryPrepare() {
    val ready = synchronized(store) {
      if (store.expected == 0 || store.tracks.size < store.expected || store.tracks.values.any { it.formats.isEmpty() }) return@synchronized null
      store.tracks.values.map { track ->
        val format = track.formats[track.formats.keys.min()]!!
        TrackGroup(track.id.toString(), format).also { track.group = it }
      }
    } ?: return
    groups = TrackGroupArray(*ready.toTypedArray())
    isPrepared = true
    callback?.onPrepared(this)
  }

  override fun prepare(callback: MediaPeriod.Callback, positionUs: Long) {
    this.callback = callback
    tryPrepare()
  }

  override fun maybeThrowPrepareError() = Unit

  override fun getTrackGroups(): TrackGroupArray = groups

  override fun selectTracks(
    selections: Array<out ExoTrackSelection?>,
    mayRetainStreamFlags: BooleanArray,
    streams: Array<SampleStream?>,
    streamResetFlags: BooleanArray,
    positionUs: Long,
  ): Long {
    for (index in selections.indices) {
      val selection = selections[index]
      if (selection == null) {
        streams[index] = null
        continue
      }
      if (streams[index] != null && mayRetainStreamFlags[index]) continue
      val track = synchronized(store) { store.tracks.values.firstOrNull { it.group == selection.trackGroup } } ?: continue
      streams[index] = SourceStream(store, track)
      streamResetFlags[index] = true
    }
    seekToUs(positionUs)
    return positionUs
  }

  override fun discardBuffer(positionUs: Long, toKeyframe: Boolean) = Unit

  override fun readDiscontinuity(): Long = C.TIME_UNSET

  override fun seekToUs(positionUs: Long): Long = synchronized(store) {
    for (track in store.tracks.values) {
      track.sentFormat = -1
      val isVideo = track.formats.values.firstOrNull()?.sampleMimeType?.startsWith("video") == true
      track.cursor = if (isVideo) {
        track.frames.indexOfLast { it.isSync && it.ptsUs <= positionUs }.takeIf { it >= 0 }
          ?: track.frames.indexOfFirst { it.ptsUs + it.durationUs > positionUs }.takeIf { it >= 0 } ?: track.frames.size
      } else {
        track.frames.indexOfFirst { it.ptsUs + it.durationUs > positionUs }.takeIf { it >= 0 } ?: track.frames.size
      }
    }
    positionUs
  }

  override fun getAdjustedSeekPositionUs(positionUs: Long, seekParameters: SeekParameters): Long = positionUs

  override fun getBufferedPositionUs(): Long = synchronized(store) {
    if (store.isEnded && store.tracks.values.all { it.cursor >= it.frames.size }) return C.TIME_END_OF_SOURCE
    store.tracks.values.minOfOrNull { track -> track.frames.maxOfOrNull { it.ptsUs + it.durationUs } ?: 0L } ?: 0L
  }

  override fun getNextLoadPositionUs(): Long = if (synchronized(store) { store.isEnded }) C.TIME_END_OF_SOURCE else bufferedPositionUs

  override fun continueLoading(loadingInfo: LoadingInfo): Boolean = false

  override fun isLoading(): Boolean = false

  override fun reevaluateBuffer(positionUs: Long) = Unit
}

@OptIn(UnstableApi::class)
private class AppendedSource(private val store: SourceStore, private val item: MediaItem) : BaseMediaSource() {
  var durationUs = C.TIME_UNSET
    set(value) {
      if (value == field) return
      field = value
      if (prepareSourceCalled()) publish()
    }

  private fun publish() {
    refreshSourceInfo(SinglePeriodTimeline(durationUs, true, durationUs == C.TIME_UNSET, false, null, item))
  }

  override fun getMediaItem(): MediaItem = item

  override fun prepareSourceInternal(mediaTransferListener: TransferListener?) = publish()

  override fun maybeThrowSourceInfoRefreshError() = Unit

  override fun createPeriod(id: MediaSource.MediaPeriodId, allocator: Allocator, startPositionUs: Long): MediaPeriod =
    SourcePeriod(store, Looper.myLooper() ?: Looper.getMainLooper()).also { synchronized(store) { store.period = it } }

  override fun releasePeriod(mediaPeriod: MediaPeriod) {
    synchronized(store) { if (store.period === mediaPeriod) store.period = null }
  }

  override fun releaseSourceInternal() = Unit
}

@OptIn(UnstableApi::class)
internal class SourcePlayer(context: Context, texture: TextureView) : Player.Listener {
  val tap = AudioTap()
  private val store = SourceStore()
  private val source = AppendedSource(store, MediaItem.Builder().setMediaId("source").build())
  private val main = Handler(Looper.getMainLooper())
  private var isSeeking = false
  private var hasRenderedFrame = false
  private val failedDecoders = HashSet<String>()
  val exo: ExoPlayer =
    ExoPlayer.Builder(context, ChromiumRenderers(context, failedDecoders, tap))
      .setLoadControl(DefaultLoadControl.Builder().setBufferDurationsMs(200, 50_000, 100, 100).build())
      .build()
  var onTime: (Double) -> Unit = {}
  var onSeeked: (Double) -> Unit = {}
  var onEnded: () -> Unit = {}
  var onError: (String) -> Unit = {}
  var onSize: () -> Unit = {}
  private val ticker = object : Runnable {
    override fun run() {
      if (!isSeeking) onTime(exo.currentPosition / 1000.0)
      if (exo.isPlaying) main.postDelayed(this, 250)
    }
  }

  init {
    exo.setAudioAttributes(AudioSessionPolicy.attributes, false)
    exo.addListener(this)
    exo.setVideoTextureView(texture)
    exo.setMediaSource(source)
    exo.prepare()
  }

  fun setPlaying(isPlaying: Boolean) {
    exo.playWhenReady = isPlaying
    if (isPlaying) main.post(ticker)
  }

  fun setRate(rate: Float) {
    if (rate > 0) exo.setPlaybackSpeed(rate)
  }

  fun setVolume(volume: Float) {
    exo.volume = volume
  }

  fun setDuration(seconds: Double) {
    source.durationUs = if (seconds.isFinite() && seconds > 0) (seconds * 1_000_000).toLong() else C.TIME_UNSET
  }

  fun setEnded(isEnded: Boolean) {
    synchronized(store) { store.isEnded = isEnded }
    poke()
  }

  fun setExpected(count: Int) {
    synchronized(store) { store.expected = count }
    poke()
  }

  private fun poke() {
    synchronized(store) { store.period }?.poke()
  }

  fun format(track: Int, format: Int, described: MediaSourceFormat) {
    val built = runCatching { buildFormat(described, track) }.getOrNull() ?: return
    synchronized(store) {
      val owner = store.tracks.getOrPut(track) { SourceTrack(track) }
      owner.formats[format] = built.first
      owner.lengths[format] = built.second
    }
    poke()
  }

  fun frames(track: Int, packed: ByteBuffer) {
    val bytes = packed.duplicate().order(ByteOrder.LITTLE_ENDIAN)
    val base = bytes.position()
    val count = bytes.getInt(base)
    var payload = base + 8 + 40 * count
    val parsed = ArrayList<SourceFrame>(count)
    for (index in 0 until count) {
      val at = base + 8 + index * 40
      val size = bytes.getInt(at + 12)
      if (payload + size > bytes.limit()) break
      val data = ByteArray(size)
      for (offset in 0 until size) data[offset] = bytes.get(payload + offset)
      payload += size
      parsed.add(
        SourceFrame(
          bytes.getInt(at),
          bytes.getInt(at + 4),
          bytes.getInt(at + 8) == 1,
          (bytes.getDouble(at + 16) * 1_000_000).toLong(),
          (bytes.getDouble(at + 24) * 1_000_000).toLong(),
          (bytes.getDouble(at + 32) * 1_000_000).toLong(),
          data,
        ),
      )
    }
    synchronized(store) {
      val owner = store.tracks[track] ?: return
      for (frame in parsed) {
        var index = owner.frames.size
        if (owner.frames.isNotEmpty() && frame.dtsUs < owner.frames.last().dtsUs) {
          index = owner.frames.indexOfFirst { it.dtsUs > frame.dtsUs }.takeIf { it >= 0 } ?: owner.frames.size
        }
        owner.frames.add(index, frame)
        if (index < owner.cursor) owner.cursor += 1
      }
    }
    poke()
  }

  fun remove(track: Int, ids: ByteBuffer) {
    val view = ids.duplicate().order(ByteOrder.LITTLE_ENDIAN)
    val removed = HashSet<Int>()
    var at = view.position()
    while (at + 4 <= view.limit()) {
      removed.add(view.getInt(at))
      at += 4
    }
    synchronized(store) {
      val owner = store.tracks[track] ?: return
      var cursor = owner.cursor
      val kept = ArrayList<SourceFrame>(owner.frames.size)
      for ((index, frame) in owner.frames.withIndex()) {
        if (frame.id in removed) {
          if (index < owner.cursor) cursor -= 1
          continue
        }
        kept.add(frame)
      }
      owner.frames.clear()
      owner.frames.addAll(kept)
      owner.cursor = cursor.coerceIn(0, kept.size)
    }
    poke()
  }

  fun seek(time: Double) {
    isSeeking = true
    exo.seekTo((time * 1000).toLong())
  }

  override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
    if (reason != Player.DISCONTINUITY_REASON_SEEK || !isSeeking) return
    isSeeking = false
    onSeeked(newPosition.positionMs / 1000.0)
  }

  override fun onPlaybackStateChanged(playbackState: Int) {
    if (playbackState != Player.STATE_ENDED) return
    onTime(exo.currentPosition / 1000.0)
    onEnded()
  }

  override fun onVideoSizeChanged(videoSize: androidx.media3.common.VideoSize) {
    onSize()
  }

  override fun onIsPlayingChanged(isPlaying: Boolean) {
    if (isPlaying) main.post(ticker)
  }

  override fun onRenderedFirstFrame() {
    hasRenderedFrame = true
  }

  override fun onPlayerError(error: PlaybackException) {
    val decoder = generateSequence<Throwable>(error) { it.cause }.filterIsInstance<MediaCodecDecoderException>().firstOrNull()?.codecInfo?.name
    if (decoder != null && !hasRenderedFrame && failedDecoders.add(decoder)) {
      exo.prepare()
      return
    }
    onError(error.message ?: "PIPELINE_ERROR_DECODE")
  }

  fun close(texture: TextureView) {
    main.removeCallbacks(ticker)
    exo.removeListener(this)
    exo.clearVideoTextureView(texture)
    exo.release()
  }
}
