package dev.nativium

import android.Manifest
import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import java.io.IOException
import java.lang.ref.WeakReference
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.Socket
import java.net.SocketAddress
import java.net.UnknownHostException
import java.net.UnknownServiceException
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.SocketFactory
import okhttp3.Dispatcher
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Response

internal object LocalNetwork {
  private const val PERMISSION = Manifest.permission.ACCESS_LOCAL_NETWORK
  private const val NAME = "local-network"
  private const val FIRST_SDK = 37
  private val main = Handler(Looper.getMainLooper())
  private var asking: CompletableFuture<Unit>? = null
  private var resumed = WeakReference<ComponentActivity>(null)
  private var asker: Activity? = null
  private val isWatching = AtomicBoolean()
  private val unwaiting by lazy { Dispatcher() }

  fun guard(builder: OkHttpClient.Builder, context: Context): OkHttpClient.Builder {
    val application = context.applicationContext
    if (isGated(application) && !isWatching.getAndSet(true)) (application as? Application)?.registerActivityLifecycleCallbacks(Watcher)
    return through(builder, application, canWait = true)
  }

  fun withoutWaiting(client: OkHttpClient): OkHttpClient {
    val context = (client.socketFactory as? Sockets)?.context ?: return client
    val builder = client.newBuilder().dispatcher(unwaiting)
    builder.networkInterceptors().removeAll { it is LocalCleartext }
    builder.interceptors().removeAll { it is LocalCleartextSocket }
    return through(builder, context, canWait = false).build()
  }

  private fun through(builder: OkHttpClient.Builder, context: Context, canWait: Boolean): OkHttpClient.Builder {
    if (isLimited(context))
      builder.addNetworkInterceptor(LocalCleartext(context, canWait)).addInterceptor(LocalCleartextSocket(context, canWait))
    if (isGated(context)) builder.socketFactory(Sockets(context, canWait)).dns(Names(context, canWait))
    return builder
  }

  fun admit(context: Context, url: HttpUrl) {
    val application = context.applicationContext
    val isPlain = !url.isHttps && isLimited(application)
    val isLocked = !isGranted(application)
    if (!isPlain && !isLocked) return
    val addresses = addressesOf(application, url, canWait = true)
    if (isPlain) refuseCleartext(application, url, addresses)
    if (isLocked && addresses.any { isBlocked(application, it) }) ask(application, canWait = true)
  }

  fun isGranted(context: Context): Boolean =
    !isGated(context) || context.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED

  fun isDenied(context: Context): Boolean =
    !isGranted(context) && (!isDeclared(context) || answers(context).getBoolean(NAME, false))

  @Synchronized
  fun ask(context: Context): CompletableFuture<Unit> =
    asking ?: CompletableFuture<Unit>().also {
      asking = it
      main.post { request(context.applicationContext, it) }
    }

  private fun answers(context: Context) = context.getSharedPreferences("nativium.permissions", 0)

  private fun isGated(context: Context) =
    Build.VERSION.SDK_INT >= FIRST_SDK && context.applicationInfo.targetSdkVersion >= FIRST_SDK

  private fun isDebuggable(context: Context) = context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0

  private fun isLimited(context: Context) = !isDebuggable(context) && isDeclared(context)

  private fun isDeclared(context: Context) =
    context.packageManager
      .getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
      .requestedPermissions
      ?.contains(PERMISSION) == true

  private fun linkTo(context: Context, address: InetAddress): LinkProperties? {
    val source =
      runCatching {
        DatagramSocket().use { socket ->
          socket.connect(InetSocketAddress(address, 9))
          socket.localAddress
        }
      }.getOrNull()
    val manager = context.getSystemService(ConnectivityManager::class.java)
    if (source == null) return manager.getLinkProperties(manager.activeNetwork)
    @Suppress("DEPRECATION")
    return manager.allNetworks.firstNotNullOfOrNull { network ->
      manager.getLinkProperties(network)?.takeIf { link -> link.linkAddresses.any { it.address == source } }
    }
  }

  private fun subnets(link: LinkProperties?) = link?.linkAddresses.orEmpty().map { LocalRule.Subnet(it.address.address, it.prefixLength) }

  private fun isBlocked(context: Context, address: InetAddress): Boolean {
    val link = linkTo(context, address) ?: return false
    return LocalRule.blocks(address, subnets(link), link.httpProxy != null || hasProxy(context))
  }

  private fun hasProxy(context: Context) = context.getSystemService(ConnectivityManager::class.java).defaultProxy != null

  private fun addressesOf(context: Context, url: HttpUrl, canWait: Boolean) =
    runCatching { Names(context, canWait).lookup(url.host) }.getOrDefault(emptyList())

  private fun refuseCleartext(context: Context, url: HttpUrl, addresses: List<InetAddress>) {
    if ((addresses.isNotEmpty() || hasProxy(context)) && addresses.none { LocalRule.isNearby(it, subnets(linkTo(context, it))) })
      throw UnknownServiceException("CLEARTEXT communication to ${url.host} not permitted by network security policy")
  }

