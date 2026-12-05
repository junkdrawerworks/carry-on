// Saving to Google Drive, so the list and trips follow a person from device to device.
// The page keeps working from localStorage exactly as before. When someone turns this on, everything goes
// into one small file in a "Carry On" folder in their own Google Drive, and what their other devices saved
// there is merged back in, bag by bag, thing by thing and tick by tick (model.js).
// Nothing about this shows away from carry-on.junkdrawer.works.
import { cleanDoc, canon, mergeDocs, slim } from './model.js';
import { KEY } from './store.js';

// The junkdrawer.works OAuth client, shared by every junkdrawer.works project. Google only accepts it
// from this address, so anywhere else (localhost, the single-file copy) nothing about Drive shows.
const ORIGINS = ['https://carry-on.junkdrawer.works'];
const CLIENT_ID = ORIGINS.includes(location.origin) ? '897653851078-p5jrh2bto6h3bj0lc4jist3k1vsc1pj4.apps.googleusercontent.com' : '';
// drive.file, like every junkdrawer.works project: Google lets them see only the files they made.
// Ours are one folder and one file in it, found by their appProperties, never by name.
const SCOPE = 'https://www.googleapis.com/auth/drive.file', API = 'https://www.googleapis.com/';
const FOLDER = { name: 'Carry On', mimeType: 'application/vnd.google-apps.folder', appProperties: { carryon: 'folder' } };
const FILE = { name: 'Carry On.json', mimeType: 'application/json', appProperties: { carryon: 'sync' } };
// KT is shared by every junkdrawer.works project: one sign-in, good for an hour, serves them all.
const KS = 'carry-on.sync', KT = 'junkdrawer.google';
const RETRY = { retry: true }, BUSY = { busy: true };
const OFFLINE = 'You’re offline. Changes are kept here and go to Drive when you’re back online.';
// What went wrong, in Google's own terms (Drive API v3 guide, "Resolve errors"). A Google account's storage is shared
// by Drive, Gmail and Photos, so a full one is common, and nothing here can fix it.
const FULL = 'Your Google storage is full, so Drive can’t take your changes; they’re safe here. To sync again, free up space in Google Drive, Gmail or Photos, or get more storage.';
function trouble(e) {
  if (e === BUSY) return 'Google Drive is busy right now. Try again in a few minutes.';
  if (e?.reason === 'storageQuotaExceeded') return FULL;
  if (e?.http > 0) return `Google Drive said no (error ${e.http}).`;
  return 'Couldn’t reach Google Drive. Check the connection and try again.';
}
// Google asks for these to be tried again after a wait that grows each time (the same guide: 403 rateLimitExceeded and
// userRateLimitExceeded, 429, and 500, 502, 503 and 504): Drive is busy, not saying no.
const busyNow = e => e?.http === 429 || [500, 502, 503, 504].includes(e?.http)
  || (e?.http === 403 && ['rateLimitExceeded', 'userRateLimitExceeded'].includes(e.reason));

const get = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const put = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// The working copy: localStorage, unless the page gives its own (drive.source), as Carry On's page does, so that while
// this browser can't save, what's on screen still goes to Drive and what Drive brings still shows. kept() says whether
// what read() gives is saved, so it's still there after a reload.
let source = {
  read: () => cleanDoc(get(KEY)),
  write: text => { try { localStorage.setItem(KEY, text); } catch { /* keep what's on screen */ } },
  kept: () => true,
};
// fileId, version and hash: the Drive file this device last synced with, its version then, and a fingerprint of what it
// held, as read here (sync() doesn't read it again while its version stays the same).
const fresh = () => ({ on: false, email: '', name: '', last: 0, fileId: '', version: '', hash: '' });

let st = { ...fresh(), ...(get(KS) || {}) }, tok = get(KT);
let status = 'off', note = '', busy = null, again = false, client = null, gisLoading = false, pushT = null;
// Goes up whenever saving stops (Stop, Erase, or either in another tab), so a sync already under way then
// leaves Drive and this device alone instead of putting back what it read before.
let gen = 0;
// watchers: { f, alive, clock } for each bit of page that shows the status, kept while alive() says it's still on the
// page. clock: it shows how long ago the last sync was, too (the cloud's words, the card's "Last synced").
const ups = [], watchers = [];

