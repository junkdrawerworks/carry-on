// The packing list, the trips, and how two copies of them merge. No page code, so the tests run it in Node.
//
// The list:
//   bag   { id, name, icon, kind, order, when, unless, note, t, del?, last? }
//           kind 'bag' holds things to pack; 'leave' holds jobs before leaving the house; 'back' jobs before
//           leaving the hotel, or with home on, jobs for when you're home (kindOf). when/unless are condition keys
//           (rules.js): the bag comes along only when one of
//           `when` applies (or always, when it's empty) and none of `unless` does. last: the whole bag packed last,
//           after the others, for the morning (a dog's bag, in use till the door): { v, t }, as a thing's is.
//           ahead: for a list of jobs before leaving the house, Do it ahead: how many days before a trip its jobs are due
//           (stop the mail a week before): { v: days, 0 for none, t }, as a thing's last is (rules.js aheadOf).
//           home: for a list of kind 'back', jobs for when you're home (the water main back on, the mail back), rather
//           than before leaving the hotel: { v, t }, as last is. Not a kind of its own: a copy of Carry On from before
//           would read an unknown kind as a bag of things to pack, on every phone, where it reads this one as a hotel
//           checklist, with the same ticks, and its saving the list doesn't take it away.
//   item  { id, name, bag, order, when, unless, qty, per, note, t, del?, last? }
//           per 'day': qty for each day of the trip (one, two or three), up to the laundry limit's days; otherwise
//           qty of it. A copy of Carry On from before two or three a day reads per 'day' as one a day.
//           last: packed last, in the morning, with the last things out the door (a charger still in the wall):
//           { v: true | false, t }, with its own change time. A thing that never had it has none. A copy of Carry On
//           from before it drops it when it reads a thing, so it merges on its own, as stops do: that copy saving the
//           thing doesn't take it away.
//           every: for one by the day, every day of the trip, past the laundry limit (contact lenses, dog food):
//           { v: true | false, t }, with its own change time, as last has. A copy of Carry On from before it counts the
//           thing up to the laundry limit, as before, and its saving the thing doesn't take it away.
//           buy: Buy it there when…: on a trip that calls for one of these condition keys (a Long stay, abroad), it's
//           bought there rather than packed (rules.js plan): { v: [keys], t }, [] once taken off, with its own change
//           time, as last has. A copy of Carry On from before it packs the thing as usual.
//           ahead: for a job before leaving the house, Do it ahead: how many days before a trip it's due, over its
//           list's: { v: days, 0 for as its list says, t }, with its own change time, as last has. A copy of Carry On
//           from before it counts the job for the morning, as before.
//   tag   { id, name, icon, order, t, del?, nights? }   an occasion a trip can have: work, the gym, a wedding
//           nights: Pick it by itself on trips of this many nights or more (a long stay on trips of 14): Plan a trip picks
//           it once the dates reach it (app.js tripForm): { v: nights, 0 for off, t }, with its own change time, as a
//           thing's last has. A list or a link doesn't carry it, so one used instead keeps it here. A copy of Carry On
//           from before it drops it when it reads an occasion, and doesn't pick it by itself; its saving the occasion
//           doesn't take it away.
// Settings: prefs { home, units, laundry } → { v, t }, v null for one put back to none (a backup's, undone). A copy of
// Carry On from before null reads it as none, as it reads one it never had.
// A trip:
//   { id, name, place, start, end, dt?, travel, t, del?, set, marks, extras, wx, stops? }
//   dt      when its dates last changed, where that isn't t (a new name since, say). Its dates merge by it, apart from
//           its other details, so a new name on one phone and new dates on the other both stay. A copy of Carry On
//           from before it drops it when it reads a trip, and the dates of a trip it saves count as changed when the
//           trip did, as everywhere before.
//   set     condition key → { v: true | false | null, t }. Occasions picked, and anything the person turned on
//           or off by hand over what the weather and place say (null puts it back to automatic). And 'laundry',
//           Laundry there (rules.js WASH): Yes (true), No (false) or Auto (null). And 'fly', 'drive' or 'train', other
//           than travel: Also, a second way of getting there (rules.js ALSO), true, or null once taken off. A copy of
//           Carry On from before it skips a way of getting there in set, so it keeps it and does nothing with it.
//   marks   'p:ID' packed (1), 'r:ID' back in the bag coming home (1) or not coming back (2), 'x:ID' 'skip' or
//           'add' for this trip only, or 'buy' (bought there instead of packed), or 'pack' (packed this trip, though My
//           list's Buy it there when… says to buy it there), 'b:ID' the bag it goes in this trip,
//           'l:ID' packed last this trip (true) or with the rest (false) over what My list says, 'q:ID' how many a
//           tick going stood for, for a thing that comes more than one (see pack), 'g:ID' got it (1) or not (0), for a
//           thing to buy there, or once the trip is over, one used up (rules.js got) → { v, t }. A copy of Carry On
//           from before 'buy' (or 'pack') reads it as neither, so the thing is on its list as it would be anyway; one
//           from before 'q' drops it when it reads a trip, so a tick it makes counts for as many as the list asks for, as
//           before; and so with 'g', which merges on its own, as the ticks do, so that copy's saving the trip doesn't
//           take it away.
//   extras  things added for this trip only: { id: { name, bag, t, del? } }
//   wx      the weather looked up for it (weather.js), the newest lookup wins. for: the place it was looked up
//           for, so a lookup of a trip's old place, landing from another device, doesn't count for the new one.
//           fcAt: when a lookup couldn't update the forecast and kept the last one's days, when that one was from.
//           v: which of Carry On's weather rules read it (weather.js WX_V); a lookup from before v has none, and is 1. A
//           trip that's over keeps the rules of its last lookup (rules.js conditions). elev: the place's height in
//           metres, for snow on high ground. A copy of Carry On from before v and elev drops them when it reads a trip,
//           and its own lookups are 1, with no height, as they are.
//   stops   the places a trip goes on to after its first one (place): { id: { place, from, t, del?, wx? } }, from
//           the night you get there. Each has its own wx, its place's weather for the trip's days. A trip with one
//           place has none. A copy of Carry On from before stops drops them when it reads a trip, so they merge
//           stop by stop, apart from the trip's details: that copy saving the trip doesn't take them away.
//
// A new field goes in with its own change time, as last and stops do: a copy of Carry On from before it drops it when
// it reads the record, and one that changes the record and writes it back would take a plain field away everywhere.
// (Writing it back unchanged doesn't: on a tie, the version with more keys wins.)
//
// t is when a record last changed, del when it was deleted. A deleted record keeps its details, so a deletion
// on one device reaches the others instead of the record coming back from their copy, and a change made after
// the deletion brings it back; a trip deleted more than 30 days ago keeps only its details (slim). A bag deleted on one
// device while a thing was added to it (or changed) on another, before or after the deletion, is still there while it
// holds that thing: see bags(). Starter records have t = 0
// ("untouched"): see mergeDocs for why that matters.

export const APP = 'carry-on';
export const KINDS = ['bag', 'leave', 'back'];
export const TRAVEL = ['fly', 'drive', 'train'];

// Spaces run together, and cut to max characters whole, so an emoji isn't split in half.
const str = (s, max) => Array.from(String(s ?? '').replace(/\s+/g, ' ').trimStart()).slice(0, max).join('').trimEnd();
// Not a name every JavaScript object already has ('__proto__', 'toString'): read back from an object, it would
// find that instead. Ids made here never look like one.
const idOk = id => typeof id === 'string' && /^[\w-]{1,48}$/.test(id) && !(id in Object.prototype);
// A record of a map by its key, only if the map itself has one.
const own = (m, k) => (m && Object.hasOwn(m, k) ? m[k] : undefined);
const tOk = t => (Number.isFinite(+t) && +t >= 0 ? Math.floor(+t) : 0);
const numOk = (x, lo, hi) => (Number.isFinite(+x) && x !== null && x !== '' ? Math.min(hi, Math.max(lo, +x)) : null);
const isDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
const keys = a => (Array.isArray(a) ? [...new Set(a.filter(idOk))].sort().slice(0, 40) : []);
const obj = x => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});

export function newId(prefix = '') {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return prefix + [...b].map(x => (x % 36).toString(36)).join('') + Date.now().toString(36).slice(-3);
}

// A change time that sorts after the record's last one, even if this device's clock is behind.
export const stamp = old => Math.max(Date.now(), (old?.t || 0) + 1, (old?.del || 0) + 1);

export const DEFAULT_TAGS = [
  { id: 'work', name: 'Work', icon: '💼' },
  { id: 'gym', name: 'Working out', icon: '🏋️' },
  { id: 'swim', name: 'Swimming', icon: '🏊' },
  { id: 'dressy', name: 'Dressing up', icon: '👔' },
  { id: 'outdoors', name: 'Outdoors', icon: '🥾' },
];

