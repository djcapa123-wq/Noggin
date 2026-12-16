/* Tint Shop: a paint-matching game drawn entirely on one canvas.
   No DOM or CSS is used in this file. Everything the host must supply comes in
   through `platform` (storage, clipboard, rewarded ad, clock), so a TikTok mini
   game build only needs a different adapter, not a different game. */
(function (root) {
'use strict';

/* ---------- colour science ---------- */
const PAINTS = [
  { n: 'Chalk',   hex: '#f8f7f2', w: 4.5 },
  { n: 'Taxi',    hex: '#ffc800', w: 2  },
  { n: 'Cone',    hex: '#ff5c0c', w: 1 },
  { n: 'Hydrant', hex: '#d81e2c', w: 1 },
  { n: 'Punch',   hex: '#c4126e', w: 1 },
  { n: 'Mailbox', hex: '#2c339e', w: 0.9 },
  { n: 'Pool',    hex: '#0a9bd8', w: 1 },
  { n: 'Turf',    hex: '#2f8f3a', w: 1 },
  { n: 'Tar',     hex: '#1c1b1d', w: 0.45 },
];
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const toLin = v => (v /= 255) <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
const toS = l => 255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1 / 2.4) - 0.055);
const hexLin = h => [1, 3, 5].map(i => toLin(parseInt(h.substr(i, 2), 16)));
// Kubelka-Munk: absorption/scatter ratio <-> reflectance. This is why yellow + blue goes green.
const ks = r => { r = clamp(r, 0.024, 0.97); return (1 - r) * (1 - r) / (2 * r); };
const refl = k => 1 + k - Math.sqrt(k * k + 2 * k);
PAINTS.forEach(p => { p.k = hexLin(p.hex).map(ks); });

function mixK(d) {
  let s = 0; const k = [0, 0, 0];
  for (let i = 0; i < 9; i++) if (d[i]) {
    const w = d[i] * PAINTS[i].w; s += w;
    for (let c = 0; c < 3; c++) k[c] += w * PAINTS[i].k[c];
  }
  return s ? k.map(v => v / s) : null;
}
const kRgb = k => k.map(v => Math.round(clamp(toS(refl(v)), 0, 255)));
const css = c => 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';
const hexOf = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
function lab(rgb) {
  const [r, g, b] = rgb.map(toLin);
  const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
// CIEDE2000, the standard measure of how different two colours look.
function dE(p, q) {
  const R = Math.PI / 180, [L1, a1, b1] = p, [L2, a2, b2] = q;
  const C = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2, C7 = Math.pow(C, 7);
  const G = 0.5 * (1 - Math.sqrt(C7 / (C7 + 6103515625)));
  const A1 = a1 * (1 + G), A2 = a2 * (1 + G), c1 = Math.hypot(A1, b1), c2 = Math.hypot(A2, b2);
  const hue = (a, b) => a === 0 && b === 0 ? 0 : (Math.atan2(b, a) / R + 360) % 360;
  const h1 = hue(A1, b1), h2 = hue(A2, b2);
  let dh = h2 - h1; if (c1 * c2 === 0) dh = 0; else if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(c1 * c2) * Math.sin(dh / 2 * R);
  const Lm = (L1 + L2) / 2, Cm = (c1 + c2) / 2;
  let hm = h1 + h2; if (c1 * c2 !== 0) { if (Math.abs(h1 - h2) > 180) hm += hm < 360 ? 360 : -360; hm /= 2; }
  const T = 1 - 0.17 * Math.cos((hm - 30) * R) + 0.24 * Math.cos(2 * hm * R) + 0.32 * Math.cos((3 * hm + 6) * R) - 0.2 * Math.cos((4 * hm - 63) * R);
  const L5 = (Lm - 50) * (Lm - 50), m7 = Math.pow(Cm, 7);
  const SL = 1 + 0.015 * L5 / Math.sqrt(20 + L5), SC = 1 + 0.045 * Cm, SH = 1 + 0.015 * Cm * T;
  const RT = -Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * R) * 2 * Math.sqrt(m7 / (m7 + 6103515625));
  const l = (L2 - L1) / SL, c = (c2 - c1) / SC, h = dH / SH;
  return Math.sqrt(Math.max(0, l * l + c * c + h * h + RT * c * h));
}
const labOf = d => lab(kRgb(mixK(d)));
const PASS = 85, closeness = e => 100 * Math.exp(-Math.max(0, e - 0.4) / 22);
const starsFor = s => s >= 94 ? 3 : s >= PASS ? 2 : s >= 70 ? 1 : 0;

