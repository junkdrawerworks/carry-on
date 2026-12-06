// Carry On: the page. Screens are drawn from the store each time something changes (#/, #/trip/ID, #/new,
// #/edit/ID, #/again/ID, #/list, #/settings), and #list=… brings in a list from a link.
import * as M from './model.js';
import * as R from './rules.js';
import * as W from './weather.js';
import * as D from './days.js';
import { store } from './store.js';
import { drive } from './sync.js';
import { starterList, starterHome } from './starter.js';
import { tripCalendar, googleCalendarLink } from './calendar.js';
import { parsePaste, encodeList, decodeList, guess, bagIcon, sortLoose, listText, fitList } from './share.js';
import { PLUGS, countryName } from './plugs.js';
import { h, ICONS, toast, toastKeep, toastNext, toastedAt, say, sheet, closeSheet, setupSheet, confirmBtn, pressedKey, byKey, tapped, newScreen } from './ui.js';

export const SITE = 'https://carry-on.junkdrawer.works/';
const main = document.getElementById('app');
const single = document.documentElement.hasAttribute('data-single');
// An iPhone or iPad, whose Calendar opens a calendar file itself. (An iPad's Safari says it's a Mac, but a Mac has no
// touch screen.) Everywhere else, Google Calendar may need a link to the trip: an Android phone's calendar is usually
// Google Calendar, which imports a file only on a computer; a computer opens the file in its own calendar app, and Google
// Calendar takes it only from its settings' Import; and a Chromebook's calendar is Google Calendar.
const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Safari, on an iPhone, iPad or Mac, deletes everything a site keeps after seven days of Safari use without a visit
// (WebKit blog, "Full Third-Party Cookie Blocking and More", 24 March 2020, "7-Day Cap on All Script-Writeable
// Storage"), and a packing list is opened about once a trip. Carry On on the Home Screen isn't Safari: "Web
// applications added to the home screen are not part of Safari and thus have their own counter of days of use" (the
// same post), and their own storage, apart from Safari's ("Home Screen web apps have ... separate cookies and storage
// from the browser": Apple, WWDC23, What's new in web apps). A Mac keeps its web apps in the Dock, where Safari copies
// "no other kind of local storage" either (WebKit blog, "News from WWDC23: WebKit Features in Safari 17 beta").
// Safari in a tab says Version/ and Safari/; other browsers there say their own names too. On the Home Screen (or in
// the Dock), the page shows as an app of its own (display-mode: standalone, or on an iPhone, navigator.standalone).
const ua = navigator.userAgent;
const onMac = /Macintosh/.test(ua) && !apple;
const safariTab = /iPhone|iPad|iPod|Macintosh/.test(ua) && /Version\/[\d.]+.* Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|GSA\/|Ddg\/|DuckDuckGo|Chrome|Chromium|Edg\/|Firefox|Android/.test(ua);
const ownApp = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const webkitApp = () => ownApp() && (apple || (onMac && /AppleWebKit/.test(ua) && !/Chrome|Chromium|Edg\/|Firefox/.test(ua)));
const doc = () => store.doc;
const today = () => D.today();
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
// How many a day, in words: "one", "two", "three", then numbers.
const perDay = n => ['one', 'two', 'three'][(n || 1) - 1] || String(n);
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
// A picture and its words on a button or a title, the picture left out for a screen reader, which would read it out
// ("briefcase Work"). One span, so it lays out as the words did on their own.
const pic = (icon, words) => h('span', {}, h('span', { 'aria-hidden': 'true' }, icon + ' '), words);
// A first guess at when a new thing is needed (share.js guess) names only occasions that are here: one deleted since
// would keep the thing home on every trip. With Swimming deleted, a snorkel comes on every trip, a swimsuit when it's hot.
const liveOnly = g => ({ ...g, when: (g.when || []).filter(k => R.condInfo(doc(), k)), unless: (g.unless || []).filter(k => R.condInfo(doc(), k)) });
const guessHere = (name, forBag) => liveOnly(guess(name, forBag));
const BAG_ICONS = ['🧳', '🧴', '🪥', '💊', '🔌', '🛂', '👜', '🎒', '👕', '👟', '💼', '🏋️', '🧸', '🍼', '📷', '🎮', '⛳', '🏕️', '🎿', '🏖️', '🚗', '🐶', '📚', '🍫', '🏠', '🏨', '🏡'];
const TAG_ICONS = ['🏷️', '💼', '🏋️', '🏊', '👔', '🥾', '💍', '🎉', '⛳', '🎿', '🏕️', '👶', '🐶', '🎭', '🏖️', '🎸', '🚴', '🎣'];

// ---------- drawing ----------

let current = '';
let drawn = 0; // how many times the page has been drawn, for redraw()
// What's been changed on Plan a trip, Edit trip or Go again but not saved yet. The page redraws underneath it
// (back from another app, a forecast arriving, a sync landing, another tab saving), and the form is rebuilt from
// this. It holds only what was changed, so the rest still follows the trip, and it goes when the screen changes,
// on Save and on Delete.
let draft = null;
// The draft is kept in this tab's sessionStorage too, which lasts through a reload and goes with the tab: a phone
// reloads a page that sat in the background (a look at Messages for the dates), and the trip half planned stays.
// Without what only works while the page is open: a place search's timer, its abort controller and its draw function.
// keepDraft() after a change; readDraft(key) gives the kept one for the form with that key, or null; dropDraft().
const DRAFT = 'carry-on.draft';
const PLAIN = ['key', 'place', 'start', 'end', 'travel', 'name', 'stops0', 'n', 'dates0', 'placeless', 'len', 'endAuto', 'wash', 'longN'];
// The sets on a draft, kept as lists.
const SETS = ['tags', 'also', 'picked', 'tapped', 'autoOn'];
function keepDraft() {
  if (!draft) return;
  const kept = Object.fromEntries(PLAIN.filter(k => k in draft).map(k => [k, draft[k]]));
  for (const k of SETS) if (draft[k]) kept[k] = [...draft[k]];
  kept.typed = draft.main?.typed || '';
  kept.stops = draft.stops.map(({ key, id, place, from, was, moves, after, auto, mid, typed }) => ({ key, id, place, from, was, moves, after, auto, mid, typed }));
  try { sessionStorage.setItem(DRAFT, JSON.stringify(kept)); } catch { /* no room, or no storage here: it lasts while the page is open */ }
}
function readDraft(key) {
  let kept = null;
  try { kept = JSON.parse(sessionStorage.getItem(DRAFT) || 'null'); } catch { /* nothing kept */ }
  if (kept?.key !== key || !Array.isArray(kept.stops)) return null;
  const { typed, ...rest } = kept;
  for (const k of SETS) if (Array.isArray(rest[k])) rest[k] = new Set(rest[k]); else delete rest[k];
  return { ...rest, main: { typed }, err: '', picked: rest.picked || new Set() };
}
function dropDraft() {
  try { sessionStorage.removeItem(DRAFT); } catch { /* nothing kept */ }
}
// Each place in the history remembers the screen it was opened from (from) and the one before that (before), so
// Save and Delete can step back to the trip, or past it, rather than add a step that Back undoes onto the form.
// They live in history.state, so they last through a reload. lastHash and lastFrom are the screen drawn before.
let lastHash = '', lastFrom = '', thenGo = null;
// Where each trip was scrolled to when it was left ('TRIPID:go' or ':back'), so opening it again this visit goes
// back there rather than to the top. shownTrip is the trip on screen, and tripY how far down it is, kept as it
// scrolls because by the time a move away is drawn, Back may already have scrolled the page.
const scrolls = new Map();
let shownTrip = '', tripY = 0;
// Where Trips and My list were scrolled to, by their place in the history (n in history.state, given to each place
// the first time it's drawn), so Back or Forward to one goes back there, while one opened afresh (the logo, My list
// in the top bar) is a new place and starts at the top. shownAt is the place of the Trips or My list on screen, and
// pageY how far down it is, kept as tripY is.
const placeYs = new Map();
let shownAt = '', pageY = 0;
const newPlace = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
try { history.scrollRestoration = 'manual'; } catch { /* the browser keeps its own */ }
addEventListener('scroll', () => { if (shownTrip) tripY = scrollY; if (shownAt) pageY = scrollY; }, { passive: true });
function render() {
  // Drawn by a tap while a luggage tag is still opening into its trip (or closing back into it): the slide ends at
  // once, as what it slides to is drawn afresh.
  if (sliding && !inSlide) sliding.skipTransition();
  drawn++;
  drawPending = false;
  const hash = location.hash || '#/';
  if (hash.startsWith('#list=')) { takeLink(hash.slice(6)); return; }
  // Back to a trip that Delete stepped back to: it goes, and Trips takes its place.
  if (thenGo?.at === hash) { const to = thenGo.to; thenGo = null; go(to, { replace: true }); return; }
  const [, page = '', id = ''] = hash.slice(1).split('/');
  const screen = page + '/' + id, moved = screen !== current;
  if (moved) {
    newScreen();
    // A sheet belongs to the screen it was opened on: Back (an iPhone's swipe, a computer's button) closes it with the
    // screen, as closing it by hand does, rather than leaving it up and still acting on that screen.
    closeSheet();
    if (awake.trip && !(page === 'trip' && decodeURIComponent(id) === awake.trip)) letSleep();
    if (shownTrip) scrolls.set(shownTrip, tripY);
    if (shownAt) placeYs.set(shownAt, pageY);
    shownTrip = shownAt = '';
    // The first drawing after the page loads counts as a move too, but a draft kept through a reload is for it.
    if (current) dropDraft();
    draft = null; packedSeen = null; cheer = null; peek = ''; finding = ''; linger.clear(); clearTimeout(lingerT); lingerT = null;
    if (!history.state || !('from' in history.state)) remember({ from: lastHash, before: lastFrom, n: history.state?.n || newPlace() });
    else if (!history.state.n) remember({ ...history.state, n: newPlace() });
    lastHash = hash; lastFrom = history.state?.from ?? '';
  } else if (!history.state?.n) {
    // A new place in the history for the same screen (Trips' link while on Trips): its own from here on.
    remember({ ...history.state, n: newPlace() });
    if (shownAt) shownAt = history.state?.n || '';
  }
  // Focus, where the cursor was in a text box, and anything half-typed in an add box come through the redraw. The
  // focus goes back to the control with the same key (the one tapped, in Safari), and if that's gone (left off,
  // packed, deleted), to the nearest one still there.
  const was = document.activeElement, onTitle = !moved && was?.tagName === 'H1' && main.contains(was);
  // With Hide done on, a ticked thing stays while the keyboard is on it (its tick or its ⋯), so the Tab after a tick
  // goes on to the next thing however long the pause; it goes at the first redraw after the focus moves on. A tap
  // doesn't show the focus ring (:focus-visible), so what's tapped goes after the moment, as before.
  kbRow = !moved && main.contains(was) && was.matches(':focus-visible') ? was.closest('li.row')?.querySelector('.tick')?.dataset.key || '' : '';
  const key = moved ? '' : pressedKey(main), fid = !moved && !key && main.contains(was) ? was.id : '';
  const near = key ? around(byKey(main, key)) : [];
  const caret = was?.selectionStart != null ? [was.selectionStart, was.selectionEnd] : null;
  const typed = moved ? [] : [...main.querySelectorAll('input[data-key]:not([type="checkbox"])')].filter(x => x.value).map(x => [x.dataset.key, x.value]);
  const nodes = [view(page, decodeURIComponent(id))].flat(Infinity).filter(Boolean);
  // The button kept is the one pressed, as for the focus: in Safari, a button tapped doesn't take the focus.
  if (moved || !keepTick(tapped.el && main.contains(tapped.el) ? tapped.el : was, nodes)) main.replaceChildren(...nodes);
  for (const [k, v] of typed) { const x = byKey(main, k); if (x && !x.value) x.value = v; }
  // The screen's heading names the page in the tab and the history ("Lisbon · Carry On"; Trips and the first screen
  // are plain "Carry On"), and on a new screen the focus goes to it, so a screen reader says where it is.
  const h1 = main.querySelector('h1');
  if (h1) h1.tabIndex = -1;
  document.title = page && h1 && !main.querySelector('.welcome') ? `${h1.textContent} · Carry On` : 'Carry On';
  if (moved) {
    current = screen;
    const at = page === '' || page === 'list' ? history.state?.n || '' : '';
    // From Trips' Used up line, or its line for the jobs for when you're home: that list just under the top bar (a list
    // of jobs from the top of its card), with the focus on its heading.
    const part = page === 'trip' && toPart?.id === decodeURIComponent(id) ? main.querySelector(toPart.sel) : null;
    toPart = null;
    window.scrollTo(0, part ? (part.closest('.bag') || part).getBoundingClientRect().top + scrollY - (document.querySelector('.bar')?.offsetHeight || 0) - 12
      : scrolls.has(shownTrip) ? scrolls.get(shownTrip) : page === 'trip' ? listTop(id) : placeYs.get(at) ?? 0);
    tripY = pageY = scrollY;
    pin.shown = false; pin.glide = null; pinStill();
    shownAt = at;
    (part || h1 || main).focus({ preventScroll: true });
  }
  else if (onTitle) h1?.focus({ preventScroll: true });
  // One drawn again but hidden (a thing Find a thing no longer finds, renamed in its sheet) can't take the focus, which
  // would be lost to the page: the nearest one shown takes it, the box at the worst.
  const same = key ? byKey(main, key) : fid ? main.querySelector('#' + CSS.escape(fid)) : null, back = same?.closest('[hidden]') ? null : same;
  if (back) {
    back.focus({ preventScroll: true });
    if (caret && back.setSelectionRange) try { back.setSelectionRange(...caret); } catch { /* not a text box */ }
  } else focusFirst(near);
  document.body.dataset.page = page || 'home';
  pinDraw();
  showSaving();
  sayChange();
  watchStamp();
}

// While the boarding pass's stamp has yet to thump (cheer.stamp), the one just drawn is watched, and the first time
// most of it is on the screen below the top bar, it thumps, once. Each drawing lets go of the one before; a new screen
// or a minute gone by lets it go for good. Already on the screen as the packing finishes, it thumps then.
function watchStamp() {
  stampWatch?.disconnect();
  stampWatch = null;
  if (cheer?.stamp && Date.now() - cheer.at > CHEER_MS) cheer.stamp = false;
  const el = cheer?.stamp && !printing ? main.querySelector('.pass .stamp') : null;
  if (!el || !window.IntersectionObserver) return;
  const bar = document.querySelector('.bar')?.offsetHeight || 0;
  const watch = stampWatch = new IntersectionObserver(seen => {
    if (stampWatch !== watch || !seen.some(x => x.intersectionRatio >= 0.6)) return;
    watch.disconnect();
    stampWatch = null;
    if (!cheer?.stamp || !el.isConnected) return;
    cheer.stamp = false;
    if (Date.now() - cheer.at > CHEER_MS) return;
    el.classList.remove('thump');
    void el.offsetWidth; // so it plays from the start
    el.classList.add('thump');
  }, { rootMargin: `-${bar}px 0px 0px 0px`, threshold: 0.6 });
  watch.observe(el);
}

// Where a trip opens, the first time this visit: with anything ticked, going or coming home, at its list, with the
// Going / Coming home switch just under the top bar and the boarding pass and the weather one swipe up; with nothing
// ticked yet, at its top.
function listTop(id) {
  const marks = doc().trips[decodeURIComponent(id)]?.marks || {}, at = main.querySelector('.seg.mode');
  if (!at || !Object.entries(marks).some(([k, m]) => /^[pr]:/.test(k) && m.v)) return 0;
  return at.getBoundingClientRect().top + scrollY - (document.querySelector('.bar')?.offsetHeight || 0) - 8;
}

// The keys to try, in order, when the control with the focus goes: the next ones in its bag (or in Left off), then
// the ones before it, then the bag's folded line and its ⋯, then the rest of the page from there.
function around(el) {
  if (!el) return [];
  const step = list => { const i = list.indexOf(el); return i < 0 ? [] : [...list.slice(i + 1), ...list.slice(0, i).reverse()].map(x => x.dataset.key); };
  const box = el.closest('.bag, .left');
  const own = !box ? [] : box.dataset.bag ? ['fold:' + box.dataset.bag, 'done:' + box.dataset.bag, 'bagmore:' + box.dataset.bag, 'all-bags'] : [box.querySelector('.left-head')?.dataset.key || 'left'];
  return [...(box ? step([...box.querySelectorAll('.rows [data-key]')]) : []), ...own, ...step([...main.querySelectorAll('[data-key]')])];
}
// One hidden can't take the focus (a thing Find a thing in My list hasn't found), so it's passed over.
function focusFirst(keys) {
  for (const k of keys) { const x = byKey(main, k); if (x && !x.closest('[hidden]')) { x.focus({ preventScroll: true }); return; } }
}

// A redraw put off until the screen has shown what a tap did (a tick, a bag folding, Going or Coming home, Hide done,
// a choice in What this trip calls for), so the tap shows at once even on a slow phone with a long list: drawing the
// whole trip again takes most of a second there. One at a time, and none if the page has been drawn meanwhile.
let drawPending = false;
function drawAfterPaint(redraw = render) {
  drawPending = true;
  requestAnimationFrame(() => setTimeout(() => { if (drawPending) redraw(); }));
}

// The tick tapped, or with the focus, stays the same button through a redraw, taking on the new one's state, words
// and tap, so a screen reader says a tick once ("checked") rather than the whole thing again on a new button, and a
// redraw that comes on its own (a forecast, a sync) says nothing. A bag's folding line too. Only it and the
// elements it's in are kept (none of which listens for anything), each with the new one's attributes; everything
// around them is the new drawing. Its tap is a property (onTap), which is handed over. False, and nothing touched,
// when the new drawing has no such button in the same place.
const onTap = (el, fn) => { el.onclick = fn; return el; };
function keepTick(was, nodes) {
  if (!was?.matches?.('.tick[data-key], .bag-done[data-key]') || !main.contains(was)) return false;
  const sel = `[data-key="${CSS.escape(was.dataset.key)}"]`;
  let fresh = null;
  for (const n of nodes) if ((fresh = n.matches?.(sel) ? n : n.querySelector?.(sel))) break;
  if (!fresh) return false;
  const olds = [], news = [];
  for (let x = was; x && x !== main; x = x.parentElement) olds.unshift(x);
  for (let x = fresh; x; x = x.parentElement) news.unshift(x);
  if (olds.length !== news.length || olds.some((x, i) => x.tagName !== news[i].tagName)) return false;
  let kids = nodes;
  olds.forEach((o, i) => {
    const n = news[i], at = kids.indexOf(n);
    for (const c of [...o.parentNode.childNodes]) if (c !== o) c.remove();
    o.before(...kids.slice(0, at));
    o.after(...kids.slice(at + 1));
    for (const a of [...o.attributes]) if (!n.hasAttribute(a.name)) o.removeAttribute(a.name);
    for (const a of n.attributes) if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value);
    kids = [...n.childNodes];
  });
  was.replaceChildren(...kids);
  was.onclick = fresh.onclick;
  return true;
}

function view(page, id) {
  // With no list there's nothing to plan, but trips already made can still be opened, and My list says how to start.
  if (!M.hasList(doc()) && page === 'list') return noListView();
  if (!M.hasList(doc()) && !['settings', 'trip', 'edit'].includes(page)) return welcome();
  if (page === 'trip') { const t = doc().trips[id]; return t && !M.gone(t) ? tripView(t) : missing(id); }
  if (page === 'new') return tripForm(null);
  if (page === 'edit' || page === 'again') {
    const t = doc().trips[id];
    // Deleted, maybe on another device: saving the form would bring it back.
    if (!t || (page === 'edit' && M.gone(t))) { draft = null; dropDraft(); return missing(id); }
    return tripForm(t, page === 'again');
  }
  if (page === 'list') return listView();
  if (page === 'settings') return settingsView();
  return homeView();
}

// A trip that isn't here: deleted, or never saved in this browser. A calendar alert's link (Add to my calendar) opens
// the browser, and on an iPhone, Carry On on the Home Screen keeps its own storage, apart from Safari's ("Home Screen
// web apps have ... separate cookies and storage from the browser": Apple, WWDC23, What's new in web apps).
const missing = id => {
  const known = !!id && Object.hasOwn(doc().trips, id), own = ownApp();
  return h('section', { class: 'card empty' }, h('h1', {}, 'That trip isn’t here'),
    h('p', {}, known || own ? 'It may have been deleted on another device.' : 'It isn’t saved in this browser. If you planned it in Carry On on your home screen, open it from there.'),
    h('a', { class: 'btn primary', href: '#/' }, 'All trips'));
};
// go(hash, { replace: true }) takes the place of this screen in the history, keeping where it was opened from, and
// saying it took another's place (a trip just planned, in the form's), so ‹ Trips knows it wasn't opened from there.
function go(hash, { replace = false } = {}) {
  if (replace) {
    const from = history.state?.from ?? '', before = history.state?.before ?? '';
    if (remember({ from, before, replaced: true }, hash)) render(); else location.replace(hash);
  } else if (location.hash === hash) render();
  else location.hash = hash;
}
function remember(state, hash) {
  try { history.replaceState(state, '', hash); return true; } catch { return false; } // a copy in a frame that can't
}
const apply = fn => { store.apply(fn); render(); };

// A change that can raise how many of something a trip needs (a later Back, a higher laundry limit, a higher How
// many) unticks what was ticked for the old count, so the list can't say all packed two pairs of socks short. Only
// on trips not under way yet: on one under way, what was ticked going is what Coming home lists. A toast says what
// was unticked, and Undo puts the ticks back.
function applyCounting(fn) {
  const t0 = today(), unticked = [];
  const after = store.apply(d => {
    let next = fn(d);
    for (const t of M.trips(next)) {
      const keys = t.start >= t0 ? R.grown(d, next, t.id) : [];
      if (!keys.length) continue;
      unticked.push([t.id, keys.map(k => [k, t.marks[k].v])]);
      next = M.markAll(next, t.id, keys, 0);
    }
    return next;
  });
  if (!unticked.length) return;
  const names = [], counts = new Set();
  for (const [id, marks] of unticked) {
    for (const [k] of marks) {
      const x = after.items[k.slice(2)];
      if (!x) continue;
      if (!names.includes(x.name)) names.push(x.name);
      counts.add(R.qtyOf(after, after.trips[id], x));
    }
  }
  const one = names.length === 1;
  const said = names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : andList(names);
  toast(`${said} need${one ? 's' : ''} more now${counts.size === 1 ? ` (×${[...counts][0]})` : ''}${unticked.length > 1 ? ` on ${unticked.length} trips` : ''}, so ${one ? 'it’s' : 'they’re'} unticked.`, {
    label: 'Undo',
    run: () => apply(d => unticked.reduce((doc1, [id, marks]) => marks.reduce((doc2, [k, v]) => M.mark(doc2, id, k, v), doc1), d)),
  });
}

// ---------- the first screen ----------

// Set by the first screen's Bring my list from Google Drive ('bring'), or by Safari's week's "turn on Google Drive"
// ('card'): Settings opens at its Google Drive card, once.
let toDrive = '';
// Bring also waits for Drive to be turned on: if its first sync then ends with still no list here, that Drive had
// none, so it says so, and how to start one. (Checked once a list that did come has been read in, just after.)
let bringing = false;
function bring() {
  toDrive = 'bring';
  if (bringing) return;
  bringing = true;
  drive.watch(s => {
    if (!drive.isOn() || s !== 'ok') return;
    bringing = false;
    queueMicrotask(() => {
      if (M.hasList(doc())) return;
      toast(`There’s no Carry On list in ${drive.email() ? drive.email() + '’s' : 'that'} Drive yet. Start with the starter list or paste yours, and it’s saved there as you go.`, { label: 'Start a list', run: () => go('#/') });
    });
    return false;
  });
}

function welcome() {
  // A browser that keeps nothing for sites says so before anyone starts a list (the line under the top bar).
  store.check();
  return h('section', { class: 'welcome' },
    h('p', { class: 'kicker' }, 'Packing list'),
    h('h1', {}, 'Pack for the trip you’re actually taking.'),
    h('p', { class: 'lede' }, 'Keep everything you might pack in one list, sorted by bag. Each trip gets its own fresh copy, matched to the forecast, where you’re going and what you’ll be doing. There’s nothing to uncheck afterwards.'),
    startChoices(),
    homeCopy(),
    h('p', { class: 'small muted' }, 'Pasting works with a list copied from Google Keep, Notes or a document. Put each bag’s things under its name.'),
    // Where there's no Google Drive (the one-file copy, say), it isn't mentioned. In a Safari tab, the list stays only
    // while Carry On is opened within a week.
    drive.isOn() ? savingTo() : h('p', { class: 'small muted' }, 'No account. ', inSafari() ? safariWords() : `Your list stays on this device${drive.ready ? ' unless you turn on Google Drive' : ''}.`),
    h('h2', { class: 'kicker how-head' }, 'How it works'),
    h('ul', { class: 'how' },
      h('li', {}, h('b', {}, 'Sorted by bag. '), 'Pack one bag at a time, from the liquids bag to the day bag.'),
      h('li', {}, h('b', {}, 'Knows the weather. '), 'The umbrella comes along when rain is forecast. The coat comes when it’s cold.'),
      h('li', {}, h('b', {}, 'Knows where you’re going. '), 'Abroad, it adds your passport, plus a plug adapter if the sockets there are different.'),
      h('li', {}, h('b', {}, 'Knows your plans. '), 'Pick what’s on, like work or swimming: the work bag comes on work trips.'),
      h('li', {}, h('b', {}, 'Coming home too. '), 'A second pass makes sure nothing stays behind at the hotel.')),
    yourTrips());
}

// In a Safari tab with Google Drive off (not the one-file copy, which Safari opens from a file): Safari's week, and how
// to keep the list. Said on Trips, where it can be put away for good on this device, on the first screen, and on
// Settings' Backup card. The Google Drive part opens Settings at its card, from Trips (link).
const inSafari = () => safariTab && !ownApp() && !single && !drive.isOn();
const safariWords = (link = false) => ['Safari clears what websites keep when you don’t open them for a week. ', `Add Carry On to ${onMac ? 'the Dock' : 'your Home Screen'}`,
  drive.ready ? [', or ', link ? h('a', { href: '#/settings', onclick: () => { toDrive = 'card'; } }, 'turn on Google Drive') : 'turn on Google Drive', ','] : '', ' to keep your list.'];
function safariLine() {
  if (!inSafari() || store.isShut('safari')) return null;
  return h('div', { class: 'notice' }, h('p', {}, safariWords(true)),
    h('button', { type: 'button', class: 'icon-btn small', 'data-key': 'safari:shut', 'aria-label': 'Don’t show this again', html: ICONS.close, onclick: () => {
      store.shut('safari');
      render();
      // Put away, the focus goes to Trips just above where it was, not to whatever comes next further down.
      main.querySelector('h1')?.focus({ preventScroll: true });
    } }));
}
// Carry On on the Home Screen (or in a Mac's Dock), before there's a list: it keeps its own, apart from Safari's, so
// what was started in Safari comes over by hand. A list link carries the list (Paste my own list takes one) but not the
// trips, which a backup carries.
function homeCopy() {
  if (!webkitApp() || single || drive.isOn()) return null;
  const where = onMac ? 'in the Dock' : 'on your Home Screen';
  return h('p', { class: 'small home-copy' }, h('b', {}, 'Started in Safari? '), `Carry On ${where} keeps a list of its own. In Safari, open My list, tap Send my list as a link and Copy the link, then come back here and use Paste my own list. A link carries the list but not trips: for those, use Save a backup in Carry On’s Settings in Safari, then Restore from a backup in Settings here.`);
}

// With Google Drive on, where a new list goes. (Bringing one from Drive isn't offered then: there's none there yet.)
const savingTo = () => h('p', { class: 'small muted' }, `Saving to Google Drive (${drive.email() || 'your Google account'}). The list you start goes there too.`);

// The ways to start a list: on the first screen, and on My list before there is one (here), where starting one
// stays, showing it. A pasted list or one from Google Drive goes to My list either way.
function startChoices({ here = false } = {}) {
  return h('div', { class: 'choices' },
    h('button', { type: 'button', class: 'btn primary big', onclick: () => {
      store.apply(d => M.startWith(d, starterList()));
      if (here) {
        render();
        main.querySelector('h1')?.focus({ preventScroll: true });
        toast('Starter list in. Change anything here.');
        return;
      }
      toast('Starter list in. Change anything in My list.', { label: 'See it', run: () => go('#/list') });
      go('#/');
    } }, 'Start with a starter list'),
    h('button', { type: 'button', class: 'btn big', onclick: () => pasteSheet() }, 'Paste my own list'),
    drive.ready && !drive.isOn() ? h('a', { class: 'btn big', href: '#/settings', onclick: bring }, 'Bring my list from Google Drive') : null);
}

// My list before there's a list (the top bar's My list on a new phone): what it is, and the ways to start it.
function noListView() {
  return [
    h('a', { class: 'crumb', href: '#/' }, h('span', { html: ICONS.back }), 'Trips'),
    h('div', { class: 'page-head' }, h('h1', {}, 'My list')),
    h('p', { class: 'lede muted' }, 'Nothing in it yet.'),
    startChoices({ here: true }),
    drive.isOn() ? savingTo() : null,
  ];
}

// Trips made before the list went: still here, and they fill in again once there's a list.
function yourTrips() {
  const t0 = today(), all = M.trips(doc()).sort((a, b) => (a.end < t0) - (b.end < t0) || (a.end < t0 ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)));
  if (!all.length) return null;
  return h('section', { class: 'past' },
    h('h2', {}, 'Your trips'),
    h('ul', {}, all.map(t => h('li', {},
      h('a', { href: `#/trip/${t.id}` }, h('b', {}, title(t)), h('span', { class: 'muted' }, D.span(t.start, t.end, t0.slice(0, 4))))))));
}

// ---------- trips ----------

