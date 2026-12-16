/* Tint Shop online layer: a name tied to this device, plus the shared leaderboard.
   Uses the same Firebase project and player accounts as the rest of this site
   (see ../firestore.rules). Scores live in the `tint` field of each player's public
   profile, pf/{pid}, so no rule changes are needed. */
const V = '10.12.2', cfg = window.FIREBASE_CONFIG;
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{1,15}$/;
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rand = n => [...crypto.getRandomValues(new Uint32Array(n))].map(x => ALPHA[x % 32]).join('');
const tidy = n => String(n || '').trim().replace(/\s+/g, ' ').slice(0, 16);
const fail = code => Object.assign(new Error(code), { code });
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(fail('offline')), ms))]);

async function connect() {
  const lib = n => import(`https://www.gstatic.com/firebasejs/${V}/firebase-${n}.js`);
  const [{ initializeApp }, A, F] = await Promise.all([lib('app'), lib('auth'), lib('firestore')]);
  const app = initializeApp(cfg), auth = A.getAuth(app), fs = F.getFirestore(app), { doc, getDoc } = F;
  if (window.TINT_EMULATOR) { A.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true }); F.connectFirestoreEmulator(fs, '127.0.0.1', 8080); }
  await auth.authStateReady();
  const uid = (auth.currentUser || (await A.signInAnonymously(auth)).user).uid;
  const at = (c, id) => doc(fs, c, id);
  const net = { pid: null, key: null, name: '', tint: null };
  const free = async lower => { const d = await getDoc(at('names', lower)); return !d.exists() || d.data().pid === (net.pid || uid); };
  const profile = async () => { const d = await getDoc(at('pf', net.pid)); if (d.exists()) { net.name = d.data().name || ''; net.tint = d.data().tint || null; } };
  const link = await getDoc(at('devmap', uid));
  if (link.exists()) { net.pid = link.data().pid; net.key = link.data().key; await profile(); }

  net.setName = async raw => {
    const name = tidy(raw), lower = name.toLowerCase(); if (!NAME_RE.test(name)) throw fail('badname');
    if (net.pid && name === net.name) return; if (!(await free(lower))) throw fail('taken');
    const b = F.writeBatch(fs); let key = net.key;
    if (net.pid) {
      const old = net.name.toLowerCase(); if (old !== lower) { b.set(at('names', lower), { pid: net.pid }); if (old) b.delete(at('names', old)); }
      b.update(at('pf', net.pid), { name });
    } else {
      key = rand(4) + '-' + rand(4) + '-' + rand(4);
      b.set(at('owners', uid), { devices: [uid] }); b.set(at('devmap', uid), { pid: uid, key }); b.set(at('keys', key), { pid: uid });
      b.set(at('names', lower), { pid: uid }); b.set(at('pf', uid), { name, code: rand(6), friends: [] });
    }
    try { await b.commit(); } catch (e) { throw e.code === 'permission-denied' && !(await free(lower)) ? fail('taken') : e; }
    net.pid = net.pid || uid; net.key = key; net.name = name;
  };
  net.useKey = async raw => {
    const k = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (k.length !== 12 || net.pid) throw fail('badkey');
    const key = k.slice(0, 4) + '-' + k.slice(4, 8) + '-' + k.slice(8), d = await getDoc(at('keys', key)); if (!d.exists()) throw fail('badkey');
    const b = F.writeBatch(fs); b.set(at('devmap', uid), { pid: d.data().pid, key }); b.update(at('owners', d.data().pid), { devices: F.arrayUnion(uid) }); await b.commit();
    net.pid = d.data().pid; net.key = key; await profile();
  };
  net.save = tint => net.pid ? F.updateDoc(at('pf', net.pid), { tint }) : Promise.resolve();
  net.board = (kind, day, cb) => {
    const c = F.collection(fs, 'pf'), q = kind === 'today' ? F.query(c, F.where('tint.d', '==', day), F.limit(300)) : F.query(c, F.where('tint.run', '>', 0), F.orderBy('tint.run', 'desc'), F.limit(100));
    return F.onSnapshot(q, s => cb(s.docs.map(d => ({ id: d.id, name: String(d.data().name || '?'), ...d.data().tint }))), () => cb(null));
  };
  return net;
}
window.TintOnline = { tidy, valid: n => NAME_RE.test(tidy(n)), ready: cfg && cfg.apiKey ? within(connect(), 12000).catch(() => null) : Promise.resolve(null) };
dispatchEvent(new Event('tint-online'));
