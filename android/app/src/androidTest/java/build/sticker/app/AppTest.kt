package build.sticker.app

import android.provider.MediaStore
import android.util.Log
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONTokener
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

private const val WRITE = "0000ff02-0000-1000-8000-00805f9b34fb"
private const val NOTIFY = "0000ff03-0000-1000-8000-00805f9b34fb"
private val JOB_END = byteArrayOf(0x1b, 0x64, 0x02, 0x1b, 0x64, 0x02)

/** A pretend printer that records what is sent and says when it has finished. */
private class FakeLink : PrinterLink {
    override var onNotify: (String, ByteArray) -> Unit = { _, _ -> }
    val sent = ByteArrayOutputStream()
    var connected = false

    override fun choose(done: (Result<String>) -> Unit) = done(Result.success("T02-TEST"))

    override fun connect(done: (Result<List<Port>>) -> Unit) {
        connected = true
        done(Result.success(listOf(Port(WRITE, false, false, true), Port(NOTIFY, true, false, false))))
    }

    override fun startNotifications(uuid: String, done: (Result<Unit>) -> Unit) = done(Result.success(Unit))

    override fun write(uuid: String, data: ByteArray, withResponse: Boolean, done: (Result<Unit>) -> Unit) {
        assertEquals(WRITE, uuid)
        sent.write(data)
        done(Result.success(Unit))
        val all = sent.toByteArray()
        if (all.size > JOB_END.size && all.takeLast(JOB_END.size).toByteArray().contentEquals(JOB_END)) {
            onNotify(NOTIFY, byteArrayOf(0x1a, 0x0f, 0x0c))
        }
    }

    override fun disconnect() {
        connected = false
    }

    override fun close() = disconnect()
}

@RunWith(AndroidJUnit4::class)
class AppTest {
    private val printer = FakeLink()
    private lateinit var app: ActivityScenario<MainActivity>

    @Before
    fun start() {
        MainActivity.linkFactory = { printer }
        app = ActivityScenario.launch(MainActivity::class.java)
    }

    @After
    fun stop() = app.close()

    /** Run script on a tab's page and return its value as a string. */
    private fun js(tab: Int, script: String): String =
        ask(tab, script, 30) ?: throw AssertionError("No answer from the page")

    /** Like js, but null if the page does not answer in time. */
    private fun ask(tab: Int, script: String, seconds: Long): String? {
        val latch = CountDownLatch(1)
        var value = "null"
        app.onActivity { activity ->
            activity.page(tab).evaluateJavascript(script) { value = it; latch.countDown() }
        }
        if (!latch.await(seconds, TimeUnit.SECONDS)) return null
        return JSONTokener(value).nextValue().toString()
    }

    private fun waitFor(tab: Int, script: String, seconds: Int = 60): String {
        val deadline = System.currentTimeMillis() + seconds * 1000L
        var last = ""
        while (System.currentTimeMillis() < deadline) {
            // The model runs on the page's own thread, which cannot answer
            // while it is working, so wait up to the whole deadline.
            val left = (deadline - System.currentTimeMillis()) / 1000 + 1
            last = ask(tab, "(() => { try { return String($script) } catch (e) { return 'error: ' + e.message } })()", left)
                ?: break
            if (last != "false" && last != "null" && last != "undefined" && last.isNotEmpty() && !last.startsWith("error:")) {
                return last
            }
            Thread.sleep(500)
        }
        fail("Timed out waiting for $script (last: $last)")
        return last
    }

    private val panel = "document.querySelector('phomemo-t02-panel').shadowRoot"

    @Test
    fun printingSendsAJobToThePrinter() {
        waitFor(0, "!!$panel.querySelector('button.primary:not(:disabled)')")
        assertEquals("true", js(0, "document.getElementById('unsupported').hidden"))
        js(0, "[...$panel.querySelectorAll('button')].find((b) => b.textContent === 'Print').click()")
        waitFor(0, "[...$panel.querySelectorAll('[role=status]')].some((n) => n.textContent === 'Printed')")

        val bytes = printer.sent.toByteArray().joinToString(" ") { "%02x".format(it) }
        // Status queries, then initialise, centre, density 4 and a 48 byte wide raster.
        assertTrue(bytes.startsWith("1f 11 08"))
        assertTrue(bytes.contains("1b 40 1b 61 01 1f 11 02 04 1d 76 30 00 30 00"))
        assertTrue(bytes.endsWith("1b 64 02 1b 64 02"))
        assertTrue("The link was left open", !printer.connected)
        assertTrue(js(0, "$panel.querySelector('.card.print').textContent").contains("T02-TEST"))
    }

    @Test
    fun theRemoverPageRunsAndSavesPictures() {
        app.onActivity { it.show(1) }
        waitFor(1, "document.getElementById('specksV').textContent === 'Off'")
        val name = "app-test-${System.currentTimeMillis()}"
        js(
            1,
            """(() => { const c = document.createElement('canvas'); c.width = c.height = 8;
               c.toBlob((blob) => { const a = document.createElement('a');
               a.href = URL.createObjectURL(blob); a.download = '$name.png'; a.click(); }); })()""",
        )
        val resolver = InstrumentationRegistry.getInstrumentation().targetContext.contentResolver
        val deadline = System.currentTimeMillis() + 30_000
        var found = 0
        while (found == 0 && System.currentTimeMillis() < deadline) {
            resolver.query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                arrayOf(MediaStore.Downloads.SIZE),
                "${MediaStore.Downloads.DISPLAY_NAME} = ?",
                arrayOf("$name.png"),
                null,
            )?.use { found = it.count }
            Thread.sleep(500)
        }
        assertEquals(1, found)
    }

    @Test
    fun thePageCannotReachOtherSitesOrRunInlineCode() {
        waitFor(0, "!!document.querySelector('phomemo-t02-panel')")
        js(0, "window.other = ''; fetch('https://example.com/').then(() => window.other = 'loaded', () => window.other = 'blocked')")
        assertEquals("blocked", waitFor(0, "window.other"))
        js(0, "const s = document.createElement('script'); s.textContent = 'window.injected = 1'; document.body.append(s)")
        Thread.sleep(500)
        assertEquals("undefined", js(0, "typeof window.injected"))
    }

    /** Downloads the real model (about 200 MB) and runs it with the bundled runtime. */
    // The script has no base address of its own, so the import is absolute.
    @Test
    fun theBackgroundIsRemovedOnTheDevice() {
        app.onActivity { it.show(1) }
        waitFor(1, "document.getElementById('specksV').textContent === 'Off'")
        js(
            1,
            """window.ai = ''; (async () => {
               const { removeBackground } = await import('${Rules.ORIGIN}/api.js');
               const c = document.createElement('canvas'); c.width = c.height = 512;
               const g = c.getContext('2d'); g.fillStyle = '#e8e4da'; g.fillRect(0, 0, 512, 512);
               g.fillStyle = '#b3261e'; g.beginPath(); g.arc(256, 256, 130, 0, 7); g.fill();
               const out = await removeBackground(c);
               const at = (x, y) => out.canvas.getContext('2d').getImageData(x, y, 1, 1).data[3];
               window.ai = 'corner=' + at(4, 4) + ' middle=' + at(256, 256);
            })().catch((e) => window.ai = 'failed: ' + e.message)""",
        )
        val answer = waitFor(1, "window.ai", seconds = 900)
        Log.i("AppTest", "AI result: $answer")
        assertEquals("corner=0 middle=255", answer)
    }
}
