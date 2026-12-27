package dev.nativium

import android.content.ContentValues
import android.content.Context
import android.database.DatabaseErrorHandler
import android.database.DatabaseUtils
import android.database.SQLException
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteDatabaseCorruptException
import android.database.sqlite.SQLiteFullException
import android.database.sqlite.SQLiteOpenHelper
import android.os.StatFs
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.json.JSONObject

private val keepsDamagedFile = DatabaseErrorHandler { db ->
  Log.e("Nativium", "SQLite reports that ${db.path} is damaged")
}

internal class NewerFormat(format: Int) :
  SQLException("The stored data was saved by a newer version of this app (storage format $format; this version reads $STORAGE_FORMAT)")

private const val STORAGE_FORMAT = 1

internal fun checkFormat(format: Int) {
  if (format > STORAGE_FORMAT) throw NewerFormat(format)
}

private class Database(private val context: Context, name: String, private val table: String) :
  SQLiteOpenHelper(context, name, null, STORAGE_FORMAT, keepsDamagedFile) {
  private val file = context.getDatabasePath(name)
  private val aside = File("${file.path}.damaging")
  private val damaged = File("${file.path}.damaged")
  private val carried = File("${file.path}.carried")
  private var isChecked = false

  init {
    setWriteAheadLoggingEnabled(true)
  }

  val readable: SQLiteDatabase
    get() = checked().readableDatabase

  val writable: SQLiteDatabase
    get() = checked().writableDatabase

  private fun checked(): Database {
    if (isChecked) return this
    if (aside.exists()) setAside()
    if (file.exists()) {
      val flags = SQLiteDatabase.OPEN_READONLY or SQLiteDatabase.NO_LOCALIZED_COLLATORS
      SQLiteDatabase.openDatabase(file.path, null, flags, keepsDamagedFile).use { checkFormat(it.version) }
    }
    isChecked = true
    return this
  }

  fun <T> recovering(startsAgain: Boolean = true, carry: (SQLiteOpenHelper) -> Unit = {}, body: () -> T): T =
    try {
      body()
    } catch (first: SQLiteDatabaseCorruptException) {
      reset()
      try {
        body()
      } catch (error: SQLiteDatabaseCorruptException) {
        SQLiteDatabase.deleteDatabase(carried)
        val next = Database(context, carried.path, table)
        try {
          carry(next)
        } finally {
          next.close()
        }
        if (File("${carried.path}-wal").exists()) throw SQLException("what $file held couldn't be copied")
        reset()
        val outcome = if (carried.exists()) "all items were carried over" else "the storage starts empty"
        aside.mkdirs()
        setAside()
        Log.e("Nativium", "$file is damaged, so it was moved to $damaged, and $outcome", error)
        if (!startsAgain) throw error
        body()
      }
    }

  private fun reset() {
    close()
    isChecked = false
  }

  private fun setAside() {
    fun move(from: File, to: File) {
      if (from.exists() && !from.renameTo(to)) throw SQLException("$from is damaged, and couldn't be moved")
    }
    val kept = File(aside, file.name)
    if (!kept.exists()) move(file, kept)
    if (!file.exists()) {
      move(File("${file.path}-wal"), File("${kept.path}-wal"))
      File("${file.path}-shm").delete()
      move(carried, file)
    }
    damaged.deleteRecursively()
    move(aside, damaged)
  }

  override fun onCreate(db: SQLiteDatabase) = db.execSQL("CREATE TABLE $table")

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
}

private const val CHUNK = 512 * 1024

private fun whole(column: String, blob: String = column) = "CASE WHEN length($blob) <= $CHUNK THEN $column END, length($blob)"

private fun SQLiteDatabase.inPieces(blob: String, row: String, length: Long): ByteArray {
  val out = ByteArrayOutputStream(length.toInt())
  var offset = 1L
  while (offset <= length) {
    rawQuery("SELECT substr($blob, $offset, $CHUNK) FROM entries WHERE $row", null).use { cursor ->
      if (cursor.moveToFirst()) out.write(cursor.getBlob(0) ?: ByteArray(0))
    }
    offset += CHUNK
  }
  return out.toByteArray()
}

