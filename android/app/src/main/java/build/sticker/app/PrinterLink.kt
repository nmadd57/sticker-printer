package build.sticker.app

/** One writable or notifying characteristic of the printer's service. */
data class Port(
    val uuid: String,
    val notify: Boolean,
    val indicate: Boolean,
    val writeWithoutResponse: Boolean,
)

/**
 * The connection to a printer, as much of it as the page needs. Every call
 * answers once, on the main thread.
 */
interface PrinterLink {
    var onNotify: (uuid: String, data: ByteArray) -> Unit

    /** Let the user pick a printer. Answers with its name. */
    fun choose(done: (Result<String>) -> Unit)
    fun connect(done: (Result<List<Port>>) -> Unit)
    fun startNotifications(uuid: String, done: (Result<Unit>) -> Unit)
    fun write(uuid: String, data: ByteArray, withResponse: Boolean, done: (Result<Unit>) -> Unit)
    fun disconnect()
    fun close()
}
