package com.finalcheck.app

import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * The only bridge between the app's JavaScript and Android.
 *
 * Each async method takes a callback id. The result comes back by calling
 * window.__fcCb(id, ok, payload) defined in native.js.
 */
class NativeBridge(
    private val activity: MainActivity,
    private val webView: WebView
) {

    @JavascriptInterface
    fun isNative(): Boolean = true

    @JavascriptInterface
    fun version(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun haptic(kind: String) {
        activity.runOnUiThread {
            try {
                val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    (activity.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    activity.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                }
                if (vibrator == null || !vibrator.hasVibrator()) return@runOnUiThread
                when {
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.O -> {
                        val pattern = if (kind == "ok") longArrayOf(0, 14, 45, 18) else longArrayOf(0, 12)
                        vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
                    }
                    else -> {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(if (kind == "ok") 30 else 12)
                    }
                }
            } catch (e: Exception) {
                // Haptics are a nicety; never fail the action because of them.
            }
        }
    }

    @JavascriptInterface
    fun openUrl(url: String, title: String) {
        val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return
        activity.runOnUiThread { activity.openExternally(uri) }
    }

    @JavascriptInterface
    fun exitApp() {
        activity.runOnUiThread { activity.finishAndRemoveTask() }
    }

    @JavascriptInterface
    fun saveFile(name: String, data: String, mime: String, cbId: String) {
        Thread {
            try {
                val bytes = Base64.decode(data, Base64.DEFAULT)
                val path = writeToDocuments(safeName(name), mime, bytes)
                reply(cbId, true, path)
            } catch (e: Exception) {
                reply(cbId, false, e.message ?: "Could not save the file")
            }
        }.start()
    }

    @JavascriptInterface
    fun shareFile(name: String, data: String, mime: String, cbId: String) {
        Thread {
            try {
                val bytes = Base64.decode(data, Base64.DEFAULT)
                val dir = File(activity.cacheDir, "shared").apply { mkdirs() }
                val file = File(dir, safeName(name))
                file.writeBytes(bytes)
                val uri = FileProvider.getUriForFile(activity, activity.packageName + ".files", file)
                val send = Intent(Intent.ACTION_SEND).apply {
                    type = mime.ifBlank { "application/pdf" }
                    putExtra(Intent.EXTRA_STREAM, uri)
                    putExtra(Intent.EXTRA_SUBJECT, safeName(name))
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                activity.runOnUiThread {
                    val chooser = Intent.createChooser(send, "Share " + safeName(name))
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    activity.startActivity(chooser)
                }
                reply(cbId, true, uri.toString())
            } catch (e: Exception) {
                reply(cbId, false, e.message ?: "Could not share the file")
            }
        }.start()
    }

    /** Used only by the optional research tools, so the page never needs CORS. */
    @JavascriptInterface
    fun httpGet(url: String, headersJson: String, cbId: String) {
        Thread {
            var conn: HttpURLConnection? = null
            try {
                val connection = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 20000
                    readTimeout = 40000
                    instanceFollowRedirects = true
                    requestMethod = "GET"
                    setRequestProperty("Accept", "application/json")
                }
                conn = connection
                runCatching {
                    val headers = JSONObject(headersJson)
                    for (key in headers.keys()) connection.setRequestProperty(key, headers.optString(key))
                }
                val status = connection.responseCode
                val stream = if (status in 200..299) connection.inputStream else (connection.errorStream ?: connection.inputStream)
                val bytes = stream.use { it.readBytes() }
                val contentType = connection.contentType ?: ""
                val text = if (contentType.contains("json", true)) String(bytes, Charsets.UTF_8) else ""
                val out = JSONObject()
                    .put("status", status)
                    .put("body", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    .put("text", text)
                reply(cbId, true, out.toString())
            } catch (e: Exception) {
                reply(cbId, false, e.message ?: "Could not reach the service")
            } finally {
                conn?.disconnect()
            }
        }.start()
    }

    /** Downloads folder on modern Android; the app's own documents folder on older phones. */
    private fun writeToDocuments(name: String, mime: String, bytes: ByteArray): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, name)
                put(MediaStore.Downloads.MIME_TYPE, mime.ifBlank { "application/pdf" })
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/FinalCheck")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val resolver = activity.contentResolver
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("The Downloads folder is not available")
            resolver.openOutputStream(uri)?.use { it.write(bytes) }
                ?: throw IllegalStateException("Could not write the file")
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            return "Download/FinalCheck/" + name
        }
        val dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS) ?: File(activity.filesDir, "documents")
        dir.mkdirs()
        val file = File(dir, name)
        file.writeBytes(bytes)
        return file.absolutePath
    }

    private fun safeName(name: String): String {
        val cleaned = name.replace(Regex("[^A-Za-z0-9 ._()-]"), "").replace(Regex("\\s+"), " ").trim()
        return cleaned.take(80).ifBlank { "FinalCheck.pdf" }
    }

    private fun reply(id: String, ok: Boolean, payload: String) {
        val js = "window.__fcCb(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(payload) + ")"
        webView.post { webView.evaluateJavascript(js, null) }
    }
}