export function blankDoc() {
  const tags = {};
  DEFAULT_TAGS.forEach((x, i) => { tags[x.id] = { ...x, order: i, t: 0 }; });
  return { app: APP, v: 1, bags: {}, items: {}, tags, trips: {}, prefs: {} };
}

// ---------- cleaning what comes out of storage, a backup or Drive ----------

function rec(x, id, fields) {
  if (!x || typeof x !== 'object' || !idOk(id)) return null;
  const out = { id, ...fields, t: tOk(x.t) };
  if (tOk(x.del)) out.del = tOk(x.del);
  return out;
}

export function cleanBag(x, id = x?.id) {
  const name = str(x?.name, 60);
  if (!name) return null;
  return withOwn(rec(x, id, {
    name, icon: str(x.icon, 8) || '🧳', kind: KINDS.includes(x.kind) ? x.kind : 'bag',
    order: numOk(x.order, -1e9, 1e9) ?? 0, when: keys(x.when), unless: keys(x.unless), note: str(x.note, 140),
  }), x, BAG_OWN);
}

// Packed last, every day, a list for when you're home: { v, t } as saved, or true or false as a list or a change gives it, which takes the record's
// own time.
const cleanFlag = (v, t) => (typeof v === 'boolean' ? { v, t } : v && typeof v === 'object' && typeof v.v === 'boolean' ? { v: v.v, t: tOk(v.t) } : null);
// The fields of a bag or a thing with a change time of their own (see the top of this file): how each is cleaned, and
// what it is when it's off. Each merges on its own (mergeRec), and a list or a link carries it as its plain value,
// only when it's on (listOwn).
// Buy it there when…: { v: [condition keys], t } as saved, or the keys as a list or a change gives them, which take the
// thing's own time.
const cleanBuy = (v, t) => (Array.isArray(v) ? { v: keys(v), t } : v && typeof v === 'object' && Array.isArray(v.v) ? { v: keys(v.v), t: tOk(v.t) } : null);
// Do it ahead: { v: days, t } as saved, or the days as a list or a change gives them, which take the record's own time.
// Whole days, up to two weeks.
const aheadDays = v => Math.round(numOk(v, 0, 14));
const cleanAhead = (v, t) => (typeof v === 'number' && Number.isFinite(v) ? { v: aheadDays(v), t } : v && typeof v === 'object' && typeof v.v === 'number' && Number.isFinite(v.v) ? { v: aheadDays(v.v), t: tOk(v.t) } : null);
// Pick it by itself on trips of so many nights or more: { v: nights, t } as saved, or the nights as a change gives them,
// which take the occasion's own time. Whole nights, up to 90, the longest trip; 0 for off.
const longNights = v => Math.round(numOk(v, 0, 90));
const cleanNights = (v, t) => (typeof v === 'number' && Number.isFinite(v) ? { v: longNights(v), t } : v && typeof v === 'object' && typeof v.v === 'number' && Number.isFinite(v.v) ? { v: longNights(v.v), t: tOk(v.t) } : null);
const OWN = { last: [cleanFlag, false], every: [cleanFlag, false], buy: [cleanBuy, []], ahead: [cleanAhead, 0], home: [cleanFlag, false], nights: [cleanNights, 0] };
const OWN_KEYS = Object.keys(OWN);
const ITEM_OWN = ['last', 'every', 'buy', 'ahead'], BAG_OWN = ['last', 'ahead', 'home'], TAG_OWN = ['nights'];
// A list of jobs for when you're home: kind 'back' with home on, as saved or as a list has it.
export const isHome = b => b?.kind === 'back' && (b.home === true || b.home?.v === true);
// What a bag holds, as My list sorts them: 'bag', 'leave', 'back' (the hotel), or 'home'.
export const kindOf = b => (isHome(b) ? 'home' : b.kind);
// The condition keys of Buy it there when…, as saved or as a list has them.
export const buyKeys = x => (Array.isArray(x?.buy) ? x.buy : x?.buy?.v) || [];
// Buy it there when… with each key as f gives it, as saved or as a list has it.
const mapBuy = (b, f) => (Array.isArray(b) ? b.map(f) : b && typeof b === 'object' && Array.isArray(b.v) ? { ...b, v: b.v.map(f) } : b);
function withOwn(out, x, fields) {
  for (const k of fields) { const f = out && OWN[k][0](x[k], out.t); if (f) out[k] = f; }
  return out;
}
// A field's plain value: v, from { v, t }, or as a list gives it.
const plain = f => (f && typeof f === 'object' && !Array.isArray(f) && 'v' in f ? f.v : f);
const isOn = v => (Array.isArray(v) ? v.length > 0 : typeof v === 'number' ? v > 0 : v === true);
// Each own-time field a record has, as its plain value, for a change that gives it a time of its own.
const plainOwn = x => Object.fromEntries(OWN_KEYS.filter(k => x[k] !== undefined).map(k => [k, plain(x[k])]));
// A record's own-time fields as a list or a link carries them: each that's on, as its plain value.
export const listOwn = x => Object.fromEntries(OWN_KEYS.map(k => [k, plain(x[k])]).filter(([, v]) => isOn(v)));
// A record as a list carries it: its own-time fields as listOwn has them, the rest as they are.
export const listed = x => { const o = { ...x }; for (const k of OWN_KEYS) delete o[k]; return { ...o, ...listOwn(x) }; };
// Some sun (rules.js 'uv', a UV index of 3 or more) came in when this version was merged, at 10:25 am Eastern on
// 6 December 2026, to bring sunscreen, as the starter list's and a pasted list's sunscreen now say. A sunscreen already
// on a list that came for strong sun, last changed before then, comes for some sun too, as it's read: on every device,
// the same, and it stays the same, so it merges as one version (a tie, which the one with Some sun wins, having more
// keys). One changed since is as it was saved: Some sun taken off it stays off. A copy of Carry On from before keeps
// the key, as it keeps any.
const SOME_SUN = Date.UTC(2026, 11, 6, 15, 25), SUNSCREEN = /sunscreen|sun ?block|\bspf\b/i;
const someSun = (when, t, name) => (t < SOME_SUN && when.includes('sun') && !when.includes('uv') && SUNSCREEN.test(name) ? keys([...when, 'uv']) : when);
export function cleanItem(x, id = x?.id) {
  const name = str(x?.name, 80);
  if (!name || !idOk(x.bag)) return null;
  const out = rec(x, id, {
    name, bag: x.bag, order: numOk(x.order, -1e9, 1e9) ?? 0, when: keys(x.when), unless: keys(x.unless),
    qty: Math.round(numOk(x.qty, 1, 20) ?? 1), per: x.per === 'day' ? 'day' : '', note: str(x.note, 140),
  });
  if (out) out.when = someSun(out.when, out.t, name);
  return withOwn(out, x, ITEM_OWN);
}

export function cleanTag(x, id = x?.id) {
  const name = str(x?.name, 30);
  if (!name) return null;
  return withOwn(rec(x, id, { name, icon: str(x.icon, 8) || '🏷️', order: numOk(x.order, -1e9, 1e9) ?? 0 }), x, TAG_OWN);
}

export function cleanPlace(p) {
  const name = str(p?.name, 80);
  if (!name) return null;
  const out = { name, admin: str(p.admin, 80), country: str(p.country, 60), cc: /^[A-Z]{2}$/.test(p.cc) ? p.cc : '' };
  const lat = numOk(p.lat, -90, 90), lon = numOk(p.lon, -180, 180);
  if (lat !== null && lon !== null) { out.lat = Math.round(lat * 1e4) / 1e4; out.lon = Math.round(lon * 1e4) / 1e4; }
  return out;
}

