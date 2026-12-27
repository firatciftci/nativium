package dev.nativium

import android.Manifest
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.database.SQLException
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.Keep
import androidx.core.os.LocaleListCompat
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject

internal fun appOrigin(context: Context): String =
  context.packageManager
    .getApplicationInfo(context.packageName, PackageManager.GET_META_DATA)
    .metaData
    ?.getString("dev.nativium.origin")
    ?.trimEnd('/') ?: "https://localhost"

private fun readCache(context: Context, origin: String): JSONObject? =
  try {
    JSONObject(Storage.engine(context, origin).load())
  } catch (error: SQLException) {
    Log.e("Nativium", "reading the service workers' stored state failed", error)
    null
  }

private const val RUNTIME = "/__nativium/worker-runtime.js"

internal class ServiceRuntime(private val context: Context, private val origin: String, private val finished: () -> Unit) : NetworkSink {
  private val files = AppFiles(BundleUpdates.peek(context, "app"), "$origin/")
  private val http = Clients.http(context).newBuilder().addInterceptor(files).build()
  private val network = Network(http, Handler(Looper.getMainLooper())) { this }
  private val cache = Storage.engine(context, origin)
  private val unread = ConcurrentHashMap.newKeySet<String>()
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private var handle = 0L
  @Volatile private var isClosed = false

  fun start(options: String) {
    NativeHost.load()
    val started = nativeStart(options)
    synchronized(this) { handle = started }
  }

  fun terminate() {
    val current =
      synchronized(this) {
        isClosed = true
        val current = handle
        handle = 0L
        current
      }
    if (current == 0L) return
    nativeTerminate(current)
    network.leave()
    scope.cancel()
    cache.flush()
  }

  private fun reply(id: Int, text: String?) = synchronized(this) { if (handle != 0L) nativeReply(handle, id, text) }

  @Keep
  fun workerScript(url: String, redirect: Array<String?>): ByteArray? {
    if (isClosed) return null
    val loaded = load(url, redirect)
    if (loaded == null && url.endsWith(RUNTIME)) finished()
    return loaded
  }

  private fun load(url: String, redirect: Array<String?>): ByteArray? {
    val script = url.substringBefore('?')
    val bytecode = if (script.endsWith(".js") || script.endsWith(".mjs")) files.asset("${script.substringBeforeLast('.')}.hbc") else null
    if (bytecode != null) return files.bytes(bytecode)
    val call = scriptCall(http, url) ?: return null
    return runCatching { scriptOf(call.execute(), redirect) }.getOrNull()
  }

  @Keep
  fun requestSync(
    method: String,
    url: String,
    headers: Array<String>,
    body: ByteArray?,
    timeout: Double,
    credentials: Boolean,
  ): Array<Any?> =
    if (isClosed) arrayOf(JSONObject().put("error", "the service worker is closed").toString(), null)
    else network.requestSync(method, url, headers, body, timeout, credentials)

  @Keep
  fun subtle(op: String, args: Array<ByteArray>): Array<ByteArray> = Subtle.run(context, op, args)

  @Keep
  fun intlData(kind: String, tag: String, request: String): String =
    synchronized(IntlData) {
      if (kind == "gap") IntlData.gap(files, tag)
      else IntlCollation.data(kind, tag, request) ?: IntlData.data(context, kind, tag, request)
    }

  @Keep
  fun workerNatives(link: Long): WorkerNatives? = null

  @Keep
  fun request(id: Int, method: String, url: String, headers: Array<String>, body: ByteArray?, credentials: Boolean) {
    if (isClosed) return
    network.request(id, method, url, headers, body, credentials)
    if (isClosed) network.cancel(id)
  }

  @Keep
  fun cancelRequest(id: Int) = network.cancel(id)

  override fun responded(id: Int, status: Int, statusText: String, url: String, headers: Array<String>) =
    synchronized(this) { if (handle != 0L) nativeResponded(handle, id, status, statusText, url, headers) }

  override fun received(id: Int, chunk: ByteArray) = synchronized(this) { if (handle != 0L) nativeReceived(handle, id, chunk) }

  override fun completed(id: Int, error: String?) = synchronized(this) { if (handle != 0L) nativeCompleted(handle, id, error) }

  @Keep
  fun serviceShow(request: String, reply: Int) {
    if (isClosed) return
    scope.launch {
      val error =
        runCatching { NotificationPoster.show(context, NotificationPoster.requestOf(JSONObject(request)), files::uri) }
          .exceptionOrNull()
          ?.let { DOMException.messageOf(it) }
      reply(reply, error)
    }
  }