private fun textOf(bytes: ByteArray): String {
  val out = StringBuilder(bytes.size)
  var at = 0
  while (at < bytes.size) {
    val lead = bytes[at++].toInt() and 0xff
    val more =
      when {
        lead < 0xc0 -> 0
        lead < 0xe0 -> 1
        lead < 0xf0 -> 2
        else -> 3
      }
    var code = if (more == 0) lead else lead and (0x3f shr more)
    repeat(more) { code = (code shl 6) or (bytes.getOrElse(at++) { 0 }.toInt() and 0x3f) }
    out.appendCodePoint(if (Character.isValidCodePoint(code)) code else 0xfffd)
  }
  return out.toString()
}

private fun SQLiteDatabase.transact(body: () -> Unit) {
  beginTransaction()
  try {
    body()
    setTransactionSuccessful()
  } catch (error: Exception) {
    try {
      endTransaction()
    } catch (rollback: SQLException) {
      error.addSuppressed(rollback)
    }
    throw error
  }
  endTransaction()
}

internal fun <T> stored(body: () -> T): T =
  try {
    body()
  } catch (error: SQLException) {
    throw storageError(error)
  }

internal fun storageError(error: Exception): DOMException {
  val message = DOMException.messageOf(error)
  return when (error) {
    is SQLiteFullException -> DOMException.quotaExceeded(message)
    is NewerFormat -> DOMException.notSupported(message)
    else -> DOMException.unknown(message)
  }
}

internal class Storage private constructor(context: Context, name: String) {
  private val context = context.applicationContext

  private class Writes(var isCleared: Boolean = false, var items: HashMap<String, String?> = HashMap()) {
    val isEmpty: Boolean
      get() = !isCleared && items.isEmpty()

    fun add(later: Writes) {
      if (later.isCleared) {
        isCleared = true
        items = HashMap(later.items)
      } else {
        items.putAll(later.items)
      }
    }

    fun applyTo(stored: JSONObject): JSONObject {
      val out = if (isCleared) JSONObject() else stored
      for ((key, value) in items) out.put(key, value)
      return out
    }
  }

  private val database = Database(this.context, name, "entries (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)")
  private val writer = Executors.newSingleThreadScheduledExecutor { Thread(it, "nativium-storage") }
  private var pending = Writes()
  private var isQueued = false
  private var isRetrying = false
  private var live: JSONObject? = null
  var version = 0.0
    private set

  init {
    writer.execute {
      try {
        database.readable
      } catch (error: SQLException) {
        Log.e("Nativium", "opening localStorage failed", error)
      }
    }
  }

  fun load(): String =
    try {
      writer
        .submit<String> {
          drain()
          val out = database.recovering(carry = ::carry) { items() }
          live = out
          synchronized(this) { pending.applyTo(out) }.toString()
        }
        .get()
    } catch (error: ExecutionException) {
      throw error.cause ?: error
    }

  private fun items(): JSONObject {
    val out = JSONObject()
    val db = database.readable
    db.rawQuery("SELECT rowid, ${whole("key", KEY)}, ${whole("value", VALUE)} FROM entries", null).use { cursor ->
      while (cursor.moveToNext()) {
        val row = "rowid = ${cursor.getLong(0)}"
        val key = if (cursor.isNull(1)) textOf(db.inPieces(KEY, row, cursor.getLong(2))) else cursor.getString(1)
        val value = if (cursor.isNull(3)) textOf(db.inPieces(VALUE, row, cursor.getLong(4))) else cursor.getString(3)
        out.put(key, value)
      }
    }
    return out
  }

  fun set(key: String, value: String?) {
    enqueue(Writes(items = hashMapOf(key to value)))
    if (key == SyncWakeups.KEY) SyncWakeups.changed(context, value)
  }

  fun swap(key: String, from: String?, to: String?): Boolean {
    val isSwapped =
      try {
        writer
          .submit<Boolean> {
            drain()
            check(synchronized(this) { !pending.isCleared && key !in pending.items }) { "an earlier change to the storage isn't saved yet" }
            database.recovering(carry = ::carry) { swapStored(key, from, to) }.also { if (it) live?.put(key, to) }
          }
          .get()
      } catch (error: ExecutionException) {
        throw error.cause ?: error
      }
    if (!isSwapped || from == to) return isSwapped
    version++
    if (key == SyncWakeups.KEY) SyncWakeups.changed(context, to)
    return true
  }

