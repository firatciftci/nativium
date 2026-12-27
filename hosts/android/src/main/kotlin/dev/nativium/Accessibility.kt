package dev.nativium

import android.graphics.Rect
import android.graphics.RectF
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.text.SpannableString
import android.text.Spanned
import android.text.style.URLSpan
import android.view.MotionEvent
import android.view.View
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityNodeInfo.AccessibilityAction
import android.view.accessibility.AccessibilityNodeProvider
import android.widget.TextView
import androidx.core.R as Core
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat
import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.WeakHashMap

private const val HOST = View.NO_ID
private const val TEXT = 1
private const val BUTTON = 2
private const val LINK = 3
private const val HEADING = 4
private const val IMAGE = 5
private const val CHECKBOX = 6
private const val RADIO = 7
private const val SWITCH = 8
private const val TEXT_FIELD = 9
private const val SEARCH_FIELD = 10
private const val ADJUSTABLE = 11
private const val PROGRESS = 12
private const val POPUP_BUTTON = 13
private const val TAB = 14
private const val OPTION = 15
private const val MENU_ITEM = 16
private const val EMBEDDED = 17
private val KIND_NAMES =
  arrayOf(
    "none", "text", "button", "link", "heading", "image", "checkbox", "radio", "switch", "textField", "searchField",
    "adjustable", "progress", "popupButton", "tab", "option", "menuItem", "embedded",
  )
private const val DISABLED = 1
private const val MULTISELECTABLE = 1 shl 5
private const val MODAL = 1 shl 4
private const val SURFACE = 1 shl 8
private const val ARIA_ROLE = 1 shl 9
private const val TITLE_DESCRIPTION = 1 shl 10
private const val EDITABLE = 1 shl 14
private const val DEFAULT_ACTION = 1 shl 15
private const val CLICK = 1 shl 0
private const val FOCUS = 1 shl 1
private const val COLLAPSE = 1 shl 3
private const val EXPAND = 1 shl 4
private const val DECREMENT = 1 shl 6
private const val INCREMENT = 1 shl 7
private const val SCROLL_DOWN = 1 shl 11
private const val SCROLL_LEFT = 1 shl 12
private const val SCROLL_RIGHT = 1 shl 13
private const val SCROLL_UP = 1 shl 14
private const val SCROLLS = SCROLL_DOWN or SCROLL_LEFT or SCROLL_RIGHT or SCROLL_UP
private const val SHOW_CONTEXT_MENU = 1 shl 21
private const val RELEVANT_ADDITIONS = 1
private const val RELEVANT_REMOVALS = 2
private const val RELEVANT_TEXT = 4
private const val RELEVANT_ALL = 8
private const val NAME_FROM_ATTRIBUTE = 2
private const val NAME_FROM_PLACEHOLDER = 6
private val PICKER_CLASSES = mapOf(
  "Date" to "android.widget.DatePicker",
  "DateTime" to "android.widget.Spinner",
  "InputTime" to "android.widget.TimePicker",
)
private val NAMED_FROM_CONTENT_ROLES = setOf(
  "button", "cell", "checkbox", "columnheader", "gridcell", "heading", "link", "menuitem", "menuitemcheckbox",
  "menuitemradio", "option", "radio", "row", "rowheader", "switch", "tab", "tooltip", "treeitem",
)
private val CONTROL_ROLES = setOf("listbox", "treegrid", "treeitem", "scrollbar")
private val OPEN_LEAVES = setOf(CHECKBOX, RADIO, SWITCH, TAB, OPTION, MENU_ITEM)
private val RANGES = setOf("scrollbar", "separator")
private val CUSTOM_ACTIONS = listOf(
  Core.id.accessibility_custom_action_0, Core.id.accessibility_custom_action_1,
  Core.id.accessibility_custom_action_2, Core.id.accessibility_custom_action_3,
  Core.id.accessibility_custom_action_4, Core.id.accessibility_custom_action_5,
  Core.id.accessibility_custom_action_6, Core.id.accessibility_custom_action_7,
  Core.id.accessibility_custom_action_8, Core.id.accessibility_custom_action_9,
  Core.id.accessibility_custom_action_10, Core.id.accessibility_custom_action_11,
  Core.id.accessibility_custom_action_12, Core.id.accessibility_custom_action_13,
  Core.id.accessibility_custom_action_14, Core.id.accessibility_custom_action_15,
  Core.id.accessibility_custom_action_16, Core.id.accessibility_custom_action_17,
  Core.id.accessibility_custom_action_18, Core.id.accessibility_custom_action_19,
  Core.id.accessibility_custom_action_20, Core.id.accessibility_custom_action_21,
  Core.id.accessibility_custom_action_22, Core.id.accessibility_custom_action_23,
  Core.id.accessibility_custom_action_24, Core.id.accessibility_custom_action_25,
  Core.id.accessibility_custom_action_26, Core.id.accessibility_custom_action_27,
  Core.id.accessibility_custom_action_28, Core.id.accessibility_custom_action_29,
  Core.id.accessibility_custom_action_30, Core.id.accessibility_custom_action_31,
)
private const val THROTTLE_MILLIS = 100L
private const val OFFSCREEN = "AccessibilityNodeInfo.offscreen"
private const val SCROLL_SHARE = "0.8"
private const val ELEMENT_KEYS = "ACTION_ARGUMENT_HTML_ELEMENT_STRING_VALUES"
private const val GRANULARITIES =
  AccessibilityNodeInfo.MOVEMENT_GRANULARITY_CHARACTER or AccessibilityNodeInfo.MOVEMENT_GRANULARITY_WORD or
    AccessibilityNodeInfo.MOVEMENT_GRANULARITY_LINE or AccessibilityNodeInfo.MOVEMENT_GRANULARITY_PARAGRAPH
private val LISTS = setOf("list", "listbox", "menu", "menubar", "tree", "tablist", "radiogroup")
private val COLLECTIONS = setOf("list", "listbox", "grid", "table", "treegrid", "tablist", "radiogroup", "menu", "menubar", "tree")
private val ITEMS = setOf("listitem", "row", "treeitem")
private val PLAIN_ROLES = setOf("generic", "paragraph", "LabelText", "StaticText", "RootWebArea", "LayoutTable", "LayoutTableRow", "LayoutTableCell", "Unknown", "none")
private val TEXT_VIEW_ROLES = setOf("generic", "paragraph")
private val LANDMARK_ROLES = setOf("banner", "navigation", "main", "complementary", "contentinfo", "region", "form", "search")
private const val ROLE_DESCRIPTION = "AccessibilityNodeInfo.roleDescription"
private val ROLE_DESCRIPTIONS =
  mapOf(
    "alert" to "alert", "application" to "application", "article" to "article", "banner" to "banner",
    "blockquote" to "blockquote", "caption" to "caption", "comment" to "comment", "complementary" to "complementary",
    "contentinfo" to "footer", "definition" to "definition", "deletion" to "deletion", "DisclosureTriangle" to "disclosure triangle", "Date" to "date picker", "InputTime" to "time picker",
    "document" to "document", "feed" to "feed", "figure" to "graphic", "graphics-symbol" to "graphics symbol", "insertion" to "insertion", "log" to "log", "main" to "main",
    "mark" to "highlight", "marquee" to "marquee", "math" to "math", "menu" to "menu", "menubar" to "menu bar",
    "menuitem" to "menu item", "menuitemcheckbox" to "checkbox", "menuitemradio" to "radio button", "meter" to "meter",
    "navigation" to "navigation", "note" to "note", "radiogroup" to "radio group", "region" to "region", "scrollbar" to "scroll bar", "search" to "search",
    "searchbox" to "search text field", "separator" to "splitter", "spinbutton" to "spin button", "status" to "status", "tab" to "tab", "tablist" to "tab list",
    "tabpanel" to "tab panel", "term" to "term", "timer" to "timer", "toolbar" to "toolbar", "tooltip" to "tooltip", "tree" to "tree",
    "treeitem" to "tree item", "doc-abstract" to "abstract",
    "doc-acknowledgments" to "acknowledgments", "doc-afterword" to "afterword", "doc-appendix" to "appendix",
    "doc-backlink" to "back link", "doc-biblioentry" to "bibliography entry", "doc-bibliography" to "bibliography",
    "doc-biblioref" to "bibliography reference", "doc-chapter" to "chapter", "doc-colophon" to "colophon",
    "doc-conclusion" to "conclusion", "doc-cover" to "cover", "doc-credit" to "credit", "doc-credits" to "credits",
    "doc-dedication" to "dedication", "doc-endnote" to "endnote", "doc-endnotes" to "endnotes", "doc-epigraph" to "epigraph",
    "doc-epilogue" to "epilogue", "doc-errata" to "errata", "doc-example" to "example", "doc-footnote" to "footnote",
    "doc-foreword" to "foreword", "doc-glossary" to "glossary", "doc-glossref" to "glossary reference", "doc-index" to "index",
    "doc-introduction" to "introduction", "doc-noteref" to "note reference", "doc-notice" to "notice",
    "doc-pagebreak" to "page break", "doc-pagefooter" to "page footer", "doc-pageheader" to "page header",
    "doc-pagelist" to "page list", "doc-part" to "part", "doc-preface" to "preface", "doc-prologue" to "prologue",
    "doc-pullquote" to "pullquote", "doc-qna" to "Q&A", "doc-subtitle" to "subtitle", "doc-tip" to "tip",
    "doc-toc" to "table of contents",
  )
