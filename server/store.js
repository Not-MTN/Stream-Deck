'use strict';

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_PATH = path.join(ROOT_DIR, 'config', 'default-deck.json');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const ICONS_DIR = path.join(DATA_DIR, 'icons');
const SOUNDS_DIR = path.join(DATA_DIR, 'sounds');
const DECK_PATH = path.join(DATA_DIR, 'deck.json');

const PAGE_TEMPLATES = {
  spotify: {
    name: 'Spotify Controls',
    icon: 'spotify',
    cols: 4,
    rows: 3,
    autoSwitchMatch: 'Spotify',
    buttons: [
      { id: 'tpl-sp-back', slot: 0, label: 'Home', icon: 'arrow_left', color: '#64748b', type: 'nav_page', config: { pageId: 'home' } },
      { id: 'tpl-sp-open', slot: 1, label: 'Open Spotify', icon: 'spotify', color: '#1db954', type: 'spotify', config: { action: 'open' } },
      { id: 'tpl-sp-play', slot: 2, label: 'Play / Pause', icon: 'play_pause', color: '#1db954', type: 'spotify', config: { action: 'play_pause' } },
      { id: 'tpl-sp-like', slot: 3, label: 'Like Song', icon: 'heart', color: '#ec4899', type: 'spotify', config: { action: 'like' } },
      { id: 'tpl-sp-prev', slot: 4, label: 'Previous', icon: 'skip_back', color: '#3b82f6', type: 'spotify', config: { action: 'prev' } },
      { id: 'tpl-sp-next', slot: 5, label: 'Next', icon: 'skip_forward', color: '#3b82f6', type: 'spotify', config: { action: 'next' } },
      { id: 'tpl-sp-shuf', slot: 6, label: 'Shuffle', icon: 'shuffle', color: '#10b981', type: 'spotify', config: { action: 'shuffle' } },
      { id: 'tpl-sp-rep', slot: 7, label: 'Repeat', icon: 'repeat', color: '#14b8a6', type: 'spotify', config: { action: 'repeat' } },
      { id: 'tpl-sp-vdn', slot: 8, label: 'Spotify Vol -', icon: 'volume_down', color: '#6366f1', type: 'spotify', config: { action: 'vol_down' } },
      { id: 'tpl-sp-vup', slot: 9, label: 'Spotify Vol +', icon: 'volume_up', color: '#6366f1', type: 'spotify', config: { action: 'vol_up' } },
      { id: 'tpl-sp-sbk', slot: 10, label: 'Seek -15s', icon: 'rotate_ccw', color: '#f59e0b', type: 'spotify', config: { action: 'seek_back' } },
      { id: 'tpl-sp-sfwd', slot: 11, label: 'Seek +15s', icon: 'rotate_cw', color: '#f59e0b', type: 'spotify', config: { action: 'seek_fwd' } },
    ],
  },
  quick_apps: {
    name: 'Popular Apps (Spotify, Steam, Telegram, Discord)',
    icon: 'grid',
    cols: 4,
    rows: 3,
    buttons: [
      { id: 'tpl-qa-back', slot: 0, label: 'Home', icon: 'arrow_left', color: '#64748b', type: 'nav_page', config: { pageId: 'home' } },
      { id: 'tpl-qa-sp', slot: 1, label: 'Spotify', icon: 'spotify', color: '#1db954', type: 'spotify', config: { action: 'open' } },
      { id: 'tpl-qa-dc', slot: 2, label: 'Discord', icon: 'discord', color: '#5865f2', type: 'launch', config: { target: 'discord', args: '' } },
      { id: 'tpl-qa-tg', slot: 3, label: 'Telegram', icon: 'telegram', color: '#229ed9', type: 'launch', config: { target: 'telegram', args: '' } },
      { id: 'tpl-qa-st', slot: 4, label: 'Steam', icon: 'steam', color: '#66c0f4', type: 'launch', config: { target: 'steam', args: '' } },
      { id: 'tpl-qa-ch', slot: 5, label: 'Chrome', icon: 'chrome', color: '#f59e0b', type: 'launch', config: { target: 'chrome', args: '' } },
      { id: 'tpl-qa-yt', slot: 6, label: 'YouTube', icon: 'youtube', color: '#ef4444', type: 'open_url', config: { url: 'https://www.youtube.com' } },
      { id: 'tpl-qa-tw', slot: 7, label: 'Twitch', icon: 'twitch', color: '#9146ff', type: 'open_url', config: { url: 'https://www.twitch.tv' } },
      { id: 'tpl-qa-vs', slot: 8, label: 'VS Code', icon: 'code', color: '#3b82f6', type: 'launch', config: { target: 'code', args: '' } },
      { id: 'tpl-qa-obs', slot: 9, label: 'OBS Studio', icon: 'video', color: '#a855f7', type: 'launch', config: { target: 'obs64', args: '' } },
      { id: 'tpl-qa-vlc', slot: 10, label: 'VLC Player', icon: 'film', color: '#f97316', type: 'launch', config: { target: 'vlc', args: '' } },
      { id: 'tpl-qa-wt', slot: 11, label: 'Terminal', icon: 'terminal', color: '#10b981', type: 'launch', config: { target: 'wt.exe', args: '' } },
    ],
  },
  productivity: {
    name: 'Productivity',
    icon: 'briefcase',
    cols: 4,
    rows: 3,
    buttons: [
      { id: 'tpl-back', slot: 0, label: 'Home', icon: 'arrow_left', color: '#64748b', type: 'nav_page', config: { pageId: 'home' } },
      { id: 'tpl-copy', slot: 1, label: 'Copy', icon: 'copy', color: '#0ea5e9', type: 'hotkey', config: { keys: 'Ctrl+C' } },
      { id: 'tpl-paste', slot: 2, label: 'Paste', icon: 'clipboard', color: '#0ea5e9', type: 'hotkey', config: { keys: 'Ctrl+V' } },
      { id: 'tpl-cut', slot: 3, label: 'Cut', icon: 'scissors', color: '#0ea5e9', type: 'hotkey', config: { keys: 'Ctrl+X' } },
      { id: 'tpl-undo', slot: 4, label: 'Undo', icon: 'rotate_ccw', color: '#6366f1', type: 'hotkey', config: { keys: 'Ctrl+Z' } },
      { id: 'tpl-redo', slot: 5, label: 'Redo', icon: 'rotate_cw', color: '#6366f1', type: 'hotkey', config: { keys: 'Ctrl+Y' } },
      { id: 'tpl-save', slot: 6, label: 'Save', icon: 'save', color: '#10b981', type: 'hotkey', config: { keys: 'Ctrl+S' } },
      { id: 'tpl-find', slot: 7, label: 'Find', icon: 'search', color: '#f59e0b', type: 'hotkey', config: { keys: 'Ctrl+F' } },
      { id: 'tpl-winleft', slot: 8, label: 'Snap Left', icon: 'chevron_left', color: '#8b5cf6', type: 'hotkey', config: { keys: 'Win+Left' } },
      { id: 'tpl-winright', slot: 9, label: 'Snap Right', icon: 'chevron_right', color: '#8b5cf6', type: 'hotkey', config: { keys: 'Win+Right' } },
      { id: 'tpl-snip', slot: 10, label: 'Screenshot', icon: 'camera', color: '#f43f5e', type: 'system', config: { action: 'snipping_tool' } },
      { id: 'tpl-pomo', slot: 11, label: 'Focus 25m', icon: 'timer', color: '#f97316', type: 'timer', config: { mode: 'countdown', seconds: 1500 } },
    ],
  },
  gaming: {
    name: 'Gaming & Audio',
    icon: 'gamepad',
    cols: 4,
    rows: 3,
    buttons: [
      { id: 'tpl-g-back', slot: 0, label: 'Home', icon: 'arrow_left', color: '#64748b', type: 'nav_page', config: { pageId: 'home' } },
      { id: 'tpl-g-discord', slot: 1, label: 'Discord Mute', icon: 'mic_off', color: '#5865f2', type: 'toggle', config: { activeLabel: 'Unmute', activeColor: '#ef4444', activeIcon: 'mic', onAction: { type: 'hotkey', config: { keys: 'Ctrl+Shift+M' } }, offAction: { type: 'hotkey', config: { keys: 'Ctrl+Shift+M' } } } },
      { id: 'tpl-g-deafen', slot: '2', label: 'Deafen', icon: 'headphones', color: '#5865f2', type: 'hotkey', config: { keys: 'Ctrl+Shift+D' } },
      { id: 'tpl-g-clip', slot: 3, label: 'Save Clip', icon: 'film', color: '#f59e0b', type: 'hotkey', config: { keys: 'Alt+F10' } },
      { id: 'tpl-g-play', slot: 4, label: 'Play / Pause', icon: 'play_pause', color: '#10b981', type: 'media', config: { action: 'play_pause' } },
      { id: 'tpl-g-next', slot: 5, label: 'Next Song', icon: 'skip_forward', color: '#3b82f6', type: 'media', config: { action: 'next' } },
      { id: 'tpl-g-vup', slot: 6, label: 'Vol +', icon: 'volume_up', color: '#6366f1', type: 'media', config: { action: 'vol_up' } },
      { id: 'tpl-g-vdn', slot: 7, label: 'Vol -', icon: 'volume_down', color: '#6366f1', type: 'media', config: { action: 'vol_down' } },
      { id: 'tpl-g-steam', slot: 8, label: 'Steam', icon: 'gamepad', color: '#1d4ed8', type: 'launch', config: { target: 'steam://open/main', args: '' } },
      { id: 'tpl-g-gamebar', slot: 9, label: 'Game Bar', icon: 'monitor', color: '#0ea5e9', type: 'hotkey', config: { keys: 'Win+G' } },
      { id: 'tpl-g-perf', slot: 10, label: 'CPU / RAM', icon: 'cpu', color: '#14b8a6', type: 'widget', config: { widget: 'sys_monitor' } },
      { id: 'tpl-g-altf4', slot: 11, label: 'Close App', icon: 'power', color: '#ef4444', type: 'hotkey', config: { keys: 'Alt+F4' } },
    ],
  },
  smart_home: {
    name: 'Webhooks & Smart',
    icon: 'zap',
    cols: 4,
    rows: 3,
    buttons: [
      { id: 'tpl-s-back', slot: 0, label: 'Home', icon: 'arrow_left', color: '#64748b', type: 'nav_page', config: { pageId: 'home' } },
      { id: 'tpl-s-lights', slot: 1, label: 'Desk Light', icon: 'sun', color: '#eab308', type: 'http', config: { method: 'POST', url: 'http://homeassistant.local:8123/api/services/light/toggle', body: '{"entity_id":"light.desk"}' } },
      { id: 'tpl-s-scene', slot: 2, label: 'Studio Mode', icon: 'sparkles', color: '#a855f7', type: 'http', config: { method: 'POST', url: 'http://homeassistant.local:8123/api/services/scene/turn_on', body: '{"entity_id":"scene.studio"}' } },
      { id: 'tpl-s-ping', slot: 3, label: 'Test API', icon: 'globe', color: '#14b8a6', type: 'http', config: { method: 'GET', url: 'https://httpbin.org/get', body: '' } },
    ],
  },
  sim_racing: {
    name: 'Sim Racing & Gamepad Deck',
    icon: 'gamepad',
    cols: 4,
    rows: 3,
    buttons: [
      { id: 'tpl-sr-back', slot: 0, label: 'Home', icon: 'arrow_left', color: '#64748b', type: 'nav_page', config: { pageId: 'home' } },
      { id: 'tpl-sr-ign', slot: 1, label: 'Ignition', icon: 'power', color: '#ef4444', type: 'hotkey', config: { keys: 'I' } },
      { id: 'tpl-sr-lit', slot: 2, label: 'Headlights', icon: 'sun', color: '#f59e0b', type: 'toggle', config: { activeLabel: 'High Beam', activeColor: '#3b82f6', activeIcon: 'sun', onAction: { type: 'hotkey', config: { keys: 'L' } }, offAction: { type: 'hotkey', config: { keys: 'L' } } } },
      { id: 'tpl-sr-pit', slot: 3, label: 'Pit Limiter', icon: 'alert_triangle', color: '#eab308', type: 'hotkey', config: { keys: 'P' } },
      { id: 'tpl-sr-wip', slot: 4, label: 'Wipers', icon: 'rotate_cw', color: '#06b6d4', type: 'hotkey', config: { keys: 'W' } },
      { id: 'tpl-sr-dial', slot: 5, label: 'Brake Bias', icon: 'sliders', color: '#8b5cf6', type: 'dial', config: { mode: 'hotkey', cwKeys: 'Plus', ccwKeys: 'Minus', pressKeys: 'R', unit: '%' } },
      { id: 'tpl-sr-tc', slot: 6, label: 'TC / ABS', icon: 'zap', color: '#10b981', type: 'hotkey', config: { keys: 'T' } },
      { id: 'tpl-sr-rec', slot: 7, label: 'Save Replay', icon: 'film', color: '#ec4899', type: 'hotkey', config: { keys: 'Alt+F10' } },
      { id: 'tpl-sr-mic', slot: 8, label: 'Radio Mic', icon: 'mic', color: '#3b82f6', type: 'mic_mute', config: {} },
      { id: 'tpl-sr-cam', slot: 9, label: 'Camera View', icon: 'camera', color: '#14b8a6', type: 'hotkey', config: { keys: 'C' } },
      { id: 'tpl-sr-hud', slot: 10, label: 'PC Vitals', icon: 'cpu', color: '#10b981', type: 'widget', config: { widget: 'pc_vitals' }, colSpan: 2 },
    ],
  },
};

