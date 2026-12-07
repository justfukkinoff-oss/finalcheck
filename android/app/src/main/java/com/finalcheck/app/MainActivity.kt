package com.finalcheck.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.util.Base64
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import java.io.File

/**
 * Final✅️ (FinalCheck) — native Android shell.
 *
 * The document engine is the audited JavaScript bundle that ships inside the APK;
 * the shell supplies native file picking, sharing, saving, links, haptics and the
 * back gesture. Nothing is loaded from the network and nothing leaves the device
 * unless the user shares or saves a file.
 */
class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader

    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private var pendingSaveBytes: ByteArray? = null
    private var pendingSaveName: String = ""

    private val startUrl = "https://appassets.androidplatform.net/assets/www/index.html"

    private val fileChooser =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val callback = filePathCallback
            filePathCallback = null
            if (callback == null) return@registerForActivityResult
            if (result.resultCode != Activity.RESULT_OK) {
                callback.onReceiveValue(null)
                return@registerForActivityResult
            }
            val data = result.data
            val uris: Array<Uri>? = when {
                data?.clipData != null -> {
                    val clip = data.clipData!!
                    Array(clip.itemCount) { index -> clip.getItemAt(index).uri }
                }
                data?.data != null -> arrayOf(data.data!!)
                else -> null
            }
            callback.onReceiveValue(uris)
        }

    private val createDocument =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val bytes = pendingSaveBytes
            pendingSaveBytes = null
            if (result.resultCode != Activity.RESULT_OK) return@registerForActivityResult
            val uri = result.data?.data
            if (uri == null || bytes == null) {
                toast("Save failed")
                return@registerForActivityResult
            }
            try {
                contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                    ?: throw IllegalStateException("The chosen location could not be opened")
                toast("Saved " + pendingSaveName)
            } catch (e: Exception) {
                Log.e(TAG, "save failed", e)
                toast("Save failed: " + (e.message ?: "unknown error"))
            }
        }


    /* Turn the page's accept list into MIME types. Extensions are mapped here
       because EXTRA_MIME_TYPES only understands MIME types, and Android's own
       table has no entry for Markdown. */
    private fun mimesFor(accept: Array<String>?): LinkedHashSet<String> {
        val out = LinkedHashSet<String>()
        accept?.forEach { raw ->
            val token = raw.trim().lowercase()
            if (token.isEmpty()) return@forEach
            when {
                token.startsWith(".") -> mimeForExt(token.removePrefix("."))?.let { out.add(it) }
                token.contains("/") -> out.add(token)
                else -> mimeForExt(token)?.let { out.add(it) }
            }
        }
        return out
    }

    private fun mimeForExt(ext: String): String? = when (ext) {
        "pdf" -> "application/pdf"
        "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        "doc" -> "application/msword"
        "txt", "text", "log" -> "text/plain"
        "md", "markdown" -> "text/markdown"
        "csv" -> "text/csv"
        "tsv" -> "text/tab-separated-values"
        "json" -> "application/json"
        "png" -> "image/png"
        "jpg", "jpeg" -> "image/jpeg"
        else -> android.webkit.MimeTypeMap.getSingleton()
            .getMimeTypeFromExtension(ext)?.lowercase()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(0xFF07080C.toInt())
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                setGeolocationEnabled(false)
                mediaPlaybackRequiresUserGesture = true
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                cacheMode = WebSettings.LOAD_DEFAULT
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                textZoom = 100
                useWideViewPort = true
                loadWithOverviewMode = false
            }
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    view: WebView,
                    callback: ValueCallback<Array<Uri>>,
                    params: FileChooserParams
                ): Boolean {
                    filePathCallback?.onReceiveValue(null)
                    filePathCallback = callback
                    val mimes = mimesFor(params.acceptTypes)
                    /* A document provider reports text formats inconsistently: the
                       same .md file can come back as text/markdown, text/x-markdown
                       or application/octet-stream. Filtering on a list of text MIME
                       types therefore greys those files out in the picker, so only
                       apply a filter when the page asks for one narrow family
                       (Settings imports a .json). Everything else shows every file,
                       and the app explains what it can read. */
                    val narrow = mimes.isNotEmpty() && mimes.size <= 3
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = if (narrow) mimes.first() else "*/*"
                        if (narrow) putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
                        if (params.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        }
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    return try {
                        fileChooser.launch(intent)
                        true
                    } catch (e: ActivityNotFoundException) {
                        filePathCallback = null
                        callback.onReceiveValue(null)
                        false
                    }
                }

                override fun onPermissionRequest(request: PermissionRequest) {
                    request.deny()
                }

                override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                    Log.d(TAG, message.message() + " (" + message.lineNumber() + ")")
                    return true
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val url = request.url
                    if (url.host == "appassets.androidplatform.net") return false
                    openExternal(url)
                    return true
                }

                override fun onPageFinished(view: WebView, url: String) {
                    hideSplash()
                }

                override fun onRenderProcessGone(
                    view: WebView,
                    detail: android.webkit.RenderProcessGoneDetail
                ): Boolean {
                    Log.e(TAG, "WebView renderer gone")
                    recreate()
                    return true
                }
            }
            addJavascriptInterface(NativeBridge(this@MainActivity), "FinalCheck")
            loadUrl(startUrl)
        }

        val root = FrameLayout(this).apply {
            setBackgroundColor(0xFF07080C.toInt())
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            addView(
                webView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }
        splash = ImageView(this).apply {
            setImageResource(R.drawable.splash_logo)
            scaleType = ImageView.ScaleType.FIT_CENTER
            alpha = 1f
        }
        val size = (120 * resources.displayMetrics.density).toInt()
        root.addView(
            splash,
            FrameLayout.LayoutParams(size, size, Gravity.CENTER)
        )
        setContentView(root)

        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "(function(){try{return !!(window.FinalCheckBack && window.FinalCheckBack())}catch(e){return false}})()"
                ) { handled ->
                    if (handled == "true") return@evaluateJavascript
                    if (webView.canGoBack()) webView.goBack() else finish()
                }
            }
        })

        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
    }

    private var splash: ImageView? = null

    private fun hideSplash() {
        val view = splash ?: return
        splash = null
        view.animate().alpha(0f).setDuration(220).withEndAction {
            (view.parent as? ViewGroup)?.removeView(view)
        }.start()
    }

    /* ---------- native work called from the web layer ---------- */

    fun shareBase64(base64: String, name: String, mime: String) {
        val bytes = decode(base64)
        val file = cacheFile(name, bytes)
        runOnUiThread {
            val uri = FileProvider.getUriForFile(this, "$packageName.fileprovider", file)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = mime.ifEmpty { "application/pdf" }
                putExtra(Intent.EXTRA_STREAM, uri)
                putExtra(Intent.EXTRA_TITLE, name)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            try {
                startActivity(Intent.createChooser(send, "Share " + name))
            } catch (e: Exception) {
                toast("Sharing is not available on this device")
            }
        }
    }

    fun saveBase64(base64: String, name: String, mime: String) {
        val bytes = decode(base64)
        runOnUiThread {
            pendingSaveBytes = bytes
            pendingSaveName = name
            val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = mime.ifEmpty { "application/pdf" }
                putExtra(Intent.EXTRA_TITLE, name)
            }
            try {
                createDocument.launch(intent)
            } catch (e: Exception) {
                pendingSaveBytes = null
                toast("Saving is not available on this device")
            }
        }
    }

    fun openExternal(uri: Uri) {
        if (uri.scheme != "http" && uri.scheme != "https") return
        runOnUiThread {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            } catch (e: ActivityNotFoundException) {
                toast("No app can open that link")
            }
        }
    }

    fun haptic(kind: String) {
        try {
            val vibrator = getSystemService(Vibrator::class.java) ?: return
            if (!vibrator.hasVibrator()) return
            val millis = if (kind == "ok") 22L else 10L
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(
                    VibrationEffect.createOneShot(millis, VibrationEffect.DEFAULT_AMPLITUDE)
                )
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(millis)
            }
        } catch (e: Exception) {
            // haptics are a nicety, never a failure
        }
    }

    fun toast(message: String) {
        runOnUiThread { Toast.makeText(this, message, Toast.LENGTH_SHORT).show() }
    }

    private fun decode(base64: String): ByteArray = Base64.decode(base64, Base64.DEFAULT)

    private fun cacheFile(name: String, bytes: ByteArray): File {
        val dir = File(cacheDir, "shared").apply { mkdirs() }
        val safe = name.replace(Regex("[^A-Za-z0-9 ._()-]"), "_").take(80)
            .ifBlank { "FinalCheck.pdf" }
        val file = File(dir, safe)
        file.writeBytes(bytes)
        return file
    }

    companion object {
        private const val TAG = "FinalCheck"
    }
}
