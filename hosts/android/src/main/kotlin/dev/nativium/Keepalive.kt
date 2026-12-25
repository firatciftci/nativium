package dev.nativium

import android.util.Base64
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject

internal external fun keepaliveNext(state: String, status: Int, headers: String): String?

internal class KeepaliveHop(
  val method: String,
  val url: String,
  val headers: Array<String>,
  val body: ByteArray?,
  val hasCredentials: Boolean,
  val state: String,
) {
  companion object {
    fun after(state: String, response: Response): KeepaliveHop? {
      val list = JSONArray()
      for ((name, value) in response.headers) list.put(JSONArray().put(name).put(value))
      val next = JSONObject(keepaliveNext(state, response.code, list.toString()) ?: return null)
      val pairs = next.getJSONArray("headers")
      return KeepaliveHop(
        next.getString("method"),
        next.getString("url"),
        Array(pairs.length() * 2) { pairs.getJSONArray(it / 2).getString(it % 2) },
        if (next.isNull("body")) null else Base64.decode(next.getString("body"), Base64.DEFAULT),
        next.getBoolean("hasCredentials"),
        next.getString("state"),
      )
    }
  }
}
