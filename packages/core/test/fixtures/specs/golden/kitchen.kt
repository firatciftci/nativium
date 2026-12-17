// Generated from kitchen.native.ts by Nativium. Edits are overwritten.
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

enum class Mode(val value: String) {
  Fast("fast"),
  SlowMotion("slow-motion"),
}

data class Point(
  val x: Double,
  val y: Double,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.f64(this.x)
    w.f64(this.y)
  }

  companion object {
    fun read(r: NativeReader): Point = Point(x = r.f64(), y = r.f64())
  }
}

data class ShapeCircle(
  val center: Point,
  val radius: Double,
) : Shape {
  override val nativeTag: Int get() = 0

  override fun write(w: NativeWriter) {
    this.center.write(w)
    w.f64(this.radius)
  }

  companion object {
    fun read(r: NativeReader): ShapeCircle = ShapeCircle(center = Point.read(r), radius = r.f64())
  }
}

data class ShapeSquare(
  val side: Double,
) : Shape {
  override val nativeTag: Int get() = 1

  override fun write(w: NativeWriter) {
    w.f64(this.side)
  }

  companion object {
    fun read(r: NativeReader): ShapeSquare = ShapeSquare(side = r.f64())
  }
}

data class Take(
  val session: SessionSpec,
  val marks: List<SessionSpec>,
) : NativeRecord {
  override fun write(w: NativeWriter) {
    w.obj(this.session)
    w.array(this.marks) { x1 -> this.obj(x1) }
  }

  companion object {
    fun read(r: NativeReader): Take = Take(session = r.obj<SessionSpec>(), marks = r.array { this.obj<SessionSpec>() })
  }
}

sealed interface Shape : NativeRecord {
  val nativeTag: Int

  fun writeTagged(w: NativeWriter) {
    w.u8(nativeTag)
    write(w)
  }

  companion object {
    fun read(r: NativeReader): Shape =
      when (r.u8()) {
        0 -> ShapeCircle.read(r)
        1 -> ShapeSquare.read(r)
        else -> throw DOMException.data("Shape has no such kind")
      }
  }
}

enum class KitchenObservable {
  Level,
  Moved,
  Ready,
  Cut,
}

/** Exercises every type the generators handle. */
abstract class KitchenSpec : NativeModule("Kitchen", "f08fff355e868ef2") {
  /** Adds two numbers. */
  abstract fun add(a: Double, b: Double): Double

  abstract fun count(items: List<String>): Int

  abstract fun mode(): Mode

  abstract fun setMode(mode: Mode, isStrict: Boolean)

  abstract fun area(shape: Shape): Double

  abstract fun shapes(): List<Shape>

  abstract fun lookup(table: Map<String, Double>, key: String?): Double?

  abstract fun bytes(data: java.nio.ByteBuffer): ByteArray

  abstract fun echo(value: JSONValue): JSONValue

  abstract suspend fun load(url: String): List<Point>

  abstract suspend fun pause(ms: Double)

  abstract fun ticks(interval: Double): Flow<Int>

  abstract fun headings(): Flow<Point>

  abstract fun each(items: List<String>, isKept: JSFunction<String, Boolean>): Int

  abstract suspend fun ping(done: JSFunction<Unit, Unit>)

  abstract fun big(value: Long): Long

  abstract fun open(name: String): SessionSpec

  abstract fun join(first: SessionSpec, second: SessionSpec?): Int

  abstract suspend fun stamp(file: BlobRef, `when`: java.util.Date, at: java.net.URI): BlobRef

  abstract suspend fun takes(all: Map<String, SessionSpec>): List<Take>

  abstract val version: String

  abstract var volume: Double

  abstract val level: Double

  open fun observe(member: KitchenObservable, active: Boolean) {}

  fun levelDidChange() {
    nativeEmit(24, null)
  }

