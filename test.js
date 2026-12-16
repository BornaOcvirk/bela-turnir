// npm test — tournament rules (turnir.js). Plain asserts, no framework.
const assert = require('assert');
const Tn = require('./turnir');

let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function lobby(n, format = 'kup', target = 1001) {
  const T = Tn.create('ABCDE', 'host');
  for (let i = 0; i < n; i++) Tn.join(T, 'P' + i, 'tok' + i, rnd);
  Tn.act(T, 'host', { type: 'settings', format, target }, 0, rnd);
  Tn.act(T, 'host', { type: 'start' }, 0, rnd);
  return T;
}
const others = (T, m) => [...T.teams[m.a].players, ...T.teams[m.b].players].filter(p => p !== m.scorer);
// Plays a match to the end through the real actions: the scorer writes hands, the other three confirm.
// second: who wins game 2 (liga: a different team = a 1:1 draw; kup/nokaut: 1:1, then winTeam takes game 3).
function play(T, m, winTeam, second = winTeam) {
  const hand = t => ({ caller: t, cards: [t ? 0 : 162, t ? 162 : 0], zv: [[], []] });
  while (!Tn.decided(T, m)) Tn.act(T, m.scorer, { type: 'hand', match: m.id, hand: hand(m.prev.length === 1 ? second : winTeam) }, 0, rnd);
  for (const p of others(T, m)) Tn.act(T, p, { type: 'confirm', match: m.id }, 0, rnd);
  assert.notStrictEqual(m.w, null);
}
const open = T => T.matches.filter(m => m.w == null);

// Join: names are unique ignoring case and spaces; a reload with the same token gets the same player back.
{
  const T = Tn.create('ABCDE', 'h');
  const a = Tn.join(T, '  Ana  ', 't1', rnd);
  assert.throws(() => Tn.join(T, 'ana', 't2', rnd), /zauzeto/);
  assert.throws(() => Tn.join(T, 'ANA ', 't3', rnd), /zauzeto/);
  assert.throws(() => Tn.join(T, '   ', 't4', rnd), /ime/);
  assert.strictEqual(Tn.join(T, 'whatever', 't1', rnd), a);
  assert.strictEqual(T.players.length, 1);
  assert.throws(() => Tn.act(T, 'host', { type: 'start' }, 0, rnd), /4 igrača/);
  assert.throws(() => Tn.act(T, a.id, { type: 'settings', format: 'kup', target: 1001 }, 0, rnd), /trenutak/);
}

// A taken icon: refused for another pair
{
  const T = lobby(8), [a, b, c, d] = T.players.map(p => p.id);
  Tn.act(T, a, { type: 'pick', pid: b }, 0, rnd); Tn.act(T, b, { type: 'accept', pid: a }, 0, rnd);
  Tn.act(T, c, { type: 'pick', pid: d }, 0, rnd); Tn.act(T, d, { type: 'accept', pid: c }, 0, rnd);
  Tn.act(T, a, { type: 'ticon', icon: 'H' }, 0, rnd);
  assert.throws(() => Tn.act(T, c, { type: 'ticon', icon: 'H' }, 0, rnd), /drugi tim/);
}
// 32 teams, 20 icons: everyone still gets a valid one
{
  const T = lobby(64); Tn.tick(T, 1e9, rnd);
  assert(T.teams.length === 32 && T.teams.every(x => Tn.ICONS.includes(x.icon)));
  assert.strictEqual(new Set(T.teams.slice(0, 20).map(x => x.icon)).size, 20);
}
// Teams: mutual picks pair up and share a team name, the rest pair at random, odd count leaves exactly one out.
{
  const T = lobby(7);
  const [p0, p1, p2, p3] = T.players.map(p => p.id);
  Tn.act(T, p0, { type: 'pick', pid: p1 }, 0, rnd);
  Tn.act(T, p1, { type: 'pick', pid: p0 }, 0, rnd);
  Tn.act(T, p2, { type: 'pick', pid: p3 }, 0, rnd); // not mutual
  Tn.act(T, p1, { type: 'tname', name: 'Asovi' }, 0, rnd);
  assert.strictEqual(T.tnames[p0], 'Asovi');
  // icons: only a pair can choose, partners share it, another team can't take it, a bad id is refused
  assert.throws(() => Tn.act(T, p2, { type: 'ticon', icon: 'TA' }, 0, rnd), /partnera/);
  assert.throws(() => Tn.act(T, p0, { type: 'ticon', icon: '../x' }, 0, rnd), /Krivi znak/);
  Tn.act(T, p0, { type: 'ticon', icon: 'TA' }, 0, rnd);
  assert.strictEqual(T.ticons[p1], 'TA');
  Tn.act(T, p1, { type: 'ticon', icon: 'PQ' }, 0, rnd);
  assert.strictEqual(T.ticons[p0], 'PQ');
  assert.throws(() => Tn.act(T, p0, { type: 'pick', pid: p0 }, 0, rnd));
  assert.strictEqual(Tn.tick(T, 59999, rnd), false);
  assert.strictEqual(Tn.tick(T, 60000, rnd), true);
  assert.strictEqual(T.teams.length, 3);
  assert.notStrictEqual(T.out, null);
  const t = T.teams.find(x => x.players.includes(p0));
  assert.deepStrictEqual([...t.players].sort(), [p0, p1].sort());
  assert.strictEqual(t.name, 'Asovi');
  assert.strictEqual(t.icon, 'PQ');
  assert.strictEqual(new Set(T.teams.map(x => x.icon)).size, 3); // the others got different icons
  assert(T.teams.every(x => Tn.ICONS.includes(x.icon)));
  const all = T.teams.flatMap(x => x.players).concat(T.out);
  assert.strictEqual(new Set(all).size, 7);
  assert.strictEqual(new Set(T.teams.map(x => x.name.toLowerCase())).size, 3);
}

