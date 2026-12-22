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

    fun setAgentSessionWithToken(agentId: String, agentName: String, token: String) {
        val editor = prefs.edit()
            .putString("agent_id", agentId)
            .putString("agent_name", agentName)
        if (token.isNotBlank()) {
            editor.putString("agent_token", token)
        } else {
            editor.remove("agent_token")
        }
        editor.apply()
    }

    fun setAgentSessionWithConfig(
        agentId: String,
        agentName: String,
        token: String,
        companyPhone: String,
        workSimSlot: Int
    ) {
        val cleanSlot = if (workSimSlot == 1 || workSimSlot == 2) workSimSlot else 0
        val editor = prefs.edit()
            .putString("agent_id", agentId)
            .putString("agent_name", agentName)
            .putString("company_phone", companyPhone.trim())
            .putInt("work_sim_slot", cleanSlot)
        if (token.isNotBlank()) {
            editor.putString("agent_token", token)
        } else {
            editor.remove("agent_token")
        }
        editor.apply()
    }

    fun getAgentId(): String = prefs.getString("agent_id", "") ?: ""
    fun getAgentName(): String = prefs.getString("agent_name", "") ?: ""
    fun getAgentToken(): String = prefs.getString("agent_token", "") ?: ""
    fun getCompanyPhone(): String = prefs.getString("company_phone", "") ?: ""
    fun getWorkSimSlot(): Int = prefs.getInt("work_sim_slot", 0)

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

    fun setCallSyncEnabled(enabled: Boolean) {
        prefs.edit().putBoolean("call_sync_enabled", enabled).apply()
    }

    fun isCallSyncEnabled(): Boolean {
        val id = getAgentId().trim()
        if (id.equals("admin-1", ignoreCase = true)) return false
        return prefs.getBoolean("call_sync_enabled", true)
    }

    fun setPendingRemindersJson(json: String) {
        prefs.edit().putString("pending_followup_reminders_json", json).apply()
    }

    fun getPendingRemindersJson(): String =
        prefs.getString("pending_followup_reminders_json", "[]") ?: "[]"

    @Synchronized
    fun isReminderNotified(key: String): Boolean {
        val csv = prefs.getString("notified_followup_csv", "") ?: ""
        if (csv.isNotBlank() && csv.split('\n').contains(key)) {
            return true
        }
        val legacy = prefs.getStringSet("notified_followup_keys", emptySet()) ?: emptySet()
        return legacy.contains(key)
    }

    @Synchronized
    fun markReminderNotified(key: String) {
        if (key.isBlank()) return
        val current = (prefs.getString("notified_followup_csv", "") ?: "")
            .split('\n')
            .filter { it.isNotBlank() }
            .toMutableList()
        if (!current.contains(key)) {
            current.add(key)
        }
        val trimmed = if (current.size > 150) current.takeLast(150) else current
        prefs.edit().putString("notified_followup_csv", trimmed.joinToString("\n")).apply()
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

    @Synchronized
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

    fun getPendingPostCallJson(): String? = prefs.getString("pending_post_call_json", null)

    fun clearPendingPostCallJson() {
        prefs.edit().remove("pending_post_call_json").apply()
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

    fun setShouldTrackLocation(enabled: Boolean) {
        prefs.edit().putBoolean("should_track_location", enabled).apply()
    }

    fun shouldTrackLocation(): Boolean = prefs.getBoolean("should_track_location", false)

    fun setTrackFastLive(enabled: Boolean) {
        prefs.edit().putBoolean("track_fast_live", enabled).apply()
    }

    fun isTrackFastLive(): Boolean = prefs.getBoolean("track_fast_live", false)

    fun clearAgentSession() {
        prefs.edit()
            .remove("agent_id")
            .remove("agent_name")
            .remove("agent_token")
            .remove("company_phone")
            .remove("work_sim_slot")
            .remove("call_sync_enabled")
            .remove("pending_post_call_json")
            .remove("should_track_location")
            .remove("track_fast_live")
            .apply()
    }

    fun hasPromptedBatteryOptimization(): Boolean =
        prefs.getBoolean("prompted_battery_opt_v1", false)

    fun setPromptedBatteryOptimization() {
        prefs.edit().putBoolean("prompted_battery_opt_v1", true).apply()
    }

    fun setLastSyncDiagnostic(note: String) {
        prefs.edit().putString("last_sync_diag", note.take(180)).apply()
    }

    fun getLastSyncDiagnostic(): String = prefs.getString("last_sync_diag", "") ?: ""
}
