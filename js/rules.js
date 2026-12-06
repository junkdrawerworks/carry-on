// What a trip needs: which conditions apply to it, and so which bags and things go on its list.
// No page code, so the tests run it in Node.
import * as M from './model.js';
import { nights, weekday, num, add, today, endOf } from './days.js';
import { summarize, temp, toF, tripDays, LIMITS, WX_V } from './weather.js';
import { plugsFor, plugText, countryName, localCountry } from './plugs.js';

// Today, as plan() tells a trip that's over by it. The unit tests, whose trips have fixed dates, set the day.
export const clock = { today: () => today() };

// The conditions a thing can depend on, besides the trip's occasions (tags in the list). The phrase finishes "Only
// when …" and "Not when …".
export const CONDITIONS = [
  { k: 'fly', icon: '✈️', name: 'Flying', phrase: 'you’re flying', group: 'Getting there' },
  { k: 'drive', icon: '🚗', name: 'Driving', phrase: 'you’re driving', group: 'Getting there' },
  { k: 'train', icon: '🚆', name: 'Train', phrase: 'you’re taking the train', group: 'Getting there' },
  { k: 'abroad', icon: '🌍', name: 'Abroad', phrase: 'abroad', group: 'Where' },
  { k: 'plug', icon: '🔌', name: 'Different plugs', phrase: 'the plugs are different', group: 'Where' },
  { k: 'hot', icon: '🌡️', name: 'Hot', phrase: 'it’s hot', group: 'Weather' },
  { k: 'cool', icon: '🧥', name: 'Cool', phrase: 'it’s cool', group: 'Weather' },
  { k: 'cold', icon: '❄️', name: 'Cold', phrase: 'it’s cold', group: 'Weather' },
  { k: 'rain', icon: '☔', name: 'Rain', phrase: 'rain’s likely', group: 'Weather' },
  { k: 'snow', icon: '🌨️', name: 'Snow', phrase: 'snow’s likely', group: 'Weather' },
  { k: 'uv', icon: '🌤️', name: 'Some sun', phrase: 'there’s some sun', group: 'Weather' },
  { k: 'sun', icon: '😎', name: 'Strong sun', phrase: 'the sun’s strong', group: 'Weather' },
];
const BY_KEY = Object.fromEntries(CONDITIONS.map(c => [c.k, c]));
export const AUTO_KEYS = ['abroad', 'plug', 'hot', 'cool', 'cold', 'rain', 'snow', 'uv', 'sun'];

// A condition's name and icon, an occasion's too. Unknown keys (an occasion deleted since) read as gone.
export function condInfo(doc, k) {
  if (Object.hasOwn(BY_KEY, k)) return BY_KEY[k];
  const g = Object.hasOwn(doc.tags, k) ? doc.tags[k] : null;
  return g && !M.gone(g) ? { k, icon: g.icon, name: g.name, group: 'Occasions' } : null;
}
// An occasion deleted since, by its name and icon, for what still comes for it: it's never on, so what came only for
// it stays home on every trip, and says so. null for anything else.
export function goneOccasion(doc, k) {
  const g = !Object.hasOwn(BY_KEY, k) && Object.hasOwn(doc.tags, k) ? doc.tags[k] : null;
  return g && M.gone(g) ? { k, icon: g.icon, name: g.name, group: 'Occasions', deleted: true } : null;
}

export const home = doc => M.pref(doc, 'home', '') || localCountry();
// Places that count as home for each other, though each has its own country code, and what Settings says of them.
// Their plugs still go by their own country.
//   US citizens need no passport between the US and Puerto Rico, Guam, the US Virgin Islands and the Northern Mariana
//   Islands (USA.gov, "Do you need a passport to travel to or from U.S. territories", updated 31 March 2026), and the
//   minor outlying islands go with them. American Samoa runs its own entry checks (a passport or a birth certificate),
//   so it stays abroad.
//   Between the UK and Jersey, Guernsey and the Isle of Man, the Common Travel Area, no passport, only photo ID (gov.je,
//   "Visa and passport requirements"; Visit Guernsey, "Travelling to Guernsey"; gov.im, "Travel information"; GOV.UK,
//   "Travelling between the UK and Ireland, Isle of Man, Guernsey or Jersey", updated 1 January 2026). Ireland is in it
//   too, but it's another country, with the euro, so local cash still fits: it stays abroad.
//   A French citizen needs only an identity card for Guadeloupe, Martinique, French Guiana, Réunion and Mayotte, which
//   use the euro (service-public.gouv.fr, "Avec quels documents un Français peut-il se rendre dans les Drom ?", checked
//   26 August 2025).
//   Nordic citizens need no passport for the Faroe Islands, only photo ID (Visit Faroe Islands, "Passport & visas"), nor
//   for Greenland (Greenland Airports, "Passport and visa": "a valid photo ID, for example a driving license"); both use
//   the Danish krone. The Netherlands' Caribbean islands want a passport from the Netherlands, so they stay abroad.
const ONE_HOME = [
  { cc: ['US', 'PR', 'GU', 'VI', 'MP', 'UM'], says: 'Trips outside the US and its territories count as abroad, and so does American Samoa.' },
  { cc: ['GB', 'JE', 'GG', 'IM'], says: 'Trips outside the UK, Jersey, Guernsey and the Isle of Man count as abroad, and so does Ireland.' },
  { cc: ['FR', 'GP', 'MQ', 'GF', 'RE', 'YT'], says: 'Trips outside France, Guadeloupe, Martinique, French Guiana, Réunion and Mayotte count as abroad.' },
  { cc: ['DK', 'FO', 'GL'], says: 'Trips outside Denmark, the Faroe Islands and Greenland count as abroad.' },
];
export const sameHome = (a, b) => a === b || ONE_HOME.some(g => g.cc.includes(a) && g.cc.includes(b));
// What counts as abroad from home, in Settings' words.
export const abroadFrom = cc => ONE_HOME.find(g => g.cc.includes(cc))?.says || 'Trips anywhere else count as abroad.';
// °F at home where the weather is reported in it: the US and its territories, Palau, Micronesia, the Marshall
// Islands and the Cayman Islands (Wikipedia, "Fahrenheit"), and Liberia.
const FAHRENHEIT = ['US', 'PR', 'GU', 'VI', 'AS', 'MP', 'PW', 'FM', 'MH', 'KY', 'LR'];
export const units = doc => M.pref(doc, 'units', '') || (FAHRENHEIT.includes(home(doc)) ? 'F' : 'C');
export const laundry = doc => M.pref(doc, 'laundry', 7);
// Laundry there, on a trip: its key in the trip's set (model.js), true for Yes, false for No, none or null for Auto. No
// counts what comes by the day for every day of the trip; Yes and Auto stop at the laundry limit, as before. A copy of
// Carry On from before it keeps it, as a condition nothing names.
export const WASH = 'laundry';
// Also: a second way of getting there, as well as the trip's own (a rental car on a flying trip, the drive to the
// airport), by its key in the trip's set, true while it's on (model.js). What comes for it comes, saying so ("Also
// driving"), and the boarding pass says both ("Flying + car"). A copy of Carry On from before it keeps it and does
// nothing with it, as it does with a way of getting there in the set.
export const ALSO = { fly: { says: 'Also flying', by: 'plane' }, drive: { says: 'Also driving', by: 'car' }, train: { says: 'Also by train', by: 'train' } };
export const alsoBy = trip => M.TRAVEL.filter(k => k !== trip.travel && trip.set?.[k]?.v === true);
// The ways a trip gets there: its own, then any it has as well.
export const ways = trip => [trip.travel, ...alsoBy(trip)];
// "Flying", "Flying + car", "Driving + plane + train".
export const byWords = trip => [BY_KEY[trip.travel].name, ...alsoBy(trip).map(k => ALSO[k].by)].join(' + ');

