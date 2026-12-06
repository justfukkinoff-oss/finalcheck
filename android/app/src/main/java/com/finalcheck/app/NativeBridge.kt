package com.finalcheck.app

import android.net.Uri
import android.util.Base64
import android.util.Log
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * The only bridge between the web layer and Android. Every call is explicit and
 * narrow: share a finished file, save it through the system picker, open a link,
 * or tap a haptic. No file system paths are exposed to JavaScript.
 */
class NativeBridge(private val activity: MainActivity) {

    @JavascriptInterface
    fun isNative(): Boolean = true

    @JavascriptInterface
    fun platform(): String = "android"

    @JavascriptInterface
    fun version(): String = BuildConfig.VERSION_NAME

    @JavascriptInterface
    fun shareFile(base64: String, name: String, mime: String) {
        activity.shareBase64(base64, name, mime)
    }

    @JavascriptInterface
    fun saveFile(base64: String, name: String, mime: String) {
        activity.saveBase64(base64, name, mime)
    }

    @JavascriptInterface
    fun openUrl(url: String) {
        activity.openExternal(android.net.Uri.parse(url))
    }

    @JavascriptInterface
    fun haptic(kind: String) {
        activity.haptic(kind)
    }

    @JavascriptInterface
    fun toast(message: String) {
        activity.toast(message)
    }

    /**
     * The only network path in the app. The optional research tools call this with
     * the plain search words the user approved; nothing else uses it. Returns a
     * JSON string: {"status":200,"body":"..."} where body is UTF-8 text, or base64
     * when [binary] is true.
     */
    @JavascriptInterface
    fun httpRequest(method: String, url: String, headersJson: String, binary: Boolean): String {
        fun reply(status: Int, body: String, error: String? = null): String {
            val o = JSONObject()
            o.put("status", status)
            o.put("body", body)
            if (error != null) o.put("error", error)
            return o.toString()
        }
        val uri = Uri.parse(url)
        if (uri.scheme != "https" && uri.scheme != "http") return reply(0, "", "unsupported scheme")
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = if (method.equals("POST", true)) "POST" else "GET"
                connectTimeout = 15000
                readTimeout = 45000
                instanceFollowRedirects = true
                setRequestProperty("Accept", "application/json")
                try {
                    val h = JSONObject(headersJson)
                    for (key in h.keys()) {
                        val name = key.toString()
                        if (name.startsWith("X-") || name.equals("Authorization", true)) {
                            setRequestProperty(name, h.optString(name))
                        }
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "ignored bad headers", e)
                }
            }
            val code = conn.responseCode
            val stream = if (code >= 400) conn.errorStream else conn.inputStream
            val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
            val body = if (binary) Base64.encodeToString(bytes, Base64.NO_WRAP)
                       else String(bytes, Charsets.UTF_8)
            reply(code, body)
        } catch (e: Exception) {
            Log.w(TAG, "request failed: ${e.javaClass.simpleName}")
            reply(0, "", "network error")
        } finally {
            conn?.disconnect()
        }
    }

    private companion object {
        const val TAG = "FinalCheck"
    }
}
