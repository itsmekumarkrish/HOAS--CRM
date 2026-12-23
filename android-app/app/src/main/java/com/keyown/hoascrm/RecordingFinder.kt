package com.keyown.hoascrm

import android.content.ContentUris
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File

data class MatchedRecording(
    val fileName: String,
    val mimeType: String,
    val uri: Uri?,
    val directFile: File?
)

/**
 * Searches MediaStore Audio (including RELATIVE_PATH on Android 10+) and recursively
 * scans OEM Call Recorder folders (OnePlus/Oppo/Realme, Samsung, Xiaomi/MIUI, Vivo,
 * Motorola, etc.) to match the audio file written during the SIM call.
 */
object RecordingFinder {

    private val KNOWN_OEM_ROOTS = listOf(
        "Recordings",
        "Recordings/Call",
        "Recordings/Record/Call",
        "Recordings/Voice",
        "Record/Call",
        "Record/CallRecord",
        "Record/Recording",
        "Record/Audio",
        "Call",
        "Call/Record",
        "Music/Recordings",
        "Music/Record",
        "Record",
        "MIUI/sound_recorder",
        "SoundRecorder",
        "Sound Recorder",
        "CallRecordings",
        "CallRecord",
        "VivoRecorder",
        "VivoRecorder/Call",
        "Documents/Recordings",
        "Sounds",
        "Sounds/CallRecord",
        "Recorder",
        "Recorder/Call",
        "PhoneRecord",
        "Audio"
    )

    private val EXCLUDED_KEYWORDS = listOf(
        "whatsapp",
        "telegram",
        "ringtone",
        "notification",
        "alarm",
        "podcast",
        "audiobook"
    )

    private val AUDIO_EXTS = setOf(
        "m4a", "mp3", "amr", "3gp", "3gpp", "wav", "ogg", "aac", "opus", "awb", "flac"
    )

    fun findLatestRecording(
        context: Context,
        callStartMs: Long,
        callEndMs: Long,
        phoneNumber: String?
    ): MatchedRecording? {
        val windowStartSec = (callStartMs - 45_000L) / 1000L
        val boundedEndMs = maxOf(callStartMs, callEndMs) + 60_000L
        val windowEndSec = boundedEndMs / 1000L
        val lastDigits = phoneNumber?.replace(Regex("[^0-9]"), "")?.takeLast(6)

        // 1. Query MediaStore Audio (Android 10-15 friendly via RELATIVE_PATH + DISPLAY_NAME)
        queryMediaUri(
            context = context,
            contentUri = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            windowStartSec = windowStartSec,
            windowEndSec = windowEndSec,
            lastDigits = lastDigits,
            requireAudioExtOrMime = false
        )?.let { return it }

        // 2. Fallback to MediaStore.Files for OEMs (e.g., Vivo Funtouch OS 15) where call recordings are stored as generic audio/docs
        queryMediaUri(
            context = context,
            contentUri = MediaStore.Files.getContentUri("external"),
            windowStartSec = windowStartSec,
            windowEndSec = windowEndSec,
            lastDigits = lastDigits,
            requireAudioExtOrMime = true
        )?.let { return it }

        // 3. Recursive fallback scan across all known OEM call recording folders (bypassed .nomedia when All Files Access is granted)
        return scanOemDirectories(callStartMs - 45_000L, boundedEndMs, lastDigits)
    }

