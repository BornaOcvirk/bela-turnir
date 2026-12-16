// Run: node server.js -> host opens /?host, players scan the QR. Hosting: see README (Render.com).
// Same shape as Bela online: plain http, Server-Sent Events for pushes, POST /api for actions. Only dependency: qrcode.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const QR = require('qrcode');
const Tn = require('./turnir'), Sp = require('./spotify'), { ICONS } = require('./public/bela.js');
const PORT = process.env.PORT || 3000, PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.jpg': 'image/jpeg', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L, O: easy to misread on a big screen
const rnd = () => crypto.randomInt(2 ** 31) / 2 ** 31;
// This PC's address on the home network, for the QR code when the host screen is opened as localhost
// (a phone can't open "localhost"). Home routers use 192.168.x first; 10.x is often a VPN (NordLynx).
const rank = ip => ip.startsWith('192.168.') ? 0 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 1 : ip.startsWith('10.') ? 2 : 9;
const LAN_IP = Object.values(os.networkInterfaces()).flat()
  .filter(i => i.family === 'IPv4' && !i.internal && rank(i.address) < 9).sort((a, b) => rank(a.address) - rank(b.address))[0]?.address;
const LAN = LAN_IP && !process.env.RENDER ? `http://${LAN_IP}:${PORT}` : null;

// shortcut: tournaments live in memory; the host page keeps a backup and can restore it after a server restart.
// shortcut: photos live in memory only, until the server restarts; the host downloads them as a zip during the event.
const tours = {}; // code -> { T, streams: Set<{ res, who }>, touched, timer, sp: Spotify tokens, found: Map uri -> track, spErr, photos }
const IDLE_MS = 12 * 3600e3, MAX_TOURS = 200;
setInterval(() => {
  for (const [code, e] of Object.entries(tours)) if (!e.streams.size && Date.now() - e.touched > IDLE_MS) {
    clearTimeout(e.timer); for (const ph of e.photos ?? []) photoBytes -= ph.full.length + ph.thumb.length; delete tours[code];
  }
}, 600e3).unref();

