package com.keyown.hoascrm

import android.content.Context
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Sends lightweight live presence updates ("online", "calling", "offline")
 * to POST /api/users/presence on a background thread.
 */
object PresenceReporter {
    private val executor = Executors.newSingleThreadExecutor()
    private val client = CrmHttpClient.attachCrmHeaders(
        OkHttpClient.Builder()
            .connectTimeout(4, TimeUnit.SECONDS)
            .writeTimeout(4, TimeUnit.SECONDS)
            .readTimeout(4, TimeUnit.SECONDS)
    ).build()
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    fun report(context: Context, status: String, onComplete: (() -> Unit)? = null) {
        val prefs = PrefsManager(context)
        if (!prefs.hasValidAgentSession()) {
            onComplete?.invoke()
            return
        }
        val agentId = prefs.getAgentId()
        val token = prefs.getAgentToken()
        val bgSyncStatus = SimResolver.computeBgSyncStatus(context)
        val locationStatus = FieldLocationHelper.evaluateLocationStatus(context)

        executor.execute {
            try {
                val payload = JSONObject().apply {
                    put("id", agentId)
                    put("liveStatus", status)
                    put("bgSyncStatus", bgSyncStatus)
                    put("locationStatus", locationStatus)
                }
                val builder = Request.Builder()
                    .url("${BuildConfig.CRM_BASE_URL}/api/users/presence")
                    .post(payload.toString().toRequestBody(jsonType))
                if (token.isNotBlank()) {
                    builder.addHeader("Authorization", "Bearer $token")
                }
                val resp = client.newCall(builder.build()).execute()
                val respStr = resp.body?.string() ?: "{}"
                resp.close()

                val json = JSONObject(respStr)
                if (json.has("fieldTrackNow")) {
                    prefs.setTrackFastLive(json.optBoolean("fieldTrackNow", false))
                }
                if (json.has("shouldTrackLocation")) {
                    val track = json.optBoolean("shouldTrackLocation", false)
                    prefs.setShouldTrackLocation(track)
                    if (track) {
                        FieldLocationService.start(context)
                    } else {
                        FieldLocationService.stop(context)
                    }
                }
            } catch (_: Exception) {
                // Ignore transient offline failures; next heartbeat syncs state
            } finally {
                onComplete?.invoke()
            }
        }
    }

    fun reportBackgroundHealth(context: Context) {
        val prefs = PrefsManager(context)
        val phoneState = prefs.getLastPhoneState()
        val status = when {
            phoneState == "OFFHOOK" -> "calling"
            prefs.isAppForeground() -> "online"
            else -> "offline"
        }
        report(context, status)
    }
}
