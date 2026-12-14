/* AudioNote — pin notes to moments and ranges of a recording. */
(function () {
  'use strict';

  /* ——— Constants & helpers ——— */
  const COLORS = [
    { id: 'sage', name: 'Sage', hex: '#6E9E7E' },
    { id: 'amber', name: 'Amber', hex: '#C9963A' },
    { id: 'coral', name: 'Coral', hex: '#D2695A' },
    { id: 'iris', name: 'Iris', hex: '#7E72B8' },
    { id: 'sky', name: 'Sky', hex: '#4F8DB8' },
    { id: 'rose', name: 'Rose', hex: '#C46A8E' },
  ];
  const colorOf = (id) => COLORS.find((c) => c.id === id) || COLORS[0];
  const POINT_ACTIVE_S = 2; // a moment note counts as "now" for this long

  const $ = (s, root) => (root || document).querySelector(s);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);

  const LS = {
    get(k, d) { try { const v = localStorage.getItem('audionote.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('audionote.' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };

  function fmt(t, precise) {
    if (!isFinite(t) || t < 0) t = 0;
    t = precise ? Math.round(t * 10) / 10 : Math.floor(t);
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    const ss = precise ? s.toFixed(1).padStart(4, '0') : String(s).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
  }
  function fmtLong(t) {
    if (!isFinite(t) || t <= 0) return '';
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.round(t % 60);
    if (h) return `${h} h ${m} min`;
    if (m) return s ? `${m} min ${s} s` : `${m} min`;
    return `${s} s`;
  }
  function fmtDur(d) { return d < 60 ? `${d.toFixed(1)} s` : fmt(d); }
  /** "1:02.5", "62.5", "1:00:02" → seconds. Empty → null. Invalid → NaN. */
  function parseTime(str) {
    str = String(str || '').trim().replace(',', '.');
    if (!str) return null;
    if (!/^[\d:.]+$/.test(str)) return NaN;
    return str.split(':').reduce((acc, p) => acc * 60 + (p === '' ? NaN : parseFloat(p)), 0);
  }
  function fmtSrt(t) {
    const ms = Math.round(t * 1000);
    const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
  }
  function highlight(text, q) {
    const safe = esc(text);
    if (!q) return safe;
    const re = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/&/g, '&amp;').replace(/</g, '&lt;') + ')', 'gi');
    return safe.replace(re, '<mark>$1</mark>');
  }
  function download(name, text, type) {
    const data = text instanceof Blob ? text : new Blob([text], { type: type || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(data);
    a.download = name.replace(/[\\/:*?"<>|]+/g, ' ').trim();
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  const mobileQuery = matchMedia('(max-width: 760px)');
  const isMobile = () => mobileQuery.matches;
  const noteCountLabel = (n) => (n === 1 ? '1 note' : `${n} notes`);
  const icon = {
    play: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 4.5v11l9-5.5z"/></svg>',
    range: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 5v10M16 5v10M7 10h6M11 8l2 2-2 2"/></svg>',
    edit: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M13.5 4.5l2 2L8 14l-3 1 1-3z"/></svg>',
    trash: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6"/></svg>',
    pin: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 11v6"/><circle cx="10" cy="7" r="3.5"/></svg>',
    copy: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9" height="9" rx="1.5"/><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7"/></svg>',
    down: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v10M6 9l4 4 4-4M4 16h12"/></svg>',
    folder: '<svg class="i-folder" viewBox="0 0 20 20" aria-hidden="true"><path d="M3 6.5V15a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-6L8.5 5H4a1 1 0 0 0-1 1.5z"/></svg>',
    chev: '<svg class="i-chev" viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5.5l4.5 4.5L8 14.5"/></svg>',
    more: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="5" cy="10" r="1.1"/><circle cx="10" cy="10" r="1.1"/><circle cx="15" cy="10" r="1.1"/></svg>',
    redo: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M15.5 10a5.5 5.5 0 1 1-1.8-4.1"/><path d="M16 3v3.5h-3.5"/></svg>',
  };

  /* ——— Elements ——— */
  const E = {};
  ['library', 'importBtn', 'emptyImportBtn', 'fileInput', 'allNotesNav', 'allNotesCount', 'themeBtn', 'shortcutsBtn',
    'storageNote', 'emptyView', 'audioView', 'allView', 'audioTitle', 'audioMeta', 'exportNotesBtn', 'deleteAudioBtn',
    'wave', 'overview', 'hoverTime', 'waveStatus', 'backBtn', 'playBtn', 'fwdBtn', 'curTime', 'durTime', 'selBox',
    'selRange', 'loopBtn', 'clearSelBtn', 'speedSel', 'zoomOutBtn', 'zoomInBtn', 'pinBtn', 'pinLabel', 'composer',
    'cStart', 'cEnd', 'cDur', 'cColors', 'cText', 'cPause', 'cCancel', 'cSave', 'tabNotes', 'tabTranscript',
    'notesCount', 'notesPanel', 'transcriptPanel', 'colorFilter', 'noteSearch', 'noteList', 'notesEmpty',
    'allMeta', 'allColorFilter', 'allSearch', 'allList', 'dropOverlay', 'toast', 'toastMsg', 'toastAction',
    'shortcutsDialog', 'audio', 'installBtn', 'backupBtn', 'restoreBtn', 'restoreInput', 'markBtn', 'markLabel',
    'mDock', 'dockTime', 'newFolderBtn', 'folderSel', 'sentenceBtn', 'allFolderSel', 'folderMenu'].forEach((id) => { E[id] = document.getElementById(id); });
  const audio = E.audio;

  /* ——— State ——— */
  const S = {
    audios: [],          // recording metadata
    folders: [],         // { id, name, collapsed }
    allFolder: '',       // All notes: '' every folder, '__none' no folder, or a folder id
    notes: [],           // every note in every recording
    current: null,       // open recording
    transcript: null,    // transcript of the open recording
    view: 'empty',       // 'empty' | 'audio' | 'all'
    tab: LS.get('tab', 'notes'),
    selection: null,
    composer: null,
    filter: new Set(), search: '',
    allFilter: new Set(), allSearch: '',
    stopAt: null, loop: false,
    focusId: null, activeKey: '', currentSeg: -1,
    tjob: null,          // running transcription
    busy: new Set(),     // recordings still being read after import
    url: null,
    screen: 'library',   // phones show one screen at a time: 'library' or 'detail'
    marking: false,      // "Mark range" started, waiting for its end
  };
  const notesOf = (id) => S.notes.filter((n) => n.audioId === id).sort((a, b) => a.start - b.start || (a.createdAt - b.createdAt));
  const withHex = (n) => Object.assign({}, n, { hex: colorOf(n.color).hex });

  /* ——— Waveform ——— */
  const wave = new Waveform({
    canvas: E.wave, overview: E.overview, hoverEl: E.hoverTime,
    format: (t) => fmt(t, true),
    onSeek: (t) => { seek(t); },
    onSelect: (sel, final) => {
      S.selection = sel; S.loop = S.loop && !!sel;
      renderSelection();
      if (final && sel && S.composer && !S.composer.id) {
        // Dragging while writing a new note re-targets it.
        S.composer.start = sel.start; S.composer.end = sel.end; fillComposerTimes();
      }
    },
    onNoteClick: (n) => { focusNote(n.id, true); seek(n.start); },
  });

  /* ——— Theme ——— */
  function setTheme(t) {
    document.documentElement.dataset.theme = t;
    LS.set('theme', t);
    wave.refreshColors();
  }
  E.themeBtn.addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));

  /* ——— Toast ——— */
  let toastTimer = 0;
  function toast(msg, action) {
    clearTimeout(toastTimer);
    E.toastMsg.textContent = msg;
    E.toastAction.hidden = !action;
    if (action) {
      E.toastAction.textContent = action.label;
      E.toastAction.onclick = () => { E.toast.hidden = true; action.run(); };
    }
    E.toast.hidden = false;
    toastTimer = setTimeout(() => { E.toast.hidden = true; }, action ? 6000 : 3000);
  }

  /* ——— Library (recordings and folders) ——— */
  const byName = (x, y) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' });
  const folderOf = (a) => (a && a.folderId ? S.folders.find((f) => f.id === a.folderId) : null) || null;

  function libItemHtml(a) {
    const notes = notesOf(a.id);
    const used = COLORS.filter((c) => notes.some((n) => n.color === c.id));
    const active = S.view === 'audio' && S.current && S.current.id === a.id;
    const meta = S.busy.has(a.id)
      ? '<span class="lib-busy">Reading audio…</span>'
      : `<span>${fmt(a.duration)}</span>${notes.length ? `<span>${noteCountLabel(notes.length)}</span>` : ''}` +
        (used.length ? `<span class="dots">${used.map((c) => `<i style="--c:${c.hex}"></i>`).join('')}</span>` : '');
    return `<li class="lib-item${active ? ' is-active' : ''}"><button class="lib-btn" type="button" draggable="true" data-id="${a.id}" title="${esc(a.name)}"><span class="lib-name">${esc(a.name)}</span><span class="lib-meta">${meta}</span></button></li>`;
  }

  let renamingFolder = false;
  function renderLibrary() {
    const lib = E.library;
    // Don't rebuild the list under someone typing a folder name; it's redrawn when they finish.
    if (renamingFolder) return;
    let html = '';
    if (!S.audios.length && !S.folders.length) html = '<li class="lib-empty">Recordings you add appear here.</li>';
    for (const f of [...S.folders].sort(byName)) {
      const items = S.audios.filter((a) => a.folderId === f.id).sort(byName);
      html += `<li class="lib-folder${f.collapsed ? ' is-collapsed' : ''}" data-folder="${f.id}">
        <div class="folder-row" data-drop="${f.id}">
          <button class="folder-toggle" type="button" aria-expanded="${!f.collapsed}" title="${f.collapsed ? 'Show' : 'Hide'} the recordings in this folder">
            ${icon.chev}${icon.folder}<span class="folder-name">${esc(f.name)}</span>
          </button>
          <span class="folder-count">${items.length || ''}</span>
          <button class="icon-btn small folder-more" type="button" data-more="${f.id}" aria-label="Options for folder ${esc(f.name)}" title="Rename or delete">${icon.more}</button>
        </div>
        <ul class="folder-items">${items.map(libItemHtml).join('') || '<li class="lib-empty small">Empty. Drag a recording here, or use the folder button under a recording’s title.</li>'}</ul>
      </li>`;
    }
    const loose = S.audios.filter((a) => !folderOf(a)).sort(byName);
    // Shown when it has recordings, or on computers as a place to drag recordings out of folders.
    if (S.folders.length && (loose.length || !matchMedia('(hover: none)').matches)) html += `<li class="lib-loose-head" data-drop="">Not in a folder</li>`;
    html += loose.map(libItemHtml).join('');
    lib.innerHTML = html;
    E.allNotesCount.textContent = S.notes.length || '';
    E.allNotesNav.classList.toggle('is-active', S.view === 'all');
    renderFolderPick();
  }

  E.library.addEventListener('click', async (e) => {
    const b = e.target.closest('.lib-btn');
    if (b) { openAudio(b.dataset.id); return; }
    const more = e.target.closest('[data-more]');
    if (more) { openFolderMenu(more); return; }
    const tog = e.target.closest('.folder-toggle');
    if (tog && !e.target.closest('input')) {
      const f = S.folders.find((x) => x.id === tog.closest('[data-folder]').dataset.folder);
      if (!f) return;
      f.collapsed = !f.collapsed;
      await DB.put('folders', f);
      renderLibrary();
    }
  });

  /* Folders */
  async function createFolder(name) {
    const f = { id: uid(), name: name || 'New folder', createdAt: Date.now(), collapsed: false };
    S.folders.push(f);
    await DB.put('folders', f);
    return f;
  }

  function startRename(f) {
    const li = E.library.querySelector(`[data-folder="${f.id}"]`); if (!li) return;
    const tog = li.querySelector('.folder-toggle');
    const input = document.createElement('input');
    input.className = 'folder-input'; input.value = f.name; input.setAttribute('aria-label', 'Folder name');
    tog.hidden = true;
    tog.after(input);
    renamingFolder = true;
    input.focus(); input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return; done = true;
      renamingFolder = false;
      const name = input.value.replace(/\s+/g, ' ').trim();
      if (save && name && name !== f.name) { f.name = name; await DB.put('folders', f); }
      renderLibrary();
      if (S.view === 'all') renderAll();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('blur', () => finish(true));
  }

  E.newFolderBtn.addEventListener('click', async () => {
    const f = await createFolder('New folder');
    renderLibrary();
    startRename(f);
  });

  let menuFolder = null;
  function openFolderMenu(btn) {
    menuFolder = S.folders.find((f) => f.id === btn.dataset.more);
    const r = btn.getBoundingClientRect();
    const m = E.folderMenu;
    m.hidden = false;
    m.style.top = Math.min(r.bottom + 4, window.innerHeight - m.offsetHeight - 8) + 'px';
    m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, window.innerWidth - m.offsetWidth - 8)) + 'px';
    m.querySelector('button').focus();
  }
  function closeFolderMenu() { E.folderMenu.hidden = true; menuFolder = null; }
  document.addEventListener('pointerdown', (e) => { if (!E.folderMenu.hidden && !e.target.closest('#folderMenu, [data-more]')) closeFolderMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !E.folderMenu.hidden) { e.stopPropagation(); closeFolderMenu(); } }, true);
  E.folderMenu.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b || !menuFolder) return;
    const f = menuFolder; closeFolderMenu();
    if (b.dataset.act === 'rename') startRename(f);
    if (b.dataset.act === 'delete') deleteFolder(f);
  });

  async function deleteFolder(f) {
    const inside = S.audios.filter((a) => a.folderId === f.id);
    const msg = inside.length
      ? `Delete the folder “${f.name}”? Its ${inside.length === 1 ? 'recording stays' : `${inside.length} recordings stay`} in AudioNote, outside any folder.`
      : `Delete the empty folder “${f.name}”?`;
    if (!confirm(msg)) return;
    for (const a of inside) { a.folderId = null; await DB.put('audios', a); }
    await DB.del('folders', f.id);
    S.folders = S.folders.filter((x) => x.id !== f.id);
    if (S.allFolder === f.id) S.allFolder = '';
    renderLibrary();
    if (S.view === 'all') renderAll();
    toast(`Deleted the folder “${f.name}”`);
  }

  async function moveToFolder(audioId, folderId) {
    const a = S.audios.find((x) => x.id === audioId); if (!a) return;
    folderId = folderId || null;
    if ((a.folderId || null) === folderId) return;
    a.folderId = folderId;
    await DB.put('audios', a);
    const f = folderOf(a);
    if (f && f.collapsed) { f.collapsed = false; await DB.put('folders', f); }
    renderLibrary();
    if (S.view === 'all') renderAll();
    toast(f ? `Moved “${a.name}” to “${f.name}”` : `Moved “${a.name}” out of its folder`);
  }

  // The folder picker under a recording's title.
  function folderOptions(selected, extra) {
    return (extra || '') + [...S.folders].sort(byName)
      .map((f) => `<option value="${f.id}" ${f.id === selected ? 'selected' : ''}>${esc(f.name)}</option>`).join('');
  }
  function renderFolderPick() {
    if (!S.current) return;
    const cur = folderOf(S.current);
    E.folderSel.innerHTML = `<option value="" ${cur ? '' : 'selected'}>No folder</option>` + folderOptions(cur && cur.id) + '<option value="__new">New folder…</option>';
    E.folderSel.closest('.folder-pick').classList.toggle('is-empty', !cur);
  }
  E.folderSel.addEventListener('change', async () => {
    const a = S.current; if (!a) return;
    let id = E.folderSel.value;
    if (id === '__new') {
      const name = (prompt('Name of the new folder') || '').replace(/\s+/g, ' ').trim();
      if (!name) { renderFolderPick(); return; }
      id = (await createFolder(name)).id;
    }
    await moveToFolder(a.id, id);
    renderFolderPick();
  });

  // Drag a recording onto a folder (computer).
  const DRAG_TYPE = 'application/x-audionote-recording';
  E.library.addEventListener('dragstart', (e) => {
    const b = e.target.closest('.lib-btn'); if (!b) return;
    e.dataTransfer.setData(DRAG_TYPE, b.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
    document.body.classList.add('dragging-recording');
  });
  E.library.addEventListener('dragend', () => {
    document.body.classList.remove('dragging-recording');
    E.library.querySelectorAll('.drop-over').forEach((el) => el.classList.remove('drop-over'));
  });
  E.library.addEventListener('dragover', (e) => {
    const zone = e.target.closest('[data-drop]');
    if (!zone || ![...e.dataTransfer.types].includes(DRAG_TYPE)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    E.library.querySelectorAll('.drop-over').forEach((el) => { if (el !== zone) el.classList.remove('drop-over'); });
    zone.classList.add('drop-over');
  });
  E.library.addEventListener('dragleave', (e) => {
    const zone = e.target.closest('[data-drop]');
    if (zone && !zone.contains(e.relatedTarget)) zone.classList.remove('drop-over');
  });
  E.library.addEventListener('drop', (e) => {
    const zone = e.target.closest('[data-drop]');
    const id = e.dataTransfer.getData(DRAG_TYPE);
    if (!zone || !id) return;
    e.preventDefault(); e.stopPropagation();
    zone.classList.remove('drop-over');
    document.body.classList.remove('dragging-recording');
    moveToFolder(id, zone.dataset.drop);
  });

  /* ——— Import ——— */
  const pickFiles = () => E.fileInput.click();
  E.importBtn.addEventListener('click', pickFiles);
  E.emptyImportBtn.addEventListener('click', pickFiles);
  E.fileInput.addEventListener('change', () => { importFiles([...E.fileInput.files]); E.fileInput.value = ''; });

  async function importFiles(files) {
    files = files.filter((f) => /^(audio|video)\//.test(f.type) || /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|webm|mp4|weba)$/i.test(f.name));
    if (!files.length) { toast('Choose an audio file, such as MP3, WAV or M4A.'); return; }
    let first = null;
    for (const f of files) {
      const meta = {
        id: uid(), name: f.name.replace(/\.[^.]+$/, ''), fileName: f.name,
        type: f.type, size: f.size, duration: 0, createdAt: Date.now(),
      };
      await DB.put('blobs', f, meta.id);
      await DB.put('audios', meta);
      S.audios.push(meta);
      S.busy.add(meta.id);
      if (!first) first = meta.id;
    }
    renderLibrary();
    if (first) openAudio(first);
    DB.persist();
    // Read waveforms one at a time so big files don't compete for memory.
    for (const meta of S.audios.filter((a) => S.busy.has(a.id))) await analyse(meta);
  }

  async function analyse(meta) {
    try {
      const blob = await DB.get('blobs', meta.id);
      const { samples, duration } = await Transcriber.decode16k(blob);
      const rate = clamp(Math.floor(360000 / Math.max(duration, 1)), 5, 200);
      const per = 16000 / rate;
      const n = Math.ceil(samples.length / per);
      const raw = new Float32Array(n);
      let max = 0;
      for (let i = 0; i < n; i++) {
        const a = Math.floor(i * per), b = Math.min(samples.length, Math.floor((i + 1) * per));
        let m = 0;
        for (let j = a; j < b; j++) { const v = samples[j] < 0 ? -samples[j] : samples[j]; if (v > m) m = v; }
        raw[i] = m; if (m > max) max = m;
      }
      // Scale against the 99th percentile so one loud moment doesn't flatten the rest.
      const sorted = Float32Array.from(raw).sort();
      const ref = sorted[Math.floor(n * 0.99)] || max || 1;
      const data = new Uint8Array(n);
      for (let i = 0; i < n; i++) data[i] = Math.round(Math.pow(Math.min(1, raw[i] / ref), 0.85) * 255);
      await DB.put('peaks', { rate, data }, meta.id);
      meta.duration = duration;
      await DB.put('audios', meta);
      if (S.current && S.current.id === meta.id) {
        wave.setData(data, rate, duration);
        wave.setNotes(notesOf(meta.id).map(withHex));
        E.waveStatus.hidden = true;
        renderHead();
      }
    } catch (err) {
      console.warn('Could not read waveform', err);
      if (S.current && S.current.id === meta.id) {
        E.waveStatus.textContent = 'The waveform for this file could not be drawn, but it can still be played.';
        E.waveStatus.hidden = false;
      }
    } finally {
      S.busy.delete(meta.id);
      renderLibrary();
    }
  }

  // Drag & drop anywhere.
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; E.dropOverlay.hidden = false; });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) E.dropOverlay.hidden = true; });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; E.dropOverlay.hidden = true;
    importFiles([...e.dataTransfer.files]);
  });

  /* ——— Views ——— */
  function updateScreen() {
    document.body.classList.toggle('m-detail', S.screen === 'detail');
  }
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-back]')) return;
    closeComposer(false);
    S.screen = 'library'; updateScreen(); renderLibrary();
    window.scrollTo(0, 0);
  });

  function showView(v) {
    S.view = v;
    S.screen = v === 'audio' || v === 'all' ? 'detail' : 'library';
    updateScreen();
    if (isMobile()) window.scrollTo(0, 0);
    E.emptyView.hidden = v !== 'empty';
    E.audioView.hidden = v !== 'audio';
    E.allView.hidden = v !== 'all';
    if (v !== 'audio' && !audio.paused) audio.pause();
    renderLibrary();
    if (v === 'audio') requestAnimationFrame(() => wave.resize());
  }

  async function openAudio(id, then) {
    const meta = S.audios.find((a) => a.id === id);
    if (!meta) return;
    if (S.current && S.current.id === id && S.view === 'audio') {
      if (S.screen !== 'detail') { S.screen = 'detail'; updateScreen(); window.scrollTo(0, 0); renderLibrary(); }
      if (then) then();
      return;
    }
    closeComposer(false);
    audio.pause();
    if (!S.tjob) Transcriber.forget();
    S.current = meta; S.selection = null; S.loop = false; S.stopAt = null; S.focusId = null; S.marking = false;
    S.filter.clear(); S.search = ''; E.noteSearch.value = ''; S.currentSeg = -1; S.activeKey = '';
    LS.set('last', id);
    const fold = folderOf(meta);
    if (fold && fold.collapsed) { fold.collapsed = false; DB.put('folders', fold); }
    showView('audio');

    const [blob, peaks, transcript] = await Promise.all([DB.get('blobs', id), DB.get('peaks', id), DB.get('transcripts', id)]);
    if (S.current !== meta) return;
    if (S.url) URL.revokeObjectURL(S.url);
    S.url = blob ? URL.createObjectURL(blob) : null;
    audio.src = S.url || '';
    audio.playbackRate = parseFloat(E.speedSel.value);
    S.transcript = transcript || null;

    if (peaks) { wave.setData(peaks.data, peaks.rate, meta.duration); E.waveStatus.hidden = true; }
    else {
      wave.setData(null, 1, meta.duration);
      E.waveStatus.textContent = S.busy.has(id) ? 'Reading the waveform…' : '';
      E.waveStatus.hidden = !S.busy.has(id);
    }
    wave.setTime(0); wave.setSelection(null); wave.setDraft(null); wave.focusId = null;
    renderHead(); renderSelection(); renderClock(); renderPlay(); renderMark(); updateMediaSession();
    renderColorFilter(E.colorFilter, S.filter);
    renderNotes(); setTab(S.tab);
    if (then) then();
  }

  function renderHead() {
    const a = S.current; if (!a) return;
    if (document.activeElement !== E.audioTitle) E.audioTitle.textContent = a.name;
    const added = new Date(a.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    const parts = [];
    if (a.duration) parts.push(fmtLong(a.duration));
    parts.push('Added ' + added);
    if (a.fileName) parts.push(a.fileName);
    E.audioMeta.innerHTML = parts.map((p) => `<span>${esc(p)}</span>`).join('');
    E.durTime.textContent = fmt(a.duration || audio.duration || 0);
  }

  // Rename by editing the title.
  E.audioTitle.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); E.audioTitle.blur(); }
    if (e.key === 'Escape') { E.audioTitle.textContent = S.current.name; E.audioTitle.blur(); }
  });
  E.audioTitle.addEventListener('blur', async () => {
    const a = S.current; if (!a) return;
    const name = E.audioTitle.textContent.replace(/\s+/g, ' ').trim();
    if (name && name !== a.name) { a.name = name; await DB.put('audios', a); renderLibrary(); }
    E.audioTitle.textContent = a.name;
    E.audioTitle.scrollLeft = 0;
  });

  E.deleteAudioBtn.addEventListener('click', async () => {
    const a = S.current; if (!a) return;
    const n = notesOf(a.id).length;
    const ok = confirm(`Delete “${a.name}”${n ? ` and its ${noteCountLabel(n)}` : ''}? This can’t be undone.`);
    if (!ok) return;
    if (S.tjob && S.tjob.audioId === a.id) { Transcriber.cancel(); S.tjob = null; }
    audio.pause(); audio.removeAttribute('src');
    await DB.deleteAudio(a.id);
    S.audios = S.audios.filter((x) => x.id !== a.id);
    S.notes = S.notes.filter((x) => x.audioId !== a.id);
    S.current = null;
    toast(`Deleted “${a.name}”`);
    if (S.audios.length) openAudio(S.audios[0].id); else showView('empty');
  });

  E.exportNotesBtn.addEventListener('click', () => {
    const a = S.current; if (!a) return;
    const notes = notesOf(a.id);
    if (!notes.length) { toast('There are no notes to export yet.'); return; }
    const lines = [`# ${a.name}`, '', `Notes exported from AudioNote on ${new Date().toLocaleString()}.`, ''];
    for (const n of notes) {
      const when = n.end != null ? `${fmt(n.start, true)} – ${fmt(n.end, true)}` : fmt(n.start, true);
      lines.push(`- **${when}** (${colorOf(n.color).name}) ${n.text.replace(/\n/g, '\n  ')}`);
    }
    download(`${a.name} - notes.md`, lines.join('\n') + '\n', 'text/markdown;charset=utf-8');
  });

  /* ——— Playback ——— */
  function seek(t) {
    if (!S.current) return;
    const d = audio.duration || S.current.duration || 0;
    audio.currentTime = clamp(t, 0, d || t);
    wave.setTime(audio.currentTime); wave.reveal(audio.currentTime);
    S.stopAt = null;
    tick(true);
  }
  function togglePlay() {
    if (!S.current || !audio.src) return;
    if (audio.paused) {
      S.stopAt = null;
      if (S.loop && S.selection && (audio.currentTime < S.selection.start || audio.currentTime >= S.selection.end)) audio.currentTime = S.selection.start;
      audio.play().catch(() => toast('This file can’t be played by your browser.'));
    } else audio.pause();
  }
  function playRange(start, end) {
    seek(start);
    S.stopAt = end != null && end > start ? end : null;
    audio.play().catch(() => {});
  }
  function renderPlay() {
    const playing = !audio.paused;
    E.playBtn.classList.toggle('is-playing', playing);
    const dp = E.mDock.querySelector('[data-dock="play"]');
    dp.classList.toggle('is-playing', playing);
    dp.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    E.playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    E.playBtn.title = playing ? 'Pause (Space)' : 'Play (Space)';
  }
  function renderClock() {
    const t = audio.currentTime || 0;
    E.curTime.textContent = fmt(t, true);
    E.dockTime.textContent = fmt(t);
  }

  let rafId = 0;
  function tick(once) {
    cancelAnimationFrame(rafId);
    const t = audio.currentTime || 0;
    if (S.stopAt != null && t >= S.stopAt) { audio.pause(); S.stopAt = null; }
    if (S.loop && S.selection && !audio.paused && t >= S.selection.end) audio.currentTime = S.selection.start;
    if (S.marking && S.selection) { S.selection.end = Math.max(S.selection.start, t); renderSelectionText(); wave.setSelection({ start: S.selection.start, end: S.selection.end }); }
    wave.setTime(audio.currentTime || 0);
    if (!audio.paused) wave.follow();
    wave.drawNow();
    renderClock();
    updateActive(t);
    if (once !== true && !audio.paused) rafId = requestAnimationFrame(tick);
  }
  audio.addEventListener('play', () => { renderPlay(); tick(); updatePosition(); });
  audio.addEventListener('pause', () => { renderPlay(); tick(true); updatePosition(); });
  audio.addEventListener('ratechange', updatePosition);
  audio.addEventListener('ended', () => { renderPlay(); tick(true); });
  audio.addEventListener('seeked', () => { tick(true); updatePosition(); });
  audio.addEventListener('loadedmetadata', async () => {
    const a = S.current;
    if (a && (!a.duration || !isFinite(a.duration)) && isFinite(audio.duration)) {
      a.duration = audio.duration; await DB.put('audios', a); renderHead(); renderLibrary();
    }
    if (a) wave.setDuration(a.duration || audio.duration);
    E.durTime.textContent = fmt((a && a.duration) || audio.duration || 0);
  });
  audio.addEventListener('error', () => { if (S.current && audio.src) toast('Your browser can’t play this file format.'); });

  E.playBtn.addEventListener('click', togglePlay);
  E.backBtn.addEventListener('click', () => seek(audio.currentTime - 5));
  E.fwdBtn.addEventListener('click', () => seek(audio.currentTime + 5));
  E.speedSel.addEventListener('change', () => { audio.playbackRate = parseFloat(E.speedSel.value); });
  E.zoomInBtn.addEventListener('click', () => wave.zoomBy(0.5));
  E.zoomOutBtn.addEventListener('click', () => wave.zoomBy(2));

  /** Which notes are "now", for highlighting in the list and on the waveform. */
  function updateActive(t) {
    if (!S.current) return;
    const ids = [];
    for (const n of S.notes) {
      if (n.audioId !== S.current.id) continue;
      const end = n.end != null ? n.end : n.start + POINT_ACTIVE_S;
      if (t >= n.start && t <= end) ids.push(n.id);
    }
    const key = ids.join(',');
    if (key !== S.activeKey) {
      S.activeKey = key;
      wave.activeIds = new Set(ids);
      E.noteList.querySelectorAll('.note').forEach((li) => li.classList.toggle('is-active', wave.activeIds.has(li.dataset.id)));
    }
    if (S.tab === 'transcript' && S.transcript) updateCurrentSegment(t);
  }

  /* ——— Selection ——— */
  function renderSelectionText() {
    const sel = S.selection;
    const valid = sel && sel.end > sel.start;
    if (sel) E.selRange.textContent = valid ? `${fmt(sel.start, true)} – ${fmt(sel.end, true)}  (${fmtDur(sel.end - sel.start)})` : `From ${fmt(sel.start, true)}`;
  }
  function renderSelection() {
    const sel = S.selection;
    const valid = sel && sel.end > sel.start;
    E.selBox.hidden = !sel;
    renderSelectionText();
    E.loopBtn.setAttribute('aria-pressed', String(S.loop && valid));
    E.loopBtn.disabled = !valid;
    E.pinLabel.textContent = valid ? 'Pin range' : 'Pin note';
    wave.setSelection(sel ? { start: sel.start, end: Math.max(sel.end, sel.start) } : null);
  }
  function clearSelection() { S.selection = null; S.loop = false; S.marking = false; renderSelection(); renderMark(); }

  /* Mark range: first press marks the start at the playhead, second press the end. */
  function markRange() {
    if (!S.current) return;
    const t = audio.currentTime || 0;
    if (!S.marking) {
      S.marking = true; S.loop = false;
      S.selection = { start: t, end: t };
    } else {
      S.marking = false;
      const s0 = S.selection ? S.selection.start : t;
      S.selection = { start: Math.min(s0, t), end: Math.max(s0, t) };
      if (S.selection.end - S.selection.start < 0.1) S.selection = null;
    }
    renderSelection(); renderMark();
  }
  function renderMark() {
    E.markLabel.textContent = S.marking ? 'End range here' : 'Mark range';
    E.markBtn.setAttribute('aria-pressed', String(S.marking));
    const dm = E.mDock.querySelector('[data-dock="mark"]');
    dm.setAttribute('aria-pressed', String(S.marking));
    dm.querySelector('.dock-mark-label').textContent = S.marking ? 'End' : 'Range';
  }
  E.markBtn.addEventListener('click', markRange);

  /* ——— Save sentence: turn the line just heard into a note ——— */
  function sentenceSource() {
    if (S.transcript && S.transcript.segments.length) return S.transcript.segments;
    if (S.tjob && S.current && S.tjob.audioId === S.current.id && S.tjob.segments.length) return S.tjob.segments;
    return null;
  }
  /** The line heard most recently. If a new line started a moment ago, the person meant the one before. */
  function lastHeardSentence(segs) {
    const filtered = segs.filter((s) => T.filter === 'all' || s.lang === T.filter);
    const list = filtered.length ? filtered : segs;
    const now = audio.currentTime || 0;
    let k = -1;
    for (let j = 0; j < list.length; j++) { if (list[j].start <= now + 0.05) k = j; else break; }
    if (k < 0) return null;
    if (k > 0 && now - list[k].start < 0.6 && now < list[k].end) k--;
    return list[k];
  }
  async function saveSentence() {
    const a = S.current; if (!a) return;
    const segs = sentenceSource();
    if (!segs) {
      toast('Transcribe this recording first. Then this button saves the sentence you just heard.', { label: 'Transcribe', run: () => setTab('transcript') });
      return;
    }
    const s = lastHeardSentence(segs);
    if (!s) { toast('No sentence has played yet. Play the recording, then save the sentence you want to keep.'); return; }
    const dup = S.notes.find((n) => n.audioId === a.id && n.end != null && Math.abs(n.start - s.start) < 0.05 && Math.abs(n.end - s.end) < 0.05);
    if (dup) { focusNote(dup.id, true); toast('This sentence is already in your notes.'); return; }
    if (T.pinyin && s.lang === 'zh' && !T.py) { try { T.py = await Transcriber.pinyinReady(); } catch (e) { /* save without pinyin */ } }
    const py = pinyinFor(s);
    const now = Date.now();
    const note = {
      id: uid(), audioId: a.id, start: s.start, end: Math.max(s.end, s.start + 0.2),
      text: s.text + (py ? '\n' + py : ''), color: LS.get('lastColor', 'sage'),
      createdAt: now, updatedAt: now, source: 'transcript', lang: s.lang || null,
    };
    S.notes.push(note);
    refreshNotes();
    focusNote(note.id, true);
    flashSaved();
    try {
      await DB.put('notes', note);
      const preview = s.text.length > 40 ? s.text.slice(0, 38) + '…' : s.text;
      toast(`Saved: “${preview}”`, {
        label: 'Undo',
        run: async () => { S.notes = S.notes.filter((x) => x.id !== note.id); await DB.del('notes', note.id); refreshNotes(); },
      });
    } catch (err) {
      toast('The sentence couldn’t be saved to this browser’s storage.');
    }
  }
  function flashSaved() {
    for (const b of [E.sentenceBtn, E.mDock.querySelector('[data-dock="sentence"]')]) {
      b.classList.remove('just-saved'); void b.offsetWidth; b.classList.add('just-saved');
    }
  }
  E.sentenceBtn.addEventListener('click', saveSentence);
  E.clearSelBtn.addEventListener('click', clearSelection);
  E.loopBtn.addEventListener('click', () => { S.loop = !S.loop; renderSelection(); });

  /* ——— Composer ——— */
  const swatchHtml = COLORS.map((c) => `<button type="button" class="swatch" role="radio" data-color="${c.id}" style="--c:${c.hex}" title="${c.name}" aria-label="${c.name}"></button>`).join('');
  E.cColors.innerHTML = swatchHtml;
  E.cPause.checked = LS.get('pauseWhileWriting', true);
  E.cPause.addEventListener('change', () => LS.set('pauseWhileWriting', E.cPause.checked));

  function openComposer(note) {
    if (!S.current) return;
    let start, end = null, text = '', color = LS.get('lastColor', 'sage');
    const sel = S.selection;
    if (note) ({ start, end, text, color } = note);
    else if (sel && sel.end - sel.start >= 0.05) { start = sel.start; end = sel.end; }
    else { start = audio.currentTime || 0; }
    const resume = !note && E.cPause.checked && !audio.paused;
    if (resume || (note && !audio.paused && E.cPause.checked)) audio.pause();
    S.composer = { id: note ? note.id : null, start, end: end == null ? null : end, color, resume };
    E.cText.value = text || '';
    E.composer.hidden = false;
    fillComposerTimes(); setComposerColor(color);
    E.cSave.textContent = note ? 'Save changes' : 'Save note';
    S.marking = false; renderMark();
    document.body.classList.add('composing');
    if (isMobile()) requestAnimationFrame(() => E.composer.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    if (note) { focusNote(note.id, false); wave.reveal(start, end); }
    // Focus right away so fast typing after pressing N isn't lost.
    E.cText.focus();
    E.cText.setSelectionRange(E.cText.value.length, E.cText.value.length);
  }
  function fillComposerTimes() {
    const c = S.composer; if (!c) return;
    E.cStart.value = fmt(c.start, true);
    E.cEnd.value = c.end != null ? fmt(c.end, true) : '';
    E.cStart.classList.remove('invalid'); E.cEnd.classList.remove('invalid');
    updateDraft();
  }
  function updateDraft() {
    const c = S.composer; if (!c) return;
    E.cDur.textContent = c.end != null && c.end > c.start ? fmtDur(c.end - c.start) : '';
    E.composer.style.setProperty('--c', colorOf(c.color).hex);
    wave.setDraft({ id: '__draft', start: c.start, end: c.end, hex: colorOf(c.color).hex });
  }
  function setComposerColor(id) {
    if (!S.composer) return;
    S.composer.color = id;
    E.cColors.querySelectorAll('.swatch').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.color === id)));
    updateDraft();
  }
  E.cColors.addEventListener('click', (e) => { const b = e.target.closest('.swatch'); if (b) setComposerColor(b.dataset.color); });
  E.cColors.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || !S.composer) return;
    e.preventDefault();
    const i = COLORS.findIndex((c) => c.id === S.composer.color);
    const next = COLORS[(i + (e.key === 'ArrowRight' ? 1 : COLORS.length - 1)) % COLORS.length];
    setComposerColor(next.id);
    E.cColors.querySelector(`[data-color="${next.id}"]`).focus();
  });

  function readTimeInput(input, key) {
    const c = S.composer; if (!c) return;
    const v = parseTime(input.value);
    const d = audio.duration || S.current.duration || Infinity;
    const ok = key === 'end' ? (v === null || (isFinite(v) && v <= d)) : (v !== null && isFinite(v) && v <= d);
    input.classList.toggle('invalid', !ok);
    if (ok) { c[key] = v; updateDraft(); }
  }
  E.cStart.addEventListener('input', () => readTimeInput(E.cStart, 'start'));
  E.cEnd.addEventListener('input', () => readTimeInput(E.cEnd, 'end'));
  E.composer.addEventListener('click', (e) => {
    const b = e.target.closest('[data-now]'); if (!b || !S.composer) return;
    S.composer[b.dataset.now] = audio.currentTime || 0;
    fillComposerTimes();
  });

  function closeComposer(resume) {
    const c = S.composer;
    S.composer = null;
    E.composer.hidden = true;
    document.body.classList.remove('composing');
    wave.setDraft(null);
    if (resume && c && c.resume) audio.play().catch(() => {});
  }
  E.cCancel.addEventListener('click', () => closeComposer(true));
  E.composer.addEventListener('submit', (e) => { e.preventDefault(); saveComposer(); });
  E.composer.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); saveComposer(); }
  });

  async function saveComposer() {
    const c = S.composer; if (!c || !S.current) return;
    readTimeInput(E.cStart, 'start'); readTimeInput(E.cEnd, 'end');
    if (E.cStart.classList.contains('invalid')) { E.cStart.focus(); toast('Check the start time, for example 1:05.5'); return; }
    if (E.cEnd.classList.contains('invalid')) { E.cEnd.focus(); toast('Check the end time, or leave it empty for a single moment.'); return; }
    let { start, end } = c;
    if (end != null && end < start) [start, end] = [end, start];
    if (end != null && end - start < 0.05) end = null;
    const now = Date.now();
    let note;
    if (c.id) {
      note = S.notes.find((n) => n.id === c.id);
      Object.assign(note, { start, end, text: E.cText.value.trim(), color: c.color, updatedAt: now });
    } else {
      note = { id: uid(), audioId: S.current.id, start, end, text: E.cText.value.trim(), color: c.color, createdAt: now, updatedAt: now };
      S.notes.push(note);
    }
    LS.set('lastColor', c.color);
    const wasEdit = !!c.id;
    // Close before the async write so pressing N again right away opens a fresh note.
    closeComposer(true);
    clearSelection();
    refreshNotes();
    focusNote(note.id, true);
    try {
      await DB.put('notes', note);
      toast(wasEdit ? 'Note updated' : 'Note saved');
    } catch (err) {
      toast('The note couldn’t be saved to this browser’s storage.');
    }
  }

  E.pinBtn.addEventListener('click', () => openComposer());

  /* ——— Notes list ——— */
  function renderColorFilter(root, set) {
    root.innerHTML = COLORS.map((c) => `<button type="button" class="cf-btn" data-color="${c.id}" aria-pressed="${set.has(c.id)}" style="--c:${c.hex}" title="Show only ${c.name} notes"><i></i>${c.name}</button>`).join('');
    root.classList.toggle('is-filtering', set.size > 0);
  }
  function bindColorFilter(root, set, rerender) {
    root.addEventListener('click', (e) => {
      const b = e.target.closest('.cf-btn'); if (!b) return;
      const id = b.dataset.color;
      if (set.has(id)) set.delete(id); else set.add(id);
      renderColorFilter(root, set); rerender();
    });
  }
  bindColorFilter(E.colorFilter, S.filter, () => renderNotes());
  bindColorFilter(E.allColorFilter, S.allFilter, () => renderAll());
  E.noteSearch.addEventListener('input', () => { S.search = E.noteSearch.value.trim(); renderNotes(); });
  E.allSearch.addEventListener('input', () => { S.allSearch = E.allSearch.value.trim(); renderAll(); });

  function noteItem(n, q, opts) {
    opts = opts || {};
    const isRange = n.end != null;
    const when = isRange ? `${fmt(n.start, true)} – ${fmt(n.end, true)}` : fmt(n.start, true);
    const li = document.createElement('li');
    li.className = 'note' + (S.focusId === n.id && !opts.all ? ' is-focus' : '') + (wave.activeIds.has(n.id) && !opts.all ? ' is-active' : '');
    li.dataset.id = n.id;
    li.style.setProperty('--c', colorOf(n.color).hex);
    li.innerHTML =
      `<button class="note-time" type="button" data-act="play" title="${isRange ? 'Play this range' : 'Play from here'}">${icon.play}<span>${when}${isRange ? `<small>${fmtDur(n.end - n.start)}</small>` : ''}</span></button>` +
      `<div class="note-body">${highlight(n.text, q)}</div>` +
      (opts.all ? '<div class="note-actions"></div>' :
        `<div class="note-actions">
          <button class="icon-btn" type="button" data-act="edit" title="Edit note" aria-label="Edit note">${icon.edit}</button>
          <button class="icon-btn danger" type="button" data-act="delete" title="Delete note" aria-label="Delete note">${icon.trash}</button>
        </div>`);
    return li;
  }

  function filteredNotes(list, set, q) {
    const ql = q.toLowerCase();
    return list.filter((n) => (!set.size || set.has(n.color)) && (!ql || n.text.toLowerCase().includes(ql)));
  }

  function renderNotes() {
    if (!S.current) return;
    const all = notesOf(S.current.id);
    const list = filteredNotes(all, S.filter, S.search);
    E.notesCount.textContent = all.length || '';
    E.noteList.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const n of list) frag.appendChild(noteItem(n, S.search));
    E.noteList.appendChild(frag);
    E.notesEmpty.hidden = list.length > 0;
    if (!all.length) {
      E.notesEmpty.innerHTML = matchMedia('(hover: none)').matches
        ? 'No notes yet. Play the recording and tap <strong>Pin</strong> to pin a note at that moment. To pin a range, tap <strong>Range</strong> at its start and again at its end, or drag across the waveform.'
        : 'No notes yet. Play the recording and press <kbd>N</kbd> to pin a note at that moment, or drag across the waveform to pin a range.';
    } else if (!list.length) {
      E.notesEmpty.textContent = 'No notes match. Clear the search or color filter to see them all.';
    }
    wave.setNotes(all.map(withHex));
    renderTranscriptMarks();
  }
  function refreshNotes() { renderNotes(); renderLibrary(); if (S.view === 'all') renderAll(); }

  function focusNote(id, scroll) {
    S.focusId = id; wave.focusId = id; wave.draw();
    E.noteList.querySelectorAll('.note').forEach((li) => li.classList.toggle('is-focus', li.dataset.id === id));
    if (scroll && S.tab === 'notes') {
      const li = E.noteList.querySelector(`.note[data-id="${id}"]`);
      if (li) li.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  E.noteList.addEventListener('click', async (e) => {
    const li = e.target.closest('.note'); if (!li) return;
    const n = S.notes.find((x) => x.id === li.dataset.id); if (!n) return;
    const act = e.target.closest('[data-act]');
    if (act && act.dataset.act === 'play') { focusNote(n.id, false); wave.reveal(n.start, n.end); playRange(n.start, n.end); return; }
    if (act && act.dataset.act === 'edit') { openComposer(n); return; }
    if (act && act.dataset.act === 'delete') { deleteNote(n); return; }
    if (!getSelection().toString()) { focusNote(n.id, false); seek(n.start); }
  });
  E.noteList.addEventListener('dblclick', (e) => {
    const li = e.target.closest('.note'); if (!li || e.target.closest('button')) return;
    const n = S.notes.find((x) => x.id === li.dataset.id); if (n) openComposer(n);
  });

  async function deleteNote(n) {
    if (S.composer && S.composer.id === n.id) closeComposer(false);
    S.notes = S.notes.filter((x) => x.id !== n.id);
    await DB.del('notes', n.id);
    refreshNotes();
    toast('Note deleted', {
      label: 'Undo',
      run: async () => { S.notes.push(n); await DB.put('notes', n); refreshNotes(); },
    });
  }

  /* ——— Tabs ——— */
  function setTab(tab) {
    S.tab = tab; LS.set('tab', tab);
    E.tabNotes.setAttribute('aria-selected', String(tab === 'notes'));
    E.tabTranscript.setAttribute('aria-selected', String(tab === 'transcript'));
    E.notesPanel.hidden = tab !== 'notes';
    E.transcriptPanel.hidden = tab !== 'transcript';
    if (tab === 'transcript') renderTranscript();
  }
  E.tabNotes.addEventListener('click', () => setTab('notes'));
  E.tabTranscript.addEventListener('click', () => setTab('transcript'));

  /* ——— Transcript ——— */
  const TP = E.transcriptPanel;
  const T = {
    filter: 'all',                    // 'all' or a language code: which lines to show
    pinyin: LS.get('pinyin', true),   // show pinyin under Chinese lines
    py: null,                         // pinyin function once loaded
    q: '',
  };

  function renderTranscript() {
    if (!S.current) return;
    const tj = S.tjob && S.tjob.audioId === S.current.id ? S.tjob : null;
    S.currentSeg = -1;
    if (tj) return renderTranscriptProgress(tj);
    if (S.transcript) return renderSegments();
    renderTranscriptSetup();
  }

  const langOptions = (sel, withAuto) =>
    (withAuto ? `<option value="" ${!sel ? 'selected' : ''}>Detect automatically</option>` : '') +
    Transcriber.LANGUAGES.map(([c, n]) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${n}</option>`).join('');

  function renderTranscriptSetup() {
    const other = S.tjob && S.tjob.audioId !== S.current.id ? S.audios.find((a) => a.id === S.tjob.audioId) : null;
    const mode = LS.get('tMode', 'dual');
    const fromFile = location.protocol === 'file:';
    TP.innerHTML = `
      <div class="t-setup">
        <h3>Turn the speech in this recording into text</h3>
        <p>The transcript is made on this device, so the audio is never uploaded. The first time, the speech model downloads and is kept for next time. Each line is linked to its moment in the recording, and you can pin notes straight from it.</p>
        <div class="seg-control" role="radiogroup" aria-label="Speech in this recording">
          <button type="button" role="radio" data-mode="dual" aria-checked="${mode === 'dual'}">Two languages</button>
          <button type="button" role="radio" data-mode="single" aria-checked="${mode === 'single'}">One language</button>
        </div>
        <p class="t-mode-hint" id="tModeHint"></p>
        <div class="t-form">
          <label class="field" data-for="dual">Teaching language
            <select id="tLangA">${langOptions(LS.get('tLangA', 'en'))}</select>
          </label>
          <label class="field" data-for="dual">Language being learned
            <select id="tLangB">${langOptions(LS.get('tLangB', 'zh'))}</select>
          </label>
          <label class="field" data-for="single">Language spoken
            <select id="tLang">${langOptions(LS.get('language', ''), true)}</select>
          </label>
          <label class="field">Quality
            <select id="tModel">${Transcriber.MODELS.map((m) => `<option value="${m.id}">${m.label}</option>`).join('')}</select>
          </label>
          <button class="btn btn-primary" id="tStart" type="button" ${other ? 'disabled' : ''}>Transcribe</button>
        </div>
        <p class="t-hint" id="tHint"></p>
        ${other ? `<p class="t-tip">“${esc(other.name)}” is being transcribed. You can start this one when it finishes.</p>` : ''}
        ${fromFile ? '<p class="t-tip">Tip: open AudioNote with “Start AudioNote” so the speech model is kept between sessions.</p>' : ''}
      </div>`;

    const setMode = (m) => {
      TP.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === m)));
      TP.querySelectorAll('[data-for]').forEach((el) => { el.hidden = el.dataset.for !== m; });
      $('#tModeHint', TP).textContent = m === 'dual'
        ? 'For language courses such as Pimsleur, where a teacher and native speakers take turns. Each phrase is written in the language it was spoken in.'
        : 'For recordings in a single language, such as a lecture, podcast or interview.';
      $('#tModel', TP).value = LS.get(m === 'dual' ? 'tModelDual' : 'model', m === 'dual' ? Transcriber.MODELS[2].id : Transcriber.MODELS[1].id);
      hint();
      LS.set('tMode', m);
    };
    const hint = () => {
      const m = Transcriber.MODELS.find((x) => x.id === $('#tModel', TP).value);
      const dual = LS.get('tMode', 'dual') === 'dual';
      $('#tHint', TP).textContent = (m ? m.hint + '. ' : '') +
        (dual ? 'Two-language mode goes phrase by phrase, so it takes a while. The progress bar shows the time left.' : '');
    };
    TP.querySelector('.seg-control').addEventListener('click', (e) => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });
    $('#tModel', TP).addEventListener('change', () => { LS.set(LS.get('tMode', 'dual') === 'dual' ? 'tModelDual' : 'model', $('#tModel', TP).value); hint(); });
    setMode(mode);

    $('#tStart', TP).addEventListener('click', () => {
      const m = LS.get('tMode', 'dual'), model = $('#tModel', TP).value;
      if (m === 'dual') {
        const a = $('#tLangA', TP).value, b = $('#tLangB', TP).value;
        if (a === b) { toast('Choose two different languages.'); return; }
        LS.set('tLangA', a); LS.set('tLangB', b);
        startTranscription({ mode: 'dual', model, languages: [a, b] });
      } else {
        const language = $('#tLang', TP).value;
        LS.set('language', language);
        startTranscription({ mode: 'single', model, language });
      }
    });
  }

  /** Chinese lines are converted to Simplified characters as they arrive. */
  async function tidySegment(s) {
    if (s.lang === 'zh' && LS.get('simplified', true)) {
      try { s.text = await Transcriber.simplify(s.text); } catch (e) { /* keep the original text */ }
    }
    return s;
  }

  async function startTranscription(opts) {
    const a = S.current; if (!a || Transcriber.busy) return;
    const blob = await DB.get('blobs', a.id);
    const job = Object.assign({ audioId: a.id, stage: 'decoding', progress: 0, download: null, segments: [], startedAt: Date.now(), device: null, queue: Promise.resolve() }, opts);
    S.tjob = job;
    renderTranscript();
    const timer = setInterval(() => { if (S.tjob === job) updateProgressText(job); else clearInterval(timer); }, 1000);
    const handle = async (msg) => {
      if (S.tjob !== job) return;
      if (msg.type === 'stage') job.stage = msg.stage;
      if (msg.type === 'download') job.download = msg;
      if (msg.type === 'device') job.device = msg.device;
      if (msg.type === 'segments') {
        for (const s of msg.segments) await tidySegment(s);
        job.segments.push(...msg.segments); job.progress = msg.progress;
      }
      if (msg.type === 'error') {
        S.tjob = null; clearInterval(timer);
        const offline = /fetch|network|load/i.test(msg.message);
        toast(offline ? 'The speech model couldn’t be downloaded. Check your internet connection and try again.' : 'Transcription stopped: ' + msg.message);
        if (S.current && S.current.id === job.audioId && S.tab === 'transcript') renderTranscript();
        return;
      }
      if (msg.type === 'done') {
        S.tjob = null; clearInterval(timer);
        const t = {
          audioId: job.audioId, model: job.model, mode: job.mode,
          languages: job.mode === 'dual' ? job.languages : null, language: job.language || null,
          createdAt: Date.now(), segments: job.segments,
        };
        await DB.put('transcripts', t);
        const name = (S.audios.find((x) => x.id === job.audioId) || {}).name || 'recording';
        if (S.current && S.current.id === job.audioId) { S.transcript = t; T.filter = 'all'; if (S.tab === 'transcript') renderTranscript(); }
        toast(job.segments.length ? `Transcript ready for “${name}”` : `No speech was found in “${name}”`);
        return;
      }
      if (S.current && S.current.id === job.audioId && S.tab === 'transcript') {
        if (msg.type === 'segments') appendPendingSegments(msg.segments);
        updateProgressText(job);
      }
    };
    Transcriber.start({
      key: a.id, blob, model: opts.model, mode: opts.mode, language: opts.language, languages: opts.languages,
      // Handle messages strictly in order (some steps are asynchronous).
      onEvent: (msg) => { job.queue = job.queue.then(() => handle(msg)).catch((e) => console.error(e)); },
    });
  }

  function progressInfo(job) {
    const secs = Math.floor((Date.now() - job.startedAt) / 1000);
    const elapsed = fmt(secs);
    if (job.stage === 'decoding') return { title: 'Preparing the audio', detail: elapsed, p: null };
    if (job.stage === 'loading') {
      const d = job.download;
      if (d && d.total && d.progress < 100) {
        const mb = (x) => (x / 1048576).toFixed(0);
        return { title: 'Downloading the speech model', detail: `${mb(d.loaded)} of ${mb(d.total)} MB`, p: d.progress };
      }
      return { title: 'Loading the speech model', detail: elapsed, p: null };
    }
    const pct = Math.round(job.progress * 100);
    let eta = '';
    if (job.progress > 0.03) {
      const left = (secs / job.progress) * (1 - job.progress);
      eta = `, about ${fmtLong(Math.max(left, 1))} left`;
    }
    return { title: 'Transcribing', detail: `${pct}%${eta}`, p: Math.max(job.progress * 100, 1) };
  }

  function renderTranscriptProgress(job) {
    TP.innerHTML = `
      <div class="t-progress">
        <div class="t-progress-head"><strong id="tTitle"></strong><span id="tDetail"></span>
          <button class="btn btn-ghost" id="tCancel" type="button">Cancel</button></div>
        <div class="bar" id="tBar"><i></i></div>
      </div>
      <ol class="seg-list" id="segList"></ol>
      <p class="t-pending" id="tPending">Lines appear here as they are transcribed.</p>`;
    $('#tCancel', TP).addEventListener('click', () => {
      Transcriber.cancel(); S.tjob = null; renderTranscript(); toast('Transcription cancelled');
    });
    appendPendingSegments(job.segments);
    updateProgressText(job);
  }
  function updateProgressText(job) {
    if (!S.current || S.current.id !== job.audioId || S.tab !== 'transcript') return;
    const t = $('#tTitle', TP); if (!t) return;
    const info = progressInfo(job);
    t.textContent = info.title;
    $('#tDetail', TP).textContent = info.detail + (job.device === 'webgpu' && job.stage === 'transcribing' ? ', using the graphics card' : '');
    const bar = $('#tBar', TP);
    bar.classList.toggle('indeterminate', info.p == null);
    bar.style.setProperty('--p', (info.p || 0) + '%');
  }
  function appendPendingSegments(segs) {
    const list = $('#segList', TP); if (!list) return;
    const dual = S.tjob && S.tjob.mode === 'dual';
    for (const s of segs) {
      const li = document.createElement('li');
      li.className = 'seg' + (dual ? ' has-lang' : '');
      li.innerHTML = `<button class="seg-time" type="button" data-t="${s.start}">${fmt(s.start)}</button>` +
        (dual ? `<span class="seg-lang">${esc(Transcriber.langShort(s.lang))}</span>` : '') +
        `<p class="seg-text">${esc(s.text)}</p><span></span>`;
      list.appendChild(li);
    }
    const p = $('#tPending', TP); if (p) p.hidden = list.children.length > 0;
    // Keep the newest line in view while transcribing, unless the person scrolled up.
    if (segs.length && TP.scrollHeight - TP.scrollTop - TP.clientHeight < 120) TP.scrollTop = TP.scrollHeight;
  }

  const isDual = (t) => !!(t && t.languages && t.languages.length === 2);
  const hasChinese = (t) => t.segments.some((s) => s.lang === 'zh' || (!s.lang && /[一-鿿]/.test(s.text)));

  function renderSegments() {
    const t = S.transcript;
    const follow = LS.get('follow', true);
    const dual = isDual(t);
    const modelLabel = (Transcriber.MODELS.find((m) => m.id === t.model) || { label: '' }).label;
    const langs = dual ? t.languages : [];
    const zh = hasChinese(t);
    if (T.filter !== 'all' && !langs.includes(T.filter)) T.filter = 'all';
    TP.innerHTML = `
      <div class="t-bar">
        <input class="search" type="search" id="tSearch" placeholder="Search transcript" value="${esc(T.q)}">
        ${dual ? `<div class="lang-filter" role="radiogroup" aria-label="Show lines">
          <button type="button" role="radio" data-show="all" aria-checked="${T.filter === 'all'}">Both</button>
          ${langs.map((c) => `<button type="button" role="radio" data-show="${c}" aria-checked="${T.filter === c}">${esc(Transcriber.langShort(c))}</button>`).join('')}
        </div>` : ''}
        ${zh ? `<label class="check"><input type="checkbox" id="tPinyin" ${T.pinyin ? 'checked' : ''}> Pinyin</label>` : ''}
        <label class="check"><input type="checkbox" id="tFollow" ${follow ? 'checked' : ''}> Follow playback</label>
        <span class="t-bar-spacer"></span>
        <button class="btn btn-ghost" id="tCopy" type="button" title="Copy the transcript">${icon.copy}<span>Copy</span></button>
        <button class="btn btn-ghost" id="tTxt" type="button" title="Download as text">${icon.down}<span>Text</span></button>
        <button class="btn btn-ghost" id="tSrt" type="button" title="Download as subtitles with timings">${icon.down}<span>Subtitles</span></button>
        <button class="icon-btn" id="tRedo" type="button" title="Transcribe again${modelLabel ? ` (last time: ${modelLabel})` : ''}" aria-label="Transcribe again">${icon.redo}</button>
      </div>
      ${dual ? `<p class="t-note">Each line shows the language it was heard in. If one is wrong, tap its label to transcribe that line in the other language.</p>` : ''}
      <ol class="seg-list" id="segList"></ol>
      <div class="panel-empty" id="segEmpty" hidden></div>`;
    renderSegList();
    $('#tSearch', TP).addEventListener('input', (e) => { T.q = e.target.value.trim(); renderSegList(); });
    $('#tFollow', TP).addEventListener('change', (e) => LS.set('follow', e.target.checked));
    const py = $('#tPinyin', TP);
    if (py) py.addEventListener('change', (e) => { T.pinyin = e.target.checked; LS.set('pinyin', T.pinyin); renderSegList(); });
    const lf = TP.querySelector('.lang-filter');
    if (lf) lf.addEventListener('click', (e) => {
      const b = e.target.closest('[data-show]'); if (!b) return;
      T.filter = b.dataset.show;
      lf.querySelectorAll('[data-show]').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
      renderSegList();
    });
    $('#tCopy', TP).addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(transcriptText(false)); toast('Transcript copied'); }
      catch (e) { toast('Copying isn’t allowed here. Use Text to download it instead.'); }
    });
    $('#tTxt', TP).addEventListener('click', () => download(`${S.current.name} - transcript.txt`, transcriptText(true)));
    $('#tSrt', TP).addEventListener('click', () => {
      const segs = visibleSegments();
      download(`${S.current.name}.srt`, segs.map((s, i) => `${i + 1}\n${fmtSrt(s.start)} --> ${fmtSrt(Math.max(s.end, s.start + 0.5))}\n${s.text}${pinyinFor(s) ? '\n' + pinyinFor(s) : ''}\n`).join('\n'));
    });
    $('#tRedo', TP).addEventListener('click', () => {
      if (!confirm('Make a new transcript? The current one, including your corrections, will be replaced when the new one is ready.')) return;
      renderTranscriptSetup();
    });
    if (zh && T.pinyin && !T.py) {
      Transcriber.pinyinReady().then((fn) => { T.py = fn; if (S.transcript === t && S.tab === 'transcript') renderSegList(); })
        .catch(() => toast('Pinyin couldn’t be loaded. Check your internet connection.'));
    }
  }

  function pinyinFor(s) {
    if (!T.pinyin || !T.py) return '';
    if (!(s.lang === 'zh' || (!s.lang && /[一-鿿]/.test(s.text)))) return '';
    try { return T.py(s.text); } catch (e) { return ''; }
  }
  function visibleSegments() {
    const t = S.transcript, ql = T.q.toLowerCase();
    return t.segments.filter((s) => (T.filter === 'all' || s.lang === T.filter) && (!ql || s.text.toLowerCase().includes(ql)));
  }
  function transcriptText(withTimes) {
    const dual = isDual(S.transcript);
    return visibleSegments().map((s) => {
      const head = (withTimes ? `[${fmt(s.start)}] ` : '') + (dual ? `(${Transcriber.langShort(s.lang)}) ` : '');
      const py = pinyinFor(s);
      return head + s.text + (py ? `\n${withTimes ? '        ' : ''}${py}` : '');
    }).join('\n') + '\n';
  }

  function segHtml(s, i) {
    const t = S.transcript, dual = isDual(t);
    const py = pinyinFor(s);
    const unsure = dual && s.conf != null && s.conf < 0.8;
    const other = dual ? t.languages.find((c) => c !== s.lang) : null;
    const langBtn = dual
      ? `<button class="seg-lang${unsure ? ' is-unsure' : ''}" type="button" data-switch="${other}" title="Heard as ${esc(Transcriber.langName(s.lang))}${unsure ? ' (not sure)' : ''}. Tap to transcribe this line as ${esc(Transcriber.langName(other))} instead.">${esc(Transcriber.langShort(s.lang))}${unsure ? '?' : ''}</button>`
      : '';
    return `<span class="seg-marks"></span><button class="seg-time" type="button" title="Play from here">${fmt(s.start)}</button>` + langBtn +
      `<div class="seg-body"><p class="seg-text" contenteditable="true" spellcheck="false" lang="${s.lang || ''}">${highlight(s.text, T.q)}</p>` +
      (py ? `<p class="seg-pinyin">${esc(py)}</p>` : '') + '</div>' +
      `<button class="icon-btn small seg-pin" type="button" title="Pin a note to this line" aria-label="Pin a note to this line">${icon.pin}</button>`;
  }

  function renderSegList() {
    const t = S.transcript; const list = $('#segList', TP); if (!list) return;
    const ql = T.q.toLowerCase();
    const dual = isDual(t);
    list.innerHTML = '';
    const frag = document.createDocumentFragment();
    t.segments.forEach((s, i) => {
      if (T.filter !== 'all' && s.lang !== T.filter) return;
      if (ql && !s.text.toLowerCase().includes(ql)) return;
      const li = document.createElement('li');
      li.className = 'seg' + (dual ? ' has-lang' : '');
      li.dataset.i = i;
      li.innerHTML = segHtml(s, i);
      frag.appendChild(li);
    });
    list.appendChild(frag);
    const empty = $('#segEmpty', TP);
    empty.hidden = list.children.length > 0;
    empty.textContent = t.segments.length ? 'No lines match.' : 'No speech was found in this recording.';
    S.currentSeg = -1;
    renderTranscriptMarks();
    updateCurrentSegment(audio.currentTime || 0);
  }

  /** Small color dots next to transcript lines that have notes. */
  function renderTranscriptMarks() {
    if (!S.transcript || S.tab !== 'transcript') return;
    const list = $('#segList', TP); if (!list || S.tjob) return;
    const notes = notesOf(S.current.id);
    list.querySelectorAll('.seg').forEach((li) => {
      const s = S.transcript.segments[li.dataset.i]; if (!s) return;
      const hits = notes.filter((n) => n.start < s.end && (n.end != null ? n.end : n.start + 0.01) > s.start);
      const marks = li.querySelector('.seg-marks');
      if (marks) marks.innerHTML = hits.slice(0, 3).map((n) => `<i style="--c:${colorOf(n.color).hex}"></i>`).join('');
    });
  }

  function updateCurrentSegment(t) {
    const segs = S.transcript && S.transcript.segments; if (!segs) return;
    let idx = -1;
    for (let i = 0; i < segs.length; i++) { if (segs[i].start <= t + 0.05) idx = i; else break; }
    if (idx === S.currentSeg) return;
    S.currentSeg = idx;
    const list = $('#segList', TP); if (!list) return;
    list.querySelectorAll('.seg.is-current').forEach((el) => el.classList.remove('is-current'));
    const li = list.querySelector(`.seg[data-i="${idx}"]`);
    if (!li) return;
    li.classList.add('is-current');
    const follow = $('#tFollow', TP);
    if (follow && follow.checked && !audio.paused && !li.contains(document.activeElement)) {
      if (isMobile()) {
        const r = li.getBoundingClientRect();
        if (r.top < 80 || r.bottom > window.innerHeight - 120) window.scrollBy({ top: r.top - window.innerHeight / 3, behavior: 'smooth' });
      } else {
        TP.scrollTo({ top: li.offsetTop - TP.clientHeight / 3, behavior: 'smooth' });
      }
    }
  }

  async function switchLineLanguage(i, language) {
    const t = S.transcript, s = t.segments[i]; if (!s) return;
    const li = TP.querySelector(`.seg[data-i="${i}"]`);
    if (Transcriber.busy) { toast('Wait for the transcription in progress to finish.'); return; }
    if (li) { li.classList.add('is-working'); const p = li.querySelector('.seg-text'); if (p) p.textContent = `Transcribing as ${Transcriber.langName(language)}…`; }
    try {
      const blob = await DB.get('blobs', S.current.id);
      const r = await Transcriber.transcribeLine({ key: S.current.id, blob, model: t.model, start: s.start, end: s.end, language });
      const fixed = await tidySegment({ text: r.text || s.text, lang: language });
      s.text = fixed.text; s.lang = language; s.conf = 1;
      await DB.put('transcripts', t);
      if (S.transcript === t && li && li.isConnected) { li.classList.remove('is-working'); li.innerHTML = segHtml(s, i); renderTranscriptMarks(); }
      toast(`Line transcribed as ${Transcriber.langName(language)}`);
    } catch (err) {
      if (li && li.isConnected) { li.classList.remove('is-working'); li.innerHTML = segHtml(s, i); }
      toast('That line couldn’t be transcribed again: ' + err.message);
    }
  }

  TP.addEventListener('click', (e) => {
    const time = e.target.closest('.seg-time');
    const pin = e.target.closest('.seg-pin');
    const sw = e.target.closest('[data-switch]');
    const li = e.target.closest('.seg'); if (!li) return;
    if (time && time.dataset.t) { seek(parseFloat(time.dataset.t)); return; } // while transcribing
    const s = S.transcript && S.transcript.segments[li.dataset.i];
    if (!s) return;
    if (sw) { switchLineLanguage(+li.dataset.i, sw.dataset.switch); return; }
    if (time) { seek(s.start); if (audio.paused) audio.play().catch(() => {}); }
    if (pin) {
      S.selection = { start: s.start, end: s.end }; renderSelection();
      wave.reveal(s.start, s.end);
      openComposer();
      const py = pinyinFor(s);
      E.cText.value = `“${s.text}”${py ? ` (${py})` : ''}\n`;
      E.cText.setSelectionRange(E.cText.value.length, E.cText.value.length);
    }
  });
  // Edit transcript lines in place.
  TP.addEventListener('paste', (e) => {
    if (!e.target.closest('.seg-text')) return;
    e.preventDefault();
    document.execCommand('insertText', false, (e.clipboardData || window.clipboardData).getData('text/plain').replace(/\s+/g, ' '));
  });
  TP.addEventListener('keydown', (e) => {
    if (e.target.closest('.seg-text') && e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
  });
  TP.addEventListener('focusout', async (e) => {
    const p = e.target.closest('.seg-text'); if (!p || !S.transcript) return;
    const li = p.closest('.seg'); if (!li || li.classList.contains('is-working')) return;
    const s = S.transcript.segments[li.dataset.i]; if (!s) return;
    const text = p.textContent.replace(/\s+/g, ' ').trim();
    if (text && text !== s.text) {
      s.text = text; await DB.put('transcripts', S.transcript); toast('Transcript line updated');
      li.innerHTML = segHtml(s, +li.dataset.i); renderTranscriptMarks();
    } else p.textContent = s.text;
  });

  /* ——— All notes ——— */
  E.allNotesNav.addEventListener('click', () => {
    closeComposer(false);
    showView('all');
    renderColorFilter(E.allColorFilter, S.allFilter);
    renderAll();
  });

  function renderAllFolderPick() {
    const sel = S.allFolder;
    E.allFolderSel.innerHTML = `<option value="">All folders</option>` + folderOptions(sel) +
      (S.folders.length ? `<option value="__none" ${sel === '__none' ? 'selected' : ''}>Not in a folder</option>` : '');
    E.allFolderSel.closest('.folder-pick').hidden = !S.folders.length;
  }
  E.allFolderSel.addEventListener('change', () => { S.allFolder = E.allFolderSel.value; renderAll(); });

  function renderAll() {
    const list = E.allList;
    list.innerHTML = '';
    renderAllFolderPick();
    const q = S.allSearch;
    const total = S.notes.length;
    const withNotes = S.audios.filter((a) => S.notes.some((n) => n.audioId === a.id)).length;
    E.allMeta.innerHTML = total
      ? `<span>${noteCountLabel(total)}</span><span>${withNotes === 1 ? '1 recording' : `${withNotes} recordings`}</span>`
      : '';
    let shown = 0;
    const inFilter = (a) => !S.allFolder || (S.allFolder === '__none' ? !folderOf(a) : a.folderId === S.allFolder);
    const ordered = [...S.audios].sort((x, y) => {
      const fx = folderOf(x), fy = folderOf(y);
      if (!!fx !== !!fy) return fx ? -1 : 1;
      if (fx && fy && fx !== fy) return byName(fx, fy);
      return byName(x, y);
    });
    for (const a of ordered) {
      if (!inFilter(a)) continue;
      const notes = filteredNotes(notesOf(a.id), S.allFilter, q);
      if (!notes.length) continue;
      shown += notes.length;
      const f = folderOf(a);
      const sec = document.createElement('section');
      sec.className = 'group';
      sec.innerHTML = `<div class="group-head"><button type="button" data-open="${a.id}">${esc(a.name)}</button>${f ? `<span class="group-folder">${icon.folder}${esc(f.name)}</span>` : ''}<span>${noteCountLabel(notes.length)}</span></div>`;
      const ol = document.createElement('ol');
      ol.className = 'note-list';
      for (const n of notes) ol.appendChild(noteItem(n, q, { all: true }));
      sec.appendChild(ol);
      list.appendChild(sec);
    }
    if (!shown) {
      list.innerHTML = `<div class="panel-empty">${total
        ? 'No notes match. Clear the search, color or folder filter to see them all.'
        : 'Notes from every recording collect here. Open a recording and pin your first one.'}</div>`;
    }
  }
  E.allList.addEventListener('click', (e) => {
    const open = e.target.closest('[data-open]');
    if (open) { openAudio(open.dataset.open); return; }
    const li = e.target.closest('.note'); if (!li) return;
    const n = S.notes.find((x) => x.id === li.dataset.id); if (!n) return;
    const play = !!e.target.closest('[data-act="play"]');
    openAudio(n.audioId, () => {
      setTab('notes');
      requestAnimationFrame(() => {
        wave.reveal(n.start, n.end); focusNote(n.id, true);
        if (play) playRange(n.start, n.end); else seek(n.start);
      });
    });
  });

  /* ——— Keyboard ——— */
  document.addEventListener('keydown', (e) => {
    if (E.shortcutsDialog.open) return;
    const typing = e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]');
    if (e.key === 'Escape' && S.composer) { e.preventDefault(); closeComposer(true); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '?') { e.preventDefault(); E.shortcutsDialog.showModal(); return; }
    if (S.view !== 'audio' || !S.current) return;
    const t = audio.currentTime || 0;
    switch (e.key) {
      case ' ': case 'k': e.preventDefault(); togglePlay(); break;
      case 'ArrowLeft': e.preventDefault(); seek(t - (e.shiftKey ? 1 : 5)); break;
      case 'ArrowRight': e.preventDefault(); seek(t + (e.shiftKey ? 1 : 5)); break;
      case 'n': case 'N': e.preventDefault(); openComposer(); break;
      case 's': case 'S': e.preventDefault(); saveSentence(); break;
      case 'Escape': clearSelection(); break;
      case '+': case '=': wave.zoomBy(0.5); break;
      case '-': case '_': wave.zoomBy(2); break;
      case 'l': case 'L': if (S.selection && S.selection.end > S.selection.start) { S.loop = !S.loop; renderSelection(); } break;
      case '[': {
        S.marking = false; renderMark();
        const end = S.selection && S.selection.end > t ? S.selection.end : t;
        S.selection = { start: t, end }; renderSelection(); break;
      }
      case ']': {
        S.marking = false; renderMark();
        const start = S.selection && S.selection.start < t ? S.selection.start : Math.max(0, t - 5);
        S.selection = { start, end: t }; renderSelection(); break;
      }
      default: break;
    }
  });
  E.shortcutsBtn.addEventListener('click', () => E.shortcutsDialog.showModal());

  window.addEventListener('beforeunload', (e) => {
    if (S.tjob) { e.preventDefault(); e.returnValue = ''; }
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    if (LS.get('theme', null) == null) setTheme(e.matches ? 'dark' : 'light');
  });

  /* ——— Empty-state illustration ——— */
  (function drawEmptyArt() {
    const svg = $('.empty-art');
    let d = '';
    for (let i = 0; i < 80; i++) {
      const x = 2 + i * 3;
      const h = 4 + Math.abs(Math.sin(i * 0.37) * Math.cos(i * 0.11)) * 22 + (i % 7 === 0 ? 4 : 0);
      d += `M${x} ${36 - h}V${36 + h}`;
    }
    svg.innerHTML = `<path d="${d}"/>` +
      `<rect class="pin" x="66" y="6" width="54" height="58" fill="${COLORS[2].hex}" opacity=".16"/><rect class="pin" x="66" y="6" width="54" height="2.5" fill="${COLORS[2].hex}"/>` +
      `<path class="pin" d="M171 10V64" stroke="${COLORS[4].hex}" stroke-width="1.5"/><circle class="pin" cx="171" cy="10" r="4.5" fill="${COLORS[4].hex}"/>`;
  })();

  /* ——— Phone controls ——— */
  // Keep the sticky tabs just under the (sticky) recording header on phones.
  const headEl = E.audioView.querySelector('.audio-head');
  new ResizeObserver(() => document.documentElement.style.setProperty('--head-h', headEl.offsetHeight + 'px')).observe(headEl);
  E.mDock.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dock]'); if (!b) return;
    const act = b.dataset.dock;
    if (act === 'play') togglePlay();
    if (act === 'back') seek((audio.currentTime || 0) - 5);
    if (act === 'fwd') seek((audio.currentTime || 0) + 5);
    if (act === 'mark') markRange();
    if (act === 'pin') openComposer();
    if (act === 'sentence') saveSentence();
  });

  /* ——— Lock-screen and headphone controls ——— */
  function updateMediaSession() {
    if (!('mediaSession' in navigator) || !S.current) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: S.current.name, artist: 'AudioNote',
        artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }],
      });
    } catch (e) { /* not supported */ }
  }
  function updatePosition() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    const d = audio.duration;
    if (!isFinite(d) || !d) return;
    try { navigator.mediaSession.setPositionState({ duration: d, playbackRate: audio.playbackRate, position: Math.min(audio.currentTime, d) }); } catch (e) { /* ignore */ }
  }
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch (e) { /* unsupported action */ } };
    set('play', () => audio.play());
    set('pause', () => audio.pause());
    set('seekbackward', (d) => seek((audio.currentTime || 0) - ((d && d.seekOffset) || 5)));
    set('seekforward', (d) => seek((audio.currentTime || 0) + ((d && d.seekOffset) || 5)));
    set('seekto', (d) => { if (d && d.seekTime != null) seek(d.seekTime); });
  }

  /* ——— Backup: move recordings and notes between devices ———
     File layout: "ANB1", 4-byte header length, JSON header, then each recording's
     audio and waveform bytes in header order. */
  async function exportBackup() {
    if (!S.audios.length) { toast('There is nothing to back up yet.'); return; }
    toast('Preparing the backup…');
    const header = { app: 'AudioNote', format: 1, exportedAt: Date.now(), folders: S.folders, audios: [], notes: S.notes, transcripts: [] };
    const parts = [];
    for (const a of S.audios) {
      const [blob, peaks, tr] = await Promise.all([DB.get('blobs', a.id), DB.get('peaks', a.id), DB.get('transcripts', a.id)]);
      header.audios.push({
        meta: a, blobSize: blob ? blob.size : 0, blobType: blob ? blob.type : '',
        peaksRate: peaks ? peaks.rate : 0, peaksSize: peaks ? peaks.data.byteLength : 0,
      });
      if (blob) parts.push(blob);
      if (peaks) parts.push(peaks.data);
      if (tr) header.transcripts.push(tr);
    }
    const hb = new TextEncoder().encode(JSON.stringify(header));
    const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, hb.length, true);
    const date = new Date().toISOString().slice(0, 10);
    const name = `AudioNote backup ${date}.audionote`;
    const blob = new Blob([new TextEncoder().encode('ANB1'), len, hb, ...parts], { type: 'application/octet-stream' });
    // On phones, offer the share sheet (Drive, WhatsApp, email…) when it can take files.
    if (isMobile() && navigator.canShare) {
      const file = new File([blob], name, { type: 'application/octet-stream' });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'AudioNote backup' }); return; }
        catch (e) { if (e.name === 'AbortError') return; }
      }
    }
    download(name, blob);
    toast(`Backup saved: ${(blob.size / 1048576).toFixed(1)} MB`);
  }

  async function importBackup(file) {
    try {
      const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
      if (head.length < 8 || String.fromCharCode(head[0], head[1], head[2], head[3]) !== 'ANB1') {
        toast('This isn’t an AudioNote backup file.'); return;
      }
      toast('Importing the backup…');
      const hlen = new DataView(head.buffer).getUint32(4, true);
      const header = JSON.parse(new TextDecoder().decode(await file.slice(8, 8 + hlen).arrayBuffer()));
      let off = 8 + hlen, added = 0, notesChanged = 0;
      for (const f of header.folders || []) {
        if (!S.folders.some((x) => x.id === f.id)) { S.folders.push(f); await DB.put('folders', f); }
      }
      for (const e of header.audios) {
        const blobPart = e.blobSize ? file.slice(off, off + e.blobSize) : null; off += e.blobSize;
        const peaksPart = e.peaksSize ? file.slice(off, off + e.peaksSize) : null; off += e.peaksSize;
        if (S.audios.some((a) => a.id === e.meta.id)) continue;
        if (blobPart) await DB.put('blobs', new Blob([await blobPart.arrayBuffer()], { type: e.blobType }), e.meta.id);
        if (peaksPart) await DB.put('peaks', { rate: e.peaksRate, data: new Uint8Array(await peaksPart.arrayBuffer()) }, e.meta.id);
        await DB.put('audios', e.meta);
        S.audios.push(e.meta); added++;
      }
      for (const n of header.notes || []) {
        if (!S.audios.some((a) => a.id === n.audioId)) continue;
        const ex = S.notes.find((x) => x.id === n.id);
        if (!ex) { S.notes.push(n); await DB.put('notes', n); notesChanged++; }
        else if ((n.updatedAt || 0) > (ex.updatedAt || 0)) { Object.assign(ex, n); await DB.put('notes', ex); notesChanged++; }
      }
      for (const t of header.transcripts || []) {
        if (!S.audios.some((a) => a.id === t.audioId)) continue;
        const ex = await DB.get('transcripts', t.audioId);
        if (!ex || (t.createdAt || 0) > (ex.createdAt || 0)) await DB.put('transcripts', t);
      }
      S.audios.sort((a, b) => b.createdAt - a.createdAt);
      DB.persist();
      renderLibrary();
      if (S.view === 'all') renderAll();
      if (S.current) { S.transcript = (await DB.get('transcripts', S.current.id)) || null; renderNotes(); if (S.tab === 'transcript') renderTranscript(); }
      else if (S.audios.length) openAudio(S.audios[0].id);
      const parts = [];
      parts.push(added === 1 ? '1 recording' : `${added} recordings`);
      parts.push(notesChanged === 1 ? '1 note' : `${notesChanged} notes`);
      toast(added || notesChanged ? `Imported ${parts.join(' and ')}` : 'Everything in this backup is already here.');
    } catch (err) {
      console.error(err);
      toast('The backup couldn’t be imported: ' + err.message);
    }
  }
  E.backupBtn.addEventListener('click', exportBackup);
  E.restoreBtn.addEventListener('click', () => E.restoreInput.click());
  E.restoreInput.addEventListener('change', () => { const f = E.restoreInput.files[0]; E.restoreInput.value = ''; if (f) importBackup(f); });

  /* ——— Installable app ——— */
  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; E.installBtn.hidden = false; });
  window.addEventListener('appinstalled', () => { installPrompt = null; E.installBtn.hidden = true; toast('AudioNote is installed'); });
  E.installBtn.addEventListener('click', async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    try { await installPrompt.userChoice; } catch (e) { /* ignore */ }
    installPrompt = null; E.installBtn.hidden = true;
  });
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Offline support unavailable', e)));
    // The first time the offline helper takes over, reload once so faster transcription is available.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      let done = false;
      try { done = sessionStorage.getItem('audionote.isolated') === '1'; sessionStorage.setItem('audionote.isolated', '1'); } catch (e) { done = true; }
      if (!done && !window.crossOriginIsolated && audio.paused && !S.tjob && !S.composer) location.reload();
    });
  }

  /* ——— Start ——— */
  async function init() {
    try {
      const [audios, notes, folders] = await Promise.all([DB.all('audios'), DB.all('notes'), DB.all('folders')]);
      S.audios = audios;
      S.notes = notes;
      S.folders = folders;
    } catch (err) {
      E.storageNote.textContent = 'Storage unavailable';
      toast('This browser is blocking storage, so notes can’t be saved. Try opening AudioNote with “Start AudioNote”.');
    }
    // Finish waveforms for anything imported in a previous session that was interrupted.
    const peaks = await Promise.all(S.audios.map((a) => DB.get('peaks', a.id).catch(() => null)));
    const missing = S.audios.filter((a, i) => !peaks[i]);
    missing.forEach((a) => S.busy.add(a.id));
    const last = LS.get('last', null);
    if (S.audios.length) await openAudio(S.audios.some((a) => a.id === last) ? last : S.audios[0].id);
    else showView('empty');
    // Phones start on the list of recordings.
    if (isMobile()) { S.screen = 'library'; updateScreen(); renderLibrary(); }
    for (const a of missing) await analyse(a);
  }
  init();

  // Expose a tiny hook for debugging in the console.
  window.AudioNote = { state: S, wave };
})();
