'use strict';

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

function findAdbExecutable() {
  const candidates = [
    process.env.ADB_PATH,
    path.join(ROOT_DIR, 'tools', 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb'),
  ];

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    const userProfile = process.env.USERPROFILE || '';
    if (localAppData) {
      candidates.push(path.join(localAppData, 'Android', 'Sdk', 'platform-tools', 'adb.exe'));
    }
    if (userProfile) {
      candidates.push(path.join(userProfile, 'AppData', 'Local', 'Android', 'Sdk', 'platform-tools', 'adb.exe'));
      candidates.push(path.join(userProfile, 'platform-tools', 'adb.exe'));
    }
    candidates.push('C:\\platform-tools\\adb.exe');
  }

  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return process.platform === 'win32' ? 'adb.exe' : 'adb';
}

function defaultRunner(bin, args, timeoutMs = 8000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err && typeof err.code === 'number' ? err.code : err ? 1 : 0,
        stdout: String(stdout || '').trim(),
        stderr: String(stderr || '').trim(),
        error: err ? err.message : '',
      });
    });
  });
}

function parseAdbDevices(output) {
  const lines = String(output || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const devices = [];
  for (const line of lines) {
    if (line.startsWith('List of devices')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2) continue;
    const serial = parts[0];
    const status = parts[1];
    const meta = {};
    for (let i = 2; i < parts.length; i++) {
      const idx = parts[i].indexOf(':');
      if (idx !== -1) {
        meta[parts[i].slice(0, idx)] = parts[i].slice(idx + 1);
      }
    }
    const isWifi = /^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(serial) || serial.includes('_adb-tls-connect');
    devices.push({
      serial,
      status,
      transport: isWifi ? 'wifi' : 'usb',
      model: meta.model ? meta.model.replace(/_/g, ' ') : meta.device || 'Android Device',
      authorized: status === 'device',
    });
  }
  return devices;
}

function escapeAdbInputText(text) {
  // Android `input text` treats spaces as %s and interprets shell metacharacters.
  // Since execFile avoids shell, we escape characters that Android's `sh -c` on-device parses.
  return String(text || '').replace(/([\\'"`$&|;<>()\[\]{}*?!~\s])/g, (ch) => {
    if (ch === ' ') return '%s';
    return '\\' + ch;
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function findApkFile() {
  const candidates = [
    path.join(ROOT_DIR, 'downloads', 'TabStreamDeck.apk'),
    path.join(ROOT_DIR, 'android-app', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk'),
    path.join(ROOT_DIR, 'android-app', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const stat = fs.statSync(p);
      return {
        exists: true,
        path: p,
        filename: path.basename(p),
        sizeKB: Math.round(stat.size / 1024),
      };
    }
  }
  return { exists: false, path: '', filename: 'TabStreamDeck.apk', sizeKB: 0 };
}

class AdbBridge {
  constructor(runner) {
    this.hasCustomRunner = Boolean(runner);
    this.runner = runner || defaultRunner;
    this.adbPath = findAdbExecutable();
  }

  async run(args, timeoutMs = 8000) {
    this.adbPath = findAdbExecutable();
    return this.runner(this.adbPath, args, timeoutMs);
  }

  async runWithRecovery(args, timeoutMs = 8000) {
    let res = await this.run(args, timeoutMs);
    const combined = `${res.stdout || ''}\n${res.stderr || ''}\n${res.error || ''}`;
    if (!res.ok && /protocol fault|cannot connect to daemon|couldn't read status|connection reset/i.test(combined)) {
      if (!this.hasCustomRunner) {
        await this.run(['kill-server'], 4000);
        await sleep(400);
        await this.run(['start-server'], 6000);
        await sleep(500);
      }
      res = await this.run(args, timeoutMs);
    } else if (/daemon not running|starting now at tcp:/i.test(combined)) {
      await sleep(700);
      res = await this.run(args, timeoutMs);
    }
    return res;
  }

  async restartServer() {
    if (!this.hasCustomRunner) {
      await this.run(['kill-server'], 4000);
      await sleep(450);
      await this.run(['start-server'], 7000);
      await sleep(500);
    }
    const devices = await this.listDevices();
    let diagnostic = '';
    if (devices.length === 0 && process.platform === 'win32' && !this.hasCustomRunner) {
      diagnostic = await this.diagnoseUsbWindows();
    }
    return {
      ok: true,
      devices,
      diagnostic,
      message: devices.length
        ? `ADB restarted · found ${devices.length} device(s)`
        : diagnostic || 'ADB restarted · no devices detected yet',
    };
  }

  async checkStatus() {
    const res = await this.run(['version'], 3000);
    if (!res.ok) {
      return {
        available: false,
        adbPath: this.adbPath,
        error: 'ADB not found. Install Android Platform Tools or run setup-adb-windows.ps1.',
        devices: [],
      };
    }
    const devices = await this.listDevices();
    let diagnostic = '';
    if (devices.length === 0 && process.platform === 'win32' && !this.hasCustomRunner) {
      diagnostic = await this.diagnoseUsbWindows();
    }
    return {
      available: true,
      adbPath: this.adbPath,
      version: (res.stdout.split(/\r?\n/)[0] || '').trim(),
      devices,
      diagnostic,
    };
  }

  async diagnoseUsbWindows() {
    const cmd = 'Get-CimInstance Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "Samsung|Android|ADB|SM-T|Galaxy|MTP" } | Select-Object -ExpandProperty Name';
    const r = await defaultRunner('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], 3500);
    const out = (r.stdout || '').trim();
    if (!out) {
      return 'No Samsung/Android USB device seen by Windows. Try another DATA USB cable or switch USB mode on the tablet notification bar to File Transfer (MTP) or PTP.';
    }
    const first = out.split(/\r?\n/)[0];
    if (!/ADB/i.test(out)) {
      return `Detected (${first}), but missing Samsung ADB USB Driver. Install Samsung Android USB Driver and turn ON USB Debugging in Developer Options (or switch USB mode from MTP to PTP).`;
    }
    return `USB device found (${first}). Check tablet screen & tap Allow USB debugging, or switch USB mode between MTP and PTP if ADB says no device.`;
  }

  async listDevices() {
    const res = await this.runWithRecovery(['devices', '-l'], 6000);
    if (!res.ok) return [];
    return parseAdbDevices(res.stdout);
  }

  async _pickSerial(preferUsb = true) {
    const devices = await this.listDevices();
    if (!devices.length) return '';
    if (preferUsb) {
      const usbAuth = devices.find((d) => d.authorized && d.transport === 'usb');
      if (usbAuth) return usbAuth.serial;
    }
    const anyAuth = devices.find((d) => d.authorized);
    return (anyAuth || devices[0]).serial;
  }

  async setupUsbReverse(serial, port = 8420) {
    const devices = await this.listDevices();
    let targetSerial = serial;
    if (!targetSerial) {
      const usbAuth = devices.find((d) => d.authorized && d.transport === 'usb');
      const anyAuth = devices.find((d) => d.authorized);
      const anyDev = usbAuth || anyAuth || devices[0];
      targetSerial = anyDev ? anyDev.serial : '';
    }
    const chosen = devices.find((d) => d.serial === targetSerial);
    if (!chosen && !this.hasCustomRunner) {
      const diag = process.platform === 'win32' ? await this.diagnoseUsbWindows() : '';
      return {
        ok: false,
        port,
        message: diag || 'No ADB tablet detected. Check USB Debugging is ON, switch USB mode to PTP/MTP, or click Reset ADB.',
      };
    }
    if (chosen && chosen.status === 'unauthorized') {
      return {
        ok: false,
        port,
        message: 'Tablet is UNAUTHORIZED — wake your tablet screen and tap "Allow USB debugging" (check Always allow).',
      };
    }
    if (chosen && chosen.status === 'offline' && !this.hasCustomRunner) {
      await this.run(['reconnect', 'offline'], 3000);
      await sleep(500);
    }
    const args = targetSerial ? ['-s', targetSerial, 'reverse', `tcp:${port}`, `tcp:${port}`] : ['reverse', `tcp:${port}`, `tcp:${port}`];
    const res = await this.runWithRecovery(args, 6000);
    return {
      ok: res.ok,
      port,
      message: res.ok ? `USB tunnel active (tablet localhost:${port} -> PC :${port})` : res.stderr || res.error,
    };
  }

  async getTabletIp(serial) {
    const prefix = serial ? ['-s', serial] : [];
    const res = await this.runWithRecovery([...prefix, 'shell', 'ip', 'route'], 5000);
    if (res.ok && res.stdout) {
      const m = res.stdout.match(/src\s+(\d{1,3}(?:\.\d{1,3}){3})/);
      if (m) return m[1];
    }
    const res2 = await this.runWithRecovery([...prefix, 'shell', 'ip', '-f', 'inet', 'addr', 'show', 'wlan0'], 5000);
    if (res2.ok && res2.stdout) {
      const m2 = res2.stdout.match(/inet\s+(\d{1,3}(?:\.\d{1,3}){3})/);
      if (m2) return m2[1];
    }
    return null;
  }

  async enableWifiAdb(serial, tcpPort = 5555) {
    if (!this.hasCustomRunner) {
      const devices = await this.listDevices();
      if (!devices.length) {
        return { ok: false, error: 'Connect tablet via USB cable first (with USB Debugging ON), then click Enable Wi-Fi ADB.' };
      }
      const chosen = serial ? devices.find((d) => d.serial === serial) : devices[0];
      if (chosen && chosen.status === 'unauthorized') {
        return { ok: false, error: 'Tablet is unauthorized — tap "Allow USB debugging" on your tablet screen first.' };
      }
    }
    const ip = await this.getTabletIp(serial);
    if (!ip) {
      return { ok: false, error: 'Could not detect tablet Wi-Fi IP. Ensure tablet Wi-Fi is on.' };
    }
    const prefix = serial ? ['-s', serial] : [];
    const tcpRes = await this.runWithRecovery([...prefix, 'tcpip', String(tcpPort)], 6000);
    if (!tcpRes.ok) {
      return { ok: false, error: tcpRes.stderr || tcpRes.error || 'Failed to enable tcpip mode' };
    }
    await sleep(1200);
    const connRes = await this.runWithRecovery(['connect', `${ip}:${tcpPort}`], 6000);
    const connected = connRes.ok && !/unable|failed|refused/i.test(connRes.stdout);
    return {
      ok: connected,
      target: `${ip}:${tcpPort}`,
      message: connected ? `Connected wirelessly to ${ip}:${tcpPort}` : connRes.stdout || connRes.stderr,
    };
  }

  async connectWifiAdb(ipOrHostPort) {
    const clean = String(ipOrHostPort || '').trim();
    if (!clean) {
      return { ok: false, target: '', message: 'Enter your tablet IP address first (e.g. 192.168.1.12).' };
    }
    const target = clean.includes(':') ? clean : `${clean}:5555`;
    const res = await this.runWithRecovery(['connect', target], 6000);
    const raw = res.stdout || res.stderr || res.error || '';
    const ok = res.ok && !/unable|failed|refused|cannot connect/i.test(raw);
    return {
      ok,
      target,
      message: ok
        ? raw
        : `${raw || 'Connection refused'} — Note: Wi-Fi ADB requires plugging in USB once & clicking "Enable Wi-Fi ADB". (For normal Wi-Fi Stream Deck control, you do NOT need ADB — just open the Tablet Deck URL or scan the QR code!)`,
    };
  }

  async isPackageInstalled(serial, packageName) {
    const prefix = serial ? ['-s', serial] : [];
    const res = await this.run([...prefix, 'shell', 'pm', 'path', packageName], 4000);
    return res.ok && res.stdout.includes('package:');
  }

  async launchOnTablet({
    serial = '',
    pin = '',
    port = 8420,
    deckUrl = '',
    packageName = 'com.streamdeck.tab',
    activityName = 'com.streamdeck.tab/.MainActivity',
  } = {}) {
    const devices = await this.listDevices();
    if (!devices.length) {
      return { ok: false, error: 'No Android tablet detected over USB or Wi-Fi ADB.' };
    }
    const chosen = serial ? devices.find((d) => d.serial === serial) : devices.find((d) => d.authorized) || devices[0];
    if (!chosen) {
      return { ok: false, error: `Device ${serial} not found.` };
    }
    if (!chosen.authorized) {
      return {
        ok: false,
        error: `Tablet (${chosen.serial}) is "${chosen.status}". Tap "Allow USB debugging" on your Samsung Tab S2 screen.`,
      };
    }

    const prefix = ['-s', chosen.serial];
    const steps = [];

    // 1. Setup USB reverse tunnel automatically if connected via USB cable
    let usbTunnelOk = false;
    if (chosen.transport === 'usb') {
      const rev = await this.setupUsbReverse(chosen.serial, port);
      usbTunnelOk = Boolean(rev && rev.ok);
      steps.push(usbTunnelOk ? 'USB reverse tunnel ready' : 'USB reverse skipped');
    }

    // 2. Wake up screen
    await this.run([...prefix, 'shell', 'input', 'keyevent', '224'], 4000);
    await sleep(350);
    steps.push('Screen woken');

    // 3. Check keyguard / lock state
    const winRes = await this.run([...prefix, 'shell', 'dumpsys', 'window'], 4000);
    const isLocked =
      /mShowingLockscreen=true/i.test(winRes.stdout) ||
      /isStatusBarKeyguard=true/i.test(winRes.stdout) ||
      /KeyguardStateMonitor[\s\S]*isShowing=true/i.test(winRes.stdout);

    if (isLocked || pin) {
      // Dismiss swipe-only lockscreen / bring up PIN prompt on Android 5-7 (Tab S2)
      await this.run([...prefix, 'shell', 'wm', 'dismiss-keyguard'], 3000);
      await this.run([...prefix, 'shell', 'input', 'swipe', '500', '1300', '500', '350', '180'], 3000);
      await sleep(350);

      if (pin) {
        // Never log the actual PIN!
        await this.run([...prefix, 'shell', 'input', 'text', escapeAdbInputText(pin)], 4000);
        await sleep(150);
        await this.run([...prefix, 'shell', 'input', 'keyevent', '66'], 3000);
        await sleep(450);
        steps.push('Unlock PIN sent');
      } else {
        steps.push('Keyguard dismissed');
      }
    }

    // 4. Determine target URL (localhost only if USB reverse succeeded; otherwise PC LAN Wi-Fi URL)
    const fallbackWifiUrl = deckUrl || `http://127.0.0.1:${port}/`;
    const targetUrl =
      chosen.transport === 'usb' && usbTunnelOk
        ? `http://127.0.0.1:${port}/`
        : fallbackWifiUrl;

    // 5. Launch native Android Stream Deck app if installed; otherwise open in Chrome/browser
    const hasNativeApp = await this.isPackageInstalled(chosen.serial, packageName);
    if (hasNativeApp) {
      const launchArgs = [
        ...prefix,
        'shell',
        'am',
        'start',
        '-n',
        activityName,
        '--es',
        'deck_url',
        targetUrl,
        '--ez',
        'keep_awake',
        'true',
      ];
      if (deckUrl && !deckUrl.includes('127.0.0.1')) {
        launchArgs.push('--es', 'wifi_url', deckUrl);
      }
      const launchRes = await this.run(launchArgs, 5000);
      steps.push(launchRes.ok ? 'Launched Stream Deck Android App' : 'App launch failed');
      return {
        ok: launchRes.ok,
        serial: chosen.serial,
        transport: chosen.transport,
        mode: 'native_app',
        steps,
        message: launchRes.ok ? `Launched on ${chosen.model} (${chosen.transport.toUpperCase()})` : launchRes.stderr || launchRes.error,
      };
    }

    // Browser fallback (Chrome / default browser)
    const viewRes = await this.run(
      [...prefix, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', targetUrl],
      5000
    );
    steps.push(viewRes.ok ? 'Opened Stream Deck in Tablet Browser' : 'Browser launch failed');
    return {
      ok: viewRes.ok,
      serial: chosen.serial,
      transport: chosen.transport,
      mode: 'browser_fallback',
      steps,
      message: viewRes.ok
        ? `Opened in browser on ${chosen.model} (${chosen.transport.toUpperCase()})`
        : viewRes.stderr || viewRes.error,
    };
  }

  async installApk(serial = '') {
    const apk = findApkFile();
    if (!apk.exists) {
      return {
        ok: false,
        error: 'APK file not built yet. Run build-android-apk.bat or place TabStreamDeck.apk in downloads/.',
      };
    }
    const targetSerial = serial || (await this._pickSerial(true));
    const prefix = targetSerial ? ['-s', targetSerial] : [];
    let res = await this.run([...prefix, 'install', '-r', '-d', apk.path], 45000);
    let combined = [res.stdout, res.stderr, res.error].filter(Boolean).join(' ').trim();
    let ok = res.ok && /success/i.test(combined);

    if (!ok && /INSTALL_FAILED_UPDATE_INCOMPATIBLE|INSTALL_FAILED_VERSION_DOWNGRADE/i.test(combined)) {
      await this.run([...prefix, 'uninstall', 'com.streamdeck.tab'], 15000);
      res = await this.run([...prefix, 'install', '-r', apk.path], 45000);
      combined = [res.stdout, res.stderr, res.error].filter(Boolean).join(' ').trim();
      ok = res.ok && /success/i.test(combined);
    }

    if (!ok && /INSTALL_FAILED_USER_RESTRICTED|Verify apps/i.test(combined)) {
      combined += ' — Tip: Turn OFF "Verify apps over USB" in Developer options and turn ON "Unknown sources" on your tablet.';
    }

    return {
      ok,
      apk: apk.filename,
      serial: targetSerial || undefined,
      message: ok ? `Installed ${apk.filename} (${apk.sizeKB} KB) on tablet!` : combined || 'Install failed',
    };
  }
}

module.exports = {
  AdbBridge,
  parseAdbDevices,
  escapeAdbInputText,
  findAdbExecutable,
  findApkFile,
};
