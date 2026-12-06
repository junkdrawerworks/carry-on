// Keeps the list and trips in this browser's localStorage, which is the working copy. Google Drive, when
// it's on, is a copy that sync.js merges into from every device.
import * as M from './model.js';

export const KEY = 'carry-on';
const DEVICE = 'carry-on.device'; // this device only: hide packed, folded bags, which way each trip is showing today,
// the hotel checklist ticked the morning you move on from a stop, and the lines put away for good

function text(k) { try { return localStorage.getItem(k); } catch { return null; } }
function parse(s) { try { return JSON.parse(s); } catch { return null; } }
const get = k => parse(text(k));
// Saves, giving back what went wrong (null when nothing did).
function put(k, v) {
  try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); return null; } catch (e) { return e || new Error('not saved'); }
}
// Why a save failed: 'full' when the browser says there's no room (QuotaExceededError, which older Firefox and Safari
// name or number differently), 'blocked' for anything else (a SecurityError, say, when the browser keeps no site data).
const why = e => (e?.name === 'QuotaExceededError' || e?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e?.code === 22 || e?.code === 1014 ? 'full' : 'blocked');

// This device's own settings, keeping only what's well formed, so junk left in storage can't stop the page. mode is
// which way each trip was shown, Going or Coming home ('go', 'back'), and modeOn the day each was picked: a pick
// lasts its own day. (modeOn is a map of its own, so a copy of the page from before still reads mode.) moved is the
// hotel checklist ticked on the morning you move on from a stop, for that day only: { day, ticks: { key: 1 } }. shut is
// the lines put away for good on this device ({ safari: 1 }: Safari's week, on Trips).
function readDevice() {
  const d = get(DEVICE);
  const map = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const moved = typeof d?.moved?.day === 'string' ? { day: d.moved.day, ticks: map(d.moved.ticks) } : null;
  return { hide: !!d?.hide, open: map(d?.open), mode: map(d?.mode), modeOn: map(d?.modeOn), moved, shut: map(d?.shut) };
}
let device = readDevice();
let last = text(KEY); // what this tab last read from storage or wrote there
// What's read has its long-deleted trips cut down to their details (model.js slim), and is saved so with the next change.
let doc = M.slim(M.cleanDoc(parse(last)));
const listeners = [];
// While saving here fails: why ('full' or 'blocked') and since when, until a save goes through. Meanwhile the changes
// are only in this page, in doc.
let failing = null;
const fail = e => { failing = { why: why(e), since: failing?.since ?? Date.now() }; };

// While saving fails, what's read (another tab's save, a sync landing) is merged with what's on screen rather than
// taking its place, so the changes that couldn't be saved stay.
function reload() {
  device = readDevice();
  last = text(KEY);
  const read = M.cleanDoc(parse(last));
  doc = M.slim(failing ? M.mergeDocs(read, doc) : read);
}
// If something else saved since this tab last looked (a tab that missed the news, or a page brought back from the
// browser's memory), a change goes onto that, so it can't put back what was there before.
function fresh() { if (text(KEY) !== last) reload(); }

function write(next) {
  doc = next;
  const out = M.canon(doc), err = put(KEY, out);
  if (err) fail(err);
  else { last = out; failing = null; }
  listeners.forEach(f => f(err ? failing.why : 'saved'));
}