// Match flow: only the scorer writes, all three others must confirm, "nije točno" clears confirmations, "uzmi blok" works.
{
  const T = lobby(4);
  Tn.tick(T, 1e9, rnd);
  const m = T.matches[0], [x, y, z] = others(T, m);
  assert.throws(() => Tn.act(T, x, { type: 'hand', match: m.id, hand: { caller: 0, cards: [100], zv: [[], []] } }, 0, rnd), /drugi igrač/);
  assert.throws(() => Tn.act(T, m.scorer, { type: 'hand', match: m.id, hand: { caller: 0, cards: [170], zv: [[], []] } }, 0, rnd), /0–162/);
  assert.throws(() => Tn.act(T, m.scorer, { type: 'hand', match: m.id, hand: { caller: 0, cards: [100], zv: [[30], []] } }, 0, rnd), /Krivi/);
  Tn.act(T, m.scorer, { type: 'hand', match: m.id, hand: { caller: 0, cards: [100], zv: [[20], []], score: [9999, 0] } }, 0, rnd);
  assert.deepStrictEqual(m.hands[0].score, [120, 62]); // client's score is ignored
  assert.throws(() => Tn.act(T, x, { type: 'confirm', match: m.id }, 0, rnd), /trenutak/); // not finished yet
  Tn.act(T, m.scorer, { type: 'belot', match: m.id, team: 1 }, 0, rnd);
  assert.strictEqual(m.prev.length, 1); assert.deepStrictEqual(m.hands, []); assert.strictEqual(m.w, null); // best of three: game 2
  assert.throws(() => Tn.act(T, x, { type: 'confirm', match: m.id }, 0, rnd), /trenutak/);
  Tn.act(T, m.scorer, { type: 'belot', match: m.id, team: 1 }, 0, rnd);
  Tn.act(T, x, { type: 'confirm', match: m.id }, 0, rnd);
  Tn.act(T, y, { type: 'dispute', match: m.id }, 0, rnd);
  assert.deepStrictEqual(m.confirms, []);
  assert.strictEqual(m.disputed, y);
  Tn.act(T, y, { type: 'take', match: m.id }, 0, rnd); // y takes over the blok
  assert.strictEqual(m.scorer, y);
  const rest = others(T, m);
  Tn.act(T, rest[0], { type: 'confirm', match: m.id }, 0, rnd);
  Tn.act(T, rest[1], { type: 'confirm', match: m.id }, 0, rnd);
  assert.strictEqual(m.w, null);
  Tn.act(T, rest[2], { type: 'confirm', match: m.id }, 0, rnd);
  assert.strictEqual(m.w, 1); // belot for team b
  // 2 teams: a lost once, plays b again in the final
  assert.strictEqual(T.phase, 'play');
  assert.strictEqual(open(T)[0].pool, 'F');
}

// Double elimination: for 2–16 teams with random results there is always one champion, nobody plays twice in a
// round, exactly one final, everyone eliminated has 2 losses (the final's loser may have 1), and the champion at most 1.
for (let n = 4; n <= 32; n += 2) for (let rep = 0; rep < 5; rep++) {
  const T = lobby(n);
  Tn.tick(T, 1e9, rnd);
  let guard = 0;
  while (T.phase === 'play') {
    const ms = open(T);
    const teamsIn = ms.flatMap(m => [m.a, m.b]);
    assert.strictEqual(new Set(teamsIn).size, teamsIn.length);
    for (const m of ms) play(T, m, rnd() < 0.5 ? 0 : 1);
    assert(++guard < 100);
  }
  assert.strictEqual(T.phase, 'done');
  const F = T.matches.filter(m => m.pool === 'F');
  assert.strictEqual(F.length, 1);
  const finalLoser = F[0].w ? F[0].a : F[0].b;
  T.teams.forEach((t, i) => i === T.champ || assert(i === finalLoser ? t.losses >= 1 : t.losses === 2));
  assert(T.teams[T.champ].losses <= 1);
  assert.deepStrictEqual(Tn.ranking(T).slice(0, 2), [T.champ, finalLoser]);
}

