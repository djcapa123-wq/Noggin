// Everything 3D drawn on top of the camera: the blaster, drones, pickups.
import * as T from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
const LIME = 0xd7ff3e, BONE = 0xece6d6, INK = 0x1d2023, TOMATO = 0xf2452b;
let R, world, cam, gunScene, gunCam, G = {}, bolts = [], bits = [];
export const look = { gyro: false, yaw: 0 };
export const kick = { z: 0, r: 0, aim: 0, reload: -1, sx: 0, sy: 0, down: 0 };

const std = (c, r = .5, m = 0, e) => new T.MeshStandardMaterial({ color: c, roughness: r, metalness: m, ...(e ? { emissive: c, emissiveIntensity: e } : {}) });
function plate(pts, w, mat, bev = .03, holes = []) { // side profile [forward, up] given thickness w, centred on x
  const mk = (C, a) => { const s = new C(); a.forEach((p, i) => i ? s.lineTo(...p) : s.moveTo(...p)); return s; };
  const s = mk(T.Shape, pts); s.closePath(); holes.forEach(h => s.holes.push(mk(T.Path, h)));
  const g = new T.ExtrudeGeometry(s, { depth: w - bev * 2, bevelEnabled: true, bevelSize: bev, bevelThickness: bev, bevelSegments: 3, curveSegments: 6 });
  g.translate(0, 0, -(w - bev * 2) / 2); g.rotateY(Math.PI / 2); return new T.Mesh(g, mat);
}
function capsule(a, b, r, mat) { const A = new T.Vector3(...a), B = new T.Vector3(...b), d = B.clone().sub(A), m = new T.Mesh(new T.CapsuleGeometry(r, d.length(), 5, 14), mat);
  m.position.copy(A).addScaledVector(d, .5); m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()); return m; }