export const store = {
  get doc() { return doc; },
  // { why: 'full' or 'blocked', since: when saving first failed } while it fails, or null.
  get failing() { return failing; },
  // Whether this browser lets anything be kept, tried before there's anything to save: a failure counts as failing.
  check() {
    const err = put(KEY + '.check', '1');
    if (err) fail(err); else try { localStorage.removeItem(KEY + '.check'); } catch { /* it was only a check */ }
    return failing;
  },
  // f(how): 'saved', 'full' or 'blocked' (a change that couldn't be saved), or 'synced' (what Google Drive brought).
  onSave(f) { listeners.push(f); },
  // Picks up what another tab wrote.
  reload,
  // The working copy for Google Drive (sync.js): what's on screen, saved or not, so what couldn't be saved here still
  // goes to Drive; and take(text) puts what Drive merged in its place, saving it if it can.
  current() { fresh(); return doc; },
  take(text) {
    doc = M.cleanDoc(parse(text));
    const err = put(KEY, text);
    if (err) fail(err);
    else { last = text; failing = null; }
    listeners.forEach(f => f('synced'));
  },
  // Every change goes through here: store.apply(d => M.putItem(d, {...}))
  apply(fn) {
    fresh();
    const next = fn(doc);
    if (next !== doc) write(next);
    return next;
  },

  get hide() { return device.hide; },
  set hide(v) { device.hide = !!v; put(DEVICE, device); },
  isOpen: id => !!device.open[id],
  setOpen(id, v) { if (v) device.open[id] = 1; else delete device.open[id]; put(DEVICE, device); },
  // Which way a trip was shown, if it was picked on day ('YYYY-MM-DD'). One picked on an earlier day, or saved before
  // picks had a day, doesn't count. Picking one lets go of those.
  mode: (id, day) => (device.modeOn[id] === day ? device.mode[id] : undefined),
  setMode(id, v, day) {
    for (const k of Object.keys(device.mode)) if (device.modeOn[k] !== day) delete device.mode[k];
    for (const k of Object.keys(device.modeOn)) if (device.modeOn[k] !== day) delete device.modeOn[k];
    device.mode[id] = v;
    device.modeOn[id] = day;
    put(DEVICE, device);
  },

  // A job of the hotel checklist ticked on the morning you move on from a stop (app.js movingOn), on day: kept on this
  // device for that day only, apart from the trip's own ticks. Ticking one on another day lets go of the day before's.
  movedTick: (k, day) => device.moved?.day === day && !!device.moved.ticks[k],
  setMovedTick(k, v, day) {
    if (device.moved?.day !== day) device.moved = { day, ticks: {} };
    if (v) device.moved.ticks[k] = 1; else delete device.moved.ticks[k];
    put(DEVICE, device);
  },

  // A line put away for good on this device (Safari's week, on Trips).
  isShut: k => !!device.shut[k],
  shut(k) { device.shut[k] = 1; put(DEVICE, device); },

  backup() { fresh(); return JSON.stringify({ ...M.cleanDoc(doc), saved: new Date().toISOString() }, null, 1); },
  // Merges a backup in, record by record, so nothing here is lost. Returns how many of each it brought back or
  // changed: { things, jobs, bags, lists (of jobs), occasions, trips }.
  restoreBackup(json) {
    const raw = parse(json);
    if (raw?.app !== M.APP || typeof raw.bags !== 'object') throw new Error('That file isn’t a Carry On backup.');
    const incoming = M.cleanDoc(raw);
    fresh();
    // Where the backup and this device each made a thing of the same name, it becomes one with this device's id,
    // which Drive and the other devices hold too.
    // Nothing here counts as removed by it (keepAll): something the backup has deleted but this device still has
    // stays.
    const merged = M.mergeDocs(incoming, doc, { first: true, keepAll: true });
    // Something deleted here since the backup was saved comes back, stamped newer than its deletion as Undo does,
    // so the next sync doesn't delete it again. That includes untouched starter things, which a first merge
    // otherwise leaves deleted.
    const n = { things: 0, jobs: 0, bags: 0, lists: 0, occasions: 0, trips: 0 };
    for (const coll of ['bags', 'items', 'tags', 'trips']) {
      for (const [id, x] of Object.entries(merged[coll])) {
        const was = doc[coll][id], had = incoming[coll][id];
        if (was && M.gone(was) && had && !M.gone(had)) {
          const back = { ...x, t: Math.max(M.stamp(x), was.del + 1) };
          delete back.del;
          // A trip's dates as old as they were.
          if (coll === 'trips' && M.datesT(x) < back.t) back.dt = M.datesT(x);
          merged[coll][id] = back;
        }
        const now = merged[coll][id], same = was && !M.gone(was) && M.canon({ ...now, t: 0 }) === M.canon({ ...was, t: 0 });
        if (M.gone(now) || same) continue;
        const jobs = ['leave', 'back'].includes((coll === 'bags' ? now : merged.bags[now.bag])?.kind);
        n[{ bags: jobs ? 'lists' : 'bags', items: jobs ? 'jobs' : 'things', tags: 'occasions', trips: 'trips' }[coll]]++;
      }
    }
    write(M.slim(merged));
    return n;
  },
  erase() {
    // Erased, nothing is left unsaved.
    try { localStorage.removeItem(KEY); localStorage.removeItem(DEVICE); failing = null; } catch { /* already gone */ }
    device = readDevice();
    last = text(KEY);
    doc = M.blankDoc();
  },
};
