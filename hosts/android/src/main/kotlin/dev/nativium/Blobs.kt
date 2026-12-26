package dev.nativium

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.ByteArrayDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import coil3.ImageLoader
import coil3.Uri
import coil3.decode.DataSource as ImageDataSource
import coil3.decode.ImageSource
import coil3.fetch.FetchResult
import coil3.fetch.Fetcher
import coil3.fetch.SourceFetchResult
import coil3.request.Options
import java.io.FileNotFoundException
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okio.Buffer

internal class StoredBlob(val type: String, val bytes: ByteArray)

internal external fun blobRead(url: String): Array<Any>?

internal fun readBlob(url: String): StoredBlob? {
  val found = blobRead(url) ?: return null
  return StoredBlob(found[0] as String, found[1] as ByteArray)
}

internal class BlobFetcher(private val url: String, private val options: Options) : Fetcher {
  override suspend fun fetch(): FetchResult {
    val blob = readBlob(url) ?: throw FileNotFoundException(url)
    return SourceFetchResult(
      source = ImageSource(Buffer().write(blob.bytes), options.fileSystem),
      mimeType = blob.type.substringBefore(';').trim().ifEmpty { null },
      dataSource = ImageDataSource.MEMORY,
    )
  }

  object Factory : Fetcher.Factory<Uri> {
    override fun create(data: Uri, options: Options, imageLoader: ImageLoader): Fetcher? =
      data.toString().let { url -> if (url.startsWith("blob:")) BlobFetcher(url, options) else null }
  }
}

@OptIn(UnstableApi::class)
internal class BlobDataSource(private val context: Context, private val fallback: DataSource) : DataSource {
  private var current: DataSource? = null

  override fun addTransferListener(transferListener: TransferListener) = fallback.addTransferListener(transferListener)

  override fun open(dataSpec: DataSpec): Long {
    val source =
      if (dataSpec.uri.scheme == "blob") {
        ByteArrayDataSource(readBlob(dataSpec.uri.toString())?.bytes ?: throw FileNotFoundException(dataSpec.uri.toString()))
      } else {
        dataSpec.uri.toString().toHttpUrlOrNull()?.let { LocalNetwork.admit(context, it) }
        fallback
      }
    current = source
    return source.open(dataSpec)
  }

  override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
    current?.read(buffer, offset, length) ?: throw IllegalStateException("the data source is not open")

  override fun getUri(): android.net.Uri? = current?.uri

  override fun getResponseHeaders(): Map<String, List<String>> = current?.responseHeaders ?: emptyMap()

  override fun close() {
    current?.close()
    current = null
  }
}
