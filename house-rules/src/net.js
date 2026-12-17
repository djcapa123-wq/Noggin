// Two phones, one room code. Hits go straight from phone to phone.
import { Peer } from 'peerjs';
const PRE = 'houserules1-', ABC = 'ABCDEFGHJKNPQRTUVXY';
const opts = () => globalThis.__PEER || { debug: 0 };
export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), n => ABC[n % ABC.length]).join('');
export class Link {
  constructor(on) { this.on = on; this.conn = null; this.dead = false; }
  host(tries = 4) { return new Promise((ok, no) => { const code = newCode(), p = this.peer = new Peer(PRE + code, opts());
    p.on('open', () => ok(code));
    p.on('connection', c => { if (this.conn?.open) { c.on('open', () => { c.send({ t: 'full' }); setTimeout(() => c.close(), 400); }); return; } this.wire(c); });
    p.on('error', e => { if (e.type == 'unavailable-id' && tries) { p.destroy(); this.host(tries - 1).then(ok, no); } else if (e.type != 'peer-unavailable') no(e); });
    p.on('disconnected', () => { if (!this.dead) setTimeout(() => { try { !p.destroyed && p.reconnect(); } catch {} }, 1500); }); }); }
  join(code) { this.code = code; return new Promise((ok, no) => { const p = this.peer = new Peer(opts()), to = setTimeout(() => no({ type: 'timeout' }), 15000);
    p.on('open', () => this.wire(p.connect(PRE + code, { reliable: true }), () => { clearTimeout(to); ok(); }));
    p.on('error', e => { clearTimeout(to); no(e); }); }); }
  wire(c, opened) { c.on('open', () => { this.conn = c; this.seen = Date.now(); opened?.(); this.on({ t: 'open' });
      clearInterval(this.beat); this.beat = setInterval(() => { if (c !== this.conn) return; try { c.send({ t: 'ping' }); } catch {} if (Date.now() - this.seen > 9000) this.lost(c); }, 1500); });
    c.on('data', m => { if (c !== this.conn) { if (m?.t == 'full') this.on(m); return; } this.seen = Date.now(); if (m && m.t != 'ping') this.on(m); }); c.on('close', () => this.lost(c)); c.on('error', () => this.lost(c)); }
  lost(c) { if (this.dead || c !== this.conn) return; this.conn = null; clearInterval(this.beat); try { c.close(); } catch {} this.on({ t: 'lost' }); }
  send(m) { try { this.conn?.open && this.conn.send(m); } catch {} }
  close() { this.dead = true; clearInterval(this.beat); const p = this.peer; this.send({ t: 'bye' }); setTimeout(() => { try { p?.destroy(); } catch {} }, 250); this.conn = null; }
}
