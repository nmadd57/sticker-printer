package build.sticker.app

import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/**
 * Answers the requests the page sends from bridge.js. Anything unexpected is
 * refused with an error rather than acted on.
 */
class Bridge(
    private val link: PrinterLink,
    private val save: (name: String, png: ByteArray) -> String,
    private val keepAwake: (Boolean) -> Unit,
) {
    fun handle(text: String, reply: (String) -> Unit) {
        val request = try {
            JSONObject(text)
        } catch (e: Exception) {
            return
        }
        val id = request.optInt("id", -1)
        if (id < 0) return

        fun ok(result: Any?) = reply(JSONObject().put("id", id).put("ok", true).put("result", result).toString())
        fun error(message: String?) =
            reply(JSONObject().put("id", id).put("ok", false).put("error", message ?: "Something went wrong").toString())
        fun <T> finish(result: Result<T>, value: (T) -> Any?) =
            result.fold({ ok(value(it)) }, { error(it.message) })

        try {
            when (request.getString("op")) {
                "choose" -> link.choose { finish(it) { name -> name } }
                "connect" -> {
                    link.onNotify = { uuid, data ->
                        reply(
                            JSONObject().put("event", "notify").put("uuid", uuid)
                                .put("data", Base64.encodeToString(data, Base64.NO_WRAP)).toString(),
                        )
                    }
                    keepAwake(true)
                    link.connect { result ->
                        if (result.isFailure) keepAwake(false)
                        finish(result) { ports ->
                            JSONArray(ports.map {
                                JSONObject().put("uuid", it.uuid).put("notify", it.notify)
                                    .put("indicate", it.indicate).put("writeWithoutResponse", it.writeWithoutResponse)
                            })
                        }
                    }
                }
                "disconnect" -> {
                    link.disconnect()
                    keepAwake(false)
                    ok(null)
                }
                "notify" -> link.startNotifications(request.getString("uuid")) { finish(it) { null } }
                "write" -> {
                    val data = Base64.decode(request.getString("data"), Base64.NO_WRAP)
                    require(data.size <= Rules.MAX_WRITE_BYTES) { "Too much data at once" }
                    link.write(request.getString("uuid"), data, request.getBoolean("response")) {
                        finish(it) { null }
                    }
                }
                "save" -> {
                    val encoded = request.getString("data")
                    require(encoded.length <= Rules.MAX_PNG_BYTES / 3 * 4 + 4) { "The picture is too large to save" }
                    val png = Base64.decode(encoded, Base64.NO_WRAP)
                    require(Rules.isPng(png)) { "Only PNG pictures can be saved" }
                    ok(save(Rules.pngName(request.getString("name")), png))
                }
                else -> error("Unknown request")
            }
        } catch (e: Exception) {
            error(e.message)
        }
    }
}
