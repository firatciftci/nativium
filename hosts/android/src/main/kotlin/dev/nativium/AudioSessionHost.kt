package dev.nativium

import android.content.Context
import android.media.AudioAttributes as PlatformAudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import dev.nativium.specs.AudioSessionChange
import dev.nativium.specs.AudioSessionState
import dev.nativium.specs.AudioSessionType
import dev.nativium.specs.SnAudiosessionSpec

internal object AudioSessionPolicy {
  var type = AudioSessionType.Auto

  val attributes: AudioAttributes
    get() =
      AudioAttributes.Builder()
        .setUsage(
          when (type) {
            AudioSessionType.Transient -> C.USAGE_ASSISTANCE_SONIFICATION
            AudioSessionType.TransientSolo -> C.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE
            AudioSessionType.PlayAndRecord -> C.USAGE_VOICE_COMMUNICATION
            else -> C.USAGE_MEDIA
          },
        )
        .setContentType(if (type == AudioSessionType.PlayAndRecord) C.AUDIO_CONTENT_TYPE_SPEECH else C.AUDIO_CONTENT_TYPE_MOVIE)
        .build()

  val platformAttributes: PlatformAudioAttributes
    get() = attributes.let { PlatformAudioAttributes.Builder().setUsage(it.usage).setContentType(it.contentType).build() }

  val focusGain: Int?
    get() =
      when (type) {
        AudioSessionType.Ambient -> null
        AudioSessionType.Transient -> AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
        AudioSessionType.TransientSolo -> AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
        else -> AudioManager.AUDIOFOCUS_GAIN
      }
}

internal class AudioSessionHost : SnAudiosessionSpec(), AudioManager.OnAudioFocusChangeListener {
  private val main = Handler(Looper.getMainLooper())
  private var request: AudioFocusRequest? = null
  private var isWanted = false
  private var isInterrupted = false

  private val audio: AudioManager
    get() = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager

  override fun setType(type: AudioSessionType) {
    AudioSessionPolicy.type = type
    if (!isWanted) return
    abandon()
    acquire()
  }

  override fun setActive(isActive: Boolean) {
    isWanted = isActive
    if (!isActive) {
      abandon()
      isInterrupted = false
      emitState(AudioSessionChange(AudioSessionState.Inactive))
      return
    }
    if (request == null) acquire()
    emitState(AudioSessionChange(if (isInterrupted) AudioSessionState.Interrupted else AudioSessionState.Active))
  }

  override fun onAudioFocusChange(change: Int) {
    main.post {
      if (!isWanted) return@post
      val interrupted = change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
      if (interrupted == isInterrupted || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) return@post
      isInterrupted = interrupted
      emitState(AudioSessionChange(if (interrupted) AudioSessionState.Interrupted else AudioSessionState.Active))
    }
  }

  override fun detach() {
    abandon()
    AudioSessionPolicy.type = AudioSessionType.Auto
  }

  private fun acquire() {
    val gain = AudioSessionPolicy.focusGain ?: return
    val attributes = AudioSessionPolicy.platformAttributes
    val next = AudioFocusRequest.Builder(gain).setAudioAttributes(attributes).setOnAudioFocusChangeListener(this, main).build()
    request = next
    isInterrupted = audio.requestAudioFocus(next) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED
  }

  private fun abandon() {
    request?.let { audio.abandonAudioFocusRequest(it) }
    request = null
  }
}
