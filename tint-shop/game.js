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
  // Impasto: brush grooves and wet gloss at twice the paint's resolution, plus a soft shadow.
  const N2 = N * 2, M2 = N2 * N2, G = new Float32Array(M2), H2 = new Float32Array(M2), hl = new Float32Array(M), gl = makeCanvas(N2, N2), gg = gl.getContext('2d'), gi = gg.createImageData(N2, N2), shd = makeCanvas(40, 40), sg = shd.getContext('2d');
  const bristle = new Float32Array(160); for (let i = 0; i < 160; i++) { const u = (i - 80) / 2; bristle[i] = 0.20 * Math.sin(u * 0.95 + 0.3) + 0.15 * Math.sin(u * 0.55 + 1.1) + 0.11 * Math.sin(u * 1.45 + 2); }
  const GL = 128, gloss = new Int16Array(GL * GL); { // light for every slope, worked out once: two softboxes and a key light
    const st = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }, box = (x, y, a, b, c, d, e) => st(a - e, a + e, x) * (1 - st(b - e, b + e, x)) * st(c - e, c + e, y) * (1 - st(d - e, d + e, y));
    for (let j = 0; j < GL; j++) for (let i = 0; i < GL; i++) { const a = (i - 64) / 32, b = (j - 64) / 32, l = 1 / Math.sqrt(a * a + b * b + 1), nx = -a * l, ny = -b * l, X1 = 2 * l * nx, Y1 = 2 * l * ny, d = -nx * 0.5 - ny * 0.66; gloss[j * GL + i] = Math.round(255 * clamp(0.9 * box(X1, Y1, -0.8, -0.24, -0.92, -0.3, 0.09) + 0.4 * box(X1, Y1, 0.3, 0.46, -0.7, 0.4, 0.07) + (d > 0 ? d * 0.3 : d * 0.62), -0.6, 0.95)); }
  }
  // Pixel: 3x3 cells of paint per block, so the colour you see is the colour you mixed.
  const Q = N / 3, px = makeCanvas(Q, Q), pg = px.getContext('2d'), pi = pg.createImageData(Q, Q);
  let dirX = 1, dirY = 0, last = '';
  const P = {
    cv, gl, shd, px, awake: 2, V,
    reset() { X.forEach(a => a.fill(0)); G.fill(0); P.awake = 2; },
    copy: () => [...X.map(a => a.slice()), G.slice()],
    paste(o) { X.forEach((a, i) => a.set(o[i])); if (o[5]) G.set(o[5]); else G.fill(0); P.awake = 4; },
    groove(x0, y0, x1, y1) { // the brush leaves ridges along the way it travelled
      let dx = x1 - x0, dy = y1 - y0; const l = Math.hypot(dx, dy); if (l < 0.01) return; const same = (dx * dirX + dy * dirY) / l; dx /= l; dy /= l; if (same > 0.3) { dx = dirX * 0.6 + dx * 0.4; dy = dirY * 0.6 + dy * 0.4; const m = Math.hypot(dx, dy); dx /= m; dy /= m; } dirX = dx; dirY = dy;
      const ax = x0 * 2 + 0.5, ay = y0 * 2 + 0.5, bx = x1 * 2 + 0.5, by = y1 * 2 + 0.5, R = 27, sx = bx - ax, sy = by - ay, L2 = sx * sx + sy * sy, i0 = Math.max(0, Math.min(ax, bx) - R | 0), i1 = Math.min(N2 - 1, Math.max(ax, bx) + R | 0), j0 = Math.max(0, Math.min(ay, by) - R | 0), j1 = Math.min(N2 - 1, Math.max(ay, by) + R | 0);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const t = clamp(((i - ax) * sx + (j - ay) * sy) / L2, 0, 1), ex = i - ax - sx * t, ey = j - ay - sy * t, q = (ex * ex + ey * ey) / (R * R); if (q >= 1) continue; const u = (j - by) * dx - (i - bx) * dy, p = j * N2 + i; G[p] += (bristle[clamp(u * 2 + 80, 0, 159) | 0] - G[p]) * Math.min(1, (1 - q) * 1.2) * 0.7; }
    },
    total() { let t = 0; for (let i = 0; i < M; i++) t += V[i]; return t; },
    dab(x, y, paint, vol) {
      const R = 11, cells = []; let sum = 0;
      for (let j = Math.floor(y - R - 2); j <= y + R + 2; j++) for (let i = Math.floor(x - R - 2); i <= x + R + 2; i++) {
        const p = j * N + i; if (i < 0 || j < 0 || i >= N || j >= N || !inR[p]) continue;
        const a = Math.atan2(j - y, i - x), q = Math.hypot(i - x, j - y) / (R * (1 + 0.08 * Math.sin(a * 3 + x) + 0.05 * Math.sin(a * 5 + y)));
        if (q < 1) { const h = Math.sqrt(1 - q * q); cells.push([p, h]); sum += h; }
      }
      for (const [p, h] of cells) { const v = h / sum * vol, s = v * paint.w; V[p] += v; S[p] += s; for (let k = 0; k < 3; k++) X[2 + k][p] += s * paint.k[k]; }
      for (let j = Math.max(0, y * 2 - 26 | 0); j < Math.min(N2, y * 2 + 27); j++) for (let i = Math.max(0, x * 2 - 26 | 0); i < Math.min(N2, x * 2 + 27); i++) { const q = Math.hypot(i - x * 2, j - y * 2); if (q < 26) { const t = 1 - q / 26; G[j * N2 + i] = lerp(G[j * N2 + i], 0.34 * Math.sin(q * 0.5 + Math.atan2(j - y * 2, i - x * 2)) , Math.min(1, t * 2)); } }
      P.awake = 110;
    },
    /* Push paint along a stroke. Paint under the tip travels with it, paint beside it lags and
       streaks, and neighbours blend a little on every pass. Nothing outside the brush changes. */
    stroke(x0, y0, x1, y1) {
      P.groove(x0, y0, x1, y1);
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
    toss(x, y, nx, ny, side) { for (let j = 0, p = 0; j < N; j++) for (let i = 0; i < N; i++, p++) if (((i - x) * nx + (j - y) * ny > 0) === side) { for (let k = 0; k < 5; k++) X[k][p] = 0; const o = j * 2 * N2 + i * 2; G[o] = G[o + 1] = G[o + N2] = G[o + N2 + 1] = 0; } P.awake = 110; },
    /* Reads only the centre circle. With a target, also scores it cell by cell, so streaks and bare spots cost points. */
    read(target) {
      let n = 0, dev = 0, sc = 0; const L = [0, 0, 0], a = [0, 0, 0]; let s = 0, v = 0;
      for (const p of hole) if (V[p] > 0.015) { n++; v += V[p]; s += S[p]; for (let k = 0; k < 3; k++) { a[k] += X[2 + k][p]; L[k] += refl(X[2 + k][p] / S[p]); } }
      const cov = n / hole.length; if (!n) return { cov: 0, rgb: null, dev: 0, s: 0 };
      const rgb = L.map(z => Math.round(clamp(toS(z / n), 0, 255))), mid = lab(rgb);
      for (const p of hole) if (V[p] > 0.015) { const l = lab([2, 3, 4].map(k => toS(refl(X[k][p] / S[p])))); dev += Math.hypot(l[0] - mid[0], l[1] - mid[1], l[2] - mid[2]); if (target) sc += closeness(dE(l, target)); }
      return { cov, rgb, dev: dev / n, s: Math.round(sc / hole.length * 10) / 10, mass: { v, s, a } };
    },
    draw(mode) {
      if (mode !== last) { last = mode; P.awake = Math.max(P.awake, 2); }
      if (P.awake <= 0) return false; P.awake--; P.settle(); P.settle(); if (mode === 'pixel') { P.blocks(); return true; } const D = img.data, flat = mode === 'impasto' ? 0 : 1;
      const cv1 = q => V[q] > 0.03 ? 1 : V[q] < 0.006 ? 0 : (V[q] - 0.006) / 0.024;
      const hgt = q => { const v = V[q]; return v <= 0 ? 0 : v > 1.6 ? 2.4 : 1.5 * Math.sqrt(v); };
      for (let j = 0, p = 0; j < N; j++) for (let i = 0; i < N; i++, p++) {
        const o = p * 4, v = V[p]; if (v < 0.006) { D[o + 3] = 0; continue; }
        const gx = hgt(i < N - 1 ? p + 1 : p) - hgt(i ? p - 1 : p), gy = hgt(j < N - 1 ? p + N : p) - hgt(j ? p - N : p), lit = (gx * 0.5 + gy * 0.75) * lum[p] * flat;
        const z = clamp(lit - 0.16, 0, 1), spec = z * z * 170, sh = 1 + clamp(lit, -0.8, 0.7) * 0.2, s = S[p];
        for (let q = 0; q < 3; q++) { const k = X[2 + q][p] / s; D[o + q] = LUT[clamp((1 + k - Math.sqrt(k * k + 2 * k)) * 2048, 0, 2048) | 0] * sh + spec; }
        D[o + 3] = 255 * (cv1(p) * 2 + (i ? cv1(p - 1) : 0) + (i < N - 1 ? cv1(p + 1) : 0) + (j ? cv1(p - N) : 0) + (j < N - 1 ? cv1(p + N) : 0)) / 6; // soft edge
      }
      g.putImageData(img, 0, 0); if (!flat) P.wet(); return true;
    },
    wet() {
      for (let p = 0; p < M; p++) { const v = V[p]; hl[p] = v < 0.006 ? 0 : v > 1.8 ? 3.5 : v < 0.12 ? v * 7.5 : 0.9 + 1.94 * Math.sqrt(v - 0.12); }
      const D = gi.data;
      for (let j = 1; j < N2 - 1; j++) { const fy = (j - 0.5) / 2, y = fy | 0, v = fy - y, y1 = y < N - 1 ? y + 1 : y; for (let i = 1; i < N2 - 1; i++) { const fx = (i - 0.5) / 2, x = fx | 0, u = fx - x, o = y * N + x, q = y1 * N + x, e = x < N - 1 ? 1 : 0, a = (hl[o] * (1 - u) + hl[o + e] * u) * (1 - v) + (hl[q] * (1 - u) + hl[q + e] * u) * v, p = j * N2 + i; H2[p] = a > 0 ? a + G[p] * (a > 1 ? 1 : a) : 0; } }
      for (let j = 2; j < N2 - 2; j++) for (let i = 2; i < N2 - 2; i++) {
        const p = j * N2 + i, o = p * 4; if (H2[p] <= 0.02) { D[o + 3] = 0; continue; }
        const a = clamp((H2[p + 1] - H2[p - 1]) * 32 + 64, 0, 127) | 0, b = clamp((H2[p + N2] - H2[p - N2]) * 32 + 64, 0, 127) | 0, l = gloss[b * GL + a] * lum[(j >> 1) * N + (i >> 1)] * (H2[p] < 0.4 ? H2[p] * 2.5 : 1);
        D[o] = D[o + 1] = D[o + 2] = l > 0 ? 255 : 0; D[o + 3] = l > 0 ? l : -l;
      }
      gg.putImageData(gi, 0, 0);
      sg.globalCompositeOperation = 'source-over'; sg.clearRect(0, 0, 40, 40); sg.imageSmoothingEnabled = true; sg.imageSmoothingQuality = 'high'; sg.drawImage(cv, 0, 0, 40, 40); sg.globalCompositeOperation = 'source-in'; sg.fillStyle = '#1b1f45'; sg.fillRect(0, 0, 40, 40);
    },
    blocks() {
      const D = pi.data, on = new Uint8Array(Q * Q);
      for (let j = 0; j < Q; j++) for (let i = 0; i < Q; i++) {
        let v = 0, s = 0, a = 0, b = 0, c2 = 0; for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) { const p = (j * 3 + y) * N + i * 3 + x; v += V[p]; s += S[p]; a += X[2][p]; b += X[3][p]; c2 += X[4][p]; }
        const o = (j * Q + i) * 4; if (v < 0.12) { D[o + 3] = 0; continue; } on[j * Q + i] = 1; D[o] = toS(refl(a / s)); D[o + 1] = toS(refl(b / s)); D[o + 2] = toS(refl(c2 / s)); D[o + 3] = 255;
      }
      for (let j = 1; j < Q - 1; j++) for (let i = 1; i < Q - 1; i++) { const p = j * Q + i, o = p * 4; if (!on[p]) continue; if (!on[p - Q]) for (let k = 0; k < 3; k++) D[o + k] += (255 - D[o + k]) * 0.45; else if (!on[p + Q]) for (let k = 0; k < 3; k++) D[o + k] *= 0.68; }
      pg.putImageData(pi, 0, 0);
    },
  };
  return P;
}

