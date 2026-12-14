package dev.nativium

import android.content.Context
import java.io.File

internal object UnitCache {
  private const val PRECOMPILED = "app/__nativium/precompiled"

  @Volatile private var root: File? = null

  fun directory(context: Context): File =
    root ?: synchronized(this) { root ?: prepare(context).also { root = it } }

  private fun prepare(context: Context): File {
    val root = File(context.cacheDir, "nativium-units")
    val wasm = File(root, "wasm").apply { mkdirs() }
    val stamp = File(wasm, "installed")
    val installed = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime.toString()
    if (stamp.takeIf { it.exists() }?.readText() == installed) return root
    val source = "$PRECOMPILED/${System.getProperty("os.arch")}"
    for (name in context.assets.list(source).orEmpty()) {
      val partial = File(wasm, "$name.partial")
      context.assets.open("$source/$name").use { input -> partial.outputStream().use { input.copyTo(it) } }
      partial.renameTo(File(wasm, name))
    }
    stamp.writeText(installed)
    return root
  }
}