  @Keep
  fun serviceShown(reply: Int) {
    val list = JSONArray()
    for (shown in NotificationPoster.displayed(context)) list.put(JSONObject().put("id", shown.id).put("record", shown.record))
    reply(reply, list.toString())
  }

  @Keep
  fun serviceClose(keys: String) {
    if (isClosed) return
    val list = JSONArray(keys)
    NotificationPoster.close(context, List(list.length()) { list.getString(it) })
  }

  @Keep
  fun serviceLoad(key: String): String? {
    val stored = readCache(context, origin)
    if (stored == null) unread.add(key) else unread.remove(key)
    return stored?.optString(key)?.ifEmpty { null }
  }

  @Keep
  fun serviceSave(key: String, value: String?) {
    if (isClosed) return
    if (key in unread) Log.e("Nativium", "$key isn't saved, because its stored value couldn't be read") else cache.set(key, value)
  }

  @Keep
  fun serviceSwap(key: String, from: String?, to: String?): Boolean {
    check(!isClosed) { "the service worker is closed" }
    check(key !in unread) { "the stored value of $key couldn't be read" }
    return cache.swap(key, from, to)
  }

  @Keep
  fun serviceFinished() = finished()

  @Keep
  fun serviceBody(key: String, index: Int): ByteArray? = BackgroundFetches.bodyFile(context, key, index).takeIf { it.exists() }?.readBytes()

  private external fun nativeStart(options: String): Long

  private external fun nativeTerminate(handle: Long)

  private external fun nativeReply(handle: Long, id: Int, text: String?)

  private external fun nativeResponded(handle: Long, id: Int, status: Int, statusText: String, url: String, headers: Array<String>)

  private external fun nativeReceived(handle: Long, id: Int, chunk: ByteArray)

  private external fun nativeCompleted(handle: Long, id: Int, error: String?)
}

internal object LivePages {
  private val count = AtomicInteger()

  val isAny: Boolean
    get() = count.get() > 0

  fun opened() = count.incrementAndGet()

  fun closed(context: Context) {
    count.decrementAndGet()
    SyncWakeups.refresh(context)
  }
}

internal object ServiceWorkers {
  private const val PUSH = "nativium:push"
  private const val WORKERS = "nativium:service-workers"
  private const val FETCHES = "nativium:background-fetch"
  private const val PUSH_LIMIT = 25L
  private const val WAKE_LIMIT = 240L
  private val main = Handler(Looper.getMainLooper())

  private fun list(cache: JSONObject, key: String): List<JSONObject> {
    val array = runCatching { JSONArray(cache.optString(key)) }.getOrNull() ?: return emptyList()
    return List(array.length()) { array.getJSONObject(it) }
  }

  private fun originOf(url: String): String {
    val parsed = android.net.Uri.parse(url)
    val port = if (parsed.port >= 0) ":${parsed.port}" else ""
    return "${parsed.scheme}://${parsed.host}$port"
  }

  private fun options(context: Context, registration: JSONObject, local: JSONObject): String? {
    val scope = registration.optString("scope")
    val scriptURL = registration.optString("scriptURL").ifEmpty { return null }
    val version = JSONObject().put("id", 1).put("scriptURL", scriptURL).put("state", "activated")
    val tags = LocaleListCompat.getAdjustedDefault().toLanguageTags().split(',').filter { it.isNotEmpty() }
    local.put("origin", originOf(scriptURL))
    return JSONObject()
      .put("url", scriptURL)
      .put("name", "")
      .put("type", registration.optString("type").ifEmpty { "classic" })
      .put("runtime", originOf(scriptURL) + RUNTIME)
      .put("port", 0)
      .put("languages", JSONArray(tags))
      .put("intl", false)
      .put("identity", JSONObject.NULL)
      .put("platform", "android")
      .put("crossOriginIsolated", false)
      .put(
        "service",
        JSONObject()
          .put("scope", scope)
          .put("id", 1)
          .put("permission", if (NotificationPoster.isGranted(context)) "granted" else "denied")
          .put("worker", version)
          .put(
            "client",
            JSONObject()
              .put("scope", scope)
              .put("updateViaCache", registration.optString("updateViaCache").ifEmpty { "imports" })
              .put("installing", JSONObject.NULL)
              .put("waiting", JSONObject.NULL)
              .put("active", version),
          )
          .put("local", local),
      )
      .toString()
  }

