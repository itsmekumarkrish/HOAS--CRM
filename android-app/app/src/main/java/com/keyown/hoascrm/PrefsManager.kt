package com.keyown.hoascrm

import android.content.Context

class PrefsManager(context: Context) {
    private val prefs = context.getSharedPreferences("hoas_crm_prefs", Context.MODE_PRIVATE)

    fun setAgentSession(agentId: String, agentName: String) {
        prefs.edit()
            .putString("agent_id", agentId)
            .putString("agent_name", agentName)
            .apply()
    }

    fun getAgentId(): String = prefs.getString("agent_id", "agent-1") ?: "agent-1"
    fun getAgentName(): String = prefs.getString("agent_name", "Telecaller") ?: "Telecaller"

    fun setCallState(state: String, startTimeMs: Long? = null) {
        val editor = prefs.edit().putString("last_phone_state", state)
        if (startTimeMs != null) {
            editor.putLong("active_call_start_ms", startTimeMs)
        }
        editor.apply()
    }

    fun getLastPhoneState(): String = prefs.getString("last_phone_state", "IDLE") ?: "IDLE"
    fun getActiveCallStartMs(): Long = prefs.getLong("active_call_start_ms", 0L)

    fun clearActiveCallStart() {
        prefs.edit().remove("active_call_start_ms").apply()
    }

    fun setLastSyncedCallLogId(callLogId: String) {
        prefs.edit().putString("last_synced_call_id", callLogId).apply()
    }

    fun getLastSyncedCallLogId(): String? = prefs.getString("last_synced_call_id", null)

    fun setPendingPostCallJson(payloadJson: String?) {
        val editor = prefs.edit()
        if (payloadJson == null) {
            editor.remove("pending_post_call_json")
        } else {
            editor.putString("pending_post_call_json", payloadJson)
        }
        editor.apply()
    }

    fun consumePendingPostCallJson(): String? {
        val v = prefs.getString("pending_post_call_json", null)
        if (v != null) {
            prefs.edit().remove("pending_post_call_json").apply()
        }
        return v
    }

    fun setAppForeground(inForeground: Boolean) {
        prefs.edit().putBoolean("app_foreground", inForeground).apply()
    }

    fun isAppForeground(): Boolean = prefs.getBoolean("app_foreground", false)
}
