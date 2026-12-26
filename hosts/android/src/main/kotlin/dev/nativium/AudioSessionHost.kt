package dev.nativium

import android.content.Context
import android.media.AudioAttributes as PlatformAudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import dev.nativium.specs.AudioSessionChange
import dev.nativium.specs.AudioSessionState
import dev.nativium.specs.AudioSessionType
import dev.nativium.specs.SnAudiosessionSpec

internal object AudioSessionPolicy {
  var type = AudioSessionType.Auto
    private set

  private val owner = Owner()

  fun take(host: AudioSessionHost, next: AudioSessionType) {
    owner.take(host)
    type = next
  }

  fun leave(host: AudioSessionHost) {
    if (owner.leave(host)) type = AudioSessionType.Auto
  }

  val usage: Int
    get() =
      when (type) {
        AudioSessionType.Transient -> PlatformAudioAttributes.USAGE_ASSISTANCE_SONIFICATION
        AudioSessionType.TransientSolo -> PlatformAudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE
        AudioSessionType.PlayAndRecord -> PlatformAudioAttributes.USAGE_VOICE_COMMUNICATION
        else -> PlatformAudioAttributes.USAGE_MEDIA
      }

  val contentType: Int
    get() =
      if (type == AudioSessionType.PlayAndRecord) PlatformAudioAttributes.CONTENT_TYPE_SPEECH else PlatformAudioAttributes.CONTENT_TYPE_MOVIE

  val platformAttributes: PlatformAudioAttributes
    get() = PlatformAudioAttributes.Builder().setUsage(usage).setContentType(contentType).build()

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
    if (nativeView == null) return
    AudioSessionPolicy.take(this, type)
    if (!isWanted) return
    abandon()
    acquire()
  }

  override fun setActive(isActive: Boolean) {
    if (nativeView == null) return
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
    nativeMain {
      if (!isWanted) return@nativeMain
      val interrupted = change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
      if (interrupted == isInterrupted || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) return@nativeMain
      isInterrupted = interrupted
      emitState(AudioSessionChange(if (interrupted) AudioSessionState.Interrupted else AudioSessionState.Active))
    }
  }

  override fun leave() {
    abandon()
    AudioSessionPolicy.leave(this)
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
