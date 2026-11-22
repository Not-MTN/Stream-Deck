'use strict';

const assert = require('assert');
const dgram = require('dgram');
const fs = require('fs');
const http = require('http');
const path = require('path');

const { createApp } = require('../server/index');
const { SimpleWSClient } = require('../server/websocket');
const { generateQRSvg } = require('../server/qrcode');
const { parseComboToVks, VK_MAP } = require('../server/windows-bridge');
const { AdbBridge, parseAdbDevices, escapeAdbInputText } = require('../server/adb-bridge');
const { DISCOVERY_PORT, MAGIC_QUERY } = require('../server/discovery');

function requestJson(baseUrl, method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, baseUrl);
    const data = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      u,
      {
        method,
        headers: {
          ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c.toString('utf8')));
        res.on('end', () => {
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch (_) {
            json = raw;
          }
          resolve({ status: res.statusCode, headers: res.headers, body: json });
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

async function runTests() {
  console.log('Running Wi-Fi Stream Deck test suite...');

  // 1. ES5 compatibility guard for tablet UI files (Samsung Tab S2 Android 5-7 safety)
  for (const rel of ['public/deck/deck.js', 'public/shared/icons.js']) {
    const code = fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
    assert.ok(!/\bconst\s+/.test(code), `${rel} must be ES5 (found const)`);
    assert.ok(!/\blet\s+/.test(code), `${rel} must be ES5 (found let)`);
    assert.ok(!/=>/.test(code), `${rel} must be ES5 (found arrow function)`);
    assert.ok(!/`/.test(code), `${rel} must be ES5 (found template literal)`);
  }
  console.log('  [PASS] Tablet UI ES5 compatibility check');

  // 2. QR Code SVG check
  const svg = generateQRSvg('http://192.168.1.42:8420');
  assert.ok(svg.startsWith('<svg') && svg.includes('<path'), 'QR SVG should be valid SVG');
  console.log('  [PASS] QR Code SVG generator');

  // 3. Hotkey VK parsing
  const vks = parseComboToVks('Ctrl+Shift+Esc');
  assert.deepStrictEqual(vks, [VK_MAP.CTRL, VK_MAP.SHIFT, VK_MAP.ESC]);
  console.log('  [PASS] Hotkey Virtual-Key parser');

  // 3b. ADB device parser & input escaping
  const parsedDevs = parseAdbDevices(
    'List of devices attached\nR52G901ABC\tdevice product:gts210wifi model:SM_T810 device:gts210wifi\n192.168.1.55:5555\tdevice model:SM_T810\n'
  );
  assert.strictEqual(parsedDevs.length, 2);
  assert.strictEqual(parsedDevs[0].transport, 'usb');
  assert.strictEqual(parsedDevs[0].model, 'SM T810');
  assert.strictEqual(parsedDevs[1].transport, 'wifi');
  assert.strictEqual(escapeAdbInputText('12 34$'), '12%s34\\$');
  console.log('  [PASS] ADB device parser & text escaper');

  // Mock ADB runner for end-to-end USB/Wi-Fi launch API tests
  const adbCalls = [];
  const mockAdb = new AdbBridge(async (bin, args) => {
    adbCalls.push(args);
    const joined = args.join(' ');
    if (joined === 'version') return { ok: true, stdout: 'Android Debug Bridge version 1.0.41' };
    if (joined === 'devices -l') {
      return { ok: true, stdout: 'List of devices attached\nTAB123USB\tdevice model:SM_T810\n' };
    }
    if (joined.includes('reverse tcp:')) return { ok: true, stdout: '' };
    if (joined.includes('dumpsys window')) return { ok: true, stdout: 'mShowingLockscreen=true' };
    if (joined.includes('pm path com.streamdeck.tab')) return { ok: true, stdout: 'package:/data/app/com.streamdeck.tab/base.apk' };
    if (joined.includes('shell ip route')) return { ok: true, stdout: '192.168.1.0/24 dev wlan0 proto kernel scope link src 192.168.1.88' };
    if (joined.includes('connect 192.168.1.88:5555')) return { ok: true, stdout: 'connected to 192.168.1.88:5555' };
    return { ok: true, stdout: '' };
  });

  // 4. Start server on ephemeral port
  const app = createApp({ adb: mockAdb });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Reset to clean state
    await requestJson(baseUrl, 'POST', '/api/deck/reset', {});

    // Static HTML routes
    const deckHtml = await requestJson(baseUrl, 'GET', '/');
    assert.strictEqual(deckHtml.status, 200);
    assert.ok(String(deckHtml.body).includes('deck-grid'), 'Root should serve tablet deck HTML');

    const editorHtml = await requestJson(baseUrl, 'GET', '/editor');
    assert.strictEqual(editorHtml.status, 200);
    assert.ok(String(editorHtml.body).includes('editor-grid'), '/editor should serve editor HTML');

    const dlHtml = await requestJson(baseUrl, 'GET', '/download');
    assert.strictEqual(dlHtml.status, 200);
    assert.ok(String(dlHtml.body).includes('TabStreamDeck.apk'), '/download should serve Android download portal');
    console.log('  [PASS] Tablet, Editor & Android Download Portal HTML routes');

    // Health, network, deck, templates, apk status
    const health = await requestJson(baseUrl, 'GET', '/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.body.ok, true);

    const net = await requestJson(baseUrl, 'GET', '/api/network');
    assert.strictEqual(net.status, 200);
    assert.ok(net.body.qrSvg.includes('<svg'));
    assert.ok(net.body.downloadQrSvg.includes('<svg'));

    const apkStat = await requestJson(baseUrl, 'GET', '/api/apk/status');
    assert.strictEqual(apkStat.status, 200);
    assert.strictEqual(typeof apkStat.body.exists, 'boolean');

    const deckRes = await requestJson(baseUrl, 'GET', '/api/deck');
    assert.strictEqual(deckRes.status, 200);
    assert.ok(deckRes.body.pages.length >= 5);
    assert.ok(deckRes.body.pages.some((p) => p.id === 'spotify'), 'Should include Spotify page');
    assert.ok(deckRes.body.pages.some((p) => p.id === 'apps' && p.buttons.some((b) => b.label === 'Telegram') && p.buttons.some((b) => b.label === 'Steam') && p.buttons.some((b) => b.label === 'Discord')), 'Quick Apps should include Telegram, Steam, Discord');

    const tpls = await requestJson(baseUrl, 'GET', '/api/templates');
    assert.strictEqual(tpls.status, 200);
    assert.ok(tpls.body.templates.length >= 5);
    console.log('  [PASS] Core REST endpoints');

    // Action triggers (button + toggle + multi-action + volume + spotify + popular apps)
    const trigUndo = await requestJson(baseUrl, 'POST', '/api/trigger', { buttonId: 'btn-undo' });
    assert.strictEqual(trigUndo.status, 200);
    assert.strictEqual(trigUndo.body.ok, true);

    const trigSpotify = await requestJson(baseUrl, 'POST', '/api/trigger', { buttonId: 'btn-sp-like' });
    assert.strictEqual(trigSpotify.status, 200);
    assert.strictEqual(trigSpotify.body.ok, true);

    const trigTelegram = await requestJson(baseUrl, 'POST', '/api/trigger', { buttonId: 'btn-app-telegram' });
    assert.strictEqual(trigTelegram.status, 200);
    assert.strictEqual(trigTelegram.body.ok, true);

    const trigToggle1 = await requestJson(baseUrl, 'POST', '/api/trigger', { buttonId: 'btn-call-mute' });
    assert.strictEqual(trigToggle1.body.active, true);
    const trigToggle2 = await requestJson(baseUrl, 'POST', '/api/trigger', { buttonId: 'btn-call-mute' });
    assert.strictEqual(trigToggle2.body.active, false);

    const trigMulti = await requestJson(baseUrl, 'POST', '/api/trigger', { buttonId: 'btn-multi-work' });
    assert.strictEqual(trigMulti.body.ok, true);
    assert.strictEqual(trigMulti.body.steps.length, 3);

    const volSet = await requestJson(baseUrl, 'POST', '/api/volume', { volume: 42 });
    assert.strictEqual(volSet.body.volume, 42);

    const trigNotify = await requestJson(baseUrl, 'POST', '/api/trigger', {
      type: 'notify',
      config: { title: 'Test', text: 'Hello PC' },
      fromEditor: true,
    });
    assert.strictEqual(trigNotify.body.ok, true);

    const trigLockDim = await requestJson(baseUrl, 'POST', '/api/trigger', {
      type: 'system',
      config: { action: 'lock_and_dim' },
      fromEditor: true,
    });
    assert.strictEqual(trigLockDim.body.ok, true);
    assert.strictEqual(trigLockDim.body.clientDim, true);

    // Dual-purpose button holdAction test
    const dEdit = (await requestJson(baseUrl, 'GET', '/api/deck?editor=1')).body;
    dEdit.pages[0].buttons[0].holdAction = { type: 'media', config: { action: 'next' } };
    await requestJson(baseUrl, 'PUT', '/api/deck', dEdit);
    const trigHold = await requestJson(baseUrl, 'POST', '/api/trigger', {
      buttonId: dEdit.pages[0].buttons[0].id,
      hold: true,
    });
    assert.strictEqual(trigHold.body.ok, true);
    assert.strictEqual(trigHold.body.hold, true);
    console.log('  [PASS] Action executor (hotkey, toggle, multi-macro, volume, notify, lock_and_dim, holdAction)');

    // WebSocket real-time communication + live deck broadcast
    const ws = new SimpleWSClient(`ws://127.0.0.1:${port}/ws`);
    await ws.connect();
    const messages = [];
    ws.on('message', (raw) => messages.push(JSON.parse(raw)));

    ws.send({ type: 'hello', role: 'deck', deviceName: 'Test Tab S2' });
    await new Promise((r) => setTimeout(r, 120));
    const initMsg = messages.find((m) => m.type === 'init');
    assert.ok(initMsg && initMsg.deck && initMsg.authenticated === true, 'WS should send init');

    ws.send({ type: 'trigger', requestId: 'ws-1', buttonId: 'btn-play' });
    await new Promise((r) => setTimeout(r, 120));
    const resMsg = messages.find((m) => m.type === 'result' && m.requestId === 'ws-1');
    assert.ok(resMsg && resMsg.ok === true, 'WS trigger should return ok result');

    // Add preset page and verify WS receives deck_updated
    const addTpl = await requestJson(baseUrl, 'POST', '/api/templates/gaming', {});
    assert.strictEqual(addTpl.status, 200);
    await new Promise((r) => setTimeout(r, 120));
    const updMsg = messages.find((m) => m.type === 'deck_updated');
    assert.ok(updMsg && updMsg.deck.pages.some((p) => p.name === 'Gaming & Audio'), 'WS should broadcast deck_updated');

    // Energy-saving power_state + tablet battery telemetry over WS
    ws.send({ type: 'power_state', dimmed: true });
    ws.send({ type: 'tablet_telemetry', battery: { level: 82, charging: true } });
    await new Promise((r) => setTimeout(r, 80));
    const stAfterBat = await requestJson(baseUrl, 'GET', '/api/state');
    assert.ok(stAfterBat.body.clients.some((c) => c.battery && c.battery.level === 82 && c.battery.charging === true), 'Should track tablet battery telemetry');
    ws.send({ type: 'power_state', dimmed: false });
    ws.close();
    console.log('  [PASS] WebSocket handshake, trigger, power_state, battery telemetry, and live broadcast');

    // Installed Windows Apps picker + Custom Button Image upload/serve
    const appsRes = await requestJson(baseUrl, 'GET', '/api/windows/apps');
    assert.strictEqual(appsRes.status, 200);
    assert.ok(Array.isArray(appsRes.body.apps) && appsRes.body.apps.length > 0, 'Should return app list');

    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const icoUpload = await requestJson(baseUrl, 'POST', '/api/icons', { dataUrl: tinyPng });
    assert.strictEqual(icoUpload.status, 200);
    assert.ok(icoUpload.body.url && icoUpload.body.url.startsWith('/icons/'));
    const icoGet = await requestJson(baseUrl, 'GET', icoUpload.body.url);
    assert.strictEqual(icoGet.status, 200);

    // Custom soundboard audio upload, serve, and trigger (tablet + both + open_url auto https)
    const tinyWav = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
    const sndUpload = await requestJson(baseUrl, 'POST', '/api/sounds', { dataUrl: tinyWav, name: 'airhorn' });
    assert.strictEqual(sndUpload.status, 200);
    assert.ok(sndUpload.body.url && sndUpload.body.url.startsWith('/sounds/'));
    const sndList = await requestJson(baseUrl, 'GET', '/api/sounds');
    assert.ok(sndList.body.sounds.some((s) => s.url === sndUpload.body.url));
    const sndGet = await requestJson(baseUrl, 'GET', sndUpload.body.url);
    assert.strictEqual(sndGet.status, 200);
    const trigSfx = await requestJson(baseUrl, 'POST', '/api/trigger', {
      type: 'sound',
      config: { target: 'both', url: sndUpload.body.url },
      fromEditor: true,
    });
    assert.strictEqual(trigSfx.body.ok, true);
    assert.strictEqual(trigSfx.body.clientSound, sndUpload.body.url);
    const trigUrl = await requestJson(baseUrl, 'POST', '/api/trigger', {
      type: 'open_url',
      config: { url: 'youtube.com' },
      fromEditor: true,
    });
    assert.strictEqual(trigUrl.body.ok, true);

    const trigAppVol = await requestJson(baseUrl, 'POST', '/api/trigger', {
      type: 'app_volume',
      config: { processName: 'spotify', action: 'up' },
      fromEditor: true,
    });
    assert.strictEqual(trigAppVol.body.ok, true);
    assert.strictEqual(trigAppVol.body.processName, 'spotify');

    const stMedia = await requestJson(baseUrl, 'GET', '/api/state');
    assert.ok(stMedia.body && typeof stMedia.body.mediaInfo === 'object', 'State should expose mediaInfo');
    assert.ok(typeof stMedia.body.micMuted === 'boolean', 'State should expose micMuted');
    assert.ok(typeof stMedia.body.stats.diskPercent === 'number', 'Stats should include diskPercent');

    // New fixes & features: Wi-Fi diagnose, Audio devices, Mic mute, Clipboard, Nested Folders, Multi-size tiles
    const diagRes = await requestJson(baseUrl, 'GET', '/api/network/diagnose');
    assert.strictEqual(diagRes.status, 200);
    assert.strictEqual(diagRes.body.ok, true);
    assert.ok(Array.isArray(diagRes.body.tips));

    const audioDevs = await requestJson(baseUrl, 'GET', '/api/windows/audio-devices');
    assert.strictEqual(audioDevs.status, 200);
    assert.ok(Array.isArray(audioDevs.body.devices) && audioDevs.body.devices.length > 0);

    const trigMic = await requestJson(baseUrl, 'POST', '/api/trigger', { type: 'mic_mute', config: {}, fromEditor: true });
    assert.strictEqual(trigMic.body.ok, true);
    assert.strictEqual(typeof trigMic.body.micMuted, 'boolean');

    const trigAudioOut = await requestJson(baseUrl, 'POST', '/api/trigger', { type: 'audio_output', config: { deviceName: 'Speakers' }, fromEditor: true });
    assert.strictEqual(trigAudioOut.body.ok, true);

    const clipSet = await requestJson(baseUrl, 'POST', '/api/clipboard', { text: 'DeckClip123' });
    assert.strictEqual(clipSet.body.ok, true);
    const clipGet = await requestJson(baseUrl, 'GET', '/api/clipboard');
    assert.strictEqual(clipGet.body.text, 'DeckClip123');

    const fDeck = (await requestJson(baseUrl, 'GET', '/api/deck?editor=1')).body;
    fDeck.settings.autoDimOnLock = true;
    fDeck.pages[0].buttons.push({
      id: 'btn-test-folder',
      slot: 10,
      colSpan: 2,
      rowSpan: 1,
      label: 'Test Folder',
      icon: 'folder',
      color: '#f59e0b',
      type: 'folder',
      config: {
        cols: 4,
        rows: 3,
        buttons: [
          { id: 'btn-in-folder-1', slot: 0, label: 'Inside', icon: 'zap', color: '#10b981', type: 'notify', config: { title: 'Folder', text: 'Nested OK' } },
        ],
      },
    });
    const fSaved = await requestJson(baseUrl, 'PUT', '/api/deck', fDeck);
    assert.strictEqual(fSaved.body.deck.settings.autoDimOnLock, true);
    const savedFolder = fSaved.body.deck.pages[0].buttons.find((b) => b.id === 'btn-test-folder');
    assert.strictEqual(savedFolder.colSpan, 2);
    const trigNested = await requestJson(baseUrl, 'POST', '/api/trigger', { buttonId: 'btn-in-folder-1' });
    assert.strictEqual(trigNested.body.ok, true);

    // Rotary dial, sound_stop, obs inputs, single-page export/import, schedules, swipeLocked, sim_racing template
    const trigDial = await requestJson(baseUrl, 'POST', '/api/trigger', { type: 'dial_step', config: { mode: 'pc_volume', dir: 'cw', step: 5 }, fromEditor: true });
    assert.strictEqual(trigDial.body.ok, true);
    const trigStopSnd = await requestJson(baseUrl, 'POST', '/api/trigger', { type: 'sound_stop', config: {}, fromEditor: true });
    assert.strictEqual(trigStopSnd.body.clientSoundStop, true);
    const obsInputsRes = await requestJson(baseUrl, 'GET', '/api/obs/inputs');
    assert.strictEqual(obsInputsRes.status, 200);
    assert.ok(Array.isArray(obsInputsRes.body.inputs));

    const addSim = await requestJson(baseUrl, 'POST', '/api/templates/sim_racing', {});
    assert.strictEqual(addSim.status, 200);
    const pagePkg = await requestJson(baseUrl, 'GET', `/api/pages/${addSim.body.page.id}/export`);
    assert.strictEqual(pagePkg.status, 200);
    assert.strictEqual(pagePkg.body.format, 'tab-stream-deck-page-v1');
    const pageImp = await requestJson(baseUrl, 'POST', '/api/pages/import', pagePkg.body);
    assert.strictEqual(pageImp.status, 200);
    assert.strictEqual(pageImp.body.ok, true);

    const sDeck = (await requestJson(baseUrl, 'GET', '/api/deck?editor=1')).body;
    sDeck.settings.swipeLocked = true;
    sDeck.schedules = [{ id: 'sch-1', name: 'Night Dim', enabled: true, time: '23:30', days: [0, 1, 2, 3, 4, 5, 6], action: 'dim', targetId: '' }];
    const sSaved = await requestJson(baseUrl, 'PUT', '/api/deck', sDeck);
    assert.strictEqual(sSaved.body.deck.settings.swipeLocked, true);
    assert.strictEqual(sSaved.body.deck.schedules.length, 1);

    console.log('  [PASS] Windows app picker, custom icons, soundboard, dials, OBS inputs, folders, page export/import, schedules, and Wi-Fi diag');

    // Health + Network QR + Fix Firewall checks
    const health2 = await requestJson(baseUrl, 'GET', '/api/health');
    assert.strictEqual(typeof health2.body.hostname, 'string');
    const net2 = await requestJson(baseUrl, 'GET', '/api/network');
    assert.strictEqual(typeof net2.body.hostname, 'string');
    if (Array.isArray(net2.body.lanAddresses) && net2.body.lanAddresses.length > 0) {
      assert.strictEqual(net2.body.lanAddresses[0].qrSvg.includes('<svg'), true);
      assert.strictEqual(net2.body.lanAddresses[0].downloadQrSvg.includes('<svg'), true);
    }
    const fwFix = await requestJson(baseUrl, 'POST', '/api/network/fix-firewall', {});
    assert.strictEqual(fwFix.status, 200);
    assert.strictEqual(typeof fwFix.body.ok, 'boolean');

    // Community Packs, Device Profiles, Conditional Action, Extended Icons & Telemetry
    const packsRes = await requestJson(baseUrl, 'GET', '/api/packs');
    assert.strictEqual(Array.isArray(packsRes.body.packs) && packsRes.body.packs.length >= 4, true);
    const packInstall = await requestJson(baseUrl, 'POST', '/api/packs/install', { packId: 'pack-streamer-pro' });
    assert.strictEqual(packInstall.body.ok, true);
    assert.strictEqual(packInstall.body.page.name, 'Streamer Pro');

    const devProf = await requestJson(baseUrl, 'POST', '/api/devices/profile', {
      deviceKey: 'dev-test-phone',
      name: 'Android Phone',
      defaultPageId: packInstall.body.page.id,
      layoutMode: 'phone',
    });
    assert.strictEqual(devProf.body.ok, true);
    assert.strictEqual(devProf.body.deck.deviceProfiles['dev-test-phone'].layoutMode, 'phone');

    const condRes = await requestJson(baseUrl, 'POST', '/api/trigger', {
      action: {
        type: 'conditional',
        config: {
          condition: 'app_running',
          processName: 'spotify',
          thenAction: { type: 'notify', config: { title: 'Test', text: 'Spotify Running' } },
          elseAction: { type: 'notify', config: { title: 'Test', text: 'Spotify Closed' } },
        },
      },
    });
    assert.strictEqual(condRes.body.ok, true);
    assert.strictEqual(condRes.body.conditionMatched, true);
    assert.strictEqual(condRes.body.branch, 'then');

    require('../public/shared/icons');
    assert.strictEqual(typeof global.DeckIcons.getCategories, 'function');
    assert.strictEqual(global.DeckIcons.getNames().includes('gauge'), true);
    const pcExtra = await app.bridge.getPcExtra();
    assert.strictEqual(typeof pcExtra.cpuTemp, 'number');
    assert.strictEqual(typeof pcExtra.gpuTemp, 'number');
    console.log('  [PASS] Packs, device profiles, conditional If/Else, icon categories, and sensor telemetry');

    // UDP LAN Auto-Discovery check (send directly to loopback DISCOVERY_PORT if bound)
    if (app.discovery && app.discovery.active) {
      const discOk = await new Promise((resolve) => {
        const sock = dgram.createSocket('udp4');
        const timer = setTimeout(() => { sock.close(); resolve(false); }, 1200);
        sock.on('message', (msg) => {
          clearTimeout(timer);
          sock.close();
          const parsed = JSON.parse(msg.toString('utf8'));
          resolve(parsed.service === 'stream-deck' && parsed.port === port);
        });
        const buf = Buffer.from(MAGIC_QUERY);
        sock.send(buf, 0, buf.length, DISCOVERY_PORT, '127.0.0.1');
      });
      assert.strictEqual(discOk, true, 'DiscoveryResponder should reply with server info');
      console.log('  [PASS] UDP LAN auto-discovery responder');
    }

    const tunnelStatus = await requestJson(baseUrl, 'GET', '/api/network/tunnel');
    assert.strictEqual(tunnelStatus.status, 200);
    assert.strictEqual(tunnelStatus.body.active, false);
    const tunnelStop = await requestJson(baseUrl, 'POST', '/api/network/tunnel/stop', {});
    assert.strictEqual(tunnelStop.status, 200);
    assert.strictEqual(tunnelStop.body.ok, true);

    // ADB USB + Wi-Fi Remote Launch tests
    const adbStat = await requestJson(baseUrl, 'GET', '/api/adb/status');
    assert.strictEqual(adbStat.status, 200);
    assert.strictEqual(adbStat.body.available, true);
    assert.strictEqual(adbStat.body.devices[0].serial, 'TAB123USB');

    const adbRev = await requestJson(baseUrl, 'POST', '/api/adb/reverse', { serial: 'TAB123USB' });
    assert.strictEqual(adbRev.body.ok, true);

    const adbWifi = await requestJson(baseUrl, 'POST', '/api/adb/wifi-enable', { serial: 'TAB123USB' });
    assert.strictEqual(adbWifi.body.ok, true);
    assert.strictEqual(adbWifi.body.target, '192.168.1.88:5555');

    const adbLaunch = await requestJson(baseUrl, 'POST', '/api/adb/launch', {
      serial: 'TAB123USB',
      pin: '4321',
    });
    assert.strictEqual(adbLaunch.body.ok, true);
    assert.strictEqual(adbLaunch.body.mode, 'native_app');
    assert.ok(!JSON.stringify(adbLaunch.body).includes('4321'), 'PIN must never be echoed in response');
    assert.ok(adbCalls.some((c) => c.join(' ').includes('input text 4321')), 'ADB should send unlock PIN');
    assert.ok(adbCalls.some((c) => c.join(' ').includes('com.streamdeck.tab/.MainActivity')), 'ADB should launch Android app');
    const adbRestart = await requestJson(baseUrl, 'POST', '/api/adb/restart', {});
    assert.strictEqual(adbRestart.status, 200);
    assert.strictEqual(adbRestart.body.ok, true);
    assert.strictEqual(adbRestart.body.devices.length, 1);

    const unauthAdb = new AdbBridge(async (_bin, args) => {
      if (args[0] === 'devices') {
        return { ok: true, stdout: 'List of devices attached\nTABUNAUTH unauthorized usb:1-2 model:SM_T813\n', stderr: '' };
      }
      return { ok: true, stdout: '', stderr: '' };
    });
    const unauthRev = await unauthAdb.setupUsbReverse('TABUNAUTH', 8420);
    assert.strictEqual(unauthRev.ok, false);
    assert.ok(unauthRev.message.includes('UNAUTHORIZED'), 'Should explain unauthorized tablet');

    console.log('  [PASS] ADB USB reverse, Wi-Fi ADB enable, ADB restart/unauthorized, and Wake/Unlock/Launch flow');

    // PIN security check
    const curDeck = (await requestJson(baseUrl, 'GET', '/api/deck?editor=1')).body;
    curDeck.settings.pin = '2468';
    await requestJson(baseUrl, 'PUT', '/api/deck', curDeck);

    const unauth = await requestJson(baseUrl, 'GET', '/api/deck');
    assert.strictEqual(unauth.status, 401);

    const badAuth = await requestJson(baseUrl, 'POST', '/api/auth', { pin: '0000' });
    assert.strictEqual(badAuth.status, 401);

    const goodAuth = await requestJson(baseUrl, 'POST', '/api/auth', { pin: '2468' });
    assert.strictEqual(goodAuth.status, 200);
    assert.ok(goodAuth.body.token);

    const authed = await requestJson(baseUrl, 'GET', '/api/deck', undefined, {
      'x-deck-token': goodAuth.body.token,
    });
    assert.strictEqual(authed.status, 200);
    console.log('  [PASS] Wi-Fi PIN protection & token unlock');

    // Clean reset
    await requestJson(baseUrl, 'POST', '/api/deck/reset', {});
  } finally {
    app.shutdown();
  }

  console.log('\nAll tests passed!');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
