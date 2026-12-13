package dev.nativium

import android.icu.text.Collator
import android.icu.lang.UScript
import android.icu.text.RuleBasedCollator
import android.icu.util.ULocale
import org.json.JSONArray
import org.json.JSONObject

internal object IntlCollation {
  private val collators = ArrayList<RuleBasedCollator>()
  private val opened = HashMap<String, String>()
  private val KANA_FIRST = intArrayOf(UScript.KATAKANA, UScript.HAN)

  fun data(kind: String, tag: String, request: String): String? = when (kind) {
    "collatorLocales" -> JSONArray(Collator.getAvailableULocales().map { it.toLanguageTag() }).toString()
    "collator" -> runCatching { open(tag, request) }.getOrDefault("")
    "collationKey" -> collators.getOrNull(tag.toIntOrNull() ?: -1)?.let { key(it, request) } ?: ""
    else -> null
  }

  private fun key(collator: RuleBasedCollator, text: String): String {
    val bytes = collator.getCollationKey(text).toByteArray()
    val out = StringBuilder(bytes.size)
    for (byte in bytes) {
      val value = byte.toInt() and 0xFF
      if (value != 0) out.append(value.toChar())
    }
    return out.toString()
  }

  private fun types(locale: ULocale): List<String> =
    Collator.getKeywordValuesForLocale("collation", locale, false).map { ULocale.toUnicodeLocaleType("collation", it) ?: it }

  private fun open(tag: String, request: String): String = opened.getOrPut("$tag $request") {
    val options = JSONObject(request)
    val base = ULocale.forLanguageTag(tag)
    val all = types(base)
    val supported = all.toSet() - setOf("standard", "search")
    val fromTag = options.optString("co").takeIf { it in supported }
    val fromOption = options.optString("collation").takeIf { it in supported }
    val collation = fromOption ?: fromTag
    val search = options.optString("usage") == "search"
    val type = if (search) "search" else collation
    val locale = if (type == null) base else base.setKeywordValue("collation", ULocale.toLegacyType("collation", type) ?: type)
    val collator = Collator.getInstance(locale) as RuleBasedCollator
    when (options.optString("sensitivity")) {
      "base" -> collator.strength = Collator.PRIMARY
      "accent" -> collator.strength = Collator.SECONDARY
      "case" -> {
        collator.strength = Collator.PRIMARY
        collator.setCaseLevel(true)
      }
      else -> collator.strength = Collator.TERTIARY
    }
    if (collator.reorderCodes.contentEquals(KANA_FIRST)) collator.setReorderCodes(UScript.LATIN, *KANA_FIRST)
    if (options.has("ignorePunctuation")) collator.setAlternateHandlingShifted(options.getBoolean("ignorePunctuation"))
    if (options.optBoolean("numeric")) collator.setNumericCollation(true)
    when (options.optString("caseFirst")) {
      "upper" -> collator.setUpperCaseFirst(true)
      "lower" -> collator.setLowerCaseFirst(true)
      "false" -> {
        collator.setUpperCaseFirst(false)
        collator.setLowerCaseFirst(false)
      }
    }
    collators.add(collator.freeze() as RuleBasedCollator)
    val default = all.firstOrNull()?.takeIf { it != "standard" && it != "search" }
    JSONObject()
      .put("id", collators.size - 1)
      .put("collation", if (search) "default" else collation ?: default ?: "default")
      .put("tagged", if (fromOption != null && fromTag != null && fromOption != fromTag) "" else collation ?: "")
      .put("caseFirst", if (collator.isUpperCaseFirst) "upper" else if (collator.isLowerCaseFirst) "lower" else "false")
      .put("ignorePunctuation", collator.isAlternateHandlingShifted)
      .toString()
  }
}
