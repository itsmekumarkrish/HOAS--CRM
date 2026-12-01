# Keep WebView JavascriptInterface methods
-keepclassmembers class com.keyown.hoascrm.MainActivity$HoasAndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
