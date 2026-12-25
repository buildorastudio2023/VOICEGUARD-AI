/* ============================================================
   VoiceGuard v2.0 — Buildora Studio
   Modération audio dans le navigateur.
   Aucune donnée ne part : liste, alertes, journal restent locaux.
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
    display: { censorTranscript: true, theme: 'auto' }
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
    startBtn: $('#startBtn'),
    startIcon: $('#startIcon'),
    startLabel: $('#startLabel'),
    stopBtn: $('#stopBtn'),
    statusPill: $('#statusPill'),
    statusText: $('#statusText'),
    monitorHint: $('#monitorHint'),
    micState: $('#micState'),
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
    pluralsToggle: $('#pluralsToggle'),
    fuzzyToggle: $('#fuzzyToggle'),
    resetSettingsBtn: $('#resetSettingsBtn'),
    statSession: $('#statSession'),
    statTotal: $('#statTotal'),
    statTop: $('#statTop'),
    logList: $('#logList'),
    exportLogBtn: $('#exportLogBtn'),
    clearLogBtn: $('#clearLogBtn'),
    compatVerdict: $('#compatVerdict'),
    compatGrid: $('#compatGrid'),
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
    ['detection', 'alert', 'display'].forEach((group) => {
      const src = saved[group];
      if (!src || typeof src !== 'object') return;
      Object.keys(out[group]).forEach((key) => {
        if (typeof src[key] === typeof out[group][key]) out[group][key] = src[key];
      });
    });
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

    // Texte replié + table de correspondance vers les caractères d'origine.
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

    // Retourne les correspondances non chevauchantes, groupées par terme.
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
  let caps = null;
  let canListen = false;

  // Reconnaissance vocale
  let recognition = null;
  let listening = false;
  let starting = false;
  let restartTimer = 0;
  let backoff = 600;
  let netFails = 0;
  let meterStream = null;
  let wakeLock = null;
  const records = new Map();

  // Transcription
  let committed = '';
  let sessionFinal = '';
  let sessionInterim = '';
  let preview = null;

  let deferredInstall = null;

  /* ------------------------------------------------------------
     4. Son et niveau micro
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

  const Meter = (() => {
    const canvas = $('#scope');
    const g = canvas.getContext('2d');
    let analyser = null;
    let source = null;
    let data = null;
    let raf = 0;

    function cssVar(name, fallback) {
      const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fallback;
    }

    function fit() {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round((rect.width || 300) * dpr));
      const h = Math.max(1, Math.round((rect.height || 82) * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      return { w, h, dpr };
    }

    function drawIdle() {
      const { w, h, dpr } = fit();
      g.clearRect(0, 0, w, h);
      g.strokeStyle = cssVar('--line-strong', '#333');
      g.lineWidth = dpr;
      g.setLineDash([4 * dpr, 6 * dpr]);
      g.beginPath();
      g.moveTo(0, h / 2);
      g.lineTo(w, h / 2);
      g.stroke();
      g.setLineDash([]);
    }

    function drawLive() {
      if (!analyser) return;
      raf = requestAnimationFrame(drawLive);

      const { w, h, dpr } = fit();
      g.clearRect(0, 0, w, h);

      g.strokeStyle = cssVar('--line', 'rgba(255,255,255,.08)');
      g.lineWidth = dpr;
      g.beginPath();
      g.moveTo(0, h / 2);
      g.lineTo(w, h / 2);
      g.stroke();

      analyser.getByteTimeDomainData(data);
      g.strokeStyle = cssVar('--accent', '#ff6b3d');
      g.lineWidth = 2 * dpr;
      g.lineJoin = 'round';
      g.lineCap = 'round';
      g.beginPath();
      const step = w / (data.length - 1);
      const amp = h * 0.42;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        const x = i * step;
        const y = h / 2 - v * amp;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.stroke();
    }

    function start(stream) {
      stop(false);
      const ac = Sound.context();
      if (!ac) return false;
      try {
        source = ac.createMediaStreamSource(stream);
        analyser = ac.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.65;
        data = new Uint8Array(analyser.fftSize);
        source.connect(analyser);
        raf = requestAnimationFrame(drawLive);
        return true;
      } catch (err) {
        console.warn('VoiceGuard — niveau micro indisponible :', err);
        analyser = null;
        data = null;
        try { if (source) source.disconnect(); } catch (e) { /* rien */ }
        source = null;
        return false;
      }
    }

    function stop(redraw = true) {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      if (source) {
        try { source.disconnect(); } catch (err) { /* rien */ }
        source = null;
      }
      analyser = null;
      data = null;
      if (redraw) drawIdle();
    }

    window.addEventListener('resize', () => { if (!analyser) drawIdle(); });

    return { start, stop, drawIdle };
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

  const TRANSCRIPT_PLACEHOLDER = "La transcription s'affiche ici pendant la surveillance. Le champ ci-dessous permet de tester une phrase sans micro.";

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
      source: source === 'test' ? 'test' : 'micro'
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
    if (entry.source === 'test') {
      const src = document.createElement('span');
      src.className = 'log-source';
      src.textContent = 'test';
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
      empty.textContent = "Aucune détection pour l'instant. Lancez la surveillance ou testez une phrase pour voir le journal se remplir.";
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

  function compatHint() {
    if (!caps.secure) return "Cette page doit être servie en HTTPS (ou sur localhost) pour accéder au microphone.";
    if (!caps.sr) return "Ce navigateur ne fournit pas la reconnaissance vocale (c'est le cas de Firefox et de Safari sur iPhone). Utilisez Chrome ou Edge sur ordinateur, ou Chrome sur Android. Le champ « Tester une phrase » fonctionne partout.";
    return "L'accès au microphone n'est pas disponible dans ce navigateur. Le champ « Tester une phrase » reste utilisable.";
  }

  function liveHint() {
    return "Détection en cours. Le journal se remplit à chaque mot repéré. Échap arrête la surveillance.";
  }

  function idleHint() {
    if (!canListen) return compatHint();
    if (!settings.words.length) return "Votre liste est vide : ajoutez des mots dans l'onglet « Mots » pour que la surveillance détecte quelque chose.";
    const n = settings.words.length;
    return `${n} mot${n > 1 ? 's' : ''} dans la liste. Appuyez sur Démarrer, autorisez le micro, et laissez tourner.`;
  }

  function updateIdleHint() {
    if (!listening && !starting) setHint(idleHint());
  }

  function updateButtons() {
    const busy = starting || listening;
    els.startBtn.disabled = !canListen || busy;
    els.stopBtn.disabled = !busy;

    if (!canListen) {
      els.startLabel.textContent = 'Surveillance indisponible';
      els.startIcon.setAttribute('href', '#i-play');
    } else if (starting) {
      els.startLabel.textContent = 'Démarrage…';
      els.startIcon.setAttribute('href', '#i-play');
    } else if (listening) {
      els.startLabel.textContent = 'Surveillance active';
      els.startIcon.setAttribute('href', '#i-check');
    } else {
      els.startLabel.textContent = 'Démarrer la surveillance';
      els.startIcon.setAttribute('href', '#i-play');
    }
  }

  /* ------------------------------------------------------------
     9. Micro, wake lock, reconnaissance vocale
     ------------------------------------------------------------ */

  function clearRestart() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = 0;
    }
  }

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

  function releaseMeter() {
    Meter.stop();
    if (meterStream) {
      meterStream.getTracks().forEach((track) => {
        try { track.stop(); } catch (err) { /* rien */ }
      });
      meterStream = null;
    }
    els.micState.textContent = 'inactif';
  }

  function cleanupCapture() {
    releaseMeter();
    releaseWakeLock();
  }

  function fail(status, hint) {
    listening = false;
    starting = false;
    clearRestart();
    if (recognition) {
      try { recognition.abort(); } catch (err) { /* rien */ }
    }
    cleanupCapture();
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
      backoff = 600;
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
      fail('Micro refusé', "L'accès au microphone a été refusé. Autorisez-le dans les réglages du site (icône à gauche de l'adresse), puis relancez la surveillance.");
      return;
    }

    if (err === 'language-not-supported') {
      fail('Langue non prise en charge', "Ce navigateur ne reconnaît pas la langue choisie. Choisissez « Français (France) » dans l'onglet Réglages, puis relancez.");
      return;
    }

    if (err === 'audio-capture') {
      if (meterStream) {
        // Le flux de niveau occupe peut-être le micro : on le libère et on réessaie.
        releaseMeter();
        setHint("Le niveau micro n'est pas disponible pendant la surveillance, mais la détection continue.");
        return;
      }
      fail('Micro indisponible', "La reconnaissance n'arrive pas à lire le microphone. Fermez les autres onglets ou applications qui l'utilisent, puis réessayez.");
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
        scheduleRestart(1000);
      }
    }, delay);
  }

  async function startListening() {
    if (listening || starting) return;
    if (!canListen) {
      setHint(compatHint());
      updateButtons();
      return;
    }

    starting = true;
    setStatus('Initialisation…', 'starting');
    setHint("Demande d'accès au microphone…");
    updateButtons();

    try {
      if (!settings.words.length) {
        toast("Votre liste est vide : la surveillance démarre, mais rien ne sera détecté.", 'warn');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true }
      });
      meterStream = stream;

      if (!recognition) buildRecognition();
      recognition.lang = settings.language;

      Sound.context();
      const meterOk = Meter.start(stream);
      els.micState.textContent = meterOk ? 'actif' : 'indisponible';

      listening = true;
      starting = false;
      netFails = 0;
      backoff = 600;
      records.clear();
      committed = '';
      sessionFinal = '';
      sessionInterim = '';
      preview = null;
      renderTranscript();

      await acquireWakeLock();

      try {
        recognition.start();
      } catch (err) {
        if (!/already started/i.test(String(err && err.message))) throw err;
      }
      setHint(liveHint());
    } catch (err) {
      starting = false;
      listening = false;
      clearRestart();
      cleanupCapture();
      const name = err && err.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setStatus('Micro refusé', 'error');
        setHint("L'accès au microphone a été refusé. Autorisez-le dans les réglages du site (icône à gauche de l'adresse), puis relancez la surveillance.");
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        setStatus('Aucun micro', 'error');
        setHint("Aucun microphone détecté. Branchez-en un, vérifiez qu'il n'est pas coupé, puis réessayez.");
      } else {
        console.error('VoiceGuard — démarrage impossible :', err);
        setStatus('Démarrage impossible', 'error');
        setHint("Le démarrage a échoué. Consultez la console du navigateur pour le détail, vérifiez la connexion, puis réessayez.");
      }
      updateButtons();
    }
  }

  function stopListening() {
    if (!listening && !starting) return;
    listening = false;
    starting = false;
    clearRestart();
    if (recognition) {
      try { recognition.stop(); } catch (err) { /* rien */ }
    }
    cleanupCapture();
    committed = clipCommitted(committed + sessionFinal);
    sessionFinal = '';
    sessionInterim = '';
    renderTranscript();
    setStatus('Surveillance arrêtée', 'idle');
    setHint(idleHint());
    updateButtons();
  }

  function analyzePhrase(raw) {
    const text = String(raw || '').trim();
    if (!text) return;

    if (!compiled.length) {
      preview = text;
      renderTranscript();
      toast("Votre liste est vide : ajoutez d'abord des mots dans l'onglet « Mots ».", 'warn');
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
        entry.source === 'test' ? 'test' : 'micro',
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
    if (!Meter.running) Meter.drawIdle();
  }

  function syncControls() {
    els.language.value = settings.language;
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
     12. Compatibilité
     ------------------------------------------------------------ */

  function detectCaps() {
    let storage = false;
    try {
      localStorage.setItem('voiceguard.test', '1');
      localStorage.removeItem('voiceguard.test');
      storage = true;
    } catch (err) {
      storage = false;
    }
    const md = navigator.mediaDevices;
    const proto = location.protocol;
    const localHosts = ['localhost', '127.0.0.1', '[::1]'];
    return {
      sr: !!SR,
      mic: !!(md && md.getUserMedia),
      audio: !!(window.AudioContext || window.webkitAudioContext),
      secure: window.isSecureContext !== false && (proto === 'https:' || proto === 'file:' || localHosts.includes(location.hostname)),
      storage,
      vibrate: 'vibrate' in navigator,
      wakeLock: 'wakeLock' in navigator,
      sw: 'serviceWorker' in navigator
    };
  }

  function renderCompat() {
    const pwaReady = !!(caps.sw && location.protocol === 'https:');
    const rows = [
      { ok: caps.sr, label: 'Reconnaissance vocale', detail: caps.sr ? 'API SpeechRecognition disponible' : 'API absente sur ce navigateur' },
      { ok: caps.mic, label: 'Accès microphone', detail: caps.mic ? 'getUserMedia disponible' : "Pas d'accès micro en JavaScript" },
      { ok: caps.audio, label: 'Audio Web', detail: caps.audio ? 'Alertes sonores prêtes' : 'Aucun bip possible' },
      { ok: caps.secure, label: 'Contexte sécurisé', detail: caps.secure ? 'HTTPS, localhost ou fichier local' : 'Ouvrez la page en HTTPS' },
      { ok: caps.storage, label: 'Sauvegarde locale', detail: caps.storage ? 'Liste, réglages et journal conservés' : 'Le navigateur bloque le stockage local' },
      { ok: caps.vibrate, label: 'Vibration', detail: caps.vibrate ? 'Retour haptique disponible' : 'Réservé aux mobiles compatibles' },
      { ok: caps.wakeLock, label: "Maintien de l'écran", detail: caps.wakeLock ? "L'écran reste allumé pendant la surveillance" : 'Non disponible sur ce navigateur' },
      { ok: pwaReady, label: 'Installation (PWA)', detail: pwaReady ? 'Installable depuis le navigateur' : 'Active une fois le site en ligne (HTTPS)' }
    ];

    els.compatGrid.textContent = '';
    rows.forEach((row) => {
      const li = document.createElement('li');
      li.className = 'compat-item ' + (row.ok ? 'ok' : 'off');

      const dot = document.createElement('span');
      dot.className = 'compat-dot';

      const wrap = document.createElement('div');
      wrap.className = 'compat-text';
      const strong = document.createElement('strong');
      strong.textContent = row.label;
      const span = document.createElement('span');
      span.textContent = row.detail;
      wrap.append(strong, span);

      li.append(dot, wrap);
      els.compatGrid.appendChild(li);
    });

    els.compatVerdict.className = 'verdict';
    if (canListen) {
      els.compatVerdict.classList.add('ok');
      els.compatVerdict.textContent = 'Surveillance disponible';
    } else {
      els.compatVerdict.classList.add('off');
      els.compatVerdict.textContent = caps.sr ? 'Micro ou HTTPS manquant' : 'Mode test seulement';
    }
  }

  /* ------------------------------------------------------------
     13. Onglets
     ------------------------------------------------------------ */

  function initTabs() {
    const tabs = $$('.tab');
    function select(tab) {
      tabs.forEach((t) => {
        const on = t === tab;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
        const panel = document.getElementById(t.getAttribute('aria-controls'));
        if (panel) panel.hidden = !on;
      });
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => select(tab));
      tab.addEventListener('keydown', (event) => {
        let next = null;
        if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length];
        else if (event.key === 'ArrowLeft') next = tabs[(index - 1 + tabs.length) % tabs.length];
        else if (event.key === 'Home') next = tabs[0];
        else if (event.key === 'End') next = tabs[tabs.length - 1];
        if (next) {
          event.preventDefault();
          select(next);
          next.focus();
        }
      });
    });
  }

  /* ------------------------------------------------------------
     14. Liaisons d'événements et démarrage
     ------------------------------------------------------------ */

  function bindEvents() {
    // Thème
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

    // Surveillance
    els.startBtn.addEventListener('click', startListening);
    els.stopBtn.addEventListener('click', stopListening);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && (listening || starting)) stopListening();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && listening && !wakeLock) acquireWakeLock();
    });

    // Mots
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

    // Alerte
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

    // Réglages
    els.language.addEventListener('change', () => {
      settings.language = els.language.value;
      saveSettings();
      if (listening && recognition) {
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
      renderWords();
      renderTranscript();
      toast("Réglages réinitialisés.", 'ok');
    });

    // Transcription test
    els.testForm.addEventListener('submit', (event) => {
      event.preventDefault();
      analyzePhrase(els.testInput.value);
      els.testInput.select();
    });

    // Journal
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

    // Installation PWA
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
    caps = detectCaps();
    canListen = !!(caps.sr && caps.mic && caps.secure);

    rebuildCompiled();
    syncControls();
    renderWords();
    renderJournal();
    renderCompat();
    initTabs();
    applyTheme();
    bindEvents();

    setStatus('En attente', 'idle');
    setHint(idleHint());
    updateButtons();
    renderTranscript();
    Meter.drawIdle();

    if (caps.sw && location.protocol === 'https:') {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch((err) => {
          console.warn('VoiceGuard — service worker non enregistré :', err);
        });
      });
    }
  }

  init();
})();
