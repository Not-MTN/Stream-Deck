'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { SimpleWSServer } = require('./websocket');
const { generateQRSvg } = require('./qrcode');
const { getSystemStats, getLanAddresses } = require('./stats');
const { OSBridge } = require('./windows-bridge');
const { OBSClient } = require('./obs');
const { DeckStore } = require('./store');
const { ActionExecutor } = require('./executor');
const { AdbBridge, findApkFile } = require('./adb-bridge');
const { DiscoveryResponder } = require('./discovery');
const { TunnelManager } = require('./tunnel');

const PORT = parseInt(process.env.PORT, 10) || 8420;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function createApp(opts = {}) {
  const store = new DeckStore();
  const bridge = new OSBridge();
  const obs = new OBSClient();
  const adb = opts.adb || new AdbBridge();
  const discovery = opts.enableDiscovery === false ? null : new DiscoveryResponder({ httpPort: PORT });
  const tunnel = new TunnelManager();
  const wss = new SimpleWSServer();
  const validTokens = new Set();

  let currentVolume = { volume: 65, muted: false };
  let currentMicMuted = false;
  let currentMediaInfo = { title: '', artist: '', album: '', app: '', playing: false, thumbnail: '' };
  let currentPcExtra = { pcLocked: false, gpuPercent: 0 };
  let lastPcLocked = false;
  let lastAutoSwitchedPageId = null;

  // Sync OBS config from loaded deck
  if (store.deck.settings && store.deck.settings.obs) {
    obs.configure(store.deck.settings.obs);
    if (store.deck.settings.obs.enabled) {
      obs.connect().catch(() => {});
    }
  }

  // Initial volume sample (non-blocking)
  bridge.getVolume().then((res) => {
    if (res && typeof res.volume === 'number') {
      currentVolume = { volume: res.volume, muted: Boolean(res.muted) };
    }
  }).catch(() => {});

  function broadcastClients() {
    const list = Array.from(wss.clients).map((c) => ({
      id: c.id,
      role: c.role,
      deviceId: c.deviceId || '',
      deviceName: c.deviceName,
      ip: c.ip,
      battery: c.battery || null,
      connectedAt: c.connectedAt,
      lastSeen: c.lastSeen,
    }));
    wss.broadcast({ type: 'clients', clients: list }, (c) => c.role === 'editor');
  }

  const executor = new ActionExecutor({
    store,
    bridge,
    obs,
    getLiveState: () => ({ muted: currentVolume.muted, micMuted: currentMicMuted }),
    onLog: (logEntry) => {
      wss.broadcast({ type: 'log', entry: logEntry }, (c) => c.role === 'editor');
    },
    onStateChange: (partial) => {
      if (typeof partial.volume === 'number') {
        currentVolume = { volume: partial.volume, muted: Boolean(partial.muted) };
      }
      wss.broadcast({ type: 'state', ...partial });
    },
  });

  obs.on('state', (obsState) => {
    wss.broadcast({ type: 'state', obs: obsState });
  });

  function isAuthorized(req, providedPinOrToken) {
    const pin = store.deck.settings && store.deck.settings.pin;
    if (!pin) return true;
    const hdrToken = req && req.headers && req.headers['x-deck-token'];
    const hdrPin = req && req.headers && req.headers['x-deck-pin'];
    const candidate = providedPinOrToken || hdrToken || hdrPin || '';
    if (validTokens.has(candidate)) return true;
    return candidate === pin;
  }

  function sanitizeDeckForDeckClient() {
    return store.getDeck(false);
  }

  function buildFullState(forEditor = false) {
    return {
      stats: {
        ...getSystemStats(),
        gpuPercent: currentPcExtra.gpuPercent || 0,
        cpuTemp: currentPcExtra.cpuTemp || 0,
        gpuTemp: currentPcExtra.gpuTemp || 0,
        netDownMbps: currentPcExtra.netDownMbps || 0,
        netUpMbps: currentPcExtra.netUpMbps || 0,
      },
      volume: currentVolume.volume,
      muted: currentVolume.muted,
      micMuted: currentMicMuted,
      mediaInfo: currentMediaInfo,
      obs: obs.getState(),
      toggleStates: store.toggleStates,
      ...(forEditor ? { logs: executor.logs.slice(0, 30) } : {}),
    };
  }

  // Periodic lightweight stats + Now Playing + Mic Mute + Lock check (only when awake clients are connected)
  const statsTimer = setInterval(async () => {
    const awakeClients = Array.from(wss.clients).filter((c) => !c.dimmed);
    if (awakeClients.length === 0) return;
    const stats = getSystemStats();
    try {
      const [m, mic, ex] = await Promise.all([
        bridge.getMediaInfo().catch(() => null),
        bridge.getMicMute().catch(() => null),
        bridge.getPcExtra().catch(() => null),
      ]);
      if (m && m.ok) {
        currentMediaInfo = {
          title: m.title || '',
          artist: m.artist || '',
          album: m.album || '',
          app: m.app || '',
          playing: Boolean(m.playing),
          thumbnail: m.thumbnail || '',
        };
      }
      if (mic && typeof mic.micMuted === 'boolean') {
        currentMicMuted = mic.micMuted;
      }
      if (ex && ex.ok) {
        currentPcExtra = {
          pcLocked: Boolean(ex.pcLocked),
          gpuPercent: ex.gpuPercent || 0,
          cpuTemp: ex.cpuTemp || 0,
          gpuTemp: ex.gpuTemp || 0,
          netDownMbps: ex.netDownMbps || 0,
          netUpMbps: ex.netUpMbps || 0,
        };
        stats.gpuPercent = currentPcExtra.gpuPercent;
        stats.cpuTemp = currentPcExtra.cpuTemp;
        stats.gpuTemp = currentPcExtra.gpuTemp;
        stats.netDownMbps = currentPcExtra.netDownMbps;
        stats.netUpMbps = currentPcExtra.netUpMbps;
        if (store.deck.settings && store.deck.settings.autoDimOnLock && currentPcExtra.pcLocked && !lastPcLocked) {
          wss.broadcast({ type: 'pc_locked', locked: true }, (c) => c.role === 'deck' && !c.dimmed);
        }
        lastPcLocked = currentPcExtra.pcLocked;
      }
    } catch (_) {}
    wss.broadcast({
      type: 'stats',
      stats,
      mediaInfo: currentMediaInfo,
      micMuted: currentMicMuted,
    }, (c) => !c.dimmed);
  }, 3000);
  if (statsTimer.unref) statsTimer.unref();

  // Active Window Auto-Profile Switching (only active when enabled and awake deck clients exist)
  const autoSwitchTimer = setInterval(async () => {
    if (!store.deck.settings || !store.deck.settings.autoSwitchEnabled) return;
    const awakeDecks = Array.from(wss.clients).filter((c) => c.role === 'deck' && c.authenticated && !c.dimmed);
    if (awakeDecks.length === 0) return;
    const res = await bridge.getActiveWindowTitle().catch(() => null);
    const title = res && res.title ? String(res.title) : '';
    if (!title) return;
    const lowerTitle = title.toLowerCase();
    for (const page of store.deck.pages) {
      const rule = (page.autoSwitchMatch || '').trim();
      if (!rule) continue;
      if (lowerTitle.includes(rule.toLowerCase())) {
        if (lastAutoSwitchedPageId !== page.id) {
          lastAutoSwitchedPageId = page.id;
          wss.broadcast(
            { type: 'switch_page', pageId: page.id, windowTitle: title },
            (c) => c.role === 'deck' && c.authenticated && !c.dimmed
          );
        }
        break;
      }
    }
  }, 2000);
  if (autoSwitchTimer.unref) autoSwitchTimer.unref();

  // Scheduled Routines (checks every 15s, triggers once per matching minute)
  const lastScheduleRuns = new Map();
  const scheduleTimer = setInterval(async () => {
    const list = store.deck && Array.isArray(store.deck.schedules) ? store.deck.schedules : [];
    if (list.length === 0) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const curTime = `${hh}:${mm}`;
    const curDay = now.getDay();
    const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${curTime}`;
    for (const sc of list) {
      if (!sc.enabled || sc.time !== curTime) continue;
      if (Array.isArray(sc.days) && !sc.days.includes(curDay)) continue;
      if (lastScheduleRuns.get(sc.id) === minuteKey) continue;
      lastScheduleRuns.set(sc.id, minuteKey);
      if (sc.action === 'button' && sc.targetId) {
        await executor.triggerButton(sc.targetId, { deviceName: 'Schedule: ' + sc.name }).catch(() => {});
      } else if (sc.action === 'page' && sc.targetId) {
        wss.broadcast({ type: 'switch_page', pageId: sc.targetId, windowTitle: 'Routine: ' + sc.name }, (c) => c.role === 'deck' && c.authenticated);
      } else if (sc.action === 'dim') {
        wss.broadcast({ type: 'pc_locked', locked: true }, (c) => c.role === 'deck' && !c.dimmed);
      } else if (sc.action === 'lock') {
        await bridge.systemAction('lock').catch(() => {});
      }
    }
  }, 15000);
  if (scheduleTimer.unref) scheduleTimer.unref();

  // WebSocket handling
  wss.on('connection', (client) => {
    const pinRequired = Boolean(store.deck.settings && store.deck.settings.pin);
    client.authenticated = !pinRequired;

    client.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch (_) {
        return;
      }

      if (msg.type === 'hello') {
        client.role = msg.role === 'editor' ? 'editor' : 'deck';
        client.deviceId = String(msg.deviceId || '').slice(0, 48);
        client.deviceName = String(msg.deviceName || (client.role === 'editor' ? 'PC Editor' : 'Tablet')).slice(0, 40);
        if (!pinRequired || msg.role === 'editor' || isAuthorized(client.req, msg.token || msg.pin)) {
          client.authenticated = true;
        }
        client.send({
          type: 'init',
          authenticated: client.authenticated,
          pinRequired,
          deck: client.authenticated ? sanitizeDeckForDeckClient() : {
            name: store.deck.name,
            settings: {
              theme: store.deck.settings.theme,
              lowPowerMode: store.deck.settings.lowPowerMode,
              pinRequired: true,
            },
            pages: [],
          },
          ...buildFullState(client.role === 'editor'),
        });
        broadcastClients();
        return;
      }

      if (msg.type === 'auth') {
        const pin = store.deck.settings && store.deck.settings.pin;
        if (!pin || msg.pin === pin || validTokens.has(msg.token)) {
          client.authenticated = true;
          const token = crypto.randomBytes(16).toString('hex');
          validTokens.add(token);
          client.send({
            type: 'auth_ok',
            token,
            deck: sanitizeDeckForDeckClient(),
            ...buildFullState(client.role === 'editor'),
          });
        } else {
          client.send({ type: 'auth_error', error: 'Incorrect PIN' });
        }
        return;
      }

      if (msg.type === 'ping') {
        client.send({ type: 'pong', ts: msg.ts || Date.now() });
        return;
      }

      if (msg.type === 'power_state') {
        client.dimmed = Boolean(msg.dimmed);
        return;
      }

      if (msg.type === 'tablet_telemetry') {
        if (msg.battery && typeof msg.battery.level === 'number') {
          client.battery = {
            level: Math.max(0, Math.min(100, Math.round(msg.battery.level))),
            charging: Boolean(msg.battery.charging),
          };
          broadcastClients();
        }
        return;
      }

      if (!client.authenticated) {
        client.send({
          type: 'result',
          requestId: msg.requestId,
          ok: false,
          error: 'PIN authentication required',
        });
        return;
      }

      if (msg.type === 'trigger') {
        const res = await executor.triggerButton(msg.buttonId, {
          deviceName: client.deviceName,
          hold: Boolean(msg.hold),
        });
        client.send({ type: 'result', requestId: msg.requestId, ...res });
        return;
      }

      if (msg.type === 'action') {
        const res = await executor.executeAction(msg.actionType, msg.config || {});
        client.send({ type: 'result', requestId: msg.requestId, ...res });
        return;
      }

      if (msg.type === 'volume_set') {
        const res = await bridge.setVolume(msg.volume);
        if (typeof res.volume === 'number') {
          currentVolume = { volume: res.volume, muted: Boolean(res.muted) };
          wss.broadcast({ type: 'state', volume: currentVolume.volume, muted: currentVolume.muted });
        }
        return;
      }

      if (msg.type === 'mute_toggle') {
        const res = await bridge.toggleMute();
        if (typeof res.volume === 'number') {
          currentVolume = { volume: res.volume, muted: Boolean(res.muted) };
          wss.broadcast({ type: 'state', volume: currentVolume.volume, muted: currentVolume.muted });
        }
        return;
      }

      if (msg.type === 'mouse') {
        await bridge.mouseControl(msg);
        return;
      }

      if (msg.type === 'clipboard_get') {
        const r = await bridge.getClipboard();
        client.send({ type: 'clipboard', requestId: msg.requestId, text: (r && r.text) || '' });
        return;
      }

      if (msg.type === 'clipboard_set') {
        const r = await bridge.setClipboard(msg.text || '');
        client.send({ type: 'result', requestId: msg.requestId, ...r });
        return;
      }

      if (msg.type === 'dial_step') {
        const btnFound = msg.buttonId ? store.findButton(msg.buttonId) : null;
        const cfg = (btnFound && btnFound.button && btnFound.button.config) || msg.config || {};
        const r = await executor.executeAction('dial_step', { ...cfg, dir: msg.dir || 'press', value: msg.value });
        client.send({ type: 'result', requestId: msg.requestId, ...r });
      }
    });
  });

  wss.on('disconnect', () => {
    broadcastClients();
  });

  const DEFAULT_RELEASE_APK_URL = 'https://github.com/Not-MTN/Stream-Deck/releases/latest/download/TabStreamDeck.apk';

function downloadHttpsToFile(urlStr, destPath, redirectsLeft = 6) {
  return new Promise((resolve, reject) => {
    const mod = urlStr.startsWith('https:') ? https : http;
    const req = mod.get(urlStr, { headers: { 'User-Agent': 'TabStreamDeck-PC/1.2.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error('Too many redirects'));
        const nextUrl = new URL(res.headers.location, urlStr).toString();
        return downloadHttpsToFile(nextUrl, destPath, redirectsLeft - 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} downloading APK`));
      }
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      const tmpPath = `${destPath}.tmp`;
      const out = fs.createWriteStream(tmpPath);
      res.pipe(out);
      out.on('finish', () => {
        out.close(() => {
          try {
            const stat = fs.statSync(tmpPath);
            const fd = fs.openSync(tmpPath, 'r');
            const magic = Buffer.alloc(2);
            fs.readSync(fd, magic, 0, 2, 0);
            fs.closeSync(fd);
            if (stat.size < 50000 || magic.toString('ascii') !== 'PK') {
              fs.unlinkSync(tmpPath);
              return reject(new Error('Downloaded file is not a valid APK'));
            }
            fs.renameSync(tmpPath, destPath);
            resolve({ ok: true, path: destPath, sizeKB: Math.round(stat.size / 1024) });
          } catch (e) {
            reject(e);
          }
        });
      });
      out.on('error', reject);
    });
    req.setTimeout(30000, () => {
      req.destroy(new Error('Download timed out'));
    });
    req.on('error', reject);
  });
}