function push(e, only) {
  const v = Tn.view(e.T), now = Date.now();
  const music = { ready: Sp.enabled, linked: !!e.sp, err: e.spErr || null }, photos = (e.photos ?? []).map(({ id, by, at }) => ({ id, by, at }));
  for (const st of only ? [only] : e.streams) {
    const data = { you: st.who, now, t: v, lan: LAN, music, photos, backup: st.who === 'host' ? e.T : undefined };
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

// Music: every 5 s look at the organiser's Spotify and hand it the most-voted song when the current one is nearly over.
setInterval(async () => {
  for (const e of Object.values(tours)) {
    if (!e.sp || e.spBusy) continue;
    e.spBusy = true;
    const before = JSON.stringify([e.T.playing?.uri, e.T.nextUp?.uri, e.T.songs.length, e.spErr]);
    try {
      const a = Tn.musicStep(e.T, await Sp.state(e.sp));
      if (a) try { await (a.step === 'play' ? Sp.play : Sp.queue)(e.sp, a.song.uri); } catch (err) { Tn.unstep(e.T, a.song); throw err; }
      e.spErr = null;
    } catch (err) { e.spErr = err.message; }
    e.spBusy = false;
    if (JSON.stringify([e.T.playing?.uri, e.T.nextUp?.uri, e.T.songs.length, e.spErr]) !== before) try { push(e); } catch (err) { console.error(err); }
  }
}, 5000).unref();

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
    && Array.isArray(T.teams) && T.teams.every(t => t && str(t.name, 30) && (t.icon === undefined || ICONS.includes(t.icon)) && Array.isArray(t.players) && t.players.length === 2 && Number.isInteger(t.losses) && Number.isInteger(t.byes))
    && Array.isArray(T.matches) && T.matches.every(m => m && idOk(m.id) && Number.isInteger(m.a) && Number.isInteger(m.b) && T.teams[m.a] && T.teams[m.b]
      && handsOk(m.hands) && Array.isArray(m.confirms)
      && (m.prev === undefined || (Array.isArray(m.prev) && m.prev.length <= 2 && m.prev.every(g => g && handsOk(g.hands) && (g.w === 0 || g.w === 1)))))
    && !!T.picks && typeof T.picks === 'object' && !!T.tnames && typeof T.tnames === 'object'
    && (T.tdone === undefined || (!!T.tdone && typeof T.tdone === 'object'))
    && (T.ticons === undefined || (!!T.ticons && typeof T.ticons === 'object' && Object.values(T.ticons).every(x => ICONS.includes(x))));
}

// origin: this site's address as the browser sees it, for Spotify's redirect back.
async function handle(body, origin) {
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
    T.songs = (Array.isArray(T.songs) ? T.songs : []).filter(x => Tn.trackOk(x) && typeof x.id === 'string' && x.id.length <= 12 && Number.isFinite(x.at)
      && typeof x.by === 'string' && Array.isArray(x.votes) && x.votes.every(v => typeof v === 'string')).slice(0, 150);
    Object.assign(T, { nextUp: null, playing: null, musicOn: false }); // Spotify has to be connected again anyway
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
  if (body.type === 'spotifyLogin') {
    if (who !== 'host') throw new Error('Spotify povezuje organizator');
    return { url: Sp.loginUrl(e.T.code, origin + '/spotify/callback') };
  }
  if (body.type === 'searchSong') {
    if (!e.sp) throw new Error('Organizator još nije povezao Spotify');
    const q = String(body.q || '').trim().slice(0, 100);
    if (!q) throw new Error('Upiši ime pjesme ili izvođača');
    const tracks = await Sp.search(e.sp, q);
    e.found ??= new Map();
    for (const t of tracks) e.found.set(t.uri, t);
    while (e.found.size > 1000) e.found.delete(e.found.keys().next().value);
    return { tracks };
  }
  if (body.type === 'addSong') body = { type: 'addSong', track: e.found?.get(body.uri) }; // only songs this server found itself
  if (body.type === 'musicCtl') { // organiser's ▶ ⏸ ⏭
    if (who !== 'host') throw new Error('Glazbu vodi organizator');
    if (!e.sp) throw new Error('Spotify nije povezan');
    const st = await Sp.state(e.sp).catch(() => null);
    if (body.do === 'play') {
      e.T.musicOn = true;
      if (st?.uri && !st.playing && st.ms - st.progress > 3000) await Sp.play(e.sp); // paused mid-song: carry on
      else { const a = Tn.musicStep(e.T, st); if (a) try { await Sp[a.step](e.sp, a.song.uri); } catch (err) { Tn.unstep(e.T, a.song); throw err; } }
    } else if (body.do === 'pause') { e.T.musicOn = false; if (st?.playing) await Sp.pause(e.sp); }
    else if (body.do === 'next') { // to the most-voted song, not Spotify's own next track
      e.T.musicOn = true;
      const song = Tn.skipStep(e.T);
      if (!song) await Sp.next(e.sp);
      else try { await Sp.play(e.sp, song.uri); } catch (err) { Tn.unstep(e.T, song); throw err; }
    }
    e.spErr = null;
    return {};
  }
  if (body.type === 'delPhoto') {
    const ph = e.photos?.find(x => x.id === body.id);
    if (!ph) throw new Error('Te slike više nema');
    if (who !== 'host' && ph.by !== who) throw new Error('Možeš obrisati samo svoju sliku');
    e.photos = e.photos.filter(x => x !== ph); photoBytes -= ph.full.length + ph.thumb.length;
    return {};
  }
  Tn.tick(e.T, Date.now(), rnd);
  Tn.act(e.T, who, body, Date.now(), rnd);
  Tn.tick(e.T, Date.now(), rnd); // the last team just named itself: no waiting for the clock
  arm(e);
  return {};
}

// ---------- photos ----------
const MAX_PHOTOS = 300, MAX_PHOTO_BYTES = 900e3, ALL_PHOTOS_BYTES = 250e6; // per tournament; one upload; all tournaments (512 MB server)
let photoBytes = 0;
const isJpeg = b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
// Body = small thumbnail then the full photo, both JPEG; X-Thumb says where the first ends. Code and token in headers.
function addPhoto(req, raw) {
  const e = room(req.headers['x-code']), who = whoIs(e.T, req.headers['x-token']);
  if (!who) throw new Error('Nisi u ovom turniru');
  const cut = Number(req.headers['x-thumb']), thumb = raw.subarray(0, cut), full = raw.subarray(cut);
  if (!Number.isInteger(cut) || !isJpeg(thumb) || !isJpeg(full)) throw new Error('To nije slika');
  if ((e.photos ??= []).length >= MAX_PHOTOS) throw new Error('Galerija je puna');
  if (photoBytes + raw.length > ALL_PHOTOS_BYTES) throw new Error('Server je pun slika – organizator neka ih preuzme');
  const last = e.photos.findLast(x => x.by === who);
  if (last && Date.now() - last.at < 3000) throw new Error('Polako – jedna slika svake 3 sekunde');
  const ph = { id: crypto.randomBytes(6).toString('hex'), by: who, at: Date.now(), thumb: Buffer.from(thumb), full: Buffer.from(full) };
  e.photos.push(ph); photoBytes += raw.length; e.touched = Date.now();
  return e;
}
// A plain (stored) zip: JPEGs don't shrink, so no compression and no dependency.
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = b => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
function zip(files) { // [{ name, data, at }] -> Buffer
  const out = [], dir = []; let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), crc = crc32(f.data), n = f.data.length;
    const z = zagreb(f.at), time = z.hour << 11 | z.minute << 5 | z.second >> 1, date = (z.year - 1980) << 9 | z.month << 5 | z.day;
    const h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(n, 18); h.writeUInt32LE(n, 22); h.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(time, 12); c.writeUInt16LE(date, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(n, 20); c.writeUInt32LE(n, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    out.push(h, name, f.data); dir.push(c, name); off += 30 + name.length + n;
  }
  const size = dir.reduce((a, b) => a + b.length, 0), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(size, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...out, ...dir, end]);
}
// Times as people at the table saw them (the server itself runs on UTC).
const zagreb = at => Object.fromEntries(new Intl.DateTimeFormat('en', { timeZone: 'Europe/Zagreb', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(at).filter(p => p.type !== 'literal').map(p => [p.type, +p.value]));
const photoName = (T, ph, k) => {
  const who = ph.by === 'host' ? 'Organizator' : T.players.find(p => p.id === ph.by)?.name ?? 'igrac', z = zagreb(ph.at);
  const two = n => String(n).padStart(2, '0');
  return `${String(k + 1).padStart(3, '0')}-${who.replace(/[^\p{L}\p{N}]+/gu, '_')}-${two(z.hour)}h${two(z.minute)}.jpg`;
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname === '/api') {
    let raw = '';
    req.on('data', d => { raw += d; if (raw.length > 2e6) req.destroy(); }); // big enough for a restore backup
    req.on('end', async () => {
      let out, status = 200, body;
      try { body = JSON.parse(raw); out = await handle(body, origin(req)); }
      catch (err) { status = 400; out = { error: err.message }; }
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
      const e = tours[String(out?.code || body?.code || '').toUpperCase()]; // out.code first: setCode moves the tournament
      if (e && body?.type !== 'searchSong') try { push(e); } catch (err) { console.error(err); }
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/photo') {
    const chunks = []; let size = 0;
    req.on('data', d => { size += d.length; if (size > MAX_PHOTO_BYTES) { res.writeHead(413, { 'Content-Type': 'application/json' }).end('{"error":"Slika je prevelika"}'); req.destroy(); } else chunks.push(d); });
    req.on('end', () => {
      try { const e = addPhoto(req, Buffer.concat(chunks)); res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}'); push(e); }
      catch (err) { res.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: err.message })); }
    });
    return;
  }
  const pic = url.pathname.match(/^\/photo\/([A-Z]{5})\/([a-f0-9]{12})$/); // /photo/CODE/id, ?t = thumbnail
  if (pic) {
    const ph = tours[pic[1]]?.photos?.find(x => x.id === pic[2]);
    if (!ph) return res.writeHead(404).end();
    return res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000, immutable' }).end(url.searchParams.has('t') ? ph.thumb : ph.full);
  }
  if (url.pathname === '/photos.zip') {
    const e = tours[url.searchParams.get('code')];
    if (!e || whoIs(e.T, url.searchParams.get('token')) !== 'host') return res.writeHead(404).end();
    const data = zip((e.photos ?? []).map((ph, k) => ({ name: photoName(e.T, ph, k), data: ph.full, at: ph.at })));
    return res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="bela-turnir-${e.T.code}-slike.zip"` }).end(data);
  }
  if (url.pathname === '/spotify/callback') {
    const back = msg => res.writeHead(302, { Location: '/?host' + (msg ? '&spotify=' + encodeURIComponent(msg) : '') }).end();
    if (url.searchParams.get('error')) return back('Spotify nije povezan');
    Sp.finish(url.searchParams.get('state'), url.searchParams.get('code')).then(({ code, sp }) => {
      const e = tours[code];
      if (!e) return back('Turnir više ne postoji');
      e.sp = sp; e.spErr = null; push(e); back();
    }, err => back(err.message));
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

// This site's address as the browser sees it (Render sits behind a proxy). Spotify allows http only on 127.0.0.1, not localhost.
const origin = req => `${req.headers['x-forwarded-proto'] || 'http'}://${String(req.headers.host).replace(/^localhost(?=:|$)/, '127.0.0.1')}`;

server.listen(PORT, () => console.log(`Bela turnir: http://localhost:${PORT}/?host${LAN ? `  (mobiteli: ${LAN})` : ''}`));
