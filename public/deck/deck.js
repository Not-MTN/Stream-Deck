(function () {
  'use strict';

  var state = {
    deck: null,
    currentPageId: null,
    stats: { cpuPercent: 0, memPercent: 0 },
    mediaInfo: { title: '', artist: '', app: '' },
    volume: 65,
    muted: false,
    obs: { connected: false, streaming: false, recording: false, currentScene: '' },
    toggleStates: {},
    timers: {}, // buttonId -> { mode, remaining, elapsed, running }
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
  } catch (e) {}

  var elApp = document.getElementById('app');
  var elTopBar = document.getElementById('top-bar');
  var elConnDot = document.getElementById('conn-dot');
  var elConnLabel = document.getElementById('conn-label');
  var elPcStats = document.getElementById('pc-stats');
  var elVolWrap = document.getElementById('volume-wrap');
  var elQuickMute = document.getElementById('btn-quick-mute');
  var elQuickVol = document.getElementById('quick-vol');
  var elQuickVolVal = document.getElementById('quick-vol-val');
  var elBtnDim = document.getElementById('btn-dim');
  var elBtnFs = document.getElementById('btn-fs');
  var elBtnSwitchPc = document.getElementById('btn-switch-pc');
  var elPageTabs = document.getElementById('page-tabs');
  var elGrid = document.getElementById('deck-grid');
  var elToast = document.getElementById('toast');
  var elPinOverlay = document.getElementById('pin-overlay');
  var elPinInput = document.getElementById('pin-input');
  var elPinErr = document.getElementById('pin-err');
  var elPinSubmit = document.getElementById('pin-submit');
  var elDimOverlay = document.getElementById('dim-overlay');
  var elDimClock = document.getElementById('dim-clock');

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

  function playTone(kind) {
    try {
      if (kind && String(kind).indexOf('/sounds/') === 0) {
        var audio = new Audio(kind);
        audio.play();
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
    if (ua.indexOf('Android') !== -1) return 'Android Tablet';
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

  function applySettings() {
    var settings = (state.deck && state.deck.settings) || {};
    var themeClass = settings.theme === 'slate' ? 'theme-slate' : 'theme-oled';
    var powerClass = settings.lowPowerMode !== false ? ' low-power' : '';
    document.body.className = themeClass + powerClass;
    elTopBar.style.display = settings.showTopBar === false ? 'none' : 'flex';
    elPageTabs.style.display = settings.showPageTabs === false ? 'none' : 'flex';
    elVolWrap.style.display = settings.showVolumeBar === false ? 'none' : 'flex';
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

  function renderTabs() {
    if (!state.deck || !state.deck.pages) return;
    var pages = state.deck.pages;
    var html = '';
    for (var i = 0; i < pages.length; i++) {
      var p = pages[i];
      var activeCls = p.id === state.currentPageId ? ' is-active' : '';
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
        switchPage(pid);
      };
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

    if (btn.type === 'toggle') {
      var isOn = Boolean(state.toggleStates[btn.id]);
      if (isOn) {
        label = (btn.config && btn.config.activeLabel) || label;
        color = (btn.config && btn.config.activeColor) || '#ef4444';
        icon = (btn.config && btn.config.activeIcon) || icon;
        badge = 'ON';
        badgeClass = 'is-on';
      }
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
      } else if (w === 'clock') {
        var clk = getClockStrings();
        valueText = clk.timeStr;
        subText = clk.dateStr;
      } else if (w === 'now_playing') {
        valueText = (state.mediaInfo && state.mediaInfo.title) || 'Nothing Playing';
        subText = (state.mediaInfo && state.mediaInfo.artist) || 'Spotify';
      }
    } else if (btn.type === 'spotify' && btn.config && (btn.config.action === 'play_pause' || btn.config.action === 'open')) {
      if (state.mediaInfo && state.mediaInfo.title) {
        subText = state.mediaInfo.title + (state.mediaInfo.artist ? ' · ' + state.mediaInfo.artist : '');
        label = btn.label;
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
      subText: subText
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
    var page = getCurrentPage();
    if (!page) {
      elGrid.innerHTML = '';
      return;
    }

    var cols = page.cols || 4;
    var rows = page.rows || 3;
    var slotMap = {};
    for (var i = 0; i < page.buttons.length; i++) {
      var b = page.buttons[i];
      slotMap[b.slot] = b;
    }

    var html = '';
    for (var r = 0; r < rows; r++) {
      html += '<div class="deck-row">';
      for (var c = 0; c < cols; c++) {
        var slot = r * cols + c;
        var btn = slotMap[slot];
        html += '<div class="deck-slot">';
        if (btn) {
          var v = getButtonVisual(btn);
          var borderCol = hexToRgba(v.color, 0.36);
          var pillBg = hexToRgba(v.color, 0.14);
          var iconHtml = btn.image
            ? '<div class="tile-icon-pill" style="background-color:' + pillBg + ';"><img class="tile-img" src="' + escapeHtml(btn.image) + '" alt=""></div>'
            : '<div class="tile-icon-pill" style="background-color:' + pillBg + ';color:' + escapeHtml(v.color) + ';"><div class="tile-icon">' + (window.DeckIcons ? window.DeckIcons.getSvg(v.icon, 26) : '') + '</div></div>';
          var hasHold = Boolean(btn.holdAction && btn.holdAction.type);
          html +=
            '<button class="deck-tile" type="button" data-btn-id="' + escapeHtml(btn.id) + '" style="border-color:' + borderCol + ';">' +
            '<span class="tile-accent" style="background-color:' + escapeHtml(v.color) + ';"></span>' +
            (v.badge ? '<span class="tile-badge ' + v.badgeClass + '">' + escapeHtml(v.badge) + '</span>' : '') +
            (hasHold ? '<span class="tile-hold-dot" title="Hold for secondary action"></span>' : '') +
            (v.valueText
              ? '<div class="tile-value" data-dyn-val="' + escapeHtml(btn.id) + '">' + escapeHtml(v.valueText) + '</div>' +
                (v.subText ? '<div class="tile-sub" data-dyn-sub="' + escapeHtml(btn.id) + '">' + escapeHtml(v.subText) + '</div>' : '')
              : iconHtml + (v.subText ? '<div class="tile-sub" data-dyn-sub="' + escapeHtml(btn.id) + '">' + escapeHtml(v.subText) + '</div>' : '')) +
            '<div class="tile-label">' + escapeHtml(v.label) + '</div>' +
            '</button>';
        } else {
          html += '<div class="deck-tile is-empty"></div>';
        }
        html += '</div>';
      }
      html += '</div>';
    }

    elGrid.innerHTML = html;
    bindTileEvents();
  }

  function bindTileEvents() {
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

  function findBtnById(id) {
    if (!state.deck || !state.deck.pages) return null;
    for (var i = 0; i < state.deck.pages.length; i++) {
      var btns = state.deck.pages[i].buttons;
      for (var j = 0; j < btns.length; j++) {
        if (btns[j].id === id) return btns[j];
      }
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
      switchPage(btn.config && btn.config.pageId);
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
    if (res.clientSound) {
      playTone(res.clientSound);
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

  function refreshDynamicWidgets() {
    elPcStats.textContent = 'CPU ' + state.stats.cpuPercent + '% · RAM ' + state.stats.memPercent + '%';
    elQuickVol.value = state.volume;
    elQuickVolVal.textContent = state.volume + '%';
    elQuickMute.className = state.muted ? 'icon-btn is-active' : 'icon-btn';
    elQuickMute.textContent = state.muted ? 'Muted' : 'Mute';

    var page = getCurrentPage();
    if (!page) return;
    var clk = getClockStrings();

    for (var i = 0; i < page.buttons.length; i++) {
      var btn = page.buttons[i];
      var valEl = document.querySelector('[data-dyn-val="' + btn.id + '"]');
      var subEl = document.querySelector('[data-dyn-sub="' + btn.id + '"]');
      if (btn.type === 'widget' && valEl) {
        if (btn.config && btn.config.widget === 'sys_monitor') {
          valEl.textContent = state.stats.cpuPercent + '% CPU';
          if (subEl) subEl.textContent = state.stats.memPercent + '% RAM';
        } else if (btn.config && btn.config.widget === 'clock') {
          valEl.textContent = clk.timeStr;
          if (subEl) subEl.textContent = clk.dateStr;
        } else if (btn.config && btn.config.widget === 'now_playing') {
          valEl.textContent = (state.mediaInfo && state.mediaInfo.title) || 'Nothing Playing';
          if (subEl) subEl.textContent = (state.mediaInfo && state.mediaInfo.artist) || 'Spotify';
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
      }
    }
    if (state.dimmed) {
      elDimClock.textContent = clk.timeStr;
    }
  }

  function applyStatePayload(msg) {
    if (msg.stats) state.stats = msg.stats;
    if (msg.mediaInfo) state.mediaInfo = msg.mediaInfo;
    if (typeof msg.volume === 'number') state.volume = msg.volume;
    if (typeof msg.muted === 'boolean') state.muted = msg.muted;
    if (msg.obs) state.obs = msg.obs;
    if (msg.toggleStates) {
      state.toggleStates = msg.toggleStates;
      renderGrid();
    }
    if (msg.obs) {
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
          elPinOverlay.style.display = 'flex';
        } else {
          elPinOverlay.style.display = 'none';
        }
        if (msg.deck) {
          state.deck = msg.deck;
          applySettings();
          renderTabs();
          renderGrid();
        }
        applyStatePayload(msg);
        sendBatteryTelemetry();
      } else if (msg.type === 'auth_error') {
        elPinErr.textContent = msg.error || 'Wrong PIN';
      } else if (msg.type === 'deck_updated') {
        state.deck = msg.deck;
        applySettings();
        renderTabs();
        renderGrid();
        showToast('Deck updated');
      } else if (msg.type === 'switch_page') {
        if (msg.pageId && msg.pageId !== state.currentPageId) {
          switchPage(msg.pageId);
          showToast('Auto-switched: ' + (msg.windowTitle || msg.pageId));
        }
      } else if (msg.type === 'stats') {
        state.stats = msg.stats;
        if (msg.mediaInfo) {
          var prevTitle = state.mediaInfo && state.mediaInfo.title;
          state.mediaInfo = msg.mediaInfo;
          if (Boolean(prevTitle) !== Boolean(msg.mediaInfo.title)) {
            renderGrid();
          }
        }
        refreshDynamicWidgets();
      } else if (msg.type === 'state') {
        applyStatePayload(msg);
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

  // Quick volume & controls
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
  var wakeLockSentinel = null;
  function requestWakeLock() {
    if (window.AndroidBridge && window.AndroidBridge.setKeepAwake) {
      try { window.AndroidBridge.setKeepAwake(true); } catch (e) {}
    }
    if (navigator.wakeLock && navigator.wakeLock.request) {
      try {
        navigator.wakeLock.request('screen').then(function (sentinel) {
          wakeLockSentinel = sentinel;
        }, function () {});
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

  // OLED Dimmer
  function enterDim() {
    state.dimmed = true;
    elDimClock.textContent = getClockStrings().timeStr;
    elDimOverlay.style.display = 'flex';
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

  // 1-second lightweight tick (throttled to 15s when dimmed to save tablet battery)
  var dimTick = 0;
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
      if (dimTick >= 15 || hasActiveTimer) {
        dimTick = 0;
        refreshDynamicWidgets();
      }
    } else {
      refreshDynamicWidgets();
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

  // Horizontal swipe on grid to switch pages (strict ES5)
  var swipeStartX = 0;
  var swipeStartY = 0;
  elGrid.addEventListener('touchstart', function (ev) {
    if (ev.touches && ev.touches[0]) {
      swipeStartX = ev.touches[0].clientX;
      swipeStartY = ev.touches[0].clientY;
    }
  }, false);
  elGrid.addEventListener('touchend', function (ev) {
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
        var nextIdx = dx < 0 ? (idx + 1) % pages.length : (idx - 1 + pages.length) % pages.length;
        switchPage(pages[nextIdx].id);
      }
    }
  }, false);

  // Multi-PC Switcher button (visible inside Android app)
  if (elBtnSwitchPc && window.AndroidBridge && window.AndroidBridge.openSetupScreen) {
    elBtnSwitchPc.style.display = 'inline-block';
    elBtnSwitchPc.onclick = function () {
      window.AndroidBridge.openSetupScreen();
    };
  }

  // Boot
  requestWakeLock();
  connectWS();
})();
