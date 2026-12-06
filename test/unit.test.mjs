// The parts with no page: merging, the trip rules, the weather summary, plugs, and lists coming in.
//   node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import * as M from '../js/model.js';
import { plan, conditions, qtyOf, units, grown, tick, shortOf, whyNot, passes, whenWords, bagComing, legs, outside, legDays, occasionThings, onlyFor, recentPlaces, lastAdded, usedUp, usedGot, restock, homeLeft, textGroups, onGoing, toListDoc, condInfo, packedSince, WASH, alsoBy, ways, byWords, clock } from '../js/rules.js';
import { summarize, stale, tripWeather, tripDays, placeKey, forecastEdge, dayIcon, dayWords, searchPlaces, uvEstimate } from '../js/weather.js';
import { plugsFor, plugText, localCountry } from '../js/plugs.js';
import { parsePaste, encodeList, decodeList, guess, bagIcon, bagKind, sortLoose, listText, fitList, cleanList } from '../js/share.js';
import { starterList, starterHome } from '../js/starter.js';
import { tripCalendar, googleCalendarLink } from '../js/calendar.js';
import { store } from '../js/store.js'; // in Node there's no localStorage, so it keeps the doc in memory only
import { add, span, yearsBack, range, weekday, short, long, dayLong, nights, today as dayOf } from '../js/days.js';

const T = '2026-11-02';
// A trip that's over keeps the list it had (rules.js plan). The trips here have fixed dates and are about trips still to
// come, so the day plan() counts from is set before all of them; the tests of a trip that's over set their own.
clock.today = () => '2025-01-01';
const realToday = () => dayOf();
const starter = () => M.startWith(M.blankDoc(), starterList());
const names = (p, bagName) => p.groups.find(g => g.bag.name === bagName)?.rows.map(r => r.name) || [];
const allNames = p => p.groups.flatMap(g => g.rows.map(r => r.name));
const day = (d, hi, lo, extra = {}) => ({ d, hi, lo, mm: 0, ...extra });

function trip(doc, fields) {
  const id = 't1';
  return M.putTrip(doc, { id, start: T, end: add(T, 4), travel: 'fly', ...fields });
}

test('the starter list goes in untouched, in order', () => {
  const doc = starter();
  const bags = M.bags(doc);
  assert.equal(bags[0].name, 'Liquids bag');
  assert.equal(bags.at(-1).kind, 'back');
  assert.ok(M.items(doc).every(x => x.t === 0));
  assert.equal(M.items(doc, 's-clothes')[0].name, 'Underwear');
});

test('the starter list has the keys, the tickets, glasses, a neck pillow, a sun hat, a car charger, the hotel fridge and the one at home', () => {
  const doc = starter(), find = name => M.items(doc).find(x => x.name === name);
  const at = name => [doc.bags[find(name).bag].name, find(name).when];
  assert.deepEqual(at('Keys'), ['Documents and money', []]);
  assert.deepEqual(at('Boarding pass or tickets'), ['Documents and money', ['fly', 'train']]);
  assert.deepEqual(at('Glasses or contacts'), ['Toiletries bag', []]);
  assert.deepEqual(at('Neck pillow'), ['Day bag', ['fly']]);
  assert.deepEqual(at('Sun hat'), ['Clothes', ['hot', 'sun']]);
  assert.deepEqual(at('Car charger'), ['Electronics', ['drive']]);
  assert.deepEqual(at('The fridge and the hooks on the doors'), ['Leaving the hotel', []]);
  // What's still in use the night before, at home: the last jobs before locking up.
  assert.deepEqual(M.items(doc, 's-leave').map(x => x.name).slice(-3), ['Chargers out of the wall', 'Anything in the fridge', 'Lock the windows and doors']);
  assert.equal(find('Power bank').note, 'Carry-on only when flying, never a checked bag');
  assert.equal(find('Prescriptions').note, 'In your carry-on when flying, in case a bag goes missing');
  // A driving trip at home brings the car charger and leaves the tickets and the neck pillow.
  let d = M.setPref(doc, 'home', 'US');
  d = trip(d, { travel: 'drive', place: { name: 'Chicago', cc: 'US', country: 'United States' } });
  const p = plan(d, d.trips.t1), all = allNames(p);
  assert.ok(all.includes('Car charger') && all.includes('Keys'));
  assert.ok(!all.includes('Boarding pass or tickets') && !all.includes('Neck pillow'));
  assert.equal(p.groups.flatMap(g => g.rows).find(r => r.name === 'Power bank').note, 'Carry-on only when flying, never a checked bag');
});

test('a trip with no weather: always-things, the travel mode, and per-day counts', () => {
  let doc = starter();
  doc = M.setPref(doc, 'home', 'US');
  doc = trip(doc, { place: { name: 'Chicago', cc: 'US', country: 'United States' } });
  const t = doc.trips.t1, p = plan(doc, t);
  const all = allNames(p);
  assert.ok(all.includes('Toothbrush'));
  assert.ok(all.includes('Eye mask and earplugs'), 'flying brings the eye mask');
  assert.ok(!all.includes('Passport'), 'no passport at home');
  assert.ok(!all.includes('Swimsuit'));
  assert.ok(!names(p, 'Work bag').length, 'no work bag without work');
  const socks = p.groups.flatMap(g => g.rows).find(r => r.name === 'Socks');
  assert.equal(socks.qty, 5, 'four nights is five days of socks');
  assert.deepEqual(p.tasks.map(g => g.bag.name), ['Leaving the house']);
  assert.ok(p.left.some(l => l.item.name === 'Passport' && /abroad/.test(l.why)));
});

test('abroad: passport, and an adapter only where the plugs differ', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = trip(doc, { place: { name: 'Lisbon', cc: 'PT', country: 'Portugal' } });
  let p = plan(doc, doc.trips.t1);
  assert.ok(allNames(p).includes('Passport'));
  const adapter = p.groups.flatMap(g => g.rows).find(r => r.name === 'Plug adapter');
  assert.deepEqual(adapter.hits, ['plug']);
  assert.match(p.cond.why.plug, /Type C\/F, 230\u00a0V/);
  doc = trip(doc, { place: { name: 'Tokyo', cc: 'JP', country: 'Japan' } });
  p = plan(doc, doc.trips.t1);
  assert.ok(allNames(p).includes('Passport'));
  assert.ok(!allNames(p).includes('Plug adapter'), 'US plugs fit in Japan');
});

test('Puerto Rico, Guam, the US Virgin Islands and the Northern Mariana Islands count as home from the US, and the other way round', () => {
  const go = (home, ...places) => {
    let doc = trip(M.setPref(starter(), 'home', home), { place: places[0] });
    if (places[1]) doc = M.putStop(doc, 't1', { place: places[1], from: add(T, 2) });
    return plan(doc, doc.trips.t1);
  };
  const sanJuan = { name: 'San Juan', cc: 'PR', country: 'Puerto Rico' }, guam = { name: 'Hagåtña', cc: 'GU', country: 'Guam' };
  const chicago = { name: 'Chicago', cc: 'US', country: 'United States' }, pagoPago = { name: 'Pago Pago', cc: 'AS', country: 'American Samoa' };
  let p = go('US', sanJuan);
  assert.equal(p.cond.auto.abroad, false);
  assert.ok(!allNames(p).includes('Passport'), 'no passport for Puerto Rico');
  assert.equal(p.cond.no.abroad, 'Puerto Rico counts as home');
  // Its plugs are still its own country's, and they're the same.
  assert.equal(p.cond.auto.plug, false);
  assert.equal(p.cond.no.plug, 'Your plugs fit there');
  for (const [home, place] of [['PR', chicago], ['GU', chicago], ['VI', sanJuan], ['MP', guam], ['US', { name: 'Charlotte Amalie', cc: 'VI', country: 'U.S. Virgin Islands' }]]) {
    assert.equal(go(home, place).cond.auto.abroad, false, `${home} to ${place.cc}`);
  }
  // American Samoa runs its own entry checks.
  p = go('US', pagoPago);
  assert.equal(p.cond.auto.abroad, true);
  assert.ok(allNames(p).includes('Passport'));
  assert.equal(go('AS', chicago).cond.auto.abroad, true);
  // Anywhere else is still abroad from them, and two places that both count as home say so.
  assert.equal(go('PR', { name: 'Lisbon', cc: 'PT', country: 'Portugal' }).cond.auto.abroad, true);
  assert.equal(go('DE', sanJuan).cond.auto.abroad, true);
  assert.equal(go('US', sanJuan, guam).cond.no.abroad, 'Puerto Rico and Guam count as home');
  assert.equal(go('US', chicago).cond.no.abroad, 'In your home country');
});

test('Jersey, Guernsey and the Isle of Man from the UK, France’s overseas departments from France, and the Faroes and Greenland from Denmark count as home, both ways', () => {
  const go = (home, place) => {
    const doc = trip(M.setPref(starter(), 'home', home), { place });
    return plan(doc, doc.trips.t1);
  };
  const at = (cc, country) => ({ name: country, cc, country });
  for (const [home, cc, country] of [['GB', 'JE', 'Jersey'], ['GB', 'GG', 'Guernsey'], ['GB', 'IM', 'Isle of Man'], ['FR', 'GP', 'Guadeloupe'], ['FR', 'MQ', 'Martinique'],
    ['FR', 'GF', 'French Guiana'], ['FR', 'RE', 'Réunion'], ['FR', 'YT', 'Mayotte'], ['DK', 'FO', 'Faroe Islands'], ['DK', 'GL', 'Greenland']]) {
    const p = go(home, at(cc, country));
    assert.equal(p.cond.auto.abroad, false, `${home} to ${cc}`);
    assert.equal(p.cond.no.abroad, `${country} counts as home`);
    assert.ok(!allNames(p).includes('Passport') && !allNames(p).includes('Some local cash'), `no passport or local cash, ${home} to ${cc}`);
    // And the other way round.
    assert.equal(go(cc, at(home, home)).cond.auto.abroad, false, `${cc} to ${home}`);
  }
  // The plugs still go by each place's own sockets: the same as home's here.
  assert.equal(go('GB', at('JE', 'Jersey')).cond.no.plug, 'Your plugs fit there');
  assert.equal(go('FR', at('RE', 'Réunion')).cond.no.plug, 'Your plugs fit there');
  assert.equal(go('DK', at('FO', 'Faroe Islands')).cond.no.plug, 'Your plugs fit there');
  // Ireland from the UK, the Dutch Caribbean from the Netherlands, and one group from another stay abroad.
  for (const [home, cc] of [['GB', 'IE'], ['NL', 'BQ'], ['NL', 'AW'], ['GB', 'RE'], ['FR', 'JE'], ['DK', 'IS'], ['US', 'AS']]) {
    const p = go(home, at(cc, cc));
    assert.equal(p.cond.auto.abroad, true, `${home} to ${cc}`);
    assert.ok(allNames(p).includes('Passport') && allNames(p).includes('Some local cash'));
  }
});

test('Settings says what counts as abroad from home', async () => {
  const { abroadFrom } = await import('../js/rules.js');
  assert.equal(abroadFrom('US'), 'Trips outside the US and its territories count as abroad, and so does American Samoa.');
  assert.equal(abroadFrom('PR'), abroadFrom('US'));
  assert.equal(abroadFrom('JE'), 'Trips outside the UK, Jersey, Guernsey and the Isle of Man count as abroad, and so does Ireland.');
  assert.equal(abroadFrom('RE'), 'Trips outside France, Guadeloupe, Martinique, French Guiana, Réunion and Mayotte count as abroad.');
  assert.equal(abroadFrom('DK'), 'Trips outside Denmark, the Faroe Islands and Greenland count as abroad.');
  assert.equal(abroadFrom('DE'), 'Trips anywhere else count as abroad.');
});

test('where only some of your plugs fit, it says which, and the adapter stays for you to bring', () => {
  assert.equal(plugsFor('DE', 'CH').some, 'Two-pin plugs fit; grounded ones may need an adapter', 'a Schuko plug isn’t a Swiss one');
  assert.equal(plugsFor('US', 'CN').some, 'Two-pin plugs fit; grounded ones may need an adapter');
  assert.equal(plugsFor('US', 'JP').some, 'Two-pin plugs with blades the same width fit; others may need an adapter', 'older Japanese sockets are unpolarised');
  assert.equal(plugsFor('BZ', 'GB').some, 'Type G plugs fit; type A/B may need an adapter', 'a grounded plug that fits, and two-pin ones that don’t');
  for (const [a, b] of [['DE', 'FR'], ['GB', 'IE'], ['JP', 'US'], ['US', 'MX'], ['US', 'GB']]) assert.equal(plugsFor(a, b).some, '', `${a} to ${b}`);
  const go = (home, ...places) => {
    let doc = trip(M.setPref(starter(), 'home', home), { place: places[0] });
    if (places[1]) doc = M.putStop(doc, 't1', { place: places[1], from: add(T, 2) });
    return plan(doc, doc.trips.t1);
  };
  const zurich = { name: 'Zürich', cc: 'CH', country: 'Switzerland' }, paris = { name: 'Paris', cc: 'FR', country: 'France' };
  let p = go('DE', zurich);
  assert.equal(p.cond.auto.plug, false);
  assert.ok(!allNames(p).includes('Plug adapter'), 'no adapter on its own');
  assert.equal(p.cond.plugNote, 'Two-pin plugs fit; grounded ones may need an adapter');
  assert.equal(p.cond.no.plug, 'Two-pin plugs fit; grounded ones may need an adapter');
  assert.equal(p.cond.why.abroad, 'Switzerland', 'the passport’s reason is still the country');
  // With stops, each country that only partly fits is named, after the ones that fit.
  p = go('DE', paris, zurich);
  assert.equal(p.cond.plugNote, 'Switzerland: two-pin plugs fit; grounded ones may need an adapter');
  assert.equal(p.cond.no.plug, 'Your plugs fit in France · Switzerland: two-pin plugs fit; grounded ones may need an adapter');
  // Where every plug fits, nothing more to say.
  p = go('DE', paris);
  assert.equal(p.cond.plugNote, '');
  assert.equal(p.cond.no.plug, 'Your plugs fit there');
});

test('the first guess at home, from the browser’s languages', () => {
  const cases = [
    [['de'], 'DE'], [['fr'], 'FR'], [['ja'], 'JP'], [['zh-Hant-TW'], 'TW'], [['sr-Latn-RS'], 'RS'],
    [['de', 'en-US', 'en'], 'DE'], // Firefox in German: the first language counts, not the English after it
    [['en', 'en-GB'], 'GB'], [['en-US', 'en'], 'US'], [['pt-PT', 'pt'], 'PT'], [['zh-Hant'], 'TW'],
    [['en'], 'US'], [[], 'US'], [['!!', 'nl'], 'NL'], [['es-419'], 'US'],
  ];
  for (const [langs, cc] of cases) assert.equal(localCountry(langs), cc, langs.join(','));
});

test('°F where the weather service reports in it', () => {
  // Wikipedia, "Fahrenheit" (revision of 16 Oct 2026): the US and its territories, Palau, Micronesia, the Marshall
  // Islands and the Cayman Islands. Liberia was already here.
  for (const cc of ['US', 'PR', 'GU', 'VI', 'AS', 'MP', 'PW', 'FM', 'MH', 'KY', 'LR']) assert.equal(units(M.setPref(M.blankDoc(), 'home', cc)), 'F', cc);
  for (const cc of ['CA', 'GB', 'MX', 'BS', 'DE']) assert.equal(units(M.setPref(M.blankDoc(), 'home', cc)), 'C', cc);
  assert.equal(units(M.setPref(M.setPref(M.blankDoc(), 'home', 'PR'), 'units', 'C')), 'C', 'unless you say');
});

test('plugs', () => {
  assert.equal(plugsFor('US', 'GB').need, true);
  assert.equal(plugsFor('US', 'MX').need, false);
  assert.equal(plugsFor('DE', 'FR').need, false, 'a Europlug fits French sockets');
  assert.equal(plugsFor('GB', 'IE').need, false);
  assert.equal(plugsFor('US', 'GB').voltsDiffer, true);
  assert.equal(plugText(plugsFor('US', 'AU')), 'Type I, 230\u00a0V', 'with no break before the V');
});

test('plugs: only the socket types the IEC or Wikipedia list, so a European plug doesn’t “fit” in Dubai or China', () => {
  // The IEC's World Plugs list and Wikipedia's "Mains electricity by country" both give the United Arab Emirates and
  // Oman type G only, China types A and I, and the Solomon Islands type I.
  for (const [home, dest] of [['DE', 'AE'], ['DE', 'OM'], ['DE', 'CN'], ['GB', 'SB'], ['FR', 'IM'], ['US', 'AE']]) assert.equal(plugsFor(home, dest).need, true, `${home} to ${dest}`);
  assert.equal(plugsFor('US', 'CN').need, false, 'US two-pin plugs still fit in China');
  assert.equal(plugsFor('GB', 'AE').need, false);
  let d = M.setPref(starter(), 'home', 'DE');
  d = trip(d, { place: { name: 'Dubai', cc: 'AE', country: 'United Arab Emirates', lat: 25.0772, lon: 55.3093 } });
  const c = conditions(d, d.trips.t1);
  assert.deepEqual([c.auto.plug, c.why.plug], [true, 'Type G, 230\u00a0V']);
  assert.ok(allNames(plan(d, d.trips.t1)).includes('Plug adapter'));
  // A type either one lists stays: Israel's and Argentina's C, and Gibraltar's.
  for (const cc of ['IL', 'AR', 'GI']) assert.equal(plugsFor('DE', cc).need, false, cc);
});

test('plugs: a country with two voltages has both, and either one on the other side of 127 V says so', () => {
  // The IEC's World Plugs list, as Wikipedia's "Mains electricity by country" cites it row by row: Brazil, types C
  // and N, 127 and 220 V; Belize, types A, B and G, 110 and 220 V.
  assert.equal(plugText(plugsFor('US', 'BR')), 'Type C/N, 127 or 220\u00a0V');
  assert.equal(plugsFor('US', 'BR').voltsDiffer, true, 'Brazil’s 220 V from the US');
  assert.equal(plugsFor('DE', 'BR').voltsDiffer, true, 'its 127 V from Germany');
  assert.equal(plugsFor('DE', 'BR').need, false, 'a Europlug fits');
  assert.deepEqual([plugsFor('US', 'BZ').need, plugsFor('US', 'BZ').voltsDiffer], [false, true], 'US plugs fit in Belize, at 110 or 220 V');
  assert.equal(plugText(plugsFor('US', 'BZ')), 'Type A/B/G, 110 or 220\u00a0V');
  assert.equal(plugsFor('US', 'MX').voltsDiffer, false, 'one voltage, on the same side');
  // From home in Brazil, anywhere is on the other side of one of its voltages.
  assert.equal(plugsFor('BR', 'US').voltsDiffer, true);
  assert.equal(plugsFor('BR', 'AR').voltsDiffer, true);
  // On the list, with the check.
  let d = M.setPref(starter(), 'home', 'US');
  d = trip(d, { place: { name: 'Brasília', cc: 'BR', country: 'Brazil', lat: -15.7797, lon: -47.9297 } });
  assert.equal(conditions(d, d.trips.t1).why.plug, 'Type C/N, 127 or 220\u00a0V · check anything that heats up');
  // Five more as the IEC has them.
  for (const [cc, text] of [['NG', 'Type D/G, 230'], ['GI', 'Type C/G, 240'], ['LC', 'Type G, 240'], ['MN', 'Type C/E, 220'], ['UY', 'Type C/F/I/L, 230']]) assert.equal(plugText(plugsFor('US', cc)), `${text}\u00a0V`, cc);
});

test('weather: forecast thresholds and the reasons they give', () => {
  const wx = { at: 1, days: [day('2026-11-02', 30, 22, { uv: 9 }), day('2026-11-03', 29, 21, { pop: 70, mm: 8 }), day('2026-11-04', 31, 23, { pop: 10 })] };
  const w = summarize(wx);
  assert.equal(w.hot, true); assert.equal(w.rain, true); assert.equal(w.sun, true);
  assert.equal(w.cold, false); assert.equal(w.cool, false);
  let doc = M.setPref(starter(), 'home', 'US');
  doc = trip(doc, { place: { name: 'Miami', cc: 'US', lat: 25.7, lon: -80.2 }, end: '2026-11-04', wx });
  const p = plan(doc, doc.trips.t1);
  const all = allNames(p);
  for (const n of ['Swimsuit', 'Sandals', 'Sunscreen', 'Umbrella', 'Rain jacket']) assert.ok(all.includes(n), n);
  for (const n of ['Warm coat', 'Light jacket', 'Snow boots']) assert.ok(!all.includes(n), n);
  assert.equal(p.cond.why.rain, 'Rain likely Tue');
  assert.equal(p.cond.why.hot, 'Highs up to 88°');
});

test('typical weather’s UV: an estimate, held to the same UV 6 as the forecast', async () => {
  // Six real places and weeks, the estimate from the archive's sunshine for the same dates in the three years before
  // (each day's mean, MJ/m²), against the most the forecast's own UV index said (Open-Meteo's historical forecast,
  // read 27 October 2026). It makes the forecast's call on five of the six; Cancún, at 6.2, it puts at about 5.
  const cases = [
    ['Mexico City, January', 19.4326, 2230, '2026-01-12', [16.83, 17.41, 18.31, 20.13, 20.35, 19.43, 19.87], 7.15],
    ['Cancún, January', 21.1743, 9, '2026-01-12', [16.76, 14.54, 14.01, 16.32, 15.53, 14.46, 15.79], 6.2],
    ['Honolulu, December', 21.3069, 4, '2025-12-08', [15.13, 16.61, 15.69, 15.68, 14.57, 14.11, 14.65], 5.9],
    ['Stockholm, June', 59.3293, 24, '2026-06-15', [26.14, 20.63, 23.94, 19.54, 20.71, 23.61, 25.92], 6.2],
    ['Aspen, March', 39.1911, 2404, '2026-03-09', [21.26, 16.44, 18.43, 17.67, 17.43, 16.02, 14.44], 6.7],
    ['Lisbon, October', 38.7223, 66, '2026-10-13', [12.37, 15.04, 8.9, 10.85, 11.43, 13.49, 8.03], 5.25],
  ];
  const calls = cases.map(([name, lat, elev, from, rad, forecast]) => {
    const days = rad.map((r, i) => ({ d: add(from, i), typ: 1, hi: 20, lo: 10, mm: 0, wet: 0, sn: 0, rad: r, uv: uvEstimate(lat, add(from, i), elev, r) }));
    return [name, summarize({ days }).sun, forecast >= 6];
  });
  assert.deepEqual(calls.filter(([, est, fc]) => est !== fc).map(([name]) => name), ['Cancún, January']);
  assert.deepEqual(calls.map(([, est]) => est), [true, false, false, true, true, false]);
  // Higher up, and nearer the sun's path, is stronger; clouds take it off; a polar night has none.
  assert.ok(uvEstimate(19.4, '2027-01-15', 2230, 20) > uvEstimate(19.4, '2027-01-15', 0, 20));
  assert.ok(uvEstimate(-33.9, '2027-01-15', 0, 30) > 9, 'Sydney in January');
  assert.ok(uvEstimate(-33.9, '2027-07-15', 0, 12) < 3, 'Sydney in July');
  assert.ok(uvEstimate(19.4, '2027-01-15', 0, 10) < uvEstimate(19.4, '2027-01-15', 0, 20));
  assert.equal(uvEstimate(78.2, '2027-12-15', 0, 0), 0, 'Svalbard in December');
  // The lookup puts it on each typical day, from the archive's height for the place, and the saved copy keeps it.
  const now = Date.parse('2026-11-02T12:00:00Z');
  const stub = weatherStub(now, (kind, u) => ({ raw: { elevation: 2230, daily: (() => {
    const time = range(u.searchParams.get('start_date'), u.searchParams.get('end_date'));
    return { time, temperature_2m_max: time.map(() => 22), temperature_2m_min: time.map(() => 8), precipitation_sum: time.map(() => 0), snowfall_sum: time.map(() => 0), shortwave_radiation_sum: time.map(() => 18) };
  })() } }));
  try {
    const wx = await tripWeather({ name: 'Mexico City', lat: 19.4326, lon: -99.1332, cc: 'MX' }, '2027-01-14', '2027-01-15', '2026-11-02', { now });
    assert.equal(wx.days[0].uv, uvEstimate(19.4326, '2027-01-14', 2230, 18));
    assert.equal(M.cleanWx(wx).days[0].uv, Math.round(wx.days[0].uv * 10) / 10);
    assert.equal(summarize(wx).sun, true, 'Mexico City in January has strong sun, with less than the 20 MJ of sunshine that used to decide');
  } finally { stub.restore(); }
  // In words: about, for an estimate.
  const doc = M.setPref(starter(), 'home', 'US');
  const reasons = days => { const d = trip(doc, { place: { name: 'Cancún', cc: 'MX', country: 'Mexico' }, start: days[0].d, end: days.at(-1).d, wx: { at: 1, days } }); return conditions(d, d.trips.t1); };
  const typ = (d, uv, rad = 15) => ({ d, typ: 1, hi: 24, lo: 18, mm: 0, wet: 0, sn: 0, rad, uv });
  assert.equal(reasons([typ('2027-01-14', 7.6), typ('2027-01-15', 6.8)]).why.sun, 'UV about 8 then');
  assert.equal(reasons([typ('2027-01-14', 3.6, 25)]).no.sun, 'UV about 3 then', 'a long sunny day with a low sun isn’t strong sun');
  assert.equal(reasons([day('2027-01-12', 24, 18, { uv: 5 }), typ('2027-01-13', 4.2)]).no.sun, 'UV up to 5, then about 4');
  // Typical days saved before the estimate go by their sunshine, as they did, until they're looked up again.
  const old = { d: '2027-06-15', typ: 1, hi: 20, lo: 10, mm: 0, wet: 0, sn: 0, rad: 22 };
  assert.equal(summarize({ days: [old] }).sun, true);
  assert.equal(M.cleanWx({ at: 1, days: [old] }).days[0].uv, undefined);
});

test('weather: cold, cool and typical weather', () => {
  const cold = summarize({ at: 1, days: [day('2026-12-01', 3, -4), day('2026-12-02', 5, -2, { snow: 2 })] });
  assert.equal(cold.cold, true); assert.equal(cold.cool, false); assert.deepEqual(cold.snowDays, ['2026-12-02']);
  const cool = summarize({ at: 1, days: [day('2026-10-01', 19, 11)] });
  assert.equal(cool.cool, true); assert.equal(cool.cold, false);
  const typ = summarize({ at: 1, days: [{ d: '2027-03-01', typ: 1, hi: 14, lo: 8, mm: 3, wet: 0.67, sn: 0, rad: 9 }, { d: '2027-03-02', typ: 1, hi: 13, lo: 7, mm: 0, wet: 0.33, sn: 0, rad: 12 }] });
  assert.equal(typ.typical, true); assert.equal(typ.rain, true); assert.equal(typ.sun, false); assert.equal(typ.cool, true);
});

test('some sun, a UV index of 3 or more, brings sunscreen but not the sun hat', () => {
  const doc = M.setPref(starter(), 'home', 'US');
  const go = (days, extra = {}) => {
    const d = trip(doc, { place: { name: 'Miami', cc: 'US', country: 'United States', lat: 25.77, lon: -80.19 }, start: days[0].d, end: days.at(-1).d, wx: { at: 1, days, v: 2 }, ...extra });
    return plan(d, d.trips.t1);
  };
  const typ = (d, uv) => ({ d, typ: 1, hi: 24, lo: 17, mm: 0, wet: 0, sn: 0, rad: 15, uv });
  // Miami in January: 24 °C, UV 4.
  let p = go([day('2027-01-12', 24, 17, { uv: 4.4 }), day('2027-01-13', 24, 18, { uv: 3.8 })]);
  assert.equal(p.cond.auto.uv, true); assert.equal(p.cond.auto.sun, false); assert.equal(p.cond.auto.hot, false);
  assert.equal(p.cond.why.uv, 'UV up to 4');
  assert.ok(allNames(p).includes('Sunscreen'), 'sunscreen from UV 3');
  assert.deepEqual(p.groups.flatMap(g => g.rows).find(r => r.name === 'Sunscreen').hits, ['uv']);
  assert.ok(!allNames(p).includes('Sun hat'), 'not the sun hat');
  assert.equal(p.left.find(l => l.item.name === 'Sun hat').why, 'Only when it’s hot or the sun’s strong');
  // Past the forecast, by the estimate, rounded down as Strong sun's no is.
  p = go([typ('2027-01-12', 5.7), typ('2027-01-13', 4.1)]);
  assert.equal(p.cond.why.uv, 'UV about 5 then'); assert.equal(p.cond.no.sun, 'UV about 5 then');
  // Strong sun is some sun too, by the same words.
  p = go([day('2027-01-12', 24, 17, { uv: 8.2 })]);
  assert.equal(p.cond.auto.uv, true); assert.equal(p.cond.why.uv, 'UV up to 8'); assert.equal(p.cond.why.sun, 'UV up to 8');
  assert.ok(allNames(p).includes('Sun hat'));
  // Under UV 3, neither, and it says how strong it got.
  p = go([day('2027-01-12', 12, 4.5, { uv: 2.9 })]);
  assert.equal(p.cond.auto.uv, false); assert.equal(p.cond.no.uv, 'UV up to 2');
  assert.ok(!allNames(p).includes('Sunscreen'));
  assert.equal(p.left.find(l => l.item.name === 'Sunscreen').why, 'Only when it’s hot or the sun’s strong or there’s some sun, or for swimming');
  // Turned off by hand, it stays off; on by hand, it's on.
  p = go([day('2027-01-12', 24, 17, { uv: 4.4 })], { set: { uv: { v: false, t: 1 } } });
  assert.equal(p.cond.on.uv, false); assert.ok(!allNames(p).includes('Sunscreen'));
  // A trip that's over, last looked up before there was Some sun, didn't have it.
  const was = clock.today;
  try {
    clock.today = () => '2027-02-01';
    p = go([day('2027-01-12', 24, 17, { uv: 4.4 })], { wx: { at: 1, days: [day('2027-01-12', 24, 17, { uv: 4.4 })] } });
    assert.equal(p.cond.auto.uv, false); assert.equal(p.cond.no.uv, 'Looked up before Carry On checked for it');
    assert.ok(!allNames(p).includes('Sunscreen'));
    assert.ok(go([day('2027-01-12', 24, 17, { uv: 4.4 })]).cond.auto.uv, 'looked up since, it has it');
  } finally { clock.today = was; }
  // With stops, the place it's in.
  let d = trip(doc, { place: { name: 'Chicago', cc: 'US', lat: 41.85, lon: -87.65 }, start: '2027-01-12', end: '2027-01-14', wx: { at: 1, v: 2, days: [day('2027-01-12', 0, -5, { uv: 1.2 }), day('2027-01-13', 0, -5, { uv: 1.1 }), day('2027-01-14', 0, -5, { uv: 1 })] } });
  d = M.putStop(d, 't1', { id: 's1', place: { name: 'Miami', cc: 'US', lat: 25.77, lon: -80.19 }, from: '2027-01-13' });
  d = M.setStopWx(d, 't1', 's1', { at: 1, v: 2, days: [day('2027-01-13', 24, 17, { uv: 4.4 }), day('2027-01-14', 24, 17, { uv: 4 })] });
  assert.equal(conditions(d, d.trips.t1).why.uv, 'UV up to 4 in Miami');
});

test('snow likely at a place 1,500 m up or higher is strong sun', async () => {
  const doc = M.setPref(starter(), 'home', 'US');
  // Aspen in February, past the forecast: snow on half the days, UV about 4.
  const typ = (d, uv = 4.2) => ({ d, typ: 1, hi: 0, lo: -12, mm: 2, wet: 0.1, sn: 0.5, rad: 12, uv });
  const days = [typ('2027-02-10'), typ('2027-02-11', 3.9), typ('2027-02-12', 4.4)];
  const go = (elev, extra = {}, d = doc) => {
    const x = trip(d, { place: { name: 'Aspen', cc: 'US', country: 'United States', lat: 39.19, lon: -106.82 }, start: '2027-02-10', end: '2027-02-12', wx: { at: 1, days, v: 2, ...(elev === null ? {} : { elev }) }, ...extra });
    return plan(x, x.trips.t1);
  };
  let p = go(2404);
  assert.equal(p.cond.auto.snow, true); assert.equal(p.cond.auto.sun, true);
  assert.equal(p.cond.why.sun, 'Sun on snow at 7,887 ft');
  assert.equal(p.cond.auto.uv, true); assert.equal(p.cond.why.uv, 'Sun on snow at 7,887 ft');
  for (const n of ['Sunscreen', 'Sun hat', 'Snow boots', 'Warm coat']) assert.ok(allNames(p).includes(n), n);
  assert.equal(go(2404, {}, M.setPref(doc, 'units', 'C')).cond.why.sun, 'Sun on snow at 2,404 m');
  // Lower down, or with no snow likely, or with no height known (a lookup from before), the UV decides.
  p = go(1200);
  assert.equal(p.cond.auto.sun, false); assert.equal(p.cond.no.sun, 'UV about 4 then');
  assert.ok(allNames(p).includes('Sunscreen') && !allNames(p).includes('Sun hat'), 'some sun: sunscreen, no hat');
  assert.equal(go(null).cond.auto.sun, false);
  assert.equal(go(1500).cond.auto.sun, true, '1,500 m counts');
  const dry = trip(doc, { place: { name: 'Aspen', cc: 'US', lat: 39.19, lon: -106.82 }, start: '2027-02-10', end: '2027-02-12', wx: { at: 1, v: 2, elev: 2404, days: days.map(d => ({ ...d, sn: 0 })) } });
  assert.equal(conditions(dry, dry.trips.t1).auto.sun, false);
  // A trip that's over, looked up before, keeps what it had.
  const was = clock.today;
  try {
    clock.today = () => '2027-03-01';
    assert.equal(go(2404, { wx: { at: 1, days, elev: 2404 } }).cond.auto.sun, false);
  } finally { clock.today = was; }
  // With stops, only the high place's snow, and it's named.
  let d = trip(doc, { place: { name: 'Denver', cc: 'US', lat: 39.74, lon: -104.98 }, start: '2027-02-08', end: '2027-02-12', wx: { at: 1, v: 2, elev: 1609, days: [typ('2027-02-08', 3), typ('2027-02-09', 3)].map(x => ({ ...x, sn: 0 })) } });
  d = M.putStop(d, 't1', { id: 's1', place: { name: 'Aspen', cc: 'US', lat: 39.19, lon: -106.82 }, from: '2027-02-10' });
  d = M.setStopWx(d, 't1', 's1', { at: 1, v: 2, elev: 2404, days });
  assert.equal(conditions(d, d.trips.t1).why.sun, 'Sun on snow at 7,887 ft in Aspen');
  // The lookup keeps the place's height, from the forecast or the archive, and so does the saved copy.
  const now = Date.parse('2026-11-02T12:00:00Z');
  const stub = weatherStub(now, (kind, u) => {
    const time = range(u.searchParams.get('start_date'), u.searchParams.get('end_date'));
    return { raw: { elevation: kind === 'forecast' ? 2417 : 2404, daily: { time, temperature_2m_max: time.map(() => 0), temperature_2m_min: time.map(() => -10), precipitation_sum: time.map(() => 2), snowfall_sum: time.map(() => 3), shortwave_radiation_sum: time.map(() => 12), uv_index_max: time.map(() => 3) } } };
  });
  try {
    const place = { name: 'Aspen', lat: 39.19, lon: -106.82, cc: 'US' };
    let wx = await tripWeather(place, '2026-11-04', '2026-11-05', '2026-11-02', { now });
    assert.equal(wx.elev, 2417);
    assert.equal(M.cleanWx(wx).elev, 2417);
    wx = await tripWeather(place, '2027-02-10', '2027-02-11', '2026-11-02', { now });
    assert.equal(wx.elev, 2404, 'from the archive, past the forecast');
  } finally { stub.restore(); }
  assert.equal(M.cleanWx({ at: 1, days, elev: 'high' }).elev, undefined);
});

test('a sunscreen already on a list that came for strong sun comes for some sun too', () => {
  const before = Date.UTC(2026, 10, 20), since = Date.UTC(2026, 11, 7);
  const item = (name, when, t = before) => M.cleanItem({ id: 'i1', name, bag: 'b1', when, t });
  assert.deepEqual(item('Sunscreen', ['hot', 'sun', 'swim']).when, ['hot', 'sun', 'swim', 'uv']);
  assert.deepEqual(item('SPF 50 lotion', ['sun']).when, ['sun', 'uv']);
  assert.deepEqual(item('Sunblock', ['sun', 'Long-stay']).when, ['Long-stay', 'sun', 'uv']);
  // Only for strong sun: one that never came for it, the sun hat, after-sun, and one changed since are as saved.
  assert.deepEqual(item('Sunscreen', ['hot', 'swim']).when, ['hot', 'swim']);
  assert.deepEqual(item('Sun hat', ['hot', 'sun']).when, ['hot', 'sun']);
  assert.deepEqual(item('After-sun', ['sun']).when, ['sun']);
  assert.deepEqual(item('Sunscreen', ['hot', 'sun', 'swim'], since).when, ['hot', 'sun', 'swim'], 'Some sun taken off it stays off');
  // The line is when this version was merged (10:25 am Eastern, 6 December 2026): changed on the copy before, up to then.
  const live = Date.UTC(2026, 11, 6, 15, 25);
  assert.deepEqual(item('Sunscreen', ['sun'], Date.UTC(2026, 11, 6, 2)).when, ['sun', 'uv'], 'changed the evening before it went live');
  assert.deepEqual(item('Sunscreen', ['sun'], live - 1).when, ['sun', 'uv']);
  assert.deepEqual(item('Sunscreen', ['sun'], live).when, ['sun'], 'changed once it was merged');
  // The starter list's is already so, untouched; and one edited now keeps what it's given.
  const s = starter(), sun = Object.values(s.items).find(x => x.name === 'Sunscreen');
  assert.deepEqual(sun.when, ['hot', 'sun', 'swim', 'uv']); assert.equal(sun.t, 0);
  const off = M.putItem(s, { id: sun.id, when: ['hot', 'sun', 'swim'] });
  assert.deepEqual(M.cleanDoc(JSON.parse(JSON.stringify(off))).items[sun.id].when, ['hot', 'sun', 'swim']);
  // A list saved before: read back, it has Some sun, the same every time, and it wins over the one without in a merge,
  // whichever side has it (a copy of Carry On from before, saving the list, keeps the key).
  const old = { ...M.blankDoc(), bags: { b1: { id: 'b1', name: 'Liquids', icon: '🧴', kind: 'bag', order: 0, when: [], unless: [], note: '', t: before } },
    items: { i1: { id: 'i1', name: 'Sunscreen', bag: 'b1', order: 0, when: ['hot', 'sun', 'swim'], unless: [], qty: 1, per: '', note: '', t: before } } };
  const read = M.cleanDoc(old);
  assert.deepEqual(read.items.i1.when, ['hot', 'sun', 'swim', 'uv']);
  assert.equal(read.items.i1.t, before, 'its change time is as it was');
  assert.equal(M.canon(M.cleanDoc(JSON.parse(M.canon(read)))), M.canon(read));
  assert.deepEqual(M.mergeDocs(old, read).items.i1.when, ['hot', 'sun', 'swim', 'uv']);
  assert.deepEqual(M.mergeDocs(read, old).items.i1.when, ['hot', 'sun', 'swim', 'uv']);
});

test('a long trip that starts mild and ends cold brings the light jacket as well as the warm coat', () => {
  const doc = M.setPref(starter(), 'home', 'US');
  // A run of days: lows (°C) one a day from the first day.
  const run = (from, lows) => lows.map((lo, i) => day(add(from, i), lo + 8, lo));
  const go = (days, extra = {}) => {
    const d = trip(doc, { place: { name: 'Denver', cc: 'US', country: 'United States', lat: 39.74, lon: -104.98 }, start: days[0].d, end: days.at(-1).d, wx: { at: 1, days, v: 2 }, ...extra });
    return plan(d, d.trips.t1);
  };
  // Ten days: seven of light-jacket weather (lows 8.6–11.4 °C, 47–53 °F), then frost.
  const month = run('2027-03-01', [11.4, 10.8, 10, 9.6, 9.2, 8.8, 8.6, 2, -1, -3]);
  let p = go(month);
  assert.equal(p.cond.auto.cold, true);
  assert.equal(p.cond.auto.cool, true, 'cool comes along with cold');
  assert.equal(p.cond.why.cool, 'Lows of 47–53° on 7 days');
  assert.equal(p.cond.why.cold, 'Lows down to 27°');
  assert.ok(allNames(p).includes('Light jacket') && allNames(p).includes('Warm coat'));
  // Eight days is enough; a week isn't, nor two days of light-jacket weather.
  assert.equal(go(run('2027-03-01', [11, 10, 9, 2, 1, 0, -1, -2])).cond.auto.cool, true);
  p = go(run('2027-03-01', [11, 10, 9, 2, 1, 0, -1]));
  assert.equal(p.cond.auto.cool, false); assert.equal(p.cond.no.cool, 'Cold instead');
  assert.ok(!allNames(p).includes('Light jacket'));
  assert.equal(go(run('2027-03-01', [11, 10, 4, 3, 2, 1, 0, -1, -2, -3])).cond.auto.cool, false, 'a low of 4 °C is cold, not mild');
  // Lows that all round the same say one number; a long trip that's only mild is plain cool.
  assert.equal(go(run('2027-03-01', [9, 9.1, 8.9, 2, 1, 0, -1, -2])).cond.why.cool, 'Lows of 48° on 3 days');
  p = go(run('2027-03-01', [12, 11, 10, 9, 9, 10, 11, 12]));
  assert.equal(p.cond.auto.cold, false); assert.equal(p.cond.why.cool, 'Lows down to 48°');
  // With stops, the days of light-jacket weather all in one place name it.
  let d = trip(doc, { place: { name: 'Denver', cc: 'US', lat: 39.74, lon: -104.98 }, start: '2027-03-01', end: '2027-03-10', wx: { at: 1, v: 2, days: run('2027-03-01', [11, 10, 9, 8, 2, 1, 0, -1, -2, -3]) } });
  d = M.putStop(d, 't1', { id: 's1', place: { name: 'Aspen', cc: 'US', lat: 39.19, lon: -106.82 }, from: '2027-03-05', wx: { at: 1, v: 2, days: run('2027-03-01', [0, 0, 0, 0, -5, -6, -7, -8, -9, -10]) } });
  assert.equal(conditions(d, d.trips.t1).why.cool, 'Lows of 46–52° on 4 days in Denver');
});

test('a trip that’s over keeps what the weather rules said when it was last looked up', async () => {
  const doc = M.setPref(starter(), 'home', 'US');
  const days = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10'].map((k, i) => day(k, 14, [11, 10, 9, 8, 2, 1, 0, -1, -2, -3][i]));
  const go = wx => {
    const d = trip(doc, { place: { name: 'Denver', cc: 'US', lat: 39.74, lon: -104.98 }, start: '2026-03-01', end: '2026-03-10', wx });
    return conditions(d, d.trips.t1);
  };
  const was = clock.today;
  try {
    clock.today = () => '2026-04-01';
    // Looked up by a copy of Carry On from before cool came along with cold: the light jacket stays home, as it did.
    assert.equal(go({ at: 1, days }).auto.cool, false);
    assert.equal(go({ at: 1, days }).no.cool, 'Cold instead');
    // Looked up since, it keeps the rule it was packed by.
    assert.equal(go({ at: 1, days, v: 2 }).auto.cool, true);
    // Still to come, or under way, it goes by the rules as they are now, whatever its lookup.
    clock.today = () => '2026-03-10';
    assert.equal(go({ at: 1, days }).auto.cool, true);
  } finally { clock.today = was; }
  // A lookup says which rules read it, and the saved copy keeps that; one from before has none.
  const now = Date.parse('2026-11-02T12:00:00Z');
  const stub = weatherStub(now);
  try {
    const wx = await tripWeather({ name: 'Denver', lat: 39.74, lon: -104.98, cc: 'US' }, '2026-11-03', '2026-11-04', '2026-11-02', { now });
    assert.equal(wx.v, 2);
    assert.equal(M.cleanWx(wx).v, 2);
  } finally { stub.restore(); }
  assert.equal(M.cleanWx({ at: 1, days }).v, undefined);
  assert.equal(M.cleanWx({ at: 1, days, v: 'x' }).v, undefined);
});

test('the reasons say what the rules saw', () => {
  const doc = M.setPref(starter(), 'home', 'US');
  const why = (days, place = { name: 'Seattle', cc: 'US' }) => {
    const d = trip(doc, { place, start: days[0].d, end: days.at(-1).d, wx: { at: 1, days } });
    return conditions(d, d.trips.t1).why;
  };
  const typ = (d, hi, lo, extra = {}) => ({ d, typ: 1, hi, lo, mm: 0, wet: 0, sn: 0, rad: 5, ...extra });
  // Seattle in late November: cold from the highs, not the lows.
  assert.equal(why([typ('2026-11-23', 9, 5), typ('2026-11-24', 9, 6)]).cold, 'Highs around 48°');
  assert.equal(why([day('2026-12-01', 3, -4), day('2026-12-02', 5, -2)]).cold, 'Lows down to 25°');
  // Rain from the millimetres on a day with a low chance is forecast, not likely.
  assert.equal(why([day('2026-11-02', 15, 8, { pop: 20, mm: 4 }), day('2026-11-03', 15, 8, { pop: 10 })]).rain, 'Rain forecast Mon');
  assert.equal(why([day('2026-11-02', 15, 8, { pop: 70, mm: 4 }), day('2026-11-03', 15, 8, { pop: 20, mm: 5 })]).rain, 'Rain forecast Mon and Tue');
  assert.equal(why([day('2026-11-02', 15, 8, { pop: 70, mm: 4 }), day('2026-11-03', 15, 8, { pop: 60 })]).rain, 'Rain likely Mon and Tue');
  // Over more than a week a weekday could be either of two, so it has its date: two weeks from Sun 1 Nov.
  const wet = d => (d === '2026-11-02' || d === '2026-11-09' ? { pop: 70, mm: 4 } : {});
  assert.equal(why(range('2026-11-01', '2026-11-15').map(d => day(d, 15, 8, wet(d)))).rain, 'Rain likely Mon 2 and Mon 9');
  assert.equal(why(range('2026-11-01', '2026-11-15').map(d => day(d, 15, 8, d === '2026-11-02' || d === '2026-11-08' ? { pop: 70 } : {}))).rain, 'Rain likely Mon and Sun', 'a week or less: weekdays alone');
  assert.equal(why(range('2026-11-01', '2026-11-15').map(d => day(d, 15, 8, d < '2026-11-05' ? { pop: 70 } : {}))).rain, 'Rain likely on 4 days');
  // Typical weather that's wet or snowy nearly every day.
  assert.equal(why([typ('2027-01-10', -2, -8, { wet: 0.9, sn: 0.95 })]).rain, 'Rain most days this time of year');
  assert.equal(why([typ('2027-01-10', -2, -8, { wet: 0.9, sn: 0.95 })]).snow, 'Snow most days this time of year');
  assert.equal(why([typ('2027-01-10', -2, -8, { wet: 0.4, sn: 0.2 })]).rain, 'Rain on about 4 days in 10 this time of year');
  assert.equal(why([typ('2027-01-10', -2, -8, { wet: 0.4, sn: 0.2 })]).snow, 'Snow on about 2 days in 10 this time of year');
  // The plug: one line, no brackets.
  assert.equal(why([day('2026-11-02', 15, 8)], { name: 'Lisbon', cc: 'PT', country: 'Portugal' }).plug, 'Type C/F, 230\u00a0V · check anything that heats up');
});

test('what an occasion brings and keeps home, in My list’s order, a bag’s things with their bag', () => {
  let doc = starter();
  const names = x => (x.bag ? x.bag.name : x.item.name);
  assert.deepEqual(occasionThings(doc, 'work').comes.map(names), ['Work bag'], 'its things go with it');
  assert.deepEqual(occasionThings(doc, 'swim').comes.map(names), ['Sunscreen', 'Swimsuit', 'Sandals']);
  assert.deepEqual(occasionThings(doc, 'swim').stays, []);
  doc = M.putTag(doc, { id: 'o-beach', name: 'Beach' });
  assert.deepEqual(occasionThings(doc, 'o-beach'), { comes: [], stays: [] }, 'a new one brings nothing yet');
  doc = M.putItem(doc, { id: 'i-towel', name: 'Beach towel', bag: 's-daybag', when: ['o-beach'] });
  doc = M.putItem(doc, { id: 's-electronics-laptop-and-charger', unless: ['o-beach'] });
  doc = M.putItem(doc, { id: 's-work-badge', when: ['o-beach'] });
  doc = M.putBag(doc, { id: 's-work', unless: ['o-beach'] });
  const beach = occasionThings(doc, 'o-beach');
  assert.deepEqual(beach.comes.map(names), ['Beach towel', 'Badge'], 'the Day bag comes before the Work bag');
  assert.deepEqual(beach.stays.map(names), ['Laptop and charger', 'Work bag']);
  // Deleted, it's gone from the list.
  assert.deepEqual(occasionThings(M.removeItem(doc, 'i-towel'), 'o-beach').comes.map(names), ['Badge']);
});

test('why something isn’t coming, in words: conditions by their phrase, occasions by name', () => {
  const doc = starter(), work = M.tags(doc).find(g => g.name === 'Work').id, swim = M.tags(doc).find(g => g.name === 'Swimming').id;
  const why = (when, unless = [], on = {}) => whyNot(doc, { when, unless }, passes({ when, unless }, on));
  assert.equal(why(['cool']), 'Only when it’s cool');
  assert.equal(why(['abroad']), 'Only when abroad');
  assert.equal(why(['cold', 'snow']), 'Only when it’s cold or snow’s likely');
  assert.equal(why([work]), 'Only for work');
  assert.equal(why(['hot', swim]), 'Only when it’s hot or for swimming');
  assert.equal(why(['hot', 'sun', swim]), 'Only when it’s hot or the sun’s strong, or for swimming');
  assert.equal(why([], ['drive'], { drive: true }), 'Not when you’re driving');
  assert.equal(why([], [work], { [work]: true }), 'Not for work');
  assert.equal(whenWords(doc, ['plug']), 'when the plugs are different');
});

test('what came only for an occasion deleted since stays home, on every trip, and says which', () => {
  let doc = M.putTag(starter(), { id: 'o-wed', name: 'Wedding', icon: '💍' });
  doc = M.putItem(doc, { id: 'i-suit', name: 'Suit', bag: 's-clothes', when: ['o-wed'] });
  doc = M.putItem(doc, { id: 'i-tie', name: 'Tie', bag: 's-clothes', when: ['o-wed', 'dressy'] });
  doc = M.putItem(doc, { id: 'i-jeans', name: 'Jeans', bag: 's-clothes', unless: ['o-wed'] });
  doc = M.putBag(doc, { id: 'b-golf', name: 'Golf bag', icon: '⛳', when: ['o-wed'] });
  doc = M.putItem(doc, { id: 'i-clubs', name: 'Clubs', bag: 'b-golf' });
  doc = M.setCond(trip(doc, {}), 't1', 'o-wed', true);
  const before = plan(doc, doc.trips.t1);
  assert.ok(['Suit', 'Tie', 'Clubs'].every(n => allNames(before).includes(n)) && !allNames(before).includes('Jeans'), 'picked, it brings them');
  later();
  const gone = M.removeTag(doc, 'o-wed'), p = plan(gone, gone.trips.t1);
  assert.equal(conditions(gone, gone.trips.t1).on['o-wed'], undefined, 'though the trip had it picked');
  assert.deepEqual(['Suit', 'Tie', 'Clubs', 'Jeans'].map(n => allNames(p).includes(n)), [false, false, false, true]);
  // Left off this trip says why: only for an occasion that's gone. What has another way in says that one.
  assert.equal(p.left.find(l => l.item.name === 'Suit').why, 'Only for wedding (deleted)');
  assert.equal(p.left.find(l => l.item.name === 'Tie').why, 'Only for dressing up');
  assert.deepEqual(p.leftBags.filter(l => l.bag.id === 'b-golf').map(l => [l.count, l.why]), [[1, 'Only for wedding (deleted)']]);
  assert.equal(whenWords(gone, ['o-wed', 'hot']), 'when it’s hot');
  assert.equal(whenWords(gone, ['o-wed', 'o-gone']), 'for wedding (deleted)', 'a key with nothing here isn’t named');
  // What deleting it would keep home, as Delete asks: not what has another way in, nor what's in a bag that does.
  const names = x => (x.bag ? x.bag.name : x.item.name);
  let more = M.putItem(doc, { id: 'i-ring', name: 'Ring', bag: 'b-golf', when: ['o-wed'] });
  more = M.putItem(more, { id: 'i-shoes', name: 'Dress shoes', bag: 's-clothes', when: ['o-wed', 'o-old'] });
  more = M.removeTag(M.putTag(more, { id: 'o-old', name: 'Gala' }), 'o-old');
  assert.deepEqual(onlyFor(more, 'o-wed').map(names), ['Suit', 'Dress shoes', 'Golf bag']);
  assert.deepEqual(onlyFor(more, 'swim'), []);
  // Undo brings the occasion back, picked on the trip as it was, on every device.
  later();
  const back = M.restoreTag(gone, 'o-wed');
  assert.ok(['Suit', 'Tie', 'Clubs'].every(n => allNames(plan(back, back.trips.t1)).includes(n)));
  for (const m of [M.mergeDocs(gone, back), M.mergeDocs(back, gone)]) assert.ok(!M.gone(m.tags['o-wed']));
});

test('each day’s picture has words for a screen reader', () => {
  const words = [0, 2, 3, 45, 53, 63, 73, 81, 85, 95].map(code => [dayIcon({ code }), dayWords({ code })]);
  assert.deepEqual(words, [['☀️', 'sunny'], ['🌤️', 'partly cloudy'], ['☁️', 'cloudy'], ['🌫️', 'fog'], ['🌦️', 'drizzle'], ['🌧️', 'rain'], ['🌨️', 'snow'], ['🌦️', 'showers'], ['🌨️', 'snow showers'], ['⛈️', 'thunderstorms']]);
  const typ = extra => ({ typ: 1, wet: 0, sn: 0, rad: 10, ...extra });
  assert.deepEqual([typ({ sn: 0.5 }), typ({ wet: 0.67 }), typ({ wet: 0.33 }), typ({ rad: 20 }), typ({})].map(dayWords), ['snowy', 'often wet', 'sometimes wet', 'usually sunny', 'usually dry']);
  assert.equal(dayWords({}), '');
});

test('the conditions sheet says why the place or weather says no', () => {
  const doc = M.setPref(M.setPref(starter(), 'home', 'US'), 'units', 'F');
  const no = (days, place = { name: 'Seattle', cc: 'US' }) => {
    const d = trip(doc, { place, start: days[0].d, end: days.at(-1).d, wx: days.length ? { at: 1, days } : undefined });
    return conditions(d, d.trips.t1).no;
  };
  const typ = (d, hi, lo, extra = {}) => ({ d, typ: 1, hi, lo, mm: 0, wet: 0, sn: 0, rad: 5, ...extra });
  const mild = no([day('2026-11-02', 22, 16, { pop: 10, uv: 4 }), day('2026-11-03', 24, 17, { pop: 20, uv: 5 })]);
  assert.deepEqual([mild.hot, mild.cool, mild.cold, mild.rain, mild.snow, mild.sun, mild.abroad, mild.plug],
    ['Highs up to 75°', 'Lows 61° and up', 'Lows 61° and up', 'No rain forecast', 'No snow forecast', 'UV up to 5', 'In your home country', 'In your home country']);
  assert.equal(no([day('2026-12-01', 3, -4)]).cool, 'Cold instead');
  const far = no([typ('2027-03-01', 14, 8, { wet: 0.2, sn: 0 }), typ('2027-03-02', 13, 7, { wet: 0.2, sn: 0.1 })]);
  assert.deepEqual([far.rain, far.snow, far.sun], ['Rain on about 2 days in 10', 'Snow on about 1 day in 10', 'Not much sun then']);
  assert.equal(no([typ('2027-03-01', 14, 8, { wet: 0.02 })]).rain, 'Hardly any rain then');
  // Abroad where the plugs fit, and where only some do.
  assert.equal(no([day('2026-11-02', 15, 8)], { name: 'Mexico City', cc: 'MX', country: 'Mexico' }).plug, 'Your plugs fit there');
  assert.equal(no([day('2026-11-02', 15, 8)], { name: 'Tokyo', cc: 'JP', country: 'Japan' }).plug, 'Two-pin plugs with blades the same width fit; others may need an adapter');
});

test('a condition that’s off never shows its own limit: its numbers round as the days do, and say just under or over it at the limit', () => {
  const cond = (units, days) => {
    const d = trip(M.setPref(M.setPref(starter(), 'home', 'US'), 'units', units), { place: { name: 'Seattle', cc: 'US' }, start: days[0].d, end: days.at(-1).d, wx: { at: 1, days } });
    return conditions(d, d.trips.t1);
  };
  const fc = (hi, lo, uv = 2) => [day('2027-01-08', hi, lo, { uv, pop: 0 }), day('2027-01-09', hi - 3, lo + 2, { uv: 1, pop: 0 })];
  const typ = (wet, uv) => [{ d: '2027-01-08', typ: 1, hi: 20, lo: 15, mm: 0, wet, sn: 0, rad: 10, uv }, { d: '2027-01-09', typ: 1, hi: 20, lo: 15, mm: 0, wet, sn: 0, rad: 10, uv }];
  const fromF = f => (f - 32) * 5 / 9;
  // Hot starts at 28 °C (82.4 °F), cool at 13 °C (55.4 °F), cold at 4 °C (39.2 °F), strong sun at UV 6, and typical
  // rain at 3 days in 10. A day shows its high and low to the nearest degree, and so does the reason, but where that
  // would be the limit itself it says just under or just over it.
  for (const [units, hot, cool, cold] of [['C', ['27.6', 'just under 28°'], ['13.3', 'just over 13°'], ['4.3', 'just over 4°']], ['F', ['27.6', 'up to 82°'], ['13.3', '56° and up'], ['4.3', '40° and up']]]) {
    let c = cond(units, fc(+hot[0], 16, 5.6));
    assert.equal(c.auto.hot, false); assert.equal(c.no.hot, `Highs ${hot[1]}`, `${units}: a high of ${hot[0]} °C`);
    assert.equal(c.auto.sun, false); assert.equal(c.no.sun, 'UV up to 5', `${units}: UV 5.6`);
    c = cond(units, fc(20, +cool[0]));
    assert.equal(c.auto.cool, false); assert.equal(c.no.cool, `Lows ${cool[1]}`, `${units}: a low of ${cool[0]} °C`);
    c = cond(units, fc(20, +cold[0]));
    assert.equal(c.auto.cold, false); assert.equal(c.no.cold, `Lows ${cold[1]}`, `${units}: a low of ${cold[0]} °C`);
    c = cond(units, typ(0.27, 5.6));
    assert.equal(c.auto.rain, false); assert.equal(c.no.rain, 'Rain on about 2 days in 10', `${units}: rain 0.27 of days`);
    assert.equal(c.auto.sun, false); assert.equal(c.no.sun, 'UV about 5 then', `${units}: an estimate of 5.6`);
  }
  // Away from the limit, the reason and the day say the same: 26.6 °C is 27° on the day.
  assert.equal(cond('C', fc(26.6, 16)).no.hot, 'Highs up to 27°');
  assert.equal(cond('C', fc(20, 13.6)).no.cool, 'Lows 14° and up');
  // A high of 82.2 °F is under Hot's 82.4 °F: 82° in °F, which isn't over 82, and in °C it's 28°, the limit.
  assert.equal(cond('F', fc(fromF(82.2), 16)).no.hot, 'Highs up to 82°');
  assert.equal(cond('C', fc(fromF(82.2), 16)).no.hot, 'Highs just under 28°');
  // Lows that show as 55 °F or 39 °F, the limits in °F, are just over them.
  assert.equal(cond('F', fc(20, fromF(55.45))).no.cool, 'Lows just over 55°');
  assert.equal(cond('F', fc(20, fromF(39.3))).no.cold, 'Lows just over 39°');
  assert.equal(cond('F', fc(20, fromF(55.6))).no.cool, 'Lows 56° and up');
  // The reasons for a condition that's on still round to the nearest.
  assert.equal(cond('C', fc(28.4, 16)).why.hot, 'Highs up to 28°');
  assert.equal(cond('F', fc(28.4, 16)).why.hot, 'Highs up to 83°');
  assert.equal(cond('C', fc(20, 12.6)).why.cool, 'Lows down to 13°');
  assert.equal(cond('C', fc(20, 16, 6.4)).why.sun, 'UV up to 6');
});

test('snow isn’t rain: no umbrella on a snow day, both on a day of sleet', () => {
  // Open-Meteo's precipitation total and its chance of precipitation count snow too. Chicago in January.
  const snowDay = { pop: 85, mm: 6.2, snow: 4.3, code: 73 };
  for (const extra of [{}, { rain: 0 }]) { // saved before the rain was asked for, and since
    const w = summarize({ at: 1, days: [day('2027-01-14', -1, -6, { pop: 10 }), day('2027-01-15', -3, -9, { ...snowDay, ...extra })] });
    assert.equal(w.snow, true); assert.equal(w.rain, false, JSON.stringify(extra));
  }
  const sleet = summarize({ at: 1, days: [day('2027-01-15', 2, -1, { pop: 90, mm: 7, snow: 2, rain: 4.2, code: 73 })] });
  assert.equal(sleet.rain, true); assert.equal(sleet.snow, true);
  const rain = summarize({ at: 1, days: [day('2027-04-15', 12, 6, { pop: 60, mm: 1, code: 61 }), day('2027-04-16', 12, 6, { pop: 10, mm: 4 })] });
  assert.deepEqual(rain.rainDays, ['2027-04-15', '2027-04-16']); assert.equal(rain.snow, false);
  let doc = M.setPref(starter(), 'home', 'US');
  doc = trip(doc, { place: { name: 'Chicago', cc: 'US' }, start: '2027-01-14', end: '2027-01-15', wx: { at: 1, days: [day('2027-01-14', -1, -6), day('2027-01-15', -3, -9, snowDay)] } });
  const p = plan(doc, doc.trips.t1), all = allNames(p);
  for (const n of ['Umbrella', 'Rain jacket']) assert.ok(!all.includes(n), n);
  for (const n of ['Warm coat', 'Snow boots']) assert.ok(all.includes(n), n);
  assert.equal(p.cond.why.snow, 'Snow likely Fri');
});

test('typical weather is each day’s week in the last three years, so a weekend planned far ahead doesn’t get the umbrella by chance', async () => {
  const now = Date.parse('2026-11-02T12:00:00Z');
  // A weekend in June 2027. In 2026 it rained on those very dates and on none around them; 2025 and 2024 were dry.
  const wet = new Set(['2026-06-12', '2026-06-13']);
  const stub = weatherStub(now, () => ({ daily: { precipitation_sum: d => (wet.has(d) ? 6 : 0), rain_sum: d => (wet.has(d) ? 6 : 0), temperature_2m_max: d => (d.startsWith('2026') ? 24 : 22) } }));
  try {
    const wx = await tripWeather(PLACE, '2027-06-12', '2027-06-13', '2026-11-02', { now });
    // Each year is asked for its weekend and three days either side, and each day is read over its week.
    for (const y of [2024, 2025, 2026]) assert.ok(stub.calls.includes(`archive ${y}-06-09 ${y}-06-16`), stub.calls.join(', '));
    // By the date alone it rained one year in three, a share of 0.33: rain. By the week, 2 of 21 days: none.
    assert.deepEqual(wx.days.map(d => Math.round(d.wet * 21)), [2, 2]);
    assert.equal(summarize(wx).rain, false, 'no umbrella for a dry week that once had a wet weekend');
    assert.ok(Math.abs(wx.days[0].hi - (24 + 22 + 22) / 3) < 1e-9);
  } finally { stub.restore(); }
  // Where it does rain about one day in three, the weekend gets the umbrella.
  const stub2 = weatherStub(now, () => ({ daily: { precipitation_sum: (d, i) => (i % 3 === 0 ? 6 : 0), rain_sum: (d, i) => (i % 3 === 0 ? 6 : 0) } }));
  try {
    const wx = await tripWeather(PLACE, '2027-06-12', '2027-06-13', '2026-11-02', { now });
    assert.equal(summarize(wx).rain, true);
  } finally { stub2.restore(); }
});

test('typical weather: rain days are counted without the snow', async () => {
  const now = Date.parse('2026-11-02T12:00:00Z');
  // Every past year: 5 mm of water on each day, all of it snow (3.5 cm) in two years and rain in the third.
  const stub = weatherStub(now, (kind, u) => {
    const year = +u.searchParams.get('start_date').slice(0, 4), snowy = year !== 2025;
    return { daily: { precipitation_sum: () => 5, snowfall_sum: () => (snowy ? 3.5 : 0), ...(year === 2024 ? {} : { rain_sum: () => (snowy ? 0 : 5) }) } };
  });
  try {
    const wx = await tripWeather(PLACE, '2027-01-14', '2027-01-15', '2026-11-02', { now });
    assert.ok(stub.calls.every(c => c.startsWith('archive')));
    assert.deepEqual(wx.days.map(d => [d.wet, d.sn]), [[1 / 3, 2 / 3], [1 / 3, 2 / 3]], 'one year in three had rain; 2024 had no rain_sum, so its snow comes off the total');
  } finally { stub.restore(); }
  // The forecast keeps its rain apart, and so does the saved copy.
  const stub2 = weatherStub(now, () => ({ daily: { precipitation_sum: () => 6.2, snowfall_sum: () => 4.3, rain_sum: () => 0, showers_sum: () => 0.4, weather_code: () => 73, precipitation_probability_max: () => 85 } }));
  try {
    const wx = await tripWeather(PLACE, '2026-11-04', '2026-11-04', '2026-11-02', { now });
    assert.equal(wx.days[0].rain, 0.4);
    assert.equal(M.cleanWx(wx).days[0].rain, 0.4);
    assert.equal(summarize(wx).rain, false);
  } finally { stub2.restore(); }
});

test('stale weather', () => {
  const now = Date.parse('2026-11-02T12:00:00Z');
  assert.equal(stale(null, '2026-11-10', '2026-11-12', '2026-11-02', now), true);
  assert.equal(stale({ at: now - 3600e3, days: [day('2026-11-10', 10, 5)] }, '2026-11-10', '2026-11-10', '2026-11-02', now), false);
  assert.equal(stale({ at: now - 5 * 3600e3, days: [day('2026-11-10', 10, 5)] }, '2026-11-10', '2026-11-10', '2026-11-02', now), true);
  assert.equal(stale({ at: now, days: [{ d: '2026-11-10', typ: 1, hi: 1, lo: 1, mm: 0, wet: 0, sn: 0, rad: 0 }] }, '2026-11-10', '2026-11-10', '2026-11-02', now), true, 'the forecast now reaches it');
  const typ = { at: now - 2 * 86400e3, days: [{ d: '2026-12-20', typ: 1, hi: 1, lo: 1, mm: 0, wet: 0, sn: 0, rad: 0 }] };
  assert.equal(stale(typ, '2026-12-20', '2026-12-20', '2026-11-02', now), false, 'typical weather two days old is still good');
  assert.equal(stale({ ...typ, at: now - 8 * 86400e3 }, '2026-12-20', '2026-12-20', '2026-11-02', now), true, 'but not after a week');
  assert.equal(stale(null, '2026-10-01', '2026-10-05', '2026-11-02', now), false, 'a past trip keeps what it had');
});

// A stand-in for Open-Meteo's forecast and archive in Node: answers each request from the dates it asks for, the
// way the real one does, including its edge: the forecast's end_date may be at most UTC today + 15 days.
// answer(kind, url) can return { daily overrides }, { status, reason } for an error, or an Error for no connection.
function weatherStub(now, answer = () => ({})) {
  const calls = [], was = globalThis.fetch;
  globalThis.fetch = async url => {
    const u = new URL(url), s = u.searchParams, kind = u.hostname.startsWith('archive') ? 'archive' : 'forecast';
    calls.push(`${kind} ${s.get('start_date')} ${s.get('end_date')}`);
    const a = answer(kind, u);
    if (a instanceof Error) throw a;
    const bad = (status, reason) => ({ ok: false, status, json: async () => ({ error: true, reason }) });
    if (a.status) return bad(a.status, a.reason);
    if (a.raw) return { ok: true, status: 200, json: async () => a.raw };
    if (kind === 'forecast' && s.get('end_date') > add(new Date(now).toISOString().slice(0, 10), 15)) {
      return bad(400, `Parameter 'end_date' is out of allowed range from 2026-07-25 to ${add(new Date(now).toISOString().slice(0, 10), 15)}`);
    }
    const time = a.time || range(s.get('start_date'), s.get('end_date'));
    const fill = v => time.map(() => v);
    const daily = kind === 'forecast'
      ? { time, temperature_2m_max: fill(20), temperature_2m_min: fill(10), precipitation_probability_max: fill(10), precipitation_sum: fill(0), snowfall_sum: fill(0), uv_index_max: fill(4), weather_code: fill(2) }
      : { time, temperature_2m_max: fill(15), temperature_2m_min: fill(5), precipitation_sum: fill(0), snowfall_sum: fill(0), shortwave_radiation_sum: fill(12) };
    for (const [k, f] of Object.entries(a.daily || {})) daily[k] = time.map((d, i) => f(d, i));
    return { ok: true, status: 200, json: async () => ({ daily }) };
  };
  return { calls, restore: () => { globalThis.fetch = was; } };
}
const PLACE = { name: 'Somewhere', lat: 35.7, lon: 139.7, cc: 'JP' };

test('a forecast east of UTC after local midnight asks only for the days Open-Meteo has', async () => {
  // 05:00 on Oct 27 in Tokyo is still Oct 26 in UTC, and Open-Meteo counts its 16 days from the UTC date.
  const now = Date.parse('2026-10-26T20:00:00Z'), today = '2026-10-27';
  assert.equal(forecastEdge(today, now), '2026-11-10');
  assert.equal(forecastEdge('2026-10-26', Date.parse('2026-10-27T03:00:00Z')), '2026-11-10', 'behind UTC, the local date counts');
  const stub = weatherStub(now);
  try {
    const wx = await tripWeather(PLACE, '2026-11-08', '2026-11-11', today, { now });
    assert.ok(stub.calls.includes('forecast 2026-11-08 2026-11-10'), stub.calls.join(', '));
    assert.deepEqual(wx.days.map(d => [d.d, !!d.typ]), [['2026-11-08', false], ['2026-11-09', false], ['2026-11-10', false], ['2026-11-11', true]]);
    assert.equal(wx.err, undefined);
  } finally { stub.restore(); }
  // The typical day past the edge isn't due for the forecast yet.
  const wx = { at: now, days: [day('2026-11-10', 20, 10), { d: '2026-11-11', typ: 1, hi: 15, lo: 5, mm: 0, wet: 0, sn: 0, rad: 12 }] };
  assert.equal(stale(wx, '2026-11-10', '2026-11-11', today, now + 3600e3), false);
});

test('typical weather lines each past year up by its own dates, 29 February too', async () => {
  // Each past day's high is its day of the month, and its low its month, so a day read from the wrong row shows. Each
  // day is its week, the date and three days either side, in each year: the mean of those seven days in three years.
  const byDate = () => ({ daily: { temperature_2m_max: d => +d.slice(8), temperature_2m_min: d => +d.slice(5, 7) } });
  const week = mid => { const ds = range(add(mid, -3), add(mid, 3)); return [ds.reduce((a, d) => a + +d.slice(8), 0), ds.reduce((a, d) => a + +d.slice(5, 7), 0)]; };
  const mean = (...mids) => { const s = mids.map(week); return [s.reduce((a, x) => a + x[0], 0) / 21, s.reduce((a, x) => a + x[1], 0) / 21].map(x => Math.round(x * 1e6) / 1e6); };
  const got = wx => wx.days.map(d => [d.d, Math.round(d.hi * 1e6) / 1e6, Math.round(d.lo * 1e6) / 1e6]);
  // A trip over 29 February 2028: the years before have no such day, so it takes 1 March's week, as 1 March does.
  let now = Date.parse('2027-12-01T12:00:00Z'), stub = weatherStub(now, byDate);
  try {
    const wx = await tripWeather(PLACE, '2028-02-27', '2028-03-02', '2027-12-01', { now });
    assert.ok(stub.calls.includes('archive 2027-02-24 2027-03-05'), stub.calls.join(', '));
    const days = got(wx);
    assert.deepEqual(days[2].slice(1), days[3].slice(1), '29 February reads as 1 March');
    assert.deepEqual(days[2].slice(1), mean('2027-03-01', '2026-03-01', '2025-03-01'));
    assert.deepEqual(days[1].slice(1), mean('2027-02-28', '2026-02-28', '2025-02-28'));
  } finally { stub.restore(); }
  // A 2027 trip over the end of February: three years back is 2024, whose week round 28 February has its 29th.
  now = Date.parse('2026-12-01T12:00:00Z'); stub = weatherStub(now, byDate);
  try {
    const wx = await tripWeather(PLACE, '2027-02-26', '2027-03-03', '2026-12-01', { now });
    assert.ok(stub.calls.includes('archive 2024-02-23 2024-03-06'), stub.calls.join(', '));
    const days = got(wx);
    assert.deepEqual(days.find(d => d[0] === '2027-02-28').slice(1), mean('2026-02-28', '2025-02-28', '2024-02-28'));
    assert.equal(mean('2026-02-28', '2025-02-28', '2024-02-28')[0], Math.round((112 + 112 + 138) / 21 * 1e6) / 1e6, '2024 counts its 29th');
  } finally { stub.restore(); }
});

test('a lookup that half fails says so, fills its gaps with typical weather, and looks again soon', async () => {
  const now = Date.parse('2026-11-02T12:00:00Z'), today = '2026-11-02', soon = 31 * 60e3;
  // The forecast fails for a trip that straddles its edge: its days come from the archive too.
  let stub = weatherStub(now, kind => (kind === 'forecast' ? { status: 503, reason: 'Busy' } : {}));
  try {
    const wx = await tripWeather(PLACE, '2026-11-12', '2026-11-22', today, { now });
    assert.deepEqual(wx.days.map(d => d.d), range('2026-11-12', '2026-11-22'), 'every day is there');
    assert.ok(wx.days.every(d => d.typ));
    assert.equal(wx.err, 'Couldn’t get the forecast, so these days show typical weather.');
    assert.ok(stub.calls.includes('archive 2025-11-09 2025-11-20') && stub.calls.includes('archive 2025-11-15 2025-11-25'), stub.calls.join(', '));
    assert.equal(M.cleanWx(wx).err, wx.err, 'the saved copy keeps the note');
    assert.equal(stale(wx, '2026-11-12', '2026-11-22', today, now + 60e3, PLACE), false, 'not straight away');
    assert.equal(stale(wx, '2026-11-12', '2026-11-22', today, now + soon, PLACE), true, 'but after half an hour');
  } finally { stub.restore(); }
  // One past year fails: the days come from the other two, and it says so.
  stub = weatherStub(now, (kind, u) => (u.searchParams.get('start_date').startsWith('2024') ? { status: 500, reason: 'Oops' } : { daily: { temperature_2m_max: () => (u.searchParams.get('start_date').startsWith('2025') ? 10 : 20) } }));
  try {
    const wx = await tripWeather(PLACE, '2026-12-20', '2026-12-22', today, { now });
    assert.deepEqual(wx.days.map(d => [d.d, d.hi]), [['2026-12-20', 15], ['2026-12-21', 15], ['2026-12-22', 15]]);
    assert.equal(wx.err, 'Couldn’t get every past year, so typical weather comes from fewer of them.');
    assert.equal(stale(wx, '2026-12-20', '2026-12-22', today, now + soon, PLACE), true);
  } finally { stub.restore(); }
  // A forecast day with no temperatures: typical weather stands in for it.
  stub = weatherStub(now, kind => (kind === 'forecast' ? { daily: { temperature_2m_max: d => (d === '2026-11-05' ? null : 20) } } : {}));
  try {
    const wx = await tripWeather(PLACE, '2026-11-04', '2026-11-06', today, { now });
    assert.deepEqual(wx.days.map(d => [d.d, !!d.typ]), [['2026-11-04', false], ['2026-11-05', true], ['2026-11-06', false]]);
    assert.ok(stub.calls.includes('archive 2025-11-02 2025-11-08'), stub.calls.join(', '));
    assert.equal(wx.err, 'The forecast left out some days, so they show typical weather.');
  } finally { stub.restore(); }
  // A forecast that comes back in a shape it can't read counts as one that failed.
  stub = weatherStub(now, kind => (kind === 'forecast' ? { raw: { daily: { time: 'soon' } } } : {}));
  try {
    const wx = await tripWeather(PLACE, '2026-11-04', '2026-11-06', today, { now });
    assert.deepEqual(wx.days.map(d => [d.d, !!d.typ]), [['2026-11-04', true], ['2026-11-05', true], ['2026-11-06', true]]);
    assert.equal(wx.err, 'Couldn’t get the forecast, so these days show typical weather.');
  } finally { stub.restore(); }
  // Nothing at all: the first error, as before.
  stub = weatherStub(now, () => new TypeError('Failed to fetch'));
  try {
    await assert.rejects(tripWeather(PLACE, '2026-11-04', '2026-11-06', today, { now }), { message: 'Couldn’t reach the weather service.' });
  } finally { stub.restore(); }
  // A lookup that came back whole needs nothing sooner than before.
  stub = weatherStub(now);
  try {
    const wx = await tripWeather(PLACE, '2026-11-12', '2026-11-22', today, { now });
    assert.equal(wx.err, undefined);
    assert.equal(stale(wx, '2026-11-12', '2026-11-22', today, now + soon, PLACE), false);
  } finally { stub.restore(); }
});

test('the forecast’s last day or two coming back empty are past the forecast: no note, and looked up again with the forecast', async () => {
  // Open-Meteo's European model reaches 15 days, not 16, and the others fill the 16th later in the day: on 5 December
  // 2026 at 04:28 UTC its forecast for London had no temperatures on 19 and 20 December, the last two days it allows.
  const now = Date.parse('2026-11-02T12:00:00Z'), today = '2026-11-02', edge = forecastEdge(today, now), h = 3600e3;
  assert.equal(edge, '2026-11-17');
  const empty = from => kind => (kind === 'forecast' ? { daily: { temperature_2m_max: d => (d >= from ? null : 20), temperature_2m_min: d => (d >= from ? null : 10) } } : {});
  const look = async (answer, start, end) => {
    const stub = weatherStub(now, answer);
    try { return { wx: await tripWeather(PLACE, start, end, today, { now }), calls: stub.calls }; } finally { stub.restore(); }
  };
  // The last day empty, then the last two, on a trip that ends at the edge and one that goes past it.
  for (const [from, start, end] of [[edge, '2026-11-14', edge], [add(edge, -1), '2026-11-14', edge], [add(edge, -1), '2026-11-14', '2026-11-20'], [add(edge, -2), '2026-11-14', edge]]) {
    const { wx } = await look(empty(from), start, end);
    assert.equal(wx.err, undefined, `empty from ${from}, ${start} to ${end}`);
    assert.deepEqual(wx.days.map(d => [d.d, !!d.typ]), range(start, end).map(d => [d, d >= from]));
    assert.equal(stale(wx, start, end, today, now + h, PLACE), false, 'not looked up again within the hour');
    assert.equal(stale(wx, start, end, today, now + 3 * h - 60e3, PLACE), false);
    assert.equal(stale(wx, start, end, today, now + 3 * h + 60e3, PLACE), true, 'but with the next three-hourly look');
  }
  // A trip whose last day is before the edge and came back empty: past what the forecast had too.
  assert.equal((await look(empty('2026-11-16'), '2026-11-14', '2026-11-16')).wx.err, undefined);
  // A day left out inside the forecast still says so and is looked up again in half an hour, with an empty tail too.
  const hole = kind => (kind === 'forecast' ? { daily: { temperature_2m_max: d => (d === '2026-11-15' || d === edge ? null : 20) } } : {});
  let { wx } = await look(hole, '2026-11-14', edge);
  assert.deepEqual(wx.days.filter(d => d.typ).map(d => d.d), ['2026-11-15', edge]);
  assert.equal(wx.err, 'The forecast left out some days, so they show typical weather.');
  assert.equal(stale(wx, '2026-11-14', edge, today, now + 31 * 60e3, PLACE), true);
  // A forecast that stops more than three days short of its edge left days out.
  ({ wx } = await look(empty('2026-11-14'), '2026-11-12', edge));
  assert.equal(wx.err, 'The forecast left out some days, so they show typical weather.');
  // A typical day before the window's last three is looked up at once, though the lookup is new: the forecast
  // reaches it now. And an old lookup of only typical weather, for a trip the forecast now reaches the start of,
  // switches over at once.
  const typ = d => ({ d, typ: 1, hi: 15, lo: 5, mm: 0, wet: 0, sn: 0, rad: 12 });
  assert.equal(stale({ at: now - 60e3, days: [day('2026-11-13', 20, 10), typ(add(edge, -3)), typ(add(edge, -2))] }, '2026-11-13', add(edge, -2), today, now), true);
  const old = { at: now - 6 * 86400e3, days: range(add(edge, -1), add(edge, 3)).map(typ) };
  assert.equal(stale(old, add(edge, -1), add(edge, 3), today, now), true, 'an old typical lookup switches over at once');
  assert.equal(stale({ ...old, at: now - 60e3 }, add(edge, -1), add(edge, 3), today, now), false, 'a new one waits for the forecast to fill its last days');
  assert.equal(stale({ ...old, at: now - 3 * h - 60e3 }, add(edge, -1), add(edge, 3), today, now), true);
});

test('a day of lookups at the forecast’s far end asks for the forecast every three hours, not every half hour', async () => {
  // As the trip page does (app.js maybeWeather): every minute for a day, look the trip up again if it's stale, with
  // Open-Meteo's last two days empty all along. London, 16 to 20 December, from 5 December 04:30 UTC: the window's
  // end moves on a day at midnight UTC.
  const t0 = Date.parse('2026-12-05T04:30:00Z'), start = '2026-12-16', end = '2026-12-20';
  const utc = t => new Date(t).toISOString().slice(0, 10);
  let wx = null, forecasts = 0, lookups = 0;
  for (let m = 0; m <= 24 * 60; m++) {
    const t = t0 + m * 60e3, today = utc(t);
    if (!stale(wx, start, end, today, t, PLACE)) continue;
    const last = add(utc(t), 15);
    const stub = weatherStub(t, kind => (kind === 'forecast' ? { daily: { temperature_2m_max: d => (d >= add(last, -1) ? null : 8), temperature_2m_min: d => (d >= add(last, -1) ? null : 3) } } : {}));
    try {
      wx = await tripWeather(PLACE, start, end, today, { now: t, prev: wx });
      lookups++;
      forecasts += stub.calls.filter(c => c.startsWith('forecast')).length;
    } finally { stub.restore(); }
    assert.equal(wx.err, undefined, `no note at ${new Date(t).toISOString()}`);
    assert.deepEqual(wx.days.filter(d => d.typ).map(d => d.d), range(add(last, -1), end), 'the empty days, and only those, are typical');
  }
  assert.ok(forecasts <= 9, `${forecasts} forecast lookups in a day`);
  assert.equal(forecasts, lookups);
});

test('a forecast that can’t be updated keeps the last one for up to a day, and says when it’s from', async () => {
  const now = Date.parse('2026-11-02T12:00:00Z'), today = '2026-11-02', soon = 31 * 60e3;
  // The words go by the phone's own clock, as the page's do: another day says "yesterday, ". So the times picked are
  // on the same day, or the day before, wherever the test runs (test/zones.mjs runs it in three far-off zones).
  const time = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const said = at => `Couldn’t update the forecast; this one is from ${new Date(at).toDateString() === new Date(now).toDateString() ? '' : 'yesterday, '}${time(at)}.`;
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  // The last lookup: the forecast to its edge (17 November), warm, and typical weather after it.
  const last = (at, to = '2026-11-17') => ({
    at, for: placeKey(PLACE),
    days: [...range('2026-11-12', to).map(d => day(d, 23, 14, { uv: 5, code: 1 })), ...range(add(to, 1), '2026-11-22').map(d => ({ d, typ: 1, hi: 15, lo: 5, mm: 0, wet: 0, sn: 0, rad: 12 }))],
  });
  const busy = kind => (kind === 'forecast' ? { status: 503, reason: 'Busy' } : {});
  const look = async (prev, at = now) => {
    const stub = weatherStub(at, busy);
    try { return { wx: await tripWeather(PLACE, '2026-11-12', '2026-11-22', today, { now: at, prev }), calls: stub.calls }; } finally { stub.restore(); }
  };
  // From earlier today (two hours ago, or since midnight where it's not yet two): its forecast days stay, and only
  // the days past the forecast are looked up in the archive.
  const was = Math.max(now - 2 * 3600e3, midnight);
  let { wx, calls } = await look(last(was));
  assert.deepEqual(wx.days.map(d => [d.d, d.hi, !!d.typ]), [...range('2026-11-12', '2026-11-17').map(d => [d, 23, false]), ...range('2026-11-18', '2026-11-22').map(d => [d, 15, true])]);
  assert.equal(wx.err, said(was));
  assert.doesNotMatch(wx.err, /yesterday/);
  assert.equal(wx.fcAt, was);
  assert.ok(!calls.some(c => c.startsWith('archive 2025-11-09')), calls.join(', '));
  assert.ok(calls.includes('archive 2025-11-15 2025-11-25'), calls.join(', '));
  assert.equal(summarize(wx).hot, false, 'the kept forecast counts as a forecast');
  assert.equal(M.cleanWx(wx).fcAt, was, 'the saved copy keeps when it’s from');
  assert.equal(stale(wx, '2026-11-12', '2026-11-22', today, now + soon, PLACE), true, 'and it tries again after half an hour');
  const kept = wx;
  // A day the last forecast didn't reach shows typical weather, and the note says so.
  ({ wx } = await look(last(was, '2026-11-15')));
  assert.deepEqual(wx.days.filter(d => !d.typ).map(d => d.d), range('2026-11-12', '2026-11-15'));
  assert.equal(wx.err, `${said(was)} Days it didn’t reach show typical weather.`);
  // From the day before (a minute before midnight, less than a day ago), it says so.
  ({ wx } = await look(last(midnight - 60e3)));
  assert.equal(wx.err, said(midnight - 60e3));
  assert.match(wx.err, /^Couldn’t update the forecast; this one is from yesterday, /);
  // A day old or more, or none at all, or another place's: typical weather, as before.
  for (const prev of [last(now - 25 * 3600e3), null, { ...last(was), for: '1,1' }]) {
    ({ wx } = await look(prev));
    assert.ok(wx.days.every(d => d.typ));
    assert.equal(wx.err, 'Couldn’t get the forecast, so these days show typical weather.');
    assert.equal(wx.fcAt, undefined);
  }
  // Failing again, it's kept only as long as a day from when the forecast came, not from the last try.
  ({ wx } = await look(kept, was + 20 * 3600e3));
  assert.equal(wx.fcAt, was);
  ({ wx } = await look(kept, was + 25 * 3600e3));
  assert.ok(wx.days.every(d => d.typ), 'a day after it came, it goes');
  // One that a copy of Carry On from before this saved without saying when it's from isn't kept again.
  const { fcAt, ...stripped } = kept;
  ({ wx } = await look(stripped, now + 3600e3));
  assert.ok(wx.days.every(d => d.typ));
  // A trip the forecast reaches all of, when the service has had too many lookups today: its days are all kept, and
  // nothing is asked of the archive.
  let stub = weatherStub(now, kind => (kind === 'forecast' ? { status: 429, reason: 'Daily API request limit exceeded. Please try again tomorrow.' } : {}));
  try {
    wx = await tripWeather(PLACE, '2026-11-12', '2026-11-15', today, { now, prev: last(was) });
    assert.deepEqual(wx.days.map(d => [d.d, d.hi, !!d.typ]), range('2026-11-12', '2026-11-15').map(d => [d, 23, false]));
    assert.equal(wx.err, said(was));
    assert.deepEqual(stub.calls, ['forecast 2026-11-12 2026-11-15']);
  } finally { stub.restore(); }
  // Too many lookups for the archive as well, on a trip that goes past the forecast: what's kept doesn't cover the
  // trip, so the lookup fails as a whole and the last one stays, its typical days and all.
  stub = weatherStub(now, () => ({ status: 429, reason: 'Daily API request limit exceeded. Please try again tomorrow.' }));
  try {
    await assert.rejects(tripWeather(PLACE, '2026-11-12', '2026-11-22', today, { now, prev: last(was) }), { message: 'The weather service has had too many lookups today. It tries again later.' });
  } finally { stub.restore(); }
  // No connection at all: nothing new came back, so the lookup fails as a whole and the last one stays as it was.
  stub = weatherStub(now, () => new TypeError('Failed to fetch'));
  try {
    await assert.rejects(tripWeather(PLACE, '2026-11-12', '2026-11-22', today, { now, prev: last(was) }), { message: 'Couldn’t reach the weather service.' });
  } finally { stub.restore(); }
  // A forecast that comes back takes over, with no note.
  stub = weatherStub(now);
  try {
    wx = await tripWeather(PLACE, '2026-11-12', '2026-11-22', today, { now, prev: kept });
    assert.equal(wx.err, undefined);
    assert.equal(wx.fcAt, undefined);
  } finally { stub.restore(); }
});

test('Open-Meteo’s out-of-range answer reads as plain words', async () => {
  const now = Date.parse('2026-10-26T20:00:00Z');
  const stub = weatherStub(now, kind => (kind === 'forecast' ? { status: 400, reason: "Parameter 'end_date' is out of allowed range from 2026-07-25 to 2026-11-10" } : { status: 500, reason: 'Down' }));
  try {
    await assert.rejects(tripWeather(PLACE, '2026-11-01', '2026-11-03', '2026-10-27', { now }), { message: 'The forecast doesn’t reach that far yet.' });
  } finally { stub.restore(); }
  // Only the forecast's: the archive saying it doesn't have a day isn't about the forecast.
  const stub2 = weatherStub(now, () => ({ status: 400, reason: "Parameter 'end_date' is out of allowed range from 1940-01-01 to 2026-10-20" }));
  try {
    await assert.rejects(tripWeather(PLACE, '2026-12-01', '2026-12-03', '2026-10-27', { now }), { message: "The weather service said no (400: Parameter 'end_date' is out of allowed range from 1940-01-01 to 2026-10-20)." });
  } finally { stub2.restore(); }
});

test('a busy or broken weather service says so in plain words, with no status codes', async () => {
  const now = Date.parse('2026-11-02T12:00:00Z'), today = '2026-11-02';
  const said = async answer => {
    const stub = weatherStub(now, () => answer);
    try { return await tripWeather(PLACE, '2026-11-04', '2026-11-06', today, { now }).then(() => 'no error', e => e.message); } finally { stub.restore(); }
  };
  // What Open-Meteo answers when its daily limit is used up.
  assert.equal(await said({ status: 429, reason: 'Daily API request limit exceeded. Please try again tomorrow.' }), 'The weather service has had too many lookups today. It tries again later.');
  // Its limits for an hour and a minute (600 a minute, 5,000 an hour, 10,000 a day on the free API) aren't "today".
  assert.equal(await said({ status: 429, reason: 'Minutely API request limit exceeded. Please try again in one minute.' }), 'The weather service has had too many lookups just now. It tries again later.');
  assert.equal(await said({ status: 429 }), 'The weather service has had too many lookups just now. It tries again later.');
  assert.equal(await said({ status: 503, reason: 'Service Unavailable' }), 'The weather service isn’t answering right now.');
  assert.equal(await said({ status: 500 }), 'The weather service isn’t answering right now.');
  // Anything else gives its own words, without a doubled full stop.
  assert.equal(await said({ status: 418, reason: 'Short and stout.' }), 'The weather service said no (418: Short and stout).');
  assert.equal(await said({ status: 404 }), 'The weather service said no (404).');
  // Place search, which tries again only when something's typed.
  const was = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 429, json: async () => ({ error: true, reason: 'Daily API request limit exceeded. Please try again tomorrow.' }) });
  try { await assert.rejects(searchPlaces('Lisbon'), { message: 'Place search has had too many lookups today. Try again later.' }); } finally { globalThis.fetch = was; }
});

test('turning a condition on or off by hand, and occasions', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = trip(doc, { place: { name: 'Denver', cc: 'US' } });
  doc = M.setCond(doc, 't1', 'rain', true);
  doc = M.setCond(doc, 't1', 'work', true);
  let p = plan(doc, doc.trips.t1);
  assert.ok(allNames(p).includes('Umbrella'));
  assert.deepEqual(names(p, 'Work bag'), ['Badge', 'Notebook and pen', 'Business cards']);
  assert.equal(p.cond.why.rain, 'You turned this on');
  doc = M.setCond(doc, 't1', 'rain', null);
  p = plan(doc, doc.trips.t1);
  assert.ok(!allNames(p).includes('Umbrella'));
});

test('skipping, adding, moving, extras, and what shows coming home', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = trip(doc, { place: { name: 'Denver', cc: 'US' } });
  doc = M.mark(doc, 't1', 'x:s-documents-passport', 'add');
  doc = M.mark(doc, 't1', 'x:s-daybag-snacks', 'skip');
  doc = M.mark(doc, 't1', 'b:s-daybag-sunglasses', 's-clothes');
  doc = M.putExtra(doc, 't1', { id: 'e1', name: 'Wedding gift', bag: 's-daybag' });
  let p = plan(doc, doc.trips.t1);
  assert.ok(allNames(p).includes('Passport'));
  assert.ok(!allNames(p).includes('Snacks'));
  assert.ok(p.left.find(l => l.item.name === 'Snacks').skipped);
  assert.ok(names(p, 'Clothes').includes('Sunglasses'));
  assert.ok(names(p, 'Day bag').includes('Wedding gift'));
  // Ticked going: only those come home.
  doc = M.mark(doc, 't1', 'p:s-clothes-shoes', 1);
  doc = M.mark(doc, 't1', 'p:e1', 1);
  const back = plan(doc, doc.trips.t1, 'back');
  assert.deepEqual(allNames(back).sort(), ['Shoes', 'Wedding gift']);
  assert.deepEqual(back.tasks.map(g => g.bag.name), ['Leaving the hotel']);
  // Packed, then the weather changed: it stays on the list.
  doc = M.setCond(doc, 't1', 'rain', true);
  doc = M.mark(doc, 't1', 'p:s-daybag-umbrella', 1);
  doc = M.setCond(doc, 't1', 'rain', false);
  p = plan(doc, doc.trips.t1);
  assert.ok(p.groups.flatMap(g => g.rows).find(r => r.name === 'Umbrella').packedOnly);
});

test('bought there: on a list of its own that isn’t packing, and what a trip used up', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = trip(doc, { place: { name: 'Denver', cc: 'US' } });
  doc = M.putExtra(doc, 't1', { id: 'e1', name: 'Flowers for the hosts', bag: 's-daybag' });
  const before = plan(doc, doc.trips.t1);
  doc = M.mark(doc, 't1', 'x:s-liquids-shampoo-and-conditioner', 'buy');
  doc = M.mark(doc, 't1', 'x:e1', 'buy');
  let p = plan(doc, doc.trips.t1);
  assert.deepEqual(p.buy.map(x => [x.name, x.bag.name, !!x.extra]), [['Shampoo and conditioner', 'Liquids bag', false], ['Flowers for the hosts', 'Day bag', true]]);
  assert.equal(p.total, before.total - 2, 'not counted as packing');
  assert.ok(!allNames(p).includes('Shampoo and conditioner') && !allNames(p).includes('Flowers for the hosts'));
  assert.ok(!p.left.some(l => l.item.name === 'Shampoo and conditioner'), 'nor left off');
  // Coming home it isn't listed, unless it was packed after all.
  doc = M.mark(doc, 't1', 'p:s-clothes-shoes', 1);
  assert.deepEqual(allNames(plan(doc, doc.trips.t1, 'back')), ['Shoes']);
  assert.deepEqual(plan(doc, doc.trips.t1, 'back').buy, []);
  doc = M.mark(doc, 't1', 'p:e1', 1);
  assert.deepEqual(allNames(plan(doc, doc.trips.t1, 'back')).sort(), ['Flowers for the hosts', 'Shoes']);
  // Packed after all: back on the list.
  doc = M.mark(doc, 't1', 'x:s-liquids-shampoo-and-conditioner', 0);
  p = plan(doc, doc.trips.t1);
  assert.ok(names(p, 'Liquids bag').includes('Shampoo and conditioner'));
  assert.deepEqual(p.buy.map(x => x.name), ['Flowers for the hosts']);
  // A copy of Carry On from before reads 'buy' as neither skip nor add, so the thing is on its list as usual.
  assert.equal(M.cleanTrip(doc.trips.t1).marks['x:e1'].v, 'buy');
  // Coming home, what was used up: the things on My list marked Not bringing it back, in My list's order.
  doc = M.mark(doc, 't1', 'r:s-toiletries-toothbrush', 2);
  doc = M.mark(doc, 't1', 'r:s-liquids-toothpaste', 2);
  doc = M.mark(doc, 't1', 'r:s-clothes-shoes', 1);
  doc = M.mark(doc, 't1', 'r:e1', 2); // one trip only: nothing to buy again
  assert.deepEqual(usedUp(doc, doc.trips.t1).map(x => x.name), ['Toothpaste', 'Toothbrush']);
  assert.deepEqual(usedUp(M.removeItem(doc, 's-liquids-toothpaste'), doc.trips.t1).map(x => x.name), ['Toothbrush'], 'not what’s off My list since');
});

test('bought there after a tick: the tick from before doesn’t count coming home, one made since does', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = trip(doc, { place: { name: 'Denver', cc: 'US' } });
  doc = M.putExtra(doc, 't1', { id: 'e1', name: 'Flowers for the hosts', bag: 's-daybag' });
  // Each mark at a time of its own, as a person makes them.
  const at = (d, k, v, t) => ({ ...d, trips: { ...d.trips, t1: { ...d.trips.t1, marks: { ...d.trips.t1.marks, [k]: { v, t } } } } });
  const back = d => allNames(plan(d, d.trips.t1, 'back'));
  const row = (d, name) => plan(d, d.trips.t1).groups.flatMap(g => g.rows).find(r => r.name === name);
  doc = at(doc, 'p:s-clothes-shoes', 1, 1000);
  // As Buy it there does now: the tick goes with it. Packed after all, it comes back unticked.
  let now = at(at(at(doc, 'p:s-liquids-toothpaste', 1, 2000), 'x:s-liquids-toothpaste', 'buy', 3000), 'p:s-liquids-toothpaste', 0, 3000);
  assert.deepEqual(back(now), ['Shoes']);
  assert.equal(row(at(now, 'x:s-liquids-toothpaste', 0, 4000), 'Toothpaste').done, false, 'Pack it: unticked');
  // A trip saved before that, ticked and then to be bought there with the tick left on: it wasn't packed.
  const old = at(at(doc, 'p:s-liquids-toothpaste', 1, 2000), 'x:s-liquids-toothpaste', 'buy', 3000);
  assert.deepEqual(back(old), ['Shoes'], 'the old tick doesn’t count');
  assert.deepEqual(plan(old, old.trips.t1).buy.map(x => x.name), ['Toothpaste'], 'going: to buy there');
  const oldExtra = at(at(doc, 'p:e1', 1, 2000), 'x:e1', 'buy', 3000);
  assert.deepEqual(back(oldExtra), ['Shoes'], 'nor on something just for this trip');
  // Ticked since it was marked to buy (on another phone): packed after all, so it comes home.
  now = at(old, 'p:s-liquids-toothpaste', 1, 4000);
  assert.deepEqual(back(now).sort(), ['Shoes', 'Toothpaste']);
  assert.deepEqual(back(at(oldExtra, 'p:e1', 1, 4000)).sort(), ['Flowers for the hosts', 'Shoes']);
});

test('Buy it there when…: on a trip that calls for it, a thing starts under To buy there, saying why, and Pack it packs it this trip', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = M.putTag(doc, { id: 'long', name: 'Long stay', icon: '🏡' });
  doc = M.putItem(doc, { id: 's-liquids-shampoo-and-conditioner', buy: ['long'] });
  doc = M.putItem(doc, { id: 's-liquids-sunscreen', buy: ['long'] });
  doc = trip(doc, { place: { name: 'Denver', cc: 'US' } });
  const liquids = d => names(plan(d, d.trips.t1), 'Liquids bag');
  // Not a long stay: packed as ever.
  assert.ok(liquids(doc).includes('Shampoo and conditioner'));
  assert.deepEqual(plan(doc, doc.trips.t1).buy, []);
  // A long stay: under To buy there, saying why, and not counted as packing.
  let d = M.setCond(doc, 't1', 'long', true);
  let p = plan(d, d.trips.t1);
  assert.deepEqual(p.buy.map(x => [x.name, x.bag.name, x.rule]), [['Shampoo and conditioner', 'Liquids bag', ['long']]], 'sunscreen isn’t called for, so it isn’t bought there either');
  assert.ok(!liquids(d).includes('Shampoo and conditioner'));
  const asPacked = M.mark(d, 't1', 'x:s-liquids-shampoo-and-conditioner', 'pack');
  assert.equal(p.total, plan(asPacked, asPacked.trips.t1).total - 1);
  assert.ok(p.left.some(l => l.item.name === 'Sunscreen'), 'what the trip doesn’t call for waits under Left off, as ever');
  assert.equal(onGoing(d, d.trips.t1, 's-liquids-shampoo-and-conditioner'), false);
  // Hot too: sunscreen comes, and is bought there.
  const hot = M.setCond(d, 't1', 'hot', true);
  assert.deepEqual(plan(hot, hot.trips.t1).buy.map(x => x.name), ['Shampoo and conditioner', 'Sunscreen']);
  // Pack it, this trip: 'pack' packs it over the rule; 0 puts the rule back; left off, it's left off.
  const packed = M.mark(d, 't1', 'x:s-liquids-shampoo-and-conditioner', 'pack');
  assert.ok(liquids(packed).includes('Shampoo and conditioner'));
  assert.deepEqual(plan(packed, packed.trips.t1).buy, []);
  assert.equal(M.cleanTrip(packed.trips.t1).marks['x:s-liquids-shampoo-and-conditioner'].v, 'pack', 'a copy of Carry On from before keeps it, and packs it as usual');
  const reset = M.mark(packed, 't1', 'x:s-liquids-shampoo-and-conditioner', 0);
  assert.deepEqual(plan(reset, reset.trips.t1).buy.map(x => x.name), ['Shampoo and conditioner']);
  const skipped = M.mark(d, 't1', 'x:s-liquids-shampoo-and-conditioner', 'skip');
  assert.deepEqual(plan(skipped, skipped.trips.t1).buy, []);
  assert.ok(plan(skipped, skipped.trips.t1).left.some(l => l.item.name === 'Shampoo and conditioner' && l.skipped));
  // Bought there for this trip as well: once, with no reason of its own.
  const both = M.mark(d, 't1', 'x:s-liquids-shampoo-and-conditioner', 'buy');
  assert.deepEqual(plan(both, both.trips.t1).buy.map(x => [x.name, x.rule]), [['Shampoo and conditioner', undefined]]);
  // Coming home it isn't listed, unless it was packed after all (ticked on a phone with an older copy, say).
  d = M.mark(d, 't1', 'p:s-clothes-shoes', 1);
  assert.deepEqual(allNames(plan(d, d.trips.t1, 'back')), ['Shoes']);
  const ticked = M.mark(d, 't1', 'p:s-liquids-shampoo-and-conditioner', 1);
  assert.deepEqual(allNames(plan(ticked, ticked.trips.t1, 'back')).sort(), ['Shampoo and conditioner', 'Shoes']);
  // An occasion deleted since never brings it.
  assert.ok(liquids(M.removeTag(d, 'long')).includes('Shampoo and conditioner'));
  // Saved with its own time, as packed last is; [] once it's taken off.
  assert.deepEqual(doc.items['s-liquids-sunscreen'].buy, { v: ['long'], t: doc.items['s-liquids-sunscreen'].t });
  assert.deepEqual(M.putItem(doc, { id: 's-liquids-sunscreen', buy: [] }).items['s-liquids-sunscreen'].buy.v, []);
  for (const junk of ['long', 1, { v: 'long' }, null]) assert.equal('buy' in M.cleanItem({ ...doc.items['s-liquids-sunscreen'], buy: junk }), false);
  // A copy of Carry On from before it reads things without it, and saves them so: it stays.
  const older = x => JSON.parse(JSON.stringify(x), (k, v) => (k === 'buy' ? undefined : v));
  for (const [what, change] of [['saved as it was', x => x], ['a new name', x => M.putItem(x, { id: 's-liquids-sunscreen', name: 'SPF 50' })]]) {
    later();
    const b = change(older(doc));
    for (const first of [false, true]) {
      for (const m of [M.mergeDocs(doc, b, { first }), M.mergeDocs(b, doc, { first })]) {
        assert.deepEqual(m.items['s-liquids-sunscreen'].buy?.v, ['long'], what);
        assert.equal(m.items['s-liquids-sunscreen'].name, b.items['s-liquids-sunscreen'].name, what);
        assert.deepEqual(M.mergeDocs(m, older(m)).items['s-liquids-sunscreen'].buy?.v, ['long'], what);
      }
    }
  }
  later();
  const off = M.putItem(doc, { id: 's-liquids-sunscreen', buy: [] });
  for (const m of [M.mergeDocs(doc, off), M.mergeDocs(off, doc)]) assert.deepEqual(m.items['s-liquids-sunscreen'].buy.v, [], 'taken off after: off, either way');
});

test('Buy it there when… goes with a list: its occasion goes along, and becomes yours on the other phone', async () => {
  let doc = M.putTag(starter(), { id: 'long', name: 'Long stay', icon: '🏡' });
  doc = M.putItem(doc, { id: 's-liquids-sunscreen', buy: ['long', 'abroad'] });
  const list = M.listOf(doc);
  assert.deepEqual(list.items.find(x => x.id === 's-liquids-sunscreen').buy, ['abroad', 'long']);
  assert.equal('buy' in list.items.find(x => x.id === 's-liquids-toothpaste'), false, 'only where it is');
  assert.ok(list.tags.some(g => g.id === 'long'), 'the occasion it names goes along');
  const sent = await decodeList(await encodeList(list));
  assert.deepEqual(sent.items.find(x => x.id === 's-liquids-sunscreen').buy, ['abroad', 'long']);
  // Someone with a Long stay of their own: theirs it is, adding or using it instead.
  const theirs = M.putTag(starter(), { id: 'o-mine', name: 'Long stay', icon: '🏠' });
  const fitted = fitList(theirs, sent);
  const added = M.addList(M.blankDoc(), fitted), lasting = M.tags(added).find(g => g.name === 'Long stay');
  assert.deepEqual(M.items(added).find(x => x.name === 'Sunscreen').buy.v, ['abroad', lasting.id].sort());
  assert.deepEqual(M.replaceList(theirs, fitList(theirs, sent)).items['s-liquids-sunscreen'].buy.v, ['abroad', 'o-mine']);
  // A key that's neither a condition nor an occasion there goes.
  assert.deepEqual(fitList(theirs, { ...sent, tags: [], items: [{ ...sent.items.find(x => x.id === 's-liquids-sunscreen'), buy: ['nowhere', 'abroad'] }] }).items[0].buy, ['abroad']);
  // A first merge that makes two Long stays one: what's bought there for it follows.
  let a = M.putTag(starter(), { id: 'o-a', name: 'Long stay', icon: '🏡' });
  a = M.putItem(a, { id: 's-liquids-shampoo-and-conditioner', buy: ['o-a'] });
  const b = M.putTag(M.putItem(starter(), { id: 's-clothes-socks', note: 'wool' }), { id: 'o-b', name: 'Long stay', icon: '🏡' });
  assert.deepEqual(M.mergeDocs(a, b, { first: true }).items['s-liquids-shampoo-and-conditioner'].buy.v, ['o-b']);
  // A list without it, used instead, takes it off; Undo puts it back.
  later();
  const plainList = { ...sent, items: sent.items.map(({ buy, ...x }) => x) }, used = M.replaceList(doc, plainList);
  assert.deepEqual(used.items['s-liquids-sunscreen'].buy.v, []);
  later();
  assert.deepEqual(M.undoReplace(used, doc, used).items['s-liquids-sunscreen'].buy.v, ['abroad', 'long']);
});

test('got it: one tick for To buy there and Used up, each counting it once it went on that list', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = M.putTag(doc, { id: 'long', name: 'Long stay', icon: '🏡' });
  doc = M.putItem(doc, { id: 's-liquids-toothpaste', buy: ['long'] });
  doc = M.setCond(trip(doc, { place: { name: 'Denver', cc: 'US' } }), 't1', 'long', true);
  // Each mark at a time of its own, as a person makes them.
  const at = (d, k, v, t) => ({ ...d, trips: { ...d.trips, t1: { ...d.trips.t1, marks: { ...d.trips.t1.marks, [k]: { v, t } } } } });
  const gotten = d => plan(d, d.trips.t1).buy.map(x => [x.name, x.got]).sort();
  doc = at(doc, 'x:s-liquids-shampoo-and-conditioner', 'buy', 1000);
  assert.deepEqual(gotten(doc), [['Shampoo and conditioner', false], ['Toothpaste', false]]);
  // Got there: ticked, and unticked. Got it isn't packing.
  let d = at(at(doc, 'g:s-liquids-shampoo-and-conditioner', 1, 2000), 'g:s-liquids-toothpaste', 1, 2000);
  assert.deepEqual(gotten(d), [['Shampoo and conditioner', true], ['Toothpaste', true]], 'one My list buys there too');
  assert.equal(plan(d, d.trips.t1).done, 0);
  assert.deepEqual(gotten(at(d, 'g:s-liquids-toothpaste', 0, 3000)), [['Shampoo and conditioner', true], ['Toothpaste', false]]);
  // Packed, then to buy there again: a tick from before it went back on the list doesn't count.
  const again = at(at(d, 'x:s-liquids-shampoo-and-conditioner', 0, 3000), 'x:s-liquids-shampoo-and-conditioner', 'buy', 4000);
  assert.deepEqual(gotten(again)[0], ['Shampoo and conditioner', false]);
  // Used up, once the trip is over: the same tick, counted once the thing was marked not coming back. Toothpaste got
  // on the trip and then used up is still to buy again; ticked since, it's got.
  d = at(at(d, 'p:s-clothes-shoes', 1, 2500), 'r:s-liquids-toothpaste', 2, 5000);
  d = at(d, 'r:s-toiletries-toothbrush', 2, 5000);
  const used = x => usedUp(x, x.trips.t1).map(y => [y.name, y.got]);
  assert.deepEqual(used(d), [['Toothpaste', false], ['Toothbrush', false]]);
  d = at(d, 'g:s-toiletries-toothbrush', 1, 6000);
  assert.deepEqual(used(d), [['Toothpaste', false], ['Toothbrush', true]]);
  d = at(d, 'g:s-liquids-toothpaste', 1, 6000);
  assert.deepEqual(used(d), [['Toothpaste', true], ['Toothbrush', true]]);
  assert.deepEqual(gotten(d)[1], ['Toothpaste', true], 'and it counts for To buy there too');
  // A copy of Carry On from before it drops it as it reads a trip; its saving the trip doesn't take it away.
  assert.deepEqual(M.cleanTrip(d.trips.t1).marks['g:s-toiletries-toothbrush'], { v: 1, t: 6000 });
  const older = x => JSON.parse(JSON.stringify(x), (k, v) => (/^g:/.test(k) ? undefined : v));
  later();
  const theirs = M.mark(older(d), 't1', 'p:s-clothes-belt', 1);
  for (const m of [M.mergeDocs(d, theirs), M.mergeDocs(theirs, d)]) {
    assert.deepEqual(used(m), [['Toothpaste', true], ['Toothbrush', true]]);
    assert.equal(m.trips.t1.marks['p:s-clothes-belt'].v, 1);
  }
});

test('what’s still to buy again: the latest trip that’s over with anything used up, till all of it is got', () => {
  const t0 = '2026-12-05';
  let d = starter();
  const past = (x, id, start, end) => M.putTrip(x, { id, start, end, travel: 'fly', place: LISBON });
  d = past(past(past(d, 'old', '2026-10-01', '2026-10-05'), 'last', '2026-11-20', '2026-11-25'), 'soon', '2026-12-10', '2026-12-12');
  d = M.putTrip(d, { id: 'now', start: '2026-12-01', end: '2026-12-08', travel: 'fly' });
  assert.equal(restock(d, t0), null, 'nothing used up');
  d = M.mark(M.mark(d, 'old', 'r:s-liquids-toothpaste', 2), 'now', 'r:s-liquids-shampoo-and-conditioner', 2);
  assert.equal(restock(d, t0).trip.id, 'old', 'the latest trip that’s over with anything used up; not one under way');
  d = M.mark(M.mark(d, 'last', 'r:s-toiletries-toothbrush', 2), 'last', 'r:s-clothes-socks', 2);
  const r = restock(d, t0);
  assert.deepEqual([r.trip.id, r.left.map(x => x.name)], ['last', ['Toothbrush', 'Socks']]);
  later();
  d = M.mark(d, 'last', 'g:s-toiletries-toothbrush', 1);
  assert.deepEqual(restock(d, t0).left.map(x => x.name), ['Socks']);
  later();
  d = M.mark(d, 'last', 'g:s-clothes-socks', 1);
  assert.equal(restock(d, t0), null, 'all got: none, though an older trip has some left');
});

test('used up, then ticked as packed on a later trip: it counts as got, and the line on Trips goes', () => {
  const t0 = '2026-12-05', tp = 's-liquids-toothpaste', tb = 's-toiletries-toothbrush';
  // Each mark at a time of its own, as a person makes them.
  const at = (x, id, k, v, t) => ({ ...x, trips: { ...x.trips, [id]: { ...x.trips[id], marks: { ...x.trips[id].marks, [k]: { v, t } } } } });
  const put = (x, id, start, end) => M.putTrip(x, { id, start, end, travel: 'fly', place: LISBON });
  let d = put(put(starter(), 'used', '2026-11-20', '2026-11-25'), 'next', '2026-12-10', '2026-12-12');
  d = at(at(d, 'used', 'r:' + tp, 2, 5000), 'used', 'r:' + tb, 2, 5000);
  const got = x => usedUp(x, x.trips.used).map(y => [y.name, y.got, y.packed?.id ?? null]);
  const paste = x => got(x)[0];
  assert.deepEqual(got(d), [['Toothpaste', false, null], ['Toothbrush', false, null]], 'a later trip only planned: nothing got');
  // Ticked as packed on the next trip since: got, saying which trip; the line on Trips names only what's left, and
  // goes once everything is got or packed again.
  let n = at(d, 'next', 'p:' + tp, 1, 6000);
  assert.deepEqual(got(n), [['Toothpaste', true, 'next'], ['Toothbrush', false, null]]);
  assert.deepEqual(restock(n, t0).left.map(x => x.name), ['Toothbrush']);
  n = at(n, 'used', 'g:' + tb, 1, 6000);
  assert.equal(restock(n, t0), null, 'one packed, one got: no line');
  assert.equal(restock(at(d, 'next', 'p:' + tb, 1, 6000), t0).left.length, 1, 'only what was packed');
  // A tick going counted for how many it stood for (a thing that comes more than one) is a packing tick too.
  assert.equal(paste(M.pack(d, 'next', tp, 3))[1], true);
  // Not a packing tick that counts: one unticked since, one from before it was used up (packed ahead), one on a trip
  // that started before this one ended (two trips at once, one tube), one on this trip, one on a trip deleted since, one
  // for a thing to buy there on that trip since.
  const no = [
    ['unticked since', at(at(d, 'next', 'p:' + tp, 1, 6000), 'next', 'p:' + tp, 0, 6500)],
    ['ticked before it was used up', at(d, 'next', 'p:' + tp, 1, 4000)],
    ['the same time', at(d, 'next', 'p:' + tp, 1, 5000)],
    ['a trip that started before it ended', at(put(d, 'side', '2026-11-24', '2026-12-01'), 'side', 'p:' + tp, 1, 6000)],
    ['this trip', at(d, 'used', 'p:' + tp, 1, 6000)],
    ['a trip deleted since', M.removeTrip(at(d, 'next', 'p:' + tp, 1, 6000), 'next')],
    ['bought there on that trip since', at(at(d, 'next', 'p:' + tp, 1, 6000), 'next', 'x:' + tp, 'buy', 7000)],
  ];
  for (const [why, x] of no) assert.deepEqual(paste(x), ['Toothpaste', false, null], why);
  // A day trip is over the day it starts: its own tick never counts, but a trip that starts the day another ends does.
  let day1 = at(put(starter(), 'day', '2026-11-28', '2026-11-28'), 'day', 'r:' + tp, 2, 5000);
  assert.equal(usedUp(at(day1, 'day', 'p:' + tp, 1, 6000), day1.trips.day)[0].got, false, 'a day trip’s own tick');
  day1 = at(put(day1, 'then', '2026-11-28', '2026-11-30'), 'then', 'p:' + tp, 1, 6000);
  assert.equal(usedUp(day1, day1.trips.day)[0].got, true, 'starting the day it ended');
  // Got it and packed later go by whichever is newer: got it taken off after the packing leaves it to buy; packed after
  // got it was taken off, it's got; got it ticked newer than the packing is got.
  const packed = at(d, 'next', 'p:' + tp, 1, 6000);
  assert.deepEqual(paste(at(packed, 'used', 'g:' + tp, 0, 7000)), ['Toothpaste', false, null], 'got it taken off since');
  assert.deepEqual(paste(at(at(d, 'used', 'g:' + tp, 0, 5500), 'next', 'p:' + tp, 1, 6000)), ['Toothpaste', true, 'next'], 'packed since got it was taken off');
  assert.deepEqual(paste(at(packed, 'used', 'g:' + tp, 1, 7000)), ['Toothpaste', true, null], 'got it since');
  // The latest packing counts, of two later trips.
  const two = at(at(put(packed, 'third', '2026-12-20', '2026-12-22'), 'third', 'p:' + tp, 1, 8000), 'used', 'g:' + tp, 0, 7000);
  assert.deepEqual(paste(two), ['Toothpaste', true, 'third']);
  // A tap on got it is newer than the packing tick, from a phone whose clock runs ahead too.
  const ahead = at(d, 'next', 'p:' + tp, 1, Date.now() + 60e3), was = usedGot(ahead, ahead.trips.used, tp);
  assert.equal(was.got, true);
  const tapped = M.mark(ahead, 'used', 'g:' + tp, 0, was.at);
  assert.equal(usedGot(tapped, tapped.trips.used, tp).got, false, 'taken off');
  const again = M.mark(tapped, 'used', 'g:' + tp, 1, usedGot(tapped, tapped.trips.used, tp).at);
  assert.deepEqual(usedGot(again, again.trips.used, tp), { got: true, at: again.trips.used.marks['g:' + tp].t });
  // Nothing new is saved: a copy of Carry On from before (without got it) reads the same ticks, and merging with it
  // changes nothing here.
  const older = x => JSON.parse(JSON.stringify(x), (k, v) => (/^g:/.test(k) ? undefined : v));
  later();
  const theirs = M.mark(older(packed), 'next', 'p:s-clothes-belt', 1);
  for (const m of [M.mergeDocs(packed, theirs), M.mergeDocs(theirs, packed)]) assert.deepEqual(got(m), got(packed));
});

test('jobs for when you’re home on Trips: under the latest trip that’s over, while you’re home from it, till they’re all ticked', () => {
  const t0 = '2026-12-05', was = clock.today;
  clock.today = () => t0;
  try {
    const put = (x, id, start, end) => M.putTrip(x, { id, start, end, travel: 'drive', place: { name: 'Chicago', cc: 'US', country: 'United States' } });
    const trips = x => put(put(put(x, 'old', '2026-10-01', '2026-10-05'), 'last', '2026-11-20', '2026-11-25'), 'soon', '2026-12-10', '2026-12-12');
    let d = trips(M.addList(M.setPref(starter(), 'home', 'US'), starterHome()));
    const list = M.bags(d).find(M.isHome), jobs = M.items(d, list.id).map(x => 'r:' + x.id);
    const h = homeLeft(d, t0);
    assert.deepEqual([h.trip.id, h.bag.id, h.left.map(r => r.key)], ['last', list.id, jobs], 'the latest that’s over, not one still to come');
    d = M.markAll(d, 'last', jobs.slice(0, 3), 1);
    assert.deepEqual(homeLeft(d, t0).left.map(r => r.key), jobs.slice(3), 'what’s ticked isn’t named');
    assert.equal(homeLeft(M.markAll(d, 'last', jobs, 1), t0), null, 'all ticked: none, though an older trip has them all to do');
    // Away again: none once another trip has begun since it ended, on its first day, or its last.
    for (const [start, end] of [['2026-12-03', '2026-12-08'], ['2026-11-25', '2026-12-05'], [t0, t0]]) assert.equal(homeLeft(put(d, 'now', start, end), t0), null, `away ${start} to ${end}`);
    // A side trip from a long stay still under way: you're not home yet, and on the long stay's last day its tag names
    // them, so Trips doesn't too. Home from the long stay, they're the long stay's, ticked on its Coming home, though
    // the side trip started later.
    const stay = put(d, 'stay', '2026-11-10', '2026-12-08');
    assert.equal(homeLeft(stay, t0), null, 'still on the long stay');
    clock.today = () => '2026-12-08';
    assert.equal(homeLeft(stay, '2026-12-08'), null, 'the long stay’s last day');
    clock.today = () => '2026-12-09';
    assert.deepEqual([homeLeft(stay, '2026-12-09').trip.id, homeLeft(stay, '2026-12-09').left.length], ['stay', jobs.length], 'home from the long stay');
    assert.equal(homeLeft(M.markAll(stay, 'stay', jobs, 1), '2026-12-09'), null, 'ticked on the long stay: none, though the side trip has some left');
    clock.today = () => t0;
    // A trip with no list for home shows nothing: none on My list, or the list left off it, or not what it calls for.
    assert.equal(homeLeft(trips(M.setPref(starter(), 'home', 'US')), t0), null, 'none on My list');
    assert.equal(homeLeft(M.mark(d, 'last', 'x:' + list.id, 'skip'), t0), null, 'left off');
    assert.equal(homeLeft(M.putBag(d, { id: list.id, when: ['work'] }), t0), null, 'only for work');
    // Two lists for home: the first with any left is where it opens.
    const two = M.putItem(M.putBag(M.markAll(d, 'last', jobs, 1), { id: 'home2', name: 'The garden', icon: '🌱', kind: 'back', home: true }), { id: 'i-hose', name: 'Hose back on', bag: 'home2' });
    assert.deepEqual([homeLeft(two, t0).bag.id, homeLeft(two, t0).left.map(r => r.name)], ['home2', ['Hose back on']]);
    // Nothing over yet: none.
    assert.equal(homeLeft(d, '2026-10-01'), null);
  } finally {
    clock.today = was;
  }
});

test('a trip that’s over keeps the list it had; one still to come or under way follows My list', () => {
  const t0 = realToday(), at = clock.today;
  clock.today = realToday;
  try {
    let d = M.setPref(starter(), 'home', 'US');
    d = M.putTrip(d, { id: 'past', start: add(t0, -10), end: add(t0, -6), travel: 'drive' });
    d = M.putTrip(d, { id: 'now', start: add(t0, -1), end: add(t0, 2), travel: 'drive' });
    d = M.putTrip(d, { id: 'soon', start: add(t0, 5), end: add(t0, 8), travel: 'drive' });
    const rows = (doc, id, mode) => { const p = plan(doc, doc.trips[id], mode); return [...p.groups, ...(p.last ? [p.last] : []), ...p.tasks].flatMap(g => g.rows); };
    // Packed, all of it, every job done; nothing ticked coming home.
    d = M.markAll(d, 'past', rows(d, 'past').map(r => r.key), 1);
    let p = plan(d, d.trips.past);
    const total = p.total, home = plan(d, d.trips.past, 'back').total;
    assert.ok(total > 40 && p.done === total);
    // Since then, on My list: something new, a ticked thing and a ticked job deleted, a starter thing that wasn't on it
    // now for every trip, and a ticked one with a note.
    later();
    d = M.putItem(d, { id: 'i-kettle', name: 'Travel kettle', bag: 's-daybag' });
    d = M.removeItem(M.removeItem(d, 's-clothes-belt'), 's-leave-take-out-the-trash');
    d = M.putItem(d, { id: 's-clothes-hiking-boots', when: [] });
    d = M.putItem(d, { id: 's-toiletries-floss', note: 'The mint one' });
    p = plan(d, d.trips.past);
    assert.deepEqual([p.done, p.total], [total, total], 'its ticks and count as they were');
    const all = rows(d, 'past');
    assert.ok(!all.some(r => ['Travel kettle', 'Hiking boots'].includes(r.name)), 'what changed since and wasn’t on it stays off');
    assert.ok(!p.left.some(l => ['Travel kettle', 'Hiking boots'].includes(l.item.name)), 'not under Left off either');
    assert.deepEqual(all.filter(r => r.deleted).map(r => [r.name, r.key, r.done]), [['Belt', 'p:s-clothes-belt', true], ['Take out the trash', 'p:s-leave-take-out-the-trash', true]]);
    assert.equal(p.groups.find(g => g.rows.some(r => r.name === 'Belt')).bag.name, 'Clothes', 'in its bag');
    assert.equal(p.tasks[0].rows.at(-1).name, 'Take out the trash', 'in its list');
    assert.equal(all.find(r => r.name === 'Floss').note, 'The mint one', 'what was ticked stays, as it is now');
    // Coming home, nothing was ticked, so everything that was on it is listed, as it was: not what came since.
    assert.equal(plan(d, d.trips.past, 'back').total, home);
    // A bag and a list of jobs deleted since, with what was ticked in them: in Not in a bag, and under the list as it was.
    const gone = M.removeBag(M.removeBag(d, 's-documents'), 's-leave');
    p = plan(gone, gone.trips.past);
    assert.deepEqual([p.done, p.total], [total, total]);
    assert.ok(p.groups.find(g => g.bag.id === '_loose').rows.some(r => r.name === 'Wallet' && r.deleted));
    const jobs = p.tasks.find(g => g.bag.id === 's-leave');
    assert.equal(jobs.gone, true);
    assert.equal(jobs.rows.length, 6);
    // A list of jobs that no longer comes keeps the jobs ticked on it.
    const work = M.putBag(d, { id: 's-leave', when: ['work'] });
    assert.deepEqual([plan(work, work.trips.past).done, plan(work, work.trips.past).total], [total, total]);
    assert.ok(!plan(work, work.trips.past).leftBags.some(l => l.bag.id === 's-leave'), 'and nothing of it is left off');
    // Under way and still to come, each follows My list: the kettle and the boots are on, the belt and the trash aren't.
    for (const id of ['now', 'soon']) {
      const names = rows(d, id).map(r => r.name);
      assert.ok(names.includes('Travel kettle') && names.includes('Hiking boots'), id);
      assert.ok(!names.includes('Belt') && !names.includes('Take out the trash'), id);
    }
  } finally {
    clock.today = at;
  }
});

test('a trip that’s over: what it kept going and was unticked since stays on it, unticked, to tick again', () => {
  const t0 = realToday(), at = clock.today;
  clock.today = realToday;
  try {
    let d = M.setPref(starter(), 'home', 'US');
    d = M.putTrip(d, { id: 'past', start: add(t0, -10), end: add(t0, -6), travel: 'drive' });
    let p = plan(d, d.trips.past);
    d = M.markAll(d, 'past', [...p.groups, ...(p.last ? [p.last] : []), ...p.tasks].flatMap(g => g.rows).map(r => r.key), 1);
    // Since then: a ticked thing and a ticked job deleted, and the house jobs only for work trips now.
    later();
    d = M.putBag(M.removeItem(M.removeItem(d, 's-clothes-belt'), 's-leave-take-out-the-trash'), { id: 's-leave', when: ['work'] });
    p = plan(d, d.trips.past);
    const total = p.total;
    assert.equal(p.done, total);
    // Each unticked by a tap: still on the trip, unticked, and nothing of it goes under Left off.
    later();
    const keys = ['p:s-clothes-belt', 'p:s-leave-take-out-the-trash', 'p:s-leave-set-the-thermostat'];
    const off = keys.reduce((x, k) => M.mark(x, 'past', k, 0), d);
    p = plan(off, off.trips.past);
    const rows = [...p.groups, ...p.tasks].flatMap(g => g.rows);
    assert.deepEqual([p.done, p.total], [total - 3, total]);
    assert.deepEqual(keys.map(k => [rows.find(r => r.key === k)?.name, rows.find(r => r.key === k)?.done]), [['Belt', false], ['Take out the trash', false], ['Set the thermostat', false]]);
    assert.ok(!p.leftBags.some(l => l.bag.id === 's-leave') || p.leftBags.find(l => l.bag.id === 's-leave').count === 0);
    // And ticked again, it's as it was.
    const back = keys.reduce((x, k) => M.mark(x, 'past', k, 1), off);
    assert.deepEqual([plan(back, back.trips.past).done, plan(back, back.trips.past).total], [total, total]);
    // Unticked before the trip was over, and deleted since: not on it, as it wasn't packed when it ended.
    let early = M.setPref(starter(), 'home', 'US');
    early = M.putTrip(early, { id: 'past', start: add(t0, -10), end: add(t0, -6), travel: 'drive' });
    early = { ...early, trips: { ...early.trips, past: { ...early.trips.past, marks: { 'p:s-clothes-belt': { v: 0, t: Date.parse(add(t0, -8) + 'T12:00:00') } } } } };
    early = M.removeItem(early, 's-clothes-belt');
    assert.ok(!plan(early, early.trips.past).groups.flatMap(g => g.rows).some(r => r.name === 'Belt'));
  } finally {
    clock.today = at;
  }
});

test('coming home lists what went, though it was deleted from My list since, alone or with its bag', () => {
  let doc = trip(starter(), { travel: 'drive' });
  const rowsOf = p => p.groups.flatMap(g => g.rows.map(r => `${g.bag.name}: ${r.name}${r.deleted ? ' (deleted)' : ''}`));
  for (const k of ['p:s-electronics-power-bank', 'p:s-electronics-phone-charger', 'p:s-electronics-headphones', 'p:s-clothes-shoes', 'p:s-daybag-sunglasses', 'p:s-leave-water-the-plants']) doc = M.mark(doc, 't1', k, 1);
  doc = M.mark(doc, 't1', 'b:s-daybag-sunglasses', 's-clothes');
  const before = plan(doc, doc.trips.t1, 'back');
  // A thing deleted on its own: still in its bag, saying so.
  let d = M.removeItem(doc, 's-electronics-power-bank');
  let back = plan(d, d.trips.t1, 'back');
  assert.deepEqual(rowsOf(back), ['Electronics: Phone charger', 'Electronics: Headphones', 'Electronics: Power bank (deleted)', 'Clothes: Sunglasses', 'Clothes: Shoes']);
  assert.equal(back.total, before.total);
  const row = back.groups[0].rows[2];
  assert.equal(row.key, 'r:s-electronics-power-bank');
  d = M.mark(d, 't1', 'r:s-electronics-power-bank', 1);
  assert.equal(plan(d, d.trips.t1, 'back').groups[0].rows[2].done, true, 'and it ticks');
  // Going, it's gone.
  assert.ok(!allNames(plan(d, d.trips.t1)).includes('Power bank'));
  // A whole bag deleted: its packed things come home with the things not in a bag.
  d = M.removeBag(doc, 's-electronics');
  back = plan(d, d.trips.t1, 'back');
  assert.deepEqual(rowsOf(back), ['Clothes: Sunglasses', 'Clothes: Shoes', 'Not in a bag: Phone charger (deleted)', 'Not in a bag: Headphones (deleted)', 'Not in a bag: Power bank (deleted)']);
  assert.equal(back.total, before.total);
  // One moved to another bag this trip, deleted with its own bag, comes home in the bag it went in.
  d = M.removeBag(doc, 's-daybag');
  back = plan(d, d.trips.t1, 'back');
  assert.deepEqual(rowsOf(back).filter(r => /Sunglasses/.test(r)), ['Clothes: Sunglasses (deleted)']);
  // Only what was packed going; and a job done before leaving the house isn't one to bring home.
  d = M.removeItem(M.removeItem(doc, 's-electronics-laptop-and-charger'), 's-leave-water-the-plants');
  back = plan(d, d.trips.t1, 'back');
  assert.equal(back.total, before.total);
  assert.ok(!allNames(back).includes('Laptop and charger'));
  assert.ok(!back.tasks.flatMap(g => g.rows).some(r => r.name === 'Water the plants'));
  // Nothing ticked going: everything that's still on the list, as before.
  const none = M.removeItem(trip(starter(), {}), 's-electronics-power-bank');
  assert.ok(!allNames(plan(none, none.trips.t1, 'back')).includes('Power bank'));
});

test('a bag can depend on a condition, and its things go with it', () => {
  let doc = starter();
  doc = trip(doc, {});
  let p = plan(doc, doc.trips.t1);
  assert.ok(!p.left.some(l => l.item.name === 'Badge'), 'the bag’s own line covers its things');
  assert.deepEqual(p.leftBags.map(l => [l.bag.name, l.why, l.count, l.skipped]), [['Work bag', 'Only for work', 3, false]]);
  // Brought along anyway.
  doc = M.mark(doc, 't1', 'x:s-work', 'add');
  p = plan(doc, doc.trips.t1);
  assert.deepEqual(names(p, 'Work bag'), ['Badge', 'Notebook and pen', 'Business cards']);
  assert.deepEqual(p.leftBags, []);
});

test('a thing goes in the bag it’s in this trip, and a bag left off stands for only what isn’t on the list', () => {
  const left = p => p.leftBags.map(l => [l.bag.name, l.count, l.more, l.why]);
  // A drive with no work: the Work bag stays home, all three of its things with it.
  const base = trip(starter(), { travel: 'drive' });
  assert.deepEqual(left(plan(base, base.trips.t1)), [['Work bag', 3, false, 'Only for work']]);
  const on = conditions(base, base.trips.t1).on;
  assert.deepEqual(M.bags(base).filter(b => b.kind === 'bag' && bagComing(base.trips.t1, b, on)).map(b => b.id).includes('s-work'), false);
  // Something just for this trip put in it, or moved into it: the bag's card has that, and its line the 3 more.
  for (const doc of [M.putExtra(base, 't1', { id: 'e1', name: 'Gift for the hosts', bag: 's-work' }), M.mark(base, 't1', 'b:s-documents-id', 's-work')]) {
    const p = plan(doc, doc.trips.t1);
    assert.equal(names(p, 'Work bag').length, 1, names(p, 'Work bag').join());
    assert.deepEqual(left(p), [['Work bag', 3, true, 'Only for work']]);
  }
  // One of its things brought anyway, or packed before the plans changed: that one's on the list, 2 more aren't.
  const added = M.mark(base, 't1', 'x:s-work-badge', 'add');
  const work = M.mark(M.setCond(base, 't1', 'work', true), 't1', 'p:s-work-badge', 1);
  const packed = M.setCond(work, 't1', 'work', null);
  for (const doc of [added, packed]) {
    const p = plan(doc, doc.trips.t1);
    assert.deepEqual(names(p, 'Work bag'), ['Badge']);
    assert.deepEqual(left(p), [['Work bag', 2, true, 'Only for work']]);
  }
  // Every one of its things on the list: nothing of it is left off, so no line.
  let all = base;
  for (const x of M.items(base, 's-work')) all = M.mark(all, 't1', 'x:' + x.id, 'add');
  assert.deepEqual(left(plan(all, all.trips.t1)), []);
  // The other way: on a work trip, Badge moved into the Day bag, then the Work bag left off. Badge still comes.
  let doc = M.setCond(base, 't1', 'work', true);
  doc = M.mark(doc, 't1', 'b:s-work-badge', 's-daybag');
  doc = M.mark(doc, 't1', 'x:s-work', 'skip');
  let p = plan(doc, doc.trips.t1);
  assert.ok(names(p, 'Day bag').includes('Badge'));
  assert.ok(p.groups.flatMap(g => g.rows).find(r => r.name === 'Badge').moved);
  assert.deepEqual(left(p), [['Work bag', 2, false, 'You left it off this trip']]);
  // Moved into a bag that's left off, from one that's coming: still on the list, in the bag it's in.
  doc = M.mark(M.mark(base, 't1', 'b:s-daybag-sunglasses', 's-work'), 't1', 'x:s-work', 'skip');
  p = plan(doc, doc.trips.t1);
  assert.deepEqual(names(p, 'Work bag'), ['Sunglasses']);
  assert.ok(!names(p, 'Day bag').includes('Sunglasses'));
  assert.deepEqual(left(p), [['Work bag', 3, true, 'You left it off this trip']]);
  // Moved from one left-off bag into another: the line of the bag it's in stands for it.
  doc = M.mark(M.mark(base, 't1', 'b:s-work-badge', 's-daybag'), 't1', 'x:s-daybag', 'skip');
  p = plan(doc, doc.trips.t1);
  assert.ok(!allNames(p).includes('Badge'));
  assert.deepEqual(left(p).map(l => l.slice(0, 3)), [['Day bag', M.items(base, 's-daybag').length + 1, false], ['Work bag', 2, false]]);
  // Its own conditions still count: moved out of a bag left off, a thing they say no to waits under Left off.
  doc = M.mark(M.mark(base, 't1', 'b:s-daybag-umbrella', 's-clothes'), 't1', 'x:s-daybag', 'skip');
  p = plan(doc, doc.trips.t1);
  assert.ok(!allNames(p).includes('Umbrella'));
  assert.deepEqual(p.left.filter(l => l.item.name === 'Umbrella').map(l => l.why), ['Only when rain’s likely']);
  assert.equal(p.leftBags.find(l => l.bag.name === 'Day bag').count, M.items(base, 's-daybag').length - 1);
});

test('on the list going: in a bag, with the last things out the door, or among the jobs, and not when left off or bought there', () => {
  let doc = trip(starter(), { travel: 'drive' });
  doc = M.mark(doc, 't1', 'l:s-electronics-phone-charger', true);
  doc = M.mark(doc, 't1', 'x:s-clothes-belt', 'skip');
  doc = M.mark(doc, 't1', 'x:s-clothes-shoes', 'buy');
  doc = M.putExtra(doc, 't1', { id: 'e1', name: 'Gift for the hosts', bag: 's-daybag' });
  const on = id => onGoing(doc, doc.trips.t1, id);
  assert.deepEqual(['s-toiletries-toothbrush', 's-electronics-phone-charger', 's-leave-take-out-the-trash', 'e1'].map(on), [true, true, true, true]);
  assert.equal(plan(doc, doc.trips.t1).last.rows[0].id, 's-electronics-phone-charger');
  // Left off, bought there, in a bag the trip leaves home, or one its conditions say no to.
  assert.deepEqual(['s-clothes-belt', 's-clothes-shoes', 's-work-badge', 's-daybag-umbrella'].map(on), [false, false, false, false]);
});

test('something just for this trip, put on My list for every trip, stays on the trip and takes its marks along', () => {
  const T0 = add(T, -1);
  const base = trip(starter(), { travel: 'drive' });
  const items = d => M.items(d).filter(x => x.name === 'Laptop stand');
  const row = (d, name) => [...plan(d, d.trips.t1).groups, ...(plan(d, d.trips.t1).last ? [plan(d, d.trips.t1).last] : [])].flatMap(g => g.rows.map(r => ({ ...r, bag: g.bag.id }))).find(r => r.name === name);
  // In the Work bag, which a trip with no work leaves home, unticked: it stays on the trip, as one brought along anyway.
  let doc = M.putExtra(base, 't1', { id: 'e1', name: 'Laptop stand', bag: 's-work' });
  const total = plan(doc, doc.trips.t1).total;
  let next = toListDoc(doc, 't1', 'e1', { nid: 'i1', bag: 's-work' });
  assert.equal(items(next).length, 1);
  assert.equal(next.items.i1.bag, 's-work', 'in the Work bag on My list');
  assert.ok(onGoing(next, next.trips.t1, 'i1'));
  assert.equal(next.trips.t1.marks['x:i1'].v, 'add');
  assert.deepEqual([row(next, 'Laptop stand').added, row(next, 'Laptop stand').bag], [true, 's-work']);
  assert.equal(plan(next, next.trips.t1).total, total, 'the same count');
  assert.ok(M.gone(next.trips.t1.extras.e1), 'no longer just for this trip');
  // Ticked, the same: unticked again later, it stays.
  next = toListDoc(M.mark(doc, 't1', 'p:e1', 1), 't1', 'e1', { nid: 'i1', bag: 's-work' });
  assert.deepEqual([next.trips.t1.marks['x:i1'].v, next.trips.t1.marks['p:i1'].v], ['add', 1]);
  assert.ok(onGoing(M.mark(next, 't1', 'p:i1', 0), next.trips.t1, 'i1'));
  // In a bag that's coming, with nothing that keeps it home: no mark needed.
  next = toListDoc(M.putExtra(base, 't1', { id: 'e2', name: 'Laptop stand', bag: 's-daybag' }), 't1', 'e2', { nid: 'i2', bag: 's-daybag' });
  assert.equal(next.trips.t1.marks?.['x:i2'], undefined);
  assert.ok(onGoing(next, next.trips.t1, 'i2'));
  // A first guess that keeps it home on this trip (a travel umbrella, with no rain): it stays, marked.
  next = toListDoc(M.putExtra(base, 't1', { id: 'e3', name: 'Travel umbrella', bag: 's-daybag' }), 't1', 'e3', { nid: 'i3', bag: 's-daybag', guess: { when: ['rain'], unless: [], per: '' } });
  assert.deepEqual([next.items.i3.when, next.trips.t1.marks['x:i3'].v], [['rain'], 'add']);
  // Its bag deleted from My list since: it goes in the bag the picker shows, the first one coming, and the deleted bag
  // stays deleted.
  doc = M.removeBag(M.putExtra(base, 't1', { id: 'e4', name: 'Gift for the hosts', bag: 's-daybag' }), 's-daybag');
  const on = conditions(doc, doc.trips.t1).on;
  const shown = M.bags(doc).filter(b => b.kind === 'bag' && bagComing(doc.trips.t1, b, on))[0].id;
  assert.equal(row(doc, 'Gift for the hosts').bag, '_loose', 'under Not in a bag before');
  const total4 = plan(doc, doc.trips.t1).total;
  next = toListDoc(doc, 't1', 'e4', { nid: 'i4', bag: shown });
  assert.equal(next.items.i4.bag, shown);
  assert.ok(!M.bags(next).some(b => b.id === 's-daybag'), 'the Day bag stays deleted');
  assert.deepEqual([row(next, 'Gift for the hosts').bag, plan(next, next.trips.t1).total], [shown, total4]);
  // Pack it last and the tick coming home go with it, on a trip under way.
  doc = M.putExtra(M.putTrip(base, { id: 't1', start: T0 }), 't1', { id: 'e5', name: 'Phone stand', bag: 's-electronics' });
  doc = M.mark(M.mark(M.mark(M.mark(doc, 't1', 'l:e5', true), 't1', 'p:e5', 1), 't1', 'r:e5', 1), 't1', 'b:e5', 's-daybag');
  next = toListDoc(doc, 't1', 'e5', { nid: 'i5', bag: 's-electronics', under: true });
  assert.deepEqual(['l:', 'p:', 'r:', 'b:'].map(k => next.trips.t1.marks[k + 'i5']?.v), [true, 1, 1, 's-daybag']);
  assert.ok(plan(next, next.trips.t1).last.rows.some(r => r.id === 'i5'), 'still packed last');
  assert.ok(plan(next, next.trips.t1, 'back').groups.flatMap(g => g.rows).find(r => r.id === 'i5').done, 'still ticked coming home');
  // A tick on one that now comes one a day goes before the trip, and stays on one under way.
  doc = M.mark(M.putExtra(base, 't1', { id: 'e6', name: 'Socks', bag: 's-clothes' }), 't1', 'p:e6', 1);
  assert.equal(toListDoc(doc, 't1', 'e6', { nid: 'i6', bag: 's-clothes', guess: { per: 'day' } }).trips.t1.marks['p:i6'], undefined);
  assert.equal(toListDoc(doc, 't1', 'e6', { nid: 'i6', bag: 's-clothes', guess: { per: 'day' }, under: true }).trips.t1.marks['p:i6'].v, 1);
});

test('a whole bag or list of jobs left off one trip', () => {
  let doc = starter();
  doc = trip(doc, {});
  doc = M.mark(doc, 't1', 'x:s-leave', 'skip');
  doc = M.mark(doc, 't1', 'x:s-daybag', 'skip');
  let p = plan(doc, doc.trips.t1);
  assert.deepEqual(p.tasks, [], 'no jobs before leaving');
  assert.ok(!names(p, 'Day bag').length);
  assert.deepEqual(p.leftBags.filter(l => l.skipped).map(l => l.bag.name).sort(), ['Day bag', 'Leaving the house']);
  assert.ok(!p.left.some(l => l.item.bag === 's-daybag'));
  // Coming home, the hotel list is still there, and can be skipped on its own.
  assert.deepEqual(plan(doc, doc.trips.t1, 'back').tasks.map(g => g.bag.name), ['Leaving the hotel']);
  doc = M.mark(doc, 't1', 'x:s-back', 'skip');
  const back = plan(doc, doc.trips.t1, 'back');
  assert.deepEqual(back.tasks, []);
  assert.deepEqual(back.leftBags.map(l => l.bag.name), ['Leaving the hotel']);
  // Other trips still have them.
  doc = M.putTrip(doc, { id: 't2', start: T, end: add(T, 2), travel: 'drive' });
  assert.deepEqual(plan(doc, doc.trips.t2).tasks.map(g => g.bag.name), ['Leaving the house']);
  // Put back.
  doc = M.mark(doc, 't1', 'x:s-leave', 0);
  assert.deepEqual(plan(doc, doc.trips.t1).tasks.map(g => g.bag.name), ['Leaving the house']);
});

test('a single job left off one trip, or one its conditions leave off, waits under Left off', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = M.putItem(doc, { id: 'cushions', name: 'Bring in the patio cushions', bag: 's-leave', when: ['rain'] });
  doc = M.putItem(doc, { id: 'tip', name: 'Leave a tip', bag: 's-back', unless: ['drive'] });
  doc = trip(doc, { travel: 'drive' });
  doc = M.mark(doc, 't1', 'x:s-leave-take-out-the-trash', 'skip');
  const jobs = p => p.tasks.flatMap(g => g.rows.map(r => r.name));
  const leftJobs = p => p.left.filter(l => ['s-leave', 's-back'].includes(l.item.bag)).map(l => [l.item.name, l.skipped, l.why]);
  let p = plan(doc, doc.trips.t1);
  assert.ok(!jobs(p).includes('Take out the trash') && !jobs(p).includes('Bring in the patio cushions'));
  assert.deepEqual(leftJobs(p), [['Take out the trash', true, 'You left it off this trip'], ['Bring in the patio cushions', false, 'Only when rain’s likely']]);
  // Brought along anyway, and put back.
  doc = M.mark(doc, 't1', 'x:cushions', 'add');
  doc = M.mark(doc, 't1', 'x:s-leave-take-out-the-trash', 0);
  p = plan(doc, doc.trips.t1);
  assert.deepEqual(jobs(p), ['Take out the trash', 'Set the thermostat', 'Water the plants', 'Chargers out of the wall', 'Anything in the fridge', 'Lock the windows and doors', 'Bring in the patio cushions']);
  assert.ok(p.tasks[0].rows.find(r => r.name === 'Bring in the patio cushions').added);
  assert.deepEqual(leftJobs(p), []);
  // Coming home, a hotel job the conditions leave off waits there too; the things in bags don't show there.
  const back = plan(doc, doc.trips.t1, 'back');
  assert.ok(!jobs(back).includes('Leave a tip'));
  assert.deepEqual(back.left.map(l => [l.item.name, l.skipped, l.why]), [['Leave a tip', false, 'Not when you’re driving']]);
  // A whole list left off covers its jobs with its own line.
  doc = M.mark(doc, 't1', 'x:s-leave', 'skip');
  doc = M.mark(doc, 't1', 'x:s-leave-water-the-plants', 'skip');
  p = plan(doc, doc.trips.t1);
  assert.deepEqual(leftJobs(p), []);
  assert.deepEqual(p.leftBags.filter(l => l.skipped).map(l => l.bag.name), ['Leaving the house']);
});

test('days: the same words as toLocaleDateString, a year of days', () => {
  const was = (k, opts) => new Date(k + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
  for (const k of range('2026-02-25', '2027-03-05')) {
    assert.equal(weekday(k), was(k, { weekday: 'short' }));
    assert.equal(short(k), was(k, { month: 'short', day: 'numeric' }));
    assert.equal(long(k), was(k, { weekday: 'short', month: 'short', day: 'numeric' }));
    assert.equal(dayLong(k), was(k, { weekday: 'long', month: 'long', day: 'numeric' }));
    assert.equal(span(k, add(k, 400), '2026'), `${was(k, { month: 'short', day: 'numeric', year: 'numeric' })} – ${was(add(k, 400), { month: 'short', day: 'numeric', year: 'numeric' })}`);
  }
});

test('days: spans and years back', () => {
  assert.equal(span('2026-11-03', '2026-11-08', '2026'), 'Nov 3 – 8');
  assert.equal(span('2026-10-30', '2026-11-02', '2026'), 'Oct 30 – Nov 2');
  assert.equal(span('2026-12-30', '2027-01-02', '2026'), 'Dec 30, 2026 – Jan 2, 2027');
  assert.equal(yearsBack('2028-02-29', 1), '2027-03-01');
});

// ---------- merging ----------

test('merging edits from two devices, thing by thing', () => {
  const base = M.replaceList(M.blankDoc(), starterList());
  let a = M.putItem(base, { id: 's-clothes-belt', name: 'Brown belt' });
  let b = M.removeItem(base, 's-daybag-snacks');
  b = M.putItem(b, { name: 'Travel pillow', bag: 's-daybag', id: 'i-pillow' });
  const ab = M.mergeDocs(a, b), ba = M.mergeDocs(b, a);
  assert.equal(M.canon(ab), M.canon(ba), 'order of merging does not matter');
  assert.equal(ab.items['s-clothes-belt'].name, 'Brown belt');
  assert.ok(M.gone(ab.items['s-daybag-snacks']));
  assert.ok(ab.items['i-pillow']);
  assert.equal(M.canon(M.mergeDocs(ab, ab)), M.canon(ab), 'merging again changes nothing');
});

test('merging ticks on one trip from two phones', () => {
  let base = trip(M.replaceList(M.blankDoc(), starterList()), {});
  const a = M.mark(base, 't1', 'p:s-clothes-belt', 1);
  let b = M.mark(base, 't1', 'p:s-clothes-shoes', 1);
  b = M.setCond(b, 't1', 'work', true);
  const m = M.mergeDocs(a, b);
  assert.equal(m.trips.t1.marks['p:s-clothes-belt'].v, 1);
  assert.equal(m.trips.t1.marks['p:s-clothes-shoes'].v, 1);
  assert.equal(m.trips.t1.set.work.v, true);
});

test('a trip whose place or dates change loses its old weather on every device', () => {
  const lisbon = { name: 'Lisbon', cc: 'PT', country: 'Portugal', lat: 38.7, lon: -9.1 };
  const reykjavik = { name: 'Reykjavík', cc: 'IS', country: 'Iceland', lat: 64.1, lon: -21.9 };
  const now = Date.parse('2026-11-02T12:00:00Z'), today = '2026-11-02';
  let doc = M.setPref(starter(), 'home', 'US');
  doc = M.putTrip(doc, { id: 't1', place: lisbon, start: '2026-12-20', end: '2026-12-24', travel: 'fly' });
  doc = M.setWx(doc, 't1', { at: Date.now() - 1000, days: range('2026-12-20', '2026-12-24').map(d => ({ d, typ: 1, hi: 20, lo: 11, mm: 2, wet: 0.4, sn: 0, rad: 10 })) });
  const other = doc; // the other phone hasn't heard of the change
  later();
  let edited = M.putTrip(doc, { id: 't1', place: reykjavik, start: '2027-01-10', end: '2027-01-14' });
  edited = M.clearWx(edited, 't1');
  for (const m of [M.mergeDocs(edited, other), M.mergeDocs(other, edited)]) {
    assert.deepEqual(m.trips.t1.wx.days, [], 'none of Lisbon’s days');
    assert.equal(conditions(m, m.trips.t1).weather, null);
    assert.equal(stale(m.trips.t1.wx, '2027-01-10', '2027-01-14', today, now), true, 'so it looks up Reykjavík');
  }
  assert.deepEqual(M.cleanTrip(edited.trips.t1).wx.days, [], 'and the cleared weather saves as it is');
  // Should the old days still come back (from a copy that only dropped them on its own device), they don't count.
  const stray = M.putTrip(other, { id: 't1', place: reykjavik, start: '2027-01-10', end: '2027-01-14' });
  assert.equal(stray.trips.t1.wx.days.length, 5);
  const c = conditions(stray, stray.trips.t1);
  assert.equal(c.weather, null); assert.ok(!c.on.cool && !c.on.rain, 'no Lisbon reasons');
  assert.equal(stale(stray.trips.t1.wx, '2027-01-10', '2027-01-14', today, now), true);
  // Days that cover the trip, and a few more, are fine: only the trip's own count.
  const wider = M.putTrip(other, { id: 't1', start: '2026-12-21', end: '2026-12-23' });
  assert.equal(stale(wider.trips.t1.wx, '2026-12-21', '2026-12-23', today, now), false);
  assert.equal(conditions(wider, wider.trips.t1).weather.minLo, 11);
});

test('another phone’s lookup of a trip’s old place doesn’t count for its new one', async () => {
  const lisbon = { name: 'Lisbon', cc: 'PT', country: 'Portugal', lat: 38.7167, lon: -9.1333 };
  const porto = { name: 'Porto', cc: 'PT', country: 'Portugal', lat: 41.1496, lon: -8.611 };
  const today = '2026-11-02';
  const lookup = place => ({ at: Date.now(), for: placeKey(place), days: range('2026-11-10', '2026-11-13').map(d => ({ d, hi: 32, lo: 22, mm: 0, pop: 0, uv: 9, code: 0 })) });
  let a = M.setPref(starter(), 'home', 'US');
  a = M.putTrip(a, { id: 't1', place: lisbon, start: '2026-11-10', end: '2026-11-13', travel: 'fly' });
  a = M.setWx(a, 't1', lookup(lisbon));
  assert.equal(a.trips.t1.wx.for, '38.7167,-9.1333');
  assert.equal(conditions(a, a.trips.t1).on.hot, true);
  let b = a; // phone B, synced
  later();
  a = M.clearWx(M.putTrip(a, { id: 't1', place: porto }), 't1'); // phone A changes the place to Porto
  later();
  b = M.setWx(b, 't1', lookup(lisbon)); // phone B, still on Lisbon, looks it up again before its sync lands
  for (const m of [M.mergeDocs(a, b), M.mergeDocs(b, a)]) {
    const t = m.trips.t1;
    assert.equal(t.place.name, 'Porto');
    assert.equal(t.wx.for, '38.7167,-9.1333', 'the newest lookup was Lisbon’s');
    assert.deepEqual(tripDays(t.wx, t.start, t.end, t.place), [], 'none of Lisbon’s days');
    assert.equal(conditions(m, t).weather, null);
    assert.ok(!conditions(m, t).on.hot && !conditions(m, t).on.sun, 'no Lisbon reasons');
    assert.equal(stale(t.wx, t.start, t.end, today, Date.now(), t.place), true, 'so Porto is looked up at once');
    assert.equal(M.cleanTrip(t).wx.for, '38.7167,-9.1333', 'and where it was for is kept when saved');
  }
  // A place typed by hand in place of a looked-up one has no coordinates: no lookup is for it.
  const typed = M.putTrip(b, { id: 't1', place: { name: 'The cabin' } });
  assert.equal(typed.trips.t1.wx.days.length, 4);
  assert.deepEqual(tripDays(typed.trips.t1.wx, '2026-11-10', '2026-11-13', typed.trips.t1.place), []);
  assert.equal(conditions(typed, typed.trips.t1).weather, null);
  assert.equal(stale(typed.trips.t1.wx, '2026-11-10', '2026-11-13', today, Date.now(), typed.trips.t1.place), true);
  // Weather saved before lookups said where they were for still counts.
  const old = M.setWx(b, 't1', { ...lookup(lisbon), for: undefined });
  assert.equal(old.trips.t1.wx.for, undefined);
  assert.equal(conditions(old, old.trips.t1).on.hot, true);
  assert.equal(stale(old.trips.t1.wx, '2026-11-10', '2026-11-13', today, Date.now(), lisbon), false);
  // The place key reads the coordinates as a trip keeps them, and junk in a saved one goes.
  assert.equal(placeKey({ lat: 38.7, lon: -9.1 }), '38.7,-9.1');
  assert.equal(placeKey({ lat: 38.71674, lon: -9.13333 }), '38.7167,-9.1333');
  assert.equal(placeKey(M.cleanPlace({ name: 'X', lat: 38.716749, lon: -9.133349 })), placeKey({ lat: 38.716749, lon: -9.133349 }));
  assert.equal(placeKey({ name: 'The cabin' }), '');
  for (const junk of ['Lisbon', '1,2,3', '1e5,2', 7, '1'.repeat(40) + ',2']) assert.equal(M.cleanWx({ ...lookup(lisbon), for: junk }).for, undefined, String(junk));
  // A lookup says which place it was for.
  const now = Date.parse('2026-11-02T12:00:00Z'), stub = weatherStub(now);
  try {
    const wx = await tripWeather(lisbon, '2026-11-10', '2026-11-11', today, { now });
    assert.equal(wx.for, '38.7167,-9.1333');
    assert.equal(stale(wx, '2026-11-10', '2026-11-11', today, now, M.cleanPlace(lisbon)), false);
  } finally { stub.restore(); }
});

// ---------- trips with more than one stop ----------

const LISBON = { name: 'Lisbon', admin: 'Lisbon District', country: 'Portugal', cc: 'PT', lat: 38.7251, lon: -9.1498 };
const PORTO = { name: 'Porto', admin: 'Porto', country: 'Portugal', cc: 'PT', lat: 41.1496, lon: -8.611 };
const MADRID = { name: 'Madrid', admin: 'Madrid', country: 'Spain', cc: 'ES', lat: 40.4165, lon: -3.7026 };
const LONDON = { name: 'London', admin: 'England', country: 'United Kingdom', cc: 'GB', lat: 51.5085, lon: -0.1257 };
const PARIS = { name: 'Paris', admin: 'Île-de-France', country: 'France', cc: 'FR', lat: 48.8534, lon: 2.3488 };

test('a trip with one place saves as it always has; its stops are kept, cleaned, and taken off one by one', () => {
  // A trip saved before there were stops reads back, and saves, exactly as it was.
  const saved = { id: 't1', name: '', place: LISBON, start: '2026-11-10', end: '2026-11-16', travel: 'fly', t: 5, set: {}, marks: { 'p:x': { v: 1, t: 6 } }, extras: {} };
  assert.equal(M.canon(M.cleanTrip(saved)), M.canon(saved));
  const raw = { ...M.blankDoc(), trips: { t1: saved } };
  assert.equal(M.canon(M.cleanDoc(JSON.parse(JSON.stringify(raw)))), M.canon(raw));
  let doc = M.putTrip(M.blankDoc(), { id: 't1', place: LISBON, start: '2026-11-10', end: '2026-11-16' });
  assert.equal('stops' in doc.trips.t1, false);
  doc = M.putStop(doc, 't1', { id: 's1', place: PORTO, from: '2026-11-13' });
  doc = M.putStop(doc, 't1', { id: 's2', place: MADRID, from: '2026-11-15' });
  assert.deepEqual(M.stops(doc.trips.t1).map(s => s.place.name), ['Porto', 'Madrid']);
  // Through storage, a backup or Drive: kept, and junk dropped.
  const junk = { bad1: { place: { name: ' ' }, from: '2026-11-12', t: 1 }, bad2: { place: PORTO, from: 'soon', t: 1 }, toString: { place: PORTO, from: '2026-11-12', t: 1 } };
  const back = M.cleanDoc(JSON.parse(M.canon({ ...doc, trips: { t1: { ...doc.trips.t1, stops: { ...doc.trips.t1.stops, ...junk } } } })));
  assert.equal(M.canon(back.trips.t1), M.canon(doc.trips.t1));
  // Taken off, a stop is kept as a deletion, so it goes on every device.
  const off = M.removeStop(doc, 't1', 's1');
  assert.deepEqual(M.stops(off.trips.t1).map(s => s.id), ['s2']);
  for (const m of [M.mergeDocs(off, doc), M.mergeDocs(doc, off)]) assert.deepEqual(M.stops(m.trips.t1).map(s => s.id), ['s2'], 'it stays off after a merge');
  assert.throws(() => M.putStop(doc, 't1', { place: PORTO }), /night you get there/);
  // A deleted trip's stops can't be changed, which would bring the trip back.
  const gone = M.removeTrip(doc, 't1');
  assert.equal(M.removeStop(gone, 't1', 's2'), gone);
  assert.equal(M.putStop(gone, 't1', { place: PORTO, from: '2026-11-12' }), gone);
});

test('a copy of Carry On from before stops can’t take a trip’s stops away', () => {
  // An older copy reads a trip without its stops (its cleanDoc doesn't know them), and saves it that way.
  const older = d => JSON.parse(JSON.stringify(d), (k, v) => (k === 'stops' ? undefined : v));
  let a = M.setPref(starter(), 'home', 'US');
  a = M.putTrip(a, { id: 't1', place: LISBON, start: '2026-11-10', end: '2026-11-16', travel: 'fly' });
  later();
  a = M.putStop(a, 't1', { id: 's1', place: PORTO, from: '2026-11-13' });
  const b = older(a);
  assert.equal(b.trips.t1.stops, undefined);
  const changes = [
    ['saved as it was', d => d],
    ['a tick', d => M.mark(d, 't1', 'p:s-clothes-belt', 1)],
    ['a new name', d => M.putTrip(d, { id: 't1', name: 'Portugal' })],
    ['a later Back', d => M.putTrip(d, { id: 't1', end: '2026-11-17' })],
  ];
  for (const [what, change] of changes) {
    later();
    const b2 = change(b);
    for (const first of [false, true]) {
      for (const m of [M.mergeDocs(a, b2, { first }), M.mergeDocs(b2, a, { first })]) {
        assert.deepEqual(M.stops(m.trips.t1).map(s => s.place.name), ['Porto'], what);
        assert.equal(m.trips.t1.name, b2.trips.t1.name, what);
        assert.equal(m.trips.t1.end, b2.trips.t1.end, what);
        assert.equal(m.trips.t1.marks['p:s-clothes-belt']?.v, b2.trips.t1.marks['p:s-clothes-belt']?.v, what);
        // The older copy merges that in, drops the stops again, and saves: still there.
        assert.deepEqual(M.stops(M.mergeDocs(m, older(m)).trips.t1).map(s => s.place.name), ['Porto'], what);
      }
    }
  }
  // Deleted on the older copy, the trip goes, stops and all.
  later();
  const del = M.removeTrip(b, 't1');
  for (const m of [M.mergeDocs(a, del), M.mergeDocs(del, a)]) assert.ok(M.gone(m.trips.t1));
});

test('a trip’s dates have their own change time: a new name on one phone and new dates on the other both stay, its stops inside them', () => {
  let d = M.setPref(starter(), 'home', 'US');
  d = M.putTrip(d, { id: 't1', place: LISBON, start: '2026-12-10', end: '2026-12-16', travel: 'fly' });
  d = M.putStop(d, 't1', { id: 's1', place: PORTO, from: '2026-12-13' });
  later();
  // One phone moves the trip a week later, its stop with it (as Edit trip does); the other, not synced, renames it.
  const a = M.putStop(M.putTrip(d, { id: 't1', start: '2026-12-17', end: '2026-12-23' }), 't1', { id: 's1', place: PORTO, from: '2026-12-20' });
  later();
  const b = M.putTrip(d, { id: 't1', name: 'Portugal' });
  assert.equal(b.trips.t1.dt, d.trips.t1.t, 'a new name keeps the dates as old as they were');
  assert.equal(a.trips.t1.dt, undefined, 'new dates are as new as the trip, and saved just as before');
  for (const first of [false, true]) {
    for (const m of [M.mergeDocs(a, b, { first }), M.mergeDocs(b, a, { first })]) {
      const t = m.trips.t1;
      assert.deepEqual([t.name, t.start, t.end, t.dt], ['Portugal', '2026-12-17', '2026-12-23', a.trips.t1.t]);
      assert.deepEqual(legs(t).map(l => `${l.place.name} ${l.from}`), ['Lisbon 2026-12-17', 'Porto 2026-12-20'], 'Porto still on it');
      assert.equal(M.canon(M.mergeDocs(m, a)), M.canon(m), 'merging again changes nothing');
      assert.equal(M.canon(M.mergeDocs(b, m)), M.canon(m));
    }
  }
  // Both phones change the dates: the later dates win, the name too.
  later();
  const c = M.putTrip(b, { id: 't1', end: '2026-12-18' });
  for (const m of [M.mergeDocs(a, c), M.mergeDocs(c, a)]) assert.deepEqual([m.trips.t1.name, m.trips.t1.start, m.trips.t1.end, m.trips.t1.dt], ['Portugal', '2026-12-10', '2026-12-18', undefined]);
  // Getting there changed (What this trip calls for) and Undo of a deletion keep the dates as old as they were.
  later();
  assert.equal(M.putTrip(b, { id: 't1', travel: 'train' }).trips.t1.dt, d.trips.t1.t);
  later();
  const del = M.removeTrip(b, 't1');
  later();
  assert.equal(M.restoreTrip(del, 't1').trips.t1.dt, d.trips.t1.t);
  // A copy of Carry On from before this drops the dates' time as it reads a trip; a trip it saves has its dates as new
  // as the trip, as before: renaming it after it saw the move keeps the move, and its rename wins.
  const older = x => JSON.parse(JSON.stringify(x), (k, v) => (k === 'dt' ? undefined : v));
  later();
  const o = older(M.putTrip(older(M.mergeDocs(a, d)), { id: 't1', name: 'Lisbon and Porto' }));
  for (const m of [M.mergeDocs(M.mergeDocs(a, b), o), M.mergeDocs(o, M.mergeDocs(a, b))]) {
    assert.deepEqual([m.trips.t1.name, m.trips.t1.start, m.trips.t1.end], ['Lisbon and Porto', '2026-12-17', '2026-12-23']);
  }
  // Kept only when older than the trip's own change, as a whole number.
  const t = { ...a.trips.t1, t: 50 };
  assert.equal(M.cleanTrip({ ...t, dt: 40 }).dt, 40);
  assert.equal(M.cleanTrip({ ...t, dt: 50 }).dt, undefined, 'the same as t');
  assert.equal(M.cleanTrip({ ...t, dt: 60 }).dt, undefined, 'newer than t');
  assert.equal(M.cleanTrip({ ...t, dt: 'x' }).dt, undefined);
  assert.equal(M.cleanTrip(t).dt, undefined);
});

test('a stop whose first night is outside the trip’s dates is left out, and said', () => {
  let d = M.putTrip(starter(), { id: 't1', place: LISBON, start: '2026-12-10', end: '2026-12-16', travel: 'fly' });
  d = M.putStop(d, 't1', { id: 's1', place: PORTO, from: '2026-12-13' });
  // One phone adds Paris on the 15th while the other makes the trip end on the 14th, before they sync.
  const a = M.putStop(d, 't1', { id: 's2', place: PARIS, from: '2026-12-15' });
  later();
  const b = M.putTrip(d, { id: 't1', end: '2026-12-14' });
  const t = M.mergeDocs(a, b).trips.t1;
  assert.deepEqual(legs(t).map(l => l.place.name), ['Lisbon', 'Porto']);
  assert.deepEqual(outside(t).map(s => s.place.name), ['Paris']);
  assert.deepEqual(outside({ ...t, start: '2026-12-13' }).map(s => s.place.name), ['Porto', 'Paris'], 'on the first day too, in night order');
  assert.deepEqual(outside(M.removeStop(M.mergeDocs(a, b), 't1', 's2').trips.t1), [], 'taken off');
});

test('stops merge one by one, and each one’s newest weather lookup wins', () => {
  const base = M.putTrip(M.blankDoc(), { id: 't1', place: LISBON, start: '2026-11-10', end: '2026-11-20' });
  // Each phone adds a stop before they sync: both stay.
  const a = M.putStop(base, 't1', { id: 'sa', place: PORTO, from: '2026-11-13' });
  const b = M.putStop(base, 't1', { id: 'sb', place: MADRID, from: '2026-11-17' });
  const m = M.mergeDocs(a, b);
  assert.deepEqual(M.stops(m.trips.t1).map(s => s.id).sort(), ['sa', 'sb']);
  assert.equal(M.canon(m), M.canon(M.mergeDocs(b, a)), 'order of merging does not matter');
  assert.equal(M.canon(M.mergeDocs(m, m)), M.canon(m), 'merging again changes nothing');
  const lookup = (place, at, hi) => ({ at, for: placeKey(place), days: range('2026-11-10', '2026-11-20').map(d => day(d, hi, 10)) });
  let x = M.setStopWx(m, 't1', 'sa', lookup(PORTO, 100, 20));
  const y = M.setStopWx(m, 't1', 'sa', lookup(PORTO, 200, 25));
  later();
  x = M.putStop(x, 't1', { id: 'sa', place: PORTO, from: '2026-11-14' }); // its night changed after the other's lookup
  for (const mm of [M.mergeDocs(x, y), M.mergeDocs(y, x)]) {
    assert.equal(mm.trips.t1.stops.sa.from, '2026-11-14', 'the newer change');
    assert.equal(mm.trips.t1.stops.sa.wx.at, 200, 'and the newer lookup');
  }
  // Moved somewhere else, a stop loses its old place's weather on every device.
  later();
  const moved = M.putStop(y, 't1', { id: 'sa', place: PARIS, from: '2026-11-14' });
  for (const mm of [moved, M.mergeDocs(moved, y), M.mergeDocs(y, moved)]) assert.deepEqual(mm.trips.t1.stops.sa.wx.days, []);
  // As it does when the trip's dates change.
  const cleared = M.clearWx(y, 't1', 'sa');
  assert.deepEqual(cleared.trips.t1.stops.sa.wx.days, []);
  assert.ok(cleared.trips.t1.stops.sa.wx.at > 200);
  // A lookup that lands after its stop was taken off doesn't bring it back.
  const off = M.removeStop(y, 't1', 'sa');
  assert.equal(M.setStopWx(off, 't1', 'sa', lookup(PORTO, 300, 30)), off);
});

test('a thing packed last waits with the last things out the door, and its bag counts without it', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = M.putItem(doc, { id: 's-electronics-phone-charger', last: true });
  assert.deepEqual(doc.items['s-electronics-phone-charger'].last, { v: true, t: doc.items['s-electronics-phone-charger'].t });
  doc = trip(doc, { place: { name: 'Denver', cc: 'US' } });
  doc = M.putExtra(doc, 't1', { id: 'e1', name: 'Leftovers for the drive', bag: 's-daybag' });
  doc = M.mark(doc, 't1', 'l:e1', true); // this trip only
  doc = M.mark(doc, 't1', 'l:s-toiletries-toothbrush', true);
  let p = plan(doc, doc.trips.t1);
  assert.deepEqual(p.last.rows.map(r => [r.name, r.goes.name]), [['Toothbrush', 'Toiletries bag'], ['Phone charger', 'Electronics'], ['Leftovers for the drive', 'Day bag']], 'in the order of their bags');
  assert.equal(p.last.bag.name, 'Last thing out the door');
  assert.ok(!names(p, 'Electronics').includes('Phone charger'), 'not in its bag as well');
  assert.ok(!names(p, 'Toiletries bag').includes('Toothbrush'));
  const total = p.total;
  // Everything in the bags packed: what's left is for the morning, the jobs before leaving the house too.
  doc = M.markAll(doc, 't1', p.groups.flatMap(g => g.rows).map(r => r.key), 1);
  p = plan(doc, doc.trips.t1);
  const jobs = p.tasks.flatMap(g => g.rows).length;
  assert.equal(p.morning, 3 + jobs);
  assert.equal(p.total, total, 'they still count towards everything');
  doc = M.mark(doc, 't1', 'p:s-electronics-phone-charger', 1);
  assert.equal(plan(doc, doc.trips.t1).morning, 2 + jobs);
  // Not before the bags are done.
  const unpacked = M.mark(doc, 't1', 'p:s-clothes-belt', 0);
  assert.equal(plan(unpacked, unpacked.trips.t1).morning, 0);
  // With the rest this trip, though My list says last.
  doc = M.mark(doc, 't1', 'l:s-electronics-phone-charger', false);
  p = plan(doc, doc.trips.t1);
  assert.ok(names(p, 'Electronics').includes('Phone charger'));
  assert.deepEqual(p.last.rows.map(r => r.name), ['Toothbrush', 'Leftovers for the drive']);
  // Back to what My list says.
  doc = M.mark(doc, 't1', 'l:s-electronics-phone-charger', null);
  assert.ok(plan(doc, doc.trips.t1).last.rows.some(r => r.name === 'Phone charger'));
  // Coming home, it's back in its bag.
  const back = plan(doc, doc.trips.t1, 'back');
  assert.equal(back.last, null);
  assert.ok(names(back, 'Electronics').includes('Phone charger'));
  assert.equal(back.morning, 0);
  // A longer trip unticks socks packed last as it does any others.
  doc = M.putItem(doc, { id: 's-clothes-socks', last: true });
  doc = M.mark(doc, 't1', 'p:s-clothes-socks', 1);
  assert.ok(grown(doc, M.putTrip(doc, { id: 't1', end: add(T, 6) }), 't1').includes('p:s-clothes-socks'));
});

test('a whole bag packed last comes after the others and counts toward the morning, and an older copy keeps it', () => {
  // A bag saved before reads back, and saves, exactly as it was; junk reads as nothing.
  const saved = { id: 'b1', name: 'Dog bag', icon: '🐶', kind: 'bag', order: 0, when: [], unless: [], note: '', t: 5 };
  assert.equal(M.canon(M.cleanBag(saved)), M.canon(saved));
  for (const junk of ['yes', 1, { v: 'yes' }, null, []]) assert.equal('last' in M.cleanBag({ ...saved, last: junk }), false);
  let doc = M.setPref(starter(), 'home', 'US');
  doc = M.putBag(doc, { id: 'dog', name: 'Dog bag', icon: '🐶', last: true });
  doc = M.putItem(M.putItem(doc, { id: 'bowls', name: 'Food and water bowls', bag: 'dog' }), { id: 'leash', name: 'Leash', bag: 'dog', last: true });
  doc = M.putItem(doc, { id: 's-electronics-phone-charger', last: true });
  assert.deepEqual(doc.bags.dog.last, { v: true, t: doc.bags.dog.t });
  doc = trip(doc, { place: { name: 'Denver', cc: 'US' } });
  let p = plan(doc, doc.trips.t1);
  // After the other bags, marked last, with its own things in it, the leash too; the charger is a last thing as ever.
  assert.deepEqual(p.groups.map(g => [g.bag.name, !!g.last]).at(-1), ['Dog bag', true]);
  assert.ok(p.groups.slice(0, -1).every(g => !g.last));
  assert.deepEqual(names(p, 'Dog bag'), ['Food and water bowls', 'Leash']);
  assert.deepEqual(p.last.rows.map(r => r.name), ['Phone charger']);
  // Every other bag packed: the dog bag, the charger and the house jobs are for the morning.
  doc = M.markAll(doc, 't1', p.groups.filter(g => !g.last).flatMap(g => g.rows).map(r => r.key), 1);
  p = plan(doc, doc.trips.t1);
  const jobs = p.tasks.flatMap(g => g.rows).length;
  assert.equal(p.morning, 2 + 1 + jobs);
  doc = M.mark(doc, 't1', 'p:bowls', 1);
  assert.equal(plan(doc, doc.trips.t1).morning, 1 + 1 + jobs);
  // With the rest this trip, though My list says last: in its place, and not for the morning.
  const rest = M.mark(doc, 't1', 'l:dog', false);
  p = plan(rest, rest.trips.t1);
  assert.equal(p.groups.find(g => g.bag.id === 'dog').last, undefined);
  assert.deepEqual(p.last.rows.map(r => r.name), ['Phone charger', 'Leash'], 'the leash is a last thing again');
  assert.equal(p.morning, 2 + jobs, 'the bowls are packed: the leash, the charger and the jobs are left');
  // Last this trip, though My list doesn't say so.
  const day = M.mark(doc, 't1', 'l:s-daybag', true);
  assert.deepEqual(plan(day, day.trips.t1).groups.filter(g => g.last).map(g => g.bag.name), ['Day bag', 'Dog bag'], 'in My list’s order');
  // Coming home, it's a bag like the others.
  const back = plan(doc, doc.trips.t1, 'back');
  assert.ok(back.groups.every(g => !g.last));
  // A copy of Carry On from before it reads the bag without it, and saves it so: it stays.
  const older = x => JSON.parse(JSON.stringify(x), function (k, v) { return k === 'last' && this.kind ? undefined : v; });
  assert.equal('last' in older(doc).bags.dog, false);
  for (const [what, change] of [['saved as it was', x => x], ['a new name', x => M.putBag(x, { id: 'dog', name: 'Kona’s bag' })]]) {
    later();
    const b = change(older(doc));
    for (const first of [false, true]) {
      for (const m of [M.mergeDocs(doc, b, { first }), M.mergeDocs(b, doc, { first })]) {
        assert.equal(m.bags.dog.last?.v, true, what);
        assert.equal(m.bags.dog.name, b.bags.dog.name, what);
        assert.equal(M.mergeDocs(m, older(m)).bags.dog.last?.v, true, what);
      }
    }
  }
  later();
  const off = M.putBag(doc, { id: 'dog', last: false });
  for (const m of [M.mergeDocs(doc, off), M.mergeDocs(off, doc)]) assert.equal(m.bags.dog.last.v, false);
  assert.equal(M.putBag(doc, { id: 'dog', note: 'x' }).bags.dog.last.v, true, 'changing something else keeps it');
  // It goes with a list: a link, adding, using it instead, and Undo.
  const list = M.listOf(doc);
  assert.equal(list.bags.find(b => b.id === 'dog').last, true);
  assert.equal('last' in list.bags.find(b => b.id === 's-clothes'), false);
  const sent = cleanList(JSON.parse(JSON.stringify(list)));
  assert.equal(sent.bags.find(b => b.id === 'dog').last, true);
  assert.equal(M.bags(M.addList(M.blankDoc(), sent)).find(b => b.name === 'Dog bag').last.v, true);
  later();
  const used = M.replaceList(doc, { ...sent, bags: sent.bags.map(({ last, ...b }) => b) });
  assert.equal(used.bags.dog.last.v, false, 'a list without it, used instead');
  later();
  assert.equal(M.undoReplace(used, doc, used).bags.dog.last.v, true);
});

test('packed last saves, merges, and survives a copy of Carry On from before it', () => {
  // A thing saved before reads back, and saves, exactly as it was; junk reads as nothing.
  const saved = { id: 'i1', name: 'Charger', bag: 'b1', order: 0, when: [], unless: [], qty: 1, per: '', note: '', t: 5 };
  assert.equal(M.canon(M.cleanItem(saved)), M.canon(saved));
  for (const junk of ['yes', 1, { v: 'yes' }, null, []]) assert.equal('last' in M.cleanItem({ ...saved, last: junk }), false);
  assert.deepEqual(M.cleanItem({ ...saved, last: { v: false, t: 9 } }).last, { v: false, t: 9 });
  // A trip's 'l:' marks keep, and junk keys go.
  const tr = M.cleanTrip({ id: 't1', start: T, end: T, marks: { 'l:i1': { v: true, t: 3 }, 'q:i1': { v: true, t: 3 } } });
  assert.deepEqual(Object.keys(tr.marks), ['l:i1']);
  let a = starter();
  a = M.putItem(a, { id: 's-electronics-phone-charger', last: true });
  // An older copy reads things without it, and saves them that way.
  const older = d => JSON.parse(JSON.stringify(d), (k, v) => (k === 'last' ? undefined : v));
  const b = older(a);
  const changes = [
    ['saved as it was', d => d],
    ['a new name', d => M.putItem(d, { id: 's-electronics-phone-charger', name: 'Phone charger and cable' })],
    ['a note', d => M.putItem(d, { id: 's-electronics-phone-charger', note: 'the long cable' })],
  ];
  for (const [what, change] of changes) {
    later();
    const b2 = change(b);
    for (const first of [false, true]) {
      for (const m of [M.mergeDocs(a, b2, { first }), M.mergeDocs(b2, a, { first })]) {
        const x = m.items['s-electronics-phone-charger'];
        assert.equal(x.last?.v, true, what);
        assert.equal(x.name, b2.items['s-electronics-phone-charger'].name, what);
        assert.equal(M.mergeDocs(m, older(m)).items['s-electronics-phone-charger'].last?.v, true, what);
      }
    }
  }
  // Turned off on one phone after it was turned on on the other: off, whichever way they merge.
  later();
  const off = M.putItem(a, { id: 's-electronics-phone-charger', last: false });
  for (const m of [M.mergeDocs(a, off), M.mergeDocs(off, a)]) assert.equal(m.items['s-electronics-phone-charger'].last.v, false);
  assert.equal(M.canon(M.mergeDocs(a, off)), M.canon(M.mergeDocs(off, a)), 'order of merging does not matter');
  // Changing something else keeps it.
  assert.equal(M.putItem(a, { id: 's-electronics-phone-charger', note: 'x' }).items['s-electronics-phone-charger'].last.v, true);
});

test('an older copy keeps what it doesn’t know', () => {
  // A phone with every field added since the first release: the weather's place and when a kept forecast is from,
  // Pack it last on a thing and for one trip, a stop, and a thing bought there.
  let d = trip(starter(), { place: { name: 'Lisbon', country: 'Portugal', cc: 'PT', lat: 38.72, lon: -9.14 } });
  d = M.setWx(d, 't1', { at: 1796000000000, for: '38.72,-9.14', fcAt: 1795990000000, days: [day(T, 20, 12)] });
  d = M.mark(M.mark(d, 't1', 'l:s-electronics-phone-charger', true), 't1', 'x:s-liquids-sunscreen', 'buy');
  d = M.putItem(d, { id: 's-electronics-power-bank', last: true });
  d = M.putStop(d, 't1', { id: 's1', place: { name: 'Porto', country: 'Portugal', cc: 'PT', lat: 41.1, lon: -8.6 }, from: add(T, 2) });
  // And since: every day, Buy it there when…, a whole bag packed last, Laundry there, got it, and 'pack' and a count.
  d = M.putItem(d, { id: 's-clothes-socks', every: true });
  d = M.putItem(d, { id: 's-liquids-toothpaste', buy: ['abroad'] });
  d = M.putBag(d, { id: 's-daybag', last: true });
  d = M.setCond(d, 't1', 'laundry', false);
  d = M.mark(M.mark(d, 't1', 'g:s-liquids-toothpaste', 1), 't1', 'x:s-liquids-shampoo-and-conditioner', 'pack');
  d = M.pack(d, 't1', 's-clothes-underwear', 5);
  // A copy of Carry On from before them reads the Drive file, dropping what it doesn't know as its cleanDoc did (it
  // keeps 'buy' and 'pack', marks it doesn't act on, and Laundry there, a condition nothing names), ticks one thing,
  // and writes the whole file back.
  const old = JSON.parse(M.canon(d));
  for (const x of Object.values(old.items)) { delete x.last; delete x.every; delete x.buy; }
  for (const x of Object.values(old.bags)) delete x.last;
  for (const t of Object.values(old.trips)) {
    delete t.stops; delete t.wx.for; delete t.wx.fcAt;
    for (const k of Object.keys(t.marks)) if (/^[lqg]:/.test(k)) delete t.marks[k];
  }
  later();
  old.trips.t1.marks['p:s-documents-passport'] = { v: 1, t: Date.now() };
  for (const m of [M.mergeDocs(d, old), M.mergeDocs(old, d)]) {
    const t = m.trips.t1;
    assert.deepEqual([t.wx.for, t.wx.fcAt], ['38.72,-9.14', 1795990000000], 'the weather’s place and kept-forecast time');
    assert.equal(t.marks['l:s-electronics-phone-charger'].v, true);
    assert.equal(t.marks['x:s-liquids-sunscreen'].v, 'buy');
    assert.equal(m.items['s-electronics-power-bank'].last.v, true);
    assert.equal(t.stops.s1.place.name, 'Porto');
    assert.equal(m.items['s-clothes-socks'].every.v, true);
    assert.deepEqual(m.items['s-liquids-toothpaste'].buy.v, ['abroad']);
    assert.equal(m.bags['s-daybag'].last.v, true);
    assert.equal(t.set.laundry.v, false);
    assert.deepEqual([t.marks['g:s-liquids-toothpaste'].v, t.marks['x:s-liquids-shampoo-and-conditioner'].v, t.marks['q:s-clothes-underwear'].v], [1, 'pack', 5]);
    assert.equal(t.marks['p:s-documents-passport'].v, 1, 'and the older copy’s tick');
  }
  assert.equal(M.canon(M.mergeDocs(d, old)), M.canon(M.mergeDocs(old, d)), 'the same in either order');
  // A field a later release adds to a thing, which this one would drop: on a tie, the version that has it wins.
  const plus = { ...d, items: { ...d.items, 's-clothes-socks': { ...d.items['s-clothes-socks'], later: 'x' } } };
  for (const m of [M.mergeDocs(d, plus), M.mergeDocs(plus, d)]) assert.equal(m.items['s-clothes-socks'].later, 'x');
});

// ---------- a trip deleted long ago ----------

const DAY = 864e5;
// fn() with the clock that much later.
function daysOn(ms, fn) { const real = Date.now, now = real(); Date.now = () => now + ms; try { return fn(); } finally { Date.now = real; } }
// A trip with something in every part, ticked going and coming home, and a trip that stays.
function fullTrip() {
  let d = M.setPref(starter(), 'home', 'US');
  d = M.putTrip(d, { id: 't1', place: LISBON, start: '2026-11-10', end: '2026-11-16', travel: 'fly', name: 'Portugal' });
  d = M.setCond(d, 't1', 'work', true);
  d = M.mark(M.mark(d, 't1', 'p:s-clothes-belt', 1), 't1', 'r:s-clothes-belt', 1);
  d = M.putExtra(d, 't1', { id: 'e1', name: 'Gift', bag: 's-daybag' });
  d = M.putStop(d, 't1', { id: 's1', place: PORTO, from: '2026-11-13' });
  d = M.setWx(d, 't1', { at: Date.now(), for: placeKey(LISBON), days: [day('2026-11-10', 20, 12)] });
  return M.putTrip(d, { id: 't2', place: LONDON, start: '2026-12-01', end: '2026-12-03', travel: 'train' });
}

test('a trip deleted more than 30 days ago keeps only its name, place and dates, and stays deleted wherever it meets one kept whole', () => {
  const d = fullTrip();
  later();
  const whole = M.removeTrip(d, 't1');
  assert.equal(daysOn(29 * DAY, () => M.slim(whole)), whole, 'kept whole for 30 days, to bring back');
  const cut = daysOn(31 * DAY, () => M.slim(whole)), t = cut.trips.t1;
  assert.deepEqual(Object.keys(t).sort(), ['del', 'end', 'extras', 'id', 'marks', 'name', 'place', 'set', 'start', 't', 'travel']);
  assert.deepEqual([t.name, t.place.name, t.start, t.end, t.travel, t.del], ['Portugal', 'Lisbon', '2026-11-10', '2026-11-16', 'fly', whole.trips.t1.del]);
  assert.deepEqual([t.set, t.marks, t.extras], [{}, {}, {}], 'its occasions, ticks and one-trip things go, and its stop and weather');
  assert.ok(M.gone(t), 'still deleted');
  assert.equal(cut.trips.t2, whole.trips.t2, 'a trip that isn’t deleted stays as it was');
  assert.equal(daysOn(31 * DAY, () => M.slim(cut)), cut, 'twice is once');
  assert.equal(M.canon(M.cleanDoc(JSON.parse(M.canon(cut)))), M.canon(cut), 'it reads back as itself, as any copy reads a trip');
  // Meeting a copy that still has it whole (another phone, a copy of Carry On from before this, a backup), in either
  // order and on a first merge too: still deleted, and cut down again at the next sync.
  for (const first of [false, true]) {
    for (const m of [M.mergeDocs(cut, whole, { first }), M.mergeDocs(whole, cut, { first })]) {
      assert.ok(M.gone(m.trips.t1), `deleted after a ${first ? 'first ' : ''}merge`);
      assert.equal(M.canon(daysOn(31 * DAY, () => M.slim(m))), M.canon(cut));
    }
  }
  // A phone that hadn't heard of the deletion ticks something on it: the trip comes back, with that phone's ticks, as
  // a change made after a deletion always brings it back, and isn't cut down.
  later();
  const unaware = M.mark(d, 't1', 'p:s-clothes-shoes', 1);
  for (const m of [M.mergeDocs(cut, unaware), M.mergeDocs(unaware, cut)]) {
    assert.ok(!M.gone(m.trips.t1), 'back');
    assert.deepEqual([m.trips.t1.marks['p:s-clothes-shoes'].v, m.trips.t1.marks['p:s-clothes-belt'].v, M.stops(m.trips.t1).length], [1, 1, 1], 'with that phone’s ticks and stop');
    assert.equal(daysOn(31 * DAY, () => M.slim(m)), m, 'and not cut down');
  }
  // A trip brought back with Undo, or deleted only on one of its stops, isn't cut down either.
  assert.equal(daysOn(31 * DAY, () => M.slim(M.restoreTrip(whole, 't1'))).trips.t1.marks['p:s-clothes-belt'].v, 1);
  assert.equal(daysOn(31 * DAY, () => M.slim(M.removeStop(d, 't1', 's1'))).trips.t1.marks['p:s-clothes-belt'].v, 1);
});

test('deleted trips cut down keep the list small', () => {
  let d = starter();
  const its = M.items(d).slice(0, 60).map(x => x.id);
  for (let i = 0; i < 30; i++) {
    const id = 'old' + i;
    d = M.putTrip(d, { id, place: LISBON, start: '2026-06-01', end: '2026-06-08', travel: 'fly' });
    d = M.markAll(d, id, its.flatMap(x => ['p:' + x, 'r:' + x]), 1);
    d = M.removeTrip(d, id);
  }
  const before = M.canon(d).length, after = M.canon(daysOn(31 * DAY, () => M.slim(d))).length;
  assert.ok(after < before / 4, `${before} to ${after} characters`);
});

// canon() keeps each object's text with it, which holds only while nothing changes an object once it's made: every
// change, run on a frozen doc, leaves it as it was (a change in place would throw), and the text of what it gives is
// what writing it out afresh gives.
test('no change alters the doc it’s given, so each object’s text can be kept with it', () => {
  const freeze = x => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(freeze); } return x; };
  const afresh = x => (Array.isArray(x) ? '[' + x.map(afresh).join(',') + ']'
    : x && typeof x === 'object' ? '{' + Object.keys(x).sort().filter(k => x[k] !== undefined).map(k => JSON.stringify(k) + ':' + afresh(x[k])).join(',') + '}'
      : JSON.stringify(x ?? null) ?? 'null');
  let d = fullTrip();
  d = M.putItem(d, { id: 's-electronics-power-bank', last: true, every: true, buy: ['abroad'] });
  d = M.putBag(d, { id: 's-electronics', last: true });
  d = M.removeExtra(M.putExtra(d, 't1', { id: 'e2', name: 'Kite', bag: 's-daybag' }), 't1', 'e2');
  d = M.removeTrip(M.removeTag(M.removeBag(M.removeItem(d, 's-daybag-snacks'), 's-leave'), 'gym'), 't2');
  const replaced = M.replaceList(d, starterList());
  freeze(d); freeze(replaced);
  const text = M.canon(d), list = parsePaste('Dog bag:\n- Leash\n- Kibble\nToiletries bag:\n- Floss');
  const changes = {
    putBag: x => M.putBag(x, { id: 's-daybag', name: 'Day pack' }), newBag: x => M.putBag(x, { name: 'Camera bag' }), removeBag: x => M.removeBag(x, 's-toiletries'),
    restoreBag: x => M.restoreBag(x, 's-leave', Object.keys(x.items).filter(k => x.items[k].bag === 's-leave')),
    putItem: x => M.putItem(x, { id: 's-clothes-socks', qty: 2, per: 'day' }), newItem: x => M.putItem(x, { name: 'Kite', bag: 's-daybag', last: true }),
    removeItem: x => M.removeItem(x, 's-clothes-belt'), restoreItem: x => M.restoreItem(x, 's-daybag-snacks'),
    nudgeItem: x => M.nudge(x, 'items', 's-clothes-belt', 1), nudgeBag: x => M.nudge(x, 'bags', 's-clothes', -1),
    putTag: x => M.putTag(x, { id: 'work', name: 'Office' }), removeTag: x => M.removeTag(x, 'work'), restoreTag: x => M.restoreTag(x, 'gym'),
    putTrip: x => M.putTrip(x, { id: 't1', name: 'Lisbon and Porto', end: '2026-11-17' }), removeTrip: x => M.removeTrip(x, 't1'), restoreTrip: x => M.restoreTrip(x, 't2'),
    mark: x => M.mark(x, 't1', 'p:s-clothes-shoes', 1), markAll: x => M.markAll(x, 't1', ['p:s-clothes-shoes', 'x:s-clothes-belt'], 1),
    setCond: x => M.setCond(x, 't1', 'rain', true), putExtra: x => M.putExtra(x, 't1', { name: 'Map', bag: 's-daybag' }), removeExtra: x => M.removeExtra(x, 't1', 'e1'),
    setWx: x => M.setWx(x, 't1', { at: Date.now() + 1, days: [day('2026-11-11', 25, 15)] }), clearWx: x => M.clearWx(x, 't1'), clearStopWx: x => M.clearWx(x, 't1', 's1'),
    putStop: x => M.putStop(x, 't1', { id: 's1', place: LONDON, from: '2026-11-14' }), removeStop: x => M.removeStop(x, 't1', 's1'),
    setStopWx: x => M.setStopWx(x, 't1', 's1', { at: Date.now() + 1, days: [day('2026-11-14', 18, 9)] }), setPref: x => M.setPref(x, 'laundry', 5),
    startWith: x => M.startWith(x, starterList()), addList: x => M.addList(x, list), replaceList: x => M.replaceList(x, list), undoReplace: x => M.undoReplace(x, x, replaced),
    merge: x => M.mergeDocs(x, replaced), mergeFirst: x => M.mergeDocs(replaced, x, { first: true }), mergeAll: x => M.mergeDocs(x, starter(), { first: true, keepAll: true }),
    slim: x => daysOn(31 * DAY, () => M.slim(x)), toList: x => toListDoc(x, 't1', 'e1', { nid: 'i-gift', bag: 's-daybag' }),
    every: x => M.putItem(x, { id: 's-clothes-socks', every: true }), buyWhen: x => M.putItem(x, { id: 's-liquids-toothpaste', buy: ['abroad', 'work'] }),
    lastBag: x => M.putBag(x, { id: 's-daybag', last: true }), wash: x => M.setCond(x, 't1', 'laundry', false), got: x => M.mark(x, 't1', 'g:s-clothes-shoes', 1),
    ahead: x => M.putItem(x, { id: 's-clothes-belt', ahead: 3 }), aheadList: x => M.putBag(x, { id: 's-daybag', ahead: 2 }),
    home: x => M.putBag(x, { id: 's-back', home: true }), homeList: x => M.addList(x, starterHome()),
    theirRules: x => M.addList(x, { bags: [{ id: 'q', name: 'Toiletries bag', kind: 'bag' }], items: [{ id: 'f', name: 'Floss', bag: 'q', unless: ['gym'], note: 'Mint', buy: ['abroad'], per: 'day', every: true }], tags: [] }, { rules: true }),
  };
  for (const [name, change] of Object.entries(changes)) {
    let out;
    assert.doesNotThrow(() => { out = change(d); }, name);
    assert.equal(M.canon(d), text, `${name} left the doc as it was`);
    assert.equal(M.canon(out), afresh(out), `${name}: the text kept is the text afresh`);
  }
});

test('saving after a tick writes out only the trip ticked, not every trip and thing again', () => {
  let d = starter();
  const its = M.items(d).map(x => x.id);
  for (let i = 0; i < 100; i++) {
    const id = 'past' + i;
    d = M.putTrip(d, { id, place: LISBON, start: '2026-06-01', end: '2026-06-08', travel: 'fly' });
    d = M.markAll(d, id, its.flatMap(x => ['p:' + x, 'r:' + x]), 1);
  }
  M.canon(d);
  const ticks = [], afresh = [];
  for (let i = 0; i < 10; i++) {
    let t0 = performance.now();
    d = M.mark(d, 'past5', 'p:' + its[i], i % 2);
    M.canon(d);
    ticks.push(performance.now() - t0);
    const copy = structuredClone(d);
    t0 = performance.now();
    M.canon(copy);
    afresh.push(performance.now() - t0);
  }
  const mid = a => a.sort((x, y) => x - y)[a.length >> 1];
  assert.ok(mid(ticks) < mid(afresh) / 3, `a tick ${mid(ticks).toFixed(1)} ms, the whole list afresh ${mid(afresh).toFixed(1)} ms`);
});

test('deleted lately: trips, bags with what went with them, things and occasions from the last 30 days, newest first', () => {
  let d = fullTrip();
  const lately = x => M.deletedLately(x).map(e => `${e.kind} ${e.x.name || e.x.id}${e.items ? ` (${e.items.map(i => i.name).join(', ')})` : ''}`);
  d = daysOn(-60e3, () => M.removeItem(d, 's-toiletries-floss')); // a minute before its bag went: deleted on its own
  later();
  d = M.removeBag(d, 's-toiletries');
  later();
  d = M.removeItem(d, 's-daybag-snacks');
  later();
  d = M.removeTag(d, 'swim');
  later();
  d = M.removeTrip(d, 't2');
  const its = M.deletedLately(d).find(e => e.kind === 'bag').items.map(i => i.id);
  assert.ok(its.length > 3 && !its.includes('s-toiletries-floss'), 'the bag’s things deleted with it, not before');
  assert.deepEqual(lately(d).map(x => x.replace(/ \(.*\)/, '')), ['trip t2', 'tag Swimming', 'item Snacks', 'bag Toiletries bag']);
  // Brought back: the bag with what went with it; then the Floss deleted before shows, its bag being there.
  const back = M.restoreBag(d, 's-toiletries', its);
  assert.deepEqual(lately(back).slice(-1), ['item Floss']);
  assert.equal(M.items(back, 's-toiletries').length, its.length);
  // An occasion brought back: what comes for it follows it again.
  assert.ok(condInfo(M.restoreTag(d, 'swim'), 'swim'), 'Swimming is back');
  // Not what has a namesake there again, nor what's over 30 days old, nor what a first merge dropped.
  const again = M.putItem(d, { name: 'snacks', bag: 's-daybag' });
  assert.ok(!lately(again).includes('item Snacks'), 'Snacks added back since');
  assert.deepEqual(daysOn(31 * DAY, () => M.deletedLately(d)), [], 'after 30 days, nothing');
  const joined = M.mergeDocs(starter(), M.replaceList(M.blankDoc(), parsePaste('Dog bag:\n- Leash')), { first: true });
  assert.deepEqual(M.deletedLately(joined), [], 'starter things a list of your own took the place of');
  // A held bag (a thing added to it on another phone) is there, so it isn't listed, but its other things are.
  const held = M.mergeDocs(M.removeBag(starter(), 's-clothes'), M.putItem(starter(), { id: 'i-tie', name: 'Tie', bag: 's-clothes' }));
  assert.ok(!lately(held).some(x => x.startsWith('bag')) && lately(held).includes('item Socks'));
});

test('packed last goes with a list: links, adding, using it instead, and Undo', async () => {
  let doc = M.putItem(starter(), { id: 's-electronics-phone-charger', last: true });
  const list = M.listOf(doc);
  assert.equal(list.items.find(x => x.id === 's-electronics-phone-charger').last, true);
  assert.equal('last' in list.items.find(x => x.id === 's-electronics-headphones'), false, 'only where it is');
  const back = await decodeList(await encodeList(list));
  assert.equal(back.items.find(x => x.id === 's-electronics-phone-charger').last, true);
  // Someone else's list with it, added to one without.
  const added = M.addList(M.blankDoc(), back);
  assert.equal(M.items(added).find(x => x.name === 'Phone charger').last.v, true);
  // Used instead, it stays packed last, and using the same list again changes nothing.
  const once = M.replaceList(doc, back);
  assert.equal(once.items['s-electronics-phone-charger'].last.v, true);
  later();
  assert.equal(M.canon(M.replaceList(once, back)), M.canon(once));
  // A list without it, used instead: packed with the rest now, and Undo puts it back, both newer than before.
  later();
  const plain = { ...back, items: back.items.map(({ last, ...x }) => x) };
  const after = M.replaceList(doc, plain);
  assert.equal(after.items['s-electronics-phone-charger'].last.v, false);
  assert.ok(after.items['s-electronics-phone-charger'].last.t > doc.items['s-electronics-phone-charger'].last.t);
  later();
  const undone = M.undoReplace(after, doc, after);
  assert.equal(undone.items['s-electronics-phone-charger'].last.v, true);
  assert.equal(M.mergeDocs(undone, after).items['s-electronics-phone-charger'].last.v, true, 'and it reaches the other phone');
});

test('recent places: the latest trips’ places, each once, stops too, up to four', () => {
  const place = (name, lat, lon) => ({ name, cc: 'US', country: 'United States', lat, lon });
  const lake = place('Lake Placid', 44.28, -73.98), boston = place('Boston', 42.36, -71.06), nyc = place('New York', 40.71, -74.01);
  let doc = starter();
  assert.deepEqual(recentPlaces(doc), [], 'no trips, none');
  doc = M.putTrip(doc, { id: 'a', start: '2025-07-01', end: '2025-07-08', place: lake });
  doc = M.putTrip(doc, { id: 'b', start: '2026-03-02', end: '2026-03-06', place: boston });
  doc = M.putStop(doc, 'b', { place: nyc, from: '2026-03-04' });
  doc = M.putTrip(doc, { id: 'c', start: '2026-07-01', end: '2026-07-08', place: lake });
  doc = M.putTrip(doc, { id: 'd', start: '2026-01-10', end: '2026-01-12', place: { name: 'Grandma’s', cc: '' } });
  doc = M.putTrip(doc, { id: 'e', start: '2026-02-10', end: '2026-02-12' });
  assert.deepEqual(recentPlaces(doc).map(p => p.name), ['Lake Placid', 'Boston', 'New York', 'Grandma’s'], 'the latest first, each once, a place typed in too, a trip with none skipped');
  assert.deepEqual(recentPlaces(doc, 2).map(p => p.name), ['Lake Placid', 'Boston']);
  assert.deepEqual(recentPlaces(M.removeTrip(doc, 'c')).map(p => p.name), ['Boston', 'New York', 'Grandma’s', 'Lake Placid'], 'a deleted trip’s go back to the order of the rest');
  doc = M.putTrip(doc, { id: 'f', start: '2026-05-01', end: '2026-05-03', place: { ...lake, name: 'Lake Placid' } });
  assert.equal(recentPlaces(doc, 9).filter(p => p.name === 'Lake Placid').length, 1, 'the same place on two trips, once');
  assert.deepEqual(recentPlaces(doc)[0], M.cleanPlace(lake), 'the place as saved, ready to pick');
});

test('going again: what was added just for the last trip, each once, in the bag it went in', () => {
  let doc = trip(starter(), {});
  doc = M.putExtra(doc, 't1', { id: 'e1', name: 'Kayak paddles', bag: 's-daybag' });
  doc = M.putExtra(doc, 't1', { id: 'e2', name: 'Birthday present', bag: 's-clothes' });
  doc = M.mark(doc, 't1', 'b:e2', 's-daybag'); // moved to the Day bag on that trip
  doc = M.putExtra(doc, 't1', { id: 'e3', name: 'kayak  paddles', bag: 's-clothes' });
  doc = M.putExtra(doc, 't1', { id: 'e4', name: 'Sunglasses', bag: 's-daybag' }); // on My list already
  doc = M.putExtra(doc, 't1', { id: 'e5', name: 'Gone', bag: 's-daybag' });
  doc = M.removeExtra(doc, 't1', 'e5');
  doc = M.putBag(doc, { id: 'b-boat', name: 'Boat bag' });
  doc = M.putExtra(doc, 't1', { id: 'e6', name: 'Life jacket', bag: 'b-boat' });
  doc = M.removeBag(doc, 'b-boat');
  // Names as My list matches them, whatever the apostrophe or a full stop: an iPhone's curly ’ is a computer's '.
  doc = M.putItem(doc, { id: 'kb', name: 'Kona’s bed', bag: 's-clothes' });
  doc = M.putExtra(doc, 't1', { id: 'e7', name: "Kona's bed", bag: 's-clothes' });
  doc = M.putExtra(doc, 't1', { id: 'e8', name: 'Phone charger.', bag: 's-electronics' });
  doc = M.putExtra(doc, 't1', { id: 'e9', name: 'Kayak paddles.', bag: 's-daybag' });
  assert.deepEqual(lastAdded(doc, doc.trips.t1), [
    { id: 'e1', name: 'Kayak paddles', bag: 's-daybag' },
    { id: 'e2', name: 'Birthday present', bag: 's-daybag' },
    { id: 'e6', name: 'Life jacket', bag: 's-liquids' },
  ], 'each name once, not what’s on My list or taken off, in the bag it went in, or the first bag once its own has gone');
  assert.deepEqual(lastAdded(doc, trip(starter(), {}).trips.t1), [], 'nothing added, nothing to offer');
});

test('a trip’s days, place by place: from the night you get there to the day before the next stop', () => {
  let doc = M.putTrip(M.blankDoc(), { id: 't1', place: LISBON, start: '2026-11-10', end: '2026-11-20' });
  assert.deepEqual(legs(doc.trips.t1).map(l => [l.id, l.place.name, l.from, l.to]), [['', 'Lisbon', '2026-11-10', '2026-11-20']], 'one place: the whole trip');
  doc = M.putStop(doc, 't1', { id: 's2', place: MADRID, from: '2026-11-17' });
  doc = M.putStop(doc, 't1', { id: 's1', place: PORTO, from: '2026-11-13' });
  // Not counted: a night before you leave, the night you're back (you sleep at home), or after it.
  for (const [id, from] of [['x1', '2026-11-10'], ['x2', '2026-11-20'], ['x3', '2026-11-25']]) doc = M.putStop(doc, 't1', { id, place: PARIS, from });
  assert.deepEqual(legs(doc.trips.t1).map(l => [l.id, l.place.name, l.from, l.to]), [
    ['', 'Lisbon', '2026-11-10', '2026-11-12'], ['s1', 'Porto', '2026-11-13', '2026-11-16'], ['s2', 'Madrid', '2026-11-17', '2026-11-20']]);
  // Two stops on one night (one added on each phone): the newer counts.
  later();
  doc = M.putStop(doc, 't1', { id: 'x4', place: PARIS, from: '2026-11-13' });
  assert.deepEqual(legs(doc.trips.t1).map(l => l.place.name), ['Lisbon', 'Paris', 'Madrid']);
  // Each place's weather counts for its own days only.
  const wx = (place, hi) => ({ at: 1, for: placeKey(place), days: range('2026-11-10', '2026-11-20').map(d => day(d, hi, 10)) });
  doc = M.setWx(doc, 't1', wx(LISBON, 20));
  doc = M.setStopWx(doc, 't1', 'x4', wx(PARIS, 21));
  doc = M.setStopWx(doc, 't1', 's2', wx(MADRID, 22));
  assert.deepEqual(legDays(doc.trips.t1).flatMap(l => l.days.map(d => d.hi)), [20, 20, 20, 21, 21, 21, 21, 22, 22, 22, 22]);
});

test('a trip with stops calls for what any of its places does, and says where', () => {
  const us = M.setPref(starter(), 'home', 'US');
  const fc = (d, hi, lo, extra = {}) => day(d, hi, lo, { pop: 10, uv: 3, code: 2, ...extra });
  const typ = (d, hi, lo, extra = {}) => ({ d, typ: 1, hi, lo, mm: 0, wet: 0.1, sn: 0, rad: 10, ...extra });
  const lookup = (place, f) => ({ at: 1, for: placeKey(place), days: range('2026-11-02', '2026-11-08').map(f) });
  const twoStops = (doc, a, b, night, wa, wb) => {
    let d = M.putTrip(doc, { id: 't1', place: a, start: '2026-11-02', end: '2026-11-08', travel: 'fly', ...(wa ? { wx: lookup(a, wa) } : {}) });
    d = M.putStop(d, 't1', { id: 's1', place: b, from: night });
    return wb ? M.setStopWx(d, 't1', 's1', lookup(b, wb)) : d;
  };
  // London, cool with rain on Tuesday, then Paris, hot. In London on Paris's hot days it's mild, and in Paris on
  // London's rainy day it's dry: only each place's own days count.
  let doc = twoStops(us, LONDON, PARIS, '2026-11-05', d => fc(d, d >= '2026-11-05' ? 30 : 15, 9, d === '2026-11-03' ? { pop: 80, mm: 6 } : {}), d => fc(d, d >= '2026-11-05' ? 31 : 18, 16, d === '2026-11-07' ? { uv: 7 } : {}));
  let p = plan(doc, doc.trips.t1), c = p.cond;
  assert.equal(c.why.abroad, 'United Kingdom and France');
  assert.equal(c.on.plug, true);
  assert.equal(c.why.plug, 'United Kingdom: Type G, 230\u00a0V; France: Type C/E, 230\u00a0V · check anything that heats up', 'each country whose sockets differ, by name');
  assert.equal(c.why.hot, 'Highs up to 88° in Paris');
  assert.equal(c.why.cool, 'Lows down to 48° in London');
  assert.equal(c.why.rain, 'Rain likely Tue in London');
  assert.equal(c.why.sun, 'UV up to 7 in Paris');
  for (const n of ['Passport', 'Plug adapter', 'Swimsuit', 'Umbrella', 'Light jacket', 'Sunscreen']) assert.ok(allNames(p).includes(n), n);
  assert.ok(!allNames(p).includes('Warm coat'));
  // From the UK, only France needs an adapter, and it says France.
  doc = twoStops(M.setPref(starter(), 'home', 'GB'), LONDON, PARIS, '2026-11-05');
  c = conditions(doc, doc.trips.t1);
  assert.equal(c.why.abroad, 'France');
  assert.equal(c.why.plug, 'France: Type C/E, 230\u00a0V');
  // Two places in one country: no names, as a trip with one place has it.
  doc = twoStops(us, LISBON, PORTO, '2026-11-05');
  c = conditions(doc, doc.trips.t1);
  assert.equal(c.why.abroad, 'Portugal');
  assert.equal(c.why.plug, 'Type C/F, 230\u00a0V · check anything that heats up');
  // From Germany, the plugs fit in both.
  doc = twoStops(M.setPref(starter(), 'home', 'DE'), LISBON, PARIS, '2026-11-05');
  c = conditions(doc, doc.trips.t1);
  assert.equal(c.on.plug, false);
  assert.equal(c.no.plug, 'Your plugs fit in Portugal and France');
  // Cold from one place's highs, and typical rain in one place, though the trip's days together are neither.
  doc = twoStops(us, LISBON, PORTO, '2026-11-07', d => typ(d, 24, 14), d => typ(d, 8, 5, { wet: 0.5 }));
  c = conditions(doc, doc.trips.t1);
  assert.equal(c.weather.meanHi > 10, true);
  assert.equal(c.on.cold, true);
  assert.equal(c.why.cold, 'Highs around 46° in Porto');
  assert.equal(c.on.rain, true);
  assert.equal(c.why.rain, 'Rain in Porto on about 5 days in 10 this time of year');
  assert.equal(c.on.cool, false, 'cold instead');
  // A stop typed in without a lookup: abroad still shows from the other place, but at home it's unknown.
  doc = twoStops(us, LISBON, { name: 'The cabin' }, '2026-11-05');
  assert.equal(conditions(doc, doc.trips.t1).on.abroad, true);
  doc = twoStops(us, { name: 'Chicago', cc: 'US', country: 'United States', lat: 41.85, lon: -87.65 }, { name: 'The cabin' }, '2026-11-05');
  assert.equal(conditions(doc, doc.trips.t1).auto.abroad, undefined);
});

test('a first merge keeps everything, but untouched starter things give way to a real list', () => {
  // Phone A brought its own list in and deleted nothing; phone B started from the starter list.
  const pasted = parsePaste('Electronics:\n- Phone charger\n- Headphones\nToiletries:\n- Toothbrush');
  const a = M.replaceList(M.blankDoc(), pasted);
  const b = starter();
  const m = M.mergeDocs(b, a, { first: true });
  const live = M.items(m).map(x => x.name).sort();
  assert.deepEqual(live, ['Headphones', 'Phone charger', 'Toothbrush']);
  // A third phone on the starter list joining later gets the real list too, and nothing comes back.
  const c = M.mergeDocs(starter(), m, { first: true });
  assert.deepEqual(M.items(c).map(x => x.name).sort(), live);
  assert.deepEqual(M.items(M.mergeDocs(m, c)).map(x => x.name).sort(), live);
  // A starter list on both sides stays.
  const both = M.mergeDocs(starter(), starter(), { first: true });
  assert.equal(M.items(both).length, M.items(starter()).length);
});

test('a starter bag with a thing of your own in it stays when the phone joins a Drive with another list', () => {
  const drive = M.replaceList(M.blankDoc(), parsePaste('Electronics:\n- Phone charger\n- Headphones\nClothes:\n- Socks\n- Hat'));
  const phone = M.putItem(starter(), { id: 'i-pill', name: 'Grandma’s pill box', bag: 's-toiletries' });
  for (const [local, remote] of [[phone, drive], [drive, phone]]) {
    const m = M.mergeDocs(local, remote, { first: true });
    assert.deepEqual(M.items(m, 's-toiletries').map(x => x.name), ['Grandma’s pill box'], 'the starter things in it still go');
    assert.deepEqual(M.bags(m).map(b => b.name).sort(), ['Clothes', 'Electronics', 'Toiletries bag']);
    assert.ok(M.items(m).every(x => m.bags[x.bag] && !M.gone(m.bags[x.bag])), 'every thing is in a bag that shows');
    assert.equal(M.canon(M.mergeDocs(m, remote)), M.canon(m), 'the next sync changes nothing');
  }
});

test('a thing added on one phone to a bag the other deleted brings the bag back, with only that thing', () => {
  const a0 = starter(), b0 = M.mergeDocs(M.blankDoc(), a0, { first: true });
  later();
  const a = M.removeBag(a0, 's-toiletries'); // phone A deletes the Toiletries bag, and everything in it
  later();
  const b = M.putItem(b0, { id: 'i-retainer', name: 'Retainer', bag: 's-toiletries' }); // phone B, not synced yet
  const ab = M.mergeDocs(a, b), ba = M.mergeDocs(b, a);
  assert.equal(M.canon(ab), M.canon(ba), 'order of merging does not matter');
  assert.equal(M.canon(M.mergeDocs(ab, ab)), M.canon(ab), 'merging again changes nothing');
  assert.equal(M.canon(M.mergeDocs(ab, a)), M.canon(ab));
  assert.ok(M.bags(ab).some(x => x.id === 's-toiletries'), 'the bag is back');
  assert.deepEqual(M.items(ab, 's-toiletries').map(x => x.name), ['Retainer'], 'its other things stay deleted');
  assert.ok(M.items(ab).every(x => M.bags(ab).some(bag => bag.id === x.bag)), 'every thing is in a bag that shows');
  const d = trip(ab, {});
  assert.ok(allNames(plan(d, d.trips.t1)).includes('Retainer'));
  assert.deepEqual(M.listOf(ab).bags.filter(x => x.id === 's-toiletries').length, 1, 'and in a link or a backup');
  // It goes again with that thing.
  later();
  assert.ok(!M.bags(M.removeItem(ab, 'i-retainer')).some(x => x.id === 's-toiletries'));
  // Changed, moved or deleted from My list like any bag; deleted, Undo brings it back with the thing.
  const renamed = M.putBag(ab, { id: 's-toiletries', name: 'Wash bag' });
  assert.equal(M.bags(renamed).find(x => x.id === 's-toiletries').name, 'Wash bag');
  assert.equal(M.bags(renamed).find(x => x.id === 's-toiletries').icon, '🪥', 'keeping what it had');
  assert.ok(M.bags(M.removeItem(renamed, 'i-retainer')).some(x => x.id === 's-toiletries'), 'changed, it stays');
  const up = M.nudge(ab, 'bags', 's-toiletries', -1);
  assert.equal(M.bags(up).findIndex(x => x.id === 's-toiletries'), M.bags(ab).findIndex(x => x.id === 's-toiletries') - 1);
  later();
  const removed = M.removeBag(ab, 's-toiletries');
  assert.ok(!M.bags(removed).some(x => x.id === 's-toiletries') && M.gone(removed.items['i-retainer']));
  later();
  const undone = M.restoreBag(removed, 's-toiletries', ['i-retainer']);
  assert.deepEqual(M.items(undone, 's-toiletries').map(x => x.name), ['Retainer']);
  // A thing added to the bag before the deletion, on a phone the deletion hadn't reached yet: the phone that deleted
  // the bag never had it, so the bag comes back with it too, holding only that.
  const c = M.putItem(b0, { id: 'i-old', name: 'Old comb', bag: 's-toiletries' });
  later();
  const del = M.removeBag(a0, 's-toiletries');
  const back = M.mergeDocs(del, c);
  assert.equal(M.canon(back), M.canon(M.mergeDocs(c, del)), 'order of merging does not matter');
  assert.deepEqual(M.items(back, 's-toiletries').map(x => x.name), ['Old comb']);
  assert.ok(Object.values(back.items).filter(x => x.bag === 's-toiletries' && x.id !== 'i-old').every(M.gone), 'nothing the other phone deleted comes back');
  const packed = M.mark(trip(back, {}), 't1', 'p:i-old', 1);
  assert.deepEqual(plan(packed, packed.trips.t1, 'back').groups.flatMap(g => g.rows.map(r => [g.bag.name, r.name])), [['Toiletries bag', 'Old comb']], 'coming home, in its own bag');
  // A copy saved before this, where it was out of sight, shows it: the copy is the same, only how it's read changed.
  const saved = M.cleanDoc(JSON.parse(JSON.stringify(back)));
  assert.deepEqual(M.items(saved, 's-toiletries').map(x => x.name), ['Old comb']);
  assert.ok(M.gone(saved.bags['s-toiletries']), 'the bag is still deleted in the copy, so merges come out as before');
  // An untouched starter thing doesn't hold a bag. A first merge from before starter bags and their things went
  // together left them in no bag (the bag deleted, at 1): they stay out of sight. Replacing the list and Undo leave
  // them so.
  let left = M.mergeDocs(M.blankDoc(), starter(), { first: true });
  left = { ...left, bags: { ...left.bags, 's-toiletries': { ...left.bags['s-toiletries'], del: 1 } } };
  assert.ok(!M.bags(left).some(x => x.id === 's-toiletries') && !M.items(left).some(x => x.bag === 's-toiletries'));
  assert.ok(Object.values(left.items).some(x => x.bag === 's-toiletries' && !M.gone(x)));
  // Packed for a trip, such a thing still comes home, like anything deleted after it was packed.
  const comb = Object.values(left.items).find(x => x.bag === 's-toiletries');
  const went = M.mark(trip(left, {}), 't1', 'p:' + comb.id, 1);
  const home = plan(went, went.trips.t1, 'back');
  assert.deepEqual(home.groups.flatMap(g => g.rows.map(r => [g.bag.name, r.name, r.deleted])).filter(r => r[1] === comb.name), [['Not in a bag', comb.name, true]]);
  // (Also when the list coming in has it, in a bag of the same name that's here under another id.)
  const wash = M.putBag(left, { id: 'b-wash', name: 'Toiletries bag' });
  for (const [doc, list] of [[left, M.listOf(starter())], [wash, { bags: [{ id: 's-toiletries', name: 'Toiletries bag' }], items: [{ id: comb.id, name: comb.name, bag: 's-toiletries' }] }]]) {
    later();
    const swapped = M.replaceList(doc, list);
    later();
    assert.deepEqual(M.listOf(M.undoReplace(swapped, doc, swapped)), M.listOf(doc));
  }
});

test('a thing added on a phone before it turns Drive on keeps its bag, though another phone deleted the bag since', () => {
  // A tablet, not on Drive yet, adds a Retainer to the Toiletries bag. Later a phone on Drive deletes that bag. The
  // tablet then turns Drive on: the bag is back on both, holding only the Retainer, which the phone never had.
  const tablet = M.putItem(starter(), { id: 'i-retainer', name: 'Retainer', bag: 's-toiletries' });
  later();
  const drive = M.removeBag(starter(), 's-toiletries');
  const m = M.mergeDocs(tablet, drive, { first: true });
  assert.equal(M.canon(m), M.canon(M.mergeDocs(drive, tablet, { first: true })), 'either way round');
  assert.deepEqual(M.items(m, 's-toiletries').map(x => x.name), ['Retainer']);
  assert.ok(M.items(m).every(x => M.bags(m).some(b => b.id === x.bag)), 'every thing is in a bag that shows');
  assert.equal(M.items(m).length, M.items(drive).length + 1, 'the starter things the phone deleted stay deleted');
  assert.equal(M.canon(M.mergeDocs(m, drive)), M.canon(m), 'the next sync changes nothing');
  assert.equal(M.canon(M.mergeDocs(drive, m)), M.canon(m));
});

test('a first merge drops starter bags and their things together, so no thing is left in no bag', () => {
  // A phone with one bag of its own and nothing in it yet joins a Drive that has the untouched starter list.
  const phone = M.putBag(M.blankDoc(), { id: 'b-camera', name: 'Camera bag' });
  for (const [local, remote] of [[phone, starter()], [starter(), phone]]) {
    const m = M.mergeDocs(local, remote, { first: true });
    assert.deepEqual(M.bags(m).map(x => x.name), ['Camera bag']);
    assert.deepEqual(M.items(m), [], 'the starter things go with their bags');
    assert.equal(M.canon(M.mergeDocs(m, remote)), M.canon(m), 'the next sync changes nothing');
  }
});

test('starting again from the starter list after deleting every bag sticks at the next sync', () => {
  let doc = trip(starter(), {});
  doc = M.putItem(doc, { id: 'i-mine', name: 'My own thing', bag: 's-daybag' });
  for (const b of M.bags(doc)) doc = M.removeBag(doc, b.id);
  const synced = doc; // what Drive and the other phones have
  later();
  const again = M.startWith(doc, starterList());
  assert.equal(M.bags(again).length, M.bags(starter()).length);
  for (const m of [M.mergeDocs(again, synced), M.mergeDocs(synced, again)]) {
    assert.equal(M.bags(m).length, M.bags(starter()).length, 'the bags stay');
    assert.equal(M.items(m).length, M.items(starter()).length, 'and the starter things, but not my own thing');
  }
  // A phone that never had a list still starts untouched, so it gives way to a list in Drive.
  assert.ok(M.items(starter()).every(x => x.t === 0));
});

test('turning Drive on: what another device deleted stays deleted, even where this phone changed it earlier', () => {
  // This phone, not on Drive yet, changes a thing, renames a bag and ticks a trip. Afterwards another device deletes
  // all three and saves to Drive. Deleted on one means deleted on all.
  const base = trip(M.replaceList(M.blankDoc(), starterList()), {});
  let phone = M.putItem(base, { id: 's-daybag-snacks', note: 'Trail mix' });
  phone = M.putBag(phone, { id: 's-toiletries', name: 'Wash bag' });
  phone = M.mark(phone, 't1', 'p:s-clothes-belt', 1);
  later();
  const drive = M.removeTrip(M.removeBag(M.removeItem(base, 's-daybag-snacks'), 's-toiletries'), 't1');
  // Either way round: Drive's deletion reaching this phone, or this phone's reaching Drive.
  for (const [local, remote] of [[phone, drive], [drive, phone]]) {
    const m = M.mergeDocs(local, remote, { first: true });
    assert.ok(M.gone(m.items['s-daybag-snacks']), 'the thing stays deleted');
    assert.ok(!M.bags(m).some(b => b.id === 's-toiletries'), 'so does the bag');
    assert.ok(!M.items(m).some(x => x.bag === 's-toiletries'), 'with its things');
    assert.ok(M.gone(m.trips.t1), 'and the trip');
    assert.equal(M.canon(M.mergeDocs(m, remote)), M.canon(m), 'the next sync changes nothing');
  }
  // A change made after the deletion brings it back, as at every sync.
  later();
  const after = M.putItem(phone, { id: 's-daybag-snacks', note: 'Trail mix and fruit' });
  for (const m of [M.mergeDocs(after, drive, { first: true }), M.mergeDocs(drive, after, { first: true })]) {
    assert.equal(M.items(m).find(x => x.id === 's-daybag-snacks')?.note, 'Trail mix and fruit');
  }
  // Restoring a backup (keepAll) is the exception: nothing counts as removed.
  for (const m of [M.mergeDocs(drive, phone, { first: true, keepAll: true }), M.mergeDocs(phone, drive, { first: true, keepAll: true })]) {
    assert.equal(M.items(m).find(x => x.id === 's-daybag-snacks')?.note, 'Trail mix');
    assert.equal(M.bags(m).find(b => b.id === 's-toiletries')?.name, 'Wash bag');
    assert.ok(!M.gone(m.trips.t1));
  }
});

test('the same thing made on two devices becomes one on a first merge', () => {
  let a = M.putBag(M.blankDoc(), { id: 'b1', name: 'Gym bag' });
  a = M.putItem(a, { id: 'i1', name: 'Towel', bag: 'b1' });
  let b = M.putBag(M.blankDoc(), { id: 'b2', name: 'gym bag' });
  b = M.putItem(b, { id: 'i2', name: 'towel', bag: 'b2' });
  b = M.putItem(b, { id: 'i3', name: 'Lock', bag: 'b2' });
  const m = M.mergeDocs(a, b, { first: true });
  assert.equal(M.bags(m).length, 1);
  assert.deepEqual(M.items(m).map(x => x.name.toLowerCase()).sort(), ['lock', 'towel']);
});

// Waits for the clock to move on, so a change made next is newer than the one before.
const later = () => { const t = Date.now(); while (Date.now() <= t); };
const changedIds = (was, now) => ['bags', 'items'].flatMap(c => Object.keys(now[c]).filter(id => M.canon(was[c][id]) !== M.canon(now[c][id])));

test('moving a list or a thing up or down changes only what moved, so it can’t bring back a deletion', () => {
  const base = starter();
  // One phone deletes Leaving the house; another, not synced yet, taps Move up on Leaving the hotel.
  const a = M.removeBag(base, 's-leave');
  later();
  const b = M.nudge(base, 'bags', 's-back', -1);
  assert.equal(b, base, 'the only hotel list has nowhere to go');
  assert.ok(M.gone(M.mergeDocs(a, b).bags['s-leave']), 'Leaving the house stays deleted');
  // Moving a bag past one deleted elsewhere doesn't bring that one back either.
  const c = M.removeBag(base, 's-toiletries');
  later();
  const d = M.nudge(base, 'bags', 's-electronics', -1);
  assert.deepEqual(changedIds(base, d), ['s-electronics']);
  assert.deepEqual(M.bags(d).slice(0, 3).map(x => x.id), ['s-liquids', 's-electronics', 's-toiletries']);
  const m = M.mergeDocs(c, d);
  assert.ok(M.gone(m.bags['s-toiletries']));
  assert.deepEqual(M.bags(m).slice(0, 2).map(x => x.id), ['s-liquids', 's-electronics']);
  // Inside a bag: one thing changes, and it lands one place up.
  const e = M.nudge(base, 'items', 's-toiletries-razor', -1);
  assert.deepEqual(changedIds(base, e), ['s-toiletries-razor']);
  assert.deepEqual(M.items(e, 's-toiletries').slice(0, 4).map(x => x.name), ['Toothbrush', 'Razor', 'Floss', 'Hairbrush or comb']);
  // To the top and back down.
  let f = M.nudge(M.nudge(e, 'items', 's-toiletries-razor', -1), 'items', 's-toiletries-razor', 1);
  assert.deepEqual(M.items(f, 's-toiletries').slice(0, 3).map(x => x.name), ['Toothbrush', 'Razor', 'Floss']);
  assert.equal(M.nudge(f, 'items', 's-toiletries-pain-reliever', 1), f, 'the last one stays last');
});

test('moving things whose places tie', () => {
  // Two phones each added something to the end of a bag at once: both have the same place.
  let doc = M.putBag(M.blankDoc(), { id: 'b1', name: 'Day bag' });
  for (const [id, name, order] of [['i1', 'Water', 0], ['i2', 'Snacks', 1], ['i3', 'Kindle', 1], ['i4', 'Hat', 1], ['i5', 'Map', 2]]) doc = M.putItem(doc, { id, name, bag: 'b1', order });
  const ids = d => M.items(d, 'b1').map(x => x.id);
  assert.deepEqual(ids(doc), ['i1', 'i4', 'i3', 'i2', 'i5'], 'tied places sort by name');
  for (const [id, dir] of [['i3', -1], ['i3', 1], ['i4', -1], ['i2', 1], ['i4', 1], ['i5', -1]]) {
    const want = ids(doc), i = want.indexOf(id);
    [want[i], want[i + dir]] = [want[i + dir], want[i]];
    doc = M.nudge(doc, 'items', id, dir);
    assert.deepEqual(ids(doc), want, `${id} ${dir < 0 ? 'up' : 'down'}`);
  }
});

test('a first merge that makes two of a thing into one keeps its ticks, skips, moves and one-trip things', () => {
  // This phone and the Drive copy each have their own Kindle, Hat and Gym bag, made separately.
  const own = (doc, s) => {
    doc = M.putBag(doc, { id: 'gym' + s, name: 'Gym bag' });
    doc = M.putItem(doc, { id: 'towel' + s, name: 'Towel', bag: 'gym' + s });
    doc = M.putItem(doc, { id: 'kindle' + s, name: 'Kindle', bag: 's-daybag' });
    return M.putItem(doc, { id: 'hat' + s, name: 'Hat', bag: 's-clothes' });
  };
  let phone = trip(own(starter(), 'A'), {});
  phone = M.mark(phone, 't1', 'p:kindleA', 1);
  phone = M.mark(phone, 't1', 'x:hatA', 'skip');
  phone = M.mark(phone, 't1', 'b:s-daybag-sunglasses', 'gymA');
  phone = M.putExtra(phone, 't1', { id: 'e1', name: 'Gift', bag: 'gymA' });
  phone = M.putTrip(phone, { id: 't2', start: T, end: add(T, 2), travel: 'drive' });
  phone = M.mark(phone, 't2', 'x:gymA', 'skip');
  const drive = own(starter(), 'B');
  for (const [local, remote, ids] of [[phone, drive, 'B'], [drive, phone, 'A']]) {
    const m = M.mergeDocs(local, remote, { first: true });
    assert.deepEqual(M.items(m).filter(x => ['Kindle', 'Hat', 'Towel'].includes(x.name)).map(x => x.id).sort(), ['hat', 'kindle', 'towel'].map(x => x + ids));
    const p = plan(m, m.trips.t1), rowOf = n => p.groups.flatMap(g => g.rows).find(r => r.name === n);
    assert.equal(rowOf('Kindle').done, true, 'still ticked');
    assert.ok(p.left.some(l => l.item.name === 'Hat' && l.skipped), 'still left off');
    assert.deepEqual(names(p, 'Gym bag').sort(), ['Gift', 'Sunglasses', 'Towel'], 'moved and added to the one Gym bag');
    assert.deepEqual(plan(m, m.trips.t2).leftBags.filter(l => l.skipped).map(l => l.bag.name), ['Gym bag']);
    assert.equal(M.canon(M.mergeDocs(m, remote)), M.canon(m), 'the next sync changes nothing');
  }
  // Two marks on one key: the newer stays.
  let both = M.mark(phone, 't1', 'p:kindleB', 0);
  later();
  both = M.mark(both, 't1', 'p:kindleA', 1);
  assert.equal(M.mergeDocs(both, drive, { first: true }).trips.t1.marks['p:kindleB'].v, 1);
});

const norm = s => s.trim().toLowerCase();
test('an occasion made on both phones is one after a first merge, and what comes for it follows', () => {
  let a = M.putTag(starter(), { id: 'oA', name: 'Wedding', icon: '💍' });
  a = M.putItem(a, { id: 'i-suit', name: 'Suit', bag: 's-clothes', when: ['oA', 'dressy'] });
  a = M.putItem(a, { id: 'i-jeans', name: 'Jeans', bag: 's-clothes', unless: ['oA'] });
  a = M.putBag(a, { id: 'b-gift', name: 'Gift bag', when: ['oA'] });
  a = M.putItem(a, { id: 'i-card', name: 'Card', bag: 'b-gift' });
  a = trip(a, {});
  a = M.setCond(a, 't1', 'oA', true);
  let b = M.putTag(starter(), { id: 'oB', name: 'wedding ', icon: '💒' });
  b = M.putItem(b, { id: 'i-dress', name: 'Dress', bag: 's-clothes', when: ['oB'] });
  for (const [local, remote, id] of [[a, b, 'oB'], [b, a, 'oA']]) {
    const m = M.mergeDocs(local, remote, { first: true });
    assert.deepEqual(M.tags(m).filter(g => norm(g.name) === 'wedding').map(g => g.id), [id], 'one Wedding, with the other side’s id');
    assert.deepEqual(m.items['i-suit'].when, [id, 'dressy'].sort());
    assert.deepEqual(m.items['i-jeans'].unless, [id]);
    assert.deepEqual(m.items['i-dress'].when, [id]);
    assert.deepEqual(m.bags['b-gift'].when, [id]);
    assert.equal(m.trips.t1.set[id].v, true, 'the trip still has it picked');
    const p = plan(m, m.trips.t1);
    for (const n of ['Suit', 'Dress', 'Card']) assert.ok(allNames(p).includes(n), n);
    assert.ok(!allNames(p).includes('Jeans'));
    assert.equal(M.canon(M.mergeDocs(m, remote)), M.canon(m), 'the next sync changes nothing');
  }
});

test('two Drive files made at once fold into one, keeping the ids other devices hold', () => {
  // Each phone made its own file. The first file's phone has a Kindle; the second's has one too, ticked on a trip.
  const main = M.putItem(starter(), { id: 'kindleA', name: 'Kindle', bag: 's-daybag' });
  let extra = trip(M.putItem(starter(), { id: 'kindleB', name: 'Kindle', bag: 's-daybag' }), {});
  extra = M.mark(extra, 't1', 'p:kindleB', 1);
  const folded = M.mergeDocs(extra, main, { first: true }); // as sync.js folds the second file into the first
  for (const [who, m] of [['the first file’s phone', M.mergeDocs(main, folded)], ['the second’s', M.mergeDocs(extra, folded, { first: true })]]) {
    assert.deepEqual(M.items(m).filter(x => x.name === 'Kindle').map(x => x.id), ['kindleA'], `one Kindle on ${who}`);
    assert.equal(plan(m, m.trips.t1).groups.flatMap(g => g.rows).find(r => r.name === 'Kindle').done, true, `ticked on ${who}`);
  }
});

test('a backup brings back starter things deleted since it was saved, and says what came back', () => {
  const none = { things: 0, jobs: 0, bags: 0, lists: 0, occasions: 0, trips: 0 };
  store.erase();
  store.apply(() => trip(M.putItem(starter(), { id: 'i-mine', name: 'My own thing', bag: 's-daybag' }), {}));
  const backup = store.backup();
  later();
  store.apply(d => M.removeTrip(M.removeItem(M.removeItem(M.removeBag(d, 's-leave'), 's-clothes-socks'), 'i-mine'), 't1'));
  const deleted = store.doc;
  assert.deepEqual(store.restoreBackup(backup), { ...none, things: 2, jobs: 6, lists: 1, trips: 1 });
  for (const d of [store.doc, M.mergeDocs(store.doc, deleted)]) {
    assert.ok(!M.gone(d.bags['s-leave']) && !M.gone(d.trips.t1));
    assert.equal(M.items(d, 's-leave').length, 6, 'with its jobs');
    assert.ok(!M.gone(d.items['s-clothes-socks']) && !M.gone(d.items['i-mine']));
  }
  assert.deepEqual(store.restoreBackup(backup), none, 'nothing new the second time');
  // A starter list this phone never had still gives way to its own list.
  store.erase();
  store.apply(() => M.replaceList(M.blankDoc(), parsePaste('Electronics:\n- Phone charger')));
  assert.deepEqual(store.restoreBackup(JSON.stringify(starter())), none);
  assert.deepEqual(M.bags(store.doc).map(b => b.name), ['Electronics']);
  // A backup from another browser with its own Kindle, ticked on a trip there: it becomes this device's Kindle,
  // so the next sync with Drive, which holds this device's ids, doesn't make two.
  store.erase();
  store.apply(() => M.putItem(starter(), { id: 'kindleA', name: 'Kindle', bag: 's-daybag' }));
  const drive = store.doc;
  const other = M.mark(trip(M.putItem(starter(), { id: 'kindleB', name: 'Kindle', bag: 's-daybag' }), {}), 't1', 'p:kindleB', 1);
  assert.deepEqual(store.restoreBackup(JSON.stringify(other)), { ...none, trips: 1 });
  const synced = M.mergeDocs(store.doc, drive);
  assert.deepEqual(M.items(synced).filter(x => x.name === 'Kindle').map(x => x.id), ['kindleA']);
  assert.equal(synced.trips.t1.marks['p:kindleA'].v, 1);
  // A backup from a phone where something was deleted after this device changed it: restoring it takes nothing away
  // here. (Turning Drive on with that phone's copy would.)
  store.erase();
  store.apply(() => M.putItem(starter(), { id: 's-daybag-snacks', note: 'Trail mix' }));
  const here = store.doc;
  later();
  assert.deepEqual(store.restoreBackup(JSON.stringify(M.removeItem(here, 's-daybag-snacks'))), none);
  assert.equal(M.items(store.doc).find(x => x.id === 's-daybag-snacks')?.note, 'Trail mix');
  store.erase();
});

test('restoring a backup can be undone: what it brought, brought back or changed goes back, and stays so after a sync', () => {
  const saved = store.doc;
  try {
    // A backup from another browser: a trip this one never had, a tick on a trip both have, and °C.
    const base = fullTrip();
    later();
    let other = M.putTrip(base, { id: 't4', place: PARIS, start: '2027-01-10', end: '2027-01-12', travel: 'train' });
    other = M.mark(M.mark(other, 't4', 'p:s-clothes-belt', 1), 't1', 'p:s-clothes-shoes', 1);
    other = M.setPref(other, 'units', 'C');
    const backup = JSON.stringify({ ...M.cleanDoc(other), saved: 'x' });
    // Here, since: London deleted, Snacks deleted, a new name for Lisbon and a tick on it.
    later();
    let here = M.removeItem(M.removeTrip(base, 't2'), 's-daybag-snacks');
    here = M.mark(M.putTrip(here, { id: 't1', name: 'Lisbon and Porto' }), 't1', 'p:s-clothes-socks', 1);
    store.apply(() => here);
    const n = store.restoreBackup(backup), after = store.doc;
    assert.deepEqual([n.trips, n.things], [3, 1], 'London back, Paris new and Lisbon’s tick, and Snacks back');
    assert.deepEqual([M.gone(after.trips.t2), !!after.trips.t4, M.gone(after.items['s-daybag-snacks']), after.trips.t1.marks['p:s-clothes-shoes'].v, M.pref(after, 'units')], [false, true, false, 1, 'C']);
    later();
    const undone = M.undoReplace(after, here, after);
    for (const [what, d] of [['undone', undone], ['and after a sync with a copy that has the restore', M.mergeDocs(undone, after)], ['either way round', M.mergeDocs(after, undone)]]) {
      assert.ok(M.gone(d.trips.t2) && M.gone(d.trips.t4), `${what}: London deleted again, Paris gone`);
      assert.ok(M.gone(d.items['s-daybag-snacks']), `${what}: Snacks deleted again`);
      assert.equal(plan(d, d.trips.t1, 'go').groups.flatMap(g => g.rows).find(r => r.id === 's-clothes-shoes').done, false, `${what}: the backup’s tick undone`);
      assert.deepEqual([d.trips.t1.name, d.trips.t1.marks['p:s-clothes-socks'].v, M.stops(d.trips.t1).length], ['Lisbon and Porto', 1, 1], `${what}: what was here stays`);
      assert.equal(M.pref(d, 'units', 'F'), 'F', `${what}: °C undone, back to none`);
    }
    assert.equal(M.cleanDoc(JSON.parse(M.canon(undone))).prefs.units.v, null, 'a setting put back to none reads back as none');
    // Restoring changes nothing it can undo when it brings nothing: the same backup again, after the undo, brings it all again.
    assert.equal(M.canon(M.undoReplace(here, here, here)), M.canon(here));
  } finally { store.apply(() => saved); }
});

test('Google Drive syncs what’s on screen, saved or not, and what it merged takes its place', () => {
  // In Node nothing can be saved (no localStorage), as in a browser whose storage is full.
  const heard = [];
  store.onSave(r => heard.push(r));
  store.erase();
  store.apply(() => trip(starter(), {}));
  assert.ok(store.failing, 'saving fails here');
  assert.equal(heard.at(-1), 'blocked', 'which the page hears, and sends to Drive');
  assert.equal(store.current(), store.doc, 'the working copy is what’s on screen');
  const merged = M.mark(M.putItem(store.doc, { id: 'i-other', name: 'From the other phone', bag: 's-daybag' }), 't1', 'p:s-docs-passport', 1);
  store.take(M.canon(merged));
  assert.equal(M.canon(store.doc), M.canon(merged), 'what Drive merged is on screen');
  assert.equal(heard.at(-1), 'synced', 'heard as synced, which doesn’t start another sync');
  assert.ok(store.failing, 'and saving still fails');
  store.erase();
});

test('merging changes neither copy it merges', () => {
  // The store's own copy goes straight into a sync (store.current()), so a merge mustn't change it.
  const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
  let a = M.mark(trip(starter(), {}), 't1', 'p:s-docs-passport', 1);
  a = M.putItem(M.removeBag(a, 's-work'), { name: 'Retainer', bag: 's-toiletries' });
  later();
  let b = M.putItem(M.removeItem(trip(starter(), {}), 's-daybag-snacks'), { id: 's-work-badge', note: 'Lanyard' });
  b = M.putTag(b, { name: 'Wedding' });
  const [ta, tb] = [M.canon(a), M.canon(b)];
  freeze(a); freeze(b);
  for (const opts of [{}, { first: true }, { first: true, keepAll: true }]) {
    assert.doesNotThrow(() => { M.mergeDocs(a, b, opts); M.mergeDocs(b, a, opts); M.canon(M.mergeDocs(a, b, opts)); }, JSON.stringify(opts));
  }
  assert.equal(M.canon(a), ta);
  assert.equal(M.canon(b), tb);
});

test('a tab that missed another tab’s save reads it before saving over it', () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  const saved = () => M.cleanDoc(JSON.parse(mem.get('carry-on')));
  try {
    store.erase();
    store.apply(() => starter());
    // Another tab deletes Leaving the house, and this one doesn't hear of it.
    later();
    mem.set('carry-on', M.canon(M.removeBag(saved(), 's-leave')));
    store.apply(d => M.putItem(d, { id: 'i-mine', name: 'My own thing', bag: 's-daybag' }));
    assert.ok(M.gone(saved().bags['s-leave']), 'the other tab’s deletion stays');
    assert.ok(saved().items['i-mine'], 'and this tab’s change is saved too');
    assert.ok(M.gone(store.doc.bags['s-leave']));
    mem.set('carry-on', M.canon(M.removeItem(saved(), 'i-mine')));
    assert.ok(M.gone(M.cleanDoc(JSON.parse(store.backup())).items['i-mine']), 'a backup has it too');
  } finally {
    delete globalThis.localStorage;
    store.erase();
  }
});

test('a save that fails says why and since when, and what can’t be saved stays on screen', () => {
  const mem = new Map();
  let refuse = null;
  globalThis.localStorage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => { if (refuse) throw refuse; mem.set(k, String(v)); }, removeItem: k => mem.delete(k) };
  const saved = () => M.cleanDoc(JSON.parse(mem.get('carry-on')));
  try {
    store.erase();
    store.apply(() => starter());
    assert.equal(store.failing, null);
    // Full: the change stays in the page, and it says so.
    refuse = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    const t0 = Date.now();
    store.apply(d => M.removeBag(d, 's-electronics'));
    assert.equal(store.failing?.why, 'full');
    assert.ok(store.failing.since >= t0 && store.failing.since <= Date.now());
    assert.ok(M.gone(store.doc.bags['s-electronics']) && !M.gone(saved().bags['s-electronics']), 'deleted here, not in storage');
    const since = store.failing.since;
    later();
    store.apply(d => M.putItem(d, { id: 'i-mine', name: 'My own thing', bag: 's-daybag' }));
    assert.equal(store.failing.since, since, 'since the first failure');
    // Another tab saves meanwhile (or a sync lands): what it saved is added to what's here, which stays.
    mem.set('carry-on', M.canon(M.setPref(saved(), 'laundry', 3)));
    store.reload();
    assert.ok(M.gone(store.doc.bags['s-electronics']) && store.doc.items['i-mine'], 'what couldn’t be saved stays');
    assert.equal(M.pref(store.doc, 'laundry'), 3, 'and the other tab’s change is here');
    // Anything else that stops a save: blocked.
    refuse = new DOMException('The operation is insecure.', 'SecurityError');
    store.apply(d => M.setPref(d, 'units', 'C'));
    assert.deepEqual(store.failing, { why: 'blocked', since });
    // A save that goes through saves it all, and it's no longer failing.
    refuse = null;
    store.apply(d => M.putItem(d, { id: 'i-more', name: 'Another', bag: 's-daybag' }));
    assert.equal(store.failing, null);
    const d = saved();
    assert.ok(M.gone(d.bags['s-electronics']) && d.items['i-mine'] && d.items['i-more']);
    assert.deepEqual([M.pref(d, 'laundry'), M.pref(d, 'units')], [3, 'C']);
    // Not failing, what's read takes the place of what's here, as before.
    mem.set('carry-on', M.canon(M.blankDoc()));
    store.reload();
    assert.equal(M.bags(store.doc).length, 0);
    // A check before there's anything to save: a browser that keeps nothing says so; one that does leaves nothing.
    refuse = new DOMException('The operation is insecure.', 'SecurityError');
    assert.equal(store.check()?.why, 'blocked');
    refuse = null;
    store.erase();
    assert.equal(store.check(), null);
    assert.deepEqual([...mem.keys()], []);
  } finally {
    delete globalThis.localStorage;
    store.erase();
  }
});

test('replacing and adding lists', () => {
  const doc = starter();
  const mine = parsePaste('Bags:\n- Camera\nToiletries bag:\n- Toothbrush\n- Retainer');
  const replaced = M.replaceList(doc, mine);
  assert.deepEqual(M.bags(replaced).map(b => b.name), ['Bags', 'Toiletries bag']);
  const added = M.addList(doc, mine);
  const toil = M.bags(added).find(b => b.name === 'Toiletries bag');
  assert.ok(M.items(added, toil.id).some(x => x.name === 'Retainer'));
  assert.equal(M.items(added, toil.id).filter(x => /toothbrush/i.test(x.name)).length, 1, 'no second toothbrush');
  assert.ok(M.bags(added).some(b => b.name === 'Bags'));
});

test('adding a list of thousands of things is quick, and they come in in order', () => {
  const big = { bags: [{ id: 'b1', name: 'Stuff', kind: 'bag' }, { id: 'b2', name: 'Toiletries', kind: 'bag' }], tags: [],
    items: [...Array.from({ length: 4750 }, (_, i) => ({ id: 'x' + i, name: 'Thing ' + i, bag: 'b1' })), { id: 'y1', name: 'Toothbrush', bag: 'b2' }, { id: 'y2', name: 'Retainer', bag: 'b2' }] };
  const t0 = performance.now(), d = M.addList(starter(), big), ms = performance.now() - t0;
  assert.ok(ms < 2000, `${Math.round(ms)} ms`);
  const stuff = M.bags(d).find(b => b.name === 'Stuff');
  assert.equal(M.items(d, stuff.id).length, 4750);
  assert.deepEqual(M.items(d, stuff.id).slice(0, 3).map(x => x.name), ['Thing 0', 'Thing 1', 'Thing 2']);
  // Into the Toiletries bag, after what's there, skipping the Toothbrush it has already.
  const toiletries = M.items(d, 's-toiletries');
  assert.equal(toiletries.at(-1).name, 'Retainer');
  assert.equal(toiletries.filter(x => x.name === 'Toothbrush').length, 1);
  assert.equal(M.canon(M.addList(d, big)), M.canon(d), 'added twice, nothing more');
});

test('adding a list skips what’s already on it, in whichever bag, and adding it twice adds nothing', () => {
  const doc = starter();
  const live = d => M.items(d).map(x => `${d.bags[x.bag].name}: ${x.name}`);
  const fresh = (d, was) => live(d).filter(n => !live(was).includes(n)).sort();
  // A flat list: only the camera is new.
  const flat = M.addList(doc, parsePaste('Toothbrush\nToothpaste\nphone charger\nSocks\nSwimsuit\nPassport\nSunglasses\nCamera'));
  assert.deepEqual(fresh(flat, doc), ['Not in a bag: Camera']);
  // "Toiletries" is the Toiletries bag; Tech is a new bag, with only what's new in it.
  const mine = parsePaste('Toiletries:\n- Toothbrush\n- Floss\n- Retainer\nTech:\n- Phone charger\n- Camera\nLeaving the house:\n- Water the plants\n- Feed the cat');
  const added = M.addList(doc, mine);
  assert.deepEqual(fresh(added, doc), ['Leaving the house: Feed the cat', 'Tech: Camera', 'Toiletries bag: Retainer']);
  assert.equal(M.bags(added).length, M.bags(doc).length + 1);
  // A bag whose things are all here already doesn't come.
  assert.equal(M.bags(M.addList(doc, parsePaste('Gym bag:\n- Socks\n- Shoes'))).length, M.bags(doc).length);
  // A job isn't a thing to pack: Water the plants as a thing still comes.
  assert.deepEqual(fresh(M.addList(doc, parsePaste('Water the plants')), doc), ['Not in a bag: Water the plants']);
  // Twice: nothing more.
  assert.equal(M.canon(M.addList(added, mine)), M.canon(added));
});

// Use their rules for the things you both have: a link that marks Shampoo and Toothpaste "Leave it home when Long stay"
// fixes the ones already here, as a change made here, field by field: when it comes along, buying it there, how many
// and its note, never Pack it last, and only what differs. An occasion it names comes in as for a new thing, a deleted
// one as a new one. Added again, nothing changes; Undo puts yours back.
test('adding a list can take its rules for the things you both have, and Undo puts yours back', () => {
  let doc = M.removeTag(M.putItem(starter(), { id: 's-electronics-phone-charger', last: true, note: 'The long cable' }), 'swim');
  later();
  const list = fitList(doc, {
    bags: [{ id: 'q1', name: 'Liquids bag', kind: 'bag' }, { id: 'q2', name: 'Electronics', kind: 'bag' }, { id: 'q3', name: 'Clothes', kind: 'bag' }, { id: 'q4', name: 'Leaving the house', kind: 'leave' }],
    items: [
      { id: 'r1', name: 'Shampoo and conditioner', bag: 'q1', unless: ['o-long'], buy: ['abroad'] },
      { id: 'r2', name: 'toothpaste', bag: 'q1', unless: ['o-long'] },
      { id: 'r3', name: 'Deodorant', bag: 'q1' },
      { id: 'r4', name: 'Phone charger', bag: 'q2' },
      { id: 'r5', name: 'Socks', bag: 'q3', per: 'day', qty: 2, every: true },
      { id: 'r6', name: 'Swimsuit', bag: 'q3', when: ['swim'] },
      { id: 'r7', name: 'Kite', bag: 'q3' },
      { id: 'r8', name: 'Water the plants', bag: 'q4', note: 'Ask Sam' },
    ],
    tags: [{ id: 'o-long', name: 'Long stay', icon: '🏡' }],
  });
  const named = (d, n) => M.items(d).find(x => x.name === n);
  // Left off, as before: each of yours as it was.
  const plainly = M.addList(doc, list);
  for (const x of M.items(doc)) assert.equal(plainly.items[x.id], x, `${x.name} as it was`);
  assert.deepEqual(M.ruledBy(doc, list).map(x => x.name), ['Toothpaste', 'Shampoo and conditioner', 'Phone charger', 'Socks', 'Swimsuit', 'Water the plants'], 'Deodorant is set the same on both');
  const after = M.addList(doc, list, { rules: true }), long = M.tags(after).find(g => g.name === 'Long stay').id, swim = M.tags(after).find(g => g.name === 'Swimming');
  assert.deepEqual([named(after, 'Shampoo and conditioner').unless, named(after, 'Shampoo and conditioner').buy.v, named(after, 'Toothpaste').unless], [[long], ['abroad'], [long]]);
  assert.ok(swim && swim.id !== 'swim' && M.gone(after.tags.swim), 'Swimming comes in as a new one; the deleted one stays deleted');
  assert.deepEqual(named(after, 'Swimsuit').when, [swim.id]);
  const socks = named(after, 'Socks');
  assert.deepEqual([socks.per, socks.qty, socks.every.v], ['day', 2, true]);
  const charger = named(after, 'Phone charger'), was = doc.items['s-electronics-phone-charger'];
  assert.deepEqual([charger.note, charger.last], ['', was.last], 'the note goes; Pack it last stays as it was, with its own time');
  assert.equal(named(after, 'Water the plants').note, 'Ask Sam', 'a job too');
  assert.equal(after.items['s-liquids-deodorant'], doc.items['s-liquids-deodorant'], 'one set the same isn’t touched');
  assert.ok(named(after, 'Kite'), 'what’s new comes in as ever');
  for (const x of M.ruledBy(doc, list)) assert.ok(after.items[x.id].t > x.t && after.items[x.id].bag === x.bag && after.items[x.id].order === x.order, `${x.name}: a change made here, in its own bag and place`);
  // On a Long stay, Shampoo and Toothpaste stay home now.
  const d = M.setCond(trip(after, {}), 't1', long, true);
  assert.ok(!allNames(plan(d, d.trips.t1)).some(n => ['Toothpaste', 'Shampoo and conditioner'].includes(n)));
  assert.equal(M.canon(M.addList(after, fitList(after, list), { rules: true })), M.canon(after), 'added again, nothing changes');
  // Undo: yours as they were, and what came in gone again.
  later();
  const undone = M.undoReplace(after, doc, after);
  assert.equal(M.canon(M.listOf(undone)), M.canon(M.listOf(doc)));
  assert.deepEqual(M.tags(undone).map(g => g.name), M.tags(doc).map(g => g.name));
});

test('what adding a list leaves as you have it: the things on your list already, by name, a job among jobs', () => {
  const doc = starter();
  const mine = parsePaste('Toiletries:\n- Toothbrush\n- Retainer\nTech:\n- phone charger\n- Camera\nLeaving the house:\n- Water the plants\n- Feed the cat');
  assert.deepEqual(M.alreadyOn(doc, mine).map(x => x.name), ['Toothbrush', 'phone charger', 'Water the plants']);
  // Just what addList leaves: everything else comes in.
  const added = M.addList(doc, mine), fresh = M.items(added).filter(x => !M.items(doc).some(y => y.id === x.id)).map(x => x.name);
  assert.deepEqual(fresh.sort(), ['Camera', 'Feed the cat', 'Retainer']);
  assert.equal(M.alreadyOn(added, mine).length, mine.items.length, 'added, it’s all on the list');
  // A job isn't a thing to pack, nor a thing a job.
  assert.deepEqual(M.alreadyOn(doc, parsePaste('Water the plants')), []);
  assert.deepEqual(M.alreadyOn(doc, parsePaste('Leaving the house:\n- Toothbrush')), []);
});

test('a list of jobs taken off on purpose is told from an untouched starter one a list of your own took the place of', () => {
  const pasted = parsePaste('Toiletries:\n- Toothbrush');
  // The starter list, then a pasted list used instead: the starter's jobs went, but not on purpose.
  later();
  let doc = M.replaceList(starter(), pasted);
  assert.ok(!M.bags(doc).some(b => b.kind !== 'bag'));
  assert.deepEqual([M.jobsTakenOff(doc, 'leave'), M.jobsTakenOff(doc, 'back')], [false, false]);
  // The starter's hotel checklist added as if typed, then deleted from My list: on purpose.
  const list = starterList(), back = list.bags.find(b => b.kind === 'back');
  doc = M.addList(doc, { bags: [back], items: list.items.filter(x => x.bag === back.id) });
  const added = M.bags(doc).find(b => b.kind === 'back');
  assert.ok(added.t > 0 && M.items(doc, added.id).every(x => x.t > 0), 'as if typed');
  assert.equal(M.items(doc, added.id).length, 5);
  later();
  doc = M.removeBag(doc, added.id);
  assert.deepEqual([M.jobsTakenOff(doc, 'leave'), M.jobsTakenOff(doc, 'back')], [false, true]);
  // The untouched starter's house jobs deleted from My list: on purpose too, and Undo brings them back.
  const off = M.removeBag(starter(), 's-leave');
  assert.ok(M.jobsTakenOff(off, 'leave') && !M.bags(off).some(b => b.id === 's-leave'));
  later();
  assert.equal(M.items(M.restoreBag(off, 's-leave', M.items(starter(), 's-leave').map(x => x.id)), 's-leave').length, 6);
  // Dropped by a first merge with a phone that has a list of its own: not.
  const merged = M.mergeDocs(starter(), M.replaceList(M.blankDoc(), pasted), { first: true });
  assert.ok(M.gone(merged.bags['s-back']) && !M.jobsTakenOff(merged, 'back'));
  // Telling them apart doesn't make a deletion newer than an edit made before it: one phone renames the Work bag,
  // the other deletes it later, and restoring a backup, which keeps what one side still has, keeps the new name.
  // (Turning Drive on, the deletion stands.)
  const renamed = M.putBag(starter(), { id: 's-work', name: 'Office bag' });
  later();
  const deleted = M.removeBag(starter(), 's-work');
  for (const m of [M.mergeDocs(deleted, renamed, { first: true, keepAll: true }), M.mergeDocs(renamed, deleted, { first: true, keepAll: true })]) {
    assert.ok(!M.gone(m.bags['s-work']));
    assert.equal(m.bags['s-work'].name, 'Office bag');
  }
  for (const m of [M.mergeDocs(deleted, renamed, { first: true }), M.mergeDocs(renamed, deleted, { first: true })]) assert.ok(M.gone(m.bags['s-work']));
});

test('replacing a list can be undone, everywhere, without bringing back what was deleted before', () => {
  let before = M.putItem(starter(), { id: 'i-mine', name: 'My own thing', bag: 's-daybag' });
  before = M.putTag(M.removeBag(before, 's-work'), { id: 'o-wed', name: 'Wedding' });
  const shown = d => ({ bags: M.bags(d).map(b => `${b.id} ${b.name}`), items: M.items(d).map(x => `${x.id} ${x.name}`), tags: M.tags(d).map(g => `${g.id} ${g.name}`) });
  // A pasted list, and a link from someone whose list started from the starter list too: their Day bag is called
  // Backpack, their Work bag wasn't deleted, and their Wedding occasion is a party.
  let link = M.putBag(starter(), { id: 's-daybag', name: 'Backpack' });
  link = M.putTag(link, { id: 'o-wed', name: 'Party' });
  for (const list of [parsePaste('Beach bag:\n- Towel\n- Sunscreen'), M.listOf(link)]) {
    later();
    const after = M.replaceList(before, list);
    assert.notDeepEqual(shown(after), shown(before));
    later();
    const undone = M.undoReplace(after, before, after);
    assert.deepEqual(shown(undone), shown(before));
    assert.ok(M.gone(undone.bags['s-work']), 'the Work bag stays deleted');
    // Other devices got the replaced list meanwhile: the undo wins there too.
    for (const m of [M.mergeDocs(undone, after), M.mergeDocs(after, undone)]) assert.deepEqual(shown(m), shown(before));
  }
});

test('a list with the same names used instead keeps a trip’s ticks, skips and moves, and Undo brings the old one back', () => {
  let before = M.setPref(starter(), 'home', 'US');
  before = trip(before, { place: { name: 'Lisbon', cc: 'PT', country: 'Portugal' } });
  for (const id of ['s-toiletries-toothbrush', 's-documents-passport', 's-clothes-socks']) before = M.mark(before, 't1', 'p:' + id, 1);
  before = M.mark(before, 't1', 'x:s-daybag-snacks', 'skip');
  before = M.mark(before, 't1', 'b:s-daybag-sunglasses', 's-clothes');
  const was = plan(before, before.trips.t1);
  // Pasted, so every id is different: b-… and i-… rather than the starter's s-….
  const text = 'Toiletries bag:\n- toothbrush\n- Floss\nDocuments and money:\n- Passport\nClothes:\n- Socks\n- Retainer\nDay bag:\n- Snacks\n- Sunglasses\n- Eye mask and earplugs';
  later();
  const after = M.replaceList(before, parsePaste(text));
  const p = plan(after, after.trips.t1);
  assert.equal(p.done, 3, 'the three ticks still count');
  assert.equal(p.done, was.done);
  assert.ok(p.left.find(l => l.item.name === 'Snacks').skipped, 'still left off');
  assert.ok(names(p, 'Clothes').includes('Sunglasses'), 'still moved to Clothes');
  assert.equal(after.items['s-toiletries-toothbrush'].name, 'toothbrush', 'the same thing, under its new name');
  assert.deepEqual(after.items['s-daybag-eye-mask-and-earplugs'].when, [], 'with the new list’s conditions');
  assert.ok(M.items(after).some(x => x.name === 'Retainer'), 'what’s new comes in');
  assert.ok(M.gone(after.items['s-toiletries-razor']), 'what isn’t on the new list goes');
  // Another phone with the old list syncs: it gets the new one, and the ticks there still count.
  for (const m of [M.mergeDocs(before, after), M.mergeDocs(after, before)]) {
    assert.deepEqual(M.items(m).map(x => x.id + x.name), M.items(after).map(x => x.id + x.name));
    assert.equal(plan(m, m.trips.t1).done, 3);
  }
  // The same list again: nothing changes.
  later();
  assert.equal(M.canon(M.replaceList(after, parsePaste(text))), M.canon(after));
  // Undo: the old names, conditions and progress.
  later();
  const undone = M.undoReplace(after, before, after);
  const shown = d => M.items(d).map(x => `${x.id} ${x.name} ${x.when} ${x.per}`);
  assert.deepEqual(shown(undone), shown(before));
  assert.deepEqual(M.bags(undone).map(b => `${b.id} ${b.name} ${b.icon}`), M.bags(before).map(b => `${b.id} ${b.name} ${b.icon}`));
  const q = plan(undone, undone.trips.t1);
  assert.equal(q.done, was.done);
  assert.equal(q.total, was.total);
});

test('cleaning keeps junk out', () => {
  const doc = M.cleanDoc({ bags: { b1: { name: 'Ok', kind: 'nope', when: ['rain', 'bad key!'] }, '<x>': { name: 'bad id' } }, items: { i1: { name: '', bag: 'b1' } }, trips: { t1: { start: 'soon' } }, prefs: { units: { v: 'K', t: 1 } } });
  assert.deepEqual(Object.keys(doc.bags), ['b1']);
  assert.equal(doc.bags.b1.kind, 'bag');
  assert.deepEqual(doc.bags.b1.when, ['rain']);
  assert.deepEqual(doc.items, {});
  assert.deepEqual(doc.trips, {});
  assert.deepEqual(doc.prefs, {});
});

test('a list coming in with its own Wedding ties what comes for it to your Wedding', () => {
  let mine = M.putTag(starter(), { id: 'o-mine', name: 'Wedding', icon: '💍' });
  mine = M.putItem(mine, { id: 'i-tux', name: 'Tux', bag: 's-clothes', when: ['o-mine'] });
  const list = {
    bags: [{ id: 'w1', name: 'Clothes', kind: 'bag' }, { id: 'w2', name: 'Wedding things', icon: '💍', kind: 'bag', when: ['o-theirs'] }],
    items: [{ id: 'v1', name: 'Suit', bag: 'w1', when: ['o-theirs'] }, { id: 'v2', name: 'Gift', bag: 'w2' }, { id: 'v3', name: 'Jeans', bag: 'w1', unless: ['o-theirs'] }],
    tags: [{ id: 'o-theirs', name: 'wedding', icon: '💒' }],
  };
  const named = (doc, n) => M.items(doc).find(x => x.name === n);
  for (const [how, doc] of [['added', M.addList(mine, list)], ['used instead', M.replaceList(mine, list)]]) {
    assert.deepEqual(M.tags(doc).filter(g => g.name.toLowerCase() === 'wedding').map(g => g.id), ['o-mine'], `${how}: one Wedding, yours`);
    assert.deepEqual(named(doc, 'Suit').when, ['o-mine'], how);
    assert.deepEqual(named(doc, 'Jeans').unless, ['o-mine'], how);
    assert.deepEqual(M.bags(doc).find(b => b.name === 'Wedding things').when, ['o-mine'], how);
    const d = M.setCond(trip(doc, {}), 't1', 'o-mine', true), p = plan(d, d.trips.t1);
    assert.ok(['Suit', 'Gift'].every(n => allNames(p).includes(n)) && !allNames(p).includes('Jeans'), `${how}: picking your Wedding brings them`);
    assert.equal(M.canon(how === 'added' ? M.addList(doc, list) : M.replaceList(doc, list)), M.canon(doc), `${how} again changes nothing`);
  }
  // Yours deleted, with the same id as theirs (your own list, sent back): theirs comes in as a new one, and what comes
  // for it follows.
  const gone = M.removeTag(M.putTag(starter(), { id: 'o-theirs', name: 'Wedding' }), 'o-theirs');
  const doc = M.addList(gone, list), wed = M.tags(doc).find(g => g.name === 'wedding');
  assert.ok(wed && wed.id !== 'o-theirs' && M.gone(doc.tags['o-theirs']));
  assert.deepEqual(named(doc, 'Suit').when, [wed.id]);
});

test('a list someone sends brings the occasions its things need', async () => {
  // The sender: a Snorkel only for Swimming, a starter occasion they never touched, and a Tux for a Wedding they've
  // deleted since.
  let snd = M.putItem(starter(), { id: 'i-snorkel', name: 'Snorkel', bag: 's-clothes', when: ['swim'] });
  snd = M.removeTag(M.putItem(M.putTag(snd, { id: 'o-wed', name: 'Wedding', icon: '💍' }), { id: 'i-tux', name: 'Tux', bag: 's-clothes', when: ['o-wed'] }), 'o-wed');
  const sent = M.listOf(snd);
  assert.deepEqual(sent.tags.map(g => `${g.id} ${g.name} ${g.icon}`), ['work Work 💼', 'gym Working out 🏋️', 'swim Swimming 🏊', 'dressy Dressing up 👔', 'outdoors Outdoors 🥾', 'o-wed Wedding 💍'], 'every occasion its things name, starter and deleted ones too');
  const lean = ['s-clothes-swimsuit', 's-liquids-sunscreen', 's-clothes-sandals'].reduce(M.removeItem, starter());
  assert.deepEqual(M.listOf(lean).tags.map(g => g.id), ['work', 'gym', 'dressy', 'outdoors'], 'only those its things name: none for swimming now');
  const list = await decodeList(await encodeList(sent));
  const named = (doc, n) => M.tags(doc).filter(g => g.name === n);
  const on = (doc, occasion) => {
    let d = M.putTrip(doc, { id: 't1', start: T, end: add(T, 4), travel: 'fly' });
    d = M.setCond(d, 't1', named(d, occasion)[0].id, true);
    return allNames(plan(d, d.trips.t1));
  };
  // A receiver who deleted Swimming. Adding the list brings a new Swimming for the Snorkel, and a Wedding for the Tux.
  const rcv = M.removeTag(starter(), 'swim');
  later();
  const added = M.addList(rcv, fitList(rcv, list));
  assert.equal(named(added, 'Swimming').length, 1);
  assert.ok(named(added, 'Swimming')[0].id !== 'swim' && M.gone(added.tags.swim), 'a new one; the deleted one stays deleted');
  assert.ok(on(added, 'Swimming').includes('Snorkel'), 'the Snorkel comes on a swimming trip');
  assert.ok(on(added, 'Wedding').includes('Tux'), 'and the Tux for a wedding');
  // Using it instead brings Swimming back with its own id, newer than its deletion.
  later();
  const replaced = M.replaceList(rcv, fitList(rcv, list));
  assert.deepEqual(named(replaced, 'Swimming').map(g => g.id), ['swim']);
  assert.ok(M.stamp(replaced.tags.swim) > rcv.tags.swim.del);
  assert.ok(on(replaced, 'Swimming').includes('Snorkel'));
  // A receiver who has Swimming: it stays as it is, and there's only one.
  const keep = starter();
  for (const d of [M.addList(keep, fitList(keep, list)), M.replaceList(keep, fitList(keep, list))]) {
    assert.deepEqual(d.tags.swim, keep.tags.swim, 'no change');
    assert.equal(named(d, 'Swimming').length, 1, 'no second Swimming');
  }
  // A receiver who deleted Work, adding the list or using it instead, whose things for work are on their list already
  // and come for work there too: Work stays deleted.
  const noWork = M.removeTag(starter(), 'work');
  assert.equal(named(M.addList(noWork, fitList(noWork, list)), 'Work').length, 0);
  assert.equal(named(M.replaceList(noWork, fitList(noWork, list)), 'Work').length, 0);
  // Your own list, sent back to you, with occasions you deleted that things still name: adding it or using it instead
  // changes nothing you can see.
  const mine = M.removeTag(M.removeTag(M.putItem(M.putTag(starter(), { id: 'o-wed', name: 'Wedding' }), { id: 'i-tux', name: 'Tux', bag: 's-clothes', when: ['o-wed'] }), 'o-wed'), 'swim');
  const own = await decodeList(await encodeList(M.listOf(mine)));
  for (const d of [M.addList(mine, fitList(mine, own)), M.replaceList(mine, fitList(mine, own))]) {
    assert.deepEqual(M.tags(d).map(g => g.name), M.tags(mine).map(g => g.name), 'no occasion comes back');
    assert.equal(M.canon(M.listOf(d)), M.canon(M.listOf(mine)));
  }
  // A link made before links carried them: the Snorkel's swim is the starter Swimming, and the Tux's o-wed, which is
  // neither a condition nor an occasion in the list or here, goes, so the Tux comes on every trip.
  const old = await decodeList(await encodeList({ bags: [{ id: 'b1', name: 'Clothes', icon: '👕', kind: 'bag' }], items: [{ id: 'x1', name: 'Tux', bag: 'b1', when: ['o-wed'] }, { id: 'x2', name: 'Snorkel', bag: 'b1', when: ['swim'], unless: ['cold', 'o-gone'] }], tags: [] }));
  const fit = fitList(rcv, old);
  assert.deepEqual(fit.items.map(x => [x.name, x.when, x.unless]), [['Tux', [], []], ['Snorkel', ['swim'], ['cold']]]);
  assert.deepEqual(fit.tags.map(g => g.name), ['Swimming']);
  assert.ok(on(M.addList(rcv, fit), 'Swimming').includes('Snorkel'));
  assert.deepEqual(fitList(M.putTag(rcv, { id: 'o-wed', name: 'Wedding' }), old).items[0].when, ['o-wed'], 'one here stays');
});

test('ids that are names every JavaScript object has can’t stop a trip opening or a sync saving', async () => {
  const JS = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'];
  // A link thing that stays home "unless __proto__", and an occasion called "toString" that a suit comes for.
  const link1 = await encodeList({ bags: [{ id: 'b1', name: 'Clothes' }], items: [{ id: 'i1', name: 'Socks', bag: 'b1', unless: ['__proto__'] }, { id: 'i2', name: 'Shirt', bag: 'b1' }, { id: 'toString', name: 'Tie', bag: 'b1' }], tags: [] });
  const link2 = await encodeList({ bags: [{ id: 'b1', name: 'Clothes' }, { id: 'constructor', name: 'Shoes' }], items: [{ id: 'i1', name: 'Suit', bag: 'b1', when: ['toString'] }], tags: [{ id: 'toString', name: 'Wedding', icon: '💍' }] });
  for (const code of [link1, link2]) {
    const list = await decodeList(code);
    assert.ok([...list.bags, ...list.items, ...list.tags].every(x => !JS.includes(x.id)), 'none of those ids come in');
    assert.ok(list.items.every(x => ![...x.when, ...x.unless].some(k => JS.includes(k))));
    for (const doc of [M.replaceList(starter(), list), M.addList(starter(), list)]) {
      const d = trip(doc, {});
      for (const mode of ['go', 'back']) assert.doesNotThrow(() => plan(d, d.trips.t1, mode));
      assert.ok(allNames(plan(d, d.trips.t1)).includes(list.items[0].name), 'and the thing comes along');
    }
  }
  // A copy that holds one anyway (from before this), on one side of a merge only: what's saved is still JSON.
  const base = trip(starter(), {});
  const odd = { ...base, trips: { t1: { ...base.trips.t1, set: { toString: { v: true, t: 5 } }, marks: { 'p:constructor': { v: 1, t: 5 } } } } };
  for (const m of [M.mergeDocs(odd, base), M.mergeDocs(base, odd)]) {
    const text = M.canon(m);
    assert.doesNotThrow(() => JSON.parse(text), text.slice(0, 80));
    assert.deepEqual(M.cleanDoc(JSON.parse(text)).trips.t1.set, {}, 'and reads back without it');
  }
  assert.equal(M.canon({ a: () => 1, b: [undefined, 2] }), '{"a":null,"b":[null,2]}');
  // Straight from storage or Drive, as JSON reads it.
  const raw = JSON.parse('{"bags":{"__proto__":{"name":"Bag"},"b1":{"name":"Bag","when":["toString","rain"]}},"items":{"constructor":{"name":"X","bag":"b1"},"i1":{"name":"Y","bag":"toString"}},"tags":{"valueOf":{"name":"V"}},"trips":{"t1":{"start":"2026-11-02","end":"2026-11-03","set":{"__proto__":{"v":true,"t":1}},"marks":{"x:toString":{"v":"skip","t":1},"b:i2":{"v":"toString","t":1}},"extras":{"hasOwnProperty":{"name":"E","bag":"b1"}}}}}');
  const doc = M.cleanDoc(raw);
  assert.deepEqual(Object.keys(doc.bags), ['b1']);
  assert.deepEqual(doc.bags.b1.when, ['rain']);
  assert.deepEqual(doc.items, {});
  assert.equal(Object.getPrototypeOf(doc.bags), Object.prototype);
  assert.deepEqual(Object.keys(doc.tags).filter(k => JS.includes(k)), []);
  assert.deepEqual([doc.trips.t1.set, doc.trips.t1.marks, doc.trips.t1.extras], [{}, {}, {}]);
});

test('junk settings and names read back as nothing, or as the same', () => {
  for (const prefs of [{ home: null }, { laundry: 0 }, { laundry: '' }, { units: false }, { home: 'US' }, { laundry: { v: 0, t: 3 } }]) {
    const doc = M.cleanDoc({ prefs });
    assert.ok(laundryOk(doc), JSON.stringify(prefs));
  }
  assert.deepEqual(M.cleanDoc({ prefs: { home: null, laundry: 0, units: '' } }).prefs, {});
  assert.deepEqual(M.cleanDoc({ prefs: { laundry: { v: 0, t: 3 } } }).prefs, { laundry: { v: 1, t: 3 } }, 'a laundry limit of 0 is 1');
  // A long name is cut whole: no space left at its end, and no emoji cut in half.
  const long = M.cleanItem({ name: '  ' + 'a'.repeat(79) + ' b', bag: 'b1' }, 'i1').name;
  assert.equal(long, 'a'.repeat(79));
  const emoji = M.cleanItem({ name: 'a'.repeat(79) + '😀 and more', bag: 'b1' }, 'i1').name;
  assert.equal(emoji, 'a'.repeat(79) + '😀');
  assert.equal(M.cleanBag({ name: 'Bag', icon: '👨‍👩‍👧' }, 'b1').icon, '👨‍👩‍👧');
  const once = M.cleanDoc({ items: { i1: { name: 'x '.repeat(50) + '🧦'.repeat(40), bag: 'b1' } }, bags: { b1: { name: ' Bag  of   things ' } } });
  assert.equal(once.bags.b1.name, 'Bag of things');
  assert.equal(M.canon(M.cleanDoc(once)), M.canon(once), 'cleaning again changes nothing');
});
const laundryOk = doc => { const n = qtyOf(doc, { start: T, end: add(T, 9) }, { per: 'day' }); return Number.isInteger(n) && n >= 1; };

// ---------- lists coming in ----------

const KEEP = `Weekend list [updated]

  ●​   Day pack
          ○​    Rain shell
          ○​    Sunscreen
  ●​   Electronics
          ○​    Headphones
  ●​   Attire
          ○​    Socks
          ○​    Swimsuit
  ●​   Beach towel
  ●​   Office bag
          ○​    Badge
  ●​   Reading glasses
  ●​   Leaving the house
          ○​    Close windows`;

test('a pasted list from Google Docs: bags, loose things, jobs, and guesses', () => {
  const l = parsePaste(KEEP);
  assert.deepEqual(l.bags.map(b => b.name), ['Day pack', 'Electronics', 'Attire', 'Office bag', 'Not in a bag', 'Leaving the house']);
  const by = n => l.items.find(x => x.name === n);
  assert.deepEqual(l.items.filter(x => x.bag === l.bags[4].id).map(x => x.name), ['Beach towel', 'Reading glasses']);
  assert.deepEqual(by('Sunscreen').when, ['sun', 'uv', 'hot', 'swim']);
  assert.deepEqual(by('Rain shell').when, ['rain']);
  assert.deepEqual(by('Badge').when, [], 'the office bag already says work');
  assert.equal(by('Socks').per, 'day');
  assert.deepEqual(l.bags[3].when, ['work']);
  assert.equal(l.bags[5].kind, 'leave');
  assert.equal(l.bags[2].icon, '👕');
});

test('pasted lists: colons, dashes and checkboxes', () => {
  const l = parsePaste('Electronics:\nHeadphones\n☐ Charger\nToiletries\n- [ ] Toothbrush\n- Floss\n\nPassport');
  assert.deepEqual(l.bags.map(b => b.name), ['Electronics', 'Toiletries', 'Not in a bag']);
  assert.deepEqual(l.items.map(x => x.name), ['Headphones', 'Charger', 'Toothbrush', 'Floss', 'Passport']);
  assert.deepEqual(l.items.at(-1).when, ['abroad']);
  assert.equal(parsePaste('Electronics:\nHeadphones').items[0].id, parsePaste('Electronics:\nHeadphones').items[0].id, 'same text, same ids');
});

// "Bag: thing, thing | Bag: thing" for comparing a pasted list at a glance.
const shape = text => { const l = parsePaste(text); return l.bags.map(b => `${b.name}: ${l.items.filter(x => x.bag === b.id).map(x => x.name).join(', ')}`).join(' | '); };

test('pasted lists: a plain line after a heading’s bullets is on its own, as the paste sheet’s example says', async () => {
  // The example in the paste sheet, as the page has it.
  const { readFile } = await import('node:fs/promises');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const example = JSON.parse('"' + /placeholder: '(Electronics:[^']*)'/.exec(app)[1] + '"');
  assert.match(example, /\nPassport$/);
  assert.equal(shape(example), 'Electronics: Phone charger, Headphones | Toiletries: Toothbrush, Floss | Not in a bag: Passport');
  assert.equal(shape('Electronics:\n- Phone charger\n\nPassport'), 'Electronics: Phone charger | Not in a bag: Passport');
  assert.equal(shape('Toiletries:\n  Toothbrush\n  Floss\nPassport\nSunglasses'), 'Toiletries: Toothbrush, Floss | Not in a bag: Passport, Sunglasses');
  assert.equal(shape('## Toiletries\n- Toothbrush\nFloss'), 'Toiletries: Toothbrush | Not in a bag: Floss');
  // Things at the heading's own level, the way Google Keep has them, are still its things; so is a box after them.
  assert.equal(shape('Toiletries:\nToothbrush\nFloss'), 'Toiletries: Toothbrush, Floss');
  assert.equal(shape('Electronics:\nHeadphones\n☐ Charger'), 'Electronics: Headphones, Charger');
  // Under bullets, another bullet is still one of them.
  assert.equal(shape('Clothes:\n- Socks\n- Shirt\nShoes:\n- Boots'), 'Clothes: Socks, Shirt | Shoes: Boots');
});

test('pasted lists: a heading with no name keeps what’s under it, and a long list of the same thing is quick', () => {
  assert.equal(shape('Notes\n:\nSocks'), 'Not in a bag: Notes, Socks');
  assert.equal(shape('Toiletries:\n- Floss\n-:\n- Socks'), 'Toiletries: Floss, Socks');
  assert.equal(shape(':\n- Socks'), 'Not in a bag: Socks');
  // Ids: the same as ever, base, base-2, base-3, so the same text still makes the same list.
  const ids = parsePaste('Clothes:\nSocks\nSocks\nSocks').items.map(x => x.id);
  assert.deepEqual(ids, ['i-clothes-socks', 'i-clothes-socks-2', 'i-clothes-socks-3']);
  const t0 = performance.now();
  const many = parsePaste(Array(5000).fill('Socks').join('\n'));
  assert.ok(performance.now() - t0 < 200, `${Math.round(performance.now() - t0)} ms`);
  assert.equal(new Set(many.items.map(x => x.id)).size, 5000);
});

test('pasted lists: a title line isn’t a thing', () => {
  // Google Keep shares a list as its title, a blank line, then boxes.
  assert.equal(shape('Packing list\n\n☐ Toothbrush\n☐ Socks\n☑ Passport'), 'Not in a bag: Toothbrush, Socks, Passport');
  assert.equal(shape('Packing\n\n□ Toiletries\n    □ Toothbrush\n✓ Passport'), 'Toiletries: Toothbrush | Not in a bag: Passport');
  assert.equal(shape('# Packing list\n\n## Toiletries\n- [ ] Toothbrush\n- [x] Floss\n\n## Electronics\n- [ ] Phone charger'), 'Toiletries: Toothbrush, Floss | Electronics: Phone charger');
  // Google Docs: the first line without a bullet is the title, unless the other lines without one are headings too.
  assert.equal(shape('Packing list\nToiletries\n●\tToothbrush\n●\tFloss\nElectronics\n●\tPhone charger'), 'Toiletries: Toothbrush, Floss | Electronics: Phone charger');
  assert.equal(shape('Toiletries\n●\tToothbrush\nElectronics\n●\tPhone charger'), 'Toiletries: Toothbrush | Electronics: Phone charger');
  assert.equal(shape('Toiletries:\n●\tToothbrush\nElectronics:\n●\tPhone charger'), 'Toiletries: Toothbrush | Electronics: Phone charger');
  assert.equal(shape('Summer trip\n●\tClothes\n○\tSocks\n●\tPassport'), 'Clothes: Socks | Not in a bag: Passport');
  // Not a title: a heading ending in a colon, or a line with no list of boxes after it.
  assert.equal(shape('Clothes:\n\n- Socks\n\n- Shirts'), 'Clothes: Socks, Shirts');
  assert.equal(shape('Passport\n\nWallet\n\nKeys'), 'Not in a bag: Passport, Wallet, Keys');
  // Nor the first of several headings that each have a blank line and boxes or bullets under them.
  assert.equal(shape('Toiletries\n\n- Toothbrush\n- Floss\n\nElectronics\n\n- Phone charger'), 'Toiletries: Toothbrush, Floss | Electronics: Phone charger');
  assert.equal(shape('Toiletries\n\n☐ Toothbrush\nElectronics\n☐ Phone charger'), 'Toiletries: Toothbrush | Electronics: Phone charger');
});

test('a trip copied as text: a checklist by bag, which Paste a list reads back as the same list', () => {
  let d = M.setPref(starter(), 'home', 'US');
  d = M.putItem(d, { id: 's-electronics-phone-charger', last: true });
  d = M.putTrip(d, { id: 't1', start: T, end: add(T, 4), travel: 'fly', place: LISBON });
  d = M.putExtra(d, 't1', { id: 'e1', name: 'Flowers for the hosts', bag: 's-daybag' });
  d = M.mark(d, 't1', 'p:s-liquids-toothpaste', 1);
  const groups = textGroups(d, d.trips.t1), text = listText('Lisbon · Nov 2 – 6', groups);
  assert.match(text, /^Lisbon · Nov 2 – 6\n\nLIQUIDS BAG\n☑ Toothpaste\n☐ Shampoo and conditioner\n/);
  // The last thing out the door in its own bag, in its place there, saying so; a count, and one by the day says so;
  // the plug adapter's sockets; something just for this trip.
  assert.match(text, /\nELECTRONICS\n☐ Phone charger \(pack it last\)\n☐ Headphones\n/);
  assert.match(text, /\n☐ Socks ×5 \(one a day\)\n/);
  assert.match(text, /\n☐ Plug adapter \(Type C\/F, 230 V\)\n/);
  assert.match(text, /\n☐ Flowers for the hosts\n/);
  assert.match(text, /\nLEAVING THE HOUSE\n☐ Take out the trash\n/);
  assert.ok(text.endsWith('☐ Lock the windows and doors\n'));
  // Read back: the title goes, and each bag, its kind and its things come back as they were: the notes go, a count
  // is how many, and what's by the day comes one (two, three) a day.
  const back = parsePaste(text);
  assert.deepEqual(back.bags.map(b => [b.name, b.kind]), groups.map(g => [g.name, g.name === 'Leaving the house' ? 'leave' : 'bag']));
  for (const g of groups) {
    const b = back.bags.find(x => x.name === g.name);
    assert.deepEqual(back.items.filter(x => x.bag === b.id).map(x => [x.name, x.qty]), g.rows.map(r => [r.name, r.daily || r.qty]), g.name);
  }
  const byDay = list => list.filter(x => x.per === 'day').map(x => [x.name, x.qty]);
  assert.deepEqual(byDay(back.items), byDay(M.items(d)), 'one a day as on the list');
  // Added to the list it came from, nothing comes but what was just for this trip: no second plug adapter.
  const fresh = (now, was) => M.items(now).filter(x => !M.items(was).some(y => y.id === x.id)).map(x => x.name);
  assert.deepEqual(fresh(M.addList(d, back), d), ['Flowers for the hosts']);
  // Used instead, a friend's way to start from it: socks are still one a day, not a fixed five.
  const socks = M.items(M.replaceList(d, back)).find(x => x.name === 'Socks');
  assert.deepEqual([socks.per, socks.qty], ['day', 1]);
  // Every day, past the laundry limit, comes back every day.
  const lenses = parsePaste(listText('A month', [{ name: 'Toiletries', rows: [{ name: 'Contact lenses', qty: 31, daily: 1, every: true, done: false, note: '' }, { name: 'Socks', qty: 7, daily: 1, done: false, note: '' }] }]));
  assert.deepEqual(lenses.items.map(x => [x.name, x.qty, x.per, !!x.every]), [['Contact lenses', 1, 'day', true], ['Socks', 1, 'day', false]]);
  assert.match(listText('A month', [{ name: 'Toiletries', rows: [{ name: 'Contact lenses', qty: 31, daily: 1, every: true, done: false, note: '' }] }]), /\n☐ Contact lenses ×31 \(one a day, every day\)\n/);
  assert.equal(M.items(M.addList(M.blankDoc(), lenses)).find(x => x.name === 'Contact lenses').every.v, true);
  // Two or three a day, and a count over 20, which is as many as How many goes.
  const many = parsePaste(listText('Ski week', [{ name: 'Clothes', rows: [{ name: 'Shirts', qty: 21, daily: 3, done: false, note: '' }, { name: 'Hangers', qty: 24, daily: 0, done: false, note: '' }, { name: 'Socks', qty: 1, daily: 2, done: false, note: '' }] }]));
  assert.deepEqual(many.items.map(x => [x.name, x.qty, x.per]), [['Shirts', 3, 'day'], ['Hangers', 20, ''], ['Socks', 2, 'day']]);
  // Coming home: the hotel checklist first, what went, and what isn't coming back, which reads back as itself.
  d = M.mark(d, 't1', 'r:s-liquids-toothpaste', 2);
  const home = listText('Lisbon', textGroups(d, d.trips.t1, 'back'));
  assert.equal(home, 'Lisbon\n\nLEAVING THE HOTEL\n☐ Chargers out of the outlets\n☐ The safe and the drawers\n☐ The fridge and the hooks on the doors\n☐ The bathroom and the shower\n☐ Under the bed and in the closet\n\nLIQUIDS BAG\n☑ Toothpaste (not coming back)\n');
  assert.deepEqual(parsePaste(home).items.map(x => x.name).at(-1), 'Toothpaste');
  assert.deepEqual(fresh(M.addList(d, parsePaste(home)), d), [], 'nothing new');
  // A trip with stops names each country's sockets, and that goes too.
  let s = M.putTrip(M.setPref(starter(), 'home', 'US'), { id: 't2', start: T, end: add(T, 6), travel: 'train', place: LONDON });
  s = M.putStop(s, 't2', { id: 'x1', place: PARIS, from: add(T, 3) });
  const two = listText('Europe', textGroups(s, s.trips.t2));
  assert.match(two, /\n☐ Plug adapter \(United Kingdom: Type G, 230 V; France: Type C\/E, 230 V\)\n/);
  assert.deepEqual(fresh(M.addList(s, parsePaste(two)), s), []);
  // Two voltages, as Brazil has.
  let b = M.putTrip(M.setPref(starter(), 'home', 'US'), { id: 't3', start: T, end: add(T, 4), travel: 'fly', place: { name: 'Brasília', admin: 'Federal District', country: 'Brazil', cc: 'BR', lat: -15.7797, lon: -47.9297 } });
  const brazil = listText('Brasília', textGroups(b, b.trips.t3));
  assert.match(brazil, /\n☐ Plug adapter \(Type C\/N, 127 or 220 V\)\n/);
  assert.deepEqual(fresh(M.addList(b, parsePaste(brazil)), b), [], 'no second plug adapter');
  assert.equal(shape('Electronics:\n- Plug adapter (Germany: Type C/F, 230 V; Brazil: Type C/N, 127 or 220 V)'), 'Electronics: Plug adapter');
  // Every plug type, Thailand's type O too, and a country named with brackets.
  assert.equal(shape('Electronics:\n- Plug adapter (Type A/B/C/F/O, 220 V)\n- Plug adapter ×2 (Myanmar (Burma): Type C/D/F/G, 230 V; Thailand: Type A/B/C/F/O, 220 V)'), 'Electronics: Plug adapter, Plug adapter');
  // A first bag with a short name in capitals: the title still goes, and the bag is in its own case; a list of jobs
  // for a rental is a list of jobs.
  const kit = parsePaste(listText('Lisbon · Dec 10 – 16', [{ name: 'Kit', rows: [{ name: 'Rope', qty: 1, done: false, note: '' }] }, { name: 'Rental jobs', rows: [{ name: 'Keys in the lockbox', qty: 1, done: true, note: '' }] }]));
  assert.deepEqual(kit.bags.map(b => [b.name, b.kind]), [['Kit', 'bag'], ['Rental jobs', 'back']]);
  assert.deepEqual(kit.items.map(x => x.name), ['Rope', 'Keys in the lockbox']);
  assert.equal(shape('Weekend\n\nGym\n☐ Shoes'), 'Gym: Shoes', 'any heading over boxes');
  // Capitals as a heading anywhere are a bag in its own case.
  assert.equal(shape('TOILETRIES:\n- Toothbrush\nELECTRONICS:\n- Phone charger'), 'Toiletries: Toothbrush | Electronics: Phone charger');
  assert.equal(shape('Weekend\n\nTOILETRIES\n☐ Toothbrush'), 'Toiletries: Toothbrush', 'the title goes');
  // Words like the notes, typed by hand, are just words: a thing one a day only with the trip's count before it.
  assert.equal(shape('Vitamins (one a day)\nSocks (Type C)'), 'Not in a bag: Vitamins (one a day), Socks (Type C)');
});

test('a trip copied as text keeps To buy there and what’s packed last, and Paste a list reads them back', () => {
  let d = M.setPref(starter(), 'home', 'US');
  d = M.putItem(d, { id: 's-electronics-phone-charger', last: true });
  d = M.putBag(d, { id: 'dog', name: 'Dog bag', icon: '🐶', last: true });
  d = M.putItem(M.putItem(d, { id: 'leash', name: 'Leash', bag: 'dog' }), { id: 'bowls', name: 'Bowls', bag: 'dog' });
  d = M.putTrip(d, { id: 't1', start: T, end: add(T, 4), travel: 'fly', place: LISBON });
  d = M.mark(d, 't1', 'l:s-clothes-belt', true);
  d = M.mark(M.mark(d, 't1', 'x:s-liquids-shampoo-and-conditioner', 'buy'), 't1', 'x:s-liquids-toothpaste', 'buy');
  later();
  d = M.mark(d, 't1', 'g:s-liquids-toothpaste', 1);
  d = M.mark(d, 't1', 'p:s-electronics-phone-charger', 1);
  const groups = textGroups(d, d.trips.t1), text = listText('Lisbon', groups);
  // Packed last, in its own bag and saying so, ticked or not; a whole bag packed last in its place, saying so.
  assert.match(text, /\nELECTRONICS\n☑ Phone charger \(pack it last\)\n☐ Headphones\n/);
  assert.match(text, /\n☐ Belt \(pack it last\)\n/);
  assert.match(text, /\n\nDOG BAG \(PACK IT LAST\)\n☐ Leash\n☐ Bowls\n\nLEAVING THE HOUSE\n/);
  // To buy there at the end, after the jobs, ticked as got; not in its bag.
  assert.ok(text.endsWith('☐ Lock the windows and doors\n\nTO BUY THERE\n☑ Toothpaste\n☐ Shampoo and conditioner\n'), text.slice(-120));
  assert.doesNotMatch(text.split('TO BUY THERE')[0], /Shampoo and conditioner/);
  // Coming home: no last things, nothing to buy there.
  const home = listText('Lisbon', textGroups(M.mark(d, 't1', 'p:s-clothes-belt', 1), d.trips.t1, 'back'));
  assert.doesNotMatch(home, /pack it last|TO BUY THERE/i);
  // Read back: packed last as it was, the dog bag packed last, and what's to buy there things on their own, not a bag.
  const back = parsePaste(text), item = n => back.items.find(x => x.name === n), bag = n => back.bags.find(b => b.name === n);
  assert.equal(item('Phone charger').last, true);
  assert.equal(item('Belt').last, true);
  assert.equal('last' in item('Headphones'), false);
  assert.equal(bag('Dog bag').last, true);
  assert.equal('last' in bag('Electronics'), false);
  assert.equal(bag('To buy there'), undefined, 'no bag called To buy there');
  assert.deepEqual(back.items.filter(x => x.bag === bag('Not in a bag').id).map(x => x.name), ['Toothpaste', 'Shampoo and conditioner']);
  assert.deepEqual(back.bags.map(b => b.name).slice(-3), ['Dog bag', 'Not in a bag', 'Leaving the house']);
  // Sorted into bags, they're the Liquids bag's again; used instead, packed last is on My list.
  const sorted = sortLoose(back).list;
  assert.deepEqual(sorted.items.filter(x => /Toothpaste|Shampoo/.test(x.name)).map(x => sorted.bags.find(b => b.id === x.bag).name), ['Liquids bag', 'Liquids bag']);
  const used = M.replaceList(M.setPref(starter(), 'home', 'US'), sorted);
  assert.equal(M.items(used).find(x => x.name === 'Belt').last.v, true);
  assert.equal(M.bags(used).find(b => b.name === 'Dog bag').last.v, true);
  // Added to the list it came from: nothing new.
  assert.deepEqual(M.items(M.addList(d, back)).length, M.items(d).length);
  // A note typed by hand in a list of jobs is just words.
  assert.equal(parsePaste('Leaving the house:\n- Chargers out (pack it last)').items[0].name, 'Chargers out (pack it last)');
});

test('a plug adapter turned on by hand copies as text with its sockets, or with nothing, and reads back as itself', () => {
  const adapter = (d, id) => textGroups(d, d.trips[id]).flatMap(g => g.rows).find(r => r.name === 'Plug adapter');
  const CHICAGO = { name: 'Chicago', admin: 'Illinois', country: 'United States', cc: 'US', lat: 41.85, lon: -87.65 };
  const MEXICO = { name: 'Mexico City', admin: 'Mexico City', country: 'Mexico', cc: 'MX', lat: 19.4285, lon: -99.1277 };
  let d = M.setPref(starter(), 'home', 'US');
  // At home, and a place typed in without looking it up: no sockets to name, so no note.
  d = M.setCond(M.putTrip(d, { id: 'home', start: T, end: add(T, 4), travel: 'fly', place: CHICAGO }), 'home', 'plug', true);
  d = M.setCond(M.putTrip(d, { id: 'typed', start: T, end: add(T, 4), travel: 'fly', place: { name: 'Grandma’s' } }), 'typed', 'plug', true);
  // US plugs fit in Mexico, and Different plugs is on anyway: the sockets there.
  d = M.setCond(M.putTrip(d, { id: 'fits', start: T, end: add(T, 4), travel: 'fly', place: MEXICO }), 'fits', 'plug', true);
  assert.equal(adapter(d, 'home').note, '');
  assert.equal(adapter(d, 'typed').note, '');
  assert.equal(adapter(d, 'fits').note, 'Type A/B, 127 V');
  // The trip itself still says why it's on.
  assert.equal(conditions(d, d.trips.fits).why.plug, 'You turned this on');
  for (const id of ['home', 'typed', 'fits']) {
    const back = parsePaste(listText('Trip', textGroups(d, d.trips[id])));
    assert.deepEqual(back.items.filter(x => /adapter/i.test(x.name)).map(x => x.name), ['Plug adapter'], id);
  }
});

test('a copy as text reads back what’s by the day by its own note, so socks that aren’t stay as many as they were', () => {
  let d = M.setPref(starter(), 'home', 'US');
  // Names the first guess makes one a day, here not by the day: just one, and two.
  d = M.putItem(d, { id: 'cs', name: 'Compression socks', bag: 's-clothes' });
  d = M.putItem(d, { id: 'ut', name: 'Undershirt', bag: 's-clothes' });
  d = M.putItem(d, { id: 'gs', name: 'Grip socks', bag: 's-clothes', qty: 2 });
  d = M.putTrip(d, { id: 't1', start: T, end: add(T, 6), travel: 'fly', place: LISBON });
  const text = listText('Lisbon', textGroups(d, d.trips.t1));
  assert.match(text, /\n☐ Socks ×7 \(one a day\)\n/);
  assert.match(text, /\n☐ Compression socks\n☐ Undershirt\n☐ Grip socks ×2\n/);
  const back = parsePaste(text), got = n => { const x = back.items.find(y => y.name === n); return [x.per, x.qty]; };
  assert.deepEqual(['Compression socks', 'Undershirt', 'Grip socks', 'Socks'].map(got), [['', 1], ['', 1], ['', 2], ['day', 1]]);
  const byDay = list => list.filter(x => x.per === 'day').map(x => x.name).sort();
  assert.deepEqual(byDay(back.items), byDay(M.items(d)), 'one a day as on the list, and nothing else');
  // Coming home too.
  d = M.mark(M.mark(d, 't1', 'p:cs', 1), 't1', 'p:s-clothes-socks', 1);
  assert.deepEqual(parsePaste(listText('Lisbon', textGroups(d, d.trips.t1, 'back'))).items.filter(x => /socks/i.test(x.name)).map(x => [x.name, x.per]), [['Socks', 'day'], ['Compression socks', '']]);
  // A list with no "(… a day)" anywhere (typed, from another app, or copied before the note) keeps the first guess:
  // socks come one a day, with boxes or without.
  for (const list of ['Clothes\n☐ Socks\n☐ Compression socks', 'Weekend\n\nCLOTHES\n☑ Socks\n☐ Compression socks', 'Clothes:\n- Socks\n- Compression socks']) {
    assert.deepEqual(parsePaste(list).items.map(x => [x.name, x.per]), [['Socks', 'day'], ['Compression socks', 'day']], list);
  }
});

test('pasted lists: bullets, boxes and numbers under a heading without one', () => {
  for (const mark of ['•', '*', '+', '☐', '–', '-', '□', '1.', '1)', '- [ ]']) {
    assert.equal(shape(`Toiletries\n${mark} Toothbrush\n${mark} Floss\nElectronics\n${mark} Phone charger`), 'Toiletries: Toothbrush, Floss | Electronics: Phone charger', mark);
  }
  // Nested with two spaces.
  assert.equal(shape('* Toiletries\n  * Toothbrush\n* Passport'), 'Toiletries: Toothbrush | Not in a bag: Passport');
  assert.equal(shape('- Toiletries\n  - Toothbrush\n- Passport'), 'Toiletries: Toothbrush | Not in a bag: Passport');
  // A heading ending in a colon keeps the lines after it, with a box or without.
  assert.equal(shape('Electronics:\nHeadphones\n☐ Charger\nToiletries\n- Toothbrush'), 'Electronics: Headphones, Charger | Toiletries: Toothbrush');
  assert.equal(shape('Toiletries:\n- Toothbrush\nElectronics\n- Charger'), 'Toiletries: Toothbrush | Electronics: Charger');
  // All with bullets: a flat list.
  assert.equal(shape('• Passport\n• Wallet'), 'Not in a bag: Passport, Wallet');
});

test('pasted lists: Markdown headings, bold headings and + bullets', () => {
  assert.equal(shape('## Toiletries\n* Toothbrush\n* Floss\n## Electronics\n* Phone charger'), 'Toiletries: Toothbrush, Floss | Electronics: Phone charger');
  assert.equal(shape('### Toiletries\nToothbrush\nFloss\n### Electronics\nCharger'), 'Toiletries: Toothbrush, Floss | Electronics: Charger');
  assert.equal(shape('**Toiletries**\n- Toothbrush\n__Electronics:__\n- Charger'), 'Toiletries: Toothbrush | Electronics: Charger');
  assert.equal(shape('Toiletries:\n+ Toothbrush\n+ Floss'), 'Toiletries: Toothbrush, Floss');
  // Several "# " lines are headings, not a title.
  assert.equal(shape('# Toiletries\n- Toothbrush\n# Electronics\n- Charger'), 'Toiletries: Toothbrush | Electronics: Charger');
});

test('pasted lists: an emoji in front of a heading is its icon', () => {
  const l = parsePaste('🧴 Liquids:\n- Shampoo\n🔌 Tech\n- Charger\n## 🏖️ Beach\n- Towel');
  assert.deepEqual(l.bags.map(b => `${b.icon} ${b.name}`), ['🧴 Liquids', '🔌 Tech', '🏖️ Beach']);
  assert.deepEqual(l.bags.map(b => b.id), ['b-liquids', 'b-tech', 'b-beach']);
});

test('pasted lists: blank-line blocks and ALL-CAPS headings, when nothing else makes a bag', () => {
  assert.equal(shape('Toiletries\nToothbrush\nToothpaste\n\nElectronics\nPhone charger\nHeadphones\n\nPassport'), 'Toiletries: Toothbrush, Toothpaste | Electronics: Phone charger, Headphones | Not in a bag: Passport');
  assert.equal(shape('TOILETRIES\nToothbrush\nToothpaste\nELECTRONICS\nPhone charger'), 'Toiletries: Toothbrush, Toothpaste | Electronics: Phone charger');
  // Not when something else made a bag, nor for one all-caps line, nor for ID or USB.
  assert.equal(shape('Toiletries:\nToothbrush\n\nPassport\nWallet'), 'Toiletries: Toothbrush, Passport, Wallet');
  assert.equal(shape('PACKING LIST\nToothbrush\nUSB\nCharger\nID\nWallet'), 'Not in a bag: PACKING LIST, Toothbrush, USB, Charger, ID, Wallet');
  // The same text gives the same ids.
  const text = 'TOILETRIES\nToothbrush\n\nELECTRONICS\nCharger';
  assert.deepEqual(parsePaste(text), parsePaste(text));
});

test('a flat pasted list sorted into the starter list’s bags, by name and icon, and what fits none stays loose', () => {
  const keep = parsePaste('Toothbrush\nFloss\nRazor\nShampoo\nToothpaste\nSunscreen\nPhone charger\nCables\nHeadphones\nPassport\nWallet\nID\nKeys\nSocks\nShirts\nShoes\nSunglasses\nSnacks\nBook\nKayak paddles\nContact lens solution\nContacts\nHair ties\nAddress book\niPads\nMalaria tablets\nTablet');
  const { list, placed, left } = sortLoose(keep);
  const inBags = l => l.bags.map(b => [b.icon, b.name, l.items.filter(x => x.bag === b.id).map(x => x.name)]);
  assert.deepEqual(inBags(list), [
    ['🧴', 'Liquids bag', ['Shampoo', 'Toothpaste', 'Sunscreen', 'Contact lens solution']],
    ['🪥', 'Toiletries bag', ['Toothbrush', 'Floss', 'Razor', 'Contacts', 'Hair ties', 'Malaria tablets']],
    ['🔌', 'Electronics', ['Phone charger', 'Cables', 'Headphones', 'iPads', 'Tablet']],
    ['🛂', 'Documents and money', ['Passport', 'Wallet', 'ID', 'Keys']],
    ['👕', 'Clothes', ['Socks', 'Shirts', 'Shoes']],
    ['🎒', 'Day bag', ['Sunglasses', 'Snacks', 'Book', 'Address book']],
    ['🧳', 'Not in a bag', ['Kayak paddles']],
  ]);
  assert.deepEqual([placed, left], [26, 1]);
  // Tablets are medicine, a tablet is a screen.
  // The same names and icons as the starter list's bags, so it lines up with it: added to the starter list, the
  // bags are its own, and only what's new comes in.
  const starterBags = starterList().bags;
  for (const b of list.bags.slice(0, -1)) assert.ok(starterBags.some(s => s.name === b.name && s.icon === b.icon), b.name);
  const both = M.addList(starter(), list);
  assert.equal(M.bags(both).length, M.bags(starter()).length + 1, 'only Not in a bag is new');
  assert.ok(M.items(both, 's-electronics').some(x => x.name === 'Cables'));
  // Guesses and counts stay with each thing; ids stay too.
  assert.deepEqual(list.items.map(x => [x.id, x.when, x.per]), keep.items.map(x => [x.id, x.when, x.per]));
  // A list with bags of its own: the things go in its bag of the same name, or its only one with the same icon.
  const own = sortLoose(parsePaste('Toiletries:\n- Floss\nAttire:\n- Belt\n\nToothbrush\nSocks\nHeadphones'));
  assert.deepEqual(inBags(own.list).map(([, n, its]) => [n, its]), [['Toiletries', ['Floss', 'Toothbrush']], ['Attire', ['Belt', 'Socks']], ['Electronics', ['Headphones']]]);
  assert.equal(own.left, 0, 'Not in a bag goes once it’s empty');
  // Nothing to sort, or nothing it knows: the list as it was.
  const bagged = parsePaste('Toiletries:\n- Floss');
  assert.equal(sortLoose(bagged).list, bagged);
  assert.deepEqual([sortLoose(parsePaste('Kayak paddles\nFishing rod')).placed, sortLoose(parsePaste('Kayak paddles\nFishing rod')).left], [0, 2]);
});

test('guesses', () => {
  assert.deepEqual(guess('Work Visa card').when, []);
  assert.deepEqual(guess('Passport').when, ['abroad']);
  assert.deepEqual(guess('Rain jacket').when, ['rain']);
  assert.equal(guess('Underwear').per, 'day');
});

test('a count typed with a thing is its How many, not part of its name', () => {
  const l = parsePaste('Clothes:\n- Socks x5\n- 3 T-shirts\n- Shorts (2)\n- 2x jeans\n- 5 pairs of underwear\n- Hats ×2\n- Underwear\nToiletries:\n- 100 ml shampoo\n- 3-1-1 bag\n- 2-in-1 charger\n- 4G hotspot\n- Floss x40');
  const got = Object.fromEntries(l.items.map(x => [x.name, `${x.qty}${x.per ? ' a day' : ''}`]));
  assert.deepEqual(got, {
    'Socks': '5', 'T-shirts': '3', 'Shorts': '2', 'Jeans': '2', 'Underwear': '1 a day', 'Hats': '2',
    '100 ml shampoo': '1', '3-1-1 bag': '1', '2-in-1 charger': '1', '4G hotspot': '1', 'Floss': '20',
  });
  // "5 pairs of underwear" and "Underwear" are two lines of the same name: both stay, the first with its count.
  assert.deepEqual(l.items.filter(x => x.name === 'Underwear').map(x => `${x.qty}${x.per}`), ['5', '1day']);
  // A job keeps its words: jobs have no How many.
  assert.deepEqual(parsePaste('Leaving the house:\n- 2 bins out\n- Plants x3').items.map(x => `${x.name} ${x.qty}`), ['2 bins out 1', 'Plants x3 1']);
});

test('first guesses, name by name: nothing everyday left off a trip by a word inside another', () => {
  // name | when (or "day" for one a day; nothing for always)
  const table = `Toothbrush|
    Skincare|
    Skin care|
    Skirt|
    Hair tie|
    Hair ties|
    Tie|dressy
    Suit|dressy
    Dress shoes|dressy
    Dress shirt|dressy
    USB-C adapter|
    USB adapter|
    HDMI adapter|
    Headphone adapter|
    Lightning adapter|
    Plug adapter|plug
    Travel adapter|plug
    Voltage converter|plug
    Visa|abroad
    Visa paperwork|abroad
    Visa debit card|
    Work Visa card|
    Passport|abroad
    Ski goggles|snow
    Ski jacket|snow
    Ski socks|snow
    Skis|snow
    Snow boots|snow
    Swim goggles|swim hot
    Goggles|swim hot
    Swimsuit|swim hot
    Wetsuit|swim
    Snorkel|swim
    Beach towel|swim
    Slides|hot swim
    Pool slides|hot swim
    Presentation slides|
    Sandals|hot swim
    Sneakers|
    Running shoes|gym
    Gym clothes|gym
    Trail mix|
    Trail shoes|outdoors
    Hiking boots|outdoors
    Bug spray|outdoors
    Mosquito repellent|outdoors
    Rain boots|rain
    Waterproof jacket|rain
    Rain jacket|rain
    Umbrella|rain
    Sun hat|sun hot
    Sunscreen|sun uv hot swim
    SPF 50|sun uv hot swim
    After-sun lotion|sun hot swim
    Aloe vera gel|sun hot swim
    Neck pillow|fly
    Travel pillow|fly
    Sweatshirt|cool cold
    Jumper|cool cold
    Sweater|cool cold
    Long johns|cold
    Gloves|cold
    Laptop|
    Socks|day
    Underwear|day
    T-shirts|day
    Shirts|day
    Tank tops|day
    Badge|work`.split('\n').map(l => l.trim().split('|'));
  for (const [name, want] of table) {
    const g = guess(name);
    assert.equal(g.per === 'day' ? 'day' : g.when.join(' '), want, name);
  }
});

test('no lookbehind in a pattern: Safari before 16.4 can’t read one, and the page wouldn’t load at all', async () => {
  const { readdir, readFile } = await import('node:fs/promises');
  const dir = new URL('../js/', import.meta.url);
  for (const f of await readdir(dir)) assert.doesNotMatch(await readFile(new URL(f, dir), 'utf8'), /\(\?<[!=]/, f);
});

test('bags: which kind, and which icon', () => {
  for (const n of ['Leaving the house', 'Before we go', 'Before leaving', 'To do before leaving', 'Before departure', 'Lock up']) assert.equal(bagKind(n), 'leave', n);
  for (const n of ['Leaving the hotel', 'Check out of the hotel', 'Hotel checkout', 'Checkout', 'Check-out', 'Leaving the cabin', 'Leaving the vacation rental', 'Leaving the Airbnb', 'Before leaving the hotel']) assert.equal(bagKind(n), 'back', n);
  for (const n of ['Checked bag', 'Toiletries', 'Day of travel']) assert.equal(bagKind(n), 'bag', n);
  const icons = { 'Toiletries': '🪥', 'Toiletries bag': '🪥', 'Liquids': '🧴', 'Liquid toiletries': '🧴', 'Wash bag': '🧴', 'Workout bag': '🏋️', 'Gym bag': '🏋️', 'Work bag': '💼', 'Homework': '🧳', 'Footwear': '👟', 'Clothes': '👕', 'Meds': '💊', 'Camping gear': '🏕️', 'Golf': '⛳', 'Ski gear': '🎿', 'Skin care': '🧳', 'Certificates': '🧳', 'Communication': '🧳', 'Dog stuff': '🐶', 'Tech': '🔌', 'Docs': '🛂' };
  for (const [n, icon] of Object.entries(icons)) assert.equal(bagIcon(n), icon, n);
  assert.equal(bagIcon('Leaving the vacation rental', bagKind('Leaving the vacation rental')), '🏨');
  // A bag for the car gets the car; a carry-on, a car charger and the car's snacks don't.
  for (const n of ['Car', 'Car bag', 'In the car', 'Road trip', 'Trunk']) assert.equal(bagIcon(n), '🚗', n);
  assert.equal(bagIcon('Carry-on'), '🧳');
  assert.equal(bagIcon('Car chargers'), '🔌');
  assert.equal(bagIcon('Car snacks'), '🍫');
});

test('a list survives a link', async () => {
  const doc = M.putItem(starter(), { id: 's-clothes-belt', name: 'Belt', when: ['dressy'], note: 'the brown one' });
  const list = M.listOf(doc);
  const code = await encodeList(list);
  assert.match(code, /^[\w-]+$/);
  const back = await decodeList(code);
  assert.deepEqual(back.bags.map(b => b.id), list.bags.map(b => b.id));
  assert.equal(back.items.find(x => x.id === 's-clothes-belt').note, 'the brown one');
  await assert.rejects(decodeList('nonsense'));
});

test('links with an odd shape, or from another app, say what’s wrong', async () => {
  const pack = async obj => {
    const packed = new Uint8Array(await new Response(new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    return btoa(String.fromCharCode(...packed)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const bags = [{ id: 'b1', name: 'Day bag' }, null, 7, 'Bag'];
  for (const odd of [{ tags: { a: 1 } }, { items: 'Socks' }, { items: { i1: { name: 'Socks', bag: 'b1' } }, tags: 3 }]) {
    const l = await decodeList(await pack({ app: 'carry-on', list: 1, bags, ...odd }));
    assert.deepEqual([l.bags.map(b => b.name), l.items, l.tags], [['Day bag'], [], []]);
  }
  await assert.rejects(decodeList(await pack({ app: 'brickyard', list: 1, sets: [] })), { message: 'That link is for another app, not Carry On.' });
  const cut = { message: 'That link doesn’t hold a Carry On list. It may have been cut short.' };
  for (const code of ['nonsense', '', (await encodeList({ bags: [] })).slice(0, 12), await pack({ list: 1, bags: [] }), await pack({ app: 'carry-on', bags: {} })]) await assert.rejects(decodeList(code), cut);
});

test('a trip as a calendar file: its days, an alert the evening before, and the same event when saved again', () => {
  let d = M.putTrip(M.blankDoc(), { id: 't1', name: 'Sam’s wedding; the long weekend, Lisbon', start: '2026-11-13', end: '2026-11-16', place: LISBON });
  const url = 'https://carry-on.junkdrawer.works/#/trip/t1';
  const ics = tripCalendar(d.trips.t1, { name: 'Sam’s wedding; the long weekend, Lisbon', where: 'Lisbon, Portugal', url, now: Date.UTC(2026, 9, 27, 12, 0, 0) });
  assert.ok(ics.endsWith('\r\n') && !/[^\r]\n/.test(ics), 'every line ends in CRLF');
  // Each line 75 octets at most; unfolded, the lines read back whole.
  for (const l of ics.split('\r\n')) assert.ok(new TextEncoder().encode(l).length <= 75, l);
  const lines = ics.replace(/\r\n /g, '').split('\r\n');
  const get = k => lines.find(l => l.startsWith(k + ':') || l.startsWith(k + ';'));
  assert.equal(lines[0], 'BEGIN:VCALENDAR');
  assert.equal(get('UID'), 'UID:t1@carry-on.junkdrawer.works');
  assert.equal(get('DTSTAMP'), 'DTSTAMP:20261027T120000Z');
  assert.equal(get('DTSTART'), 'DTSTART;VALUE=DATE:20261113');
  assert.equal(get('DTEND'), 'DTEND;VALUE=DATE:20261117', 'the day after the last');
  assert.equal(get('SUMMARY'), 'SUMMARY:Sam’s wedding\\; the long weekend\\, Lisbon');
  assert.equal(get('LOCATION'), 'LOCATION:Lisbon\\, Portugal');
  assert.equal(get('URL'), 'URL:' + url);
  assert.equal(get('DESCRIPTION'), 'DESCRIPTION:Your packing list: ' + url);
  // The alert: 7 pm the evening before the first all-day day.
  const alarm = lines.slice(lines.indexOf('BEGIN:VALARM'), lines.indexOf('END:VALARM') + 1);
  assert.deepEqual(alarm, ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Pack for Sam’s wedding\\; the long weekend\\, Lisbon', 'TRIGGER:-PT5H', 'END:VALARM']);
  assert.equal(lines.at(-2), 'END:VCALENDAR');
  // Saved again after the dates change: the same event, a later sequence.
  const seq = c => +c.replace(/\r\n /g, '').split('\r\n').find(l => l.startsWith('SEQUENCE:')).slice(9);
  const moved = M.putTrip(d, { id: 't1', end: '2026-11-17' });
  moved.trips.t1.t = d.trips.t1.t + 5000; // a few seconds later
  const again = tripCalendar(moved.trips.t1, { name: 'Lisbon', url });
  assert.match(again, /\r\nUID:t1@carry-on\.junkdrawer\.works\r\n/);
  assert.match(again, /\r\nDTEND;VALUE=DATE:20261118\r\n/);
  assert.ok(seq(again) > seq(ics) && seq(ics) > 0 && seq(again) < 2 ** 31);
  // No place, no location; a name with letters of more than one byte folds between them.
  assert.doesNotMatch(again, /LOCATION/);
  const long = tripCalendar(moved.trips.t1, { name: 'Reykjavík, Akureyri, Höfn, Vík, Selfoss and the whole of the south coast of Ísland', url });
  for (const l of long.split('\r\n')) assert.ok(new TextEncoder().encode(l).length <= 75);
  assert.match(long.replace(/\r\n /g, ''), /\r\nSUMMARY:Reykjavík\\, Akureyri\\, Höfn\\, Vík\\, Selfoss and the whole of the south coast of Ísland\r\n/);
});

test('a trip as a Google Calendar link: its name, its days and its link, and nothing else', () => {
  const d = M.putTrip(M.blankDoc(), { id: 't1', name: 'Sam’s wedding & the weekend', start: '2026-12-30', end: '2027-01-02', place: LISBON });
  const url = 'https://carry-on.junkdrawer.works/#/trip/t1';
  const link = new URL(googleCalendarLink(d.trips.t1, { name: 'Sam’s wedding & the weekend', url }));
  assert.equal(link.origin + link.pathname, 'https://calendar.google.com/calendar/render');
  assert.deepEqual(Object.fromEntries(link.searchParams), {
    action: 'TEMPLATE',
    text: 'Sam’s wedding & the weekend',
    // All day, the end the day after the last, as in the file; into the next year.
    dates: '20261230/20270103',
    details: 'Your packing list: ' + url,
    crm: 'AVAILABLE',
  });
  assert.doesNotMatch(link.href, /Lisbon|Portugal|38\.7/, 'not the place');
});

test('ticks on too few: a longer trip, a higher laundry limit or a higher How many', () => {
  const ticked = ['p:s-clothes-socks', 'p:s-clothes-underwear', 'p:s-toiletries-toothbrush', 'p:s-clothes-belt'];
  let doc = M.setPref(starter(), 'home', 'US');
  doc = trip(doc, { place: { name: 'Chicago', cc: 'US', country: 'United States' } }); // 5 days
  doc = M.markAll(doc, 't1', ticked, 1);
  // Two days later back: socks and underwear go from 5 to 7, ticked; shirts grow too but weren't ticked.
  const longer = M.putTrip(doc, { id: 't1', end: add(T, 6) });
  assert.deepEqual(grown(doc, longer, 't1').sort(), ['p:s-clothes-socks', 'p:s-clothes-underwear']);
  // A shorter trip needs fewer: nothing.
  assert.deepEqual(grown(doc, M.putTrip(doc, { id: 't1', end: add(T, 2) }), 't1'), []);
  assert.deepEqual(grown(doc, doc, 't1'), []);
  // A laundry limit of 3 on a 5-day trip, then 4: more of each.
  const three = M.setPref(doc, 'laundry', 3);
  assert.deepEqual(grown(three, M.setPref(three, 'laundry', 4), 't1').sort(), ['p:s-clothes-socks', 'p:s-clothes-underwear']);
  // A higher limit past the trip's length changes nothing.
  assert.deepEqual(grown(doc, M.setPref(doc, 'laundry', 9), 't1'), []);
  // How many goes up for one thing; down for another.
  const belts = M.putItem(doc, { id: 's-clothes-belt', qty: 2 });
  assert.deepEqual(grown(doc, belts, 't1'), ['p:s-clothes-belt']);
  assert.deepEqual(grown(belts, doc, 't1'), []);
  // One a day instead of just one.
  assert.deepEqual(grown(doc, M.putItem(doc, { id: 's-toiletries-toothbrush', per: 'day' }), 't1'), ['p:s-toiletries-toothbrush']);
  // Only ticks: an unticked thing that grows isn't named, and a trip that's gone has none.
  assert.ok(!grown(doc, longer, 't1').includes('p:s-clothes-shirts'));
  assert.deepEqual(grown(doc, M.removeTrip(longer, 't1'), 't1'), []);
});

test('a tick says how many it was for, so one for fewer, merged from another phone, shows unticked: 5 packed, 7 now', () => {
  const start = add(dayOf(), 3);
  const base = M.putTrip(starter(), { id: 't1', start, end: add(start, 4), travel: 'fly' });
  const row = (d, id = 's-clothes-socks') => plan(d, d.trips.t1, 'go').groups.flatMap(g => g.rows).find(r => r.id === id);
  assert.equal(row(base).qty, 5);
  // One phone ticks Socks ×5; the other, before they sync, makes the trip two days longer, or two a day.
  const a = tick(base, 't1', row(base));
  assert.deepEqual([a.trips.t1.marks['p:s-clothes-socks'].v, a.trips.t1.marks['q:s-clothes-socks'].v], [1, 5]);
  assert.equal(a.trips.t1.marks['p:s-clothes-socks'].t, a.trips.t1.marks['q:s-clothes-socks'].t, 'one time for both');
  for (const [what, change, now] of [['two days longer', d => M.putTrip(d, { id: 't1', end: add(start, 6) }), 7], ['two a day', d => M.putItem(d, { id: 's-clothes-socks', qty: 2, per: 'day' }), 10]]) {
    later();
    const b = change(base);
    for (const m of [M.mergeDocs(a, b), M.mergeDocs(b, a), M.mergeDocs(a, b, { first: true })]) {
      const r = row(m);
      assert.deepEqual([r.qty, r.done, r.short], [now, false, 5], `${what}: unticked, 5 packed`);
      assert.equal(plan(m, m.trips.t1, 'back').groups.flatMap(g => g.rows).some(x => x.id === 's-clothes-socks'), true, `${what}: still packed, coming home`);
      later();
      assert.equal(row(tick(m, 't1', r)).done, true, `${what}: ticked again, for ${now}`);
    }
  }
  // Ticks without a count (a thing that comes one, a job, a tick from before counts) are as they were.
  const plain = M.mark(M.mark(base, 't1', 'p:s-documents-passport', 1), 't1', 'p:s-clothes-socks', 1);
  later();
  const longer = M.mergeDocs(plain, M.putTrip(base, { id: 't1', end: add(start, 6) }));
  assert.equal(row(longer).done, true, 'a tick with no count stands for as many as the list asks for');
  assert.equal(tick(base, 't1', row(base, 's-electronics-phone-charger')).trips.t1.marks['q:s-electronics-phone-charger'], undefined, 'one of a thing has no count');
  // A copy of Carry On from before counts drops them as it reads a trip; a tick it makes counts for as many as the
  // list asks for, and the counts it doesn't know survive its saving the trip.
  const older = d => JSON.parse(JSON.stringify(d), (k, v) => (/^q:/.test(k) ? undefined : v));
  const m = M.mergeDocs(a, M.putTrip(base, { id: 't1', end: add(start, 6) }));
  assert.equal(M.mergeDocs(m, older(m)).trips.t1.marks['q:s-clothes-socks'].v, 5, 'kept through an older copy');
  later();
  const theirs = M.mark(older(m), 't1', 'p:s-clothes-socks', 1);
  for (const x of [M.mergeDocs(m, theirs), M.mergeDocs(theirs, m)]) assert.equal(row(x).done, true, 'ticked on the older copy: for 7');
  // On a trip under way, what was ticked going stays ticked, as it does when the trip gets longer here.
  const now = { ...m, trips: { ...m.trips, t1: { ...m.trips.t1, start: add(dayOf(), -1) } } };
  assert.equal(row(now).done, true, 'under way');
  assert.equal(shortOf(m.trips.t1, row(m), add(start, 1)), 0, 'and from its first day');
  // A trip made longer here still unticks a tick with a count, with its toast (app.js applyCounting).
  assert.deepEqual(grown(a, M.putTrip(a, { id: 't1', end: add(start, 6) }), 't1'), ['p:s-clothes-socks']);
  assert.deepEqual(grown(m, M.putItem(m, { id: 's-clothes-socks', qty: 2, per: 'day' }), 't1'), ['p:s-clothes-socks'], 'one for fewer already, too');
  // A count is a whole number up to 1820, or 0 for none.
  const junk = M.cleanTrip({ ...a.trips.t1, marks: { 'q:a': { v: 4000, t: 1 }, 'q:b': { v: 'x', t: 1 }, 'q:c': { v: 0, t: 1 }, 'q:d': { v: 2.6, t: 1 } } });
  assert.deepEqual(junk.marks, { 'q:a': { v: 1820, t: 1 }, 'q:c': { v: 0, t: 1 }, 'q:d': { v: 3, t: 1 } });
  // The most a thing can come stays ticked once saved and read back, as from Google Drive or after a reload: twenty a
  // day (from a pasted list) at the longest laundry limit, and every day of the longest trip, 91 days.
  for (const [what, end, every, n] of [['the longest laundry limit', 40, false, 600], ['every day of the longest trip', 90, true, M.MOST]]) {
    const most = M.setPref(M.putItem(M.putTrip(base, { id: 't1', end: add(start, end) }), { id: 's-clothes-socks', qty: 20, per: 'day', every }), 'laundry', 30);
    const ticked = tick(most, 't1', row(most)), read = M.cleanDoc(JSON.parse(M.canon(ticked)));
    assert.deepEqual([row(read).qty, row(read).done, row(read).short], [n, true, undefined], `${what}: ticked for ${n}, read back`);
  }
});

test('Undo puts a bag’s ticks back as they were, a tick for fewer still for fewer', () => {
  const start = add(dayOf(), 3);
  let d = M.putTrip(starter(), { id: 't1', start, end: add(start, 4), travel: 'fly' });
  const rows = x => plan(x, x.trips.t1, 'go').groups.find(g => g.bag.id === 's-clothes').rows;
  d = tick(d, 't1', rows(d).find(r => r.id === 's-clothes-socks'));
  later();
  d = M.mergeDocs(d, M.putTrip(d, { id: 't1', end: add(start, 6), t: d.trips.t1.t }));
  d = M.putTrip(d, { id: 't1', end: add(start, 6) });
  d = M.markAll(d, 't1', ['p:s-clothes-belt'], 1);
  const was = Object.fromEntries(rows(d).flatMap(r => [r.key, 'q:' + r.id]).map(k => [k, d.trips.t1.marks[k]]));
  const before = rows(d).map(r => [r.name, r.done, r.short || 0]);
  assert.ok(before.some(([, done, short]) => !done && short), `a tick for fewer: ${before}`);
  later();
  const all = rows(d).reduce((x, r) => tick(x, 't1', r), d);
  assert.ok(rows(all).every(r => r.done), 'all packed');
  later();
  assert.deepEqual(rows(M.marksBack(all, 't1', was)).map(r => [r.name, r.done, r.short || 0]), before, 'back as they were');
});

test('one a day stops at the laundry limit, and the row says so', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = trip(doc, { place: { name: 'Chicago', cc: 'US', country: 'United States' } }); // 5 days
  const row = (d, name) => plan(d, d.trips.t1).groups.flatMap(g => g.rows).find(r => r.name === name);
  assert.deepEqual([row(doc, 'Socks').qty, row(doc, 'Socks').capped], [5, false], 'under the limit of 7');
  doc = M.setPref(doc, 'laundry', 5);
  assert.equal(row(doc, 'Socks').capped, false, 'a limit the same as the days');
  doc = M.setPref(doc, 'laundry', 4);
  assert.deepEqual([row(doc, 'Socks').qty, row(doc, 'Socks').capped], [4, true]);
  assert.equal(row(doc, 'Belt').capped, false, 'not one a day');
});

test('two or three for each day, still stopped at the laundry limit', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = M.putTrip(doc, { id: 't1', start: T, end: add(T, 2), travel: 'drive', place: { name: 'Chicago', cc: 'US', country: 'United States' } }); // 3 days
  const row = (d, name) => plan(d, d.trips.t1).groups.flatMap(g => g.rows).find(r => r.name === name);
  assert.deepEqual([row(doc, 'Socks').qty, row(doc, 'Socks').daily], [3, 1], 'one a day, as every one saved so far is');
  doc = M.putItem(doc, { id: 's-clothes-socks', qty: 2 });
  assert.deepEqual([row(doc, 'Socks').qty, row(doc, 'Socks').daily, row(doc, 'Socks').capped], [6, 2, false], 'two kids on a 3-day weekend');
  // A week with the laundry limit of 7, then ten days: 14 either way.
  const week = M.putTrip(doc, { id: 't1', end: add(T, 6) }), ten = M.putTrip(doc, { id: 't1', end: add(T, 9) });
  assert.equal(row(week, 'Socks').qty, 14);
  assert.deepEqual([row(ten, 'Socks').qty, row(ten, 'Socks').capped], [14, true]);
  assert.equal(row(M.putItem(ten, { id: 's-clothes-socks', qty: 3 }), 'Socks').qty, 21);
  // Two a day instead of one: a tick on one a day is too few now.
  let one = M.mark(M.putItem(doc, { id: 's-clothes-socks', qty: 1 }), 't1', 'p:s-clothes-socks', 1);
  assert.deepEqual(grown(one, M.putItem(one, { id: 's-clothes-socks', qty: 2 }), 't1'), ['p:s-clothes-socks']);
  // It keeps through cleaning and a link.
  assert.deepEqual([M.cleanItem(doc.items['s-clothes-socks']).per, M.cleanItem(doc.items['s-clothes-socks']).qty], ['day', 2]);
  assert.deepEqual(M.listOf(doc).items.find(x => x.id === 's-clothes-socks'), { id: 's-clothes-socks', name: 'Socks', bag: 's-clothes', qty: 2, per: 'day' });
});

test('jobs to do ahead: their own group before the trip, due days before, not for the morning, and an older copy keeps them', () => {
  const t0 = realToday();
  // A job saved before reads back, and saves, exactly as it was; junk reads as nothing; more than two weeks is two.
  const saved = { id: 'i1', name: 'Stop the mail', bag: 'b1', order: 0, when: [], unless: [], qty: 1, per: '', note: '', t: 5 };
  assert.equal(M.canon(M.cleanItem(saved)), M.canon(saved));
  for (const junk of ['yes', true, { v: 'x' }, null, [], NaN, { v: Infinity }]) assert.equal('ahead' in M.cleanItem({ ...saved, ahead: junk }), false);
  assert.deepEqual(M.cleanItem({ ...saved, ahead: { v: 30, t: 9 } }).ahead, { v: 14, t: 9 });
  let d = M.setPref(starter(), 'home', 'US');
  d = M.putItem(d, { id: 's-leave-water-the-plants', ahead: 3 });
  d = M.putItem(d, { id: 'i-mail', name: 'Stop the mail', bag: 's-leave', ahead: 7 });
  assert.deepEqual(d.items['i-mail'].ahead, { v: 7, t: d.items['i-mail'].t });
  assert.equal('ahead' in d.items['s-leave-take-out-the-trash'], false, 'a job that never had it has none');
  d = M.putTrip(d, { id: 'soon', start: add(t0, 10), end: add(t0, 14), travel: 'drive' });
  let p = plan(d, d.trips.soon);
  // In their own group, by the day each is due, and out of Leaving the house.
  assert.deepEqual(p.ahead.rows.map(r => [r.name, r.due, r.key]), [['Stop the mail', add(t0, 3), 'p:i-mail'], ['Water the plants', add(t0, 7), 'p:s-leave-water-the-plants']]);
  assert.equal(p.ahead.bag.name, 'Before you go');
  assert.deepEqual(p.tasks.flatMap(g => g.rows).map(r => r.name), ['Take out the trash', 'Set the thermostat', 'Chargers out of the wall', 'Anything in the fridge', 'Lock the windows and doors']);
  assert.ok(onGoing(d, d.trips.soon, 'i-mail'), 'on the list going');
  // Every bag packed: they count, but not for the morning.
  const bags = p.groups.flatMap(g => g.rows).map(r => r.key), total = p.total;
  d = M.markAll(d, 'soon', bags, 1);
  p = plan(d, d.trips.soon);
  assert.deepEqual([p.done, p.total, p.morning], [bags.length, total, 5]);
  d = M.mark(d, 'soon', 'p:i-mail', 1);
  assert.deepEqual([plan(d, d.trips.soon).done, plan(d, d.trips.soon).morning], [bags.length + 1, 5]);
  // A whole list done ahead: each job by its own, or else the list's.
  const list = M.putBag(d, { id: 's-leave', ahead: 1 });
  p = plan(list, list.trips.soon);
  assert.equal(p.tasks.length, 0);
  assert.deepEqual(p.ahead.rows.map(r => [r.name, r.due]).slice(0, 3), [['Stop the mail', add(t0, 3)], ['Water the plants', add(t0, 7)], ['Take out the trash', add(t0, 9)]]);
  // From the first day on, they're back with the others, and count for the morning.
  const now = M.putTrip(d, { id: 'now', start: t0, end: add(t0, 3), travel: 'drive' });
  p = plan(now, now.trips.now);
  assert.equal(p.ahead, null);
  assert.ok(p.tasks[0].rows.some(r => r.name === 'Stop the mail'));
  // Copy as text lists them first, and Paste a list reads them back as jobs before leaving the house.
  const groups = textGroups(d, d.trips.soon);
  assert.deepEqual([groups[0].name, groups[0].rows.map(r => [r.name, r.done])], ['Before you go', [['Stop the mail', true], ['Water the plants', false]]]);
  const back = parsePaste(listText('Lake · Dec 15 – 19', groups));
  assert.equal(back.bags.find(b => b.name === 'Before you go').kind, 'leave');
  assert.deepEqual(back.items.filter(x => x.bag === back.bags.find(b => b.name === 'Before you go').id).map(x => x.name), ['Stop the mail', 'Water the plants']);
  // A second alert, at 9 am on the day the first is due: three days before, a day before, a week before, and none without.
  const cal = days => tripCalendar(d.trips.soon, { name: 'Lake', url: 'u', ahead: days ? { days, jobs: ['Stop the mail', 'Pay the bills ahead'] } : null });
  assert.deepEqual(cal(3).match(/TRIGGER:.*/g), ['TRIGGER:-PT5H', 'TRIGGER:-P2DT15H']);
  assert.match(cal(3), /DESCRIPTION:Before Lake: Stop the mail and Pay the bills ahead\r\n/);
  assert.deepEqual(cal(1).match(/TRIGGER:.*/g), ['TRIGGER:-PT5H', 'TRIGGER:-PT15H']);
  assert.deepEqual(cal(7).match(/TRIGGER:.*/g), ['TRIGGER:-PT5H', 'TRIGGER:-P6DT15H']);
  assert.deepEqual(cal(0).match(/TRIGGER:.*/g), ['TRIGGER:-PT5H']);
  // A copy of Carry On from before it reads the job without it, counting it for the morning, and saves it so: it stays.
  const older = x => JSON.parse(JSON.stringify(x), (k, v) => (k === 'ahead' ? undefined : v));
  assert.equal(plan(older(d), older(d).trips.soon).ahead, null, 'an older copy has it with the house jobs');
  const lists = M.putBag(d, { id: 's-leave', ahead: 2 });
  for (const [what, change] of [['saved as it was', x => x], ['a new name', x => M.putItem(M.putBag(x, { id: 's-leave', name: 'Closing up' }), { id: 'i-mail', name: 'Hold the mail' })]]) {
    later();
    const b = change(older(lists));
    for (const first of [false, true]) {
      for (const m of [M.mergeDocs(lists, b, { first }), M.mergeDocs(b, lists, { first })]) {
        assert.equal(m.items['i-mail'].ahead?.v, 7, what);
        assert.equal(m.bags['s-leave'].ahead?.v, 2, what);
        assert.equal(m.items['i-mail'].name, b.items['i-mail'].name, what);
        assert.equal(M.mergeDocs(m, older(m)).items['i-mail'].ahead?.v, 7, what);
      }
    }
  }
  // Turned off on one phone after it was set on the other: off, whichever way they merge.
  later();
  const off = M.putItem(d, { id: 'i-mail', ahead: 0 });
  for (const m of [M.mergeDocs(d, off), M.mergeDocs(off, d)]) assert.equal(m.items['i-mail'].ahead.v, 0);
  assert.equal(plan(off, off.trips.soon).ahead.rows.length, 1);
  // It goes with a list: a link, adding, using it instead, and Undo; a list without it, used instead, turns it off.
  const sent = cleanList(JSON.parse(JSON.stringify(M.listOf(lists))));
  assert.equal(sent.items.find(x => x.id === 'i-mail').ahead, 7);
  assert.equal(sent.bags.find(b => b.id === 's-leave').ahead, 2);
  assert.equal('ahead' in sent.items.find(x => x.id === 's-leave-take-out-the-trash'), false, 'only where it is');
  const added = M.addList(M.blankDoc(), sent);
  assert.deepEqual([M.items(added).find(x => x.name === 'Stop the mail').ahead.v, M.bags(added).find(b => b.name === 'Leaving the house').ahead.v], [7, 2]);
  later();
  const used = M.replaceList(lists, { ...sent, items: sent.items.map(({ ahead, ...x }) => x), bags: sent.bags.map(({ ahead, ...b }) => b) });
  assert.deepEqual([used.items['i-mail'].ahead.v, used.bags['s-leave'].ahead.v], [0, 0]);
  later();
  const undone = M.undoReplace(used, lists, used);
  assert.deepEqual([undone.items['i-mail'].ahead.v, undone.bags['s-leave'].ahead.v], [7, 2]);
});

test('jobs for when you’re home: their own groups, ticked as Coming home is but not counted, and an older copy keeps them', () => {
  // A list saved before reads back, and saves, exactly as it was; junk reads as nothing; a list of things isn't one.
  const saved = { id: 'b1', name: 'Leaving the cabin', icon: '🏨', kind: 'back', order: 0, when: [], unless: [], note: '', t: 5 };
  assert.equal(M.canon(M.cleanBag(saved)), M.canon(saved));
  for (const junk of ['yes', 1, { v: 'yes' }, null, []]) assert.equal('home' in M.cleanBag({ ...saved, home: junk }), false);
  assert.deepEqual([M.kindOf(saved), M.kindOf({ ...saved, home: { v: true, t: 1 } }), M.kindOf({ ...saved, kind: 'bag', home: { v: true, t: 1 } })], ['back', 'home', 'bag']);
  // The starter's, from My list: a list of kind 'back', marked home.
  let d = M.setPref(starter(), 'home', 'US');
  d = M.addList(d, starterHome());
  const list = M.bags(d).find(b => b.name === 'Back home');
  assert.deepEqual([list.kind, list.home.v, list.icon, M.items(d, list.id).length], ['back', true, '🏡', 5]);
  d = trip(d, { travel: 'drive', place: { name: 'Chicago', cc: 'US', country: 'United States' } });
  const before = plan(d, d.trips.t1, 'back');
  // Coming home: the hotel checklist as ever, the bags, and the jobs for home on their own, not in the count.
  assert.deepEqual(before.tasks.map(g => g.bag.name), ['Leaving the hotel']);
  assert.deepEqual(before.home.map(g => [g.bag.name, g.home, g.rows.map(r => r.key)]), [['Back home', true, M.items(d, list.id).map(x => 'r:' + x.id)]]);
  const homeJob = before.home[0].rows[0];
  assert.equal(homeJob.name, 'Thermostat back to normal');
  d = M.mark(d, 't1', homeJob.key, 1);
  let p = plan(d, d.trips.t1, 'back');
  assert.deepEqual([p.home[0].rows[0].done, p.done, p.total], [true, before.done, before.total], 'ticked, but not counted');
  // Going, the same groups, the same ticks; the trip shows them from its last day.
  assert.deepEqual(plan(d, d.trips.t1, 'go').home[0].rows.map(r => [r.key, r.done]).slice(0, 2), [[homeJob.key, true], [before.home[0].rows[1].key, false]]);
  assert.ok(!plan(d, d.trips.t1, 'go').tasks.some(g => g.bag.id === list.id), 'not with the house jobs');
  // Only on trips that call for it, and one left off waits under Left off, coming home.
  const longOnly = M.putBag(d, { id: list.id, when: ['work'] });
  assert.deepEqual(plan(longOnly, longOnly.trips.t1, 'back').home, []);
  assert.ok(plan(longOnly, longOnly.trips.t1, 'back').leftBags.some(l => l.bag.id === list.id));
  const skipped = M.mark(d, 't1', 'x:' + homeJob.id, 'skip');
  assert.ok(plan(skipped, skipped.trips.t1, 'back').left.some(l => l.item.id === homeJob.id && l.skipped));
  // Copy as text, coming home: last.
  assert.deepEqual(textGroups(d, d.trips.t1, 'back').map(g => g.name).at(-1), 'Back home');
  // My list's headings: the hotel's and home's apart, one taken off doesn't take the other's offer.
  assert.equal(M.jobsTakenOff(M.removeBag(d, list.id), 'home'), true);
  assert.equal(M.jobsTakenOff(M.removeBag(d, list.id), 'back'), false);
  assert.equal(M.jobsTakenOff(M.removeBag(d, 's-back'), 'home'), false);
  // Moved up or down among the lists for home only.
  const two = M.putBag(d, { id: 'home2', name: 'The garden', kind: 'back', home: true });
  assert.deepEqual(M.bags(M.nudge(two, 'bags', 'home2', -1)).filter(b => M.kindOf(b) === 'home').map(b => b.name), ['The garden', 'Back home']);
  assert.equal(M.bags(M.nudge(two, 'bags', 'home2', -1)).filter(b => M.kindOf(b) === 'back')[0].name, 'Leaving the hotel');
  // Adding the starter's again changes nothing; one in a list someone sends comes in as one for home.
  assert.equal(M.canon(M.addList(d, starterHome())), M.canon(d));
  // A copy of Carry On from before it reads the list as a hotel checklist, with the same ticks, and saves it so: it stays.
  const older = x => JSON.parse(JSON.stringify(x), function (k, v) { return k === 'home' && this.kind ? undefined : v; });
  const old = plan(older(d), older(d).trips.t1, 'back');
  assert.deepEqual(old.tasks.map(g => g.bag.name), ['Leaving the hotel', 'Back home'], 'an older copy has it with the hotel’s');
  assert.equal(old.tasks[1].rows[0].done, true, 'its tick too');
  for (const [what, change] of [['saved as it was', x => x], ['a new name', x => M.putBag(x, { id: list.id, name: 'Opening up' })]]) {
    later();
    const b = change(older(d));
    for (const first of [false, true]) {
      for (const m of [M.mergeDocs(d, b, { first }), M.mergeDocs(b, d, { first })]) {
        assert.equal(m.bags[list.id].home?.v, true, what);
        assert.equal(m.bags[list.id].name, b.bags[list.id].name, what);
        assert.equal(M.mergeDocs(m, older(m)).bags[list.id].home?.v, true, what);
      }
    }
  }
  // Made a hotel's list again on one phone after it was one for home on the other: the hotel's, whichever way they merge.
  later();
  const off = M.putBag(d, { id: list.id, home: false });
  for (const m of [M.mergeDocs(d, off), M.mergeDocs(off, d)]) assert.equal(M.kindOf(m.bags[list.id]), 'back');
  // It goes with a list: a link, adding, using it instead, and Undo.
  const sent = cleanList(JSON.parse(JSON.stringify(M.listOf(d))));
  assert.equal(sent.bags.find(b => b.id === list.id).home, true);
  assert.equal('home' in sent.bags.find(b => b.id === 's-back'), false, 'only where it is');
  const added = M.addList(M.blankDoc(), sent);
  assert.deepEqual(M.bags(added).filter(b => b.kind === 'back').map(b => [b.name, M.kindOf(b)]), [['Leaving the hotel', 'back'], ['Back home', 'home']]);
  later();
  const used = M.replaceList(d, { ...sent, bags: sent.bags.map(({ home, ...b }) => b) });
  assert.equal(M.kindOf(used.bags[list.id]), 'back', 'a list without it, used instead');
  later();
  assert.equal(M.kindOf(M.undoReplace(used, d, used).bags[list.id]), 'home');
  // A hotel's list and one for home with the same name are two lists, on a first merge and adding a list alike.
  const named = M.putBag(M.blankDoc(), { id: 'h1', name: 'Checklist', kind: 'back' });
  const other = M.putBag(M.blankDoc(), { id: 'h2', name: 'Checklist', kind: 'back', home: true });
  assert.equal(Object.keys(M.mergeDocs(named, other, { first: true }).bags).length, 2);
  assert.equal(M.bags(M.addList(named, M.listOf(other))).length, 2);
});

test('every day: past the laundry limit for what runs out, saved with its own time, so an older copy keeps it', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = M.putItem(doc, { id: 'lenses', name: 'Contact lenses', bag: 's-toiletries', per: 'day', every: true });
  doc = M.putItem(doc, { id: 'kibble', name: 'Dog food', bag: 's-daybag', per: 'day', qty: 2, every: true });
  doc = M.putTrip(doc, { id: 't1', start: T, end: add(T, 30), travel: 'drive', place: { name: 'Chicago', cc: 'US', country: 'United States' } }); // 31 days
  const row = (d, name) => plan(d, d.trips.t1).groups.flatMap(g => g.rows).find(r => r.name === name);
  // Socks stop at the laundry limit of 7; contact lenses and two dog meals a day don't.
  assert.deepEqual([row(doc, 'Socks').qty, row(doc, 'Socks').capped, row(doc, 'Socks').every], [7, true, false]);
  assert.deepEqual([row(doc, 'Contact lenses').qty, row(doc, 'Contact lenses').capped, row(doc, 'Contact lenses').every], [31, false, true]);
  assert.deepEqual([row(doc, 'Dog food').qty, row(doc, 'Dog food').daily], [62, 2]);
  assert.equal(qtyOf(doc, doc.trips.t1, { per: '', qty: 2, every: { v: true, t: 1 } }), 2, 'only for a thing by the day');
  // Saved as packed last is, with its own time; a thing that never had it has none.
  assert.deepEqual(doc.items.lenses.every, { v: true, t: doc.items.lenses.t });
  assert.equal('every' in doc.items['s-clothes-socks'], false);
  for (const junk of ['yes', 1, { v: 'yes' }, null, []]) assert.equal('every' in M.cleanItem({ ...doc.items.lenses, every: junk }), false);
  // Every day instead of up to the laundry limit: a tick on 7 is too few now.
  const sock = M.mark(doc, 't1', 'p:s-clothes-socks', 1);
  assert.deepEqual(grown(sock, M.putItem(sock, { id: 's-clothes-socks', every: true }), 't1'), ['p:s-clothes-socks']);
  // A copy of Carry On from before it reads the thing without it, counting up to the laundry limit, and saves it so.
  const older = d => JSON.parse(JSON.stringify(d), (k, v) => (k === 'every' ? undefined : v));
  assert.equal(row(older(doc), 'Contact lenses').qty, 7, 'an older copy counts it up to the laundry limit');
  for (const [what, change] of [['saved as it was', d => d], ['a new name', d => M.putItem(d, { id: 'lenses', name: 'Daily lenses' })], ['two a day', d => M.putItem(d, { id: 'lenses', qty: 2 })]]) {
    later();
    const b = change(older(doc));
    for (const first of [false, true]) {
      for (const m of [M.mergeDocs(doc, b, { first }), M.mergeDocs(b, doc, { first })]) {
        assert.equal(m.items.lenses.every?.v, true, what);
        assert.equal(m.items.lenses.name, b.items.lenses.name, what);
        assert.equal(M.mergeDocs(m, older(m)).items.lenses.every?.v, true, what);
      }
    }
  }
  // Turned off on one phone after it was turned on on the other: off, whichever way they merge.
  later();
  const off = M.putItem(doc, { id: 'lenses', every: false });
  assert.equal(row(off, 'Contact lenses').qty, 7);
  for (const m of [M.mergeDocs(doc, off), M.mergeDocs(off, doc)]) assert.equal(m.items.lenses.every.v, false);
  // It goes with a list: a link, adding, using it instead, and Undo; a list without it, used instead, turns it off.
  const list = M.listOf(doc);
  assert.deepEqual(list.items.find(x => x.id === 'lenses'), { id: 'lenses', name: 'Contact lenses', bag: 's-toiletries', per: 'day', every: true });
  assert.equal('every' in list.items.find(x => x.id === 's-clothes-socks'), false, 'only where it is');
  const sent = cleanList(JSON.parse(JSON.stringify(list)));
  assert.equal(sent.items.find(x => x.id === 'lenses').every, true);
  assert.equal(M.items(M.addList(M.blankDoc(), sent)).find(x => x.name === 'Contact lenses').every.v, true);
  later();
  const plainList = { ...sent, items: sent.items.map(({ every, ...x }) => x) }, used = M.replaceList(doc, plainList);
  assert.equal(used.items.lenses.every.v, false);
  later();
  assert.equal(M.undoReplace(used, doc, used).items.lenses.every.v, true);
});

test('laundry there: No counts what comes by the day for every day, Yes and Auto stop at the laundry limit, and an older copy keeps it', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  doc = M.putTrip(doc, { id: 't1', start: T, end: add(T, 9), travel: 'drive', place: { name: 'Chicago', cc: 'US', country: 'United States' } }); // 10 days
  const row = (d, name) => plan(d, d.trips.t1).groups.flatMap(g => g.rows).find(r => r.name === name);
  const socks = d => [row(d, 'Socks').qty, row(d, 'Socks').capped, !!row(d, 'Socks').nowash];
  assert.deepEqual(socks(doc), [7, true, false], 'Auto: up to the laundry limit, as before');
  const no = M.setCond(doc, 't1', WASH, false), yes = M.setCond(doc, 't1', WASH, true);
  assert.deepEqual(socks(no), [10, false, true], 'No: every day, and the row says why');
  assert.deepEqual(socks(yes), [7, true, false], 'Yes: up to the laundry limit');
  assert.deepEqual(socks(M.setCond(no, 't1', WASH, null)), [7, true, false], 'back to Auto');
  assert.equal(row(M.putItem(no, { id: 's-clothes-socks', qty: 2 }), 'Socks').qty, 20, 'two a day, every day');
  assert.equal(row(no, 'Belt').qty, 1, 'not by the day');
  // A trip no longer than the laundry limit: the same either way, and nothing to say.
  const short = M.putTrip(no, { id: 't1', end: add(T, 4) });
  assert.deepEqual(socks(short), [5, false, false]);
  // Not a condition: nothing comes for it, and the trip doesn't call for it.
  assert.equal('laundry' in conditions(no, no.trips.t1).on, false);
  assert.equal('laundry' in conditions(yes, yes.trips.t1).why, false);
  // No unticks socks ticked for the laundry limit (app.js applyCounting).
  const ticked = M.mark(doc, 't1', 'p:s-clothes-socks', 1);
  assert.deepEqual(grown(ticked, M.setCond(ticked, 't1', WASH, false), 't1'), ['p:s-clothes-socks']);
  // Saved in the trip's set with its own time, so a copy of Carry On from before it keeps it as it reads and saves the
  // trip (a condition nothing names), and it merges on its own.
  assert.deepEqual(M.cleanTrip(no.trips.t1).set[WASH], no.trips.t1.set[WASH]);
  later();
  const renamed = M.putTrip(M.cleanDoc(JSON.parse(M.canon(doc))), { id: 't1', name: 'Chicago month' });
  for (const m of [M.mergeDocs(no, renamed), M.mergeDocs(renamed, no), M.mergeDocs(no, renamed, { first: true })]) {
    assert.equal(m.trips.t1.set[WASH].v, false);
    assert.equal(m.trips.t1.name, 'Chicago month');
  }
  later();
  const both = M.setCond(no, 't1', WASH, true);
  for (const m of [M.mergeDocs(no, both), M.mergeDocs(both, no)]) assert.equal(m.trips.t1.set[WASH].v, true, 'the newer wins');
});

test('also: a second way of getting there brings what comes for it, saying so, and an older copy keeps it', () => {
  let doc = M.setPref(starter(), 'home', 'US');
  // A Car bag that comes when driving, as on a list from a link, and a thing that stays home when driving.
  doc = M.putBag(doc, { id: 'car', name: 'Car bag', icon: '🚗', when: ['drive'] });
  doc = M.putItem(doc, { id: 'ice', name: 'Ice scraper', bag: 'car' });
  doc = M.putItem(doc, { id: 'kindle', name: 'Kindle', bag: 's-daybag', unless: ['drive'] });
  doc = M.putTrip(doc, { id: 't1', start: T, end: add(T, 4), travel: 'fly', place: { name: 'San Francisco', cc: 'US', country: 'United States' } });
  const rows = d => plan(d, d.trips.t1).groups.flatMap(g => g.rows), row = (d, name) => rows(d).find(r => r.name === name);
  const flying = plan(doc, doc.trips.t1);
  assert.equal(row(doc, 'Car charger'), undefined, 'flying alone: no car charger');
  assert.deepEqual(flying.left.find(l => l.item.name === 'Car charger').why, 'Only when you’re driving');
  assert.deepEqual(flying.leftBags.find(l => l.bag.id === 'car').why, 'Only when you’re driving');
  assert.deepEqual([alsoBy(doc.trips.t1), ways(doc.trips.t1), byWords(doc.trips.t1)], [[], ['fly'], 'Flying']);
  // A rental car too: the car bag and the car charger come, saying why, and the flying things stay.
  const rental = M.setCond(doc, 't1', 'drive', true), c = conditions(rental, rental.trips.t1);
  assert.deepEqual([c.on.fly, c.on.drive, c.why.fly, c.why.drive], [true, true, 'Flying', 'Also driving']);
  assert.deepEqual(row(rental, 'Car charger').hits, ['drive']);
  assert.deepEqual(plan(rental, rental.trips.t1).groups.find(g => g.bag.id === 'car').rows.map(r => r.name), ['Ice scraper']);
  assert.ok(row(rental, 'Neck pillow') && row(rental, 'Boarding pass or tickets'), 'still flying');
  assert.equal(row(rental, 'Kindle'), undefined, 'what stays home when driving stays home');
  assert.deepEqual([alsoBy(rental.trips.t1), ways(rental.trips.t1), byWords(rental.trips.t1)], [['drive'], ['fly', 'drive'], 'Flying + car']);
  assert.equal(byWords(M.setCond(rental, 't1', 'train', true).trips.t1), 'Flying + car + train');
  assert.equal(byWords(M.putTrip(M.setCond(doc, 't1', 'fly', true), { id: 't1', travel: 'train' }).trips.t1), 'Train + plane');
  // The way there isn't one as well: driving, with drive still in the set, is driving.
  const driving = M.putTrip(rental, { id: 't1', travel: 'drive' });
  assert.deepEqual([alsoBy(driving.trips.t1), byWords(driving.trips.t1), conditions(driving, driving.trips.t1).why.drive], [[], 'Driving', 'Driving']);
  // Taken off, it's gone.
  assert.equal(row(M.setCond(rental, 't1', 'drive', null), 'Car charger'), undefined);
  // Saved in the trip's set with its own time, so a copy of Carry On from before it keeps it as it reads and saves the
  // trip (it skips a way of getting there in the set), and it merges on its own.
  assert.deepEqual(M.cleanTrip(rental.trips.t1).set.drive, rental.trips.t1.set.drive);
  later();
  const renamed = M.putTrip(M.cleanDoc(JSON.parse(M.canon(doc))), { id: 't1', name: 'San Francisco week' });
  for (const m of [M.mergeDocs(rental, renamed), M.mergeDocs(renamed, rental), M.mergeDocs(rental, renamed, { first: true })]) {
    assert.deepEqual([m.trips.t1.set.drive.v, m.trips.t1.name, byWords(m.trips.t1)], [true, 'San Francisco week', 'Flying + car']);
  }
  later();
  const off = M.setCond(rental, 't1', 'drive', null);
  for (const m of [M.mergeDocs(rental, off), M.mergeDocs(off, rental)]) assert.equal(m.trips.t1.set.drive.v, null, 'taken off later wins');
});

test('an occasion can pick itself on long trips: kept with its own time, through an older copy, a list used instead and Undo', () => {
  let doc = M.putTag(starter(), { id: 'long', name: 'Long stay', icon: '🏡' });
  assert.equal('nights' in doc.tags.long, false, 'none till it’s set');
  doc = M.putTag(doc, { id: 'long', nights: 14 });
  assert.deepEqual(doc.tags.long.nights, { v: 14, t: doc.tags.long.t });
  assert.deepEqual(M.cleanTag(JSON.parse(JSON.stringify(doc.tags.long))).nights, doc.tags.long.nights, 'read back as saved');
  assert.equal(M.cleanTag({ ...doc.tags.long, nights: { v: 400, t: 5 } }).nights.v, 90, 'at most the longest trip');
  assert.equal(M.cleanTag({ ...doc.tags.long, nights: 'x' }).nights, undefined);
  assert.equal(M.putTag(doc, { id: 'long', name: 'Long stays' }).tags.long.nights.v, 14, 'a new name keeps it');
  assert.equal(M.cleanDoc(JSON.parse(M.canon(doc))).tags.long.nights.v, 14, 'a backup or the Drive copy keeps it');
  // A copy of Carry On from before it drops it as it reads the occasion, and saves it so: it stays.
  const older = x => JSON.parse(JSON.stringify(x), (k, v) => (k === 'nights' ? undefined : v));
  assert.equal('nights' in older(doc).tags.long, false);
  for (const [what, change] of [['saved as it was', x => x], ['a new name', x => M.putTag(x, { id: 'long', name: 'Months away' })]]) {
    later();
    const b = change(older(doc));
    for (const first of [false, true]) {
      for (const m of [M.mergeDocs(doc, b, { first }), M.mergeDocs(b, doc, { first })]) {
        assert.equal(m.tags.long.nights?.v, 14, what);
        assert.equal(m.tags.long.name, b.tags.long.name, what);
        assert.equal(M.mergeDocs(m, older(m)).tags.long.nights?.v, 14, what);
      }
    }
  }
  later();
  const off = M.putTag(doc, { id: 'long', nights: 0 });
  for (const m of [M.mergeDocs(doc, off), M.mergeDocs(off, doc)]) assert.equal(m.tags.long.nights.v, 0, 'off, later, wins');
  // A list or a link doesn't carry it, so a list used instead that changes the occasion keeps it here; Undo too.
  const list = M.listOf(doc);
  assert.equal('nights' in list.tags.find(g => g.id === 'long'), false);
  later();
  const used = M.replaceList(doc, { ...list, tags: list.tags.map(g => (g.id === 'long' ? { ...g, icon: '🏠' } : g)) });
  assert.deepEqual([used.tags.long.icon, used.tags.long.nights.v], ['🏠', 14]);
  later();
  const undone = M.undoReplace(used, doc, used);
  assert.deepEqual([undone.tags.long.icon, undone.tags.long.nights.v], ['🏡', 14]);
  // Deleted and brought back, it has it still.
  later();
  assert.equal(M.restoreTag(M.removeTag(doc, 'long'), 'long').tags.long.nights.v, 14);
});

test('qty', () => {
  let doc = M.setPref(starter(), 'laundry', 3);
  doc = trip(doc, {});
  assert.equal(qtyOf(doc, doc.trips.t1, { per: 'day' }), 3);
  assert.equal(qtyOf(doc, doc.trips.t1, { per: '', qty: 2 }), 2);
  assert.ok(conditions(doc, doc.trips.t1).on.fly);
});

// ================= Random sequences on two phones =================
// What two phones do over a few weeks, picked at random from a seed and run through the functions the page uses:
// bags, things, occasions, trips and their dates (unticking what a longer trip needs more of), ticks, stops,
// settings, a list added or used instead and its Undo, Go again, a trip packed and brought home, Add it to my list,
// Buy it there and Pack it, Google Drive syncs (a first one when a phone joins or the file is new) and a backup
// restored. After every step: the doc reads back as itself, merging the two phones' copies is commutative and
// idempotent, every trip's list is drawn without throwing and from bags that are there, Coming home has everything
// ticked going, and a new trip carries nothing. Every 50 steps both phones sync till they agree, and every newest
// tick either made is on both. A failure names the seed and the step.
function mulberry32(a) {
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const FUZZ_PLACES = [LISBON, LONDON, PARIS, { name: 'Chicago', admin: 'Illinois', country: 'United States', cc: 'US', lat: 41.85, lon: -87.65 },
  { name: 'San Juan', admin: 'San Juan', country: 'Puerto Rico', cc: 'PR', lat: 18.4663, lon: -66.1057 }, { name: 'Tokyo', admin: 'Tokyo', country: 'Japan', cc: 'JP', lat: 35.6895, lon: 139.6917 }, { name: 'Somewhere' }];
const FUZZ_THINGS = ['Socks', 'socks', 'Underwear', 'Phone charger', 'Passport', 'Plug adapter', 'Sunscreen', 'Umbrella', 'Warm coat', 'Dog leash',
  'Kibble', 'Drill', 'Kona’s bed', "Kona's bed", 'Swimsuit', 'Ski goggles x2', '3 pairs of socks', 'Pills (2)', 'Trash out', 'Lock up'];
const FUZZ_BAGS = [['Clothes', 'bag'], ['Toiletries bag', 'bag'], ['Electronics', 'bag'], ['Dog bag', 'bag'], ['Build kit', 'bag'], ['Day bag', 'bag'],
  ['Leaving the house', 'leave'], ['House jobs', 'leave'], ['Leaving the hotel', 'back'], ['Rental jobs', 'back']];
const FUZZ_PASTES = ['Weekend\n\nCLOTHES\n☐ Socks ×3 (one a day)\n☐ Compression socks\n\nTOILETRIES\n☐ Toothbrush\n',
  'Dog bag:\n- Dog leash\n- Kibble\nHouse jobs:\n- Trash out', 'Socks\nPassport\nPhone charger\nSunscreen\n'];
const FUZZ_OPS = Object.entries({ start: 1, bag: 4, delBag: 2, undo: 2, thing: 10, editThing: 5, delThing: 2, nudge: 2, tag: 1.5, delTag: 0.5, trip: 3, dates: 2, rename: 2,
  delTrip: 1, tick: 16, cond: 2, extra: 3, delExtra: 1, stop: 2, delStop: 1, pref: 2, wx: 2, list: 2, undoList: 1, again: 2, cycle: 1, row: 3, sync: 10,
  newFile: 0.5, backup: 1, restore: 1, undoRestore: 0.5 });
// The ticks a doc holds, by trip and key, each with its time and value; the newest of two sets; a known tick a doc
// doesn't have (changed: one it has changed since is fine).
const ticksOf = doc => new Map(Object.values(doc.trips).flatMap(t => Object.entries(t.marks || {}).map(([k, m]) => [`${t.id} ${k}`, { t: m.t, c: M.canon(m) }])));
const newest = (a, b) => { const out = new Map(a); for (const [k, y] of b) { const x = out.get(k); if (!x || y.t > x.t || (y.t === x.t && y.c > x.c)) out.set(k, y); } return out; };
const older = (K, doc, changed = false) => {
  const T = ticksOf(doc);
  for (const [k, want] of K) { const got = T.get(k); if (changed ? !got || got.t < want.t : got?.c !== want.c) return `${k} is ${got?.c}, the newest was ${want.c}`; }
  return '';
};
// Whether two docs hold the same, as M.canon would say (keys in any order, undefined as missing), without the text.
const same = (x, y) => {
  if (x === y || !x || !y || typeof x !== 'object' || typeof y !== 'object') return x === y;
  const kx = Object.keys(x).filter(k => x[k] !== undefined), ky = Object.keys(y).filter(k => y[k] !== undefined);
  return Array.isArray(x) === Array.isArray(y) && kx.length === ky.length && kx.every(k => y[k] !== undefined && Object.hasOwn(y, k) && same(x[k], y[k]));
};
// After a first merge a thing can take the other phone's id, and its ticks follow it: what's known is what's left.
const kept = (K, doc) => { const T = ticksOf(doc); return newest(new Map([...K].filter(([k]) => T.has(k))), T); };

function fuzz(seed, steps) {
  const rng = mulberry32(seed), pick = a => a[Math.floor(rng() * a.length)], chance = p => rng() < p, int = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  let now = Date.parse('2026-11-01T12:00:00Z'), n = 0, step = 0;
  Date.now = () => now;
  const id = p => `${p}${seed}x${(n++).toString(36)}`, today = () => dayOf(new Date(now));
  const phones = [0, 1].map(() => ({ doc: M.blankDoc(), K: new Map(), file: 0, undo: [], backups: [], replaced: null }));
  const drive = { doc: null, file: 1, K: new Map() };
  const fail = what => assert.fail(`seed ${seed}, step ${step}: ${what}`);
  // A trip deleted more than 30 days ago is cut down to its details as sync.js does it (model.js slim), and its ticks
  // are no longer known.
  const cut = (K, doc) => {
    const old = new Set(Object.values(doc.trips).filter(x => M.gone(x) && x.del <= now - M.RECENT).map(x => x.id + ' '));
    return old.size ? new Map([...K].filter(([k]) => !old.has(k.slice(0, k.indexOf(' ') + 1)))) : K;
  };
  const sync = ph => {
    if (!drive.doc) { [drive.doc, drive.K, ph.file] = [ph.doc, new Map(ph.K), drive.file]; return; }
    const first = ph.file !== drive.file, merged = M.slim(M.mergeDocs(ph.doc, M.cleanDoc(JSON.parse(M.canon(drive.doc))), { first }));
    ph.K = cut(first ? kept(newest(ph.K, drive.K), merged) : newest(ph.K, drive.K), merged);
    const lost = older(ph.K, merged);
    if (lost) fail(`a sync lost a tick: ${lost}`);
    [drive.doc, drive.K, ph.file, ph.doc] = [merged, new Map(ph.K), drive.file, M.cleanDoc(JSON.parse(M.canon(merged)))];
  };
  // app.js applyCounting: a trip still to come unticks what it now needs more of.
  const counting = (d, fn) => {
    let next = fn(d);
    for (const t of M.trips(next)) { const keys = t.start >= today() ? grown(d, next, t.id) : []; if (keys.length) next = M.markAll(next, t.id, keys, 0); }
    return next;
  };
  const packable = (d, t) => { const p = plan(d, t, 'go'); return [...p.groups, ...(p.last ? [p.last] : [])].flatMap(g => g.rows); };
  // app.js tripForm for Go again: the name, place, getting there, occasions and stops, as many nights, and what was
  // added last time if picked. A trip whose stops share a night isn't offered.
  const again = (d, t, start, picked) => {
    const fid = id('t'), stops = M.stops(t).map(s => ({ place: s.place, from: add(start, nights(t.start, s.from)) }));
    if (new Set(stops.map(s => s.from)).size !== stops.length) return [d, null];
    let next = M.putTrip(d, { id: fid, place: t.place || null, start, end: add(start, nights(t.start, t.end)), travel: t.travel, name: t.name });
    for (const g of M.tags(d)) if (t.set?.[g.id]?.v === true) next = M.setCond(next, fid, g.id, true);
    if (typeof t.set?.[WASH]?.v === 'boolean') next = M.setCond(next, fid, WASH, t.set[WASH].v);
    for (const k of alsoBy(t)) next = M.setCond(next, fid, k, true);
    for (const s of stops) next = M.putStop(next, fid, { id: id('s'), ...s });
    for (const x of picked) next = M.putExtra(next, fid, { id: id('e'), name: x.name, bag: x.bag });
    return [next, [fid, picked]];
  };
  const total = FUZZ_OPS.reduce((s, [, w]) => s + w, 0);
  for (step = 1; step <= steps; step++) {
    const ph = pick(phones), doc = ph.doc;
    now += chance(0.01) ? int(25, 40) * 86400e3 : chance(0.05) ? int(60e3, 3 * 86400e3) : int(1, 4000);
    const bagsL = M.bags(doc), packing = bagsL.filter(b => b.kind === 'bag'), itemsL = M.items(doc), tagsL = M.tags(doc), tripsL = M.trips(doc);
    const t = tripsL.length ? pick(tripsL) : null, rule = () => ({ when: chance(0.3) ? [pick(['fly', 'drive', 'abroad', 'plug', 'hot', 'cold', 'rain', 'sun', ...tagsL.map(g => g.id)])] : [], unless: chance(0.1) ? [pick(['drive', 'cold'])] : [] });
    // My list's Buy it there when…, and every day for one by the day.
    const buyRule = () => (chance(0.1) ? { buy: chance(0.3) ? [] : [pick(['abroad', 'hot', 'drive', ...tagsL.map(g => g.id)])] } : {}), everyDay = () => (chance(0.1) ? { every: chance(0.7) } : {});
    let r = rng() * total, op = 'start', next = doc, fresh = null, local = true;
    for (const [k, w] of FUZZ_OPS) if ((r -= w) < 0) { op = k; break; }
    if (!bagsL.length && chance(0.5)) op = 'start';
    switch (op) {
      case 'start': if (!bagsL.length) next = M.startWith(doc, starterList()); break;
      case 'bag': { const [name, kind] = pick(FUZZ_BAGS); next = M.putBag(doc, { id: id('b'), name, kind, icon: '🧳', ...(kind === 'bag' ? rule() : {}), ...(kind === 'bag' && chance(0.15) ? { last: true } : {}) }); break; }
      case 'delBag': if (bagsL.length) { const b = pick(bagsL); ph.undo.push(['bag', b.id, M.items(doc, b.id).map(x => x.id)]); next = M.removeBag(doc, b.id); } break;
      case 'delThing': if (itemsL.length) { const x = pick(itemsL); ph.undo.push(['item', x.id]); next = M.removeItem(doc, x.id); } break;
      case 'delTag': if (tagsL.length) { const g = pick(tagsL); ph.undo.push(['tag', g.id]); next = M.removeTag(doc, g.id); } break;
      case 'delTrip': if (t) { ph.undo.push(['trip', t.id]); next = M.removeTrip(doc, t.id); } break;
      case 'undo': if (ph.undo.length) { const [k, x, ids] = ph.undo.pop(); next = k === 'bag' ? M.restoreBag(doc, x, ids) : k === 'item' ? M.restoreItem(doc, x) : k === 'tag' ? M.restoreTag(doc, x) : M.restoreTrip(doc, x); } break;
      case 'thing': if (bagsL.length) { const b = chance(0.85) && packing.length ? pick(packing) : pick(bagsL); next = counting(doc, d => M.putItem(d, { id: id('i'), name: pick(FUZZ_THINGS), bag: b.id, qty: chance(0.2) ? int(1, 3) : 1, per: chance(0.15) ? 'day' : '', ...(chance(0.08) ? { last: true } : {}), ...rule(), ...buyRule(), ...everyDay() })); } break;
      case 'editThing': if (itemsL.length) { const x = pick(itemsL); next = counting(doc, d => M.putItem(d, { id: x.id, ...(chance(0.3) ? { name: pick(FUZZ_THINGS) } : {}), ...(chance(0.25) ? { bag: pick(bagsL).id } : {}), ...(chance(0.3) ? { qty: int(1, 4), per: chance(0.5) ? 'day' : '' } : {}), ...(chance(0.3) ? rule() : {}), ...buyRule(), ...everyDay() })); } break;
      case 'nudge': if (itemsL.length && bagsL.length) next = M.nudge(doc, ...(chance(0.3) ? ['bags', pick(bagsL).id] : ['items', pick(itemsL).id]), chance(0.5) ? 1 : -1); break;
      case 'tag': next = tagsL.length && chance(0.3) ? M.putTag(doc, { id: pick(tagsL).id, nights: pick([0, 7, 14, 21]) }) : M.putTag(doc, { id: id('o'), name: pick(['Long stay', 'Dogs', 'Wedding', 'Work']), icon: '🏷️', ...(chance(0.2) ? { nights: 14 } : {}) }); break;
      case 'trip': { const s = add('2026-11-01', int(-20, 60)), tid = id('t'); next = M.putTrip(doc, { id: tid, place: pick(FUZZ_PLACES), start: s, end: add(s, int(0, 12)), travel: pick(M.TRAVEL), name: chance(0.3) ? 'Trip' : '' }); if (tagsL.length && chance(0.4)) next = M.setCond(next, tid, pick(tagsL).id, true); break; }
      case 'dates': if (t) {
        // app.js tripForm's save: the weather goes, and when Leave and Back both move the same way, the stops move with Leave.
        const by = int(-5, 5), back = chance(0.6) ? int(-4, 6) : by, s = add(t.start, by), e = add(t.end, back) < s ? s : add(t.end, back), mv = Math.sign(by) === Math.sign(back) ? by : 0;
        if (M.stops(t).every(x => add(x.from, mv) > s && add(x.from, mv) < e)) next = counting(doc, d => M.stops(t).reduce((n2, x) => M.clearWx(M.putStop(n2, t.id, { id: x.id, place: x.place, from: add(x.from, mv) }), t.id, x.id), M.clearWx(M.putTrip(d, { id: t.id, start: s, end: e }), t.id)));
      } break;
      case 'rename': if (t) next = M.putTrip(doc, { id: t.id, name: pick(['Trip', 'Portugal', '']), ...(chance(0.3) ? { travel: pick(M.TRAVEL) } : {}) }); break;
      case 'tick': if (t) {
        const mode = chance(0.7) ? 'go' : 'back', p = plan(doc, t, mode), rows = [...p.groups, ...(p.last ? [p.last] : []), ...p.tasks].flatMap(g => g.rows), what = rng();
        if (!rows.length) break;
        if (what < 0.15) next = M.markAll(doc, t.id, rows.filter(() => chance(0.5)).map(x => x.key), chance(0.8) ? 1 : 0);
        else if (what < 0.65) { const x = pick(rows); next = !x.done && mode === 'go' && chance(0.6) ? tick(doc, t.id, x) : M.mark(doc, t.id, x.key, mode === 'back' && chance(0.15) ? 2 : x.done ? 0 : 1); }
        else if (what < 0.8 && bagsL.length) next = M.mark(doc, t.id, 'x:' + (chance(0.7) && itemsL.length ? pick(itemsL) : pick(bagsL)).id, pick(['skip', 'add', 0]));
        else if (what < 0.9 && packing.length) next = M.mark(doc, t.id, 'b:' + pick(rows).id, pick(packing).id);
        else next = M.mark(doc, t.id, 'l:' + (chance(0.3) && packing.length ? pick(packing) : pick(rows)).id, pick([true, false, null]));
      } break;
      case 'cond': if (t) { const k = pick(['abroad', 'plug', 'hot', 'cold', 'rain', WASH, 'drive', 'train', ...tagsL.map(g => g.id)]); next = k === WASH ? counting(doc, d => M.setCond(d, t.id, k, pick([true, false, null]))) : M.setCond(doc, t.id, k, pick([true, false, null])); } break;
      case 'extra': if (t && packing.length) { const eid = id('e'); next = M.putExtra(doc, t.id, { id: eid, name: pick(FUZZ_THINGS), bag: pick(packing).id }); if (chance(0.3)) next = M.mark(next, t.id, 'p:' + eid, 1); } break;
      case 'delExtra': if (t && M.extras(t).length) next = M.removeExtra(doc, t.id, pick(M.extras(t)).id); break;
      case 'stop': if (t && nights(t.start, t.end) >= 2) { const from = add(t.start, int(1, nights(t.start, t.end) - 1)); if (!M.stops(t).some(s => s.from === from)) next = M.putStop(doc, t.id, { id: id('s'), place: pick(FUZZ_PLACES.slice(0, 6)), from }); } break;
      case 'delStop': if (t && M.stops(t).length) next = M.removeStop(doc, t.id, pick(M.stops(t)).id); break;
      case 'pref': { const k = pick(['home', 'units', 'laundry']), v = k === 'home' ? pick(['US', 'PT', 'GB']) : k === 'units' ? pick(['C', 'F']) : int(2, 10); next = k === 'laundry' ? counting(doc, d => M.setPref(d, k, v)) : M.setPref(doc, k, v); break; }
      case 'wx': if (t?.place?.lat !== undefined) next = M.setWx(doc, t.id, { at: now, for: placeKey(t.place), days: range(t.start, t.end).map(d => day(d, int(5, 35), int(-10, 5), { mm: int(0, 9), pop: int(0, 100), uv: int(0, 10) })) }); break;
      case 'list': {
        const list = pick([() => starterList(), () => parsePaste(pick(FUZZ_PASTES)), () => JSON.parse(JSON.stringify(M.listOf(pick(phones).doc)))])();
        if (chance(0.5)) next = M.addList(doc, list);
        else { next = M.replaceList(doc, list); ph.replaced = { before: doc, after: next }; }
        break;
      }
      case 'undoList': if (ph.replaced) { next = M.undoReplace(doc, ph.replaced.before, ph.replaced.after); ph.replaced = null; } break;
      case 'again': if (t) [next, fresh] = again(doc, t, add(t.start, int(3, 60)), chance(0.5) ? lastAdded(doc, t) : []); break;
      case 'cycle': if (t) {
        // Packed and brought home, everything ticked both ways and one thing not coming back, then planned again.
        const p0 = plan(doc, t, 'go');
        next = M.markAll(doc, t.id, [...p0.groups, ...(p0.last ? [p0.last] : []), ...p0.tasks].flatMap(g => g.rows.map(x => x.key)), 1);
        const p = plan(next, next.trips[t.id], 'back');
        next = M.markAll(next, t.id, [...p.groups, ...p.tasks].flatMap(g => g.rows.map(x => x.key)), 1);
        if (p.groups.length) next = M.mark(next, t.id, p.groups[0].rows[0].key, 2);
        [next, fresh] = again(next, next.trips[t.id], add(t.end, 7), lastAdded(next, next.trips[t.id]));
      } break;
      case 'row': if (t) {
        // A row's ⋯ on a trip: Add it to my list for a thing just for this trip, or Buy it there; and To buy there's Pack it.
        const rows = packable(doc, t), extra = rows.filter(x => x.extra), buy = plan(doc, t, 'go').buy, what = rng();
        if (what < 0.4 && extra.length && packing.length) {
          const x = pick(extra), nid = id('i'), bag = t.marks?.['b:' + x.id]?.v || t.extras[x.id].bag, g = guess(x.name);
          next = toListDoc(doc, t.id, x.id, { nid, bag: packing.some(b => b.id === bag) ? bag : packing[0].id, guess: { ...g, when: g.when.filter(k => condInfo(doc, k)) }, under: t.start < today() });
          if (!onGoing(next, next.trips[t.id], nid)) fail(`${x.name}, added to My list, went off the trip`);
        } else if (what < 0.75 && rows.length) {
          const x = pick(rows), ticked = t.marks?.['p:' + x.id]?.v === 1;
          next = M.mark(doc, t.id, 'x:' + x.id, 'buy');
          if (ticked) next = M.mark(next, t.id, 'p:' + x.id, 0);
          if (!plan(next, next.trips[t.id], 'go').buy.some(b => b.id === x.id) || onGoing(next, next.trips[t.id], x.id)) fail(`${x.name} isn’t only under To buy there`);
        } else if (buy.length) {
          // As To buy there's Pack it does: as the trip has it, else packed this trip over Buy it there when…, else brought anyway.
          const x = pick(buy), stale = t.marks?.['p:' + x.id]?.v === 1 && !packedSince(t, x.id);
          const d0 = stale ? M.mark(doc, t.id, 'p:' + x.id, 0) : doc;
          next = [0, 'pack'].map(v => M.mark(d0, t.id, 'x:' + x.id, v)).find(n2 => onGoing(n2, n2.trips[t.id], x.id)) || M.mark(d0, t.id, 'x:' + x.id, 'add');
          if (!onGoing(next, next.trips[t.id], x.id) || plan(next, next.trips[t.id], 'go').buy.some(b => b.id === x.id)) fail(`Pack it didn’t put ${x.name} back`);
        }
      } break;
      case 'sync': sync(ph); next = ph.doc; local = false; break;
      case 'newFile': [drive.file, drive.doc, drive.K] = [drive.file + 1, null, new Map()]; break;
      case 'backup': ph.backups.push(JSON.stringify({ ...M.cleanDoc(doc), saved: 'x' })); break;
      case 'restore': if (ph.backups.length) {
        // A first merge where nothing counts as removed (keepAll).
        store.apply(() => doc);
        store.restoreBackup(pick(ph.backups));
        next = store.doc;
        ph.K = kept(ph.K, next);
        ph.restored = { before: doc, after: next };
      } break;
      // Its message's Undo (app.js), right away or after other steps and syncs.
      case 'undoRestore': if (ph.restored) { next = M.undoReplace(doc, ph.restored.before, ph.restored.after); ph.restored = null; } break;
    }
    // A change made on this phone only adds to what it knows.
    if (local) { const lost = older(ph.K, next, true); if (lost) fail(`${op} lost a tick: ${lost}`); ph.K = newest(ph.K, ticksOf(next)); }
    ph.doc = next;
    if (!same(M.cleanDoc(JSON.parse(M.canon(next))), next)) fail(`after ${op}, the doc doesn’t read back as itself`);
    const [a, b] = phones.map(x => x.doc), ab = M.mergeDocs(a, b);
    if (!same(M.mergeDocs(b, a), ab)) fail(`after ${op}, merging isn’t commutative`);
    if (!same(M.mergeDocs(ab, next), ab)) fail(`after ${op}, merging again changes the merge`);
    const shown = new Set(M.bags(next).map(x => x.id)), there = bag => shown.has(bag.id) || bag.id === '_loose';
    for (const trip of M.trips(next).sort((x, y) => M.touched(y) - M.touched(x)).slice(0, 3)) {
      let p;
      for (const mode of ['go', 'back']) {
        try { p = plan(next, trip, mode); } catch (e) { fail(`after ${op}, ${trip.id}'s list ${mode} threw ${e.stack}`); }
        if (![...p.groups, ...p.tasks, ...(p.last?.rows || []).map(x => ({ bag: x.goes })), ...p.buy].every(g => there(g.bag))) fail(`after ${op}, ${trip.id} ${mode} has a row in a bag that isn’t there`);
      }
      // Coming home (p, the last drawn) has everything ticked going but what's to buy there (unless packed since), a
      // job (a thing whose bag is now a list of jobs is one), or a one-trip thing taken off.
      const home = new Set(p.groups.flatMap(g => g.rows.map(x => x.id)));
      for (const [k, m] of Object.entries(trip.marks || {})) {
        const xid = k.slice(2), it = Object.hasOwn(next.items, xid) ? next.items[xid] : null, ex = Object.hasOwn(trip.extras || {}, xid) ? trip.extras[xid] : null;
        if (k[0] !== 'p' || m.v !== 1 || home.has(xid) || (trip.marks['x:' + xid]?.v === 'buy' && !packedSince(trip, xid))) continue;
        if ((it && (next.bags[it.bag]?.kind ?? 'bag') === 'bag') || (ex && !M.gone(ex))) fail(`after ${op}, ${(it || ex).name} was packed going but isn’t on Coming home`);
      }
    }
    if (fresh) {
      const [fid, picked] = fresh, trip = next.trips[fid], [go, back] = ['go', 'back'].map(m => plan(next, trip, m));
      if (Object.values(trip.marks || {}).some(m => m.v !== 0 && m.v !== null) || go.done || back.done || go.buy.some(x => !x.rule)) fail(`after ${op}, the new trip starts with something ticked, moved or to buy (but what My list buys there)`);
      if (M.extras(trip).map(x => x.name).sort().join() !== picked.map(x => x.name).sort().join()) fail(`after ${op}, the new trip carries other one-trip things than were picked`);
    }
    if (step % 50 === 0) {
      for (let round = 0; round < 3; round++) phones.forEach(sync);
      if (!same(phones[0].doc, phones[1].doc)) fail('the phones don’t agree after syncing');
      const K = newest(phones[0].K, phones[1].K);
      for (const x of phones) { const lost = older(K, x.doc); if (lost) fail(`a newest tick isn’t on both phones: ${lost}`); }
    }
  }
}

test('random sequences on two phones keep every invariant', () => {
  const realNow = Date.now, realCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto'), saved = store.doc;
  try {
    for (const seed of [1, 2, 3]) {
      const bytes = mulberry32(seed * 7 + 1);
      Object.defineProperty(globalThis, 'crypto', { configurable: true, value: { getRandomValues: b => { for (let i = 0; i < b.length; i++) b[i] = bytes() * 256 | 0; return b; } } });
      fuzz(seed, 150);
    }
  } finally {
    Date.now = realNow;
    Object.defineProperty(globalThis, 'crypto', realCrypto);
    store.apply(() => saved);
  }
});

// The service worker keeps what's needed to open offline: on a first visit the page's own files load before it takes
// over, so only what sw.js lists is kept. A file left off the list would be missing offline, and one on it that the
// page doesn't load would be kept for nothing.
const readRepo = (p, enc = 'utf8') => readFileSync(new URL('../' + p, import.meta.url), enc);
const swShell = () => [...readRepo('sw.js').match(/const SHELL = \[([\s\S]*?)\];/)[1].replace(/\/\/.*/g, '').matchAll(/'([^']+)'/g)].map(m => m[1]);
// An address on this site, from a file at `from`: a link to another site, or data in the address, isn't one.
const local = (url, from) => (/^([a-z][\w+.-]*:|\/\/|#)/i.test(url) ? null : posix.normalize(posix.join(posix.dirname(from), url.split(/[?#]/)[0])));
test('sw.js keeps every file the page needs offline, and nothing else', () => {
  const shell = swShell();
  // An address on this site, which must be relative (the site also runs at junkdrawer.works/carry-on/, where one from
  // the root would miss): one starting with / fails, naming the file it's in.
  const here = (url, from) => {
    assert.ok(!/^\/(?!\/)/.test(url), `${from} has ${url}, from the root of the site: make it relative`);
    return local(url, from);
  };
  const urls = (text, from) => [...text.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)].map(m => here(m[2], from)).filter(Boolean);
  // What index.html loads: its stylesheets, icons, manifest and preloaded fonts, its scripts and its images (each of
  // an img's or a source's srcset too), with attributes in double quotes, single quotes or none; and what a <style>
  // block or a style="" attribute in it points at.
  const html = readRepo('index.html'), page = [];
  for (const [tag] of html.matchAll(/<(?:link|script|img|source)\b[^>]*>/gi)) {
    const at = Object.fromEntries([...tag.matchAll(/\s(rel|src|href|srcset)\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/gi)].map(([, k, v]) => [k.toLowerCase(), v.replace(/^(["'])([\s\S]*)\1$/, '$2')]));
    const rel = (at.rel || '').toLowerCase().split(/\s+/);
    if (/^<link/i.test(tag) && !rel.some(r => ['stylesheet', 'icon', 'apple-touch-icon', 'manifest', 'preload', 'modulepreload'].includes(r))) continue;
    for (const url of [at.src || at.href, ...(at.srcset || '').split(',').map(c => c.trim().split(/\s+/)[0])]) {
      const f = url && here(url, 'index.html');
      if (f) page.push(f);
    }
  }
  for (const [, text] of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) page.push(...urls(text, 'index.html'));
  for (const [, , text] of html.matchAll(/\sstyle\s*=\s*(["'])([\s\S]*?)\1/gi)) page.push(...urls(text, 'index.html'));
  // Everything the stylesheets point at (fonts, images), from where each stylesheet is.
  const css = page.filter(f => f.endsWith('.css')).flatMap(sheet => urls(readRepo(sheet), sheet));
  // Every module the page's scripts reach through their imports, in either kind of quotes, from any folder. Each must
  // be relative (./ or ../): one from the root, another site or a bare name fails, naming the file and the import.
  const js = new Set(), todo = page.filter(f => f.endsWith('.js'));
  while (todo.length) {
    const f = todo.pop();
    if (js.has(f)) continue;
    js.add(f);
    for (const [, , spec] of readRepo(f).matchAll(/\b(?:import|export)\s*(?:[\w*{}\s,$]+\bfrom\s*)?\(?\s*(['"])([^'"]+)\1/g)) {
      assert.match(spec, /^\.\.?\//, `${f} imports ${spec}: make it relative (./ or ../), so it's kept offline and works under junkdrawer.works/carry-on/`);
      todo.push(local(spec, f));
    }
  }
  // The page itself goes under both its addresses: the site's own, and index.html, which offline falls back to.
  const want = new Set(['./', 'index.html', ...page, ...css, ...js]);
  assert.equal(shell.length, new Set(shell).size, 'a file is in SHELL twice');
  assert.deepEqual([...shell].sort(), [...want].sort(),
    `sw.js's SHELL isn't what the page loads: add ${JSON.stringify([...want].filter(f => !shell.includes(f)))}, take out ${JSON.stringify(shell.filter(f => !want.has(f)))}`);
  assert.ok(js.size >= 10 && css.filter(f => f.endsWith('.woff2')).length === 2 && page.includes('css/app.css'), `found ${js.size} modules, ${css.length} files in the css and ${page.length} in index.html`);
});

// The home-screen icons: Chrome's install check is happy with the SVG alone, so nothing else would notice the PNGs
// going, though Android crops the maskable one into its own shape and the house kit counts a project unfinished
// without them. Each icon the manifest names is there, a PNG at the size it says (its IHDR: width and height in bytes
// 16 to 23), the SVG an <svg>, with one maskable 512 x 512 PNG; and Safari's apple-touch-icon is 180 x 180.
test('every icon the manifest names is there, at its size', () => {
  const size = f => { const b = readRepo(f, null); assert.equal(b.toString('latin1', 1, 4), 'PNG', `${f} is a PNG`); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; };
  const icons = JSON.parse(readRepo('manifest.webmanifest')).icons;
  for (const icon of icons) {
    assert.ok(existsSync(new URL('../' + icon.src, import.meta.url)), `${icon.src}, in the manifest, is missing`);
    if (icon.type === 'image/svg+xml') assert.match(readRepo(icon.src), /^\s*(<\?xml[^>]*>\s*)?<svg\b/, `${icon.src} is an SVG`);
    else assert.equal(size(icon.src), icon.sizes, `${icon.src} is the size the manifest says`);
  }
  assert.deepEqual(icons.filter(i => i.purpose === 'maskable').map(i => [i.type, i.sizes]), [['image/png', '512x512']], 'one maskable PNG, 512 x 512');
  assert.ok(icons.some(i => i.type === 'image/png' && i.sizes === '192x192' && i.purpose !== 'maskable') && icons.some(i => i.type === 'image/png' && i.sizes === '512x512' && i.purpose !== 'maskable'), 'a 192 and a 512 PNG');
  const touch = /<link\b[^>]*\brel=["']?apple-touch-icon["']?[^>]*>/i.exec(readRepo('index.html'))?.[0];
  assert.equal(size(/\bhref=["']?([^"'\s>]+)/.exec(touch)[1]), '180x180', 'the apple-touch-icon is 180 x 180');
});

// Chrome's larger install sheet shows the manifest's pictures of a phone (form_factor narrow) on Android, and on a
// computer those of a computer's screen (wide), needing one of each, within its limits (web.dev, "How to add Richer
// Install UI"): PNG or JPEG, each side 320 to 3,840 px, the long side at most 2.3 times the short, one aspect ratio for
// each form factor, eight at most. Each is there at the size it says, a path on this site, with words for a screen
// reader, and tools/screenshots.mjs redraws it, so it stays current; a phone's is one of the README's pictures.
test('the install sheet’s pictures are there, at their sizes, within Chrome’s limits', () => {
  const size = f => { const b = readRepo(f, null); assert.equal(b.toString('latin1', 1, 4), 'PNG', `${f} is a PNG`); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  const shots = JSON.parse(readRepo('manifest.webmanifest')).screenshots, redrawn = readRepo('tools/screenshots.mjs');
  assert.ok(shots.length >= 1 && shots.length <= 8, `${shots.length} pictures`);
  const ratios = {};
  for (const s of shots) {
    assert.ok(!/^(\/|[a-z]+:)/i.test(s.src) && existsSync(new URL('../' + s.src, import.meta.url)), `${s.src}, in the manifest, is a file here`);
    assert.equal(s.type, 'image/png');
    const [w, h] = size(s.src);
    assert.equal(s.sizes, `${w}x${h}`, `${s.src} is the size the manifest says`);
    assert.ok(Math.min(w, h) >= 320 && Math.max(w, h) <= 3840 && Math.max(w, h) <= 2.3 * Math.min(w, h), `${s.src}: ${w} x ${h}`);
    assert.ok(['narrow', 'wide'].includes(s.form_factor) && s.label?.trim(), `${s.src} says what it's for and shows`);
    assert.equal(ratios[s.form_factor] ??= w / h, w / h, `${s.src} has the same shape as the other ${s.form_factor} ones`);
    assert.ok(redrawn.includes(`'${s.src}'`), `${s.src} is one tools/screenshots.mjs redraws`);
    if (s.form_factor === 'narrow') assert.ok(readRepo('README.md').includes(`src="${s.src}"`), `${s.src} is a README picture`);
  }
  assert.ok(shots.some(s => s.form_factor === 'narrow'), 'a phone’s');
  assert.ok(shots.some(s => s.form_factor === 'wide'), 'a computer’s');
});

// sw.js changes whenever a file it keeps does, so a release replaces the whole offline copy at once: FILES in sw.js is
// a fingerprint of every file in SHELL (sha1 of each, in the list's order, an address like './' read as its
// index.html; the first 8 hex of the sha1 of those). A file changed without it would leave an installed copy half old.
test('FILES in sw.js matches the files it keeps', () => {
  const all = createHash('sha1');
  for (const f of swShell()) all.update(createHash('sha1').update(readRepo(f.endsWith('/') ? f + 'index.html' : f, null)).digest());
  const files = all.digest('hex').slice(0, 8);
  assert.equal(readRepo('sw.js').match(/const FILES = '([0-9a-f]*)'/)?.[1], files, `a file sw.js keeps for offline has changed: set FILES in sw.js to '${files}'`);
});