  private fun swapStored(key: String, from: String?, to: String?): Boolean {
    val db = database.writable
    fun change(sql: String, vararg values: String): Boolean =
      db.compileStatement(sql).use {
        it.bindAllArgsAsStrings(values)
        it.executeUpdateDelete() > 0
      }
    fun count(where: String, vararg values: String): Long = DatabaseUtils.queryNumEntries(db, "entries", where, values)
    return when {
      from == null && to == null -> count("key = ?", key) == 0L
      from == null -> change("INSERT OR IGNORE INTO entries (key, value) VALUES (?, ?)", key, to!!)
      from == to -> count("key = ? AND value = ?", key, from) == 1L
      to == null -> change("DELETE FROM entries WHERE key = ? AND value = ?", key, from)
      else -> change("UPDATE entries SET value = ? WHERE key = ? AND value = ?", to, key, from)
    }
  }

  fun clear() = enqueue(Writes(isCleared = true))

  fun flush() {
    writer.submit(::drain).get()
  }

  private fun enqueue(writes: Writes) {
    version++
    val isFirst =
      synchronized(this) {
        val isFirst = !isQueued
        isQueued = true
        pending.add(writes)
        isFirst
      }
    if (isFirst) writer.execute(::drain)
  }

  private fun drain() {
    val writes =
      synchronized(this) {
        val taken = pending
        pending = Writes()
        isQueued = false
        taken
      }
    if (writes.isEmpty) return
    try {
      database.recovering(carry = ::carry) { save(writes) }
      live = live?.let(writes::applyTo)
    } catch (error: NewerFormat) {
      Log.e("Nativium", "a change wasn't saved", error)
    } catch (error: SQLException) {
      synchronized(this) {
        writes.add(pending)
        pending = writes
      }
      Log.e("Nativium", "saving localStorage failed, and is tried again", error)
      retry()
    }
  }

  private fun carry(next: SQLiteOpenHelper) {
    val items =
      try {
        items()
      } catch (_: SQLiteDatabaseCorruptException) {
        live ?: return
      }
    save(Writes().apply { for (key in items.keys()) this.items[key] = items.getString(key) }, next.writableDatabase)
  }

  private fun save(writes: Writes, db: SQLiteDatabase = database.writable) {
    db.transact {
      if (writes.isCleared) db.delete("entries", null, null)
      for ((key, value) in writes.items) {
        if (value == null) {
          db.delete("entries", "key = ?", arrayOf(key))
          continue
        }
        db.insertWithOnConflict(
          "entries",
          null,
          ContentValues().apply {
            put("key", key)
            put("value", value)
          },
          SQLiteDatabase.CONFLICT_REPLACE,
        )
      }
    }
  }

  private fun retry() {
    if (isRetrying) return
    isRetrying = true
    writer.schedule(
      {
        isRetrying = false
        drain()
      },
      5,
      TimeUnit.SECONDS,
    )
  }

  companion object {
    private const val KEY = "CAST(key AS BLOB)"
    private const val VALUE = "CAST(value AS BLOB)"
    private val stores = HashMap<String, Storage>()

    fun of(context: Context, scope: String): Storage =
      open(context, fileName(scope))

    fun engine(context: Context, origin: String): Storage =
      open(context, File(context.noBackupFilesDir, fileName("$origin cache")).path)

    private fun open(context: Context, name: String): Storage =
      synchronized(stores) { stores.getOrPut(name) { Storage(context, name) } }

    private fun fileName(scope: String): String {
      val digest = MessageDigest.getInstance("SHA-256").digest(scope.toByteArray())
      return "nativium-${digest.take(12).joinToString("") { "%02x".format(it) }}.db"
    }
  }
}

