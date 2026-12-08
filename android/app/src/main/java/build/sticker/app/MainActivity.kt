package build.sticker.app

import android.app.Activity
import android.content.ClipData
import android.content.ContentValues
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.provider.MediaStore
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.webkit.ValueCallback
import android.webkit.WebView
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** Two tabs, each showing a page of the web app: stickers, and the remover. */
class MainActivity : ComponentActivity() {
    companion object {
        /** Replaced by the instrumented tests with a pretend printer. */
        var linkFactory: (MainActivity) -> PrinterLink = { activity ->
            BlePrinter(activity, activity::askPermissions)
        }
    }

    private lateinit var link: PrinterLink
    private lateinit var holder: FrameLayout
    private val pages = arrayOfNulls<WebView>(2)
    private val tabs = arrayOfNulls<Button>(2)
    private val paths = arrayOf("/index.html", "/background-remove.html")
    var current = 0
        private set

    private var permissionAnswer: ((Boolean) -> Unit)? = null
    private val permissionRequest =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
            val answer = permissionAnswer
            permissionAnswer = null
            answer?.invoke(results.isNotEmpty() && results.values.all { it })
        }

    private var filesWanted: ValueCallback<Array<Uri>>? = null
    private val fileRequest = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        val clip: ClipData? = data?.clipData
        val chosen = when {
            result.resultCode != Activity.RESULT_OK -> emptyList()
            clip != null -> (0 until clip.itemCount).map { clip.getItemAt(it).uri }
            else -> listOfNotNull(data?.data)
        }
        filesWanted?.onReceiveValue(chosen.toTypedArray())
        filesWanted = null
    }

    fun askPermissions(permissions: Array<String>, answer: (Boolean) -> Unit) {
        if (permissionAnswer != null) {
            answer(false)
            return
        }
        permissionAnswer = answer
        // Android 12+ lets the user pick approximate location only unless both are asked.
        val wanted = if (android.Manifest.permission.ACCESS_FINE_LOCATION in permissions) {
            permissions + android.Manifest.permission.ACCESS_COARSE_LOCATION
        } else {
            permissions
        }
        permissionRequest.launch(wanted)
    }

    private fun chooseFiles(intent: Intent, callback: ValueCallback<Array<Uri>>) {
        filesWanted?.onReceiveValue(emptyArray())
        filesWanted = callback
        try {
            fileRequest.launch(intent)
        } catch (e: android.content.ActivityNotFoundException) {
            filesWanted = null
            callback.onReceiveValue(emptyArray())
        }
    }

    private fun savePng(name: String, png: ByteArray): String {
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, "image/png")
            put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val item = contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: error("Could not save the picture")
        try {
            contentResolver.openOutputStream(item)!!.use { it.write(png) }
        } catch (e: Exception) {
            contentResolver.delete(item, null, null)
            throw e
        }
        contentResolver.update(item, ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }, null, null)
        Toast.makeText(this, getString(R.string.saved, name), Toast.LENGTH_LONG).show()
        return name
    }

    private fun keepAwake(on: Boolean) {
        if (on) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true)
        if (!Pages.supported()) {
            setContentView(TextView(this).apply {
                setText(R.string.old_webview)
                gravity = Gravity.CENTER
                setPadding(48, 48, 48, 48)
            })
            return
        }
        link = linkFactory(this)

        holder = FrameLayout(this)
        val bar = LinearLayout(this)
        listOf(R.string.tab_stickers, R.string.tab_remover).forEachIndexed { index, label ->
            val button = Button(this, null, android.R.attr.borderlessButtonStyle).apply {
                setText(label)
                isAllCaps = false
                setOnClickListener { show(index) }
            }
            tabs[index] = button
            bar.addView(button, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        }
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(holder, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        root.addView(bar, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        // Keep clear of the status bar, navigation bar, cutouts and keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val space = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(space.left, space.top, space.right, space.bottom)
            WindowInsetsCompat.CONSUMED
        }
        setContentView(root)
        show(0)

        // Back leaves the remover, then puts the app away without losing the design.
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (current != 0) show(0) else moveTaskToBack(true)
            }
        })
    }

    /** The page behind a tab, created when first shown and then kept. */
    fun page(index: Int): WebView = pages[index] ?: Pages.create(
        this,
        Bridge(link, ::savePng, ::keepAwake),
        ::chooseFiles,
        ::replaceCrashed,
    ).also {
        pages[index] = it
        holder.addView(it, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        it.loadUrl(Rules.ORIGIN + paths[index])
    }

    /** Throw away a page whose process died, and open it afresh if on screen. */
    private fun replaceCrashed(view: WebView) {
        val index = pages.indexOf(view)
        if (index < 0) return
        pages[index] = null
        holder.removeView(view)
        view.destroy()
        link.disconnect()
        keepAwake(false)
        Toast.makeText(this, R.string.page_crashed, Toast.LENGTH_LONG).show()
        if (index == current) show(index)
    }

    fun show(index: Int) {
        current = index
        page(index)
        pages.forEachIndexed { i, view -> view?.visibility = if (i == index) View.VISIBLE else View.GONE }
        tabs.forEachIndexed { i, tab ->
            tab?.setTextColor(getColor(if (i == index) R.color.note else R.color.blue))
            tab?.isSelected = i == index
        }
    }

    override fun onDestroy() {
        if (::link.isInitialized) link.close()
        pages.forEach { it?.destroy() }
        super.onDestroy()
    }
}
