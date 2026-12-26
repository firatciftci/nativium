package dev.nativium

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import dev.nativium.specs.BackgroundFetchJob
import dev.nativium.specs.BackgroundFetchOutcome
import dev.nativium.specs.BackgroundFetchState
import dev.nativium.specs.SnBackgroundFetchObservable
import dev.nativium.specs.SnBackgroundFetchSpec
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Headers.Companion.headersOf
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

internal class FetchRecord(
  val job: BackgroundFetchJob,
  var downloaded: Long = 0,
  var uploaded: Long = 0,
  var isFinished: Boolean = false,
  var failure: String = "",
  val outcomes: MutableList<BackgroundFetchOutcome> = job.requests.map { BackgroundFetchOutcome(-1.0, "", emptyList(), "") }.toMutableList(),
) {
  var title = job.title

  fun state() =
    BackgroundFetchState(job.key, downloaded.toDouble(), uploaded.toDouble(), isFinished, failure, outcomes.toList())

  fun stateJson(): JSONObject =
    JSONObject()
      .put("key", job.key)
      .put("downloaded", downloaded)
      .put("uploaded", uploaded)
      .put("isFinished", isFinished)
      .put("failure", failure)
      .put("outcomes", outcomesJson())

  private fun outcomesJson() =
    JSONArray(
      outcomes.map { outcome ->
        JSONObject()
          .put("status", outcome.status)
          .put("url", outcome.url)
          .put("headers", JSONArray(outcome.headers.map { JSONArray(it) }))
          .put("error", outcome.error)
      },
    )

  fun toJson(): JSONObject =
    JSONObject()
      .put("key", job.key)
      .put("title", title)
      .put("icon", job.icon)
      .put("downloadTotal", job.downloadTotal)
      .put(
        "requests",
        JSONArray(
          job.requests.map { request ->
            JSONObject()
              .put("url", request.url)
              .put("method", request.method)
              .put("headers", JSONArray(request.headers.map { JSONArray(it) }))
          },
        ),
      )
      .put("downloaded", downloaded)
      .put("uploaded", uploaded)
      .put("isFinished", isFinished)
      .put("failure", failure)
      .put("outcomes", outcomesJson())

  companion object {
    private fun pairs(array: JSONArray): List<List<String>> =
      (0 until array.length()).map { index ->
        val pair = array.getJSONArray(index)
        (0 until pair.length()).map(pair::getString)
      }

    fun fromJson(json: JSONObject, bodies: (Int) -> ByteArray?): FetchRecord {
      val requests = json.getJSONArray("requests")
      val job =
        BackgroundFetchJob(
          key = json.getString("key"),
          title = json.getString("title"),
          icon = json.optString("icon"),
          downloadTotal = json.getDouble("downloadTotal"),
          requests =
            (0 until requests.length()).map { index ->
              val request = requests.getJSONObject(index)
              dev.nativium.specs.BackgroundFetchDownload(
                request.getString("url"),
                request.getString("method"),
                pairs(request.getJSONArray("headers")),
                bodies(index),
              )
            },
        )
      val outcomes = json.getJSONArray("outcomes")
      return FetchRecord(
        job = job,
        downloaded = json.getLong("downloaded"),
        uploaded = json.getLong("uploaded"),
        isFinished = json.getBoolean("isFinished"),
        failure = json.getString("failure"),
        outcomes =
          (0 until outcomes.length())
            .map { index ->
              val outcome = outcomes.getJSONObject(index)
              BackgroundFetchOutcome(
                outcome.getDouble("status"),
                outcome.getString("url"),
                pairs(outcome.getJSONArray("headers")),
                outcome.getString("error"),
              )
            }
            .toMutableList(),
      ).also { it.title = json.getString("title") }
    }
  }
}

