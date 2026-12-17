// Generated from file-system.native.ts by Nativium. Edits are overwritten.
package dev.nativium.specs

import androidx.annotation.Keep
import dev.nativium.BlobRef
import dev.nativium.DOMException
import dev.nativium.JSFunction
import dev.nativium.JSONValue
import dev.nativium.NativeModule
import dev.nativium.NativeNode
import dev.nativium.NativeObject
import dev.nativium.NativeReader
import dev.nativium.NativeRecord
import dev.nativium.NativeResult
import dev.nativium.NativeSurface
import dev.nativium.NativeViewInstance
import dev.nativium.NativeWriter
import dev.nativium.nativeEnum
import kotlinx.coroutines.flow.Flow

internal data class FileEntry(
  val name: String,
  val isDirectory: Boolean,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.string(this.name)
    w.bool(this.isDirectory)
  }

  companion object {
    fun read(r: NativeReader): FileEntry = FileEntry(name = r.string(), isDirectory = r.bool())
  }
}

internal abstract class SnFsSpec : NativeModule("sn.fs", "76c334a6012e33fa", workers = true) {
  abstract fun kind(origin: String, path: String): String?

  abstract fun list(origin: String, path: String): List<FileEntry>

  abstract fun createDirectory(origin: String, path: String)

  abstract fun createFile(origin: String, path: String)

  abstract fun remove(origin: String, path: String)

  abstract fun move(origin: String, from: String, to: String)

  abstract fun copy(origin: String, from: String, to: String)

  abstract fun modified(origin: String, path: String): Double

  abstract fun open(origin: String, path: String): Int

  abstract fun close(file: Int)

  abstract fun read(file: Int, offset: Double, length: Int): ByteArray

  abstract fun write(file: Int, offset: Double, data: java.nio.ByteBuffer)

  abstract fun truncate(file: Int, size: Double)

  abstract fun size(file: Int): Double

  abstract fun flush(file: Int)

  abstract fun lock(origin: String, path: String, mode: String): Int

  abstract fun unlock(token: Int)

  abstract fun isLocked(origin: String, path: String): Boolean

  final override val nativeSignatures: Array<String> = arrayOf("(Ljava/lang/String;Ljava/lang/String;)[B", "(Ljava/lang/String;Ljava/lang/String;)[B", "(Ljava/lang/String;Ljava/lang/String;)V", "(Ljava/lang/String;Ljava/lang/String;)V", "(Ljava/lang/String;Ljava/lang/String;)V", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)V", "(Ljava/lang/String;Ljava/lang/String;)D", "(Ljava/lang/String;Ljava/lang/String;)I", "(I)V", "(IDI)[B", "(IDLjava/nio/ByteBuffer;)V", "(ID)V", "(I)D", "(I)V", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;)I", "(I)V", "(Ljava/lang/String;Ljava/lang/String;)Z")

  @Keep
  protected fun __sn0(a0: String, a1: String): ByteArray {
    val value = kind(a0, a1)
    val w = nativeWriter()
    w.optional(value) { x1 -> this.string(x1) }
    return w.bytes()
  }

  @Keep
  protected fun __sn1(a0: String, a1: String): ByteArray {
    val value = list(a0, a1)
    val w = nativeWriter()
    w.array(value) { x1 -> x1.write(this) }
    return w.bytes()
  }

  @Keep
  protected fun __sn2(a0: String, a1: String) {
    createDirectory(a0, a1)
  }

  @Keep
  protected fun __sn3(a0: String, a1: String) {
    createFile(a0, a1)
  }

  @Keep
  protected fun __sn4(a0: String, a1: String) {
    remove(a0, a1)
  }

  @Keep
  protected fun __sn5(a0: String, a1: String, a2: String) {
    move(a0, a1, a2)
  }

  @Keep
  protected fun __sn6(a0: String, a1: String, a2: String) {
    copy(a0, a1, a2)
  }

  @Keep
  protected fun __sn7(a0: String, a1: String): Double {
    return modified(a0, a1)
  }

  @Keep
  protected fun __sn8(a0: String, a1: String): Int {
    return open(a0, a1)
  }

  @Keep
  protected fun __sn9(a0: Int) {
    close(a0)
  }

  @Keep
  protected fun __sn10(a0: Int, a1: Double, a2: Int): ByteArray {
    val value = read(a0, a1, a2)
    val w = nativeWriter()
    w.buffer(value)
    return w.bytes()
  }

  @Keep
  protected fun __sn11(a0: Int, a1: Double, a2: java.nio.ByteBuffer) {
    write(a0, a1, a2)
  }

  @Keep
  protected fun __sn12(a0: Int, a1: Double) {
    truncate(a0, a1)
  }

  @Keep
  protected fun __sn13(a0: Int): Double {
    return size(a0)
  }

  @Keep
  protected fun __sn14(a0: Int) {
    flush(a0)
  }

  @Keep
  protected fun __sn15(a0: String, a1: String, a2: String): Int {
    return lock(a0, a1, a2)
  }

  @Keep
  protected fun __sn16(a0: Int) {
    unlock(a0)
  }

  @Keep
  protected fun __sn17(a0: String, a1: String): Boolean {
    return isLocked(a0, a1)
  }
}
