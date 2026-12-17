import * as S from './scene.js';
import { track, loadTracker, step, hitAt, lookNow } from './track.js';
import { sfx, wake } from './sound.js';
import { Link } from './net.js';
import qrcode from 'qrcode-generator';

const $ = s => document.querySelector(s), body = document.body, video = $('#cam'), fx = $('#fx'), X = fx.getContext('2d');
const MAG = 12, HP = 150, DMG = { head: 50, body: 25, limb: 15 }, KOS = 3, MATCH = 180, SUDDEN = 45, HIDE = 10, LIME = '#d7ff3e', TOM = '#ff5236', BONE = '#f3eedf';
let W = 0, H = 0, zoom = 1, aim = false, focal = 600;
let mode = 'menu', link = null, isHost = false, peerIn = false, live = false;
let me, opp, clock = 0, count = 0, shots = 0, hits = 0, sudden = false, sinceSync = 0;
let pops = [], glows = [], marks = [], drones = [], picks = [], nextPick = 5, nextDrone = 0, wave = 0, score = 0, hurt = 0, fireAt = 0, reload = -1, onTarget = false, hold = 0, lastDry = 0;
const store = { get: k => { try { return localStorage.getItem('houserules.' + k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem('houserules.' + k, v); } catch {} } };
let best = +store.get('best') || 0;

function show(name) { body.dataset.view = name; }
const note = (t, ms = 1800) => { const n = $('#note'); n.textContent = t; n.classList.toggle('on', !!t); clearTimeout(note.t); if (t && ms) note.t = setTimeout(() => n.classList.remove('on'), ms); };
const status = t => { document.querySelectorAll('.status').forEach(e => e.textContent = t || ''); };

// ---------- camera and phone tilt ----------
async function permit() { // must run straight from a tap
  wake(); loadTracker(status).catch(() => status('Player tracking didn’t load. Check the connection and reload.'));
  try { const D = window.DeviceOrientationEvent; if (D?.requestPermission) { if (await D.requestPermission() != 'granted') note('Motion is off, so pickups will sit still', 3000); } } catch {}
  window.addEventListener('deviceorientation', tilted);
  if (video.srcObject?.active) return true;
  const ask = v => navigator.mediaDevices.getUserMedia({ audio: false, video: v });
  try {
    if (!navigator.mediaDevices) throw { name: 'none' };
    const size = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
    let s; try { s = await ask({ ...size, facingMode: { ideal: 'environment' } }); } catch (e) { if (e.name == 'NotAllowedError') throw e; s = await ask(true); }
    video.srcObject = s; await video.play().catch(() => {}); return true;
  } catch (e) {
    $('#err').textContent = e.name == 'NotAllowedError' ? 'The game needs your camera to see the other player. Allow it in your browser settings for this site, then try again.' : 'No camera found. If this opened inside Instagram, TikTok or another app, open the link in Safari or Chrome instead.';
    return false;
  }
}
const tilted = e => { if (e.alpha != null && e.beta != null) S.tilt(e.alpha, e.beta, e.gamma); };
let awake; const stayOn = async () => { try { awake = await navigator.wakeLock?.request('screen'); } catch {} };
document.addEventListener('visibilitychange', () => { if (!document.hidden && mode != 'menu') { wake(); video.play().catch(() => {}); stayOn(); } });

function fit() { W = innerWidth; H = innerHeight; const d = Math.min(devicePixelRatio, 2); fx.width = W * d; fx.height = H * d; X.setTransform(d, 0, 0, d, 0, 0); lens(); S.resize(W, H, focal); }
function lens() { const vw = video.videoWidth || 1280, vh = video.videoHeight || 720, s = Math.max(W / vw, H / vh) * zoom; focal = Math.max(vw, vh) * s / 2 / Math.tan(31.5 * Math.PI / 180); return { vw, vh, s }; }
const map = (x, y) => { const { vw, vh, s } = lens(); return { x: (x - .5) * vw * s + W / 2, y: (y - .5) * vh * s + H / 2 }; };
addEventListener('resize', fit); video.addEventListener('resize', fit); addEventListener('orientationchange', () => setTimeout(fit, 250));

// ---------- a life, a match ----------
const fresh = () => ({ hp: HP, ammo: MAG, mags: 2, deaths: 0, down: 0, safe: 0 });
function begin(m) {
  mode = m; me = fresh(); opp = { hp: HP, deaths: 0 }; live = false; clock = MATCH; shots = hits = score = wave = 0; sudden = false; aim = false; reload = -1; hurt = 0; hold = 0; fireAt = 0;
  clearThings(); pops = []; glows = []; marks = []; nextPick = m == 'duel' ? 9 : 7; nextDrone = 0; S.kick.down = 0; S.kick.reload = -1; S.setAmmo(MAG);
  count = m == 'duel' ? HIDE : 3; body.dataset.mode = m; body.classList.remove('sudden', 'down'); show('play'); fit(); hud(); stayOn(); $('#big').textContent = '';
}
function clearThings() { drones.forEach(d => S.drop(d.g)); picks.forEach(p => S.drop(p.g)); drones = []; picks = []; }
function leave() { link?.close(); link = null; peerIn = false; live = false; mode = 'menu'; clearThings(); S.wipe(); X.clearRect(0, 0, W, H); video.srcObject?.getTracks().forEach(t => t.stop()); video.srcObject = null; awake?.release?.().catch(() => {}); if (location.search) history.replaceState(null, '', location.pathname); $('#err').textContent = ''; $('#joinq').hidden = true; $('#start').hidden = false; show('menu'); }

function fire() {
  const now = performance.now(); if (!live || me.down > 0 || now < fireAt || reload >= 0) return;
  if (me.ammo <= 0) { if (now - lastDry > 250) { sfx.dry(); lastDry = now; } me.mags ? startReload() : note('Out of charge. Find a cell.'); return; }
  fireAt = now + 230; me.ammo--; shots++; S.setAmmo(me.ammo); S.shoot(); sfx.shot(); hud();
  const sp = aim ? 0 : Math.min(W, H) * .018, p = { x: W / 2 + (Math.random() - .5) * sp, y: H / 2 + (Math.random() - .5) * sp };
  if (mode == 'solo') { let d = drones.filter(d => { const q = S.project(d.g.position, W, H); return !q.behind && Math.hypot(q.x - p.x, q.y - p.y) < q.r * .36 + 10; })[0]; if (d) return killDrone(d, p); }
  lookNow(video, S.roll()); const h = hitAt(p, map);
  if (h) { const dmg = DMG[h.zone]; hits++; sfx.hit(h.zone == 'head'); mark(p, dmg, h.zone == 'head'); glows.push({ s: h.shapes, t: 1 }); if (mode == 'duel') link?.send({ t: 'hit', z: h.zone }); }
  if (!me.ammo && me.mags) setTimeout(() => { if (live && !me.ammo && reload < 0 && me.down <= 0) startReload(); }, 320);
}
function mark(p, n, crit) { marks.push({ ...p, t: 1, crit }); pops.push({ x: p.x + 26, y: p.y - 22, n, t: 1, crit }); }
function startReload() { if (!live || reload >= 0 || me.down > 0 || me.ammo == MAG) return; if (!me.mags) return note('No spare cells. Find one.'); reload = 0; aim = false; sfx.out(); hud(); }
function killDrone(d, p) { hits++; score += 10; sfx.hit(); sfx.pop(); mark(p, 10); S.burst(d.g.position); S.drop(d.g); drones = drones.filter(x => x != d); hud(); }

function takeHit(n) { // my own phone decides my health
  if (!live || me.down > 0 || me.safe > 0) return; me.hp = Math.max(0, me.hp - n); hurt = 1; sfx.hurt(); if (me.hp <= 0) knocked(); tell(); hud();
}
const tell = () => mode == 'duel' && link?.send({ t: 'hp', hp: me.hp, d: me.deaths });
function knocked() { me.deaths++; sfx.down(); aim = false; reload = -1; S.kick.reload = -1;
  if (mode == 'solo') return finish(); me.down = 5; body.classList.add('down'); }
function revive() { Object.assign(me, { hp: HP, ammo: MAG, mags: Math.max(me.mags, 1), down: 0, safe: 2.5 }); S.setAmmo(MAG); body.classList.remove('down'); $('#big').textContent = ''; note('Shielded for a moment'); tell(); hud(); }

function finish(r) {
  if (!live && mode != 'duel') return; live = false; aim = false; body.classList.remove('down'); $('#big').textContent = '';
  const acc = shots ? Math.round(hits / shots * 100) : 0;
  if (mode == 'solo') { const nb = score > best; if (nb) { best = score; store.set('best', best); } $('#verdict').textContent = nb && score ? 'New best' : 'Shut down'; $('#tally').textContent = score; $('#detail').textContent = `${hits} hits, ${acc}% accuracy. Best ${best}.`; $('#again').textContent = 'Play again'; nb ? sfx.win() : sfx.lose(); }
  else { const mine = opp.deaths, theirs = me.deaths; $('#verdict').textContent = r == 'draw' ? 'Dead even' : r == 'win' ? 'You win' : 'You lose'; $('#tally').textContent = `${mine}–${theirs}`; $('#detail').textContent = `${hits} hits, ${acc}% accuracy.`; $('#again').textContent = 'Rematch'; r == 'win' ? sfx.win() : sfx.lose(); }
  clearThings(); body.dataset.end = r || ''; setTimeout(() => show('over'), mode == 'solo' ? 700 : 400);
}
function judge() { // host calls the result so both phones agree
  if (mode != 'duel' || !isHost || !live) return; const a = opp.deaths, b = me.deaths; if (a < KOS && b < KOS && clock > 0) return;
  const r = a != b ? (a > b ? 'win' : 'lose') : me.hp != opp.hp ? (me.hp > opp.hp ? 'win' : 'lose') : 'draw';
  link.send({ t: 'end', r: r == 'draw' ? r : r == 'win' ? 'lose' : 'win', k: [a, b] }); finish(r);
}

// ---------- the other phone ----------
function heard(m) {
  if (m.t == 'open') { peerIn = true; if (mode == 'duel' && live) { tell(); note('Reconnected'); if (isHost) link.send({ t: 'clock', c: clock }); } else lobby(); }
  else if (m.t == 'lost' || m.t == 'bye') { peerIn = false; if (m.t == 'lost' && mode == 'duel' && !isHost) return retry(); if (mode == 'duel' && body.dataset.view == 'play') { if (m.t == 'lost') note('Other phone dropped. Waiting for it…', 0); else { live = false; note('The other player left', 4000); lobby(); show('lobby'); mode = 'lobby'; clearThings(); } } else lobby(); }
  else if (m.t == 'full') { $('#err').textContent = 'That room already has two players.'; leave2('That room already has two players.'); }
  else if (m.t == 'go') begin('duel');
  else if (m.t == 'hit') DMG[m.z] && takeHit(DMG[m.z]);
  else if (m.t == 'hp' && opp) { const ko = m.d > opp.deaths; opp.hp = m.hp; opp.deaths = m.d; if (ko) { note(`Knockout. ${opp.deaths}–${me.deaths}`, 2600); sfx.win(); } hud(); judge(); }
  else if (m.t == 'clock') clock = m.c;
  else if (m.t == 'end') { opp.deaths = m.k[1]; me.deaths = m.k[0]; finish(m.r); }
}
const leave2 = t => { leave(); $('#err').textContent = t; };
async function retry(n = 0) { if (!link || n > 7) return leave2('Lost the other phone. Make a new room to play again.'); note('Connection dropped. Reconnecting…', 0); const code = link.code; link.dead = true; try { link.peer.destroy(); } catch {} link = new Link(heard); try { await link.join(code); } catch { setTimeout(() => retry(n + 1), 1500); } }
function lobby() { $('#wait').textContent = peerIn ? (isHost ? 'Both phones are in. Start when you’re ready.' : 'You’re in. The other phone starts the match.') : isHost ? 'Waiting for the other phone' : 'Waiting for the other phone to come back'; $('#go').disabled = !(peerIn && isHost); $('#go').hidden = !isHost; body.classList.toggle('paired', peerIn); if (body.dataset.view != 'over') show('lobby'); }

async function hostRoom() {
  if (!await busy($('#make'), permit)) return; isHost = true; link = new Link(heard); $('#code').textContent = '····'; $('#qr').innerHTML = ''; mode = 'lobby'; lobby();
  try { const code = await link.host(), url = location.origin + location.pathname + '?room=' + code; $('#code').textContent = code; const q = qrcode(0, 'M'); q.addData(url); q.make(); $('#qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); $('#share').dataset.url = url; }
  catch { leave2('Couldn’t open a room. Check the internet connection and try again.'); }
}
async function joinRoom(code) {
  code = (code || '').toUpperCase().replace(/[^A-Z]/g, ''); if (code.length != 4) { $('#err').textContent = 'Room codes are four letters.'; return; }
  if (!await busy($('#joinb'), permit)) return; isHost = false; mode = 'lobby'; $('#err').textContent = ''; link = new Link(heard); $('#code').textContent = code; $('#qr').innerHTML = ''; $('#wait').textContent = 'Connecting'; $('#go').hidden = true; show('lobby');
  try { await link.join(code); } catch (e) { leave2(e.type == 'peer-unavailable' ? `No room called ${code}. Check the code on the other phone.` : 'Couldn’t reach the other phone. Put both on the same Wi-Fi and try again.'); }
}
async function busy(b, f) { if (busy.on) return false; busy.on = true; b.classList.add('wait'); $('#err').textContent = ''; try { return await f(); } finally { busy.on = false; b.classList.remove('wait'); } }

// ---------- things in the room ----------
const rnd = (a, b) => a + Math.random() * (b - a);
function spot(spread) { if (!S.look.gyro) return S.dir(S.heading() + rnd(-.3, .3), rnd(-.1, .2)); return S.dir(S.heading() + rnd(.25, spread) * (Math.random() < .5 ? -1 : 1), rnd(-.3, .3)); }
function addPick(kind) { const g = S.makePickup(kind); g.position.copy(spot(2.2)).multiplyScalar(2.4); picks.push({ g, kind, t: 22 }); }
function addDrone() { const g = S.makeDrone(), r = rnd(2.4, 4); g.position.copy(spot(Math.min(3, .8 + wave * .12))).multiplyScalar(r); drones.push({ g, base: g.position.clone(), p: Math.random() * 6, age: 0, wind: Math.max(1.7, 4 - wave * .12) }); }

function tick(dt, t, real) {
  if (count > 0 && mode != 'menu') { if (mode == 'duel' && !peerIn && count < 1) return; const c = Math.ceil(count); count -= real; const n = Math.ceil(count);
    if (n != c) sfx.beep(n <= 0); $('#big').textContent = n > 0 ? n : ''; note(mode == 'duel' ? 'Split up and hide' : 'Look around for drones', 900);
    if (count <= 0) { live = true; note(mode == 'duel' ? 'Go' : 'Shoot them before their ring closes', 2200); hud(); } return; }
  if (!live) return;
  if (mode == 'duel') {
    if (!peerIn) return; clock = Math.max(0, clock - real); sinceSync += real; if (isHost && sinceSync > 3) { sinceSync = 0; link.send({ t: 'clock', c: clock }); }
    if (!sudden && clock < SUDDEN) { sudden = true; body.classList.add('sudden'); sfx.beep(1); picks.filter(p => p.kind == 'med').forEach(p => p.t = 0); } judge(); if (!live) return;
    if (clock < 10 && Math.ceil(clock) != Math.ceil(clock + real)) sfx.beep();
  } else { wave = score / 60; nextDrone -= dt; if (nextDrone <= 0 && drones.length < 2 + wave * .6) { addDrone(); nextDrone = Math.max(.8, 2.4 - wave * .12); } }
  if (me.down > 0) { const c = Math.ceil(me.down); me.down -= real; S.kick.down = Math.min(1, S.kick.down + dt * 4); $('#big').textContent = Math.max(1, Math.ceil(me.down)); if (me.down <= 0) revive(); }
  else S.kick.down = Math.max(0, S.kick.down - dt * 4);
  me.safe -= real;
  if (reload >= 0) { const was = reload; reload += dt / 1.25; if (was < .6 && reload >= .6) { sfx.in(); } if (reload >= 1) { reload = -1; me.mags--; me.ammo = MAG; S.setAmmo(MAG); hud(); } } S.kick.reload = reload;

  nextPick -= dt; if (!me.ammo && !me.mags) nextPick = Math.min(nextPick, 1.2);
  if (nextPick <= 0 && picks.length < 2 && me.down <= 0) { addPick(!sudden && me.hp < 90 && me.ammo + me.mags * MAG > 8 && Math.random() < .65 ? 'med' : 'cell'); nextPick = mode == 'duel' ? rnd(11, 17) : rnd(9, 13); }
  let held = null;
  for (const p of picks) { p.t -= dt; p.g.core.rotation.y = t * 1.6; p.g.cage.rotation.set(t * .4, t * .55, 0); p.g.scale.setScalar(Math.min(1, p.t * 2, (22 - p.t) * 4 + .01)); const q = S.project(p.g.position, W, H); if (me.down <= 0 && !q.behind && Math.hypot(q.x - W / 2, q.y - H / 2) < Math.max(34, q.r * .32)) held = p; }
  if (held && held == hold.p) { hold.t += dt / .55; if (hold.t >= 1) { if (held.kind == 'med') { me.hp = Math.min(HP, me.hp + 50); note('+50 health'); tell(); } else { me.mags = Math.min(4, me.mags + 1); note('+1 cell'); } sfx.grab(); S.burst(held.g.position, held.kind == 'med' ? 0xf2452b : 0xd7ff3e, 10); held.t = 0; hold = 0; hud(); if (!me.ammo && me.mags) startReload(); } }
  else hold = held ? { p: held, t: 0 } : 0;
  picks = picks.filter(p => p.t > 0 || (S.drop(p.g), false));

  for (const d of drones) { d.age += dt; const k = d.age * (1 + wave * .05) + d.p; d.g.position.set(d.base.x + Math.sin(k * 1.3) * .22, d.base.y + Math.sin(k * 2.1) * .14, d.base.z + Math.cos(k * 1.1) * .22); S.toward(d.g); d.g.rot.forEach(b => b.rotation.y += dt * 40); d.g.scale.setScalar(Math.min(1, d.age * 4));
    const w = Math.max(0, (d.age - .8) / d.wind); d.g.halo.material.opacity = Math.min(1, w * 1.5); d.g.halo.scale.setScalar(2.1 - Math.min(1, w) * 1.1); d.g.eye.emissiveIntensity = 1 + w * 4; if (w > .55 && !d.c) { d.c = 1; sfx.charge(); } if (w >= 1) { d.age = .8; d.c = 0; takeHit(20); if (!live) return; } }
  onTarget = !!hitAt({ x: W / 2, y: H / 2 }, map) || drones.some(d => { const q = S.project(d.g.position, W, H); return !q.behind && Math.hypot(q.x - W / 2, q.y - H / 2) < q.r * .36 + 10; });
}

// ---------- drawing ----------
function hud() { if (!me) return; $('#hpn').textContent = me.hp; $('#hpb').style.setProperty('--v', me.hp / HP); $('#hpb').classList.toggle('low', me.hp <= 50); $('#amn').textContent = me.ammo; $('#shots').innerHTML = Array.from({ length: MAG }, (_, i) => `<i class="${MAG - i <= me.ammo ? 'on' : ''}"></i>`).join(''); $('#mags').innerHTML = '<i></i>'.repeat(me.mags); $('#shots').classList.toggle('low', me.ammo <= 3); $('#score').textContent = mode == 'duel' ? `${opp.deaths}–${me.deaths}` : score; $('#aim').classList.toggle('on', aim); $('#reload').classList.toggle('need', me.ammo <= 3 && me.mags > 0 && reload < 0); }
const mmss = s => `${Math.floor(Math.ceil(s) / 60)}:${String(Math.ceil(s) % 60).padStart(2, '0')}`;
function draw(dt) {
  X.clearRect(0, 0, W, H); const cx = W / 2, cy = H / 2; X.lineCap = 'round'; X.lineJoin = 'round';
  for (const g of glows) { g.t -= dt / .4; if (g.t <= 0) continue; for (const [k, a] of [[2.6, .13], [2, .2], [1.4, .3]]) { X.strokeStyle = `rgba(255,44,20,${a * g.t})`; for (const s of g.s) { X.lineWidth = s.r * 2 * k * .62; X.beginPath(); X.moveTo(s.a.x, s.a.y); X.lineTo(s.b.x + .01, s.b.y); X.stroke(); } } } glows = glows.filter(g => g.t > 0);
  if (me.down <= 0) {
    for (const o of [...picks.map(p => [p.g, p.kind == 'med' ? TOM : LIME]), ...drones.map(d => [d.g, TOM])]) { const q = S.project(o[0].position, W, H), m = 46; if (q.behind || q.x < 0 || q.x > W || q.y < 0 || q.y > H) { let a = q.ang; const k = Math.min((W / 2 - m) / Math.abs(Math.cos(a) || .001), (H / 2 - m) / Math.abs(Math.sin(a) || .001)); X.save(); X.translate(cx + Math.cos(a) * k, cy + Math.sin(a) * k); X.rotate(a); X.fillStyle = o[1]; X.strokeStyle = 'rgba(16,18,14,.55)'; X.lineWidth = 3; X.beginPath(); X.moveTo(13, 0); X.lineTo(-5, -10); X.lineTo(-1, 0); X.lineTo(-5, 10); X.closePath(); X.stroke(); X.fill(); X.restore(); } }
    if (hold) { X.strokeStyle = 'rgba(16,18,14,.5)'; X.lineWidth = 8; X.beginPath(); X.arc(cx, cy, 36, 0, 7); X.stroke(); X.strokeStyle = hold.p.kind == 'med' ? TOM : LIME; X.lineWidth = 5; X.beginPath(); X.arc(cx, cy, 36, -1.57, -1.57 + 6.283 * hold.t); X.stroke(); }
    if (count <= 0 && reload < 0) { const g = (aim ? 5 : 11) + S.kick.z * 12, L = aim ? 7 : 10; for (const [c, w] of [['rgba(16,18,14,.5)', 5], [onTarget ? TOM : BONE, 2.5]]) { X.strokeStyle = c; X.lineWidth = w; X.beginPath(); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { X.moveTo(cx + a * g, cy + b * g); X.lineTo(cx + a * (g + L), cy + b * (g + L)); } X.stroke(); } X.fillStyle = onTarget ? TOM : BONE; X.beginPath(); X.arc(cx, cy, 1.8, 0, 7); X.fill(); }
  }
  for (const m of marks) { m.t -= dt / .28; const g = 9 + (1 - m.t) * 6; for (const [c, w] of [['rgba(16,18,14,.5)', 6], [m.crit ? LIME : '#fff', 3]]) { X.globalAlpha = Math.max(0, m.t); X.strokeStyle = c; X.lineWidth = w; X.beginPath(); for (const [a, b] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { X.moveTo(m.x + a * g, m.y + b * g); X.lineTo(m.x + a * (g + 9), m.y + b * (g + 9)); } X.stroke(); } } marks = marks.filter(m => m.t > 0);
  for (const p of pops) { p.t -= dt / .8; p.y -= dt * 46; X.globalAlpha = Math.min(1, Math.max(0, p.t * 2)); X.font = `800 ${p.crit ? 36 : 27}px Archivo, sans-serif`; X.textAlign = 'left'; X.lineWidth = 5; X.strokeStyle = 'rgba(16,18,14,.6)'; X.strokeText(p.n, p.x, p.y); X.fillStyle = p.crit ? LIME : '#fff'; X.fillText(p.n, p.x, p.y); } pops = pops.filter(p => p.t > 0); X.globalAlpha = 1;
  hurt = Math.max(0, hurt - dt * 1.5); $('#hurt').style.opacity = me.down > 0 ? 0 : Math.max(hurt, me.hp < 50 && live ? .4 + Math.sin(performance.now() / 180) * .08 : 0); $('#time').textContent = mode == 'duel' ? mmss(clock) : '';
}

let then = 0, seen = 0;
function loop(ms) {
  requestAnimationFrame(loop); const real = Math.min(1, (ms - then) / 1000 || .016), dt = Math.min(.05, real); then = ms; if (body.dataset.view != 'play') return;
  if (ms - seen > Math.max(48, track.ms * 1.6)) { seen = ms; step(video, S.roll()); }
  const z = aim ? 1.7 : 1; if (Math.abs(z - zoom) > .002) { zoom += (z - zoom) * (1 - Math.exp(-dt * 16)); video.style.transform = `scale(${zoom})`; } lens(); S.setFocal(H, focal); S.kick.aim += ((aim ? 1 : 0) - S.kick.aim) * (1 - Math.exp(-dt * 16));
  tick(dt, ms / 1000, real); if (mode == 'menu') return; S.frame(dt, ms / 1000, true); draw(dt);
}

// ---------- buttons ----------
const press = (s, f) => $(s).addEventListener('pointerdown', e => { e.preventDefault(); wake(); f(e); });
press('#fire', fire); press('#reload', startReload); press('#aim', () => { if (live && me.down <= 0 && reload < 0) { aim = !aim; hud(); } });
addEventListener('keydown', e => { if (body.dataset.view != 'play' || e.repeat) return; if (e.code == 'Space') { e.preventDefault(); fire(); } if (e.key == 'r') startReload(); if (e.key == 'a') { aim = !aim; hud(); } });
$('#solo').onclick = async () => { if (await busy($('#solo'), permit)) begin('solo'); };
$('#make').onclick = hostRoom; $('#joinb').onclick = () => joinRoom($('#joinc').value); $('#joinc').onkeydown = e => { if (e.key == 'Enter') joinRoom(e.target.value); };
$('#quick').onclick = () => joinRoom(room);
$('#go').onclick = () => { if (!peerIn) return; wake(); link.send({ t: 'go' }); begin('duel'); };
$('#share').onclick = async e => { const url = e.currentTarget.dataset.url; if (!url) return; try { if (navigator.share) await navigator.share({ title: 'House Rules', text: 'Join my room', url }); else { await navigator.clipboard.writeText(url); e.target.textContent = 'Link copied'; } } catch {} };
document.querySelectorAll('.leave').forEach(b => b.onclick = leave);
$('#again').onclick = () => { if (mode == 'solo') return begin('solo'); body.dataset.view = 'lobby'; mode = 'lobby'; lobby(); };
document.addEventListener('gesturestart', e => e.preventDefault()); document.addEventListener('contextmenu', e => e.preventDefault()); document.addEventListener('dblclick', e => e.preventDefault());
const room = (new URLSearchParams(location.search).get('room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
if (room.length == 4) { $('#joinq').hidden = false; $('#start').hidden = true; $('#qcode').textContent = room; }
$('#bestn').textContent = best ? `Best ${best}` : '';
S.initScene($('#gl')); document.fonts?.load('800 20px Archivo').then(() => S.setAmmo(MAG)); fit(); show('menu'); requestAnimationFrame(loop);
if (globalThis.__test) globalThis.__game = { S, track, hitAt, map, st: () => ({ mode, live, me, opp, clock, count, score, peerIn, drones: drones.length, picks: picks.length, hits, shots, onTarget, ms: track.ms, people: track.people.length }), fire, startReload, addPick, addDrone, set: o => { if ('clock' in o) clock = o.clock; if ('count' in o) count = o.count; if ('aim' in o) aim = o.aim; if (o.me) Object.assign(me, o.me); hud(); }, takeHit };