internal object BackgroundFetches {
  const val KEY = "nativium.backgroundFetch"
  private const val CHANNEL = "nativium.downloads"
  private val main = Handler(Looper.getMainLooper())
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private var client: OkHttpClient? = null
  private val records = mutableMapOf<String, FetchRecord>()
  private val running = mutableMapOf<String, Job>()
  private val calls = mutableMapOf<String, Call>()
  private val clicks = mutableListOf<String>()
  private val shown = mutableMapOf<String, Long>()
  private val due = mutableSetOf<String>()
  private var isLoaded = false
  private val progressed = Listeners<BackgroundFetchState>()
  private val clicked = Listeners<String>()

  private fun root(context: Context) = File(context.noBackupFilesDir, "nativium-background-fetch")

  private fun folder(context: Context, key: String) = File(root(context), key)

  fun bodyFile(context: Context, key: String, index: Int) = File(folder(context, key), "$index")

  private fun uploadFile(context: Context, key: String, index: Int) = File(folder(context, key), "upload-$index")

  @Synchronized
  private fun load(context: Context) {
    if (isLoaded) return
    isLoaded = true
    for (folder in root(context).listFiles().orEmpty()) {
      val text = runCatching { File(folder, "job.json").readText() }.getOrNull() ?: continue
      val record =
        runCatching {
          FetchRecord.fromJson(JSONObject(text)) { index ->
            uploadFile(context, folder.name, index).takeIf(File::exists)?.readBytes()
          }
        }.getOrNull() ?: continue
      records[record.job.key] = record
    }
  }

  @Synchronized
  private fun save(context: Context, record: FetchRecord) {
    val folder = folder(context, record.job.key)
    folder.mkdirs()
    File(folder, "job.json").writeText(record.toJson().toString())
  }

  private fun emit(record: FetchRecord) {
    val state = synchronized(this) { record.state() }
    main.post { for (listener in progressed.all) listener(state) }
  }

  fun start(context: Context, job: BackgroundFetchJob) {
    load(context)
    val record = FetchRecord(job)
    synchronized(this) { records[job.key] = record }
    for ((index, request) in job.requests.withIndex()) {
      val body = request.body ?: continue
      folder(context, job.key).mkdirs()
      uploadFile(context, job.key, index).writeBytes(body)
    }
    save(context, record)
    ContextCompat.startForegroundService(context, Intent(context, BackgroundFetchService::class.java))
  }

  fun abort(context: Context, key: String) {
    val record = synchronized(this) { records[key] } ?: return
    synchronized(this) {
      if (record.isFinished) return
      record.isFinished = true
      record.failure = "aborted"
      calls.remove(key)?.cancel()
      running.remove(key)?.cancel()
    }
    save(context, record)
    NotificationManagerCompat.from(context).cancel(key.hashCode())
    emit(record)
  }

  fun states(context: Context): List<BackgroundFetchState> {
    load(context)
    if (next(context) != null) ContextCompat.startForegroundService(context, Intent(context, BackgroundFetchService::class.java))
    return synchronized(this) { records.values.map(FetchRecord::state) }
  }

  fun update(context: Context, key: String, title: String) {
    val record = synchronized(this) { records[key] } ?: return
    record.title = title
    save(context, record)
    if (NotificationManagerCompat.from(context).activeNotifications.any { it.id == key.hashCode() }) show(context, record)
  }

  fun discard(context: Context, key: String) {
    val record =
      synchronized(this) {
        shown.remove(key)
        records.remove(key)
      }
    if (record?.isFinished != true) NotificationManagerCompat.from(context).cancel(key.hashCode())
    folder(context, key).deleteRecursively()
  }

  fun listen(owner: Any, progress: ((BackgroundFetchState) -> Unit)?) {
    progressed.listen(owner, progress)
  }

  fun listenToClicks(owner: Any, next: ((String) -> Unit)?) {
    clicked.listen(owner, next)
    if (next == null || clicks.isEmpty()) return
    val pending = clicks.toList()
    clicks.clear()
    main.post { for (key in pending) next(key) }
  }