// One final only: the one-loss team winning it is champion straight away, the unbeaten team is 2nd.
{
  const T = lobby(4);
  Tn.tick(T, 1e9, rnd);
  play(T, open(T)[0], 1); // b loses → final
  const f = open(T)[0];
  assert.strictEqual(f.pool, 'F');
  const lowerSide = T.teams[f.a].losses ? 0 : 1;
  play(T, f, lowerSide);
  assert.strictEqual(T.phase, 'done');
  assert.strictEqual(T.champ, lowerSide ? f.b : f.a);
  assert.deepStrictEqual(Tn.ranking(T).slice(0, 2), [T.champ, lowerSide ? f.a : f.b]);
}

// Liga: everyone meets everyone once, no team twice in a round, 2 games a match (2 points a win, 1 a draw), table
// sorted by points, then wins, then card points difference.
for (let n = 4; n <= 20; n += 2) {
  const T = lobby(n, 'liga', 101);
  Tn.tick(T, 1e9, rnd);
  const met = new Set();
  while (T.phase === 'play') {
    const ms = open(T), ins = ms.flatMap(m => [m.a, m.b]);
    assert.strictEqual(new Set(ins).size, ins.length);
    for (const m of ms) { met.add([m.a, m.b].sort().join()); play(T, m, rnd() < 0.5 ? 0 : 1, rnd() < 0.5 ? 0 : 1); }
  }
  const k = T.teams.length;
  assert.strictEqual(met.size, k * (k - 1) / 2);
  assert.strictEqual(T.matches.length, k * (k - 1) / 2);
  const s = Tn.standings(T);
  assert.strictEqual(T.champ, s[0].i);
  for (const r of s) assert.strictEqual(r.pts, 2 * r.w + r.n);
  assert.strictEqual(s.reduce((a, r) => a + r.pts, 0), 2 * T.matches.length);
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1], b = s[i];
    assert(a.pts > b.pts || (a.pts === b.pts && (a.w > b.w || (a.w === b.w && a.d >= b.d))));
  }
}

// Host can confirm a finished match for players who left, but not an unfinished one; view hides tokens.
{
  const T = lobby(4);
  Tn.tick(T, 1e9, rnd);
  const m = T.matches[0];
  assert.throws(() => Tn.act(T, 'host', { type: 'forceConfirm', match: m.id }, 0, rnd), /gotova/);
  Tn.act(T, m.scorer, { type: 'belot', match: m.id, team: 0 }, 0, rnd);
  assert.throws(() => Tn.act(T, 'host', { type: 'forceConfirm', match: m.id }, 0, rnd), /gotova/); // 1:0, not decided
  Tn.act(T, m.scorer, { type: 'belot', match: m.id, team: 0 }, 0, rnd);
  Tn.act(T, 'host', { type: 'forceConfirm', match: m.id }, 0, rnd);
  assert.strictEqual(m.w, 0);
  const v = JSON.stringify(Tn.view(T));
  assert(!v.includes('tok0') && !v.includes('"host"'));
}

// Partner requests: a request alone is no team; accept forms it and locks both; decline clears; locked can't change.
{
  const T = lobby(6);
  const [a, b, c, d] = T.players.map(p => p.id);
  Tn.act(T, a, { type: 'pick', pid: b }, 0, rnd);
  Tn.act(T, c, { type: 'pick', pid: b }, 0, rnd);
  assert.strictEqual(Tn.partnerOf(T, a), null);
  assert.throws(() => Tn.act(T, d, { type: 'accept', pid: a }, 0, rnd), /nije odabrao/);
  Tn.act(T, b, { type: 'accept', pid: a }, 0, rnd);
  assert.strictEqual(Tn.partnerOf(T, a), b);
  assert.strictEqual(T.picks[c], null); // c's request to b is void now
  assert.throws(() => Tn.act(T, a, { type: 'pick', pid: c }, 0, rnd), /Već imaš partnera/);
  assert.throws(() => Tn.act(T, a, { type: 'pick', pid: null }, 0, rnd), /Već imaš partnera/);
  assert.throws(() => Tn.act(T, c, { type: 'pick', pid: a }, 0, rnd), /već ima partnera/);
  Tn.act(T, c, { type: 'pick', pid: d }, 0, rnd);
  Tn.act(T, d, { type: 'decline', pid: c }, 0, rnd);
  assert.strictEqual(T.picks[c], null);
  Tn.act(T, a, { type: 'tname', name: 'Asovi' }, 0, rnd);
  assert.strictEqual(T.tnames[b], 'Asovi');
}

