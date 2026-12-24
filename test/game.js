/* Слаймо-ферма — idle merge game for Yandex Games */
(() => {
'use strict';

const TAU = Math.PI * 2;
const W = 400, H = 720;
const COLS = 4, ROWS = 5, CELL = 84, GAP = 6;
const GX = (W - (COLS * CELL + (COLS - 1) * GAP)) / 2, GY = 176;
const NCELL = COLS * ROWS; // max paid places (slots) for grown slimes
const NPHYS = 32; // physical spots in the pen: grade-1 slimes and eggs don't use paid places
const TICK = 3;

const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const rand = (a, b) => a + Math.random() * (b - a);

/* ---------- Trusted clock (v18) ----------
   Rewards (offline income, daily tasks, cooldowns, timers) must not trust the phone's clock:
   we take the time from a server and count forward with performance.now(), which ignores
   clock changes on the device. */
const CLK = { base: Date.now(), p0: performance.now(), ok: false };
const NOW = () => Math.round(CLK.base + performance.now() - CLK.p0);
async function serverTime(ms) {
  try { if (typeof Y !== 'undefined' && Y.sdk && typeof Y.sdk.serverTime === 'function') { const t = +Y.sdk.serverTime(); if (t > 1.6e12) return t; } } catch (e) { /* ignore */ }
  const a = performance.now(), dateOf = h => { const v = h && (h.date || h.Date || (h.get && h.get('date'))); const t = v ? Date.parse(v) : 0; return t > 1.6e12 ? t + 500 + (performance.now() - a) / 2 : 0; };
  try {
    const CH = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CapacitorHttp;
    if (CH && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) {
      const r = await Promise.race([CH.request({ url: 'https://riidiik20-ops.github.io/slime-farm-web/?t=' + Date.now(), method: 'HEAD' }), new Promise(res => setTimeout(res, ms))]);
      return dateOf(r && r.headers);
    }
    if (!/^https?:$/.test(location.protocol)) return 0;
    const ctl = window.AbortController ? new AbortController() : null, tm = setTimeout(() => ctl && ctl.abort(), ms);
    const r = await fetch(location.pathname + '?t=' + Date.now(), { method: 'HEAD', cache: 'no-store', signal: ctl ? ctl.signal : undefined });
    clearTimeout(tm); return dateOf(r.headers);
  } catch (e) { return 0; }
}
async function syncTime(ms = 2500) {
  const prev = NOW(), t = await serverTime(ms);
  if (t) { CLK.base = t; CLK.ok = true; S.unv = 0; }
  else {
    // no server: never go back; jump forward only inside a 30-min budget that refills after a real server check
    // (so restarting the game with the phone clock moved forward gives nothing more)
    CLK.ok = false; const step = clamp(Date.now() - prev, 0, Math.max(0, 30 * 60000 - (S.unv || 0)));
    S.unv = (S.unv || 0) + step; CLK.base = prev + step;
  }
  CLK.p0 = performance.now();
  return CLK.ok;
}
// several "app is back" events may come at once: one shared check, and autosave must not move lastSeen meanwhile
let resP = null;
const resumeSync = () => resP || (resP = (ls => syncTime(2000).catch(() => {}).then(() => { S.lastSeen = ls; checkOffline(); S.lastSeen = NOW(); resP = null; }))(S.lastSeen));

function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function mix(h, t, a) {
  const c = hexToRgb(h), d = hexToRgb(t);
  return `rgb(${c.map((v, i) => Math.round(v + (d[i] - v) * a)).join(',')})`;
}

/* ---------- Slimes ---------- */
const PAL = ['#ff5fa2', '#ff8a3d', '#ffc93c', '#8ee04a', '#1fd6b0', '#2f9bff', '#5d5cff', '#b25cff', '#ff4a5e', '#ff8fd8',
  '#ffd23f', '#a8f0ff', '#00b874', '#ff6a1a', '#ffe45c', '#b9c4ff', '#ffae00', '#ff7ad9', '#4b3bb8', '#fff0a8'];
const ACC = { 0: 'sprout', 1: 'bow', 2: 'flower', 3: 'leafcap', 4: 'cap', 5: 'glasses', 6: 'headphones', 7: 'wizard', 8: 'strawberry', 9: 'party', 11: 'snowflake', 12: 'gem' };
const DECO = { 10: 'crown', 11: 'sparkle', 12: 'sparkle', 13: 'flame', 14: 'star', 15: 'moon', 16: 'sun', 17: 'rainbow', 18: 'cosmic', 19: 'legend' };
const LV = PAL.map(c => ({ c, light: mix(c, '#ffffff', .55), dark: mix(c, '#2a0a3a', .42), edge: mix(c, '#2a0a3a', .6) }));
const MAX = PAL.length - 1;
const FPAL = ['#7fb85a', '#b8834a', '#e8e2d0', '#4fa86a', '#c94a6a', '#f2d24a', '#ff8a3d', '#a88a6a', '#c9a27a', '#ff9ad5', '#3a9a7a', '#c8ffe0'];
const FLV = FPAL.map(c => ({ c, light: mix(c, '#ffffff', .55), dark: mix(c, '#1a2a10', .45), edge: mix(c, '#1a2a10', .62) }));
const FMAX = FPAL.length - 1;
function drawFAcc(ctx, r, l, tm) {
  const O = '#2a1a10', lw = Math.max(1.2, r * .05);
  ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const fs = f => { ctx.fillStyle = f; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = lw; ctx.stroke(); };
  if (l === 0) { ctx.fillStyle = 'rgba(60,120,40,.55)'; for (const [x, y, s] of [[-.5, -.5, .18], [.45, -.3, .14], [.1, .6, .16], [-.3, .45, .1]]) { ctx.beginPath(); ctx.arc(x * r, y * r, s * r, 0, TAU); ctx.fill(); } }
  if (l === 1) { ctx.beginPath(); ctx.ellipse(0, -r * .78, r * .62, r * .32, 0, Math.PI, TAU); fs('#7a4a22'); ctx.strokeStyle = '#5a3416'; ctx.lineWidth = r * .04; for (let k = -2; k <= 2; k++) { ctx.beginPath(); ctx.moveTo(k * r * .2, -r * .8); ctx.lineTo(k * r * .2 + r * .08, -r * 1.02); ctx.stroke(); } ctx.beginPath(); ctx.moveTo(0, -r * 1.08); ctx.lineTo(r * .06, -r * 1.25); ctx.stroke(); }
  if (l === 2) { ctx.beginPath(); ctx.ellipse(0, -r * .7, r * .85, r * .5, 0, Math.PI, TAU); ctx.closePath(); fs('#e23a3a'); ctx.fillStyle = '#fff'; for (const [x, y, s] of [[-.45, -.9, .1], [.1, -1.05, .12], [.5, -.85, .09], [-.1, -.8, .07]]) { ctx.beginPath(); ctx.arc(x * r, y * r, s * r, 0, TAU); ctx.fill(); } }
  if (l === 3) { for (const sd of [-1, 1]) { ctx.save(); ctx.translate(sd * r * .25, -r * .85); ctx.rotate(sd * .5); ctx.strokeStyle = '#2f7a3a'; ctx.lineWidth = r * .05; ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(sd * r * .1, -r * .3, 0, -r * .55); ctx.stroke(); ctx.fillStyle = '#4fb85a'; for (let k = 1; k < 5; k++) { ctx.beginPath(); ctx.ellipse(sd * r * .08, -k * r * .11, r * .1, r * .04, sd * .6, 0, TAU); ctx.fill(); } ctx.restore(); } }
  if (l === 4) { for (const [x, y] of [[-.35, -.85], [.05, -1.0], [.4, -.85]]) { ctx.beginPath(); ctx.arc(x * r, y * r, r * .14, 0, TAU); fs('#3a3aa8'); ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ctx.arc(x * r - r * .04, y * r - r * .04, r * .04, 0, TAU); ctx.fill(); } ctx.beginPath(); ctx.ellipse(0, -r * .82, r * .3, r * .08, 0, 0, TAU); fs('#3fae45'); }
  if (l === 5) { for (let k = 0; k < 4; k++) { const a = tm * 1.6 + k * 1.57, x = Math.cos(a) * r * 1.15, y = Math.sin(a * 1.3) * r * .7 - r * .2; ctx.fillStyle = `rgba(255,250,150,${.4 + .4 * Math.sin(tm * 6 + k)})`; ctx.beginPath(); ctx.arc(x, y, r * .16, 0, TAU); ctx.fill(); ctx.fillStyle = '#fff6a0'; ctx.beginPath(); ctx.arc(x, y, r * .06, 0, TAU); ctx.fill(); } }
  if (l === 6 || l === 7) { for (const sd of [-1, 1]) { ctx.beginPath(); ctx.moveTo(sd * r * .3, -r * .8); ctx.lineTo(sd * r * .62, -r * 1.25); ctx.lineTo(sd * r * .75, -r * .6); ctx.closePath(); fs(l === 6 ? '#ff8a3d' : '#a88a6a'); if (l === 6) { ctx.beginPath(); ctx.moveTo(sd * r * .45, -r * .82); ctx.lineTo(sd * r * .6, -r * 1.1); ctx.lineTo(sd * r * .66, -r * .74); ctx.closePath(); ctx.fillStyle = '#fff3e0'; ctx.fill(); } } }
  if (l === 8 || l === 11) { ctx.strokeStyle = l === 11 ? '#e8fff4' : '#8a5a2b'; ctx.lineWidth = r * .09; for (const sd of [-1, 1]) { ctx.beginPath(); ctx.moveTo(sd * r * .3, -r * .8); ctx.lineTo(sd * r * .55, -r * 1.35); ctx.moveTo(sd * r * .45, -r * 1.12); ctx.lineTo(sd * r * .8, -r * 1.25); ctx.moveTo(sd * r * .52, -r * 1.28); ctx.lineTo(sd * r * .38, -r * 1.55); ctx.stroke(); } }
  if (l === 9 || l === 10) { const cols = l === 9 ? ['#ff6fa8', '#ffd23f', '#ffffff', '#b25cff'] : ['#3fae45', '#5fd36a', '#2f9a3a', '#7ee08a']; for (let k = 0; k < 7; k++) { const a = Math.PI * (1.15 + k * .117); ctx.save(); ctx.translate(Math.cos(a) * r * .95, Math.sin(a) * r * .95); if (l === 9) { for (let p = 0; p < 5; p++) { ctx.beginPath(); ctx.arc(Math.cos(p * 1.26) * r * .07, Math.sin(p * 1.26) * r * .07, r * .06, 0, TAU); ctx.fillStyle = cols[k % 4]; ctx.fill(); } ctx.beginPath(); ctx.arc(0, 0, r * .045, 0, TAU); ctx.fillStyle = '#ffd23f'; ctx.fill(); } else { ctx.rotate(a + Math.PI / 2); ctx.beginPath(); ctx.ellipse(0, 0, r * .08, r * .2, 0, 0, TAU); ctx.fillStyle = cols[k % 4]; ctx.fill(); } ctx.restore(); } }
  if (l >= 10) { ctx.fillStyle = '#fff'; for (let k = 0; k < 3; k++) { const a = tm * .8 + k * 2.1, s = .5 + .5 * Math.sin(tm * 3 + k * 2); star(ctx, Math.cos(a) * r * 1.05, Math.sin(a) * r * 1.05, r * .14 * s, 4, .35); ctx.fill(); } }
  ctx.restore();
}


function star(ctx, x, y, r, n = 5, inner = .45) {
  ctx.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + i * Math.PI / n, rr = i % 2 ? r * inner : r;
    ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}
function drawCrown(ctx, r, gold = true) {
  ctx.save(); ctx.translate(0, -r * .92);
  const w = r * .5, h = r * .36;
  ctx.beginPath();
  ctx.moveTo(-w, h * .5); ctx.lineTo(-w, -h * .45); ctx.lineTo(-w * .5, h * .05);
  ctx.lineTo(0, -h * .7); ctx.lineTo(w * .5, h * .05); ctx.lineTo(w, -h * .45); ctx.lineTo(w, h * .5); ctx.closePath();
  const g = ctx.createLinearGradient(0, -h, 0, h);
  g.addColorStop(0, gold ? '#fff3a0' : '#ffffff'); g.addColorStop(1, gold ? '#ffaa00' : '#ff7ad9');
  ctx.fillStyle = g; ctx.fill();
  ctx.lineWidth = r * .045; ctx.strokeStyle = '#9a5200'; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.fillStyle = '#ff3d6e';
  for (const [x, y] of [[-w, -h * .45], [0, -h * .7], [w, -h * .45]]) { ctx.beginPath(); ctx.arc(x, y, r * .07, 0, TAU); ctx.fill(); }
  ctx.fillStyle = '#3fb6ff'; ctx.beginPath(); ctx.arc(0, h * .15, r * .08, 0, TAU); ctx.fill();
  ctx.restore();
}
function drawRays(ctx, r, t, col) {
  ctx.save(); ctx.rotate(t * .5);
  ctx.fillStyle = col;
  for (let i = 0; i < 12; i++) {
    ctx.rotate(TAU / 12);
    ctx.beginPath(); ctx.moveTo(-r * .12, -r * .95); ctx.lineTo(0, -r * 1.32); ctx.lineTo(r * .12, -r * .95); ctx.fill();
  }
  ctx.restore();
}

const EVENT_NY = (() => { const d = new Date(), m = d.getMonth(); return m === 11 || (m === 0 && d.getDate() <= 10); })();
function drawSanta(ctx, r, tm) {
  ctx.save(); ctx.lineJoin = 'round';
  const sw = Math.sin(tm * 2) * .06;
  ctx.beginPath(); ctx.moveTo(-r * .62, -r * .72); ctx.quadraticCurveTo(-r * .2, -r * 1.55, r * .55 + sw * r, -r * 1.25); ctx.quadraticCurveTo(r * .35, -r * 1.0, r * .62, -r * .72); ctx.closePath();
  ctx.fillStyle = '#e8303e'; ctx.fill(); ctx.strokeStyle = '#7a1020'; ctx.lineWidth = Math.max(1.2, r * .05); ctx.stroke();
  ctx.beginPath(); ctx.ellipse(0, -r * .74, r * .7, r * .16, 0, 0, TAU); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.strokeStyle = '#c9d6e8'; ctx.stroke();
  ctx.beginPath(); ctx.arc(r * .58 + sw * r, -r * 1.24, r * .14, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
  ctx.restore();
}
function drawScarf(ctx, r) {
  ctx.save(); ctx.fillStyle = '#e8303e'; ctx.strokeStyle = '#7a1020'; ctx.lineWidth = Math.max(1, r * .05);
  ctx.beginPath(); ctx.ellipse(0, r * .62, r * .72, r * .16, 0, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.beginPath(); rr(ctx, r * .25, r * .62, r * .22, r * .5, r * .06); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ffffff'; for (let k = -2; k <= 2; k++) ctx.fillRect(k * r * .25 - r * .04, r * .55, r * .08, r * .14);
  ctx.fillStyle = '#ff8a1f'; ctx.beginPath(); ctx.moveTo(0, r * .18); ctx.lineTo(r * .32, r * .26); ctx.lineTo(0, r * .3); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function drawAcc(ctx, r, a, tm, ex, ey, er) {
  const O = '#3a1530', lw = Math.max(1.2, r * .05);
  ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const fs = (f) => { ctx.fillStyle = f; ctx.fill(); ctx.strokeStyle = O; ctx.lineWidth = lw; ctx.stroke(); };
  if (a === 'sprout') {
    ctx.strokeStyle = '#2f9a3a'; ctx.lineWidth = r * .08; ctx.beginPath(); ctx.moveTo(0, -r * .95); ctx.lineTo(0, -r * 1.25); ctx.stroke();
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(s * r * .16, -r * 1.27, r * .17, r * .08, s * -.5, 0, TAU); fs('#5fd36a'); }
  } else if (a === 'bow') {
    ctx.translate(-r * .48, -r * .72); ctx.rotate(-.4);
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(s * r * .32, -r * .17); ctx.lineTo(s * r * .32, r * .17); ctx.closePath(); fs('#ff3d8b'); }
    ctx.beginPath(); ctx.arc(0, 0, r * .09, 0, TAU); fs('#ff7ab3');
  } else if (a === 'flower') {
    ctx.translate(r * .52, -r * .7);
    for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.arc(Math.cos(i * 1.047) * r * .15, Math.sin(i * 1.047) * r * .15, r * .11, 0, TAU); fs('#ffffff'); }
    ctx.beginPath(); ctx.arc(0, 0, r * .1, 0, TAU); fs('#ffd23f');
  } else if (a === 'leafcap') {
    for (const [x, rot] of [[-r * .22, -.6], [0, 0], [r * .22, .6]]) { ctx.save(); ctx.translate(x, -r * .98); ctx.rotate(rot); ctx.beginPath(); ctx.ellipse(0, -r * .1, r * .1, r * .2, 0, 0, TAU); fs('#3fbf4f'); ctx.restore(); }
  } else if (a === 'cap') {
    ctx.beginPath(); ctx.arc(0, -r * .5, r * .62, Math.PI * 1.08, Math.PI * 1.92); ctx.closePath(); fs('#ff4a4a');
    ctx.beginPath(); ctx.ellipse(r * .5, -r * .62, r * .38, r * .09, -.15, 0, TAU); fs('#e02e2e');
    ctx.beginPath(); ctx.arc(0, -r * 1.1, r * .07, 0, TAU); fs('#fff');
  } else if (a === 'glasses') {
    ctx.strokeStyle = '#1b1b3a'; ctx.lineWidth = r * .07;
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(s * ex, ey, er * 1.45, 0, TAU); ctx.fillStyle = 'rgba(160,220,255,.25)'; ctx.fill(); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(-ex + er * 1.4, ey - er * .3); ctx.quadraticCurveTo(0, ey - er * .9, ex - er * 1.4, ey - er * .3); ctx.stroke();
  } else if (a === 'headphones') {
    ctx.strokeStyle = O; ctx.lineWidth = r * .14; ctx.beginPath(); ctx.arc(0, -r * .05, r * 1.0, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
    ctx.strokeStyle = '#ff6fb5'; ctx.lineWidth = r * .08; ctx.stroke();
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(s * r * .93, -r * .2, r * .16, r * .26, 0, 0, TAU); fs('#ff6fb5'); }
  } else if (a === 'wizard') {
    ctx.beginPath(); ctx.ellipse(0, -r * .82, r * .55, r * .13, 0, 0, TAU); fs('#5b2bb8');
    ctx.beginPath(); ctx.moveTo(-r * .36, -r * .86); ctx.quadraticCurveTo(-r * .1, -r * 1.3, r * .25, -r * 1.62); ctx.quadraticCurveTo(r * .2, -r * 1.2, r * .36, -r * .86); ctx.closePath(); fs('#7a45e0');
    star(ctx, r * .02, -r * 1.12, r * .11); ctx.fillStyle = '#ffd23f'; ctx.fill();
  } else if (a === 'strawberry') {
    ctx.fillStyle = '#ffe680';
    for (let i = 0; i < 9; i++) { const ang = i * 2.39, d = r * (.35 + (i % 3) * .17); ctx.beginPath(); ctx.ellipse(Math.cos(ang) * d, Math.sin(ang) * d * .8 + r * .1, r * .03, r * .05, ang, 0, TAU); ctx.fill(); }
    star(ctx, 0, -r * .95, r * .32, 5, .45); fs('#3fbf4f');
  } else if (a === 'party') {
    ctx.translate(r * .32, -r * .88); ctx.rotate(.35); ctx.scale(1.35, 1.35);
    ctx.beginPath(); ctx.moveTo(-r * .25, 0); ctx.lineTo(0, -r * .6); ctx.lineTo(r * .25, 0); ctx.closePath(); fs('#3fb6ff');
    ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = r * .06; ctx.beginPath(); ctx.moveTo(-r * .16, -r * .18); ctx.lineTo(r * .12, -r * .28); ctx.moveTo(-r * .08, -r * .38); ctx.lineTo(r * .06, -r * .44); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -r * .62, r * .09, 0, TAU); fs('#ff5fa2');
  } else if (a === 'snowflake') {
    ctx.translate(r * .55, -r * .65); ctx.rotate(tm * .5); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = r * .05;
    for (let i = 0; i < 3; i++) { ctx.rotate(Math.PI / 3); ctx.beginPath(); ctx.moveTo(-r * .2, 0); ctx.lineTo(r * .2, 0); ctx.stroke(); }
  } else if (a === 'gem') {
    ctx.translate(0, -r * .5);
    ctx.beginPath(); ctx.moveTo(0, -r * .14); ctx.lineTo(r * .13, 0); ctx.lineTo(0, r * .16); ctx.lineTo(-r * .13, 0); ctx.closePath(); fs('#7ff0ff');
    ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.beginPath(); ctx.arc(-r * .04, -r * .04, r * .03, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

/* ---------- v18 factions ---------- */
// 0 Весельчаки, 1 Ворчуны, 2 Плаксы, 3 Милашки, 4 Соньки. Level 0..19 stays the economy;
// the art changes at 6 tiers, the small number on a slime is its level.
const NFAC = 11; // + 5 Королевские (rare egg), 6 Домовята (caught in buildings), 7 Водяные (caught fishing), 8 Ледяные, 9 Песчаные, 10 Сладкие (caught on the farm map: Winter valley, Desert, Candy land)
const FCOL = ['#ffc93c', '#ff4a3d', '#3fb6ff', '#ff6fb0', '#a86bff', '#f5b82e', '#c49a6c', '#22cfa8', '#6cc4f5', '#dba638', '#ff7ab5'];
// v18b: no levels on screen — 6 grades; internally a grade sits on one of these economy levels
const G = [0, 3, 7, 11, 15, 19];
const TIER = l => l >= 19 ? 5 : l >= 15 ? 4 : l >= 11 ? 3 : l >= 7 ? 2 : l >= 3 ? 1 : 0;
const TIER_START = G;
const snapG = l => G[TIER(l)], nextG = l => G[Math.min(5, TIER(l) + 1)], prevG = l => G[Math.max(0, TIER(l) - 1)];
const TS = [.74, .9, 1, 1.06, 1.12, 1.18];
const FAC_P = [19, 19, 19, 19, 19, 5, 0, 0, 0, 0, 0]; // egg chances, %; Домовята and Водяные are never in eggs — only caught
function rollFac() {
  const w = FAC_P.slice(); let cb = 0; try { cb = cuteBonus() * 100; } catch (e) { /* ignore */ } w[5] += cb;
  let r = Math.random() * w.reduce((a, b) => a + b, 0);
  for (let f = 0; f < w.length; f++) { r -= w[f]; if (r < 0) return f; }
  return 0;
}
const isRare = f => f === 5;
const isCatch = f => f >= 6; // only caught: 6 in buildings, 7 fishing
// faction strength: a grade-1 baby = 1, every grade doubles (so merging never loses bonus)
const facPow = f => S.board.reduce((a, c) => a + (c && c.k === 's' && (c.f | 0) === f ? Math.pow(2, TIER(c.l)) : 0), 0);
const OLDF = [3, 0, 0, 0, 2, 2, 4, 4, 1, 3, 0, 2, 2, 1, 0, 4, 1, 3, 4, 0]; // old colour -> faction (save migration, decor slimes)
const FMETA = [[[0,0,151,113,74.7,111.5],[155,0,150,114,75.2,112.7],[309,0,150,143,74.8,141.6],[463,0,150,154,74.8,153.6],[617,0,155,145,79.8,144.2],[776,0,169,154,85.0,144.6]],[[0,158,151,112,74.7,111.6],[155,158,150,116,74.8,115.1],[309,158,150,130,74.8,129.0],[463,158,150,144,74.8,143.2],[617,158,152,155,76.7,154.6],[773,158,165,157,79.7,145.8]],[[0,319,150,120,74.7,118.6],[154,319,151,132,75.2,131.5],[309,319,150,124,75.2,123.2],[463,319,150,153,74.8,151.8],[617,319,158,157,80.6,156.2],[779,319,164,177,82.1,168.8]],[[0,500,150,122,74.7,121.3],[154,500,150,121,74.8,120.1],[308,500,150,155,74.8,154.1],[462,500,150,151,74.8,150.0],[616,500,151,164,76.0,163.6],[771,500,158,161,76.7,149.4]],[[0,668,151,98,75.4,96.8],[155,668,151,105,75.3,103.6],[310,668,151,122,74.7,121.4],[465,668,151,118,75.2,116.6],[620,668,152,141,76.1,140.3],[776,668,155,112,75.8,104.6]],[[0,813,150,119,74.5,117.6],[154,813,151,157,74.6,155.2],[309,813,154,169,75.3,167.5],[467,813,150,198,74.7,196.2],[621,813,150,189,75.2,187.2],[775,813,150,164,74.9,162.7]],[[0,1015,151,149,75.4,146.6],[155,1015,150,151,74.6,150.0],[309,1015,151,167,74.7,166.0],[464,1015,151,182,75.3,181.0],[619,1015,155,179,75.7,177.4],[778,1015,150,172,74.8,171.5]],[[0,1201,150,144,74.5,143.3],[154,1201,151,144,75.4,143.3],[309,1201,151,164,74.7,163.1],[464,1201,151,166,74.7,165.8],[619,1201,150,163,74.8,162.4],[773,1201,151,154,75.2,154.1]],[[0,1375,147,139,73.8,132.5],[151,1375,146,163,72.9,159.8],[301,1375,145,180,73.3,176.9],[450,1375,143,190,68.5,183.6],[597,1375,142,190,69.9,181.3],[743,1375,172,190,82.5,175.1]],[[0,1569,150,126,73.5,119.6],[154,1569,147,126,72.9,120.6],[305,1569,148,155,73.5,150.0],[457,1569,145,174,72.7,171.1],[606,1569,168,190,84.8,181.7],[778,1569,166,190,77.3,171.3]],[[0,1763,148,129,73.8,122.4],[152,1763,146,129,73.4,124.5],[302,1763,141,190,70.6,185.4],[447,1763,146,137,73.1,130.9],[597,1763,138,190,76.5,185.7],[739,1763,154,188,74.6,182.8]]];
const FSPR = { img: new Image(), ok: false, sil: null };
FSPR.img.onload = () => {
  FSPR.ok = true;
  try {
    const c = document.createElement('canvas'); c.width = FSPR.img.width; c.height = FSPR.img.height;
    const g = c.getContext('2d'); g.drawImage(FSPR.img, 0, 0); g.globalCompositeOperation = 'source-in'; g.fillStyle = 'rgba(40,16,60,.42)'; g.fillRect(0, 0, c.width, c.height);
    FSPR.sil = c;
  } catch (e) { /* ignore */ }
};
FSPR.img.src = 'assets/factions.webp?v=20'; // bump together with FMETA: an old cached sheet has no new families
function drawFSprite(ctx, f, l, r, o) {
  const m = (FMETA[f] || FMETA[0])[TIER(l)], k = 2.2 * r * TS[TIER(l)] / 150, sq = o.squash || 0;
  const src = o.silhouette ? (FSPR.sil || FSPR.img) : FSPR.img;
  if (o.shadow !== false) { ctx.fillStyle = 'rgba(0,40,0,.16)'; ctx.beginPath(); ctx.ellipse(0, r * .93, r * .95 * TS[TIER(l)], r * .2, 0, 0, TAU); ctx.fill(); }
  ctx.save(); ctx.translate(0, r * .97); ctx.scale(1 + sq, 1 - sq);
  ctx.drawImage(src, m[0], m[1], m[2], m[3], -m[4] * k, -m[5] * k, m[2] * k, m[3] * k);
  ctx.restore();
  if (o.badge && !o.silhouette) {
    const bx = r * .78 * TS[TIER(l)], by = r * .62, br = Math.max(7, r * .3);
    ctx.fillStyle = '#fff'; ctx.strokeStyle = FCOL[f]; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(bx, by, br, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#3a1d4a'; ctx.font = `900 ${br * 1.2}px Nunito,"DejaVu Sans",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(o.badge), bx, by + br * .06);
  }
}
function drawSlime(ctx, x, y, r, lvl, o = {}) {
  if (!o.forest && FSPR.ok && !o.oldArt) {
    ctx.save(); ctx.translate(x, y); if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
    drawFSprite(ctx, o.f !== undefined ? o.f : OLDF[lvl] || 0, lvl, r, o); ctx.restore(); return;
  }
  const L = o.forest ? FLV[lvl] : LV[lvl], deco = o.forest ? null : DECO[lvl], tm = o.time || 0;
  const sq = o.squash || 0, blink = o.blink || 0, lx = o.lx || 0, ly = o.ly || 0;
  ctx.save(); ctx.translate(x, y);
  if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;

  if (o.silhouette) {
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU);
    ctx.fillStyle = 'rgba(0,0,0,.3)'; ctx.fill();
    ctx.lineWidth = Math.max(1, r * .08); ctx.strokeStyle = 'rgba(255,255,255,.25)'; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    ctx.font = `900 ${r * 1.1}px Nunito,"DejaVu Sans",sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('?', 0, r * .06);
    ctx.restore(); return;
  }

  if (deco === 'sun' || deco === 'legend') drawRays(ctx, r, tm, deco === 'sun' ? 'rgba(255,190,40,.9)' : 'rgba(255,240,150,.85)');

  // ground shadow
  if (o.shadow) {
    ctx.fillStyle = 'rgba(0,40,0,.18)';
    ctx.beginPath(); ctx.ellipse(0, r * .95, r * .8, r * .18, 0, 0, TAU); ctx.fill();
  }
  ctx.scale(1 + sq, 1 - sq);
  ctx.translate(0, r * sq);

  let g;
  if (deco === 'rainbow') {
    g = ctx.createLinearGradient(-r, -r, r, r);
    ['#ff5f7e', '#ffb340', '#ffe45c', '#6ee08a', '#4fc3ff', '#a66bff'].forEach((c, i) => g.addColorStop(i / 5, c));
  } else {
    g = ctx.createRadialGradient(-r * .35, -r * .45, r * .05, 0, 0, r * 1.05);
    g.addColorStop(0, L.light); g.addColorStop(.55, L.c); g.addColorStop(1, L.dark);
  }
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fillStyle = g; ctx.fill();
  ctx.lineWidth = Math.max(1.5, r * .07); ctx.strokeStyle = deco === 'rainbow' ? '#7a2a8a' : L.edge; ctx.stroke();

  if (deco === 'cosmic') {
    ctx.save(); ctx.beginPath(); ctx.arc(0, 0, r * .96, 0, TAU); ctx.clip();
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4, d = r * (.3 + (i * 37 % 60) / 100);
      ctx.globalAlpha = .4 + .5 * Math.abs(Math.sin(tm * 2 + i));
      ctx.beginPath(); ctx.arc(Math.cos(a) * d, Math.sin(a) * d, r * (.025 + (i % 3) * .015), 0, TAU); ctx.fill();
    }
    ctx.restore();
  }

  ctx.fillStyle = 'rgba(255,255,255,.6)';
  ctx.beginPath(); ctx.ellipse(-r * .4, -r * .45, r * .26, r * .13, -.7, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(-r * .1, -r * .68, r * .06, 0, TAU); ctx.fill();

  const ex = r * .3, ey = -r * .02, er = r * .16, ink = '#2b1033', lw = Math.max(1.4, r * .065);
  ctx.fillStyle = 'rgba(255,70,120,.32)';
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.ellipse(s * r * .52, r * .2, r * .14, r * .08, 0, 0, TAU); ctx.fill(); }
  if (o.boing) {
    ctx.strokeStyle = ink; ctx.lineWidth = lw * 1.1; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * ex - s * er * .7, ey - er * .6); ctx.lineTo(s * ex + s * er * .5, ey); ctx.lineTo(s * ex - s * er * .7, ey + er * .6); ctx.stroke(); }
  } else if (o.tired) {
    ctx.strokeStyle = ink; ctx.lineWidth = lw; ctx.lineCap = 'round';
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.moveTo(s * ex - er * .7, ey + er * .2); ctx.quadraticCurveTo(s * ex, ey + er * .55, s * ex + er * .7, ey + er * .2); ctx.stroke(); }
  } else if (o.happy) {
    ctx.strokeStyle = ink; ctx.lineWidth = lw; ctx.lineCap = 'round';
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(s * ex, ey + er * .4, er * .75, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); }
  } else {
    for (const s of [-1, 1]) {
      ctx.save(); ctx.translate(s * ex, ey); ctx.scale(1, 1 - blink * .9);
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, er, 0, TAU); ctx.fill();
      const px = lx * er * .35, py = ly * er * .35;
      ctx.fillStyle = ink; ctx.beginPath(); ctx.arc(px, py, er * .62, 0, TAU); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(px - er * .2, py - er * .25, er * .22, 0, TAU); ctx.fill();
      ctx.restore();
    }
  }
  ctx.strokeStyle = ink; ctx.lineWidth = lw; ctx.lineCap = 'round';
  const my = r * .3, kind = o.boing ? 1 : o.tired ? 4 : lvl % 4;
  ctx.beginPath();
  if (kind === 4) { ctx.moveTo(-r * .1, my); ctx.quadraticCurveTo(-r * .05, my - r * .04, 0, my); ctx.quadraticCurveTo(r * .05, my + r * .04, r * .1, my); ctx.stroke(); }
  else if (kind === 0) { ctx.arc(0, my - r * .08, r * .14, Math.PI * .15, Math.PI * .85); ctx.stroke(); }
  else if (kind === 1) { ctx.ellipse(0, my, r * .09, r * .1, 0, 0, TAU); ctx.fillStyle = '#7a1838'; ctx.fill(); }
  else if (kind === 2) {
    ctx.arc(-r * .07, my - r * .05, r * .07, 0, Math.PI); ctx.moveTo(r * .14, my - r * .05);
    ctx.arc(r * .07, my - r * .05, r * .07, 0, Math.PI); ctx.stroke();
  } else { ctx.arc(0, my - r * .08, r * .16, 0, Math.PI); ctx.closePath(); ctx.fillStyle = '#7a1838'; ctx.fill(); ctx.stroke(); }

  if (o.forest) drawFAcc(ctx, r, lvl, tm);
  else if (o.santa && !DECO[lvl]) drawSanta(ctx, r, tm);
  else if (ACC[lvl]) drawAcc(ctx, r, ACC[lvl], tm, ex, ey, er);
  if (o.scarf) drawScarf(ctx, r);
  if (o.tired) { ctx.fillStyle = '#5a6fd8'; ctx.font = `900 ${r * .42}px Nunito,"DejaVu Sans",sans-serif`; ctx.textAlign = 'center'; ctx.fillText('z', r * .75, -r * .7 - Math.sin(tm * 3) * r * .08); ctx.font = `900 ${r * .3}px Nunito,"DejaVu Sans",sans-serif`; ctx.fillText('z', r * 1.0, -r * 1.0 - Math.sin(tm * 3 + 1) * r * .08); }
  if (deco === 'crown') drawCrown(ctx, r);
  if (deco === 'legend') drawCrown(ctx, r, false);
  if (deco === 'flame') {
    ctx.save(); ctx.translate(0, -r * .95);
    const f = 1 + Math.sin(tm * 10) * .08;
    ctx.scale(f, 2 - f);
    ctx.beginPath(); ctx.moveTo(0, -r * .5);
    ctx.bezierCurveTo(r * .35, -r * .1, r * .3, r * .2, 0, r * .2);
    ctx.bezierCurveTo(-r * .3, r * .2, -r * .35, -r * .1, 0, -r * .5);
    ctx.fillStyle = '#ffd23f'; ctx.fill(); ctx.strokeStyle = '#c24a00'; ctx.lineWidth = r * .04; ctx.stroke();
    ctx.restore();
  }
  if (deco === 'star') {
    star(ctx, 0, -r * 1.02, r * .3); ctx.fillStyle = '#fff6a0'; ctx.fill();
    ctx.strokeStyle = '#c28a00'; ctx.lineWidth = r * .04; ctx.stroke();
  }
  if (deco === 'moon') {
    ctx.save(); ctx.translate(r * .1, -r * 1.0);
    ctx.beginPath(); ctx.arc(0, 0, r * .26, 0, TAU); ctx.arc(r * .12, -r * .06, r * .22, 0, TAU, true);
    ctx.fillStyle = '#fff6c0'; ctx.fill('evenodd'); ctx.restore();
  }
  if (deco === 'sparkle' || deco === 'legend' || deco === 'rainbow') {
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 3; i++) {
      const a = tm * .8 + i * 2.1, s = .5 + .5 * Math.sin(tm * 3 + i * 2);
      star(ctx, Math.cos(a) * r * 1.05, Math.sin(a) * r * 1.05, r * .14 * s, 4, .35); ctx.fill();
    }
  }
  ctx.restore();
}

function drawBox(ctx, x, y, s, tm) {
  ctx.save(); ctx.translate(x, y + Math.sin(tm * 3) * 2);
  ctx.rotate(Math.sin(tm * 2.2) * .06);
  ctx.fillStyle = 'rgba(0,40,0,.18)';
  ctx.beginPath(); ctx.ellipse(0, s * .55, s * .5, s * .1, 0, 0, TAU); ctx.fill();
  const g = ctx.createLinearGradient(0, -s * .4, 0, s * .5);
  g.addColorStop(0, '#c99bff'); g.addColorStop(1, '#7b4fe0');
  ctx.fillStyle = g;
  rr(ctx, -s * .42, -s * .2, s * .84, s * .7, s * .1); ctx.fill();
  ctx.fillStyle = '#d6b5ff'; rr(ctx, -s * .48, -s * .34, s * .96, s * .22, s * .08); ctx.fill();
  ctx.fillStyle = '#ffe066';
  ctx.fillRect(-s * .08, -s * .34, s * .16, s * .84);
  ctx.beginPath(); ctx.ellipse(-s * .16, -s * .44, s * .16, s * .1, -.5, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(s * .16, -s * .44, s * .16, s * .1, .5, 0, TAU); ctx.fill();
  ctx.fillStyle = '#fff';
  star(ctx, s * .3, -s * .05, s * .08 * (1 + Math.sin(tm * 4) * .3), 4, .35); ctx.fill();
  ctx.restore();
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/* ---------- Mila (procedural fallback portrait) ---------- */
function drawMila(ctx, x, y, s, emo, tm) {
  // s = head radius; portrait fits in ~ 2.4s wide, 3.2s tall (head center at x,y)
  emo = emo || 'happy';
  const OUT = '#5a2a3a', lw = s * .06;
  ctx.save(); ctx.translate(x, y);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  const hair = ctx.createLinearGradient(-s, -s, s, s * 1.5);
  hair.addColorStop(0, '#ff9ccf'); hair.addColorStop(.55, '#ffb3dc'); hair.addColorStop(1, '#7fe6cf');
  const sway = Math.sin((tm || 0) * 2) * .06;
  // pigtails
  for (const sd of [-1, 1]) {
    ctx.save(); ctx.translate(sd * s * .95, -s * .15); ctx.rotate(sd * (.35 + sway));
    ctx.beginPath(); ctx.ellipse(sd * s * .12, s * .62, s * .38, s * .78, 0, 0, TAU);
    ctx.fillStyle = hair; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = lw; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = s * .05;
    ctx.beginPath(); ctx.arc(sd * s * .05, s * .55, s * .22, Math.PI * 1.1, Math.PI * 1.6); ctx.stroke();
    ctx.fillStyle = '#ffd23f'; star(ctx, 0, 0, s * .17); ctx.fill(); ctx.strokeStyle = '#b8860b'; ctx.lineWidth = s * .03; ctx.stroke();
    ctx.restore();
  }
  // hoodie
  ctx.beginPath();
  ctx.moveTo(-s * 1.05, s * 2.25); ctx.quadraticCurveTo(-s * 1.0, s * 1.05, -s * .35, s * .92);
  ctx.lineTo(s * .35, s * .92); ctx.quadraticCurveTo(s * 1.0, s * 1.05, s * 1.05, s * 2.25); ctx.closePath();
  const hg = ctx.createLinearGradient(0, s * .9, 0, s * 2.2); hg.addColorStop(0, '#cdb8ff'); hg.addColorStop(1, '#9d80f0');
  ctx.fillStyle = hg; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = lw; ctx.stroke();
  // hood collar + strings
  ctx.beginPath(); ctx.ellipse(0, s * .98, s * .55, s * .2, 0, 0, Math.PI); ctx.fillStyle = '#b39cf7'; ctx.fill(); ctx.stroke();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = s * .04;
  ctx.beginPath(); ctx.moveTo(-s * .18, s * 1.1); ctx.lineTo(-s * .2, s * 1.45); ctx.moveTo(s * .18, s * 1.1); ctx.lineTo(s * .2, s * 1.45); ctx.stroke();
  // print slime
  drawSlime(ctx, s * .45, s * 1.68, s * .22, 9, { ly: .3 });
  // neck
  ctx.fillStyle = '#ffd5bf'; ctx.fillRect(-s * .2, s * .7, s * .4, s * .3);
  // back hair
  ctx.beginPath(); ctx.ellipse(0, -s * .05, s * 1.08, s * 1.05, 0, Math.PI * .95, Math.PI * 2.05);
  ctx.fillStyle = hair; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = lw; ctx.stroke();
  // face
  ctx.beginPath(); ctx.ellipse(0, s * .08, s * .9, s * .85, 0, 0, TAU);
  const fg = ctx.createRadialGradient(-s * .2, -s * .1, s * .1, 0, s * .1, s); fg.addColorStop(0, '#fff0e6'); fg.addColorStop(1, '#ffd2bd');
  ctx.fillStyle = fg; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = lw; ctx.stroke();
  // ears hidden by hair; bangs
  ctx.beginPath();
  ctx.moveTo(-s * .98, s * .1);
  ctx.quadraticCurveTo(-s * 1.0, -s * .95, 0, -s * .98);
  ctx.quadraticCurveTo(s * 1.0, -s * .95, s * .98, s * .1);
  ctx.quadraticCurveTo(s * .8, -s * .25, s * .55, -s * .32);
  ctx.quadraticCurveTo(s * .45, -s * .12, s * .3, -s * .08);
  ctx.quadraticCurveTo(s * .2, -s * .38, 0, -s * .4);
  ctx.quadraticCurveTo(-s * .15, -s * .15, -s * .3, -s * .12);
  ctx.quadraticCurveTo(-s * .45, -s * .38, -s * .6, -s * .3);
  ctx.quadraticCurveTo(-s * .85, -s * .2, -s * .98, s * .1);
  ctx.closePath();
  ctx.fillStyle = hair; ctx.fill(); ctx.strokeStyle = OUT; ctx.lineWidth = lw; ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = s * .06;
  ctx.beginPath(); ctx.arc(-s * .1, -s * .1, s * .7, Math.PI * 1.25, Math.PI * 1.45); ctx.stroke();
  // hair clip (slime)
  drawSlime(ctx, s * .62, -s * .62, s * .17, 4, { ly: .3 });

  // eyes
  const ey = s * .2, ex = s * .37;
  const blinkPh = ((tm || 0) % 4.2), closed = blinkPh < .12;
  for (const sd of [-1, 1]) {
    ctx.save(); ctx.translate(sd * ex, ey);
    if (emo === 'happy' || closed) {
      ctx.strokeStyle = OUT; ctx.lineWidth = s * .07;
      ctx.beginPath();
      if (closed && emo !== 'happy') { ctx.moveTo(-s * .16, 0); ctx.quadraticCurveTo(0, s * .06, s * .16, 0); }
      else ctx.arc(0, s * .06, s * .16, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    } else {
      const big = emo === 'surprised' ? 1.12 : 1;
      ctx.beginPath(); ctx.ellipse(0, 0, s * .2 * big, s * .26 * big, 0, 0, TAU); ctx.fillStyle = '#fff'; ctx.fill();
      ctx.strokeStyle = OUT; ctx.lineWidth = s * .04; ctx.stroke();
      const look = emo === 'thinking' ? [s * .05, -s * .06] : [0, s * .02];
      const ig = ctx.createLinearGradient(0, -s * .2, 0, s * .2); ig.addColorStop(0, '#5b3cff'); ig.addColorStop(1, '#3fd0ff');
      ctx.beginPath(); ctx.ellipse(look[0], look[1], s * .15 * big, s * .2 * big, 0, 0, TAU); ctx.fillStyle = ig; ctx.fill();
      ctx.beginPath(); ctx.ellipse(look[0], look[1] + s * .02, s * .08, s * .11, 0, 0, TAU); ctx.fillStyle = '#1b0a40'; ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(look[0] - s * .06, look[1] - s * .08, s * .055, 0, TAU); ctx.fill();
      ctx.beginPath(); ctx.arc(look[0] + s * .05, look[1] + s * .07, s * .028, 0, TAU); ctx.fill();
      // lashes
      ctx.strokeStyle = OUT; ctx.lineWidth = s * .055;
      ctx.beginPath(); ctx.ellipse(0, 0, s * .21 * big, s * .27 * big, 0, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke();
      ctx.lineWidth = s * .035;
      ctx.beginPath(); ctx.moveTo(sd * s * .17, -s * .16); ctx.lineTo(sd * s * .27, -s * .24); ctx.stroke();
    }
    ctx.restore();
  }
  // brows
  ctx.strokeStyle = '#d0609a'; ctx.lineWidth = s * .045;
  for (const sd of [-1, 1]) {
    const by = emo === 'surprised' ? -s * .2 : emo === 'thinking' && sd === 1 ? -s * .16 : -s * .1;
    ctx.beginPath(); ctx.moveTo(sd * s * .24, by + s * .02); ctx.quadraticCurveTo(sd * s * .37, by - s * .05, sd * s * .5, by + s * .01); ctx.stroke();
  }
  // blush
  ctx.fillStyle = 'rgba(255,110,150,.4)';
  for (const sd of [-1, 1]) { ctx.beginPath(); ctx.ellipse(sd * s * .55, s * .45, s * .14, s * .08, 0, 0, TAU); ctx.fill(); }
  // nose
  ctx.fillStyle = 'rgba(200,110,90,.5)'; ctx.beginPath(); ctx.ellipse(0, s * .42, s * .035, s * .025, 0, 0, TAU); ctx.fill();
  // mouth
  ctx.strokeStyle = OUT; ctx.lineWidth = s * .05;
  ctx.beginPath();
  if (emo === 'surprised') { ctx.ellipse(0, s * .6, s * .09, s * .11, 0, 0, TAU); ctx.fillStyle = '#b8325a'; ctx.fill(); ctx.stroke(); }
  else if (emo === 'thinking') { ctx.moveTo(-s * .1, s * .6); ctx.quadraticCurveTo(s * .02, s * .55, s * .12, s * .58); ctx.stroke(); }
  else {
    ctx.moveTo(-s * .2, s * .53); ctx.quadraticCurveTo(0, s * .78, s * .2, s * .53); ctx.closePath();
    ctx.fillStyle = '#b8325a'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, s * .66, s * .08, s * .04, 0, 0, TAU); ctx.fillStyle = '#ff8aa8'; ctx.fill();
  }
  ctx.restore();
}

/* ---------- Farm buildings ---------- */
function gcol(hex, b) {
  if (!b) return hex;
  const [r, g, bb] = hexToRgb(hex), l = (r * .3 + g * .59 + bb * .11) * .78;
  const m = v => Math.round(v * .22 + l * .78);
  return `rgb(${m(r)},${m(g)},${m(bb)})`;
}
const OUTL = '#4a2f1e';
function fillStroke(ctx, fill, lw = 2.5) { ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = OUTL; ctx.lineWidth = lw; ctx.stroke(); }
function plank(ctx, x, y, w, h, a, c) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(a); rr(ctx, -w / 2, -h / 2, w, h, 2); fillStroke(ctx, c, 1.8); ctx.restore();
}
function crack(ctx, x, y, s) {
  ctx.strokeStyle = 'rgba(40,25,15,.7)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 6 * s, y + 7 * s); ctx.lineTo(x + 3 * s, y + 13 * s); ctx.lineTo(x + 9 * s, y + 20 * s);
  ctx.moveTo(x + 6 * s, y + 7 * s); ctx.lineTo(x + 13 * s, y + 9 * s); ctx.stroke();
}
function weeds(ctx, x, y, b) {
  ctx.strokeStyle = b ? '#6d7a3a' : '#2f9a3a'; ctx.lineWidth = 2;
  for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(x + i * 4, y); ctx.quadraticCurveTo(x + i * 5, y - 8, x + i * 7, y - 12 - (i & 1) * 4); ctx.stroke(); }
}
function shadowE(ctx, w) { ctx.fillStyle = 'rgba(20,60,10,.22)'; ctx.beginPath(); ctx.ellipse(0, 0, w, w * .18, 0, 0, TAU); ctx.fill(); }

const BUILD_DRAW = {
  fence(ctx, b) {
    if (!b && typeof BGI !== 'undefined' && BGI.fence && BGI.fence.complete && BGI.fence.naturalWidth) {
      const tw = 145, th = 62, step = 111;
      for (let k = 0; k < 3; k++) ctx.drawImage(BGI.fence, -183 + k * step, -th + 10, tw, th);
      return;
    }
    const wood = gcol('#e0a868', b), dark = gcol('#b97a3e', b);
    for (let i = 0; i < 9; i++) {
      const x = -176 + i * 44, broke = b && (i % 3 === 1);
      if (i < 8) {
        if (b && i % 2 === 0) plank(ctx, x + 22, -12, 44, 7, .35, wood);
        else { plank(ctx, x + 22, -30, 46, 7, 0, wood); plank(ctx, x + 22, -14, 46, 7, 0, wood); }
      }
      ctx.save(); ctx.translate(x, 0); ctx.rotate(broke ? .25 : 0);
      ctx.beginPath(); ctx.moveTo(-5, 0); ctx.lineTo(-5, broke ? -24 : -40); ctx.lineTo(0, broke ? -28 : -46); ctx.lineTo(5, broke ? -24 : -40); ctx.lineTo(5, 0); ctx.closePath();
      fillStroke(ctx, dark, 1.8); ctx.restore();
    }
    if (b) { weeds(ctx, -120, 0, b); weeds(ctx, 60, 0, b); weeds(ctx, 150, 0, b); }
    else { for (const x of [-140, -40, 90]) { ctx.fillStyle = ['#ff6fa8', '#ffd23f', '#9b7bff'][(x + 140) % 3]; ctx.beginPath(); ctx.arc(x, -4, 4, 0, TAU); ctx.fill(); } }
  },
  well(ctx, b, tm) {
    shadowE(ctx, 42);
    const st = gcol('#b8b2a8', b), st2 = gcol('#948d82', b), wood = gcol('#a8703c', b), roof = gcol('#d9573e', b);
    rr(ctx, -32, -36, 64, 36, 6); fillStroke(ctx, st);
    ctx.fillStyle = st2; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) { rr(ctx, -30 + c * 16 + (r % 2) * 8, -34 + r * 11, 13, 8, 3); ctx.fill(); }
    ctx.beginPath(); ctx.ellipse(0, -36, 32, 9, 0, 0, TAU); fillStroke(ctx, st);
    ctx.beginPath(); ctx.ellipse(0, -36, 25, 6, 0, 0, TAU); ctx.fillStyle = b ? '#3d3a35' : '#3a8ee0'; ctx.fill();
    if (!b) { ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.beginPath(); ctx.ellipse(-6 + Math.sin(tm * 2) * 3, -37, 6, 1.6, 0, 0, TAU); ctx.fill(); }
    ctx.save(); ctx.translate(-27, -36); ctx.rotate(b ? -.25 : 0); rr(ctx, -4, -58, 8, 58, 2); fillStroke(ctx, wood, 1.8); ctx.restore();
    rr(ctx, 23, -94, 8, 58, 2); fillStroke(ctx, wood, 1.8);
    ctx.save(); ctx.translate(0, -96); ctx.rotate(b ? .22 : 0);
    ctx.beginPath(); ctx.moveTo(-46, 8); ctx.lineTo(0, -22); ctx.lineTo(46, 8); ctx.closePath(); fillStroke(ctx, roof);
    if (b) { ctx.fillStyle = '#3a2b22'; ctx.beginPath(); ctx.moveTo(-8, -6); ctx.lineTo(8, -8); ctx.lineTo(4, 4); ctx.lineTo(-10, 4); ctx.fill(); }
    ctx.restore();
    if (!b) { ctx.strokeStyle = '#6b4220'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(0, -92); ctx.lineTo(0, -66); ctx.stroke(); rr(ctx, -7, -66, 14, 12, 2); fillStroke(ctx, '#c98b4a', 1.5); }
    if (b) weeds(ctx, 30, 0, b);
  },
  barn(ctx, b) {
    shadowE(ctx, 62);
    const red = gcol('#d94f3d', b), roof = gcol('#7a4030', b), wh = gcol('#fff4e0', b);
    rr(ctx, -55, -78, 110, 78, 4); fillStroke(ctx, red);
    ctx.strokeStyle = 'rgba(0,0,0,.15)'; ctx.lineWidth = 1.5;
    for (let x = -45; x < 55; x += 11) { ctx.beginPath(); ctx.moveTo(x, -76); ctx.lineTo(x, -2); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(-64, -74); ctx.lineTo(-46, -112); ctx.lineTo(0, -132); ctx.lineTo(46, -112); ctx.lineTo(64, -74); ctx.closePath(); fillStroke(ctx, roof);
    // door
    ctx.save(); ctx.translate(0, 0); if (b) { ctx.translate(-12, 0); ctx.rotate(-.12); }
    rr(ctx, -24, -50, 48, 50, 2); fillStroke(ctx, red);
    ctx.strokeStyle = wh; ctx.lineWidth = 4; rr(ctx, -22, -48, 44, 46, 1); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-22, -48); ctx.lineTo(22, -2); ctx.moveTo(22, -48); ctx.lineTo(-22, -2); ctx.stroke();
    ctx.restore();
    rr(ctx, -12, -102, 24, 18, 3); fillStroke(ctx, b ? '#3a2b22' : '#ffd77a', 2);
    if (b) {
      ctx.fillStyle = '#2c2018';
      ctx.beginPath(); ctx.moveTo(-40, -106); ctx.lineTo(-24, -116); ctx.lineTo(-18, -100); ctx.lineTo(-34, -96); ctx.fill();
      ctx.beginPath(); ctx.moveTo(26, -112); ctx.lineTo(40, -104); ctx.lineTo(34, -92); ctx.fill();
      plank(ctx, 36, -40, 34, 7, .7, gcol('#b97a3e', b)); weeds(ctx, -48, 0, b); weeds(ctx, 50, 0, b);
    }
  },
  windmill(ctx, b, tm) {
    shadowE(ctx, 40);
    const stone = gcol('#f1dfbf', b), cap = gcol('#5d7bff', b), blade = gcol('#fff7e6', b), wood = gcol('#a8703c', b);
    ctx.beginPath(); ctx.moveTo(-32, 0); ctx.lineTo(-20, -110); ctx.lineTo(20, -110); ctx.lineTo(32, 0); ctx.closePath(); fillStroke(ctx, stone);
    rr(ctx, -9, -30, 18, 30, 8); fillStroke(ctx, b ? '#3a2b22' : '#a8703c', 2);
    ctx.beginPath(); ctx.arc(0, -70, 7, 0, TAU); fillStroke(ctx, b ? '#3a2b22' : '#8fd3ff', 2);
    ctx.beginPath(); ctx.ellipse(0, -112, 26, 18, 0, Math.PI, TAU); fillStroke(ctx, cap);
    if (b) crack(ctx, 8, -90, 1.2);
    if (!b && typeof bgOk === 'function' && bgOk('sails')) {
      ctx.save(); ctx.translate(0, -112); ctx.rotate(tm * 1.2); ctx.drawImage(BGI.sails, -63, -63, 126, 126); ctx.restore();
      return;
    }
    ctx.save(); ctx.translate(0, -112);
    ctx.rotate(b ? .4 : tm * 1.2);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(TAU / 4);
      if (b && (i === 1 || i === 2)) { if (i === 1) { rr(ctx, -3, 0, 6, 26, 2); fillStroke(ctx, wood, 1.5); } continue; }
      rr(ctx, -3, 0, 6, 70, 2); fillStroke(ctx, wood, 1.5);
      rr(ctx, 3, 14, 16, 54, 2); fillStroke(ctx, blade, 1.5);
      ctx.strokeStyle = 'rgba(0,0,0,.2)'; ctx.lineWidth = 1;
      for (let k = 22; k < 66; k += 9) { ctx.beginPath(); ctx.moveTo(3, k); ctx.lineTo(19, k); ctx.stroke(); }
    }
    ctx.restore();
    ctx.beginPath(); ctx.arc(0, -112, 6, 0, TAU); fillStroke(ctx, '#ffd23f', 2);
  },
  house(ctx, b, tm) {
    shadowE(ctx, 74);
    const wall = gcol('#ffe3b3', b), roof = gcol('#ff8a3d', b), roof2 = gcol('#e2652a', b), win = b ? '#3a2b22' : '#8fd3ff', door = gcol('#a8603c', b);
    rr(ctx, -64, -82, 128, 82, 4); fillStroke(ctx, wall);
    rr(ctx, 30, -150, 18, 40, 2); fillStroke(ctx, gcol('#c0573e', b));
    ctx.beginPath(); ctx.moveTo(-78, -78); ctx.lineTo(0, -148); ctx.lineTo(78, -78); ctx.closePath(); fillStroke(ctx, roof);
    ctx.strokeStyle = roof2; ctx.lineWidth = 2;
    for (let k = 1; k < 4; k++) { ctx.beginPath(); ctx.moveTo(-78 + k * 18, -78 - k * 16); ctx.lineTo(78 - k * 18, -78 - k * 16); ctx.stroke(); }
    if (!b) { ctx.fillStyle = 'rgba(255,255,255,.6)'; for (let k = 0; k < 3; k++) { const yy = -165 - ((tm * 12 + k * 14) % 42); ctx.globalAlpha = 1 - ((tm * 12 + k * 14) % 42) / 42; ctx.beginPath(); ctx.arc(40 + Math.sin(tm + k) * 4, yy, 6 + k * 1.5, 0, TAU); ctx.fill(); } ctx.globalAlpha = 1; }
    for (const wx of [-42, 42]) {
      rr(ctx, wx - 15, -64, 30, 26, 3); fillStroke(ctx, win, 2.2);
      if (!b) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(wx, -64); ctx.lineTo(wx, -38); ctx.moveTo(wx - 15, -51); ctx.lineTo(wx + 15, -51); ctx.stroke(); ctx.fillStyle = '#ff6fa8'; rr(ctx, wx - 16, -38, 32, 6, 2); ctx.fill(); }
      else { plank(ctx, wx, -51, 36, 6, .5, gcol('#b97a3e', b)); plank(ctx, wx, -51, 36, 6, -.5, gcol('#b97a3e', b)); }
    }
    rr(ctx, -13, -44, 26, 44, 3); fillStroke(ctx, b ? '#2c2018' : door, 2.2);
    if (!b) { ctx.fillStyle = '#ffd23f'; ctx.beginPath(); ctx.arc(7, -22, 2.5, 0, TAU); ctx.fill(); }
    rr(ctx, -22, -4, 44, 6, 2); fillStroke(ctx, gcol('#c98b4a', b), 1.5);
    if (b) {
      ctx.fillStyle = '#2c2018';
      ctx.beginPath(); ctx.moveTo(-40, -100); ctx.lineTo(-22, -112); ctx.lineTo(-16, -96); ctx.lineTo(-30, -92); ctx.fill();
      ctx.beginPath(); ctx.moveTo(14, -122); ctx.lineTo(30, -110); ctx.lineTo(16, -104); ctx.fill();
      crack(ctx, -60, -30, 1); weeds(ctx, -58, 0, b); weeds(ctx, 56, 0, b);
    } else { for (const fx of [-50, -34, 36, 52]) { ctx.fillStyle = '#2f9a3a'; ctx.beginPath(); ctx.arc(fx, -4, 7, 0, TAU); ctx.fill(); ctx.fillStyle = fx < 0 ? '#ff6fa8' : '#ffd23f'; ctx.beginPath(); ctx.arc(fx, -8, 3, 0, TAU); ctx.fill(); } }
  },
  greenhouse(ctx, b, tm) {
    shadowE(ctx, 60);
    const frame = gcol('#ffffff', b);
    rr(ctx, -56, -14, 112, 14, 3); fillStroke(ctx, gcol('#a8703c', b), 2);
    ctx.beginPath(); ctx.moveTo(-52, -14); ctx.lineTo(-52, -50); ctx.quadraticCurveTo(-52, -84, 0, -86); ctx.quadraticCurveTo(52, -84, 52, -50); ctx.lineTo(52, -14); ctx.closePath();
    ctx.fillStyle = b ? 'rgba(90,90,80,.55)' : 'rgba(170,230,255,.5)'; ctx.fill();
    // plants
    for (let i = 0; i < 6; i++) {
      const px = -40 + i * 16;
      ctx.fillStyle = b ? '#7a6a3a' : '#38b04a'; ctx.beginPath(); ctx.arc(px, -24, 9, 0, TAU); ctx.fill();
      if (!b) { ctx.fillStyle = ['#ff5470', '#ffd23f', '#ff8fd8'][i % 3]; ctx.beginPath(); ctx.arc(px + 3, -28 + Math.sin(tm * 2 + i) * 1, 3.2, 0, TAU); ctx.fill(); }
    }
    ctx.strokeStyle = OUTL; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(-52, -14); ctx.lineTo(-52, -50); ctx.quadraticCurveTo(-52, -84, 0, -86); ctx.quadraticCurveTo(52, -84, 52, -50); ctx.lineTo(52, -14); ctx.stroke();
    ctx.strokeStyle = frame; ctx.lineWidth = 3;
    for (const fx of [-26, 0, 26]) { ctx.beginPath(); ctx.moveTo(fx, -14); ctx.lineTo(fx, -84 + Math.abs(fx) * .25); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(-52, -50); ctx.lineTo(52, -50); ctx.stroke();
    if (!b) { ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-40, -70); ctx.lineTo(-30, -78); ctx.stroke(); }
    else { crack(ctx, -44, -76, 1.1); crack(ctx, 12, -70, 1); weeds(ctx, 50, 0, b); }
  },
  pond(ctx, b, tm) {
    ctx.beginPath(); ctx.ellipse(0, -18, 82, 32, 0, 0, TAU);
    ctx.fillStyle = b ? '#8a7656' : '#6ccf5a'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, -18, 74, 26, 0, 0, TAU);
    if (b) { ctx.fillStyle = '#6e5a3e'; ctx.fill(); crack(ctx, -30, -34, 1); crack(ctx, 20, -30, .9); weeds(ctx, -60, -6, b); }
    else {
      const wg = ctx.createLinearGradient(0, -44, 0, 8); wg.addColorStop(0, '#7fd6ff'); wg.addColorStop(1, '#2f8de0');
      ctx.fillStyle = wg; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2;
      for (let k = 0; k < 3; k++) { const ph = (tm * .5 + k / 3) % 1; ctx.globalAlpha = 1 - ph; ctx.beginPath(); ctx.ellipse(-30 + k * 25, -18, 6 + ph * 14, 2 + ph * 4, 0, 0, TAU); ctx.stroke(); }
      ctx.globalAlpha = 1;
      for (const [lx, ly] of [[40, -10], [-50, -24], [10, -32]]) { ctx.fillStyle = '#3fbf4f'; ctx.beginPath(); ctx.arc(lx, ly, 7, .4, TAU - .2); ctx.lineTo(lx, ly); ctx.fill(); }
      ctx.fillStyle = '#ff8fd8'; ctx.beginPath(); ctx.arc(42, -13, 3, 0, TAU); ctx.fill();
    }
    // bridge
    const wood = gcol('#c98b4a', b);
    if (!b) {
      ctx.beginPath(); ctx.moveTo(-14, -2); ctx.quadraticCurveTo(-14, -48, 0, -50); ctx.quadraticCurveTo(14, -48, 14, -2);
      ctx.lineWidth = 16; ctx.strokeStyle = OUTL; ctx.stroke(); ctx.lineWidth = 12; ctx.strokeStyle = wood; ctx.stroke();
    } else { plank(ctx, -10, -20, 30, 6, .8, wood); plank(ctx, 14, -12, 24, 6, -.4, wood); }
  },
  fountain(ctx, b, tm) {
    shadowE(ctx, 56);
    const st = gcol('#d8d2c8', b), st2 = gcol('#b8b2a8', b);
    ctx.beginPath(); ctx.ellipse(0, -10, 54, 16, 0, 0, TAU); fillStroke(ctx, st2);
    rr(ctx, -54, -24, 108, 14, 6); fillStroke(ctx, st);
    ctx.beginPath(); ctx.ellipse(0, -24, 54, 14, 0, 0, TAU); fillStroke(ctx, st);
    ctx.beginPath(); ctx.ellipse(0, -24, 46, 10, 0, 0, TAU); ctx.fillStyle = b ? '#5a564e' : '#3fa8f0'; ctx.fill();
    rr(ctx, -8, -56, 16, 32, 3); fillStroke(ctx, st);
    ctx.beginPath(); ctx.ellipse(0, -56, 24, 7, 0, 0, TAU); fillStroke(ctx, st);
    if (b) {
      ctx.beginPath(); ctx.arc(0, -76, 18, 0, TAU); fillStroke(ctx, '#9a948a'); crack(ctx, -8, -90, .9); crack(ctx, 20, -28, 1);
    } else {
      drawSlime(ctx, 0, -77, 18, 10, { time: tm, ly: .3 });
      ctx.strokeStyle = 'rgba(140,210,255,.9)'; ctx.lineWidth = 3;
      for (const sd of [-1, 1]) for (let k = 0; k < 2; k++) {
        ctx.beginPath(); ctx.moveTo(sd * 10, -96); ctx.quadraticCurveTo(sd * (30 + k * 8), -118 + Math.sin(tm * 6 + k) * 3, sd * (40 + k * 6), -30); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(255,255,255,.8)';
      for (let k = 0; k < 6; k++) { const a = tm * 3 + k; ctx.beginPath(); ctx.arc(Math.cos(a) * 34, -26 + Math.sin(a * 2) * 2, 2, 0, TAU); ctx.fill(); }
    }
  },
};
function drawChest(ctx, x, y, s, tm) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(tm * 4) * .05);
  ctx.fillStyle = 'rgba(255,220,100,.35)';
  ctx.save(); ctx.rotate(tm * .6);
  for (let i = 0; i < 10; i++) { ctx.rotate(TAU / 10); ctx.beginPath(); ctx.moveTo(-s * .1, -s * .5); ctx.lineTo(0, -s * 1.1); ctx.lineTo(s * .1, -s * .5); ctx.fill(); }
  ctx.restore();
  rr(ctx, -s * .55, -s * .1, s * 1.1, s * .55, s * .08); fillStroke(ctx, '#c9772b', s * .05);
  ctx.beginPath(); ctx.moveTo(-s * .55, -s * .1); ctx.quadraticCurveTo(-s * .55, -s * .55, 0, -s * .55); ctx.quadraticCurveTo(s * .55, -s * .55, s * .55, -s * .1); ctx.closePath();
  fillStroke(ctx, '#e08a35', s * .05);
  ctx.fillStyle = '#ffd23f';
  rr(ctx, -s * .58, -s * .14, s * 1.16, s * .1, s * .03); ctx.fill();
  rr(ctx, -s * .1, -s * .25, s * .2, s * .3, s * .04); fillStroke(ctx, '#ffd23f', s * .04);
  ctx.restore();
}

window.FarmArt = { drawSlime, drawBox, drawMila, BUILD_DRAW, drawChest, LV, MAX };
if (!document.getElementById('game')) return;

/* ---------- Text ---------- */
const NAMES = {
  ru: ['Капелька', 'Пузырик', 'Мармеладка', 'Желейка', 'Мятик', 'Голубчик', 'Черничка', 'Фиалка', 'Клубничка', 'Зефирка',
    'Король Слайм', 'Льдинка', 'Изумрудик', 'Огонёк', 'Звездочёт', 'Лунатик', 'Солнышко', 'Радужка', 'Космо', 'Легенда'],
  en: ['Droplet', 'Bubbly', 'Gummy', 'Jelly', 'Minty', 'Bluey', 'Blueberry', 'Violet', 'Strawberry', 'Marshmallow',
    'King Slime', 'Icy', 'Emerald', 'Sparky', 'Stargazer', 'Moony', 'Sunny', 'Rainbow', 'Cosmo', 'Legend'],
};
const LORE = {
  ru: ['Самая первая капля на ферме. Всегда голодная!', 'Любит лопать пузыри и хихикать.', 'Пахнет апельсином. Только не ешь его!',
    'Дрожит от радости, когда видит монетки.', 'Свежий, как утро на ферме.', 'Мечтает однажды увидеть море.',
    'Тайком собирает чернику с соседских кустов.', 'Поёт песни по вечерам. Немного фальшиво.', 'Самый сладкий слайм в округе.',
    'Мягкий, как облачко. Обожает обнимашки.', 'Носит корону бабушки. Очень важный!', 'Пришёл с северных гор. Холодный, но добрый.',
    'Блестит так, что соседи надевают очки.', 'Горячий характер! Греет всю ферму зимой.', 'Знает каждую звезду по имени.',
    'Не спит по ночам и светится в темноте.', 'С ним на ферме всегда лето.', 'Говорят, он исполняет желания.',
    'Прилетел из далёкой галактики. Скучает по дому.', 'Легендарный слайм из бабушкиных сказок. Ты сделала невозможное!'],
  en: ['The very first drop on the farm. Always hungry!', 'Loves popping bubbles and giggling.', 'Smells like orange. Do not eat it!',
    'Wobbles with joy at the sight of coins.', 'Fresh as a farm morning.', 'Dreams of seeing the sea one day.',
    'Secretly picks berries from the neighbor\'s bushes.', 'Sings songs at night. A bit off-key.', 'The sweetest slime around.',
    'Soft as a cloud. Loves hugs.', 'Wears Grandma\'s crown. Very important!', 'Came from the northern mountains. Cold but kind.',
    'Shines so bright the neighbors wear sunglasses.', 'Hot temper! Warms the whole farm in winter.', 'Knows every star by name.',
    'Stays up all night and glows in the dark.', 'With him it is always summer on the farm.', 'They say he grants wishes.',
    'Flew in from a distant galaxy. Misses home.', 'The legendary slime from Grandma\'s tales. You did the impossible!'],
};
const BUILDS = [
  { id: 'fence', x: 200, y: 636, cost: 150, w: 370, h: 52, ru: 'Забор', en: 'Fence' },
  { id: 'well', x: 320, y: 418, cost: 1500, w: 96, h: 126, ru: 'Колодец', en: 'Well' },
  { id: 'barn', x: 78, y: 352, cost: 12e3, w: 130, h: 136, ru: 'Амбар', en: 'Barn' },
  { id: 'windmill', x: 334, y: 300, cost: 1e5, w: 120, h: 190, ru: 'Мельница', en: 'Windmill' },
  { id: 'house', x: 192, y: 292, cost: 9e5, w: 160, h: 170, ru: 'Бабушкин дом', en: 'Grandma\'s house' },
  { id: 'greenhouse', x: 88, y: 548, cost: 8e6, w: 120, h: 92, ru: 'Теплица', en: 'Greenhouse' },
  { id: 'pond', x: 296, y: 568, cost: 8e7, w: 170, h: 70, ru: 'Пруд', en: 'Pond' },
  { id: 'fountain', x: 196, y: 462, cost: 1e9, w: 116, h: 120, ru: 'Фонтан', en: 'Fountain' },
];
const BONUS = .1;
const DECOR_IDS = ['daisy', 'tulip', 'shroom', 'balloon', 'sunflower', 'bell', 'bear', 'lantern', 'rainbow', 'star', 'crystal', 'crown', 'xtree', 'snowman', 'present', 'santa'];
const SAY = {
  ru: {
    mila: 'Мила', note: 'Записка бабушки',
    intro: [['surprised', 'Ого… Бабушкина ферма совсем развалилась!'], ['happy', 'Зато смотри — слаймы! Какие милые!'],
      ['thinking', 'Бабушка писала: если соединить двух одинаковых, они вырастут. Давай попробуем!']],
    firstMerge: [['surprised', 'Он вырос! И приносит монетки!'], ['happy', 'Покупай слаймов кнопкой «Купить» и соединяй их. А задания я буду писать сверху!']],
    firstRepair: [['thinking', 'Забор совсем сломан… Нажми кнопку «Ферма» внизу и почини его!']],
    repaired: ['Ура! Забор как новенький. Теперь слаймы не разбегутся!', 'Вода! Слаймы обожают купаться.', 'Амбар готов! Здесь слаймы будут спать.',
      'Мельница крутится! Совсем как в детстве у бабушки.', 'Бабушкин дом… Я будто снова маленькая.', 'Теплица! Вырастим самые вкусные ягоды для слаймов.',
      'Пруд ожил! Смотри, кувшинки!', 'Фонтан с Королём Слаймом… Бабушка, ты бы гордилась!'],
    notes: ['«Слаймы любят, когда их гладят. Погладь — и они поделятся монеткой.»', '«В колодце живёт эхо. Крикни своё желание — и оно сбудется.»',
      '«Самые редкие слаймы появляются у тех, кто не сдаётся.»', '«Мельницу построил твой дедушка. Он говорил: ветер всегда возвращается.»',
      '«Под половицей в спальне — моя книга сказок. Прочитай про Легендарного слайма.»', '«Слаймы растут быстрее, когда рядом цветы.»',
      '«В этом пруду я впервые встретила Короля Слайма.»', '«Если ты читаешь это — ферма снова живая. Теперь она твоя. Вырасти Легенду!»'],
    legend: [['surprised', 'Это… Легендарный слайм! Он правда существует!'], ['happy', 'Спасибо тебе! Без тебя я бы не справилась. Бабушка была бы счастлива!']],
  },
  en: {
    mila: 'Mila', note: 'Grandma\'s note',
    intro: [['surprised', 'Whoa… Grandma\'s farm has totally fallen apart!'], ['happy', 'But look — slimes! So cute!'],
      ['thinking', 'Grandma wrote that two matching slimes merge and grow. Let\'s try!']],
    firstMerge: [['surprised', 'It grew! And it makes coins!'], ['happy', 'Buy slimes with the «Buy» button and merge them. I\'ll write tasks at the top!']],
    firstRepair: [['thinking', 'The fence is totally broken… Tap «Farm» below and repair it!']],
    repaired: ['Yay! The fence is brand new. Now the slimes won\'t run away!', 'Water! Slimes love to bathe.', 'The barn is ready! The slimes will sleep here.',
      'The windmill is spinning! Just like when I was little.', 'Grandma\'s house… I feel like a kid again.', 'A greenhouse! We\'ll grow the tastiest berries for the slimes.',
      'The pond is alive! Look, water lilies!', 'A fountain with the King Slime… Grandma, you\'d be proud!'],
    notes: ['"Slimes love to be petted. Pet them and they\'ll share a coin."', '"An echo lives in the well. Shout your wish and it will come true."',
      '"The rarest slimes appear to those who never give up."', '"Your grandpa built the windmill. He used to say: the wind always comes back."',
      '"Under the bedroom floorboard is my book of tales. Read about the Legendary Slime."', '"Slimes grow faster when flowers are near."',
      '"In this pond I first met the King Slime."', '"If you are reading this, the farm is alive again. It is yours now. Grow the Legend!"'],
    legend: [['surprised', 'It\'s… the Legendary Slime! It really exists!'], ['happy', 'Thank you! I couldn\'t have done it without you. Grandma would be so happy!']],
  },
};
const TEXT = {
  ru: { perSec: 'в сек', buy: 'Купить', start: 'Поехали!', level: 'Уровень', farm: 'Ферма', slimes: 'Слаймы', shopB: 'Магазин', bagB: 'Сумка',
    letterTitle: 'Милая моя Мила!',
    letterText: 'Я оставляю тебе свою волшебную ферму. Она давно заброшена, но слаймы всё ещё живут там и ждут тебя. Соединяй их — и они будут расти. Почини ферму, и она снова оживёт. А если очень постараешься — встретишь Легендарного слайма из моих сказок.',
    letterSign: 'Люблю тебя! Твоя бабушка',
    newSlime: 'Новый слайм!', great: 'Ура!', welcomeBack: 'С возвращением!', offlineText: 'Пока тебя не было, слаймы трудились и собрали:',
    collect: 'Забрать', collectX2: 'Забрать x2', slimepedia: 'Слаймопедия', close: 'Закрыть', full: 'Нет места! Соедини слаймов',
    noMoney: 'Не хватает монет', drag: 'Перетащи на такого же!', boostOn: 'Доход x2!', giftGot: 'Подарок!', tapBox: 'Открой подарок!',
    afterRepair: 'Так будет после починки:', repair: 'Починить', repaired: 'Починено ✓', first: 'Сначала почини:', bonus: '+10% к доходу',
    levelUp: 'Новый уровень!', claim: 'Забрать!',
    q_fmerge: 'Соедини лесных слаймов 🌲 (тропинка слева на ферме)', q_exp: 'Отправь слаймов в экспедицию 🧭', q_expdone: 'Забери находки из экспедиции 🧭', q_mg: 'Сыграй в мини-игру на мельнице или пруду', q_mill: 'Сыграй в мини-игру на мельнице 🌾', q_brew: 'Свари зелье в бабушкиной лаборатории', q_drink: 'Выпей зелье из сумки 🎒', q_bup: 'Улучши постройку 🔨', q_rebirth: 'Отправь ферму в «Звёздный сад» 🌟',
    q_merge: 'Соедини слаймов', q_buy: 'Купи слаймов', q_tap: 'Погладь слаймов (нажми на них)', q_gift: 'Открой подарки',
    q_level: 'Вырасти: ', q_restore: 'Почини: ', tapToRepair: 'Почини!',
    bugCome: 'Жук напал на слайма! Тапай по жуку!', bugSplit: 'Жук разделил слайма! Собери его обратно', bugDead: 'Жук побеждён!', bugStole: 'Жук утащил немного монет!',
    fatCome: 'Слайм-толстяк! Лопни его!', fatPop: 'Из толстяка высыпались малыши!', tumCome: 'Перекати-поле! Тапай без остановки!', tapTap: 'Тапай!',
    forestBtn: 'Лес слаймов', setTitle: 'Настройки', toFarmBtn: 'На ферму', lockTitle: 'Ферма открыта в другом месте', lockText: 'Похоже, игра запущена в другом окне или на другом устройстве. Чтобы прогресс не перепутался, продолжи здесь — мы загрузим последнее сохранение.', lockBtn: 'Играть здесь',
    d_bug: 'Победи жуков', d_fat: 'Лопни слайма-толстяка', a_stars: 'Звездочёт', ad_stars: 'Собери звёзд: {n}', a_bug: 'Жукобой', a_fat: 'Лопатель толстяков', ad_bug: 'Победи жуков: {n}', ad_fat: 'Лопни толстяков: {n}',
    starMerge: 'Две Легенды стали звездой! +1 ⭐', starSay: 'Две Легенды превратились в звезду! Звёзды навсегда увеличивают доход фермы.',
    rbTitle: 'Звёздный сад', rbText: 'Отправь слаймов в бабушкину сказку — и они вернутся звёздами! Ферма начнётся заново, но звёзды навсегда ускорят доход.',
    rbNow: 'Звёзд сейчас', rbInc: 'к доходу', rbAfter: 'станет', rbGo: 'Отправить в сказку', rbNeed: 'Перерождение откроется, когда вырастишь слайма',
    rbKeep: 'Останутся: звёзды, постройки и их уровни, декор, эссенция, зелья, коллекция, достижения, уровень игрока и пойманные слаймы (переедут в сумку)',
    rbReset: 'Начнутся заново: монеты и обычные слаймы — в загоне, в банках и в походах', rbSay: 'Новая весна на ферме! У нас уже {n} ⭐ — теперь всё будет расти быстрее!',
    upTitle: 'Улучшения построек', upText: 'Каждый уровень постройки даёт +5% к доходу. Улучшение идёт по таймеру — одно за раз.',
    upLv: 'ур.', upMin: 'мин', upPer: 'за уровень', upMax: 'Максимальный уровень', upBusy: 'Сначала дождись текущего улучшения', upDone: 'улучшено до ур.', upNone: 'Сначала почини постройки',
    mergeAll: 'Соединить', tiredHint: 'Слайм устал! Погладь других, а он отдохнёт', slotOrder: 'Сначала открой соседнюю грядку',
    slotTitle: 'Больше места', slotText: 'Расширь загон: ещё одно место для выросшего слайма! (Малыши 1-й ступени и яйца места не занимают.)', slotAd: 'Открыть за рекламу',
    needSlime: 'Нужен слайм:', wildCome: 'Дикий слайм в загоне! Лови!', wildGot: 'Дикий слайм пойман!', catchMe: 'Поймай!',
    ghostTitle: 'Прозрачный слайм!', ghostText: 'Ты поймал редкого прозрачного слайма! Целые сутки он живёт на ферме и даёт +25% к доходу.',
    dailyTitle: 'Задания дня', dailySub: 'Обновляются каждый день', dChest: 'Сундук',
    d_merge: 'Соедини слаймов', d_tap: 'Погладь слаймов', d_buy: 'Купи слаймов', d_gift: 'Открой подарки', d_wild: 'Поймай дикого слайма', d_ghost: 'Поймай прозрачного слайма',
    achTitle: 'Достижения',
    a_earned: 'Богатей', a_merge: 'Мастер слияния', a_tap: 'Лучший друг', a_collect: 'Коллекционер', a_build: 'Мастер на все руки',
    a_wild: 'Ловец', a_ghost: 'Охотник за прозрачными', a_level: 'Опытный фермер', a_gift: 'Распаковщик', a_slots: 'Огородник',
    ad_earned: 'Заработай {n} монет', ad_merge: 'Соедини слаймов {n} раз', ad_tap: 'Погладь слаймов {n} раз', ad_collect: 'Открой {n} видов слаймов',
    ad_build: 'Почини построек: {n}', ad_wild: 'Поймай диких слаймов: {n}', ad_ghost: 'Поймай прозрачных слаймов: {n}', ad_level: 'Достигни уровня {n}',
    ad_gift: 'Открой подарков: {n}', ad_slots: 'Открой грядок: {n}',
    titleA: 'СЛАЙМО', titleB: 'ФЕРМА', play: 'ИГРАТЬ', howTo: 'Как играть', invite: 'Позвать друзей', toStory: 'В сторис', toFriend: 'Другу', farmStory: 'Ферма в сторис', channelBtn: 'Канал игры: +1 зелье', understood: 'Понятно!',
    soundOn: 'Звук: вкл', soundOff: 'Звук: выкл', watchAd: 'Смотреть рекламу', noThanks: 'Нет, спасибо',
    adBoostTitle: 'Доход x2', adBoostText: 'Посмотри короткую рекламу — и все слаймы будут приносить в 2 раза больше монет 3 минуты!',
    adGiftTitle: 'Подарок', adGiftText: 'Посмотри короткую рекламу и получи подарок: {n} монет!',
    toFarm: 'Идём на ферму…', toSlimes: 'Идём к слаймам…',
    how: ['Нажимай «Купить», чтобы получить нового слайма.', 'Перетащи слайма на такого же — они сольются в нового, более редкого.',
      'Слаймы сами приносят монетки, даже когда ты не в игре (до 4 часов).', 'Нажимай на слаймов — они поделятся монетками. Устал? Погладь других, пока он отдыхает!', 'Кнопка «Соединить» объединяет все пары сразу.', 'Лови диких и прозрачных слаймов, которые иногда пробегают по загону!', '«Купить» даёт яйцо — тапай по нему, чтобы слайм вылупился быстрее. Бывают редкие!', 'Тапай по жукам, пока они не разделили слайма, лопай толстяков и перекати-поле!', 'Сияющие круги на траве на время дают ×3 доход или безлимитные тапы. Перетащи туда слайма!', 'В бабушкиной лаборатории вари зелья из эссенции 💜 — они попадают в сумку 🎒, оттуда их можно выпить.', 'Одинаковые украшения копятся: 3 копии улучшают украшение до следующего уровня.', 'После Зефирки открывается Лес слаймов 🌲 (тропинка слева на ферме): лесные слаймы покупаются за монеты и дают эссенцию 💜.', 'Экспедиции (указатель у дороги на ферме): отправь слайма на луг, в лес или горы, и он вернётся с монетами, эссенцией, семенами и зельями.', 'Две Легенды дают звезду ⭐. Вырастив Легенду, можно отправить ферму в «Звёздный сад»: начать заново со звёздами — постоянным бонусом к доходу.', 'На ферме кнопка 🔨 улучшает починенные постройки: +5% к доходу за уровень.',
      'Открывай подарочные коробки, которые появляются в загоне.', 'Выполняй задания вверху экрана и забирай награды.',
      'Кнопка «Ферма» — чини бабушкины постройки, каждая даёт +10% к доходу.', 'Собери всех слаймов в Слаймопедии и вырасти Легендарного!'] },
  en: { perSec: 'per sec', buy: 'Buy', start: 'Let\'s go!', level: 'Level', farm: 'Farm', slimes: 'Slimes', shopB: 'Shop', bagB: 'Bag',
    letterTitle: 'My dear Mila!',
    letterText: 'I am leaving you my magical farm. It has been abandoned for a long time, but the slimes still live there and wait for you. Merge them and they will grow. Repair the farm and it will come alive again. And if you try really hard, you will meet the Legendary Slime from my tales.',
    letterSign: 'Love you! Your Grandma',
    newSlime: 'New slime!', great: 'Hooray!', welcomeBack: 'Welcome back!', offlineText: 'While you were away, your slimes earned:',
    collect: 'Collect', collectX2: 'Collect x2', slimepedia: 'Slimepedia', close: 'Close', full: 'No room! Merge slimes',
    noMoney: 'Not enough coins', drag: 'Drag onto a twin!', boostOn: 'Income x2!', giftGot: 'Gift!', tapBox: 'Open the gift!',
    afterRepair: 'After the repair:', repair: 'Repair', repaired: 'Repaired ✓', first: 'Repair first:', bonus: '+10% income',
    levelUp: 'Level up!', claim: 'Claim!',
    q_fmerge: 'Merge forest slimes 🌲 (the path on the left of the farm)', q_exp: 'Send slimes on an expedition 🧭', q_expdone: 'Collect expedition finds 🧭', q_mg: 'Play a mini-game at the windmill or pond', q_mill: 'Play the mini-game at the windmill 🌾', q_brew: 'Brew a potion in Grandma\'s lab', q_drink: 'Drink a potion from the bag 🎒', q_bup: 'Upgrade a building 🔨', q_rebirth: 'Send the farm to the «Star garden» 🌟',
    q_merge: 'Merge slimes', q_buy: 'Buy slimes', q_tap: 'Pet slimes (tap them)', q_gift: 'Open gifts',
    q_level: 'Grow: ', q_restore: 'Repair: ', tapToRepair: 'Repair!',
    bugCome: 'A bug attacks a slime! Tap the bug!', bugSplit: 'The bug split a slime! Merge it back', bugDead: 'Bug defeated!', bugStole: 'The bug stole some coins!',
    fatCome: 'A fat slime! Pop it!', fatPop: 'Little slimes spilled out!', tumCome: 'Tumbleweed! Tap non-stop!', tapTap: 'Tap!',
    forestBtn: 'Slime Forest', setTitle: 'Settings', toFarmBtn: 'To the farm', lockTitle: 'The farm is open elsewhere', lockText: 'It looks like the game is running in another window or device. To keep progress safe, continue here — we\'ll load the latest save.', lockBtn: 'Play here',
    d_bug: 'Defeat bugs', d_fat: 'Pop a fat slime', a_stars: 'Star keeper', ad_stars: 'Collect stars: {n}', a_bug: 'Bug buster', a_fat: 'Fat popper', ad_bug: 'Defeat bugs: {n}', ad_fat: 'Pop fat slimes: {n}',
    starMerge: 'Two Legends became a star! +1 ⭐', starSay: 'Two Legends turned into a star! Stars permanently boost farm income.',
    rbTitle: 'Star garden', rbText: 'Send the slimes into Grandma\'s fairy tale — they come back as stars! The farm starts over, but stars boost income forever.',
    rbNow: 'Stars now', rbInc: 'income', rbAfter: 'becomes', rbGo: 'Send into the tale', rbNeed: 'Rebirth unlocks when you grow the slime',
    rbKeep: 'Kept: stars, buildings and their levels, decor, essence, potions, collection, achievements, player level and caught slimes (they move to the bag)',
    rbReset: 'Reset: coins and ordinary slimes — on the plots, in jars and on trips', rbSay: 'A new spring on the farm! We already have {n} ⭐ — everything will grow faster now!',
    upTitle: 'Building upgrades', upText: 'Each building level gives +5% income. Upgrades run on a timer — one at a time.',
    upLv: 'lv.', upMin: 'min', upPer: 'per level', upMax: 'Max level', upBusy: 'Wait for the current upgrade first', upDone: 'upgraded to lv.', upNone: 'Repair buildings first',
    mergeAll: 'Merge', tiredHint: 'This slime is tired! Pet the others while it rests', slotOrder: 'Unlock the neighboring plot first',
    slotTitle: 'More room', slotText: 'Expand the pen: one more spot for a grown slime! (Grade 1 babies and eggs take no room.)', slotAd: 'Unlock for an ad',
    needSlime: 'Needs slime:', wildCome: 'A wild slime is in the garden! Catch it!', wildGot: 'Wild slime caught!', catchMe: 'Catch me!',
    ghostTitle: 'Clear slime!', ghostText: 'You caught a rare clear slime! It lives on the farm for a whole day and gives +25% income.',
    dailyTitle: 'Daily tasks', dailySub: 'Refreshed every day', dChest: 'Chest',
    d_merge: 'Merge slimes', d_tap: 'Pet slimes', d_buy: 'Buy slimes', d_gift: 'Open gifts', d_wild: 'Catch a wild slime', d_ghost: 'Catch a clear slime',
    achTitle: 'Achievements',
    a_earned: 'Rich', a_merge: 'Merge master', a_tap: 'Best friend', a_collect: 'Collector', a_build: 'Handyman',
    a_wild: 'Catcher', a_ghost: 'Clear hunter', a_level: 'Seasoned farmer', a_gift: 'Unboxer', a_slots: 'Gardener',
    ad_earned: 'Earn {n} coins', ad_merge: 'Merge slimes {n} times', ad_tap: 'Pet slimes {n} times', ad_collect: 'Discover {n} slime kinds',
    ad_build: 'Repair buildings: {n}', ad_wild: 'Catch wild slimes: {n}', ad_ghost: 'Catch clear slimes: {n}', ad_level: 'Reach level {n}',
    ad_gift: 'Open gifts: {n}', ad_slots: 'Unlock plots: {n}',
    titleA: 'SLIME', titleB: 'FARM', play: 'PLAY', howTo: 'How to play', invite: 'Invite friends', toStory: 'To story', toFriend: 'Send', farmStory: 'Farm to story', channelBtn: 'Game channel: +1 potion', understood: 'Got it!',
    soundOn: 'Sound: on', soundOff: 'Sound: off', watchAd: 'Watch ad', noThanks: 'No, thanks',
    adBoostTitle: 'Income x2', adBoostText: 'Watch a short ad and all slimes earn 2x coins for 3 minutes!',
    adGiftTitle: 'Gift', adGiftText: 'Watch a short ad and get a gift: {n} coins!',
    toFarm: 'Going to the farm…', toSlimes: 'Going to the slimes…',
    how: ['Tap «Buy» to get a new slime.', 'Drag a slime onto a matching one — they merge into a new, rarer slime.',
      'Slimes earn coins on their own, even while you are away (up to 4 hours).', 'Tap slimes to get coins. Tired? Pet the others while it rests!', 'The «Merge» button merges all pairs at once.', 'Catch the wild and clear slimes that sometimes run through the garden!', '«Buy» gives an egg — tap it to hatch faster. Rare ones happen!', 'Tap bugs before they split a slime, pop fat slimes and tumbleweeds!', 'Glowing plots temporarily give ×3 income or unlimited taps.', 'Brew potions from essence 💜 in Grandma\'s lab — they go to the bag 🎒 to drink later.', 'Duplicate decorations stack: 3 copies upgrade a decoration to the next level.', 'After Marshmallow the Slime Forest 🌲 opens (the path on the left of the farm): forest slimes cost coins and give essence 💜.', 'Expeditions (the signpost by the road on the farm): send a slime to the meadow, forest or mountains, and it returns with coins, essence, seeds and potions.', 'Two Legends give a star ⭐. After growing the Legend you can send the farm to the «Star garden»: start over with stars — a permanent income bonus.', 'On the farm the 🔨 button upgrades repaired buildings: +5% income per level.',
      'Open the gift boxes that appear in the garden.', 'Complete tasks at the top of the screen and claim rewards.',
      '«Farm» button — repair Grandma\'s buildings, each gives +10% income.', 'Collect all the slimes in the Slimepedia and grow the Legendary one!'] },
};

const FAC_TXT = {
  ru: { fac: ['Весельчаки', 'Ворчуны', 'Плаксы', 'Милашки', 'Соньки'],
    tier: [['Хихоня', 'Смешинка', 'Хохолок', 'Тусовщик', 'Конфетти', 'Король смеха'], ['Бурчун', 'Ворчун', 'Рогач', 'Вояка', 'Огневик', 'Король гнева'], ['Слезинка', 'Капелька', 'Ушастик', 'Дождевичок', 'Ливень', 'Ледяная королева'], ['Сердечко', 'Милашка', 'Зайка', 'Бантик', 'Влюбляшка', 'Королева любви'], ['Дрёма', 'Сонька', 'Колпачок', 'Масочка', 'Сопун', 'Король снов']],
    bonus: ['+20% к доходу этих слаймов', 'Поглаживание даёт ×2 монет', 'Понемногу дают эссенцию 💜', 'Чаще выпадают редкие яйца', '+50% к их доходу, пока тебя нет'],
    lore: ['Смеются над всем подряд и подпрыгивают от радости.', 'Хмурятся и топают, но в беде всегда заступятся.', 'Плачут по любому поводу — зато их слёзки волшебные.', 'Обожают обнимашки и всем подмигивают.', 'Спят почти всегда. И даже во сне работают!'],
    rare: ['Королевские', 'Домовята', 'Водяные', 'Ледяные', 'Песчаные', 'Сладкие'], rtier: [['Пажик', 'Придворный', 'Рыцарь', 'Герцог', 'Принц', 'Король слаймов'], ['Пылинка', 'Комочек', 'Пушок', 'Тапочек', 'Домовой', 'Хранитель очага'], ['Брызга', 'Пузырёк', 'Плавничок', 'Ракушка', 'Волна', 'Владыка вод'], ['Льдинка', 'Снежок', 'Сосулька', 'Морозко', 'Вьюга', 'Снежная королева'], ['Песчинка', 'Золотинка', 'Цветочек', 'Путешественник', 'Солнцеликий', 'Фараон'], ['Желейка', 'Сахаринка', 'Вишенка', 'Шоколадка', 'Леденец', 'Королева сладостей']],
    catchTag: ['ЛОВИТСЯ В ПОСТРОЙКАХ', 'ЛОВИТСЯ НА РЫБАЛКЕ', 'ЛОВИТСЯ В ЗИМНЕЙ ДОЛИНЕ', 'ЛОВИТСЯ В ПУСТЫНЕ', 'ЛОВИТСЯ В КОНФЕТНОМ КРАЮ'], catchHint: ['Загляни в постройки (мельница, амбар, дом, теплица) — иногда там прячется домовёнок. Успей нажать!', 'Иногда на рыбалке вместо рыбы клюёт водяной слайм!', 'Открой ферму, пролистай карту влево до Зимней долины и следи за замёрзшим прудом.', 'Открой ферму, пролистай карту вправо до Пустыни и следи за песком.', 'Открой ферму, пролистай карту вправо до Конфетного края и смотри в небо.'],
    dustCome: 'Ой, кто там шуршит? Лови!', dustGot: 'Поймала домовёнка! 🏠', dustRun: 'Убежал… Загляни попозже!', waterGot: 'Водяной слайм!', caughtJar: 'Загон полон — слайм в банке 🫙',
    rbonus: ['+5% к доходу всей фермы за каждого малыша (выросшие считаются за нескольких), до +100%', 'Подарки на ферме появляются чаще (до ×2,5)', 'Уставшие слаймы отдыхают быстрее (до ×3)', 'Яйца стоят дешевле (до −30%)', 'Доход без тебя копится дольше (до 8 часов вместо 4)', 'Поглаживание даёт больше монет (до ×2)'], rlore: ['Гости из слаймового королевства. Любят порядок, золото и поклоны.', 'Живут по углам построек и прячутся под шкафами. В яйцах не бывают — только поймать!', 'Ныряют в пруду и щекочут поплавок. В яйцах не бывают — только поймать!', 'Катаются по замёрзшему пруду и никогда не мёрзнут. В яйцах не бывают — только поймать!', 'Греются на солнышке и играют в прятки в песке. В яйцах не бывают — только поймать!', 'Пахнут клубникой и ванилью, обожают летать. В яйцах не бывают — только поймать!'], rareTag: 'РЕДКИЙ',
    grade: n => `Слайм ${n}-й ступени`, bigFull: 'Нет места для выросшего слайма 🐾 Открой новое место (+) или убери кого-то в банку. Малыши 1-й ступени и яйца места не занимают!', jar: 'Банка', jars: 'Слаймы в банках', jarText: 'Перетащи слайма на банку внизу — он ляжет в сумку и перестанет приносить монеты. Нажми на банку, чтобы выпустить его обратно.', jarEmpty: 'Пока пусто. Перетащи слайма на банку во время перетаскивания.', release: 'Выпустить', jarIn: 'Слайм в банке 🫙', jarFull: 'Нет места в загоне!',
    lv: 'ур.', pick: 'Кого покупать?', pickText: 'Кнопка «Купить» даёт яйцо выбранной фракции. Соединять можно только слаймов одной фракции и одного уровня. Цифра на слайме — его уровень.', chosen: 'Выбрано', choose: 'Выбрать', levels: 'уровни', slime: 'Слайм', newFac: 'Новая ступень!' },
  en: { fac: ['Jolly', 'Grumpy', 'Weepy', 'Sweeties', 'Sleepy'],
    tier: [['Giggle', 'Chuckle', 'Curly', 'Partygoer', 'Confetti', 'King of Laughs'], ['Grumble', 'Grump', 'Hornlet', 'Warrior', 'Blaze', 'King of Rage'], ['Teardrop', 'Droplet', 'Floppy', 'Raincoat', 'Downpour', 'Ice Queen'], ['Heartlet', 'Sweetie', 'Bunny', 'Bow', 'Lovebug', 'Queen of Love'], ['Doze', 'Sleepy', 'Nightcap', 'Eyemask', 'Snorer', 'King of Dreams']],
    bonus: ['+20% income from these slimes', 'Petting gives ×2 coins', 'Slowly produce essence 💜', 'Rare eggs drop more often', '+50% of their income while you are away'],
    lore: ['They laugh at everything and bounce with joy.', 'They frown and stomp, but always stand up for friends.', 'They cry over anything — but their tears are magic.', 'They love hugs and wink at everyone.', 'Asleep almost all the time. And they work even in their sleep!'],
    rare: ['Royals', 'Dustlings', 'Splashies', 'Frosties', 'Sandies', 'Sweeties'], rtier: [['Page', 'Courtier', 'Knight', 'Duke', 'Prince', 'Slime King'], ['Dust Bunny', 'Fluffball', 'Fuzzy', 'Slipper', 'Brownie', 'Hearth Keeper'], ['Splash', 'Bubble', 'Finlet', 'Seashell', 'Wave', 'Lord of Waters'], ['Ice Drop', 'Snowball', 'Icicle', 'Frosty', 'Blizzard', 'Snow Queen'], ['Sand Grain', 'Goldie', 'Blossom', 'Explorer', 'Sunface', 'Pharaoh'], ['Gummy', 'Sugarplum', 'Cherry', 'Choco', 'Lollipop', 'Candy Queen']],
    catchTag: ['CAUGHT IN BUILDINGS', 'CAUGHT FISHING', 'CAUGHT IN THE WINTER VALLEY', 'CAUGHT IN THE DESERT', 'CAUGHT IN CANDY LAND'], catchHint: ['Look inside buildings (windmill, barn, house, greenhouse) — sometimes a dustling hides there. Tap it quickly!', 'Sometimes a water slime bites instead of a fish!', 'Open the farm, swipe the map to the Winter valley and watch the frozen pond.', 'Open the farm, swipe the map right to the Desert and watch the sand.', 'Open the farm, swipe the map right to Candy land and watch the sky.'],
    dustCome: 'Oh, who is rustling there? Catch it!', dustGot: 'Caught a dustling! 🏠', dustRun: 'It ran away… Come back later!', waterGot: 'Water slime!', caughtJar: 'The pen is full — the slime went into a jar 🫙',
    rbonus: ['+5% to the whole farm income per baby (grown ones count as several), up to +100%', 'Gifts appear on the farm more often (up to ×2.5)', 'Tired slimes rest faster (up to ×3)', 'Eggs cost less (up to −30%)', 'Offline income builds up longer (up to 8 hours instead of 4)', 'Petting gives more coins (up to ×2)'], rlore: ['Guests from the slime kingdom. They love order, gold and bows.', 'They live in the corners of buildings and hide under cupboards. Never in eggs — only caught!', 'They dive in the pond and tickle the float. Never in eggs — only caught!', 'They slide on the frozen pond and never feel cold. Never in eggs — only caught!', 'They bask in the sun and play hide-and-seek in the sand. Never in eggs — only caught!', 'They smell of strawberry and vanilla and love to fly. Never in eggs — only caught!'], rareTag: 'RARE',
    grade: n => `Grade ${n} slime`, bigFull: 'No room for a grown slime 🐾 Open a new place (+) or put someone in a jar. Grade 1 babies and eggs take no room!', jar: 'Jar', jars: 'Slimes in jars', jarText: 'Drag a slime onto the jar at the bottom — it goes to the bag and stops earning coins. Tap a jar to let it out.', jarEmpty: 'Empty for now. While dragging a slime, drop it on the jar.', release: 'Let out', jarIn: 'Slime in a jar 🫙', jarFull: 'No room in the pen!',
    lv: 'lv.', pick: 'Which slimes to buy?', pickText: 'The «Buy» button gives an egg of the chosen family. Only slimes of the same family and the same level can merge. The number on a slime is its level.', chosen: 'Chosen', choose: 'Choose', levels: 'levels', slime: 'Slime', newFac: 'New stage!' },
  es: { fac: ['Alegres', 'Gruñones', 'Llorones', 'Monadas', 'Dormilones'],
    tier: [['Risita', 'Carcajada', 'Rizito', 'Fiestero', 'Confeti', 'Rey de la risa'], ['Gruñón', 'Refunfuñón', 'Cuernitos', 'Guerrero', 'Llamarada', 'Rey de la furia'], ['Lagrimita', 'Gotita', 'Orejitas', 'Impermeable', 'Aguacero', 'Reina de hielo'], ['Corazoncito', 'Monada', 'Conejita', 'Lacito', 'Enamorada', 'Reina del amor'], ['Modorra', 'Dormilón', 'Gorrito', 'Antifaz', 'Roncador', 'Rey de los sueños']],
    bonus: ['+20% de ingresos de estos slimes', 'Acariciarlos da ×2 monedas', 'Producen esencia 💜 poco a poco', 'Salen huevos raros más a menudo', '+50% de sus ingresos mientras no estás'],
    lore: ['Se ríen de todo y saltan de alegría.', 'Fruncen el ceño y patalean, pero siempre defienden a sus amigos.', 'Lloran por cualquier cosa, pero sus lágrimas son mágicas.', 'Adoran los abrazos y guiñan el ojo a todos.', 'Duermen casi siempre. ¡Y trabajan incluso dormidos!'],
    rare: ['Reales', 'Polvillos', 'Acuáticos', 'Helados', 'Arenosos', 'Dulces'], rtier: [['Paje', 'Cortesano', 'Caballero', 'Duque', 'Príncipe', 'Rey slime'], ['Pelusa', 'Bolita', 'Peludito', 'Zapatilla', 'Duende', 'Guardián del hogar'], ['Salpicón', 'Burbuja', 'Aletita', 'Concha', 'Ola', 'Señor de las aguas'], ['Hielito', 'Bola de nieve', 'Carámbano', 'Friolero', 'Ventisca', 'Reina de las nieves'], ['Granito', 'Dorado', 'Florecita', 'Explorador', 'Cara de sol', 'Faraón'], ['Gomita', 'Azucarillo', 'Cerecita', 'Choco', 'Piruleta', 'Reina de los dulces']],
    catchTag: ['SE ATRAPA EN EDIFICIOS', 'SE ATRAPA PESCANDO', 'SE ATRAPA EN EL VALLE INVERNAL', 'SE ATRAPA EN EL DESIERTO', 'SE ATRAPA EN EL PAÍS DE DULCES'], catchHint: ['Mira dentro de los edificios (molino, granero, casa, invernadero): a veces se esconde un polvillo. ¡Tócalo rápido!', '¡A veces pica un slime acuático en lugar de un pez!', 'Abre la granja, desliza el mapa hasta el Valle invernal y vigila el estanque helado.', 'Abre la granja, desliza el mapa a la derecha hasta el Desierto y vigila la arena.', 'Abre la granja, desliza el mapa a la derecha hasta el País de dulces y mira al cielo.'],
    dustCome: '¿Quién hace ruido ahí? ¡Atrápalo!', dustGot: '¡Atrapé un polvillo! 🏠', dustRun: 'Se escapó… ¡Vuelve más tarde!', waterGot: '¡Slime acuático!', caughtJar: 'El corral está lleno: el slime fue a un tarro 🫙',
    rbonus: ['+5% a los ingresos de toda la granja por cada bebé (los crecidos cuentan como varios), hasta +100%', 'Los regalos aparecen más a menudo (hasta ×2,5)', 'Los slimes cansados descansan más rápido (hasta ×3)', 'Los huevos cuestan menos (hasta −30 %)', 'Los ingresos sin ti se acumulan más tiempo (hasta 8 horas en vez de 4)', 'Acariciar da más monedas (hasta ×2)'], rlore: ['Visitantes del reino slime. Les encantan el orden, el oro y las reverencias.', 'Viven en los rincones de los edificios y se esconden bajo los armarios. Nunca en huevos: ¡solo se atrapan!', 'Bucean en el estanque y hacen cosquillas al flotador. Nunca en huevos: ¡solo se atrapan!', 'Se deslizan por el estanque helado y nunca tienen frío. Nunca en huevos: ¡solo se atrapan!', 'Toman el sol y juegan al escondite en la arena. Nunca en huevos: ¡solo se atrapan!', 'Huelen a fresa y vainilla y les encanta volar. Nunca en huevos: ¡solo se atrapan!'], rareTag: 'RARO',
    grade: n => `Slime de grado ${n}`, bigFull: 'No hay sitio para un slime crecido 🐾 Abre un sitio nuevo (+) o guarda a alguien en un tarro. ¡Los bebés de grado 1 y los huevos no ocupan sitio!', jar: 'Tarro', jars: 'Slimes en tarros', jarText: 'Arrastra un slime al tarro de abajo: irá a la mochila y dejará de ganar monedas. Toca un tarro para soltarlo.', jarEmpty: 'Vacío por ahora. Mientras arrastras un slime, suéltalo en el tarro.', release: 'Soltar', jarIn: 'Slime en un tarro 🫙', jarFull: '¡No hay sitio en el corral!',
    lv: 'nv.', pick: '¿Qué slimes comprar?', pickText: 'El botón «Comprar» da un huevo de la familia elegida. Solo se fusionan slimes de la misma familia y el mismo nivel. El número en el slime es su nivel.', chosen: 'Elegida', choose: 'Elegir', levels: 'niveles', slime: 'Slime', newFac: '¡Nueva etapa!' },
};
const fxt = k => (FAC_TXT[lang] || FAC_TXT.en)[k];
const facName = f => f >= 5 ? fxt('rare')[f - 5] : fxt('fac')[f];
const tierName = (f, tr) => f >= 5 ? fxt('rtier')[f - 5][tr] : fxt('tier')[f][tr];
const sn = (l, f) => tierName(f, TIER(l));
const fbon = f => f >= 5 ? fxt('rbonus')[f - 5] : fxt('bonus')[f];
const flore = f => f >= 5 ? fxt('rlore')[f - 5] : fxt('lore')[f];
function lvNames() { for (const k of ['ru', 'en', 'es']) NAMES[k] = Array.from({ length: MAX + 1 }, (_, l) => FAC_TXT[k].grade(G.findIndex(g => g >= l) + 1)); }
let lang = 'ru';
const t = k => (TEXT[lang] && TEXT[lang][k]) || TEXT.en[k] || k;
const SY = () => SAY[lang] || SAY.en;
const LANGS = ['ru', 'en', 'es'], LANG_NAME = { ru: '🇷🇺 Русский', en: '🇬🇧 English', es: '🇪🇸 Español' };
const pickLang = c => { const p = (c || '').slice(0, 2).toLowerCase(); return S.langSet && LANGS.includes(S.langSet) ? S.langSet : ['ru', 'be', 'kk', 'uk', 'uz'].includes(p) ? 'ru' : p === 'es' ? 'es' : 'en'; };
const bname = i => BUILDS[i][lang] || BUILDS[i].en;
function applyI18n() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.title = lang === 'ru' ? 'Слаймо-ферма' : lang === 'es' ? 'Granja de Slimes' : 'Slime Farm';
  const hl = document.getElementById('howList');
  if (hl) hl.innerHTML = t('how').map(x => `<li>${x}</li>`).join('');
  const iw = document.getElementById('intWho'); if (iw) iw.textContent = SY().mila;
  const ib = document.getElementById('btnInviteSide'); if (ib) { ib.setAttribute('aria-label', t('invite')); ib.title = t('invite'); }
  const im = document.getElementById('setImport'); if (im) im.textContent = lang === 'ru' ? '📥 Копия основного сохранения' : lang === 'es' ? '📥 Copia de la partida principal' : '📥 Copy of the main save';
}

const SUF = ['', 'K', 'M', 'B', 'T', 'aa', 'ab', 'ac', 'ad', 'ae', 'af', 'ag'];
function fmt(n) {
  if (n < 1000) return n < 10 && n % 1 ? n.toFixed(1) : String(Math.floor(n));
  let i = 0;
  while (n >= 1000 && i < SUF.length - 1) { n /= 1000; i++; }
  return (n < 10 ? n.toFixed(2) : n < 100 ? n.toFixed(1) : Math.floor(n)) + SUF[i];
}

/* ---------- Economy ---------- */
const INC = l => Math.pow(3, l * 5 / 19);
const EGG_UP = 1.12; // v21: every next egg is 12% dearer (was 6%)
const PRICE = l => 10 * INC(l) * Math.pow(EGG_UP, S.nbuy);
const EGGP = () => PRICE(0) * (1 - Math.min(.3, .03 * facPow(8))); // Ледяные make eggs cheaper
const EGG_T = 6;
const RARC = ['#9be15d', '#3fb6ff', '#b25cff', '#ffc93c'];
const facCount = f => S.board.reduce((a, c) => a + (c && c.k === 's' && c.f === f ? 1 : 0), 0);
const cuteBonus = () => Math.min(.1, .01 * facCount(3));
function rollEgg(bl) { return { rar: 0, l: snapG(bl) }; }
const buyLvl = () => { const m = S.runMax; return Math.max(0, m - (m < 6 ? 3 : m < 10 ? 4 : m < 14 ? 6 : 7)); };
const starMult = () => 1 + .1 * (S.stars || 0);
const bupSum = () => Object.values(S.bup || {}).reduce((a, b) => a + ((b && b.lv) || 0), 0);
const GATES = [1, 3, 5, 7, 9, 11, 13, 15];
// v21: the farm is restored over about a week, not in ten minutes (checked with a bot: calm player 7-10 days, active 3-4)
const BCA = [400, 3e3, 2e4, 2e5, 2e6, 1.5e7, 1e8, 4e8], BCA_OLD = [300, 1500, 5e3, 15e3, 4e4, 1e5, 25e4, 6e5];
const BCOST = i => i === S.flags.oldB ? BCA_OLD[i] : BCA[i]; // who played before v21 pays the old price for the building they were saving for
const SLOT_ORDER = [12, 13, 14, 15, 16, 17, 18, 19, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3];
const SLOTCOST = () => 150 * Math.pow(1.9, S.slots - 8);
const SLOT_ALL = SLOT_ORDER.concat(Array.from({ length: NPHYS - NCELL }, (_, k) => NCELL + k));
const unlocked = i => i >= 0 && i < NPHYS;
const isBig = c => !!c && c.k !== 'e' && c.l > 0;
const bigCount = () => S.board.reduce((a, c) => a + (isBig(c) ? 1 : 0), 0);
const roomBig = () => Math.max(0, S.slots - bigCount());
const MILK = 5, MILK_REFILL = 5;
const ghostOn = () => S.ghostUntil > NOW();
const farmMult = () => starMult() * (1 + BONUS * S.restored + .05 * bupSum()) * (ghostOn() ? 1.25 : 1) * (1 + decorBoost('inc')) * (S.fertT > 0 ? 1.5 : 1) * (S.legendT > 0 ? 3 : 1);
const XPNEED = l => Math.floor(40 * Math.pow(1.45, l - 1));

/* ---------- Quests ---------- */
const QUESTS = [
  { t: 'merge', n: 1 }, { t: 'buy', n: 3 }, { t: 'restore', n: 0 }, { t: 'level', n: 4 }, { t: 'gift', n: 2 }, { t: 'exp', n: 1 },
  { t: 'restore', n: 1 }, { t: 'merge', n: 15 }, { t: 'level', n: 7 }, { t: 'restore', n: 2 }, { t: 'tap', n: 30 }, { t: 'expdone', n: 1 },
  { t: 'level', n: 8 }, { t: 'restore', n: 3 }, { t: 'mill', n: 1 }, { t: 'level', n: 9 }, { t: 'restore', n: 4 }, { t: 'fmerge', n: 3 }, { t: 'brew', n: 1 },
  { t: 'drink', n: 1 }, { t: 'merge', n: 50 }, { t: 'level', n: 12 }, { t: 'restore', n: 5 }, { t: 'bup', n: 1 }, { t: 'level', n: 14 },
  { t: 'restore', n: 6 }, { t: 'exp', n: 5 }, { t: 'level', n: 15 }, { t: 'restore', n: 7 }, { t: 'rebirth', n: 1 }, { t: 'level', n: 19 },
];
function questAt(i) {
  if (i < QUESTS.length) return QUESTS[i];
  const k = i - QUESTS.length, ty = ['merge', 'buy', 'tap', 'gift', 'exp', 'mg'][k % 6];
  return { t: ty, n: [40, 25, 60, 4, 2, 2][k % 6] + Math.floor(k / 6) * [10, 5, 20, 1, 1, 1][k % 6] };
}

/* ---------- State ---------- */
const S = {
  coins: 30, board: new Array(NPHYS).fill(null), maxLvl: 0, nbuy: 0, boostT: 0, sound: true, intro: false,
  lastSeen: 0, time: 0, giftT: 8, texts: [], parts: [], shown: 30, modal: null, clouds: [],
  restored: 0, xp: 0, plvl: 1, qi: 0, qbase: 0, stats: { catch: 0, merge: 0, buy: 0, tap: 0, gift: 0, wild: 0, ghost: 0, earned: 0, bug: 0, fat: 0, exp: 0, expdone: 0, mg: 0, mill: 0, brew: 0, drink: 0, bup: 0, rebirth: 0, fmerge: 0 }, flags: {},
  view: 'board', walkers: [], fxBuild: -1, fxT: 0, ts: 0,
  bugs: [], fat: null, tum: null, bonus: null, locked: false, bootTs: 0,
  slots: 8, ghostUntil: 0, wild: null, ghost: null, wildT: 150, ghostT: 360, flash: 0, lastC: 0,
  daily: null, ach: {},
  brew: null, exps: [null, null, null], fboard: new Array(16).fill(null), fmax: 0, fnbuy: 0, fess: 0,
  stars: 0, rebirths: 0, runMax: 0, runEarned: 0, bup: {},
  music: true, fxLow: false, inv: {}, soc: {}, dcnt: {}, dlv: {}, legendT: 0, featBack: null,
  ess: 0, decor: [], placed: [null, null, null, null], recipes: {}, cd: {}, fertT: 0, vigorT: 0, mg: null,
  fsel: 0, fseen: Array(NFAC).fill(-1), essF: 0, jars: [],
};
const mk = (k, l, f) => ({ k, l: f === -1 ? l : snapG(l), f: f === undefined ? rollFac() : f === -1 ? 0 : f, t: rand(0, TICK), pop: 1, bounce: 0, blinkT: rand(1, 4), blink: 0, look: [0, .3], lookT: 0, tapT: 0, milk: MILK, milkT: 0, boing: 0, nope: 0 });
function baseIncome() {
  let s = 0;
  for (const c of S.board) if (c && c.k === 's') s += INC(c.l) * (c.f === 0 ? 1.2 : 1);
  return s * farmMult() * (1 + Math.min(1, .05 * facPow(5)));
}
const income = () => baseIncome() * (S.boostT > 0 ? 2 : 1);

/* ---------- Save ---------- */
// v18 test build: opened from …/test/ it keeps its own save, the real one stays untouched
const TESTV = /\/test\//.test(location.pathname);
const SKEY = TESTV ? 'save_test' : 'save';
const KEY = TESTV ? 'slime_farm_test' : 'slime_farm_v2';
const SID = Math.random().toString(36).slice(2) + Date.now().toString(36);
// Cloud save (VK / messenger / Yandex). "Could not read" is not the same as "no save there":
// until one read succeeds nothing is written to the cloud, otherwise a slow network would wipe the player's progress.
const CLD = { on: false, ok: false, got: false, wait: 5000 };
const parseSave = v => { if (!v) return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch (e) { return null; } };
async function cloudRead() { // throws when the cloud did not answer
  if (VK.on) { const r = await VK.b.send('VKWebAppStorageGet', { keys: [SKEY] }); if (!r || !Array.isArray(r.keys)) throw new Error('vk'); return parseSave(r.keys[0] && r.keys[0].value); }
  if (TG.on) return parseSave(await new Promise((res, rej) => TG.w.CloudStorage.getItem(SKEY, (e, val) => e ? rej(new Error(String(e))) : res(val))));
  if (Y.sdk) { if (!Y.player) Y.player = await Y.sdk.getPlayer({ scopes: false }); return await Y.player.getData(); }
  throw new Error('no cloud');
}
const within = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms))]);
async function cloudInit(ms) {
  CLD.on = true;
  const p = cloudRead(); let late = false;
  p.then(d => { if (late) cloudGot(d, true); }).catch(() => {});
  try { cloudGot(await within(p, ms), false); } catch (e) { late = true; setTimeout(cloudRetry, CLD.wait); }
}
function cloudRetry() {
  if (CLD.got) return;
  within(cloudRead(), 15000).then(d => cloudGot(d, true)).catch(() => { CLD.wait = Math.min(60000, CLD.wait * 2); setTimeout(cloudRetry, CLD.wait); });
}
function cloudGot(d, late) {
  if (CLD.got) return;
  CLD.got = true; cloudApply(d, late);
}
function cloudApply(d, late) {
  if (late && (S.mg || adWait || drag || S.locked || !S.bootTs)) { setTimeout(() => cloudApply(d, late), 1000); return; }
  if (d && (+d.ts || 0) > (S.ts || 0)) {
    if (applySave(d) && late) { // the player has already started: switch to the real farm
      modalQ.length = 0; dlg.q.length = 0; dlg.on = false; $('dialog').classList.remove('show'); offWait = false;
      S.shown = S.coins; S.lastC = S.coins; S.bootTs = NOW(); uiCache = {};
      lang = pickLang(lang); applyI18n(); ensureDaily(); showScreen(null); checkOffline(); S.lastSeen = NOW();
      toast(L3('Прогресс загружен из облака ☁️', 'Progress loaded from the cloud ☁️', 'Progreso cargado de la nube ☁️'));
    }
  }
  CLD.ok = true; if (late) save(true);
}
async function fetchRemote() { try { return await cloudRead(); } catch (e) { return null; } }
function otherSession(d) { return d && d.sid && d.sid !== SID && (d.ts || 0) > S.bootTs; }
async function checkSession() {
  if (S.locked) return;
  const d = await fetchRemote();
  if (otherSession(d)) lockSession(d);
}
function lockSession(d) {
  S.locked = true; S.remote = d; gameplay(false);
  for (const k in scr) scr[k].classList.remove('show');
  $('lockScr').classList.add('show'); S.modal = 'lock';
}
function unlockSession() {
  const d = S.remote; S.remote = null;
  if (d) { applySave(d); S.shown = S.coins; S.lastC = S.coins; }
  S.locked = false; S.bootTs = NOW(); offWait = false; setTimeout(offPopup, 300);
  $('lockScr').classList.remove('show'); S.modal = null; gameplay(true);
  uiCache = {}; save(true);
}
window.addEventListener('storage', e => {
  if (e.key !== KEY || !e.newValue || S.locked) return;
  try { const d = JSON.parse(e.newValue); if (d.sid && d.sid !== SID) lockSession(d); } catch (er) { /* ignore */ }
});
// jars in the save: [level, family, how many] — a big collection must fit into the 4096-character cloud value
function packJars() { const m = {}; for (const j of S.jars) { const k = j[0] * 100 + (j[1] | 0); m[k] = (m[k] || 0) + 1; } return Object.keys(m).map(k => [Math.floor(k / 100), k % 100, m[k]]); }
const numMap = (o, keys) => { const r = {}; if (o && typeof o === 'object') for (const k of keys || Object.keys(o)) { const v = Math.floor(+o[k]); if (v > 0 && isFinite(v)) r[k] = v; } return r; };
const okDaily = d => !!d && typeof d === 'object' && ['tasks', 'base', 'got'].every(k => Array.isArray(d[k]) && d[k].length === 3) && d.tasks.every(x => x && typeof x.t === 'string' && x.n > 0 && typeof x.n === 'number');
// timers in the save: finished ones and yesterday's day marks mean the same as "none"
function packCd() { const r = {}, now = NOW(), day = dayNum(); for (const k in S.cd) { const v = S.cd[k]; if (typeof v !== 'number') { r[k] = v; continue; } if (v > 1e9 ? v > now || k === 'freeAd' : v >= day) r[k] = Math.round(v); } return r; }
const packStats = () => { const r = {}; for (const k in S.stats) if (S.stats[k]) r[k] = Math.round(S.stats[k]); return r; };
function snapshot() {
  return {
    coins: Math.round(S.coins * 100) / 100, board: S.board.map(c => c ? (c.k === 'e' ? ['e', c.l, c.rar | 0, c.f | 0] : [c.k, c.l, c.f | 0]) : 0), maxLvl: S.maxLvl, nbuy: S.nbuy,
    boostT: Math.floor(S.boostT), sound: S.sound, intro: S.intro, lastSeen: NOW(), ts: CLD.on && !CLD.ok ? S.ts || 0 : NOW(), /* cloud not read yet: keep the old mark, so the cloud save is not taken for an older one */ unv: Math.round(S.unv || 0),
    restored: S.restored, xp: S.xp, plvl: S.plvl, qi: S.qi, qbase: S.qbase, stats: packStats(), flags: S.flags,
    brew: S.brew, exps: S.exps, fboard: S.fboard.map(c => c ? c.l : -1), fmax: S.fmax, fnbuy: S.fnbuy,
    stars: S.stars, rebirths: S.rebirths, runMax: S.runMax, runEarned: Math.floor(S.runEarned), bup: S.bup,
    music: S.music, fxLow: S.fxLow && !S.fxAuto, inv: S.inv, dcnt: S.dcnt, dlv: S.dlv, legendT: Math.floor(S.legendT || 0),
    v: 8, advent: S.advent || {}, sid: SID, ess: S.ess, decor: S.decor, placed: S.placed, recipes: S.recipes, cd: packCd(), fertT: Math.floor(S.fertT),
    slots: S.slots, ghostUntil: S.ghostUntil, daily: S.daily, ach: S.ach, soc: S.soc, langSet: S.langSet || '', fsel: S.fsel | 0, fseen: S.fseen, jars: packJars(), wint: S.wint || null, vigorT: Math.floor(S.vigorT || 0), offA: Math.floor(offlineAmount), lvlP: Math.round(S.lvlP || 0),
  };
}
function applySave(d) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.board)) return false;
  const fin = v => { v = +v; return isFinite(v) && v > 0 ? v : 0; };
  S.coins = fin(d.coins);
  S.langSet = ['ru', 'en', 'es'].includes(d.langSet) ? d.langSet : '';
  S.fsel = clamp(d.fsel | 0, 0, NFAC - 1);
  S.board = new Array(NPHYS).fill(null).map((_, i) => {
    const v = d.board[i];
    const old = (d.v || 0) < 6, sl = l => old ? G.reduce((b, g) => Math.abs(g - l) <= Math.abs(b - l) ? g : b, 0) : l; // v18: old levels -> nearest grade
    const fv = (x, l) => typeof x === 'number' ? clamp(x | 0, 0, NFAC - 1) : OLDF[l] || 0; // v18: old saves get a faction by colour
    if (Array.isArray(v) && v[0] === 'e') { const l = sl(clamp(v[1] | 0, 0, MAX)), e = mk('e', l, fv(v[3], l)); e.rar = clamp(v[2] | 0, 0, 3); e.hatch = 0; return e; }
    if (Array.isArray(v) && (v[0] === 's' || v[0] === 'b')) { const l = sl(clamp(v[1] | 0, 0, MAX)); return mk(v[0], l, fv(v[2], l)); }
    return null;
  });
  S.maxLvl = clamp(d.maxLvl | 0, 0, MAX);
  S.nbuy = Math.max(0, d.nbuy | 0);
  S.boostT = +d.boostT || 0; S.sound = d.sound !== false; S.intro = !!d.intro;
  S.lastSeen = +d.lastSeen || NOW(); S.ts = +d.ts || 0; S.unv = clamp(+d.unv || 0, 0, 30 * 60000);
  S.restored = clamp(d.restored | 0, 0, BUILDS.length);
  S.xp = Math.max(0, d.xp | 0); S.plvl = Math.max(1, d.plvl | 0); S.qi = Math.max(0, d.qi | 0); S.qbase = Math.max(0, d.qbase | 0);
  S.stats = Object.assign({ catch: 0, merge: 0, buy: 0, tap: 0, gift: 0, wild: 0, ghost: 0, earned: 0, bug: 0, fat: 0, exp: 0, expdone: 0, mg: 0, mill: 0, brew: 0, drink: 0, bup: 0, rebirth: 0, fmerge: 0 }, d.stats || {});
  for (const k in S.stats) S.stats[k] = fin(S.stats[k]);
  S.noBase = typeof d.qbase !== 'number';
  if ((d.v || 0) < 3) {
    S.nbuy = Math.round(S.nbuy * Math.log(1.03) / Math.log(1.06));
    let need = 8;
    S.board.forEach((c, i) => { if (c) need = Math.max(need, SLOT_ORDER.indexOf(i) + 1); });
    S.slots = need;
  } else S.slots = clamp(d.slots | 0 || 8, 8, 20);
  S.ghostUntil = +d.ghostUntil || 0;
  S.daily = okDaily(d.daily) ? d.daily : null; S.vigorT = clamp(+d.vigorT || 0, 0, 900); S.lvlP = Math.max(0, +d.lvlP || 0); offlineAmount = Math.max(0, +d.offA || 0);
  S.ach = d.ach && typeof d.ach === 'object' ? d.ach : {};
  S.ess = Math.max(0, d.ess | 0);
  S.wint = d.wint && typeof d.wint === 'object' ? { y: d.wint.y | 0, flakes: d.wint.flakes | 0, ice: d.wint.ice | 0, m0: +d.wint.m0 || 0, got: d.wint.got && typeof d.wint.got === 'object' ? d.wint.got : {}, hi: d.wint.hi ? 1 : 0, fin: d.wint.fin ? 1 : 0 } : null;
  S.advent = d.advent && typeof d.advent === 'object' ? d.advent : {};
  S.music = d.music !== false; S.fxLow = !!d.fxLow;
  S.brew = d.brew && typeof d.brew === 'object' && +d.brew.until ? { id: POTIONS.some(p => p.id === d.brew.id) ? d.brew.id : null, until: +d.brew.until } : null;
  S.exps = Array.isArray(d.exps) && d.exps.length === 3 ? d.exps.map(e => e && typeof e === 'object' && EXP_DEST.some(x => x.id === e.dest) ? { l: clamp(e.l | 0, 0, MAX), f: typeof e.f === 'number' ? clamp(e.f | 0, 0, NFAC - 1) : OLDF[clamp(e.l | 0, 0, MAX)] || 0, dest: e.dest, until: +e.until || 0 } : null) : [null, null, null];
  S.fboard = Array.isArray(d.fboard) && d.fboard.length === 16 ? d.fboard.map(v => (v | 0) >= 0 && typeof v === 'number' ? mk('s', clamp(v, 0, 11), -1) : null) : new Array(16).fill(null);
  S.fmax = clamp(d.fmax | 0, 0, 11); S.fnbuy = Math.max(0, d.fnbuy | 0);
  S.stars = Math.max(0, d.stars | 0); S.rebirths = Math.max(0, d.rebirths | 0);
  S.runMax = d.runMax === undefined ? S.maxLvl : clamp(d.runMax | 0, 0, MAX);
  S.runEarned = fin(d.runEarned);
  S.bup = d.bup && typeof d.bup === 'object' ? d.bup : {};
  S.inv = numMap(d.inv, POTIONS.map(p => p.id));
  S.soc = d.soc && typeof d.soc === 'object' ? d.soc : {};
  S.fseen = Array.from({ length: NFAC }, (_, i) => i).map(i => Array.isArray(d.fseen) && typeof d.fseen[i] === 'number' ? clamp(d.fseen[i] | 0, -1, MAX) : -1);
  S.jars = [];
  if (Array.isArray(d.jars)) for (const j of d.jars) if (Array.isArray(j)) for (let n = clamp(j[2] === undefined ? 1 : j[2] | 0, 0, 2000); n > 0 && S.jars.length < 5000; n--) S.jars.push([snapG(clamp(j[0] | 0, 0, MAX)), clamp(j[1] | 0, 0, NFAC - 1)]);
  for (const c of S.board) if (c && c.k === 's') S.fseen[c.f] = Math.max(S.fseen[c.f], c.l);
  for (const e of S.exps) if (e) S.fseen[e.f] = Math.max(S.fseen[e.f], e.l);
  S.dlv = d.dlv && typeof d.dlv === 'object' ? d.dlv : {};
  S.dcnt = d.dcnt && typeof d.dcnt === 'object' ? d.dcnt : {};
  S.legendT = +d.legendT || 0;
  S.decor = Array.isArray(d.decor) ? d.decor.filter(id => DECOR_IDS.includes(id)) : [];
  for (const id of S.decor) if (!(S.dcnt && S.dcnt[id])) { S.dcnt = S.dcnt || {}; S.dcnt[id] = 1; }
  S.placed = Array.isArray(d.placed) && d.placed.length === 4 ? d.placed.map(id => S.decor.includes(id) ? id : null) : [null, null, null, null];
  S.recipes = d.recipes && typeof d.recipes === 'object' ? d.recipes : {};
  S.cd = d.cd && typeof d.cd === 'object' ? d.cd : {};
  S.fertT = +d.fertT || 0;
  S.flags = d.flags && typeof d.flags === 'object' ? d.flags : {};
  if ((d.v || 0) < 6) migrateEco(d);
  if ((d.v || 0) < 7) migrateRoyal();
  if ((d.v || 0) < 8) { // v21 economy: the egg price and the stars already earned stay the same
    S.nbuy = Math.round(S.nbuy * Math.log(1.06) / Math.log(EGG_UP));
    S.runEarned *= STAR_K / STAR_K_OLD;
    if (S.stats.merge > 0 && S.restored < BUILDS.length) S.flags.oldB = S.restored;
  }
  return true;
}
// v19: angels (5) and imps (6) became one royal family (5); 6 and 7 are now caught-only families
function migrateRoyal() {
  const r = f => (f | 0) === 6 ? 5 : f;
  for (const c of S.board) if (c && (c.f | 0) === 6) c.f = 5;
  for (const j of S.jars) j[1] = r(j[1]);
  for (const e of S.exps) if (e) e.f = r(e.f);
  S.fseen[5] = Math.max(S.fseen[5], S.fseen[6]); S.fseen[6] = -1; S.fseen[7] = -1;
  for (const c of S.board) if (c && c.k === 's') S.fseen[c.f | 0] = Math.max(S.fseen[c.f | 0], c.l);
}
// v18: saves from the old economy (income 2.3^level, eggs priced by level) -> rescale money to the new curve
function migrateEco(d) {
  let oldI = 0;
  for (const v of d.board) if (Array.isArray(v) && v[0] === 's') oldI += Math.pow(2.3, clamp(v[1] | 0, 0, MAX));
  const newI = S.board.reduce((a, c) => a + (c && c.k === 's' ? INC(c.l) : 0), 0);
  const k = oldI > 0 ? Math.min(1, newI / oldI) : 1;
  for (const c of S.board) if (c && c.k === 's') { S.maxLvl = Math.max(S.maxLvl, c.l); S.runMax = Math.max(S.runMax, c.l); }
  S.coins = Math.min(S.coins * k, Math.max(300, newI * 1800));
  S.runEarned = (S.runEarned || 0) * k;
  S.nbuy = Math.min(S.nbuy, Math.max(0, Math.round(Math.log(Math.max(1, newI * 3)) / Math.log(1.06))));
}
let lastCloud = 0;
function save(force) {
  const d = snapshot();
  if (S.locked) return;
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch (e) { /* ignore */ }
  const now = NOW();
  if (S.locked) return;
  if (CLD.on && !CLD.ok) return;
  if (Y.player && (force || now - lastCloud > 20000)) { lastCloud = now; Y.player.setData(d, !!force).catch(() => {}); }
  if (VK.on) vkSave(d, force);
  if (TG.on) tgSave(d, force);
}

/* ---------- VK Bridge ---------- */
const VK = { on: false, b: null, lastSave: 0 };
async function initVK() {
  const qs = new URLSearchParams(location.search);
  if (!window.vkBridge || !qs.get('vk_app_id')) return false;
  VK.b = window.vkBridge; VK.on = true; VK.appId = qs.get('vk_app_id');
  const tmo = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms))]);
  try { await tmo(VK.b.send('VKWebAppInit'), 3000); } catch (e) { /* ignore */ }
  lang = pickLang(qs.get('vk_language') || 'ru');
  await cloudInit(4000);
  try {
    VK.b.subscribe(e => {
      const ty = e && e.detail && e.detail.type;
      if (ty === 'VKWebAppViewHide') { AU.hidden = true; updateAudio(); S.lastSeen = NOW(); save(true); }
      if (ty === 'VKWebAppViewRestore') { AU.hidden = false; updateAudio(); resumeSync().then(() => { S.lastSeen = NOW(); }); }
    });
  } catch (e) { /* ignore */ }
  try {
    const cv = await tmo(VK.b.send('VKWebAppGetClientVersion'), 2000);
    VK.isOK = !!cv && (cv.app === 'ok' || /-ok$/.test(cv.platform || ''));
  } catch (e) { /* ignore */ }
  vkPreload();
  return true;
}
function vkPreload() {
  if (!VK.on) return;
  for (const f of ['reward', 'interstitial']) VK.b.send('VKWebAppCheckNativeAds', { ad_format: f }).catch(() => {});
}
function vkSave(d, force) {
  const now = NOW();
  if (!force && now - VK.lastSave < 15000) return;
  VK.lastSave = now;
  VK.b.send('VKWebAppStorageSet', { key: SKEY, value: JSON.stringify(d) }).catch(() => { VK.lastSave = 0; }); // not saved: try again with the next autosave
}

/* ---------- Native (Android via Capacitor) ---------- */
const CAP = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
function haptic(kind) {
  if (S.fxLow && kind === 'light') return;
  try { if (TG.on) TG.w.HapticFeedback.impactOccurred(kind); } catch (e) { /* ignore */ }
  try { if (CAP && window.Capacitor.Plugins.Haptics) window.Capacitor.Plugins.Haptics.impact({ style: kind === 'heavy' ? 'HEAVY' : kind === 'light' ? 'LIGHT' : 'MEDIUM' }); } catch (e) { /* ignore */ }
}
const CLOSE_BTN = { featScr: 'btnFeatClose', intScr: 'btnIntBack', book: 'btnBookClose', achScr: 'btnAchClose', how: 'btnHowClose', setScr: 'btnSetClose',
  dailyScr: 'btnDailyClose', slotScr: 'btnSlotNo', ad: 'btnAdNo', build: 'btnBuildClose', unlock: 'btnUnlockOk', level: 'btnLvlOk', offline: 'btnOffOk', ghostScr: 'btnGhostOk' };
let backT = 0;
function onBack() {
  if (adWait) return;
  if (S.mg) { endGame(); return; } // leave the mini-game with what is already earned
  if (dlg.on) { $('dialog').click(); return; }
  if (S.modal) { const b = CLOSE_BTN[S.modal]; if (b && $(b)) $(b).click(); return; }
  if (S.view === 'farm') { setView('board'); return; }
  const now = NOW();
  if (now - backT < 2000) { save(true); try { window.Capacitor.Plugins.App.exitApp(); } catch (e) { /* ignore */ } return; }
  backT = now; toast(l8('exitHint'));
}
function initNative() {
  if (!CAP) return;
  try {
    const App = window.Capacitor.Plugins.App;
    App.addListener('backButton', onBack);
    capAdsInit();
    App.addListener('pause', () => { AU.hidden = true; updateAudio(); S.lastSeen = NOW(); save(true); });
    App.addListener('resume', () => { AU.hidden = false; updateAudio(); resumeSync().then(() => { S.lastSeen = NOW(); }); });
  } catch (e) { /* ignore */ }
}
window.__onBack = () => onBack();
/* v20: VK Ads (myTarget) in the Android app — rewarded on x2/🎁, fullscreen at most once per 3 min */
const VKADS = { rw: 2157407, it: 2157413 };
const vkAds = () => CAP && window.Capacitor.Plugins && window.Capacitor.Plugins.VkAds;
let capAdBusy = false, capAdT = 0, capItT = 0;
function capAdsInit() {
  const P = vkAds(); if (!P) return;
  try { P.addListener('adShown', () => { clearTimeout(capAdT); capAdT = 0; clearTimeout(capItT); capItT = 0; }); } catch (e) { /* ignore */ }
  P.preload({ rw: VKADS.rw, it: VKADS.it }).catch(() => {});
}
function capRewarded(res) {
  const P = vkAds(); if (!P) return res(true);
  if (capAdBusy) return res(false);
  capAdBusy = true; setAdMute(true);
  const noAd = () => toast(lang === 'ru' ? 'Реклама сейчас недоступна, попробуй чуть позже' : lang === 'es' ? 'Anuncio no disponible, inténtalo más tarde' : 'No ad right now, try again a bit later');
  let over = false;
  const fin = (ok, fb) => { if (over) return; over = true; clearTimeout(capAdT); capAdT = 0; capAdBusy = false; setAdMute(false); fb ? adFallback(res, noAd) : res(ok); };
  capAdT = setTimeout(() => { P.cancel().catch(() => {}); fin(false, true); }, 9000); // slow network: don't keep the player waiting
  P.rewarded({ slot: VKADS.rw }).then(r => {
    if (r && r.busy) return fin(false);
    if (r && r.done) return fin(true);
    fin(false, !!(r && r.err)); // closed early: no reward; no ad / error: fallback bonus
  }).catch(() => fin(false, true));
}
function capInterstitial(res) {
  const P = vkAds();
  if (!P || NOW() - lastInter < 180000) return res();
  setAdMute(true);
  let over = false; const fin = () => { if (over) return; over = true; clearTimeout(capItT); capItT = 0; setAdMute(false); res(); };
  capItT = setTimeout(fin, 6000); // nothing appeared: never keep the player on the loading curtain
  P.interstitial({ slot: VKADS.it }).then(r => { lastInter = r && r.shown ? NOW() : NOW() - 120000; /* not loaded yet: try again in a minute */ }).catch(() => {}).then(fin);
}

/*@TG*//* ---------- Telegram Mini App ---------- */
const TG = { on: false, w: null, ads: null, lastSave: 0, cfg: window.TG_CONFIG || {} };
async function initTG() {
  const w = window.Telegram && window.Telegram.WebApp;
  if (!w || !w.initData) return false;
  TG.on = true; TG.w = w;
  try { w.ready(); w.expand(); } catch (e) { /* ignore */ }
  try { w.disableVerticalSwipes && w.disableVerticalSwipes(); } catch (e) { /* ignore */ }
  try { w.setHeaderColor && w.setHeaderColor('#5ab8f5'); w.setBackgroundColor && w.setBackgroundColor('#5ab8f5'); } catch (e) { /* ignore */ }
  try { const u = w.initDataUnsafe && w.initDataUnsafe.user; if (u && u.language_code) lang = pickLang(u.language_code); } catch (e) { /* ignore */ }
  await cloudInit(4000);
  try {
    w.onEvent('deactivated', () => { AU.hidden = true; updateAudio(); S.lastSeen = NOW(); save(true); });
    w.onEvent('activated', () => { AU.hidden = false; updateAudio(); resumeSync().then(() => { S.lastSeen = NOW(); }); });
  } catch (e) { /* ignore */ }
  if (TG.cfg.adsgramBlock) await Promise.race([tgAdsLoad(), new Promise(res => setTimeout(res, 4000))]);
  return true;
}
// Adsgram: the script may load slower than 4 s (weak network), so it keeps loading in the background
// and is retried when the player presses an ad button.
let tgAdsP = null, adBusy = false;
function tgAdsInit() {
  try { if (!TG.ads && window.Adsgram) TG.ads = window.Adsgram.init({ blockId: String(TG.cfg.adsgramBlock) }); } catch (e) { /* ignore */ }
  return !!TG.ads;
}
function tgAdsLoad() {
  if (TG.ads || tgAdsInit()) return Promise.resolve(true);
  if (!tgAdsP) tgAdsP = new Promise(res => {
    const sc = document.createElement('script'); sc.src = 'https://sad.adsgram.ai/js/sad.min.js';
    sc.onload = () => res(tgAdsInit());
    sc.onerror = () => { tgAdsP = null; sc.remove(); res(false); };
    document.head.appendChild(sc);
  });
  return tgAdsP;
}
function tgRewarded(res) {
  if (!TG.cfg.adsgramBlock) return res(true); // ads switched off in tg-config.js: free bonus
  if (adBusy) return res(false); // a second tap while the ad is opening
  adBusy = true;
  const noAd = () => toast(lang === 'ru' ? 'Реклама сейчас недоступна, попробуй чуть позже' : lang === 'es' ? 'Anuncio no disponible, inténtalo más tarde' : 'No ad right now, try again a bit later');
  const end = ok => { adBusy = false; setAdMute(false); res(ok); };
  // test build only: show the exact reason from Adsgram, to tell "no ads to show" from a loading error
  const why = m => { if (TESTV) setTimeout(() => toast('🔧 Adsgram: ' + m), 2600); };
  const fail = m => { adBusy = false; setAdMute(false); why(m); adFallback(res, noAd); };
  Promise.race([tgAdsLoad(), new Promise(r => setTimeout(() => r(false), 6000))]).then(ok => {
    if (!ok || !TG.ads) return fail(!window.Adsgram ? 'скрипт рекламы не загрузился (сеть/блокировщик)' : 'init не удался, блок ' + TG.cfg.adsgramBlock);
    setAdMute(true);
    TG.ads.show().then(r => { if (!(r && r.done)) why('закрыто досрочно'); end(!!(r && r.done)); }).catch(r => {
      // closed early: no reward, no message; no fill / error: free bonus (limited) or a message
      if (!r || r.error !== false) return fail(r ? [r.state, r.description].filter(Boolean).join(' · ') || JSON.stringify(r) : 'пустой ответ');
      end(false);
    });
  });
}
function tgSave(d, force) {
  const now = NOW();
  if (!force && now - TG.lastSave < 10000) return;
  TG.lastSave = now;
  try { TG.w.CloudStorage.setItem(SKEY, JSON.stringify(d), e => { if (e) TG.lastSave = 0; }); } catch (e) { /* ignore */ }
  if (force) tgSync(false);
}
/* --- v14: Telegram social: referrals, stories, sharing, channel, reminders --- */
const tgUid = () => { try { return TG.w.initDataUnsafe.user.id; } catch (e) { return 0; } };
const tgRefLink = () => TG.cfg.link + (tgUid() ? '?startapp=r' + tgUid() : '');
const tgBase = () => location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
const REF_LVL = 4; // Мармеладка+ (level index 4 = 5th slime)
async function tgApi(path, body) {
  if (!TG.cfg.api) return null;
  try {
    const r = await fetch(TG.cfg.api.replace(/\/$/, '') + path, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(Object.assign({ initData: TG.w.initData }, body || {})) });
    return r.ok ? await r.json() : null;
  } catch (e) { return null; }
}
function socReward(why) {
  const ids = ['growth', 'luck', 'gold'], p = ids[Math.floor(Math.random() * ids.length)];
  S.inv[p] = (S.inv[p] || 0) + 1; addEss(20);
  return `${PIMG(p, 'pBig')}<p class="story">${why}</p><div class="incLine">+20 💜 · ${pt(p, 0)}</div>`;
}
function tgStart() {
  S.soc = S.soc || {};
  let sp = '';
  try { sp = TG.w.initDataUnsafe.start_param || ''; } catch (e) { /* ignore */ }
  const m = /^r(\d+)$/.exec(sp), ru = lang === 'ru';
  if (m && +m[1] !== tgUid() && !S.soc.refBy && S.maxLvl < REF_LVL) {
    S.soc.refBy = +m[1]; save();
    setTimeout(() => toast(ru ? `Тебя пригласил друг! Вырасти слайма «${NAMES.ru[REF_LVL]}» — и вы оба получите подарок 🎁` : lang === 'es' ? `¡Un amigo te invitó! Cría a ${NAMES.es[REF_LVL]} y los dos recibiréis un regalo 🎁` : `A friend invited you! Grow ${NAMES.en[REF_LVL]} and you both get a gift 🎁`), 2500);
  }
  bind('btnStory', () => { sfx.click(); tgStory(S.unlockLvl); });
  bind('btnSendFriend', () => { sfx.click(); tgSendSlime(S.unlockLvl); });
  bind('setStory', () => { sfx.click(); tgStory(); });
  bind('setChannel', () => { sfx.click(); tgChannel(); });
  $('btnSendFriend').hidden = false;
  $('setStory').hidden = !TG.w.shareToStory;
  $('btnStory').hidden = !TG.w.shareToStory;
  $('setChannel').hidden = !TG.cfg.channel || !!S.soc.sub;
  setInterval(tgCheck, 5000);
  setTimeout(() => tgSync(true), 4000);
}
// periodic: invited friend reached the goal level -> reward + tell the server
function tgCheck() {
  const sc = S.soc; if (!sc) return;
  if (sc.refBy && S.maxLvl >= REF_LVL && !sc.refDone && !S.modal) {
    sc.refDone = 1; save();
    queueModal(() => featScreen(lang === 'ru' ? 'Подарок за приглашение' : lang === 'es' ? 'Regalo por invitar' : 'Invite gift', socReward(lang === 'ru' ? `Ты вырастил слайма «${NAMES.ru[REF_LVL]}»! Подарок тебе — и другу, который тебя позвал.` : lang === 'es' ? `¡Has criado a ${NAMES.es[REF_LVL]}! Un regalo para ti y para el amigo que te invitó.` : `You grew ${NAMES.en[REF_LVL]}! A gift for you and the friend who invited you.`)));
  }
  if (sc.refDone && !sc.refSent && TG.cfg.api && !sc.refBusy) { sc.refBusy = 1; tgApi('/ref', { inviter: sc.refBy }).then(r => { sc.refBusy = 0; if (r && r.ok) { sc.refSent = 1; save(); } }); }
  if (!sc.waAsked && S.plvl >= 3 && TG.cfg.api && !S.modal && !dlg.on && S.view !== 'farm' && TG.w.requestWriteAccess) {
    sc.waAsked = 1; save();
    const ru = lang === 'ru';
    try {
      TG.w.showConfirm(ru ? 'Напомнить, когда слаймы накопят монетки? Пишем не чаще раза в день.' : lang === 'es' ? '¿Te avisamos cuando tus slimes acumulen monedas? Como máximo una vez al día.' : 'Remind you when your slimes have piled up coins? At most once a day.', ok => {
        if (!ok) return;
        TG.w.requestWriteAccess(g => { sc.wa = g ? 1 : 0; save(); tgSync(false); });
      });
    } catch (e) { /* ignore */ }
  }
}
// tell the server when to remind (offline earnings full) and collect friend rewards
let tgSyncT = 0, tgClaimed = false;
async function tgSync(claim) {
  claim = claim || !tgClaimed;
  if (!TG.cfg.api || (!claim && NOW() - tgSyncT < 15000)) return;
  tgSyncT = NOW(); if (claim) tgClaimed = true;
  const r = await tgApi('/sync', { notifyAt: S.soc && S.soc.wa ? NOW() + 4 * 3600 * 1000 : 0, lang: lang === 'ru' ? 'ru' : 'en', claim: !!claim });
  if (r && r.credits > 0) {
    const n = r.credits, ru = lang === 'ru';
    let html = '';
    for (let k = 0; k < n; k++) html = socReward(ru ? (n > 1 ? `Друзья, которых ты позвал, вырастили слайма «${NAMES.ru[REF_LVL]}» (${n})! Спасибо!` : `Друг, которого ты позвал, вырастил слайма «${NAMES.ru[REF_LVL]}»! Спасибо!`) : lang === 'es' ? (n > 1 ? `¡Los amigos que invitaste criaron a ${NAMES.es[REF_LVL]} (${n})! ¡Gracias!` : `¡El amigo que invitaste crió a ${NAMES.es[REF_LVL]}! ¡Gracias!`) : `${n} invited friend(s) grew ${NAMES.en[REF_LVL]}! Thanks for inviting.`);
    S.soc.friends = (S.soc.friends || 0) + n; save();
    queueModal(() => featScreen(ru ? 'Друзья принесли подарки' : lang === 'es' ? 'Regalos de tus amigos' : 'Gifts from friends', html + (n > 1 ? `<div class="small">×${n}</div>` : '')));
  }
}
function tgStory(l) {
  const ru = lang === 'ru', img = tgBase() + 'share/story_' + (l === undefined ? 'farm' : l) + '.jpg';
  const text = (l === undefined ? (ru ? 'Моя слаймо-ферма 🐾 ' : lang === 'es' ? 'Mi granja de slimes 🐾 ' : 'My slime farm 🐾 ') : (ru ? `Мой новый слайм — ${NAMES.ru[l]}! ` : lang === 'es' ? `¡Mi nuevo slime: ${NAMES.es[l]}! ` : `My new slime: ${NAMES.en[l]}! `)) + tgRefLink();
  const o = { text: text.slice(0, 200) };
  try { if (TG.w.initDataUnsafe.user.is_premium) o.widget_link = { url: tgRefLink(), name: ru ? 'Играть' : lang === 'es' ? 'Jugar' : 'Play' }; } catch (e) { /* ignore */ }
  try { TG.w.shareToStory(img, o); } catch (e) { toast(ru ? 'Сторис недоступны в этой версии Telegram' : lang === 'es' ? 'Las historias no están disponibles en esta versión de Telegram' : 'Stories are not available here'); }
}
function tgSendSlime(l) {
  const ru = lang === 'ru', url = tgBase() + 'share/' + l + '.html' + (tgUid() ? '?r=' + tgUid() : '');
  const txt = ru ? `Смотри, кто у меня вырос: ${NAMES.ru[l]}! Заходи на мою ферму 🐾` : lang === 'es' ? `¡Mira a quién crié: ${NAMES.es[l]}! Ven a mi granja 🐾` : `Look who I grew: ${NAMES.en[l]}! Come play 🐾`;
  try { TG.w.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(txt)); } catch (e) { /* ignore */ }
}
async function tgChannel() {
  const ru = lang === 'ru', sc = S.soc; if (sc.sub) return;
  const link = 'https://t.me/' + String(TG.cfg.channel).replace(/^@/, '');
  if (!sc.chOpened) { sc.chOpened = 1; try { TG.w.openTelegramLink(link); } catch (e) { /* ignore */ } $('setChannelTxt').textContent = ru ? 'Я подписался — забрать зелье' : lang === 'es' ? 'Ya me suscribí: recoger la poción' : 'I subscribed — get the potion'; return; }
  let ok = true;
  if (TG.cfg.api) { const r = await tgApi('/sub', {}); ok = !!(r && r.member); }
  if (!ok) { try { TG.w.openTelegramLink(link); } catch (e) { /* ignore */ } toast(ru ? 'Подписка пока не видна — подпишись на канал и нажми ещё раз' : lang === 'es' ? 'Aún no se ve la suscripción: suscríbete al canal y pulsa otra vez' : 'Not subscribed yet — subscribe and tap again'); return; }
  sc.sub = 1; save(); $('setChannel').hidden = true;
  featScreen(ru ? 'Спасибо за подписку!' : lang === 'es' ? '¡Gracias por suscribirte!' : 'Thanks for subscribing!', socReward(ru ? 'В канале — новости фермы, розыгрыши и подсказки.' : lang === 'es' ? 'En el canal: noticias de la granja, sorteos y consejos.' : 'News, giveaways and tips in the channel.'));
}

/*@/TG*/
/* ---------- Yandex SDK ---------- */
const Y = { sdk: null, player: null };
async function initSDK() {
  if (!window.YaGames) return;
  try {
    const sdk = await Promise.race([window.YaGames.init(), new Promise((_, r) => setTimeout(() => r(new Error('to')), 7000))]);
    Y.sdk = sdk;
    try { lang = pickLang(sdk.environment.i18n.lang); } catch (e) { /* ignore */ }
    await cloudInit(6000);
    try {
      sdk.on('game_api_pause', () => { AU.adMute = true; updateAudio(); });
      sdk.on('game_api_resume', () => { AU.adMute = false; updateAudio(); });
    } catch (e) { /* ignore */ }
  } catch (e) { /* ignore */ }
}
function gameplay(on) {
  try { const g = Y.sdk && Y.sdk.features.GameplayAPI; if (g) on ? g.start() : g.stop(); } catch (e) { /* ignore */ }
}
const setAdMute = m => { AU.adMute = m; updateAudio(); };
let lastInter = 0;
const interReady = () => (CAP ? !!vkAds() && NOW() - lastInter >= 180000 : (VK.on || Y.sdk) && !TG.on && NOW() - lastInter >= 90000);
function loader(on, txt, curtain) {
  const el = $('loader'); el.classList.toggle('hide', !on); el.classList.toggle('curtain', !!curtain);
  $('loaderTxt').textContent = txt || '';
}
function showInterstitial() {
  return new Promise(res => {
    if (CAP) return capInterstitial(res);
    if (VK.on) {
      if (NOW() - lastInter < 90000) return res();
      lastInter = NOW(); setAdMute(true);
      within(VK.b.send('VKWebAppShowNativeAds', { ad_format: 'interstitial' }), 90000).catch(() => {}).then(() => { setAdMute(false); vkPreload(); res(); });
      return;
    }
    if (!Y.sdk || NOW() - lastInter < 90000) return res();
    lastInter = NOW();
    let done = false, opened = false;
    const fin = () => { if (!done) { done = true; setAdMute(false); res(); } };
    setTimeout(() => { if (!opened) fin(); }, 6000);
    try {
      Y.sdk.adv.showFullscreenAdv({ callbacks: { onOpen: () => { opened = true; setAdMute(true); }, onClose: fin, onError: fin, onOffline: fin } });
    } catch (e) { fin(); }
  });
}
// v19b: when the ad network has nothing to show, the player still gets the reward — at most once per 3 minutes
function adFallback(res, sayNo) {
  if (NOW() - (+S.cd.freeAd || 0) >= 180000) { S.cd.freeAd = NOW(); save(); toast(lang === 'ru' ? 'Реклама не загрузилась — держи бонус бесплатно 🎁' : lang === 'es' ? 'El anuncio no cargó: ¡bonus gratis! 🎁' : 'The ad did not load — here is the bonus for free 🎁'); return res(true); }
  sayNo(); res(false);
}
// one ad at a time: while it opens the screen is covered, so a second tap cannot spend or lose the bonus
let adWait = false;
function showRewarded() {
  if (adWait) return new Promise(() => {}); // ignored tap
  adWait = true; $('adGate').hidden = false;
  let tm; const stop = new Promise(res => { tm = setTimeout(() => { setAdMute(false); res(false); }, 180000); });
  return Promise.race([openRewarded().catch(() => false), stop]).then(ok => { clearTimeout(tm); adWait = false; $('adGate').hidden = true; return !!ok; });
}
function openRewarded() {
  return new Promise(res => {
    /*@TG*/ if (TG.on) return tgRewarded(res); /*@/TG*/
    if (VK.on) {
      setAdMute(true);
      VK.b.send('VKWebAppShowNativeAds', { ad_format: 'reward' })
        .then(r => { setAdMute(false); vkPreload(); res(!!(r && r.result)); })
        .catch(() => { setAdMute(false); vkPreload(); adFallback(res, () => toast(lang === 'ru' ? 'Реклама пока недоступна' : lang === 'es' ? 'Anuncio no disponible' : 'Ad not available')); });
      return;
    }
    if (CAP && vkAds()) return capRewarded(res);
    if (!Y.sdk) return res(true);
    let got = false; setAdMute(true);
    try {
      Y.sdk.adv.showRewardedVideo({ callbacks: {
        onRewarded: () => { got = true; },
        onClose: () => { setAdMute(false); res(got); },
        onError: () => { setAdMute(false); res(false); },
      } });
    } catch (e) { setAdMute(false); res(false); }
  });
}

/* ---------- Audio ---------- */
const AU = { ctx: null, master: null, adMute: false, hidden: false, music: null };
// v15: recorded "goo" sound for petting slimes (Pixabay, floraphonic — free licence)
const GOO = { raw: null, buf: null };
try { fetch('assets/sfx/goo.mp3').then(r => r.ok ? r.arrayBuffer() : null).then(a => { GOO.raw = a; decodeGoo(); }).catch(() => {}); } catch (e) { /* ignore */ }
function decodeGoo() {
  if (!AU.ctx || !GOO.raw || GOO.buf || GOO.busy) return;
  GOO.busy = true;
  try { AU.ctx.decodeAudioData(GOO.raw.slice(0), b => { GOO.buf = b; }, () => {}); } catch (e) { /* ignore */ }
}
function unlockAudio() {
  if (AU.ctx) { if (AU.ctx.state === 'suspended') AU.ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  AU.ctx = new AC(); AU.master = AU.ctx.createGain(); AU.master.connect(AU.ctx.destination);
  try {
    const c = AU.ctx, len = Math.floor(c.sampleRate * 1.6), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
    AU.rev = c.createConvolver(); AU.rev.buffer = ir;
    AU.fx = c.createGain(); AU.fx.gain.value = .14;
    AU.dly = c.createDelay(1); AU.dly.delayTime.value = .19;
    const fb = c.createGain(); fb.gain.value = .28; const dg = c.createGain(); dg.gain.value = .22;
    AU.fx.connect(AU.rev); AU.rev.connect(AU.master);
    AU.fx.connect(AU.dly); AU.dly.connect(fb); fb.connect(AU.dly); AU.dly.connect(dg); dg.connect(AU.master);
  } catch (e) { AU.fx = null; }
  updateAudio(); startMusic(); decodeGoo();
}
function updateAudio() {
  if (!AU.master) return;
  AU.master.gain.setTargetAtTime(S.sound && !AU.adMute && !AU.hidden ? .7 : 0, AU.ctx.currentTime, .03);
}
function tone(f1, f2, dur, type = 'sine', vol = .2, delay = 0) {
  if (!AU.ctx || !S.sound) return;
  const c = AU.ctx, t0 = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(f1, t0); o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t0 + dur);
  g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + .01); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur);
  o.connect(g); g.connect(AU.master); if (AU.fx) g.connect(AU.fx); o.start(t0); o.stop(t0 + dur + .05);
}
function thump(f, dur, vol, delay = 0) { // deep bass "pum"
  if (!AU.ctx || !S.sound) return;
  const c = AU.ctx, t0 = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
  o.type = 'sine'; o.frequency.setValueAtTime(f * 2.2, t0); o.frequency.exponentialRampToValueAtTime(f, t0 + .06); o.frequency.exponentialRampToValueAtTime(f * .7, t0 + dur);
  g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + .008); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur);
  o.connect(g); g.connect(AU.master); if (AU.fx) g.connect(AU.fx); o.start(t0); o.stop(t0 + dur + .05);
}
// v18b: every family has its own voice (layered over the goo sound)
let facSfxT = 0;
function facSfx(f, l, vol = .6) {
  if (!AU.ctx || !S.sound) return;
  const now = AU.ctx.currentTime; if (now - facSfxT < .07) return; facSfxT = now;
  const k = 1 - TIER(l) * .06, v = .12 * vol, j = 1 + rand(-.03, .03);
  switch (f | 0) {
    case 0: [523, 659, 784].forEach((h, i) => tone(h * k * j, h * k * j * 1.02, .11, 'triangle', v, i * .055)); break; // jolly: major arpeggio
    case 1: tone(150 * k, 85 * k, .22, 'sawtooth', v * .7); tone(112 * k, 70 * k, .2, 'square', v * .45, .02); thump(70, .18, v * 1.4); break; // grumpy: growl
    case 2: [0, 1, 2].forEach(i => tone((1250 - i * 180) * k * j, (520 - i * 60) * k, .075, 'sine', v * (1 - i * .2), i * .085)); break; // weepy: drip-drip-drip
    case 3: tone(1568 * k * j, 1760 * k * j, .12, 'sine', v); tone(2093 * k * j, 2093 * k * j, .22, 'sine', v * .6, .07); break; // sweeties: sparkle
    case 4: tone(430 * k, 210 * k, .45, 'sine', v * .8); tone(330 * k, 170 * k, .4, 'triangle', v * .4, .08); break; // sleepy: yawn
    case 5: [392, 523, 659, 784].forEach((h, i) => tone(h * k, h * k * 1.01, i === 3 ? .32 : .1, 'square', v * .4, i * .09)); break; // royals: fanfare
    case 6: [0, 1].forEach(i => tone((900 - i * 250) * k * j, (300 - i * 80) * k, .09, 'triangle', v * .5, i * .07)); thump(180, .08, v * .6); break; // dustlings: puff-puff
    case 7: [0, 1, 2].forEach(i => tone((300 + i * 160) * k * j, (900 + i * 250) * k * j, .06, 'sine', v * .8, i * .06)); break; // splashies: bloop-bloop
    case 8: [1319, 1760, 2349].forEach((h, i) => tone(h * k * j, h * k * j, .26, 'sine', v * (.7 - i * .15), i * .06)); break; // frosties: icy chime
    case 9: [440, 554, 466, 587].forEach((h, i) => tone(h * k * j, h * k * j * 1.01, .1, 'triangle', v * .8, i * .075)); break; // sandies: desert flute
    case 10: [784, 988, 1175, 1568].forEach((h, i) => tone(h * k * j, h * k * j * 1.03, .09, 'sine', v * .8, i * .05)); break; // candies: music box
  }
}
const sfx = {
  pick() { tone(500, 700, .07, 'sine', .12); },
  place() { tone(400, 250, .08, 'sine', .12); },
  merge(l) {
    const b = 300 * Math.pow(1.09, l), n = 2 + Math.floor(l / 3);
    const sc = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5];
    for (let i = 0; i < n; i++) tone(b * sc[i % 8], b * sc[i % 8] * 1.02, .16, i % 2 ? 'triangle' : 'sine', .2 - i * .015, i * .06);
    if (l >= 10) for (let i = 0; i < 6; i++) tone(2000 + i * 300, 2600 + i * 300, .08, 'sine', .04, .1 + i * .05);
  },
  tap(l, vol = 1) {
    if (!AU.ctx || !S.sound) return;
    const k = (1.35 - l * .025) * (1 + (l % 3) * .08), v = vol * .6;
    switch (l % 6) {
      case 0: wob(320 * k, 640 * k, .18, 18, 60 * k, 'sine', .22 * v); break;           // boing
      case 1: tone(950 * k, 1500 * k, .09, 'square', .045 * v); tone(1500 * k, 1100 * k, .07, 'square', .035 * v, .08); break; // squeak
      case 2: tone(700 * k, 110 * k, .1, 'sine', .3 * v); break;                     // plop
      case 3: [0, 1, 2, 3].forEach(i => tone((700 + (i % 2) * 220) * k, (760 + (i % 2) * 220) * k, .05, 'triangle', .12 * v, i * .055)); break; // giggle
      case 4: tone(260 * k, 230 * k, .16, 'sawtooth', .07 * v); tone(390 * k, 345 * k, .16, 'sawtooth', .04 * v); break; // honk
      default: wob(520 * k, 480 * k, .22, 28, 40 * k, 'sine', .2 * v);              // wobble
    }
  },
  goo(l, vol = 1) {
    if (!AU.ctx || !S.sound) return;
    if (!GOO.buf) { this.tap(l, vol); return; }
    const c = AU.ctx, src = c.createBufferSource(), g = c.createGain();
    src.buffer = GOO.buf; src.playbackRate.value = clamp(1.3 - l * .028, .78, 1.3) * (1 + (Math.random() - .5) * .08);
    g.gain.value = .55 * vol; src.connect(g); g.connect(AU.master); src.start();
  },
  nope() { tone(330, 300, .1, 'triangle', .1); tone(250, 210, .14, 'triangle', .1, .12); },
  wild() { thump(100, .25, .35); [500, 700, 600, 900, 1200].forEach((f, i) => tone(f, f * 1.25, .1, 'triangle', .11, .08 + i * .08)); wob(400, 900, .4, 12, 40, 'sine', .12); },
  ghost() { [1046, 1318, 1568, 2093].forEach((f, i) => wob(f, f * 1.01, 1.1, 5, 12, 'sine', .06, i * .09)); tone(3136, 4186, .5, 'sine', .03, .35); },
  bug() { [0, 1, 2, 3].forEach(i => tone(160 + (i % 2) * 40, 140, .05, 'sawtooth', .05, i * .06)); },
  squish() { thump(150, .12, .3); tone(400, 120, .09, 'square', .05); },
  splat() { thump(80, .35, .45); tone(900, 90, .3, 'sawtooth', .07); [0, 1, 2].forEach(i => tone(1200 + i * 300, 1600, .06, 'sine', .06, .1 + i * .05)); },
  coin2() { tone(1568, 2093, .05, 'square', .03); tone(2093, 2637, .06, 'square', .025, .04); },
  hatch(r) { thump(110, .3, .4); [523, 659, 784, 1046, 1318].slice(0, 2 + r).forEach((f, i) => tone(f, f, .18, 'triangle', .14, .05 + i * .07)); },
  coin() { tone(1300, 1700, .06, 'square', .025); },
  buy() { tone(600, 900, .09, 'triangle', .15); },
  fanfare() { [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, f, .3, 'triangle', .16, i * .09)); },
  hammer() { [0, .15, .3].forEach(d => { tone(180, 90, .08, 'square', .1, d); tone(1200, 800, .04, 'triangle', .06, d); }); },
  deny() { tone(220, 160, .15, 'sawtooth', .06); },
  click() { tone(900, 700, .05, 'sine', .1); },
  blip() { tone(700 + Math.random() * 200, 600, .03, 'sine', .04); },
};
function wob(f1, f2, dur, rate, depth, type, vol, delay = 0) {
  if (!AU.ctx || !S.sound) return;
  const c = AU.ctx, t0 = c.currentTime + delay, o = c.createOscillator(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain();
  o.type = type; o.frequency.setValueAtTime(f1, t0); o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t0 + dur);
  lfo.frequency.value = rate; lg.gain.value = depth; lfo.connect(lg); lg.connect(o.frequency);
  g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + .01); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur);
  o.connect(g); g.connect(AU.master); if (AU.fx) g.connect(AU.fx); o.start(t0); lfo.start(t0); o.stop(t0 + dur + .05); lfo.stop(t0 + dur + .05);
}
const CHORDS = [[0, 4, 7, 12], [5, 9, 12, 16], [-3, 0, 4, 9], [7, 11, 14, 19]];
function startMusic() {
  if (AU.music || !AU.ctx) return;
  let step = 0, next = AU.ctx.currentTime + .2;
  AU.music = setInterval(() => {
    const c = AU.ctx;
    while (next < c.currentTime + .4) {
      const mode = S.mg ? S.mg.type : 'farm';
      if (S.sound && S.music && !AU.adMute && !AU.hidden && mode !== 'farm') {
        const ch = CHORDS[Math.floor(step / 8) % 4], pat = [0, 2, 1, 3, 2, 1, 3, 2];
        if (mode === 'mill') {
          note(523 * Math.pow(2, ch[pat[step % 8]] / 12), next, .14, .03, 'square');
          if (step % 2 === 0) note(110 * Math.pow(2, ch[0] / 12), next, .16, .07, 'triangle');
          if (step % 4 === 2) note(1760, next, .04, .012, 'square');
        } else {
          note(392 * Math.pow(2, ch[pat[step % 8]] / 12), next, 1.1, .022, 'sine');
          if (step % 4 === 0) note(98 * Math.pow(2, ch[0] / 12), next, 2.4, .04, 'sine');
        }
        step++; next += mode === 'mill' ? .16 : .55; continue;
      }
      if (S.sound && S.music && !AU.adMute && !AU.hidden) {
        const ch = CHORDS[Math.floor(step / 8) % 4], pat = [0, 2, 1, 3, 2, 1, 3, 2];
        note(330 * Math.pow(2, ch[pat[step % 8]] / 12), next, .5, .025, 'triangle');
        if (EVENT_NY && step % 2 === 0) { note(2637, next, .08, .006, 'square'); note(3136, next + .04, .07, .005, 'square'); }
        if (step % 4 === 0) note(82.4 * Math.pow(2, ch[0] / 12), next, 1.2, .045, 'sine');
      }
      step++; next += .34;
    }
  }, 120);
}
function note(f, t0, dur, vol, type) {
  const c = AU.ctx, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.value = f;
  g.gain.setValueAtTime(.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + .02); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur);
  o.connect(g); g.connect(AU.master); o.start(t0); o.stop(t0 + dur + .05);
}

/* ---------- DOM ---------- */
const $ = id => document.getElementById(id);
const stage = $('stage'), canvas = $('game'), ctx = canvas.getContext('2d');
let scale = 1, dpr = 1, WIDE = false;
let WIDE_W = 760;
const safeProbe = document.createElement('div');
safeProbe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
document.body.appendChild(safeProbe);
const scr = { setScr: $('setScr'), intScr: $('intScr'), featScr: $('featScr'), slotScr: $('slotScr'), dailyScr: $('dailyScr'), achScr: $('achScr'), ghostScr: $('ghostScr'), menu: $('scrMenu'), how: $('scrHow'), ad: $('scrAd'), intro: $('scrIntro'), unlock: $('scrUnlock'), offline: $('scrOffline'), book: $('scrBook'), build: $('scrBuild'), level: $('scrLevel') };
const modalQ = [];
let scrOpenT = 0;
document.addEventListener('click', e => { if (performance.now() - scrOpenT < 380 && e.target.closest && e.target.closest('.screen')) { e.stopPropagation(); e.preventDefault(); } }, true);
function showScreen(name) {
  if (name && S.modal !== name) scrOpenT = performance.now();
  if (name !== 'featScr') featLive = null;
  for (const k in scr) scr[k].classList.toggle('show', k === name);
  S.modal = name;
  gameplay(!name);
  if (name && dlg.on) {
    dlg.q.unshift({ emo: dlg.emo, text: dlg.full, note: dlg.note });
    dlg.on = false; $('dialog').classList.remove('show');
  }
  if (!name) {
    const next = modalQ.shift();
    if (next) setTimeout(() => { if (S.modal || S.mg) modalQ.unshift(next); else next(); }, 250); // another screen may have opened meanwhile
    else if (dlg.q.length && !dlg.on) setTimeout(nextLine, 200);
  }
}
function queueModal(fn) { if (S.modal || dlg.on) modalQ.push(fn); else fn(); }
let toastTimer = 0;
function toast(m) {
  const el = $('toast'); el.textContent = m; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), Math.min(5000, 1600 + Math.max(0, String(m).length - 30) * 45)); // long tips stay longer to be read
}
function layout() {
  const cs = getComputedStyle(safeProbe);
  const st = parseFloat(cs.paddingTop) || 0, sb = parseFloat(cs.paddingBottom) || 0;
  const vw = innerWidth, vh = innerHeight - st - sb;
  WIDE = vw / vh > 1.15;
  stage.classList.toggle('wide', WIDE);
  WIDE_W = clamp(Math.round(vw / vh * H), 640, 980);
  const WW = WIDE ? WIDE_W : W;
  stage.style.setProperty('--col', (W / WW * 100) + '%');
  scale = Math.min(vw / WW, vh / H);
  const sw = WW * scale, sh = H * scale;
  Object.assign(stage.style, { width: sw + 'px', height: sh + 'px', left: (vw - sw) / 2 + 'px', top: st + (vh - sh) / 2 + 'px', fontSize: scale * 16 + 'px' });
  dpr = Math.min(devicePixelRatio || 1, S.fxLow ? 1.5 : 2);
  canvas.width = Math.round(sw * dpr); canvas.height = Math.round(sh * dpr);
  uiCache = {};
  refreshUI(true);
}
function prepCanvas(cv) {
  const r = cv.getBoundingClientRect();
  const w = Math.max(8, Math.round((r.width || 40) * dpr)), h = Math.max(8, Math.round((r.height || 40) * dpr));
  if (cv.width !== w) cv.width = w;
  if (cv.height !== h) cv.height = h;
  const c = cv.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, w, h);
  return [c, w, h];
}
function iconCanvas(cv, lvl, opts = {}) {
  const [c, w, h] = prepCanvas(cv);
  const deco = DECO[lvl];
  if (FSPR.ok) { let r = Math.min(w, h) * .36 / TS[TIER(lvl)], y = h * .5; const m = opts.forest ? null : (FMETA[opts.f | 0] || FMETA[0])[TIER(lvl)];
    if (m) { const q = 2.2 * TS[TIER(lvl)] / 150, top = y + r * .97 - m[5] * q * r; if (top < h * .03) { r = Math.min(r, h * .94 / (m[3] * q)); y = h * .5 + m[3] * q * r / 2 - (m[3] - m[5]) * q * r - r * .97; } } // tall crowns and lollipops fit into the frame
    drawSlime(c, w / 2, y, r, lvl, Object.assign({ shadow: false }, opts)); return; }
  const k = deco === 'sun' || deco === 'legend' ? .3 : deco && deco !== 'sparkle' && deco !== 'cosmic' && deco !== 'rainbow' ? .32 : .4;
  drawSlime(c, w / 2, h / 2 + (deco && deco !== 'sun' ? h * .07 : 0), Math.min(w, h) * k, lvl, Object.assign({ ly: .3, time: S.time }, opts));
}
const milaImg = new Image();
let milaOK = false;
milaImg.onload = () => { milaOK = true; $('dlgImg').src = milaImg.src; document.querySelector('.portrait').classList.add('hasImg'); uiCache = {}; };
milaImg.src = 'assets/mila.webp';
const EMO_IMG = {};
for (const e of ['happy', 'surprised', 'thinking']) { const im = new Image(); im.src = `assets/mila_${e}.webp`; EMO_IMG[e] = im; }
function drawAvatar() {
  const [c, w, h] = prepCanvas($('avatar'));
  if (milaOK) {
    const s = milaImg.width * .5;
    c.drawImage(milaImg, milaImg.width * .25, milaImg.height * .16, s, s, 0, 0, w, h);
  } else drawMila(c, w / 2, h * .5, w * .36, 'happy', 0);
}
let uiCache = {};
if (document.fonts && document.fonts.load) Promise.all([document.fonts.load('900 16px Nunito'), document.fonts.load('800 16px Nunito')]).then(() => { uiCache = {}; }).catch(() => {});
function refreshUI(force) {
  const set = (k, v, fn) => { if (force || uiCache[k] !== v) { uiCache[k] = v; fn(v); } };
  set('c', fmt(S.shown), v => { $('coins').textContent = v; $('coins').style.fontSize = v.length > 6 ? '.85em' : v.length > 5 ? '.92em' : ''; });
  set('r', fmt(income()), v => { $('rate').textContent = v; });
  const inF = S.view === 'forest', bl = inF ? 100 + fBuyLvl() : 0, pr = inF ? fPrice() : EGGP();
  set('p', fmt(pr), v => { $('price').textContent = v; });
  $('btnBuy').classList.toggle('off', S.coins < pr || (inF ? !fFree().length : !S.board.includes(null)));
  set('bl', bl, v => { if (v >= 100) { fIcon($('buyIcon'), v - 100); return; } const [c2, w, h] = prepCanvas($('buyIcon')); drawEgg(c2, w / 2, h * .48, Math.min(w, h) * .3, { hatch: 0, rar: 1 }, 0); });
  const bt = S.boostT > 0 ? `${Math.floor(S.boostT / 60)}:${String(Math.floor(S.boostT % 60)).padStart(2, '0')}` : '';
  set('bt', bt, v => { $('boostTime').textContent = v; $('boostTag').classList.toggle('on', S.boostT > 0); });
  set('snd', S.sound + lang, () => { $('btnSound').classList.toggle('muted', !S.sound); $('menuSoundLbl').textContent = S.sound ? t('soundOn') : t('soundOff'); });
  set('lvl', S.plvl, v => { $('plvl').textContent = v; $('plvl2').textContent = v; });
  set('xp', Math.floor(S.xp / XPNEED(S.plvl) * 100), v => { $('xpFill').style.width = Math.min(100, v) + '%'; });
  set('ava', milaOK, () => drawAvatar());
  const pairs = S.modal ? 0 : S.view === 'board' && S.stats.merge >= 3 ? pairsAvailable() : S.view === 'forest' ? fPairs() : 0;
  set('rb', S.view === 'board' && !S.modal && S.runMax >= REBIRTH_LVL, v => { $('btnRebirth').hidden = !v; });
  set('stars', S.stars, v => { $('starTag').hidden = !v; $('starN').textContent = v; });
  set('inv', S.canInvite && S.view === 'board' && !S.modal, v => { $('btnInviteSide').hidden = !v; });
  set('bagN', POTIONS.reduce((a, p) => a + (S.inv[p.id] || 0), 0) + S.jars.length, v => { for (const id of ['bagN', 'bagN2']) { $(id).textContent = v; $(id).hidden = !v; } });
  set('pairs', pairs, v => { $('btnMergeAll').hidden = !v; $('pairsN').textContent = v; });
  const dd = S.intro && dailyClaimable(), ad = ACH.some(achReady);
  set('dd', dd, v => $('dailyDot').classList.toggle('on', v));
  set('expd', expReady(), v => $('expDot').classList.toggle('on', v));
  set('adv', EVENT_NY ? adventReady() : -1, v => { $('btnAdvent').hidden = v === -1; $('advDot').classList.toggle('on', v === true); });
  set('ess', (S.restored > 4 || S.ess > 0) ? S.ess : -1, v => { $('essTag').hidden = v < 0; $('ess').textContent = v; });
  set('tagw', $('essTag').hidden + '' + $('starTag').hidden + S.ess + S.stars, () => requestAnimationFrame(() => { const tg = document.querySelector('.tags'); document.querySelector('.coinBox').style.setProperty('--tagw', (tg.offsetWidth + 6) + 'px'); }));
  set('fert', S.fertT > 0 || S.vigorT > 0, v => $('boostTag').classList.toggle('on', S.boostT > 0 || v));
  set('ad', ad, v => $('achDot').classList.toggle('on', v));
  set('fv', S.view === 'farm', v => stage.classList.toggle('farmView', v));
  set('view', S.view + lang, () => { $('btnView').classList.toggle('farm', S.view === 'farm'); $('viewLbl').textContent = S.view === 'farm' ? t('slimes') : t('farm'); });
  // quest
  const q = questAt(S.qi), [cur, goal] = questProgress(q), done = cur >= goal;
  set('qt', S.qi + lang, () => { $('qText').textContent = questText(q); });
  set('qp', `${cur}/${goal}`, v => { $('qProg').textContent = v; $('qFill').style.width = Math.min(100, cur / goal * 100) + '%'; });
  set('qd', done + lang + S.qi, () => {
    $('quest').classList.toggle('done', done);
    $('qReward').innerHTML = done ? t('claim') : `${COIN_SVG}${fmt(questReward())}`;
  });
}
const COIN_SVG = '<img class="coin" src="assets/ui/coin.webp" alt="">';

/* ---------- Quests logic ---------- */
function questProgress(q) {
  if (q.t === 'level') return [S.maxLvl >= q.n ? 1 : 0, 1];
  if (q.t === 'restore') return [S.restored > q.n ? 1 : 0, 1];
  return [Math.min(q.n, S.stats[q.t] - S.qbase), q.n];
}
function questText(q) {
  if (q.t === 'level') return t('q_level') + NAMES[lang][q.n];
  if (q.t === 'restore') return t('q_restore') + bname(q.n);
  return t('q_' + q.t);
}
// tapping an unfinished quest takes the player straight to where it can be done (no interstitial on the way)
let questHintT = 0;
function goQuest(q) {
  const ru = lang === 'ru', bi = id => BUILDS.findIndex(b => b.id === id), has = id => { const i = bi(id); return i >= 0 && i < S.restored; };
  const farm = () => { if (S.view !== 'farm') setView('farm'); };
  const board = () => { if (S.view !== 'board') setView('board'); };
  const needBuild = id => { farm(); const i = bi(id); if (i >= S.restored) openBuild(S.restored); };
  const nudge = id => { const el = $(id); if (!el) return; el.classList.remove('nudge'); void el.offsetWidth; el.classList.add('nudge'); setTimeout(() => el.classList.remove('nudge'), 2600); };
  switch (q.t) {
    case 'restore': farm(); openBuild(q.n); return;
    case 'exp': case 'expdone': farm(); openExpeditions(); return;
    case 'fmerge':
      if (forestOpen()) { enterForest(); return; }
      board(); toast(ru ? `Лес откроется, когда вырастишь: ${NAMES.ru[FOREST_REQ]}` : lang === 'es' ? `El bosque se abre con: ${NAMES.es[FOREST_REQ]}` : `The forest opens at: ${NAMES.en[FOREST_REQ]}`); return;
    case 'mill': if (has('windmill')) { farm(); openGame('mill'); } else needBuild('windmill'); return;
    case 'mg':
      if (has('windmill')) { farm(); openGame('mill'); } else if (has('pond')) { farm(); openGame('fish'); } else needBuild('windmill'); return;
    case 'brew': if (has('house')) { farm(); openLab(); } else needBuild('house'); return;
    case 'drink': openBag(); return;
    case 'bup': farm(); openUpgrades(); return;
    case 'rebirth': openRebirth(); return;
    case 'buy': board(); nudge('btnBuy'); return;
    case 'gift': {
      board(); const k = S.board.findIndex(c => c && c.k === 'b');
      if (k >= 0) { S.board[k].pop = 1; questHintT = 3; }
      else toast(ru ? 'Коробки с подарками сами появляются в загоне — открой, когда увидишь 🎁' : lang === 'es' ? 'Las cajas de regalo aparecen solas en el corral: ábrelas cuando las veas 🎁' : 'Gift boxes appear in the pen by themselves — open them when you see one 🎁');
      return;
    }
    case 'tap': board(); questHintT = 3; toast(ru ? 'Нажимай на слаймов в загоне' : lang === 'es' ? 'Toca a los slimes del corral' : 'Tap the slimes in the pen'); return;
    default: board(); questHintT = 3; if (!S.board.some((c, i) => c && c.k === 's' && S.board.some((d, j) => j !== i && d && d.k === 's' && d.l === c.l && d.f === c.f))) nudge('btnBuy');
  }
}
const questReward = () => Math.max(50, Math.round(baseIncome() * 45));
function claimQuest() {
  const q = questAt(S.qi), [cur, goal] = questProgress(q);
  if (cur < goal) { goQuest(q); return; }
  const r = questReward();
  S.coins += r;
  floatText(W / 2, 110, '+' + fmt(r), { size: 22, life: 1.3 });
  addXP(25 + S.qi * 4);
  sfx.fanfare();
  const st = (STORY[lang] || STORY.en)[S.qi];
  if (st) say([Array.isArray(st) ? st : st]);
  S.qi++;
  const nq = questAt(S.qi);
  S.qbase = (nq.t in S.stats) ? S.stats[nq.t] : 0;
  if (nq.t === 'restore' && nq.n === 0 && !S.flags.repairHint) { S.flags.repairHint = 1; say(SY().firstRepair); }
  save();
}
function stat(k, n = 1) { S.stats[k] += n; }
function addXP(n) {
  S.xp += n;
  while (S.xp >= XPNEED(S.plvl)) {
    S.xp -= XPNEED(S.plvl); S.plvl++;
    const lv = S.plvl, rw = Math.max(100, Math.round(baseIncome() * 90));
    S.lvlP = (S.lvlP || 0) + rw; queueModal(() => showLevelUp(lv, rw));
  }
}
let lvlReward = 0;
function showLevelUp(lv, rw) {
  lvlReward = rw;
  $('lvlBig').textContent = lv; $('lvlReward').textContent = fmt(rw);
  const cf = $('lvlConfetti'); cf.innerHTML = '';
  const cols = ['#ff5fa2', '#ffd23f', '#5fd1ff', '#7be36b', '#b38bff', '#ff8a3d'];
  for (let k = 0; k < 28; k++) { const i = document.createElement('i'); i.style.left = (Math.random() * 100) + '%'; i.style.background = cols[k % cols.length]; i.style.animationDelay = (Math.random() * .9) + 's'; i.style.animationDuration = (1.6 + Math.random() * 1.4) + 's'; i.style.transform = `rotate(${Math.random() * 360}deg)`; cf.appendChild(i); }
  showScreen('level'); sfx.fanfare(); haptic('heavy');
}
function claimLevel(mult) {
  if (S.modal !== 'level') return;
  S.lvlP = Math.max(0, (S.lvlP || 0) - lvlReward);
  S.coins += lvlReward * mult;
  floatText(W / 2, 110, '+' + fmt(lvlReward * mult), { size: 22, life: 1.3 });
  lvlReward = 0; showScreen(null); save();
}

/* ---------- Dialog ---------- */
const dlg = { q: [], on: false, full: '', shown: 0, emo: 'happy', note: false };
function say(lines) {
  for (const l of lines) dlg.q.push(Array.isArray(l) ? { emo: l[0], text: l[1] } : l);
  if (!dlg.on && !S.modal) nextLine();
}
function nextLine() {
  const l = dlg.q.shift();
  const el = $('dialog');
  if (!l) { dlg.on = false; el.classList.remove('show'); const nx = modalQ.shift(); if (nx) setTimeout(nx, 200); return; }
  if (S.modal || S.mg) { dlg.q.unshift(l); dlg.on = false; el.classList.remove('show'); return; }
  dlg.on = true; dlg.full = l.text; dlg.shown = 0; dlg.emo = l.emo || 'happy'; dlg.note = !!l.note;
  el.classList.toggle('note', dlg.note);
  $('dlgWho').textContent = dlg.note ? '✉ ' + SY().note : SY().mila;
  $('dlgText').textContent = '';
  el.classList.add('show');
  if (milaOK) {
    const alt = EMO_IMG[dlg.emo];
    $('dlgImg').src = alt && alt.complete && alt.naturalWidth ? alt.src : milaImg.src;
  }
}
$('dialog').addEventListener('click', e => {
  e.stopPropagation(); unlockAudio();
  if (dlg.shown < dlg.full.length) { dlg.shown = dlg.full.length; $('dlgText').textContent = dlg.full; return; }
  sfx.click(); nextLine();
});
function updateDialog(dt) {
  if (!dlg.on) return;
  if (dlg.shown < dlg.full.length) {
    const prev = Math.floor(dlg.shown);
    dlg.shown = Math.min(dlg.full.length, dlg.shown + dt * 45);
    if (Math.floor(dlg.shown) !== prev) { $('dlgText').textContent = dlg.full.slice(0, Math.floor(dlg.shown)); if (prev % 3 === 0 && !dlg.note) sfx.blip(); }
  }
  if (!milaOK) {
    const [c, w, h] = prepCanvas($('dlgCanvas'));
    if (dlg.note) {
      c.save(); c.translate(w / 2, h * .55); c.rotate(-.12);
      rr(c, -w * .32, -h * .24, w * .64, h * .44, w * .04); c.fillStyle = '#fffbea'; c.fill(); c.strokeStyle = '#c9a66b'; c.lineWidth = w * .025; c.stroke();
      c.strokeStyle = '#d8c49a'; c.lineWidth = w * .015; for (let k = 0; k < 4; k++) { c.beginPath(); c.moveTo(-w * .24, -h * .12 + k * h * .08); c.lineTo(w * .24, -h * .12 + k * h * .08); c.stroke(); }
      c.fillStyle = '#e2407f'; c.beginPath(); c.arc(w * .18, h * .1, w * .06, 0, TAU); c.fill();
      c.restore();
    } else {
      const talking = dlg.shown < dlg.full.length && Math.floor(S.time * 10) % 2 === 0;
      drawMila(c, w / 2, h * .38, w * .26, talking && dlg.emo === 'happy' ? 'surprised' : dlg.emo, S.time);
    }
  }
}

/* ---------- Geometry ---------- */
function gridXY(i) { const c = i % COLS, r = (i / COLS) | 0; return [GX + c * (CELL + GAP) + CELL / 2, GY + r * (CELL + GAP) + CELL / 2]; }
function gridAt(x, y) {
  const c = Math.floor((x - GX + GAP / 2) / (CELL + GAP)), r = Math.floor((y - GY + GAP / 2) / (CELL + GAP));
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return -1;
  return r * COLS + c;
}
/* ---------- v13: free-roaming pen (no cells on the main board) ---------- */
const PEN = { x0: 46, x1: 354, y0: 282, y1: 592 };
// 20 home spots in a loose honeycomb; the first slots get the spots closest to the middle of the pen
const HOMES = (() => {
  const pts = [];
  for (let r = 0; r < 5; r++) for (let c = 0; c < 4; c++) {
    const j = r * 4 + c, jx = Math.sin(j * 12.9898) * 7, jy = Math.cos(j * 78.233) * 5;
    pts.push([(r % 2 ? 108 : 70) + c * 76 + jx, 300 + r * 70 + jy]);
  }
  const ord = pts.map((_, i) => i).sort((a, b) => Math.hypot(pts[a][0] - 200, (pts[a][1] - 440) * 1.2) - Math.hypot(pts[b][0] - 200, (pts[b][1] - 440) * 1.2));
  const h = [];
  SLOT_ORDER.forEach((cell, j) => { h[cell] = pts[ord[j]]; });
  for (let k = NCELL; k < NPHYS; k++) { const q = pts[ord[(k - NCELL) % 20]]; h[k] = [clamp(q[0] + 38, PEN.x0, PEN.x1), clamp(q[1] + 35, PEN.y0, PEN.y1)]; }
  return h;
})();
const POS = [];
function posOf(i) {
  let p = POS[i];
  if (!p) {
    let [hx, hy] = HOMES[i];
    const others = SLOT_ALL.filter(j => j !== i && S.board[j] && POS[j]).map(j => POS[j]);
    const clear = (x, y) => Math.min(999, ...others.map(q => Math.min(Math.hypot(q.x - x, q.y - y), Math.hypot(q.hx - x, q.hy - y))));
    if (clear(hx, hy) < 62) {
      let bd = -1;
      for (let k = 0; k < 40; k++) { const x = k < 20 ? HOMES[SLOT_ORDER[k]][0] : rand(PEN.x0, PEN.x1), y = k < 20 ? HOMES[SLOT_ORDER[k]][1] : rand(PEN.y0, PEN.y1), d = clear(x, y); if (d > bd) { bd = d; hx = x; hy = y; } }
    }
    p = POS[i] = { hx, hy, x: hx, y: hy, fx: hx, fy: hy, tx: hx, ty: hy, hop: 0, wait: Math.random() * 2, h: 0, dir: 1 };
  }
  return p;
}
const penR = c => c && c.k === 's' ? slimeR(c.l) * .86 * (FSPR.ok ? TS[TIER(c.l)] : 1) : 26;
function penXY(i) { const p = posOf(i); return [p.x, p.y - p.h]; }
function penAt(x, y) {
  let best = -1, bd = 1e9;
  for (const i of SLOT_ALL) {
    const c = S.board[i]; if (!c) continue;
    const [px, py] = penXY(i), d = Math.hypot(x - px, y - py);
    if (d < penR(c) + 14 && d < bd) { bd = d; best = i; }
  }
  return best;
}
// free slot whose home is nearest to the point (for dropping a slime on empty grass)
function penFreeNear(x, y) {
  let best = -1, bd = 1e9;
  for (const i of freeCells(0)) { const [hx, hy] = HOMES[i], d = Math.hypot(x - hx, y - hy); if (d < bd) { bd = d; best = i; } }
  return best;
}
function penPlace(i, x, y) {
  const p = posOf(i), c = S.board[i], r = penR(c);
  x = clamp(x, PEN.x0, PEN.x1); y = clamp(y, PEN.y0, PEN.y1);
  for (let it = 0; it < 4; it++) for (const j of SLOT_ALL) {
    if (j === i || !S.board[j] || !POS[j]) continue;
    const q = POS[j], need = r + penR(S.board[j]) + 2, dx = x - q.x, dy = y - q.y, d = Math.hypot(dx, dy);
    if (d < need) { const k = (need - d) / (d || 1); x = clamp(x + (dx || 1) * k, PEN.x0, PEN.x1); y = clamp(y + dy * k, PEN.y0, PEN.y1); }
  }
  const ok = !(S.bonus && S.bonus.i === i) && SLOT_ALL.every(j => j === i || !S.board[j] || Math.hypot(posOf(j).hx - x, posOf(j).hy - y) > r + penR(S.board[j]) + 4);
  if (ok) { p.hx = x; p.hy = y; } else { [p.hx, p.hy] = HOMES[i]; }
  p.x = p.fx = p.tx = x; p.y = p.fy = p.ty = y; p.hop = 0; p.h = 0; p.wait = rand(.6, 1.4);
}
function penReset(i) { delete POS[i]; }
// v20: little idle scenes — a slime dances, bounces or dozes off; neighbours cheer when someone merges
const ACT_T = { dance: 2.4, jump: 1.5, sleep: 6 };
function setAct(p, k) { p.act = k; p.at = 0; p.wait = Math.max(p.wait || 0, ACT_T[k] + .2); }
function cheer(x, y, skip) {
  for (const i of SLOT_ALL) { const c = S.board[i]; if (!c || c.k !== 's' || i === skip || mfxOf(i)) continue; const p = posOf(i); if (p.hop > 0 || Math.hypot(p.x - x, p.y - y) > 110) continue; setAct(p, 'jump'); c.happy = Math.max(c.happy || 0, .6); }
}
function actPose(c, p) { // -> [dy, rotation, squash]
  if (!p.act || p.hop > 0 || c.boing > 0) return null;
  const T = ACT_T[p.act], t = p.at, e = Math.min(1, t * 4, (T - t) * 4);
  if (p.act === 'dance') return [Math.abs(Math.sin(t * 8)) * 5 * e, Math.sin(t * 8) * .16 * e, Math.cos(t * 16) * .05 * e];
  if (p.act === 'jump') { const k = (t / .5) % 1; return [Math.sin(k * Math.PI) * 15 * e, 0, (k < .12 || k > .88 ? .1 : -.05) * e]; }
  return [0, 0, (.08 + Math.sin(t * 2.2) * .04) * e];
}
function drawActFx(c, p, r) {
  if (p.act !== 'dance' && p.act !== 'sleep') return;
  ctx.save(); ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(60,30,80,.55)';
  for (let k = 0; k < 2; k++) {
    const q = (p.at * .6 + k * .5) % 1, T = ACT_T[p.act]; ctx.globalAlpha = Math.max(0, Math.sin(q * Math.PI) * Math.min(1, (T - p.at) * 3));
    ctx.font = `900 ${11 + q * 6}px Nunito,"DejaVu Sans",sans-serif`; const ch = p.act === 'sleep' ? 'z' : k ? '♪' : '♫';
    const x = p.x + r * .7 + Math.sin(q * 6 + k) * 4 + q * 8, y = p.y - r * .7 - q * 24;
    ctx.fillStyle = p.act === 'sleep' ? '#e6dcff' : '#fff3a0'; ctx.strokeText(ch, x, y); ctx.fillText(ch, x, y);
  }
  ctx.restore();
}
function updatePen(dt) {
  if (S.quake > 0) S.quake = Math.max(0, S.quake - dt);
  const n = S.slots, wr = clamp(100 - n * 4, 20, 64);
  for (let i = 0; i < NPHYS; i++) if (!S.board[i] && POS[i] && !(S.bonus && S.bonus.i === i)) delete POS[i]; // keep the bonus spot still (it used to jump around = flicker)
  const live = SLOT_ALL.filter(i => S.board[i]);
  for (const i of live) {
    const c = S.board[i], p = posOf(i);
    if (c.k !== 's' || (drag && drag.moved && drag.from === i) || mfxOf(i)) { if (c.k !== 's' || !mfxOf(i)) { p.hop = 0; p.h = 0; } continue; }
    if (p.act) { p.at += dt; if (p.at >= ACT_T[p.act] || p.hop > 0 || c.boing > 0 || (p.act === 'sleep' && drag && drag.from === i)) p.act = null; }
    if (p.hop > 0) {
      p.hop += dt / .42;
      const k = Math.min(1, p.hop), e = k * k * (3 - 2 * k);
      p.x = p.fx + (p.tx - p.fx) * e; p.y = p.fy + (p.ty - p.fy) * e; p.h = Math.sin(k * Math.PI) * (12 + Math.hypot(p.tx - p.fx, p.ty - p.fy) * .25);
      if (k >= 1) { p.hop = 0; p.h = 0; p.land = .25; p.wait = c.milk < 1 ? rand(2.5, 4.5) : rand(.7, 2.6); }
      continue;
    }
    if (p.land > 0) p.land -= dt;
    p.wait -= dt;
    if (p.wait > 0 || c.boing > 0) continue;
    const onB = S.bonus && S.bonus.i === i, rad = onB ? 6 : wr, r = penR(c);
    // free space around a point: distance to the nearest neighbour's edge (negative = overlapping)
    const clr = (x, y) => { let m = 999; for (const j of live) { if (j === i) continue; const q = posOf(j), rj = r + penR(S.board[j]); m = Math.min(m, Math.hypot(q.x - x, q.y - y) - rj, Math.hypot(q.tx - x, q.ty - y) - rj); } return m; };
    const cur = clr(p.x, p.y), squeezed = cur < -6;
    // tired slimes rest (a lazy hop on the spot now and then) — unless someone is standing on them
    if (!squeezed && !onB && Math.random() < (c.milk < 1 ? .3 : .13)) { setAct(p, c.milk < 1 || ((c.f | 0) === 4 && Math.random() < .7) ? 'sleep' : Math.random() < .55 ? 'dance' : 'jump'); continue; }
    if (c.milk < 1 && !squeezed) { p.fx = p.tx = p.x; p.fy = p.ty = p.y; p.hop = .001; p.wait = rand(2.5, 4.5); continue; }
    let done = squeezed; // squeezed slimes skip the wander and go straight to "find room"
    if (c.milk < 1) p.wait = rand(2.5, 4.5);
    for (let k = 0; k < 6 && !done; k++) {
      const a = Math.random() * TAU, d = Math.sqrt(Math.random()) * rad;
      let tx = clamp(p.hx + Math.cos(a) * d, PEN.x0, PEN.x1), ty = clamp(p.hy + Math.sin(a) * d * .8, PEN.y0, PEN.y1);
      const dx = tx - p.x, dy = ty - p.y, dl = Math.hypot(dx, dy), step = 34;
      if (dl > step) { tx = p.x + dx / dl * step; ty = p.y + dy / dl * step; }
      if (dl < 4) continue;
      const clash = live.some(j => { if (j === i) return false; const q = posOf(j), rr2 = r + penR(S.board[j]) + 2; return Math.hypot(q.x - tx, q.y - ty) < rr2 || Math.hypot(q.tx - tx, q.ty - ty) < rr2; });
      if (clash) continue;
      p.fx = p.x; p.fy = p.y; p.tx = tx; p.ty = ty; p.hop = .001; p.dir = Math.sign(dx) || p.dir || 1; done = true;
    }
    if (!done || squeezed) {
      // boxed in or squeezed: hop to whichever nearby spot has the most room; bounce on the spot only if nothing is better
      let best = null, bc = cur + 2;
      for (let k = 0; k < 14; k++) {
        const a = Math.random() * TAU, d = rand(18, onB ? 20 : 40);
        const tx = clamp(p.x + Math.cos(a) * d, PEN.x0, PEN.x1), ty = clamp(p.y + Math.sin(a) * d * .8, PEN.y0, PEN.y1), cc = clr(tx, ty);
        if (cc > bc) { bc = cc; best = [tx, ty]; }
      }
      p.fx = p.x; p.fy = p.y; p.hop = .001;
      if (best) { [p.tx, p.ty] = best; p.dir = Math.sign(best[0] - p.x) || p.dir || 1; if (!onB) { p.hx = best[0]; p.hy = best[1]; } }
      else { p.tx = p.x; p.ty = p.y; }
    }
  }
}
const PEN_CHIP = { x: 12, y: 182, w: 104, h: 28 };
function cellXY(i) { return S.view === 'forest' ? gridXY(i) : penXY(i); }
function cellAt(x, y) { return S.view === 'forest' ? gridAt(x, y) : penAt(x, y); }
const slimeR = l => 25 + l * .55;

/* ---------- Effects ---------- */
function burst(x, y, lvl, n, col) {
  if (S.fxLow) n = Math.ceil(n / 2);
  const L = LV[lvl];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, sp = rand(100, 300);
    S.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, r: rand(2, 5), c: col ? col[i % col.length] : Math.random() < .4 ? L.light : L.c, t: 0, life: rand(.4, .8) });
  }
  S.parts.push({ ring: true, x, y, r: 30, c: col ? col[0] : L.light, t: 0, life: .4 });
}
function coinBurst(x, y, n, floor) {
  for (let k = 0; k < n; k++) S.parts.push({ coin: true, x, y, vx: rand(-110, 110), vy: rand(-320, -170), r: rand(4, 6), t: 0, life: 1.3, floor: floor + rand(-6, 10), b: 0, rot: rand(0, 6) });
  if (S.parts.length > 260) S.parts.splice(0, S.parts.length - 260);
}
function floatText(x, y, txt, opt = {}) {
  S.texts.push({ x, y, txt, t: 0, life: opt.life || 1, size: opt.size || 15, c: opt.c || '#fff6c2', coin: opt.coin !== false, view: opt.any ? null : S.view });
  if (S.texts.length > 40) S.texts.shift();
}

/* ---------- Actions ---------- */
// free spots for a new thing of level l: grade-1 slimes/eggs can use any spot, grown ones need a paid place
function freeCells(l = 1) { const f = SLOT_ALL.filter(i => !S.board[i]); return l > 0 ? f.slice(0, roomBig()) : f; }
function spend(n) { S.coins -= n; S.lastC -= n; S.shown = Math.min(S.shown, S.coins); }
function setView(v) { S.view = v; if (v === 'farm') { LAZY.forEach(lazyBg); CAM.x = CAM.tx = 0; CAM.pan = null; refreshWalkers(); } }
function buy() {
  const f = freeCells(0);
  if (!f.length) { toast(t('full')); sfx.deny(); return; }
  const p = EGGP();
  if (S.coins < p) { toast(t('noMoney')); sfx.deny(); return; }
  spend(p);
  S.nbuy++; stat('buy');
  const i = f[0], fac = rollFac(), eg = { l: 0, rar: isRare(fac) ? 3 : 0 };
  S.board[i] = mk('e', eg.l, fac); S.board[i].rar = eg.rar; S.board[i].pop = 1; S.board[i].hatch = 0;
  if (S.view === 'board') { const [x, y] = cellXY(i); burst(x, y, 2, 6, ['#fff6dd', '#ffe9b0']); }
  else toast(lang === 'ru' ? '+1 яйцо' : lang === 'es' ? '+1 huevo' : '+1 egg');
  sfx.buy(); thump(140, .18, .3); save();
}
function drawEgg(c2, x, y, r, e, tm) {
  const k = e.hatch / EGG_T, sh = Math.sin(tm * (6 + k * 30)) * (.03 + k * .14) + (e.boing > 0 ? Math.sin(e.boing * 40) * .12 : 0);
  c2.save(); c2.translate(x, y + r * .2); c2.rotate(sh);
  c2.fillStyle = 'rgba(0,40,0,.18)'; c2.beginPath(); c2.ellipse(0, r * .95, r * .7, r * .15, 0, 0, TAU); c2.fill();
  c2.beginPath(); c2.moveTo(0, -r * 1.15); c2.bezierCurveTo(r * .9, -r * 1.1, r * .95, r * .9, 0, r * .9); c2.bezierCurveTo(-r * .95, r * .9, -r * .9, -r * 1.1, 0, -r * 1.15);
  const g = c2.createRadialGradient(-r * .3, -r * .4, r * .1, 0, 0, r * 1.2); g.addColorStop(0, '#fffdf4'); g.addColorStop(1, '#f1dcb4');
  c2.fillStyle = g; c2.fill(); c2.strokeStyle = '#8a5a2b'; c2.lineWidth = r * .07; c2.stroke();
  c2.fillStyle = RARC[e.rar | 0]; c2.globalAlpha = .85;
  for (const [sx, sy, sr] of [[-.35, -.3, .14], [.3, -.1, .11], [-.1, .35, .16], [.4, .45, .09], [.05, -.65, .08]]) { c2.beginPath(); c2.arc(sx * r, sy * r, sr * r, 0, TAU); c2.fill(); }
  c2.globalAlpha = 1;
  if (k > .35) { c2.strokeStyle = '#6b4220'; c2.lineWidth = r * .05; c2.beginPath(); c2.moveTo(-r * .5, -r * .2); c2.lineTo(-r * .2, 0); c2.lineTo(0, -r * .25); c2.lineTo(r * .25, 0); if (k > .7) { c2.lineTo(r * .5, -r * .3); c2.moveTo(-r * .2, 0); c2.lineTo(-r * .25, r * .3); } c2.stroke(); }
  c2.restore();
  if (e.hatch > 0) { c2.fillStyle = 'rgba(40,30,20,.3)'; rr(c2, x - 17, y + 30, 34, 5, 2.5); c2.fill(); c2.fillStyle = '#ffe066'; rr(c2, x - 17, y + 30, 34 * Math.min(1, k), 5, 2.5); c2.fill(); }
}
function tapEgg(i) {
  const e = S.board[i]; e.hatch += 1.2; e.boing = .25; e.pop = Math.max(e.pop, .2);
  const [x, y] = cellXY(i); tone(700 + e.hatch * 60, 500, .06, 'triangle', .1); thump(160, .1, .2);
  for (let k = 0; k < 3; k++) S.parts.push({ x, y: y - 10, vx: rand(-80, 80), vy: rand(-200, -100), r: rand(1.5, 3), c: '#f1dcb4', t: 0, life: .4 });
}
function hatchEgg(i) {
  const e = S.board[i], [x, y] = cellXY(i);
  S.board[i] = mk('s', e.l, e.f); S.board[i].pop = 1; S.board[i].happy = 1;
  burst(x, y, e.l, 14 + e.rar * 10, [RARC[e.rar | 0], '#ffffff', '#f1dcb4']); if (e.rar >= 2) ring(x, y, e.l, 1.4 + e.rar * .3);
  sfx.hatch(e.rar | 0);
  if (isRare(e.f)) { floatText(x, y - 40, `✨ ${facName(e.f)}!`, { coin: false, c: FCOL[e.f], size: 18, life: 1.6 }); S.flash = .35; }
  if (e.l > S.maxLvl) S.maxLvl = e.l;
  seeSlime(e.l, e.f);
}
function openBox(i) {
  const c = S.board[i];
  S.board[i] = mk('s', c.l, c.f); S.board[i].pop = 1; seeSlime(c.l, c.f);
  const [x, y] = cellXY(i); burst(x, y, c.l, 14);
  stat('gift'); sfx.fanfare(); save();
}
let quietMerge = false;
function ring(x, y, l, k) { S.parts.push({ ring: true, x, y, r: 40 * k, c: LV[l].light, t: 0, life: .55 }); }
function pairsAvailable() {
  const seen = {}; let n = 0;
  for (const i of SLOT_ALL) { const c = S.board[i]; if (c && c.k === 's') { const q = (c.f | 0) * 100 + c.l; seen[q] = (seen[q] || 0) + 1; } }
  let small = 0;
  for (const k in seen) { const m = Math.floor(seen[k] / 2); if (k % 100 === 0) small += m; else n += m; }
  return n + Math.min(small, roomBig() + n);
}
// v16: animated "merge all" — pairs wobble, pull together with a jelly bridge, then pop into the new slime
const MFX = [];
const MFX_T = .75; // seconds per pair
const mfxOf = i => MFX.find(m => m.a === i || m.b === i);
function mergeAll() {
  if (S.view !== 'board' || S.mg) return mergeAllNow();
  const by = {};
  for (const i of SLOT_ALL) { const c = S.board[i]; if (c && c.k === 's' && !mfxOf(i) && !(drag && drag.from === i)) { const q = (c.f | 0) * 100 + c.l; (by[q] = by[q] || []).push(i); } }
  const pairs = [];
  for (const l of Object.keys(by).map(Number).sort((a, b) => b % 100 - a % 100)) { // big pairs first: each frees a place for the babies
    const arr = by[l].slice();
    while (arr.length > 1) { // pair each slime with its nearest same-level neighbour
      const a = arr.shift(), pa = posOf(a); let bi = 0, bd = 1e9;
      arr.forEach((j, k) => { const q = posOf(j), d = Math.hypot(q.x - pa.x, q.y - pa.y); if (d < bd) { bd = d; bi = k; } });
      pairs.push([a, arr.splice(bi, 1)[0], l % 100]);
    }
  }
  { let room = roomBig() + pairs.filter(p => p[2] > 0).length - MFX.filter(m => m.l % 100 === 0).length;
    for (let k = pairs.length - 1; k >= 0; k--) if (pairs[k][2] === 0) { if (room > 0) room--; else pairs.splice(k, 1); } }
  if (!pairs.length && !MFX.length && Object.keys(by).some(q => q % 100 === 0 && by[q].length > 1)) toast(fxt('bigFull'));
  const base = MFX.length;
  pairs.forEach(([a, b, l], k) => MFX.push({ a, b, l, t: -(base + k) * .22, n: base + k }));
  if (pairs.length) MFX.total = (MFX.total || 0) + pairs.length;
  return pairs.length;
}
function updateMFX(dt) {
  if (!MFX.length) return;
  for (const m of MFX) {
    const A = S.board[m.a], B = S.board[m.b];
    if (!A || !B || A.k !== 's' || B.k !== 's' || A.l !== m.l || B.l !== m.l || (A.f | 0) !== (B.f | 0)) { m.dead = 1; continue; }
    const t0 = m.t; m.t += dt;
    const pa = posOf(m.a), pb = posOf(m.b);
    if (m.t > 0 && t0 <= 0) { m.ax = pa.x; m.ay = pa.y; m.bx = pb.x; m.by = pb.y; sfx.pick(); }
    if (m.t <= 0) continue;
    pa.hop = pb.hop = 0; pa.h = pb.h = 0; pa.wait = pb.wait = 2;
    const k = Math.min(1, m.t / MFX_T), pull = k < .3 ? 0 : Math.pow((k - .3) / .7, 2.2);
    const mx = (m.ax + m.bx) / 2, my = (m.ay + m.by) / 2;
    pa.x = m.ax + (mx - m.ax) * pull; pa.y = m.ay + (my - m.ay) * pull;
    pb.x = m.bx + (mx - m.bx) * pull; pb.y = m.by + (my - m.by) * pull;
    if (k >= 1) {
      m.dead = 1;
      pb.x = pb.hx = clamp(mx, PEN.x0, PEN.x1); pb.y = pb.hy = clamp(my, PEN.y0, PEN.y1); pb.wait = rand(1, 2);
      quietMerge = true; mergeInto(m.a, m.b); quietMerge = false;
      const l = Math.min(MAX, m.l + 1);
      sfx.goo(m.l, .7); tone(520 * Math.pow(1.06, m.n), 780 * Math.pow(1.06, m.n), .14, 'triangle', .13); thump(120, .18, .25);
      ring(mx, my, l, 1.1 + l * .05); burst(mx, my, l, 10, ['#ffffff', '#fff3a0', LV[l].light]);
      if (S.board[m.b]) S.board[m.b].pop = 1.2;
    }
  }
  for (let k = MFX.length - 1; k >= 0; k--) if (MFX[k].dead) MFX.splice(k, 1);
  if (!MFX.length && MFX.total) {
    const n = MFX.total; MFX.total = 0;
    sfx.merge(Math.min(MAX, S.maxLvl)); haptic('medium');
    if (n > 1) floatText(W / 2, 330, (lang === 'ru' ? 'Слияний: ' : lang === 'es' ? 'Fusiones: ' : 'Merges: ') + n + '!', { coin: false, c: '#ffe066', size: 26, life: 1.4 });
  }
}
// draw-time helpers: stretch toward the partner + jelly bridge
function mfxStretch(i) {
  const m = mfxOf(i); if (!m || m.t <= 0) return null;
  const k = Math.min(1, m.t / MFX_T), me = posOf(i), o = posOf(m.a === i ? m.b : m.a);
  const wob = k < .3 ? Math.sin(m.t * 60) * .06 : 0, s = k < .3 ? 0 : Math.pow((k - .3) / .7, 1.5) * .28;
  return { ang: Math.atan2(o.y - me.y, o.x - me.x), s, wob };
}
function drawMfxBridges() {
  for (const m of MFX) {
    if (m.t <= 0 || m.dead) continue;
    const k = Math.min(1, m.t / MFX_T); if (k < .62) continue;
    const pa = posOf(m.a), pb = posOf(m.b), L = LV[m.l], r = slimeR(m.l) * .86, w = r * (.2 + (k - .62) * 1.3);
    const dx = pb.x - pa.x, dy = pb.y - pa.y, d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d, mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2, pinch = w * (1 - k) * .9;
    ctx.save(); ctx.globalAlpha = .92; ctx.fillStyle = L.c;
    ctx.beginPath();
    ctx.moveTo(pa.x + nx * w, pa.y + ny * w); ctx.quadraticCurveTo(mx + nx * (w - pinch), my + ny * (w - pinch), pb.x + nx * w, pb.y + ny * w);
    ctx.lineTo(pb.x - nx * w, pb.y - ny * w); ctx.quadraticCurveTo(mx - nx * (w - pinch), my - ny * (w - pinch), pa.x - nx * w, pa.y - ny * w);
    ctx.closePath(); ctx.fill(); ctx.strokeStyle = 'rgba(60,30,40,.35)'; ctx.lineWidth = 2; ctx.stroke(); ctx.restore();
  }
}
function mergeAllNow() {
  const by = {};
  for (const i of SLOT_ALL) { const c = S.board[i]; if (c && c.k === 's') { const q = (c.f | 0) * 100 + c.l; (by[q] = by[q] || []).push(i); } }
  let n = 0, top = -1;
  for (const q of Object.keys(by).map(Number).sort((a, b) => b % 100 - a % 100)) {
    const arr = by[q], l = q % 100;
    for (let k = 0; k + 1 < arr.length; k += 2) { if (l === 0 && !roomBig()) break; quietMerge = n > 0; if (mergeInto(arr[k], arr[k + 1]) === false) break; n++; top = Math.max(top, nextG(l)); }
  }
  quietMerge = false;
  if (top >= 0) sfx.merge(top);
  return n;
}
function legendMerge(from, to) {
  S.board[from] = null; S.board[to] = null;
  const [x, y] = cellXY(to);
  S.stars++; addEss(50, x, y - 50);
  burst(x, y, MAX, 60, ['#fff6a0', '#ffd23f', '#ffffff', '#b9c4ff']); ring(x, y, MAX, 3); S.flash = .7;
  sfx.ghost(); sfx.fanfare(); haptic('heavy'); stat('merge');
  floatText(x, y - 20, '+1 ⭐', { coin: false, c: '#ffe066', size: 26, life: 1.6 });
  toast(t('starMerge'));
  if (!S.flags.starHint) { S.flags.starHint = 1; say([['surprised', t('starSay')]]); }
  save();
}
function mergeInto(from, to) {
  if (S.board[from].l === MAX) { legendMerge(from, to); return; }
  if (S.board[from].l === 0 && !roomBig()) { toast(fxt('bigFull')); sfx.deny(); S.board[from].nope = .4; S.board[to].nope = .4; return false; }
  const a = S.board[from], l = nextG(a.l);
  S.board[from] = null;
  S.board[to] = mk('s', l, a.f | 0); S.board[to].pop = 1; S.board[to].happy = .8;
  stat('merge'); addXP(l + 1);
  const [x, y] = cellXY(to); burst(x, y, l, 16 + l * 2);
  burst(x, y, l, 6 + TIER(l) * 2, [FCOL[a.f | 0], '#ffffff', '#fff3a0']); cheer(x, y, to); if (!S.fxLow) S.quake = Math.min(.34, .16 + TIER(l) * .04);
  if (l >= 6) ring(x, y, l, 1.5 + l * .08);
  if (!quietMerge) { ring(x, y, l, 1 + l * .05); sfx.goo(Math.max(0, l - 1), .6); }
  if (l >= 9) S.flash = Math.min(.6, (l - 8) * .07);
  if (!quietMerge) sfx.merge(l);
  facSfx(a.f, l, .85);
  haptic(l >= 9 ? 'heavy' : 'medium');
  floatText(x, y - 40, `${fmt(INC(l) * farmMult())}/s`, { c: LV[l].light, size: 14, coin: false });
  if (l > S.maxLvl) {
    S.maxLvl = l;
    if (l === MAX) say(SY().legend);
  }
  seeSlime(l, a.f, 450);
  if (!S.flags.firstMerge) { S.flags.firstMerge = 1; setTimeout(() => say(SY().firstMerge), 500); }
  save();
}
function tapSlime(i) {
  const c = S.board[i]; if (!c || c.k !== 's') return;
  if (c.tapT > 0) return;
  c.tapT = .12;
  const [x, y] = cellXY(i);
  if (c.milk < 1 && !onBonus(i, 'tap')) { c.nope = .5; sfx.nope(); if (!S.flags.tiredHint) { S.flags.tiredHint = 1; toast(t('tiredHint')); } return; }
  if (S.vigorT <= 0 && !onBonus(i, 'tap')) { c.milk--; c.milkT = 0; } c.boing = .28; c.bounce = 1;
  const crit = false; // v19: imps were replaced by the royal family
  const g = INC(c.l) * 3 * farmMult() * (S.boostT > 0 ? 2 : 1) * (c.f === 1 ? 2 : 1) * (1 + Math.min(1, .05 * facPow(10))) * (crit ? 10 : 1);
  if (crit) floatText(x, y - 58, '😈 ×10!', { coin: false, c: FCOL[6], size: 17 });
  S.coins += g; stat('tap');
  coinBurst(x, y - 14, S.fxLow ? 2 : 4 + Math.floor(Math.random() * 3), y + 34); sfx.coin2(); haptic('light');
  floatText(x + rand(-8, 8), y - 34, '+' + fmt(g), { size: 15 });
  sfx.goo(c.l); facSfx(c.f, c.l, .55);
  for (let k = 0; k < 4; k++) S.parts.push({ x, y: y - 10, vx: rand(-90, 90), vy: rand(-220, -120), r: rand(2, 3.5), c: LV[c.l].light, t: 0, life: .5 });
}
// v18: a popup the first time a faction reaches a new art stage
function seeSlime(l, f, delay) {
  if (f === undefined || l <= S.fseen[f]) return;
  const was = S.fseen[f]; S.fseen[f] = l;
  if (was >= 0 && TIER(was) === TIER(l)) return;
  if (delay) setTimeout(() => queueModal(() => showUnlock(l, f)), delay); else queueModal(() => showUnlock(l, f));
}
function showUnlock(l, f) {
  if (f === undefined) f = OLDF[l] || 0;
  $('unlockName').textContent = sn(l, f);
  $('unlockLore').textContent = `${facName(f)}: ${fbon(f)}. ${flore(f)}`;
  $('unlockInc').textContent = fmt(INC(l) * (f === 0 ? 1.2 : 1) * farmMult());
  showScreen('unlock'); S.unlockLvl = l; S.unlockF = f;
  sfx.fanfare();
}
function slimeInfo(tr, f) {
  S.featBack = 'book';
  const l0 = TIER_START[tr], l1 = tr < 5 ? TIER_START[tr + 1] - 1 : MAX, top = Math.min(l1, Math.max(l0, S.fseen[f]));
  featScreen(tierName(f, tr), `<canvas class="hero" id="infoHero"></canvas>
    <div class="small">${facName(f)} · ${tr + 1} / 6</div>
    <p class="story">${flore(f)}</p>
    <div class="incLine">✨ ${fbon(f)}</div>
    <div class="incLine">${l8('income')}: +${fmt(INC(l0) * (f === 0 ? 1.2 : 1) * farmMult())} ${l8('perSec')}</div>`);
  requestAnimationFrame(() => iconCanvas($('infoHero'), l0, { f }));
}
function renderBook() {
  const g = $('bookGrid'); g.innerHTML = '';
  for (let f = 0; f < NFAC; f++) {
    const hd = document.createElement('div'); hd.className = 'bookHead'; hd.style.color = f === 5 ? '#c08a00' : f === 6 ? '#9a7048' : f === 7 ? '#139c80' : f === 8 ? '#2a86c8' : f === 9 ? '#b57a10' : f === 10 ? '#e0408c' : FCOL[f]; hd.textContent = `${isRare(f) ? '✨ ' + fxt('rareTag') + ' · ' : isCatch(f) ? '🎯 ' + fxt('catchTag')[f - 6] + ' · ' : ''}${facName(f)} · ${fbon(f)}`; if (isCatch(f)) { const hp = document.createElement('p'); hp.className = 'small bookHint'; hp.textContent = fxt('catchHint')[f - 6]; g.appendChild(hd); g.appendChild(hp); } else g.appendChild(hd);
    for (let tr = 0; tr < 6; tr++) {
      const l = TIER_START[tr], open = S.fseen[f] >= l;
      const d = document.createElement('div'); d.className = 'bcard';
      const cv = document.createElement('canvas'); d.appendChild(cv);
      const sp = document.createElement('span'); sp.textContent = open ? tierName(f, tr) : '???'; d.appendChild(sp);
      if (open) d.addEventListener('click', () => { sfx.tap(l, .5); slimeInfo(tr, f); });
      g.appendChild(d);
      requestAnimationFrame(() => iconCanvas(cv, l, { f, silhouette: !open }));
    }
  }
  if (!forestOpen()) return;
  const hd = document.createElement('div'); hd.className = 'bookHead'; hd.textContent = '🌲 ' + ftx('forest'); g.appendChild(hd);
  for (let l = 0; l <= FMAX; l++) {
    const d = document.createElement('div'); d.className = 'bcard forestCard'; const cv = document.createElement('canvas'); d.appendChild(cv);
    const sp = document.createElement('span'); sp.textContent = l <= S.fmax ? FNAMES[lang][l] : '???'; d.appendChild(sp);
    if (l <= S.fmax) d.addEventListener('click', () => { S.featBack = 'book'; featScreen(FNAMES[lang][l], `<canvas class="hero" id="fHero"></canvas><p class="story">${FLORE[lang][l]}</p><div class="incLine">+${(FRATE(l) * 3600 * starMult()).toFixed(1)} ${ftx('essPer')}</div>`); requestAnimationFrame(() => fIcon($('fHero'), l)); });
    g.appendChild(d);
    requestAnimationFrame(() => { if (l <= S.fmax) fIcon(cv, l); else iconCanvas(cv, 0, { silhouette: true }); });
  }
}
let buildSel = -1;
function openBuild(i) {
  buildSel = i;
  $('buildName').textContent = bname(i);
  const btn = $('btnRepair');
  btn.classList.remove('off');
  if (i < S.restored) { btn.innerHTML = t('repaired'); btn.classList.add('off'); }
  else if (S.maxLvl < GATES[i]) { btn.innerHTML = `🔒 ${t('needSlime')} ${NAMES[lang][GATES[i]]}`; btn.classList.add('off'); }
  else if (i > S.restored) { btn.innerHTML = `🔒 ${t('first')} ${bname(S.restored)}`; btn.classList.add('off'); }
  else { btn.innerHTML = `🔨 ${t('repair')} ${COIN_SVG}${fmt(BCOST(i))}`; if (S.coins < BCOST(i)) btn.classList.add('off'); }
  $('buildBonus').textContent = t('bonus');
  const pk = 'pic_' + BUILDS[i].id, hasPic = bgOk(pk);
  $('buildPic').hidden = !hasPic; $('buildHero').hidden = hasPic;
  if (hasPic) $('buildPic').src = BGI[pk].src;
  showScreen('build');
}
function repair() {
  const i = buildSel;
  if (i !== S.restored || S.maxLvl < GATES[i]) return;
  const b = BUILDS[i];
  if (S.coins < BCOST(i)) { toast(t('noMoney')); sfx.deny(); return; }
  spend(BCOST(i));
  S.restored++;
  S.fxBuild = i; S.fxT = 0;
  showScreen(null);
  sfx.hammer();
  setTimeout(() => {
    sfx.fanfare();
    burst(b.x, b.y - b.h * .5, 0, 40, ['#ffe066', '#ff8fd8', '#7fe6cf', '#ffffff', '#9be15d']);
    floatText(b.x, b.y - b.h - 10, t('bonus'), { coin: false, c: '#a6f08a', size: 18, life: 1.6 });
  }, 450);
  addXP(60 * (i + 1));
  const fh = (FEAT_HINT[lang] || FEAT_HINT.en)[i];
  setTimeout(() => say([['happy', SY().repaired[i]], { note: true, text: SY().notes[i] }].concat(fh ? [['surprised', fh]] : [])), 1100);
  save();
}

/* ---------- Offline ---------- */
let offlineAmount = 0, offWait = false; // the amount is kept in the save until collected
function checkOffline() {
  const away = (NOW() - (S.lastSeen || NOW())) / 1000;
  if (away >= 60) {
    const base = baseIncome();
    const boosted = Math.min(away, S.boostT);
    S.boostT = Math.max(0, S.boostT - away);
    const secs = Math.min(away, CLK.ok ? 4 * 3600 * (1 + Math.min(1, .1 * facPow(9))) : 1800); // without server time only 30 min (phone clock can be faked)
    let sum = base * (secs + Math.min(boosted, secs)) * .3;
    { let tot = 0, sl = 0; for (const c of S.board) if (c && c.k === 's') { const v = INC(c.l) * (c.f === 0 ? 1.2 : 1); tot += v; if (c.f === 4) sl += v; } if (tot > 0) sum *= 1 + .5 * sl / tot; }
    offlineAmount += sum;
    { const ce = Math.floor(cryRate() * secs); if (ce > 0) { S.ess += ce; setTimeout(() => toast(`💧 +${ce} 💜`), 1700); } }
    if (forestOpen()) { const fe = Math.floor(S.fboard.reduce((a, c) => a + (c ? FRATE(c.l) : 0), 0) * secs * .5 * starMult()); if (fe > 0) { S.ess += fe; setTimeout(() => toast(`🌲 +${fe} 💜`), 1200); } }
  }
  offPopup(); save();
}
function offPopup() {
  if (offlineAmount < 1) return;
  if (offWait) { $('offAmount').textContent = fmt(offlineAmount); return; } // already on screen or in the queue
  offWait = true;
  queueModal(() => { $('offAmount').textContent = fmt(offlineAmount); showScreen('offline'); });
}
function collectOffline(mult) {
  if (S.modal !== 'offline') return;
  offWait = false;
  S.coins += offlineAmount * mult;
  floatText(W / 2, 120, '+' + fmt(offlineAmount * mult), { size: 24, life: 1.4, any: true });
  offlineAmount = 0;
  sfx.fanfare(); showScreen(null); save();
}

/* ---------- Farm view ---------- */
function refreshWalkers() {
  const ls = S.board.filter(c => c && c.k === 's').map(c => c.l).sort((a, b) => b - a).slice(0, 5);
  S.walkers = ls.map((l, i) => {
    const old = S.walkers[i];
    return old && old.l === l ? old : { l, x: rand(60, 340), y: rand(400, 620), tx: rand(40, 360), ty: rand(380, 630), hop: rand(0, 3), wait: rand(0, 2), dir: 1 };
  });
}
function updateWalkers(dt) {
  for (const w of S.walkers) {
    if (w.wait > 0) { w.wait -= dt; continue; }
    const dx = w.tx - w.x, dy = w.ty - w.y, d = Math.hypot(dx, dy);
    if (d < 4) { w.wait = rand(.5, 2.5); w.tx = rand(40, 360); w.ty = rand(390, 620); continue; }
    w.x += dx / d * 40 * dt; w.y += dy / d * 40 * dt; w.hop += dt * 7; w.dir = dx > 0 ? 1 : -1;
  }
}
function buildAt(x, y) {
  const order = BUILDS.map((b, i) => i).sort((a, b) => BUILDS[b].y - BUILDS[a].y);
  for (const i of order) {
    const b = BUILDS[i];
    if (x > b.x - b.w / 2 && x < b.x + b.w / 2 && y > b.y - b.h && y < b.y + 8) return i;
  }
  return -1;
}
function drawXmasTree(x, y, tm) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = 'rgba(20,60,10,.22)'; ctx.beginPath(); ctx.ellipse(0, 0, 26, 6, 0, 0, TAU); ctx.fill();
  rr(ctx, -5, -14, 10, 14, 2); fillStroke(ctx, '#8a5a2b', 2);
  for (const [w, yy, h] of [[30, -12, 28], [24, -32, 26], [17, -52, 24]]) {
    ctx.beginPath(); ctx.moveTo(-w, yy); ctx.lineTo(0, yy - h - 8); ctx.lineTo(w, yy); ctx.closePath(); fillStroke(ctx, '#2f9a4a', 2.2);
  }
  const cols = ['#ff4a5e', '#ffd23f', '#3fb6ff', '#ff8fd8'];
  [[-14, -20], [10, -24], [-6, -38], [12, -44], [-4, -60], [3, -30]].forEach(([bx, by], k) => {
    ctx.fillStyle = cols[k % 4]; ctx.globalAlpha = (Math.floor(tm * 2 + k) % 2) ? 1 : .55; ctx.beginPath(); ctx.arc(bx, by, 3.4, 0, TAU); ctx.fill();
  });
  ctx.globalAlpha = 1; star(ctx, 0, -84, 9); ctx.fillStyle = '#ffd23f'; ctx.fill(); ctx.strokeStyle = '#b8860b'; ctx.lineWidth = 1.5; ctx.stroke();
  if (adventReady()) {
    const by = -108 + Math.sin(tm * 4) * 4;
    ctx.fillStyle = '#fff8e8'; ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, by, 15, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.font = '17px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; ctx.fillStyle = '#000'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('🎁', 0, by + 1);
    ctx.fillStyle = '#ff3d6e'; ctx.beginPath(); ctx.arc(11, by - 11, 5.5, 0, TAU); ctx.fill(); ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();
}
const SNOW = Array.from({ length: 55 }, () => ({ x: Math.random() * 400, y: Math.random() * 720, r: 1 + Math.random() * 2.6, v: 18 + Math.random() * 30, p: Math.random() * 6 }));
function drawSnow() {
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  for (const f of (S.fxLow ? SNOW.slice(0, 18) : SNOW)) {
    f.y += f.v / 60; if (f.y > H + 5) { f.y = -5; f.x = Math.random() * W; }
    ctx.beginPath(); ctx.arc(f.x + Math.sin(S.time + f.p) * 8, f.y, f.r, 0, TAU); ctx.fill();
  }
}
function drawTree(x, y, s, tm) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = 'rgba(20,60,10,.2)'; ctx.beginPath(); ctx.ellipse(0, 0, 22 * s, 5 * s, 0, 0, TAU); ctx.fill();
  rr(ctx, -5 * s, -26 * s, 10 * s, 26 * s, 3 * s); fillStroke(ctx, '#9a6236', 2);
  ctx.rotate(Math.sin(tm * 1.3 + x) * .02);
  for (const [cx, cy, r, c] of [[0, -50, 22, '#3fae45'], [-14, -36, 16, '#38a03f'], [14, -38, 17, '#46b84c'], [0, -62, 14, '#5cc85a']]) {
    ctx.beginPath(); ctx.arc(cx * s, cy * s, r * s, 0, TAU); fillStroke(ctx, c, 2);
  }
  ctx.fillStyle = '#ff5470'; for (const [ax, ay] of [[-8, -48], [10, -56], [4, -38]]) { ctx.beginPath(); ctx.arc(ax * s, ay * s, 3 * s, 0, TAU); ctx.fill(); }
  ctx.restore();
}
function drawFarm() {
  // ground & paths
  const farmImg = bgOk('farm');
  if (farmImg) ctx.drawImage(BGI.farm, 0, 120, W, 600);
  else {
  ctx.fillStyle = '#7fd36a'; ctx.fillRect(0, 205, W, H - 205);
  const pg = ctx.createLinearGradient(0, 200, 0, 640); pg.addColorStop(0, '#9be07f'); pg.addColorStop(1, '#5fbf4f');
  ctx.fillStyle = pg; ctx.beginPath(); ctx.moveTo(0, 215); ctx.bezierCurveTo(120, 190, 280, 225, 400, 200); ctx.lineTo(400, H); ctx.lineTo(0, H); ctx.fill();
  }
  ctx.strokeStyle = farmImg ? '#e3b672' : '#e8cf98'; ctx.lineWidth = 26; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(192, 300); ctx.bezierCurveTo(190, 380, 210, 420, 196, 470); ctx.bezierCurveTo(186, 520, 200, 560, 200, 640); ctx.stroke();
  ctx.lineWidth = 18; ctx.beginPath(); ctx.moveTo(196, 450); ctx.quadraticCurveTo(260, 430, 318, 400); ctx.moveTo(196, 430); ctx.quadraticCurveTo(140, 400, 90, 360); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.35)';
  if (!farmImg) for (let i = 0; i < 40; i++) { const x = (i * 97) % W, y = 230 + (i * 61) % 400; ctx.beginPath(); ctx.arc(x, y, 1.6, 0, TAU); ctx.fill(); }
  for (const [x, y, c] of [[30, 420, '#ff6fa8'], [370, 330, '#ffd23f'], [150, 620, '#9b7bff'], [360, 615, '#ff6fa8'], [20, 600, '#ffd23f'], [260, 330, '#ffffff']]) {
    ctx.fillStyle = c; for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.arc(x + Math.cos(k * 1.26) * 4, y + Math.sin(k * 1.26) * 4, 3, 0, TAU); ctx.fill(); }
    ctx.fillStyle = '#ffe066'; ctx.beginPath(); ctx.arc(x, y, 2.5, 0, TAU); ctx.fill();
  }
  // items sorted by y
  const items = [];
  for (const o of FOBJ) if (o.on()) items.push({ y: o.y, draw: () => o.draw(o) });
  for (const [x, y, s] of [[385, 470, .7], [270, 236, .6]]) {
    if (EVENT_NY && x === 385) items.push({ y, draw: () => drawXmasTree(x - 8, y + 6, S.time) });
    else items.push({ y, draw: () => drawTree(x, y, s, S.time) });
  }
  BUILDS.forEach((b, i) => items.push({ y: b.y, draw: () => {
    ctx.save(); ctx.translate(b.x, b.y);
    let s = 1;
    if (S.fxBuild === i) { const k = S.fxT; s = k < .45 ? 1 - Math.sin(k / .45 * Math.PI * 6) * .03 : 1 + Math.sin(Math.min(1, (k - .45) / .4) * Math.PI) * .12; }
    ctx.scale(s, s);
    const broken = i >= S.restored || (S.fxBuild === i && S.fxT < .45);
    const sp = sprOf(b.id, broken);
    if (sp) {
      const sw = SPW[b.id], sh = sw * sp.naturalHeight / sp.naturalWidth;
      ctx.drawImage(sp, -sw / 2, -sh + 6, sw, sh);
      if (broken) { ctx.globalAlpha = .9; plank(ctx, -sw * .12, -sh * .45, sw * .42, 7, -.35, '#b98552'); plank(ctx, sw * .15, -sh * .3, sw * .36, 7, .4, '#a8743f'); crack(ctx, -sw * .2, -sh * .7, 1.1); crack(ctx, sw * .22, -sh * .55, .9); ctx.globalAlpha = 1; }
    } else BUILD_DRAW[b.id](ctx, broken, S.time + i);
    ctx.restore();
  } }));
  for (const w of S.walkers) items.push({ y: w.y, draw: () => {
    const hop = Math.abs(Math.sin(w.hop)) * (w.wait > 0 ? 0 : 8);
    ctx.fillStyle = 'rgba(20,60,10,.2)'; ctx.beginPath(); ctx.ellipse(w.x, w.y, 14, 4, 0, 0, TAU); ctx.fill();
    drawSlime(ctx, w.x, w.y - 15 - hop, 15, w.l, { lx: w.dir * .7, ly: .2, time: S.time, squash: w.wait > 0 ? Math.sin(S.time * 3) * .03 : -Math.cos(w.hop * 2) * .06 });
  } });
  items.sort((a, b) => a.y - b.y).forEach(it => it.draw());
  TAGQ.splice(0).forEach(f => f());
  // feature bubbles over restored buildings
  const FE = { well: '🪣', barn: '🛒', windmill: '🎮', house: '⚗️', greenhouse: '🌱', pond: '🎣', fountain: '🎁' };
  for (let i = 0; i < S.restored; i++) {
    const b = BUILDS[i], e = FE[b.id]; if (!e) continue;
    const ready = featureReady(i); if (ready) sparkle(b.x + (b.id === 'windmill' ? -30 : 0), Math.max(150, b.y - b.h + (b.id === 'windmill' ? 40 : 0)) + 10, i);
  }
  ctx.textBaseline = 'alphabetic';
  // next building marker
  if (S.restored < BUILDS.length) {
    const b = BUILDS[S.restored], gated = S.maxLvl < GATES[S.restored], can = !gated && S.coins >= BCOST(S.restored);
    if (can) for (let k = 0; k < 3; k++) sparkle(b.x - 30 + k * 30, b.y - b.h * .6 - (k % 2) * 18, k * 2);
  }
}

/* ================= v20: panorama farm map — Winter valley (left), Farm, Desert and Candy land (right, coming soon) ================= */
const L3 = (ru, en, es) => lang === 'ru' ? ru : lang === 'es' ? es : en;
const CAM = { x: 0, tx: 0, pan: null };
const REG_MIN = -1, REG_MAX = 2;
const camReg = () => clamp(Math.round(CAM.tx / W), REG_MIN, REG_MAX);
const winterOpen = () => S.restored >= 2; // fence, then the well
const nyYear = () => { const d = new Date(NOW()); return d.getFullYear() - (d.getMonth() < 6 ? 1 : 0); };
function WT() { // yearly progress of the New Year tasks; "hi" (Mila's greeting) is kept
  const y = nyYear();
  if (!S.wint || S.wint.y !== y) S.wint = { y, flakes: 0, ice: 0, m0: S.stats.merge, got: {}, hi: S.wint && S.wint.hi ? 1 : 0 };
  return S.wint;
}
const NYQ = [
  { id: 'ice', n: 3, v: () => WT().ice, ico: '❄️', txt: () => L3('Поймай ледяных слаймов на замёрзшем пруду', 'Catch ice slimes on the frozen pond', 'Atrapa slimes de hielo en el estanque helado') },
  { id: 'flake', n: 10, v: () => WT().flakes, ico: '✨', txt: () => L3('Собери снежинки в Зимней долине', 'Collect snowflakes in the Winter valley', 'Recoge copos de nieve en el Valle invernal') },
  { id: 'merge', n: 40, v: () => Math.max(0, S.stats.merge - WT().m0), ico: '🫧', txt: () => L3('Соедини слаймов', 'Merge slimes', 'Fusiona slimes') },
  { id: 'adv', n: 3, v: () => Object.keys(advGot()).filter(k => k !== 'y').length, ico: '🎄', txt: () => L3('Открой окошки новогоднего календаря (ёлка на ферме)', 'Open advent calendar windows (the tree on the farm)', 'Abre ventanitas del calendario (el árbol de la granja)') },
];
function nyReward(id) {
  const inc = baseIncome();
  if (id === 'ice') { addEss(30); return '+30 💜'; }
  if (id === 'flake') { const g = Math.max(2000, inc * 900); S.coins += g; return `🪙 +${fmt(g)}`; }
  if (id === 'merge') { S.boostT = Math.min(1800, S.boostT + 900); return '⚡ x2 · 15:00'; }
  addCaught(8); addCaught(8); return '❄️ ×2 ' + facName(8);
}
const nyClaimable = () => EVENT_NY && winterOpen() && (NYQ.some(q => !(WT().got || {})[q.id] && q.v() >= q.n) || (NYQ.every(q => (WT().got || {})[q.id]) && !WT().fin));
function openNY(msg) {
  const w = WT(); w.got = w.got || {};
  const rows = NYQ.map(q => {
    const v = Math.min(q.n, q.v()), got = w.got[q.id], can = !got && v >= q.n;
    return `<div class="nyRow${got ? ' got' : ''}"><span class="nyIco">${q.ico}</span><div class="nyMid"><div class="nyTxt">${q.txt()}</div><div class="nyBar"><i style="width:${v / q.n * 100}%"></i><b>${v} / ${q.n}</b></div></div>${got ? '<span class="nyOk">✓</span>' : `<button class="btn small nyGet" data-q="${q.id}" ${can ? '' : 'disabled'}>${L3('Забрать', 'Claim', 'Recoger')}</button>`}</div>`;
  }).join('');
  const all = NYQ.every(q => w.got[q.id]);
  const fin = all ? (w.fin ? `<div class="incLine">🎉 ${L3('Все задания выполнены! С праздником!', 'All tasks are done! Happy holidays!', '¡Todas las tareas listas! ¡Felices fiestas!')}</div>` : `<button class="btn nyFin" id="nyFin">🎁 ${L3('Главный подарок', 'Grand gift', 'Gran regalo')}</button>`)
    : `<p class="small">${L3('Выполни все задания — получишь выросшего ледяного слайма и 50 💜', 'Finish all tasks to get a grown ice slime and 50 💜', 'Completa todas las tareas: un slime de hielo crecido y 50 💜')}</p>`;
  featScreen(L3('Новогодние задания', 'New Year tasks', 'Tareas de Año Nuevo'), `${msg ? `<div class="pull" style="font-size:1.5em">${msg}</div>` : '<div class="bigIco">☃️</div>'}
    <p class="story">${L3('Помоги подготовить Зимнюю долину к празднику! Задания действуют до 10 января.', 'Help get the Winter valley ready for the holiday! Tasks last until January 10.', '¡Ayuda a preparar el Valle invernal para la fiesta! Las tareas duran hasta el 10 de enero.')}</p>
    <div class="nyList">${rows}</div>${fin}`);
  document.querySelectorAll('.nyGet').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation(); const q = NYQ.find(x => x.id === b.dataset.q); if (!q || w.got[q.id] || q.v() < q.n) return;
    w.got[q.id] = 1; const r = nyReward(q.id); sfx.fanfare(); save(); uiCache = {}; openNY(r);
  }));
  const fb = $('nyFin'); if (fb) fb.addEventListener('click', e => {
    e.stopPropagation(); if (w.fin) return; w.fin = 1; addEss(50);
    const l = G[clamp(TIER(Math.max(0, S.maxLvl)), 1, 3)], fr = freeCells(l), tr = TIER(l);
    if (fr.length) { const i = fr[0]; S.board[i] = mk('s', l, 8); S.board[i].pop = 1; } else { S.jars.push([l, 8]); toast(fxt('caughtJar')); }
    seeSlime(l, 8); sfx.fanfare(); S.flash = .4; save(); uiCache = {}; openNY(`🎁 ${tierName(8, tr)} + 50 💜`);
  });
}
// --- ice slimes glide over the frozen pond; snowflakes sparkle in the snow ---
const POND = { x: 108, y: 616, rx: 96, ry: 58 };
const WIN = { ice: null, flakes: [], flakeT: 6, sign: { x: 292, y: 430 } };
function winterTick(dt) {
  if (S.view !== 'farm' || S.mg || S.modal || dlg.on || dlg.q.length || !winterOpen() || Math.abs(CAM.x + W) > 4) return;
  if (WIN.hold > 0) { WIN.hold -= dt; return; } // let Mila finish her greeting first
  const now = NOW();
  if (!WIN.ice && now >= (S.cd.ice || 0) && (S.fseen[8] < 0 || Math.random() < dt / 20)) {
    WIN.ice = { x: POND.x, y: POND.y, dir: 1, t: 0, l: 0, a: 0, p: Math.random() * TAU };
    S.cd.ice = now + rand(3, 6) * 60000; save();
    toast(L3('Смотри, по льду катится ледяной слайм! Лови! ❄️', 'Look, an ice slime is sliding on the ice! Catch it! ❄️', '¡Mira, un slime de hielo se desliza! ¡Atrápalo! ❄️')); facSfx(8, 0, .8);
  }
  if (WIN.ice) {
    const s = WIN.ice; s.t += dt; const q = s.p + s.t * 1.1, nx = POND.x + Math.cos(q) * 62;
    s.dir = nx >= s.x ? 1 : -1; s.x = nx; s.y = POND.y + Math.sin(q * 1.7) * 14; s.a = clamp(Math.min(s.t * 2, (14 - s.t) * 2), 0, 1);
    if (s.t > 14) { WIN.ice = null; toast(L3('Укатился… Загляни попозже!', 'It slid away… Come back later!', 'Se fue… ¡Vuelve más tarde!')); }
  }
  WIN.flakeT -= dt;
  if (WIN.flakeT <= 0 && WIN.flakes.length < 3) {
    WIN.flakeT = rand(14, 28);
    let x, y, k = 0; do { x = rand(30, 370); y = rand(280, 590); k++; } while (k < 10 && (Math.hypot((x - POND.x) / POND.rx, (y - POND.y) / POND.ry) < 1.2 || Math.hypot(x - WIN.sign.x, y - WIN.sign.y) < 80 || Math.hypot(x - 340, y - 540) < 60));
    WIN.flakes.push({ x, y, t: 0 });
  }
  for (const f of WIN.flakes) f.t += dt;
  WIN.flakes = WIN.flakes.filter(f => f.t < 40);
}
function winterTap(x, y) {
  if (!winterOpen()) { sfx.deny(); toast(L3('Зимняя долина откроется, когда восстановишь колодец 🪣', 'The Winter valley opens once you restore the well 🪣', 'El Valle invernal se abre al restaurar el pozo 🪣')); return; }
  const s = WIN.ice;
  if (s && Math.hypot(x - s.x, y - (s.y - 14)) < 36) {
    WIN.ice = null; WT().ice++; $('toast').classList.remove('show');
    addCaught(8);
    burst(x, y, 2, 14, ['#ffffff', '#bfe9ff', '#7cc8f0']); floatText(x, y - 40, `❄️ ${L3('Ледяной слайм!', 'Ice slime!', '¡Slime de hielo!')}`, { coin: false, c: '#2a86c8', size: 17, life: 1.6 });
    facSfx(8, s.l, 1); haptic('medium'); uiCache = {}; return;
  }
  const fi = WIN.flakes.findIndex(f => Math.hypot(x - f.x, y - f.y) < 30);
  if (fi >= 0) {
    const f = WIN.flakes.splice(fi, 1)[0]; WT().flakes++;
    const g = Math.max(20, Math.round(baseIncome() * 8)); S.coins += g; stat('earned', g);
    burst(f.x, f.y, 1, 8, ['#ffffff', '#d9f3ff']); floatText(f.x, f.y - 20, `+${fmt(g)}`, { coin: true }); sfx.click(); save(); return;
  }
  if (EVENT_NY && Math.abs(x - WIN.sign.x) < 34 && y > WIN.sign.y - 70 && y < WIN.sign.y + 10) { sfx.click(); openNY(); return; }
  if (Math.abs(x - 340) < 30 && y > 450 && y < 570) { sfx.tap(3, .5); floatText(340, 440, '☃️', { coin: false, size: 22, life: 1 }); return; }
}
// biome art has its own sky: the strip under the top HUD continues its colour
function drawBiome(k, top, low) {
  const g = ctx.createLinearGradient(0, 0, 0, 260); g.addColorStop(0, top); g.addColorStop(1, low);
  ctx.fillStyle = bgOk(k) ? top : g; ctx.fillRect(0, 0, W, H);
  if (bgOk(k)) ctx.drawImage(BGI[k], 0, 120, W, 600);
}
function drawWinter() {
  drawBiome('winter', '#b1d0ef', '#eef7ff');
  const items = [];
  items.push({ y: 565, d: () => drawSnowman(340, 565) });
  if (EVENT_NY) items.push({ y: WIN.sign.y, d: () => drawNYSign(WIN.sign.x, WIN.sign.y) });
  if (WIN.ice) { const s = WIN.ice; items.push({ y: s.y, d: () => {
    ctx.save(); ctx.globalAlpha = s.a; ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ctx.ellipse(s.x - s.dir * 18, s.y + 1, 18, 3, 0, 0, TAU); ctx.fill();
    ctx.restore(); drawSlime(ctx, s.x, s.y - 14, 22, s.l, { f: 8, alpha: s.a, lx: s.dir * .7, ly: .2, time: S.time, squash: Math.sin(s.t * 5) * .04 });
    sparkle(s.x + 24, s.y - 40, 3);
  } }); }
  items.sort((a, b) => a.y - b.y).forEach(it => it.d());
  for (const f of WIN.flakes) {
    const a = S.time * 2 + f.x, s = 9 + Math.sin(a * 1.6) * 1.5;
    ctx.save(); ctx.translate(f.x, f.y + Math.sin(a) * 3); ctx.rotate(S.time * .6);
    ctx.globalAlpha = .5; ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, s * 1.5, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
    ctx.strokeStyle = '#5fb4ea'; ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    for (let k = 0; k < 6; k++) { ctx.rotate(TAU / 6); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -s); ctx.moveTo(0, -s * .55); ctx.lineTo(s * .28, -s * .78); ctx.moveTo(0, -s * .55); ctx.lineTo(-s * .28, -s * .78); ctx.stroke(); }
    ctx.restore();
  }
  if (!EVENT_NY) drawSnowIn(); // in the holidays it already snows everywhere
  if (!winterOpen()) {
    ctx.fillStyle = 'rgba(235,246,255,.45)'; ctx.fillRect(0, 120, W, H - 120);
    lockCard(L3('Зимняя долина', 'Winter valley', 'Valle invernal'), L3('Откроется, когда восстановишь колодец 🪣', 'Opens once you restore the well 🪣', 'Se abre al restaurar el pozo 🪣'), '❄️');
  }
}
function drawSnowman(x, y) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = 'rgba(80,130,170,.2)'; ctx.beginPath(); ctx.ellipse(0, 2, 26, 6, 0, 0, TAU); ctx.fill();
  for (const [cy, r] of [[-18, 22], [-50, 16], [-75, 12]]) { ctx.beginPath(); ctx.arc(0, cy, r, 0, TAU); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.strokeStyle = '#8fb0d4'; ctx.lineWidth = 2; ctx.stroke(); }
  ctx.fillStyle = '#3a2a3a'; for (const ex of [-4, 4]) { ctx.beginPath(); ctx.arc(ex, -78, 1.8, 0, TAU); ctx.fill(); }
  ctx.fillStyle = '#ff8a2a'; ctx.beginPath(); ctx.moveTo(0, -74); ctx.lineTo(10, -72); ctx.lineTo(0, -70); ctx.fill();
  ctx.fillStyle = '#e84a5f'; rr(ctx, -14, -64, 28, 6, 3); ctx.fill(); rr(ctx, 6, -62, 6, 14, 3); ctx.fill();
  ctx.fillStyle = '#3a6fd8'; rr(ctx, -11, -98, 22, 12, 3); ctx.fill(); ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, -100, 4, 0, TAU); ctx.fill();
  ctx.restore();
}
function drawNYSign(x, y) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = 'rgba(80,130,170,.2)'; ctx.beginPath(); ctx.ellipse(0, 2, 16, 4, 0, 0, TAU); ctx.fill();
  rr(ctx, -3, -40, 6, 42, 2); fillStroke(ctx, '#9a6236', 2);
  rr(ctx, -30, -66, 60, 30, 6); fillStroke(ctx, '#c98a4a', 2.2);
  ctx.fillStyle = '#ffffff'; rr(ctx, -30, -68, 60, 7, 4); ctx.fill();
  ctx.font = '18px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000';
  ctx.fillText('📜', -10, -50); ctx.fillText('🎁', 12, -50); ctx.textBaseline = 'alphabetic';
  ctx.restore();
  if (nyClaimable()) sparkle(x + 26, y - 76, 5);
}
const SNOW2 = Array.from({ length: 40 }, () => ({ x: Math.random() * 400, y: Math.random() * 720, r: 1 + Math.random() * 2.4, v: 16 + Math.random() * 26, p: Math.random() * 6 }));
function drawSnowIn() {
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  for (const f of (S.fxLow ? SNOW2.slice(0, 14) : SNOW2)) {
    f.y += f.v / 60; if (f.y > H + 5) { f.y = -5; f.x = Math.random() * W; }
    ctx.beginPath(); ctx.arc(f.x + Math.sin(S.time + f.p) * 8, f.y, f.r, 0, TAU); ctx.fill();
  }
}
function lockCard(title, sub, ico) {
  ctx.save(); const x = W / 2, y = 400;
  rr(ctx, x - 150, y - 70, 300, 140, 18); ctx.fillStyle = '#fff8e8'; ctx.fill(); ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 3; ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '34px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; ctx.fillStyle = '#000'; ctx.fillText(ico, x, y - 34);
  ctx.font = '900 20px Nunito,"DejaVu Sans",sans-serif'; ctx.fillStyle = '#6b3d14'; ctx.fillText(title, x, y + 6);
  ctx.font = '700 13px Nunito,"DejaVu Sans",sans-serif'; ctx.fillStyle = '#8a5a2b'; ctx.fillText(sub, x, y + 36);
  ctx.restore(); ctx.textBaseline = 'alphabetic';
}
/* --- Desert (slimes pop out of the sand) and Candy land (slimes float down on a candy parachute) --- */
const LANDS = {
  1: { k: 'desert', f: 9, need: 4, cd: 'sand', gem: '💎', name: () => L3('Пустыня', 'Desert', 'Desierto'), lock: () => L3('Откроется, когда восстановишь мельницу', 'Opens once you restore the windmill', 'Se abre al restaurar el molino'),
    come: () => L3('Песок шевелится! Кто-то выглядывает — лови! 🌵', 'The sand is moving! Someone peeks out — catch it! 🌵', '¡La arena se mueve! Alguien asoma: ¡atrápalo! 🌵'), run: () => L3('Зарылся в песок… Загляни попозже!', 'It dug itself in… Come back later!', 'Se enterró… ¡Vuelve más tarde!'), got: () => L3('Песчаный слайм!', 'Sand slime!', '¡Slime de arena!'),
    hi: () => L3('Как тут тепло! Песчаные слаймы прячутся в песке и выглядывают то тут, то там. Успей поймать! А ещё собирай самоцветы. 💎', 'It is so warm here! Sand slimes hide in the sand and peek out here and there. Be quick to catch them! And collect the gems. 💎', '¡Qué calorcito! Los slimes de arena se esconden y asoman aquí y allá. ¡Atrápalos rápido! Y recoge las gemas. 💎') },
  2: { k: 'candy', f: 10, need: 6, cd: 'candy', gem: '🍬', name: () => L3('Конфетный край', 'Candy land', 'País de dulces'), lock: () => L3('Откроется, когда восстановишь теплицу', 'Opens once you restore the greenhouse', 'Se abre al restaurar el invernadero'),
    come: () => L3('Смотри вверх! Сладкий слайм спускается на парашюте! 🍭', 'Look up! A candy slime is floating down on a parachute! 🍭', '¡Mira arriba! ¡Un slime dulce baja en paracaídas! 🍭'), run: () => L3('Ускакал в леденцы… Загляни попозже!', 'It hopped away into the lollipops… Come back later!', 'Se fue entre las piruletas… ¡Vuelve más tarde!'), got: () => L3('Сладкий слайм!', 'Candy slime!', '¡Slime dulce!'),
    hi: () => L3('Ням, всё из сладостей! Сладкие слаймы спускаются сюда на парашютах — лови их прямо в воздухе. И не забудь про конфеты! 🍬', 'Yum, everything is made of sweets! Candy slimes float down here on parachutes — catch them in the air. And do not forget the candies! 🍬', '¡Ñam, todo es de dulce! Los slimes dulces bajan en paracaídas: atrápalos en el aire. ¡Y no olvides los caramelos! 🍬') },
};
const LST = { 1: { sl: null, items: [], itT: 4, hold: 0 }, 2: { sl: null, items: [], itT: 4, hold: 0 } };
const landOpen = r => r === 0 || (r === -1 ? winterOpen() : S.restored >= LANDS[r].need);
const HOLES = [[95, 330], [205, 290], [305, 345], [130, 440], [265, 450], [200, 540], [320, 545]];
const DIG_T = 2.1; // one peek: rises, looks around, hides
function landTick(dt) {
  const r = camReg(), L = LANDS[r]; if (!L || S.mg || S.modal || dlg.on || dlg.q.length || !landOpen(r) || Math.abs(CAM.x - CAM.tx) > 4) return;
  const st = LST[r], now = NOW();
  if (st.hold > 0) { st.hold -= dt; return; }
  if (!st.sl && now >= (S.cd[L.cd] || 0) && (S.fseen[L.f] < 0 || Math.random() < dt / 20)) {
    st.sl = r === 1 ? { t: 0, n: 5, h: Math.floor(Math.random() * HOLES.length) } : { t: 0, x0: rand(120, 280), x: 200, y: 282 };
    S.cd[L.cd] = now + rand(3, 6) * 60000; save(); toast(L.come()); facSfx(L.f, 0, .8);
  }
  const s = st.sl;
  if (s) {
    s.t += dt;
    if (r === 1 && s.t > DIG_T) { s.t = 0; const h = s.h; while (s.h === h) s.h = Math.floor(Math.random() * HOLES.length); if (--s.n <= 0) { st.sl = null; toast(L.run()); } }
    if (r === 2) { s.y = 282 + s.t * 30; s.x = s.x0 + Math.sin(s.t * 1.3) * 60; if (s.y > 560) { st.sl = null; toast(L.run()); } }
  }
  st.itT -= dt;
  if (st.itT <= 0 && st.items.length < 3) { st.itT = rand(14, 28); st.items.push({ x: rand(60, 340), y: rand(290, 545), t: 0 }); }
  for (const f of st.items) f.t += dt;
  st.items = st.items.filter(f => f.t < 40);
}
const digUp = s => clamp(Math.min(s.t / .35, (DIG_T - s.t) / .35), 0, 1);
function landTap(r, x, y) {
  const L = LANDS[r], st = LST[r];
  if (!landOpen(r)) { sfx.deny(); toast(L.lock() + ' 🔒'); return; }
  const s = st.sl;
  if (s) {
    const [sx, sy] = r === 1 ? [HOLES[s.h][0], HOLES[s.h][1] - 14] : [s.x, s.y];
    if ((r === 2 || digUp(s) > .3) && Math.hypot(x - sx, y - sy) < (r === 2 ? 42 : 38)) {
      st.sl = null; $('toast').classList.remove('show'); addCaught(L.f);
      burst(sx, sy, 2, 14, ['#ffffff', FCOL[L.f], '#fff3a0']); floatText(sx, sy - 40, `${REG_ICO[r]} ${L.got()}`, { coin: false, c: '#fff3a0', size: 17, life: 1.6 });
      facSfx(L.f, 0, 1); haptic('medium'); uiCache = {}; return;
    }
  }
  const i = st.items.findIndex(f => Math.hypot(x - f.x, y - f.y) < 30);
  if (i >= 0) {
    const f = st.items.splice(i, 1)[0], g = Math.max(20, Math.round(baseIncome() * 8)); S.coins += g; stat('earned', g);
    burst(f.x, f.y, 1, 8, ['#ffffff', FCOL[L.f]]); floatText(f.x, f.y - 20, `+${fmt(g)}`, { coin: true }); sfx.click(); save();
  }
}
function drawLand(r) {
  const L = LANDS[r], st = LST[r], d = r === 1, s = st.sl;
  drawBiome(L.k, d ? '#a6d3dc' : '#d0a5d9', d ? '#f0c56e' : '#ffd3e6');
  if (!landOpen(r)) { ctx.fillStyle = 'rgba(255,250,240,.35)'; ctx.fillRect(0, 120, W, H - 120); lockCard(L.name(), L.lock(), REG_ICO[r]); return; }
  for (const f of st.items) {
    const a = S.time * 2 + f.x; ctx.save(); ctx.translate(f.x, f.y + Math.sin(a) * 3); ctx.globalAlpha = .55; ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, 15 + Math.sin(a * 1.6), 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
    ctx.font = '19px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000'; ctx.fillText(L.gem, 0, 1); ctx.restore();
  }
  if (!s) return;
  if (d) {
    const [x, y] = HOLES[s.h], u = digUp(s);
    ctx.fillStyle = 'rgba(150,95,30,.45)'; ctx.beginPath(); ctx.ellipse(x, y, 32, 9, 0, 0, TAU); ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.rect(x - 60, y - 90, 120, 92); ctx.clip();
    drawSlime(ctx, x, y - 16 + (1 - u) * 48, 23, 0, { f: 9, time: S.time, shadow: false, squash: Math.sin(s.t * 9) * .04 }); ctx.restore();
    ctx.fillStyle = '#e7b766'; for (const [ox, rx] of [[-22, 14], [0, 18], [22, 14]]) { ctx.beginPath(); ctx.ellipse(x + ox, y + 4 + Math.abs(Math.sin(s.t * 12 + ox)) * -1.5, rx, 6, 0, 0, TAU); ctx.fill(); }
  } else {
    ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(Math.cos(s.t * 1.3) * .14);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2; for (const q of [-34, -12, 12, 34]) { ctx.beginPath(); ctx.moveTo(q, -52); ctx.lineTo(q * .35, -14); ctx.stroke(); }
    for (let k = 0; k < 6; k++) { ctx.fillStyle = k % 2 ? '#ffffff' : '#ff7ab5'; ctx.beginPath(); ctx.moveTo(0, -52); ctx.arc(0, -52, 37, Math.PI + k * Math.PI / 6, Math.PI + (k + 1) * Math.PI / 6); ctx.closePath(); ctx.fill(); }
    ctx.strokeStyle = '#d9488c'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, -52, 37, Math.PI, TAU); ctx.closePath(); ctx.stroke();
    drawSlime(ctx, 0, 0, 23, 0, { f: 10, time: S.time, shadow: false }); ctx.restore();
  }
}
// arrows at the map edges
const REG_ICO = { '-1': '❄️', 0: '🏡', 1: '🌵', 2: '🍭' };
const ARW = { y: 580, r: 21 };
function arrowInfo() {
  const r = camReg(), out = [];
  if (r > REG_MIN) out.push({ side: -1, x: 26, ico: REG_ICO[r - 1] });
  if (r < REG_MAX) out.push({ side: 1, x: W - 26, ico: REG_ICO[r + 1] });
  return out;
}
function drawArrows() {
  if (CAM.pan && CAM.pan.moved) return;
  for (const a of arrowInfo()) {
    const bob = Math.sin(S.time * 3) * 3 * a.side, x = a.x + bob, y = ARW.y;
    ctx.save(); ctx.globalAlpha = .95;
    ctx.beginPath(); ctx.arc(x, y, ARW.r, 0, TAU); ctx.fillStyle = '#fff8e8'; ctx.fill(); ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 3; ctx.stroke();
    ctx.font = '17px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000'; ctx.fillText(a.ico, x - a.side * 4, y + 1);
    ctx.fillStyle = '#8a5a2b'; ctx.beginPath(); const tx = x + a.side * 13; ctx.moveTo(tx + a.side * 6, y); ctx.lineTo(tx - a.side * 2, y - 7); ctx.lineTo(tx - a.side * 2, y + 7); ctx.closePath(); ctx.fill();
    ctx.restore();
    if (a.side === -1 && camReg() === 0 && EVENT_NY && nyClaimable()) sparkle(x + 14, y - 22, 9);
  }
  ctx.textBaseline = 'alphabetic';
}
function drawFarmMap() {
  for (let r = REG_MIN; r <= REG_MAX; r++) {
    const ox = r * W - CAM.x; if (ox <= -W || ox >= W) continue;
    ctx.save(); ctx.translate(ox, 0); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    if (r === 0) drawFarm(); else if (r === -1) drawWinter(); else drawLand(r);
    ctx.restore();
    if (ox > 0) { // soft mist on the border between two lands
      const g = ctx.createLinearGradient(ox - 34, 0, ox + 34, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.5, 'rgba(255,255,255,.95)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(ox - 34, 0, 68, H);
    }
  }
  drawArrows();
}
function camTick(dt) {
  if (S.view !== 'farm') return;
  if (!CAM.pan || !CAM.pan.moved) CAM.x += (CAM.tx - CAM.x) * Math.min(1, dt * 9);
  if (Math.abs(CAM.tx - CAM.x) < .5 && !CAM.pan) CAM.x = CAM.tx;
  winterTick(dt); landTick(dt);
}
function winterNews() { // Mila tells about lands that have just opened (all new ones at once)
  if (!S.intro || S.view !== 'board' || S.modal || S.mg || dlg.on || dlg.q.length || modalQ.length || S.stats.merge < 5) return;
  const lines = [];
  if (winterOpen() && !S.flags.wnews) { S.flags.wnews = 1; lines.push(['surprised', L3('Ой, на ферму пришла зима! Открой ферму и пролистай карту влево — там Зимняя долина. ❄️', 'Oh, winter has come! Open the farm and swipe the map to the left — the Winter valley is there. ❄️', '¡Oh, llegó el invierno! Abre la granja y desliza el mapa a la izquierda: allí está el Valle invernal. ❄️')]); }
  const nw = [1, 2].filter(r => landOpen(r) && !S.flags['news' + r]);
  if (nw.length) { nw.forEach(r => { S.flags['news' + r] = 1; }); const n = nw.map(r => `${LANDS[r].name()} ${REG_ICO[r]}`).join(', '); lines.push(['happy', L3(`А справа от фермы открылось новое место: ${n}! Загляни, там живут новые слаймы.`, `And a new place has opened to the right of the farm: ${n}! Take a look, new slimes live there.`, `¡Y a la derecha de la granja se abrió un lugar nuevo: ${n}! Échale un vistazo, allí viven slimes nuevos.`)]); }
  if (lines.length) { save(); say(lines); }
}
function goReg(r) {
  r = clamp(r, REG_MIN, REG_MAX); if (r !== camReg()) sfx.click(); CAM.tx = r * W; if (r === -1) WIN.hold = 1; else if (r > 0) { LST[r].hold = 1; const f = 'hi' + LANDS[r].k; if (landOpen(r) && !S.flags[f]) { S.flags[f] = 1; save(); setTimeout(() => say([['happy', LANDS[r].hi()]]), 700); } }
  if (r === -1 && winterOpen() && !WT().hi) { WT().hi = 1; save(); setTimeout(() => say([['happy', L3('Ух ты, Зимняя долина! Тут на льду катаются ледяные слаймы, а в снегу блестят снежинки. Лови и собирай! ❄️', 'Wow, the Winter valley! Ice slimes slide on the ice here and snowflakes sparkle in the snow. Catch and collect them! ❄️', '¡Guau, el Valle invernal! Aquí los slimes de hielo se deslizan y brillan copos en la nieve. ¡Atrápalos y recógelos! ❄️')]]), 700); }
}
function farmPanDown(e, x, y) {
  CAM.pan = { id: e.pointerId, sx: x, sy: y, cx: CAM.x, moved: false, t: performance.now() };
  try { canvas.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
}
function farmPanMove(e, x, y) {
  const p = CAM.pan; if (!p || p.id !== e.pointerId) return false;
  const dx = x - p.sx, dy = y - p.sy;
  if (!p.moved && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) p.moved = true;
  if (p.moved) { let nx = p.cx - dx; const lo = REG_MIN * W, hi = REG_MAX * W; if (nx < lo) nx = lo - (lo - nx) * .3; if (nx > hi) nx = hi + (nx - hi) * .3; CAM.x = nx; }
  return true;
}
function farmPanUp(e, x, y) {
  const p = CAM.pan; if (!p || p.id !== e.pointerId) return false;
  CAM.pan = null;
  if (p.moved) {
    const dx = x - p.sx, fast = Math.abs(dx) > 50 && performance.now() - p.t < 350;
    const cur = Math.round(p.cx / W); let r = Math.round(CAM.x / W);
    if (r === cur && fast) r = cur - Math.sign(dx);
    if (r === cur && Math.abs(dx) > W * .28) r = cur - Math.sign(dx);
    goReg(r); return true;
  }
  farmTap(x, y); return true;
}
function farmTap(x, y) {
  for (const a of arrowInfo()) if (Math.hypot(x - a.x, y - ARW.y) < ARW.r + 6) { goReg(camReg() + a.side); return; }
  const r = camReg(), lx = x + CAM.x - r * W;
  if (r === -1) { winterTap(lx, y); return; }
  if (r > 0) { landTap(r, lx, y); return; }
  farmTapCenter(lx, y);
}
function farmTapCenter(x, y) {
  const o = FOBJ.find(o => o.on() && Math.abs(x - o.x) < o.hw && y > o.y - o.hh && y < o.y + 22); if (o) { sfx.click(); o.tap(); return; }
  if (EVENT_NY && Math.hypot(x - 377, y - 430) < 45) { openAdvent(); return; }
  const b = buildAt(x, y); if (b >= 0) { if (b < S.restored) openFeature(b); else { sfx.click(); openBuild(b); } }
}

/* ================= v11: farm field objects (forest path, expedition post, workshop) ================= */
const TAGQ = [];
// v16: clean farm — no labels/bubbles; a small golden sparkle marks where something is ready
function sparkle(x, y, i) {
  const a = S.time * 3 + i; ctx.save(); ctx.translate(x, y + Math.sin(a) * 3); ctx.rotate(S.time * .8 + i); const s = 7 + Math.sin(a * 1.7) * 1.5;
  ctx.globalAlpha = .55; ctx.fillStyle = '#fff6b0'; ctx.beginPath(); ctx.arc(0, 0, s * 1.5, 0, TAU); ctx.fill(); ctx.globalAlpha = 1;
  ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath();
  for (let k = 0; k < 8; k++) { const r = k % 2 ? s * .38 : s; ctx.lineTo(Math.cos(k * Math.PI / 4) * r, Math.sin(k * Math.PI / 4) * r); }
  ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
}
function objTag(x, y, txt, dot, lock) { if (dot) TAGQ.push(() => sparkle(x, y - 30, x)); }
function objTag2(x, y, txt, dot, lock) {
  ctx.save();
  ctx.font = '900 11px Nunito,"DejaVu Sans",sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const tw = ctx.measureText(txt).width + (lock ? 16 : 0) + 14;
  x = clamp(x, tw / 2 + 4, W - tw / 2 - 4);
  rr(ctx, x - tw / 2, y - 9, tw, 18, 9); ctx.fillStyle = '#fff8e8'; ctx.fill(); ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#6b3d14'; ctx.fillText((lock ? '🔒 ' : '') + txt, x, y + 1);
  if (dot) { const bx = x + tw / 2 - 2, by = y - 8 + Math.sin(S.time * 5) * 1.5; ctx.fillStyle = '#ff3d6e'; ctx.beginPath(); ctx.arc(bx, by, 5.5, 0, TAU); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); }
  ctx.restore(); ctx.textBaseline = 'alphabetic';
}
function drawPine(x, y, s, c1, c2) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = 'rgba(20,60,10,.22)'; ctx.beginPath(); ctx.ellipse(0, 0, 18 * s, 4.5 * s, 0, 0, TAU); ctx.fill();
  rr(ctx, -4 * s, -16 * s, 8 * s, 16 * s, 2 * s); fillStroke(ctx, '#8a5530', 2);
  ctx.rotate(Math.sin(S.time * 1.1 + x) * .015);
  for (let k = 0; k < 3; k++) {
    const by = -12 * s - k * 17 * s, w = (24 - k * 5) * s, h = 26 * s;
    ctx.beginPath(); ctx.moveTo(-w, by); ctx.quadraticCurveTo(0, by + 5 * s, w, by); ctx.lineTo(0, by - h); ctx.closePath(); fillStroke(ctx, k % 2 ? c2 : c1, 2);
  }
  ctx.restore();
}
function drawForestPath(o) {
  const open = forestOpen(), x = o.x, y = o.y;
  // path disappearing into the woods
  ctx.save(); ctx.strokeStyle = '#e8cf98'; ctx.lineWidth = 14; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x + 55, y + 6); ctx.quadraticCurveTo(x + 20, y + 2, x - 30, y - 18); ctx.stroke(); ctx.restore();
  drawPine(x - 18, y - 22, .95, open ? '#2f8f4e' : '#5f8a66', open ? '#287c43' : '#557a5b');
  drawPine(x + 6, y - 8, .75, open ? '#38a25a' : '#6a9670', open ? '#2f8f4e' : '#5f8a66');
  // signpost
  ctx.save(); ctx.translate(x + 30, y + 4);
  rr(ctx, -2.5, -34, 5, 34, 2); fillStroke(ctx, '#9a6236', 1.8);
  ctx.beginPath(); ctx.moveTo(-20, -32); ctx.lineTo(12, -32); ctx.lineTo(12, -20); ctx.lineTo(-20, -20); ctx.lineTo(-27, -26); ctx.closePath(); fillStroke(ctx, '#e0b07a', 1.8);
  ctx.font = '900 8px Nunito,"DejaVu Sans",sans-serif'; ctx.fillStyle = '#6b3d14'; ctx.textAlign = 'center'; ctx.fillText('🌲', -7, -23);
  ctx.restore();
  if (open) for (let k = 0; k < 3; k++) { const a = S.time * 1.4 + k * 2.1; ctx.fillStyle = `rgba(255,250,170,${.5 + Math.sin(a * 3) * .4})`; ctx.beginPath(); ctx.arc(x - 20 + Math.cos(a) * 18, y - 40 + Math.sin(a * 1.3) * 12, 2, 0, TAU); ctx.fill(); }
  objTag(x + 6, y - 24, ftx('forest'), false, !open);
}
function drawExpPost(o) {
  const x = o.x, y = o.y;
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = 'rgba(20,60,10,.2)'; ctx.beginPath(); ctx.ellipse(0, 0, 24, 5, 0, 0, TAU); ctx.fill();
  rr(ctx, -3, -58, 6, 58, 2); fillStroke(ctx, '#9a6236', 2);
  const boards = [[-52, -1, '#f2c38a'], [-40, -1, '#e0a868'], [-28, -1, '#f6d29e']];
  for (const [by, d, c] of boards) {
    ctx.save(); ctx.translate(0, by); ctx.rotate(d * .08 + Math.sin(S.time * 1.5 + by) * .02);
    ctx.beginPath(); ctx.moveTo(-6 * d, -5); ctx.lineTo(14 * d, -5); ctx.lineTo(20 * d, 0); ctx.lineTo(14 * d, 5); ctx.lineTo(-6 * d, 5); ctx.closePath(); fillStroke(ctx, c, 1.6);
    ctx.restore();
  }
  // backpack
  ctx.save(); ctx.translate(6, -2);
  rr(ctx, -9, -20, 18, 20, 6); fillStroke(ctx, '#ff8a3d', 1.8);
  rr(ctx, -9, -20, 18, 8, 5); fillStroke(ctx, '#e0662a', 1.6);
  rr(ctx, -5, -8, 10, 6, 2); fillStroke(ctx, '#ffb070', 1.4);
  ctx.restore();
  ctx.restore();
  objTag(x, y + 36, lang === 'ru' ? 'Экспедиции' : lang === 'es' ? 'Expediciones' : 'Expeditions', expReady());
}
function drawWorkshop(o) {
  const x = o.x, y = o.y, busy = Object.values(S.bup || {}).some(u => u && u.until > NOW());
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = 'rgba(20,60,10,.2)'; ctx.beginPath(); ctx.ellipse(0, 0, 30, 5, 0, 0, TAU); ctx.fill();
  for (const lx of [-22, 18]) { rr(ctx, lx, -20, 5, 20, 1.5); fillStroke(ctx, '#8a5530', 1.6); }
  rr(ctx, -28, -26, 56, 8, 3); fillStroke(ctx, '#c98a52', 2);
  // anvil
  ctx.beginPath(); ctx.moveTo(-14, -26); ctx.lineTo(-10, -33); ctx.lineTo(-18, -38); ctx.lineTo(8, -38); ctx.quadraticCurveTo(16, -38, 18, -35); ctx.lineTo(4, -33); ctx.lineTo(6, -26); ctx.closePath(); fillStroke(ctx, '#7a8390', 1.8);
  // hammer swinging when an upgrade is in progress
  ctx.save(); ctx.translate(16, -30); ctx.rotate(busy ? -.6 + Math.abs(Math.sin(S.time * 5)) * .9 : -.4);
  rr(ctx, -1.5, -20, 3, 20, 1); fillStroke(ctx, '#b07a44', 1.2);
  rr(ctx, -6, -24, 12, 6, 1.5); fillStroke(ctx, '#5f6670', 1.4);
  ctx.restore();
  if (busy && Math.sin(S.time * 5) > .9) { ctx.fillStyle = '#ffe066'; for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.arc(rand(-8, 8), -40 - rand(0, 8), 1.6, 0, TAU); ctx.fill(); } }
  // planks
  plank(ctx, -24, -30, 18, 4, -.2, '#e0b07a');
  ctx.restore();
  objTag(x, y + 13, lang === 'ru' ? 'Мастерская' : lang === 'es' ? 'Taller' : 'Workshop', false);
}
const FOBJ = [
  { id: 'forest', x: 40, y: 206, hw: 44, hh: 62, on: () => true, draw: drawForestPath, tap: () => enterForest() },
  { id: 'exp', x: 381, y: 376, hw: 22, hh: 72, on: () => true, draw: drawExpPost, tap: () => openExpeditions() },
  { id: 'bench', x: 38, y: 400, hw: 34, hh: 46, on: () => S.restored > 0, draw: drawWorkshop, tap: () => openUpgrades() },
];

/* ---------- Random events ---------- */
let achT = 1;
function updateEvents(dt) {
  const active = S.view === 'board' && !S.modal && !dlg.on && !S.mg && S.intro && S.stats.merge >= 3;
  if (S.wild) {
    const w = S.wild; w.t += dt; w.x += w.vx * dt; w.hop += dt * 9;
    if (w.x < -50 || w.x > W + 50) { S.wild = null; }
  } else if (active) {
    S.wildT -= dt;
    if (S.wildT <= 0) {
      S.wildT = rand(120, 240) / (1 + decorBoost('wild'));
      const left = Math.random() < .5;
      S.wild = { x: left ? -30 : W + 30, y: rand(GY + 40, GY + 380), vx: (left ? 1 : -1) * rand(55, 75), hop: 0, t: 0, l: Math.min(MAX, buyLvl() + 1), f: rollFac() };
      sfx.wild(); toast(t('wildCome'));
    }
  }
  updateTapFest(dt, active);
  if (S.ghost) { S.ghost.t += dt; if (S.ghost.t > 1.3) S.ghost = null; }
  else if (active) {
    S.ghostT -= dt;
    if (S.ghostT <= 0) { S.ghostT = rand(300, 600) / (1 + decorBoost('ghost')); S.ghost = { x: rand(60, W - 60), y: rand(GY + 30, GY + 400), t: 0 }; sfx.ghost(); }
  }
}
function catchWild() {
  const w = S.wild; S.wild = null;
  const f = freeCells(snapG(w.l));
  burst(w.x, w.y, w.l, 24); sfx.fanfare(); stat('wild');
  if (f.length) { const i = f[0]; S.board[i] = mk('s', w.l, w.f); seeSlime(w.l, w.f); S.board[i].pop = 1; S.board[i].happy = 1; toast(t('wildGot')); }
  else { const g = INC(w.l) * 120 * farmMult(); S.coins += g; floatText(w.x, w.y - 30, '+' + fmt(g), { size: 18 }); toast(t('wildGot')); }
  save();
}
function catchGhost() {
  const g = S.ghost; S.ghost = null;
  S.ghostUntil = NOW() + 24 * 3600 * 1000; stat('ghost');
  burst(g.x, g.y, 11, 30, ['#ffffff', '#cfefff', '#e6d9ff']); sfx.ghost(); sfx.fanfare();
  queueModal(() => { $('ghostText').textContent = t('ghostText'); showScreen('ghostScr'); });
  save();
}
function drawEvents() {
  drawTapFest();
  if (S.wild) {
    const w = S.wild, hop = Math.abs(Math.sin(w.hop)) * 16;
    ctx.fillStyle = 'rgba(20,60,10,.25)'; ctx.beginPath(); ctx.ellipse(w.x, w.y + 18, 16, 5, 0, 0, TAU); ctx.fill();
    drawSlime(ctx, w.x, w.y - hop, 22, w.l, { lx: Math.sign(w.vx), ly: .2, time: S.time, squash: -Math.cos(w.hop * 2) * .08, scarf: EVENT_NY });
    ctx.font = '900 12px Nunito,"DejaVu Sans",sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(60,30,10,.85)';
    ctx.strokeText(t('catchMe'), w.x, w.y - hop - 30); ctx.fillStyle = '#ffe066'; ctx.fillText(t('catchMe'), w.x, w.y - hop - 30);
  }
  if (S.ghost) {
    const g = S.ghost, a = Math.sin(Math.min(1, g.t / 1.3) * Math.PI);
    ctx.save(); ctx.globalAlpha = .25 + .5 * a;
    drawSlime(ctx, g.x, g.y, 24, 11, { time: S.time, ly: .3, happy: true });
    ctx.restore();
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    for (let k = 0; k < 6; k++) { const an = S.time * 4 + k; star(ctx, g.x + Math.cos(an) * 34, g.y + Math.sin(an) * 34, 5, 4, .35); ctx.fill(); }
  }
}
function drawResRow() {
  const parts = [];
  if (S.stars) parts.push(['⭐', fmt(S.stars)]);
  if (S.restored > 4 || S.ess > 0) parts.push(['💜', fmt(S.ess)]);
  let x = W - 22; const y = 168;
  ctx.textBaseline = 'middle';
  for (const [e, tx] of parts.reverse()) {
    ctx.font = '900 12px Nunito,"DejaVu Sans",sans-serif'; const w = ctx.measureText(tx).width + 30;
    x -= w; ctx.fillStyle = 'rgba(40,20,70,.55)'; rr(ctx, x, y - 11, w, 22, 11); ctx.fill();
    ctx.font = `13px ${EMOJI_F}`; ctx.textAlign = 'left'; ctx.fillStyle = '#000'; ctx.fillText(e, x + 6, y + 1);
    ctx.font = '900 12px Nunito,"DejaVu Sans",sans-serif'; ctx.fillStyle = '#fff'; ctx.fillText(tx, x + 25, y + 1);
    x -= 5;
  }
  ctx.textBaseline = 'alphabetic';
}
function drawGhostBadge() {
  if (S.view !== 'board') return;
  const items = [];
  const mm = s2 => `${Math.floor(s2 / 60)}:${String(Math.floor(s2 % 60)).padStart(2, '0')}`;
  if (ghostOn()) items.push(['👻', `+25% ${Math.ceil((S.ghostUntil - NOW()) / 3600000)}${lang === 'ru' ? 'ч' : 'h'}`]);
  if (S.legendT > 0) items.push(['👑', '×3 ' + mm(S.legendT)]);
  if (S.fertT > 0) items.push(['🧪', '×1.5 ' + mm(S.fertT)]);
  if (S.vigorT > 0) items.push(['💪', mm(S.vigorT)]);
  let x = 22; const y = 168;
  ctx.textBaseline = 'middle';
  for (const [e, tx] of items) {
    ctx.font = '900 11px Nunito,"DejaVu Sans",sans-serif'; const w = ctx.measureText(tx).width + 30;
    ctx.fillStyle = 'rgba(40,20,70,.55)'; rr(ctx, x, y - 10, w, 20, 10); ctx.fill();
    ctx.font = `13px ${EMOJI_F}`; ctx.textAlign = 'left'; ctx.fillStyle = '#000'; ctx.fillText(e, x + 5, y + 1);
    ctx.font = '900 11px Nunito,"DejaVu Sans",sans-serif'; ctx.fillStyle = '#fff'; ctx.fillText(tx, x + 24, y + 1);
    x += w + 5;
  }
  ctx.textBaseline = 'alphabetic';
}


/* ================= v5: tap-fest ================= */
const onBonus = (i, type) => !!(S.bonus && S.bonus.i === i && S.bonus.type === type);
function slimeCells(minL = 0) { return SLOT_ALL.filter(i => S.board[i] && S.board[i].k === 's' && S.board[i].l >= minL); }
function festReward(mult) { return Math.max(10, baseIncome() * mult); }
function updateTapFest(dt, active) {
  if (S.bugT === undefined) { S.bugT = rand(60, 100); S.fatT = rand(150, 240); S.tumT = rand(180, 300); S.bonT = rand(40, 80); }
  const late = S.stats.merge >= 10;
  // bugs
  if (active && late) { S.bugT -= dt; if (S.bugT <= 0) { S.bugT = rand(80, 140); spawnBug(); } }
  for (const b of S.bugs) {
    if (!active) continue;
    b.t += dt; b.leg += dt * 18;
    let tc = S.board[b.target];
    if (!tc || tc.k !== 's' || tc.l < 1) { const cs = slimeCells(1); if (!cs.length) { b.dead = true; continue; } b.target = cs[Math.floor(Math.random() * cs.length)]; b.state = 'walk'; b.bite = 0; tc = S.board[b.target]; }
    const [tx, ty] = cellXY(b.target), gx = tx + 18 * b.side, gy = ty + 14, dx = gx - b.x, dy = gy - b.y, d = Math.hypot(dx, dy);
    if (b.state === 'walk') { if (d < 3) { b.state = 'bite'; sfx.bug(); } else { b.x += dx / d * 55 * dt; b.y += dy / d * 55 * dt; b.dir = dx > 0 ? 1 : -1; } }
    else {
      b.bite += dt; if (Math.random() < dt * 3) tc.nope = .25;
      if (b.bite >= 7) {
        const f = freeCells(prevG(tc.l));
        if (f.length) {
          const l = prevG(tc.l); S.board[b.target] = mk('s', l, tc.f); S.board[b.target].pop = 1;
          S.board[f[0]] = mk('s', l, tc.f); S.board[f[0]].pop = 1;
          burst(tx, ty, l, 18); sfx.splat(); toast(t('bugSplit'));
        } else {
          const g = Math.min(S.coins * .05, festReward(20)); spend(g);
          floatText(tx, ty - 30, '-' + fmt(g), { c: '#ff8a8a', size: 16 }); sfx.nope(); toast(t('bugStole'));
        }
        b.dead = true; save();
      }
    }
  }
  S.bugs = S.bugs.filter(b => !b.dead);
  // fat slime
  if (S.fat) { S.fat.t += dt; if (S.fat.t > 9) { S.fat = null; } }
  else if (active && late) { S.fatT -= dt; if (S.fatT <= 0) { S.fatT = rand(180, 300); S.fat = { x: rand(90, 310), y: rand(GY + 90, GY + 340), t: 0, hp: 10, max: 10, hit: 0 }; sfx.wild(); toast(t('fatCome')); } }
  if (S.fat && S.fat.hit > 0) S.fat.hit -= dt;
  // tumbleweed
  if (S.tum) { const u = S.tum; u.t += dt; u.x += u.vx * dt; u.rot += u.vx * dt / 22; u.y = u.y0 - Math.abs(Math.sin(u.t * 5)) * 14; if (u.x > W + 60 || u.x < -60) S.tum = null; }
  else if (active && late) { S.tumT -= dt; if (S.tumT <= 0) { S.tumT = rand(200, 320); const left = Math.random() < .5; S.tum = { x: left ? -40 : W + 40, y0: rand(GY + 60, GY + 400), y: 0, vx: (left ? 1 : -1) * 62, rot: 0, t: 0 }; tone(300, 600, .3, 'triangle', .1); toast(t('tumCome')); } }
  // bonus cell
  if (S.bonus) { S.bonus.t += dt; if (S.bonus.t >= S.bonus.dur) S.bonus = null; }
  else if (active) {
    S.bonT -= dt;
    if (S.bonT <= 0) {
      S.bonT = rand(70, 130);
      const cells = SLOT_ALL;
      S.bonus = { i: cells[Math.floor(Math.random() * cells.length)], type: Math.random() < .55 ? 'inc' : 'tap', t: 0, dur: rand(30, 60) };
      tone(880, 1320, .2, 'sine', .1); tone(1320, 1760, .2, 'sine', .08, .12);
    }
  }
}
function spawnBug() {
  if (S.bugs.length >= 2) return;
  const cs = slimeCells(1); if (!cs.length) return;
  const target = cs[Math.floor(Math.random() * cs.length)], [, ty] = cellXY(target), left = Math.random() < .5;
  S.bugs.push({ x: left ? -20 : W + 20, y: ty + 14, target, side: left ? -1 : 1, dir: left ? 1 : -1, state: 'walk', bite: 0, t: 0, leg: 0, hp: 5 + Math.floor(S.maxLvl / 3), max: 5 + Math.floor(S.maxLvl / 3), hit: 0 });
  sfx.bug(); toast(t('bugCome'));
}
function tapFestHit(x, y) {
  for (const b of S.bugs) if (Math.hypot(x - b.x, y - b.y) < 26) {
    b.hp--; b.hit = .15; sfx.squish();
    for (let k = 0; k < 4; k++) S.parts.push({ x: b.x, y: b.y, vx: rand(-120, 120), vy: rand(-200, -60), r: rand(1.5, 3), c: '#8fd14f', t: 0, life: .4 });
    if (b.hp <= 0) {
      b.dead = true; S.bugs = S.bugs.filter(q => !q.dead);
      const g = festReward(15); S.coins += g; coinBurst(b.x, b.y - 6, 7, b.y + 18); stat('bug'); sfx.splat();
      addEss(1 + (Math.random() < .5 ? 1 : 0), b.x, b.y - 30);
      floatText(b.x, b.y - 26, t('bugDead'), { coin: false, c: '#a6f08a', size: 15 });
    }
    return true;
  }
  if (S.tum && Math.hypot(x - S.tum.x, y - S.tum.y) < 32) {
    const g = festReward(1.5); S.coins += g; coinBurst(S.tum.x, S.tum.y - 8, 3, S.tum.y0 + 22); sfx.coin2(); sfx.tap(3, .4);
    return true;
  }
  if (S.fat && Math.hypot(x - S.fat.x, y - S.fat.y) < 48) {
    const f = S.fat; f.hp--; f.hit = .2; sfx.tap(7, .8); coinBurst(f.x, f.y - 10, 2, f.y + 46);
    if (f.hp <= 0) {
      S.fat = null; stat('fat'); sfx.splat(); burst(f.x, f.y, 9, 40);
      const lvl = Math.max(0, buyLvl() - 3), fc = freeCells(snapG(lvl)); let n = 0;
      for (const i of fc.slice(0, 4)) { S.board[i] = mk('s', lvl); S.board[i].pop = 1; S.board[i].happy = 1; n++; }
      if (n < 4) { const g = festReward(20 * (4 - n)); S.coins += g; coinBurst(f.x, f.y, 8, f.y + 46); }
      addEss(3, f.x, f.y - 40); toast(t('fatPop')); save();
    }
    return true;
  }
  return false;
}
function drawBug(b) {
  ctx.save(); ctx.translate(b.x, b.y); ctx.scale(b.dir, 1);
  if (b.hit > 0) ctx.translate(rand(-2, 2), rand(-2, 2));
  ctx.fillStyle = 'rgba(0,0,0,.2)'; ctx.beginPath(); ctx.ellipse(0, 11, 15, 4, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = '#2b1033'; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
  for (let k = -1; k <= 1; k++) for (const sd of [-1, 1]) { const w = Math.sin(b.leg + k + (sd > 0 ? 1.5 : 0)) * 3; ctx.beginPath(); ctx.moveTo(k * 6, 0); ctx.lineTo(k * 7 + w, sd * 10); ctx.stroke(); }
  ctx.beginPath(); ctx.ellipse(-2, 0, 13, 10, 0, 0, TAU); ctx.fillStyle = b.hit > 0 ? '#ff8a8a' : '#d9343a'; ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-2, -10); ctx.lineTo(-2, 10); ctx.stroke();
  ctx.fillStyle = '#2b1033'; for (const [sx, sy] of [[-8, -4], [3, -5], [-6, 5], [5, 4]]) { ctx.beginPath(); ctx.arc(sx, sy, 2.2, 0, TAU); ctx.fill(); }
  ctx.beginPath(); ctx.arc(12, 0, 6, 0, TAU); ctx.fillStyle = '#2b1033'; ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(14, -2, 2, 0, TAU); ctx.fill();
  ctx.strokeStyle = '#2b1033'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(15, -4); ctx.quadraticCurveTo(20, -12, 24, -10); ctx.moveTo(15, 3); ctx.quadraticCurveTo(21, 0, 24, 4); ctx.stroke();
  ctx.restore();
  const bw = 30; ctx.fillStyle = 'rgba(40,20,10,.6)'; rr(ctx, b.x - bw / 2 - 1, b.y - 24, bw + 2, 6, 3); ctx.fill();
  ctx.fillStyle = '#ff4a5e'; rr(ctx, b.x - bw / 2, b.y - 23, bw * b.hp / b.max, 4, 2); ctx.fill();
  if (b.state === 'bite') {
    const [tx, ty] = cellXY(b.target), k = b.bite / 7;
    ctx.strokeStyle = '#ff4a5e'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(tx, ty, 38, -Math.PI / 2, -Math.PI / 2 + TAU * k); ctx.stroke();
    ctx.font = `900 ${16 + Math.sin(S.time * 12) * 2}px Nunito,"DejaVu Sans",sans-serif`; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = '#fff';
    ctx.strokeText('!', tx, ty - 34); ctx.fillStyle = '#ff4a5e'; ctx.fillText('!', tx, ty - 34);
  }
}
function drawTapFest() {
  if (S.tum) {
    const u = S.tum;
    ctx.fillStyle = 'rgba(20,60,10,.22)'; ctx.beginPath(); ctx.ellipse(u.x, u.y0 + 22, 22, 5, 0, 0, TAU); ctx.fill();
    ctx.save(); ctx.translate(u.x, u.y); ctx.rotate(u.rot);
    drawSlime(ctx, 0, 0, 20, 3, { time: S.time, happy: true });
    ctx.strokeStyle = '#c9a15a'; ctx.lineWidth = 2;
    for (let k = 0; k < 7; k++) { ctx.beginPath(); ctx.arc(0, 0, 23 + (k % 3) * 2, k * .9, k * .9 + 1.6); ctx.stroke(); }
    ctx.restore();
    ctx.font = '900 12px Nunito,"DejaVu Sans",sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(60,30,10,.85)';
    ctx.strokeText(t('tapTap'), u.x, u.y - 32); ctx.fillStyle = '#ffe066'; ctx.fillText(t('tapTap'), u.x, u.y - 32);
  }
  if (S.fat) {
    const f = S.fat, a = f.t < .4 ? f.t / .4 : f.t > 8.4 ? (9 - f.t) / .6 : 1, sq = Math.sin(S.time * 5) * .06 + (f.hit > 0 ? .15 : 0);
    ctx.save(); ctx.globalAlpha = Math.max(0, a);
    drawSlime(ctx, f.x, f.y, 44 * (1 + (f.hit > 0 ? .06 : 0)), 8, { time: S.time, squash: sq, boing: f.hit > 0, shadow: true });
    ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.beginPath(); ctx.ellipse(f.x, f.y + 20, 22, 10, 0, 0, TAU); ctx.fill();
    const bw = 60; ctx.fillStyle = 'rgba(40,20,10,.6)'; rr(ctx, f.x - bw / 2 - 1, f.y - 64, bw + 2, 8, 4); ctx.fill();
    ctx.fillStyle = '#ffe066'; rr(ctx, f.x - bw / 2, f.y - 63, bw * f.hp / f.max, 6, 3); ctx.fill();
    ctx.restore();
  }
  for (const b of S.bugs) drawBug(b);
}
function drawBonusCell(x, y) {
  // v17d: calm "breathing" instead of a fast alpha pulse (looked like flicker on phones)
  const b = S.bonus, inc = b.type === 'inc', br = 1 + .035 * Math.sin(S.time * 2.4), left = 1 - b.t / b.dur;
  ctx.save();
  ctx.fillStyle = inc ? 'rgba(255,224,102,.5)' : 'rgba(255,143,200,.45)';
  ctx.beginPath(); ctx.ellipse(x, y, 42 * br, 17 * br, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = inc ? 'rgba(255,200,40,.85)' : 'rgba(255,95,162,.85)'; ctx.lineWidth = 4; ctx.stroke();
  ctx.strokeStyle = inc ? '#ffc93c' : '#ff8fc8'; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(x, y, 48, 21, 0, -Math.PI / 2, -Math.PI / 2 + TAU * left); ctx.stroke();
  ctx.fillStyle = inc ? '#ff9b1f' : '#e2407f'; rr(ctx, x - 17, y + 16, 34, 18, 8); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = '900 12px Nunito,"DejaVu Sans",sans-serif'; ctx.textAlign = 'center'; ctx.fillText(inc ? '×3' : '∞👆', x, y + 29);
  ctx.restore();
}


/* ================= v9: endless farm ================= */
const REBIRTH_LVL = 19; // v19: only after the Legend (was grade 5 — the garden could be farmed every 2-3 minutes)
const STAR_K = 1e7, STAR_K_OLD = 3e5; // stars = sqrt(coins earned this run / STAR_K): longer runs give more, but with diminishing returns
function runTick() {
  for (const c of S.board) if (c && c.k === 's' && (c.f | 0) < 6 && c.l > S.runMax) S.runMax = c.l; // caught slimes survive the garden, so they don't count
  const now = NOW();
  for (const k in S.bup) { const u = S.bup[k]; if (u && u.until && now >= u.until) { u.lv++; u.until = 0; toast('🔨 ' + bname(+k) + ' — ' + t('upDone') + ' ' + u.lv); sfx.fanfare(); save(); } }
}
function starsGain() {
  if (S.runMax < REBIRTH_LVL) return 0;
  return Math.floor(Math.sqrt((S.runEarned || 0) / STAR_K));
}
function openRebirth() {
  const g = starsGain(), ok = g > 0;
  S.featBack = null;
  featScreen('🌟 ' + t('rbTitle'), `<div class="bigIco">🌟</div>
    <p class="story">${t('rbText')}</p>
    <div class="drow col"><div class="dTxt">⭐ ${t('rbNow')}: <b>${S.stars}</b> → +${Math.round((starMult() - 1) * 100)}% ${t('rbInc')}</div></div>
    <div class="drow col"><div class="dTxt">✅ ${t('rbKeep')}</div><div class="dTxt">🔄 ${t('rbReset')}</div></div>
    ${ok ? `<div class="incLine">+${g} ⭐ → ${t('rbAfter')} +${Math.round(((S.stars + g) * .1) * 100)}% ${t('rbInc')}</div>${fbtn('fRebirth', '', '🌟 ' + t('rbGo'))}` : ''}
    ${S.runMax < REBIRTH_LVL ? `<p class="small">${t('rbNeed')} ${NAMES[lang][REBIRTH_LVL]}</p>`
      : `<p class="small">${lang === 'ru' ? 'Чем больше монет заработаешь до сада, тем больше звёзд. До следующей звезды' : lang === 'es' ? 'Cuantas más monedas ganes antes del jardín, más estrellas. Para la siguiente estrella' : 'The more coins you earn before the garden, the more stars. Next star in'}: ${COIN_SVG}${fmt(Math.max(0, Math.pow(g + 1, 2) * STAR_K - (S.runEarned || 0)))}</p>`}`);
  on('fRebirth', () => {
    const g2 = starsGain(); if (!g2) return;
    S.stars += g2; S.rebirths++; stat('rebirth');
    // caught families (6+) are kept: they move to jars. Ordinary slimes start over everywhere, also in jars and on trips —
    // otherwise a few saved Legends gave endless stars
    S.jars = S.jars.filter(j => j[1] >= 6).concat(S.board.filter(c => c && c.k === 's' && (c.f | 0) >= 6).map(c => [c.l, c.f]));
    S.exps = S.exps.map(e => e && (e.f | 0) >= 6 ? e : null);
    S.board = new Array(NPHYS).fill(null); { const f0 = Math.floor(Math.random() * 5); S.board[13] = mk('s', 0, f0); S.board[14] = mk('s', 0, f0); }
    S.coins = 50 * starMult(); S.shown = S.coins; S.lastC = S.coins; S.nbuy = 0; S.runMax = 0; S.runEarned = 0;
    S.bugs = []; S.fat = null; S.tum = null; S.bonus = null;
    showScreen(null); setView('board'); S.flash = .8; sfx.ghost(); sfx.fanfare(); haptic('heavy');
    say([['happy', t('rbSay').replace('{n}', S.stars)]]);
    save(true);
  });
}
const BUP_MAX = 5;
const bupLv = i => (S.bup[i] && S.bup[i].lv) || 0;
const bupCost = i => 3 * BCA_OLD[i] * Math.pow(12, bupLv(i) + 1);
const bupTime = i => (bupLv(i) + 1) * 30 * 60 * 1000;
function openUpgrades() {
  const now = NOW();
  const rows = BUILDS.slice(0, S.restored).map((b, i) => {
    const u = S.bup[i] || {}, lv = u.lv || 0, busy = u.until && u.until > now;
    const right = lv >= BUP_MAX ? '<b>MAX</b>' : busy ? `${fbtn('bupAd_' + i, 'tiny ad', VIDI + '−30:00')}` : fbtn('bup_' + i, 'tiny' + (S.coins < bupCost(i) ? ' off' : ''), COIN_SVG + fmt(bupCost(i)));
    const sub = lv >= BUP_MAX ? t('upMax') : busy ? `⏳ ${tmr(u.until)}` : `→ ${t('upLv')} ${lv + 1} · ⏱ ${Math.round(bupTime(i) / 60000)} ${t('upMin')}`;
    return `<div class="drow"><span class="dTxt"><span style="font-size:1.05em">${bname(i)} · ${t('upLv')} ${lv}</span><small>${sub}</small><small>+5% ${t('rbInc')} ${t('upPer')}</small></span>${right}</div>`;
  }).join('');
  featScreen('🔨 ' + t('upTitle'), `<p class="story">${t('upText')}</p><div class="dlist">${rows || `<p class="small">${t('upNone')}</p>`}</div>`);
  featLive = openUpgrades;
  BUILDS.slice(0, S.restored).forEach((b, i) => {
    on('bup_' + i, () => {
      const c = bupCost(i); if (S.coins < c) { toast(t('noMoney')); sfx.deny(); return; }
      if (Object.values(S.bup).some(u => u && u.until > NOW())) { toast(t('upBusy')); sfx.deny(); return; }
      spend(c); S.bup[i] = { lv: bupLv(i), until: NOW() + bupTime(i) }; stat('bup'); sfx.hammer(); save(); openUpgrades();
    });
    on('bupAd_' + i, async () => { const ok = await showRewarded(); if (ok && S.bup[i] && S.bup[i].until > NOW()) { S.bup[i].until -= 30 * 60 * 1000; runTick(); save(); } openUpgrades(); });
  });
}


/* ================= v10: story campaign + expeditions ================= */
const STORY = {
  ru: [
    ['happy', 'Получилось! Бабушка писала, что первые слаймы всегда самые смешные.'],
    ['thinking', 'Чем больше слаймов, тем веселее. Интересно, что бабушка с ними делала целыми днями?'],
    { note: true, text: '«Мила, начни с забора. Без забора слаймы разбегаются к соседу Фёдору — он ворчит, но тайком их кормит.»' },
    ['surprised', 'Сосед Фёдор?! Надо будет к нему заглянуть… когда разберусь с этой оравой.'],
    ['happy', 'Подарки! Бабушка любила прятать их по всей ферме.'],
    ['thinking', 'Бабушка писала про экспедиции: слаймы ходят в походы и приносят находки. Давай отправим кого-нибудь на луг!'],
    { note: true, text: '«Колодец копал дедушка. Говорил, что на дне живёт эхо, которое помнит все желания.»' },
    ['happy', 'Пятнадцать слияний! Слаймы уже узнают меня и подпрыгивают навстречу.'],
    ['surprised', 'Фёдор приходил! Сказал: «Твоя бабушка вырастила такого слайма, что у меня шляпа слетела». Какого же?'],
    ['happy', 'Амбар как новый. Теперь у малышей есть где спать в дождь.'],
    ['happy', 'Кажется, слаймы любят, когда их гладят, больше, чем монетки.'],
    ['surprised', 'Экспедиция вернулась! Смотри, что они притащили. Бабушка говорила, что в лесу есть целая деревня слаймов…'],
    ['thinking', 'Фиалка поёт по вечерам. Бабушка писала, что это колыбельная, которую придумал дедушка.'],
    { note: true, text: '«Мельница скрипит, потому что ей скучно. Поиграй с ней — она любит, когда слаймы летают.»' },
    ['happy', 'Мини-игры — это весело! Бабушка тоже так играла?'],
    ['surprised', 'Зефирка! Фёдор сказал, что такую видел только у бабушки. Мы на верном пути!'],
    ['happy', 'Бабушкин дом… Пахнет пирогами и травами. Я будто снова маленькая.'],
    ['surprised', 'Лес слаймов! Там живут лесные слаймы — они дают эссенцию. Бабушка ходила туда за грибами… и за друзьями.'],
    ['thinking', 'Котёл ещё тёплый. Бабушка варила зелья из эссенции слаймов. Попробуем?'],
    ['surprised', 'Ого, зелье работает! Бабушка была настоящей волшебницей.'],
    ['happy', 'Пятьдесят слияний! Фёдор назвал меня «внучкой своей бабушки». Это комплимент!'],
    ['thinking', 'Изумрудик блестит так ярко… Бабушка писала, что такие слаймы появляются, когда ферма счастлива.'],
    { note: true, text: '«В теплице я выращивала цветы, которые светятся ночью. Посади их — и ферма станет волшебной.»' },
    ['happy', 'Если улучшать постройки, ферма станет ещё лучше, чем при бабушке. Она бы гордилась!'],
    ['surprised', 'Звездочёт рассказал, что каждая звезда на небе — это слайм, который ушёл в сказку…'],
    { note: true, text: '«Пруд — место, где я впервые встретила Короля Слайма. Он до сих пор приплывает туда по вечерам.»' },
    ['happy', 'Наши слаймы-путешественники обошли всю округу. Фёдор просит взять его в следующую экспедицию!'],
    ['surprised', 'Легенда! Теперь можно отправить ферму в «Звёздный сад». Бабушка писала, что так рождаются новые сказки.'],
    { note: true, text: '«Фонтан с Королём Слаймом — мой подарок тебе. Каждое утро он будет дарить что-нибудь хорошее.»' },
    ['happy', 'Звёздный сад… Каждая новая весна на ферме — новая глава. Бабушка, ты всё это задумала, правда?'],
    ['surprised', 'Легенда! Она существует! Бабушка… спасибо тебе. Теперь эта ферма — наша общая сказка.'],
  ],
  en: [
    ['happy', 'It worked! Grandma wrote that the first slimes are always the funniest.'],
    ['thinking', 'More slimes, more fun. I wonder what Grandma did with them all day?'],
    { note: true, text: '"Mila, start with the fence. Without it slimes run off to neighbor Fyodor — he grumbles, but secretly feeds them."' },
    ['surprised', 'Neighbor Fyodor?! I should visit him… once I handle this bunch.'],
    ['happy', 'Gifts! Grandma loved hiding them all over the farm.'],
    ['thinking', 'Grandma wrote about expeditions: slimes go on trips and bring back finds. Let\'s send someone to the meadow!'],
    { note: true, text: '"Grandpa dug the well. He said an echo lives at the bottom that remembers every wish."' },
    ['happy', 'Fifteen merges! The slimes already recognize me and bounce to greet me.'],
    ['surprised', 'Fyodor came by! He said: "Your grandma grew such a slime my hat flew off." Which one?'],
    ['happy', 'The barn is like new. The little ones have a place to sleep when it rains.'],
    ['happy', 'Looks like slimes love being petted even more than coins.'],
    ['surprised', 'The expedition is back! Look what they brought. Grandma said there\'s a whole slime village in the forest…'],
    ['thinking', 'Violet sings in the evenings. Grandma wrote it\'s a lullaby Grandpa made up.'],
    { note: true, text: '"The windmill creaks because it\'s bored. Play with it — it loves when slimes fly."' },
    ['happy', 'Mini-games are fun! Did Grandma play like this too?'],
    ['surprised', 'Marshmallow! Fyodor said he only saw one at Grandma\'s. We\'re on the right track!'],
    ['happy', 'Grandma\'s house… It smells of pies and herbs. I feel like a kid again.'],
    ['surprised', 'The Slime Forest! Forest slimes live there — they give essence. Grandma went there for mushrooms… and for friends.'],
    ['thinking', 'The cauldron is still warm. Grandma brewed potions from slime essence. Shall we try?'],
    ['surprised', 'Wow, the potion works! Grandma was a real witch.'],
    ['happy', 'Fifty merges! Fyodor called me "my grandma\'s granddaughter". That\'s a compliment!'],
    ['thinking', 'Emerald shines so bright… Grandma wrote such slimes appear when the farm is happy.'],
    { note: true, text: '"In the greenhouse I grew flowers that glow at night. Plant them and the farm will become magical."' },
    ['happy', 'If we upgrade the buildings, the farm will be even better than in Grandma\'s days!'],
    ['surprised', 'Stargazer said every star in the sky is a slime that went into a fairy tale…'],
    { note: true, text: '"The pond is where I first met the King Slime. He still swims there in the evenings."' },
    ['happy', 'Our traveling slimes have explored the whole area. Fyodor asks to join the next expedition!'],
    ['surprised', 'The Legend! Now we can send the farm to the «Star garden». Grandma wrote that\'s how new tales are born.'],
    { note: true, text: '"The King Slime fountain is my gift to you. Every morning it will give something nice."' },
    ['happy', 'Star garden… Every new spring on the farm is a new chapter. Grandma, you planned all this, didn\'t you?'],
    ['surprised', 'The Legend! It exists! Grandma… thank you. Now this farm is our shared fairy tale.'],
  ],
};
const EXP_DEST = [
  { id: 'meadow', e: '🌼', min: 30, ess: 2, seed: 0, pot: .1 },
  { id: 'forest', e: '🌲', min: 120, ess: 8, seed: .35, pot: .3 },
  { id: 'mountain', e: '⛰️', min: 480, ess: 25, seed: 1, pot: .6 },
];
const EXP_TXT = {
  ru: { title: 'Экспедиции', text: 'Отправь слайма в поход — он вернётся с находками! Пока слайм в пути, он не приносит доход на ферме. Чем выше уровень слайма, тем больше монет он принесёт.',
    meadow: 'Луг', forest: 'Лес', mountain: 'Горы', send: 'Отправить', pick: 'Кого отправим?', claim: 'Забрать находки', empty: 'Свободно', locked: 'Откроется после починки:',
    loot: 'Находки', back: '— снова на ферме!', noRoom: 'Освободи место в загоне, чтобы слайм вернулся', noSlimes: 'На ферме нет слаймов для похода', inWay: 'в пути', speed: '−30:00', ready: 'Экспедиция вернулась!' },
  en: { title: 'Expeditions', text: 'Send a slime on a trip — it comes back with finds! While away it earns nothing on the farm. Higher-level slimes bring more coins.',
    meadow: 'Meadow', forest: 'Forest', mountain: 'Mountains', send: 'Send', pick: 'Who goes?', claim: 'Collect finds', empty: 'Free', locked: 'Unlocks after repairing:',
    loot: 'Finds', back: '— back on the farm!', noRoom: 'Free a plot so the slime can return', noSlimes: 'No slimes on the farm to send', inWay: 'on the way', speed: '−30:00', ready: 'An expedition is back!' },
};
const xt = k => (EXP_TXT[lang] || EXP_TXT.en)[k];
const EXP_SLOT_REQ = [0, 3, 6];
const expReady = () => (S.exps || []).some(e => e && e.until <= NOW());
let expPick = null;
function openExpeditions() {
  const now = NOW();
  const slots = [0, 1, 2].map(k => {
    if (S.restored < EXP_SLOT_REQ[k]) return `<div class="drow"><span class="dTxt">🔒 ${xt('locked')} ${bname(EXP_SLOT_REQ[k] - 1)}</span></div>`;
    const e = S.exps[k];
    if (!e) return `<div class="drow"><span class="dTxt">🧭 ${xt('empty')}</span>${fbtn('exSend_' + k, 'tiny', xt('send'))}</div>`;
    const d = EXP_DEST.find(x => x.id === e.dest);
    if (e.until <= now) return `<div class="drow"><span class="dTxt">${d.e} ${sn(e.l, e.f)} ${xt('back')}</span>${fbtn('exClaim_' + k, 'tiny', '🎁 ' + xt('claim'))}</div>`;
    return `<div class="drow"><span class="dTxt">${d.e} ${xt(d.id)} · ${sn(e.l, e.f)}<small>⏳ ${tmr(e.until)} ${xt('inWay')}</small></span>${fbtn('exAd_' + k, 'tiny ad', VIDI + xt('speed'))}</div>`;
  }).join('');
  featScreen('🧭 ' + xt('title'), `<p class="story">${xt('text')}</p><div class="dlist">${slots}</div>`);
  featLive = openExpeditions;
  [0, 1, 2].forEach(k => {
    on('exSend_' + k, () => { expPick = { k }; pickDest(); });
    on('exClaim_' + k, () => claimExp(k));
    on('exAd_' + k, async () => { const ok = await showRewarded(); if (ok && S.exps[k]) { S.exps[k].until -= 30 * 60000; save(); } openExpeditions(); });
  });
}
function pickDest() {
  const rows = EXP_DEST.map(d => `<div class="drow"><span class="dTxt"><span style="font-size:1.1em">${d.e} ${xt(d.id)}</span><small>⏱ ${d.min >= 60 ? d.min / 60 + (lang === 'ru' ? ' ч' : ' h') : d.min + (lang === 'ru' ? ' мин' : ' min')} · 💜 ${d.ess}+${d.seed ? ' · 🌱' : ''}${d.pot ? ' · 🧪' : ''}</small></span>${fbtn('exD_' + d.id, 'tiny', xt('send'))}</div>`).join('');
  featScreen('🧭 ' + xt('title'), `<div class="dlist">${rows}</div>`);
  EXP_DEST.forEach(d => on('exD_' + d.id, () => { expPick.dest = d.id; pickSlime(); }));
}
function pickSlime() {
  const lv = {};
  for (const i of SLOT_ALL) { const c = S.board[i]; if (c && c.k === 's') { const q = c.l * 100 + (c.f | 0); lv[q] = (lv[q] || 0) + 1; } }
  const ls = Object.keys(lv).map(Number).sort((a, b) => b - a);
  if (!ls.length) { toast(xt('noSlimes')); openExpeditions(); return; }
  featScreen('🧭 ' + xt('pick'), `<div class="labGrid">${ls.map(l => `<div class="labI" data-l="${l}"><canvas></canvas><b>${lv[l]}</b></div>`).join('')}</div>`);
  document.querySelectorAll('.labI').forEach(el => {
    const q = +el.dataset.l, l = Math.floor(q / 100), f = q % 100; requestAnimationFrame(() => iconCanvas(el.querySelector('canvas'), l, { f }));
    el.addEventListener('click', () => {
      if (!takeSlime(l, f)) return;
      const d = EXP_DEST.find(x => x.id === expPick.dest);
      S.exps[expPick.k] = { l, f, dest: d.id, until: NOW() + d.min * 60000 };
      stat('exp'); sfx.tap(l, .6); haptic('medium'); save(); openExpeditions();
    });
  });
}
function takeSlime(l, f) {
  for (const i of SLOT_ALL) { const c = S.board[i]; if (c && c.k === 's' && c.l === l && (f === undefined || (c.f | 0) === f)) { S.board[i] = null; return true; } }
  return false;
}
function claimExp(k) {
  const e = S.exps[k]; if (!e || e.until > NOW()) return;
  const f = freeCells(e.l); if (!f.length) { toast(xt('noRoom')); return; }
  const d = EXP_DEST.find(x => x.id === e.dest);
  S.board[f[0]] = mk('s', e.l, e.f); S.board[f[0]].pop = 1; S.board[f[0]].happy = 1;
  const coins = Math.round(INC(e.l) * d.min * 60 * 1.2 * starMult());
  const ess = d.ess + Math.floor(Math.random() * (d.ess + 1));
  S.coins += coins; S.ess += ess;
  const lines = [`🪙 +${fmt(coins)}`, `💜 +${ess}`];
  if (Math.random() < d.seed) { const r = pullDecor(); lines.push(`${r.d.e} ${dn(r.d.id)}`); }
  if (Math.random() < d.pot) { const known = POTIONS.filter(p => S.recipes[p.id]); const p = (known.length ? known : POTIONS)[Math.floor(Math.random() * (known.length || POTIONS.length))]; S.inv[p.id] = (S.inv[p.id] || 0) + 1; lines.push(`${PICON[p.id]} ${pt(p.id, 0)}`); }
  S.exps[k] = null; stat('expdone'); sfx.fanfare(); haptic('heavy'); save();
  featScreen('🎁 ' + xt('loot'), `<div class="bigIco">${d.e}</div><p class="story">${sn(e.l, e.f)} ${xt('back')}</p><div class="dlist">${lines.map(x => `<div class="drow"><span class="dTxt" style="font-size:1.1em">${x}</span></div>`).join('')}</div>${fbtn('exMore', '', '🧭 ' + xt('title'))}`);
  on('exMore', openExpeditions);
}
let expNotified = false;
let brewNotified = false;
function expTick() {
  if (S.brew && S.brew.until <= NOW()) { if (!brewNotified) { brewNotified = true; if (S.intro) toast(lang === 'ru' ? '⚗️ Зелье сварилось! Загляни в бабушкин дом' : lang === 'es' ? '⚗️ ¡La poción está lista! Visita la casa de la abuela' : '⚗️ The potion is ready! Visit Grandma\'s house'); } } else brewNotified = false;
  const r = expReady();
  if (r && !expNotified) { expNotified = true; if (S.intro) toast('🧭 ' + xt('ready')); }
  if (!r) expNotified = false;
}


/* ================= v10b: Slime Forest ================= */
const FOREST_REQ = 9;
const FCELLS = 16;
const FNAMES = {
  ru: ['Моховик', 'Желудёнок', 'Грибочек', 'Папоротник', 'Черничник', 'Светлячок', 'Лисичка', 'Совушка', 'Оленёнок', 'Цветочный дух', 'Лесной страж', 'Дух леса'],
  en: ['Mossy', 'Acorny', 'Shroomy', 'Ferny', 'Berrybush', 'Firefly', 'Foxy', 'Owlet', 'Fawn', 'Flower spirit', 'Forest guard', 'Forest spirit'],
};
const FLORE = {
  ru: ['Растёт на старых пнях и любит дождик.', 'Носит шапочку от жёлудя и копит орешки на зиму.', 'Красная шляпка — просто для красоты, честно-честно!',
    'Пушистый и тихий, прячется в тени деревьев.', 'Кто его гладит, у того руки пахнут черникой.', 'Светится ночью и показывает дорогу заблудившимся.',
    'Хитрый, но добрый. Ворует только шишки.', 'Не спит ночами и знает все лесные секреты.', 'Пугливый, но очень любопытный.',
    'Там, где он проходит, распускаются цветы.', 'Охраняет лес вместе с соседом Фёдором.', 'Древний хранитель леса. Бабушка дружила с ним с детства.'],
  en: ['Grows on old stumps and loves rain.', 'Wears an acorn cap and stores nuts for winter.', 'The red cap is just for beauty, honestly!',
    'Fluffy and quiet, hides in the shade of trees.', 'Petting it makes your hands smell of blueberries.', 'Glows at night and shows the way to the lost.',
    'Sly but kind. Only steals pine cones.', 'Stays up at night and knows all forest secrets.', 'Shy but very curious.',
    'Flowers bloom wherever it walks.', 'Guards the forest together with neighbor Fyodor.', 'The ancient guardian of the forest. Grandma was friends with it since childhood.'],
};
const FT = {
  ru: { forest: 'Лес слаймов', locked: '🔒 Лес откроется, когда вырастишь слайма', newF: 'Новый лесной слайм!', essPer: 'эссенции в час', back: 'На ферму',
    hint: 'Лесные слаймы дают эссенцию 💜, а не монеты. Покупай их за монеты и соединяй!', full: 'Поляна заполнена — соедини лесных слаймов', twoSpirits: 'Два Духа леса подарили лесу силу! +40 💜',
    enter: 'Лес слаймов открыт! Бабушка писала, что там живут совсем другие слаймы — лесные. Они дают эссенцию для зелий и семян!' },
  en: { forest: 'Slime Forest', locked: '🔒 The forest opens when you grow the slime', newF: 'New forest slime!', essPer: 'essence per hour', back: 'To the farm',
    hint: 'Forest slimes give essence 💜, not coins. Buy them with coins and merge!', full: 'The glade is full — merge forest slimes', twoSpirits: 'Two Forest spirits empowered the forest! +40 💜',
    enter: 'The Slime Forest is open! Grandma wrote that completely different slimes live there — forest ones. They give essence for potions and seeds!' },
};
const ftx = k => (FT[lang] || FT.en)[k];
const forestOpen = () => S.maxLvl >= FOREST_REQ;
const FRATE = l => .0015 * Math.pow(1.45, l);
const fBuyLvl = () => Math.max(0, S.fmax - 3);
const fPrice = () => Math.round(Math.max(200, baseIncome() * 40) * Math.pow(2, fBuyLvl()) * Math.pow(1.05, S.fnbuy));
function fFree() { const f = []; for (let i = 0; i < FCELLS; i++) if (!S.fboard[i]) f.push(i); return f; }
function fBuy() {
  const f = fFree(); if (!f.length) { toast(ftx('full')); sfx.deny(); return; }
  const p = fPrice(); if (S.coins < p) { toast(t('noMoney')); sfx.deny(); return; }
  spend(p); S.fnbuy++;
  const l = fBuyLvl(), i = f[0]; S.fboard[i] = mk('s', l, -1); S.fboard[i].pop = 1;
  const [x, y] = cellXY(i); burst(x, y, 0, 10, [FLV[l].light, FLV[l].c]); sfx.buy(); sfx.tap(l + 2, .5); save();
}
function fMerge(from, to) {
  const a = S.fboard[from];
  if (a.l >= FMAX) {
    S.fboard[from] = null; S.fboard[to] = null; addEss(40); const [x, y] = cellXY(to);
    burst(x, y, 0, 50, ['#c8ffe0', '#ffffff', '#7fe6cf']); S.flash = .5; sfx.ghost(); sfx.fanfare(); toast(ftx('twoSpirits')); save(); return;
  }
  const l = a.l + 1; S.fboard[from] = null; S.fboard[to] = mk('s', l, -1); S.fboard[to].pop = 1; S.fboard[to].happy = .8;
  stat('fmerge'); addXP(l + 1);
  const [x, y] = cellXY(to); burst(x, y, 0, 14 + l * 2, [FLV[l].light, FLV[l].c, '#ffffff']);
  if (l >= 6) ring(x, y, 3, 1.4 + l * .08);
  sfx.merge(l + 2); haptic(l >= 8 ? 'heavy' : 'medium');
  floatText(x, y - 40, `${(FRATE(l) * 3600 * starMult()).toFixed(1)} 💜/${lang === 'ru' ? 'ч' : 'h'}`, { c: FLV[l].light, size: 13, coin: false });
  if (l > S.fmax) { S.fmax = l; setTimeout(() => queueModal(() => fUnlock(l)), 400); }
  save();
}
function fPairs() {
  const c = {}; let n = 0;
  for (const s2 of S.fboard) if (s2) c[s2.l] = (c[s2.l] || 0) + 1;
  for (const k in c) n += Math.floor(c[k] / 2);
  return n;
}
function fMergeAll() {
  const by = {}; let n = 0;
  S.fboard.forEach((c, i) => { if (c) (by[c.l] = by[c.l] || []).push(i); });
  for (const l of Object.keys(by).map(Number).sort((a, b) => a - b)) {
    const arr = by[l];
    for (let k = 0; k + 1 < arr.length; k += 2) { if (S.fboard[arr[k]] && S.fboard[arr[k + 1]]) { fMerge(arr[k], arr[k + 1]); n++; } }
  }
  return n;
}
function fUnlock(l) {
  featScreen('🌲 ' + ftx('newF'), `<canvas class="hero" id="fHero"></canvas><h2>${FNAMES[lang][l]}</h2><p class="story">${FLORE[lang][l]}</p><div class="incLine">+${(FRATE(l) * 3600 * starMult()).toFixed(1)} ${ftx('essPer')}</div>`);
  requestAnimationFrame(() => fIcon($('fHero'), l)); sfx.fanfare();
}
function fIcon(cv, l) { const [c, w, h] = prepCanvas(cv); drawSlime(c, w / 2, h / 2 + h * .08, Math.min(w, h) * .32, l, { forest: true, ly: .3, time: S.time }); }
function fTap(i) {
  const c = S.fboard[i]; if (!c || c.tapT > 0) return;
  c.tapT = .12; const [x, y] = cellXY(i);
  if (c.milk < 1) { c.nope = .5; sfx.nope(); return; }
  c.milk--; c.milkT = 0; c.boing = .28; c.bounce = 1;
  S.fess += FRATE(c.l) * 60 * starMult(); sfx.goo(c.l + 2, .8); haptic('light');
  for (let k = 0; k < 4; k++) S.parts.push({ x, y: y - 10, vx: rand(-90, 90), vy: rand(-220, -120), r: rand(2, 3.5), c: k % 2 ? '#d6b5ff' : FLV[c.l].light, t: 0, life: .5 });
  floatText(x, y - 34, '💜', { coin: false, size: 15 });
}
function fUpdate(dt) {
  if (!forestOpen()) return;
  const sm = starMult();
  S.fboard.forEach((c, i) => {
    if (!c) return;
    c.t += dt;
    if (c.t >= TICK) { c.t -= TICK; S.fess += FRATE(c.l) * TICK * sm; c.bounce = Math.max(c.bounce, .5); }
    c.pop = Math.max(0, c.pop - dt * 3); c.bounce = Math.max(0, c.bounce - dt * 2.5);
    if (c.boing > 0) c.boing -= dt; if (c.nope > 0) c.nope -= dt; if (c.tapT > 0) c.tapT -= dt; if (c.happy) c.happy = Math.max(0, c.happy - dt);
    if (c.milk < 3) { c.milkT += dt; if (c.milkT >= 8) { c.milkT = 0; c.milk++; } }
    c.blinkT -= dt; if (c.blinkT < 0) { c.blink = Math.min(1, c.blink + dt * 12); if (c.blinkT < -.15) c.blinkT = rand(2, 5); } else c.blink = Math.max(0, c.blink - dt * 12);
  });
  if (S.fess >= 1) { const n = Math.floor(S.fess); S.fess -= n; S.ess += n; if (S.view === 'forest') floatText(W / 2, GY - 24, `+${n} 💜`, { coin: false, c: '#e6c6ff', size: 15 }); }
}
function drawForest() {
  const g = ctx.createLinearGradient(0, 150, 0, H);
  g.addColorStop(0, '#5a9a5a'); g.addColorStop(1, '#2f5f32');
  ctx.fillStyle = g; ctx.fillRect(0, 180, W, H - 180);
  for (const [x, y, s] of [[20, 230, 1.2], [380, 220, 1.3], [60, 200, .9], [330, 195, .8], [200, 205, .7], [130, 210, .8], [270, 215, .9]]) {
    ctx.save(); ctx.translate(x, y); ctx.fillStyle = '#6b4a2a'; ctx.fillRect(-5 * s, -10 * s, 10 * s, 30 * s);
    for (const [w, yy] of [[34, -10], [27, -32], [19, -52]]) { ctx.beginPath(); ctx.moveTo(-w * s, yy * s); ctx.lineTo(0, (yy - 34) * s); ctx.lineTo(w * s, yy * s); ctx.closePath(); ctx.fillStyle = '#2f7a3f'; ctx.fill(); ctx.strokeStyle = '#1f4f2a'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.restore();
  }
  for (let k = 0; k < 10; k++) { const x = (k * 83 + S.time * 6) % W, y = 260 + (k * 137) % 420 + Math.sin(S.time * 2 + k) * 8; ctx.fillStyle = `rgba(255,250,160,${.3 + .3 * Math.sin(S.time * 3 + k)})`; ctx.beginPath(); ctx.arc(x, y, 3, 0, TAU); ctx.fill(); }
  const bw = COLS * CELL + (COLS - 1) * GAP, bh = 4 * CELL + 3 * GAP;
  ctx.fillStyle = 'rgba(20,40,10,.35)'; rr(ctx, GX - 11, GY - 6, bw + 22, bh + 20, 24); ctx.fill();
  ctx.fillStyle = '#7a5a3a'; rr(ctx, GX - 11, GY - 11, bw + 22, bh + 22, 24); ctx.fill();
  ctx.strokeStyle = '#4a3420'; ctx.lineWidth = 3; ctx.stroke();
  for (let i = 0; i < FCELLS; i++) {
    const [x, y] = cellXY(i), c = S.fboard[i];
    const match = drag && drag.forest && drag.moved && c && i !== drag.from && c.l === drag.l;
    ctx.fillStyle = match ? `rgba(255,236,120,${.6 + .25 * Math.sin(S.time * 8)})` : '#5f9a4a';
    rr(ctx, x - CELL / 2, y - CELL / 2, CELL, CELL, 16); ctx.fill();
    ctx.fillStyle = 'rgba(120,170,80,.35)'; for (const [mx, my] of [[-22, 22], [18, 26], [-8, -24]]) { ctx.beginPath(); ctx.ellipse(x + mx, y + my, 9, 4, 0, 0, TAU); ctx.fill(); }
  }
  for (let i = 0; i < FCELLS; i++) {
    const c = S.fboard[i]; if (!c || (drag && drag.forest && drag.moved && drag.from === i)) continue;
    const [x, y] = cellXY(i), s = 1 + Math.sin(c.pop * Math.PI) * .3, bo = c.boing > 0 ? Math.sin(c.boing / .28 * Math.PI) : 0;
    const sq = Math.sin(S.time * 2.5 + i * 1.3) * .025 + Math.sin(c.bounce * Math.PI * 2) * .12 * c.bounce + bo * .18;
    drawSlime(ctx, x + (c.nope > 0 ? Math.sin(c.nope * 40) * 3 : 0), y + 4 - bo * 10, slimeR(c.l) * s, c.l, { forest: true, squash: sq, blink: c.blink, happy: c.happy > 0, boing: c.boing > 0, tired: c.milk < 1 && c.boing <= 0, ly: .3, time: S.time, shadow: true });
  }
  ctx.font = '900 13px Nunito,"DejaVu Sans",sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,40,10,.85)'; ctx.lineJoin = 'round';
  const tx = `🌲 ${ftx('forest')} · ${(S.fboard.reduce((a, c) => a + (c ? FRATE(c.l) : 0), 0) * 3600 * starMult()).toFixed(1)} ${ftx('essPer')}`;
  ctx.strokeText(tx, W / 2, GY + bh + 34); ctx.fillStyle = '#e6ffd8'; ctx.fillText(tx, W / 2, GY + bh + 34);
  if (!S.fboard.some(Boolean)) { ctx.strokeText(ftx('hint'), W / 2, GY + bh / 2); ctx.fillStyle = '#fff'; ctx.fillText(ftx('hint'), W / 2, GY + bh / 2); }
}
function enterForest() {
  if (!forestOpen()) { toast(`${ftx('locked')} ${NAMES[lang][FOREST_REQ]}`); return; }
  setView('forest');
  if (!S.flags.forestIntro) { S.flags.forestIntro = 1; S.fboard[5] = S.fboard[5] || mk('s', 0, -1); S.fboard[6] = S.fboard[6] || mk('s', 0, -1); say([['surprised', ftx('enter')]]); save(); }
}

/* ---------- Slots ---------- */
function openSlot() {
  $('slotCost').textContent = fmt(SLOTCOST());
  $('btnSlotBuy').classList.toggle('off', S.coins < SLOTCOST());
  showScreen('slotScr');
}
function unlockSlot() {
  const i = SLOT_ORDER[S.slots]; S.slots++;
  const [x, y] = cellXY(i); burst(x, y, 3, 20, ['#ffe066', '#a6f08a', '#ffffff']); sfx.fanfare(); save();
}

/* ---------- Daily tasks ---------- */
const DPOOL = [{ t: 'merge', n: 30 }, { t: 'tap', n: 60 }, { t: 'buy', n: 15 }, { t: 'gift', n: 3 }];
const DSPEC = [{ t: 'wild', n: 1 }, { t: 'ghost', n: 1 }, { t: 'bug', n: 3 }, { t: 'fat', n: 1 }];
function ensureDaily() {
  const day = dayNum();
  if (S.daily && S.daily.day === day) return;
  const r = (k) => (day * 9301 + k * 49297) % 233280 / 233280;
  const a = Math.floor(r(1) * 4), b = (a + 1 + Math.floor(r(2) * 3)) % 4;
  const tasks = [DPOOL[a], DPOOL[b], DSPEC[Math.floor(r(3) * 4)]].map(x => ({ t: x.t, n: x.n }));
  S.daily = { day, tasks, base: tasks.map(x => S.stats[x.t] || 0), got: [false, false, false], chest: false };
}
function dayNum() { const d = new Date(NOW()); return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 864e5); }
const dProg = i => Math.min(S.daily.tasks[i].n, (S.stats[S.daily.tasks[i].t] || 0) - S.daily.base[i]);
const dReward = i => Math.max(100, Math.round(baseIncome() * 60 * (i + 1)));
function dailyClaimable() { ensureDaily(); const d = S.daily; return d.tasks.some((x, i) => !d.got[i] && dProg(i) >= x.n) || (!d.chest && d.got.every(Boolean)); }
function renderDaily() {
  ensureDaily(); const d = S.daily, L = $('dailyList'); L.innerHTML = '';
  d.tasks.forEach((x, i) => {
    const p = dProg(i), done = p >= x.n;
    const row = document.createElement('div'); row.className = 'drow' + (d.got[i] ? ' got' : '');
    row.innerHTML = `<span class="dTxt">${t('d_' + x.t)}<span class="qBar"><i style="width:${p / x.n * 100}%"></i><b>${p}/${x.n}</b></span></span>`;
    const b = document.createElement('button'); b.className = 'btn tiny' + (done && !d.got[i] ? '' : ' off');
    b.innerHTML = d.got[i] ? '✓' : `${COIN_SVG}${fmt(dReward(i))}`;
    b.addEventListener('click', e => { e.stopPropagation(); if (d.got[i] || !done) return; d.got[i] = true; S.coins += dReward(i); addXP(20); sfx.fanfare(); save(); renderDaily(); });
    row.appendChild(b); L.appendChild(row);
  });
  const all = d.got.every(Boolean), cb = $('btnChest');
  cb.classList.toggle('off', !all || d.chest);
  cb.innerHTML = d.chest ? '✓' : `🎁 ${t('dChest')} ${COIN_SVG}${fmt(dReward(4) * 2)}`;
}

/* ---------- Achievements ---------- */
const ACH = [
  { id: 'earned', tiers: [1e3, 1e6, 1e9, 1e12], v: () => S.stats.earned },
  { id: 'merge', tiers: [10, 100, 1000, 10000], v: () => S.stats.merge },
  { id: 'tap', tiers: [100, 1000, 10000], v: () => S.stats.tap },
  { id: 'collect', tiers: [5, 10, 20, 30], v: () => S.fseen.reduce((a, l) => a + (l < 0 ? 0 : TIER(l) + 1), 0) },
  { id: 'build', tiers: [1, 4, 8], v: () => S.restored },
  { id: 'wild', tiers: [1, 10, 50], v: () => S.stats.wild },
  { id: 'ghost', tiers: [1, 5, 20], v: () => S.stats.ghost },
  { id: 'level', tiers: [5, 10, 20], v: () => S.plvl },
  { id: 'gift', tiers: [10, 100, 500], v: () => S.stats.gift },
  { id: 'slots', tiers: [12, 16, 20], v: () => S.slots },
  { id: 'bug', tiers: [1, 25, 100], v: () => S.stats.bug },
  { id: 'fat', tiers: [1, 10, 50], v: () => S.stats.fat },
  { id: 'stars', tiers: [1, 10, 50], v: () => S.stars },
];
const ROMAN = ['I', 'II', 'III', 'IV'];
const achTier = a => S.ach[a.id] | 0;
const achReady = a => achTier(a) < a.tiers.length && a.v() >= a.tiers[achTier(a)];
const achReward = a => Math.max(150, Math.round(baseIncome() * 40 * (achTier(a) + 1)));
let achNotified = {};
function checkAch() {
  for (const a of ACH) if (achReady(a) && !achNotified[a.id + achTier(a)]) { achNotified[a.id + achTier(a)] = 1; if (S.intro) toast('🏆 ' + t('a_' + a.id) + ' ' + ROMAN[achTier(a)]); }
}
function renderAch() {
  const L = $('achList'); L.innerHTML = '';
  for (const a of ACH) {
    const tier = achTier(a), maxed = tier >= a.tiers.length, goal = a.tiers[Math.min(tier, a.tiers.length - 1)], v = a.v();
    const row = document.createElement('div'); row.className = 'drow' + (maxed ? ' got' : '');
    row.innerHTML = `<span class="dTxt">🏆 ${t('a_' + a.id)} ${ROMAN[Math.min(tier, a.tiers.length - 1)]}<small>${t('ad_' + a.id).replace('{n}', fmt(goal))}</small><span class="qBar"><i style="width:${Math.min(100, v / goal * 100)}%"></i><b>${fmt(Math.min(v, goal))}/${fmt(goal)}</b></span></span>`;
    const b = document.createElement('button'); const ready = achReady(a);
    b.className = 'btn tiny' + (ready ? '' : ' off');
    b.innerHTML = maxed ? '✓' : `${COIN_SVG}${fmt(achReward(a))}`;
    b.addEventListener('click', e => { e.stopPropagation(); if (!achReady(a)) return; S.coins += achReward(a); S.ach[a.id] = achTier(a) + 1; addXP(15); sfx.fanfare(); save(); renderAch(); });
    row.appendChild(b); L.appendChild(row);
  }
}

/* ================= v4: Living farm ================= */
const FEAT_HINT = {
  ru: [null, 'Нажми на колодец — можно загадать желание! Каждый день новое.', 'В амбаре открылась лавка фермера! Там можно купить слайма в банке и полезные штуки.',
    'Из мельницы вылетают слаймы! Нажми на неё и поймай их в мини-игре.', 'В доме бабушкина лаборатория! Смешивай разных слаймов и разгадывай рецепты зелий.',
    'В теплице можно сажать семена декора за эссенцию 💜. Украшения дают бусты!', 'Пруд ожил — можно рыбачить! Лови эссенцию и семечки.', 'Фонтан будет дарить большой подарок каждый день!'],
  en: [null, 'Tap the well to make a wish! A new one every day.', 'The farmer\'s shop opened in the barn! Buy a slime in a jar and useful stuff.',
    'Slimes fly out of the windmill! Tap it and catch them in a mini-game.', 'Grandma\'s lab is in the house! Mix different slimes and solve potion recipes.',
    'Plant decor seeds in the greenhouse for essence 💜. Decorations give boosts!', 'The pond is alive — let\'s fish! Catch essence and seeds.', 'The fountain will give a big gift every day!'],
};
const DECOR = [
  { id: 'daisy', e: '🌼', r: 0, b: 'inc', v: .03 }, { id: 'tulip', e: '🌷', r: 0, b: 'milk', v: .1 },
  { id: 'shroom', e: '🍄', r: 0, b: 'gift', v: .1 }, { id: 'balloon', e: '🎈', r: 0, b: 'inc', v: .03 },
  { id: 'sunflower', e: '🌻', r: 1, b: 'inc', v: .06 }, { id: 'bell', e: '🔔', r: 1, b: 'wild', v: .15 },
  { id: 'bear', e: '🧸', r: 1, b: 'milk', v: .2 }, { id: 'lantern', e: '🏮', r: 2, b: 'inc', v: .12 },
  { id: 'rainbow', e: '🌈', r: 2, b: 'ghost', v: .25 }, { id: 'star', e: '⭐', r: 2, b: 'gift', v: .25 },
  { id: 'crystal', e: '💎', r: 3, b: 'inc', v: .25 }, { id: 'crown', e: '👑', r: 3, b: 'milk', v: .5 },
  { id: 'xtree', e: '🎄', r: 3, b: 'inc', v: .3, ev: 1 }, { id: 'snowman', e: '⛄', r: 2, b: 'milk', v: .3, ev: 1 }, { id: 'present', e: '🎁', r: 2, b: 'gift', v: .3, ev: 1 }, { id: 'santa', e: '🎅', r: 3, b: 'wild', v: .4, ev: 1 },
];
const RW = [60, 28, 10, 2];
const DNAME = {
  ru: { xtree: 'Ёлочка', snowman: 'Снеговик', present: 'Подарок', santa: 'Дед Мороз', daisy: 'Ромашки', tulip: 'Тюльпаны', shroom: 'Грибочек', balloon: 'Шарик', sunflower: 'Подсолнух', bell: 'Колокольчик', bear: 'Мишка', lantern: 'Фонарик', rainbow: 'Радуга', star: 'Звезда', crystal: 'Кристалл', crown: 'Корона' },
  en: { xtree: 'Xmas tree', snowman: 'Snowman', present: 'Present', santa: 'Santa', daisy: 'Daisies', tulip: 'Tulips', shroom: 'Mushroom', balloon: 'Balloon', sunflower: 'Sunflower', bell: 'Bell', bear: 'Teddy', lantern: 'Lantern', rainbow: 'Rainbow', star: 'Star', crystal: 'Crystal', crown: 'Crown' },
};
const RNAME = { ru: ['Обычный', 'Редкий', 'Эпический', 'Легендарный'], en: ['Common', 'Rare', 'Epic', 'Legendary'] };
const BNAME = { ru: { inc: 'к доходу', milk: 'к отдыху слаймов', gift: 'к подаркам', wild: 'к диким слаймам', ghost: 'к прозрачным' }, en: { inc: 'income', milk: 'slime rest speed', gift: 'gifts', wild: 'wild slimes', ghost: 'clear slimes' } };
const dn = id => (DNAME[lang] || DNAME.en)[id];
function decorBoost(b) {
  let v = 0;
  for (const id of (S.placed || [])) { const d = DECOR.find(x => x.id === id); if (d && d.b === b) v += d.v * (1 + .6 * (clamp((S.dlv || {})[id] || 1, 1, 3) - 1)); }
  return v;
}
const POTIONS = [
  { id: 'legend', test: (a, b) => a + b >= 11 }, // before growth: 5+6 are neighbours too
  { id: 'growth', test: (a, b) => Math.abs(a - b) === 1 },
  { id: 'stardust', test: (a, b) => Math.max(a, b) >= 6 },
  { id: 'rainbow', test: (a, b) => a + b === 7 },
  { id: 'time', test: (a, b) => a + b === 5 },
  { id: 'luck', test: (a, b) => Math.abs(a - b) >= 3 },
  { id: 'gold', test: (a, b) => a % 2 === 0 && b % 2 === 0 },
  { id: 'vigor', test: (a, b) => a % 2 === 1 && b % 2 === 1 },
];
const PTXT = {
  ru: {
    growth: ['Зелье роста', 'Два соседа по росту станут ещё выше…', 'Малыши подросли на уровень!'],
    legend: ['Эликсир Легенды', 'Сложи силу двух великанов — и выйдет больше десяти…', '+60 эссенции!'],
    stardust: ['Звёздная пыль', 'Возьми того, кто светит как звезда…', '+20 эссенции!'],
    rainbow: ['Радужное зелье', 'Вместе их ровно семь…', 'Появился новый слайм!'],
    time: ['Зелье времени', 'Вместе их пять, как пальцев на руке…', 'Ты получил доход за час!'],
    luck: ['Зелье удачи', 'Большой и маленький, между ними пропасть…', 'Скоро прибегут дикий и прозрачный слаймы!'],
    gold: ['Золотое зелье', 'Оба чётные, оба ровные…', 'Ты получил доход за 15 минут!'],
    vigor: ['Зелье бодрости', 'Оба нечётные, оба непоседы…', 'Слаймы не устают 5 минут!'],
    mud: 'Мутная жижа… Но немного эссенции получилось!',
  },
  en: {
    growth: ['Growth potion', 'Two neighbors in height will grow even taller…', 'The little ones grew a level!'],
    legend: ['Legend elixir', 'Add up the power of two giants — over ten…', '+60 essence!'],
    stardust: ['Stardust', 'Take one who shines like a star…', '+20 essence!'],
    rainbow: ['Rainbow potion', 'Together they make exactly seven…', 'A new slime appeared!'],
    time: ['Time potion', 'Together five, like fingers on a hand…', 'You got an hour of income!'],
    luck: ['Luck potion', 'A big one and a small one, a gap between…', 'Wild and clear slimes will come soon!'],
    gold: ['Gold potion', 'Both even, both neat…', 'You got 15 minutes of income!'],
    vigor: ['Vigor potion', 'Both odd, both restless…', 'Slimes don\'t get tired for 5 minutes!'],
    mud: 'Murky goo… but some essence came out!',
  },
};
const F_TXT = {
  ru: {
    well: 'Колодец желаний', barn: 'Лавка фермера', windmill: 'Лови слаймов!', house: 'Лаборатория бабушки', greenhouse: 'Теплица декора', pond: 'Рыбалка', fountain: 'Фонтан желаний',
    fence: 'Крепкий забор держит слаймов дома!',
    wishText: 'Брось монетку в колодец и загадай желание!', wishFree: 'Загадать желание', wishAd: 'Ещё желание', wishTomorrow: 'Приходи завтра за новым желанием',
    shop: [['jar', '🫙', 'Слайм в банке', 'Редкий слайм прямо в загон'], ['can', '🚿', 'Лейка', 'Все слаймы отдохнули'], ['fert', '🧪', 'Удобрение', 'Доход x1.5 на 10 минут'], ['net', '🥅', 'Сачок', 'Приманить дикого слайма'], ['bag', '👝', 'Мешочек эссенции', '+5 эссенции']],
    millText: 'Слаймы вылетают из мельницы! Лови их за 20 секунд. Золотые стоят ×5.', play: 'Играть', again: 'Снова через', playAd: 'Играть сейчас',
    fishText: 'Закидывай удочку и подсекай, когда поплавок в зелёной зоне! 5 забросов.',
    labText: 'Выбери двух разных слаймов и смешай их. Разгадай загадки, чтобы открыть все зелья!', mix: 'Смешать', book: 'Книга рецептов', needTwo: 'Выбери двух разных слаймов',
    ghText: 'Посади семечко — вырастет украшение для огорода! Поставь до 4 украшений вокруг грядок.', pull: 'Посадить (10 💜)', pullAd: 'Семечко за рекламу', placed: 'На огороде', inventory: 'Мои украшения', tapToPlace: 'Нажми на украшение, чтобы поставить или убрать',
    fountainText: 'Фонтан с Королём Слаймом дарит большой подарок каждый день!', take: 'Забрать',
    result: 'Результат', caught: 'Поймано', got: 'Награда', x2: 'Забрать x2', ess: 'эссенции', noRoom: 'Нет места в загоне!', escaped: 'Сорвалась!', score: 'Очки', time: 'Время', casts: 'Забросы', tapToHook: 'ЖМИ!', newDecor: 'Новое украшение!', dup: 'Повтор — превратился в эссенцию',
  },
  en: {
    well: 'Wishing well', barn: 'Farmer\'s shop', windmill: 'Catch the slimes!', house: 'Grandma\'s lab', greenhouse: 'Decor greenhouse', pond: 'Fishing', fountain: 'Wishing fountain',
    fence: 'A sturdy fence keeps the slimes at home!',
    wishText: 'Toss a coin into the well and make a wish!', wishFree: 'Make a wish', wishAd: 'One more wish', wishTomorrow: 'Come back tomorrow for a new wish',
    shop: [['jar', '🫙', 'Slime in a jar', 'A rare slime right to your garden'], ['can', '🚿', 'Watering can', 'All slimes are rested'], ['fert', '🧪', 'Fertilizer', 'Income x1.5 for 10 minutes'], ['net', '🥅', 'Net', 'Lure a wild slime'], ['bag', '👝', 'Essence pouch', '+5 essence']],
    millText: 'Slimes fly out of the windmill! Catch them in 20 seconds. Golden ones are worth ×5.', play: 'Play', again: 'Again in', playAd: 'Play now',
    fishText: 'Cast the rod and hook when the float is in the green zone! 5 casts.',
    labText: 'Pick two different slimes and mix them. Solve the riddles to discover all potions!', mix: 'Mix', book: 'Recipe book', needTwo: 'Pick two different slimes',
    ghText: 'Plant a seed — a garden decoration will grow! Place up to 4 decorations around the plots.', pull: 'Plant (10 💜)', pullAd: 'Seed for an ad', placed: 'In the garden', inventory: 'My decorations', tapToPlace: 'Tap a decoration to place or remove it',
    fountainText: 'The King Slime fountain gives a big gift every day!', take: 'Claim',
    result: 'Result', caught: 'Caught', got: 'Reward', x2: 'Claim x2', ess: 'essence', noRoom: 'No free plot!', escaped: 'It got away!', score: 'Score', time: 'Time', casts: 'Casts', tapToHook: 'TAP!', newDecor: 'New decoration!', dup: 'Duplicate — turned into essence',
  },
};
const ft = k => (F_TXT[lang] || F_TXT.en)[k];
const pt = (id, i) => (PTXT[lang] || PTXT.en)[id][i];
const today = () => dayNum();
const cdLeft = k => Math.max(0, (S.cd[k] || 0) - NOW());
const mmss = ms => { const s2 = Math.ceil(ms / 1000), h = Math.floor(s2 / 3600), m = Math.floor(s2 % 3600 / 60), sec = String(s2 % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`; };
function addEss(n, x, y) { S.ess += n; if (x !== undefined) floatText(x, y, `+${n} 💜`, { coin: false, c: '#e6c6ff', size: 16, any: true }); }
function giveSlime(l) { // a gift is never lost: no free place -> it waits in a jar in the bag
  const c = mk('s', clamp(l, 0, MAX)), f = freeCells(c.l);
  if (f.length) { S.board[f[0]] = c; c.happy = 1; } else { S.jars.push([c.l, c.f | 0]); toast(fxt('caughtJar')); }
  seeSlime(c.l, c.f);
  if (c.l > S.maxLvl) { S.maxLvl = c.l; queueModal(() => showUnlock(c.l)); }
  return c;
}
function featureReady(i) {
  const id = BUILDS[i].id;
  if (id === 'well') return S.cd.wishDay !== today();
  if (id === 'windmill') return !cdLeft('mill');
  if (id === 'pond') return !cdLeft('fish');
  if (id === 'fountain') return S.cd.fountDay !== today() || !cdLeft('splash');
  if (id === 'greenhouse') return S.ess >= 10 || S.cd.seedAdDay !== today();
  return false;
}
let featLive = null;
function openFacPick() {
  const rows = [0, 1, 2, 3, 4].map(f => `<div class="drow facRow${S.fsel === f ? ' on' : ''}" style="border-color:${FCOL[f]}"><canvas class="facIco" data-f="${f}"></canvas><span class="dTxt"><b style="color:${FCOL[f]}">${facName(f)}</b><small>${fbon(f)}</small></span>${S.fsel === f ? `<b class="facOn">✓ ${fxt('chosen')}</b>` : fbtn('facP_' + f, 'tiny', fxt('choose'))}</div>`).join('');
  featScreen(fxt('pick'), `<p class="small">${fxt('pickText')}</p><div class="dlist">${rows}</div>`);
  document.querySelectorAll('.facIco').forEach(cv => requestAnimationFrame(() => iconCanvas(cv, 4, { f: +cv.dataset.f })));
  [0, 1, 2, 3, 4].forEach(f => on('facP_' + f, () => { S.fsel = f; sfx.click(); drawFacBtn(); save(); openFacPick(); }));
}
function drawFacBtn() { const cv = document.getElementById('facIcon'); if (cv) { iconCanvas(cv, 4, { f: S.fsel }); $('btnFac').style.borderColor = FCOL[S.fsel]; } }
function featScreen(title, html) { featLive = null; const same = $('featTitle').textContent === title; $('featTitle').textContent = title; $('featBody').innerHTML = html; if (!same) $('featBody').scrollTop = 0; showScreen('featScr'); }
const tmr = until => `<span class="tmr" data-until="${until}">${mmss(Math.max(0, until - NOW()))}</span>`;
setInterval(() => {
  if (S.modal !== 'featScr') return;
  const now = NOW(); let done = false;
  document.querySelectorAll('#featBody .tmr').forEach(el => { const left = +el.dataset.until - now; el.textContent = mmss(Math.max(0, left)); if (left <= 0) done = true; });
  if (done && featLive) { const f = featLive; featLive = null; runTick(); f(); }
}, 500);
function fbtn(id, cls, inner) { return `<button class="btn ${cls}" id="${id}">${inner}</button>`; }
const VIDI = '<svg viewBox="0 0 24 24" class="ico"><rect x="2" y="5" width="15" height="14" rx="3" fill="#fff"/><path d="M17 10l5-3v10l-5-3z" fill="#fff"/></svg>';
function on(id, fn) { const el = document.getElementById(id); if (el) el.addEventListener('click', e => { e.stopPropagation(); unlockAudio(); fn(); }); }

function openFeature(i) {
  const id = BUILDS[i].id; sfx.click();
  if (id === 'fence') { toast(ft('fence')); return; }
  if (INT[id]) return openInterior(id);
  ({ well: openWell, pond: () => openGame('fish'), fountain: openFountain })[id]();
}
/* --- well --- */
function wishReward() {
  const r = Math.random(), inc = baseIncome();
  if (r < .35) { const g = Math.max(200, inc * 300); S.coins += g; return `💰 +${fmt(g)}`; }
  if (r < .65) { const n = 5 + Math.floor(Math.random() * 11); addEss(n); return `💜 +${n}`; }
  if (r < .85) { const c = giveSlime(buyLvl() + 2); return `🟣 ${sn(c.l, c.f)}`; }
  S.boostT = Math.min(900, S.boostT + 600); return '⚡ x2 · 10:00';
}
function openWell() {
  const free = S.cd.wishDay !== today(), ad = S.cd.wishAdDay !== today();
  featScreen(ft('well'), `<div class="bigIco">🪣</div><p class="story">${ft('wishText')}</p>
    ${free ? fbtn('fWish', '', '✨ ' + ft('wishFree')) : ad ? fbtn('fWishAd', 'ad', VIDI + ft('wishAd')) : `<p class="small">${ft('wishTomorrow')}</p>`}
    <div id="fRes" class="pull" style="font-size:1.6em"></div>`);
  const doWish = () => { const res = wishReward(); sfx.fanfare(); save(); openWell(); $('fRes').textContent = res; scrOpenT = performance.now(); /* the ad button appears in the same place: ignore a double tap */ };
  on('fWish', () => { S.cd.wishDay = today(); doWish(); });
  on('fWishAd', async () => { const ok = await showRewarded(); if (ok) { S.cd.wishAdDay = today(); doWish(); } });
}
/* --- barn shop --- */
/* --- fountain --- */
function openFountain() {
  const ready = S.cd.fountDay !== today(), g = Math.max(1000, baseIncome() * 600), left = cdLeft('splash'), ru = lang === 'ru';
  featScreen(ft('fountain'), `<div class="bigIco">⛲</div><p class="story">${ft('fountainText')}</p>
    ${ready ? fbtn('fFount', '', `${ft('take')} ${COIN_SVG}${fmt(g)} + 20 💜`) : `<p class="small">${ft('wishTomorrow')}</p>`}
    <div class="drow col"><div class="dTxt"><span style="font-size:1.05em">💦 ${ru ? 'Поймай слаймов!' : lang === 'es' ? '¡Atrapa los slimes!' : 'Catch the slimes!'}</span><small>${ru ? 'Слаймы выныривают из воды — успей нажать! Золотые ×5, за жука −3.' : lang === 'es' ? 'Los slimes salen del agua: ¡tócalos rápido! Dorados ×5, un bicho −3.' : 'Slimes pop out of the water — tap them fast! Golden ×5, a bug is −3.'}</small></div>
    ${left ? `<p class="small">${ft('again')} ${tmr(S.cd.splash)}</p>` + fbtn('fSplashAd', 'ad', VIDI + ft('playAd')) : fbtn('fSplash', 'big', ft('play'))}</div>`);
  featLive = openFountain;
  on('fFount', () => { S.cd.fountDay = today(); S.coins += g; addEss(20); sfx.fanfare(); save(); openFountain(); });
  on('fSplash', () => startGame('splash'));
  on('fSplashAd', async () => { const ok = await showRewarded(); if (ok) startGame('splash'); });
}
/* --- lab --- */
/* ================= v8: lab with essence + bag ================= */
const MIX_COST = 5;
const PUSE = {
  ru: { growth: 'Три самых маленьких слайма вырастут на 1 уровень (только слаймы на 4+ уровня ниже лучшего).', legend: 'Весь доход ×3 на 3 минуты.', stardust: 'В загоне появятся 3 подарка (нужно свободное место).',
    rainbow: 'Появится крепкий слайм (на 4 уровня ниже лучшего).', time: 'Мгновенно даёт доход фермы за 20 минут.', luck: 'Скоро прибегут дикий и прозрачный слаймы.',
    gold: 'Мгновенно даёт доход фермы за 5 минут.', vigor: 'Слаймы не устают 5 минут — гладь сколько хочешь!' },
  en: { growth: 'The three smallest slimes grow 1 level (only slimes 4+ levels below your best).', legend: 'All income ×3 for 3 minutes.', stardust: '3 gift boxes appear on free plots.',
    rainbow: 'A sturdy slime appears (4 levels below your best).', time: 'Instantly gives 20 minutes of farm income.', luck: 'Wild and clear slimes come soon.',
    gold: 'Instantly gives 5 minutes of farm income.', vigor: 'Slimes don\'t get tired for 5 minutes — pet all you want!' },
};
const PICON = { growth: '🌱', legend: '👑', stardust: '✨', rainbow: '🌈', time: '⏳', luck: '🍀', gold: '🪙', vigor: '💪' };
const pu = id => (PUSE[lang] || PUSE.en)[id];
const PIMG = (id, cls = 'pIco') => `<img class="${cls}" src="assets/ui/p_${id}.webp" alt="">`;
const L8 = {
  ru: { cauldron: 'Котёл', cauldText: `Выбери два разных вида слаймов. Смешивание стоит ${MIX_COST} 💜 эссенции — слаймы с фермы не тратятся! Зелье варится 15 минут, потом его можно забрать в сумку 🎒.`,
    needEss: `Нужно ${MIX_COST} 💜. Эссенцию дают жуки, толстяки, мини-игры, секреты и подарки.`, recipesT: 'Книга рецептов', bagT: 'Сумка', bagEmpty: 'Сумка пуста. Свари зелья в бабушкиной лаборатории!',
    drink: 'Выпить', have: 'Есть', mud: 'Мутная жижа… Не получилось. Вернулось 2 💜.', newRec: '✨ Новый рецепт!', toBag: 'Зелье в сумке 🎒',
    used: 'Зелье выпито!', upgrade: 'Улучшить', copies: 'копии', lv: 'Ур.', dupGot: 'Повтор! +1 копия. Собери 3 — и улучши украшение.', info: 'Подробнее',
    settings: 'Настройки', music: 'Музыка', sounds: 'Звуки', fx: 'Эффекты', fxHi: 'высокие', fxLo: 'экономные', on: 'вкл', off: 'выкл', faq: 'Как играть',
    level: 'Уровень', income: 'Доход', perSec: 'в сек', from: 'Получается из двух:', exitHint: 'Нажми «Назад» ещё раз, чтобы выйти', lowFx: 'Включены экономные эффекты для плавности' },
  en: { cauldron: 'Cauldron', cauldText: `Pick two different slime kinds. Mixing costs ${MIX_COST} 💜 essence — farm slimes are not used up! The potion brews for 15 minutes, then goes to your bag 🎒.`,
    needEss: `Need ${MIX_COST} 💜. Essence comes from bugs, fat slimes, mini-games, secrets and gifts.`, recipesT: 'Recipe book', bagT: 'Bag', bagEmpty: 'The bag is empty. Brew potions in Grandma\'s lab!',
    drink: 'Drink', have: 'Have', mud: 'Murky goo… It failed. 2 💜 returned.', newRec: '✨ New recipe!', toBag: 'Potion in the bag 🎒',
    used: 'Potion used!', upgrade: 'Upgrade', copies: 'copies', lv: 'Lv.', dupGot: 'Duplicate! +1 copy. Collect 3 to upgrade the decoration.', info: 'Details',
    settings: 'Settings', music: 'Music', sounds: 'Sounds', fx: 'Effects', fxHi: 'high', fxLo: 'saver', on: 'on', off: 'off', faq: 'How to play',
    level: 'Level', income: 'Income', perSec: 'per sec', from: 'Made from two:', exitHint: 'Press Back again to exit', lowFx: 'Saver effects enabled for smoothness' },
};
const l8 = k => (L8[lang] || L8.en)[k];
let labSel = [];
function openLab() {
  if (S.brew) {
    const left = S.brew.until - NOW();
    if (left <= 0) return brewDone();
    featScreen(ft('house') + ' · ' + l8('cauldron'), `<div class="pull">🫕</div><p class="story">${lang === 'ru' ? 'Зелье варится… Загляни, когда будет готово!' : lang === 'es' ? 'La poción se está preparando… ¡Vuelve cuando esté lista!' : 'The potion is brewing… Come back when it\'s ready!'}</p>
      <div class="bigCoins" style="color:#7a2fd0">⏳ ${tmr(S.brew.until)}</div>${fbtn('fBrewAd', 'ad', VIDI + (lang === 'ru' ? 'Ускорить на 10 минут' : lang === 'es' ? 'Acelerar 10 minutos' : 'Speed up 10 minutes'))}`);
    featLive = openLab;
    on('fBrewAd', async () => { const ok = await showRewarded(); if (ok && S.brew) { S.brew.until -= 10 * 60000; save(); } openLab(); });
    return;
  }
  const ls = G.filter(l => l <= S.maxLvl);
  featScreen(ft('house') + ' · ' + l8('cauldron'), `<p class="story">${l8('cauldText')}</p>
    <div class="mixRow"><span id="mixA"></span>+<span id="mixB"></span></div>
    <div class="labGrid">${ls.map(l => `<div class="labI${labSel.includes(l) ? ' sel' : ''}" data-l="${l}"><canvas></canvas></div>`).join('')}</div>
    ${fbtn('fMix', labSel.length === 2 && S.ess >= MIX_COST ? '' : 'off', `⚗️ ${ft('mix')} · ${MIX_COST} 💜`)}
    <div class="small">💜 ${S.ess}</div>`);
  const slot = (id, l) => { const el = $(id); if (l === undefined) { el.outerHTML = `<span class="slotBox" id="${id}">?</span>`; return; } el.outerHTML = `<canvas id="${id}"></canvas>`; requestAnimationFrame(() => iconCanvas($(id), l)); };
  slot('mixA', labSel[0]); slot('mixB', labSel[1]);
  document.querySelectorAll('.labI').forEach(el => {
    const l = +el.dataset.l; requestAnimationFrame(() => iconCanvas(el.querySelector('canvas'), l));
    el.addEventListener('click', () => {
      sfx.tap(l, .5);
      if (labSel.includes(l)) labSel = labSel.filter(x => x !== l); else if (labSel.length < 2) labSel.push(l); else labSel = [labSel[1], l];
      openLab();
    });
  });
  on('fMix', () => {
    if (labSel.length !== 2) { toast(ft('needTwo')); return; }
    if (S.ess < MIX_COST) { toast(l8('needEss')); sfx.deny(); return; }
    doMix(labSel[0], labSel[1]);
  });
}
const BREW_MS = 15 * 60000;
function doMix(a, b) {
  S.ess -= MIX_COST; labSel = []; stat('brew');
  const p = POTIONS.find(x => x.test(TIER(a) + 1, TIER(b) + 1));
  S.brew = { id: p ? p.id : null, until: NOW() + BREW_MS };
  sfx.place(); openLab(); addXP(10); save();
}
function brewDone() {
  const id = S.brew.id; S.brew = null;
  const p = POTIONS.find(x => x.id === id);
  let html;
  if (p) {
    const first = !S.recipes[p.id]; S.recipes[p.id] = 1;
    S.inv[p.id] = (S.inv[p.id] || 0) + 1;
    html = `<div class="pull">${PIMG(p.id, 'pBig')}</div><h2>${pt(p.id, 0)}</h2>${first ? `<div class="incLine">${l8('newRec')}</div>` : ''}<p class="story">${pu(p.id)}</p><div class="incLine">${l8('toBag')}</div>`;
    sfx.fanfare(); haptic('medium');
  } else { S.ess += 2; html = `<div class="pull">🫧</div><p class="story">${l8('mud')}</p>`; sfx.nope(); }
  save();
  featScreen(ft('house') + ' · ' + l8('cauldron'), html + fbtn('fLabBack', '', '⚗️ ' + ft('mix') + ' ↻'));
  on('fLabBack', openLab);
}
function openRecipes() {
  const book = POTIONS.map(p => S.recipes[p.id]
    ? `<div class="recipe got">${PIMG(p.id)} <b>${pt(p.id, 0)}</b> — ${pu(p.id)} <i class="small">(${l8('have')}: ${S.inv[p.id] || 0})</i></div>`
    : `<div class="recipe">❔ <i>${pt(p.id, 1)}</i></div>`).join('');
  featScreen(l8('recipesT') + ` (${POTIONS.filter(p => S.recipes[p.id]).length}/${POTIONS.length})`, `<div class="dlist">${book}</div>`);
}
// v18b: jars — park a slime in the bag (it stops earning), let it out any time
const JAR = { x: 200, y: 604, r: 30 };
function toJar(i) {
  const c = S.board[i]; if (!c || c.k !== 's') return;
  S.jars.push([c.l, c.f | 0]); S.board[i] = null; penReset(i);
  const [x, y] = [JAR.x, JAR.y];
  for (let k = 0; k < 10; k++) S.parts.push({ x, y: y - 10, vx: rand(-90, 90), vy: rand(-200, -60), r: rand(2, 3.5), c: FCOL[c.f | 0], t: 0, life: .5 });
  sfx.place(); facSfx(c.f | 0, c.l, .7); haptic('light'); toast(fxt('jarIn')); uiCache = {}; save();
}
function drawJar(hot) {
  const { x, y, r } = JAR, p = 1 + (hot ? .12 : Math.sin(S.time * 5) * .03);
  ctx.save(); ctx.translate(x, y); ctx.scale(p, p);
  ctx.fillStyle = hot ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.32)';
  ctx.beginPath(); ctx.arc(0, 0, r + 10, 0, TAU); ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = '#3a5a7a'; ctx.fillStyle = 'rgba(200,235,255,.75)';
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-r * .62, -r * .55, r * 1.24, r * 1.25, r * .3) : ctx.rect(-r * .62, -r * .55, r * 1.24, r * 1.25); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#c98a3a'; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(-r * .7, -r * .78, r * 1.4, r * .3, 4) : ctx.rect(-r * .7, -r * .78, r * 1.4, r * .3); ctx.fill(); ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.fillRect(-r * .42, -r * .35, r * .14, r * .7);
  ctx.restore();
  ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(40,20,60,.6)'; ctx.lineWidth = 3; ctx.font = '900 12px Nunito,"DejaVu Sans",sans-serif'; ctx.textAlign = 'center';
  ctx.strokeText(fxt('jar'), x, y + r + 16); ctx.fillText(fxt('jar'), x, y + r + 16);
}
function jarKinds() { const m = new Map(); S.jars.forEach((j, k) => { const q = j[0] * 100 + j[1], v = m.get(q); if (v) v[1]++; else m.set(q, [k, 1]); }); return [...m.entries()].sort((a, b) => b[0] - a[0]).map(x => x[1]); }
function jarsHtml() {
  if (!S.jars.length) return `<p class="small">🫙 ${fxt('jarText')}</p>`;
  return `<div class="bookHead">🫙 ${fxt('jars')} · ${S.jars.length}</div><p class="small">${fxt('jarText')}</p><div class="labGrid jarGrid">${jarKinds().map(([k, n]) => `<div class="labI jarI" data-k="${k}"><canvas></canvas>${n > 1 ? `<b>${n}</b>` : ''}</div>`).join('')}</div>`;
}
function bindJars() {
  document.querySelectorAll('.jarI').forEach(el => {
    const k = +el.dataset.k, j = S.jars[k]; if (!j) return;
    requestAnimationFrame(() => iconCanvas(el.querySelector('canvas'), j[0], { f: j[1] }));
    el.addEventListener('click', e => {
      e.stopPropagation(); unlockAudio();
      const f = freeCells(j[0]); if (!f.length) { sfx.deny(); toast(fxt('jarFull')); return; }
      const [l, fa] = S.jars.splice(k, 1)[0], i = f[0];
      S.board[i] = mk('s', l, fa); S.board[i].pop = 1; S.board[i].happy = 1; facSfx(fa, l, .8); uiCache = {}; save(); openBag();
    });
  });
}
function openBag() {
  const ids = POTIONS.map(p => p.id).filter(id => S.inv[id] > 0);
  const rows = ids.map(id => `<div class="drow"><span class="dTxt"><span style="font-size:1.05em">${PIMG(id)} ${pt(id, 0)} ×${S.inv[id]}</span><small>${pu(id)}</small></span>${fbtn('use_' + id, 'tiny', l8('drink'))}</div>`).join('');
  featScreen('🎒 ' + l8('bagT'), jarsHtml() + (ids.length ? `<div class="dlist">${rows}</div>` : (S.jars.length ? '' : `<div class="bigIco">🎒</div><p class="story">${l8('bagEmpty')}</p>`)));
  bindJars();
  for (const id of ids) on('use_' + id, () => {
    if (!(S.inv[id] > 0)) return;
    if (applyPotion(id) === false) { sfx.deny(); return; }
    S.inv[id]--; stat('drink'); sfx.fanfare(); haptic('medium'); toast(PICON[id] + ' ' + l8('used')); save(); openBag();
  });
}
function applyPotion(id) {
  const inc = baseIncome();
  if (id === 'growth') {
    const cap = growthCap(), list = SLOT_ALL.filter(i => { const c = S.board[i]; return c && c.k === 's' && c.l < cap; }).sort((a, b) => S.board[a].l - S.board[b].l).slice(0, 3);
    { let room = roomBig(); for (let k = 0; k < list.length; k++) if (S.board[list[k]].l === 0) { if (room > 0) room--; else list.splice(k--, 1); } }
    if (!list.length) { toast(lang === 'ru' ? `Нужны слаймы ниже «${NAMES[lang][cap]}» 🌱` : lang === 'es' ? `Necesitas slimes por debajo de «${NAMES[lang][cap]}» 🌱` : `Need slimes below «${NAMES[lang][cap]}» 🌱`); return false; }
    for (const i of list) { const [x, y] = cellXY(i); S.board[i] = mk('s', nextG(S.board[i].l), S.board[i].f); seeSlime(S.board[i].l, S.board[i].f); S.board[i].pop = 1; S.board[i].happy = 1; burst(x, y, S.board[i].l, 10); }
  }
  if (id === 'legend') S.legendT = Math.min(900, (S.legendT || 0) + 180);
  if (id === 'stardust') { const f = freeCells(snapG(Math.max(0, buyLvl()))); if (!f.length) { toast(lang === 'ru' ? 'Нет свободных грядок 🙈' : lang === 'es' ? 'No hay sitios libres 🙈' : 'No free plots 🙈'); return false; } for (const i of f.slice(0, 3)) { S.board[i] = mk('b', Math.max(0, buyLvl())); S.board[i].pop = 1; } }
  if (id === 'rainbow') giveSlime(Math.max(0, S.runMax - 4));
  if (id === 'time') S.coins += inc * 1200;
  if (id === 'luck') { S.wildT = Math.min(S.wildT, 3); S.ghostT = Math.min(S.ghostT, 8); }
  if (id === 'gold') S.coins += inc * 300;
  if (id === 'vigor') S.vigorT = Math.max(S.vigorT, 300);
  return true;
}
const growthCap = () => Math.max(1, S.runMax - 3);
/* --- greenhouse with copies & levels --- */
const decorLv = id => clamp(S.dlv[id] || 1, 1, 3);
const decorVal = d => d.v * (1 + .6 * (decorLv(d.id) - 1));
function addDecor(id) {
  const had = (S.dcnt[id] || 0) > 0;
  S.dcnt[id] = (S.dcnt[id] || 0) + 1;
  if (!S.decor.includes(id)) S.decor.push(id);
  return had;
}
function pullDecor() {
  let r = Math.random() * 100, rar = 0;
  for (let k = 0; k < 4; k++) { r -= RW[k]; if (r < 0) { rar = k; break; } }
  const pool = DECOR.filter(d => d.r === rar && !d.ev), d = pool[Math.floor(Math.random() * pool.length)];
  const dup = addDecor(d.id);
  return { d, dup };
}
function openGreenhouse(last) {
  const inv = S.decor.map(id => DECOR.find(x => x.id === id)).filter(Boolean).sort((a, b) => b.r - a.r);
  const slots = [0, 1, 2, 3].map(k => { const d = DECOR.find(x => x.id === S.placed[k]); return `<div class="dSlot${d ? ' on' : ''}" data-k="${k}">${d ? d.e : '+'}</div>`; }).join('');
  const res = last ? `<div class="pull">${last.d.e}</div><b class="rLbl${last.d.r}">${(RNAME[lang] || RNAME.en)[last.d.r]}: ${dn(last.d.id)}</b><div class="small">${last.dup ? l8('dupGot') : ft('newDecor')}</div>` : `<div class="bigIco">🌱</div>`;
  featScreen(ft('greenhouse'), `${res}<p class="story">${ft('ghText')}</p>
    ${fbtn('fPull', S.ess >= 10 ? '' : 'off', ft('pull'))}
    ${S.cd.seedAdDay !== today() ? fbtn('fPullAd', 'ad', VIDI + ft('pullAd')) : ''}
    <div class="small">${ft('placed')}</div><div class="decorSlots">${slots}</div>
    <div class="small">${ft('inventory')} · ${ft('tapToPlace')}</div>
    <div class="decorInv">${inv.map(d => {
      const lv = decorLv(d.id), n = S.dcnt[d.id] || 1, can = n >= 3 && lv < 3;
      return `<div class="dItem r${d.r}${S.placed.includes(d.id) ? ' placed' : ''}" data-id="${d.id}"><span>${d.e}</span>${dn(d.id)}<br><b>${l8('lv')}${lv}</b> · +${Math.round(decorVal(d) * 100)}% ${BNAME[lang][d.b]}<br><small>${n}/3 ${l8('copies')}</small>${can ? `<button class="upg" data-up="${d.id}">⬆ ${l8('upgrade')}</button>` : ''}</div>`;
    }).join('')}</div>`);
  on('fPull', () => { if (S.ess < 10) { toast(lang === 'ru' ? 'Нужно 10 💜' : lang === 'es' ? 'Necesitas 10 💜' : 'Need 10 💜'); return; } S.ess -= 10; const r = pullDecor(); sfx.fanfare(); save(); openGreenhouse(r); });
  on('fPullAd', async () => { const ok = await showRewarded(); if (ok) { S.cd.seedAdDay = today(); const r = pullDecor(); sfx.fanfare(); save(); openGreenhouse(r); } });
  document.querySelectorAll('.upg').forEach(el => el.addEventListener('click', e => {
    e.stopPropagation(); const id = el.dataset.up;
    if ((S.dcnt[id] || 0) < 3 || decorLv(id) >= 3) return;
    S.dcnt[id] -= 2; S.dlv[id] = decorLv(id) + 1; sfx.fanfare(); haptic('heavy'); save(); openGreenhouse();
  }));
  document.querySelectorAll('.dItem').forEach(el => el.addEventListener('click', () => {
    const id = el.dataset.id, k = S.placed.indexOf(id);
    if (k >= 0) S.placed[k] = null; else { const free = S.placed.indexOf(null); if (free >= 0) S.placed[free] = id; else S.placed[3] = id; }
    sfx.click(); save(); openGreenhouse();
  }));
  document.querySelectorAll('.dSlot').forEach(el => el.addEventListener('click', () => { const k = +el.dataset.k; if (S.placed[k]) { S.placed[k] = null; sfx.click(); save(); openGreenhouse(); } }));
}

function drawDecor() {
  if (S.restored <= 5) return;
  const bw = COLS * CELL + (COLS - 1) * GAP, bh = ROWS * CELL + (ROWS - 1) * GAP;
  const pos = [[24, 290], [376, 290], [24, 600], [376, 600]];
  ctx.globalAlpha = 1; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  S.placed.forEach((id, k) => {
    const d = DECOR.find(x => x.id === id); if (!d) return;
    const [x, y] = pos[k], bob = Math.sin(S.time * 2 + k) * 2;
    ctx.fillStyle = 'rgba(40,20,0,.25)'; ctx.beginPath(); ctx.ellipse(x, y + 14, 14, 4, 0, 0, TAU); ctx.fill();
    ctx.font = '30px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; ctx.fillStyle = '#000'; ctx.fillText(d.e, x, y + bob);
    const lv = decorLv(d.id); if (lv > 1) { ctx.font = '900 10px Nunito,"DejaVu Sans",sans-serif'; ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = '#5a3416'; ctx.lineWidth = 3; ctx.strokeText('★'.repeat(lv - 1), x, y + 22); ctx.fillText('★'.repeat(lv - 1), x, y + 22); }
  });
  ctx.textBaseline = 'alphabetic';
}
function shopPrice(k) { const inc = Math.max(5, baseIncome()); if (k === 'jar') return Math.round(Math.max(inc * 90, PRICE(buyLvl() + 2) * 1.5)); return Math.round(inc * { can: 20, fert: 120, net: 60, bag: 150 }[k]); }
const SHOP_MORE = {
  ru: { jar: 'В загон сразу прыгнет слайм на 2 уровня выше того, что продаётся по кнопке «Купить». Нужно свободное место.',
    can: 'Все слаймы мгновенно отдохнут: каждого снова можно погладить 5 раз подряд.', fert: 'Весь доход фермы ×1.5 на 10 минут. Можно покупать несколько раз — время складывается (до 1 часа).',
    net: 'Через пару секунд по загону пробежит дикий слайм. Успей нажать на него — он останется у тебя!', bag: '+5 эссенции 💜 для лаборатории бабушки и семян в теплице.' },
  en: { jar: 'A slime 2 levels above the «Buy» one appears on a free plot right away. Needs a free plot.',
    can: 'All slimes are instantly rested: you can pet each one 5 times again.', fert: 'All farm income ×1.5 for 10 minutes. Stacks when bought again (up to 1 hour).',
    net: 'In a couple of seconds a wild slime runs across the plots. Tap it in time — it stays with you!', bag: '+5 essence 💜 for Grandma\'s lab and greenhouse seeds.' },
};
function openShop() {
  const rows = ft('shop').map(([k, e, n, d]) => `<div class="drow col"><div class="rowTop"><span class="dTxt"><span style="font-size:1.1em">${e} ${n}</span><small>${d}</small></span>
    <button class="info" data-k="${k}">!</button>${fbtn('sh_' + k, 'tiny' + (S.coins < shopPrice(k) ? ' off' : ''), COIN_SVG + fmt(shopPrice(k)))}</div>
    <div class="more" id="more_${k}" hidden>${(SHOP_MORE[lang] || SHOP_MORE.en)[k]}</div></div>`).join('');
  featScreen(ft('barn'), `<div class="dlist">${rows}</div>`);
  document.querySelectorAll('.info').forEach(el => el.addEventListener('click', e => { e.stopPropagation(); sfx.click(); const m = $('more_' + el.dataset.k); m.hidden = !m.hidden; }));
  for (const [k] of ft('shop')) on('sh_' + k, () => {
    const p = shopPrice(k); if (S.coins < p) { toast(t('noMoney')); sfx.deny(); return; }
    if (k === 'jar' && !freeCells(snapG(Math.min(MAX, buyLvl() + 2))).length) { toast(ft('noRoom')); return; }
    spend(p);
    if (k === 'jar') giveSlime(buyLvl() + 2);
    if (k === 'can') S.board.forEach(c => { if (c && c.k === 's') { c.milk = MILK; c.milkT = 0; } });
    if (k === 'fert') S.fertT = Math.min(3600, (S.fertT || 0) + 600);
    if (k === 'net') S.wildT = Math.min(S.wildT, 2);
    if (k === 'bag') addEss(5);
    sfx.buy(); save(); openShop();
  });
}
/* ================= v11: fountain "splash" mini-game (whack-a-slime) ================= */
const SPOTS_IMG = [[78, 489], [104, 438], [296, 438], [322, 489], [113, 535], [287, 535], [200, 552]];
const SPOTS_OLD = [[100, 438], [158, 390], [242, 390], [300, 438], [138, 500], [262, 500], [200, 535]];
let SPOTS = SPOTS_OLD;
function updateSplash(g, dt) {
  g.t += dt; g.spawnT -= dt;
  const k = Math.min(1, g.t / g.dur);
  if (g.spawnT <= 0 && g.t < g.dur - .4) {
    g.spawnT = .62 - k * .27 + rand(-.06, .06);
    const free = SPOTS.map((p, i) => i).filter(i => !g.pops.some(p => p.i === i));
    if (free.length) {
      const i = free[Math.floor(Math.random() * free.length)], r = Math.random();
      const kind = r < .09 ? 'gold' : r < .2 ? 'bug' : 'slime';
      g.pops.push({ i, kind, t: 0, life: 1.15 - k * .4, l: kind === 'gold' ? 10 : Math.floor(rand(0, Math.min(10, S.maxLvl + 1))), hit: 0 });
    }
  }
  for (const p of g.pops) { p.t += dt; if (p.hit) p.hit += dt; }
  g.pops = g.pops.filter(p => p.hit ? p.hit < .35 : p.t < p.life);
  if (g.t >= g.dur) endGame();
}
function tapSplash(g, x, y) {
  let best = null, bd = 44;
  for (const p of g.pops) {
    if (p.hit) continue;
    const ph = p.t / p.life; if (ph < .08 || ph > .95) continue;
    const [sx, sy] = SPOTS[p.i], d = Math.hypot(x - sx, y - (sy - 24));
    if (d < bd) { bd = d; best = p; }
  }
  if (!best) return;
  best.hit = .001;
  const [sx, sy] = SPOTS[best.i];
  if (best.kind === 'bug') { g.score -= 3; sfx.splat(); haptic('heavy'); floatText(sx, sy - 50, '−3', { coin: false, c: '#ff6b6b', size: 22, any: true }); return; }
  g.n++; g.score += best.kind === 'gold' ? 5 : 1; burst(sx, sy - 20, best.l, best.kind === 'gold' ? 18 : 8, ['#bfe9ff', '#ffffff', '#7fd0ff']); sfx.tap(best.l, .6); haptic('light');
  floatText(sx, sy - 50, best.kind === 'gold' ? '+5' : '+1', { coin: false, c: best.kind === 'gold' ? '#ffe066' : '#fff', size: best.kind === 'gold' ? 22 : 17, any: true });
}
function drawSplash(g) {
  if (bgOk('fountain')) {
    SPOTS = SPOTS_IMG;
    ctx.drawImage(BGI.fountain, 0, 0, W, H);
    // gentle shimmer on the water
    ctx.save(); ctx.beginPath(); ctx.ellipse(200, 492, 186, 80, 0, 0, TAU); ctx.clip();
    ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.lineWidth = 2;
    for (let k = 0; k < 5; k++) { const rx = 40 + ((S.time * 20 + k * 30) % 150); ctx.globalAlpha = 1 - rx / 190; ctx.beginPath(); ctx.ellipse(200, 492, rx, rx * .43, 0, 0, TAU); ctx.stroke(); }
    ctx.restore();
    const list = g.pops.map(p => ({ y: SPOTS[p.i][1], f: () => drawPop(p) }));
    list.sort((a, b) => a.y - b.y).forEach(o => o.f());
    ctx.fillStyle = 'rgba(60,30,10,.55)'; rr(ctx, 12, 14, W - 24, 46, 16); ctx.fill();
    ctx.font = '900 20px Nunito,"DejaVu Sans",sans-serif'; ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.fillText(`⏱ ${Math.max(0, Math.ceil(g.dur - g.t))}`, 28, 45); ctx.textAlign = 'right'; ctx.fillText(`${ft('score')}: ${g.score}`, W - 28, 45);
    ctx.textAlign = 'left';
    return;
  }
  SPOTS = SPOTS_OLD;
  mgBackdrop(false);
  for (const [x, y, s] of [[35, 320, .9], [365, 315, .85], [40, 640, .75], [360, 650, .8]]) drawTree(x, y, s, S.time);
  for (const [x, y, c] of [[90, 620, '#ff6fa8'], [150, 650, '#ffd23f'], [250, 640, '#9b7bff'], [310, 610, '#ff6fa8'], [200, 680, '#ffffff']]) { ctx.fillStyle = c; for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.arc(x + Math.cos(k * 1.26) * 4, y + Math.sin(k * 1.26) * 4, 3, 0, TAU); ctx.fill(); } }
  const cx = 200, cy = 460;
  // stone rim
  ctx.fillStyle = 'rgba(20,60,10,.25)'; ctx.beginPath(); ctx.ellipse(cx, cy + 22, 182, 118, 0, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(cx, cy + 10, 178, 116, 0, 0, TAU); fillStroke(ctx, '#b8b2a8', 3);
  ctx.beginPath(); ctx.ellipse(cx, cy, 178, 112, 0, 0, TAU); fillStroke(ctx, '#ddd7cc', 3);
  for (let k = 0; k < 16; k++) { const a = k / 16 * TAU; ctx.strokeStyle = 'rgba(120,110,100,.35)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 160, cy + Math.sin(a) * 100); ctx.lineTo(cx + Math.cos(a) * 176, cy + Math.sin(a) * 110); ctx.stroke(); }
  // water
  const wg = ctx.createRadialGradient(cx, cy - 20, 20, cx, cy, 170); wg.addColorStop(0, '#7fd7ff'); wg.addColorStop(1, '#2f94e6');
  ctx.beginPath(); ctx.ellipse(cx, cy, 160, 98, 0, 0, TAU); ctx.fillStyle = wg; ctx.fill(); ctx.strokeStyle = '#2a78c0'; ctx.lineWidth = 2.5; ctx.stroke();
  ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, 158, 96, 0, 0, TAU); ctx.clip();
  ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2;
  for (let k = 0; k < 7; k++) { const rx = 30 + ((S.time * 22 + k * 23) % 140); ctx.globalAlpha = 1 - rx / 170; ctx.beginPath(); ctx.ellipse(cx, cy, rx, rx * .6, 0, 0, TAU); ctx.stroke(); }
  ctx.globalAlpha = 1; ctx.restore();
  // holes (darker water spots)
  for (const [sx, sy] of SPOTS) { ctx.fillStyle = 'rgba(20,80,150,.35)'; ctx.beginPath(); ctx.ellipse(sx, sy, 26, 9, 0, 0, TAU); ctx.fill(); }
  // central statue
  const drawStatue = () => {
    ctx.save(); ctx.translate(cx, cy - 6);
    rr(ctx, -10, -40, 20, 40, 4); fillStroke(ctx, '#ddd7cc', 2.5);
    ctx.beginPath(); ctx.ellipse(0, -40, 26, 8, 0, 0, TAU); fillStroke(ctx, '#ddd7cc', 2.5);
    drawSlime(ctx, 0, -62, 20, 10, { time: S.time, ly: .3 });
    ctx.strokeStyle = 'rgba(200,240,255,.9)'; ctx.lineWidth = 3;
    for (const sd of [-1, 1]) for (let k = 0; k < 2; k++) { const ph = (S.time * 1.2 + k * .5) % 1; ctx.globalAlpha = 1 - ph * .6; ctx.beginPath(); ctx.moveTo(sd * 10, -78); ctx.quadraticCurveTo(sd * (30 + k * 12), -110 + ph * 6, sd * (44 + k * 16), -42); ctx.stroke(); }
    ctx.globalAlpha = 1; ctx.restore();
  };
  // pops sorted by y (statue in the middle of the order)
  const list = g.pops.map(p => ({ y: SPOTS[p.i][1], f: () => drawPop(p) })); list.push({ y: cy - 6, f: drawStatue });
  list.sort((a, b) => a.y - b.y).forEach(o => o.f());
  ctx.fillStyle = 'rgba(60,30,10,.55)'; rr(ctx, 12, 14, W - 24, 46, 16); ctx.fill();
  ctx.font = '900 20px Nunito,"DejaVu Sans",sans-serif'; ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.fillText(`⏱ ${Math.max(0, Math.ceil(g.dur - g.t))}`, 28, 45); ctx.textAlign = 'right'; ctx.fillText(`${ft('score')}: ${g.score}`, W - 28, 45);
  ctx.textAlign = 'left';
}
function drawPop(p) {
  const [sx, sy] = SPOTS[p.i], ph = p.t / p.life;
  let h = ph < .2 ? ph / .2 : ph > .8 ? (1 - ph) / .2 : 1;
  if (p.hit) h = Math.max(0, 1 - p.hit / .25);
  h = Math.max(0, Math.min(1, h));
  const rise = 34 * (1 - Math.pow(1 - h, 3));
  ctx.save(); ctx.beginPath(); ctx.rect(sx - 50, sy - 120, 100, 120 + 2); ctx.clip();
  if (p.kind === 'gold') { ctx.fillStyle = 'rgba(255,230,100,.5)'; ctx.beginPath(); ctx.arc(sx, sy - rise + 4, 26 + Math.sin(S.time * 10) * 2, 0, TAU); ctx.fill(); }
  if (p.kind === 'bug') drawBug({ x: sx, y: sy - rise + 10, dir: 1, leg: S.time * 18, hit: 0, hp: 1, max: 1, state: 'walk' });
  else drawSlime(ctx, sx, sy - rise + 6, p.kind === 'gold' ? 22 : 19, p.l, { time: S.time, ly: .4, squash: p.hit ? .25 : 0 });
  ctx.restore();
  // water ring
  ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.ellipse(sx, sy, 22 + (1 - h) * 6, 7, 0, 0, TAU); ctx.stroke();
  if (ph < .25 || p.hit) { ctx.fillStyle = 'rgba(220,245,255,.9)'; for (let k = 0; k < 5; k++) { const a = -Math.PI * (k + .5) / 5, rr2 = 18 + (p.hit ? p.hit * 60 : ph * 50); ctx.beginPath(); ctx.arc(sx + Math.cos(a) * rr2, sy + Math.sin(a) * rr2 * .6, 2.5, 0, TAU); ctx.fill(); } }
}

/* --- mini-games (v8) --- */
function openGame(type) {
  const k = type === 'mill' ? 'mill' : 'fish', left = cdLeft(k);
  const title = type === 'mill' ? ft('windmill') : ft('pond');
  const txt = type === 'mill' ? (lang === 'ru' ? 'Слаймы разлетаются из мельницы во все стороны! Лови их 20 секунд. Золотые ×5. Листья и колоски ничего не дают, а за жука −3 очка!' : lang === 'es' ? '¡Los slimes salen volando del molino en todas direcciones! Atrápalos durante 20 segundos. Dorados ×5. Las hojas y espigas no dan nada, ¡un bicho resta 3 puntos!' : 'Slimes fly out of the windmill in all directions! Catch them for 20 seconds. Golden ×5. Leaves and wheat give nothing, a bug is −3 points!') : ft('fishText');
  featScreen(title, `<div class="bigIco">${type === 'mill' ? '🌬️' : '🎣'}</div><p class="story">${txt}</p>
    ${left ? `<p class="small">${ft('again')} ${tmr(S.cd[k])}</p>` + fbtn('fGameAd', 'ad', VIDI + ft('playAd')) : fbtn('fGame', 'big', ft('play'))}`);
  featLive = () => openGame(type);
  on('fGame', () => startGame(type));
  on('fGameAd', async () => { const ok = await showRewarded(); if (ok) startGame(type); });
}
const MG_HUB = [200, 381];
function startGame(type) {
  S.inside = null;
  if (dlg.on) { dlg.q.unshift({ emo: dlg.emo, text: dlg.full, note: dlg.note }); dlg.on = false; $('dialog').classList.remove('show'); }
  S.cd[type] = NOW() + (type === 'mill' ? 6 : type === 'splash' ? 7 : 8) * 60000;
  showScreen(null); gameplay(true);
  stage.classList.add('mgMode');
  S.mg = type === 'splash' ? { type, t: 0, dur: 20, score: 0, n: 0, pops: [], spawnT: .6 } : type === 'mill' ? { type, t: 0, dur: 20, score: 0, n: 0, items: [], spawnT: 0, birds: [0, 1, 2].map(i => ({ x: rand(-100, 400), y: rand(40, 140), v: rand(25, 45) })) }
    : { type, casts: 5, phase: 'ready', m: 0, dir: 1, speed: 1.1, zc: .5, zw: .18, t: 0, loot: { ess: 0, coins: 0, seeds: 0 }, msg: '', msgT: 0, caught: 0,
      flies: [0, 1, 2].map(i => ({ a: rand(0, 6), cx: rand(80, 320), cy: rand(380, 520) })) };
  save();
}
function endGame() {
  const g = S.mg; S.mg = null; stage.classList.remove('mgMode');
  setTimeout(() => { if (!dlg.on && dlg.q.length && !S.modal) nextLine(); }, 400);
  const inc = Math.max(5, baseIncome());
  let coins, ess, line;
  if (g.type === 'mill' || g.type === 'splash') { const sc = Math.max(0, g.score); coins = Math.round(inc * sc * 1.5); ess = 1 + Math.floor(sc / 4); line = `${ft('caught')}: ${g.n} · ${ft('score')}: ${sc}`; }
  else { coins = Math.round(g.loot.coins); ess = g.loot.ess; line = `${ft('caught')}: ${g.caught}/5${g.loot.seeds ? ` · 🌱×${g.loot.seeds}` : ''}${g.water ? ` · 💧×${g.water}` : ''}`; for (let k = 0; k < (g.water || 0); k++) addCaught(7); }
  S.coins += coins; addEss(ess); stat('mg'); if (g.type === 'mill') stat('mill');
  for (let k = 0; k < (g.loot && g.loot.seeds || 0); k++) pullDecor();
  sfx.fanfare(); save();
  featScreen(ft('result'), `<div class="bigIco">${g.type === 'fish' ? '🐟' : '🏆'}</div><p class="story">${line}</p>
    <div class="bigCoins">${COIN_SVG}${fmt(coins)}</div><div class="incLine">+${ess} 💜</div>${fbtn('fResX2', 'ad', VIDI + ft('x2'))}`);
  on('fResX2', async () => { const ok = await showRewarded(); if (ok) { S.coins += coins; addEss(ess); sfx.fanfare(); save(); } showScreen(null); });
  addXP(15); // after the result screen, so a level-up waits for its turn
}
function updateMg(dt) {
  const g = S.mg; if (!g) return;
  if (g.type === 'splash') { updateSplash(g, dt); return; }
  if (g.type === 'mill') {
    g.t += dt; g.spawnT -= dt;
    for (const b of g.birds) { b.x += b.v * dt; if (b.x > W + 30) { b.x = -30; b.y = rand(40, 140); } }
    if (g.spawnT <= 0 && g.t < g.dur - .5) {
      g.spawnT = rand(.28, .5);
      const r = Math.random(), kind = r < .08 ? 'gold' : r < .16 ? 'bug' : r < .3 ? 'junk' : 'slime';
      g.lastA = (g.lastA || 0) + rand(1.3, 4.9);
      const a = g.lastA, rad = rand(38, 66), sp = rand(80, 150);
      const sx = clamp(MG_HUB[0] + Math.cos(a) * rad, 30, W - 30), sy = clamp(MG_HUB[1] + Math.sin(a) * rad * .9, 110, H - 70);
      g.items.push({ kind, x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 90, l: kind === 'gold' ? 10 : Math.floor(rand(0, Math.min(10, S.maxLvl + 1))),
        r: kind === 'gold' ? 22 : 18, rot: 0, e: kind === 'junk' ? (Math.random() < .5 ? '🍂' : '🌾') : '', age: 0 });
    }
    for (const it of g.items) { it.age += dt; it.vy += 140 * dt; it.vx *= .995; it.x += it.vx * dt; it.y += it.vy * dt; it.rot += dt * 4; }
    g.items = g.items.filter(it => it.y < H + 40 && it.y > -60 && it.x > -50 && it.x < W + 50 && !it.dead);
    if (g.t >= g.dur) endGame();
  } else {
    g.t += dt; if (g.msgT > 0) g.msgT -= dt;
    for (const f of g.flies) f.a += dt * 1.5;
    if (g.phase === 'bar') { g.m += g.dir * g.speed * dt; if (g.m > 1) { g.m = 1; g.dir = -1; } if (g.m < 0) { g.m = 0; g.dir = 1; } }
    if (g.phase === 'wait') { g.wt -= dt; if (g.wt <= 0) { g.phase = 'bar'; g.m = 0; g.dir = 1; g.zc = rand(.25, .75); g.zw = Math.max(.08, .2 - (5 - g.casts) * .02); sfx.wild(); haptic('light'); } }
    if (g.phase === 'done') { g.wt -= dt; if (g.wt <= 0) endGame(); }
  }
}
function mgTap(x, y) {
  const g = S.mg;
  if (g.type === 'splash') { tapSplash(g, x, y); return; }
  if (g.type === 'mill') {
    for (const it of g.items) if (!it.dead && it.age > .3 && Math.hypot(x - it.x, y - it.y) < it.r + 14) {
      it.dead = true;
      if (it.kind === 'bug') { g.score -= 3; sfx.splat(); haptic('heavy'); floatText(it.x, it.y - 20, '−3', { coin: false, c: '#ff6b6b', size: 22, any: true }); return; }
      if (it.kind === 'junk') { sfx.nope(); floatText(it.x, it.y - 20, '0', { coin: false, c: '#ddd', size: 16, any: true }); return; }
      g.n++; g.score += it.kind === 'gold' ? 5 : 1; burst(it.x, it.y, it.l, it.kind === 'gold' ? 18 : 8); sfx.tap(it.l, .6); haptic('light');
      floatText(it.x, it.y - 20, it.kind === 'gold' ? '+5' : '+1', { coin: false, c: it.kind === 'gold' ? '#ffe066' : '#fff', size: it.kind === 'gold' ? 22 : 16, any: true });
      return;
    }
  } else {
    if (g.phase === 'ready') { g.phase = 'wait'; g.wt = rand(.8, 2); sfx.place(); return; }
    if (g.phase === 'bar') {
      const ok = Math.abs(g.m - g.zc) <= g.zw / 2;
      g.casts--;
      if (ok) {
        g.caught++;
        const r = Math.random();
        if (Math.random() < (S.fseen[7] < 0 && !g.water ? .35 : .12)) { g.water = (g.water || 0) + 1; g.msg = '💧 ' + fxt('waterGot'); facSfx(7, 0, .9); }
        else if (r < .08) { g.loot.ess += 20; g.msg = '🐠 +20 💜'; }
        else if (r < .2) { g.loot.seeds++; g.msg = '🌱 ' + (lang === 'ru' ? 'Семечко!' : lang === 'es' ? '¡Semilla!' : 'Seed!'); }
        else if (r < .6) { const n = 2 + Math.floor(Math.random() * 5); g.loot.ess += n; g.msg = `🐟 +${n} 💜`; }
        else { const c = Math.max(50, baseIncome() * 120); g.loot.coins += c; g.msg = `👢 +${fmt(c)}`; }
        sfx.fanfare(); burst(bgOk('pond') ? 172 : 200, bgOk('pond') ? 424 : 430, 5, 20); haptic('medium');
      } else { g.msg = ft('escaped'); sfx.nope(); }
      g.msgT = 1.4;
      if (g.casts <= 0) { g.phase = 'done'; g.wt = 1.5; } else g.phase = 'ready';
    }
  }
}
const EMOJI_F = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
const BGI = {}, LAZY = ['mill', 'pond', 'fountain', 'winter', 'desert', 'candy']; // big pictures nobody sees at the start: loaded when the farm opens
for (const k of ['farm', ...LAZY]) { const im = new Image(); if (k === 'farm') im.src = 'assets/bg_farm.webp'; BGI[k] = im; }
const lazyBg = k => { if (!BGI[k].src) BGI[k].src = `assets/bg_${k}.webp`; };
for (const k of ['sails', 'fence', 'pic_barn', 'pic_house', 'pic_windmill', 'pic_well', 'pic_greenhouse', 'pic_pond', 'pic_fountain']) { const im = new Image(); im.src = `assets/${k}.webp`; BGI[k] = im; }
const bgOk = k => { if (LAZY.includes(k)) lazyBg(k); return BGI[k] && BGI[k].complete && BGI[k].naturalWidth > 0; };
const SPW = { barn: 150, house: 170, windmill: 116, well: 96, greenhouse: 134, pond: 158, fountain: 124 };
for (const k in SPW) for (const v of ['', '_b']) {
  const im = new Image(); im.src = `assets/sp_${k}${v}.webp`; BGI['sp_' + k + v] = im;
  if (!v) im.onload = () => { const b = BUILDS.find(x => x.id === k); if (b) { b.w = SPW[k] * .9; b.h = SPW[k] * im.naturalHeight / im.naturalWidth * .92; } };
}
for (const k of ['chest', 'hammer', 'shop', 'gift', 'compass']) { const im = new Image(); im.src = `assets/ui/${k}.webp`; BGI['ui_' + k] = im; }
const sprOf = (id, broken) => { const k = 'sp_' + id + (broken ? '_b' : ''); return SPW[id] && bgOk(k) ? BGI[k] : null; };
function mgBackdrop(calm) {
  const sky = ctx.createLinearGradient(0, 0, 0, 300);
  sky.addColorStop(0, calm ? '#7cc8f5' : '#58b6f5'); sky.addColorStop(1, calm ? '#e3f6ff' : '#c4eeff');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#ffe680'; ctx.beginPath(); ctx.arc(330, 80, 24, 0, TAU); ctx.fill();
  for (const cl of S.clouds) drawCloud(cl.x, cl.y - 60, cl.s);
  ctx.fillStyle = '#b9e8a8'; ctx.beginPath(); ctx.moveTo(0, 230); ctx.bezierCurveTo(100, 180, 220, 210, 400, 190); ctx.lineTo(400, H); ctx.lineTo(0, H); ctx.fill();
  ctx.fillStyle = '#8fd97a'; ctx.beginPath(); ctx.moveTo(0, 265); ctx.bezierCurveTo(130, 235, 260, 280, 400, 250); ctx.lineTo(400, H); ctx.lineTo(0, H); ctx.fill();
  ctx.fillStyle = '#6fcf5b'; ctx.fillRect(0, 300, W, H - 300);
}
function drawMg() {
  const g = S.mg;
  if (g.type === 'splash') { drawSplash(g); return; }
  const hud = (a, b) => {
    ctx.fillStyle = 'rgba(60,30,10,.55)'; rr(ctx, 12, 14, W - 24, 46, 16); ctx.fill();
    ctx.font = '900 20px Nunito,"DejaVu Sans",sans-serif'; ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.fillText(a, 28, 45); ctx.textAlign = 'right'; ctx.fillText(b, W - 28, 45);
  };
  if (g.type === 'mill') {
    if (bgOk('mill')) {
      ctx.drawImage(BGI.mill, 0, 0, W, H);
      ctx.save(); ctx.translate(MG_HUB[0], MG_HUB[1]); ctx.globalAlpha = .35 + Math.sin(S.time * 3) * .1; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.setLineDash([6, 8]); ctx.beginPath(); ctx.ellipse(0, 0, 52, 46, 0, 0, TAU); ctx.stroke(); ctx.restore();
    } else {
    mgBackdrop(false);
    ctx.strokeStyle = '#3a2b40'; ctx.lineWidth = 2;
    for (const b of g.birds) { const f = Math.sin(S.time * 8 + b.x) * 4; ctx.beginPath(); ctx.moveTo(b.x - 8, b.y - f); ctx.quadraticCurveTo(b.x - 4, b.y - 6, b.x, b.y); ctx.quadraticCurveTo(b.x + 4, b.y - 6, b.x + 8, b.y - f); ctx.stroke(); }
    for (const [x, y, s] of [[40, 330, .9], [365, 320, .85], [80, 560, .7], [330, 600, .75]]) drawTree(x, y, s, S.time);
    ctx.fillStyle = '#e8cf98'; ctx.beginPath(); ctx.ellipse(200, 470, 120, 26, 0, 0, TAU); ctx.fill();
    for (const [x, y, c] of [[40, 650, '#ff6fa8'], [120, 680, '#ffd23f'], [270, 670, '#9b7bff'], [360, 690, '#ff6fa8'], [200, 700, '#ffffff']]) { ctx.fillStyle = c; for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.arc(x + Math.cos(k * 1.26) * 4, y + Math.sin(k * 1.26) * 4, 3, 0, TAU); ctx.fill(); } }
    ctx.save(); ctx.translate(0, 0); for (let k = 0; k < 9; k++) { const x = 8 + k * 48; rr(ctx, x, 600, 8, 40, 2); fillStroke(ctx, '#d9a066', 1.5); } rr(ctx, 0, 610, 400, 7, 2); fillStroke(ctx, '#e0b07a', 1.5); rr(ctx, 0, 626, 400, 7, 2); fillStroke(ctx, '#e0b07a', 1.5); ctx.restore();
    ctx.save(); ctx.translate(200, 470); ctx.scale(1.3, 1.3); BUILD_DRAW.windmill(ctx, false, S.time * 3); ctx.restore();
    }
    for (const it of g.items) {
      if (it.age < .3) { const k = it.age / .3; ctx.save(); ctx.globalAlpha = 1 - k; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(it.x, it.y, 10 + k * 26, 0, TAU); ctx.stroke(); ctx.restore(); ctx.save(); ctx.globalAlpha = .35 + k * .65; }
      if (it.kind === 'gold') { ctx.fillStyle = 'rgba(255,230,100,.5)'; ctx.beginPath(); ctx.arc(it.x, it.y, it.r + 8 + Math.sin(S.time * 10) * 2, 0, TAU); ctx.fill(); }
      if (it.kind === 'junk') { ctx.save(); ctx.translate(it.x, it.y); ctx.rotate(it.rot); ctx.font = `28px ${EMOJI_F}`; ctx.fillStyle = '#000'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(it.e, 0, 0); ctx.restore(); ctx.textBaseline = 'alphabetic'; }
      else if (it.kind === 'bug') drawBug({ x: it.x, y: it.y, dir: it.vx > 0 ? 1 : -1, leg: S.time * 18, hit: 0, hp: 1, max: 1, state: 'walk' });
      else drawSlime(ctx, it.x, it.y, it.r, it.l, { time: S.time, boing: true });
      if (it.age < .3) ctx.restore();
    }
    hud(`⏱ ${Math.max(0, Math.ceil(g.dur - g.t))}`, `${ft('score')}: ${g.score}`);
  } else {
    const pondImg = bgOk('pond');
    if (pondImg) ctx.drawImage(BGI.pond, 0, 0, W, H);
    else {
    mgBackdrop(true);
    for (const [x, y, s] of [[30, 300, .9], [370, 290, .9], [90, 280, .6], [320, 270, .55]]) drawTree(x, y, s, S.time);
    ctx.save(); ctx.translate(200, 520); ctx.scale(2.3, 2.6); BUILD_DRAW.pond(ctx, false, S.time); ctx.restore();
    ctx.strokeStyle = '#3f8a3a'; ctx.lineWidth = 3;
    for (const [x, y] of [[25, 470], [40, 480], [360, 470], [375, 485], [30, 560], [370, 560]]) { ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 4, y - 30, x + Math.sin(S.time + x) * 3, y - 55); ctx.stroke(); ctx.fillStyle = '#7a4a22'; ctx.beginPath(); ctx.ellipse(x + Math.sin(S.time + x) * 3, y - 55, 4, 10, 0, 0, TAU); ctx.fill(); }
    for (const f of g.flies) { const x = f.cx + Math.cos(f.a) * 40, y = f.cy + Math.sin(f.a * 2) * 15; ctx.fillStyle = 'rgba(180,230,255,.8)'; ctx.beginPath(); ctx.ellipse(x - 4, y - 2, 5, 2, -.4, 0, TAU); ctx.ellipse(x + 4, y - 2, 5, 2, .4, 0, TAU); ctx.fill(); ctx.fillStyle = '#3fb6ff'; ctx.fillRect(x - 1, y - 2, 2, 9); }
    ctx.font = `22px ${EMOJI_F}`; ctx.textAlign = 'center'; ctx.fillStyle = '#000'; ctx.fillText('🦆', 300 + Math.sin(S.time * .4) * 40, 470); ctx.fillText('🪷', 110, 545);
    }
    const bx0 = pondImg ? 172 : 200, by0 = pondImg ? 424 : 470;
    const by = by0 + Math.sin(S.time * 3) * 2 + (g.phase === 'bar' ? Math.sin(S.time * 25) * 4 : 0);
    if (pondImg) {
      ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 2; const rp = (S.time * .8) % 1; ctx.globalAlpha = 1 - rp; ctx.beginPath(); ctx.ellipse(bx0, by0 + 6, 10 + rp * 22, 3 + rp * 6, 0, 0, TAU); ctx.stroke(); ctx.globalAlpha = 1;
      ctx.strokeStyle = '#4a3020'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(174, 288); ctx.lineTo(bx0, by - 6); ctx.stroke();
    } else { ctx.strokeStyle = '#5a3416'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(60, 260); ctx.quadraticCurveTo(140, 330, 200, by); ctx.stroke(); }
    ctx.fillStyle = '#ff4a5e'; ctx.beginPath(); ctx.arc(bx0, by, 7, Math.PI, TAU); ctx.fill(); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(bx0, by, 7, 0, Math.PI); ctx.fill();
    ctx.strokeStyle = '#3a2010'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(bx0, by, 7, 0, TAU); ctx.stroke();
    hud(`🎣 ${g.casts}`, `${ft('caught')}: ${g.caught}`);
    ctx.textAlign = 'center';
    if (g.phase === 'ready' || g.phase === 'wait') {
      ctx.font = '900 18px Nunito,"DejaVu Sans",sans-serif'; ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(60,30,10,.8)'; ctx.lineJoin = 'round';
      const tx = g.phase === 'ready' ? (lang === 'ru' ? 'Нажми, чтобы закинуть' : lang === 'es' ? 'Toca para lanzar' : 'Tap to cast') : (lang === 'ru' ? 'Ждём поклёвку…' : lang === 'es' ? 'Esperando a que piquen…' : 'Waiting for a bite…');
      ctx.strokeText(tx, 200, 660); ctx.fillStyle = '#fff'; ctx.fillText(tx, 200, 660);
    }
    if (g.phase === 'bar') {
      const bx = 50, bw = 300, y = 640;
      ctx.fillStyle = 'rgba(60,30,10,.6)'; rr(ctx, bx - 6, y - 6, bw + 12, 32, 12); ctx.fill();
      ctx.fillStyle = '#e8d3a8'; rr(ctx, bx, y, bw, 20, 8); ctx.fill();
      ctx.fillStyle = '#3fbf4f'; rr(ctx, bx + (g.zc - g.zw / 2) * bw, y, g.zw * bw, 20, 6); ctx.fill();
      ctx.fillStyle = '#ff4a5e'; rr(ctx, bx + g.m * bw - 4, y - 8, 8, 36, 4); ctx.fill();
      ctx.font = '900 20px Nunito,"DejaVu Sans",sans-serif'; ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(60,30,10,.8)';
      ctx.strokeText(ft('tapToHook'), 200, 615); ctx.fillStyle = '#ffe066'; ctx.fillText(ft('tapToHook'), 200, 615);
    }
    if (g.msgT > 0) {
      ctx.font = '900 26px Nunito,"DejaVu Sans",sans-serif'; ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(60,30,10,.85)';
      ctx.strokeText(g.msg, 200, 560); ctx.fillStyle = '#fff'; ctx.fillText(g.msg, 200, 560);
    }
  }
  ctx.textAlign = 'left';
}

/* ================= v6: interiors ================= */
const INT = {
  windmill: { img: 'int_windmill', hs: [
    { x: 127, y: 314, e: '🎮', act: 'mill' }, { x: 58, y: 452, e: '✨', act: 'secret' }, { x: 250, y: 150, e: '⚙️', act: 'gears' } ] },
  barn: { img: 'int_barn', hs: [
    { x: 198, y: 344, e: '🛒', act: 'shop' }, { x: 204, y: 241, e: '✨', act: 'secret' } ] },
  house: { img: 'int_house', hs: [
    { x: 299, y: 405, e: '⚗️', act: 'lab' }, { x: 127, y: 379, e: '✨', act: 'secret' }, { x: 97, y: 448, e: '📖', act: 'recipes' }, { x: 70, y: 250, e: '🚪', act: 'room' } ] },
  room: { img: 'int_room', hs: [
    { x: 342, y: 293, e: '📖', act: 'tales' }, { x: 92, y: 241, e: '🐱', act: 'cat' }, { x: 226, y: 185, e: '🖼️', act: 'photo' }, { x: 350, y: 115, e: '✨', act: 'secret' }, { x: 40, y: 115, e: '⬅️', act: 'toHouse' } ] },
  greenhouse: { img: 'int_greenhouse', hs: [
    { x: 84, y: 388, e: '🌱', act: 'decor' }, { x: 299, y: 388, e: '✨', act: 'secret' }, { x: 352, y: 301, e: '🔔', act: 'bells' } ] },
};
const INT_TXT = {
  ru: {
    title: { windmill: 'Мельница', barn: 'Амбар', house: 'Лаборатория бабушки', room: 'Комната бабушки', greenhouse: 'Теплица' },
    hello: { windmill: 'Как тут уютно пахнет мукой! Жернов ещё работает — давай поиграем!', barn: 'Лавка фермера! Посмотри, сколько всего на прилавке.',
      house: 'Бабушкина лаборатория… Котёл до сих пор тёплый! А за дверью — её комната.', room: 'Здесь бабушка читала мне сказки. Книга на полке будто светится…',
      greenhouse: 'Сколько цветов! Здесь можно вырастить украшения для огорода.' },
    lbl: { mill: 'Играть', secret: 'Секрет', gears: 'Шестерни', shop: 'Лавка', lab: 'Котёл', recipes: 'Рецепты', room: 'Комната', tales: 'Сказки', cat: 'Мурзик', photo: 'Фото', toHouse: 'Назад', decor: 'Семена', bells: 'Колокольчики' },
    secretGot: ['Ой, тут монетки завалились!', 'Смотри, что я нашла!', 'Бабушкин тайник! Спасибо, бабуля!'], secretNone: 'Здесь пусто… Загляни завтра!',
    gears: 'Скрип-скрип! Шестерни крутятся, а значит, мельница жива.', cat: ['Мур-р-р! Мурзик рад тебя видеть.', 'Мурзик ловит солнечных зайчиков.', 'Мяу! Кажется, Мурзик голодный.'],
    photo: 'Это бабушка и дедушка у мельницы. Какие они тут молодые!', bells: 'Динь-динь! Волшебные колокольчики светятся ярче, когда рядом слаймы.',
    talesTitle: 'Сказки бабушки', locked: 'Почини ещё постройку, чтобы открыть главу',
  },
  en: {
    title: { windmill: 'Windmill', barn: 'Barn', house: 'Grandma\'s lab', room: 'Grandma\'s room', greenhouse: 'Greenhouse' },
    hello: { windmill: 'It smells of flour here! The millstone still works — let\'s play!', barn: 'The farmer\'s shop! Look at everything on the counter.',
      house: 'Grandma\'s lab… The cauldron is still warm! Her room is behind the door.', room: 'Grandma read me fairy tales here. The book on the shelf seems to glow…',
      greenhouse: 'So many flowers! You can grow garden decorations here.' },
    lbl: { mill: 'Play', secret: 'Secret', gears: 'Gears', shop: 'Shop', lab: 'Cauldron', recipes: 'Recipes', room: 'Room', tales: 'Tales', cat: 'Kitty', photo: 'Photo', toHouse: 'Back', decor: 'Seeds', bells: 'Bells' },
    secretGot: ['Oh, some coins fell in here!', 'Look what I found!', 'Grandma\'s stash! Thanks, Grandma!'], secretNone: 'Nothing here… Come back tomorrow!',
    gears: 'Creak-creak! The gears turn, so the windmill is alive.', cat: ['Purr! Kitty is happy to see you.', 'Kitty is chasing sunbeams.', 'Meow! Kitty seems hungry.'],
    photo: 'That\'s Grandma and Grandpa by the windmill. So young here!', bells: 'Ding-ding! The magic bells glow brighter near slimes.',
    talesTitle: 'Grandma\'s tales', locked: 'Repair another building to unlock the chapter',
  },
};
const TALES = {
  ru: [
    ['Ферма у реки', 'Когда-то давно на этом месте был пустой луг. Молодая девушка — твоя бабушка — нашла здесь крошечную розовую каплю. Капля моргнула и улыбнулась.'],
    ['Волшебный колодец', 'Дедушка выкопал колодец, и вода в нём оказалась непростой: слаймы, умывшись ею, становились веселее и росли быстрее.'],
    ['Первый амбар', 'Слаймов становилось всё больше. Бабушка с дедушкой построили амбар, чтобы малышам было где спать в дождливые ночи.'],
    ['Песня ветра', 'Дедушка говорил: «Ветер всегда возвращается». Он построил мельницу, и под её скрип слаймы засыпали быстрее всего.'],
    ['Лаборатория', 'Бабушка заметила: если смешать двух разных слаймов, получается что-то новое. Так появились её первые зелья и книга рецептов.'],
    ['Сад чудес', 'В теплице бабушка выращивала цветы, которые светились по ночам. Слаймы обожали спать среди них.'],
    ['Король Слайм', 'Однажды в пруду появился огромный золотой слайм в короне. Он сказал: «Где любят слаймов — там когда-нибудь родится Легенда».'],
    ['Легенда', 'Бабушка ждала Легенду всю жизнь. «Может, её вырастит моя внучка», — написала она на последней странице. Мила, это про тебя!'],
  ],
  en: [
    ['The farm by the river', 'Long ago this place was an empty meadow. A young girl — your grandma — found a tiny pink drop here. The drop blinked and smiled.'],
    ['The magic well', 'Grandpa dug a well, and its water was special: slimes washed in it became happier and grew faster.'],
    ['The first barn', 'There were more and more slimes. Grandma and Grandpa built a barn so the little ones could sleep on rainy nights.'],
    ['Song of the wind', 'Grandpa used to say: "The wind always comes back." He built the windmill, and slimes fell asleep fastest to its creaking.'],
    ['The lab', 'Grandma noticed that mixing two different slimes made something new. That\'s how her first potions and recipe book appeared.'],
    ['Garden of wonders', 'In the greenhouse Grandma grew flowers that glowed at night. Slimes loved sleeping among them.'],
    ['King Slime', 'One day a huge golden slime with a crown appeared in the pond. He said: "Where slimes are loved, a Legend will be born one day."'],
    ['The Legend', 'Grandma waited for the Legend all her life. "Maybe my granddaughter will raise it," she wrote on the last page. Mila, that\'s about you!'],
  ],
};
const it = () => INT_TXT[lang] || INT_TXT.en;
const pick = a => a[Math.floor(Math.random() * a.length)];
function intSay(text, emo) {
  $('intText').textContent = text;
  const im = EMO_IMG[emo || 'happy'];
  $('intMila').src = im && im.complete && im.naturalWidth ? im.src : 'assets/mila.webp';
  const b = $('intBubble'); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');
}
// v19: caught-only families — a caught slime always comes as a grade-1 baby (babies don't use paid places)
function addCaught(f) {
  const fr = freeCells(0);
  if (fr.length) { const i = fr[0]; S.board[i] = mk('s', 0, f); S.board[i].pop = 1; S.board[i].happy = 1; }
  else { S.jars.push([0, f]); toast(fxt('caughtJar')); }
  stat('catch'); seeSlime(0, f); uiCache = {}; save();
}
let dustTm = null;
function dustPeek(id) {
  clearTimeout(dustTm);
  const first = S.fseen[6] < 0; // the first visit always shows one, so players learn about it
  if (!S.intro || NOW() < (S.cd.dust || 0) || (!first && Math.random() > .45)) return;
  dustTm = setTimeout(() => {
    if (S.inside !== id || !$('intScr').classList.contains('show') || $('dustSl')) return;
    const b = document.createElement('button'); b.id = 'dustSl'; b.className = 'dustSl';
    b.style.left = rand(16, 80) + '%'; b.style.top = rand(32, 58) + '%';
    b.innerHTML = '<canvas></canvas>'; $('intSpots').appendChild(b);
    requestAnimationFrame(() => iconCanvas(b.querySelector('canvas'), 0, { f: 6 }));
    S.cd.dust = NOW() + rand(5, 9) * 60000; save();
    intSay(fxt('dustCome'), 'surprised'); facSfx(6, 0, .8);
    let gone = false;
    b.addEventListener('click', e => {
      e.stopPropagation(); unlockAudio(); if (gone) return; gone = true; clearTimeout(dustTm);
      b.classList.add('got'); haptic('medium'); sfx.fanfare(); intSay(fxt('dustGot'), 'happy');
      setTimeout(() => { b.remove(); addCaught(6); }, 450);
    });
    dustTm = setTimeout(() => { if (gone) return; gone = true; b.classList.add('run'); sfx.nope(); intSay(fxt('dustRun'), 'thinking'); setTimeout(() => b.remove(), 600); }, first ? 6000 : 3200);
  }, rand(1200, 3200));
}
function openInterior(id, quiet) {
  const I = INT[id]; S.inside = id;
  $('intImg').src = `assets/${I.img}.webp`;
  $('intTitle').textContent = it().title[id];
  const box = $('intSpots'); box.innerHTML = '';
  for (const h of I.hs) {
    if (h.act === 'secret' && S.cd['sec_' + id] === today()) continue;
    const b = document.createElement('button');
    b.className = 'hs' + (h.act === 'secret' ? ' sec' : '') + (h.act === 'toHouse' ? ' back' : '');
    b.style.left = (h.x / W * 100) + '%'; b.style.top = (h.y / H * 100) + '%';
    b.innerHTML = `<span>${h.e}</span><i>${it().lbl[h.act]}</i>`;
    b.addEventListener('click', e => { e.stopPropagation(); unlockAudio(); intAct(id, h.act); });
    box.appendChild(b);
  }
  if (!quiet) intSay(it().hello[id], id === 'room' ? 'thinking' : 'happy');
  showScreen('intScr');
  dustPeek(id);
}
function intAct(id, act) {
  sfx.click();
  if (act === 'mill') return openGame('mill');
  if (act === 'shop') return openShop();
  if (act === 'lab') return openLab();
  if (act === 'decor') return openGreenhouse();
  if (act === 'recipes') return openRecipes();
  if (act === 'room') return openInterior('room');
  if (act === 'toHouse') return openInterior('house');
  if (act === 'tales') return openTales();
  if (act === 'gears') { thump(70, .4, .4); tone(220, 180, .3, 'sawtooth', .05, .1); return intSay(it().gears, 'surprised'); }
  if (act === 'cat') { wob(700, 500, .35, 9, 60, 'triangle', .12); tone(500, 420, .25, 'sine', .08, .3); return intSay(pick(it().cat), 'happy'); }
  if (act === 'photo') return intSay(it().photo, 'thinking');
  if (act === 'bells') { [1568, 2093, 2637].forEach((f, i) => tone(f, f, .5, 'sine', .07, i * .12)); return intSay(it().bells, 'surprised'); }
  if (act === 'secret') {
    if (S.cd['sec_' + id] === today()) return intSay(it().secretNone, 'thinking');
    S.cd['sec_' + id] = today();
    const g = Math.max(100, baseIncome() * 150); S.coins += g;
    if (S.restored > 4) S.ess += 3;
    sfx.fanfare(); save();
    openInterior(id, true);
    intSay(`${pick(it().secretGot)} +${fmt(g)} 🪙${S.restored > 4 ? ' +3 💜' : ''}`, 'surprised');
  }
}
function openTales() {
  const tl = TALES[lang] || TALES.en;
  const html = tl.map(([h, txt], i) => i < Math.max(1, S.restored)
    ? `<div class="tale"><b>${i + 1}. ${h}</b><p>${txt}</p></div>`
    : `<div class="tale lock"><b>${i + 1}. ???</b><p>🔒 ${it().locked}</p></div>`).join('');
  featScreen(it().talesTitle, `<div class="tales">${html}</div>`);
}


/* ================= v7: New Year advent ================= */
const ADV_DECOR = { 7: 'snowman', 14: 'present', 21: 'santa', 31: 'xtree' };
function advDay() { const d = new Date(NOW()); return d.getMonth() === 11 ? d.getDate() : d.getMonth() === 0 && d.getDate() <= 10 ? 32 : 0; }
const advGot = () => { const y = nyYear(); if (!S.advent || (S.advent.y && S.advent.y !== y)) S.advent = {}; S.advent.y = y; return S.advent; }; // a new calendar every year
function adventReady() { const d = Math.min(31, advDay()); return EVENT_NY && d >= 1 && d <= 31 && advDay() <= 31 && !advGot()[d]; }
function advReward(day) {
  const inc = baseIncome();
  if (ADV_DECOR[day]) {
    const id = ADV_DECOR[day]; addDecor(id);
    if (day === 31) { S.ess += 50; S.coins += Math.max(5000, inc * 1800); }
    return `${DECOR.find(x => x.id === id).e} ${dn(id)}${day === 31 ? ' + 50 💜' : ''}`;
  }
  const k = day % 4;
  if (k === 1) { const g = Math.max(300, inc * 240); S.coins += g; return `🪙 +${fmt(g)}`; }
  if (k === 2) { S.ess += 8; return '💜 +8'; }
  if (k === 3) { const c = giveSlime(buyLvl() + 2); return `🟣 ${sn(c.l, c.f)}`; }
  S.boostT = Math.min(900, S.boostT + 600); return '⚡ x2 · 10:00';
}
function openAdvent(last) {
  const today = advDay(), ru = lang === 'ru';
  let cells = '';
  for (let d = 1; d <= 31; d++) {
    const got = advGot()[d], isT = d === today, past = d < today, special = ADV_DECOR[d];
    const cls = got ? 'got' : isT ? 'now' : past ? 'miss' : 'lock';
    const inner = got ? '✓' : special ? DECOR.find(x => x.id === special).e : isT ? '🎁' : past ? '📺' : '❄️';
    cells += `<div class="adv ${cls}" data-d="${d}"><b>${d}</b><span>${inner}</span></div>`;
  }
  featScreen(ru ? 'Новогодний календарь' : lang === 'es' ? 'Calendario de Adviento' : 'Advent calendar', `${last ? `<div class="pull" style="font-size:1.7em">${last}</div>` : '<div class="bigIco">🎄</div>'}
    <p class="story">${ru ? 'Открывай окошко каждый день до Нового года! В особые дни — новогодние украшения для огорода. Пропущенный день можно открыть за рекламу.' : lang === 'es' ? '¡Abre una ventanita cada día hasta Año Nuevo! Los días especiales dan decoraciones navideñas. Un día perdido se puede abrir con un anuncio.' : 'Open a window every day until New Year! Special days give holiday decorations. A missed day can be opened for an ad.'}</p>
    <div class="advGrid">${cells}</div>`);
  document.querySelectorAll('.adv').forEach(el => el.addEventListener('click', async () => {
    const d = +el.dataset.d; if (advGot()[d]) return;
    if (d === today) { advGot()[d] = 1; const r = advReward(d); sfx.fanfare(); save(); openAdvent(r); return; }
    if (d < today) { const ok = await showRewarded(); if (ok) { advGot()[d] = 1; const r = advReward(d); sfx.fanfare(); save(); openAdvent(r); } return; }
    sfx.deny(); toast(ru ? 'Ещё рано! ❄️' : lang === 'es' ? '¡Todavía es pronto! ❄️' : 'Too early! ❄️');
  }));
}

/* ---------- Input ---------- */
let drag = null;
function toWorld(e) { const r = stage.getBoundingClientRect(); return [(e.clientX - r.left) / scale, (e.clientY - r.top) / scale]; }
canvas.addEventListener('pointerdown', e => {
  unlockAudio();
  if (S.modal || dlg.on) return;
  const [x, y] = toWorld(e);
  if (S.mg) { mgTap(x, y); return; }
  if (drag && drag.id !== e.pointerId) {
    // second finger: instant pet, no dragging
    if (S.view === 'forest') { const fi = cellAt(x, y); if (fi >= 0 && fi < FCELLS && S.fboard[fi] && fi !== drag.from) fTap(fi); return; }
    if (S.view === 'board') { const i = cellAt(x, y); if (i >= 0 && i !== drag.from && unlocked(i) && S.board[i] && S.board[i].k === 's') tapSlime(i); }
    return;
  }
  if (S.view === 'forest') {
    const fi = cellAt(x, y); if (fi < 0 || fi >= FCELLS || !S.fboard[fi]) return;
    drag = { id: e.pointerId, forest: true, from: fi, l: S.fboard[fi].l, x, y, sx: x, sy: y, moved: false };
    try { canvas.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
    return;
  }
  if (S.view === 'farm') { farmPanDown(e, x, y); return; }
  if (S.ghost && Math.hypot(x - S.ghost.x, y - S.ghost.y) < 34) { catchGhost(); return; }
  if (tapFestHit(x, y)) return;
  if (S.wild && Math.hypot(x - S.wild.x, y - S.wild.y) < 34) { catchWild(); return; }
  const cb = PEN_CHIP;
  if (x > cb.x - 6 && x < cb.x + cb.w + 6 && y > cb.y - 8 && y < cb.y + cb.h + 8) { if (S.slots < NCELL) { sfx.click(); openSlot(); } return; }
  const i = cellAt(x, y);
  if (i < 0 || !S.board[i]) return;
  if (S.board[i].k === 'b') { openBox(i); return; }
  if (S.board[i].k === 'e') { tapEgg(i); return; }
  if (mfxOf(i)) return;
  drag = { id: e.pointerId, from: i, l: S.board[i].l, f: S.board[i].f, x, y, sx: x, sy: y, moved: false };
  try { canvas.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
});
canvas.addEventListener('pointermove', e => {
  if (CAM.pan) { farmPanMove(e, ...toWorld(e)); return; }
  if (!drag || drag.id !== e.pointerId) return;
  const [x, y] = toWorld(e); drag.x = x; drag.y = y;
  if (!drag.moved && Math.hypot(x - drag.sx, y - drag.sy) > 8) { drag.moved = true; sfx.pick(); }
});
function endDrag(e) {
  if (CAM.pan) { if (S.modal || dlg.on || S.view !== 'farm') CAM.pan = null; else farmPanUp(e, ...toWorld(e)); return; }
  if (!drag || drag.id !== e.pointerId) return;
  const d = drag; drag = null;
  if (d.forest) {
    if (!d.moved) { fTap(d.from); return; }
    const [fx, fy] = toWorld(e); let to = cellAt(fx, fy); const a = S.fboard[d.from]; if (!a) return;
    const okM = i => i >= 0 && i < FCELLS && i !== d.from && S.fboard[i] && S.fboard[i].l === a.l;
    if (!okM(to)) { let best = -1, bd = 58; for (let i = 0; i < FCELLS; i++) { if (!okM(i)) continue; const [cx, cy] = cellXY(i), dd = Math.hypot(cx - fx, cy - fy); if (dd < bd) { bd = dd; best = i; } } if (best >= 0) to = best; }
    if (to < 0 || to >= FCELLS || to === d.from) return;
    const b = S.fboard[to];
    if (!b) { S.fboard[to] = a; S.fboard[d.from] = null; a.pop = .5; sfx.place(); }
    else if (b.l === a.l) fMerge(d.from, to);
    else { S.fboard[to] = a; S.fboard[d.from] = b; a.pop = .5; b.pop = .5; sfx.place(); }
    save(); return;
  }
  if (!d.moved) { tapSlime(d.from); return; }
  const [x, y] = toWorld(e); let to = cellAt(x, y);
  const a = S.board[d.from];
  if (!a || a.k !== 's') return;
  if (Math.hypot(x - JAR.x, y - JAR.y) < JAR.r + 14) { toJar(d.from); return; }
  const okM = i => i >= 0 && i !== d.from && unlocked(i) && S.board[i] && S.board[i].k === 's' && S.board[i].l === a.l && (S.board[i].f | 0) === (a.f | 0);
  if (!okM(to)) { let best = -1, bd = 62; for (const i of SLOT_ALL) { if (!okM(i)) continue; const [cx, cy] = cellXY(i), dd = Math.hypot(cx - x, cy - y); if (dd < bd) { bd = dd; best = i; } } if (best >= 0) to = best; }
  if (okM(to)) { mergeInto(d.from, to); return; }
  // dropped on grass (or on a different slime): the slime moves there
  const gy = y + 6;
  if (S.bonus && !S.board[S.bonus.i] && Math.hypot(x - posOf(S.bonus.i).x, gy - posOf(S.bonus.i).y) < 50) {
    const bi = S.bonus.i, bp = posOf(bi); S.board[bi] = a; S.board[d.from] = null; a.pop = .5; penPlace(bi, bp.x, bp.y); sfx.place(); save(); return;
  }
  const p = posOf(d.from);
  if (to >= 0 && to !== d.from) { a.nope = .4; sfx.nope(); }
  else { penPlace(d.from, x, gy); a.pop = .5; sfx.place(); }
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', e => { CAM.pan = null; if (drag && drag.id === e.pointerId) drag = null; });
document.addEventListener('contextmenu', e => e.preventDefault());
// the page itself never moves, but long lists inside panels must scroll under the finger
document.addEventListener('touchmove', e => {
  const l = e.target.closest && e.target.closest('#bookGrid,.featBody,.dlist.scroll,.howList');
  if (!l || l.scrollHeight <= l.clientHeight + 1) { if (e.cancelable) e.preventDefault(); }
}, { passive: false });
document.addEventListener('visibilitychange', () => {
  AU.hidden = document.hidden; updateAudio();
  if (document.hidden) { S.lastSeen = NOW(); save(true); }
  else { resumeSync().then(() => { S.lastSeen = NOW(); }); }
});
window.addEventListener('pagehide', () => save(true));
window.addEventListener('resize', layout);

function bind(id, fn) { $(id).addEventListener('click', e => { e.stopPropagation(); unlockAudio(); fn(); }); }
bind('btnFac', () => { sfx.click(); openFacPick(); });
bind('btnBuy', () => { if (S.view === 'forest') fBuy(); else buy(); });
bind('quest', () => { sfx.click(); claimQuest(); });
async function switchView(target) {
  if (target === S.view) return;
  if (interReady() && S.stats.merge >= 3) {
    loader(true, target === 'farm' ? t('toFarm') : t('toSlimes'), true);
    gameplay(false);
    await new Promise(r => setTimeout(r, 500));
    await showInterstitial();
    loader(false); gameplay(!S.modal);
  }
  setView(target);
}
bind('btnView', () => { sfx.click(); switchView(S.view === 'board' ? 'farm' : S.view === 'farm' ? 'board' : 'farm'); });
bind('btnForest', () => { sfx.click(); enterForest(); });
bind('btnStart', () => { sfx.click(); S.intro = true; showScreen(null); save(); setTimeout(() => say(SY().intro), 300); });
bind('btnUnlockOk', () => { sfx.click(); showScreen(null); });
bind('btnOffOk', () => collectOffline(1));
bind('btnOffX2', async () => { const ok = await showRewarded(); collectOffline(ok ? 2 : 1); });
bind('btnBookClose', () => { sfx.click(); const f = bookFrom; bookFrom = null; if (f === 'setScr') renderSettings(); showScreen(f); });
bind('btnBuildClose', () => { sfx.click(); showScreen(null); });
bind('btnRepair', repair);
bind('btnLvlOk', () => { sfx.click(); claimLevel(1); });
bind('btnLvlX2', async () => { const ok = await showRewarded(); claimLevel(ok ? 2 : 1); });
bind('btnSound', () => { S.sound = !S.sound; updateAudio(); sfx.click(); save(); refreshUI(); });
let adOffer = null;
function offerAd(kind) {
  const g = Math.max(60, baseIncome() * 120);
  adOffer = { kind, g };
  $('adTitle').textContent = kind === 'boost' ? t('adBoostTitle') : t('adGiftTitle');
  $('adIco').textContent = kind === 'boost' ? '⚡' : '🎁';
  $('adText').textContent = kind === 'boost' ? t('adBoostText') : t('adGiftText').replace('{n}', fmt(g));
  showScreen('ad');
}
bind('btnBoost', () => { sfx.click(); if (S.boostT > 600) { toast('x2 ✓'); return; } offerAd('boost'); });
bind('btnGift', () => { sfx.click(); offerAd('gift'); });
bind('btnAdNo', () => { sfx.click(); adOffer = null; showScreen(null); });
bind('btnAdWatch', async () => {
  const o = adOffer; adOffer = null; showScreen(null);
  if (!o) return;
  const ok = await showRewarded();
  if (!ok) return;
  if (o.kind === 'boost') { S.boostT = Math.min(900, S.boostT + 180); toast(t('boostOn')); }
  else { S.coins += o.g; floatText(W / 2, 120, '+' + fmt(o.g), { size: 24, life: 1.4, any: true }); toast(t('giftGot')); }
  sfx.fanfare(); save();
});
// menu
let bookFrom = null;
function renderSettings() {
  $('setInvite').hidden = !S.canInvite;
  $('setMusic').textContent = `🎵 ${l8('music')}: ${S.music ? l8('on') : l8('off')}`;
  $('setSounds').textContent = `🔊 ${l8('sounds')}: ${S.sound ? l8('on') : l8('off')}`;
  $('setFx').textContent = `✨ ${l8('fx')}: ${S.fxLow ? l8('fxLo') : l8('fxHi')}`;
  $('setLang').textContent = `🌐 ${LANG_NAME[lang] || lang}`;
  $('setImport').hidden = !TESTV;
  $('setReset').hidden = !TESTV; resetArm = 0; $('setReset').textContent = lang === 'ru' ? '🔄 Начать с нуля' : lang === 'es' ? '🔄 Empezar de cero' : '🔄 Start from scratch';
}
bind('btnMenu', () => { sfx.click(); renderSettings(); showScreen('setScr'); });
bind('setMusic', () => { S.music = !S.music; save(); renderSettings(); sfx.click(); });
bind('setSounds', () => { S.sound = !S.sound; updateAudio(); save(); renderSettings(); sfx.click(); });
bind('setImport', () => {
  sfx.click();
  const pick = arr => arr.filter(Boolean).sort((a, b) => (b.ts || 0) - (a.ts || 0))[0];
  let loc = null; try { loc = JSON.parse(localStorage.getItem('slime_farm_v2') || 'null'); } catch (e) { /* ignore */ }
  const go = d => { if (!d || !applySave(d)) { toast(lang === 'ru' ? 'Основное сохранение не найдено' : lang === 'es' ? 'No se encontró la partida principal' : 'Main save not found'); return; } S.intro = true; save(true); toast(lang === 'ru' ? 'Копия загружена!' : lang === 'es' ? '¡Copia cargada!' : 'Copy loaded!'); setTimeout(() => location.reload(), 900); };
  if (TG.on && TG.w && TG.w.CloudStorage) TG.w.CloudStorage.getItem('save', (e, v) => { let c = null; try { c = v ? JSON.parse(v) : null; } catch (x) { /* ignore */ } go(pick([loc, c])); });
  else go(loc);
});
// test version only: wipe the test save (local + cloud) and start over
let resetArm = 0;
bind('setReset', async () => {
  sfx.click();
  if (!TESTV) return;
  if (Date.now() - resetArm > 4000) { resetArm = Date.now(); $('setReset').textContent = lang === 'ru' ? '⚠️ Точно? Нажми ещё раз' : lang === 'es' ? '⚠️ ¿Seguro? Pulsa otra vez' : '⚠️ Sure? Tap again'; return; }
  S.locked = true; // no more saves from this session
  try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  const wait = p => Promise.race([p, new Promise(r => setTimeout(r, 2500))]);
  try { if (TG.on && TG.w && TG.w.CloudStorage) await wait(new Promise(r => TG.w.CloudStorage.removeItem(SKEY, () => r()))); } catch (e) { /* ignore */ }
  try { if (VK.on) await wait(VK.b.send('VKWebAppStorageSet', { key: SKEY, value: '' })); } catch (e) { /* ignore */ }
  location.reload();
});
bind('setLang', () => { sfx.click(); setLang(LANGS[(LANGS.indexOf(lang) + 1) % LANGS.length]); });
bind('setFx', () => { S.fxLow = !S.fxLow; S.fxAuto = false; save(); layout(); renderSettings(); sfx.click(); });
bind('setBook', () => { sfx.click(); bookFrom = 'setScr'; renderBook(); showScreen('book'); });
bind('setAch', () => { sfx.click(); renderAch(); showScreen('achScr'); });
bind('setHow', () => { sfx.click(); showScreen('how'); });
bind('btnSetClose', () => { sfx.click(); showScreen(null); });
bind('btnBag', () => { sfx.click(); openBag(); });
bind('btnBagB', () => { sfx.click(); openBag(); });
bind('btnShopB', () => { sfx.click(); if (S.restored > 2) openShop(); else { sfx.deny(); toast((lang === 'ru' ? 'Магазин откроется в амбаре: почини ' : lang === 'es' ? 'La tienda se abre en el granero: repara el ' : 'The shop opens in the barn: repair the ') + bname(2)); } });
bind('btnInviteSide', () => $('btnInvite').click());
bind('setInvite', () => $('btnInvite').click());
bind('btnPlay', () => {
  sfx.click();
  if (!S.intro) { showScreen('intro'); return; }
  showScreen(null); checkOffline();
});
bind('btnMenuBook', () => { sfx.click(); bookFrom = 'menu'; renderBook(); showScreen('book'); });
bind('btnHow', () => { sfx.click(); showScreen('how'); });
bind('btnHowClose', () => { sfx.click(); renderSettings(); showScreen('setScr'); });
bind('btnMenuSound', () => { S.sound = !S.sound; updateAudio(); sfx.click(); save(); refreshUI(); });
bind('btnLock', () => { sfx.click(); unlockSession(); });
bind('btnFeatClose', () => { sfx.click(); if (S.featBack) { const f = S.featBack; S.featBack = null; if (f === 'book') renderBook(); showScreen(f); return; } if (S.inside) openInterior(S.inside, true); else showScreen(null); });
bind('btnIntBack', () => { sfx.click(); S.inside = null; showScreen(null); });
bind('btnAdvent', () => { sfx.click(); openAdvent(); });
bind('btnExp', () => { sfx.click(); openExpeditions(); });
bind('btnRebirth', () => { sfx.click(); openRebirth(); });
bind('btnUpg', () => { sfx.click(); openUpgrades(); });
bind('btnMergeAll', () => { const n = S.view === 'forest' ? fMergeAll() : mergeAll(); if (!n) sfx.deny(); });
bind('btnDaily', () => { sfx.click(); renderDaily(); showScreen('dailyScr'); });
bind('btnDailyClose', () => { sfx.click(); showScreen(null); });
bind('btnChest', () => { const d = S.daily; if (!d || d.chest || !d.got.every(Boolean)) return; d.chest = true; S.coins += dReward(4) * 2; addXP(40); sfx.fanfare(); save(); renderDaily(); });
bind('btnAch', () => { sfx.click(); renderAch(); showScreen('achScr'); });
bind('btnAchClose', () => { sfx.click(); renderSettings(); showScreen('setScr'); });
bind('btnGhostOk', () => { sfx.click(); showScreen(null); });
bind('btnSlotNo', () => { sfx.click(); showScreen(null); });
bind('btnSlotBuy', () => { const c = SLOTCOST(); if (S.coins < c) { toast(t('noMoney')); sfx.deny(); return; } spend(c); showScreen(null); unlockSlot(); });
bind('btnSlotAd', async () => { showScreen(null); const ok = await showRewarded(); if (ok) unlockSlot(); });
bind('btnInvite', async () => {
  sfx.click();
  /*@TG*/  if (TG.on) {
    const txt = lang === 'ru' ? `Играй со мной в Слаймо-ферму! 🟣 Вырасти слайма «${NAMES.ru[REF_LVL]}» — и мы оба получим подарок 🎁` : lang === 'es' ? `¡Juega conmigo a Granja de Slimes! 🟣 Cría a ${NAMES.es[REF_LVL]} y los dos recibiremos un regalo 🎁` : `Play Slime Farm with me! 🟣 Grow ${NAMES.en[REF_LVL]} and we both get a gift 🎁`;
    try { TG.w.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(tgRefLink()) + '&text=' + encodeURIComponent(txt)); } catch (e) { /* ignore */ }
    return;
  }
  /*@/TG*/
  if (!VK.on) return;
  const code = e => (e && e.error_data && (e.error_data.error_code || e.error_data.error_reason)) || '?';
  try { await VK.b.send('VKWebAppShowInviteBox'); return; } catch (e1) {
    if (e1 && e1.error_data && e1.error_data.error_code === 4) return; // user closed the box
    try { await VK.b.send('VKWebAppShare', { link: 'https://vk.com/app' + VK.appId }); } catch (e2) {
      if (e2 && e2.error_data && e2.error_data.error_code === 4) return;
      toast((lang === 'ru' ? 'Не удалось открыть приглашение (' : lang === 'es' ? 'No se pudo abrir la invitación (' : 'Could not open invite (') + code(e1) + '/' + code(e2) + ')');
    }
  }
});

/* ---------- Update ---------- */
for (let i = 0; i < 4; i++) S.clouds.push({ x: rand(0, W), y: rand(130, 175), s: rand(.5, .9), v: rand(4, 10) });
let saveT = 0, walkT = 0;
const cryRate = () => S.board.reduce((a, c) => a + (c && c.k === 's' && c.f === 2 ? (TIER(c.l) + 1) * .5 / 3600 : 0), 0);
function update(dt) {
  S.essF += cryRate() * dt; if (S.essF >= 1) { const n = Math.floor(S.essF); S.essF -= n; S.ess += n; }
  S.time += dt;
  if (S.boostT > 0) S.boostT = Math.max(0, S.boostT - dt);
  const mult = (S.boostT > 0 ? 2 : 1) * farmMult();
  if (S.view === 'board' && !S.mg) { updatePen(dt); updateMFX(dt); } else if (MFX.length) { MFX.forEach(m => { m.t = Math.max(m.t, MFX_T); }); updateMFX(0); }
  if (questHintT > 0) questHintT -= dt;
  if (S.modal !== 'intro') {
    S.board.forEach((c, i) => {
      if (!c || c.k !== 's') return;
      c.t += dt;
      if (c.t >= TICK) {
        c.t -= TICK;
        const g = INC(c.l) * TICK * mult * (onBonus(i, 'inc') ? 3 : 1);
        S.coins += g; c.bounce = Math.max(c.bounce, .6);
        if (S.view === 'board' && !S.mg && !(drag && drag.moved && drag.from === i)) {
          const [x, y] = cellXY(i);
          coinBurst(x, y - 10, S.fxLow ? 1 : 2, y + 34);
          floatText(x, y - slimeR(c.l) - 4, '+' + fmt(g), { size: 12 });
        }
      }
    });
    S.giftT -= dt;
    if (S.giftT <= 0) {
      S.giftT = rand(50, 70) / (1 + decorBoost('gift') + Math.min(1.5, .1 * facPow(6)));
      const f = freeCells(snapG(Math.max(0, buyLvl() - 2))), boxes = S.board.filter(c => c && c.k === 'b').length;
      if (f.length && boxes < 2) {
        const i = f[Math.floor(Math.random() * f.length)];
        S.board[i] = mk('b', Math.max(0, buyLvl() - 2));
        S.board[i].pop = 1;
      }
    }
  }
  for (const c of S.board) {
    if (!c) continue;
    c.pop = Math.max(0, c.pop - dt * 3);
    if (c.k === 'e') { c.hatch += dt; if (c.hatch >= EGG_T) { hatchEgg(S.board.indexOf(c)); continue; } }
    if (c.boing > 0) c.boing -= dt;
    if (c.nope > 0) c.nope -= dt;
    if (c.k === 's' && c.milk < MILK) { c.milkT += dt * (1 + decorBoost('milk') + Math.min(2, .1 * facPow(7))); if (c.milkT >= MILK_REFILL) { c.milkT = 0; c.milk++; } }
    c.bounce = Math.max(0, c.bounce - dt * 2.5);
    if (c.happy) c.happy = Math.max(0, c.happy - dt);
    if (c.tapT > 0) c.tapT -= dt;
    c.blinkT -= dt;
    if (c.blinkT < 0) { c.blink = Math.min(1, c.blink + dt * 12); if (c.blinkT < -.15) c.blinkT = rand(2, 5); }
    else c.blink = Math.max(0, c.blink - dt * 12);
    c.lookT -= dt;
    if (c.lookT < 0) { c.lookT = rand(1.5, 4); c.look = [rand(-1, 1), rand(-.5, 1)]; }
  }
  if (S.fxBuild >= 0) { S.fxT += dt; if (S.fxT > 1.2) S.fxBuild = -1; }
  { const d = S.coins - S.lastC; if (d > 0) { S.stats.earned += d; S.runEarned += d; } S.lastC = S.coins; }
  if (S.flash > 0) S.flash = Math.max(0, S.flash - dt * 1.5);
  updateEvents(dt);
  fUpdate(dt);
  if (S.fertT > 0) S.fertT = Math.max(0, S.fertT - dt);
  if (S.vigorT > 0) S.vigorT = Math.max(0, S.vigorT - dt);
  if (S.legendT > 0) S.legendT = Math.max(0, S.legendT - dt);
  updateMg(dt);
  achT -= dt; if (achT <= 0) { achT = 1; checkAch(); runTick(); expTick(); winterNews(); }
  if (S.view === 'farm') { walkT -= dt; if (walkT <= 0) { walkT = 5; refreshWalkers(); } updateWalkers(dt); camTick(dt); }
  for (const p of S.parts) {
    p.t += dt;
    if (p.coin) {
      p.vy += 900 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += dt * 9;
      if (p.y > p.floor && p.vy > 0) { p.y = p.floor; if (p.b < 2) { p.vy *= -.42; p.vx *= .6; p.b++; } else { p.vy = 0; p.vx *= .8; } }
    } else if (!p.ring) { p.vy += 800 * dt; p.x += p.vx * dt; p.y += p.vy * dt; }
  }
  S.parts = S.parts.filter(p => p.t < p.life);
  for (const x of S.texts) { x.t += dt; x.y -= 34 * dt; }
  S.texts = S.texts.filter(x => x.t < x.life);
  for (const cl of S.clouds) { cl.x += cl.v * dt; if (cl.x > W + 80) { cl.x = -80; cl.y = rand(130, 175); } }
  updateDialog(dt);
  S.shown += (S.coins - S.shown) * Math.min(1, dt * 8);
  if (Math.abs(S.coins - S.shown) < 1) S.shown = S.coins;
  saveT += dt;
  if (saveT > 5) { saveT = 0; if (!resP) S.lastSeen = NOW(); save(); }
}

/* ---------- Render ---------- */
function drawCloud(x, y, s) {
  ctx.fillStyle = 'rgba(255,255,255,.9)';
  ctx.beginPath();
  ctx.arc(x, y, 18 * s, 0, TAU); ctx.arc(x + 20 * s, y - 8 * s, 22 * s, 0, TAU);
  ctx.arc(x + 44 * s, y, 17 * s, 0, TAU); ctx.ellipse(x + 22 * s, y + 8 * s, 34 * s, 10 * s, 0, 0, TAU);
  ctx.fill();
}
function drawSky() {
  const sky = ctx.createLinearGradient(0, 0, 0, 260);
  sky.addColorStop(0, '#58b6f5'); sky.addColorStop(1, '#c4eeff');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.translate(352, 150);
  ctx.fillStyle = 'rgba(255,240,150,.35)'; ctx.rotate(S.time * .2);
  for (let i = 0; i < 10; i++) { ctx.rotate(TAU / 10); ctx.beginPath(); ctx.moveTo(-7, 24); ctx.lineTo(0, 50); ctx.lineTo(7, 24); ctx.fill(); }
  ctx.restore();
  ctx.fillStyle = '#ffe680'; ctx.beginPath(); ctx.arc(352, 150, 20, 0, TAU); ctx.fill();
  for (const cl of S.clouds) drawCloud(cl.x, cl.y, cl.s);
  ctx.fillStyle = '#9ee38a';
  ctx.beginPath(); ctx.moveTo(0, 200); ctx.bezierCurveTo(90, 150, 170, 175, 230, 188); ctx.bezierCurveTo(300, 200, 340, 160, 400, 172);
  ctx.lineTo(400, H); ctx.lineTo(0, H); ctx.fill();
}
function drawBoardScene() {
  if (bgOk('farm')) {
    ctx.drawImage(BGI.farm, 0, 120, W, 600);
    // soft edge between the drawn sky and the farm picture (visible on wide screens, where the top bar is not over it)
    const fe = ctx.createLinearGradient(0, 118, 0, 175); fe.addColorStop(0, 'rgba(141,209,250,1)'); fe.addColorStop(1, 'rgba(141,209,250,0)');
    ctx.fillStyle = fe; ctx.fillRect(0, 118, W, 57);
  }
  else { ctx.fillStyle = '#6fcf5b'; ctx.fillRect(0, 190, W, H - 190); }
  const g = ctx.createRadialGradient(200, 440, 60, 200, 440, 240); g.addColorStop(0, 'rgba(160,235,120,.5)'); g.addColorStop(1, 'rgba(160,235,120,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(200, 440, 220, 240, 0, 0, TAU); ctx.fill();
  if (bgOk('fence')) for (let k = 0; k < 4; k++) ctx.drawImage(BGI.fence, -40 + k * 111, 212, 145, 62);
  if (EVENT_NY) {
    const cols = ['#ff4a5e', '#ffd23f', '#3fb6ff', '#5fd36a', '#ff8fd8'];
    ctx.strokeStyle = '#2e5a2a'; ctx.lineWidth = 2; ctx.beginPath();
    for (let k = 0; k <= 14; k++) { const x = k * W / 14, y = 222 + (k % 2) * 7; k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.stroke();
    for (let k = 0; k <= 14; k++) {
      const x = k * W / 14, y = 227 + (k % 2) * 7, on = Math.floor(S.time * 2 + k) % 2;
      ctx.fillStyle = cols[k % 5]; ctx.globalAlpha = on ? 1 : .45;
      ctx.beginPath(); ctx.ellipse(x, y, 4, 5.5, 0, 0, TAU); ctx.fill();
      if (on) { ctx.globalAlpha = .3; ctx.beginPath(); ctx.arc(x, y, 9, 0, TAU); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  }
  for (const [x, y, sc] of [[16, 340, .8], [386, 480, .75]]) drawTree(x, y, sc, S.time);
  for (const [x, y, c] of [[30, 520, '#ff6fa8'], [372, 300, '#ffd23f'], [28, 270, '#9b7bff'], [372, 590, '#ff6fa8'], [24, 600, '#fff']]) { ctx.fillStyle = c; for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.arc(x + Math.cos(k * 1.26) * 4, y + Math.sin(k * 1.26) * 4, 3, 0, TAU); ctx.fill(); } }
  // bonus spot on the grass
  if (S.bonus) { const p = posOf(S.bonus.i); drawBonusCell(p.hx, p.hy + 14); }
  // matching slimes glow while dragging
  if (drag && drag.moved && !drag.forest) {
    const hov = penAt(drag.x, drag.y);
    for (const i of SLOT_ALL) {
      const c = S.board[i]; if (!c || c.k !== 's' || i === drag.from || c.l !== drag.l || (c.f | 0) !== (drag.f | 0)) continue;
      const p = posOf(i), r = penR(c);
      ctx.fillStyle = `rgba(255,236,120,${(i === hov ? .85 : .5) + .2 * Math.sin(S.time * 8)})`;
      ctx.beginPath(); ctx.ellipse(p.x, p.y + r * .8, r * 1.25, r * .5, 0, 0, TAU); ctx.fill();
    }
  }
  drawPenChip();
}
function drawPenChip() {
  const n = bigCount(), more = S.slots < NCELL, cb = PEN_CHIP;
  const txt = `${n}/${S.slots}`;
  ctx.font = '900 14px Nunito,"DejaVu Sans",sans-serif'; const tw = ctx.measureText(txt).width;
  cb.w = tw + (more ? 58 : 34);
  ctx.fillStyle = 'rgba(70,40,15,.62)'; rr(ctx, cb.x, cb.y, cb.w, cb.h, cb.h / 2); ctx.fill();
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  ctx.font = `14px ${EMOJI_F}`; ctx.fillStyle = '#000'; ctx.fillText('🐾', cb.x + 7, cb.y + cb.h / 2 + 1);
  ctx.font = '900 14px Nunito,"DejaVu Sans",sans-serif'; ctx.fillStyle = n >= S.slots ? '#ffb0a0' : '#fff'; ctx.fillText(txt, cb.x + 27, cb.y + cb.h / 2 + 1);
  if (more) {
    const bx = cb.x + cb.w - 15, by = cb.y + cb.h / 2, can = S.coins >= SLOTCOST();
    ctx.fillStyle = can ? '#3fbf4f' : '#ff9b1f'; ctx.beginPath(); ctx.arc(bx, by, 10, 0, TAU); ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillRect(bx - 5, by - 1.5, 10, 3); ctx.fillRect(bx - 1.5, by - 5, 3, 10);
  }
  ctx.textBaseline = 'alphabetic';
}
function drawBoard() {
  const order = SLOT_ALL.filter(i => S.board[i] && !(drag && drag.moved && drag.from === i)).sort((a, b) => posOf(a).y - posOf(b).y);
  const qk = S.quake > 0 ? S.quake * 14 : 0;
  if (qk) { ctx.save(); ctx.translate(Math.sin(S.time * 70) * qk, Math.cos(S.time * 83) * qk * .6); }
  drawMfxBridges();
  for (const i of order) {
    const c = S.board[i], p = posOf(i), pose = c.k === 's' ? actPose(c, p) : null, x = p.x, y = p.y - p.h - (pose ? pose[0] : 0);
    const s = 1 + Math.sin(c.pop * Math.PI) * .3;
    if (c.k === 'b') { drawBox(ctx, x, y, 56 * s, S.time + i); continue; }
    if (c.k === 'e') { drawEgg(ctx, x, y + 4, 30 * s, c, S.time + i); continue; }
    const r = slimeR(c.l) * .86 * s, air = p.h / 30;
    ctx.fillStyle = 'rgba(20,60,10,.24)'; ctx.beginPath(); ctx.ellipse(x, p.y + r * .9, r * .82 * (1 - air * .35), r * .2 * (1 - air * .35), 0, 0, TAU); ctx.fill();
    let sq = Math.sin(S.time * 2.5 + i * 1.3) * .025 + Math.sin(c.bounce * Math.PI * 2) * .12 * c.bounce;
    if (p.hop > 0) sq += p.hop < .15 ? .1 : -.06; else if (p.land > 0) sq += p.land * .5;
    if (pose) sq += pose[2];
    let lx = c.look[0], ly = c.look[1];
    if (p.hop > 0) { lx = p.dir * .6; ly = .1; }
    if (drag && drag.moved) { const dx = drag.x - x, dy = drag.y - y, d = Math.hypot(dx, dy) || 1; lx = dx / d; ly = dy / d; }
    const bo = c.boing > 0 ? Math.sin(c.boing / .28 * Math.PI) : 0, nx = c.nope > 0 ? Math.sin(c.nope * 40) * 3 : 0;
    const st = mfxStretch(i);
    if (pose && pose[1]) { ctx.save(); ctx.translate(x, y + r); ctx.rotate(pose[1]); ctx.translate(-x, -y - r); }
    if (st) { ctx.save(); ctx.translate(x, y); ctx.rotate(st.ang); ctx.scale(1 + st.s + st.wob, 1 - st.s * .55 - st.wob); ctx.rotate(-st.ang); ctx.translate(-x, -y); }
    drawSlime(ctx, x + nx, y - bo * 10, r * (1 + bo * .08), c.l, { squash: sq + bo * .18, blink: c.blink, happy: c.happy > 0, boing: c.boing > 0, tired: c.milk < 1 && c.boing <= 0, lx, ly, time: S.time, f: c.f, shadow: false });
    if (st) ctx.restore();
    if (pose && pose[1]) ctx.restore();
    if (pose) drawActFx(c, p, r);
    if (c.milk < MILK && p.hop <= 0) {
      const bw2 = 30, bx = x - bw2 / 2, by = p.y + r + 6;
      ctx.fillStyle = 'rgba(40,30,20,.35)'; rr(ctx, bx, by, bw2, 4, 2); ctx.fill();
      ctx.fillStyle = c.milk < 1 ? '#7fa0ff' : '#ffe066'; rr(ctx, bx, by, bw2 * Math.min(1, (c.milk + c.milkT / MILK_REFILL) / MILK), 4, 2); ctx.fill();
    }
  }
  if (qk) ctx.restore();
  if ((S.stats.merge < 2 || questHintT > 0) && !S.modal && !dlg.on && !(drag && drag.moved)) {
    const seen = {};
    let pair = null;
    // only a real pair: same grade AND same kind (a cute slime can't merge with a jolly one)
    if (S.view === 'board') S.board.forEach((c, i) => { if (!pair && c && c.k === 's' && unlocked(i) && !(c.l === 0 && !roomBig())) { const q = (c.f | 0) * 100 + c.l; if (seen[q] !== undefined) pair = [seen[q], i]; else seen[q] = i; } });
    if (pair) {
      const [ax, ay] = cellXY(pair[0]), [bx, by] = cellXY(pair[1]);
      const k = (S.time * .6) % 1, e = k < .7 ? k / .7 : 1;
      const hx = ax + (bx - ax) * e, hy = ay + (by - ay) * e;
      ctx.save(); ctx.globalAlpha = k < .85 ? 1 : (1 - k) / .15;
      ctx.translate(hx + 8, hy + 14); ctx.rotate(-.3);
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#5a3416'; ctx.lineWidth = 2.5;
      rr(ctx, -4, -16, 9, 22, 4.5); ctx.fill(); ctx.stroke();
      rr(ctx, -9, 0, 22, 20, 7); ctx.fill(); ctx.stroke();
      ctx.restore();
      ctx.font = '900 16px Nunito,"DejaVu Sans",sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 5; ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(60,30,10,.85)'; ctx.strokeText(t('drag'), W / 2, 300);
      ctx.fillStyle = '#fff'; ctx.fillText(t('drag'), W / 2, 300);
    }
  }
  const box = S.board.findIndex(c => c && c.k === 'b');
  if (box >= 0 && S.stats.merge >= 2 && (S.time % 6 < 2.5 || questHintT > 0)) {
    const [x, y] = cellXY(box);
    ctx.font = '900 13px Nunito,"DejaVu Sans",sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(60,30,10,.85)'; ctx.strokeText(t('tapBox'), x, y - 38);
    ctx.fillStyle = '#ffe066'; ctx.fillText(t('tapBox'), x, y - 38);
  }
}
function drawFx() {
  for (const p of S.parts) {
    const k = 1 - p.t / p.life;
    if (p.coin) {
      const a = p.t > p.life - .35 ? (p.life - p.t) / .35 : 1, sx = Math.abs(Math.cos(p.rot)) * .8 + .2;
      ctx.globalAlpha = Math.max(0, a); ctx.save(); ctx.translate(p.x, p.y); ctx.scale(sx, 1);
      ctx.fillStyle = '#ffc93c'; ctx.strokeStyle = '#b86e00'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(0, 0, p.r, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff3a0'; ctx.beginPath(); ctx.arc(-p.r * .3, -p.r * .3, p.r * .3, 0, TAU); ctx.fill();
      ctx.restore(); continue;
    }
    if (p.ring) { ctx.globalAlpha = k * .8; ctx.strokeStyle = p.c; ctx.lineWidth = 4 * k + 1; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1 + (1 - k) * 1.2), 0, TAU); ctx.stroke(); }
    else { ctx.globalAlpha = k; ctx.fillStyle = p.c; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, TAU); ctx.fill(); }
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  for (const x of S.texts) {
    if (x.view && x.view !== S.view) continue;
    const k = x.t / x.life;
    ctx.globalAlpha = k > .6 ? 1 - (k - .6) / .4 : 1;
    ctx.font = `900 ${x.size}px Nunito,"DejaVu Sans",sans-serif`;
    const tw = ctx.measureText(x.txt).width, cw = x.coin ? x.size * .9 : 0, sx = x.x - (tw + cw) / 2;
    if (x.coin) {
      ctx.fillStyle = '#ffc93c'; ctx.strokeStyle = '#b86e00'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(sx + cw * .4, x.y, x.size * .38, 0, TAU); ctx.fill(); ctx.stroke();
    }
    ctx.lineWidth = x.size * .22; ctx.strokeStyle = 'rgba(60,30,10,.8)'; ctx.lineJoin = 'round';
    ctx.strokeText(x.txt, sx + cw, x.y); ctx.fillStyle = x.c; ctx.fillText(x.txt, sx + cw, x.y);
  }
  ctx.globalAlpha = 1; ctx.textBaseline = 'alphabetic';
}
function drawSidePanel() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#58b6f5'); g.addColorStop(.35, '#c4eeff'); g.addColorStop(.36, '#9ee38a'); g.addColorStop(1, '#4fb046');
  ctx.fillStyle = g; ctx.fillRect(W, 0, WIDE_W - W, H);
  ctx.fillStyle = 'rgba(255,255,255,.85)';
  for (const [x, y, s2] of [[470, 60, .8], [640, 110, .6]]) drawCloud(x + Math.sin(S.time * .1) * 20, y, s2);
  ctx.fillStyle = 'rgba(60,30,10,.18)'; ctx.fillRect(W, 0, 6, H);
}
function render() {
  ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  if (WIDE) drawSidePanel();
  // wide screen: keep the game world inside its column (the fence and effects are a bit wider than the field)
  if (WIDE) { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); }
  drawSky();
  if (S.mg) drawMg();
  else if (S.view === 'farm') drawFarmMap();
  else if (S.view === 'forest') drawForest();
  else { drawBoardScene(); drawBoard(); drawDecor(); drawEvents(); }
  if (EVENT_NY && !S.mg) drawSnow();
  drawFx();
  if (WIDE) ctx.restore();
  if (S.mg) { /* no overlays */ }
  if (S.flash > 0) { ctx.fillStyle = `rgba(255,255,230,${S.flash})`; ctx.fillRect(0, 0, W, H); }
  if (!S.mg && S.view === 'board') drawGhostBadge();
  if (!S.mg && (S.view === 'board' || S.view === 'forest')) drawResRow();
  if (drag && drag.moved && !S.mg && !drag.forest && S.view === 'board') drawJar(Math.hypot(drag.x - JAR.x, drag.y - JAR.y) < JAR.r + 14);
  if (drag && drag.moved && !S.mg) drawSlime(ctx, drag.x, drag.y - 10, slimeR(drag.l) * 1.15, drag.l, { ly: 1, time: S.time, squash: -.05, forest: !!drag.forest, f: drag.f });
  if (S.modal === 'unlock') iconCanvas($('unlockHero'), S.unlockLvl, { f: S.unlockF });
  if (S.modal === 'level') { const [c, w, h] = prepCanvas($('chestHero')); if (bgOk('ui_chest')) { const im = BGI.ui_chest, sw = w * .82, sh = sw * im.naturalHeight / im.naturalWidth; c.drawImage(im, (w - sw) / 2, h * .55 - sh / 2 + Math.sin(S.time * 3) * 3, sw, sh); } else drawChest(c, w / 2, h * .62, w * .55, S.time); }
  if (S.modal === 'build' && buildSel >= 0) {
    const [c, w, h] = prepCanvas($('buildHero')), b = BUILDS[buildSel];
    const sc = Math.min(w / (b.w + 40), h / (b.h + 40));
    c.save(); c.translate(w / 2, h * .5 + b.h * sc * .5); c.scale(sc, sc);
    BUILD_DRAW[b.id](c, false, S.time); c.restore();
  }
}

/* ---------- Loop ---------- */
let last = performance.now(), acc = 0;
let perfT = 0, perfN = 0, perfSum = 0;
function frame(now) {
  const fdt = (now - last) / 1000;
  if (!S.fxLow && !document.hidden && fdt < .5) { perfSum += fdt; perfN++; perfT += fdt; if (perfT > 8) { if (perfSum / perfN > 1 / 24) { S.fxLow = true; const n = S.flags.fxN = (S.flags.fxN | 0) + 1; S.fxAuto = n < 3; /* one slow moment is not a slow phone: remembered from the third time */ save(); layout(); if (n === 1) toast(l8('lowFx')); } perfT = 0; perfN = 0; perfSum = 0; } }
  acc += Math.min(.1, fdt); last = now;
  requestAnimationFrame(frame); // first: one broken frame must not freeze the whole game
  while (acc >= 1 / 60) { acc -= 1 / 60; update(1 / 60); }
  refreshUI(false); // once per frame is enough
  render();
}

const ES = {"NAMES":["Gotita","Burbujita","Gominola","Gelatina","Mentita","Azulito","Arándano","Violeta","Fresita","Malvavisco","Rey Slime","Escarchita","Esmeralda","Chispita","Astrónomo","Lunita","Solecito","Arcoíris","Cosmo","Leyenda"],"LORE":["La primerísima gota de la granja. ¡Siempre tiene hambre!","Le encanta reventar burbujas y reírse.","Huele a naranja. ¡No te lo comas!","Tiembla de alegría al ver monedas.","Fresco como una mañana en la granja.","Sueña con ver el mar algún día.","Recoge bayas a escondidas de los arbustos del vecino.","Canta canciones por la noche. Un poco desafinado.","El slime más dulce de la zona.","Suave como una nube. Le encantan los abrazos.","Lleva la corona de la abuela. ¡Muy importante!","Llegó de las montañas del norte. Frío pero amable.","Brilla tanto que los vecinos usan gafas de sol.","¡Qué carácter! En invierno calienta toda la granja.","Conoce cada estrella por su nombre.","Se queda despierto toda la noche y brilla en la oscuridad.","Con él siempre es verano en la granja.","Dicen que concede deseos.","Llegó volando desde una galaxia lejana. Echa de menos su hogar.","El slime legendario de los cuentos de la abuela. ¡Lograste lo imposible!"],"SAY":{"mila":"Mila","note":"Nota de la abuela","intro":[["surprised","Vaya… ¡la granja de la abuela está hecha un desastre!"],["happy","Pero mira: ¡slimes! ¡Qué monos!"],["thinking","La abuela escribió que dos slimes iguales se fusionan y crecen. ¡Probemos!"]],"firstMerge":[["surprised","¡Ha crecido! ¡Y da monedas!"],["happy","Compra slimes con el botón «Comprar» y fusiónalos. ¡Arriba te iré dejando tareas!"]],"firstRepair":[["thinking","La valla está rota del todo… ¡Pulsa «Granja» abajo y arréglala!"]],"repaired":["¡Bien! La valla está como nueva. ¡Ahora los slimes no se escaparán!","¡Agua! A los slimes les encanta bañarse.","¡El granero está listo! Aquí dormirán los slimes.","¡El molino gira! Igual que cuando era pequeña.","La casa de la abuela… Me siento niña otra vez.","¡Un invernadero! Cultivaremos las bayas más ricas para los slimes.","¡El estanque ha revivido! ¡Mira, nenúfares!","Una fuente con el Rey Slime… ¡Abuela, estarías orgullosa!"],"notes":["\"A los slimes les encanta que los acaricien. Acarícialos y te darán una moneda.\"","\"En el pozo vive un eco. Grita tu deseo y se hará realidad.\"","\"Los slimes más raros aparecen para quien nunca se rinde.\"","\"Tu abuelo construyó el molino. Decía: el viento siempre vuelve.\"","\"Bajo la tabla del suelo del dormitorio está mi libro de cuentos. Lee sobre el Slime Legendario.\"","\"Los slimes crecen más rápido cerca de las flores.\"","\"En este estanque conocí al Rey Slime.\"","\"Si lees esto, la granja vuelve a estar viva. Ahora es tuya. ¡Cría a la Leyenda!\""],"legend":[["surprised","¡Es… el Slime Legendario! ¡Existe de verdad!"],["happy","¡Gracias! Sin ti no lo habría logrado. ¡La abuela estaría feliz!"]]},"TEXT":{"perSec":"por seg","buy":"Comprar","start":"¡Vamos!","level":"Nivel","farm":"Granja","slimes":"Slimes","shopB":"Tienda","bagB":"Mochila","letterTitle":"¡Mi querida Mila!","letterText":"Te dejo mi granja mágica. Lleva mucho tiempo abandonada, pero los slimes aún viven allí y te esperan. Fusiónalos y crecerán. Arregla la granja y volverá a la vida. Y si te esfuerzas de verdad, conocerás al Slime Legendario de mis cuentos.","letterSign":"¡Te quiero! Tu abuela","newSlime":"¡Nuevo slime!","great":"¡Hurra!","welcomeBack":"¡Bienvenida de nuevo!","offlineText":"Mientras no estabas, tus slimes ganaron:","collect":"Recoger","collectX2":"Recoger x2","slimepedia":"Slimepedia","close":"Cerrar","full":"¡No hay sitio! Fusiona slimes","noMoney":"No hay suficientes monedas","drag":"¡Arrástralo a su gemelo!","boostOn":"¡Ingresos x2!","giftGot":"¡Regalo!","tapBox":"¡Abre el regalo!","afterRepair":"Tras la reparación:","repair":"Reparar","repaired":"Reparado ✓","first":"Primero repara:","bonus":"+10% de ingresos","levelUp":"¡Subes de nivel!","claim":"¡Recoger!","q_fmerge":"Fusiona slimes del bosque 🌲 (el camino a la izquierda de la granja)","q_exp":"Envía slimes de expedición 🧭","q_expdone":"Recoge los hallazgos de la expedición 🧭","q_mg":"Juega un minijuego en el molino o el estanque","q_mill":"Juega el minijuego del molino 🌾","q_brew":"Prepara una poción en el laboratorio de la abuela","q_drink":"Bebe una poción de la mochila 🎒","q_bup":"Mejora un edificio 🔨","q_rebirth":"Envía la granja al «Jardín de estrellas» 🌟","q_merge":"Fusiona slimes","q_buy":"Compra slimes","q_tap":"Acaricia slimes (tócalos)","q_gift":"Abre regalos","q_level":"Consigue: ","q_restore":"Repara: ","tapToRepair":"¡Repara!","bugCome":"¡Un bicho ataca a un slime! ¡Toca el bicho!","bugSplit":"¡El bicho partió un slime! Vuelve a fusionarlo","bugDead":"¡Bicho derrotado!","bugStole":"¡El bicho robó monedas!","fatCome":"¡Un slime gordo! ¡Reviéntalo!","fatPop":"¡Salieron slimes pequeñitos!","tumCome":"¡Una planta rodadora! ¡Toca sin parar!","tapTap":"¡Toca!","forestBtn":"Bosque de slimes","setTitle":"Ajustes","toFarmBtn":"A la granja","lockTitle":"La granja está abierta en otro sitio","lockText":"Parece que el juego está abierto en otra ventana o dispositivo. Para no perder el progreso, continúa aquí: cargaremos la última partida.","lockBtn":"Jugar aquí","d_bug":"Derrota bichos","d_fat":"Revienta un slime gordo","a_stars":"Guardián de estrellas","ad_stars":"Reúne estrellas: {n}","a_bug":"Cazabichos","a_fat":"Revientagordos","ad_bug":"Derrota bichos: {n}","ad_fat":"Revienta slimes gordos: {n}","starMerge":"¡Dos Leyendas se convirtieron en una estrella! +1 ⭐","starSay":"¡Dos Leyendas se convirtieron en una estrella! Las estrellas aumentan los ingresos de la granja para siempre.","rbTitle":"Jardín de estrellas","rbText":"Envía a los slimes al cuento de la abuela: ¡vuelven convertidos en estrellas! La granja empieza de nuevo, pero las estrellas aumentan los ingresos para siempre.","rbNow":"Estrellas ahora","rbInc":"ingresos","rbAfter":"pasará a","rbGo":"Enviar al cuento","rbNeed":"El renacimiento se desbloquea al conseguir el slime","rbKeep":"Se conservan: estrellas, edificios y sus niveles, decoración, esencia, pociones, colección, logros y nivel del jugador, y los slimes atrapados (pasan a la bolsa)","rbReset":"Se reinician: las monedas y los slimes normales (en el corral, en frascos y de viaje)","rbSay":"¡Una nueva primavera en la granja! Ya tenemos {n} ⭐: ¡ahora todo crecerá más rápido!","upTitle":"Mejoras de edificios","upText":"Cada nivel de edificio da +5% de ingresos. Las mejoras tardan un tiempo, de una en una.","upLv":"nv.","upMin":"min","upPer":"por nivel","upMax":"Nivel máximo","upBusy":"Espera a que termine la mejora actual","upDone":"mejorado a nv.","upNone":"Primero repara edificios","mergeAll":"Fusionar","tiredHint":"¡Este slime está cansado! Acaricia a los demás mientras descansa","slotOrder":"Primero desbloquea el sitio de al lado","slotTitle":"Más espacio","slotText":"Amplía el corral: ¡un sitio más para un slime crecido! (Los bebés de grado 1 y los huevos no ocupan sitio.)","slotAd":"Desbloquear con un anuncio","needSlime":"Necesita el slime:","wildCome":"¡Un slime salvaje en el corral! ¡Atrápalo!","wildGot":"¡Slime salvaje atrapado!","catchMe":"¡Atrápame!","ghostTitle":"¡Slime transparente!","ghostText":"¡Atrapaste un raro slime transparente! Vive en la granja un día entero y da +25% de ingresos.","dailyTitle":"Tareas diarias","dailySub":"Se renuevan cada día","dChest":"Cofre","d_merge":"Fusiona slimes","d_tap":"Acaricia slimes","d_buy":"Compra slimes","d_gift":"Abre regalos","d_wild":"Atrapa un slime salvaje","d_ghost":"Atrapa un slime transparente","achTitle":"Logros","a_earned":"Ricachón","a_merge":"Maestro de fusiones","a_tap":"Mejor amigo","a_collect":"Coleccionista","a_build":"Manitas","a_wild":"Cazador","a_ghost":"Cazafantasmas","a_level":"Granjero experto","a_gift":"Abrerregalos","a_slots":"Hortelano","ad_earned":"Gana {n} monedas","ad_merge":"Fusiona slimes {n} veces","ad_tap":"Acaricia slimes {n} veces","ad_collect":"Descubre {n} tipos de slime","ad_build":"Repara edificios: {n}","ad_wild":"Atrapa slimes salvajes: {n}","ad_ghost":"Atrapa slimes transparentes: {n}","ad_level":"Alcanza el nivel {n}","ad_gift":"Abre regalos: {n}","ad_slots":"Desbloquea sitios: {n}","titleA":"GRANJA","titleB":"SLIME","play":"JUGAR","howTo":"Cómo jugar","invite":"Invitar amigos","toStory":"A historias","toFriend":"Enviar","farmStory":"Granja a historias","channelBtn":"Canal del juego: +1 poción","understood":"¡Entendido!","soundOn":"Sonido: sí","soundOff":"Sonido: no","watchAd":"Ver anuncio","noThanks":"No, gracias","adBoostTitle":"Ingresos x2","adBoostText":"¡Mira un anuncio corto y todos los slimes ganarán el doble durante 3 minutos!","adGiftTitle":"Regalo","adGiftText":"¡Mira un anuncio corto y recibe un regalo: {n} monedas!","toFarm":"Vamos a la granja…","toSlimes":"Vamos con los slimes…","how":["Pulsa «Comprar» para conseguir un slime nuevo.","Arrastra un slime sobre otro igual: se fusionan en un slime nuevo y más raro.","Los slimes ganan monedas solos, incluso cuando no estás (hasta 4 horas).","Toca a los slimes para conseguir monedas. ¿Cansado? ¡Acaricia a los demás mientras descansa!","El botón «Fusionar» fusiona todas las parejas a la vez.","¡Atrapa los slimes salvajes y transparentes que a veces cruzan el corral!","«Comprar» te da un huevo: tócalo para que eclosione antes. ¡Los hay raros!","¡Toca a los bichos antes de que partan a un slime, revienta slimes gordos y plantas rodadoras!","Los círculos brillantes en la hierba dan por un tiempo ×3 de ingresos o toques ilimitados. ¡Arrastra un slime allí!","Prepara pociones con esencia 💜 en el laboratorio de la abuela: van a la mochila 🎒 para beberlas luego.","Las decoraciones repetidas se acumulan: 3 copias mejoran la decoración al siguiente nivel.","Tras Malvavisco se abre el Bosque de slimes 🌲 (el camino a la izquierda de la granja): los slimes del bosque cuestan monedas y dan esencia 💜.","Expediciones (el poste del camino en la granja): envía un slime al prado, al bosque o a las montañas y volverá con monedas, esencia, semillas y pociones.","Dos Leyendas dan una estrella ⭐. Tras conseguir la Leyenda puedes enviar la granja al «Jardín de estrellas»: empezar de nuevo con estrellas, un bonus permanente de ingresos.","En la granja, el banco de trabajo mejora los edificios reparados: +5% de ingresos por nivel.","Abre las cajas de regalo que aparecen en el corral.","Completa las tareas de arriba y recoge las recompensas.","Botón «Granja»: repara los edificios de la abuela, cada uno da +10% de ingresos.","¡Reúne todos los slimes en la Slimepedia y consigue el Legendario!"]},"STORY":[["happy","¡Funcionó! La abuela escribió que los primeros slimes siempre son los más graciosos."],["thinking","Más slimes, más diversión. ¿Qué haría la abuela con ellos todo el día?"],{"note":true,"text":"\"Mila, empieza por la valla. Sin ella los slimes se escapan a casa del vecino Fiódor: refunfuña, pero les da de comer a escondidas.\""},["surprised","¿¡El vecino Fiódor!? Tengo que visitarlo… cuando me ocupe de esta pandilla."],["happy","¡Regalos! A la abuela le encantaba esconderlos por toda la granja."],["thinking","La abuela escribió sobre expediciones: los slimes se van de viaje y traen hallazgos. ¡Mandemos a alguien al prado!"],{"note":true,"text":"\"El abuelo cavó el pozo. Decía que en el fondo vive un eco que recuerda cada deseo.\""},["happy","¡Quince fusiones! Los slimes ya me reconocen y saltan a saludarme."],["surprised","¡Vino Fiódor! Dijo: \"Tu abuela crió un slime tal que se me voló el sombrero.\" ¿Cuál sería?"],["happy","El granero está como nuevo. Los pequeños tienen dónde dormir cuando llueve."],["happy","Parece que a los slimes les gusta que los acaricien aún más que las monedas."],["surprised","¡Volvió la expedición! Mira lo que trajeron. La abuela decía que en el bosque hay todo un pueblo de slimes…"],["thinking","Violeta canta por las tardes. La abuela escribió que es una nana que inventó el abuelo."],{"note":true,"text":"\"El molino cruje porque se aburre. Juega con él: le encanta cuando los slimes vuelan.\""},["happy","¡Los minijuegos son divertidos! ¿La abuela también jugaba así?"],["surprised","¡Malvavisco! Fiódor dijo que solo había visto uno en casa de la abuela. ¡Vamos bien!"],["happy","La casa de la abuela… Huele a tartas y a hierbas. Me siento niña otra vez."],["surprised","¡El Bosque de slimes! Allí viven los slimes del bosque: dan esencia. La abuela iba allí a por setas… y a ver a sus amigos."],["thinking","El caldero aún está caliente. La abuela preparaba pociones con esencia de slime. ¿Probamos?"],["surprised","¡Vaya, la poción funciona! La abuela era una auténtica bruja."],["happy","¡Cincuenta fusiones! Fiódor me llamó \"nieta de su abuela\". ¡Es un cumplido!"],["thinking","Esmeralda brilla tanto… La abuela escribió que estos slimes aparecen cuando la granja es feliz."],{"note":true,"text":"\"En el invernadero cultivaba flores que brillan de noche. Plántalas y la granja se volverá mágica.\""},["happy","¡Si mejoramos los edificios, la granja será aún mejor que en los tiempos de la abuela!"],["surprised","Astrónomo dice que cada estrella del cielo es un slime que se fue a un cuento…"],{"note":true,"text":"\"En el estanque conocí al Rey Slime. Todavía nada allí por las tardes.\""},["happy","Nuestros slimes viajeros han explorado toda la zona. ¡Fiódor pide unirse a la próxima expedición!"],["surprised","¡La Leyenda! Ahora podemos enviar la granja al «Jardín de estrellas». La abuela escribió que así nacen los cuentos nuevos."],{"note":true,"text":"\"La fuente del Rey Slime es mi regalo para ti. Cada mañana te dará algo bonito.\""},["happy","Jardín de estrellas… Cada nueva primavera en la granja es un nuevo capítulo. Abuela, lo tenías todo planeado, ¿verdad?"],["surprised","¡La Leyenda! ¡Existe! Abuela… gracias. Ahora esta granja es nuestro cuento compartido."]],"EXP_TXT":{"title":"Expediciones","text":"Envía un slime de viaje: ¡vuelve con hallazgos! Mientras está fuera no gana nada en la granja. Los slimes de más nivel traen más monedas.","meadow":"Prado","forest":"Bosque","mountain":"Montañas","send":"Enviar","pick":"¿Quién va?","claim":"Recoger hallazgos","empty":"Libre","locked":"Se desbloquea al reparar:","loot":"Hallazgos","back":"¡ha vuelto a la granja!","noRoom":"Deja un sitio libre en el corral para que el slime vuelva","noSlimes":"No hay slimes en la granja para enviar","inWay":"en camino","speed":"−30:00","ready":"¡Ha vuelto una expedición!"},"FNAMES":["Musgoso","Bellotita","Setita","Helechito","Arandanero","Luciérnaga","Zorrito","Buhito","Cervatillo","Espíritu floral","Guardián del bosque","Espíritu del bosque"],"FLORE":["Crece en tocones viejos y le encanta la lluvia.","Lleva un sombrerito de bellota y guarda nueces para el invierno.","El sombrero rojo es solo por estética, ¡de verdad!","Esponjoso y callado, se esconde a la sombra de los árboles.","Si lo acaricias, las manos te huelen a arándanos.","Brilla de noche y guía a los que se pierden.","Pícaro pero bueno. Solo roba piñas.","Trasnocha y conoce todos los secretos del bosque.","Tímido pero muy curioso.","Allá donde pasa, brotan flores.","Vigila el bosque junto con el vecino Fiódor.","El antiguo guardián del bosque. La abuela era su amiga desde niña."],"FT":{"forest":"Bosque de slimes","locked":"🔒 El bosque se abre cuando consigas el slime","newF":"¡Nuevo slime del bosque!","essPer":"esencia por hora","back":"A la granja","hint":"Los slimes del bosque dan esencia 💜, no monedas. ¡Cómpralos con monedas y fusiónalos!","full":"El claro está lleno: fusiona slimes del bosque","twoSpirits":"¡Dos Espíritus del bosque dieron fuerza al bosque! +40 💜","enter":"¡El Bosque de slimes está abierto! La abuela escribió que allí viven slimes totalmente distintos: los del bosque. ¡Dan esencia para pociones y semillas!"},"FEAT_HINT":[null,"¡Toca el pozo y pide un deseo! Uno nuevo cada día.","¡En el granero abrió la tienda del granjero! Compra un slime en tarro y cosas útiles.","¡Del molino salen slimes volando! Tócalo y atrápalos en un minijuego.","¡El laboratorio de la abuela está en la casa! Mezcla slimes distintos y descubre recetas de pociones.","Planta semillas de decoración en el invernadero por esencia 💜. ¡Las decoraciones dan bonus!","El estanque ha revivido: ¡vamos a pescar! Pesca esencia y semillas.","¡La fuente te dará un gran regalo cada día!"],"DNAME":{"xtree":"Árbol de Navidad","snowman":"Muñeco de nieve","present":"Regalo","santa":"Papá Noel","daisy":"Margaritas","tulip":"Tulipanes","shroom":"Seta","balloon":"Globo","sunflower":"Girasol","bell":"Campana","bear":"Osito","lantern":"Farolillo","rainbow":"Arcoíris","star":"Estrella","crystal":"Cristal","crown":"Corona"},"RNAME":["Común","Raro","Épico","Legendario"],"BNAME":{"inc":"a los ingresos","milk":"al descanso de los slimes","gift":"a los regalos","wild":"a los slimes salvajes","ghost":"a los slimes transparentes"},"PTXT":{"growth":["Poción de crecimiento","Dos vecinos de altura crecerán aún más…","¡Los pequeños subieron un nivel!"],"legend":["Elixir de leyenda","Suma la fuerza de dos gigantes: más de diez…","¡+60 de esencia!"],"stardust":["Polvo de estrellas","Toma a uno que brille como una estrella…","¡+20 de esencia!"],"rainbow":["Poción arcoíris","Juntos suman justo siete…","¡Apareció un slime nuevo!"],"time":["Poción del tiempo","Juntos cinco, como los dedos de una mano…","¡Recibiste una hora de ingresos!"],"luck":["Poción de la suerte","Uno grande y uno pequeño, con un hueco entre ellos…","¡Pronto vendrán slimes salvajes y transparentes!"],"gold":["Poción de oro","Los dos pares, los dos ordenados…","¡Recibiste 15 minutos de ingresos!"],"vigor":["Poción de vigor","Los dos impares, los dos inquietos…","¡Los slimes no se cansan durante 5 minutos!"],"mud":"Un mejunje turbio… ¡pero salió algo de esencia!"},"F_TXT":{"well":"Pozo de los deseos","barn":"Tienda del granjero","windmill":"¡Atrapa los slimes!","house":"Laboratorio de la abuela","greenhouse":"Invernadero de decoración","pond":"Pesca","fountain":"Fuente de los deseos","fence":"¡Una valla resistente mantiene a los slimes en casa!","wishText":"¡Lanza una moneda al pozo y pide un deseo!","wishFree":"Pedir un deseo","wishAd":"Un deseo más","wishTomorrow":"Vuelve mañana para un nuevo deseo","shop":[["jar","🫙","Slime en tarro","Un slime raro directo al corral"],["can","🚿","Regadera","Todos los slimes descansan"],["fert","🧪","Abono","Ingresos x1,5 durante 10 minutos"],["net","🥅","Red","Atrae a un slime salvaje"],["bag","👝","Bolsita de esencia","+5 de esencia"]],"millText":"¡Del molino salen slimes volando! Atrápalos en 20 segundos. Los dorados valen ×5.","play":"Jugar","again":"Otra vez en","playAd":"Jugar ya","fishText":"¡Lanza la caña y tira cuando el flotador esté en la zona verde! 5 lanzamientos.","labText":"Elige dos slimes distintos y mézclalos. ¡Resuelve los acertijos para descubrir todas las pociones!","mix":"Mezclar","book":"Libro de recetas","needTwo":"Elige dos slimes distintos","ghText":"Planta una semilla: ¡crecerá una decoración para el jardín! Coloca hasta 4 decoraciones alrededor del corral.","pull":"Plantar (10 💜)","pullAd":"Semilla por un anuncio","placed":"En el jardín","inventory":"Mis decoraciones","tapToPlace":"Toca una decoración para colocarla o quitarla","fountainText":"¡La fuente del Rey Slime da un gran regalo cada día!","take":"Recoger","result":"Resultado","caught":"Atrapados","got":"Recompensa","x2":"Recoger x2","ess":"esencia","noRoom":"¡No hay sitio en el corral!","escaped":"¡Se escapó!","score":"Puntos","time":"Tiempo","casts":"Lanzamientos","tapToHook":"¡TOCA!","newDecor":"¡Nueva decoración!","dup":"Repetida: se convirtió en esencia"},"PUSE":{"growth":"Los tres slimes más pequeños suben 1 nivel (solo los que están 4+ niveles por debajo de tu mejor slime).","legend":"Todos los ingresos ×3 durante 3 minutos.","stardust":"Aparecen 3 cajas de regalo en el corral (necesita sitio libre).","rainbow":"Aparece un slime fuerte (4 niveles por debajo de tu mejor slime).","time":"Da al instante 20 minutos de ingresos de la granja.","luck":"Pronto vendrán slimes salvajes y transparentes.","gold":"Da al instante 5 minutos de ingresos de la granja.","vigor":"Los slimes no se cansan durante 5 minutos: ¡acarícialos cuanto quieras!"},"SHOP_MORE":{"jar":"Al corral salta enseguida un slime 2 niveles por encima del que se vende con «Comprar». Necesita un sitio libre.","can":"Todos los slimes descansan al instante: puedes volver a acariciar a cada uno 5 veces.","fert":"Todos los ingresos de la granja ×1,5 durante 10 minutos. Se acumula al volver a comprarlo (hasta 1 hora).","net":"En un par de segundos un slime salvaje cruzará el corral. ¡Tócalo a tiempo y se quedará contigo!","bag":"+5 de esencia 💜 para el laboratorio de la abuela y las semillas del invernadero."},"INT_TXT":{"title":{"windmill":"Molino","barn":"Granero","house":"Laboratorio de la abuela","room":"Habitación de la abuela","greenhouse":"Invernadero"},"hello":{"windmill":"¡Aquí huele a harina! La piedra de moler aún funciona: ¡a jugar!","barn":"¡La tienda del granjero! Mira todo lo que hay en el mostrador.","house":"El laboratorio de la abuela… ¡El caldero aún está caliente! Su habitación está tras la puerta.","room":"Aquí la abuela me leía cuentos. El libro de la estantería parece brillar…","greenhouse":"¡Cuántas flores! Aquí puedes cultivar decoraciones para el jardín."},"lbl":{"mill":"Jugar","secret":"Secreto","gears":"Engranajes","shop":"Tienda","lab":"Caldero","recipes":"Recetas","room":"Habitación","tales":"Cuentos","cat":"Gatito","photo":"Foto","toHouse":"Volver","decor":"Semillas","bells":"Campanas"},"secretGot":["¡Uy, aquí se cayeron unas monedas!","¡Mira lo que encontré!","¡El escondite de la abuela! ¡Gracias, abuela!"],"secretNone":"Aquí no hay nada… ¡Vuelve mañana!","gears":"¡Chirrí, chirrí! Los engranajes giran: el molino está vivo.","cat":["¡Rrrr! El gatito se alegra de verte.","El gatito persigue rayos de sol.","¡Miau! Parece que el gatito tiene hambre."],"photo":"Son la abuela y el abuelo junto al molino. ¡Qué jóvenes!","bells":"¡Tilín, tilín! Las campanas mágicas brillan más cerca de los slimes.","talesTitle":"Cuentos de la abuela","locked":"Repara otro edificio para desbloquear el capítulo"},"TALES":[["La granja junto al río","Hace mucho, este lugar era un prado vacío. Una niña, tu abuela, encontró aquí una diminuta gota rosa. La gota parpadeó y sonrió."],["El pozo mágico","El abuelo cavó un pozo y su agua era especial: los slimes que se lavaban en ella eran más felices y crecían más rápido."],["El primer granero","Cada vez había más slimes. La abuela y el abuelo construyeron un granero para que los pequeños durmieran en las noches de lluvia."],["La canción del viento","El abuelo decía: \"El viento siempre vuelve.\" Construyó el molino, y con su crujido los slimes se dormían enseguida."],["El laboratorio","La abuela notó que al mezclar dos slimes distintos salía algo nuevo. Así nacieron sus primeras pociones y su libro de recetas."],["Jardín de maravillas","En el invernadero la abuela cultivaba flores que brillaban de noche. A los slimes les encantaba dormir entre ellas."],["El Rey Slime","Un día apareció en el estanque un enorme slime dorado con corona. Dijo: \"Donde se quiere a los slimes, algún día nacerá una Leyenda.\""],["La Leyenda","La abuela esperó a la Leyenda toda su vida. \"Quizá la críe mi nieta\", escribió en la última página. ¡Mila, eso va por ti!"]],"L8":{"cauldron":"Caldero","cauldText":"Elige dos tipos de slime distintos. Mezclar cuesta 5 💜 de esencia: ¡los slimes de la granja no se gastan! La poción se prepara en 15 minutos y luego va a tu mochila 🎒.","needEss":"Necesitas 5 💜. La esencia se consigue con bichos, slimes gordos, minijuegos, secretos y regalos.","recipesT":"Libro de recetas","bagT":"Mochila","bagEmpty":"La mochila está vacía. ¡Prepara pociones en el laboratorio de la abuela!","drink":"Beber","have":"Tienes","mud":"Un mejunje turbio… Salió mal. Se devuelven 2 💜.","newRec":"✨ ¡Nueva receta!","toBag":"Poción en la mochila 🎒","used":"¡Poción usada!","upgrade":"Mejorar","copies":"copias","lv":"Nv.","dupGot":"¡Repetida! +1 copia. Reúne 3 para mejorar la decoración.","info":"Detalles","settings":"Ajustes","music":"Música","sounds":"Sonidos","fx":"Efectos","fxHi":"altos","fxLo":"ahorro","on":"sí","off":"no","faq":"Cómo jugar","level":"Nivel","income":"Ingresos","perSec":"por seg","from":"Se obtiene de dos:","exitHint":"Pulsa Atrás otra vez para salir","lowFx":"Efectos de ahorro activados para más fluidez"},"BUILDS":["Valla","Pozo","Granero","Molino","Casa de la abuela","Invernadero","Estanque","Fuente"]};
function initEs() {
  const D = { NAMES, LORE, SAY, TEXT, STORY, EXP_TXT, FNAMES, FLORE, FT, FEAT_HINT, DNAME, RNAME, BNAME, PTXT, F_TXT, PUSE, SHOP_MORE, INT_TXT, TALES, L8 };
  for (const k in D) {
    const X = D[k], e = ES[k];
    if (!X || !X.en || !e) continue;
    X.es = Array.isArray(X.en) ? X.en.map((v, i) => e[i] != null ? e[i] : v) : Object.assign({}, X.en, e);
  }
  BUILDS.forEach((b, i) => { if (ES.BUILDS[i]) b.es = ES.BUILDS[i]; });
}
// lines already waiting in Mila's dialog queue were written in the old language: find each one in the dictionaries and swap it
function retrLine(txt, from, to) {
  if (!txt || from === to) return txt;
  const D = [NAMES, LORE, SAY, TEXT, STORY, EXP_TXT, FNAMES, FLORE, FT, FEAT_HINT, DNAME, RNAME, BNAME, PTXT, F_TXT, PUSE, SHOP_MORE, INT_TXT, TALES, L8, FAC_TXT];
  const walk = (a, b) => {
    if (typeof a === 'string') return a === txt ? (typeof b === 'string' ? b : null) : null;
    if (!a || typeof a !== 'object' || !b || typeof b !== 'object') return null;
    for (const k in a) { const v = walk(a[k], b[k]); if (v != null) return v; }
    return null;
  };
  for (const X of D) { if (!X || !X[from] || !X[to]) continue; const v = walk(X[from], X[to]); if (v != null) return v; }
  return txt;
}
function setLang(l) {
  const old = lang;
  lang = l; S.langSet = l;
  for (const q of dlg.q) if (q && q.text) q.text = retrLine(q.text, old, l);
  if (dlg.on) { const nt = retrLine(dlg.full, old, l); if (nt !== dlg.full) { dlg.full = nt; dlg.shown = Math.min(dlg.shown, nt.length); $('dlgText').textContent = nt.slice(0, Math.floor(dlg.shown)); } $('dlgWho').textContent = dlg.note ? '✉ ' + SY().note : SY().mila; }
  applyI18n(); renderSettings(); refreshUI(true); save();
}
/* ---------- Boot ---------- */
async function boot() {
  initEs(); lvNames();
  try { applySave(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch (e) { try { localStorage.setItem(KEY + '_bad', localStorage.getItem(KEY)); } catch (er) { /* ignore */ } } // keep a copy of an unreadable save
  lang = pickLang(navigator.language);
  loader(true);
  if (!(await initTG()) && !(await initVK())) await initSDK();
  if (S.lastSeen > 1.6e12) { CLK.base = S.lastSeen; CLK.p0 = performance.now(); } // start from the last trusted moment, not the phone clock
  await syncTime();
  if (!S.board.some(Boolean) && !S.jars.length) { const f0 = Math.floor(Math.random() * 5); S.board[13] = mk('s', 0, f0); S.board[14] = mk('s', 0, f0); }
  S.shown = S.coins; S.lastC = S.coins; S.bootTs = NOW();
  setTimeout(() => save(true), 1500);
  setInterval(checkSession, 30000);
  ensureDaily();
  const q0 = questAt(S.qi); if (S.noBase && q0.t in S.stats) S.qbase = S.stats[q0.t]; // only for saves without this field: 0 is a normal value
  if (q0.t === 'mill' && S.qbase > S.stats.mill) S.qbase = S.stats.mill;
  applyI18n();
  layout();
  drawFacBtn(); FSPR.img.decode && FSPR.img.decode().then(() => { drawFacBtn(); uiCache = {}; }).catch(() => {});
  if (TESTV) document.body.classList.add('testv');
  requestAnimationFrame(frame);
  $('btnInvite').hidden = !((VK.on && !VK.isOK) || (TG.on && TG.cfg.link));
  S.canInvite = !$('btnInvite').hidden;
  /*@TG*/ if (TG.on) tgStart(); /*@/TG*/
  if (!S.intro) showScreen('intro'); else { showScreen(null); checkOffline(); if (S.lvlP >= 1) { const r = S.lvlP; queueModal(() => showLevelUp(S.plvl, r)); } }
  initNative();
  loader(false);
  S.lastSeen = NOW();
  try { Y.sdk && Y.sdk.features.LoadingAPI && Y.sdk.features.LoadingAPI.ready(); } catch (e) { /* ignore */ }
}
window.__farm = { S, buy, mergeInto, fmt, INC, PRICE, setView, say, BUILDS, showRewarded, posOf, JAR, openBag };
window.__test = { openInterior, addCaught, facPow, endGame, renderBook, showLevelUp, openLab, openRecipes, openBag, openGreenhouse, openShop, startGame, penXY, posOf, openSlot, drawSlime, NAMES, BGI, dicts: () => ({ NAMES, LORE, SAY, TEXT, STORY, EXP_TXT, FNAMES, FLORE, FT, FEAT_HINT, DNAME, RNAME, BNAME, PTXT, F_TXT, PUSE, SHOP_MORE, INT_TXT, TALES, L8, BUILDS: BUILDS.map(b => b.en) }) };
boot();
})();