function buildGun() {
  const g = new T.Group(), shell = std(BONE, .34), frame = std(INK, .55, .25), dark = std(0x0d0f10, .7), hot = std(TOMATO, .42), glow = std(LIME, .4, 0, 1.5);
  const add = (m, x = 0, y = 0, z = 0) => (m.position.x += x, m.position.y += y, m.position.z += z, g.add(m), m);
  // slide: one chunky wedge, flat across the top
  add(plate([[-.62, .02], [-.56, .36], [-.3, .43], [1.12, .43], [1.36, .3], [1.36, .04], [.2, 0]], .46, shell, .045));
  add(plate([[-.2, .12], [-.14, .31], [.95, .31], [1.02, .12]], .5, frame, .02));          // side inset
  add(plate([[-.05, .18], [-.02, .25], [.82, .25], [.85, .18]], .53, hot, .012));              // side stripe
  add(plate([[-.5, -.14], [-.6, .03], [1.2, .03], [1.14, -.16], [.3, -.2]], .38, frame, .03)); // lower frame
  add(plate([[-.34, -.14], [.12, -.18], [-.02, -1.02], [-.5, -1.02]], .34, frame, .05));      // grip
  add(plate([[.06, -.15], [.62, -.15], [.56, -.5], [.1, -.5]], .1, frame, .015, [[[.14, -.2], [.54, -.2], [.49, -.44], [.16, -.44]]]));
  const brl = new T.Mesh(new T.CylinderGeometry(.12, .12, .3, 24), dark); brl.rotation.x = Math.PI / 2; add(brl, 0, .18, -1.42);
  const ring = new T.Mesh(new T.TorusGeometry(.13, .028, 10, 28), glow); add(ring, 0, .18, -1.56);
  for (const x of [-.11, .11]) add(new T.Mesh(new T.BoxGeometry(.07, .11, .09), dark), x, .5, .4);
  add(new T.Mesh(new T.BoxGeometry(.06, .1, .1), hot), 0, .5, -1.02);
  // charge strip down the top: one light per shot left
  G.pips = []; for (let i = 0; i < 12; i++) { const p = new T.Mesh(new T.BoxGeometry(.2, .03, .06), std(LIME, .4, 0, .75)); G.pips.push(add(p, 0, .478, .22 - i * .095)); }
  // little screen on the back with the shot count
  const c = G.cv = document.createElement('canvas'); c.width = 128; c.height = 96; G.tex = new T.CanvasTexture(c); G.tex.colorSpace = T.SRGBColorSpace;
  const rim = add(new T.Mesh(new T.BoxGeometry(.4, .3, .05), dark), 0, .2, .62); rim.rotation.x = -.17;
  const scr = add(new T.Mesh(new T.PlaneGeometry(.34, .24), new T.MeshBasicMaterial({ map: G.tex })), 0, .205, .649); scr.rotation.x = -.17;
  // the cell that swaps out on reload
  G.cell = new T.Group(); G.cell.add(plate([[-.28, -.2], [.03, -.22], [-.09, -1.1], [-.45, -1.1]], .24, hot, .03), plate([[-.1, -1.07], [-.12, -1.2], [-.52, -1.2], [-.5, -1.07]], .36, shell, .03)); g.add(G.cell);

  // gloves
  const cloth = std(0x3a3f43, .88), pad = std(0x191b1d, .62), cuff = std(0x555c5e, .95), h = G.handR = new T.Group(), l = G.handL = new T.Group();
  const fin = (grp, pts, r, m = cloth) => { for (let i = 1; i < pts.length; i++) grp.add(capsule(pts[i - 1], pts[i], r * (1 - i * .05), m)); };
  // right: palm behind the grip, fingers round the front
  const palm = new T.Mesh(new T.SphereGeometry(.3, 24, 18), cloth); palm.scale.set(.86, 1.35, .92); palm.position.set(.1, -.58, .37); h.add(palm);
  for (let i = 0; i < 3; i++) fin(h, [[.24, -.36 - i * .19, .26], [.27, -.38 - i * .19, -.06], [.08, -.39 - i * .19, -.2], [-.14, -.39 - i * .19, -.15]], .102);
  fin(h, [[.22, -.22, .24], [.25, -.12, -.12], [.23, -.1, -.5]], .092);
  fin(h, [[-.02, -.3, .48], [-.2, -.14, .28], [-.25, -.08, -.06]], .1);
  const kn = new T.Mesh(new T.SphereGeometry(.2, 18, 14), pad); kn.scale.set(.5, 1.25, .95); kn.position.set(.33, -.55, .3); h.add(kn);
  h.add(capsule([.16, -.82, .56], [.42, -1.45, 1.5], .25, cloth), capsule([.27, -1.1, .95], [.6, -1.9, 2.1], .31, cuff));
  const strap = new T.Mesh(new T.TorusGeometry(.27, .05, 10, 28), pad); strap.position.set(.22, -.97, .78); strap.lookAt(.5, -1.65, 1.78); h.add(strap);
  // left: cups from below
  const pl = new T.Mesh(new T.SphereGeometry(.29, 24, 18), cloth); pl.scale.set(.8, 1.2, 1); pl.position.set(-.23, -.64, .14); l.add(pl);
  for (let i = 0; i < 4; i++) fin(l, [[-.26, -.36 - i * .17, .02], [-.16, -.36 - i * .17, -.28], [.1, -.35 - i * .17, -.34], [.3, -.33 - i * .17, -.16]], .098);
  fin(l, [[-.24, -.42, .26], [-.31, -.2, .02], [-.29, -.12, -.32]], .1);
  l.add(capsule([-.28, -.86, .32], [-.75, -1.5, 1.35], .24, cloth), capsule([-.45, -1.1, .7], [-1.05, -1.95, 1.95], .3, cuff));
  g.add(h, l);
  G.flash = new T.Group(); const fm = new T.MeshBasicMaterial({ color: 0xf6ffc9, transparent: true, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide });
  for (let i = 0; i < 3; i++) { const s = new T.Shape(); for (let k = 0; k < 10; k++) { const a = k / 10 * 6.283, r = k % 2 ? .1 : .42; k ? s.lineTo(Math.cos(a) * r, Math.sin(a) * r) : s.moveTo(r, 0); } const m = new T.Mesh(new T.ShapeGeometry(s), fm); m.rotation.set(i == 1 ? .8 : 0, i == 2 ? .8 : 0, i); G.flash.add(m); }
  G.flash.position.set(0, .18, -1.7); G.flash.visible = false; G.fm = fm; g.add(G.flash);
  G.glow = glow; return g;
}
export function setAmmo(n, reserve) {
  if (!G.cv) return; G.pips.forEach((p, i) => { const on = i < n; p.material.emissiveIntensity = on ? .75 : 0; p.material.color.set(on ? (n <= 3 ? TOMATO : LIME) : 0x33382a); p.material.emissive.set(n <= 3 ? TOMATO : LIME); });
  const x = G.cv.getContext('2d'); x.fillStyle = '#12150c'; x.fillRect(0, 0, 128, 96); x.fillStyle = n <= 3 ? '#ff6a4d' : '#d7ff3e'; x.font = '800 76px Archivo, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(n, 64, 52); G.tex.needsUpdate = true;
}

