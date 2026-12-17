package dev.nativium

import android.Manifest
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognitionService
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.ComponentActivity
import androidx.annotation.RequiresApi
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import dev.nativium.specs.MicrophoneState
import dev.nativium.specs.RecognitionAlternative
import dev.nativium.specs.RecognitionAvailability
import dev.nativium.specs.RecognitionQuality
import dev.nativium.specs.RecognitionRequest
import dev.nativium.specs.RecognitionResult
import dev.nativium.specs.RecognitionStage
import dev.nativium.specs.RecognitionUpdate
import dev.nativium.specs.SnRecognitionSpec
import java.util.Locale
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

internal class RecognitionHost : SnRecognitionSpec() {
  private enum class State { Idle, Awaiting, Capturing, Finishing }

  private var recognizer: SpeechRecognizer? = null
  private var request: RecognitionRequest? = null
  private var id = -1.0
  private var state = State.Idle

  override fun start(request: RecognitionRequest) {
    if (id >= 0) abort(id)
    val recognizer = create(request.isLocal) ?: return finish(request.id, "service-not-allowed")
    this.recognizer = recognizer
    this.request = request
    id = request.id
    state = State.Idle
    recognizer.setRecognitionListener(Listener(request.id))
    emit(RecognitionStage.Start)
    recognizer.startListening(intent(request))
  }

  override fun stop(id: Double) {
    if (id != this.id) return
    recognizer?.stopListening()
  }

  override fun abort(id: Double) {
    if (id != this.id) return
    recognizer?.cancel()
    terminate("aborted")
  }

  override fun detach() {
    recognizer?.destroy()
    recognizer = null
    id = -1.0
  }

  override suspend fun available(langs: List<String>, quality: RecognitionQuality): RecognitionAvailability {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return RecognitionAvailability.Unavailable
    var worst = RecognitionAvailability.Available
    for (lang in langs) {
      val status = support(lang)
      if (status.ordinal < worst.ordinal) worst = status
    }
    return worst
  }