  private fun ask(context: Context, canWait: Boolean) {
    if (isDenied(context)) return
    val answer = ask(context)
    if (canWait && !Looper.getMainLooper().isCurrentThread) answer.get()
  }

  private fun reason(context: Context, host: String): String =
    when {
      !isDeclared(context) ->
        "$host is on the local network, and Android asks the user before an app may reach it; add \"$NAME\" to capabilities.include in nativium()"
      isDenied(context) ->
        "$host is on the local network, and the user hasn't given the app access to it ($PERMISSION); they can change that in the app's settings"
      else -> "$host is on the local network, and this request ended before the user answered whether the app may reach it"
    }

  private fun request(context: Context, answer: CompletableFuture<Unit>) {
    val host = resumed.get() ?: return finish(answer)
    asker = host
    var launcher: ActivityResultLauncher<Array<String>>? = null
    launcher =
      host.activityResultRegistry.register("nativium.permission.${UUID.randomUUID()}", ActivityResultContracts.RequestMultiplePermissions()) { results ->
        launcher?.unregister()
        if (results.isNotEmpty()) {
          answers(context).edit().putBoolean(NAME, !isGranted(context)).apply()
        }
        finish(answer)
      }
    launcher.launch(arrayOf(PERMISSION))
  }

  @Synchronized
  private fun finish(answer: CompletableFuture<Unit>) {
    asking = null
    asker = null
    answer.complete(Unit)
  }

  private class Sockets(val context: Context, val canWait: Boolean) : SocketFactory() {
    override fun createSocket(): Socket =
      object : Socket() {
        override fun connect(endpoint: SocketAddress, timeout: Int) {
          val address = (endpoint as? InetSocketAddress)?.address
          if (address == null || isGranted(context) || !isBlocked(context, address)) return super.connect(endpoint, timeout)
          ask(context, canWait)
          if (isGranted(context)) return super.connect(endpoint, timeout)
          throw IOException(reason(context, endpoint.hostString))
        }
      }

    override fun createSocket(host: String, port: Int): Socket = createSocket().apply { connect(InetSocketAddress(host, port)) }

    override fun createSocket(host: InetAddress, port: Int): Socket = createSocket().apply { connect(InetSocketAddress(host, port)) }

    override fun createSocket(host: String, port: Int, localHost: InetAddress, localPort: Int): Socket =
      createSocket().apply {
        bind(InetSocketAddress(localHost, localPort))
        connect(InetSocketAddress(host, port))
      }

    override fun createSocket(address: InetAddress, port: Int, localAddress: InetAddress, localPort: Int): Socket =
      createSocket().apply {
        bind(InetSocketAddress(localAddress, localPort))
        connect(InetSocketAddress(address, port))
      }
  }

  private class Names(private val context: Context, private val canWait: Boolean) : Dns {
    override fun lookup(hostname: String): List<InetAddress> {
      val isLocked = hostname.trimEnd('.').endsWith(".local", ignoreCase = true) && !isGranted(context)
      if (isLocked) ask(context, canWait)
      return try {
        Dns.SYSTEM.lookup(hostname)
      } catch (error: UnknownHostException) {
        if (isLocked && !isGranted(context)) throw UnknownHostException(reason(context, hostname)).initCause(error)
        throw error
      }
    }

    override fun equals(other: Any?): Boolean = other is Names

    override fun hashCode(): Int = NAME.hashCode()
  }

  private class LocalCleartext(private val context: Context, private val canWait: Boolean) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
      val route = chain.connection()?.route()
      val request = chain.request()
      if (!request.isHttps && route != null) {
        val address = route.socketAddress.address.takeIf { route.proxy.type() == Proxy.Type.DIRECT }
        refuseCleartext(context, request.url, address?.let(::listOf) ?: addressesOf(context, request.url, canWait))
      }
      return chain.proceed(request)
    }
  }

  private class LocalCleartextSocket(private val context: Context, private val canWait: Boolean) : Interceptor {
    override fun intercept(chain: Interceptor.Chain): Response {
      val request = chain.request()
      if (!request.isHttps && request.header("Upgrade").equals("websocket", ignoreCase = true))
        refuseCleartext(context, request.url, addressesOf(context, request.url, canWait))
      return chain.proceed(request)
    }
  }

  private object Watcher : Application.ActivityLifecycleCallbacks {
    override fun onActivityResumed(activity: Activity) {
      resumed = WeakReference(activity as? ComponentActivity)
    }

    override fun onActivityDestroyed(activity: Activity) {
      if (resumed.get() === activity) resumed = WeakReference(null)
      if (asker === activity) asking?.let(::finish)
    }

    override fun onActivityPaused(activity: Activity) = Unit

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit

    override fun onActivityStarted(activity: Activity) = Unit

    override fun onActivityStopped(activity: Activity) = Unit

    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
  }
}