export function initScene(canvas) {
  R = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' }); R.autoClear = false; R.toneMapping = T.ACESFilmicToneMapping; R.toneMappingExposure = 1.05;
  const env = new T.PMREMGenerator(R).fromScene(new RoomEnvironment(), .04).texture;
  world = new T.Scene(); world.environment = env; world.environmentIntensity = .7; gunScene = new T.Scene(); gunScene.environment = env; gunScene.environmentIntensity = .55;
  cam = new T.PerspectiveCamera(45, 1, .05, 60); gunCam = new T.PerspectiveCamera(46, 1, .05, 30);
  const key = new T.DirectionalLight(0xfff2dc, 2); key.position.set(-2, 4, 2); gunScene.add(key); const k2 = key.clone(); world.add(k2);
  G.light = new T.PointLight(0xe9ff9a, 0, 6); G.light.position.set(.3, .2, -3); gunScene.add(G.light);
  G.root = buildGun(); gunScene.add(G.root); setAmmo(12);
}
export function resize(w, h, focal) { R.setPixelRatio(Math.min(devicePixelRatio, 2)); R.setSize(w, h, false); cam.aspect = gunCam.aspect = w / h; gunCam.fov = w > h ? 46 : 62; setFocal(h, focal); gunCam.updateProjectionMatrix(); }
export function setFocal(h, focal) { cam.fov = 2 * Math.atan(h / 2 / focal) * 180 / Math.PI; cam.updateProjectionMatrix(); }

// phone tilt -> where the camera is pointing
const e = new T.Euler(), q0 = new T.Quaternion(), q1 = new T.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2), Z = new T.Vector3(0, 0, 1), tgt = new T.Quaternion(), prev = new T.Quaternion(), D = Math.PI / 180;
export function tilt(a, b, g) { const o = (screen.orientation?.angle ?? window.orientation ?? 0) * D; e.set(b * D, a * D, -g * D, 'YXZ'); tgt.setFromEuler(e).multiply(q1).multiply(q0.setFromAxisAngle(Z, -o)); if (!look.gyro) cam.quaternion.copy(tgt); look.gyro = true; }
const V = new T.Vector3(), V2 = new T.Vector3();
export const heading = () => { cam.getWorldDirection(V); return Math.atan2(-V.x, -V.z); };
export function roll() { if (!look.gyro) return 0; V.set(0, 1, 0).applyQuaternion(q0.copy(cam.quaternion).invert()); return Math.hypot(V.x, V.y) < .35 ? 0 : Math.atan2(V.x, V.y); } // clockwise lean of 'up' on screen
export const dir = (yaw, pitch) => new T.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
export function project(pos, w, h) { V.copy(pos).applyQuaternion(q0.copy(cam.quaternion).invert()); const f = h / 2 / Math.tan(cam.fov * D / 2), behind = V.z > -.05, z = Math.max(.05, -V.z); return { x: w / 2 + V.x / z * f, y: h / 2 - V.y / z * f, r: f / pos.length(), behind, ang: Math.atan2(-V.y, V.x) }; }

export function makeDrone() {
  const g = new T.Group(), shell = std(INK, .4, .3), bone = std(BONE, .35), eye = std(TOMATO, .3, 0, 1.6);
  const b = new T.Mesh(new T.SphereGeometry(.22, 32, 24), bone); b.scale.set(1.1, .86, 1); g.add(b);
  const band = new T.Mesh(new T.TorusGeometry(.222, .05, 12, 40), shell); band.rotation.x = Math.PI / 2; band.scale.set(1.1, 1, 1); g.add(band);
  const sock = new T.Mesh(new T.CylinderGeometry(.12, .14, .1, 28), shell); sock.rotation.x = Math.PI / 2; sock.position.z = .2; g.add(sock);
  const ey = new T.Mesh(new T.SphereGeometry(.085, 20, 16), eye); ey.position.z = .235; ey.scale.z = .5; g.add(ey);
  g.rot = []; for (const s of [-1, 1]) { const arm = capsule([s * .2, .03, 0], [s * .4, .1, 0], .028, shell), hoop = new T.Mesh(new T.TorusGeometry(.13, .02, 10, 32), bone); hoop.rotation.x = Math.PI / 2; hoop.position.set(s * .45, .13, 0);
    const bl = new T.Mesh(new T.BoxGeometry(.24, .008, .03), shell); bl.position.copy(hoop.position); g.rot.push(bl); g.add(arm, hoop, bl); }
  const hal = new T.Mesh(new T.RingGeometry(.36, .39, 48), new T.MeshBasicMaterial({ color: TOMATO, transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false })); g.add(hal); g.halo = hal; g.eye = eye;
  world.add(g); return g;
}
export function makePickup(kind) {
  const g = new T.Group(), c = kind == 'med' ? TOMATO : LIME, core = new T.Group();
  if (kind == 'med') for (const s of [[.26, .09, .09], [.09, .26, .09]]) core.add(new T.Mesh(new T.BoxGeometry(...s), std(TOMATO, .35, 0, .7)));
  else { core.add(plate([[-.08, -.17], [-.08, .17], [.08, .17], [.08, -.17]], .12, std(BONE, .35), .02)); for (let i = 0; i < 4; i++) { const p = new T.Mesh(new T.BoxGeometry(.15, .035, .17), std(LIME, .4, 0, 1.4)); p.position.y = -.1 + i * .068; core.add(p); } }
  const cage = new T.LineSegments(new T.EdgesGeometry(new T.IcosahedronGeometry(.3, 1)), new T.LineBasicMaterial({ color: c, transparent: true, opacity: .75 }));
  g.add(core, cage); g.core = core; g.cage = cage; world.add(g); return g;
}
export const drop = g => { world.remove(g); g.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); };
export const face = g => g.quaternion.copy(cam.quaternion);
export const toward = g => g.lookAt(0, 0, 0);
export function burst(pos, c = BONE, n = 16) { for (let i = 0; i < n; i++) { const m = new T.Mesh(new T.TetrahedronGeometry(.03 + Math.random() * .06), std(i % 3 ? c : TOMATO, .5, 0, .5)); m.position.copy(pos); m.v = new T.Vector3().randomDirection().multiplyScalar(1 + Math.random() * 2); m.t = .6; world.add(m); bits.push(m); } }

