// Tournament state machine. Pure: the server calls act() and pushes views; test.js drives it directly.
// T = { code, hostToken, format: 'kup' | 'nokaut' | 'liga', target, phase: 'lobby' | 'teams' | 'play' | 'done',
//       players: [{ id, name, token, x, y, bot? }], picks: { pid: pid } (a partner request; mutual = a team, locked),
//       tnames: { pid: name }, ticons: { pid: icon }, tdone: { pid: true } (the pair confirmed; partners share all three), deadline, out: pid | null,
//       teams: [{ name, icon, players: [pid, pid], losses, byes }], round, startAt, sched, seq, matches: [match], champ }
// startAt: when the current round's matches begin, a minute after the draw, so everyone can find their opponents.
// match = { id, round, pool, a, b, scorer: pid, hands, belot, prev, confirms: [pid], disputed, w }
//   hands/belot: the game being played; prev: [{ hands, belot, w }] games already won in this match. Kup and nokaut
//   are best of three (2 game wins). Liga plays exactly 2 games: 2:0 a win, 1:1 a draw (w = -1), 0:2 a loss.
//   The three others confirm once, when the match is decided.
//   pool: kup 'W' upper / 'L' lower / 'F' final; nokaut null / 'S' semifinal / 'F' final / 'B' for 3rd place; liga null
// seq (nokaut): the round-1 slots in bracket order, [a, b] a match or [a] a bye.
// In a match, team index 0 is m.a and 1 is m.b (hands store scores in that order, like MI/VI in Bela Blok).
// Music: songs = [{ id, uri, name, artist, img, ms, by, at, votes: [pid] }] wish list, most votes first; nextUp = the song
// already handed to Spotify's queue; playing = what Spotify plays now; musicOn = the host pressed play.
const { scoreHand, totals, winner, roundRobin, HAND, ICONS } = require('./public/bela.js');

const TEAM_SECONDS = +process.env.TEAM_SECONDS || 60, START_SECONDS = +(process.env.START_SECONDS ?? 60), MAX_PLAYERS = 64, ZV = [20, 50, 100, 150, 200];

const err = m => { throw new Error(m); };
const cleanName = s => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, 20);
const shuffle = (a, rnd) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const newId = rnd => Math.floor(rnd() * 36 ** 8).toString(36);

function create(code, hostToken) {
  return { code, hostToken, date: Date.now(), format: 'kup', target: 1001, phase: 'lobby', players: [], picks: {}, tnames: {}, ticons: {}, tdone: {}, deadline: null,
    out: null, teams: [], round: 0, startAt: null, sched: null, seq: null, matches: [], champ: null,
    songs: [], nextUp: null, playing: null, musicOn: false };
}

function join(T, name, token, rnd) {
  name = cleanName(name);
  if (!name) err('Upiši ime');
  const back = T.players.find(p => p.token === token);
  if (back) return back; // reload / reconnect
  if (T.phase !== 'lobby') err('Turnir je već počeo');
  if (T.players.length >= MAX_PLAYERS) err('Turnir je pun');
  if (T.players.some(p => p.name.toLowerCase() === name.toLowerCase())) err('Ime je zauzeto');
  const spot = () => Math.round((0.15 + rnd() * 0.7) * 1000) / 1000; // where they stand in the lobby room
  const p = { id: newId(rnd), name, token, x: spot(), y: spot() };
  T.players.push(p);
  return p;
}

