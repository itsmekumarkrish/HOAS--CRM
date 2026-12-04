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
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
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

    private data class RawCallLogRow(
        val callLogId: String,
        val number: String,
        val cachedName: String,
        val callType: Int,
        val durationSec: Int,
        val callDateMs: Long,
        val phoneAccountId: String,
        val viaNumber: String,
        var resolvedSimSlot: Int = 1
    )

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val prefs = PrefsManager(applicationContext)
        if (!prefs.hasValidAgentSession()) {
            // Wait until logged-in staff identity is synced from WebView (never upload as "Telecaller")
            return@withContext Result.retry()
        }
        val hasCallLogPerm = ContextCompat.checkSelfPermission(
            applicationContext,
            Manifest.permission.READ_CALL_LOG
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasCallLogPerm) {
            return@withContext Result.failure()
        }

        val callEndMs = inputData.getLong("callEndMs", System.currentTimeMillis())
        val callStartMs = inputData.getLong("callStartMs", callEndMs - 30_000L)
        val fromCallEnd = inputData.getBoolean("fromCallEnd", false)
        val cutoffMs = System.currentTimeMillis() - 24L * 3600L * 1000L

        val projection = arrayOf(
            CallLog.Calls._ID,
            CallLog.Calls.NUMBER,
            CallLog.Calls.CACHED_NAME,
            CallLog.Calls.TYPE,
            CallLog.Calls.DURATION,
            CallLog.Calls.DATE,
            CallLog.Calls.PHONE_ACCOUNT_ID,
            CallLog.Calls.VIA_NUMBER
        )

        val candidates = mutableListOf<RawCallLogRow>()
        applicationContext.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            projection,
            "${CallLog.Calls.DATE} >= ?",
            arrayOf(cutoffMs.toString()),
            "${CallLog.Calls.DATE} DESC"
        )?.use { cursor ->
            val idIdx = cursor.getColumnIndexOrThrow(CallLog.Calls._ID)
            val numIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)
            val nameIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.CACHED_NAME)
            val typeIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE)
            val durIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION)
            val dateIdx = cursor.getColumnIndexOrThrow(CallLog.Calls.DATE)
            val acctIdx = cursor.getColumnIndex(CallLog.Calls.PHONE_ACCOUNT_ID)
            val viaIdx = cursor.getColumnIndex(CallLog.Calls.VIA_NUMBER)

            var checked = 0
            while (cursor.moveToNext() && checked < 200) {
                checked += 1
                val id = cursor.getString(idIdx) ?: continue
                val num = cursor.getString(numIdx) ?: ""
                if (num.isBlank() || prefs.isCallLogSynced(id)) continue
                candidates.add(
                    RawCallLogRow(
                        callLogId = id,
                        number = num,
                        cachedName = cursor.getString(nameIdx) ?: "",
                        callType = cursor.getInt(typeIdx),
                        durationSec = cursor.getInt(durIdx),
                        callDateMs = cursor.getLong(dateIdx),
                        phoneAccountId = if (acctIdx >= 0) cursor.getString(acctIdx) ?: "" else "",
                        viaNumber = if (viaIdx >= 0) cursor.getString(viaIdx) ?: "" else ""
                    )
                )
            }
        }

        if (candidates.isEmpty()) {
            return@withContext Result.success()
        }

        // Sync oldest skipped call first so Call Sequence (1st, 2nd, 3rd...) stays in order
        val ordered = candidates.reversed()
        var newestPayload: JSONObject? = null
        var newestRow: RawCallLogRow? = null
        var newestUploadedUrl = ""
        var syncedCount = 0
        var lastRowAllowed = false
        var hadFailure = false

        for ((index, row) in ordered.withIndex()) {
            val isLastInBatch = index == ordered.lastIndex
            // Fail-closed dual-SIM privacy filter: never touch personal SIM calls or recordings
            val privacy = SimResolver.evaluateCallPrivacy(
                applicationContext,
                prefs,
                row.phoneAccountId,
                row.viaNumber
            )
            if (!privacy.shouldSync) {
                if (privacy.markPermanentlySkipped) {
                    prefs.markCallLogSynced(row.callLogId)
                }
                continue
            }
            if (isLastInBatch) {
                lastRowAllowed = true
            }
            row.resolvedSimSlot = if (privacy.resolvedSimSlot == 2) 2 else 1

            val isTriggerCall = fromCallEnd && isLastInBatch
            val isTriggerCall = fromCallEnd && isLastInBatch
            val estimatedCallEndMs = row.callDateMs + row.durationSec * 1000L
            val result = syncSingleCall(
                row = row,
                prefs = prefs,
                callStartMs = if (isTriggerCall) callStartMs else row.callDateMs,
                callEndMs = if (isTriggerCall) maxOf(callEndMs, estimatedCallEndMs) else estimatedCallEndMs,
                // Check age since call ENDED (not call start) so >3 min calls still wait for OEM file write
                waitForRecording = isLastInBatch && row.durationSec > 0 &&
                    (System.currentTimeMillis() - estimatedCallEndMs) < 180_000L
            )
            if (result != null) {
                syncedCount += 1
                newestPayload = result.first
                newestUploadedUrl = result.second
                newestRow = row
            } else {
                hadFailure = true
            }
        }

        if (syncedCount > 0) {
            if (fromCallEnd && lastRowAllowed && newestPayload != null && newestRow != null) {
                prefs.setPendingPostCallJson(newestPayload.toString())
                val uiIntent = Intent(ACTION_CALL_SYNCED).apply {
                    setPackage(applicationContext.packageName)
                    putExtra("payload", newestPayload.toString())
                }
                applicationContext.sendBroadcast(uiIntent)

                val ringDurationSec = newestPayload.optInt("ringDurationSeconds", 0)
                showDispositionNotification(
                    title = if (newestRow.cachedName.isNotBlank()) {
                        "Log Call: ${newestRow.cachedName}"
                    } else {
                        "Log Call: ${newestRow.number}"
                    },
                    body = when {
                        newestUploadedUrl.isNotBlank() ->
                            "Call recording synced (${newestRow.durationSec}s). Tap to set details."
                        newestRow.durationSec == 0 && ringDurationSec > 0 ->
                            "Rang ${ringDurationSec}s (Not Answered). Tap to set outcome."
                        else ->
                            "Call logged (${newestRow.durationSec}s). Tap to set details."
                    }
                )
            } else {
                // Silent catch-up sync completed -> ask open WebView to refresh synced calls
                val uiIntent = Intent(ACTION_CALL_SYNCED).apply {
                    setPackage(applicationContext.packageName)
                }
                applicationContext.sendBroadcast(uiIntent)
            }
        }

        if (hadFailure && runAttemptCount < 5) {
            Result.retry()
        } else {
            Result.success()
        }
    }

    private suspend fun syncSingleCall(
        row: RawCallLogRow,
        prefs: PrefsManager,
        callStartMs: Long,
        callEndMs: Long,
        waitForRecording: Boolean
    ): Pair<JSONObject, String>? {
        val totalAttemptSec = ((callEndMs - callStartMs) / 1000L).toInt().coerceAtLeast(0)
        val ringDurationSec = if (row.durationSec == 0) {
            totalAttemptSec
        } else {
            (totalAttemptSec - row.durationSec).coerceAtLeast(0)
        }

        var matchedRecording: MatchedRecording? = null
        val maxAttempts = if (waitForRecording) 8 else 1
        for (attempt in 0 until maxAttempts) {
            matchedRecording = RecordingFinder.findLatestRecording(
                applicationContext,
                row.callDateMs,
                maxOf(callEndMs, row.callDateMs + row.durationSec * 1000L + 60_000L),
                row.number
            )
            if (matchedRecording != null) break
            if (attempt < maxAttempts - 1) kotlinx.coroutines.delay(2500L)
        }

        val agentId = prefs.getAgentId()
        val agentName = prefs.getAgentName()
        val deviceId = "${Build.MANUFACTURER}-${Build.MODEL}"
        val callId = "android-${row.callLogId}"

        var tempCopyFile: File? = null
        return try {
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
                    val tmp = File(applicationContext.cacheDir, "${row.callLogId}_${recording.fileName}")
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

            val directBlobUrl: String? =
                if (audioFile != null && audioFile.exists() && audioFile.length() > 0L) {
                    uploadAudioDirectToVercelBlob(
                        file = audioFile,
                        fileName = audioFileName,
                        mimeType = audioMime,
                        agentId = agentId,
                        callerNumber = row.number
                    )
                } else {
                    null
                }

            if (audioFile != null &&
                audioFile.length() > 3_500_000L &&
                directBlobUrl == null
            ) {
                return null
            }

            val response = if (directBlobUrl != null || audioFile == null || audioFile.length() > 3_500_000L) {
                val itemJson = JSONObject().apply {
                    put("id", callId)
                    put("number", row.number)
                    put("cachedName", row.cachedName)
                    put("type", row.callType)
                    put("duration", row.durationSec)
                    put("ringDuration", ringDurationSec)
                    put("date", row.callDateMs)
                    put("simSlot", row.resolvedSimSlot)
                    put("simId", row.resolvedSimSlot)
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
                val authToken = prefs.getAgentToken()
                val jsonReq = Request.Builder()
                    .url("${BuildConfig.CRM_BASE_URL}/api/calls/sync")
                    .post(batchBody.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                    .apply {
                        if (authToken.isNotBlank()) addHeader("Authorization", "Bearer $authToken")
                    }
                    .build()
                httpClient.newCall(jsonReq).execute()
            } else {
                val multipart = MultipartBody.Builder().setType(MultipartBody.FORM)
                    .addFormDataPart("deviceId", deviceId)
                    .addFormDataPart("agentId", agentId)
                    .addFormDataPart("agentName", agentName)
                    .addFormDataPart("id", callId)
                    .addFormDataPart("number", row.number)
                    .addFormDataPart("cachedName", row.cachedName)
                    .addFormDataPart("type", row.callType.toString())
                    .addFormDataPart("duration", row.durationSec.toString())
                    .addFormDataPart("ringDuration", ringDurationSec.toString())
                    .addFormDataPart("date", row.callDateMs.toString())
                    .addFormDataPart("simSlot", row.resolvedSimSlot.toString())
                    .addFormDataPart("simId", row.resolvedSimSlot.toString())
                    .addFormDataPart(
                        "file",
                        audioFileName,
                        audioFile.asRequestBody(audioMime.toMediaTypeOrNull())
                    )
                    .build()

                val authToken = prefs.getAgentToken()
                val mpReq = Request.Builder()
                    .url("${BuildConfig.CRM_BASE_URL}/api/calls/sync")
                    .post(multipart)
                    .apply {
                        if (authToken.isNotBlank()) addHeader("Authorization", "Bearer $authToken")
                    }
                    .build()
                httpClient.newCall(mpReq).execute()
            }

            if (!response.isSuccessful) {
                response.close()
                return null
            }

            val bodyStr = response.body?.string() ?: "{}"
            response.close()
            val json = JSONObject(bodyStr)
            val dataArr = json.optJSONArray("data")
            val syncedItem = if (dataArr != null && dataArr.length() > 0) dataArr.getJSONObject(0) else null
            val uploadedRecordingUrl = syncedItem?.optString("recordingUrl", "") ?: (directBlobUrl ?: "")

            prefs.setLastSyncedCallLogId(row.callLogId)
            if (row.durationSec > 0 && row.callType != 3) {
                FollowUpReminderScheduler.cancelForPhone(applicationContext, row.number)
            }

            val payload = JSONObject().apply {
                put("id", callId)
                put("callerNumber", row.number)
                put("callerName", row.cachedName)
                put("durationSeconds", row.durationSec)
                put("ringDurationSeconds", ringDurationSec)
                put("callType", when (row.callType) {
                    1 -> "incoming"
                    3 -> "missed"
                    else -> "outgoing"
                })
                put("recordingUrl", uploadedRecordingUrl)
                put("simSlot", row.resolvedSimSlot)
            }
            payload to uploadedRecordingUrl
        } catch (_: Exception) {
            null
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

            val authToken = PrefsManager(applicationContext).getAgentToken()
            val tokenReq = Request.Builder()
                .url("${BuildConfig.CRM_BASE_URL}/api/recordings/client-upload")
                .post(tokenPayload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                .apply {
                    if (authToken.isNotBlank()) addHeader("Authorization", "Bearer $authToken")
                }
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

        fun enqueueCatchUpSync(context: Context) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build()
            val req = OneTimeWorkRequestBuilder<RecordingSyncWorker>()
                .setConstraints(constraints)
                .setInputData(workDataOf("fromCallEnd" to false))
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(
                "hoas_call_catchup_sync",
                ExistingWorkPolicy.KEEP,
                req
            )
        }
    }
}
