package com.keyown.hoascrm

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.telecom.PhoneAccountHandle
import android.telecom.TelecomManager
import android.telephony.SubscriptionInfo
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject

/**
 * Resolves dual-SIM hardware slots, carrier phone numbers (when exposed by SIM),
 * and CallLog PHONE_ACCOUNT_ID / VIA_NUMBER so ONLY the employee's Company SIM
 * calls and recordings are synced to HOAS CRM.
 */
object SimResolver {

    data class ActiveSim(
        val slot: Int, // 1-based: SIM 1 or SIM 2
        val subscriptionId: Int,
        val iccId: String,
        val label: String,
        val phoneNumber: String
    )

    data class CallPrivacyDecision(
        val shouldSync: Boolean,
        val resolvedSimSlot: Int, // 1 or 2 when synced
        val markPermanentlySkipped: Boolean,
        val reason: String
    )

    fun normalizePhoneKey(raw: String?): String {
        if (raw.isNullOrBlank()) return ""
        val digits = raw.replace(Regex("[^0-9]"), "")
        if (digits.length < 7) return ""
        return if (digits.length > 10) digits.takeLast(10) else digits
    }

    private fun normalizeIccId(raw: String?): String {
        if (raw.isNullOrBlank()) return ""
        return raw.trim().uppercase().trimEnd('F')
    }

    @SuppressLint("MissingPermission", "HardwareIds")
    fun getActiveSims(context: Context): List<ActiveSim> {
        val hasPhoneState = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_PHONE_STATE
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasPhoneState) return emptyList()