// Which version of the Drive file this device last synced with is kept only while the working copy is saved: after a
// reload, what's here is what was saved, which may not hold everything that version had.
const saveSt = () => put(KS, source.kept() ? st : { ...st, version: '', hash: '' });
// A short fingerprint of a text (cyrb53, and its length), to tell whether what's here is what Drive has without
// keeping a copy of it.
function hash(s) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) + '.' + s.length.toString(36);
}
const good = t => !!(t && t.token && t.exp - 60000 > Date.now() && String(t.scope || '').includes(SCOPE));
// The same Google account. A sign-in that doesn't say whose it is isn't taken to be anyone's.
const sameAccount = (a, b) => !!a && String(a).toLowerCase() === String(b).toLowerCase();
// A sign-in this device can use: more than a minute left, and for the Google account this device saves to. On a
// shared computer the newest sign-in may be someone else's, made in another junkdrawer.works project, and this list
// doesn't go to their Drive. (Until this device knows its account, when Drive is first turned on, any will do.)
const usable = t => good(t) && (!st.email || sameAccount(t.email, st.email));
// This page's sign-in, or a newer one another junkdrawer.works project saved, if it's usable.
const live = () => usable(tok) || (usable(get(KT)) && !!(tok = get(KT)));
const unwatch = w => { const i = watchers.indexOf(w); if (i >= 0) watchers.splice(i, 1); };
// Lets go of the bits of page that have gone (a Settings screen drawn again holds a new card), so they don't pile up,
// each holding its old screen, while nothing calls setStatus (with Drive off, say).
const sweep = () => { for (const w of [...watchers]) { let on = false; try { on = w.alive(); } catch { /* gone */ } if (!on) unwatch(w); } };
const tell = w => { try { if (w.f(status) === false) unwatch(w); } catch { unwatch(w); } };
function setStatus(s, n = '') {
  status = s; note = n;
  sweep();
  for (const w of [...watchers]) tell(w);
}

async function api(method, path, body, type, t = tok) {
  if (!t) throw { auth: true };
  const headers = { Authorization: 'Bearer ' + t.token };
  if (type) headers['Content-Type'] = type;
  // A request that got no answer at all (no connection, or cut off) is a connection problem; one Google answered with a
  // refusal says why in its body: { error: { errors: [{ reason }] } }.
  let r;
  try { r = await fetch(API + path, { method, headers, body }); } catch { throw { net: true }; }
  // Google refused the sign-in: forget it here, and for the other projects unless one has a newer one already.
  if (r.status === 401) { if (get(KT)?.token === t.token) put(KT, null); if (tok?.token === t.token) tok = null; throw { auth: true }; }
  if (!r.ok) {
    let why = null;
    try { why = (await r.json())?.error; } catch { /* no reason given */ }
    throw { http: r.status, reason: String(why?.errors?.[0]?.reason || why?.status || '') };
  }
  if (r.status === 204) return null;
  // The answer cut off as it came is a connection problem too. (One that isn't JSON at all is a SyntaxError.)
  return r.json().catch(e => { throw e instanceof SyntaxError ? e : { net: true }; });
}
const query = meta => {
  const [k, v] = Object.entries(meta.appProperties)[0];
  return encodeURIComponent(`appProperties has { key='${k}' and value='${v}' } and trashed=false`);
};
async function findAll(meta, fields) {
  const x = await api('GET', `drive/v3/files?spaces=drive&orderBy=createdTime&pageSize=10&fields=${encodeURIComponent('files(' + fields + ')')}&q=${query(meta)}`);
  return x?.files || [];
}
async function folder() { // the "Carry On" folder, made the first time (or again, if it was deleted)
  const [f] = await findAll(FOLDER, 'id');
  return f ? f.id : (await api('POST', 'drive/v3/files?fields=id', JSON.stringify(FOLDER), 'application/json')).id;
}
async function download(id) {
  // A file that isn't JSON at all (cut short, say) is unreadable too, not a connection problem.
  const raw = await api('GET', `drive/v3/files/${id}?alt=media`).catch(e => { throw e instanceof SyntaxError ? { unreadable: true } : e; });
  if (!raw || raw.app !== 'carry-on') throw { unreadable: true };
  return cleanDoc(raw);
}
async function create(body) {
  const dir = await folder(), b = 'carry-on-' + Date.now().toString(36);
  return api('POST', 'upload/drive/v3/files?uploadType=multipart&fields=id,version',
    `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ ...FILE, parents: [dir] })}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${body}\r\n--${b}--`,
    `multipart/related; boundary=${b}`);
}
// Whose a sign-in is, from Google itself. The email kept with a sign-in only says whose it was meant to be.
function account(t) {
  return api('GET', 'drive/v3/about?fields=' + encodeURIComponent('user(displayName,emailAddress)'), null, null, t)
    .then(x => ({ email: x?.user?.emailAddress || '', name: x?.user?.displayName || '' }));
}
// Before the first sync with a sign-in that didn't say whose it is: the account this device saves to from now on.
async function learnAccount(g) {
  const t = tok, who = await account(t);
  if (!who.email) throw { http: 0 };
  if (g !== gen) return;
  st.email = who.email; st.name = who.name; saveSt();
  t.email = who.email; // and for the next junkdrawer.works project, so it can skip the account chooser
  if (get(KT)?.token === t.token) put(KT, t);
}

