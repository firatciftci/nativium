package dev.nativium

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ComponentName
import android.content.ContentResolver
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.provider.ContactsContract
import android.provider.ContactsContract.CommonDataKinds.Email
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.CommonDataKinds.Photo
import android.provider.ContactsContract.CommonDataKinds.StructuredName
import android.provider.ContactsContract.CommonDataKinds.StructuredPostal
import android.provider.ContactsPickerSessionContract
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContract
import androidx.activity.result.contract.ActivityResultContracts
import dev.nativium.specs.ContactAddressRecord
import dev.nativium.specs.ContactRecord
import dev.nativium.specs.ContactsRequest
import dev.nativium.specs.SnContactsSpec
import java.io.ByteArrayOutputStream
import java.util.UUID
import kotlin.coroutines.resume
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext

internal class ContactsHost : SnContactsSpec() {
  private var chosen: CompletableDeferred<List<ContactRecord>?>? = null
  private var closePicker: (() -> Unit)? = null

  override suspend fun select(request: ContactsRequest): List<ContactRecord>? {
    val host = activity as? ComponentActivity ?: return null
    return withContext(Dispatchers.Main) {
      val result = CompletableDeferred<List<ContactRecord>?>()
      chosen = result
      try {
        coroutineScope {
          val work =
            launch {
              result.complete(
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.CINNAMON_BUN) systemPicker(host, request) else ownPicker(host, request),
              )
            }
          result.await().also { work.cancel() }
        }
      } finally {
        if (chosen === result) {
          chosen = null
          closePicker = null
        }
      }
    }
  }

  override fun complete(contacts: List<ContactRecord>?): Boolean {
    val result = chosen ?: return false
    closePicker?.invoke()
    result.complete(contacts ?: emptyList())
    return true
  }

  private suspend fun <I, O> awaitResult(host: ComponentActivity, contract: ActivityResultContract<I, O>, input: I): O =
    suspendCancellableCoroutine { done ->
      var launcher: ActivityResultLauncher<I>? = null
      launcher =
        host.activityResultRegistry.register("nativium.contacts.${UUID.randomUUID()}", contract) {
          launcher?.unregister()
          if (done.isActive) done.resume(it)
        }
      launcher.launch(input)
    }

  private suspend fun systemPicker(host: ComponentActivity, request: ContactsRequest): List<ContactRecord>? {
    val intent = Intent(ContactsPickerSessionContract.ACTION_PICK_CONTACTS)
    val picker =
      host.packageManager
        .queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY or PackageManager.MATCH_SYSTEM_ONLY)
        .firstOrNull()
        ?.activityInfo ?: return emptyList()
    intent.component = ComponentName(picker.packageName, picker.name)
    intent.putExtra(Intent.EXTRA_USE_SYSTEM_CONTACTS_PICKER, true)
    intent.putStringArrayListExtra(
      ContactsPickerSessionContract.EXTRA_PICK_CONTACTS_REQUESTED_DATA_FIELDS,
      arrayListOf<String>().apply {
        if (request.hasNames) add(StructuredName.CONTENT_ITEM_TYPE)
        if (request.hasEmails) add(Email.CONTENT_ITEM_TYPE)
        if (request.hasNumbers) add(Phone.CONTENT_ITEM_TYPE)
        if (request.hasAddresses) add(StructuredPostal.CONTENT_ITEM_TYPE)
        if (request.hasIcons) add(Photo.CONTENT_ITEM_TYPE)
      },
    )
    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, request.isMultiple)
    closePicker = {
      host.startActivity(Intent(host, host.javaClass).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
    }
    val result = awaitResult(host, ActivityResultContracts.StartActivityForResult(), intent)
    val session = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null
    if (session == null || session.scheme != ContentResolver.SCHEME_CONTENT) return emptyList()
    if (session.authority?.substringAfter('@') != ContactsPickerSessionContract.AUTHORITY) return emptyList()
    return withContext(Dispatchers.IO) {
      runCatching { host.contentResolver.query(session, null, null, null, null)?.use { records(it, request) } }.getOrNull()
        ?: emptyList()
    }
  }

  private suspend fun ownPicker(host: ComponentActivity, request: ContactsRequest): List<ContactRecord>? {
    if (host.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED &&
      !awaitResult(host, ActivityResultContracts.RequestPermission(), Manifest.permission.READ_CONTACTS)
    ) {
      return null
    }
    val everyone =
      withContext(Dispatchers.IO) {
        host.contentResolver
          .query(
            ContactsContract.Contacts.CONTENT_URI,
            arrayOf(ContactsContract.Contacts._ID, ContactsContract.Contacts.DISPLAY_NAME_PRIMARY),
            null,
            null,
            "${ContactsContract.Contacts.DISPLAY_NAME_PRIMARY} COLLATE LOCALIZED ASC",
          )?.use { cursor ->
            buildList { while (cursor.moveToNext()) add(cursor.getLong(0) to (cursor.getString(1) ?: "")) }
          } ?: emptyList()
      }
    val picked =
      suspendCancellableCoroutine<List<Long>?> { done ->
        val names = everyone.map { it.second }.toTypedArray()
        val checked = BooleanArray(names.size)
        val builder = AlertDialog.Builder(host).setOnCancelListener { if (done.isActive) done.resume(emptyList()) }
        if (request.isMultiple) {
          builder
            .setMultiChoiceItems(names, checked) { _, index, isChecked -> checked[index] = isChecked }
            .setPositiveButton(android.R.string.ok) { _, _ ->
              if (done.isActive) done.resume(everyone.filterIndexed { index, _ -> checked[index] }.map { it.first })
            }
        } else {
          builder.setItems(names) { _, index -> if (done.isActive) done.resume(listOf(everyone[index].first)) }
        }
        builder.setNegativeButton(android.R.string.cancel) { _, _ -> if (done.isActive) done.resume(emptyList()) }
        val dialog = builder.show()
        closePicker = dialog::dismiss
        done.invokeOnCancellation { dialog.dismiss() }
      }
    if (picked.isNullOrEmpty()) return emptyList()
    return withContext(Dispatchers.IO) {
      host.contentResolver
        .query(
          ContactsContract.Data.CONTENT_URI,
          null,
          "${ContactsContract.Data.CONTACT_ID} IN (${picked.joinToString(",") { "?" }})",
          picked.map { it.toString() }.toTypedArray(),
          null,
        )?.use { cursor ->
          val found = keyedRecords(cursor, request).toMap()
          picked.mapNotNull { found[it.toString()] }
        } ?: emptyList()
    }
  }

  private class Contact(val name: String) {
    val emails = ArrayList<String>()
    val numbers = ArrayList<String>()
    val addresses = ArrayList<ContactAddressRecord>()
    var photo: ByteArray? = null
  }

  private fun records(cursor: Cursor, request: ContactsRequest): List<ContactRecord> = keyedRecords(cursor, request).map { it.second }

  private fun keyedRecords(cursor: Cursor, request: ContactsRequest): List<Pair<String, ContactRecord>> {
    val contacts = LinkedHashMap<String, Contact>()
    val id = cursor.getColumnIndex(ContactsContract.Data.CONTACT_ID)
    val type = cursor.getColumnIndex(ContactsContract.Data.MIMETYPE)
    val name = cursor.getColumnIndex(ContactsContract.Data.DISPLAY_NAME_PRIMARY)
    val value = cursor.getColumnIndex(ContactsContract.Data.DATA1)
    if (id < 0 || type < 0) return emptyList()
    fun text(column: String): String = cursor.getColumnIndex(column).let { if (it < 0) "" else cursor.getString(it) ?: "" }
    while (cursor.moveToNext()) {
      val contact = contacts.getOrPut(cursor.getString(id) ?: continue) { Contact(if (name < 0) "" else cursor.getString(name) ?: "") }
      when (cursor.getString(type)) {
        Email.CONTENT_ITEM_TYPE -> if (value >= 0) cursor.getString(value)?.let(contact.emails::add)
        Phone.CONTENT_ITEM_TYPE -> if (value >= 0) cursor.getString(value)?.let(contact.numbers::add)
        StructuredPostal.CONTENT_ITEM_TYPE ->
          contact.addresses.add(
            ContactAddressRecord(
              city = text(StructuredPostal.CITY),
              country = text(StructuredPostal.COUNTRY),
              dependentLocality = "",
              organization = "",
              phone = "",
              postalCode = text(StructuredPostal.POSTCODE),
              recipient = "",
              region = text(StructuredPostal.REGION),
              sortingCode = "",
              addressLine = listOf(text(StructuredPostal.FORMATTED_ADDRESS)),
            ),
          )
        Photo.CONTENT_ITEM_TYPE ->
          cursor.getColumnIndex(Photo.PHOTO).takeIf { it >= 0 }?.let { column ->
            runCatching { cursor.getBlob(column) }.getOrNull()?.takeIf { it.size <= MAX_PHOTO }?.let { contact.photo = it }
          }
      }
    }
    return contacts.map { (key, contact) ->
      key to
        ContactRecord(
          name = if (request.hasNames) listOf(contact.name) else emptyList(),
          email = if (request.hasEmails) contact.emails else emptyList(),
          tel = if (request.hasNumbers) contact.numbers else emptyList(),
          address = if (request.hasAddresses) contact.addresses else emptyList(),
          icon = if (request.hasIcons) listOfNotNull(contact.photo?.let(::png)) else emptyList(),
        )
    }
  }

  private fun png(photo: ByteArray): BlobRef? {
    val bitmap = BitmapFactory.decodeByteArray(photo, 0, photo.size) ?: return null
    val stream = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)
    return BlobRef(type = "image/png", data = stream.toByteArray())
  }

  private companion object {
    const val MAX_PHOTO = 1024 * 1024
  }
}
