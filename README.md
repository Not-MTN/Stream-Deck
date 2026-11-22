# Wi-Fi Stream Deck (Built for Samsung Tab S2 + Windows PC)

Turn your older tablet (such as a **Samsung Galaxy Tab S2**) into a fast, zero-bloat **Wi-Fi Stream Deck** for your Windows 10/11 PC — with **zero `npm install` dependencies** and a full-featured **PC Visual Deck Studio**.

---

## Download Tagged Releases (`v1.2.0`)
Download ready-to-run builds from **[GitHub Releases](https://github.com/Not-MTN/Stream-Deck/releases)**:
- **Windows PC (`v1.2.0`):** Download **`StreamDeck-Windows.zip`** (or standalone **`StreamDeckManager.exe`**), extract it, install Node.js v18+, and double-click `windows-app\StreamDeckManager.exe` or `start-windows.bat`.
- **Android Tab S2 (`v1.2.0`, Android 5.0+):** Download **`TabStreamDeck.apk`**, place it in `downloads\TabStreamDeck.apk` on your PC, and either click **Install APK to Tablet (USB)** inside the PC Editor or open `http://<PC-IP>:8420/download` on the tablet to install over local HTTP without SSL errors.

---

## Why It Runs Fast on an Old Samsung Tab S2
- **Zero-framework tablet UI (`< 50 KB`)**: Pure ES5 JavaScript + legacy Flexbox rows + inline SVG icons. No React/Vue/Vite overhead, works smoothly even on Android 5.0–7.0 Chrome or Samsung Internet.
- **AMOLED Pure Black + Low-Power Mode**: `#000000` background saves battery on the Tab S2 Super AMOLED display, disables heavy animations/shadows, and includes an optional **OLED Dimmer / Screensaver**.
- **Instant Touch Response**: Eliminates mobile 300ms tap delay and connects over **WebSockets** (with automatic **HTTP XHR fallback**).
- **Sub-10ms Windows Execution**: Uses a single persistent PowerShell + `.NET / user32.dll / CoreAudio` worker on Windows so hotkeys, volume, media keys, and window shortcuts run instantly without spawning new processes on every tap.

---

## Quick Start (Windows 10 / 11 + Samsung Tab S2)

### Option A: Windows Desktop Manager App (Recommended — USB Cable + Wi-Fi + System Tray)
1. Install **Node.js** (v18+ LTS from [nodejs.org](https://nodejs.org/)). No `npm install` is needed!
2. *(Optional for USB cable & remote wake/unlock)* Run `powershell -ExecutionPolicy Bypass -File setup-adb-windows.ps1` to download official `adb.exe` locally, and enable **Developer Options → USB Debugging** on your Tab S2.
3. Run **`windows-app\build-windows-app.bat`** — compiles `StreamDeckManager.exe` using Windows' built-in `.NET` compiler and launches the Tray Manager.
4. From the Manager (or **Launch on Tablet (USB/Wi-Fi)** in `/editor`), plug in via USB cable or connect Wi-Fi ADB, enter your optional tablet PIN, and click **Wake, Unlock & Launch on Tablet**.

### Option B: Quick Browser Start
1. Double-click **`start-windows.bat`** (or run `npm start` in this folder). Your PC browser will open the **Visual Deck Studio** at `http://localhost:8420/editor`.
2. If your tablet cannot connect over Wi-Fi, right-click **`open-firewall.bat`** → **Run as administrator**.
3. On your **Samsung Tab S2**, click **QR Pair** in the PC Editor and scan the QR code, or type the shown `http://192.168.x.x:8420` URL into Chrome / Samsung Internet.
4. *(Recommended)* Install the native minimal-energy Android app in **`android-app/`** (`minSdk 21` for Tab S2), or in Chrome tap **⋮ → Add to Home screen**.

### Installing on an Old Samsung Galaxy Tab S2 (Android 5.0–7.0)
Older tablets often fail HTTPS downloads from modern sites due to expired SSL root certificates or APK v2-only signatures. This project solves that in 3 ways:
1. **Local HTTP Download Portal (No SSL Errors)**: Open `http://<PC-IP>:8420/download` on the tablet (or scan the **APK Download QR** in the Editor's Pair modal). You can install `TabStreamDeck.apk` directly from your PC over local Wi-Fi, or tap **Launch Instant Web Deck** + **Add to Home Screen** for zero-build fullscreen mode.
2. **One-Click USB ADB Install**: Build locally with **`build-android-apk.bat`** (or download `TabStreamDeck-APK` from GitHub Actions into `downloads/TabStreamDeck.apk`), plug in USB, and click **Install APK to Tablet (USB)** in the Editor's **Launch on Tablet** modal.
3. **Android 5.0+ Compatibility**: The APK explicitly enables both **v1 (JAR) + v2 APK signing**, avoids Java 7+ API-24-only socket helpers, allows local HTTP cleartext, and targets `minSdk 21`.

See **`REPORT.md`** for the full architecture, energy-saving design, security notes, and implemented upgrades.

---

## Included Features
- **Visual Drag-and-Drop Grid Editor** (`/editor`): Rearrange or swap buttons, change grid sizes (`4×3`, `5×3`, `6×4`, custom up to `8×6`), manage multiple pages, import/export JSON profiles, and apply preset page templates (*Productivity*, *Gaming & Audio*, *Webhooks & Smart*).
- **16 Action Types**:
  1. **Keyboard Shortcuts / Hotkeys** with interactive **Key Recorder**
  2. **Media & Audio Controls** (Play/Pause, Next, Prev, Stop, Vol +/-, Mute)
  3. **Exact PC Master Volume %** slider + live tablet volume strip
  4. **App / File / URI Launcher** (`calc.exe`, `code`, `steam://...`, custom `.exe` + args)
  5. **Website URL Opener**
  6. **Text Snippet / Macro Typer**
  7. **Windows System & Power** (Lock PC, Snipping Tool, Full Screenshot, Show Desktop, Task Manager, Virtual Desktops, Display Off, Sleep)
  8. **PowerShell / CMD Scripts**
  9. **HTTP Requests & Webhooks** (Home Assistant, Discord, REST APIs)
  10. **OBS Studio WebSocket v5** (Switch Scenes, Stream, Record, Replay Buffer, Mute Audio Input with live status badges)
  11. **Two-State Toggle Buttons** (e.g., Call Mute / Active state)
  12. **Multi-Action Macro Sequences** (chain hotkeys, delays, apps, volume, URLs)
  13. **Soundboard / Tablet Alert Chime**
  14. **Multi-Page / Folder Navigation**
  15. **Countdown / Pomodoro / Stopwatch Timers**
  16. **Live PC Monitor & Clock Widgets** (CPU %, RAM %, Clock/Date)
- **Optional Wi-Fi PIN Lock** to protect your PC on shared networks.

---

## Development & Tests

```bash
npm start   # Starts server on 0.0.0.0:8420
npm test    # Runs automated API, WebSocket, QR, and ES5 compatibility tests
```