function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      let body = '';
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          reject(new Error('Body too large'));
          req.destroy();
          return;
        }
        body += chunk.toString('utf8');
      });
      req.on('end', () => {
        if (!body) return resolve({});
        try {
          resolve(JSON.parse(body));
        } catch (err) {
          reject(new Error('Invalid JSON'));
        }
      });
      req.on('error', reject);
    });
  }

  function sendJson(res, status, obj) {
    const payload = JSON.stringify(obj);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(payload);
  }

  function serveStatic(res, filePath) {
    const resolved = path.resolve(filePath);
    if (!resolved.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.readFile(resolved, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      });
      res.end(data);
    });
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    // API Routes
    if (pathname.startsWith('/api/')) {
      try {
        if (req.method === 'GET' && pathname === '/api/health') {
          return sendJson(res, 200, {
            ok: true,
            hostname: os.hostname(),
            platform: process.platform,
            uptimeSec: Math.floor(process.uptime()),
          });
        }

        if (req.method === 'GET' && pathname === '/api/network') {
          const addr = server.address();
          const activePort = (addr && addr.port) || PORT;
          const lanAddresses = getLanAddresses(activePort).map((iface) => ({
            ...iface,
            qrSvg: generateQRSvg(iface.url, { margin: 2, dark: '#0f172a', light: '#ffffff' }),
            downloadQrSvg: generateQRSvg(`${iface.url}/download`, { margin: 2, dark: '#0f172a', light: '#ffffff' }),
          }));
          const hostHeader = req.headers.host;
          const primaryUrl = lanAddresses.length
            ? lanAddresses[0].url
            : hostHeader
            ? `http://${hostHeader}`
            : `http://localhost:${activePort}`;
          const qrSvg = lanAddresses.length
            ? lanAddresses[0].qrSvg
            : generateQRSvg(primaryUrl, { margin: 2, dark: '#0f172a', light: '#ffffff' });
          const downloadUrl = `${primaryUrl}/download`;
          const downloadQrSvg = lanAddresses.length
            ? lanAddresses[0].downloadQrSvg
            : generateQRSvg(downloadUrl, { margin: 2, dark: '#0f172a', light: '#ffffff' });
          return sendJson(res, 200, {
            hostname: os.hostname(),
            port: activePort,
            lanAddresses,
            primaryUrl,
            downloadUrl,
            editorUrl: `http://localhost:${activePort}/editor`,
            qrSvg,
            downloadQrSvg,
          });
        }

        if (req.method === 'POST' && pathname === '/api/auth') {
          const body = await readJsonBody(req);
          const pin = store.deck.settings && store.deck.settings.pin;
          if (!pin || body.pin === pin) {
            const token = crypto.randomBytes(16).toString('hex');
            validTokens.add(token);
            return sendJson(res, 200, { ok: true, token });
          }
          return sendJson(res, 401, { ok: false, error: 'Incorrect PIN' });
        }

        if (req.method === 'GET' && pathname === '/api/deck') {
          const forEditor = urlObj.searchParams.get('editor') === '1';
          const pinRequired = Boolean(store.deck.settings && store.deck.settings.pin);
          if (!forEditor && pinRequired && !isAuthorized(req, urlObj.searchParams.get('pin'))) {
            return sendJson(res, 401, {
              ok: false,
              pinRequired: true,
              error: 'PIN required',
            });
          }
          return sendJson(res, 200, sanitizeDeckForDeckClient());
        }

        if (req.method === 'PUT' && pathname === '/api/deck') {
          const body = await readJsonBody(req);
          if (!body || !Array.isArray(body.pages)) {
            return sendJson(res, 400, { ok: false, error: 'Deck payload must include pages array' });
          }
          // Preserve masked secrets if editor sent placeholder
          const existing = store.deck;
          if (body.settings) {
            if (body.settings.pin === undefined) body.settings.pin = existing.settings.pin;
            if (body.settings.obs && body.settings.obs.password === '••••••') {
              body.settings.obs.password = existing.settings.obs.password;
            }
          }
          const prevObs = JSON.stringify(existing.settings.obs || {});
          const saved = store.save(body);
          const nextObs = JSON.stringify(saved.settings.obs || {});
          if (prevObs !== nextObs) {
            obs.configure(saved.settings.obs);
            if (saved.settings.obs.enabled) {
              obs.connect().catch(() => {});
            }
          }
          const sanitized = sanitizeDeckForDeckClient();
          wss.broadcast({ type: 'deck_updated', deck: sanitized }, (c) => c.authenticated);
          return sendJson(res, 200, { ok: true, deck: sanitized });
        }

        if (req.method === 'POST' && pathname === '/api/deck/reset') {
          store.resetToDefault();
          const sanitized = sanitizeDeckForDeckClient();
          wss.broadcast({ type: 'deck_updated', deck: sanitized }, (c) => c.authenticated);
          return sendJson(res, 200, { ok: true, deck: sanitized });
        }

        if (req.method === 'GET' && pathname === '/api/deck/export') {
          const copy = store.getDeck(false);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="stream-deck-profile.json"',
          });
          return res.end(JSON.stringify(copy, null, 2));
        }

        if (req.method === 'POST' && pathname === '/api/deck/import') {
          const body = await readJsonBody(req);
          if (!body || !Array.isArray(body.pages)) {
            return sendJson(res, 400, { ok: false, error: 'Invalid profile JSON' });
          }
          store.save(body);
          const sanitized = sanitizeDeckForDeckClient();
          wss.broadcast({ type: 'deck_updated', deck: sanitized }, (c) => c.authenticated);
          return sendJson(res, 200, { ok: true, deck: sanitized });
        }

        if (req.method === 'GET' && pathname === '/api/templates') {
          return sendJson(res, 200, { templates: store.getTemplates() });
        }

        if (req.method === 'POST' && pathname.startsWith('/api/templates/')) {
          const tplId = pathname.replace('/api/templates/', '');
          const page = store.addPageFromTemplate(tplId);
          if (!page) return sendJson(res, 404, { ok: false, error: 'Template not found' });
          const sanitized = sanitizeDeckForDeckClient();
          wss.broadcast({ type: 'deck_updated', deck: sanitized }, (c) => c.authenticated);
          return sendJson(res, 200, { ok: true, page, deck: sanitized });
        }

        if (req.method === 'POST' && pathname === '/api/devices/profile') {
          const body = await readJsonBody(req);
          const profile = store.setDeviceProfile(body.deviceKey, body);
          const sanitized = sanitizeDeckForDeckClient();
          wss.broadcast({ type: 'deck_updated', deck: sanitized }, (c) => c.authenticated);
          return sendJson(res, 200, { ok: true, profile, deck: sanitized });
        }

        if (req.method === 'GET' && pathname === '/api/packs') {
          return sendJson(res, 200, { packs: store.getCommunityPacks() });
        }

        if (req.method === 'POST' && pathname === '/api/packs/install') {
          const body = await readJsonBody(req);
          const page = store.installCommunityPack(body.packId);
          const sanitized = sanitizeDeckForDeckClient();
          wss.broadcast({ type: 'deck_updated', deck: sanitized }, (c) => c.authenticated);
          return sendJson(res, 200, { ok: true, page, deck: sanitized });
        }

        if (req.method === 'GET' && pathname === '/api/state') {
          const clients = Array.from(wss.clients).map((c) => ({
            id: c.id,
            role: c.role,
            deviceName: c.deviceName,
            ip: c.ip,
            battery: c.battery || null,
            connectedAt: c.connectedAt,
            lastSeen: c.lastSeen,
          }));
          return sendJson(res, 200, { ...buildFullState(true), clients });
        }

        if (req.method === 'GET' && pathname === '/api/windows/apps') {
          const appsRes = await bridge.listInstalledApps();
          return sendJson(res, 200, appsRes);
        }

        if (req.method === 'GET' && pathname === '/api/windows/audio-devices') {
          const devRes = await bridge.listAudioDevices();
          return sendJson(res, 200, devRes);
        }

        if (req.method === 'GET' && pathname === '/api/clipboard') {
          const clip = await bridge.getClipboard();
          return sendJson(res, 200, clip);
        }

        if (req.method === 'POST' && pathname === '/api/clipboard') {
          const body = await readJsonBody(req);
          const clip = await bridge.setClipboard(body.text || '');
          return sendJson(res, 200, clip);
        }

        if (req.method === 'GET' && pathname === '/api/network/diagnose') {
          const addr = server.address();
          const activePort = (addr && addr.port) || PORT;
          const lanAddresses = getLanAddresses(activePort);
          let firewallOk = true;
          let firewallDetail = 'Non-Windows host';
          let networkCategory = 'Private';
          let nodeBlocked = false;
          if (process.platform === 'win32') {
            const fw = await bridge.runShell('netsh advfirewall firewall show rule name="Wi-Fi Stream Deck (TCP 8420)"', 'cmd');
            const portRuleOk = Boolean(fw && fw.ok && /8420/.test(fw.stdout || ''));
            const psCheck = await bridge.runShell(
              '$blk = @(Get-NetFirewallRule -Direction Inbound -Action Block -Enabled True -ErrorAction SilentlyContinue | Where-Object { ($_ | Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue).Program -like "*node.exe" }); ' +
              '$prof = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | Select-Object -ExpandProperty NetworkCategory); ' +
              'Write-Output ("BLK=" + $blk.Count + "|PROF=" + ($prof -join ","))',
              'powershell'
            );
            const psOut = (psCheck && psCheck.stdout) || '';
            const blkMatch = psOut.match(/BLK=(\d+)/);
            nodeBlocked = blkMatch ? parseInt(blkMatch[1], 10) > 0 : false;
            const profMatch = psOut.match(/PROF=([^\r\n]+)/);
            if (profMatch && profMatch[1]) networkCategory = profMatch[1].trim();
            firewallOk = portRuleOk && !nodeBlocked;
            if (nodeBlocked) {
              firewallDetail = 'Windows Firewall is BLOCKING node.exe — click 1-Click Fix Firewall!';
            } else if (!portRuleOk) {
              firewallDetail = 'Firewall rule for TCP 8420 missing — click 1-Click Fix Firewall!';
            } else {
              firewallDetail = `Firewall open (TCP 8420 + UDP 8421 · Wi-Fi profile: ${networkCategory})`;
            }
          }
          const tips = [];
          if (!firewallOk) tips.push('Click "1-Click Fix Firewall" (or run open-firewall.bat as Administrator).');
          if (/Public/i.test(networkCategory)) {
            tips.push('Your Windows Wi-Fi is set to "Public" — switching it to Private or running 1-Click Fix Firewall helps prevent Windows from blocking your tablet.');
          }
          if (lanAddresses.length > 1) tips.push('Multiple network adapters detected — try every URL listed above on your phone/tablet.');
          tips.push('Router blocking Wi-Fi (AP Isolation on Irancell/ISP modems)? Turn on Windows Mobile Hotspot or tablet USB Tethering — the app auto-connects with zero router config!');
          return sendJson(res, 200, {
            ok: true,
            port: activePort,
            lanAddresses,
            firewallOk,
            nodeBlocked,
            networkCategory,
            firewallDetail,
            hotspotUrl: `http://192.168.137.1:${activePort}`,
            tips,
          });
        }

        if (req.method === 'POST' && pathname === '/api/network/fix-firewall') {
          if (process.platform !== 'win32') {
            return sendJson(res, 200, { ok: true, simulated: true, message: 'Firewall helper runs on Windows hosts' });
          }
          const batPath = path.resolve(__dirname, '..', 'open-firewall.bat');
          const r = await bridge.runShell(`Start-Process -Wait -FilePath '${batPath}' -ArgumentList '--nopause' -Verb RunAs`, 'powershell');
          return sendJson(res, 200, { ok: Boolean(r && r.ok), message: r && r.ok ? 'Firewall rules updated for Private & Public Wi-Fi!' : (r && r.error) || 'Cancelled' });
        }

        if (req.method === 'GET' && pathname === '/api/network/tunnel') {
          const st = tunnel.getStatus();
          const curPin = (store.deck.settings && store.deck.settings.pin) || '';
          const qrTarget = st.url && curPin ? `${st.url}/?pin=${encodeURIComponent(curPin)}` : st.url;
          return sendJson(res, 200, {
            ok: true,
            ...st,
            pin: curPin,
            qrSvg: qrTarget ? generateQRSvg(qrTarget, { margin: 2, dark: '#0f172a', light: '#ffffff' }) : '',
          });
        }

        if (req.method === 'POST' && pathname === '/api/network/tunnel/start') {
          const addr = server.address();
          const activePort = (addr && addr.port) || PORT;
          if (!store.deck.settings.pin) {
            store.deck.settings.pin = String(1000 + Math.floor(Math.random() * 9000));
            store.save();
          }
          const resTunnel = await tunnel.start(activePort);
          const qrTarget = resTunnel.url && store.deck.settings.pin
            ? `${resTunnel.url}/?pin=${encodeURIComponent(store.deck.settings.pin)}`
            : resTunnel.url;
          const qrSvg = qrTarget
            ? generateQRSvg(qrTarget, { margin: 2, dark: '#0f172a', light: '#ffffff' })
            : '';
          return sendJson(res, 200, {
            ...resTunnel,
            pin: store.deck.settings.pin,
            qrSvg,
          });
        }

        if (req.method === 'POST' && pathname === '/api/network/tunnel/stop') {
          tunnel.stop();
          return sendJson(res, 200, { ok: true, ...tunnel.getStatus() });
        }

        if (req.method === 'GET' && pathname === '/api/live-fetch') {
          const targetUrl = urlObj.searchParams.get('url') || '';
          const jsonPath = urlObj.searchParams.get('path') || '';
          if (!/^https?:\/\//i.test(targetUrl)) {
            return sendJson(res, 400, { ok: false, error: 'Missing http/https url' });
          }
          const val = await new Promise((resolve) => {
            const mod = targetUrl.startsWith('https:') ? https : http;
            const r = mod.get(targetUrl, { timeout: 4000, headers: { 'User-Agent': 'TabStreamDeck/1.1' } }, (resp) => {
              let raw = '';
              resp.on('data', (c) => { if (raw.length < 131072) raw += c.toString('utf8'); });
              resp.on('end', () => {
                let out = raw.trim();
                if (jsonPath) {
                  try {
                    let obj = JSON.parse(raw);
                    for (const part of jsonPath.split('.').filter(Boolean)) {
                      obj = obj && obj[part];
                    }
                    out = obj !== undefined && obj !== null ? String(obj) : '';
                  } catch (_) {}
                }
                resolve({ ok: resp.statusCode >= 200 && resp.statusCode < 400, value: out.slice(0, 80) });
              });
            });
            r.on('error', (err) => resolve({ ok: false, value: '', error: err.message }));
            r.on('timeout', () => { r.destroy(); resolve({ ok: false, value: '', error: 'Timeout' }); });
          });
          return sendJson(res, 200, val);
        }

        if (req.method === 'POST' && pathname === '/api/icons') {
          const body = await readJsonBody(req);
          const url = store.saveCustomIcon(body.dataUrl);
          if (!url) return sendJson(res, 400, { ok: false, error: 'Unsupported image format (use PNG/JPG/WebP/GIF)' });
          return sendJson(res, 200, { ok: true, url });
        }

        if (req.method === 'GET' && pathname === '/api/sounds') {
          return sendJson(res, 200, { sounds: store.listCustomSounds() });
        }

        if (req.method === 'POST' && pathname === '/api/sounds') {
          const body = await readJsonBody(req);
          const saved = store.saveCustomSound(body.dataUrl, body.name || 'sfx');
          if (!saved) return sendJson(res, 400, { ok: false, error: 'Unsupported audio format (use MP3/WAV/OGG/M4A)' });
          return sendJson(res, 200, { ok: true, ...saved });
        }

        if (req.method === 'GET' && pathname === '/api/obs/inputs') {
          return sendJson(res, 200, { ok: true, connected: obs.state.connected, inputs: obs.state.inputs || [] });
        }

        if (req.method === 'GET' && pathname.startsWith('/api/pages/') && pathname.endsWith('/export')) {
          const pid = decodeURIComponent(pathname.slice('/api/pages/'.length, -'/export'.length));
          const pkg = store.exportPage(pid);
          if (!pkg) return sendJson(res, 404, { ok: false, error: 'Page not found' });
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="${pid}.deckpage.json"`,
          });
          return res.end(JSON.stringify(pkg, null, 2));
        }

        if (req.method === 'POST' && pathname === '/api/pages/import') {
          const body = await readJsonBody(req);
          const page = store.importPage(body);
          const sanitized = sanitizeDeckForDeckClient();
          wss.broadcast({ type: 'deck_updated', deck: sanitized }, (c) => c.authenticated);
          return sendJson(res, 200, { ok: true, page, deck: sanitized });
        }

        if (req.method === 'POST' && pathname === '/api/trigger') {
          const body = await readJsonBody(req);
          if (!body.fromEditor && !isAuthorized(req, body.pin || body.token)) {
            return sendJson(res, 401, { ok: false, error: 'PIN required' });
          }
          if (body.buttonId) {
            const result = await executor.triggerButton(body.buttonId, {
              deviceName: body.deviceName || (body.fromEditor ? 'Editor Test' : 'Tablet HTTP'),
              hold: Boolean(body.hold),
            });
            return sendJson(res, 200, result);
          }
          const actObj = body.action && body.action.type ? body.action : body;
          if (actObj.type) {
            const result = await executor.executeAction(actObj.type, actObj.config || {});
            return sendJson(res, 200, result);
          }
          return sendJson(res, 400, { ok: false, error: 'Provide buttonId or type' });
        }

        if (req.method === 'POST' && pathname === '/api/volume') {
          const body = await readJsonBody(req);
          if (!body.fromEditor && !isAuthorized(req, body.pin || body.token)) {
            return sendJson(res, 401, { ok: false, error: 'PIN required' });
          }
          let result;
          if (body.action === 'toggle_mute') {
            result = await bridge.toggleMute();
          } else {
            result = await bridge.setVolume(body.volume);
          }
          if (typeof result.volume === 'number') {
            currentVolume = { volume: result.volume, muted: Boolean(result.muted) };
            wss.broadcast({ type: 'state', volume: currentVolume.volume, muted: currentVolume.muted });
          }
          return sendJson(res, 200, result);
        }

        if (req.method === 'POST' && pathname === '/api/obs/reconnect') {
          const body = await readJsonBody(req);
          if (body && body.url) {
            store.deck.settings.obs = {
              enabled: body.enabled !== undefined ? Boolean(body.enabled) : true,
              url: body.url,
              password: body.password === '••••••' ? store.deck.settings.obs.password : body.password || '',
            };
            store.save(store.deck);
            obs.configure(store.deck.settings.obs);
          }
          const ok = await obs.connect();
          return sendJson(res, 200, { ok, obs: obs.getState() });
        }

        if (req.method === 'GET' && pathname === '/api/adb/status') {
          const status = await adb.checkStatus();
          return sendJson(res, 200, status);
        }

        if (req.method === 'POST' && pathname === '/api/adb/restart') {
          const result = await adb.restartServer();
          return sendJson(res, 200, result);
        }

        if (req.method === 'POST' && pathname === '/api/adb/reverse') {
          const body = await readJsonBody(req);
          const addr = server.address();
          const activePort = (addr && addr.port) || PORT;
          const result = await adb.setupUsbReverse(body.serial || '', activePort);
          return sendJson(res, 200, result);
        }

        if (req.method === 'POST' && pathname === '/api/adb/wifi-enable') {
          const body = await readJsonBody(req);
          const result = await adb.enableWifiAdb(body.serial || '', body.tcpPort || 5555);
          return sendJson(res, 200, result);
        }

        if (req.method === 'POST' && pathname === '/api/adb/wifi-connect') {
          const body = await readJsonBody(req);
          const result = await adb.connectWifiAdb(body.target || '');
          return sendJson(res, 200, result);
        }

        if (req.method === 'GET' && pathname === '/api/apk/status') {
          const apk = findApkFile();
          return sendJson(res, 200, {
            exists: apk.exists,
            filename: apk.filename,
            sizeKB: apk.sizeKB,
            downloadUrl: '/download/TabStreamDeck.apk',
          });
        }

        if (req.method === 'POST' && pathname === '/api/apk/fetch-release') {
          const destPath = path.resolve(__dirname, '..', 'downloads', 'TabStreamDeck.apk');
          const result = await downloadHttpsToFile(DEFAULT_RELEASE_APK_URL, destPath);
          return sendJson(res, 200, {
            ok: true,
            filename: 'TabStreamDeck.apk',
            sizeKB: result.sizeKB,
            message: `Downloaded TabStreamDeck.apk (${result.sizeKB} KB) to PC`,
          });
        }

        if (req.method === 'POST' && pathname === '/api/adb/install') {
          const body = await readJsonBody(req);
          const result = await adb.installApk(body.serial || '');
          return sendJson(res, 200, result);
        }

        if (req.method === 'POST' && pathname === '/api/adb/launch') {
          const body = await readJsonBody(req);
          const addr = server.address();
          const activePort = (addr && addr.port) || PORT;
          const lan = getLanAddresses(activePort);
          const deckUrl = body.deckUrl || (lan.length ? lan[0].url + '/' : `http://127.0.0.1:${activePort}/`);
          const result = await adb.launchOnTablet({
            serial: body.serial || '',
            pin: body.pin || '',
            port: activePort,
            deckUrl,
          });
          return sendJson(res, 200, result);
        }

        return sendJson(res, 404, { ok: false, error: 'API route not found' });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    }

    // UI & Static Routes
    if (pathname === '/' || pathname === '/deck' || pathname === '/deck/') {
      return serveStatic(res, path.join(PUBLIC_DIR, 'deck', 'index.html'));
    }
    if (pathname === '/editor' || pathname === '/editor/') {
      return serveStatic(res, path.join(PUBLIC_DIR, 'editor', 'index.html'));
    }
    if (pathname === '/download' || pathname === '/download/') {
      return serveStatic(res, path.join(PUBLIC_DIR, 'download', 'index.html'));
    }
    if (pathname === '/download/TabStreamDeck.apk') {
      const apk = findApkFile();
      if (!apk.exists) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('TabStreamDeck.apk not found yet. Click "Download APK to PC" in the Editor or run build-android-apk.bat.');
        return;
      }
      const stat = fs.statSync(apk.path);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Disposition': 'attachment; filename="TabStreamDeck.apk"',
        'Content-Length': stat.size,
        'Accept-Ranges': 'none',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store, no-cache',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(apk.path).pipe(res);
      return;
    }

    if (pathname.startsWith('/sounds/')) {
      const soundPath = store.getSoundFilePath(pathname.replace('/sounds/', ''));
      if (!soundPath) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Sound not found');
        return;
      }
      const stat = fs.statSync(soundPath);
      const ext = path.extname(soundPath).toLowerCase();
      const mime = ext === '.mp3' ? 'audio/mpeg' : ext === '.ogg' ? 'audio/ogg' : ext === '.m4a' ? 'audio/mp4' : ext === '.webm' ? 'audio/webm' : 'audio/wav';
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': stat.size,
        'Cache-Control': 'public, max-age=86400',
      });
      fs.createReadStream(soundPath).pipe(res);
      return;
    }

    if (pathname.startsWith('/icons/')) {
      const iconPath = store.getIconFilePath(pathname.replace('/icons/', ''));
      if (!iconPath) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Icon not found');
        return;
      }
      fs.readFile(iconPath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(iconPath).toLowerCase();
        const mime = ext === '.jpg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : ext === '.gif' ? 'image/gif' : 'image/png';
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=86400' });
        res.end(data);
      });
      return;
    }

    // Serve static files from /public
    const rel = pathname.replace(/^\/+/, '');
    return serveStatic(res, path.join(PUBLIC_DIR, rel));
  });

  server.on('upgrade', (req, socket, head) => {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (urlObj.pathname === '/ws') {
      wss.handleUpgrade(req, socket, head);
    } else {
      socket.destroy();
    }
  });

  if (discovery) {
    server.on('listening', () => {
      const addr = server.address();
      discovery.start(addr && addr.port ? addr.port : PORT);
    });
  }

  function shutdown() {
    clearInterval(statsTimer);
    clearInterval(autoSwitchTimer);
    clearInterval(scheduleTimer);
    if (discovery) discovery.stop();
    tunnel.stop();
    obs.disconnect();
    wss.closeAll();
    bridge.shutdown();
    server.close();
  }

  return { server, store, bridge, obs, adb, discovery, wss, executor, shutdown };
}

