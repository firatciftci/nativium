package dev.nativium

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.drawable.Icon
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import androidx.core.content.ContextCompat
import dev.nativium.specs.MediaSessionCommand
import dev.nativium.specs.MediaSessionImage
import dev.nativium.specs.MediaSessionState
import dev.nativium.specs.SnMediasessionSpec
import java.net.URL
import java.util.concurrent.Executors

internal class MediaSessionHost : SnMediasessionSpec() {
  private val main = Handler(Looper.getMainLooper())
  private val loader = Executors.newSingleThreadExecutor()
  private var session: MediaSession? = null
  private var receiver: BroadcastReceiver? = null
  private var state: MediaSessionState? = null
  private var artworkSource = ""
  private var artwork: Bitmap? = null

  override fun update(state: MediaSessionState) {
    if (nativeView == null) return
    this.state = state
    if (!state.isActive) {
      session?.isActive = false
      withdraw()
      return
    }
    val session = session ?: start()
    session.setMetadata(metadata(state))
    session.setPlaybackState(playback(state))
    session.isActive = true
    loadArtwork(state.artwork)
    notify(state)
  }

  private fun start(): MediaSession {
    val created = MediaSession(context, "nativium")
    created.setCallback(
      object : MediaSession.Callback() {
        override fun onPlay() = send("play")

        override fun onPause() = send("pause")

        override fun onStop() = send("stop")

        override fun onSkipToNext() = send("nexttrack")

        override fun onSkipToPrevious() = send("previoustrack")

        override fun onFastForward() = send("seekforward")

        override fun onRewind() = send("seekbackward")

        override fun onSeekTo(pos: Long) = send("seekto", seekTime = pos / 1000.0)
      },
      main,
    )
    val listener =
      object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
          send(intent.getStringExtra(EXTRA_ACTION) ?: return)
        }
      }
    ContextCompat.registerReceiver(context, listener, IntentFilter(BROADCAST), ContextCompat.RECEIVER_NOT_EXPORTED)
    receiver = listener
    session = created
    return created
  }

  private fun send(action: String, seekTime: Double = 0.0) {
    if (state?.isActive != true) return
    emitAction(MediaSessionCommand(action = action, seekTime = seekTime, seekOffset = 0.0))
  }

  private fun metadata(state: MediaSessionState): MediaMetadata {
    val builder =
      MediaMetadata.Builder()
        .putString(MediaMetadata.METADATA_KEY_TITLE, state.title)
        .putString(MediaMetadata.METADATA_KEY_ARTIST, state.artist)
        .putString(MediaMetadata.METADATA_KEY_ALBUM, state.album)
    if (state.duration >= 0 && state.duration.isFinite()) {
      builder.putLong(MediaMetadata.METADATA_KEY_DURATION, (state.duration * 1000).toLong())
    }
    artwork?.let { builder.putBitmap(MediaMetadata.METADATA_KEY_ART, it) }
    return builder.build()
  }

  private fun playback(state: MediaSessionState): PlaybackState {
    var actions = 0L
    for (action in state.actions) {
      actions =
        actions or
          when (action) {
            "play" -> PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PLAY_PAUSE
            "pause" -> PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE
            "stop" -> PlaybackState.ACTION_STOP
            "nexttrack" -> PlaybackState.ACTION_SKIP_TO_NEXT
            "previoustrack" -> PlaybackState.ACTION_SKIP_TO_PREVIOUS
            "seekforward" -> PlaybackState.ACTION_FAST_FORWARD
            "seekbackward" -> PlaybackState.ACTION_REWIND
            "seekto" -> PlaybackState.ACTION_SEEK_TO
            else -> 0L
          }
    }
    val position = if (state.duration >= 0) (state.position * 1000).toLong() else PlaybackState.PLAYBACK_POSITION_UNKNOWN
    val status = if (state.isPlaying) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED
    return PlaybackState.Builder()
      .setActions(actions)
      .setState(status, position, if (state.isPlaying) state.rate.toFloat() else 0f, SystemClock.elapsedRealtime())
      .build()
  }

  private fun notifications(): NotificationManager? = context.getSystemService(NotificationManager::class.java)

  private fun notify(state: MediaSessionState) {
    val manager = notifications() ?: return
    val token = session?.sessionToken ?: return
    manager.createNotificationChannel(NotificationChannel(CHANNEL, "Media", NotificationManager.IMPORTANCE_LOW))
    val buttons =
      listOf(
        Triple("previoustrack", android.R.drawable.ic_media_previous, "Previous"),
        if (state.isPlaying) {
          Triple("pause", android.R.drawable.ic_media_pause, "Pause")
        } else {
          Triple("play", android.R.drawable.ic_media_play, "Play")
        },
        Triple("nexttrack", android.R.drawable.ic_media_next, "Next"),
      ).filter { it.first in state.actions }
    val builder =
      Notification.Builder(context, CHANNEL)
        .setSmallIcon(Icon.createWithResource(context, context.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_media_play))
        .setContentTitle(state.title)
        .setContentText(state.artist)
        .setVisibility(Notification.VISIBILITY_PUBLIC)
        .setOngoing(state.isPlaying)
        .setShowWhen(false)
        .setStyle(Notification.MediaStyle().setMediaSession(token).setShowActionsInCompactView(*buttons.indices.toList().toIntArray()))
    artwork?.let { builder.setLargeIcon(it) }
    context.packageManager.getLaunchIntentForPackage(context.packageName)?.let { launch ->
      builder.setContentIntent(PendingIntent.getActivity(context, 0, launch, PendingIntent.FLAG_IMMUTABLE))
    }
    for ((index, button) in buttons.withIndex()) {
      val intent = Intent(BROADCAST).setPackage(context.packageName).putExtra(EXTRA_ACTION, button.first)
      val pending = PendingIntent.getBroadcast(context, index + 1, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      builder.addAction(Notification.Action.Builder(Icon.createWithResource(context, button.second), button.third, pending).build())
    }
    owner.take(this)
    manager.notify(NOTIFICATION, builder.build())
  }

  private fun withdraw() {
    if (owner.leave(this)) notifications()?.cancel(NOTIFICATION)
  }

  private fun loadArtwork(images: List<MediaSessionImage>) {
    val source = largest(images)?.src ?: ""
    if (source == artworkSource) return
    artworkSource = source
    artwork = null
    if (source.isEmpty()) return
    loader.execute {
      val bitmap = runCatching { decode(source) }.getOrNull() ?: return@execute
      nativeMain {
        if (artworkSource != source) return@nativeMain
        artwork = bitmap
        val current = state ?: return@nativeMain
        if (!current.isActive) return@nativeMain
        session?.setMetadata(metadata(current))
        notify(current)
      }
    }
  }

  private fun decode(source: String): Bitmap? {
    if (source.startsWith("data:")) {
      val comma = source.indexOf(',')
      val header = source.substring(0, comma)
      val body = source.substring(comma + 1)
      val bytes = if (header.endsWith(";base64")) Base64.decode(body, Base64.DEFAULT) else body.toByteArray()
      return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }
    return URL(source).openStream().use { BitmapFactory.decodeStream(it) }
  }

  private fun largest(images: List<MediaSessionImage>): MediaSessionImage? {
    fun area(image: MediaSessionImage): Int {
      var best = 0
      for (size in image.sizes.lowercase().split(' ')) {
        val parts = size.split('x')
        if (parts.size != 2) continue
        val width = parts[0].toIntOrNull() ?: continue
        val height = parts[1].toIntOrNull() ?: continue
        best = maxOf(best, width * height)
      }
      return best
    }
    return images.maxByOrNull(::area)
  }

  override fun leave() {
    state = null
    receiver?.let {
      try {
        context.unregisterReceiver(it)
      } catch (_: IllegalArgumentException) {
      }
    }
    receiver = null
    withdraw()
    session?.release()
    session = null
    loader.shutdown()
  }

  private companion object {
    val owner = Owner()
    const val CHANNEL = "nativium-media"
    const val NOTIFICATION = 0x5e55
    const val BROADCAST = "dev.nativium.MEDIA_SESSION_ACTION"
    const val EXTRA_ACTION = "action"
  }
}