/* ---------- target colours ---------- */
function rngFrom(seed) {
  let a = seed >>> 0;
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const SOLO = PAINTS.map((_, i) => labOf(PAINTS.map((__, j) => +(i === j))));
const gcd = (a, b) => b ? gcd(b, a % b) : a;
function makeTarget(rng, level, avoid) {
  let best = null;
  for (let t = 0; t < 400; t++) {
    const n = level < 3 ? 3 : 4, max = [2, 3, 4, 4, 5, 6, 7][level], d = Array(9).fill(0), ids = [];
    while (ids.length < n) { const i = Math.floor(rng() * 9); if (!ids.includes(i)) ids.push(i); }
    ids.forEach(i => { d[i] = 1 + Math.floor(rng() * max); });
    const g = ids.reduce((a, i) => gcd(a, d[i]), 0); ids.forEach(i => { d[i] /= g; });
    const L = labOf(d); best = best || d;
    if (L[0] < 20 || L[0] > 93 || SOLO.some(s => dE(s, L) < 10)) continue;
    if (ids.some(i => { const q = d.slice(); q[i] = 0; return dE(labOf(q), L) < 4.5; })) continue;
    if (avoid.some(a => dE(labOf(a), L) < 14)) continue;
    return d;
  }
  return best;
}
function dayKey(t) { const d = new Date(t); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(); }
function dailySet(key) {
  const r = rngFrom(key * 7919), out = [];
  for (let i = 0; i < 5; i++) out.push(makeTarget(r, i, out));
  return out;
}
const NAMES = {
  gray: [['Fresh Drywall', 'Eggshell Maybe'], ['Wet Cement', 'Dryer Lint', 'Parking Garage'], ['Storm Drain', 'Cast Iron', 'Wet Slate']],
  pink: [['Cotton Candy', 'Prom Corsage', 'Strawberry Milk'], ['Flamingo Lawn', 'Bubble Tape', 'Lipstick Cup'], ['Beet Salad', 'Cherry Cola', 'Wine Spill']],
  red: [['Grapefruit Half', 'Shrimp Cocktail'], ['Hot Sauce', 'Barn Door', 'Tomato Paste'], ['Brick Dust', 'Old Barn', 'Rusty Bolt']],
  orange: [['Peach Cobbler', 'Cantaloupe'], ['Cheddar Block', 'Pumpkin Guts', 'Traffic Jam'], ['Leather Couch', 'Root Beer', 'Cedar Deck']],
  yellow: [['Lemon Bar', 'Butter Stick', 'Banana Split'], ['Mustard Stain', 'School Bus', 'Corn Maze'], ['Wet Cardboard', 'Olive Jar', 'Swamp Boot']],
  green: [['Mint Chip', 'Pistachio', 'Sea Glass'], ['Golf Course', 'Pickle Spear', 'Garden Hose'], ['Pine Tar', 'Pool Table', 'Wet Moss']],
  teal: [['Robin Egg', 'Toothpaste'], ['Motel Pool', 'Copper Roof', 'Lagoon'], ['Deep End', 'Harbor Fog', 'Old Dory']],
  blue: [['Baby Shower', 'Ice Pop', 'Clear Sky'], ['Blue Raspberry', 'Swim Trunks', 'Work Jeans'], ['Night Shift', 'Navy Peacoat', 'Midnight Dock']],
  purple: [['Lilac Bush', 'Grape Taffy'], ['Grape Soda', 'Velvet Rope', 'Iris Bed'], ['Plum Jam', 'Eggplant Parm', 'Bruised Fig']],
};
function nameFor(d) {
  const [L, a, b] = labOf(d), C = Math.hypot(a, b), h = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
  const f = C < 9 ? 'gray' : h < 18 || h >= 335 ? 'pink' : h < 42 ? (L > 62 ? 'pink' : 'red') : h < 74 ? 'orange' : h < 108 ? 'yellow' : h < 168 ? 'green' : h < 228 ? 'teal' : h < 293 ? 'blue' : 'purple';
  const l = NAMES[f][L > 68 ? 0 : L > 36 ? 1 : 2];
  return l[d.reduce((s, v, i) => s + v * (i * 7 + 3), 0) % l.length];
}
function tipFor(m, T) {
  const e = dE(lab(m.rgb), T), q = m.mass;
  if (m.cov < 0.95) return 'Bare spots in the circle cost you. Fill it edge to edge.';
  if (m.dev > 5) return 'The circle is still streaky. Stir it until it\u2019s one color.';
  if (e < 1.5) return m.s >= 94 ? 'You\u2019d need a lab to tell these apart.' : 'The color\u2019s right. Stir out the last streaks for more.';
  let best = e - 0.6, tip = '';
  PAINTS.forEach(p => [[0.05, 'Just a touch more '], [0.12, 'A little more '], [0.3, 'More '], [0.7, 'A lot more ']].forEach(([f, say]) => {
    const s = q.s + q.v * f * p.w, v = dE(lab(kRgb(q.a.map((a, c) => (a + q.v * f * p.w * p.k[c]) / s))), T);
    if (v < best) { best = v; tip = say + p.n + ' would get you closer.'; }
  }));
  if (tip) return tip;
  const l = lab(m.rgb); return Math.abs(l[0] - T[0]) > 4 ? (l[0] < T[0] ? 'Yours is too dark. Split it and lighten what\u2019s left.' : 'Yours is too light. Split it and deepen what\u2019s left.') : 'Too much of something. Split it and rebuild from half.';
}
const fmt = s => s >= 99.95 ? '100' : s.toFixed(1);

/* ---------- wet paint: every cell holds an amount of paint, and paint is never created or lost ---------- */
const N = 144, RIM = 70, HOLE = 16, SLOT = 49, DAB = 250, CURL = 0.5;
function Pool(makeCanvas) {
  // V amount, S pigment strength, A0-A2 absorption. Colour of a cell is A / S.
  const M = N * N, X = [0, 1, 2, 3, 4].map(() => new Float32Array(M)), B = X.map(() => new Float32Array(M)), [V, S] = X;
  const c = N / 2 - 0.5, inR = new Uint8Array(M), hole = [], lum = new Float32Array(M).fill(1);
  for (let j = 0, p = 0; j < N; j++) for (let i = 0; i < N; i++, p++) { const r = Math.hypot(i - c, j - c); inR[p] = r <= RIM ? 1 : 0; if (r <= HOLE) hole.push(p); lum[p] = 0.15 + 0.85 * clamp((r - HOLE) / 5, 0, 1); }
  const LUT = new Uint8ClampedArray(2049); for (let i = 0; i <= 2048; i++) LUT[i] = toS(i / 2048);
  const cv = makeCanvas(N, N), g = cv.getContext('2d'), img = g.createImageData(N, N);
  const P = {
    cv, awake: 2, V,
    reset() { X.forEach(a => a.fill(0)); P.awake = 2; },
    copy: () => X.map(a => a.slice()),
    paste(o) { o.forEach((a, i) => X[i].set(a)); P.awake = 4; },
    total() { let t = 0; for (let i = 0; i < M; i++) t += V[i]; return t; },
    dab(x, y, paint, vol) {
      const R = 11, cells = []; let sum = 0;
      for (let j = Math.floor(y - R - 2); j <= y + R + 2; j++) for (let i = Math.floor(x - R - 2); i <= x + R + 2; i++) {
        const p = j * N + i; if (i < 0 || j < 0 || i >= N || j >= N || !inR[p]) continue;
        const a = Math.atan2(j - y, i - x), q = Math.hypot(i - x, j - y) / (R * (1 + 0.08 * Math.sin(a * 3 + x) + 0.05 * Math.sin(a * 5 + y)));
        if (q < 1) { const h = Math.sqrt(1 - q * q); cells.push([p, h]); sum += h; }
      }
      for (const [p, h] of cells) { const v = h / sum * vol, s = v * paint.w; V[p] += v; S[p] += s; for (let k = 0; k < 3; k++) X[2 + k][p] += s * paint.k[k]; }
      P.awake = 110;
    },
    /* Push paint along a stroke. Paint under the tip travels with it, paint beside it lags and
       streaks, and neighbours blend a little on every pass. Nothing outside the brush changes. */
    stroke(x0, y0, x1, y1) {
      const dist = Math.hypot(x1 - x0, y1 - y0), steps = Math.max(1, Math.min(40, Math.ceil(dist / 2))), R = 17, dx = (x1 - x0) / steps, dy = (y1 - y0) / steps;
      for (let s = 0; s < steps; s++) {
        const x = x0 + dx * (s + 0.5), y = y0 + dy * (s + 0.5), m = R + 4;
        const i0 = Math.max(0, Math.floor(x - m)), i1 = Math.min(N - 1, Math.ceil(x + m)), j0 = Math.max(0, Math.floor(y - m)), j1 = Math.min(N - 1, Math.ceil(y + m));
        for (let k = 0; k < 5; k++) for (let j = j0; j <= j1; j++) B[k].fill(0, j * N + i0, j * N + i1 + 1);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const p = j * N + i; if (V[p] <= 0) continue; const rx = i - x, ry = j - y, q = (rx * rx + ry * ry) / (R * R), f = q < 1 ? (1 - q) * (1 - q) : 0;
          // forward under the tip, curling back along the sides, so circling never drains the middle
          const w = q < 1 ? (dx * ry - dy * rx) * -4 * (1 - q) / (R * R) * CURL : 0;
          let tx = i + dx * f + w * ry, ty = j + dy * f - w * rx; const r = Math.hypot(tx - c, ty - c); if (r > RIM - 1.5 && f) { tx = c + (tx - c) * (RIM - 1.5) / r; ty = c + (ty - c) * (RIM - 1.5) / r; }
          tx = clamp(tx, i0, i1 - 0.001); ty = clamp(ty, j0, j1 - 0.001);
          const ix = tx | 0, iy = ty | 0, u = tx - ix, v = ty - iy, o = iy * N + ix, a = (1 - u) * (1 - v), b = u * (1 - v), d = (1 - u) * v, e = u * v;
          for (let k = 0; k < 5; k++) { const z = X[k][p], Q = B[k]; Q[o] += z * a; if (b) Q[o + 1] += z * b; if (d) Q[o + N] += z * d; if (e) Q[o + N + 1] += z * e; }
        }
        for (let k = 0; k < 5; k++) for (let j = j0; j <= j1; j++) X[k].set(B[k].subarray(j * N + i0, j * N + i1 + 1), j * N + i0);
        const amt = 0.2 * Math.min(1, dist / steps / 1.2);
        for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
          const p = j * N + i, q = ((i - x) ** 2 + (j - y) ** 2) / (R * R); if (q >= 1 || !inR[p]) continue; const w = amt * (1 - q);
          for (const o of [p + 1, p + N]) if (inR[o]) for (let k = 0; k < 5; k++) { const d = (X[k][o] - X[k][p]) * w; X[k][p] += d; X[k][o] -= d; }
        }
      }
      P.awake = 110;
    },
    settle() { // thick paint slumps outward until it is about one coat deep
      const T = 0.45;
      for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
        const p = j * N + i; if (!inR[p]) continue;
        for (let n = 0; n < 2; n++) {
          const o = n ? p + N : p + 1; if (!inR[o]) continue; const a = V[p] > T ? V[p] - T : 0, b = V[o] > T ? V[o] - T : 0, d = (a - b) * 0.2;
          if (d > 1e-4) { const f = d / V[p]; for (let k = 0; k < 5; k++) { const z = X[k][p] * f; X[k][p] -= z; X[k][o] += z; } }
          else if (d < -1e-4) { const f = -d / V[o]; for (let k = 0; k < 5; k++) { const z = X[k][o] * f; X[k][o] -= z; X[k][p] += z; } }
        }
      }
    },
    toss(x, y, nx, ny, side) { for (let j = 0, p = 0; j < N; j++) for (let i = 0; i < N; i++, p++) if (((i - x) * nx + (j - y) * ny > 0) === side) for (let k = 0; k < 5; k++) X[k][p] = 0; P.awake = 110; },
    /* Reads only the centre circle. With a target, also scores it cell by cell, so streaks and bare spots cost points. */
    read(target) {
      let n = 0, dev = 0, sc = 0; const L = [0, 0, 0], a = [0, 0, 0]; let s = 0, v = 0;
      for (const p of hole) if (V[p] > 0.015) { n++; v += V[p]; s += S[p]; for (let k = 0; k < 3; k++) { a[k] += X[2 + k][p]; L[k] += refl(X[2 + k][p] / S[p]); } }
      const cov = n / hole.length; if (!n) return { cov: 0, rgb: null, dev: 0, s: 0 };
      const rgb = L.map(z => Math.round(clamp(toS(z / n), 0, 255))), mid = lab(rgb);
      for (const p of hole) if (V[p] > 0.015) { const l = lab([2, 3, 4].map(k => toS(refl(X[k][p] / S[p])))); dev += Math.hypot(l[0] - mid[0], l[1] - mid[1], l[2] - mid[2]); if (target) sc += closeness(dE(l, target)); }
      return { cov, rgb, dev: dev / n, s: Math.round(sc / hole.length * 10) / 10, mass: { v, s, a } };
    },
    draw() {
      if (P.awake <= 0) return false; P.awake--; P.settle(); P.settle(); const D = img.data;
      const cv1 = q => V[q] > 0.03 ? 1 : V[q] < 0.006 ? 0 : (V[q] - 0.006) / 0.024;
      const hgt = q => { const v = V[q]; return v <= 0 ? 0 : v > 1.6 ? 2.4 : 1.5 * Math.sqrt(v); };
      for (let j = 0, p = 0; j < N; j++) for (let i = 0; i < N; i++, p++) {
        const o = p * 4, v = V[p]; if (v < 0.006) { D[o + 3] = 0; continue; }
        const gx = hgt(i < N - 1 ? p + 1 : p) - hgt(i ? p - 1 : p), gy = hgt(j < N - 1 ? p + N : p) - hgt(j ? p - N : p), lit = (gx * 0.5 + gy * 0.75) * lum[p];
        const z = clamp(lit - 0.16, 0, 1), spec = z * z * 170, sh = 1 + clamp(lit, -0.8, 0.7) * 0.2, s = S[p];
        for (let q = 0; q < 3; q++) { const k = X[2 + q][p] / s; D[o + q] = LUT[clamp((1 + k - Math.sqrt(k * k + 2 * k)) * 2048, 0, 2048) | 0] * sh + spec; }
        D[o + 3] = 255 * (cv1(p) * 2 + (i ? cv1(p - 1) : 0) + (i < N - 1 ? cv1(p + 1) : 0) + (j ? cv1(p - N) : 0) + (j < N - 1 ? cv1(p + N) : 0)) / 6; // soft edge
      }
      g.putImageData(img, 0, 0); return true;
    },
  };
  return P;
}

