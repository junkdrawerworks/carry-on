// Small page helpers: making elements, the toast, and the bottom sheet.

// h('button', { class: 'btn', onclick: f }, 'Text', child, [more], null)
export function h(tag, props, ...kids) {
  const el = tag === 'svg' || tag === 'path' || tag === 'circle' ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.setAttribute('class', v);
    else if (k === 'html') { const icon = iconCopy(v); if (icon) el.append(icon); else el.innerHTML = v; }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'selected' || k === 'indeterminate') el[k] = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false || k === '') continue;
    if (Array.isArray(k)) add(el, k);
    else el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}

export const icon = (paths, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${paths}</svg>`;
export const ICONS = {
  list: icon('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="3"/>'),
  gear: icon('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/>'),
  plus: icon('<path d="M12 5v14M5 12h14"/>', 'stroke-width="2.4"'),
  more: icon('<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>'),
  check: icon('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 'stroke-width="3"'),
  edit: icon('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>'),
  back: icon('<path d="M15 5l-7 7 7 7"/>', 'stroke-width="2.4"'),
  refresh: icon('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>'),
  up: icon('<path d="M6 15l6-6 6 6"/>', 'stroke-width="2.4"'),
  down: icon('<path d="M6 9l6 6 6-6"/>', 'stroke-width="2.4"'),
  close: icon('<path d="M6 6l12 12M18 6L6 18"/>', 'stroke-width="2.4"'),
};
// A trip draws a tick and a ⋯ for every row, every time: each icon is read from its text once, and copied after that.
const iconsRead = new Map(Object.values(ICONS).map(v => [v, null]));
function iconCopy(v) {
  if (!iconsRead.has(v)) return null;
  let t = iconsRead.get(v);
  if (!t) { t = document.createElement('template'); t.innerHTML = v; iconsRead.set(v, t); }
  return t.content.cloneNode(true);
}

// ---------- toast ----------
// It goes after a few seconds (a long one, such as what an edit changed on a trip's list, stays about as long as it
// takes to read, up to eight), or about eight with an Undo, but waits while the pointer is on it or it has the focus.
// A screen reader hears it from a live region that's on the page from the start (MDN, "ARIA live regions"), and the
// sheet's own while a sheet is open, since the rest of the page is hidden then; the words go in a moment after it's
// emptied, so they're heard as new.
let toastT = null, sayT = null, toastLeft = 0, toastEnd = 0, paused = false;
// The last toast's action and when it came, for toastKeep, and a toast waiting for one with an Undo to go (toastNext).
let last = { action: undefined, at: 0 }, next = null;
// What the Undo showing does, for Ctrl+Z (⌘Z on a Mac): from the keyboard, Undo is otherwise past the rest of the
// page, and the toast goes in eight seconds. Whether the last thing done was with a key or a pointer, so a screen
// reader using the keyboard hears that it can.
let undoNow = null, byKeys = false;
const mac = /mac|iphone|ipad|ipod/i.test(navigator.userAgentData?.platform || navigator.platform || '');
// An iPhone or iPad (an iPad's Safari says it's a Mac, but a Mac has no touch screen).
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const lives = () => ['said', 'sheetSaid'].map(id => document.getElementById(id));
function hideToast() {
  document.getElementById('toast').hidden = true;
  undoNow = null;
  for (const live of lives()) live.textContent = '';
  if (next) toast(next.msg, next.action);
}
// Into the live region (the sheet's, while one is open), emptied first and filled a moment later so it's heard as new.
// say() is that without a toast, for words a screen reader needs and the screen shows already; a toast after it wins.
export const say = msg => speak(msg);
function speak(msg) {
  const [page, inSheet] = lives(), live = document.getElementById('sheet').open ? inSheet : page;
  page.textContent = inSheet.textContent = '';
  clearTimeout(sayT);
  sayT = setTimeout(() => { live.textContent = msg; }, 50);
}
function hideIn(ms) {
  clearTimeout(toastT);
  toastEnd = Date.now() + ms;
  if (!paused) toastT = setTimeout(hideToast, ms);
}
function pause(on) {
  if (on === paused || document.getElementById('toast').hidden) return;
  paused = on;
  if (on) { clearTimeout(toastT); toastLeft = toastEnd - Date.now(); } else hideIn(Math.max(toastLeft, 1500));
}
export function toast(msg, action) {
  last = { action, at: Date.now() };
  next = null;
  undoNow = null;
  const el = document.getElementById('toast');
  // The control on the page the keyboard was on as it came, which Undo puts the focus back on.
  const had = document.activeElement, from = had && onPage(had) ? had.dataset.key : '';
  placeToast();
  // Something being typed on the page (My list's add box keeps the focus for the next thing) is just above a phone's
  // keyboard, where the toast would cover it, so the toast goes under the top bar.
  const a = document.activeElement, top = !document.getElementById('sheet').open && !!a?.matches('input[type="text"], input[type="search"], textarea') && !a.closest('#sheet');
  el.classList.toggle('top', top);
  // However tall the bar is now: the line saying saving fails makes it taller.
  const bar = document.querySelector('.bar');
  el.style.top = top && bar ? `${Math.round(bar.getBoundingClientRect().bottom) + 8}px` : '';
  el.replaceChildren(h('span', {}, msg));
  const undo = action?.label === 'Undo';
  if (action) {
    const shown = Date.now();
    const run = () => {
      paused = false;
      hideToast();
      action.run();
      // From the keyboard, back to where the focus was as the toast came (Tab took it on past the rest of the page to
      // reach Undo), or else to the place on the page it was at last.
      const a = document.activeElement;
      if (!a || a === document.body || !a.isConnected || el.contains(a)) (byKey(document, from) || byKey(document, place))?.focus({ preventScroll: true });
    };
    // Undo ignores taps for its first moment, so a second tap meant for the list can't land on it.
    el.append(h('button', { type: 'button', 'aria-keyshortcuts': undo ? 'Control+Z Meta+Z' : null, title: undo ? `Undo (${mac ? '⌘Z' : 'Ctrl+Z'})` : null, onclick: () => { if (Date.now() - shown >= 400) run(); } }, action.label));
    if (undo) undoNow = run;
  }
  el.hidden = false;
  paused = false;
  hideIn(action ? 8000 : Math.min(8000, Math.max(3000, String(msg).length * 60)));
  speak(undo && byKeys ? `${msg} ${mac ? 'Command' : 'Control'} Z undoes it.` : msg);
}

// When the last toast came, so something waiting to be said can tell whether something else was said since.
export const toastedAt = () => last.at;

// Ctrl+Z (⌘Z) presses the Undo showing, unless something's being typed, where it undoes the typing as usual.
document.addEventListener('keydown', e => {
  byKeys = true;
  const z = e.key?.length === 1 && /[a-z]/i.test(e.key) ? e.key.toLowerCase() === 'z' : e.code === 'KeyZ';
  if (!undoNow || !z || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.isComposing || document.getElementById('toast').hidden) return;
  const a = document.activeElement;
  if (a?.isContentEditable || a?.matches?.('textarea, select, input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"], [type="range"], [type="color"], [type="file"])')) return;
  e.preventDefault();
  undoNow();
}, true);
document.addEventListener('pointerdown', () => { byKeys = false; }, true);

// A toast that would take an Undo away waits until it goes (its time is up, or Undo is tapped), unless something
// else is said first: what an edit changed on a trip's list waits for "Socks needs more now… Undo".
export function toastNext(msg, action) {
  const el = document.getElementById('toast');
  if (!el.hidden && el.querySelector('button')) next = { msg, action }; else toast(msg, action);
}

// A toast that follows straight on from another, in the same tap, keeps that one's action: when a whole bag packed
// finishes the trip, "Everything is packed" takes the place of what the bag said, and its Undo stays.
export const toastKeep = msg => toast(msg, Date.now() - last.at < 300 ? last.action : undefined);

// An open sheet covers the rest of the page, so the toast goes inside it while it's open, and Undo stays in reach.
function placeToast() {
  const el = document.getElementById('toast'), dlg = document.getElementById('sheet');
  if (dlg.open && el.parentNode !== dlg) dlg.append(el);
  else if (!dlg.open && el.parentNode === dlg) dlg.before(el);
}

// ---------- where the focus goes back to ----------
// The page and an open sheet are drawn afresh after most taps, so each control that lasts through that has a
// data-key, and the focus goes back to the new one with the same key. Safari doesn't focus a button that's clicked
// (MDN, <button>, "Clicking and focus"), so the control with a key clicked last is kept here too, until the focus or
// a key goes somewhere else. Not a text box: putting the focus in one would bring up a phone's keyboard.
export const tapped = { key: '', el: null };
// And the key of the last control on the page (not in a sheet) that had the focus or was tapped.
let place = '';
const forget = () => { tapped.key = ''; tapped.el = null; };
const onPage = el => el.dataset?.key && !el.closest('#sheet, #toast');

// ---------- a quick second tap ----------
// A sheet's button closes the sheet, a ⋯ opens one, and Make my list draws the trip, all within the tap: so the
// second tap of a quick double tap would land on whatever is there now (the row under the button, a button in the
// sheet just opened, a chip on the new screen) and do that too, unsaid, with an Undo for the first tap only. A tap
// that comes that soon after one that opened, closed or changed the sheet or changed the screen, at the same spot,
// is that double tap, and goes nowhere. Quick taps that leave the sheet and the screen as they were (a tick ticked
// and unticked, the choices in What this trip calls for, the laundry stepper) are all taken; so is every mouse click
// but a double-click's second, and every key. The toast's Undo has a wait of its own (toast). How soon goes by when
// the finger came down (the event's own time), not when the click is handled: on a slow phone the first tap's drawing
// can hold the second one back past the wait, and it would land on the new screen all the same.
const QUICK_MS = 350, NEAR_PX = 40;
let sheets = 0, screens = 0, down = null, lastTap = null;
// render() says when it draws a new screen (Back can change it with the address the same), and so does a tap that
// opens rows where the finger is (a packed bag's one line): a second tap would land on a row there.
export const newScreen = () => { screens++; };
const scene = () => `${document.getElementById('sheet')?.open}|${sheets}|${location.hash}|${screens}`;
document.addEventListener('pointerdown', e => { down = { type: e.pointerType, x: e.clientX, y: e.clientY, at: e.timeStamp || performance.now() }; }, true);
document.addEventListener('keydown', () => { lastTap = null; }, true);
document.addEventListener('click', e => {
  // A click from a key, or from the page's own code, has no taps to count (UI Events, "detail").
  if (!e.detail || !down) return;
  const was = lastTap, here = scene();
  const finger = down.type === 'touch' || down.type === 'pen';
  lastTap = { at: down.at, x: down.x, y: down.y, type: down.type, scene: here };
  if (!was || was.type !== down.type || !(finger || e.detail > 1)) return;
  if (down.at - was.at < QUICK_MS && Math.hypot(down.x - was.x, down.y - was.y) < NEAR_PX && here !== was.scene) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);

document.addEventListener('click', e => {
  const el = e.target.closest?.('[data-key]');
  if (el && !el.matches('input[type="text"], input[type="search"], textarea')) { tapped.key = el.dataset.key; tapped.el = el; } else forget();
  if (el && onPage(el)) place = el.dataset.key;
}, true);
document.addEventListener('keydown', forget, true);
document.addEventListener('focusin', e => {
  if (e.target !== tapped.el) forget();
  if (onPage(e.target)) place = e.target.dataset.key;
}, true);
// The key of the control that was pressed: the one clicked, or else the one with the focus, inside box.
export function pressedKey(box) {
  if (tapped.el && box.contains(tapped.el)) return tapped.key;
  const a = document.activeElement;
  return a && box.contains(a) ? a.dataset?.key || '' : '';
}
export const byKey = (box, key) => (key ? box.querySelector(`[data-key="${CSS.escape(key)}"]`) : null);

// ---------- bottom sheet ----------
// sheet('Title', body => [...nodes]) opens it; the body function gets a close() to call. The title can be nodes too
// (a bag's picture, hidden from a screen reader, and its name).
let onClose = null;
// The control the sheet was opened from, and on which screen. Closing the sheet puts the focus back on it, but the
// page is often drawn afresh while the sheet is open, and in Safari it never had the focus, so it's found by its key.
let opener = '', openedAt = '';
function backToOpener() {
  const dlg = document.getElementById('sheet');
  if (opener && !dlg.open && location.hash === openedAt && document.activeElement?.dataset?.key !== opener) byKey(document, opener)?.focus({ preventScroll: true });
}
export function sheet(title, build, { wide = false, done } = {}) {
  const dlg = document.getElementById('sheet');
  const body = dlg.querySelector('.sheet-body');
  const close = () => { if (dlg.open) { dlg.close(); backToOpener(); } };
  // Drawn again while open, after a tap inside it: the focus stays on what was tapped.
  const again = dlg.open ? pressedKey(dlg) : '';
  if (!dlg.open) {
    // Opened as another one closes (Next on Paste a list, say): the dialog says it closed only after this one is
    // open, and that word is for the one gone, whose own done runs now (the 'close' listener lets it pass).
    if (onClose) { const f = onClose; onClose = null; f(); }
    opener = pressedKey(document.body); openedAt = location.hash;
  }
  onClose = done || null;
  dlg.classList.toggle('wide', wide);
  body.replaceChildren(
    h('div', { class: 'sheet-top' },
      h('h2', { id: 'sheetTitle' }, title),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', html: ICONS.close, onclick: close })),
    ...[build(close)].flat(Infinity).filter(x => x !== null && x !== undefined && x !== false));
  // A sheet opens at its top. The sheet keeps where the last one was scrolled to, and with its title row staying
  // in view, putting the focus on the close button no longer scrolls back up.
  const fresh = !dlg.open;
  if (fresh) { dlg.showModal(); dlg.scrollTop = 0; sheets++; }
  placeToast();
  const same = byKey(body, again), first = body.querySelector('[autofocus]');
  if (same) same.focus({ preventScroll: true }); else if (first) first.focus();
  // With nothing to type into first, a new sheet starts at its title, so a screen reader starts there too, rather
  // than on Close, which the browser would pick (and ring, when a link opened the sheet before any tap).
  else if (fresh) { const top = body.querySelector('#sheetTitle'); top.tabIndex = -1; top.focus({ preventScroll: true }); }
  return close;
}
export function closeSheet() { const dlg = document.getElementById('sheet'); if (dlg.open) dlg.close(); }

export function setupSheet() {
  const dlg = document.getElementById('sheet'), t = document.getElementById('toast');
  t.addEventListener('pointerenter', () => pause(true));
  t.addEventListener('pointerleave', () => pause(false));
  t.addEventListener('focusin', () => pause(true));
  t.addEventListener('focusout', () => pause(false));
  // A tap on the dimmed page around the sheet closes it.
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
  // An iPhone or iPad puts its keyboard over the page rather than making it shorter (Safari doesn't take
  // interactive-widget: MDN's browser compatibility data for the viewport meta), so a sheet's Save or Next could sit
  // under it. While something in the sheet is being typed into, the sheet is lifted by how much of the screen the
  // keyboard covers: the page's height below what's in view (window.visualViewport, which shrinks with the keyboard and
  // moves down when Safari scrolls what's in view), and kept to the height in view. Not when zoomed in, where what's in
  // view is smaller for that instead, and not elsewhere: Chrome on Android makes the page shorter, as it's asked to.
  const vv = window.visualViewport;
  const lift = () => {
    const f = document.activeElement;
    const typing = dlg.open && dlg.contains(f) && f.matches('textarea, input:not([type="checkbox"], [type="radio"], [type="button"], [type="file"], [type="range"], [type="color"])');
    const kb = ios && vv && typing && Math.abs(vv.scale - 1) < 0.01 ? Math.round(innerHeight - vv.height - vv.offsetTop) : 0;
    const on = kb > 80;
    dlg.classList.toggle('kb', on);
    for (const [k, v] of [['--kb', kb], ['--kb-top', Math.round(vv?.offsetTop || 0)], ['--kb-room', Math.round(vv?.height || 0)]]) {
      if (on) dlg.style.setProperty(k, v + 'px'); else dlg.style.removeProperty(k);
    }
  };
  // With the keyboard up, Chrome on Android makes the page shorter, and it counts a field behind the sheet's title
  // or its buttons as in view, so the field being typed in is brought clear of them here (the sheet's
  // scroll-padding says how far). On an iPhone, the sheet is lifted first.
  (window.visualViewport || window).addEventListener('resize', () => {
    lift();
    const f = document.activeElement;
    if (dlg.open && dlg.contains(f) && f.matches('input, textarea, select')) f.scrollIntoView({ block: 'nearest' });
  });
  if (ios && vv) {
    vv.addEventListener('scroll', lift);
    dlg.addEventListener('focusin', lift);
    dlg.addEventListener('focusout', () => setTimeout(lift));
  }
  // Open again by the time it says it closed: that was the sheet before, and this one's done waits for its own close.
  dlg.addEventListener('close', () => { lift(); placeToast(); if (dlg.open) return; backToOpener(); const f = onClose; onClose = null; if (f) f(); });
  // Enter in a text box inside a sheet presses its main button rather than closing it.
  dlg.addEventListener('submit', e => { e.preventDefault(); dlg.querySelector('.sheet-body .btn.primary:not([disabled])')?.click(); });
  // A sheet with more than one text box and no submit button isn't submitted by Enter at all (HTML Living Standard,
  // 4.10.21.2 Implicit submission), so Enter in a one-line box presses the main button here instead, and in a box of
  // a few lines for what's one line in the end (a Note: data-enter="save").
  dlg.addEventListener('keydown', e => {
    const t = e.target;
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
    const line = t instanceof HTMLInputElement ? t.type === 'text' || t.type === 'search' : t instanceof HTMLTextAreaElement && t.dataset.enter === 'save';
    if (!line) return;
    e.preventDefault();
    dlg.querySelector('.sheet-body .btn.primary:not([disabled])')?.click();
  });
}

// A button that asks for a second tap before doing something it can't undo. The second tap counts only once its
// words have had a moment to be read: a quick double tap, a double-click (Windows waits 500 ms for one by default)
// or a held Enter key repeating is the first tap alone, and the button stays asking.
const READ_MS = 600;
export function confirmBtn(label, again, run, cls = 'btn danger') {
  let armed = false, armedAt = 0, t = null;
  const b = h('button', { type: 'button', class: cls, onclick: () => {
    if (!armed) { armed = true; armedAt = performance.now(); b.textContent = again; clearTimeout(t); t = setTimeout(() => { armed = false; b.textContent = label; }, 4000); return; }
    if (performance.now() - armedAt < READ_MS) return;
    clearTimeout(t); run();
  } }, label);
  return b;
}
