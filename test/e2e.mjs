// Uses the app in Chromium through the real page:  node test/e2e.mjs  (needs Playwright)
// Someone starts from the starter list, plans a trip to Lisbon and packs for it: the forecast, the place and
// the occasions decide what's on the list, things get ticked, left off, added and moved, and the coming-home
// pass lists only what went. A trip too far off for a forecast gets typical weather; one with no connection is
// set by hand. The list is changed, sent as a link and opened on another phone, a list is pasted in, what's typed
// stays put while the page redraws, quick taps tick what was tapped, finishing the packing says so, and two phones
// share one list and its ticks through a stand-in Google Drive (test/fake-google.mjs). One visit is enough to open a
// trip offline or on a connection that isn't answering, a new release replaces the whole offline copy, and the
// one-file copy is built and opened from the disk.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { openMeteo, calls } from './fixture.mjs';
import { fakeGoogle } from './fake-google.mjs';
import { encodeList } from '../js/share.js';
import * as Model from '../js/model.js';
import { starterList } from '../js/starter.js';
import { forecastEdge } from '../js/weather.js';
import { today as localToday, num } from '../js/days.js';

const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require(join(execSync('npm root -g').toString().trim(), 'playwright')); }
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
// The server answers the way GitHub Pages does: a browser may keep each file for ten minutes, and asks again by its
// ETag. `net` is the connection: 'up', 'down' (the server drops every connection), 'stalled' (a train, a captive
// wifi: it takes each request and holds on to it), 'files stalled' (it answers for a page, then holds on to the files
// the page loads) or 'scripts stalled' (it holds on to the scripts only). With `release` set it serves the next
// release (see the offline copy's section); with `release` 'files', a next release that changes the css and js but
// not index.html. Open-Meteo and Google are stand-ins routed in each browser context, so none of this touches them.
let net = 'up', release = false, lastAsked = 0;
const held = [];
const server = createServer((req, res) => {
  lastAsked = Date.now();
  const path = new URL(req.url, 'http://x').pathname;
  if (net === 'down') { req.socket.destroy(); return; }
  if (net === 'stalled' || (net === 'files stalled' && !/(\/|\.html)$/.test(path)) || (net === 'scripts stalled' && path.endsWith('.js'))) {
    held.push([req, res]);
    return;
  }
  serve(req, res);
}).listen(0);
async function serve(req, res) {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  let body;
  try { body = await readFile(join(root, path)); } catch { res.writeHead(404); res.end(); return; }
  if (release && path === '/sw.js') body = Buffer.from(String(body).replace(/const FILES = '[0-9a-f]*'/, "const FILES = 'next'"));
  else if (release && /\.(css|js)$/.test(path)) body = Buffer.concat([body, Buffer.from('\n/* the next release */\n')]);
  if (release === true && path === '/index.html') body = Buffer.concat([body, Buffer.from('<!-- the next release -->\n')]);
  const etag = `"${createHash('sha1').update(body).digest('hex').slice(0, 16)}"`;
  const head = { etag, 'cache-control': 'max-age=600', 'content-type': TYPES[extname(path)] || 'text/html' };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, head); res.end(); return; }
  res.writeHead(200, head);
  res.end(body);
}
const base = `http://localhost:${server.address().port}/`;
const origin = base.slice(0, -1);
// The connection comes back: the held requests are answered (as things are now, before `release` next changes). The
// page asks for more than six files at once, and the browser keeps only six connections to a server like this one
// (GitHub Pages speaks HTTP/2, which has no such limit), so the rest wait in the browser and reach the server only now:
// it waits till nothing has come for half a second (10 s at most), so they don't land in the next check and hold it up.
const unstall = async () => {
  net = 'up';
  await Promise.all(held.splice(0).map(([req, res]) => serve(req, res)));
  for (const end = Date.now() + 10000; Date.now() - lastAsked < 500 && Date.now() < end;) await new Promise(r => setTimeout(r, 100));
};

const browser = await pw.chromium.launch();
const problems = [];
const ALLOWED = /^https:\/\/(geocoding-api|api|archive-api)\.open-meteo\.com\/|^https:\/\/(accounts\.google\.com|www\.googleapis\.com)\//;

// desk: a computer instead, 1280 by 800, with a mouse and a keyboard and no touch screen.
async function phone({ weather = {}, google = null, sw = 'block', mobile = false, desk = false, userAgent, init } = {}) {
  const screen = desk ? { viewport: { width: 1280, height: 800 } } : { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true };
  const ctx = await browser.newContext({ ...screen, isMobile: mobile, serviceWorkers: sw, ...(userAgent ? { userAgent } : {}) });
  if (init) await ctx.addInitScript(init);
  await openMeteo(ctx, weather);
  if (google) await google.install(ctx, { rewrite: { '**/js/sync.js': s => s.replace("['https://carry-on.junkdrawer.works']", `['https://carry-on.junkdrawer.works', '${origin}']`) } });
  const page = await ctx.newPage();
  page.on('pageerror', e => problems.push(e.message));
  // Google's refusals that the stand-in Drive is told to give (403, and 503 for a busy Drive) are the browser's errors
  // too, but they're the test's.
  page.on('console', m => {
    const google = m.location()?.url?.startsWith('https://www.googleapis.com/') && /status of (403|50[0-4])\b/.test(m.text());
    if (m.type() === 'error' && !google && !/status of 401|status of 429|ERR_INTERNET_DISCONNECTED/.test(m.text())) problems.push(m.text());
  });
  page.on('request', r => { const u = r.url(); if (!u.startsWith(base) && !u.startsWith('blob:') && !u.startsWith('data:') && !ALLOWED.test(u)) problems.push('left the site: ' + u); });
  // A request that fails, on the site or to Open-Meteo and Google (anything else has already left the site), but not
  // one made while offline on purpose, or one the page let go of: a search overtaken by the next letter typed, or a
  // load a navigation cut off.
  page.on('requestfailed', r => {
    const u = r.url(), why = r.failure()?.errorText || '';
    if ((u.startsWith(base) || ALLOWED.test(u)) && !/ERR_INTERNET_DISCONNECTED|ERR_ABORTED/.test(why)) problems.push(`failed: ${u} (${why})`);
  });
  await page.goto(base);
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page };
}
const wait = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await fn()) return; await wait(80); }
  throw new Error('timed out waiting for ' + what);
}
// Against the page's own width, not innerWidth: on a phone (isMobile) innerWidth grows to whatever is too wide.
const fits = async (page, where) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `${where} scrolls sideways on a phone`);
const day = (page, n) => page.evaluate(n => window.carryOn.D.add(window.carryOn.D.today(), n), n);
const rowsText = page => page.locator('main .bag .name').allInnerTexts();
const row = (page, name) => page.locator('main .bag li.row', { has: page.locator('.name', { hasText: new RegExp(`^${name}( ×\\d+)?$`) }) });
const sheetOpen = page => page.evaluate(() => document.getElementById('sheet').open);
// Closed, and the page drawn after it: a sheet's switches show at once and the page is drawn just after (drawn, below).
const closeSheet = async page => { await page.keyboard.press('Escape'); await until(async () => !(await sheetOpen(page)), 'the sheet to close'); await drawn(page); };
const more = async (page, name) => { await row(page, name).locator('.more').click(); await until(() => sheetOpen(page), 'the sheet'); };
const toastUndo = async page => { await page.locator('#toast button').waitFor(); await wait(500); await page.click('#toast button'); };
// A button that asks for a second tap (Erase, Delete this trip, a bag's or an occasion's Delete) takes it only once its
// words have changed and had a moment (ui.js confirmBtn): tapped, then again after that. asks: what it says between.
const confirmTwice = async (button, asks) => {
  const was = await button.innerText();
  await button.click();
  await until(async () => (await button.innerText()) !== was, 'the button to ask again', 2000);
  if (asks !== undefined) assert.equal(await button.innerText(), asks);
  await wait(650);
  await button.click();
};
// A tap on a phone's screen, as touches (Chrome DevTools Protocol, Input.dispatchTouchEvent), the way a finger sends
// it, with nothing waited for in between: page.click is a mouse.
const touchTap = async (page, x, y) => {
  page.cdp ||= await page.context().newCDPSession(page);
  await page.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};
const middle = async locator => { const b = await locator.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
// A tick shows on its row at once, and the page is drawn again as soon as the screen has shown it (app.js
// drawAfterPaint): drawn() waits for that, and tickRow() ticks a row and waits for it.
const drawn = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => setTimeout(r))));
const tickRow = async (page, name) => { await row(page, name).locator('.tick').click(); await drawn(page); };
// A luggage tag slides open into its trip (a view transition), and till it's open, a tap or a look at what's at a
// point on the screen finds only the page itself: slid() waits for it to be open.
const slid = page => page.waitForFunction(() => !document.documentElement.matches(':active-view-transition'));

async function planTrip(page, { where, pick = 0, from, to, by = 'Flying', on = [], typed = false }) {
  await page.click('text=Plan a trip');
  await page.fill('#where', where);
  if (typed) {
    await page.locator('.results button', { hasText: 'without looking it up' }).click();
  } else {
    await page.locator('.results button').nth(pick).click();
  }
  await page.fill('#start', await day(page, from));
  await page.fill('#end', await day(page, to));
  await page.locator('.seg button', { hasText: by }).click();
  for (const o of on) await page.locator('.form .chip', { hasText: new RegExp(` ${o}$`) }).click();
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
}

// ================= One phone: the starter list and a trip to Lisbon =================
{
  const { ctx, page } = await phone();
  assert.match(await page.locator('main h1').innerText(), /trip you’re actually taking/i);
  await fits(page, 'the first screen');
  // On a small phone (375 x 667), both ways in are on the first screen.
  await page.setViewportSize({ width: 375, height: 667 });
  for (const b of ['Start with a starter list', 'Paste my own list']) assert.ok((await page.locator('.choices .btn', { hasText: b }).boundingBox()).y + 52 <= 667, `${b} on the first screen`);
  await page.setViewportSize({ width: 390, height: 844 });
  // Hover styles only where a pointer hovers: on a touch screen they stay stuck on whatever was tapped last.
  const hovers = await page.evaluate(() => [...document.styleSheets].flatMap(s => [...s.cssRules]).map(r => r.selectorText || '').filter(t => t.includes(':hover')));
  assert.deepEqual(hovers, ['.jd-foot a:hover, .jd-foot a:focus-visible'], 'hover styles outside @media (hover: hover)');
  await page.click('text=Start with a starter list');
  await page.waitForSelector('text=No trips yet.');

  await planTrip(page, { where: 'Lisb', from: 3, to: 7, on: ['Work'] });
  assert.equal(await page.locator('.pass h1').innerText(), 'LISBON');
  // The pass says when, as the luggage tag does.
  assert.equal(await page.locator('.pass .when').innerText(), 'IN 3 DAYS');
  // Each screen names the page, and a new screen puts the focus on its heading, so a screen reader says where it is.
  assert.equal(await page.title(), 'Lisbon · Carry On');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.tagName, document.activeElement.textContent]), ['H1', 'Lisbon']);
  await page.waitForSelector('.wx-days:not(.wait) li');
  assert.equal(await page.locator('.wx-days:not(.wait) li').count(), 5, 'five days of forecast');
  assert.equal(await page.locator('.wx-head h2').innerText(), 'FORECAST');
  // A screen reader hears each day as a sentence, and the short words and numbers shown are hidden from it.
  const wet = page.locator('.wx-days:not(.wait) li').nth(1);
  assert.match(await wet.locator('.sr-only').textContent(), /^[A-Z][a-z]+day, [A-Z][a-z]+ \d+: rain, high \d+°, low \d+°, 70% chance of rain$/);
  assert.equal(await wet.locator('[aria-hidden="true"]').count(), 5);
  assert.equal(await page.locator('.wx-days .dm').count(), 0, 'a short trip: weekdays alone');
  assert.match(await page.locator('.wx').innerText(), /Blue % is the chance of rain\./);
  let names = await rowsText(page);
  for (const n of ['Passport', 'Plug adapter', 'Umbrella', 'Rain jacket', 'Swimsuit', 'Sunscreen', 'Badge', 'Toothbrush', 'Eye mask and earplugs']) assert.ok(names.includes(n), `${n} is on the list`);
  for (const n of ['Warm coat', 'Snow boots', 'Hiking boots', 'Workout clothes']) assert.ok(!names.includes(n), `${n} is not on the list`);
  assert.ok(names.includes('Socks ×5'), 'socks for five days');
  assert.match(await row(page, 'Umbrella').innerText(), /Rain likely Fri|Rain likely \w{3}/);
  assert.match(await row(page, 'Plug adapter').innerText(), /Type C\/F, 230\u00a0V/);
  assert.match(await page.locator('.bag', { hasText: 'Liquids bag' }).locator('.bag-note').innerText(), /quart bag, for a carry-on/, 'flying: the airport rule');
  const chips = await page.locator('.needs .chip').allInnerTexts();
  for (const c of ['Flying', 'Abroad', 'Different plugs', 'Rain', 'Work']) assert.ok(chips.some(x => x.includes(c)), `${c} chip`);
  // Some sun goes without saying beside Strong sun.
  assert.ok(chips.some(x => x.includes('Strong sun')) && !chips.some(x => x.includes('Some sun')), 'Strong sun, and no Some sun chip');
  // And under the sunscreen, which comes for both, Strong sun's words once.
  const sunWhy = await row(page, 'Sunscreen').locator('small.why').innerText();
  assert.match(sunWhy, /😎 UV up to 7/);
  assert.doesNotMatch(sunWhy, /🌤️/, sunWhy);
  // A chip opens the conditions sheet at its own row.
  const rainChip = page.locator('.needs .chip', { has: page.locator('b', { hasText: /^Rain$/ }) });
  assert.equal(await rainChip.getAttribute('aria-label'), 'Rain: change');
  await rainChip.click();
  await until(() => sheetOpen(page), 'the conditions sheet from the Rain chip', 2000);
  const [rainRow, sheetBox] = [await page.locator('.sheet [data-k="rain"]').boundingBox(), await page.locator('#sheet').boundingBox()];
  assert.ok(rainRow.y > sheetBox.y + 60 && rainRow.y + rainRow.height < sheetBox.y + sheetBox.height, `the Rain row in view (${rainRow.y}, ${sheetBox.y}–${sheetBox.y + sheetBox.height})`);
  assert.match(await page.evaluate(() => document.activeElement.closest('li')?.textContent), /^☔ Rain/, 'with the focus on it');
  await closeSheet(page);
  await fits(page, 'the trip');
  // A screen reader hears a tick by its name and how many, the reasons after it, and a bag's count in words.
  assert.equal(await page.getByRole('checkbox', { name: 'Umbrella', exact: true }).count(), 1);
  assert.equal(await page.getByRole('checkbox', { name: 'Socks, 5', exact: true }).count(), 1);
  assert.match(await page.evaluate(() => { const t = [...document.querySelectorAll('.tick')].find(x => x.textContent.startsWith('Umbrella')); return t.getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id).textContent).join(' '); }), /^☔ Rain likely \w{3}$/);
  assert.equal(await page.locator('.bag', { hasText: 'Liquids bag' }).locator('.count .sr-only').textContent(), '0 of 7 packed');

  // Ticking, and it keeps.
  const total = +(await page.locator('.progress p').innerText()).match(/of (\d+)/)[1];
  await tickRow(page, 'Toothpaste');
  await tickRow(page, 'Phone charger');
  assert.match(await page.locator('.progress p').innerText(), new RegExp(`^2 of ${total}`));
  assert.equal(await row(page, 'Toothpaste').locator('.tick').getAttribute('aria-checked'), 'true');
  await page.reload();
  await page.waitForSelector('.pass h1');
  assert.match(await page.locator('.progress p').innerText(), new RegExp(`^2 of ${total}`));
  assert.ok(!calls.some(c => c.startsWith('archive')), 'a trip in the forecast window needs no history');

  // Left off this trip says what it is, folded or not: not things forgotten.
  const leftSays = () => page.locator('.left .under-head').innerText();
  assert.equal(await page.locator('.left-head').getAttribute('aria-expanded'), 'false');
  assert.equal(await leftSays(), 'On your list, but not what this trip calls for: each says why. Pack any of them anyway.');
  // Leave something off, then put it back.
  await more(page, 'Snacks');
  await page.click('text=Leave it off this trip');
  assert.ok(!(await rowsText(page)).includes('Snacks'));
  assert.equal(await leftSays(), 'On your list, but not what this trip calls for, or that you left off: each says why. Pack any of them anyway.');
  await page.click('.left-head');
  await drawn(page);
  assert.equal(await page.getByRole('heading', { name: /^Left off this trip/ }).locator('button[aria-expanded="true"]').count(), 1, 'Left off is a heading with its button');
  assert.equal(await page.getByRole('button', { name: 'Pack it, Warm coat', exact: true }).count(), 1, 'each button names its thing');
  const left = page.locator('.left .row', { hasText: 'Snacks' });
  assert.match(await left.innerText(), /You left it off this trip/);
  assert.match(await page.locator('.left .row', { hasText: 'Warm coat' }).innerText(), /Only when it’s cold/);
  assert.match(await page.locator('.left .row', { hasText: 'Workout clothes' }).innerText(), /Only for working out/);
  await left.locator('button').click();
  assert.ok((await rowsText(page)).includes('Snacks'));
  // The Undo toast lets taps through to the list under it, and stays in reach over the next sheet. A screen reader
  // hears it from a live region that was on the page from the start.
  await more(page, 'Snacks');
  await page.click('text=Leave it off this trip');
  await until(async () => (await page.locator('#said').textContent()) === 'Snacks is off this trip.', 'the toast in the live region', 2000);
  assert.equal(await page.locator('#said').getAttribute('role'), 'status');
  const words = await page.locator('#toast span').boundingBox();
  await row(page, 'Umbrella').evaluate((el, y) => window.scrollBy(0, el.getBoundingClientRect().top + el.offsetHeight / 2 - y), words.y + words.height / 2);
  const under = () => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('#toast, li.row')?.textContent, [words.x + 8, words.y + words.height / 2]);
  assert.match(await under(), /^Umbrella/, 'the row under the toast’s words takes the tap');
  await more(page, 'Umbrella');
  const undo = await page.locator('#toast button').boundingBox();
  assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.textContent, [undo.x + undo.width / 2, undo.y + undo.height / 2]), 'Undo', 'Undo shows over the sheet');
  assert.ok(Math.round(undo.height) >= 44, 'and is big enough to tap'); // to the pixel: sliding in, it's a hair off
  await wait(500);
  await page.click('#toast button');
  await closeSheet(page);
  assert.ok((await rowsText(page)).includes('Snacks'), 'Undo brought it back');
  // The dialog's close event, which moves the toast back, comes a moment after the sheet closes.
  await until(() => page.evaluate(() => document.getElementById('toast').parentNode === document.body), 'the toast back on the page', 2000);
  // Pack something the rules left off.
  await page.locator('.left .row', { hasText: 'Hiking boots' }).locator('button').click();
  assert.match(await row(page, 'Hiking boots').innerText(), /Added for this trip/);

  // Something just for this trip.
  await page.click('text=Add something for this trip');
  await page.fill('.sheet input[type="text"]', 'Wedding gift');
  await page.selectOption('.sheet select', { label: '🎒 Day bag' });
  await page.click('.sheet .btn.primary');
  assert.match(await page.locator('.bag', { hasText: 'Day bag' }).innerText(), /Wedding gift\s+Just for this trip/);
  // Move one into another bag, this trip only.
  await more(page, 'Sunglasses');
  await page.selectOption('.sheet select', { label: '👕 Clothes' });
  assert.match(await page.locator('.bag', { hasText: 'Clothes' }).innerText(), /Sunglasses\s+In this bag for this trip/);

  // Say it won't rain after all.
  await page.click('.needs .btn');
  await until(() => sheetOpen(page), 'the conditions sheet');
  await page.locator('.auto-list li', { hasText: 'Rain' }).locator('button', { hasText: 'No' }).click();
  await page.evaluate(() => document.getElementById('sheet').scrollBy(0, 2000));
  await closeSheet(page);
  await drawn(page); // its switches show at once, and the trip is drawn just after
  names = await rowsText(page);
  assert.ok(!names.includes('Umbrella') && !names.includes('Rain jacket'), 'no rain gear once rain is off');
  // An occasion added from the same sheet, which opens at its top, not where it was last scrolled to.
  await page.click('.needs .btn');
  await until(() => sheetOpen(page), 'the conditions sheet');
  assert.equal(await page.evaluate(() => document.getElementById('sheet').scrollTop), 0, 'a sheet opens at its top');
  await page.locator('.sheet .chip', { hasText: /Working out$/ }).click();
  await closeSheet(page);
  await drawn(page);
  assert.ok((await rowsText(page)).includes('Workout clothes'));

  // Someone's home this time: no jobs before leaving. The sheet has no stray words in it.
  await page.locator('.bag', { hasText: 'Leaving the house' }).locator('.bag-head .icon-btn').click();
  await until(() => sheetOpen(page), 'the job list sheet');
  assert.doesNotMatch(await page.locator('.sheet').innerText(), /null|undefined/);
  assert.deepEqual(await page.locator('.sheet .stack .btn').allInnerTexts(), ['They’re all done already', 'Skip these jobs this trip', 'Change it in My list']);
  await page.click('text=Skip these jobs this trip');
  assert.equal(await page.locator('.bag h2', { hasText: 'Leaving the house' }).count(), 0);
  assert.match(await page.locator('.left-head').innerText(), /Left off this trip/i);
  if ((await page.locator('.left-head').getAttribute('aria-expanded')) !== 'true') await page.click('.left-head');
  const leave = page.locator('.left .row', { hasText: 'Leaving the house' });
  assert.match(await leave.innerText(), /6 jobs · You left it off this trip/);
  await leave.locator('button', { hasText: 'Put back' }).click();
  assert.equal(await page.locator('.bag h2', { hasText: 'Leaving the house' }).count(), 1);
  // One job left off this trip waits there too, with its list's icon, and can be put back.
  await more(page, 'Water the plants');
  await page.click('text=Leave it off this trip');
  assert.equal(await row(page, 'Water the plants').count(), 0);
  const plants = page.locator('.left .row', { hasText: 'Water the plants' });
  assert.match(await plants.innerText(), /^🏠 Water the plants\s+You left it off this trip/);
  await plants.locator('button', { hasText: 'Put back' }).click();
  assert.equal(await row(page, 'Water the plants').count(), 1);
  assert.equal(await plants.count(), 0);

  // A bag that stays packed.
  await page.locator('.bag', { hasText: 'Liquids bag' }).locator('.bag-head .icon-btn').click();
  await page.click('text=It’s all packed already');
  assert.match(await page.locator('.bag', { hasText: 'Liquids bag' }).innerText(), /All \d+ packed/);

  // Hide what's done.
  await page.locator('.switch input').check();
  await drawn(page);
  assert.ok(!(await rowsText(page)).includes('Phone charger'));
  await page.locator('.switch input').uncheck();
  await drawn(page);

  // Coming home: the hotel checklist first, then only what went, without why it went.
  await tickRow(page, 'Plug adapter');
  assert.match(await row(page, 'Plug adapter').locator('small.why').innerText(), /Type C\/F/, 'going, it says why');
  await page.click('text=Coming home');
  await drawn(page);
  const back = await rowsText(page);
  assert.ok(back.includes('Phone charger') && back.includes('Toothpaste') && back.includes('Plug adapter'));
  assert.ok(!back.includes('Passport'), 'nothing that wasn’t packed');
  assert.deepEqual((await page.locator('main .bag h2').allInnerTexts()).slice(0, 2), ['LEAVING THE HOTEL', 'LIQUIDS BAG'], 'the hotel checklist, then the bags');
  assert.equal(await page.locator('main .hint').innerText(), 'Coming home starts with the hotel checklist, then lists only what you ticked going.', 'before the trip, it says what it is');
  assert.equal(await row(page, 'Plug adapter').locator('small').count(), 0, 'coming home, no reasons');
  await more(page, 'Toothpaste');
  await page.click('text=Not bringing it back');
  assert.match(await row(page, 'Toothpaste').innerText(), /Not coming back/);
  await page.click('text=Going');

  // The trip on the trips screen.
  await page.click('.crumb');
  const card = page.locator('.tag-card').first();
  await until(async () => (await page.title()) === 'Carry On', 'Trips to be plain Carry On');
  // Its name first in the page (when shows above it), so a screen reader reads the tag by its name.
  assert.match(await card.innerText(), /Lisbon[\s\S]*IN 3 DAYS[\s\S]*4 nights[\s\S]*packed/i);
  assert.ok((await card.locator('.when').boundingBox()).y < (await card.locator('h2').boundingBox()).y, 'when shows above the name');
  await fits(page, 'the trips screen');

  // ---------- a trip too far off for a forecast: typical weather ----------
  await planTrip(page, { where: 'Reyk', from: 40, to: 43, by: 'Flying' });
  await page.waitForSelector('.wx-days:not(.wait) li.typ');
  assert.equal(await page.locator('.wx-head h2').innerText(), 'TYPICAL WEATHER');
  assert.match(await page.locator('.wx-days:not(.wait) li .sr-only').first().textContent(), /^[A-Z][a-z]+day, [A-Z][a-z]+ \d+, typical for the week: snowy, high \d+°, low -?\d+°/);
  assert.match(await page.locator('.wx').innerText(), /Blue % is how often it rained that week in recent years\./);
  assert.equal(calls.filter(c => c.startsWith('archive')).length, 3, 'three past years');
  names = await rowsText(page);
  for (const n of ['Warm coat', 'Gloves and hat', 'Snow boots', 'Passport']) assert.ok(names.includes(n), `${n} for Iceland`);
  assert.ok(!names.includes('Swimsuit'));
  assert.ok(names.includes('Plug adapter'), 'US plugs don’t fit Iceland’s sockets');

  // ---------- my list ----------
  await page.goto(base + '#/list');
  assert.equal(await page.title(), 'My list · Carry On');
  const day1 = page.locator('.bag.edit', { hasText: 'Day bag' });
  await day1.locator('input').fill('Poncho');
  await day1.locator('input').press('Enter');
  assert.match(await day1.innerText(), /Poncho\s+Only when ☔ rain’s likely/);
  assert.match(await page.locator('#toast').innerText(), /^Poncho: only when rain’s likely\./);
  // Change it to every trip.
  await page.locator('.edit-row', { hasText: 'Poncho' }).click();
  await page.selectOption('.sheet select >> nth=2', 'all');
  await page.click('.sheet .btn.primary');
  await drawn(page);
  assert.doesNotMatch(await page.locator('.edit-row', { hasText: 'Poncho' }).innerText(), /Only when/);
  // Delete, and undo.
  await page.locator('.edit-row', { hasText: 'Poncho' }).click();
  await page.click('.sheet .btn.danger-quiet');
  assert.equal(await page.locator('.edit-row', { hasText: 'Poncho' }).count(), 0);
  await toastUndo(page);
  assert.equal(await page.locator('.edit-row', { hasText: 'Poncho' }).count(), 1);
  // A new occasion.
  await page.click('text=+ Add one');
  await page.fill('.sheet input', 'Wedding');
  await page.click('.sheet .btn.primary');
  assert.ok(await page.locator('main .chip', { hasText: 'Wedding' }).count());
  // It opens again, for the things that come only for it.
  assert.equal(await page.locator('.sheet .occ-added').innerText(), 'Wedding is in. Add the things that come only for it.');
  await closeSheet(page);
  // A long sheet keeps its title and its Save on screen while it scrolls.
  const inReach = sel => page.evaluate(sel => { const b = document.querySelector(sel), r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }, sel);
  await page.locator('.edit-row', { hasText: 'Sunscreen' }).click();
  await page.click('.sheet summary');
  assert.ok(await page.evaluate(() => { const s = document.getElementById('sheet'); return s.scrollHeight > s.clientHeight; }), 'a sheet taller than the screen');
  assert.ok(await inReach('.sheet .btn.primary'), 'Save in reach');
  await page.evaluate(() => { document.getElementById('sheet').scrollTop = 400; });
  assert.ok(await inReach('.sheet .sheet-top .icon-btn'), 'and the close button, scrolled down');
  await closeSheet(page);
  await fits(page, 'my list');

  // ---------- the list as a link ----------
  await page.click('text=Send my list as a link');
  await until(async () => /Send my list/i.test(await page.locator('#sheetTitle').innerText()) && await sheetOpen(page), 'the link sheet');
  const link = await page.locator('.sheet input').inputValue();
  assert.match(link, /^https:\/\/carry-on\.junkdrawer\.works\/#list=[\w-]+$/);
  await closeSheet(page);

  await page.goto(base + '#/settings');
  await page.locator('.seg button', { hasText: '°C' }).click();
  await fits(page, 'settings');
  // Every font face the page declares has been used by now: one that isn't would still be kept for offline use and
  // built into the one-file copy.
  assert.deepEqual(await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter(f => f.status !== 'loaded').map(f => `${f.family} ${f.weight}`); }), [], 'font faces never used');
  await page.goto(base + '#/trip/' + await page.evaluate(() => Object.values(window.carryOn.store.doc.trips).find(t => t.place?.cc === 'PT').id));
  assert.match(await page.locator('.wx-days:not(.wait)').innerText(), /2[6-8]°/, 'Celsius now');

  // Works offline once it has been opened (with the service worker this time).
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p2 = await ctx2.newPage();
  // Another project's offline copy at the same address is left alone; this one's old copy goes.
  await p2.goto(base + 'manifest.webmanifest');
  await p2.evaluate(() => Promise.all(['other-project-v1', 'carry-on-v1'].map(k => caches.open(k))));
  await p2.goto(base);
  await p2.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 10000 }).catch(() => {});
  await p2.reload();
  await p2.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 10000 });
  const kept = await p2.evaluate(() => caches.keys());
  assert.ok(kept.includes('other-project-v1') && !kept.includes('carry-on-v1'), `caches: ${kept}`);
  // The server goes down as well as the browser: in some Chromium builds the browser's offline switch alone doesn't
  // stop the service worker's own requests, and this would pass with no copy at all.
  net = 'down';
  await ctx2.setOffline(true);
  await p2.reload();
  await p2.waitForSelector('.welcome h1');
  await ctx2.close();
  net = 'up';

  // Installable.
  const cdp = await ctx.newCDPSession(page);
  const inst = await cdp.send('Page.getInstallabilityErrors');
  assert.deepEqual(inst.installabilityErrors.filter(e => e.errorId !== 'not-from-secure-origin' && e.errorId !== 'no-matching-service-worker'), []);
  const man = await cdp.send('Page.getAppManifest');
  assert.deepEqual(man.errors, []);
  // And the pictures Chrome's install sheet shows: each loads, a picture of the size the manifest says.
  const shots = JSON.parse(man.data).screenshots;
  assert.deepEqual(await page.evaluate(async ([list, at]) => Promise.all(list.map(async s => {
    const r = await fetch(new URL(s.src, at)), pic = await createImageBitmap(await r.blob());
    return `${s.src} ${r.status} ${r.headers.get('content-type')} ${pic.width}x${pic.height}`;
  })), [shots, man.url]), shots.map(s => `${s.src} 200 ${s.type} ${s.sizes}`));
  assert.deepEqual(shots.map(s => s.form_factor), ['narrow', 'narrow', 'narrow', 'wide']);

  // ---------- another phone opens the link ----------
  const other = await phone();
  await other.page.goto(base + link.slice(link.indexOf('#')));
  await until(() => sheetOpen(other.page), 'the list offer');
  assert.match(await other.page.locator('.sheet').innerText(), /9 bags? and|7 bags and/);
  await other.page.click('text=Use this list');
  await other.page.waitForSelector('text=My list');
  assert.ok(await other.page.locator('.edit-row', { hasText: 'Poncho' }).count(), 'the change came along');
  assert.ok(await other.page.locator('.chip', { hasText: 'Wedding' }).count(), 'and the occasion');
  assert.equal(await other.page.evaluate(() => Object.keys(window.carryOn.store.doc.trips).length), 0, 'no trips in a list link');
  await other.ctx.close();

  // Save a backup saves a file and says so; brought back after a deletion, that very file brings back what was deleted
  // since, starter things included, and says what came back, with an Undo that deletes it all again.
  await page.goto(base + '#/settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=Save a backup')]);
  const file = `carry-on-${await page.evaluate(() => window.carryOn.D.today())}.json`;
  assert.equal(download.suggestedFilename(), file);
  await until(async () => (await page.locator('#toast').innerText()) === `Saved ${file}. Restore from a backup brings it back, here or in another browser.`, 'the saved toast');
  const saved = await download.path();
  await page.evaluate(() => { const { store, M, render } = window.carryOn; store.apply(d => M.removeItem(M.removeBag(d, 's-leave'), 's-clothes-socks')); render(); });
  const restoredHere = () => page.evaluate(() => { const { store, M } = window.carryOn; return [!M.gone(store.doc.bags['s-leave']), !M.gone(store.doc.items['s-clothes-socks'])]; });
  await page.locator('input[type=file]').setInputFiles(saved);
  await until(async () => (await page.locator('#toast span').innerText()) === 'Restored 1 thing, 6 jobs and 1 list of jobs.', 'the restore toast');
  assert.deepEqual(await restoredHere(), [true, true], 'they’re back');
  await toastUndo(page);
  assert.deepEqual(await restoredHere(), [false, false], 'Undo deletes them again');
  await page.locator('input[type=file]').setInputFiles(saved);
  // Shown again: Undo hid the toast with these same words in it, and the file is read a moment after it's picked.
  await until(async () => await page.locator('#toast').isVisible() && (await page.locator('#toast span').innerText()) === 'Restored 1 thing, 6 jobs and 1 list of jobs.', 'the restore toast again');
  assert.deepEqual(await restoredHere(), [true, true], 'back again');
  await page.locator('input[type=file]').setInputFiles(saved);
  await until(async () => (await page.locator('#toast span').innerText()) === 'Nothing in it that isn’t here already.', 'nothing new');
  assert.equal(await page.locator('#toast button').isVisible(), false, 'and nothing to undo');

  // With every bag deleted, the first screen comes back, and the trips can still be opened from it.
  await page.evaluate(() => { const { store, M } = window.carryOn; for (const b of M.bags(store.doc)) store.apply(d => M.removeBag(d, b.id)); });
  await page.goto(base + '#/');
  await page.waitForSelector('.welcome');
  assert.deepEqual(await page.locator('.welcome .past b').allInnerTexts(), ['Lisbon', 'Reykjavík']);
  await page.locator('.welcome .past a', { hasText: 'Reykjavík' }).click();
  await page.waitForSelector('.pass h1');
  assert.match(await page.locator('main').innerText(), /Your list is empty, so nothing from it is on this trip/);
  await ctx.close();
}

// ================= No connection: a place typed in, the weather by hand =================
{
  const { ctx, page } = await phone({ weather: { fail: true } });
  await page.click('text=Start with a starter list');
  await page.click('text=Plan a trip');
  await page.fill('#where', 'Paris');
  await page.waitForSelector('.where-status.err');
  assert.match(await page.locator('.where-status').innerText(), /Couldn’t reach place search/);
  await page.locator('.results button', { hasText: 'without looking it up' }).click();
  await page.fill('#start', await day(page, 1));
  await page.fill('#end', await day(page, 2));
  await page.click('text=Make my list');
  await page.waitForSelector('.wx.none');
  // A typed place leaves out the forecast and the checks for abroad and plugs, and it says so.
  assert.match(await page.locator('.wx.none').innerText(), /no forecast and no check for abroad or plugs\. Set them under Change, or pick the place again in Edit\./);
  assert.ok(!(await rowsText(page)).includes('Warm coat'));
  await page.click('.needs .btn');
  assert.match(await page.locator('.auto-list li', { hasText: 'Abroad' }).innerText(), /Automatic: unknown, the place wasn’t looked up/);
  assert.match(await page.locator('.auto-list li', { hasText: 'Different plugs' }).innerText(), /Automatic: unknown, the place wasn’t looked up/);
  await page.locator('.auto-list li', { hasText: 'Cold' }).locator('button', { hasText: 'Yes' }).click();
  await page.locator('.auto-list li', { hasText: 'Abroad' }).locator('button', { hasText: 'Yes' }).click();
  await closeSheet(page);
  const names = await rowsText(page);
  assert.ok(names.includes('Warm coat') && names.includes('Passport'));
  assert.match(await row(page, 'Warm coat').innerText(), /You turned this on/);
  await ctx.close();
}

// ================= A forecast that can't be updated =================
// Looked up again when Open-Meteo has had too many lookups today, a trip keeps its last forecast (it's less than a
// day old) and says when it's from, instead of turning to typical weather. Just after midnight, a forecast from two
// hours ago is from yesterday, and it says so: once at the time it is, and once with the page's clock at 00:30.
for (const clock of [null, (() => { const t = new Date(); t.setHours(0, 30, 0, 0); return t; })()]) {
  const { ctx, page } = await phone();
  await ctx.route('https://api.open-meteo.com/**', route => route.fulfill({ status: 429, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' }, body: JSON.stringify({ error: true, reason: 'Daily API request limit exceeded. Please try again tomorrow.' }) }));
  if (clock) { await page.clock.install({ time: clock }); await page.reload(); }
  await page.click('text=Start with a starter list');
  const at = await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today(), at = Date.now() - 2 * 3600e3;
    const place = { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 };
    const days = D.range(D.add(t0, 2), D.add(t0, 4)).map(d => ({ d, hi: 30, lo: 20, mm: 0, pop: 10, uv: 8, code: 0 }));
    store.apply(x => M.putTrip(x, { id: 'kept', place, start: D.add(t0, 2), end: D.add(t0, 4), travel: 'fly', name: '' }));
    store.apply(x => M.setWx(x, 'kept', { at, for: '38.7251,-9.1498', days }));
    location.hash = '#/trip/kept';
    return at;
  });
  await page.waitForSelector('.wx-days:not(.wait) li');
  assert.equal(await page.locator('.wx-at').innerText(), 'Updated 2 h ago');
  await page.click('[title="Look up the weather again"]');
  await until(async () => /Couldn’t update the forecast/.test(await page.locator('.wx').innerText()), 'the note');
  // When it's from, by the same rule as the page's (weather.js SHORT.kept): "yesterday, " when that was another day.
  const from = await page.evaluate(at => {
    const day = t => new Date(t).toDateString(), time = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `${day(at) === day(Date.now()) ? '' : 'yesterday, '}${time}`;
  }, at);
  if (clock) assert.match(from, /^yesterday, 10:30\sPM$/, 'at 00:30, two hours ago was yesterday');
  assert.match(await page.locator('.wx').innerText(), new RegExp(`Couldn’t update the forecast; this one is from ${from}\\.`));
  assert.equal(await page.locator('.wx-head h2').innerText(), 'FORECAST', 'still the forecast');
  assert.equal(await page.locator('.wx-days li.typ').count(), 0);
  assert.equal(await page.locator('.wx-at').innerText(), 'Updated 2 h ago', 'as new as the forecast it kept');
  const chips = await page.locator('.needs .chip').allInnerTexts();
  assert.ok(chips.some(x => /Strong sun\s+UV up to 8/.test(x)), chips.join(' | '));
  await ctx.close();
}

// ================= The forecast's last day comes back empty =================
// Open-Meteo's forecast often has no temperatures for its last day or two. A trip over them shows those days as
// typical weather, past the forecast, without a note that the forecast left days out, and a redraw doesn't look the
// trip up again.
{
  const { ctx, page } = await phone({ weather: { edgeNull: true } });
  await page.click('text=Start with a starter list');
  const n = num(forecastEdge(localToday())) - num(localToday());
  await planTrip(page, { where: 'Lond', from: n - 2, to: n + 1 });
  await page.waitForSelector('.wx-days:not(.wait) li');
  assert.equal(await page.locator('.wx-head h2').innerText(), 'FORECAST, THEN TYPICAL');
  assert.deepEqual(await page.locator('.wx-days:not(.wait) li').evaluateAll(els => els.map(el => el.classList.contains('typ'))), [false, false, true, true], 'the last day of the forecast and the day after it are typical');
  let text = await page.locator('.wx').innerText();
  assert.doesNotMatch(text, /left out some days/);
  assert.match(text, /Past the forecast, the days show what the same weeks were like in recent years\./);
  const asked = calls.filter(c => c.startsWith('forecast')).length;
  await page.evaluate(() => window.carryOn.render());
  await tickRow(page, 'Passport');
  await page.reload();
  await page.waitForSelector('.wx-days:not(.wait) li');
  assert.equal(calls.filter(c => c.startsWith('forecast')).length, asked, 'not looked up again');
  text = await page.locator('.wx').innerText();
  assert.match(text, /Past the forecast/);
  await ctx.close();
}

// ================= Plan a trip: the place box =================
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.click('text=Plan a trip');
  // Results arriving leave the cursor in the box, so typing carries on (and a phone's keyboard stays up).
  await page.click('#where');
  await page.keyboard.type('Li');
  await page.waitForFunction(() => [...document.querySelectorAll('.results button')].some(b => b.textContent.startsWith('Lisbon')));
  await page.keyboard.type('sbon');
  assert.equal(await page.inputValue('#where'), 'Lisbon', 'typing carries on after the results come');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'where', 'the cursor stays in the box');
  assert.equal(await page.locator('[role=status]', { hasText: /^2 places$/ }).count(), 1, 'and what it found is said under the box');
  await page.fill('#where', 'Lisbonx');
  await until(async () => (await page.locator('.where-status').innerText()) === 'No places by that name.', 'no places');

  // Typed but not picked: Make my list asks to pick one or use what was typed, both are there to tap, and picking
  // one clears the question.
  const alert = () => page.locator('[role=alert]').textContent();
  await page.fill('#where', 'Lis');
  await page.waitForSelector('.where-status:text-is("2 places")');
  await page.click('text=Make my list');
  assert.equal(await alert(), 'Pick a place from the list, or use what you typed.');
  assert.deepEqual(await page.locator('.results button').allInnerTexts(), ['Lisbon Lisbon District, Portugal', 'Lisbon Ohio, United States', 'Use “Lis” without looking it up']);
  await page.locator('.results button').first().click();
  assert.equal(await alert(), '', 'picking a place clears it');
  // Enter picks the first place: one already found, or one still being looked up.
  await page.click('[aria-label="Pick another place"]');
  await page.fill('#where', 'Tok');
  await page.waitForSelector('.where-status:text-is("1 place")');
  await page.press('#where', 'Enter');
  assert.equal(await page.locator('.picked b').innerText(), 'Tokyo');
  await page.click('[aria-label="Pick another place"]');
  await page.fill('#where', 'Reyk');
  await page.press('#where', 'Enter');
  await page.waitForSelector('.picked b');
  assert.equal(await page.locator('.picked b').innerText(), 'Reykjavík');
  // No place at all: the first tap asks, the second goes without one.
  await page.click('[aria-label="Pick another place"]');
  await page.fill('#where', '');
  await page.fill('#start', await day(page, 3));
  await page.fill('#end', await day(page, 4));
  await page.click('text=Make my list');
  assert.equal(await alert(), 'Where to? Without a place there’s no forecast and no passport check. Tap Make my list again to go without one.');
  assert.equal(await page.evaluate(() => location.hash), '#/new', 'still planning');
  await page.click('button:text-is("Make my list")');
  await page.waitForSelector('.pass h1');
  assert.equal(await page.locator('.wx.none').innerText(), 'No place for this trip, so no forecast. Add one in Edit, or set the weather by hand under Change.');
  // On Trips, a trip at home with no name says the state it's in, and one with no place has no empty line.
  await page.click('.crumb');
  await planTrip(page, { where: 'Chic', from: 5, to: 6, by: 'Driving' });
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  assert.deepEqual(await page.locator('.tag-card h2').allInnerTexts(), ['TRIP', 'CHICAGO']);
  assert.deepEqual(await page.locator('.tag-card .where').allInnerTexts(), ['Illinois']);
  // Name it is the last box, over the button a phone's keyboard covers: its Enter makes the list, and on Edit, saves.
  await page.click('text=Plan a trip');
  await page.fill('#where', 'Toky');
  await page.locator('.results button').first().click();
  await page.fill('#start', await day(page, 20));
  await page.fill('#end', await day(page, 24));
  assert.equal(await page.locator('#name').getAttribute('enterkeyhint'), 'done');
  await page.fill('#name', 'Cherry blossoms');
  await page.press('#name', 'Enter');
  await page.waitForSelector('.pass h1');
  assert.equal(await page.locator('.pass h1').innerText(), 'CHERRY BLOSSOMS', 'Enter made the list');
  await page.click('[title="Edit this trip"]');
  await page.waitForSelector('#name');
  await page.fill('#name', 'Cherry blossoms in Tokyo');
  await page.press('#name', 'Enter');
  await page.waitForSelector('.pass h1');
  assert.equal(await page.locator('.pass h1').innerText(), 'CHERRY BLOSSOMS IN TOKYO', 'Enter saved it');
  await ctx.close();
}

// ================= Plan a trip: home, until it's set =================
// What's abroad goes by where you live, guessed from the browser's languages until it's set. A Canadian with a phone
// in US English sees the guess while planning, and changes it there.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.click('text=Plan a trip');
  assert.equal(await page.locator('.home-guess').innerText(), 'Home: United States (a guess) · Change');
  await page.fill('#where', 'Chic');
  await page.locator('.results button').first().click();
  await page.click('.home-guess button');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'homePick', 'Change goes to the picker');
  // It starts on the guess as an option of its own, so picking United States, if that's right, saves it too: a
  // picker only says so when what's picked changes.
  assert.deepEqual(await page.$eval('#homePick', s => [s.value, s.selectedOptions[0].text, s.selectedOptions[0].disabled]), ['', 'United States (a guess)', true]);
  await page.selectOption('#homePick', 'CA');
  await until(async () => (await page.locator('#toast').innerText()).includes('Home is Canada now'), 'the toast');
  assert.equal(await page.locator('.home-guess, .home-pick').count(), 0, 'set, the line goes');
  assert.equal(await page.evaluate(() => window.carryOn.M.pref(window.carryOn.store.doc, 'home', '')), 'CA', 'saved as Settings saves it');
  assert.equal(await page.locator('.picked b').innerText(), 'Chicago', 'the place picked stays');
  await page.fill('#start', await day(page, 3));
  await page.fill('#end', await day(page, 4));
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  assert.ok((await rowsText(page)).includes('Passport'), 'Chicago is abroad from Canada');
  // Set, it's not there the next time.
  await page.click('.crumb');
  await page.click('text=Plan a trip');
  await page.waitForSelector('#where');
  assert.equal(await page.locator('.home-guess').count(), 0);
  await ctx.close();
}

// ================= Plan the next trip faster =================
// Plan a trip offers the latest trips' places to pick with one tap, and a trip's Edit page plans another like it:
// Go again, with the place, getting there and the occasions, and new dates.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.click('text=Plan a trip');
  await page.waitForSelector('#where');
  assert.equal(await page.locator('.recent').isHidden(), true, 'no trips yet, no recent places');
  await page.click('.crumb');
  await planTrip(page, { where: 'Lisb', from: 3, to: 6, by: 'Train', on: ['Work'] });
  const lisbon = page.url();
  await page.click('.crumb');
  await planTrip(page, { where: 'Chic', from: 20, to: 22, by: 'Driving' });
  await page.click('.crumb');
  await page.click('text=Plan a trip');
  await page.waitForSelector('#where');
  const recent = page.locator('.recent .chip');
  assert.deepEqual(await recent.allInnerTexts(), ['Chicago, Illinois', 'Lisbon, Portugal'], 'the latest first');
  assert.equal(await page.locator('.recent').evaluate(el => el.previousElementSibling.id), 'where', 'just under the box');
  // Typing hides them; emptied, they're back.
  await page.fill('#where', 'Tok');
  assert.equal(await page.locator('.recent').isHidden(), true);
  await page.fill('#where', '');
  assert.equal(await page.locator('.recent').isHidden(), false);
  await recent.filter({ hasText: 'Lisbon' }).click();
  assert.equal(await page.locator('.picked').innerText(), 'Lisbon Lisbon District, Portugal');
  // How you're getting there isn't remembered for a new trip: Flying, as always.
  assert.equal(await page.locator('.form .seg[aria-label="Getting there"] button[aria-pressed="true"]').innerText(), '✈️ Flying');
  await page.fill('#start', await day(page, 40));
  await page.fill('#end', await day(page, 42));
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  assert.match(await page.locator('.needs').innerText(), /Abroad\s+Portugal/, 'the place as looked up, with its country');
  // Plan another like this, from an upcoming trip's Edit page.
  await page.goto(lisbon);
  await page.waitForSelector('.pass h1');
  await page.click('[title="Edit this trip"]');
  await page.click('text=Plan another like this');
  await page.waitForSelector('h1:text-is("Lisbon again")');
  assert.equal(await page.locator('.picked b').innerText(), 'Lisbon');
  assert.equal(await page.locator('.form .seg[aria-label="Getting there"] button[aria-pressed="true"]').innerText(), '🚆 Train');
  assert.deepEqual(await page.locator('.form .chip[aria-pressed="true"]').allInnerTexts(), ['💼 Work']);
  assert.deepEqual([await page.inputValue('#start'), await page.inputValue('#end')], ['', ''], 'new dates');
  await page.fill('#start', await day(page, 60));
  await page.fill('#end', await day(page, 63));
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  assert.equal(await page.evaluate(() => window.carryOn.M.trips(window.carryOn.store.doc).filter(t => t.place?.name === 'Lisbon').length), 3);
  // Not on a new trip's form, which has nothing to plan another of.
  await page.click('.crumb');
  await page.click('text=Plan a trip');
  await page.waitForSelector('#where');
  assert.equal(await page.locator('text=Plan another like this').count(), 0);
  await fits(page, 'Plan a trip with recent places');
  // A place typed in without a lookup can be one long word, which its chip breaks rather than widen the page.
  await page.evaluate(() => { const { store, M, D } = window.carryOn, t0 = D.today(); store.apply(d => M.putTrip(d, { id: 'llan', place: { name: 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch', admin: '', country: '', cc: '' }, start: D.add(t0, 70), end: D.add(t0, 72), travel: 'fly', name: '' })); });
  await page.click('.crumb');
  await page.click('text=Plan a trip');
  await page.waitForSelector('#where');
  assert.match((await recent.allInnerTexts())[0], /^Llanfairpwll/);
  await fits(page, 'Plan a trip with a long place typed in among the recent ones');
  await ctx.close();
}

// ================= Go again offers what you added last time =================
// Things added just for a trip come up when it's planned again, not picked until tapped; picked ones go on the new
// trip, in the bag they went in.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  // A trip that's over, with two things added just for it, one moved to another bag.
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today();
    store.apply(d => {
      let next = M.putTrip(d, { id: 't-lake', name: 'The lake', start: D.add(t0, -20), end: D.add(t0, -15), travel: 'drive', place: { name: 'Lake Placid', admin: 'New York', country: 'United States', cc: 'US', lat: 44.28, lon: -73.98 } });
      next = M.setCond(next, 't-lake', 'swim', true);
      next = M.putExtra(next, 't-lake', { id: 'e-paddles', name: 'Kayak paddles', bag: 's-clothes' });
      next = M.mark(next, 't-lake', 'b:e-paddles', 's-daybag');
      return M.putExtra(next, 't-lake', { id: 'e-gift', name: 'Present for Ana', bag: 's-clothes' });
    });
    window.carryOn.render();
  });
  await page.click('.past .again');
  await page.waitForSelector('h1:text-is("The lake again")');
  const last = page.locator('.form [aria-labelledby="lastAdded"] .chip');
  assert.deepEqual(await last.allInnerTexts(), ['🎒 Kayak paddles', '👕 Present for Ana'], 'in the bag each went in');
  assert.deepEqual(await last.evaluateAll(cs => cs.map(c => c.getAttribute('aria-pressed'))), ['false', 'false'], 'none picked yet');
  await last.filter({ hasText: 'Kayak paddles' }).click();
  assert.equal(await last.filter({ hasText: 'Kayak paddles' }).getAttribute('aria-pressed'), 'true');
  await page.fill('#start', await day(page, 30));
  await page.fill('#end', await day(page, 33));
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  assert.match(await page.locator('.bag', { hasText: 'Day bag' }).innerText(), /Kayak paddles\s+Just for this trip/);
  assert.equal(await row(page, 'Present for Ana').count(), 0, 'not picked, not brought');
  // Planned again from this one, the paddles come up again; something put on My list since doesn't.
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.putItem(d, { name: 'Kayak paddles', bag: 's-daybag' })); });
  await page.click('[title="Edit this trip"]');
  await page.click('text=Plan another like this');
  await page.waitForSelector('h1:text-is("The lake again")');
  assert.equal(await page.locator('#lastAdded').count(), 0, 'on My list now, so not offered');
  await ctx.close();
}

// ================= A trip with more than one stop =================
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.click('text=Plan a trip');
  const alert = () => page.locator('[role=alert]').textContent();
  // Add a stop shows once there's a first place, and puts the cursor in the stop's own place box.
  assert.equal(await page.locator('.add-stop').isHidden(), true);
  await page.fill('#where', 'Lond');
  await page.locator('.results button', { hasText: 'United Kingdom' }).click();
  await page.click('.add-stop');
  const stopBox = await page.evaluate(() => document.activeElement.id);
  assert.match(stopBox, /^where-/);
  await page.fill('#start', await day(page, 3));
  await page.fill('#end', await day(page, 9));
  // Each stop needs a place and a night after leaving and before coming back, no two on one night.
  await page.click('text=Make my list');
  assert.equal(await alert(), 'Which place is the stop? Pick one, or take the stop off.');
  // Added before the dates, its first night came with them, halfway between Leave and Back.
  assert.equal(await page.inputValue('.stop input[type=date]'), await day(page, 6));
  await page.fill('#' + stopBox, 'Pari');
  await page.locator('.stop .results button', { hasText: 'France' }).click();
  await page.fill('.stop input[type=date]', '');
  await page.click('text=Make my list');
  assert.equal(await alert(), 'When do you get to Paris? Pick the first night there.');
  await page.fill('.stop input[type=date]', await day(page, 9));
  await page.click('text=Make my list');
  assert.equal(await alert(), 'Paris’s first night is outside the trip. Pick a night after you leave and before you’re back.');
  await page.fill('.stop input[type=date]', await day(page, 6));
  await page.click('.add-stop');
  await page.keyboard.type('Port');
  await page.locator('.stop').nth(1).locator('.results button', { hasText: 'Portugal' }).click();
  await page.locator('.stop').nth(1).locator('input[type=date]').fill(await day(page, 6));
  await page.click('text=Make my list');
  assert.equal(await alert(), 'Two stops start the same night. Pick another night for Porto.');
  assert.equal(await page.locator('.stop').nth(1).locator('button', { hasText: 'Take this stop off' }).getAttribute('aria-label'), 'Take Porto off');
  await page.locator('.stop').nth(1).locator('button', { hasText: 'Take this stop off' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Add a stop', 'the focus goes on to Add a stop');
  await fits(page, 'the trip form with a stop');
  calls.length = 0;
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  // Each place is looked up, its weather shown for its own days with its name over the first.
  await until(async () => (await page.locator('.wx-days:not(.wait) li').count()) === 7, 'both places’ days');
  assert.deepEqual(calls.filter(c => c.startsWith('forecast')).length, 2, 'one lookup for each place');
  assert.equal(await page.locator('.pass h1').innerText(), 'LONDON');
  // A place and its country stay on one line.
  assert.equal(await page.locator('.pass .sub').innerText(), 'London,\u00a0United Kingdom → Paris,\u00a0France');
  assert.deepEqual(await page.locator('.wx-days .at').allInnerTexts(), ['LONDON', 'PARIS']);
  assert.match(await page.locator('.wx-days li').nth(3).locator('.sr-only').textContent(), /^[A-Z][a-z]+day, [A-Z][a-z]+ \d+, in Paris: sunny, high \d+°/);
  // Abroad and plugs for both countries, and Paris's heat and London's rain.
  assert.match(await row(page, 'Plug adapter').innerText(), /United Kingdom: Type G, 230\u00a0V; France: Type C\/E, 230\u00a0V/);
  const names = await rowsText(page);
  for (const n of ['Passport', 'Plug adapter', 'Swimsuit', 'Umbrella', 'Light jacket']) assert.ok(names.includes(n), `${n} is on the list`);
  assert.match(await page.locator('.needs .chip', { hasText: 'Hot' }).innerText(), /in Paris/);
  assert.match(await page.locator('.needs .chip', { hasText: 'Rain' }).innerText(), /in London/);
  await fits(page, 'a trip with stops');
  await page.click('.crumb');
  assert.equal(await page.locator('.tag-card .where').innerText(), 'London,\u00a0United Kingdom → Paris,\u00a0France');
  await page.click('.tag-card');
  // Edit shows the stop.
  await page.click('[title="Edit this trip"]');
  assert.equal(await page.locator('.stop .picked b').innerText(), 'Paris');
  assert.equal(await page.inputValue('.stop input[type=date]'), await day(page, 6));
  // On a narrow phone (360 wide), Take this stop off goes under the night, leaving the date room to show.
  await page.setViewportSize({ width: 360, height: 740 });
  await fits(page, 'Edit trip with a stop, 360 wide');
  const [date, off] = await Promise.all(['.stop input[type=date]', '.stop .stop-night .btn'].map(s => page.locator(s).boundingBox()));
  assert.ok(date.width >= 150 && off.y >= date.y + date.height, `the night ${Math.round(date.width)} wide, Take this stop off under it`);
  await page.setViewportSize({ width: 390, height: 844 });
  // Leave and Back both moved later or both earlier, the stop moves by as many days as Leave did, so London keeps
  // its nights and Paris gains or loses any; with only one moved, or the two moved in opposite directions, or a trip
  // too much shorter to move it, it keeps its night. One picked by hand stays as picked.
  const night = () => page.inputValue('.stop input[type=date]');
  await page.fill('#start', await day(page, 5));
  assert.equal(await night(), await day(page, 6), 'leaving two days later, Paris keeps its night');
  await page.fill('#end', await day(page, 11));
  assert.equal(await night(), await day(page, 8), 'the whole trip two days later: so is Paris');
  await page.fill('#end', await day(page, 12));
  assert.equal(await night(), await day(page, 8), 'staying a night longer too: Paris still moves with Leave, and has the extra night');
  await page.fill('#end', await day(page, 8));
  assert.equal(await night(), await day(page, 6), 'two days later but back a day sooner: Paris keeps its night, London loses two at the start');
  await page.fill('#start', await day(page, 4));
  assert.equal(await night(), await day(page, 6), 'a day later and back a day sooner: Paris keeps its night, each place loses one');
  await page.fill('#start', await day(page, 2));
  assert.equal(await night(), await day(page, 5), 'the whole trip a day earlier: so is Paris');
  await page.fill('#end', await day(page, 10));
  assert.equal(await night(), await day(page, 6), 'a day earlier and back a day later: Paris keeps its night, London gets the early one and Paris the late one');
  await page.fill('#start', await day(page, 5));
  await page.fill('#end', await day(page, 11));
  await page.click('button:text-is("Save")');
  await page.waitForSelector('.pass h1');
  const saved = () => page.evaluate(() => { const t = Object.values(window.carryOn.store.doc.trips)[0]; return [t.start, t.end, ...Object.values(t.stops).map(s => s.from)]; });
  assert.deepEqual(await saved(), [await day(page, 5), await day(page, 11), await day(page, 8)]);
  await until(async () => (await page.locator('.wx-days:not(.wait) li').count()) === 7 && (await page.locator('.wx-days .at').allInnerTexts()).join() === 'LONDON,PARIS', 'both places’ days again');
  await page.click('[title="Edit this trip"]');
  await page.fill('.stop input[type=date]', await day(page, 7));
  await page.fill('#start', await day(page, 3));
  await page.fill('#end', await day(page, 9));
  assert.equal(await night(), await day(page, 7), 'picked by hand, it stays');
  await page.click('button:text-is("Save")');
  await page.waitForSelector('.pass h1');
  assert.deepEqual(await saved(), [await day(page, 3), await day(page, 9), await day(page, 7)]);
  // Moved later, Leave further than Back, Paris would start the night you're back: it keeps its night.
  await page.click('[title="Edit this trip"]');
  await page.fill('#start', await day(page, 6));
  await page.fill('#end', await day(page, 10));
  assert.equal(await night(), await day(page, 7), 'three days later and back a day later: moved with Leave, Paris would start the night you’re back, so it keeps its own');
  await page.fill('#start', await day(page, 3));
  await page.fill('#end', await day(page, 9));
  // Taken off, the trip is London's alone again.
  await page.click('text=Take this stop off');
  await page.click('button:text-is("Save")');
  await page.waitForSelector('.pass h1');
  await until(async () => (await page.locator('.wx-days:not(.wait) li').count()) === 7, 'London’s days');
  assert.equal(await page.locator('.wx-days .at').count(), 0);
  assert.equal(await page.locator('.pass .sub').innerText(), 'United Kingdom', 'as a trip with one place has it');
  assert.match(await row(page, 'Plug adapter').innerText(), /🔌 Type G, 230\u00a0V · check/);
  assert.ok(!(await rowsText(page)).includes('Swimsuit'), 'no Paris heat');
  await ctx.close();
}

// ================= A new stop starts on a night already filled in =================
// Add a stop's first night starts halfway between the last place's first night and Back, once both are picked, and
// moves with Leave until one is picked by hand. With no night free (a one-night trip), it stays empty.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.click('text=Plan a trip');
  await page.fill('#where', 'Lond');
  await page.locator('.results button', { hasText: 'United Kingdom' }).click();
  const night = n => page.inputValue(`#night-n${n}`), days = (...ns) => Promise.all(ns.map(n => day(page, n)));
  await page.click('.add-stop');
  assert.equal(await night(0), '', 'no dates yet');
  await page.fill('#start', await day(page, 10));
  assert.equal(await night(0), '', 'Back as Leave: no night free');
  await page.fill('#end', await day(page, 24));
  assert.equal(await night(0), await day(page, 17), 'Leave the 10th, Back the 24th: the 17th');
  // Another: halfway between that one's night and Back.
  await page.click('.add-stop');
  assert.equal(await night(1), await day(page, 21));
  // Both move with Leave; one picked by hand stays put.
  await page.fill('#start', await day(page, 11));
  assert.deepEqual([await night(0), await night(1)], await days(18, 22), 'they move with Leave');
  await page.fill('#night-n0', await day(page, 13));
  await page.fill('#start', await day(page, 10));
  assert.deepEqual([await night(0), await night(1)], await days(13, 21), 'picked by hand, it stays');
  // Back sooner than a stop's night: halfway again.
  await page.fill('#end', await day(page, 20));
  assert.equal(await night(1), await day(page, 17));
  // A reload keeps it so, still moving with Leave.
  await page.reload();
  await page.waitForSelector('.form');
  assert.deepEqual([await night(0), await night(1)], await days(13, 17));
  await page.fill('#start', await day(page, 11));
  assert.deepEqual([await night(0), await night(1)], await days(13, 18));
  await page.fill('#where-n0', 'Pari');
  await page.locator('.stop').nth(0).locator('.results button', { hasText: 'France' }).click();
  await page.fill('#where-n1', 'Port');
  await page.locator('.stop').nth(1).locator('.results button', { hasText: 'Portugal' }).click();
  await fits(page, 'the trip form with stops filled in');
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  assert.equal(await page.locator('.pass .sub').innerText(), 'London,\u00a0United Kingdom → Paris,\u00a0France → Porto,\u00a0Portugal');
  assert.deepEqual(await page.evaluate(() => Object.values(Object.values(window.carryOn.store.doc.trips)[0].stops).map(s => s.from).sort()), await days(13, 18));
  // One night: none free, so a new stop stays empty, as before.
  await page.click('main .crumb');
  await page.click('text=Plan a trip');
  await page.fill('#where', 'Lisb');
  await page.locator('.results button').first().click();
  await page.fill('#start', await day(page, 5));
  await page.fill('#end', await day(page, 6));
  await page.click('.add-stop');
  assert.equal(await night(0), '', 'a one-night trip: empty');
  await ctx.close();
}

// ================= Moving on from a stop: the hotel checklist that morning =================
// The morning you move on from one place to the next, a line above Going and Coming home opens the hotel checklist,
// with ticks kept on this phone for that day only. Coming home's own ticks don't change.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today();
    const lon = { name: 'London', admin: 'England', country: 'United Kingdom', cc: 'GB', lat: 51.5085, lon: -0.1257 }, par = { name: 'Paris', admin: 'Île-de-France', country: 'France', cc: 'FR', lat: 48.8534, lon: 2.3488 };
    store.apply(d => M.putStop(M.putTrip(d, { id: 'on', place: lon, start: D.add(t0, -2), end: D.add(t0, 3), travel: 'train', name: '' }), 'on', { id: 'par', place: par, from: t0 }));
    store.apply(d => M.putStop(M.putTrip(d, { id: 'later', place: lon, start: D.add(t0, -1), end: D.add(t0, 3), travel: 'train', name: 'Later' }), 'later', { id: 'par', place: par, from: D.add(t0, 1) }));
  });
  await page.goto(base + '#/trip/on');
  await page.waitForSelector('.pass h1');
  const line = page.locator('.move-on');
  const count = () => line.locator('.count > [aria-hidden="true"]').innerText();
  assert.match(await line.innerText(), /^🏨\s*Moving on from London\s*The hotel checklist, for this morning\s*0\/5\s*0 of 5 done$/);
  assert.equal(await line.evaluate(el => !!(el.compareDocumentPosition(document.querySelector('.seg.mode')) & Node.DOCUMENT_POSITION_FOLLOWING)), true, 'above Going and Coming home');
  await fits(page, 'the trip with its line for moving on');
  await line.click();
  await until(() => sheetOpen(page), 'the hotel checklist');
  assert.equal(await page.locator('#sheetTitle').innerText(), 'MOVING ON FROM LONDON');
  const job = page.getByRole('checkbox', { name: 'The safe and the drawers' });
  assert.equal(await page.locator('.sheet .tick').count(), 5);
  await job.click();
  assert.equal(await job.getAttribute('aria-checked'), 'true');
  assert.equal(await sheetOpen(page), true, 'the sheet stays for the next one');
  await closeSheet(page);
  assert.equal(await count(), '1/5');
  // Nothing on the trip itself, so Coming home at the end still has the whole checklist to tick.
  assert.deepEqual(await page.evaluate(() => Object.keys(window.carryOn.store.doc.trips.on.marks || {})), []);
  await page.click('.seg.mode >> text=Coming home');
  await drawn(page);
  assert.equal(await row(page, 'The safe and the drawers').locator('.tick').getAttribute('aria-checked'), 'false');
  await page.click('.seg.mode >> text=Going');
  await drawn(page);
  // Kept for the day, on this phone: through a reload, and not the next day.
  await page.reload();
  await page.waitForSelector('.pass h1');
  assert.equal(await count(), '1/5');
  await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('carry-on.device')); d.moved.day = window.carryOn.D.add(window.carryOn.D.today(), -1); localStorage.setItem('carry-on.device', JSON.stringify(d)); });
  await page.reload();
  await page.waitForSelector('.pass h1');
  assert.equal(await count(), '0/5');
  // A trip that moves on tomorrow has no line today.
  await page.goto(base + '#/trip/later');
  await page.waitForSelector('.pass h1:has-text("Later")');
  assert.equal(await line.count(), 0);
  await ctx.close();
}

// ================= Go again keeps the trip's length =================
// Going again, Back follows Leave by as many nights as last time, so a month away stays a month and a stop lands
// inside the trip as it did, until Back is picked by hand. A new trip's Back starts as Leave, as before.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today();
    const london = { name: 'London', admin: 'England', country: 'United Kingdom', cc: 'GB', lat: 51.5085, lon: -0.1257 };
    const paris = { name: 'Paris', admin: 'Île-de-France', country: 'France', cc: 'FR', lat: 48.8534, lon: 2.3488 };
    store.apply(d => M.putStop(M.putTrip(d, { id: 'eu', place: london, start: D.add(t0, -20), end: D.add(t0, -16), travel: 'train', name: '' }), 'eu', { id: 'p1', place: paris, from: D.add(t0, -18) }));
    store.apply(d => M.putTrip(d, { id: 'month', place: london, start: D.add(t0, -60), end: D.add(t0, -30), travel: 'fly', name: 'The long stay' }));
  });
  await page.goto(base + '#/again/eu');
  await page.waitForSelector('h1:text-is("London again")');
  await page.fill('#start', await day(page, 30));
  assert.equal(await page.inputValue('#end'), await day(page, 34), 'four nights, as last time');
  assert.equal(await page.inputValue('.stop input[type=date]'), await day(page, 32), 'Paris two nights in, inside the trip');
  await page.fill('#start', await day(page, 31));
  assert.equal(await page.inputValue('#end'), await day(page, 35), 'Back follows Leave');
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  const id = await page.evaluate(() => decodeURIComponent(location.hash.split('/')[2]));
  assert.deepEqual(await page.evaluate(id => { const t = window.carryOn.store.doc.trips[id]; return [t.start, t.end, ...Object.values(t.stops).map(s => s.from)]; }, id), [await day(page, 31), await day(page, 35), await day(page, 33)]);
  // A month away stays a month; Back picked by hand stays as picked.
  await page.goto(base + '#/again/month');
  await page.waitForSelector('h1:text-is("The long stay again")');
  await page.fill('#start', await day(page, 40));
  assert.equal(await page.inputValue('#end'), await day(page, 70), 'thirty nights');
  await page.fill('#end', await day(page, 50));
  await page.fill('#start', await day(page, 41));
  assert.equal(await page.inputValue('#end'), await day(page, 50), 'picked by hand, it stays');
  // A new trip: Back starts as Leave.
  await page.goto(base + '#/new');
  await page.waitForSelector('#where');
  await page.fill('#start', await day(page, 12));
  assert.equal(await page.inputValue('#end'), await day(page, 12));
  await ctx.close();
}

// ================= Back after planning, saving and deleting =================
// The browser's Back (a phone's back gesture) never lands on a form that's done with.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  const heading = () => page.locator('main h1').innerText();
  const back = async () => { const was = page.url(); await page.goBack(); await until(() => page.url() !== was, 'Back'); };
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  const id = await page.evaluate(() => location.hash.split('/')[2]);
  await back();
  assert.equal(await heading(), 'TRIPS', 'Back from a new trip goes to Trips');
  // Edit, Save: Back goes where the trip was opened from.
  await page.click('.tag-card');
  await page.waitForSelector('.pass h1');
  await page.click('[title="Edit this trip"]');
  await page.fill('#name', 'Lake weekend');
  await page.click('text=Save');
  await until(async () => (await heading()) === 'LAKE WEEKEND', 'the trip, saved');
  await back();
  assert.equal(await heading(), 'TRIPS', 'Back after Save goes to Trips');
  // Back with a sheet open (an iPhone's swipe back) closes it with the trip, and Trips scrolls again.
  await page.click('.tag-card');
  await page.waitForSelector('.pass h1');
  await more(page, 'Floss');
  await back();
  assert.equal(await heading(), 'TRIPS');
  assert.equal(await sheetOpen(page), false, 'the sheet closed with the trip');
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), 'hidden', 'Trips scrolls');
  assert.equal(await page.title(), 'Carry On');
  // Go again starts with the trip's name, and Back from the new trip doesn't reopen the form either.
  await page.goto(base + '#/again/' + id);
  assert.equal(await heading(), 'LAKE WEEKEND AGAIN');
  assert.equal(await page.inputValue('#name'), 'Lake weekend');
  await page.fill('#start', await day(page, 10));
  await page.fill('#end', await day(page, 11));
  await page.click('button:text-is("Make my list")');
  await page.waitForSelector('.pass h1');
  await back();
  assert.equal(await heading(), 'TRIPS', 'Back from Go again’s new trip');
  // Edit's own way back does the same.
  await page.click('.tag-card');
  await page.click('[title="Edit this trip"]');
  await page.click('.crumb');
  await page.waitForSelector('.pass h1');
  await back();
  assert.equal(await heading(), 'TRIPS');
  // Delete: Trips, and Back doesn't reopen the form.
  await page.click('.tag-card');
  await page.click('[title="Edit this trip"]');
  await confirmTwice(page.locator('.danger-zone .btn'), 'Tap again to delete it');
  await until(async () => (await heading()) === 'TRIPS', 'Trips after Delete');
  if (await page.evaluate(() => history.length) > 1) {
    await page.goBack();
    await wait(300);
    assert.notEqual(await heading(), 'EDIT TRIP', 'Back after Delete');
  }
  // Opened from a link or after a reload, with nothing of this visit before it: Save opens the trip and Delete opens
  // Trips, in the form's place; Back never reopens the form.
  await planTrip(page, { where: 'Chic', from: 5, to: 6, by: 'Driving' });
  const id2 = await page.evaluate(() => location.hash.split('/')[2]);
  await page.click('.crumb');
  await planTrip(page, { where: 'Lisb', from: 7, to: 9 });
  const id3 = await page.evaluate(() => location.hash.split('/')[2]);
  const opened = async hash => { const tab = await ctx.newPage(); await tab.goto(base + hash); await tab.waitForSelector('main h1'); return [tab, await tab.evaluate(() => history.length)]; };
  const state = tab => tab.evaluate(() => [location.hash, history.length, document.querySelector('main h1').innerText]);
  let [tab, n] = await opened('#/edit/' + id2);
  await tab.click('text=Save');
  await tab.waitForSelector('.pass h1');
  assert.deepEqual(await state(tab), [`#/trip/${id2}`, n, 'CHICAGO'], 'Edit from a link, Save: the trip in its place');
  await tab.close();
  [tab, n] = await opened('#/trip/' + id2);
  await tab.click('[title="Edit this trip"]');
  await tab.reload();
  await tab.waitForSelector('.form');
  await tab.click('text=Save');
  await tab.waitForSelector('.pass h1');
  assert.deepEqual((await state(tab)).slice(0, 2), [`#/trip/${id2}`, n + 1], 'Edit reloaded, Save: back to the trip');
  await tab.goBack();
  assert.notEqual(await tab.evaluate(() => location.hash), '#/edit/' + id2);
  await tab.close();
  [tab, n] = await opened('#/edit/' + id2);
  await confirmTwice(tab.locator('.danger-zone .btn'), 'Tap again to delete it');
  await until(async () => (await tab.locator('main h1').innerText()) === 'TRIPS', 'Trips after Delete');
  assert.equal(await tab.evaluate(() => history.length), n, 'Edit from a link, Delete: Trips in its place');
  await tab.close();
  [tab, n] = await opened('#/trip/' + id3);
  await tab.click('[title="Edit this trip"]');
  await confirmTwice(tab.locator('.danger-zone .btn'), 'Tap again to delete it');
  await until(async () => (await state(tab))[0] === '#/', 'Trips after Delete');
  assert.equal(await tab.locator('main h1').innerText(), 'TRIPS', 'a trip from a link, Edit, Delete: Trips in the trip’s place');
  await tab.goBack();
  await wait(300);
  assert.ok(!/#\/(edit|trip)\//.test(tab.url()), `and Back leaves (${tab.url()})`);
  await tab.close();
  assert.ok(id);
  await ctx.close();
}

// ================= Delete, then Undo =================
// A trip deleted from Edit, and a bag deleted in My list, come back with the toast's Undo as they were: the trip with
// its ticks, the bag with its things, on My list and on the trip.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await tickRow(page, 'Toothpaste');
  await tickRow(page, 'Wallet');
  const tripAt = page.url(), packed = await page.locator('.progress p').innerText();
  assert.match(packed, /^2 of \d+ packed/);
  await page.click('[title="Edit this trip"]');
  await confirmTwice(page.locator('.danger-zone .btn'), 'Tap again to delete it');
  await until(async () => (await page.locator('main h1').innerText()) === 'TRIPS', 'Trips after Delete');
  assert.equal(await page.locator('#toast span').innerText(), 'Lisbon deleted.');
  assert.equal(await page.locator('.tag-card:not(.blank)').count(), 0);
  await toastUndo(page);
  assert.equal(await page.locator('.tag-card:not(.blank)').count(), 1, 'the trip back on Trips');
  await page.goto(tripAt);
  await page.waitForSelector('.pass h1');
  assert.equal(await page.locator('.progress p').innerText(), packed, 'with its ticks');
  // A bag deleted with its things, in My list.
  await page.goto(base + '#/list');
  const things = () => page.locator('.bag.edit[data-bag="s-toiletries"] .name').allInnerTexts();
  const was = await things();
  assert.ok(was.length > 3, was.join());
  await page.click('[aria-label="Change Toiletries bag"]');
  await confirmTwice(page.locator('.sheet .btn.danger-quiet'), `Delete it and ${was.length} things in it?`);
  await until(async () => !(await sheetOpen(page)), 'the sheet to close');
  assert.equal(await page.locator('.bag.edit[data-bag="s-toiletries"]').count(), 0, 'deleted');
  assert.equal(await page.locator('#toast span').innerText(), 'Toiletries bag deleted.');
  await toastUndo(page);
  assert.deepEqual(await things(), was, 'back, with its things');
  await page.goto(tripAt);
  await page.waitForSelector('.pass h1');
  assert.ok(await page.locator('.bag[data-bag="s-toiletries"] li.row').count() > 0, 'the Toiletries bag on the trip again');
  assert.equal(await page.locator('.progress p').innerText(), packed, 'and on the trip, as it was');
  await ctx.close();
}

// ================= Deleted lately: bring back what went after the Undo has gone =================
// What was deleted in the last 30 days waits at the foot of My list (a bag with what went with it, a thing, an
// occasion) and of Trips (a trip), folded till it's opened, each to bring back as it was once the message's Undo has
// gone, as a reload takes it.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7, on: ['Swimming'] });
  await tickRow(page, 'Toothpaste');
  await tickRow(page, 'Wallet');
  const tripAt = page.url(), packed = await page.locator('.progress p').innerText();
  assert.ok((await rowsText(page)).includes('Swimsuit'));
  // The trip, Snacks, the Toiletries bag and Swimming deleted, and the page reloaded: no Undo now.
  await page.click('[title="Edit this trip"]');
  await confirmTwice(page.locator('.danger-zone .btn'), 'Tap again to delete it');
  await until(async () => (await page.locator('main h1').innerText()) === 'TRIPS', 'Trips after Delete');
  assert.equal(await page.locator('.lately').count(), 1, 'Deleted lately on Trips');
  await page.goto(base + '#/list');
  await page.locator('.edit-row', { hasText: 'Snacks' }).click();
  await page.click('.sheet .btn.danger-quiet');
  await until(async () => !(await sheetOpen(page)), 'Snacks deleted');
  const toiletries = (await page.locator('.bag.edit[data-bag="s-toiletries"] .name').allInnerTexts()).length;
  await page.click('[aria-label="Change Toiletries bag"]');
  await confirmTwice(page.locator('.sheet .btn.danger-quiet'), `Delete it and ${toiletries} things in it?`);
  await until(async () => !(await sheetOpen(page)), 'the bag deleted');
  await page.click('[data-key="occ:swim"]');
  await confirmTwice(page.locator('.sheet .btn.danger-quiet'));
  await until(async () => !(await sheetOpen(page)), 'Swimming deleted');
  await page.reload();
  await page.waitForSelector('.bag.edit');
  // At the foot of My list, folded, newest first once opened.
  const head = page.locator('.lately .left-head');
  assert.match(await head.innerText(), /^Deleted lately \(3\)/i);
  assert.equal(await head.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('.lately .under-head').innerText(), 'Deleted in the last 30 days. Each comes back as it was, a bag with what went with it.');
  assert.equal(await page.locator('.lately .row').count(), 0, 'folded');
  await head.click();
  const rows = () => page.locator('.lately .row .what').allInnerTexts();
  assert.deepEqual((await rows()).map(x => x.replace(/\s*\n\s*/g, ' | ')), [
    '🏊 Swimming | An occasion · deleted today',
    `🪥 Toiletries bag | A bag, with ${toiletries} things · deleted today`,
    'Snacks | In the Day bag · deleted today',
  ]);
  await fits(page, 'My list with Deleted lately open');
  // The bag, with everything that went with it.
  await page.click('.lately [aria-label="Bring it back, Toiletries bag"]');
  assert.equal(await page.locator('#toast span').innerText(), `Toiletries bag is back, with ${toiletries} things.`);
  assert.equal((await page.locator('.bag.edit[data-bag="s-toiletries"] .name').allInnerTexts()).length, toiletries);
  // The occasion: the Swimsuit comes for it again, rather than staying home saying "(deleted)".
  await page.click('.lately [aria-label="Bring it back, Swimming"]');
  assert.equal(await page.locator('#toast span').innerText(), 'Swimming is back.');
  assert.ok((await page.locator('.chips.pick .chip').allInnerTexts()).some(x => /Swimming$/.test(x)));
  assert.doesNotMatch(await page.locator('.edit-row', { hasText: 'Swimsuit' }).innerText(), /deleted/);
  // The thing, which the toast's Undo deletes again.
  await page.click('.lately [aria-label="Bring it back, Snacks"]');
  assert.equal(await page.locator('#toast span').innerText(), 'Snacks is back, in the Day bag.');
  assert.ok((await page.locator('.bag.edit[data-bag="s-daybag"] .name').allInnerTexts()).includes('Snacks'));
  assert.equal(await page.locator('.lately').count(), 0, 'nothing left in Deleted lately');
  await toastUndo(page);
  assert.ok(!(await page.locator('.bag.edit[data-bag="s-daybag"] .name').allInnerTexts()).includes('Snacks'), 'Undo');
  assert.match(await head.innerText(), /^Deleted lately \(1\)/i);
  // The trip, at the foot of Trips, ticks and all.
  await page.goto(base + '#/');
  await page.waitForSelector('main h1');
  assert.equal(await page.locator('.tag-card:not(.blank)').count(), 0);
  assert.equal(await page.locator('.lately .under-head').innerText(), 'Deleted in the last 30 days. Each comes back as it was, ticks and all.');
  await page.locator('.lately .left-head').click();
  assert.match((await rows())[0], /^Lisbon\s*\n\s*\w+ \d+ – .+ · deleted today$/);
  await page.click('.lately [aria-label="Bring it back, Lisbon"]');
  assert.equal(await page.locator('#toast span').innerText(), 'Lisbon is back.');
  assert.equal(await page.locator('.tag-card:not(.blank)').count(), 1, 'on Trips again');
  await page.goto(tripAt);
  await page.waitForSelector('.pass h1');
  // (Snacks stays deleted, so there's one thing fewer on it.)
  assert.match(packed, /^2 of \d+ packed/);
  assert.match(await page.locator('.progress p').innerText(), /^2 of \d+ packed/, 'with its ticks');
  for (const n of ['Toothpaste', 'Wallet']) assert.equal(await row(page, n).locator('.tick').getAttribute('aria-checked'), 'true', n);
  assert.ok((await rowsText(page)).includes('Swimsuit'), 'and what comes for Swimming');
  await ctx.close();
}

// ================= Undoing a restore leaves what a sync brought meanwhile =================
// The file is read a moment after it's picked. What lands from Google Drive in that moment (here, a thing from the
// other phone) isn't the backup's, so the restore's Undo leaves it.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=Save a backup')]);
  const saved = await download.path();
  await page.evaluate(() => { const { store, M, render } = window.carryOn; store.apply(d => M.removeItem(d, 's-clothes-socks')); render(); });
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = function () {
      return read.call(this).then(s => new Promise(done => setTimeout(() => {
        const { store, M } = window.carryOn;
        store.take(M.canon(M.putItem(store.doc, { id: 'i-synced', name: 'From the other phone', bag: 's-daybag' })));
        done(s);
      }, 200)));
    };
  });
  await page.locator('input[type=file]').setInputFiles(saved);
  await until(async () => await page.locator('#toast').isVisible() && (await page.locator('#toast span').innerText()) === 'Restored 1 thing.', 'the restore toast');
  await toastUndo(page);
  const now = () => page.evaluate(() => { const { store, M } = window.carryOn; const x = id => !!store.doc.items[id] && !M.gone(store.doc.items[id]); return [x('s-clothes-socks'), x('i-synced')]; });
  assert.deepEqual(await now(), [false, true], 'the backup’s Socks deleted again, the other phone’s thing still there');
  await ctx.close();
}

// ================= Back to Trips or My list goes back to where it was =================
// Back (a phone's swipe or button) to Trips or My list puts it back where it was scrolled to; opening Trips from the
// logo, or My list from the top bar, starts at the top.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.waitForSelector('text=No trips yet.');
  // Eight trips to places typed in, so no forecast comes to change the tags' height.
  await page.evaluate(() => {
    const { store, M, D, render } = window.carryOn, t0 = D.today();
    store.apply(d => [...Array(8).keys()].reduce((n, i) => M.putTrip(n, { id: 'back' + i, name: `Trip ${i + 1}`, place: { name: `Town ${i + 1}`, admin: '', country: '', cc: '' }, start: D.add(t0, 3 + 10 * i), end: D.add(t0, 6 + 10 * i), travel: 'fly' }), d));
    render();
  });
  const y = () => page.evaluate(() => Math.round(scrollY));
  // A tag tapped where it is, without scrolling to it first: the first one wholly on screen.
  const tapTag = () => page.evaluate(() => [...document.querySelectorAll('.tag-card')].find(e => e.getBoundingClientRect().top > 70 && e.getBoundingClientRect().bottom < innerHeight).click());
  await page.evaluate(() => window.scrollTo(0, 700));
  await wait(100);
  const onTrips = await y();
  assert.ok(onTrips > 600, `Trips scrolled down (${onTrips})`);
  await tapTag();
  await page.waitForSelector('.pass h1');
  assert.equal(await y(), 0, 'a trip opens at its top');
  await page.goBack();
  await page.waitForSelector('.tags');
  assert.ok(Math.abs((await y()) - onTrips) <= 2, `Back to Trips: where it was (${onTrips} → ${await y()})`);
  // ‹ Trips on a trip opened from Trips is that same step back: Trips where it was, and no new step in the history.
  const steps = await page.evaluate(() => history.length);
  await tapTag();
  await page.waitForSelector('.pass h1');
  await page.click('main .crumb');
  await page.waitForSelector('.tags');
  assert.ok(Math.abs((await y()) - onTrips) <= 2, `‹ Trips: where it was (${onTrips} → ${await y()})`);
  assert.equal(await page.evaluate(() => history.length), steps, '‹ Trips steps back, adding no step');
  // The logo opens Trips afresh, at the top.
  await tapTag();
  await page.waitForSelector('.pass h1');
  await page.click('.brand');
  await page.waitForSelector('.tags');
  assert.equal(await y(), 0, 'the logo opens Trips at the top');
  // A trip just planned, in the form's place, wasn't opened from Trips: its ‹ Trips opens Trips afresh, a new step.
  await planTrip(page, { where: 'Lisb', from: 2, to: 4 });
  const planned = await page.evaluate(() => history.length);
  await page.click('main .crumb');
  await page.waitForSelector('.tags');
  assert.deepEqual([await page.evaluate(() => history.length), await y()], [planned + 1, 0], 'a trip just planned: Trips afresh, at the top');
  await page.goBack();
  await page.waitForSelector('.pass h1');
  // My list, through Settings and back; My list from the top bar starts at the top.
  await page.click('.bar-link');
  await page.waitForSelector('.bag.edit');
  await page.evaluate(() => window.scrollTo(0, 2000));
  await wait(100);
  const onList = await y();
  await page.click('.bar a[href="#/settings"]');
  await page.waitForSelector('main h1:text("Settings")');
  await page.goBack();
  await page.waitForSelector('.bag.edit');
  assert.ok(Math.abs((await y()) - onList) <= 2, `Back to My list: where it was (${onList} → ${await y()})`);
  await page.goForward();
  await page.waitForSelector('main h1:text("Settings")');
  await page.click('.bar-link');
  await page.waitForSelector('.bag.edit');
  assert.equal(await y(), 0, 'My list from the top bar starts at the top');
  await ctx.close();
}

// ================= A reload keeps what's half done =================
// A phone reloads a page left in the background (a look at Messages for the dates): a trip half planned, a list half
// pasted and a list someone sent are still there, in this tab, till they're saved, closed or left.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lond', from: 5, to: 10 });
  await page.click('[title="Edit this trip"]');
  await page.fill('#name', 'Europe');
  await page.click('text=Add a stop');
  await page.fill('#where-n0', 'Par');
  await page.locator('.stop .results button', { hasText: 'Paris' }).click();
  await page.fill('#night-n0', await day(page, 8));
  await page.click('[data-key="wash:yes"]');
  await page.reload();
  await page.waitForSelector('.form');
  assert.equal(await page.inputValue('#name'), 'Europe', 'the new name');
  assert.match(await page.locator('.stop .picked').innerText(), /^Paris/, 'the stop');
  assert.equal(await page.inputValue('#night-n0'), await day(page, 8), 'and its night');
  assert.equal(await page.locator('[data-key="wash:yes"]').getAttribute('aria-pressed'), 'true', 'and Laundry there');
  await page.click('text=Save');
  await page.waitForSelector('.pass h1');
  assert.equal(await page.locator('.pass h1').innerText(), 'EUROPE');
  assert.equal(await page.evaluate(() => { const { store } = window.carryOn; return store.doc.trips[location.hash.split('/')[2]].set.laundry.v; }), true);
  assert.match(await page.locator('.pass .sub').innerText(), /^London.* → Paris/);
  // Saved, it goes: Edit again and a reload show the trip as saved.
  await page.click('[title="Edit this trip"]');
  await page.reload();
  await page.waitForSelector('.form');
  assert.equal(await page.inputValue('#name'), 'Europe');
  assert.equal(await page.locator('.stop').count(), 1);
  // Left for another screen, it goes too.
  await page.fill('#name', 'Not this');
  await page.click('.crumb');
  await page.waitForSelector('.pass h1');
  await page.click('[title="Edit this trip"]');
  assert.equal(await page.inputValue('#name'), 'Europe', 'left, the change went');
  await page.reload();
  await page.waitForSelector('.form');
  assert.equal(await page.inputValue('#name'), 'Europe', 'and stays gone after a reload');
  // Plan a trip, half done.
  await page.goto(base + '#/new');
  await page.fill('#where', 'Reyk');
  await page.locator('.results button').first().click();
  await page.fill('#start', await day(page, 20));
  await page.click('[data-key="also:train"]');
  await page.reload();
  await page.waitForSelector('.form');
  assert.match(await page.locator('.where-field .picked').innerText(), /^Reykjavík/);
  assert.equal(await page.inputValue('#start'), await day(page, 20));
  assert.equal(await page.locator('[data-key="also:train"]').getAttribute('aria-pressed'), 'true', 'and Also');
  // Paste a list, half pasted, till it's closed.
  await page.goto(base + '#/list');
  await page.click('main >> text=Paste a list');
  await page.fill('.sheet textarea', 'Camping:\n- Tent');
  await page.reload();
  await until(() => sheetOpen(page), 'Paste a list again');
  assert.equal(await page.locator('#sheetTitle').innerText(), 'PASTE A LIST');
  assert.equal(await page.locator('.sheet textarea').inputValue(), 'Camping:\n- Tent');
  await closeSheet(page);
  // The dialog says it closed a moment after it shuts (its close event), and that lets go of what was kept.
  await until(() => page.evaluate(() => !sessionStorage.getItem('carry-on.paste')), 'the paste let go');
  await page.reload();
  await page.waitForSelector('.bag.edit');
  await wait(300);
  assert.equal(await sheetOpen(page), false, 'closed, it stays closed');
  // A list someone sent: its offer comes back after a reload, and closed by mistake, Show it opens it again.
  const code = await encodeList({ bags: [{ id: 'k1', name: 'Camping kit', icon: '🏕️', kind: 'bag' }], items: [{ id: 'k2', name: 'Tent', bag: 'k1' }, { id: 'k3', name: 'Toothbrush', bag: 'k1' }], tags: [] });
  await page.goto(base + '#list=' + code);
  await until(() => sheetOpen(page), 'the list offer');
  await page.reload();
  await until(() => sheetOpen(page), 'the list offer after a reload');
  assert.equal(await page.locator('#sheetTitle').innerText(), 'SOMEONE SENT YOU A PACKING LIST');
  assert.match(await page.locator('.sheet').innerText(), /1 bag and 2 things/);
  await closeSheet(page);
  assert.equal(await page.locator('#toast span').innerText(), 'That list wasn’t added.');
  await toastUndo(page);
  await until(() => sheetOpen(page), 'Show it');
  assert.match(await page.locator('.sheet').innerText(), /1 bag and 2 things/);
  await page.click('text=Add it to my list');
  await page.waitForSelector('.bag.edit[data-bag="k1"]');
  assert.deepEqual(await page.locator('.bag.edit[data-bag="k1"] .name').allInnerTexts(), ['Tent']);
  await page.reload();
  await page.waitForSelector('.bag.edit');
  await wait(300);
  assert.equal(await sheetOpen(page), false, 'added, it doesn’t come back');
  await page.goBack();
  await page.waitForSelector('main h1');
  await page.reload();
  await page.waitForSelector('main h1');
  await wait(300);
  assert.equal(await sheetOpen(page), false, 'nor where it was opened');
  await ctx.close();
}

// ================= A forecast that comes late =================
// On a slow connection the forecast lands while someone is already packing: the list stays where it is.
{
  const { ctx, page } = await phone();
  await ctx.route('https://api.open-meteo.com/**', async route => { await wait(2500); await route.fallback(); });
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  assert.match(await page.locator('.wx-head').innerText(), /Looking it up/);
  assert.ok((await page.locator('.wx-days.wait').boundingBox()).height >= 120, 'room kept for the days');
  // Filled with a tile for each day, by its weekday, while the numbers are on their way.
  const firstDay = await page.evaluate(() => window.carryOn.D.weekday(window.carryOn.D.add(window.carryOn.D.today(), 3)).toUpperCase());
  assert.equal(await page.locator('.wx-days.wait li').count(), 5);
  assert.deepEqual(await page.locator('.wx-days.wait li').first().locator('.wd, .hi, .lo').allInnerTexts(), [firstDay, '…', '…']);
  assert.equal(await page.locator('.wx-days.wait').getAttribute('aria-hidden'), 'true');
  await row(page, 'Prescriptions').evaluate(el => el.scrollIntoView({ block: 'center' }));
  const atMiddle = () => page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('li.row')?.querySelector('.name')?.textContent);
  const before = [await atMiddle(), (await row(page, 'Prescriptions').boundingBox()).y];
  await page.waitForSelector('.wx-days:not(.wait) li');
  assert.ok((await rowsText(page)).includes('Sunscreen'), 'the forecast brought things above');
  const after = [await atMiddle(), (await row(page, 'Prescriptions').boundingBox()).y];
  assert.equal(after[0], before[0], 'the same row in the middle of the screen');
  assert.ok(Math.abs(after[1] - before[1]) <= 2, `and it didn't move (${before[1]} → ${after[1]})`);

  // Away and back: the trip opens where it was left, from Trips or with Back. Another trip opens at its top.
  const y = await page.evaluate(() => scrollY);
  const scrolled = () => page.evaluate(() => scrollY);
  await page.click('header.bar a.brand');
  await page.waitForSelector('.tag-card');
  await page.click('.tag-card');
  await page.waitForSelector('.pass h1');
  assert.equal(await scrolled(), y, 'opened from Trips where it was left');
  await slid(page);
  assert.equal(await atMiddle(), before[0]);
  await page.click('header.bar a[href="#/list"]');
  await page.waitForSelector('.bag.edit');
  await page.goBack();
  await page.waitForSelector('.pass h1');
  assert.equal(await scrolled(), y, 'and with Back');
  await page.click('header.bar a.brand');
  await planTrip(page, { where: 'Tok', from: 20, to: 22 });
  assert.equal(await scrolled(), 0, 'a new trip at its top');
  // Ten days of weather scroll inside their row, and the words for a screen reader with them, not the page. On snow
  // days the chance is of snow.
  await page.click('header.bar a.brand');
  await planTrip(page, { where: 'Reyk', from: 2, to: 11 });
  await page.waitForSelector('.wx-days:not(.wait) li');
  await fits(page, 'a trip with ten days of weather');
  assert.match(await page.locator('.wx-days:not(.wait) li .sr-only').first().textContent(), /: snow, high \d+°, low -?\d+°, 40% chance of snow$/);
  assert.match(await page.locator('.wx').innerText(), /Blue % is the chance of snow\./);
  // More than a week: each day has its date under its weekday, the first and each 1st of the month with the month.
  const dates = await page.evaluate(() => { const { D } = window.carryOn, a = D.add(D.today(), 2); return D.range(a, D.add(a, 9)).map((k, i) => (i === 0 || k.endsWith('-01') ? D.short(k).toUpperCase() : String(+k.slice(8)))); });
  assert.deepEqual(await page.locator('.wx-days:not(.wait) li .dm').allInnerTexts(), dates);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.wx-days')).overscrollBehaviorX), 'contain', 'a swipe at its end stays in the strip');
  await ctx.close();
}

// ================= Offline, then back online =================
// A trip opened with no connection says so plainly, and its weather comes in when the connection comes back,
// with nothing tapped. Days already there stay, and the line under them isn't a red warning.
{
  const { ctx, page } = await phone();
  let down = false;
  for (const host of ['api', 'archive-api']) await ctx.route(`https://${host}.open-meteo.com/**`, route => (down ? route.abort('internetdisconnected') : route.fallback()));
  const offline = async on => { down = on; await ctx.setOffline(on); };
  await page.click('text=Start with a starter list');
  await offline(true);
  const id = await page.evaluate(() => {
    const { store, M, D } = window.carryOn;
    store.apply(d => M.putTrip(d, { id: 'off', place: { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 }, start: D.add(D.today(), 3), end: D.add(D.today(), 7), travel: 'fly', name: '' }));
    location.hash = '#/trip/off';
    return 'off';
  });
  await page.waitForSelector('.pass h1');
  const line = page.locator('.wx > p');
  await until(async () => /No connection right now/.test(await page.locator('.wx').innerText()), 'the offline line');
  assert.equal(await line.first().innerText(), 'No connection right now. The forecast comes in when you’re back online. You can set the weather by hand under Change.');
  assert.match(await line.first().getAttribute('class'), /\berr\b/, 'red, with nothing to show');
  await offline(false);
  await page.waitForSelector('.wx-days:not(.wait) li');
  assert.equal(await page.locator('.wx-days:not(.wait) li').count(), 5, 'the forecast came in by itself');
  assert.equal(await page.locator('.wx .err').count(), 0);
  // Offline again with the days kept: a lookup that fails says so quietly under them.
  await offline(true);
  await page.click('[title="Look up the weather again"]');
  await until(async () => /No connection right now/.test(await page.locator('.wx').innerText()), 'the offline line under the days');
  const kept = page.locator('.wx p', { hasText: 'No connection' });
  assert.equal(await kept.innerText(), 'No connection right now. The forecast comes in when you’re back online. Showing the last lookup.');
  assert.doesNotMatch(await kept.getAttribute('class'), /\berr\b/, 'not red, with days to show');
  assert.equal(await page.locator('.wx-days:not(.wait) li').count(), 5);
  await offline(false);
  await until(async () => !/No connection/.test(await page.locator('.wx').innerText()), 'the line to go once back online');
  // Its weather cleared elsewhere (its dates changed on another phone, say) a moment after a lookup here: it's
  // looked up again at once, rather than a minute later at the next tap.
  await page.click('[title="Look up the weather again"]');
  await until(async () => /Updated just now/.test(await page.locator('.wx-head').innerText()), 'a lookup here');
  await page.evaluate(id => { const { store, M, render } = window.carryOn; store.apply(d => M.clearWx(d, id)); render(); }, id);
  assert.equal(await page.locator('.wx-days:not(.wait) li').count(), 0);
  await page.waitForSelector('.wx-days:not(.wait) li', { timeout: 5000 });
  // But not over and over: weather that keeps coming back cleared (from a phone whose clock runs ahead, its stamps
  // win every sync) waits a minute after that quick second lookup.
  const asked = calls.length;
  await page.evaluate(id => { const { store, M, render } = window.carryOn; store.apply(d => M.clearWx(d, id)); render(); }, id);
  await wait(1500);
  await page.evaluate(() => window.carryOn.render());
  await wait(500);
  assert.equal(calls.length, asked, 'no third lookup within the minute');
  assert.equal(await page.locator('.wx-days:not(.wait) li').count(), 0);
  await ctx.close();
}

// ================= Trips that are over =================
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today(), lis = { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 };
    store.apply(d => M.putTrip(d, { id: 'past', place: lis, start: D.add(t0, -9), end: D.add(t0, -5), travel: 'fly', name: '' }));
  });
  // Its dates are past, so its weather isn't looked up: the section says why it's empty, with nothing to tap.
  await page.goto(base + '#/trip/past');
  await page.waitForSelector('.pass h1');
  assert.match(await page.locator('.wx').innerText(), /^WEATHER\n+No weather was saved for these days\.$/);
  // It says when you got home.
  assert.equal(await page.locator('.pass .when').innerText(), `HOME SINCE ${await page.evaluate(() => window.carryOn.D.long(window.carryOn.D.add(window.carryOn.D.today(), -5)).toUpperCase())}`);
  assert.equal(await page.locator('.wx button').count(), 0, 'no ↻ on a trip that’s over');
  // All packed, and then My list changes: the trip keeps its list, its count and its stamp, and something ticked and
  // deleted since stays, saying so, with nothing to change on it.
  await page.evaluate(() => {
    const { store, M, R } = window.carryOn, p = R.plan(store.doc, store.doc.trips.past, 'go');
    store.apply(d => M.markAll(d, 'past', [...p.groups, ...(p.last ? [p.last] : []), ...p.tasks].flatMap(g => g.rows).map(r => r.key), 1));
    store.apply(d => M.removeItem(M.putItem(d, { name: 'Travel kettle', bag: 's-daybag' }), 's-clothes-belt'));
  });
  await page.click('.seg.mode >> text=Going');
  await drawn(page);
  assert.equal(await page.locator('.progress p').innerText(), 'All packed');
  assert.equal(await page.locator('.pass .stamp').innerText(), 'PACKED');
  await page.click('.all-bags');
  await drawn(page);
  for (const id of ['s-clothes', 's-daybag']) { await page.locator(`.bag[data-bag="${id}"] .bag-done`).click(); await drawn(page); }
  assert.ok(!(await rowsText(page)).includes('Travel kettle'), 'added since: not on it');
  assert.match(await row(page, 'Belt').innerText(), /No longer on your list/);
  assert.equal(await row(page, 'Belt').locator('.more').count(), 0);
  // Under Past trips, the stamp it earned, said in words to a screen reader; HOME once everything's back in the bags.
  const pastRow = page.locator('.past li', { hasText: 'Lisbon' });
  const stampOf = async () => { await page.click('.crumb'); await pastRow.waitFor(); return [await pastRow.locator('.stamp').innerText(), await pastRow.locator('a .sr-only').textContent()]; };
  assert.deepEqual(await stampOf(), ['PACKED', 'All packed']);
  await page.evaluate(() => {
    const { store, M, R } = window.carryOn, p = R.plan(store.doc, store.doc.trips.past, 'back');
    store.apply(d => M.markAll(d, 'past', [...p.groups, ...p.tasks].flatMap(g => g.rows).map(r => r.key), 1));
  });
  await page.goto(base + '#/trip/past');
  await page.waitForSelector('.pass h1');
  assert.deepEqual(await stampOf(), ['HOME', 'All back in the bags']);
  await fits(page, 'Past trips with a stamp');
  await ctx.close();
}

// ================= What a screen reader hears =================
// A luggage tag is one link, read name first, with its pictures in words or left out; on a trip, the name comes before
// when it is, as the focus lands on the name; a button named by its tooltip isn't described by it again; each Go again
// says which trip.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D, render } = window.carryOn, t0 = D.today();
    const lis = { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 }, tok = { name: 'Tokyo', admin: 'Tokyo', country: 'Japan', cc: 'JP', lat: 35.6895, lon: 139.6917 };
    store.apply(d => M.setCond(M.putTrip(d, { id: 'lis', place: lis, start: D.add(t0, 4), end: D.add(t0, 8), travel: 'fly', name: '' }), 'lis', 'work', true));
    store.apply(d => M.putTrip(d, { id: 'old1', place: lis, start: D.add(t0, -40), end: D.add(t0, -35), travel: 'fly', name: '' }));
    store.apply(d => M.putTrip(d, { id: 'old2', place: tok, start: D.add(t0, -90), end: D.add(t0, -80), travel: 'train', name: '' }));
    render();
  });
  // What Chromium gives a screen reader for the first element a selector finds: its name and its description.
  const cdp = await ctx.newCDPSession(page);
  const ax = async selector => {
    const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    return { name: nodes[0].name?.value || '', description: nodes[0].description?.value || '' };
  };
  await page.locator('.tag-card .glance').waitFor();
  const tag = await ax('.tag-card');
  assert.match(tag.name, /^Lisbon In 4 days /i, `the tag's name first (${tag.name})`);
  assert.match(tag.name, / · flying /, 'getting there in words');
  assert.doesNotMatch(tag.name, /\p{Extended_Pictographic}/u, 'no pictures read out');
  const again = [await ax('.past li:nth-child(1) .again'), await ax('.past li:nth-child(2) .again')];
  assert.deepEqual(again.map(x => x.name), ['Go again, Lisbon', 'Go again, Tokyo'], 'each Go again says which trip');
  assert.deepEqual(await ax('.bar a[href="#/settings"]'), { name: 'Settings', description: '' }, 'Settings, said once');
  await page.click('.tag-card');
  await page.waitForSelector('.wx-days:not(.wait) li');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H1', 'the focus on the name');
  assert.equal(await page.locator('.pass h1 + p.when').innerText(), 'IN 4 DAYS', 'and when it is next');
  assert.deepEqual(await ax('.pass-top .icon-btn'), { name: 'Edit this trip', description: '' });
  assert.deepEqual(await ax('.wx-at .icon-btn'), { name: 'Look up the weather again', description: '' });
  assert.deepEqual(await ax('.jump .chip'), { name: 'Liquids bag, 0 of 7 packed', description: '' });
  // The pictures on a bag that comes for an occasion, on a bag's sheet, on the conditions sheet and on Plan a trip
  // aren't read out ("briefcase"), and the occasions are a group with a name.
  const spoken = loc => loc.evaluate(el => { const c = el.cloneNode(true); c.querySelectorAll('[aria-hidden="true"]').forEach(x => x.remove()); return c.textContent.replace(/\s+/g, ' ').trim(); });
  assert.match(await spoken(page.locator('.bag[data-bag="s-work"] .bag-head')), /^Work bag ?for Work ?\d+ of \d+ packed$/);
  await page.locator('.bag[data-bag="s-toiletries"] .bag-head .icon-btn').click();
  await until(() => sheetOpen(page), 'the bag’s sheet');
  assert.equal((await ax('#sheet')).name, 'TOILETRIES BAG', 'the sheet named without its picture');
  await closeSheet(page);
  await page.click('.needs .btn');
  await until(() => sheetOpen(page), 'the conditions sheet');
  assert.equal(await page.getByRole('group', { name: 'What’s on', exact: true }).getByRole('button', { name: 'Work', exact: true, pressed: true }).count(), 1);
  assert.equal(await page.getByRole('group', { name: 'Getting there', exact: true }).getByRole('button', { name: 'Flying', exact: true, pressed: true }).count(), 1);
  await closeSheet(page);
  await page.goto(base + '#/new');
  await page.waitForSelector('main h1');
  assert.equal(await page.getByRole('group', { name: 'What’s on?', exact: true }).getByRole('button', { name: 'Work', exact: true, pressed: false }).count(), 1, 'Plan a trip’s Work');
  assert.equal(await page.getByRole('group', { name: 'Getting there', exact: true }).getByRole('button', { name: 'Driving', exact: true }).count(), 1);
  await page.goto(base + '#/list');
  await page.waitForSelector('.jump .chip');
  assert.deepEqual(await ax('.jump .chip'), { name: 'Liquids bag', description: '' }, 'My list’s bag chips too');
  await ctx.close();
}

// ================= Changes while packing say so =================
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  const tick = name => row(page, name).locator('.tick');
  const said = () => page.locator('#toast span').innerText();
  // A drive: the Liquids bag's note about the airport's quart bag isn't for it, unless it's a note of your own.
  const liquids = page.locator('.bag', { hasText: 'Liquids bag' });
  assert.equal(await liquids.locator('.bag-note').count(), 0, 'no airport rule on a drive');
  await page.evaluate(() => { const { store, M, render } = window.carryOn; store.apply(d => M.putBag(d, { id: 's-liquids', note: 'In the side pocket' })); render(); });
  assert.equal(await liquids.locator('.bag-note').innerText(), 'In the side pocket');

  // Back two days later: three pairs of socks ticked aren't five, so the tick goes, and Undo puts it back.
  await tickRow(page, 'Socks');
  await tickRow(page, 'Belt');
  assert.equal(await row(page, 'Socks').locator('.name').innerText(), 'Socks ×3');
  await page.click('[title="Edit this trip"]');
  await page.fill('#end', await day(page, 6));
  await page.click('text=Save');
  await page.waitForSelector('.pass h1');
  assert.equal(await row(page, 'Socks').locator('.name').innerText(), 'Socks ×5');
  assert.equal(await tick('Socks').getAttribute('aria-checked'), 'false', 'more socks now, so unticked');
  assert.equal(await tick('Belt').getAttribute('aria-checked'), 'true', 'still one belt, still ticked');
  assert.equal(await said(), 'Socks needs more now (×5), so it’s unticked.');
  await toastUndo(page);
  assert.equal(await tick('Socks').getAttribute('aria-checked'), 'true', 'Undo puts the tick back');

  // Something just for this trip, ticked, then put on the list for every trip: still on this trip and still ticked,
  // though its name says rain and this trip has none.
  await page.click('text=Add something for this trip');
  await page.fill('.sheet input[type="text"]', 'Travel umbrella');
  await page.selectOption('.sheet select', { label: '🎒 Day bag' });
  await page.click('.sheet .btn.primary');
  await tickRow(page, 'Travel umbrella');
  const packed = await page.locator('.progress p').innerText();
  await more(page, 'Travel umbrella');
  await page.click('text=Add it to my list for every trip');
  assert.equal(await tick('Travel umbrella').getAttribute('aria-checked'), 'true', 'still on the trip, still ticked');
  assert.match(await row(page, 'Travel umbrella').innerText(), /Added for this trip/);
  assert.equal(await page.locator('.progress p').innerText(), packed, 'the same count packed');
  assert.equal(await said(), 'Travel umbrella is on your list now, only when rain’s likely. Tap it in My list to change that.');

  // From a bag's ⋯, something just for this trip goes in that bag, and says so.
  const electronics = page.locator('.bag', { hasText: 'Electronics' });
  await electronics.locator('.bag-head .icon-btn').click();
  await page.click('text=Add something to this bag');
  assert.equal(await page.locator('.sheet select').inputValue(), 's-electronics', 'that bag to start with');
  await page.fill('.sheet input[type="text"]', 'Camera');
  await page.click('.sheet .btn.primary');
  assert.match(await electronics.innerText(), /Camera\s+Just for this trip/);
  assert.equal(await said(), 'Camera is in Electronics, just for this trip.');
  await toastUndo(page);
  assert.equal(await row(page, 'Camera').count(), 0, 'Undo takes it off');
  // Adding again starts in the bag picked last.
  await page.click('text=Add something for this trip');
  assert.equal(await page.locator('.sheet select').inputValue(), 's-electronics');
  await page.fill('.sheet input[type="text"]', 'Gift for the hosts');
  await page.selectOption('.sheet select', { label: '🎒 Day bag' });
  await page.click('.sheet .btn.primary');
  assert.equal(await said(), 'Gift for the hosts is in the Day bag, just for this trip.');

  // Moved to another bag, packed from Left off, a whole bag packed: each lands off screen, so each says so, with Undo.
  await more(page, 'Sunglasses');
  assert.equal(await page.locator('.sheet label', { hasText: 'Which bag, this trip' }).count(), 1);
  await page.selectOption('.sheet select', { label: '👕 Clothes' });
  assert.equal(await said(), 'Sunglasses goes in Clothes this trip.');
  await toastUndo(page);
  assert.match(await page.locator('.bag', { hasText: 'Day bag' }).innerText(), /Sunglasses/, 'Undo puts it back');
  await page.click('.left-head');
  await drawn(page);
  await page.locator('.left .row', { hasText: 'Warm coat' }).locator('button').click();
  assert.equal(await said(), 'Warm coat is on the list, in Clothes.');
  await toastUndo(page);
  assert.equal(await row(page, 'Warm coat').count(), 0, 'Undo leaves it off again');
  await tickRow(page, 'Floss');
  await page.locator('.bag', { hasText: 'Toiletries bag' }).locator('.bag-head .icon-btn').click();
  await page.click('text=It’s all packed already');
  assert.equal(await said(), 'All 9 in the Toiletries bag are packed.');
  await toastUndo(page);
  assert.deepEqual([await tick('Floss').getAttribute('aria-checked'), await tick('Razor').getAttribute('aria-checked')], ['true', 'false'], 'Undo puts back the ticks there were');

  // Laundry after four days: socks stop at four, and the row says why. Back up to five, the tick on four comes off.
  const trip = page.url();
  await page.goto(base + '#/settings');
  for (let i = 0; i < 3; i++) await page.click('[aria-label="One fewer"]');
  assert.equal(await page.locator('.stepper output').innerText(), '4 days');
  await page.goto(trip);
  assert.equal(await row(page, 'Socks').locator('.name').innerText(), 'Socks ×4');
  assert.match(await row(page, 'Socks').innerText(), /One a day, up to 4: laundry after that/);
  assert.equal(await tick('Socks').getAttribute('aria-checked'), 'true', 'fewer is still packed');
  assert.doesNotMatch(await row(page, 'Belt').innerText(), /laundry/);
  await page.goto(base + '#/settings');
  await page.click('[aria-label="One more"]');
  assert.equal(await said(), 'Socks needs more now (×5), so it’s unticked.');
  await page.goto(trip);
  assert.equal(await tick('Socks').getAttribute('aria-checked'), 'false');
  // Two for each day, from How many in My list: twice as many, stopped at twice the laundry limit.
  await page.goto(base + '#/list');
  await page.locator('.edit-row', { hasText: 'Socks' }).click();
  const howMany = page.locator('.sheet label', { hasText: 'How many' }).locator('select');
  assert.deepEqual((await howMany.locator('option').allInnerTexts()).slice(-6), ['One for each day (up to 5)', 'Two for each day (up to 10)', 'Three for each day (up to 15)', 'One for each day, every day', 'Two for each day, every day', 'Three for each day, every day']);
  await howMany.selectOption({ label: 'Two for each day (up to 10)' });
  await page.click('.sheet .btn.primary');
  await drawn(page);
  assert.equal(await page.locator('.edit-row', { hasText: 'Socks' }).locator('.name').innerText(), 'Socks · two a day');
  // A count over 6, as a pasted "Hangers x10" has, shows in How many and stays when something else is changed.
  await page.evaluate(() => { const { store, M, render } = window.carryOn; store.apply(d => M.putItem(d, { id: 'i-hangers', name: 'Hangers', bag: 's-clothes', qty: 10 })); render(); });
  await page.locator('.edit-row', { hasText: 'Hangers' }).click();
  assert.equal(await howMany.evaluate(s => s.options[s.selectedIndex].text), '10');
  await page.fill('.sheet input[type="text"] >> nth=0', 'Travel hangers');
  await page.click('.sheet .btn.primary');
  await drawn(page);
  assert.equal(await page.locator('.edit-row', { hasText: 'Travel hangers' }).locator('.name').innerText(), 'Travel hangers ×10');
  await page.evaluate(() => { const { store, M, render } = window.carryOn; store.apply(d => M.removeItem(d, 'i-hangers')); render(); });
  await page.goto(trip);
  assert.equal(await row(page, 'Socks').locator('.name').innerText(), 'Socks ×10');
  await page.goto(base + '#/settings');
  await page.click('[aria-label="One fewer"]');
  await page.goto(trip);
  assert.equal(await row(page, 'Socks').locator('.name').innerText(), 'Socks ×8');
  assert.match(await row(page, 'Socks').innerText(), /Two a day, up to 8: laundry after that/);
  await page.goto(base + '#/settings');
  await page.click('[aria-label="One more"]');
  await page.goto(trip);
  // The bag that finishes the packing: it says everything's packed, and its Undo takes back just that bag.
  await page.evaluate(() => {
    const { store, M, R, render } = window.carryOn, id = location.hash.split('/')[2], p = R.plan(store.doc, store.doc.trips[id], 'go');
    store.apply(d => M.markAll(d, id, p.groups.concat(p.tasks).filter(g => g.bag.name !== 'Toiletries bag').flatMap(g => g.rows).map(r => r.key), 1));
    render();
  });
  await page.locator('.bag', { hasText: 'Toiletries bag' }).locator('.bag-head .icon-btn').click();
  await page.click('text=It’s all packed already');
  assert.equal(await said(), 'Everything for Chicago is packed.');
  assert.equal(await page.locator('.progress p').innerText(), 'All packed');
  await toastUndo(page);
  const [done, of] = (await page.locator('.progress p').innerText()).match(/^(\d+) of (\d+)/).slice(1).map(Number);
  assert.equal(of - done, 8, 'all but Floss in the Toiletries bag unticked again, and nothing else');
  assert.equal(await page.locator('.bag', { hasText: 'Toiletries bag' }).locator('.count .sr-only').textContent(), '1 of 9 packed');
  await ctx.close();
}

// ================= Counts by the day: every day, and laundry there or not =================
// Contact lenses and dog food run out: One for each day, every day, in How many, counts them for every day of the
// trip, past the laundry limit socks stop at. A trip with no laundry there (Laundry there: No) counts everything by the
// day for every day.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/list');
  await page.fill('[data-key="add:s-toiletries"]', 'Contact lenses');
  await page.press('[data-key="add:s-toiletries"]', 'Enter');
  await drawn(page);
  await page.locator('.edit-row', { hasText: 'Contact lenses' }).click();
  const howMany = page.locator('.sheet label', { hasText: 'How many' }).locator('select');
  await howMany.selectOption({ label: 'One for each day, every day' });
  await page.click('.sheet .btn.primary');
  await drawn(page);
  assert.equal(await page.locator('.edit-row', { hasText: 'Contact lenses' }).locator('.name').innerText(), 'Contact lenses · one a day, every day');
  // Opened again, it says so; changed to up to the laundry limit and back, it says that.
  await page.locator('.edit-row', { hasText: 'Contact lenses' }).click();
  assert.equal(await howMany.evaluate(s => s.options[s.selectedIndex].text), 'One for each day, every day');
  await closeSheet(page);
  // Ten days, with the laundry limit of 7: socks stop at 7 and say why; the lenses don't.
  await page.goto(base + '#/');
  await planTrip(page, { where: 'Chicago', from: 3, to: 12, by: 'Driving' });
  assert.equal(await row(page, 'Socks').locator('.name').innerText(), 'Socks ×7');
  assert.match(await row(page, 'Socks').innerText(), /One a day, up to 7: laundry after that/);
  assert.equal(await row(page, 'Contact lenses').locator('.name').innerText(), 'Contact lenses ×10');
  assert.doesNotMatch(await row(page, 'Contact lenses').innerText(), /laundry/);
  // Ticked for 10, then back to up to the laundry limit: 7 now, still ticked.
  await tickRow(page, 'Contact lenses');
  const trip = page.url();
  await page.goto(base + '#/list');
  await page.locator('.edit-row', { hasText: 'Contact lenses' }).click();
  await howMany.selectOption({ label: 'One for each day (up to 7)' });
  await page.click('.sheet .btn.primary');
  await drawn(page);
  assert.equal(await page.locator('.edit-row', { hasText: 'Contact lenses' }).locator('.name').innerText(), 'Contact lenses · one a day');
  await page.goto(trip);
  assert.equal(await row(page, 'Contact lenses').locator('.name').innerText(), 'Contact lenses ×7');
  assert.equal(await row(page, 'Contact lenses').locator('.tick').getAttribute('aria-checked'), 'true', 'fewer is still packed');
  await fits(page, 'the trip with things every day');
  // No laundry there: socks and lenses for every day, unticked as they need more now, and the row says why.
  await tickRow(page, 'Socks');
  await page.click('.pass .icon-btn');
  await page.waitForSelector('#washLabel');
  const wash = () => page.locator('.seg[aria-labelledby="washLabel"] button[aria-pressed="true"]').innerText();
  assert.equal(await wash(), 'Auto');
  assert.equal(await page.locator('#washHelp').innerText(), 'Auto or Yes: socks and the like stop at 7 days, for laundry after that, as Settings says. No: for every day of the trip.');
  await page.click('[data-key="wash:no"]');
  assert.equal(await wash(), 'No');
  await page.click('text=Save');
  await page.waitForSelector('.pass h1');
  await until(async () => /need more now \(×10\), so they’re unticked\.$/.test(await page.locator('#toast span').innerText().catch(() => '')), 'the toast');
  assert.match(await page.locator('#toast span').innerText(), /^(Contact lenses and Socks|Socks and Contact lenses) need more now/);
  assert.equal(await row(page, 'Socks').locator('.name').innerText(), 'Socks ×10');
  assert.match(await row(page, 'Socks').innerText(), /One a day, every day: no laundry there/);
  assert.doesNotMatch(await row(page, 'Socks').innerText(), /laundry after that/);
  assert.equal(await row(page, 'Socks').locator('.tick').getAttribute('aria-checked'), 'false');
  // Kept, and planned again it's the same.
  await page.click('.pass .icon-btn');
  await page.waitForSelector('#washLabel');
  assert.equal(await wash(), 'No');
  await page.click('text=Plan another like this');
  await page.waitForSelector('#washLabel');
  assert.equal(await wash(), 'No', 'Plan another like this: as this one');
  // A new trip starts on Auto.
  await page.goto(base + '#/new');
  await page.waitForSelector('#washLabel');
  assert.equal(await wash(), 'Auto');
  await fits(page, 'Plan a trip with Laundry there');
  await ctx.close();
}

// ================= Also driving: a rental car on a flying trip =================
// Under Getting there, Also picks the other ways as well: a flying trip with a rental brings what comes when driving,
// saying "Also driving", and the boarding pass says "Flying + car". Edit, Plan another like this and What this trip
// calls for keep it; picked as the way there, it's no longer one as well.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.click('text=Plan a trip');
  await page.waitForSelector('.also');
  const also = () => page.locator('.also .chip').allInnerTexts(), pressed = () => page.locator('.also .chip[aria-pressed="true"]').allInnerTexts();
  assert.deepEqual([await also(), await pressed()], [['🚗 Driving', '🚆 Train'], []], 'flying: the other two');
  await page.click('[data-key="also:drive"]');
  assert.deepEqual(await pressed(), ['🚗 Driving']);
  // Driving picked as the way there: Also offers the other two, and driving is no longer one as well.
  await page.locator('.form .seg button', { hasText: 'Driving' }).click();
  assert.deepEqual([await also(), await pressed()], [['✈️ Flying', '🚆 Train'], []]);
  await page.locator('.form .seg button', { hasText: 'Flying' }).click();
  assert.deepEqual([await also(), await pressed()], [['🚗 Driving', '🚆 Train'], []]);
  await page.click('[data-key="also:drive"]');
  await fits(page, 'Plan a trip with Also');
  await page.fill('#where', 'Lisb');
  await page.locator('.results button').first().click();
  await page.fill('#start', await day(page, 3));
  await page.fill('#end', await day(page, 7));
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  assert.equal(await page.locator('.pass-row div', { hasText: 'By' }).locator('dd').innerText(), 'Flying + car');
  assert.match(await row(page, 'Car charger').innerText(), /🚗 Also driving/);
  assert.ok((await rowsText(page)).includes('Neck pillow'), 'still flying');
  assert.match(await page.locator('.bag', { hasText: 'Liquids bag' }).locator('.bag-note').innerText(), /for a carry-on/, 'the airport rule, flying');
  assert.ok((await page.locator('.needs .chip').allInnerTexts()).some(x => x.includes('Also driving')), 'This trip calls for says it');
  await fits(page, 'a trip flying and driving');
  // Its luggage tag says it too, for a screen reader.
  await page.click('main .crumb');
  assert.equal(await page.locator('.tag-card .dates .sr-only').textContent(), 'flying + car');
  await page.click('.tag-card');
  await page.waitForSelector('.pass h1');
  // Edit keeps it, and so does Plan another like this.
  await page.click('.pass .icon-btn');
  await page.waitForSelector('.also');
  assert.deepEqual(await pressed(), ['🚗 Driving'], 'Edit');
  await page.click('text=Plan another like this');
  await page.waitForSelector('.also');
  assert.deepEqual(await pressed(), ['🚗 Driving'], 'Plan another like this');
  await page.goBack();
  await page.goBack();
  await page.waitForSelector('.pass h1');
  // Its chip in This trip calls for opens the sheet at its Also chip, not at Driving as the way there.
  await page.click('.needs [data-key="chip:drive"]');
  await until(() => sheetOpen(page), 'the sheet');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'also:drive', 'the focus on Also’s Driving');
  await closeSheet(page);
  // What this trip calls for has it too: taken off there, the car charger goes, and the change is said.
  await page.click('[data-key="conds"]');
  await until(() => sheetOpen(page), 'the sheet');
  assert.deepEqual(await page.locator('.sheet .also .chip[aria-pressed="true"]').allInnerTexts(), ['🚗 Driving']);
  await page.click('.sheet [data-key="also:drive"]');
  await closeSheet(page);
  assert.equal(await row(page, 'Car charger').count(), 0);
  assert.equal(await page.locator('.pass-row div', { hasText: 'By' }).locator('dd').innerText(), 'Flying');
  await until(async () => /Car charger is off/.test(await page.locator('#toast span').innerText().catch(() => '')), 'what changed');
  // On there again, then driving picked as the way there: just Driving.
  await page.click('[data-key="conds"]');
  await until(() => sheetOpen(page), 'the sheet');
  await page.click('.sheet [data-key="also:drive"]');
  await page.click('.sheet [data-key="travel:drive"]');
  assert.deepEqual([await page.locator('.sheet .also .chip').allInnerTexts(), await page.locator('.sheet .also .chip[aria-pressed="true"]').allInnerTexts()], [['✈️ Flying', '🚆 Train'], []]);
  await closeSheet(page);
  assert.equal(await page.locator('.pass-row div', { hasText: 'By' }).locator('dd').innerText(), 'Driving');
  assert.equal(await page.evaluate(() => Object.values(window.carryOn.store.doc.trips)[0].set.drive.v), null, 'no longer one as well');
  await ctx.close();
}

// ================= Long stay picks itself on long trips =================
// In an occasion's editor, Pick it by itself on trips of so many nights or more: on Plan a trip, its chip turns on
// once the dates reach it, saying why, and off again if they go back under, till it's tapped; tapped, it stays as
// tapped. Editing, only dates that reach it from a trip saved shorter turn it on.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.putItem(M.putTag(d, { id: 'long', name: 'Long stay', icon: '🏡' }), { name: 'Extra towels', bag: 's-clothes', when: ['long'] })); });
  await page.goto(base + '#/list');
  await page.click('[data-key="occ:long"]');
  const self = page.locator('.sheet [data-key="occ-self"]');
  assert.equal(await self.evaluate(s => s.options[s.selectedIndex].text), 'Off', 'off till it’s set');
  assert.deepEqual(await self.locator('option').allInnerTexts(), ['Off', 'On trips of 7 nights or more', 'On trips of 14 nights or more', 'On trips of 21 nights or more', 'On trips of 28 nights or more']);
  await fits(page, 'an occasion’s editor');
  await self.selectOption('14');
  await page.click('.sheet .btn.primary');
  await until(async () => !(await sheetOpen(page)), 'the sheet to close');
  assert.equal(await page.evaluate(() => window.carryOn.store.doc.tags.long.nights.v), 14);
  await page.click('[data-key="occ:long"]');
  assert.equal(await self.evaluate(s => s.options[s.selectedIndex].text), 'On trips of 14 nights or more', 'opened again, as saved');
  await closeSheet(page);
  // Plan a trip: off for a week; on at 14 nights, saying why; off again under 14, as it wasn't tapped.
  await page.goto(base + '#/new');
  await page.waitForSelector('.form');
  const chip = page.locator('.form [data-key="tag:long"]'), line = page.locator('.form .brings');
  await page.fill('#where', 'Lisb');
  await page.locator('.results button').first().click();
  await page.fill('#start', await day(page, 10));
  await page.fill('#end', await day(page, 17));
  assert.equal(await chip.getAttribute('aria-pressed'), 'false', 'a week: off');
  await page.fill('#end', await day(page, 24));
  assert.equal(await chip.getAttribute('aria-pressed'), 'true', '14 nights: on');
  assert.equal(await line.innerText(), 'Long stay: on for trips of 14 nights or more. Long stay brings Extra towels.');
  await page.fill('#end', await day(page, 20));
  assert.equal(await chip.getAttribute('aria-pressed'), 'false', 'under 14 again, before a tap: off');
  assert.match(await line.innerText(), /^Occasions, if any/);
  await page.fill('#end', await day(page, 30));
  assert.equal(await chip.getAttribute('aria-pressed'), 'true');
  // Tapped, it stays as tapped, though the dates change; a reload keeps that.
  await chip.click();
  await page.fill('#end', await day(page, 12));
  await page.fill('#end', await day(page, 31));
  assert.equal(await chip.getAttribute('aria-pressed'), 'false', 'tapped off: stays off');
  await page.reload();
  await page.waitForSelector('.form');
  await page.fill('#end', await day(page, 15));
  await page.fill('#end', await day(page, 32));
  assert.equal(await chip.getAttribute('aria-pressed'), 'false', 'and after a reload');
  await chip.click();
  assert.equal(await line.innerText(), 'Long stay brings Extra towels.', 'on by hand: nothing to explain');
  await fits(page, 'Plan a trip with Long stay picked');
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  assert.ok((await rowsText(page)).includes('Extra towels'));
  // Editing a long trip with it taken off: other dates that are still long leave it off.
  await page.click('[data-key="conds"]');
  await until(() => sheetOpen(page), 'the sheet');
  await page.click('.sheet [data-key="tag:long"]');
  await closeSheet(page);
  await page.click('.pass .icon-btn');
  await page.waitForSelector('.form');
  assert.equal(await chip.getAttribute('aria-pressed'), 'false');
  await page.fill('#end', await day(page, 33));
  assert.equal(await chip.getAttribute('aria-pressed'), 'false', 'still long: as it was');
  // Under 14 and long again on the way (a date typed a digit at a time on a computer): still off, as the trip was saved
  // long.
  await page.fill('#end', await day(page, 13));
  await page.fill('#end', await day(page, 25));
  assert.equal(await chip.getAttribute('aria-pressed'), 'false', 'saved long with it off: stays off');
  // Saved short, then edited long: on, as the new dates reach it, saying why.
  await page.fill('#end', await day(page, 13));
  await page.click('text=Save');
  await page.waitForSelector('.pass h1');
  await page.click('.pass .icon-btn');
  await page.waitForSelector('.form');
  await page.fill('#end', await day(page, 25));
  assert.equal(await chip.getAttribute('aria-pressed'), 'true', 'newly long: on');
  assert.equal(await line.innerText(), 'Long stay: on for trips of 14 nights or more. Long stay brings Extra towels.');
  await page.click('text=Save');
  await page.waitForSelector('.pass h1');
  assert.equal(await page.evaluate(() => Object.values(window.carryOn.store.doc.trips)[0].set.long.v), true);
  // Edited again, already on: nothing to explain.
  await page.click('.pass .icon-btn');
  await page.waitForSelector('.form');
  assert.equal(await line.innerText(), 'Long stay brings Extra towels.', 'on already: no why');
  await ctx.close();
}

// ================= A whole bag packed last =================
// Pack it last on a bag in My list, or for one trip from its ⋯: the whole bag comes after the others, "Dog bag · last
// out the door", and counts toward the morning.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/list');
  await page.click('text=Add a bag or a list of jobs');
  await page.fill('#sheet input[type=text] >> nth=0', 'Dog bag');
  await page.locator('#sheet .icon-pick button', { hasText: '🐶' }).click();
  assert.equal(await page.locator('#sheet .last-pick').isHidden(), false);
  await page.getByLabel('It holds').selectOption('leave');
  assert.equal(await page.locator('#sheet .last-pick').isHidden(), true, 'not for a list of jobs');
  await page.getByLabel('It holds').selectOption('bag');
  await page.check('#sheet .last-pick input');
  await page.click('#sheet >> text=Add it');
  await until(async () => !(await sheetOpen(page)), 'the sheet to close');
  await drawn(page);
  const dogBag = page.locator('.bag.edit', { has: page.locator('h2', { hasText: /^Dog bag$/i }) });
  assert.equal(await dogBag.locator('.bag-note').innerText(), '🚪 Packed last, after the other bags');
  for (const name of ['Leash', 'Food and water bowls']) {
    await dogBag.locator('.add-row input').fill(name);
    await dogBag.locator('.add-row input').press('Enter');
    await drawn(page);
  }
  // On a trip: after the other bags and Add something, before the house jobs, saying so.
  await page.goto(base + '#/');
  await planTrip(page, { where: 'Chicago', from: 3, to: 5, by: 'Driving' });
  const order = await page.evaluate(() => [...document.querySelectorAll('.trip-list > .bag, .trip-list > .add-extra')].map(el => el.matches('.add-extra') ? '+' : el.querySelector('h2').textContent));
  assert.deepEqual(order.slice(-3), ['+', 'Dog bag · last out the door', 'Leaving the house'], order.join(' | '));
  assert.equal(await page.locator('.jump .chip').nth(-2).getAttribute('aria-label'), 'Dog bag, 0 of 2 packed', 'in the row of bags, in its place');
  // Every other bag packed: the evening says the dog bag is for the morning.
  await page.evaluate(() => {
    const { store, M, R, render } = window.carryOn, id = location.hash.split('/')[2], p = R.plan(store.doc, store.doc.trips[id], 'go');
    store.apply(d => M.markAll(d, id, p.groups.filter(g => !g.last).flatMap(g => g.rows).map(r => r.key).filter(k => k !== 'p:s-toiletries-toothbrush'), 1));
    render();
  });
  await tickRow(page, 'Toothbrush');
  // What's left in it, by count, so the words add up to the number before them.
  const evening = await page.locator('#toast span').innerText();
  const [, all, jobs] = evening.match(/^All packed but (\d+) for the morning: 2 things in the Dog bag and (\d+) jobs in Leaving the house\.$/) || [];
  assert.ok(all && jobs, evening);
  assert.equal(+all, 2 + +jobs, 'the dog bag’s 2 and the jobs');
  assert.match(await page.locator('.progress p').innerText(), /^All packed but \d+ for the morning$/);
  // With the rest this trip, from its ⋯: in its place, and the bags aren't all packed now. Undo puts it back last.
  await page.locator('.bag', { has: page.locator('h2', { hasText: 'Dog bag' }) }).locator('.bag-head .icon-btn').click();
  assert.match(await page.locator('#sheet .stack + p').innerText(), /Packed last, it comes after the other bags, for the morning\.$/);
  await page.click('#sheet >> text=Pack it with the rest this trip');
  assert.equal(await page.locator('#toast span').innerText(), 'The Dog bag is packed with the rest.');
  await drawn(page);
  assert.equal(await page.locator('.bag h2', { hasText: 'Dog bag' }).innerText(), 'DOG BAG');
  assert.match(await page.locator('.progress p').innerText(), /^\d+ of \d+ packed$/);
  await toastUndo(page);
  await drawn(page);
  assert.equal(await page.locator('.bag h2', { hasText: 'Dog bag' }).innerText(), 'DOG BAG · last out the door');
  await fits(page, 'a trip with a bag packed last');
  await ctx.close();
}

// ================= Add it to my list keeps the thing on the trip =================
// Something just for this trip, put on My list for every trip, stays on the trip it came from wherever it is: in a bag
// the trip no longer brings, or under Not in a bag once its bag is deleted from My list, which stays deleted.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving', on: ['Work'] });
  const said = () => page.locator('#toast span').innerText();
  const total = async () => +(await page.locator('.progress p').innerText()).match(/of (\d+)/)[1];
  const bagOf = async name => { assert.equal(await row(page, name).count(), 1, `${name} on the trip`); return row(page, name).evaluate(li => li.closest('.bag').dataset.bag); };
  const workMore = page.locator('[data-key="bagmore:s-work"]');
  // The badge packed, and a laptop stand in the Work bag just for this trip; then the trip is no longer for work. The
  // badge is still there, packed, and so is the laptop stand.
  await tickRow(page, 'Badge');
  await workMore.click();
  await page.click('text=Add something to this bag');
  await page.fill('.sheet input[type="text"]', 'Laptop stand');
  await page.click('.sheet .btn.primary');
  await page.locator('.needs .chip', { has: page.locator('b', { hasText: /^Work$/ }) }).click();
  await until(() => sheetOpen(page), 'What this trip calls for');
  await page.click('#sheet [data-key="tag:work"]');
  await closeSheet(page);
  assert.match(await row(page, 'Laptop stand').innerText(), /Just for this trip/);
  let n = await total();
  await more(page, 'Laptop stand');
  await page.click('text=Add it to my list for every trip');
  assert.equal(await said(), 'Laptop stand is on your list for every trip now.');
  assert.equal(await bagOf('Laptop stand'), 's-work', 'still on the trip, in the Work bag');
  assert.match(await row(page, 'Laptop stand').innerText(), /Added for this trip/);
  assert.equal(await total(), n, 'the same count');
  // Put on My list from the ⋯ of that bag, which the trip leaves home (it shows for what's in it): on the trip too.
  await workMore.click();
  await page.click('text=Add something to this bag');
  await page.fill('.sheet input[type="text"]', 'Desk lamp');
  await page.locator('.sheet label.check input').check();
  await page.click('.sheet .btn.primary');
  assert.equal(await said(), 'Desk lamp is on your list now.');
  assert.equal(await bagOf('Desk lamp'), 's-work', 'on the trip, in the Work bag');
  assert.equal(await total(), n + 1);
  // Something in the Day bag just for this trip, then the Day bag deleted from My list: under Not in a bag. Put on My
  // list, it goes in the bag its sheet shows, with the count as it was, and the Day bag stays deleted.
  await page.click('text=Add something for this trip');
  await page.fill('.sheet input[type="text"]', 'Gift for the hosts');
  await page.selectOption('.sheet select', { label: '🎒 Day bag' });
  await page.click('.sheet .btn.primary');
  const tripAt = page.url();
  await page.goto(base + '#/list');
  await page.click('[aria-label="Change Day bag"]');
  await confirmTwice(page.locator('.sheet .btn.danger-quiet'));
  await page.goto(tripAt);
  await page.waitForSelector('.pass h1');
  assert.equal(await bagOf('Gift for the hosts'), '_loose', 'under Not in a bag');
  n = await total();
  await more(page, 'Gift for the hosts');
  const shown = await page.locator('.sheet select').inputValue();
  assert.ok(shown && shown !== 's-daybag', `the sheet shows a bag that's there (${shown})`);
  await page.click('text=Add it to my list for every trip');
  assert.equal(await bagOf('Gift for the hosts'), shown, 'in the bag its sheet showed');
  assert.equal(await total(), n, 'the same count');
  assert.ok(!(await page.locator('.bag h2').allInnerTexts()).includes('DAY BAG'), 'no Day bag on the trip');
  await page.goto(base + '#/list');
  assert.ok(!(await page.locator('.bag.edit h2').allInnerTexts()).includes('DAY BAG'), 'and none in My list');
  assert.equal(await page.locator(`.bag.edit[data-bag="${shown}"] .name`, { hasText: /^Gift for the hosts$/ }).count(), 1, 'the gift in that bag there');
  await ctx.close();
}

// ================= A new trip says what its list picked =================
// Once its forecast is in, Make my list (and Go again, and Plan another like this) says what the new list is: how many
// to pack, and up to three things on it only for the weather or the place, in the list's order. Once per trip made:
// leaving the trip before the forecast lands lets it go, and so does something else said meanwhile.
{
  const { ctx, page } = await phone();
  let open = () => {}, gate = null;
  const hold = () => { gate = new Promise(r => { open = () => { gate = null; r(); }; }); };
  await ctx.route('https://api.open-meteo.com/**', async route => { if (gate) await gate; await route.fallback(); });
  await page.click('text=Start with a starter list');
  await page.evaluate(() => { document.getElementById('toast').hidden = true; });
  const said = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.hidden ? '' : t.querySelector('span')?.textContent || ''; });
  hold();
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await wait(300);
  assert.equal(await said(), '', 'nothing till the forecast is in');
  open();
  await until(async () => /list is ready/.test(await said()), 'what the list picked');
  const total = (await page.locator('.progress p').innerText()).match(/of (\d+)/)[1];
  assert.equal(await said(), `Lisbon’s list is ready: ${total} to pack, with Sunscreen, Plug adapter and Passport for this trip.`);
  // Once: drawn again, or with the weather looked up again, it says nothing more.
  await page.evaluate(() => { document.getElementById('toast').hidden = true; window.carryOn.render(); });
  await page.click('[data-key="wx"]');
  await page.waitForSelector('.wx-days:not(.wait) li');
  await wait(300);
  assert.equal(await said(), '', 'said once');
  // Plan another like this says it too.
  await page.click('.pass .icon-btn');
  await page.click('text=Plan another like this');
  await page.waitForSelector('main h1:has-text("again")');
  await page.fill('#start', await day(page, 20));
  await page.fill('#end', await day(page, 22));
  await page.click('button:text-is("Make my list")');
  await page.waitForSelector('.pass h1');
  await until(async () => /^Lisbon’s list is ready: \d+ to pack, with /.test(await said()), 'Plan another like this');
  // With nothing only for the weather or the place (a place typed in, not looked up): how many, at once.
  await page.click('main .crumb');
  await planTrip(page, { where: 'Faraway', typed: true, from: 5, to: 6 });
  await until(async () => /^Faraway’s list is ready: \d+ to pack\.$/.test(await said()), 'with nothing picked for the weather or the place');
  // Left before the forecast lands: nothing.
  await page.evaluate(() => { document.getElementById('toast').hidden = true; });
  await page.click('main .crumb');
  hold();
  await planTrip(page, { where: 'Tok', from: 8, to: 10 });
  await page.click('main .crumb');
  await page.waitForSelector('.tag-card');
  open();
  await until(() => page.evaluate(() => [...document.querySelectorAll('.tag-card')].some(c => /TOKYO/.test(c.innerText) && /°/.test(c.innerText))), 'the forecast on Trips');
  await page.locator('.tag-card', { hasText: 'Tokyo' }).click();
  await page.waitForSelector('.pass h1');
  await wait(300);
  assert.equal(await said(), '', 'left before the forecast: nothing');
  // Something else said before the forecast lands: that stays, and this isn't said after it.
  await page.click('main .crumb');
  hold();
  await planTrip(page, { where: 'Port', from: 12, to: 14 });
  await page.click('main >> text=Add to my calendar');
  await until(async () => /^Saved Porto\.ics/.test(await said()), 'the calendar file saved');
  open();
  await page.waitForSelector('.wx-days:not(.wait) li');
  await wait(300);
  assert.match(await said(), /^Saved Porto\.ics/, 'what was said stays');
  await fits(page, 'a new trip');
  await ctx.close();
}

// ================= Changing a trip says what changed =================
// After Save on Edit trip, once the new forecast is in, and on closing What this trip calls for: what's on the list
// now and what's off, three names and "and 2 more" after that. Nothing changed, nothing's said.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.waitForSelector('.wx-days:not(.wait) li');
  const toasts = () => page.evaluate(() => window.toasts);
  await page.evaluate(() => {
    window.toasts = [];
    const el = document.getElementById('toast');
    new MutationObserver(() => { if (!el.hidden) window.toasts.push(el.firstChild?.textContent); }).observe(el, { childList: true, attributes: true });
  });
  const lookups = calls.length;
  // Lisbon to Reykjavík: said once the forecast for Reykjavík is in, not before.
  await page.click('[title="Edit this trip"]');
  await page.click('[aria-label="Pick another place"]');
  await page.fill('#where', 'Reyk');
  await page.locator('.results button').first().click();
  await page.click('text=Save');
  await page.waitForSelector('.pass h1');
  await until(async () => (await toasts()).length, 'what changed');
  assert.ok(calls.slice(lookups).some(c => c.startsWith('forecast')), 'after the new forecast');
  assert.deepEqual(await toasts(), ['Reykjavík: Warm coat, Gloves and hat and Snow boots are on now; Sunscreen, Swimsuit, Sandals and 3 more are off.']);
  assert.ok(await row(page, 'Snow boots').count() && !(await row(page, 'Sunscreen').count()), 'as the list says');
  // Twenty words take longer to read than a short toast's three seconds.
  await wait(3500);
  assert.equal(await page.locator('#toast').isHidden(), false, 'a long one stays long enough to read');
  // From What this trip calls for, on closing it, with everything changed there.
  await page.click('.needs .btn');
  await until(() => sheetOpen(page), 'the conditions sheet');
  const said = (await toasts()).length;
  await page.locator('.sheet .chip', { hasText: /Working out$/ }).click();
  await wait(300);
  assert.equal((await toasts()).length, said, 'nothing said while the sheet is open');
  await page.locator('.sheet .chip', { hasText: /Dressing up$/ }).click();
  await closeSheet(page);
  // Said from the sheet's close event, which comes a moment after it's closed.
  await until(async () => (await toasts()).at(-1) === 'Reykjavík: Workout clothes and Something dressy are on now.', 'what changed in the sheet, on closing it');
  // Nothing changed: nothing said.
  const n = (await toasts()).length;
  await page.click('[title="Edit this trip"]');
  await page.click('text=Save');
  await page.waitForSelector('.pass h1');
  await page.click('.needs .btn');
  await until(() => sheetOpen(page), 'the conditions sheet');
  await closeSheet(page);
  await wait(500);
  assert.equal((await toasts()).length, n, 'nothing said');
  // Longer, and somewhere else: the socks ticked for the shorter trip come unticked, and what changed waits for that
  // toast's Undo to go.
  await tickRow(page, 'Socks');
  await page.click('[title="Edit this trip"]');
  await page.click('[aria-label="Pick another place"]');
  await page.fill('#where', 'Lisb');
  await page.locator('.results button').first().click();
  await page.fill('#end', await day(page, 8));
  await page.click('text=Save');
  await page.waitForSelector('.pass h1');
  await until(async () => (await toasts()).at(-1) === 'Socks needs more now (×6), so it’s unticked.', 'the socks unticked');
  await page.waitForSelector('.wx-days:not(.wait) li');
  await wait(500);
  assert.equal((await toasts()).at(-1), 'Socks needs more now (×6), so it’s unticked.', 'Undo stays');
  await toastUndo(page);
  await until(async () => /^Lisbon: .+ are on now; .+ are off\.$/.test((await toasts()).at(-1)), 'what changed, after Undo');
  // Changed in My list from the trip's ⋯, a thing that leaves the trip says so, and waits under Left off; closed
  // without saving, nothing's said. A bag changed from its ⋯ the same.
  await wait(8500);
  const m = (await toasts()).length;
  await more(page, 'Sunscreen');
  await page.click('#sheet >> text=Change it in My list');
  await until(async () => (await page.locator('#sheetTitle').innerText()) === 'SUNSCREEN', 'the editor');
  await closeSheet(page);
  await wait(300);
  assert.equal((await toasts()).length, m, 'closed without saving: nothing said');
  await more(page, 'Sunscreen');
  await page.click('#sheet >> text=Change it in My list');
  await until(async () => (await page.locator('#sheetTitle').innerText()) === 'SUNSCREEN', 'the editor');
  for (const c of ['Hot', 'Some sun', 'Strong sun']) await page.locator('.sheet .cond-pick .chip', { hasText: new RegExp(` ${c}$`) }).first().click();
  for (const c of ['Swimming']) await page.locator('.sheet .cond-pick .chip[aria-pressed="true"]', { hasText: new RegExp(` ${c}$`) }).first().click();
  await page.locator('.sheet .cond-pick .chip', { hasText: / Cold$/ }).first().click();
  await page.click('.sheet button:text-is("Save")');
  await until(async () => (await toasts()).at(-1) === 'Lisbon: Sunscreen is off.', 'what changing it did to the trip');
  await drawn(page); // said at once, and the trip drawn just after
  assert.equal(await row(page, 'Sunscreen').count(), 0);
  if ((await page.locator('.left-head').getAttribute('aria-expanded')) !== 'true') await page.click('.left-head');
  assert.match(await page.locator('.left .row', { hasText: 'Sunscreen' }).innerText(), /Only when it’s cold/);
  await page.locator('.bag', { has: page.locator('h2', { hasText: /^Day bag$/i }) }).locator('[data-key^="bagmore:"]').click();
  await page.click('#sheet >> text=Change it in My list');
  await until(async () => /DAY BAG$/.test(await page.locator('#sheetTitle').innerText()), 'the bag’s editor');
  await page.click('.sheet summary:text-is("Bring it only when the trip calls for…")');
  await page.locator('.sheet .cond-pick .chip', { hasText: / Cold$/ }).first().click();
  await page.click('.sheet button:text-is("Save")');
  await until(async () => /^Lisbon: .+ (is|are) off\.$/.test((await toasts()).at(-1)), 'what changing the bag did to the trip');
  assert.ok((await page.locator('.left .row').allInnerTexts()).some(x => x.startsWith('🎒 Day bag')), 'the bag under Left off');
  await ctx.close();
}

// ================= The last day: coming home =================
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: -2, to: 0, by: 'Driving' });
  const tick = name => row(page, name).locator('.tick');
  const said = () => page.locator('#toast span').innerText();
  assert.equal(await page.locator('.seg.mode [aria-pressed="true"]').innerText(), 'Coming home');
  // Nothing ticked going, so everything's listed: something bought there joins it.
  const addHome = async (name, bag) => {
    await page.click('text=Add something to bring home');
    await until(() => sheetOpen(page), 'the sheet');
    assert.equal(await page.locator('.sheet input[type=checkbox]').count(), 0, 'not a thing for every trip');
    await page.fill('.sheet input[type="text"]', name);
    await page.selectOption('.sheet select', { label: bag });
    await page.click('.sheet .btn.primary');
  };
  await addHome('Souvenir mug', '🎒 Day bag');
  assert.equal(await said(), 'Souvenir mug is in the Day bag, to bring home.');
  assert.ok((await rowsText(page)).includes('Belt'), 'the rest still listed');
  await tickRow(page, 'Souvenir mug');
  assert.equal(await tick('Souvenir mug').getAttribute('aria-checked'), 'true');
  await toastUndo(page);
  assert.equal(await row(page, 'Souvenir mug').count(), 0, 'Undo takes it off');
  // With things ticked going, coming home lists only those: something bought there is listed with them.
  await page.click('text=Going');
  await drawn(page);
  for (const n of ['Belt', 'Shoes']) await tickRow(page, n);
  await page.click('text=Coming home');
  await drawn(page);
  const things = () => page.locator('main .bag:not(.jobs) .name').allInnerTexts();
  await addHome('Maple syrup', '👕 Clothes');
  assert.deepEqual((await things()).sort(), ['Belt', 'Maple syrup', 'Shoes']);
  await tickRow(page, 'Maple syrup');
  assert.equal(await tick('Maple syrup').getAttribute('aria-checked'), 'true', 'and tickable');
  // Packed going, then deleted from My list on the trip: it still comes home, and says so.
  const tripAt = page.url();
  await page.goto(base + '#/list');
  await page.locator('.edit-row', { hasText: 'Belt' }).click();
  await page.click('.sheet .btn.danger-quiet');
  await page.goto(tripAt);
  await page.waitForSelector('.pass h1');
  assert.deepEqual((await things()).sort(), ['Belt', 'Maple syrup', 'Shoes']);
  assert.match(await row(page, 'Belt').innerText(), /No longer on your list/);
  await tickRow(page, 'Belt');
  assert.equal(await tick('Belt').getAttribute('aria-checked'), 'true');
  // Something just for this trip, packed going, then put on My list, where it comes one a day: it was packed, so
  // on a trip under way its tick stays, and it comes home too.
  await page.click('text=Going');
  await drawn(page);
  await page.click('text=Add something for this trip');
  await page.fill('.sheet input[type="text"]', 'Wool socks');
  await page.selectOption('.sheet select', { label: '👕 Clothes' });
  await page.click('.sheet .btn.primary');
  await tickRow(page, 'Wool socks');
  await more(page, 'Wool socks');
  await page.click('text=Add it to my list for every trip');
  assert.equal(await row(page, 'Wool socks').locator('.name').innerText(), 'Wool socks ×3');
  assert.equal(await tick('Wool socks').getAttribute('aria-checked'), 'true', 'still packed');
  await page.click('text=Coming home');
  await drawn(page);
  assert.deepEqual((await things()).sort(), ['Belt', 'Maple syrup', 'Shoes', 'Wool socks ×3']);
  // Not bringing it back says so, with Undo, and so does changing your mind.
  await more(page, 'Shoes');
  await page.click('text=Not bringing it back');
  assert.equal(await said(), 'Shoes: not coming back.');
  assert.match(await row(page, 'Shoes').innerText(), /Not coming back/);
  await toastUndo(page);
  assert.doesNotMatch(await row(page, 'Shoes').innerText(), /Not coming back/, 'Undo brings it back');
  assert.equal(await tick('Shoes').getAttribute('aria-checked'), 'false');
  await tickRow(page, 'Shoes');
  await more(page, 'Shoes');
  await page.click('text=Not bringing it back');
  await toastUndo(page);
  assert.equal(await tick('Shoes').getAttribute('aria-checked'), 'true', 'Undo puts back the tick it had');
  await more(page, 'Shoes');
  await page.click('text=Not bringing it back');
  await more(page, 'Shoes');
  await page.click('text=It’s coming back after all');
  assert.equal(await said(), 'Shoes is coming back after all.');
  await toastUndo(page);
  assert.match(await row(page, 'Shoes').innerText(), /Not coming back/, 'Undo leaves it behind again');
  await more(page, 'Shoes');
  await page.click('text=It’s coming back after all');
  assert.equal(await tick('Shoes').getAttribute('aria-checked'), 'false');
  // When it's the last thing, all's back in the bags, and Undo still takes back just that.
  await page.evaluate(() => {
    const { store, M, R, render } = window.carryOn, id = location.hash.split('/')[2], p = R.plan(store.doc, store.doc.trips[id], 'back');
    store.apply(d => M.markAll(d, id, p.groups.concat(p.tasks).flatMap(g => g.rows).filter(r => r.name !== 'Shoes').map(r => r.key), 1));
    render();
  });
  await more(page, 'Shoes');
  await page.click('text=Not bringing it back');
  assert.equal(await said(), 'All back in the bags. Safe trip home.');
  await toastUndo(page);
  assert.equal(await tick('Shoes').getAttribute('aria-checked'), 'false');
  assert.match(await page.locator('.progress p').innerText(), /^\d+ of \d+ back in the bags$/);
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  assert.equal(await page.locator('.tag-card .when').innerText(), 'NOW · BACK TODAY');
  // The tag counts the way the trip opens: Coming home, here.
  assert.match(await page.locator('.tag-card .packed').innerText(), /^\d+ of \d+ back in the bags$/);
  // Going, picked today, lasts the day. Picked on an earlier day, or kept from before a pick had its day, it doesn't
  // count, so the last day opens on Coming home.
  const opensOn = async () => { await page.reload(); await page.waitForSelector('.pass h1'); return page.locator('.seg.mode [aria-pressed="true"]').innerText(); };
  await page.goto(tripAt);
  await page.click('text=Going');
  assert.equal(await opensOn(), 'Going', 'picked today');
  const id = tripAt.split('/').at(-1);
  await page.evaluate(id => { const d = JSON.parse(localStorage.getItem('carry-on.device')); (d.modeOn ||= {})[id] = window.carryOn.D.add(window.carryOn.D.today(), -1); localStorage.setItem('carry-on.device', JSON.stringify(d)); }, id);
  assert.equal(await opensOn(), 'Coming home', 'picked yesterday');
  await page.evaluate(id => localStorage.setItem('carry-on.device', JSON.stringify({ hide: false, open: {}, mode: { [id]: 'go' } })), id);
  assert.equal(await opensOn(), 'Coming home', 'kept from before a pick had its day');
  await page.click('text=Going');
  assert.equal(await opensOn(), 'Going', 'picked again today');
  await ctx.close();
}

// ================= A look at Coming home before the trip =================
// Before a trip's first day, Coming home is only a look: once the trip is left, its luggage tag and its next opening are
// Going again, and nothing is kept for the day. From the first day on, a pick lasts the day.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 6 });
  const id = page.url().split('/').at(-1);
  await tickRow(page, 'Toothpaste');
  const opened = () => page.locator('.seg.mode [aria-pressed="true"]').innerText();
  const tag = name => page.locator('.tag-card', { has: page.locator('h2', { hasText: name }) });
  await page.click('.seg.mode >> text=Coming home');
  await drawn(page);
  assert.equal(await opened(), 'Coming home');
  assert.deepEqual(await page.locator('main .bag:not(.jobs) .name').allInnerTexts(), ['Toothpaste'], 'what was ticked going');
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  assert.match(await tag('Lisbon').locator('.packed').innerText(), /^1 of \d+ packed$/, 'the tag counts going');
  await tag('Lisbon').click();
  await page.waitForSelector('.pass h1');
  assert.equal(await opened(), 'Going', 'and the trip opens on Going');
  assert.equal(await page.evaluate(id => JSON.parse(localStorage.getItem('carry-on.device') || '{}').mode?.[id], id), undefined, 'nothing kept for the day');
  // Looked at, then Going again by hand, then left: Going.
  await page.click('.seg.mode >> text=Coming home');
  await drawn(page);
  await page.click('.seg.mode >> text=Going');
  await drawn(page);
  await page.click('.crumb');
  await tag('Lisbon').click();
  await page.waitForSelector('.pass h1');
  assert.equal(await opened(), 'Going');
  // Under way, Coming home picked lasts the day: on the tag, on opening it again, and through a reload.
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today(), chi = { name: 'Chicago', admin: 'Illinois', country: 'United States', cc: 'US', lat: 41.85, lon: -87.65 };
    store.apply(d => M.putTrip(d, { id: 'away', place: chi, start: D.add(t0, -1), end: D.add(t0, 2), travel: 'drive', name: '' }));
  });
  await page.goto(base + '#/trip/away');
  await page.waitForSelector('.pass h1:has-text("Chicago")');
  assert.equal(await opened(), 'Going');
  await page.click('.seg.mode >> text=Coming home');
  await drawn(page);
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  assert.match(await tag('Chicago').locator('.packed').innerText(), /back in the bags$/);
  await tag('Chicago').click();
  await page.waitForSelector('.pass h1:has-text("Chicago")');
  assert.equal(await opened(), 'Coming home');
  await page.reload();
  await page.waitForSelector('.pass h1:has-text("Chicago")');
  assert.equal(await opened(), 'Coming home', 'kept for the day');
  await ctx.close();
}

// ================= Jobs for when you're home =================
// My list offers the starter's checklist for when you're home. A trip shows it after the bags on Coming home and from
// its last day on, and beside Used up once it's over, with ticks that don't count toward getting back in the bags.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/list');
  await page.waitForSelector('.bag.edit');
  assert.deepEqual(await page.locator('.kind-head').allInnerTexts(), ['BEFORE YOU LEAVE HOME', 'BEFORE YOU LEAVE THE HOTEL', 'WHEN YOU’RE HOME']);
  assert.equal(await page.locator('.jobs-offer').last().locator('p').innerText(), 'Thermostat back to normal, water main and water heater back on, mail and deliveries back on, garbage service back on, groceries for the fridge.');
  await page.click('[data-key="starter-jobs:home"]');
  assert.equal(await page.locator('#toast span').innerText(), 'The starter’s home checklist is in: 5 jobs. Change them like anything on your list.');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Back home');
  await page.locator('[data-key="bagmore:s-home"]').click();
  await until(() => sheetOpen(page), 'the list’s sheet');
  assert.equal(await page.locator('.sheet select').first().evaluate(s => s.selectedOptions[0].textContent), 'Jobs for when you’re home');
  await closeSheet(page);
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today(), chi = { name: 'Chicago', admin: 'Illinois', country: 'United States', cc: 'US', lat: 41.85, lon: -87.65 };
    store.apply(d => M.putTrip(d, { id: 'mid', place: chi, start: D.add(t0, -2), end: D.add(t0, 2), travel: 'drive', name: 'Midway' }));
    store.apply(d => M.putTrip(d, { id: 'last', place: chi, start: D.add(t0, -2), end: t0, travel: 'drive', name: 'Last day' }));
    store.apply(d => M.putTrip(d, { id: 'over', place: chi, start: D.add(t0, -9), end: D.add(t0, -5), travel: 'drive', name: 'Over' }));
  });
  const home = page.locator('.bag[data-bag="s-home"]');
  const progress = () => page.locator('.progress p').innerText();
  // Under way, going: not yet. Coming home: after the bags.
  await page.goto(base + '#/trip/mid');
  await page.waitForSelector('.pass h1');
  assert.equal(await home.count(), 0, 'going, before the last day');
  await page.click('.seg.mode >> text=Coming home');
  await drawn(page);
  assert.equal(await page.evaluate(() => [...document.querySelectorAll('.trip-list > .bag')].at(-1).dataset.bag), 's-home', 'after the bags');
  assert.equal(await page.evaluate(() => document.querySelector('.trip-list > .bag').dataset.bag), 's-back', 'the hotel checklist still first');
  // The last day: on Coming home, where it opens, and ticked apart from what's back in the bags.
  await page.goto(base + '#/trip/last');
  await page.waitForSelector('.wx-days:not(.wait) li');
  await drawn(page);
  assert.equal(await page.locator('.seg.mode [aria-pressed="true"]').innerText(), 'Coming home');
  const was = await progress();
  await tickRow(page, 'Thermostat back to normal');
  assert.equal(await progress(), was, 'not in the count');
  assert.equal(await home.locator('.count > [aria-hidden="true"]').innerText(), '1/5');
  await until(async () => (await page.locator('#said').textContent()) === 'Back home: 1 of 5 done', 'what a screen reader hears', 2000);
  assert.equal(await page.locator('.jump li').last().locator('button').getAttribute('aria-label'), 'Back home, 1 of 5 done');
  // Going, on the last day, too.
  await page.click('.seg.mode >> text=Going');
  await drawn(page);
  assert.equal(await row(page, 'Thermostat back to normal').locator('.tick').getAttribute('aria-checked'), 'true', 'the same tick');
  await page.click('.seg.mode >> text=Coming home');
  await drawn(page);
  // All back in the bags, with Hide done on: a tick for home is no moment for the bags, which stay folded.
  await page.locator('.switch input').check();
  await drawn(page);
  await page.evaluate(() => {
    const { store, M, R, render } = window.carryOn, p = R.plan(store.doc, store.doc.trips.last, 'back');
    store.apply(d => M.markAll(d, 'last', [...p.groups, ...p.tasks].flatMap(g => g.rows).map(r => r.key), 1));
    render();
  });
  await page.waitForSelector('.all-bags');
  // The last of them ticked, which holds its list open for the moment, as a bag's last tick does.
  await page.evaluate(() => {
    const { store, M, render } = window.carryOn, jobs = ['water-main-and-water-heater-back-on', 'garbage-service-back-on', 'groceries-for-the-fridge'];
    store.apply(d => M.markAll(d, 'last', jobs.map(x => 'r:s-home-' + x), 1));
    render();
  });
  await tickRow(page, 'Mail and deliveries back on');
  assert.equal(await page.locator('.all-bags').count(), 1, 'folded at once');
  assert.equal(await home.locator('.count > [aria-hidden="true"]').innerText(), '5/5');
  await wait(1500);
  assert.equal(await page.locator('.all-bags').count(), 1, 'and after the moment');
  assert.match(await home.locator('.bag-done').innerText(), /^All 5 jobs done/, 'the list folds');
  await home.locator('.bag-done').click();
  await drawn(page);
  await row(page, 'Mail and deliveries back on').locator('.tick').click();
  await drawn(page);
  assert.equal(await page.locator('.all-bags').count(), 1, 'unticked: still folded');
  // On Trips, its luggage tag says so from its last day, and a trip under way before it doesn't; all back in the bags,
  // the line wraps short of the HOME stamp, on a narrow phone too. The trip that's over has none while you're away again.
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  const tagOf = name => page.locator('.tag-card', { has: page.locator('h2', { hasText: name }) });
  assert.equal(await tagOf('Last day').locator('.home-jobs').innerText(), '🏡 1 job for when you’re home');
  assert.equal(await tagOf('Midway').locator('.home-jobs').count(), 0, 'not before the last day');
  assert.equal(await page.locator('.home-line').count(), 0, 'away again: none under the trip that’s over');
  // (Where the stamp lands, once it has thumped down.)
  const clear = () => page.evaluate(() => {
    const tag = [...document.querySelectorAll('.tag-card')].find(x => x.querySelector('.home-jobs')), stamp = tag.querySelector('.stamp');
    for (const a of stamp.getAnimations()) a.finish();
    const s = stamp.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(tag.querySelector('.home-jobs'));
    return [...range.getClientRects()].every(r => r.right <= s.left || r.bottom <= s.top || r.top >= s.bottom || r.left >= s.right);
  });
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await clear(), true, `the line clear of the stamp at ${width}`);
    await fits(page, `Trips with a tag’s jobs for home at ${width}`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  // Over: beside Used up, on Coming home, where it opens.
  await page.evaluate(() => {
    const { store, M, render } = window.carryOn;
    store.apply(d => M.mark(M.mark(d, 'over', 'p:s-liquids-toothpaste', 1), 'over', 'r:s-liquids-toothpaste', 2));
    render();
  });
  await page.goto(base + '#/trip/over');
  await page.waitForSelector('.used-up');
  assert.equal(await page.evaluate(() => document.querySelector('.used-up').previousElementSibling?.dataset.bag), 's-home');
  await fits(page, 'a trip that’s over with its jobs for home');
  // Home from it, with no trip under way: on Trips, a line under it above Used up says how many are left, and opens the
  // trip at them, the list in view below the top bar with the focus on its heading. It goes once they're all ticked.
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.removeTrip(M.removeTrip(d, 'mid'), 'last')); });
  await page.goto(base + '#/');
  const homeLine = page.locator('.past li', { hasText: 'Over' }).locator('.home-line');
  assert.equal(await homeLine.innerText(), '🏡 5 jobs for when you’re home');
  assert.deepEqual(await page.locator('.past li', { hasText: 'Over' }).locator('.home-line, .used-line').evaluateAll(xs => xs.map(x => x.className)), ['home-line', 'used-line']);
  await fits(page, 'Trips with jobs for home and what a trip used up');
  await homeLine.click();
  await page.waitForSelector('.pass h1');
  assert.deepEqual(await page.evaluate(() => { const a = document.activeElement, r = a.closest('.bag').getBoundingClientRect(); return [a.textContent, r.top >= document.querySelector('.bar').offsetHeight && a.getBoundingClientRect().bottom <= innerHeight, scrollY > 0]; }), ['Back home', true, true], 'the list in view below the top bar, the focus on its heading');
  await tickRow(page, 'Water main and water heater back on');
  await page.goto(base + '#/');
  assert.equal(await homeLine.innerText(), '🏡 4 jobs for when you’re home');
  await page.evaluate(() => { const { store, M, R, render } = window.carryOn; store.apply(d => M.markAll(d, 'over', R.plan(d, d.trips.over, 'back').home.flatMap(g => g.rows).map(r => r.key), 1)); render(); });
  assert.equal(await homeLine.count(), 0, 'all ticked: the line goes');
  assert.equal(await page.locator('.used-line').innerText(), 'Used up: Toothpaste', 'Used up stays');
  await ctx.close();
}

// ================= A trip under way =================
// On its last day a trip opens on Coming home, and its luggage tag counts the same way. Its weather shows today,
// with the days gone by faint, and a strip that scrolls sideways starts at today and stays where it's put.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today(), tok = { name: 'Tokyo', admin: 'Tokyo', country: 'Japan', cc: 'JP', lat: 35.6895, lon: 139.6917 };
    store.apply(d => M.putTrip(d, { id: 'last', place: tok, start: D.add(t0, -4), end: t0, travel: 'fly', name: '' }));
    store.apply(d => M.putTrip(d, { id: 'long', place: tok, start: D.add(t0, -10), end: D.add(t0, 9), travel: 'fly', name: 'The long way round' }));
    window.carryOn.render();
  });
  await page.waitForSelector('.tag-card');
  const tag = name => page.locator('.tag-card', { has: page.locator('h2', { hasText: name }) });
  // Once the weather's in, which can bring things.
  await tag('Tokyo').locator('.glance').waitFor();
  const onTag = await tag('Tokyo').locator('.packed').innerText();
  assert.match(onTag, /^0 of \d+ back in the bags$/, 'nothing ticked going, so all of it to bring back');
  assert.match(await tag('The long way round').locator('.packed').innerText(), /^0 of \d+ packed$/, 'not its last day: going');
  await tag('Tokyo').click();
  await page.waitForSelector('.wx-days:not(.wait) li');
  assert.equal(await page.locator('.seg.mode [aria-pressed="true"]').innerText(), 'Coming home');
  assert.equal(await page.locator('.progress p').innerText(), onTag, 'the tag and the trip agree');
  assert.equal(await page.locator('.pass .when').innerText(), 'NOW · BACK TODAY');
  // Japan's sockets take US plugs, but older ones only those whose blades are the same width: the Abroad line says
  // so, and no adapter comes on its own.
  assert.equal(await page.locator('.needs .chip', { has: page.locator('b', { hasText: /^Abroad$/ }) }).locator('small').innerText(), 'Japan · Two-pin plugs with blades the same width fit; others may need an adapter');
  assert.ok(!(await page.locator('.needs .chip').allInnerTexts()).some(x => x.includes('Different plugs')), 'no Different plugs');
  // UV 5 there: some sun, which brings the sunscreen, and not strong sun.
  assert.equal(await page.locator('.needs .chip', { has: page.locator('b', { hasText: /^Some sun$/ }) }).locator('small').innerText(), 'UV up to 5');
  assert.equal(await page.locator('.needs .chip', { has: page.locator('b', { hasText: /^Strong sun$/ }) }).count(), 0);
  assert.equal(await page.locator('.pass .when').evaluate(el => getComputedStyle(el).color), await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent-text').trim()).then(hex => `rgb(${hex.match(/\w\w/g).map(x => parseInt(x, 16)).join(', ')})`), 'red, under way');
  // Four days gone by, and today.
  const strip = page.locator('.wx-days:not(.wait)');
  assert.equal(await strip.locator('li.before').count(), 4);
  // Faint, but their words and numbers still read (4.5:1): the muted grey on the page, not the whole tile see-through.
  assert.deepEqual(await strip.locator('li.before').first().evaluate(li => [getComputedStyle(li).opacity, getComputedStyle(li.querySelector('.hi')).color === getComputedStyle(document.querySelector('.wx-head .muted')).color]), ['1', true], 'a day gone by');
  assert.equal(await strip.locator('li.today .wd').innerText(), 'TODAY');
  assert.match(await strip.locator('li.today .sr-only').textContent(), /^Today, [A-Z][a-z]+day, [A-Z][a-z]+ \d+: /);
  assert.equal(await strip.evaluate(el => el.scrollLeft), 0, 'it all fits, so nothing to scroll');
  // Twenty days, ten of them gone: the strip starts at today.
  await page.goto(base + '#/trip/long');
  await page.waitForSelector('.wx-days:not(.wait) li.today');
  await until(() => strip.evaluate(el => el.scrollLeft > 0), 'the strip to scroll to today');
  const todayAt = () => strip.evaluate(el => Math.round(el.querySelector('li.today').getBoundingClientRect().left - el.getBoundingClientRect().left));
  assert.equal(await todayAt(), 16, 'today first, where the first day would be');
  // Back more than a week from now: back on a date, as a weekday alone could be either of two.
  assert.equal(await page.locator('.pass .when').innerText(), `NOW · BACK ${await page.evaluate(() => window.carryOn.D.short(window.carryOn.D.add(window.carryOn.D.today(), 9)).toUpperCase())}`);
  assert.equal(await strip.locator('li.before').count(), 10);
  // Scrolled back to the start by hand, it stays there when the page is drawn again.
  await strip.evaluate(el => { el.scrollLeft = 0; });
  await until(() => strip.evaluate(el => el.scrollLeft === 0), 'the strip at its start');
  await tickRow(page, 'Toothbrush');
  assert.equal(await row(page, 'Toothbrush').locator('.tick').getAttribute('aria-checked'), 'true');
  assert.equal(await strip.evaluate(el => el.scrollLeft), 0, 'still at its start after a tick');
  // A month away, twenty days in: its luggage tag goes by today's weather and the days still to come, not by the
  // first day's or those gone by (hot and wet here, today snow, then cold and grey).
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today(), lis = { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 };
    store.apply(d => M.putTrip(d, { id: 'month', place: lis, start: D.add(t0, -20), end: D.add(t0, 11), travel: 'fly', name: 'A month away' }));
  });
  await page.goto(base + '#/');
  await tag('A month away').locator('.glance').waitFor();
  await page.evaluate(() => {
    const { store, M, D, render } = window.carryOn, t0 = D.today(), wx = store.doc.trips.month.wx;
    const day = x => (x.d < t0 ? { ...x, hi: 40, lo: 30, code: 0, pop: 80, mm: 6, snow: 0 } : x.d === t0 ? { ...x, hi: 5, lo: -2, code: 71, pop: 20, mm: 0, snow: 2 } : { ...x, hi: 8, lo: 0, code: 3, pop: 10, mm: 0, snow: 0 });
    store.apply(d => M.setWx(d, 'month', { ...wx, days: wx.days.map(day) }));
    render();
  });
  assert.equal(await tag('A month away').locator('.glance').innerText(), '🌨️ 28°–46° · snow', 'today’s picture, and the temperatures and snow from today on');
  await ctx.close();
}

// ================= My list says where things went =================
// A new bag goes in at the foot of the bags, a thing moved to another bag can end up far down the page, and Move up
// and down move a row behind the sheet: each says where it went, and the page goes there or offers to.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/list');
  await page.waitForSelector('.bag.edit');
  const said = async text => until(async () => !(await page.locator('#toast').isHidden()) && (await page.locator('#toast span').innerText()) === text, `“${text}”`);
  const inView = sel => page.evaluate(sel => { const r = document.querySelector(sel).getBoundingClientRect(); return r.top >= document.querySelector('.bar').getBoundingClientRect().bottom - 1 && r.top < innerHeight / 2; }, sel);
  const focused = () => page.evaluate(() => [document.activeElement.tagName, document.activeElement.dataset.key]);
  const ord = n => n + (Math.floor(n / 10) % 10 === 1 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  // A new bag: the page goes to it, with the focus on its name, and says so. The sheet is called what It holds says.
  await page.click('text=Add a bag or a list of jobs');
  const titled = async (title, example) => assert.deepEqual([await page.locator('#sheetTitle').innerText(), await page.locator('.sheet input[type="text"] >> nth=0').getAttribute('placeholder')], [title, example]);
  await titled('ADD A BAG', 'Toiletries bag');
  await page.selectOption('.sheet select', 'leave');
  await titled('ADD A LIST OF JOBS', 'Leaving the house');
  await page.selectOption('.sheet select', 'back');
  await titled('ADD A LIST OF JOBS', 'Leaving the cabin');
  await page.selectOption('.sheet select', 'home');
  await titled('ADD A LIST OF JOBS', 'Back home');
  await page.selectOption('.sheet select', 'bag');
  await titled('ADD A BAG', 'Toiletries bag');
  await page.fill('.sheet input[type="text"] >> nth=0', 'Camera bag');
  await page.click('.sheet .btn.primary');
  await said('Camera bag is in.');
  const cam = await page.evaluate(() => Object.values(window.carryOn.store.doc.bags).find(b => b.name === 'Camera bag').id);
  await until(() => inView(`.bag[data-bag="${cam}"]`), 'the new bag in view');
  assert.deepEqual(await focused(), ['H2', 'head:' + cam], 'its name has the focus');
  await wait(500);
  assert.deepEqual(await focused(), ['H2', 'head:' + cam], 'and keeps it once the sheet has gone');
  // Floss moved to the Day bag: said, with a way to it.
  const edit = name => page.locator('.edit-row', { has: page.locator('.name', { hasText: new RegExp(`^${name}$`) }) });
  await page.evaluate(() => window.scrollTo(0, 0));
  await edit('Floss').click();
  await page.selectOption('.sheet select >> nth=0', { label: '🎒 Day bag' });
  await page.click('.sheet .btn.primary');
  await said('Floss is in the Day bag now.');
  await toastUndo(page);
  await until(() => inView('[data-key="item:s-toiletries-floss"]'), 'Floss in view');
  assert.deepEqual(await focused(), ['BUTTON', 'item:s-toiletries-floss'], 'See it: Floss, with the focus');
  // Move up and down say where it is now. Toothpaste is first: Move up can't, and says so.
  await edit('Toothpaste').click();
  const up = page.locator('#sheet [aria-label="Move up"]'), down = page.locator('#sheet [aria-label="Move down"]'), where = page.locator('#sheet .moved');
  const liquids = () => page.locator('.bag.edit[data-bag="s-liquids"] .name').allInnerTexts();
  const n = (await liquids()).length, was = await liquids();
  assert.deepEqual([await up.getAttribute('aria-disabled'), await down.getAttribute('aria-disabled'), await where.textContent()], ['true', null, '']);
  await wait(400); // the sheet slides up as it opens
  const y0 = (await down.boundingBox()).y;
  await up.click({ force: true }); // Playwright waits for a button that says it can't
  assert.equal(await where.textContent(), 'Toothpaste is first in the Liquids bag.');
  assert.equal((await down.boundingBox()).y, y0, 'the buttons stay put as the line comes, on a phone');
  assert.deepEqual(await liquids(), was, 'nothing moved');
  await down.click();
  assert.equal(await where.textContent(), `Toothpaste is 2nd of ${n} in the Liquids bag.`);
  assert.deepEqual([await up.getAttribute('aria-disabled'), await down.getAttribute('aria-disabled')], [null, null]);
  for (let i = 2; i < n; i++) await down.click();
  assert.equal(await where.textContent(), 'Toothpaste is last in the Liquids bag.');
  assert.deepEqual([await up.getAttribute('aria-disabled'), await down.getAttribute('aria-disabled')], [null, 'true']);
  assert.equal((await liquids()).at(-1), 'Toothpaste');
  await down.click({ force: true });
  assert.equal((await liquids()).at(-1), 'Toothpaste', 'Move down at the foot moves nothing');
  await closeSheet(page);
  // A bag among the bags, and a list of jobs under its heading.
  const bags = await page.evaluate(() => window.carryOn.M.bags(window.carryOn.store.doc).filter(b => b.kind === 'bag').length);
  await page.click('[aria-label="Change Camera bag"]');
  assert.equal(await down.getAttribute('aria-disabled'), 'true', 'the last bag');
  await up.click();
  assert.equal(await where.textContent(), `Camera bag is ${ord(bags - 1)} of ${bags} bags.`);
  await closeSheet(page);
  await page.click('[aria-label="Change Leaving the house"]');
  await up.click({ force: true });
  assert.equal(await where.textContent(), 'Leaving the house is the only one under “Before you leave home”.');
  await closeSheet(page);
  // A bag made a list of jobs: under its new heading, which the page goes to.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.click('[aria-label="Change Camera bag"]');
  await page.selectOption('.sheet select', 'leave');
  await page.click('.sheet .btn.primary');
  await said('Camera bag is under “Before you leave home” now.');
  await until(() => inView(`.bag[data-bag="${cam}"]`), 'the list of jobs in view');
  assert.deepEqual(await focused(), ['H2', 'head:' + cam]);
  await ctx.close();
}

// ================= Find a thing in My list =================
// On a long list (the starter list and 83 more, as Mark's long stay brought), two letters in Find a thing show only the
// things and jobs whose name or note has them, under their bags, ignoring case, accents and E-ZPass's hyphen, and say
// how many, or that nothing is called that; the rest of the page waits. Escape, clearing the box or leaving My list
// shows everything again, and nothing typed is saved. Drawn again while finding (a sync, a thing saved from its sheet),
// it still shows only what's found, with the focus and the caret where they were.
{
  const { ctx, page } = await phone({ mobile: true });
  await page.click('text=Start with a starter list');
  await page.waitForSelector('text=No trips yet.');
  await page.evaluate(() => {
    const { store, M, render } = window.carryOn;
    store.apply(d => {
      d = M.putBag(d, { id: 'b-car', name: 'Car bag', icon: '🚗', when: ['drive'], note: 'Behind the passenger seat' });
      d = M.putItem(d, { id: 'i-ez', name: 'E-ZPass', bag: 'b-car' });
      d = M.putItem(d, { id: 'i-torch', name: 'Crème brûlée torch', bag: 'b-car' });
      for (let i = 1; i <= 80; i++) d = M.putItem(d, { id: 'i-x' + i, name: 'Spare ' + i, bag: 'b-car' });
      return M.putItem(d, { id: 'i-mail', name: 'Stop the mail', bag: 's-leave' });
    });
    render();
  });
  await page.goto(base + '#/list');
  const box = page.locator('main .find input'), found = () => page.locator('main .bag.edit .rows > li:visible .name').allInnerTexts();
  const bags = () => page.locator('main .bag.edit:visible h2').allInnerTexts(), count = () => page.locator('main .find-said').innerText();
  const all = await page.locator('main .bag.edit .rows > li').count();
  assert.ok(all > 140, `${all} things and jobs on the list`);
  assert.equal(await box.getAttribute('placeholder'), 'Find a thing');
  await box.click();
  await box.pressSequentially('e');
  assert.equal((await found()).length, all, 'one letter: everything');
  assert.equal(await count(), '');
  await box.pressSequentially('zpas');
  assert.deepEqual([await found(), await bags(), await count()], [['E-ZPass'], ['CAR BAG'], '1 thing'], 'no hyphen, no capitals');
  assert.deepEqual(await page.locator('main .card:visible, main .jump:visible, main .add-row:visible, main .add-extra:visible').count(), 0, 'the rest of the page waits');
  await fits(page, 'my list, finding');
  await box.fill('CREME BRULEE');
  assert.deepEqual(await found(), ['Crème brûlée torch'], 'no accents');
  await box.fill('carry-on');
  assert.deepEqual([await found(), await count()], [['Prescriptions', 'Power bank'], '2 things'], 'in their notes');
  // A space where the name has a hyphen, or none, finds it all the same.
  await box.fill('carry on');
  assert.deepEqual(await found(), ['Prescriptions', 'Power bank'], 'a space for the hyphen');
  await box.fill('e z pass');
  assert.deepEqual(await found(), ['E-ZPass']);
  await box.fill('chargers out');
  assert.deepEqual([await found(), await count(), await page.locator('main .kind-head:visible').allInnerTexts()],
    [['Chargers out of the wall', 'Chargers out of the outlets'], '2 jobs', ['BEFORE YOU LEAVE HOME', 'BEFORE YOU LEAVE THE HOTEL']], 'jobs, under their headings');
  // A plural finds the one too, as well as the plural.
  await box.fill('chargers');
  assert.deepEqual([(await found()).slice(0, 2), await count()], [['Phone charger', 'Laptop and charger'], '4 things and 2 jobs'], 'the one, for a plural');
  await box.fill('mail');
  assert.deepEqual([await found(), await count()], [['Stop the mail'], '1 job']);
  await box.fill('charger');
  assert.equal(await count(), '4 things and 2 jobs');
  await box.fill('ezpas zz');
  assert.deepEqual([await found(), await count()], [[], 'Nothing called “ezpas zz” on your list.']);
  // Drawn again (a sync landing): still only what's found, with the focus and the caret kept.
  await box.fill('ezpas');
  await box.press('ArrowLeft');
  await page.evaluate(() => { const { store, M, render } = window.carryOn; store.apply(d => M.putItem(d, { id: 'i-x1', note: 'from the other phone' })); render(); });
  assert.deepEqual([await found(), await count()], [['E-ZPass'], '1 thing']);
  assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.key, document.activeElement.value, document.activeElement.selectionStart]), ['find', 'ezpas', 4]);
  // Enter goes to the first thing found; moved to another bag from its sheet, it's found there.
  await box.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'item:i-ez');
  await page.keyboard.press('Enter');
  await until(() => sheetOpen(page), 'its sheet');
  await page.selectOption('.sheet select >> nth=0', { label: '🛂 Documents and money' });
  await page.click('.sheet .btn.primary');
  await until(async () => !(await sheetOpen(page)), 'the sheet to close');
  await drawn(page);
  assert.deepEqual([await found(), await bags(), await box.inputValue()], [['E-ZPass'], ['DOCUMENTS AND MONEY'], 'ezpas']);
  // One found and deleted: the focus goes on to one still found, not to one hidden. Undo brings it back, still found.
  await box.fill('spare 1');
  assert.equal(await count(), '11 things');
  await page.locator('main .edit-row', { has: page.locator('.name', { hasText: /^Spare 19$/ }) }).click();
  await until(() => sheetOpen(page), 'its sheet');
  await page.click('.sheet .btn.danger-quiet');
  await until(async () => !(await sheetOpen(page)), 'the sheet to close');
  assert.deepEqual([await count(), await page.evaluate(() => document.activeElement.dataset.key)], ['10 things', 'item:i-x18']);
  await toastUndo(page);
  assert.deepEqual([await count(), (await found()).at(-1)], ['11 things', 'Spare 19']);
  // One found and renamed so it isn't any more: it goes, and the focus goes to the box, not to the page.
  await box.fill('spare 80');
  await page.locator('main .edit-row', { has: page.locator('.name', { hasText: /^Spare 80$/ }) }).click();
  await until(() => sheetOpen(page), 'its sheet');
  await page.fill('.sheet input[type="text"]', 'Spare tire');
  await page.click('.sheet .btn.primary');
  await until(async () => !(await sheetOpen(page)), 'the sheet to close');
  await drawn(page);
  assert.deepEqual([await count(), await page.evaluate(() => document.activeElement.dataset.key)], ['Nothing called “spare 80” on your list.', 'find']);
  // Escape shows everything again, and so does clearing the box.
  await box.press('Escape');
  assert.deepEqual([(await found()).length, await count(), await box.inputValue()], [all, '', '']);
  assert.ok(await page.locator('main .card:visible').count() >= 2, 'the cards are back');
  await box.fill('torch');
  assert.equal((await found()).length, 1);
  await box.fill('');
  assert.equal((await found()).length, all);
  // Leaving My list forgets it, and nothing was saved.
  await box.fill('ezpas');
  await page.click('.bar a[href="#/"]');
  await page.click('.bar-link');
  await page.waitForSelector('main .find input');
  assert.deepEqual([await box.inputValue(), (await found()).length], ['', all]);
  assert.ok(!(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + JSON.stringify(history.state))).includes('ezpas'), 'nothing saved');
  await ctx.close();
}

// ================= Long names =================
// A name is sized to its longest word, so a long place name fits on the pass and the luggage tag without breaking
// mid-word, and short ones keep their size. A very long word in Past trips, Go again's heading or Edit trip's way
// back doesn't widen the page, nor does one in a toast, a chip or what an occasion brings. As on a phone, where the
// scrollbar takes no room.
{
  const { ctx, page } = await phone({ mobile: true });
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D, render } = window.carryOn, t0 = D.today();
    const at = (name, cc) => ({ name, admin: '', country: '', cc, lat: 50, lon: 5 });
    const trip = (id, place, from, name = '') => store.apply(d => M.putTrip(d, { id, place, start: D.add(t0, from), end: D.add(t0, from + 3), travel: 'train', name }));
    trip('lis', { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 }, 3);
    trip('llan', at('Llanfairpwllgwyngyll', 'GB'), 30);
    trip('mon', at('Mönchengladbach', 'DE'), 31);
    trip('cha', at('Charlottesville', 'US'), 32);
    trip('super', at('Lisbon', 'PT'), -20, 'Supercalifragilisticexpialidocious');
    // A stop with a longer name still, which the route under the name, the tag and the reasons for the list all say.
    store.apply(d => M.putStop(d, 'llan', { place: at('Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch', 'GB'), from: D.add(t0, 31) }));
    render();
  });
  // How many lines a heading takes, and its size. The screen is drawn again as each forecast comes in, so the heading
  // found can be one just replaced, which has no size: then it's found again, the one on the page now.
  const lines = async loc => {
    for (let i = 0; i < 50; i++) {
      const got = await loc.evaluate(el => { if (!el.isConnected) return null; const cs = getComputedStyle(el); return [Math.round(el.getBoundingClientRect().height / parseFloat(cs.lineHeight)), parseFloat(cs.fontSize)]; });
      if (got) return got;
      await wait(20);
    }
    throw new Error('the heading kept being replaced');
  };
  // Trips has settled: every luggage tag shows its weather, and two looks 100 ms apart find the same headings, the
  // very same ones (marked on the first look), saying the same.
  const settled = async () => {
    let was = '';
    for (const t0 = Date.now(); Date.now() - t0 < 8000; await wait(100)) {
      const now = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('.tag-card')];
        if (!cards.length || cards.some(c => !c.querySelector('.glance'))) return '';
        return JSON.stringify(cards.map(c => { const h2 = c.querySelector('h2'); h2.seen ??= Math.random(); return [h2.seen, c.textContent]; }));
      });
      if (now && now === was) return;
      was = now;
    }
    throw new Error('timed out waiting for Trips to settle');
  };
  for (const width of [390, 375]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(base + '#/');
    await page.waitForSelector('.tag-card');
    await settled();
    for (const name of ['Llanfairpwllgwyngyll', 'Mönchengladbach', 'Charlottesville']) {
      assert.equal((await lines(page.locator('.tag-card h2', { hasText: name })))[0], 1, `${name} on one line on its tag at ${width}`);
    }
    assert.equal((await lines(page.locator('.tag-card h2', { hasText: 'Lisbon' })))[1], 34, 'a short name keeps its size');
    for (const id of ['llan', 'mon', 'cha', 'lis']) {
      await page.goto(base + '#/trip/' + id);
      await page.waitForSelector('.pass h1');
      const [n, size] = await lines(page.locator('.pass h1'));
      assert.equal(n, 1, `${id} on one line on the pass at ${width}`);
      if (id === 'lis') assert.equal(size, 46, 'Lisbon keeps its size');
    }
  }
  // One long word (a thing pasted from a link, say) breaks in a toast rather than pushing Undo off the screen, and in a
  // chip rather than widening the page.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => {
    const { store, M } = window.carryOn;
    store.apply(d => M.putItem(d, { id: 'long40', name: 'Supercalifragilisticexpialidociousgadget', bag: 's-electronics' }));
    store.apply(d => M.putExtra(d, 'super', { name: 'Pneumonoultramicroscopicsilicovolcanoconiosis', bag: 's-electronics' }));
  });
  // Lisbon is on screen already: it's drawn again with the new thing.
  await page.goto(base + '#/trip/lis');
  await page.evaluate(() => window.carryOn.render());
  await page.waitForSelector('.pass h1');
  await more(page, 'Supercalifragilisticexpialidociousgadget');
  await page.locator('#sheet button', { hasText: 'Leave it off this trip' }).click();
  await page.locator('#toast button').waitFor();
  const [undoRight, screenRight] = await page.locator('#toast button').evaluate(b => [b.getBoundingClientRect().right, document.documentElement.clientWidth]);
  assert.ok(undoRight <= screenRight, `the toast's Undo on the screen at 360 (its right edge at ${undoRight})`);
  await page.goto(base + '#/again/super');
  await page.locator('.chip', { hasText: 'Pneumonoultramicroscopicsilicovolcanoconiosis' }).waitFor();
  await fits(page, 'Go again with a long word added last time, at 360');
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.putItem(d, { id: 'long48', name: 'Pneumonoultramicroscopicsilicovolcanoconiosiskit', bag: 's-electronics', when: ['outdoors'] })); });
  await page.goto(base + '#/new');
  await page.locator('.form .chip', { hasText: /Outdoors$/ }).click();
  const [bringsRight, cardRight] = await page.evaluate(() => [document.querySelector('.form .brings').getBoundingClientRect().right, document.querySelector('.form').getBoundingClientRect().right]);
  assert.ok(bringsRight <= cardRight, `what Outdoors brings stays inside Plan a trip's card at 360 (${bringsRight} of ${cardRight})`);
  // The narrowest phones: nothing is wider than the screen.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(base + '#/');
  await page.waitForSelector('.past li');
  await fits(page, 'Trips with a long name in Past trips and a long stop on a tag');
  assert.equal(await page.locator('.past .again').evaluate(el => el.getClientRects().length), 1, 'Go again on one line');
  await page.goto(base + '#/trip/llan');
  await page.waitForSelector('.pass h1');
  await until(async () => (await page.locator('.wx-days:not(.wait) li').count()) > 0, 'the weather');
  assert.match(await page.locator('.pass .sub').innerText(), /→ Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch/);
  await fits(page, 'A trip with a long stop');
  await page.click('.needs .btn');
  await until(() => sheetOpen(page), 'the sheet');
  await fits(page, 'What this trip calls for, with a long stop');
  await closeSheet(page);
  await page.goto(base + '#/again/super');
  await page.waitForSelector('main > h1');
  await fits(page, 'Go again with a long name');
  await page.goto(base + '#/edit/super');
  await page.waitForSelector('main > h1');
  await fits(page, 'Edit trip with a long name');
  assert.ok((await page.locator('.crumb').boundingBox()).height <= 46, 'the way back on one line');
  assert.equal(await page.locator('.crumb').innerText(), 'Supercalifragilisticexpialidocious');
  await ctx.close();
}

// ================= Text at 150 to 200 percent on a phone =================
// A phone's larger text (Safari's aA, Chrome's zoom) lays the page out narrower: 200% on a 390 phone is 195 wide, 150%
// is 260. Nothing scrolls sideways there, a sheet's Close stays on the screen, and a bag's name keeps room to be read
// rather than standing a letter or two to a line.
{
  const { ctx, page } = await phone({ mobile: true });
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7, on: ['Work'] });
  const trip = page.url();
  for (const [width, height] of [[260, 563], [195, 422]]) {
    await page.setViewportSize({ width, height });
    for (const [what, url] of [['Trips', base + '#/'], ['a trip', trip], ['Plan a trip', base + '#/new'], ['My list', base + '#/list'], ['Settings', base + '#/settings']]) {
      await page.goto(url);
      await page.waitForSelector('main h1');
      await wait(100);
      await fits(page, `${what} at ${width}`);
      const heads = await page.locator('.bag-head h2').evaluateAll(hs => hs.map(h => [h.textContent, Math.round(h.getBoundingClientRect().width)]));
      for (const [name, w] of heads) assert.ok(w >= 80, `${name} has room on ${what} at ${width} (${w} px)`);
    }
    await page.goto(trip);
    await page.waitForSelector('.pass h1');
    await more(page, 'Laptop and charger');
    await fits(page, `a thing's sheet at ${width}`);
    assert.ok(await page.evaluate(() => { const c = document.querySelector('#sheet .sheet-top .icon-btn').getBoundingClientRect(); return c.right <= document.documentElement.clientWidth && document.getElementById('sheet').scrollWidth <= document.getElementById('sheet').clientWidth; }), `the sheet's Close on the screen at ${width}`);
    await closeSheet(page);
  }
  await ctx.close();
}

// ================= Empty states =================
// With nothing coming up, Trips shows a blank luggage tag to plan the next trip from, under the one Plan a trip at
// the top. Plan a trip's heading stands clear of its form, and a new bag in My list says it's empty. Before there's a
// list, the top bar's My list says so and offers the ways to start one, and starting one there stays there.
{
  const { ctx, page } = await phone();
  await page.click('.bar-link');
  await until(async () => (await page.locator('main h1').innerText()) === 'MY LIST', 'My list');
  assert.equal(await page.title(), 'My list · Carry On');
  assert.equal((await page.locator('main').innerText()).replace(/\n+/g, '\n'), 'Trips\nMY LIST\nNothing in it yet.\nStart with a starter list\nPaste my own list');
  await fits(page, 'My list before there is one');
  await page.click('text=Start with a starter list');
  await page.waitForSelector('.bag.edit');
  assert.equal(await page.evaluate(() => location.hash), '#/list');
  assert.equal(await page.locator('#toast span').innerText(), 'Starter list in. Change anything here.');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'My list');
  await page.click('.crumb');
  const blank = page.locator('.tag-card.blank');
  await blank.waitFor();
  assert.equal(await blank.getAttribute('href'), '#/new');
  assert.equal(await blank.locator('h2').innerText(), 'WHERE TO?');
  assert.match(await blank.innerText(), /^YOUR NEXT TRIP\nWHERE TO\?\nNo trips yet\.\nPlan one and Carry On makes its list/);
  assert.equal(await page.locator('main a', { hasText: 'Plan a trip' }).count(), 1, 'one Plan a trip, at the top');
  // Only trips that are over: nothing coming up.
  await page.evaluate(() => { const { store, M, D, render } = window.carryOn; store.apply(d => M.putTrip(d, { id: 'old', place: null, start: D.add(D.today(), -9), end: D.add(D.today(), -5), travel: 'fly', name: 'Last time' })); render(); });
  assert.match(await blank.innerText(), /Nothing coming up\./);
  await blank.click();
  await page.waitForSelector('#where');
  const gap = await page.evaluate(() => document.querySelector('main > .card').getBoundingClientRect().top - document.querySelector('main > h1').getBoundingClientRect().bottom);
  assert.ok(gap >= 12, `the heading and the form apart (${gap} px)`);
  // A new bag, with nothing in it yet.
  await page.goto(base + '#/list');
  await page.click('text=Add a bag or a list of jobs');
  await page.fill('.sheet input[type="text"]', 'Camera bag');
  await page.click('.sheet .btn.primary');
  const bag = page.locator('.bag.edit', { hasText: 'Camera bag' });
  await bag.waitFor();
  assert.equal(await bag.locator('.rows').count(), 0);
  assert.equal(await bag.locator('.bag-empty').innerText(), 'Nothing in it yet.');
  await bag.locator('.add-row input').fill('Spare battery');
  await bag.locator('.add-row button').click();
  await bag.locator('.rows .name', { hasText: 'Spare battery' }).waitFor();
  assert.equal(await bag.locator('.bag-empty').count(), 0);
  // A trip with nothing on it says why, with no meter, no "0 of 0 packed", no Hide done, no Going or Coming home and
  // nothing to copy: first with everything left off, then with every bag deleted.
  const id = await page.evaluate(() => {
    const { store, M, D } = window.carryOn, id = M.newId('t');
    store.apply(d => M.putTrip(d, { id, name: 'Nowhere yet', place: null, start: D.add(D.today(), 5), end: D.add(D.today(), 8), travel: 'fly' }));
    store.apply(d => M.bags(d).reduce((n, b) => M.mark(n, id, 'x:' + b.id, 'skip'), d));
    return id;
  });
  const nothing = async (what, why, tag = true) => {
    await page.goto(base + '#/trip/' + id);
    await page.waitForSelector('.pass h1');
    await page.evaluate(() => window.carryOn.render());
    for (const sel of ['.progress', '.progress .meter', 'main .switch', '.seg.mode', '[data-key="copy-text"]', 'main .bag']) assert.equal(await page.locator(sel).count(), 0, `no ${sel} on a trip with ${what}`);
    assert.ok(!(await page.locator('main').innerText()).includes('0 of 0'), `no "0 of 0" on a trip with ${what}`);
    assert.equal(await page.locator('main .hint').innerText(), why);
    await fits(page, `a trip with ${what}`);
    // With no list at all, the first screen shows instead of Trips.
    if (!tag) return;
    await page.goto(base + '#/');
    await page.waitForSelector('.tag-card');
    assert.equal(await page.locator('.tag-card', { hasText: 'Nowhere yet' }).locator('.packed').innerText(), 'Nothing on it yet', `its luggage tag, with ${what}`);
  };
  await nothing('everything left off', 'Nothing’s on this trip yet: it’s all under Left off this trip.');
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.bags(d).reduce((n, b) => M.removeBag(n, b.id), d)); });
  await nothing('every bag deleted', 'Your list is empty, so nothing from it is on this trip. Start a list and it fills in.', false);
  await ctx.close();
}

// ================= Offline after one visit =================
// On a first visit the page's own files load before the service worker takes over, so all it keeps for offline is
// what sw.js lists. With only that, and no connection (the server down too), a trip opens: a file missing from the
// list fails here.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await openMeteo(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', e => problems.push('offline after one visit: ' + e.message));
  await page.goto(base);
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 15000 });
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn;
    store.apply(d => M.putTrip(d, { id: 'away', place: { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 }, start: D.add(D.today(), 3), end: D.add(D.today(), 7), travel: 'fly', name: '' }));
  });
  net = 'down';
  await ctx.setOffline(true);
  const p2 = await ctx.newPage();
  p2.on('pageerror', e => problems.push('offline after one visit: ' + e.message));
  await p2.goto(base + '#/trip/away');
  await p2.waitForSelector('.pass h1');
  assert.equal(await p2.locator('.pass h1').innerText(), 'LISBON');
  assert.ok(await p2.locator('main .bag').count() > 3, 'its list');
  assert.deepEqual(await p2.evaluate(async () => { await document.fonts.ready; return [...document.fonts].filter(f => f.status === 'error').length; }), 0, 'its fonts');
  await ctx.close();
  net = 'up';
}

// ================= The offline copy on a slow connection, and a new release =================
// A connection that's up but not answering (a train, a captive wifi) opens a trip from the copy after the service
// worker's few seconds' wait, and so does one that answers for the page and then holds on to its files; but never as
// a mix of two releases. A new release's copy comes wholly from the server, though the browser still has its own
// ten-minute copies of the old files, and a page once opened from a link with a query string (a shared link's
// ?fbclid=…) is kept under its plain address, so after a release it can't bring back the old page offline.
// Nothing is routed in this browser context: Playwright turns the browser's own cache off in a context with routes,
// and the release check needs it. So the trip's place is typed rather than looked up, and nothing asks Open-Meteo.
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => problems.push('the offline copy: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED/.test(m.text())) problems.push('the offline copy: ' + m.text()); });
  ctx.on('request', r => { if (!r.url().startsWith(base)) problems.push('the offline copy left the site: ' + r.url()); });
  await page.goto(base);
  await page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 15000 });
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn;
    store.apply(d => M.putTrip(d, { id: 'away', place: { name: 'Lisbon', admin: '', country: '', cc: '' }, start: D.add(D.today(), 3), end: D.add(D.today(), 7), travel: 'fly', name: '' }));
  });
  // Opened once from a link with a query string, kept under its plain address: see the release below.
  await page.goto(base + '?x=1');
  await page.waitForSelector('.tag-card');
  await page.goto(base + '#/trip/away');
  await page.waitForSelector('.pass h1');
  const title = await page.title();
  assert.equal(title, 'Lisbon · Carry On');
  const opened = async () => (await page.title()) === title && await page.locator('.pass h1').count() === 1;
  net = 'down';
  await ctx.setOffline(true);
  await page.reload();
  assert.ok(await opened(), 'the trip did not open offline');
  await ctx.setOffline(false);

  // Stalled: the page and every file it loads come from the copy (were any of them left waiting on the network, the
  // trip wouldn't open).
  net = 'stalled';
  const t0 = Date.now();
  await page.reload({ timeout: 10000 }).catch(() => {});
  const took = Date.now() - t0;
  assert.ok(took < 8000, `the trip took ${took} ms to open on a stalled connection`);
  assert.ok(await opened(), 'the trip did not open on a stalled connection');
  await unstall();

  // The page answered, its files held: after the same wait, a file the copy has comes from it, and the rest of that
  // page's files straight away.
  net = 'files stalled';
  const t1 = Date.now();
  await page.reload({ timeout: 10000 }).catch(() => {});
  const took1 = Date.now() - t1;
  assert.ok(took1 < 7000 && await page.evaluate(() => document.readyState) === 'complete', `the trip took ${took1} ms to open when the files it loads stalled`);
  assert.ok(await opened(), 'the trip did not open when its files stalled');
  await unstall();

  // Never as a mix of two releases: a page the network has started sending newer files than the copy's (here the next
  // release's css, the page itself unchanged), or a page newer than the copy's, waits on for the network.
  const waitsForNetwork = async what => {
    await page.reload({ timeout: 5500 }).catch(() => {});
    assert.notEqual(await page.evaluate(() => document.readyState), 'complete', what);
  };
  release = 'files';
  net = 'scripts stalled';
  await waitsForNetwork("the copy's scripts opened a page beside the next release's css");
  release = false;
  await unstall();
  await page.waitForFunction(() => document.readyState === 'complete');
  release = true;
  net = 'files stalled';
  await waitsForNetwork("the copy's files opened the next release's page");
  await unstall();
  await page.waitForFunction(() => document.readyState === 'complete');

  // Back to this release, online: the page and its files come from the server again, into the copy and into the
  // browser's own ten-minute copies.
  release = false;
  const inCopy = () => page.evaluate(async () => {
    const c = await caches.open((await caches.keys()).find(k => /^carry-on-v/.test(k))), out = { next: [], now: [] };
    for (const r of await c.keys()) if (/(\/|\.html|\.css|\.js)$/.test(r.url)) out[/the next release/.test(await (await c.match(r)).text()) ? 'next' : 'now'].push(r.url.slice(r.url.lastIndexOf('/') + 1) || './');
    return out;
  });
  await page.reload();
  await page.waitForSelector('.pass h1');
  await until(async () => !(await inCopy()).next.length, 'the copy back on this release');
  // A new release: every file in the new copy comes from the server, though the browser still has its own copies of
  // the old ones for ten minutes. (The next release changes index.html, and so FILES in sw.js, as a real one does.)
  release = true;
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
  await until(async () => (await inCopy()).next.includes('index.html'), "the new release's offline copy to have the new index.html (it kept the old one)", 10000);
  assert.deepEqual((await inCopy()).now, [], "the new release's offline copy kept old files");
  // With the network down, the trip opens from the new release's copy, not from an old page kept under ?x=1 (which
  // would run the old index.html with the new release's files).
  net = 'down';
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('.pass h1');
  assert.equal(await page.evaluate(() => [...document.childNodes].some(n => n.nodeType === Node.COMMENT_NODE && n.data.includes('the next release'))), true,
    'offline after a release, the page opened from an old copy kept under its query string');
  assert.deepEqual(await page.evaluate(async () => (await (await caches.open((await caches.keys())[0])).keys()).map(r => r.url).filter(u => u.includes('?'))), [],
    'the copy kept a page under its query string');
  await ctx.setOffline(false);
  net = 'up';
  release = false;
  await ctx.close();
}

// ================= The one-file copy =================
// dist/carry-on.html, the whole app in one file (the copy published as a Claude Artifact), opened from the disk
// with no weather service to reach. It says what it can't do rather than offering it. Only where esbuild, which
// makes it, is installed (npm install).
if (existsSync(join(root, 'node_modules', 'esbuild'))) {
  execSync('node tools/build.mjs', { cwd: root, stdio: 'ignore' });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true });
  await ctx.route(/open-meteo\.com/, route => route.abort('internetdisconnected'));
  // A browser that can share, so leaving Share… out is this copy's doing; and a note of any service worker asked for.
  await ctx.addInitScript(() => {
    navigator.share = async () => {};
    const sw = navigator.serviceWorker;
    if (sw) { const register = sw.register.bind(sw); sw.register = (...a) => { window.swAsked = a[0]; return register(...a); }; }
  });
  // Its problems, as phone() collects them: an error in the page or its console, a request that fails, and any
  // request leaving the file, but for the weather service's, which this copy makes and which are cut off on purpose.
  const meteo = u => /^https:\/\/[\w-]+\.open-meteo\.com\//.test(u);
  const watch = (p, own) => {
    p.on('pageerror', e => problems.push('one-file copy: ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !meteo(m.location()?.url || '')) problems.push(`one-file copy: ${m.text()} (${m.location()?.url})`); });
    p.on('request', r => { const u = r.url(); if (u.split('#')[0] !== own && !/^(data|blob):/.test(u) && !meteo(u)) problems.push('one-file copy left the file: ' + u); });
    p.on('requestfailed', r => { if (!meteo(r.url()) || !/ERR_INTERNET_DISCONNECTED/.test(r.failure()?.errorText || '')) problems.push(`one-file copy: failed: ${r.url()} (${r.failure()?.errorText})`); });
  };
  const file = 'file://' + join(root, 'dist', 'carry-on.html'), page = await ctx.newPage();
  watch(page, file);
  await page.goto(file);
  await page.waitForSelector('.welcome');
  assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-single')), true);
  // It has no Google Drive, so it doesn't mention it.
  assert.doesNotMatch(await page.locator('main').innerText(), /Google Drive/, 'no Drive on the first screen');
  await page.click('text=Start with a starter list');
  await page.evaluate(() => { location.hash = '#/settings'; });
  await page.waitForSelector('.page-head h1');
  assert.doesNotMatch(await page.locator('main').innerText(), /Google Drive/, 'no Drive in Settings');
  // It can't save a backup, only bring one in.
  const backup = page.locator('.card', { has: page.locator('h2', { hasText: 'Backup' }) });
  assert.equal(await backup.locator('p').innerText(), 'Bring in a backup saved at carry-on.junkdrawer.works. This copy can’t save one; send your list as a link from My list instead.');
  assert.deepEqual(await backup.locator('.btn').allInnerTexts(), ['Restore from a backup']);
  // Its two fonts are inside it, and both load.
  assert.deepEqual(await page.evaluate(async () => { await document.fonts.ready; return [...document.fonts].map(f => `${f.family} ${f.weight} ${f.status}`).sort(); }), ['Barlow Condensed 700 loaded', 'Figtree 400 700 loaded']);
  // A list sent from here opens on the site, with no Share… (a file has nothing to share).
  await page.evaluate(() => { location.hash = '#/list'; });
  await page.click('text=Send my list as a link');
  await until(() => sheetOpen(page), 'the link sheet');
  assert.match(await page.locator('.sheet input').inputValue(), /^https:\/\/carry-on\.junkdrawer\.works\/#list=[\w-]+$/);
  assert.deepEqual(await page.locator('.sheet .sheet-actions .btn').allInnerTexts(), ['Copy the link']);
  await closeSheet(page);
  // Place search can't be reached from here: it says so, and how to go on.
  await page.evaluate(() => { location.hash = '#/new'; });
  await page.fill('#where', 'Lisbon');
  await until(async () => /This copy can’t reach/.test(await page.locator('.where-status').innerText()), 'the line under the place box');
  assert.equal(await page.locator('.where-status').innerText(), 'This copy can’t reach the weather service. Use what you typed and set the weather and abroad by hand, or open carry-on.junkdrawer.works for the forecast.');
  await page.locator('.results button', { hasText: 'without looking it up' }).click();
  await page.fill('#start', await page.evaluate(() => window.carryOn.D.add(window.carryOn.D.today(), 3)));
  await page.fill('#end', await page.evaluate(() => window.carryOn.D.add(window.carryOn.D.today(), 6)));
  await page.click('text=Make my list');
  await page.waitForSelector('.wx.none');
  assert.equal(await page.locator('.wx.none').innerText(), 'This place wasn’t looked up, so there’s no forecast and no check for abroad or plugs. Set them under Change, or open carry-on.junkdrawer.works.');
  // It can't save a calendar file either, so a trip to come has only Copy as text.
  assert.deepEqual(await page.locator('main .trip-tools .btn').allInnerTexts(), ['Copy as text']);
  // Which can't reach the clipboard here, so the list shows in a box, all of it picked out to copy, from its top.
  await page.click('main >> text=Copy as text');
  await until(() => page.evaluate(() => document.getElementById('sheet').open), 'the box');
  await wait(300);
  assert.deepEqual(await page.evaluate(() => { const a = document.activeElement; return [a.tagName, a.selectionStart, a.selectionEnd === a.value.length, a.scrollTop, a.scrollHeight > a.clientHeight]; }), ['TEXTAREA', 0, true, 0, true], 'all of it selected, at its top');
  assert.equal(await page.locator('#sheet .sheet-body > p').first().innerText(), 'It’s all selected: copy it, then paste it into Messages, Keep or Notes.');
  await page.keyboard.press('Escape');
  // Served from an address where the site itself would start its service worker, this copy doesn't ask for one.
  const served = await ctx.newPage();
  watch(served, base + 'dist/carry-on.html');
  await served.goto(base + 'dist/carry-on.html');
  await served.waitForSelector('.welcome');
  await wait(300);
  assert.equal(await served.evaluate(() => window.swAsked ?? null), null, 'no service worker asked for');
  await ctx.close();
}

// ================= A pasted list =================
// A Carry On list link pasted, copied rather than tapped (a computer's chat, the home-screen copy with no address
// bar): the list in it, as if the link was opened. Cut short, it says so, and the text and the sheet stay.
{
  const { ctx, page } = await phone();
  const link = `https://carry-on.junkdrawer.works/#list=${await encodeList({ bags: [{ id: 'w1', name: 'Wash bag', icon: '🧴', kind: 'bag' }, { id: 'w2', name: 'Dog bag', icon: '🐶', kind: 'bag' }], items: [{ id: 'v1', name: 'Toothbrush', bag: 'w1' }, { id: 'v2', name: 'Leash', bag: 'w2' }, { id: 'v3', name: 'Poop bags', bag: 'w2' }], tags: [] })}`;
  await page.click('text=Paste my own list');
  assert.match(await page.locator('.sheet .muted.small').first().innerText(), /A Carry On list link works here as well\.$/);
  await page.fill('.sheet textarea', link.slice(0, -12));
  await page.click('.sheet .btn.primary');
  await until(async () => (await page.locator('.sheet .err').innerText()) !== '', 'the error');
  assert.equal(await page.locator('.sheet .err').innerText(), 'That link doesn’t hold a Carry On list. It may have been cut short.');
  assert.equal(await page.locator('#sheetTitle').innerText(), 'PASTE A LIST');
  assert.equal(await page.locator('.sheet textarea').inputValue(), link.slice(0, -12));
  await page.fill('.sheet textarea', `Here's my list: ${link}`);
  await page.click('.sheet .btn.primary');
  await until(async () => (await page.locator('#sheetTitle').innerText()) === 'SOMEONE SENT YOU A PACKING LIST', 'the list offer');
  await wait(300);
  assert.equal(await page.locator('#toast').isHidden(), true, 'nothing said yet: it hasn’t been closed');
  assert.match(await page.locator('.sheet').innerText(), /2 bags and 3 things/);
  assert.deepEqual(await page.locator('.sheet .preview b').allInnerTexts(), ['Wash bag', 'Dog bag']);
  await page.click('text=Use this list');
  await page.waitForSelector('.bag.edit');
  assert.deepEqual(await page.locator('.bag.edit h2').allInnerTexts(), ['WASH BAG', 'DOG BAG']);
  assert.deepEqual(await page.locator('.bag.edit .name').allInnerTexts(), ['Toothbrush', 'Leash', 'Poop bags']);
  await ctx.close();
}
{
  const { ctx, page } = await phone();
  await page.click('text=Paste my own list');
  // Next with nothing pasted says so.
  await page.click('.sheet .btn.primary');
  assert.equal(await page.locator('.sheet .err').innerText(), 'Nothing to bring in yet: paste a list first.');
  const text = 'Weekend list\n\n● Electronics\n  ○ Headphones\n  ○ Laptop charger\n● Attire\n  ○ Socks\n  ○ Swimsuit\n● Reading glasses\n● Leaving the house\n  ○ Close windows';
  await page.fill('.sheet textarea', text);
  assert.equal(await page.locator('.sheet .err').innerText(), '', 'and stops saying it once there is');
  await page.click('.sheet .btn.primary');
  await until(async () => /Your pasted list/i.test(await page.locator('.sheet').innerText()), 'the preview');
  assert.match(await page.locator('.sheet').innerText(), /2 bags and 5 things, and 1 list of jobs/);
  assert.match(await page.locator('.sheet').innerText(), /First guesses: Socks one a day · Swimsuit only when it’s hot or for swimming\. Change any of them in My list\./);
  await fits(page, 'the pasted list’s preview');
  // Back to the text, as it was pasted, and on again.
  await page.click('.sheet button:text-is("Back")');
  await until(async () => /Paste a list/i.test(await page.locator('#sheetTitle').innerText()), 'the paste sheet again');
  assert.equal(await page.locator('.sheet textarea').inputValue(), text);
  await page.click('.sheet .btn.primary');
  await until(async () => /Your pasted list/i.test(await page.locator('.sheet').innerText()), 'the preview again');
  await page.click('text=Use this list');
  await page.waitForSelector('.bag.edit');
  assert.deepEqual(await page.locator('.bag.edit h2').allInnerTexts(), ['ELECTRONICS', 'ATTIRE', 'NOT IN A BAG', 'LEAVING THE HOUSE']);
  assert.match(await page.locator('.edit-row', { hasText: 'Socks' }).innerText(), /one a day/);
  assert.match(await page.locator('.edit-row', { hasText: 'Swimsuit' }).innerText(), /Only when 🌡️ it’s hot or for 🏊 swimming/);
  // No hotel checklist came with it: under that heading, the starter's, to add as if typed (and the one for when you're
  // home, as ever).
  const offer = page.locator('.jobs-offer', { has: page.locator('[data-key="starter-jobs:back"]') });
  assert.deepEqual(await page.locator('.jobs-offer').evaluateAll(els => els.map(el => el.previousElementSibling.textContent)), ['Before you leave the hotel', 'When you’re home'], 'not the house’s: the pasted list has jobs for leaving the house');
  assert.equal(await offer.locator('p').innerText(), 'Chargers out of the outlets, the safe and the drawers, the fridge and the hooks on the doors, the bathroom and the shower, under the bed and in the closet.');
  await page.click('text=Add the starter’s hotel checklist');
  assert.equal(await page.locator('#toast span').innerText(), 'The starter’s hotel checklist is in: 5 jobs. Change them like anything on your list.');
  assert.equal(await offer.count(), 0);
  assert.deepEqual(await page.locator('.bag.edit h2').allInnerTexts(), ['ELECTRONICS', 'ATTIRE', 'NOT IN A BAG', 'LEAVING THE HOUSE', 'LEAVING THE HOTEL']);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Leaving the hotel', 'the focus on the new list');
  assert.ok(await page.evaluate(() => Object.values(window.carryOn.store.doc.items).filter(x => x.name === 'The safe and the drawers').every(x => x.t > 0)), 'as if typed');
  // Deleted on purpose, the empty heading goes too.
  await page.click('[aria-label="Change Leaving the hotel"]');
  await confirmTwice(page.locator('.sheet .btn.danger-quiet'));
  await until(async () => !(await sheetOpen(page)), 'the sheet to close');
  assert.deepEqual(await page.locator('.kind-head').allInnerTexts(), ['BEFORE YOU LEAVE HOME', 'WHEN YOU’RE HOME']);
  assert.equal(await offer.count(), 0);
  await ctx.close();
}

// ================= A flat pasted list, sorted into bags =================
// A Google Keep checklist is one flat list. The offer can sort it into the starter list's bags; the preview shows where
// each thing lands, and unticking puts it back as it was.
{
  const { ctx, page } = await phone();
  await page.click('text=Paste my own list');
  await page.fill('.sheet textarea', 'Toothbrush\nShampoo\nPhone charger\nPassport\nKeys\nSocks\nSunglasses\nKayak paddles');
  await page.click('.sheet .btn.primary');
  await until(async () => /Your pasted list/i.test(await page.locator('.sheet').innerText()), 'the preview');
  const preview = () => page.locator('.sheet .preview li').allInnerTexts();
  assert.deepEqual(await preview(), ['🧳 Not in a bag Toothbrush, Shampoo, Phone charger, Passport, Keys, Socks…']);
  const box = page.locator('.sheet label.check', { hasText: 'Sort them into bags for me' }).locator('input');
  await box.check();
  assert.deepEqual(await preview(), ['🧴 Liquids bag Shampoo', '🪥 Toiletries bag Toothbrush', '🔌 Electronics Phone charger', '🛂 Documents and money Passport, Keys', '👕 Clothes Socks', '🎒 Day bag Sunglasses', '🧳 Not in a bag Kayak paddles']);
  assert.equal(await page.locator('.sheet .sort-said').innerText(), '7 things sorted into bags. The other one stays in “Not in a bag”.');
  assert.match(await page.locator('.sheet').innerText(), /6 bags and 8 things/);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'sort-loose', 'the focus stays on the box');
  await fits(page, 'the sorted preview');
  await box.uncheck();
  assert.equal((await preview()).length, 1, 'unticked, as it was');
  await box.check();
  await page.click('text=Use this list');
  await page.waitForSelector('.bag.edit');
  assert.deepEqual(await page.locator('.bag.edit h2').allInnerTexts(), ['LIQUIDS BAG', 'TOILETRIES BAG', 'ELECTRONICS', 'DOCUMENTS AND MONEY', 'CLOTHES', 'DAY BAG', 'NOT IN A BAG']);
  // A list already in bags has nothing to sort, so no box.
  await page.click('text=Paste a list');
  await page.fill('.sheet textarea', 'Toiletries:\n- Floss');
  await page.click('.sheet .btn.primary');
  await until(async () => /Your pasted list/i.test(await page.locator('.sheet').innerText()), 'the second preview');
  assert.equal(await page.locator('.sheet label.check').count(), 0);
  await ctx.close();
}

// ================= Occasions show what they bring =================
// An occasion's sheet in My list lists what comes along for it and stays home, each to open, and adds a thing just
// for it; a new one opens again ready for those. Planning a trip, and changing what it calls for, the occasions picked
// say what they bring.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.putItem(d, { id: 's-electronics-laptop-and-charger', unless: ['swim'] })); });
  await page.goto(base + '#/list');
  await page.click('[data-key="occ:swim"]');
  const things = () => page.locator('.sheet .occ-things').evaluateAll(ls => ls.map(l => [...l.querySelectorAll('.edit-row')].map(b => b.innerText.replace(/\s+/g, ' '))));
  assert.deepEqual(await things(), [['Sunscreen In the Liquids bag', 'Swimsuit In Clothes', 'Sandals In Clothes'], ['Laptop and charger In Electronics']]);
  assert.deepEqual(await page.locator('.sheet h3').allInnerTexts(), ['COMES ALONG FOR IT', 'STAYS HOME FOR IT']);
  // A thing opens to change, and Save comes back here, at it.
  await page.click('.sheet .edit-row:has-text("Sandals")');
  assert.equal(await page.locator('#sheetTitle').innerText(), 'SANDALS');
  await page.fill('.sheet input[type="text"] >> nth=0', 'Flip-flops');
  await page.click('.sheet .btn.primary');
  assert.match(await page.locator('#sheetTitle').innerText(), /SWIMMING/);
  assert.match(await page.evaluate(() => document.activeElement.innerText), /^Flip-flops/, 'the focus on it');
  // One changed so it no longer comes for it leaves the list, and the focus stays in the sheet, on Add a thing for it.
  await page.click('.sheet .edit-row:has-text("Swimsuit")');
  await page.locator('.sheet .chip.on', { hasText: /Swimming$/ }).click();
  await page.click('.sheet .btn.primary');
  assert.match(await page.locator('#sheetTitle').innerText(), /SWIMMING/);
  assert.deepEqual((await things())[0], ['Sunscreen In the Liquids bag', 'Flip-flops In Clothes']);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'occ-add-thing', 'not lost to the page');
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.putItem(d, { id: 's-clothes-swimsuit', when: ['swim', 'hot'] })); });
  await page.keyboard.press('Escape');
  await page.click('[data-key="occ:work"]');
  assert.deepEqual(await things(), [['💼 Work bag A bag · 3 things']]);
  await page.keyboard.press('Escape');
  // A new occasion opens again, ready for its things.
  await page.click('[data-key="occ:new"]');
  await page.fill('.sheet input[type="text"]', 'Beach');
  await page.click('.sheet .btn.primary');
  assert.equal(await page.locator('.sheet .occ-added').innerText(), 'Beach is in. Add the things that come only for it.');
  assert.equal(await page.locator('.sheet .occ-things').count(), 0);
  assert.match(await page.locator('.sheet').innerText(), /Nothing yet\./);
  assert.equal(await page.evaluate(() => document.activeElement.innerText), 'Add a thing for it');
  await page.click('text=Add a thing for it');
  assert.equal(await page.locator('#sheetTitle').innerText(), 'ADD A THING');
  assert.equal(await page.locator('.sheet select >> nth=2').inputValue(), 'some', 'only when the trip calls for…');
  assert.equal(await page.locator('.sheet .chip[aria-pressed="true"]').allInnerTexts().then(x => x.join()), '🏷️ Beach');
  await page.fill('.sheet input[type="text"] >> nth=0', 'Beach towel');
  await page.selectOption('.sheet select >> nth=0', { label: '🎒 Day bag' });
  await page.click('.sheet .btn.primary');
  assert.deepEqual(await things(), [['Beach towel In the Day bag']]);
  await page.keyboard.press('Escape');
  assert.match(await page.locator('main .edit-row', { hasText: 'Beach towel' }).innerText(), /Only for 🏷️ beach/);
  await page.click('[data-key="occ:new"]');
  await page.fill('.sheet input[type="text"]', 'Wedding');
  await page.click('.sheet .btn.primary');
  await page.keyboard.press('Escape');
  // Planning a trip: a line under the occasions picked says what each brings, and with none picked, what they're for.
  await page.goto(base + '#/new');
  const line = page.locator('.form .brings'), idle = 'Occasions, if any: pick what you’ll be doing, and the things for it come along.';
  assert.equal(await line.innerText(), idle);
  const chip = name => page.locator('.form .chip', { hasText: new RegExp(` ${name}$`) });
  await chip('Work').click();
  assert.equal(await line.innerText(), 'Work brings the Work bag.');
  await chip('Swimming').click();
  await chip('Wedding').click();
  await chip('Beach').click();
  assert.equal(await line.innerText(), 'Work brings the Work bag. Swimming brings Sunscreen, Swimsuit and Flip-flops. Beach brings Beach towel. Nothing comes only for Wedding yet. Mark things for it in My list.');
  await chip('Work').click();
  await chip('Swimming').click();
  await chip('Beach').click();
  assert.equal(await line.innerText(), 'Nothing comes only for Wedding yet. Mark things for it in My list.');
  await fits(page, 'the line under the occasions');
  await chip('Wedding').click();
  assert.equal(await line.innerText(), idle, 'none picked again');
  await chip('Wedding').click();
  // And in What this trip calls for.
  await page.fill('#where', 'Lisb');
  await page.locator('.results button').first().click();
  await page.fill('#start', await day(page, 3));
  await page.fill('#end', await day(page, 5));
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  await page.click('[data-key="conds"]');
  assert.equal(await page.locator('.sheet .brings').innerText(), 'Nothing comes only for Wedding yet. Mark things for it in My list.');
  await page.locator('.sheet .chip', { hasText: 'Beach' }).click();
  assert.equal(await page.locator('.sheet .brings').innerText(), 'Beach brings Beach towel. Nothing comes only for Wedding yet. Mark things for it in My list.');
  await page.locator('.sheet .chip', { hasText: 'Beach' }).click();
  await page.locator('.sheet .chip', { hasText: 'Wedding' }).click();
  assert.equal(await page.locator('.sheet .brings').innerText(), idle);
  await ctx.close();
}

// ================= An occasion you delete =================
// What came only for it stays home, on every trip, and says so in My list and under Left off this trip.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn;
    store.apply(d => {
      let next = M.putTag(d, { id: 'o-wed', name: 'Wedding', icon: '💍' });
      next = M.putItem(next, { id: 'i-suit', name: 'Suit', bag: 's-clothes', when: ['o-wed'] });
      next = M.putItem(next, { id: 'i-tie', name: 'Tie', bag: 's-clothes', when: ['o-wed', 'dressy'] });
      next = M.putItem(next, { id: 'i-jeans', name: 'Jeans', bag: 's-clothes', unless: ['o-wed'] });
      next = M.putBag(next, { id: 'b-golf', name: 'Golf bag', icon: '⛳', when: ['o-wed'] });
      next = M.putItem(next, { id: 'i-clubs', name: 'Clubs', bag: 'b-golf' });
      next = M.putTrip(next, { id: 'wed', place: { name: 'Sintra' }, start: D.add(D.today(), 3), end: D.add(D.today(), 5), travel: 'drive', name: '' });
      return M.setCond(next, 'wed', 'o-wed', true);
    });
  });
  await page.goto(base + '#/trip/wed');
  await page.waitForSelector('.pass h1');
  for (const n of ['Suit', 'Tie', 'Clubs']) assert.equal(await row(page, n).count(), 1, `picked, it brings ${n}`);
  // Delete asks first, saying what comes only for it, and can be undone.
  await page.goto(base + '#/list');
  const said = async name => (await page.locator('main .edit-row', { has: page.locator('.name', { hasText: new RegExp(`^${name}$`) }) }).innerText()).replace(/\s+/g, ' ');
  const del = async () => {
    await page.click('[data-key="occ:o-wed"]');
    await until(() => sheetOpen(page), 'the occasion');
    await confirmTwice(page.locator('.sheet .btn.danger-quiet'), 'Delete it? 1 thing and the Golf bag only come for it');
    await until(async () => !(await sheetOpen(page)), 'the sheet to close');
    assert.equal(await page.locator('main .chip', { hasText: 'Wedding' }).count(), 0);
    assert.equal(await page.locator('#toast span').innerText(), 'Wedding deleted.');
  };
  await del();
  await toastUndo(page);
  assert.equal(await page.locator('main .chip', { hasText: 'Wedding' }).count(), 1, 'Undo brings it back');
  assert.equal(await said('Suit'), 'Suit Only for 💍 wedding');
  await del();
  assert.equal(await said('Suit'), 'Suit Only for 💍 wedding (deleted)');
  assert.equal(await said('Tie'), 'Tie Only for 👔 dressing up', 'what has another way in says that one');
  assert.equal(await said('Jeans'), 'Jeans', 'it no longer stays home for anything');
  assert.equal(await page.locator('.bag.edit[data-bag="b-golf"] > .bag-note').innerText(), 'Only for 💍 wedding (deleted)');
  await fits(page, 'my list with a deleted occasion');
  // On the trip that had it picked, they stay home, and Left off says why.
  await page.goto(base + '#/trip/wed');
  await page.waitForSelector('.pass h1');
  for (const n of ['Suit', 'Tie', 'Clubs']) assert.equal(await row(page, n).count(), 0, n);
  assert.equal(await row(page, 'Jeans').count(), 1);
  await page.click('[data-key="left"]');
  const left = name => page.locator('.left-row', { has: page.locator('.name', { hasText: new RegExp(`^${name}$`) }) }).locator('small').innerText();
  assert.equal(await left('Suit'), 'Only for wedding (deleted)');
  assert.equal(await left('⛳ Golf bag'), '1 thing · Only for wedding (deleted)');
  // A thing's editor, and a bag's, show the occasion it came for, or stayed home for, to take off.
  await page.goto(base + '#/list');
  const picked = () => page.locator('.sheet .cond-pick .chip[aria-pressed="true"]').allInnerTexts();
  await page.click('[data-key="item:i-jeans"]');
  assert.equal(await page.locator('.sheet details.unless:not(.buy-when)').getAttribute('open'), '');
  assert.deepEqual(await picked(), ['💍 Wedding (deleted)']);
  await closeSheet(page);
  await page.click('[data-key="bagmore:b-golf"]');
  assert.deepEqual(await picked(), ['💍 Wedding (deleted)']);
  await closeSheet(page);
  await page.click('[data-key="item:i-suit"]');
  assert.equal(await page.locator('.sheet select >> nth=2').inputValue(), 'some', 'only when the trip calls for…');
  assert.deepEqual(await picked(), ['💍 Wedding (deleted)']);
  await fits(page, 'a thing’s editor with a deleted occasion');
  await page.locator('.sheet .chip', { hasText: 'Wedding (deleted)' }).click();
  await page.locator('.sheet .chip', { hasText: /Dressing up$/ }).first().click();
  await page.click('.sheet .btn.primary');
  await drawn(page);
  assert.equal(await said('Suit'), 'Suit Only for 👔 dressing up');
  assert.deepEqual(await page.evaluate(() => window.carryOn.store.doc.items['i-suit'].when), ['dressy']);
  // A job that comes only for an occasion is a job, not a thing.
  await page.evaluate(() => {
    const { store, M } = window.carryOn;
    store.apply(d => {
      let next = M.putTag(d, { id: 'o-gala', name: 'Gala', icon: '🎭' });
      next = M.putItem(next, { id: 'i-tux', name: 'Tuxedo', bag: 's-clothes', when: ['o-gala'] });
      return M.putItem(next, { id: 'i-tailor', name: 'Pick up the tux', bag: 's-leave', when: ['o-gala'] });
    });
  });
  await page.reload();
  await page.click('[data-key="occ:o-gala"]');
  await until(() => sheetOpen(page), 'the occasion');
  await page.click('.sheet .btn.danger-quiet');
  assert.equal(await page.locator('.sheet .btn.danger-quiet').innerText(), 'Delete it? 1 thing and 1 job only come for it');
  await closeSheet(page);
  // A first guess names only occasions that are here: with Swimming deleted, a snorkel comes on every trip and swim
  // trunks when it's hot, typed into My list or pasted.
  await page.evaluate(() => window.carryOn.store.apply(d => window.carryOn.M.removeTag(d, 'swim')));
  await page.reload();
  for (const n of ['Snorkel', 'Swim trunks']) {
    await page.fill('[data-key="add:s-clothes"]', n);
    await page.press('[data-key="add:s-clothes"]', 'Enter');
    await until(async () => (await page.locator('main .edit-row .name', { hasText: new RegExp(`^${n}$`) }).count()) === 1, n);
  }
  assert.equal(await said('Snorkel'), 'Snorkel');
  assert.equal(await said('Swim trunks'), 'Swim trunks Only when 🌡️ it’s hot');
  await page.click('text=Paste a list');
  await page.fill('.sheet textarea', 'Beach things:\n- Fins\n- Swim goggles');
  await page.click('.sheet .btn.primary');
  await until(async () => /Your pasted list/i.test(await page.locator('.sheet').innerText()), 'the preview');
  assert.match(await page.locator('.sheet').innerText(), /First guesses: Swim goggles only when it’s hot\. Change any of them in My list\./);
  await page.click('text=Add it to my list');
  await until(async () => (await page.locator('.bag.edit[data-bag="b-beach-things"]').count()) === 1, 'the pasted bag');
  assert.equal(await page.locator('.bag.edit[data-bag="b-beach-things"] > .bag-note').count(), 0, 'the beach bag comes on every trip');
  assert.equal(await said('Swim goggles'), 'Swim goggles Only when 🌡️ it’s hot');
  await ctx.close();
}

// ================= A link on a new phone =================
{
  const { ctx, page } = await phone();
  const code = await encodeList({
    bags: [{ id: 'w1', name: 'Wash bag', icon: '🧴', kind: 'bag' }, { id: 'w2', name: 'Wedding things', icon: '💍', kind: 'bag', when: ['o-wed'] }, { id: 'w3', name: 'Before we go', icon: '🏠', kind: 'leave' }],
    items: [{ id: 'v1', name: 'Toothbrush', bag: 'w1' }, { id: 'v2', name: 'Gift', bag: 'w2' }, { id: 'v3', name: 'Feed the cat', bag: 'w3' }],
    tags: [{ id: 'o-wed', name: 'Wedding', icon: '💍' }],
  });
  // Closed without choosing, by Escape or a tap on the dimmed page: it says the list wasn't added.
  for (const how of ['Escape', 'tap']) {
    await page.goto(base + '#list=' + code);
    await until(() => sheetOpen(page), 'the list offer');
    if (how === 'Escape') await page.keyboard.press('Escape'); else await page.mouse.click(195, 8);
    await until(async () => !(await sheetOpen(page)) && (await page.locator('#toast span').innerText()) === 'That list wasn’t added.', `the not-added toast after ${how}`);
    assert.equal(await page.locator('#toast button').innerText(), 'Show it');
    assert.ok(await page.locator('.welcome').count(), 'and the first screen is there');
  }
  // It says someone sent it, what that means, and that it brings the occasion Wedding.
  await page.goto(base + '#list=' + code);
  await until(() => sheetOpen(page), 'the list offer');
  assert.equal(await page.locator('#sheetTitle').innerText(), 'SOMEONE SENT YOU A PACKING LIST');
  // It starts at its title, with no ring on Close before anything's been pressed, and Tab goes on to Close.
  assert.equal(await page.evaluate(() => document.activeElement.id), 'sheetTitle');
  assert.equal(await page.evaluate(() => document.querySelector('#sheet [aria-label="Close"]').matches(':focus-visible')), false);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Close');
  const said = await page.locator('.sheet').innerText();
  assert.match(said, /It becomes your own copy on this device\. Change anything; theirs stays as it is\. Their trips don’t come with it\./);
  assert.match(said, /2 bags and 2 things, and 1 list of jobs/);
  assert.match(said, /With the occasion Wedding/);
  await page.click('text=Use this list');
  await page.waitForSelector('.bag.edit');
  // No trips yet: on to planning one, from the toast or from My list.
  assert.match(await page.locator('main .card.ready').innerText(), /Your list is ready\. Plan a trip and it picks what this one calls for\./);
  assert.equal(await page.locator('#toast span').innerText(), 'Your list is in.');
  await page.locator('#toast button', { hasText: 'Plan a trip' }).waitFor();
  await wait(500);
  await page.click('#toast button');
  await until(() => page.evaluate(() => location.hash === '#/new'), 'Plan a trip');
  await page.waitForSelector('#where');
  await ctx.close();
}

// ================= A link on a phone that has a list: using it instead can be undone =================
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  // Deleted before: Undo mustn't bring it back.
  await page.goto(base + '#/list');
  await page.click('[aria-label="Change Work bag"]');
  await confirmTwice(page.locator('.sheet .btn.danger-quiet'));
  const mine = await page.locator('.bag.edit h2').allInnerTexts();
  assert.ok(!mine.includes('WORK BAG'));
  const code = await encodeList({ bags: [{ id: 'b-beach', name: 'Beach bag', icon: '🏖️', kind: 'bag' }], items: [{ id: 'i-towel', name: 'Towel', bag: 'b-beach' }], tags: [] });
  await page.goto(base + '#list=' + code);
  await until(() => sheetOpen(page), 'the list offer');
  assert.equal(await page.locator('.sheet .btn.primary').innerText(), 'Add it to my list', 'adding is the main button');
  assert.equal(await page.locator('.sheet .stack p').innerText(), 'Using it instead keeps your trips. Their ticks still count for things on both lists.', 'nothing about Drive with it off');
  await page.click('text=Use it instead of my list');
  await page.waitForSelector('.bag.edit');
  assert.deepEqual(await page.locator('.bag.edit h2').allInnerTexts(), ['BEACH BAG']);
  assert.match(await page.locator('#toast').innerText(), /^Your list is in\./);
  await toastUndo(page);
  assert.deepEqual(await page.locator('.bag.edit h2').allInnerTexts(), mine, 'the starter bags are back, and the Work bag stays deleted');
  await fits(page, 'my list after Undo');
  // Added, the toast says what came; added again, that nothing did.
  for (const said of ['Added 1 bag and 1 thing.', 'Nothing new: it’s all on your list already.']) {
    await page.goto(base + '#list=' + code);
    await until(() => sheetOpen(page), 'the list offer');
    await page.click('text=Add it to my list');
    await until(async () => (await page.locator('#toast span').innerText()) === said, said);
  }
  // What's on your list already is named, and stays as you have it; the toast counts jobs as jobs, and says which
  // list of yours they went into.
  const theirs = await encodeList({
    bags: [{ id: 'q1', name: 'Liquids bag', icon: '🧴', kind: 'bag' }, { id: 'q2', name: 'Leaving the house', icon: '🏠', kind: 'leave' }, { id: 'q3', name: 'Rental jobs', icon: '🏨', kind: 'back' }],
    items: [{ id: 'r1', name: 'Sunscreen', bag: 'q1' }, { id: 'r2', name: 'Toothpaste', bag: 'q1', when: ['cold'] }, { id: 'r3', name: 'Snorkel', bag: 'q1' }, { id: 'r4', name: 'Water the plants', bag: 'q2' }, { id: 'r5', name: 'Feed the cat', bag: 'q2' }, { id: 'r6', name: 'Keys in the lockbox', bag: 'q3' }, { id: 'r7', name: 'Strip the beds', bag: 'q3' }],
    tags: [],
  });
  await page.goto(base + '#list=' + theirs);
  await until(() => sheetOpen(page), 'the list offer');
  assert.equal(await page.locator('.sheet .already').innerText(), '3 are on your list already and stay as you have them: Sunscreen, Toothpaste and Water the plants.');
  await page.click('text=Add it to my list');
  await until(async () => (await page.locator('#toast span').innerText()).startsWith('Added'), 'the toast');
  assert.equal(await page.locator('#toast span').innerText(), 'Added 1 list of jobs, 1 thing and 3 jobs (1 of them into Leaving the house).');
  assert.deepEqual(await page.evaluate(() => Object.values(window.carryOn.store.doc.items).find(x => x.name === 'Toothpaste').when), [], 'Toothpaste as it was');
  await page.goto(base + '#list=' + theirs);
  await until(() => sheetOpen(page), 'the list offer');
  assert.equal(await page.locator('.sheet .already').innerText(), 'It’s all on your list already, and stays as you have it.');
  // Their rules for the things you both have, ticked: Toothpaste only when it's cold and Sunscreen on every trip, as
  // theirs are, with an Undo that puts yours back. Water the plants is set the same on both, so it isn't counted.
  const rules = page.locator('.sheet .check.rules');
  assert.equal(await rules.locator('input').isChecked(), false, 'off till ticked');
  assert.deepEqual((await rules.innerText()).split('\n'), ['Use their rules for the 2 that differ', 'When it comes along, stays home or is bought there, how many, and its note, as they have it.']);
  await rules.locator('input').check();
  assert.equal(await page.locator('.sheet .already').innerText(), 'It’s all on your list already. Toothpaste and Sunscreen take their rules; the rest stays as you have it.');
  const rulesOf = () => page.evaluate(() => ['Toothpaste', 'Sunscreen', 'Water the plants'].map(n => Object.values(window.carryOn.store.doc.items).find(x => x.name === n).when.join(' ')));
  const mineWere = await rulesOf();
  await page.click('text=Add it to my list');
  await until(async () => (await page.locator('#toast span').innerText()).startsWith('Nothing new'), 'the toast');
  assert.equal(await page.locator('#toast span').innerText(), 'Nothing new: it’s all on your list already. Toothpaste and Sunscreen now have their rules.');
  assert.deepEqual(await rulesOf(), ['cold', '', mineWere[2]]);
  await toastUndo(page);
  assert.deepEqual(await rulesOf(), mineWere, 'Undo puts yours back');
  // The same list pasted rather than sent: what it says are first guesses, so no such box.
  await page.click('text=Paste a list');
  await page.fill('.sheet textarea', 'Liquids bag:\n- Toothpaste x3\n- Kite');
  await page.click('.sheet .btn.primary');
  await until(async () => (await page.locator('#sheetTitle').innerText()) === 'YOUR PASTED LIST', 'the offer');
  assert.equal(await page.locator('.sheet .check.rules').count(), 0);
  await closeSheet(page);
  await ctx.close();
}

// ================= A link brings the occasions its things need =================
// Someone's starter list with a Snorkel for Swimming, a Tux for a Wedding they've since deleted, and Sandals for working
// out too, sent to a phone that deleted Swimming and Working out. The offer names only what isn't here: the Wedding,
// Swimming coming back for the Snorkel, and Working out coming back for the Sandals, which are on this list already,
// only with Use it instead. Added, the Snorkel comes on a swimming trip and the Tux for a wedding.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.waitForSelector('text=No trips yet.');
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.removeTag(M.removeTag(d, 'swim'), 'gym')); });
  const code = await page.evaluate(async () => {
    const { M } = window.carryOn, { starterList } = await import('./js/starter.js'), { encodeList } = await import('./js/share.js');
    let s = M.startWith(M.blankDoc(), starterList());
    s = M.putItem(M.putItem(s, { id: 'i-snorkel', name: 'Snorkel', bag: 's-clothes', when: ['swim'] }), { id: 's-clothes-sandals', when: ['hot', 'swim', 'gym'] });
    s = M.removeTag(M.putItem(M.putTag(s, { id: 'o-wed', name: 'Wedding', icon: '💍' }), { id: 'i-tux', name: 'Tux', bag: 's-clothes', when: ['o-wed'] }), 'o-wed');
    return encodeList(M.listOf(s));
  });
  await page.goto(base + '#list=' + code);
  await until(() => sheetOpen(page), 'the list offer');
  assert.equal(await page.locator('.sheet p.occasions').innerText(), 'With the occasion Wedding. With Working out, deleted here: it comes back for the Sandals if you use this list instead. With Swimming, deleted here: it comes back for the Snorkel');
  await page.click('text=Add it to my list');
  await until(async () => (await page.locator('#toast span').innerText()) === 'Added 2 things and 2 occasions.', 'the toast');
  const [tags, comes] = await page.evaluate(() => {
    const { store, M, R, D } = window.carryOn, names = M.tags(store.doc).map(g => g.name);
    const on = name => {
      let d = M.putTrip(store.doc, { id: 'try', start: D.today(), end: D.add(D.today(), 3), travel: 'fly' });
      d = M.setCond(d, 'try', M.tags(d).find(g => g.name === name).id, true);
      return R.plan(d, d.trips.try).groups.flatMap(g => g.rows.map(r => r.name));
    };
    return [names, [on('Swimming').includes('Snorkel'), on('Wedding').includes('Tux')]];
  });
  assert.deepEqual(tags.sort(), ['Dressing up', 'Outdoors', 'Swimming', 'Wedding', 'Work'], 'Swimming back, Working out not');
  assert.deepEqual(comes, [true, true], 'the Snorkel for swimming, the Tux for a wedding');
  await ctx.close();
}

// ================= Someone else's list with the same names, used instead: a trip's ticks stay =================
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  for (const n of ['Toothbrush', 'Floss', 'Phone charger', 'Passport']) await tickRow(page, n);
  assert.match(await page.locator('.progress p').innerText(), /^4 of /);
  const tripAt = page.url();
  // Their own ids, not the starter list's.
  const code = await encodeList({
    bags: [{ id: 'x1', name: 'Toiletries bag', icon: '🪥', kind: 'bag' }, { id: 'x2', name: 'Electronics', icon: '🔌', kind: 'bag' }, { id: 'x3', name: 'Documents and money', icon: '🛂', kind: 'bag' }],
    items: [{ id: 'y1', name: 'Toothbrush', bag: 'x1' }, { id: 'y2', name: 'Floss', bag: 'x1' }, { id: 'y3', name: 'Phone charger', bag: 'x2' }, { id: 'y4', name: 'Camera', bag: 'x2' }, { id: 'y5', name: 'Passport', bag: 'x3', when: ['abroad'] }],
    tags: [],
  });
  await page.goto(base + '#list=' + code);
  await until(() => sheetOpen(page), 'the list offer');
  await page.click('text=Use it instead of my list');
  await page.waitForSelector('.bag.edit');
  await page.goto(tripAt);
  await page.waitForSelector('.pass h1');
  assert.match(await page.locator('.progress p').innerText(), /^4 of 5\b/, 'the ticks still count');
  await ctx.close();
}

// ================= What's typed stays put while the page redraws =================
// Switching to another app and back, a forecast arriving, a sync landing or another tab saving all redraw the page.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  const other = await ctx.newPage(); // another tab: what it saves reaches this one through a storage event
  await other.goto(base);
  const saved = () => page.evaluate(() => JSON.stringify(window.carryOn.store.doc));
  const elsewhere = async (fn, arg) => {
    const was = await saved();
    await other.evaluate(fn, arg);
    await until(async () => (await saved()) !== was, 'the other tab’s change');
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); // drawn on the next frame
  };
  const redraws = async () => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await elsewhere(() => window.carryOn.store.apply(d => window.carryOn.M.setPref(d, 'laundry', 3 + Math.round(Math.random() * 9))));
  };
  const form = () => page.evaluate(() => ({
    picked: document.querySelector('.picked b')?.textContent || null,
    start: document.getElementById('start').value, end: document.getElementById('end').value,
    name: document.getElementById('name').value,
    on: [...document.querySelectorAll('.form [aria-pressed="true"]')].map(b => b.textContent),
  }));

  await page.click('text=Plan a trip');
  await page.fill('#where', 'Lisb');
  await page.waitForSelector('.results button');
  await redraws();
  assert.equal(await page.inputValue('#where'), 'Lisb', 'the place typed so far');
  assert.equal(await page.locator('.results button', { hasText: /^Lisbon/ }).count(), 2, 'and the places it found');
  await page.locator('.results button').first().click();
  await page.fill('#start', await day(page, 30));
  await page.fill('#end', await day(page, 33));
  await page.locator('.form .seg button', { hasText: 'Train' }).click();
  await page.locator('.form .chip', { hasText: / Work$/ }).click();
  await page.click('[data-key="wash:no"]');
  await page.fill('#name', 'Conference');
  const planned = await form();
  assert.deepEqual(planned.on, ['🚆 Train', '💼 Work', 'No'], 'Laundry there too');
  await page.evaluate(() => document.getElementById('name').setSelectionRange(4, 4));
  await redraws();
  assert.deepEqual(await form(), planned, 'Plan a trip keeps what was typed');
  const [leave, back] = [await page.locator('#start').boundingBox(), await page.locator('#end').boundingBox()];
  assert.equal(leave.y, back.y, 'Leave and Back line up');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.activeElement.selectionStart]), ['name', 4], 'and the cursor where it was');
  await page.click('text=Make my list');
  await page.waitForSelector('.pass h1');
  const id = await page.evaluate(() => location.hash.split('/')[2]);
  assert.equal(await page.locator('.pass h1').innerText(), 'CONFERENCE');

  // Edit: changes not saved yet stay through the same redraws, and Save keeps them.
  await page.goto(base + '#/edit/' + id);
  await page.fill('#name', 'Conference and a day off');
  await page.fill('#end', await day(page, 34));
  await page.locator('.form .chip', { hasText: / Work$/ }).click();
  const edited = await form();
  await redraws();
  assert.deepEqual(await form(), edited, 'Edit keeps unsaved changes');
  await page.click('text=Save');
  await page.waitForSelector('.pass h1');
  assert.equal(await page.locator('.pass h1').innerText(), 'CONFERENCE AND A DAY OFF');
  // Opened again, it shows what was saved, and a change made elsewhere shows up.
  await page.goto(base + '#/edit/' + id);
  assert.deepEqual(await form(), edited);
  await elsewhere(id => window.carryOn.store.apply(d => window.carryOn.M.putTrip(d, { id, end: window.carryOn.D.add(d.trips[id].end, 1) })), id);
  assert.equal(await page.inputValue('#end'), await day(page, 35), 'the other tab’s new date');
  assert.equal(await page.inputValue('#name'), 'Conference and a day off');
  // Deleted elsewhere while it's open here: it says so, and nothing here can bring it back.
  await page.fill('#name', 'Changed my mind');
  await elsewhere(id => window.carryOn.store.apply(d => window.carryOn.M.removeTrip(d, id)), id);
  assert.match(await page.locator('main h1').innerText(), /That trip isn’t here/i);
  assert.ok(await page.evaluate(id => window.carryOn.M.gone(window.carryOn.store.doc.trips[id]), id));
  // Several saves from elsewhere at once (or forecasts landing together) draw the page once, on the next frame.
  assert.equal(await page.evaluate(async () => {
    let n = 0;
    const seen = new MutationObserver(changes => { n += changes.length; });
    seen.observe(document.getElementById('app'), { childList: true });
    for (let i = 0; i < 5; i++) window.dispatchEvent(new StorageEvent('storage', { key: 'carry-on' }));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    seen.disconnect();
    return n;
  }), 1, 'five saves elsewhere, drawn once');

  // My list: half-typed into a bag's add box.
  await page.goto(base + '#/list');
  const box = page.getByPlaceholder('Add to Toiletries bag');
  await box.fill('Cotton sw');
  await redraws();
  assert.equal(await box.inputValue(), 'Cotton sw', 'the add box keeps its text');
  assert.equal(await page.evaluate(() => document.activeElement.placeholder), 'Add to Toiletries bag', 'and the cursor');

  // A save this tab missed (written here behind its back, as when a page comes back from the browser's memory)
  // isn't undone by its next change.
  const behind = bag => page.evaluate(bag => { const { M } = window.carryOn, d = M.cleanDoc(JSON.parse(localStorage.getItem('carry-on'))); localStorage.setItem('carry-on', M.canon(M.removeBag(d, bag))); }, bag);
  await behind('s-leave');
  await box.press('Enter');
  assert.deepEqual(await page.evaluate(() => { const { M } = window.carryOn, d = M.cleanDoc(JSON.parse(localStorage.getItem('carry-on'))); return [M.gone(d.bags['s-leave']), M.items(d).some(x => x.name === 'Cotton sw')]; }), [true, true]);
  assert.ok(!(await page.locator('.bag.edit h2').allInnerTexts()).includes('LEAVING THE HOUSE'));
  // Shown again from the browser's memory, it shows what was saved meanwhile.
  await behind('s-back');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  assert.ok(!(await page.locator('.bag.edit h2').allInnerTexts()).includes('LEAVING THE HOTEL'));
  await other.close();
  await ctx.close();
}

// ================= Quick taps while packing =================
// A tick lands where it was tapped, and the list moves only after a moment, keeping what's under the finger still.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  const bag = name => page.locator('.bag', { hasText: name });
  // Read in one go: the page is drawn again a frame after a tick, and a row found before that and measured after it
  // would be one that's gone.
  const top = name => page.evaluate(n => [...document.querySelectorAll('main .bag li.row')].find(li => new RegExp(`^${n}( ×\\d+)?$`).test(li.querySelector('.name').textContent))?.getBoundingClientRect().top, name);
  const tap = async name => { const b = await row(page, name).locator('.tick').boundingBox(); return page.touchscreen.tap(b.x + 40, b.y + b.height / 2); };
  const ticked = () => page.evaluate(() => { const { store } = window.carryOn; const t = Object.values(store.doc.trips)[0]; return Object.keys(t.marks || {}).filter(k => t.marks[k].v === 1).map(k => store.doc.items[k.slice(2)].name).sort(); });

  // With Hide done on, two quick taps down the list tick the two things tapped.
  await page.locator('.switch input').check();
  await drawn(page);
  await row(page, 'Floss').evaluate(el => el.scrollIntoView({ block: 'center' }));
  const [floss, razor] = [await row(page, 'Floss').boundingBox(), await row(page, 'Razor').boundingBox()];
  await page.touchscreen.tap(floss.x + 40, floss.y + floss.height / 2);
  await wait(150);
  await page.touchscreen.tap(razor.x + 40, razor.y + razor.height / 2);
  assert.deepEqual(await ticked(), ['Floss', 'Razor'], 'the two things tapped');
  assert.equal(await row(page, 'Floss').count(), 1, 'still showing right after');
  await until(async () => !(await row(page, 'Razor').count()), 'Hide done to put them away');
  await page.locator('.switch input').uncheck();
  await drawn(page);

  // A tick shows at once on the row tapped, with its bag's count, before the page is drawn again.
  const inPage = (name, fn) => page.evaluate(([n, fn]) => eval(fn)([...document.querySelectorAll('main li.row')].find(li => li.querySelector('.name').textContent === n)), [name, fn.toString()]);
  assert.deepEqual(await inPage('Lip balm', li => { li.querySelector('.tick').click(); return [li.isConnected, li.className, li.querySelector('.tick').getAttribute('aria-checked'), li.closest('.bag').querySelector('.count [aria-hidden]').textContent]; }),
    [true, 'row done just', 'true', '3/9'], 'the tick, on the row tapped, at once');
  await drawn(page);
  await tickRow(page, 'Lip balm');
  // Two taps on the same row before the page is drawn again: ticked, then unticked.
  await inPage('Toothbrush', li => { li.querySelector('.tick').click(); li.querySelector('.tick').click(); });
  await drawn(page);
  assert.deepEqual(await ticked(), ['Floss', 'Razor'], 'two taps on one row in one frame leave it unticked');
  assert.equal(await row(page, 'Toothbrush').locator('.tick').getAttribute('aria-checked'), 'false');
  // From the keyboard, the focus stays on the same button through the redraw, so a screen reader says "checked" once
  // rather than the whole thing again on a new button; a redraw on its own (a forecast, a sync) says nothing.
  await row(page, 'Toothbrush').locator('.tick').focus();
  await page.evaluate(() => { window.focusWas = document.activeElement; });
  await page.keyboard.press('Space');
  await drawn(page);
  const same = () => page.evaluate(() => [document.activeElement === window.focusWas, document.activeElement.getAttribute('aria-checked'), document.activeElement.isConnected]);
  assert.deepEqual(await same(), [true, 'true', true], 'the same button, ticked');
  await page.evaluate(() => window.carryOn.render());
  assert.deepEqual(await same(), [true, 'true', true], 'still the same button after a redraw');
  await page.keyboard.press('Space');
  await drawn(page);
  assert.deepEqual(await same(), [true, 'false', true], 'unticked, the same button');
  // In Safari a tapped button doesn't take the focus: the tick tapped stays the same button all the same.
  await page.evaluate(() => { document.activeElement.blur(); const b = [...document.querySelectorAll('main li.row')].find(li => li.querySelector('.name').textContent === 'Toothbrush').querySelector('.tick'); window.focusWas = b; b.click(); });
  await drawn(page);
  assert.deepEqual(await same(), [true, 'true', true], 'tapped without the focus: the same button, ticked');
  await page.evaluate(() => window.focusWas.click());
  await drawn(page);
  // An Undo tapped between a tick and the page drawn again undoes what it says, and the tick stays.
  await more(page, 'Belt');
  await page.click('text=Leave it off this trip');
  await page.locator('#toast button').waitFor();
  await wait(500);
  await inPage('Shoes', li => { li.querySelector('.tick').click(); document.querySelector('#toast button').click(); });
  await drawn(page);
  assert.equal(await row(page, 'Belt').count(), 1, 'Undo puts the belt back');
  assert.deepEqual(await ticked(), ['Floss', 'Razor', 'Shoes'], 'and the shoes stay ticked');
  assert.equal(await row(page, 'Shoes').locator('.tick').getAttribute('aria-checked'), 'true');
  await tickRow(page, 'Shoes');

  // The last thing in a bag: the tick shows where it was tapped, then the bag folds and the next one stays put.
  const docs = bag('Documents and money');
  for (const n of ['Wallet', 'Keys', 'ID', 'Credit cards']) await tickRow(page, n);
  await row(page, 'Health insurance card').evaluate(el => el.scrollIntoView({ block: 'center' }));
  const next = await top('Underwear');
  await tap('Health insurance card');
  assert.equal(await row(page, 'Health insurance card').locator('.tick').getAttribute('aria-checked'), 'true', 'ticked, and still there');
  assert.match(await docs.locator('.count').innerText(), /5\/5/);
  assert.equal(await top('Underwear'), next, 'nothing moved yet');
  await until(async () => /All 5 packed/.test(await docs.innerText()), 'the bag to fold', 3000);
  assert.ok(Math.abs((await top('Underwear')) - next) <= 2, `the next bag stayed put (${next} → ${await top('Underwear')})`);
  // Changing your mind in that moment: the bag waits for the last tap.
  for (const n of ['Toothbrush', 'Hairbrush or comb', 'Nail clippers', 'Lip balm', 'Glasses or contacts', 'Prescriptions']) await tickRow(page, n);
  await row(page, 'Pain reliever').evaluate(el => el.scrollIntoView({ block: 'center' }));
  await tap('Pain reliever');
  await wait(300);
  await tap('Pain reliever');
  await wait(800);
  await tap('Pain reliever');
  await wait(400);
  assert.equal(await row(page, 'Pain reliever').locator('.tick').getAttribute('aria-checked'), 'true');
  assert.doesNotMatch(await bag('Toiletries bag').innerText(), /All 9 packed/, 'still open after the first tap’s moment');
  await until(async () => /All 9 packed/.test(await bag('Toiletries bag').innerText()), 'the bag to fold');
  // From the keyboard, the bag's fold button takes the focus once it folds.
  for (const n of ['Phone charger', 'Headphones', 'Laptop and charger', 'Watch charger', 'Power bank']) await tickRow(page, n);
  await row(page, 'Car charger').locator('.tick').focus();
  await page.keyboard.press('Space');
  assert.equal(await page.evaluate(() => document.activeElement.closest('li')?.querySelector('.name').textContent), 'Car charger');
  await until(async () => /All 6 packed/.test(await bag('Electronics').innerText()), 'the bag to fold');
  assert.match(await page.evaluate(() => document.activeElement.textContent), /All 6 packed/, 'focus on the folded bag');
  // Everything packed: said once, when it happens.
  const toasts = () => page.evaluate(() => window.toasts);
  await page.evaluate(() => {
    window.toasts = [];
    const el = document.getElementById('toast');
    new MutationObserver(() => { if (!el.hidden) window.toasts.push(el.firstChild?.textContent); }).observe(el, { childList: true, attributes: true });
  });
  const allBut = (mode, name) => page.evaluate(([mode, name]) => {
    const { store, M, R, render } = window.carryOn, t = Object.values(store.doc.trips)[0];
    const keys = R.plan(store.doc, t, mode).groups.concat(R.plan(store.doc, t, mode).tasks).flatMap(g => g.rows).filter(r => r.name !== name).map(r => r.key);
    store.apply(d => M.markAll(d, t.id, keys, 1));
    render();
  }, [mode, name]);
  await allBut('go', 'Shoes');
  assert.deepEqual(await toasts(), []);
  await tickRow(page, 'Shoes');
  assert.deepEqual(await toasts(), ['Everything for Chicago is packed.']);
  assert.equal(await page.locator('.progress p.all').innerText(), 'All packed');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await wait(1500);
  assert.deepEqual(await toasts(), ['Everything for Chicago is packed.'], 'just the once');
  await page.click('text=Coming home');
  await drawn(page);
  await allBut('back', 'Shoes');
  await tickRow(page, 'Shoes');
  assert.deepEqual((await toasts()).slice(1), ['All back in the bags. Safe trip home.']);
  assert.match(await page.locator('.progress p.all').innerText(), /All back in the bags/);
  // Not when the trip opens already packed.
  await page.reload();
  await page.waitForSelector('.pass h1');
  await wait(300);
  assert.equal(await page.locator('#toast').isHidden(), true);
  await ctx.close();
}

// ================= A trip's switches show at once =================
// Going or Coming home, Hide done, Left off's Show and Hide and a choice in What this trip calls for show what they did
// at once, and the trip is drawn again just after (app.js drawAfterPaint), as a tick is: on a slow phone with a long
// list, drawing the trip takes most of a second, and the tap showed only when that was done.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  // Clicked in the page and read straight away, before anything else runs: the control has changed, the list hasn't.
  const atOnce = sel => page.evaluate(sel => {
    const b = document.querySelector(sel), list = document.querySelector('main .trip-list');
    b.click();
    return { pressed: b.getAttribute('aria-pressed'), expanded: b.getAttribute('aria-expanded'), checked: b.checked, words: b.textContent, kept: b.isConnected, list: list.isConnected };
  }, sel);
  let now = await atOnce('[data-key="mode:back"]');
  assert.deepEqual([now.pressed, now.kept, now.list], ['true', true, true], 'Coming home shows pressed, before the trip is drawn again');
  await drawn(page);
  assert.equal(await page.locator('main .bag h2').first().innerText(), 'LEAVING THE HOTEL', 'and just after, the trip coming home');
  assert.equal(await page.locator('[data-key="mode:go"]').getAttribute('aria-pressed'), 'false');
  now = await atOnce('[data-key="mode:go"]');
  assert.deepEqual([now.pressed, now.kept, now.list], ['true', true, true], 'Going, the same');
  await drawn(page);
  assert.notEqual(await page.locator('main .bag h2').first().innerText(), 'LEAVING THE HOTEL');
  now = await atOnce('main .switch input');
  assert.deepEqual([now.checked, now.kept, now.list], [true, true, true], 'Hide done shows on');
  await drawn(page);
  assert.equal(await page.evaluate(() => window.carryOn.store.hide), true);
  assert.equal(await page.locator('main .switch input').isChecked(), true);
  await page.locator('main .switch input').uncheck();
  await drawn(page);
  now = await atOnce('main .left-head');
  assert.deepEqual([now.expanded, now.words.endsWith('Hide'), now.kept, now.list], ['true', true, true, true], 'Left off shows open');
  await drawn(page);
  assert.ok(await page.locator('main .left .rows .left-row').count() > 0, 'and its list just after');
  now = await atOnce('main .left-head');
  assert.deepEqual([now.expanded, now.words.endsWith('Show'), now.kept, now.list], ['false', true, true, true], 'and closed again');
  await drawn(page);
  assert.equal(await page.locator('main .left .rows').count(), 0);
  // What this trip calls for: the sheet shows the choice at once, and the trip under it is drawn just after.
  await page.click('[data-key="conds"]');
  await until(() => sheetOpen(page), 'the sheet');
  const cond = await page.evaluate(() => {
    const list = document.querySelector('main .trip-list');
    document.querySelector('#sheet [data-key="cond:hot:on"]').click();
    return [document.querySelector('#sheet [data-key="cond:hot:on"]').getAttribute('aria-pressed'), list.isConnected];
  });
  assert.deepEqual(cond, ['true', true], 'Yes for Hot shows at once, before the trip under the sheet is drawn again');
  await drawn(page);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'cond:hot:on', 'the focus stays on it');
  assert.ok(await page.locator('main .needs .chip', { has: page.locator('b', { hasText: /^Hot$/ }) }).count(), 'the trip calls for Hot just after');
  await closeSheet(page);
  await ctx.close();
}

// ================= A double tap on a button that asks for a second tap =================
// Erase everything, Delete this trip, and a bag's or an occasion's Delete ask for a second tap. A quick double tap,
// or a double-click, is the first tap alone: the second counts only once the words have changed.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  const id = await page.evaluate(() => location.hash.split('/')[2]);
  await page.click('.crumb');
  await planTrip(page, { where: 'Lisb', from: 9, to: 12 });
  const count = () => page.evaluate(() => { const { store, M } = window.carryOn; return { trips: M.trips(store.doc).length, things: M.items(store.doc).length, saved: !!localStorage.getItem('carry-on') }; });
  const before = await count();
  assert.equal(before.trips, 2);
  // A double-click on Delete this trip, on a computer.
  await page.goto(base + '#/edit/' + id);
  await page.waitForSelector('.danger-zone .btn');
  await page.locator('.danger-zone .btn').dblclick();
  await wait(300);
  assert.deepEqual(await count(), before, 'a double-click on Delete this trip deletes nothing');
  assert.equal(await page.locator('.danger-zone .btn').innerText(), 'Tap again to delete it');
  assert.equal(await page.evaluate(() => location.hash), '#/edit/' + id);
  // Two quick taps on Erase everything, on a phone.
  await page.goto(base + '#/settings');
  const erase = page.locator('.danger-zone .btn');
  await erase.scrollIntoViewIfNeeded();
  const [x, y] = await middle(erase);
  await touchTap(page, x, y);
  await wait(150);
  await touchTap(page, x, y);
  await wait(300);
  assert.deepEqual(await count(), before, 'two quick taps on Erase erase nothing');
  assert.equal(await erase.innerText(), 'Tap again to erase it all');
  assert.doesNotMatch(await page.locator('#toast').textContent(), /Erased/);
  // A third tap, once the words have been read, erases.
  await wait(400);
  await touchTap(page, x, y);
  await until(async () => (await page.locator('#toast span').innerText()) === 'Erased. Carry On starts fresh on this device.', 'the toast');
  assert.deepEqual(await count(), { trips: 0, things: 0, saved: false });
  await ctx.close();
}

// ================= A quick second tap after the sheet or the screen changes =================
// A tap on a sheet's button closes the sheet, and one that changes the screen draws the new one, at once: the second
// tap of a quick double tap would land on whatever is there now (the row under the button, a button in the sheet a ⋯
// just opened, a chip on the new trip) and do that too, unsaid. It goes nowhere, and a tap a moment later is taken.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  const trips = () => page.evaluate(() => window.carryOn.M.trips(window.carryOn.store.doc).length);
  // Make my list tapped twice: one trip, and nothing on it opened.
  await page.click('text=Plan a trip');
  await page.fill('#where', 'Lisb');
  await page.locator('.results button').first().click();
  await page.fill('#start', await day(page, 3));
  await page.fill('#end', await day(page, 7));
  const make = page.locator('.btn.primary.big', { hasText: 'Make my list' });
  await make.scrollIntoViewIfNeeded();
  let [x, y] = await middle(make);
  await touchTap(page, x, y);
  await wait(120);
  await touchTap(page, x, y);
  await page.waitForSelector('.pass h1');
  await wait(400);
  assert.equal(await sheetOpen(page), false, 'Make my list tapped twice opens nothing on the new trip');
  assert.equal(await trips(), 1);
  const marks = () => page.evaluate(() => { const t = window.carryOn.M.trips(window.carryOn.store.doc)[0]; return Object.fromEntries(Object.entries(t.marks || {}).map(([k, m]) => [k, m.v])); });
  const idOf = name => page.evaluate(n => Object.values(window.carryOn.store.doc.items).find(x => x.name === n).id, name);
  // Leave it off this trip tapped twice: off, and nothing that's there once the sheet has gone is ticked.
  await row(page, 'Watch charger').evaluate(el => el.scrollIntoView({ block: 'center' }));
  await more(page, 'Watch charger');
  await wait(500);
  [x, y] = await middle(page.locator('#sheet .btn', { hasText: 'Leave it off this trip' }));
  let before = await marks();
  await touchTap(page, x, y);
  await wait(150);
  await touchTap(page, x, y);
  await wait(400);
  assert.deepEqual(await marks(), { ...before, ['x:' + await idOf('Watch charger')]: 'skip' }, 'off this trip, and nothing ticked');
  assert.equal(await page.locator('#toast span').innerText(), 'Watch charger is off this trip.');
  // A double tap on a ⋯ at the height of the sheet's first button: the sheet opens, and nothing in it is pressed.
  await more(page, 'Headphones');
  const firstY = (await middle(page.locator('#sheet .stack .btn').first()))[1];
  await closeSheet(page);
  const dots = row(page, 'Headphones').locator('.more');
  await page.evaluate(dy => window.scrollBy(0, dy), (await middle(dots))[1] - firstY);
  [x, y] = await middle(dots);
  assert.ok(Math.abs(y - firstY) < 4, `the ⋯ at the height of the sheet's first button (${y}, ${firstY})`);
  before = await marks();
  await touchTap(page, x, y);
  await wait(150);
  await touchTap(page, x, y);
  await wait(400);
  assert.equal(await sheetOpen(page), true, 'the sheet opens');
  assert.equal(await page.locator('#sheetTitle').textContent(), 'Headphones');
  assert.deepEqual(await marks(), before, 'and nothing in it is pressed');
  // A tap a moment after a sheet closes, at the same spot, is taken: the row there is ticked.
  [x, y] = await middle(page.locator('#sheet .btn', { hasText: 'Leave it off this trip' }));
  await touchTap(page, x, y);
  await wait(450);
  const under = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.tick')?.dataset.key || '', [x, y]);
  assert.match(under, /^p:/, 'a tick where the button was');
  await wait(50);
  await touchTap(page, x, y);
  await drawn(page);
  assert.equal((await marks())[under], 1, 'a tap 500 ms after the sheet closed ticks it');
  // Quick taps that leave the sheet and the screen as they were are all taken: a tick tapped twice is unticked again,
  // and an occasion tapped twice in What this trip calls for is as it was.
  await wait(1300); // the list closes up around the tick a moment after it
  const brush = 'p:' + await idOf('Toothbrush'), tick = row(page, 'Toothbrush').locator('.tick');
  assert.equal((await marks())[brush], undefined);
  await tick.evaluate(el => el.scrollIntoView({ block: 'center' }));
  [x, y] = await middle(tick);
  await touchTap(page, x - 100, y);
  await wait(150);
  await touchTap(page, x - 100, y);
  await drawn(page);
  assert.equal((await marks())[brush], 0, 'a tick tapped twice: ticked, then unticked');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('.needs .chip', { has: page.locator('b', { hasText: /^Flying$/ }) }).click();
  await until(() => sheetOpen(page), 'What this trip calls for');
  await wait(400);
  const work = page.locator('#sheet [data-key="tag:work"]');
  [x, y] = await middle(work);
  await touchTap(page, x, y);
  await wait(150);
  await touchTap(page, x, y);
  await wait(300);
  assert.equal(await work.getAttribute('aria-pressed'), 'false', 'an occasion tapped twice: on, then off');
  assert.equal(await page.evaluate(() => window.carryOn.M.trips(window.carryOn.store.doc)[0].set?.work?.v ?? null), null);
  await closeSheet(page);
  // On a slow phone with a long list, drawing the trip after the first tap holds the second one back, often past the
  // moment: it still counts by when the finger came down. Here the page is kept busy for 600 ms after the first tap,
  // and the second comes 120 ms after it, sent without waiting for the page, as a finger's is.
  page.cdp ||= await ctx.newCDPSession(page);
  const tapNow = (x, y) => [page.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }), page.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })];
  await row(page, 'Laptop and charger').evaluate(el => el.scrollIntoView({ block: 'center' }));
  await more(page, 'Laptop and charger');
  await wait(500);
  [x, y] = await middle(page.locator('#sheet .btn', { hasText: 'Leave it off this trip' }));
  before = await marks();
  await page.evaluate(() => document.addEventListener('click', () => { const t = performance.now(); while (performance.now() - t < 600); }, { once: true }));
  const first = tapNow(x, y);
  await wait(120);
  await Promise.all([...first, ...tapNow(x, y)]);
  await wait(400);
  assert.deepEqual(await marks(), { ...before, ['x:' + await idOf('Laptop and charger')]: 'skip' }, 'held back by a busy page, the second tap still goes nowhere');
  assert.equal(await sheetOpen(page), false, 'and opens nothing');
  // A packed bag's one line opens its rows where the finger is: a quick second tap goes nowhere, rather than unticking
  // the first thing in it.
  await page.evaluate(() => {
    const { store, M, R } = window.carryOn, t = M.trips(store.doc)[0];
    store.apply(d => M.markAll(d, t.id, R.plan(d, t, 'go').groups.find(g => g.bag.id === 's-liquids').rows.map(r => r.key), 1));
    window.carryOn.render();
  });
  const fold = page.locator('[data-key="fold:s-liquids"]');
  await fold.evaluate(el => el.scrollIntoView({ block: 'center' }));
  assert.match(await fold.innerText(), /^All \d+ packed · show$/);
  [x, y] = await middle(fold);
  before = await marks();
  await touchTap(page, x, y);
  await wait(150);
  await touchTap(page, x, y);
  await wait(400);
  assert.equal(await row(page, 'Toothpaste').count(), 1, 'a packed bag’s line tapped twice shows the bag');
  assert.deepEqual(await marks(), before, 'with nothing in it unticked');
  await ctx.close();
}

// ================= A tick says what's in its bag now =================
// A screen reader hears the tick on the checkbox itself; then, once, the bag's new count, or that the bag is all
// packed. The tick that finishes the whole trip says only that.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.evaluate(() => {
    window.said = [];
    for (const id of ['said', 'sheetSaid']) new MutationObserver(() => { const t = document.getElementById(id).textContent; if (t) window.said.push(t); }).observe(document.getElementById(id), { childList: true, characterData: true, subtree: true });
  });
  const heard = async () => { await wait(150); return page.evaluate(() => window.said.splice(0)); };
  await tickRow(page, 'Toothpaste');
  assert.deepEqual(await heard(), ['1 of 7 in the Liquids bag']);
  await tickRow(page, 'Toothpaste');
  assert.deepEqual(await heard(), ['0 of 7 in the Liquids bag'], 'unticked');
  const liquids = await page.locator('main .bag[data-bag="s-liquids"] .row .name').allInnerTexts();
  // A tenth of a second apart, as no one ticks faster: words said within 50 ms of the next tick give way to its own.
  for (const n of liquids.slice(0, -1)) { await tickRow(page, n); await wait(100); }
  assert.deepEqual(await heard(), liquids.slice(0, -1).map((_, i) => `${i + 1} of 7 in the Liquids bag`), 'one count a tick');
  await tickRow(page, liquids.at(-1));
  assert.deepEqual(await heard(), ['The Liquids bag is all packed.']);
  await tickRow(page, 'Phone charger');
  assert.deepEqual(await heard(), ['1 of 6 in Electronics'], 'a bag by its name');
  const job = (await page.locator('main .bag[data-bag="s-leave"] .row .name').allInnerTexts())[0];
  await tickRow(page, job);
  assert.deepEqual(await heard(), ['Leaving the house: 1 of 6 done']);
  await page.click('text=Coming home');
  await drawn(page);
  await page.waitForSelector('.seg.mode [aria-pressed="true"]:has-text("Coming home")');
  await heard();
  await tickRow(page, 'Toothpaste');
  assert.deepEqual(await heard(), ['1 of 7 back in the Liquids bag'], 'coming home');
  await page.click('text=Going');
  await drawn(page);
  // Everything but one thing packed; its tick finishes the trip, which is all that's said.
  await page.evaluate(() => {
    const { store, M, R, render } = window.carryOn, t = Object.values(store.doc.trips)[0], p = R.plan(store.doc, t, 'go');
    const keys = [...p.groups, ...(p.last ? [p.last] : []), ...p.tasks].flatMap(g => g.rows).filter(r => r.name !== 'Shoes').map(r => r.key);
    store.apply(d => M.markAll(d, t.id, keys, 1));
    render();
  });
  await heard();
  await tickRow(page, 'Shoes');
  assert.deepEqual(await heard(), ['Everything for Lisbon is packed.'], 'the trip, and nothing else');
  await ctx.close();
}

// ================= Jump to a bag =================
// Under the progress line, a chip for each bag and list of jobs, with how much of it is done, goes straight to it.
// My list has the same row, icons alone.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  // Its forecast in first: some sun there (UV 4) brings the sunscreen.
  await page.waitForSelector('.wx-days:not(.wait) li');
  const chips = page.locator('main .jump .chip');
  const bar = await page.locator('.bar').evaluate(el => el.offsetHeight);
  const atTop = name => until(async () => Math.abs((await page.locator('main .bag', { has: page.locator('h2', { hasText: new RegExp(`^${name}$`, 'i') }) }).boundingBox()).y - bar - 8) <= 1, `${name} under the top bar`);
  assert.deepEqual(await chips.evaluateAll(cs => cs.map(c => c.getAttribute('aria-label'))), ['Liquids bag, 0 of 7 packed', 'Toiletries bag, 0 of 9 packed', 'Electronics, 0 of 6 packed', 'Documents and money, 0 of 5 packed', 'Clothes, 0 of 8 packed', 'Day bag, 0 of 4 packed', 'Leaving the house, 0 of 6 done']);
  assert.equal(await chips.first().textContent(), '🧴0/7');
  assert.equal(await page.locator('main .jump').evaluate(el => el.previousElementSibling.className), 'progress', 'under the progress line');
  await chips.filter({ hasText: '👕' }).click();
  await atTop('Clothes');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Clothes', 'the focus on its name');
  await tickRow(page, 'Belt');
  assert.equal(await chips.filter({ hasText: '👕' }).getAttribute('aria-label'), 'Clothes, 1 of 8 packed');
  // A bag all packed is ticked.
  await page.locator('.bag', { hasText: 'Electronics' }).locator('.bag-head .icon-btn').click();
  await page.click('text=It’s all packed already');
  const electronics = chips.filter({ hasText: '🔌' });
  assert.equal(await electronics.textContent(), '🔌6/6');
  assert.equal(await electronics.locator('svg').count(), 1, 'with a check');
  await fits(page, 'the trip with its bag chips');
  // Scrolled sideways, the row stays where it was when the trip is drawn again (a forecast landing, a sync, Hide done),
  // and another trip's row starts at its first chip.
  const jumpRow = page.locator('main .jump ul'), x = () => jumpRow.evaluate(el => el.scrollLeft);
  await jumpRow.evaluate(el => { el.scrollLeft = 150; });
  await drawn(page);
  await page.evaluate(() => window.carryOn.render());
  assert.equal(await x(), 150, 'the row where it was, drawn again');
  await page.locator('main .switch input').check();
  await drawn(page);
  assert.equal(await x(), 150, 'and after Hide done');
  await page.locator('main .switch input').uncheck();
  await drawn(page);
  const chicago = page.url();
  const tokyo = await page.evaluate(() => {
    const { store, M, D } = window.carryOn, id = M.newId('t');
    store.apply(d => M.putTrip(d, { id, name: 'Tokyo', place: null, start: D.add(D.today(), 9), end: D.add(D.today(), 12), travel: 'fly' }));
    return id;
  });
  await page.goto(base + '#/trip/' + tokyo);
  await page.waitForSelector('.pass h1:has-text("Tokyo")');
  assert.equal(await x(), 0, 'another trip’s row starts at its first chip');
  await page.goto(chicago);
  await page.waitForSelector('.pass h1:has-text("Chicago")');
  assert.equal(await x(), 150, 'back to the first trip, its row where it was');
  // Coming home, in the order the bags come: the hotel checklist first.
  await page.click('text=Coming home');
  await drawn(page);
  assert.match(await chips.first().getAttribute('aria-label'), /^Leaving the hotel, 0 of 5 done$/);
  // My list: icons alone, named for a screen reader.
  await page.goto(base + '#/list');
  await page.waitForSelector('.bag.edit');
  assert.deepEqual(await chips.evaluateAll(cs => cs.map(c => [c.textContent, c.getAttribute('aria-label')])).then(x => x.slice(-3)), [['💼', 'Work bag'], ['🏠', 'Leaving the house'], ['🏨', 'Leaving the hotel']]);
  await chips.last().click();
  await atTop('Leaving the hotel');
  await fits(page, 'My list with its bag chips');
  // Adding a thing in My list leaves the row where it was too.
  const listX = await jumpRow.evaluate(el => { el.scrollLeft = 60; return el.scrollLeft; });
  assert.ok(listX > 0, 'My list’s row scrolls sideways');
  await drawn(page);
  await page.locator('.bag.edit[data-bag="s-liquids"] .add-row input').fill('Hand cream');
  await page.keyboard.press('Enter');
  await page.locator('.bag.edit[data-bag="s-liquids"] .name', { hasText: 'Hand cream' }).waitFor();
  assert.equal(await x(), listX, 'My list’s row where it was after Add');
  await ctx.close();
}

// ================= Keep the row of bags in reach on a long list =================
// Once the row of bag icons has gone up under the top bar, a little scrolling up brings it back, held there, and
// scrolling down takes it away again; a tap on a bag there jumps to it, just below the row, which stays. The page's
// own scrolling (a jump, the list holding still after a tick, a redraw) leaves it as it was, and nothing on the page
// moves as it comes and goes.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  await page.waitForSelector('.wx-days:not(.wait) li');
  const nav = page.locator('main .jump');
  const bar = await page.locator('.bar').evaluate(el => el.offsetHeight);
  const state = () => nav.evaluate(el => ['stuck', 'tucked'].filter(c => el.classList.contains(c)).join(' ') || 'in place');
  // What a tap just under the top bar lands on: a chip in the row, or the list.
  const under = () => page.evaluate(b => (document.elementFromPoint(100, b + 20)?.closest('.jump') ? 'the row' : 'the list'), bar);
  const scroll = async dy => { await page.evaluate(dy => window.scrollBy(0, dy), dy); await drawn(page); await wait(260); };
  const layout = () => page.evaluate(() => [document.documentElement.scrollHeight, ...[...document.querySelectorAll('main .bag')].map(b => b.offsetTop)].join());
  const bagTop = name => page.locator('main .bag', { has: page.locator('h2', { hasText: new RegExp(`^${name}$`, 'i') }) }).evaluate(el => Math.round(el.getBoundingClientRect().top));
  assert.equal(await state(), 'in place');
  const before = await layout();
  // Packing down the list, it goes; a little scrolling up brings it back under the top bar.
  await scroll(1400);
  assert.equal(await state(), 'stuck tucked');
  assert.equal(await under(), 'the list', 'scrolling down, the row is away');
  await scroll(-6);
  assert.equal(await state(), 'stuck tucked', 'not for a nudge');
  await scroll(-30);
  assert.equal(await state(), 'stuck');
  assert.equal(await under(), 'the row', 'scrolling up, the row is back');
  assert.equal(Math.round(await nav.evaluate(el => el.getBoundingClientRect().top)), bar, 'just under the top bar');
  assert.equal(await layout(), before, 'nothing on the page moved');
  // Drawn again (a forecast landing, a sync), it stays as it was, with no moment drawn otherwise.
  assert.equal(await page.evaluate(() => { window.carryOn.render(); return document.querySelector('main .jump').className; }), 'jump pin stuck');
  // A tick, and the list holding still, leave it there.
  const rowName = await page.evaluate(b => [...document.querySelectorAll('main li.row .name')].find(n => n.getBoundingClientRect().top > b + 120 && n.getBoundingClientRect().bottom < innerHeight - 100).textContent.replace(/ ×\d+$/, ''), bar);
  const rowAt = () => row(page, rowName).evaluate(el => Math.round(el.getBoundingClientRect().top));
  const was = await rowAt();
  await tickRow(page, rowName);
  await wait(1400);
  assert.equal(await state(), 'stuck', 'still there after a tick');
  assert.equal(await rowAt(), was, 'the ticked row where it was');
  // A tap on a bag there: the bag just below the row, which stays.
  const navH = await nav.evaluate(el => el.offsetHeight);
  await nav.locator('.chip', { hasText: '🔌' }).click();
  await until(async () => Math.abs(await bagTop('Electronics') - bar - navH - 8) <= 1, 'Electronics just below the row');
  await wait(200);
  assert.equal(await state(), 'stuck', 'the row stays after a jump from it');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Electronics', 'the focus on its name');
  await scroll(60);
  assert.equal(await state(), 'stuck tucked');
  // Away, a chip with the focus (Tab, say) brings it back.
  await nav.locator('.chip').first().focus();
  await wait(260);
  assert.equal(await nav.locator('ul').evaluate(el => getComputedStyle(el).opacity), '1', 'focused, it shows');
  await page.evaluate(() => document.activeElement.blur());
  // From the row in its own place, a jump leaves it away, the bag just under the top bar.
  await page.evaluate(() => window.scrollTo(0, 0));
  await drawn(page);
  await nav.locator('.chip', { hasText: '👕' }).click();
  await until(async () => Math.abs(await bagTop('Clothes') - bar - 8) <= 1, 'Clothes under the top bar');
  await wait(200);
  assert.equal(await state(), 'stuck tucked');
  await fits(page, 'the trip with its row held');
  await ctx.close();
}

// ================= Bags that share a picture say their names in the row =================
// Pasted bags called Carry-on and Suitcase both get the suitcase: in the row of bags, each has its name beside it. A
// bag called Car gets the car, in the row and the icon picker.
{
  const { ctx, page } = await phone();
  await page.click('text=Paste my own list');
  await page.fill('.sheet textarea', 'Carry-on:\n- Laptop\n- Book\nSuitcase:\n- Shirts\nCar:\n- Snacks\n- Water\nToiletries:\n- Toothbrush');
  await page.click('.sheet .btn.primary');
  await until(async () => (await page.locator('#sheetTitle').innerText()) !== 'PASTE A LIST', 'the list offer');
  await page.click('text=Use this list');
  await page.waitForSelector('.bag.edit');
  const chips = page.locator('main .jump .chip');
  assert.deepEqual(await chips.allTextContents(), ['🧳Carry-on', '🧳Suitcase', '🚗', '🪥']);
  assert.deepEqual(await chips.evaluateAll(cs => cs.map(c => c.getAttribute('aria-label'))), ['Carry-on', 'Suitcase', 'Car', 'Toiletries']);
  await page.locator('.bag.edit', { has: page.locator('h2', { hasText: /^Car$/i }) }).locator('.bag-head .btn').click();
  await until(() => sheetOpen(page), 'the bag editor');
  assert.equal(await page.locator('#sheet .icon-pick button[aria-pressed="true"]').innerText(), '🚗');
  await closeSheet(page);
  await page.click('.crumb');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  assert.deepEqual(await chips.allTextContents(), ['🧳Carry-on0/2', '🧳Suitcase0/1', '🚗0/2', '🪥0/1']);
  // A long name is cut short, and the row still fits the screen.
  await page.evaluate(() => { const { store, M, render } = window.carryOn; const b = M.bags(store.doc).find(x => x.name === 'Suitcase'); store.apply(d => M.putBag(d, { id: b.id, name: 'Big checked suitcase for the hold' })); render(); });
  const name = page.locator('main .jump .jump-name').nth(1);
  assert.ok(await name.evaluate(el => el.scrollWidth > el.clientWidth && el.clientWidth < 120), 'cut short');
  await fits(page, 'the row with names');
  await ctx.close();
}

// ================= A trip opens at its list once packing has started =================
// With nothing ticked a trip opens at its top. With anything ticked, going or coming home, it opens with the Going /
// Coming home switch just under the top bar. Left earlier in the same visit, it opens where it was.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  const trip = page.url(), bar = await page.locator('.bar').evaluate(el => el.offsetHeight);
  const reopen = async () => { await page.goto(base); await page.reload(); await page.locator('.tag-card').first().click(); await page.waitForSelector('.pass h1'); };
  const switchAt = async () => Math.round((await page.locator('.seg.mode').boundingBox()).y);
  await reopen();
  assert.equal(await page.evaluate(() => scrollY), 0, 'nothing ticked: at the top');
  await tickRow(page, 'Belt');
  await reopen();
  assert.ok(Math.abs(await switchAt() - bar - 8) <= 1, `something ticked: the switch under the top bar (${await switchAt()}, bar ${bar})`);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H1', 'the focus on the trip’s name, as on any screen');
  // Where it was left this visit.
  await page.evaluate(() => new Promise(r => { window.scrollTo(0, 1500); requestAnimationFrame(() => requestAnimationFrame(r)); })); // and its scroll event
  await page.goBack();
  await page.waitForSelector('.tag-card');
  await page.locator('.tag-card').first().click();
  await page.waitForSelector('.pass h1');
  assert.equal(await page.evaluate(() => Math.round(scrollY)), 1500, 'where it was left');
  // Ticked only coming home counts too.
  await page.evaluate(() => { const { store, M } = window.carryOn, t = Object.values(store.doc.trips)[0]; store.apply(d => M.mark(M.mark(d, t.id, 'p:s-clothes-belt', 0), t.id, 'r:s-clothes-belt', 1)); });
  await reopen();
  assert.ok(Math.abs(await switchAt() - bar - 8) <= 1, 'ticked coming home: at the list');
  assert.equal(page.url(), trip);
  await ctx.close();
}

// ================= The screen stays on while packing =================
// Each tick keeps the screen on until three minutes after the last one, or until the trip is left; back within those
// minutes from another app, it asks again. The browser's wake lock is a stand-in here, and the clock is the test's.
{
  const { ctx, page } = await phone();
  await ctx.addInitScript(() => {
    window.wake = [];
    const lock = () => {
      const l = new EventTarget();
      l.released = false;
      l.release = async () => { if (l.released) return; l.released = true; window.wake.push('release'); l.dispatchEvent(new Event('release')); };
      window.held = l;
      return l;
    };
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async type => { window.wake.push(type); return lock(); } } });
  });
  await page.clock.install();
  await page.reload();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  const wake = () => page.evaluate(() => window.wake.splice(0));
  const tick = name => tickRow(page, name);
  const away = hidden => page.evaluate(hidden => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    if (hidden) window.held?.release(); // the browser lets go of it while the page is hidden
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  assert.deepEqual(await wake(), [], 'not just for opening the trip');
  await tick('Belt');
  assert.deepEqual(await wake(), ['screen'], 'a tick keeps the screen on');
  await page.clock.fastForward('02:00');
  await tick('Shoes');
  await page.clock.fastForward('02:30');
  assert.deepEqual(await wake(), [], 'held, three minutes after the last tick');
  await page.clock.fastForward('00:31');
  assert.deepEqual(await wake(), ['release'], 'then let go');
  await tick('Pajamas');
  assert.deepEqual(await wake(), ['screen']);
  await away(true);
  await page.clock.fastForward('01:00');
  await away(false);
  assert.deepEqual(await wake(), ['release', 'screen'], 'back within the three minutes: asked again');
  await away(true);
  await page.clock.fastForward('03:00');
  await away(false);
  assert.deepEqual(await wake(), ['release'], 'back after them: not');
  await tick('Pajamas');
  assert.deepEqual(await wake(), ['screen']);
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  assert.deepEqual(await wake(), ['release'], 'leaving the trip lets go');
  await ctx.close();
}

// ================= Everything packed: one line =================
// Once the moment after the last tick has passed, the bags fold into one line, and Hide done goes. Tapping the line
// shows the bags; unticking something opens them, and the next time it's all packed they fold again.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  const allBut = (mode, name, v = 1) => page.evaluate(([mode, name, v]) => {
    const { store, M, R, render } = window.carryOn, t = Object.values(store.doc.trips)[0], p = R.plan(store.doc, t, mode);
    store.apply(d => M.markAll(d, t.id, p.groups.concat(p.tasks).flatMap(g => g.rows).filter(r => r.name !== name).map(r => r.key), v));
    render();
  }, [mode, name, v]);
  const line = page.locator('main .all-bags'), stamp = page.locator('.pass .stamp');
  await allBut('go', 'Shoes');
  assert.equal(await line.count(), 0);
  assert.equal(await page.locator('main .switch').count(), 1);
  assert.equal(await stamp.count(), 0, 'not packed yet: no stamp');
  await tickRow(page, 'Shoes');
  // A rubber stamp across the boarding pass, which a screen reader skips: "All packed" says it.
  assert.equal(await stamp.innerText(), 'PACKED');
  assert.equal(await stamp.getAttribute('aria-hidden'), 'true');
  const total = +(await page.locator('main .count .sr-only').allTextContents()).reduce((n, x) => n + +x.match(/of (\d+)/)[1], 0);
  assert.equal(await row(page, 'Shoes').count(), 1, 'the last tick shows where it was tapped');
  assert.equal(await page.locator('main .switch').count(), 0, 'nothing left to hide');
  await until(async () => (await line.count()) === 1, 'the one line');
  assert.equal(await line.innerText(), `All ${total} packed · show the bags`);
  assert.equal(await page.locator('main .bag').count(), 0, 'no bags under it');
  assert.equal(await page.locator('main .add-extra').count(), 1, 'Add something stays');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'all-bags', 'the focus on the line');
  await line.click();
  await drawn(page);
  assert.equal(await line.count(), 0);
  assert.match(await page.locator('main .bag').first().innerText(), /All \d+ packed · show/, 'the bags, folded as before');
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('main .bag [data-key]')), true, 'the focus on the first bag');
  await page.reload();
  await page.waitForSelector('.pass h1');
  assert.equal(await line.count(), 0, 'shown, they stay shown');
  // Something unticked: the bags and Hide done are back, and packed again, it's one line again.
  await page.evaluate(() => { const { store, M, render } = window.carryOn, t = Object.values(store.doc.trips)[0]; store.apply(d => M.mark(d, t.id, Object.keys(t.marks).find(k => k.startsWith('p:')), 0)); render(); });
  assert.equal(await page.locator('main .switch').count(), 1);
  assert.ok(await page.locator('main .bag').count() > 1);
  assert.equal(await stamp.count(), 0, 'no stamp once something is unticked');
  await allBut('go', '');
  assert.equal(await line.count(), 1, 'one line again');
  // With Hide done on, the bags shown from the line still show what's in them, with no switch to turn it off.
  await page.evaluate(() => { window.carryOn.store.hide = true; window.carryOn.render(); });
  await line.click();
  await drawn(page);
  const clothes = page.locator('main .bag', { has: page.locator('h2', { hasText: 'Clothes' }) });
  await clothes.locator('.bag-done').click();
  await drawn(page);
  assert.ok(await clothes.locator('li.row.done').count() > 1, 'Hide done hides nothing while it’s all packed');
  await clothes.locator('li.row.done .tick').first().click();
  await drawn(page);
  assert.equal(await page.locator('main .switch').count(), 1, 'unticked, Hide done is back');
  // The rest stay for the moment, as after a tick, and then the list closes up around the row unticked.
  assert.ok(await clothes.locator('li.row.done').count() > 1, 'for the moment, the rest stay');
  const at = await clothes.locator('li.row:not(.done)').evaluate(el => el.getBoundingClientRect().top);
  await until(async () => !(await clothes.locator('li.row.done').count()), 'the list to close up');
  assert.ok(Math.abs(await clothes.locator('li.row:not(.done)').evaluate(el => el.getBoundingClientRect().top) - at) <= 1, 'the row unticked stays where it was');
  await page.evaluate(() => { window.carryOn.store.hide = false; });
  await allBut('go', '');
  // The luggage tag is stamped too.
  await page.click('.crumb');
  assert.equal(await page.locator('.tag-card .stamp').innerText(), 'PACKED');
  await page.goBack();
  await page.waitForSelector('.pass h1');
  // Coming home too.
  await page.click('text=Coming home');
  await drawn(page);
  await allBut('back', '');
  assert.equal(await line.innerText(), 'All back in the bags · show');
  assert.equal(await stamp.innerText(), 'HOME');
  await line.click();
  await drawn(page);
  assert.equal(await page.locator('main .bag h2').first().innerText(), 'LEAVING THE HOTEL');
  await fits(page, 'the trip, all packed');
  await ctx.close();
}

// ================= The moment it's all packed is seen =================
// The last tick is often a house job at the foot of the list, far below the boarding pass. The check by "All packed"
// pops as the bags fold into their one line, which is where the screen goes, and the PACKED stamp thumps down the
// first time it's on the screen, once. Back on Trips, the luggage tag's stamp thumps, once.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.waitForSelector('.wx-days:not(.wait) li');
  const last = 'Lock the windows and doors';
  await page.evaluate(last => {
    const { store, M, R, render } = window.carryOn, t = Object.values(store.doc.trips)[0], p = R.plan(store.doc, t, 'go');
    store.apply(d => M.markAll(d, t.id, p.groups.concat(p.tasks).flatMap(g => g.rows).filter(r => r.name !== last).map(r => r.key), 1));
    render();
  }, last);
  const count = sel => page.locator(sel).count();
  // Two frames after a change, how many are thumping: the stamp is watched, and thumps once it's seen.
  const thumpsAfter = fn => page.evaluate(fn => new Promise(r => { eval(fn)(); requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(document.querySelectorAll('.stamp.thump').length)))); }), fn.toString());
  await tickRow(page, last);
  assert.equal(await count('.stamp.thump'), 0, 'off the screen as the last job is ticked: no thump yet');
  assert.equal(await count('.progress p.all.just'), 0, 'nor the check, while the job just ticked holds still');
  await wait(1500);
  assert.equal(await count('.progress p.all.just'), 1, 'the check pops as the bags fold');
  assert.equal(await count('.all-bags.just'), 1, 'and on the one line');
  assert.ok(await page.locator('.all-bags').evaluate(el => el.getBoundingClientRect().top < innerHeight), 'which is on the screen');
  assert.ok(await page.locator('.pass .stamp').evaluate(el => el.getBoundingClientRect().bottom < 0), 'the stamp still above the screen');
  assert.equal(await count('.stamp.thump'), 0, 'so it hasn’t thumped');
  assert.equal(await thumpsAfter(() => scrollTo(0, 0)), 1, 'scrolled up to it, it thumps');
  // Once: not on the next drawing, nor when it comes into view again.
  assert.equal(await thumpsAfter(() => window.carryOn.render()), 0, 'drawn again, it doesn’t thump again');
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  assert.equal(await thumpsAfter(() => scrollTo(0, 0)), 0, 'nor back in view');
  await page.locator('.all-bags').click();
  await drawn(page);
  assert.equal(await count('.thump, .just'), 0, 'showing the bags: nothing moves');
  // Trips: the tag's stamp thumps the first time, and not the next.
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  assert.equal(await count('.tag-card .stamp.thump'), 1, 'the luggage tag thumps');
  await page.click('.tag-card');
  await page.waitForSelector('.pass h1');
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  assert.equal(await count('.tag-card .stamp'), 1);
  assert.equal(await count('.tag-card .stamp.thump'), 0, 'only once');
  // Finished with the stamp on the screen, it thumps then.
  await page.click('.tag-card');
  await page.waitForSelector('.pass h1');
  const tick = v => window.carryOn.store.apply(d => { const t = Object.values(d.trips)[0]; return window.carryOn.M.mark(d, t.id, Object.keys(t.marks).find(k => k.startsWith('p:')), v); });
  await page.evaluate(`(${tick})(0); window.carryOn.render(); scrollTo(0, 0);`);
  assert.equal(await count('.pass .stamp'), 0);
  assert.equal(await thumpsAfter(`() => { (${tick})(1); window.carryOn.render(); }`), 1, 'on the screen as it finishes, it thumps at once');
  await ctx.close();
}

// ================= With Hide done on, what's packed can be found again =================
// A tick by mistake goes after the moment, as Hide done says, but the bag's foot says how many it hides and shows
// them on this device, to untick it; Hide packed folds them away again. A packed bag shown from its folded line shows
// what's in it too.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  await page.locator('.switch input').check();
  await drawn(page);
  const line = page.locator('main .bag[data-bag="s-toiletries"] .bag-done');
  await tickRow(page, 'Floss');
  assert.equal(await line.count(), 0, 'for the moment the tick stays, and nothing is hidden');
  await until(async () => !(await row(page, 'Floss').count()), 'the tick to go');
  assert.equal(await line.innerText(), '1 packed · show');
  await line.click();
  await drawn(page);
  assert.equal(await row(page, 'Floss').locator('.tick').getAttribute('aria-checked'), 'true', 'shown again');
  assert.equal(await line.innerText(), 'Hide packed');
  await tickRow(page, 'Floss');
  assert.equal(await row(page, 'Floss').locator('.tick').getAttribute('aria-checked'), 'false', 'unticked');
  assert.equal(await line.count(), 0, 'nothing packed in it, nothing to show or hide');
  // With nothing packed in it the showing is over: the next tick goes after the moment too, as Hide done says.
  await tickRow(page, 'Floss');
  await until(async () => !(await row(page, 'Floss').count()), 'the next tick to go too');
  assert.equal(await line.innerText(), '1 packed · show');
  // While they're showing, what's ticked stays; Hide packed folds it away, keeping the line where it was.
  await line.click();
  await drawn(page);
  await tickRow(page, 'Razor');
  await wait(1500);
  assert.equal(await row(page, 'Razor').count(), 1, 'showing, a tick stays');
  await line.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 40));
  const y = await line.evaluate(el => el.getBoundingClientRect().top);
  await line.click();
  await drawn(page);
  assert.equal(await row(page, 'Razor').count(), 0, 'Hide packed hides them');
  assert.equal(await line.innerText(), '2 packed · show');
  assert.ok(Math.abs(await line.evaluate(el => el.getBoundingClientRect().top) - y) <= 1, 'the line stays where it was');
  // This device's, like Hide done: nothing of it goes in the list or to Google Drive.
  await line.click();
  await drawn(page);
  assert.ok(await page.evaluate(() => /:done"/.test(localStorage.getItem('carry-on.device')) && !JSON.stringify(window.carryOn.store.doc).includes(':done')), 'kept on this device only');
  // A packed bag folded into its line shows what's in it, and something unticked there leaves the rest showing.
  const docs = page.locator('main .bag[data-bag="s-documents"]');
  await docs.locator('.bag-head .icon-btn').click();
  await page.click('#sheet >> text=It’s all packed already');
  await until(async () => /^All 5 packed · show$/.test(await docs.locator('.bag-done').innerText()), 'the bag to fold');
  await docs.locator('.bag-done').click();
  await drawn(page);
  assert.equal(await docs.locator('li.row.done').count(), 5, 'shown, its packed things show');
  await tickRow(page, 'Wallet');
  await wait(1500);
  assert.equal(await docs.locator('li.row.done').count(), 4, 'the rest stay');
  assert.equal(await docs.locator('.bag-done').innerText(), 'Hide packed');
  await fits(page, 'a trip with a bag’s packed things to show');
  await ctx.close();
}

// ================= Packing from the keyboard with Hide done on =================
// A ticked thing stays while the keyboard is on it, so the Tab after a tick goes on to the next thing however long the
// pause: a steady Space, then Tab past its ⋯ to the next tick, ticks every thing in turn. It goes once the focus has
// moved on, and it isn't counted as hidden while it shows. A tap, or a click, still puts it away after the moment.
{
  const { ctx, page } = await phone({ desk: true });
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.locator('.switch input').focus();
  await page.keyboard.press('Space');
  await drawn(page);
  const bag = page.locator('main .bag[data-bag="s-toiletries"]');
  const names = await bag.locator('.row .name').allInnerTexts();
  const ticked = () => page.evaluate(() => { const { store } = window.carryOn, t = Object.values(store.doc.trips)[0]; return Object.keys(t.marks || {}).filter(k => t.marks[k].v === 1).map(k => store.doc.items[k.slice(2)].name); });
  const focusedName = () => page.evaluate(() => document.activeElement.closest('li.row')?.querySelector('.name')?.textContent);
  await bag.locator('.tick').first().focus();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Space');
    await wait(1500);
    assert.equal(await focusedName(), names[i], `after the moment, still on ${names[i]}`);
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
  }
  assert.deepEqual((await ticked()).filter(n => names.includes(n)).sort(), names.slice(0, 5).sort(), 'the first five things, none skipped');
  assert.equal(await focusedName(), names[5], 'and the focus on the sixth');
  assert.equal(await row(page, names[4]).count(), 1, 'the fifth still showing till the page is drawn again');
  assert.equal(await bag.locator('.bag-done').innerText(), '4 packed · show', 'not counted as hidden while it shows');
  await page.evaluate(() => window.carryOn.render());
  assert.equal(await row(page, names[4]).count(), 0, 'gone once the focus has moved on');
  assert.equal(await bag.locator('.bag-done').innerText(), '5 packed · show');
  assert.equal(await focusedName(), names[5], 'the focus stays on the sixth');
  // A click puts it away after the moment, as a tap does.
  await bag.locator('.tick').nth(1).click();
  const clicked = names[6];
  assert.equal(await row(page, clicked).locator('.tick').getAttribute('aria-checked'), 'true');
  await until(async () => !(await row(page, clicked).count()), 'a clicked tick to go after the moment', 4000);
  await ctx.close();
}
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  await page.locator('.switch input').check();
  await drawn(page);
  await row(page, 'Floss').evaluate(el => el.scrollIntoView({ block: 'center' }));
  const b = await row(page, 'Floss').locator('.tick').boundingBox();
  await page.touchscreen.tap(b.x + 40, b.y + b.height / 2);
  await wait(300);
  assert.equal(await row(page, 'Floss').count(), 1, 'a tapped tick stays for the moment');
  await until(async () => !(await row(page, 'Floss').count()), 'a tapped tick to go after the moment', 4000);
  await ctx.close();
}

// ================= Fold it up keeps the bag on screen =================
// At the foot of a long packed bag, Fold it up folds the bag at once into its one line where the button was, with the
// bag's name just above it, rather than leaving it up past the top of the screen.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  // A Clothes bag taller than the screen.
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => [...Array(10).keys()].reduce((n, i) => M.putItem(n, { name: `Shirt ${i + 1}`, bag: 's-clothes' }), d)); });
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  const clothes = page.locator('main .bag[data-bag="s-clothes"]');
  await clothes.locator('.bag-head .icon-btn').click();
  await page.click('#sheet >> text=It’s all packed already');
  await until(async () => /^All \d+ packed · show$/.test(await clothes.locator('.bag-done').innerText()), 'the bag to fold');
  await clothes.locator('.bag-done').click();
  await clothes.locator('.bag-done', { hasText: 'Fold it up' }).evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 40));
  const where = () => page.evaluate(() => {
    const b = document.querySelector('main .bag[data-bag="s-clothes"]'), line = b.querySelector('.bag-done');
    return { line: line.getBoundingClientRect().top, head: b.getBoundingClientRect().top, bar: document.querySelector('.bar').getBoundingClientRect().bottom, h: innerHeight, text: line.textContent, rows: b.querySelectorAll('li.row').length, focus: document.activeElement === line };
  });
  const before = await where();
  // At once: the rows go and the line says what's folded, where Fold it up was.
  const atOnce = await page.evaluate(() => { const line = document.querySelector('main .bag[data-bag="s-clothes"] .bag-done'); line.focus(); line.click(); const b = line.closest('.bag'); return { line: line.getBoundingClientRect().top, text: line.textContent, rows: b.querySelectorAll('li.row').length }; });
  assert.ok(before.rows >= 8 && atOnce.rows === 0, `folded at once (${before.rows} rows → ${atOnce.rows})`);
  assert.match(atOnce.text, /^All \d+ packed · show$/);
  assert.ok(Math.abs(atOnce.line - before.line) <= 1, `where Fold it up was (${before.line} → ${atOnce.line})`);
  await drawn(page);
  const after = await where();
  assert.match(after.text, /^All \d+ packed · show$/);
  assert.ok(after.line > after.bar && after.line < after.h, `the folded line on screen (${after.line}, bar ${after.bar}, ${after.h} tall)`);
  assert.ok(after.head >= after.bar, `the bag's name on screen too (${after.head})`);
  assert.ok(Math.abs(after.line - before.line) <= 1, 'the line stays where Fold it up was');
  assert.equal(after.focus, true, 'the focus on the folded line');
  await ctx.close();
}

// ================= Pack it last =================
// A thing marked Pack it last in My list waits with the last things out the door on a trip, saying where it goes,
// and its bag counts without it; with the bags done, the trip and its tag say what's left for the morning.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/list');
  // Not for jobs.
  await page.locator('.edit-row', { hasText: 'Take out the trash' }).click();
  await until(() => sheetOpen(page), 'the job');
  assert.equal(await page.locator('#sheet .last-pick').isVisible(), false, 'no Pack it last for a job');
  await closeSheet(page);
  await page.locator('.edit-row', { hasText: 'Phone charger' }).click();
  await until(() => sheetOpen(page), 'the charger');
  const pick = page.locator('#sheet .last-pick input');
  assert.equal(await pick.isChecked(), false);
  await page.locator('#sheet .last-pick').click();
  await page.click('#sheet .btn.primary');
  await until(async () => !(await sheetOpen(page)), 'Save');
  await drawn(page);
  assert.match(await page.locator('.edit-row', { hasText: 'Phone charger' }).innerText(), /Packed last/);
  assert.match(await page.locator('.edit-row', { hasText: 'Headphones' }).innerText(), /^Headphones$/);
  await page.goto(base + '#/');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  const last = page.locator('main .bag[data-bag="_last"]');
  assert.equal(await last.locator('h2').innerText(), 'LAST THING OUT THE DOOR');
  assert.deepEqual(await last.locator('.name').allInnerTexts(), ['Phone charger']);
  assert.equal(await last.locator('.why').innerText(), 'Goes in Electronics');
  assert.equal(await page.locator('main .bag', { has: page.locator('h2', { hasText: 'Electronics' }) }).locator('.name', { hasText: 'Phone charger' }).count(), 0, 'not in its bag too');
  assert.equal(await last.locator('.bag-icon').innerText(), '🚪');
  assert.equal(await last.locator('[data-key^="bagmore:"]').count(), 0, 'no bag menu for it');
  // Between the bags and the jobs before leaving the house, on the page and in the chips that go to a bag.
  const order = await page.locator('main .bag h2').allInnerTexts();
  assert.equal(order.indexOf('LAST THING OUT THE DOOR'), order.indexOf('LEAVING THE HOUSE') - 1);
  assert.equal(await page.locator('.jump [data-key="jump:_last"]').getAttribute('aria-label'), 'Last thing out the door, 0 of 1 packed');
  // Everything in the bags packed, the night before.
  await page.evaluate(() => {
    const { store, M, R, render } = window.carryOn, t = Object.values(store.doc.trips)[0], p = R.plan(store.doc, t, 'go');
    store.apply(d => M.markAll(d, t.id, p.groups.flatMap(g => g.rows).map(r => r.key), 1));
    render();
  });
  const jobs = await page.locator('main .bag', { has: page.locator('h2', { hasText: 'Leaving the house' }) }).locator('li.row').count();
  assert.equal(await page.locator('.progress p').innerText(), `All packed but ${1 + jobs} for the morning`);
  assert.equal(await page.locator('.pass .stamp').count(), 0, 'not stamped yet');
  await page.click('.crumb');
  assert.equal(await page.locator('.tag-card .packed').innerText(), `All packed but ${1 + jobs} for the morning`);
  await page.goBack();
  await page.waitForSelector('.pass h1');
  await last.locator('.tick').click();
  await drawn(page);
  assert.equal(await page.locator('.progress p').innerText(), `All packed but ${jobs} for the morning`);
  await fits(page, 'the trip with the last things out the door');
  // For one trip, from a thing's ⋯: in the morning, or with the rest, and Undo.
  const said = () => page.locator('#toast span').innerText();
  await page.locator('main .bag', { has: page.locator('h2', { hasText: 'Electronics' }) }).locator('.bag-done').click();
  await more(page, 'Headphones');
  // What each choice does, under them.
  assert.equal(await page.locator('#sheet .stack + p').innerText(), 'Each is for this trip only. Left off, it waits under “Left off this trip”; packed last, it’s with the last things out the door; bought there, it’s under “To buy there”.');
  // The buttons evenly apart, the bag picker among them.
  const gaps = await page.evaluate(() => { const r = [...document.querySelectorAll('#sheet .stack > *')].map(e => e.getBoundingClientRect()).filter(b => b.height); return r.slice(1).map((b, i) => Math.round(b.top - r[i].bottom)); });
  assert.deepEqual([...new Set(gaps)], [8], `8 px between each (${gaps})`);
  await page.click('#sheet .btn:text-is("Pack it last")');
  assert.equal(await said(), 'Headphones waits for the morning, with the last things out the door.');
  // Both packed already, so the group is folded: what's in it, from the trip itself.
  const lastNames = () => page.evaluate(() => { const { store, R } = window.carryOn, t = Object.values(store.doc.trips)[0]; return R.plan(store.doc, t, 'go').last?.rows.map(r => r.name) || []; });
  assert.equal(await last.locator('.bag-done').innerText(), 'All 2 packed · show');
  assert.deepEqual(await lastNames(), ['Phone charger', 'Headphones']);
  await last.locator('.bag-done').click();
  await more(page, 'Phone charger');
  await page.click('#sheet >> text=Pack it with the rest');
  assert.equal(await said(), 'Phone charger is back in Electronics.');
  assert.deepEqual(await lastNames(), ['Headphones']);
  await toastUndo(page);
  assert.deepEqual(await lastNames(), ['Phone charger', 'Headphones']);
  // Only this trip: My list still has Headphones with the rest.
  const marks = await page.evaluate(() => Object.values(window.carryOn.store.doc.trips)[0].marks);
  assert.equal(marks['l:s-electronics-headphones'].v, true);
  assert.equal(marks['l:s-electronics-phone-charger'].v, null, 'back to what My list says');
  // Bought there, then packed after all: it says it's back with the last things out the door.
  await more(page, 'Phone charger');
  await page.click('#sheet >> text=Buy it there');
  await wait(500);
  await page.locator('main .aside').getByRole('button', { name: 'Pack it after all, Phone charger' }).click();
  assert.equal(await said(), 'Phone charger is on the list, with the last things out the door.');
  assert.deepEqual(await lastNames(), ['Phone charger', 'Headphones']);
  await ctx.close();
}

// ================= The night before is said =================
// Packing top to bottom, the bags are done before the last things out the door and the house jobs, and "All packed but
// 8 for the morning" is far up the list from the last bag. Packing that bag says it, with what's left, once; opening a
// trip that's like that already says nothing.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.waitForSelector('.wx-days:not(.wait) li');
  await page.evaluate(() => {
    window.toasts = [];
    const el = document.getElementById('toast');
    new MutationObserver(() => { if (!el.hidden) window.toasts.push(el.firstChild?.textContent); }).observe(el, { childList: true, attributes: true });
  });
  const toasts = () => page.evaluate(() => window.toasts.splice(0));
  // Glasses and the phone charger wait for the morning, and every thing in the bags but the toothbrush is packed.
  await page.evaluate(() => {
    const { store, M, R, render } = window.carryOn, t = Object.values(store.doc.trips)[0], id = n => Object.values(store.doc.items).find(x => x.name === n).id;
    store.apply(d => M.mark(M.mark(d, t.id, 'l:' + id('Glasses or contacts'), true), t.id, 'l:' + id('Phone charger'), true));
    const p = R.plan(store.doc, store.doc.trips[t.id], 'go');
    store.apply(d => M.markAll(d, t.id, p.groups.flatMap(g => g.rows).filter(r => r.name !== 'Toothbrush').map(r => r.key), 1));
    render();
  });
  assert.deepEqual(await toasts(), [], 'nothing said yet');
  await tickRow(page, 'Toothbrush');
  const said = await toasts();
  assert.equal(said.length, 1, `said once (${said})`);
  assert.equal(said[0], 'All packed but 8 for the morning: Glasses or contacts, Phone charger and 6 jobs in Leaving the house.');
  assert.equal(await page.locator('.progress p').innerText(), 'All packed but 8 for the morning');
  // A last thing or a job ticked after that says nothing more.
  await tickRow(page, 'Take out the trash');
  assert.deepEqual(await toasts(), [], 'only as the bags are done');
  // Opened again, like that already: nothing.
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  await page.click('.tag-card');
  await page.waitForSelector('.pass h1');
  await wait(300);
  assert.deepEqual(await toasts(), [], 'not on opening the trip');
  // Unticked and ticked again: said again, with one job fewer. (Its bag, all packed, is folded: shown first.)
  await page.locator('main .bag[data-bag="s-toiletries"] .bag-done').click();
  await drawn(page);
  await tickRow(page, 'Toothbrush');
  assert.deepEqual(await toasts(), []);
  await tickRow(page, 'Toothbrush');
  assert.deepEqual(await toasts(), ['All packed but 7 for the morning: Glasses or contacts, Phone charger and 5 jobs in Leaving the house.']);
  // Everything packed, then a job unticked again: the bags were done already, so that says nothing more.
  const markGoing = (name, v) => page.evaluate(([name, v]) => {
    const { store, M, R, render } = window.carryOn, t = Object.values(store.doc.trips)[0], p = R.plan(store.doc, t, 'go');
    const rows = [...p.groups, ...(p.last ? [p.last] : []), ...p.tasks].flatMap(g => g.rows).filter(r => !name || r.name === name);
    store.apply(d => M.markAll(d, t.id, rows.map(r => r.key), v));
    render();
  }, [name, v]);
  await markGoing('', 1);
  assert.deepEqual(await toasts(), ['Everything for Lisbon is packed.']);
  await markGoing('Lock the windows and doors', 0);
  assert.equal(await page.locator('.progress p').innerText(), 'All packed but 1 for the morning');
  assert.deepEqual(await toasts(), [], 'not on unticking a job once everything was packed');
  await ctx.close();
}

// ================= Buy it there, and what a trip used up =================
// From a thing's ⋯, Buy it there moves it to a short list at the foot of the trip that isn't packing; Pack it puts it
// back. A trip that's over lists what it used up, coming home, to buy before next time, ticked off as it's got, and
// Trips says so under it till everything's got.
{
  const { ctx, page } = await phone();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  const said = () => page.locator('#toast span').innerText();
  // Counted once the forecast is in, which brings what the weather calls for.
  await page.waitForSelector('.wx-days:not(.wait) li');
  const total = +(await page.locator('.progress p').innerText()).match(/of (\d+)/)[1];
  await more(page, 'Sunscreen');
  await page.click('#sheet >> text=Buy it there');
  assert.equal(await said(), 'Sunscreen is under To buy there, at the foot of the list.');
  assert.equal(await row(page, 'Sunscreen').count(), 0, 'not in its bag');
  const buy = page.locator('main .aside', { has: page.locator('h2', { hasText: 'To buy there' }) });
  assert.deepEqual(await buy.locator('.name').allInnerTexts(), ['Sunscreen']);
  assert.equal(await buy.locator('.under-head').innerText(), 'Not packed: to buy when you get there. Tick each one as you get it.', 'it says what it is');
  assert.match(await page.locator('.progress p').innerText(), new RegExp(`^0 of ${total - 1} packed`), 'not counted as packing');
  // At the foot: after the jobs, before Left off.
  assert.ok(await page.evaluate(() => { const b = [...document.querySelectorAll('main .aside')][0], j = document.querySelector('main .bag.jobs'), l = document.querySelector('main .left'); return !!(j.compareDocumentPosition(b) & 4) && !!(b.compareDocumentPosition(l) & 4); }));
  await toastUndo(page);
  assert.equal(await buy.count(), 0, 'Undo puts it back');
  await more(page, 'Sunscreen');
  await page.click('#sheet >> text=Buy it there');
  await wait(500);
  await buy.getByRole('button', { name: 'Pack it after all, Sunscreen' }).click();
  assert.equal(await said(), 'Sunscreen is on the list, in the Liquids bag.');
  assert.equal(await row(page, 'Sunscreen').count(), 1);
  assert.equal(await buy.count(), 0);
  // Something the trip doesn't call for, packed anyway, then to be bought there: Pack it packs it, not Left off.
  if ((await page.locator('.left-head').getAttribute('aria-expanded')) !== 'true') await page.click('.left-head');
  await page.locator('.left .row', { hasText: 'Bug spray' }).locator('button', { hasText: 'Pack it' }).click();
  await more(page, 'Bug spray');
  await page.click('#sheet >> text=Buy it there');
  assert.deepEqual(await buy.locator('.name').allInnerTexts(), ['Bug spray']);
  await wait(500);
  await buy.getByRole('button', { name: 'Pack it after all, Bug spray' }).click();
  assert.match(await said(), /^Bug spray is on the list, in /);
  assert.equal(await row(page, 'Bug spray').count(), 1);
  assert.equal(await page.locator('.left .row', { hasText: 'Bug spray' }).count(), 0);
  await toastUndo(page);
  assert.deepEqual(await buy.locator('.name').allInnerTexts(), ['Bug spray'], 'Undo: to be bought there again');
  await wait(500);
  await buy.getByRole('button', { name: 'Pack it after all, Bug spray' }).click();
  assert.equal(await buy.count(), 0);
  // Something just for this trip can be bought there too.
  await page.click('text=Add something for this trip');
  await page.fill('#sheet input[type=text]', 'Flowers for the hosts');
  await page.click('#sheet >> text=Add it');
  await more(page, 'Flowers for the hosts');
  await page.click('#sheet >> text=Buy it there');
  assert.deepEqual(await buy.locator('.name').allInnerTexts(), ['Flowers for the hosts']);
  await fits(page, 'the trip with things to buy there');
  // Ticked, then to be bought there: the tick goes with it, so Coming home doesn't list it, and packed after all it
  // comes back unticked. Undo brings back the tick too.
  const tid = await page.evaluate(() => decodeURIComponent(location.hash.split('/')[2]));
  const marks = id => page.evaluate(([tid, id]) => ['p:', 'x:'].map(k => window.carryOn.store.doc.trips[tid].marks[k + id]?.v ?? null), [tid, id]);
  const ticked = name => row(page, name).locator('.tick').getAttribute('aria-checked');
  const comingHome = async () => { await page.click('.seg.mode >> text=Coming home'); const n = await rowsText(page); await page.click('.seg.mode >> text=Going'); return n; };
  await tickRow(page, 'Toothbrush');
  await tickRow(page, 'Toothpaste');
  await more(page, 'Toothpaste');
  await page.click('#sheet >> text=Buy it there');
  assert.deepEqual(await marks('s-liquids-toothpaste'), [0, 'buy'], 'the tick goes with it');
  await toastUndo(page);
  assert.deepEqual(await marks('s-liquids-toothpaste'), [1, 0], 'Undo: ticked, in its bag');
  assert.equal(await ticked('Toothpaste'), 'true');
  await more(page, 'Toothpaste');
  await page.click('#sheet >> text=Buy it there');
  let home = await comingHome();
  assert.ok(home.includes('Toothbrush') && !home.includes('Toothpaste'), `bought there, not on Coming home (${home})`);
  await buy.getByRole('button', { name: 'Pack it after all, Toothpaste' }).click();
  assert.equal(await ticked('Toothpaste'), 'false', 'packed after all: unticked');
  // A trip saved before this, ticked and then to be bought there with the tick left on: not on Coming home either,
  // and packed after all, its old tick goes.
  await page.evaluate(tid => { const { store, M } = window.carryOn; store.apply(d => M.mark(d, tid, 'p:s-liquids-toothpaste', 1)); }, tid);
  await wait(20);
  await page.evaluate(tid => { const { store, M, render } = window.carryOn; store.apply(d => M.mark(d, tid, 'x:s-liquids-toothpaste', 'buy')); render(); }, tid);
  home = await comingHome();
  assert.ok(home.includes('Toothbrush') && !home.includes('Toothpaste'), `an old tick doesn't count coming home (${home})`);
  await wait(500);
  await buy.getByRole('button', { name: 'Pack it after all, Toothpaste' }).click();
  assert.equal(await ticked('Toothpaste'), 'false', 'the old tick goes');
  assert.deepEqual(await marks('s-liquids-toothpaste'), [0, 0]);
  // A trip that's over: what it used up.
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today();
    store.apply(d => {
      let n = M.putTrip(d, { id: 'past1', place: { name: 'Denver', cc: 'US', country: 'United States' }, start: D.add(t0, -10), end: D.add(t0, -6), travel: 'fly' });
      for (const k of ['s-toiletries-toothbrush', 's-liquids-toothpaste', 's-clothes-shoes']) n = M.mark(n, 'past1', 'p:' + k, 1);
      n = M.mark(n, 'past1', 'r:s-toiletries-toothbrush', 1);
      return M.mark(n, 'past1', 'r:s-clothes-shoes', 1);
    });
  });
  await page.goto(base + '#/trip/past1');
  await page.waitForSelector('.pass h1');
  const used = page.locator('main .aside', { has: page.locator('h2', { hasText: 'Used up' }) });
  assert.equal(await used.count(), 0, 'nothing used up yet');
  await more(page, 'Toothpaste');
  await page.click('#sheet >> text=Not bringing it back');
  await page.locator('main .bag', { has: page.locator('h2', { hasText: 'Clothes' }) }).locator('.bag-done').click();
  await more(page, 'Shoes');
  await page.click('#sheet >> text=Not bringing it back');
  assert.equal(await used.locator('h2').innerText(), 'USED UP: BUY MORE BEFORE NEXT TIME');
  assert.deepEqual(await used.locator('.name').allInnerTexts(), ['Toothpaste', 'Shoes']);
  assert.deepEqual(await used.locator('small').allInnerTexts(), ['🧴 Liquids bag', '👕 Clothes']);
  // Going, too, on the same trip.
  await page.click('text=Going');
  assert.deepEqual(await used.locator('.name').allInnerTexts(), ['Toothpaste', 'Shoes']);
  // Each with a tick for got it, the same tick To buy there has.
  const gotTick = name => used.getByRole('checkbox', { name: `Got it, ${name}` });
  assert.equal(await gotTick('Toothpaste').getAttribute('aria-checked'), 'false');
  await gotTick('Toothpaste').click();
  assert.equal(await gotTick('Toothpaste').getAttribute('aria-checked'), 'true', 'at once');
  await drawn(page);
  assert.equal(await gotTick('Toothpaste').getAttribute('aria-checked'), 'true');
  assert.equal(await used.locator('li.row.done').count(), 1);
  assert.equal(await page.evaluate(() => window.carryOn.store.doc.trips.past1.marks['g:s-liquids-toothpaste'].v), 1);
  // What isn't got yet, copied for Keep or Notes.
  await page.click('main >> text=Copy the list');
  await until(async () => (await page.locator('#toast span').innerText().catch(() => '')) === 'Copied. Paste it into Keep or Notes.', 'the toast');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Used up on Denver, to buy before next time\n\n☐ Shoes\n');
  // On Trips, under it, while something's left to get; it opens the list, its heading under the top bar.
  await page.goto(base + '#/');
  const line = page.locator('.past li', { hasText: 'Denver' }).locator('.used-line');
  assert.equal(await line.innerText(), 'Used up: Shoes');
  await fits(page, 'Trips with what a trip used up');
  // Ticked as packed on a later trip: it counts as got, saying which trip, and the line goes. Got it taken off after
  // that leaves it to buy, and the line comes back.
  await page.evaluate(() => {
    const { store, M, D, render } = window.carryOn, t0 = D.today();
    store.apply(d => M.mark(M.putTrip(d, { id: 'next1', place: { name: 'Boston', cc: 'US', country: 'United States' }, start: D.add(t0, 20), end: D.add(t0, 22), travel: 'fly' }), 'next1', 'p:s-clothes-shoes', 1));
    render();
  });
  assert.equal(await line.count(), 0, 'packed on a later trip: the line goes');
  await page.goto(base + '#/trip/past1');
  await page.waitForSelector('.used-up');
  assert.equal(await gotTick('Shoes').getAttribute('aria-checked'), 'true');
  assert.deepEqual(await used.locator('small').allInnerTexts(), ['🧴 Liquids bag', '👕 Clothes · packed for Boston']);
  assert.equal(await page.locator('main >> text=Copy the list').count(), 0, 'nothing left to copy');
  await gotTick('Shoes').click();
  await drawn(page);
  assert.equal(await gotTick('Shoes').getAttribute('aria-checked'), 'false', 'got it taken off: to buy after all');
  assert.deepEqual(await used.locator('small').allInnerTexts(), ['🧴 Liquids bag', '👕 Clothes']);
  await page.goto(base + '#/');
  assert.equal(await line.innerText(), 'Used up: Shoes');
  await line.click();
  await page.waitForSelector('.pass h1');
  assert.deepEqual(await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return [document.activeElement.textContent, r.top >= document.querySelector('.bar').offsetHeight && r.bottom <= innerHeight, scrollY > 0]; }), ['Used up: buy more before next time', true, true], 'the focus on its heading, in view');
  await used.getByRole('checkbox', { name: 'Got it, Shoes' }).click();
  await drawn(page);
  assert.equal(await page.locator('main >> text=Copy the list').count(), 0, 'nothing left to copy');
  await page.goto(base + '#/');
  assert.equal(await line.count(), 0, 'all got: the line goes');
  await ctx.close();
}

// ================= Buy it there when…: a standing rule =================
// In a thing's editor, Buy it there when… with the same choices as Leave it home when…: on a trip that calls for one,
// it starts under To buy there, saying why, and Pack it packs it on that trip.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/list');
  await page.locator('.edit-row', { hasText: 'Shampoo and conditioner' }).click();
  await page.click('#sheet summary:has-text("Buy it there when…")');
  assert.equal(await page.locator('#sheet .buy-when > p').innerText(), 'On a trip that calls for one of these, it starts under To buy there, at the foot of the list.');
  await page.locator('#sheet .buy-when .chip', { hasText: 'Abroad' }).click();
  await page.locator('#sheet .buy-when .chip', { hasText: 'Outdoors' }).click();
  await page.click('#sheet .btn.primary');
  await drawn(page);
  assert.equal(await page.locator('.edit-row', { hasText: 'Shampoo and conditioner' }).locator('small.why').innerText(), 'Bought there when 🌍 abroad or for 🥾 outdoors');
  // Opened again, it's picked; a job has no such choice.
  await page.locator('.edit-row', { hasText: 'Shampoo and conditioner' }).click();
  assert.equal(await page.locator('#sheet .buy-when').getAttribute('open'), '');
  assert.deepEqual(await page.locator('#sheet .buy-when .chip[aria-pressed="true"]').allInnerTexts(), ['🌍 Abroad', '🥾 Outdoors']);
  await closeSheet(page);
  await page.locator('.edit-row', { hasText: 'Take out the trash' }).click();
  assert.equal(await page.locator('#sheet .buy-when').isHidden(), true, 'not for a job');
  await closeSheet(page);
  // Planning a trip, an occasion picked says what's bought there for it.
  await page.goto(base + '#/new');
  await page.locator('.form .chip', { hasText: / Outdoors$/ }).click();
  assert.equal(await page.locator('.form .brings').innerText(), 'Outdoors brings Hiking boots and Bug spray. Outdoors: Shampoo and conditioner is bought there.');
  // Lisbon is abroad: under To buy there, saying why, not in its bag, and not counted as packing.
  await page.goto(base + '#/');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.waitForSelector('.wx-days:not(.wait) li');
  const buy = page.locator('main .aside', { has: page.locator('h2', { hasText: 'To buy there' }) });
  assert.deepEqual(await buy.locator('.name').allInnerTexts(), ['Shampoo and conditioner']);
  assert.equal(await buy.locator('small.why').innerText(), 'Bought there when 🌍 abroad');
  assert.equal(await row(page, 'Shampoo and conditioner').count(), 0);
  // Pack it: in its bag this trip, and Undo puts it back to buy there.
  const total = +(await page.locator('.progress p').innerText()).match(/of (\d+)/)[1];
  await buy.getByRole('button', { name: 'Pack it after all, Shampoo and conditioner' }).click();
  assert.equal(await page.locator('#toast span').innerText(), 'Shampoo and conditioner is on the list, in the Liquids bag.');
  assert.equal(await row(page, 'Shampoo and conditioner').count(), 1);
  assert.match(await page.locator('.progress p').innerText(), new RegExp(`^0 of ${total + 1} packed`));
  assert.equal(await buy.count(), 0);
  await toastUndo(page);
  assert.deepEqual(await buy.locator('.name').allInnerTexts(), ['Shampoo and conditioner'], 'Undo: to buy there again');
  // Packed, then left off: put back, it's to buy there again, and says so.
  await buy.getByRole('button', { name: 'Pack it after all, Shampoo and conditioner' }).click();
  await more(page, 'Shampoo and conditioner');
  await page.click('#sheet >> text=Leave it off this trip');
  await drawn(page);
  if ((await page.locator('.left-head').getAttribute('aria-expanded')) !== 'true') await page.click('.left-head');
  await page.locator('.left .row', { hasText: 'Shampoo and conditioner' }).locator('button', { hasText: 'Put back' }).click();
  assert.equal(await page.locator('#toast span').innerText(), 'Shampoo and conditioner is under To buy there, at the foot of the list.');
  assert.deepEqual(await buy.locator('.name').allInnerTexts(), ['Shampoo and conditioner']);
  // Got it: ticked as it's bought there, kept through a reload, and unticked by a second tap.
  const gotIt = buy.getByRole('checkbox', { name: 'Got it, Shampoo and conditioner' });
  assert.equal(await gotIt.getAttribute('aria-checked'), 'false');
  await gotIt.click();
  assert.equal(await gotIt.getAttribute('aria-checked'), 'true', 'at once');
  await drawn(page);
  assert.equal(await buy.locator('li.row.done').count(), 1);
  assert.match(await page.locator('.progress p').innerText(), new RegExp(`^0 of ${total} packed`), 'got it isn’t packing');
  await page.reload();
  await page.waitForSelector('.pass h1');
  assert.equal(await gotIt.getAttribute('aria-checked'), 'true', 'kept');
  // Pack it, then Undo: to buy there again, still got.
  await buy.getByRole('button', { name: 'Pack it after all, Shampoo and conditioner' }).click();
  assert.equal(await buy.count(), 0);
  await toastUndo(page);
  await drawn(page);
  assert.equal(await gotIt.getAttribute('aria-checked'), 'true', 'Undo keeps it got');
  await gotIt.click();
  await drawn(page);
  assert.equal(await gotIt.getAttribute('aria-checked'), 'false');
  await fits(page, 'a trip with something My list buys there');
  // Chicago isn't abroad: packed as ever.
  await page.goto(base + '#/');
  await planTrip(page, { where: 'Chicago', from: 10, to: 12 });
  assert.equal(await row(page, 'Shampoo and conditioner').count(), 1);
  assert.equal(await buy.count(), 0);
  await ctx.close();
}

// ================= Copy a trip as text =================
// A plain checklist by bag, copied for Messages, Keep or Notes; where the browser won't copy, it shows in a box to
// copy. Pasted back, it's the same bags and things. What's packed last says so, and what's to buy there comes last.
{
  const { ctx, page } = await phone();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await tickRow(page, 'Toothpaste');
  await page.click('main >> text=Copy as text');
  await until(async () => (await page.locator('#toast span').innerText().catch(() => '')) === 'Copied. Paste it into Messages, Keep or Notes.', 'the toast');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(text, /^Lisbon · \w{3} \d+ – (\w{3} )?\d+\n\nLIQUIDS BAG\n☑ Toothpaste\n☐ Shampoo and conditioner\n/);
  assert.match(text, /\n☐ Plug adapter \(Type C\/F, 230 V\)\n/);
  assert.match(text, /\n☐ Socks ×5 \(one a day\)\n/);
  // Where the browser won't copy: in a box, all of it picked out to copy.
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
  await page.click('main >> text=Copy as text');
  await until(() => sheetOpen(page), 'the box');
  assert.equal(await page.locator('#sheet textarea').inputValue(), text);
  assert.deepEqual(await page.evaluate(() => { const a = document.activeElement; return [a.tagName, a.selectionStart, a.selectionEnd === a.value.length]; }), ['TEXTAREA', 0, true]);
  await closeSheet(page);
  // Pasted back.
  await page.goto(base + '#/list');
  await page.click('text=Paste a list');
  await page.fill('#sheet textarea', text);
  await page.click('#sheet >> text=Next');
  assert.match(await page.locator('#sheet').innerText(), /6 bags and \d+ things, and 1 list of jobs/);
  assert.equal(await page.locator('#sheet .preview li').first().innerText(), '🧴 Liquids bag Toothpaste, Shampoo and conditioner, Deodorant, Face wash, Moisturizer, Sunscreen…');
  // Added to the list it came from: nothing new, not a second plug adapter.
  await page.click('#sheet >> text=Add it to my list');
  assert.equal(await page.locator('#toast span').innerText(), 'Nothing new: it’s all on your list already.');
  // Packed last, a whole bag packed last and To buy there, for this trip: the text says so.
  await page.goto(base + '#/');
  await page.locator('.tag-card').first().click();
  await page.waitForSelector('.pass h1');
  await more(page, 'Phone charger');
  await page.click('#sheet >> text=Pack it last');
  await drawn(page);
  await more(page, 'Shampoo and conditioner');
  await page.click('#sheet >> text=Buy it there');
  await drawn(page);
  await page.locator('.bag', { has: page.locator('h2', { hasText: /^Day bag$/i }) }).locator('.bag-head .icon-btn').click();
  await page.click('#sheet >> text=Pack it last this trip');
  await drawn(page);
  await page.evaluate(() => { navigator.clipboard.writeText = Clipboard.prototype.writeText.bind(navigator.clipboard); });
  await page.click('main >> text=Copy as text');
  await until(async () => (await page.locator('#toast span').innerText().catch(() => '')) === 'Copied. Paste it into Messages, Keep or Notes.', 'the toast');
  const more2 = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(more2, /\nELECTRONICS\n☐ Phone charger \(pack it last\)\n/);
  assert.match(more2, /\n\nDAY BAG \(PACK IT LAST\)\n/);
  assert.ok(more2.endsWith('\n\nTO BUY THERE\n☐ Shampoo and conditioner\n'), more2.slice(-80));
  // Pasted back and used instead: packed last on My list now, and what was to buy there sorted back into its bag.
  await page.goto(base + '#/list');
  await page.click('text=Paste a list');
  await page.fill('#sheet textarea', more2);
  await page.click('#sheet >> text=Next');
  assert.ok(!(await page.locator('#sheet .preview').innerText()).includes('To buy there'), 'no bag called To buy there');
  assert.match(await page.locator('#sheet .preview').innerText(), /Not in a bag Shampoo and conditioner/);
  await page.check('#sheet [data-key="sort-loose"]');
  await page.click('#sheet >> text=Use it instead of my list');
  await until(async () => (await page.locator('#toast span').innerText().catch(() => '')) === 'Your list is in.', 'the toast');
  await drawn(page);
  assert.match(await page.locator('.edit-row', { hasText: 'Phone charger' }).innerText(), /Packed last/);
  assert.equal(await page.locator('.bag.edit', { has: page.locator('h2', { hasText: /^Day bag$/i }) }).locator('.bag-note').last().innerText(), '🚪 Packed last, after the other bags');
  assert.equal(await page.locator('.bag.edit', { has: page.locator('h2', { hasText: /^Liquids bag$/i }) }).locator('.edit-row', { hasText: 'Shampoo and conditioner' }).count(), 1);
  await ctx.close();
}

// ================= Print a trip =================
// Printed, a trip has no buttons, every bag open whatever Hide done says, ticks that print as checks, Left off open,
// and its bags in two columns; afterwards it's as it was.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.evaluate(() => {
    const { store, M, R, render } = window.carryOn, t = Object.values(store.doc.trips)[0], p = R.plan(store.doc, t, 'go');
    store.apply(d => M.markAll(d, t.id, p.groups.find(g => g.bag.name === 'Liquids bag').rows.map(r => r.key), 1));
    store.apply(d => M.mark(d, t.id, 'p:s-clothes-shoes', 1));
    store.hide = true;
    render();
  });
  const liquids = page.locator('main .bag', { has: page.locator('h2', { hasText: 'Liquids bag' }) });
  await until(async () => (await liquids.locator('.bag-done').count()) === 1, 'the Liquids bag to fold');
  assert.equal(await row(page, 'Shoes').count(), 0, 'Hide done hides the shoes');
  assert.equal(await page.locator('main .left .row').count(), 0, 'Left off closed');
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
  assert.equal(await liquids.locator('li.row.done').count(), await liquids.locator('li.row').count(), 'a bag all packed prints open');
  assert.ok(await liquids.locator('li.row').count() > 5);
  assert.equal(await row(page, 'Shoes').count(), 1, 'what Hide done hides prints');
  assert.ok(await page.locator('main .left .row').count() > 0, 'Left off prints open');
  assert.equal(await page.locator('main .bag-done').count(), 0);
  for (const sel of ['.bar', 'main .icon-btn', 'main .seg', 'main .switch', 'main .jump', 'main .add-extra', 'main .trip-tools', 'main .wx', 'main .needs', '.jd-foot']) {
    assert.equal(await page.locator(sel).evaluateAll(els => els.filter(e => e.checkVisibility()).length), 0, `${sel} doesn't print`);
  }
  assert.equal(await page.locator('main .trip-list').evaluate(el => getComputedStyle(el).columnCount), '2');
  assert.equal(await liquids.evaluate(el => getComputedStyle(el).breakInside), 'avoid');
  // A tick prints as a black check in its ring, with nothing behind it for the printer to leave out.
  assert.deepEqual(await row(page, 'Shoes').locator('.box').evaluate(el => { const c = getComputedStyle(el); return [c.color, c.backgroundColor]; }), ['rgb(0, 0, 0)', 'rgba(0, 0, 0, 0)']);
  await page.evaluate(() => dispatchEvent(new Event('afterprint')));
  await page.emulateMedia({ media: 'screen' });
  assert.equal(await liquids.locator('.bag-done').count(), 1, 'folded again');
  assert.equal(await row(page, 'Shoes').count(), 0);
  // The dark look prints black on white too.
  await page.emulateMedia({ media: 'print', colorScheme: 'dark' });
  assert.deepEqual(await page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color]), ['rgb(255, 255, 255)', 'rgb(0, 0, 0)']);
  await ctx.close();
}

// ================= Jobs to do days before you go =================
// A job set in My list to be done days ahead waits, on a trip still to come, in Before you go near the top, saying when
// it's due, and isn't counted for the morning. The luggage tag says so from the week it's due, the calendar file gets
// a second alert at 9 am that day, and Copy as text lists them first.
{
  const { ctx, page } = await phone();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/list');
  await page.waitForSelector('.bag.edit');
  // Only a job before leaving the house can be done ahead, and only that kind of list.
  await page.locator('.edit-row', { hasText: 'Toothbrush' }).click();
  assert.equal(await page.locator('.sheet .ahead-pick').isHidden(), true, 'not for a thing in a bag');
  await closeSheet(page);
  await page.locator('[data-key="bagmore:s-back"]').click();
  assert.equal(await page.locator('.sheet .ahead-pick').isHidden(), true, 'not for the hotel checklist');
  await closeSheet(page);
  await page.locator('.edit-row', { hasText: 'Water the plants' }).click();
  await until(() => sheetOpen(page), 'the job’s sheet');
  assert.deepEqual(await page.locator('.sheet .ahead-pick option').allInnerTexts(), ['On the day you leave', 'The day before', '2 days before', '3 days before', 'A week before']);
  await page.selectOption('.sheet .ahead-pick select', '3');
  await page.click('.sheet .btn.primary');
  await until(async () => !(await sheetOpen(page)), 'the sheet to close');
  await drawn(page);
  assert.match(await page.locator('.edit-row', { hasText: 'Water the plants' }).innerText(), /🗓️ 3 days before you go/);
  // A trip five days off, by car.
  await page.goto(base + '#/');
  await planTrip(page, { where: 'Chic', from: 5, to: 8, by: 'Driving' });
  const due = await day(page, 2), dueDay = await page.evaluate(k => window.carryOn.D.weekday(k), due);
  const ahead = page.locator('.bag[data-bag="_ahead"]');
  assert.equal(await ahead.locator('h2').innerText(), 'BEFORE YOU GO');
  assert.equal(await page.evaluate(() => document.querySelector('.trip-list .bag').dataset.bag), '_ahead', 'first');
  assert.deepEqual(await ahead.locator('.name').allInnerTexts(), ['Water the plants']);
  assert.equal(await ahead.locator('small.why').innerText(), `By ${dueDay}`);
  assert.equal(await ahead.locator('.bagmore, [data-key^="bagmore:"]').count(), 0, 'nothing to change on the group itself');
  assert.ok(!(await page.locator('.bag[data-bag="s-leave"] .name').allInnerTexts()).includes('Water the plants'), 'not in Leaving the house');
  assert.equal(await page.locator('.jump li').first().locator('button').getAttribute('aria-label'), 'Before you go, 0 of 1 done');
  // Every bag packed: the morning is the house jobs, not the one to do ahead.
  await page.evaluate(() => {
    const { store, M, R, render } = window.carryOn, id = location.hash.split('/')[2], p = R.plan(store.doc, store.doc.trips[id], 'go');
    store.apply(d => M.markAll(d, id, p.groups.flatMap(g => g.rows).map(r => r.key), 1));
    render();
  });
  assert.equal(await page.locator('.progress p').innerText(), 'All packed but 5 for the morning');
  // Ticked, it says how much of the group is done.
  await tickRow(page, 'Water the plants');
  await until(async () => (await page.locator('#said').textContent()) === 'Before you go is done.', 'what a screen reader hears', 2000);
  await row(page, 'Water the plants').locator('.tick').click();
  await drawn(page);
  // The calendar file has a second alert, at 9 am the day it's due.
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('main >> text=Add to my calendar')]);
  const ics = (await readFile(await file.path(), 'utf8')).replace(/\r\n /g, '').split('\r\n');
  assert.deepEqual(ics.filter(l => l.startsWith('TRIGGER:')), ['TRIGGER:-PT5H', 'TRIGGER:-P2DT15H']);
  assert.ok(ics.includes('DESCRIPTION:Before Chicago: Water the plants'));
  assert.equal(await page.locator('#toast span').innerText(), `Saved Chicago.ics. Open it to add Chicago to your calendar, with a reminder at 7 pm the evening before, and one at 9 am on ${dueDay} for the jobs to do ahead.`);
  // Copy as text: first.
  await page.click('main >> text=Copy as text');
  await until(async () => (await page.locator('#toast span').innerText().catch(() => '')).startsWith('Copied.'), 'the toast');
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^Chicago · [^\n]+\n\nBEFORE YOU GO\n☐ Water the plants\n\nLIQUIDS BAG\n/);
  // On Trips, the luggage tag says so, from the week it's due.
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  assert.equal(await page.locator('.tag-card .ahead').innerText(), `🗓️ 1 job to do by ${dueDay}`);
  await fits(page, 'a luggage tag with a job to do ahead');
  // Due today, then late; and nothing yet while it's more than a week off.
  const startIn = n => page.evaluate(n => {
    const { store, M, D, render } = window.carryOn, id = Object.keys(store.doc.trips)[0], t0 = D.today();
    store.apply(d => M.putTrip(d, { id, start: D.add(t0, n), end: D.add(t0, n + 3) }));
    render();
  }, n);
  const tagSays = async n => { await startIn(n); await drawn(page); return page.locator('.tag-card .ahead').count().then(c => (c ? page.locator('.tag-card .ahead').innerText() : '')); };
  assert.equal(await tagSays(3), '🗓️ 1 job to do today');
  assert.equal(await tagSays(1), '🗓️ 1 job late');
  assert.equal(await tagSays(10), '', 'due in a week: nothing yet');
  // From the trip's first day, it's back in Leaving the house, for the morning.
  await page.evaluate(() => {
    const { store, M, D, render } = window.carryOn, id = Object.keys(store.doc.trips)[0], t0 = D.today();
    store.apply(d => M.putTrip(d, { id, start: t0, end: D.add(t0, 3) }));
    render();
  });
  await page.locator('.tag-card').click();
  await page.waitForSelector('.pass h1');
  assert.equal(await ahead.count(), 0);
  assert.ok((await page.locator('.bag[data-bag="s-leave"] .name').allInnerTexts()).includes('Water the plants'));
  await ctx.close();
}

// ================= The calendar's alert for a job to do ahead that's due today =================
// Saved before 9 am, the file has the 9 am alert for it and the message says so; saved later that day, an alert gone by
// would never go off, so there's only the evening one, and the message promises nothing more.
for (const hour of [8, 10]) {
  const { ctx, page } = await phone();
  const at = new Date();
  at.setHours(hour, 0, 0, 0);
  await page.clock.install({ time: at });
  await page.reload();
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn, t0 = D.today(), chi = { name: 'Chicago', admin: 'Illinois', country: 'United States', cc: 'US', lat: 41.85, lon: -87.65 };
    store.apply(d => M.putItem(d, { id: 's-leave-water-the-plants', ahead: 3 }));
    store.apply(d => M.putTrip(d, { id: 'cal', place: chi, start: D.add(t0, 3), end: D.add(t0, 5), travel: 'drive', name: 'Lake' }));
    location.hash = '#/trip/cal';
  });
  await page.waitForSelector('.pass h1:has-text("Lake")');
  assert.equal(await row(page, 'Water the plants').locator('small.due').innerText(), 'Do it today');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('main >> text=Add to my calendar')]);
  const triggers = (await readFile(await file.path(), 'utf8')).split('\r\n').filter(l => l.startsWith('TRIGGER:'));
  const said = 'Saved Lake.ics. Open it to add Lake to your calendar, with a reminder at 7 pm the evening before';
  if (hour === 8) {
    assert.deepEqual(triggers, ['TRIGGER:-PT5H', 'TRIGGER:-P2DT15H'], 'at 8 am, 9 am today is still to come');
    assert.equal(await page.locator('#toast span').innerText(), `${said}, and one at 9 am today for the jobs to do ahead.`);
  } else {
    assert.deepEqual(triggers, ['TRIGGER:-PT5H'], 'at 10 am, no alert for 9 am today');
    assert.equal(await page.locator('#toast span').innerText(), `${said}.`);
  }
  await ctx.close();
}

// ================= A trip in the calendar =================
// A trip still to come can be saved as a calendar file, with an alert the evening before and the trip's link; one
// under way or over has no such button. Everywhere but an iPhone or iPad (an Android phone, a computer, a Chromebook),
// it can also open in Google Calendar, filled in.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('main >> text=Add to my calendar')]);
  assert.equal(file.suggestedFilename(), 'Lisbon.ics');
  const ics = (await readFile(await file.path(), 'utf8')).replace(/\r\n /g, '');
  const id = await page.evaluate(() => Object.keys(window.carryOn.store.doc.trips)[0]);
  const [start, end] = await page.evaluate(() => { const t = Object.values(window.carryOn.store.doc.trips)[0]; return [t.start, window.carryOn.D.add(t.end, 1)].map(k => k.replace(/-/g, '')); });
  for (const line of ['BEGIN:VCALENDAR', `UID:${id}@carry-on.junkdrawer.works`, `DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`, 'SUMMARY:Lisbon', 'LOCATION:Lisbon\\, Portugal', `URL:${base}#/trip/${id}`, 'DESCRIPTION:Pack for Lisbon', 'TRIGGER:-PT5H']) {
    assert.ok(ics.split('\r\n').includes(line), line);
  }
  assert.match(await page.locator('#toast span').innerText(), /^Saved Lisbon\.ics\. Open it to add Lisbon to your calendar, with a reminder at 7 pm the evening before\.$/);
  // This browser says it's a computer (Chrome on Linux): Google Calendar too.
  assert.deepEqual(await page.locator('main .trip-tools .btn').allInnerTexts(), ['Copy as text', 'Add to my calendar', 'Open in Google Calendar'], 'a computer');
  // An iPhone, and an iPad, whose Safari says it's a Mac with a touch screen: the file alone, which opens in Calendar.
  // A Mac, with no touch screen, is a computer.
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  const asMac = touch => `Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }); Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => ${touch} });`;
  const appleOnes = [];
  for (const [what, o, tools] of [['an iPhone', { userAgent: IPHONE }, ['Copy as text', 'Add to my calendar']], ['an iPad', { userAgent: MAC, init: asMac(5) }, ['Copy as text', 'Add to my calendar']], ['a Mac', { userAgent: MAC, init: asMac(0), desk: true }, ['Copy as text', 'Add to my calendar', 'Open in Google Calendar']]]) {
    const one = await phone(o);
    await one.page.click('text=Start with a starter list');
    await planTrip(one.page, { where: 'Lisb', from: 3, to: 7 });
    assert.deepEqual(await one.page.locator('main .trip-tools .btn').allInnerTexts(), tools, what);
    appleOnes.push([what, one]);
  }
  {
    const android = await phone({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36' });
    await android.page.click('text=Start with a starter list');
    await planTrip(android.page, { where: 'Lisb', from: 3, to: 7 });
    assert.deepEqual(await android.page.locator('main .trip-tools .btn').allInnerTexts(), ['Copy as text', 'Add to my calendar', 'Open in Google Calendar']);
    const link = android.page.locator('main .trip-tools a.btn');
    assert.equal(await link.getAttribute('target'), '_blank');
    const url = new URL(await link.getAttribute('href'));
    const [aid, s, e] = await android.page.evaluate(() => { const t = Object.values(window.carryOn.store.doc.trips)[0]; return [t.id, ...[t.start, window.carryOn.D.add(t.end, 1)].map(k => k.replace(/-/g, ''))]; });
    assert.equal(url.origin + url.pathname, 'https://calendar.google.com/calendar/render');
    assert.deepEqual(Object.fromEntries(url.searchParams), { action: 'TEMPLATE', text: 'Lisbon', dates: `${s}/${e}`, details: `Your packing list: ${base}#/trip/${aid}`, crm: 'AVAILABLE' });
    await fits(android.page, 'the trip with Open in Google Calendar');
    // Settings' About says so, as Open in Google Calendar sends Google the trip.
    const about = async p => { await p.goto(base + '#/settings'); return (await p.locator('.card', { has: p.locator('h2', { hasText: 'About' }) }).locator('p').first().innerText()).match(/nothing else of yours leaves this browser[^.]*\./)[0]; };
    assert.equal(await about(android.page), 'nothing else of yours leaves this browser unless you tap Open in Google Calendar.');
    await android.ctx.close();
    const both = await phone({ google: fakeGoogle(), userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36' });
    assert.equal(await about(both.page), 'nothing else of yours leaves this browser unless you turn on Google Drive or tap Open in Google Calendar.');
    await both.ctx.close();
    assert.equal(await about(page), 'nothing else of yours leaves this browser unless you tap Open in Google Calendar.', 'a computer');
    for (const [what, one] of appleOnes) {
      assert.equal(await about(one.page), what === 'a Mac' ? 'nothing else of yours leaves this browser unless you tap Open in Google Calendar.' : 'nothing else of yours leaves this browser.', what);
      await one.ctx.close();
    }
    const driveOnly = await phone({ google: fakeGoogle(), userAgent: IPHONE });
    assert.equal(await about(driveOnly.page), 'nothing else of yours leaves this browser unless you turn on Google Drive.');
    await driveOnly.ctx.close();
  }
  // The event's link, opened in a browser that never had the trip (an iPhone's Safari, while Carry On is on its Home
  // Screen with storage of its own): it says so, rather than that the trip was deleted.
  await page.goto(base + '#/trip/t-planned-elsewhere');
  assert.equal(await page.locator('main .empty p').innerText(), 'It isn’t saved in this browser. If you planned it in Carry On on your home screen, open it from there.');
  await page.goto(base + '#/trip/' + id);
  await page.waitForSelector('.pass h1');
  // Under way: no button.
  await page.evaluate(() => { const { store, M, D, render } = window.carryOn, t = Object.values(store.doc.trips)[0]; store.apply(d => M.putTrip(d, { id: t.id, start: D.today() })); render(); });
  assert.deepEqual(await page.locator('main .trip-tools .btn').allInnerTexts(), ['Copy as text']);
  await ctx.close();
}

// ================= From the keyboard =================
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  // The first toast says where to change the list, and goes there. My list says its name in the top bar, and has
  // a way back to Trips, as Settings does.
  assert.equal(await page.locator('header.bar a[href="#/list"]').innerText(), 'My list');
  await page.locator('#toast button', { hasText: 'See it' }).waitFor();
  await wait(500);
  await page.click('#toast button');
  await until(() => page.evaluate(() => location.hash === '#/list'), 'See it to open My list');
  await page.click('main .crumb');
  await until(() => page.evaluate(() => location.hash === '#/'), 'the crumb back to Trips');
  await page.goto(base + '#/settings');
  assert.equal(await page.locator('main .crumb').innerText(), 'Trips');
  // Enter in a text box of a sheet with several presses its main button, in the item editor and the bag editor.
  await page.goto(base + '#/list');
  await page.locator('.edit-row', { hasText: 'Toothpaste' }).click();
  await until(() => sheetOpen(page), 'the item editor');
  await page.fill('.sheet input[type=text] >> nth=0', 'Toothpaste, travel size');
  await page.press('.sheet input[type=text] >> nth=0', 'Enter');
  await until(async () => !(await sheetOpen(page)), 'Enter to save and close the item editor', 2000);
  await drawn(page);
  assert.equal(await page.locator('.edit-row', { hasText: 'Toothpaste, travel size' }).count(), 1, 'the new name saved');
  await page.click('[aria-label="Change Day bag"]');
  await until(() => sheetOpen(page), 'the bag editor');
  await page.fill('.sheet input[type=text] >> nth=0', 'Day pack');
  await page.press('.sheet input[type=text] >> nth=0', 'Enter');
  await until(async () => !(await sheetOpen(page)), 'Enter to save and close the bag editor', 2000);
  assert.ok((await page.locator('.bag.edit h2').allInnerTexts()).includes('DAY PACK'));

  // Arrow keys on the bag picker go through the bags without closing the sheet, each move saying where it is now.
  // Escape closes it, and the toast's Undo puts it back where it was.
  await page.goto(base + '#/');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  const said = () => page.locator('#toast span').innerText();
  await more(page, 'Floss');
  await page.focus('.sheet select');
  await page.keyboard.press('ArrowDown');
  await wait(300);
  assert.ok(await sheetOpen(page), 'the sheet stays open after an arrow key');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'SELECT', 'with the focus on the picker');
  assert.equal(await page.locator('.sheet .moved').innerText(), 'Floss goes in Electronics this trip.');
  assert.match(await page.locator('main .bag', { hasText: 'Electronics' }).innerText(), /Floss/);
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('.sheet .moved').innerText(), 'Floss goes in Documents and money this trip.');
  await page.keyboard.press('Escape');
  await until(async () => !(await sheetOpen(page)), 'Escape to close the sheet');
  await until(async () => (await said()) === 'Floss goes in Documents and money this trip.', 'the toast for the move');
  await toastUndo(page);
  assert.match(await page.locator('main .bag', { hasText: 'Toiletries bag' }).innerText(), /Floss/, 'Undo puts it back');
  // Enter closes it too.
  await more(page, 'Floss');
  await page.focus('.sheet select');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await until(async () => !(await sheetOpen(page)), 'Enter to close the sheet');
  assert.match(await page.locator('main .bag', { hasText: 'Electronics' }).innerText(), /Floss/);
  // The dialog's close event, which puts the focus back on the ⋯ and then says where it went, comes a moment after
  // it closes: once it's said, a press goes where the next lines put the focus, not back to the ⋯.
  await until(async () => (await said()) === 'Floss goes in Electronics this trip.', 'the toast for the move');

  // The page redraws after each press, and the focus stays on what was pressed, so the next Tab goes on from there.
  const focused = () => page.evaluate(() => { const a = document.activeElement; return a === document.body ? 'nothing' : a.getAttribute('aria-label') || a.textContent.trim(); });
  const press = async (locator, key) => { await locator.focus(); await page.keyboard.press(key); };
  await press(page.locator('.seg.mode button', { hasText: 'Coming home' }), 'Enter');
  assert.equal(await focused(), 'Coming home', 'Coming home keeps the focus');
  await press(page.locator('.seg.mode button', { hasText: 'Going' }), 'Space');
  assert.equal(await focused(), 'Going');
  await press(page.locator('.switch input'), 'Space');
  assert.deepEqual(await page.evaluate(() => [document.activeElement.type, document.activeElement.checked]), ['checkbox', true], 'Hide done keeps the focus');
  await page.keyboard.press('Space');
  // Left off from its ⋯: the focus goes on to the next thing in that bag.
  await row(page, 'Razor').locator('.more').focus();
  await page.keyboard.press('Enter');
  await until(() => sheetOpen(page), 'the sheet');
  await press(page.locator('.sheet button', { hasText: 'Leave it off this trip' }), 'Enter');
  await until(async () => !(await sheetOpen(page)), 'the sheet to close');
  assert.equal(await page.evaluate(() => document.activeElement.closest('li')?.querySelector('.name')?.textContent), 'Hairbrush or comb', 'the next thing’s tick');
  // Each Auto, Yes or No redraws the conditions sheet; the focus stays on the one pressed, and closing it goes back
  // to Change.
  await press(page.locator('.needs .btn', { hasText: 'Change' }), 'Enter');
  await until(() => sheetOpen(page), 'the conditions sheet');
  const rain = page.locator('.auto-list li', { has: page.locator('b', { hasText: /^Rain$/ }) });
  await press(rain.locator('button', { hasText: 'Yes' }), 'Enter');
  assert.equal(await focused(), 'Yes');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-pressed')), 'true');
  assert.match(await page.evaluate(() => document.activeElement.closest('li').textContent), /Rain/);
  await page.keyboard.press('Tab');
  assert.equal(await focused(), 'No', 'and Tab goes on to the next one');
  await page.keyboard.press('Shift+Tab');
  await press(rain.locator('button', { hasText: 'Auto' }), 'Space');
  assert.equal(await focused(), 'Auto');
  await page.keyboard.press('Escape');
  // The dialog's close event, which puts the focus back, comes a moment after it closes.
  await until(async () => (await focused()) === 'Change', 'the focus back on Change', 2000);
  // Settings: the laundry stepper and °F/°C.
  await page.goto(base + '#/settings');
  await press(page.locator('[aria-label="One more"]'), 'Enter');
  assert.equal(await focused(), 'One more', 'the laundry + keeps the focus');
  await press(page.locator('.seg button', { hasText: '°C' }), 'Space');
  assert.equal(await focused(), '°C');
  await ctx.close();
}

// ================= Undo from the keyboard =================
// On a computer, Ctrl+Z presses the Undo showing, and a screen reader hears that it can, after something done with a
// key. Reached with Tab instead (it's past the rest of the page), Undo puts the focus back where it was, not at the
// foot of the page. In a text box, Ctrl+Z undoes the typing, as always.
{
  const { ctx, page } = await phone({ desk: true });
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.evaluate(() => {
    window.said = [];
    for (const id of ['said', 'sheetSaid']) new MutationObserver(() => { const t = document.getElementById(id).textContent; if (t) window.said.push(t); }).observe(document.getElementById(id), { childList: true, characterData: true, subtree: true });
  });
  const focusedName = () => page.evaluate(() => document.activeElement.closest('li.row')?.querySelector('.name')?.textContent || document.activeElement.textContent.trim());
  const leaveOff = async name => {
    await row(page, name).locator('.more').focus();
    await page.keyboard.press('Enter');
    await until(() => sheetOpen(page), 'the sheet');
    await page.locator('.sheet button', { hasText: 'Leave it off this trip' }).focus();
    await page.keyboard.press('Enter');
    await until(async () => !(await sheetOpen(page)), 'the sheet to close');
    await page.locator('#toast button').waitFor();
  };
  await leaveOff('Laptop and charger');
  assert.equal(await row(page, 'Laptop and charger').count(), 0, 'off this trip');
  const on = await focusedName();
  assert.equal(on, 'Watch charger', 'the focus on the next thing');
  assert.equal(await page.locator('#toast button').getAttribute('aria-keyshortcuts'), 'Control+Z Meta+Z');
  assert.equal(await page.locator('#toast button').getAttribute('title'), 'Undo (Ctrl+Z)');
  await until(() => page.evaluate(() => window.said.includes('Laptop and charger is off this trip. Control Z undoes it.')), 'the live region to say Ctrl+Z undoes it', 2000);
  // At once, with no wait: the moment Undo ignores taps for is for a tap meant for the list.
  await page.keyboard.press('Control+z');
  assert.equal(await row(page, 'Laptop and charger').count(), 1, 'Ctrl+Z puts it back');
  assert.equal(await page.locator('#toast').isHidden(), true, 'and the toast goes');
  assert.equal(await focusedName(), on, 'the focus where it was');
  // By Tab to Undo, past the rest of the page, and Enter: the focus goes back to the row it was on.
  await leaveOff('Laptop and charger');
  await wait(500);
  let tabs = 0;
  while (!(await page.evaluate(() => document.activeElement.closest('#toast'))) && tabs < 300) { await page.keyboard.press('Tab'); tabs++; }
  assert.ok(tabs < 300, 'Tab reaches Undo');
  assert.equal(await page.evaluate(() => getComputedStyle(document.activeElement).outlineColor === getComputedStyle(document.body).backgroundColor), true, 'its focus ring in the page’s colour, which shows on the toast');
  await page.keyboard.press('Enter');
  assert.equal(await row(page, 'Laptop and charger').count(), 1, 'Undo puts it back');
  assert.equal(await focusedName(), 'Watch charger', 'the focus back on the row, not Add to my calendar');
  // Ctrl+Z in the item editor's Name box undoes the typing, and leaves the toast and what it would undo alone.
  await leaveOff('Laptop and charger');
  await more(page, 'Watch charger');
  await page.click('.sheet >> text=Change it in My list');
  await until(async () => (await page.locator('#sheetTitle').innerText()) === 'WATCH CHARGER', 'the item editor');
  const name = page.locator('.sheet input[type=text] >> nth=0');
  await name.focus();
  await page.keyboard.press('End');
  await page.keyboard.type(' and band');
  assert.equal(await name.inputValue(), 'Watch charger and band');
  await page.keyboard.press('Control+z');
  assert.equal(await name.inputValue(), 'Watch charger', 'the typing undone');
  assert.equal(await page.locator('#toast').isHidden(), false, 'the toast still there');
  assert.equal(await row(page, 'Laptop and charger').count(), 0, 'still off this trip');
  await closeSheet(page);
  // After a tap, nothing new is said.
  await page.locator('#toast button').click();
  await row(page, 'Phone charger').locator('.more').click();
  await until(() => sheetOpen(page), 'the sheet');
  await page.click('.sheet >> text=Leave it off this trip');
  await until(() => page.evaluate(() => window.said.at(-1) === 'Phone charger is off this trip.'), 'the toast alone after a click', 2000);
  await ctx.close();
}

// ================= A weather strip the keyboard can scroll =================
// On a computer a long trip's days are wider than the page: Tab reaches the strip and the arrow keys scroll it, as
// Safari wouldn't by itself, and it stays reachable when the page is drawn again. One that fits isn't a stop for Tab.
{
  const { ctx, page } = await phone({ desk: true });
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D, render } = window.carryOn, t0 = D.today(), lis = { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 };
    store.apply(d => M.putTrip(d, { id: 'long', place: lis, start: D.add(t0, 1), end: D.add(t0, 16), travel: 'fly', name: '' }));
    store.apply(d => M.putTrip(d, { id: 'short', place: lis, start: D.add(t0, 1), end: D.add(t0, 5), travel: 'fly', name: '' }));
    render();
  });
  const strip = page.locator('.wx-days:not(.wait)');
  await page.goto(base + '#/trip/long');
  await strip.locator('li').first().waitFor();
  await until(() => strip.evaluate(el => el.getAttribute('tabindex') === '0'), 'the long strip to take the focus');
  assert.ok(await strip.evaluate(el => el.scrollWidth > el.clientWidth), 'wider than its room');
  await page.locator('.wx-at .icon-btn').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'wxDays', 'Tab reaches the strip');
  assert.equal(await strip.evaluate(el => getComputedStyle(el).outlineOffset), '-3px', 'its ring inside it');
  await page.keyboard.press('ArrowRight');
  await until(() => strip.evaluate(el => el.scrollLeft > 0), 'the arrow key to scroll it');
  await page.evaluate(() => window.carryOn.render());
  assert.equal(await page.evaluate(() => document.activeElement.id), 'wxDays', 'still there after the page is drawn again');
  await page.goto(base + '#/trip/short');
  await strip.locator('li').first().waitFor();
  await wait(100);
  assert.equal(await strip.evaluate(el => [el.scrollWidth > el.clientWidth, el.getAttribute('tabindex')].join()), 'false,', 'a strip that fits is no stop for Tab');
  await ctx.close();
}

// ================= On a phone: sheets hold still =================
{
  const { ctx, page } = await phone({ mobile: true });
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.waitForSelector('.wx-days:not(.wait) li');
  // A finger dragged up the screen, as Chrome on a phone gets it.
  const cdp = await ctx.newCDPSession(page);
  const drag = async (y0, y1) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: y0 }] });
    for (let i = 1; i <= 12; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195, y: y0 + (y1 - y0) * i / 12 }] }); await wait(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await wait(300);
  };
  const y = () => page.evaluate(() => Math.round(scrollY));
  // Where the page comes to rest, once a flick has run out.
  const still = async () => { let last = -1, same = 0; while (same < 3) { const now = await y(); same = now === last ? same + 1 : 0; last = now; await wait(100); } return last; };
  await page.evaluate(() => scrollTo(0, 300));
  await drag(780, 380);
  assert.ok(await still() > 500, 'a drag on the page scrolls it');
  // Dragging on past the end of a sheet's own scrolling, or on the dimmed page around it, leaves the trip where it
  // was, so closing the sheet goes back to the same place.
  await page.evaluate(() => scrollTo(0, 300));
  await still();
  await page.locator('.needs-head .btn').evaluate(b => b.click());
  await until(() => sheetOpen(page), 'the conditions sheet');
  let at = await y();
  for (let i = 0; i < 4; i++) await drag(780, 380);
  assert.ok(await page.evaluate(() => document.getElementById('sheet').scrollTop) > 0, 'the sheet scrolls');
  await closeSheet(page);
  assert.equal(await still(), at, 'the trip stays put behind the conditions sheet');
  await page.evaluate(() => scrollTo(0, 1500));
  await still();
  await page.locator('main li.row .more').nth(8).evaluate(b => b.click());
  await until(() => sheetOpen(page), 'a row’s sheet');
  at = await y();
  await drag(800, 600);
  await drag(150, 450);
  assert.ok(await sheetOpen(page), 'a drag on the dimmed page doesn’t close the sheet');
  await closeSheet(page);
  assert.equal(await still(), at, 'the trip stays put behind a row’s sheet');
  await ctx.close();
}

// ================= On a phone: fields stay clear of the keyboard =================
// Chrome on Android makes the page shorter while the keyboard is up (index.html asks it to: interactive-widget), so
// the keyboard here is the window getting shorter, with the focus in a field. iPhones put the keyboard over the page
// instead, which this doesn't check.
{
  const { ctx, page } = await phone({ mobile: true });
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/list');
  // What's at the middle of the field with the focus (or near the bottom of a text area, where the typing is).
  const clear = () => page.evaluate(() => {
    const f = document.activeElement, r = f.getBoundingClientRect();
    const y = f.tagName === 'TEXTAREA' ? Math.min(r.bottom - 8, innerHeight - 2) : r.top + r.height / 2;
    const at = document.elementFromPoint(r.left + 20, y);
    return at === f || f.contains(at) ? 'the field' : `${at?.closest('.sheet-top, .sheet-actions')?.className || at?.tagName} over ${f.tagName} at ${Math.round(r.top)}–${Math.round(r.bottom)}`;
  });
  const keyboard = async (w, h) => { await page.setViewportSize({ width: w, height: h }); await wait(300); };
  // An occasion you have opens without the keyboard, which would cover its icons and Delete; a new one is typed
  // straight into.
  await page.locator('main .chip', { hasText: / Work$/ }).tap();
  await until(() => sheetOpen(page), 'the occasion');
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'H2', 'nothing to type in has the focus');
  await closeSheet(page);
  await page.locator('main .chip', { hasText: 'Add one' }).tap();
  await until(() => sheetOpen(page), 'a new occasion');
  assert.equal(await page.evaluate(() => document.activeElement.placeholder), 'Wedding', 'Name has the focus');
  await closeSheet(page);
  const tapNote = async () => {
    await until(() => sheetOpen(page), 'the item editor');
    const note = page.locator('#sheet textarea.note-box');
    await note.tap();
    assert.equal(await page.evaluate(() => document.activeElement.placeholder), 'Shows under it on the list');
  };
  await page.locator('.edit-row', { hasText: 'Toothpaste' }).tap();
  await tapNote();
  await keyboard(390, 508);
  assert.equal(await clear(), 'the field', 'Note clear of the Save bar with the keyboard up');
  // A long note reads whole while it's typed, two lines or more; Enter still saves it, as one line.
  const long = 'In the seat pocket on the plane, not the overhead bin, so they come off with you';
  await page.keyboard.type(long);
  assert.deepEqual(await page.evaluate(() => { const f = document.activeElement, lh = parseFloat(getComputedStyle(f).lineHeight); return [f.tagName, f.scrollHeight <= f.clientHeight + 1, Math.round((f.clientHeight - 20) / lh) >= 2]; }), ['TEXTAREA', true, true], 'the whole note in view, on two lines or more');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Enter');
  await until(async () => !(await sheetOpen(page)), 'Enter to save');
  assert.equal(await page.locator('.edit-row', { hasText: 'Toothpaste' }).locator('small').first().innerText(), long);
  await keyboard(390, 844);
  // On its side, the keyboard leaves very little room, and the title and the Save bar scroll with the rest.
  await keyboard(844, 390);
  await page.locator('.edit-row', { hasText: 'Toothpaste' }).tap();
  await tapNote();
  await keyboard(844, 190);
  assert.equal(await clear(), 'the field', 'Note clear of the Save bar on its side');
  await page.locator('#sheet input[type=text]').first().focus();
  await keyboard(844, 189);
  assert.equal(await clear(), 'the field', 'Name clear of the title on its side');
  await keyboard(390, 844);
  await closeSheet(page);
  // Typing a long list into the paste box: the line being typed stays above Next.
  await page.locator('.btn', { hasText: 'Paste a list' }).tap();
  await until(() => sheetOpen(page), 'the paste sheet');
  await keyboard(390, 508);
  await page.keyboard.type(Array.from({ length: 16 }, (_, i) => `- Thing number ${i + 1}`).join('\n'));
  await wait(200);
  assert.equal(await clear(), 'the field', 'the line being typed clear of Next');
  // A long name takes at most two lines at the top of the sheet; the Name box has all of it.
  await keyboard(390, 844);
  await closeSheet(page);
  await page.locator('.edit-row', { hasText: 'Toothpaste' }).tap();
  await until(() => sheetOpen(page), 'the item editor');
  await page.fill('#sheet input[type=text] >> nth=0', 'Toothpaste in the small tube that fits the clear bag for the airport line');
  await page.click('#sheet .btn.primary');
  await until(async () => !(await sheetOpen(page)), 'Save');
  await page.locator('.edit-row', { hasText: 'Toothpaste in the small tube' }).tap();
  await until(() => sheetOpen(page), 'the item editor');
  const lines = await page.locator('#sheetTitle').evaluate(t => Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight)));
  assert.equal(lines, 2, 'the title takes two lines');
  assert.equal(await page.inputValue('#sheet input[type=text] >> nth=0'), 'Toothpaste in the small tube that fits the clear bag for the airport line');
  await closeSheet(page);
  // Adding to My list with the keyboard up on a small phone (360 x 740, 450 tall with it): the box keeps the focus for
  // the next thing, and what's said about the one added shows under the top bar, clear of the box.
  await keyboard(360, 450);
  const add = page.locator('input[data-key="add:s-clothes"]');
  await add.tap();
  await add.fill('Swim goggles');
  // Just above the keyboard, where a phone puts the box being typed in.
  await add.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().bottom + 4 - innerHeight));
  await page.keyboard.press('Enter');
  await page.locator('#toast:not([hidden])').waitFor();
  await wait(300);
  const [box, said] = await page.evaluate(() => [document.activeElement, document.getElementById('toast')].map(el => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), key: el.dataset.key }; }));
  assert.equal(box.key, 'add:s-clothes', 'the box keeps the focus');
  assert.ok(box.top >= 0 && box.bottom <= 450, `and stays in sight, with the new thing above it (${box.top}–${box.bottom})`);
  assert.match(await page.locator('#toast').innerText(), /^Swim goggles: only when/);
  assert.ok(said.bottom <= box.top || said.top >= box.bottom, `the toast (${said.top}–${said.bottom}) clear of the box (${box.top}–${box.bottom})`);
  assert.ok(said.top >= await page.evaluate(() => document.querySelector('.bar').getBoundingClientRect().bottom), 'under the top bar');
  // A thing's editor there, with the keyboard up: Save stays in reach at the foot of the sheet.
  await page.evaluate(() => { document.getElementById('toast').hidden = true; });
  await page.locator('.edit-row', { hasText: 'Belt' }).tap();
  await until(() => sheetOpen(page), 'the item editor');
  await page.locator('#sheet input[type=text]').first().focus();
  await wait(200);
  const save = await page.locator('#sheet .sheet-actions').evaluate(el => [Math.round(el.getBoundingClientRect().bottom), innerHeight, getComputedStyle(el).position]);
  assert.ok(save[0] <= save[1], `Save in reach (${save[0]} in ${save[1]})`);
  assert.equal(save[2], 'sticky');
  await closeSheet(page);
  // Plan a trip, with the keyboard up: a stop's places come up above it, its box still under the top bar, while
  // Where to?, at the top of the form, has room for them as it is.
  await keyboard(390, 844);
  await page.goto(base + '#/new');
  await page.locator('#where').tap();
  await keyboard(390, 508);
  await page.keyboard.type('Lis');
  await page.locator('.results button', { hasText: 'Lisbon District' }).waitFor();
  assert.equal(await page.evaluate(() => scrollY), 0, 'Where to? leaves the page where it is');
  await page.locator('.results button', { hasText: 'Lisbon District' }).tap();
  await page.locator('.add-stop').tap();
  await page.keyboard.type('Por');
  await page.locator('.stop .results button', { hasText: 'without looking it up' }).waitFor();
  const [places, stopBox, bar] = await page.evaluate(() => [document.querySelector('.stop .results').getBoundingClientRect().bottom, document.activeElement.getBoundingClientRect().top, document.querySelector('.bar').getBoundingClientRect().bottom]);
  assert.ok(places <= 508, `the stop's places above the keyboard (to ${Math.round(places)} of 508)`);
  assert.ok(stopBox >= bar, `its box under the top bar (${Math.round(stopBox)}, the bar to ${Math.round(bar)})`);
  await keyboard(390, 844);
  await ctx.close();
}

// ================= On an iPhone: a sheet sits above the keyboard =================
// Safari on an iPhone puts the keyboard over the page, and the page stays as tall: only what's in view
// (window.visualViewport) gets shorter, and moves down when Safari scrolls the field into view. Here that's a
// stand-in, as Chromium makes the page itself shorter. Not checked on a real iPhone.
{
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const inView = () => {
    const vv = new EventTarget();
    vv.offsetTop = 0; vv.scale = 1; vv.shown = null;
    Object.defineProperty(vv, 'height', { get: () => vv.shown ?? innerHeight });
    Object.defineProperty(window, 'visualViewport', { get: () => vv, configurable: true });
    // The keyboard comes up, px tall, with what's in view scrolled down by top; keyboard(0) puts it away.
    window.keyboard = (px, top = 0) => { vv.shown = px ? innerHeight - px : null; vv.offsetTop = px ? top : 0; vv.dispatchEvent(new Event('resize')); vv.dispatchEvent(new Event('scroll')); };
  };
  const nextAt = page => page.evaluate(() => { const r = document.querySelector('#sheet .sheet-actions .btn.primary').getBoundingClientRect(), s = document.getElementById('sheet').getBoundingClientRect(); return { next: Math.round(r.bottom), top: Math.round(s.top), bottom: Math.round(s.bottom) }; });
  const kbd = (page, px, top) => page.evaluate(([px, top]) => window.keyboard(px, top), [px, top]);
  const { ctx, page } = await phone({ mobile: true, userAgent: IPHONE, init: inView });
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/list');
  await page.locator('.btn', { hasText: 'Paste a list' }).tap();
  await until(() => sheetOpen(page), 'the paste sheet');
  // Once it has slid up.
  await page.evaluate(() => Promise.all(document.getElementById('sheet').getAnimations().map(a => a.finished)));
  await page.keyboard.type('Toiletries:\n- Toothbrush\n- Floss\n');
  // A 336 px keyboard on a 390 x 844 phone: Next just above it.
  await kbd(page, 336, 0);
  let at = await nextAt(page);
  assert.ok(at.bottom === 508 && at.next <= 508 && at.next >= 508 - 70, `the sheet on the keyboard, Next just above it (sheet ${at.top}–${at.bottom}, Next to ${at.next})`);
  assert.ok(at.top >= 0, 'the sheet’s top in view');
  // Safari scrolls what's in view down 120 px to show the field: the sheet stays within it.
  await kbd(page, 336, 120);
  at = await nextAt(page);
  assert.ok(at.top >= 120 && at.bottom === 628, `within what's in view (sheet ${at.top}–${at.bottom} in 120–628)`);
  // The keyboard goes: the sheet is back at the foot of the screen.
  await kbd(page, 0);
  assert.equal((await nextAt(page)).bottom, 844);
  await kbd(page, 336, 0);
  await closeSheet(page);
  assert.equal(await page.evaluate(() => document.getElementById('sheet').classList.contains('kb') || !!document.getElementById('sheet').style.getPropertyValue('--kb')), false, 'nothing left on the sheet once closed');
  // Without anything being typed into (a sheet opened with the keyboard still going down), it isn't lifted.
  await page.locator('.edit-row', { hasText: 'Belt' }).tap();
  await until(() => sheetOpen(page), 'the item editor');
  await page.evaluate(() => Promise.all(document.getElementById('sheet').getAnimations().map(a => a.finished)));
  await kbd(page, 336, 0);
  assert.equal((await nextAt(page)).bottom, 844, 'nothing typed into, nothing lifted');
  await page.locator('#sheet input[type=text]').first().focus();
  assert.equal((await nextAt(page)).bottom, 508, 'Name tapped: Save above the keyboard');
  await kbd(page, 0);
  await closeSheet(page);
  await ctx.close();
  // On Android, Chrome makes the page shorter instead, and a shorter view alone (zoomed in, say) lifts nothing.
  const android = await phone({ mobile: true, init: inView });
  await android.page.click('text=Start with a starter list');
  await android.page.goto(base + '#/list');
  await android.page.locator('.btn', { hasText: 'Paste a list' }).tap();
  await until(() => sheetOpen(android.page), 'the paste sheet');
  await android.page.evaluate(() => Promise.all(document.getElementById('sheet').getAnimations().map(a => a.finished)));
  await kbd(android.page, 336, 0);
  assert.equal((await nextAt(android.page)).bottom, 844, 'not on Android');
  await android.ctx.close();
}

// ================= Things that move, once =================
// render() draws the page afresh after every tap, so something that moves has to be marked for just the one redraw.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  // What starts moving in the frames after fn runs in the page.
  const moves = fn => page.evaluate(async fn => {
    await new Promise(r => setTimeout(r, 400)); // anything already moving has stopped
    const seen = new Set(), names = () => document.getAnimations().forEach(a => seen.add(`${a.animationName || a.transitionProperty} ${a.effect.target.closest?.('[id], li, .progress')?.className || a.effect.target.id}`.trim()));
    eval(fn)();
    for (let i = 0; i < 6; i++) { await new Promise(r => requestAnimationFrame(r)); names(); }
    return [...seen].sort();
  }, fn.toString());
  const shoes = '() => [...document.querySelectorAll("main li.row")].find(li => li.querySelector(".name").textContent === "Shoes").querySelector(".tick").click()';
  // A tick pops its box and slides the meter; the redraw after it, and one on its own, move nothing.
  assert.deepEqual(await moves(shoes), ['tick-pop row done just', 'width progress']);
  assert.deepEqual(await moves('() => window.carryOn.render()'), []);
  await until(async () => (await moves('() => {}')).length === 0, 'the list to settle');
  // A sheet slides up over a page that dims, once: drawn again while open, it stays put.
  const opened = await moves('() => document.querySelector(".needs-head .btn").click()');
  assert.ok(opened.includes('sheet-up sheet wide') && opened.includes('fade sheet wide'), `the sheet slides up, and the page dims (${opened})`);
  assert.deepEqual(await moves('() => document.querySelector("#sheet [data-k=\'rain\'] button").click()'), []);
  await closeSheet(page);
  // A toast comes up from the bottom.
  await more(page, 'Belt');
  await page.click('text=Leave it off this trip');
  await until(async () => !(await sheetOpen(page)), 'the sheet to close');
  assert.ok((await moves('() => { const t = document.getElementById("toast"); t.hidden = true; void t.offsetWidth; t.hidden = false; }')).includes('toast-in toast'));
  // Finishing the packing pops the tick, and with the boarding pass on the screen, thumps its stamp down at once.
  const ticks = (rest, shoes) => page.evaluate(([rest, shoes]) => {
    const { store, M, R, render } = window.carryOn, id = location.hash.split('/')[2], p = R.plan(store.doc, store.doc.trips[id], 'go');
    const rows = p.groups.concat(p.tasks).flatMap(g => g.rows);
    store.apply(d => M.mark(M.markAll(d, id, rows.filter(r => r.name !== 'Shoes').map(r => r.key), rest), id, rows.find(r => r.name === 'Shoes').key, shoes));
    render();
  }, [rest, shoes]);
  await ticks(1, 0);
  await page.evaluate(() => scrollTo(0, 0));
  const finish = await moves(shoes);
  assert.deepEqual(finish.filter(m => m.startsWith('tick-pop')), ['tick-pop row done just'], 'the check waits for the bags to fold');
  assert.ok(finish.includes('stamp-thump'), `the stamp thumps down (${finish})`);
  // The check by All packed, and on the one line, pop as the bags fold, a moment later.
  const folded = await page.evaluate(async () => {
    const frame = () => new Promise(r => requestAnimationFrame(r)), seen = new Set();
    for (let i = 0; i < 300 && !document.querySelector('main .all-bags'); i++) await frame();
    for (let i = 0; i < 6; i++) { document.getAnimations().forEach(a => seen.add(`${a.animationName} ${a.effect.target.closest('.all-bags, .progress, li')?.className.split(' ')[0] || ''}`.trim())); await frame(); }
    return [...seen].sort();
  });
  assert.deepEqual(folded, ['tick-pop all-bags', 'tick-pop progress'], 'the check pops as the bags fold, and nothing else moves');
  // Once: a redraw after leaves them still.
  assert.deepEqual(await moves('() => window.carryOn.render()'), []);
  // With less motion asked for, nothing moves at all.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await ticks(0, 0);
  assert.deepEqual(await moves(shoes), []);
  assert.deepEqual(await moves('() => document.querySelector(".needs-head .btn").click()'), []);
  await ctx.close();
}

// ================= A luggage tag opens into its boarding pass =================
// Tapping a luggage tag, the trip's name slides and grows from the tag into the boarding pass while the rest fades
// across, about a quarter of a second, and back on ‹ Trips: a view transition. A redraw on its own during it (a
// forecast landing) waits till it's over. Back, other screens and less motion are a cut, as before.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.waitForSelector('.wx-days:not(.wait) li');
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  // Each view transition the page starts: what moved in it, and for how long.
  await page.evaluate(() => {
    window.slides = [];
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = cb => {
      const t = start(cb), s = { t, moved: [] };
      window.slides.push(s);
      t.ready.then(() => { s.readyAt = performance.now(); s.moved = [...new Set(document.getAnimations().map(a => a.effect.pseudoElement).filter(Boolean))].sort(); }, () => { s.skipped = true; });
      t.finished.then(() => { s.doneAt = performance.now(); });
      return t;
    };
  });
  const slides = () => page.evaluate(() => window.slides.map(s => ({ moved: s.moved, ms: s.doneAt && s.readyAt ? Math.round(s.doneAt - s.readyAt) : null, skipped: !!s.skipped })));
  const over = n => until(async () => (await page.evaluate(n => window.slides.length >= n && !!window.slides[n - 1].doneAt, n)), `slide ${n} over`);
  // Named to move on its own (the page itself is always 'root').
  const named = () => page.evaluate(() => [...document.querySelectorAll('body *')].filter(el => getComputedStyle(el).viewTransitionName !== 'none').length);
  await page.click('.tag-card');
  await page.waitForSelector('.pass h1');
  const steps = await page.evaluate(() => history.length);
  await over(1);
  let s = (await slides())[0];
  assert.ok(s.moved.includes('::view-transition-group(trip-name)') && s.moved.includes('::view-transition-old(root)'), `the name moves and the rest fades (${s.moved})`);
  assert.ok(!s.skipped && s.ms >= 200, `about a quarter of a second (${s.ms} ms)`);
  assert.deepEqual(await page.evaluate(() => [document.activeElement.tagName, document.activeElement.textContent]), ['H1', 'Lisbon'], 'the focus on the name, as before');
  assert.equal(await named(), 0, 'nothing named once it’s over');
  // ‹ Trips: back into the tag, a step back as before.
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  await over(2);
  s = (await slides())[1];
  assert.ok(s.moved.includes('::view-transition-group(trip-name)') && !s.skipped && s.ms >= 200, `back into the tag (${JSON.stringify(s)})`);
  assert.equal(await page.evaluate(() => history.length), steps, '‹ Trips steps back');
  // A forecast landing as it opens is drawn once it's open, not over it.
  await page.click('.tag-card');
  await until(() => page.evaluate(() => window.slides.length === 3), 'the third slide');
  const drawnLate = await page.evaluate(async () => {
    const t = window.slides[2].t;
    await t.ready;
    const h1 = document.querySelector('.pass h1');
    window.carryOn.redraw();
    await t.finished;
    const same = h1.isConnected;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return [same, !h1.isConnected];
  });
  assert.deepEqual(drawnLate, [true, true], 'not drawn over the slide, and drawn after it');
  await over(3);
  s = (await slides())[2];
  assert.ok(!s.skipped && s.ms >= 200, `the slide ran its course (${s.ms} ms)`);
  // Back is a cut (an iPhone's swipe slides the page itself), and so are other screens.
  await page.goBack();
  await page.waitForSelector('.tag-card');
  await page.click('.bar-link');
  await page.waitForSelector('.bag.edit');
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  assert.equal((await slides()).length, 3, 'no slide for Back or My list');
  // With less motion asked for, the tag cuts to the trip.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.click('.tag-card');
  await page.waitForSelector('.pass h1');
  await page.click('.crumb');
  await page.waitForSelector('.tag-card');
  assert.equal((await slides()).length, 3, 'no slide with less motion');
  assert.equal(await named(), 0);
  await ctx.close();
}

// ================= Big enough to tap =================
// The Web Content Accessibility Guidelines ask for 44 by 44 CSS px (WCAG 2.2, 2.5.5 Target Size, Enhanced); chips and
// small buttons look 40 tall, as much as the look allows, but take a tap 44 tall, and everything is well over the 24
// of 2.5.8.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  await page.waitForSelector('.wx-days:not(.wait) li');
  await page.click('.left-head');
  const under = (sel, w, h) => page.evaluate(([sel, w, h]) => [...document.querySelectorAll(sel)].filter(el => el.getClientRects().length)
    .map(el => { const r = el.getBoundingClientRect(); return [el.getAttribute('aria-label') || el.textContent.trim(), Math.round(r.width), Math.round(r.height)]; })
    .filter(([, rw, rh]) => rw < w || rh < h), [sel, w, h]);
  assert.deepEqual(await under('main .crumb, main .mode button, main label.switch, main .row .more, main .bag-done', 44, 44), []);
  assert.deepEqual(await under('main .btn.small, main .chip', 0, 40), []);
  // A tap just inside 44 px tall, centred on one that looks smaller, still reaches it (one that looks 40 tall reaches 2 px
  // above and below), each brought to the middle of the screen first, as only what's on the screen can be found by where
  // it is.
  const missed = sel => page.evaluate(sel => [...document.querySelectorAll(sel)].filter(el => el.getClientRects().length).flatMap(el => {
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect(), x = r.left + Math.min(r.width / 2, 20), out = (44 - r.height) / 2 - 0.25;
    const hit = y => { const at = document.elementFromPoint(x, y); return at === el || el.contains(at); };
    return hit(r.top - out) && hit(r.bottom + out) ? [] : [el.getAttribute('aria-label') || el.textContent.trim()];
  }), sel);
  // Opening Left off scrolled down, which tucks the row of bags away under the top bar, untappable on purpose, and
  // the scrolls above all happen before the page hears of any: so from the top, with the row back in its place.
  await page.evaluate(() => window.scrollTo(0, 0));
  await until(() => page.evaluate(() => !document.querySelector('main .jump').matches('.tucked, .stuck')), 'the row of bags in its place');
  assert.deepEqual(await missed('main .jump .chip, main .needs .chip, main .btn.small'), [], 'chips and small buttons on the trip');
  await page.evaluate(() => window.scrollTo(0, 0));
  await drawn(page);
  // The weather's and each bag's small round buttons look 36 across, but take a tap 44 across.
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('main .icon-btn.small')].map(b => b.offsetWidth - 2 * parseFloat(getComputedStyle(b, '::before').left)).filter(w => w < 44)), []);
  await page.click('.needs-head .btn');
  await until(() => sheetOpen(page), 'the conditions sheet');
  assert.deepEqual(await under('#sheet .seg.tiny button', 48, 40), [], 'Auto, Yes and No');
  assert.deepEqual(await under('#sheet .seg:not(.tiny) button, #sheet .sheet-top .icon-btn', 0, 44), []);
  assert.deepEqual(await under('#sheet .chip', 0, 40), []);
  assert.deepEqual(await missed('#sheet .seg.tiny button, #sheet .chip'), [], 'Auto, Yes and No, and the chips, in the sheet');
  await closeSheet(page);
  // My list: a bag's Change, Add, the occasions, and a bag's icons.
  await page.goto(base + '#/list');
  await page.waitForSelector('.bag.edit');
  assert.deepEqual(await missed('main .jump .chip, main .btn.small, main .chips .chip'), [], 'on My list');
  await page.locator('.bag.edit .bag-head .btn').first().click();
  await until(() => sheetOpen(page), 'the bag editor');
  assert.deepEqual(await missed('#sheet .icon-pick button'), [], 'the icon picker');
  await closeSheet(page);
  await page.goBack();
  await page.waitForSelector('.pass h1');
  await page.click('text=Add something for this trip');
  await until(() => sheetOpen(page), 'the sheet');
  assert.deepEqual(await under('#sheet label.check', 0, 44), [], 'Put it on my list for every trip');
  await ctx.close();
}

// ================= Safari's week, and Carry On on the Home Screen =================
// Safari on an iPhone, iPad or Mac clears what a site keeps after a week of not opening it, so in a Safari tab with
// Google Drive off, Trips says so until it's put away, and so do the first screen and Settings' Backup card. Carry On
// on the Home Screen keeps a list of its own: before it has one, it says how to bring the list and trips over from
// Safari. Nothing changes in other browsers.
{
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  const week = 'Safari clears what websites keep when you don’t open them for a week. Add Carry On to your Home Screen, or turn on Google Drive, to keep your list.';
  const noAccount = page => page.locator('.welcome p', { hasText: 'No account' }).innerText();
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g, userAgent: `${IPHONE} Version/17.5 Mobile/15E148 Safari/604.1` });
  assert.equal(await noAccount(page), `No account. ${week}`);
  assert.equal(await page.locator('.home-copy').count(), 0, 'a Safari tab isn’t the Home Screen copy');
  await page.click('text=Start with a starter list');
  await page.waitForSelector('text=No trips yet.');
  const line = page.locator('main .notice');
  assert.equal(await line.locator('p').innerText(), week);
  await fits(page, 'Trips with Safari’s week');
  // Its Google Drive part opens Settings at the Drive card, which says what it does (not how to bring a list back).
  await line.locator('a').click();
  await page.waitForSelector('.card.drive h2');
  assert.equal(await page.locator('.card.drive h2').innerText(), 'SAVE ACROSS DEVICES');
  await until(async () => Math.abs(await page.locator('.card.drive').evaluate(el => el.getBoundingClientRect().top - document.querySelector('.bar').offsetHeight - 12)) <= 2, 'the Drive card under the top bar');
  assert.match(await page.locator('.card', { has: page.locator('h2', { hasText: /^Backup$/i }) }).innerText(), new RegExp(week.replace(/[.?]/g, '\\$&')));
  // With Google Drive on, nothing is said.
  await page.click('text=Save to Google Drive');
  await until(() => page.evaluate(() => document.getElementById('cloud').dataset.s === 'ok'), 'Drive on');
  assert.equal(await page.locator('.card', { has: page.locator('h2', { hasText: /^Backup$/i }) }).locator('p:visible', { hasText: 'Safari clears' }).count(), 0, 'not on the Backup card with Drive on');
  await page.click('.brand');
  await page.waitForSelector('text=No trips yet.');
  assert.equal(await line.count(), 0, 'no line with Drive on');
  await page.goto(base + '#/settings');
  await confirmTwice(page.locator('.card.drive .btn.quiet'), 'Tap again to stop');
  await until(async () => (await page.locator('.card.drive h2').innerText()) === 'SAVE ACROSS DEVICES', 'Drive off');
  await page.click('.brand');
  // Put away, it stays away on this device. Put away from the keyboard, the focus goes to Trips, just above it.
  await line.locator('button').focus();
  await page.keyboard.press('Enter');
  await until(async () => (await line.count()) === 0, 'the line to go');
  assert.equal(await page.evaluate(() => `${document.activeElement.tagName} ${document.activeElement.textContent}`), 'H1 Trips', 'the focus on Trips');
  await page.reload();
  await page.waitForSelector('text=No trips yet.');
  assert.equal(await line.count(), 0, 'still away after a reload');
  await ctx.close();
  // Carry On on the Home Screen, before it has a list. (There, an iPhone says neither Version/ nor Safari/.)
  const app = await phone({ userAgent: `${IPHONE} Mobile/15E148`, init: () => Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }) });
  assert.equal(await app.page.locator('.home-copy').innerText(), 'Started in Safari? Carry On on your Home Screen keeps a list of its own. In Safari, open My list, tap Send my list as a link and Copy the link, then come back here and use Paste my own list. A link carries the list but not trips: for those, use Save a backup in Carry On’s Settings in Safari, then Restore from a backup in Settings here.');
  assert.equal(await noAccount(app.page), 'No account. Your list stays on this device.');
  await fits(app.page, 'the Home Screen copy’s first screen');
  await app.page.click('text=Start with a starter list');
  await app.page.waitForSelector('text=No trips yet.');
  assert.equal(await app.page.locator('main .notice').count(), 0);
  await app.ctx.close();
  // Safari on a Mac keeps web apps in the Dock (here without Google Drive, which this address doesn't offer).
  const mac = await phone({ desk: true, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15' });
  assert.equal(await noAccount(mac.page), 'No account. Safari clears what websites keep when you don’t open them for a week. Add Carry On to the Dock to keep your list.');
  await mac.ctx.close();
  // Chrome on an iPhone isn't Safari.
  const chrome = await phone({ userAgent: `${IPHONE} CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1` });
  assert.equal(await noAccount(chrome.page), 'No account. Your list stays on this device.');
  await chrome.page.click('text=Start with a starter list');
  await chrome.page.waitForSelector('text=No trips yet.');
  assert.equal(await chrome.page.locator('main .notice').count(), 0);
  await chrome.ctx.close();
}

// ================= A save that fails stands out =================
// When this browser won't save (its storage full), a line under the top bar says so, with the time from when, and
// stays: the toast that comes with a change in the same tap doesn't cover it, and what another tab saves meanwhile is
// added to what's on screen rather than taking its place. Once saving works again, the next change saves it all.
// A browser that keeps nothing for sites says so on the first screen, before anything is tapped.
{
  const { ctx, page } = await phone();
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn;
    store.apply(d => M.putTrip(d, { id: 'full', place: { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 }, start: D.add(D.today(), 3), end: D.add(D.today(), 7), travel: 'fly', name: '' }));
    location.hash = '#/trip/full';
  });
  await page.waitForSelector('.pass h1');
  const line = page.locator('.bar .save-fail');
  assert.equal(await line.count(), 0, 'no line while saving works');
  // From here on, the list doesn't fit in this browser's storage.
  await page.evaluate(() => {
    const real = window.realSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k === 'carry-on') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); return real.call(this, k, v); };
  });
  await tickRow(page, 'Toothbrush');
  await line.waitFor();
  const at = await page.evaluate(() => new Date(window.carryOn.store.failing.since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  assert.equal(await line.innerText(), `Carry On can’t save in this browser: storage is full. Changes since ${at} go when this page closes. Save a backup in Settings.`);
  assert.equal(await line.getAttribute('role'), 'alert', 'a screen reader hears it when it comes');
  assert.equal(await line.locator('a').getAttribute('href'), '#/settings');
  assert.ok(await page.locator('#toast').isHidden() || !/storage|saved/.test(await page.locator('#toast').innerText()), `not a toast: ${await page.locator('#toast').innerText()}`);
  // Deleting a bag: its own toast, with Undo, and the line stays above it all.
  await page.goto(base + '#/list');
  await page.click('[aria-label="Change Electronics"]');
  await confirmTwice(page.locator('.sheet .btn.danger-quiet'));
  await until(async () => /^Electronics deleted\./.test(await page.locator('#toast').innerText()), 'the bag’s own toast');
  assert.equal(await line.isVisible(), true, 'the line stays with the toast');
  assert.ok((await line.boundingBox()).y < 140, 'under the top bar');
  await page.evaluate(() => window.scrollTo(0, 600));
  assert.ok((await line.boundingBox()).y < 140, 'and stays there as the page scrolls');
  // Another tab changes Temperatures to °C: it's here too, and Electronics stays deleted on screen, the tick ticked.
  const other = await ctx.newPage();
  await other.goto(base + '#/settings');
  await other.locator('.seg button', { hasText: '°C' }).click();
  await until(() => page.evaluate(() => window.carryOn.R.units(window.carryOn.store.doc) === 'C'), 'the other tab’s change here');
  await page.evaluate(() => window.carryOn.render());
  assert.ok(!(await page.locator('.bag.edit h2').allInnerTexts()).includes('ELECTRONICS'), 'Electronics stays deleted on screen');
  assert.equal(await page.evaluate(() => window.carryOn.store.doc.trips.full.marks['p:s-toiletries-toothbrush']?.v), 1, 'the tick stays');
  assert.equal(await line.isVisible(), true);
  // Save a backup, as the line says, has it all.
  assert.equal(await page.evaluate(() => { const { M, store } = window.carryOn; return M.gone(M.cleanDoc(JSON.parse(store.backup())).bags['s-electronics']); }), true, 'a backup has what couldn’t be saved');
  await other.close();
  // Saving works again: the next change saves everything, and the line goes.
  await page.evaluate(() => { Storage.prototype.setItem = window.realSetItem; });
  await page.goto(base + '#/trip/full');
  await tickRow(page, 'Belt');
  await until(async () => (await line.count()) === 0, 'the line to go');
  const saved = await page.evaluate(() => { const { M, R } = window.carryOn, d = M.cleanDoc(JSON.parse(localStorage.getItem('carry-on'))); return [M.bags(d).some(b => b.name === 'Electronics'), d.trips.full.marks['p:s-toiletries-toothbrush']?.v, R.units(d)]; });
  assert.deepEqual(saved, [false, 1, 'C'], 'all of it saved');
  await ctx.close();

  // Blocked: every use of storage refused, as when a browser keeps no site data.
  const b = await phone({ init: () => Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } }) });
  const said = 'This browser isn’t letting Carry On keep anything, so changes go when this page closes.';
  assert.equal(await b.page.locator('.bar .save-fail').innerText(), said, 'on the first screen, before anything is tapped');
  await b.page.click('text=Start with a starter list');
  await until(async () => /^Starter list in\./.test(await b.page.locator('#toast').innerText()), 'the starter’s toast');
  assert.equal(await b.page.locator('.bar .save-fail').innerText(), said, 'and after');
  await b.ctx.close();

  // Typing in My list with the line up: the toast goes under the bar the line makes taller, not over the line. And a
  // day later the line says since when with the day ("since yesterday, 9:41 PM").
  const c = await phone();
  await c.page.clock.install();
  await c.page.reload();
  await c.page.click('text=Start with a starter list');
  await c.page.goto(base + '#/list');
  await c.page.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k === 'carry-on') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); return real.call(this, k, v); };
  });
  await c.page.fill('[data-key="add:s-clothes"]', 'Scarf');
  await c.page.press('[data-key="add:s-clothes"]', 'Enter');
  const full = c.page.locator('.bar .save-fail');
  await full.waitFor();
  await until(() => c.page.evaluate(() => { const t = document.getElementById('toast'); return !t.hidden && t.classList.contains('top') && /Scarf/.test(t.textContent); }), 'the toast at the top');
  await wait(300); // it slides in
  const [lineBox, toastBox] = [await full.boundingBox(), await c.page.locator('#toast').boundingBox()];
  assert.ok(toastBox.y >= lineBox.y + lineBox.height, `the toast (from ${toastBox.y}) under the line (to ${lineBox.y + lineBox.height})`);
  const then = await c.page.evaluate(() => new Date(window.carryOn.store.failing.since).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  await c.page.clock.fastForward(24 * 3600e3);
  await c.page.evaluate(() => window.carryOn.render());
  assert.equal(await full.innerText(), `Carry On can’t save in this browser: storage is full. Changes since yesterday, ${then} go when this page closes. Save a backup in Settings.`);
  await c.ctx.close();
}

// ================= Erase everything, with Google Drive on =================
// Erasing a phone leaves the Drive copy alone, and says so before and after; the cloud goes from the top bar.
{
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/settings');
  await page.click('text=Save to Google Drive');
  await until(async () => g.files().some(f => f.appProperties?.carryon === 'sync' && f.body), 'the file in Drive');
  assert.equal(await page.locator('#cloud').isVisible(), true);
  assert.equal(await page.locator('.danger-zone p').innerText(), 'To remove it from Drive too, stop saving on your other devices first, then delete the Carry On folder there: a device still saving puts it back.');
  const erase = page.locator('.danger-zone .btn');
  await confirmTwice(erase, 'Tap again: your Google Drive copy stays');
  await until(async () => (await page.locator('#toast span').innerText()) === 'Erased from this device. Your Google Drive copy is still there.', 'the toast');
  await page.waitForSelector('.welcome');
  assert.equal(await page.locator('#cloud').isVisible(), false, 'the cloud goes');
  assert.ok(g.files().some(f => f.appProperties?.carryon === 'sync' && f.body), 'the Drive file stays');
  // With Drive off, the words are as they were.
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/settings');
  assert.equal(await page.locator('.danger-zone p').count(), 0);
  await confirmTwice(erase, 'Tap again to erase it all');
  await until(async () => (await page.locator('#toast span').innerText()) === 'Erased. Carry On starts fresh on this device.', 'the toast');
  await ctx.close();
}

// ================= A Google Drive problem stands out =================
// A file in Drive that can't be read: the card says so in its own red line, not at the end of the paragraph about
// where things are saved.
{
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/settings');
  await page.click('text=Save to Google Drive');
  await until(async () => g.files().some(f => f.appProperties?.carryon === 'sync' && f.body), 'the file in Drive');
  await until(async () => /Last synced/.test(await page.locator('.drive p').first().innerText()), 'Last synced');
  assert.equal(await page.locator('.drive .err').count(), 0);
  // Written over elsewhere, as Drive does it: a new version.
  const f = g.drive.files[g.files().find(f => f.appProperties?.carryon === 'sync').id];
  Object.assign(f, { body: '{"not":"a list"}', version: f.version + 1 });
  await page.click('text=Sync now');
  await page.waitForSelector('#cloud[data-s="error"]');
  assert.match(await page.locator('.drive p.err').innerText(), /^The file in your Drive isn’t readable, so it was left alone\./);
  assert.doesNotMatch(await page.locator('.drive p').first().innerText(), /readable/, 'not in the paragraph above');
  await ctx.close();
}

// ================= Google Drive says what's wrong, and waits out a busy Drive =================
// Google's storage full (Drive, Gmail and Photos share it) says so, on the card and the cloud, not that the connection
// is down; any other refusal says Google said no, with its number. A busy Drive (503) is tried again after a wait, with
// no red on the way, and one that stays busy says so in amber, as something that sorts itself out. And one phone
// ticking fast on a slow connection never says another device kept saving.
{
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  const cloud = () => page.evaluate(() => document.getElementById('cloud').dataset.s);
  const inDrive = () => JSON.parse(g.files().find(f => f.appProperties?.carryon === 'sync')?.body || 'null');
  const err = () => page.evaluate(() => document.querySelector('.drive p.err')?.textContent || '');
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/settings');
  await page.click('text=Save to Google Drive');
  await until(async () => (await cloud()) === 'ok' && !!inDrive(), 'the first sync');
  // Every state the cloud goes through from here on.
  await page.evaluate(() => {
    const c = document.getElementById('cloud');
    window.__states = [];
    new MutationObserver(() => { if (window.__states.at(-1) !== c.dataset.s) window.__states.push(c.dataset.s); }).observe(c, { attributes: true, attributeFilter: ['data-s'] });
  });
  // Storage full: Google refuses the write.
  g.refuse({ method: 'PATCH', path: /^\/upload\//, status: 403, reason: 'storageQuotaExceeded', message: 'The user’s Drive storage quota has been exceeded.' });
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.putItem(d, { id: 'i-retainer', name: 'Retainer', bag: 's-toiletries' })); });
  await page.waitForSelector('#cloud[data-s="error"]');
  const full = 'Your Google storage is full, so Drive can’t take your changes; they’re safe here. To sync again, free up space in Google Drive, Gmail or Photos, or get more storage.';
  assert.equal(await err(), full, 'the card');
  assert.equal(await page.locator('#cloud').getAttribute('title'), full + ' Tap to try again.', 'the cloud');
  assert.ok(!inDrive().items['i-retainer'], 'not in Drive');
  // Any other refusal, in Google's number.
  g.stopRefusing();
  g.refuse({ status: 403, reason: 'domainPolicy', times: 1 });
  await page.click('text=Sync now');
  await until(async () => (await err()) === 'Google Drive said no (error 403).', 'Google’s refusal in its own number');
  assert.equal(await page.locator('#cloud').getAttribute('aria-label'), 'Google Drive said no (error 403). Tap to try again.');
  // Busy once: tried again a moment later, and synced, with no red on the way.
  g.refuse({ status: 503, reason: 'backendError', times: 1 });
  await page.evaluate(() => { window.__states = []; });
  await page.click('text=Sync now');
  await until(() => !!inDrive().items['i-retainer'], 'the change in Drive after the wait', 10000);
  await until(async () => (await cloud()) === 'ok', 'synced');
  assert.deepEqual(await page.evaluate(() => window.__states), ['busy', 'ok'], 'amber, then green, and never red');
  // Busy three times running: it waits twice, then says so, in amber.
  g.refuse({ path: /^\/drive\/v3\/files$/, status: 503, reason: 'backendError', times: 3 });
  const asked = g.calls.length;
  await page.click('text=Sync now');
  await until(async () => (await cloud()) === 'wait', 'the busy words', 12000);
  assert.equal(g.calls.length - asked, 3, 'three tries');
  const busy = 'Google Drive is busy right now. It tries again in a few minutes.';
  assert.equal(await page.locator('#cloud').getAttribute('title'), busy);
  assert.match(await page.locator('.drive p').first().innerText(), new RegExp(busy.replace(/\./g, '\\.')), 'on the card, in its paragraph');
  assert.equal(await page.locator('.drive p.err').count(), 0, 'not as a problem');
  assert.ok(!(await page.evaluate(() => window.__states)).includes('error'));
  await page.click('text=Sync now');
  await until(async () => (await cloud()) === 'ok', 'synced again');

  // Ticking every 1.5 seconds, each Drive request taking 0.4: every tick lands in Drive, and the cloud never turns red
  // or says another device kept saving, though most syncs end with a tick saved while they ran.
  await page.goto(base + '#/');
  await planTrip(page, { where: 'Lisb', from: 3, to: 7 });
  g.delay = 400;
  await page.evaluate(() => {
    const c = document.getElementById('cloud');
    window.__states = []; window.__said = [];
    new MutationObserver(() => { window.__said.push(c.title); }).observe(c, { attributes: true, attributeFilter: ['title'] });
  });
  const names = (await page.locator('main .bag li.row:not(.done) .name').allInnerTexts()).map(n => n.replace(/ ×\d+$/, '')).filter(n => !/[()]/.test(n)).slice(0, 12);
  for (const n of names) { await row(page, n).locator('.tick').click(); await wait(1500); }
  const tripId = await page.evaluate(() => location.hash.split('/')[2]);
  const ticked = d => Object.entries(d.trips[tripId].marks).filter(([k, m]) => k.startsWith('p:') && m.v === 1).length;
  await until(() => ticked(inDrive()) === names.length, `all ${names.length} ticks in Drive`, 20000);
  await until(async () => (await cloud()) === 'ok', 'synced at the end', 20000);
  const [states, said] = await page.evaluate(() => [window.__states, window.__said]);
  assert.ok(!states.includes('error'), `never red: ${states.join(' ')}`);
  assert.ok(!said.some(t => /Another device/.test(t)), 'never another device');
  await ctx.close();
}

// ================= Google Drive is looked at every 20 seconds while Carry On is on the screen =================
// Two phones packing one trip: a tick on one shows on the other within about 20 seconds, with nothing tapped, though
// packing keeps the screen on and the page never comes back to look. Each look with nothing new is one small request,
// and leaves the cloud green and the card as it was, focus and all. Hidden, nothing is looked at. A look slow to come
// back isn't piled on, and meanwhile how long ago the last sync was is worked out again each minute, on the cloud and
// the card. A busy Drive is looked at again after five minutes, not every 20 seconds.
{
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  await page.clock.install();
  await page.reload();
  const file = () => g.files().find(f => f.appProperties?.carryon === 'sync');
  const inDrive = () => JSON.parse(file()?.body || 'null');
  const asked = from => g.calls.slice(from).map(c => c.replace(/\?.*/, ''));
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/settings');
  await page.click('text=Save to Google Drive');
  await until(async () => /Last synced just now\./.test(await page.locator('.drive p').first().innerText()), 'synced just now');
  assert.equal(await page.locator('#cloud').getAttribute('title'), 'Synced with Google Drive just now. Tap to sync now.');
  await page.locator('.drive [data-a="now"]').focus();
  await page.evaluate(() => {
    const c = document.getElementById('cloud');
    let was = c.dataset.s;
    window.__states = [];
    new MutationObserver(() => { if (c.dataset.s !== was) window.__states.push(was = c.dataset.s); }).observe(c, { attributes: true, attributeFilter: ['data-s'] });
  });
  // Nothing new: a look every 20 seconds, each only the list of files, with the cloud green throughout.
  let from = g.calls.length;
  for (let i = 0; i < 3; i++) { await page.clock.runFor(20000); await until(() => g.calls.length - from > i, `look ${i + 1}`); }
  await wait(300);
  assert.deepEqual(asked(from), ['GET /drive/v3/files', 'GET /drive/v3/files', 'GET /drive/v3/files'], 'three looks, each only the list');
  assert.deepEqual(await page.evaluate(() => window.__states), [], 'the cloud stays green');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.a), 'now', 'the focus stays on Sync now');
  // The other phone ticks: here within 20 seconds, nothing tapped.
  const theirs = inDrive(), f = g.drive.files[file().id];
  theirs.items['i-other'] = { id: 'i-other', name: 'From the other phone', bag: 's-daybag', order: 99, when: [], unless: [], qty: 1, per: '', note: '', t: Date.now() };
  Object.assign(f, { body: JSON.stringify(theirs), version: f.version + 1 });
  await page.goto(base + '#/list');
  await page.waitForSelector('.bag.edit');
  await page.clock.runFor(20000);
  await until(async () => (await page.locator('.bag.edit .name').allInnerTexts()).includes('From the other phone'), 'the other phone’s thing within 20 seconds');
  // Hidden: two minutes without a look.
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));
  from = g.calls.length;
  await page.clock.runFor(120000);
  await wait(300);
  assert.deepEqual(g.calls.slice(from), [], 'nothing looked at while hidden');
  await page.evaluate(() => { delete document.hidden; });
  // A look that's slow to come back: no more looks meanwhile, and "Last synced" keeps up with the clock.
  await page.goto(base + '#/settings');
  await page.locator('.drive [data-a="now"]').focus();
  await page.click('#cloud');
  await until(async () => /Last synced just now\./.test(await page.locator('.drive p').first().innerText()), 'synced just now');
  await page.locator('.drive [data-a="now"]').focus();
  const held = [], list = /\/drive\/v3\/files\?spaces=drive/;
  await ctx.route(list, r => { held.push(r); });
  await page.clock.runFor(20000);
  await until(() => held.length === 1, 'a look under way');
  await page.clock.fastForward('03:00');
  const said = 'Synced with Google Drive 3 min ago. Tap to sync now.';
  await until(async () => (await page.locator('#cloud').getAttribute('title')) === said, 'the cloud’s 3 min ago');
  assert.equal(await page.locator('#cloud').getAttribute('aria-label'), said);
  assert.match(await page.locator('.drive p').first().innerText(), /Last synced 3 min ago\.$/, 'and the card’s');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.a), 'now', 'the focus stays on Sync now');
  assert.equal(held.length, 1, 'no looks piled on the slow one');
  await ctx.unroute(list);
  for (const r of held) await r.fallback();
  await until(async () => (await page.locator('#cloud').getAttribute('title')) === 'Synced with Google Drive just now. Tap to sync now.', 'synced just now once it answers');
  // A busy Drive: said in amber, and looked at again only after five minutes.
  g.refuse({ path: /^\/drive\/v3\/files$/, status: 503, reason: 'backendError', times: 3 });
  await page.click('#cloud');
  await page.clock.runFor(2500);
  await page.clock.runFor(4500);
  await until(() => page.evaluate(() => document.getElementById('cloud').dataset.s === 'wait'), 'the busy words');
  from = g.calls.length;
  await page.clock.runFor(120000);
  await wait(300);
  assert.deepEqual(g.calls.slice(from), [], 'no looks for the next two minutes');
  await page.clock.runFor(200000);
  await until(() => page.evaluate(() => document.getElementById('cloud').dataset.s === 'ok'), 'looked at again after five minutes, and synced');
  await ctx.close();
}

// ================= Settings drawn again and again, with Google Drive off =================
// Each drawing of Settings watches Google Drive's status for its card and its Erase line. Those of a screen that has
// gone are let go, rather than piling up, each holding its old screen, while nothing changes the status.
{
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/settings');
  await page.waitForSelector('.card.drive h2');
  const watching = () => page.evaluate(() => window.carryOn.watchers());
  const at = await watching();
  for (let i = 0; i < 50; i++) {
    await page.click('[data-key="laundry:+"]');
    await page.click('[data-key="laundry:-"]');
  }
  // The cloud, the line saying saving fails, and this Settings' Drive card and Erase line.
  assert.ok((await watching()) <= 4, `watching ${await watching()} after 100 drawings (${at} at first)`);
  assert.equal(await page.locator('.stepper output').innerText(), '7 days');
  await ctx.close();
}

// ================= Google Drive catches up when the connection comes back =================
// A change made offline waits here, and the cloud says so in amber, not as a problem in red. When the connection
// comes back it goes to Drive by itself, with nothing tapped. And a page brought back after the hour's sign-in has run
// out asks for a tap straight away, rather than staying green till the next change.
{
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  const cloud = () => page.evaluate(() => document.getElementById('cloud').dataset.s);
  const inDrive = () => JSON.parse(g.files().find(f => f.appProperties?.carryon === 'sync')?.body || 'null');
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/settings');
  await page.click('text=Save to Google Drive');
  await until(async () => (await cloud()) === 'ok' && !!inDrive(), 'the first sync');
  // Offline: Drive can't be reached, as Google's own servers can't.
  let down = false;
  await ctx.route('https://www.googleapis.com/**', r => (down ? r.abort('internetdisconnected') : r.fallback()));
  down = true;
  await ctx.setOffline(true);
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.putItem(d, { id: 'offline-thing', name: 'Packed offline', bag: 's-daybag' })); });
  await until(async () => (await cloud()) === 'offline', 'the cloud to say offline');
  const said = 'You’re offline. Changes are kept here and go to Drive when you’re back online.';
  assert.equal(await page.locator('#cloud').getAttribute('aria-label'), said);
  assert.equal(await page.locator('#cloud .dot').evaluate(el => getComputedStyle(el).borderTopColor), await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--amber').trim()).then(hex => `rgb(${hex.match(/\w\w/g).map(x => parseInt(x, 16)).join(', ')})`), 'amber');
  assert.match(await page.locator('.drive p').first().innerText(), new RegExp(said), 'the card says it too');
  assert.equal(await page.locator('.drive .err').count(), 0, 'not as a problem');
  assert.ok(!inDrive().items['offline-thing']);
  // Back online: in Drive within a few seconds, nothing tapped.
  down = false;
  await ctx.setOffline(false);
  await until(() => !!inDrive().items['offline-thing'], 'the change in Drive once back online', 5000);
  await until(async () => (await cloud()) === 'ok', 'the cloud green again');
  // Two hours later, the page brought back: the sign-in has run out, so the cloud asks for a tap.
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 2 * 3600e3; document.dispatchEvent(new Event('visibilitychange')); });
  await until(async () => (await cloud()) === 'tap', 'the cloud to ask for a tap');
  await ctx.close();
}

// ================= Google Drive while this browser can't save =================
// Storage full here, with Drive on: a tick still reaches Drive within a few seconds, a change from another phone
// still shows, and the line under the top bar says changes still go to Drive. Left alone, Drive is only looked at.
{
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  const cloud = () => page.evaluate(() => document.getElementById('cloud').dataset.s);
  const file = () => g.files().find(f => f.appProperties?.carryon === 'sync');
  const inDrive = () => JSON.parse(file()?.body || 'null');
  await page.click('text=Start with a starter list');
  await page.evaluate(() => {
    const { store, M, D } = window.carryOn;
    store.apply(d => M.putTrip(d, { id: 'full', place: { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 }, start: D.add(D.today(), 3), end: D.add(D.today(), 7), travel: 'fly', name: '' }));
  });
  await page.goto(base + '#/settings');
  await page.click('text=Save to Google Drive');
  await until(async () => (await cloud()) === 'ok' && !!inDrive(), 'the first sync');
  // From the next page load on, the list doesn't fit in this browser's storage.
  await ctx.addInitScript(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k === 'carry-on') throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); return real.call(this, k, v); };
  });
  await page.goto(base + '#/trip/full');
  await page.reload();
  await page.waitForSelector('.pass h1');
  await until(async () => (await cloud()) === 'ok', 'synced after the reload');
  await tickRow(page, 'Passport');
  const line = page.locator('.bar .save-fail');
  await line.waitFor();
  assert.equal(await line.innerText(), 'Carry On can’t save in this browser: storage is full. Changes still go to Google Drive while you’re online; Save a backup in Settings too.');
  await until(() => inDrive().trips.full.marks['p:s-documents-passport']?.v === 1, 'the tick in Drive', 10000);
  // Another phone adds something.
  const theirs = inDrive();
  theirs.items['i-other'] = { id: 'i-other', name: 'From the other phone', bag: 's-daybag', order: 99, when: [], unless: [], qty: 1, per: '', note: '', t: Date.now() };
  const f = g.drive.files[file().id];
  Object.assign(f, { body: JSON.stringify(theirs), version: f.version + 1 });
  await page.click('#cloud');
  await until(async () => (await rowsText(page)).includes('From the other phone'), 'the other phone’s thing on screen');
  assert.equal(await row(page, 'Passport').locator('.tick').getAttribute('aria-checked'), 'true', 'the tick stays');
  assert.equal(await line.isVisible(), true, 'and saving still fails');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('carry-on')).items['i-other']), undefined, 'nothing more saved here');
  // Left alone for 30 seconds: Drive's list of files looked at, and nothing written or read.
  await until(async () => (await cloud()) === 'ok', 'synced');
  const asked = g.calls.length;
  await wait(30000);
  assert.ok(g.calls.slice(asked).every(c => c.startsWith('GET /drive/v3/files?')), `no writes, and no downloads: ${g.calls.slice(asked)}`);
  await ctx.close();
}

// ================= Bring my list from Google Drive, with no list there =================
// A phone signing in to a Google account whose Drive has no Carry On list: the card asks for the account the list is
// saved in, and once Drive is on and has been looked in, it says there's no list there yet, and how to start one.
// With Drive on, the first screen and My list no longer offer to bring one, and say where a new list goes.
{
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  assert.equal(await page.locator('.welcome p.small').last().innerText(), 'No account. Your list stays on this device unless you turn on Google Drive.');
  await page.click('text=Bring my list from Google Drive');
  await page.waitForSelector('.card.drive [data-a="on"]');
  assert.match(await page.locator('.card.drive p').first().innerText(), /^Sign in with the Google account your Carry On list is saved in\. /);
  assert.equal(await page.locator('.card.drive .btn').innerText(), 'Save to Google Drive');
  await page.click('text=Save to Google Drive');
  const none = 'There’s no Carry On list in mark@gmail.com’s Drive yet. Start with the starter list or paste yours, and it’s saved there as you go.';
  await until(async () => (await page.locator('#toast span').innerText()) === none, 'the toast saying there’s no list there');
  assert.equal(await page.evaluate(() => location.hash), '#/settings', 'still on Settings');
  // Start a list: the first screen.
  assert.equal(await page.locator('#toast button').innerText(), 'Start a list');
  await wait(500);
  await page.click('#toast button');
  await page.waitForSelector('.welcome');
  assert.equal(await page.locator('.choices .btn', { hasText: 'Bring my list' }).count(), 0, 'no Bring with Drive on');
  const where = 'Saving to Google Drive (mark@gmail.com). The list you start goes there too.';
  assert.ok((await page.locator('.welcome p.small').allInnerTexts()).includes(where));
  assert.ok(!(await page.locator('.welcome').innerText()).includes('unless you turn on Google Drive'));
  await page.goto(base + '#/list');
  await page.waitForSelector('.choices');
  assert.equal(await page.locator('.choices .btn', { hasText: 'Bring my list' }).count(), 0, 'nor on My list');
  assert.equal(await page.locator('main p.small').last().innerText(), where);
  // The list started goes to Drive.
  await page.click('text=Start with a starter list');
  await until(() => Object.values(JSON.parse(g.files().find(f => f.appProperties?.carryon === 'sync')?.body || '{"bags":{}}').bags).length > 5, 'the list in Drive');
  await ctx.close();
}
{
  // From the top bar's Settings, with nothing brought, the card reads as it always has.
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  await page.goto(base + '#/settings');
  await page.waitForSelector('.card.drive [data-a="on"]');
  assert.match(await page.locator('.card.drive p').first().innerText(), /^Keep your list and trips in your own Google Drive/);
  await ctx.close();
}

// ================= Two phones, one Google Drive =================
{
  const g = fakeGoogle();
  const a = await phone({ google: g }), b = await phone({ google: g });
  await a.page.click('text=Start with a starter list');
  await planTrip(a.page, { where: 'Chic', from: 2, to: 4, by: 'Driving' });
  await tickRow(a.page, 'Belt');
  await a.page.goto(base + '#/settings');
  await a.page.click('text=Save to Google Drive');
  await until(async () => g.files().some(f => f.appProperties?.carryon === 'sync' && f.body), 'the file in Drive');
  assert.ok(g.files().some(f => f.name === 'Carry On' && f.appProperties?.carryon === 'folder'));

  // The second phone brings the list from Drive: Settings opens at the Drive card, its button ready, and once the
  // list is there it says so, on Trips.
  await b.page.click('text=Bring my list from Google Drive');
  await until(() => b.page.evaluate(() => document.activeElement?.textContent === 'Save to Google Drive'), 'the Drive button focused');
  const card = await b.page.locator('.card.drive').boundingBox();
  assert.ok(card.y > 0 && card.y < 200, `the Drive card at the top of the screen (${card.y})`);
  await b.page.click('text=Save to Google Drive');
  await until(() => b.page.evaluate(() => Object.keys(window.carryOn.store.doc.trips).length === 1), 'the trip on the second phone');
  await until(async () => (await b.page.evaluate(() => location.hash)) === '#/' && (await b.page.locator('#toast span').innerText()) === 'Your list is here from Google Drive.', 'Trips and the toast');
  assert.equal(await b.page.locator('main h1').innerText(), 'TRIPS');
  await b.page.click('.tag-card');
  assert.equal(await row(b.page, 'Belt').locator('.tick').getAttribute('aria-checked'), 'true', 'the tick came along');
  assert.ok(!(await rowsText(b.page)).includes('Eye mask and earplugs'), 'driving, so no eye mask');
  await tickRow(b.page, 'Shoes');
  // A tick that has reached Drive, from the phone that made it (its sync goes a few seconds after the tick).
  const tickIn = (name, page) => page.evaluate(n => { const { store, M } = window.carryOn; return 'p:' + M.items(store.doc).find(x => x.name === n).id; }, name)
    .then(k => until(() => Object.values(JSON.parse(g.files().find(f => f.appProperties?.carryon === 'sync').body).trips)[0].marks[k]?.v === 1, `${name} ticked in Drive`, 15000));
  await tickIn('Shoes', b.page);
  // Meanwhile the first phone ticked something else.
  await a.page.goto(base + '#/trip/' + await a.page.evaluate(() => Object.keys(window.carryOn.store.doc.trips)[0]));
  await tickRow(a.page, 'Wallet');
  await wait(1500);
  await a.page.click('#cloud');
  await until(async () => (await row(a.page, 'Shoes').locator('.tick').getAttribute('aria-checked')) === 'true', 'the second phone’s tick on the first');
  await b.page.click('#cloud');
  await until(async () => (await row(b.page, 'Wallet').locator('.tick').getAttribute('aria-checked')) === 'true', 'the first phone’s tick on the second');
  assert.equal(g.files().filter(f => f.appProperties?.carryon === 'sync').length, 1, 'one file');

  // A stop added on one phone reaches the other, where it's looked up too.
  await a.page.click('[title="Edit this trip"]');
  await a.page.click('.add-stop');
  await a.page.keyboard.type('Tok');
  await a.page.locator('.stop .results button', { hasText: 'Japan' }).click();
  await a.page.fill('.stop input[type=date]', await day(a.page, 3));
  await a.page.click('button:text-is("Save")');
  await a.page.waitForSelector('.pass h1');
  await until(async () => JSON.stringify(Object.values(JSON.parse(g.files().find(f => f.appProperties?.carryon === 'sync').body).trips)[0].stops || {}).includes('Tokyo'), 'the stop in Drive');
  await b.page.click('#cloud');
  await until(async () => (await b.page.locator('.wx-days .at').allInnerTexts()).join() === 'CHICAGO,TOKYO', 'the stop on the second phone');
  assert.match(await b.page.locator('.pass .sub').innerText(), /^Chicago → Tokyo,\u00a0Japan$/);

  // One phone deletes Leaving the house. The other, before it has synced, moves Leaving the hotel up. It stays deleted.
  const inDrive = () => JSON.parse(g.files().find(f => f.appProperties?.carryon === 'sync').body);
  const synced = p => until(() => p.evaluate(() => document.getElementById('cloud').dataset.s === 'ok'), 'the sync');
  const headings = p => p.locator('.bag.edit h2').allInnerTexts();
  await a.page.goto(base + '#/list');
  await a.page.click('[aria-label="Change Leaving the house"]');
  await confirmTwice(a.page.locator('.sheet .btn.danger-quiet'), 'Delete it and its 6 jobs?');
  await until(() => inDrive().bags['s-leave'].del, 'the deletion in Drive');
  await b.page.goto(base + '#/list');
  await b.page.click('[aria-label="Change Leaving the hotel"]');
  await b.page.click('.sheet [aria-label="Move up"]', { force: true }); // the only list under its heading: it can't
  await closeSheet(b.page);
  await wait(1500);
  await b.page.click('#cloud');
  await synced(b.page);
  await a.page.click('#cloud');
  await synced(a.page);
  for (const p of [a.page, b.page]) {
    await p.evaluate(() => window.carryOn.render());
    assert.ok(!(await headings(p)).includes('LEAVING THE HOUSE'), 'Leaving the house stays deleted');
    assert.ok((await headings(p)).includes('LEAVING THE HOTEL'));
  }

  // Every bag deleted and synced, then a fresh start from the starter list: the next sync keeps it.
  await a.page.evaluate(() => { const { store, M, render } = window.carryOn; for (const b of M.bags(store.doc)) store.apply(d => M.removeBag(d, b.id)); render(); });
  // Live, as the model has it: never deleted, or brought back since (model.js gone).
  const live = x => !(x.del >= x.t);
  await until(() => !Object.values(inDrive().bags).some(live), 'the deletions in Drive');
  await a.page.goto(base + '#/');
  await a.page.click('text=Start with a starter list');
  await wait(1500);
  await synced(a.page);
  await a.page.click('#cloud');
  await synced(a.page);
  const bagCount = p => p.evaluate(() => window.carryOn.M.bags(window.carryOn.store.doc).length);
  assert.equal(await bagCount(a.page), 9, 'the starter list stays after syncing');
  await b.page.click('#cloud');
  await until(async () => (await bagCount(b.page)) === 9, 'the starter list on the other phone');

  // Someone else's list with some of the same names, used instead on one phone: on the other, the trip's ticks
  // for those still count.
  const code = await encodeList({
    bags: [{ id: 'z1', name: 'Clothes', icon: '👕', kind: 'bag' }, { id: 'z2', name: 'Documents and money', icon: '🛂', kind: 'bag' }],
    items: [{ id: 'z3', name: 'Belt', bag: 'z1' }, { id: 'z4', name: 'Shoes', bag: 'z1' }, { id: 'z5', name: 'Wallet', bag: 'z2' }, { id: 'z6', name: 'Camera', bag: 'z2' }],
    tags: [],
  });
  await a.page.goto(base + '#list=' + code);
  await until(() => sheetOpen(a.page), 'the list offer');
  assert.equal(await a.page.locator('.sheet .stack p').innerText(), 'Using it instead keeps your trips. Their ticks still count for things on both lists. With Google Drive on, it becomes your list on every device.');
  await a.page.click('text=Use it instead of my list');
  await a.page.waitForSelector('.bag.edit');
  await until(() => Object.values(inDrive().bags).filter(live).length === 2, 'the new list in Drive', 15000);
  await synced(a.page);
  await b.page.click('#cloud');
  await until(async () => (await bagCount(b.page)) === 2, 'the new list on the other phone');
  await b.page.goto(base + '#/trip/' + await b.page.evaluate(() => Object.keys(window.carryOn.store.doc.trips)[0]));
  await b.page.waitForSelector('.pass h1');
  assert.match(await b.page.locator('.progress p').innerText(), /^3 of 4\b/, 'Belt, Shoes and Wallet still ticked');
  await a.ctx.close(); await b.ctx.close();
}

// ================= Google Drive reads its copy only when another device has changed it =================
// A sync downloads the Drive copy only when another device has saved to it since this one last synced: a change here
// is sent with nothing read, Sync now with nothing new on either side asks only for the list of files, and a change
// from another device is read and shows. The same after a reload, which remembers the version it last synced with.
{
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  const cloud = () => page.evaluate(() => document.getElementById('cloud').dataset.s);
  const file = () => g.files().find(f => f.appProperties?.carryon === 'sync');
  const inDrive = () => JSON.parse(file()?.body || 'null');
  const asked = from => g.calls.slice(from).map(c => c.replace(/\?.*/, q => (q.includes('alt=media') ? '?alt=media' : '')));
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/settings');
  await page.click('text=Save to Google Drive');
  await until(async () => (await cloud()) === 'ok' && !!inDrive(), 'the first sync');
  // A change here: sent, and nothing read.
  let from = g.calls.length;
  await page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.putItem(d, { id: 'i-here', name: 'From this phone', bag: 's-daybag' })); });
  await until(() => !!inDrive().items['i-here'], 'the change in Drive');
  await until(async () => (await cloud()) === 'ok', 'synced');
  assert.ok(!asked(from).some(c => c.endsWith('alt=media')), `nothing read: ${asked(from)}`);
  assert.ok(asked(from).some(c => c.startsWith('PATCH /upload/')), 'the change sent');
  // Nothing new on either side: only the list of files.
  from = g.calls.length;
  await page.click('#cloud');
  await until(async () => g.calls.length > from && (await cloud()) === 'ok', 'Sync now');
  assert.deepEqual(asked(from), ['GET /drive/v3/files'], 'only the list');
  // Another device saves: read this time, and on screen.
  const theirs = inDrive(), f = g.drive.files[file().id];
  theirs.items['i-other'] = { ...theirs.items['i-here'], id: 'i-other', name: 'From the other phone', t: Date.now() };
  Object.assign(f, { body: JSON.stringify(theirs), version: f.version + 1 });
  await page.goto(base + '#/list');
  from = g.calls.length;
  await page.click('#cloud');
  await until(async () => (await page.locator('.bag.edit .name').allInnerTexts()).includes('From the other phone'), 'the other phone’s thing');
  assert.ok(asked(from).some(c => c.endsWith('alt=media')), 'read');
  assert.ok(!asked(from).some(c => c.startsWith('PATCH')), 'and nothing to send back');
  // After a reload, the sync it starts with finds nothing new either.
  await until(async () => (await cloud()) === 'ok', 'synced');
  from = g.calls.length;
  await page.reload();
  await page.waitForSelector('.bag.edit');
  await until(async () => g.calls.length > from && (await cloud()) === 'ok', 'the sync after the reload');
  assert.deepEqual(asked(from), ['GET /drive/v3/files'], 'only the list after a reload');
  await ctx.close();
}

// ================= Google Drive sends changes together =================
// A change goes to Drive once changes pause for a few seconds, so a run of ticks is one upload rather than one each.
// While they keep coming, the first still goes within ten seconds, and going into the background sends what's waiting
// at once. (The page's clock stands still here but when the test moves it on, so nothing goes by a timer unasked.)
{
  const g = fakeGoogle();
  const { ctx, page } = await phone({ google: g });
  await page.clock.install();
  await page.reload();
  const cloud = () => page.evaluate(() => document.getElementById('cloud').dataset.s);
  const inDrive = () => JSON.parse(g.files().find(f => f.appProperties?.carryon === 'sync')?.body || 'null');
  const sent = () => g.calls.filter(c => c.startsWith('PATCH /upload/')).length;
  const add = n => page.evaluate(n => { const { store, M } = window.carryOn; store.apply(d => M.putItem(d, { id: 'i-' + n, name: 'Thing ' + n, bag: 's-daybag' })); }, n);
  await page.click('text=Start with a starter list');
  await page.goto(base + '#/settings');
  await page.click('text=Save to Google Drive');
  await until(async () => (await cloud()) === 'ok' && !!inDrive(), 'the first sync');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  // Four changes two seconds apart, then a pause: one upload with all four.
  let was = sent();
  for (let n = 1; n <= 4; n++) { await add(n); await page.clock.runFor(2000); }
  await wait(300);
  assert.equal(sent(), was, 'nothing sent while the changes keep coming');
  await page.clock.runFor(1500);
  await until(() => [1, 2, 3, 4].every(n => inDrive().items['i-' + n]), 'all four in Drive');
  assert.equal(sent(), was + 1, 'in one upload');
  // A change every two and a half seconds, never pausing long enough: ten seconds after the first, they go anyway.
  await until(async () => (await cloud()) === 'ok', 'synced');
  was = sent();
  for (let n = 5; n <= 8; n++) { await add(n); await page.clock.runFor(2500); }
  await until(() => [5, 6, 7, 8].every(n => inDrive().items['i-' + n]), 'the four in Drive ten seconds on, though changes kept coming');
  assert.equal(sent(), was + 1, 'in one upload');
  // Into the background: what's waiting goes at once, with the clock standing still.
  await until(async () => (await cloud()) === 'ok', 'synced');
  await add(10);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await until(() => !!inDrive().items['i-10'], 'the change in Drive at once');
  await page.evaluate(() => { delete document.hidden; });
  await ctx.close();
}

// ================= A trip deleted long ago is cut down, here and in Google Drive =================
// A trip deleted more than 30 days ago keeps only its name, place and dates (model.js slim). Read from this browser it's
// cut down, it goes to Drive that way, and it's saved that way here with the next change. A phone that still has it
// whole, turning Drive on, keeps it deleted, and cuts it down too.
{
  const g = fakeGoogle();
  // A list saved before, with a trip deleted 40 days ago, ticks, stop and all.
  const real = Date.now, DAY = 864e5;
  let saved;
  try {
    Date.now = () => real() - 45 * DAY;
    let d = Model.startWith(Model.blankDoc(), starterList());
    d = Model.putTrip(d, { id: 't-old', place: { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 }, start: '2026-06-01', end: '2026-06-08', travel: 'fly', name: 'Old trip' });
    d = Model.markAll(d, 't-old', ['p:s-clothes-belt', 'p:s-clothes-shoes', 'r:s-clothes-belt'], 1);
    d = Model.putStop(d, 't-old', { id: 's-old', place: { name: 'Porto', admin: 'Porto', country: 'Portugal', cc: 'PT', lat: 41.1496, lon: -8.611 }, from: '2026-06-04' });
    Date.now = () => real() - 40 * DAY;
    saved = Model.canon(Model.removeTrip(d, 't-old'));
  } finally { Date.now = real; }
  const init = `if (!localStorage.getItem('carry-on')) localStorage.setItem('carry-on', ${JSON.stringify(saved)});`;
  const old = p => p.evaluate(() => { const t = window.carryOn.store.doc.trips['t-old']; return { gone: window.carryOn.M.gone(t), marks: Object.keys(t.marks).length, stops: !!t.stops, name: t.name }; });
  const cutDown = { gone: true, marks: 0, stops: false, name: 'Old trip' };
  const a = await phone({ google: g, init });
  assert.deepEqual(await old(a.page), cutDown, 'cut down as it’s read');
  await a.page.goto(base + '#/settings');
  await a.page.click('text=Save to Google Drive');
  const inDrive = () => JSON.parse(g.files().find(f => f.appProperties?.carryon === 'sync')?.body || 'null');
  await until(() => !!inDrive(), 'the file in Drive');
  const there = inDrive().trips['t-old'];
  assert.deepEqual([there.name, !!there.del, Object.keys(there.marks).length, !!there.stops], ['Old trip', true, 0, false], 'cut down in Drive');
  await a.page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.putItem(d, { id: 'i-new', name: 'Something new', bag: 's-daybag' })); });
  assert.equal(await a.page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('carry-on')).trips['t-old'].marks).length), 0, 'and saved so here with the next change');
  // A phone with it whole joins: still deleted, cut down there too, and in Drive.
  const b = await phone({ google: g, init });
  await b.page.goto(base + '#/settings');
  await b.page.click('text=Save to Google Drive');
  await until(() => b.page.evaluate(() => document.getElementById('cloud').dataset.s === 'ok' && !!JSON.parse(localStorage.getItem('carry-on.sync') || '{}').fileId), 'the second phone’s first sync');
  assert.deepEqual(await old(b.page), cutDown, 'on the second phone');
  assert.equal(Object.keys(inDrive().trips['t-old'].marks).length, 0, 'and still in Drive');
  await b.page.goto(base + '#/');
  assert.equal(await b.page.locator('main').innerText().then(t => t.includes('Old trip')), false, 'not on Trips');
  await a.ctx.close(); await b.ctx.close();
}

// ================= Two phones on one trip: a tick for fewer than the trip needs now =================
// One phone ticks Socks ×5 while the other, before they sync, makes the trip two days longer: after the sync, Socks ×7
// shows unticked on both, saying 5 were packed, and ticking it there counts for 7.
{
  const g = fakeGoogle();
  const a = await phone({ google: g }), b = await phone({ google: g });
  const synced = p => until(() => p.evaluate(() => document.getElementById('cloud').dataset.s === 'ok'), 'the sync', 15000);
  await a.page.click('text=Start with a starter list');
  await planTrip(a.page, { where: 'Chic', from: 2, to: 6, by: 'Driving' });
  const trip = a.page.url();
  await a.page.goto(base + '#/settings');
  await a.page.click('text=Save to Google Drive');
  await synced(a.page);
  await b.page.click('text=Bring my list from Google Drive');
  await b.page.click('text=Save to Google Drive');
  await until(() => b.page.evaluate(() => Object.keys(window.carryOn.store.doc.trips).length === 1), 'the trip on the second phone');
  // The first phone, with no connection, ticks Socks ×5.
  let down = false;
  await a.ctx.route('https://www.googleapis.com/**', r => (down ? r.abort('internetdisconnected') : r.fallback()));
  down = true;
  await a.ctx.setOffline(true);
  await a.page.goto(trip);
  await a.page.waitForSelector('.pass h1');
  assert.equal(await row(a.page, 'Socks').locator('.name').innerText(), 'Socks ×5');
  await tickRow(a.page, 'Socks');
  // The second makes the trip two days longer, and syncs.
  await b.page.goto(trip.replace(/#.*/, '#/edit/') + trip.split('/').pop());
  await b.page.fill('#end', await day(b.page, 8));
  await b.page.click('button:text-is("Save")');
  await b.page.waitForSelector('.pass h1');
  await b.page.click('#cloud');
  await synced(b.page);
  // The first comes back online and syncs: Socks ×7, unticked, 5 packed.
  down = false;
  await a.ctx.setOffline(false);
  await until(async () => (await row(a.page, 'Socks').locator('.name').innerText()) === 'Socks ×7', 'the longer trip on the first phone');
  const socks = p => row(p, 'Socks');
  assert.equal(await socks(a.page).locator('.tick').getAttribute('aria-checked'), 'false', 'unticked');
  assert.ok((await socks(a.page).locator('small.why').allInnerTexts()).includes('5 packed, 7 now'), 'saying 5 were packed');
  await synced(a.page);
  await b.page.click('#cloud');
  await until(async () => (await socks(b.page).locator('small.why').allInnerTexts()).includes('5 packed, 7 now'), 'the same on the second phone');
  assert.equal(await socks(b.page).locator('.tick').getAttribute('aria-checked'), 'false');
  // Ticked there: for 7.
  await tickRow(b.page, 'Socks');
  assert.equal(await socks(b.page).locator('.tick').getAttribute('aria-checked'), 'true');
  assert.deepEqual(await socks(b.page).locator('small.why').allInnerTexts(), [], 'nothing more to say');
  await b.page.click('#cloud');
  await synced(b.page);
  await a.page.click('#cloud');
  await until(async () => (await socks(a.page).locator('.tick').getAttribute('aria-checked')) === 'true', 'ticked for 7 on the first phone');
  await a.ctx.close(); await b.ctx.close();
}

// ================= Two phones change one trip before they sync: a new name and new dates both stay =================
// One phone moves Lisbon then Porto a week later, Porto with it; the other, before they sync, names the trip. Both
// stay, with Porto on it. A stop that does end up outside the trip's dates (one phone adds it while the other makes the
// trip shorter) is said under the boarding pass, with the way to Edit trip, where it can be taken off.
{
  const g = fakeGoogle();
  const a = await phone({ google: g }), b = await phone({ google: g });
  const synced = p => until(() => p.evaluate(() => document.getElementById('cloud').dataset.s === 'ok'), 'the sync', 15000);
  await a.page.click('text=Start with a starter list');
  await planTrip(a.page, { where: 'Lisb', from: 10, to: 16 });
  const trip = a.page.url(), edit = trip.replace('#/trip/', '#/edit/');
  await a.page.goto(edit);
  await a.page.click('.add-stop');
  await a.page.keyboard.type('Port');
  await a.page.locator('.stop .results button', { hasText: 'Portugal' }).click();
  await a.page.fill('.stop input[type=date]', await day(a.page, 13));
  await a.page.click('button:text-is("Save")');
  await a.page.waitForSelector('.pass h1');
  await a.page.goto(base + '#/settings');
  await a.page.click('text=Save to Google Drive');
  await synced(a.page);
  await b.page.click('text=Bring my list from Google Drive');
  await b.page.click('text=Save to Google Drive');
  await until(() => b.page.evaluate(() => Object.keys(window.carryOn.store.doc.trips).length === 1), 'the trip on the second phone');
  // The first phone, with no connection, moves the trip a week later: Porto moves with it.
  let down = false;
  await a.ctx.route('https://www.googleapis.com/**', r => (down ? r.abort('internetdisconnected') : r.fallback()));
  down = true;
  await a.ctx.setOffline(true);
  await a.page.goto(edit);
  await a.page.fill('#start', await day(a.page, 17));
  await a.page.fill('#end', await day(a.page, 23));
  assert.equal(await a.page.inputValue('.stop input[type=date]'), await day(a.page, 20), 'Porto moves with it');
  await a.page.click('button:text-is("Save")');
  await a.page.waitForSelector('.pass h1');
  // The second names it, and syncs.
  await b.page.goto(edit);
  await b.page.fill('#name', 'Portugal');
  await b.page.click('button:text-is("Save")');
  await b.page.waitForSelector('.pass h1');
  await b.page.click('#cloud');
  await synced(b.page);
  // Back online, the first syncs, and so does the second again: the name, the dates and Porto on both.
  down = false;
  await a.ctx.setOffline(false);
  await until(async () => (await a.page.locator('.pass h1').innerText()) === 'PORTUGAL', 'the name on the first phone');
  await synced(a.page);
  await b.page.click('#cloud');
  await until(async () => (await b.page.locator('.pass-row dd').first().innerText()) === await b.page.evaluate(n => window.carryOn.D.long(n), await day(b.page, 17)), 'the new dates on the second phone');
  for (const p of [a.page, b.page]) {
    assert.equal(await p.locator('.pass h1').innerText(), 'PORTUGAL');
    assert.equal(await p.locator('.pass-row dd').nth(1).innerText(), await p.evaluate(n => window.carryOn.D.long(n), await day(p, 23)), 'back on the new day');
    assert.match(await p.locator('.pass .sub').innerText(), /^Lisbon → Porto, Portugal$/, 'Porto on it');
    assert.equal(await p.locator('.stop-out').count(), 0, 'nothing outside the dates');
  }
  // A stop outside the dates, as when one phone adds it while the other makes the trip shorter: said, with Edit trip.
  await a.page.evaluate(n => {
    const { store, M } = window.carryOn, id = Object.keys(store.doc.trips)[0];
    store.apply(d => M.putStop(d, id, { id: 's-faro', place: { name: 'Faro', admin: 'Faro', country: 'Portugal', cc: 'PT', lat: 37.0194, lon: -7.9322 }, from: n }));
    window.carryOn.render();
  }, await day(a.page, 25));
  const line = a.page.locator('.stop-out');
  assert.equal(await line.innerText(), `Faro isn’t on this trip: its first night, ${await a.page.evaluate(n => window.carryOn.D.long(n), await day(a.page, 25))}, is outside the dates. Edit trip`);
  assert.match(await a.page.locator('.pass .sub').innerText(), /^Lisbon → Porto,/, 'and not in the route');
  await fits(a.page, 'the trip with a stop outside its dates');
  await line.locator('a').click();
  await a.page.waitForSelector('.form');
  await a.page.click('[aria-label="Take Faro off"]');
  await a.page.click('button:text-is("Save")');
  await a.page.waitForSelector('.pass h1');
  assert.equal(await a.page.locator('.stop-out').count(), 0, 'taken off in Edit trip, it’s gone');
  assert.match(await a.page.locator('.pass .sub').innerText(), /^Lisbon → Porto, Portugal$/);
  await a.ctx.close(); await b.ctx.close();
}

// ================= A change while a phone's first sync is under way =================
// A phone turning Google Drive on makes its things with the same names as the Drive copy's into one (model.js
// mergeDocs, first). Something changed on it while that first sync runs makes the sync go round again, still as its
// first, so the phone's own Dog bag and Leash don't come back beside the ones from Drive.
{
  const g = fakeGoogle();
  const a = await phone({ google: g }), b = await phone({ google: g });
  const dogBag = p => p.evaluate(() => {
    const { store, M } = window.carryOn, bag = M.newId('b');
    store.apply(d => M.putBag(d, { id: bag, name: 'Dog bag', icon: '🐕', kind: 'bag' }));
    store.apply(d => M.putItem(d, { id: M.newId('i'), name: 'Leash', bag }));
    return bag;
  });
  for (const p of [a.page, b.page]) await p.click('text=Start with a starter list');
  await dogBag(a.page);
  const bBag = await dogBag(b.page);
  const synced = p => until(() => p.evaluate(() => document.getElementById('cloud').dataset.s === 'ok'), 'the sync', 20000);
  await a.page.goto(base + '#/settings');
  await a.page.click('text=Save to Google Drive');
  await until(async () => g.files().some(f => f.appProperties?.carryon === 'sync' && f.body), 'the file in Drive');
  await synced(a.page);
  // The second phone turns Drive on over a slow connection, and a thing goes into its Dog bag once the sync has read
  // the Drive copy.
  g.delay = 500;
  const from = g.calls.length;
  await b.page.goto(base + '#/settings');
  await b.page.click('text=Save to Google Drive');
  await until(() => g.calls.slice(from).some(c => c.includes('alt=media')), 'the first sync reading Drive', 15000);
  await b.page.evaluate(bag => { const { store, M } = window.carryOn; store.apply(d => M.putItem(d, { id: M.newId('i'), name: 'Poop bags', bag })); }, bBag);
  await synced(b.page);
  g.delay = 0;
  await wait(3500); // the change's own sync, if one is still to come
  await synced(b.page);
  const count = d => ({
    bags: Object.values(d.bags).filter(x => !x.del && x.name === 'Dog bag').length,
    leashes: Object.values(d.items).filter(x => !x.del && x.name === 'Leash').length,
    poop: Object.values(d.items).filter(x => !x.del && x.name === 'Poop bags').length,
  });
  const one = { bags: 1, leashes: 1, poop: 1 };
  assert.deepEqual(count(JSON.parse(g.files().find(f => f.appProperties?.carryon === 'sync').body)), one, 'one Dog bag and one Leash in Drive');
  assert.deepEqual(await b.page.evaluate(() => { const { store, M } = window.carryOn; return { bags: M.bags(store.doc).filter(x => x.name === 'Dog bag').length, ids: M.bags(store.doc).filter(x => x.name === 'Dog bag').map(x => M.items(store.doc, x.id).map(i => i.name).sort().join()) }; }),
    { bags: 1, ids: ['Leash,Poop bags'] }, 'one Dog bag on the phone, with its Leash and the thing put in it meanwhile');
  await a.page.click('#cloud');
  await synced(a.page);
  await until(() => a.page.evaluate(() => { const { store, M } = window.carryOn; return Object.values(store.doc.items).some(x => !M.gone(x) && x.name === 'Poop bags'); }), 'the new thing on the first phone');
  assert.equal(await a.page.evaluate(() => { const { store, M } = window.carryOn; return M.bags(store.doc).filter(x => x.name === 'Dog bag').length; }), 1, 'one Dog bag on the first phone');
  await a.ctx.close(); await b.ctx.close();
}

// ================= A phone turning on Google Drive after something was deleted on another =================
// Deleted on one phone means deleted on all: a phone that changed something earlier, and turns Drive on after
// another phone deleted it, doesn't bring it back. Something it added to a bag the other phone deleted since keeps
// that bag, holding only that.
{
  const g = fakeGoogle();
  const a = await phone({ google: g }), c = await phone({ google: g });
  for (const p of [a.page, c.page]) { await p.click('text=Start with a starter list'); await p.waitForSelector('text=No trips yet.'); }
  // The second phone gives Snacks a note, renames Leaving the house and adds a Retainer to the Toiletries bag. Later
  // the first deletes all three bags' worth, and saves to Drive.
  await c.page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.putItem(M.putBag(M.putItem(d, { id: 's-daybag-snacks', note: 'Trail mix' }), { id: 's-leave', name: 'Before we go' }), { name: 'Retainer', bag: 's-toiletries' })); });
  await wait(20);
  await a.page.evaluate(() => { const { store, M } = window.carryOn; store.apply(d => M.removeBag(M.removeBag(M.removeItem(d, 's-daybag-snacks'), 's-leave'), 's-toiletries')); });
  await a.page.goto(base + '#/settings');
  await a.page.click('text=Save to Google Drive');
  const inDrive = () => JSON.parse(g.files().find(f => f.appProperties?.carryon === 'sync')?.body || 'null');
  await until(() => inDrive()?.bags['s-leave'].del, 'the deletions in Drive');
  // Then the second phone turns Drive on.
  await c.page.goto(base + '#/settings');
  await c.page.click('text=Save to Google Drive');
  await until(() => c.page.evaluate(() => document.getElementById('cloud').dataset.s === 'ok' && !!JSON.parse(localStorage.getItem('carry-on.sync') || '{}').fileId), 'the second phone’s first sync');
  await c.page.goto(base + '#/list');
  await c.page.evaluate(() => window.carryOn.render());
  const headings = await c.page.locator('.bag.edit h2').allInnerTexts();
  assert.ok(!headings.includes('BEFORE WE GO') && !headings.includes('LEAVING THE HOUSE'), 'the jobs list stays deleted');
  assert.ok(headings.includes('DAY BAG'), `the rest of the list is there (${headings})`);
  assert.ok(!(await rowsText(c.page)).includes('Snacks'), 'Snacks stays deleted');
  assert.deepEqual(await c.page.locator('.bag.edit', { has: c.page.locator('h2', { hasText: /^Toiletries bag$/i }) }).locator('.name').allInnerTexts(), ['Retainer'], 'the Toiletries bag, with only the Retainer');
  const isGone = x => !!x?.del && x.del >= x.t;
  assert.ok(isGone(inDrive().bags['s-leave']) && isGone(inDrive().items['s-daybag-snacks']), 'and in Drive');
  await a.ctx.close(); await c.ctx.close();
}

assert.deepEqual(problems, [], 'problems while using it');
await browser.close();
server.close();
console.log('all good');
