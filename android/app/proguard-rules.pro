# FinalCheck keeps its JavaScript interface reachable from the WebView.
-keepclassmembers class com.finalcheck.app.NativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.finalcheck.app.NativeBridge { *; }
