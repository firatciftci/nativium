package dev.nativium

internal class Listeners<T> {
  private val entries = ArrayList<Pair<Any, (T) -> Unit>>()

  @Synchronized
  fun listen(owner: Any, next: ((T) -> Unit)?) {
    entries.removeAll { it.first === owner }
    if (next != null) entries.add(owner to next)
  }

  @get:Synchronized
  val current: ((T) -> Unit)?
    get() = entries.lastOrNull()?.second

  @get:Synchronized
  val all: List<(T) -> Unit>
    get() = entries.map { it.second }

  @get:Synchronized
  val isEmpty: Boolean
    get() = entries.isEmpty()
}