  fun emitMoved(detail: Point) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(25, w)
  }

  fun emitReady() {
    nativeEmit(26, null)
  }

  fun emitCut(detail: Take) {
    val w = nativeWriter()
    try {
      detail.write(w)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(27, w)
  }

  final override val nativeSignatures: Array<String> = arrayOf("(DD)D", "()I", "()I", "(IZ)V", "()D", "()[B", "()[B", "(Ljava/nio/ByteBuffer;)[B", "()[B", "(DLjava/lang/String;)V", "(DD)V", "(DD)V", "(D)V", "(D)I", "(DD)V", "()[B", "(Ljava/lang/String;)D", "(DD)I", "(D)V", "(D)V", "()Ljava/lang/String;", "()D", "(D)V", "()D", "", "", "", "", "(Ljava/lang/String;)D", "(D)Ljava/lang/String;", "(D)D", "(DD)V", "(D)I", "", "", "(DD)V", "(DD)V", "(D)D", "(D)[B", "(D)V")

  final override fun nativeObserve(slot: Int, active: Boolean, target: Double) {
    when (slot) {
      24 -> observe(KitchenObservable.Level, active)
      25 -> observe(KitchenObservable.Moved, active)
      26 -> observe(KitchenObservable.Ready, active)
      27 -> observe(KitchenObservable.Cut, active)
      33 -> nativeObject<SessionSpec>(target)?.observe(SessionObservable.State, active)
      34 -> nativeObject<SessionSpec>(target)?.observe(SessionObservable.Level, active)
    }
  }

  @Keep
  protected fun __sn0(a0: Double, a1: Double): Double {
    return add(a0, a1)
  }

  @Keep
  protected fun __sn1(): Int {
    val r = nativeReader()
    val a0 = r.array { this.string() }
    return count(a0)
  }

  @Keep
  protected fun __sn2(): Int {
    return mode().ordinal
  }

  @Keep
  protected fun __sn3(a0: Int, a1: Boolean) {
    setMode(nativeEnum(Mode.entries, a0), a1)
  }

  @Keep
  protected fun __sn4(): Double {
    val r = nativeReader()
    val a0 = Shape.read(r)
    return area(a0)
  }

  @Keep
  protected fun __sn5(): ByteArray {
    val value = shapes()
    val w = nativeWriter()
    w.array(value) { x1 -> x1.writeTagged(this) }
    return w.bytes()
  }

  @Keep
  protected fun __sn6(): ByteArray {
    val r = nativeReader()
    val a0 = r.map { this.f64() }
    val a1 = r.optional { this.string() }
    val value = lookup(a0, a1)
    val w = nativeWriter()
    w.optional(value) { x1 -> this.f64(x1) }
    return w.bytes()
  }

  @Keep
  protected fun __sn7(a0: java.nio.ByteBuffer): ByteArray {
    val value = bytes(a0)
    val w = nativeWriter()
    w.buffer(value)
    return w.bytes()
  }

  @Keep
  protected fun __sn8(): ByteArray {
    val r = nativeReader()
    val a0 = r.json()
    val value = echo(a0)
    val w = nativeWriter()
    w.json(value)
    return w.bytes()
  }

  @Keep
  protected fun __sn9(call: Double, a0: String) {
    nativeLaunch(call) {
      val value = load(a0)
      val w = nativeWriter()
      w.array(value) { x1 -> x1.write(this) }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn10(call: Double, a0: Double) {
    nativeLaunch(call) {
      pause(a0)
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn11(call: Double, a0: Double) {
    nativeStream(call, ticks(a0), false) { item ->
      NativeResult.Number(item.toDouble())
    }
  }

  @Keep
  protected fun __sn12(call: Double) {
    nativeStream(call, headings(), true) { item ->
      val value = item
      val w = nativeWriter()
      value.write(w)
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn13(a1: Double): Int {
    val r = nativeReader()
    val a0 = r.array { this.string() }
    return each(a0, nativeCallback<String, Boolean>(a1, { x -> this.string(x) }, { this.bool() }))
  }

  @Keep
  protected fun __sn14(call: Double, a0: Double) {
    nativeLaunch(call) {
      ping(nativeCallback<Unit, Unit>(a0, {}, {}))
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn15(): ByteArray {
    val r = nativeReader()
    val a0 = r.i64()
    val value = big(a0)
    val w = nativeWriter()
    w.i64(value)
    return w.bytes()
  }

  @Keep
  protected fun __sn16(a0: String): Double {
    return nativeSend(open(a0))
  }

  @Keep
  protected fun __sn17(a0: Double, a1: Double): Int {
    val b0 = nativeRequire<SessionSpec>(a0)
    val b1 = nativeObject<SessionSpec>(a1)
    return join(b0, b1)
  }

  @Keep
  protected fun __sn18(call: Double) {
    val r = nativeReader()
    val a0 = r.file()
    val a1 = r.date()
    val a2 = r.url()
    nativeLaunch(call) {
      val value = stamp(a0, a1, a2)
      val w = nativeWriter()
      w.file(value)
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn19(call: Double) {
    val r = nativeReader()
    val a0 = r.map { this.obj<SessionSpec>() }
    nativeLaunch(call) {
      val value = takes(a0)
      val w = nativeWriter()
      w.array(value) { x1 -> x1.write(this) }
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn20(): String {
    return version
  }

  @Keep
  protected fun __sn21(): Double {
    return volume
  }

  @Keep
  protected fun __sn22(value: Double) {
    volume = value
  }

  @Keep
  protected fun __sn23(): Double {
    return level
  }

  @Keep
  protected fun __sn28(a0: String): Double {
    val r = nativeReader()
    val a1 = r.optional { this.int() }
    return nativeSend(Session(a0, a1))
  }

  @Keep
  protected fun __sn29(o: Double): String {
    return nativeRequire<SessionSpec>(o).name
  }

  @Keep
  protected fun __sn30(o: Double): Double {
    return nativeRequire<SessionSpec>(o).rate
  }

  @Keep
  protected fun __sn31(o: Double, value: Double) {
    nativeRequire<SessionSpec>(o).rate = value
  }

  @Keep
  protected fun __sn32(o: Double): Int {
    return nativeRequire<SessionSpec>(o).state.ordinal
  }

  @Keep
  protected fun __sn35(call: Double, o: Double) {
    val self = nativeRequire<SessionSpec>(o)
    val r = nativeReader()
    val a0 = r.buffer()
    nativeLaunch(call) {
      self.start(a0)
      NativeResult.Void
    }
  }

  @Keep
  protected fun __sn36(call: Double, o: Double) {
    val self = nativeRequire<SessionSpec>(o)
    nativeLaunch(call) {
      val value = self.stop()
      val w = nativeWriter()
      w.blob(value)
      NativeResult.Bytes(w.bytes())
    }
  }

  @Keep
  protected fun __sn37(o: Double): Double {
    val self = nativeRequire<SessionSpec>(o)
    return nativeSend(self.next())
  }

  @Keep
  protected fun __sn38(o: Double): ByteArray {
    val self = nativeRequire<SessionSpec>(o)
    val value = self.siblings()
    val w = nativeWriter()
    w.array(value) { x1 -> this.obj(x1) }
    return w.bytes()
  }

  @Keep
  protected fun __sn39(o: Double) {
    val self = nativeRequire<SessionSpec>(o)
    self.close()
  }
}

enum class SessionObservable {
  State,
  Level,
}

/** A recording session. */
abstract class SessionSpec : NativeObject() {
  final override val nativeModuleName: String = "Kitchen"

  abstract val name: String

  abstract var rate: Double

  abstract val state: Mode

  abstract suspend fun start(data: ByteArray)

  abstract suspend fun stop(): BlobRef

  abstract fun next(): SessionSpec?

  abstract fun siblings(): List<SessionSpec>

  abstract fun close()

  open fun observe(member: SessionObservable, active: Boolean) {}

  fun stateDidChange() {
    nativeEmit(33, null)
  }

  fun emitLevel(detail: Double) {
    val w = nativeWriter()
    try {
      w.f64(detail)
    } catch (error: Exception) {
      nativeFailed(error)
      return
    }
    nativeEmit(34, w)
  }
}