  fun take(intent: Intent?) {
    val key = intent?.getStringExtra(KEY) ?: return
    intent.removeExtra(KEY)
    val current = clicked.current
    if (current != null) main.post { current(key) } else clicks.add(key)
  }

  private fun channel(context: Context): String {
    val system = context.getSystemService(NotificationManager::class.java)
    if (system.getNotificationChannel(CHANNEL) == null) {
      system.createNotificationChannel(
        NotificationChannel(CHANNEL, context.getString(R.string.nativium_downloads), NotificationManager.IMPORTANCE_LOW),
      )
    }
    return CHANNEL
  }

  private fun opening(context: Context, key: String): PendingIntent {
    val intent =
      (context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent())
        .setPackage(context.packageName)
        .setAction(KEY)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        .putExtra(KEY, key)
    return PendingIntent.getActivity(context, key.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun notification(context: Context, record: FetchRecord): NotificationCompat.Builder {
    val total = record.job.downloadTotal.toLong()
    val builder =
      NotificationCompat.Builder(context, channel(context))
        .setSmallIcon(android.R.drawable.stat_sys_download)
        .setContentTitle(record.title.ifEmpty { context.applicationInfo.loadLabel(context.packageManager).toString() })
        .setContentIntent(opening(context, record.job.key))
        .setOnlyAlertOnce(true)
        .setSilent(true)
    if (record.isFinished) {
      builder.setSmallIcon(android.R.drawable.stat_sys_download_done).setOngoing(false).setAutoCancel(true)
    } else if (total > 0) {
      val scale = maxOf(1L, total / Int.MAX_VALUE + 1)
      builder.setProgress((total / scale).toInt(), (record.downloaded / scale).toInt(), false).setOngoing(true)
    } else {
      builder.setProgress(0, 0, true).setOngoing(true)
    }
    return builder
  }

  fun next(context: Context): FetchRecord? {
    load(context)
    return synchronized(this) { records.values.firstOrNull { !it.isFinished && it.job.key !in running } }
  }

  fun run(context: Context, record: FetchRecord, done: () -> Unit) {
    val key = record.job.key
    val task =
      scope.launch {
        try {
          download(context, record)
          if (record.isFinished && !LivePages.isAny) {
            val state = synchronized(this@BackgroundFetches) { record.stateJson() }
            ServiceWorkers.backgroundFetch(context, key, state)
          }
        } finally {
          synchronized(this@BackgroundFetches) { running.remove(key) }
          done()
        }
      }
    synchronized(this) { running[key] = task }
  }

  private fun show(context: Context, record: FetchRecord) {
    val key = record.job.key
    val wait =
      synchronized(this) {
        if (key in due) return
        val left = (shown[key] ?: 0L) + 1000 - SystemClock.elapsedRealtime()
        if (left > 0) due.add(key) else shown[key] = SystemClock.elapsedRealtime()
        left
      }
    if (wait > 0) {
      main.postDelayed({
        synchronized(this) { due.remove(key) }
        show(context, record)
      }, wait)
      return
    }
    if (record.failure == "aborted" || synchronized(this) { records[key] !== record }) return
    NotificationManagerCompat.from(context).notify(key.hashCode(), notification(context, record).build())
  }

  private fun finish(context: Context, record: FetchRecord) {
    synchronized(this) {
      if (record.isFinished) return
      record.isFinished = true
    }
    save(context, record)
    show(context, record)
    emit(record)
  }

  private fun download(context: Context, record: FetchRecord) {
    val key = record.job.key
    for ((index, request) in record.job.requests.withIndex()) {
      if (record.isFinished) return
      if (record.outcomes[index].status > 0 || record.outcomes[index].error.isNotEmpty()) continue
      val body = request.body?.toRequestBody()
      val outgoing =
        Request.Builder()
          .url(request.url)
          .headers(headersOf(*request.headers.flatMap { it.take(2) }.toTypedArray()))
          .method(request.method, body ?: if (request.method == "GET" || request.method == "HEAD") null else ByteArray(0).toRequestBody())
          .build()
      val call =
        synchronized(this) {
          val http = client ?: LocalNetwork.guard(OkHttpClient.Builder(), context).build().also { client = it }
          http.newCall(outgoing).also { calls[key] = it }
        }
      try {
        call.execute().use { response ->
          val outcome =
            BackgroundFetchOutcome(
              response.code.toDouble(),
              response.request.url.toString(),
              response.headers.map { listOf(it.first.lowercase(), it.second) },
              "",
            )
          val total = record.job.downloadTotal.toLong()
          val length = response.body.contentLength()
          if (response.isSuccessful && total > 0 && length > 0 && record.downloaded + length > total) {
            record.failure = "download-total-exceeded"
          } else if (response.isSuccessful) {
            val file = bodyFile(context, key, index)
            file.parentFile?.mkdirs()
            val start = record.downloaded
            file.outputStream().use { output ->
              val input = response.body.byteStream()
              val buffer = ByteArray(64 * 1024)
              while (record.failure.isEmpty()) {
                val count = input.read(buffer)
                if (count < 0) break
                output.write(buffer, 0, count)
                record.downloaded += count
                if (total > 0 && record.downloaded > total) {
                  record.downloaded = start
                  record.failure = "download-total-exceeded"
                }
                show(context, record)
              }
            }
          }
          synchronized(this) {
            record.uploaded += request.body?.size?.toLong() ?: 0L
            record.outcomes[index] = outcome
          }
        }
      } catch (error: IOException) {
        if (record.isFinished) return
        synchronized(this) { record.outcomes[index] = record.outcomes[index].copy(error = "fetch-error") }
      }
      if (record.failure.isNotEmpty()) break
      save(context, record)
      emit(record)
    }
    finish(context, record)
  }
}

public class BackgroundFetchService : Service() {
  private var count = 0

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val record = BackgroundFetches.next(this)
    val notification =
      (record?.let { BackgroundFetches.notification(this, it) }
          ?: NotificationCompat.Builder(this, "nativium.downloads").setSmallIcon(android.R.drawable.stat_sys_download))
        .build()
    ServiceCompat.startForeground(
      this,
      record?.job?.key?.hashCode() ?: 1,
      notification,
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0,
    )
    var found = record
    while (found != null) {
      count += 1
      BackgroundFetches.run(this, found) {
        Handler(Looper.getMainLooper()).post {
          count -= 1
          if (count == 0) {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH)
            stopSelf()
          }
        }
      }
      found = BackgroundFetches.next(this)
    }
    if (count == 0) {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      stopSelf()
    }
    return START_NOT_STICKY
  }
}