  override suspend fun install(langs: List<String>, quality: RecognitionQuality): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return false
    if (available(langs, quality) == RecognitionAvailability.Unavailable) return false
    withContext(Dispatchers.Main) {
      val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
      for (lang in langs) recognizer.triggerModelDownload(languageIntent(lang))
      recognizer.destroy()
    }
    return true
  }

  override suspend fun microphone(isAsking: Boolean): MicrophoneState {
    if (isAsking && state() == MicrophoneState.Prompt) {
      val host = activity as? ComponentActivity ?: return state()
      withContext(Dispatchers.Main) {
        suspendCancellableCoroutine { done ->
          val key = "nativium.permission.${UUID.randomUUID()}"
          var launcher: ActivityResultLauncher<String>? = null
          launcher =
            host.activityResultRegistry.register(key, ActivityResultContracts.RequestPermission()) {
              launcher?.unregister()
              done.resume(Unit)
            }
          launcher.launch(Manifest.permission.RECORD_AUDIO)
        }
      }
      context.getSharedPreferences("nativium.permissions", 0).edit().putBoolean("microphone", true).apply()
    }
    return state()
  }

  private fun state(): MicrophoneState {
    if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
      return MicrophoneState.Granted
    }
    val asked = context.getSharedPreferences("nativium.permissions", 0).getBoolean("microphone", false)
    val host = activity as? ComponentActivity
    val rationale = host?.shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO) == true
    return if (!asked || rationale) MicrophoneState.Prompt else MicrophoneState.Denied
  }

  @RequiresApi(Build.VERSION_CODES.TIRAMISU)
  private suspend fun support(lang: String): RecognitionAvailability =
    withContext(Dispatchers.Main) {
      if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) return@withContext RecognitionAvailability.Unavailable
      val recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
      val tag = Locale.forLanguageTag(lang.replace('_', '-')).toLanguageTag()
      val status =
        suspendCancellableCoroutine { done ->
          recognizer.checkRecognitionSupport(
            languageIntent(lang),
            context.mainExecutor,
            object : RecognitionSupportCallback {
              override fun onSupportResult(support: RecognitionSupport) {
                done.resume(
                  when {
                    support.installedOnDeviceLanguages.any { it.equals(tag, true) } -> RecognitionAvailability.Available
                    support.pendingOnDeviceLanguages.any { it.equals(tag, true) } -> RecognitionAvailability.Downloading
                    support.supportedOnDeviceLanguages.any { it.equals(tag, true) } -> RecognitionAvailability.Downloadable
                    else -> RecognitionAvailability.Unavailable
                  })
              }

              override fun onError(error: Int) {
                done.resume(RecognitionAvailability.Unavailable)
              }
            })
        }
      recognizer.destroy()
      status
    }

  private fun languageIntent(lang: String): Intent =
    Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang.replace('_', '-'))

  private fun create(isLocal: Boolean): SpeechRecognizer? {
    if (isLocal && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      if (!SpeechRecognizer.isOnDeviceRecognitionAvailable(context)) return null
      return SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
    }
    if (!SpeechRecognizer.isRecognitionAvailable(context)) return null
    val provider =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) "com.google.android.tts" else "com.google.android.googlequicksearchbox"
    val component =
      context.packageManager
        .queryIntentServices(Intent(RecognitionService.SERVICE_INTERFACE), PackageManager.GET_SERVICES)
        .firstOrNull { it.serviceInfo.packageName == provider }
        ?.serviceInfo
        ?.let { ComponentName(it.packageName, it.name) }
    return if (component != null) {
      SpeechRecognizer.createSpeechRecognizer(context, component)
    } else {
      SpeechRecognizer.createSpeechRecognizer(context)
    }
  }

  private fun intent(request: RecognitionRequest): Intent {
    val lang = request.lang.ifEmpty { Locale.getDefault().toLanguageTag() }
    val intent =
      languageIntent(lang)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra("android.speech.extra.DICTATION_MODE", request.isContinuous)
        .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, request.maxAlternatives.toInt().coerceAtLeast(1))
        .putExtra(
          RecognizerIntent.EXTRA_PARTIAL_RESULTS,
          request.hasInterimResults || (request.isContinuous && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU),
        )
    if (request.isContinuous) {
      intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 5 * 60 * 1000)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        intent.putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS)
      }
    }
    if (request.phrases.isNotEmpty() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.putStringArrayListExtra(RecognizerIntent.EXTRA_BIASING_STRINGS, ArrayList(request.phrases.map { it.phrase }))
    }
    if (request.hasPunctuation && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      intent.putExtra(RecognizerIntent.EXTRA_ENABLE_FORMATTING, RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY)
    }
    return intent
  }

  private fun emit(stage: RecognitionStage, error: String = "", results: List<RecognitionResult> = emptyList()) {
    emitUpdate(RecognitionUpdate(id, stage, error, results))
  }

  private fun finish(id: Double, error: String) {
    emitUpdate(RecognitionUpdate(id, RecognitionStage.Error, error, emptyList()))
    emitUpdate(RecognitionUpdate(id, RecognitionStage.End, "", emptyList()))
  }

  private fun terminate(error: String) {
    if (id < 0) return
    if (state == State.Awaiting || state == State.Capturing) {
      if (state == State.Capturing) emit(RecognitionStage.Soundend)
      emit(RecognitionStage.Audioend)
    }
    state = State.Idle
    if (error.isNotEmpty()) emit(RecognitionStage.Error, error)
    emit(RecognitionStage.End)
    id = -1.0
    recognizer?.destroy()
    recognizer = null
  }

  private inner class Listener(private val session: Double) : RecognitionListener {
    private val isCurrent: Boolean
      get() = session == id

    override fun onReadyForSpeech(params: Bundle?) {
      if (!isCurrent || state != State.Idle) return
      state = State.Awaiting
      emit(RecognitionStage.Audiostart)
    }

    override fun onBeginningOfSpeech() {
      if (!isCurrent || state != State.Awaiting) return
      state = State.Capturing
      emit(RecognitionStage.Soundstart)
    }

    override fun onRmsChanged(rmsdB: Float) {}

    override fun onBufferReceived(buffer: ByteArray?) {}

    override fun onEndOfSpeech() {
      if (!isCurrent || request?.isContinuous == true) return
      if (state == State.Awaiting || state == State.Capturing) {
        if (state == State.Capturing) emit(RecognitionStage.Soundend)
        emit(RecognitionStage.Audioend)
        state = State.Finishing
      }
    }

    override fun onError(error: Int) {
      if (!isCurrent) return
      terminate(
        when (error) {
          SpeechRecognizer.ERROR_AUDIO, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "audio-capture"
          SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS, SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> "not-allowed"
          SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
          SpeechRecognizer.ERROR_NETWORK,
          SpeechRecognizer.ERROR_SERVER,
          SpeechRecognizer.ERROR_SERVER_DISCONNECTED -> "network"
          SpeechRecognizer.ERROR_NO_MATCH -> "no-match"
          SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
          SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED, SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE -> "language-not-supported"
          SpeechRecognizer.ERROR_CANNOT_CHECK_SUPPORT, SpeechRecognizer.ERROR_CANNOT_LISTEN_TO_DOWNLOAD_EVENTS ->
            "service-not-allowed"
          else -> "aborted"
        })
    }

    override fun onResults(results: Bundle?) {
      if (!isCurrent) return
      deliver(results, isFinal = true)
      terminate("")
    }

    override fun onPartialResults(partialResults: Bundle?) {
      if (!isCurrent) return
      deliver(partialResults, isFinal = partialResults?.getBoolean("final_result", false) == true)
    }

    override fun onSegmentResults(segmentResults: Bundle) {
      if (isCurrent) deliver(segmentResults, isFinal = true)
    }

    override fun onEndOfSegmentedSession() {
      if (isCurrent) terminate("")
    }

    override fun onEvent(eventType: Int, params: Bundle?) {}

    private fun deliver(bundle: Bundle?, isFinal: Boolean) {
      if (bundle == null || (!isFinal && request?.hasInterimResults != true)) return
      val texts = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.map { it ?: "" } ?: return
      if (texts.isEmpty()) return
      val transcripts = texts.toMutableList()
      if (!isFinal) {
        val unstable = bundle.getStringArrayList("android.speech.extra.UNSTABLE_TEXT")?.firstOrNull()
        if (unstable != null) transcripts[0] += unstable
      }
      if (transcripts[0].isEmpty()) return
      val scores =
        bundle.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES)?.takeIf { found ->
          found.size == transcripts.size && found.all { it in 0f..1f } && found.any { it > 0f }
        }
      val limit = (request?.maxAlternatives ?: 1.0).toInt().coerceAtLeast(1)
      val alternatives =
        transcripts.take(limit).mapIndexed { index, text ->
          RecognitionAlternative(text, scores?.get(index)?.toDouble() ?: 1.0)
        }
      emit(RecognitionStage.Result, results = listOf(RecognitionResult(isFinal, alternatives)))
    }
  }
}
