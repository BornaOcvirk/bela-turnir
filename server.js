// Run: node server.js -> host opens /?host, players scan the QR. Hosting: see README (Render.com).
// Same shape as Bela online: plain http, Server-Sent Events for pushes, POST /api for actions. Only dependency: qrcode.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const QR = require('qrcode');
const Tn = require('./turnir');
const PORT = process.env.PORT || 3000, PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L, O: easy to misread on a big screen
const rnd = () => crypto.randomInt(2 ** 31) / 2 ** 31;
// This PC's address on the home network, for the QR code when the host screen is opened as localhost
// (a phone can't open "localhost"). Home routers use 192.168.x first; 10.x is often a VPN (NordLynx).
const rank = ip => ip.startsWith('192.168.') ? 0 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 1 : ip.startsWith('10.') ? 2 : 9;
const LAN_IP = Object.values(os.networkInterfaces()).flat()
  .filter(i => i.family === 'IPv4' && !i.internal && rank(i.address) < 9).sort((a, b) => rank(a.address) - rank(b.address))[0]?.address;
const LAN = LAN_IP && !process.env.RENDER ? `http://${LAN_IP}:${PORT}` : null;

// shortcut: tournaments live in memory; the host page keeps a backup and can restore it after a server restart.
const tours = {}; // code -> { T, streams: Set<{ res, who }>, touched, timer }
const IDLE_MS = 12 * 3600e3, MAX_TOURS = 200;
setInterval(() => {
  for (const [code, e] of Object.entries(tours)) if (!e.streams.size && Date.now() - e.touched > IDLE_MS) { clearTimeout(e.timer); delete tours[code]; }
}, 600e3).unref();

function push(e, only) {
  const v = Tn.view(e.T), now = Date.now();
  for (const st of only ? [only] : e.streams) {
    const data = { you: st.who, now, t: v, lan: LAN, backup: st.who === 'host' ? e.T : undefined };
    st.res.write('data: ' + JSON.stringify(data) + '\n\n');
  }
}

// The teams minute ends on the server clock, even if nobody taps anything.
// Test bots move once a second in every tournament that has them.
setInterval(() => {
  for (const e of Object.values(tours)) {
    try { if (Tn.botStep(e.T, Date.now(), rnd) | Tn.tick(e.T, Date.now(), rnd)) push(e); } catch (err) { console.error(err); } // tick: partner picking can end early
  }
}, 1000).unref();

function arm(e) {
  clearTimeout(e.timer);
  if (e.T.phase === 'teams') e.timer = setTimeout(() => {
    try { Tn.tick(e.T, Date.now(), rnd); push(e); arm(e); } catch (err) { console.error(err); }
  }, Math.max(0, e.T.deadline - Date.now()) + 50);
}