// Set by Trips' Used up line, or its line for the jobs for when you're home: the trip it opens goes to that list
// rather than its top, once. { id: the trip's, sel: the list's heading } (Not by a click opening a new tab, which
// leaves this page as it is.)
let toPart = null;
function homeView() {
  const t0 = today();
  const all = M.trips(doc());
  const coming = all.filter(t => t.end >= t0).sort((a, b) => a.start.localeCompare(b.start));
  const past = all.filter(t => t.end < t0).sort((a, b) => b.start.localeCompare(a.start));
  for (const t of coming) maybeWeather(t);
  // Under the latest trip that's over, what it used up that isn't got yet: "Used up: Toothpaste, Poop bags and 4 more",
  // which opens that list. It goes once everything's got, or packed on a later trip.
  const restock = R.restock(doc(), t0), left = restock?.left.map(x => x.name) || [];
  // Under the trip you're home from (the one that ended last), above Used up, while you're home, the jobs for when
  // you're home not done yet: "🏡 3 jobs for when you’re home", which opens the trip at them. It goes once they're all
  // ticked, or another trip has begun; not while a long stay it was a side trip from goes on.
  const home = R.homeLeft(doc(), t0);
  return [
    h('div', { class: 'page-head' },
      h('h1', {}, 'Trips'),
      h('a', { class: 'btn primary', href: '#/new' }, h('span', { html: ICONS.plus }), 'Plan a trip')),
    safariLine(),
    // Nothing coming up: a blank luggage tag for the next trip, which plans it.
    h('div', { class: 'tags' }, coming.length ? coming.map(tagCard) : h('a', { class: 'tag-card blank', href: '#/new' },
      h('span', { class: 'hole', 'aria-hidden': 'true' }),
      h('span', { class: 'when' }, 'Your next trip'),
      h('h2', {}, 'Where to?'),
      h('span', { class: 'where' }, all.length ? 'Nothing coming up.' : 'No trips yet.'),
      h('span', { class: 'blurb' }, 'Plan one and Carry On makes its list from yours: what the weather, the place and the plans call for, by bag.'))),
    past.length ? h('section', { class: 'past' },
      h('h2', {}, 'Past trips'),
      h('ul', {}, past.map(t => h('li', {},
        // The stamp it earned, a picture of the words a screen reader hears after its dates.
        h('a', { href: `#/trip/${t.id}` }, h('b', {}, title(t)), h('span', { class: 'muted' }, D.span(t.start, t.end, t0.slice(0, 4))),
          earned(t) ? h('span', { class: 'sr-only' }, earned(t) === 'back' ? 'All back in the bags' : 'All packed') : null),
        earned(t) ? h('span', { class: 'stamp mini', 'aria-hidden': 'true' }, earned(t) === 'back' ? 'Home' : 'Packed') : null,
        h('a', { class: 'again', href: `#/again/${t.id}`, 'aria-label': `Go again, ${title(t)}` }, 'Go again'),
        home?.trip.id === t.id ? h('a', { class: 'home-line', href: `#/trip/${t.id}`, 'data-key': 'home-line', onclick: e => { if (plainClick(e)) toPart = { id: t.id, sel: `.bag[data-bag="${CSS.escape(home.bag.id)}"] h2` }; } },
          h('span', { 'aria-hidden': 'true' }, home.bag.icon + ' '), h('b', {}, plural(home.left.length, 'job')), ' for when you’re home') : null,
        restock?.trip.id === t.id ? h('a', { class: 'used-line', href: `#/trip/${t.id}`, 'data-key': 'used-line', onclick: e => { if (plainClick(e)) toPart = { id: t.id, sel: '.used-up h2' }; } },
          h('b', {}, 'Used up: '), left.length > 3 ? `${left.slice(0, 2).join(', ')} and ${left.length - 2} more` : andList(left)) : null)))) : null,
    lately(M.deletedLately(doc()).filter(d => d.kind === 'trip'), 'deleted:trips', 'Deleted in the last 30 days. Each comes back as it was, ticks and all.'),
  ];
}

const title = t => t.name || t.place?.name || 'Trip';
// A trip with stops, its places in order, each run of places in one country followed by that country unless it's
// home: "Lisbon → Porto, Portugal", "London, United Kingdom → Paris, France", "Boston → New York".
function route(t) {
  const runs = [], home = R.home(doc());
  for (const { place: p } of R.legs(t)) {
    if (!p) continue;
    if (runs.at(-1)?.cc === (p.cc || '')) runs.at(-1).names.push(p.name);
    else runs.push({ cc: p.cc || '', country: p.country || (p.cc ? countryName(p.cc) : ''), names: [p.name] });
  }
  return runs.map(r => r.names.join(' → ') + (r.country && r.cc !== home ? ',\u00a0' + r.country : '')).join(' → ');
}
// A trip's name as a heading, sized to fit (css .pass h1, .tag-card h2): --w is its longest word, which sets how big
// it can be and still fit on a phone without breaking mid-word, and a long name (.wordy) starts smaller.
const fitted = (tag, t) => {
  const name = title(t), w = Math.max(...name.split(/[\s-]+/).map(x => [...x].length));
  return h(tag, { class: name.length > 28 ? 'wordy' : null, style: `--w: ${w}` }, name);
};
// A bag by name in a sentence: "the Day bag", but "Electronics".
const theBag = b => (/\b(bag|case|pack|backpack|suitcase|pouch|kit|box|tote|purse)\b/i.test(b.name) ? 'the ' + b.name : b.name);

// Which way a trip opens: the way it was picked on this device today, or else Going, and from its last day on,
// Coming home. A pick lasts the day, so a trip switched back to Going while packing opens on Coming home the morning
// you leave the hotel. Its luggage tag counts the same way. Before the trip's first day, Coming home is only a look
// (peek: the trip's id), which lasts until the trip is left, so its tag and its next opening are Going again.
let peek = '';
const tripMode = t => (today() < t.start ? (peek === t.id ? 'back' : 'go') : store.mode(t.id, today()) || (today() >= t.end ? 'back' : 'go'));
// Going or Coming home, tapped: the switch shows it at once, and the trip is drawn the other way just after.
function pickMode(e, t, to) {
  for (const b of e.currentTarget.parentNode.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === e.currentTarget));
  if (today() < t.start) peek = to === 'back' ? t.id : '';
  else store.setMode(t.id, to, today());
  drawAfterPaint();
}

// A plan's groups as a trip shows them going: the jobs to do days ahead, the bags, the last things out the door, then the
// jobs.
const goingGroups = p => [...(p.ahead ? [p.ahead] : []), ...p.groups, ...(p.last ? [p.last] : []), ...p.tasks];
// How much is packed, in words, on a trip and its luggage tag: "7 of 55 packed"; with everything in the bags packed
// the night before, "All packed but 3 for the morning" (the last things out the door, and the jobs before leaving
// the house); "All packed". Coming home, "back in the bags". With nothing on it, "Nothing on it yet". As [the part in
// bold, the rest].
const packedWords = (p, mode) => (!p.total ? ['Nothing on it yet', ''] : p.done === p.total ? [mode === 'go' ? 'All packed' : 'All back in the bags', '']
  : p.morning ? ['All packed', ` but ${p.morning} for the morning`] : [`${p.done} of ${p.total}`, mode === 'go' ? ' packed' : ' back in the bags']);

// What's left for the morning, once the bags are packed: what's left in a whole bag packed last, the last things out
// the door by name, then the jobs, so they add up to the count said before them. "2 things in the Dog bag, Phone
// charger and 6 jobs in Leaving the house"; with more than one list of jobs, "6 house jobs".
function morningWords(p) {
  const bagsLeft = p.groups.filter(g => g.last).map(g => [g.bag, g.rows.filter(r => !r.done).length]).filter(([, n]) => n).map(([b, n]) => `${plural(n, 'thing')} in ${theBag(b)}`);
  const last = [...bagsLeft, ...(p.last?.rows || []).filter(r => !r.done).map(r => r.name)];
  const lists = p.tasks.map(g => [g.bag, g.rows.filter(r => !r.done).length]).filter(([, n]) => n);
  const jobs = lists.reduce((n, [, k]) => n + k, 0);
  const names = last.length > 3 ? [...last.slice(0, 3), jobs ? plural(last.length - 3, 'more thing', 'more things') : `${last.length - 3} more`] : last;
  if (jobs) names.push(lists.length === 1 ? `${plural(jobs, 'job')} in ${lists[0][0].name}` : plural(jobs, 'house job'));
  return andList(names);
}

// Do it ahead, in words: "the day before", "3 days before", "a week before".
const daysBefore = n => (n === 1 ? 'the day before' : n === 7 ? 'a week before' : `${n} days before`);
// A day near today by its weekday, "Wed", or more than six days off, as a weekday alone could be either of two, its
// date, "Nov 20".
const nearDay = k => (Math.abs(D.num(k) - D.num(today())) > 6 ? D.short(k) : D.weekday(k));
// When a job to do ahead is due, under its name: "By Wed", "Do it today", "Late: it was for Mon".
function dueWords(due) {
  const n = D.num(due) - D.num(today());
  return n > 0 ? `By ${nearDay(due)}` : n ? `Late: it was for ${nearDay(due)}` : 'Do it today';
}
// On a trip's luggage tag, the jobs to do ahead that aren't done, from the week the first is due: "3 jobs to do by Wed",
// "2 jobs to do today", "1 job late". Those due first, by the day: the rest wait their turn. '' for none.
function aheadWords(p) {
  const left = p.ahead?.rows.filter(r => !r.done) || [], t0 = today(), first = left[0]?.due;
  if (!first || D.num(first) - D.num(t0) > 6) return '';
  if (first < t0) return `${plural(left.filter(r => r.due < t0).length, 'job')} late`;
  return `${plural(left.filter(r => r.due === first).length, 'job')} to do ${first === t0 ? 'today' : 'by ' + D.weekday(first)}`;
}

// When a trip is, in a few words, on its luggage tag and its boarding pass: "In 3 days", "Tomorrow", "Now · back
// Wed", and once it's over, "Home since Fri, Nov 20" (with the year, from another one). Back more than six days on,
// it's a date, as a weekday alone could be either of two.
function whenText(t) {
  const t0 = today();
  if (t.end < t0) return `Home since ${D.span(t.end, t.end, t0.slice(0, 4))}`;
  if (t.start <= t0) return `Now · back ${t.end === t0 ? 'today' : D.num(t.end) - D.num(t0) > 6 ? D.short(t.end) : D.weekday(t.end)}`;
  return t.start === D.add(t0, 1) ? 'Tomorrow' : `In ${plural(D.num(t.start) - D.num(t0), 'day')}`;
}

// A rubber stamp across a trip that's all packed, on its boarding pass and its luggage tag: PACKED, or coming home,
// HOME. It's a picture of what the words beside it say, so a screen reader skips it.
const stamp = (mode, thump = false) => h('span', { class: 'stamp' + (thump ? ' thump' : ''), 'aria-hidden': 'true' }, mode === 'go' ? 'Packed' : 'Home');
// The stamp a trip that's over earned: HOME when everything came back in the bags, else PACKED when everything was
// packed, else none ('back', 'go' or ''). Kept with the trip and the list it was worked out from, as Trips asks for it
// for every trip that's over each time it's drawn.
const earnedAt = new WeakMap();
function earned(t) {
  const d = doc(), key = [d.items, d.bags, d.tags, d.prefs, today()], was = earnedAt.get(t);
  if (was && was.key.every((x, i) => x === key[i])) return was.mode;
  const all = p => p.total > 0 && p.done === p.total;
  const mode = all(R.plan(d, t, 'back')) ? 'back' : all(R.plan(d, t, 'go')) ? 'go' : '';
  earnedAt.set(t, { key, mode });
  return mode;
}

function tagCard(t) {
  const t0 = today(), n = D.nights(t.start, t.end);
  const mode = tripMode(t), p = R.plan(doc(), t, mode), c = p.cond;
  const now = t.start <= t0;
  // Its weather at a glance: for a trip under way, today's picture, and the temperatures, rain and snow from today on,
  // in every place it goes; for one still to come, the first day's picture and the whole trip's.
  const days = R.legDays(t).flatMap(l => l.days), ahead = now ? days.filter(d => d.d >= t0) : [];
  const w = ahead.length ? W.summarize({ days: ahead }) : c.weather, pl = t.place;
  const pic = ahead.length ? ahead.find(d => d.d === t0) || ahead[0] : days[0];
  // Under the name: the place and, abroad, its country. A trip named after its place has just the country, or at
  // home the state or region, as the pass has.
  // A trip with stops has its route.
  const country = pl?.cc && pl.cc !== R.home(doc()) ? pl.country || countryName(pl.cc) : '';
  const where = R.legs(t).length > 1 ? route(t) : (t.name ? [pl?.name, country] : [country || (pl?.admin !== pl?.name ? pl?.admin : '')]).filter(Boolean).join(', ');
  // The tag is one link, read as one: its name comes first (when shows above it, css .tag-card .when), and its
  // pictures are words for a screen reader, or nothing where the words beside them say it.
  // How it gets there, by its pictures: ✈️, or with Also, ✈️🚗.
  const by = R.ways(t).map(k => R.CONDITIONS.find(x => x.k === k).icon).join('');
  const homeLeft = t.end <= t0 ? p.home.flatMap(g => g.rows).filter(r => !r.done).length : 0;
  return h('a', { class: 'tag-card' + (now ? ' now' : ''), href: `#/trip/${t.id}`, onclick: e => { if (plainClick(e)) slideFrom(e.currentTarget.querySelector('h2'), `#/trip/${t.id}`, t.id); } },
    h('span', { class: 'hole', 'aria-hidden': 'true' }),
    fitted('h2', t),
    h('span', { class: 'when' }, whenText(t)),
    where ? h('span', { class: 'where' }, where) : null,
    h('span', { class: 'dates' }, `${D.span(t.start, t.end, t0.slice(0, 4))} · ${n ? plural(n, 'night') : 'day trip'} · `, h('span', { 'aria-hidden': 'true' }, by), h('span', { class: 'sr-only' }, R.byWords(t).toLowerCase())),
    w ? h('span', { class: 'glance' }, h('span', { 'aria-hidden': 'true' }, W.dayIcon(pic)), ` ${W.temp(w.minLo, c.units)}–${W.temp(w.maxHi, c.units)}${w.rain ? ' · rain' + (w.rainDays.length ? ' likely' : ' some days') : ''}${w.snow ? ' · snow' : ''}`) : null,
    h('span', { class: 'meter', 'aria-hidden': 'true' }, meter(t.id + ':tag', p.done, p.total)),
    // Finished this visit, its stamp thumps down the first time Trips shows it.
    p.done === p.total && p.total ? stamp(mode, tagThumps.delete(t.id + mode)) : null,
    h('span', { class: 'packed' }, packedWords(p, mode).join('')),
    aheadWords(p) ? h('span', { class: 'ahead' }, h('span', { 'aria-hidden': 'true' }, R.AHEAD.icon + ' '), aheadWords(p)) : null,
    // From its last day, the jobs for when you're home not done yet, as the trip shows them: "🏡 3 jobs for when you’re
    // home". (Before the trip it can have jobs to do ahead instead, never both.)
    homeLeft ? h('span', { class: 'home-jobs' }, h('span', { 'aria-hidden': 'true' }, p.home.find(g => g.rows.some(r => !r.done)).bag.icon + ' '), `${plural(homeLeft, 'job')} for when you’re home`) : null);
}

// ---------- a luggage tag opening into its boarding pass ----------
// Tapping a luggage tag on Trips, the trip's name slides and grows from the tag into the boarding pass while the rest
// fades across, in about a quarter of a second, and back again on ‹ Trips: a view transition (document
// .startViewTransition: Chrome 111, Safari 18, per MDN's browser compatibility data), which draws the new screen and
// then moves pictures of the two (css ::view-transition). Only that pair of screens: everything else is a cut, and so
// is this where the browser can't do it, when the phone asks for less motion, and on Back (an iPhone's swipe back
// slides the page itself). The tap names what's to slide (slide: the address it goes to, the trip, when), and the
// address changing does it; a redraw on its own (a forecast landing, a sync) waits till it's over (redraw), and one
// from a tap ends it (render). The focus goes where it goes without it.
let slide = null, sliding = null, inSlide = false;
const SLIDE_NAME = 'trip-name';
const plainClick = e => !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.button;
const canSlide = () => !!document.startViewTransition && !printing && !matchMedia('(prefers-reduced-motion: reduce)').matches;
const onScreen = el => { const r = el?.getBoundingClientRect(); return !!r && r.bottom > 0 && r.top < innerHeight; };
function unname() { for (const el of document.querySelectorAll('[data-slide]')) { el.style.viewTransitionName = ''; delete el.dataset.slide; } }
function nameIt(el) { if (onScreen(el)) { el.style.viewTransitionName = SLIDE_NAME; el.dataset.slide = ''; } }
function slideFrom(el, to, id) {
  unname();
  slide = null;
  if (!canSlide()) return;
  nameIt(el);
  slide = { to, id, at: Date.now() };
}
function onHash() {
  const s = slide;
  slide = null;
  if (!s || decodeURIComponent(location.hash || '#/') !== decodeURIComponent(s.to) || Date.now() - s.at > 1000 || !canSlide()) { unname(); render(); return; }
  sliding?.skipTransition();
  const t = sliding = document.startViewTransition(() => {
    inSlide = true;
    try { unname(); render(); } finally { inSlide = false; }
    nameIt(s.to === '#/' ? [...main.querySelectorAll('.tag-card')].find(a => a.getAttribute('href') === `#/trip/${s.id}`)?.querySelector('h2') : main.querySelector('.pass h1'));
  });
  t.ready.catch(() => {});
  t.finished.finally(() => { if (sliding === t) { sliding = null; unname(); } });
}

// Printing (the browser's Print, or Share then Print on a phone): a trip is drawn for the paper first, every bag open
// whatever Hide done says and Left off open, and drawn as it was afterwards. css/app.css has the rest: no buttons, two
// columns, ticks that print. beforeprint and afterprint: Chrome 63, Safari 13, Firefox 6 (MDN browser compat data).
let printing = false;
addEventListener('beforeprint', () => { printing = true; render(); });
addEventListener('afterprint', () => { printing = false; render(); });

// ---------- weather lookups ----------

// A lookup that failed waits a minute before the next try, so a redraw doesn't ask again at once. One that worked
// doesn't hold the next back: weather cleared since (the trip's dates changed on another phone, say) is looked up
// again straight away. But only once a minute (wxQuick): another phone whose clock runs ahead stamps what it saves
// later than this phone's lookups, so its cleared weather, or its lookup of the trip's old place, wins every sync
// until this clock catches up, and the trip would be looked up again every few seconds.
// Each place on a trip is looked up for all the trip's days: its own place as the trip's weather, and each stop as
// the stop's. Each lookup goes by its key: the trip's id, or for a stop TRIPID:STOPID.
const wxBusy = {}, wxErr = {}, wxTried = {}, wxQuick = {};
const wxKey = (t, l) => (l.id ? `${t.id}:${l.id}` : t.id);
function maybeWeather(t, force = false) {
  for (const l of R.legs(t)) {
    const k = wxKey(t, l);
    if (!l.place || l.place.lat === undefined || wxBusy[k]) continue;
    if (!force && !W.stale(l.wx, t.start, t.end, today(), undefined, l.place)) continue;
    const soon = Date.now() - (wxTried[k] || 0) < 60000;
    if (!force && soon && (wxErr[k] || wxQuick[k])) continue;
    wxQuick[k] = !force && soon;
    wxTried[k] = Date.now();
    // The last lookup goes along: should the forecast fail, its forecast's days can stand in for a while.
    wxBusy[k] = W.tripWeather(l.place, t.start, t.end, today(), { prev: l.wx }).then(wx => {
      delete wxErr[k];
      const cur = doc().trips[t.id], at = l.id ? cur?.stops?.[l.id] : cur;
      // Only if the trip still goes there on those days.
      if (cur && cur.start === t.start && cur.end === t.end && at?.place?.lat === l.place.lat) store.apply(d => (l.id ? M.setStopWx(d, t.id, l.id, wx) : M.setWx(d, t.id, wx)));
    }, e => { wxErr[k] = e.message; }).finally(() => { delete wxBusy[k]; redraw(); });
  }
}

// What changing a trip did to its list: after Save on Edit trip, or on closing What this trip calls for, a word on
// what's on it now and what's off: "Reykjavík: Warm coat, Gloves and hat and Snow boots are on now; Sunscreen, Rain
// jacket and Umbrella are off." When the change needs a new forecast (a new place or new dates), it waits for it, so
// it says what the list settles on; leaving the trip meanwhile lets it go. Nothing changed, nothing's said.
// While What this trip calls for is open, the page redraws under it after every tap there, so what changed waits
// (held) until it closes, and says everything changed in it at once.
// A trip just made (Make my list, on Plan a trip or Go again) says instead what its list picked, once its forecast is
// in: "Lisbon’s list is ready: 57 to pack, with Sunscreen, Plug adapter and Passport for this trip." (made: when the
// last toast before it came; anything said since, the person has moved on, and it isn't said.) Leaving the trip, or
// changing it, before then lets it go.
let change = null; // { id, before: [[thing's id, name], …] in the list's order, held } or { id, made }
const onList = t => { const p = R.plan(doc(), t, 'go'); return goingGroups(p).flatMap(g => g.rows.map(r => [r.id, r.name])); };
// Before a change: what's on the list. A change still waiting for its forecast keeps what was on it before that one.
function watchChange(id, { held = false } = {}) {
  const t = doc().trips[id];
  if (change?.id !== id || change.made !== undefined) change = t ? { id, before: onList(t) } : null;
  if (change) change.held = held;
}
// What's on a new trip's list only for its weather or its place, in the list's order: those the ready message names.
const pickedFor = p => [...new Set([...p.groups, ...(p.last ? [p.last] : [])].flatMap(g => g.rows).filter(r => r.hits.length && r.hits.every(k => R.AUTO_KEYS.includes(k))).map(r => r.name))];
function sayChange({ now = false } = {}) {
  if (!change || (change.held && !now)) return;
  change.held = false;
  const t = doc().trips[change.id];
  if (!t || M.gone(t)) { change = null; return; }
  if (!now) {
    const [, page = '', id = ''] = (location.hash || '#/').slice(1).split('/');
    if (decodeURIComponent(id) !== change.id || page !== 'trip') { if (page !== 'edit' || change.made !== undefined) change = null; return; }
  }
  // Each place's forecast in, unless it isn't to be looked up (a place typed in, a trip that's over).
  const waiting = R.legDays(t).some(l => l.place?.lat !== undefined && (wxBusy[wxKey(t, l)] || (!l.days.length && W.stale(l.wx, t.start, t.end, today(), undefined, l.place))));
  if (waiting) return;
  if (change.made !== undefined) {
    const at = change.made, p = R.plan(doc(), t, 'go'), names = pickedFor(p).slice(0, 3);
    change = null;
    if (toastedAt() === at && p.total) toastNext(`${title(t)}’s list is ready: ${p.total} to pack${names.length ? `, with ${andList(names)} for this trip` : ''}.`);
    return;
  }
  const before = new Map(change.before), after = onList(t), still = new Set(after.map(([id]) => id));
  change = null;
  const on = after.filter(([id]) => !before.has(id)).map(([, name]) => name), off = [...before].filter(([id]) => !still.has(id)).map(([, name]) => name);
  const names = list => (list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : andList(list));
  const said = [on.length ? `${names(on)} ${on.length === 1 ? 'is' : 'are'} on now` : '', off.length ? `${names(off)} ${off.length === 1 ? 'is' : 'are'} off` : ''].filter(Boolean);
  if (said.length) toastNext(`${title(t)}: ${said.join('; ')}.`);
}

// A redraw that comes on its own (a forecast arriving, a sync landing, another tab saving). On a trip scrolled down
// to its list, the row in the middle of the screen stays where it is: the forecast's days, chips and rows appearing
// above would otherwise push the list down under a tap that's on its way. It waits for the next frame, so ten
// forecasts landing together draw the page once, and if a tap has drawn it since, with what's new, it isn't drawn
// again. A tap's own redraw comes at once.
let redrawSoon = false;
function redraw() {
  if (redrawSoon) return;
  redrawSoon = true;
  const at = drawn;
  requestAnimationFrame(() => {
    redrawSoon = false;
    if (drawn !== at) return;
    // A luggage tag opening into its trip: once it's open.
    if (sliding) { const t = sliding; t.finished.finally(() => { if (drawn === at) redraw(); }); return; }
    if (document.body.dataset.page === 'trip' && scrollY > 0) holdStill(innerHeight / 2, render);
    else render();
  });
}

const ago = t => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 90) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

// How far each trip's weather was scrolled sideways this visit, so a redraw (a tick, say) leaves it where it was, and
// whether it was wider than its room (stripOver), so a redraw makes it one Tab can reach from the start.
const stripX = new Map(), stripOver = new Map();
// Wider than its room, the strip is one Tab reaches, to scroll it with the arrow keys: its days hold nothing to focus,
// and Safari doesn't make a scroller focusable itself, as Chrome and Firefox do. Its ring goes inside (css).
function stripFocus(strip, key) {
  const over = strip.scrollWidth > strip.clientWidth;
  stripOver.set(key, over);
  if (over) strip.tabIndex = 0; else strip.removeAttribute('tabindex');
  return over;
}
addEventListener('resize', () => { const s = document.getElementById('wxDays'); if (s) stripFocus(s, s.dataset.trip); });
function weatherStrip(t, c) {
  const ls = R.legDays(t), multi = ls.length > 1, t0 = today();
  const keys = ls.map(l => wxKey(t, l)), busy = keys.some(k => wxBusy[k]);
  // The places that were looked up, and on a trip with stops, the ones typed in without a lookup.
  const found = ls.filter(l => l.place && l.place.lat !== undefined), typed = ls.filter(l => l.place && l.place.lat === undefined);
  if (!t.place && !multi) {
    return h('section', { class: 'wx none' }, h('p', { class: 'muted small' }, 'No place for this trip, so no forecast. Add one in ', h('a', { href: `#/edit/${t.id}` }, 'Edit'), ', or set the weather by hand under ', h('b', {}, 'Change'), '.'));
  }
  // A place typed in without a lookup has no forecast, and no country to say whether it's abroad or which plugs it
  // has. The one-file copy can't look a place up at all, so it points to the site instead of Edit.
  if (!found.length) {
    return h('section', { class: 'wx none' }, h('p', { class: 'muted small' }, multi ? 'None of these places was looked up' : 'This place wasn’t looked up', ', so there’s no forecast and no check for abroad or plugs. Set them under ', h('b', {}, 'Change'), ', or ',
      single ? ['open ', h('a', { class: 'nowrap', href: SITE, target: '_blank', rel: 'noopener' }, 'carry-on.junkdrawer.works')] : [`pick ${multi ? 'them' : 'the place'} again in `, h('a', { href: `#/edit/${t.id}` }, 'Edit')], '.'));
  }
  // The trip's days, each from its own place.
  const days = ls.flatMap(l => l.days), legOf = new Map(ls.flatMap(l => l.days.map(d => [d, l])));
  const firsts = new Set(ls.map(l => l.days[0]).filter(Boolean));
  // What a failed lookup said, or a lookup's own note. On a trip with stops each says its place, unless every place
  // says the same.
  const byPlace = (list, text) => {
    const said = [...new Set(list.map(text))];
    return !list.length ? '' : !multi || (said.length === 1 && list.length === found.length) ? said[0] : list.map(l => `${l.place.name}: ${text(l)}`).join(' ');
  };
  const err = byPlace(found.filter(l => wxErr[wxKey(t, l)]), l => wxErr[wxKey(t, l)]);
  const note = byPlace(found.filter(l => l.days.length && l.wx.err), l => l.wx.err);
  const fc = days.some(d => !d.typ), ty = days.some(d => d.typ);
  const label = !days.length ? 'Weather' : fc && ty ? 'Forecast, then typical' : fc ? 'Forecast' : 'Typical weather';
  const u = c.units;
  // Each day as a sentence for a screen reader, in place of the short words and numbers shown: "Friday, October 30:
  // rain, high 81°, low 63°, 70% chance of rain"; "Saturday, October 31, typical for the week: often wet, high 64°,
  // low 52°, rain on 57% of days that week in recent years". A forecast's chance is of rain or snow (Open-Meteo's chance
  // of precipitation): on a snow day, it's snow.
  const chanceOf = d => (W.snowCode(d.code) ? 'snow' : 'rain');
  const said = d => {
    const words = W.dayWords(d), wet = d.typ ? (d.wet >= 0.3 ? `rain on ${Math.round(d.wet * 100)}% of days that week in recent years` : '') : d.pop >= 30 ? `${d.pop}% chance of ${chanceOf(d)}` : '';
    return `${d.d === t0 ? 'Today, ' : ''}${D.dayLong(d.d)}${multi ? `, in ${legOf.get(d).place.name}` : ''}${d.typ ? ', typical for the week' : ''}: ${[words, `high ${W.temp(d.hi, u)}`, `low ${W.temp(d.lo, u)}`, wet].filter(Boolean).join(', ')}`;
  };
  // Each day's weekday, and on a trip of more than a week, where a weekday comes round again, its date under it: "MON"
  // over "2", the first day and each 1st of the month with the month, "NOV 1".
  const dated = D.nights(t.start, t.end) > 6;
  const under = t.start <= t0 && t0 <= t.end;
  const dayClass = (k, typ) => [typ ? 'typ' : '', under && k < t0 ? 'before' : k === t0 ? 'today' : ''].filter(Boolean).join(' ') || null;
  // On a trip under way, today reads "Today" and stands out, and the days gone by are faint.
  const dayHead = (k, i) => [
    h('span', { class: 'wd', 'aria-hidden': 'true' }, k === t0 ? 'Today' : D.weekday(k)),
    dated ? h('span', { class: 'dm', 'aria-hidden': 'true' }, i === 0 || k.endsWith('-01') ? D.short(k) : String(+k.slice(8))) : null,
  ];
  // What the blue % means, which is different on typical days.
  const fcPct = days.filter(d => !d.typ && d.pop >= 30), pctTy = days.some(d => d.typ && d.wet >= 0.3);
  const of = [...new Set(fcPct.map(chanceOf))].sort().join(' or ');
  const pct = fcPct.length && pctTy ? `Blue % is the chance of ${of}, or on the dashed days, how often it rained that week in recent years.` : fcPct.length ? `Blue % is the chance of ${of}.` : pctTy ? 'Blue % is how often it rained that week in recent years.' : '';
  // Unless typical weather is standing in for a forecast that didn't come back, why there's typical weather at all.
  // Standing in: a typical day before the last day its place's forecast had, or, where that lookup says the forecast
  // didn't (all) come back, any typical day the forecast should reach. The forecast's last day or two often come back
  // empty (weather.js tripWeather), so those days are past the forecast too.
  const edge = W.forecastEdge(t0);
  const standIn = ls.some(l => {
    const upTo = l.wx?.err && l.wx.err !== W.SHORT.years ? edge : (l.wx?.days || []).reduce((a, d) => (!d.typ && d.d > a ? d.d : a), '');
    return l.days.some(d => d.typ && d.d <= upTo);
  });
  const typNote = !ty || standIn ? '' : fc || days.some(d => d.typ && d.d <= edge) ? 'Past the forecast, the days show what the same weeks were like in recent years.' : 'Too far off for a forecast, so these are the same weeks in recent years. It switches to the forecast about two weeks out.';
  // No days, nothing on its way and nothing gone wrong: a trip that's over isn't looked up (its dates were changed
  // after it, say, which cleared its weather), and one still to come will be once there's a connection.
  const empty = !days.length && !busy && !err, over = t.end < t0;
  // On a trip with stops, each place's name over its first day.
  const sk = t.id + t.start;
  const strip = !days.length ? null : h('ol', { id: 'wxDays', class: 'wx-days' + (multi ? ' legs' : ''), 'data-trip': sk, tabindex: stripOver.get(sk) ? '0' : null, 'aria-labelledby': 'wxHead', onscroll: () => { if (strip.isConnected) stripX.set(sk, strip.scrollLeft); } }, days.map((d, i) => h('li', { class: [dayClass(d.d, d.typ), multi && firsts.has(d) ? 'leg' : ''].filter(Boolean).join(' ') || null },
    multi && firsts.has(d) ? h('span', { class: 'at', 'aria-hidden': 'true', style: { maxWidth: `${legOf.get(d).days.length * 60 - 8}px` } }, legOf.get(d).place.name) : null,
    h('span', { class: 'sr-only' }, said(d)),
    dayHead(d.d, i),
    h('span', { class: 'wi', 'aria-hidden': 'true' }, W.dayIcon(d)),
    h('span', { class: 'hi', 'aria-hidden': 'true' }, W.temp(d.hi, u)),
    h('span', { class: 'lo', 'aria-hidden': 'true' }, W.temp(d.lo, u)),
    h('span', { class: 'rp', 'aria-hidden': 'true' }, d.typ ? (d.wet >= 0.3 ? `${Math.round(d.wet * 100)}%` : '') : (d.pop >= 30 ? `${d.pop}%` : '')))));
  // Once it's on the page: where it was, or the first time, on a trip under way, at today. Nothing to do when it all
  // fits.
  if (strip) {
    queueMicrotask(() => {
      if (!strip.isConnected || !stripFocus(strip, sk)) return;
      const now = strip.querySelector('li.today');
      strip.scrollLeft = stripX.has(sk) ? stripX.get(sk) : now ? now.offsetLeft - strip.firstElementChild.offsetLeft : 0;
    });
  }
  return h('section', { class: 'wx' },
    h('div', { class: 'wx-head' },
      h('h2', { id: 'wxHead' }, label),
      h('div', { class: 'wx-at' },
        // A forecast kept from an earlier lookup is as new as that one.
        h('span', { class: 'muted small' }, busy ? 'Looking it up…' : days.length ? 'Updated ' + ago(Math.min(...found.filter(l => l.days.length).map(l => l.wx.fcAt || l.wx.at))) : ''),
        // Not disabled while it looks: a disabled button can't keep the focus.
        empty && over ? null : h('button', { type: 'button', class: 'icon-btn small' + (busy ? ' spin' : ''), 'data-key': 'wx', title: 'Look up the weather again', html: ICONS.refresh, 'aria-disabled': busy ? 'true' : null, onclick: () => { if (keys.some(k => wxBusy[k])) return; maybeWeather(t, true); render(); } }))),
    empty ? h('p', { class: 'muted small' }, over ? 'No weather was saved for these days.' : 'Looking it up when you’re online.') : null,
    // A lookup that failed. Offline, that's the reason whatever it said. With days to show it's a quiet line: the
    // days are still there, and it isn't something to fix.
    err ? h('p', { class: days.length ? 'muted small' : 'err small' }, navigator.onLine === false ? 'No connection right now. The forecast comes in when you’re back online.' : err, ' ', days.length ? 'Showing the last lookup.' : 'You can set the weather by hand under Change.') : null,
    // While the first lookup is on its way, the days' room is kept, so they don't push everything down when they come,
    // with a faint tile for each day (as far as the forecast reaches) waiting for its numbers.
    !days.length && busy ? h('ol', { class: 'wx-days wait', 'aria-hidden': 'true' }, D.range(t.start, t.end).slice(0, W.AHEAD + 1).map((k, i) => h('li', { class: dayClass(k, true) },
      dayHead(k, i), h('span', { class: 'wi' }, '\u00a0'), h('span', { class: 'hi' }, '…'), h('span', { class: 'lo' }, '…'), h('span', { class: 'rp' })))) : null,
    days.length ? strip : null,
    note ? h('p', { class: 'muted small' }, note) : null,
    multi && typed.length ? h('p', { class: 'muted small' }, `${andList(typed.map(l => l.place.name))} ${typed.length > 1 ? 'weren’t' : 'wasn’t'} looked up, so ${typed.length > 1 ? 'their days have' : 'its days have'} no forecast.`) : null,
    typNote || pct ? h('p', { class: 'muted small' }, [typNote, pct].filter(Boolean).join(' ')) : null);
}