class DeckStore {
  constructor() {
    this.deck = this.load();
    this.toggleStates = {}; // buttonId -> boolean
  }

  load() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DECK_PATH)) {
      try {
        const raw = fs.readFileSync(DECK_PATH, 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.pages)) {
          return this._normalize(parsed);
        }
      } catch (_) {}
    }
    const def = JSON.parse(fs.readFileSync(DEFAULT_PATH, 'utf8'));
    const normalized = this._normalize(def);
    this.save(normalized);
    return normalized;
  }

  _normalize(deck) {
    const out = {
      version: 1,
      name: String(deck.name || 'My Stream Deck'),
      settings: {
        pin: '',
        theme: 'oled',
        lowPowerMode: true,
        showTopBar: true,
        showPageTabs: true,
        showVolumeBar: true,
        hapticFeedback: true,
        soundFeedback: false,
        screensaverMinutes: 0,
        screensaverMode: 'clock_media',
        autoSwitchEnabled: false,
        autoDimOnLock: false,
        swipeLocked: false,
        obs: {
          enabled: false,
          url: 'ws://127.0.0.1:4455',
          password: '',
        },
        ...(deck.settings || {}),
      },
      deviceProfiles: deck.deviceProfiles && typeof deck.deviceProfiles === 'object' ? { ...deck.deviceProfiles } : {},
      schedules: Array.isArray(deck.schedules)
        ? deck.schedules.map((sc, idx) => ({
            id: String(sc.id || `sch-${Date.now()}-${idx}`),
            name: String(sc.name || 'Routine'),
            enabled: sc.enabled !== false,
            time: String(sc.time || '09:00'),
            days: Array.isArray(sc.days) ? sc.days.map((d) => parseInt(d, 10)).filter((d) => d >= 0 && d <= 6) : [0, 1, 2, 3, 4, 5, 6],
            action: String(sc.action || 'dim'), // 'button' | 'page' | 'dim' | 'lock'
            targetId: String(sc.targetId || ''),
          }))
        : [],
      pages: Array.isArray(deck.pages) ? deck.pages : [],
    };
    out.settings.obs = {
      enabled: false,
      url: 'ws://127.0.0.1:4455',
      password: '',
      ...(out.settings.obs || {}),
    };
    out.pages = out.pages.map((p, idx) => ({
      id: String(p.id || `page-${idx + 1}`),
      name: String(p.name || `Page ${idx + 1}`),
      icon: String(p.icon || 'grid'),
      autoSwitchMatch: String(p.autoSwitchMatch || ''),
      cols: Math.max(1, Math.min(8, parseInt(p.cols, 10) || 4)),
      rows: Math.max(1, Math.min(6, parseInt(p.rows, 10) || 3)),
      buttons: this._normalizeButtons(p.buttons),
    }));
    if (out.pages.length === 0) {
      out.pages.push({ id: 'home', name: 'Home', icon: 'home', cols: 4, rows: 3, buttons: [] });
    }
    return out;
  }

  _normalizeButtons(list) {
    if (!Array.isArray(list)) return [];
    return list.map((b, bIdx) => {
      const cfg = b.config && typeof b.config === 'object' ? { ...b.config } : {};
      if (String(b.type) === 'folder') {
        cfg.cols = Math.max(2, Math.min(8, parseInt(cfg.cols, 10) || 4));
        cfg.rows = Math.max(2, Math.min(6, parseInt(cfg.rows, 10) || 3));
        cfg.buttons = this._normalizeButtons(cfg.buttons);
      }
      return {
        id: String(b.id || `btn-${Date.now()}-${bIdx}`),
        slot: parseInt(b.slot, 10) || 0,
        colSpan: Math.max(1, Math.min(2, parseInt(b.colSpan, 10) || 1)),
        rowSpan: Math.max(1, Math.min(2, parseInt(b.rowSpan, 10) || 1)),
        label: String(b.label || 'Button'),
        icon: String(b.icon || 'zap'),
        image: b.image ? String(b.image) : '',
        color: String(b.color || '#3b82f6'),
        type: String(b.type || 'hotkey'),
        config: cfg,
        holdAction:
          b.holdAction && b.holdAction.type
            ? {
                type: String(b.holdAction.type),
                config: b.holdAction.config && typeof b.holdAction.config === 'object' ? b.holdAction.config : {},
              }
            : null,
      };
    });
  }

  save(nextDeck) {
    const normalized = this._normalize(nextDeck || this.deck);
    this.deck = normalized;
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${DECK_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(normalized, null, 2), 'utf8');
    fs.renameSync(tmp, DECK_PATH);
    return normalized;
  }

  getDeck(includeSensitive = true) {
    if (includeSensitive) return this.deck;
    const copy = JSON.parse(JSON.stringify(this.deck));
    if (copy.settings && copy.settings.pin) {
      copy.settings.pinRequired = true;
      copy.settings.pin = '';
    } else if (copy.settings) {
      copy.settings.pinRequired = false;
    }
    if (copy.settings && copy.settings.obs) {
      copy.settings.obs.password = copy.settings.obs.password ? '••••••' : '';
    }
    return copy;
  }

  resetToDefault() {
    const def = JSON.parse(fs.readFileSync(DEFAULT_PATH, 'utf8'));
    return this.save(def);
  }

  findButton(buttonId) {
    const search = (btns) => {
      for (const btn of btns || []) {
        if (btn.id === buttonId) return btn;
        if (btn.type === 'folder' && btn.config && Array.isArray(btn.config.buttons)) {
          const hit = search(btn.config.buttons);
          if (hit) return hit;
        }
      }
      return null;
    };
    for (const page of this.deck.pages) {
      const hit = search(page.buttons);
      if (hit) return { page, button: hit };
    }
    return null;
  }

  getTemplates() {
    return Object.entries(PAGE_TEMPLATES).map(([id, tpl]) => ({
      id,
      name: tpl.name,
      icon: tpl.icon,
      cols: tpl.cols,
      rows: tpl.rows,
      buttonCount: tpl.buttons.length,
    }));
  }

  addPageFromTemplate(templateId) {
    const tpl = PAGE_TEMPLATES[templateId];
    if (!tpl) return null;
    const newId = `${templateId}-${Date.now().toString(36)}`;
    const page = {
      id: newId,
      name: tpl.name,
      icon: tpl.icon,
      cols: tpl.cols,
      rows: tpl.rows,
      buttons: tpl.buttons.map((b, idx) => ({
        ...JSON.parse(JSON.stringify(b)),
        id: `btn-${newId}-${idx}`,
        slot: parseInt(b.slot, 10) || idx,
      })),
    };
    this.deck.pages.push(page);
    this.save(this.deck);
    return page;
  }

  saveCustomIcon(dataUrl) {
    const match = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return null;
    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length > 1024 * 1024) {
      throw new Error('Image/GIF too large (max 1 MB)');
    }
    if (!fs.existsSync(ICONS_DIR)) fs.mkdirSync(ICONS_DIR, { recursive: true });
    const filename = `ico-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
    fs.writeFileSync(path.join(ICONS_DIR, filename), buf);
    return `/icons/${filename}`;
  }

  getIconFilePath(filename) {
    const safe = path.basename(String(filename || ''));
    if (!safe || safe.includes('..')) return null;
    const full = path.join(ICONS_DIR, safe);
    return fs.existsSync(full) ? full : null;
  }

  saveCustomSound(dataUrl, originalName = '') {
    const match = String(dataUrl || '').match(/^data:audio\/([a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) return null;
    const mimeSub = match[1].toLowerCase();
    let ext = 'wav';
    if (mimeSub.includes('mpeg') || mimeSub === 'mp3') ext = 'mp3';
    else if (mimeSub.includes('ogg')) ext = 'ogg';
    else if (mimeSub.includes('mp4') || mimeSub.includes('m4a') || mimeSub.includes('aac')) ext = 'm4a';
    else if (mimeSub.includes('webm')) ext = 'webm';
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length > 2 * 1024 * 1024) {
      throw new Error('Sound file too large (max 2 MB)');
    }
    if (!fs.existsSync(SOUNDS_DIR)) fs.mkdirSync(SOUNDS_DIR, { recursive: true });
    const baseClean = path
      .basename(String(originalName || 'sfx'), path.extname(String(originalName || '')))
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 24) || 'sfx';
    const filename = `${baseClean}-${Date.now().toString(36)}.${ext}`;
    fs.writeFileSync(path.join(SOUNDS_DIR, filename), buf);
    return { url: `/sounds/${filename}`, filename };
  }

  getSoundFilePath(filename) {
    const safe = path.basename(String(filename || ''));
    if (!safe || safe.includes('..')) return null;
    const full = path.join(SOUNDS_DIR, safe);
    return fs.existsSync(full) ? full : null;
  }

  listCustomSounds() {
    if (!fs.existsSync(SOUNDS_DIR)) return [];
    return fs
      .readdirSync(SOUNDS_DIR)
      .filter((f) => /\.(wav|mp3|ogg|m4a|webm)$/i.test(f))
      .map((f) => ({ filename: f, url: `/sounds/${f}` }));
  }

  exportPage(pageId) {
    const page = this.deck.pages.find((p) => p.id === pageId);
    if (!page) return null;
    const copy = JSON.parse(JSON.stringify(page));
    const assets = {};
    const collectAssets = (btns) => {
      for (const b of btns || []) {
        if (b.image && String(b.image).startsWith('/icons/')) {
          const fp = this.getIconFilePath(b.image.replace('/icons/', ''));
          if (fp) {
            const ext = path.extname(fp).slice(1).toLowerCase();
            const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
            assets[b.image] = `data:${mime};base64,${fs.readFileSync(fp).toString('base64')}`;
          }
        }
        if (b.config && b.config.url && String(b.config.url).startsWith('/sounds/')) {
          const fp = this.getSoundFilePath(b.config.url.replace('/sounds/', ''));
          if (fp) {
            const ext = path.extname(fp).slice(1).toLowerCase();
            const mime = ext === 'mp3' ? 'audio/mpeg' : `audio/${ext}`;
            assets[b.config.url] = `data:${mime};base64,${fs.readFileSync(fp).toString('base64')}`;
          }
        }
        if (b.type === 'folder' && b.config && Array.isArray(b.config.buttons)) {
          collectAssets(b.config.buttons);
        }
      }
    };
    collectAssets(copy.buttons);
    return { format: 'tab-stream-deck-page-v1', page: copy, assets };
  }

  importPage(payload) {
    const srcPage = payload && payload.page ? payload.page : payload;
    if (!srcPage || !Array.isArray(srcPage.buttons)) {
      throw new Error('Invalid .deckpage.json format');
    }
    const assets = (payload && payload.assets) || {};
    const urlMap = {};
    for (const [oldUrl, dataUrl] of Object.entries(assets)) {
      try {
        if (String(oldUrl).startsWith('/icons/')) {
          const nu = this.saveCustomIcon(dataUrl);
          if (nu) urlMap[oldUrl] = nu;
        } else if (String(oldUrl).startsWith('/sounds/')) {
          const ns = this.saveCustomSound(dataUrl, path.basename(oldUrl));
          if (ns && ns.url) urlMap[oldUrl] = ns.url;
        }
      } catch (_) {}
    }
    const pageCopy = JSON.parse(JSON.stringify(srcPage));
    const suffix = Date.now().toString(36);
    pageCopy.id = `page-${suffix}`;
    const rewrite = (btns, prefix) =>
      (btns || []).map((b, idx) => {
        const nb = { ...b, id: `btn-${prefix}-${idx}` };
        if (nb.image && urlMap[nb.image]) nb.image = urlMap[nb.image];
        if (nb.config && nb.config.url && urlMap[nb.config.url]) nb.config.url = urlMap[nb.config.url];
        if (nb.type === 'folder' && nb.config && Array.isArray(nb.config.buttons)) {
          nb.config.buttons = rewrite(nb.config.buttons, `${prefix}-f${idx}`);
        }
        return nb;
      });
    pageCopy.buttons = rewrite(pageCopy.buttons, suffix);
    const normalized = this._normalize({ ...this.deck, pages: [...this.deck.pages, pageCopy] });
    this.save(normalized);
    return normalized.pages[normalized.pages.length - 1];
  }

  setDeviceProfile(deviceKey, profile) {
    const key = String(deviceKey || '').trim();
    if (!key) throw new Error('Missing deviceKey');
    const cur = (this.deck.deviceProfiles && this.deck.deviceProfiles[key]) || {};
    this.deck.deviceProfiles = this.deck.deviceProfiles || {};
    this.deck.deviceProfiles[key] = {
      name: String((profile && profile.name) || cur.name || key),
      defaultPageId: String((profile && profile.defaultPageId !== undefined) ? profile.defaultPageId : (cur.defaultPageId || '')),
      layoutMode: ['auto', 'tablet', 'phone'].includes(profile && profile.layoutMode) ? profile.layoutMode : (cur.layoutMode || 'auto'),
    };
    this.save(this.deck);
    return this.deck.deviceProfiles[key];
  }

  getCommunityPacks() {
    return [
      {
        id: 'pack-streamer-pro',
        name: 'Streamer Pro Pack',
        author: 'Stream Deck Studio',
        description: 'Conditional Start/Stop Stream button, HWiNFO/GPU Telemetry strip, OBS Mic Mixer, Chapter Marker, and Twitch Chat.',
        page: {
          name: 'Streamer Pro',
          icon: 'video',
          cols: 4,
          rows: 3,
          buttons: [
            {
              slot: 0, colSpan: 2, label: 'Go Live / End', icon: 'radio', color: '#ef4444', type: 'conditional',
              config: {
                condition: 'obs_streaming',
                thenLabel: 'END STREAM',
                elseLabel: 'GO LIVE',
                thenAction: { type: 'obs', config: { action: 'stop_stream' } },
                elseAction: { type: 'obs', config: { action: 'start_stream' } },
              },
            },
            { slot: 2, colSpan: 2, label: 'PC Sensors', icon: 'activity', color: '#06b6d4', type: 'widget', config: { widget: 'telemetry_strip' } },
            { slot: 4, label: 'Mic Mixer', icon: 'mic', color: '#10b981', type: 'obs_mixer', config: { inputName: 'Mic/Aux', value: 80 } },
            { slot: 5, label: 'Desktop Audio', icon: 'volume_2', color: '#3b82f6', type: 'obs_mixer', config: { inputName: 'Desktop Audio', value: 75 } },
            { slot: 6, label: 'Mark Clip', icon: 'bookmark', color: '#f59e0b', type: 'obs', config: { action: 'create_marker', markerName: 'Highlight' } },
            { slot: 7, label: 'Save Replay', icon: 'save', color: '#a855f7', type: 'obs', config: { action: 'save_replay' } },
            { slot: 8, label: 'Stream Chat', icon: 'message_square', color: '#8b5cf6', type: 'stream_chat', config: { channel: '' } },
            { slot: 9, label: 'Mute Mic', icon: 'mic_off', color: '#dc2626', type: 'mic_mute', config: {} },
            { slot: 10, label: 'Voice Type', icon: 'mic', color: '#14b8a6', type: 'dictate', config: {} },
            { slot: 11, label: 'Stop SFX', icon: 'square', color: '#64748b', type: 'sound_stop', config: {} },
          ],
        },
      },
      {
        id: 'pack-dev-pro',
        name: 'Developer Power Pack',
        author: 'Stream Deck Studio',
        description: 'VS Code build/debug hotkeys, Terminal, Git Pull macro, Pomodoro Timer, and PC Telemetry.',
        page: {
          name: 'Dev Pro',
          icon: 'code',
          cols: 4,
          rows: 3,
          buttons: [
            { slot: 0, label: 'VS Code', icon: 'code', color: '#3b82f6', type: 'launch', config: { target: 'code' } },
            { slot: 1, label: 'Terminal', icon: 'terminal', color: '#10b981', type: 'launch', config: { target: 'wt.exe' } },
            { slot: 2, label: 'Run / Debug', icon: 'play', color: '#22c55e', type: 'hotkey', config: { keys: 'F5' } },
            { slot: 3, label: 'Cmd Palette', icon: 'command', color: '#8b5cf6', type: 'hotkey', config: { keys: 'Ctrl+Shift+P' } },
            { slot: 4, label: 'Comment', icon: 'hash', color: '#6366f1', type: 'hotkey', config: { keys: 'Ctrl+/' } },
            { slot: 5, label: 'Format Doc', icon: 'sliders', color: '#06b6d4', type: 'hotkey', config: { keys: 'Shift+Alt+F' } },
            { slot: 6, label: 'Focus 25m', icon: 'clock', color: '#f97316', type: 'timer', config: { mode: 'countdown', seconds: 1500 } },
            { slot: 7, label: 'GitHub', icon: 'globe', color: '#64748b', type: 'open_url', config: { url: 'https://github.com' } },
            { slot: 8, colSpan: 2, label: 'PC Sensors', icon: 'cpu', color: '#0ea5e9', type: 'widget', config: { widget: 'telemetry_strip' } },
            { slot: 10, label: 'Volume Dial', icon: 'volume_2', color: '#10b981', type: 'dial', config: { mode: 'pc_volume', step: 5, unit: '%' } },
            { slot: 11, label: 'Screenshot', icon: 'camera', color: '#ec4899', type: 'system', config: { action: 'screenshot' } },
          ],
        },
      },
      {
        id: 'pack-music-podcast',
        name: 'Music & Podcast Studio',
        author: 'Stream Deck Studio',
        description: 'Now Playing art, Volume Dial, Audio Output Switcher, Mic Mute, and Soundboard Loop + Stop.',
        page: {
          name: 'Audio Studio',
          icon: 'music',
          cols: 4,
          rows: 3,
          buttons: [
            { slot: 0, colSpan: 2, label: 'Now Playing', icon: 'music', color: '#1db954', type: 'widget', config: { widget: 'now_playing' } },
            { slot: 2, label: 'Vol Dial', icon: 'volume_2', color: '#10b951', type: 'dial', config: { mode: 'pc_volume', step: 4, unit: '%' } },
            { slot: 3, label: 'Switch Out', icon: 'headphones', color: '#06b6d4', type: 'audio_output', config: { action: 'picker' } },
            { slot: 4, label: 'Prev Track', icon: 'skip_back', color: '#334155', type: 'spotify', config: { action: 'prev' } },
            { slot: 5, label: 'Play/Pause', icon: 'play', color: '#1db954', type: 'spotify', config: { action: 'play_pause' } },
            { slot: 6, label: 'Next Track', icon: 'skip_forward', color: '#334155', type: 'spotify', config: { action: 'next' } },
            { slot: 7, label: 'Mic Mute', icon: 'mic_off', color: '#ef4444', type: 'mic_mute', config: {} },
            { slot: 8, label: 'Airhorn', icon: 'bell', color: '#f59e0b', type: 'sound', config: { sound: 'airhorn', target: 'client' } },
            { slot: 9, label: 'Lo-Fi Loop', icon: 'radio', color: '#8b5cf6', type: 'sound', config: { sound: 'chime', target: 'client', loop: true } },
            { slot: 10, label: 'Stop All SFX', icon: 'square', color: '#dc2626', type: 'sound_stop', config: {} },
            { slot: 11, label: 'Desk Clock', icon: 'moon', color: '#475569', type: 'system', config: { action: 'lock_and_dim' } },
          ],
        },
      },
      {
        id: 'pack-sim-racing-pro',
        name: 'Sim Racing Cockpit Pro',
        author: 'Stream Deck Studio',
        description: 'Ignition, Pit Limiter, Lights, Wipers, Look Left/Right, Brake Bias Dial, and Live GPU/CPU Sensors.',
        page: {
          name: 'Sim Cockpit',
          icon: 'gauge',
          cols: 4,
          rows: 3,
          buttons: [
            { slot: 0, label: 'Ignition', icon: 'power', color: '#ef4444', type: 'hotkey', config: { keys: 'I' } },
            { slot: 1, label: 'Starter', icon: 'zap', color: '#f97316', type: 'hotkey', config: { keys: 'S' } },
            { slot: 2, label: 'Pit Limiter', icon: 'shield', color: '#eab308', type: 'hotkey', config: { keys: 'L' } },
            { slot: 3, label: 'Headlights', icon: 'sun', color: '#3b82f6', type: 'hotkey', config: { keys: 'H' } },
            { slot: 4, label: 'Wipers', icon: 'wind', color: '#06b6d4', type: 'hotkey', config: { keys: 'W' } },
            { slot: 5, label: 'Brake Bias', icon: 'sliders', color: '#a855f7', type: 'dial', config: { mode: 'hotkey', cwKeys: 'Ctrl+Plus', ccwKeys: 'Ctrl+Minus', step: 1, unit: '' } },
            { slot: 6, label: 'Look Left', icon: 'arrow_left', color: '#334155', type: 'hotkey', config: { keys: 'Q' } },
            { slot: 7, label: 'Look Right', icon: 'arrow_right', color: '#334155', type: 'hotkey', config: { keys: 'E' } },
            { slot: 8, colSpan: 2, label: 'PC Sensors', icon: 'activity', color: '#0ea5e9', type: 'widget', config: { widget: 'telemetry_strip' } },
            { slot: 10, label: 'Mic Mute', icon: 'mic_off', color: '#dc2626', type: 'mic_mute', config: {} },
            { slot: 11, label: 'Rec Clip', icon: 'video', color: '#10b981', type: 'obs', config: { action: 'save_replay' } },
          ],
        },
      },
    ];
  }

  installCommunityPack(packId) {
    const pack = this.getCommunityPacks().find((p) => p.id === packId);
    if (!pack) throw new Error('Pack not found');
    return this.importPage({ page: pack.page, assets: {} });
  }
}

module.exports = { DeckStore };