    private fun queryMediaUri(
        context: Context,
        contentUri: Uri,
        windowStartSec: Long,
        windowEndSec: Long,
        lastDigits: String?,
        requireAudioExtOrMime: Boolean
    ): MatchedRecording? {
        val cols = mutableListOf(
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.DATE_MODIFIED,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATA
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            cols.add(MediaStore.MediaColumns.RELATIVE_PATH)
            cols.add(MediaStore.MediaColumns.IS_PENDING)
        }

        val selection = "${MediaStore.MediaColumns.DATE_MODIFIED} >= ? AND ${MediaStore.MediaColumns.DATE_MODIFIED} <= ?"
        val selectionArgs = arrayOf(windowStartSec.toString(), windowEndSec.toString())
        val sortOrder = "${MediaStore.MediaColumns.DATE_MODIFIED} DESC"

        val strongMatches = mutableListOf<MatchedRecording>()
        val fallbackRecent = mutableListOf<MatchedRecording>()

        try {
            context.contentResolver.query(
                contentUri,
                cols.toTypedArray(),
                selection,
                selectionArgs,
                sortOrder
            )?.use { cursor ->
                val idCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns._ID)
                val nameCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.DISPLAY_NAME)
                val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.MIME_TYPE)
                val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.MediaColumns.SIZE)
                val dataCol = cursor.getColumnIndex(MediaStore.MediaColumns.DATA)
                val relCol = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    cursor.getColumnIndex(MediaStore.MediaColumns.RELATIVE_PATH)
                } else -1
                val pendingCol = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    cursor.getColumnIndex(MediaStore.MediaColumns.IS_PENDING)
                } else -1

                while (cursor.moveToNext()) {
                    if (pendingCol >= 0 && cursor.getInt(pendingCol) == 1) continue
                    val sizeBytes = cursor.getLong(sizeCol)
                    if (sizeBytes < 1024L) continue

                    val id = cursor.getLong(idCol)
                    val name = cursor.getString(nameCol) ?: continue
                    val ext = name.substringAfterLast('.', "").lowercase()
                    val rawMime = cursor.getString(mimeCol) ?: ""
                    if (requireAudioExtOrMime && ext !in AUDIO_EXTS && !rawMime.startsWith("audio/", ignoreCase = true)) {
                        continue
                    }
                    val mime = rawMime.takeIf { it.isNotBlank() } ?: guessMime(ext)
                    val dataPath = if (dataCol >= 0) cursor.getString(dataCol) ?: "" else ""
                    val relPath = if (relCol >= 0) cursor.getString(relCol) ?: "" else ""
                    val fullLower = "$relPath/$dataPath/$name".lowercase()

                    if (EXCLUDED_KEYWORDS.any { fullLower.contains(it) }) continue

                    val itemUri = ContentUris.withAppendedId(contentUri, id)
                    val item = MatchedRecording(name, mime, itemUri, null)

                    if (!lastDigits.isNullOrEmpty() && matchesPhoneSuffix(name, lastDigits)) {
                        return item
                    }

                    if (fullLower.contains("call") || fullLower.contains("record")) {
                        strongMatches.add(item)
                    } else if (!requireAudioExtOrMime) {
                        fallbackRecent.add(item)
                    }
                }
            }
        } catch (_: Exception) {
            return null
        }

        return strongMatches.firstOrNull() ?: fallbackRecent.firstOrNull()
    }

    private fun scanOemDirectories(
        windowStartMs: Long,
        windowEndMs: Long,
        lastDigits: String?
    ): MatchedRecording? {
        val candidateDirs = mutableListOf<File>()
        val extRoot = Environment.getExternalStorageDirectory()
        if (extRoot != null) {
            for (rel in KNOWN_OEM_ROOTS) {
                candidateDirs.add(File(extRoot, rel))
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            candidateDirs.add(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_RECORDINGS))
        }
        candidateDirs.add(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC))

        var bestFile: File? = null
        var bestModified = 0L

        for (dir in candidateDirs) {
            if (!dir.exists() || !dir.isDirectory) continue
            val matched = findNewestAudioRecursive(dir, 0, 4, windowStartMs, windowEndMs, lastDigits)
            if (matched != null) {
                if (!lastDigits.isNullOrEmpty() && matchesPhoneSuffix(matched.name, lastDigits)) {
                    return MatchedRecording(matched.name, guessMime(matched.extension.lowercase()), null, matched)
                }
                if (matched.lastModified() > bestModified) {
                    bestModified = matched.lastModified()
                    bestFile = matched
                }
            }
        }

        return bestFile?.let {
            MatchedRecording(it.name, guessMime(it.extension.lowercase()), null, it)
        }
    }

    private fun findNewestAudioRecursive(
        dir: File,
        depth: Int,
        maxDepth: Int,
        windowStartMs: Long,
        windowEndMs: Long,
        lastDigits: String?
    ): File? {
        if (depth > maxDepth) return null
        val children = dir.listFiles() ?: return null
        var best: File? = null
        var bestMod = 0L

        for (entry in children) {
            if (entry.name.startsWith(".")) continue
            if (entry.isDirectory) {
                if (EXCLUDED_KEYWORDS.any { entry.name.lowercase().contains(it) }) continue
                val nested = findNewestAudioRecursive(entry, depth + 1, maxDepth, windowStartMs, windowEndMs, lastDigits)
                if (nested != null) {
                    if (!lastDigits.isNullOrEmpty() && matchesPhoneSuffix(nested.name, lastDigits)) return nested
                    if (nested.lastModified() > bestMod) {
                        bestMod = nested.lastModified()
                        best = nested
                    }
                }
            } else if (entry.isFile && entry.length() >= 1024L) {
                val ext = entry.extension.lowercase()
                if (ext !in AUDIO_EXTS) continue
                val mod = entry.lastModified()
                if (mod in windowStartMs..windowEndMs) {
                    if (!lastDigits.isNullOrEmpty() && matchesPhoneSuffix(entry.name, lastDigits)) return entry
                    if (mod > bestMod) {
                        bestMod = mod
                        best = entry
                    }
                }
            }
        }
        return best
    }

    private fun matchesPhoneSuffix(fileName: String, lastDigits: String): Boolean {
        if (fileName.contains(lastDigits)) return true
        val digitsOnly = fileName.replace(Regex("[^0-9]"), "")
        return digitsOnly.contains(lastDigits)
    }

    private fun guessMime(ext: String): String = when (ext) {
        "mp3" -> "audio/mpeg"
        "wav" -> "audio/wav"
        "ogg", "opus" -> "audio/ogg"
        "amr", "awb" -> "audio/amr"
        "aac" -> "audio/aac"
        "3gp", "3gpp" -> "audio/3gpp"
        else -> "audio/mp4"
    }
}
