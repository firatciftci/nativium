package dev.nativium

import dev.nativium.specs.SnUploadsSpec
import java.nio.ByteBuffer
import java.util.concurrent.Executors
import okhttp3.MediaType
import okhttp3.RequestBody
import okio.Buffer
import okio.BufferedSink
import okio.Pipe
import okio.buffer

internal class UploadsHost : SnUploadsSpec() {
  private val writer = Executors.newSingleThreadExecutor()
  private val uploads = HashMap<Double, BufferedSink>()

  override fun start(id: Double, method: String, url: String, headers: List<List<String>>, hasCredentials: Boolean) {
    val network = nativeView?.network ?: return
    val pipe = Pipe(PIPE_BYTES)
    uploads[id] = pipe.sink.buffer()
    network.start(id.toInt(), method, url, headers.flatMap { it.take(2) }.toTypedArray(), hasCredentials) { type ->
      object : RequestBody() {
        override fun contentType(): MediaType? = type

        override fun contentLength(): Long = -1

        override fun isOneShot(): Boolean = true

        override fun writeTo(sink: BufferedSink) {
          val chunk = Buffer()
          pipe.source.use { source ->
            while (source.read(chunk, PIPE_BYTES) != -1L) {
              sink.write(chunk, chunk.size)
              sink.flush()
            }
          }
        }
      }
    }
  }

  override fun write(id: Double, data: ByteBuffer) {
    val sink = uploads[id] ?: return
    val bytes = ByteArray(data.remaining()).also { data.get(it) }
    writer.execute {
      val _ = runCatching {
        sink.write(bytes)
        sink.flush()
      }
    }
  }

  override fun end(id: Double) {
    val sink = uploads.remove(id) ?: return
    writer.execute { val _ = runCatching { sink.close() } }
  }

  override fun detach() {
    for (sink in uploads.values) writer.execute { val _ = runCatching { sink.close() } }
    uploads.clear()
    writer.shutdown()
  }

  private companion object {
    const val PIPE_BYTES = 64L * 1024
  }
}
