(function () {
  'use strict';

  var state = {
    deck: null,
    currentPageId: null,
    folderStack: [], // stack of { label, cols, rows, buttons }
    stats: { cpuPercent: 0, memPercent: 0, diskPercent: 0, gpuPercent: 0, cpuTemp: 0, gpuTemp: 0, netDownMbps: 0, netUpMbps: 0 },
    mediaInfo: { title: '', artist: '', album: '', app: '', playing: false, thumbnail: '' },
    volume: 65,
    muted: false,
    micMuted: false,
    obs: { connected: false, streaming: false, recording: false, currentScene: '', inputs: [] },
    toggleStates: {},
    appVolValues: {}, // buttonId -> 0..100
    dialValues: {},   // buttonId -> number
    activeSounds: {}, // buttonId -> Audio
    liveValues: {},   // buttonId -> string
    timers: {},
    swipeLocked: false,
    layoutMode: 'auto',
    deviceId: '',
    appliedInitialDevicePage: false,
    ws: null,
    wsConnected: false,
    token: '',
    reqSeq: 0,
    lastTouchTime: 0,
    lastInteraction: Date.now(),
    dimmed: false
  };

  try {
    state.token = window.localStorage ? window.localStorage.getItem('deck_token') || '' : '';
    var savedDid = window.localStorage ? window.localStorage.getItem('deck_device_id') || '' : '';
    if (!savedDid) {
      savedDid = 'dev-' + Math.random().toString(36).slice(2, 10);
      if (window.localStorage) window.localStorage.setItem('deck_device_id', savedDid);
    }
    state.deviceId = savedDid;
  } catch (e) {}

  var urlPin = '';
  try {
    var qs = String(window.location.search || '');
    var pm = qs.match(/[?&]pin=([^&]+)/);
    if (pm && pm[1]) {
      urlPin = decodeURIComponent(pm[1]);
      if (window.history && window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname || '/');
      }
    }
  } catch (e) {}

  var elTopBar = document.getElementById('top-bar');
  var elConnDot = document.getElementById('conn-dot');
  var elConnLabel = document.getElementById('conn-label');
  var elPcStats = document.getElementById('pc-stats');
  var elVolWrap = document.getElementById('volume-wrap');
  var elQuickMic = document.getElementById('btn-quick-mic');
  var elQuickMute = document.getElementById('btn-quick-mute');
  var elQuickVol = document.getElementById('quick-vol');
  var elQuickVolVal = document.getElementById('quick-vol-val');
  var elBtnRemote = document.getElementById('btn-remote');
  var elBtnSwipeLock = document.getElementById('btn-swipe-lock');
  var elBtnChat = document.getElementById('btn-chat');
  var elBtnDim = document.getElementById('btn-dim');
  var elBtnFs = document.getElementById('btn-fs');
  var elBtnSwitchPc = document.getElementById('btn-switch-pc');
  var elBtnToolsMenu = document.getElementById('btn-tools-menu');
  var elToolsMenu = document.getElementById('tools-menu');
  var elBtnToolsAudio = document.getElementById('btn-tools-audio');
  var elDictateOverlay = document.getElementById('dictate-overlay');
  var elDictateClose = document.getElementById('dictate-close');
  var elDictateStatus = document.getElementById('dictate-status');
  var elDictateText = document.getElementById('dictate-text');
  var elDictateMic = document.getElementById('dictate-mic');
  var elDictateSend = document.getElementById('dictate-send');
  var elChatOverlay = document.getElementById('chat-overlay');
  var elChatClose = document.getElementById('chat-close');
  var elChatChannel = document.getElementById('chat-channel');
  var elChatConnect = document.getElementById('chat-connect');
  var elChatFeed = document.getElementById('chat-feed');
  var elChatMarker = document.getElementById('chat-marker');
  var elChatReplay = document.getElementById('chat-replay');
  var elChatClear = document.getElementById('chat-clear');
  var elPageTabs = document.getElementById('page-tabs');
  var elFolderBar = document.getElementById('folder-bar');
  var elFolderTitle = document.getElementById('folder-title');
  var elBtnFolderBack = document.getElementById('btn-folder-back');
  var elGrid = document.getElementById('deck-grid');
  var elToast = document.getElementById('toast');
  var elPinOverlay = document.getElementById('pin-overlay');
  var elPinInput = document.getElementById('pin-input');
  var elPinErr = document.getElementById('pin-err');
  var elPinSubmit = document.getElementById('pin-submit');
  var elAudioOverlay = document.getElementById('audio-overlay');
  var elAudioList = document.getElementById('audio-list');
  var elAudioClose = document.getElementById('audio-close');
  var elRemoteOverlay = document.getElementById('remote-overlay');
  var elRemoteClose = document.getElementById('remote-close');
  var elTrackpad = document.getElementById('trackpad-area');
  var elPadLClick = document.getElementById('pad-lclick');
  var elPadRClick = document.getElementById('pad-rclick');
  var elPadScrollUp = document.getElementById('pad-scroll-up');
  var elPadScrollDn = document.getElementById('pad-scroll-dn');
  var elAirInput = document.getElementById('air-key-input');
  var elAirSend = document.getElementById('air-key-send');
  var elAirEnter = document.getElementById('air-key-enter');
  var elAirBksp = document.getElementById('air-key-bksp');
  var elClipPull = document.getElementById('clip-pull');
  var elClipPush = document.getElementById('clip-push');
  var elClipBox = document.getElementById('clip-box');
  var elDimOverlay = document.getElementById('dim-overlay');
  var elDimBox = document.getElementById('dim-box');
  var elDimClock = document.getElementById('dim-clock');
  var elDimDate = document.getElementById('dim-date');
  var elDimStats = document.getElementById('dim-stats');
  var elDimMedia = document.getElementById('dim-media');
  var elDimArt = document.getElementById('dim-art');
  var elDimTrack = document.getElementById('dim-track');
  var elDimArtist = document.getElementById('dim-artist');
  var elDimPrev = document.getElementById('dim-prev');
  var elDimPlay = document.getElementById('dim-play');
  var elDimNext = document.getElementById('dim-next');

  var toastTimer = null;
  var reconnectTimer = null;
  var httpPollTimer = null;

  function showToast(text, isErr) {
    if (!text) return;
    elToast.textContent = text;
    elToast.className = isErr ? 'toast is-err' : 'toast';
    elToast.style.display = 'block';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      elToast.style.display = 'none';
    }, 1800);
  }

  function xhrJson(method, url, body, cb) {
    var xhr = new XMLHttpRequest();
    xhr.open(method, url, true);
    xhr.setRequestHeader('Content-Type', 'application/json');
    if (state.token) {
      xhr.setRequestHeader('x-deck-token', state.token);
    }
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      var parsed = null;
      try {
        parsed = JSON.parse(xhr.responseText || '{}');
      } catch (e) {
        parsed = { ok: false, error: 'Invalid response' };
      }
      cb(xhr.status, parsed);
    };
    xhr.onerror = function () {
      cb(0, { ok: false, error: 'Network error' });
    };
    xhr.send(body ? JSON.stringify(body) : null);
  }

  function stopAllSounds() {
    for (var k in state.activeSounds) {
      if (!Object.prototype.hasOwnProperty.call(state.activeSounds, k)) continue;
      try {
        state.activeSounds[k].pause();
        state.activeSounds[k].currentTime = 0;
      } catch (e) {}
      delete state.activeSounds[k];
    }
  }

  function playTone(kind, loop, btnId) {
    try {
      if (kind && String(kind).indexOf('/sounds/') === 0) {
        if (btnId && state.activeSounds[btnId]) {
          try {
            state.activeSounds[btnId].pause();
            state.activeSounds[btnId].currentTime = 0;
          } catch (e) {}
          delete state.activeSounds[btnId];
          if (loop) {
            renderGrid();
            return;
          }
        }
        var audio = new Audio(kind);
        audio.loop = Boolean(loop);
        if (btnId) state.activeSounds[btnId] = audio;
        audio.onended = function () {
          if (btnId) delete state.activeSounds[btnId];
        };
        audio.play();
        if (loop) renderGrid();
        return;
      }
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      var ctx = new AudioCtx();
      var now = ctx.currentTime;
      function note(freq, startOffset, dur, type, vol) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(vol || 0.09, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + dur + 0.02);
      }
      if (kind === 'airhorn') {
        note(392, 0, 0.22, 'sawtooth', 0.11);
        note(494, 0, 0.22, 'sawtooth', 0.09);
        note(392, 0.24, 0.42, 'sawtooth', 0.12);
        note(494, 0.24, 0.42, 'sawtooth', 0.10);
      } else if (kind === 'laser') {
        var lo = ctx.createOscillator();
        var lg = ctx.createGain();
        lo.type = 'sawtooth';
        lo.frequency.setValueAtTime(1100, now);
        lo.frequency.exponentialRampToValueAtTime(140, now + 0.22);
        lg.gain.setValueAtTime(0.1, now);
        lg.gain.exponentialRampToValueAtTime(0.001, now + 0.23);
        lo.connect(lg);
        lg.connect(ctx.destination);
        lo.start(now);
        lo.stop(now + 0.24);
      } else if (kind === 'powerup') {
        note(523, 0, 0.09, 'triangle', 0.09);
        note(659, 0.08, 0.09, 'triangle', 0.09);
        note(784, 0.16, 0.11, 'triangle', 0.1);
        note(1046, 0.26, 0.22, 'triangle', 0.11);
      } else if (kind === 'success') {
        note(587, 0, 0.11, 'sine', 0.09);
        note(880, 0.1, 0.24, 'sine', 0.1);
      } else if (kind === 'buzz') {
        note(140, 0, 0.32, 'sawtooth', 0.11);
      } else if (kind === 'ding') {
        note(1046, 0, 0.36, 'sine', 0.1);
      } else if (kind === 'alarm') {
        note(880, 0, 0.16, 'square', 0.07);
        note(880, 0.2, 0.16, 'square', 0.07);
      } else if (kind === 'click') {
        note(520, 0, 0.04, 'sine', 0.04);
      } else {
        note(660, 0, 0.16, 'sine', 0.08);
        note(880, 0.1, 0.22, 'sine', 0.08);
      }
    } catch (e) {}
  }

  function detectDeviceName() {
    var ua = navigator.userAgent || '';
    if (ua.indexOf('SM-T') !== -1) return 'Samsung Tab S2';
    if (ua.indexOf('Android') !== -1) return 'Android Device';
    if (ua.indexOf('iPad') !== -1) return 'iPad';
    return 'Web Deck';
  }

  function setConnStatus(mode) {
    if (mode === 'ws') {
      elConnDot.className = 'conn-dot is-online';
      elConnLabel.textContent = 'Wi-Fi Live';
    } else if (mode === 'http') {
      elConnDot.className = 'conn-dot is-http';
      elConnLabel.textContent = 'HTTP Mode';
    } else {
      elConnDot.className = 'conn-dot is-offline';
      elConnLabel.textContent = 'Reconnecting';
    }
  }

  function applySettings(isInit) {
    var settings = (state.deck && state.deck.settings) || {};
    var themeClass = settings.theme === 'slate' ? 'theme-slate' : 'theme-oled';
    var powerClass = settings.lowPowerMode !== false ? ' low-power' : '';
    document.body.className = themeClass + powerClass;
    elTopBar.style.display = settings.showTopBar === false ? 'none' : 'flex';
    elPageTabs.style.display = settings.showPageTabs === false ? 'none' : 'flex';
    elVolWrap.style.display = settings.showVolumeBar === false ? 'none' : 'flex';
    if (typeof settings.swipeLocked === 'boolean') {
      state.swipeLocked = settings.swipeLocked;
      updateSwipeLockBtn();
    }
    var profiles = (state.deck && state.deck.deviceProfiles) || {};
    var prof = profiles[state.deviceId] || profiles[detectDeviceName()] || null;
    state.layoutMode = (prof && prof.layoutMode) || 'auto';
    if (isInit && !state.appliedInitialDevicePage && prof && prof.defaultPageId) {
      state.currentPageId = prof.defaultPageId;
      state.appliedInitialDevicePage = true;
    }
  }

  function updateSwipeLockBtn() {
    if (!elBtnSwipeLock) return;
    elBtnSwipeLock.className = state.swipeLocked ? 'tools-item is-active' : 'tools-item';
    elBtnSwipeLock.textContent = state.swipeLocked ? 'Swipe: Locked' : 'Swipe: Unlocked';
  }

  function formatTimeMMSS(totalSec) {
    var s = Math.max(0, Math.floor(totalSec));
    var mins = Math.floor(s / 60);
    var secs = s % 60;
    return (mins < 10 ? '0' : '') + mins + ':' + (secs < 10 ? '0' : '') + secs;
  }

  function getClockStrings() {
    var now = new Date();
    var hh = now.getHours();
    var mm = now.getMinutes();
    var timeStr = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
    var days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var dateStr = days[now.getDay()] + ' ' + now.getDate() + ' ' + months[now.getMonth()];
    return { timeStr: timeStr, dateStr: dateStr };
  }

  function getCurrentPage() {
    if (!state.deck || !state.deck.pages || !state.deck.pages.length) return null;
    var pages = state.deck.pages;
    for (var i = 0; i < pages.length; i++) {
      if (pages[i].id === state.currentPageId) return pages[i];
    }
    state.currentPageId = pages[0].id;
    return pages[0];
  }

  function getActiveSurface() {
    if (state.folderStack.length > 0) {
      return state.folderStack[state.folderStack.length - 1];
    }
    return getCurrentPage();
  }

  function renderTabs() {
    if (!state.deck || !state.deck.pages) return;
    var pages = state.deck.pages;
    var html = '';
    for (var i = 0; i < pages.length; i++) {
      var p = pages[i];
      var activeCls = (state.folderStack.length === 0 && p.id === state.currentPageId) ? ' is-active' : '';
      var tabIcon = window.DeckIcons && p.icon
        ? '<span class="tab-icon">' + window.DeckIcons.getSvg(p.icon, 14) + '</span>'
        : '';
      html += '<button class="page-tab' + activeCls + '" type="button" data-page-id="' + escapeHtml(p.id) + '">' + tabIcon + '<span>' + escapeHtml(p.name) + '</span></button>';
    }
    elPageTabs.innerHTML = html;

    var tabEls = elPageTabs.getElementsByClassName('page-tab');
    for (var j = 0; j < tabEls.length; j++) {
      tabEls[j].onclick = function () {
        var pid = this.getAttribute('data-page-id');
        state.folderStack = [];
        switchPage(pid);
      };
    }

    if (state.folderStack.length > 0) {
      var topFolder = state.folderStack[state.folderStack.length - 1];
      elFolderBar.style.display = 'flex';
      elFolderTitle.textContent = topFolder.label || 'Folder';
    } else {
      elFolderBar.style.display = 'none';
    }
  }

  function hexToRgba(hex, alpha) {
    var clean = String(hex || '').replace('#', '');
    if (clean.length === 3) {
      clean = clean.charAt(0) + clean.charAt(0) + clean.charAt(1) + clean.charAt(1) + clean.charAt(2) + clean.charAt(2);
    }
    if (clean.length !== 6) return 'rgba(59, 130, 246, ' + alpha + ')';
    var r = parseInt(clean.slice(0, 2), 16);
    var g = parseInt(clean.slice(2, 4), 16);
    var b = parseInt(clean.slice(4, 6), 16);
    if (isNaN(r) || isNaN(g) || isNaN(b)) return 'rgba(59, 130, 246, ' + alpha + ')';
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getButtonVisual(btn) {
    var label = btn.label || '';
    var icon = btn.icon || 'zap';
    var color = btn.color || '#3b82f6';
    var badge = '';
    var badgeClass = '';
    var valueText = '';
    var subText = '';
    var artBg = '';

    if (btn.type === 'toggle') {
      var isOn = Boolean(state.toggleStates[btn.id]);
      if (isOn) {
        label = (btn.config && btn.config.activeLabel) || label;
        color = (btn.config && btn.config.activeColor) || '#ef4444';
        icon = (btn.config && btn.config.activeIcon) || icon;
        badge = 'ON';
        badgeClass = 'is-on';
      }
    } else if (btn.type === 'mic_mute') {
      if (state.micMuted) {
        badge = 'MUTED';
        badgeClass = 'is-live';
        color = '#ef4444';
      } else {
        badge = 'LIVE';
        badgeClass = 'is-on';
      }
    } else if (btn.type === 'folder') {
      var count = (btn.config && btn.config.buttons) ? btn.config.buttons.length : 0;
      badge = count + '';
    } else if (btn.type === 'media' && btn.config && btn.config.action === 'mute') {
      if (state.muted) {
        badge = 'MUTED';
        badgeClass = 'is-live';
      }
    } else if (btn.type === 'obs') {
      var act = btn.config && btn.config.action;
      if (act === 'toggle_stream' && state.obs.streaming) {
        badge = 'LIVE';
        badgeClass = 'is-live';
      } else if (act === 'toggle_record' && state.obs.recording) {
        badge = 'REC';
        badgeClass = 'is-live';
      } else if (act === 'set_scene' && btn.config.sceneName === state.obs.currentScene) {
        badge = 'ACTIVE';
        badgeClass = 'is-on';
      }
    } else if (btn.type === 'widget') {
      var w = btn.config && btn.config.widget;
      if (w === 'sys_monitor') {
        valueText = state.stats.cpuPercent + '% CPU';
        subText = state.stats.memPercent + '% RAM';
      } else if (w === 'pc_vitals') {
        valueText = 'CPU ' + state.stats.cpuPercent + '% · GPU ' + (state.stats.gpuPercent || 0) + '%';
        subText = 'RAM ' + state.stats.memPercent + '% · Disk ' + (state.stats.diskPercent || 0) + '%';
      } else if (w === 'telemetry_strip') {
        var cTmp = state.stats.cpuTemp ? (' ' + state.stats.cpuTemp + 'C') : '';
        var gTmp = state.stats.gpuTemp ? (' ' + state.stats.gpuTemp + 'C') : '';
        valueText = 'CPU ' + state.stats.cpuPercent + '%' + cTmp + ' · GPU ' + (state.stats.gpuPercent || 0) + '%' + gTmp;
        subText = 'RAM ' + state.stats.memPercent + '% · Net ' + (state.stats.netDownMbps || 0) + '/' + (state.stats.netUpMbps || 0) + 'M';
      } else if (w === 'clock') {
        var clk = getClockStrings();
        valueText = clk.timeStr;
        subText = clk.dateStr;
      } else if (w === 'now_playing') {
        valueText = (state.mediaInfo && state.mediaInfo.title) || 'Nothing Playing';
        subText = (state.mediaInfo && state.mediaInfo.artist) || (state.mediaInfo && state.mediaInfo.app) || 'Media';
        artBg = (state.mediaInfo && state.mediaInfo.thumbnail) || '';
        if (state.mediaInfo && state.mediaInfo.title) {
          badge = state.mediaInfo.playing ? 'PLAY' : 'PAUSE';
          badgeClass = state.mediaInfo.playing ? 'is-on' : '';
        }
      } else if (w === 'live_fetch') {
        valueText = state.liveValues[btn.id] || '--';
        subText = (btn.config && btn.config.unit) || 'Live Counter';
      }
    } else if (btn.type === 'spotify' && btn.config && (btn.config.action === 'play_pause' || btn.config.action === 'open')) {
      if (state.mediaInfo && state.mediaInfo.title) {
        subText = state.mediaInfo.title + (state.mediaInfo.artist ? ' · ' + state.mediaInfo.artist : '');
        artBg = (state.mediaInfo && state.mediaInfo.thumbnail) || '';
      }
    } else if (btn.type === 'conditional') {
      var cond = (btn.config && btn.config.condition) || 'obs_streaming';
      var matched = false;
      if (cond === 'obs_streaming') matched = Boolean(state.obs && state.obs.streaming);
      else if (cond === 'obs_recording') matched = Boolean(state.obs && state.obs.recording);
      else if (cond === 'pc_muted') matched = Boolean(state.muted);
      else if (cond === 'mic_muted') matched = Boolean(state.micMuted);
      if (matched) {
        label = (btn.config && btn.config.thenLabel) || label;
        badge = 'ACTIVE';
        badgeClass = 'is-live';
      } else {
        label = (btn.config && btn.config.elseLabel) || label;
        badge = 'READY';
      }
    } else if (btn.type === 'timer') {
      var t = ensureTimerState(btn);
      valueText = formatTimeMMSS(t.mode === 'stopwatch' ? t.elapsed : t.remaining);
      badge = t.running ? 'RUN' : '';
      badgeClass = t.running ? 'is-on' : '';
    }

    return {
      label: label,
      icon: icon,
      color: color,
      badge: badge,
      badgeClass: badgeClass,
      valueText: valueText,
      subText: subText,
      artBg: artBg
    };
  }

  function ensureTimerState(btn) {
    if (!state.timers[btn.id]) {
      var mode = (btn.config && btn.config.mode) || 'countdown';
      var sec = parseInt(btn.config && btn.config.seconds, 10) || 300;
      state.timers[btn.id] = {
        mode: mode,
        initial: sec,
        remaining: sec,
        elapsed: 0,
        running: false
      };
    }
    return state.timers[btn.id];
  }

  function renderGrid() {
    var surface = getActiveSurface();
    if (!surface) {
      elGrid.innerHTML = '';
      return;
    }

    var cols = surface.cols || 4;
    var rows = surface.rows || 3;
    var isPortraitPhone = state.layoutMode === 'phone' || (state.layoutMode === 'auto' && window.innerHeight > window.innerWidth && window.innerWidth < 620);
    if (isPortraitPhone && cols > rows) {
      var tmpCols = cols;
      cols = rows;
      rows = tmpCols;
    }
    var slotMap = {};
    var buttons = surface.buttons || [];
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      slotMap[b.slot] = b;
    }

    var occupied = {};
    var html = '';

    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        if (occupied[r + '_' + c]) continue;
        var slot = r * cols + c;
        var btn = slotMap[slot];
        var cs = btn ? Math.max(1, Math.min(2, parseInt(btn.colSpan, 10) || 1)) : 1;
        var rs = btn ? Math.max(1, Math.min(2, parseInt(btn.rowSpan, 10) || 1)) : 1;
        if (c + cs > cols) cs = cols - c;
        if (r + rs > rows) rs = rows - r;

        for (var dr = 0; dr < rs; dr++) {
          for (var dc = 0; dc < cs; dc++) {
            occupied[(r + dr) + '_' + (c + dc)] = true;
          }
        }

        var leftPct = (c * 100 / cols).toFixed(4) + '%';
        var topPct = (r * 100 / rows).toFixed(4) + '%';
        var widthPct = (cs * 100 / cols).toFixed(4) + '%';
        var heightPct = (rs * 100 / rows).toFixed(4) + '%';
        var posStyle = 'left:' + leftPct + ';top:' + topPct + ';width:' + widthPct + ';height:' + heightPct + ';';

        html += '<div class="deck-cell" style="' + posStyle + '">';
        if (btn) {
          var v = getButtonVisual(btn);
          var borderCol = hexToRgba(v.color, 0.36);
          var pillBg = hexToRgba(v.color, 0.14);
          var iconHtml = btn.image
            ? '<div class="tile-icon-pill" style="background-color:' + pillBg + ';"><img class="tile-img" src="' + escapeHtml(btn.image) + '" alt=""></div>'
            : '<div class="tile-icon-pill" style="background-color:' + pillBg + ';color:' + escapeHtml(v.color) + ';"><div class="tile-icon">' + (window.DeckIcons ? window.DeckIcons.getSvg(v.icon, 26) : '') + '</div></div>';
          var hasHold = Boolean(btn.holdAction && btn.holdAction.type);
          var isAppSlider = (btn.type === 'app_volume' && btn.config && btn.config.action === 'slider') || btn.type === 'obs_mixer';
          var isDial = btn.type === 'dial';
          var sliderVal = typeof state.appVolValues[btn.id] === 'number' ? state.appVolValues[btn.id] : (parseInt(btn.config && btn.config.value, 10) || 80);
          if (btn.type === 'obs_mixer' && state.obs && state.obs.inputs) {
            for (var oi = 0; oi < state.obs.inputs.length; oi++) {
              if (state.obs.inputs[oi].name === ((btn.config && btn.config.inputName) || 'Mic/Aux')) {
                sliderVal = state.obs.inputs[oi].volume;
                if (state.obs.inputs[oi].muted) { v.badge = 'MUTED'; v.badgeClass = 'is-live'; }
                break;
              }
            }
          }
          if (btn.type === 'sound' && state.activeSounds[btn.id]) {
            v.badge = 'LOOP';
            v.badgeClass = 'is-on';
          }
          var dialVal = typeof state.dialValues[btn.id] === 'number' ? state.dialValues[btn.id] : (btn.config && btn.config.mode === 'pc_volume' ? state.volume : 50);
          var dialUnit = (btn.config && btn.config.unit !== undefined) ? btn.config.unit : '%';
          var dialOffset = (150.8 * (1 - Math.max(0, Math.min(100, dialVal)) / 100)).toFixed(1);
          var timerPct = 0;
          if (btn.type === 'timer') {
            var tm = ensureTimerState(btn);
            if (tm.mode !== 'stopwatch' && tm.initial > 0) {
              timerPct = Math.round((tm.remaining / tm.initial) * 100);
            }
          }

          html +=
            '<button class="deck-tile" type="button" data-btn-id="' + escapeHtml(btn.id) + '" style="border-color:' + borderCol + ';">' +
            (v.artBg ? '<div class="tile-art-bg" data-dyn-art="' + escapeHtml(btn.id) + '" style="background-image:url(\'' + escapeHtml(v.artBg) + '\');"></div>' : '') +
            '<span class="tile-accent" style="background-color:' + escapeHtml(v.color) + ';"></span>' +
            (v.badge ? '<span class="tile-badge ' + v.badgeClass + '">' + escapeHtml(v.badge) + '</span>' : '') +
            (hasHold ? '<span class="tile-hold-dot" title="Hold for secondary action"></span>' : '') +
            (isDial
              ? '<div class="dial-wrap">' +
                  '<svg class="dial-svg" viewBox="0 0 60 60"><circle cx="30" cy="30" r="24" fill="none" stroke="#1e293b" stroke-width="5"></circle>' +
                  '<circle data-dial-arc="' + escapeHtml(btn.id) + '" cx="30" cy="30" r="24" fill="none" stroke="' + escapeHtml(v.color) + '" stroke-width="5" stroke-linecap="round" stroke-dasharray="150.8" stroke-dashoffset="' + dialOffset + '"></circle></svg>' +
                  '<span class="dial-val-txt" data-dyn-val="' + escapeHtml(btn.id) + '">' + dialVal + escapeHtml(dialUnit) + '</span>' +
                '</div>' +
                '<div class="dial-btns"><span class="dial-step-btn" data-dial-btn="' + escapeHtml(btn.id) + '" data-dial-dir="ccw">-</span><span class="dial-step-btn" data-dial-btn="' + escapeHtml(btn.id) + '" data-dial-dir="cw">+</span></div>'
              : (isAppSlider
                ? '<div class="tile-value" data-dyn-val="' + escapeHtml(btn.id) + '">' + sliderVal + '%</div>' +
                  '<input type="range" class="tile-slider" min="0" max="100" value="' + sliderVal + '" data-slider-btn="' + escapeHtml(btn.id) + '">'
                : (v.valueText
                  ? '<div class="tile-value" data-dyn-val="' + escapeHtml(btn.id) + '">' + escapeHtml(v.valueText) + '</div>' +
                    (v.subText ? '<div class="tile-sub" data-dyn-sub="' + escapeHtml(btn.id) + '">' + escapeHtml(v.subText) + '</div>' : '')
                  : iconHtml + (v.subText ? '<div class="tile-sub" data-dyn-sub="' + escapeHtml(btn.id) + '">' + escapeHtml(v.subText) + '</div>' : '')))) +
            '<div class="tile-label">' + escapeHtml(v.label) + '</div>' +
            (btn.type === 'timer' && timerPct > 0 ? '<div class="tile-progress" data-dyn-prog="' + escapeHtml(btn.id) + '" style="width:' + timerPct + '%;background-color:' + escapeHtml(v.color) + ';"></div>' : '') +
            '</button>';
        } else {
          html += '<div class="deck-tile is-empty"></div>';
        }
        html += '</div>';
      }
    }

    elGrid.innerHTML = html;
    bindTileEvents();
    pollLiveFetchWidgets();
  }

  function bindTileEvents() {
    var sliders = elGrid.getElementsByClassName('tile-slider');
    for (var s = 0; s < sliders.length; s++) {
      (function (sl) {
        var btnId = sl.getAttribute('data-slider-btn');
        var timer = null;
        function stopEvt(e) { e.stopPropagation(); }
        sl.addEventListener('touchstart', stopEvt, false);
        sl.addEventListener('mousedown', stopEvt, false);
        sl.addEventListener('touchend', stopEvt, false);
        sl.addEventListener('mouseup', stopEvt, false);
        sl.oninput = function (e) {
          e.stopPropagation();
          var val = parseInt(sl.value, 10) || 0;
          state.appVolValues[btnId] = val;
          var valEl = document.querySelector('[data-dyn-val="' + btnId + '"]');
          if (valEl) valEl.textContent = val + '%';
          if (timer) clearTimeout(timer);
          timer = setTimeout(function () {
            var btn = findBtnById(btnId);
            if (!btn) return;
            if (btn.type === 'obs_mixer') {
              var iname = (btn.config && btn.config.inputName) || 'Mic/Aux';
              if (state.wsConnected && state.ws && state.ws.readyState === 1) {
                state.ws.send(JSON.stringify({ type: 'action', actionType: 'obs_mixer', config: { inputName: iname, action: 'set', value: val } }));
              } else {
                xhrJson('POST', '/api/trigger', { action: { type: 'obs_mixer', config: { inputName: iname, action: 'set', value: val } } }, function () {});
              }
              return;
            }
            var appName = (btn.config && (btn.config.processName || btn.config.app)) || 'Spotify';
            if (state.wsConnected && state.ws && state.ws.readyState === 1) {
              state.ws.send(JSON.stringify({
                type: 'action',
                actionType: 'app_volume',
                config: { processName: appName, action: 'set', value: val }
              }));
            } else {
              xhrJson('POST', '/api/trigger', {
                action: { type: 'app_volume', config: { processName: appName, action: 'set', value: val } }
              }, function () {});
            }
          }, 70);
        };
      })(sliders[s]);
    }

    var dialBtns = elGrid.getElementsByClassName('dial-step-btn');
    for (var d = 0; d < dialBtns.length; d++) {
      (function (db) {
        var did = db.getAttribute('data-dial-btn');
        var ddir = db.getAttribute('data-dial-dir');
        function stopAndStep(ev) {
          ev.stopPropagation();
          if (ev.type === 'touchend') ev.preventDefault();
          sendDialStep(did, ddir);
        }
        db.addEventListener('touchstart', function (e) { e.stopPropagation(); }, false);
        db.addEventListener('mousedown', function (e) { e.stopPropagation(); }, false);
        db.addEventListener('touchend', stopAndStep, false);
        db.addEventListener('click', stopAndStep, false);
      })(dialBtns[d]);
    }

    var tiles = elGrid.getElementsByClassName('deck-tile');
    for (var i = 0; i < tiles.length; i++) {
      var tile = tiles[i];
      var btnId = tile.getAttribute('data-btn-id');
      if (!btnId) continue;

      (function (el, id) {
        var holdTimer = null;
        var held = false;
        var moved = false;
        var startX = 0;
        var startY = 0;
        var active = false;

        function onDown(ev) {
          if (ev.target && ev.target.className && String(ev.target.className).indexOf('tile-slider') !== -1) return;
          state.lastInteraction = Date.now();
          if (ev.type === 'touchstart') {
            state.lastTouchTime = Date.now();
            if (ev.touches && ev.touches[0]) {
              startX = ev.touches[0].clientX;
              startY = ev.touches[0].clientY;
            }
          } else if (Date.now() - state.lastTouchTime < 500) {
            return;
          } else {
            startX = ev.clientX || 0;
            startY = ev.clientY || 0;
          }
          held = false;
          moved = false;
          active = true;
          el.className += ' is-pressed';

          holdTimer = setTimeout(function () {
            if (!moved && active) {
              held = true;
              handleLongPress(id);
            }
          }, 650);
        }

        function onMove(ev) {
          if (!active) return;
          var x = (ev.touches && ev.touches[0]) ? ev.touches[0].clientX : (ev.clientX || 0);
          var y = (ev.touches && ev.touches[0]) ? ev.touches[0].clientY : (ev.clientY || 0);
          var btnObj = findBtnById(id);
          if (btnObj && btnObj.type === 'dial') {
            var dyDial = startY - y;
            var dxDial = x - startX;
            var delta = Math.abs(dyDial) > Math.abs(dxDial) ? dyDial : dxDial;
            if (Math.abs(delta) >= 22) {
              moved = true;
              if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
              sendDialStep(id, delta > 0 ? 'cw' : 'ccw');
              startX = x;
              startY = y;
            }
            return;
          }
          if (Math.abs(x - startX) > 18 || Math.abs(y - startY) > 18) {
            moved = true;
            el.className = el.className.replace(/\bis-pressed\b/g, '').trim();
            if (holdTimer) {
              clearTimeout(holdTimer);
              holdTimer = null;
            }
          }
        }

        function onUp(ev) {
          if (!active) return;
          active = false;
          el.className = el.className.replace(/\bis-pressed\b/g, '').trim();
          if (holdTimer) {
            clearTimeout(holdTimer);
            holdTimer = null;
          }
          if (ev.type === 'touchend') {
            ev.preventDefault();
          }
          if (!held && !moved) {
            triggerButton(id, false);
          }
        }

        el.addEventListener('touchstart', onDown, false);
        el.addEventListener('touchmove', onMove, false);
        el.addEventListener('touchend', onUp, false);
        el.addEventListener('touchcancel', function () {
          active = false;
          el.className = el.className.replace(/\bis-pressed\b/g, '').trim();
          if (holdTimer) {
            clearTimeout(holdTimer);
            holdTimer = null;
          }
        }, false);
        el.addEventListener('mousedown', onDown, false);
        el.addEventListener('mouseup', onUp, false);
        el.addEventListener('mouseleave', function () {
          active = false;
          el.className = el.className.replace(/\bis-pressed\b/g, '').trim();
          if (holdTimer) {
            clearTimeout(holdTimer);
            holdTimer = null;
          }
        }, false);
      })(tile, btnId);
    }
  }

  function searchButtonList(list, id) {
    if (!list) return null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
      if (list[i].type === 'folder' && list[i].config && list[i].config.buttons) {
        var hit = searchButtonList(list[i].config.buttons, id);
        if (hit) return hit;
      }
    }
    return null;
  }

  function findBtnById(id) {
    if (!state.deck || !state.deck.pages) return null;
    for (var i = 0; i < state.deck.pages.length; i++) {
      var hit = searchButtonList(state.deck.pages[i].buttons, id);
      if (hit) return hit;
    }
    return null;
  }

  function handleLongPress(id) {
    var btn = findBtnById(id);
    if (!btn) return;
    if (btn.type === 'timer') {
      var t = ensureTimerState(btn);
      t.running = false;
      t.remaining = t.initial;
      t.elapsed = 0;
      renderGrid();
      showToast(btn.label + ' reset');
      return;
    }
    if (btn.holdAction && btn.holdAction.type) {
      triggerButton(id, true);
    }
  }

  function switchPage(pageId) {
    if (!pageId) return;
    state.currentPageId = pageId;
    renderTabs();
    renderGrid();
  }

  if (elBtnFolderBack) {
    elBtnFolderBack.onclick = function () {
      state.folderStack.pop();
      renderTabs();
      renderGrid();
    };
  }

  function openAudioPicker() {
    elAudioList.innerHTML = 'Loading PC audio devices...';
    elAudioOverlay.style.display = 'flex';
    xhrJson('GET', '/api/windows/audio-devices', null, function (status, data) {
      if (status !== 200 || !data || !data.devices || !data.devices.length) {
        elAudioList.innerHTML = '<div style="color:#94a3b8;font-size:13px;">No playback devices found.</div>';
        return;
      }
      var html = '';
      for (var i = 0; i < data.devices.length; i++) {
        var d = data.devices[i];
        html += '<button class="audio-dev-btn' + (d.isDefault ? ' is-active' : '') + '" type="button" data-dev-name="' + escapeHtml(d.name) + '">' +
          escapeHtml(d.name) + (d.isDefault ? ' (Current)' : '') + '</button>';
      }
      elAudioList.innerHTML = html;
      var btns = elAudioList.getElementsByClassName('audio-dev-btn');
      for (var j = 0; j < btns.length; j++) {
        btns[j].onclick = function () {
          var name = this.getAttribute('data-dev-name');
          elAudioOverlay.style.display = 'none';
          if (state.wsConnected && state.ws && state.ws.readyState === 1) {
            state.ws.send(JSON.stringify({ type: 'action', actionType: 'audio_output', config: { deviceName: name } }));
          } else {
            xhrJson('POST', '/api/trigger', { action: { type: 'audio_output', config: { deviceName: name } } }, function (_, r) {
              handleActionResult(r);
            });
          }
        };
      }
    });
  }
  elAudioClose.onclick = function () { elAudioOverlay.style.display = 'none'; };

  function sendDialStep(btnId, dir) {
    var btn = findBtnById(btnId);
    if (!btn) return;
    var step = parseInt(btn.config && btn.config.step, 10) || 4;
    var cur = typeof state.dialValues[btnId] === 'number' ? state.dialValues[btnId] : (btn.config && btn.config.mode === 'pc_volume' ? state.volume : 50);
    if (dir === 'cw') cur = Math.min(100, cur + step);
    else if (dir === 'ccw') cur = Math.max(0, cur - step);
    state.dialValues[btnId] = cur;
    var valEl = document.querySelector('[data-dyn-val="' + btnId + '"]');
    var arcEl = document.querySelector('[data-dial-arc="' + btnId + '"]');
    var unit = (btn.config && btn.config.unit !== undefined) ? btn.config.unit : '%';
    if (valEl) valEl.textContent = cur + unit;
    if (arcEl) arcEl.setAttribute('stroke-dashoffset', (150.8 * (1 - cur / 100)).toFixed(1));
    var settings = (state.deck && state.deck.settings) || {};
    if (settings.hapticFeedback && navigator.vibrate) {
      try { navigator.vibrate(10); } catch (e) {}
    }
    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'dial_step', buttonId: btnId, dir: dir, value: cur, requestId: 'd-' + (++state.reqSeq) }));
    } else {
      xhrJson('POST', '/api/trigger', { action: { type: 'dial_step', config: { mode: btn.config && btn.config.mode, dir: dir, value: cur } } }, function () {});
    }
  }

  function triggerButton(buttonId, isHold) {
    var btn = findBtnById(buttonId);
    if (!btn) return;

    var settings = (state.deck && state.deck.settings) || {};
    if (settings.hapticFeedback && navigator.vibrate) {
      try { navigator.vibrate(isHold ? 32 : 18); } catch (e) {}
    }
    if (settings.soundFeedback) {
      playTone('click');
    }

    if (!isHold && btn.type === 'nav_page') {
      state.folderStack = [];
      switchPage(btn.config && btn.config.pageId);
      return;
    }

    if (!isHold && btn.type === 'folder') {
      state.folderStack.push({
        label: btn.label || 'Folder',
        cols: (btn.config && btn.config.cols) || 4,
        rows: (btn.config && btn.config.rows) || 3,
        buttons: (btn.config && btn.config.buttons) || []
      });
      renderTabs();
      renderGrid();
      return;
    }

    if (!isHold && btn.type === 'audio_output' && btn.config && btn.config.action === 'picker') {
      openAudioPicker();
      return;
    }

    if (!isHold && btn.type === 'remote_pad') {
      elRemoteOverlay.style.display = 'flex';
      return;
    }

    if (!isHold && btn.type === 'dictate') {
      openDictateOverlay();
      return;
    }

    if (!isHold && btn.type === 'stream_chat') {
      if (btn.config && btn.config.channel) elChatChannel.value = btn.config.channel;
      elChatOverlay.style.display = 'flex';
      if (btn.config && btn.config.channel) connectTwitchChat(btn.config.channel);
      return;
    }

    if (!isHold && btn.type === 'dial') {
      sendDialStep(buttonId, 'press');
      return;
    }

    if (!isHold && btn.type === 'obs_mixer') {
      var iname = (btn.config && btn.config.inputName) || 'Mic/Aux';
      if (state.wsConnected && state.ws && state.ws.readyState === 1) {
        state.ws.send(JSON.stringify({ type: 'action', actionType: 'obs_mixer', config: { inputName: iname, action: 'mute' } }));
      }
      return;
    }

    if (!isHold && btn.type === 'timer') {
      var t = ensureTimerState(btn);
      t.running = !t.running;
      renderGrid();
      showToast(t.running ? 'Timer started (hold to reset)' : 'Timer paused');
      return;
    }

    if (!isHold && btn.type === 'widget') {
      if (btn.config && btn.config.widget === 'live_fetch') {
        pollLiveFetchWidgets(true);
      }
      refreshDynamicWidgets();
      return;
    }

    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      var reqId = 'r-' + (++state.reqSeq);
      state.ws.send(JSON.stringify({
        type: 'trigger',
        requestId: reqId,
        buttonId: buttonId,
        hold: Boolean(isHold)
      }));
    } else {
      xhrJson('POST', '/api/trigger', { buttonId: buttonId, hold: Boolean(isHold), deviceName: detectDeviceName() }, function (status, res) {
        handleActionResult(res);
      });
    }
  }

  function handleActionResult(res) {
    if (!res) return;
    if (res.clientSoundStop) {
      stopAllSounds();
    }
    if (res.clientSound) {
      playTone(res.clientSound, Boolean(res.clientLoop), res.buttonId || '');
    }
    if (res.clientDim) {
      enterDim();
    }
    if (!res.ok && res.error) {
      showToast(res.error, true);
    } else if (res.simulated) {
      showToast(res.message || 'Simulated (Preview)');
    } else if (res.message && res.message !== 'Done') {
      showToast(res.message);
    }
  }

  var lastLivePoll = 0;
  function pollLiveFetchWidgets(force) {
    var now = Date.now();
    if (!force && now - lastLivePoll < 25000) return;
    var surface = getActiveSurface();
    if (!surface || !surface.buttons) return;
    var hasAny = false;
    for (var i = 0; i < surface.buttons.length; i++) {
      var b = surface.buttons[i];
      if (b.type === 'widget' && b.config && b.config.widget === 'live_fetch' && b.config.url) {
        hasAny = true;
        (function (btn) {
          var q = '/api/live-fetch?url=' + encodeURIComponent(btn.config.url) + '&path=' + encodeURIComponent(btn.config.path || '');
          xhrJson('GET', q, null, function (st, r) {
            if (st === 200 && r && r.ok) {
              state.liveValues[btn.id] = r.value || '--';
              refreshDynamicWidgets();
            }
          });
        })(b);
      }
    }
    if (hasAny) lastLivePoll = now;
  }

  function refreshDynamicWidgets() {
    elPcStats.textContent = 'CPU ' + state.stats.cpuPercent + '% · RAM ' + state.stats.memPercent + '%';
    elQuickVol.value = state.volume;
    elQuickVolVal.textContent = state.volume + '%';
    elQuickMute.className = state.muted ? 'icon-btn is-active' : 'icon-btn';
    elQuickMute.textContent = state.muted ? 'Muted' : 'Mute';
    if (elQuickMic) {
      elQuickMic.className = state.micMuted ? 'icon-btn is-active' : 'icon-btn';
      elQuickMic.textContent = state.micMuted ? 'Mic Off' : 'Mic';
    }

    var surface = getActiveSurface();
    if (!surface || !surface.buttons) return;
    var clk = getClockStrings();

    for (var i = 0; i < surface.buttons.length; i++) {
      var btn = surface.buttons[i];
      var valEl = document.querySelector('[data-dyn-val="' + btn.id + '"]');
      var subEl = document.querySelector('[data-dyn-sub="' + btn.id + '"]');
      if (btn.type === 'widget' && valEl) {
        var w = btn.config && btn.config.widget;
        if (w === 'sys_monitor') {
          valEl.textContent = state.stats.cpuPercent + '% CPU';
          if (subEl) subEl.textContent = state.stats.memPercent + '% RAM';
        } else if (w === 'pc_vitals') {
          valEl.textContent = 'CPU ' + state.stats.cpuPercent + '% · GPU ' + (state.stats.gpuPercent || 0) + '%';
          if (subEl) subEl.textContent = 'RAM ' + state.stats.memPercent + '% · Disk ' + (state.stats.diskPercent || 0) + '%';
        } else if (w === 'telemetry_strip') {
          var cT = state.stats.cpuTemp ? (' ' + state.stats.cpuTemp + 'C') : '';
          var gT = state.stats.gpuTemp ? (' ' + state.stats.gpuTemp + 'C') : '';
          valEl.textContent = 'CPU ' + state.stats.cpuPercent + '%' + cT + ' · GPU ' + (state.stats.gpuPercent || 0) + '%' + gT;
          if (subEl) subEl.textContent = 'RAM ' + state.stats.memPercent + '% · Net ' + (state.stats.netDownMbps || 0) + '/' + (state.stats.netUpMbps || 0) + 'M';
        } else if (w === 'clock') {
          valEl.textContent = clk.timeStr;
          if (subEl) subEl.textContent = clk.dateStr;
        } else if (w === 'now_playing') {
          valEl.textContent = (state.mediaInfo && state.mediaInfo.title) || 'Nothing Playing';
          if (subEl) subEl.textContent = (state.mediaInfo && state.mediaInfo.artist) || (state.mediaInfo && state.mediaInfo.app) || 'Media';
        } else if (w === 'live_fetch') {
          valEl.textContent = state.liveValues[btn.id] || '--';
        }
      } else if (btn.type === 'spotify' && btn.config && (btn.config.action === 'play_pause' || btn.config.action === 'open')) {
        if (subEl) {
          subEl.textContent = (state.mediaInfo && state.mediaInfo.title)
            ? state.mediaInfo.title + (state.mediaInfo.artist ? ' · ' + state.mediaInfo.artist : '')
            : '';
        }
      } else if (btn.type === 'timer' && valEl) {
        var t = ensureTimerState(btn);
        valEl.textContent = formatTimeMMSS(t.mode === 'stopwatch' ? t.elapsed : t.remaining);
        var progEl = document.querySelector('[data-dyn-prog="' + btn.id + '"]');
        if (progEl && t.mode !== 'stopwatch' && t.initial > 0) {
          progEl.style.width = Math.round((t.remaining / t.initial) * 100) + '%';
        }
      }
    }
    if (state.dimmed) {
      var ssMode = (state.deck && state.deck.settings && state.deck.settings.screensaverMode) || 'clock_media';
      elDimOverlay.className = ssMode === 'pure_black' ? 'dim-overlay is-pure-black' : 'dim-overlay';
      elDimClock.textContent = clk.timeStr;
      if (elDimDate) elDimDate.textContent = clk.dateStr;
      var tempTxt = state.stats.cpuTemp ? (' (' + state.stats.cpuTemp + 'C)') : '';
      var gpuTxt = ' · GPU ' + (state.stats.gpuPercent || 0) + '%' + (state.stats.gpuTemp ? (' (' + state.stats.gpuTemp + 'C)') : '');
      elDimStats.textContent = 'CPU ' + state.stats.cpuPercent + '%' + tempTxt + gpuTxt + ' · RAM ' + state.stats.memPercent + '%';
      if (elDimMedia && ssMode !== 'pure_black') {
        elDimMedia.style.display = 'flex';
        if (elDimTrack) elDimTrack.textContent = (state.mediaInfo && state.mediaInfo.title) || 'Desk Clock Mode';
        if (elDimArtist) elDimArtist.textContent = (state.mediaInfo && (state.mediaInfo.artist || state.mediaInfo.app)) || 'Media Frame';
        if (elDimArt) {
          if (state.mediaInfo && state.mediaInfo.thumbnail) {
            elDimArt.src = state.mediaInfo.thumbnail;
            elDimArt.style.display = 'block';
          } else {
            elDimArt.style.display = 'none';
          }
        }
      }
    }
  }

  function applyStatePayload(msg) {
    var needGridRedraw = false;
    if (msg.stats) state.stats = msg.stats;
    if (msg.mediaInfo) state.mediaInfo = msg.mediaInfo;
    if (typeof msg.volume === 'number') state.volume = msg.volume;
    if (typeof msg.muted === 'boolean') {
      if (state.muted !== msg.muted) needGridRedraw = true;
      state.muted = msg.muted;
    }
    if (typeof msg.micMuted === 'boolean') {
      if (state.micMuted !== msg.micMuted) needGridRedraw = true;
      state.micMuted = msg.micMuted;
    }
    if (msg.obs) {
      state.obs = msg.obs;
      needGridRedraw = true;
    }
    if (msg.toggleStates) {
      state.toggleStates = msg.toggleStates;
      needGridRedraw = true;
    }
    if (needGridRedraw) {
      renderGrid();
    }
    refreshDynamicWidgets();
  }

  function connectWS() {
    if (!window.WebSocket) {
      startHttpFallback();
      return;
    }
    var proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
    var url = proto + window.location.host + '/ws';
    var ws;
    try {
      ws = new WebSocket(url);
    } catch (e) {
      startHttpFallback();
      return;
    }

    state.ws = ws;

    ws.onopen = function () {
      state.wsConnected = true;
      setConnStatus('ws');
      stopHttpFallback();
      ws.send(JSON.stringify({
        type: 'hello',
        role: 'deck',
        deviceId: state.deviceId,
        deviceName: detectDeviceName(),
        token: state.token
      }));
    };

    ws.onmessage = function (ev) {
      var msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (e) {
        return;
      }

      if (msg.type === 'init' || msg.type === 'auth_ok') {
        if (msg.token) {
          state.token = msg.token;
          try { window.localStorage.setItem('deck_token', msg.token); } catch (e) {}
        }
        if (msg.authenticated === false && msg.pinRequired) {
          if (urlPin) {
            var pTry = urlPin;
            urlPin = '';
            ws.send(JSON.stringify({ type: 'auth', pin: pTry }));
          } else {
            elPinOverlay.style.display = 'flex';
          }
        } else {
          elPinOverlay.style.display = 'none';
        }
        if (msg.deck) {
          state.deck = msg.deck;
          applySettings(true);
          renderTabs();
          renderGrid();
        }
        applyStatePayload(msg);
        sendBatteryTelemetry();
      } else if (msg.type === 'auth_error') {
        elPinErr.textContent = msg.error || 'Wrong PIN';
      } else if (msg.type === 'deck_updated') {
        state.deck = msg.deck;
        state.folderStack = [];
        applySettings();
        renderTabs();
        renderGrid();
        showToast('Deck updated');
      } else if (msg.type === 'switch_page') {
        if (msg.pageId && msg.pageId !== state.currentPageId) {
          state.folderStack = [];
          switchPage(msg.pageId);
          showToast('Auto-switched: ' + (msg.windowTitle || msg.pageId));
        }
      } else if (msg.type === 'pc_locked') {
        if (msg.locked && !state.dimmed) {
          enterDim();
        }
      } else if (msg.type === 'stats') {
        state.stats = msg.stats;
        var redraw = false;
        if (typeof msg.micMuted === 'boolean' && msg.micMuted !== state.micMuted) {
          state.micMuted = msg.micMuted;
          redraw = true;
        }
        if (msg.mediaInfo) {
          var prevKey = (state.mediaInfo.title || '') + '|' + (state.mediaInfo.thumbnail || '') + '|' + Boolean(state.mediaInfo.playing);
          var nextKey = (msg.mediaInfo.title || '') + '|' + (msg.mediaInfo.thumbnail || '') + '|' + Boolean(msg.mediaInfo.playing);
          state.mediaInfo = msg.mediaInfo;
          if (prevKey !== nextKey) redraw = true;
        }
        if (redraw) renderGrid();
        refreshDynamicWidgets();
      } else if (msg.type === 'state') {
        applyStatePayload(msg);
      } else if (msg.type === 'clipboard') {
        elClipBox.value = msg.text || '';
        showToast('Got PC clipboard');
      } else if (msg.type === 'result') {
        handleActionResult(msg);
      } else if (msg.type === 'pong' && msg.ts) {
        var rtt = Math.max(1, Date.now() - msg.ts);
        elConnLabel.textContent = 'Live · ' + rtt + 'ms';
      }
    };

    ws.onclose = function () {
      state.wsConnected = false;
      setConnStatus('offline');
      scheduleReconnect();
    };

    ws.onerror = function () {
      state.wsConnected = false;
    };
  }

  function scheduleReconnect() {
    if (reconnectTimer) return;
    startHttpFallback();
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connectWS();
    }, 2500);
  }

  function startHttpFallback() {
    if (httpPollTimer) return;
    fetchHttpBootstrap();
    httpPollTimer = setInterval(function () {
      if (state.wsConnected) return;
      xhrJson('GET', '/api/state', null, function (status, data) {
        if (status === 200 && data) {
          setConnStatus('http');
          applyStatePayload(data);
        }
      });
    }, 4000);
  }

  function stopHttpFallback() {
    if (httpPollTimer) {
      clearInterval(httpPollTimer);
      httpPollTimer = null;
    }
  }

  function fetchHttpBootstrap() {
    xhrJson('GET', '/api/deck', null, function (status, data) {
      if (status === 401) {
        elPinOverlay.style.display = 'flex';
        return;
      }
      if (status === 200 && data && data.pages) {
        setConnStatus('http');
        state.deck = data;
        applySettings();
        renderTabs();
        renderGrid();
      }
    });
  }

  // Quick volume & mic controls
  if (elQuickMic) {
    elQuickMic.onclick = function () {
      if (state.wsConnected && state.ws && state.ws.readyState === 1) {
        state.ws.send(JSON.stringify({ type: 'action', actionType: 'mic_mute', config: {} }));
      } else {
        xhrJson('POST', '/api/trigger', { action: { type: 'mic_mute', config: {} } }, function (_, r) {
          handleActionResult(r);
        });
      }
    };
  }
  elQuickMute.onclick = function () {
    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'mute_toggle' }));
    } else {
      xhrJson('POST', '/api/volume', { action: 'toggle_mute' }, function (_, res) {
        if (typeof res.volume === 'number') applyStatePayload(res);
      });
    }
  };

  var volDebounce = null;
  elQuickVol.oninput = function () {
    var val = parseInt(elQuickVol.value, 10) || 0;
    elQuickVolVal.textContent = val + '%';
    if (volDebounce) clearTimeout(volDebounce);
    volDebounce = setTimeout(function () {
      if (state.wsConnected && state.ws && state.ws.readyState === 1) {
        state.ws.send(JSON.stringify({ type: 'volume_set', volume: val }));
      } else {
        xhrJson('POST', '/api/volume', { volume: val }, function (_, res) {
          if (typeof res.volume === 'number') applyStatePayload(res);
        });
      }
    }, 80);
  };

  // Remote Trackpad / Keyboard / Clipboard
  function sendMouse(payload) {
    if (!state.wsConnected || !state.ws || state.ws.readyState !== 1) return;
    payload.type = 'mouse';
    state.ws.send(JSON.stringify(payload));
  }

  elBtnRemote.onclick = function () { elRemoteOverlay.style.display = 'flex'; };
  elRemoteClose.onclick = function () { elRemoteOverlay.style.display = 'none'; };

  var padLastX = 0;
  var padLastY = 0;
  var padMoved = false;
  var padAccX = 0;
  var padAccY = 0;
  var padTimer = null;

  function flushPadMove() {
    padTimer = null;
    if (padAccX !== 0 || padAccY !== 0) {
      sendMouse({ action: 'move', dx: Math.round(padAccX), dy: Math.round(padAccY) });
      padAccX = 0;
      padAccY = 0;
    }
  }

  elTrackpad.addEventListener('touchstart', function (ev) {
    if (ev.touches && ev.touches[0]) {
      padLastX = ev.touches[0].clientX;
      padLastY = ev.touches[0].clientY;
      padMoved = false;
    }
  }, false);

  elTrackpad.addEventListener('touchmove', function (ev) {
    ev.preventDefault();
    if (!ev.touches || !ev.touches[0]) return;
    var x = ev.touches[0].clientX;
    var y = ev.touches[0].clientY;
    var dx = (x - padLastX) * 1.8;
    var dy = (y - padLastY) * 1.8;
    padLastX = x;
    padLastY = y;
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) padMoved = true;
    padAccX += dx;
    padAccY += dy;
    if (!padTimer) padTimer = setTimeout(flushPadMove, 28);
  }, false);

  elTrackpad.addEventListener('touchend', function (ev) {
    ev.preventDefault();
    if (!padMoved) sendMouse({ action: 'click', button: 'left' });
  }, false);

  elPadLClick.onclick = function () { sendMouse({ action: 'click', button: 'left' }); };
  elPadRClick.onclick = function () { sendMouse({ action: 'click', button: 'right' }); };
  elPadScrollUp.onclick = function () { sendMouse({ action: 'scroll', delta: 240 }); };
  elPadScrollDn.onclick = function () { sendMouse({ action: 'scroll', delta: -240 }); };

  elAirSend.onclick = function () {
    var txt = elAirInput.value;
    if (!txt) return;
    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'action', actionType: 'type_text', config: { text: txt, mode: 'clipboard' } }));
    }
    elAirInput.value = '';
  };
  elAirEnter.onclick = function () { sendMouse({ action: 'key', key: 'enter' }); };
  elAirBksp.onclick = function () { sendMouse({ action: 'key', key: 'backspace' }); };

  elClipPull.onclick = function () {
    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'clipboard_get', requestId: 'clip-' + (++state.reqSeq) }));
    } else {
      xhrJson('GET', '/api/clipboard', null, function (_, r) {
        if (r && typeof r.text === 'string') elClipBox.value = r.text;
      });
    }
  };
  elClipPush.onclick = function () {
    var txt = elClipBox.value || '';
    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'clipboard_set', text: txt, requestId: 'clip-' + (++state.reqSeq) }));
    } else {
      xhrJson('POST', '/api/clipboard', { text: txt }, function (_, r) { handleActionResult(r); });
    }
  };

  // Fullscreen toggle
  elBtnFs.onclick = function () {
    var doc = document;
    var root = document.documentElement;
    var isFs = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (!isFs) {
      if (root.requestFullscreen) root.requestFullscreen();
      else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
    } else {
      if (doc.exitFullscreen) doc.exitFullscreen();
      else if (doc.webkitExitFullscreen) doc.webkitExitFullscreen();
    }
  };

  // Keep-Awake (Screen Wake Lock API + Android WebView Native Bridge)
  function requestWakeLock() {
    if (window.AndroidBridge && window.AndroidBridge.setKeepAwake) {
      try { window.AndroidBridge.setKeepAwake(true); } catch (e) {}
    }
    if (navigator.wakeLock && navigator.wakeLock.request) {
      try {
        navigator.wakeLock.request('screen').then(function () {}, function () {});
      } catch (e) {}
    }
  }
  if (document.addEventListener) {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') {
        requestWakeLock();
      }
    }, false);
  }

  function sendPowerState(isDimmed) {
    if (window.AndroidBridge && window.AndroidBridge.setDimMode) {
      try { window.AndroidBridge.setDimMode(Boolean(isDimmed)); } catch (e) {}
    }
    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'power_state', dimmed: Boolean(isDimmed) }));
    }
  }

  function driftDimBox() {
    var lx = 36 + Math.floor(Math.random() * 28);
    var ty = 34 + Math.floor(Math.random() * 32);
    elDimBox.style.left = lx + '%';
    elDimBox.style.top = ty + '%';
  }

  // OLED Dimmer
  function enterDim() {
    state.dimmed = true;
    driftDimBox();
    elDimOverlay.style.display = 'block';
    refreshDynamicWidgets();
    sendPowerState(true);
  }
  function exitDim() {
    state.dimmed = false;
    state.lastInteraction = Date.now();
    elDimOverlay.style.display = 'none';
    sendPowerState(false);
    refreshDynamicWidgets();
  }
  elBtnDim.onclick = enterDim;
  elDimOverlay.onclick = exitDim;
  function bindDimMediaBtn(el, act) {
    if (!el) return;
    el.onclick = function (e) {
      if (e && e.stopPropagation) e.stopPropagation();
      if (state.wsConnected && state.ws && state.ws.readyState === 1) {
        state.ws.send(JSON.stringify({ type: 'action', actionType: 'media', config: { action: act } }));
      } else {
        xhrJson('POST', '/api/trigger', { action: { type: 'media', config: { action: act } } }, function () {});
      }
    };
  }
  bindDimMediaBtn(elDimPrev, 'prev');
  bindDimMediaBtn(elDimPlay, 'play_pause');
  bindDimMediaBtn(elDimNext, 'next');

  // PIN unlock
  elPinSubmit.onclick = function () {
    var pin = elPinInput.value;
    elPinErr.textContent = '';
    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'auth', pin: pin }));
    } else {
      xhrJson('POST', '/api/auth', { pin: pin }, function (status, res) {
        if (status === 200 && res.token) {
          state.token = res.token;
          try { window.localStorage.setItem('deck_token', res.token); } catch (e) {}
          elPinOverlay.style.display = 'none';
          fetchHttpBootstrap();
        } else {
          elPinErr.textContent = (res && res.error) || 'Incorrect PIN';
        }
      });
    }
  };

  // 1-second lightweight tick (throttled to 15s when dimmed, with anti-burn-in drift)
  var dimTick = 0;
  var liveTick = 0;
  setInterval(function () {
    var hasActiveTimer = false;
    for (var id in state.timers) {
      if (!Object.prototype.hasOwnProperty.call(state.timers, id)) continue;
      var t = state.timers[id];
      if (!t.running) continue;
      hasActiveTimer = true;
      if (t.mode === 'stopwatch') {
        t.elapsed += 1;
      } else {
        t.remaining -= 1;
        if (t.remaining <= 0) {
          t.remaining = 0;
          t.running = false;
          playTone('alarm');
          showToast('Timer finished!');
          renderGrid();
        }
      }
    }
    if (state.dimmed) {
      dimTick += 1;
      if (dimTick >= 30) {
        driftDimBox();
      }
      if (dimTick >= 15 || hasActiveTimer) {
        if (dimTick >= 30) dimTick = 0;
        refreshDynamicWidgets();
      }
    } else {
      refreshDynamicWidgets();
      liveTick += 1;
      if (liveTick >= 30) {
        liveTick = 0;
        pollLiveFetchWidgets(false);
      }
    }
    var mins = state.deck && state.deck.settings && state.deck.settings.screensaverMinutes;
    if (mins && mins > 0 && !state.dimmed) {
      if (Date.now() - state.lastInteraction > mins * 60000) {
        enterDim();
      }
    }
  }, 1000);

  function sendBatteryTelemetry() {
    if (!state.wsConnected || !state.ws || state.ws.readyState !== 1) return;
    if (window.AndroidBridge && window.AndroidBridge.getBatteryJson) {
      try {
        var bInfo = JSON.parse(window.AndroidBridge.getBatteryJson());
        state.ws.send(JSON.stringify({ type: 'tablet_telemetry', battery: bInfo }));
        return;
      } catch (e) {}
    }
    if (navigator.getBattery) {
      try {
        navigator.getBattery().then(function (bat) {
          if (state.wsConnected && state.ws && state.ws.readyState === 1) {
            state.ws.send(JSON.stringify({
              type: 'tablet_telemetry',
              battery: { level: Math.round(bat.level * 100), charging: Boolean(bat.charging) }
            }));
          }
        }, function () {});
      } catch (e) {}
    }
  }

  setInterval(function () {
    if (!state.dimmed && state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
    }
  }, 10000);

  setInterval(function () {
    if (!state.dimmed) sendBatteryTelemetry();
  }, 60000);

  // Physical volume rocker remapping from Android native wrapper
  window.onHardwareKey = function (keyName) {
    if (!state.wsConnected || !state.ws || state.ws.readyState !== 1) return;
    if (keyName === 'vol_up' || keyName === 'vol_down') {
      state.ws.send(JSON.stringify({
        type: 'action',
        actionType: 'media',
        config: { action: keyName }
      }));
    }
  };

  elBtnSwipeLock.onclick = function () {
    state.swipeLocked = !state.swipeLocked;
    updateSwipeLockBtn();
    showToast(state.swipeLocked ? 'Swipe Locked (Safe for Gaming)' : 'Page Swipe Unlocked');
  };

  // Voice-to-PC Dictation
  var speechRec = null;
  function openDictateOverlay() {
    elDictateOverlay.style.display = 'flex';
    elDictateText.value = '';
    elDictateText.focus();
  }
  elDictateClose.onclick = function () {
    if (speechRec) { try { speechRec.stop(); } catch (e) {} }
    elDictateOverlay.style.display = 'none';
  };
  elDictateMic.onclick = function () {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      elDictateStatus.textContent = 'Browser mic API unavailable — tap text box & use your Android keyboard mic!';
      elDictateText.focus();
      return;
    }
    try {
      speechRec = new SR();
      speechRec.lang = 'en-US';
      speechRec.interimResults = true;
      elDictateStatus.textContent = 'Listening...';
      speechRec.onresult = function (ev) {
        var out = '';
        for (var i = 0; i < ev.results.length; i++) {
          out += ev.results[i][0].transcript;
        }
        elDictateText.value = out;
      };
      speechRec.onerror = function () {
        elDictateStatus.textContent = 'Mic error — tap text box & use your keyboard voice mic.';
      };
      speechRec.onend = function () {
        elDictateStatus.textContent = 'Done listening. Tap Type Into PC to send.';
      };
      speechRec.start();
    } catch (e) {
      elDictateStatus.textContent = 'Tap text box & use your keyboard voice mic.';
    }
  };
  elDictateSend.onclick = function () {
    var txt = elDictateText.value;
    if (!txt) return;
    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'action', actionType: 'type_text', config: { text: txt, mode: 'clipboard' } }));
    } else {
      xhrJson('POST', '/api/trigger', { action: { type: 'type_text', config: { text: txt, mode: 'clipboard' } } }, function () {});
    }
    elDictateOverlay.style.display = 'none';
    showToast('Typed onto PC!');
  };

  // Stream Chat (Anonymous Twitch IRC WebSocket)
  var chatWs = null;
  function appendChatLine(user, text) {
    var row = document.createElement('div');
    row.className = 'chat-line';
    row.innerHTML = '<span class="chat-user">' + escapeHtml(user) + ':</span>' + escapeHtml(text);
    elChatFeed.appendChild(row);
    while (elChatFeed.children.length > 80) {
      elChatFeed.removeChild(elChatFeed.firstChild);
    }
    elChatFeed.scrollTop = elChatFeed.scrollHeight;
  }
  function connectTwitchChat(channel) {
    var ch = String(channel || '').toLowerCase().replace(/^#/, '').trim();
    if (!ch) return;
    if (chatWs) { try { chatWs.close(); } catch (e) {} }
    elChatFeed.innerHTML = '';
    appendChatLine('System', 'Connecting to #' + ch + '...');
    try {
      chatWs = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
      chatWs.onopen = function () {
        chatWs.send('CAP REQ :twitch.tv/tags');
        chatWs.send('PASS SCHMOOPIIE');
        chatWs.send('NICK justinfan' + (10000 + Math.floor(Math.random() * 80000)));
        chatWs.send('JOIN #' + ch);
        appendChatLine('System', 'Joined #' + ch + ' live chat!');
      };
      chatWs.onmessage = function (ev) {
        var lines = String(ev.data || '').split('\r\n');
        for (var i = 0; i < lines.length; i++) {
          var ln = lines[i];
          if (ln.indexOf('PING') === 0) { chatWs.send('PONG :tmi.twitch.tv'); continue; }
          var pIdx = ln.indexOf(' PRIVMSG ');
          if (pIdx !== -1) {
            var msgIdx = ln.indexOf(' :', pIdx);
            var msgTxt = msgIdx !== -1 ? ln.slice(msgIdx + 2) : '';
            var uMatch = ln.match(/:([^!]+)!/);
            var uName = uMatch ? uMatch[1] : 'chatter';
            appendChatLine(uName, msgTxt);
          }
        }
      };
      chatWs.onerror = function () { appendChatLine('System', 'Chat connection failed'); };
    } catch (e) {
      appendChatLine('System', 'WebSocket unsupported');
    }
  }
  elBtnChat.onclick = function () { elChatOverlay.style.display = 'flex'; };
  elChatClose.onclick = function () { elChatOverlay.style.display = 'none'; };
  elChatConnect.onclick = function () { connectTwitchChat(elChatChannel.value); };
  elChatClear.onclick = function () { elChatFeed.innerHTML = ''; };
  elChatMarker.onclick = function () {
    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'action', actionType: 'obs', config: { action: 'create_marker', name: 'Stream Marker' } }));
    }
  };
  elChatReplay.onclick = function () {
    if (state.wsConnected && state.ws && state.ws.readyState === 1) {
      state.ws.send(JSON.stringify({ type: 'action', actionType: 'obs', config: { action: 'save_replay' } }));
    }
  };

  // Horizontal swipe on grid to switch pages (strict ES5)
  var swipeStartX = 0;
  var swipeStartY = 0;
  elGrid.addEventListener('touchstart', function (ev) {
    if (state.swipeLocked) return;
    if (ev.target && ev.target.className && String(ev.target.className).indexOf('tile-slider') !== -1) return;
    if (ev.touches && ev.touches[0]) {
      swipeStartX = ev.touches[0].clientX;
      swipeStartY = ev.touches[0].clientY;
    }
  }, false);
  elGrid.addEventListener('touchend', function (ev) {
    if (state.swipeLocked) return;
    if (ev.target && ev.target.className && String(ev.target.className).indexOf('tile-slider') !== -1) return;
    if (!ev.changedTouches || !ev.changedTouches[0] || !state.deck || !state.deck.pages) return;
    var dx = ev.changedTouches[0].clientX - swipeStartX;
    var dy = ev.changedTouches[0].clientY - swipeStartY;
    if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      var pages = state.deck.pages;
      var idx = -1;
      for (var i = 0; i < pages.length; i++) {
        if (pages[i].id === state.currentPageId) {
          idx = i;
          break;
        }
      }
      if (idx >= 0) {
        state.folderStack = [];
        var nextIdx = dx < 0 ? (idx + 1) % pages.length : (idx - 1 + pages.length) % pages.length;
        switchPage(pages[nextIdx].id);
      }
    }
  }, false);

  // Tools Menu popover + Multi-PC Switcher (strict ES5)
  var toolsMenuOpen = false;
  var toolsLastTouch = 0;
  function setToolsMenuOpen(open) {
    toolsMenuOpen = Boolean(open);
    if (elToolsMenu) {
      if (toolsMenuOpen && elBtnToolsMenu && elBtnToolsMenu.getBoundingClientRect) {
        var r = elBtnToolsMenu.getBoundingClientRect();
        var topPos = Math.max(48, Math.round((r.bottom || 50) + 6));
        elToolsMenu.style.top = topPos + 'px';
        if (typeof window.innerWidth === 'number' && r.right) {
          var rightPos = Math.max(8, Math.round(window.innerWidth - r.right));
          elToolsMenu.style.right = rightPos + 'px';
        }
      }
      elToolsMenu.className = toolsMenuOpen ? 'tools-menu is-open' : 'tools-menu';
      elToolsMenu.style.display = toolsMenuOpen ? 'block' : 'none';
    }
    if (elBtnToolsMenu) {
      elBtnToolsMenu.className = toolsMenuOpen ? 'icon-btn is-active' : 'icon-btn';
      elBtnToolsMenu.setAttribute('aria-expanded', toolsMenuOpen ? 'true' : 'false');
    }
  }
  if (elBtnToolsMenu && elToolsMenu) {
    function toggleToolsHandler(e) {
      if (e && e.type === 'touchend') {
        toolsLastTouch = Date.now();
        if (e.preventDefault) e.preventDefault();
      } else if (e && e.type === 'click' && Date.now() - toolsLastTouch < 450) {
        if (e.stopPropagation) e.stopPropagation();
        return;
      }
      if (e && e.stopPropagation) e.stopPropagation();
      setToolsMenuOpen(!toolsMenuOpen);
    }
    elBtnToolsMenu.addEventListener('touchend', toggleToolsHandler, false);
    elBtnToolsMenu.addEventListener('click', toggleToolsHandler, false);
    document.addEventListener('click', function (e) {
      if (!toolsMenuOpen) return;
      var t = e && e.target;
      if (t === elBtnToolsMenu || (elBtnToolsMenu.contains && elBtnToolsMenu.contains(t))) return;
      if (elToolsMenu.contains && elToolsMenu.contains(t)) return;
      setToolsMenuOpen(false);
    }, false);
    elToolsMenu.addEventListener('click', function (e) {
      var t = e && e.target;
      if (t && t.className && String(t.className).indexOf('tools-item') !== -1) {
        setToolsMenuOpen(false);
      }
    }, false);
  }
  if (elBtnToolsAudio) {
    elBtnToolsAudio.onclick = function () { openAudioPicker(); };
  }
  if (elBtnSwitchPc && window.AndroidBridge && window.AndroidBridge.openSetupScreen) {
    elBtnSwitchPc.style.display = 'block';
    elBtnSwitchPc.onclick = function () {
      window.AndroidBridge.openSetupScreen();
    };
    elConnLabel.style.cursor = 'pointer';
    elConnLabel.onclick = function () {
      if (!state.wsConnected) window.AndroidBridge.openSetupScreen();
    };
  }

  // Boot
  requestWakeLock();
  connectWS();
})();
