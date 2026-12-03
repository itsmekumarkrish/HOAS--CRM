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

    fun getAgentId(): String = prefs.getString("agent_id", "") ?: ""
    fun getAgentName(): String = prefs.getString("agent_name", "") ?: ""

    fun hasValidAgentSession(): Boolean {
        val id = getAgentId().trim()
        val name = getAgentName().trim()
        return id.isNotBlank() &&
            name.isNotBlank() &&
            id != "agent-1" &&
            !name.equals("Telecaller", ignoreCase = true)
    }

    fun setAgentRole(role: String) {
        prefs.edit().putString("agent_role", role).apply()
    }

    fun getAgentRole(): String = prefs.getString("agent_role", "employee") ?: "employee"

    fun setPendingRemindersJson(json: String) {
        prefs.edit().putString("pending_followup_reminders_json", json).apply()
    }

    fun getPendingRemindersJson(): String =
        prefs.getString("pending_followup_reminders_json", "[]") ?: "[]"

    fun isReminderNotified(key: String): Boolean {
        val notified = prefs.getStringSet("notified_followup_keys", emptySet()) ?: emptySet()
        return notified.contains(key)
    }

    fun markReminderNotified(key: String) {
        val current = (prefs.getStringSet("notified_followup_keys", emptySet()) ?: emptySet())
            .toMutableList()
        if (!current.contains(key)) {
            current.add(key)
        }
        val trimmed = if (current.size > 120) current.takeLast(120) else current
        prefs.edit().putStringSet("notified_followup_keys", trimmed.toSet()).apply()
    }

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
        markCallLogSynced(callLogId)
    }

    fun getLastSyncedCallLogId(): String? = prefs.getString("last_synced_call_id", null)

    fun isCallLogSynced(callLogId: String): Boolean {
        if (callLogId == getLastSyncedCallLogId()) return true
        val csv = prefs.getString("synced_call_ids_csv", "") ?: ""
        if (csv.isBlank()) return false
        return csv.split(',').contains(callLogId)
    }

    fun markCallLogSynced(callLogId: String) {
        if (callLogId.isBlank()) return
        val current = (prefs.getString("synced_call_ids_csv", "") ?: "")
            .split(',')
            .filter { it.isNotBlank() }
            .toMutableList()
        if (!current.contains(callLogId)) {
            current.add(callLogId)
        }
        val trimmed = if (current.size > 250) current.takeLast(250) else current
        prefs.edit().putString("synced_call_ids_csv", trimmed.joinToString(",")).apply()
    }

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
