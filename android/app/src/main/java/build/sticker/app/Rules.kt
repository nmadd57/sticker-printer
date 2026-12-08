package build.sticker.app

/** Small decisions that can be tested without a phone. */
object Rules {
    const val HOST = "appassets.androidplatform.net"
    const val ORIGIN = "https://$HOST"
    const val MODEL_HOST = "sticker.build"
    const val MAX_PNG_BYTES = 40 * 1024 * 1024
    const val MAX_WRITE_BYTES = 512

    /** The only things the page may load: itself, and the model. */
    fun allowedRequest(scheme: String?, host: String?, path: String?): Boolean =
        scheme == "https" && (host == HOST || (host == MODEL_HOST && path.orEmpty().startsWith("/models/")))

    /** The bundled file for a request path, or null if the path is not acceptable. */
    fun assetFor(path: String): String? {
        val name = path.removePrefix("/").ifEmpty { "index.html" }
        val parts = name.split("/")
        val clean = parts.all { it.matches(Regex("[A-Za-z0-9_-][A-Za-z0-9._-]*")) }
        return if (clean) "www/$name" else null
    }

    fun mimeFor(name: String): String = when (name.substringAfterLast('.')) {
        "html" -> "text/html"
        "js", "mjs" -> "text/javascript"
        "wasm" -> "application/wasm"
        "txt" -> "text/plain"
        else -> "application/octet-stream"
    }

    fun isPrinter(name: String?, advertisesService: Boolean): Boolean =
        advertisesService || name?.startsWith("T02") == true || name?.startsWith("Mr.in") == true

    /** Split a write so each piece fits in one Bluetooth packet. */
    fun pieces(data: ByteArray, mtu: Int): List<ByteArray> {
        val size = (mtu - 3).coerceAtLeast(20)
        return (data.indices step size).map { data.copyOfRange(it, minOf(it + size, data.size)) }
    }

    /** A harmless PNG file name, whatever the page asked for. */
    fun pngName(asked: String): String {
        val stem = asked.removeSuffix(".png").replace(Regex("[^\\p{L}\\p{N} ._-]"), "_").trim(' ', '.').take(80)
        return "${stem.ifEmpty { "picture" }}.png"
    }

    fun isPng(data: ByteArray): Boolean {
        val magic = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
        return data.size > magic.size && magic.indices.all { data[it] == magic[it] }
    }
}
