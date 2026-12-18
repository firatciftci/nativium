package dev.nativium

import android.app.ActivityManager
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
          .memoryCache {
            MemoryCache.Builder()
              .maxSizeBytes(if (isLowEnd(application)) LOW_END_CACHE_BYTES else screens(application))
              .build()
          }
          .diskCache {
            DiskCache.Builder().directory(application.cacheDir.resolve("nativium-images").toOkioPath()).maxSizeBytes(IMAGE_CACHE_BYTES).build()
          }
          .build()
          .also { images = it }
      }
    }

  internal fun relieve(isCritical: Boolean) {
    val cache = images?.memoryCache ?: return
    if (isCritical) cache.clear() else cache.trimToSize(cache.maxSize / 4)
  }

  private fun screens(context: Context): Long {
    val metrics = context.resources.displayMetrics
    return SCREENS * metrics.widthPixels * metrics.heightPixels * BYTES_PER_PIXEL
  }

  private fun isLowEnd(context: Context): Boolean {
    val memory = ActivityManager.MemoryInfo()
    context.getSystemService(ActivityManager::class.java).getMemoryInfo(memory)
    return memory.totalMem in 1..LOW_END_BYTES
  }

  private const val HTTP_CACHE_BYTES = 50L * 1024 * 1024
  private const val IMAGE_CACHE_BYTES = 250L * 1024 * 1024
  private const val SCREENS = 2L
  private const val BYTES_PER_PIXEL = 4L
  private const val LOW_END_BYTES = 1024L * 1024 * 1024
  private const val LOW_END_CACHE_BYTES = 1024L * 1024
}