// "Thu, Fri and Sat"; more than three days becomes "on 5 days". Days more than a week apart have their dates, as
// a weekday alone could be either of two: "Mon 2 and Mon 9".
function dayList(list) {
  if (list.length > 3) return `on ${list.length} days`;
  const dated = num(list.at(-1)) - num(list[0]) > 6;
  const names = list.map(k => (dated ? `${weekday(k)} ${+k.slice(8)}` : weekday(k)));
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

// When something comes along, as words that finish a sentence: a condition by its phrase ("when it's cool", "when
// abroad"), an occasion by its name ("for work"), and a mix "when it's hot or for swimming". wrap(info, words) can
// dress each one, with its icon say; parts come back as a list, words as a string. Occasions deleted since are named
// only when nothing else is left to bring it, as what keeps it home: "for wedding (deleted)".
export function whenParts(doc, keys, wrap = (info, words) => words) {
  let infos = keys.map(k => condInfo(doc, k)).filter(Boolean);
  if (!infos.length) infos = keys.map(k => goneOccasion(doc, k)).filter(Boolean);
  const conds = infos.filter(i => i.phrase), occasions = infos.filter(i => !i.phrase);
  const list = (items, words) => items.flatMap((i, n) => [n ? ' or ' : '', wrap(i, words(i))]);
  const out = [];
  if (conds.length) out.push('when ', ...list(conds, i => i.phrase));
  if (occasions.length) out.push(conds.length > 1 ? ', or for ' : conds.length ? ' or for ' : 'for ', ...list(occasions, i => i.name.toLowerCase() + (i.deleted ? ' (deleted)' : '')));
  return out.filter(x => x !== '');
}
export const whenWords = (doc, keys) => whenParts(doc, keys).join('');

// What an occasion (or any condition) brings, and what it keeps home, in My list's order: comes, the bags and things
// that come along only when it's on, as one of their conditions; stays, those left home for it. A thing in a bag
// that's listed goes with its bag, so it isn't named again. Each is { bag } or { item }.
export function occasionThings(doc, k) {
  const out = { comes: [], stays: [] };
  for (const [list, field] of [[out.comes, 'when'], [out.stays, 'unless']]) {
    for (const b of M.bags(doc)) {
      if (b[field].includes(k)) list.push({ bag: b });
      else for (const it of M.items(doc, b.id)) if (it[field].includes(k)) list.push({ item: it });
    }
  }
  return out;
}

// What comes only for an occasion, so stays home on every trip once it's deleted: no other condition or occasion
// brings it. A bag's things go with it, as in occasionThings. Each is { bag } or { item }.
export function onlyFor(doc, k) {
  const only = x => x.when.includes(k) && x.when.every(w => w === k || !condInfo(doc, w));
  const out = [];
  for (const b of M.bags(doc)) {
    if (only(b)) out.push({ bag: b });
    else for (const it of M.items(doc, b.id)) if (only(it)) out.push({ item: it });
  }
  return out;
}

// "about 5 days in 10", from a share of days (0 to 1); '' when it rounds to none. round: Math.floor for a share
// under a limit, so it never reads as the limit itself.
function inTen(share, round = Math.round) {
  const n = round(share * 10);
  return n ? `about ${n} ${n === 1 ? 'day' : 'days'} in 10` : '';
}

// "a, b and c"
const and = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] || '');

// Where a trip is, day by day: its place from the day you leave, then each stop from the night you get there to the
// day before the next, the last one to the day you're back. A stop on a night outside the trip, or on the same night
// as another (the newer one counts), isn't one of them. A trip with one place is one leg, its whole trip.
//   [{ id: '' (the trip's own place) or the stop's id, place, from, to, wx }]
export function legs(trip) {
  const out = [{ id: '', place: trip.place, from: trip.start, wx: trip.wx }];
  const list = M.stops(trip).filter(s => s.from > trip.start && s.from < trip.end)
    .sort((a, b) => a.from.localeCompare(b.from) || b.t - a.t || a.id.localeCompare(b.id));
  for (const s of list) if (s.from !== out.at(-1).from) out.push({ id: s.id, place: s.place, from: s.from, wx: s.wx });
  return out.map((l, i) => ({ ...l, to: i + 1 < out.length ? add(out[i + 1].from, -1) : trip.end }));
}
// The stops a trip leaves out because their first night is outside its dates (legs() skips them), in night order: one
// phone added a stop while the other made the trip shorter before they synced, say.
export const outside = trip => M.stops(trip).filter(s => s.from <= trip.start || s.from >= trip.end).sort((a, b) => a.from.localeCompare(b.from) || a.id.localeCompare(b.id));
// The places of the latest trips, the latest first, each once: a trip's own place, then its stops. Plan a trip offers
// them to pick with one tap.
export function recentPlaces(doc, n = 4) {
  const out = [], seen = new Set();
  const list = M.trips(doc).sort((a, b) => b.start.localeCompare(a.start) || b.t - a.t || a.id.localeCompare(b.id));
  for (const t of list) {
    for (const { place: p } of legs(t)) {
      const k = !p ? '' : p.lat !== undefined ? `${p.lat},${p.lon}` : 'name:' + p.name.toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(p);
      if (out.length === n) return out;
    }
  }
  return out;
}

// What was added just for a trip (kayak paddles in the car, a birthday present), to offer when it's planned again:
// each name once, leaving out what's on My list now, each in the bag it went in on that trip if that's still there,
// else its own, else the first bag. Names match as adding a list matches them, by M.norm: case, spaces and
// punctuation don't count. [{ id, name, bag }]
export function lastAdded(doc, trip) {
  const packing = M.bags(doc).filter(b => b.kind === 'bag'), there = id => packing.some(b => b.id === id);
  const key = M.norm;
  const listed = new Set(M.items(doc).map(x => key(x.name))), seen = new Set(), out = [];
  for (const x of M.extras(trip)) {
    const k = key(x.name);
    if (listed.has(k) || seen.has(k)) continue;
    seen.add(k);
    const bag = [trip.marks?.['b:' + x.id]?.v, x.bag].find(there) || packing[0]?.id;
    if (bag) out.push({ id: x.id, name: x.name, bag });
  }
  return out;
}

