package com.keyown.hoascrm

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.database.ContentObserver
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.CallLog
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Silent, always-on Foreground Service that keeps SIM CallLog observation and
 * periodic catch-up sync alive even when the CRM screen is closed or swiped away.
 */
class CallSyncService : Service() {

    private val handler = Handler(Looper.getMainLooper())
    private var callLogObserver: ContentObserver? = null
    private var isObserverRegistered = false

    private val debouncedCallLogSync = Runnable {
        val prefs = PrefsManager(applicationContext)
        if (prefs.hasValidAgentSession() && prefs.isCallSyncEnabled()) {
            RecordingSyncWorker.enqueueCatchUpSync(applicationContext)
        }
    }

    private val periodicSafetySync = object : Runnable {
        override fun run() {
            val prefs = PrefsManager(applicationContext)
            if (!prefs.hasValidAgentSession() || !prefs.isCallSyncEnabled()) {
                stopSelf()
                return
            }
            ensureCallLogObserver()
            RecordingSyncWorker.enqueueCatchUpSync(applicationContext)
            PresenceReporter.reportBackgroundHealth(applicationContext)
            handler.postDelayed(this, SAFETY_SYNC_INTERVAL_MS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        isRunning = true
        promoteToForeground()
        ensureCallLogObserver()
        handler.removeCallbacks(periodicSafetySync)
        handler.postDelayed(periodicSafetySync, SAFETY_SYNC_INTERVAL_MS)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        val prefs = PrefsManager(applicationContext)
        if (!prefs.hasValidAgentSession() || !prefs.isCallSyncEnabled()) {
            stopSelf()
            return START_NOT_STICKY
        }
        isRunning = true
        promoteToForeground()
        ensureCallLogObserver()
        PresenceReporter.reportBackgroundHealth(applicationContext)
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        val prefs = PrefsManager(applicationContext)
        if (prefs.hasValidAgentSession() && prefs.isCallSyncEnabled()) {
            RecordingSyncWorker.ensurePeriodicSync(applicationContext)
            RecordingSyncWorker.enqueueCatchUpSync(applicationContext)
            PresenceReporter.reportBackgroundHealth(applicationContext)
        }
    }

    override fun onDestroy() {
        isRunning = false
        handler.removeCallbacks(debouncedCallLogSync)
        handler.removeCallbacks(periodicSafetySync)
        if (isObserverRegistered && callLogObserver != null) {
            try {
                contentResolver.unregisterContentObserver(callLogObserver!!)
            } catch (_: Exception) {
                // Ignore unregister race
            }
        }
        isObserverRegistered = false
        callLogObserver = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun promoteToForeground() {
        val notification = buildSilentNotification()
        try {
            val fgType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            } else {
                0
            }
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgType)
        } catch (_: Exception) {
            // Fallback gracefully if OS blocks foreground promotion in edge cases
        }
    }

    private fun ensureCallLogObserver() {
        if (isObserverRegistered) return
        val hasCallLogPerm = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.READ_CALL_LOG
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasCallLogPerm) return

        val observer = object : ContentObserver(handler) {
            override fun onChange(selfChange: Boolean) {
                super.onChange(selfChange)
                // Wait 2.5s so OEM dialers finish writing the CallLog row & audio file
                handler.removeCallbacks(debouncedCallLogSync)
                handler.postDelayed(debouncedCallLogSync, 2500L)
            }
        }
        try {
            contentResolver.registerContentObserver(CallLog.Calls.CONTENT_URI, true, observer)
            callLogObserver = observer
            isObserverRegistered = true
        } catch (_: Exception) {
            // Ignore security/device restrictions
        }
    }

    private fun buildSilentNotification(): Notification {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "HOAS Background Sync",
                NotificationManager.IMPORTANCE_MIN
            ).apply {
                description = "Keeps Company SIM calls and recordings synced when CRM is closed"
                setShowBadge(false)
                setSound(null, null)
                enableVibration(false)
            }
            manager.createNotificationChannel(channel)
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            1003,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("HOAS CRM • Background Sync Active")
            .setContentText("Company SIM calls & recordings sync automatically")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            .setContentIntent(pendingIntent)
            .build()
    }

    companion object {
        const val CHANNEL_ID = "hoas_bg_sync"
        const val NOTIFICATION_ID = 1003
        const val ACTION_STOP = "com.keyown.hoascrm.STOP_BG_SYNC"
        private const val SAFETY_SYNC_INTERVAL_MS = 5L * 60L * 1000L

        @Volatile
        var isRunning: Boolean = false
            private set

        fun start(context: Context) {
            val prefs = PrefsManager(context)
            if (!prefs.hasValidAgentSession() || !prefs.isCallSyncEnabled()) return
            val intent = Intent(context, CallSyncService::class.java)
            try {
                ContextCompat.startForegroundService(context, intent)
            } catch (_: Exception) {
                // On Android 12+ background start restrictions, WorkManager still catches up
                RecordingSyncWorker.ensurePeriodicSync(context)
                RecordingSyncWorker.enqueueCatchUpSync(context)
            }
        }

        fun stop(context: Context) {
            try {
                context.stopService(Intent(context, CallSyncService::class.java))
            } catch (_: Exception) {
                // Ignore if already stopped
            }
        }
    }
}
