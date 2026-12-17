let ac, out, nb;
export function wake() {
  if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); out = ac.createDynamicsCompressor(); out.connect(ac.destination);
    nb = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  if (ac.state !== 'running') ac.resume().catch(() => {});
}
function tone(type, f0, f1, dur, vol, at = 0) { if (!ac) return; const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain(); o.type = type;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0008, t + dur); o.connect(g).connect(out); o.start(t); o.stop(t + dur + .02); }
function noise(freq, q, dur, vol, at = 0, type = 'bandpass') { if (!ac) return; const t = ac.currentTime + at, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = nb; f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0008, t + dur); s.connect(f).connect(g).connect(out); s.start(t, Math.random() * .5, dur + .05); }
const buzz = p => { try { navigator.vibrate?.(p); } catch {} };
export const sfx = {
  shot() { noise(1800, .6, .11, .7); noise(260, .7, .2, .9, 0, 'lowpass'); tone('sawtooth', 1500, 130, .13, .22); tone('sine', 190, 45, .16, .7); buzz(18); },
  dry() { noise(3200, 3, .03, .35); },
  hit(head) { tone('triangle', head ? 1900 : 1250, head ? 2500 : 1250, .07, .4); if (head) tone('triangle', 2900, 3300, .1, .3, .06); },
  pop() { noise(900, .8, .22, .8); tone('square', 500, 70, .22, .2); },
  hurt() { tone('sawtooth', 170, 50, .28, .5); noise(400, .7, .18, .8, 0, 'lowpass'); buzz([50, 30, 50]); },
  out() { noise(1400, 2, .07, .4); noise(700, 2, .1, .4, .12); },
  in() { noise(2200, 2, .05, .6); tone('square', 210, 120, .07, .25); tone('sine', 420, 980, .22, .16, .07); },
  grab() { [620, 930, 1240].forEach((f, i) => tone('triangle', f, f, .1, .3, i * .06)); buzz(25); },
  beep(hi) { tone('square', hi ? 1180 : 590, hi ? 1180 : 590, hi ? .35 : .1, .16); },
  down() { tone('sawtooth', 330, 38, .9, .5); buzz([180, 60, 180]); },
  win() { [523, 659, 784, 1047].forEach((f, i) => tone('triangle', f, f, .28, .3, i * .12)); },
  lose() { [392, 330, 262].forEach((f, i) => tone('triangle', f, f * .97, .34, .3, i * .17)); },
  charge() { tone('sine', 300, 900, .5, .07); },
};
