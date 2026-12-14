/* AudioNote transcription: Whisper running locally in the browser (Transformers.js).
   The speech model downloads once from Hugging Face and is cached by the browser.
   Audio never leaves this device.

   Two ways of working:
   - "One language": long-form transcription in 90 s pieces. The language is detected
     for each piece unless one is chosen.
   - "Two languages" (language courses such as Pimsleur): the audio is split at pauses
     into phrases, and for each phrase the model chooses between the two languages and
     transcribes it in that language. Whisper on its own picks one language per
     30 seconds, which garbles lessons that switch every few seconds. */
(function () {
  'use strict';

  const TJS_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

  const MODELS = [
    { id: 'onnx-community/whisper-tiny', label: 'Fast', hint: 'Smallest download and quickest, but the text is rougher' },
    { id: 'onnx-community/whisper-base', label: 'Balanced', hint: 'A good choice for clear speech' },
    { id: 'onnx-community/whisper-small', label: 'Accurate', hint: 'Bigger download and slower, but much better for lessons and accents' },
  ];

  // [Whisper code, name, short label]
  const LANGUAGES = [
    ['en', 'English', 'EN'], ['zh', 'Chinese (Mandarin)', '中文'], ['pt', 'Portuguese', 'PT'],
    ['es', 'Spanish', 'ES'], ['fr', 'French', 'FR'], ['de', 'German', 'DE'], ['it', 'Italian', 'IT'],
    ['ja', 'Japanese', '日本語'], ['ko', 'Korean', '한국어'], ['ru', 'Russian', 'RU'], ['ar', 'Arabic', 'AR'],
    ['hi', 'Hindi', 'HI'], ['nl', 'Dutch', 'NL'], ['tr', 'Turkish', 'TR'], ['pl', 'Polish', 'PL'],
    ['el', 'Greek', 'EL'], ['he', 'Hebrew', 'HE'], ['sv', 'Swedish', 'SV'], ['vi', 'Vietnamese', 'VI'],
    ['th', 'Thai', 'TH'], ['id', 'Indonesian', 'ID'], ['uk', 'Ukrainian', 'UK'], ['fa', 'Persian', 'FA'],
  ];
  const langName = (c) => (LANGUAGES.find((l) => l[0] === c) || [c, c])[1];
  const langShort = (c) => (LANGUAGES.find((l) => l[0] === c) || [c, c, (c || '').toUpperCase()])[2];

  /* ——— Worker body (stringified into a Blob so it also works when opened from a file) ——— */
  function workerMain() {
    const SR = 16000;
    let lib = null, asr = null, asrKey = null, idToCode = null;

    // Phrases Whisper tends to invent on silence or music.
    const JUNK = [
      /^[\s♪♫*.,!?…\-–—()[\]]*$/,
      /^(thank you|thanks)( (so much|very much))?( for watching)?[.!]*$/i,
      /^(please )?(like and )?subscribe/i,
      /字幕|訂閱|订阅|點贊|点赞|明鏡|明镜|索兰娅|索蘭婭|Amara\.org|请不吝/i,
    ];
    const isJunk = (t) => JUNK.some((re) => re.test(t.trim()));
    // "abcabcabcabc" → "abc": Whisper sometimes loops on music or silence.
    const unloop = (t) => t.replace(/(.{2,}?)\1{2,}/g, '$1');

    self.onmessage = async (e) => {
      const msg = e.data;
      try {
        if (msg.type === 'run') await run(msg);
        else if (msg.type === 'line') await line(msg);
      } catch (err) {
        self.postMessage({ type: 'error', id: msg.id, message: String((err && err.message) || err) });
      }
    };

    async function load(msg) {
      if (!lib) {
        lib = await import(msg.url);
        lib.env.allowLocalModels = false;
        try { await caches.open('audionote-probe'); } catch (_) { lib.env.useBrowserCache = false; }
        if (msg.env) {
          const { wasmPaths, ...rest } = msg.env;
          Object.assign(lib.env, rest);
          if (wasmPaths) lib.env.backends.onnx.wasm.wasmPaths = wasmPaths;
        }
      }
      const model = msg.model;
      if (asr && asrKey === model) return asr;
      if (asr) { try { await asr.dispose(); } catch (_) { /* ignore */ } asr = null; }

      const progress_callback = (d) => {
        if (d.status === 'progress_total') self.postMessage({ type: 'download', progress: d.progress, loaded: d.loaded, total: d.total });
      };
      let device = msg.device || 'wasm';
      if (!msg.device) {
        try { if (self.navigator && navigator.gpu && (await navigator.gpu.requestAdapter())) device = 'webgpu'; } catch (_) { /* no WebGPU */ }
      }
      const opts = (dev) => ({
        device: dev,
        dtype: dev === 'webgpu' ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
        progress_callback,
      });
      try {
        asr = await lib.pipeline('automatic-speech-recognition', model, opts(device));
      } catch (err) {
        if (device !== 'webgpu') throw err;
        device = 'wasm';
        asr = await lib.pipeline('automatic-speech-recognition', model, opts(device));
      }
      asrKey = model;
      idToCode = {};
      const l2i = asr.model.generation_config.lang_to_id || {};
      for (const k in l2i) idToCode[l2i[k]] = k.slice(2, -2);
      self.postMessage({ type: 'device', device });
      return asr;
    }

    const langId = (code) => asr.model.generation_config.lang_to_id[`<|${code}|>`];

    /**
     * Transcribe one short clip. The first decoding step may only pick one of
     * `allowedIds` (language tokens); the probability of each is returned.
     */
    async function decodeClip(samples, allowedIds, maxNew) {
      const gc = asr.model.generation_config;
      const feats = (await asr.processor(samples)).input_features;
      const allowed = new Set(allowedIds);
      let probs = null;
      const constrain = (ids, logits) => {
        const L = ids[0].length, d = logits[0].data;
        if (L === 1) {
          const vals = allowedIds.map((id) => d[id]);
          const m = Math.max(...vals);
          const ex = vals.map((v) => Math.exp(v - m));
          const s = ex.reduce((a, b) => a + b, 0);
          probs = ex.map((x) => x / s);
          for (let i = 0; i < d.length; i++) if (!allowed.has(i)) d[i] = -Infinity;
        } else if (L === 2 || L === 3) {
          const keep = L === 2 ? gc.task_to_id.transcribe : gc.no_timestamps_token_id;
          d.fill(-Infinity); d[keep] = 0;
        } else {
          for (const id of allowedIds) d[id] = -Infinity; // never switch language mid-phrase
        }
        return logits;
      };
      const out = await asr.model.generate({
        inputs: feats,
        decoder_input_ids: [gc.decoder_start_token_id],
        max_new_tokens: maxNew,
        logits_processor: [constrain],
      });
      const ids = out.tolist()[0].map(Number);
      const best = probs ? Math.max(...probs) : 1;
      const text = ids.length > 4 ? asr.tokenizer.decode(ids.slice(4), { skip_special_tokens: true }).trim() : '';
      return { code: idToCode[ids[1]], conf: best, text };
    }

    /** Split audio into phrases at pauses. Returns [startSample, endSample] pairs. */
    function phrases(a) {
      const hop = Math.round(SR * 0.02), n = Math.floor(a.length / hop);
      if (!n) return [];
      const db = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = i * hop, k = j + hop; j < k; j++) s += a[j] * a[j];
        db[i] = 10 * Math.log10(s / hop + 1e-10);
      }
      const sorted = Float32Array.from(db).sort();
      const floor = sorted[Math.floor(n * 0.1)], loud = sorted[Math.floor(n * 0.95)];
      const thr = floor + Math.max(8, (loud - floor) * 0.3);

      let regs = [], start = -1;
      for (let i = 0; i < n; i++) {
        if (db[i] > thr) { if (start < 0) start = i; } else if (start >= 0) { regs.push([start, i]); start = -1; }
      }
      if (start >= 0) regs.push([start, n]);

      const MERGE = 15, MIN = 12, PAD = 8, MAX = 1000, SPLIT_MARGIN = 150; // frames of 20 ms
      const merged = [];
      for (const r of regs) {
        const last = merged[merged.length - 1];
        if (last && r[0] - last[1] < MERGE) last[1] = r[1]; else merged.push(r.slice());
      }
      regs = merged.filter((r) => r[1] - r[0] >= MIN);
      // Very long stretches without a pause: cut at the quietest moment.
      const out = [];
      const split = (s, e) => {
        if (e - s <= MAX) { out.push([s, e]); return; }
        let best = s + SPLIT_MARGIN, bestV = Infinity;
        for (let i = s + SPLIT_MARGIN; i < e - SPLIT_MARGIN; i++) if (db[i] < bestV) { bestV = db[i]; best = i; }
        split(s, best); split(best, e);
      };
      for (const [s, e] of regs) split(s, e);
      // Pad each phrase a little without overlapping its neighbours.
      return out.map(([s, e], i) => {
        const prevEnd = i ? out[i - 1][1] : 0, nextStart = i < out.length - 1 ? out[i + 1][0] : n;
        const ps = Math.max(s - PAD, Math.ceil((prevEnd + s) / 2), 0);
        const pe = Math.min(e + PAD, Math.floor((e + nextStart) / 2), n);
        return [ps * hop, pe * hop];
      });
    }

    function rms(a) {
      let s = 0; const step = 8;
      for (let i = 0; i < a.length; i += step) s += a[i] * a[i];
      return Math.sqrt(s / Math.max(1, a.length / step));
    }

    async function run(msg) {
      self.postMessage({ type: 'stage', stage: 'loading' });
      await load(msg);
      self.postMessage({ type: 'stage', stage: 'transcribing' });
      if (msg.mode === 'dual') await runDual(msg.audio, msg.languages);
      else await runSingle(msg.audio, msg.language);
      self.postMessage({ type: 'done' });
    }

    async function runDual(audio, languages) {
      const allowed = languages.map(langId).filter((x) => x != null);
      if (allowed.length !== languages.length) throw new Error('This speech model does not know one of the chosen languages.');
      const list = phrases(audio), total = audio.length;
      for (const [a, b] of list) {
        const dur = (b - a) / SR;
        const r = await decodeClip(audio.subarray(a, b), allowed, Math.min(220, Math.ceil(dur * 9) + 16));
        const segments = r.text && !isJunk(r.text)
          ? [{ start: a / SR, end: b / SR, text: r.text, lang: r.code, conf: Math.round(r.conf * 100) / 100 }]
          : [];
        self.postMessage({ type: 'segments', segments, progress: b / total });
      }
    }

    // Find the quietest 20 ms near `target` so pieces are cut between words.
    function quietCut(audio, target) {
      const frame = Math.round(SR * 0.02), win = SR * 4;
      const from = Math.max(0, target - win), to = Math.min(audio.length - frame, target + win);
      let best = target, bestE = Infinity;
      for (let i = from; i < to; i += frame) {
        let e = 0;
        for (let j = i; j < i + frame; j++) e += audio[j] * audio[j];
        if (e < bestE) { bestE = e; best = i + (frame >> 1); }
      }
      return best;
    }

    async function runSingle(audio, language) {
      const allIds = Object.keys(idToCode).map(Number);
      const PIECE = SR * 90, total = audio.length;
      let pos = 0;
      while (pos < total) {
        const end = pos + PIECE >= total - SR * 5 ? total : quietCut(audio, pos + PIECE);
        const piece = audio.subarray(pos, end);
        const offset = pos / SR;
        let segments = [];
        if (rms(piece) > 0.002) {
          let code = language;
          if (!code) code = (await decodeClip(piece.subarray(0, SR * 30), allIds, 1)).code;
          const out = await asr(piece, { chunk_length_s: 30, stride_length_s: 5, return_timestamps: true, task: 'transcribe', language: code });
          const chunks = out.chunks || [];
          segments = chunks.map((c) => {
            const ts = c.timestamp || [0, null];
            const s = (ts[0] == null ? 0 : ts[0]) + offset;
            const e = ts[1] == null ? end / SR : ts[1] + offset;
            return { start: s, end: Math.max(s, Math.min(e, end / SR)), text: unloop((c.text || '').trim()), lang: code };
          }).filter((s) => s.text && !isJunk(s.text));
          if (!chunks.length && out.text && out.text.trim()) segments.push({ start: offset, end: end / SR, text: out.text.trim(), lang: code });
        }
        pos = end;
        self.postMessage({ type: 'segments', segments, progress: pos / total });
      }
    }

    /** Transcribe one line again, in a given language. */
    async function line(msg) {
      await load(msg);
      const id = langId(msg.language);
      if (id == null) throw new Error('This speech model does not know that language.');
      const dur = msg.audio.length / SR;
      const r = await decodeClip(msg.audio, [id], Math.min(220, Math.ceil(dur * 9) + 16));
      self.postMessage({ type: 'line', id: msg.id, text: r.text, lang: msg.language });
    }

    // Exposed for testing outside a browser.
    self.__audionote = { phrases, decodeClip, load };
  }

  let worker = null;
  let job = null;            // a full transcription
  const lineJobs = new Map(); // single-line requests
  let decoded = { key: null, samples: null };

  function ensureWorker() {
    if (worker) return worker;
    const src = '(' + workerMain.toString() + ')();';
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    worker = new Worker(url, { type: 'module' });
    worker.onmessage = (e) => {
      const msg = e.data;
      if (msg.id && lineJobs.has(msg.id)) {
        const { resolve, reject } = lineJobs.get(msg.id);
        lineJobs.delete(msg.id);
        if (msg.type === 'error') reject(new Error(msg.message)); else resolve(msg);
        return;
      }
      if (!job) return;
      const j = job;
      if (msg.type === 'done' || msg.type === 'error') job = null;
      j.onEvent(msg);
    };
    worker.onerror = (e) => {
      const j = job; job = null;
      const message = e.message || 'The speech model could not start.';
      for (const { reject } of lineJobs.values()) reject(new Error(message));
      lineJobs.clear();
      if (worker) { worker.terminate(); worker = null; }
      if (j) j.onEvent({ type: 'error', message });
    };
    return worker;
  }

  /** Decode any audio blob to 16 kHz mono samples. */
  async function decode16k(blob) {
    const buf = await blob.arrayBuffer();
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Ctx(1, 1, 16000);
    const ab = await new Promise((res, rej) => {
      const p = ctx.decodeAudioData(buf, res, rej);
      if (p && p.then) p.then(res, rej);
    });
    const n = ab.length, ch = ab.numberOfChannels;
    if (ch === 1) return { samples: ab.getChannelData(0).slice(), duration: ab.duration };
    const out = new Float32Array(n);
    for (let c = 0; c < ch; c++) {
      const d = ab.getChannelData(c);
      for (let i = 0; i < n; i++) out[i] += d[i];
    }
    for (let i = 0; i < n; i++) out[i] /= ch;
    return { samples: out, duration: ab.duration };
  }

  async function samplesFor(key, blob) {
    if (decoded.key !== key) decoded = { key, samples: (await decode16k(blob)).samples };
    return decoded.samples;
  }

  /**
   * Start a transcription.
   * opts: { key, blob, model, mode: 'single'|'dual', language, languages, onEvent }
   */
  async function start(opts) {
    if (job) throw new Error('Another transcription is already running.');
    job = { onEvent: opts.onEvent };
    opts.onEvent({ type: 'stage', stage: 'decoding' });
    let samples;
    try {
      samples = (await samplesFor(opts.key, opts.blob)).slice();
    } catch (err) {
      job = null;
      opts.onEvent({ type: 'error', message: 'This file could not be decoded for transcription.' });
      return;
    }
    if (!job) return; // cancelled while decoding
    ensureWorker().postMessage({
      type: 'run', audio: samples, model: opts.model, mode: opts.mode,
      language: opts.language || '', languages: opts.languages || [],
      url: window.AUDIONOTE_TJS_URL || TJS_URL, env: window.AUDIONOTE_TJS_ENV,
    }, [samples.buffer]);
  }

  /** Transcribe one time range again in a given language. Resolves { text, lang }. */
  async function transcribeLine({ key, blob, model, start: t0, end: t1, language }) {
    if (job) throw new Error('Wait for the transcription in progress to finish.');
    const all = await samplesFor(key, blob);
    const clip = all.slice(Math.floor(t0 * 16000), Math.ceil(t1 * 16000));
    const id = 'l' + Date.now() + Math.random();
    return new Promise((resolve, reject) => {
      lineJobs.set(id, { resolve, reject });
      ensureWorker().postMessage({
        type: 'line', id, audio: clip, model, language,
        url: window.AUDIONOTE_TJS_URL || TJS_URL, env: window.AUDIONOTE_TJS_ENV,
      }, [clip.buffer]);
    });
  }

  function cancel() {
    job = null;
    for (const { reject } of lineJobs.values()) reject(new Error('Cancelled'));
    lineJobs.clear();
    if (worker) { worker.terminate(); worker = null; }
  }

  /** Free the decoded copy of a recording (it can be large). */
  function forget(key) { if (!key || decoded.key === key) decoded = { key: null, samples: null }; }

  /* ——— Chinese helpers (loaded only when needed) ——— */
  const scripts = {};
  function loadScript(src) {
    if (!scripts[src]) {
      scripts[src] = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = src; s.crossOrigin = 'anonymous'; s.onload = res; s.onerror = () => { delete scripts[src]; rej(new Error('Could not load ' + src)); };
        document.head.appendChild(s);
      });
    }
    return scripts[src];
  }
  let toSimplified = null;
  async function simplify(text) {
    if (!toSimplified) {
      await loadScript('https://cdn.jsdelivr.net/npm/opencc-js@1.4.2/dist/umd/t2cn.js');
      toSimplified = window.OpenCC.Converter({ from: 't', to: 'cn' });
    }
    return toSimplified(text);
  }
  async function pinyinReady() {
    await loadScript('https://cdn.jsdelivr.net/npm/pinyin-pro@3.29.5/dist/index.js');
    return (text) => window.pinyinPro.pinyin(text, { nonZh: 'consecutive' });
  }

  window.Transcriber = {
    MODELS, LANGUAGES, langName, langShort,
    start, transcribeLine, cancel, forget, decode16k, simplify, pinyinReady,
    get busy() { return !!job; },
    _workerMain: workerMain,
  };
})();
