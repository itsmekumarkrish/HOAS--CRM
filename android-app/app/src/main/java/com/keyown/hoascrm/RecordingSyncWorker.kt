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
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Reads the latest call from Android CallLog, attaches the matching OEM call recording,
 * uploads both to POST /api/calls/sync, saves the pending post-call payload, notifies
 * MainActivity, and displays a quick tap notification if CRM is in background.
 */
class RecordingSyncWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(90, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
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

        // Check RecordingFinder on 0s calls too (single check in case carrier/OEM saved a clip),
        // and retry up to 4 times (2.5s apart) on connected calls for MediaStore to flush.
        var matchedRecording: MatchedRecording? = null
        val maxAttempts = if (durationSec > 0) 4 else 1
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

        val multipart = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("deviceId", "${Build.MANUFACTURER}-${Build.MODEL}")
            .addFormDataPart("agentId", prefs.getAgentId())
            .addFormDataPart("agentName", prefs.getAgentName())
            .addFormDataPart("id", "android-$callLogId")
            .addFormDataPart("number", number)
            .addFormDataPart("cachedName", cachedName)
            .addFormDataPart("type", callType.toString())
            .addFormDataPart("duration", durationSec.toString())
            .addFormDataPart("ringDuration", ringDurationSec.toString())
            .addFormDataPart("date", callDateMs.toString())

        var tempCopyFile: File? = null
        val recording = matchedRecording
        if (recording != null) {
            val directFile = recording.directFile
            val recUri = recording.uri
            if (directFile != null && directFile.exists()) {
                multipart.addFormDataPart(
                    "file",
                    recording.fileName,
                    directFile.asRequestBody(recording.mimeType.toMediaTypeOrNull())
                )
            } else if (recUri != null) {
                applicationContext.contentResolver.openInputStream(recUri)?.use { input ->
                    val tmp = File(applicationContext.cacheDir, recording.fileName)
                    tmp.outputStream().use { output -> input.copyTo(output) }
                    tempCopyFile = tmp
                    multipart.addFormDataPart(
                        "file",
                        recording.fileName,
                        tmp.asRequestBody(recording.mimeType.toMediaTypeOrNull())
                    )
                }
            }
        }

        val request = Request.Builder()
            .url("${BuildConfig.CRM_BASE_URL}/api/calls/sync")
            .post(multipart.build())
            .build()

        return@withContext try {
            val response = httpClient.newCall(request).execute()
            tempCopyFile?.delete()

            if (!response.isSuccessful) {
                return@withContext Result.retry()
            }

            val bodyStr = response.body?.string() ?: "{}"
            val json = JSONObject(bodyStr)
            val dataArr = json.optJSONArray("data")
            val syncedItem = if (dataArr != null && dataArr.length() > 0) dataArr.getJSONObject(0) else null
            val uploadedRecordingUrl = syncedItem?.optString("recordingUrl", "") ?: ""

            prefs.setLastSyncedCallLogId(callLogId!!)

            val payload = JSONObject().apply {
                put("id", "android-$callLogId")
                put("callerNumber", number)
                put("callerName", cachedName)
                put("durationSeconds", durationSec)
                put("ringDurationSeconds", ringDurationSec)
                put("callType", if (callType == 1) "incoming" else "outgoing")
                put("recordingUrl", uploadedRecordingUrl)
            }
            prefs.setPendingPostCallJson(payload.toString())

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
            tempCopyFile?.delete()
            Result.retry()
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