// Each leg with its saved days. Together they're the trip's weather.
export const legDays = trip => legs(trip).map(l => ({ ...l, days: tripDays(l.wx, l.from, l.to, l.place) }));

// Every condition for this trip: what the place and weather say (auto), what the person set (set), the
// result (on), a few words on why for each one that's on (why), and for one the place or weather says no to, why
// not (no), and where only some of your plugs fit, which (plugNote). plugs: the sockets there, which why.plug says
// unless the person turned Different plugs on themselves ('' where there's nothing to say: at home, a place typed
// in). A trip with stops is abroad when any of its places is, has every country's plugs, and is hot, rainy and so
// on when any place's own days are; its reasons name the place.
// A trip that's over, last looked up by a copy of Carry On from before a weather rule (its lookups' v, weather.js WX_V),
// keeps what it called for then: the rules that came since don't apply to it (rulesNow). Its weather is never looked up
// again, so it keeps them for good, and a trip ticked as all packed doesn't gain something to pack after it's over.
export function conditions(doc, trip) {
  const u = units(doc), from = home(doc), ls = legDays(trip), multi = ls.length > 1;
  const rulesNow = trip.end >= clock.today() || ls.every(l => !l.days.length || (l.wx?.v || 1) >= WX_V);
  const auto = { [trip.travel]: true }, why = {}, no = {};
  let plugNote = '', sockets = '';
  why[trip.travel] = BY_KEY[trip.travel].name;
  // And another way of getting there, as well (Also).
  for (const k of alsoBy(trip)) { auto[k] = true; why[k] = ALSO[k].says; }
  // At home only when every place is known to be. A place in another country that counts as home (Puerto Rico from
  // the US) isn't abroad, but its plugs are its own.
  const known = ls.filter(l => l.place?.cc), away = known.filter(l => !sameHome(from, l.place.cc));
  if (away.length || (known.length && known.length === ls.length)) {
    auto.abroad = away.length > 0;
    const byCountry = list => [...new Map(list.map(l => [l.place.cc, l.place.country || countryName(l.place.cc)]))];
    const countries = byCountry(known.filter(l => l.place.cc !== from));
    if (auto.abroad) why.abroad = and(byCountry(away).map(([, name]) => name));
    else if (countries.length) no.abroad = `${and(countries.map(([, name]) => name))} ${countries.length > 1 ? 'count' : 'counts'} as home`;
    else no.abroad = no.plug = 'In your home country';
    // An adapter for each country whose sockets your plugs don't fit, named when the trip goes to more than one.
    const plugs = countries.map(([cc, name]) => ({ name, p: plugsFor(from, cc) })).filter(x => x.p);
    const need = plugs.filter(x => x.p.need), named = new Set(known.map(l => l.place.cc)).size > 1;
    auto.plug = need.length > 0;
    const said = new Map();
    for (const x of need.length ? need : plugs) said.set(plugText(x.p), [...(said.get(plugText(x.p)) || []), x.name]);
    if (said.size) why.plug = sockets = [...said].map(([text, names]) => (named ? `${and(names)}: ` : '') + text).join('; ') + ((need.length ? need : plugs).some(x => x.p.voltsDiffer) ? ' · check anything that heats up' : '');
    // Where only some of your plugs fit, a note (plugNote) for the Abroad line and the plug's no: the adapter stays
    // for you to bring by hand.
    const some = plugs.filter(x => !x.p.need && x.p.some), full = plugs.filter(x => !x.p.need && !x.p.some);
    if (some.length) plugNote = some.map(x => (named ? `${x.name}: ${x.p.some[0].toLowerCase()}${x.p.some.slice(1)}` : x.p.some)).join(' · ');
    if (plugs.length && !need.length) no.plug = [full.length ? (plugs.length > 1 ? `Your plugs fit in ${and(full.map(x => x.name))}` : 'Your plugs fit there') : '', plugNote].filter(Boolean).join(' · ');
  }
  const w = summarize({ days: ls.flatMap(l => l.days) });
  // With stops, each place's days on their own: what the first place that calls for something says.
  const parts = multi ? ls.map(l => ({ name: l.place?.name, w: summarize({ days: l.days }), elev: l.wx?.elev })).filter(x => x.w) : [];
  const where = test => { const x = parts.find(p => test(p.w)); return x ? ` in ${x.name}` : ''; };
  if (w && multi) {
    for (const k of ['hot', 'cold', 'rain', 'snow', 'sun', 'some']) w[k] = parts.some(x => x.w[k]);
    w.cool = !w.cold && parts.some(x => x.w.cool);
  }
  // On a trip of 8 days or more that's cold, with days of light-jacket weather too (3 lows or more between 4 and 13 °C),
  // cool comes along with cold: a month that cools from mild to frost brings the light jacket as well as the warm coat.
  const mild = w ? ls.flatMap(l => l.days).filter(d => d.lo > LIMITS.cold && d.lo <= LIMITS.cool) : [];
  const both = !!w && rulesNow && w.cold && nights(trip.start, trip.end) + 1 >= LIMITS.longDays && mild.length >= LIMITS.mildDays;
  if (both) w.cool = true;
  // Snow likely at a place 1,500 m up or higher is strong sun: fresh snow reflects most of the sun's UV back up, and there's
  // more of it up there. The place with stops, as its own lookup gives its height.
  const high = !w || !rulesNow ? null : (multi ? parts : [{ name: '', w, elev: ls[0].wx?.elev }]).find(x => x.w.snow && x.elev >= LIMITS.snowSun);
  if (high) w.sun = true;
  if (w) {
    for (const k of ['hot', 'cool', 'cold', 'rain', 'snow', 'sun']) auto[k] = w[k];
    // Some sun: a UV index of 3 or more, strong sun included, which brings sunscreen (not the sun hat). A trip that's over,
    // last looked up before there was Some sun, didn't have it.
    auto.uv = rulesNow && (w.some || w.sun);
    // Each in the words of the rule that brought it (weather.js summarize).
    const often = (share, what) => `${what} ${share >= 0.85 ? 'most days' : `on ${inTen(share) || 'about 1 day in 10'}`} this time of year`;
    // Forecast days of rain or snow name their place when they're all in one.
    const daysAt = (k, list) => { const at = parts.filter(x => x.w[k].some(d => list.includes(d))); return at.length === 1 ? ` in ${at[0].name}` : ''; };
    const rainy = parts.find(x => x.w.rain), snowy = parts.find(x => x.w.snow), sunny = parts.find(x => x.w.sun);
    const chilly = w.minLo > LIMITS.cold ? parts.find(x => x.w.cold) : null;
    why.hot = `Highs up to ${temp(w.maxHi, u)}${where(x => x.maxHi === w.maxHi)}`;
    const lowest = `Lows down to ${temp(w.minLo, u)}${where(x => x.minLo === w.minLo)}`;
    // Cool with cold, by its days of light-jacket weather: "Lows of 47–53° on 10 days", naming the place when they're all
    // in one.
    const whole = c => Math.round(u === 'C' ? c : toF(c)), mildLo = whole(Math.min(...mild.map(d => d.lo))), mildHi = whole(Math.max(...mild.map(d => d.lo)));
    const mildAt = ls.filter(l => l.days.some(d => mild.includes(d)));
    why.cool = both ? `Lows of ${mildLo === mildHi ? mildLo : `${mildLo}–${mildHi}`}° on ${mild.length} days${multi && mildAt.length === 1 ? ` in ${mildAt[0].place?.name}` : ''}` : lowest;
    why.cold = w.minLo <= LIMITS.cold ? lowest : `Highs around ${temp((chilly?.w || w).meanHi, u)}${chilly ? ` in ${chilly.name}` : ''}`;
    why.rain = w.rainDays.length ? `Rain ${w.rainLikely ? 'likely' : 'forecast'} ${dayList(w.rainDays)}${daysAt('rainDays', w.rainDays)}`
      : rainy ? often(rainy.w.wet, `Rain in ${rainy.name}`) : often(w.wet, 'Rain');
    why.snow = w.snowDays.length ? `Snow likely ${dayList(w.snowDays)}${daysAt('snowDays', w.snowDays)}`
      : snowy ? often(snowy.w.sn, `Snow in ${snowy.name}`) : often(w.sn, 'Snow');
    // The forecast's UV, or typical weather's estimate of it ("about"), or for typical days saved before there was an
    // estimate, how sunny they were.
    // Or snow up high: "Sun on snow at 2,404 m", in feet with °F.
    const height = m => (u === 'C' ? `${Math.round(m).toLocaleString('en-US')} m` : `${Math.round(m * 3.28084).toLocaleString('en-US')} ft`);
    why.sun = w.forecast && w.uv >= LIMITS.uv ? `UV up to ${Math.round(w.uv)}${where(x => x.forecast && x.uv === w.uv)}`
      : w.tuv >= LIMITS.uv ? `UV about ${Math.round(w.tuv)}${where(x => x.tuv === w.tuv)} then` : sunny ? `Strong sun in ${sunny.name} then`
        : high ? `Sun on snow at ${height(high.elev)}${high.name ? ` in ${high.name}` : ''}` : 'Strong sun then';
    // Why not: highs and lows to the nearest degree in the units shown, as the days show them, but where that lands on
    // the limit itself, just under or just over it, so a condition that's off never reads as on ("Highs just under 28°"
    // for 27.6 °C, where Hot starts at 28 °C; "Lows just over 13°" for 13.3 °C, where cool is 13 °C or less). UV and the
    // share of rainy days, which no day shows, round down instead (below).
    const deg = c => (u === 'C' ? c : toF(c));
    const highs = c => { const r = Math.round(deg(c)), lim = deg(LIMITS.hot); return r >= lim ? `just under ${Math.round(lim)}°` : `up to ${r}°`; };
    const lows = (c, k) => { const r = Math.round(deg(c)), lim = deg(LIMITS[k]); return r <= lim ? `just over ${Math.round(lim)}°` : `${r}° and up`; };
    no.hot = `Highs ${highs(w.maxHi)}`;
    no.cool = w.cold ? 'Cold instead' : `Lows ${lows(w.minLo, 'cool')}`;
    no.cold = `Lows ${lows(w.minLo, 'cold')}`;
    no.rain = w.forecast ? 'No rain forecast' : inTen(w.wet, Math.floor) ? `Rain on ${inTen(w.wet, Math.floor)}` : 'Hardly any rain then';
    no.snow = w.forecast ? 'No snow forecast' : inTen(w.sn) ? `Snow on ${inTen(w.sn)}` : 'Hardly any snow then';
    const fcUv = w.forecast && w.uv ? `UV up to ${Math.floor(w.uv)}` : '', tyUv = w.estimated ? `about ${Math.floor(w.tuv)}` : '';
    no.sun = fcUv && tyUv ? `${fcUv}, then ${tyUv}` : fcUv || (tyUv ? `UV ${tyUv} then` : 'Not much sun then');
    // Some sun as Strong sun says it, or under UV 6, rounded down, as Strong sun's no is, so the two never disagree.
    why.uv = w.sun ? why.sun : w.forecast && w.uv >= LIMITS.someUv ? `UV up to ${Math.floor(w.uv)}${where(x => x.forecast && x.uv === w.uv)}` : `UV about ${Math.floor(w.tuv)}${where(x => x.tuv === w.tuv)} then`;
    no.uv = rulesNow ? no.sun : 'Looked up before Carry On checked for it';
  }
  const on = { ...auto };
  for (const [k, m] of Object.entries(trip.set || {})) {
    // An occasion deleted since is off, though it was picked: what came only for it stays home.
    if (m.v === null || m.v === undefined || M.TRAVEL.includes(k) || k === WASH || goneOccasion(doc, k)) continue;
    on[k] = !!m.v;
    if (m.v && auto[k] !== true) why[k] = BY_KEY[k] ? 'You turned this on' : condInfo(doc, k)?.name || '';
  }
  for (const g of M.tags(doc)) if (on[g.id]) why[g.id] = g.name;
  return { auto, on, why, no, plugNote, plugs: sockets, weather: w, units: u };
}

