package dev.nativium

import android.app.AlertDialog
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.Drawable
import android.os.Handler
import android.os.Looper
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.ForegroundColorSpan
import android.text.style.TabStopSpan
import android.util.TypedValue
import android.view.ContextThemeWrapper
import android.view.HapticFeedbackConstants
import android.view.MenuItem as AndroidMenuItem
import android.view.View
import android.view.ViewGroup
import android.view.accessibility.AccessibilityManager
import android.widget.ArrayAdapter
import android.widget.CheckedTextView
import android.widget.FrameLayout
import android.widget.ListPopupWindow
import android.widget.ListView
import android.widget.TextView
import androidx.appcompat.widget.PopupMenu
import com.google.android.material.color.MaterialColors
import dev.nativium.specs.MenuDismissal
import dev.nativium.specs.MenuItem
import dev.nativium.specs.MenuSelection
import dev.nativium.specs.MenuShowing
import dev.nativium.specs.SnMenuChanges
import dev.nativium.specs.SnMenuEvents
import dev.nativium.specs.SnMenuProps
import dev.nativium.specs.SnMenuViewSpec
import kotlin.math.max
import kotlin.math.roundToInt
import com.google.android.material.R as Material

internal class SnMenuView(context: Context, private val events: SnMenuEvents) : View(context), SnMenuViewSpec, NativePresentingView {
  private val handler = Handler(Looper.getMainLooper())
  private var anchor: NativeNode? = null
  private var mode = "dropdown"
  private var items = emptyList<MenuItem>()
  private var showing = 0
  private var popup: PopupMenu? = null
  private var ghost: View? = null
  private val ids = HashMap<Int, String>()
  private var nextId = 1
  private var nextGroup = 1
  private var shortcutStop = 0f
  private var dialog: AlertDialog? = null
  private var dropdown: ListPopupWindow? = null
  private var rows = emptyList<Row>()
  private var isNotified = false
  private var isClosed = false

  private val root get() = events.instance.nativeView
  private val isOpen get() = popup != null || dialog != null || dropdown != null

  override fun update(props: SnMenuProps, changed: SnMenuChanges) {
    val node = props.anchor
    if (mode == "context" && (anchor != node || props.mode != "context")) anchor?.let { events.instance.nativeLongPress(it, null) }
    anchor = node
    mode = props.mode
    if (mode == "context" && node != null) events.instance.nativeLongPress(node) { open(it) }
  }

  private fun dismissed() {
    val ended = MenuDismissal(showing)
    handler.post { if (!isClosed) events.dismissed(ended) }
  }

  private fun theme(): Context {
    val dark = root?.isDark == true
    return ContextThemeWrapper(context, if (dark) Material.style.Theme_Material3_Dark_NoActionBar else Material.style.Theme_Material3_Light_NoActionBar)
  }

  private fun px(value: Float): Int = (value * resources.displayMetrics.density).roundToInt()

  private fun anchorView(): View? = anchor?.let { events.instance.nativeAnchor(it)?.second }

  override fun show(menu: MenuShowing) {
    if (isOpen) return
    take(menu)
    if (mode == "picker") showPicker() else showMenu(null)
  }

  private fun take(menu: MenuShowing) {
    items = menu.items
    showing = menu.showing
  }

  private fun request(): MenuShowing? = events.request()?.takeIf { it.items.isNotEmpty() }

  private fun open(at: IntArray?) {
    if (popup != null || isClosed) return
    take(request() ?: return)
    if (isClosed) return
    showMenu(at)
  }

  private fun showMenu(at: IntArray?) {
    val view = anchorView()
    if (view == null) {
      dismissed()
      return
    }
    val target = at?.let { ghost(view, it) } ?: view
    val menu = PopupMenu(theme(), target)
    ids.clear()
    nextId = 1
    nextGroup = 1
    shortcutStop = stop()
    menu.menu.setGroupDividerEnabled(true)
    fill(menu.menu, -1)
    menu.setForceShowIcon(true)
    menu.setOnDismissListener {
      if (popup !== menu) return@setOnDismissListener
      popup = null
      unghost()
      dismissed()
    }
    popup = menu
    menu.show()
    if (at != null) target.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
  }

  private fun ghost(view: View, at: IntArray): View {
    val decor = view.rootView as? FrameLayout ?: return view
    val ghost = View(view.context)
    decor.addView(
      ghost,
      FrameLayout.LayoutParams(1, 1).apply {
        leftMargin = at[0]
        topMargin = at[1]
      },
    )
    ghost.layout(at[0], at[1], at[0] + 1, at[1] + 1)
    this.ghost = ghost
    return ghost
  }

  private fun unghost() {
    val ghost = ghost ?: return
    this.ghost = null
    (ghost.parent as? ViewGroup)?.removeView(ghost)
  }

  private fun children(parent: Int): List<Pair<Int, MenuItem>> =
    items.withIndex().filter { it.value.parent == parent }.map { it.index to it.value }

