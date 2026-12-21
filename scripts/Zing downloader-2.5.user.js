// ==UserScript==
// @name         Zing downloaders
// @namespace    zing-hls-downloader
// @version      2.6
// @description  Adds a download button next to every song on zingmusic.app (and in the player bar). Saves as .mp3 (or .zip when it can't be MP3).
// @match        https://zingmusic.app/*
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_xmlhttpRequest
// @connect      jewishmusic.fm
// @require      https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js
// @updateURL    https://abhotline1.github.io/scripts/scripts/my-script.user.js
// @downloadURL  https://abhotline1.github.io/scripts/scripts/my-script.user.js
// ==/UserScript==

(function () {
  'use strict';
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const FILE_RE = /\/api\/audio-file\?(?:.*&)?trackId=(\d+)/;
  const MAX_MP3_MINUTES = 30; // longer non-MP3 files are zipped instead of converted (memory)

  // ---------- 1. Build the same download address the player uses ----------
  // The player plays REST/api/audio-file?trackId=N&token=…&appVersion=…&fileId=…&v=…
  // token = the site's own login token (kept in localStorage as zing_auth_token);
  // fileId/v come from the track's details in the site's public API. No playing needed.
  const REST = 'https://jewishmusic.fm:8443';
  const GRAPHQL = REST + '/graphql';
  const APP_VERSION = '4.0.5'; // the site's version string; a played track's own value wins when known
  let template = null;    // URL of the last audio-file the player used (optional extra: has app-check token)
  let currentId = null;   // track the player is on now
  function noteAudioUrl(url) {
    const m = String(url || '').match(FILE_RE);
    if (!m) return;
    template = String(url);
    currentId = m[1];
  }
  const origPlay = W.HTMLMediaElement.prototype.play;
  W.HTMLMediaElement.prototype.play = function () {
    try {
      const el = this;
      noteAudioUrl(el.currentSrc || el.src);
      if (!el.__zingHooked) {
        el.__zingHooked = true;
        el.addEventListener('loadedmetadata', () => noteAudioUrl(el.currentSrc || el.src));
      }
    } catch (e) { /* never break the player */ }
    return origPlay.apply(this, arguments);
  };
  try {
    new W.PerformanceObserver((list) => {
      for (const e of list.getEntries()) noteAudioUrl(e.name);
    }).observe({ type: 'resource', buffered: true });
  } catch (e) { /* ignore */ }

  // The server also wants the site's "app check" pass (a short-lived Firebase App Check token).
  // The site sends it with its own requests, so note it from there…
  let seenAppCheck = null;
  const pageFetch = W.fetch;
  W.fetch = function (input, init) {
    try {
      const h = (init && init.headers) || (input && input.headers);
      const v = h && (typeof h.get === 'function' ? h.get('X-Firebase-AppCheck') : (h['X-Firebase-AppCheck'] || h['x-firebase-appcheck']));
      if (v) seenAppCheck = v;
    } catch (e) { /* never break the site */ }
    return pageFetch.apply(this, arguments);
  };
  // …and, better, ask the site's own app-check code for a fresh one
  let appCheckMod;
  function siteAppCheck() {
    if (appCheckMod !== undefined) return appCheckMod;
    try {
      let req;
      W.webpackChunk_N_E.push([[Symbol('zing-dl')], {}, (r) => { req = r; }]);
      const id = req && Object.keys(req.m).find((k) => String(req.m[k]).includes('[app-check] token fetch failed'));
      appCheckMod = id ? req(id) : null;
    } catch (e) { appCheckMod = null; }
    return appCheckMod;
  }
  async function appCheckToken() {
    const mod = siteAppCheck();
    if (mod) {
      // the exported async getter returns a fresh token string; try async functions first
      const fns = Object.keys(mod).map((k) => mod[k]).filter((f) => typeof f === 'function')
        .sort((a, b) => (b.constructor.name === 'AsyncFunction') - (a.constructor.name === 'AsyncFunction'));
      for (const fn of fns) {
        try {
          if (fn.length) continue;
          const v = await fn();
          if (typeof v === 'string' && v.length > 100) return v;
        } catch (e) { /* try the next */ }
      }
    }
    if (seenAppCheck) return seenAppCheck;
    const t = template ? new URL(template) : null;
    return (t && t.searchParams.get('appCheckToken')) || null;
  }

  async function gql(query, variables) {
    const r = await W.fetch.call(W, GRAPHQL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    });
    const j = await r.json();
    if (j && j.errors && !j.data) throw new Error(j.errors[0].message);
    return j.data;
  }

  // Track details (file id, audio version, name), cached; album lists fill this cache too
  const trackMeta = new Map();
  async function metaFor(id) {
    if (trackMeta.has(String(id))) return trackMeta.get(String(id));
    try {
      const d = await gql('query ZingDlTrack($id: Int!) { track(where: { id: $id }) { id enName heName b2FileId audioVersion } }', { id: Number(id) });
      if (d && d.track) { trackMeta.set(String(id), d.track); return d.track; }
    } catch (e) { console.log('[zing-dl] track details failed:', e.message); }
    return null;
  }

  // Addresses to try for one track, best first
  async function urlsFor(id) {
    const urls = [];
    const token = W.localStorage.getItem('zing_auth_token');
    const meta = await metaFor(id);
    const t = template ? new URL(template) : null;
    if (token) {
      const u = new URL(REST + '/api/audio-file');
      u.searchParams.set('trackId', String(id));
      u.searchParams.set('token', token);
      u.searchParams.set('appVersion', (t && t.searchParams.get('appVersion')) || APP_VERSION);
      if (meta && meta.b2FileId) u.searchParams.set('fileId', meta.b2FileId);
      if (meta && meta.audioVersion != null) u.searchParams.set('v', String(meta.audioVersion));
      const ac = await appCheckToken();
      if (ac) u.searchParams.set('appCheckToken', ac);
      urls.push(u.toString());
    }
    if (t) { // fallback: the last address the player itself used, with this track swapped in
      t.searchParams.set('trackId', String(id));
      const ac = await appCheckToken(); // the player's saved pass may be stale
      if (ac) t.searchParams.set('appCheckToken', ac);
      if (String(id) !== String(currentId)) {
        t.searchParams.delete('fileId'); t.searchParams.delete('v');
        if (meta && meta.b2FileId) t.searchParams.set('fileId', meta.b2FileId);
        if (meta && meta.audioVersion != null) t.searchParams.set('v', String(meta.audioVersion));
      }
      urls.push(t.toString());
      t.searchParams.delete('sessionId');
      urls.push(t.toString());
    }
    return [...new Set(urls)];
  }

  // ---------- 2. Download helpers ----------
  const mb = (n) => (n / 1048576).toFixed(1);
  const safeName = (s) => String(s).replace(/[\\/:*?"<>|]/g, '_').trim() || 'track';
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const origFetch = W.fetch;

  async function pageGet(url, progress) {
    const r = await origFetch.call(W, url);
    if (!r.ok) {
      const err = new Error('HTTP ' + r.status); err.status = r.status;
      try { err.serverText = (await r.text()).slice(0, 300); } catch (e) { /* no text */ }
      throw err;
    }
    const total = +r.headers.get('content-length') || 0;
    const reader = r.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      progress(got, total);
    }
    const out = new Uint8Array(got);
    let pos = 0;
    for (const c of chunks) { out.set(c, pos); pos += c.length; }
    return out;
  }
  function gmGet(url, progress) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'function') { reject(new Error('GM_xmlhttpRequest is not available')); return; }
      GM_xmlhttpRequest({
        method: 'GET', url, responseType: 'arraybuffer',
        onprogress: (e) => progress(e.loaded, e.total),
        onload: (r) => {
          if (r.status >= 200 && r.status < 300) resolve(new Uint8Array(r.response));
          else {
            const err = new Error('HTTP ' + r.status); err.status = r.status;
            try { err.serverText = new TextDecoder().decode(r.response).slice(0, 300); } catch (e) { /* no text */ }
            reject(err);
          }
        },
        onerror: () => reject(new Error('network error')),
        ontimeout: () => reject(new Error('timed out')),
      });
    });
  }
  async function getBytes(url, progress) {
    try { return await pageGet(url, progress); } catch (e) {
      if (e.status) throw e; // a real HTTP error: the other route would get the same answer
      return gmGet(url, progress); // page wasn't allowed to read it (CORS): ask Tampermonkey
    }
  }

  function sniffAudio(u8) {
    const asc = (a, b) => String.fromCharCode(...u8.subarray(a, b));
    let off = 0;
    if (asc(0, 3) === 'ID3' && u8.length > 10) {
      off = 10 + (((u8[6] & 0x7f) << 21) | ((u8[7] & 0x7f) << 14) | ((u8[8] & 0x7f) << 7) | (u8[9] & 0x7f));
    }
    if (asc(4, 8) === 'ftyp') return 'm4a';
    if (asc(0, 4) === 'OggS') return 'ogg';
    if (asc(0, 4) === 'fLaC') return 'flac';
    if (asc(0, 4) === 'RIFF') return 'wav';
    if (u8[off] === 0xff && (u8[off + 1] & 0xe0) === 0xe0) return (u8[off + 1] & 0x06) === 0 ? 'aac' : 'mp3';
    if (off) return 'mp3';
    return null;
  }

  // Decode any audio the browser understands, then encode it to MP3 with lamejs
  async function encodeMp3(arrayBuffer, status) {
    if (typeof lamejs === 'undefined') throw new Error('MP3 encoder (lamejs) did not load');
    status('Decoding…');
    const ctx = new OfflineAudioContext(2, 1, 44100);
    const ab = await ctx.decodeAudioData(arrayBuffer);
    if (ab.duration > MAX_MP3_MINUTES * 60) throw new Error(`it is ${Math.round(ab.duration / 60)} min long; too long to convert in the browser`);
    const toPcm = (f) => {
      const o = new Int16Array(f.length);
      for (let i = 0; i < f.length; i++) {
        const s = Math.max(-1, Math.min(1, f[i]));
        o[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      return o;
    };
    const ch = Math.min(2, ab.numberOfChannels);
    const L = toPcm(ab.getChannelData(0));
    const R = ch > 1 ? toPcm(ab.getChannelData(1)) : null;
    const enc = new lamejs.Mp3Encoder(ch, ab.sampleRate, 192);
    const chunks = [];
    const BLOCK = 1152;
    for (let i = 0, n = 0; i < L.length; i += BLOCK, n++) {
      const l = L.subarray(i, i + BLOCK);
      const buf = R ? enc.encodeBuffer(l, R.subarray(i, i + BLOCK)) : enc.encodeBuffer(l);
      if (buf.length) chunks.push(buf.slice());
      if (n % 400 === 0) { status(`Converting to MP3 ${Math.round((i / L.length) * 100)}%`, i / L.length); await tick(); }
    }
    const last = enc.flush();
    if (last.length) chunks.push(last.slice());
    return new Blob(chunks, { type: 'audio/mpeg' });
  }

  // Minimal ZIP writer (stored, no compression)
  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(u8) {
    let c = 0xffffffff;
    for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function makeZip(files) { // files: [{ name, data: Uint8Array }]
    const te = new TextEncoder();
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const body = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = te.encode(f.name);
      const crc = crc32(f.data);
      const size = f.data.length;
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true);
      lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      body.push(lh, name, f.data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true);
      ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, size, true);
      ch.setUint32(24, size, true); ch.setUint16(28, name.length, true);
      ch.setUint32(42, offset, true);
      central.push(ch, name);
      offset += 30 + name.length + size;
    }
    const cdSize = central.reduce((s, c) => s + c.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...body, ...central, end], { type: 'application/zip' });
  }

  function save(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }

  async function titleFor(id, fallback) {
    try {
      const html = await (await origFetch.call(W, '/track/' + id)).text();
      const t = ((html.match(/<title>([^<]*)<\/title>/) || [])[1] || '').split(' — ')[0].trim();
      const el = document.createElement('textarea');
      el.innerHTML = t; // decode &amp; etc.
      if (el.value) return el.value;
    } catch (e) { /* use fallback */ }
    return fallback || 'track-' + id;
  }

  // ---------- 3. Download one track ----------
  const NEED_LOGIN_MSG = 'You don\'t seem to be signed in to Zing. Sign in, then try again.';
  const EXPIRED_MSG = 'your Zing login has expired. Reload the page (or press play on any song for a second), then try again';
  const PREMIUM_MSG = 'this album needs a Zing Premium subscription, and your account does not have one (Zing will not send the audio)';

  // Fetch one track's audio file: returns { data, kind }
  // status(message, fraction 0–1 or null) is called as it goes
  async function fetchTrack(id, status) {
    status('Getting ready…', 0);
    const urls = await urlsFor(id);
    if (!urls.length) throw new Error(NEED_LOGIN_MSG);
    let lastErr = null;
    for (const url of urls) {
      try {
        status('Starting…', 0);
        buttonProgress(id, 0);
        const data = await getBytes(url, (got, total) => {
          const f = total ? got / total : null;
          status(total ? `${mb(got)} of ${mb(total)} MB (${Math.round(f * 100)}%)` : `${mb(got)} MB`, f);
          if (f != null) buttonProgress(id, f * 100);
        });
        const head = new TextDecoder('latin1').decode(data.subarray(0, Math.min(400, data.length)));
        if (head.includes('TECHLOQ')) throw new Error('Techloq replaced the audio with its blocker page');
        if (/^\s*[<{]/.test(head)) { console.log('[zing-dl] not audio:', head.slice(0, 300)); throw new Error('the server sent a message instead of audio'); }
        return { data, kind: sniffAudio(data) };
      } catch (e) {
        lastErr = e; console.log('[zing-dl] attempt failed:', e.message, e.serverText || '');
        if (/premium/i.test(e.serverText || '')) throw new Error(PREMIUM_MSG); // other addresses get the same answer
      }
    }
    if (lastErr && lastErr.status === 401) throw new Error(EXPIRED_MSG);
    if (lastErr && lastErr.serverText && !/^\s*</.test(lastErr.serverText)) {
      throw new Error('Zing said: ' + lastErr.serverText.trim());
    }
    if (lastErr && lastErr.status === 403) throw new Error(EXPIRED_MSG);
    throw lastErr || new Error('download failed');
  }

  // ---------- 3a. Download queue: one download at a time, the rest wait their turn ----------
  const queue = [];          // jobs waiting: { key, label, run }
  const inQueue = new Set(); // keys waiting or running, so a second click isn't added twice
  let running = null;        // job running now
  const waitingNote = () => (queue.length ? `\n${queue.length} more waiting in the queue` : '');
  function markQueued(key, on) {
    const [kind, id] = key.split(':');
    const sel = kind === 't' ? `.zing-dl-btn[data-track-id="${id}"]` : '#zing-dl-album-btn';
    for (const b of document.querySelectorAll(sel)) {
      if (kind === 'a' && b.dataset.albumId !== id) continue;
      b.style.outline = on ? '2px dashed #9f27d6' : '';
      b.style.outlineOffset = on ? '2px' : '';
    }
    if (kind === 'a' && on && document.getElementById('zing-dl-album-btn') &&
      document.getElementById('zing-dl-album-btn').dataset.albumId === id) albumLabel('Waiting in queue…');
  }
  function enqueue(key, label, run) {
    if (inQueue.has(key)) { toast(`${label} is already ${running && running.key === key ? 'downloading' : 'in the queue'}.`, 'info', 3000); return; }
    inQueue.add(key);
    queue.push({ key, label, run });
    if (running) {
      markQueued(key, true);
      toast(`Added to the queue: ${label}\nIt starts when "${running.label}" is done.${waitingNote()}`, 'info', 4000);
    }
    pump();
  }
  async function pump() {
    if (running) return;
    while (queue.length) {
      running = queue.shift();
      markQueued(running.key, false);
      try { await running.run(); } catch (e) { console.log('[zing-dl] job failed:', e); }
      inQueue.delete(running.key);
      running = null;
      if (queue.length) await new Promise((r) => setTimeout(r, 1500)); // let the "Saved" message show
    }
  }

  function downloadTrack(id, fallbackTitle) {
    enqueue('t:' + id, fallbackTitle || 'song ' + id, () => runTrack(id, fallbackTitle));
  }
  async function runTrack(id, fallbackTitle) {
    const title = await titleFor(id, fallbackTitle);
    const base = safeName(title);
    const status = (s, f) => toast(`${title}\n${s}${waitingNote()}`, 'info', 0, f == null ? null : f * 100);
    try {
      const { data, kind } = await fetchTrack(id, status);
      if (kind === 'mp3') {
        save(new Blob([data], { type: 'audio/mpeg' }), base + '.mp3');
        toast(`Saved ${base}.mp3 ✓`, 'ok', 4000);
        return;
      }
      let why = kind ? '' : 'unknown audio format';
      if (kind) {
        try {
          save(await encodeMp3(data.slice().buffer, status), base + '.mp3');
          toast(`Saved ${base}.mp3 ✓ (converted from ${kind.toUpperCase()})`, 'ok', 4000);
          return;
        } catch (e) { why = e.message; }
      }
      save(makeZip([{ name: base + '.' + (kind || 'bin'), data }]), base + '.zip');
      toast(`Saved ${base}.zip: couldn't make an MP3 (${why}), the original file is inside.`, 'warn', 8000);
    } catch (e) {
      toast(`${title}: ${e.message}`, 'error', 9000);
    } finally {
      buttonProgress(id, null);
    }
  }

  // ---------- 3b. Download a whole album as one ZIP ----------
  // The song list comes from the site's own (public) album API, so this works from any page.
  async function albumInfo(albumId) {
    const d = await gql('query ZingDlAlbum($id: Int!) { album(where: { id: $id }) { id enName heName ' +
      'tracks(orderBy: { trackNumber: asc }) { id enName heName b2FileId audioVersion } } }', { id: Number(albumId) });
    const a = d && d.album;
    if (!a) throw new Error('could not load the album\'s song list');
    for (const t of a.tracks || []) trackMeta.set(String(t.id), t);
    return {
      name: a.enName || a.heName || 'album-' + albumId,
      songs: (a.tracks || []).map((t) => ({ id: String(t.id), title: t.enName || t.heName || 'track-' + t.id })),
    };
  }

  const albumLabel = (text) => { const l = document.getElementById('zing-dl-album-label'); if (l) l.textContent = text; };
  const albumNames = new Map(); // albumId -> name, for queue messages
  function downloadAlbum(albumId, name) {
    if (name) albumNames.set(String(albumId), name);
    const label = 'album ' + (albumNames.get(String(albumId)) || albumId);
    enqueue('a:' + albumId, label, () => runAlbum(albumId));
  }
  async function runAlbum(albumId) {
    const myLabel = (text) => {
      const b = document.getElementById('zing-dl-album-btn');
      if (b && b.dataset.albumId === String(albumId)) albumLabel(text);
    };
    let info;
    try {
      toast('Loading the album\'s song list…', 'info', 0);
      info = await albumInfo(albumId);
    } catch (e) {
      toast('Album: ' + e.message, 'error', 9000);
      myLabel('Download album');
      return;
    }
    const songs = info.songs;
    const album = safeName(info.name);
    if (!songs.length) { toast(`${album}: this album has no songs.`, 'warn', 6000); myLabel('Download album'); return; }
    const files = [];
    const failed = [];
    const pad = String(songs.length).length < 2 ? 2 : String(songs.length).length;
    try {
      for (let i = 0; i < songs.length; i++) {
        const s = songs[i];
        // the bar shows the whole album: finished songs plus the part of this one
        const status = (msg, f) => {
          const pct = Math.round(((i + (f || 0)) / songs.length) * 100);
          toast(`${album}: ${pct}%\nSong ${i + 1} of ${songs.length}: ${s.title}\n${msg}${waitingNote()}`, 'info', 0, pct);
          myLabel(`Downloading ${pct}%`);
        };
        try {
          const { data, kind } = await fetchTrack(s.id, status);
          files.push({ name: `${String(i + 1).padStart(pad, '0')} - ${safeName(s.title)}.${kind || 'bin'}`, data });
          buttonProgress(s.id, 100);
        } catch (e) {
          failed.push(`${i + 1}. ${s.title}: ${e.message}`);
          buttonProgress(s.id, null);
          if (e.message === EXPIRED_MSG || e.message === NEED_LOGIN_MSG || e.message === PREMIUM_MSG) break; // the rest would fail the same way
        }
      }
      if (!files.length) throw new Error('no songs could be downloaded.\n' + failed.join('\n'));
      if (failed.length) files.push({ name: 'FAILED.txt', data: new TextEncoder().encode(failed.join('\r\n')) });
      toast(`${album}: zipping ${files.length} files…`, 'info', 0);
      await tick();
      save(makeZip(files), album + '.zip');
      toast(failed.length
        ? `Saved ${album}.zip with ${songs.length - failed.length} of ${songs.length} songs. Failed:\n${failed.join('\n')}`
        : `Saved ${album}.zip ✓ (${songs.length} songs)`, failed.length ? 'warn' : 'ok', failed.length ? 15000 : 5000);
    } catch (e) {
      toast(`${album}: ${e.message}`, 'error', 12000);
    } finally {
      myLabel('Download album');
      setTimeout(() => songs.forEach((s) => buttonProgress(s.id, null)), 5000);
    }
  }

  // ---------- 4. Status box with progress bar ----------
  let toastEl, toastText, toastBar, toastFill, toastTimer;
  // pct: 0–100 shows the bar, null hides it
  function toast(text, kind, ms, pct) {
    if (!document.body) return;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.style.cssText = 'position:fixed;right:16px;bottom:110px;z-index:2147483647;width:340px;padding:10px 14px;' +
        'border-radius:10px;font:13px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25);color:#fff;white-space:pre-wrap';
      toastText = document.createElement('div');
      toastBar = document.createElement('div');
      toastBar.style.cssText = 'margin-top:8px;height:8px;border-radius:4px;background:rgba(255,255,255,.3);overflow:hidden';
      toastFill = document.createElement('div');
      toastFill.style.cssText = 'height:100%;width:0;background:#fff;border-radius:4px;transition:width .2s';
      toastBar.appendChild(toastFill);
      toastEl.append(toastText, toastBar);
    }
    if (!toastEl.isConnected) document.body.appendChild(toastEl);
    toastEl.style.background = { ok: '#1a7f37', warn: '#9a6700', error: '#cf222e' }[kind] || '#6e2a9e';
    toastText.textContent = text;
    if (pct == null) toastBar.style.display = 'none';
    else { toastBar.style.display = 'block'; toastFill.style.width = Math.max(0, Math.min(100, pct)) + '%'; }
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, ms);
  }
  // Fill the song's download button(s) like a progress ring
  function buttonProgress(id, pct) {
    for (const b of document.querySelectorAll(`.zing-dl-btn[data-track-id="${id}"]`)) {
      if (b.id === 'zing-dl-album-btn') continue;
      b.style.background = pct == null ? '#9f27d6' : `conic-gradient(#3fb950 ${pct}%, #9f27d6 0)`;
    }
  }

  // ---------- 5. Put a download button on every song ----------
  // Song rows are React elements keyed by the track id; single releases are album cards
  // whose only track is in the site's Apollo cache.
  const fiberOf = (el) => { for (const k in el) if (k.startsWith('__reactFiber')) return el[k]; return null; };
  function keyOf(el) {
    let f = fiberOf(el);
    for (let i = 0; i < 4 && f; i++) {
      if (i > 0 && typeof f.type === 'string') return null; // reached the parent element
      if (f.key != null && /^\d+$/.test(f.key)) return f.key;
      f = f.return;
    }
    return null;
  }
  function trackIdFor(el, key, cache) {
    const text = el.textContent || '';
    const nameIn = (o) => o && ((o.enName && text.includes(o.enName)) || (o.heName && text.includes(o.heName)));
    const t = cache['Track:' + key];
    if (t && nameIn(t)) return { id: key, title: t.enName || t.heName };
    if (el.tagName === 'LI' && /(?:^|\D)\d{1,2}:\d{2}(?!\d)/.test(text)) return { id: key, title: null }; // song row with a duration
    const a = cache['Album:' + key];
    if (a && nameIn(a)) {
      const tf = Object.keys(a).find((k) => k.startsWith('tracks'));
      const list = tf && a[tf];
      if (Array.isArray(list) && list.length === 1 && list[0].__ref) {
        return { id: list[0].__ref.split(':')[1], title: a.enName || a.heName };
      }
    }
    return null;
  }

  const ICON = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M11 3h2v10.17l3.59-3.58L18 11l-6 6-6-6 1.41-1.41L11 13.17V3zM5 19h14v2H5z"/></svg>';
  function makeButton(id, title, extraCss) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'zing-dl-btn';
    b.title = 'Download' + (title ? ': ' + title : '');
    b.setAttribute('aria-label', b.title);
    b.innerHTML = ICON;
    b.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;' +
      'border:none;cursor:pointer;background:#9f27d6;color:#fff;opacity:.85;padding:0;' + (extraCss || '');
    b.addEventListener('mouseenter', () => { b.style.opacity = '1'; });
    b.addEventListener('mouseleave', () => { b.style.opacity = '.85'; });
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    b.addEventListener('pointerdown', stop);
    b.addEventListener('mousedown', stop);
    b.addEventListener('click', (e) => { stop(e); downloadTrack(b.dataset.trackId, b.dataset.title); });
    b.dataset.trackId = id;
    if (title) b.dataset.title = title;
    return b;
  }

  function scan() {
    const main = document.querySelector('main');
    if (!main) return;
    let cache = {};
    try { cache = (W.__APOLLO_CLIENT__ && W.__APOLLO_CLIENT__.cache.extract()) || {}; } catch (e) { /* ignore */ }
    for (const el of main.querySelectorAll('li, a, div')) {
      const key = keyOf(el);
      if (!key) continue;
      const hit = trackIdFor(el, key, cache);
      const existing = el.querySelector(':scope > .zing-dl-btn');
      if (!hit) { if (existing) existing.remove(); continue; }
      if (existing) {
        if (existing.dataset.trackId !== hit.id) existing.dataset.trackId = hit.id; // row reused for another song
        continue;
      }
      const cs = getComputedStyle(el);
      if (cs.position === 'static') el.style.position = 'relative';
      // make room on the right so the button doesn't cover the row's own buttons
      if (!el.dataset.zingPad) {
        el.dataset.zingPad = '1';
        el.style.paddingRight = (parseFloat(cs.paddingRight) || 0) + 34 + 'px';
      }
      el.appendChild(makeButton(hit.id, hit.title, 'position:absolute;top:50%;right:4px;transform:translateY(-50%);z-index:5;'));
    }
    // Album page: "Download album (ZIP)" next to the Listen button
    const pageAlbum = (location.pathname.match(/^\/album\/(\d+)/) || [])[1];
    const oldAb = document.getElementById('zing-dl-album-btn');
    if (oldAb && oldAb.dataset.albumId !== pageAlbum) { // moved to another page: keep the button in step
      oldAb.dataset.albumId = pageAlbum || '';
      const key = 'a:' + pageAlbum;
      albumLabel(running && running.key === key ? 'Downloading…' : inQueue.has(key) ? 'Waiting in queue…' : 'Download album');
    }
    if (pageAlbum) {
      const listen = [...main.querySelectorAll('button')].find((b) => /^\s*(Listen|Play)\s*$/i.test(b.textContent));
      if (listen && !document.getElementById('zing-dl-album-btn')) {
        // Same look as the site's Listen button: copy its classes and its "icon in a circle" layout
        const ab = document.createElement('button');
        ab.type = 'button';
        ab.id = 'zing-dl-album-btn';
        ab.dataset.albumId = pageAlbum;
        ab.className = listen.className;
        const circle = listen.querySelector('span');
        ab.innerHTML = `<span class="${circle ? circle.className : ''}">${ICON.replace('width="14" height="14"', 'width="18" height="18"')}</span>` +
          '<span id="zing-dl-album-label">Download album</span>';
        ab.title = 'Download every song in this album as one ZIP';
        ab.style.marginInlineStart = '12px';
        ab.style.whiteSpace = 'nowrap';
        ab.addEventListener('click', (e) => {
          e.preventDefault(); e.stopPropagation();
          const h = document.querySelector('main h1');
          downloadAlbum(ab.dataset.albumId, h && h.textContent.trim());
        });
        // Listen sits in its own wrapper; put ours right after that wrapper
        const anchor = listen.parentElement && listen.parentElement.children.length === 1 ? listen.parentElement : listen;
        anchor.insertAdjacentElement('afterend', ab);
      }
    }
    // Player bar: download whatever is playing now
    const like = document.querySelector('[aria-label="Save to liked songs"]');
    if (like && currentId) {
      let pb = document.getElementById('zing-dl-player-btn');
      if (!pb) {
        pb = makeButton(currentId, null, 'margin:0 6px;');
        pb.id = 'zing-dl-player-btn';
      }
      pb.dataset.trackId = currentId;
      pb.title = 'Download the song that is playing';
      if (pb.previousElementSibling !== like) like.insertAdjacentElement('afterend', pb);
    }
  }
  // ---------- 6. "Download album" in an album card's ⋯ menu ----------
  // Remember which card's ⋯ was clicked; when its menu opens, add our item to it.
  let menuAlbumId = null, menuOpenedAt = 0;
  function albumIdNear(btn) {
    // the ⋯ is often inside the card's own album link
    const own = btn.closest('a[href^="/album/"]');
    const m = own && own.getAttribute('href').match(/^\/album\/(\d+)/);
    if (m) return m[1];
    let p = btn.parentElement;
    for (let i = 0; i < 7 && p && p !== document.body; i++, p = p.parentElement) {
      const ids = new Set([...p.querySelectorAll('a[href^="/album/"]')]
        .map((a) => (a.getAttribute('href').match(/^\/album\/(\d+)/) || [])[1]).filter(Boolean));
      if (ids.size === 1) return [...ids][0];
      if (ids.size > 1) return null; // reached a list of several albums: not this card
    }
    return null;
  }
  document.addEventListener('pointerdown', (e) => {
    const more = e.target.closest && e.target.closest('button[aria-label="More options"]');
    if (!more) return;
    menuAlbumId = albumIdNear(more);
    menuOpenedAt = Date.now();
  }, true);

  const LUCIDE_DOWNLOAD = '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" x2="12" y1="15" y2="3"></line>';
  function addMenuItem() {
    const menu = document.querySelector('[role=menu]');
    if (!menu || menu.querySelector('.zing-dl-menuitem')) return;
    if (!menuAlbumId || Date.now() - menuOpenedAt > 3000) return;
    const items = [...menu.querySelectorAll('[role=menuitem]')];
    const goTo = items.find((x) => /Go to album|לאלבום/.test(x.textContent));
    const model = goTo || items.find((x) => x.querySelector('svg') && x.querySelector('span') && !x.dataset.testid);
    if (!model) return;
    const id = menuAlbumId;
    const item = model.cloneNode(true); // same look as the site's own items
    item.classList.add('zing-dl-menuitem');
    item.removeAttribute('data-testid');
    const svg = item.querySelector('svg');
    if (svg) { svg.innerHTML = LUCIDE_DOWNLOAD; svg.setAttribute('class', (svg.getAttribute('class') || '').replace(/lucide-\S+/g, '')); }
    const label = [...item.querySelectorAll('span')].pop();
    if (label) label.textContent = 'Download album';
    item.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      // close the menu the way an outside click would
      for (const type of ['pointerdown', 'mousedown', 'click']) {
        document.body.dispatchEvent(new (type === 'pointerdown' ? PointerEvent : MouseEvent)(type, { bubbles: true }));
      }
      downloadAlbum(id);
    });
    (goTo || items[items.length - 1]).insertAdjacentElement('afterend', item);
  }
  new MutationObserver(addMenuItem).observe(document.documentElement, { childList: true, subtree: true });

  setInterval(scan, 1500);
  document.addEventListener('DOMContentLoaded', scan);
})();