// ---------- one trip ----------

let packedSeen = null; // the trip and way of packing last drawn, whether it was all packed, and all but the morning's
// The moment the packing is finished, played where it's seen. The last tick is often a house job at the foot of the
// list, with the boarding pass far above the screen, and a second later the bags fold into their one line. So the
// check by "All packed" pops (and the one line's with it) on the first drawing with nothing held for the moment after
// a tick, and the stamp on the boarding pass thumps down the first time most of it is on the screen, within a minute,
// while the trip stays open (watchStamp). { key: the trip's id and way, check, stamp: still to come, at: when }
let cheer = null, stampWatch = null;
const CHEER_MS = 60e3;
// The trips finished this visit (id and way) whose luggage tag hasn't thumped yet: each does, once, on Trips.
const tagThumps = new Set();

function tripView(t) {
  maybeWeather(t);
  const mode = tripMode(t);
  const p = R.plan(doc(), t, mode), c = p.cond;
  shownTrip = t.id + ':' + mode;
  const complete = p.total > 0 && p.done === p.total;
  // Said once, when a change finishes the packing; never on opening a trip that's packed already. When the change
  // said what it did with an Undo, just now, the Undo stays. The check and the stamp come once it's in view (cheer).
  const finished = packedSeen?.key === t.id + mode && !packedSeen.complete && complete;
  if (finished) {
    toastKeep(mode === 'go' ? `Everything for ${title(t)} is packed.` : 'All back in the bags. Safe trip home.');
    cheer = { key: t.id + mode, check: true, stamp: true, at: Date.now() };
    tagThumps.add(t.id + mode);
  }
  // The night before: every bag packed, with the last things out the door or the house jobs still to do, is said too,
  // as it happens, with what's left, since the words on the trip are far up the list from the last bag packed. Not when
  // a job or a last thing is unticked once everything was packed: the bags were done already.
  const evening = packedSeen?.key === t.id + mode && !packedSeen.evening && !packedSeen.complete && p.morning > 0;
  if (evening) toastKeep(`All packed but ${p.morning} for the morning: ${morningWords(p)}.`);
  packedSeen = { key: t.id + mode, complete, evening: p.morning > 0 };
  if (!complete) tagThumps.delete(t.id + mode);
  if (cheer && (cheer.key !== t.id + mode || !complete)) cheer = null;
  // Everything packed: once the moment after the last tick has passed, the bags fold into one line until it's
  // tapped. Unticking something opens them again, and Hide done goes while there's nothing left to hide.
  const allKey = `${t.id}:bags:${mode}`;
  if (!complete && store.isOpen(allKey)) store.setOpen(allKey, false);
  // The jobs for when you're home, on Coming home and from the trip's last day on, after the bags (beside Used up, once
  // it's over): drawn as Coming home draws its jobs, and ticked apart from what's back in the bags, so a tick there is
  // no moment for the bags (lingering is only for the rest).
  const homeJobs = p.home.length && (mode === 'back' || today() >= t.end) ? p.home : [];
  const homeKeys = new Set(homeJobs.flatMap(g => ['back:' + g.bag.id, ...g.rows.map(r => r.key)]));
  const lingering = [...linger].some(k => !homeKeys.has(k));
  // Printed, every bag shows.
  const oneLine = !printing && complete && !lingering && !store.isOpen(allKey);
  const n = D.nights(t.start, t.end);
  // Some sun goes without saying beside Strong sun: What this trip calls for still has both.
  const onKeys = Object.keys(c.on).filter(k => c.on[k] && R.condInfo(doc(), k) && !(k === 'uv' && c.on.sun));
  const order = k => { const i = R.CONDITIONS.findIndex(x => x.k === k); return i < 0 ? 100 : i; };
  onKeys.sort((a, b) => order(a) - order(b));
  // Hide done hides nothing while everything is packed, once the moment after the last tick has passed: its switch
  // has gone, so the bags shown from the one line show what's in them, and anything can be unticked.
  const hide = !printing && store.hide && !(complete && !lingering);
  // Nothing on the trip (no list, a list with nothing in it, or all of it left off or to buy there): no meter, no count,
  // no Hide done and nothing to copy, just why. Going or Coming home stays while the other way has something on it.
  const none = !p.total, neither = none && !R.plan(doc(), t, mode === 'go' ? 'back' : 'go').total;
  // The check pops once nothing is held: usually as the bags fold, or at once when nothing was (a whole bag packed).
  const pop = !!cheer?.check && !lingering && !printing;
  if (pop) cheer.check = false;
  const jobs = p.tasks.map(g => bagCard(t, g, mode, hide, c.why, true));
  return [
    // ‹ Trips on a trip opened from Trips is a step back, as Back is, to Trips where it was scrolled, at the tag tapped.
    // Opened some other way (a calendar alert's link, or just planned, in the form's place), it opens Trips afresh, at
    // its top, as the logo always does. Edit trip's ‹ does the same for its trip.
    // (A click with a key held, to open it in a new tab or window, still does that.)
    // A trip still to come, or under way, has its luggage tag on Trips, which its name slides back into.
    h('a', { class: 'crumb', href: '#/', onclick: e => {
      if (!plainClick(e)) return;
      if (t.end >= today()) slideFrom(main.querySelector('.pass h1'), '#/', t.id);
      if (history.state?.from === '#/' && !history.state.replaced) { e.preventDefault(); history.back(); }
    } }, h('span', { html: ICONS.back }), 'Trips'),
    h('section', { class: 'pass' },
      h('div', { class: 'pass-top' },
        // The name first, where the focus lands on opening the trip, then when (shown above it, css .pass .when).
        h('div', {},
          fitted('h1', t),
          h('p', { class: 'when' + (t.start <= today() && today() <= t.end ? ' now' : '') }, whenText(t)),
          h('p', { class: 'sub' }, R.legs(t).length > 1 ? route(t) : t.place ? (t.name ? W.placeLabel(t.place) : W.placeLabel(t.place).split(', ').slice(1).join(', ')) || '\u00a0' : 'No place set')),
        h('a', { class: 'icon-btn', href: `#/edit/${t.id}`, title: 'Edit this trip', html: ICONS.edit })),
      // All packed, it's stamped across the tear line, and the stamp thumps down once it's seen (watchStamp).
      h('div', { class: 'pass-foot' }, h('dl', { class: 'pass-row' },
        h('div', {}, h('dt', {}, 'Leave'), h('dd', {}, D.long(t.start))),
        h('div', {}, h('dt', {}, 'Back'), h('dd', {}, D.long(t.end))),
        h('div', {}, h('dt', {}, 'Nights'), h('dd', {}, String(n))),
        h('div', {}, h('dt', {}, 'By'), h('dd', {}, R.byWords(t)))),
      complete ? stamp(mode) : null)),
    // A stop whose first night is outside the trip's dates isn't on it (two phones changed the trip before they synced,
    // say), which is said here, with the way to put it right.
    R.outside(t).map(s => h('p', { class: 'stop-out' }, `${s.place.name} isn’t on this trip: its first night, ${D.long(s.from)}, is outside the dates. `, h('a', { href: `#/edit/${t.id}` }, 'Edit trip'))),
    weatherStrip(t, c),
    h('section', { class: 'needs' },
      h('div', { class: 'needs-head' },
        h('h2', {}, 'This trip calls for'),
        h('button', { type: 'button', class: 'btn small', 'data-key': 'conds', onclick: () => condSheet(t.id) }, 'Change')),
      // Each chip opens the sheet at its own row, to see why or to change it.
      h('ul', { class: 'chips' }, onKeys.map(k => {
        const info = R.condInfo(doc(), k);
        // Abroad says too when only some of your plugs fit there.
        // Another way of getting there, as well as the trip's own, by its words: "Also driving". It opens the sheet at
        // its Also chip, not at the way there of the same name (Driving), where a key would make it the way there.
        const also = R.alsoBy(t).includes(k), name = also ? c.why[k] : info.name;
        const said = c.why[k] && c.why[k] !== name ? c.why[k] : '', note = k === 'abroad' ? c.plugNote : '';
        const why = [said, note].filter(Boolean).join(' · '), wid = 'why-' + k.replace(/[^\w-]/g, '_');
        return h('li', {}, h('button', { type: 'button', class: 'chip on', 'data-key': 'chip:' + k, 'aria-label': `${name}: change`, 'aria-describedby': why ? wid : null, onclick: () => condSheet(t.id, also ? 'also:' + k : k) },
          h('span', { 'aria-hidden': 'true' }, info.icon), h('span', {}, h('b', {}, name), why ? h('small', { id: wid }, why) : null)));
      }))),
    // The morning you move on from one place to the next, the hotel checklist for the place you're leaving.
    moveLine(t),
    neither ? null : h('div', { class: 'seg mode', role: 'group', 'aria-label': 'Packing to leave or to come home' },
      h('button', { type: 'button', 'data-key': 'mode:go', 'aria-pressed': String(mode === 'go'), onclick: e => pickMode(e, t, 'go') }, 'Going'),
      h('button', { type: 'button', 'data-key': 'mode:back', 'aria-pressed': String(mode === 'back'), onclick: e => pickMode(e, t, 'back') }, 'Coming home')),
    none ? null : h('div', { class: 'progress' },
      h('div', { class: 'meter', 'aria-hidden': 'true' }, meter(t.id + ':' + mode, p.done, p.total)),
      h('p', { class: complete ? 'all' + (pop ? ' just' : '') : null }, complete ? h('span', { html: ICONS.check }) : null, h('b', {}, packedWords(p, mode)[0]), packedWords(p, mode)[1]),
      complete ? null : h('label', { class: 'switch' }, h('input', { type: 'checkbox', 'data-key': 'hide', checked: hide, onchange: e => { store.hide = e.target.checked; drawAfterPaint(); } }), h('span', {}, 'Hide done'))),
    // Each bag, in the order they come, with how much of it is done, to go straight to it on a long list.
    oneLine ? null : jumpRow([...(mode === 'back' ? [...p.tasks, ...p.groups] : goingGroups(p)), ...homeJobs].map(g => {
      const done = g.rows.filter(r => r.done).length, jobs = g.bag.kind !== 'bag';
      return { bag: g.bag, count: `${done}/${g.rows.length}`, all: done === g.rows.length, said: `${done} of ${g.rows.length} ${jobs ? 'done' : mode === 'go' ? 'packed' : 'back in'}` };
    }), shownTrip, { held: true }),
    // Coming home: with nothing ticked going, everything is on it; before the trip, what it is.
    none ? null : mode === 'back' && !Object.keys(t.marks || {}).some(k => k.startsWith('p:') && t.marks[k].v === 1)
      ? h('p', { class: 'muted small hint' }, 'Nothing was ticked going, so this is everything that was on the list.')
      : mode === 'back' && today() < t.start ? h('p', { class: 'muted small hint' }, `Coming home ${p.tasks.length ? 'starts with the hotel checklist, then lists' : 'lists'} only what you ticked going.`) : null,
    M.hasList(doc()) ? (none ? h('p', { class: 'muted small hint' }, nothingWhy(p)) : null)
      : h('p', { class: 'muted small hint' }, 'Your list is empty, so nothing from it is on this trip. ', h('a', { href: '#/' }, 'Start a list'), ' and it fills in.'),
    // Coming home, the hotel checklist (chargers in the wall, the safe) comes first, then the bags.
    oneLine ? h('button', { type: 'button', class: 'all-bags' + (pop ? ' just' : ''), 'data-key': 'all-bags', onclick: () => {
      // The bags open where the finger is: a quick second tap there goes nowhere rather than unticking what's there.
      newScreen();
      store.setOpen(allKey, true);
      drawAfterPaint(() => { render(); main.querySelector('.bag [data-key]')?.focus({ preventScroll: true }); });
    } }, h('span', { html: ICONS.check }), h('span', {}, mode === 'go' ? `All ${p.total} packed` : 'All back in the bags', h('span', { class: 'muted' }, mode === 'go' ? ' · show the bags' : ' · show'))) : null,
    // The list itself, which prints in two columns.
    h('div', { class: 'trip-list' },
      mode === 'back' && !oneLine ? jobs : null,
      // Going, before the trip, the jobs to do days ahead, near the top.
      p.ahead && !oneLine ? bagCard(t, p.ahead, mode, hide, c.why, true) : null,
      oneLine ? null : p.groups.filter(g => !g.last).map(g => bagCard(t, g, mode, hide, c.why)),
      M.bags(doc()).some(b => b.kind === 'bag') ? h('button', { type: 'button', class: 'btn add-extra', 'data-key': 'add-extra', onclick: () => extraSheet(t, null, { home: mode === 'back' }) }, h('span', { html: ICONS.plus }), mode === 'go' ? 'Add something for this trip' : 'Add something to bring home') : null,
      // Going, what's still in use the night before, to pack on the way out: a whole bag packed last, then the last
      // things out the door; then the jobs before leaving the house.
      oneLine ? null : p.groups.filter(g => g.last).map(g => bagCard(t, g, mode, hide, c.why)),
      p.last && !oneLine ? bagCard(t, p.last, mode, hide, c.why) : null,
      mode === 'go' && !oneLine ? jobs : null,
      p.buy.length ? buyThere(t, p.buy) : null,
      homeJobs.map(g => bagCard(t, g, 'back', hide, c.why, true)),
      usedUpList(t),
      p.left.length || p.leftBags.length ? leftOff(t, p.left, p.leftBags, mode) : null),
    // The whole trip, somewhere else.
    h('div', { class: 'trip-tools' },
      none ? null : h('button', { type: 'button', class: 'btn small', 'data-key': 'copy-text', onclick: () => copyText(t, mode) }, 'Copy as text'),
      // A trip still to come, where a file can be saved (not the one-file copy).
      !single && t.start > today() ? h('button', { type: 'button', class: 'btn small', 'data-key': 'calendar', onclick: () => saveCalendar(t) }, 'Add to my calendar') : null,
      // Everywhere but an iPhone or iPad, Google Calendar with the trip filled in too, to save with one tap.
      !single && !apple && t.start > today() ? h('a', { class: 'btn small', 'data-key': 'google-calendar', href: googleCalendarLink(t, { name: title(t), url: tripLink(t) }), target: '_blank', rel: 'noopener' }, 'Open in Google Calendar') : null),
  ];
}

// On a trip with stops, the morning you move on from one place to the next (a stop's first night is today): the place
// you're leaving, a key for this morning's ticks, and the hotel checklist as Coming home has it, or null with no
// checklist. Its ticks are kept on this device for the day (store.movedTick), apart from Coming home's, which are for
// the end of the trip; nothing goes to Drive.
function movingOn(t) {
  const ls = R.legs(t), i = ls.findIndex((l, k) => k > 0 && l.from === today());
  if (i < 1) return null;
  const lists = R.plan(doc(), t, 'back').tasks;
  return lists.length ? { from: ls[i - 1].place?.name || '', key: `${t.id}:${ls[i].id}:`, lists } : null;
}
// "Moving on from London: the hotel checklist", above Going and Coming home, with how much of it is ticked; it opens it.
function moveLine(t) {
  const m = movingOn(t);
  if (!m) return null;
  const rows = m.lists.flatMap(g => g.rows), done = rows.filter(r => store.movedTick(m.key + r.id, today())).length, all = done === rows.length;
  return h('button', { type: 'button', class: 'move-on' + (all ? ' all' : ''), 'data-key': 'move-on', onclick: () => moveSheet(t.id) },
    h('span', { class: 'bag-icon', 'aria-hidden': 'true' }, m.lists[0].bag.icon),
    h('span', { class: 'what' }, h('span', { class: 'name' }, m.from ? `Moving on from ${m.from}` : 'Moving on today'), h('small', {}, 'The hotel checklist, for this morning')),
    h('span', { class: 'count' + (all ? ' all' : '') }, all ? h('span', { html: ICONS.check }) : null,
      h('span', { 'aria-hidden': 'true' }, `${done}/${rows.length}`), h('span', { class: 'sr-only' }, `${done} of ${rows.length} done`)));
}
// The hotel checklist the morning you move on, in a sheet: each job ticked here is kept on this device for today.
function moveSheet(id) {
  const draw = () => {
    const t = doc().trips[id], m = t && !M.gone(t) && movingOn(t), day = today();
    if (!m) { closeSheet(); return; }
    sheet(m.from ? `Moving on from ${m.from}` : 'Moving on today', () => [
      h('p', { class: 'muted small' }, 'Before you leave this morning. These ticks stay on this phone, for today; Coming home has its own, for the end of the trip.'),
      m.lists.map(g => [
        m.lists.length > 1 ? h('h3', {}, pic(g.bag.icon, g.bag.name)) : null,
        h('ul', { class: 'rows move-rows' }, g.rows.map(r => {
          const k = m.key + r.id, on = store.movedTick(k, day);
          return h('li', { class: 'row' + (on ? ' done' : '') },
            h('button', { type: 'button', class: 'tick', role: 'checkbox', 'aria-checked': String(on), 'data-key': 'moved:' + r.id, onclick: () => { store.setMovedTick(k, !on, day); draw(); } },
              h('span', { class: 'box', html: ICONS.check }),
              h('span', { class: 'what' }, h('span', { class: 'name' }, r.name), r.note ? h('small', {}, r.note) : null)));
        })),
      ]),
    ], { done: () => render() });
  };
  draw();
}

// Why a trip with a list has nothing on it: all of it left off, or to buy there, or nothing in the list's bags.
function nothingWhy(p) {
  const left = p.left.length || p.leftBags.length, buy = p.buy.length;
  if (left || buy) return `Nothing’s on this trip yet: it’s all under ${[buy ? 'To buy there' : '', left ? 'Left off this trip' : ''].filter(Boolean).join(' or ')}.`;
  return ['Your list has nothing in it yet, so nothing is on this trip. ', h('a', { href: '#/list' }, 'Add things in My list'), ' and they fill in.'];
}

// The trip's own address, which a calendar event leads back to.
const tripLink = t => `${location.origin}${location.pathname}#/trip/${encodeURIComponent(t.id)}`;

// The trip as a calendar file (calendar.js), saved to open in the phone's calendar: the trip's days, with an alert at
// 7 pm the evening before that leads back to this list, and with jobs to do days ahead still to do, one at 9 am the day
// the first of them is due (a later day, or today before 9 am: an alert already gone by never goes off). Saved again
// after a change, it updates the same event.
function saveCalendar(t) {
  const name = title(t), file = `${name.replace(/[\\/:*?"<>|]+/g, '').trim() || 'Trip'}.ics`;
  const t0 = today(), stillTo = r => r.due > t0 || (r.due === t0 && new Date().getHours() < 9);
  const left = R.plan(doc(), t, 'go').ahead?.rows.filter(r => !r.done && stillTo(r)) || [], due = left[0]?.due;
  const ahead = due ? { days: D.num(t.start) - D.num(due), jobs: left.filter(r => r.due === due).map(r => r.name) } : null;
  const ics = tripCalendar(t, { name, where: R.legs(t).length > 1 ? route(t).replace(/\u00a0/g, ' ') : t.place ? W.placeLabel(t.place) : '', url: tripLink(t), ahead });
  const a = h('a', { href: URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' })), download: file });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(`Saved ${file}. Open it to add ${name} to your calendar, with a reminder at 7 pm the evening before${due ? `, and one at 9 am ${due === t0 ? 'today' : 'on ' + nearDay(due)} for the jobs to do ahead` : ''}.`);
}

// The list as it shows, Going or Coming home, as a plain checklist by bag (share.js listText), to paste into Messages,
// Keep or Notes.
function copyText(t, mode) {
  copyOut(listText(`${title(t)} · ${D.span(t.start, t.end, today().slice(0, 4))}${mode === 'back' ? ' · coming home' : ''}`, R.textGroups(doc(), t, mode)));
}
// Text on the clipboard, said with a toast. Where the browser won't copy (the one-file copy, inside another page), it
// shows in a box to copy. heading: the box's sheet's; where: where to paste it.
function copyOut(text, { heading = 'Your list as text', where = 'Messages, Keep or Notes' } = {}) {
  // All of it selected as it opens, which scrolls the box to its end, so it's put back to its top: the trip's name.
  const show = () => {
    let box;
    sheet(heading, () => [
      h('p', { class: 'muted small' }, `It’s all selected: copy it, then paste it into ${where}.`),
      box = h('textarea', { class: 'as-text', rows: 12, readonly: true, autofocus: true, value: text, 'aria-label': heading, onfocus: e => { e.target.select(); e.target.scrollTop = 0; } }),
    ], { wide: true });
    box.scrollTop = 0;
    requestAnimationFrame(() => { box.scrollTop = 0; });
  };
  if (!navigator.clipboard?.writeText) { show(); return; }
  navigator.clipboard.writeText(text).then(() => toast(`Copied. Paste it into ${where}.`), show);
}

// Where something put back on the list landed, said since it's usually off screen: "Sunscreen is on the list, in the
// Liquids bag.", or what still keeps it off, or that My list's Buy it there when… buys it there on this trip. Undo puts
// back how it was.
function saidWhere(t, id, name, mode, undo) {
  const p = R.plan(doc(), doc().trips[t.id], mode);
  const g = goingGroups(p).find(x => x.bag.id === id || x.rows.some(r => r.id === id));
  const still = !g && (p.left.find(l => l.item.id === id) || p.leftBags.find(l => l.bag.id === id));
  const bought = !g && !still && p.buy.some(x => x.id === id);
  // Packed last, it's with the last things out the door rather than in a bag.
  const where = g?.bag.id === R.LAST.id ? 'with the last things out the door' : g && `in ${theBag(g.bag)}`;
  toast(still ? `${name} is still off: ${still.why.charAt(0).toLowerCase() + still.why.slice(1)}.` : bought ? `${name} is under To buy there, at the foot of the list.`
    : g && g.bag.id !== id ? `${name} is on the list, ${where}.` : `${name} is on the list.`,
    { label: 'Undo', run: undo });
}

// A condition's picture and its words, in a line under something: "for 🏡 long stay".
const withIcon = (i, words) => [h('span', { 'aria-hidden': 'true' }, i.icon), ' ', words];

// Going, what's to be bought there rather than packed, at the foot of the list, each with a way to pack it after all.
// It doesn't count as packing. One bought there by My list's Buy it there when… says which condition: "Bought there for
// 🏡 long stay".
function buyThere(t, list) {
  return h('section', { class: 'aside' },
    h('h2', {}, 'To buy there'),
    h('p', { class: 'muted small under-head' }, 'Not packed: to buy when you get there. Tick each one as you get it.'),
    h('ul', { class: 'rows' }, list.map(x => gotRow(t, x, 'buy',
      x.rule ? h('small', { class: 'why' }, 'Bought there ', R.whenParts(doc(), x.rule, withIcon)) : null,
      h('button', { type: 'button', class: 'btn small', 'data-key': 'buy:' + x.id, 'aria-label': `Pack it after all, ${x.name}`, onclick: () => {
        // Back on the list: as the trip has it, or packed this trip over My list's Buy it there when…, or else brought
        // anyway where it wouldn't bring it now (an umbrella brought anyway before it was to be bought, sunscreen once
        // the forecast has cooled). Unticked: a tick from before it was to be bought there, on a trip saved before Buy
        // it there took the tick away, goes now. Undo: to buy there again, as it was, got or not: a got tick counts only
        // when it's newer than the thing went to buy there (rules.js gotBuy), so it's made again after.
        const was = t.marks?.['x:' + x.id]?.v, now = doc().trips[t.id], got = !!now && R.gotBuy(now, x.id);
        apply(d => {
          const trip = d.trips[t.id], stale = trip?.marks?.['p:' + x.id]?.v === 1 && !R.packedSince(trip, x.id);
          const d0 = stale ? M.mark(d, t.id, 'p:' + x.id, 0) : d;
          for (const v of [0, 'pack']) { const n = M.mark(d0, t.id, 'x:' + x.id, v); if (R.onGoing(n, n.trips[t.id], x.id)) return n; }
          return M.mark(d0, t.id, 'x:' + x.id, 'add');
        });
        saidWhere(t, x.id, x.name, 'go', () => apply(d => {
          const n = M.mark(d, t.id, 'x:' + x.id, x.rule ? was || 0 : 'buy');
          return got ? M.mark(n, t.id, 'g:' + x.id, 1) : n;
        }));
      } }, 'Pack it')))));
}

// A row of To buy there or Used up, with a tick for got it, so the list works as a shopping list: one tick for both
// (rules.js gotBuy, usedGot). It shows at once on the row tapped, and the trip is drawn again just after, as a packing
// tick is (itemRow); what's ticked is read from the trip as it is now, so a second quick tap unticks it. A used-up thing
// ticked because it was packed on a later trip unticks too: the tap is newer than that tick. kind: 'buy' or 'used';
// under: the line under its name; end: what goes at its right.
function gotRow(t, x, kind, under, end = null) {
  const key = `got-${kind}:${x.id}`, line = under ? 'g_' + key.replace(/[^\w-]/g, '_') : null;
  const toggle = e => {
    const trip = doc().trips[t.id];
    if (!trip) return;
    const used = kind === 'used' ? R.usedGot(doc(), trip, x.id) : null, was = used ? used.got : R.gotBuy(trip, x.id);
    keepAwake(t.id);
    store.apply(d => M.mark(d, t.id, 'g:' + x.id, was ? 0 : 1, used?.at || 0));
    const li = e?.currentTarget?.closest?.('li.row');
    if (li?.isConnected) {
      li.classList.toggle('done', !was);
      e.currentTarget.setAttribute('aria-checked', String(!was));
      drawAfterPaint();
    } else render();
  };
  const tick = h('button', { type: 'button', class: 'tick', role: 'checkbox', 'aria-checked': String(!!x.got), 'data-key': key, 'aria-label': `Got it, ${x.name}`, 'aria-describedby': line },
    h('span', { class: 'box', html: ICONS.check }),
    h('span', { class: 'what' }, h('span', { class: 'name' }, x.name), under ? h('small', { id: line }, under) : null));
  return h('li', { class: 'row got-row' + (x.got ? ' done' : '') }, onTap(tick, toggle), end);
}

// A trip that's over: what it used up (Not bringing it back, coming home), to buy before the next one, each ticked as
// it's got, and what isn't got yet to copy for Keep or Notes: "☐ Toothpaste". One packed on a later trip since counts
// as got, saying so: "🧴 Liquids bag · packed for Lisbon".
function usedUpList(t) {
  const list = t.end < today() ? R.usedUp(doc(), t) : [];
  if (!list.length) return null;
  const left = list.filter(x => !x.got);
  return h('section', { class: 'aside used-up' },
    h('h2', { tabindex: '-1' }, 'Used up: buy more before next time'),
    h('ul', { class: 'rows' }, list.map(x => gotRow(t, x, 'used', `${x.bag.icon} ${x.bag.name}${x.packed ? ` · packed for ${title(x.packed)}` : ''}`))),
    left.length ? h('button', { type: 'button', class: 'btn small copy-used', 'data-key': 'copy-used', onclick: () => copyOut(`Used up on ${title(t)}, to buy before next time\n\n${left.map(x => `☐ ${x.name}\n`).join('')}`, { heading: 'Used up, as text', where: 'Keep or Notes' }) }, 'Copy the list') : null);
}

// Packing keeps both hands busy, and a phone that locks itself between ticks wants Face ID or a passcode for the
// next one. So each tick on a trip keeps the screen on (the Screen Wake Lock API, MDN: Baseline 2025) until three
// minutes after the last one, or until the trip is left. The browser lets go of it while the page is hidden, so
// coming back within those minutes asks again. Where a browser can't, nothing changes; nothing is saved or sent.
const AWAKE_MS = 3 * 60e3;
const awake = { until: 0, trip: '', lock: null, asking: false, timer: null };
function keepAwake(tripId) {
  if (!navigator.wakeLock) return;
  awake.until = Date.now() + AWAKE_MS;
  awake.trip = tripId;
  clearTimeout(awake.timer);
  awake.timer = setTimeout(letSleep, AWAKE_MS);
  askAwake();
}
function askAwake() {
  if (awake.lock || awake.asking || document.hidden || Date.now() >= awake.until) return;
  awake.asking = true;
  navigator.wakeLock.request('screen').then(lock => {
    awake.asking = false;
    if (Date.now() >= awake.until) { lock.release().catch(() => {}); return; }
    awake.lock = lock;
    lock.addEventListener('release', () => { if (awake.lock === lock) awake.lock = null; });
  }, () => { awake.asking = false; });
}
function letSleep() {
  clearTimeout(awake.timer);
  awake.until = 0;
  awake.trip = '';
  const lock = awake.lock;
  awake.lock = null;
  lock?.release().catch(() => {});
}

// Just after a tick the list holds still for a moment, so the tick shows where it was tapped and a quick next tap
// lands on what was there: a bag the tick finished stays open, and with Hide done on, the ticked row stays. Every
// tap starts the moment again. When it ends, the list closes up around the rows under the finger.
const linger = new Set(); // 'go:BAGID' or 'back:BAGID' for a bag, a row's mark key for a row
let lingerT = null, lingerAt = '';
// The row the keyboard is on, which Hide done keeps (render() sets it): its tick's mark key.
let kbRow = '';
const LINGER_MS = 1200;

// Things that move, once. render() draws every row and meter afresh, so a transition on them never runs, and an
// animation on a class that stays would play again on every redraw. So the row just ticked pops as it's ticked, in
// place, and a redraw while it's popping (the one the tick puts off, say) carries the pop on from where it is rather
// than starting it again (popKey, popAt); each meter starts at the width it was last drawn at, per trip and way of
// packing, or per luggage tag, and moves to the new one a frame later.
let popKey = '', popAt = 0;
const POP_MS = 260; // css/app.css: tick-pop .26s
const popping = key => key === popKey && performance.now() - popAt < POP_MS;
const meterAt = new Map();
function meter(key, done, total) {
  const now = total ? 100 * done / total : 0, was = meterAt.get(key);
  meterAt.set(key, now);
  const bar = h('i', { style: { width: (was ?? now) + '%' } });
  if (was !== undefined && was !== now) requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.width = now + '%'; }));
  return bar;
}