private val UNCOLLAPSED_ROLES = setOf("tabpanel", "tablist", "listbox")
private val TABLES = setOf("table", "grid", "treegrid")
private val CELLS = setOf("cell", "gridcell", "columnheader", "rowheader")
private val SET_ROLES = setOf("DescriptionList", "list", "listbox", "tree", "menu", "menubar", "MenuListPopup", "tablist")
private val SET_ITEMS = setOf("listitem", "option", "term", "treeitem", "menuitem", "menuitemcheckbox", "menuitemradio", "tab")
private val SELECTABLE = setOf("option", "menuitem", "menuitemradio")
private val STATIC_LISTS = setOf("list", "DescriptionList")
private val SINGLE_COLUMN = setOf("list", "listbox", "menu", "menubar", "MenuListPopup", "tablist")
private val TABLE_PARTS = setOf("table", "cell", "gridcell", "row", "LayoutTable", "LayoutTableCell", "LayoutTableRow")
private val ROLE_CLASSES = mapOf(
  "list" to "android.widget.ListView",
  "listbox" to "android.widget.ListView",
  "DescriptionList" to "android.widget.ListView",
  "grid" to "android.widget.GridView",
  "table" to "android.widget.GridView",
  "treegrid" to "android.widget.GridView",
  "tablist" to "android.view.ViewGroup",
  "radiogroup" to "android.widget.RadioGroup",
  "navigation" to "com.google.android.material.navigation.NavigationView",
  "search" to "android.widget.SearchView",
  "dialog" to "android.app.AlertDialog",
  "alertdialog" to "android.app.AlertDialog",
  "SvgRoot" to "android.widget.Image",
)

private class Item {
  var role = 0
  var toggled = 0
  var expanded = 0
  var selected = 0
  var actions = 0
  var flags = 0
  var bounds: RectF? = null
  var children = IntArray(0)
  var label = ""
  var description = ""
  var value = ""
  var placeholder = ""
  var url = ""
  var numeric = Double.NaN
  var min = Double.NaN
  var max = Double.NaN
  var posinset = 0
  var setsize = 0
  var live = 0
  var translateX = 0f
  var translateY = 0f
  var kind = 0
  var offset = 0
  var relevant = 0
  var source = 0
  var roleDescription = ""
  var level = 0
  var hasPopup = 0
  var rowSpan = 1
  var columnSpan = 1
  var customActions: List<Pair<Int, String>> = emptyList()

  fun changes(previous: Item): Int {
    val before = previous.children.toSet()
    val after = children.toSet()
    var kinds = 0
    if (!before.containsAll(after)) kinds = kinds or RELEVANT_ADDITIONS
    if (!after.containsAll(before)) kinds = kinds or RELEVANT_REMOVALS
    if (kinds == 0 || label != previous.label || value != previous.value || description != previous.description) {
      kinds = kinds or RELEVANT_TEXT
    }
    return kinds
  }

  fun sameContent(other: Item): Boolean =
    role == other.role && toggled == other.toggled && expanded == other.expanded && selected == other.selected &&
      flags == other.flags && kind == other.kind && source == other.source && label == other.label && value == other.value &&
      description == other.description && numeric == other.numeric && children.contentEquals(other.children) &&
      roleDescription == other.roleDescription && level == other.level && hasPopup == other.hasPopup &&
      rowSpan == other.rowSpan && columnSpan == other.columnSpan &&
      customActions == other.customActions && actions and SHOW_CONTEXT_MENU == other.actions and SHOW_CONTEXT_MENU

  fun samePlace(other: Item): Boolean = bounds == other.bounds && translateX == other.translateX && translateY == other.translateY
}

private class Cell(val row: Int, val rowSpan: Int, val column: Int, val columnSpan: Int)

private class Grid(val rows: Int, val columns: Int, val cells: Map<Int, Cell>)

private class Layout {
  val children = HashMap<Int, IntArray>()
  val parents = HashMap<Int, Int>()
  val leaves = ArrayList<Int>()
  val stops = HashSet<Int>()
  val owners = HashMap<Int, Int>()
  val quiet = HashSet<Int>()
}

