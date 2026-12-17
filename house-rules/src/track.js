// Finds people in the camera picture and says what part of them a shot landed on.
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
const WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
let pose = null, loading = null;
export const track = { eye: null, people: [], at: 0, ms: 0, ready: false };

export function loadTracker(onState) {
  if (loading) return loading;
  loading = (async () => {
    onState?.('Loading player tracking');
    const fs = await FilesetResolver.forVisionTasks(globalThis.__WASM || WASM);
    const mk = d => PoseLandmarker.createFromOptions(fs, {
      baseOptions: { modelAssetPath: 'vendor/pose.task', delegate: d }, runningMode: 'IMAGE', numPoses: 2,
      minPoseDetectionConfidence: .45, minPosePresenceConfidence: .45, minTrackingConfidence: .4 });
    const warm = p => { const c = document.createElement('canvas'); c.width = c.height = 64; c.getContext('2d').fillRect(0, 0, 64, 64); p.detect(c); return p; };
    const time = p => { const c = document.createElement('canvas'); c.width = c.height = N; c.getContext('2d').fillRect(0, 0, N, N); p.detect(c); const t = performance.now(); p.detect(c); p.detect(c); return (performance.now() - t) / 2; };
    let g = null, gt = 1e9; try { if (!globalThis.__CPU) { g = warm(await mk('GPU')); gt = time(g); } } catch { g = null; gt = 1e9; }
    if (gt < 45) pose = g; else { const c = warm(await mk('CPU')); if (time(c) < gt) { pose = c; try { g?.close(); } catch {} } else pose = g; }
    track.ready = true; onState?.('');
  })();
  loading.catch(() => { loading = null; });
  return loading;
}
// The shot always goes to the middle of the screen, so look there at three zoom levels,
// turned level using the phone's own tilt and lifted if the room is dark.
const N = 320, eye = document.createElement('canvas'), E = eye.getContext('2d'); eye.width = eye.height = N; track.eye = eye;
const dot = document.createElement('canvas'), Dx = dot.getContext('2d', { willReadFrequently: true }); dot.width = dot.height = 12;
const ZOOMS = [1, .6, .36]; let zi = 0, gain = 1, metered = -1e9;
export function meter(video) { const now = performance.now(); if (now - metered < 900) return; metered = now; Dx.drawImage(video, 0, 0, 12, 12); const d = Dx.getImageData(0, 0, 12, 12).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; s /= 432; gain = s < 85 ? Math.min(3, Math.round(105 / Math.max(s, 1))) : 1; }
function peek(video, frac, roll) {
  const w = video.videoWidth, h = video.videoHeight, k = N / (Math.min(w, h) * frac), c = Math.cos(roll), s = Math.sin(roll);
  E.globalCompositeOperation = 'source-over'; E.setTransform(1, 0, 0, 1, 0, 0); E.fillStyle = '#3c3c3c'; E.fillRect(0, 0, N, N);
  E.setTransform(c * k, -s * k, s * k, c * k, N / 2 - (c * w / 2 + s * h / 2) * k, N / 2 - (-s * w / 2 + c * h / 2) * k);
  for (let i = 0; i < gain; i++) { E.globalCompositeOperation = i ? 'lighter' : 'source-over'; E.drawImage(video, 0, 0, w, h); }
  return pose.detect(eye).landmarks.filter(l => ((l[0].visibility ?? 1) + (l[11].visibility ?? 1) + (l[12].visibility ?? 1)) / 3 > .5)
    .map(l => l.map(p => { const x = (p.x - .5) * N / k, y = (p.y - .5) * N / k; return { x: .5 + (c * x - s * y) / w, y: .5 + (s * x + c * y) / h, visibility: p.visibility }; }));
}
export function step(video, roll = 0) {
  if (!pose || video.readyState < 2) return; const t = performance.now();
  try { meter(video); const r = peek(video, ZOOMS[zi], roll); if (r.length) { track.people = r; track.at = performance.now(); } else zi = (zi + 1) % 3; } catch (e) { console.warn(e); }
  track.ms = track.ms * .9 + (performance.now() - t) * .1;
}
const fresh = () => Math.max(260, Math.min(600, track.ms * 2.5));
const vis = (l, i) => (l[i].visibility ?? 1) > .45;

const LIMBS = [[11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]];
export function parts(l, map) { // landmarks -> screen shapes: {zone, a, b, r}
  const P = l.map(p => map(p.x, p.y)), out = [], d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const sh = d(P[11], P[12]), torso = (vis(l, 23) && vis(l, 24)) ? d(mid(P[11], P[12]), mid(P[23], P[24])) : 0;
  const ears = d(P[7], P[8]), unit = Math.max(sh, torso * .62, ears * 1.6, 14);
  if (vis(l, 0)) { const c = mid(P[0], mid(P[7], P[8])); out.push({ zone: 'head', a: c, b: { x: c.x, y: c.y }, r: Math.max(ears * .72, unit * .34) }); }
  if (vis(l, 11) || vis(l, 12)) {
    const hipL = vis(l, 23) ? P[23] : { x: P[11].x, y: P[11].y + unit * 1.4 }, hipR = vis(l, 24) ? P[24] : { x: P[12].x, y: P[12].y + unit * 1.4 };
    const r = unit * .3;
    out.push({ zone: 'body', a: P[11], b: hipL, r }, { zone: 'body', a: P[12], b: hipR, r }, { zone: 'body', a: mid(P[11], P[12]), b: mid(hipL, hipR), r: r * 1.15 });
  }
  for (const [i, j] of LIMBS) if (vis(l, i) && vis(l, j)) out.push({ zone: 'limb', a: P[i], b: P[j], r: unit * (i > 20 ? .2 : .15) });
  return out;
}
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export function seg(p, a, b) { const dx = b.x - a.x, dy = b.y - a.y, k = dx * dx + dy * dy, t = k ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / k)) : 0; return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t); }

const RANK = { head: 3, body: 2, limb: 1 };
export function hitAt(pt, map, slack = 1.15, pad = 6) {
  if (performance.now() - track.at > fresh()) return null;
  let best = null;
  for (const l of track.people) { const ps = parts(l, map);
    for (const s of ps) if (seg(pt, s.a, s.b) <= s.r * slack + pad && (!best || RANK[s.zone] > RANK[best.zone])) best = { zone: s.zone, shapes: ps }; }
  return best;
}
export function lookNow(video, roll = 0) { // firing with nothing tracked: check every zoom right away
  if (!pose || video.readyState < 2 || performance.now() - track.at < fresh()) return;
  for (let i = 0; i < 3; i++) { const r = peek(video, ZOOMS[zi], roll); if (r.length) { track.people = r; track.at = performance.now(); return; } zi = (zi + 1) % 3; }
}
