package com.keyown.hoascrm

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import java.util.concurrent.Executors

/**
 * Battery-safe foreground location service that runs ONLY while field tracking is active
 * for this user (Always Field, Track Now = ON, or Assigned Visit Today) and GPS permission is granted.
 */
class FieldLocationService : Service() {

    private val handler = Handler(Looper.getMainLooper())
    private val networkExecutor = Executors.newSingleThreadExecutor()
    private var locationManager: LocationManager? = null
    private var isGpsListening = false
    private var currentFastMode: Boolean? = null
    private var gpsModeReceiverRegistered = false

    @Volatile
    private var lastPingAtMs: Long = 0L

    private fun activeIntervalMs(fast: Boolean): Long =
        if (fast) FAST_PING_INTERVAL_MS else NORMAL_PING_INTERVAL_MS

    private fun activeMinDistanceM(fast: Boolean): Float =
        if (fast) FAST_MIN_DISTANCE_M else NORMAL_MIN_DISTANCE_M

    private fun executePingAsync(
        explicitLoc: Location? = null,
        eventType: String = "ping",
        force: Boolean = false
    ) {
        val prefs = PrefsManager(applicationContext)
        val fast = prefs.isTrackFastLive()
        val cooldownMs = if (fast) 8_000L else 40_000L
        val now = SystemClock.elapsedRealtime()
        if (!force && explicitLoc == null && now - lastPingAtMs < cooldownMs) {
            return
        }
        lastPingAtMs = now
        networkExecutor.execute {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            val wl = runCatching {
                pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hoascrm:FieldLocationPing")?.apply {
                    setReferenceCounted(false)
                    acquire(15_000L)
                }
            }.getOrNull()
            try {
                FieldLocationHelper.sendLocationPingSync(applicationContext, eventType, explicitLoc)
            } finally {
                runCatching { if (wl?.isHeld == true) wl.release() }
            }
        }
    }

    private fun scheduleNextTick(fast: Boolean) {
        val intervalMs = activeIntervalMs(fast)
        handler.removeCallbacks(periodicPingRunnable)
        handler.postDelayed(periodicPingRunnable, intervalMs)
        scheduleAlarmWakeup(applicationContext, intervalMs)
    }

    private val gpsModeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != LocationManager.MODE_CHANGED_ACTION) return
            val event = if (FieldLocationHelper.isGpsEnabled(applicationContext)) "gps_on" else "gps_off"
            executePingAsync(eventType = event, force = true)
        }
    }

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            executePingAsync(explicitLoc = location, eventType = "ping", force = true)
        }

        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {
            executePingAsync(eventType = "gps_off", force = true)
        }
    }

    private val periodicPingRunnable = object : Runnable {
        override fun run() {
            val prefs = PrefsManager(applicationContext)
            if (!prefs.hasValidAgentSession() || !prefs.shouldTrackLocation()) {
                stopSelf()
                return
            }
            val fast = prefs.isTrackFastLive()
            if (currentFastMode != fast) {
                startLocationUpdates(fast)
                promoteToForeground(fast)
            }
            executePingAsync(eventType = "ping")
            scheduleNextTick(fast)
        }
    }

    override fun onCreate() {
        super.onCreate()
        if (!FieldLocationHelper.hasForegroundLocationPermission(applicationContext)) {
            stopSelf()
            return
        }
        val fast = PrefsManager(applicationContext).isTrackFastLive()
        promoteToForeground(fast)
        registerGpsModeWatcher()
        startLocationUpdates(fast)
        scheduleNextTick(fast)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }
        val prefs = PrefsManager(applicationContext)
        if (!prefs.hasValidAgentSession() || !prefs.shouldTrackLocation() ||
            !FieldLocationHelper.hasForegroundLocationPermission(applicationContext)
        ) {
            stopSelf()
            return START_NOT_STICKY
        }
        val fast = prefs.isTrackFastLive()
        promoteToForeground(fast)
        startLocationUpdates(fast)
        executePingAsync(eventType = "ping", force = intent?.action == ACTION_ALARM_PING)
        scheduleNextTick(fast)
        return START_STICKY
    }

    override fun onDestroy() {
        handler.removeCallbacks(periodicPingRunnable)
        cancelAlarmWakeup(applicationContext)
        stopLocationUpdates()
        if (gpsModeReceiverRegistered) {
            runCatching { unregisterReceiver(gpsModeReceiver) }
            gpsModeReceiverRegistered = false
        }
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun registerGpsModeWatcher() {
        if (gpsModeReceiverRegistered) return
        val filter = IntentFilter(LocationManager.MODE_CHANGED_ACTION)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(gpsModeReceiver, filter, RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(gpsModeReceiver, filter)
        }
        gpsModeReceiverRegistered = true
    }

    @SuppressLint("MissingPermission")
    private fun startLocationUpdates(fast: Boolean) {
        if (isGpsListening && currentFastMode == fast) return
        if (!FieldLocationHelper.hasForegroundLocationPermission(this)) return
        stopLocationUpdates()
        val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
        locationManager = lm
        val intervalMs = activeIntervalMs(fast)
        val minDistanceM = activeMinDistanceM(fast)
        try {
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    intervalMs,
                    minDistanceM,
                    locationListener,
                    Looper.getMainLooper()
                )
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    intervalMs,
                    minDistanceM,
                    locationListener,
                    Looper.getMainLooper()
                )
            }
            isGpsListening = true
            currentFastMode = fast
        } catch (_: Exception) {
            // Ignore if OS rejects background updates
        }
    }

    private fun stopLocationUpdates() {
        if (!isGpsListening) return
        runCatching { locationManager?.removeUpdates(locationListener) }
        isGpsListening = false
        currentFastMode = null
    }

    private fun promoteToForeground(fast: Boolean) {
        ensureNotificationChannel()
        val notification = buildNotification(fast)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "Field Sales Location Sync",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Active only during field visits or when tracking is enabled"
                    setShowBadge(false)
                }
                nm.createNotificationChannel(ch)
            }
        }
    }

    private fun buildNotification(fast: Boolean): Notification {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            102,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val desc = if (fast) {
            "Live Watch Mode (15s) is active for field tracking"
        } else {
            "Live GPS tracking is enabled for your field shift"
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("${getString(R.string.app_name)} · Field Sync Active")
            .setContentText(desc)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pi)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "crm_field_location_channel"
        private const val NOTIFICATION_ID = 4402
        private const val ALARM_REQUEST_CODE = 4403
        private const val FAST_PING_INTERVAL_MS = 15_000L // 15 seconds when Track Now is ON
        private const val FAST_MIN_DISTANCE_M = 15f
        private const val NORMAL_PING_INTERVAL_MS = 60_000L // 1 minute on shift
        private const val NORMAL_MIN_DISTANCE_M = 50f
        private const val ACTION_STOP = "com.keyown.hoascrm.STOP_FIELD_LOCATION"
        private const val ACTION_ALARM_PING = "com.keyown.hoascrm.ALARM_FIELD_PING"

        private fun alarmPendingIntent(context: Context): PendingIntent {
            val intent = Intent(context, FieldLocationService::class.java).apply {
                action = ACTION_ALARM_PING
            }
            return PendingIntent.getForegroundService(
                context,
                ALARM_REQUEST_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        private fun scheduleAlarmWakeup(context: Context, delayMs: Long) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val triggerAt = SystemClock.elapsedRealtime() + delayMs
            runCatching {
                am.setAndAllowWhileIdle(
                    AlarmManager.ELAPSED_REALTIME_WAKEUP,
                    triggerAt,
                    alarmPendingIntent(context)
                )
            }
        }

        private fun cancelAlarmWakeup(context: Context) {
            val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            runCatching { am.cancel(alarmPendingIntent(context)) }
        }

        fun start(context: Context) {
            val prefs = PrefsManager(context)
            if (!prefs.hasValidAgentSession() || !prefs.shouldTrackLocation()) return
            if (!FieldLocationHelper.hasForegroundLocationPermission(context)) return
            val intent = Intent(context, FieldLocationService::class.java)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(intent)
                } else {
                    context.startService(intent)
                }
            } catch (_: Exception) {
                // Ignore Android 12+ background start restrictions; next foreground resume starts it
            }
        }

        fun stop(context: Context) {
            cancelAlarmWakeup(context)
            try {
                context.stopService(Intent(context, FieldLocationService::class.java))
            } catch (_: Exception) {
                // ignore
            }
        }
    }
}
