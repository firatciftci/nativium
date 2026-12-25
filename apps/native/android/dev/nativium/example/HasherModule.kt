package dev.nativium.example

import android.os.Looper

class HasherModule : HasherSpec() {
  override val thread: String
    get() = if (Looper.myLooper() == Looper.getMainLooper()) "main" else "worker"

  override fun sum(values: List<Double>): Double = values.sum()

  override fun offer(values: List<Double>): List<Double> = (emitOffered(values) ?: emptyList()).reversed()

  override fun overtake() {
    kotlin.concurrent.thread {
      for (done in 1..2) emitProgress(HasherProgressDetail(done = done.toDouble()))
    }.join()
    emitProgress(HasherProgressDetail(done = 3.0))
  }

  override suspend fun digest(data: ByteArray): String {
    var hash = 0x811C9DC5.toInt()
    val half = (data.size + 1) / 2
    for ((index, byte) in data.withIndex()) {
      hash = (hash xor (byte.toInt() and 0xFF)) * 0x01000193
      if (index + 1 == half || index + 1 == data.size) emitProgress(HasherProgressDetail(done = (index + 1).toDouble()))
    }
    return "%08x".format(hash)
  }
}