const r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100;
function cleanDay(d) {
  if (!d || !isDay(d.d)) return null;
  const hi = numOk(d.hi, -90, 70), lo = numOk(d.lo, -90, 70);
  if (hi === null || lo === null) return null;
  const out = { d: d.d, hi: r1(hi), lo: r1(lo), mm: r1(numOk(d.mm, 0, 2000) ?? 0) };
  if (d.typ) {
    out.typ = 1;
    out.wet = r2(numOk(d.wet, 0, 1) ?? 0);
    out.sn = r2(numOk(d.sn, 0, 1) ?? 0);
    out.rad = r1(numOk(d.rad, 0, 60) ?? 0);
    // An estimate of the UV (weather.js uvEstimate); days saved before it have none.
    const uv = numOk(d.uv, 0, 20);
    if (uv !== null) out.uv = r1(uv);
  } else {
    for (const [k, lo2, hi2] of [['pop', 0, 100], ['rain', 0, 2000], ['snow', 0, 500], ['uv', 0, 20], ['code', 0, 99]]) {
      const v = numOk(d[k], lo2, hi2);
      if (v !== null) out[k] = k === 'code' || k === 'pop' ? Math.round(v) : r1(v);
    }
  }
  return out;
}
// for: the place it was looked up for, "lat,lon" (weather.js placeKey). fcAt: when a kept forecast is from. v: the
// rules that read it (weather.js WX_V), a whole number, none for 1. elev: the place's height, whole metres.
export function cleanWx(w) {
  if (!w || typeof w !== 'object' || !Array.isArray(w.days)) return null;
  const days = w.days.map(cleanDay).filter(Boolean).slice(0, 120);
  const where = typeof w.for === 'string' && w.for.length <= 30 && /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(w.for) ? w.for : '';
  const v = Number.isInteger(w.v) && w.v > 1 && w.v < 100 ? w.v : 0, elev = typeof w.elev === 'number' ? numOk(w.elev, -500, 9000) : null;
  return { at: tOk(w.at), ...(where ? { for: where } : {}), days, ...(w.err ? { err: str(w.err, 140) } : {}), ...(tOk(w.fcAt) ? { fcAt: tOk(w.fcAt) } : {}), ...(v ? { v } : {}), ...(elev !== null ? { elev: Math.round(elev) } : {}) };
}

// A tick's count ('q:ID') is a whole number up to 1820, 0 for none: as many as a thing can come, twenty a day (a list
// from a link or a paste can have more than three) every day of the longest trip, 91 days. Any lower and a tick for as
// many as that would read back as one for fewer, and never stay ticked.
export const MOST = 20 * 91;
const cleanMark = (m, k = '') => {
  if (!m || typeof m !== 'object') return null;
  const v = k[0] === 'q' ? (typeof m.v === 'number' ? Math.round(numOk(m.v, 0, MOST)) : undefined)
    : m.v === null ? null : typeof m.v === 'boolean' ? m.v : typeof m.v === 'number' ? numOk(m.v, 0, 9) : idOk(m.v) ? m.v : undefined;
  return v === undefined ? null : { v, t: tOk(m.t) };
};
function cleanMap(x, clean, keyOk = idOk) {
  const out = {};
  for (const [k, v] of Object.entries(obj(x))) { const c = keyOk(k) && clean(v, k); if (c) out[k] = c; }
  return out;
}
const markKey = k => /^[prxblqg]:/.test(k) && idOk(k.slice(2));
const cleanExtra = (x, id) => {
  const name = str(x?.name, 80);
  if (!name || !idOk(x.bag)) return null;
  return rec(x, id, { name, bag: x.bag });
};

const cleanStop = (x, id) => {
  const place = cleanPlace(x?.place);
  if (!place || !isDay(x.from)) return null;
  const out = rec(x, id, { place, from: x.from }), wx = cleanWx(x.wx);
  if (out && wx) out.wx = wx;
  return out;
};

export function cleanTrip(x, id = x?.id) {
  if (!x || typeof x !== 'object' || !isDay(x.start) || !isDay(x.end)) return null;
  const out = rec(x, id, {
    name: str(x.name, 60), place: cleanPlace(x.place), start: x.start, end: x.end < x.start ? x.start : x.end,
    travel: TRAVEL.includes(x.travel) ? x.travel : 'fly',
    set: cleanMap(x.set, cleanMark), marks: cleanMap(x.marks, cleanMark, markKey), extras: cleanMap(x.extras, cleanExtra),
    wx: cleanWx(x.wx), stops: cleanMap(x.stops, cleanStop),
  });
  if (out && !out.place) delete out.place;
  if (out && !out.wx) delete out.wx;
  if (out && typeof x.dt === 'number' && tOk(x.dt) < out.t) out.dt = tOk(x.dt);
  // A trip with one place is saved just as it was before there were stops.
  if (out && !Object.keys(out.stops).length) delete out.stops;
  return out;
}

const PREFS = {
  home: v => (typeof v === 'string' && /^[A-Z]{2}$/.test(v) ? v : undefined),
  units: v => (v === 'C' || v === 'F' ? v : undefined),
  laundry: v => { const n = numOk(v, 1, 30); return n === null ? undefined : Math.round(n); },
};

export function cleanDoc(raw) {
  const doc = blankDoc();
  if (!raw || typeof raw !== 'object') return doc;
  const take = (name, clean) => { if (raw[name] && typeof raw[name] === 'object') doc[name] = { ...(name === 'tags' ? doc.tags : {}), ...cleanMap(raw[name], clean) }; };
  take('bags', cleanBag); take('items', cleanItem); take('tags', cleanTag); take('trips', cleanTrip);
  // A setting put back to none (undoReplace) is null, newer than the one it took away, so that goes everywhere.
  for (const [k, ok] of Object.entries(PREFS)) {
    const p = raw.prefs?.[k], v = p && typeof p === 'object' ? (p.v === null ? null : ok(p.v)) : undefined;
    if (v !== undefined) doc.prefs[k] = { v, t: tOk(p.t) };
  }
  return doc;
}

// JSON with the keys sorted, so the same data always gives the same text. Anything JSON has no word for (a
// function) is null, so what's saved always reads back.
// Each object's text is kept while the object lives (texts). Nothing here changes a record or a map once it's made
// (every change makes new ones, and test/unit.test.mjs runs every change on a frozen doc to hold that), so saving a
// doc after a tick writes out again only the trip ticked and the maps above it, not every trip and thing.
const texts = new WeakMap();
export function canon(x) {
  if (!x || typeof x !== 'object') return JSON.stringify(x ?? null) ?? 'null';
  let s = texts.get(x);
  if (s === undefined) {
    s = Array.isArray(x) ? '[' + x.map(y => canon(y)).join(',') + ']'
      : '{' + Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(x[k])).join(',') + '}';
    texts.set(x, s);
  }
  return s;
}

// ---------- reading ----------

const NESTED = ['set', 'marks', 'extras', 'stops'];
// The last time anything about a record changed. For a trip that includes every tick and setting in it.
export function touched(x) {
  let t = x.t;
  for (const n of NESTED) for (const m of Object.values(x[n] || {})) t = Math.max(t, m.t);
  return t;
}
export const gone = x => !!x.del && x.del >= touched(x);
// How long something deleted is kept whole, to be brought back (Deleted lately in the page): 30 days.
export const RECENT = 30 * 864e5;
// A trip deleted more than RECENT ago keeps only its details (its name, place, dates and how you get there) and when it
// was deleted. Its ticks, settings, one-trip things, stops and weather go: kept whole, every deleted trip went on
// growing the list, and its Google Drive copy, by its ticks for good. It stays deleted wherever it meets a copy that
// still has it whole, as it was deleted after every change in that one, and a change made after the deletion still
// brings it back, with what that copy holds. Gives the same doc when there's nothing to drop, and dropping it twice is
// dropping it once.
export function slim(doc, now = Date.now()) {
  let trips = null;
  for (const [id, x] of Object.entries(doc.trips)) {
    if (!x.del || x.del > now - RECENT || !gone(x)) continue;
    if (!NESTED.some(n => x[n] && (n === 'stops' || Object.keys(x[n]).length)) && !x.wx) continue;
    const out = { ...x, set: {}, marks: {}, extras: {} };
    delete out.stops;
    delete out.wx;
    (trips ||= { ...doc.trips })[id] = out;
  }
  return trips ? { ...doc, trips } : doc;
}
const byOrder = (a, b) => a.order - b.order || a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
// The deleted bags still there: each holds a thing the device that deleted it never had, so that thing has somewhere
// to show. Deleting a bag deletes everything in it, so a thing in a deleted bag that isn't deleted itself was added
// to it, or changed, on another device before the deletion reached that one: before the deletion (a phone that turns
// Drive on weeks later) or after. The bag's other things stay deleted, and it goes again if that thing does. An
// untouched starter thing doesn't hold a bag: one left in a starter bag a first merge dropped stays out of sight with
// it. Read from the doc, so merging is the same whatever the order.
function held(doc) {
  const out = new Set();
  for (const x of Object.values(doc.items)) {
    const b = own(doc.bags, x.bag);
    if (b && gone(b) && !gone(x) && x.t > 0) out.add(b.id);
  }
  return out;
}
// A bag that's there: not deleted, or held.
const bagThere = (doc, b, h = held(doc)) => !!b && (!gone(b) || h.has(b.id));
export const bags = doc => { const h = held(doc); return Object.values(doc.bags).filter(b => bagThere(doc, b, h)).sort(byOrder); };
// The things in bags that are there.
export const items = (doc, bagId) => {
  const h = held(doc);
  return Object.values(doc.items).filter(x => !gone(x) && (!bagId || x.bag === bagId) && bagThere(doc, own(doc.bags, x.bag), h)).sort(byOrder);
};
export const tags = doc => Object.values(doc.tags).filter(x => !gone(x)).sort(byOrder);
export const trips = doc => Object.values(doc.trips).filter(x => !gone(x));
export const extras = trip => Object.values(trip.extras || {}).filter(x => !gone(x));
// A trip's stops after its first place, whatever their nights (rules.js legs() says which count).
export const stops = trip => Object.values(trip.stops || {}).filter(x => !gone(x));
export const hasList = doc => bags(doc).length > 0;
// What was deleted in the last RECENT (30 days), newest first, to bring back as it was (Deleted lately in the page):
// trips; bags and lists of jobs, each with the things deleted with it (in it, and deleted in the same moment or after);
// things in a bag that's there; and occasions. Not one with a namesake there again (Sunscreen added back since, in the
// same bag), nor what a first merge dropped as untouched starter things (deleted as at 1, long ago).
//   [{ kind: 'trip', 'bag', 'item' or 'tag', x: the record, at: when it was deleted, items: for a bag, its things }]
export function deletedLately(doc, now = Date.now()) {
  const recent = x => gone(x) && x.del > now - RECENT, h = held(doc), out = [];
  const liveBags = bags(doc), there = new Set(liveBags.map(b => b.id)), liveItems = items(doc), liveTags = tags(doc);
  for (const x of Object.values(doc.trips)) if (recent(x)) out.push({ kind: 'trip', x, at: x.del });
  for (const x of Object.values(doc.bags)) {
    if (!recent(x) || h.has(x.id) || liveBags.some(b => kindOf(b) === kindOf(x) && sameName(b.name, x.name))) continue;
    const its = Object.values(doc.items).filter(i => i.bag === x.id && gone(i) && i.del >= x.del - 2000).sort(byOrder);
    out.push({ kind: 'bag', x, at: x.del, items: its });
  }
  for (const x of Object.values(doc.items)) {
    if (recent(x) && there.has(x.bag) && !liveItems.some(i => i.bag === x.bag && sameName(i.name, x.name))) out.push({ kind: 'item', x, at: x.del });
  }
  for (const x of Object.values(doc.tags)) if (recent(x) && !liveTags.some(g => sameName(g.name, x.name))) out.push({ kind: 'tag', x, at: x.del });
  return out.sort((a, b) => b.at - a.at || a.kind.localeCompare(b.kind) || a.x.id.localeCompare(b.x.id));
}
export const pref = (doc, k, fallback) => doc.prefs[k]?.v ?? fallback;