// Whether a rule (when/unless) lets something come along, and the conditions that brought it.
export function passes(rule, on) {
  const hits = rule.when.filter(k => on[k]);
  if (rule.when.length && !hits.length) return { ok: false, hits };
  const blocks = rule.unless.filter(k => on[k]);
  return { ok: !blocks.length, hits, blocks };
}

export const days = trip => nights(trip.start, trip.end) + 1;
// Whether a thing by the day comes for every day of the trip, past the laundry limit: one that runs out (contact
// lenses, dog food: My list's every day), or any on a trip with no laundry there.
const noWash = trip => trip.set?.[WASH]?.v === false;
const everyDay = (trip, item) => !!item.every?.v || noWash(trip);
// One, two or three for each day, up to the laundry limit's days: two a day for a week is 14. Every day, for every day
// of the trip: one a day for a month is 31.
export const qtyOf = (doc, trip, item) => (item.per === 'day' ? (everyDay(trip, item) ? days(trip) : Math.min(days(trip), laundry(doc))) * (item.qty || 1) : item.qty || 1);
// Stopped at the laundry limit: by the day, not every day, on a trip longer than the limit.
const cappedOf = (doc, trip, item) => item.per === 'day' && !everyDay(trip, item) && days(trip) > laundry(doc);

// Whether a bag or list of jobs comes on a trip: its conditions say so, or it was brought along anyway, and it
// wasn't left off ('x:BAGID').
export function bagComing(trip, bag, on) {
  const pick = trip.marks?.['x:' + bag.id]?.v;
  return pick === 'add' || (pick !== 'skip' && passes(bag, on).ok);
}

// Why something isn't coming: "Only when it's cold or snow's likely", "Only for work", "Not when you're driving".
export function whyNot(doc, rule, res) {
  if (!res.ok && res.blocks?.length) return `Not ${whenWords(doc, res.blocks)}`;
  const w = whenWords(doc, rule.when);
  return w ? `Only ${w}` : '';
}