if (require.main === module) {
  const app = createApp();
  app.server.listen(PORT, HOST, () => {
    const lan = getLanAddresses(PORT);
    console.log('');
    console.log('=======================================================');
    console.log('  Wi-Fi & USB Stream Deck Server is running!');
    console.log('=======================================================');
    console.log(`  PC Visual Editor : http://localhost:${PORT}/editor`);
    if (lan.length > 0) {
      lan.forEach((iface, i) => {
        const tag = i === 0 ? ' (Recommended for Tab S2)' : '';
        console.log(`  Tablet Deck URL  : ${iface.url}  [${iface.interface}]${tag}`);
      });
    } else {
      console.log(`  Tablet Deck URL  : http://localhost:${PORT}`);
    }
    console.log('=======================================================');
    console.log('');

    if (process.argv.includes('--launch-tablet') || process.env.AUTO_LAUNCH_TABLET === '1') {
      const deckUrl = lan.length ? lan[0].url + '/' : `http://127.0.0.1:${PORT}/`;
      app.adb.launchOnTablet({ port: PORT, deckUrl }).then((r) => {
        console.log('  [Auto-Launch Tablet]', r.message || r.error || '');
      }).catch(() => {});
    }
  });

  process.on('SIGINT', () => {
    app.shutdown();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    app.shutdown();
    process.exit(0);
  });
}

module.exports = { createApp };