export function shoot() { kick.z = 1; kick.r = 1; G.flash.visible = true; G.flash.rotation.z = Math.random() * 3; G.ft = .05; G.light.intensity = 30;
  const b = new T.Mesh(new T.CapsuleGeometry(.018, .5, 4, 8), new T.MeshBasicMaterial({ color: 0xeaff8a, transparent: true, blending: T.AdditiveBlending })); b.rotation.x = Math.PI / 2; G.root.updateMatrixWorld(); b.from = G.flash.getWorldPosition(new T.Vector3()); b.t = 0; gunScene.add(b); bolts.push(b); }

const ease = x => x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x);
export function frame(dt, t, showGun) {
  if (look.gyro) { prev.copy(cam.quaternion); cam.quaternion.slerp(tgt, 1 - Math.exp(-dt * 28)); V.set(0, 0, -1).applyQuaternion(cam.quaternion).applyQuaternion(prev.invert()); kick.sx += (-V.x * 5 - kick.sx) * .18; kick.sy += (-V.y * 5 - kick.sy) * .18; }
  kick.z *= Math.exp(-dt * 17); kick.r *= Math.exp(-dt * 12);
  const a = ease(kick.aim), port = gunCam.aspect < 1, g = G.root, L = (x, y) => x + (y - x) * a, rl = kick.reload;
  const dip = rl < 0 ? 0 : ease(rl / .18) * (1 - ease((rl - .82) / .18)), cl = T.MathUtils.clamp;
  g.position.set(L(port ? .02 : .62, 0) + cl(kick.sx, -.3, .3), L(port ? -1.3 : -.82, -.8) + Math.sin(t * 1.7) * .012 * (1 - a) + cl(kick.sy, -.25, .25) - dip * .12 - ease(kick.down) * 2.5, L(port ? -3.7 : -2.75, port ? -4.2 : -3.7) + kick.z * .24);
  g.rotation.set(L(.035, 0) + kick.r * .13 + dip * .42, L(.1, 0) + cl(kick.sx, -.3, .3) * .5 + dip * .42, dip * -.5 + Math.sin(t * 1.1) * .006);
  if (rl >= 0) { const o = ease((rl - .18) / .2), i = ease((rl - .5) / .22); G.cell.position.y = -2.4 * (o - i); G.handL.position.set(-.3 * (o - i), -1.5 * (o - i), .4 * (o - i)); } else { G.cell.position.y = 0; G.handL.position.set(0, 0, 0); }
  if (G.flash.visible && (G.ft -= dt) <= 0) G.flash.visible = false; G.light.intensity *= Math.exp(-dt * 30);
  bolts = bolts.filter(b => { b.t += dt / .13; V.set(0, 0, -26); b.position.lerpVectors(b.from, V, b.t); b.lookAt(V); b.rotateX(Math.PI / 2); b.material.opacity = 1 - b.t; if (b.t >= 1) { gunScene.remove(b); b.geometry.dispose(); b.material.dispose(); } return b.t < 1; });
  bits = bits.filter(m => { m.t -= dt; m.v.y -= 5 * dt; m.position.addScaledVector(m.v, dt); m.rotation.x += dt * 9; m.scale.setScalar(Math.max(.01, m.t / .6)); if (m.t <= 0) { world.remove(m); m.geometry.dispose(); m.material.dispose(); } return m.t > 0; });
  R.clear(); R.render(world, cam); if (showGun) { R.clearDepth(); R.render(gunScene, gunCam); }
}
export const wipe = () => R.clear();
