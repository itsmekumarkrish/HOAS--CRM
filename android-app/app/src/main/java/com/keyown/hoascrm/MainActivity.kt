package com.keyown.hoascrm

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var splashOverlay: View? = null
    private var isPageLoaded = false
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pendingAudioPermissionRequest: PermissionRequest? = null
    private var pendingShopPhotoFile: File? = null
    private val mediaExecutor = Executors.newSingleThreadExecutor()

    private val audioPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val req = pendingAudioPermissionRequest
        pendingAudioPermissionRequest = null
        if (req != null) {
            if (granted) {
                req.grant(req.resources)
            } else {
                req.deny()
            }
        }
    }

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            launchNativeShopCamera()
        } else {
            deliverShopCameraError("Camera permission is required to capture shop visit selfie.")
        }
    }

    private val shopCameraLauncher = registerForActivityResult(
        ActivityResultContracts.TakePicture()
    ) { saved ->
        val capturedFile = pendingShopPhotoFile
        pendingShopPhotoFile = null
        if (!saved || capturedFile == null || !capturedFile.exists()) {
            deliverShopCameraError("Camera capture cancelled.")
            return@registerForActivityResult
        }
        processCapturedShopSelfie(capturedFile)
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = fileUploadCallback
        fileUploadCallback = null
        if (callback == null) return@registerForActivityResult
        var uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        if (uris == null && result.resultCode == RESULT_OK) {
            val single = result.data?.data
            if (single != null) {
                uris = arrayOf(single)
            } else {
                val clip = result.data?.clipData
                if (clip != null && clip.itemCount > 0) {
                    uris = Array(clip.itemCount) { i -> clip.getItemAt(i).uri }
                }
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            enqueueAndroidDownload(
                url = url,
                contentDisposition = contentDisposition,
                mimeType = mimeType,
                userAgent = userAgent
            )
        }
        callback.onReceiveValue(uris)
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { /* Permissions recorded by OS */ }

    private val callSyncedReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != RecordingSyncWorker.ACTION_CALL_SYNCED) return
            deliverPendingPostCallIfReady()
            if (isPageLoaded) {
                webView.post {
                    webView.evaluateJavascript(
                        "window.hoasCheckAppUpdate && window.hoasCheckAppUpdate();",
                        null
                    )
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        if (BuildConfig.SHOW_BRAND_SPLASH) {
            val root = FrameLayout(this)
            root.addView(
                webView,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )
            val overlay = createBrandSplashOverlay()
            splashOverlay = overlay
            root.addView(
                overlay,
                FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )
            setContentView(root)
            Handler(Looper.getMainLooper()).postDelayed({ dismissBrandSplash() }, 4500L)
        } else {
            setContentView(webView)
        }

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            cacheMode = WebSettings.LOAD_NO_CACHE
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            userAgentString = "$userAgentString HoasAndroidApp/${BuildConfig.VERSION_NAME}"
        }
        webView.clearCache(true)

        webView.addJavascriptInterface(HoasAndroidBridge(this), "HoasAndroidBridge")

        val appHost = Uri.parse(BuildConfig.CRM_BASE_URL).host
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val url = uri.toString()
                val scheme = uri.scheme?.lowercase() ?: ""
                val isAppHost = (scheme == "https" || scheme == "http") &&
                    (uri.host.isNullOrBlank() || uri.host.equals(appHost, ignoreCase = true))
                if (isAppHost) {
                    return false
                }
                if (
                    url.startsWith("tel:") ||
                    url.startsWith("sms:") ||
                    url.startsWith("mailto:") ||
                    url.contains("wa.me") ||
                    scheme == "https" ||
                    scheme == "http"
                ) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {
                        // Ignore when no handler app exists on device
                    }
                    return true
                }
                return false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                isPageLoaded = true
                dismissBrandSplash()
                deliverPendingPostCallIfReady()
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame != true || view == null) return
                val retryUrl = BuildConfig.CRM_BASE_URL
                val safeHtml = """
                    <!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"/>
                    <style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f1f5f9;font-family:-apple-system,sans-serif;padding:20px}
                    .card{background:#fff;border:1px solid #e2e8f0;border-radius:20px;padding:24px;max-width:340px;text-align:center;box-shadow:0 12px 30px rgba(15,23,42,.08)}
                    h2{margin:0 0 8px;font-size:17px;color:#0f172a}p{margin:0 0 18px;font-size:13px;color:#475569;line-height:1.5}
                    button{background:#2563eb;color:#fff;border:0;border-radius:12px;padding:11px 20px;font-size:13px;font-weight:700}</style></head>
                    <body><div class="card"><h2>Connection Interrupted</h2>
                    <p>Could not load the CRM page cleanly. Check mobile data/Wi-Fi and tap Retry.</p>
                    <button onclick="window.location.replace('$retryUrl')">Retry CRM</button></div></body></html>
                """.trimIndent()
                view.loadDataWithBaseURL(retryUrl, safeHtml, "text/html", "UTF-8", null)
            }

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                recreate()
                return true
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest?) {
                if (request == null) return
                val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                if (!wantsAudio) {
                    request.deny()
                    return
                }
                if (ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.RECORD_AUDIO
                    ) == PackageManager.PERMISSION_GRANTED
                ) {
                    request.grant(request.resources)
                } else {
                    pendingAudioPermissionRequest?.deny()
                    pendingAudioPermissionRequest = request
                    audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                fileUploadCallback?.onReceiveValue(null)
                fileUploadCallback = filePathCallback
                val normalizedMimes = (fileChooserParams?.acceptTypes ?: emptyArray())
                    .flatMap { it.split(',') }
                    .map { it.trim().lowercase() }
                    .filter { it.isNotBlank() }
                    .map { token ->
                        when {
                            token == ".pdf" || token == "application/pdf" -> "application/pdf"
                            token.startsWith("image/") -> token
                            token == ".jpg" || token == ".jpeg" -> "image/jpeg"
                            token == ".png" -> "image/png"
                            token == ".webp" -> "image/webp"
                            token.startsWith("audio/") -> token
                            token == ".mp3" || token == ".m4a" || token == ".wav" || token == ".ogg" || token == ".aac" -> "audio/*"
                            token.contains('/') -> token
                            else -> "*/*"
                        }
                    }
                    .distinct()
                val baseIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    if (normalizedMimes.size == 1 && normalizedMimes[0] != "*/*") {
                        type = normalizedMimes[0]
                    } else if (normalizedMimes.size > 1 && !normalizedMimes.contains("*/*")) {
                        type = "*/*"
                        putExtra(Intent.EXTRA_MIME_TYPES, normalizedMimes.toTypedArray())
                    } else {
                        type = "*/*"
                    }
                }
                return try {
                    fileChooserLauncher.launch(Intent.createChooser(baseIntent, "Select File"))
                    true
                } catch (_: Exception) {
                    try {
                        fileChooserLauncher.launch(baseIntent)
                        true
                    } catch (_: Exception) {
                        fileUploadCallback?.onReceiveValue(null)
                        fileUploadCallback = null
                        false
                    }
                }
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            enqueueAndroidDownload(
                url = url,
                contentDisposition = contentDisposition,
                mimeType = mimeType,
                userAgent = userAgent
            )
        }

        val filter = IntentFilter(RecordingSyncWorker.ACTION_CALL_SYNCED)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(callSyncedReceiver, filter, RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(callSyncedReceiver, filter)
        }

        requestRequiredPermissions()
        FollowUpReminderScheduler.ensurePeriodicSync(this)
        if (PrefsManager(this).hasValidAgentSession()) {
            RecordingSyncWorker.ensurePeriodicSync(this)
            CallSyncService.start(this)
        }
        val initialTab = intent?.getStringExtra("tab")?.takeIf { it.isNotBlank() }
        val startUrl = if (initialTab != null) {
            "${BuildConfig.CRM_BASE_URL}/?tab=$initialTab"
        } else {
            BuildConfig.CRM_BASE_URL
        }
        webView.loadUrl(startUrl, CrmHttpClient.webViewExtraHeaders())
    }

    override fun onStart() {
        super.onStart()
        val prefs = PrefsManager(this)
        prefs.setAppForeground(true)
        val phoneState = prefs.getLastPhoneState()
        PresenceReporter.report(
            this,
            if (phoneState == "OFFHOOK") "calling" else "online"
        )
    }

    override fun onResume() {
        super.onResume()
        val resumePrefs = PrefsManager(this)
        if (resumePrefs.hasValidAgentSession()) {
            if (resumePrefs.isCallSyncEnabled()) {
                CallSyncService.start(this)
                RecordingSyncWorker.ensurePeriodicSync(this)
                RecordingSyncWorker.enqueueCatchUpSync(this)
            } else {
                CallSyncService.stop(this)
                RecordingSyncWorker.cancelAll(this)
            }
            FollowUpReminderScheduler.triggerImmediateSync(this)
        }
        deliverPendingPostCallIfReady()
        if (isPageLoaded) {
            webView.post {
                webView.evaluateJavascript(
                    "window.hoasCheckAppUpdate && window.hoasCheckAppUpdate();",
                    null
                )
            }
        }
    }

    override fun onStop() {
        super.onStop()
        val prefs = PrefsManager(this)
        prefs.setAppForeground(false)
        val phoneState = prefs.getLastPhoneState()
        if (phoneState != "OFFHOOK" && phoneState != "RINGING") {
            PresenceReporter.report(this, "offline")
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val requestedTab = intent.getStringExtra("tab")?.takeIf { it.isNotBlank() }
        if (requestedTab != null) {
            webView.loadUrl(
                "${BuildConfig.CRM_BASE_URL}/?tab=$requestedTab",
                CrmHttpClient.webViewExtraHeaders()
            )
        }
        deliverPendingPostCallIfReady()
    }

    override fun onDestroy() {
        unregisterReceiver(callSyncedReceiver)
        super.onDestroy()
    }

    private fun deliverPendingPostCallIfReady() {
        if (!isPageLoaded) return
        val prefs = PrefsManager(this)
        val payload = prefs.getPendingPostCallJson() ?: return
        val js = "(function(){ if (typeof window.onHoasNativeCallEnded === 'function') { window.onHoasNativeCallEnded($payload); return 'delivered'; } return 'pending'; })();"
        webView.post {
            webView.evaluateJavascript(js) { result ->
                if (result?.contains("delivered") == true) {
                    prefs.clearPendingPostCallJson()
                }
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            enqueueAndroidDownload(
                url = url,
                contentDisposition = contentDisposition,
                mimeType = mimeType,
                userAgent = userAgent
            )
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (webView.canGoBack()) {
            webView.goBack()
        } else {
            @Suppress("DEPRECATION")
            super.onBackPressed()
        }
    }

    private fun requestRequiredPermissions() {
        val needed = mutableListOf(
            Manifest.permission.READ_PHONE_STATE,
            Manifest.permission.READ_PHONE_NUMBERS,
            Manifest.permission.READ_CALL_LOG,
            Manifest.permission.CALL_PHONE,
            Manifest.permission.ACCESS_FINE_LOCATION,
            Manifest.permission.ACCESS_COARSE_LOCATION,
            Manifest.permission.CAMERA
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            needed.add(Manifest.permission.READ_MEDIA_AUDIO)
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            needed.add(Manifest.permission.READ_EXTERNAL_STORAGE)
        }

        val missing = needed.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isNotEmpty()) {
            permissionLauncher.launch(missing.toTypedArray())
        }
    }

    inner class HoasAndroidBridge(private val context: Context) {
        @JavascriptInterface
        fun isAndroidApp(): Boolean = true

        @JavascriptInterface
        fun getAppVersion(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun hasNotificationPermission(): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
            } else {
                true
            }
        }

        @JavascriptInterface
        fun openNotificationSettings() {
            val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            try {
                context.startActivity(intent)
            } catch (_: Exception) {
                // Ignore if device lacks settings handler
            }
        }

        @JavascriptInterface
        fun syncCallsNow() {
            if (!PrefsManager(context).isCallSyncEnabled()) return
            RecordingSyncWorker.enqueueCatchUpSync(context)
        }

        @JavascriptInterface
        fun setCallSyncEnabled(enabled: Boolean) {
            val prefs = PrefsManager(context)
            prefs.setCallSyncEnabled(enabled)
            if (!enabled) {
                prefs.clearPendingPostCallJson()
                CallSyncService.stop(context)
                RecordingSyncWorker.cancelAll(context)
            } else if (prefs.hasValidAgentSession()) {
                activateBackgroundSyncIfReady(prefs)
            }
        }

        private fun activateBackgroundSyncIfReady(prefs: PrefsManager) {
            if (!prefs.hasValidAgentSession()) return
            FollowUpReminderScheduler.triggerImmediateSync(context)
            if (!prefs.isCallSyncEnabled()) {
                CallSyncService.stop(context)
                RecordingSyncWorker.cancelAll(context)
                return
            }
            CallSyncService.start(context)
            RecordingSyncWorker.ensurePeriodicSync(context)
            RecordingSyncWorker.enqueueCatchUpSync(context)
            if (
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                !SimResolver.isIgnoringBatteryOptimizations(context) &&
                !prefs.hasPromptedBatteryOptimization()
            ) {
                prefs.setPromptedBatteryOptimization()
                requestIgnoreBatteryOptimizations()
            }
        }

        @JavascriptInterface
        fun setAgentSession(agentId: String, agentName: String) {
            val prefs = PrefsManager(context)
            prefs.setAgentSession(agentId, agentName)
            activateBackgroundSyncIfReady(prefs)
        }

        @JavascriptInterface
        fun setAgentSessionWithToken(agentId: String, agentName: String, token: String) {
            val prefs = PrefsManager(context)
            prefs.setAgentSessionWithToken(agentId, agentName, token)
            activateBackgroundSyncIfReady(prefs)
        }

        @JavascriptInterface
        fun setAgentSessionWithConfig(
            agentId: String,
            agentName: String,
            token: String,
            companyPhone: String,
            workSimSlot: Int
        ) {
            val prefs = PrefsManager(context)
            prefs.setAgentSessionWithConfig(agentId, agentName, token, companyPhone, workSimSlot)
            activateBackgroundSyncIfReady(prefs)
        }

        @JavascriptInterface
        fun clearAgentSession() {
            PrefsManager(context).clearAgentSession()
            CallSyncService.stop(context)
            FieldLocationService.stop(context)
        }

        @JavascriptInterface
        fun captureShopVisitPhoto() {
            runOnUiThread {
                if (ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.CAMERA
                    ) != PackageManager.PERMISSION_GRANTED
                ) {
                    cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    return@runOnUiThread
                }
                launchNativeShopCamera()
            }
        }

        @JavascriptInterface
        fun openLocationSettings() {
            val intent = Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            try {
                context.startActivity(intent)
            } catch (_: Exception) {
                openAppSettings()
            }
        }

        @JavascriptInterface
        fun isIgnoringBatteryOptimizations(): Boolean =
            SimResolver.isIgnoringBatteryOptimizations(context)

        @JavascriptInterface
        fun isBackgroundSyncRunning(): Boolean = CallSyncService.isRunning

        @JavascriptInterface
        fun requestIgnoreBatteryOptimizations() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val directIntent = Intent(
                    Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:${context.packageName}")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                try {
                    context.startActivity(directIntent)
                    return
                } catch (_: Exception) {
                    // Fallback to general battery optimization settings
                }
                try {
                    context.startActivity(
                        Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                    )
                    return
                } catch (_: Exception) {
                    // Fallback to app details
                }
            }
            openAppSettings()
        }

        @JavascriptInterface
        fun getDeviceSimInfo(): String {
            return SimResolver.buildDeviceSimInfoJson(context, PrefsManager(context))
        }

        @JavascriptInterface
        fun openAppSettings() {
            val intent = Intent(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", context.packageName, null)
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            try {
                context.startActivity(intent)
            } catch (_: Exception) {
                // Ignore when settings screen is unavailable
            }
        }

        @JavascriptInterface
        fun openAllFilesSettings() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val perAppIntent = Intent(
                    Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:${context.packageName}")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                try {
                    context.startActivity(perAppIntent)
                    return
                } catch (_: Exception) {
                    // Fallback below
                }
                try {
                    context.startActivity(
                        Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                    )
                    return
                } catch (_: Exception) {
                    // Fallback to App Details
                }
            }
            openAppSettings()
        }

        @JavascriptInterface
        fun setAgentRole(role: String) {
            PrefsManager(context).setAgentRole(role)
            FollowUpReminderScheduler.ensurePeriodicSync(context)
        }

        @JavascriptInterface
        fun syncFollowUpReminders(remindersJson: String) {
            FollowUpReminderScheduler.syncFromJson(context, remindersJson)
        }

        @JavascriptInterface
        fun showTestReminder() {
            FollowUpReminderScheduler.showTestNotification(context)
        }

        @JavascriptInterface
        fun downloadFile(url: String, fileName: String) {
            runOnUiThread {
                enqueueAndroidDownload(
                    url = url,
                    explicitFileName = fileName,
                    contentDisposition = null,
                    mimeType = null,
                    userAgent = webView.settings.userAgentString
                )
            }
        }

        @JavascriptInterface
        fun dialNumber(phone: String) {
            val clean = phone.replace(Regex("[^0-9+]"), "")
            if (clean.isBlank()) return
            val intent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$clean")).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            try {
                context.startActivity(intent)
            } catch (_: Exception) {
                // Ignore when no dialer app exists
            }
        }
    }

    private fun enqueueAndroidDownload(
        url: String?,
        explicitFileName: String? = null,
        contentDisposition: String? = null,
        mimeType: String? = null,
        userAgent: String? = null
    ) {
        val rawUrl = url?.trim() ?: return
        if (!rawUrl.startsWith("http://", ignoreCase = true) &&
            !rawUrl.startsWith("https://", ignoreCase = true)
        ) {
            Toast.makeText(this, "Unsupported download link.", Toast.LENGTH_SHORT).show()
            return
        }
        try {
            val guessed = URLUtil.guessFileName(rawUrl, contentDisposition, mimeType)
            val cleanName = (explicitFileName?.trim()?.takeIf { it.isNotEmpty() } ?: guessed)
                .replace(Regex("[^a-zA-Z0-9._-]"), "_")
            val request = DownloadManager.Request(Uri.parse(rawUrl)).apply {
                setTitle(cleanName)
                setDescription("Downloading $cleanName")
                if (!mimeType.isNullOrBlank()) {
                    setMimeType(mimeType)
                }
                val cookies = CookieManager.getInstance().getCookie(rawUrl)
                if (!cookies.isNullOrBlank()) {
                    addRequestHeader("Cookie", cookies)
                }
                if (!userAgent.isNullOrBlank()) {
                    addRequestHeader("User-Agent", userAgent)
                }
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, cleanName)
                setAllowedOverMetered(true)
                setAllowedOverRoaming(true)
            }
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            dm.enqueue(request)
            Toast.makeText(this, "Downloading $cleanName...", Toast.LENGTH_SHORT).show()
        } catch (_: Exception) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(rawUrl)))
            } catch (_: Exception) {
                Toast.makeText(this, "Unable to start download.", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun launchNativeShopCamera() {
        try {
            val dir = File(cacheDir, "shop_selfies").apply { mkdirs() }
            val outFile = File(dir, "selfie_${System.currentTimeMillis()}.jpg")
            pendingShopPhotoFile = outFile
            val uri = FileProvider.getUriForFile(
                this,
                "${BuildConfig.APPLICATION_ID}.fileprovider",
                outFile
            )
            shopCameraLauncher.launch(uri)
        } catch (_: Exception) {
            pendingShopPhotoFile = null
            deliverShopCameraError("Unable to open device camera.")
        }
    }

    private fun processCapturedShopSelfie(file: File) {
        mediaExecutor.execute {
            try {
                val decoded = BitmapFactory.decodeFile(file.absolutePath)
                if (decoded == null) {
                    deliverShopCameraError("Failed to read camera image.")
                    return@execute
                }
                val maxDim = 1080
                val scale = minOf(1.0, maxDim.toDouble() / maxOf(decoded.width, decoded.height).toDouble())
                val targetW = maxOf(1, (decoded.width * scale).toInt())
                val targetH = maxOf(1, (decoded.height * scale).toInt())
                val scaled = if (scale < 1.0) {
                    Bitmap.createScaledBitmap(decoded, targetW, targetH, true)
                } else {
                    decoded
                }
                val baos = ByteArrayOutputStream()
                scaled.compress(Bitmap.CompressFormat.JPEG, 78, baos)
                if (scaled !== decoded) scaled.recycle()
                decoded.recycle()
                runCatching { file.delete() }

                val b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP)
                val loc = FieldLocationHelper.captureFreshLocation(this)
                if (loc == null) {
                    deliverShopCameraError("GPS location is OFF or unavailable. Turn on phone Location and retake.")
                    return@execute
                }
                val isMock = FieldLocationHelper.isLocationMocked(loc)
                val isoNow = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
                    timeZone = java.util.TimeZone.getTimeZone("UTC")
                }.format(Date())

                val json = JSONObject().apply {
                    put("ok", true)
                    put("base64", b64)
                    put("mimeType", "image/jpeg")
                    put("lat", loc.latitude)
                    put("lng", loc.longitude)
                    if (loc.hasAccuracy()) put("accuracyM", loc.accuracy.toInt())
                    put("isMock", isMock)
                    put("capturedAt", isoNow)
                }
                deliverShopCameraResult(json)
            } catch (_: Exception) {
                deliverShopCameraError("Failed processing selfie photo.")
            }
        }
    }

    private fun deliverShopCameraError(message: String) {
        val json = JSONObject().apply {
            put("ok", false)
            put("error", message)
        }
        deliverShopCameraResult(json)
    }

    private fun createBrandSplashOverlay(): View {
        val density = resources.displayMetrics.density
        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.parseColor("#0B1B3D"))
            setPadding((24 * density).toInt(), (24 * density).toInt(), (24 * density).toInt(), (24 * density).toInt())
            isClickable = true
            isFocusable = true
        }

        val splashResId = resources.getIdentifier("splash_logo", "drawable", packageName)
        val logoView = ImageView(this).apply {
            if (splashResId != 0) {
                setImageResource(splashResId)
            } else {
                setImageResource(R.mipmap.ic_launcher)
            }
            scaleType = ImageView.ScaleType.FIT_CENTER
            val sizePx = (160 * density).toInt()
            layoutParams = LinearLayout.LayoutParams(sizePx, sizePx)
        }
        container.addView(logoView)

        val titleView = TextView(this).apply {
            text = getString(R.string.app_name)
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT,
                ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply {
                topMargin = (18 * density).toInt()
            }
        }
        container.addView(titleView)

        val spinner = ProgressBar(this).apply {
            isIndeterminate = true
            layoutParams = LinearLayout.LayoutParams(
                (28 * density).toInt(),
                (28 * density).toInt()
            ).apply {
                topMargin = (16 * density).toInt()
            }
        }
        container.addView(spinner)

        return container
    }

    private fun dismissBrandSplash() {
        val overlay = splashOverlay ?: return
        splashOverlay = null
        overlay.animate()
            .alpha(0f)
            .setDuration(250L)
            .withEndAction {
                (overlay.parent as? ViewGroup)?.removeView(overlay)
            }
            .start()
    }

    private fun deliverShopCameraResult(json: JSONObject) {
        val payload = json.toString()
        runOnUiThread {
            if (isPageLoaded) {
                webView.evaluateJavascript(
                    "window.hoasOnShopPhotoCaptured && window.hoasOnShopPhotoCaptured($payload);",
                    null
                )
            }
        }
    }
}