// The list for one trip.
//   mode 'go': packing to leave. 'back': packing to come home, which lists what went (or, if nothing was
//   ticked going, everything that was on the list) and the jobs before leaving the hotel.
// A whole bag or list of jobs can be left off one trip ('x:BAGID' 'skip'), or brought along when its
// conditions say no ('add'), the same way a single thing can.
// A thing goes in the bag it's in this trip: its own, or the one it was moved to ('b:ID'). It comes along when
// either of those does, so moving it out of a bag that's left off brings it.
// Going, a thing packed last (My list's Pack it last, or 'l:ID' for this trip) waits in a group of its own, the last
// things out the door, rather than in its bag, which counts without it. A whole bag packed last (My list's Pack it last
// on a bag, or 'l:BAGID' for this trip) comes after the other bags, its group marked last, and counts toward the
// morning as the last things out the door do; a thing in it packed last stays in it. One to buy there ('x:ID' 'buy', or by My list's
// Buy it there when… on a trip that calls for one of its conditions, unless 'x:ID' 'pack' packs it this trip) is on a
// list of its own, which doesn't count as packing; coming home it isn't listed, unless it was packed after all (ticked
// since it was marked to buy: packedSince). Buy it there when… is only for a thing that would be on the list: one the
// trip doesn't call for (sunscreen on a cold long stay) waits under Left off, as ever.
// Once a trip is over (its last day has passed), its list stops following My list: a thing changed on My list after that
// day (added since, or changed since) that the trip has no mark for stays off it, and going, a thing or a job ticked and
// deleted from My list since stays on, as coming home has it ('deleted'), under its list as it was when that's gone too
// (a group marked gone). A ticked job stays too where its list or its conditions no longer bring it. Either stays
// unticked once it's unticked after the trip's last day, to tick again, rather than going from the trip with the tap.
// Only when a thing last changed is saved, not when it was added, so one changed since and never marked on the trip is
// left off as well.
// The jobs for when you're home (a list of jobs with home on: the water main back on, the mail back) are in groups of
// their own (home), in either way of packing, as the trip shows them from its last day and on Coming home: ticked with
// Coming home's marks ('r:'), as a copy of Carry On from before has them, but not counted with what's back in the bags.
// Going on a trip still to come, a job My list says to do days ahead (aheadOf) is in a group of its own (ahead), due
// that many days before the first day, rather than in its list, and isn't counted for the morning. From the first day
// on, it's back in its list, as any other job.
// Returns { groups: [{ bag, rows, last? (the whole bag packed last, after the others) }], last: { bag: LAST, rows } or null, ahead: { bag: AHEAD, rows } or null, tasks: [{ bag, rows }], home: [{ bag, rows, home: true }], left: [{ item, why,
//   skipped }] (things, then jobs), leftBags: [{ bag, why, skipped, count, more }], buy: [{ id, name, bag (the bag it
//   would go in), got (ticked as got: gotBuy), extra?, rule? (the conditions of Buy it there when… the trip calls for)
//   }] (going), done, total, morning, cond }
//   count: how many of the bag's things its line stands for. more: some things in it are on the list anyway (moved
//   or added to it, or packed already), so those are more.
//   morning: going, with everything in the bags packed, how many of the last things out the door and the jobs
//   before leaving the house are still to do; otherwise 0.
// A row: { id, name, note, qty, daily (how many a day, for one by the day), capped (stopped at the laundry limit), every
//   (by the day, every day of the trip, as My list says), nowash (by the day for every day, past the laundry limit, as
//   the trip has no laundry there),
//   hits: [condition keys], key: the mark key, done, short? (see shortOf), extra?, gone?, deleted? (coming home:
//   packed going, deleted from My list since), last? and goes (the bag it goes in) for one packed last, due (the day a
//   job to do ahead is due) }
export const LAST = { id: '_last', name: 'Last thing out the door', icon: '🚪', kind: 'bag', when: [], unless: [], note: 'Still in use the night before: pack these on the way out.', order: 1e9 };
// Do it ahead: how many days before a trip a job before leaving the house is due, by My list: the job's own, or else its
// list's; 0 for the day you leave.
export const aheadOf = (doc, it) => it.ahead?.v || (Object.hasOwn(doc.bags, it.bag) && doc.bags[it.bag].ahead?.v) || 0;
// Going, on a trip still to come, the jobs to do days ahead (stop the mail), in a group of their own near the top, apart
// from Leaving the house, each with the day it's due.
export const AHEAD = { id: '_ahead', name: 'Before you go', icon: '🗓️', kind: 'leave', when: [], unless: [], note: '', order: -1e9 };
// Whether a thing is packed last on this trip: as picked for this trip, or else as My list says.
export const packedLast = (doc, trip, id) => {
  const v = trip.marks?.['l:' + id]?.v;
  return typeof v === 'boolean' ? v : !!(Object.hasOwn(doc.items, id) && doc.items[id].last?.v);
};
// Whether a whole bag is packed last on this trip: as picked for this trip ('l:BAGID'), or else as My list says.
export const bagLast = (doc, trip, id) => {
  const v = trip.marks?.['l:' + id]?.v;
  return typeof v === 'boolean' ? v : !!(Object.hasOwn(doc.bags, id) && doc.bags[id].last?.v);
};
// Whether a thing to buy there was ticked since it was marked to buy (on another phone, say), so it was packed after
// all. A tick from before is stale: Buy it there unticks it now, but a trip saved before that can still hold one.
// (The same millisecond counts as since: no one ticks and taps Buy it there in one.) One bought there by My list's Buy it
// there when… has no mark, so any tick counts: ticked on a phone with an older copy, say, which packs it as usual.
export const packedSince = (trip, id) => {
  const m = trip.marks || {};
  return m['p:' + id]?.v === 1 && m['p:' + id].t >= (m['x:' + id]?.t || 0);
};
// Got it: a thing to buy there, bought, or once the trip is over, one used up, bought again. One tick for both lists
// ('g:ID'), which counts for each when it was made since the thing went on it: since it was marked to buy there ('x:ID';
// any, for one My list's Buy it there when… buys there, which has no mark), or marked Not bringing it back ('r:ID'). So
// sunscreen got on the trip and then used up is still to buy again.
const gotSince = (trip, id, since) => { const g = trip.marks?.['g:' + id]; return g?.v === 1 && g.t >= since; };
export const gotBuy = (trip, id) => gotSince(trip, id, trip.marks?.['x:' + id]?.t || 0);
// Got again, for a thing a trip used up: ticked as got since it was marked Not bringing it back, or ticked as packed
// since then on a later trip, one that starts on or after this one's last day, so the line on Trips clears itself
// once the toothpaste bought without a tick goes in the bag. Nothing new is saved: it's read from the ticks. A packing
// tick from before it was used up isn't one (a trip packed ahead), nor is one on a trip that started before this one
// ended (two trips at once, one tube), on a trip deleted since, or for a thing to buy there on that trip (packedSince).
// Whichever is newer counts: got it unticked after the packing (the tube packed was nearly empty) leaves it to buy,
// and packed after got it was unticked, it's got. { got, packed: the later trip, when its tick is what counts, at:
// the time a tap on got it must be newer than to count }.
export function usedGot(doc, trip, id) {
  const m = trip.marks || {}, since = m['r:' + id]?.t || 0, g = m['g:' + id], ticked = g && g.t >= since ? g : null;
  let later = null;
  for (const x of M.trips(doc)) {
    const p = x.marks?.['p:' + id];
    if (x.id === trip.id || x.start < trip.end || p?.v !== 1 || !(p.t > since) || !packedSince(x, id)) continue;
    if (!later || p.t > later.t) later = { trip: x, t: p.t };
  }
  const at = Math.max(since, ticked?.t || 0, later?.t || 0);
  return later && !(ticked && ticked.t >= later.t) ? { got: true, packed: later.trip, at } : { got: ticked?.v === 1, at };
}