  private fun fill(menu: android.view.Menu, parent: Int) {
    val run = Run(nextGroup++)
    for ((index, entry) in children(parent)) {
      if (entry.kind != "section") {
        add(menu, index, entry, run)
        continue
      }
      run.group = nextGroup++
      run.radio = android.view.Menu.NONE
      if (entry.title.isNotEmpty()) menu.add(run.group, android.view.Menu.NONE, android.view.Menu.NONE, entry.title).isEnabled = false
      for ((child, item) in children(index)) add(menu, child, item, run)
      run.group = nextGroup++
      run.radio = android.view.Menu.NONE
    }
  }

  private fun add(menu: android.view.Menu, index: Int, entry: MenuItem, run: Run) {
    val id = nextId++
    ids[id] = entry.id
    val title = title(entry)
    val item =
      when (entry.kind) {
        "submenu" -> {
          run.radio = android.view.Menu.NONE
          val sub = menu.addSubMenu(run.group, id, android.view.Menu.NONE, title)
          sub.setGroupDividerEnabled(true)
          fill(sub, index)
          sub.item
        }
        "radio" -> {
          if (run.radio == android.view.Menu.NONE) run.radio = nextGroup++
          menu.add(run.radio, id, android.view.Menu.NONE, title).also { menu.setGroupCheckable(run.radio, true, true) }
        }
        else -> {
          run.radio = android.view.Menu.NONE
          menu.add(run.group, id, android.view.Menu.NONE, title).also { it.isCheckable = entry.kind == "checkbox" }
        }
      }
    icon(entry)?.let { item.icon = it }
    if (entry.kind != "submenu") keepOpen(item, menu)
    refresh(item, entry)
  }

  private fun keepOpen(item: AndroidMenuItem, menu: android.view.Menu) {
    item.setShowAsAction(AndroidMenuItem.SHOW_AS_ACTION_COLLAPSE_ACTION_VIEW)
    item.actionView = View(context)
    item.setOnActionExpandListener(
      object : AndroidMenuItem.OnActionExpandListener {
        override fun onMenuItemActionExpand(item: AndroidMenuItem) = false

        override fun onMenuItemActionCollapse(item: AndroidMenuItem) = false
      },
    )
    item.setOnMenuItemClickListener {
      ids[it.itemId]?.let { id -> select(id, menu) }
      false
    }
  }

  private fun refresh(item: AndroidMenuItem, entry: MenuItem) {
    item.isEnabled = !entry.disabled
    item.title = title(entry)
    if (entry.kind == "checkbox" || (entry.kind == "radio" && entry.checked)) item.isChecked = entry.checked
  }

  private fun select(id: String, from: android.view.Menu) {
    val picked = showing
    val reply = events.select(MenuSelection(picked, id))
    if (picked != showing) return
    if (reply?.keep != true) {
      from.close()
      popup?.dismiss()
      return
    }
    items = reply.items
    val menu = popup?.menu ?: return
    shortcutStop = stop()
    for (entry in items) {
      if (entry.kind == "section") continue
      val item = ids.entries.firstOrNull { it.value == entry.id }?.key?.let(menu::findItem) ?: continue
      refresh(item, entry)
    }
  }