// If the focus was on a tick that goes, render() moves it to the next one in that bag, or to the folded bag.
function settle() {
  lingerT = null;
  linger.clear();
  const y = byKey(main, lingerAt)?.getBoundingClientRect().top;
  holdStill(y > 0 && y < innerHeight ? y : innerHeight / 2, render);
}

// Redraws with the row nearest y kept at the same place on the screen, taking the nearest at or below it first:
// packing down the list, that's where the next tap goes. render() replaces every row, so the browser can't do this.
// The row of bags held under the top bar stays put as the page scrolls, so nothing in it can be the row kept still.
function holdStill(y, redraw) {
  const was = [...main.querySelectorAll('[data-key]')].filter(x => !x.closest('.jump.stuck')).map(x => [x.dataset.key, x.getBoundingClientRect().top]).filter(([, top]) => top > 0 && top < innerHeight);
  was.sort(([, a], [, b]) => (a < y) - (b < y) || Math.abs(a - y) - Math.abs(b - y));
  redraw();
  for (const [k, top] of was) {
    const x = byKey(main, k);
    if (x) { window.scrollBy(0, x.getBoundingClientRect().top - top); pinStill(); pinDraw(); return; }
  }
}

// The starter Liquids bag's note is the airport's rule for a carry-on (TSA's "3-1-1"), so it shows only when flying,
// as the way there or as well (Also); a note of your own always shows.
const AIRPORT_NOTE = starterList().bags.find(b => b.id === 's-liquids')?.note;

// A row of chips, one for each bag and list of jobs on the screen, that goes straight to it: on a trip, each with its
// icon and how much of it is done, ticked when it's all done; on My list, icons alone. With one bag, there's nowhere
// to go. Each is { bag, count ('3/8'), all (all done), said (in words: '3 of 8 packed') }. Scrolled sideways on a
// phone, the row stays where it was through a redraw (a tick, a forecast landing, a sync, an Add), as the weather
// does: how far, for each screen this visit (key: the trip and way it's showing, or 'list').
const jumpX = new Map();
function jumpRow(list, key, { held = false } = {}) {
  if (list.length < 2) return null;
  // A picture that two bags share (pasted bags called Carry-on and Suitcase both get the suitcase) has each bag's name
  // beside it, cut short where it's long, so the row isn't a run of the same suitcase.
  const twice = new Set(list.map(x => x.bag.icon).filter((icon, i, all) => all.indexOf(icon) !== i));
  // A row the page has drawn again since reads as scrolled to its start, by the time the browser says it scrolled.
  const row = h('ul', { onscroll: () => { if (row.isConnected) jumpX.set(key, row.scrollLeft); } }, list.map(({ bag: b, count, all, said }) => h('li', {},
    h('button', { type: 'button', class: 'chip' + (all ? ' all' : ''), 'data-key': 'jump:' + b.id, 'aria-label': said ? `${b.name}, ${said}` : b.name, onclick: () => jumpTo(b.id) },
      h('span', { class: 'jump-icon', 'aria-hidden': 'true' }, b.icon),
      twice.has(b.icon) ? h('span', { class: 'jump-name', 'aria-hidden': 'true' }, b.name) : null,
      count ? h('span', { 'aria-hidden': 'true' }, all ? h('span', { html: ICONS.check }) : null, count) : null))));
  if (jumpX.get(key)) queueMicrotask(() => { if (row.isConnected && row.scrollWidth > row.clientWidth) row.scrollLeft = jumpX.get(key); });
  // On a trip, held under the top bar (below): drawn again, as it was, till pinDraw looks.
  return h('nav', { class: 'jump' + (held ? ' pin' + (pin.stuck ? ' stuck' : '') + (pin.stuck && !pin.shown ? ' tucked' : '') : ''), 'aria-label': 'Go to a bag' }, row);
}

// ---------- the row of bags, in reach ----------
// On a trip, the bags further down a long list are screens away from the row of bag icons near its top. Once the row
// has gone up under the top bar, scrolling up a little brings it back, held there, and scrolling down takes it away
// again, as a phone browser's own address bar does, so it takes no room while you pack down the list. A tap on a bag
// there jumps to it as the row always does, and the row stays. It's the same row, held there by the browser (css
// .jump.pin, position: sticky), so nothing on the page moves as it comes and goes: what's worked out here is whether
// it shows (pin.shown) and whether it's held (pin.stuck). The page's own scrolling (a jump to a bag, the list holding
// still after a tick, a trip opening where it was) leaves it as it was.
const PIN_PX = 12; // how far a scroll goes one way before the row comes or goes
const pin = { shown: false, stuck: false, y: 0, run: 0, glide: null };
const pinNav = () => (document.body.dataset.page === 'trip' ? main.querySelector(':scope > .jump.pin') : null);
// And the top bar's height, for where the row is held (css --bar-h): the line saying saving fails makes it taller.
function pinDraw(nav = pinNav()) {
  const bar = document.querySelector('.bar')?.offsetHeight || 0;
  document.documentElement.style.setProperty('--bar-h', bar + 'px');
  if (!nav) return;
  pin.stuck = scrollY > 0 && nav.getBoundingClientRect().top <= bar + 0.5;
  nav.classList.toggle('stuck', pin.stuck);
  nav.classList.toggle('tucked', pin.stuck && !pin.shown);
}
// After the page scrolls itself: from here on, as if it had been there all along.
const pinStill = () => { pin.y = Math.max(0, scrollY); pin.run = 0; };
// The room the row takes under the top bar while it's held there and showing, which a jump from it allows for.
const pinRoom = () => { const nav = pinNav(); return nav && pin.stuck && pin.shown ? nav.offsetHeight : 0; };
addEventListener('scroll', () => {
  const y = Math.max(0, scrollY), dy = y - pin.y, nav = pinNav();
  pin.y = y;
  if (!nav) return;
  // A jump gliding to a bag leaves the row as it was, till it gets there.
  if (pin.glide) {
    if (Math.abs(y - pin.glide.to) < 2 || performance.now() > pin.glide.until) pin.glide = null;
  } else if (dy) {
    pin.run = (dy < 0) === (pin.run < 0) ? pin.run + dy : dy;
    if (pin.run <= -PIN_PX) pin.shown = true;
    else if (pin.run >= PIN_PX) pin.shown = false;
  }
  pinDraw(nav);
}, { passive: true });
// A finger or a wheel takes over from a glide.
for (const t of ['touchstart', 'wheel']) addEventListener(t, () => { pin.glide = null; }, { passive: true });
// The bag's top just under the top bar, gliding there unless less motion is asked for, and the focus on its name, so
// a screen reader carries on from there.
// On a trip, from the row held under the top bar, the row stays, and the bag comes just below it; from the row in its
// own place, the page goes on down past it, and it goes.
function jumpTo(id) {
  const bag = main.querySelector(`.bag[data-bag="${CSS.escape(id)}"]`);
  if (!pin.stuck) pin.shown = false;
  if (bag) glideTo(bag, bag.querySelector('h2'));
}
function glideTo(el, focus = el) {
  const top = Math.max(0, el.getBoundingClientRect().top + scrollY - (document.querySelector('.bar')?.offsetHeight || 0) - pinRoom() - 8);
  const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top, behavior: smooth ? 'smooth' : 'auto' });
  if (smooth) pin.glide = { to: Math.min(top, document.documentElement.scrollHeight - document.documentElement.clientHeight), until: performance.now() + 1500 };
  else pinStill();
  focus?.focus({ preventScroll: true });
}

// A bag's count for a screen reader: "3 of 8 packed", "3 of 8 back in", "2 of 6 done".
const countWords = (done, total, mode, jobs) => `${done} of ${total} ${jobs ? 'done' : mode === 'go' ? 'packed' : 'back in'}`;

// What a tick did to its bag, for a screen reader, which hears the tick itself on the checkbox: "4 of 7 in the Liquids
// bag", "4 of 7 back in the Liquids bag", "Leaving the house: 2 of 6 done"; finishing it, "The Liquids bag is all
// packed.", "Everything's back in the Liquids bag.", "Leaving the house is done." The last things out the door, and
// what's in no bag, by their names: "Last thing out the door: 2 of 3 packed". From the trip as it is now, as the
// count shown is. Nothing when the tick finished the whole trip, or packed the last bag with things left for the
// morning, which tripView says.
function tickWords(t, bagId, mode, jobs, ticked) {
  const trip = doc().trips[t.id], p = trip && R.plan(doc(), trip, mode);
  // The jobs for when you're home don't finish the trip, so each tick there says how far along they are.
  const home = p?.home.find(x => x.bag.id === bagId);
  if (home) { const n = home.rows.filter(r => r.done).length; return n === home.rows.length ? `${home.bag.name} is done.` : `${home.bag.name}: ${n} of ${home.rows.length} done`; }
  const g = p && (mode === 'back' ? [...p.tasks, ...p.groups] : goingGroups(p)).find(x => x.bag.id === bagId);
  if (!g || (ticked && p.total && p.done === p.total) || (ticked && p.morning && !jobs && bagId !== R.LAST.id && !g.last)) return '';
  const b = g.bag, n = g.rows.filter(r => r.done).length, of = g.rows.length, going = mode === 'go';
  if (jobs) return n === of ? `${b.name} is done.` : `${b.name}: ${n} of ${of} done`;
  if (b.id === R.LAST.id || b.id === '_loose') return n === of ? `${b.name}: all ${of} ${going ? 'packed' : 'back in'}.` : `${b.name}: ${countWords(n, of, mode)}`;
  if (n === of) return going ? `${cap(theBag(b))} is all packed.` : `Everything’s back in ${theBag(b)}.`;
  return `${n} of ${of} ${going ? 'in' : 'back in'} ${theBag(b)}`;
}

function bagCard(t, g, mode, hide, why, jobs = false) {
  const b = g.bag, done = g.rows.filter(r => r.done).length, all = done === g.rows.length;
  const held = linger.has(mode + ':' + b.id), shown = store.isOpen(t.id + ':' + b.id);
  const open = printing || !all || held || shown;
  // With Hide done on, what's packed can still be found: a bag shown from its folded line shows what's in it, and
  // one partly packed has a line at its foot that shows its packed things on this device ("3 packed · show"), and
  // folds them away again. A tick by mistake can be unticked there.
  const peek = hide && (store.isOpen(t.id + ':' + b.id + ':done') || (all && shown && !held));
  const rows = g.rows.filter(r => !hide || !r.done || linger.has(r.key) || r.key === kbRow || peek);
  const hidden = hide && !all ? g.rows.length - rows.length : 0;
  const forWhat = (b.when || []).map(k => R.condInfo(doc(), k)?.name).filter(Boolean);
  const head = h('header', { class: 'bag-head' },
    h('span', { class: 'bag-icon', 'aria-hidden': 'true' }, b.icon),
    // A whole bag packed last says so: "Dog bag · last out the door".
    h('h2', { tabindex: '-1', 'data-key': 'head:' + b.id }, b.name, g.last ? h('span', { class: 'bag-last' }, ' · last out the door') : null),
    // What follows the name goes to a second line together (css .bag-end), when the name would be squeezed.
    h('span', { class: 'bag-end' },
      // A bag that comes only for an occasion shows its picture, said in words: "Work bag, for Work".
      b.when?.length ? [h('span', { class: 'bag-cond', 'aria-hidden': 'true' }, b.when.map(k => R.condInfo(doc(), k)?.icon).join('')),
        forWhat.length ? h('span', { class: 'sr-only' }, 'for ' + andList(forWhat)) : null] : null,
      h('span', { class: 'count' + (all ? ' all' : '') }, all ? h('span', { html: ICONS.check }) : null,
        h('span', { 'aria-hidden': 'true' }, `${done}/${g.rows.length}`), h('span', { class: 'sr-only' }, countWords(done, g.rows.length, mode, jobs))),
      // A list deleted from My list since, under which a trip that's over keeps the jobs ticked in it, has no ⋯.
      b.id !== '_loose' && b.id !== R.LAST.id && b.id !== R.AHEAD.id && !g.gone ? h('button', { type: 'button', class: 'icon-btn small', 'data-key': 'bagmore:' + b.id, 'aria-label': `More for ${b.name}`, html: ICONS.more, onclick: () => bagSheet(t, g, mode) }) : null));
  return h('section', { class: 'bag' + (all ? ' all' : '') + (jobs ? ' jobs' : ''), 'data-bag': b.id },
    head,
    b.note && !(b.id === 's-liquids' && !R.ways(t).includes('fly') && b.note === AIRPORT_NOTE) ? h('p', { class: 'bag-note' }, b.note) : null,
    all && !open
      // Its rows open where the finger is: a quick second tap there goes nowhere rather than unticking the first (ui.js).
      ? onTap(h('button', { type: 'button', class: 'bag-done', 'data-key': 'fold:' + b.id }, foldedWords(g, mode, jobs)), () => { newScreen(); store.setOpen(t.id + ':' + b.id, true); drawAfterPaint(); })
      : rows.length ? h('ul', { class: 'rows' }, rows.map(r => itemRow(t, g, r, mode, why, jobs, hide))) : h('p', { class: 'muted small pad' }, 'All done here.'),
    all && open && !held && !printing ? onTap(h('button', { type: 'button', class: 'bag-done', 'data-key': 'fold:' + b.id }, 'Fold it up'), e => foldUp(e.currentTarget, t, g, mode, jobs)) : null,
    hidden ? onTap(h('button', { type: 'button', class: 'bag-done', 'data-key': 'done:' + b.id }, `${hidden} ${jobs ? 'done' : mode === 'go' ? 'packed' : 'back in'}`, h('span', { class: 'muted' }, ' · show')), () => { store.setOpen(t.id + ':' + b.id + ':done', true); drawAfterPaint(); })
      : peek && !all && done ? onTap(h('button', { type: 'button', class: 'bag-done', 'data-key': 'done:' + b.id }, jobs ? 'Hide what’s done' : mode === 'go' ? 'Hide packed' : 'Hide what’s back in'), e => {
        store.setOpen(t.id + ':' + b.id + ':done', false);
        const y = e.currentTarget.getBoundingClientRect().top;
        drawAfterPaint(() => holdStill(y, render));
      }) : null);
}

// A packed bag folded into one line: "All 8 packed · show".
const foldedWords = (g, mode, jobs) => [jobs ? `All ${plural(g.rows.length, 'job')} done` : mode === 'go' ? `All ${g.rows.length} packed` : `All ${g.rows.length} back in`, h('span', { class: 'muted' }, ' · show')];

// Fold it up, at the foot of a long packed bag: the bag folds into its one line where the button was, with its name
// just above, rather than leaving the page scrolled where it was with the bag gone up past the top of the screen. It
// folds at once, and the trip is drawn again after, as a tick is.
function foldUp(btn, t, g, mode, jobs) {
  store.setOpen(t.id + ':' + g.bag.id, false);
  store.setOpen(t.id + ':' + g.bag.id + ':done', false);
  const y = btn.getBoundingClientRect().top;
  btn.closest('.bag')?.querySelector(':scope > .rows, :scope > .pad')?.remove();
  btn.replaceChildren(...foldedWords(g, mode, jobs));
  window.scrollBy(0, btn.getBoundingClientRect().top - y);
  pinStill();
  drawAfterPaint(() => holdStill(y, render));
}

function itemRow(t, g, r, mode, whyMap, jobs, hide) {
  // The tick shows at once on the row tapped, with its bag's count, and the page is drawn again just after (see
  // drawAfterPaint). Until then the rows on screen are as drawn before, so what's ticked is read from the trip as it
  // is now: a second quick tap on the same row unticks it.
  const toggle = e => {
    // Ticked as the trip is now; going, a tick for fewer than the row asks for (R.shortOf) shows unticked.
    const ticked = x => { const trip = doc().trips[t.id]; return (trip?.marks?.[x.key]?.v || 0) > 0 && !(mode === 'go' && R.shortOf(trip, x)); };
    const was = ticked(r);
    // Unticked in a packed bag shown from its folded line, with Hide done on: its packed things stay shown.
    if (was && hide && g.rows.every(ticked) && store.isOpen(t.id + ':' + g.bag.id)) store.setOpen(t.id + ':' + g.bag.id + ':done', true);
    keepAwake(t.id);
    store.apply(d => (was ? M.mark(d, t.id, r.key, 0) : R.tick(d, t.id, r)));
    // Unticked till nothing in the bag is packed: there's nothing left to show, so its packed things stop showing,
    // and the next tick in it goes after the moment, as Hide done says, rather than staying with no word why.
    const shownKey = t.id + ':' + g.bag.id + ':done';
    if (was && store.isOpen(shownKey) && !g.rows.some(ticked)) store.setOpen(shownKey, false);
    const bag = mode + ':' + g.bag.id;
    if (was) {
      linger.delete(r.key); linger.delete(bag);
      // Unticked when everything was packed, with Hide done on but hiding nothing: the rows it hides again stay for
      // the moment, as a tick's does, and then the list closes up around this one.
      if (store.hide && !hide && !g.home) for (const x of main.querySelectorAll('.row.done .tick')) linger.add(x.dataset.key);
    } else {
      if (hide) linger.add(r.key);
      if (g.rows.every(ticked)) linger.add(bag);
    }
    clearTimeout(lingerT);
    lingerT = linger.size ? setTimeout(settle, LINGER_MS) : null;
    lingerAt = r.key;
    if (!was) { popKey = r.key; popAt = performance.now(); } else if (popKey === r.key) popKey = '';
    const li = e?.currentTarget?.closest?.('li.row');
    if (li?.isConnected) {
      li.classList.toggle('done', !was);
      li.classList.toggle('just', !was);
      e.currentTarget.setAttribute('aria-checked', String(!was));
      const count = li.closest('.bag')?.querySelector('.bag-head .count'), n = g.rows.filter(ticked).length;
      if (count) {
        count.classList.toggle('all', n === g.rows.length);
        count.querySelector(':scope > [aria-hidden="true"]').textContent = `${n}/${g.rows.length}`;
        count.querySelector('.sr-only').textContent = countWords(n, g.rows.length, mode, jobs);
      }
      // A ticked row the keyboard has just left goes in this redraw, so the row ticked stays where it is on the screen.
      const y = li.getBoundingClientRect().top;
      drawAfterPaint(kbRow && kbRow !== r.key ? () => holdStill(y, render) : render);
    } else render();
    const words = tickWords(t, g.bag.id, mode, jobs, !was);
    if (words) say(words);
  };
  // A screen reader hears the tick by its name and how many ("Socks, 5"), then the lines under it, without the
  // conditions' pictures. Coming home, why each thing went ("Rain likely Fri", "Added for this trip") no longer
  // matters, so only its note, where it is, and whether it's coming back are said.
  const id = 'r_' + r.key.replace(/[^\w-]/g, '_'), lines = [], going = mode === 'go';
  const line = (cls, ...text) => { const n = `${id}_${lines.length}`; lines.push(n); return h('small', { id: n, class: cls }, ...text); };
  // Some sun goes without saying beside Strong sun, whose words it has then (as This trip calls for leaves its chip out).
  const said = r.hits.filter(k => !(k === 'uv' && r.hits.includes('sun')));
  const why = !going ? [] : said.map(k => { const info = R.condInfo(doc(), k); return info ? [h('span', { 'aria-hidden': 'true' }, info.icon), ' ', whyMap[k] || info.name] : null; }).filter(Boolean);
  const under = [
    r.gone ? line(null, 'Not coming back') : null,
    r.note ? line(null, r.note) : null,
    why.length ? line('why', why.flatMap((w, i) => (i ? [' · ', ...w] : w))) : null,
    going && r.capped ? line('why', `${cap(perDay(r.daily))} a day, up to ${R.laundry(doc()) * r.daily}: laundry after that`) : null,
    going && r.nowash ? line('why', `${cap(perDay(r.daily))} a day, every day: no laundry there`) : null,
    // Ticked for fewer (on another phone, before the trip got longer here): how many went in, and how many now.
    going && r.short ? line('why', `${r.short} packed, ${r.qty} now`) : null,
    // Due: by a day still to come, in the color of the reasons; today, or late, in red.
    going && r.due ? line(r.due > today() ? 'why' : 'due', dueWords(r.due)) : null,
    going && r.packedOnly ? line('why', 'Packed, though the trip no longer calls for it') : null,
    going && r.added ? line('why', 'Added for this trip') : null,
    r.moved && !r.last ? line('why', 'In this bag for this trip') : null,
    // Packed last: the bag it goes in, which isn't the group it's in.
    r.last ? line('why', `Goes in ${theBag(r.goes)}`) : null,
    going && r.extra ? line('why', 'Just for this trip') : null,
    r.deleted ? line('why', 'No longer on your list') : null,
  ];
  const pop = r.done && popping(r.key);
  const tick = h('button', { type: 'button', class: 'tick', role: 'checkbox', 'aria-checked': String(r.done), 'data-key': r.key, 'aria-label': r.qty > 1 ? `${r.name}, ${r.qty}` : r.name, 'aria-describedby': lines.join(' ') || null },
    h('span', { class: 'box', html: ICONS.check, style: pop ? { animationDelay: `${Math.round(popAt - performance.now())}ms` } : null }),
    h('span', { class: 'what' },
      h('span', { class: 'name' }, r.name, r.qty > 1 ? h('span', { class: 'qty' }, ' ×' + r.qty) : null),
      under));
  return h('li', { class: 'row' + (r.done ? ' done' : '') + (pop ? ' just' : '') + (r.gone ? ' gone' : '') }, onTap(tick, toggle),
    // Going, something deleted from My list since (a trip that's over keeps what was ticked) has nothing to change.
    (jobs && mode === 'back') || (r.deleted && mode === 'go') ? null : h('button', { type: 'button', class: 'icon-btn more', 'data-key': 'more:' + r.key, 'aria-label': `More for ${r.name}`, html: ICONS.more, onclick: () => itemSheet(t, r, mode, jobs) }));
}

function leftOff(t, left, leftBags, mode) {
  const open = printing || store.isOpen(t.id + ':left');
  // Packed, brought or put back: it says where on the list it went, since that's usually off screen.
  const put = (id, skipped, name) => {
    const was = t.marks?.['x:' + id]?.v;
    apply(d => M.mark(d, t.id, 'x:' + id, skipped ? 0 : 'add'));
    saidWhere(t, id, name, mode, () => apply(d => M.mark(d, t.id, 'x:' + id, was || 0)));
  };
  return h('section', { class: 'left' },
    // The heading holds the button, so it's found among the headings.
    h('h2', { class: 'left-title' }, h('button', { type: 'button', class: 'left-head', 'data-key': 'left', 'aria-expanded': String(open), onclick: e => {
      // Shown or hidden at once, as the button says, and the list drawn after; a second tap goes by what's shown now.
      const b = e.currentTarget, now = !store.isOpen(t.id + ':left');
      store.setOpen(t.id + ':left', now);
      b.setAttribute('aria-expanded', String(now));
      b.querySelector(':scope > .small').textContent = now ? 'Hide' : 'Show';
      drawAfterPaint();
    } },
      `Left off this trip (${left.length + leftBags.length})`,
      h('span', { class: 'muted small', 'aria-hidden': 'true' }, open ? 'Hide' : 'Show'))),
    // What it is, open or not: not things forgotten, but what this trip doesn't call for (or what was left off).
    h('p', { class: 'muted small under-head' }, `On your list, but not what this trip calls for${[...left, ...leftBags].some(l => l.skipped) ? ', or that you left off' : ''}: each says why. Pack any of them anyway.`),
    open ? h('ul', { class: 'rows' },
      leftBags.map(l => h('li', { class: 'row left-row' },
        h('div', { class: 'what' },
          h('span', { class: 'name' }, `${l.bag.icon} ${l.bag.name}`),
          // Partly on the list already: "2 more things".
          h('small', {}, `${plural(l.count, l.more ? 'more thing' : l.bag.kind === 'bag' ? 'thing' : 'job', l.more ? 'more things' : undefined)} · ${l.why}`)),
        // Each button says what it's for: "Bring it, the Work bag".
        h('button', { type: 'button', class: 'btn small', 'data-key': 'x:' + l.bag.id, 'aria-label': `${l.skipped ? 'Put back' : 'Bring it'}, ${theBag(l.bag)}`, onclick: () => put(l.bag.id, l.skipped, l.bag.name) }, l.skipped ? 'Put back' : 'Bring it'))),
      left.map(l => {
        // A job shows its list's icon, and is brought rather than packed.
        const list = doc().bags[l.item.bag], job = list && list.kind !== 'bag', label = l.skipped ? 'Put back' : job ? 'Bring it' : 'Pack it';
        return h('li', { class: 'row left-row' },
          h('div', { class: 'what' }, h('span', { class: 'name' }, job ? `${list.icon} ${l.item.name}` : l.item.name), h('small', {}, l.why)),
          h('button', { type: 'button', class: 'btn small', 'data-key': 'x:' + l.item.id, 'aria-label': `${label}, ${l.item.name}`, onclick: () => put(l.item.id, l.skipped, l.item.name) }, label));
      })) : null);
}

// ---------- sheets for a trip ----------