export function plan(doc, trip, mode = 'go') {
  const cond = conditions(doc, trip), on = cond.on;
  const marks = trip.marks || {}, t0 = today();
  // A trip that's over keeps what it had (see above).
  const over = trip.end < clock.today(), endMs = over ? endOf(trip.end) : Infinity;
  const late = it => it.t >= endMs && !['p:', 'r:', 'x:', 'b:', 'l:', 'g:', 'q:'].some(k => marks[k + it.id]);
  const mv = id => marks['b:' + id]?.v;
  const pick = id => marks['x:' + id]?.v;
  const isPacked = id => marks['p:' + id]?.v === 1;
  // On a trip that's over, ticked going, or unticked only since its last day: what it kept stays to tick again.
  const keptGoing = id => isPacked(id) || (marks['p:' + id]?.t ?? -1) >= endMs;
  const anyPacked = Object.entries(marks).some(([k, m]) => k.startsWith('p:') && m.v === 1);
  const allBags = M.bags(doc);
  const coming = b => bagComing(trip, b, on);
  const groups = new Map(), tasks = [], left = [], leftBags = [], last = [], buy = [];
  const groupOf = bag => { if (!groups.has(bag.id)) groups.set(bag.id, { bag, rows: [] }); return groups.get(bag.id); };
  const going = mode === 'go';
  // Going, a whole bag packed last, and a row packed last, which goes in its own group, saying which bag it goes in,
  // unless its bag is packed last anyway.
  const lastBag = bag => going && bag.kind === 'bag' && bagLast(doc, trip, bag.id);
  const put = (bag, row) => { if (going && !lastBag(bag) && packedLast(doc, trip, row.id)) last.push({ ...row, last: true, goes: bag }); else groupOf(bag).rows.push(row); };
  const fallback = { id: '_loose', name: 'Not in a bag', icon: '🧳', kind: 'bag', when: [], unless: [], order: 1e9 };
  const bagFor = id => allBags.find(b => b.id === id && b.kind === 'bag');
  // The conditions of My list's Buy it there when… this trip calls for, for a thing that would be on its list.
  const buyHits = (it, comes) => (comes && it.buy?.v?.length ? it.buy.v.filter(k => on[k]) : []);
  const covered = {}; // bag id → how many of its things this trip wait under its line in Left off

  for (const b of allBags.filter(b => b.kind === 'bag')) groupOf(b);
  for (const it of M.items(doc)) {
    const home = allBags.find(b => b.id === it.bag);
    if (!home || home.kind !== 'bag' || late(it)) continue;
    const to = bagFor(mv(it.id)), bag = to || home;
    const res = passes(it, on), bagIn = coming(home) || (!!to && coming(to));
    const p = pick(it.id), packed = isPacked(it.id), rule = p ? [] : buyHits(it, res.ok && bagIn);
    if ((p === 'buy' || rule.length) && (going || !packedSince(trip, it.id))) { if (going) buy.push({ id: it.id, name: it.name, bag, got: gotBuy(trip, it.id), ...(rule.length ? { rule } : {}) }); continue; }
    if (!(p === 'add' || packed || (p !== 'skip' && res.ok && bagIn))) {
      // Things in a bag that isn't coming are covered by the bag's own line.
      if (bagIn) left.push({ item: it, skipped: p === 'skip', why: p === 'skip' ? 'You left it off this trip' : whyNot(doc, it, res) });
      else covered[bag.id] = (covered[bag.id] || 0) + 1;
      continue;
    }
    if (mode === 'back' && anyPacked && !packed) continue;
    put(bag, {
      id: it.id, name: it.name, note: it.note, qty: qtyOf(doc, trip, it), daily: it.per === 'day' ? it.qty || 1 : 0, capped: cappedOf(doc, trip, it), every: it.per === 'day' && !!it.every?.v,
      nowash: it.per === 'day' && !it.every?.v && noWash(trip) && days(trip) > laundry(doc),
      hits: res.hits, key: (mode === 'go' ? 'p:' : 'r:') + it.id,
      added: p === 'add', moved: bag !== home, packedOnly: (!res.ok || !bagIn) && p !== 'add',
    });
  }
  for (const x of M.extras(trip)) {
    const packed = isPacked(x.id);
    const bag = bagFor(mv(x.id)) || bagFor(x.bag) || fallback;
    if (pick(x.id) === 'buy' && (going || !packedSince(trip, x.id))) { if (going) buy.push({ id: x.id, name: x.name, bag, got: gotBuy(trip, x.id), extra: true }); continue; }
    if (mode === 'back' && anyPacked && !packed) continue;
    put(bag, { id: x.id, name: x.name, note: '', qty: 1, hits: [], key: (mode === 'go' ? 'p:' : 'r:') + x.id, extra: true });
  }
  // Coming home, what went comes back, though it's been deleted from My list since, alone or with its bag: in the
  // bag it went in this trip, or its own if that's still there, or else with the things not in a bag. Going, so does
  // what was ticked on a trip that's over, and a job too (below).
  const listed = new Set(M.items(doc).map(x => x.id)), frozen = going && over;
  const has = frozen ? keptGoing : isPacked;
  const deletedOf = kind => Object.values(doc.items).filter(it => !listed.has(it.id) && has(it.id) && (doc.bags[it.bag]?.kind ?? 'bag') === kind);
  if (mode === 'back' || frozen) {
    const rank = it => doc.bags[it.bag]?.order ?? 1e9;
    const deleted = deletedOf('bag').sort((a, b) => rank(a) - rank(b) || a.order - b.order || a.name.localeCompare(b.name));
    for (const it of deleted) {
      const row = {
        id: it.id, name: it.name, note: it.note, qty: qtyOf(doc, trip, it), daily: it.per === 'day' ? it.qty || 1 : 0, capped: cappedOf(doc, trip, it), every: it.per === 'day' && !!it.every?.v,
        hits: [], key: (going ? 'p:' : 'r:') + it.id, deleted: true,
      };
      const bag = bagFor(mv(it.id)) || bagFor(it.bag) || fallback;
      if (going) put(bag, row); else groupOf(bag).rows.push(row);
    }
  }
  // Bags and lists of jobs not coming on this trip, the ones this way of packing shows, each with what it stands for.
  const kinds = mode === 'go' ? ['bag', 'leave'] : ['back'];
  for (const b of allBags) {
    if (!kinds.includes(b.kind) || coming(b)) continue;
    // A job ticked on a trip that's over stays on its list (below), so it isn't counted here.
    const kept = it => frozen && keptGoing(it.id), jobs = b.kind === 'bag' ? [] : M.items(doc, b.id).filter(it => !late(it));
    const count = b.kind === 'bag' ? covered[b.id] || 0 : jobs.filter(it => !kept(it)).length;
    if (!count) continue;
    const skipped = pick(b.id) === 'skip';
    leftBags.push({ bag: b, skipped, why: skipped ? 'You left it off this trip' : whyNot(doc, b, passes(b, on)), count, more: !!groups.get(b.id)?.rows.length });
  }
  // Jobs, for leaving the house or the hotel. One left off this trip, or that its conditions leave off, waits
  // under Left off while its list is coming (a list that isn't has its own line). Going on a trip that's over, a job
  // ticked stays, whatever its list's conditions or its own say now, and so does one deleted since: in its list, or
  // under its list as it was, when that's been deleted too.
  const kind = mode === 'go' ? 'leave' : 'back', leftJobs = [];
  const jobRow = (it, hits, p) => ({ id: it.id, name: it.name, note: it.note, qty: 1, hits, key: (mode === 'go' ? 'p:' : 'r:') + it.id, added: p === 'add' });
  const goneJobs = new Map(), soon = going && t0 < trip.start, early = [];
  if (frozen) for (const it of deletedOf('leave').sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))) goneJobs.set(it.bag, [...(goneJobs.get(it.bag) || []), it]);
  for (const b of allBags.filter(b => b.kind === kind && !M.isHome(b))) {
    const comes = coming(b);
    if (!comes && !frozen) continue;
    const rows = [];
    for (const it of M.items(doc, b.id)) {
      if (late(it)) continue;
      const res = passes(it, on), p = pick(it.id);
      const n = soon && aheadOf(doc, it);
      if (comes && (p === 'add' || (p !== 'skip' && res.ok))) (n ? early : rows).push({ ...jobRow(it, res.hits, p), ...(n ? { due: add(trip.start, -n) } : {}) });
      else if (frozen && keptGoing(it.id)) rows.push(jobRow(it, [], p));
      else if (comes) leftJobs.push({ item: it, skipped: p === 'skip', why: p === 'skip' ? 'You left it off this trip' : whyNot(doc, it, res) });
    }
    for (const it of goneJobs.get(b.id) || []) rows.push({ ...jobRow(it, []), deleted: true });
    goneJobs.delete(b.id);
    if (rows.length) tasks.push({ bag: b, rows });
  }
  for (const [id, its] of goneJobs) tasks.push({ bag: doc.bags[id], gone: true, rows: its.map(it => ({ ...jobRow(it, []), deleted: true })) });
  // Jobs for when you're home, ticked as Coming home ticks; one left off this trip waits under Left off, coming home.
  const home = [];
  for (const b of allBags.filter(M.isHome)) {
    if (!coming(b)) continue;
    const rows = [];
    for (const it of M.items(doc, b.id)) {
      const res = passes(it, on), p = pick(it.id);
      if (p === 'add' || (p !== 'skip' && res.ok)) rows.push({ id: it.id, name: it.name, note: it.note, qty: 1, hits: res.hits, key: 'r:' + it.id, added: p === 'add', done: (marks['r:' + it.id]?.v || 0) > 0 });
      else if (mode === 'back') leftJobs.push({ item: it, skipped: p === 'skip', why: p === 'skip' ? 'You left it off this trip' : whyNot(doc, it, res) });
    }
    if (rows.length) home.push({ bag: b, rows, home: true });
  }
  const list = [...groups.values()].filter(g => g.rows.length).map(g => (lastBag(g.bag) ? { ...g, last: true } : g)).sort((a, b) => !!a.last - !!b.last || a.bag.order - b.bag.order);
  // The last things out the door in the order of their bags, each bag's in its own order.
  const lastGroup = last.length ? { bag: LAST, rows: last.sort((a, b) => a.goes.order - b.goes.order) } : null;
  // The jobs to do ahead by when they're due, each day's in My list's order.
  const aheadGroup = early.length ? { bag: AHEAD, rows: early.sort((a, b) => a.due.localeCompare(b.due)) } : null;
  const all = [...(aheadGroup ? [aheadGroup] : []), ...list, ...(lastGroup ? [lastGroup] : []), ...tasks].flatMap(g => g.rows);
  for (const r of all) r.done = (marks[r.key]?.v || 0) > 0;
  if (going && Object.keys(marks).some(k => k[0] === 'q')) {
    for (const r of all) { const n = r.done && shortOf(trip, r, t0); if (n) { r.done = false; r.short = n; } }
  }
  if (mode === 'back') for (const r of all) r.gone = marks[r.key]?.v === 2;
  const inBags = list.filter(g => !g.last).flatMap(g => g.rows), later = [...last, ...list.filter(g => g.last).flatMap(g => g.rows), ...tasks.flatMap(g => g.rows)].filter(r => !r.done).length;
  return {
    groups: list, last: lastGroup, ahead: aheadGroup, tasks, home, left: mode === 'go' ? [...left, ...leftJobs] : leftJobs, leftBags, buy, cond,
    done: all.filter(r => r.done).length, total: all.length,
    morning: going && inBags.length && inBags.every(r => r.done) ? later : 0,
  };
}