// End of the 60 s: mutual picks become teams, the rest are paired at random; with an odd count one player sits out.
function formTeams(T, rnd, now = Date.now()) {
  const ids = T.players.map(p => p.id), used = new Set(), pairs = [];
  for (const p of ids) {
    const q = T.picks[p];
    if (!used.has(p) && q && q !== p && T.picks[q] === p && !used.has(q)) { pairs.push([p, q]); used.add(p); used.add(q); }
  }
  const rest = shuffle(ids.filter(p => !used.has(p)), rnd);
  T.out = rest.length % 2 ? rest.pop() : null;
  for (let i = 0; i < rest.length; i += 2) pairs.push([rest[i], rest[i + 1]]);
  const taken = new Set(), ticons = T.ticons ?? {}, chosen = new Set(pairs.map(([p]) => ticons[p]).filter(Boolean));
  const free = shuffle(ICONS.filter(x => !chosen.has(x)), rnd); // teams that didn't choose get one nobody took
  T.teams = shuffle(pairs, rnd).map((players, i) => { // the shuffle is the random draw of opponents
    let base = players.map(p => T.tnames[p]).find(Boolean) || `Tim ${i + 1}`, name = base;
    for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${base} ${k}`;
    taken.add(name.toLowerCase());
    const icon = ticons[players[0]] || free.pop() || ICONS[i % ICONS.length]; // more teams than icons: some repeat
    return { name, icon, players, losses: 0, byes: 0 };
  });
  if (T.format === 'liga') {
    const n = T.teams.length, per = Math.floor(n / 2), all = roundRobin(n);
    T.sched = Array.from({ length: all.length / per }, (_, r) => all.slice(r * per, (r + 1) * per));
  }
  T.phase = 'play';
  nextRound(T, rnd, now);
}

// Double elimination with pairings drawn each round: unbeaten teams play each other, one-loss teams play each other,
// a second loss is out. Last unbeaten vs last one-loss team is the final, played once: its winner is the champion.
// Odd pools give a bye to the team with the fewest byes.
function kupPairs(T, rnd) {
  const last = T.matches.at(-1);
  if (last?.pool === 'F') return { champ: last.w ? last.b : last.a }; // one final, no rematch
  const alive = T.teams.map((t, i) => i).filter(i => T.teams[i].losses < 2);
  if (alive.length === 1) return { champ: alive[0] };
  const W = alive.filter(i => !T.teams[i].losses), L = alive.filter(i => T.teams[i].losses === 1);
  if (W.length === 1 && L.length === 1) return { pairs: [[W[0], L[0], 'F']] };
  // Round 1 is a random draw; after that it plays like a printed bracket so the host can draw it as a tree:
  // winners of neighbouring matches meet, and in the lower bracket a survivor meets a team that just dropped down.
  const pos = i => T.matches.findLastIndex(m => m.a === i || m.b === i);
  const byPos = list => shuffle(list, rnd).sort((x, y) => pos(x) - pos(y));
  const dropped = i => T.matches[pos(i)]?.pool === 'W';
  const lower = list => {
    const a = byPos(list.filter(i => !dropped(i))), b = byPos(list.filter(dropped)), out = [];
    while (a.length || b.length) { if (a.length) out.push(a.shift()); if (b.length) out.push(b.shift()); }
    return out;
  };
  const pool = (list, tag, order) => {
    if (list.length < 2) return [];
    let s = order(list);
    if (s.length % 2) {
      const few = Math.min(...s.map(i => T.teams[i].byes));
      const bye = s.find(i => T.teams[i].byes === few);
      T.teams[bye].byes++;
      s = s.filter(i => i !== bye);
    }
    const out = [];
    for (let i = 0; i < s.length; i += 2) out.push([s[i], s[i + 1], tag]);
    return out;
  };
  return { pairs: [...pool(W, 'W', byPos), ...pool(L, 'L', lower)] };
}

// Nokaut (a football bracket): one loss and you're out. Round 1 is a random draw into P slots (P = the next power of
// two), byes spread out so they don't meet at once; from then on the tree is fixed: the winners of slots 2j and 2j+1
// meet. When both semifinals are done, the final and the match for 3rd place are played in the same round.
function nokautPairs(T, rnd) {
  const win = m => m.w ? m.b : m.a, lose = m => m.w ? m.a : m.b, tag = n => n === 2 ? 'F' : n === 4 ? 'S' : null;
  if (!T.round) {
    const s = shuffle(T.teams.map((_, i) => i), rnd);
    let P = 2; while (P < s.length) P *= 2;
    const slots = P / 2, byes = P - s.length, byeAt = new Set([...Array(byes).keys()].map(i => Math.floor(i * slots / byes)));
    T.seq = [...Array(slots).keys()].map(j => byeAt.has(j) ? [s.pop()] : [s.pop(), s.pop()]);
    return { pairs: T.seq.filter(x => x.length === 2).map(([a, b]) => [a, b, tag(P)]) };
  }
  const cur = T.matches.filter(m => m.round === T.round), main = cur.filter(m => m.pool !== 'B');
  const fin = cur.find(m => m.pool === 'F');
  if (fin) return { champ: win(fin) };
  const next = T.round === 1 ? T.seq.map(x => x.length === 1 ? x[0] : win(main.find(m => m.a === x[0] && m.b === x[1]))) : main.map(win);
  const pairs = [];
  for (let j = 0; j < next.length; j += 2) pairs.push([next[j], next[j + 1], tag(next.length)]);
  const semis = cur.filter(m => m.pool === 'S');
  if (next.length === 2 && semis.length === 2) pairs.push([lose(semis[0]), lose(semis[1]), 'B']);
  return { pairs };
}

function nextRound(T, rnd, now = Date.now()) {
  let pairs;
  if (T.format === 'liga') {
    if (T.round >= T.sched.length) { T.champ = standings(T)[0].i; T.phase = 'done'; return; }
    pairs = T.sched[T.round].map(([a, b]) => [a, b, null]);
  } else {
    const k = T.format === 'nokaut' ? nokautPairs(T, rnd) : kupPairs(T, rnd);
    if (k.champ != null) { T.champ = k.champ; T.phase = 'done'; return; }
    pairs = k.pairs;
  }
  T.round++;
  T.startAt = now + START_SECONDS * 1000; // shown as a countdown on every screen; the phones open the blok at 0
  for (const [a, b, pool] of pairs) {
    const four = [...T.teams[a].players, ...T.teams[b].players], humans = four.filter(p => !isBot(T, p)), pool4 = humans.length ? humans : four;
    T.matches.push({ id: newId(rnd), round: T.round, pool, a, b, scorer: pool4[Math.floor(rnd() * pool4.length)], hands: [], belot: null, prev: [],
      confirms: [], disputed: null, w: null });
  }
}

// Liga table: a win (2:0) is 2 points, a draw (1:1) 1, a loss 0; then the number of wins, then the card points
// difference over both games (from finished matches).
function standings(T, upto = Infinity) { // upto: only matches of rounds up to that one
  const rows = T.teams.map((t, i) => ({ i, p: 0, w: 0, n: 0, pts: 0, d: 0 }));
  for (const m of T.matches) if (m.w != null && m.round <= upto) {
    for (const g of [...(m.prev ?? []), m]) { const t = totals(g.hands); rows[m.a].d += t[0] - t[1]; rows[m.b].d += t[1] - t[0]; }
    rows[m.a].p++; rows[m.b].p++;
    if (m.w === -1) for (const i of [m.a, m.b]) { rows[i].n++; rows[i].pts++; }
    else { const i = m.w === 0 ? m.a : m.b; rows[i].w++; rows[i].pts += 2; }
  }
  return rows.sort((x, y) => y.pts - x.pts || y.w - x.w || y.d - x.d || x.i - y.i);
}

// The table plus mv: places gained (+) or lost (−) since before the latest round with results, for the arrows.
function tableWithMoves(T) {
  const now = standings(T), last = Math.max(0, ...T.matches.filter(m => m.w != null).map(m => m.round));
  if (last < 2) return now; // after round 1 there is no earlier table to compare with
  const before = standings(T, last - 1).map(r => r.i);
  return now.map((r, k) => ({ ...r, mv: before.indexOf(r.i) - k }));
}

// Two players who asked each other are a team and can no longer change partners.
const partnerOf = (T, p) => { const q = T.picks[p]; return q && T.picks[q] === p ? q : null; };
const isBot = (T, pid) => !!T.players.find(p => p.id === pid)?.bot;
const playersOf = (T, m) => [...T.teams[m.a].players, ...T.teams[m.b].players];
const game = (T, m) => ({ hands: m.hands, target: T.target, belot: m.belot });
// Best of three in kup and nokaut: a won game that doesn't decide the match is put aside and the next one starts.
const decided = (T, m) => {
  const w = winner(game(T, m));
  return w != null && (T.format === 'liga' ? m.prev.length >= 1 : m.prev.filter(g => g.w === w).length + 1 >= 2);
};
function advance(T, m) {
  const w = winner(game(T, m));
  if (w == null || decided(T, m)) return;
  m.prev.push({ hands: m.hands, belot: m.belot, w });
  m.hands = []; m.belot = null;
}

function finish(T, m, rnd, now) {
  const w = winner(game(T, m));
  if (T.format === 'liga') { const a = m.prev.filter(g => g.w === 0).length + (w === 0 ? 1 : 0); m.w = a === 1 ? -1 : a === 2 ? 0 : 1; } // 1:1 = draw
  else m.w = w;
  if (m.w >= 0) T.teams[m.w === 0 ? m.b : m.a].losses++;
  if (T.matches.filter(x => x.round === T.round).every(x => x.w != null)) nextRound(T, rnd, now);
}

// A hand from the scorer's phone: only the inputs are trusted, the score is recomputed here.
function checkHand(h) {
  if (!h || (h.caller !== 0 && h.caller !== 1)) err('Odaberi tko je zvao adut');
  const stiglja = h.stiglja == null ? null : h.stiglja === 0 || h.stiglja === 1 ? h.stiglja : err('Krivi podaci');
  const c = Number(h.cards?.[0]);
  if (stiglja == null && !(Number.isInteger(c) && c >= 0 && c <= HAND)) err('Upiši bodove (0–162)');
  if (!Array.isArray(h.zv) || h.zv.length !== 2 || !h.zv.every(z => Array.isArray(z) && z.length <= 12 && z.every(v => ZV.includes(v)))) err('Krivi podaci');
  const cards = stiglja == null ? [c, HAND - c] : [0, 0], zv = h.zv.map(z => [...z]);
  const { score, fell } = scoreHand({ caller: h.caller, cards, zvanja: zv.map(z => z.reduce((a, b) => a + b, 0)), stiglja });
  return { caller: h.caller, cards, zv, bela: [0, 0], stiglja, score, fell };
}

// ---------- music ----------
const MAX_WAITING = 3, MAX_SONGS = 150, QUEUE_AT = 15000; // songs a player may have waiting; hand the next song over 15 s before the end
// Most votes first; on a tie, whoever asked first.
const songOrder = T => [...T.songs].sort((a, b) => b.votes.length - a.votes.length || a.at - b.at);
const trackOk = t => t && /^spotify:track:[A-Za-z0-9]{10,30}$/.test(t.uri) && [t.name, t.artist].every(x => typeof x === 'string' && x.length <= 200)
  && (t.img === null || (typeof t.img === 'string' && t.img.startsWith('https://') && t.img.length <= 300)) && Number.isFinite(t.ms);
function songAct(T, who, body, now, rnd) {
  const host = who === 'host', s = T.songs.find(x => x.id === body.song);
  switch (body.type) {
    case 'addSong': { // the server puts in body.track from its own Spotify search, never what the phone sent
      const t = body.track;
      if (!trackOk(t)) err('Nepoznata pjesma');
      if ([...T.songs, T.nextUp, T.playing].some(x => x?.uri === t.uri)) err('Ta pjesma je već na popisu');
      if (!host && T.songs.filter(x => x.by === who).length >= MAX_WAITING) err(`Možeš imati najviše ${MAX_WAITING} pjesme na čekanju`);
      if (T.songs.length >= MAX_SONGS) err('Popis je pun');
      const { uri, name, artist, img, ms } = t;
      T.songs.push({ id: newId(rnd), uri, name, artist, img, ms, by: who, at: now, votes: host ? [] : [who] });
      return;
    }
    case 'vote': {
      if (host) err('Glasaju igrači');
      if (!s) err('Te pjesme više nema na popisu');
      if (s.by === who) err('Za svoju pjesmu si već glasao');
      s.votes = s.votes.includes(who) ? s.votes.filter(v => v !== who) : [...s.votes, who];
      return;
    }
    case 'delSong':
      if (!s) err('Te pjesme više nema na popisu');
      if (!host && s.by !== who) err('Možeš maknuti samo svoju pjesmu');
      T.songs = T.songs.filter(x => x !== s);
      return;
    case 'music': if (!host) err('Glazbu pali organizator'); T.musicOn = !!body.on; return;
  }
}
// One look at Spotify (st = { uri, name, artist, img, ms, progress, playing } or null: nothing open) decides the next
// step: 'play' (start the top song now) or 'queue' (hand it over before the current one ends). The song moves from the
// list to nextUp at once; the server puts it back with unstep() if Spotify refuses.
function musicStep(T, st) {
  if (st?.uri) {
    if (T.nextUp?.uri === st.uri) { T.playing = T.nextUp; T.nextUp = null; }
    else if (T.playing?.uri !== st.uri) { const { uri, name, artist, img, ms } = st; T.playing = { uri, name, artist, img, ms, by: null }; } // played from Spotify itself
  }
  if (!T.musicOn) return null;
  // stopped: nothing open, at the end of a song, or back at its very start (where Spotify stops after a song the app
  // started, when nothing was queued yet). Paused in the middle is left alone.
  const stopped = !st?.playing && (!st?.uri || st.progress < 1000 || st.ms - st.progress < 3000);
  if (stopped && T.nextUp) return { step: 'play', song: T.nextUp }; // handed over, but Spotify stopped before it: start it
  const top = songOrder(T)[0];
  if (!top || T.nextUp) return null;
  const step = stopped ? 'play' : st?.playing && st.ms - st.progress < QUEUE_AT ? 'queue' : null;
  if (step) { T.songs = T.songs.filter(x => x !== top); T.nextUp = top; }
  return step && { step, song: top };
}
// ⏭: straight to the song that is next (handed over or most voted); null = nothing waiting, let Spotify skip.
function skipStep(T) {
  const song = T.nextUp ?? songOrder(T)[0];
  if (song && song !== T.nextUp) { T.songs = T.songs.filter(x => x !== song); T.nextUp = song; }
  return song ?? null;
}
function unstep(T, song) { if (T.nextUp === song) { T.nextUp = null; T.songs.push(song); } }

// who = 'host' or a player id. Throws Error with a Croatian message on a bad request.
function act(T, who, body, now, rnd) {
  const host = who === 'host';
  if (['addSong', 'vote', 'delSong', 'music'].includes(body.type)) return songAct(T, who, body, now, rnd);
  if (body.type === 'settings') {
    if (!host || T.phase !== 'lobby') err('Krivi trenutak');
    if (!['kup', 'nokaut', 'liga'].includes(body.format)) err('Krivi format');
    const t = Number(body.target);
    if (!Number.isInteger(t) || t < 101 || t > 5001) err('Bodovi: 101–5001');
    T.format = body.format; T.target = t;
    return;
  }
  if (body.type === 'addBot') { // for trying the app out alone
    if (!host || T.phase !== 'lobby') err('Krivi trenutak');
    let k = 1; while (T.players.some(p => p.name.toLowerCase() === 'bot ' + k)) k++;
    join(T, 'Bot ' + k, 'bot-' + newId(rnd), rnd).bot = true;
    return;
  }
  if (body.type === 'startNow') { // the host skips the countdown: the round starts for everyone, bots included
    if (!host || T.phase !== 'play') err('Krivi trenutak');
    if (now < T.startAt) T.startAt = now;
    return;
  }
  if (body.type === 'start') {
    if (!host || T.phase !== 'lobby') err('Krivi trenutak');
    if (T.players.length < 4) err('Trebaju barem 4 igrača');
    T.phase = 'teams'; T.deadline = now + TEAM_SECONDS * 1000;
    return;
  }
  if (body.type === 'move') { // walking around the lobby room
    if (host || T.phase !== 'lobby') err('Krivi trenutak');
    const p = T.players.find(x => x.id === who), x = Number(body.x), y = Number(body.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) err('Krivi podaci');
    const clamp = v => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
    p.x = clamp(x); p.y = clamp(y);
    return;
  }
  if (body.type === 'tdone') { // the pair is done with name and icon (both optional); on: false to change them again
    if (host || T.phase !== 'teams') err('Krivi trenutak');
    const q = partnerOf(T, who);
    if (!q) err('Prvo odaberi partnera');
    if (body.on !== false && !T.tnames[who]) err('Upiši ime tima');
    T.tdone ??= {}; T.tdone[who] = T.tdone[q] = body.on !== false;
    return;
  }
  if (body.type === 'ticon') { // a team picks its icon; one icon per team
    if (host || T.phase !== 'teams') err('Krivi trenutak');
    const q = partnerOf(T, who), icon = body.icon;
    if (!q) err('Prvo odaberi partnera');
    if (!ICONS.includes(icon)) err('Krivi znak');
    T.ticons ??= {};
    if (Object.entries(T.ticons).some(([p, x]) => x === icon && p !== who && p !== q)) err('Taj znak je već uzeo drugi tim');
    T.ticons[who] = T.ticons[q] = icon;
    return;
  }
  if (['pick', 'accept', 'decline', 'tname'].includes(body.type)) {
    if (host || T.phase !== 'teams') err('Krivi trenutak');
    const other = body.pid;
    if (body.type !== 'tname' && other != null && (other === who || !T.players.some(p => p.id === other))) err('Krivi igrač');
    if (body.type === 'decline') { if (T.picks[other] === who) T.picks[other] = null; return; }
    if (body.type === 'pick' || body.type === 'accept') {
      if (partnerOf(T, who)) err('Već imaš partnera');
      if (body.type === 'accept' && T.picks[other] !== who) err('Taj igrač te nije odabrao');
      if (other != null && partnerOf(T, other)) err('Taj igrač već ima partnera');
      T.picks[who] = other ?? null; // pick: a request (null cancels it); picking someone who asked you is the same as accepting
      if (partnerOf(T, who)) // a new team: requests to either of them are void now
        for (const [x, y] of Object.entries(T.picks)) if (x !== who && x !== other && (y === who || y === other)) T.picks[x] = null;
      return;
    }
    {
      const q = partnerOf(T, who), name = cleanName(body.name);
      if (!name) err('Upiši ime tima');
      T.tnames[who] = name;
      if (q) T.tnames[q] = name; // partners share one team name
    }
    return;
  }
  const m = T.matches.find(x => x.id === body.match);
  if (!m || m.w != null || T.phase !== 'play') err('Nema te igre');
  if (body.type === 'forceConfirm') {
    if (!host || !decided(T, m)) err('Igra još nije gotova');
    return finish(T, m, rnd, now);
  }
  if (host || !playersOf(T, m).includes(who)) err('Nisi u ovoj igri');
  const scorer = who === m.scorer;
  switch (body.type) {
    case 'take': m.scorer = who; m.confirms = []; m.disputed = null; return;
    case 'reopen': // the last game's final hand was wrong: bring that game back to fix it
      if (!scorer || m.hands.length || !m.prev.length) err('Nema igre za vratiti');
      ({ hands: m.hands, belot: m.belot } = m.prev.pop()); m.confirms = []; m.disputed = null;
      return;
    case 'hand': case 'delHand': case 'belot': {
      if (!scorer) err('Blok vodi drugi igrač');
      const hands = m.hands.slice();
      let belot = m.belot;
      if (body.type === 'belot') { if (![0, 1, null].includes(body.team)) err('Krivi tim'); belot = body.team; } // null = undo
      else {
        const k = body.idx ?? hands.length;
        if (!Number.isInteger(k) || k < 0 || k > hands.length || (body.type === 'delHand' && k === hands.length)) err('Nema te ruke');
        if (body.type === 'hand') hands[k] = checkHand(body.hand); else hands.splice(k, 1);
      }
      if (hands.length > 200) err('Previše ruku');
      m.hands = hands; m.belot = belot; m.confirms = []; m.disputed = null; // any change needs fresh confirmations
      advance(T, m);
      return;
    }
    case 'confirm': case 'dispute': {
      if (scorer || !decided(T, m)) err('Krivi trenutak');
      if (body.type === 'dispute') { m.confirms = []; m.disputed = who; return; }
      if (!m.confirms.includes(who)) m.confirms.push(who);
      if (playersOf(T, m).every(p => p === m.scorer || m.confirms.includes(p))) finish(T, m, rnd, now);
      return;
    }
  }
  err('Nepoznata radnja');
}

// The teams phase ends on its own when the minute is up.
function tick(T, now, rnd) {
  // no waiting for the clock once every human has a partner and their pair confirmed (with only bots: straight away)
  const ready = () => T.players.every(p => p.bot || (partnerOf(T, p.id) && T.tdone?.[p.id]));
  if (T.phase === 'teams' && (now >= T.deadline || ready())) { formTeams(T, rnd, now); return true; }
  return false;
}

// Final order of teams (indices), best first. Kup: the champion, then the rest by when they took their second loss
// (later is better, so the final's loser is 2nd). Nokaut: the final, then the match for 3rd place, then the rest by when
// they lost. Liga: the table.
function ranking(T) {
  if (T.format === 'liga') return standings(T).map(r => r.i);
  if (T.format === 'nokaut') {
    const top = ['F', 'B'].map(p => T.matches.find(m => m.pool === p)).filter(Boolean).flatMap(m => m.w ? [m.b, m.a] : [m.a, m.b]);
    const outAt = T.teams.map(() => -1);
    T.matches.forEach((m, k) => { if (m.w != null) outAt[m.w ? m.a : m.b] = k; });
    return [...top, ...T.teams.map((_, i) => i).filter(i => !top.includes(i)).sort((a, b) => outAt[b] - outAt[a] || a - b)];
  }
  const losses = T.teams.map(() => 0), outAt = T.teams.map(() => -1);
  T.matches.forEach((m, k) => {
    if (m.w == null) return;
    const l = m.w === 0 ? m.b : m.a;
    if (++losses[l] === 2 || m.pool === 'F') outAt[l] = k; // the final's loser is 2nd, even with one loss
  });
  return T.teams.map((_, i) => i).sort((a, b) => (b === T.champ) - (a === T.champ) || outAt[b] - outAt[a] || a - b);
}

// Test bots, one move per call (the server calls this every second): bots wander the lobby room, accept partner
// requests, a bot keeping the blok writes a random hand, and bots confirm a finished game. Returns true if anything changed.
function botStep(T, now, rnd) {
  let changed = false;
  const bots = T.players.filter(p => p.bot);
  if (!bots.length) return false;
  if (T.phase === 'lobby') {
    for (const b of bots) if (rnd() < 0.15) { act(T, b.id, { type: 'move', x: 0.1 + rnd() * 0.8, y: 0.1 + rnd() * 0.8 }, now, rnd); changed = true; }
    return changed;
  }
  if (T.phase === 'teams') {
    for (const b of bots) {
      const by = T.players.find(p => T.picks[p.id] === b.id);
      if (by && !partnerOf(T, b.id) && !partnerOf(T, by.id)) { act(T, b.id, { type: 'accept', pid: by.id }, now, rnd); changed = true; }
    }
    // bots pair up with each other at once, keeping one free bot for every human still without a partner
    const free = bots.filter(b => !partnerOf(T, b.id) && !T.picks[b.id] && !T.players.some(p => T.picks[p.id] === b.id));
    let spare = free.length - T.players.filter(p => !p.bot && !partnerOf(T, p.id)).length;
    while (spare >= 2) {
      const [x, y] = free.splice(0, 2); spare -= 2;
      act(T, x.id, { type: 'pick', pid: y.id }, now, rnd); act(T, y.id, { type: 'accept', pid: x.id }, now, rnd); changed = true;
    }
    return changed;
  }
  if (T.phase !== 'play' || now < (T.startAt ?? 0)) return false; // like everyone else, bots wait for the countdown
  for (const m of T.matches.filter(x => x.w == null)) {
    if (decided(T, m)) {
      const b = playersOf(T, m).find(p => isBot(T, p) && p !== m.scorer && !m.confirms.includes(p));
      if (b) { act(T, b, { type: 'confirm', match: m.id }, now, rnd); changed = true; }
    } else if (isBot(T, m.scorer)) {
      const zv = () => rnd() < 0.3 ? [ZV[Math.floor(rnd() * 3)]] : [];
      act(T, m.scorer, { type: 'hand', match: m.id, hand: { caller: rnd() < 0.5 ? 0 : 1, cards: [Math.floor(rnd() * 163)], zv: [zv(), zv()] } }, now, rnd);
      changed = true;
    }
  }
  return changed;
}

// What phones and the host screen get: everything except the secret tokens.
const view = T => ({ ...T, hostToken: undefined, songs: songOrder(T), players: T.players.map(({ id, name, bot, x, y }) => ({ id, name, bot, x, y })),
  table: T.format === 'liga' && T.teams.length ? tableWithMoves(T) : null, ranking: T.phase === 'done' ? ranking(T) : null });

module.exports = { ICONS, skipStep, create, join, act, tick, botStep, decided, formTeams, kupPairs, nokautPairs, standings, ranking, partnerOf, view, cleanName,
  songOrder, musicStep, unstep, trackOk, TEAM_SECONDS, START_SECONDS };