// A busy Drive (busyNow) is tried again after 2 seconds, then 4, as Google's guide asks, and then given up on till the
// next sync (BUSY). Stopping saving meanwhile ends it there, giving undefined.
async function patiently(f, g, waits = 0) {
  try { return await f(); } catch (e) {
    if (!busyNow(e) || g !== gen) throw e;
    if (waits >= 2) throw BUSY;
    await new Promise(r => setTimeout(r, 2000 * 2 ** waits));
    if (g !== gen) return undefined;
    return patiently(f, g, waits + 1);
  }
}

// What run() gives when something was saved here while it ran: Drive has the merged copy, and sync() goes round again.
const AGAIN = { again: true };
// One sync: read the Drive copy, merge, write back what changed on either side. A Drive copy still at the version this
// device last synced with isn't read again: nothing has changed it since, and what's here holds everything it had. Then
// what's here goes to Drive only if it isn't what Drive has (by the fingerprint), so a sync with nothing new on either
// side asks Drive only for its list of files.
async function run(tries, g) {
  const local = source.read(), localText = canon(local);
  try {
    if (!st.email) await learnAccount(g);
    if (g !== gen) return false; // saving stopped meanwhile
    const files = await findAll(FILE, 'id,version');
    let file = files[0] || null;
    // A device's first sync with this file (or a file made fresh after the old one was deleted) makes things of
    // the same name on both sides into one, and an untouched starter list gives way to a list of the person's own
    // (model.js). Something deleted on either side stays deleted, as at every sync.
    const first = !file || st.fileId !== file.id;
    const unread = !first && files.length === 1 && !!st.version && String(file.version) === st.version;
    let remote = file && !unread ? await download(file.id) : null;
    // Two devices that each made the file at the same moment: fold the extras into the first and bin them. The
    // first one's ids win, since other devices already hold them.
    for (const extra of files.slice(1)) {
      remote = mergeDocs(await download(extra.id), remote, { first: true });
      await api('PATCH', `drive/v3/files/${extra.id}`, JSON.stringify({ trashed: true }), 'application/json');
    }
    // A trip deleted long ago goes to Drive as its details only (model.js slim), though a copy kept it whole.
    const merged = slim(remote ? mergeDocs(local, remote, { first }) : local), out = canon(merged);
    if (g !== gen) return false; // saving stopped meanwhile
    let version = file?.version;
    if (!file) ({ version } = file = await create(out));
    else if (unread ? hash(out) !== st.hash : canon(remote) !== out || files.length > 1) {
      // Another device may have saved since we read it; then start over with its version.
      const v = await api('GET', `drive/v3/files/${file.id}?fields=version`);
      if (String(v.version) !== String(file.version)) throw RETRY;
      const wrote = await api('PATCH', `upload/drive/v3/files/${file.id}?uploadType=media&fields=id,version`, out, 'application/json');
      // Drive can't refuse a write that was based on an older version, so look again: if another device
      // wrote straight after us, go round again so nothing of ours is lost. (If one still slips through,
      // this device keeps its changes and puts them back at its next sync.)
      const after = await api('GET', `drive/v3/files/${file.id}?fields=version`);
      if (String(after.version) !== String(wrote.version)) throw RETRY;
      version = wrote.version;
    }
    if (g !== gen) return false;
    // Saved here meanwhile, which isn't another device: this run ends, leaving the working copy as it is, and the
    // next merges the new change with what Drive has now. After a first merge that's a first merge again: Drive holds
    // this device's things under the ids of the same-named ones it had, and the working copy still has its own, which
    // a plain merge would keep beside them (two Dog bags).
    if (canon(source.read()) !== localText) return AGAIN;
    const changed = out !== localText;
    if (changed) source.write(out);
    st.fileId = file.id; st.version = String(version ?? ''); st.hash = hash(out); st.last = Date.now(); saveSt();
    return changed;
  } catch (e) {
    if (e === RETRY && tries < 4 && g === gen) return run(tries + 1, g);
    throw e;
  }
}

