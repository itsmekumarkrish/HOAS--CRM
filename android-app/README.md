# HOAS- CRM Android Companion App

Native Android companion app for **Option A (SIM-Based Calling + Automatic Recording Sync)**.

## How It Works
1. Wraps `https://hoas-crm-three.vercel.app` inside a native fullscreen `WebView`.
2. Syncs the logged-in telecaller's `agentId` & `agentName` via `HoasAndroidBridge`.
3. `CallStateReceiver` listens for `android.intent.action.PHONE_STATE` (`EXTRA_STATE_IDLE`) after every incoming/outgoing SIM call ends.
4. `RecordingSyncWorker` reads the newest call log entry (`CallLog.Calls`), locates the auto-recorded `.m4a` / `.mp3` / `.amr` file from MediaStore or OEM call-recorder folders (`/Recordings/Call`, `/MIUI/sound_recorder/call_rec`, `/CallRecordings`, etc.), and uploads both to `POST /api/calls/sync` (storing the audio in Vercel Blob and the call log in Neon Postgres).
5. Sends the synced `recordingUrl` back to the CRM WebView (`window.onHoasNativeCallEnded`), opening the **Post-Call Disposition** modal automatically.

## Phone Setup Requirement
- Enable **Auto Call Recording** in each telecaller's Android Phone/Dialer app settings.
- Grant requested **Phone**, **Call Logs**, and **Music & Audio** permissions on first launch.

## Building the APK
### Option 1: GitHub Actions (No Local Disk Space Needed)
Push this repository to GitHub — `.github/workflows/build-android-apk.yml` automatically builds `app-debug.apk` and uploads it as a downloadable Actions artifact.

### Option 2: Android Studio / Local Gradle (~4 GB free disk space required)
1. Open `android-app/` in Android Studio (or install JDK 17 + Android SDK Platform 34 + Build Tools 34.0.0 + Gradle 8.7).
2. Run:
   ```bash
   cd android-app
   gradle assembleDebug
   ```
3. Install `app/build/outputs/apk/debug/app-debug.apk` onto telecaller Android devices.
