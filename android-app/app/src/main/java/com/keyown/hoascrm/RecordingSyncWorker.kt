package com.keyown.hoascrm

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.CallLog
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/**
 * Reads the latest call from Android CallLog, attaches the matching OEM call recording,
 * uploads large audio directly to Vercel Blob (> 3.5MB) or via /api/calls/sync (<= 3.5MB),
 * saves the pending post-call payload, notifies MainActivity, and displays a quick notification.
 */
class RecordingSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(300, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val prefs = PrefsManager(applicationContext)
        val hasCallLogPerm = ContextCompat.checkSelfPermission(
            applicationContext,
            Manifest.permission.READ_CALL_LOG
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasCallLogPerm) {
            return@withContext Result.failure()
        }

        val callEndMs = inputData.getLong("callEndMs", System.currentTimeMillis())
        val callStartMs = inputData.getLong("callStartMs", callEndMs - 30_000L)

        var callLogId: String? = null
        var number = ""
        var cachedName = ""
        var callType = 2
        var durationSec = 0
        var callDateMs = callStartMs

        val projection = arrayOf(
            CallLog.Calls._ID,
            CallLog.Calls.NUMBER,
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.TYPE,
            CallLog.Calls.DURATION,
            CallLog.Calls.DATE
        )

        applicationContext.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection,
            null,
            null,
            "${CallLog.Calls.DATE} DESC"
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                callLogId = cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls._ID))
                number = cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)) ?: ""
                cachedName = cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.CACHED_NAME)) ?: ""
                callType = cursor.getInt(cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE))
                durationSec = cursor.getInt(cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION))
                callDateMs = cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DATE))
            }
        }

        if (callLogId == null || number.isBlank()) {
            return@withContext Result.success()
        }

        if (callLogId == prefs.getLastSyncedCallLogId()) {
            return@withContext Result.success()
        }

        val totalAttemptSec = ((callEndMs - callStartMs) / 1000L).toInt().coerceAtLeast(0)
        val ringDurationSec = if (durationSec == 0) {
            totalAttemptSec
        } else {
            (totalAttemptSec - durationSec).coerceAtLeast(0)
        }

        // Wait & retry up to 6 times (~15s total) on connected calls so long 10-20 min recordings finish flushing
        var matchedRecording: MatchedRecording? = null
        val maxAttempts = if (durationSec > 0) 6 else 1
        for (attempt in 0 until maxAttempts) {
            matchedRecording = RecordingFinder.findLatestRecording(
                applicationContext,
                callDateMs,
                callEndMs,
                number
            )
            if (matchedRecording != null) break
            if (attempt < maxAttempts - 1) kotlinx.coroutines.delay(2500L)
        }

        val agentId = prefs.getAgentId()
        val agentName = prefs.getAgentName()
        val deviceId = "${Build.MANUFACTURER}-${Build.MODEL}"
        val callId = "android-$callLogId"

        var tempCopyFile: File? = null
        try {
            val recording = matchedRecording
            val audioFileName = recording?.fileName ?: "call.m4a"
            val audioMime = recording?.mimeType ?: "audio/mp4"
            val audioFile: File? = if (recording == null) {
                null
            } else {
                val directFile = recording.directFile
                val recUri = recording.uri
                if (directFile != null && directFile.exists() && directFile.canRead()) {
                    directFile
                } else if (recUri != null) {
                    val tmp = File(applicationContext.cacheDir, recording.fileName)
                    applicationContext.contentResolver.openInputStream(recUri)?.use { input ->
                        tmp.outputStream().use { output -> input.copyTo(output) }
                    }
                    if (tmp.exists() && tmp.length() > 0L) {
                        tempCopyFile = tmp
                        tmp
                    } else {
                        null
                    }
                } else {
                    null
                }
            }

            // Try direct Vercel Blob streaming upload first (supports 10-20+ min / up to 100MB recordings)
            val directBlobUrl: String? =
                if (audioFile != null && audioFile.exists() && audioFile.length() > 0L) {
                    uploadAudioDirectToVercelBlob(
                        file = audioFile,
                        fileName = audioFileName,
                        mimeType = audioMime,
                        agentId = agentId,
                        callerNumber = number
                    )
                } else {
                    null
                }

            if (audioFile != null &&
                audioFile.length() > 3_500_000L &&
                directBlobUrl == null &&
                runAttemptCount < 2
            ) {
                return@withContext Result.retry()
            }

            val response = if (directBlobUrl != null || audioFile == null || audioFile.length() > 3_500_000L) {
                // Send compact JSON payload (no 4.5MB serverless bottleneck)
                val itemJson = JSONObject().apply {
                    put("id", callId)
                    put("number", number)
                    put("cachedName", cachedName)
                    put("type", callType)
                    put("duration", durationSec)
                    put("ringDuration", ringDurationSec)
                    put("date", callDateMs)
                    if (!directBlobUrl.isNullOrBlank()) {
                        put("recordingUrl", directBlobUrl)
                        put("hasRecording", true)
                    }
                }
                val batchBody = JSONObject().apply {
                    put("deviceId", deviceId)
                    put("agentId", agentId)
                    put("agentName", agentName)
                    put("batch", JSONArray().put(itemJson))
                }
                val jsonReq = Request.Builder()
                    .url("${BuildConfig.CRM_BASE_URL}/api/calls/sync")
                    .post(batchBody.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                    .build()
                httpClient.newCall(jsonReq).execute()
            } else {
                // Small recording (<= 3.5MB) direct fallback via /api/calls/sync multipart
                val multipart = MultipartBody.Builder().setType(MultipartBody.FORM)
                    .addFormDataPart("deviceId", deviceId)
                    .addFormDataPart("agentId", agentId)
                    .addFormDataPart("agentName", agentName)
                    .addFormDataPart("id", callId)
                    .addFormDataPart("number", number)
                    .addFormDataPart("cachedName", cachedName)
                    .addFormDataPart("type", callType.toString())
                    .addFormDataPart("duration", durationSec.toString())
                    .addFormDataPart("ringDuration", ringDurationSec.toString())
                    .addFormDataPart("date", callDateMs.toString())
                    .addFormDataPart(
                        "file",
                        audioFileName,
                        audioFile.asRequestBody(audioMime.toMediaTypeOrNull())
                    )
                    .build()

                val mpReq = Request.Builder()
                    .url("${BuildConfig.CRM_BASE_URL}/api/calls/sync")
                    .post(multipart)
                    .build()
                httpClient.newCall(mpReq).execute()
            }

            if (!response.isSuccessful) {
                response.close()
                return@withContext Result.retry()
            }

            val bodyStr = response.body?.string() ?: "{}"
            response.close()
            val json = JSONObject(bodyStr)
            val dataArr = json.optJSONArray("data")
            val syncedItem = if (dataArr != null && dataArr.length() > 0) dataArr.getJSONObject(0) else null
            val uploadedRecordingUrl = syncedItem?.optString("recordingUrl", "") ?: (directBlobUrl ?: "")

            prefs.setLastSyncedCallLogId(callLogId!!)

            val payload = JSONObject().apply {
                put("id", callId)
                put("callerNumber", number)
                put("callerName", cachedName)
                put("durationSeconds", durationSec)
                put("ringDurationSeconds", ringDurationSec)
                put("callType", if (callType == 1) "incoming" else "outgoing")
                put("recordingUrl", uploadedRecordingUrl)
            }
            prefs.setPendingPostCallJson(payload.toString())
            FollowUpReminderScheduler.cancelForPhone(applicationContext, number)

            // Broadcast immediately in case MainActivity is already alive
            val uiIntent = Intent(ACTION_CALL_SYNCED).apply {
                setPackage(applicationContext.packageName)
                putExtra("payload", payload.toString())
            }
            applicationContext.sendBroadcast(uiIntent)

            // Post notification so telecaller can tap to open Post-Call Disposition directly
            showDispositionNotification(
                title = if (cachedName.isNotBlank()) "Log Call: $cachedName" else "Log Call: $number",
                body = when {
                    uploadedRecordingUrl.isNotBlank() ->
                        "Call recording synced (${durationSec}s). Tap to set details."
                    durationSec == 0 && ringDurationSec > 0 ->
                        "Rang ${ringDurationSec}s (Not Answered). Tap to set outcome."
                    else ->
                        "Call logged (${durationSec}s). Tap to set details."
                }
            )

            Result.success()
        } catch (_: Exception) {
            Result.retry()
        } finally {
            tempCopyFile?.delete()
        }
    }

    private fun uploadAudioDirectToVercelBlob(
        file: File,
        fileName: String,
        mimeType: String,
        agentId: String,
        callerNumber: String
    ): String? {
        return try {
            val cleanPhone = callerNumber.replace(Regex("[^0-9+]"), "").ifBlank { "unknown" }
            val ext = fileName.substringAfterLast('.', "m4a").ifBlank { "m4a" }
            val safeAgent = agentId.replace(Regex("[^a-zA-Z0-9_-]"), "").ifBlank { "agent" }
            val pathname = "recordings/$safeAgent/${System.currentTimeMillis()}_$cleanPhone.$ext"

            val tokenPayload = JSONObject().apply {
                put("type", "blob.generate-client-token")
                put("payload", JSONObject().apply {
                    put("pathname", pathname)
                    put("multipart", false)
                    put("clientPayload", JSONObject.NULL)
                })
            }

            val tokenReq = Request.Builder()
                .url("${BuildConfig.CRM_BASE_URL}/api/recordings/client-upload")
                .post(tokenPayload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                .build()

            val tokenResp = httpClient.newCall(tokenReq).execute()
            val tokenStr = tokenResp.body?.string() ?: "{}"
            val tokenOk = tokenResp.isSuccessful
            tokenResp.close()
            if (!tokenOk) return null

            val clientToken = JSONObject(tokenStr).optString("clientToken", "")
            if (clientToken.isBlank()) return null

            val storeId = clientToken.split("_").getOrNull(3) ?: ""
            val encodedPath = URLEncoder.encode(pathname, "UTF-8")
            val putReq = Request.Builder()
                .url("https://vercel.com/api/blob/?pathname=$encodedPath")
                .put(file.asRequestBody(mimeType.toMediaTypeOrNull()))
                .addHeader("Authorization", "Bearer $clientToken")
                .addHeader("x-api-version", "13")
                .addHeader("x-vercel-blob-access", "public")
                .addHeader("x-content-type", mimeType)
                .addHeader("x-vercel-blob-store-id", storeId)
                .addHeader("x-api-blob-request-id", "$storeId:${System.currentTimeMillis()}:1")
                .addHeader("x-api-blob-request-attempt", "0")
                .build()

            val putResp = httpClient.newCall(putReq).execute()
            val putStr = putResp.body?.string() ?: "{}"
            val putOk = putResp.isSuccessful
            putResp.close()
            if (!putOk) return null

            val uploadedUrl = JSONObject(putStr).optString("url", "")
            uploadedUrl.takeIf { it.startsWith("https://") }
        } catch (_: Exception) {
            null
        }
    }

    private fun showDispositionNotification(title: String, body: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                applicationContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val manager = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "hoas_call_sync"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                channelId,
                "HOAS Call Sync",
                NotificationManager.IMPORTANCE_HIGH
            )
            manager.createNotificationChannel(channel)
        }

        val openIntent = Intent(applicationContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            applicationContext,
            101,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(applicationContext, channelId)
            .setSmallIcon(android.R.drawable.sym_call_outgoing)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        manager.notify(1001, notification)
    }

    companion object {
        const val ACTION_CALL_SYNCED = "com.keyown.hoascrm.CALL_SYNCED"
    }
}