function itemSheet(t, r, mode, jobs) {
  const id = r.id;
  const pick = t.marks?.['x:' + id]?.v;
  // The bag it was in when the sheet opened, and the one arrow keys have moved it to since.
  const was = t.marks?.['b:' + id]?.v;
  let movedTo = null;
  const goesIn = to => toast(`${r.name} goes in ${theBag(to)} this trip.`, { label: 'Undo', run: () => apply(d => M.mark(d, t.id, 'b:' + id, was || 0)) });
  sheet(r.name, close => {
    // Each button here says what it did, so a move made with the keys first goes unsaid.
    const done = () => { movedTo = null; close(); };
    if (mode === 'back') {
      const gone = t.marks?.[r.key]?.v === 2;
      return [
        h('p', { class: 'muted' }, 'Used up, given away, or staying on purpose? Count it as done.'),
        h('div', { class: 'stack' },
          h('button', { type: 'button', class: 'btn', onclick: () => {
            done();
            const was = doc().trips[t.id]?.marks?.[r.key]?.v || 0;
            store.apply(d => M.mark(d, t.id, r.key, gone ? 0 : 2));
            // Before the redraw, so when it's the last thing, all back in the bags is said instead, with this Undo.
            toast(gone ? `${r.name} is coming back after all.` : `${r.name}: not coming back.`, { label: 'Undo', run: () => apply(d => M.mark(d, t.id, r.key, was)) });
            render();
          } }, gone ? 'It’s coming back after all' : 'Not bringing it back'))];
    }
    const cur = t.marks?.['b:' + id]?.v || (r.extra ? t.extras[id].bag : doc().items[id]?.bag);
    // Packed last this trip, or with the rest: picked for this trip, unless it's what My list says anyway.
    const lastNow = R.packedLast(doc(), t, id), byList = !r.extra && !!doc().items[id]?.last?.v;
    const packLast = () => {
      done();
      const was = t.marks?.['l:' + id]?.v ?? null, b = doc().bags[cur];
      apply(d => M.mark(d, t.id, 'l:' + id, !lastNow === byList ? null : !lastNow));
      toast(lastNow ? `${r.name} is back in ${b ? theBag(b) : 'its bag'}.` : `${r.name} waits for the morning, with the last things out the door.`,
        { label: 'Undo', run: () => apply(d => M.mark(d, t.id, 'l:' + id, was)) });
    };
    // The bags coming on this trip, and the one it's in.
    const on = R.conditions(doc(), t).on;
    const bagsList = M.bags(doc()).filter(b => b.kind === 'bag' && (b.id === cur || R.bagComing(t, b, on)));
    // Arrow keys and letters change a closed picker's bag without opening it (Chrome on Windows and Linux, screen
    // readers), a bag a key. A change that follows a key moves it and says so here, and the sheet stays open to look
    // further; Enter or Escape closes it, and the toast says where it went. A change from the picker itself closes it.
    let keyed = false, picker = null;
    const moved = h('p', { class: 'small moved', role: 'status' });
    // Put on My list, it goes in the bag the picker shows: the one it's in, or the first one coming, when that's
    // been deleted (a thing put in a deleted bag would bring it back) or isn't offered.
    const listBag = () => (picker?.value && doc().bags[picker.value] ? picker.value : bagsList.some(b => b.id === cur) ? cur : bagsList[0]?.id);
    return [
      h('div', { class: 'stack' },
        r.extra
          ? h('button', { type: 'button', class: 'btn', onclick: () => { done(); apply(d => M.removeExtra(d, t.id, id)); toast(`${r.name} is off this trip.`, { label: 'Undo', run: () => apply(d => M.putExtra(d, t.id, { id: `${id}`, name: r.name, bag: cur })) }); } }, 'Take it off this trip')
          : h('button', { type: 'button', class: 'btn', onclick: () => { done(); apply(d => M.mark(d, t.id, 'x:' + id, 'skip')); toast(`${r.name} is off this trip.`, { label: 'Undo', run: () => apply(d => M.mark(d, t.id, 'x:' + id, pick || 0)) }); } }, 'Leave it off this trip'),
        jobs ? null : h('button', { type: 'button', class: 'btn', onclick: packLast }, lastNow ? 'Pack it with the rest' : 'Pack it last'),
        // Sunscreen, an adapter: bought on arrival rather than packed. A tick goes with it, as it's no longer packed:
        // kept, it would put the thing on Coming home, and back unticked if it's packed after all. Undo puts back both.
        jobs ? null : h('button', { type: 'button', class: 'btn', onclick: () => {
          done();
          const ticked = doc().trips[t.id]?.marks?.['p:' + id]?.v === 1;
          apply(d => { const n = M.mark(d, t.id, 'x:' + id, 'buy'); return ticked ? M.mark(n, t.id, 'p:' + id, 0) : n; });
          toast(`${r.name} is under To buy there, at the foot of the list.`, { label: 'Undo', run: () => apply(d => { const n = M.mark(d, t.id, 'x:' + id, pick || 0); return ticked ? M.mark(n, t.id, 'p:' + id, 1) : n; }) });
        } }, 'Buy it there'),
        jobs ? null : h('label', { class: 'field' }, h('span', {}, 'Which bag, this trip'),
          picker = h('select', {
            onpointerdown: () => { keyed = false; },
            onkeydown: e => {
              if (e.key === 'Enter') { e.preventDefault(); close(); return; }
              if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key.length === 1 || /^(Arrow|Home$|End$|Page)/.test(e.key))) keyed = true;
            },
            onchange: e => {
              const to = doc().bags[e.target.value];
              if (keyed) {
                movedTo = to;
                store.apply(d => M.mark(d, t.id, 'b:' + id, to.id));
                render();
                moved.textContent = `${r.name} goes in ${theBag(to)} this trip.`;
                return;
              }
              done();
              apply(d => M.mark(d, t.id, 'b:' + id, to.id));
              goesIn(to);
            } },
            bagsList.map(b => h('option', { value: b.id, selected: b.id === cur }, `${b.icon} ${b.name}`)))),
        jobs ? null : moved,
        r.extra ? (listBag() ? h('button', { type: 'button', class: 'btn', onclick: () => { const bag = listBag(); done(); toList(t, r, bag); } }, 'Add it to my list for every trip') : null)
          : h('button', { type: 'button', class: 'btn', onclick: () => { done(); itemEditor(doc().items[id], { trip: t.id }); } }, 'Change it in My list')),
      // Where each choice puts it, as the bag's sheet says. Something just for this trip is taken off rather than left off.
      h('p', { class: 'muted small' }, jobs ? 'Left off, it waits under “Left off this trip” and stays on your list for other trips.'
        : `Each is for this trip only. ${cap([r.extra ? '' : 'left off, it waits under “Left off this trip”', 'packed last, it’s with the last things out the door', 'bought there, it’s under “To buy there”'].filter(Boolean).join('; '))}.`),
    ];
  }, { done: () => { if (movedTo && movedTo.id !== (was || (r.extra ? t.extras[id].bag : doc().items[id]?.bag))) goesIn(movedTo); } });
}

// Something added just for this trip goes on the list for every trip (rules.js toListDoc). It becomes a new thing, so
// its tick, its bag this trip and Pack it last go with it, and it stays on this trip even when its bag or the first
// guess at its conditions says no (a travel umbrella on a dry trip). A tick on one goes only if it now comes one a
// day, and only before the trip, as applyCounting does: on a trip under way, it's what Coming home lists.
function toList(t, r, bag) {
  const nid = M.newId('i'), g = guessHere(r.name);
  apply(d => R.toListDoc(d, t.id, r.id, { nid, bag, guess: g, under: t.start < today() }));
  const when = R.whenWords(doc(), g.when);
  toast(when || g.per ? `${r.name} is on your list now, ${g.per ? 'one for each day' : `only ${when}`}. Tap it in My list to change that.` : `${r.name} is on your list for every trip now.`);
}

function bagSheet(t, g, mode) {
  const b = g.bag, keys = g.rows.map(r => r.key);
  const all = g.rows.every(r => r.done);
  sheet(pic(b.icon, b.name), close => [
    h('div', { class: 'stack' },
      h('button', { type: 'button', class: 'btn', onclick: () => {
        close();
        // Undo puts back each tick as it was, with how many it stood for (going, its count).
        const marks = doc().trips[t.id]?.marks || {}, was = Object.fromEntries(g.rows.flatMap(r => [r.key, ...(mode === 'go' && R.counted(r) ? ['q:' + r.id] : [])]).map(k => [k, marks[k]]));
        const n = keys.length, one = g.rows[0].name;
        store.apply(d => (all ? M.markAll(d, t.id, keys, 0) : g.rows.reduce((next, r) => R.tick(next, t.id, r), d)));
        // Before the redraw, so finishing the whole trip says that instead.
        toast(all ? `Everything in ${theBag(b)} is unticked.`
          : b.kind !== 'bag' ? (n === 1 ? `${one} is done.` : `All ${n} jobs in ${b.name} are done.`)
          : n === 1 ? `${one} is ${mode === 'go' ? 'packed' : 'back in'}.` : `All ${n} in ${theBag(b)} are ${mode === 'go' ? 'packed' : 'back in'}.`,
        { label: 'Undo', run: () => apply(d => M.marksBack(d, t.id, was)) });
        render();
      } },
        all ? 'Untick everything in it' : b.kind === 'bag' ? (mode === 'go' ? 'It’s all packed already' : 'It’s all back in') : 'They’re all done already'),
      b.kind === 'bag' && mode === 'go' ? h('button', { type: 'button', class: 'btn', onclick: () => { close(); extraSheet(t, b.id); } }, 'Add something to this bag') : null,
      // The whole bag last this trip, or with the rest: picked for this trip, unless it's what My list says anyway.
      b.kind === 'bag' && mode === 'go' ? h('button', { type: 'button', class: 'btn', onclick: () => {
        close();
        const lastNow = R.bagLast(doc(), t, b.id), byList = !!doc().bags[b.id]?.last?.v, was = t.marks?.['l:' + b.id]?.v ?? null;
        apply(d => M.mark(d, t.id, 'l:' + b.id, !lastNow === byList ? null : !lastNow));
        toast(lastNow ? `${cap(theBag(b))} is packed with the rest.` : `${cap(theBag(b))} waits for the morning, after the other bags.`,
          { label: 'Undo', run: () => apply(d => M.mark(d, t.id, 'l:' + b.id, was)) });
      } }, R.bagLast(doc(), t, b.id) ? 'Pack it with the rest this trip' : 'Pack it last this trip') : null,
      h('button', { type: 'button', class: 'btn', onclick: () => {
        close();
        const was = t.marks?.['x:' + b.id]?.v;
        apply(d => M.mark(d, t.id, 'x:' + b.id, 'skip'));
        toast(`${b.name} is off this trip.`, { label: 'Undo', run: () => apply(d => M.mark(d, t.id, 'x:' + b.id, was || 0)) });
      } }, b.kind === 'bag' ? 'Leave this bag off this trip' : 'Skip these jobs this trip'),
      h('button', { type: 'button', class: 'btn', onclick: () => { close(); bagEditor(b, { trip: t.id }); } }, 'Change it in My list')),
    h('p', { class: 'muted small' }, b.kind === 'bag'
      ? `Left off, it waits under “Left off this trip” in case you change your mind. Its things stay on your list for other trips.${mode === 'go' ? ' Packed last, it comes after the other bags, for the morning.' : ''}`
      : 'Skipped, they wait under “Left off this trip” and stay on your list for other trips.'),
  ]);
}

// Something for this trip, in the bag it was asked for from (a bag's ⋯), or else the bag picked last time.
let lastBag = '';
// Coming home (home: true), it's something got on the trip: it goes in the bags now, so it counts as packed going,
// which puts it on the list coming home. (When nothing was ticked going, coming home lists everything anyway, and
// a tick going would hide all the rest.)
function extraSheet(t, bagId, { home = false } = {}) {
  // The bags coming on this trip, and the one it was asked for from; every bag, should all of them be left off.
  const all = M.bags(doc()).filter(b => b.kind === 'bag'), on = R.conditions(doc(), t).on;
  const coming = all.filter(b => b.id === bagId || R.bagComing(t, b, on));
  const bagsList = coming.length ? coming : all;
  const first = [bagId, lastBag].find(id => bagsList.some(b => b.id === id)) || bagsList[0]?.id;
  let name, bag, keep;
  sheet(home ? 'Bring something home' : 'Add something', close => {
    const save = () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      close();
      lastBag = bag.value;
      if (keep?.checked) {
        const g = guessHere(n);
        const id = M.newId('i');
        // On this trip whatever its conditions or its bag say, since it was asked for here.
        store.apply(d => { const next = M.putItem(d, { id, name: n, bag: bag.value, ...g }); return R.onGoing(next, next.trips[t.id], id) ? next : M.mark(next, t.id, 'x:' + id, 'add'); });
        toast(`${n} is on your list now.`);
      } else {
        const id = M.newId('e'), b = doc().bags[bag.value];
        const ticked = home && Object.entries(doc().trips[t.id]?.marks || {}).some(([k, m]) => k.startsWith('p:') && m.v === 1);
        store.apply(d => { const next = M.putExtra(d, t.id, { id, name: n, bag: b.id }); return ticked ? M.mark(next, t.id, 'p:' + id, 1) : next; });
        toast(`${n} is in ${theBag(b)}, ${home ? 'to bring home' : 'just for this trip'}.`, { label: 'Undo', run: () => apply(d => { const next = M.removeExtra(d, t.id, id); return ticked ? M.mark(next, t.id, 'p:' + id, 0) : next; }) });
      }
      render();
    };
    return [
      h('label', { class: 'field' }, h('span', {}, 'What is it?'), name = h('input', { type: 'text', autofocus: true, maxlength: 80, placeholder: home ? 'Something you got there' : 'A gift for the hosts', autocomplete: 'off' })),
      h('label', { class: 'field' }, h('span', {}, 'Which bag?'), bag = h('select', {}, bagsList.map(b => h('option', { value: b.id, selected: b.id === first }, `${b.icon} ${b.name}`)))),
      home ? null : h('label', { class: 'check' }, keep = h('input', { type: 'checkbox' }), h('span', {}, 'Put it on my list for every trip')),
      h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'btn primary', onclick: save }, 'Add it')),
    ];
  });
}

// What the trip calls for: the occasions, how you're getting there, and the weather and place by hand. Opened from
// a chip, at that one's row (at: its key), with the focus on its choice.
function condSheet(id, at = '') {
  watchChange(id, { held: true });
  const draw = () => {
    const t = doc().trips[id];
    const c = R.conditions(doc(), t);
    sheet('What this trip calls for', () => [
      h('h3', { id: 'condTags' }, 'What’s on'),
      h('div', { class: 'chips pick', role: 'group', 'aria-labelledby': 'condTags' }, M.tags(doc()).map(g => {
        const on = !!t.set?.[g.id]?.v;
        return h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'data-key': 'tag:' + g.id, 'data-k': g.id, 'aria-pressed': String(on), onclick: () => { store.apply(d => M.setCond(d, id, g.id, on ? null : true)); draw(); drawAfterPaint(); } }, pic(g.icon, g.name));
      })),
      h('p', { class: 'brings muted small' }, brings(new Set(M.tags(doc()).filter(g => t.set?.[g.id]?.v).map(g => g.id)))),
      h('h3', { id: 'condTravel' }, 'Getting there'),
      // Picked as the way there, it's no longer one as well.
      h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'condTravel' }, M.TRAVEL.map(k => {
        const info = R.CONDITIONS.find(x => x.k === k);
        return h('button', { type: 'button', 'data-key': 'travel:' + k, 'data-k': k, 'aria-pressed': String(t.travel === k), onclick: () => { store.apply(d => { const n = M.putTrip(d, { id, travel: k }); return n.trips[id].set?.[k]?.v ? M.setCond(n, id, k, null) : n; }); draw(); drawAfterPaint(); } }, pic(info.icon, info.name));
      })),
      alsoChips(t.travel, k => t.set?.[k]?.v === true, k => { store.apply(d => M.setCond(d, id, k, t.set?.[k]?.v === true ? null : true)); draw(); drawAfterPaint(); }, 'condAlso'),
      h('h3', {}, 'Place and weather'),
      h('p', { class: 'muted small' }, 'Auto follows the place and the forecast. Yes or No sets it for this trip only.'),
      h('ul', { class: 'auto-list' }, R.AUTO_KEYS.map(k => {
        const info = R.condInfo(doc(), k), set = t.set?.[k]?.v;
        const state = set === true ? 'on' : set === false ? 'off' : 'auto';
        // Abroad and plugs come from the place's country: a place typed in without a lookup has none.
        // On a trip with stops, which places weren't.
        const notLooked = R.legs(t).filter(l => l.place && !l.place.cc).map(l => l.place.name);
        const unknown = (k === 'abroad' || k === 'plug') && R.legs(t).length > 1 ? (notLooked.length ? `, ${andList(notLooked)} ${notLooked.length > 1 ? 'weren’t' : 'wasn’t'} looked up` : '')
          : (k === 'abroad' || k === 'plug') && !t.place?.cc ? (!t.place ? ', no place for this trip' : t.place.lat === undefined ? ', the place wasn’t looked up' : '') : '';
        const autoText = c.auto[k] === undefined ? 'unknown' + unknown : c.auto[k] ? 'yes' : 'no';
        const pickState = s => { store.apply(d => M.setCond(d, id, k, s === 'auto' ? null : s === 'on')); draw(); drawAfterPaint(); };
        return h('li', { 'data-k': k },
          h('span', { class: 'auto-name' }, h('span', { 'aria-hidden': 'true' }, info.icon), ' ', h('b', {}, info.name),
            h('small', { id: 'auto-' + k }, `Automatic: ${autoText}${c.auto[k] && c.why[k] ? ` · ${c.why[k]}` : c.auto[k] === false && c.no[k] ? ` · ${c.no[k]}` : ''}`)),
          h('div', { class: 'seg tiny', role: 'group', 'aria-label': info.name, 'aria-describedby': 'auto-' + k },
            ['auto', 'on', 'off'].map(s => h('button', { type: 'button', 'data-key': `cond:${k}:${s}`, 'aria-pressed': String(state === s), onclick: () => pickState(s) }, s === 'auto' ? 'Auto' : s === 'on' ? 'Yes' : 'No'))));
      })),
      h('p', { class: 'small' }, h('a', { href: '#/list', onclick: closeSheet }, 'Change the occasions in My list')),
    ], { wide: true, done: () => sayChange({ now: true }) });
  };
  draw();
  const dlg = document.getElementById('sheet'), row = at && dlg.querySelector(`[data-k="${CSS.escape(at)}"]`);
  if (!row) return;
  (row.matches('button') ? row : row.querySelector('[aria-pressed="true"]'))?.focus({ preventScroll: true });
  const r = row.getBoundingClientRect(), box = dlg.getBoundingClientRect();
  dlg.scrollTop += r.top - box.top - (box.height - r.height) / 2;
}

// ---------- planning or changing a trip ----------

// Also: the other ways of getting there, to pick as well as the trip's own (a rental car on a flying trip, the drive to
// the airport), under Getting there: "Also: 🚗 Driving 🚆 Train". has(k): whether it's picked; flip(k, button): tapped.
// label: its words' id, the sheet's its own, as a closed sheet keeps what it showed while the form is on the page.
function alsoChips(travel, has, flip, label = 'alsoLabel') {
  return h('div', { class: 'also', role: 'group', 'aria-labelledby': label },
    h('span', { class: 'small muted', id: label }, 'Also:'),
    M.TRAVEL.filter(k => k !== travel).map(k => {
      const info = R.CONDITIONS.find(x => x.k === k);
      return h('button', { type: 'button', class: 'chip' + (has(k) ? ' on' : ''), 'data-key': 'also:' + k, 'data-k': 'also:' + k, 'aria-pressed': String(has(k)), onclick: e => flip(k, e.currentTarget) }, pic(info.icon, info.name));
    }));
}

const NO_PLACES = 'No places by that name.';

// A box to find a place in: what's typed is looked up, and the places found come under it to pick from. Picked, the
// place shows instead, with a way to pick another. fd keeps what's typed and found through a redraw (typed, results,
// q: what the search last answered for, searchErr), and a search that answers after a redraw shows on the box
// that's on the page then (fd.draw).
//   o: { id, help: the id of the line under it, another: the name of its Pick another place button, get(): the
//        place picked, pick(place), asked(): whether a tap on Make my list has asked something, recent: places to
//        pick with one tap while nothing's typed (the latest trips') }
function placeBox(fd, o) {
  const where = h('div', { class: 'where-field' });
  const recent = h('div', { class: 'recent' }, h('span', { class: 'small muted', id: o.id + '-recent' }, 'Recent:'),
    h('ul', { class: 'chips', 'aria-labelledby': o.id + '-recent' }, (o.recent || []).map(p => h('li', {},
      h('button', { type: 'button', class: 'chip', 'data-key': `recent:${o.id}:${p.lat ?? ''},${p.lon ?? ''}:${p.name}`, onclick: () => choose(p) }, W.placeLabel(p))))));
  const input = h('input', { type: 'search', id: o.id, value: fd.typed || '', placeholder: 'A city or town', autocomplete: 'off', enterkeyhint: 'search', 'aria-describedby': o.help || null });
  // A plain list of buttons, and a line under the box that says what the search found, which a screen reader reads out.
  const list = h('ul', { class: 'results', 'aria-label': 'Places' });
  const status = h('p', { class: 'where-status small', role: 'status' });
  const draw = () => {
    const place = o.get();
    if (place) {
      where.replaceChildren(h('div', { class: 'picked' },
        h('span', {}, h('b', {}, place.name), ' ', h('span', { class: 'muted' }, [place.admin, place.country].filter(Boolean).join(', '))),
        h('button', { type: 'button', class: 'icon-btn small', 'aria-label': o.another, html: ICONS.close, onclick: () => { o.pick(null); draw(); input.focus(); } })));
      fd.shown = '';
      return;
    }
    const results = fd.results || [];
    list.replaceChildren(...results.map(r => h('li', {}, h('button', { type: 'button', onclick: () => choose(r) },
      h('b', {}, r.name), ' ', h('span', { class: 'muted' }, [r.admin, r.country].filter(Boolean).join(', '))))));
    const typed = input.value.trim();
    recent.hidden = !!input.value || !o.recent?.length;
    const failed = fd.searchErr && typed && fd.searchErr !== NO_PLACES;
    status.className = 'where-status small ' + (failed ? 'err' : 'muted');
    status.textContent = !typed ? '' : failed && single ? 'This copy can’t reach the weather service. Use what you typed and set the weather and abroad by hand, or open carry-on.junkdrawer.works for the forecast.'
      : fd.searchErr || (results.length ? plural(results.length, 'place') : '');
    // Last, once the search has answered for what's typed, the way through without a lookup: offline, or for a place
    // the search doesn't know. (Not before, so it isn't where the first place lands when the places come.)
    const asIs = typed && ((typed.length > 1 && fd.q === input.value) || o.asked());
    if (asIs) list.append(h('li', {}, h('button', { type: 'button', onclick: () => choose({ name: input.value.trim(), admin: '', country: '', cc: '' }) }, `Use “${typed}” without looking it up`)));
    // Put back only when coming back from a picked place: taking the box out of the page, even to put it straight
    // back, takes the cursor out of it.
    if (input.parentNode !== where) where.replaceChildren(input, recent, status, list);
    // On a phone the browser scrolls the box being typed in just above the keyboard, which leaves the places found
    // under it behind the keyboard (a stop's box is low on the form). So when what's listed changes (places come, or
    // the way through without a lookup), the page goes up to show them, as far as keeps the box under the top bar.
    const shown = results.map(r => [r.name, r.admin, r.country].join('|')).join('\n') + (asIs ? '\n(as typed)' : '');
    if (shown !== fd.shown) {
      fd.shown = shown;
      if (shown && document.activeElement === input) {
        const vv = window.visualViewport, bottom = vv ? vv.height + vv.offsetTop : innerHeight;
        const over = list.getBoundingClientRect().bottom - bottom + 8;
        const room = input.getBoundingClientRect().top - (document.querySelector('.bar')?.offsetHeight || 0) - 8;
        if (over > 0 && room > 0) window.scrollBy(0, Math.min(over, room));
      }
    }
  };
  const choose = r => { o.pick(r); fd.results = []; draw(); };
  fd.draw = draw;
  fd.choose = choose;
  // Enter while the search last answered for something else waits for the new places.
  const search = q => {
    clearTimeout(fd.timer);
    if (fd.ctl) fd.ctl.abort();
    const ctl = fd.ctl = new AbortController();
    W.searchPlaces(q, { signal: ctl.signal }).then(r => {
      fd.results = r; fd.q = q; fd.searchErr = q.trim().length > 1 && !r.length ? NO_PLACES : '';
      if (fd.enter && r.length) fd.choose(r[0]); else fd.draw();
      fd.enter = false;
    }, e => { if (e.name !== 'AbortError') { fd.enter = false; fd.results = []; fd.q = q; fd.searchErr = e.message; fd.draw(); } });
  };
  input.addEventListener('input', () => {
    fd.typed = input.value;
    fd.enter = false;
    clearTimeout(fd.timer);
    if (fd.ctl) fd.ctl.abort();
    const q = input.value;
    // Too short to look up: nothing to show.
    if (q.trim().length < 2) Object.assign(fd, { results: [], searchErr: '', q });
    else fd.timer = setTimeout(() => search(q), 300);
    draw();
  });
  // Enter picks the first place.
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (fd.q === input.value) { if (fd.results?.length) choose(fd.results[0]); } else if (input.value.trim().length > 1) { fd.enter = true; search(input.value); }
  });
  draw();
  return where;
}

// Under the occasions picked for a trip, what each brings, in a line: "Work brings the Work bag. Swimming brings
// Sunscreen, Swimsuit and Sandals.", and what My list's Buy it there when… buys there for it: "Long stay: Shampoo and
// Toothpaste are bought there." One that does neither yet says so, and where to change that. With none picked, what
// they're for, and that there needn't be any ('' when there are none to pick). self: those Plan a trip picked by
// themselves on a long trip, each saying so first: "Long stay: on for trips of 14 nights or more."
function brings(picked, self = new Set()) {
  const said = [], none = [], on = M.tags(doc()).filter(g => picked.has(g.id));
  if (!on.length) return M.tags(doc()).length ? 'Occasions, if any: pick what you’ll be doing, and the things for it come along.' : '';
  const few = names => (names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : andList(names));
  for (const g of on) {
    // Picked by itself, on a long trip: why.
    if (self.has(g.id)) said.push(`${g.name}: on for trips of ${plural(g.nights.v, 'night')} or more.`);
    const names = R.occasionThings(doc(), g.id).comes.map(x => (x.bag ? theBag(x.bag) : x.item.name));
    const bought = M.items(doc()).filter(x => doc().bags[x.bag]?.kind === 'bag' && x.buy?.v?.includes(g.id)).map(x => x.name);
    if (names.length) said.push(`${g.name} brings ${few(names)}.`);
    if (bought.length) said.push(`${g.name}: ${few(bought)} ${bought.length === 1 ? 'is' : 'are'} bought there.`);
    if (!names.length && !bought.length) none.push(g.name);
  }
  const or = none.length > 1 ? `${none.slice(0, -1).join(', ')} or ${none.at(-1)}` : none[0];
  if (none.length) said.push(`Nothing comes only for ${or} yet. Mark things for ${none.length > 1 ? 'them' : 'it'} in My list.`);
  return said.join(' ');
}

// Until home is set, what's abroad goes by a guess at it from the browser's languages: the trip form says so under
// Where to?, and Change picks home there and then, as Settings does. Once it's set, the line goes.
function homeGuess(dr) {
  if (M.pref(doc(), 'home', '')) return null;
  const cc = R.home(doc());
  if (!dr.homeOpen) {
    return h('p', { class: 'home-guess small muted' }, `Home: ${countryName(cc)} (a guess) · `,
      h('button', { type: 'button', class: 'linkish', 'data-key': 'home-guess', onclick: () => { dr.homeOpen = true; render(); } }, 'Change'));
  }
  return h('div', { class: 'home-pick' }, h('label', { for: 'homePick', class: 'small' }, 'You live in'),
    homeSelect({ id: 'homePick', 'data-key': 'home-guess' }, cc, to => toast(`Home is ${countryName(to)} now. You can change it in Settings.`), true));
}

