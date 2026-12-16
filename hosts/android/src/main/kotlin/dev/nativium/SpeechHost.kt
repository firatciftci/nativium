package dev.nativium

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import dev.nativium.specs.SnSpeechSpec
import dev.nativium.specs.SpeechProgress
import dev.nativium.specs.SpeechProgressKind
import dev.nativium.specs.SpeechRequest
import dev.nativium.specs.SpeechVoice
import java.util.Locale

internal class SpeechHost : SnSpeechSpec() {
  private class Spoken(val request: SpeechRequest, val locale: Locale?) {
    var offset = 0
    var reached = 0
    var isPaused = false
    var part = 0
  }

  private val main = Handler(Looper.getMainLooper())
  private var tts: TextToSpeech? = null
  private var isReady = false
  private var locales: List<Pair<SpeechVoice, Locale>> = emptyList()
  private var spoken: Spoken? = null
  private var pending: Spoken? = null

  private fun engine(): TextToSpeech =
    tts
      ?: TextToSpeech(context.applicationContext) { status ->
        if (status == TextToSpeech.SUCCESS) main.post { initialized() }
      }.also {
        tts = it
        it.setOnUtteranceProgressListener(listener)
      }

  private fun initialized() {
    val engine = tts ?: return
    Thread {
      val found = mutableListOf<Pair<SpeechVoice, Locale>>()
      for (locale in Locale.getAvailableLocales()) {
        if (locale.variant.isNotEmpty()) continue
        val isAvailable = runCatching { engine.isLanguageAvailable(locale) > 0 }.getOrDefault(false)
        if (!isAvailable) continue
        val name =
          if (locale.country.isEmpty()) locale.displayLanguage else "${locale.displayLanguage} ${locale.displayCountry}"
        found += SpeechVoice(name, name, locale.toString(), true, found.isEmpty()) to locale
      }
      main.post {
        if (tts !== engine) return@post
        locales = found
        isReady = true
        emitVoicesChanged()
        pending?.let { start(it) }
        pending = null
      }
    }.start()
  }

  override fun voices(): List<SpeechVoice> {
    engine()
    return locales.map { it.first }
  }

  override fun speak(request: SpeechRequest) {
    val locale = locales.firstOrNull { it.first.voiceURI == request.voiceURI }?.second
    val next = Spoken(request, locale)
    spoken = next
    engine()
    if (isReady) start(next) else pending = next
  }

  private fun start(next: Spoken) {
    val engine = tts ?: return
    val request = next.request
    val locale = next.locale ?: request.lang.takeIf { it.isNotEmpty() }?.let { Locale.forLanguageTag(it.replace('_', '-')) }
    if (locale != null) engine.setLanguage(locale)
    engine.setSpeechRate(request.rate.toFloat())
    engine.setPitch(request.pitch.toFloat())
    val params = Bundle()
    if (request.volume != 1.0) params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, request.volume.toFloat())
    next.part += 1
    val result =
      engine.speak(request.text.substring(next.offset), TextToSpeech.QUEUE_FLUSH, params, key(next))
    if (result != TextToSpeech.SUCCESS) finish(next, SpeechProgressKind.Error)
  }

  private fun key(spoken: Spoken): String = "${spoken.request.id.toLong()}:${spoken.part}"

  override fun stop() {
    spoken = null
    pending = null
    tts?.stop()
  }

  override fun pause() {
    val current = spoken ?: return
    if (current.isPaused) return
    current.isPaused = true
    if (pending === current) pending = null
    tts?.stop()
    current.offset = current.reached
    report(current, SpeechProgressKind.Pause)
  }

  override fun resume() {
    val current = spoken ?: return
    if (!current.isPaused) return
    current.isPaused = false
    report(current, SpeechProgressKind.Resume)
    if (isReady) start(current) else pending = current
  }

  override fun detach() {
    spoken = null
    pending = null
    isReady = false
    tts?.shutdown()
    tts = null
  }

  private fun report(spoken: Spoken, kind: SpeechProgressKind, index: Int = 0, length: Int = 0) {
    emitProgress(SpeechProgress(spoken.request.id, kind, index.toDouble(), length.toDouble()))
  }

  private fun finish(current: Spoken, kind: SpeechProgressKind) {
    if (spoken !== current) return
    spoken = null
    report(current, kind)
  }

  private fun current(id: String?, run: (Spoken) -> Unit) {
    main.post {
      val current = spoken ?: return@post
      if (id != key(current) || current.isPaused) return@post
      run(current)
    }
  }

  private val listener =
    object : UtteranceProgressListener() {
      override fun onStart(utteranceId: String?) =
        current(utteranceId) { if (it.part == 1) report(it, SpeechProgressKind.Start) }

      override fun onDone(utteranceId: String?) = current(utteranceId) { finish(it, SpeechProgressKind.End) }

      @Deprecated("Deprecated in Java")
      override fun onError(utteranceId: String?) = current(utteranceId) { finish(it, SpeechProgressKind.Error) }

      override fun onError(utteranceId: String?, errorCode: Int) =
        current(utteranceId) { finish(it, SpeechProgressKind.Error) }

      override fun onRangeStart(utteranceId: String?, start: Int, end: Int, frame: Int) =
        current(utteranceId) {
          it.reached = it.offset + start
          report(it, SpeechProgressKind.Word, it.offset + start, end - start)
        }
    }
}
