'use strict';

const crypto = require('crypto');
const EventEmitter = require('events');
const { SimpleWSClient } = require('./websocket');

class OBSClient extends EventEmitter {
  constructor() {
    super();
    this.ws = null;
    this.config = {
      enabled: false,
      url: 'ws://127.0.0.1:4455',
      password: '',
    };
    this.state = {
      connected: false,
      streaming: false,
      recording: false,
      recordPaused: false,
      replayBuffer: false,
      currentScene: '',
      scenes: [],
      lastError: '',
    };
    this._reqCounter = 0;
    this._pending = new Map();
  }

  configure(cfg) {
    this.config = {
      enabled: Boolean(cfg && cfg.enabled),
      url: (cfg && cfg.url) || 'ws://127.0.0.1:4455',
      password: (cfg && cfg.password) || '',
    };
    if (!this.config.enabled) {
      this.disconnect();
    }
  }

  async connect() {
    this.disconnect();
    if (!this.config.enabled) return false;

    this.state.lastError = '';
    const client = new SimpleWSClient(this.config.url);
    this.ws = client;

    client.on('message', (raw) => this._onMessage(raw));
    client.on('close', () => {
      this.state.connected = false;
      this.emit('state', this.getState());
    });
    client.on('error', (err) => {
      this.state.lastError = err.message;
      this.state.connected = false;
      this.emit('state', this.getState());
    });

    try {
      await client.connect(3500);
      return true;
    } catch (err) {
      this.state.lastError = err.message;
      this.state.connected = false;
      this.emit('state', this.getState());
      return false;
    }
  }

  disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.state.connected = false;
    for (const [, p] of this._pending) {
      clearTimeout(p.timer);
      p.reject(new Error('OBS disconnected'));
    }
    this._pending.clear();
    this.emit('state', this.getState());
  }

  _onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (_) {
      return;
    }

    const op = msg.op;
    const d = msg.d || {};

    if (op === 0) {
      // Hello -> send Identify (op 1)
      let auth;
      if (d.authentication && this.config.password) {
        const { challenge, salt } = d.authentication;
        const secretHash = crypto
          .createHash('sha256')
          .update(this.config.password + salt)
          .digest('base64');
        auth = crypto
          .createHash('sha256')
          .update(secretHash + challenge)
          .digest('base64');
      }
      this.ws.send({
        op: 1,
        d: {
          rpcVersion: 1,
          ...(auth ? { authentication: auth } : {}),
          eventSubscriptions: 33, // General + Scenes + Outputs
        },
      });
    } else if (op === 2) {
      // Identified
      this.state.connected = true;
      this.state.lastError = '';
      this.refreshStatus().catch(() => {});
      this.emit('state', this.getState());
    } else if (op === 5) {
      // Event
      this._handleEvent(d.eventType, d.eventData || {});
    } else if (op === 7) {
      // RequestResponse
      const entry = this._pending.get(d.requestId);
      if (entry) {
        clearTimeout(entry.timer);
        this._pending.delete(d.requestId);
        if (d.requestStatus && d.requestStatus.result) {
          entry.resolve(d.responseData || {});
        } else {
          entry.reject(new Error((d.requestStatus && d.requestStatus.comment) || 'OBS request failed'));
        }
      }
    }
  }

  _handleEvent(type, data) {
    if (type === 'CurrentProgramSceneChanged') {
      this.state.currentScene = data.sceneName || '';
    } else if (type === 'StreamStateChanged') {
      this.state.streaming = Boolean(data.outputActive);
    } else if (type === 'RecordStateChanged') {
      this.state.recording = Boolean(data.outputActive);
    } else if (type === 'ReplayBufferStateChanged') {
      this.state.replayBuffer = Boolean(data.outputActive);
    } else if (type === 'SceneListChanged') {
      this.state.scenes = (data.scenes || []).map((s) => s.sceneName);
    }
    this.emit('state', this.getState());
  }

  request(requestType, requestData = {}) {
    if (!this.ws || !this.state.connected) {
      return Promise.reject(new Error('OBS Studio is not connected'));
    }
    const requestId = `req-${++this._reqCounter}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(requestId);
        reject(new Error(`OBS request timeout: ${requestType}`));
      }, 4000);
      this._pending.set(requestId, { resolve, reject, timer });
      this.ws.send({
        op: 6,
        d: { requestType, requestId, requestData },
      });
    });
  }

  async refreshStatus() {
    if (!this.state.connected) return this.getState();
    try {
      const [scenes, stream, record] = await Promise.all([
        this.request('GetSceneList').catch(() => null),
        this.request('GetStreamStatus').catch(() => null),
        this.request('GetRecordStatus').catch(() => null),
      ]);
      if (scenes) {
        this.state.currentScene = scenes.currentProgramSceneName || '';
        this.state.scenes = (scenes.scenes || []).map((s) => s.sceneName).reverse();
      }
      if (stream) this.state.streaming = Boolean(stream.outputActive);
      if (record) {
        this.state.recording = Boolean(record.outputActive);
        this.state.recordPaused = Boolean(record.outputPaused);
      }
    } catch (_) {}
    this.emit('state', this.getState());
    return this.getState();
  }

  async execute(action, params = {}) {
    if (!this.state.connected) {
      return { ok: false, error: 'OBS Studio not connected (configure OBS WebSocket in Editor -> Settings)' };
    }
    try {
      switch (action) {
        case 'set_scene':
          await this.request('SetCurrentProgramScene', { sceneName: params.sceneName });
          this.state.currentScene = params.sceneName;
          break;
        case 'toggle_stream': {
          const r = await this.request('ToggleStream');
          this.state.streaming = Boolean(r.outputActive);
          break;
        }
        case 'toggle_record': {
          const r = await this.request('ToggleRecord');
          this.state.recording = Boolean(r.outputActive);
          break;
        }
        case 'toggle_record_pause':
          await this.request('ToggleRecordPause');
          break;
        case 'toggle_replay': {
          const r = await this.request('ToggleReplayBuffer');
          this.state.replayBuffer = Boolean(r.outputActive);
          break;
        }
        case 'save_replay':
          await this.request('SaveReplayBuffer');
          break;
        case 'toggle_mute':
          await this.request('ToggleInputMute', { inputName: params.inputName || 'Mic/Aux' });
          break;
        default:
          return { ok: false, error: `Unknown OBS action: ${action}` };
      }
      this.emit('state', this.getState());
      return { ok: true, obs: this.getState() };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  getState() {
    return { ...this.state, enabled: this.config.enabled, url: this.config.url };
  }
}

module.exports = { OBSClient };
