package com.keyown.hoascrm

import android.content.ContentUris
import android.content.Context
import android.net.Uri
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
 * Searches MediaStore Audio & common OEM Call Recorder folders (Samsung, Xiaomi/MIUI,
 * OnePlus, Vivo, Oppo, Realme) to match the recording written during the active SIM call.
 */
object RecordingFinder {

    private val KNOWN_OEM_DIRS = listOf(
        "Recordings/Call",
        "Recordings",
        "MIUI/sound_recorder/call_rec",
        "Record/Call",
        "CallRecordings",
        "Music/Recordings/Call Recordings",
        "Sounds/CallRecord",
        "Audio/Call"
    )

    private val AUDIO_EXTS = setOf("m4a", "mp3", "amr", "3gp", "wav", "ogg", "aac", "opus")

    fun findLatestRecording(
        context: Context,
        callStartMs: Long,
        callEndMs: Long,
        phoneNumber: String?
    ): MatchedRecording? {
        val windowStartSec = (callStartMs - 20_000L) / 1000L
        val windowEndSec = (callEndMs + 30_000L) / 1000L
        val lastDigits = phoneNumber?.replace(Regex("[^0-9]"), "")?.takeLast(6)

        // 1. Query MediaStore Audio (works on Android 10–14+ with READ_MEDIA_AUDIO)
        queryMediaStore(context, windowStartSec, windowEndSec, lastDigits)?.let { return it }

        // 2. Fallback scan of known OEM call recording folders
        return scanOemDirectories(callStartMs - 20_000L, callEndMs + 30_000L, lastDigits)
    }

    private fun queryMediaStore(
        context: Context,
        windowStartSec: Long,
        windowEndSec: Long,
        lastDigits: String?
    ): MatchedRecording? {
        val projection = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.MIME_TYPE,
            MediaStore.Audio.Media.DATE_MODIFIED,
            MediaStore.Audio.Media.DATA
        )

        val selection = "${MediaStore.Audio.Media.DATE_MODIFIED} >= ? AND ${MediaStore.Audio.Media.DATE_MODIFIED} <= ?"
        val selectionArgs = arrayOf(windowStartSec.toString(), windowEndSec.toString())
        val sortOrder = "${MediaStore.Audio.Media.DATE_MODIFIED} DESC"

        val candidates = mutableListOf<MatchedRecording>()

        context.contentResolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            projection,
            selection,
            selectionArgs,
            sortOrder
        )?.use { cursor ->
            val idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
            val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
            val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE)
            val dataCol = cursor.getColumnIndex(MediaStore.Audio.Media.DATA)

            while (cursor.moveToNext()) {
                val id = cursor.getLong(idCol)
                val name = cursor.getString(nameCol) ?: continue
                val mime = cursor.getString(mimeCol) ?: "audio/mp4"
                val path = if (dataCol >= 0) cursor.getString(dataCol) ?: "" else ""

                val lowerPath = path.lowercase()
                val lowerName = name.lowercase()
                val looksLikeCallRec = lowerPath.contains("call") ||
                    lowerPath.contains("record") ||
                    lowerName.contains("call") ||
                    lowerName.contains("rec") ||
                    (!lastDigits.isNullOrEmpty() && lowerName.contains(lastDigits))

                if (looksLikeCallRec) {
                    val contentUri = ContentUris.withAppendedId(
                        MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                        id
                    )
                    val match = MatchedRecording(name, mime, contentUri, null)
                    if (!lastDigits.isNullOrEmpty() && lowerName.contains(lastDigits)) {
                        return match
                    }
                    candidates.add(match)
                }
            }
        }

        return candidates.firstOrNull()
    }

    private fun scanOemDirectories(
        windowStartMs: Long,
        windowEndMs: Long,
        lastDigits: String?
    ): MatchedRecording? {
        val root = Environment.getExternalStorageDirectory() ?: return null
        var bestFile: File? = null
        var bestModified = 0L

        for (relPath in KNOWN_OEM_DIRS) {
            val dir = File(root, relPath)
            if (!dir.exists() || !dir.isDirectory) continue

            val files = dir.listFiles() ?: continue
            for (f in files) {
                if (!f.isFile) continue
                val ext = f.extension.lowercase()
                if (ext !in AUDIO_EXTS) continue

                val mod = f.lastModified()
                if (mod in windowStartMs..windowEndMs) {
                    if (!lastDigits.isNullOrEmpty() && f.name.contains(lastDigits)) {
                        return MatchedRecording(f.name, guessMime(ext), null, f)
                    }
                    if (mod > bestModified) {
                        bestModified = mod
                        bestFile = f
                    }
                }
            }
        }

        return bestFile?.let { MatchedRecording(it.name, guessMime(it.extension.lowercase()), null, it) }
    }

    private fun guessMime(ext: String): String = when (ext) {
        "mp3" -> "audio/mpeg"
        "wav" -> "audio/wav"
        "ogg", "opus" -> "audio/ogg"
        "amr" -> "audio/amr"
        else -> "audio/mp4"
    }
}