        val hasPhoneNumbers = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_PHONE_NUMBERS
        ) == PackageManager.PERMISSION_GRANTED

        val subManager = context.getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as? SubscriptionManager
            ?: return emptyList()

        val list: List<SubscriptionInfo> = try {
            subManager.activeSubscriptionInfoList ?: emptyList()
        } catch (_: SecurityException) {
            emptyList()
        } catch (_: Exception) {
            emptyList()
        }

        val telecomNumbersBySubId = readTelecomNumbersBySubId(context)

        return list.mapNotNull { info ->
            val slot = if (info.simSlotIndex >= 0) info.simSlotIndex + 1 else return@mapNotNull null
            var number = ""
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (hasPhoneNumbers || hasPhoneState) {
                    number = try {
                        subManager.getPhoneNumber(info.subscriptionId) ?: ""
                    } catch (_: SecurityException) {
                        ""
                    } catch (_: Exception) {
                        ""
                    }
                }
            }
            if (number.isBlank()) {
                @Suppress("DEPRECATION")
                number = try {
                    info.number ?: ""
                } catch (_: Exception) {
                    ""
                }
            }
            if (number.isBlank()) {
                number = telecomNumbersBySubId[info.subscriptionId] ?: ""
            }
            val label = info.displayName?.toString()?.takeIf { it.isNotBlank() }
                ?: info.carrierName?.toString()?.takeIf { it.isNotBlank() }
                ?: "SIM $slot"
            ActiveSim(
                slot = slot,
                subscriptionId = info.subscriptionId,
                iccId = info.iccId ?: "",
                label = label,
                phoneNumber = number
            )
        }.sortedBy { it.slot }
    }

    @SuppressLint("MissingPermission")
    private fun readTelecomNumbersBySubId(context: Context): Map<Int, String> {
        val result = mutableMapOf<Int, String>()
        val telecom = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager ?: return result
        val telephony = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
        val handles: List<PhoneAccountHandle> = try {
            telecom.callCapablePhoneAccounts ?: emptyList()
        } catch (_: Exception) {
            emptyList()
        }
        for (handle in handles) {
            try {
                val account = telecom.getPhoneAccount(handle) ?: continue
                val addr = account.address?.schemeSpecificPart
                    ?: account.subscriptionAddress?.schemeSpecificPart
                    ?: ""
                if (addr.isBlank()) continue
                val subId = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && telephony != null) {
                    try {
                        telephony.getSubscriptionId(handle)
                    } catch (_: Exception) {
                        handle.id.toIntOrNull() ?: -1
                    }
                } else {
                    handle.id.toIntOrNull() ?: -1
                }
                if (subId >= 0) {
                    result[subId] = addr
                }
            } catch (_: Exception) {
                // Ignore handle inspection failures
            }
        }
        return result
    }

    fun matchCompanyNumberToSlot(sims: List<ActiveSim>, companyPhone: String): Int? {
        val companyKey = normalizePhoneKey(companyPhone)
        if (companyKey.isBlank()) return null
        val match = sims.firstOrNull { normalizePhoneKey(it.phoneNumber) == companyKey }
        return match?.slot
    }

    fun isIgnoringBatteryOptimizations(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
        return try {
            pm.isIgnoringBatteryOptimizations(context.packageName)
        } catch (_: Exception) {
            true
        }
    }

    fun hasCallLogPermission(context: Context): Boolean =
        ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_CALL_LOG
        ) == PackageManager.PERMISSION_GRANTED

    fun computeBgSyncStatus(context: Context): String {
        val batteryUnrestricted = isIgnoringBatteryOptimizations(context)
        val hasPhoneState = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_PHONE_STATE
        ) == PackageManager.PERMISSION_GRANTED
        val hasCallLog = hasCallLogPermission(context)
        val hasAudio = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_MEDIA_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
        }
        val hasAllFilesAccess = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            true
        }
        if (!CallSyncService.isRunning) return "stopped"
        if (!batteryUnrestricted || !hasPhoneState || !hasCallLog || !hasAudio || !hasAllFilesAccess) {
            return "restricted"
        }
        return "active"
    }

    /**
     * JSON returned to the CRM WebView (`HoasAndroidBridge.getDeviceSimInfo()`)
     * so Profile Drawer can show SIM 1 / SIM 2 labels & auto-match status.
     */
    fun buildDeviceSimInfoJson(context: Context, prefs: PrefsManager): String {
        val hasPhoneState = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_PHONE_STATE
        ) == PackageManager.PERMISSION_GRANTED
        val hasPhoneNumbers = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_PHONE_NUMBERS
        ) == PackageManager.PERMISSION_GRANTED
        val hasCallLog = hasCallLogPermission(context)
        val hasAudio = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_MEDIA_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.READ_EXTERNAL_STORAGE
            ) == PackageManager.PERMISSION_GRANTED
        }
        val hasAllFilesAccess = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            true
        }
        val batteryUnrestricted = isIgnoringBatteryOptimizations(context)
        val bgSyncRunning = CallSyncService.isRunning
        val bgSyncStatus = computeBgSyncStatus(context)
        val sims = getActiveSims(context)
        val matchedSlot = matchCompanyNumberToSlot(sims, prefs.getCompanyPhone())
        val simsArray = JSONArray()
        for (sim in sims) {
            simsArray.put(
                JSONObject().apply {
                    put("slot", sim.slot)
                    put("label", sim.label)
                    if (sim.phoneNumber.isNotBlank()) {
                        put("number", sim.phoneNumber)
                    }
                }
            )
        }
        return JSONObject().apply {
            put("sims", simsArray)
            put("hasPhonePermission", hasPhoneState && hasPhoneNumbers && hasCallLog)
            put("hasAudioPermission", hasAudio)
            put("hasAllFilesAccess", hasAllFilesAccess)
            put("batteryUnrestricted", batteryUnrestricted)
            put("bgSyncRunning", bgSyncRunning)
            put("bgSyncStatus", bgSyncStatus)
            if (matchedSlot != null) {
                put("matchedSlot", matchedSlot)
            } else {
                put("matchedSlot", JSONObject.NULL)
            }
            put("lastSyncDiagnostic", prefs.getLastSyncDiagnostic())
        }.toString()
    }

    /**
     * Maps CallLog.Calls.PHONE_ACCOUNT_ID + VIA_NUMBER back to SIM slot 1 or 2.
     */
    @SuppressLint("MissingPermission")
    fun resolveCallSimSlot(
        context: Context,
        sims: List<ActiveSim>,
        phoneAccountId: String?,
        viaNumber: String?
    ): Int? {
        // 1. Exact phone number match via VIA_NUMBER when carrier provides it
        val viaKey = normalizePhoneKey(viaNumber)
        if (viaKey.isNotBlank()) {
            sims.firstOrNull { normalizePhoneKey(it.phoneNumber) == viaKey }?.let { return it.slot }
        }

        val acct = phoneAccountId?.trim() ?: ""
        if (acct.isNotBlank() && sims.isNotEmpty()) {
            // 2. Direct subscriptionId string match (e.g., "1", "2", "3")
            val acctInt = acct.toIntOrNull()
            if (acctInt != null) {
                sims.firstOrNull { it.subscriptionId == acctInt }?.let { return it.slot }
            }

            // 3. Direct ICCID match (common on Qualcomm / Vivo / OPPO / Xiaomi)
            val normAcctIcc = normalizeIccId(acct)
            if (normAcctIcc.length >= 6) {
                sims.firstOrNull { sim ->
                    val normSimIcc = normalizeIccId(sim.iccId)
                    normSimIcc.isNotBlank() && (
                        normSimIcc.equals(normAcctIcc, ignoreCase = true) ||
                            normAcctIcc.startsWith(normSimIcc) ||
                            normSimIcc.startsWith(normAcctIcc)
                        )
                }?.let { return it.slot }
            }

            // 4. Ask TelecomManager & TelephonyManager (API 30+) using matching PhoneAccountHandle
            val telecom = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
            val telephony = context.getSystemService(Context.TELEPHONY_SERVICE) as? TelephonyManager
            if (telecom != null) {
                val handles: List<PhoneAccountHandle> = try {
                    telecom.callCapablePhoneAccounts ?: emptyList()
                } catch (_: Exception) {
                    emptyList()
                }
                val handleIdx = handles.indexOfFirst { it.id == acct }
                if (handleIdx >= 0) {
                    val handle = handles[handleIdx]
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && telephony != null) {
                        val subId = try {
                            telephony.getSubscriptionId(handle)
                        } catch (_: Exception) {
                            -1
                        }
                        if (subId >= 0) {
                            sims.firstOrNull { it.subscriptionId == subId }?.let { return it.slot }
                        }
                    }
                    // Try handle address against active SIM numbers
                    try {
                        val acctObj = telecom.getPhoneAccount(handle)
                        val addrKey = normalizePhoneKey(
                            acctObj?.address?.schemeSpecificPart
                                ?: acctObj?.subscriptionAddress?.schemeSpecificPart
                        )
                        if (addrKey.isNotBlank()) {
                            sims.firstOrNull { normalizePhoneKey(it.phoneNumber) == addrKey }
                                ?.let { return it.slot }
                        }
                        val labelStr = acctObj?.label?.toString()?.lowercase() ?: ""
                        if (labelStr.isNotBlank()) {
                            sims.firstOrNull { sim ->
                                sim.label.lowercase() == labelStr
                            }?.let { return it.slot }
                        }
                    } catch (_: Exception) {
                        // Ignore
                    }
                    if (handleIdx < sims.size) {
                        return sims[handleIdx].slot
                    }
                }
            }

            // 5. Fallback heuristic on explicit slot markers
            val lower = acct.lowercase()
            if (lower == "sim1" || lower == "slot0" || lower == "sim_1") return 1
            if (lower == "sim2" || lower == "slot1" || lower == "sim_2") return 2
        }

        // Single active SIM -> deterministic slot
        if (sims.size == 1) {
            return sims[0].slot
        }
        return null
    }

    /**
     * Fail-closed privacy filter:
     * Only allows calls from the Company SIM to be read/recorded/synced.
     * Personal SIM calls are marked permanently skipped and NEVER touch recordings or the API.
     */
    fun evaluateCallPrivacy(
        context: Context,
        prefs: PrefsManager,
        phoneAccountId: String?,
        viaNumber: String?
    ): CallPrivacyDecision {
        val hasPhoneState = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_PHONE_STATE
        ) == PackageManager.PERMISSION_GRANTED
        val sims = getActiveSims(context)
        val configuredWorkSlot = prefs.getWorkSimSlot() // 0 = auto, 1 = SIM 1, 2 = SIM 2
        val companyPhone = prefs.getCompanyPhone()
        val companyKey = normalizePhoneKey(companyPhone)
        val viaKey = normalizePhoneKey(viaNumber)

        // If admin/user explicitly pinned SIM 1 or SIM 2, trust that slot even if SubscriptionManager
        // returns empty transiently on a background wake; otherwise fail-closed without phone perm.
        if (sims.isEmpty()) {
            if (hasPhoneState && (configuredWorkSlot == 1 || configuredWorkSlot == 2)) {
                return CallPrivacyDecision(
                    shouldSync = true,
                    resolvedSimSlot = configuredWorkSlot,
                    markPermanentlySkipped = false,
                    reason = "explicit_work_slot_fallback"
                )
            }
            return CallPrivacyDecision(
                shouldSync = false,
                resolvedSimSlot = 0,
                markPermanentlySkipped = false,
                reason = "phone_permission_or_sim_unavailable"
            )
        }
        if (!hasPhoneState) {
            return CallPrivacyDecision(
                shouldSync = false,
                resolvedSimSlot = 0,
                markPermanentlySkipped = false,
                reason = "phone_permission_missing"
            )
        }

        val callSlot = resolveCallSimSlot(context, sims, phoneAccountId, viaNumber)

        // Direct VIA_NUMBER confirmation when auto-detecting by Company Phone
        if (configuredWorkSlot == 0 && companyKey.isNotBlank() && viaKey.isNotBlank()) {
            return if (viaKey == companyKey) {
                CallPrivacyDecision(
                    shouldSync = true,
                    resolvedSimSlot = callSlot ?: 1,
                    markPermanentlySkipped = false,
                    reason = "via_number_matched_company"
                )
            } else {
                CallPrivacyDecision(
                    shouldSync = false,
                    resolvedSimSlot = callSlot ?: 1,
                    markPermanentlySkipped = true,
                    reason = "via_number_personal_sim"
                )
            }
        }

        val allowedSlot: Int? = when {
            configuredWorkSlot == 1 || configuredWorkSlot == 2 -> configuredWorkSlot
            companyKey.isNotBlank() -> matchCompanyNumberToSlot(sims, companyPhone)
            else -> null
        }

        // Positively verified single-SIM device (exactly 1 active SIM): safe unless locked to another slot
        if (sims.size == 1) {
            val activeSlot = sims[0].slot
            if (allowedSlot != null && callSlot != null && callSlot != allowedSlot) {
                return CallPrivacyDecision(
                    shouldSync = false,
                    resolvedSimSlot = callSlot,
                    markPermanentlySkipped = true,
                    reason = "single_sim_slot_mismatch"
                )
            }
            return CallPrivacyDecision(
                shouldSync = true,
                resolvedSimSlot = callSlot ?: activeSlot,
                markPermanentlySkipped = false,
                reason = "single_sim_allowed"
            )
        }

        // Dual-SIM device (2+ SIMs): Fail-closed for employee privacy!
        if (allowedSlot == null) {
            // Hold off syncing until either carrier SIM number matches OR user confirms SIM 1 / SIM 2 in Profile.
            // Do NOT mark permanently skipped so Company SIM calls catch up right after confirmation.
            return CallPrivacyDecision(
                shouldSync = false,
                resolvedSimSlot = callSlot ?: 0,
                markPermanentlySkipped = false,
                reason = "dual_sim_awaiting_company_sim_confirmation"
            )
        }

        if (callSlot == null) {
            // Cannot prove this dual-SIM call came from Company SIM -> fail closed permanently
            return CallPrivacyDecision(
                shouldSync = false,
                resolvedSimSlot = 0,
                markPermanentlySkipped = true,
                reason = "dual_sim_call_slot_indeterminate"
            )
        }

        return if (callSlot == allowedSlot) {
            CallPrivacyDecision(
                shouldSync = true,
                resolvedSimSlot = callSlot,
                markPermanentlySkipped = false,
                reason = "dual_sim_company_matched"
            )
        } else {
            CallPrivacyDecision(
                shouldSync = false,
                resolvedSimSlot = callSlot,
                markPermanentlySkipped = true,
                reason = "dual_sim_personal_sim_blocked"
            )
        }
    }
}
