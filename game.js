(function () {
  'use strict';

  // ---------- Setup ----------
  var W = 360, H = 640;                       // logical game size (portrait)
  var canvas = document.getElementById('c');
  var ctx = canvas.getContext('2d');
  var $ = function (id) { return document.getElementById(id); };
  var el = {
    hud: $('hud'), score: $('score'), level: $('level'), lives: $('lives'),
    combo: $('combo'), toast: $('toast'),
    pause: $('btn-pause'), mute: $('btn-mute'), icoOn: $('ico-on'), icoOff: $('ico-off'),
    start: $('screen-start'), pauseScr: $('screen-pause'), over: $('screen-over'),
    bestStart: $('best-start'), fScore: $('final-score'), fLevel: $('final-level'),
    fCaught: $('final-caught'), fBest: $('final-best'), fNote: $('final-note')
  };

  var COLORS = ['#ff6b81', '#ffc857', '#3ddbb0', '#5aa9ff', '#b58cff', '#ff9f5a'];
  var TRAY_W = 92, TRAY_H = 14, TRAY_Y = 566, MAX_LIVES = 5;

  // ---------- Storage (safe if blocked) ----------
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  };
  var best = parseInt(store.get('sugarfall.best', '0'), 10) || 0;
  var muted = store.get('sugarfall.muted', '0') === '1';

  // ---------- Audio (synthesised, no files) ----------
  var actx = null;
  function audio() {
    if (muted) return null;
    if (!actx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { actx = new AC(); } catch (e) { return null; }
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    var a = audio(); if (!a) return;
    var t = a.currentTime + (delay || 0);
    var o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.15, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(a.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol) {
    var a = audio(); if (!a) return;
    var n = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var s = a.createBufferSource(), g = a.createGain();
    s.buffer = buf; g.gain.value = vol || 0.25; s.connect(g); g.connect(a.destination); s.start();
  }
  var sfx = {
    catchCandy: function (combo) { tone(520 + Math.min(combo, 12) * 40, 0.12, 'triangle', 0.16, 900 + Math.min(combo, 12) * 40); },
    gold: function () { tone(784, 0.1, 'triangle', 0.16); tone(1175, 0.18, 'triangle', 0.16, null, 0.08); },
    heart: function () { tone(440, 0.1, 'sine', 0.18); tone(660, 0.1, 'sine', 0.18, null, 0.09); tone(880, 0.16, 'sine', 0.18, null, 0.18); },
    bomb: function () { noise(0.4, 0.3); tone(140, 0.35, 'sawtooth', 0.18, 40); },
    level: function () { tone(523, 0.1, 'square', 0.08); tone(659, 0.1, 'square', 0.08, null, 0.1); tone(784, 0.18, 'square', 0.08, null, 0.2); },
    over: function () { tone(400, 0.25, 'triangle', 0.18, 200); tone(260, 0.5, 'triangle', 0.18, 90, 0.22); },
    click: function () { tone(660, 0.05, 'triangle', 0.1); }
  };

  // ---------- State ----------
  var state = 'menu';             // menu | playing | paused | over
  var g;                          // game data
  var tray = { x: W / 2, target: W / 2 };
  var keys = { left: false, right: false };
  var items = [], parts = [], pops = [];
  var shake = 0, flash = 0;
  var lastTime = 0;

  function newGame() {
    g = { score: 0, lives: 3, level: 1, caught: 0, combo: 0, bestCombo: 0, spawnT: 0.6, time: 0, lastX: W / 2, heartCool: 12 };
    items = []; parts = []; pops = []; shake = 0; flash = 0;
    tray.x = tray.target = W / 2;
    renderHud();
  }

  function levelParams(l) {
    return {
      speed: Math.min(130 + l * 24, 400),
      interval: Math.max(0.36, 0.95 - l * 0.06),
      bomb: Math.min(0.36, 0.12 + l * 0.025)
    };
  }

  // ---------- HUD ----------
  var HEART = '<svg viewBox="0 0 24 24" class="CLS"><path d="M12 21s-8.5-5.4-8.5-11.3A4.7 4.7 0 0 1 12 7.2a4.7 4.7 0 0 1 8.5 2.5C20.5 15.6 12 21 12 21z"/></svg>';
  var lastLivesKey = '';
  function renderHud() {
    el.score.textContent = g.score;
    el.level.textContent = g.level;
    var key = g.lives + ':' + MAX_LIVES;
    if (key !== lastLivesKey) {
      lastLivesKey = key;
      var h = '', n = Math.max(3, g.lives);
      for (var i = 0; i < n; i++) h += HEART.replace('CLS', i < g.lives ? '' : 'off');
      el.lives.innerHTML = h;
    }
    var mult = multiplier();
    if (g.combo >= 3) {
      el.combo.textContent = g.combo + ' in a row' + (mult > 1 ? '  x' + mult : '');
      el.combo.classList.remove('hidden');
    } else el.combo.classList.add('hidden');
  }
  function multiplier() { return Math.min(1 + Math.floor(g.combo / 5), 5); }
  var toastTimer = 0;
  function toast(text, color) {
    el.toast.textContent = text; el.toast.style.color = color || '#fff';
    el.toast.classList.remove('hidden');
    el.toast.style.animation = 'none'; void el.toast.offsetWidth; el.toast.style.animation = '';
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.toast.classList.add('hidden'); }, 1100);
  }

  // ---------- Screens ----------
  function show(node) { node.classList.remove('hidden'); }
  function hide(node) { node.classList.add('hidden'); }

  function startGame() {
    newGame();
    state = 'playing';
    hide(el.start); hide(el.over); hide(el.pauseScr);
    show(el.hud); show(el.pause);
    lastTime = 0;
    audio();
    sfx.click();
  }
  function pauseGame() {
    if (state !== 'playing') return;
    state = 'paused'; show(el.pauseScr); hide(el.pause);
  }
  function resumeGame() {
    if (state !== 'paused') return;
    state = 'playing'; hide(el.pauseScr); show(el.pause); lastTime = 0; sfx.click();
  }
  function gameOver() {
    state = 'over';
    var isBest = g.score > best;
    if (isBest) { best = g.score; store.set('sugarfall.best', String(best)); }
    el.fScore.textContent = g.score;
    el.fLevel.textContent = g.level;
    el.fCaught.textContent = g.caught;
    el.fBest.textContent = best;
    el.fNote.textContent = isBest && g.score > 0 ? 'New best score' : '';
    el.bestStart.textContent = best;
    hide(el.hud); hide(el.pause); hide(el.combo); hide(el.toast);
    sfx.over();
    setTimeout(function () { if (state === 'over') show(el.over); }, 450);
  }
  function toMenu() {
    state = 'menu'; hide(el.pauseScr); hide(el.over); hide(el.hud); hide(el.pause); show(el.start);
  }

  // ---------- Spawning ----------
  var KINDS = ['round', 'wrap', 'gem', 'pop'];
  function spawn() {
    var p = levelParams(g.level);
    var r = 15;
    var x, tries = 0;
    do { x = r + 8 + Math.random() * (W - 2 * (r + 8)); tries++; }
    while (Math.abs(x - g.lastX) < 46 && tries < 8);
    g.lastX = x;
    var roll = Math.random();
    var it = { x: x, y: -r, r: r, vy: p.speed * (0.9 + Math.random() * 0.25), rot: Math.random() * 6, vr: (Math.random() - 0.5) * 3, type: 'candy', kind: KINDS[Math.floor(Math.random() * KINDS.length)], color: COLORS[Math.floor(Math.random() * COLORS.length)], t: 0 };
    if (roll < p.bomb) {
      it.type = 'bomb'; it.vy *= 0.92; it.color = '#0c0d1f';
    } else if (g.lives < MAX_LIVES && g.heartCool <= 0 && Math.random() < 0.06) {
      it.type = 'heart'; it.color = '#3ddbb0'; g.heartCool = 25; it.vy *= 0.85;
    } else if (Math.random() < 0.09) {
      it.type = 'gold'; it.color = '#ffc857'; it.kind = 'gem';
    }
    items.push(it);
  }

  // ---------- Effects ----------
  function burst(x, y, color, n, speed) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, s = (0.3 + Math.random()) * speed;
      parts.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, life: 0.5 + Math.random() * 0.3, max: 0.8, color: color, size: 2 + Math.random() * 3 });
    }
  }
  function pop(x, y, text, color) { pops.push({ x: x, y: y, text: text, color: color, life: 0.7 }); }

  // ---------- Update ----------
  function update(dt) {
    g.time += dt;
    // tray movement
    var kx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    if (kx) tray.target = clamp(tray.target + kx * 480 * dt, TRAY_W / 2, W - TRAY_W / 2);
    tray.x += (tray.target - tray.x) * Math.min(1, dt * 22);

    g.heartCool -= dt;
    g.spawnT -= dt;
    var p = levelParams(g.level);
    if (g.spawnT <= 0) { spawn(); g.spawnT = p.interval * (0.8 + Math.random() * 0.4); }

    for (var i = items.length - 1; i >= 0; i--) {
      var it = items[i];
      var prevY = it.y;
      it.y += it.vy * dt; it.rot += it.vr * dt; it.t += dt;
      var half = TRAY_W / 2 + it.r * 0.5;
      if (it.y + it.r >= TRAY_Y && prevY - it.r <= TRAY_Y + TRAY_H && Math.abs(it.x - tray.x) <= half) {
        collect(it); items.splice(i, 1); continue;
      }
      if (it.y - it.r > H + 10) {
        if ((it.type === 'candy' || it.type === 'gold') && g.combo > 0) { g.combo = 0; renderHud(); }
        items.splice(i, 1);
      }
    }
    for (var j = parts.length - 1; j >= 0; j--) {
      var q = parts[j]; q.life -= dt;
      if (q.life <= 0) { parts.splice(j, 1); continue; }
      q.vy += 420 * dt; q.x += q.vx * dt; q.y += q.vy * dt;
    }
    for (var k = pops.length - 1; k >= 0; k--) {
      pops[k].life -= dt; pops[k].y -= 36 * dt;
      if (pops[k].life <= 0) pops.splice(k, 1);
    }
    shake = Math.max(0, shake - dt * 30);
    flash = Math.max(0, flash - dt * 2.5);
  }

  function collect(it) {
    if (it.type === 'bomb') {
      g.lives--; g.combo = 0; shake = 10; flash = 1;
      burst(it.x, TRAY_Y, '#ff6b81', 22, 220); burst(it.x, TRAY_Y, '#ffc857', 12, 160);
      sfx.bomb();
      if (navigator.vibrate) try { navigator.vibrate(80); } catch (e) {}
      pop(it.x, TRAY_Y - 20, '-1 life', '#ff6b81');
      renderHud();
      if (g.lives <= 0) gameOver();
      return;
    }
    if (it.type === 'heart') {
      g.lives = Math.min(MAX_LIVES, g.lives + 1);
      burst(it.x, TRAY_Y, '#3ddbb0', 14, 160); sfx.heart(); pop(it.x, TRAY_Y - 20, '+1 life', '#3ddbb0');
      renderHud();
      return;
    }
    g.combo++; g.bestCombo = Math.max(g.bestCombo, g.combo);
    var base = it.type === 'gold' ? 5 : 1;
    var pts = base * multiplier();
    g.score += pts; g.caught++;
    burst(it.x, TRAY_Y, it.color, 10, 150);
    pop(it.x, TRAY_Y - 20, '+' + pts, it.type === 'gold' ? '#ffc857' : '#f4f2ff');
    if (it.type === 'gold') sfx.gold(); else sfx.catchCandy(g.combo);
    var newLevel = 1 + Math.floor(g.caught / 12);
    if (newLevel > g.level) {
      g.level = newLevel; toast('Level ' + g.level, '#ffc857'); sfx.level();
    }
    renderHud();
  }

  // ---------- Drawing ----------
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  var scale = 1, dpr = 1;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    var rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    scale = canvas.width / W;
  }

  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function drawItem(it) {
    ctx.save();
    ctx.translate(it.x, it.y);
    var r = it.r;
    if (it.type === 'bomb') {
      ctx.rotate(Math.sin(it.t * 4) * 0.12);
      ctx.fillStyle = '#0c0d1f'; ctx.beginPath(); ctx.arc(0, 2, r, 0, 7); ctx.fill();
      ctx.lineWidth = 2.5; ctx.strokeStyle = '#6a6fb5'; ctx.stroke();
      ctx.fillStyle = '#6a6fb5'; ctx.beginPath(); ctx.arc(-r * 0.35, -r * 0.2, r * 0.22, 0, 7); ctx.fill();
      ctx.strokeStyle = '#c9a56a'; ctx.lineWidth = 3; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(r * 0.3, -r * 0.8); ctx.quadraticCurveTo(r * 0.8, -r * 1.3, r * 1.1, -r * 1.1); ctx.stroke();
      var f = 0.7 + 0.3 * Math.sin(it.t * 24);
      ctx.fillStyle = '#ffc857'; ctx.beginPath(); ctx.arc(r * 1.1, -r * 1.1, 4.5 * f, 0, 7); ctx.fill();
      ctx.fillStyle = '#ff6b81'; ctx.beginPath(); ctx.arc(r * 1.1, -r * 1.1, 2.2 * f, 0, 7); ctx.fill();
    } else if (it.type === 'heart') {
      ctx.fillStyle = '#3ddbb0';
      ctx.beginPath(); ctx.arc(0, 0, r + 3, 0, 7); ctx.fill();
      ctx.fillStyle = '#16193a'; ctx.scale(r / 12, r / 12);
      ctx.beginPath();
      ctx.moveTo(0, 7); ctx.bezierCurveTo(-10, 1, -6, -8, 0, -3); ctx.bezierCurveTo(6, -8, 10, 1, 0, 7); ctx.fill();
    } else {
      ctx.rotate(it.rot);
      var c = it.color;
      if (it.type === 'gold') { ctx.shadowColor = 'rgba(255,200,87,.7)'; ctx.shadowBlur = 14; }
      ctx.fillStyle = c;
      if (it.kind === 'round') {
        ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.fill();
        ctx.save(); ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.clip();
        ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.fillRect(-r, -3, r * 2, 6); ctx.restore();
      } else if (it.kind === 'wrap') {
        ctx.beginPath(); ctx.ellipse(0, 0, r * 0.8, r * 0.7, 0, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.moveTo(r * 0.7, 0); ctx.lineTo(r * 1.35, -r * 0.6); ctx.lineTo(r * 1.35, r * 0.6); ctx.closePath(); ctx.fill();
        ctx.beginPath(); ctx.moveTo(-r * 0.7, 0); ctx.lineTo(-r * 1.35, -r * 0.6); ctx.lineTo(-r * 1.35, r * 0.6); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.35)'; ctx.beginPath(); ctx.ellipse(-r * 0.2, -r * 0.2, r * 0.3, r * 0.15, -0.4, 0, 7); ctx.fill();
      } else if (it.kind === 'gem') {
        ctx.beginPath();
        for (var i = 0; i < 6; i++) { var a = i * Math.PI / 3; ctx.lineTo(Math.cos(a) * r * 1.05, Math.sin(a) * r * 1.05); }
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.35)';
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(r, 0); ctx.lineTo(r * 0.5, -r * 0.87); ctx.closePath(); ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(0, -r * 0.2, r * 0.85, 0, 7); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.4)'; ctx.beginPath(); ctx.arc(0, -r * 0.2, r * 0.45, 0, 7); ctx.fill();
        ctx.fillStyle = c; ctx.beginPath(); ctx.arc(0, -r * 0.2, r * 0.2, 0, 7); ctx.fill();
        ctx.fillStyle = '#f4f2ff'; ctx.fillRect(-1.5, r * 0.6, 3, r * 0.9);
      }
    }
    ctx.restore();
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    var sx = shake ? (Math.random() - 0.5) * shake : 0, sy = shake ? (Math.random() - 0.5) * shake : 0;
    ctx.setTransform(scale, 0, 0, scale, sx * scale, sy * scale);

    // background bands
    ctx.fillStyle = '#16193a'; ctx.fillRect(-20, -20, W + 40, H + 40);
    ctx.fillStyle = '#1a1e43'; ctx.fillRect(-20, 400, W + 40, H);
    ctx.fillStyle = '#1d2148'; ctx.fillRect(-20, TRAY_Y + TRAY_H + 10, W + 40, H);
    // lane marks
    ctx.fillStyle = 'rgba(255,255,255,.035)';
    for (var l = 1; l < 4; l++) ctx.fillRect(l * W / 4 - 0.5, 0, 1, H);

    if (g) {
      for (var i = 0; i < items.length; i++) drawItem(items[i]);

      // tray
      var tx = tray.x - TRAY_W / 2;
      ctx.fillStyle = '#f4f2ff'; rr(tx, TRAY_Y, TRAY_W, TRAY_H, 7); ctx.fill();
      ctx.fillStyle = '#ff6b81'; rr(tx + 6, TRAY_Y + 4, TRAY_W - 12, 4, 2); ctx.fill();

      for (var j = 0; j < parts.length; j++) {
        var q = parts[j]; ctx.globalAlpha = Math.max(0, q.life / q.max);
        ctx.fillStyle = q.color; ctx.fillRect(q.x - q.size / 2, q.y - q.size / 2, q.size, q.size);
      }
      ctx.globalAlpha = 1;
      ctx.font = '700 15px system-ui, sans-serif'; ctx.textAlign = 'center';
      for (var k = 0; k < pops.length; k++) {
        ctx.globalAlpha = Math.min(1, pops[k].life * 2); ctx.fillStyle = pops[k].color;
        ctx.fillText(pops[k].text, pops[k].x, pops[k].y);
      }
      ctx.globalAlpha = 1;
      if (flash > 0) { ctx.fillStyle = 'rgba(255,107,129,' + (flash * 0.28) + ')'; ctx.fillRect(-20, -20, W + 40, H + 40); }
    } else {
      // idle tray on menu
      ctx.fillStyle = '#f4f2ff'; rr(W / 2 - TRAY_W / 2, TRAY_Y, TRAY_W, TRAY_H, 7); ctx.fill();
    }
  }

  // ---------- Loop ----------
  var menuItems = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!lastTime) lastTime = ts;
    var dt = Math.min((ts - lastTime) / 1000, 0.05);
    lastTime = ts;
    if (state === 'playing') update(dt);
    draw();
  }

  // ---------- Input ----------
  function pointerX(e) {
    var rect = canvas.getBoundingClientRect();
    return clamp(((e.clientX - rect.left) / rect.width) * W, TRAY_W / 2, W - TRAY_W / 2);
  }
  var dragging = false;
  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'playing') return;
    dragging = true; tray.target = pointerX(e);
    try { canvas.setPointerCapture(e.pointerId); } catch (x) {}
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', function (e) {
    if (state !== 'playing') return;
    // mouse: follow without pressing; touch: follow while dragging
    if (e.pointerType === 'mouse' || dragging) tray.target = pointerX(e);
  });
  function endDrag() { dragging = false; }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  window.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') { keys.left = true; if (state === 'playing') e.preventDefault(); }
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') { keys.right = true; if (state === 'playing') e.preventDefault(); }
    else if (k === 'p' || k === 'P' || k === 'Escape') { state === 'playing' ? pauseGame() : resumeGame(); }
    else if (k === 'm' || k === 'M') toggleMute();
    else if ((k === 'Enter' || k === ' ') && (state === 'menu' || state === 'over') && document.activeElement === document.body) { startGame(); e.preventDefault(); }
  });
  window.addEventListener('keyup', function (e) {
    var k = e.key;
    if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = false;
    if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = false;
  });
  window.addEventListener('blur', function () { keys.left = keys.right = false; pauseGame(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) pauseGame(); });
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 200); });
  document.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  function toggleMute() {
    muted = !muted; store.set('sugarfall.muted', muted ? '1' : '0');
    syncMute(); if (!muted) sfx.click();
  }
  function syncMute() {
    el.icoOn.classList.toggle('hidden', muted); el.icoOff.classList.toggle('hidden', !muted);
    el.mute.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  }

  $('btn-play').addEventListener('click', startGame);
  $('btn-again').addEventListener('click', startGame);
  $('btn-resume').addEventListener('click', resumeGame);
  $('btn-restart').addEventListener('click', startGame);
  el.pause.addEventListener('click', pauseGame);
  el.mute.addEventListener('click', function (e) { toggleMute(); e.currentTarget.blur(); });

  // ---------- Boot ----------
  el.bestStart.textContent = best;
  syncMute();
  resize();
  requestAnimationFrame(frame);

  // Small read-only hook used for automated testing.
  window.__sugarfall = {
    get: function () { return { state: state, g: g, tray: tray, items: items }; },
    spawn: function (o) { items.push(Object.assign({ x: 180, y: 0, r: 15, vy: 200, rot: 0, vr: 0, type: 'candy', kind: 'round', color: '#ff6b81', t: 0 }, o)); }
  };
})();
