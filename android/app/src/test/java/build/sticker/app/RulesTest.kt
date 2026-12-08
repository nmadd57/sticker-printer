package build.sticker.app

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RulesTest {
    @Test
    fun onlyTheAppAndTheModelMayBeLoaded() {
        assertTrue(Rules.allowedRequest("https", Rules.HOST, "/index.html"))
        assertTrue(Rules.allowedRequest("https", "sticker.build", "/models/ben3-512-int8.onnx"))
        assertFalse(Rules.allowedRequest("https", "sticker.build", "/segment.js"))
        assertFalse(Rules.allowedRequest("http", Rules.HOST, "/index.html"))
        assertFalse(Rules.allowedRequest("https", "cdn.jsdelivr.net", "/npm/x.js"))
        assertFalse(Rules.allowedRequest("https", "sticker.build.example.com", "/models/x"))
        assertFalse(Rules.allowedRequest("file", null, "/etc/hosts"))
    }

    @Test
    fun assetPathsCannotEscape() {
        assertEquals("www/index.html", Rules.assetFor("/"))
        assertEquals("www/ort/ort.webgpu.min.mjs", Rules.assetFor("/ort/ort.webgpu.min.mjs"))
        for (bad in listOf("/../bridge.js", "/ort/../../x", "/.hidden", "//etc", "/a//b", "/a%2fb", "/a\\b")) {
            assertNull(bad, Rules.assetFor(bad))
        }
    }

    @Test
    fun scriptsAreServedAsScripts() {
        assertEquals("text/javascript", Rules.mimeFor("www/ort/x.mjs"))
        assertEquals("application/wasm", Rules.mimeFor("www/ort/x.wasm"))
    }

    @Test
    fun recognisesPrinters() {
        assertTrue(Rules.isPrinter("T02", false))
        assertTrue(Rules.isPrinter("Mr.in_T02", false))
        assertTrue(Rules.isPrinter(null, true))
        assertFalse(Rules.isPrinter("Headphones", false))
        assertFalse(Rules.isPrinter(null, false))
    }

    @Test
    fun writesAreSplitToFitThePacket() {
        val data = ByteArray(128) { it.toByte() }
        assertEquals(listOf(20, 20, 20, 20, 20, 20, 8), Rules.pieces(data, 23).map { it.size })
        assertEquals(1, Rules.pieces(data, 247).size)
        assertArrayEquals(data, Rules.pieces(data, 23).reduce { a, b -> a + b })
    }

    @Test
    fun savedNamesAreHarmless() {
        assertEquals("cat-no-background.png", Rules.pngName("cat-no-background.png"))
        assertEquals("_.._etc_passwd.png", Rules.pngName("../../etc/passwd"))
        assertEquals("picture.png", Rules.pngName("...png"))
        assertEquals(84, Rules.pngName("a".repeat(500)).length)
        assertFalse(Rules.isPng(byteArrayOf(1, 2, 3)))
    }
}
