package com.keyown.hoascrm

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class FollowUpSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : CoroutineWorker(appContext, workerParams) {

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    override suspend fun doWork(): Result {
        val prefs = PrefsManager(applicationContext)
        val agentName = prefs.getAgentName().trim()
        val agentRole = prefs.getAgentRole().trim()
        if (agentName.isBlank()) return Result.success()

        return try {
            val encodedName = URLEncoder.encode(agentName, "UTF-8")
            val encodedRole = URLEncoder.encode(agentRole, "UTF-8")
            val url = "${BuildConfig.CRM_BASE_URL}/api/followups/agent?agentName=$encodedName&role=$encodedRole"

            val req = Request.Builder().url(url).get().build()
            val resp = httpClient.newCall(req).execute()
            val bodyStr = resp.body?.string() ?: "{}"
            val ok = resp.isSuccessful
            resp.close()

            if (!ok) {
                return Result.retry()
            }

            val json = JSONObject(bodyStr)
            if (json.optBoolean("success", false)) {
                val reminders = json.optJSONArray("reminders")
                if (reminders != null) {
                    FollowUpReminderScheduler.syncFromJson(applicationContext, reminders.toString())
                }
            }
            Result.success()
        } catch (_: Exception) {
            Result.retry()
        }
    }
}
