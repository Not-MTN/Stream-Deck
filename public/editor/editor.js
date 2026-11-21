(() => {
  'use strict';

  const SWATCHES = [
    '#3b82f6', '#10b981', '#8b5cf6', '#ef4444',
    '#f59e0b', '#06b6d4', '#ec4899', '#6366f1',
    '#14b8a6', '#f97316', '#64748b', '#eab308',
  ];

  const appState = {
    deck: null,
    currentPageId: null,
    folderStack: [], // stack of folder button ids currently opened in editor
    selectedSlot: null,
    ws: null,
    saveTimer: null,
    logs: [],
    clients: [],
    stats: { cpuPercent: 0, memPercent: 0 },
    obs: { connected: false, enabled: false, scenes: [] },
    dragSourceSlot: null,
    recordingHotkey: false,
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $('ed-toast');
    el.textContent = msg;
    el.style.display = 'block';
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      el.style.display = 'none';
    }, 2200);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function api(method, path, body) {
    const opts = {
      method,
      headers: { 'Content-Type': 'application/json' },
    };
    if (body !== undefined) opts.body = JSON.stringify(body);
    const res = await fetch(path, opts);
    return res.json();
  }

  function getCurrentPage() {
    if (!appState.deck || !appState.deck.pages.length) return null;
    let p = appState.deck.pages.find((x) => x.id === appState.currentPageId);
    if (!p) {
      p = appState.deck.pages[0];
      appState.currentPageId = p.id;
    }
    return p;
  }

  function getActiveSurface() {
    const page = getCurrentPage();
    if (!page) return null;
    let surface = page;
    for (const fid of appState.folderStack) {
      const fbtn = (surface.buttons || []).find((b) => b.id === fid && b.type === 'folder');
      if (!fbtn) {
        appState.folderStack = [];
        return page;
      }
      fbtn.config = fbtn.config || {};
      fbtn.config.cols = fbtn.config.cols || 4;
      fbtn.config.rows = fbtn.config.rows || 3;
      fbtn.config.buttons = Array.isArray(fbtn.config.buttons) ? fbtn.config.buttons : [];
      surface = {
        id: fbtn.id,
        name: fbtn.label,
        cols: fbtn.config.cols,
        rows: fbtn.config.rows,
        buttons: fbtn.config.buttons,
        isFolder: true,
        folderBtn: fbtn,
      };
    }
    return surface;
  }

  function getSelectedButton() {
    const surface = getActiveSurface();
    if (!surface || appState.selectedSlot === null) return null;
    return surface.buttons.find((b) => b.slot === appState.selectedSlot) || null;
  }

  function scheduleSave() {
    $('save-status').textContent = 'Saving...';
    $('save-status').style.color = '#fbbf24';
    clearTimeout(appState.saveTimer);
    appState.saveTimer = setTimeout(async () => {
      try {
        const res = await api('PUT', '/api/deck', appState.deck);
        if (res.ok) {
          $('save-status').textContent = 'Synced to Tablet';
          $('save-status').style.color = '#10b981';
        } else {
          $('save-status').textContent = res.error || 'Save error';
          $('save-status').style.color = '#ef4444';
        }
      } catch (err) {
        $('save-status').textContent = 'Offline';
        $('save-status').style.color = '#ef4444';
      }
    }, 250);
  }

  function renderPagesList() {
    const list = $('pages-list');
    if (!appState.deck) return;
    list.innerHTML = appState.deck.pages
      .map(
        (p) => `
      <div class="page-item ${p.id === appState.currentPageId ? 'is-active' : ''}" data-page-id="${escapeHtml(p.id)}">
        <span>${escapeHtml(p.name)}</span>
        <span class="page-item-meta">${p.cols}×${p.rows}</span>
      </div>`
      )
      .join('');

    list.querySelectorAll('.page-item').forEach((el) => {
      el.onclick = () => {
        appState.currentPageId = el.getAttribute('data-page-id');
        appState.folderStack = [];
        appState.selectedSlot = null;
        renderAll();
      };
    });
  }

  function renderGrid() {
    const page = getActiveSurface();
    const grid = $('editor-grid');
    if (!page) {
      grid.innerHTML = '';
      return;
    }

    $('page-name-input').value = page.name;
    $('page-autoswitch-input').value = page.isFolder ? '' : (page.autoSwitchMatch || '');
    $('page-autoswitch-input').disabled = Boolean(page.isFolder);
    $('grid-cols').value = page.cols;
    $('grid-rows').value = page.rows;
    const presetKey = `${page.cols}x${page.rows}`;
    const presetEl = $('grid-preset');
    presetEl.value = Array.from(presetEl.options).some((o) => o.value === presetKey) ? presetKey : '';

    grid.style.gridTemplateColumns = `repeat(${page.cols}, minmax(0, 1fr))`;

    const slotMap = {};
    for (const b of page.buttons) slotMap[b.slot] = b;

    const occupied = {};
    let html = page.isFolder
      ? `<div style="grid-column:1 / -1;display:flex;align-items:center;gap:10px;padding:4px 8px;background:#0f172a;border-radius:8px;margin-bottom:4px;">
           <button id="btn-ed-folder-back" class="btn-mini btn-primary" type="button">&larr; Back</button>
           <span style="font-size:12px;color:#cbd5e1;">Editing Folder: <strong>${escapeHtml(page.name)}</strong></span>
         </div>`
      : '';
    for (let r = 0; r < page.rows; r++) {
      for (let c = 0; c < page.cols; c++) {
        if (occupied[`${r}_${c}`]) continue;
        const slot = r * page.cols + c;
        const btn = slotMap[slot];
        let cs = btn ? Math.max(1, Math.min(2, parseInt(btn.colSpan, 10) || 1)) : 1;
        let rs = btn ? Math.max(1, Math.min(2, parseInt(btn.rowSpan, 10) || 1)) : 1;
        if (c + cs > page.cols) cs = page.cols - c;
        if (r + rs > page.rows) rs = page.rows - r;
        for (let dr = 0; dr < rs; dr++) {
          for (let dc = 0; dc < cs; dc++) occupied[`${r + dr}_${c + dc}`] = true;
        }
        const spanStyle = (cs > 1 ? `grid-column:span ${cs};` : '') + (rs > 1 ? `grid-row:span ${rs};` : '');
        const isSelected = appState.selectedSlot === slot;
        if (btn) {
          const iconHtml = btn.image
            ? `<img src="${escapeHtml(btn.image)}" style="width:28px;height:28px;object-fit:contain;border-radius:5px;" alt="">`
            : `<div style="color:${escapeHtml(btn.color)};">${window.DeckIcons.getSvg(btn.icon, 24)}</div>`;
          const sizeTag = cs > 1 || rs > 1 ? ` · ${cs}×${rs}` : '';
          html += `
            <div class="ed-slot ${isSelected ? 'is-selected' : ''}" draggable="true" data-slot="${slot}" style="${spanStyle}border-color:${escapeHtml(btn.color)}66;">
              <span class="ed-accent" style="background:${escapeHtml(btn.color)};"></span>
              <span class="ed-type-tag">${escapeHtml(btn.type)}${sizeTag}</span>
              ${iconHtml}
              <div class="ed-label">${escapeHtml(btn.label)}</div>
            </div>`;
        } else {
          html += `<div class="ed-slot is-empty ${isSelected ? 'is-selected' : ''}" data-slot="${slot}" style="${spanStyle}">+</div>`;
        }
      }
    }

    grid.innerHTML = html;
    if ($('btn-ed-folder-back')) {
      $('btn-ed-folder-back').onclick = () => {
        appState.folderStack.pop();
        appState.selectedSlot = null;
        renderGrid();
        renderInspector();
      };
    }

    grid.querySelectorAll('.ed-slot').forEach((el) => {
      const slot = parseInt(el.getAttribute('data-slot'), 10);

      el.onclick = () => {
        const existing = page.buttons.find((b) => b.slot === slot);
        if (!existing) {
          const newBtn = {
            id: `btn-${Date.now().toString(36)}-${slot}`,
            slot,
            colSpan: 1,
            rowSpan: 1,
            label: 'New Action',
            icon: 'zap',
            color: '#3b82f6',
            type: 'hotkey',
            config: { keys: 'Ctrl+C' },
          };
          page.buttons.push(newBtn);
          scheduleSave();
        }
        appState.selectedSlot = slot;
        renderGrid();
        renderInspector();
      };

      el.ondragstart = (e) => {
        appState.dragSourceSlot = slot;
        e.dataTransfer.effectAllowed = 'move';
      };

      el.ondragover = (e) => {
        e.preventDefault();
        el.classList.add('is-dragover');
      };

      el.ondragleave = () => {
        el.classList.remove('is-dragover');
      };

      el.ondrop = async (e) => {
        e.preventDefault();
        el.classList.remove('is-dragover');
        const fromSlot = appState.dragSourceSlot;
        appState.dragSourceSlot = null;

        // 1. Internal slot-to-slot reorder
        if (fromSlot !== null) {
          if (fromSlot === slot) return;
          const srcBtn = page.buttons.find((b) => b.slot === fromSlot);
          const dstBtn = page.buttons.find((b) => b.slot === slot);
          if (!srcBtn) return;
          srcBtn.slot = slot;
          if (dstBtn) dstBtn.slot = fromSlot;
          appState.selectedSlot = slot;
          scheduleSave();
          renderGrid();
          renderInspector();
          return;
        }

        // 2. External File Drop (audio, image, or app shortcut)
        const files = e.dataTransfer && e.dataTransfer.files;
        if (files && files.length > 0) {
          const f = files[0];
          const fname = f.name || '';
          const lower = fname.toLowerCase();
          const cleanName = fname.replace(/\.[^.]+$/, '').slice(0, 20) || 'Shortcut';

          if (/\.(mp3|wav|ogg|m4a)$/.test(lower)) {
            const reader = new FileReader();
            reader.onload = async () => {
              const res = await api('POST', '/api/sounds', { dataUrl: reader.result, name: fname });
              if (res && res.ok && res.url) {
                const newBtn = {
                  id: `btn-${Date.now().toString(36)}-${slot}`,
                  slot,
                  label: cleanName,
                  icon: 'music',
                  color: '#8b5cf6',
                  type: 'sound',
                  config: { target: 'both', tone: 'chime', url: res.url },
                };
                page.buttons = page.buttons.filter((b) => b.slot !== slot);
                page.buttons.push(newBtn);
                appState.selectedSlot = slot;
                scheduleSave();
                renderGrid();
                renderInspector();
                showToast(`Added Soundboard: ${cleanName}`);
              } else {
                showToast((res && res.error) || 'Audio upload failed');
              }
            };
            reader.readAsDataURL(f);
            return;
          }

          if (/\.(png|jpg|jpeg|webp|gif|svg)$/.test(lower)) {
            const reader = new FileReader();
            reader.onload = () => {
              const img = new Image();
              img.onload = async () => {
                const canvas = document.createElement('canvas');
                canvas.width = 96;
                canvas.height = 96;
                const ctx = canvas.getContext('2d');
                const scale = Math.min(96 / img.width, 96 / img.height);
                const w = img.width * scale;
                const h = img.height * scale;
                ctx.drawImage(img, (96 - w) / 2, (96 - h) / 2, w, h);
                const res = await api('POST', '/api/icons', { dataUrl: canvas.toDataURL('image/png'), name: fname });
                if (res && res.ok && res.url) {
                  let targetBtn = page.buttons.find((b) => b.slot === slot);
                  if (!targetBtn) {
                    targetBtn = {
                      id: `btn-${Date.now().toString(36)}-${slot}`,
                      slot,
                      label: cleanName,
                      icon: 'zap',
                      color: '#3b82f6',
                      type: 'hotkey',
                      config: { keys: 'Ctrl+C' },
                    };
                    page.buttons.push(targetBtn);
                  }
                  targetBtn.image = res.url;
                  appState.selectedSlot = slot;
                  scheduleSave();
                  renderGrid();
                  renderInspector();
                  showToast('Custom icon applied!');
                }
              };
              img.src = reader.result;
            };
            reader.readAsDataURL(f);
            return;
          }

          if (/\.(exe|lnk|bat|cmd|url)$/.test(lower)) {
            const newBtn = {
              id: `btn-${Date.now().toString(36)}-${slot}`,
              slot,
              label: cleanName,
              icon: 'terminal',
              color: '#3b82f6',
              type: 'launch',
              config: { target: cleanName.toLowerCase(), args: '' },
            };
            page.buttons = page.buttons.filter((b) => b.slot !== slot);
            page.buttons.push(newBtn);
            appState.selectedSlot = slot;
            scheduleSave();
            renderGrid();
            renderInspector();
            showToast(`Added shortcut "${cleanName}" — verify app command or path`);
            return;
          }
        }

        // 3. External URL / Link Drop from browser address bar or bookmarks
        const rawUrl = (e.dataTransfer && (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain'))) || '';
        const trimmedUrl = rawUrl.trim().split('\n')[0].trim();
        if (/^https?:\/\/\S+/i.test(trimmedUrl)) {
          let hostLabel = 'Website';
          try {
            hostLabel = new URL(trimmedUrl).hostname.replace(/^www\./, '').split('.')[0];
            hostLabel = hostLabel.charAt(0).toUpperCase() + hostLabel.slice(1);
          } catch {}
          const newBtn = {
            id: `btn-${Date.now().toString(36)}-${slot}`,
            slot,
            label: hostLabel.slice(0, 18),
            icon: 'globe',
            color: '#0ea5e9',
            type: 'open_url',
            config: { url: trimmedUrl },
          };
          page.buttons = page.buttons.filter((b) => b.slot !== slot);
          page.buttons.push(newBtn);
          appState.selectedSlot = slot;
          scheduleSave();
          renderGrid();
          renderInspector();
          showToast(`Added Link: ${hostLabel}`);
        }
      };
    });
  }

  function renderSwatches(activeColor, onPick) {
    const wrap = $('color-swatches');
    wrap.innerHTML = SWATCHES.map(
      (c) => `<button type="button" class="swatch ${c.toLowerCase() === String(activeColor).toLowerCase() ? 'is-active' : ''}" style="background:${c};" data-color="${c}"></button>`
    ).join('');
    wrap.querySelectorAll('.swatch').forEach((el) => {
      el.onclick = () => onPick(el.getAttribute('data-color'));
    });
  }

  function renderIconPicker(activeIcon, filterText, onPick) {
    const wrap = $('icon-picker');
    const q = String(filterText || '').trim().toLowerCase();
    const names = window.DeckIcons.getNames().filter((n) => !q || n.toLowerCase().includes(q));
    wrap.innerHTML = names
      .map(
        (name) => `<button type="button" class="icon-opt ${name === activeIcon ? 'is-active' : ''}" data-icon="${name}" title="${name}">${window.DeckIcons.getSvg(name, 18)}</button>`
      )
      .join('');
    wrap.querySelectorAll('.icon-opt').forEach((el) => {
      el.onclick = () => onPick(el.getAttribute('data-icon'));
    });
  }

  function buildKeyComboFromEvent(e) {
    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    if (e.metaKey) parts.push('Win');

    const ignore = ['Control', 'Alt', 'Shift', 'Meta'];
    if (!ignore.includes(e.key)) {
      let k = e.key;
      if (k === ' ') k = 'Space';
      else if (k === 'ArrowUp') k = 'Up';
      else if (k === 'ArrowDown') k = 'Down';
      else if (k === 'ArrowLeft') k = 'Left';
      else if (k === 'ArrowRight') k = 'Right';
      else if (k === 'Escape') k = 'Esc';
      else if (k.length === 1) k = k.toUpperCase();
      parts.push(k);
    }
    return parts.join('+');
  }

  function renderActionConfig(btn) {
    const area = $('action-config-area');
    const cfg = btn.config || (btn.config = {});

    const bindInput = (id, key, transform) => {
      const el = $(id);
      if (!el) return;
      el.oninput = el.onchange = () => {
        cfg[key] = transform ? transform(el.value) : el.value;
        scheduleSave();
      };
    };

    if (btn.type === 'hotkey') {
      area.innerHTML = `
        <label class="field-label">Key Combination (e.g. Ctrl+Shift+Esc, Win+D, Alt+Tab)</label>
        <div class="hotkey-recorder">
          <input id="cfg-keys" class="input" type="text" value="${escapeHtml(cfg.keys || '')}" placeholder="Ctrl+C">
          <button id="btn-rec-keys" class="btn-mini" type="button">Record</button>
        </div>
        <div class="muted" style="margin-top:6px;">Supports Ctrl, Alt, Shift, Win, F1–F24, Space, Enter, Esc, Arrows, A–Z, 0–9.</div>
      `;
      bindInput('cfg-keys', 'keys');
      const recBtn = $('btn-rec-keys');
      recBtn.onclick = () => {
        appState.recordingHotkey = !appState.recordingHotkey;
        recBtn.classList.toggle('is-recording', appState.recordingHotkey);
        recBtn.textContent = appState.recordingHotkey ? 'Press Keys...' : 'Record';
      };
      $('cfg-keys').onkeydown = (e) => {
        if (!appState.recordingHotkey) return;
        e.preventDefault();
        const combo = buildKeyComboFromEvent(e);
        if (combo) {
          $('cfg-keys').value = combo;
          cfg.keys = combo;
          scheduleSave();
        }
        if (!['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) {
          appState.recordingHotkey = false;
          recBtn.classList.remove('is-recording');
          recBtn.textContent = 'Record';
        }
      };
    } else if (btn.type === 'media') {
      area.innerHTML = `
        <label class="field-label">Media Action</label>
        <select id="cfg-media" class="input">
          <option value="play_pause">Play / Pause</option>
          <option value="next">Next Track</option>
          <option value="prev">Previous Track</option>
          <option value="stop">Stop Media</option>
          <option value="vol_up">Volume Up (+5%)</option>
          <option value="vol_down">Volume Down (-5%)</option>
          <option value="mute">Toggle Mute</option>
        </select>
      `;
      $('cfg-media').value = cfg.action || 'play_pause';
      bindInput('cfg-media', 'action');
    } else if (btn.type === 'volume_set') {
      const vol = typeof cfg.volume === 'number' ? cfg.volume : 50;
      area.innerHTML = `
        <label class="field-label">Target PC Volume: <strong id="cfg-vol-lbl">${vol}%</strong></label>
        <input id="cfg-vol" type="range" min="0" max="100" value="${vol}" style="width:100%;">
      `;
      $('cfg-vol').oninput = () => {
        cfg.volume = parseInt($('cfg-vol').value, 10) || 0;
        $('cfg-vol-lbl').textContent = `${cfg.volume}%`;
        scheduleSave();
      };
    } else if (btn.type === 'app_volume') {
      const quickVolApps = [
        { label: 'Spotify', proc: 'spotify' },
        { label: 'Discord', proc: 'discord' },
        { label: 'Chrome', proc: 'chrome' },
        { label: 'OBS', proc: 'obs64' },
        { label: 'VLC', proc: 'vlc' },
      ];
      const actVal = cfg.action || 'up';
      const numVal = typeof cfg.value === 'number' ? cfg.value : 50;
      area.innerHTML = `
        <label class="field-label">1-Click App</label>
        <div class="row-gap" style="flex-wrap:wrap;margin-bottom:8px;">
          ${quickVolApps.map((a) => `<button type="button" class="btn-mini quick-av-btn" data-proc="${a.proc}">${a.label}</button>`).join('')}
        </div>
        <label class="field-label">App Process Name (without .exe)</label>
        <input id="cfg-av-proc" class="input" type="text" value="${escapeHtml(cfg.processName || 'spotify')}" placeholder="spotify, discord, chrome, obs64">
        <label class="field-label" style="margin-top:8px;">Volume Action</label>
        <select id="cfg-av-act" class="input">
          <option value="slider">Interactive Touch Slider (Live on Tile)</option>
          <option value="up">Volume +10%</option>
          <option value="down">Volume -10%</option>
          <option value="mute">Toggle App Mute</option>
          <option value="set">Set Exact App Volume %</option>
        </select>
        <div id="cfg-av-set-wrap" style="margin-top:8px;display:${actVal === 'set' || actVal === 'slider' ? 'block' : 'none'};">
          <label class="field-label">Target / Default App Volume: <strong id="cfg-av-lbl">${numVal}%</strong></label>
          <input id="cfg-av-val" type="range" min="0" max="100" value="${numVal}" style="width:100%;">
        </div>
      `;
      area.querySelectorAll('.quick-av-btn').forEach((el) => {
        el.onclick = () => {
          cfg.processName = el.getAttribute('data-proc');
          $('cfg-av-proc').value = cfg.processName;
          scheduleSave();
        };
      });
      bindInput('cfg-av-proc', 'processName');
      $('cfg-av-act').value = actVal;
      $('cfg-av-act').onchange = () => {
        cfg.action = $('cfg-av-act').value;
        $('cfg-av-set-wrap').style.display = (cfg.action === 'set' || cfg.action === 'slider') ? 'block' : 'none';
        scheduleSave();
      };
      $('cfg-av-val').oninput = () => {
        cfg.value = parseInt($('cfg-av-val').value, 10) || 0;
        $('cfg-av-lbl').textContent = `${cfg.value}%`;
        scheduleSave();
      };
    } else if (btn.type === 'mic_mute') {
      area.innerHTML = `<div class="muted">Toggles your default Windows Microphone mute state and shows a live <strong>LIVE / MUTED</strong> indicator on the tile.</div>`;
    } else if (btn.type === 'audio_output') {
      area.innerHTML = `
        <label class="field-label">Switch Mode</label>
        <select id="cfg-ao-act" class="input">
          <option value="picker">Open Device Picker Menu on Tablet</option>
          <option value="set">1-Tap Switch to Specific Output (or Cycle)</option>
        </select>
        <div id="cfg-ao-dev-wrap" style="margin-top:8px;">
          <label class="field-label">Target Device Name (blank = cycle to next output)</label>
          <div class="row-gap">
            <input id="cfg-ao-dev" class="input" type="text" value="${escapeHtml(cfg.deviceName || '')}" placeholder="Headphones, Speakers, Realtek...">
            <button id="btn-ao-scan" class="btn-mini" type="button">Scan</button>
          </div>
          <select id="cfg-ao-pick" class="input" style="display:none;margin-top:6px;"></select>
        </div>
      `;
      $('cfg-ao-act').value = cfg.action || 'set';
      $('cfg-ao-dev-wrap').style.display = ($('cfg-ao-act').value === 'picker') ? 'none' : 'block';
      $('cfg-ao-act').onchange = () => {
        cfg.action = $('cfg-ao-act').value;
        $('cfg-ao-dev-wrap').style.display = (cfg.action === 'picker') ? 'none' : 'block';
        scheduleSave();
      };
      bindInput('cfg-ao-dev', 'deviceName');
      $('btn-ao-scan').onclick = async () => {
        const pk = $('cfg-ao-pick');
        pk.style.display = 'block';
        pk.innerHTML = '<option value="">Scanning playback devices...</option>';
        const res = await api('GET', '/api/windows/audio-devices');
        const devs = (res && res.devices) || [];
        pk.innerHTML = '<option value="">-- Cycle Next Device --</option>' +
          devs.map((d) => `<option value="${escapeHtml(d.name)}">${escapeHtml(d.name)}${d.isDefault ? ' (Current)' : ''}</option>`).join('');
        pk.onchange = () => {
          cfg.deviceName = pk.value;
          $('cfg-ao-dev').value = pk.value;
          scheduleSave();
        };
      };
    } else if (btn.type === 'folder') {
      cfg.cols = cfg.cols || 4;
      cfg.rows = cfg.rows || 3;
      cfg.buttons = Array.isArray(cfg.buttons) ? cfg.buttons : [];
      area.innerHTML = `
        <div class="muted" style="margin-bottom:8px;">Nested folder with ${cfg.buttons.length} button(s).</div>
        <button id="btn-open-folder" class="btn btn-primary" type="button" style="width:100%;">Open Folder to Edit Buttons &rarr;</button>
      `;
      $('btn-open-folder').onclick = () => {
        appState.folderStack.push(btn.id);
        appState.selectedSlot = null;
        renderGrid();
        renderInspector();
      };
    } else if (btn.type === 'remote_pad') {
      area.innerHTML = `<div class="muted">Opens the touch Mouse Trackpad, Air Keyboard, and PC Clipboard Sync overlay on your phone/tablet.</div>`;
    } else if (btn.type === 'clipboard') {
      area.innerHTML = `
        <label class="field-label">Clipboard Action</label>
        <select id="cfg-clip-act" class="input">
          <option value="set">Push Preset Text to PC Clipboard</option>
          <option value="get">Read Current PC Clipboard</option>
        </select>
        <label class="field-label" style="margin-top:8px;">Preset Text (for Push)</label>
        <textarea id="cfg-clip-txt" class="input">${escapeHtml(cfg.text || '')}</textarea>
      `;
      $('cfg-clip-act').value = cfg.action || 'set';
      bindInput('cfg-clip-act', 'action');
      bindInput('cfg-clip-txt', 'text');
    } else if (btn.type === 'spotify') {
      area.innerHTML = `
        <label class="field-label">Spotify Action</label>
        <select id="cfg-spotify" class="input">
          <option value="open">Open / Focus Spotify</option>
          <option value="play_pause">Play / Pause</option>
          <option value="next">Next Track</option>
          <option value="prev">Previous Track</option>
          <option value="like">Like / Save Current Song</option>
          <option value="shuffle">Toggle Shuffle</option>
          <option value="repeat">Toggle Repeat</option>
          <option value="vol_up">Spotify Volume +</option>
          <option value="vol_down">Spotify Volume -</option>
          <option value="mute">Mute / Unmute</option>
          <option value="seek_fwd">Seek +15s</option>
          <option value="seek_back">Seek -15s</option>
          <option value="search">Search in Spotify (Ctrl+L)</option>
        </select>
      `;
      $('cfg-spotify').value = cfg.action || 'play_pause';
      bindInput('cfg-spotify', 'action');
    } else if (btn.type === 'launch') {
      const quickApps = [
        { label: 'Spotify', icon: 'spotify', color: '#1db954', target: 'spotify' },
        { label: 'Discord', icon: 'discord', color: '#5865f2', target: 'discord' },
        { label: 'Telegram', icon: 'telegram', color: '#229ed9', target: 'telegram' },
        { label: 'Steam', icon: 'steam', color: '#66c0f4', target: 'steam' },
        { label: 'Chrome', icon: 'chrome', color: '#f59e0b', target: 'chrome' },
        { label: 'VS Code', icon: 'code', color: '#3b82f6', target: 'code' },
        { label: 'OBS Studio', icon: 'video', color: '#a855f7', target: 'obs64' },
        { label: 'VLC', icon: 'film', color: '#f97316', target: 'vlc' },
      ];
      area.innerHTML = `
        <label class="field-label">1-Click Popular Apps</label>
        <div class="row-gap" style="flex-wrap:wrap;margin-bottom:8px;">
          ${quickApps
            .map(
              (qa, i) =>
                `<button type="button" class="btn-mini quick-app-btn" data-qa-idx="${i}">${escapeHtml(qa.label)}</button>`
            )
            .join('')}
        </div>
        <label class="field-label">Quick Folders</label>
        <div class="row-gap" style="flex-wrap:wrap;margin-bottom:8px;">
          <button type="button" class="btn-mini quick-dir-btn" data-dir="%USERPROFILE%\Downloads" data-label="Downloads">Downloads</button>
          <button type="button" class="btn-mini quick-dir-btn" data-dir="%USERPROFILE%\Documents" data-label="Documents">Documents</button>
          <button type="button" class="btn-mini quick-dir-btn" data-dir="%USERPROFILE%\Pictures" data-label="Pictures">Pictures</button>
          <button type="button" class="btn-mini quick-dir-btn" data-dir="%USERPROFILE%\Desktop" data-label="Desktop">Desktop</button>
        </div>
        <label class="field-label">Application Path, Command, Folder, or URI</label>
        <div class="row-gap">
          <input id="cfg-target" class="input" type="text" value="${escapeHtml(cfg.target || '')}" placeholder="discord, telegram, steam, spotify, calc.exe">
          <button id="btn-pick-app" class="btn-mini" type="button">Pick App</button>
        </div>
        <select id="cfg-app-picker" class="input" style="display:none;margin-top:6px;"></select>
        <label class="field-label" style="margin-top:8px;">Arguments (Optional)</label>
        <input id="cfg-args" class="input" type="text" value="${escapeHtml(cfg.args || '')}" placeholder="--new-window">
      `;
      area.querySelectorAll('.quick-app-btn').forEach((el) => {
        el.onclick = () => {
          const qa = quickApps[parseInt(el.getAttribute('data-qa-idx'), 10)];
          cfg.target = qa.target;
          cfg.args = '';
          btn.label = qa.label;
          btn.icon = qa.icon;
          btn.color = qa.color;
          $('cfg-target').value = qa.target;
          $('inp-label').value = qa.label;
          $('inp-color').value = qa.color;
          scheduleSave();
          renderInspector();
          renderGrid();
        };
      });
      area.querySelectorAll('.quick-dir-btn').forEach((el) => {
        el.onclick = () => {
          cfg.target = el.getAttribute('data-dir');
          cfg.args = '';
          btn.label = el.getAttribute('data-label');
          btn.icon = 'folder';
          btn.color = '#eab308';
          scheduleSave();
          renderInspector();
          renderGrid();
        };
      });
      bindInput('cfg-target', 'target');
      bindInput('cfg-args', 'args');
      $('btn-pick-app').onclick = async () => {
        const picker = $('cfg-app-picker');
        picker.style.display = 'block';
        picker.innerHTML = '<option value="">Scanning installed Windows apps...</option>';
        const res = await api('GET', '/api/windows/apps');
        const apps = (res && res.apps) || [];
        picker.innerHTML =
          '<option value="">-- Choose an app --</option>' +
          apps.map((a) => `<option value="${escapeHtml(a.target)}" data-name="${escapeHtml(a.name)}">${escapeHtml(a.name)}</option>`).join('');
        picker.onchange = () => {
          const val = picker.value;
          if (!val) return;
          const opt = picker.options[picker.selectedIndex];
          cfg.target = val;
          $('cfg-target').value = val;
          if (!btn.label || btn.label === 'New Action') {
            btn.label = opt.getAttribute('data-name') || btn.label;
            $('inp-label').value = btn.label;
          }
          scheduleSave();
          renderGrid();
        };
      };
    } else if (btn.type === 'open_url') {
      const quickLinks = [
        { label: 'YouTube', icon: 'youtube', color: '#ef4444', url: 'https://www.youtube.com' },
        { label: 'Twitch', icon: 'twitch', color: '#9146ff', url: 'https://www.twitch.tv' },
        { label: 'Netflix', icon: 'film', color: '#e50914', url: 'https://www.netflix.com' },
        { label: 'ChatGPT', icon: 'sparkles', color: '#10b981', url: 'https://chatgpt.com' },
        { label: 'Gmail', icon: 'bell', color: '#ea4335', url: 'https://mail.google.com' },
        { label: 'GitHub', icon: 'code', color: '#64748b', url: 'https://github.com' },
      ];
      area.innerHTML = `
        <label class="field-label">1-Click Popular Links</label>
        <div class="row-gap" style="flex-wrap:wrap;margin-bottom:8px;">
          ${quickLinks.map((ql, i) => `<button type="button" class="btn-mini quick-url-btn" data-qu-idx="${i}">${escapeHtml(ql.label)}</button>`).join('')}
        </div>
        <label class="field-label">Any Website Link (URL)</label>
        <input id="cfg-url" class="input" type="url" value="${escapeHtml(cfg.url || '')}" placeholder="https://example.com">
      `;
      area.querySelectorAll('.quick-url-btn').forEach((el) => {
        el.onclick = () => {
          const ql = quickLinks[parseInt(el.getAttribute('data-qu-idx'), 10)];
          cfg.url = ql.url;
          btn.label = ql.label;
          btn.icon = ql.icon;
          btn.color = ql.color;
          scheduleSave();
          renderInspector();
          renderGrid();
        };
      });
      bindInput('cfg-url', 'url');
    } else if (btn.type === 'type_text') {
      area.innerHTML = `
        <label class="field-label">Text Snippet to Type / Paste</label>
        <textarea id="cfg-text" class="input" placeholder="Hello!">${escapeHtml(cfg.text || '')}</textarea>
        <label class="field-label" style="margin-top:6px;">Input Method</label>
        <select id="cfg-tmode" class="input">
          <option value="clipboard">Clipboard Paste (Fastest & supports multi-line)</option>
          <option value="sendkeys">SendKeys Typing</option>
        </select>
      `;
      $('cfg-tmode').value = cfg.mode || 'clipboard';
      bindInput('cfg-text', 'text');
      bindInput('cfg-tmode', 'mode');
    } else if (btn.type === 'system') {
      area.innerHTML = `
        <label class="field-label">Windows System Action</label>
        <select id="cfg-sys" class="input">
          <option value="lock">Lock PC (Win+L)</option>
          <option value="lock_and_dim">Lock PC &amp; Dim Tablet OLED</option>
          <option value="snipping_tool">Snipping Tool (Win+Shift+S)</option>
          <option value="screenshot">Save Full Screenshot to Pictures</option>
          <option value="minimize_all">Show Desktop (Win+D)</option>
          <option value="task_manager">Open Task Manager</option>
          <option value="desktop_left">Virtual Desktop Left</option>
          <option value="desktop_right">Virtual Desktop Right</option>
          <option value="display_off">Turn Off PC Monitor</option>
          <option value="sleep">Sleep PC</option>
        </select>
      `;
      $('cfg-sys').value = cfg.action || 'lock';
      bindInput('cfg-sys', 'action');
    } else if (btn.type === 'notify') {
      area.innerHTML = `
        <label class="field-label">Notification Title</label>
        <input id="cfg-ntitle" class="input" type="text" value="${escapeHtml(cfg.title || 'Stream Deck')}">
        <label class="field-label" style="margin-top:8px;">Message</label>
        <input id="cfg-ntext" class="input" type="text" value="${escapeHtml(cfg.text || 'Triggered from Tab S2')}">
      `;
      bindInput('cfg-ntitle', 'title');
      bindInput('cfg-ntext', 'text');
    } else if (btn.type === 'shell') {
      area.innerHTML = `
        <label class="field-label">Shell Type</label>
        <select id="cfg-shell" class="input">
          <option value="powershell">PowerShell</option>
          <option value="cmd">Command Prompt / Default</option>
        </select>
        <label class="field-label" style="margin-top:8px;">Command</label>
        <textarea id="cfg-cmd" class="input" placeholder="Get-Process | Select -First 5">${escapeHtml(cfg.command || '')}</textarea>
      `;
      $('cfg-shell').value = cfg.shell || 'powershell';
      bindInput('cfg-shell', 'shell');
      bindInput('cfg-cmd', 'command');
    } else if (btn.type === 'http') {
      area.innerHTML = `
        <label class="field-label">HTTP Method</label>
        <select id="cfg-method" class="input">
          <option value="GET">GET</option>
          <option value="POST">POST</option>
          <option value="PUT">PUT</option>
          <option value="DELETE">DELETE</option>
        </select>
        <label class="field-label" style="margin-top:8px;">Endpoint URL</label>
        <input id="cfg-hurl" class="input" type="url" value="${escapeHtml(cfg.url || '')}" placeholder="http://homeassistant.local:8123/api/...">
        <label class="field-label" style="margin-top:8px;">JSON Body (for POST/PUT)</label>
        <textarea id="cfg-hbody" class="input" placeholder='{"state":"on"}'>${escapeHtml(cfg.body || '')}</textarea>
      `;
      $('cfg-method').value = cfg.method || 'GET';
      bindInput('cfg-method', 'method');
      bindInput('cfg-hurl', 'url');
      bindInput('cfg-hbody', 'body');
    } else if (btn.type === 'obs') {
      area.innerHTML = `
        <label class="field-label">OBS Studio Action</label>
        <select id="cfg-obs-act" class="input">
          <option value="toggle_stream">Toggle Streaming</option>
          <option value="toggle_record">Toggle Recording</option>
          <option value="toggle_record_pause">Pause / Resume Recording</option>
          <option value="toggle_replay">Toggle Replay Buffer</option>
          <option value="save_replay">Save Replay Buffer</option>
          <option value="set_scene">Switch Scene</option>
          <option value="toggle_mute">Mute / Unmute Audio Input</option>
        </select>
        <div id="obs-extra-wrap" style="margin-top:8px;"></div>
      `;
      const obsAct = $('cfg-obs-act');
      obsAct.value = cfg.action || 'toggle_stream';
      const renderObsExtra = () => {
        const w = $('obs-extra-wrap');
        if (obsAct.value === 'set_scene') {
          w.innerHTML = `<label class="field-label">Scene Name</label><input id="cfg-obs-scene" class="input" type="text" value="${escapeHtml(cfg.sceneName || '')}" placeholder="Main">`;
          bindInput('cfg-obs-scene', 'sceneName');
        } else if (obsAct.value === 'toggle_mute') {
          w.innerHTML = `<label class="field-label">OBS Audio Input Name</label><input id="cfg-obs-input" class="input" type="text" value="${escapeHtml(cfg.inputName || 'Mic/Aux')}" placeholder="Mic/Aux">`;
          bindInput('cfg-obs-input', 'inputName');
        } else {
          w.innerHTML = '';
        }
      };
      renderObsExtra();
      obsAct.onchange = () => {
        cfg.action = obsAct.value;
        renderObsExtra();
        scheduleSave();
      };
    } else if (btn.type === 'toggle') {
      cfg.onAction = cfg.onAction || { type: 'hotkey', config: { keys: 'Ctrl+Shift+M' } };
      cfg.offAction = cfg.offAction || { type: 'hotkey', config: { keys: 'Ctrl+Shift+M' } };
      area.innerHTML = `
        <label class="field-label">Active State Label</label>
        <input id="cfg-tlabel" class="input" type="text" value="${escapeHtml(cfg.activeLabel || 'Active')}">
        <label class="field-label" style="margin-top:6px;">Active Color</label>
        <input id="cfg-tcolor" type="color" value="${escapeHtml(cfg.activeColor || '#ef4444')}">
        <label class="field-label" style="margin-top:6px;">Turn-ON Hotkey</label>
        <input id="cfg-ton" class="input" type="text" value="${escapeHtml((cfg.onAction.config && cfg.onAction.config.keys) || '')}" placeholder="Ctrl+Shift+M">
        <label class="field-label" style="margin-top:6px;">Turn-OFF Hotkey</label>
        <input id="cfg-toff" class="input" type="text" value="${escapeHtml((cfg.offAction.config && cfg.offAction.config.keys) || '')}" placeholder="Ctrl+Shift+M">
      `;
      bindInput('cfg-tlabel', 'activeLabel');
      bindInput('cfg-tcolor', 'activeColor');
      $('cfg-ton').oninput = () => {
        cfg.onAction = { type: 'hotkey', config: { keys: $('cfg-ton').value } };
        scheduleSave();
      };
      $('cfg-toff').oninput = () => {
        cfg.offAction = { type: 'hotkey', config: { keys: $('cfg-toff').value } };
        scheduleSave();
      };
    } else if (btn.type === 'multi') {
      cfg.steps = Array.isArray(cfg.steps) ? cfg.steps : [];
      const renderSteps = () => {
        const stepsHtml = cfg.steps
          .map((st, idx) => {
            const val =
              st.type === 'delay'
                ? (st.config && st.config.ms) || 250
                : st.type === 'hotkey'
                ? (st.config && st.config.keys) || ''
                : st.type === 'volume_set'
                ? (st.config && st.config.volume) || 50
                : st.type === 'open_url'
                ? (st.config && st.config.url) || ''
                : (st.config && st.config.target) || '';
            return `
              <div class="multi-step" data-step-idx="${idx}">
                <div class="row-gap" style="justify-content:space-between;">
                  <select class="input step-type" style="width:130px;">
                    <option value="hotkey" ${st.type === 'hotkey' ? 'selected' : ''}>Hotkey</option>
                    <option value="delay" ${st.type === 'delay' ? 'selected' : ''}>Delay (ms)</option>
                    <option value="volume_set" ${st.type === 'volume_set' ? 'selected' : ''}>Set Volume</option>
                    <option value="open_url" ${st.type === 'open_url' ? 'selected' : ''}>Open URL</option>
                    <option value="launch" ${st.type === 'launch' ? 'selected' : ''}>Launch App</option>
                  </select>
                  <button type="button" class="btn-mini btn-danger-ghost step-del">✕</button>
                </div>
                <input class="input step-val" type="text" value="${escapeHtml(val)}" placeholder="Value (e.g. Ctrl+C, 250, 50, https://...)">
              </div>`;
          })
          .join('');
        area.innerHTML = `
          <div class="panel-header" style="margin-bottom:6px;">
            <span>Macro Steps (${cfg.steps.length})</span>
            <button type="button" id="btn-add-step" class="btn-mini">+ Step</button>
          </div>
          ${stepsHtml || '<div class="muted">No steps yet. Click + Step to build a macro.</div>'}
        `;
        $('btn-add-step').onclick = () => {
          cfg.steps.push({ type: 'hotkey', config: { keys: 'Ctrl+C' } });
          scheduleSave();
          renderSteps();
        };
        area.querySelectorAll('.multi-step').forEach((el) => {
          const idx = parseInt(el.getAttribute('data-step-idx'), 10);
          el.querySelector('.step-del').onclick = () => {
            cfg.steps.splice(idx, 1);
            scheduleSave();
            renderSteps();
          };
          const syncStep = () => {
            const t = el.querySelector('.step-type').value;
            const v = el.querySelector('.step-val').value;
            let c = {};
            if (t === 'delay') c = { ms: parseInt(v, 10) || 200 };
            else if (t === 'hotkey') c = { keys: v };
            else if (t === 'volume_set') c = { volume: parseInt(v, 10) || 50 };
            else if (t === 'open_url') c = { url: v };
            else if (t === 'launch') c = { target: v, args: '' };
            cfg.steps[idx] = { type: t, config: c };
            scheduleSave();
          };
          el.querySelector('.step-type').onchange = syncStep;
          el.querySelector('.step-val').oninput = syncStep;
        });
      };
      renderSteps();
    } else if (btn.type === 'sound') {
      area.innerHTML = `
        <label class="field-label">Play Sound Effect On</label>
        <select id="cfg-snd-target" class="input">
          <option value="tablet">Tablet Speaker (Instant WebAudio / Uploaded SFX)</option>
          <option value="pc">Windows PC Speaker (Uploaded or Local File)</option>
          <option value="both">Both PC &amp; Tablet</option>
        </select>
        <div id="snd-extra" style="margin-top:8px;"></div>
      `;
      const sel = $('cfg-snd-target');
      sel.value = cfg.target || 'tablet';
      const renderSnd = async () => {
        const uploaded = (await api('GET', '/api/sounds').catch(() => ({ sounds: [] }))).sounds || [];
        const uploadedOpts = uploaded
          .map((s) => `<option value="${escapeHtml(s.url)}">${escapeHtml(s.filename)}</option>`)
          .join('');
        $('snd-extra').innerHTML = `
          <label class="field-label">Built-In Sound Effect</label>
          <select id="cfg-snd-tone" class="input">
            <option value="chime">Chime</option>
            <option value="airhorn">Airhorn</option>
            <option value="laser">Laser Zap</option>
            <option value="powerup">Power-Up</option>
            <option value="success">Success Ding</option>
            <option value="ding">Bell Ding</option>
            <option value="buzz">Game Buzzer</option>
            <option value="alarm">Alert Siren</option>
          </select>
          <label class="field-label" style="margin-top:8px;">Or Pick / Upload Custom Sound (MP3, WAV, OGG — max 2MB)</label>
          <div class="row-gap">
            <select id="cfg-snd-url" class="input">
              <option value="">-- Use Built-In SFX Above --</option>
              ${uploadedOpts}
            </select>
            <label class="btn-mini" for="inp-sound-file">Upload<input id="inp-sound-file" type="file" accept="audio/*" hidden></label>
          </div>
          ${sel.value !== 'tablet' ? `<label class="field-label" style="margin-top:8px;">Or PC File Path (Optional)</label><input id="cfg-snd-path" class="input" type="text" value="${escapeHtml(cfg.path || '')}" placeholder="C:\\Windows\\Media\\chimes.wav">` : ''}
        `;
        $('cfg-snd-tone').value = cfg.tone || 'chime';
        bindInput('cfg-snd-tone', 'tone');
        $('cfg-snd-url').value = cfg.url || '';
        $('cfg-snd-url').onchange = () => {
          cfg.url = $('cfg-snd-url').value;
          scheduleSave();
        };
        if ($('cfg-snd-path')) bindInput('cfg-snd-path', 'path');
        $('inp-sound-file').onchange = (e) => {
          const f = e.target.files[0];
          if (!f) return;
          const reader = new FileReader();
          reader.onload = async () => {
            const res = await api('POST', '/api/sounds', { dataUrl: reader.result, name: f.name });
            if (res && res.ok && res.url) {
              cfg.url = res.url;
              cfg.path = '';
              if (!btn.label || btn.label === 'New Action') {
                btn.label = f.name.replace(/\.[^.]+$/, '').slice(0, 18);
                $('inp-label').value = btn.label;
              }
              scheduleSave();
              renderGrid();
              renderSnd();
              showToast('Sound effect uploaded!');
            } else {
              showToast((res && res.error) || 'Audio upload failed');
            }
          };
          reader.readAsDataURL(f);
          e.target.value = '';
        };
      };
      renderSnd();
      sel.onchange = () => {
        cfg.target = sel.value;
        renderSnd();
        scheduleSave();
      };
    } else if (btn.type === 'nav_page') {
      const options = appState.deck.pages
        .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`)
        .join('');
      area.innerHTML = `
        <label class="field-label">Target Page</label>
        <select id="cfg-nav" class="input">${options}</select>
      `;
      $('cfg-nav').value = cfg.pageId || appState.deck.pages[0].id;
      bindInput('cfg-nav', 'pageId');
    } else if (btn.type === 'timer') {
      area.innerHTML = `
        <label class="field-label">Timer Mode</label>
        <select id="cfg-tm-mode" class="input">
          <option value="countdown">Countdown</option>
          <option value="stopwatch">Stopwatch</option>
        </select>
        <label class="field-label" style="margin-top:8px;">Countdown Seconds</label>
        <input id="cfg-tm-sec" class="input" type="number" min="5" max="86400" value="${parseInt(cfg.seconds, 10) || 1500}">
      `;
      $('cfg-tm-mode').value = cfg.mode || 'countdown';
      bindInput('cfg-tm-mode', 'mode');
      bindInput('cfg-tm-sec', 'seconds', (v) => parseInt(v, 10) || 60);
    } else if (btn.type === 'widget') {
      area.innerHTML = `
        <label class="field-label">Live Widget</label>
        <select id="cfg-wid" class="input">
          <option value="sys_monitor">PC CPU % &amp; RAM % Monitor</option>
          <option value="pc_vitals">PC Vitals (CPU + GPU + RAM + Disk)</option>
          <option value="clock">Clock &amp; Date</option>
          <option value="now_playing">Live Now Playing (Album Art + Track)</option>
          <option value="live_fetch">Live Counter / Smart Home JSON Fetch</option>
        </select>
        <div id="cfg-wid-extra" style="margin-top:8px;"></div>
      `;
      $('cfg-wid').value = cfg.widget || 'sys_monitor';
      const drawWidExtra = () => {
        const w = $('cfg-wid-extra');
        if ($('cfg-wid').value === 'live_fetch') {
          w.innerHTML = `
            <label class="field-label">JSON Endpoint URL</label>
            <input id="cfg-wid-url" class="input" type="url" value="${escapeHtml(cfg.url || '')}" placeholder="https://api.github.com/repos/Not-MTN/Stream-Deck">
            <label class="field-label" style="margin-top:6px;">JSON Field Path (e.g. stargazers_count)</label>
            <input id="cfg-wid-path" class="input" type="text" value="${escapeHtml(cfg.path || '')}" placeholder="stargazers_count">
            <label class="field-label" style="margin-top:6px;">Subtitle / Unit</label>
            <input id="cfg-wid-unit" class="input" type="text" value="${escapeHtml(cfg.unit || 'Live')}" placeholder="Stars / °C / Viewers">
          `;
          bindInput('cfg-wid-url', 'url');
          bindInput('cfg-wid-path', 'path');
          bindInput('cfg-wid-unit', 'unit');
        } else {
          w.innerHTML = '';
        }
      };
      drawWidExtra();
      $('cfg-wid').onchange = () => {
        cfg.widget = $('cfg-wid').value;
        drawWidExtra();
        scheduleSave();
      };
    }
  }

  function renderInspector() {
    const btn = getSelectedButton();
    if (!btn) {
      $('inspector-empty').style.display = 'block';
      $('inspector-form').style.display = 'none';
      return;
    }
    $('inspector-empty').style.display = 'none';
    $('inspector-form').style.display = 'block';

    $('inp-label').value = btn.label;
    $('inp-color').value = btn.color;
    $('inp-type').value = btn.type;
    if ($('inp-size')) {
      $('inp-size').value = `${btn.colSpan || 1}x${btn.rowSpan || 1}`;
      $('inp-size').onchange = () => {
        const [cs, rs] = $('inp-size').value.split('x').map((n) => parseInt(n, 10) || 1);
        btn.colSpan = cs;
        btn.rowSpan = rs;
        scheduleSave();
        renderGrid();
      };
    }
    if ($('inp-quick-preset')) {
      $('inp-quick-preset').value = '';
      $('inp-quick-preset').onchange = () => {
        const key = $('inp-quick-preset').value;
        if (!key) return;
        const PRESETS = {
          url_custom: { label: 'Website Link', icon: 'globe', color: '#0ea5e9', type: 'open_url', config: { url: 'https://' } },
          url_youtube: { label: 'YouTube', icon: 'youtube', color: '#ef4444', type: 'open_url', config: { url: 'https://www.youtube.com' } },
          url_twitch: { label: 'Twitch', icon: 'twitch', color: '#9146ff', type: 'open_url', config: { url: 'https://www.twitch.tv' } },
          url_netflix: { label: 'Netflix', icon: 'film', color: '#e50914', type: 'open_url', config: { url: 'https://www.netflix.com' } },
          url_chatgpt: { label: 'ChatGPT', icon: 'sparkles', color: '#10b981', type: 'open_url', config: { url: 'https://chatgpt.com' } },
          url_gmail: { label: 'Gmail', icon: 'bell', color: '#ea4335', type: 'open_url', config: { url: 'https://mail.google.com' } },
          url_github: { label: 'GitHub', icon: 'code', color: '#64748b', type: 'open_url', config: { url: 'https://github.com' } },
          app_spotify: { label: 'Spotify', icon: 'spotify', color: '#1db954', type: 'spotify', config: { action: 'open' } },
          app_discord: { label: 'Discord', icon: 'discord', color: '#5865f2', type: 'launch', config: { target: 'discord', args: '' } },
          app_telegram: { label: 'Telegram', icon: 'telegram', color: '#229ed9', type: 'launch', config: { target: 'telegram', args: '' } },
          app_steam: { label: 'Steam', icon: 'steam', color: '#66c0f4', type: 'launch', config: { target: 'steam', args: '' } },
          app_chrome: { label: 'Chrome', icon: 'chrome', color: '#f59e0b', type: 'launch', config: { target: 'chrome', args: '' } },
          app_vscode: { label: 'VS Code', icon: 'code', color: '#3b82f6', type: 'launch', config: { target: 'code', args: '' } },
          app_obs: { label: 'OBS Studio', icon: 'video', color: '#a855f7', type: 'launch', config: { target: 'obs64', args: '' } },
          app_vlc: { label: 'VLC Player', icon: 'film', color: '#f97316', type: 'launch', config: { target: 'vlc', args: '' } },
          dir_downloads: { label: 'Downloads', icon: 'folder', color: '#eab308', type: 'launch', config: { target: '%USERPROFILE%\\Downloads', args: '' } },
          dir_documents: { label: 'Documents', icon: 'folder', color: '#eab308', type: 'launch', config: { target: '%USERPROFILE%\\Documents', args: '' } },
          dir_pictures: { label: 'Pictures', icon: 'folder', color: '#eab308', type: 'launch', config: { target: '%USERPROFILE%\\Pictures', args: '' } },
          sfx_airhorn: { label: 'Airhorn', icon: 'bell', color: '#f97316', type: 'sound', config: { target: 'tablet', tone: 'airhorn' } },
          sfx_laser: { label: 'Laser Zap', icon: 'zap', color: '#ec4899', type: 'sound', config: { target: 'tablet', tone: 'laser' } },
          sfx_powerup: { label: 'Power-Up', icon: 'sparkles', color: '#10b981', type: 'sound', config: { target: 'tablet', tone: 'powerup' } },
          sfx_success: { label: 'Success!', icon: 'music', color: '#3b82f6', type: 'sound', config: { target: 'tablet', tone: 'success' } },
          sfx_buzz: { label: 'Buzzer', icon: 'x', color: '#ef4444', type: 'sound', config: { target: 'tablet', tone: 'buzz' } },
          sfx_custom: { label: 'Custom SFX', icon: 'music', color: '#8b5cf6', type: 'sound', config: { target: 'both', tone: 'chime' } },
          sp_play: { label: 'Spotify Play', icon: 'play_pause', color: '#1db954', type: 'spotify', config: { action: 'play_pause' } },
          sp_next: { label: 'Spotify Next', icon: 'skip_forward', color: '#1db954', type: 'spotify', config: { action: 'next' } },
          sp_like: { label: 'Like Song', icon: 'heart', color: '#ec4899', type: 'spotify', config: { action: 'like' } },
          wid_now_playing: { label: 'Now Playing', icon: 'music', color: '#1db954', type: 'widget', config: { widget: 'now_playing' }, colSpan: 2 },
          appvol_spotify_slider: { label: 'Spotify Vol', icon: 'vol_up', color: '#1db954', type: 'app_volume', config: { processName: 'spotify', action: 'slider', value: 80 } },
          appvol_spotify_up: { label: 'Spotify +10%', icon: 'vol_up', color: '#1db954', type: 'app_volume', config: { processName: 'spotify', action: 'up' } },
          appvol_spotify_down: { label: 'Spotify -10%', icon: 'vol_down', color: '#1db954', type: 'app_volume', config: { processName: 'spotify', action: 'down' } },
          appvol_discord_mute: { label: 'Mute Discord', icon: 'mic_off', color: '#5865f2', type: 'app_volume', config: { processName: 'discord', action: 'mute' } },
          mic_mute: { label: 'Mic Mute', icon: 'mic', color: '#ef4444', type: 'mic_mute', config: {} },
          audio_out_picker: { label: 'Audio Out', icon: 'headphones', color: '#06b6d4', type: 'audio_output', config: { action: 'picker', deviceName: '' } },
          wid_pc_vitals: { label: 'PC Vitals', icon: 'cpu', color: '#10b981', type: 'widget', config: { widget: 'pc_vitals' }, colSpan: 2 },
          wid_live_fetch: { label: 'GitHub Stars', icon: 'star', color: '#eab308', type: 'widget', config: { widget: 'live_fetch', url: 'https://api.github.com/repos/Not-MTN/Stream-Deck', path: 'stargazers_count', unit: 'Stars' } },
          remote_pad: { label: 'Trackpad', icon: 'grid', color: '#8b5cf6', type: 'remote_pad', config: {} },
          folder_new: { label: 'Folder', icon: 'folder', color: '#f59e0b', type: 'folder', config: { cols: 4, rows: 3, buttons: [] } },
          smart_home_http: { label: 'Desk Lamp', icon: 'sparkles', color: '#f59e0b', type: 'http', config: { method: 'POST', url: 'http://homeassistant.local:8123/api/services/light/toggle', body: '{"entity_id":"light.desk"}' } },
        };
        const p = PRESETS[key];
        if (!p) return;
        btn.label = p.label;
        btn.icon = p.icon;
        btn.color = p.color;
        btn.type = p.type;
        if (p.colSpan) btn.colSpan = p.colSpan;
        btn.config = JSON.parse(JSON.stringify(p.config));
        scheduleSave();
        renderInspector();
        renderGrid();
      };
    }

    renderSwatches(btn.color, (color) => {
      btn.color = color;
      $('inp-color').value = color;
      scheduleSave();
      renderGrid();
      renderSwatches(color, (c2) => {
        btn.color = c2;
        scheduleSave();
        renderGrid();
      });
    });

    const refreshIcons = () => {
      renderIconPicker(btn.icon, $('icon-search').value, (icon) => {
        btn.icon = icon;
        btn.image = '';
        scheduleSave();
        renderGrid();
        renderInspector();
      });
    };
    $('icon-search').oninput = refreshIcons;
    refreshIcons();

    $('btn-clear-image').onclick = () => {
      btn.image = '';
      scheduleSave();
      renderGrid();
      showToast('Reverted to SVG icon');
    };

    $('inp-image-file').onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        if (file.type === 'image/gif' || /\.gif$/i.test(file.name || '')) {
          const res = await api('POST', '/api/icons', { dataUrl: reader.result });
          if (res && res.ok && res.url) {
            btn.image = res.url;
            scheduleSave();
            renderGrid();
            showToast('Animated GIF applied!');
          } else {
            showToast((res && res.error) || 'GIF upload failed');
          }
          return;
        }
        const img = new Image();
        img.onload = async () => {
          const canvas = document.createElement('canvas');
          canvas.width = 96;
          canvas.height = 96;
          const ctx = canvas.getContext('2d');
          ctx.clearRect(0, 0, 96, 96);
          const scale = Math.min(96 / img.width, 96 / img.height);
          const w = img.width * scale;
          const h = img.height * scale;
          ctx.drawImage(img, (96 - w) / 2, (96 - h) / 2, w, h);
          const dataUrl = canvas.toDataURL('image/png');
          const res = await api('POST', '/api/icons', { dataUrl });
          if (res && res.ok && res.url) {
            btn.image = res.url;
            scheduleSave();
            renderGrid();
            showToast('Custom image applied!');
          } else {
            showToast((res && res.error) || 'Upload failed');
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    };

    $('inp-label').oninput = () => {
      btn.label = $('inp-label').value;
      scheduleSave();
      renderGrid();
    };

    $('inp-color').oninput = () => {
      btn.color = $('inp-color').value;
      scheduleSave();
      renderGrid();
    };

    $('inp-type').onchange = () => {
      btn.type = $('inp-type').value;
      btn.config = {};
      scheduleSave();
      renderGrid();
      renderActionConfig(btn);
    };

    renderActionConfig(btn);
    renderHoldConfig(btn);
  }

  function renderHoldConfig(btn) {
    const sel = $('inp-hold-type');
    const area = $('hold-config-area');
    sel.value = (btn.holdAction && btn.holdAction.type) || '';

    const drawFields = () => {
      if (!btn.holdAction || !btn.holdAction.type) {
        area.style.display = 'none';
        area.innerHTML = '';
        return;
      }
      area.style.display = 'block';
      const h = btn.holdAction;
      const cfg = h.config || (h.config = {});
      if (h.type === 'hotkey') {
        area.innerHTML = `<label class="field-label">Hold Hotkey</label><input id="hcfg-keys" class="input" type="text" value="${escapeHtml(cfg.keys || 'Ctrl+Shift+Esc')}">`;
        $('hcfg-keys').oninput = () => { cfg.keys = $('hcfg-keys').value; scheduleSave(); };
      } else if (h.type === 'media') {
        area.innerHTML = `<label class="field-label">Hold Media Action</label><select id="hcfg-med" class="input"><option value="play_pause">Play / Pause</option><option value="next">Next Track</option><option value="prev">Previous Track</option><option value="stop">Stop</option><option value="mute">Mute Toggle</option></select>`;
        $('hcfg-med').value = cfg.action || 'next';
        $('hcfg-med').onchange = () => { cfg.action = $('hcfg-med').value; scheduleSave(); };
      } else if (h.type === 'spotify') {
        area.innerHTML = `<label class="field-label">Hold Spotify Action</label><select id="hcfg-sp" class="input"><option value="open">Open / Focus Spotify</option><option value="like">Like Current Song</option><option value="play_pause">Play / Pause</option><option value="next">Next Track</option><option value="prev">Previous Track</option><option value="shuffle">Toggle Shuffle</option><option value="repeat">Toggle Repeat</option></select>`;
        $('hcfg-sp').value = cfg.action || 'open';
        $('hcfg-sp').onchange = () => { cfg.action = $('hcfg-sp').value; scheduleSave(); };
      } else if (h.type === 'launch') {
        area.innerHTML = `<label class="field-label">Hold Launch Target</label><input id="hcfg-tgt" class="input" type="text" value="${escapeHtml(cfg.target || '')}" placeholder="spotify or calc.exe">`;
        $('hcfg-tgt').oninput = () => { cfg.target = $('hcfg-tgt').value; scheduleSave(); };
      } else if (h.type === 'open_url') {
        area.innerHTML = `<label class="field-label">Hold Open URL</label><input id="hcfg-url" class="input" type="url" value="${escapeHtml(cfg.url || '')}" placeholder="https://...">`;
        $('hcfg-url').oninput = () => { cfg.url = $('hcfg-url').value; scheduleSave(); };
      } else if (h.type === 'system') {
        area.innerHTML = `<label class="field-label">Hold System Action</label><select id="hcfg-sys" class="input"><option value="lock">Lock PC</option><option value="lock_and_dim">Lock PC &amp; Dim Tablet</option><option value="snipping_tool">Snipping Tool</option><option value="task_manager">Task Manager</option><option value="display_off">Display Off</option></select>`;
        $('hcfg-sys').value = cfg.action || 'lock_and_dim';
        $('hcfg-sys').onchange = () => { cfg.action = $('hcfg-sys').value; scheduleSave(); };
      } else if (h.type === 'notify') {
        area.innerHTML = `<label class="field-label">Hold Notification Text</label><input id="hcfg-nt" class="input" type="text" value="${escapeHtml(cfg.text || 'Hold triggered')}">`;
        $('hcfg-nt').oninput = () => { cfg.title = 'Stream Deck'; cfg.text = $('hcfg-nt').value; scheduleSave(); };
      }
    };

    sel.onchange = () => {
      if (!sel.value) {
        btn.holdAction = null;
      } else {
        btn.holdAction = { type: sel.value, config: {} };
      }
      scheduleSave();
      drawFields();
    };

    drawFields();
  }

  function renderStatus() {
    $('ed-stats').textContent = `${appState.stats.cpuPercent}% CPU · ${appState.stats.memPercent}% RAM`;
    const obsEl = $('ed-obs-status');
    if (!appState.obs.enabled) {
      obsEl.textContent = 'Disabled';
      obsEl.style.color = '#94a3b8';
    } else if (appState.obs.connected) {
      obsEl.textContent = appState.obs.streaming ? 'LIVE' : 'Connected';
      obsEl.style.color = appState.obs.streaming ? '#ef4444' : '#10b981';
    } else {
      obsEl.textContent = 'Disconnected';
      obsEl.style.color = '#f59e0b';
    }

    const decks = appState.clients.filter((c) => c.role === 'deck');
    $('ed-client-count').textContent = `${decks.length} tablet / ${appState.clients.length} total`;
    $('clients-list').innerHTML = appState.clients
      .map((c) => {
        const bat = c.battery ? ` · ${c.battery.level}%${c.battery.charging ? '⚡' : ''}` : '';
        return `<div class="client-pill"><span>${escapeHtml(c.deviceName)}${bat}</span><span class="muted">${escapeHtml(c.ip)}</span></div>`;
      })
      .join('');
  }

  function renderLogs() {
    const list = $('log-list');
    list.innerHTML = appState.logs
      .map((l) => {
        const t = new Date(l.ts).toLocaleTimeString();
        const cls = !l.ok ? 'log-err' : l.simulated ? 'log-sim' : 'log-ok';
        return `<div class="log-item"><span class="muted">${t}</span><strong class="${cls}">${l.ok ? (l.simulated ? 'SIM' : 'OK') : 'ERR'}</strong><span>${escapeHtml(l.label)}</span><span class="muted">${escapeHtml(l.message)} (${l.durationMs}ms · ${escapeHtml(l.device)})</span></div>`;
      })
      .join('');
  }

  function renderAll() {
    renderPagesList();
    renderGrid();
    renderInspector();
    renderStatus();
    renderLogs();
  }

  // Toolbar & Page actions
  $('page-name-input').oninput = () => {
    const p = getCurrentPage();
    if (!p) return;
    p.name = $('page-name-input').value || 'Untitled';
    scheduleSave();
    renderPagesList();
  };

  $('page-autoswitch-input').oninput = () => {
    const p = getCurrentPage();
    if (!p) return;
    p.autoSwitchMatch = $('page-autoswitch-input').value.trim();
    scheduleSave();
  };

  $('grid-preset').onchange = () => {
    const val = $('grid-preset').value;
    if (!val) return;
    const [c, r] = val.split('x').map((n) => parseInt(n, 10));
    const p = getCurrentPage();
    if (!p) return;
    p.cols = c;
    p.rows = r;
    scheduleSave();
    renderPagesList();
    renderGrid();
  };

  const onGridDim = () => {
    const p = getCurrentPage();
    if (!p) return;
    p.cols = Math.max(1, Math.min(8, parseInt($('grid-cols').value, 10) || 4));
    p.rows = Math.max(1, Math.min(6, parseInt($('grid-rows').value, 10) || 3));
    scheduleSave();
    renderPagesList();
    renderGrid();
  };
  $('grid-cols').onchange = onGridDim;
  $('grid-rows').onchange = onGridDim;

  $('btn-add-page').onclick = () => {
    const id = `page-${Date.now().toString(36)}`;
    appState.deck.pages.push({
      id,
      name: `Page ${appState.deck.pages.length + 1}`,
      icon: 'grid',
      cols: 4,
      rows: 3,
      buttons: [
        { id: `btn-${id}-back`, slot: 0, label: 'Home', icon: 'arrow_left', color: '#64748b', type: 'nav_page', config: { pageId: appState.deck.pages[0].id } },
      ],
    });
    appState.currentPageId = id;
    appState.selectedSlot = null;
    scheduleSave();
    renderAll();
  };

  $('btn-page-up').onclick = () => {
    const idx = appState.deck.pages.findIndex((p) => p.id === appState.currentPageId);
    if (idx > 0) {
      const tmp = appState.deck.pages[idx - 1];
      appState.deck.pages[idx - 1] = appState.deck.pages[idx];
      appState.deck.pages[idx] = tmp;
      scheduleSave();
      renderPagesList();
    }
  };

  $('btn-page-down').onclick = () => {
    const idx = appState.deck.pages.findIndex((p) => p.id === appState.currentPageId);
    if (idx >= 0 && idx < appState.deck.pages.length - 1) {
      const tmp = appState.deck.pages[idx + 1];
      appState.deck.pages[idx + 1] = appState.deck.pages[idx];
      appState.deck.pages[idx] = tmp;
      scheduleSave();
      renderPagesList();
    }
  };

  $('btn-del-page').onclick = () => {
    if (appState.deck.pages.length <= 1) {
      showToast('Cannot delete the last page');
      return;
    }
    appState.deck.pages = appState.deck.pages.filter((p) => p.id !== appState.currentPageId);
    appState.currentPageId = appState.deck.pages[0].id;
    appState.selectedSlot = null;
    scheduleSave();
    renderAll();
  };

  $('btn-add-template').onclick = async () => {
    const tplId = $('template-select').value;
    if (!tplId) return;
    const res = await api('POST', `/api/templates/${encodeURIComponent(tplId)}`);
    if (res.ok && res.deck) {
      appState.deck = res.deck;
      appState.currentPageId = res.page.id;
      appState.selectedSlot = null;
      renderAll();
      showToast(`Added "${res.page.name}" page`);
    }
  };

  // Button actions
  $('btn-test-action').onclick = async () => {
    const btn = getSelectedButton();
    if (!btn) return;
    const res = await api('POST', '/api/trigger', {
      type: btn.type,
      config: btn.config,
      fromEditor: true,
    });
    showToast(res.ok ? (res.message || 'Executed!') : (res.error || 'Failed'));
  };

  $('btn-dup-btn').onclick = () => {
    const page = getActiveSurface();
    const btn = getSelectedButton();
    if (!page || !btn) return;
    const total = page.cols * page.rows;
    const used = new Set(page.buttons.map((b) => b.slot));
    let free = -1;
    for (let i = 0; i < total; i++) {
      if (!used.has(i)) { free = i; break; }
    }
    if (free === -1) {
      showToast('No empty slot on this page');
      return;
    }
    const copy = JSON.parse(JSON.stringify(btn));
    copy.id = `btn-${Date.now().toString(36)}`;
    copy.slot = free;
    copy.label = `${copy.label} (2)`;
    page.buttons.push(copy);
    appState.selectedSlot = free;
    scheduleSave();
    renderGrid();
    renderInspector();
  };

  $('btn-del-btn').onclick = () => {
    const page = getActiveSurface();
    const btn = getSelectedButton();
    if (!page || !btn) return;
    page.buttons = page.buttons.filter((b) => b.id !== btn.id);
    appState.selectedSlot = null;
    scheduleSave();
    renderGrid();
    renderInspector();
  };

  $('btn-clear-log').onclick = () => {
    appState.logs = [];
    renderLogs();
  };

  // Export / Import / Reset
  $('btn-export').onclick = () => {
    window.location.href = '/api/deck/export';
  };

  $('import-file').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api('POST', '/api/deck/import', parsed);
      if (res.ok && res.deck) {
        appState.deck = res.deck;
        appState.currentPageId = res.deck.pages[0].id;
        appState.selectedSlot = null;
        renderAll();
        showToast('Profile imported!');
      } else {
        showToast(res.error || 'Import failed');
      }
    } catch (err) {
      showToast('Invalid JSON file');
    }
    e.target.value = '';
  };

  $('btn-reset').onclick = async () => {
    if (!confirm('Reset all pages and buttons back to defaults?')) return;
    const res = await api('POST', '/api/deck/reset', {});
    if (res.ok && res.deck) {
      appState.deck = res.deck;
      appState.currentPageId = res.deck.pages[0].id;
      appState.selectedSlot = null;
      renderAll();
      showToast('Reset to defaults');
    }
  };

  // Modals
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.onclick = () => {
      $(btn.getAttribute('data-close-modal')).style.display = 'none';
    };
  });

  $('btn-pair').onclick = async () => {
    $('modal-pair').style.display = 'flex';
    const net = await api('GET', '/api/network');
    $('qr-container').innerHTML = net.qrSvg || '';
    $('btn-qr-deck').classList.add('btn-primary');
    $('btn-qr-download').classList.remove('btn-primary');
    $('btn-qr-deck').onclick = () => {
      $('qr-container').innerHTML = net.qrSvg || '';
      $('btn-qr-deck').classList.add('btn-primary');
      $('btn-qr-download').classList.remove('btn-primary');
    };
    $('btn-qr-download').onclick = () => {
      $('qr-container').innerHTML = net.downloadQrSvg || net.qrSvg || '';
      $('btn-qr-download').classList.add('btn-primary');
      $('btn-qr-deck').classList.remove('btn-primary');
    };
    $('pair-port').textContent = net.port || 8420;
    const urls = net.lanAddresses && net.lanAddresses.length
      ? net.lanAddresses
      : [{ interface: 'Current', url: window.location.origin }];
    $('lan-urls').innerHTML = urls
      .map(
        (u) => `<div class="lan-pill"><span><strong>${escapeHtml(u.interface)}:</strong> ${escapeHtml(u.url)}</span><button class="btn-mini" type="button" data-copy="${escapeHtml(u.url)}">Copy</button></div>`
      )
      .join('');
    $('lan-urls').querySelectorAll('[data-copy]').forEach((b) => {
      b.onclick = () => {
        navigator.clipboard.writeText(b.getAttribute('data-copy'));
        showToast('Copied URL!');
      };
    });
    $('net-diag-box').style.display = 'none';
    $('btn-net-diag').onclick = async () => {
      const box = $('net-diag-box');
      box.style.display = 'block';
      box.innerHTML = 'Checking Windows Firewall and Wi-Fi adapters...';
      const d = await api('GET', '/api/network/diagnose');
      box.innerHTML = `
        <strong>Firewall:</strong> ${escapeHtml(d.firewallDetail || '')}<br>
        <strong>Adapters (${(d.lanAddresses || []).length}):</strong> ${(d.lanAddresses || []).map((a) => escapeHtml(a.url)).join(', ') || 'None'}<br>
        <strong>Tips:</strong> ${(d.tips || []).map(escapeHtml).join(' ')}
      `;
    };
  };

  $('btn-settings').onclick = () => {
    const s = appState.deck.settings || {};
    $('set-theme').value = s.theme || 'oled';
    $('set-lowpower').checked = s.lowPowerMode !== false;
    $('set-topbar').checked = s.showTopBar !== false;
    $('set-pagetabs').checked = s.showPageTabs !== false;
    $('set-volbar').checked = s.showVolumeBar !== false;
    $('set-haptic').checked = s.hapticFeedback !== false;
    $('set-sound').checked = Boolean(s.soundFeedback);
    $('set-autoswitch').checked = Boolean(s.autoSwitchEnabled);
    $('set-autodim').checked = Boolean(s.autoDimOnLock);
    $('set-screensaver').value = s.screensaverMinutes || 0;
    $('set-pin').value = '';
    delete appState.deck.settings._clearPin;
    $('btn-clear-pin').onclick = () => {
      appState.deck.settings._clearPin = true;
      $('set-pin').value = '';
      showToast('PIN will be disabled when you click Save Settings');
    };
    $('set-obs-enabled').checked = Boolean(s.obs && s.obs.enabled);
    $('set-obs-url').value = (s.obs && s.obs.url) || 'ws://127.0.0.1:4455';
    $('set-obs-pass').value = (s.obs && s.obs.password) || '';
    $('obs-conn-msg').textContent = '';
    $('modal-settings').style.display = 'flex';
  };

  $('btn-save-settings').onclick = () => {
    const s = appState.deck.settings;
    s.theme = $('set-theme').value;
    s.lowPowerMode = $('set-lowpower').checked;
    s.showTopBar = $('set-topbar').checked;
    s.showPageTabs = $('set-pagetabs').checked;
    s.showVolumeBar = $('set-volbar').checked;
    s.hapticFeedback = $('set-haptic').checked;
    s.soundFeedback = $('set-sound').checked;
    s.autoSwitchEnabled = $('set-autoswitch').checked;
    s.autoDimOnLock = $('set-autodim').checked;
    s.screensaverMinutes = parseInt($('set-screensaver').value, 10) || 0;
    const pinVal = $('set-pin').value.trim();
    if (pinVal) s.pin = pinVal;
    else if (s._clearPin) s.pin = '';
    delete s._clearPin;
    s.obs = {
      enabled: $('set-obs-enabled').checked,
      url: $('set-obs-url').value.trim() || 'ws://127.0.0.1:4455',
      password: $('set-obs-pass').value,
    };
    scheduleSave();
    $('modal-settings').style.display = 'none';
    showToast('Settings saved & pushed to tablet');
  };

  $('btn-obs-test').onclick = async () => {
    $('obs-conn-msg').textContent = 'Connecting...';
    const res = await api('POST', '/api/obs/reconnect', {
      enabled: $('set-obs-enabled').checked,
      url: $('set-obs-url').value.trim(),
      password: $('set-obs-pass').value,
    });
    if (res.ok) {
      $('obs-conn-msg').textContent = 'Connected to OBS!';
      appState.obs = res.obs;
      renderStatus();
    } else {
      $('obs-conn-msg').textContent = (res.obs && res.obs.lastError) || 'Could not connect';
    }
  };

  // Tablet Remote Manager (USB Cable & Wi-Fi ADB)
  async function refreshAdbDevices() {
    $('adb-avail-status').textContent = 'Checking ADB...';
    const data = await api('GET', '/api/adb/status');
    const sel = $('adb-device-select');
    if (!data.available) {
      $('adb-avail-status').textContent = 'ADB not installed on PC (run setup-adb-windows.ps1)';
      sel.innerHTML = '<option value="">ADB unavailable</option>';
      return;
    }
    $('adb-avail-status').textContent = `ADB ready · ${data.devices.length} device(s)`;
    if (!data.devices.length) {
      sel.innerHTML = '<option value="">No tablet detected (plug USB or connect Wi-Fi ADB)</option>';
    } else {
      sel.innerHTML = data.devices
        .map(
          (d) =>
            `<option value="${escapeHtml(d.serial)}">${escapeHtml(d.model)} [${d.transport.toUpperCase()}] (${escapeHtml(d.serial)}) — ${escapeHtml(d.status)}</option>`
        )
        .join('');
    }
  }

  $('btn-tablet-remote').onclick = () => {
    $('modal-tablet-remote').style.display = 'flex';
    refreshAdbDevices();
  };

  $('btn-adb-refresh').onclick = refreshAdbDevices;

  $('btn-adb-reverse').onclick = async () => {
    const serial = $('adb-device-select').value;
    const res = await api('POST', '/api/adb/reverse', { serial });
    $('adb-result-box').innerHTML = `<strong>${res.ok ? 'USB Tunnel Ready' : 'Error'}:</strong> ${escapeHtml(res.message || res.error || '')}`;
  };

  $('btn-adb-wifi-enable').onclick = async () => {
    const serial = $('adb-device-select').value;
    const res = await api('POST', '/api/adb/wifi-enable', { serial });
    $('adb-result-box').innerHTML = `<strong>${res.ok ? 'Wi-Fi ADB Enabled' : 'Error'}:</strong> ${escapeHtml(res.message || res.error || '')}`;
    if (res.ok) refreshAdbDevices();
  };

  $('btn-apk-fetch').onclick = async () => {
    $('adb-result-box').innerHTML = '<strong>Downloading...</strong> Fetching TabStreamDeck.apk (v1.1.0) from GitHub Releases to your PC...';
    const res = await api('POST', '/api/apk/fetch-release', {});
    $('adb-result-box').innerHTML = `<strong>${res.ok ? 'APK Ready on PC!' : 'Download Error'}:</strong> ${escapeHtml(res.message || res.error || '')} ${res.ok ? 'Click "Push & Install APK via USB" or open /download on the tablet.' : ''}`;
  };

  $('btn-adb-install').onclick = async () => {
    const serial = $('adb-device-select').value;
    $('adb-result-box').innerHTML = '<strong>Installing...</strong> Pushing APK to tablet via ADB...';
    const res = await api('POST', '/api/adb/install', { serial });
    $('adb-result-box').innerHTML = `<strong>${res.ok ? 'Installed!' : 'Install Notice'}:</strong> ${escapeHtml(res.message || res.error || '')}`;
  };

  $('btn-adb-wifi-conn').onclick = async () => {
    const target = $('adb-wifi-ip').value.trim();
    if (!target) return;
    const res = await api('POST', '/api/adb/wifi-connect', { target });
    $('adb-result-box').innerHTML = `<strong>${res.ok ? 'Connected' : 'Error'}:</strong> ${escapeHtml(res.message || res.error || '')}`;
    if (res.ok) refreshAdbDevices();
  };

  $('btn-adb-launch').onclick = async () => {
    const serial = $('adb-device-select').value;
    const pin = $('adb-pin-input').value;
    $('adb-result-box').innerHTML = '<strong>Working...</strong> Waking tablet, unlocking, and launching app...';
    const res = await api('POST', '/api/adb/launch', { serial, pin });
    $('adb-pin-input').value = '';
    const stepsHtml = res.steps && res.steps.length ? `<div class="muted" style="margin-top:4px;">Steps: ${res.steps.map(escapeHtml).join(' → ')}</div>` : '';
    $('adb-result-box').innerHTML = `<strong>${res.ok ? 'Launched!' : 'Launch Failed'}:</strong> ${escapeHtml(res.message || res.error || '')}${stepsHtml}`;
  };

  // WebSocket live connection for Editor
  function connectWS() {
    const proto = window.location.protocol === 'https:' ? 'wss://' : 'ws://';
    const ws = new WebSocket(`${proto}${window.location.host}/ws`);
    appState.ws = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'hello', role: 'editor', deviceName: 'PC Studio' }));
    };

    ws.onmessage = (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch (_) {
        return;
      }
      if (msg.type === 'init') {
        appState.stats = msg.stats || appState.stats;
        appState.obs = msg.obs || appState.obs;
        appState.logs = msg.logs || [];
        renderStatus();
        renderLogs();
      } else if (msg.type === 'stats') {
        appState.stats = msg.stats;
        renderStatus();
      } else if (msg.type === 'state') {
        if (msg.obs) appState.obs = msg.obs;
        renderStatus();
      } else if (msg.type === 'clients') {
        appState.clients = msg.clients || [];
        renderStatus();
      } else if (msg.type === 'log' && msg.entry) {
        appState.logs.unshift(msg.entry);
        if (appState.logs.length > 80) appState.logs.length = 80;
        renderLogs();
      }
    };

    ws.onclose = () => {
      setTimeout(connectWS, 3000);
    };
  }

  async function init() {
    const [deck, tplData, stateData] = await Promise.all([
      api('GET', '/api/deck?editor=1'),
      api('GET', '/api/templates'),
      api('GET', '/api/state'),
    ]);

    appState.deck = deck;
    appState.currentPageId = deck.pages[0].id;
    appState.clients = stateData.clients || [];
    appState.logs = stateData.logs || [];
    appState.stats = stateData.stats || appState.stats;
    appState.obs = stateData.obs || appState.obs;

    const sel = $('template-select');
    sel.innerHTML = (tplData.templates || [])
      .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)} (${t.cols}×${t.rows})</option>`)
      .join('');

    renderAll();
    connectWS();
    try {
      if (new URLSearchParams(window.location.search).get('pair') === '1') {
        $('btn-pair').click();
      }
    } catch {}
  }

  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if (e.key === 'Delete' && getSelectedButton()) {
      e.preventDefault();
      $('btn-del-btn').click();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && getSelectedButton()) {
      e.preventDefault();
      $('btn-dup-btn').click();
    }
  });

  init();
})();
