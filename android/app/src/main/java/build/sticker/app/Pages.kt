package build.sticker.app

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.ByteArrayInputStream
import java.io.IOException

/** Sets up a WebView that shows the bundled web app and nothing else. */
object Pages {
    // Scripts only from the app itself; the network only for the model.
    private const val POLICY = "default-src 'none'; " +
        "script-src 'self' 'wasm-unsafe-eval'; " +
        "style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; " +
        "connect-src 'self' data: blob: https://${Rules.MODEL_HOST}; " +
        "worker-src 'self' blob:; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

    fun supported(): Boolean =
        WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) &&
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)

    @SuppressLint("SetJavaScriptEnabled", "RequiresFeature")
    fun create(
        context: Context,
        bridge: Bridge,
        chooseFiles: (Intent, ValueCallback<Array<Uri>>) -> Unit,
        crashed: (WebView) -> Unit,
    ): WebView {
        val view = WebView(context)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
        }
        view.setBackgroundColor(context.getColor(R.color.page))
        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
                respond(context, request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.host == Rules.HOST) return false
                // Links elsewhere open in the browser, never inside the app.
                if (url.scheme == "https" && request.hasGesture()) {
                    runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, url)) }
                }
                return true
            }

            // The model needs a lot of memory; without this a crash closes the app.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                crashed(view)
                return true
            }
        }
        view.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
            ): Boolean {
                val intent = params.createIntent()
                if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                }
                chooseFiles(intent, callback)
                return true
            }

            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if (BuildConfig.DEBUG) Log.d("StickerWeb", "${message.messageLevel()}: ${message.message()}")
                return true
            }
        }
        val origins = setOf(Rules.ORIGIN)
        WebViewCompat.addWebMessageListener(view, "stickerNative", origins) { _, message, _, isMainFrame, proxy ->
            val text = message.data
            if (isMainFrame && text != null) {
                bridge.handle(text) { answer -> view.post { proxy.postMessage(answer) } }
            }
        }
        val script = context.assets.open("bridge.js").bufferedReader().use { it.readText() }
        WebViewCompat.addDocumentStartJavaScript(view, script, origins)
        return view
    }

    private fun respond(context: Context, url: Uri): WebResourceResponse? {
        if (url.scheme == "data" || url.scheme == "blob") return null
        if (!Rules.allowedRequest(url.scheme, url.host, url.path)) return refuse(403, "Blocked")
        if (url.host != Rules.HOST) return null // the model, from the network
        val asset = Rules.assetFor(url.path.orEmpty()) ?: return refuse(404, "Not found")
        return try {
            val headers = mapOf(
                "Content-Security-Policy" to POLICY,
                "X-Content-Type-Options" to "nosniff",
                "Cache-Control" to "no-store",
            )
            WebResourceResponse(Rules.mimeFor(asset), "utf-8", 200, "OK", headers, context.assets.open(asset))
        } catch (e: IOException) {
            refuse(404, "Not found")
        }
    }

    private fun refuse(status: Int, reason: String) = WebResourceResponse(
        "text/plain", "utf-8", status, reason, emptyMap(), ByteArrayInputStream(ByteArray(0)),
    )
}
