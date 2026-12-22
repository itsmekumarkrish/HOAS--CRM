package com.keyown.hoascrm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class FollowUpAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            FollowUpReminderScheduler.ACTION_FOLLOWUP_ALARM -> {
                val leadId = intent.getStringExtra("leadId") ?: return
                val leadName = intent.getStringExtra("leadName") ?: "Lead"
                val phone = intent.getStringExtra("phone") ?: ""
                val scheduledAtMs = intent.getLongExtra("scheduledAtMs", 0L)
                val scheduledTimeLabel = intent.getStringExtra("scheduledTimeLabel") ?: ""
                val notes = intent.getStringExtra("notes") ?: ""
                val kind = intent.getStringExtra("kind") ?: "due"

                val prefs = PrefsManager(context)
                val key = "${leadId}_${scheduledAtMs}_$kind"
                if (prefs.isReminderNotified(key)) return
                prefs.markReminderNotified(key)

                FollowUpReminderScheduler.showReminderNotification(
                    context = context,
                    leadId = leadId,
                    leadName = leadName,
                    phone = phone,
                    scheduledTimeLabel = scheduledTimeLabel,
                    kind = kind,
                    notes = notes
                )
            }

            Intent.ACTION_BOOT_COMPLETED,
            Intent.ACTION_MY_PACKAGE_REPLACED -> {
                val prefs = PrefsManager(context)
                val savedJson = prefs.getPendingRemindersJson()
                FollowUpReminderScheduler.syncFromJson(context, savedJson)
                FollowUpReminderScheduler.ensurePeriodicSync(context)
                FollowUpReminderScheduler.triggerImmediateSync(context)
                if (prefs.hasValidAgentSession() && prefs.isCallSyncEnabled()) {
                    RecordingSyncWorker.ensurePeriodicSync(context)
                    RecordingSyncWorker.enqueueCatchUpSync(context)
                    CallSyncService.start(context)
                }
            }
        }
    }
}
