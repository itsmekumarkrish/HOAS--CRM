package com.keyown.hoascrm

import android.annotation.SuppressLint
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
    private var gpsModeReceiverRegistered = false

    private val gpsModeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != LocationManager.MODE_CHANGED_ACTION) return
            networkExecutor.execute {
                val event = if (FieldLocationHelper.isGpsEnabled(applicationContext)) "gps_on" else "gps_off"
                FieldLocationHelper.sendLocationPingSync(applicationContext, event)
            }
        }
    }

    private val locationListener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            networkExecutor.execute {
                FieldLocationHelper.sendLocationPingSync(applicationContext, "ping", location)
            }
        }

        @Deprecated("Deprecated in Java")
        override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        override fun onProviderEnabled(provider: String) {}
        override fun onProviderDisabled(provider: String) {
            networkExecutor.execute {
                FieldLocationHelper.sendLocationPingSync(applicationContext, "gps_off")
            }
        }
    }

    private val periodicPingRunnable = object : Runnable {
        override fun run() {
            val prefs = PrefsManager(applicationContext)
            if (!prefs.hasValidAgentSession() || !prefs.shouldTrackLocation()) {
                stopSelf()
                return
            }
            networkExecutor.execute {
                val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
                val wl = runCatching {
                    pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "hoascrm:FieldLocationPing")?.apply {
                        setReferenceCounted(false)
                        acquire(15_000L)
                    }
                }.getOrNull()
                try {
                    FieldLocationHelper.sendLocationPingSync(applicationContext, "ping")
                } finally {
                    runCatching { if (wl?.isHeld == true) wl.release() }
                }
            }
            handler.postDelayed(this, PING_INTERVAL_MS)
        }
    }

    override fun onCreate() {
        super.onCreate()
        if (!FieldLocationHelper.hasForegroundLocationPermission(applicationContext)) {
            stopSelf()
            return
        }
        promoteToForeground()
        registerGpsModeWatcher()
        startLocationUpdates()
        handler.postDelayed(periodicPingRunnable, PING_INTERVAL_MS)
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
        promoteToForeground()
        startLocationUpdates()
        networkExecutor.execute {
            FieldLocationHelper.sendLocationPingSync(applicationContext, "ping")
        }
        return START_STICKY
    }

    override fun onDestroy() {
        handler.removeCallbacks(periodicPingRunnable)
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
    private fun startLocationUpdates() {
        if (isGpsListening || !FieldLocationHelper.hasForegroundLocationPermission(this)) return
        val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
        locationManager = lm
        try {
            if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    PING_INTERVAL_MS,
                    MIN_DISTANCE_M,
                    locationListener,
                    Looper.getMainLooper()
                )
            }
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                lm.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    PING_INTERVAL_MS,
                    MIN_DISTANCE_M,
                    locationListener,
                    Looper.getMainLooper()
                )
            }
            isGpsListening = true
        } catch (_: Exception) {
            // Ignore if OS rejects background updates
        }
    }

    private fun stopLocationUpdates() {
        if (!isGpsListening) return
        runCatching { locationManager?.removeUpdates(locationListener) }
        isGpsListening = false
    }

    private fun promoteToForeground() {
        ensureNotificationChannel()
        val notification = buildNotification()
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

    private fun buildNotification(): Notification {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            102,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("${getString(R.string.app_name)} · Field Sync Active")
            .setContentText("Live GPS tracking is enabled for your field shift")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pi)
            .build()
    }

    companion object {
        private const val CHANNEL_ID = "crm_field_location_channel"
        private const val NOTIFICATION_ID = 4402
        private const val PING_INTERVAL_MS = 60_000L // 1 minute
        private const val MIN_DISTANCE_M = 50f
        private const val ACTION_STOP = "com.keyown.hoascrm.STOP_FIELD_LOCATION"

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
            try {
                context.stopService(Intent(context, FieldLocationService::class.java))
            } catch (_: Exception) {
                // ignore
            }
        }
    }
}
