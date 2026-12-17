package dev.nativium.credentials

import android.app.Activity
import android.content.Context
import android.content.res.Configuration
import android.util.TypedValue
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.button.MaterialButton
import com.google.android.material.R as Material
import dev.nativium.IdentitySheet
import org.json.JSONObject

public class MaterialIdentitySheet : IdentitySheet {
  private fun themed(host: Activity): Context {
    val isDark = (host.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    return ContextThemeWrapper(host, if (isDark) Material.style.Theme_Material3_Dark_NoActionBar else Material.style.Theme_Material3_Light_NoActionBar)
  }

  private fun dp(host: Context, value: Int): Int =
    TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), host.resources.displayMetrics).toInt()

  override fun show(activity: Activity, request: String, done: (Int) -> Unit): () -> Unit {
    val host = themed(activity)
    val sheet = JSONObject(request)
    val dialog = BottomSheetDialog(host)
    var isDone = false
    val finish = { value: Int ->
      if (!isDone) {
        isDone = true
        done(value)
        dialog.dismiss()
      }
    }
    val column = LinearLayout(host).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(host, 24), dp(host, 16), dp(host, 24), dp(host, 24))
    }
    column.addView(
      TextView(host).apply {
        text = sheet.optString("title")
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
        isAccessibilityHeading = true
        setPadding(0, 0, 0, dp(host, 12))
      },
    )
    val accounts = sheet.optJSONArray("accounts")
    for (index in 0 until (accounts?.length() ?: 0)) {
      val account = accounts?.optJSONObject(index) ?: continue
      val row = LinearLayout(host).apply {
        orientation = LinearLayout.VERTICAL
        isClickable = true
        isFocusable = true
        minimumHeight = dp(host, 56)
        gravity = Gravity.CENTER_VERTICAL
        setPadding(0, dp(host, 8), 0, dp(host, 8))
        val ripple = TypedValue()
        host.theme.resolveAttribute(android.R.attr.selectableItemBackground, ripple, true)
        setBackgroundResource(ripple.resourceId)
        setOnClickListener { finish(index) }
      }
      row.addView(TextView(host).apply { text = account.optString("name"); setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f) })
      val email = account.optString("email")
      if (email.isNotEmpty()) row.addView(TextView(host).apply { text = email; alpha = 0.7f })
      column.addView(row)
    }
    val message = sheet.optString("message")
    if (message.isNotEmpty()) column.addView(TextView(host).apply { text = message; setPadding(0, 0, 0, dp(host, 12)) })
    val login = sheet.optString("login")
    val primary = login.ifEmpty { sheet.optString("button") }
    if (primary.isNotEmpty()) {
      column.addView(
        MaterialButton(host).apply {
          text = primary
          isAllCaps = false
          setOnClickListener { finish(if (login.isEmpty()) 0 else -2) }
        },
        LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT),
      )
    }
    val disclosure = sheet.optString("disclosure")
    if (disclosure.isNotEmpty()) {
      column.addView(TextView(host).apply { text = disclosure; alpha = 0.7f; setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f); setPadding(0, dp(host, 12), 0, 0) })
    }
    dialog.setContentView(column)
    dialog.setOnCancelListener { finish(-1) }
    dialog.setOnDismissListener {
      if (!isDone) {
        isDone = true
        done(-1)
      }
    }
    dialog.show()
    return { finish(-1) }
  }
}
