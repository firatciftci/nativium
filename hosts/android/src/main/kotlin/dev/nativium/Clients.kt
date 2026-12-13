package dev.nativium

import android.content.Context
import coil3.ImageLoader
import coil3.disk.DiskCache
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import java.util.concurrent.TimeUnit
import okhttp3.Cache
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okio.Path.Companion.toOkioPath

@DevApi
public object Clients {
  @Volatile private var http: OkHttpClient? = null
  @Volatile private var cookies: Cookies? = null
  @Volatile private var images: ImageLoader? = null

  public fun http(context: Context): OkHttpClient =
    http ?: synchronized(this) {
      http ?: OkHttpClient.Builder()
        .cache(Cache(context.applicationContext.cacheDir.resolve("nativium-http"), HTTP_CACHE_BYTES))
        .cookieJar(cookies(context))
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .writeTimeout(0, TimeUnit.MILLISECONDS)
        .dispatcher(Dispatcher().apply { maxRequestsPerHost = 6 })
        .build()
        .also { http = it }
    }

  internal fun cookies(context: Context): Cookies =
    cookies ?: synchronized(this) {
      cookies ?: Cookies(context.applicationContext).also { cookies = it }
    }

  internal fun images(context: Context): ImageLoader =
    images ?: synchronized(this) {
      images ?: run {
        val application = context.applicationContext
        val network = http(application).newBuilder().cache(null).build()
        ImageLoader.Builder(application)
          .components {
            add(Images.Probe)
            add(Images.Vectors)
            add(BlobFetcher.Factory)
            add(OkHttpNetworkFetcherFactory(callFactory = { network }))
          }
          .memoryCache { MemoryCache.Builder().maxSizePercent(application, MEMORY_CACHE_PERCENT).build() }
          .diskCache {
            DiskCache.Builder().directory(application.cacheDir.resolve("nativium-images").toOkioPath()).maxSizeBytes(IMAGE_CACHE_BYTES).build()
          }
          .build()
          .also { images = it }
      }
    }

  private const val HTTP_CACHE_BYTES = 50L * 1024 * 1024
  private const val IMAGE_CACHE_BYTES = 250L * 1024 * 1024
  private const val MEMORY_CACHE_PERCENT = 0.15
}