function tripForm(t, again = false) {
  const editing = t && !again;
  const key = (editing ? 'edit/' : again ? 'again/' : 'new/') + (t ? t.id : '');
  // Kept through a reload, for this same form: as it was.
  if (draft?.key !== key) draft = readDraft(key);
  if (draft?.key !== key) {
    // The stops as the form opens: the trip's, or going again, the old trip's places, each to have its night again.
    // Those come from Leave once it's picked, as many nights in as last time (after), till one is picked by hand.
    // Editing, each moves with Leave from the night it had (was), till one is picked by hand: see nights().
    const was = t ? M.stops(t).sort((a, b) => a.from.localeCompare(b.from) || a.id.localeCompare(b.id)) : [];
    const stops = was.map((s, i) => (editing ? { key: s.id, id: s.id, place: s.place, from: s.from, was: s.from, moves: true }
      : { key: 'n' + i, id: '', place: s.place, from: '', after: D.nights(t.start, s.from), auto: true }));
    // stops0: what they were, so Save changes only what the form did, and a stop added on another device meanwhile stays.
    // dates0: the trip's days as the form opened, which the stops move from.
    // Going again, Back follows Leave by as many nights as last time (len), till it's picked by hand (endAuto).
    draft = { key, main: {}, err: '', stops, stops0: editing ? stops.map(s => ({ ...s })) : [], n: stops.length, dates0: editing ? [t.start, t.end] : null, ...(again ? { len: D.nights(t.start, t.end), endAuto: true } : {}) };
  }
  const dr = draft;
  // Laundry there: 'auto', 'yes' or 'no'. Going again, as last time.
  const washOf = v => (v === true ? 'yes' : v === false ? 'no' : 'auto');
  const st = {
    place: t?.place || null, start: editing ? t.start : '', end: editing ? t.end : '', travel: t?.travel || 'fly', name: t?.name || '',
    tags: new Set(Object.entries(t?.set || {}).filter(([k, m]) => m.v === true && doc().tags[k]).map(([k]) => k)),
    wash: washOf(t?.set?.[R.WASH]?.v),
    // The other ways of getting there it has as well (Also). Going again, as last time.
    also: new Set(t ? R.alsoBy(t) : []),
  };
  for (const k of Object.keys(st)) if (k in dr) st[k] = dr[k];
  const errBox = h('p', { class: 'err', role: 'alert' }, dr.err);
  const err = msg => { errBox.textContent = dr.err = msg; };
  // Any change to the form answers what the last tap on Make my list asked, and is kept through a reload.
  const changed = () => { if (dr.err) err(''); keepDraft(); };
  const set = (k, v) => { st[k] = dr[k] = v; changed(); };
  const asked = () => !!dr.err;
  const where = placeBox(dr.main, { id: 'where', help: 'whereHelp', another: 'Pick another place', get: () => st.place, pick: p => { set('place', p); addStop.hidden = !p; }, asked, recent: R.recentPlaces(doc()) });
  // The stops after the first place: each a place and the night you get there, which comes after leaving and
  // before coming back.
  const stopsBox = h('div', { class: 'stops' });
  const nightRange = x => { x.min = st.start ? D.add(st.start, 1) : ''; x.max = st.end ? D.add(st.end, -1) : ''; };
  // Editing, when Leave and Back both move later or both earlier (the trip pushed back a week, or a week later and a
  // night longer), the stops move by as many days as Leave did, as going again does: the first place keeps its
  // nights and the last gains or loses any. When only one moves (leaving a day early, staying longer), they move in
  // opposite directions (leaving earlier and back later, or later and sooner), or moving would put a stop outside
  // the new dates (a much shorter trip), they keep their nights: the first place gets or loses the nights at the
  // start and the last place those at the end.
  const movedBy = () => {
    if (!dr.dates0 || !D.isDay(st.start) || !D.isDay(st.end)) return 0;
    const by = D.num(st.start) - D.num(dr.dates0[0]), back = D.num(st.end) - D.num(dr.dates0[1]);
    if (Math.sign(by) !== Math.sign(back)) return 0;
    const inside = s => { const at = D.add(s.was, by); return at > st.start && at < st.end; };
    return dr.stops.every(s => !s.moves || inside(s)) ? by : 0;
  };
  // A stop added on this form (mid) starts halfway between the last place's first night and Back (Leave the 15th, Back
  // the 25th: the 20th), once both are picked and there's a night free between them, and then moves with Leave, as
  // going again's stops do (after), till its night is picked by hand. With no night free (a one-night trip) it waits,
  // empty; and one whose night ends up outside the dates (Back moved sooner) is put halfway again.
  const halfway = s => {
    if (!D.isDay(st.start) || !D.isDay(st.end)) return '';
    const last = dr.stops.filter(x => x !== s && x.from > st.start && x.from < st.end).reduce((a, x) => (x.from > a ? x.from : a), st.start);
    const n = D.nights(last, st.end);
    return n >= 2 ? D.add(last, Math.round(n / 2)) : '';
  };
  const placeNew = () => {
    for (const s of dr.stops) {
      if (!s.mid || (s.from && s.from > st.start && s.from < st.end)) continue;
      s.from = halfway(s);
      s.after = s.from ? D.nights(st.start, s.from) : undefined;
    }
  };
  const nights = () => {
    for (const s of dr.stops) if (s.auto && st.start && s.after !== undefined) s.from = D.add(st.start, s.after);
    const by = movedBy();
    for (const s of dr.stops) if (s.moves) s.from = D.add(s.was, by);
    placeNew();
    for (const s of dr.stops) {
      const x = stopsBox.querySelector('#' + CSS.escape('night-' + s.key));
      if (x) { x.value = s.from; nightRange(x); }
    }
    autoPick();
    keepDraft();
  };
  // Occasions that pick themselves on long trips (Pick it by itself, in an occasion's editor: a long stay on trips of 14
  // nights or more). Each turns on once the dates reach it, and off again if they go back under before it's tapped
  // (dates still being typed, say); tapped on this form, it stays as tapped (tapped). Editing, only dates that reach it
  // from a trip saved shorter turn it on (base: the trip's nights as saved, -1 planning), so a long trip with it off
  // stays off whatever its dates do on the way, a digit at a time on a computer's date box too. longN: the trip's
  // nights as last seen, -1 for no dates. autoOn: the ones it turned on.
  dr.tapped ||= new Set();
  dr.autoOn ||= new Set();
  dr.longN ??= editing ? D.nights(t.start, t.end) : -1;
  const base = editing ? D.nights(t.start, t.end) : -1;
  const tripNights = () => (D.isDay(st.start) && D.isDay(st.end) && st.end >= st.start ? D.nights(st.start, st.end) : -1);
  // The ones it turned on, which the line under the occasions says: "Long stay: on for trips of 14 nights or more." One
  // already on (by hand, or going again as last time) says nothing of the kind.
  const selfPicked = () => new Set(M.tags(doc()).filter(g => g.nights?.v && dr.autoOn.has(g.id) && st.tags.has(g.id) && tripNights() >= g.nights.v).map(g => g.id));
  const autoPick = () => {
    const n = tripNights();
    if (n === dr.longN) return;
    dr.longN = n;
    for (const g of M.tags(doc())) {
      const at = g.nights?.v || 0;
      if (!at || dr.tapped.has(g.id)) continue;
      if (n >= at && base < at && !st.tags.has(g.id)) { st.tags.add(g.id); dr.autoOn.add(g.id); } else if (n < at && dr.autoOn.delete(g.id)) st.tags.delete(g.id);
    }
    set('tags', st.tags);
    for (const b of tagChips.querySelectorAll('[data-k]')) { const on = st.tags.has(b.dataset.k); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    const said = brings(st.tags, selfPicked());
    if (broughtLine.textContent !== said) broughtLine.textContent = said;
  };
  const stopRow = s => {
    const pickNight = e => { s.from = e.target.value; s.auto = s.moves = s.mid = false; changed(); };
    const night = h('input', { type: 'date', id: 'night-' + s.key, value: s.from, oninput: pickNight, onchange: pickNight });
    nightRange(night);
    // Each says which stop it takes off: "Take Porto off".
    const offName = () => `Take ${s.place?.name || 'this stop'} off`;
    const off = h('button', { type: 'button', class: 'btn small quiet', 'aria-label': offName(), onclick: () => {
      clearTimeout(s.timer);
      s.ctl?.abort();
      dr.stops = dr.stops.filter(x => x !== s);
      changed();
      drawStops();
      addStop.focus();
    } }, 'Take this stop off');
    return h('div', { class: 'stop' },
      h('div', { class: 'field' }, h('label', { for: 'where-' + s.key }, 'Then'),
        placeBox(s, { id: 'where-' + s.key, another: 'Pick another place for this stop', get: () => s.place, pick: p => { s.place = p; off.setAttribute('aria-label', offName()); changed(); }, asked })),
      h('div', { class: 'stop-night' },
        h('div', { class: 'field' }, h('label', { for: 'night-' + s.key }, 'First night there'), night), off));
  };
  const addStop = h('button', { type: 'button', class: 'btn small add-stop', hidden: !st.place, onclick: () => {
    const s = { key: 'n' + dr.n++, id: '', place: null, from: '', auto: true, mid: true };
    dr.stops.push(s);
    placeNew();
    changed();
    drawStops();
    stopsBox.querySelector('#' + CSS.escape('where-' + s.key))?.focus();
  } }, h('span', { html: ICONS.plus }), 'Add a stop');
  const drawStops = () => stopsBox.replaceChildren(...dr.stops.map(stopRow), addStop);
  drawStops();
  // A new trip's Back starts as Leave; going again, Back is as many nights after Leave as last time, so a month away
  // stays a month and the stops land inside it, till Back is picked by hand.
  const backFollows = () => {
    if (dr.endAuto && D.isDay(st.start)) { set('end', D.add(st.start, dr.len)); endIn.value = st.end; } else if (!dr.endAuto && (!st.end || st.end < st.start)) { set('end', st.start); endIn.value = st.end; }
  };
  const startIn = h('input', { type: 'date', id: 'start', value: st.start, min: editing ? null : D.add(today(), -30), required: true, oninput: e => { set('start', e.target.value); if (dr.endAuto) backFollows(); nights(); }, onchange: e => { set('start', e.target.value); backFollows(); nights(); } });
  const pickEnd = e => { dr.endAuto = false; set('end', e.target.value); nights(); };
  const endIn = h('input', { type: 'date', id: 'end', value: st.end, required: true, oninput: pickEnd, onchange: pickEnd });
  // The last box on the form, just above the button a phone's keyboard covers: its Enter makes the list, or saves.
  const nameIn = h('input', { type: 'text', id: 'name', value: st.name, maxlength: 60, placeholder: 'Sam’s wedding', autocomplete: 'off', enterkeyhint: 'done', oninput: e => set('name', e.target.value),
    onkeydown: e => { if (e.key === 'Enter' && !e.isComposing && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) { e.preventDefault(); save(); } } });
  // Going again, what was added just for the old trip, to bring again: none picked till tapped.
  const extras = again ? R.lastAdded(doc(), t) : [];
  dr.picked ||= new Set();
  // Also, under Getting there.
  const alsoBox = () => alsoChips(st.travel, k => st.also.has(k), (k, b) => {
    if (!st.also.delete(k)) st.also.add(k);
    set('also', st.also);
    b.classList.toggle('on', st.also.has(k)); b.setAttribute('aria-pressed', String(st.also.has(k)));
  });
  let alsoRow = alsoBox();
  // The occasions, each picked or not with a tap, which it then stays as (autoPick).
  const tagChips = h('div', { class: 'chips pick', role: 'group', 'aria-labelledby': 'whatsOn' }, M.tags(doc()).map(g => {
    const b = h('button', { type: 'button', class: 'chip' + (st.tags.has(g.id) ? ' on' : ''), 'data-key': 'tag:' + g.id, 'data-k': g.id, 'aria-pressed': String(st.tags.has(g.id)), onclick: () => {
      if (st.tags.has(g.id)) st.tags.delete(g.id); else st.tags.add(g.id);
      dr.tapped.add(g.id);
      dr.autoOn.delete(g.id);
      set('tags', st.tags);
      b.classList.toggle('on', st.tags.has(g.id)); b.setAttribute('aria-pressed', String(st.tags.has(g.id)));
      broughtLine.textContent = brings(st.tags, selfPicked());
    } }, pic(g.icon, g.name));
    return b;
  }));
  // What the occasions picked bring, said again as they're picked.
  const broughtLine = h('p', { class: 'brings muted small', role: 'status' }, brings(st.tags, selfPicked()));
  const save = () => {
    st.start = startIn.value; st.end = endIn.value;
    if (!st.place && dr.main.typed?.trim()) { err('Pick a place from the list, or use what you typed.'); dr.main.draw(); return; }
    if (!st.place && dr.stops.length) { err('Where to first? Pick the first place, or take the stops off.'); return; }
    // No place at all is allowed, once it's been said what that leaves out.
    if (!st.place && !dr.placeless && !(editing && !t.place)) { dr.placeless = true; err(`Where to? Without a place there’s no forecast and no passport check. Tap ${editing ? 'Save' : 'Make my list'} again to go without one.`); return; }
    if (!st.start || !st.end) { err('When do you leave, and when are you back?'); return; }
    if (st.end < st.start) { err('You’re back before you leave. Check the dates.'); return; }
    if (D.nights(st.start, st.end) > 90) { err('That’s more than 90 nights. Check the dates.'); return; }
    for (const s of dr.stops) {
      if (!s.place) { err(s.typed?.trim() ? 'Pick a place for the stop from the list, or use what you typed.' : 'Which place is the stop? Pick one, or take the stop off.'); s.draw?.(); return; }
      if (!s.from) { err(`When do you get to ${s.place.name}? Pick the first night there.`); return; }
      if (s.from <= st.start || s.from >= st.end) { err(`${s.place.name}’s first night is outside the trip. Pick a night after you leave and before you’re back.`); return; }
    }
    const twice = dr.stops.find((s, i) => dr.stops.findIndex(x => x.from === s.from) !== i);
    if (twice) { err(`Two stops start the same night. Pick another night for ${twice.place.name}.`); return; }
    const id = editing ? t.id : M.newId('t');
    if (editing) watchChange(id);
    const bring = extras.filter(x => dr.picked.has(x.id));
    const datesMoved = editing && (t.start !== st.start || t.end !== st.end);
    const moved = datesMoved || (editing && (t.place?.lat !== st.place?.lat || t.place?.name !== st.place?.name));
    const before = new Map(dr.stops0.map(s => [s.id, s]));
    const put = dr.stops.filter(s => { const o = s.id && before.get(s.id); return !o || o.from !== s.from || M.canon(o.place) !== M.canon(s.place); });
    const off = [...before.keys()].filter(sid => !dr.stops.some(s => s.id === sid));
    applyCounting(d => {
      let next = M.putTrip(d, { id, place: st.place, start: st.start, end: st.end, travel: st.travel, name: nameIn.value.trim() });
      for (const g of M.tags(d)) {
        const was = !!d.trips[id]?.set?.[g.id]?.v, now = st.tags.has(g.id);
        if (was !== now) next = M.setCond(next, id, g.id, now ? true : null);
      }
      // Laundry there, saved only when it changes, with its own time; No counts things by the day for every day.
      const wash = st.wash === 'yes' ? true : st.wash === 'no' ? false : null;
      if (wash !== (d.trips[id]?.set?.[R.WASH]?.v ?? null)) next = M.setCond(next, id, R.WASH, wash);
      // Also, saved only where it changes; the way there isn't one as well.
      for (const k of M.TRAVEL) {
        const was = d.trips[id]?.set?.[k]?.v === true, now = st.also.has(k) && k !== st.travel;
        if (was !== now) next = M.setCond(next, id, k, now ? true : null);
      }
      if (moved) next = M.clearWx(next, id);
      for (const s of put) next = M.putStop(next, id, { id: s.id || undefined, place: s.place, from: s.from });
      for (const sid of off) next = M.removeStop(next, id, sid);
      // Each stop was looked up for the trip's old days too.
      if (datesMoved) for (const s of M.stops(next.trips[id])) next = M.clearWx(next, id, s.id);
      for (const x of bring) next = M.putExtra(next, id, { name: x.name, bag: x.bag });
      return next;
    });
    draft = null;
    dropDraft();
    // A new trip says what its list picked, once its forecast is in.
    if (!editing) change = { id, made: toastedAt() };
    if (moved || !editing || put.length || off.length) for (const k of Object.keys(wxTried)) if (k === id || k.startsWith(id + ':')) delete wxTried[k];
    // Back to the trip, as if Back was pressed, when that's where Edit was opened from; otherwise the trip takes the
    // form's place, so Back from it doesn't open the form again.
    if (editing && history.state?.from === `#/trip/${id}`) history.back();
    else go(`#/trip/${id}`, { replace: true });
  };
  return [
    h('a', { class: 'crumb', href: editing ? `#/trip/${t.id}` : '#/', onclick: e => { if (editing && history.state?.from === `#/trip/${t.id}`) { e.preventDefault(); history.back(); } } }, h('span', { html: ICONS.back }), editing ? h('span', { class: 'crumb-name' }, title(t)) : 'Trips'),
    h('h1', {}, editing ? 'Edit trip' : again ? `${title(t)} again` : 'Plan a trip'),
    h('section', { class: 'card form' },
      h('div', { class: 'field' }, h('label', { for: 'where' }, 'Where to?'), where,
        h('small', { id: 'whereHelp', class: 'muted' }, 'For the forecast, and to know if it’s abroad.'), homeGuess(dr)),
      stopsBox,
      h('div', { class: 'two' },
        h('div', { class: 'field' }, h('label', { for: 'start' }, 'Leave'), startIn),
        h('div', { class: 'field' }, h('label', { for: 'end' }, 'Back'), endIn)),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Getting there'),
        h('div', { class: 'seg', role: 'group', 'aria-label': 'Getting there' }, M.TRAVEL.map(k => {
          const info = R.CONDITIONS.find(x => x.k === k);
          const b = h('button', { type: 'button', 'aria-pressed': String(st.travel === k), onclick: () => {
            set('travel', k);
            b.parentNode.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
            // The way there is no longer one as well, and Also offers the other two.
            if (st.also.delete(k)) set('also', st.also);
            alsoRow.replaceWith(alsoRow = alsoBox());
          } }, pic(info.icon, info.name));
          return b;
        })),
        alsoRow),
      h('div', { class: 'field' }, h('span', { class: 'label', id: 'whatsOn' }, 'What’s on?'),
        tagChips,
        broughtLine),
      extras.length ? h('div', { class: 'field' }, h('span', { class: 'label', id: 'lastAdded' }, 'Last time you added'),
        h('div', { class: 'chips pick', role: 'group', 'aria-labelledby': 'lastAdded' }, extras.map(x => {
          const bag = doc().bags[x.bag];
          const b = h('button', { type: 'button', class: 'chip' + (dr.picked.has(x.id) ? ' on' : ''), 'aria-pressed': String(dr.picked.has(x.id)), title: `In ${theBag(bag)}`, onclick: () => {
            if (dr.picked.has(x.id)) dr.picked.delete(x.id); else dr.picked.add(x.id);
            changed();
            b.classList.toggle('on', dr.picked.has(x.id)); b.setAttribute('aria-pressed', String(dr.picked.has(x.id)));
          } }, pic(bag.icon, x.name));
          return b;
        })),
        h('small', { class: 'muted' }, 'Just for that trip. Tap any to bring it again.')) : null,
      // Laundry there or not: with none, what comes by the day comes for every day, past the laundry limit.
      h('div', { class: 'field' }, h('span', { class: 'label', id: 'washLabel' }, 'Laundry there'),
        h('div', { class: 'seg', role: 'group', 'aria-labelledby': 'washLabel', 'aria-describedby': 'washHelp' }, [['auto', 'Auto'], ['yes', 'Yes'], ['no', 'No']].map(([k, label]) => {
          const b = h('button', { type: 'button', 'data-key': 'wash:' + k, 'aria-pressed': String(st.wash === k), onclick: () => { set('wash', k); b.parentNode.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); } }, label);
          return b;
        })),
        h('small', { id: 'washHelp', class: 'muted' }, `Auto or Yes: socks and the like stop at ${plural(R.laundry(doc()), 'day')}, for laundry after that, as Settings says. No: for every day of the trip.`)),
      h('div', { class: 'field' }, h('label', { for: 'name' }, 'Name it ', h('span', { class: 'muted' }, '(if you like)')), nameIn),
      errBox,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary big', onclick: save }, editing ? 'Save' : 'Make my list'))),
    // A trip planned again from this one, now or later: Go again, as a past trip has on Trips.
    editing ? h('div', { class: 'again-zone' },
      h('a', { class: 'btn', href: `#/again/${t.id}` }, h('span', { html: ICONS.plus }), 'Plan another like this'),
      h('p', { class: 'muted small' }, 'A new trip with the same place, getting there and occasions, on new dates.')) : null,
    editing ? h('div', { class: 'danger-zone' }, confirmBtn('Delete this trip', 'Tap again to delete it', () => {
      draft = null;
      dropDraft();
      store.apply(d => M.removeTrip(d, t.id));
      // Back past the trip when Edit was opened from it, to wherever that was opened from; with nothing in this
      // visit before the trip, back to it and Trips takes its place. Otherwise Trips takes the form's place.
      const { from, before } = history.state || {}, trip = `#/trip/${t.id}`;
      if (from === trip && before && !before.endsWith('/' + t.id) && !/^#\/(new|edit|again)\b/.test(before)) history.go(-2);
      else if (from === trip) { thenGo = { at: trip, to: '#/' }; history.back(); }
      else go('#/', { replace: true });
      toast(`${title(t)} deleted.`, { label: 'Undo', run: () => apply(d => M.restoreTrip(d, t.id)) });
    })) : null,
  ];
}

// ---------- my list ----------

// "Only when ☔ rain's likely", "Only when 🌡️ it's hot or for 🏊 swimming", "Not when 🚗 you're driving". Only for an
// occasion deleted since: "Only for 💍 wedding (deleted)", as it stays home. One it stayed home for no longer counts.
function condChips(x) {
  const when = R.whenParts(doc(), x.when, withIcon), unless = R.whenParts(doc(), x.unless.filter(k => R.condInfo(doc(), k)), withIcon);
  if (!when.length && !unless.length) return null;
  return h('span', { class: 'conds' },
    when.length ? h('span', {}, 'Only ', when) : null,
    unless.length ? h('span', {}, when.length ? ', not ' : 'Not ', unless) : null);
}

// My list's bags, then its lists of jobs under a heading for each kind (model.js kindOf).
const KINDS = [['bag', 'Bags'], ['leave', 'Before you leave home'], ['back', 'Before you leave the hotel'], ['home', 'When you’re home']];
const kindHead = kind => KINDS.find(([k]) => k === kind)[1];
function listView() {
  const all = M.bags(doc());
  const kinds = KINDS;
  const nodes = [
    h('a', { class: 'crumb', href: '#/' }, h('span', { html: ICONS.back }), 'Trips'),
    h('div', { class: 'page-head' }, h('h1', {}, 'My list')),
    h('p', { class: 'lede muted' }, 'Everything you might pack, by bag. Something with conditions only comes along when a trip calls for it. Tap anything to change it.'),
    M.trips(doc()).length ? null : h('section', { class: 'card ready' },
      h('p', {}, 'Your list is ready. Plan a trip and it picks what this one calls for.'),
      h('a', { class: 'btn primary', href: '#/new' }, h('span', { html: ICONS.plus }), 'Plan a trip')),
    M.items(doc()).length ? findBox() : null,
    jumpRow(kinds.flatMap(([kind]) => all.filter(b => M.kindOf(b) === kind)).map(b => ({ bag: b })), 'list'),
    kinds.map(([kind, label]) => {
      const bs = all.filter(b => M.kindOf(b) === kind), none = kind !== 'bag' && !bs.length;
      // No list of jobs of this kind: the starter's to add, unless one was taken off on purpose.
      if (none && M.jobsTakenOff(doc(), kind)) return null;
      return [
        kind !== 'bag' ? h('h2', { class: 'kind-head', 'data-kind': kind }, label) : null,
        none ? starterJobs(kind) : bs.map(b => listBag(b)),
      ];
    }),
    h('button', { type: 'button', class: 'btn add-extra', 'data-key': 'bag:new', onclick: () => bagEditor(null) }, h('span', { html: ICONS.plus }), 'Add a bag or a list of jobs'),
    h('section', { class: 'card' },
      h('h2', {}, 'Occasions'),
      h('p', { class: 'muted small' }, 'Pick these when you plan a trip. Things can come along only for some of them. Packing for two? Make an occasion for each person and give them their own bag.'),
      h('div', { class: 'chips pick' },
        M.tags(doc()).map(g => h('button', { type: 'button', class: 'chip', 'data-key': 'occ:' + g.id, onclick: () => tagEditor(g) }, pic(g.icon, g.name))),
        h('button', { type: 'button', class: 'chip add', 'data-key': 'occ:new', onclick: () => tagEditor(null) }, '+ Add one'))),
    h('section', { class: 'card' },
      h('h2', {}, 'Share or bring in a list'),
      h('div', { class: 'stack' },
        h('button', { type: 'button', class: 'btn', 'data-key': 'share', onclick: shareSheet }, 'Send my list as a link'),
        h('button', { type: 'button', class: 'btn', 'data-key': 'paste', onclick: () => pasteSheet() }, 'Paste a list'))),
    lately(M.deletedLately(doc()).filter(d => d.kind !== 'trip'), 'deleted:list', 'Deleted in the last 30 days. Each comes back as it was, a bag with what went with it.'),
  ];
  if (!finds()) return nodes;
  // Drawn again while finding (a sync, a thing saved from its sheet): only what's found, as before.
  const found = document.createDocumentFragment();
  found.append(...nodes.flat(Infinity).filter(Boolean));
  showFound(found);
  return [...found.childNodes];
}

// ---------- Find a thing, in My list ----------
// A box near the top of My list: from two letters, only the things and jobs whose name or note has what's typed show,
// under their bags, ignoring case, accents, spaces and marks like E-ZPass's hyphen ("ezpass" or "e z pass" finds it,
// "heat shrink" finds Heat-shrink tubing), a plural finding the one too, with how many there are or that nothing is
// called that. The rest of the page (the row of bags, the boxes to add a thing, the cards
// under the list) waits till the box is cleared, Escape is pressed in it or My list is left. What's typed is for this
// look only: never saved, but kept through a redraw (a sync, a thing saved from its sheet), as the page is drawn
// again with only what's found. Each key typed shows or hides the rows already there, so the box itself stays put
// and a phone's keyboard stays up.
let finding = '';
// Only the letters and digits, without accents or capitals: a hyphen typed as a space, or left out, finds it all the same.
const findable = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const finds = () => findable(finding).length >= 2;
// What's typed, and for a plural the one as well, as a name may have either: "chargers" finds Phone charger as well as
// Chargers out of the wall ("glasses", a glass; "batteries", a battery).
const findWhat = q => [q, q.length > 4 && q.endsWith('ies') ? q.slice(0, -3) + 'y' : q.length > 3 && /(ss|x|z|ch|sh)es$/.test(q) ? q.slice(0, -2) : q.length > 3 && /[^s]s$/.test(q) ? q.slice(0, -1) : ''].filter(Boolean);
function findBox() {
  const input = h('input', { type: 'search', 'data-key': 'find', value: finding, placeholder: 'Find a thing', 'aria-label': 'Find a thing', maxlength: 80, enterkeyhint: 'search', autocomplete: 'off', spellcheck: 'false',
    oninput: () => { finding = input.value; showFound(main); },
    onkeydown: e => { if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = finding = ''; showFound(main); } } });
  return [
    // Enter (a phone's Search key) goes to the first thing found, which puts the keyboard away.
    h('form', { class: 'find', role: 'search', onsubmit: e => { e.preventDefault(); main.querySelector('.bag.edit:not([hidden]) .rows > li:not([hidden]) .edit-row')?.focus(); } }, input),
    h('p', { class: 'muted small find-said', role: 'status' }),
  ];
}
// Shows what's found, in box (the page, or My list being drawn), and says how many: "3 things", "2 things and 1 job",
// 'Nothing called "ezpas" on your list.' With less than two letters, everything.
function showFound(box) {
  const q = findable(finding), on = q.length >= 2, kinds = new Set(), what = findWhat(q);
  let things = 0, jobs = 0;
  for (const bag of box.querySelectorAll('.bag.edit')) {
    let n = 0;
    for (const li of bag.querySelectorAll('.rows > li')) { li.hidden = on && !li.dataset.find.split('\n').some(f => what.some(w => f.includes(w))); if (!li.hidden) n++; }
    bag.hidden = on && !n;
    if (on && n) { kinds.add(bag.dataset.kind); if (bag.classList.contains('jobs')) jobs += n; else things += n; }
  }
  for (const el of box.querySelectorAll('.kind-head')) el.hidden = on && !kinds.has(el.dataset.kind);
  for (const el of box.querySelectorAll('.card, .jump, .jobs-offer, .add-extra, .lately, .bag.edit .add-row')) el.hidden = on;
  const said = box.querySelector('.find-said');
  if (said) said.textContent = !on ? '' : things || jobs ? andList([things ? plural(things, 'thing') : '', jobs ? plural(jobs, 'job') : ''].filter(Boolean)) : `Nothing called “${finding.trim()}” on your list.`;
}

// Deleted lately, at the foot of My list (bags and lists of jobs, things and occasions) and of Trips (trips): what went
// in the last 30 days (model.js deletedLately), each to bring back as it was once the message's Undo has gone. Folded
// till it's opened, as Left off this trip is, open or not on this device.
function lately(list, key, under) {
  if (!list.length) return null;
  const open = store.isOpen(key), t0 = today();
  // "today", "yesterday", "Nov 28"
  const when = at => { const k = D.today(new Date(at)); return k === t0 ? 'today' : k === D.add(t0, -1) ? 'yesterday' : D.short(k); };
  const row = d => {
    const { kind, x } = d, jobs = kind === 'bag' && x.kind !== 'bag', n = d.items?.length || 0;
    const name = kind === 'trip' ? title(x) : x.name;
    const what = kind === 'trip' ? D.span(x.start, x.end, t0.slice(0, 4))
      : kind === 'bag' ? `${jobs ? 'A list of jobs' : 'A bag'}${n ? `, with ${plural(n, jobs ? 'job' : 'thing')}` : ''}`
        : kind === 'tag' ? 'An occasion' : `In ${theBag(doc().bags[x.bag])}`;
    return h('li', { class: 'row left-row' },
      h('div', { class: 'what' },
        h('span', { class: 'name' }, kind === 'bag' || kind === 'tag' ? pic(x.icon, x.name) : name),
        h('small', {}, `${what} · deleted ${when(d.at)}`)),
      h('button', { type: 'button', class: 'btn small', 'data-key': 'back:' + x.id, 'aria-label': `Bring it back, ${name}`, onclick: () => bringBack(d) }, 'Bring it back'));
  };
  return h('section', { class: 'left lately' },
    h('h2', { class: 'left-title' }, h('button', { type: 'button', class: 'left-head', 'data-key': key, 'aria-expanded': String(open), onclick: () => { store.setOpen(key, !store.isOpen(key)); render(); } },
      `Deleted lately (${list.length})`,
      h('span', { class: 'muted small', 'aria-hidden': 'true' }, open ? 'Hide' : 'Show'))),
    h('p', { class: 'muted small under-head' }, under),
    open ? h('ul', { class: 'rows' }, list.map(row)) : null);
}
// Brought back from Deleted lately, as it was: a bag with what went with it, an occasion with what comes for it
// following it again. Undo deletes it again.
function bringBack({ kind, x, items: its = [] }) {
  const name = kind === 'trip' ? title(x) : x.name;
  if (kind === 'trip') apply(d => M.restoreTrip(d, x.id));
  else if (kind === 'bag') apply(d => M.restoreBag(d, x.id, its.map(i => i.id)));
  else if (kind === 'item') apply(d => M.restoreItem(d, x.id));
  else apply(d => M.restoreTag(d, x.id));
  const said = kind === 'bag' && its.length ? `, with ${plural(its.length, x.kind === 'bag' ? 'thing' : 'job')}` : kind === 'item' ? `, in ${theBag(doc().bags[x.bag])}` : '';
  toast(`${name} is back${said}.`, { label: 'Undo', run: () => apply(d => (kind === 'trip' ? M.removeTrip(d, x.id) : kind === 'bag' ? M.removeBag(d, x.id) : kind === 'item' ? M.removeItem(d, x.id) : M.removeTag(d, x.id))) });
}

