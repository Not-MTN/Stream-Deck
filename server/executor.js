'use strict';

const http = require('http');
const https = require('https');

function sendHttpRequest({ method = 'GET', url, headers = {}, body = '' }) {
  return new Promise((resolve) => {
    if (!url || !/^https?:\/\//i.test(url)) {
      return resolve({ ok: false, error: 'HTTP URL must start with http:// or https://' });
    }
    let parsed;
    try {
      parsed = new URL(url);
    } catch (err) {
      return resolve({ ok: false, error: err.message });
    }
    const lib = parsed.protocol === 'https:' ? https : http;
    const reqHeaders = { ...headers };
    const hasBody = body && !['GET', 'HEAD'].includes(String(method).toUpperCase());
    if (hasBody && !reqHeaders['Content-Type'] && !reqHeaders['content-type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    const req = lib.request(
      parsed,
      {
        method: String(method).toUpperCase(),
        headers: reqHeaders,
        timeout: 6000,
      },
      (res) => {
        let chunks = '';
        res.on('data', (d) => {
          if (chunks.length < 1024) chunks += d.toString('utf8');
        });
        res.on('end', () => {
          resolve({
            ok: res.statusCode >= 200 && res.statusCode < 400,
            status: res.statusCode,
            preview: chunks.slice(0, 200),
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, error: 'HTTP request timeout' });
    });
    req.on('error', (err) => {
      resolve({ ok: false, error: err.message });
    });
    if (hasBody) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.min(30000, Math.max(0, Number(ms) || 0))));
}

class ActionExecutor {
  constructor({ store, bridge, obs, onLog, onStateChange, getLiveState }) {
    this.store = store;
    this.bridge = bridge;
    this.obs = obs;
    this.onLog = onLog || (() => {});
    this.onStateChange = onStateChange || (() => {});
    this.getLiveState = getLiveState || (() => ({}));
    this.logs = [];
  }

  _recordLog(entry) {
    const item = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ts: Date.now(),
      ...entry,
    };
    this.logs.unshift(item);
    if (this.logs.length > 80) this.logs.length = 80;
    this.onLog(item);
    return item;
  }

  async triggerButton(buttonId, clientMeta = {}) {
    const found = this.store.findButton(buttonId);
    if (!found) {
      return { ok: false, error: `Button not found: ${buttonId}` };
    }
    const { button } = found;
    const isHold = Boolean(clientMeta.hold && button.holdAction && button.holdAction.type);
    const execType = isHold ? button.holdAction.type : button.type;
    const execConfig = isHold ? button.holdAction.config || {} : button.config || {};

    const start = Date.now();
    const res = await this.executeAction(execType, execConfig, button);
    const durationMs = Date.now() - start;

    this._recordLog({
      buttonId: button.id,
      label: isHold ? `${button.label} (Hold)` : button.label,
      type: execType,
      ok: Boolean(res && res.ok),
      simulated: Boolean(res && res.simulated),
      message: (res && (res.message || res.error || (res.status ? `HTTP ${res.status}` : ''))) || 'Done',
      durationMs,
      device: clientMeta.deviceName || 'Deck',
    });

    return { ...res, buttonId: button.id, hold: isHold, durationMs };
  }

  async executeAction(type, config = {}, button = null) {
    switch (type) {
      case 'hotkey':
        return this.bridge.sendHotkey(config.keys);

      case 'media': {
        const res = await this.bridge.tapMediaKey(config.action || 'play_pause');
        if (typeof res.volume === 'number') {
          this.onStateChange({ volume: res.volume, muted: Boolean(res.muted) });
        }
        return res;
      }

      case 'volume_set': {
        const res = await this.bridge.setVolume(config.volume);
        if (typeof res.volume === 'number') {
          this.onStateChange({ volume: res.volume, muted: Boolean(res.muted) });
        }
        return res;
      }

      case 'app_volume': {
        const appName = config.processName || config.app || 'Spotify';
        let mode = config.mode || 'delta';
        let val = config.value !== undefined ? config.value : 10;
        if (config.action === 'up') {
          mode = 'delta';
          val = 10;
        } else if (config.action === 'down') {
          mode = 'delta';
          val = -10;
        } else if (config.action === 'mute') {
          mode = 'mute';
          val = 0;
        } else if (config.action === 'set') {
          mode = 'set';
          val = config.value !== undefined ? config.value : 50;
        }
        const res = await this.bridge.adjustAppVolume({ app: appName, mode, value: val });
        return { ...res, processName: appName };
      }

      case 'mic_mute': {
        const res = await this.bridge.toggleMicMute();
        if (typeof res.micMuted === 'boolean') {
          this.onStateChange({ micMuted: res.micMuted });
        }
        return res;
      }

      case 'audio_output':
        return this.bridge.setAudioDevice(config.deviceName || '');

      case 'clipboard':
        if (config.action === 'set') {
          return this.bridge.setClipboard(config.text || '');
        }
        return this.bridge.getClipboard();

      case 'type_text':
        return this.bridge.typeText(config.text || '', config.mode || 'clipboard');

      case 'launch':
        return this.bridge.launchApp(config.target, config.args || '');

      case 'spotify':
        return this.bridge.spotifyControl(config.action || 'play_pause');

      case 'open_url':
        return this.bridge.openUrl(config.url);

      case 'system':
        return this.bridge.systemAction(config.action);

      case 'notify':
        return this.bridge.showNotification(config.title || 'Stream Deck', config.text || 'Triggered from tablet');

      case 'shell':
        return this.bridge.runShell(config.command, config.shell || 'powershell');

      case 'http':
        return sendHttpRequest({
          method: config.method || 'GET',
          url: config.url,
          headers: config.headers || {},
          body: config.body || '',
        });

      case 'obs':
        return this.obs.execute(config.action, config);

      case 'sound': {
        const target = config.target || 'tablet';
        const clientSound = config.url || config.tone || 'chime';
        const loop = Boolean(config.loop);
        if (target === 'tablet') {
          return { ok: true, clientSound, clientLoop: loop, buttonId: button ? button.id : '', message: 'Playing sound on tablet' };
        }
        let pcPath = config.path || '';
        if (!pcPath && config.url && String(config.url).startsWith('/sounds/')) {
          pcPath = this.store.getSoundFilePath(config.url.replace('/sounds/', '')) || '';
        }
        const pcRes = await this.bridge.playSound(pcPath);
        if (target === 'both') {
          return { ...pcRes, clientSound, clientLoop: loop, buttonId: button ? button.id : '' };
        }
        return pcRes;
      }

      case 'sound_stop':
        return { ok: true, clientSoundStop: true, message: 'Stopped all soundboard audio' };

      case 'obs_mixer': {
        const act = config.action === 'mute' ? 'toggle_mute' : 'set_input_volume';
        return this.obs.execute(act, { inputName: config.inputName || 'Mic/Aux', value: config.value });
      }

      case 'dial':
      case 'dial_step': {
        const dir = config.dir || 'press';
        const mode = config.mode || 'pc_volume';
        const step = Math.max(1, Math.min(25, parseInt(config.step, 10) || 4));
        if (mode === 'pc_volume') {
          if (dir === 'press') {
            const r = await this.bridge.toggleMute();
            if (typeof r.volume === 'number') this.onStateChange({ volume: r.volume, muted: Boolean(r.muted) });
            return r;
          }
          const delta = dir === 'cw' ? step : -step;
          const r = await this.bridge.deltaVolume(delta);
          if (typeof r.volume === 'number') this.onStateChange({ volume: r.volume, muted: Boolean(r.muted) });
          return r;
        }
        if (mode === 'app_volume') {
          const appName = config.processName || config.app || 'Spotify';
          if (dir === 'press') return this.bridge.adjustAppVolume({ app: appName, mode: 'mute', value: 0 });
          return this.bridge.adjustAppVolume({ app: appName, mode: 'delta', value: dir === 'cw' ? step : -step });
        }
        if (mode === 'scroll') {
          if (dir === 'press') return this.bridge.mouseControl({ action: 'click', button: 'left' });
          return this.bridge.mouseControl({ action: 'scroll', delta: dir === 'cw' ? -120 : 120 });
        }
        if (mode === 'obs_input') {
          if (dir === 'press') return this.obs.execute('toggle_mute', { inputName: config.inputName || 'Mic/Aux' });
          return this.obs.execute('set_input_volume', { inputName: config.inputName || 'Mic/Aux', value: config.value });
        }
        if (mode === 'hotkey') {
          const keys = dir === 'cw' ? config.cwKeys : dir === 'ccw' ? config.ccwKeys : config.pressKeys;
          if (!keys) return { ok: true, message: 'Dial step' };
          return this.bridge.sendHotkey(keys);
        }
        return { ok: true, message: `Dial (${dir})` };
      }

      case 'conditional': {
        const cond = config.condition || 'obs_streaming';
        const obsSt = this.obs ? this.obs.getState() : {};
        const live = this.getLiveState() || {};
        let matched = false;
        if (cond === 'obs_streaming') matched = Boolean(obsSt.streaming);
        else if (cond === 'obs_recording') matched = Boolean(obsSt.recording);
        else if (cond === 'pc_muted') matched = Boolean(live.muted);
        else if (cond === 'mic_muted') matched = Boolean(live.micMuted);
        else if (cond === 'app_running') matched = await this.bridge.isProcessRunning(config.processName || '');
        else if (cond === 'time_range') {
          const now = new Date();
          const curM = now.getHours() * 60 + now.getMinutes();
          const toMin = (s) => {
            const p = String(s || '00:00').split(':');
            return (parseInt(p[0], 10) || 0) * 60 + (parseInt(p[1], 10) || 0);
          };
          const a = toMin(config.fromTime || '09:00');
          const b = toMin(config.toTime || '17:00');
          matched = a <= b ? (curM >= a && curM <= b) : (curM >= a || curM <= b);
        }
        const branch = matched ? config.thenAction : config.elseAction;
        if (!branch || !branch.type) {
          return { ok: true, conditionMatched: matched, message: `Condition (${cond}): ${matched ? 'TRUE' : 'FALSE'} (no action)` };
        }
        const subRes = await this.executeAction(branch.type, branch.config || {}, button);
        return { ...subRes, conditionMatched: matched, branch: matched ? 'then' : 'else' };
      }

      case 'toggle': {
        const btnId = button ? button.id : config.id || 'toggle';
        const nextActive = !this.store.toggleStates[btnId];
        this.store.toggleStates[btnId] = nextActive;
        this.onStateChange({ toggleStates: { ...this.store.toggleStates } });
        const branch = nextActive ? config.onAction : config.offAction;
        let subRes = { ok: true };
        if (branch && branch.type) {
          subRes = await this.executeAction(branch.type, branch.config || {});
        }
        return { ...subRes, active: nextActive };
      }

      case 'multi': {
        const steps = Array.isArray(config.steps) ? config.steps : [];
        const results = [];
        for (const step of steps) {
          if (step.type === 'delay') {
            await sleep(step.config && step.config.ms);
            results.push({ ok: true, delay: step.config && step.config.ms });
          } else {
            const r = await this.executeAction(step.type, step.config || {});
            results.push(r);
          }
        }
        const allOk = results.every((r) => r && r.ok !== false);
        return {
          ok: allOk,
          simulated: results.some((r) => r && r.simulated),
          message: `Ran ${steps.length} macro step(s)`,
          steps: results,
        };
      }

      case 'delay':
        await sleep(config.ms || 200);
        return { ok: true, message: `Delayed ${config.ms || 200}ms` };

      case 'nav_page':
      case 'timer':
      case 'widget':
      case 'folder':
      case 'remote_pad':
      case 'dictate':
      case 'stream_chat':
        return { ok: true, clientOnly: true, message: `Handled on tablet (${type})` };

      default:
        return { ok: false, error: `Unsupported action type: ${type}` };
    }
  }
}

module.exports = { ActionExecutor };
