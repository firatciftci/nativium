package dev.nativium

import android.app.Activity
import android.view.View
import android.view.ViewGroup

@DevApi
public class Prerenders(
  private val activity: Activity,
  private val create: (String) -> NativiumView,
  private val start: (NativiumView) -> Unit,
  private val discard: (NativiumView) -> Unit,
  private val load: (String) -> Unit,
) {
  public var active: NativiumView? = null
  private val views = LinkedHashMap<String, NativiumView>()

  public fun attach(view: NativiumView) {
    view.onReload = { reload(view) }
    view.onPrerender = { url -> if (view === active) prerender(url) }
    view.onCancelPrerender = { url -> if (view === active || view.url == url) views.remove(url)?.let(::remove) }
  }

  private fun reload(source: NativiumView) {
    if (source !== active) {
      views.entries.firstOrNull { it.value === source }?.let { views.remove(it.key) }
      remove(source)
      return
    }
    val next = views.remove(source.url)
    cancelAll()
    if (next == null) {
      load(source.url)
      return
    }
    next.visibility = View.VISIBLE
    next.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
    active = next
    next.activate()
    remove(source)
  }

  private fun prerender(url: String) {
    if (views.containsKey(url)) return
    val content = activity.findViewById<ViewGroup>(android.R.id.content) ?: return
    val view = create(url)
    view.prerender()
    view.visibility = View.INVISIBLE
    view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
    content.addView(view, 0, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    views[url] = view
    attach(view)
    start(view)
  }

  private fun remove(view: NativiumView) {
    (view.parent as? ViewGroup)?.removeView(view)
    discard(view)
  }

  public fun cancelAll() {
    val all = views.values.toList()
    views.clear()
    for (view in all) remove(view)
  }
}
