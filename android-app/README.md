# Stream Deck Android App (Samsung Tab S2 / Android 5.0+)

A minimal-energy native Android wrapper (`com.streamdeck.tab`) tailored for older tablets like the **Samsung Galaxy Tab S2 (API 21+)**.

## Key Features
- **Never Turns Off While Running**: Uses `FLAG_KEEP_SCREEN_ON`, `PARTIAL_WAKE_LOCK`, and `WIFI_MODE_FULL` + sticky immersive fullscreen.
- **Minimum Energy**:
  - Pure `#000000` background (turns off OLED pixels on Tab S2 Super AMOLED).
  - Native `setDimMode(true)` lowers hardware screen brightness to `0.01f` instead of putting Android to sleep, keeping WebSockets live with minimal battery drain.
  - Zero third-party Android libraries (~200 KB APK).
- **USB Cable + Wi-Fi Auto-Connect**:
  - Probes `http://127.0.0.1:8420/` first (USB cable via `adb reverse tcp:8420 tcp:8420`).
  - Falls back to your saved Wi-Fi PC URL, or accepts a `deck_url` Intent extra when launched remotely by the Windows Manager app.

## Building & Installing the APK
1. Open `android-app/` in **Android Studio** (or install Android SDK Command-Line Tools / Gradle 8+).
2. Build the APK:
   ```bash
   cd android-app
   ./gradlew assembleDebug
   ```
3. Connect your Samsung Tab S2 via USB (with **Developer Options → USB Debugging** enabled) and install:
   ```bash
   adb install -r app/build/outputs/apk/debug/app-debug.apk
   ```
4. Once installed, you can launch, wake, unlock, and manage it directly from the **Windows Stream Deck Manager** or `/editor`!