  fun push(context: Context, subscription: String, payload: String): Boolean {
    val origin = appOrigin(context)
    val cache = readCache(context, origin) ?: return false
    val subscriptions = list(cache, PUSH)
    val found = subscriptions.firstOrNull { it.optString("id") == subscription } ?: return false
    val registration = list(cache, WORKERS).firstOrNull { it.optString("scope") == found.optString("scope") } ?: return false
    val local = JSONObject().put("kind", "push").put("subscription", found).put("payload", payload)
    val options = options(context, registration, local) ?: return false
    run(context, origin, options, PUSH_LIMIT)
    return true
  }

  fun wake(context: Context) {
    val origin = appOrigin(context)
    val cache = readCache(context, origin) ?: return
    val now = System.currentTimeMillis()
    val scopes = SyncWakeups.entries(cache.optString(SyncWakeups.KEY)).filter { it.optLong("next") <= now }.map { it.optString("scope") }.toSet()
    val registrations = list(cache, WORKERS)
    for (scope in scopes) {
      val registration = registrations.firstOrNull { it.optString("scope") == scope } ?: continue
      val options = options(context, registration, JSONObject().put("kind", "wake").put("scope", scope)) ?: continue
      run(context, origin, options, WAKE_LIMIT)
    }
  }

  fun backgroundFetch(context: Context, key: String, state: JSONObject) {
    val origin = appOrigin(context)
    val cache = readCache(context, origin) ?: return
    val stored = list(cache, FETCHES).firstOrNull { it.optString("key") == key && !it.optBoolean("isDispatched") } ?: return
    val scope = stored.optString("scope")
    val registration = list(cache, WORKERS).firstOrNull { it.optString("scope") == scope } ?: return
    val local = JSONObject().put("kind", "fetch").put("scope", scope).put("key", key).put("state", state)
    val options = options(context, registration, local) ?: return
    run(context, origin, options, WAKE_LIMIT)
    val after = readCache(context, origin) ?: return
    val title = list(after, FETCHES).firstOrNull { it.optString("key") == key }?.optString("title") ?: return
    BackgroundFetches.update(context, key, title)
  }

  private fun run(context: Context, origin: String, options: String, limit: Long) {
    val done = CountDownLatch(1)
    val runtime = ServiceRuntime(context.applicationContext, origin) { done.countDown() }
    runtime.start(options)
    done.await(limit, TimeUnit.SECONDS)
    main.post { runtime.terminate() }
  }
}

internal object SyncWakeups {
  const val KEY = "nativium:sync"
  private const val JOB = 0x6e73796e
  private var isWaking = false

  fun entries(value: String?): List<JSONObject> {
    val json = value?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return emptyList()
    return listOf("oneShot", "periodic").flatMap { name ->
      val list = json.optJSONArray(name) ?: JSONArray()
      List(list.length()) { list.getJSONObject(it) }
    }
  }

  fun changed(context: Context, value: String?) {
    if (synchronized(this) { isWaking }) return
    schedule(context, value)
  }

  private fun schedule(context: Context, value: String?) {
    val scheduler = context.getSystemService(JobScheduler::class.java)
    val soonest = entries(value).minOfOrNull { it.optLong("next") }
    if (soonest == null) return scheduler.cancel(JOB)
    val job =
      JobInfo.Builder(JOB, ComponentName(context, SyncJobService::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setMinimumLatency(maxOf(0L, soonest - System.currentTimeMillis()))
        .setPersisted(context.checkSelfPermission(Manifest.permission.RECEIVE_BOOT_COMPLETED) == PackageManager.PERMISSION_GRANTED)
        .build()
    try {
      scheduler.schedule(job)
    } catch (_: IllegalArgumentException) {}
  }

  fun wake(context: Context, finished: () -> Unit) {
    synchronized(this) { isWaking = true }
    try {
      ServiceWorkers.wake(context)
    } finally {
      finished()
      synchronized(this) { isWaking = false }
      refresh(context)
    }
  }

  fun refresh(context: Context) {
    val cache = readCache(context, appOrigin(context)) ?: return
    schedule(context, cache.optString(KEY).ifEmpty { null })
  }
}

public class SyncJobService : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    if (LivePages.isAny) return false
    Thread { SyncWakeups.wake(applicationContext) { jobFinished(params, false) } }.start()
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean = true
}
