package dev.nativium

import android.os.Handler
import android.os.Looper
import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject
import okhttp3.Call
import okhttp3.Callback
import okhttp3.CookieJar
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response

internal interface NetworkSink {
  fun responded(id: Int, status: Int, statusText: String, url: String, headers: Array<String>)

  fun received(id: Int, chunk: ByteArray)

  fun completed(id: Int, error: String?)
}

internal class Network(shared: OkHttpClient, private val host: () -> NetworkSink) {
  private val client = shared.newBuilder().followRedirects(false).followSslRedirects(false).build()
  private val anonymous = client.newBuilder().cookieJar(CookieJar.NO_COOKIES).build()
  private val main = Handler(Looper.getMainLooper())
  private val calls = ConcurrentHashMap<Int, Any>()

  fun request(id: Int, method: String, url: String, headers: Array<String>, body: ByteArray?, credentials: Boolean) =
    start(id, method, url, headers, credentials) { type -> payload(method, body, type) }

  fun requestSync(
    method: String,
    url: String,
    headers: Array<String>,
    body: ByteArray?,
    timeout: Double,
    credentials: Boolean,
  ): Array<Any?> {
    val request =
      try {
        build(method, url, headers) { type -> payload(method, body, type) }
      } catch (error: IllegalArgumentException) {
        return failure(error.message ?: error.toString(), false)
      }
    val chosen = clientFor(credentials)
    val timed = if (timeout > 0) chosen.newBuilder().callTimeout(timeout.toLong(), TimeUnit.MILLISECONDS).build() else chosen
    val done = CountDownLatch(1)
    var reply = failure("no response", false)
    timed.newCall(request).enqueue(
      object : Callback {
        override fun onFailure(call: Call, e: IOException) {
          reply = failure(e.message ?: e.toString(), timeout > 0 && e is InterruptedIOException)
          done.countDown()
        }

        override fun onResponse(call: Call, response: Response) {
          reply =
            try {
              response.use {
                val headerList = JSONArray()
                for ((name, value) in response.headers) headerList.put(JSONArray().put(name.lowercase()).put(value))
                val fields =
                  JSONObject()
                    .put("status", response.code)
                    .put("statusText", response.message)
                    .put("url", response.request.url.toString())
                    .put("headers", headerList)
                arrayOf(fields.toString(), response.body.bytes())
              }
            } catch (e: IOException) {
              failure(e.message ?: e.toString(), timeout > 0 && e is InterruptedIOException)
            }
          done.countDown()
        }
      },
    )
    done.await()
    return reply
  }

  private fun clientFor(credentials: Boolean): OkHttpClient = if (credentials) client else anonymous

  private fun failure(message: String, isTimeout: Boolean): Array<Any?> =
    arrayOf(JSONObject().put("error", message).put("isTimeout", isTimeout).toString(), null)

  private fun payload(method: String, body: ByteArray?, type: MediaType?): RequestBody? =
    (body ?: if (method.uppercase() in BODY_METHODS) ByteArray(0) else null)?.toRequestBody(type)

  private fun build(method: String, url: String, headers: Array<String>, body: (MediaType?) -> RequestBody?): Request {
    val builder = Request.Builder().url(url)
    var type: MediaType? = null
    for (index in 0 until headers.size - 1 step 2) {
      builder.addHeader(headers[index], headers[index + 1])
      if (headers[index].equals("content-type", ignoreCase = true)) type = headers[index + 1].toMediaTypeOrNull()
    }
    return builder.method(method, body(type)).build()
  }

  fun start(
    id: Int,
    method: String,
    url: String,
    headers: Array<String>,
    credentials: Boolean,
    body: (MediaType?) -> RequestBody?,
  ) {
    val call =
      try {
        clientFor(credentials).newCall(build(method, url, headers, body))
      } catch (error: IllegalArgumentException) {
        val token = Any()
        calls[id] = token
        finish(id, token, error.message ?: error.toString())
        return
      }
    calls[id] = call
    call.enqueue(
      object : Callback {
        override fun onFailure(call: Call, e: IOException) {
          finish(id, call, e.message ?: e.toString())
        }

        override fun onResponse(call: Call, response: Response) {
          response.use {
            val names = response.headers
            val flat = Array(names.size * 2) { if (it % 2 == 0) names.name(it / 2) else names.value(it / 2) }
            val status = response.code
            val message = response.message
            val finalUrl = response.request.url.toString()
            main.post { if (calls[id] === call) host().responded(id, status, message, finalUrl, flat) }
            val source = response.body.source()
            val buffer = ByteArray(CHUNK)
            try {
              while (true) {
                val read = source.read(buffer)
                if (read < 0) break
                val chunk = buffer.copyOf(read)
                main.post { if (calls[id] === call) host().received(id, chunk) }
              }
            } catch (e: IOException) {
              finish(id, call, e.message ?: e.toString())
              return
            }
          }
          finish(id, call, null)
        }
      },
    )
  }

  private fun finish(id: Int, token: Any, error: String?) {
    main.post {
      if (calls[id] !== token) return@post
      calls.remove(id)
      host().completed(id, error)
    }
  }

  fun cancel(id: Int) {
    (calls.remove(id) as? Call)?.cancel()
  }

  fun cancelAll() {
    for (id in calls.keys) cancel(id)
  }

  private companion object {
    const val CHUNK = 64 * 1024
    val BODY_METHODS = setOf("POST", "PUT", "PATCH", "PROPPATCH", "REPORT")
  }
}
