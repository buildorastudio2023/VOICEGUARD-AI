/* ============================================================
   VoiceGuard v2.6 — Buildora Studio
   Modération audio dans le navigateur.
   Deux sources : le microphone (reconnaissance du navigateur)
   ou le son de l'ordinateur (onglet, écran, Discord, Twitch)
   transcrit localement par Whisper. Tout reste sur la machine.
   ============================================================ */

(() => {
  'use strict';

  /* ------------------------------------------------------------
     1. Raccourcis, constantes, stockage
     ------------------------------------------------------------ */

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  const KEYS = {
    settings: 'voiceguard.v2.settings',
    journal: 'voiceguard.v2.journal',
    stats: 'voiceguard.v2.stats'
  };

  const DEFAULT_SETTINGS = {
    language: 'fr-FR',
    words: [],
    detection: { plurals: true, fuzzy: false },
    alert: {
      sound: true,
      volume: 80,
      duration: 550,
      frequency: 880,
      wave: 'triangle',
      pattern: 'double',
      vibrate: true,
      flash: true
    },
    display: { censorTranscript: true, theme: 'auto' },
    capture: { source: 'mic', model: 'small', version: 3 }
  };

  const PRESETS = {
    demo: ['insulte', 'code promo', 'spam', 'arnaque'],
    fr: ['merde', 'putain', 'bordel', 'connard', 'connasse', 'salope', 'enculé', 'fils de pute', 'nique ta mère', 'pute'],
    en: ['fuck', 'shit', 'bitch', 'asshole', 'bastard', 'cunt', 'motherfucker']
  };

  const MAX_WORDS = 400;
  const MAX_JOURNAL = 200;

  const els = {
    themeBtn: $('#themeBtn'),
    themeIcon: $('#themeIcon'),
    installBtn: $('#installBtn'),
    compatBanner: $('#compatBanner'),
    startBtn: $('#startBtn'),
    startIcon: $('#startIcon'),
    startLabel: $('#startLabel'),
    stopBtn: $('#stopBtn'),
    shareMoreBtn: $('#shareMoreBtn'),
    statusPill: $('#statusPill'),
    statusText: $('#statusText'),
    monitorHint: $('#monitorHint'),
    srcMic: $('#srcMic'),
    srcSystem: $('#srcSystem'),
    srcMix: $('#srcMix'),
    systemNote: $('#systemNote'),
    modelProgress: $('#modelProgress'),
    modelProgressLabel: $('#modelProgressLabel'),
    modelProgressPct: $('#modelProgressPct'),
    modelProgressTrack: $('#modelProgressTrack'),
    modelProgressBar: $('#modelProgressBar'),
    transcript: $('#transcript'),
    testForm: $('#testForm'),
    testInput: $('#testInput'),
    censorTranscript: $('#censorTranscript'),
    wordCount: $('#wordCount'),
    addForm: $('#addForm'),
    wordInput: $('#wordInput'),
    wordList: $('#wordList'),
    importBtn: $('#importBtn'),
    exportBtn: $('#exportBtn'),
    clearWordsBtn: $('#clearWordsBtn'),
    importFile: $('#importFile'),
    soundEnabled: $('#soundEnabled'),
    volume: $('#volume'),
    volumeValue: $('#volumeValue'),
    duration: $('#duration'),
    durationValue: $('#durationValue'),
    frequency: $('#frequency'),
    frequencyValue: $('#frequencyValue'),
    wave: $('#wave'),
    pattern: $('#pattern'),
    vibrateEnabled: $('#vibrateEnabled'),
    flashEnabled: $('#flashEnabled'),
    testSoundBtn: $('#testSoundBtn'),
    language: $('#language'),
    whisperModel: $('#whisperModel'),
    pluralsToggle: $('#pluralsToggle'),
    fuzzyToggle: $('#fuzzyToggle'),
    resetSettingsBtn: $('#resetSettingsBtn'),
    statSession: $('#statSession'),
    statTotal: $('#statTotal'),
    statTop: $('#statTop'),
    logList: $('#logList'),
    exportLogBtn: $('#exportLogBtn'),
    clearLogBtn: $('#clearLogBtn'),
    flash: $('#flash'),
    toasts: $('#toasts')
  };

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (err) {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      console.warn('VoiceGuard — sauvegarde impossible :', err);
      return false;
    }
  }

  function mergeSettings(base, saved) {
    const out = JSON.parse(JSON.stringify(base));
    if (!saved || typeof saved !== 'object') return out;
    if (typeof saved.language === 'string') out.language = saved.language;
    if (Array.isArray(saved.words)) {
      out.words = saved.words.filter((w) => typeof w === 'string' && w.trim()).map((w) => w.trim()).slice(0, MAX_WORDS);
    }
    ['detection', 'alert', 'display', 'capture'].forEach((group) => {
      const src = saved[group];
      if (!src || typeof src !== 'object') return;
      Object.keys(out[group]).forEach((key) => {
        if (typeof src[key] === typeof out[group][key]) out[group][key] = src[key];
      });
    });
    // Anciens réglages : le modèle par défaut change une fois pour
    // whisper-small, le seul qui suit vraiment une voix très rapide.
    if (!(saved.capture && saved.capture.version === 3)) {
      out.capture.model = 'small';
      out.capture.version = 3;
    }
    return out;
  }

  function toast(message, tone = 'info') {
    const el = document.createElement('div');
    el.className = 'toast' + (tone && tone !== 'info' ? ' ' + tone : '');
    el.setAttribute('role', 'status');
    el.textContent = message;
    els.toasts.appendChild(el);
    while (els.toasts.children.length > 3) els.toasts.firstElementChild.remove();
    window.setTimeout(() => {
      el.classList.add('out');
      window.setTimeout(() => el.remove(), 300);
    }, 3600);
  }

  const timeFmt = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const shortDateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });

  function formatWhen(ts) {
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return timeFmt.format(d);
    return shortDateFmt.format(d) + ' ' + timeFmt.format(d).slice(0, 5);
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }

  function downloadFile(content, name, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2500);
  }

  function csvCell(value) {
    const s = String(value == null ? '' : value).replace(/"/g, '""');
    return /[;"\n\r]/.test(s) ? `"${s}"` : s;
  }

  /* ------------------------------------------------------------
     2. Moteur de correspondance
     Insensible à la casse, aux accents et à la ponctuation.
     Gère les pluriels (-s, -x, -aux), l'astérisque final et une
     tolérance d'une lettre d'écart pour les mots de 5 lettres et +.
     ------------------------------------------------------------ */

  const Matcher = (() => {
    const WORD_RE = /[\p{L}\p{N}]+/gu;
    const DIACRITICS_RE = /[\u0300-\u036f]/g;

    function foldChar(ch) {
      return ch.normalize('NFD').replace(DIACRITICS_RE, '').toLowerCase();
    }

    function prepare(text) {
      const chars = Array.from(text);
      let folded = '';
      const map = [];
      for (let i = 0; i < chars.length; i++) {
        const f = foldChar(chars[i]);
        for (const c of f) {
          folded += c;
          map.push(i);
        }
      }
      return { chars, folded, map };
    }

    function tokenize(folded) {
      const tokens = [];
      WORD_RE.lastIndex = 0;
      let m;
      while ((m = WORD_RE.exec(folded))) {
        tokens.push({ text: m[0], start: m.index, end: m.index + m[0].length });
      }
      return tokens;
    }

    function compile(term) {
      let source = String(term == null ? '' : term).trim();
      if (!source) return null;
      const wildcard = source.endsWith('*');
      if (wildcard) source = source.replace(/\*+$/, '');
      const { folded } = prepare(source);
      const raw = tokenize(folded);
      if (!raw.length) return null;
      const tokens = raw.map((tok, index) => ({
        text: tok.text,
        wild: wildcard && index === raw.length - 1
      }));
      if (tokens.some((t) => !t.text)) return null;
      return {
        key: tokens.map((t) => t.text + (t.wild ? '*' : '')).join(' '),
        tokens
      };
    }

    function withinOneEdit(a, b) {
      if (Math.abs(a.length - b.length) > 1) return false;
      let i = 0;
      let j = 0;
      let edits = 0;
      while (i < a.length && j < b.length) {
        if (a[i] === b[j]) { i++; j++; continue; }
        edits++;
        if (edits > 1) return false;
        if (a.length > b.length) i++;
        else if (b.length > a.length) j++;
        else { i++; j++; }
      }
      edits += (a.length - i) + (b.length - j);
      return edits <= 1;
    }

    function tokenMatches(patternToken, word, opts) {
      if (patternToken.wild) return word.startsWith(patternToken.text);
      if (word === patternToken.text) return true;
      if (opts.plurals && patternToken.text.length >= 3) {
        if (word === patternToken.text + 's' || word === patternToken.text + 'x') return true;
        if (patternToken.text.endsWith('al') && word === patternToken.text.slice(0, -2) + 'aux') return true;
      }
      if (opts.fuzzy && patternToken.text.length >= 5 && word.length >= 5 && Math.abs(word.length - patternToken.text.length) <= 1) {
        return withinOneEdit(patternToken.text, word);
      }
      return false;
    }

    function matches(compiledList, text, opts = {}) {
      const { chars, folded, map } = prepare(text);
      const tokens = tokenize(folded);
      const found = [];

      if (tokens.length) {
        for (const entry of compiledList) {
          const pattern = entry.tokens;
          if (!pattern || !pattern.length) continue;
          for (let i = 0; i + pattern.length <= tokens.length; i++) {
            let ok = true;
            for (let k = 0; k < pattern.length; k++) {
              if (!tokenMatches(pattern[k], tokens[i + k].text, opts)) { ok = false; break; }
            }
            if (!ok) continue;
            const first = tokens[i];
            const last = tokens[i + pattern.length - 1];
            found.push({
              key: entry.key,
              label: entry.label,
              start: map[first.start],
              end: map[last.end - 1] + 1
            });
            i += pattern.length - 1;
          }
        }
      }

      found.sort((a, b) => a.start - b.start || b.end - a.end);
      const kept = [];
      let cursor = 0;
      for (const m of found) {
        if (m.start >= cursor) {
          kept.push(m);
          cursor = m.end;
        }
      }

      const byTerm = new Map();
      for (const m of kept) {
        if (!byTerm.has(m.key)) byTerm.set(m.key, []);
        byTerm.get(m.key).push(m);
      }
      return { chars, matches: kept, byTerm };
    }

    function mask(text, matchList, block = '█') {
      if (!matchList || !matchList.length) return text;
      const chars = Array.from(text);
      for (const m of matchList) {
        for (let i = m.start; i < m.end && i < chars.length; i++) {
          if (!/\s/.test(chars[i])) chars[i] = block;
        }
      }
      return chars.join('');
    }

    function snippet(text, matchList, match, radius = 44) {
      const masked = Array.from(mask(text, matchList));
      const from = Math.max(0, match.start - radius);
      const to = Math.min(masked.length, match.end + radius);
      return (from > 0 ? '…' : '') + masked.slice(from, to).join('').trim() + (to < masked.length ? '…' : '');
    }

    return { compile, matches, mask, snippet };
  })();

  /* ------------------------------------------------------------
     3. État
     ------------------------------------------------------------ */

  let settings = mergeSettings(DEFAULT_SETTINGS, loadJSON(KEYS.settings, null));
  let compiled = [];
  let journal = loadJSON(KEYS.journal, []);
  let stats = loadJSON(KEYS.stats, { total: 0, byTerm: {} });

  if (!Array.isArray(journal)) journal = [];
  journal = journal.filter((e) => e && typeof e === 'object' && typeof e.term === 'string' && typeof e.t === 'number').slice(0, MAX_JOURNAL);
  if (!stats || typeof stats !== 'object' || typeof stats.byTerm !== 'object' || stats.byTerm === null) {
    stats = { total: 0, byTerm: {} };
  }

  let sessionCount = 0;
  let support = { sr: !!SR, secure: true, display: false, audio: false, mic: false };
  let canListen = false;

  // Capture du son de l'ordinateur (onglet, écran, Discord, Twitch)
  let activeSource = null;
  let displayShares = [];
  let captureCtx = null;
  let captureSources = [];
  let captureStreams = [];
  let captureProcessor = null;
  let captureSink = null;
  let captureRate = 48000;
  let captureRunning = false;
  let captureToken = 0;
  let transcribing = false;
  let pendingQueue = [];

  // Détection de parole (VAD) pour le mode son de l'ordinateur / écran + micro.
  let vadActive = false;
  let vadState = 'idle';
  let vadPre = [];
  let vadBlocks = [];
  let vadSpeechMs = 0;
  let vadSilenceMs = 0;
  let vadNewMs = 0;
  let vadFloor = 0.001;

  // Reconnaissance vocale
  let recognition = null;
  let listening = false;
  let starting = false;
  let restartTimer = 0;
  let backoff = 500;
  let netFails = 0;
  let wakeLock = null;
  const records = new Map();

  // Transcription
  let committed = '';
  let sessionFinal = '';
  let sessionInterim = '';
  let preview = null;

  let deferredInstall = null;

  /* ------------------------------------------------------------
     4. Son
     ------------------------------------------------------------ */

  const Sound = (() => {
    let ctx = null;
    let active = 0;
    const BEATS = { single: [0], double: [0, 1], triple: [0, 1, 2] };

    function context() {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!ctx) {
        try { ctx = new Ctx(); } catch (err) { return null; }
      }
      if (ctx.state === 'suspended') {
        try { ctx.resume(); } catch (err) { /* le navigateur redemandera un geste */ }
      }
      return ctx;
    }

    function play(cfg) {
      const ac = context();
      if (!ac || active >= 3) return;
      try {
        const dur = Math.min(5, Math.max(0.06, Number(cfg.duration) / 1000));
        const freq = Math.min(5000, Math.max(80, Number(cfg.frequency)));
        const volume = Math.min(1, Math.max(0.01, Number(cfg.volume) / 100));
        const beats = BEATS[cfg.pattern] || BEATS.single;
        const gap = 0.085;
        const total = beats.length * (dur + gap) + 0.25;
        const base = ac.currentTime + 0.015;

        beats.forEach((beat) => {
          const t0 = base + beat * (dur + gap);
          const osc = ac.createOscillator();
          const gain = ac.createGain();
          osc.type = cfg.wave || 'triangle';
          osc.frequency.setValueAtTime(freq, t0);
          gain.gain.setValueAtTime(0.0001, t0);
          gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.014);
          gain.gain.setTargetAtTime(0.0001, t0 + dur, 0.03);
          osc.connect(gain);
          gain.connect(ac.destination);
          osc.start(t0);
          osc.stop(t0 + dur + 0.22);
        });

        active += 1;
        window.setTimeout(() => { active = Math.max(0, active - 1); }, total * 1000);
      } catch (err) {
        console.warn('VoiceGuard — bip impossible :', err);
      }
    }

    return { context, play };
  })();

  /* ------------------------------------------------------------
     4 bis. Whisper local (transcription du son de l'ordinateur)
     Le modèle est téléchargé une fois depuis Hugging Face, puis
     gardé en cache par le navigateur. L'audio ne sort jamais.
     ------------------------------------------------------------ */

  const Whisper = (() => {
    const CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.5';
    const MODELS = { tiny: 'onnx-community/whisper-tiny', base: 'onnx-community/whisper-base', small: 'onnx-community/whisper-small' };
    const EXPECTED_BYTES = { tiny: 44000000, base: 80000000, small: 253000000 };
    const LANGS = { fr: 'french', en: 'english', es: 'spanish', de: 'german', it: 'italian', pt: 'portuguese', nl: 'dutch' };

    // Le modèle et la transcription tournent dans un Web Worker : l'interface
    // et la capture du son ne sont jamais figées pendant la transcription.
    const WORKER_SOURCE = `
const CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.5';
const MODELS = { tiny: 'onnx-community/whisper-tiny', base: 'onnx-community/whisper-base', small: 'onnx-community/whisper-small' };
const EXPECTED_BYTES = { tiny: 44000000, base: 80000000, small: 253000000 };
let modulePromise = null;
const cache = new Map();
async function engine() {
  if (!modulePromise) {
    modulePromise = import(CDN).then((mod) => {
      if (mod.env) mod.env.allowLocalModels = false;
      return mod;
    }).catch((err) => { modulePromise = null; throw err; });
  }
  return modulePromise;
}
async function load(key) {
  const modelKey = (key === 'base' || key === 'small') ? key : 'tiny';
  if (cache.has(modelKey)) return cache.get(modelKey);
  const promise = (async () => {
    const { pipeline } = await engine();
    const files = new Map();
    let lastPct = -1;
    const track = (p) => {
      if (!p || !p.file) return;
      if (p.status === 'progress' && p.total) {
        files.set(p.file, { loaded: Number(p.loaded) || 0, total: Number(p.total) || 0 });
      } else if (p.status === 'done') {
        const prev = files.get(p.file);
        if (!prev || !prev.total) return;
        files.set(p.file, { loaded: prev.total, total: prev.total });
      } else {
        return;
      }
      let loaded = 0;
      files.forEach((f) => { loaded += f.loaded; });
      if (loaded <= 0) return;
      const expected = EXPECTED_BYTES[modelKey] || 45000000;
      const pct = Math.max(lastPct, Math.min(99, Math.floor((loaded / expected) * 100)));
      if (pct !== lastPct) {
        lastPct = pct;
        postMessage({ type: 'progress', model: modelKey, pct: pct / 100 });
      }
    };
    return await pipeline('automatic-speech-recognition', MODELS[modelKey], {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: track
    });
  })();
  cache.set(modelKey, promise);
  try {
    return await promise;
  } catch (err) {
    cache.delete(modelKey);
    throw err;
  }
}
self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === 'load') {
    try {
      await load(msg.model);
      postMessage({ type: 'loaded', id: msg.id, model: msg.model });
    } catch (err) {
      postMessage({ type: 'failed', id: msg.id, message: String(err && err.message || err) });
    }
    return;
  }
  if (msg.type === 'transcribe') {
    try {
      const transcriber = await load(msg.model);
      const out = await transcriber(msg.audio, { language: msg.language, task: 'transcribe' });
      postMessage({ type: 'result', id: msg.id, text: out && out.text ? String(out.text) : '' });
    } catch (err) {
      postMessage({ type: 'failed', id: msg.id, message: String(err && err.message || err) });
    }
  }
};
`;

    let worker = null;
    let workerBroken = false;
    let seq = 0;
    let modulePromise = null;
    const waiters = new Map();
    const progressHandlers = new Map();
    const transcriberPromises = new Map();

    function languageName(locale) {
      const code = String(locale || 'fr').slice(0, 2).toLowerCase();
      return LANGS[code] || 'french';
    }

    function ensureWorker() {
      if (workerBroken) return null;
      if (worker) return worker;
      try {
        if (typeof Worker === 'undefined') throw new Error('Worker absent');
        const url = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
        worker = new Worker(url);
        worker.onmessage = (event) => {
          const msg = event.data || {};
          if (msg.type === 'progress') {
            const cb = progressHandlers.get(msg.model);
            if (cb) cb(msg.pct);
            return;
          }
          const waiter = waiters.get(msg.id);
          if (!waiter) return;
          waiters.delete(msg.id);
          if (msg.type === 'failed') waiter.reject(new Error(msg.message || 'Erreur du moteur de transcription'));
          else waiter.resolve(msg);
        };
        worker.onerror = (event) => {
          console.error('VoiceGuard — moteur de transcription en erreur :', (event && event.message) || event);
          workerBroken = true;
          const list = Array.from(waiters.values());
          waiters.clear();
          list.forEach((w) => w.reject(new Error('Worker de transcription en erreur')));
          try { worker.terminate(); } catch (err) { /* rien */ }
          worker = null;
        };
      } catch (err) {
        console.warn('VoiceGuard — Web Worker impossible à créer :', err);
        workerBroken = true;
        worker = null;
      }
      return worker;
    }

    function request(payload, transfer) {
      const w = ensureWorker();
      if (!w) return Promise.reject(new Error('Web Worker indisponible'));
      const id = ++seq;
      return new Promise((resolve, reject) => {
        waiters.set(id, { resolve, reject });
        try {
          w.postMessage(Object.assign({ id }, payload), transfer || []);
        } catch (err) {
          waiters.delete(id);
          reject(err);
        }
      });
    }

    // Repli : si le Web Worker ne démarre pas, on charge le moteur dans la page.
    async function engineInPage() {
      if (!modulePromise) {
        modulePromise = import(CDN).then((mod) => {
          if (mod.env) mod.env.allowLocalModels = false;
          return mod;
        }).catch((err) => {
          modulePromise = null;
          throw err;
        });
      }
      return modulePromise;
    }

    async function loadInPage(modelKey, onProgress) {
      const { pipeline } = await engineInPage();
      const files = new Map();
      let lastPct = -1;
      const track = (p) => {
        if (!p || !p.file) return;
        if (p.status === 'progress' && p.total) {
          files.set(p.file, { loaded: Number(p.loaded) || 0, total: Number(p.total) || 0 });
        } else if (p.status === 'done') {
          const prev = files.get(p.file);
          if (!prev || !prev.total) return;
          files.set(p.file, { loaded: prev.total, total: prev.total });
        } else {
          return;
        }
        let loaded = 0;
        files.forEach((f) => { loaded += f.loaded; });
        if (!onProgress || loaded <= 0) return;
        const expected = EXPECTED_BYTES[modelKey] || 44000000;
        const pct = Math.max(lastPct, Math.min(99, Math.floor((loaded / expected) * 100)));
        if (pct !== lastPct) {
          lastPct = pct;
          onProgress(pct / 100);
        }
      };
      return await pipeline('automatic-speech-recognition', MODELS[modelKey], {
        device: 'wasm',
        dtype: 'q8',
        progress_callback: track
      });
    }

    async function loadWorkerOrPage(modelKey, onProgress) {
      if (ensureWorker()) {
        try {
          await request({ type: 'load', model: modelKey });
          return (audio, opts) => request(
            { type: 'transcribe', model: modelKey, language: opts && opts.language, audio },
            [audio.buffer]
          ).then((msg) => ({ text: msg.text || '' }));
        } catch (err) {
          console.warn('VoiceGuard — transcription hors page impossible, repli dans la page :', err);
          workerBroken = true;
          try { worker.terminate(); } catch (e) { /* rien */ }
          worker = null;
        }
      }
      const transcriber = await loadInPage(modelKey, onProgress);
      return (audio, opts) => transcriber(audio, opts);
    }

    function load(key, onProgress) {
      const modelKey = (key === 'base' || key === 'small') ? key : 'tiny';
      if (onProgress) progressHandlers.set(modelKey, onProgress);
      if (transcriberPromises.has(modelKey)) return transcriberPromises.get(modelKey);
      const promise = loadWorkerOrPage(modelKey, onProgress);
      transcriberPromises.set(modelKey, promise);
      promise.catch(() => { transcriberPromises.delete(modelKey); });
      return promise;
    }

    return { load, languageName };
  })();

  /* ------------------------------------------------------------
     5. Liste de mots compilée
     ------------------------------------------------------------ */

  function rebuildCompiled() {
    compiled = [];
    const seen = new Set();
    settings.words.forEach((term) => {
      const info = Matcher.compile(term);
      if (!info || seen.has(info.key)) return;
      seen.add(info.key);
      compiled.push({ key: info.key, tokens: info.tokens, label: term });
    });
  }

  /* ------------------------------------------------------------
     6. Transcription (affichage masqué + segments)
     ------------------------------------------------------------ */

  const TRANSCRIPT_PLACEHOLDER = "La transcription s'affiche ici pendant la surveillance (micro ou son de l'ordinateur).";

  function addSpan(container, text, extraClass) {
    if (!text) return;
    if (extraClass) {
      const span = document.createElement('span');
      span.className = extraClass;
      span.textContent = text;
      container.appendChild(span);
    } else {
      container.appendChild(document.createTextNode(text));
    }
  }

  function appendMasked(container, text, extraClass) {
    if (!text) return;
    if (!settings.display.censorTranscript) {
      addSpan(container, text, extraClass);
      return;
    }
    const analysis = Matcher.matches(compiled, text, settings.detection);
    if (!analysis.matches.length) {
      addSpan(container, text, extraClass);
      return;
    }
    const chars = analysis.chars;
    let pos = 0;
    for (const m of analysis.matches) {
      if (m.start > pos) addSpan(container, chars.slice(pos, m.start).join(''), extraClass);
      const span = document.createElement('span');
      span.className = 't-block' + (extraClass ? ' ' + extraClass : '');
      span.textContent = chars.slice(m.start, m.end).map((ch) => (/\s/.test(ch) ? ' ' : '█')).join('');
      span.title = 'Mot masqué';
      container.appendChild(span);
      pos = m.end;
    }
    if (pos < chars.length) addSpan(container, chars.slice(pos).join(''), extraClass);
  }

  function renderTranscript() {
    const el = els.transcript;
    el.textContent = '';
    const finalRaw = preview !== null ? preview : committed + sessionFinal;
    const interimRaw = preview !== null ? '' : sessionInterim;

    if (!finalRaw.trim() && !interimRaw.trim()) {
      const p = document.createElement('span');
      p.className = 'placeholder';
      p.textContent = TRANSCRIPT_PLACEHOLDER;
      el.appendChild(p);
      return;
    }

    appendMasked(el, finalRaw, '');
    if (interimRaw.trim()) appendMasked(el, interimRaw, 't-interim');
    el.scrollTop = el.scrollHeight;
  }

  function clipCommitted(text) {
    return text.length > 2200 ? text.slice(-2200) : text;
  }

  /* ------------------------------------------------------------
     7. Alertes et journal
     ------------------------------------------------------------ */

  function flashScreen() {
    els.flash.classList.remove('on');
    void els.flash.offsetWidth;
    els.flash.classList.add('on');
    window.setTimeout(() => els.flash.classList.remove('on'), 700);
  }

  function fireAlert() {
    if (settings.alert.sound) Sound.play(settings.alert);
    if (settings.alert.vibrate && 'vibrate' in navigator) {
      try { navigator.vibrate(160); } catch (err) { /* rien */ }
    }
    if (settings.alert.flash) flashScreen();
  }

  function registerDetection(entry, snippetText, source) {
    const item = {
      t: Date.now(),
      term: entry.label,
      key: entry.key,
      snippet: snippetText,
      source: source === 'test' ? 'test' : (source === 'system' ? 'system' : 'micro')
    };
    journal.unshift(item);
    if (journal.length > MAX_JOURNAL) journal.length = MAX_JOURNAL;
    saveJSON(KEYS.journal, journal);

    stats.total = (Number(stats.total) || 0) + 1;
    const bucket = stats.byTerm[entry.key] || { label: entry.label, count: 0 };
    bucket.label = entry.label;
    bucket.count = (Number(bucket.count) || 0) + 1;
    stats.byTerm[entry.key] = bucket;
    saveJSON(KEYS.stats, stats);

    sessionCount += 1;
    renderJournal();
    fireAlert();
  }

  function journalRow(entry) {
    const row = document.createElement('div');
    row.className = 'log-row';

    const time = document.createElement('time');
    time.className = 'log-time';
    time.dateTime = new Date(entry.t).toISOString();
    time.textContent = formatWhen(entry.t);
    time.title = new Date(entry.t).toLocaleString('fr-FR');

    const termWrap = document.createElement('div');
    termWrap.className = 'log-term';
    const pill = document.createElement('span');
    pill.className = 'term-pill';
    pill.textContent = entry.term;
    termWrap.appendChild(pill);
    if (entry.source === 'test' || entry.source === 'system') {
      const src = document.createElement('span');
      src.className = 'log-source';
      src.textContent = entry.source === 'test' ? 'test' : 'son';
      termWrap.appendChild(src);
    }

    const ctx = document.createElement('span');
    ctx.className = 'log-context';
    ctx.textContent = entry.snippet || '';

    row.append(time, termWrap, ctx);
    return row;
  }

  function renderJournal() {
    els.statSession.textContent = String(sessionCount);
    els.statTotal.textContent = String(Number(stats.total) || 0);

    let top = null;
    Object.keys(stats.byTerm).forEach((key) => {
      const bucket = stats.byTerm[key];
      if (!bucket || typeof bucket !== 'object') return;
      const count = Number(bucket.count) || 0;
      if (!top || count > top.count) top = { label: bucket.label || key, count };
    });
    els.statTop.textContent = top && top.count ? top.label : '—';

    const list = els.logList;
    list.textContent = '';
    if (!journal.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = "Aucune détection pour l'instant. Lancez la surveillance ou testez une phrase.";
      list.appendChild(empty);
      return;
    }

    const limit = Math.min(journal.length, 120);
    for (let i = 0; i < limit; i++) list.appendChild(journalRow(journal[i]));
    if (journal.length > limit) {
      const more = document.createElement('div');
      more.className = 'empty';
      more.textContent = `Affichage des ${limit} détections les plus récentes sur ${journal.length}. Tout est conservé et exportable en CSV.`;
      list.appendChild(more);
    }
  }

  /* ------------------------------------------------------------
     8. Statut, boutons et messages
     ------------------------------------------------------------ */

  function setStatus(text, state) {
    els.statusText.textContent = text;
    els.statusPill.dataset.state = state || 'idle';
  }

  function setHint(text) {
    els.monitorHint.textContent = text;
  }

  function supportHint() {
    if (!support.secure) return "Ouvrez la page en HTTPS (ou sur localhost) pour capter le micro ou le son de l'ordinateur. En fichier local, le navigateur peut redemander l'autorisation à chaque lancement.";
    if (settings.capture.source !== 'mic') {
      if (!support.display) return "Ce navigateur ne sait pas partager le son d'un onglet ou de l'écran (c'est le cas de Firefox). Prenez Chrome ou Edge sur PC. Le champ « Tester une phrase » marche partout.";
      if (!support.audio) return "Le son n'est pas disponible dans ce navigateur : la capture du son de l'ordinateur ne peut pas marcher.";
      if (settings.capture.source === 'mix' && !support.mic) return "Ce navigateur ne peut pas utiliser le micro en plus du partage d'écran. Prenez « Son de l'ordinateur » seul.";
      return '';
    }
    if (!support.sr) return "Le mode micro utilise la reconnaissance vocale du navigateur, absente ici (Firefox, Safari sur iPhone). Prenez Chrome ou Edge sur PC, ou choisissez « Son de l'ordinateur ».";
    return '';
  }

  function liveHint() {
    if (activeSource === 'system' || activeSource === 'mix') {
      const shares = displayShares.length > 1 ? '2 partages' : '1 partage';
      const withMic = activeSource === 'mix' ? ' + micro' : '';
      return `Capture en cours (${shares}${withMic}). La transcription arrive après chaque pause. Échap arrête.`;
    }
    return "Détection en cours. Le journal se remplit à chaque mot repéré. Échap arrête la surveillance.";
  }

  function idleHint() {
    if (!canListen) return supportHint();
    if (!settings.words.length) return "Votre liste est vide. Ajoutez des mots dans « Mots interdits » pour que la surveillance détecte quelque chose.";
    const n = settings.words.length;
    const mode = settings.capture.source;
    let tail = "Cliquez sur Démarrer, puis autorisez le micro si le navigateur le demande.";
    if (mode === 'system') tail = "Cliquez sur Démarrer la capture, puis choisissez ce que vous partagez.";
    if (mode === 'mix') tail = "Cliquez sur Démarrer la capture, puis partagez l'écran et autorisez le micro.";
    return `${n} mot${n > 1 ? 's' : ''} dans la liste. ${tail}`;
  }

  function updateIdleHint() {
    if (!listening && !starting) setHint(idleHint());
  }

  function canUseSource(source) {
    if (!support.secure) return false;
    if (source === 'system') return !!(support.display && support.audio);
    if (source === 'mix') return !!(support.display && support.audio && support.mic);
    return !!support.sr;
  }

  function refreshSupport() {
    canListen = canUseSource(settings.capture.source);
    renderSupport();
    updateButtons();
  }

  const SOURCE_NOTES = {
    system: "Choisissez l'onglet ou l'écran à partager, puis cochez « Partager l'audio ». La transcription se fait sur votre machine, avec Whisper. Pour prendre le vocal Discord et le son du jeu en même temps, cliquez sur « Ajouter un partage » une fois la capture lancée. Sous Windows, « Écran entier » prend tout le son du PC ; sur macOS et Linux, partagez l'onglet qui joue le son.",
    mix: "Partagez l'onglet ou l'écran avec l'audio, puis autorisez le micro : les deux sons sont mélangés et transcrits sur votre machine. Pour ajouter le son du jeu en plus, cliquez sur « Ajouter un partage » pendant la capture."
  };

  function renderSource() {
    const source = settings.capture.source;
    $$('.source-btn').forEach((btn) => {
      const on = btn.getAttribute('data-source') === source;
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    if (els.systemNote) {
      const note = SOURCE_NOTES[source] || '';
      els.systemNote.hidden = !note;
      els.systemNote.textContent = note;
    }
  }

  function setSource(source) {
    if (listening || starting) return;
    const next = (source === 'system' || source === 'mix') ? source : 'mic';
    if (settings.capture.source === next) return;
    settings.capture.source = next;
    saveSettings();
    renderSource();
    canListen = canUseSource(settings.capture.source);
    renderSupport();
    updateButtons();
    setStatus('En attente', 'idle');
    setHint(idleHint());
  }

  function updateButtons() {
    const busy = starting || listening;
    const captureMode = settings.capture.source !== 'mic';
    els.startBtn.disabled = !canListen || busy;
    els.stopBtn.disabled = !busy;
    $$('.source-btn').forEach((btn) => { btn.disabled = busy; });
    if (els.shareMoreBtn) {
      els.shareMoreBtn.hidden = !(captureMode && busy && displayShares.length === 1);
    }

    if (!canListen) {
      els.startLabel.textContent = captureMode ? 'Capture indisponible' : 'Surveillance indisponible';
      els.startIcon.setAttribute('href', '#i-play');
    } else if (starting) {
      els.startLabel.textContent = captureMode ? 'Préparation…' : 'Démarrage…';
      els.startIcon.setAttribute('href', '#i-play');
    } else if (listening) {
      els.startLabel.textContent = captureMode ? 'Capture en cours' : 'Surveillance active';
      els.startIcon.setAttribute('href', '#i-check');
    } else {
      els.startLabel.textContent = captureMode ? 'Démarrer la capture' : 'Démarrer la surveillance';
      els.startIcon.setAttribute('href', '#i-play');
    }
  }

  /* ------------------------------------------------------------
     9. Maintien de l'écran et reconnaissance vocale
     Seule la capture interne du navigateur est utilisée :
     aucun getUserMedia en parallèle, donc pas de conflit micro.
     ------------------------------------------------------------ */

  async function acquireWakeLock() {
    try {
      if ('wakeLock' in navigator && document.visibilityState === 'visible') {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
    } catch (err) {
      wakeLock = null;
    }
  }

  function releaseWakeLock() {
    try {
      if (wakeLock) wakeLock.release();
    } catch (err) { /* rien */ }
    wakeLock = null;
  }

  function clearRestart() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = 0;
    }
  }

  function fail(status, hint) {
    listening = false;
    starting = false;
    clearRestart();
    if (recognition) {
      try { recognition.abort(); } catch (err) { /* rien */ }
    }
    stopSystemAudio();
    releaseWakeLock();
    activeSource = null;
    setStatus(status, 'error');
    setHint(hint);
    updateButtons();
  }

  function buildRecognition() {
    recognition = new SR();
    recognition.lang = settings.language;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      starting = false;
      listening = true;
      backoff = 500;
      netFails = 0;
      setStatus('Surveillance active', 'live');
      setHint(liveHint());
      updateButtons();
    };

    recognition.onresult = handleResultEvent;
    recognition.onerror = handleRecogError;
    recognition.onend = handleRecogEnd;
  }

  function inspectSegment(index, text, isFinal) {
    let rec = records.get(index);
    if (rec && rec.final && rec.text === text) return;

    if (!rec) {
      rec = { text: '', final: false, counts: new Map() };
      records.set(index, rec);
    } else if (rec.final && text !== rec.text && !text.startsWith(rec.text)) {
      // L'index a été réattribué à une nouvelle phrase : on repart de zéro.
      rec.counts = new Map();
      rec.text = '';
      rec.final = false;
    }

    if (compiled.length) {
      const analysis = Matcher.matches(compiled, text, settings.detection);
      analysis.byTerm.forEach((list, key) => {
        const previous = rec.counts.get(key) || 0;
        if (list.length > previous) {
          for (let n = previous; n < list.length; n++) {
            const m = list[n];
            registerDetection({ key, label: m.label }, Matcher.snippet(text, analysis.matches, m), 'micro');
          }
          rec.counts.set(key, list.length);
        }
      });
    }

    rec.text = text;
    rec.final = rec.final || isFinal;
  }

  function handleResultEvent(event) {
    const results = event.results;
    let finals = '';
    let interim = '';

    for (let i = 0; i < results.length; i++) {
      const res = results[i];
      const text = res[0] && res[0].transcript ? String(res[0].transcript).trim() : '';
      if (!text) continue;
      inspectSegment(i, text, res.isFinal === true);
      if (res.isFinal) finals += text + ' ';
      else interim += text + ' ';
    }

    sessionFinal = finals;
    sessionInterim = interim;
    if (preview !== null) preview = null;
    renderTranscript();
  }

  function handleRecogError(event) {
    const err = event.error || 'unknown';

    if (err === 'no-speech' || err === 'aborted') return;

    if (err === 'not-allowed' || err === 'service-not-allowed') {
      fail('Micro refusé', "L'accès au microphone a été refusé. Cliquez sur l'icône à gauche de l'adresse, autorisez le micro pour ce site, puis relancez la surveillance.");
      return;
    }

    if (err === 'language-not-supported') {
      fail('Langue non prise en charge', "Ce navigateur ne reconnaît pas la langue choisie. Choisissez « Français (France) » dans Langue et détection, puis relancez.");
      return;
    }

    if (err === 'audio-capture') {
      fail('Micro indisponible', "Aucun microphone accessible. Vérifiez qu'il est branché et qu'aucune autre application ne l'utilise, puis relancez la surveillance.");
      return;
    }

    if (err === 'network') {
      netFails += 1;
      setStatus(netFails > 2 ? 'Réseau instable' : 'Reconnexion…', 'warn');
      setHint("La reconnaissance du navigateur passe par Internet. VoiceGuard réessaie automatiquement dès que la connexion revient.");
      backoff = netFails > 2 ? 2400 : 1400;
      return;
    }

    console.warn('VoiceGuard — erreur de reconnaissance :', err);
    setStatus('Erreur passagère', 'warn');
  }

  function handleRecogEnd() {
    if (!listening) return;
    committed = clipCommitted(committed + sessionFinal);
    sessionFinal = '';
    sessionInterim = '';
    records.clear();
    renderTranscript();
    scheduleRestart(backoff);
    backoff = Math.min(2400, Math.round(backoff * 1.5));
  }

  function scheduleRestart(delay) {
    if (restartTimer || !listening) return;
    restartTimer = window.setTimeout(() => {
      restartTimer = 0;
      if (!listening) return;
      try {
        recognition.lang = settings.language;
        recognition.start();
      } catch (err) {
        scheduleRestart(900);
      }
    }, delay);
  }

  function startListening() {
    if (listening || starting) return;
    if (!canListen) {
      setHint(supportHint());
      updateButtons();
      return;
    }
    if (settings.capture.source !== 'mic') {
      startSystemCapture();
      return;
    }
    activeSource = 'mic';

    starting = true;
    setStatus('Démarrage…', 'starting');
    setHint("Autorisez le microphone si le navigateur le demande.");
    updateButtons();

    // Débloque l'audio sur ce geste (obligatoire sur mobile et Safari).
    Sound.context();

    if (settings.words.length === 0) {
      toast("Votre liste est vide : la surveillance démarre, mais rien ne sera détecté.", 'warn');
    }

    if (!recognition) buildRecognition();
    recognition.lang = settings.language;

    clearRestart();
    netFails = 0;
    backoff = 500;
    records.clear();
    committed = '';
    sessionFinal = '';
    sessionInterim = '';
    preview = null;
    renderTranscript();

    listening = true;
    acquireWakeLock();

    try {
      recognition.start();
    } catch (err) {
      if (/already started/i.test(String(err && err.message))) {
        starting = false;
        updateButtons();
        return;
      }
      listening = false;
      starting = false;
      setStatus('Démarrage impossible', 'error');
      setHint("Le démarrage a échoué. Rechargez la page et réessayez.");
      updateButtons();
      return;
    }

    updateButtons();
  }

  function stopListening() {
    if (!listening && !starting) return;
    const wasCapture = activeSource === 'system' || activeSource === 'mix';
    listening = false;
    starting = false;
    clearRestart();
    if (recognition) {
      try { recognition.stop(); } catch (err) { /* rien */ }
    }
    stopSystemAudio();
    releaseWakeLock();
    if (!wasCapture) {
      committed = clipCommitted(committed + sessionFinal);
      sessionFinal = '';
      sessionInterim = '';
    }
    renderTranscript();
    setStatus(wasCapture ? 'Capture arrêtée' : 'Surveillance arrêtée', 'idle');
    setHint(idleHint());
    activeSource = null;
    updateButtons();
  }

  /* ------------------------------------------------------------
     9 bis. Capture du son de l'ordinateur
     getDisplayMedia (onglet ou écran avec audio) + Whisper local.
     Le son est capté dans un AudioWorklet (aucune perte même quand ça
     parle vite), découpé à chaque pause, puis transcrit dans un Web Worker.
     ------------------------------------------------------------ */

  // Découpe en fenêtres qui ne se chevauchent pas : chaque morceau de son
  // part une seule fois chez Whisper, donc jamais de phrase en double.
  // On coupe dès qu'une pause arrive ; si quelqu'un parle sans s'arrêter,
  // on coupe au bloc le plus calme (entre deux mots) au bout de 4,5 s.
  const SYSTEM_PRE_ROLL_MS = 220;
  const SYSTEM_PAUSE_MS = 340;
  const SYSTEM_MIN_SPEECH_MS = 400;
  const SYSTEM_MAX_NEW_S = 4.5;
  const SYSTEM_MAX_NEW_HARD_S = 12;
  const VOICE_RMS = 0.0035;
  const VOICE_NOISE_FACTOR = 3;
  const WHISPER_NOISE = /^(sous-titres? (réalisés?|par|de).*|amara\.org.*|merci d'avoir regardé.*)$/i;

  function vadReset() {
    vadState = 'idle';
    vadPre = [];
    vadBlocks = [];
    vadSpeechMs = 0;
    vadSilenceMs = 0;
    vadNewMs = 0;
    vadFloor = 0.001;
  }

  const DISPLAY_OPTIONS = {
    video: true,
    audio: {
      suppressLocalAudioPlayback: false,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false
    },
    systemAudio: 'include',
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include'
  };

  async function startSystemCapture() {
    starting = true;
    setStatus('Choix de la source…', 'starting');
    setHint("Choisissez l'onglet ou l'écran à partager, et cochez « Partager l'audio ».");
    updateButtons();

    let displayStream;
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia(DISPLAY_OPTIONS);
    } catch (err) {
      starting = false;
      const name = err && err.name;
      if (name === 'NotAllowedError' || name === 'AbortError') {
        setStatus('Partage annulé', 'idle');
        setHint("Partage annulé. Relancez la capture pour choisir une source.");
      } else {
        console.error('VoiceGuard — partage impossible :', err);
        setStatus('Partage impossible', 'error');
        setHint("Le navigateur n'a pas pu démarrer le partage. Vérifiez les autorisations de partage d'écran, puis réessayez.");
      }
      updateButtons();
      return;
    }

    try {
      const audioTracks = displayStream.getAudioTracks();
      displayStream.getVideoTracks().forEach((track) => {
        try { track.stop(); } catch (err) { /* rien */ }
      });

      if (!audioTracks.length) {
        displayStream.getTracks().forEach((track) => {
          try { track.stop(); } catch (err) { /* rien */ }
        });
        starting = false;
        setStatus('Aucun son partagé', 'error');
        setHint("Aucune piste audio n'a été partagée. Relancez la capture, choisissez un onglet ou un écran, et cochez « Partager l'audio ».");
        updateButtons();
        return;
      }

      const firstShare = { stream: new MediaStream(audioTracks), track: audioTracks[0], source: null };
      firstShare.track.addEventListener('ended', () => onDisplayShareEnded(firstShare));
      displayShares = [firstShare];
      captureStreams = [firstShare.stream];

      if (settings.capture.source === 'mix') {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true }
          });
          if (micStream.getAudioTracks().length && starting) {
            captureStreams.push(micStream);
          } else {
            micStream.getTracks().forEach((track) => { try { track.stop(); } catch (e) { /* rien */ } });
          }
        } catch (err) {
          console.warn('VoiceGuard — micro indisponible pour le mode mixte :', err);
          toast("Micro refusé ou indisponible : la capture continue avec le son de l'ordinateur seul.", 'warn');
        }
      }

      activeSource = settings.capture.source === 'mix' ? 'mix' : 'system';
      captureToken += 1;
      captureRunning = true;
      transcribing = false;
      pendingQueue = [];
      vadActive = false;
      vadReset();
      records.clear();
      committed = '';
      sessionFinal = '';
      sessionInterim = '';
      preview = null;
      renderTranscript();

      if (settings.words.length === 0) {
        toast("Votre liste est vide : la capture démarre, mais rien ne sera détecté.", 'warn');
      }

      Sound.context();
      await startSystemAudio(captureStreams);
      acquireWakeLock();

      setStatus('Préparation du moteur…', 'starting');
      setHint("Chargement du moteur de transcription dans le navigateur…");
      showModelProgress(-1, 'Chargement du moteur de transcription…');
      updateButtons();

      try {
        await Whisper.load(settings.capture.model, (ratio) => {
          if (!captureRunning) return;
          showModelProgress(ratio, 'Téléchargement du modèle de transcription…');
          setHint(`Téléchargement du modèle de transcription… ${Math.round(ratio * 100)} %. Une seule fois, puis il reste en cache.`);
        });
      } catch (err) {
        console.error('VoiceGuard — moteur de transcription indisponible :', err);
        hideModelProgress();
        if (captureRunning) {
          fail('Moteur indisponible', "Le moteur de transcription n'a pas pu se charger. Il vient d'Internet au premier lancement : vérifiez la connexion, puis relancez la capture.");
        }
        return;
      }

      hideModelProgress();
      if (!captureRunning) return;
      starting = false;
      listening = true;
      vadReset();
      vadActive = true;
      setStatus('Capture en cours', 'live');
      setHint(liveHint());
      updateButtons();
      pumpSystemQueue();
    } catch (err) {
      console.error('VoiceGuard — capture impossible :', err);
      if (captureRunning || starting) {
        fail('Capture impossible', "La capture du son de l'ordinateur a échoué. Fermez les autres partages d'écran, rechargez la page, puis réessayez.");
      }
    }
  }

  function showModelProgress(ratio, label) {
    const el = els.modelProgress;
    if (!el) return;
    el.hidden = false;
    if (label) els.modelProgressLabel.textContent = label;
    const indefinite = typeof ratio !== 'number' || ratio < 0;
    el.classList.toggle('is-loading', indefinite);
    const pct = indefinite ? 0 : Math.max(0, Math.min(100, Math.round(ratio * 100)));
    els.modelProgressPct.textContent = indefinite ? '…' : pct + ' %';
    if (!indefinite) {
      els.modelProgressBar.style.width = pct + '%';
      els.modelProgressTrack.setAttribute('aria-valuenow', String(pct));
    }
  }

  function hideModelProgress() {
    const el = els.modelProgress;
    if (!el) return;
    el.hidden = true;
    el.classList.remove('is-loading');
    els.modelProgressBar.style.width = '0%';
    els.modelProgressTrack.setAttribute('aria-valuenow', '0');
  }

  // Processeur audio hors page : il envoie le son par blocs de 2048 échantillons
  // sans jamais perdre de données, même si la page travaille à côté.
  const CAPTURE_WORKLET = `
class VoiceGuardCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 2048;
    this.buffer = new Float32Array(this.size);
    this.filled = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      this.buffer[this.filled++] = channel[i];
      if (this.filled === this.size) {
        const out = this.buffer;
        this.port.postMessage(out, [out.buffer]);
        this.buffer = new Float32Array(this.size);
        this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('voiceguard-capture', VoiceGuardCapture);
`;

  function handleCaptureBlock(input) {
    if (!captureRunning || !vadActive) return;
    const block = input;
    const blockMs = (block.length / captureRate) * 1000;
    let sum = 0;
    for (let i = 0; i < block.length; i++) sum += block[i] * block[i];
    const rms = Math.sqrt(sum / block.length);
    const threshold = Math.max(VOICE_RMS, vadFloor * VOICE_NOISE_FACTOR);
    const voiced = rms > threshold;

    if (vadState === 'idle') {
      if (!voiced) {
        // Silence ou bruit de fond : on apprend le niveau ambiant et on garde
        // juste un court pré-roll pour ne pas couper le début d'un mot.
        vadFloor += (rms - vadFloor) * 0.05;
        vadPre.push(block);
        const maxPre = Math.ceil(SYSTEM_PRE_ROLL_MS / blockMs);
        while (vadPre.length > maxPre) vadPre.shift();
        return;
      }
      vadBlocks = vadPre.concat([block]);
      vadPre = [];
      vadSpeechMs = blockMs;
      vadSilenceMs = 0;
      vadNewMs = blockMs * vadBlocks.length;
      vadState = 'speech';
      return;
    }

    vadBlocks.push(block);
    vadNewMs += blockMs;
    if (voiced) {
      vadSpeechMs += blockMs;
      vadSilenceMs = 0;
    } else {
      vadSilenceMs += blockMs;
    }

    if (vadSpeechMs < SYSTEM_MIN_SPEECH_MS) return;

    // Le moteur est occupé : on attend qu'il soit libre, puis on envoie tout
    // le son accumulé en une seule fois (plus rapide que deux petits appels).
    const busy = transcribing || pendingQueue.length > 0;
    if (busy && vadNewMs < SYSTEM_MAX_NEW_HARD_S * 1000) return;

    // Pause nette : on coupe ici et on jette la fin du silence.
    if (vadSilenceMs >= SYSTEM_PAUSE_MS) {
      const keepSilence = Math.ceil(120 / blockMs);
      const trailing = Math.min(vadBlocks.length, Math.ceil(vadSilenceMs / blockMs));
      const end = vadBlocks.length - Math.max(0, trailing - keepSilence);
      emitSystemWindow(vadBlocks.slice(0, end));
      vadReset();
      return;
    }

    // Parole continue : on attend le cap de 4,5 s.
    if (vadNewMs < SYSTEM_MAX_NEW_S * 1000) return;

    // On coupe au bloc le plus calme de la dernière seconde (entre deux mots).
    const searchBlocks = Math.min(vadBlocks.length, Math.ceil(1000 / blockMs));
    let cutIndex = vadBlocks.length - 1;
    let quietest = Infinity;
    for (let i = vadBlocks.length - searchBlocks; i < vadBlocks.length; i++) {
      const b = vadBlocks[i];
      let s = 0;
      for (let j = 0; j < b.length; j++) s += b[j] * b[j];
      const r = s / b.length;
      if (r < quietest) {
        quietest = r;
        cutIndex = i;
      }
    }
    emitSystemWindow(vadBlocks.slice(0, cutIndex + 1));
    const tail = vadBlocks.slice(cutIndex + 1);
    if (tail.length) {
      vadBlocks = tail;
      vadNewMs = tail.length * blockMs;
      vadSpeechMs = blockMs;
      vadSilenceMs = 0;
    } else {
      vadReset();
    }
  }

  function emitSystemWindow(blocks) {
    if (!blocks.length) return;
    let total = 0;
    for (let i = 0; i < blocks.length; i++) total += blocks[i].length;
    const merged = concatFloat32(blocks, total);
    const at16k = captureRate === 16000 ? merged : resampleLinear(merged, captureRate, 16000);
    enqueueSystemAudio(at16k);
  }

  function enqueueSystemAudio(audio) {
    if (!audio.length) return;
    // La file est transcrite en un seul appel : on colle l'audio bout à bout
    // (il se suit dans le temps) au lieu de perdre du son quand ça parle vite.
    const MAX_JOIN = 16000 * 16;
    const last = pendingQueue[pendingQueue.length - 1];
    if (last && last.length + audio.length <= MAX_JOIN) {
      const merged = new Float32Array(last.length + audio.length);
      merged.set(last, 0);
      merged.set(audio, last.length);
      pendingQueue[pendingQueue.length - 1] = merged;
    } else {
      pendingQueue.push(audio);
    }
    // Cas extrême : on garde au plus ~24 s en attente.
    let total = 0;
    for (let i = 0; i < pendingQueue.length; i++) total += pendingQueue[i].length;
    while (total > 16000 * 24 && pendingQueue.length > 1) {
      total -= pendingQueue[0].length;
      pendingQueue.shift();
    }
    if (listening) pumpSystemQueue();
  }

  async function startSystemAudio(streams) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    try {
      captureCtx = new Ctx({ latencyHint: 'interactive' });
    } catch (err) {
      captureCtx = new Ctx();
    }
    if (captureCtx.state === 'suspended') {
      try { captureCtx.resume(); } catch (err) { /* rien */ }
    }
    captureRate = captureCtx.sampleRate;
    vadReset();
    vadActive = false;
    captureSources = [];
    (streams || []).forEach((stream) => {
      try {
        captureSources.push(captureCtx.createMediaStreamSource(stream));
      } catch (err) {
        console.warn('VoiceGuard — source audio ignorée :', err);
      }
    });
    captureSink = captureCtx.createGain();
    captureSink.gain.value = 0;

    let node = null;
    if (captureCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      const url = URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: 'application/javascript' }));
      try {
        await captureCtx.audioWorklet.addModule(url);
        node = new AudioWorkletNode(captureCtx, 'voiceguard-capture', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
          channelCountMode: 'explicit',
          channelInterpretation: 'speakers'
        });
        node.port.onmessage = (event) => {
          if (!captureRunning || !vadActive) return;
          const data = event.data;
          handleCaptureBlock(data instanceof Float32Array ? data : new Float32Array(data));
        };
      } catch (err) {
        console.warn('VoiceGuard — AudioWorklet indisponible, repli sur ScriptProcessor :', err);
        node = null;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (!node) {
      // Repli : processeur audio de l'ancienne génération.
      node = captureCtx.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = (event) => {
        if (!captureRunning || !vadActive) return;
        const live = event.inputBuffer.getChannelData(0);
        const copy = new Float32Array(live.length);
        copy.set(live);
        handleCaptureBlock(copy);
      };
    }
    captureProcessor = node;
    captureSources.forEach((source) => source.connect(node));
    node.connect(captureSink);
    captureSink.connect(captureCtx.destination);
  }

  function stopSystemAudio() {
    captureRunning = false;
    captureToken += 1;
    transcribing = false;
    pendingQueue = [];
    vadActive = false;
    vadReset();
    hideModelProgress();
    if (captureProcessor) {
      try {
        captureProcessor.onaudioprocess = null;
        if (captureProcessor.port) captureProcessor.port.onmessage = null;
        captureProcessor.disconnect();
      } catch (err) { /* rien */ }
      captureProcessor = null;
    }
    captureSources.forEach((node) => {
      try { node.disconnect(); } catch (err) { /* rien */ }
    });
    captureSources = [];
    if (captureSink) {
      try { captureSink.disconnect(); } catch (err) { /* rien */ }
      captureSink = null;
    }
    if (captureCtx) {
      try { captureCtx.close(); } catch (err) { /* rien */ }
      captureCtx = null;
    }
    captureStreams.forEach((stream) => {
      stream.getTracks().forEach((track) => {
        try { track.stop(); } catch (err) { /* rien */ }
      });
    });
    captureStreams = [];
    displayShares = [];
    if (els.shareMoreBtn) els.shareMoreBtn.hidden = true;
  }

  // Un partage peut s'arrêter tout seul (bouton « Arrêter le partage » du
  // navigateur) : on retire seulement celui-là si un autre reste actif.
  function onDisplayShareEnded(share) {
    displayShares = displayShares.filter((s) => s !== share);
    captureStreams = captureStreams.filter((s) => s !== share.stream);
    if (share.source) {
      captureSources = captureSources.filter((s) => s !== share.source);
      try { share.source.disconnect(); } catch (err) { /* rien */ }
    }
    share.stream.getTracks().forEach((track) => {
      try { track.stop(); } catch (err) { /* rien */ }
    });
    if (!captureRunning && !starting) return;
    if (!displayShares.length) {
      stopListening();
      return;
    }
    updateButtons();
    if (listening) setHint(liveHint());
  }

  // 2e partage : le son du jeu, un vocal Discord, un autre onglet… Tout est
  // mélangé au son du 1er partage (et au micro si le mode le prévoit).
  async function addDisplayShare() {
    if (!captureRunning || displayShares.length === 0 || displayShares.length >= 2) return;
    let extra;
    try {
      extra = await navigator.mediaDevices.getDisplayMedia(DISPLAY_OPTIONS);
    } catch (err) {
      const name = err && err.name;
      if (name !== 'NotAllowedError' && name !== 'AbortError') {
        console.error('VoiceGuard — 2e partage impossible :', err);
        toast("Le navigateur n'a pas pu ajouter ce partage.", 'error');
      }
      return;
    }
    const audioTracks = extra.getAudioTracks();
    extra.getVideoTracks().forEach((track) => {
      try { track.stop(); } catch (err) { /* rien */ }
    });
    if (!audioTracks.length || !captureRunning || !captureCtx || !captureProcessor) {
      extra.getTracks().forEach((track) => {
        try { track.stop(); } catch (err) { /* rien */ }
      });
      if (!audioTracks.length) toast("Aucun son dans ce partage. Recommencez en cochant « Partager l'audio ».", 'warn');
      return;
    }
    const stream = new MediaStream(audioTracks);
    const share = { stream, track: audioTracks[0], source: null };
    try {
      share.source = captureCtx.createMediaStreamSource(stream);
      share.source.connect(captureProcessor);
    } catch (err) {
      console.warn('VoiceGuard — 2e partage ignoré :', err);
      stream.getTracks().forEach((track) => {
        try { track.stop(); } catch (e) { /* rien */ }
      });
      toast("Ce partage n'a pas pu être ajouté au mélange.", 'error');
      return;
    }
    share.track.addEventListener('ended', () => onDisplayShareEnded(share));
    displayShares.push(share);
    captureStreams.push(stream);
    captureSources.push(share.source);
    updateButtons();
    if (listening) {
      setHint(liveHint());
      toast('2e partage ajouté. Les deux sons sont mélangés.', 'ok');
    }
  }

  function concatFloat32(buffers, total) {
    const out = new Float32Array(total);
    let offset = 0;
    buffers.forEach((chunk) => {
      out.set(chunk, offset);
      offset += chunk.length;
    });
    return out;
  }

  function resampleLinear(input, fromRate, toRate) {
    if (fromRate === toRate) return input;
    const ratio = fromRate / toRate;
    const outLength = Math.max(1, Math.round(input.length / ratio));
    const out = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const pos = i * ratio;
      const i0 = Math.floor(pos);
      const i1 = Math.min(input.length - 1, i0 + 1);
      const frac = pos - i0;
      out[i] = input[i0] * (1 - frac) + input[i1] * frac;
    }
    return out;
  }

  function pumpSystemQueue() {
    if (transcribing || !pendingQueue.length || !captureRunning) return;
    const token = captureToken;
    const audio = pendingQueue.shift();
    transcribing = true;

    (async () => {
      try {
        const transcriber = await Whisper.load(settings.capture.model);
        if (!captureRunning || token !== captureToken) return;
        const out = await transcriber(audio, {
          language: Whisper.languageName(settings.language),
          task: 'transcribe'
        });
        if (!captureRunning || token !== captureToken) return;
        const text = out && out.text ? String(out.text).trim() : '';
        if (text) processSystemText(text);
      } catch (err) {
        console.error('VoiceGuard — transcription locale impossible :', err);
        if (captureRunning && token === captureToken) {
          fail('Moteur indisponible', "La transcription s'est arrêtée. Relancez la capture ; au besoin, choisissez le modèle « Ultra rapide » dans Langue et détection.");
        }
      } finally {
        if (token === captureToken) {
          transcribing = false;
          if (captureRunning && pendingQueue.length) pumpSystemQueue();
        }
      }
    })();
  }

  // Chaque fenêtre de son est transcrite une seule fois : le texte s'ajoute
  // simplement à la suite, sans recoller ni deviner des mots déjà vus.
  function processSystemText(text) {
    const clean = String(text)
      .replace(/\*[^*]{1,60}\*/g, ' ')
      .replace(/\[[^\]]{1,60}\]/g, ' ')
      .replace(/\([^)]{1,60}\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return;
    if (WHISPER_NOISE.test(clean)) return;

    preview = null;
    committed = clipCommitted(committed + (committed ? ' ' : '') + clean + ' ');
    renderTranscript();

    if (!compiled.length) return;
    const analysis = Matcher.matches(compiled, clean, settings.detection);
    analysis.matches.forEach((m) => {
      registerDetection({ key: m.key, label: m.label }, Matcher.snippet(clean, analysis.matches, m), 'system');
    });
  }

  function analyzePhrase(raw) {
    const text = String(raw || '').trim();
    if (!text) return;

    if (!compiled.length) {
      preview = text;
      renderTranscript();
      toast("Votre liste est vide : ajoutez d'abord des mots dans « Mots interdits ».", 'warn');
      return;
    }

    const analysis = Matcher.matches(compiled, text, settings.detection);
    preview = text;
    renderTranscript();

    if (!analysis.matches.length) {
      setHint("Phrase test : aucun mot de votre liste détecté.");
      toast("Aucun mot de votre liste dans cette phrase.", 'info');
      return;
    }

    analysis.matches.forEach((m) => {
      registerDetection({ key: m.key, label: m.label }, Matcher.snippet(text, analysis.matches, m), 'test');
    });

    const count = analysis.matches.length;
    setHint(`Phrase test : ${count} détection${count > 1 ? 's' : ''} — voir le journal ci-dessous.`);
  }

  /* ------------------------------------------------------------
     10. Liste de mots (interface)
     ------------------------------------------------------------ */

  function addWords(rawList) {
    const existing = new Set(compiled.map((c) => c.key));
    let added = 0;
    let skipped = 0;

    for (const raw of rawList) {
      if (typeof raw !== 'string') { skipped++; continue; }
      const term = raw.replace(/\s+/g, ' ').trim();
      if (!term || term.length > 100) { skipped++; continue; }
      const info = Matcher.compile(term);
      if (!info) { skipped++; continue; }
      if (existing.has(info.key)) { skipped++; continue; }
      if (settings.words.length >= MAX_WORDS) {
        toast(`Limite de ${MAX_WORDS} mots atteinte. Le reste a été ignoré.`, 'warn');
        break;
      }
      existing.add(info.key);
      settings.words.push(term);
      added++;
    }

    if (added) {
      saveSettings();
      rebuildCompiled();
      renderWords();
      renderTranscript();
    }
    return { added, skipped };
  }

  function removeWord(index) {
    if (index < 0 || index >= settings.words.length) return;
    settings.words.splice(index, 1);
    saveSettings();
    rebuildCompiled();
    renderWords();
    renderTranscript();
  }

  function renderWords() {
    els.wordCount.textContent = String(settings.words.length);
    els.wordList.textContent = '';

    if (!settings.words.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = "Aucun mot pour l'instant. Ajoutez-en un ou chargez une liste prête.";
      els.wordList.appendChild(empty);
      updateIdleHint();
      return;
    }

    settings.words.forEach((term, index) => {
      const chip = document.createElement('span');
      chip.className = 'word-chip';

      const label = document.createElement('span');
      label.className = 'word-label';
      label.textContent = term;

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'word-remove';
      remove.setAttribute('aria-label', `Supprimer « ${term} »`);
      remove.title = 'Supprimer';
      remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#i-x"></use></svg>';
      remove.addEventListener('click', () => removeWord(index));

      chip.append(label, remove);
      els.wordList.appendChild(chip);
    });

    updateIdleHint();
  }

  function exportWords() {
    if (!settings.words.length) {
      toast("La liste est vide : rien à exporter.", 'warn');
      return;
    }
    const payload = {
      app: 'VoiceGuard',
      version: 2,
      exportedAt: new Date().toISOString(),
      words: settings.words
    };
    downloadFile(JSON.stringify(payload, null, 2), `voiceguard-mots-${stamp()}.json`, 'application/json');
    toast(`${settings.words.length} mot${settings.words.length > 1 ? 's' : ''} exporté${settings.words.length > 1 ? 's' : ''}.`, 'ok');
  }

  async function importWordsFile(file) {
    if (!file) return;
    if (file.size > 1024 * 1024) {
      toast("Fichier trop lourd (1 Mo maximum).", 'error');
      return;
    }
    try {
      const text = await file.text();
      const trimmed = text.trim();
      let candidates = [];

      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        const data = JSON.parse(trimmed);
        if (Array.isArray(data)) candidates = data;
        else if (data && Array.isArray(data.words)) candidates = data.words;
        else candidates = [];
      } else {
        candidates = trimmed.split(/[\n,;]+/);
      }

      candidates = candidates.filter((c) => typeof c === 'string');
      if (!candidates.length) {
        toast("Aucun mot trouvé dans ce fichier.", 'warn');
        return;
      }

      const { added, skipped } = addWords(candidates);
      if (added === 0) {
        toast("Aucun nouveau mot : tout est déjà dans la liste ou ignoré.", 'warn');
      } else {
        toast(`${added} mot${added > 1 ? 's' : ''} importé${added > 1 ? 's' : ''}${skipped ? ` · ${skipped} ignoré${skipped > 1 ? 's' : ''}` : ''}.`, 'ok');
      }
    } catch (err) {
      console.error('VoiceGuard — import impossible :', err);
      toast("Impossible de lire ce fichier. Attendu : un .json ou un texte avec un mot par ligne.", 'error');
    }
  }

  function exportJournal() {
    if (!journal.length) {
      toast("Le journal est vide : rien à exporter.", 'warn');
      return;
    }
    const lines = [['Date', 'Heure', 'Terme', 'Source', 'Contexte'].join(';')];
    journal.slice().reverse().forEach((entry) => {
      const d = new Date(entry.t);
      lines.push([
        d.toLocaleDateString('fr-FR'),
        d.toLocaleTimeString('fr-FR'),
        entry.term,
        entry.source === 'test' ? 'test' : (entry.source === 'system' ? 'ordinateur' : 'micro'),
        entry.snippet
      ].map(csvCell).join(';'));
    });
    downloadFile('\uFEFF' + lines.join('\r\n'), `voiceguard-journal-${stamp()}.csv`, 'text/csv;charset=utf-8');
    toast("Journal exporté en CSV.", 'ok');
  }

  /* ------------------------------------------------------------
     11. Réglages et thème
     ------------------------------------------------------------ */

  function saveSettings() {
    saveJSON(KEYS.settings, settings);
  }

  const themeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;

  function effectiveTheme() {
    const pref = settings.display.theme;
    if (pref === 'dark' || pref === 'light') return pref;
    return themeMedia && themeMedia.matches ? 'light' : 'dark';
  }

  function applyTheme() {
    const theme = effectiveTheme();
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b0c0f' : '#f3efe6');
    els.themeIcon.setAttribute('href', theme === 'dark' ? '#i-sun' : '#i-moon');
    const label = theme === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre';
    els.themeBtn.setAttribute('aria-label', label);
    els.themeBtn.title = label;
  }

  function syncControls() {
    els.language.value = settings.language;
    els.whisperModel.value = settings.capture.model;
    els.pluralsToggle.checked = !!settings.detection.plurals;
    els.fuzzyToggle.checked = !!settings.detection.fuzzy;
    els.censorTranscript.checked = !!settings.display.censorTranscript;

    els.soundEnabled.checked = !!settings.alert.sound;
    els.vibrateEnabled.checked = !!settings.alert.vibrate;
    els.flashEnabled.checked = !!settings.alert.flash;
    els.volume.value = settings.alert.volume;
    els.volumeValue.textContent = settings.alert.volume + ' %';
    els.duration.value = settings.alert.duration;
    els.durationValue.textContent = settings.alert.duration + ' ms';
    els.frequency.value = settings.alert.frequency;
    els.frequencyValue.textContent = settings.alert.frequency + ' Hz';
    els.wave.value = settings.alert.wave;
    els.pattern.value = settings.alert.pattern;
  }

  function bindRange(input, output, key, format) {
    input.value = settings.alert[key];
    output.textContent = format(settings.alert[key]);
    input.addEventListener('input', () => {
      const value = Number(input.value);
      if (!Number.isFinite(value)) return;
      settings.alert[key] = value;
      output.textContent = format(value);
      saveSettings();
    });
  }

  /* ------------------------------------------------------------
     12. Support du navigateur
     ------------------------------------------------------------ */

  function detectSupport() {
    const proto = location.protocol;
    const localHosts = ['localhost', '127.0.0.1', '[::1]'];
    const secure = window.isSecureContext !== false && (proto === 'https:' || proto === 'file:' || localHosts.includes(location.hostname));
    const md = navigator.mediaDevices;
    return {
      sr: !!SR,
      secure,
      display: !!(md && typeof md.getDisplayMedia === 'function'),
      mic: !!(md && typeof md.getUserMedia === 'function'),
      audio: !!(window.AudioContext || window.webkitAudioContext)
    };
  }

  function renderSupport() {
    // Message affiché uniquement quand la surveillance n'est pas possible.
    if (canListen) {
      els.compatBanner.hidden = true;
      return;
    }
    els.compatBanner.hidden = false;
    els.compatBanner.textContent = supportHint();
  }

  /* ------------------------------------------------------------
     13. Liaisons d'événements et démarrage
     ------------------------------------------------------------ */

  function bindEvents() {
    els.themeBtn.addEventListener('click', () => {
      settings.display.theme = effectiveTheme() === 'dark' ? 'light' : 'dark';
      saveSettings();
      applyTheme();
    });
    if (themeMedia) {
      const onScheme = () => { if (settings.display.theme === 'auto') applyTheme(); };
      if (themeMedia.addEventListener) themeMedia.addEventListener('change', onScheme);
      else if (themeMedia.addListener) themeMedia.addListener(onScheme);
    }

    els.startBtn.addEventListener('click', startListening);
    els.stopBtn.addEventListener('click', stopListening);
    if (els.shareMoreBtn) els.shareMoreBtn.addEventListener('click', addDisplayShare);

    $$('.source-btn').forEach((btn) => {
      btn.addEventListener('click', () => setSource(btn.getAttribute('data-source')));
    });
    if (els.whisperModel) {
      els.whisperModel.addEventListener('change', () => {
        const picked = els.whisperModel.value;
        settings.capture.model = (picked === 'base' || picked === 'small') ? picked : 'tiny';
        saveSettings();
      });
    }
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && (listening || starting)) stopListening();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && listening && !wakeLock) acquireWakeLock();
    });

    els.addForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const parts = els.wordInput.value.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
      if (!parts.length) {
        els.wordInput.focus();
        return;
      }
      const { added } = addWords(parts);
      if (added === 0) {
        toast(parts.length === 1 ? "Ce mot est déjà dans la liste (ou il est ignoré)." : "Aucun mot ajouté : doublons ou termes ignorés.", 'warn');
      } else {
        els.wordInput.value = '';
        if (added > 1) toast(`${added} mots ajoutés.`, 'ok');
      }
      els.wordInput.focus();
    });

    $$('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-preset');
        const list = PRESETS[key] || [];
        const { added, skipped } = addWords(list);
        if (added === 0) toast("Tous ces mots sont déjà dans la liste.", 'warn');
        else toast(`${added} mot${added > 1 ? 's' : ''} ajouté${added > 1 ? 's' : ''}${skipped ? ` · ${skipped} déjà présent${skipped > 1 ? 's' : ''}` : ''}.`, 'ok');
      });
    });

    els.importBtn.addEventListener('click', () => els.importFile.click());
    els.importFile.addEventListener('change', () => {
      importWordsFile(els.importFile.files && els.importFile.files[0]);
      els.importFile.value = '';
    });
    els.exportBtn.addEventListener('click', exportWords);

    els.clearWordsBtn.addEventListener('click', () => {
      if (!settings.words.length) {
        toast("La liste est déjà vide.", 'info');
        return;
      }
      if (!window.confirm(`Supprimer les ${settings.words.length} mots de la liste ?`)) return;
      settings.words = [];
      saveSettings();
      rebuildCompiled();
      renderWords();
      renderTranscript();
      toast("Liste vidée.", 'ok');
    });

    els.soundEnabled.addEventListener('change', () => {
      settings.alert.sound = els.soundEnabled.checked;
      saveSettings();
    });
    els.vibrateEnabled.addEventListener('change', () => {
      settings.alert.vibrate = els.vibrateEnabled.checked;
      saveSettings();
    });
    els.flashEnabled.addEventListener('change', () => {
      settings.alert.flash = els.flashEnabled.checked;
      saveSettings();
    });
    bindRange(els.volume, els.volumeValue, 'volume', (v) => v + ' %');
    bindRange(els.duration, els.durationValue, 'duration', (v) => v + ' ms');
    bindRange(els.frequency, els.frequencyValue, 'frequency', (v) => v + ' Hz');
    els.wave.addEventListener('change', () => {
      settings.alert.wave = els.wave.value;
      saveSettings();
    });
    els.pattern.addEventListener('change', () => {
      settings.alert.pattern = els.pattern.value;
      saveSettings();
    });
    els.testSoundBtn.addEventListener('click', () => {
      if (!Sound.context()) {
        toast("Audio Web indisponible dans ce navigateur : le bip ne peut pas être joué.", 'error');
        return;
      }
      Sound.play(settings.alert);
    });

    els.language.addEventListener('change', () => {
      settings.language = els.language.value;
      saveSettings();
      if (listening && activeSource === 'mic' && recognition) {
        recognition.lang = settings.language;
        setStatus('Changement de langue…', 'starting');
        try { recognition.stop(); } catch (err) { /* rien */ }
      }
    });
    els.pluralsToggle.addEventListener('change', () => {
      settings.detection.plurals = els.pluralsToggle.checked;
      saveSettings();
      renderTranscript();
    });
    els.fuzzyToggle.addEventListener('change', () => {
      settings.detection.fuzzy = els.fuzzyToggle.checked;
      saveSettings();
      renderTranscript();
    });
    els.censorTranscript.addEventListener('change', () => {
      settings.display.censorTranscript = els.censorTranscript.checked;
      saveSettings();
      renderTranscript();
    });
    els.resetSettingsBtn.addEventListener('click', () => {
      if (!window.confirm('Réinitialiser tous les réglages (alerte, détection, affichage) ? La liste de mots est conservée.')) return;
      const words = settings.words.slice();
      settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
      settings.words = words;
      saveSettings();
      syncControls();
      applyTheme();
      rebuildCompiled();
      renderSource();
      canListen = canUseSource(settings.capture.source);
      renderSupport();
      renderWords();
      renderTranscript();
      updateButtons();
      toast("Réglages réinitialisés.", 'ok');
    });

    els.testForm.addEventListener('submit', (event) => {
      event.preventDefault();
      analyzePhrase(els.testInput.value);
      els.testInput.select();
    });

    els.exportLogBtn.addEventListener('click', exportJournal);
    els.clearLogBtn.addEventListener('click', () => {
      if (!journal.length) {
        toast("Le journal est déjà vide.", 'info');
        return;
      }
      if (!window.confirm("Vider le journal des détections ? Les statistiques globales sont conservées.")) return;
      journal = [];
      saveJSON(KEYS.journal, journal);
      renderJournal();
      toast("Journal vidé.", 'ok');
    });

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstall = event;
      els.installBtn.hidden = false;
    });
    els.installBtn.addEventListener('click', async () => {
      if (!deferredInstall) return;
      deferredInstall.prompt();
      try { await deferredInstall.userChoice; } catch (err) { /* rien */ }
      deferredInstall = null;
      els.installBtn.hidden = true;
    });
    window.addEventListener('appinstalled', () => {
      els.installBtn.hidden = true;
      deferredInstall = null;
    });
  }

  function init() {
    saveSettings();
    support = detectSupport();
    refreshSupport();

    rebuildCompiled();
    syncControls();
    renderSource();
    renderWords();
    renderJournal();
    applyTheme();
    bindEvents();

    setStatus('En attente', 'idle');
    setHint(idleHint());
    updateButtons();
    renderTranscript();

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch((err) => {
          console.warn('VoiceGuard — service worker non enregistré :', err);
        });
      });
    }
  }

  init();
})();