/* ---------- game ---------- */
const MAXDABS = 12, DARK = '#17181a';
/* A theme is colours, two fonts and a drawing style. Rules, scores and paint behave the same in all of them. */
const THEMES = {
  impasto: { id: 'impasto', name: 'Impasto', ink: '#14162b', bg: '#ffffff', card: '#ffffff', mute: '#585b73', line: '#d5d8e6', go: '#1f3df0', goS: '#1228a8', track: '#e6e8f2', off: '#dfe1ec', empty: '#f1f2f8', round: 1.5, disp: ['Unbounded', 700, 0.8], body: ['Outfit', 0, 1.03] },
  pixel: { id: 'pixel', name: 'Pixel', ink: '#fff1e8', bg: '#1d2b53', card: '#111a38', mute: '#b3bbdb', line: '#5f78b8', go: '#008751', goS: '#00e436', track: '#0c1330', off: '#3a4a7c', empty: '#2a3a6b', round: 0, disp: ['"Press Start 2P"', 400, 0.62], body: ['"Jersey 15"', 400, 1.32] },
  simple: { id: 'simple', name: 'Simple', ink: '#17181a', bg: '#dfe0de', card: '#ffffff', mute: '#55585c', line: '#c3c5c4', go: '#0b6b4b', goS: '#06432f', track: '#cfd1cf', off: '#dcdedd', empty: '#eef0ef', round: 1, disp: ['Rubik', 0, 1], body: ['Rubik', 0, 1] },
};
let TH, INK, BG, CARD, MUTE, LINE, GO;
const useTheme = t => { TH = t; INK = t.ink; BG = t.bg; CARD = t.card; MUTE = t.mute; LINE = t.line; GO = t.go; };
useTheme(THEMES.impasto);
const spot = i => { const a = -Math.PI / 2 + i * Math.PI * 2 / 9; return [N / 2 + Math.cos(a) * SLOT, N / 2 + Math.sin(a) * SLOT, a]; };
function create(canvas, platform) {
  let g = canvas.getContext('2d'); const pool = Pool(platform.makeCanvas), mainPool = pool;
  const fontOf = (wt, size, disp) => { const f = disp || wt === 900 ? TH.disp : TH.body; return (f[1] || wt || 500) + ' ' + size * f[2] + 'px ' + f[0] + ', "Avenir Next", "Segoe UI", sans-serif'; };
  let W = 360, Hh = 640, dpr = 1, T = 0, hits = [], down = {}, flying = [], fx = [], toast = null, undoStack = [], mid = { cov: 0, rgb: null, dev: 0 };
  let S = { scr: 'home', mode: 'endless', i: 0, target: null, n: 0, hint: false, sheet: null, best: 0, cut: null };
  let tool = { x: 0, y: 0, on: false }, can = { x: 0, y: 0, r: 100 };
  const load = (k, d) => { try { return Object.assign(d, JSON.parse(platform.get(k) || '{}')); } catch (e) { return d; } };
  const save = (k, v) => { try { platform.set(k, JSON.stringify(v)); } catch (e) { } };
  const st = load('tintshop_stats2', { streak: 0, last: 0, run: 0, bestRun: 0, snd: true });
  let day = load('tintshop_daily2', { d: 0, r: [] });
  function setTheme(id) { useTheme(THEMES[id] || THEMES.impasto); try { platform.set('tintshop_theme', TH.id); } catch (e) { } pool.awake = Math.max(pool.awake, 2); if (platform.themed) platform.themed(TH); }
  const today = () => dayKey(platform.now());
  const yesterday = () => { const d = new Date(platform.now()); d.setDate(d.getDate() - 1); return dayKey(d.getTime()); };
  function freshDay() { if (day.d !== today()) day = { d: today(), r: [] }; }
  const liveStreak = () => st.last === today() || st.last === yesterday() ? st.streak : 0;
  const snd = (f, d, type, v) => { if (st.snd && platform.tone) platform.tone(f, d, TH.id === 'pixel' ? 'square' : type, TH.id === 'pixel' ? v * 0.3 : v); };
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
  function art(pl) { // title picture: dabs around the edge, dragged into the middle
    const pool = pl || mainPool; pool.reset(); [0, 1, 2, 3, 4, 5, 6, 7].forEach(i => { const p = spot(i); pool.dab(p[0], p[1], PAINTS[i], DAB * 1.25); });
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
  function rr(x, y, w, h, r) { r = Math.min(r * TH.round, w / 2, h / 2); g.beginPath(); if (!r) { g.rect(x, y, w, h); return; } g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function tx(s, x, y, size, col, wt, al, max, disp) {
    g.textAlign = al || 'left'; g.textBaseline = 'middle'; g.fillStyle = col || INK; g.font = fontOf(wt, size, disp);
    if (max) { const w = g.measureText(s).width; if (w > max) g.font = fontOf(wt, Math.max(9, size * max / w), disp); }
    g.fillText(s, x, y);
  }
  function wrap(s, x, y, size, col, wt, al, max) {
    g.font = fontOf(wt, size); let line = '', n = 0;
    for (const w of s.split(' ')) { if (line && g.measureText(line + ' ' + w).width > max) { tx(line, x, y + n++ * size * 1.35, size, col, wt, al); line = w; } else line = line ? line + ' ' + w : w; }
    tx(line, x, y + n * size * 1.35, size, col, wt, al);
  }
  const hit = (id, x, y, w, h, fn, onDown) => hits.push({ id, x, y, w, h, fn, onDown });
  const held = id => Object.keys(down).some(k => down[k].id === id);
  function button(id, s, x, y, w, h, fn, style, off) {
    const p = held(id) && !off ? 3 : 0, solid = style === 'solid', go = style === 'go';
    g.globalAlpha = off ? 0.38 : 1;
    const fs = h > 50 ? 19 : 16;
    if (TH.id === 'pixel') { // black frame, bright top edge
      g.fillStyle = '#000'; g.fillRect(x, y, w, h + 4); g.fillStyle = go ? GO : '#33477f'; g.fillRect(x + 3, y + 3 + p, w - 6, h - 4); g.fillStyle = go ? TH.goS : '#7f95d1'; g.fillRect(x + 3, y + 3 + p, w - 6, 4);
      tx(s, x + w / 2, y + p + h / 2 + 4, fs, '#fff', 700, 'center', w - 16, h > 50);
    } else {
      if (solid || go) { rr(x, y + 4, w, h, 14); g.fillStyle = go ? TH.goS : '#000'; g.fill(); }
      rr(x, y + p, w, h, 14); g.fillStyle = go ? GO : solid ? INK : CARD; g.fill(); if (!solid && !go) { g.strokeStyle = LINE; g.lineWidth = 1.5; g.stroke(); }
      tx(s, x + w / 2, y + p + h / 2 + 1, fs, solid || go ? '#fff' : INK, 700, 'center', w - 16, true);
    }
    g.globalAlpha = 1; if (!off) hit(id, x, y, w, h + 4, fn);
  }
  function star(x, y, r, on) {
    g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * 0.47 : r; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.closePath();
    g.lineJoin = 'round'; g.lineWidth = r * 0.22; g.fillStyle = g.strokeStyle = on ? '#f2a900' : TH.off; g.fill(); g.stroke();
  }
  function bottle(x, y, w, h, p, n, glow) {
    if (TH.id !== 'simple') {
      if (glow) { rr(x + 2, y + 1, w - 4, h - 2, 12); g.fillStyle = TH.id === 'pixel' ? '#33477f' : '#eef0ff'; g.fill(); g.lineWidth = 3; g.strokeStyle = TH.id === 'pixel' ? '#ffec27' : GO; g.stroke(); }
      const cx = x + w / 2, cy = y + h * 0.4;
      if (TH.id === 'pixel') { const q = Math.max(2, Math.round(h / 22)), bw = q * 12, bh = q * 12, bx = Math.round(cx - bw / 2), by = Math.round(cy - bh / 2 + q); g.fillStyle = '#c2c3c7'; g.fillRect(bx + q * 3, by - q * 2, q * 6, q * 2); g.fillStyle = '#000'; g.fillRect(bx, by, bw, bh); g.fillStyle = p.hex; g.fillRect(bx + q, by + q, bw - q * 2, bh - q * 2); g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(bx + q, by + q, bw - q * 2, q); g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(bx + q, by + bh - q * 2, bw - q * 2, q); }
      else { // a wet blob of paint
        const q = Math.min(w * 0.35, h * 0.33); g.fillStyle = 'rgba(27,31,69,.16)'; g.beginPath(); g.arc(cx + 1, cy + 4, q, 0, 7); g.fill(); g.fillStyle = p.hex; g.beginPath(); g.arc(cx, cy, q, 0, 7); g.fill();
        g.lineCap = 'round'; g.strokeStyle = 'rgba(0,0,0,.16)'; g.lineWidth = q * 0.2; g.beginPath(); g.arc(cx, cy, q * 0.87, 0.1, 1.7); g.stroke(); g.strokeStyle = p === PAINTS[0] ? '#ffffff' : 'rgba(255,255,255,.72)'; g.lineWidth = q * 0.2; g.beginPath(); g.arc(cx, cy, q * 0.64, 3.5, 4.75); g.stroke(); g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(cx + q * 0.42, cy - q * 0.5, q * 0.1, 0, 7); g.fill();
        if (p === PAINTS[0]) { g.strokeStyle = '#c4c8da'; g.lineWidth = 1.3; g.beginPath(); g.arc(cx, cy, q, 0, 7); g.stroke(); }
      }
      tx(p.n, cx, y + h * 0.875, 13, INK, 500, 'center', w - 6); return;
    }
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
    if (TH.id === 'pixel') { const q = Math.max(3, r / 22); for (let k = 0; k < 24; k++) { const a = Math.round(x / q + k) * q, b = Math.round(y / q - k * 0.85) * q; g.fillStyle = '#000'; g.fillRect(a - q, b - q, q * 5, q * 4); } for (let k = 0; k < 24; k++) { const a = Math.round(x / q + k) * q, b = Math.round(y / q - k * 0.85) * q; g.fillStyle = k < 6 ? col || '#c2c3c7' : k < 8 ? '#c2c3c7' : '#ab5236'; g.fillRect(a, b, q * 3, q * 2); } return; }
    if (TH.id === 'impasto') { // a flat brush: bristles, metal, blue handle
      const L = r * 1.5, w = r * 0.2; g.save(); g.translate(x, y); g.rotate(-0.72); g.fillStyle = 'rgba(27,31,69,.18)'; rr(8, -w * 0.3 + 11, L, w * 0.6, 5); g.fill();
      g.fillStyle = col || '#e9d8bd'; g.beginPath(); g.moveTo(-w * 0.15, -w * 0.5); g.quadraticCurveTo(-w * 0.5, 0, -w * 0.15, w * 0.5); g.lineTo(L * 0.2, w * 0.62); g.lineTo(L * 0.2, -w * 0.62); g.closePath(); g.fill(); g.strokeStyle = 'rgba(0,0,0,.16)'; g.lineWidth = 1.1; [-0.3, -0.1, 0.1, 0.3].forEach(k => { g.beginPath(); g.moveTo(0, w * k); g.lineTo(L * 0.19, w * k * 1.25); g.stroke(); });
      g.fillStyle = '#c9cede'; g.fillRect(L * 0.18, -w * 0.64, L * 0.15, w * 1.28); g.fillStyle = '#eef1fa'; g.fillRect(L * 0.18, -w * 0.4, L * 0.15, w * 0.3); g.fillStyle = '#1f3df0'; g.beginPath(); g.moveTo(L * 0.33, -w * 0.5); g.quadraticCurveTo(L * 0.6, -w * 0.62, L, -w * 0.2); g.quadraticCurveTo(L * 1.06, 0, L, w * 0.2); g.quadraticCurveTo(L * 0.6, w * 0.62, L * 0.33, w * 0.5); g.closePath(); g.fill(); g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = w * 0.12; g.lineCap = 'round'; g.beginPath(); g.moveTo(L * 0.4, -w * 0.28); g.quadraticCurveTo(L * 0.6, -w * 0.36, L * 0.9, -w * 0.14); g.stroke(); g.restore(); return;
    }
    const L = r * 1.5, w = r * 0.17; g.save(); g.translate(x, y); g.rotate(-0.72);
    g.fillStyle = 'rgba(0,0,0,.16)'; rr(6, -w / 2 + 9, L, w, w * 0.4); g.fill();
    rr(0, -w / 2, L, w, w * 0.4); g.fillStyle = '#dcb47c'; g.fill(); g.save(); g.clip();
    g.fillStyle = '#c4965a'; g.fillRect(0, w * 0.2, L, w); g.strokeStyle = 'rgba(120,80,35,.35)'; g.lineWidth = 1.2; [-0.22, 0.02].forEach(k => { g.beginPath(); g.moveTo(0, w * k); g.bezierCurveTo(L * 0.3, w * (k - 0.1), L * 0.6, w * (k + 0.12), L, w * k); g.stroke(); });
    if (col) { g.fillStyle = col; g.fillRect(-2, -w, r * 0.3, w * 2); g.beginPath(); g.arc(r * 0.3, -w * 0.15, w * 0.32, 0, 7); g.fill(); }
    g.restore(); g.restore();
  }
  function splitChip(x, y, w, h, tc, mc, big) {
    if (TH.id === 'pixel') { g.fillStyle = '#000'; g.fillRect(x - 3, y - 3, w + 6, h + 6); } else { rr(x, y + 3, w, h, 12); g.fillStyle = 'rgba(20,22,43,.13)'; g.fill(); } rr(x, y, w, h, 12); g.fillStyle = CARD; g.fill();
    const foot = big ? 42 : 0, pad = big ? 0 : 0; g.save(); g.clip();
    g.fillStyle = tc; g.fillRect(x, y, w / 2, h - foot - pad);
    if (mc) { g.fillStyle = mc; g.fillRect(x + w / 2 - 0.5, y, w / 2 + 1, h - foot - pad); }
    else { g.fillStyle = TH.empty; g.fillRect(x + w / 2, y, w / 2, h - foot); tx('Empty', x + w * 0.75, y + (h - foot) / 2, 15, MUTE, 500, 'center'); }
    g.restore();
  }
  function head(title, sub, top) {
    hit('home', 4, top, 52, 48, goHome); g.strokeStyle = INK; g.lineWidth = 3; g.lineCap = g.lineJoin = 'round';
    const cx = col.x + 22, cy = top + 24; hits[hits.length - 1].x = col.x - 4; g.beginPath(); g.moveTo(cx + 5, cy - 8); g.lineTo(cx - 3, cy); g.lineTo(cx + 5, cy + 8); g.stroke();
    tx(title, col.x + col.w / 2, cy - (sub ? 8 : 0), 18, INK, 700, 'center'); if (sub) tx(sub, col.x + col.w / 2, cy + 12, 13, MUTE, 500, 'center'); corner(col.x + col.w - 26, cy);
  }
  function corner(x, y) { // theme button in the corner, sound beside it
    hit('theme', x - 22, y - 24, 46, 48, () => { S.pick = true; }); g.fillStyle = INK; g.beginPath(); g.moveTo(x + 2, y + 11); g.bezierCurveTo(x - 17, y + 13, x - 16, y - 11, x, y - 11); g.bezierCurveTo(x + 14, y - 11, x + 15, y + 3, x + 6, y + 3); g.bezierCurveTo(x - 1, y + 3, x + 8, y + 10, x + 2, y + 11); g.fill();
    [['#ff5a1f', -6, -2], ['#ffc21a', -1, -7], ['#12a5b8', 5.5, -5], ['#ff5fa8', -5, 5]].forEach(([c, a, b]) => { g.fillStyle = c; g.beginPath(); g.arc(x + a, y + b, 2.5, 0, 7); g.fill(); });
    speaker(x - 43, y);
  }
  function speaker(x, y) {
    hit('snd', x - 22, y - 24, 42, 48, () => { st.snd = !st.snd; save('tintshop_stats2', st); snd(500, 0.08, 'sine', 0.15); });
    g.fillStyle = g.strokeStyle = INK; g.lineWidth = 2.2; g.lineCap = 'round'; g.beginPath(); g.moveTo(x - 9, y - 4); g.lineTo(x - 5, y - 4); g.lineTo(x + 1, y - 9); g.lineTo(x + 1, y + 9); g.lineTo(x - 5, y + 4); g.lineTo(x - 9, y + 4); g.fill();
    g.beginPath(); if (st.snd) { g.arc(x + 2, y, 6, -0.8, 0.8); g.moveTo(x + 2 + 11 * Math.cos(0.8), y - 11 * Math.sin(0.8)); g.arc(x + 2, y, 11, -0.8, 0.8); } else { g.moveTo(x + 5, y - 4); g.lineTo(x + 12, y + 4); g.moveTo(x + 12, y - 4); g.lineTo(x + 5, y + 4); } g.stroke();
  }
  const col = { x: 0, w: 360 };
  const sc = r => (r || can.r) * 0.9 / RIM;                       // one paint cell in screen pixels
  const toCell = (x, y) => [(x - can.x) / sc() + N / 2, (y - can.y) / sc() + N / 2];

  const blank = {}; // cached pixel tray
  function tray(x, y, r, dots) {
    if (TH.id === 'pixel') {
      const q = sc(r) * 3; if (!blank.cv) { const c = blank.cv = platform.makeCanvas(54, 54), k = c.getContext('2d'); for (let j = 0; j < 54; j++) for (let i = 0; i < 54; i++) { const d = Math.hypot(i - 26.5, j - 26.5); if (d <= 26.2) { k.fillStyle = d > 23.6 ? (i + j < 46 ? '#dfe0e4' : i + j > 62 ? '#8d90a0' : '#c2c3c7') : d > 22.6 && i + j < 50 ? '#d9d3cf' : '#f4efe9'; k.fillRect(i, j, 1, 1); } } }
      g.fillStyle = 'rgba(0,0,0,.35)'; g.imageSmoothingEnabled = false; g.drawImage(blank.cv, x - 27 * q, y - 27 * q, 54 * q, 54 * q); if (dots) PAINTS.forEach((p, i) => { const a = spot(i)[2]; g.fillStyle = p.hex; g.fillRect(x + Math.round(Math.cos(a) * 24.4 - 0.5) * q, y + Math.round(Math.sin(a) * 24.4 - 0.5) * q, q, q); }); return;
    }
    if (TH.id === 'impasto') {
      const q = g.createRadialGradient(x, y + r * 0.05, r * 0.86, x, y + r * 0.05, r * 1.06); q.addColorStop(0, 'rgba(27,31,69,.20)'); q.addColorStop(1, 'rgba(27,31,69,0)'); g.fillStyle = q; g.beginPath(); g.arc(x, y + r * 0.05, r * 1.06, 0, 7); g.fill(); g.fillStyle = '#ffffff'; g.beginPath(); g.arc(x, y, r * 0.98, 0, 7); g.fill(); g.fillStyle = '#eff1f7'; g.beginPath(); g.arc(x, y, r * 0.905, 0, 7); g.fill();
      if (dots) PAINTS.forEach((p, i) => { const a = spot(i)[2]; g.beginPath(); g.arc(x + Math.cos(a) * r * 0.942, y + Math.sin(a) * r * 0.942, r * 0.021, 0, 7); g.fillStyle = p.hex; g.fill(); }); return;
    }
    g.fillStyle = 'rgba(0,0,0,.13)'; g.beginPath(); g.arc(x + r * 0.04, y + r * 0.06, r * 1.01, 0, 7); g.fill();
    let q = g.createLinearGradient(x - r, y - r, x + r, y + r); q.addColorStop(0, '#fbfcfc'); q.addColorStop(0.45, '#b9bec1'); q.addColorStop(0.6, '#e9ebec'); q.addColorStop(1, '#8d9396');
    g.fillStyle = q; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    q = g.createLinearGradient(x - r, y - r, x + r, y + r); q.addColorStop(0, '#8d9396'); q.addColorStop(1, '#f4f5f5');
    g.fillStyle = q; g.beginPath(); g.arc(x, y, r * 0.925, 0, 7); g.fill();
    g.fillStyle = '#f1f2f1'; g.beginPath(); g.arc(x, y, r * 0.9, 0, 7); g.fill();
    if (dots) PAINTS.forEach((p, i) => { const a = spot(i)[2]; g.beginPath(); g.arc(x + Math.cos(a) * r * 0.955, y + Math.sin(a) * r * 0.955, r * 0.026, 0, 7); g.fillStyle = p.hex; g.fill(); });
  }
  function paintLayer(x, y, r, pl) {
    pl = pl || pool; const s = r * 0.9 / RIM * N, a = x - s / 2, b = y - s / 2; g.imageSmoothingEnabled = TH.id !== 'pixel'; g.imageSmoothingQuality = 'high';
    if (TH.id === 'pixel') { g.drawImage(pl.px, a, b, s, s); return; }
    if (TH.id === 'impasto') { const al = g.globalAlpha; g.globalAlpha = al * 0.3; g.drawImage(pl.shd, a + s * 0.012, b + s * 0.03, s, s); g.globalAlpha = al; }
    g.drawImage(pl.cv, a, b, s, s); if (TH.id === 'impasto') g.drawImage(pl.gl, a, b, s, s);
  }
  function disc(x, y, r) { g.beginPath(); g.arc(x, y, r * (TH.id === 'pixel' ? 0.935 : 0.905), 0, 7); g.clip(); }
  function ring(x, y, r, tc) { // the target colour is the ring itself, so you compare right at the edge of the circle
    if (TH.id === 'pixel') { const q = sc(r) * 3; for (let j = -8; j < 8; j++) for (let i = -8; i < 8; i++) { const d = Math.hypot(i + 0.5, j + 0.5); if (d > 5.35 && d < 7.9) { g.fillStyle = d < 6.75 ? tc : '#1d2b53'; g.fillRect(x + i * q - 0.2, y + j * q - 0.2, q + 0.4, q + 0.4); } } return; }
    const R = r * 0.9 / RIM * HOLE; g.lineWidth = 9; g.strokeStyle = tc; g.beginPath(); g.arc(x, y, R + 4.5, 0, 7); g.stroke();
    g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.beginPath(); g.arc(x, y, R + 10, 0, 7); g.stroke(); g.lineWidth = 1.2; g.strokeStyle = 'rgba(0,0,0,.45)'; g.beginPath(); g.arc(x, y, R + 11.6, 0, 7); g.stroke();
  }

  /* ---------- screens ---------- */
  function home(top) {
    const { x, w } = col, cx = x + w / 2, foot = Hh - 196, ts = Math.min(w * 0.165, Hh * 0.09, 72);
    corner(x + w - 26, top + 24);
    if (me()) { g.font = fontOf(700, 15); const nw = Math.min(w * 0.5, g.measureText(me()).width); g.fillStyle = INK; g.beginPath(); g.arc(x + 26, top + 18, 5, 0, 7); g.fill(); g.beginPath(); g.arc(x + 26, top + 35, 9, Math.PI, 0); g.fill(); tx(me(), x + 43, top + 26, 15, INK, 700, 'left', w * 0.5); hit('name', x + 8, top, nw + 44, 48, () => on.askName(null, true)); }
    tx('Tint Shop', cx, top + 44 + ts * 0.5, ts, INK, 900, 'center', w - 40); tx('Mix real paint. Match the color in the middle.', cx, top + 60 + ts * 1.12, 16, MUTE, 500, 'center', w - 32);
    const a0 = top + 78 + ts * 1.15, r = Math.min(w * 0.45, (foot - a0) / 2.08); can = { x: cx, y: a0 + (foot - a0) / 2, r };
    tray(can.x, can.y, r); pool.draw(TH.id); g.save(); disc(can.x, can.y, r); paintLayer(can.x, can.y, r); g.restore(); drawStick(can.x + r * 0.3, can.y - r * 0.16, r * 0.8, PAINTS[4].hex);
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
    tray(can.x, can.y, r, true); if (pool.draw(TH.id)) mid = pool.read();
    if (c && c.step !== 'line') { // show the two sides pulled apart
      for (const side of [true, false]) {
        const gone = c.step === 'toss' && c.side === side, e = gone ? c.t : 0, o = 5 + e * r * 0.7, sg = side ? 1 : -1, a = Math.atan2(c.ny, c.nx);
        g.save(); disc(can.x, can.y, r); g.translate(c.nx * sg * o, c.ny * sg * o); g.globalAlpha = 1 - e; g.save(); g.translate(c.px, c.py); g.rotate(a); g.beginPath(); g.rect(side ? 0 : -r * 3, -r * 3, r * 3, r * 6); g.restore(); g.clip(); paintLayer(can.x, can.y, r); g.restore();
      }
    } else { g.save(); disc(can.x, can.y, r); paintLayer(can.x, can.y, r); g.restore(); }
    g.globalAlpha = c ? 0.35 : 1; ring(can.x, can.y, r, tc); g.globalAlpha = 1;
    hit('can', can.x - r, can.y - r, r * 2, r * 2, null, 'stir');
    if (c && c.step === 'line' && c.x1 !== undefined) { const dx = c.x1 - c.x0, dy = c.y1 - c.y0, l = Math.hypot(dx, dy) || 1; g.save(); disc(can.x, can.y, r); g.beginPath(); g.moveTo(c.x0 - dx / l * r * 3, c.y0 - dy / l * r * 3); g.lineTo(c.x0 + dx / l * r * 3, c.y0 + dy / l * r * 3); g.lineWidth = 7; g.strokeStyle = '#fff'; g.stroke(); g.lineWidth = 3; g.strokeStyle = DARK; g.stroke(); g.restore(); }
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
    hits = hits.filter(q => q.id === 'home' || q.id === 'snd' || q.id === 'theme');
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
          rr(x + 18, y, colW, h - 8, 13); g.fillStyle = CARD; g.fill(); if (TH.id === 'impasto' && !mine) { g.lineWidth = 1.5; g.strokeStyle = LINE; g.stroke(); } if (mine) { g.lineWidth = 3; g.strokeStyle = GO; g.stroke(); }
          const my = y + (RH - 8) / 2, medal = done && rank < 4 ? ['#f2b600', '#b9c0c4', '#cf8a52'][rank - 1] : null;
          if (medal) { g.beginPath(); g.arc(x + 43, my, 15, 0, 7); g.fillStyle = medal; g.fill(); } tx(done ? '' + rank : '\u2013', x + 43, my + 1, 16, medal ? DARK : INK, 700, 'center');
          tx(r.name + (mine ? ' (you)' : ''), x + 70, my - (today ? 9 : 0), 16, INK, 700, 'left', w - 190);
          if (today) for (let k = 0; k < 5; k++) { rr(x + 70 + k * 23, my + 6, 19, 8, 4); g.fillStyle = k < r.s.length ? ['#e0533f', '#f08a24', '#f2c230', '#23945f'][starsFor(r.s[k])] : TH.off; g.fill(); }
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
    rr(x + 18, top + 54, w - 36, 48, 14); g.fillStyle = TH.track; g.fill();
    [['today', 'Today\u2019s 5'], ['run', 'Endless runs']].forEach(([id, s], i) => { const bx = x + 18 + i * hw; if (B.tab === id) { rr(bx + 4, top + 58, hw - 8, 40, 11); g.fillStyle = TH.id === 'pixel' ? '#33477f' : CARD; g.fill(); } tx(s, bx + hw / 2, top + 79, 15, INK, 700, 'center'); hit('tab' + id, bx, top + 54, hw, 48, () => { if (B.tab !== id) goBoard(id); }); });
    const by = y1 + 16; if (today && !mineDone) button('daily', day.r.length ? 'Finish today\u2019s colors' : 'Play today\u2019s 5 colors', x + 18, by, w - 36, 52, () => gate(() => { leaveBoard(); goDaily(); }), 'go');
    else if (today) button('share', 'Copy my result', x + 18, by, w - 36, 52, share, 'go'); else button('endless', 'Play endless', x + 18, by, w - 36, 52, () => gate(() => { leaveBoard(); goEndless(); }), 'go');
  }

  /* ---------- theme picker ---------- */
  const mini = {};
  function minis() { // each preview is the real tray drawn in that theme
    const pl = Pool(platform.makeCanvas), back = g, now = TH; art(pl);
    for (const id in THEMES) { const c = platform.makeCanvas(240, 240); g = c.getContext('2d'); useTheme(THEMES[id]); pl.awake = 2; pl.draw(id); tray(120, 120, 112); g.save(); disc(120, 120, 112); paintLayer(120, 120, 112, pl); g.restore(); mini[id] = c; }
    g = back; useTheme(now);
  }
  function picker() {
    if (!mini.simple) minis(); const { x, w } = col, cw = (w - 36 - 20) / 3, h = cw + 152 + platform.safeBottom(), y = Hh - h; hits = []; hit('shut', 0, 0, W, Hh, () => { S.pick = false; });
    g.fillStyle = 'rgba(10,12,30,.5)'; g.fillRect(0, 0, W, Hh); rr(x, y, w, h + 40, 20); g.fillStyle = CARD; g.fill(); if (TH.id === 'pixel') { g.strokeStyle = '#5f78b8'; g.lineWidth = 3; g.stroke(); } hit('none', x, y, w, h, () => { });
    tx('Theme', x + 20, y + 34, 22, INK, 700, 'left', 200, true); tx('Close', x + w - 22, y + 34, 16, MUTE, 700, 'right'); hit('shut2', x + w - 84, y + 8, 84, 50, () => { S.pick = false; });
    Object.keys(THEMES).forEach((id, i) => { const t = THEMES[id], bx = x + 18 + i * (cw + 10), by = y + 64, on = TH.id === id; rr(bx, by, cw, cw + 50, 14); g.fillStyle = t.bg; g.fill(); g.strokeStyle = on ? (TH.id === 'pixel' ? '#ffec27' : GO) : LINE; g.lineWidth = on ? 4 : 1.5; g.stroke(); g.imageSmoothingEnabled = true; g.drawImage(mini[id], bx + 6, by + 6, cw - 12, cw - 12); tx(t.name, bx + cw / 2, by + cw + 14, 16, t.ink, 700, 'center', cw - 10); tx(on ? 'On' : id === 'simple' ? 'The original' : '', bx + cw / 2, by + cw + 34, 13, t.mute, 500, 'center', cw - 10); hit('th_' + id, bx, by, cw, cw + 50, () => { setTheme(id); snd(520, 0.08, 'sine', 0.15); }); });
  }

  /* ---------- loop and input ---------- */
  let lastT = 0;
  function frame(ms) {
    const dt = Math.min(0.05, (ms - lastT) / 1000 || 0); lastT = ms; T += dt; hits = [];
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalAlpha = 1; g.fillStyle = BG; g.fillRect(0, 0, W, Hh);
    for (const f of flying) f.t += dt / (platform.reduced ? 0.05 : 0.26); flying.filter(f => f.t >= 1).forEach(land); flying = flying.filter(f => f.t < 1);
    if (S.cut && S.cut.step === 'toss') { S.cut.t += dt / (platform.reduced ? 0.05 : 0.4); if (S.cut.t >= 1) { const c = S.cut, p = toCell(c.px, c.py); keep(); pool.toss(p[0], p[1], c.nx, c.ny, c.side); S.cut = null; } }
    if (S.sheet) S.sheet.t += dt;
    ({ home, play, summary, board })[S.scr](platform.safeTop()); if (S.pick) picker();
    for (const p of fx) { p.t += dt; p.vy += 1300 * dt; p.x += p.vx * dt; p.y += p.vy * dt; g.beginPath(); g.arc(p.x, p.y, p.r, 0, 7); g.fillStyle = p.c; g.fill(); } fx = fx.filter(p => p.t < 1.6);
    if (toast) { toast.t += dt; if (toast.t > 2.2) toast = null; else { g.font = fontOf(700, 15); const tw = Math.min(col.w - 24, g.measureText(toast.m).width + 34), ty = platform.safeTop() + 3; rr(col.x + col.w / 2 - tw / 2, ty, tw, 42, 21); g.fillStyle = TH.id === 'pixel' ? '#ffec27' : INK; g.fill(); tx(toast.m, col.x + col.w / 2, ty + 22, 15, TH.id === 'pixel' ? DARK : '#fff', 700, 'center', tw - 24); } }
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
      if (!d.saved) { d.saved = true; if (S.n) keep(); } pool.stroke(a[0], a[1], b[0], b[1]); if (S.n && st.snd && platform.stir && TH.id !== 'simple') platform.stir(Math.hypot(a[0] - b[0], a[1] - b[1]), TH.id); tool.x = x; tool.y = y;
    } else {
      const d = down[id]; delete down[id]; if (!d) return; if (d.stir) { tool.on = false; return; }
      if (d.y0 !== undefined) { const r = type === 'up' && !d.moved && B.tab === 'today' && (B.rows || []).find(q => q.at && y >= q.at[0] && y < q.at[0] + q.at[1] - 8); if (r && r.s.length === 5) { if (day.r.length < 5) say('Finish today\u2019s 5 to see their mixes'); else B.open = B.open === r.id ? null : r.id; } return; }
      if (d.cut) { const c = S.cut; if (!c || c.step !== 'line' || c.x1 === undefined) return; const dx = c.x1 - c.x0, dy = c.y1 - c.y0, l = Math.hypot(dx, dy); if (l < 24) { c.x1 = undefined; return; } c.nx = -dy / l; c.ny = dx / l; c.px = c.x0; c.py = c.y0; c.step = 'pick'; snd(420, 0.08, 'triangle', 0.12); return; }
      if (type === 'up' && !d.h.onDown) { const h = at(x, y); if (h && h.id === d.id && h.fn) h.fn(); }
    }
  }
  function key(k) {
    if (S.pick) { if (k === 'Escape' || k === 'Enter' || k === 't') S.pick = false; else if (k >= '1' && k <= '3') setTheme(Object.keys(THEMES)[k - 1]); return; }
    if (k === 't') { S.pick = true; return; }
    if (S.scr === 'play' && !S.sheet) { if (k >= '1' && k <= '9') { const h = hits.find(q => q.id === 'p' + (k - 1)); if (h) h.fn(); } else if (k === 'Backspace') undo(); else if (k === 'Enter') submit(); else if (k === 'h') hint(); else if (k === 's') split(); }
    else if (k === 'Enter') { const h = hits.find(q => q.id === (S.sheet ? 'next' : S.scr === 'home' || S.scr === 'board' ? 'daily' : 'endless')); if (h) h.fn(); }
    if (k === 'l' && on && S.scr !== 'play') goBoard();
    if (S.scr === 'board' && (k === 'ArrowDown' || k === 'ArrowUp')) B.y = clamp(B.y + (k === 'ArrowDown' ? 62 : -62), 0, B.max);
    if (k === 'Escape') { if (S.cut) S.cut = null; else goHome(); }
  }
  function resize(w, h, ratio) { W = w; Hh = h; dpr = ratio; canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); col.w = Math.min(w, 480, Math.max(340, h * 0.72)); col.x = (w - col.w) / 2; if (S.cut) S.cut = null; }
  { let t = null; try { t = platform.get('tintshop_theme'); } catch (e) { } setTheme(t || 'impasto'); }
  art();
  return {
    frame, pointer, key, resize, adopt,
    wheel: dy => { if (S.scr === 'board') B.y = clamp(B.y + dy, 0, B.max); },
    snapshot: () => ({ scr: S.scr, mode: S.mode, target: S.target, n: S.n, paint: S.scr === 'play' ? pool.copy().slice(0, 5).map(a => Array.from(a, v => Math.round(v * 1e4) / 1e4)) : null }),
    restore(o) { if (!o || o.scr !== 'play' || !o.target) return; if (o.mode === 'daily') { goDaily(); if (S.scr !== 'play') return; } else { S.mode = 'endless'; startRound(o.target); } if (o.paint && o.paint.length === 5 && o.paint[0].length === N * N) { pool.paste(o.paint); S.n = o.n || 1; } },
    _t: { S, B, hits: () => hits, day: () => day, can: () => can, mid: () => mid, pool, sc },
  };
}
root.TintShop = { create, _lib: { THEMES, PAINTS, mixK, kRgb, hexOf, lab, dE, labOf, dailySet, makeTarget, rngFrom, nameFor, Pool, spot, DAB, N, starsFor } };
})(typeof globalThis !== 'undefined' ? globalThis : this);
