package dev.nativium

internal class Owner {
  private var current: Any? = null

  fun take(next: Any) {
    current = next
  }

  fun leave(last: Any): Boolean {
    if (current !== last) return false
    current = null
    return true
  }
}