// ---------- merging ----------

// Of two versions, the newer (by t, or for weather by at). On a tie, the one with more keys, all the way down, then the
// one that sorts last, so every device picks the same: a copy of Carry On from before a field existed drops it when it
// reads a record, and writing the record back unchanged mustn't take it away from every phone.
const size = x => (x && typeof x === 'object' ? Object.keys(x).reduce((n, k) => n + 1 + size(x[k]), 0) : 0);
function newer(x, y, at = 't') {
  if (x[at] !== y[at]) return x[at] > y[at];
  const more = size(x) - size(y);
  return more ? more > 0 : canon(x) > canon(y);
}
const details = x => { const o = { ...x }; delete o.del; for (const n of NESTED) delete o[n]; delete o.wx; for (const k of OWN_KEYS) delete o[k]; return o; };
// When a trip's dates last changed: dt, or with none (they changed with everything else, or a copy from before saved
// it), t.
export const datesT = x => x.dt ?? x.t;
const DATES = ['start', 'end', 'dt'];
const undated = x => { const o = details(x); for (const k of DATES) delete o[k]; return o; };

function mergeMap(a = {}, b = {}) {
  const out = {};
  for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
    const x = own(a, k), y = own(b, k);
    out[k] = !x ? y : !y ? x : x.del || y.del || x.name !== undefined || x.wx || y.wx ? mergeRec(x, y) : newer(x, y) ? x : y;
  }
  return out;
}

function mergeRec(x, y) {
  // A trip's dates go by their own change time, and its other details by its own.
  const dated = x.start !== undefined && y.start !== undefined;
  const base = dated ? (newer(undated(x), undated(y)) ? x : y) : newer(details(x), details(y)) ? x : y;
  const out = { ...details(base) };
  if (dated) {
    const when = z => ({ t: datesT(z), start: z.start, end: z.end }), d = newer(when(x), when(y)) ? x : y;
    out.start = d.start;
    out.end = d.end;
    if (datesT(d) < out.t) out.dt = datesT(d); else delete out.dt;
  }
  for (const n of NESTED) if (x[n] || y[n]) out[n] = mergeMap(x[n], y[n]);
  if (x.wx || y.wx) out.wx = !x.wx ? y.wx : !y.wx ? x.wx : newer(x.wx, y.wx, 'at') ? x.wx : y.wx;
  // A thing's packed last (and each field with a time of its own) goes by its own time: a side without it (a copy from
  // before it) doesn't take it away.
  for (const k of OWN_KEYS) if (x[k] || y[k]) out[k] = !x[k] ? y[k] : !y[k] ? x[k] : newer(x[k], y[k]) ? x[k] : y[k];
  const del = Math.max(x.del || 0, y.del || 0);
  if (del) out.del = del;
  return out;
}

// A trip on the side whose bags, things and occasions took the other side's ids in a first merge: its ticks, skips
// and moves, the bags of its one-trip things, and the occasions picked for it go to the new ids. Where two land on
// one key, the newer stays.
function followRenames(trip, bagMap, itemMap, tagMap) {
  const out = { ...trip };
  if (trip.set) {
    out.set = {};
    for (const [k, m] of Object.entries(trip.set)) {
      const key = tagMap[k] || k;
      if (!out.set[key] || newer(m, out.set[key])) out.set[key] = m;
    }
  }
  if (trip.marks) {
    out.marks = {};
    for (const [k, m] of Object.entries(trip.marks)) {
      const id = k.slice(2), key = k[0] + ':' + (itemMap[id] || bagMap[id] || id);
      const x = k[0] === 'b' && bagMap[m.v] ? { ...m, v: bagMap[m.v] } : m;
      if (!out.marks[key] || newer(x, out.marks[key])) out.marks[key] = x;
    }
  }
  if (trip.extras) out.extras = Object.fromEntries(Object.entries(trip.extras).map(([id, x]) => [id, bagMap[x.bag] ? { ...x, bag: bagMap[x.bag] } : x]));
  return out;
}

// For telling whether two names are the same: case, spaces and punctuation don't count ("Kona’s bed" is "Kona's
// bed", and "Phone charger." is "Phone charger").
export const norm = s => String(s || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}\p{So}]+/gu, ' ').trim();
export const sameName = (a, b) => norm(a) === norm(b);
const untouched = x => x.t === 0;