// Lobby room: moving is clamped to the room and only allowed in the lobby.
{
  const T = Tn.create('ABCDE', 'h');
  const p = Tn.join(T, 'Ana', 't', rnd);
  assert(p.x >= 0.15 && p.x <= 0.85 && p.y >= 0.15 && p.y <= 0.85);
  Tn.act(T, p.id, { type: 'move', x: 1.7, y: -3 }, 0, rnd);
  assert.deepStrictEqual([p.x, p.y], [1, 0]);
  assert.throws(() => Tn.act(T, p.id, { type: 'move', x: 'a', y: 0 }, 0, rnd), /Krivi/);
  assert.throws(() => Tn.act(T, 'host', { type: 'move', x: 0, y: 0 }, 0, rnd), /trenutak/);
}

// Bracket pairing: with 8 teams, round 2 of the upper bracket pairs the winners of matches 1+2 and 3+4, and the
// lower bracket pairs the losers the same way (a tree the host can draw).
{
  const T = lobby(16);
  Tn.tick(T, 1e9, rnd);
  const r1 = open(T);
  for (const m of r1) play(T, m, rnd() < 0.5 ? 0 : 1);
  const won = m => m.w ? m.b : m.a, lost = m => m.w ? m.a : m.b, key = (x, y) => [x, y].sort((p, q) => p - q).join();
  const r2 = open(T), have = r2.map(m => key(m.a, m.b));
  for (let k = 0; k < 4; k += 2) {
    assert(have.includes(key(won(r1[k]), won(r1[k + 1]))));
    assert(have.includes(key(lost(r1[k]), lost(r1[k + 1]))));
  }
}

// Nokaut: one loss and you're out (only the semifinal losers play on, for 3rd place), nobody plays twice in a round,
// n-1 matches plus the match for 3rd place, and the ranking reads the final and the 3rd-place match.
for (let n = 4; n <= 40; n += 2) for (let rep = 0; rep < 3; rep++) {
  const T = lobby(n, 'nokaut');
  Tn.tick(T, 1e9, rnd);
  while (T.phase === 'play') {
    const ms = open(T), seen = new Set();
    for (const m of ms) for (const i of [m.a, m.b]) { assert(!seen.has(i)); seen.add(i); }
    for (const m of ms) play(T, m, rnd() < 0.5 ? 0 : 1);
  }
  const k = T.teams.length, win = m => m.w ? m.b : m.a, lose = m => m.w ? m.a : m.b;
  const F = T.matches.filter(m => m.pool === 'F'), B = T.matches.filter(m => m.pool === 'B'), S = T.matches.filter(m => m.pool === 'S');
  assert.strictEqual(F.length, 1);
  assert.strictEqual(B.length, k >= 4 ? 1 : 0);
  assert.strictEqual(T.matches.length, k - 1 + B.length);
  if (B.length) assert.deepStrictEqual([B[0].a, B[0].b].sort(), S.map(lose).sort());
  T.teams.forEach((t, i) => assert(t.losses <= 1 || S.some(m => lose(m) === i)));
  assert.strictEqual(T.champ, win(F[0]));
  const r = Tn.ranking(T);
  assert.deepStrictEqual(r.slice(0, 2), [win(F[0]), lose(F[0])]);
  if (B.length) assert.deepStrictEqual(r.slice(2, 4), [win(B[0]), lose(B[0])]);
  assert.deepStrictEqual([...r].sort((x, y) => x - y), T.teams.map((_, i) => i));
}
// Nokaut tree: with 8 teams round 2 pairs the winners of slots 1+2 and 3+4 (the semifinals); with 6 teams round 1 has
// 2 byes and round 2 has exactly 4 teams.
{
  const T = lobby(16, 'nokaut');
  Tn.tick(T, 1e9, rnd);
  assert(T.seq.length === 4 && T.seq.every(x => x.length === 2));
  const r1 = open(T), win = m => m.w ? m.b : m.a;
  for (const m of r1) play(T, m, rnd() < 0.5 ? 0 : 1);
  const r2 = open(T);
  assert(r2.length === 2 && r2.every(m => m.pool === 'S'));
  for (let j = 0; j < 2; j++) assert.deepStrictEqual([r2[j].a, r2[j].b], [win(r1[2 * j]), win(r1[2 * j + 1])]);
}
{
  const T = lobby(12, 'nokaut');
  Tn.tick(T, 1e9, rnd);
  assert.strictEqual(T.seq.filter(x => x.length === 1).length, 2);
  for (const m of open(T)) play(T, m, 0);
  assert(open(T).length === 2 && open(T).every(m => m.pool === 'S'));
}