internal class Accessibility(
  private val root: NativiumView,
  private val read: () -> Array<ByteArray>,
  private val setReader: (Boolean) -> Unit,
  private val act: (Int, String, String) -> Boolean,
  private val roleName: (Int) -> String,
  private val find: (Int, String, Boolean) -> Int,
  private val findKeys: () -> String,
) {
  private val elementKeys by lazy(findKeys)
  private val manager = root.context.getSystemService(AccessibilityManager::class.java)
  private val items = HashMap<Int, Item>()
  private val parents = HashMap<Int, Int>()
  private val layouts = HashMap<Int, Layout>()
  private val grids = HashMap<Int, Grid>()
  private val providers = HashMap<Int, Provider>()
  private val fieldProviders = WeakHashMap<View, Provider>()
  private val collections by lazy { roleCodes(COLLECTIONS) }
  private val listItems by lazy { roleCodes(ITEMS) }
  private val lists by lazy { roleCodes(LISTS) }
  private var rootId = 0
  private var focus = 0
  private var accessibilityFocus = HOST
  private var hovered = HOST
  private var refreshes = 0
  private var refreshNanos = 0L
  var isForced = false
  var isActive = false
  private var paneTitle: String? = null
    private set

  private val stateListener =
    AccessibilityManager.AccessibilityStateChangeListener { if (wanted()) activate() else deactivate() }

  fun attach() = manager.addAccessibilityStateChangeListener(stateListener)

  fun detach() = manager.removeAccessibilityStateChangeListener(stateListener)

  private fun wanted() = isForced || manager.isEnabled

  private fun roleCodes(names: Set<String>): Set<Int> = (0 until 256).filter { roleName(it) in names }.toSet()

  fun provider(surface: Int, view: View): Provider? {
    if (!wanted() || isFindingChild()) return null
    activate()
    return providers[surface]?.takeIf { it.view === view } ?: Provider(surface, view).also {
      providers[surface] = it
      root.post { if (isActive && surfaceOf(focus) == surface) followField() }
    }
  }

  private fun isFindingChild(): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
      Thread.currentThread().stackTrace.take(8).any { it.methodName == "findViewByAccessibilityIdTraversal" }

  private fun activate() {
    if (isActive) return
    isActive = true
    setReader(true)
    for (update in read()) apply(update)
  }

  private fun deactivate() {
    isActive = false
    setReader(false)
    items.clear()
    parents.clear()
    layouts.clear()
    grids.clear()
    providers.clear()
    accessibilityFocus = HOST
  }

  fun reset() {
    if (!isActive) return
    deactivate()
  }

  val stats: Map<String, Number>
    get() = mapOf(
      "readerActive" to (if (isActive) 1 else 0),
      "readerRefreshes" to refreshes,
      "readerMilliseconds" to refreshNanos / 1e6,
    )

  fun scrolled(id: Int) {
    if (!isActive) return
    val target = if (id != rootId && isPresented(id)) id else HOST
    providerFor(id)?.send(target, AccessibilityEvent.TYPE_VIEW_SCROLLED)
  }

  private fun catchUp() = refresh()

  @Suppress("DEPRECATION")
  fun refresh() {
    if (!isActive) return
    val updates = read()
    if (updates.isEmpty()) return
    val start = System.nanoTime()
    val isFirst = items.isEmpty()
    val previousFocus = focus
    val previousSurfaces = surfaces()
    var structure = false
    val live = ArrayList<Pair<Int, Int>>()
    val moved = ArrayList<Int>()
    for (update in updates) {
      val (changed, announced, shifted) = apply(update)
      structure = structure || changed
      live += announced
      moved += shifted
    }
    refreshes += 1
    refreshNanos += System.nanoTime() - start
    if (!structure && focus == previousFocus) {
      if (moved.any(::isPresented)) for (provider in providers.values) provider.changed()
      return
    }
    layouts.clear()
    grids.clear()
    val surfaces = surfaces()
    for (surface in surfaces - previousSurfaces) {
      val provider = providers[surface] ?: continue
      provider.send(HOST, AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED)
    }
    for (provider in providers.values) provider.changed()
    if (isFirst) followField() else if (focus != previousFocus) followFocus()
    for ((text, _) in announcements(live)) root.announceForAccessibility(text)
  }

  private fun followField() {
    if (accessibilityFocus == HOST && (items[focus]?.flags ?: 0) and EDITABLE != 0) followFocus()
  }

  private fun followFocus() {
    if (focus == rootId) return
    val focused = target(focus)
    providerFor(focus)?.let { provider ->
      provider.send(focused, AccessibilityEvent.TYPE_VIEW_FOCUSED)
      if (focused != HOST && field(focused) == null) {
        provider.performAction(focused, AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
      }
    }
  }

  private fun surfaces(): Set<Int> = items.filterValues { it.flags and SURFACE != 0 }.keys

  private fun apply(bytes: ByteArray): Triple<Boolean, List<Pair<Int, Int>>, List<Int>> {
    if (bytes.size < 24) return Triple(false, emptyList(), emptyList())
    val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    buffer.int
    val isFull = buffer.int != 0
    rootId = buffer.int
    focus = buffer.int
    val count = buffer.int
    val removed = IntArray(buffer.int) { buffer.int }
    if (isFull) {
      items.clear()
      parents.clear()
    }
    var structure = isFull || removed.isNotEmpty()
    val live = ArrayList<Pair<Int, Int>>()
    val moved = ArrayList<Int>()
    for (id in removed) items.remove(id)
    repeat(count) {
      val (id, item) = item(buffer)
      val previous = items[id]
      if (previous == null || !previous.sameContent(item)) {
        structure = true
        if (previous != null) live.add(id to item.changes(previous))
      } else if (!previous.samePlace(item)) {
        moved.add(id)
      }
      items[id] = item
      for (child in item.children) parents[child] = id
    }
    paneTitle = items[rootId]?.label?.ifEmpty { null }
    return Triple(structure, live, moved)
  }

  private fun isPresented(id: Int): Boolean {
    val item = items[id] ?: return false
    return item.kind != 0 || collapsedText(item) != null || isGroup(item)
  }

  private fun isLeaf(item: Item): Boolean =
    item.kind != 0 && !isOpen(item) || collapsedText(item) != null || item.flags and EDITABLE != 0 && item.children.isEmpty()

  private fun isBlank(item: Item): Boolean =
    item.actions and FOCUS == 0 && item.flags and EDITABLE == 0 &&
      (item.kind == 0 || item.kind == TEXT || item.kind == HEADING || roleName(item.role) == "graphics-symbol") &&
      (collapsedText(item) ?: item.label).isBlank()

  private fun isOpen(item: Item): Boolean =
    item.kind == HEADING && hasExposedChild(item) || item.kind == OPTION && item.actions and FOCUS == 0 && doesKeepChildren(item)

  private fun doesKeepChildren(item: Item): Boolean {
    if (item.children.isEmpty()) return false
    val texts = item.children.all { items[it]?.kind == TEXT }
    val role = roleName(item.role)
    if (texts && item.children.size <= 2 && role != "treeitem") return false
    val focusable = item.actions and FOCUS != 0
    if (focusable && item.source == NAME_FROM_ATTRIBUTE && role != "menuitem") return true
    if (focusable && item.label.isNotEmpty()) return hasExposedChild(item)
    return !texts
  }

  private fun hasExposedChild(item: Item): Boolean =
    item.children.any { id ->
      items[id]?.let { it.actions and FOCUS != 0 || roleName(it.role) in TABLE_PARTS || hasExposedChild(it) } == true
    }

  private fun text(buffer: ByteBuffer): String {
    val length = buffer.int
    val out = String(buffer.array(), buffer.position(), length, Charsets.UTF_8)
    buffer.position(buffer.position() + length)
    return out
  }

  private fun item(buffer: ByteBuffer): Pair<Int, Item> {
    val id = buffer.int
    val item = Item()
    item.role = buffer.get().toInt() and 0xff
    item.toggled = buffer.get().toInt()
    item.expanded = buffer.get().toInt()
    item.selected = buffer.get().toInt()
    item.actions = buffer.int
    item.flags = buffer.int
    val x = buffer.float
    val y = buffer.float
    val width = buffer.float
    val height = buffer.float
    if (!x.isNaN()) item.bounds = RectF(x, y, x + width, y + height)
    item.children = IntArray(buffer.int) { buffer.int }
    while (true) {
      when (buffer.get().toInt()) {
        0 -> break
        1 -> item.label = text(buffer)
        2 -> item.description = text(buffer)
        3 -> item.value = text(buffer)
        4 -> item.placeholder = text(buffer)
        5 -> item.url = text(buffer)
        6 -> item.numeric = buffer.double
        7 -> item.min = buffer.double
        8 -> item.max = buffer.double
        9 -> buffer.double
        10 -> item.level = buffer.int
        11 -> item.posinset = buffer.int
        12 -> item.setsize = buffer.int
        13 -> item.live = buffer.get().toInt()
        15 -> item.hasPopup = buffer.get().toInt()
        14, 16, 17 -> buffer.get()
        18 -> buffer.position(buffer.position() + 4 * buffer.int)
        19 -> {
          repeat(4) { buffer.float }
          item.translateX = buffer.float
          item.translateY = buffer.float
        }
        20 -> repeat(4) { buffer.float }
        21 -> item.kind = buffer.get().toInt()
        22 -> item.relevant = buffer.get().toInt()
        23 -> item.offset = buffer.get().toInt()
        24 -> item.customActions = List(buffer.int) { buffer.int to text(buffer) }
        25 -> item.source = buffer.get().toInt()
        26 -> item.roleDescription = text(buffer)
        27 -> buffer.int
        28 -> {
          item.rowSpan = buffer.int
          item.columnSpan = buffer.int
        }
        else -> break
      }
    }
    if (item.kind == TEXT && item.label.isEmpty()) {
      item.label = item.value
      item.value = ""
    }
    return id to item
  }

  private fun announcements(changes: List<Pair<Int, Int>>): List<Pair<String, Boolean>> {
    val out = ArrayList<Pair<String, Boolean>>()
    val regions = HashSet<Int>()
    for ((id, kinds) in changes) {
      var current: Int? = id
      while (current != null) {
        val item = items[current] ?: break
        if (item.live != 0) {
          val relevant = if (item.relevant == 0) RELEVANT_ADDITIONS or RELEVANT_TEXT else item.relevant
          if (relevant and (kinds or RELEVANT_ALL) != 0 && regions.add(current)) out.add(spoken(current) to (item.live == 2))
          break
        }
        current = parents[current]
      }
    }
    return out.filter { it.first.isNotEmpty() }
  }

  private fun spoken(id: Int): String {
    val item = items[id] ?: return ""
    if (item.kind != 0) return item.label
    return item.children.map(::spoken).filter { it.isNotEmpty() }.joinToString(" ")
  }

  private fun surfaceOf(id: Int): Int {
    var current: Int? = id
    while (current != null) {
      val item = items[current] ?: break
      if (item.flags and SURFACE != 0) return current
      current = parents[current]
    }
    return NodeView.NONE
  }

  private fun providerFor(id: Int): Provider? = providers[surfaceOf(id)]

  private fun target(id: Int): Int {
    var current: Int? = id
    while (current != null) {
      val item = items[current] ?: break
      if (item.kind != 0 || item.flags and EDITABLE != 0) return current
      current = parents[current]
    }
    return HOST
  }

  private fun isGroup(item: Item): Boolean =
    item.role in collections || item.role in listItems || item.actions and SCROLLS != 0 || isOpen(item) ||
      item.kind == 0 && (item.label.isNotEmpty() || roleName(item.role).let { it in ROLE_CLASSES || it in LANDMARK_ROLES || it in ROLE_DESCRIPTIONS })

  private fun roleOf(item: Item): String =
    when (item.offset) {
      1 -> "subscript"
      2 -> "superscript"
      else -> roleName(item.role).let { if (it == "StaticText" && item.kind == 0 && item.children.isNotEmpty()) "LabelText" else it }
    }

  private fun headingLink(id: Int, item: Item): Boolean =
    roleName(item.role) == "heading" &&
      (parents[id]?.let { items[it] }?.let { roleName(it.role) == "link" } == true ||
        item.children.singleOrNull()?.let { items[it] }?.let { roleName(it.role) == "link" } == true)

  private fun headingRole(id: Int, item: Item): String =
    (if (item.level in 1..6) "heading ${item.level}" else "heading") + if (headingLink(id, item)) " link" else ""

  private fun roleDescription(id: Int, item: Item): String {
    if (item.roleDescription.isNotEmpty()) return item.roleDescription
    val role = roleName(item.role)
    if (role == "heading") return headingRole(id, item)
    if (role == "link") {
      val parent = parents[id]
      val heading = parent?.let { items[it] }
      return if (parent != null && heading != null && headingLink(parent, heading)) headingRole(parent, heading) else "link"
    }
    if (role == "button" || role == "combobox") {
      when (item.hasPopup) {
        1 -> return "menu pop up button"
        5 -> return "dialog pop up button"
        2, 3, 4 -> if (role == "button") return "pop up button"
      }
    }
    return ROLE_DESCRIPTIONS[role] ?: ""
  }

  private fun grid(table: Int): Grid {
    grids[table]?.let { return it }
    val rows = ArrayList<Int>()
    fun findRows(id: Int) {
      val item = items[id] ?: return
      val role = roleName(item.role)
      if (role == "row") rows.add(id)
      if (role == "row" || role in TABLES || role in CELLS) return
      for (child in item.children) findRows(child)
    }
    for (child in items[table]?.children ?: IntArray(0)) findRows(child)
    val cells = HashMap<Int, Cell>()
    val taken = HashSet<Long>()
    var rowCount = 0
    var columnCount = 0
    for ((row, id) in rows.withIndex()) {
      var column = 0
      for (child in items[id]?.children ?: IntArray(0)) {
        val cell = items[child]?.takeIf { roleName(it.role) in CELLS } ?: continue
        while ((row.toLong() shl 32 or column.toLong()) in taken) column += 1
        val placed = Cell(row, maxOf(cell.rowSpan, 1), column, maxOf(cell.columnSpan, 1))
        for (r in row until row + placed.rowSpan) for (c in column until column + placed.columnSpan) taken.add(r.toLong() shl 32 or c.toLong())
        cells[child] = placed
        rowCount = maxOf(rowCount, row + placed.rowSpan)
        columnCount = maxOf(columnCount, column + placed.columnSpan)
        column += placed.columnSpan
      }
      rowCount = maxOf(rowCount, row + 1)
    }
    return Grid(rowCount, columnCount, cells).also { grids[table] = it }
  }

  private fun enclosing(id: Int, roles: Set<String>): Int? {
    var current = parents[id]
    while (current != null) {
      val item = items[current] ?: return null
      if (roleName(item.role) in roles) return current
      current = parents[current]
    }
    return null
  }

  private fun setMembers(container: Int): List<Int> {
    val out = ArrayList<Int>()
    fun visit(id: Int) {
      val item = items[id] ?: return
      val role = roleName(item.role)
      if (role in SET_ITEMS) out.add(id)
      if (role in SET_ITEMS || role in SET_ROLES || role in TABLES || role == "group") return
      for (child in item.children) visit(child)
    }
    for (child in items[container]?.children ?: IntArray(0)) visit(child)
    return out
  }

  @Suppress("DEPRECATION")
  private fun collectionInfo(id: Int, item: Item): AccessibilityNodeInfo.CollectionInfo? {
    val role = roleName(item.role)
    if (role in TABLES) {
      val grid = grid(id)
      return AccessibilityNodeInfo.CollectionInfo.obtain(grid.rows, grid.columns, false, selectionMode(item))
    }
    if (role !in SET_ROLES) return null
    val members = setMembers(id)
    val size = members.firstNotNullOfOrNull { member -> items[member]?.setsize?.takeIf { it > 0 } } ?: members.size
    val hierarchical = role == "tree" || role in STATIC_LISTS && (hasList(item) || enclosing(id, STATIC_LISTS) != null)
    return AccessibilityNodeInfo.CollectionInfo.obtain(size, if (role in SINGLE_COLUMN) 1 else 0, hierarchical, selectionMode(item))
  }

  private fun hasList(item: Item): Boolean =
    item.children.any { child -> items[child]?.let { roleName(it.role) in STATIC_LISTS || hasList(it) } == true }

  private fun selectionMode(item: Item): Int =
    when {
      item.flags and MULTISELECTABLE != 0 -> AccessibilityNodeInfo.CollectionInfo.SELECTION_MODE_MULTIPLE
      item.children.any { child -> items[child]?.let { roleName(it.role) in SELECTABLE } == true } ->
        AccessibilityNodeInfo.CollectionInfo.SELECTION_MODE_SINGLE
      else -> AccessibilityNodeInfo.CollectionInfo.SELECTION_MODE_NONE
    }

  @Suppress("DEPRECATION")
  private fun collectionItemInfo(id: Int, item: Item): AccessibilityNodeInfo.CollectionItemInfo? {
    val role = roleName(item.role)
    if (role in CELLS) {
      val cell = enclosing(id, TABLES)?.let { grid(it).cells[id] } ?: return null
      return AccessibilityNodeInfo.CollectionItemInfo.obtain(cell.row, cell.rowSpan, cell.column, cell.columnSpan, false, false)
    }
    if (role !in SET_ITEMS) return null
    val position =
      item.posinset.takeIf { it > 0 }
        ?: enclosing(id, SET_ROLES + SET_ITEMS + "group")?.let { setMembers(it).indexOf(id) + 1 }?.takeIf { it > 0 } ?: 1
    val span = if (role == "listitem" || role == "option") 1 else 0
    return AccessibilityNodeInfo.CollectionItemInfo.obtain(position - 1, span, 0, span, false, false)
  }

  private fun isDescribed(item: Item): Boolean =
    item.source == NAME_FROM_ATTRIBUTE && (item.kind == IMAGE || roleName(item.role) in NAMED_FROM_CONTENT_ROLES)

  private fun isOpenLeaf(item: Item): Boolean =
    item.kind == LINK || item.kind in OPEN_LEAVES && !isOpen(item) && doesKeepChildren(item)

  private fun childText(item: Item): String? =
    item.children.takeIf { it.isNotEmpty() }?.map { child -> items[child]?.takeIf { it.kind == TEXT } ?: return null }?.joinToString("") { it.label }

  private fun urlBase(url: String): String {
    val trimmed = url.trimEnd('/')
    val segment = trimmed.substring(trimmed.lastIndexOf('/') + 1)
    val dot = segment.lastIndexOf('.')
    return if (dot < 0) segment else segment.substring(0, dot)
  }

  private fun isValueShown(item: Item): Boolean =
    item.kind == POPUP_BUTTON ||
      item.value.isNotEmpty() && item.kind !in setOf(TEXT, TEXT_FIELD, SEARCH_FIELD, ADJUSTABLE, PROGRESS) && roleName(item.role) != "ColorWell"

  private fun fileName(item: Item): String =
    if (item.kind == BUTTON && item.label.isNotEmpty()) "${item.label}: ${item.value}" else item.label

  private fun fieldHint(item: Item): String =
    listOf(
      item.label,
      item.placeholder.takeIf { item.source != NAME_FROM_PLACEHOLDER } ?: "",
      item.description.takeIf { item.flags and TITLE_DESCRIPTION == 0 } ?: "",
    ).filter { it.isNotEmpty() }.joinToString(" ")

  private fun isCheckable(item: Item): Boolean =
    item.kind == CHECKBOX || item.kind == RADIO || item.kind == SWITCH || item.toggled != 0

  private fun doesJoinText(role: String, item: Item) = role == "LabelText" || role == "paragraph" && item.children.size > 1

  private fun collapsedText(item: Item): String? {
    if (item.kind != 0) return null
    val role = roleOf(item)
    if (role == "ListMarker") return item.label.ifEmpty { null }
    if (item.children.isEmpty()) return null
    if (role in UNCOLLAPSED_ROLES || item.label.isEmpty() && role in PLAIN_ROLES && !doesJoinText(role, item)) return null
    val texts = item.children.map { child -> items[child]?.takeIf { it.kind == TEXT } ?: return null }
    return item.label.ifEmpty { texts.joinToString("") { it.label } }
  }

  private fun layout(surface: Int): Layout {
    catchUp()
    layouts[surface]?.let { return it }
    val start = if (surface == NodeView.NONE) rootId else surface
    val out = Layout()
    fun walk(id: Int, into: MutableList<Int>, parent: Int, inherited: Int, hushed: Boolean, linked: Boolean) {
      val item = items[id] ?: return
      if (item.flags and SURFACE != 0 && id != start) return
      val owner = if (item.actions and SHOW_CONTEXT_MENU != 0 || item.customActions.isNotEmpty()) id else inherited
      val quiet = hushed && (linked || item.actions and FOCUS == 0)
      if (isLeaf(item)) {
        if (item.kind == TEXT && item.label.isEmpty()) return
        into.add(id)
        out.parents[id] = parent
        if (quiet || isBlank(item)) out.quiet.add(id) else out.leaves.add(id)
        if (owner != HOST) out.owners[id] = owner
        if (item.kind == EMBEDDED) for (child in item.children) walk(child, into, parent, owner, hushed, linked)
        if (isOpenLeaf(item)) {
          val inner = ArrayList<Int>()
          for (child in item.children) walk(child, inner, id, owner, true, linked || item.kind == LINK)
          if (inner.isNotEmpty()) out.children[id] = inner.toIntArray()
        }
        return
      }
      if (id != start && item.flags and EDITABLE != 0) {
        val inner = ArrayList<Int>()
        for (child in item.children) walk(child, inner, id, owner, true, linked)
        into.add(id)
        out.parents[id] = parent
        if (inner.isNotEmpty()) out.children[id] = inner.toIntArray()
        if (quiet) out.quiet.add(id) else out.stops.add(id)
        return
      }
      if (id != start && (isGroup(item) || item.kind == 0 && item.actions and FOCUS != 0 && item.children.isNotEmpty())) {
        val inner = ArrayList<Int>()
        for (child in item.children) walk(child, inner, id, owner, hushed, linked)
        if (inner.isEmpty() && item.label.isEmpty()) return
        into.add(id)
        out.parents[id] = parent
        if (inner.isEmpty()) {
          if (quiet) out.quiet.add(id) else out.leaves.add(id)
          return
        }
        out.children[id] = inner.toIntArray()
        if (quiet) out.quiet.add(id) else if (item.actions and FOCUS != 0) out.stops.add(id)
        return
      }
      if (id != start && item.kind == 0 && item.children.isEmpty() && roleOf(item) in TEXT_VIEW_ROLES) {
        into.add(id)
        out.parents[id] = parent
        if (quiet || item.actions and FOCUS == 0) out.quiet.add(id) else out.leaves.add(id)
        return
      }
      for (child in item.children) walk(child, into, parent, owner, hushed, linked)
    }
    val top = ArrayList<Int>()
    walk(start, top, HOST, HOST, false, false)
    out.children[HOST] = top.toIntArray()
    layouts[surface] = out
    return out
  }

  private fun frame(id: Int): RectF {
    val bounds = items[id]?.bounds ?: return RectF()
    var dx = 0f
    var dy = 0f
    var current: Int? = id
    while (current != null) {
      val item = items[current] ?: break
      dx += item.translateX
      dy += item.translateY
      if (item.flags and SURFACE != 0) break
      current = parents[current]
    }
    return RectF(bounds).apply { offset(dx, dy) }
  }

  private fun field(id: Int): View? {
    val kind = items[id]?.kind ?: return null
    if (kind == EMBEDDED) return root.embedded(id)?.takeIf { it.isAttachedToWindow }
    if (kind != TEXT_FIELD && kind != SEARCH_FIELD && kind != ADJUSTABLE) return null
    return root.nodeView(id)?.field?.takeIf { it.isAttachedToWindow }
  }

  private fun perform(id: Int, action: String, value: String = ""): Boolean = act(id, action, value)

  fun readerJSON(): String {
    isForced = true
    activate()
    val containers = JSONArray()
    val surfaces = listOf(NodeView.NONE) + surfaces().sorted()
    for (surface in surfaces) {
      val view = if (surface == NodeView.NONE) root else root.surfaceContainer(surface) ?: continue
      val provider = provider(surface, view) ?: continue
      val elements = JSONArray()
      val layout = layout(surface)
      for (id in layout.leaves) elements.put(provider.describe(id))
      containers.put(
        JSONObject()
          .put("surface", if (surface == NodeView.NONE) 0 else surface)
          .put("elements", elements)
          .put("next", JSONArray(walk(layout, true)))
          .put("previous", JSONArray(walk(layout, false))),
      )
    }
    return JSONObject()
      .put("active", isActive)
      .put("collapsesText", true)
      .put("title", paneTitle ?: "")
      .put("containers", containers)
      .toString()
  }

  private fun preorder(layout: Layout): List<Int> {
    val out = ArrayList<Int>()
    fun visit(id: Int) {
      out.add(id)
      layout.children[id]?.forEach(::visit)
    }
    visit(HOST)
    return out
  }

  private fun stops(layout: Layout): Set<Int> = layout.stops + layout.leaves

  private fun step(layout: Layout, id: Int, forward: Boolean): Int? {
    val all = if (forward) preorder(layout) else preorder(layout).asReversed()
    val stops = stops(layout)
    return all.drop(all.indexOf(id) + 1).firstOrNull { it in stops }
  }

  private fun walk(layout: Layout, forward: Boolean): List<Int> {
    val stops = stops(layout)
    val all = preorder(layout).filter { it in stops }
    return if (forward) all else all.asReversed()
  }

  fun hover(surface: Int, view: View, event: MotionEvent): Boolean {
    if (!isActive || !manager.isTouchExplorationEnabled) return false
    val provider = providers[surface]?.takeIf { it.view === view } ?: return false
    val found =
      when (event.actionMasked) {
        MotionEvent.ACTION_HOVER_ENTER, MotionEvent.ACTION_HOVER_MOVE -> provider.hit(event.x, event.y)
        else -> HOST
      }
    if (found == hovered) return found != HOST
    val previous = hovered
    hovered = found
    if (found != HOST) provider.send(found, AccessibilityEvent.TYPE_VIEW_HOVER_ENTER)
    if (previous != HOST) provider.send(previous, AccessibilityEvent.TYPE_VIEW_HOVER_EXIT)
    return found != HOST
  }

  private inner class FieldDelegate(private val id: Int, private val provider: Provider) : View.AccessibilityDelegate() {
    override fun onInitializeAccessibilityNodeInfo(host: View, info: AccessibilityNodeInfo) {
      super.onInitializeAccessibilityNodeInfo(host, info)
      val parent = layouts[provider.surface]?.parents?.get(id) ?: HOST
      if (parent == HOST) info.setParent(provider.view) else info.setParent(provider.view, parent)
      val item = items[id] ?: return
      info.isLongClickable = false
      info.removeAction(AccessibilityAction.ACTION_LONG_CLICK)
      if ((host as? TextView)?.text.isNullOrEmpty()) info.text = null
      if (item.kind == ADJUSTABLE) {
        info.className = "android.widget.EditText"
        info.text = item.value.ifEmpty { item.label }
        info.hintText = null
      } else {
        fieldHint(item).takeIf { it.isNotEmpty() }?.let { info.hintText = it }
        PICKER_CLASSES[roleName(item.role)]?.let {
          info.className = it
          info.isEditable = false
        }
      }
      if (item.description.isNotEmpty() && item.flags and TITLE_DESCRIPTION != 0) info.tooltipText = item.description
      roleDescription(id, item).takeIf { it.isNotEmpty() }?.let { info.extras.putCharSequence(ROLE_DESCRIPTION, it) }
      info.addAction(AccessibilityAction.ACTION_NEXT_HTML_ELEMENT)
      info.addAction(AccessibilityAction.ACTION_PREVIOUS_HTML_ELEMENT)
    }

    override fun performAccessibilityAction(host: View, action: Int, args: Bundle?): Boolean =
      when (action) {
        AccessibilityNodeInfo.ACTION_SET_TEXT ->
          perform(id, "setValue", args?.getCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE)?.toString().orEmpty())
        AccessibilityNodeInfo.ACTION_NEXT_HTML_ELEMENT -> provider.jump(id, args, true)
        AccessibilityNodeInfo.ACTION_PREVIOUS_HTML_ELEMENT -> provider.jump(id, args, false)
        else -> super.performAccessibilityAction(host, action, args)
      }
  }

  inner class Provider(val surface: Int, val view: View) : AccessibilityNodeProvider() {
    private val density get() = root.density
    private val location = IntArray(2)
    private val fired = HashMap<Long, Long>()
    private val pending = HashMap<Long, Runnable>()

    fun send(id: Int, type: Int) {
      if (type != AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED && type != AccessibilityEvent.TYPE_VIEW_SCROLLED) {
        dispatch(id, type)
        return
      }
      val key = id.toLong() shl 32 or type.toLong()
      val now = SystemClock.elapsedRealtime()
      val last = fired[key]
      pending.remove(key)?.let(view::removeCallbacks)
      if (last == null || now - last >= THROTTLE_MILLIS) {
        if (dispatch(id, type)) fired[key] = now
        return
      }
      val task = Runnable {
        pending.remove(key)
        if (dispatch(id, type)) fired[key] = SystemClock.elapsedRealtime()
      }
      pending[key] = task
      view.postDelayed(task, last + THROTTLE_MILLIS - now)
    }

    @Suppress("DEPRECATION")
    private fun dispatch(id: Int, type: Int): Boolean {
      val parent = view.parent ?: return false
      if (!manager.isEnabled) return false
      val event = AccessibilityEvent.obtain(type)
      event.packageName = view.context.packageName
      event.setSource(view, id)
      event.className = if (id == HOST) view.accessibilityClassName else items[id]?.let(::className) ?: return false
      if (type == AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED) {
        event.contentChangeTypes = AccessibilityEvent.CONTENT_CHANGE_TYPE_SUBTREE
      }
      parent.requestSendAccessibilityEvent(view, event)
      return true
    }

    fun changed() = send(HOST, AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED)

    private fun hostRect(id: Int): Rect {
      val rect = frame(id)
      return Rect(
        (rect.left * density).toInt(),
        (rect.top * density).toInt(),
        (rect.right * density).toInt(),
        (rect.bottom * density).toInt(),
      )
    }

    fun hit(x: Float, y: Float): Int {
      val leaves = layout(surface).leaves
      for (index in leaves.indices.reversed()) {
        val id = leaves[index]
        if (field(id) != null) continue
        if (hostRect(id).contains(x.toInt(), y.toInt())) return id
      }
      return HOST
    }

    @Suppress("DEPRECATION")
    override fun createAccessibilityNodeInfo(virtualViewId: Int): AccessibilityNodeInfo? {
      val layout = layout(surface)
      if (virtualViewId == HOST) {
        val info = AccessibilityNodeInfo.obtain(view)
        info.packageName = view.context.packageName
        info.className = view.accessibilityClassName
        (view.parentForAccessibility as? View)?.let(info::setParent)
        view.getLocationOnScreen(location)
        info.setBoundsInParent(Rect(view.left, view.top, view.right, view.bottom))
        info.setBoundsInScreen(Rect(location[0], location[1], location[0] + view.width, location[1] + view.height))
        info.isVisibleToUser = view.isShown
        info.isEnabled = view.isEnabled
        if (view === root) info.paneTitle = paneTitle
        if (view === root) root.bar(0)?.let(info::addChild)
        for (child in layout.children[HOST] ?: IntArray(0)) addChild(info, child)
        if (view === root) root.bar(1)?.let(info::addChild)
        val start = if (surface == NodeView.NONE) rootId else surface
        items[start]?.let { scrollActions(info, it) }
        if (surface != NodeView.NONE && isModal()) info.addAction(AccessibilityAction.ACTION_DISMISS)
        info.extras.putString(ELEMENT_KEYS, elementKeys)
        info.addAction(AccessibilityAction.ACTION_NEXT_HTML_ELEMENT)
        info.addAction(AccessibilityAction.ACTION_PREVIOUS_HTML_ELEMENT)
        return info
      }
      val item = items[virtualViewId] ?: return null
      val info = AccessibilityNodeInfo.obtain(view, virtualViewId)
      info.packageName = view.context.packageName
      val parent = layout.parents[virtualViewId] ?: HOST
      if (parent == HOST) info.setParent(view) else info.setParent(view, parent)
      layout.children[virtualViewId]?.let { children -> for (child in children) addChild(info, child) }
      val rect = hostRect(virtualViewId)
      if (rect.isEmpty || !Rect.intersects(rect, Rect(0, 0, view.width, view.height))) info.extras.putBoolean(OFFSCREEN, true)
      rect.set(
        rect.left.coerceIn(0, view.width),
        rect.top.coerceIn(0, view.height),
        rect.right.coerceIn(0, view.width),
        rect.bottom.coerceIn(0, view.height),
      )
      info.setBoundsInParent(rect)
      view.getLocationOnScreen(location)
      info.setBoundsInScreen(Rect(rect).apply { offset(location[0], location[1]) })
      info.isVisibleToUser = true
      describe(info, item, virtualViewId, parent)
      info.addAction(AccessibilityAction.ACTION_NEXT_HTML_ELEMENT)
      info.addAction(AccessibilityAction.ACTION_PREVIOUS_HTML_ELEMENT)
      if (!info.text.isNullOrEmpty() && !info.isEditable) {
        info.movementGranularities = GRANULARITIES
        info.addAction(AccessibilityAction(AccessibilityNodeInfo.ACTION_NEXT_AT_MOVEMENT_GRANULARITY, null))
        info.addAction(AccessibilityAction(AccessibilityNodeInfo.ACTION_PREVIOUS_AT_MOVEMENT_GRANULARITY, null))
      }
      if (accessibilityFocus == virtualViewId) {
        info.isAccessibilityFocused = true
        info.addAction(AccessibilityAction.ACTION_CLEAR_ACCESSIBILITY_FOCUS)
      } else {
        info.addAction(AccessibilityAction.ACTION_ACCESSIBILITY_FOCUS)
      }
      return info
    }

    private var granularityNode = HOST
    private var granularityIndex = 0

    @Suppress("DEPRECATION")
    private fun traverse(id: Int, arguments: Bundle?, action: Int): Boolean {
      val forwards = action == AccessibilityNodeInfo.ACTION_NEXT_AT_MOVEMENT_GRANULARITY
      val granularity = arguments?.getInt(AccessibilityNodeInfo.ACTION_ARGUMENT_MOVEMENT_GRANULARITY_INT) ?: return false
      val text = createAccessibilityNodeInfo(id)?.text?.toString().orEmpty()
      if (text.isEmpty()) return false
      if (granularityNode != id) {
        granularityNode = id
        granularityIndex = if (forwards) 0 else text.length
      }
      val cursor = granularityIndex
      val range =
        when (granularity) {
          AccessibilityNodeInfo.MOVEMENT_GRANULARITY_CHARACTER ->
            if (forwards) {
              if (cursor >= text.length) null else cursor to text.offsetByCodePoints(cursor, 1)
            } else {
              if (cursor <= 0) null else text.offsetByCodePoints(cursor, -1) to cursor
            }
          AccessibilityNodeInfo.MOVEMENT_GRANULARITY_WORD -> segment(words(text), cursor, forwards)
          AccessibilityNodeInfo.MOVEMENT_GRANULARITY_LINE -> segment(listOf(0 to text.length), cursor, forwards)
          AccessibilityNodeInfo.MOVEMENT_GRANULARITY_PARAGRAPH -> return jump(id, "PARAGRAPH", forwards)
          else -> null
        } ?: return false
      granularityIndex = if (forwards) range.second else range.first
      if (!manager.isEnabled) return true
      val parent = view.parent ?: return true
      val event = AccessibilityEvent.obtain(AccessibilityEvent.TYPE_VIEW_TEXT_TRAVERSED_AT_MOVEMENT_GRANULARITY)
      event.packageName = view.context.packageName
      event.setSource(view, id)
      event.className = items[id]?.let(::className)
      event.fromIndex = range.first
      event.toIndex = range.second
      event.movementGranularity = granularity
      event.action = action
      event.text.add(text)
      parent.requestSendAccessibilityEvent(view, event)
      return true
    }

    private fun words(text: String): List<Pair<Int, Int>> {
      val iterator = android.icu.text.BreakIterator.getWordInstance()
      iterator.setText(text)
      val out = ArrayList<Pair<Int, Int>>()
      var start = iterator.first()
      var end = iterator.next()
      while (end != android.icu.text.BreakIterator.DONE) {
        if (text.substring(start, end).isNotBlank()) out.add(start to end)
        start = end
        end = iterator.next()
      }
      return out
    }

    private fun segment(segments: List<Pair<Int, Int>>, cursor: Int, forwards: Boolean): Pair<Int, Int>? =
      if (forwards) segments.firstOrNull { it.first >= cursor } else segments.lastOrNull { it.first < cursor }

    private fun presentedAround(id: Int, presented: Map<Int, Int>): Int? {
      var current: Int? = id
      while (current != null) {
        if (presented.containsKey(current)) return current
        current = parents[current]
      }
      val stack = ArrayDeque(listOf(id))
      while (stack.isNotEmpty()) {
        val next = stack.removeFirst()
        if (presented.containsKey(next)) return next
        items[next]?.children?.reversed()?.forEach(stack::addFirst)
      }
      return null
    }

    fun jump(start: Int, arguments: Bundle?, forwards: Boolean): Boolean =
      arguments?.getString(AccessibilityNodeInfo.ACTION_ARGUMENT_HTML_ELEMENT_STRING)?.let { jump(start, it, forwards) } ?: false

    private fun jump(start: Int, key: String, forwards: Boolean): Boolean {
      val layout = layout(surface)
      if (key.isEmpty()) {
        val target = step(layout, if (start in layout.parents) start else HOST, forwards) ?: return false
        return focus(target)
      }
      var from = start
      while (true) {
        val found = find(from, key, forwards)
        if (found == 0 || items[found] == null) return false
        val target = presentedAround(found, layout.parents) ?: return false
        if (target != start && target != accessibilityFocus) return focus(target)
        from = found
      }
    }

    private fun focus(target: Int): Boolean =
      field(target)?.performAccessibilityAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)
        ?: performAction(target, AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null)

    private fun isInsideStop(id: Int): Boolean {
      val layout = layout(surface)
      var parent = layout.parents[id]
      while (parent != null && parent != HOST) {
        if (parent in layout.stops) return true
        parent = layout.parents[parent]
      }
      return false
    }

    private fun isModal(): Boolean {
      val item = items[surface] ?: return false
      return item.flags and MODAL != 0 || item.children.any { (items[it]?.flags ?: 0) and MODAL != 0 }
    }

    private fun labeledField(id: Int): View? {
      val field = field(id) ?: return null
      if (items[id]?.kind == EMBEDDED) {
        (field as? SnFrameView)?.label = items[id]?.label ?: ""
        return field
      }
      if (fieldProviders[field] !== this) {
        field.accessibilityDelegate = FieldDelegate(id, this)
        fieldProviders[field] = this
      }
      return field
    }

    private fun addChild(info: AccessibilityNodeInfo, id: Int) {
      val field = labeledField(id)
      if (field == null) info.addChild(view, id) else info.addChild(field)
    }

    private fun scrollActions(info: AccessibilityNodeInfo, item: Item) {
      if (item.actions and SCROLLS == 0) return
      info.isScrollable = true
      if (item.actions and (SCROLL_DOWN or SCROLL_RIGHT) != 0) info.addAction(AccessibilityAction.ACTION_SCROLL_FORWARD)
      if (item.actions and (SCROLL_UP or SCROLL_LEFT) != 0) info.addAction(AccessibilityAction.ACTION_SCROLL_BACKWARD)
    }

    private fun className(item: Item): String =
      if (item.flags and EDITABLE != 0) "android.widget.EditText" else when (item.kind) {
        TEXT -> "android.widget.TextView"
        HEADING -> if (isOpen(item) || roleName(item.role) != "heading") "android.view.View" else "android.widget.TextView"
        LINK, OPTION -> "android.view.View"
        MENU_ITEM -> "android.view.MenuItem"
        BUTTON ->
          when {
            item.toggled != 0 -> "android.widget.ToggleButton"
            roleName(item.role) == "DisclosureTriangle" -> "android.view.View"
            roleName(item.role) == "ColorWell" -> "android.widget.Spinner"
            else -> "android.widget.Button"
          }
        IMAGE -> if (roleName(item.role) == "doc-cover" || roleName(item.role) == "graphics-symbol") "android.view.View" else "android.widget.Image"
        CHECKBOX -> if (roleName(item.role).startsWith("menuitem")) "android.view.MenuItem" else "android.widget.CheckBox"
        RADIO -> if (roleName(item.role).startsWith("menuitem")) "android.view.MenuItem" else "android.widget.RadioButton"
        SWITCH -> "android.widget.Switch"
        TEXT_FIELD, SEARCH_FIELD -> PICKER_CLASSES[roleName(item.role)] ?: "android.widget.EditText"
        ADJUSTABLE -> if (roleOf(item) == "spinbutton") "android.widget.EditText" else "android.widget.SeekBar"
        PROGRESS -> "android.widget.ProgressBar"
        POPUP_BUTTON -> if (item.flags and ARIA_ROLE != 0) "android.widget.Spinner" else "android.view.View"
        TAB -> "android.view.View"
        else -> {
          val role = roleOf(item)
          when {
            collapsedText(item) != null -> if (role in PLAIN_ROLES && role != "LabelText") "android.widget.TextView" else "android.view.View"
            item.children.isEmpty() && role in TEXT_VIEW_ROLES -> "android.widget.TextView"
            role in ROLE_CLASSES -> ROLE_CLASSES.getValue(role)
            else -> "android.view.View"
          }
        }
      }

    @Suppress("DEPRECATION")
    private fun describe(info: AccessibilityNodeInfo, item: Item, id: Int, parent: Int) {
      info.className = className(item)
      val enabled = item.flags and DISABLED == 0
      info.isEnabled = enabled
      if (roleName(item.role) == "ColorWell") {
        info.text = item.value.uppercase()
      } else if (isValueShown(item)) {
        info.text = item.value
        listOf(fileName(item).takeUnless { isDescribed(item) } ?: "", item.description).filter { it.isNotEmpty() }.joinToString(" ")
          .takeIf { it.isNotEmpty() }?.let { info.hintText = it }
      } else when (item.kind) {
        IMAGE -> {
          if (isDescribed(item)) info.contentDescription = item.label
          (item.label.takeUnless { isDescribed(item) } ?: "").ifEmpty { childText(item) ?: urlBase(item.url) }
            .takeIf { it.isNotEmpty() }?.let { info.text = it }
        }
        LINK ->
          if (isDescribed(item)) {
            info.contentDescription = item.label
            info.text = SpannableString(urlBase(item.url)).apply { setSpan(URLSpan(item.url), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
          } else {
            info.contentDescription =
              SpannableString(item.label.ifEmpty { urlBase(item.url) }).apply { setSpan(URLSpan(item.url), 0, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE) }
          }
        TEXT_FIELD, SEARCH_FIELD -> {
          info.text = item.value
          fieldHint(item).takeIf { it.isNotEmpty() }?.let { info.hintText = it }
          info.isEditable = roleName(item.role) !in PICKER_CLASSES
        }
        0 ->
          if (isDescribed(item)) {
            info.contentDescription = item.label
          } else {
            (collapsedText(item) ?: item.label.takeUnless { roleName(item.role) in LANDMARK_ROLES }?.ifEmpty { null }
              ?: childText(item)?.takeIf { roleName(item.role) in UNCOLLAPSED_ROLES })?.takeIf { it.isNotEmpty() }?.let { info.text = it }
          }
        else ->
          if (isDescribed(item)) {
            info.contentDescription = item.label
          } else if (item.label.isNotEmpty()) {
            info.text = item.label
          }
      }
      if (item.description.isNotEmpty() && item.kind != TEXT_FIELD && item.kind != SEARCH_FIELD && !isValueShown(item)) info.hintText = item.description
      if (item.kind == HEADING) info.isHeading = true
      roleDescription(id, item).takeIf { it.isNotEmpty() }?.let { info.extras.putCharSequence(ROLE_DESCRIPTION, it) }
      if ((isLeaf(item) || id !in layout(surface).children) && id !in layout(surface).quiet && !isInsideStop(id)) info.isScreenReaderFocusable = true
      info.isImportantForAccessibility = true
      if (isCheckable(item)) {
        if (Build.VERSION.SDK_INT >= 36) {
          info.isCheckable = true
          info.setChecked(
            when (item.toggled) {
              2 -> AccessibilityNodeInfo.CHECKED_STATE_TRUE
              3 -> AccessibilityNodeInfo.CHECKED_STATE_PARTIAL
              else -> AccessibilityNodeInfo.CHECKED_STATE_FALSE
            },
          )
        } else {
          info.isCheckable = true
          info.isChecked = item.toggled == 2
        }
      }
      info.isSelected = item.selected == 2
      if (item.actions and FOCUS != 0) info.isFocusable = true
      if (focus == id) info.isFocused = true
      if (item.flags and DEFAULT_ACTION != 0 || item.actions and CLICK != 0 && item.kind != OPTION && (item.kind != 0 || roleOf(item) !in PLAIN_ROLES) || !enabled && item.kind == BUTTON || item.kind == TEXT_FIELD || item.kind == SEARCH_FIELD || item.flags and EDITABLE != 0 || roleName(item.role) in CONTROL_ROLES) info.isClickable = true
      if (enabled && item.actions and CLICK != 0) info.addAction(AccessibilityAction.ACTION_CLICK)
      val owner = items[layout(surface).owners[id] ?: id] ?: item
      if (enabled && owner.flags and DISABLED == 0 && owner.actions and SHOW_CONTEXT_MENU != 0) {
        info.isLongClickable = true
        info.addAction(AccessibilityAction.ACTION_LONG_CLICK)
      }
      if (enabled && owner.flags and DISABLED == 0) {
        for ((code, action) in CUSTOM_ACTIONS.zip(owner.customActions)) info.addAction(AccessibilityAction(code, action.second))
      }
      if (Build.VERSION.SDK_INT >= 36 && item.expanded != 0) {
        info.expandedState = if (item.expanded == 2) AccessibilityNodeInfo.EXPANDED_STATE_FULL else AccessibilityNodeInfo.EXPANDED_STATE_COLLAPSED
      }
      if (enabled && item.actions and EXPAND != 0) info.addAction(AccessibilityAction.ACTION_EXPAND)
      if (enabled && item.actions and COLLAPSE != 0) info.addAction(AccessibilityAction.ACTION_COLLAPSE)
      if (item.kind == PROGRESS && item.numeric.isNaN()) {
        scrollActions(info, item)
      } else if (item.kind == ADJUSTABLE || item.kind == PROGRESS || roleName(item.role) in RANGES && !item.numeric.isNaN()) {
        val min = if (item.min.isNaN()) 0f else item.min.toFloat()
        val max = if (item.max.isNaN()) 100f else item.max.toFloat()
        val current = if (item.numeric.isNaN()) min else item.numeric.toFloat()
        info.rangeInfo = AccessibilityNodeInfo.RangeInfo.obtain(AccessibilityNodeInfo.RangeInfo.RANGE_TYPE_FLOAT, min, max, current)
        if (enabled && item.kind == ADJUSTABLE) {
          info.addAction(AccessibilityAction.ACTION_SET_PROGRESS)
          if (item.actions and INCREMENT != 0) info.addAction(AccessibilityAction.ACTION_SCROLL_FORWARD)
          if (item.actions and DECREMENT != 0) info.addAction(AccessibilityAction.ACTION_SCROLL_BACKWARD)
        }
      } else {
        scrollActions(info, item)
      }
      collectionInfo(id, item)?.let { info.collectionInfo = it }
      collectionItemInfo(id, item)?.let { info.collectionItemInfo = it }
      if (item.live != 0) {
        info.liveRegion = if (item.live == 2) View.ACCESSIBILITY_LIVE_REGION_ASSERTIVE else View.ACCESSIBILITY_LIVE_REGION_POLITE
      }
    }

    override fun performAction(virtualViewId: Int, action: Int, arguments: Bundle?): Boolean {
      if (virtualViewId == HOST) {
        val start = if (surface == NodeView.NONE) rootId else surface
        return when (action) {
          AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> perform(start, "scrollDown", SCROLL_SHARE)
          AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> perform(start, "scrollUp", SCROLL_SHARE)
          AccessibilityNodeInfo.ACTION_DISMISS -> root.surfaceView(surface)?.onEscape?.invoke() ?: false
          AccessibilityNodeInfo.ACTION_NEXT_HTML_ELEMENT -> jump(start, arguments, true)
          AccessibilityNodeInfo.ACTION_PREVIOUS_HTML_ELEMENT -> jump(start, arguments, false)
          else -> view.performAccessibilityAction(action, arguments)
        }
      }
      if (action == AccessibilityNodeInfo.ACTION_NEXT_AT_MOVEMENT_GRANULARITY || action == AccessibilityNodeInfo.ACTION_PREVIOUS_AT_MOVEMENT_GRANULARITY) {
        return traverse(virtualViewId, arguments, action)
      }
      if (action == AccessibilityNodeInfo.ACTION_NEXT_HTML_ELEMENT || action == AccessibilityNodeInfo.ACTION_PREVIOUS_HTML_ELEMENT) {
        return jump(virtualViewId, arguments, action == AccessibilityNodeInfo.ACTION_NEXT_HTML_ELEMENT)
      }
      val item = items[virtualViewId] ?: return false
      val isRange = item.kind == ADJUSTABLE
      return when (action) {
        AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS -> {
          if (accessibilityFocus == virtualViewId) return false
          granularityNode = HOST
          val previous = accessibilityFocus
          accessibilityFocus = virtualViewId
          if (previous != HOST) send(previous, AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUS_CLEARED)
          val rect = hostRect(virtualViewId)
          if (!Rect.intersects(rect, Rect(0, 0, view.width, view.height))) perform(virtualViewId, "scrollIntoView")
          view.invalidate()
          send(virtualViewId, AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUSED)
          true
        }
        AccessibilityNodeInfo.ACTION_CLEAR_ACCESSIBILITY_FOCUS -> {
          if (accessibilityFocus != virtualViewId) return false
          accessibilityFocus = HOST
          view.invalidate()
          send(virtualViewId, AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUS_CLEARED)
          true
        }
        AccessibilityNodeInfo.ACTION_CLICK -> perform(virtualViewId, "click")
        AccessibilityNodeInfo.ACTION_LONG_CLICK -> perform(layout(surface).owners[virtualViewId] ?: virtualViewId, "showContextMenu")
        AccessibilityNodeInfo.ACTION_FOCUS -> perform(virtualViewId, "focus")
        AccessibilityNodeInfo.ACTION_CLEAR_FOCUS -> perform(virtualViewId, "blur")
        AccessibilityNodeInfo.ACTION_EXPAND -> perform(virtualViewId, "expand")
        AccessibilityNodeInfo.ACTION_COLLAPSE -> perform(virtualViewId, "collapse")
        AccessibilityNodeInfo.ACTION_SCROLL_FORWARD ->
          if (isRange) perform(virtualViewId, "increment") else perform(virtualViewId, "scrollDown", SCROLL_SHARE)
        AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD ->
          if (isRange) perform(virtualViewId, "decrement") else perform(virtualViewId, "scrollUp", SCROLL_SHARE)
        android.R.id.accessibilityActionSetProgress -> {
          val value = arguments?.getFloat(AccessibilityNodeInfo.ACTION_ARGUMENT_PROGRESS_VALUE) ?: return false
          perform(virtualViewId, "setValue", if (value % 1f == 0f) value.toInt().toString() else value.toString())
        }
        else -> {
          val owner = layout(surface).owners[virtualViewId] ?: virtualViewId
          val custom = items[owner]?.customActions?.getOrNull(CUSTOM_ACTIONS.indexOf(action)) ?: return false
          perform(owner, "customAction", custom.first.toString())
        }
      }
    }

    @Suppress("DEPRECATION")
    fun describe(id: Int): JSONObject {
      val field = labeledField(id)
      val item = items[id] ?: Item()
      val out = JSONObject().put("id", id).put("kind", KIND_NAMES.getOrElse(item.kind) { "none" })
      val frame = Rect()
      val fieldInfo = field?.createAccessibilityNodeInfo()
      if (field != null && fieldInfo == null) {
        val at = IntArray(2)
        field.getLocationOnScreen(at)
        frame.set(at[0], at[1], at[0] + field.width, at[1] + field.height)
        out.put("label", item.label)
      } else if (fieldInfo != null) {
        fieldInfo.getBoundsInScreen(frame)
        val label =
          if (item.kind == EMBEDDED) {
            AccessibilityNodeInfoCompat.wrap(fieldInfo).containerTitle?.toString() ?: (field as? SnFrameView)?.label
          } else {
            fieldInfo.hintText?.toString()
          }
        out.put("label", label ?: "")
        if (!fieldInfo.isEnabled) out.put("disabled", true)
        if (field is TextField) {
          field.autofillHints?.takeIf { it.isNotEmpty() }?.let { out.put("autofillHints", JSONArray(it.toList())) }
          if (field.importantForAutofill != View.IMPORTANT_FOR_AUTOFILL_AUTO) out.put("importantForAutofill", field.importantForAutofill)
        }
      } else {
        val info = createAccessibilityNodeInfo(id) ?: return out.put("label", "").put("frame", JSONArray())
        info.getBoundsInScreen(frame)
        val label =
          when {
            isValueShown(item) || item.kind == TEXT_FIELD || item.kind == SEARCH_FIELD || roleName(item.role) == "ColorWell" -> item.label
            isDescribed(item) || item.kind == LINK -> info.contentDescription
            else -> info.text
          }?.toString() ?: ""
        out.put("label", label)
        if (isValueShown(item) && item.value.isNotEmpty()) out.put("value", item.value)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) info.stateDescription?.let { out.put("value", it.toString()) }
        info.rangeInfo?.let { range ->
          val current = range.current
          out.put("value", if (current % 1f == 0f) current.toLong().toString() else current.toString())
        }
        if (isCheckable(item)) {
          val checked = if (item.toggled == 3) "mixed" else (item.toggled == 2).toString()
          out.put("checked", checked)
        }
        if (info.isSelected) out.put("selected", true)
        if (item.expanded != 0) out.put("expanded", item.expanded == 2)
        if (!info.isEnabled) out.put("disabled", true)
        if (info.isAccessibilityFocused) out.put("readerFocus", true)
        val actions = JSONArray()
        if (info.isLongClickable) actions.put("long press")
        for (action in info.actionList) {
          if (action.id == AccessibilityNodeInfo.ACTION_EXPAND) actions.put("expand")
          if (action.id == AccessibilityNodeInfo.ACTION_COLLAPSE) actions.put("collapse")
        }
        for (action in info.actionList) if (action.id in CUSTOM_ACTIONS) actions.put(action.label.toString())
        if (actions.length() > 0) out.put("actions", actions)
      }
      var parent = layout(surface).parents[id]
      while (parent != null && parent != HOST) {
        if (items[parent]?.role in lists) {
          out.put("list", parent)
          break
        }
        parent = layout(surface).parents[parent]
      }
      val scale = 1f / density
      out.put(
        "frame",
        JSONArray(listOf(frame.left * scale, frame.top * scale, frame.width() * scale, frame.height() * scale)),
      )
      return out
    }
  }
}
