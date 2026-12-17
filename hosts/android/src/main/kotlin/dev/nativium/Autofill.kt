package dev.nativium

import android.view.View

internal class Autofill(val hints: Array<String>, val importance: Int) {
  companion object {
    private val HINTS =
      mapOf(
        "name" to "personName",
        "honorific-prefix" to "personNamePrefix",
        "given-name" to "personGivenName",
        "additional-name" to "personMiddleName",
        "family-name" to "personFamilyName",
        "honorific-suffix" to "personNameSuffix",
        "nickname" to null,
        "username" to "username",
        "new-password" to "newPassword",
        "current-password" to "password",
        "one-time-code" to "smsOTPCode",
        "organization-title" to null,
        "organization" to null,
        "street-address" to "streetAddress",
        "address-line1" to "streetAddress",
        "address-line2" to "extendedAddress",
        "address-line3" to "extendedAddress",
        "address-level4" to null,
        "address-level3" to null,
        "address-level2" to "addressLocality",
        "address-level1" to "addressRegion",
        "country" to "addressCountry",
        "country-name" to "addressCountry",
        "postal-code" to "postalCode",
        "cc-name" to null,
        "cc-given-name" to null,
        "cc-additional-name" to null,
        "cc-family-name" to null,
        "cc-number" to "creditCardNumber",
        "cc-exp" to "creditCardExpirationDate",
        "cc-exp-month" to "creditCardExpirationMonth",
        "cc-exp-year" to "creditCardExpirationYear",
        "cc-csc" to "creditCardSecurityCode",
        "cc-type" to null,
        "transaction-currency" to null,
        "transaction-amount" to null,
        "language" to null,
        "bday" to "birthDateFull",
        "bday-day" to "birthDateDay",
        "bday-month" to "birthDateMonth",
        "bday-year" to "birthDateYear",
        "sex" to "gender",
        "url" to null,
        "photo" to null,
        "tel" to "phoneNumber",
        "tel-country-code" to "phoneCountryCode",
        "tel-national" to "phoneNational",
        "tel-area-code" to null,
        "tel-local" to null,
        "tel-local-prefix" to null,
        "tel-local-suffix" to null,
        "tel-extension" to null,
        "email" to "emailAddress",
        "impp" to null,
      )

    private fun tokens(autocomplete: String?): List<String> =
      autocomplete?.lowercase()?.split(' ', '\t', '\n', '\r', '\u000c')?.filter { it.isNotEmpty() }.orEmpty()

    fun isPasskey(autocomplete: String?): Boolean = tokens(autocomplete).lastOrNull() == "webauthn"

    fun field(autocomplete: String?): String? {
      val tokens = tokens(autocomplete)
      if (tokens == listOf("webauthn")) return "username"
      return (if (tokens.size > 1 && tokens.last() == "webauthn") tokens.dropLast(1) else tokens).lastOrNull()
    }

    fun of(autocomplete: String?, type: String): Autofill {
      val field = field(autocomplete)
      if (field == null || field !in HINTS) {
        val importance =
          if (field == "off" && type != "password") View.IMPORTANT_FOR_AUTOFILL_NO else View.IMPORTANT_FOR_AUTOFILL_AUTO
        return Autofill(emptyArray(), importance)
      }
      return Autofill(listOfNotNull(HINTS[field], field).distinct().toTypedArray(), View.IMPORTANT_FOR_AUTOFILL_YES)
    }
  }
}
