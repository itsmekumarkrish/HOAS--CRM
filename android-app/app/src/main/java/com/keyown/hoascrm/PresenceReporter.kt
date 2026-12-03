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
    private val client = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .writeTimeout(8, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .build()
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    fun report(context: Context, status: String) {
        val prefs = PrefsManager(context)
        if (!prefs.hasValidAgentSession()) return
        val agentId = prefs.getAgentId()

        executor.execute {
            try {
                val payload = JSONObject().apply {
                    put("id", agentId)
                    put("liveStatus", status)
                }
                val request = Request.Builder()
                    .url("${BuildConfig.CRM_BASE_URL}/api/users/presence")
                    .post(payload.toString().toRequestBody(jsonType))
                    .build()
                client.newCall(request).execute().close()
            } catch (_: Exception) {
                // Ignore transient offline failures; next heartbeat syncs state
            }
        }
    }
}
