package com.keyown.hoascrm

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Build
import android.os.CancellationSignal
import androidx.core.content.ContextCompat
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

object FieldLocationHelper {
    private val httpClient = CrmHttpClient.attachCrmHeaders(
        OkHttpClient.Builder()
            .connectTimeout(6, TimeUnit.SECONDS)
            .writeTimeout(6, TimeUnit.SECONDS)
            .readTimeout(8, TimeUnit.SECONDS)
    ).build()
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    fun hasForegroundLocationPermission(context: Context): Boolean {
        val fine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    fun hasBackgroundLocationPermission(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return hasForegroundLocationPermission(context)
        return hasForegroundLocationPermission(context) &&
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.ACCESS_BACKGROUND_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
    }

    fun isGpsEnabled(context: Context): Boolean {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return false
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                lm.isLocationEnabled
            } else {
                lm.isProviderEnabled(LocationManager.GPS_PROVIDER) ||
                    lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
            }
        } catch (_: Exception) {
            false
        }
    }

    @Suppress("DEPRECATION")
    fun isLocationMocked(loc: Location?): Boolean {
        if (loc == null) return false
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            loc.isMock
        } else {
            loc.isFromMockProvider
        }
    }

    fun evaluateLocationStatus(context: Context, latestLoc: Location? = null): String {
        if (!hasForegroundLocationPermission(context)) return "permission_denied"
        if (!isGpsEnabled(context)) return "gps_off"
        if (isLocationMocked(latestLoc)) return "mock_gps"
        if (!hasBackgroundLocationPermission(context)) return "foreground_only"
        return "ok"
    }

    fun getBatteryLevel(context: Context): Int {
        return try {
            val bm = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
            val pct = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
            if (pct in 0..100) pct else -1
        } catch (_: Exception) {
            -1
        }
    }

    @SuppressLint("MissingPermission")
    fun captureFreshLocation(context: Context): Location? {
        if (!hasForegroundLocationPermission(context) || !isGpsEnabled(context)) return null
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
                .filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
            for (provider in providers) {
                val latch = CountDownLatch(1)
                var result: Location? = null
                val signal = CancellationSignal()
                try {
                    lm.getCurrentLocation(provider, signal, context.mainExecutor) { loc ->
                        result = loc
                        latch.countDown()
                    }
                    latch.await(2500, TimeUnit.MILLISECONDS)
                    signal.cancel()
                    if (result != null) return result
                } catch (_: Exception) {
                    signal.cancel()
                }
            }
        }

        // Fallback to most recent location (< 2 minutes old preferred)
        var best: Location? = null
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        for (p in providers) {
            val loc = runCatching { lm.getLastKnownLocation(p) }.getOrNull() ?: continue
            if (best == null || loc.time > best.time) {
                best = loc
            }
        }
        return best
    }

    fun sendLocationPingSync(
        context: Context,
        eventType: String = "ping",
        explicitLoc: Location? = null
    ) {
        val prefs = PrefsManager(context)
        if (!prefs.hasValidAgentSession()) return
        val agentId = prefs.getAgentId()
        val token = prefs.getAgentToken()

        val loc = explicitLoc ?: captureFreshLocation(context)
        val locStatus = evaluateLocationStatus(context, loc)
        val battery = getBatteryLevel(context)

        val payload = JSONObject().apply {
            put("id", agentId)
            put("eventType", eventType)
            put("locationStatus", locStatus)
            put("isMock", isLocationMocked(loc))
            if (battery >= 0) put("batteryPct", battery)
            if (loc != null) {
                put("lat", loc.latitude)
                put("lng", loc.longitude)
                if (loc.hasAccuracy()) put("accuracyM", loc.accuracy.toInt())
            }
        }

        try {
            val builder = Request.Builder()
                .url("${BuildConfig.CRM_BASE_URL}/api/location/ping")
                .post(payload.toString().toRequestBody(jsonType))
            if (token.isNotBlank()) {
                builder.addHeader("Authorization", "Bearer $token")
            }
            val resp = httpClient.newCall(builder.build()).execute()
            val bodyStr = resp.body?.string() ?: "{}"
            resp.close()

            val json = JSONObject(bodyStr)
            if (json.has("fieldTrackNow")) {
                prefs.setTrackFastLive(json.optBoolean("fieldTrackNow", false))
            }
            if (json.has("shouldTrackLocation")) {
                val track = json.optBoolean("shouldTrackLocation", false)
                prefs.setShouldTrackLocation(track)
                if (!track) {
                    FieldLocationService.stop(context)
                }
            }
        } catch (_: Exception) {
            // Retry on next cycle
        }
    }
}
