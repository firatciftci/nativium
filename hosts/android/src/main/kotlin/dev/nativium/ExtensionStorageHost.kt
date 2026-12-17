package dev.nativium

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import dev.nativium.specs.SnExtensionStorageSpec

internal class ExtensionStorageHost : SnExtensionStorageSpec() {
  private val preferences: SharedPreferences
    get() = context.getSharedPreferences(NAME, Context.MODE_PRIVATE)

  override fun get(key: String): JSONValue =
    when (val value = preferences.all[key]) {
      is String -> JSONValue.Text(value)
      is Boolean -> JSONValue.Bool(value)
      is Long -> JSONValue.Number(value.toDouble())
      is Int -> JSONValue.Number(value.toDouble())
      is Float -> JSONValue.Number(value.toString().toDouble())
      else -> JSONValue.Null
    }

  override fun set(key: String, value: JSONValue) {
    val editor = preferences.edit()
    when (value) {
      is JSONValue.Text -> editor.putString(key, value.value)
      is JSONValue.Bool -> editor.putBoolean(key, value.value)
      is JSONValue.Number ->
        if (value.value == Math.rint(value.value) && Math.abs(value.value) <= MAX_SAFE) {
          editor.putLong(key, value.value.toLong())
        } else {
          editor.putFloat(key, value.value.toFloat())
        }
      else -> return
    }
    editor.apply()
  }

  override fun delete(key: String) {
    preferences.edit().remove(key).apply()
  }

  override fun keys(): List<String> = preferences.all.keys.sorted()

  override fun reloadWidgets(kind: String) {
    val manager = AppWidgetManager.getInstance(context) ?: return
    for (info in manager.getInstalledProvidersForPackage(context.packageName, null)) {
      val component = info.provider
      if (kind != "" && kind != component.className && kind != component.className.substringAfterLast('.')) continue
      val ids = manager.getAppWidgetIds(component)
      if (ids.isEmpty()) continue
      context.sendBroadcast(
        Intent(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
          .setComponent(component)
          .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids),
      )
    }
  }

  private companion object {
    const val NAME = "nativium.extensionStorage"
    const val MAX_SAFE = 9_007_199_254_740_991.0
  }
}
