/*
 * Cube Ninja — PewPlay original.
 * Cubes are tossed up from the dojo floor; a fast swipe slices them,
 * a slow drag only nudges them. Tempo prisms slow time, iron cubes
 * take three fast hits, golden cubes pay 50 and black ember cubes
 * (marked with an X) must be left to fall. Three modes: Classic
 * (3 lives), Zen (endless, misses cost points) and Sprint (60 s).
 * Warm dojo look (shoji paper, tatami, vermilion sun), zero bars:
 * mode panel top-left, big scoreboard top-centre, red fullscreen
 * top-right also in the menu. Direct swipe: no touch buttons.
 * All graphics and sounds are generated in code; nothing is loaded.
 * Copyright (c) 2026 PewPlay · MIT License
 */
(function () {
  'use strict';

  var W = 1000, H = 650;   // logical arena; taller on portrait screens (see resize)
  var GRAV = 980;
  var SLICE_SPEED = 620;           // logical px/s: at/above = slice, below = nudge
  var MODES = {
    classic: { label: 'Classic', lives: 3, time: 0 },
    zen:     { label: 'Zen',     lives: 0, time: 0 },
    sprint:  { label: 'Sprint',  lives: 0, time: 60 }
  };
  // colour + symbol pairs: colour is never the only clue
  var KINDS = [
    { fill: '#2fa8a0', dark: '#1d7a72', symbol: 'dot' },
    { fill: '#f08a2e', dark: '#b3541e', symbol: 'triangle' },
    { fill: '#b03a5b', dark: '#74233c', symbol: 'ring' },
    { fill: '#7bd88a', dark: '#2e7d46', symbol: 'stripes' },
    { fill: '#ff5a7a', dark: '#b02a4a', symbol: 'diamond' },
    { fill: '#5aa9ff', dark: '#2456a8', symbol: 'cross' }
  ];

  function $(id) { return document.getElementById(id); }
  var canvas = $('game'), ctx = canvas.getContext('2d');
  var els = {
    start: $('start'), overlay: $('overlay'),
    hudMode: $('hud-mode'), hudModeName: $('hud-mode-name'), hudModeSub: $('hud-mode-sub'),
    scoreboard: $('scoreboard'), hint: $('hint'),
    score: $('stat-score'), modeLabel: $('stat-mode-label'), modeVal: $('stat-mode'),
    slowWrap: $('slow-wrap'), slowBar: $('slow-bar'), banner: $('banner'),
    live: $('live'), record: $('record'),
    ovTitle: $('ov-title'), ovText: $('ov-text'),
    ovPrimary: $('ov-primary'), ovSecondary: $('ov-secondary'), ovTertiary: $('ov-tertiary'),
    btnSound: $('btn-sound'), btnPause: $('btn-pause'), btnEnd: $('btn-end'),
    btnFs: $('btn-fullscreen')
  };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- storage ---------- */
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('cube-ninja:' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('cube-ninja:' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };

  /* ---------- state ---------- */
  var mode = MODES[store.get('mode', 'classic')] ? store.get('mode', 'classic') : 'classic';
  var muted = !!store.get('muted', false);
  var phase = 'menu';              // menu | playing | paused | over
  var score = 0, lives = 3, timeLeft = 0, sliced = 0, missed = 0, dodged = 0;
  var nudges = 0, strokes = 0, bestCombo = 0, wave = 1;
  var cubes = [], frags = [], sparks = [], floats = [], trail = [];
  var spawnIn = 0.6, slowLeft = 0, slowTotal = 0, shake = 0, flash = 0, elapsed = 0;
  var strokeCount = 0, strokeActive = false, pointerDown = false, lastPointer = null, lastPointerT = 0;
  var blade = { x: W / 2, y: H / 2, keys: {}, cutting: false, shown: false };
  var rng = Math.random;
  var nextId = 1;
  var view = { w: 0, h: 0, scale: 1, ox: 0, oy: 0 };

  function seedRng(seed) {
    var a = (seed >>> 0) || 1;
    rng = function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function rand(a, b) { return a + rng() * (b - a); }
  function best(m) { return store.get('best-' + m, 0) | 0; }
  function announce(msg) { els.live.textContent = msg; }
  var bannerTimer = 0;
  function banner(msg) {
    els.banner.textContent = msg;
    els.banner.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { els.banner.classList.remove('show'); }, 1300);
  }

  /* ---------- audio (all synthesized) ---------- */
  var AC = null;
  function audio() {
    if (muted) return null;
    try {
      if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      return AC;
    } catch (e) { return null; }
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    var ac = audio(); if (!ac) return;
    var t = ac.currentTime + (delay || 0);
    var o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.12, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, freq) {
    var ac = audio(); if (!ac) return;
    var n = Math.floor(ac.sampleRate * dur);
    var buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 1800; f.Q.value = 0.8;
    var g = ac.createGain(); g.gain.value = vol || 0.1;
    src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
  }
  var sfx = {
    slice: function (combo) { noise(0.09, 0.12, 2200 + combo * 250); tone(520 + combo * 60, 0.1, 'triangle', 0.1, 180); },
    nudge: function () { tone(190, 0.09, 'sine', 0.07, 120); },
    iron: function () { tone(1180, 0.16, 'square', 0.045, 900); noise(0.05, 0.06, 3400); },
    prism: function () { [660, 880, 1320].forEach(function (f, i) { tone(f, 0.28, 'sine', 0.09, null, i * 0.07); }); },
    golden: function () { [1046, 1568].forEach(function (f, i) { tone(f, 0.2, 'triangle', 0.11, null, i * 0.06); }); },
    ember: function () { tone(140, 0.35, 'sawtooth', 0.13, 60); noise(0.25, 0.14, 500); },
    miss: function () { tone(150, 0.22, 'sine', 0.11, 70); },
    combo: function (n) { tone(700 + n * 70, 0.18, 'triangle', 0.11, 1100 + n * 70); },
    over: function () { [440, 349, 262].forEach(function (f, i) { tone(f, 0.3, 'triangle', 0.1, null, i * 0.16); }); }
  };

  /* ---------- cubes ---------- */
  function spawn(type, x, y, vx, vy) {
    type = type || pickType();
    var kind = KINDS[Math.floor(rng() * KINDS.length)];
    var c = {
      id: nextId++, type: type, kind: kind,
      x: x != null ? x : rand(100, W - 100),
      y: y != null ? y : H + 60,
      vx: vx != null ? vx : 0, vy: vy != null ? vy : 0,
      r: type === 'iron' ? 60 : type === 'golden' ? 45 : 52,
      rot: rand(0, Math.PI * 2), vr: rand(-2.4, 2.4),
      hp: type === 'iron' ? 3 : 1, nudgeAt: -9, born: elapsed
    };
    if (vx == null) c.vx = (W / 2 - c.x) * rand(0.05, 0.28) + rand(-60, 60);
    if (vy == null) c.vy = -rand(830, 1040) * Math.sqrt(H / 650) * (1 + Math.min(0.16, wave * 0.012));
    cubes.push(c);
    return c;
  }
  function pickType() {
    var roll = rng();
    if (sliced >= 20 && roll < 0.11) return 'ember';
    if (sliced >= 15 && roll < 0.23) return 'iron';
    if (sliced >= 8 && roll < 0.30) return 'prism';
    if (sliced >= 10 && roll < 0.335) return 'golden';
    return 'normal';
  }
  function addFloat(x, y, text, color) {
    floats.push({ x: x, y: y, text: text, color: color || '#fffaf0', life: 0.95 });
  }
  function burst(c) {
    var n = reduced ? 4 : 9;
    var fill = c.type === 'ember' ? '#ff5a4e' : c.type === 'golden' ? '#ffd166'
      : c.type === 'prism' ? '#aee9ff' : c.type === 'iron' ? '#9aa3b8' : c.kind.fill;
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2 + rand(-0.3, 0.3), sp = rand(120, 420);
      frags.push({
        x: c.x, y: c.y, vx: c.vx * 0.4 + Math.cos(a) * sp, vy: c.vy * 0.3 + Math.sin(a) * sp - 90,
        s: rand(9, 22), rot: rand(0, 6.3), vr: rand(-9, 9), fill: fill, life: rand(0.55, 0.95)
      });
    }
    if (!reduced) for (var j = 0; j < 10; j++) {
      sparks.push({ x: c.x, y: c.y, vx: rand(-330, 330), vy: rand(-330, 160), life: rand(0.25, 0.55), fill: fill });
    }
  }

  function loseLife(why) {
    lives--;
    announce(why + ' ' + Math.max(0, lives) + (lives === 1 ? ' life' : ' lives') + ' left.');
    if (lives <= 0) gameOver();
    updateHud();
  }
  function penalise(points, c, label) {
    score = Math.max(0, score - points);
    addFloat(c.x, Math.min(c.y, H - 60), label, '#ff8a7a');
  }

  function sliceCube(c, dirx, diry) {
    cubes.splice(cubes.indexOf(c), 1);
    burst(c);
    strokeCount++;
    if (c.type === 'ember') {
      flash = 1; if (!reduced) shake = Math.max(shake, 11);
      sfx.ember();
      banner('Ember cube!');
      if (mode === 'classic') { addFloat(c.x, c.y, '−1 ♥', '#ff8a7a'); loseLife('You sliced an ember cube.'); }
      else if (mode === 'sprint') { timeLeft = Math.max(0, timeLeft - 5); addFloat(c.x, c.y, '−5s', '#ff8a7a'); announce('Ember cube! Five seconds lost.'); }
      else { penalise(50, c, '−50'); announce('Ember cube! Minus 50 points.'); }
      updateHud();
      return;
    }
    sliced++;
    var pts = c.type === 'golden' ? 50 : c.type === 'iron' ? 30 : c.type === 'prism' ? 15 : 10;
    score += pts;
    addFloat(c.x, c.y - c.r, '+' + pts, c.type === 'golden' ? '#b97d0a' : '#fffaf0');
    if (c.type === 'prism') {
      slowLeft = slowTotal = 4;
      sfx.prism(); banner('Slow-mo!');
      announce('Tempo prism sliced: slow motion for four seconds. Keep holding to slow time further.');
    } else if (c.type === 'golden') sfx.golden();
    else sfx.slice(strokeCount);
    var newWave = 1 + Math.floor(sliced / 25);
    if (newWave > wave) { wave = newWave; banner('Wave ' + wave + ' — faster!'); announce('Wave ' + wave + '. Cubes come faster now.'); }
    updateHud();
  }
  function hitCube(c, dirx, diry, speed) {
    if (speed < SLICE_SPEED) {                       // slow drag: nudge only
      if (elapsed - c.nudgeAt < 0.35) return false;
      c.nudgeAt = elapsed; nudges++;
      var m = Math.hypot(dirx, diry) || 1;
      c.vx += (dirx / m) * 190; c.vy = Math.min(c.vy, -140);
      c.vr += rand(-3, 3);
      if (c.type !== 'ember') { score += 2; addFloat(c.x, c.y - c.r, '+2', '#14506e'); }
      sfx.nudge(); updateHud();
      return true;
    }
    if (c.type === 'iron' && c.hp > 1) {
      c.hp--; strokeCount++;
      score += 5; addFloat(c.x, c.y - c.r, '+5 · ' + c.hp + ' left', '#39415a');
      c.vx += dirx * 0.12; c.vy = Math.min(c.vy - 90, -180); c.vr += rand(-4, 4);
      if (!reduced) for (var i = 0; i < 6; i++) sparks.push({ x: c.x, y: c.y, vx: rand(-280, 280), vy: rand(-280, 80), life: 0.35, fill: '#cfd6e8' });
      sfx.iron(); updateHud();
      return true;
    }
    sliceCube(c, dirx, diry);
    return true;
  }
  function segDist(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    var t = l2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2)) : 0;
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }
  // one blade segment; returns how many cubes it touched
  function bladeSegment(x1, y1, x2, y2, speed) {
    if (phase !== 'playing') return 0;
    var touched = 0;
    // copy: slicing mutates cubes
    cubes.slice().forEach(function (c) {
      if (cubes.indexOf(c) < 0) return;
      if (segDist(c.x, c.y, x1, y1, x2, y2) <= c.r * 1.02) {
        if (hitCube(c, x2 - x1, y2 - y1, speed)) touched++;
      }
    });
    return touched;
  }
  function endStroke() {
    if (!strokeActive) return;
    strokeActive = false;
    if (strokeCount >= 3 && phase === 'playing') {
      var bonus = (strokeCount - 2) * 15;
      score += bonus;
      bestCombo = Math.max(bestCombo, strokeCount);
      banner(strokeCount + ' in one stroke! +' + bonus);
      announce('Combo: ' + strokeCount + ' cubes in one stroke, bonus ' + bonus + '.');
      sfx.combo(strokeCount);
      updateHud();
    } else if (strokeCount > 0) {
      bestCombo = Math.max(bestCombo, strokeCount);
    }
    strokeCount = 0;
  }

  /* ---------- flow ---------- */
  function updateHud() {
    els.score.textContent = score;
    els.hudModeName.textContent = MODES[mode].label;
    els.hudModeSub.textContent = 'Best ' + Math.max(best(mode), score) +
      ' · Sliced ' + sliced + ' · Wave ' + wave;
    if (mode === 'classic') {
      els.modeLabel.textContent = 'Lives';
      els.modeVal.textContent = '♥'.repeat(Math.max(0, lives)) + '♡'.repeat(Math.max(0, 3 - lives));
      els.modeVal.setAttribute('aria-label', Math.max(0, lives) + ' lives left');
      els.modeVal.style.color = '';
    } else if (mode === 'sprint') {
      els.modeLabel.textContent = 'Time';
      els.modeVal.textContent = Math.ceil(Math.max(0, timeLeft)) + 's';
      els.modeVal.setAttribute('aria-label', Math.ceil(Math.max(0, timeLeft)) + ' seconds left');
      els.modeVal.style.color = timeLeft <= 10 ? '' : 'inherit';
    } else {
      els.modeLabel.textContent = 'Missed';
      els.modeVal.textContent = missed;
      els.modeVal.setAttribute('aria-label', missed + ' cubes missed');
      els.modeVal.style.color = 'inherit';
    }
    els.slowWrap.classList.toggle('on', slowLeft > 0);
    if (slowTotal > 0) els.slowBar.style.transform = 'scaleX(' + Math.max(0, slowLeft / slowTotal) + ')';
    canvas.setAttribute('aria-label', 'Cube Ninja arena. Score ' + score + ', ' + sliced + ' cubes sliced' +
      (mode === 'classic' ? ', ' + Math.max(0, lives) + ' lives left' : mode === 'sprint' ? ', ' + Math.ceil(Math.max(0, timeLeft)) + ' seconds left' : '') +
      '. Swipe fast through cubes; never slice the black ember cubes marked with an X.');
  }
  function refreshRecord() {
    var parts = [];
    Object.keys(MODES).forEach(function (m) { if (best(m) > 0) parts.push(MODES[m].label + ' best ' + best(m)); });
    var total = store.get('sliced-total', 0) | 0;
    els.record.textContent = parts.length
      ? parts.join(' · ') + (total ? ' · ' + total + ' cubes sliced all time' : '')
      : 'No record yet — your best score for each mode is saved on this device.';
  }
  function selectMode(m) {
    mode = m; store.set('mode', m);
    document.querySelectorAll('[data-mode]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.getAttribute('data-mode') === m));
    });
  }
  function start(m, seed) {
    if (m && MODES[m]) selectMode(m);
    if (seed != null) seedRng(seed); else rng = Math.random;
    score = 0; sliced = 0; missed = 0; dodged = 0; nudges = 0; strokes = 0; bestCombo = 0; wave = 1;
    lives = MODES[mode].lives; timeLeft = MODES[mode].time;
    cubes = []; frags = []; sparks = []; floats = []; trail = [];
    spawnIn = 0.45; slowLeft = slowTotal = 0; shake = 0; flash = 0; elapsed = 0;
    strokeCount = 0; strokeActive = false; pointerDown = false;
    phase = 'playing';
    els.start.classList.add('hidden');
    els.hudMode.classList.remove('hidden');
    els.scoreboard.classList.remove('hidden');
    els.hint.classList.remove('hidden');
    els.btnPause.classList.remove('hidden');
    els.btnEnd.classList.remove('hidden');
    els.overlay.classList.add('hidden');
    resize(); updateHud();
    announce(MODES[mode].label + ' started. Swipe fast through the cubes.' +
      (mode === 'classic' ? ' You have three lives.' : mode === 'sprint' ? ' Sixty seconds on the clock.' : ' Misses cost 25 points.'));
  }
  function showOverlay(eyebrow, text, primary, secondary, tertiary) {
    els.ovTitle.textContent = eyebrow;
    els.ovText.textContent = text;
    els.ovPrimary.textContent = primary;
    els.ovSecondary.textContent = secondary;
    els.ovTertiary.textContent = tertiary;
    els.overlay.classList.remove('hidden');
    els.ovPrimary.focus();
  }
  function pause() {
    if (phase !== 'playing') return;
    phase = 'paused'; endStroke();
    showOverlay('Paused', 'Score ' + score + ' · ' + sliced + ' sliced' +
      (mode === 'classic' ? ' · ' + Math.max(0, lives) + ' lives left' : '') + '.', 'Resume', 'Restart', 'Main menu');
  }
  function resume() {
    if (phase !== 'paused') return;
    phase = 'playing'; els.overlay.classList.add('hidden');
  }
  function toMenu() {
    phase = 'menu';
    els.overlay.classList.add('hidden');
    els.hudMode.classList.add('hidden');
    els.scoreboard.classList.add('hidden');
    els.hint.classList.add('hidden');
    els.btnPause.classList.add('hidden');
    els.btnEnd.classList.add('hidden');
    els.start.classList.remove('hidden');
    refreshRecord();
  }
  function gameOver() {
    if (phase === 'over') return;
    endStroke();
    phase = 'over';
    var isBest = score > best(mode);
    if (isBest) store.set('best-' + mode, score);
    store.set('sliced-total', (store.get('sliced-total', 0) | 0) + sliced);
    store.set('games', (store.get('games', 0) | 0) + 1);
    sfx.over(); updateHud();
    var why = mode === 'sprint' ? 'Time is up.' : mode === 'zen' ? 'Zen session ended.' : 'Out of lives.';
    showOverlay(MODES[mode].label + ' · Game over',
      why + ' Score ' + score + (isBest ? ' — new best!' : ' (best ' + best(mode) + ')') +
      '\nSliced ' + sliced + ' · best stroke ' + bestCombo + ' · missed ' + missed + ' · embers dodged ' + dodged + '.',
      'Play again', 'Change mode', 'Main menu');
    announce('Game over. Score ' + score + (isBest ? ', a new best.' : '.'));
  }

  /* ---------- simulation ---------- */
  function step(dt) {
    elapsed += dt;
    var timeScale = slowLeft > 0 ? ((pointerDown || blade.cutting) ? 0.2 : 0.34) : 1;
    if (slowLeft > 0) { slowLeft -= dt; if (slowLeft <= 0) { slowLeft = 0; announce('Slow motion over.'); } }
    if (mode === 'sprint') {
      timeLeft -= dt;
      if (timeLeft <= 0) { timeLeft = 0; updateHud(); gameOver(); return; }
    }
    var gdt = dt * timeScale;

    spawnIn -= gdt;
    if (spawnIn <= 0) {
      spawn();
      var volley = Math.min(0.45, 0.08 + wave * 0.045);
      if (rng() < volley) spawn();
      if (wave >= 4 && rng() < 0.18) spawn();
      var base = Math.max(0.46, 1.12 - wave * 0.085 - sliced * 0.0016);
      spawnIn = base * rand(0.75, 1.25);
    }

    for (var i = cubes.length - 1; i >= 0; i--) {
      var c = cubes[i];
      c.vy += GRAV * (H / 650) * gdt;
      c.x += c.vx * gdt; c.y += c.vy * gdt; c.rot += c.vr * gdt;
      if (c.x < c.r * 0.6) { c.x = c.r * 0.6; c.vx = Math.abs(c.vx) * 0.8; }
      if (c.x > W - c.r * 0.6) { c.x = W - c.r * 0.6; c.vx = -Math.abs(c.vx) * 0.8; }
      if (c.y - c.r > H + 30 && c.vy > 0) {
        cubes.splice(i, 1);
        if (c.type === 'ember') { dodged++; score += 5; addFloat(c.x, H - 46, '+5 dodged', '#1f7a4d'); }
        else if (c.type === 'prism' || c.type === 'golden') { /* bonus cubes: no penalty */ }
        else {
          missed++; sfx.miss();
          if (mode === 'classic') { banner('Missed!'); loseLife('A cube fell past you.'); if (phase !== 'playing') return; }
          else if (mode === 'zen') penalise(25, c, '−25');
          else penalise(10, c, '−10');
        }
        updateHud();
      }
    }
    updateFx(gdt, dt);
    if (mode === 'sprint' || slowLeft > 0) updateHud();
  }
  function updateFx(gdt, dt) {
    var i;
    for (i = frags.length - 1; i >= 0; i--) {
      var f = frags[i];
      f.vy += GRAV * (H / 650) * 0.85 * gdt; f.x += f.vx * gdt; f.y += f.vy * gdt; f.rot += f.vr * gdt; f.life -= dt;
      if (f.life <= 0 || f.y > H + 60) frags.splice(i, 1);
    }
    for (i = sparks.length - 1; i >= 0; i--) {
      var s = sparks[i];
      s.vy += 520 * gdt; s.x += s.vx * gdt; s.y += s.vy * gdt; s.life -= dt;
      if (s.life <= 0) sparks.splice(i, 1);
    }
    for (i = floats.length - 1; i >= 0; i--) {
      floats[i].y -= 56 * dt; floats[i].life -= dt;
      if (floats[i].life <= 0) floats.splice(i, 1);
    }
    var now = performance.now();
    while (trail.length && now - trail[0].t > 150) trail.shift();
    shake = Math.max(0, shake - dt * 42);
    flash = Math.max(0, flash - dt * 2.6);
  }

  /* ---------- drawing ---------- */
  function isDark() { return document.documentElement.getAttribute('data-theme') !== 'light'; }
  function drawSymbol(c, s) {
    ctx.fillStyle = 'rgba(43,32,24,0.85)';
    ctx.strokeStyle = 'rgba(43,32,24,0.85)';
    var sym = c.type === 'ember' ? 'x' : c.type === 'golden' ? 'star'
      : c.type === 'prism' ? 'clock' : c.type === 'iron' ? 'rivets' : c.kind.symbol;
    ctx.lineWidth = s * 0.13; ctx.lineCap = 'round';
    if (sym === 'dot') { ctx.beginPath(); ctx.arc(0, 0, s * 0.24, 0, 6.3); ctx.fill(); }
    else if (sym === 'triangle') { ctx.beginPath(); ctx.moveTo(0, -s * 0.34); ctx.lineTo(s * 0.32, s * 0.26); ctx.lineTo(-s * 0.32, s * 0.26); ctx.closePath(); ctx.fill(); }
    else if (sym === 'ring') { ctx.beginPath(); ctx.arc(0, 0, s * 0.27, 0, 6.3); ctx.lineWidth = s * 0.15; ctx.stroke(); }
    else if (sym === 'stripes') { [-0.26, 0, 0.26].forEach(function (o) { ctx.fillRect(-s * 0.36, o * s - s * 0.055, s * 0.72, s * 0.11); }); }
    else if (sym === 'diamond') { ctx.beginPath(); ctx.moveTo(0, -s * 0.36); ctx.lineTo(s * 0.27, 0); ctx.lineTo(0, s * 0.36); ctx.lineTo(-s * 0.27, 0); ctx.closePath(); ctx.fill(); }
    else if (sym === 'cross') { ctx.fillRect(-s * 0.09, -s * 0.34, s * 0.18, s * 0.68); ctx.fillRect(-s * 0.34, -s * 0.09, s * 0.68, s * 0.18); }
    else if (sym === 'x') {
      ctx.strokeStyle = '#ff5a4e'; ctx.lineWidth = s * 0.17;
      ctx.beginPath(); ctx.moveTo(-s * 0.3, -s * 0.3); ctx.lineTo(s * 0.3, s * 0.3);
      ctx.moveTo(s * 0.3, -s * 0.3); ctx.lineTo(-s * 0.3, s * 0.3); ctx.stroke();
    } else if (sym === 'star') {
      ctx.beginPath();
      for (var i = 0; i < 10; i++) {
        var r = i % 2 ? s * 0.17 : s * 0.38, a = -Math.PI / 2 + i * Math.PI / 5;
        if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.closePath(); ctx.fillStyle = 'rgba(122,78,0,0.9)'; ctx.fill();
    } else if (sym === 'clock') {
      ctx.strokeStyle = isDark() ? '#dff6ff' : '#14506e'; ctx.lineWidth = s * 0.11;
      ctx.beginPath(); ctx.arc(0, 0, s * 0.3, 0, 6.3); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -s * 0.2); ctx.moveTo(0, 0); ctx.lineTo(s * 0.15, s * 0.06); ctx.stroke();
    } else if (sym === 'rivets') {
      ctx.fillStyle = 'rgba(24,28,44,0.85)';
      [[-0.32, -0.32], [0.32, -0.32], [-0.32, 0.32], [0.32, 0.32]].forEach(function (p) {
        ctx.beginPath(); ctx.arc(p[0] * s, p[1] * s, s * 0.075, 0, 6.3); ctx.fill();
      });
      // remaining hits as pips in the middle
      ctx.fillStyle = '#fffaf0';
      for (var k = 0; k < c.hp; k++) {
        ctx.beginPath(); ctx.arc((k - (c.hp - 1) / 2) * s * 0.24, 0, s * 0.085, 0, 6.3); ctx.fill();
      }
    }
  }
  function drawCube(c) {
    var s = c.r * 1.42;                       // front face side
    var dx = c.r * 0.42, dy = -c.r * 0.42;    // depth offset
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.rot);
    var fill, dark, edge;
    if (c.type === 'ember') { fill = '#23232e'; dark = '#101018'; edge = '#ff5a4e'; }
    else if (c.type === 'golden') { fill = '#ffd166'; dark = '#d99a16'; edge = '#8a5c00'; }
    else if (c.type === 'iron') { fill = '#9aa3b8'; dark = '#5d6579'; edge = '#39415a'; }
    else if (c.type === 'prism') { var dk = isDark(); fill = dk ? 'rgba(140,220,255,0.16)' : 'rgba(90,180,235,0.28)'; dark = dk ? 'rgba(140,220,255,0.10)' : 'rgba(90,180,235,0.18)'; edge = dk ? '#aee9ff' : '#1f6f9e'; }
    else { fill = c.kind.fill; dark = c.kind.dark; edge = 'rgba(43,32,24,0.4)'; }
    // back face + connecting edges
    ctx.fillStyle = dark;
    ctx.beginPath(); ctx.rect(-s / 2 + dx, -s / 2 + dy, s, s); ctx.fill();
    ctx.strokeStyle = edge; ctx.lineWidth = c.type === 'prism' ? 4 : 2.5;
    ctx.beginPath();
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (p) {
      ctx.moveTo(p[0] * s / 2, p[1] * s / 2);
      ctx.lineTo(p[0] * s / 2 + dx, p[1] * s / 2 + dy);
    });
    ctx.stroke();
    ctx.strokeRect(-s / 2 + dx, -s / 2 + dy, s, s);
    // front face
    ctx.fillStyle = fill;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(-s / 2, -s / 2, s, s, 9); else ctx.rect(-s / 2, -s / 2, s, s);
    ctx.fill(); ctx.stroke();
    // top sheen
    if (c.type !== 'prism') {
      ctx.fillStyle = 'rgba(255,255,255,0.20)';
      ctx.beginPath(); ctx.rect(-s / 2 + 4, -s / 2 + 4, s - 8, s * 0.3); ctx.fill();
    }
    // cracks on a damaged iron cube
    if (c.type === 'iron' && c.hp < 3) {
      ctx.strokeStyle = 'rgba(24,28,44,0.75)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-s * 0.4, -s * 0.1); ctx.lineTo(-s * 0.12, s * 0.08); ctx.lineTo(-s * 0.3, s * 0.34);
      if (c.hp < 2) { ctx.moveTo(s * 0.38, -s * 0.36); ctx.lineTo(s * 0.1, -s * 0.05); ctx.lineTo(s * 0.34, s * 0.2); }
      ctx.stroke();
    }
    drawSymbol(c, s);
    ctx.restore();
  }
  function draw() {
    var dark = isDark();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    var g = ctx.createLinearGradient(0, 0, 0, view.h);
    if (dark) { g.addColorStop(0, '#241a12'); g.addColorStop(0.72, '#33261a'); g.addColorStop(1, '#46371f'); }
    else { g.addColorStop(0, '#f9efd6'); g.addColorStop(0.72, '#f3e3c2'); g.addColorStop(1, '#e8d3a4'); }
    ctx.fillStyle = g; ctx.fillRect(0, 0, view.w, view.h);

    ctx.save();
    ctx.translate(view.ox, view.oy); ctx.scale(view.scale, view.scale);
    if (shake > 0) ctx.translate(rand(-shake, shake) * 0.5, rand(-shake, shake) * 0.5);
    /* shoji wall: paper panels in a wooden lattice */
    ctx.strokeStyle = dark ? 'rgba(201,168,106,0.20)' : 'rgba(154,116,64,0.28)';
    ctx.lineWidth = 5;
    for (var px = 0; px <= W; px += 200) { ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, H - 96); ctx.stroke(); }
    ctx.lineWidth = 3;
    for (var py = 0; py < H - 96; py += 138) { ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(W, py); ctx.stroke(); }
    /* vermilion sun disc, right of centre */
    ctx.beginPath(); ctx.arc(W * 0.79, H * 0.25, 86, 0, 6.3);
    ctx.fillStyle = dark ? 'rgba(185,46,24,0.85)' : 'rgba(217,58,34,0.88)'; ctx.fill();
    ctx.beginPath(); ctx.arc(W * 0.79, H * 0.25, 86, 0, 6.3);
    ctx.strokeStyle = dark ? 'rgba(247,234,208,0.25)' : 'rgba(122,42,20,0.3)'; ctx.lineWidth = 3; ctx.stroke();
    /* bamboo stalks at both edges */
    [-1, 1].forEach(function (side) {
      for (var bI = 0; bI < 3; bI++) {
        var bx = side < 0 ? 26 + bI * 30 : W - 26 - bI * 30;
        ctx.strokeStyle = dark ? 'rgba(122,139,79,0.55)' : 'rgba(94,112,58,0.6)';
        ctx.lineWidth = 9; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(bx, H - 92); ctx.lineTo(bx + (side < 0 ? 6 : -6), H * 0.18); ctx.stroke();
        ctx.strokeStyle = dark ? 'rgba(43,32,24,0.5)' : 'rgba(247,234,208,0.7)';
        ctx.lineWidth = 3;
        for (var seg = 1; seg < 5; seg++) {
          var sy = H - 92 - seg * (H * 0.64 / 5);
          ctx.beginPath(); ctx.moveTo(bx - 5, sy); ctx.lineTo(bx + 5, sy); ctx.stroke();
        }
        ctx.fillStyle = dark ? 'rgba(122,139,79,0.7)' : 'rgba(94,112,58,0.75)';
        for (var lf = 0; lf < 3; lf++) {
          var ly = H * (0.2 + lf * 0.09), dir = side < 0 ? 1 : -1;
          ctx.beginPath();
          ctx.ellipse(bx + dir * 22, ly, 24, 6, dir * -0.5, 0, 6.3);
          ctx.fill();
        }
      }
    });
    /* tatami floor the cubes are tossed from */
    ctx.fillStyle = dark ? '#57452a' : '#c9b078';
    ctx.fillRect(0, H - 96, W, 96);
    ctx.fillStyle = dark ? 'rgba(247,234,208,0.08)' : 'rgba(255,250,238,0.22)';
    ctx.fillRect(0, H - 96, W, 10);
    ctx.strokeStyle = dark ? 'rgba(30,22,14,0.65)' : 'rgba(110,84,44,0.75)';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, H - 96); ctx.lineTo(W, H - 96); ctx.stroke();
    ctx.lineWidth = 3;
    for (var tx = 0; tx <= W; tx += 250) { ctx.beginPath(); ctx.moveTo(tx, H - 96); ctx.lineTo(tx - 26, H); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(0, H - 48); ctx.lineTo(W, H - 48); ctx.stroke();
    /* dark cloth border strips on the mats */
    ctx.fillStyle = dark ? 'rgba(31,58,52,0.8)' : 'rgba(31,90,82,0.75)';
    ctx.fillRect(0, H - 100, W, 5);

    frags.forEach(function (f) {
      ctx.save(); ctx.translate(f.x, f.y); ctx.rotate(f.rot);
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life * 1.6));
      ctx.fillStyle = f.fill; ctx.fillRect(-f.s / 2, -f.s / 2, f.s, f.s * 0.72);
      ctx.restore();
    });
    ctx.globalAlpha = 1;
    cubes.forEach(drawCube);
    sparks.forEach(function (s) {
      ctx.globalAlpha = Math.max(0, s.life * 1.8);
      ctx.fillStyle = s.fill;
      ctx.beginPath(); ctx.arc(s.x, s.y, 3.4, 0, 6.3); ctx.fill();
    });
    ctx.globalAlpha = 1;

    // blade trail
    if (trail.length > 1) {
      var now = performance.now();
      for (var pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        trail.forEach(function (p, i) { if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y); });
        var age = Math.max(0, 1 - (now - trail[trail.length - 1].t) / 150);
        ctx.strokeStyle = pass === 0 ? 'rgba(217,58,34,' + (0.45 * age) + ')' : 'rgba(255,250,240,' + (0.95 * age) + ')';
        ctx.lineWidth = pass === 0 ? 13 : 4.5;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
      }
    }
    if (blade.shown && phase === 'playing') {
      ctx.strokeStyle = blade.cutting ? '#d93a22' : (dark ? '#f7ead0' : '#2b2018');
      ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(blade.x - 16, blade.y); ctx.lineTo(blade.x + 16, blade.y);
      ctx.moveTo(blade.x, blade.y - 16); ctx.lineTo(blade.x, blade.y + 16);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(blade.x, blade.y, 7, 0, 6.3); ctx.stroke();
    }
    floats.forEach(function (f) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life * 1.5));
      ctx.font = '800 27px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(43,32,24,0.6)';
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y);
    });
    ctx.globalAlpha = 1;
    if (slowLeft > 0) {
      ctx.fillStyle = 'rgba(47,168,160,0.10)'; ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
    if (flash > 0) { ctx.fillStyle = 'rgba(255,60,50,' + (flash * 0.22) + ')'; ctx.fillRect(0, 0, view.w, view.h); }
  }

  /* ---------- loop / resize ---------- */
  var lastT = 0;
  function frame(t) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.05, lastT ? (t - lastT) / 1000 : 0.016);
    lastT = t;
    if (phase === 'playing') {
      moveBlade(dt);
      step(dt);
    } else if (phase === 'over') {
      updateFx(dt, dt);
    }
    if (phase !== 'menu') draw();
  }
  function resize() {
    var r = canvas.getBoundingClientRect();
    if (!r.width) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    view.w = canvas.width; view.h = canvas.height;
    // arena fills the screen (zero bars): portrait screens get a taller
    // arena so cubes stay big and tappable, wide screens a wider dojo
    var aspect = r.width / r.height, nW = 1000, nH = 650;
    if (aspect < 1.3) { nH = 920; nW = Math.max(500, Math.min(920, Math.round(nH * aspect))); }
    else nW = Math.max(1000, Math.min(1500, Math.round(nH * aspect)));
    if (Math.abs(nW - W) > 4 || Math.abs(nH - H) > 4) {
      var fx = nW / W, fy = nH / H;
      cubes.forEach(function (c) { c.x *= fx; c.y *= fy; });
      frags.forEach(function (f) { f.x *= fx; f.y *= fy; });
      blade.x *= fx; blade.y *= fy;
      W = nW; H = nH;
    }
    view.scale = Math.min(view.w / W, view.h / H);
    view.ox = (view.w - W * view.scale) / 2;
    view.oy = (view.h - H * view.scale) / 2;
    if (phase !== 'menu') draw();
  }
  window.addEventListener('resize', resize);
  window.addEventListener('pewplay-theme', function () { if (phase !== 'menu') draw(); });

  /* ---------- input ---------- */
  function toLogical(e) {
    var r = canvas.getBoundingClientRect();
    var px = (e.clientX - r.left) * (view.w / r.width);
    var py = (e.clientY - r.top) * (view.h / r.height);
    return { x: (px - view.ox) / view.scale, y: (py - view.oy) / view.scale };
  }
  canvas.addEventListener('pointerdown', function (e) {
    if (phase !== 'playing') return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* older browsers */ }
    var p = toLogical(e);
    pointerDown = true; strokeActive = true; strokeCount = 0; strokes++;
    lastPointer = p; lastPointerT = performance.now();
    trail.push({ x: p.x, y: p.y, t: lastPointerT });
    // a tap is a slow, short segment: it can only nudge
    bladeSegment(p.x, p.y, p.x + 0.1, p.y, 0);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (phase !== 'playing' || !pointerDown || !lastPointer) return;
    var p = toLogical(e), now = performance.now();
    var dt = Math.max(1, now - lastPointerT) / 1000;
    var dist = Math.hypot(p.x - lastPointer.x, p.y - lastPointer.y);
    bladeSegment(lastPointer.x, lastPointer.y, p.x, p.y, dist / dt);
    trail.push({ x: p.x, y: p.y, t: now });
    if (trail.length > 40) trail.shift();
    lastPointer = p; lastPointerT = now;
  });
  function pointerEnd() {
    if (!pointerDown) return;
    pointerDown = false; lastPointer = null;
    endStroke();
  }
  canvas.addEventListener('pointerup', pointerEnd);
  canvas.addEventListener('pointercancel', pointerEnd);

  function moveBlade(dt) {
    var dx = (blade.keys.ArrowRight || blade.keys.KeyD ? 1 : 0) - (blade.keys.ArrowLeft || blade.keys.KeyA ? 1 : 0);
    var dy = (blade.keys.ArrowDown || blade.keys.KeyS ? 1 : 0) - (blade.keys.ArrowUp || blade.keys.KeyW ? 1 : 0);
    if (!dx && !dy) return;
    blade.shown = true;
    var sp = 980 * dt / Math.hypot(dx, dy);
    var nx = Math.max(10, Math.min(W - 10, blade.x + dx * sp));
    var ny = Math.max(10, Math.min(H - 10, blade.y + dy * sp));
    if (blade.cutting) {
      bladeSegment(blade.x, blade.y, nx, ny, 980);
      trail.push({ x: nx, y: ny, t: performance.now() });
      if (trail.length > 40) trail.shift();
    }
    blade.x = nx; blade.y = ny;
  }
  document.addEventListener('keydown', function (e) {
    if (e.code === 'Space' && phase === 'playing') {
      e.preventDefault();
      if (!blade.cutting) { blade.cutting = true; blade.shown = true; strokeActive = true; strokeCount = 0; strokes++; trail.push({ x: blade.x, y: blade.y, t: performance.now() }); }
      return;
    }
    if (/^(Arrow|Key[WASD])/.test(e.code) && phase === 'playing') { blade.keys[e.code] = true; blade.shown = true; e.preventDefault(); return; }
    if (e.code === 'Escape' && fsElement()) return; /* Esc exits fullscreen, no pause */
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (phase === 'playing') pause(); else if (phase === 'paused') resume();
    } else if (e.code === 'KeyM') toggleSound();
  });
  document.addEventListener('keyup', function (e) {
    blade.keys[e.code] = false;
    if (e.code === 'Space' && blade.cutting) { blade.cutting = false; endStroke(); }
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && phase === 'playing') pause();
  });

  /* ---------- buttons ---------- */
  function toggleSound() {
    muted = !muted; store.set('muted', muted);
    els.btnSound.setAttribute('aria-pressed', String(!muted));
    els.btnSound.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
    if (!muted) sfx.slice(0);
  }
  document.querySelectorAll('[data-mode]').forEach(function (b) {
    b.addEventListener('click', function () { selectMode(b.getAttribute('data-mode')); });
  });
  $('btn-play').addEventListener('click', function () { audio(); start(mode); });
  $('btn-pause').addEventListener('click', pause);
  $('btn-end').addEventListener('click', function () { if (phase === 'playing' || phase === 'paused') { els.overlay.classList.add('hidden'); phase = 'playing'; gameOver(); } });
  els.btnSound.addEventListener('click', toggleSound);
  els.ovPrimary.addEventListener('click', function () {
    if (phase === 'paused') resume(); else start(mode);
  });
  els.ovSecondary.addEventListener('click', function () {
    if (phase === 'paused') start(mode); else toMenu();
  });
  els.ovTertiary.addEventListener('click', toMenu);

  /* ---------- fullscreen: red button in-game, also in the menu.
     Safari iPhone has no element fullscreen: button hidden; a
     refused request (iframe without allowfullscreen) hides it too. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { els.btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) els.btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  els.btnFs.addEventListener('click', function () {
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { els.btnFs.classList.add('hidden'); });
    } catch (err) { els.btnFs.classList.add('hidden'); }
  });
  [els.btnFs, els.btnPause, els.btnSound, els.btnEnd].forEach(function (b) {
    b.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
  });

  /* ---------- init + test/screenshot hooks ---------- */
  selectMode(mode);
  els.btnSound.setAttribute('aria-pressed', String(!muted));
  els.btnSound.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  refreshRecord();
  requestAnimationFrame(frame);

  window.CubeNinja = {
    start: start,
    pause: pause,
    resume: resume,
    spawn: function (type, x, y, vx, vy) { var c = spawn(type, x, y, vx, vy); return c.id; },
    slice: function (x1, y1, x2, y2, speed) {
      if (!strokeActive) { strokeActive = true; strokeCount = 0; strokes++; }
      trail.push({ x: x1, y: y1, t: performance.now() }, { x: x2, y: y2, t: performance.now() });
      return bladeSegment(x1, y1, x2, y2, speed == null ? 1600 : speed);
    },
    endStroke: endStroke,
    setSlow: function (sec) { slowLeft = slowTotal = sec; updateHud(); },
    setTime: function (sec) { timeLeft = sec; updateHud(); },
    arrange: function () {
      cubes = []; frags = []; floats = [];
      var sx = W / 1000, sy = H / 650;
      spawn('normal', 250 * sx, 330 * sy, 30, -430 * Math.sqrt(sy));
      spawn('normal', 440 * sx, 230 * sy, -20, -360 * Math.sqrt(sy));
      spawn('iron', 640 * sx, 320 * sy, -30, -460 * Math.sqrt(sy));
      spawn('prism', 790 * sx, 210 * sy, -40, -330 * Math.sqrt(sy));
      spawn('ember', 540 * sx, 430 * sy, 25, -500 * Math.sqrt(sy));
      spawn('golden', 150 * sx, 190 * sy, 45, -300 * Math.sqrt(sy));
      spawnIn = 9;
      trail = [];
      for (var i = 0; i <= 10; i++) trail.push({ x: (120 + i * 72) * sx, y: (470 - i * 26) * sy, t: performance.now() });
      draw();
    },
    state: function () {
      return {
        phase: phase, mode: mode, score: score, lives: lives,
        timeLeft: Math.round(timeLeft * 10) / 10, sliced: sliced, missed: missed,
        dodged: dodged, nudges: nudges, bestCombo: bestCombo, wave: wave,
        slowLeft: Math.round(slowLeft * 10) / 10,
        cubes: cubes.map(function (c) { return { type: c.type, x: Math.round(c.x), y: Math.round(c.y), hp: c.hp }; }),
        best: best(mode)
      };
    }
  };
})();
