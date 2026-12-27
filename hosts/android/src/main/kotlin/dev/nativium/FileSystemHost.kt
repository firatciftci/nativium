package dev.nativium

import dev.nativium.specs.FileEntry
import dev.nativium.specs.SnFsSpec
import java.io.File
import java.io.RandomAccessFile
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.nio.file.Files
import java.nio.file.StandardCopyOption

internal class FileSystemHost : SnFsSpec() {
  private class Lock(val key: String, val mode: String, val owner: FileSystemHost)

  private companion object {
    var next = 1
    val files = HashMap<Int, Pair<RandomAccessFile, FileSystemHost>>()
    val locks = HashMap<Int, Lock>()
    val table = Any()
    @Volatile var isChecked = false
  }

  override fun release() {
    synchronized(table) { locks.values.removeAll { it.owner === this } }
  }

  override fun detach() {
    val mine =
      synchronized(table) {
        locks.values.removeAll { it.owner === this }
        val owned = files.filterValues { it.second === this }
        for (key in owned.keys) files.remove(key)
        owned.values.map { it.first }
      }
    for (file in mine) {
      try {
        file.close()
      } catch (_: java.io.IOException) {}
    }
  }

  override fun kind(origin: String, path: String): String? {
    val file = file(origin, path)
    return when {
      file.isDirectory -> "directory"
      file.exists() -> "file"
      else -> null
    }
  }

  override fun list(origin: String, path: String): List<FileEntry> =
    (file(origin, path).listFiles() ?: throw DOMException.notFound("$path is not a directory"))
      .sortedBy { it.name }
      .map { FileEntry(it.name, it.isDirectory) }

  override fun createDirectory(origin: String, path: String) {
    val folder = file(origin, path)
    if (!folder.isDirectory && !folder.mkdirs()) throw DOMException("UnknownError", "couldn't create $path")
  }

  override fun createFile(origin: String, path: String) {
    val file = file(origin, path)
    if (file.exists()) return
    file.parentFile?.mkdirs()
    if (!file.createNewFile() && !file.exists()) throw DOMException("UnknownError", "couldn't create $path")
  }

  override fun remove(origin: String, path: String) {
    val file = file(origin, path)
    if (!file.deleteRecursively()) throw DOMException("UnknownError", "couldn't remove $path")
  }

  override fun move(origin: String, from: String, to: String) {
    Files.move(file(origin, from).toPath(), file(origin, to).toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
  }

  override fun copy(origin: String, from: String, to: String) {
    val target = file(origin, to)
    target.parentFile?.mkdirs()
    Files.copy(file(origin, from).toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING)
  }

  override fun modified(origin: String, path: String): Double = file(origin, path).lastModified().toDouble()

  override fun open(origin: String, path: String): Int {
    val file = RandomAccessFile(file(origin, path), "rw")
    return synchronized(table) {
      val id = next++
      files[id] = file to this
      id
    }
  }

  override fun close(file: Int) {
    synchronized(table) { files.remove(file) }?.first?.close()
  }

  override fun read(file: Int, offset: Double, length: Int): ByteArray {
    val channel = handle(file).channel
    val buffer = ByteBuffer.allocate(length)
    var position = offset.toLong()
    while (buffer.hasRemaining()) {
      val count = channel.read(buffer, position)
      if (count <= 0) break
      position += count
    }
    return buffer.array().copyOf(buffer.position())
  }

  override fun write(file: Int, offset: Double, data: ByteBuffer) {
    val channel = handle(file).channel
    var position = offset.toLong()
    while (data.hasRemaining()) position += channel.write(data, position)
  }

  override fun truncate(file: Int, size: Double) {
    handle(file).setLength(size.toLong())
  }

  override fun size(file: Int): Double = handle(file).length().toDouble()

  override fun flush(file: Int) {
    handle(file).channel.force(false)
  }

  override fun lock(origin: String, path: String, mode: String): Int {
    val key = "$origin\n$path"
    return synchronized(table) {
      val held = locks.values.filter { it.key == key }
      if (!held.all { it.mode == mode && mode != "exclusive" }) return@synchronized 0
      val id = next++
      locks[id] = Lock(key, mode, this)
      id
    }
  }

  override fun unlock(token: Int) {
    synchronized(table) { locks.remove(token) }
  }

  override fun isLocked(origin: String, path: String): Boolean {
    val key = "$origin\n$path"
    return synchronized(table) { locks.values.any { it.key == key || it.key.startsWith("$key/") } }
  }

  private fun handle(file: Int): RandomAccessFile =
    synchronized(table) { files[file]?.first } ?: throw DOMException.invalidState("the file was already closed")

  private fun file(origin: String, path: String): File {
    val folder = File(context.filesDir, "Nativium/FileSystem")
    if (origin != "nativium-launch" && !isChecked) {
      val format = File(folder, "format")
      if (format.exists()) stored { checkFormat(format.readText().trim().toIntOrNull() ?: 0) }
      isChecked = true
    }
    return File(folder, "${URLEncoder.encode(origin, "UTF-8")}/$path")
  }
}