// A thing that comes more than one (by the day, or How many), whose tick going says how many it's for (model.js pack).
export const counted = r => !!r.daily || r.qty > 1;
// Going, before the trip, a tick that stood for fewer than the row asks for now doesn't count, as one here does when the
// trip gets longer (app.js applyCounting): ticked on another phone, say, before the trip was made longer on this one.
// How many it stood for, or 0. (On a trip under way, what was ticked going stays ticked, as it does here.)
export function shortOf(trip, r, t0 = today()) {
  const p = trip.marks?.['p:' + r.id], q = trip.marks?.['q:' + r.id];
  return r.key === 'p:' + r.id && trip.start >= t0 && p?.v === 1 && q?.v > 0 && q.t >= p.t && q.v < r.qty ? q.v : 0;
}
// A row ticked: going, a thing that comes more than one is ticked for as many as it is now.
export const tick = (doc, tripId, r) => (r.key === 'p:' + r.id && !r.extra && counted(r) ? M.pack(doc, tripId, r.id, r.qty) : M.mark(doc, tripId, r.key, 1));

// Whether a thing is on a trip's list going: in its bag, with the last things out the door, or among the jobs.
export function onGoing(doc, trip, id) {
  const p = plan(doc, trip, 'go');
  return [...(p.ahead ? [p.ahead] : []), ...p.groups, ...(p.last ? [p.last] : []), ...p.tasks].some(g => g.rows.some(r => r.id === id));
}