// Under a heading for jobs with none, the starter list's checklist, to add as if typed: the hotel's is what Coming
// home starts with, and the one for when you're home (starter.js starterHome) comes after the bags. Its jobs are named,
// as a sentence: "Take out the trash, set the thermostat, …".
function starterJobs(kind) {
  const list = kind === 'home' ? starterHome() : starterList(), bag = list.bags.find(b => M.kindOf(b) === kind), jobs = list.items.filter(x => x.bag === bag.id);
  const what = { leave: 'house checklist', back: 'hotel checklist', home: 'home checklist' }[kind];
  const lower = s => (/^\p{Lu}\p{Ll}/u.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
  return h('div', { class: 'jobs-offer' },
    h('button', { type: 'button', class: 'btn small dashed', 'data-key': 'starter-jobs:' + kind, onclick: () => {
      const now = store.apply(d => M.addList(d, { bags: [bag], items: jobs, tags: [] }));
      render();
      const added = M.bags(now).find(b => M.kindOf(b) === kind);
      if (added) main.querySelector(`[data-key="head:${CSS.escape(added.id)}"]`)?.focus();
      toast(`The starter’s ${what} is in: ${plural(jobs.length, 'job')}. Change them like anything on your list.`);
    } }, h('span', { html: ICONS.plus }), `Add the starter’s ${what}`),
    h('p', { class: 'muted small' }, jobs.map((x, i) => (i ? lower(x.name) : x.name)).join(', ') + '.'));
}

function listBag(b) {
  const its = M.items(doc(), b.id);
  let input;
  const addOne = () => {
    const n = input.value.trim();
    if (!n) return;
    const g = b.kind === 'bag' ? guessHere(n) : { when: [], unless: [], per: '' };
    store.apply(d => M.putItem(d, { name: n, bag: b.id, ...g }));
    input.value = '';
    render();
    const again = main.querySelector(`[data-key="add:${b.id}"]`);
    again?.focus();
    // The new thing goes in above the box, pushing it down: it stays in sight, just above a phone's keyboard.
    again?.scrollIntoView({ block: 'nearest' });
    if (g.when.length || g.per) toast(`${n}: ${g.per ? 'one for each day' : `only ${R.whenWords(doc(), g.when)}`}. Tap it to change that.`);
  };
  return h('section', { class: 'bag edit' + (b.kind !== 'bag' ? ' jobs' : ''), 'data-bag': b.id, 'data-kind': M.kindOf(b) },
    h('header', { class: 'bag-head' },
      h('span', { class: 'bag-icon', 'aria-hidden': 'true' }, b.icon),
      h('h2', { tabindex: '-1', 'data-key': 'head:' + b.id }, b.name),
      h('button', { type: 'button', class: 'btn small', 'data-key': 'bagmore:' + b.id, onclick: () => bagEditor(b), 'aria-label': `Change ${b.name}` }, 'Change')),
    condChips(b) ? h('p', { class: 'bag-note' }, condChips(b)) : null,
    b.last?.v && b.kind === 'bag' ? h('p', { class: 'bag-note' }, h('span', { 'aria-hidden': 'true' }, R.LAST.icon), ' Packed last, after the other bags') : null,
    b.ahead?.v && b.kind === 'leave' ? h('p', { class: 'bag-note' }, h('span', { 'aria-hidden': 'true' }, R.AHEAD.icon), ` Its jobs ${daysBefore(b.ahead.v)} you go`) : null,
    b.note ? h('p', { class: 'bag-note' }, b.note) : null,
    its.length ? null : h('p', { class: 'muted small pad bag-empty' }, b.kind === 'bag' ? 'Nothing in it yet.' : 'No jobs in it yet.'),
    its.length ? h('ul', { class: 'rows' }, its.map(x => h('li', { class: 'row', 'data-find': findable(x.name) + '\n' + findable(x.note) },
      h('button', { type: 'button', class: 'edit-row', 'data-key': 'item:' + x.id, onclick: () => itemEditor(x) },
        h('span', { class: 'name' }, x.name, x.per === 'day' ? h('span', { class: 'qty' }, ` · ${perDay(x.qty)} a day${x.every?.v ? ', every day' : ''}`) : x.qty > 1 ? h('span', { class: 'qty' }, ' ×' + x.qty) : null),
        x.note ? h('small', {}, x.note) : null,
        condChips(x) ? h('small', { class: 'why' }, condChips(x)) : null,
        x.last?.v && b.kind === 'bag' ? h('small', { class: 'why' }, h('span', { 'aria-hidden': 'true' }, R.LAST.icon), ' Packed last') : null,
        x.ahead?.v && b.kind === 'leave' ? h('small', { class: 'why' }, h('span', { 'aria-hidden': 'true' }, R.AHEAD.icon), ` ${cap(daysBefore(x.ahead.v))} you go`) : null,
        x.buy?.v?.length && b.kind === 'bag' && R.whenParts(doc(), x.buy.v).length ? h('small', { class: 'why' }, 'Bought there ', R.whenParts(doc(), x.buy.v, withIcon)) : null)))) : null,
    h('form', { class: 'add-row', onsubmit: e => { e.preventDefault(); addOne(); } },
      input = h('input', { type: 'text', 'data-key': 'add:' + b.id, placeholder: b.kind === 'bag' ? `Add to ${b.name}` : 'Add a job', 'aria-label': `Add to ${b.name}`, maxlength: 80, enterkeyhint: 'done', autocomplete: 'off' }),
      h('button', { type: 'submit', class: 'btn small' }, 'Add')));
}

// Condition chips to pick from, grouped. picked is a Set, changed when tapped. An occasion deleted since that's
// picked shows too, "💍 Wedding (deleted)", to take off.
function condPicker(picked, { travel = true } = {}) {
  const groups = {};
  for (const c of R.CONDITIONS) if (travel || !M.TRAVEL.includes(c.k)) (groups[c.group] ||= []).push(c);
  groups.Occasions = M.tags(doc()).map(g => ({ k: g.id, icon: g.icon, name: g.name }));
  for (const k of picked) { const g = R.goneOccasion(doc(), k); if (g) groups.Occasions.push({ k, icon: g.icon, name: `${g.name} (deleted)` }); }
  return h('div', { class: 'cond-pick' }, Object.entries(groups).map(([name, list]) => [
    h('h4', {}, name),
    h('div', { class: 'chips pick' }, list.map(c => {
      const b = h('button', { type: 'button', class: 'chip' + (picked.has(c.k) ? ' on' : ''), 'aria-pressed': String(picked.has(c.k)), onclick: () => {
        if (picked.has(c.k)) picked.delete(c.k); else picked.add(c.k);
        b.classList.toggle('on', picked.has(c.k)); b.setAttribute('aria-pressed', String(picked.has(c.k)));
      } }, pic(c.icon, c.name));
      return b;
    })),
  ]));
}

// "1st", "2nd", "3rd", "4th", "11th", "22nd".
const ordinal = n => n + (Math.floor(n / 10) % 10 === 1 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
// Move up and Move down in a thing's or a bag's sheet. The row moves on the page behind the sheet, so a line in the
// sheet says where it is now: "Toothpaste is 3rd of 9 in the Liquids bag.", "Camera bag is last of 9 bags." At the
// top, Move up says it can't (aria-disabled) and a tap on it moves nothing but says where it is; Move down at the
// bottom the same. coll: 'items' or 'bags'. Returns [the line, the two buttons].
function nudger(coll, id) {
  const said = h('p', { class: 'small moved', role: 'status' });
  const now = () => {
    const x = doc()[coll][id], list = coll === 'bags' ? M.bags(doc()).filter(b => M.kindOf(b) === M.kindOf(x)) : M.items(doc(), x.bag);
    return { x, i: list.findIndex(y => y.id === id), n: list.length };
  };
  const words = () => {
    const { x, i, n } = now(), at = n === 1 ? 'the only one' : i === 0 ? 'first' : i === n - 1 ? 'last' : ordinal(i + 1);
    if (coll === 'items') return `${x.name} is ${at}${n > 1 && at !== 'first' && at !== 'last' ? ` of ${n}` : ''} in ${theBag(doc().bags[x.bag])}.`;
    if (n === 1) return `${x.name} is the only one ${x.kind === 'bag' ? 'of the bags' : `under “${kindHead(M.kindOf(x))}”`}.`;
    return `${x.name} is ${at} of ${n} ${x.kind === 'bag' ? 'bags' : `under “${kindHead(M.kindOf(x))}”`}.`;
  };
  const can = (b, ok) => (ok ? b.removeAttribute('aria-disabled') : b.setAttribute('aria-disabled', 'true'));
  const ends = () => { const { i, n } = now(); can(up, i > 0); can(down, i < n - 1); };
  const step = dir => {
    const { i, n } = now();
    if (i < 0) return; // deleted on another device meanwhile
    if (i + dir >= 0 && i + dir < n) { store.apply(d => M.nudge(d, coll, id, dir)); render(); }
    ends();
    said.textContent = words();
  };
  const up = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move up', html: ICONS.up, onclick: () => step(-1) });
  const down = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Move down', html: ICONS.down, onclick: () => step(1) });
  ends();
  return [said, h('div', { class: 'nudge' }, up, down)];
}

// A thing in My list, or a new one (x null). when: a new one's conditions to start with (from an occasion's sheet).
// then: what to open after Save, in place of closing (back to that occasion's sheet). trip: the trip it was opened
// from (its ⋯), which says after Save what that did to its list, as Edit trip does: "Lisbon: Sunscreen is off."
function itemEditor(x, { when: when0 = [], then = null, trip = '' } = {}) {
  const isNew = !x;
  watchFrom(trip);
  const bagsAll = M.bags(doc());
  const bag0 = x?.bag || bagsAll[0]?.id;
  const when = new Set(x?.when || when0), unless = new Set(x?.unless || []), buyWhen = new Set(x?.buy?.v || []);
  let name, bag, qty, note, mode, last, ahead;
  sheet(isNew ? 'Add a thing' : x.name, close => {
    const [moved, nudge] = isNew ? [] : nudger('items', x.id);
    const whenBox = h('div', { hidden: !when.size }, condPicker(when));
    // Packed last is for things in a bag, not jobs.
    const inBag = () => doc().bags[bag.value]?.kind === 'bag';
    const lastPick = h('label', { class: 'check last-pick', hidden: doc().bags[bag0]?.kind !== 'bag' }, last = h('input', { type: 'checkbox', checked: !!x?.last?.v }),
      h('span', {}, 'Pack it last', h('small', { class: 'muted' }, 'With the last things out the door, for what’s still in use the night before: a charger in the wall, medicine in the fridge.')));
    // Bought there rather than packed on some trips (shampoo on a long stay): for things in a bag, not jobs.
    const buyPick = h('details', { class: 'unless buy-when', open: buyWhen.size > 0, hidden: doc().bags[bag0]?.kind !== 'bag' },
      h('summary', {}, 'Buy it there when…'),
      h('p', { class: 'muted small' }, 'On a trip that calls for one of these, it starts under To buy there, at the foot of the list.'),
      condPicker(buyWhen));
    // Done days ahead (stop the mail): for jobs before leaving the house. On the day, it's as its list says.
    const inHouse = () => doc().bags[bag.value]?.kind === 'leave';
    const aheadChoices = bagId => {
      const byList = doc().bags[bagId]?.ahead?.v || 0, now = x?.ahead?.v || 0;
      return [...new Set([0, 1, 2, 3, 7, now])].map(n => h('option', { value: n, selected: n === now }, n ? cap(daysBefore(n)) : byList ? `As its list says: ${daysBefore(byList)}` : 'On the day you leave'));
    };
    const aheadPick = h('label', { class: 'field ahead-pick', hidden: doc().bags[bag0]?.kind !== 'leave' }, h('span', {}, 'Do it ahead'), ahead = h('select', {}, aheadChoices(bag0)));
    const save = () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      const q = qty.value;
      // 'day', 'day2', 'day3': up to the laundry limit; 'all', 'all2', 'all3': every day.
      const every = q.startsWith('all'), daily = every || q.startsWith('day');
      const fields = { id: x?.id || M.newId('i'), name: n, bag: bag.value, note: noteText(note.value), when: mode.value === 'some' ? [...when] : [], unless: [...unless], per: daily ? 'day' : '', qty: daily ? +q.slice(3) || 1 : +q };
      // Saved only when it changes, so a thing that never had it still has none.
      if (inBag() && last.checked !== !!x?.last?.v) fields.last = last.checked;
      if (every !== !!x?.every?.v) fields.every = every;
      if (inBag() && [...buyWhen].sort().join() !== (x?.buy?.v || []).join()) fields.buy = [...buyWhen];
      if (inHouse() && +ahead.value !== (x?.ahead?.v || 0)) fields.ahead = +ahead.value;
      if (!then) close();
      applyCounting(d => M.putItem(d, fields));
      drawAfterPaint();
      if (trip) sayChange({ now: true });
      // Moved to another bag in My list, it's somewhere else on the page now, often far down: said, with a way there.
      // After what a higher How many unticked, which has an Undo.
      else if (!then && !isNew && fields.bag !== x.bag && doc().bags[fields.bag]) {
        toastNext(`${n} is in ${theBag(doc().bags[fields.bag])} now.`, { label: 'See it', run: () => { const row = byKey(main, 'item:' + fields.id); if (row) glideTo(row); } });
      }
      then?.(fields.id);
    };
    return [
      h('label', { class: 'field' }, h('span', {}, 'Name'), name = h('input', { type: 'text', value: x?.name || '', maxlength: 80, autofocus: isNew, autocomplete: 'off' })),
      h('div', { class: 'two' },
        h('label', { class: 'field' }, h('span', {}, 'Bag'), bag = h('select', { onchange: () => {
          lastPick.hidden = buyPick.hidden = !inBag();
          aheadPick.hidden = !inHouse();
          ahead.replaceChildren(...aheadChoices(bag.value));
        } }, bagsAll.map(b => h('option', { value: b.id, selected: b.id === bag0 }, `${b.icon} ${b.name}`)))),
        h('label', { class: 'field' }, h('span', {}, 'How many'), qty = h('select', {},
          // Just one to 6, and more where a pasted list ("Socks x10") or a link had it, so Save keeps it.
          [...new Set([1, 2, 3, 4, 5, 6, x?.per !== 'day' ? x?.qty || 1 : 1])].map(n => h('option', { value: n, selected: x?.per !== 'day' && (x?.qty || 1) === n }, n === 1 ? 'Just one' : String(n))),
          // One, two or three for each day, and more where a list from a link had it: up to the laundry limit, or every
          // day of the trip, for what runs out (contact lenses, dog food).
          [false, true].map(all => [...new Set([1, 2, 3, x?.per === 'day' && !!x.every?.v === all ? x.qty || 1 : 1])].map(n => h('option', { value: (all ? 'all' : 'day') + (n === 1 ? '' : n), selected: x?.per === 'day' && !!x.every?.v === all && (x.qty || 1) === n },
            all ? `${cap(perDay(n))} for each day, every day` : `${cap(perDay(n))} for each day (up to ${R.laundry(doc()) * n})`)))))),
      h('label', { class: 'field' }, h('span', {}, 'Bring it'), mode = h('select', { onchange: e => { whenBox.hidden = e.target.value !== 'some'; } },
        h('option', { value: 'all', selected: !when.size }, 'On every trip'),
        h('option', { value: 'some', selected: !!when.size }, 'Only when the trip calls for…'))),
      whenBox,
      h('details', { class: 'unless', open: unless.size > 0 },
        h('summary', {}, 'Leave it home when…'),
        condPicker(unless)),
      buyPick,
      aheadPick,
      h('label', { class: 'field' }, h('span', {}, 'Note'), note = noteBox(x?.note, 'Shows under it on the list')),
      lastPick,
      h('div', { class: 'sheet-actions' },
        moved, nudge,
        isNew ? null : h('button', { type: 'button', class: 'btn danger-quiet', onclick: () => {
          close();
          apply(d => M.removeItem(d, x.id));
          toast(`${x.name} deleted.`, { label: 'Undo', run: () => apply(d => M.restoreItem(d, x.id)) });
        } }, 'Delete'),
        h('button', { type: 'button', class: 'btn primary', onclick: save }, isNew ? 'Add it' : 'Save')),
    ];
  }, { wide: true, done: () => unwatchFrom(trip) });
}

// A thing's or a bag's Note: up to 140 characters, so two lines (or as many as it takes, to four, where the browser
// sizes a box to what's in it), to read it whole while typing. It's one line on the list, so Enter saves, as in a
// one-line box (ui.js), and a line break pasted in is a space.
const noteBox = (value, placeholder) => h('textarea', { class: 'note-box', rows: 2, value: value || '', maxlength: 140, placeholder, autocomplete: 'off', enterkeyhint: 'done', 'data-enter': 'save' });
const noteText = s => s.replace(/\s+/g, ' ').trim();

// From a trip's ⋯, an editor for its thing or bag watches what's on the trip's list (held while it's open, as What
// this trip calls for does), and Save says what changed. Closed without saving, the watch goes.
function watchFrom(trip) { if (trip) watchChange(trip, { held: true }); }
function unwatchFrom(trip) { if (trip && change?.id === trip && change.held) change = null; }

// What the Delete button asks on its first tap: a bag goes with the things in it, a list of jobs with its jobs.
function deleteAsk(b) {
  const n = M.items(doc(), b.id).length;
  if (!n) return 'Tap again to delete';
  if (b.kind === 'bag') return `Delete it and ${plural(n, 'thing')} in it?`;
  return n === 1 ? 'Delete it and its job?' : `Delete it and its ${n} jobs?`;
}

// A bag or list of jobs in My list, or a new one. then: what to open after Save, in place of closing. trip: as for a
// thing (itemEditor).
function bagEditor(b, { then = null, trip = '' } = {}) {
  const isNew = !b;
  watchFrom(trip);
  const when = new Set(b?.when || []), unless = new Set(b?.unless || []);
  let name, kind, note, last, ahead, iconPick = b?.icon || '';
  // A new bag or list of jobs, or one now under another heading, saved in My list: where it went, once the sheet has
  // closed and put the focus back on what opened it.
  let landed = null;
  // A new one is called what It holds says it is, a bag or a list of jobs, with a name to match for an example.
  const NEW = { bag: ['Add a bag', 'Toiletries bag'], leave: ['Add a list of jobs', 'Leaving the house'], back: ['Add a list of jobs', 'Leaving the cabin'], home: ['Add a list of jobs', 'Back home'] };
  sheet(isNew ? NEW.bag[0] : `${b.icon} ${b.name}`, close => {
    const [moved, nudge] = isNew ? [] : nudger('bags', b.id);
    const icons = h('div', { class: 'icon-pick', role: 'group', 'aria-label': 'Icon' }, BAG_ICONS.map(i => {
      const btn = h('button', { type: 'button', 'aria-pressed': String(i === iconPick), onclick: () => { iconPick = i; icons.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === btn))); } }, i);
      return btn;
    }));
    const whenBox = h('div', {}, condPicker(when));
    // The whole bag packed last, for a bag of things to pack, not jobs.
    const lastPick = h('label', { class: 'check last-pick', hidden: (b?.kind || 'bag') !== 'bag' }, last = h('input', { type: 'checkbox', checked: !!b?.last?.v }),
      h('span', {}, 'Pack it last', h('small', { class: 'muted' }, 'The whole bag, after the others, for what’s in use till you go: the dog’s bowls and leash, a child’s things.')));
    // A list of jobs before leaving the house done days ahead, all of it (errands before a long stay).
    const aheadPick = h('label', { class: 'field ahead-pick', hidden: b?.kind !== 'leave' }, h('span', {}, 'Do its jobs ahead'),
      ahead = h('select', {}, [...new Set([0, 1, 2, 3, 7, b?.ahead?.v || 0])].map(n => h('option', { value: n, selected: n === (b?.ahead?.v || 0) }, n ? cap(daysBefore(n)) : 'On the day you leave'))));
    const save = () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      const id = b?.id || M.newId('b');
      if (!then && !trip && (isNew || kind.value !== M.kindOf(b))) landed = { id, said: isNew ? `${n} is in.` : `${n} is under “${kindHead(kind.value)}” now.` };
      if (!then) close();
      // Saved only when it changes, so a bag that never had it still has none.
      const lastNow = kind.value === 'bag' && last.checked !== !!b?.last?.v ? { last: last.checked } : {};
      const aheadNow = kind.value === 'leave' && +ahead.value !== (b?.ahead?.v || 0) ? { ahead: +ahead.value } : {};
      // For when you're home: a hotel's kind of list, marked so (model.js isHome); marked off only where it was on.
      const home = kind.value === 'home', homeNow = home !== M.isHome(b) && (home || b?.home) ? { home } : {};
      apply(d => M.putBag(d, { id, name: n, kind: home ? 'back' : kind.value, icon: iconPick || bagIcon(n, kind.value), note: noteText(note.value), when: [...when], unless: [...unless], ...lastNow, ...aheadNow, ...homeNow }));
      if (trip) sayChange({ now: true });
      then?.(id);
    };
    return [
      h('label', { class: 'field' }, h('span', {}, 'Name'), name = h('input', { type: 'text', value: b?.name || '', maxlength: 60, autofocus: isNew, autocomplete: 'off', placeholder: NEW.bag[1] })),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Icon'), icons),
      h('label', { class: 'field' }, h('span', {}, 'It holds'), kind = h('select', { onchange: () => {
        lastPick.hidden = kind.value !== 'bag';
        aheadPick.hidden = kind.value !== 'leave';
        if (!isNew) return;
        const [title, example] = NEW[kind.value];
        document.getElementById('sheetTitle').textContent = title;
        name.placeholder = example;
      } },
        h('option', { value: 'bag', selected: !b || b.kind === 'bag' }, 'Things to pack'),
        h('option', { value: 'leave', selected: b?.kind === 'leave' }, 'Jobs before leaving home'),
        h('option', { value: 'back', selected: !!b && M.kindOf(b) === 'back' }, 'Jobs before leaving the hotel'),
        h('option', { value: 'home', selected: M.isHome(b) }, 'Jobs for when you’re home'))),
      h('label', { class: 'field' }, h('span', {}, 'Note'), note = noteBox(b?.note, 'Shows under its name')),
      h('details', { class: 'unless', open: when.size > 0 },
        h('summary', {}, 'Bring it only when the trip calls for…'), whenBox),
      h('details', { class: 'unless', open: unless.size > 0 },
        h('summary', {}, 'Leave it home when…'), condPicker(unless)),
      lastPick,
      aheadPick,
      h('div', { class: 'sheet-actions' },
        moved, nudge,
        isNew ? null : confirmBtn('Delete', deleteAsk(b), () => {
          const ids = M.items(doc(), b.id).map(x => x.id);
          close();
          apply(d => M.removeBag(d, b.id));
          toast(`${b.name} deleted.`, { label: 'Undo', run: () => apply(d => M.restoreBag(d, b.id, ids)) });
        }, 'btn danger-quiet'),
        h('button', { type: 'button', class: 'btn primary', onclick: save }, isNew ? 'Add it' : 'Save')),
    ];
  }, { wide: true, done: () => {
    unwatchFrom(trip);
    if (landed && location.hash === '#/list') { jumpTo(landed.id); toast(landed.said); }
    landed = null;
  } });
}

// What Delete asks on its first tap: what comes only for the occasion, which stays home once it's gone. "Delete it?
// 2 things and the Golf bag only come for it", "1 job" for one in a list of jobs.
function occasionAsk(g) {
  const only = R.onlyFor(doc(), g.id);
  if (!only.length) return 'Tap again to delete';
  const its = only.filter(x => x.item), things = its.filter(x => doc().bags[x.item.bag]?.kind === 'bag').length;
  const bs = only.filter(x => x.bag).map(x => x.bag), jobs = bs.filter(b => b.kind !== 'bag').length;
  const parts = [[things, 'thing'], [its.length - things, 'job'], ...(bs.length > 2 ? [[bs.length - jobs, 'bag'], [jobs, 'list of jobs', 'lists of jobs']] : [])]
    .filter(([n]) => n).map(([n, one, many]) => plural(n, one, many));
  if (bs.length <= 2) parts.push(...bs.map(theBag));
  return `Delete it? ${cap(andList(parts))} only ${only.length === 1 ? 'comes' : 'come'} for it`;
}

// An occasion: its name and icon, and what comes along for it and stays home for it, each to tap and change, with a
// way to add a thing that comes only for it. Just added (added), it opens again saying so, ready for those things.
// focus: the key of the thing to put the focus on, coming back from it.
function tagEditor(g, { added = false, focus = '' } = {}) {
  const isNew = !g;
  let name, self, iconPick = g?.icon || '🏷️';
  // Pick it by itself on trips of so many nights or more (model.js), 0 for off.
  const selfNow = g?.nights?.v || 0;
  // Back here after changing or adding one of its things, at that one.
  const again = id => { const x = doc().tags[g.id]; if (x && !M.gone(x)) tagEditor(x, { focus: 'occ-thing:' + id }); else closeSheet(); };
  sheet(isNew ? 'Add an occasion' : `${g.icon} ${g.name}`, close => {
    const icons = h('div', { class: 'icon-pick', role: 'group', 'aria-label': 'Icon' }, TAG_ICONS.map(i => {
      const btn = h('button', { type: 'button', 'aria-pressed': String(i === iconPick), onclick: () => { iconPick = i; icons.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === btn))); } }, i);
      return btn;
    }));
    const save = () => {
      const n = name.value.trim();
      if (!n) { name.focus(); return; }
      const id = g?.id || M.newId('o');
      if (!isNew) close();
      // Saved only when it changes, so an occasion that never had it still has none.
      const nights = +self.value;
      apply(d => M.putTag(d, { id, name: n, icon: iconPick, ...(nights !== selfNow ? { nights } : {}) }));
      if (isNew) tagEditor(doc().tags[id], { added: true });
    };
    // Each thing or bag, to open: a thing says which bag it's in, a bag how much is in it.
    const things = list => h('ul', { class: 'rows occ-things' }, list.map(({ bag: b, item: x }) => h('li', { class: 'row' },
      h('button', { type: 'button', class: 'edit-row', 'data-key': 'occ-thing:' + (b || x).id, onclick: () => (b ? bagEditor(b, { then: again }) : itemEditor(x, { then: again })) },
        h('span', { class: 'name' }, b ? `${b.icon} ${b.name}` : x.name),
        h('small', {}, b ? `${b.kind === 'bag' ? 'A bag' : 'A list of jobs'} · ${plural(M.items(doc(), b.id).length, b.kind === 'bag' ? 'thing' : 'job')}` : `In ${theBag(doc().bags[x.bag])}`)))));
    const { comes, stays } = isNew ? { comes: [], stays: [] } : R.occasionThings(doc(), g.id);
    return [
      added ? h('p', { class: 'occ-added', role: 'status' }, `${g.name} is in. Add the things that come only for it.`) : null,
      h('label', { class: 'field' }, h('span', {}, 'Name'), name = h('input', { type: 'text', value: g?.name || '', maxlength: 30, autofocus: isNew, autocomplete: 'off', placeholder: 'Wedding' })),
      h('div', { class: 'field' }, h('span', { class: 'label' }, 'Icon'), icons),
      // A long stay, picked on long trips without remembering it.
      h('label', { class: 'field' }, h('span', {}, 'Pick it by itself'),
        self = h('select', { 'data-key': 'occ-self', 'aria-describedby': 'selfHelp' }, [...new Set([0, 7, 14, 21, 28, selfNow])].sort((a, b) => a - b).map(n => h('option', { value: n, selected: n === selfNow }, n ? `On trips of ${n} nights or more` : 'Off'))),
        h('small', { id: 'selfHelp', class: 'muted' }, 'On Plan a trip, it turns on once the dates reach that, and stays as you tap it from then on.')),
      isNew ? null : [
        h('h3', {}, 'Comes along for it'),
        comes.length ? things(comes) : h('p', { class: 'muted small' }, 'Nothing yet.'),
        h('button', { type: 'button', class: 'btn small dashed occ-add', 'data-key': 'occ-add-thing', autofocus: added, onclick: () => itemEditor(null, { when: [g.id], then: again }) }, h('span', { html: ICONS.plus }), 'Add a thing for it'),
        stays.length ? [h('h3', {}, 'Stays home for it'), things(stays)] : null,
      ],
      h('div', { class: 'sheet-actions' },
        isNew ? null : confirmBtn('Delete', occasionAsk(g), () => {
          close();
          apply(d => M.removeTag(d, g.id));
          toast(`${g.name} deleted.`, { label: 'Undo', run: () => apply(d => M.restoreTag(d, g.id)) });
        }, 'btn danger-quiet'),
        h('button', { type: 'button', class: 'btn primary', onclick: save }, isNew ? 'Add it' : 'Save')),
    ];
  }, { wide: !isNew });
  // A thing changed so it no longer comes for this occasion has left the list: the focus goes to Add a thing for it,
  // rather than out of the sheet.
  if (focus) { const box = document.getElementById('sheet'); (byKey(box, focus) || byKey(box, 'occ-add-thing'))?.focus(); }
}

// ---------- lists in and out ----------

// "4 bags and 11 things, and 1 list of jobs"; "13 things, not in bags yet".
const isLoose = b => b.name.toLowerCase() === 'not in a bag';
function listSummary(list) {
  const packing = list.bags.filter(b => b.kind === 'bag'), bags = packing.filter(b => !isLoose(b));
  const things = plural(list.items.filter(x => packing.some(b => b.id === x.bag)).length, 'thing');
  const jobs = list.bags.length - packing.length;
  return (bags.length ? `${plural(bags.length, 'bag')} and ${things}` : `${things}, not in bags yet`) + (jobs ? `, and ${plural(jobs, 'list of jobs', 'lists of jobs')}` : '');
}

// The first guesses on a pasted list, as one line: "Passport only when abroad · Swimsuit only when it's hot or for
// swimming".
function guessLine(list) {
  const parts = list.items.filter(x => x.per === 'day' || x.when.length).map(x => {
    if (x.per === 'day') return `${x.name} one a day${x.every ? ', every day' : ''}`;
    const when = R.whenWords(doc(), [...x.when].sort()); // in My list's order
    return when ? `${x.name} only ${when}` : '';
  }).filter(Boolean);
  if (!parts.length) return null;
  const more = parts.length - 6;
  return h('p', { class: 'muted small' }, `First guesses: ${parts.slice(0, 6).join(' · ')}${more > 0 ? ` · ${more} more` : ''}. Change any of them in My list.`);
}