function newCode() {
  for (;;) {
    const c = Array.from({ length: 5 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
    if (!tours[c]) return c;
  }
}
const room = code => {
  const e = tours[String(code || '').toUpperCase()];
  if (!e) throw new Error('Nema tog turnira – provjeri kod');
  return e;
};
const whoIs = (T, token) => token && token === T.hostToken ? 'host' : T.players.find(p => p.token === token)?.id;

// Backup from the host page after a restart. It comes from the public internet, so check its shape before using it.
function validBackup(T) {
  const str = (s, n) => typeof s === 'string' && s.length <= n, idOk = s => str(s, 12) && /^[a-z0-9]+$/.test(s);
  const handsOk = hs => Array.isArray(hs) && hs.every(h => h && Array.isArray(h.score) && h.score.length === 2 && h.score.every(Number.isFinite));
  return !!T && /^[A-Z]{5}$/.test(T.code) && str(T.hostToken, 64) && ['kup', 'nokaut', 'liga'].includes(T.format) && Number.isInteger(T.target)
    && ['lobby', 'teams', 'play', 'done'].includes(T.phase) && Array.isArray(T.players) && T.players.length <= 64
    && T.players.every(p => p && idOk(p.id) && str(p.name, 20) && str(p.token, 64))
    && Array.isArray(T.teams) && T.teams.every(t => t && str(t.name, 30) && Array.isArray(t.players) && t.players.length === 2 && Number.isInteger(t.losses) && Number.isInteger(t.byes))
    && Array.isArray(T.matches) && T.matches.every(m => m && idOk(m.id) && Number.isInteger(m.a) && Number.isInteger(m.b) && T.teams[m.a] && T.teams[m.b]
      && handsOk(m.hands) && Array.isArray(m.confirms)
      && (m.prev === undefined || (Array.isArray(m.prev) && m.prev.length <= 2 && m.prev.every(g => g && handsOk(g.hands) && (g.w === 0 || g.w === 1)))))
    && !!T.picks && typeof T.picks === 'object' && !!T.tnames && typeof T.tnames === 'object';
}

function handle(body) {
  if (body.type === 'create') {
    if (Object.keys(tours).length >= MAX_TOURS) throw new Error('Server je pun, pokušaj kasnije');
    const code = newCode(), hostToken = crypto.randomUUID();
    tours[code] = { T: Tn.create(code, hostToken), streams: new Set(), touched: Date.now() };
    return { code, token: hostToken };
  }
  if (body.type === 'restore') {
    const T = body.backup;
    if (!validBackup(T)) throw new Error('Sigurnosna kopija nije ispravna');
    for (const m of T.matches) m.prev ??= []; // backups from before best of three
    if (tours[T.code]) { if (tours[T.code].T.hostToken !== T.hostToken) throw new Error('Kod je zauzet'); return { code: T.code, token: T.hostToken }; }
    if (Object.keys(tours).length >= MAX_TOURS) throw new Error('Server je pun, pokušaj kasnije');
    tours[T.code] = { T, streams: new Set(), touched: Date.now() };
    arm(tours[T.code]);
    return { code: T.code, token: T.hostToken };
  }
  const e = room(body.code);
  e.touched = Date.now();
  if (body.type === 'join') {
    const token = typeof body.token === 'string' && body.token.length <= 64 && body.token ? body.token : crypto.randomUUID();
    Tn.join(e.T, body.name, token, rnd);
    return { code: e.T.code, token };
  }
  const who = whoIs(e.T, body.token);
  if (!who) throw new Error('Nisi u ovom turniru');
  if (body.type === 'setCode') { // the host picks their own code, only before anyone has joined with the old one
    const c = String(body.newCode || '').toUpperCase();
    if (who !== 'host') throw new Error('Samo organizator mijenja kod');
    if (!/^[A-Z]{5}$/.test(c)) throw new Error('Kod mora imati točno 5 slova');
    if (e.T.phase !== 'lobby' || e.T.players.length) throw new Error('Kod se može promijeniti samo dok nitko nije ušao');
    if (c !== e.T.code && tours[c]) throw new Error('Taj kod je zauzet');
    delete tours[e.T.code]; e.T.code = c; tours[c] = e;
    return { code: c };
  }
  Tn.tick(e.T, Date.now(), rnd);
  Tn.act(e.T, who, body, Date.now(), rnd);
  Tn.tick(e.T, Date.now(), rnd); // the last team just named itself: no waiting for the clock
  arm(e);
  return {};
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname === '/api') {
    let raw = '';
    req.on('data', d => { raw += d; if (raw.length > 2e6) req.destroy(); }); // big enough for a restore backup
    req.on('end', () => {
      let out, status = 200, body;
      try { body = JSON.parse(raw); out = handle(body); }
      catch (err) { status = 400; out = { error: err.message }; }
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
      const e = tours[String(out?.code || body?.code || '').toUpperCase()]; // out.code first: setCode moves the tournament
      if (e) try { push(e); } catch (err) { console.error(err); }
    });
    return;
  }
  if (url.pathname === '/events') {
    const e = tours[url.searchParams.get('code')], who = e && whoIs(e.T, url.searchParams.get('token'));
    if (!who) return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const st = { res, who };
    e.streams.add(st); e.touched = Date.now();
    // only the newcomer: re-rendering everyone would restart their animations
    try { push(e, st); } catch (err) { console.error(err); }
    const ping = setInterval(() => res.write(': ping\n\n'), 20000); // keeps proxies/phones from dropping the stream
    req.on('close', () => { clearInterval(ping); e.streams.delete(st); });
    return;
  }
  if (url.pathname === '/ping') return res.writeHead(204).end(); // host page keeps the free Render server awake
  if (url.pathname === '/qr.svg') {
    const text = String(url.searchParams.get('t') || '').slice(0, 300);
    return QR.toString(text, { type: 'svg', margin: 1, color: { dark: '#050a14', light: '#e8f1ff' } })
      .then(svg => res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=3600' }).end(svg), () => res.writeHead(400).end());
  }
  const file = path.join(PUBLIC, path.normalize(url.pathname === '/' ? 'index.html' : url.pathname));
  const type = TYPES[path.extname(file)];
  if (!file.startsWith(PUBLIC + path.sep) || !type) return res.writeHead(404).end();
  fs.readFile(file, (err, data) => err ? res.writeHead(404).end() : res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(data));
});

server.listen(PORT, () => console.log(`Bela turnir: http://localhost:${PORT}/?host${LAN ? `  (mobiteli: ${LAN})` : ''}`));