// Merges two copies. Order doesn't matter and merging again changes nothing, so every device that syncs
// ends up with the same list and trips.
// first: this device's first merge with that copy (turning Drive on, folding two Drive files into one, restoring a
// backup).
//   - A deletion stands, as at every sync: deleted on one device means deleted on all. Something one side deleted
//     stays deleted even where the other side had changed it earlier; only a change made after the deletion brings
//     it back, as always.
//   - keepAll, for restoring a backup: nothing counts as removed. Something one side deleted but the other still
//     has stays, unless that's an untouched starter one (below).
//   - A bag, thing or occasion made separately on both sides (same name, for a bag the same kind, and for a thing
//     the same bag) becomes one, with the remote side's id; this side's trips follow, so their ticks and occasions
//     stay, and so do its bags and things that come only for an occasion (or not for it).
//   - Untouched starter records (t = 0) are the exception. A second phone that started from the starter list
//     and then joins Drive shouldn't bring back starter things deleted elsewhere, or add them to a list that
//     never had them: when the other side has a list of its own (a bag or a thing that isn't untouched),
//     starter bags and their things are dropped together (kept as deletions, so the phone's next sync drops them
//     there too). A starter bag holding a thing of the person's own stays, though, so that thing still shows.
export function mergeDocs(local, remote, { first = false, keepAll = false } = {}) {
  const out = { app: APP, v: 1 };
  const bagMap = Object.create(null), itemMap = Object.create(null), tagMap = Object.create(null);
  const tagKeys = ks => [...new Set(ks.map(k => tagMap[k] || k))].sort();
  // Whether a side has a list of its own, from its bags and things together, so starter bags and their things go
  // or stay together.
  const ownList = doc => ['bags', 'items'].some(n => Object.values(doc[n] || {}).some(x => !gone(x) && !untouched(x)));
  const aHas = ownList(local), bHas = ownList(remote);
  // Occasions first, so the bags and things that come for them can follow.
  for (const name of ['tags', 'bags', 'items', 'trips']) {
    let a = { ...local[name] };
    const b = remote[name];
    if (first && name !== 'trips') {
      if (name === 'items') for (const [id, x] of Object.entries(a)) if (bagMap[x.bag]) a[id] = { ...x, bag: bagMap[x.bag] };
      if (name !== 'tags') for (const [id, x] of Object.entries(a)) if ([...x.when, ...x.unless, ...buyKeys(x)].some(k => tagMap[k])) a[id] = { ...x, when: tagKeys(x.when), unless: tagKeys(x.unless), ...(x.buy ? { buy: { ...x.buy, v: tagKeys(x.buy.v) } } : {}) };
      const same = name === 'tags' ? (x, y) => norm(x.name) === norm(y.name)
        : name === 'bags' ? (x, y) => norm(x.name) === norm(y.name) && kindOf(x) === kindOf(y) : (x, y) => norm(x.name) === norm(y.name) && x.bag === y.bag;
      const taken = new Set();
      for (const [id, x] of Object.entries(a)) {
        if (gone(x) || own(b, id)) continue;
        const match = Object.values(b).find(y => !gone(y) && !own(a, y.id) && !taken.has(y.id) && same(x, y));
        if (!match) continue;
        taken.add(match.id);
        delete a[id];
        a[match.id] = { ...x, id: match.id };
        const map = name === 'tags' ? tagMap : name === 'bags' ? bagMap : itemMap;
        map[id] = match.id;
      }
    }
    if (first && name === 'trips') for (const [id, t] of Object.entries(a)) a[id] = followRenames(t, bagMap, itemMap, tagMap);
    // A starter bag that someone put a thing of their own in is in use: it stays, with that thing.
    const inUse = new Set();
    if (first && name === 'bags') {
      for (const x of Object.values(local.items)) if (!gone(x) && !untouched(x)) inUse.add(bagMap[x.bag] || x.bag);
      for (const x of Object.values(remote.items)) if (!gone(x) && !untouched(x)) inUse.add(x.bag);
    }
    const merged = {};
    for (const id of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
      const x = own(a, id), y = own(b, id);
      let m = !x ? y : !y ? x : mergeRec(x, y);
      if (first && name !== 'tags') {
        const keep = [x, y].find(z => z && !gone(z));
        if (keepAll && x && y && gone(m) && keep && !untouched(keep)) { m = { ...m }; delete m.del; }
        else if (!gone(m) && untouched(m) && (x ? !y && bHas : aHas) && !inUse.has(id)) m = { ...m, del: 1 };
      }
      merged[id] = m;
    }
    out[name] = merged;
  }
  const prefs = {};
  for (const k of new Set([...Object.keys(local.prefs || {}), ...Object.keys(remote.prefs || {})])) {
    const x = own(local.prefs, k), y = own(remote.prefs, k);
    prefs[k] = !x ? y : !y ? x : newer(x, y) ? x : y;
  }
  out.prefs = prefs;
  return out;
}

// ---------- changing things (each returns the new doc; the old one is left alone) ----------

const nextOrder = (list) => (list.length ? Math.max(...list.map(x => x.order)) + 1 : 0);

// Whether a record is there to change: for a bag, also one held (see bags()).
const there = (doc, coll, x) => (coll === 'bags' ? bagThere(doc, x) : !!x && !gone(x));
function put(doc, coll, clean, fields) {
  const old = doc[coll][fields.id];
  const base = there(doc, coll, old) ? old : {};
  const x = clean({ ...base, ...fields, t: stamp(old) }, fields.id);
  if (!x) throw new Error('That needs a name.');
  delete x.del;
  return { ...doc, [coll]: { ...doc[coll], [x.id]: x } };
}
function remove(doc, coll, id) {
  const old = doc[coll][id];
  if (!there(doc, coll, old)) return doc;
  return { ...doc, [coll]: { ...doc[coll], [id]: { ...old, del: Math.max(Date.now(), touched(old) + 1) } } };
}
// Brings back something deleted, as it was (for Undo).
function restore(doc, coll, id) {
  const cur = doc[coll][id];
  if (!cur || !gone(cur)) return doc;
  const x = { ...cur, t: Math.max(Date.now(), cur.del + 1) };
  delete x.del;
  return { ...doc, [coll]: { ...doc[coll], [id]: x } };
}

export function putBag(doc, fields) {
  const id = fields.id || newId('b');
  const order = there(doc, 'bags', doc.bags[id]) ? doc.bags[id].order : nextOrder(bags(doc));
  return put(doc, 'bags', cleanBag, { ...fields, order: fields.order ?? order, id });
}
// A bag goes with everything in it. An untouched starter bag counts as touched once it's deleted (t 1, older than
// any real change), as it went on purpose: a list of jobs deleted from My list is told from an untouched starter one
// a list of the person's own took the place of (jobsTakenOff). Its details keep their time otherwise, so a rename
// made on another phone before the deletion still wins where restoring a backup keeps the bag (mergeDocs).
export function removeBag(doc, id) {
  const old = doc.bags[id];
  if (!bagThere(doc, old)) return doc;
  let next = remove(doc, 'bags', id);
  if (!old.t) next = { ...next, bags: { ...next.bags, [id]: { ...next.bags[id], t: 1 } } };
  for (const x of items(doc, id)) next = remove(next, 'items', x.id);
  return next;
}
// Whether a list of jobs of this kind ('leave' or 'back') was taken off on purpose: deleted from My list, or left out
// of a list used instead after it was made or changed here. A starter list nobody touched, which a pasted list or one
// from another phone took the place of, doesn't count, so My list can offer the starter's checklist instead.
export const jobsTakenOff = (doc, kind) => Object.values(doc.bags).some(b => kindOf(b) === kind && gone(b) && b.t > 0);
export function restoreBag(doc, id, itemIds = []) {
  let next = restore(doc, 'bags', id);
  for (const i of itemIds) next = restore(next, 'items', i);
  return next;
}
export function putItem(doc, fields) {
  const id = fields.id || newId('i');
  const old = doc.items[id] && !gone(doc.items[id]) ? doc.items[id] : null;
  const bag = fields.bag || old?.bag;
  const order = old && old.bag === bag && fields.order === undefined ? old.order : fields.order ?? nextOrder(items(doc, bag));
  return put(doc, 'items', cleanItem, { ...fields, id, order });
}
export const removeItem = (doc, id) => remove(doc, 'items', id);
export const restoreItem = (doc, id) => restore(doc, 'items', id);