// What adding a list brought in: "Added 2 things and 1 job (into Leaving the house): Retainer, Camera, Feed the
// cat.", "Added 4 bags, 1 list of jobs, 83 things, 19 jobs (14 of them into Leaving the house) and 3 occasions."
// Jobs are counted as jobs, and where some went into a list of jobs of yours, it says which.
// And with Use their rules, the things of yours that took them: "Toothpaste now has their rules.", "4 of yours now
// have their rules." (the sheet named them).
function added(was, now, took = []) {
  const n = took.length, rules = !n ? '' : ` ${n > 3 ? `${n} of yours` : andList(took.map(x => x.name))} now ${n === 1 ? 'has' : 'have'} their rules.`;
  return newOnes(was, now) + rules;
}
function newOnes(was, now) {
  const fresh = (coll, list) => list.filter(x => !was[coll][x.id] || M.gone(was[coll][x.id]));
  const bs = fresh('bags', M.bags(now)), its = fresh('items', M.items(now)), gs = fresh('tags', M.tags(now));
  const lists = bs.filter(b => b.kind !== 'bag').length;
  const jobs = its.filter(x => now.bags[x.bag]?.kind !== 'bag'), things = its.length - jobs.length;
  const yours = jobs.filter(x => !bs.some(b => b.id === x.bag)), into = [...new Set(yours.map(x => now.bags[x.bag].name))];
  const where = !yours.length ? '' : ` (${yours.length === jobs.length ? (jobs.length > 1 ? 'all ' : '') : `${yours.length} of them `}into ${andList(into)})`;
  const counts = list => list.filter(([k]) => k).map(([k, one, many]) => plural(k, one, many) + (one === 'job' ? where : ''));
  if (!bs.length && !gs.length) {
    if (!its.length) return 'Nothing new: it’s all on your list already.';
    const n = its.map(x => x.name);
    return `Added ${andList(counts([[things, 'thing'], [jobs.length, 'job']]))}: ${n.length > 3 ? `${n.slice(0, 2).join(', ')} and ${n.length - 2} more` : n.join(', ')}.`;
  }
  return `Added ${andList(counts([[bs.length - lists, 'bag'], [lists, 'list of jobs', 'lists of jobs'], [things, 'thing'], [jobs.length, 'job'], [gs.length, 'occasion']]))}.`;
}

// The things coming in that are on your list already, which adding leaves as you have them: "4 are on your list
// already and stay as you have them: Shampoo and conditioner, Toothpaste, Sunscreen and Pain reliever." With Use their
// rules ticked, took: the ones of yours that take theirs (model.js ruledBy), all of them ("… and take their rules: …")
// or some ("Toothpaste and Sunscreen take their rules; the rest stay as you have them.").
function alreadySaid(list, took = null) {
  const all = M.alreadyOn(doc(), list), on = [...new Set(all.map(x => x.name))], n = on.length;
  if (!n) return null;
  const every = took && took.length >= n, them = names => (names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : andList(names));
  const some = took?.length && !every ? `${them(took.map(x => x.name))} ${took.length === 1 ? 'takes' : 'take'} their rules; the rest ${all.length === list.items.length ? 'stays as you have it' : 'stay as you have them'}.` : '';
  if (all.length === list.items.length) return every ? 'It’s all on your list already, and takes their rules.' : some ? `It’s all on your list already. ${some}` : 'It’s all on your list already, and stays as you have it.';
  const names = them(on);
  if (some) return `${n} are on your list already: ${names}. ${some}`;
  const stay = every ? ['takes their rules', 'take their rules'] : ['stays as you have it', 'stay as you have them'];
  return n === 1 ? `${names} is on your list already and ${stay[0]}.` : `${n} are on your list already and ${stay[1]}: ${names}.`;
}

// A list from a link, its code kept beside where the screen was opened from in this place in the history until it's
// added, used instead or closed, so a reload (a phone reloading a page left in the background) brings the offer back.
function keepLink(code) {
  try { history.replaceState({ ...history.state, list: code }, ''); } catch { /* a copy in a frame that can't */ }
}
function dropLink() {
  try { if (history.state?.list) { const { list, ...rest } = history.state; history.replaceState(rest, ''); } } catch { /* as above */ }
}

// The occasions a list brings that aren't here, by name: new ones, and ones deleted here that come back, saying what
// for: "With the occasion Wedding. With Swimming, deleted here: it comes back for the Snorkel". One deleted here comes
// back only for a thing that names it and doesn't here (model.js addList, replaceList), so what adding it and using it
// instead would do is worked out, and one that comes back only if it's used instead says so.
function occasionsSaid(list, has) {
  const d = doc(), live = M.tags(d), same = (x, g) => x.id === g.id || M.sameName(x.name, g.name);
  const out = list.tags.filter(g => !live.some(x => same(x, g)));
  if (!out.length) return null;
  const isBack = g => Object.values(d.tags).some(x => M.gone(x) && same(x, g));
  const fresh = out.filter(g => !isBack(g)), back = out.filter(isBack);
  const viaUse = back.length ? M.replaceList(d, list) : null, viaAdd = has && back.length ? M.addList(d, list) : null;
  const liveHere = (coll, id) => d[coll][id] && !M.gone(d[coll][id]);
  // g as it is after (live there, not here), and the things that come for it there and didn't here.
  const after = (to, g) => to && M.tags(to).find(x => same(x, g) && !liveHere('tags', x.id));
  const forIt = (to, x) => [...new Set(M.items(to).filter(i => i.when.includes(x.id) && !(liveHere('items', i.id) && d.items[i.id].when.includes(x.id))).map(i => i.name))];
  const the = names => andList(names.length > 3 ? [...names.slice(0, 2).map(n => 'the ' + n), `${names.length - 2} more`] : names.map(n => 'the ' + n));
  const parts = [];
  if (fresh.length) parts.push(fresh.length === 1 ? `With the occasion ${fresh[0].name}` : `With ${fresh.length} occasions: ${fresh.map(g => g.name).join(', ')}`);
  for (const g of back) {
    const added = has ? after(viaAdd, g) : after(viaUse, g), used = !added && has && after(viaUse, g);
    if (!added && !used) continue;
    const names = forIt(added ? (has ? viaAdd : viaUse) : viaUse, added || used);
    parts.push(`With ${g.name}, deleted here: it comes back${names.length ? ` for ${the(names)}` : ''}${used ? ' if you use this list instead' : ''}`);
  }
  return parts.length ? h('p', { class: 'small occasions' }, parts.join('. ')) : null;
}

// Use a list that came in: add it to this one, or put it in this one's place (which Undo takes back). Either way it's
// fitted to this list first (share.js fitList), then and when it's taken.
// back: from a paste, a way back to the pasted text. link: closing without choosing says the list wasn't added, with
// a way to see it again. code: the link's, kept through a reload while the offer is open.
// A pasted list with things not in a bag can have them sorted into bags first (share.js sortLoose): the sheet is drawn
// again with them sorted, so the preview shows where each one lands before anything comes in.
function offerList(given, title, { back = null, link = false, code = '' } = {}) {
  const has = M.hasList(doc()), pasted = fitList(doc(), given);
  const sort = back ? sortLoose(pasted) : { placed: 0 };
  const allLoose = !pasted.bags.some(b => b.kind === 'bag' && !isLoose(b));
  // ruling: Use their rules for the things you both have, ticked (a list someone sent, not one pasted, whose first
  // guesses would be no more than that).
  let chose = false, sorted = false, ruling = false;
  // With no trips yet, the toast leads on to planning one. Undo comes first, after using a list instead of one.
  const onward = () => (M.trips(doc()).length ? undefined : { label: 'Plan a trip', run: () => go('#/new') });
  const replace = (close, list) => {
    chose = true;
    close();
    dropLink();
    let before = null;
    const done = store.apply(d => M.replaceList(before = d, fitList(d, list)));
    toast('Your list is in.', has ? { label: 'Undo', run: () => apply(d => M.undoReplace(d, before, done)) } : onward());
    go('#/list');
  };
  const add = (close, list) => {
    chose = true;
    close();
    dropLink();
    let was = null;
    const rules = ruling && link;
    const now = store.apply(d => M.addList(was = d, fitList(d, list), { rules }));
    // With their rules, what took them, and an Undo for the lot.
    const took = rules ? M.listItems(was).filter(x => now.items[x.id] !== x) : [];
    toast(added(was, now, took), took.length ? { label: 'Undo', run: () => apply(d => M.undoReplace(d, was, now)) } : onward());
    go('#/list');
  };
  const draw = () => sheet(title, close => {
    const list = sorted ? sort.list : pasted;
    // The things of yours whose rules aren't theirs: those Use their rules would change.
    const differ = has && link ? M.ruledBy(doc(), fitList(doc(), list)) : [];
    const already = has ? alreadySaid(list, ruling && differ.length ? differ : null) : null, both = new Set(M.alreadyOn(doc(), list).map(x => M.norm(x.name))).size;
    return [
      link ? h('p', { class: 'muted small' }, 'It becomes your own copy on this device. Change anything; theirs stays as it is. Their trips don’t come with it.') : null,
      h('p', {}, listSummary(list)),
      already ? h('p', { class: 'muted small already', role: 'status' }, already) : null,
      differ.length ? h('label', { class: 'check rules' }, h('input', { type: 'checkbox', 'data-key': 'their-rules', checked: ruling, onchange: e => { ruling = e.target.checked; draw(); } }),
        h('span', {}, differ.length === 1 ? `Use their rules for ${differ[0].name}` : differ.length >= both ? `Use their rules for the ${differ.length} you both have` : `Use their rules for the ${differ.length} that differ`,
          h('small', { class: 'muted' }, 'When it comes along, stays home or is bought there, how many, and its note, as they have it.'))) : null,
      // Only when the words can place something.
      sort.placed ? [
        h('label', { class: 'check sort' }, h('input', { type: 'checkbox', 'data-key': 'sort-loose', checked: sorted, onchange: e => { sorted = e.target.checked; draw(); } }),
          h('span', {}, allLoose ? 'Sort them into bags for me' : 'Sort the things not in a bag into bags for me')),
        sorted ? h('p', { class: 'muted small sort-said', role: 'status' }, sort.left
          ? `${plural(sort.placed, 'thing')} sorted into bags. ${sort.left === 1 ? 'The other one stays' : `The other ${sort.left} stay`} in “Not in a bag”.`
          : `All ${plural(sort.placed, 'thing')} sorted into bags.`) : null,
      ] : null,
      list.bags.length ? h('ul', { class: 'preview' }, list.bags.map(b => h('li', {}, h('span', { 'aria-hidden': 'true' }, b.icon), ' ', h('b', {}, b.name), ' ',
        h('span', { class: 'muted' }, list.items.filter(x => x.bag === b.id).map(x => x.name).slice(0, 6).join(', ') + (list.items.filter(x => x.bag === b.id).length > 6 ? '…' : ''))))) : null,
      occasionsSaid(list, has),
      back ? guessLine(list) : null,
      h('div', { class: 'stack' },
        has ? h('button', { type: 'button', class: 'btn primary', onclick: () => add(close, list) }, 'Add it to my list') : null,
        h('button', { type: 'button', class: has ? 'btn' : 'btn primary', onclick: () => replace(close, list) }, has ? 'Use it instead of my list' : 'Use this list'),
        // With Google Drive on, what's done here goes to every device saving there at its next sync.
        has || drive.isOn() ? h('p', { class: 'muted small' }, [has ? 'Using it instead keeps your trips. Their ticks still count for things on both lists.' : '', drive.isOn() ? 'With Google Drive on, it becomes your list on every device.' : ''].filter(Boolean).join(' ')) : null,
        back ? h('button', { type: 'button', class: 'btn quiet', onclick: () => { chose = true; close(); back(); } }, 'Back') : null),
    ];
  }, { wide: true, done: link ? () => {
    dropLink();
    if (!chose) toast('That list wasn’t added.', { label: 'Show it', run: () => offerList(given, title, { back, link, code }) });
  } : undefined });
  draw();
  if (code) keepLink(code);
}

// The link's place in the history becomes Trips', holding the code until a choice is made (keepLink): a state with no
// from would be taken over by render's.
async function takeLink(code) {
  if (!remember({ from: lastHash, before: lastFrom, list: code }, location.pathname + location.search + '#/')) location.replace('#/');
  render();
  try {
    const list = await decodeList(code);
    offerList(list, 'Someone sent you a packing list', { link: true, code });
  } catch (e) { dropLink(); toast(e.message); }
}

// What Paste a list holds, kept in this tab through a reload until Next or the sheet closes, with the screen it's on.
const PASTE = 'carry-on.paste';
function keepPaste(text) {
  try { if (text) sessionStorage.setItem(PASTE, JSON.stringify({ text, at: location.hash || '#/' })); else sessionStorage.removeItem(PASTE); } catch { /* it lasts while the page is open */ }
}

// After a reload: an offer of a list from a link that was open, or else Paste a list with what it held.
async function reopenKept() {
  let code = '', paste = null;
  try { code = history.state?.list || ''; } catch { /* nothing kept */ }
  try { paste = JSON.parse(sessionStorage.getItem(PASTE) || 'null'); } catch { /* nothing kept */ }
  if (code) {
    try { offerList(await decodeList(code), 'Someone sent you a packing list', { link: true, code }); } catch { dropLink(); }
  } else if (typeof paste?.text === 'string' && paste.at === (location.hash || '#/')) pasteSheet(paste.text);
}

function pasteSheet(text = '') {
  let area, err;
  sheet('Paste a list', close => {
    const next = async () => {
      const typed = area.value;
      // A Carry On list link, copied rather than tapped (from a computer's chat, or for the home-screen copy, which
      // has no address bar): the list in it, as if the link was opened. Cut short, it says so, and the text stays.
      const link = /#list=([A-Za-z0-9_-]+)/.exec(typed);
      if (link) {
        let list;
        try { list = await decodeList(link[1]); } catch (e) { err.textContent = e.message; area.focus(); return; }
        keepPaste('');
        close();
        offerList(list, 'Someone sent you a packing list', { link: true, code: link[1] });
        return;
      }
      const pasted = parsePaste(typed), list = { ...pasted, bags: pasted.bags.map(liveOnly), items: pasted.items.map(liveOnly) };
      if (!list.items.length) { err.textContent = 'Nothing to bring in yet: paste a list first.'; area.focus(); return; }
      keepPaste('');
      close();
      offerList(list, 'Your pasted list', { back: () => pasteSheet(typed) });
    };
    return [
      h('p', { class: 'muted small' }, 'Copy your list from Google Keep, Notes or a document and paste it here. Put each bag’s things under its name: indented, with a dash, or after a line ending in a colon or a # Heading. Anything on its own goes in “Not in a bag”. A first guess at when each thing is needed goes in too. A Carry On list link works here as well.'),
      area = h('textarea', { rows: 10, autofocus: true, value: text, 'aria-label': 'Your list', oninput: () => { err.textContent = ''; keepPaste(area.value); }, placeholder: 'Electronics:\n- Phone charger\n- Headphones\nToiletries:\n- Toothbrush\n- Floss\nPassport' }),
      err = h('p', { class: 'err', role: 'alert' }),
      h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'btn primary', onclick: next }, 'Next')),
    ];
  }, { wide: true, done: () => keepPaste('') });
  keepPaste(text);
}

async function shareSheet() {
  const code = await encodeList(M.listOf(doc()));
  const link = `${SITE}#list=${code}`;
  sheet('Send my list', () => {
    const box = h('input', { type: 'text', readonly: true, value: link, 'aria-label': 'Link to your list', onfocus: e => e.target.select() });
    const copy = async b => {
      try { await navigator.clipboard.writeText(link); b.textContent = 'Copied'; } catch { box.focus(); box.select(); b.textContent = 'Selected: copy it'; }
    };
    return [
      h('p', { class: 'muted small' }, 'Anyone who opens this gets a copy of your bags, things and occasions, not your trips. The list travels inside the link itself.'),
      box,
      h('div', { class: 'sheet-actions' },
        navigator.share && !single ? h('button', { type: 'button', class: 'btn', onclick: () => navigator.share({ title: 'My packing list', url: link }).catch(() => {}) }, 'Share…') : null,
        h('button', { type: 'button', class: 'btn primary', onclick: e => copy(e.currentTarget) }, 'Copy the link')),
    ];
  }, { wide: true });
}

// ---------- settings ----------

// "a, b and c"
const andList = parts => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]);
// What a backup brought back, from store.restoreBackup's counts: "Restored 3 things and 1 bag."
function restored(n) {
  const parts = [[n.things, 'thing'], [n.bags, 'bag'], [n.jobs, 'job'], [n.lists, 'list of jobs', 'lists of jobs'], [n.occasions, 'occasion'], [n.trips, 'trip']]
    .filter(([k]) => k).map(([k, one, many]) => plural(k, one, many));
  return parts.length ? `Restored ${andList(parts)}.` : 'Nothing in it that isn’t here already.';
}

// The countries to pick home from, saved as it's picked. Typed into ("por" for Portugal), it waits for the typing to
// stop before the page is drawn again (and then(cc) is told): a new picker wouldn't get the letters after the first.
// With guess, it starts on the guess at home as an option of its own, so picking that same country saves it too: a
// picker only says when what's picked changes.
let homeKeyed = false, homeT = null;
function homeSelect(attrs, cc, then = () => {}, guess = false) {
  const countries = Object.keys(PLUGS).map(c => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1]));
  return h('select', {
    ...attrs,
    onpointerdown: () => { homeKeyed = false; },
    onkeydown: e => { if (e.key.length === 1 || /^(Arrow|Home$|End$|Page)/.test(e.key)) homeKeyed = true; },
    onchange: e => {
      const to = e.target.value;
      store.apply(x => M.setPref(x, 'home', to));
      const done = () => { render(); then(to); };
      clearTimeout(homeT);
      if (homeKeyed) homeT = setTimeout(done, 1000); else done();
    } }, guess ? h('option', { value: '', disabled: true, selected: true }, `${countryName(cc)} (a guess)`) : null,
    countries.map(([c, n]) => h('option', { value: c, selected: !guess && c === cc }, n)));
}

// What else can leave this browser, from what this one offers: Google Drive where it's ready, and everywhere but an
// iPhone or iPad, Open in Google Calendar, which sends Google the trip (the trip screen shows it there).
const aboutUnless = () => {
  const ways = [drive.ready ? 'turn on Google Drive' : '', !apple && !single ? 'tap Open in Google Calendar' : ''].filter(Boolean);
  return ways.length ? ' unless you ' + ways.join(' or ') : '';
};

function settingsView() {
  clearTimeout(homeT);
  const d = doc(), home = R.home(d), u = R.units(d), l = R.laundry(d);
  const homeSet = !!M.pref(d, 'home', '');
  const driveHost = h('section', { class: 'card drive' });
  const atDrive = toDrive;
  toDrive = '';
  queueMicrotask(() => {
    drive.card(driveHost, { bring: atDrive === 'bring' && !drive.isOn() });
    // From the first screen: to the Drive card, under the top bar, with its button ready to tap. The card draws
    // again when Google's sign-in has loaded, button and all, so the focus goes to the new one, until it's
    // somewhere else or the screen has gone.
    if (!atDrive || driveHost.hidden) return;
    window.scrollTo(0, driveHost.getBoundingClientRect().top + scrollY - document.querySelector('.bar').offsetHeight - 12);
    drive.watch(() => {
      const at = document.activeElement, free = !at || at === document.body || at === main || (at.tagName === 'H1' && main.contains(at));
      if (!driveHost.isConnected || (!free && !driveHost.contains(at))) return false;
      driveHost.querySelector('button')?.focus({ preventScroll: true });
    }, () => driveHost.isConnected);
  });
  // Erasing this device leaves the Google Drive copy alone, so with Drive on it says so, before and after. Drive can
  // be turned on or off while this is on screen.
  const zone = h('div', { class: 'danger-zone' });
  let zoneOn = null;
  const drawZone = () => {
    const on = drive.isOn();
    if (on === zoneOn) return;
    zoneOn = on;
    zone.replaceChildren(
      confirmBtn('Erase everything on this device', on ? 'Tap again: your Google Drive copy stays' : 'Tap again to erase it all', () => {
        const kept = drive.isOn();
        drive.stop();
        store.erase();
        go('#/');
        toast(kept ? 'Erased from this device. Your Google Drive copy is still there.' : 'Erased. Carry On starts fresh on this device.');
      }),
      // A device still saving makes the folder and its file again at its next sync (sync.js folder() and create()).
      on ? h('p', { class: 'muted small' }, 'To remove it from Drive too, stop saving on your other devices first, then delete the Carry On folder there: a device still saving puts it back.') : '');
  };
  drawZone();
  queueMicrotask(() => drive.watch(() => { if (!zone.isConnected) return false; drawZone(); }, () => zone.isConnected));
  // In a Safari tab, Safari's week on the Backup card, while Drive is off (turned on or off here, it says so at once).
  const safariHere = safariTab && !single ? h('p', { class: 'small', hidden: !inSafari() }, safariWords()) : null;
  if (safariHere) queueMicrotask(() => drive.watch(() => { if (!safariHere.isConnected) return false; safariHere.hidden = !inSafari(); }, () => safariHere.isConnected));
  let file;
  return [
    h('a', { class: 'crumb', href: '#/' }, h('span', { html: ICONS.back }), 'Trips'),
    h('div', { class: 'page-head' }, h('h1', {}, 'Settings')),
    h('section', { class: 'card' },
      h('h2', {}, 'Home'),
      h('label', { class: 'field' }, h('span', {}, 'You live in'),
        homeSelect({ 'data-key': 'home' }, home)),
      h('p', { class: 'muted small' }, homeSet ? '' : 'Guessed from this browser’s language settings. ',
        // The US and its territories count as home for each other, apart from American Samoa, and so do the UK, France
        // and Denmark with theirs (rules.js sameHome).
        R.abroadFrom(home),
        homeSet ? ' Plug adapters are worked out from home’s plugs.' : '')),
    h('section', { class: 'card' },
      h('h2', {}, 'Temperatures'),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Temperatures' },
        ['F', 'C'].map(k => h('button', { type: 'button', 'data-key': 'units:' + k, 'aria-pressed': String(u === k), onclick: () => apply(x => M.setPref(x, 'units', k)) }, k === 'F' ? '°F' : '°C')))),
    h('section', { class: 'card' },
      h('h2', {}, 'Laundry'),
      h('p', { class: 'muted small' }, 'Things you need one of each day (socks, say) stop at this many, for longer trips where you’ll do laundry.'),
      h('div', { class: 'stepper' },
        // At either end the button only looks disabled, so it keeps the focus.
        h('button', { type: 'button', class: 'icon-btn', 'data-key': 'laundry:-', 'aria-label': 'One fewer', 'aria-disabled': l <= 1 ? 'true' : null, onclick: () => { if (l > 1) apply(x => M.setPref(x, 'laundry', l - 1)); } }, '−'),
        h('output', {}, plural(l, 'day')),
        h('button', { type: 'button', class: 'icon-btn', 'data-key': 'laundry:+', 'aria-label': 'One more', 'aria-disabled': l >= 30 ? 'true' : null, onclick: () => { if (l < 30) { applyCounting(x => M.setPref(x, 'laundry', l + 1)); render(); } } }, '+'))),
    driveHost,
    h('section', { class: 'card' },
      h('h2', {}, 'Backup'),
      // The one-file copy can't download a file, only bring one in.
      h('p', { class: 'muted small' }, single ? ['Bring in a backup saved at ', h('span', { class: 'nowrap' }, 'carry-on.junkdrawer.works'), '. This copy can’t save one; send your list as a link from My list instead.']
        : 'A file with your list and trips, to keep or to bring to another browser. Restoring adds what’s in it; nothing here is lost.'),
      safariHere,
      h('div', { class: 'stack' },
        // Said, as a download can show only as a small icon in the address bar (Safari on an iPhone).
        single ? null : h('button', { type: 'button', class: 'btn', onclick: () => {
          const name = `carry-on-${today()}.json`;
          const a = h('a', { href: URL.createObjectURL(new Blob([store.backup()], { type: 'application/json' })), download: name });
          document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 60000);
          toast(`Saved ${name}. Restore from a backup brings it back, here or in another browser.`);
        } }, 'Save a backup'),
        h('label', { class: 'btn file' }, 'Restore from a backup', file = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => {
          const f = file.files[0];
          if (!f) return;
          // Undo puts back everything it brought or changed (model.js undoReplace), here and, with Drive on, everywhere.
          // The list as it was is taken once the file is read, so what a sync brought while it was being read isn't
          // counted as the backup's, and taken away by Undo.
          try {
            const text = await f.text(), was = store.current(), n = store.restoreBackup(text), now = store.doc;
            render(); drive.changed();
            toast(restored(n), Object.values(n).some(Boolean) ? { label: 'Undo', run: () => apply(d => M.undoReplace(d, was, now)) } : undefined);
          } catch (e) { toast(e.message); }
          file.value = '';
        } })))),
    h('section', { class: 'card' },
      h('h2', {}, 'About'),
      h('p', { class: 'small' }, 'Forecasts, past weather and place search come from ', h('a', { href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener' }, 'Open-Meteo'), `. Looking up a trip sends its places and dates there; nothing else of yours leaves this browser${aboutUnless()}. Plug types are from the IEC’s list of world plugs.`),
      // Every rule in weather.js summarize(), with no break between a number and its unit.
      h('p', { class: 'small muted' }, 'Hot means a high of 28\u00a0°C or more (over 82\u00a0°F); cool, a low of 13\u00a0°C (55\u00a0°F) or less; cold, a low of 4\u00a0°C (39\u00a0°F) or less, or highs that average 10\u00a0°C (50\u00a0°F) or less. Cold comes instead of cool, except on a trip of 8 days or more with lows between 4 and 13\u00a0°C (39 and 55\u00a0°F) on at least 3 days, which brings both. Rain means a 50% chance of rain or more, or 3\u00a0mm (0.1\u00a0in) or more, on any day; for typical weather, rain on 3 days in 10. Snow means 0.5\u00a0cm (0.2\u00a0in) or more on any day; for typical weather, snow on 3 days in 20. Some sun means a UV index of 3 or more, which brings sunscreen, and strong sun 6 or more, which brings the sun hat too; for typical weather, the UV index is estimated from how high the sun gets there and how sunny those days were. Snow likely at a place 1,500\u00a0m (4,900\u00a0ft) up or higher counts as strong sun too.')),
    zone,
  ];
}

// ---------- saving that fails ----------

// While this browser won't save (its storage is full, or it keeps nothing for sites), a line under the top bar says
// so, on every screen, where no toast can cover it: till a save goes through, what's changed is only in this page, and
// in Google Drive if it's on (sync.js reads what's on screen). It's an alert, put on the page when it's needed, so a
// screen reader says it then.
const saveLine = h('p', { class: 'save-fail', role: 'alert' });
let saveSaid = '';
// Since when, as the kept forecast says it: "2:11 AM" today, "yesterday, 2:11 AM", or the date further back.
function since(t) {
  const time = new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), day = D.today(new Date(t));
  return day === today() ? time : `${day === D.add(today(), -1) ? 'yesterday' : D.short(day)}, ${time}`;
}
function showSaving() {
  const f = store.failing, at = f && since(f.since), cloud = drive.isOn();
  const said = !f ? '' : (f.why === 'full' ? 'full ' + at : 'blocked') + (cloud ? ' drive' : '');
  if (said === saveSaid) return;
  saveSaid = said;
  if (!f) { saveLine.remove(); return; }
  // The one-file copy can't save a backup (nor has it Google Drive).
  const backup = (words, after) => (single ? '' : [' ', h('a', { href: '#/settings' }, words), after]);
  saveLine.replaceChildren(...(f.why === 'full'
    ? cloud ? ['Carry On can’t save in this browser: storage is full. Changes still go to Google Drive while you’re online;', backup('Save a backup in Settings', ' too.')]
      : [`Carry On can’t save in this browser: storage is full. Changes since ${at} go when this page closes.`, backup('Save a backup in Settings', '.')]
    : [cloud ? 'This browser isn’t letting Carry On keep anything here. Changes still go to Google Drive while this page is open and you’re online.'
      : 'This browser isn’t letting Carry On keep anything, so changes go when this page closes.']).flat());
  if (!saveLine.isConnected) document.querySelector('.bar')?.append(saveLine);
}

// ---------- starting up ----------

setupSheet();
drive.chip(document.getElementById('cloud'));
// Google Drive reads and writes the store's working copy, so while this browser can't save, the changes still go to
// Drive and what Drive brings still shows; meanwhile Drive's copy is read again after a reload, as what was saved here
// may not hold it. Every change goes to Drive, saved here or not; what Drive brought doesn't (it would only start
// another sync).
let hadList = null;
drive.source(() => store.current(), text => { hadList ??= M.hasList(doc()); store.take(text); }, () => !store.failing);
store.onSave(r => { if (r !== 'synced') drive.changed(); showSaving(); });
// Drive turned on or off changes what the line says.
drive.watch(() => showSaving());
// A list arriving from Drive on a phone that had none: say so, and go to the trips.
drive.onUpdate(() => {
  const had = hadList ?? M.hasList(doc());
  hadList = null;
  if (!had && M.hasList(doc())) { toast('Your list is here from Google Drive.'); go('#/'); } else redraw();
});
window.addEventListener('storage', e => { if (e.key === 'carry-on' || e.key === 'carry-on.device') { store.reload(); redraw(); } });
// Back to a page the browser kept in memory (after the footer's links, say): it missed whatever was saved meanwhile.
window.addEventListener('pageshow', e => { if (e.persisted) { store.reload(); render(); } });
window.addEventListener('hashchange', onHash);
// A new day can change which trips are coming up, and old weather gets looked up again. Going into the background
// (or away), a trip half planned is kept, with whatever's half typed in its place boxes.
document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); askAwake(); } else keepDraft(); });
window.addEventListener('pagehide', keepDraft);
// Back online: what couldn't be looked up is looked up now, not a minute after the last try, and what the failed
// lookups said goes.
window.addEventListener('online', () => {
  for (const k in wxTried) delete wxTried[k];
  for (const k in wxErr) delete wxErr[k];
  redraw();
});
const linked = location.hash.startsWith('#list=');
render();
if (!linked) reopenKept();

if ('serviceWorker' in navigator && !single && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});

// For the tests and the screenshots.
window.carryOn = { store, M, R, D, render, redraw, watchers: drive.watchers };