// quiet: a look at Drive while the page is on the screen (below), which leaves the cloud and the card as they are
// unless it brings something, or something goes wrong, so they don't flicker every 20 seconds.
let tried = 0; // when the last sync started
function sync(quiet = false) {
  if (!CLIENT_ID || !st.on) return Promise.resolve(false);
  if (!live()) { setStatus('tap'); return Promise.resolve(false); }
  if (busy) { again = true; return busy; }
  // This sync takes whatever was waiting to be sent.
  clearTimeout(pushT); pushT = null;
  tried = Date.now();
  if (quiet !== true) setStatus('busy');
  const g = gen;
  busy = patiently(() => run(0, g), g).then(changed => {
    if (g !== gen) return false;
    if (changed === AGAIN) { again = true; return false; }
    setStatus('ok');
    if (changed) ups.forEach(f => { try { f(); } catch (e) { console.error('Carry On: showing synced changes failed', e); } });
    return changed;
  }, e => {
    if (g !== gen) return false;
    if (e?.auth) setStatus('tap');
    else if (e?.unreadable) setStatus('error', 'The file in your Drive isn’t readable, so it was left alone. Save a backup here, then delete that file from the Carry On folder to start it fresh.');
    // With no connection at all it isn't a problem to fix: it syncs by itself when the connection comes back. Nor is a
    // busy Drive: the next try is five minutes off.
    else if (!navigator.onLine) setStatus('offline', OFFLINE);
    else if (e === BUSY) setStatus('wait', 'Google Drive is busy right now. It tries again in a few minutes.');
    else setStatus('error', e === RETRY ? 'Another device kept saving. Try again in a moment.' : trouble(e));
    return false;
  }).then(changed => {
    busy = null;
    if (again) { again = false; return sync(); }
    return changed;
  });
  return busy;
}

// ---------- signing in (Google Identity Services, in a pop-up) ----------
function loadGis() {
  if (!CLIENT_ID || client) return;
  if (window.google?.accounts?.oauth2) { init(); return; }
  if (gisLoading) return;
  gisLoading = true;
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
  s.onload = init;
  s.onerror = () => { gisLoading = false; setStatus(st.on ? 'tap' : 'off', 'Google sign-in didn’t load. Check the connection.'); };
  document.head.append(s);
}
function init() {
  if (client) return;
  client = google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID, scope: SCOPE, callback: gotToken,
    error_callback: e => setStatus(st.on ? 'tap' : 'off', e?.type === 'popup_closed' ? '' : 'Google sign-in didn’t finish.'),
  });
  setStatus(status, note);
}
function gotToken(r) {
  if (!r || r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) {
    setStatus(st.on ? 'tap' : 'off', 'Google Drive wasn’t allowed, so nothing was saved there. Try again and leave the Drive box ticked.');
    return;
  }
  const t = { token: r.access_token, exp: Date.now() + (+r.expires_in || 3600) * 1000, scope: r.scope || SCOPE, email: '' }, g = gen;
  setStatus('busy');
  // Google's window lets someone pick any account, whatever login_hint asked for, so ask Google whose this is
  // before using it, or telling the other junkdrawer.works projects whose it is.
  patiently(() => account(t), g).then(who => {
    if (g !== gen) return; // saving stopped meanwhile
    if (!who.email) throw { http: 0 };
    if (st.email && !sameAccount(who.email, st.email)) {
      setStatus('error', `You signed in as ${who.email}, but this device saves to ${st.email}, so nothing went to that Drive. Sign in as ${st.email}, or stop saving on this device to change accounts.`);
      return;
    }
    tok = { ...t, email: who.email };
    put(KT, tok);
    st.on = true; if (!st.email) { st.email = who.email; st.name = who.name; } saveSt();
    sync();
  }).catch(e => {
    if (g === gen) setStatus(st.on ? 'error' : 'off', e?.auth ? 'Google sign-in didn’t finish.' : trouble(e));
  });
}
// Turn it on. With a sign-in from any junkdrawer.works project still good, no Google window at all.
function start() {
  if (!CLIENT_ID) return;
  tok = get(KT);
  if (!live()) { signIn(); return; }
  st.on = true; if (!st.email && tok.email) st.email = tok.email; saveSt();
  sync(); // which asks Google whose the sign-in is first, if it didn't say
}
// Google only opens its window from a tap, so this has to run inside a click handler.
function signIn() {
  if (!client) { loadGis(); setStatus(status, 'Google sign-in is still loading. Tap again in a second.'); return; }
  const hint = st.email || tok?.email || '';
  client.requestAccessToken(hint ? { prompt: '', login_hint: hint } : { prompt: 'select_account' });
}
// Stop on this device. The shared sign-in stays for the other projects, and nothing is revoked:
// revoking would cancel Google's permission for every project on this client.
function stop() {
  clearTimeout(pushT); pushT = null;
  gen++;
  st = fresh(); saveSt(); setStatus('off');
}
function now() { if (!st.on) start(); else if (!live()) signIn(); else sync(); } // inside a tap

