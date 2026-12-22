package com.keyown.hoascrm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.workDataOf
import java.util.concurrent.TimeUnit

/**
 * Listens for SIM phone call state changes and triggers background recording sync
 * immediately when the call returns to IDLE.
 */
class CallStateReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return

        val stateStr = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
        val prefs = PrefsManager(context)
        val previousState = prefs.getLastPhoneState()

        when (stateStr) {
            TelephonyManager.EXTRA_STATE_RINGING -> {
                if (previousState == TelephonyManager.EXTRA_STATE_IDLE) {
                    prefs.setCallState("RINGING", System.currentTimeMillis())
                }
            }

            TelephonyManager.EXTRA_STATE_OFFHOOK -> {
                if (previousState != TelephonyManager.EXTRA_STATE_OFFHOOK) {
                    prefs.setCallState("OFFHOOK", System.currentTimeMillis())
                    val pending = goAsync()
                    PresenceReporter.report(context, "calling") {
                        try {
                            pending.finish()
                        } catch (_: Exception) {
                        }
                    }
                }
            }

            TelephonyManager.EXTRA_STATE_IDLE -> {
                if (previousState == "OFFHOOK" || previousState == "RINGING") {
                    val callEndMs = System.currentTimeMillis()
                    val callStartMs = prefs.getActiveCallStartMs().let {
                        if (it > 0L) it else callEndMs - 30_000L
                    }
                    prefs.setCallState("IDLE")
                    prefs.clearActiveCallStart()

                    if (prefs.hasValidAgentSession() && prefs.isCallSyncEnabled()) {
                        val constraints = Constraints.Builder()
                            .setRequiredNetworkType(NetworkType.CONNECTED)
                            .build()

                        val syncRequest = OneTimeWorkRequestBuilder<RecordingSyncWorker>()
                            // Wait 3.5 seconds so Android CallLog and OEM recorder finish writing the file
                            .setInitialDelay(3500, TimeUnit.MILLISECONDS)
                            .setConstraints(constraints)
                            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                            .setInputData(
                                workDataOf(
                                    "callStartMs" to callStartMs,
                                    "callEndMs" to callEndMs,
                                    "fromCallEnd" to true
                                )
                            )
                            .build()

                        WorkManager.getInstance(context).enqueueUniqueWork(
                            "hoas_call_sync",
                            ExistingWorkPolicy.REPLACE,
                            syncRequest
                        )
                        RecordingSyncWorker.ensurePeriodicSync(context)
                        if (!CallSyncService.isRunning) {
                            CallSyncService.start(context)
                        }
                    }

                    val pending = goAsync()
                    PresenceReporter.report(
                        context,
                        if (prefs.isAppForeground()) "online" else "offline"
                    ) {
                        try {
                            pending.finish()
                        } catch (_: Exception) {
                        }
                    }
                } else {
                    prefs.setCallState("IDLE")
                }
            }
        }
    }
}