internal class DataStore private constructor(context: Context, scope: String) {
  private val name = "nativium-data-${digest(scope)}.db"
  private val file = context.applicationContext.getDatabasePath(name)
  private val database =
    Database(context.applicationContext, name, "entries (key BLOB PRIMARY KEY NOT NULL, value BLOB NOT NULL) WITHOUT ROWID")
  private val executor: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "nativium-data") }
  private var isOpened = false
  private var damage: SQLiteDatabaseCorruptException? = null

  private fun <T> using(body: () -> T): T {
    damage?.let { throw it }
    if (!isOpened) {
      database.recovering { DatabaseUtils.longForQuery(database.readable, "SELECT count(*) FROM (SELECT key FROM entries LIMIT 1)", null) }
      isOpened = true
    }
    return try {
      database.recovering(startsAgain = false, body = body)
    } catch (error: SQLiteDatabaseCorruptException) {
      damage = error
      throw error
    }
  }

  fun read(range: ByteArray, limit: Int?, isReverse: Boolean, done: (ByteArray?, Exception?) -> Unit) =
    executor.execute {
      try {
        done(using { entries(split(range), limit, isReverse) }, null)
      } catch (error: Exception) {
        done(null, error)
      }
    }

  private fun entries(parts: List<ByteArray>, limit: Int?, isReverse: Boolean): ByteArray {
    val db = database.readable
    val out = ByteArrayOutputStream()
    val order = if (isReverse) "DESC" else "ASC"
    val bound = if (limit != null) " LIMIT ${limit.coerceAtLeast(0)}" else ""
    for (start in 0 until parts.size - 1 step 2) {
      if (start > 0) {
        append(out, ByteArray(0))
        append(out, ByteArray(0))
      }
      val query =
        "SELECT key, ${whole("value")} FROM entries " +
          "WHERE key >= ${hex(parts[start])} AND key < ${hex(parts[start + 1])} ORDER BY key $order$bound"
      db.rawQuery(query, null).use { cursor ->
        while (cursor.moveToNext()) {
          val key = cursor.getBlob(0)
          val value = if (cursor.isNull(1)) db.inPieces("value", "key = ${hex(key)}", cursor.getLong(2)) else cursor.getBlob(1)
          append(out, key)
          append(out, value)
        }
      }
    }
    return out.toByteArray()
  }

  fun write(ops: ByteArray, isStrict: Boolean, done: (Exception?) -> Unit) =
    executor.execute {
      try {
        using { apply(ops, isStrict) }
        done(null)
      } catch (error: Exception) {
        done(error)
      }
    }

  private fun apply(ops: ByteArray, isStrict: Boolean) {
    val db = database.writable
    db.execSQL("PRAGMA synchronous = ${if (isStrict) "FULL" else "NORMAL"}")
    db.transact {
      val put = db.compileStatement("INSERT OR REPLACE INTO entries (key, value) VALUES (?, coalesce(?, zeroblob(0)))")
      val remove = db.compileStatement("DELETE FROM entries WHERE key = ?")
      val range = db.compileStatement("DELETE FROM entries WHERE key >= ? AND key < ?")
      val buffer = ByteBuffer.wrap(ops).order(ByteOrder.LITTLE_ENDIAN)
      while (buffer.hasRemaining()) {
        val op = buffer.get().toInt()
        val first = take(buffer)
        val second = take(buffer)
        val statement =
          when (op) {
            0 -> put
            1 -> remove
            else -> range
          }
        statement.clearBindings()
        statement.bindBlob(1, first)
        if (op != 1) statement.bindBlob(2, second)
        statement.executeUpdateDelete()
      }
    }
  }

  fun estimate(): JSONObject {
    var usage = 0L
    for (suffix in listOf("", "-wal")) usage += java.io.File(file.path + suffix).length()
    val total = runCatching { StatFs(file.parentFile?.path ?: file.path).totalBytes }.getOrDefault(0L)
    return JSONObject().put("usage", usage).put("quota", (total * 0.6).toLong())
  }

  companion object {
    private val stores = HashMap<String, DataStore>()

    fun of(context: Context, scope: String): DataStore =
      synchronized(stores) { stores.getOrPut(scope) { DataStore(context, scope) } }

    private fun digest(scope: String): String =
      MessageDigest.getInstance("SHA-256").digest(scope.toByteArray()).take(12).joinToString("") { "%02x".format(it) }

    private fun hex(bytes: ByteArray): String = "X'" + bytes.joinToString("") { "%02x".format(it) } + "'"

    private fun take(buffer: ByteBuffer): ByteArray {
      if (buffer.remaining() < 4) return ByteArray(0).also { buffer.position(buffer.limit()) }
      val bytes = ByteArray(minOf(buffer.int, buffer.remaining()))
      buffer.get(bytes)
      return bytes
    }

    private fun split(data: ByteArray): List<ByteArray> {
      val buffer = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
      val parts = ArrayList<ByteArray>()
      while (buffer.hasRemaining()) parts.add(take(buffer))
      while (parts.size < 2) parts.add(ByteArray(0))
      return parts
    }

    private fun append(out: ByteArrayOutputStream, value: ByteArray) {
      out.write(ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(value.size).array())
      out.write(value)
    }
  }
}