// ---------- the bits of page ----------
function ago(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function title() {
  return status === 'busy' ? 'Syncing with Google Drive'
    : status === 'tap' ? 'Tap to sign in to Google again and sync'
      : status === 'error' ? note + ' Tap to try again.'
        : status === 'offline' || status === 'wait' ? note
          : 'Synced with Google Drive' + (st.last ? ' ' + ago(st.last) : '') + '. Tap to sync now.';
}
const CLOUD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18.5h10.5a4 4 0 0 0 .7-7.94A6 6 0 0 0 6.7 9.1 4.7 4.7 0 0 0 7 18.5z"/></svg>';

// The header button: a cloud with a dot, green when synced, amber while syncing, offline or waiting for a busy Drive,
// red when it needs a tap.
function chip(btn) {
  if (!btn) return;
  if (!CLIENT_ID) { btn.hidden = true; return; }
  btn.innerHTML = CLOUD + '<i class="dot"></i>';
  btn.addEventListener('click', now);
  watch(() => {
    btn.hidden = !st.on;
    btn.dataset.s = status;
    btn.title = title();
    btn.setAttribute('aria-label', title());
  }, undefined, true);
}

// The settings card: turn it on, see where it's saving, sync now, or stop. bring: opened to bring a list from Drive.
function card(host, { bring = false } = {}) {
  if (!host) return;
  if (!CLIENT_ID) { host.hidden = true; return; }
  loadGis();
  host.hidden = false;
  let armed = false;
  // A problem gets a red line of its own under the paragraph, as it does with Drive off, so it stands out.
  const line = () => status === 'busy' ? 'Syncing now.'
    : status === 'tap' ? 'Google signs you out after an hour. Tap <b>Sync now</b> to sign back in; your changes are safe here meanwhile.'
      : status === 'error' ? ''
        : status === 'offline' || status === 'wait' ? esc(note)
          : st.last ? `Last synced ${ago(st.last)}.` : '';
  // Drawn only when what it says has changed, and a button that had the focus has it again, so the minute's look at
  // the clock (below) doesn't take the focus away.
  let drawn = '';
  function draw() {
    if (!host.isConnected) return false; // the screen it was on has gone
    const html = st.on
      ? `<h2>Saved to Google Drive</h2>
        <p>Your list and trips are saved to <b>${esc(st.email || 'your Google Drive')}</b>, in a folder called “Carry On”, and show up on every device where you turn this on. ${line()}</p>
        ${status === 'error' && note ? `<p class="err">${esc(note)}</p>` : ''}
        <div class="row"><button class="btn" type="button" data-a="now"${status === 'busy' ? ' disabled' : ''}>Sync now</button>
        <button class="btn quiet" type="button" data-a="off">${armed ? 'Tap again to stop' : 'Stop saving on this device'}</button></div>`
      : `<h2>Save across devices</h2>
        <p>${bring ? 'Sign in with the Google account your Carry On list is saved in. Carry On looks in its own “Carry On” folder there' : 'Keep your list and trips in your own Google Drive and they’ll be the same on every phone and computer where you turn this on, ticks included. They go in a “Carry On” folder'}, and the junkdrawer.works projects can’t see anything else in your Drive. <a href="https://junkdrawer.works/privacy.html">Privacy</a></p>
        ${note ? `<p class="err">${esc(note)}</p>` : ''}
        <div class="row"><button class="btn primary" type="button" data-a="on">Save to Google Drive</button></div>`;
    if (html === drawn) return;
    drawn = html;
    const had = host.contains(document.activeElement) ? document.activeElement.dataset.a : '';
    host.innerHTML = html;
    if (had) host.querySelector(`button[data-a="${had}"]:not([disabled])`)?.focus({ preventScroll: true });
    host.querySelectorAll('button[data-a]').forEach(b => b.addEventListener('click', () => {
      const a = b.dataset.a;
      if (a === 'on') start();
      else if (a === 'now') now();
      else if (!armed) { armed = true; draw(); }
      else { armed = false; stop(); }
    }));
  }
  watch(draw, () => host.isConnected, true);
}
function watch(f, alive = () => true, clock = false) { sweep(); watchers.push({ f, alive, clock }); f(status); }

// The page saved something: it goes to Drive once the changes pause for a few seconds, so a run of ticks goes in one
// sync rather than one each, but no later than MOST after the first of them while they keep coming, and straight away
// when the page is hidden or left (flush).
const PAUSE = 3000, MOST = 10000;
let firstAt = 0;
function changed() {
  if (!CLIENT_ID || !st.on) return;
  if (!live()) { clearTimeout(pushT); pushT = null; setStatus('tap'); return; }
  const now = Date.now();
  if (!pushT) firstAt = now;
  clearTimeout(pushT);
  pushT = setTimeout(sync, Math.max(0, Math.min(PAUSE, firstAt + MOST - now)));
}
function flush() { if (pushT && st.on) sync(); }

export const drive = {
  ready: !!CLIENT_ID,
  isOn: () => !!CLIENT_ID && st.on,
  email: () => (CLIENT_ID && st.on ? st.email : ''), // the Google account it saves to
  chip, card, changed, now, stop,
  onUpdate(f) { ups.push(f); }, // synced data landed in the working copy
  // read() gives the working copy (a doc, which a sync only reads), write(text) takes the merged one, and kept() says
  // whether the working copy is saved.
  source(read, write, kept = () => true) { source = { read, write, kept }; },
  // Drive turned on or off, syncing or synced: f(status), status being 'off', 'busy', 'ok' (a sync has ended well),
  // 'offline', 'wait' (Drive was busy; it tries again by itself), 'tap' or 'error'. Watching stops once alive() is
  // false (the bit of page has gone), or when f returns false.
  watch(f, alive) { if (CLIENT_ID) watch(f, alive); },
  watchers: () => watchers.length, // for the tests
};

if (CLIENT_ID) {
  if (st.on) {
    loadGis(); // ready before the first tap
    status = live() ? 'ok' : 'tap';
    if (live()) setTimeout(sync, 0);
  }
  // Going into the background, or away, what's waiting goes now. Back on the page: a sync if the last was a while ago;
  // and if the hour's sign-in ran out meanwhile, the cloud says so now rather than staying green till the next change.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { flush(); return; }
    if (!st.on) return;
    if (!live()) setStatus('tap');
    else if (Date.now() - st.last > 30000) sync();
  });
  window.addEventListener('pagehide', flush);
  // The connection back: what waited goes to Drive now, not at the next look.
  window.addEventListener('online', () => { if (st.on) { if (live()) sync(); else setStatus('tap'); } });
  // While the page is on the screen, a look at Drive every 20 seconds, so two phones packing one trip see each other's
  // ticks within about that, though packing keeps the screen on and the page never comes back to look. With nothing new
  // a look is one small request (run). A busy Drive, or one that said no, is looked at again only after five minutes,
  // waiting longer as Google's guide asks; one still answering the last look isn't asked again meanwhile.
  setInterval(() => {
    if (document.hidden || !st.on || busy) return;
    if (!live()) { setStatus('tap'); return; }
    if ((status === 'wait' || status === 'error') && Date.now() - tried < 5 * 60000) return;
    sync(true);
  }, 20000);
  // "Synced just now" is worked out when a sync ends, so once a minute what shows how long ago is worked out again.
  setInterval(() => {
    if (document.hidden || !st.on || status !== 'ok') return;
    sweep();
    for (const w of watchers.filter(x => x.clock)) tell(w);
  }, 60000);
  window.addEventListener('storage', e => { // another tab signed in, stopped, or synced
    if (e.key === KS || e.key === KT) {
      st = { ...fresh(), ...(get(KS) || {}) };
      // A sign-in another tab or project saved is taken up only if it's for this device's account. If the shared
      // one was cleared because Google refused it, and it was this page's too, this page lets go of it.
      const t = get(KT);
      if (usable(t)) tok = t;
      else if (!t && e.key === KT && tok && (e.oldValue || '').includes(tok.token)) tok = null;
      if (!st.on) gen++;
      setStatus(st.on ? (busy ? 'busy' : live() ? 'ok' : 'tap') : 'off');
      if (st.on) loadGis();
    }
  });
}