// Something added just for one trip, put on My list for every trip: a new thing (nid) with its name, in bag, with the
// first guess at when it's needed (share.js guess). Its tick, its bag this trip, Pack it last and its tick coming home
// go with it: a tick going only if it doesn't now come more than one before the trip (under: the trip is under way),
// as applyCounting would untick it. And it stays on this trip whatever its bag or the guess says (a travel umbrella on
// a dry trip, a laptop stand in a Work bag the trip no longer brings), ticked or not, since it's there already.
export function toListDoc(doc, tripId, extraId, { nid, bag, guess = {}, under = false }) {
  const x = doc.trips[tripId]?.extras?.[extraId];
  if (!x || M.gone(x)) return doc;
  let next = M.putItem(doc, { id: nid, name: x.name, bag, when: [], unless: [], per: '', ...guess });
  const marks = next.trips[tripId].marks || {};
  const carry = k => { const v = marks[k + extraId]?.v; if (v) next = M.mark(next, tripId, k + nid, v); };
  carry('b:');
  carry('l:');
  // Whether it would be on the list unticked: a tick keeps a thing the trip no longer calls for only until it's unticked.
  if (!onGoing(next, next.trips[tripId], nid)) next = M.mark(next, tripId, 'x:' + nid, 'add');
  if (under || qtyOf(next, next.trips[tripId], next.items[nid]) <= 1) carry('p:');
  carry('r:');
  return M.removeExtra(next, tripId, extraId);
}

// A trip's list by bag, for a copy as text (share.js listText): going, the jobs to do days ahead first (Before you go),
// then the bags, the last things out the door back in theirs, saying so, a whole bag packed last saying so, then the jobs
// before leaving the house, and what's to buy there (ticked as got); coming home, the hotel checklist, then the bags,
// then the jobs for when you're home. A plug adapter says which sockets it's for (nothing where there are none to name,
// though Different plugs was turned on by hand), and coming home, a thing not coming back says so. A thing by the day
// says how many a day, and every day where it is.
// [{ name, last? (packed last), buy? (To buy there), rows: [{ name, qty, daily, every, done, note, last? }] }]
export function textGroups(doc, trip, mode = 'go') {
  const p = plan(doc, trip, mode), plugs = p.cond.plugs.split(' · ')[0].replace(/\u00a0/g, ' ');
  const bags = p.groups.map(g => ({ bag: g.bag, rows: [...g.rows], last: !!g.last }));
  // Each in its place in My list's order, something just for this trip after.
  const at = r => (Object.hasOwn(doc.items, r.id) ? doc.items[r.id].order : Infinity);
  for (const r of p.last?.rows || []) {
    let g = bags.find(x => x.bag.id === r.goes.id);
    if (!g) bags.push(g = { bag: r.goes, rows: [] });
    g.rows.push(r);
    g.rows.sort((a, b) => at(a) - at(b));
  }
  bags.sort((a, b) => a.bag.order - b.bag.order);
  const note = r => (r.gone ? 'not coming back' : mode === 'go' && r.hits.includes('plug') ? plugs : '');
  const out = (mode === 'back' ? [...p.tasks, ...bags, ...p.home] : [...(p.ahead ? [p.ahead] : []), ...bags, ...p.tasks])
    .map(g => ({ name: g.bag.name, ...(g.last ? { last: true } : {}), rows: g.rows.map(r => ({ name: r.name, qty: r.qty, daily: r.daily || 0, every: !!r.every, done: r.done, note: note(r), ...(r.last ? { last: true } : {}) })) }));
  if (mode === 'go' && p.buy.length) out.push({ name: 'To buy there', buy: true, rows: p.buy.map(x => ({ name: x.name, qty: 1, daily: 0, every: false, done: !!x.got, note: '' })) });
  return out;
}

// What a trip used up: the things on My list marked Not bringing it back coming home, in My list's order, to buy
// again before the next trip. [{ id, name, bag, got (bought again, or packed on a later trip: usedGot), packed? (that
// later trip) }], each with its bag.
export function usedUp(doc, trip) {
  const marks = trip.marks || {};
  return M.bags(doc).filter(b => b.kind === 'bag').flatMap(b => M.items(doc, b.id).filter(x => marks['r:' + x.id]?.v === 2).map(x => {
    const { got, packed } = usedGot(doc, trip, x.id);
    return { id: x.id, name: x.name, bag: b, got, ...(packed ? { packed } : {}) };
  }));
}

// The trips that are over, the latest first.
const pastTrips = (doc, t0) => M.trips(doc).filter(x => x.end < t0).sort((a, b) => b.start.localeCompare(a.start) || b.end.localeCompare(a.end) || a.id.localeCompare(b.id));

// What's still to buy again: the latest trip that's over with anything used up, and what of that isn't got yet (nor
// packed on a later trip), while some of it isn't. Trips shows it under that trip. { trip, left: [as usedUp] } or null.
export function restock(doc, t0 = today()) {
  const t = pastTrips(doc, t0).find(x => usedUp(doc, x).length);
  const left = t ? usedUp(doc, t).filter(x => !x.got) : [];
  return left.length ? { trip: t, left } : null;
}

// The jobs for when you're home still to do after the trip you're home from, the one that's over that ended last, as
// it shows them, while you're home: none while a trip is under way (another begun since it ended, or a long stay it was
// a side trip from, which has its own line on its tag from its last day, and its own ticks once home), nor for a trip
// with no list for home. Trips shows them under that trip. { trip, bag (the first list with any left), left: [rows] }
// or null.
export function homeLeft(doc, t0 = today()) {
  const all = M.trips(doc);
  if (all.some(x => x.start <= t0 && t0 <= x.end)) return null;
  const t = all.filter(x => x.end < t0).sort((a, b) => b.end.localeCompare(a.end) || b.start.localeCompare(a.start) || a.id.localeCompare(b.id))[0];
  if (!t) return null;
  const lists = plan(doc, t, 'back').home.filter(g => g.rows.some(r => !r.done));
  return lists.length ? { trip: t, bag: lists[0].bag, left: lists.flatMap(g => g.rows.filter(r => !r.done)) } : null;
}

// Ticks on too few: the mark keys of things ticked going whose count is higher in after than in before (a longer
// trip, a higher laundry limit, a higher How many), so the tick stands for fewer than the list now asks for.
export function grown(before, after, tripId) {
  const a = before.trips[tripId], b = after.trips[tripId];
  if (!a || !b || M.gone(a) || M.gone(b)) return [];
  const rows = (doc, trip) => { const p = plan(doc, trip, 'go'); return [...p.groups, ...(p.last ? [p.last] : [])].flatMap(g => g.rows); };
  const was = new Map(rows(before, a).map(r => [r.key, r.qty]));
  return rows(after, b).filter(r => (r.done || r.short) && r.qty > (was.get(r.key) ?? Infinity)).map(r => r.key);
}
