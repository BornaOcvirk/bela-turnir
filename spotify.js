// The organiser's Spotify (Premium): login with PKCE (no client secret), song search, and playback control.
// Setup: a Spotify app at developer.spotify.com with redirect URI <site>/spotify/callback, its Client ID in SPOTIFY_CLIENT_ID.
const crypto = require('crypto');
const CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || '';
const ACC = 'https://accounts.spotify.com', API = 'https://api.spotify.com/v1';
const SCOPES = 'user-read-playback-state user-modify-playback-state';
const pending = new Map(); // state -> { code, verifier, redirect, at }: logins under way
const b64 = buf => buf.toString('base64url');

// The page to send the organiser to. state ties the answer back to the tournament.
function loginUrl(code, redirect) {
  if (!CLIENT_ID) throw new Error('Spotify nije postavljen na serveru (SPOTIFY_CLIENT_ID)');
  for (const [k, v] of pending) if (Date.now() - v.at > 600e3) pending.delete(k);
  const verifier = b64(crypto.randomBytes(48)), state = b64(crypto.randomBytes(16));
  pending.set(state, { code, verifier, redirect, at: Date.now() });
  return `${ACC}/authorize?` + new URLSearchParams({ client_id: CLIENT_ID, response_type: 'code', redirect_uri: redirect, scope: SCOPES, state,
    code_challenge_method: 'S256', code_challenge: b64(crypto.createHash('sha256').update(verifier).digest()) });
}

async function token(params) {
  const r = await fetch(`${ACC}/api/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...params }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error('Spotify: ' + (j.error_description || j.error || r.status));
  return j;
}
const keep = (sp, j) => { sp.access = j.access_token; sp.exp = Date.now() + j.expires_in * 1000; if (j.refresh_token) sp.refresh = j.refresh_token; return sp; };

// Spotify sent the organiser back: swap the one-time code for tokens. -> { code: tournament code, sp: tokens }
async function finish(state, authCode) {
  const p = pending.get(state);
  if (!p) throw new Error('Prijava na Spotify je istekla – pokušaj ponovo');
  pending.delete(state);
  const j = await token({ grant_type: 'authorization_code', code: authCode, redirect_uri: p.redirect, code_verifier: p.verifier });
  return { code: p.code, sp: keep({}, j) };
}

async function call(sp, method, path, body) {
  if (Date.now() > sp.exp - 60e3) keep(sp, await token({ grant_type: 'refresh_token', refresh_token: sp.refresh }));
  const r = await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + sp.access, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body) });
  const text = await r.text(), j = text ? (() => { try { return JSON.parse(text); } catch { return null; } })() : null;
  if (!r.ok) {
    const why = j?.error?.reason;
    const e = new Error(why === 'NO_ACTIVE_DEVICE' || r.status === 404 ? 'Otvori Spotify na računalu ili mobitelu i pusti bilo koju pjesmu'
      : why === 'PREMIUM_REQUIRED' ? 'Za upravljanje glazbom treba Spotify Premium' : j?.error?.message || 'Spotify greška ' + r.status);
    e.status = r.status; e.reason = why; throw e;
  }
  return j;
}

// A Spotify track -> the few fields the app keeps. The smallest album picture (64 px) is plenty for a pixel screen.
const track = t => ({ uri: t.uri, name: t.name, artist: (t.artists ?? []).map(a => a.name).join(', '),
  img: (t.album?.images ?? []).at(-1)?.url ?? null, ms: t.duration_ms });

const search = async (sp, q) => ((await call(sp, 'GET', '/search?' + new URLSearchParams({ q, type: 'track', limit: 10 })))?.tracks?.items ?? []).map(track);
// What plays now: { ...track, progress, playing } or null when nothing is open.
async function state(sp) {
  const j = await call(sp, 'GET', '/me/player');
  if (!j?.item || j.item.type !== 'track') return j ? { uri: null, playing: !!j.is_playing } : null;
  return { ...track(j.item), progress: j.progress_ms ?? 0, playing: !!j.is_playing };
}
const play = (sp, uri) => call(sp, 'PUT', '/me/player/play', uri ? { uris: [uri] } : undefined); // no uri: carry on
const queue = (sp, uri) => call(sp, 'POST', '/me/player/queue?' + new URLSearchParams({ uri }));
const pause = sp => call(sp, 'PUT', '/me/player/pause');
const next = sp => call(sp, 'POST', '/me/player/next');

module.exports = { enabled: !!CLIENT_ID, loginUrl, finish, search, state, play, queue, pause, next };