// Ranking: kup = champion, then the final's loser, every team once; liga = the table order.
for (let n = 4; n <= 20; n += 2) {
  const T = lobby(n);
  Tn.tick(T, 1e9, rnd);
  while (T.phase === 'play') for (const m of open(T)) play(T, m, rnd() < 0.5 ? 0 : 1);
  const r = Tn.ranking(T), last = T.matches.at(-1);
  assert.strictEqual(r[0], T.champ);
  assert.strictEqual(r[1], last.w === 0 ? last.b : last.a);
  assert.deepStrictEqual([...r].sort((x, y) => x - y), T.teams.map((_, i) => i));
  assert.deepStrictEqual(Tn.view(T).ranking, r);
}
{
  const T = lobby(8, 'liga', 101);
  Tn.tick(T, 1e9, rnd);
  while (T.phase === 'play') for (const m of open(T)) play(T, m, rnd() < 0.5 ? 0 : 1);
  assert.deepStrictEqual(Tn.ranking(T), Tn.standings(T).map(x => x.i));
}

// Bots: only the host adds them in the lobby; a bot picked by a player picks them back; a human always keeps the blok
// when there is one; an all-bot tournament plays itself to the end in both formats.
for (const format of ['kup', 'nokaut', 'liga']) {
  const T = Tn.create('ABCDE', 'host');
  const me = Tn.join(T, 'Ja', 'tok', rnd);
  assert.throws(() => Tn.act(T, me.id, { type: 'addBot' }, 0, rnd), /trenutak/);
  for (let i = 0; i < 7; i++) Tn.act(T, 'host', { type: 'addBot' }, 0, rnd);
  assert.deepStrictEqual(T.players.filter(p => p.bot).map(p => p.name), ['Bot 1', 'Bot 2', 'Bot 3', 'Bot 4', 'Bot 5', 'Bot 6', 'Bot 7']);
  Tn.act(T, 'host', { type: 'settings', format, target: 301 }, 0, rnd);
  Tn.act(T, 'host', { type: 'start' }, 0, rnd);
  const bot1 = T.players[1].id;
  Tn.act(T, me.id, { type: 'pick', pid: bot1 }, 0, rnd);
  Tn.botStep(T, 0, rnd);
  assert.strictEqual(T.picks[bot1], me.id);
  Tn.tick(T, 1e9, rnd);
  assert.deepStrictEqual([...T.teams.find(t => t.players.includes(me.id)).players].sort(), [me.id, bot1].sort());
  for (const m of T.matches) if (four4(T, m).includes(me.id)) assert.strictEqual(m.scorer, me.id);
  // the human's match: they write hands and the three bots confirm by themselves
  let guard = 0, clock = 2e9;
  while (T.phase === 'play' && guard++ < 5000) {
    const mine = T.matches.find(m => m.w == null && four4(T, m).includes(me.id));
    if (mine && require('./public/bela').winner({ hands: mine.hands, target: T.target, belot: mine.belot }) == null)
      Tn.act(T, me.id, { type: 'hand', match: mine.id, hand: { caller: 0, cards: [162], zv: [[], []] } }, 0, rnd);
    Tn.botStep(T, clock += 1e6, rnd); // the clock runs on, so each new round's minute passes
  }
  assert.strictEqual(T.phase, 'done', format + ' with bots did not finish');
  for (const m of T.matches) if (format === 'liga') assert.strictEqual(m.prev.length, 1); // liga: always 2 games
    else assert.strictEqual(m.prev.filter(g => g.w === m.w).length + 1, 2);                // kup/nokaut: the winner took 2
}
// Every new round starts a minute (START_SECONDS) after it is drawn, the same moment for all its matches.
{
  const T = lobby(8);
  Tn.tick(T, 1e9, rnd);
  assert.strictEqual(T.startAt, 1e9 + Tn.START_SECONDS * 1000);
  for (const m of [...T.matches]) play(T, m, 0); // only round 1's matches
  assert.strictEqual(T.round, 2);
  assert.strictEqual(T.startAt, Tn.START_SECONDS * 1000); // play() confirms at now = 0
}
// The host can skip the countdown (only the host, only forwards in time).
{
  const T = lobby(8);
  Tn.tick(T, 1e9, rnd);
  assert.throws(() => Tn.act(T, T.players[0].id, { type: 'startNow' }, 1e9 + 5, rnd), /trenutak/);
  Tn.act(T, 'host', { type: 'startNow' }, 1e9 + 5, rnd);
  assert.strictEqual(T.startAt, 1e9 + 5);
  Tn.act(T, 'host', { type: 'startNow' }, 1e9 + 9, rnd);
  assert.strictEqual(T.startAt, 1e9 + 5);
}
// Bots wait for the countdown too: nothing before startAt, they play from it on.
{
  const T = Tn.create('ABCDE', 'host');
  for (let i = 0; i < 8; i++) Tn.act(T, 'host', { type: 'addBot' }, 0, rnd);
  Tn.act(T, 'host', { type: 'start' }, 0, rnd);
  Tn.botStep(T, 0, rnd); Tn.tick(T, 1e9, rnd);
  assert.strictEqual(T.phase, 'play');
  assert.strictEqual(Tn.botStep(T, T.startAt - 1, rnd), false);
  assert(T.matches.every(m => !m.hands.length));
  assert.strictEqual(Tn.botStep(T, T.startAt, rnd), true);
  assert(T.matches.every(m => m.hands.length === 1));
}
// Partner picking: bots pair up with each other at once (keeping a free bot for a human without a partner), and the
// phase ends early once every human has a partner and a team name; with only bots it ends straight away.
{
  const T = Tn.create('ABCDE', 'host');
  for (let i = 0; i < 8; i++) Tn.act(T, 'host', { type: 'addBot' }, 0, rnd);
  Tn.act(T, 'host', { type: 'start' }, 0, rnd);
  Tn.botStep(T, 0, rnd);
  assert(Tn.tick(T, 0, rnd));
  assert.strictEqual(T.phase, 'play');
  assert.strictEqual(T.out, null);
}
{
  const T = Tn.create('ABCDE', 'host'), me = Tn.join(T, 'Ja', 'tokja', rnd);
  for (let i = 0; i < 7; i++) Tn.act(T, 'host', { type: 'addBot' }, 0, rnd);
  Tn.act(T, 'host', { type: 'start' }, 0, rnd);
  Tn.botStep(T, 0, rnd);
  assert.strictEqual(T.players.filter(p => p.bot && !Tn.partnerOf(T, p.id)).length, 1); // 3 bot teams, 1 bot kept free
  assert(!Tn.tick(T, 0, rnd));                                                       // the human has no partner yet
  const bot = T.players.find(p => p.bot && !Tn.partnerOf(T, p.id)).id;
  Tn.act(T, me.id, { type: 'pick', pid: bot }, 0, rnd); Tn.botStep(T, 0, rnd);
  assert.throws(() => Tn.act(T, me.id, { type: 'tdone' }, 0, rnd), /ime tima/);    // no confirming without a name
  assert.throws(() => Tn.act(T, me.id, { type: 'tname', name: '   ' }, 0, rnd), /ime tima/);
  Tn.act(T, me.id, { type: 'tname', name: 'Asovi' }, 0, rnd);
  Tn.act(T, me.id, { type: 'ticon', icon: 'HK' }, 0, rnd);
  assert(!Tn.tick(T, 0, rnd));                                                       // name and icon, but not confirmed
  Tn.act(T, me.id, { type: 'ticon', icon: 'TA' }, 0, rnd);                           // so the icon can still change
  Tn.act(T, me.id, { type: 'tdone' }, 0, rnd);
  Tn.act(T, me.id, { type: 'tdone', on: false }, 0, rnd);                            // "promijeni": not done any more
  assert(!Tn.tick(T, 0, rnd));
  Tn.act(T, me.id, { type: 'ticon', icon: 'HK' }, 0, rnd);
  Tn.act(T, me.id, { type: 'tdone' }, 0, rnd);
  assert(Tn.tick(T, 0, rnd));
  assert.strictEqual(T.teams.find(t => t.players.includes(me.id)).icon, 'HK');
  assert.strictEqual(T.out, null);
  assert(T.teams.some(t => t.name === 'Asovi' && t.players.includes(me.id)));
}
// Best of three (kup, nokaut): 1:1 goes to a third game, "vrati prošlu igru" brings the last game back for the
// scorer only and only on an empty new game; liga is decided by one game.
{
  const T = lobby(8);
  Tn.tick(T, 1e9, rnd);
  const m = T.matches[0], o = others(T, m)[0], win = team => ({ caller: team, cards: [team ? 0 : 162, team ? 162 : 0], zv: [[], []] });
  while (!m.prev.length) Tn.act(T, m.scorer, { type: 'hand', match: m.id, hand: win(0) }, 0, rnd);
  const game1 = m.prev[0].hands.length;
  assert.throws(() => Tn.act(T, o, { type: 'reopen', match: m.id }, 0, rnd), /vratiti/);
  Tn.act(T, m.scorer, { type: 'reopen', match: m.id }, 0, rnd);
  assert.strictEqual(m.prev.length, 0); assert.strictEqual(m.hands.length, game1);
  Tn.act(T, m.scorer, { type: 'delHand', match: m.id, idx: game1 - 1 }, 0, rnd); // fix: drop the wrong last hand…
  Tn.act(T, m.scorer, { type: 'hand', match: m.id, hand: win(0) }, 0, rnd);      // …and write it again: on to game 2
  assert.strictEqual(m.prev.length, 1);
  Tn.act(T, m.scorer, { type: 'hand', match: m.id, hand: win(1) }, 0, rnd);
  assert.throws(() => Tn.act(T, m.scorer, { type: 'reopen', match: m.id }, 0, rnd), /vratiti/); // new game has hands
  while (m.prev.length < 2) Tn.act(T, m.scorer, { type: 'hand', match: m.id, hand: win(1) }, 0, rnd);
  assert.deepStrictEqual(m.prev.map(g => g.w), [0, 1]); assert.strictEqual(m.w, null);  // 1:1 → game 3
  while (!Tn.decided(T, m)) Tn.act(T, m.scorer, { type: 'hand', match: m.id, hand: win(1) }, 0, rnd);
  for (const p of others(T, m)) Tn.act(T, p, { type: 'confirm', match: m.id }, 0, rnd);
  assert.strictEqual(m.w, 1);
}
{
  // liga: one game never decides; 1:1 is a draw, a point each and no loss
  const T = lobby(8, 'liga');
  Tn.tick(T, 1e9, rnd);
  const m = T.matches[0];
  Tn.act(T, m.scorer, { type: 'belot', match: m.id, team: 0 }, 0, rnd);
  assert(!Tn.decided(T, m)); assert.strictEqual(m.prev.length, 1);
  Tn.act(T, m.scorer, { type: 'belot', match: m.id, team: 1 }, 0, rnd);
  assert(Tn.decided(T, m));
  for (const p of others(T, m)) Tn.act(T, p, { type: 'confirm', match: m.id }, 0, rnd);
  assert.strictEqual(m.w, -1);
  const row = i => Tn.standings(T).find(r => r.i === i);
  assert.deepStrictEqual([row(m.a).pts, row(m.b).pts, row(m.a).n, T.teams[m.a].losses, T.teams[m.b].losses], [1, 1, 1, 0, 0]);
  // the table's arrows: none after round 1, then places gained (+) or lost (−) since before the last round with results
  for (const x of open(T)) play(T, x, 0);
  assert(Tn.view(T).table.every(r => r.mv === undefined));
  for (const x of open(T)) play(T, x, 0);
  const v = Tn.view(T).table, before = Tn.standings(T, T.round - 2).map(r => r.i); // T.round is already the next round
  assert(v.every((r, k) => r.mv === before.indexOf(r.i) - k));
}
// Music: limits, duplicates, votes, order, delete rights, and the step that feeds Spotify one song at a time.
{
  const T = lobby(4), [p1, p2, p3] = T.players.map(p => p.id);
  const tr = k => ({ uri: 'spotify:track:' + 'abcdefghij' + k, name: 'Pjesma ' + k, artist: 'Izvođač', img: null, ms: 200000 });
  const add = (who, k, now = k) => Tn.act(T, who, { type: 'addSong', track: tr(k) }, now, rnd);
  add(p1, 1); add(p1, 2); add(p1, 3);
  assert.throws(() => add(p1, 4), /najviše 3/);
  assert.throws(() => add(p2, 1), /već na popisu/);
  assert.throws(() => Tn.act(T, p2, { type: 'addSong', track: { ...tr(5), uri: 'javascript:alert(1)' } }, 0, rnd), /Nepoznata/);
  add(p2, 5, 10); add('host', 6, 11);
  const id = k => T.songs.find(s => s.name === 'Pjesma ' + k).id;
  assert.deepStrictEqual(Tn.songOrder(T).map(s => s.name), ['Pjesma 1', 'Pjesma 2', 'Pjesma 3', 'Pjesma 5', 'Pjesma 6']); // 1 vote each (host 0), then time
  Tn.act(T, p2, { type: 'vote', song: id(3) }, 0, rnd); Tn.act(T, p3, { type: 'vote', song: id(3) }, 0, rnd);
  assert.strictEqual(Tn.songOrder(T)[0].name, 'Pjesma 3');
  Tn.act(T, p3, { type: 'vote', song: id(3) }, 0, rnd); // a second tap takes the vote back
  assert.strictEqual(T.songs.find(s => s.id === id(3)).votes.length, 2);
  assert.throws(() => Tn.act(T, p1, { type: 'vote', song: id(1) }, 0, rnd), /već glasao/);
  assert.throws(() => Tn.act(T, 'host', { type: 'vote', song: id(1) }, 0, rnd), /Glasaju igrači/);
  assert.throws(() => Tn.act(T, p2, { type: 'delSong', song: id(1) }, 0, rnd), /samo svoju/);
  Tn.act(T, p1, { type: 'delSong', song: id(1) }, 0, rnd);
  Tn.act(T, 'host', { type: 'delSong', song: id(5) }, 0, rnd);
  assert.deepStrictEqual(Tn.songOrder(T).map(s => s.name), ['Pjesma 3', 'Pjesma 2', 'Pjesma 6']);
  assert.throws(() => Tn.act(T, p1, { type: 'music', on: true }, 0, rnd), /organizator/);
  // Spotify step: nothing while the music is off; then start, queue near the end, and follow what Spotify plays
  assert.strictEqual(Tn.musicStep(T, null), null);
  Tn.act(T, 'host', { type: 'music', on: true }, 0, rnd);
  let a = Tn.musicStep(T, null);
  assert.deepStrictEqual([a.step, a.song.name, T.nextUp.name, T.songs.length], ['play', 'Pjesma 3', 'Pjesma 3', 2]);
  a = Tn.musicStep(T, null);                       // still nothing playing: start that same song, take no other
  assert.deepStrictEqual([a.step, a.song.name, T.songs.length], ['play', 'Pjesma 3', 2]);
  const st = (k, progress, playing = true) => ({ ...tr(k), progress, playing });
  assert.strictEqual(Tn.musicStep(T, st(3, 1000)), null);
  assert.strictEqual(T.playing.name, 'Pjesma 3'); assert.strictEqual(T.nextUp, null);
  assert.strictEqual(Tn.musicStep(T, st(3, 100000)), null);                   // middle of the song
  assert.strictEqual(Tn.musicStep(T, st(3, 120000, false)), null);            // paused in the middle: leave it alone
  a = Tn.musicStep(T, st(3, 190000));                                          // 10 s left: hand over the next one
  assert.deepStrictEqual([a.step, a.song.name], ['queue', 'Pjesma 2']);
  Tn.unstep(T, a.song);                                                        // Spotify said no: back on the list
  assert.strictEqual(T.nextUp, null); assert(T.songs.some(s => s.name === 'Pjesma 2'));
  a = Tn.musicStep(T, st(3, 195000));
  Tn.musicStep(T, st(2, 500));
  assert.strictEqual(T.playing.name, 'Pjesma 2');
  Tn.musicStep(T, { uri: 'spotify:track:zzzzzzzzzzzz', name: 'Nešto drugo', artist: 'X', img: null, ms: 1000, progress: 0, playing: true });
  assert.strictEqual(T.playing.name, 'Nešto drugo'); // played straight from Spotify: still shown
  // Pjesma 6 was handed over in that song's last seconds, but Spotify stopped back at its start: start Pjesma 6
  assert.strictEqual(T.nextUp.name, 'Pjesma 6');
  a = Tn.musicStep(T, { uri: 'spotify:track:zzzzzzzzzzzz', name: 'Nešto drugo', artist: 'X', img: null, ms: 1000, progress: 0, playing: false });
  assert.deepStrictEqual([a.step, a.song.name], ['play', 'Pjesma 6']);
  Tn.musicStep(T, st(6, 300));
  assert.strictEqual(T.playing.name, 'Pjesma 6');
  // ⏭ goes to the most-voted song; with nothing waiting it leaves the skip to Spotify
  Tn.act(T, p1, { type: 'addSong', track: tr(7) }, 0, rnd);
  assert.strictEqual(Tn.skipStep(T).name, 'Pjesma 7'); assert.strictEqual(T.nextUp.name, 'Pjesma 7');
  assert.strictEqual(Tn.skipStep(T).name, 'Pjesma 7');  // pressed twice: the same song, not the one after
  Tn.musicStep(T, st(7, 0)); T.songs = [];
  assert.strictEqual(Tn.skipStep(T), null);
  // a song the app started ran out, nothing was queued (the list was empty then), Spotify stopped at its start;
  // a song added afterwards starts on the next check
  assert.strictEqual(Tn.musicStep(T, st(7, 0, false)), null);
  Tn.act(T, p1, { type: 'addSong', track: tr(8) }, 0, rnd);
  a = Tn.musicStep(T, st(7, 0, false));
  assert.deepStrictEqual([a.step, a.song.name], ['play', 'Pjesma 8']);
  assert.deepStrictEqual(Tn.view(T).songs.map(s => s.name), Tn.songOrder(T).map(s => s.name));
}
function four4(T, m) { return [...T.teams[m.a].players, ...T.teams[m.b].players]; }

console.log('ok');
