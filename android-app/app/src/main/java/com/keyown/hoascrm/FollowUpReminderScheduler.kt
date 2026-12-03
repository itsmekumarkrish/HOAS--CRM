package com.keyown.hoascrm

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

object FollowUpReminderScheduler {
    const val CHANNEL_ID = "hoas_followup_reminders"
    const val ACTION_FOLLOWUP_ALARM = "com.keyown.hoascrm.FOLLOWUP_ALARM"
    private const val PERIODIC_WORK_NAME = "hoas_followup_sync_periodic"
    private const val IMMEDIATE_WORK_NAME = "hoas_followup_sync_now"
    private const val MISSED_DELAY_MS = 15L * 60L * 1000L

    fun ensurePeriodicSync(context: Context) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        val periodic = PeriodicWorkRequestBuilder<FollowUpSyncWorker>(15, TimeUnit.MINUTES)
            .setConstraints(constraints)
            .build()

        WorkManager.getInstance(context).enqueueUniquePeriodicWork(
            PERIODIC_WORK_NAME,
            ExistingPeriodicWorkPolicy.KEEP,
            periodic
        )
    }

    fun triggerImmediateSync(context: Context) {
        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        val immediate = OneTimeWorkRequestBuilder<FollowUpSyncWorker>()
            .setConstraints(constraints)
            .build()

        WorkManager.getInstance(context).enqueueUniqueWork(
            IMMEDIATE_WORK_NAME,
            ExistingWorkPolicy.REPLACE,
            immediate
        )
    }

    fun syncFromJson(context: Context, jsonString: String) {
        val prefs = PrefsManager(context)
        val previousArray = try {
            JSONArray(prefs.getPendingRemindersJson())
        } catch (_: Exception) {
            JSONArray()
        }

        val nextArray = try {
            JSONArray(jsonString)
        } catch (_: Exception) {
            JSONArray()
        }

        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

        // Cancel old alarms first so rescheduled or completed items never fire stale alerts
        for (i in 0 until previousArray.length()) {
            val prev = previousArray.optJSONObject(i) ?: continue
            val leadId = prev.optString("leadId", "")
            if (leadId.isNotBlank()) {
                cancelAlarmForLead(context, alarmManager, leadId, "due")
                cancelAlarmForLead(context, alarmManager, leadId, "missed")
            }
        }

        prefs.setPendingRemindersJson(nextArray.toString())

        val now = System.currentTimeMillis()
        val limit = minOf(nextArray.length(), 100)
        for (i in 0 until limit) {
            val item = nextArray.optJSONObject(i) ?: continue
            val leadId = item.optString("leadId", "")
            val leadName = item.optString("leadName", "Lead")
            val phone = item.optString("phone", "")
            val scheduledAtMs = item.optLong("scheduledAtMs", 0L)
            val scheduledTimeLabel = item.optString("timeLabel", item.optString("scheduledTimeLabel", ""))
            val notes = item.optString("note", item.optString("notes", ""))
            if (leadId.isBlank() || scheduledAtMs <= 0L) continue

            // Schedule Due alert (fires on time; catches up if within last 10m)
            val dueKey = "${leadId}_${scheduledAtMs}_due"
            if (!prefs.isReminderNotified(dueKey) && scheduledAtMs >= now - 10L * 60L * 1000L) {
                val triggerAt = maxOf(now + 2000L, scheduledAtMs)
                scheduleAlarm(
                    context = context,
                    alarmManager = alarmManager,
                    leadId = leadId,
                    leadName = leadName,
                    phone = phone,
                    scheduledAtMs = scheduledAtMs,
                    scheduledTimeLabel = scheduledTimeLabel,
                    notes = notes,
                    kind = "due",
                    triggerAtMs = triggerAt
                )
            }

            // Schedule Missed alert 15m after scheduled time
            val missedAtMs = scheduledAtMs + MISSED_DELAY_MS
            val missedKey = "${leadId}_${scheduledAtMs}_missed"
            if (!prefs.isReminderNotified(missedKey) && missedAtMs >= now - 45L * 60L * 1000L) {
                val triggerAt = maxOf(now + 3000L, missedAtMs)
                scheduleAlarm(
                    context = context,
                    alarmManager = alarmManager,
                    leadId = leadId,
                    leadName = leadName,
                    phone = phone,
                    scheduledAtMs = scheduledAtMs,
                    scheduledTimeLabel = scheduledTimeLabel,
                    notes = notes,
                    kind = "missed",
                    triggerAtMs = triggerAt
                )
            }
        }
    }

    fun cancelForPhone(context: Context, rawPhone: String) {
        val targetDigits = rawPhone.filter { it.isDigit() }.takeLast(10)
        if (targetDigits.length < 7) return

        val prefs = PrefsManager(context)
        val arr = try {
            JSONArray(prefs.getPendingRemindersJson())
        } catch (_: Exception) {
            return
        }

        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val notificationManager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val kept = JSONArray()

        for (i in 0 until arr.length()) {
            val item = arr.optJSONObject(i) ?: continue
            val itemDigits = item.optString("phone", "").filter { it.isDigit() }.takeLast(10)
            val leadId = item.optString("leadId", "")
            if (itemDigits == targetDigits && leadId.isNotBlank()) {
                cancelAlarmForLead(context, alarmManager, leadId, "due")
                cancelAlarmForLead(context, alarmManager, leadId, "missed")
                notificationManager.cancel(notificationIdForLead(leadId))
            } else {
                kept.put(item)
            }
        }

        prefs.setPendingRemindersJson(kept.toString())
    }

    private fun scheduleAlarm(
        context: Context,
        alarmManager: AlarmManager,
        leadId: String,
        leadName: String,
        phone: String,
        scheduledAtMs: Long,
        scheduledTimeLabel: String,
        notes: String,
        kind: String,
        triggerAtMs: Long
    ) {
        val pendingIntent = buildAlarmPendingIntent(
            context = context,
            leadId = leadId,
            leadName = leadName,
            phone = phone,
            scheduledAtMs = scheduledAtMs,
            scheduledTimeLabel = scheduledTimeLabel,
            notes = notes,
            kind = kind
        )
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
            } else {
                alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
            }
        } catch (_: Exception) {
            // Ignore restricted alarm state if OS throttles
        }
    }

    private fun cancelAlarmForLead(
        context: Context,
        alarmManager: AlarmManager,
        leadId: String,
        kind: String
    ) {
        val intent = Intent(context, FollowUpAlarmReceiver::class.java).apply {
            action = ACTION_FOLLOWUP_ALARM
        }
        val pi = PendingIntent.getBroadcast(
            context,
            requestCodeFor(leadId, kind),
            intent,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
        )
        if (pi != null) {
            alarmManager.cancel(pi)
            pi.cancel()
        }
    }

    private fun buildAlarmPendingIntent(
        context: Context,
        leadId: String,
        leadName: String,
        phone: String,
        scheduledAtMs: Long,
        scheduledTimeLabel: String,
        notes: String,
        kind: String
    ): PendingIntent {
        val intent = Intent(context, FollowUpAlarmReceiver::class.java).apply {
            action = ACTION_FOLLOWUP_ALARM
            putExtra("leadId", leadId)
            putExtra("leadName", leadName)
            putExtra("phone", phone)
            putExtra("scheduledAtMs", scheduledAtMs)
            putExtra("scheduledTimeLabel", scheduledTimeLabel)
            putExtra("notes", notes)
            putExtra("kind", kind)
        }
        return PendingIntent.getBroadcast(
            context,
            requestCodeFor(leadId, kind),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun requestCodeFor(leadId: String, kind: String): Int {
        return (("$leadId:$kind").hashCode() and 0x7FFFFFFF) % 1_000_000 + 2000
    }

    private fun notificationIdForLead(leadId: String): Int {
        return (leadId.hashCode() and 0x7FFFFFFF) % 100_000 + 3000
    }

    fun showReminderNotification(
        context: Context,
        leadId: String,
        leadName: String,
        phone: String,
        scheduledTimeLabel: String,
        kind: String,
        notes: String
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        ensureChannel(manager)

        val isMissed = kind == "missed"
        val title = if (isMissed) {
            "Missed Follow-up: $leadName"
        } else {
            "Follow-up Due: $leadName"
        }

        val timeText = if (scheduledTimeLabel.isNotBlank()) "at $scheduledTimeLabel" else "now"
        val body = buildString {
            append(if (isMissed) "Scheduled $timeText — tap to call now." else "Scheduled $timeText — $phone")
            if (notes.isNotBlank()) {
                append(" • ${notes.take(80)}")
            }
        }

        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("tab", "followups")
        }
        val openPending = PendingIntent.getActivity(
            context,
            notificationIdForLead(leadId),
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setAutoCancel(true)
            .setContentIntent(openPending)

        val cleanPhone = phone.replace(Regex("[^0-9+]"), "")
        if (cleanPhone.length >= 7) {
            val dialIntent = Intent(Intent.ACTION_DIAL, Uri.parse("tel:$cleanPhone")).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK
            }
            val dialPending = PendingIntent.getActivity(
                context,
                notificationIdForLead(leadId) + 500_000,
                dialIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder.addAction(android.R.drawable.sym_action_call, "Call Now", dialPending)
        }

        manager.notify(notificationIdForLead(leadId), builder.build())
    }

    fun showInvoiceNotification(
        context: Context,
        alertId: String,
        title: String,
        body: String
    ) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        ensureChannel(manager)

        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("tab", "dashboard")
        }
        val openPending = PendingIntent.getActivity(
            context,
            (alertId.hashCode() and 0x7FFFFFFF) % 100_000 + 6000,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .build()

        manager.notify((alertId.hashCode() and 0x7FFFFFFF) % 100_000 + 6000, notification)
    }

    fun showTestNotification(context: Context) {
        val pendingCount = try {
            JSONArray(PrefsManager(context).getPendingRemindersJson()).length()
        } catch (_: Exception) {
            0
        }
        val agentName = PrefsManager(context).getAgentName()
        showReminderNotification(
            context = context,
            leadId = "test-reminder",
            leadName = "Test Alert ($agentName)",
            phone = "+919800000000",
            scheduledTimeLabel = "Now",
            kind = "due",
            notes = "$pendingCount scheduled follow-up alarm(s) active on this phone."
        )
    }

    private fun ensureChannel(manager: NotificationManager) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "HOAS Follow-up Reminders",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Lock-screen alerts for scheduled and missed customer follow-ups"
                enableVibration(true)
            }
            manager.createNotificationChannel(channel)
        }
    }
}