internal class BackgroundFetchHost : SnBackgroundFetchSpec() {
  override suspend fun start(job: BackgroundFetchJob) = BackgroundFetches.start(context.applicationContext, job)

  override fun abort(key: String) = BackgroundFetches.abort(context.applicationContext, key)

  override suspend fun states(): List<BackgroundFetchState> = BackgroundFetches.states(context.applicationContext)

  override suspend fun body(key: String, index: Double): ByteArray =
    withContext(Dispatchers.IO) {
      BackgroundFetches.bodyFile(context.applicationContext, key, index.toInt()).takeIf(File::exists)?.readBytes() ?: ByteArray(0)
    }

  override fun update(key: String, title: String, icon: String) = BackgroundFetches.update(context.applicationContext, key, title)

  override fun discard(key: String) = BackgroundFetches.discard(context.applicationContext, key)

  override fun observe(member: SnBackgroundFetchObservable, active: Boolean) {
    when (member) {
      SnBackgroundFetchObservable.Progressed -> BackgroundFetches.listen(this, if (active) ::emitProgressed else null)
      SnBackgroundFetchObservable.Clicked -> BackgroundFetches.listenToClicks(this, if (active) ::emitClicked else null)
    }
  }

  override fun detach() {
    BackgroundFetches.listen(this, null)
    BackgroundFetches.listenToClicks(this, null)
  }
}
