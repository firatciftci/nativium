package dev.nativium

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteFullException
import android.database.sqlite.SQLiteOpenHelper
import android.os.StatFs
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import org.json.JSONObject

internal class Storage private constructor(context: Context, scope: String) {
  private val context = context.applicationContext
  private class Write(val key: String?, val value: String?)

  private val helper =
    object : SQLiteOpenHelper(context.applicationContext, fileName(scope), null, 1) {
      override fun onConfigure(db: SQLiteDatabase) {
        db.enableWriteAheadLogging()
      }

      override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE entries (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)")
      }

      override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
    }
  private val writer: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "nativium-storage") }
  private var pending = ArrayList<Write>()
  var version = 0.0
    private set

  init {
    writer.execute { helper.readableDatabase }
  }

  fun load(): String =
    writer
      .submit<String> {
        val out = JSONObject()
        helper.readableDatabase.rawQuery("SELECT key, value FROM entries", null).use { cursor ->
          while (cursor.moveToNext()) out.put(cursor.getString(0), cursor.getString(1))
        }
        out.toString()
      }
      .get()

  fun set(key: String, value: String?) {
    enqueue(Write(key, value))
    if (key == SyncWakeups.KEY) SyncWakeups.changed(context, value)
  }

  fun clear() = enqueue(Write(null, null))

  fun flush() {
    writer.submit {}.get()
  }

  private fun enqueue(write: Write) {
    version++
    val isFirst =
      synchronized(this) {
        pending.add(write)
        pending.size == 1
      }
    if (isFirst) writer.execute(::drain)
  }

  private fun drain() {
    val writes =
      synchronized(this) {
        val taken = pending
        pending = ArrayList()
        taken
      }
    if (writes.isEmpty()) return
    val db = helper.writableDatabase
    db.beginTransaction()
    try {
      for (write in writes) {
        when {
          write.key == null -> db.delete("entries", null, null)
          write.value == null -> db.delete("entries", "key = ?", arrayOf(write.key))
          else ->
            db.insertWithOnConflict(
              "entries",
              null,
              ContentValues().apply {
                put("key", write.key)
                put("value", write.value)
              },
              SQLiteDatabase.CONFLICT_REPLACE,
            )
        }
      }
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
  }

  companion object {
    private val stores = HashMap<String, Storage>()

    fun of(context: Context, scope: String): Storage =
      synchronized(stores) { stores.getOrPut(scope) { Storage(context, scope) } }

    private fun fileName(scope: String): String {
      val digest = MessageDigest.getInstance("SHA-256").digest(scope.toByteArray())
      return "nativium-${digest.take(12).joinToString("") { "%02x".format(it) }}.db"
    }
  }
}

internal class DataStore private constructor(context: Context, scope: String) {
  class Failure(message: String, val isQuota: Boolean) : Exception(message)

  private val name = "nativium-data-${digest(scope)}.db"
  private val file = context.applicationContext.getDatabasePath(name)
  private val helper =
    object : SQLiteOpenHelper(context.applicationContext, name, null, 1) {
      override fun onConfigure(db: SQLiteDatabase) {
        db.enableWriteAheadLogging()
      }

      override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE entries (key BLOB PRIMARY KEY NOT NULL, value BLOB NOT NULL) WITHOUT ROWID")
      }

      override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
    }
  private val executor: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "nativium-data") }

  fun read(range: ByteArray, limit: Int?, isReverse: Boolean, done: (ByteArray?, Failure?) -> Unit) =
    executor.execute {
      try {
        val parts = split(range)
        val db = helper.readableDatabase
        val out = ByteArrayOutputStream()
        val order = if (isReverse) "DESC" else "ASC"
        val bound = if (limit != null) " LIMIT ${limit.coerceAtLeast(0)}" else ""
        for (start in 0 until parts.size - 1 step 2) {
          if (start > 0) {
            append(out, ByteArray(0))
            append(out, ByteArray(0))
          }
          val query =
            "SELECT key, CASE WHEN length(value) <= $CHUNK THEN value END, length(value) FROM entries " +
              "WHERE key >= ${hex(parts[start])} AND key < ${hex(parts[start + 1])} ORDER BY key $order$bound"
          db.rawQuery(query, null).use { cursor ->
            while (cursor.moveToNext()) {
              val key = cursor.getBlob(0)
              val value = if (cursor.isNull(1)) large(db, key, cursor.getLong(2)) else cursor.getBlob(1)
              append(out, key)
              append(out, value)
            }
          }
        }
        done(out.toByteArray(), null)
      } catch (error: Exception) {
        done(null, failure(error))
      }
    }

  fun write(ops: ByteArray, done: (Failure?) -> Unit) =
    executor.execute {
      try {
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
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
          db.setTransactionSuccessful()
        } finally {
          db.endTransaction()
        }
        done(null)
      } catch (error: Exception) {
        done(failure(error))
      }
    }

  fun estimate(): JSONObject {
    var usage = 0L
    for (suffix in listOf("", "-wal")) usage += java.io.File(file.path + suffix).length()
    val total = runCatching { StatFs(file.parentFile?.path ?: file.path).totalBytes }.getOrDefault(0L)
    return JSONObject().put("usage", usage).put("quota", (total * 0.6).toLong())
  }

  private fun large(db: SQLiteDatabase, key: ByteArray, length: Long): ByteArray {
    val out = ByteArrayOutputStream(length.toInt())
    var offset = 1L
    while (offset <= length) {
      db.rawQuery("SELECT substr(value, $offset, $CHUNK) FROM entries WHERE key = ${hex(key)}", null).use { cursor ->
        if (cursor.moveToFirst()) out.write(cursor.getBlob(0) ?: ByteArray(0))
      }
      offset += CHUNK
    }
    return out.toByteArray()
  }

  private fun failure(error: Exception) = Failure(error.message ?: error.toString(), error is SQLiteFullException)

  companion object {
    private const val CHUNK = 512 * 1024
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
