package com.keyown.hoascrm

import android.net.Uri
import okhttp3.OkHttpClient

/**
 * Attaches the official Android app User-Agent and optional X-CRM-App-Key header
 * strictly on requests targeting BuildConfig.CRM_BASE_URL (never leaking client keys
 * to external hosts such as Backblaze B2 presigned uploads).
 */
object CrmHttpClient {
    private val crmHost: String? by lazy {
        Uri.parse(BuildConfig.CRM_BASE_URL).host
    }

    fun attachCrmHeaders(builder: OkHttpClient.Builder): OkHttpClient.Builder {
        return builder.addInterceptor { chain ->
            val orig = chain.request()
            val reqHost = orig.url.host
            val isCrmHost = !crmHost.isNullOrBlank() && reqHost.equals(crmHost, ignoreCase = true)
            if (!isCrmHost) {
                chain.proceed(orig)
            } else {
                val next = orig.newBuilder()
                    .header("User-Agent", "HoasAndroidApp/${BuildConfig.VERSION_NAME}")
                if (BuildConfig.CRM_CLIENT_KEY.isNotBlank()) {
                    next.header("X-CRM-App-Key", BuildConfig.CRM_CLIENT_KEY)
                }
                chain.proceed(next.build())
            }
        }
    }

    fun webViewExtraHeaders(): Map<String, String> {
        val key = BuildConfig.CRM_CLIENT_KEY
        return if (key.isNotBlank()) {
            mapOf("X-CRM-App-Key" to key)
        } else {
            emptyMap()
        }
    }
}