// Moves a bag or a thing one place up or down among its neighbours: a bag among the bags of its kind, as My list
// shows them under their headings, a thing among the things in its bag. Only the one that moves changes, taking
// an order between its new neighbours, because a change brings a record back from a deletion on another device:
// renumbering the neighbours too would bring back one deleted there meanwhile. Orders that tie can need the two
// to swap orders instead, and in a run of three or more ties, renumbering.
export function nudge(doc, coll, id, dir) {
  const x = doc[coll][id];
  if (!there(doc, coll, x)) return doc;
  const list = coll === 'bags' ? bags(doc).filter(b => kindOf(b) === kindOf(x)) : items(doc, x.bag);
  const i = list.findIndex(y => y.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return doc;
  const want = list.map(y => y.id);
  [want[i], want[j]] = [want[j], want[i]];
  const prev = doc[coll][want[j - 1]], next = doc[coll][want[j + 1]];
  const between = prev && next ? (prev.order + next.order) / 2 : prev ? prev.order + 1 : next.order - 1;
  const fits = orders => list.map(y => (y.id in orders ? { ...y, order: orders[y.id] } : y)).sort(byOrder).every((y, k) => y.id === want[k]);
  const orders = [{ [id]: between }, { [id]: list[j].order, [list[j].id]: x.order }, Object.fromEntries(want.map((yid, k) => [yid, k]))].find(fits);
  let out = doc;
  for (const [yid, order] of Object.entries(orders)) if (out[coll][yid].order !== order) out = put(out, coll, coll === 'bags' ? cleanBag : cleanItem, { id: yid, order });
  return out;
}

export function putTag(doc, fields) {
  const id = fields.id || newId('o');
  const order = doc.tags[id] && !gone(doc.tags[id]) ? doc.tags[id].order : nextOrder(tags(doc));
  return put(doc, 'tags', cleanTag, { ...fields, order: fields.order ?? order, id });
}
export const removeTag = (doc, id) => remove(doc, 'tags', id);
export const restoreTag = (doc, id) => restore(doc, 'tags', id);

// The dates keep their own change time when they stay as they were (a new name, another way of getting there), so a
// change to them on another phone meanwhile still counts.
export function putTrip(doc, fields) {
  const id = fields.id || newId('t');
  const old = doc.trips[id], was = old && !gone(old) ? old : null;
  const x = cleanTrip({ ...(was || { set: {}, marks: {}, extras: {} }), ...fields, id, t: stamp(old) }, id);
  if (!x) throw new Error('A trip needs the days you leave and come back.');
  delete x.del;
  delete x.dt;
  if (was && x.start === was.start && x.end === was.end && datesT(was) < x.t) x.dt = datesT(was);
  return { ...doc, trips: { ...doc.trips, [id]: x } };
}
export const removeTrip = (doc, id) => remove(doc, 'trips', id);
// Brought back, its dates as old as they were.
export function restoreTrip(doc, id) {
  const cur = doc.trips[id], next = restore(doc, 'trips', id);
  if (next === doc) return doc;
  const x = { ...next.trips[id] };
  if (datesT(cur) < x.t) x.dt = datesT(cur);
  return { ...next, trips: { ...next.trips, [id]: x } };
}

// after: a time the change must be newer than, as well as the record's last one (another trip's tick it outweighs).
function tripPart(doc, id, part, k, value, after = 0) {
  const trip = doc.trips[id];
  if (!trip || gone(trip)) return doc;
  const old = trip[part]?.[k];
  return { ...doc, trips: { ...doc.trips, [id]: { ...trip, [part]: { ...trip[part], [k]: { ...value, t: Math.max(stamp(old), after + 1) } } } } };
}
// A tick, a skip or a move on one trip: 'p:ID', 'r:ID', 'x:ID', 'b:ID'. after: as tripPart's (a got it that has to
// outweigh a packing tick on a later trip from a phone whose clock runs ahead, rules.js usedGot).
export const mark = (doc, id, k, v, after = 0) => tripPart(doc, id, 'marks', k, { v }, after);
// Several ticks at once (a whole bag).
export function markAll(doc, id, list, v) {
  let next = doc;
  for (const k of list) next = mark(next, id, k, v);
  return next;
}
// A thing ticked going, with how many it's ticked for ('q:ID'), both at one time. Then a tick for fewer than the list
// asks for now, from another phone that ticked before this one made the trip longer (or the laundry limit, or How
// many, went up), can be told from one for as many (rules.js plan). The count goes with the tick it's for: a tick made
// later without one (by a copy of Carry On from before counts) stands for as many as the list asks for.
export function pack(doc, id, itemId, qty) {
  const trip = doc.trips[id];
  if (!trip || gone(trip)) return doc;
  const p = 'p:' + itemId, q = 'q:' + itemId, t = Math.max(stamp(trip.marks?.[p]), stamp(trip.marks?.[q]));
  return { ...doc, trips: { ...doc.trips, [id]: { ...trip, marks: { ...trip.marks, [p]: { v: 1, t }, [q]: { v: qty, t } } } } };
}
// Undo for some of a trip's marks: each as it was ('was', by key, undefined for none), all at one time newer than
// now, so a tick that stood for fewer than the list asks for (pack) still does, and one that didn't still doesn't.
export function marksBack(doc, id, was) {
  const trip = doc.trips[id];
  if (!trip || gone(trip)) return doc;
  const t = Math.max(...Object.keys(was).map(k => stamp(trip.marks?.[k])));
  const marks = { ...trip.marks };
  for (const [k, m] of Object.entries(was)) {
    if (!m && !trip.marks?.[k]) continue; // none then, none now
    const p = was['p:' + k.slice(2)], counted = k[0] === 'q' && m && p && m.t >= p.t;
    marks[k] = { v: k[0] === 'q' ? (counted ? m.v : 0) : m ? m.v : k[0] === 'l' ? null : 0, t };
  }
  return { ...doc, trips: { ...doc.trips, [id]: { ...trip, marks } } };
}
// An occasion picked, or a condition turned on or off by hand (null: back to what the trip says).
export const setCond = (doc, id, k, v) => tripPart(doc, id, 'set', k, { v });
export function putExtra(doc, id, fields) {
  const trip = doc.trips[id];
  if (!trip) return doc;
  const eid = fields.id || newId('e');
  const x = cleanExtra({ ...fields, t: 0 }, eid);
  if (!x) throw new Error('That needs a name.');
  return tripPart(doc, id, 'extras', eid, { id: eid, name: x.name, bag: x.bag });
}
export function removeExtra(doc, id, eid) {
  const trip = doc.trips[id], old = trip?.extras?.[eid];
  if (!old || gone(old)) return doc;
  return { ...doc, trips: { ...doc.trips, [id]: { ...trip, extras: { ...trip.extras, [eid]: { ...old, del: stamp(old) } } } } };
}
export function setWx(doc, id, wx) {
  const trip = doc.trips[id];
  const w = cleanWx(wx);
  if (!trip || !w) return doc;
  return { ...doc, trips: { ...doc.trips, [id]: { ...trip, wx: w } } };
}
// When a trip's place or dates change, its weather goes: as a lookup with no days, newer than the one before, so
// a merge with a copy that still has the old place's weather keeps it gone on every device. With sid, a stop's.
const cleared = wx => ({ at: Math.max(Date.now(), (wx?.at || 0) + 1), days: [] });
export function clearWx(doc, id, sid) {
  const trip = doc.trips[id];
  if (!trip) return doc;
  if (!sid) return { ...doc, trips: { ...doc.trips, [id]: { ...trip, wx: cleared(trip.wx) } } };
  const s = own(trip.stops, sid);
  return s ? withStop(doc, id, { ...s, wx: cleared(s.wx) }) : doc;
}

// ---------- a trip's stops ----------

const withStop = (doc, id, x) => ({ ...doc, trips: { ...doc.trips, [id]: { ...doc.trips[id], stops: { ...doc.trips[id].stops, [x.id]: x } } } });
const samePlace = (a, b) => a.name === b.name && a.lat === b.lat && a.lon === b.lon;
// A stop added, or its place or night changed: { id?, place, from }. Somewhere else now, the weather looked up for
// the old place goes, as a trip's does.
export function putStop(doc, id, fields) {
  const trip = doc.trips[id];
  if (!trip || gone(trip)) return doc;
  const sid = fields.id || newId('s');
  const old = own(trip.stops, sid), base = old && !gone(old) ? old : {};
  const x = cleanStop({ ...base, ...fields, t: stamp(old) }, sid);
  if (!x) throw new Error('A stop needs a place and the night you get there.');
  delete x.del;
  if (old && !samePlace(old.place, x.place)) x.wx = cleared(old.wx);
  return withStop(doc, id, x);
}
export function removeStop(doc, id, sid) {
  const trip = doc.trips[id], old = own(trip?.stops, sid);
  if (!old || gone(old) || gone(trip)) return doc;
  return withStop(doc, id, { ...old, del: stamp(old) });
}
export function setStopWx(doc, id, sid, wx) {
  const s = own(doc.trips[id]?.stops, sid), w = cleanWx(wx);
  return s && !gone(s) && w ? withStop(doc, id, { ...s, wx: w }) : doc;
}

export function setPref(doc, k, v) {
  return { ...doc, prefs: { ...doc.prefs, [k]: { v, t: stamp(doc.prefs[k]) } } };
}

// ---------- a whole list at once (the starter list, a shared link, a pasted list) ----------
// list: { bags: [...], items: [...], tags: [...] } in order, as share.js makes them.

function listDoc(list, t) {
  const doc = { ...blankDoc(), bags: {}, items: {}, tags: {} };
  (list.bags || []).forEach((b, i) => { const x = cleanBag({ ...b, ...plainOwn(b), order: i, t }, b.id); if (x) doc.bags[x.id] = x; });
  const counts = {};
  (list.items || []).forEach(it => {
    if (!doc.bags[it.bag]) return;
    counts[it.bag] = (counts[it.bag] || 0) + 1;
    const x = cleanItem({ ...it, ...plainOwn(it), order: counts[it.bag], t }, it.id);
    if (x) doc.items[x.id] = x;
  });
  (list.tags || []).forEach((g, i) => { const x = cleanTag({ ...g, order: DEFAULT_TAGS.length + i, t }, g.id); if (x) doc.tags[x.id] = x; });
  return doc;
}

// The starter list goes in untouched (t = 0), except over something deleted here before (starting again after
// deleting every bag): that goes in newer than its deletion, which would otherwise win again at the next sync.
export function startWith(doc, list) {
  const fresh = listDoc(list, 0);
  const over = coll => Object.fromEntries(Object.entries(fresh[coll]).map(([id, x]) => [id, doc[coll][id] ? { ...x, t: stamp(doc[coll][id]) } : x]));
  return { ...doc, bags: { ...doc.bags, ...over('bags') }, items: { ...doc.items, ...over('items') }, tags: { ...fresh.tags, ...doc.tags } };
}

// What's on both lists keeps this one's ids: a bag coming in takes the id of a bag here with the same name and
// kind, a thing the id of one with the same name in that bag, and an occasion the id of one with the same name, so
// what comes for its Wedding comes for yours. A pasted list, or someone else's, has ids of its own, and a trip's
// ticks, skips, moves and occasions are kept by id. An id already here counts first.
function sameIds(doc, list) {
  const live = (coll, id) => there(doc, coll, doc[coll][id]);
  const bagMap = {}, itemMap = {}, tagMap = {};
  const bagsIn = list.bags || [], itemsIn = list.items || [], tagsIn = list.tags || [];
  const takenT = new Set(tagsIn.filter(g => live('tags', g.id)).map(g => g.id));
  for (const g of tagsIn) {
    if (live('tags', g.id)) continue;
    const hit = tags(doc).find(x => !takenT.has(x.id) && norm(x.name) === norm(g.name));
    if (hit) { takenT.add(hit.id); tagMap[g.id] = hit.id; }
  }
  const tie = x => ({ ...x, when: (x.when || []).map(k => tagMap[k] || k), unless: (x.unless || []).map(k => tagMap[k] || k), ...(x.buy ? { buy: mapBuy(x.buy, k => tagMap[k] || k) } : {}) });
  const takenB = new Set(bagsIn.filter(b => live('bags', b.id)).map(b => b.id));
  for (const b of bagsIn) {
    if (live('bags', b.id)) continue;
    const kind = KINDS.includes(b.kind) ? kindOf(b) : 'bag';
    const hit = bags(doc).find(x => !takenB.has(x.id) && kindOf(x) === kind && norm(x.name) === norm(b.name));
    if (hit) { takenB.add(hit.id); bagMap[b.id] = hit.id; }
  }
  const takenI = new Set(itemsIn.filter(x => live('items', x.id)).map(x => x.id));
  for (const it of itemsIn) {
    if (live('items', it.id)) continue;
    const hit = items(doc, bagMap[it.bag] || it.bag).find(x => !takenI.has(x.id) && norm(x.name) === norm(it.name));
    if (hit) { takenI.add(hit.id); itemMap[it.id] = hit.id; }
  }
  return {
    ...list,
    bags: bagsIn.map(b => tie(bagMap[b.id] ? { ...b, id: bagMap[b.id] } : b)),
    items: itemsIn.map(x => tie({ ...x, id: itemMap[x.id] || x.id, bag: bagMap[x.bag] || x.bag })),
    tags: tagsIn.map(g => (tagMap[g.id] ? { ...g, id: tagMap[g.id] } : g)),
  };
}

// Swaps the list for another one. Trips keep their ticks: the ones for things on both lists still count.
// Bags and things not in the new list are deleted (and so leave other devices' lists too). Something already
// here just as it comes in is left as it is, so using the same list twice changes nothing. An occasion here with the
// same name and icon is left as it is too, wherever it is among yours, starter ones untouched: a list carries the
// occasions its things name. One deleted here (a starter one, or one with an id from here: your own list, sent back)
// comes back only for a bag or thing that names it and doesn't here, so your own list doesn't undo a deletion.
export function replaceList(doc, list) {
  const now = Date.now(), mapped = sameIds(doc, list);
  const names = (x, k) => (x.when || []).includes(k) || (x.unless || []).includes(k) || buyKeys(x).includes(k);
  const needed = k => [['bags', mapped.bags], ['items', mapped.items]].some(([coll, xs]) => xs.some(x => names(x, k) && !(there(doc, coll, doc[coll][x.id]) && names(doc[coll][x.id], k))));
  const waits = g => !there(doc, 'tags', doc.tags[g.id]) && (!!doc.tags[g.id] || DEFAULT_TAGS.some(d => d.id === g.id));
  const fresh = listDoc({ ...mapped, tags: mapped.tags.filter(g => !waits(g) || needed(g.id)) }, now);
  let next = doc;
  for (const b of bags(doc)) if (!fresh.bags[b.id]) next = remove(next, 'bags', b.id);
  for (const x of items(doc)) if (!fresh.items[x.id]) next = remove(next, 'items', x.id);
  // A thing packed last here (or once) that the list coming in doesn't say so for is packed with the rest now, on
  // every device: without a time of its own, another device's would stay. So with each field with a time of its own.
  for (const coll of ['bags', 'items']) {
    for (const [id, x] of Object.entries(fresh[coll])) {
      const off = OWN_KEYS.filter(k => !x[k] && own(doc[coll], id)?.[k]);
      if (off.length) fresh[coll][id] = { ...x, ...Object.fromEntries(off.map(k => [k, { v: OWN[k][1], t: now }])) };
    }
  }
  const flat = x => canon({ ...x, t: 0, ...Object.fromEntries(OWN_KEYS.map(k => [k, canon(plain(x[k]) ?? OWN[k][1])])) });
  const same = (old, x) => old && !gone(old) && old.t > 0 && flat(old) === flat(x);
  const sameTag = (old, x) => old && !gone(old) && old.name === x.name && old.icon === x.icon;
  // An occasion's Pick it by itself, which a list doesn't carry, stays as it was here.
  const take = (coll, from, alike = same) => {
    const out = { ...next[coll] };
    for (const [id, x] of Object.entries(from)) if (!alike(out[id], x)) out[id] = { ...x, ...(coll === 'tags' && out[id]?.nights ? { nights: out[id].nights } : {}), t: Math.max(stamp(out[id]), now) };
    return out;
  };
  return { ...next, bags: take('bags', fresh.bags), items: take('items', fresh.items), tags: take('tags', fresh.tags, sameTag) };
}

// Undoes replaceList, or restoring a backup (store.restoreBackup): before and after are the doc either side of it.
// Every bag, thing and occasion it changed goes back to how it was, newer than the replace so the undo reaches other
// devices too: what it deleted or overwrote comes back, what it added is deleted, and what was deleted before stays
// deleted. So does an untouched starter thing that was out of sight in a deleted bag: brought back as a change, it
// would bring the bag back. A backup can bring trips and settings too: a trip it brought, or brought back, is deleted
// again, and one it changed has its details, ticks, occasions, one-trip things and stops put back as they were, each
// newer than the restore (a tick it added unticked, a one-trip thing or stop it added taken off); a setting goes back
// to what it was. A trip deleted since stays deleted.
export function undoReplace(doc, before, after) {
  const out = { ...doc };
  const shown = (coll, x) => there(before, coll, x) && (coll !== 'items' || bagThere(before, own(before.bags, x.bag)));
  for (const coll of ['bags', 'items', 'tags']) {
    out[coll] = { ...doc[coll] };
    for (const id of new Set([...Object.keys(before[coll]), ...Object.keys(after[coll])])) {
      const was = before[coll][id], cur = doc[coll][id];
      if (canon(was) === canon(after[coll][id]) || !cur) continue;
      const t = stamp(cur);
      if (shown(coll, was)) {
        out[coll][id] = { ...was, t };
        delete out[coll][id].del;
        // Packed last (and each field with a time of its own) as it was, newer than what the replace said.
        for (const k of OWN_KEYS) if (was[k] || cur[k]) out[coll][id][k] = { v: was[k] ? was[k].v : OWN[k][1], t };
      } else out[coll][id] = { ...(was || cur), del: t };
    }
  }
  out.trips = { ...doc.trips };
  for (const id of new Set([...Object.keys(before.trips), ...Object.keys(after.trips)])) {
    const was = own(before.trips, id), now = own(after.trips, id), cur = own(doc.trips, id);
    if (canon(was) === canon(now) || !cur || gone(cur)) continue;
    if (!was || gone(was)) { out.trips[id] = { ...cur, del: Math.max(stamp(cur), touched(cur) + 1) }; continue; }
    let x = cur;
    if (canon(details(was)) !== canon(details(now))) {
      x = { ...x, ...details(was), t: stamp(cur) };
      delete x.dt;
      if (was.start === cur.start && was.end === cur.end && datesT(cur) < x.t) x.dt = datesT(cur);
    }
    for (const n of NESTED) {
      for (const k of Object.keys(now?.[n] || {})) {
        const a = own(was[n], k), b = now[n][k];
        if (canon(a) === canon(b)) continue;
        const c = own(x[n], k) || b, t = stamp(c), rec = n === 'extras' || n === 'stops';
        let back;
        if (a && rec) { back = { ...a, t }; if (gone(a)) back.del = t; else delete back.del; }
        else if (a) back = { ...a, t };
        else back = rec ? { ...c, del: Math.max(t, c.t) } : { v: n === 'set' || k[0] === 'l' ? null : 0, t };
        x = { ...x, [n]: { ...x[n], [k]: back } };
      }
    }
    out.trips[id] = x;
  }
  out.prefs = { ...doc.prefs };
  for (const k of new Set([...Object.keys(before.prefs || {}), ...Object.keys(after.prefs || {})])) {
    const was = own(before.prefs, k);
    if (canon(was) === canon(own(after.prefs, k))) continue;
    out.prefs[k] = { v: was ? was.v : null, t: stamp(own(doc.prefs, k)) };
  }
  return out;
}

// A thing's rules, as Use their rules (adding a list, below) takes them from a thing coming in onto the one here with
// its name: when it comes along (Bring it, Leave it home when…, Buy it there when…), how many, and its note. Not its
// name, its bag or its place, nor Pack it last or Do it ahead, which are how you pack rather than what. The keys as
// tag() has them; a key that isn't the same as any here never matches.
const RULES = ['qty', 'per', 'note'];
const ruleText = (x, tag = k => k) => canon({ ...Object.fromEntries(RULES.map(k => [k, x[k]])), when: x.when.map(tag).sort(), unless: x.unless.map(tag).sort(), buy: buyKeys(x).map(tag).sort(), every: !!plain(x.every) });

// Adds another list to this one. A bag with the same name as one already here is that bag ("Toiletries" is the
// Toiletries bag); a thing already on the list stays as it is and where it is, in whichever bag (a job, in a list
// of jobs of the same kind), unless rules is on (Use their rules for the things you both have): then its rules
// (ruleText) become theirs, as a change made here, each field with a time of its own only where it changes, so one on
// another device meanwhile still counts; an occasion they name comes in as for a thing that's new. Everything else
// comes in after what's here. A new bag comes only with something new
// in it, so adding the same list twice changes nothing. An occasion with the same name as one here is that one (its
// Wedding is your Wedding), so what comes for it, or stays home for it, does for yours. An occasion deleted here (a
// starter one, or one with an id from here: your own list, sent back) comes in only with a bag or thing that comes in
// for it (or not for it), so things you have already don't bring back the Work you deleted; then as a new one, with an
// id of its own.
// The things coming in go into a map of their own and join the list at the end, with what's on the list by name and
// each bag's next place kept as they come, so a list of thousands comes in at once rather than taking a while for each
// thing (it was a page frozen for 39 seconds at 4,750).
const bagKey = name => norm(name).replace(/ (bag|kit|pouch|case)$/, '');
export function addList(doc, list, { rules = false } = {}) {
  const fresh = listDoc(list, 0);
  let next = doc;
  const added = {}, ruled = {}, mine = new Map(), took = new Set();
  // The things here before anything comes in, by kind and name, for their rules.
  if (rules) for (const x of items(doc)) { const k = kindOf(doc.bags[x.bag]) + ' ' + norm(x.name); mine.set(k, [...(mine.get(k) || []), x]); }
  const free = (coll, id, prefix) => (next[coll][id] || (coll === 'items' && added[id]) ? newId(prefix) : id);
  const have = new Set(items(next).map(x => kindOf(next.bags[x.bag]) + ' ' + norm(x.name)));
  const onList = (it, kind) => have.has(kind + ' ' + norm(it.name));
  const orders = new Map(), orderIn = bag => { const n = orders.has(bag) ? orders.get(bag) : nextOrder(items(next, bag)); orders.set(bag, n + 1); return n; };
  const tagMap = {}, waiting = new Map();
  const bring = g => { tagMap[g.id] = free('tags', g.id, 'o'); next = putTag(next, { ...g, id: tagMap[g.id], order: undefined }); };
  for (const g of Object.values(fresh.tags).sort(byOrder)) {
    const here = tags(next).find(x => x.id === g.id) || tags(next).find(x => norm(x.name) === norm(g.name));
    if (here) tagMap[g.id] = here.id;
    else if (DEFAULT_TAGS.some(d => d.id === g.id) || next.tags[g.id]) waiting.set(g.id, g);
    else bring(g);
  }
  const tie = x => {
    for (const k of [...x.when, ...x.unless, ...buyKeys(x)]) if (waiting.has(k)) { bring(waiting.get(k)); waiting.delete(k); }
    return { ...x, when: x.when.map(k => tagMap[k] || k), unless: x.unless.map(k => tagMap[k] || k), ...(x.buy ? { buy: mapBuy(x.buy, k => tagMap[k] || k) } : {}) };
  };
  for (const b of Object.values(fresh.bags).sort(byOrder)) {
    let bag = bags(next).find(x => bagKey(x.name) === bagKey(b.name) && kindOf(x) === kindOf(b))?.id;
    const its = Object.values(fresh.items).filter(x => x.bag === b.id).sort(byOrder);
    // tie() first: it can bring an occasion in, which changes next.
    const make = () => { const x = tie(b); bag = free('bags', b.id, 'b'); next = putBag(next, { ...x, ...plainOwn(b), id: bag, order: undefined }); };
    for (const it of its) {
      if (onList(it, kindOf(b))) {
        // Their rules, from the first of theirs with the name, onto each here with it whose rules aren't theirs already.
        const k = kindOf(b) + ' ' + norm(it.name);
        if (!mine.has(k) || took.has(k)) continue;
        took.add(k);
        const theirs = ruleText(it, k => tagMap[k] || (waiting.has(k) ? '\0' + k : k));
        for (const x of mine.get(k).filter(x => ruleText(x) !== theirs)) {
          const y = tie(it), fields = { when: y.when, unless: y.unless, qty: y.qty, per: y.per, note: y.note };
          if (!!plain(y.every) !== !!plain(x.every)) fields.every = !!plain(y.every);
          if ([...buyKeys(y)].sort().join() !== [...buyKeys(x)].sort().join()) fields.buy = buyKeys(y);
          const z = cleanItem({ ...x, ...fields, t: stamp(x) }, x.id);
          delete z.del;
          ruled[x.id] = z;
        }
        continue;
      }
      if (!bag) make();
      const x = tie(it), id = free('items', it.id, 'i');
      const y = cleanItem({ ...x, id, bag, order: orderIn(bag), ...plainOwn(it), t: stamp(next.items[id]) }, id);
      if (!y) throw new Error('That needs a name.');
      added[id] = y;
      have.add(kindOf(b) + ' ' + norm(it.name));
    }
    if (!its.length && !bag) make();
  }
  return Object.keys(added).length || Object.keys(ruled).length ? { ...next, items: { ...next.items, ...added, ...ruled } } : next;
}

// The things and jobs in My list's order: the bags, then the lists of jobs before leaving home, before leaving the
// hotel and for when you're home, each in its order.
export const listItems = doc => ['bag', 'leave', 'back', 'home'].flatMap(k => bags(doc).filter(b => kindOf(b) === k)).flatMap(b => items(doc, b.id));
// The things here that adding the list with Use their rules would change (addList, rules), in My list's order.
export function ruledBy(doc, list) {
  const after = addList(doc, list, { rules: true });
  return listItems(doc).filter(x => after.items[x.id] !== x);
}

// What addList leaves as it is because the list has it already: the things (and jobs) coming in with the name of one
// here, a job among jobs of the same kind, in the order they come. [the incoming thing]
export function alreadyOn(doc, list) {
  const fresh = listDoc(list, 0);
  const here = new Set(items(doc).map(x => kindOf(doc.bags[x.bag]) + ' ' + norm(x.name)));
  return Object.values(fresh.bags).sort(byOrder).flatMap(b => Object.values(fresh.items).filter(x => x.bag === b.id && here.has(kindOf(b) + ' ' + norm(x.name))).sort(byOrder));
}

// What a shared link or a backup of the list holds: the bags, things and occasions, in order. The occasions are the
// person's own (and starter ones they changed), and every occasion a bag or thing in it names, starter ones and ones
// deleted since too, so the thing can come for it on the phone it goes to.
export function listOf(doc) {
  const bs = bags(doc), ids = new Set(bs.map(b => b.id));
  const pick = (x, f) => Object.fromEntries(f.map(k => [k, x[k]]).filter(([, v]) => v !== '' && !(Array.isArray(v) && !v.length) && !(v === 1 && f.includes('qty'))));
  const its = bs.flatMap(b => items(doc, b.id)).filter(x => ids.has(x.bag));
  const named = new Set([...bs, ...its].flatMap(x => [...x.when, ...x.unless, ...buyKeys(x)]));
  const own = g => !gone(g) && (!DEFAULT_TAGS.some(d => d.id === g.id) || g.t > 0);
  return {
    bags: bs.map(b => ({ ...pick(b, ['id', 'name', 'icon', 'kind', 'when', 'unless', 'note']), ...listOwn(b) })),
    items: its.map(x => ({ ...pick(x, ['id', 'name', 'bag', 'when', 'unless', 'qty', 'per', 'note']), ...listOwn(x) })),
    tags: [...tags(doc), ...Object.values(doc.tags).filter(gone).sort(byOrder)].filter(g => own(g) || named.has(g.id)).map(g => pick(g, ['id', 'name', 'icon'])),
  };
}