/* ---------- game ---------- */
const INK = '#17181a', BG = '#dfe0de', CARD = '#ffffff', MUTE = '#55585c', LINE = '#c3c5c4', GO = '#0b6b4b', MAXDABS = 12;
const spot = i => { const a = -Math.PI / 2 + i * Math.PI * 2 / 9; return [N / 2 + Math.cos(a) * SLOT, N / 2 + Math.sin(a) * SLOT, a]; };
function create(canvas, platform) {
  const g = canvas.getContext('2d'), pool = Pool(platform.makeCanvas), F = platform.font || 'sans-serif';
  let W = 360, Hh = 640, dpr = 1, T = 0, hits = [], down = {}, flying = [], fx = [], toast = null, undoStack = [], mid = { cov: 0, rgb: null, dev: 0 };
  let S = { scr: 'home', mode: 'endless', i: 0, target: null, n: 0, hint: false, sheet: null, best: 0, cut: null };
  let tool = { x: 0, y: 0, on: false }, can = { x: 0, y: 0, r: 100 };
  const load = (k, d) => { try { return Object.assign(d, JSON.parse(platform.get(k) || '{}')); } catch (e) { return d; } };
  const save = (k, v) => { try { platform.set(k, JSON.stringify(v)); } catch (e) { } };
  const st = load('tintshop_stats2', { streak: 0, last: 0, run: 0, bestRun: 0, snd: true });
  let day = load('tintshop_daily2', { d: 0, r: [] });
  const today = () => dayKey(platform.now());
  const yesterday = () => { const d = new Date(platform.now()); d.setDate(d.getDate() - 1); return dayKey(d.getTime()); };
  function freshDay() { if (day.d !== today()) day = { d: today(), r: [] }; }
  const liveStreak = () => st.last === today() || st.last === yesterday() ? st.streak : 0;
  const snd = (f, d, type, v) => { if (st.snd && platform.tone) platform.tone(f, d, type, v); };
  // Online play is optional: `platform.online` is absent where there is no server.
  const on = platform.online || null, me = () => on ? on.name() : '';
  const gate = fn => { if (!on || me()) fn(); else on.askName(fn); };
  const card = () => ({ d: day.d, s: day.r.map(x => x.s), c: day.r.map(x => hexOf(x.c)), avg: day.r.length ? Math.round(avg(day.r) * 10) / 10 : 0, run: st.bestRun, streak: st.streak, last: st.last });
  const push = () => { if (on) on.save(card()); };
  function adopt(t) { // bring this player's saved scores onto a device that is behind
    if (t) {
      st.bestRun = Math.max(st.bestRun, +t.run || 0); if ((+t.last || 0) > st.last) { st.last = +t.last; st.streak = +t.streak || 0; } save('tintshop_stats2', st); freshDay();
      const list = Array.isArray(t.s) ? t.s : []; if (t.d === day.d && list.length > day.r.length && S.scr !== 'play') { day.r = list.slice(0, 5).map((v, i) => ({ s: +v || 0, c: [1, 3, 5].map(k => parseInt(String((t.c || [])[i] || '#888888').substr(k, 2), 16) || 0) })); save('tintshop_daily2', day); }
    }
    push();
  }
  const level = () => Math.min(6, 1 + Math.floor(st.run / 2));

  function startRound(target) {
    Object.assign(S, { target, name: nameFor(target), n: 0, hint: false, sheet: null, best: 0, cut: null, scr: 'play', tries: 0 });
    flying = []; undoStack = []; down = {}; pool.reset(); mid = pool.read();
  }
  function goDaily() {
    freshDay(); S.mode = 'daily'; S.i = day.r.length; S.set = dailySet(day.d);
    if (S.i >= 5) S.scr = 'summary'; else startRound(S.set[S.i]);
  }
  function goEndless() { S.mode = 'endless'; const r = rngFrom(Math.floor(platform.rand() * 4e9)); startRound(makeTarget(r, level(), S.target ? [S.target] : [])); }
  function goHome() { leaveBoard(); S.scr = 'home'; S.sheet = S.cut = null; flying = []; down = {}; art(); }
  function art() { // title picture: dabs around the edge, dragged into the middle
    pool.reset(); [0, 1, 2, 3, 4, 5, 6, 7].forEach(i => { const p = spot(i); pool.dab(p[0], p[1], PAINTS[i], DAB * 1.25); });
    for (let i = 0; i < 60; i++) pool.settle();
    [1, 3, 4, 6, 0].forEach((i, n) => { const p = spot(i); let x = p[0], y = p[1]; for (let t = 0; t <= 1; t += 0.04) { const a = p[2] + t * 2.1, r = SLOT * (1 - t * 0.86), nx = N / 2 + Math.cos(a) * r, ny = N / 2 + Math.sin(a) * r; pool.stroke(x, y, nx, ny); x = nx; y = ny; } });
  }
  const keep = () => { undoStack.push(pool.copy()); if (undoStack.length > 14) undoStack.shift(); };
  function addDab(i, bx, by) {
    if (S.sheet || S.cut) return;
    if (pool.total() / DAB + flying.length > MAXDABS - 0.5) { say('Tray’s full. Split it and toss half.'); return; }
    S.n++; flying.push({ i, x0: bx, y0: by, t: 0 }); snd(300 + i * 38, 0.07, 'sine', 0.12);
  }
  function land(f) { keep(); const p = spot(f.i); pool.dab(p[0], p[1], PAINTS[f.i], DAB); snd(130, 0.09, 'sine', 0.2); }
  function undo() { if (!undoStack.length || S.sheet || S.cut || flying.length) return; pool.paste(undoStack.pop()); snd(220, 0.06, 'triangle', 0.12); }
  function wipe() { if (S.sheet || !S.n) return; keep(); pool.reset(); snd(500, 0.12, 'triangle', 0.08); }
  function hint() { if (S.hint || S.sheet) return; platform.rewardedAd(ok => { if (ok) { S.hint = true; say('Only these paints are in the color'); } }); }
  function split() { if (S.sheet || flying.length) return; if (pool.total() < 20) { say('Nothing to split yet'); return; } S.cut = { step: 'line' }; }
  function tossSide(side) { const c = S.cut; c.step = 'toss'; c.side = side; c.t = 0; snd(180, 0.18, 'triangle', 0.14); }
  function submit() {
    if (S.sheet || S.cut || flying.length) return;
    if (mid.cov < 0.6) { say('Get some paint in the circle first'); return; }
    const T0 = labOf(S.target), m = pool.read(T0), s = m.s, n = starsFor(s);
    S.sheet = { s, n, t: 0, tip: tipFor(m, T0), rgb: m.rgb }; S.best = Math.max(S.best, s); S.tries++;
    if (S.mode === 'daily') {
      day.r.push({ s, c: m.rgb }); save('tintshop_daily2', day);
      if (day.r.length === 5) { st.streak = st.last === yesterday() ? st.streak + 1 : 1; st.last = day.d; save('tintshop_stats2', st); }
      push();
    } else if (S.tries === 1 || n >= 2 && !S.passed) { if (S.tries === 1) S.passed = false; if (n >= 2) { st.run++; S.passed = true; if (st.run > st.bestRun) { st.bestRun = st.run; push(); } } save('tintshop_stats2', st); }
    for (let i = 0; i < n; i++) setTimeout(() => snd(523 * Math.pow(1.26, i), 0.16, 'triangle', 0.16), 250 + i * 170);
    if (n === 3 && !platform.reduced) for (let i = 0; i < 46; i++) fx.push({ x: can.x, y: can.y, vx: (Math.random() - 0.5) * 620, vy: -Math.random() * 620 - 80, c: i % 2 ? css(m.rgb) : PAINTS[i % 9].hex, r: 3 + Math.random() * 6, t: 0 });
  }
  function next() {
    if (S.mode === 'daily') { if (day.r.length >= 5) { S.sheet = null; S.scr = 'summary'; } else { S.i = day.r.length; startRound(S.set[S.i]); } }
    else { if (starsFor(S.best) < 2) { st.run = 0; save('tintshop_stats2', st); } goEndless(); }
  }
  const avg = r => r.reduce((a, b) => a + b.s, 0) / r.length;
  const B = { tab: 'today', rows: undefined, y: 0, max: 0, open: null, stop: null };
  function leaveBoard() { if (B.stop) B.stop(); B.stop = null; }
  function goBoard(tab) {
    leaveBoard(); freshDay(); Object.assign(B, { tab: tab || 'today', rows: undefined, y: 0, open: null }); S.scr = 'board'; S.sheet = null;
    B.stop = on.board(B.tab, day.d, rows => {
      if (rows && B.tab === 'today') rows = rows.filter(r => Array.isArray(r.s) && r.s.length).map(r => ({ ...r, s: r.s.slice(0, 5).map(Number) })).sort((a, b) => (b.s.length === 5) - (a.s.length === 5) || (a.s.length === 5 ? b.avg - a.avg : b.s.length - a.s.length));
      B.rows = rows;
    });
  }
  function share() {
    const d = new Date(platform.now()), sq = day.r.map(x => ['\u{1F7E5}', '\u{1F7E7}', '\u{1F7E8}', '\u{1F7E9}'][starsFor(x.s)]).join('');
    platform.copy('Tint Shop ' + (d.getMonth() + 1) + '/' + d.getDate() + '\n' + sq + ' ' + fmt(avg(day.r)) + '% average', ok => say(ok ? 'Copied. Paste it anywhere.' : 'Copying isn’t allowed here'));
  }
  function say(m) { toast = { m, t: 0 }; }

  /* ---------- drawing helpers ---------- */
  function rr(x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function tx(s, x, y, size, col, wt, al, max) {
    g.textAlign = al || 'left'; g.textBaseline = 'middle'; g.fillStyle = col || INK; g.font = (wt || 500) + ' ' + size + 'px ' + F;
    if (max) { const w = g.measureText(s).width; if (w > max) g.font = (wt || 500) + ' ' + Math.max(10, size * max / w) + 'px ' + F; }
    g.fillText(s, x, y);
  }
  function wrap(s, x, y, size, col, wt, al, max) {
    g.font = (wt || 500) + ' ' + size + 'px ' + F; let line = '', n = 0;
    for (const w of s.split(' ')) { if (line && g.measureText(line + ' ' + w).width > max) { tx(line, x, y + n++ * size * 1.35, size, col, wt, al); line = w; } else line = line ? line + ' ' + w : w; }
    tx(line, x, y + n * size * 1.35, size, col, wt, al);
  }
  const hit = (id, x, y, w, h, fn, onDown) => hits.push({ id, x, y, w, h, fn, onDown });
  const held = id => Object.keys(down).some(k => down[k].id === id);
  function button(id, s, x, y, w, h, fn, style, off) {
    const p = held(id) && !off ? 3 : 0, solid = style === 'solid', go = style === 'go';
    g.globalAlpha = off ? 0.38 : 1;
    if (solid || go) { rr(x, y + 4, w, h, 14); g.fillStyle = go ? '#06432f' : '#000'; g.fill(); }
    rr(x, y + p, w, h, 14); g.fillStyle = go ? GO : solid ? INK : CARD; g.fill();
    if (!solid && !go) { g.strokeStyle = LINE; g.lineWidth = 1.5; g.stroke(); }
    tx(s, x + w / 2, y + p + h / 2 + 1, h > 50 ? 19 : 16, solid || go ? '#fff' : INK, 700, 'center', w - 16);
    g.globalAlpha = 1; if (!off) hit(id, x, y, w, h + 4, fn);
  }
  function star(x, y, r, on) {
    g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * 0.47 : r; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.closePath();
    g.lineJoin = 'round'; g.lineWidth = r * 0.22; g.fillStyle = g.strokeStyle = on ? '#f2a900' : '#d9dbda'; g.fill(); g.stroke();
  }
  function bottle(x, y, w, h, p, n, glow) {
    const bw = Math.min(w * 0.62, h * 0.66), bh = h * 0.55, bx = x + w / 2 - bw / 2, by = y + h * 0.2;
    if (glow) { rr(x + 2, y + 1, w - 4, h - 2, 12); g.fillStyle = '#fff'; g.fill(); g.lineWidth = 3; g.strokeStyle = INK; g.stroke(); }
    g.fillStyle = 'rgba(0,0,0,.14)'; g.beginPath(); g.ellipse(x + w / 2 + 3, by + bh, bw * 0.56, 4.5, 0, 0, 7); g.fill();
    g.fillStyle = '#2b2d30'; g.beginPath(); g.moveTo(x + w / 2 - 2.5, y + h * 0.04); g.lineTo(x + w / 2 + 2.5, y + h * 0.04); g.lineTo(x + w / 2 + bw * 0.2, by + 1); g.lineTo(x + w / 2 - bw * 0.2, by + 1); g.fill();
    rr(bx, by, bw, bh, bw * 0.24); g.fillStyle = p.hex; g.fill(); g.save(); g.clip();
    g.fillStyle = 'rgba(0,0,0,.16)'; g.fillRect(bx + bw * 0.74, by, bw, bh); g.fillStyle = 'rgba(255,255,255,.42)'; rr(bx + bw * 0.14, by + bh * 0.14, bw * 0.13, bh * 0.66, 4); g.fill(); g.restore();
    if (p === PAINTS[0]) { rr(bx, by, bw, bh, bw * 0.24); g.strokeStyle = '#b4b6b5'; g.lineWidth = 1.2; g.stroke(); }
    tx(p.n, x + w / 2, y + h * 0.875, 13, INK, 500, 'center', w - 8);
    if (n) { const r = 11; g.beginPath(); g.arc(bx + bw, by + 2, r, 0, 7); g.fillStyle = INK; g.fill(); g.lineWidth = 2; g.strokeStyle = BG; g.stroke(); tx('' + n, bx + bw, by + 3, 13, '#fff', 700, 'center'); }
  }
  function drawStick(x, y, r, col) {
    const L = r * 1.5, w = r * 0.17; g.save(); g.translate(x, y); g.rotate(-0.72);
    g.fillStyle = 'rgba(0,0,0,.16)'; rr(6, -w / 2 + 9, L, w, w * 0.4); g.fill();
    rr(0, -w / 2, L, w, w * 0.4); g.fillStyle = '#dcb47c'; g.fill(); g.save(); g.clip();
    g.fillStyle = '#c4965a'; g.fillRect(0, w * 0.2, L, w); g.strokeStyle = 'rgba(120,80,35,.35)'; g.lineWidth = 1.2; [-0.22, 0.02].forEach(k => { g.beginPath(); g.moveTo(0, w * k); g.bezierCurveTo(L * 0.3, w * (k - 0.1), L * 0.6, w * (k + 0.12), L, w * k); g.stroke(); });
    if (col) { g.fillStyle = col; g.fillRect(-2, -w, r * 0.3, w * 2); g.beginPath(); g.arc(r * 0.3, -w * 0.15, w * 0.32, 0, 7); g.fill(); }
    g.restore(); g.restore();
  }
  function splitChip(x, y, w, h, tc, mc, big) {
    rr(x, y + 3, w, h, 12); g.fillStyle = 'rgba(0,0,0,.12)'; g.fill(); rr(x, y, w, h, 12); g.fillStyle = CARD; g.fill();
    const foot = big ? 42 : 0, pad = big ? 0 : 0; g.save(); g.clip();
    g.fillStyle = tc; g.fillRect(x, y, w / 2, h - foot - pad);
    if (mc) { g.fillStyle = mc; g.fillRect(x + w / 2 - 0.5, y, w / 2 + 1, h - foot - pad); }
    else { g.fillStyle = '#eef0ef'; g.fillRect(x + w / 2, y, w / 2, h - foot); tx('Empty', x + w * 0.75, y + (h - foot) / 2, 15, MUTE, 500, 'center'); }
    g.restore();
  }
  function head(title, sub, top) {
    hit('home', 4, top, 52, 48, goHome); g.strokeStyle = INK; g.lineWidth = 3; g.lineCap = g.lineJoin = 'round';
    const cx = col.x + 22, cy = top + 24; hits[hits.length - 1].x = col.x - 4; g.beginPath(); g.moveTo(cx + 5, cy - 8); g.lineTo(cx - 3, cy); g.lineTo(cx + 5, cy + 8); g.stroke();
    tx(title, col.x + col.w / 2, cy - (sub ? 8 : 0), 18, INK, 700, 'center'); if (sub) tx(sub, col.x + col.w / 2, cy + 12, 13, MUTE, 500, 'center'); speaker(col.x + col.w - 24, cy);
  }
  function speaker(x, y) {
    hit('snd', x - 24, y - 24, 48, 48, () => { st.snd = !st.snd; save('tintshop_stats', st); snd(500, 0.08, 'sine', 0.15); });
    g.fillStyle = g.strokeStyle = INK; g.lineWidth = 2.2; g.lineCap = 'round'; g.beginPath(); g.moveTo(x - 9, y - 4); g.lineTo(x - 5, y - 4); g.lineTo(x + 1, y - 9); g.lineTo(x + 1, y + 9); g.lineTo(x - 5, y + 4); g.lineTo(x - 9, y + 4); g.fill();
    g.beginPath(); if (st.snd) { g.arc(x + 2, y, 6, -0.8, 0.8); g.moveTo(x + 2 + 11 * Math.cos(0.8), y - 11 * Math.sin(0.8)); g.arc(x + 2, y, 11, -0.8, 0.8); } else { g.moveTo(x + 5, y - 4); g.lineTo(x + 12, y + 4); g.moveTo(x + 12, y - 4); g.lineTo(x + 5, y + 4); } g.stroke();
  }
  const col = { x: 0, w: 360 };
  const sc = () => can.r * 0.9 / RIM;                       // one paint cell in screen pixels
  const toCell = (x, y) => [(x - can.x) / sc() + N / 2, (y - can.y) / sc() + N / 2];

  function tray(x, y, r, dots) {
    g.fillStyle = 'rgba(0,0,0,.13)'; g.beginPath(); g.arc(x + r * 0.04, y + r * 0.06, r * 1.01, 0, 7); g.fill();
    let q = g.createLinearGradient(x - r, y - r, x + r, y + r); q.addColorStop(0, '#fbfcfc'); q.addColorStop(0.45, '#b9bec1'); q.addColorStop(0.6, '#e9ebec'); q.addColorStop(1, '#8d9396');
    g.fillStyle = q; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    q = g.createLinearGradient(x - r, y - r, x + r, y + r); q.addColorStop(0, '#8d9396'); q.addColorStop(1, '#f4f5f5');
    g.fillStyle = q; g.beginPath(); g.arc(x, y, r * 0.925, 0, 7); g.fill();
    g.fillStyle = '#f1f2f1'; g.beginPath(); g.arc(x, y, r * 0.9, 0, 7); g.fill();
    if (dots) PAINTS.forEach((p, i) => { const a = spot(i)[2]; g.beginPath(); g.arc(x + Math.cos(a) * r * 0.955, y + Math.sin(a) * r * 0.955, r * 0.026, 0, 7); g.fillStyle = p.hex; g.fill(); });
  }
  function paintLayer(x, y, r) { const s = r * 0.9 / RIM * N; g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(pool.cv, x - s / 2, y - s / 2, s, s); }
  function disc(x, y, r) { g.beginPath(); g.arc(x, y, r * 0.9, 0, 7); g.clip(); }
  function ring(x, y, r, tc) { // the target colour is the ring itself, so you compare right at the edge of the circle
    const R = r * 0.9 / RIM * HOLE; g.lineWidth = 9; g.strokeStyle = tc; g.beginPath(); g.arc(x, y, R + 4.5, 0, 7); g.stroke();
    g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.beginPath(); g.arc(x, y, R + 10, 0, 7); g.stroke(); g.lineWidth = 1.2; g.strokeStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.arc(x, y, R + 11.6, 0, 7); g.stroke();
  }

  /* ---------- screens ---------- */
  function home(top) {
    const { x, w } = col, cx = x + w / 2, foot = Hh - 196, ts = Math.min(w * 0.165, Hh * 0.09, 72);
    speaker(x + w - 24, top + 24);
    if (me()) { g.font = '700 15px ' + F; const nw = Math.min(w * 0.6, g.measureText(me()).width); g.fillStyle = INK; g.beginPath(); g.arc(x + 26, top + 18, 5, 0, 7); g.fill(); g.beginPath(); g.arc(x + 26, top + 35, 9, Math.PI, 0); g.fill(); tx(me(), x + 43, top + 26, 15, INK, 700, 'left', w * 0.6); hit('name', x + 8, top, nw + 44, 48, () => on.askName(null, true)); }
    tx('Tint Shop', cx, top + 44 + ts * 0.5, ts, INK, 900, 'center'); tx('Mix real paint. Match the color in the middle.', cx, top + 60 + ts * 1.12, 16, MUTE, 500, 'center', w - 32);
    const a0 = top + 78 + ts * 1.15, r = Math.min(w * 0.45, (foot - a0) / 2.08); can = { x: cx, y: a0 + (foot - a0) / 2, r };
    tray(can.x, can.y, r); pool.draw(); g.save(); disc(can.x, can.y, r); paintLayer(can.x, can.y, r); g.restore(); drawStick(can.x + r * 0.3, can.y - r * 0.16, r * 0.8, PAINTS[4].hex);
    freshDay(); const n = day.r.length, done = n >= 5;
    button('daily', done ? 'See today’s results' : n ? 'Daily 5: pick up at color ' + (n + 1) : 'Play today’s 5 colors', x + 18, foot + 14, w - 36, 56, () => gate(goDaily), 'go');
    if (on) { const hw = (w - 46) / 2; button('endless', 'Endless', x + 18, foot + 84, hw, 52, () => gate(goEndless)); button('board', 'Leaderboard', x + 28 + hw, foot + 84, hw, 52, () => goBoard()); }
    else button('endless', 'Endless mixing', x + 18, foot + 84, w - 36, 52, goEndless);
    const s = liveStreak(), bits = []; if (s) bits.push(s + '-day streak'); if (st.bestRun) bits.push('Best run: ' + st.bestRun + ' in a row');
    tx(bits.join('   ·   ') || 'New colors every day at midnight', cx, foot + 164, 14, MUTE, 500, 'center', w - 30);
  }
  function coach() {
    const c = S.cut; if (c) return c.step === 'line' ? 'Swipe a line across the paint' : c.step === 'pick' ? 'Tap the side to throw away' : '';
    if (!S.n) return 'Tap a paint. It lands on the edge.';
    if (mid.cov < 0.6) return 'Drag paint into the circle';
    if (mid.cov < 0.97) return 'Fill the whole circle';
    if (mid.dev > 4) return 'Stir the circle until it’s one color';
    return 'Only the circle counts';
  }
  function play(top) {
    const { x, w } = col, cx = x + w / 2, pad = 14, tc = css(kRgb(mixK(S.target))), mc = mid.cov > 0.25 ? css(mid.rgb) : null, c = S.cut;
    if (S.mode === 'daily') head('Color ' + (S.i + 1) + ' of 5', '', top); else head('Endless', 'Level ' + level() + (st.run ? ', ' + st.run + ' in a row' : ''), top);
    const ch = clamp(Hh * 0.15, 92, 150), cy = top + 50; splitChip(x + pad, cy, w - pad * 2, ch, tc, mc, true);
    const hw = (w - pad * 2) / 2; tx(S.name, x + pad + 12, cy + ch - 20, 16, INK, 700, 'left', hw - 18); tx('Your circle', x + w - pad - 12, cy + ch - 20, 15, MUTE, 500, 'right', hw - 20);
    tx(S.sheet ? '' : coach(), cx, cy + ch + 20, 15, INK, 700, 'center', w - 30);
    const bh = 50, by = Hh - bh - 14 - platform.safeBottom(), rh = clamp(Hh * 0.1, 60, 84), py = by - rh * 2 - 8, a0 = cy + ch + 34;
    const r = Math.min(w * 0.47, (py - a0 - 8) / 2.02); can = { x: cx, y: a0 + (py - a0) / 2 - 2, r };
    tray(can.x, can.y, r, true); if (pool.draw()) mid = pool.read();
    if (c && c.step !== 'line') { // show the two sides pulled apart
      for (const side of [true, false]) {
        const gone = c.step === 'toss' && c.side === side, e = gone ? c.t : 0, o = 5 + e * r * 0.7, sg = side ? 1 : -1, a = Math.atan2(c.ny, c.nx);
        g.save(); disc(can.x, can.y, r); g.translate(c.nx * sg * o, c.ny * sg * o); g.globalAlpha = 1 - e; g.save(); g.translate(c.px, c.py); g.rotate(a); g.beginPath(); g.rect(side ? 0 : -r * 3, -r * 3, r * 3, r * 6); g.restore(); g.clip(); paintLayer(can.x, can.y, r); g.restore();
      }
    } else { g.save(); disc(can.x, can.y, r); paintLayer(can.x, can.y, r); g.restore(); }
    g.globalAlpha = c ? 0.35 : 1; ring(can.x, can.y, r, tc); g.globalAlpha = 1;
    hit('can', can.x - r, can.y - r, r * 2, r * 2, null, 'stir');
    if (c && c.step === 'line' && c.x1 !== undefined) { const dx = c.x1 - c.x0, dy = c.y1 - c.y0, l = Math.hypot(dx, dy) || 1; g.save(); disc(can.x, can.y, r); g.beginPath(); g.moveTo(c.x0 - dx / l * r * 3, c.y0 - dy / l * r * 3); g.lineTo(c.x0 + dx / l * r * 3, c.y0 + dy / l * r * 3); g.lineWidth = 7; g.strokeStyle = '#fff'; g.stroke(); g.lineWidth = 3; g.strokeStyle = INK; g.stroke(); g.restore(); }
    if (!c && !S.sheet) { const rx = can.x + r * 0.72, ry = can.y - r * 0.72; if (tool.on) drawStick(tool.x, tool.y, r * 0.8, tool.c || null); else if (S.n && Hh > 560) drawStick(rx, ry, r * 0.55, tool.c || null); }
    const cw = (w - 16) / 5; g.globalAlpha = c ? 0.3 : 1; const ga = g.globalAlpha;
    PAINTS.forEach((p, i) => { const bx = x + 8 + (i % 5) * cw, yy = py + Math.floor(i / 5) * rh, off = S.hint && !S.target[i]; g.globalAlpha = off ? 0.25 : ga; bottle(bx, yy + (held('p' + i) ? 4 : 0), cw, rh, p, 0, S.hint && S.target[i] && !c); if (!c) hit('p' + i, bx, yy, cw, rh, () => addDab(i, bx + cw / 2, yy), 'fire'); });
    { const ux = x + 8 + 4 * cw, uy = py + rh, off = !undoStack.length || c; g.globalAlpha = off ? 0.3 : 1; const mx = ux + cw / 2, my = uy + rh * 0.46; g.strokeStyle = INK; g.lineWidth = 3.2; g.lineCap = g.lineJoin = 'round'; g.beginPath(); g.moveTo(mx - 4, my - 13); g.lineTo(mx - 11, my - 6); g.lineTo(mx - 4, my + 1); g.moveTo(mx - 10, my - 6); g.lineTo(mx + 3, my - 6); g.arc(mx + 3, my + 2, 8, -Math.PI / 2, Math.PI / 2); g.lineTo(mx - 5, my + 10); g.stroke(); tx('Undo', mx, uy + rh * 0.875, 13, INK, 500, 'center'); g.globalAlpha = 1; if (!off) hit('undo', ux, uy, cw, rh, undo); }
    if (c) button('cancel', 'Cancel split', x + pad, by, w - pad * 2, bh, () => { if (S.cut && S.cut.step !== 'toss') S.cut = null; });
    else {
      const sw = (w - pad * 2 - 24) * 0.215, X2 = k => x + pad + (sw + 8) * k; button('wipe', 'Wipe', X2(0), by, sw, bh, wipe, '', !S.n); button('split', 'Split', X2(1), by, sw, bh, split, '', !S.n); button('hint', 'Hint', X2(2), by, sw, bh, hint, '', S.hint);
      button('done', 'Done', X2(3), by, w - pad * 2 - (sw + 8) * 3, bh, submit, 'go', mid.cov < 0.6);
    }
    for (const f of flying) { const t = f.t, p = spot(f.i), px = lerp(f.x0, can.x + (p[0] - N / 2) * sc(), t), yy = lerp(f.y0, can.y + (p[1] - N / 2) * sc(), t) - Math.sin(t * Math.PI) * 46; g.beginPath(); g.arc(px, yy, 11, 0, 7); g.fillStyle = PAINTS[f.i].hex; g.fill(); g.beginPath(); g.arc(px - 3, yy - 4, 2.6, 0, 7); g.fillStyle = 'rgba(255,255,255,.7)'; g.fill(); }
    if (S.sheet) sheet();
  }
  function recipe(d, x, y, w) {
    const l = []; d.forEach((n, i) => { if (n) l.push(i); }); let cx = x;
    const gap = Math.min(118, w / l.length); l.forEach(i => { g.beginPath(); g.arc(cx + 8, y, 8, 0, 7); g.fillStyle = PAINTS[i].hex; g.fill(); g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,.25)'; g.stroke(); tx(d[i] + ' ' + PAINTS[i].n, cx + 21, y + 1, 14, INK, 500, 'left', gap - 25); cx += gap; });
  }
  function sheet() {
    const s = S.sheet, { x, w } = col, full = S.mode === 'daily' || s.n === 3, h = 292 + platform.safeBottom(), e = platform.reduced ? 1 : 1 - Math.pow(1 - clamp(s.t / 0.35, 0, 1), 3), y = Hh - h * e;
    hits = hits.filter(q => q.id === 'home' || q.id === 'snd');
    rr(x, y, w, h + 30, 22); g.fillStyle = CARD; g.fill(); g.strokeStyle = LINE; g.lineWidth = 1; g.stroke();
    const c = platform.reduced ? 1 : clamp((s.t - 0.2) / 0.6, 0, 1), v = s.s * (1 - Math.pow(1 - c, 3));
    tx((c >= 1 ? fmt(s.s) : v.toFixed(1)) + '%', x + 20, y + 52, 50, INK, 900, 'left', w * 0.5);
    for (let i = 0; i < 3; i++) { const on = i < s.n && s.t > 0.3 + i * 0.17, p = on ? clamp((s.t - 0.3 - i * 0.17) / 0.2, 0, 1) : 1; star(x + w - 132 + i * 46, y + 50, 17 * (on ? 1 + 0.35 * Math.sin(p * Math.PI) : 1), on); }
    wrap(s.tip, x + 20, y + 98, 16, INK, 500, 'left', w - 40);
    if (full) { tx('The recipe, in parts', x + 20, y + 154, 14, MUTE, 500); recipe(S.target, x + 20, y + 180, w - 40); }
    else { tx('Best on this color: ' + fmt(S.best) + '%', x + 20, y + 154, 14, MUTE, 500); tx(S.best >= PASS ? 'Good enough to move up.' : 'You need ' + PASS + '% to keep your run going.', x + 20, y + 179, 14, MUTE, 500, 'left', w - 40); }
    if (s.t < 0.3 && !platform.reduced) return;
    const by = y + 214;
    if (S.mode === 'daily') button('next', day.r.length >= 5 ? 'See today’s results' : 'Next color', x + 18, by, w - 36, 54, next, 'go');
    else { button('keep', 'Keep mixing', x + 18, by, (w - 46) / 2, 54, () => { S.sheet = null; }); button('next', 'Next color', x + 28 + (w - 46) / 2, by, (w - 46) / 2, 54, next, 'go'); }
  }
  function summary(top) {
    const { x, w } = col; head('Today’s results', '', top); const set = S.set, a = avg(day.r), foot = Hh - 148 - platform.safeBottom();
    tx(fmt(a) + '%', x + 20, top + 92, 60, INK, 900, 'left', w * 0.6); tx('average', x + 22, top + 134, 16, MUTE, 500);
    const s = liveStreak(); tx('' + s, x + w - 20, top + 92, 60, INK, 900, 'right'); tx('day streak', x + w - 22, top + 134, 16, MUTE, 500, 'right');
    const y0 = top + 162, rh = Math.min(82, (foot - y0) / 5);
    day.r.forEach((r, i) => { const y = y0 + i * rh, cw = Math.min(150, w * 0.36); splitChip(x + 18, y, cw, rh - 10, css(kRgb(mixK(set[i]))), css(r.c)); tx(nameFor(set[i]), x + cw + 32, y + (rh - 10) / 2 - 9, 16, INK, 700, 'left', w - cw - 110); for (let k = 0; k < 3; k++) star(x + cw + 39 + k * 19, y + (rh - 10) / 2 + 13, 6.5, k < starsFor(r.s)); tx(fmt(r.s) + '%', x + w - 20, y + (rh - 10) / 2, 18, INK, 700, 'right'); });
    if (on) { const hw = (w - 46) / 2; button('board', 'See the leaderboard', x + 18, foot + 8, w - 36, 54, () => goBoard(), 'go'); button('share', 'Copy my result', x + 18, foot + 74, hw, 50, share); button('endless', 'Endless', x + 28 + hw, foot + 74, hw, 50, goEndless); }
    else { button('share', 'Copy my result', x + 18, foot + 8, w - 36, 54, share, 'go'); button('endless', 'Endless mixing', x + 18, foot + 74, w - 36, 50, goEndless); }
  }
  function board(top) {
    const { x, w } = col, cx = x + w / 2, hw = (w - 36) / 2, y0 = top + 112, y1 = Hh - 86 - platform.safeBottom(), today = B.tab === 'today', mineDone = day.r.length >= 5, rows = B.rows;
    // list first, then everything that sits over its edges
    const colW = w - 36, RH = 62, OPEN = 74; let y = y0 + 6 - B.y, rank = 0, prev = null;
    if (rows && rows.length) {
      hit('list', x, y0, w, y1 - y0, null, 'scroll'); g.save(); g.beginPath(); g.rect(x, y0, w, y1 - y0); g.clip();
      rows.forEach((r, i) => {
        const done = !today || r.s.length === 5, val = today ? r.avg : r.run, open = B.open === r.id && today && done, h = RH + (open ? OPEN : 0), mine = r.id === on.id();
        if (val !== prev) rank = i + 1; prev = val; r.at = [y, h];
        if (y < y1 && y + h > y0) {
          rr(x + 18, y, colW, h - 8, 13); g.fillStyle = CARD; g.fill(); if (mine) { g.lineWidth = 3; g.strokeStyle = GO; g.stroke(); }
          const my = y + (RH - 8) / 2, medal = done && rank < 4 ? ['#f2b600', '#b9c0c4', '#cf8a52'][rank - 1] : null;
          if (medal) { g.beginPath(); g.arc(x + 43, my, 15, 0, 7); g.fillStyle = medal; g.fill(); } tx(done ? '' + rank : '\u2013', x + 43, my + 1, 16, INK, 700, 'center');
          tx(r.name + (mine ? ' (you)' : ''), x + 70, my - (today ? 9 : 0), 16, INK, 700, 'left', w - 190);
          if (today) for (let k = 0; k < 5; k++) { rr(x + 70 + k * 23, my + 6, 19, 8, 4); g.fillStyle = k < r.s.length ? ['#e0533f', '#f08a24', '#f2c230', '#23945f'][starsFor(r.s[k])] : '#dcdedd'; g.fill(); }
          if (today) tx(done ? fmt(+r.avg || 0) + '%' : r.s.length + ' of 5', x + w - 34, my + 1, done ? 20 : 15, done ? INK : MUTE, done ? 700 : 500, 'right');
          else { tx('' + r.run, x + w - 34, my - 6, 20, INK, 700, 'right'); tx('in a row', x + w - 34, my + 13, 13, MUTE, 500, 'right'); }
          if (open) { const cw = (colW - 28 - 24) / 5, set = dailySet(day.d); r.s.forEach((v, k) => { const bx = x + 32 + k * (cw + 6), by = y + RH - 8; splitChip(bx, by, cw, 36, css(kRgb(mixK(set[k]))), (r.c || [])[k] || '#888'); tx(Math.round(v) + '%', bx + cw / 2, by + 51, 13, INK, 500, 'center'); }); }
        }
        y += h;
      });
      g.restore(); B.max = Math.max(0, y + B.y - y1 + 4); B.y = clamp(B.y, 0, B.max);
    } else {
      const m = rows === undefined ? ['Getting scores\u2026', ''] : rows === null ? ['Can\u2019t reach the leaderboard', 'Check your connection and try again.'] : today ? ['Nobody\u2019s played today yet', 'Finish a color and you\u2019re on the board.'] : ['No runs yet', 'Get 85% or better in Endless to start one.'];
      tx(m[0], cx, (y0 + y1) / 2 - 24, 19, INK, 700, 'center', w - 40); tx(m[1], cx, (y0 + y1) / 2 + 4, 15, MUTE, 500, 'center', w - 40); if (rows === null) button('retry', 'Try again', cx - 70, (y0 + y1) / 2 + 28, 140, 48, () => goBoard(B.tab));
    }
    head('Leaderboard', '', top);
    rr(x + 18, top + 54, w - 36, 48, 14); g.fillStyle = '#cfd1cf'; g.fill();
    [['today', 'Today\u2019s 5'], ['run', 'Endless runs']].forEach(([id, s], i) => { const bx = x + 18 + i * hw; if (B.tab === id) { rr(bx + 4, top + 58, hw - 8, 40, 11); g.fillStyle = CARD; g.fill(); } tx(s, bx + hw / 2, top + 79, 15, INK, 700, 'center'); hit('tab' + id, bx, top + 54, hw, 48, () => { if (B.tab !== id) goBoard(id); }); });
    const by = y1 + 16; if (today && !mineDone) button('daily', day.r.length ? 'Finish today\u2019s colors' : 'Play today\u2019s 5 colors', x + 18, by, w - 36, 52, () => gate(() => { leaveBoard(); goDaily(); }), 'go');
    else if (today) button('share', 'Copy my result', x + 18, by, w - 36, 52, share, 'go'); else button('endless', 'Play endless', x + 18, by, w - 36, 52, () => gate(() => { leaveBoard(); goEndless(); }), 'go');
  }

  /* ---------- loop and input ---------- */
  let lastT = 0;
  function frame(ms) {
    const dt = Math.min(0.05, (ms - lastT) / 1000 || 0); lastT = ms; T += dt; hits = [];
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalAlpha = 1; g.fillStyle = BG; g.fillRect(0, 0, W, Hh);
    for (const f of flying) f.t += dt / (platform.reduced ? 0.05 : 0.26); flying.filter(f => f.t >= 1).forEach(land); flying = flying.filter(f => f.t < 1);
    if (S.cut && S.cut.step === 'toss') { S.cut.t += dt / (platform.reduced ? 0.05 : 0.4); if (S.cut.t >= 1) { const c = S.cut, p = toCell(c.px, c.py); keep(); pool.toss(p[0], p[1], c.nx, c.ny, c.side); S.cut = null; } }
    if (S.sheet) S.sheet.t += dt;
    ({ home, play, summary, board })[S.scr](platform.safeTop());
    for (const p of fx) { p.t += dt; p.vy += 1300 * dt; p.x += p.vx * dt; p.y += p.vy * dt; g.beginPath(); g.arc(p.x, p.y, p.r, 0, 7); g.fillStyle = p.c; g.fill(); } fx = fx.filter(p => p.t < 1.6);
    if (toast) { toast.t += dt; if (toast.t > 2.2) toast = null; else { g.font = '700 15px ' + F; const tw = Math.min(col.w - 24, g.measureText(toast.m).width + 34), ty = platform.safeTop() + 3; rr(col.x + col.w / 2 - tw / 2, ty, tw, 42, 21); g.fillStyle = INK; g.fill(); tx(toast.m, col.x + col.w / 2, ty + 22, 15, '#fff', 700, 'center', tw - 24); } }
  }
  const at = (x, y) => { for (let i = hits.length - 1; i >= 0; i--) { const h = hits[i]; if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h; } };
  function pointer(type, id, x, y) {
    if (type === 'down') {
      const h = at(x, y); if (!h) return; const d = down[id] = { id: h.id, h, x, y };
      if (h.onDown === 'fire') h.fn(); else if (h.onDown === 'scroll') d.y0 = B.y;
      else if (h.onDown === 'stir') {
        const c = S.cut; if (c) { if (c.step === 'line') { c.x0 = x; c.y0 = y; c.x1 = undefined; d.cut = true; } else if (c.step === 'pick') tossSide((x - c.px) * c.nx + (y - c.py) * c.ny > 0); return; }
        if (tool.on || Math.hypot(x - can.x, y - can.y) > can.r * 1.02) return; d.stir = true; tool.on = true; tool.x = x; tool.y = y;
      }
    } else if (type === 'move') {
      const d = down[id]; if (!d) return;
      if (d.y0 !== undefined) { if (Math.abs(y - d.y) > 8) d.moved = true; if (d.moved) B.y = clamp(d.y0 + d.y - y, 0, B.max); return; }
      if (d.cut && S.cut && S.cut.step === 'line') { S.cut.x1 = x; S.cut.y1 = y; return; }
      if (!d.stir || S.sheet || S.cut) return;
      const l = Math.hypot(x - can.x, y - can.y), m = can.r * 0.86; if (l > m) { x = can.x + (x - can.x) * m / l; y = can.y + (y - can.y) * m / l; }
      const a = toCell(tool.x, tool.y), b = toCell(x, y); if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.4) return;
      if (!d.saved) { d.saved = true; if (S.n) keep(); } pool.stroke(a[0], a[1], b[0], b[1]); tool.x = x; tool.y = y;
    } else {
      const d = down[id]; delete down[id]; if (!d) return; if (d.stir) { tool.on = false; return; }
      if (d.y0 !== undefined) { const r = type === 'up' && !d.moved && B.tab === 'today' && (B.rows || []).find(q => q.at && y >= q.at[0] && y < q.at[0] + q.at[1] - 8); if (r && r.s.length === 5) { if (day.r.length < 5) say('Finish today\u2019s 5 to see their mixes'); else B.open = B.open === r.id ? null : r.id; } return; }
      if (d.cut) { const c = S.cut; if (!c || c.step !== 'line' || c.x1 === undefined) return; const dx = c.x1 - c.x0, dy = c.y1 - c.y0, l = Math.hypot(dx, dy); if (l < 24) { c.x1 = undefined; return; } c.nx = -dy / l; c.ny = dx / l; c.px = c.x0; c.py = c.y0; c.step = 'pick'; snd(420, 0.08, 'triangle', 0.12); return; }
      if (type === 'up' && !d.h.onDown) { const h = at(x, y); if (h && h.id === d.id && h.fn) h.fn(); }
    }
  }
  function key(k) {
    if (S.scr === 'play' && !S.sheet) { if (k >= '1' && k <= '9') { const h = hits.find(q => q.id === 'p' + (k - 1)); if (h) h.fn(); } else if (k === 'Backspace') undo(); else if (k === 'Enter') submit(); else if (k === 'h') hint(); else if (k === 's') split(); }
    else if (k === 'Enter') { const h = hits.find(q => q.id === (S.sheet ? 'next' : S.scr === 'home' || S.scr === 'board' ? 'daily' : 'endless')); if (h) h.fn(); }
    if (k === 'l' && on && S.scr !== 'play') goBoard();
    if (S.scr === 'board' && (k === 'ArrowDown' || k === 'ArrowUp')) B.y = clamp(B.y + (k === 'ArrowDown' ? 62 : -62), 0, B.max);
    if (k === 'Escape') { if (S.cut) S.cut = null; else goHome(); }
  }
  function resize(w, h, ratio) { W = w; Hh = h; dpr = ratio; canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); col.w = Math.min(w, 480, Math.max(340, h * 0.72)); col.x = (w - col.w) / 2; if (S.cut) S.cut = null; }
  art();
  return {
    frame, pointer, key, resize, adopt,
    wheel: dy => { if (S.scr === 'board') B.y = clamp(B.y + dy, 0, B.max); },
    snapshot: () => ({ scr: S.scr, mode: S.mode, target: S.target, n: S.n, paint: S.scr === 'play' ? pool.copy().map(a => Array.from(a, v => Math.round(v * 1e4) / 1e4)) : null }),
    restore(o) { if (!o || o.scr !== 'play' || !o.target) return; if (o.mode === 'daily') { goDaily(); if (S.scr !== 'play') return; } else { S.mode = 'endless'; startRound(o.target); } if (o.paint && o.paint.length === 5 && o.paint[0].length === N * N) { pool.paste(o.paint); S.n = o.n || 1; } },
    _t: { S, B, hits: () => hits, day: () => day, can: () => can, mid: () => mid, pool, sc },
  };
}
root.TintShop = { create, _lib: { PAINTS, mixK, kRgb, hexOf, lab, dE, labOf, dailySet, makeTarget, rngFrom, nameFor, Pool, spot, DAB, N, starsFor } };
})(typeof globalThis !== 'undefined' ? globalThis : this);