  private fun stop(): Float {
    val size = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, MENU_TEXT_SIZE, resources.displayMetrics)
    val paint = TextPaint().apply { textSize = size }
    var widest = 0f
    for (entry in items) if (entry.shortcut.isNotEmpty()) widest = max(widest, paint.measureText(entry.title))
    return widest + px(SHORTCUT_GAP)
  }

  private fun icon(entry: MenuItem): Drawable? {
    val node = entry.icon ?: return null
    val page = root ?: return null
    val size = px(ICON_SIZE)
    val drawing = SvgDrawing(page.svgImage(node.id, size.toFloat(), size.toFloat()))
    if (drawing.isEmpty) return null
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    drawing.draw(Canvas(bitmap))
    val tint = theme().obtainStyledAttributes(intArrayOf(android.R.attr.textColorSecondary))
    val color = tint.getColorStateList(0)
    tint.recycle()
    return BitmapDrawable(resources, bitmap).apply { setTintList(color) }
  }

  private fun title(entry: MenuItem): CharSequence {
    val shortcut = entry.shortcut
    val out = SpannableString(if (shortcut.isEmpty()) entry.title else "${entry.title}\t$shortcut")
    if (entry.destructive) {
      out.setSpan(ForegroundColorSpan(MaterialColors.getColor(theme(), androidx.appcompat.R.attr.colorError, Color.RED)), 0, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    if (shortcut.isNotEmpty()) {
      out.setSpan(TabStopSpan.Standard(shortcutStop.roundToInt()), 0, out.length, Spanned.SPAN_INCLUSIVE_INCLUSIVE)
      out.setSpan(ForegroundColorSpan(MaterialColors.getColor(theme(), android.R.attr.textColorSecondary, Color.GRAY)), entry.title.length + 1, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
    }
    return out
  }

  private fun showPicker() {
    rows =
      items.mapNotNull { entry ->
        when {
          entry.kind == "section" -> Row(entry.title, null, true, true, false)
          entry.kind == "submenu" -> null
          else -> Row((if (entry.parent >= 0) GROUP_INDENT else "") + entry.title, entry.id, !entry.disabled, false, entry.checked)
        }
      }
    isNotified = false
    val view = anchorView()
    if (view == null) {
      dismissed()
      return
    }
    val accessibility = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
    val isTablet = resources.configuration.smallestScreenWidthDp >= TABLET_WIDTH
    if (isTablet && accessibility?.isTouchExplorationEnabled != true) showDropdown(view) else showDialog(view.context)
  }

  private fun adapter(context: Context, layout: Int) =
    object : ArrayAdapter<Row>(context, layout, rows) {
      override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
        val view = super.getView(position, convertView, parent) as TextView
        val row = rows[position]
        view.text = row.title
        if (view is CheckedTextView) {
          if (row.group && view.checkMarkDrawable != null) {
            view.tag = view.checkMarkDrawable
            view.checkMarkDrawable = null
          } else if (!row.group && view.checkMarkDrawable == null) {
            view.checkMarkDrawable = view.tag as? Drawable
          }
        }
        view.isEnabled = row.group || row.enabled
        return view
      }

      override fun areAllItemsEnabled() = rows.all { it.enabled && !it.group }

      override fun isEnabled(position: Int) = rows.getOrNull(position)?.let { it.enabled && !it.group } ?: false
    }

  private fun showDialog(owner: Context) {
    val builder = AlertDialog.Builder(owner).setCancelable(true)
    val context = builder.context
    val list = ListView(context)
    list.cacheColorHint = 0
    list.isFocusableInTouchMode = true
    list.adapter = adapter(context, android.R.layout.select_dialog_singlechoice)
    list.choiceMode = ListView.CHOICE_MODE_SINGLE
    list.setOnItemClickListener { _, _, position, _ ->
      val picked = showing
      rows[position].id?.let(::choose)
      if (picked == showing) dialog?.dismiss()
    }
    val checked = rows.indexOfFirst { it.checked }
    if (checked >= 0) {
      list.setSelection(checked)
      list.setItemChecked(checked, true)
    }
    builder.setView(list)
    val shown = builder.create()
    shown.setOnDismissListener {
      if (dialog !== shown) return@setOnDismissListener
      dialog = null
      dismissed()
    }
    dialog = shown
    shown.show()
    shown.window?.setDimAmount(CHROME_DIM)
  }

  private fun showDropdown(anchorView: View) {
    val popup = ListPopupWindow(anchorView.context)
    popup.anchorView = anchorView
    popup.isModal = true
    popup.setAdapter(adapter(anchorView.context, android.R.layout.select_dialog_singlechoice))
    popup.setOnItemClickListener { _, _, position, _ ->
      rows[position].id?.let(::choose)
      popup.dismiss()
    }
    popup.setOnDismissListener {
      if (dropdown !== popup) return@setOnDismissListener
      dropdown = null
      dismissed()
    }
    dropdown = popup
    popup.show()
    val index = rows.indexOfFirst { it.checked }
    if (index >= 0) {
      popup.listView?.choiceMode = ListView.CHOICE_MODE_SINGLE
      popup.listView?.setItemChecked(index, true)
      popup.setSelection(index)
    }
  }

  private fun choose(id: String) {
    if (isNotified) return
    isNotified = true
    events.select(MenuSelection(showing, id))
  }

  override fun dismiss() {
    popup?.let {
      popup = null
      it.setOnDismissListener(null)
      it.dismiss()
      unghost()
    }
    dialog?.let {
      dialog = null
      it.setOnDismissListener(null)
      it.dismiss()
    }
    dropdown?.let {
      dropdown = null
      it.setOnDismissListener(null)
      it.dismiss()
    }
  }

  private fun end() {
    popup?.dismiss()
    dialog?.dismiss()
    dropdown?.dismiss()
  }

  override fun userOpen() {
    if (mode == "context") open(null) else request()?.let(::show)
  }

  override fun userSelect(id: String, title: String) {
    val chosen = id.ifEmpty { items.firstOrNull { it.title == title && it.kind != "section" }?.id ?: return }
    if (mode == "picker") {
      choose(chosen)
      end()
      return
    }
    val item = ids.entries.firstOrNull { it.value == chosen }?.key
    val menu = popup
    if (menu != null && item != null) {
      menu.menu.performIdentifierAction(item, 0)
      return
    }
    events.select(MenuSelection(showing, chosen))
    dismissed()
  }

  override fun userDismiss(): Boolean {
    if (!isOpen) return false
    end()
    return true
  }

  override fun close() {
    isClosed = true
    if (mode == "context") anchor?.let { events.instance.nativeLongPress(it, null) }
    dismiss()
  }

  private class Run(var group: Int, var radio: Int = android.view.Menu.NONE)

  private class Row(val title: String, val id: String?, val enabled: Boolean, val group: Boolean, val checked: Boolean)

  private companion object {
    const val TABLET_WIDTH = 600
    const val GROUP_INDENT = "    "
    const val ICON_SIZE = 24f
    const val SHORTCUT_GAP = 32f
    const val MENU_TEXT_SIZE = 16f
  }
}
