// Place search, forecasts and past weather from Open-Meteo (free, no key, CC BY 4.0).
// Everything is kept in °C, millimetres and centimetres; the page converts for show.
import { add, range, yearsBack } from './days.js';

export const API = {
  geocode: 'https://geocoding-api.open-meteo.com/v1/search',
  forecast: 'https://api.open-meteo.com/v1/forecast',
  archive: 'https://archive-api.open-meteo.com/v1/archive',
};
// The forecast reaches 16 days ahead, today included. Past that, a trip gets the weather the same weeks had
// in each of the last three years.
export const AHEAD = 15;
const YEARS = [1, 2, 3];
// Which of Carry On's weather rules read a lookup (its v): 2 since cool came along with cold on a long trip, Some sun came
// in, and snow on high ground counted as strong sun. A trip still to come or under way goes by the rules as they are
// now, whatever its lookup says; one that's over keeps the rules of its last lookup, which is never made again (rules.js
// conditions), so it doesn't change what it called for.
export const WX_V = 2;

// The last day the forecast has. Open-Meteo counts its 16 days from today in UTC, so where today has already
// begun ahead of UTC (Tokyo, Sydney, India, Europe just after midnight), it ends a day sooner than the local date says.
export function forecastEdge(today, now = Date.now()) {
  const utc = new Date(now).toISOString().slice(0, 10);
  return add(utc < today ? utc : today, AHEAD);
}

// fetch, but when the connection itself fails, say which service couldn't be reached
// rather than passing on the browser's own words ("Failed to fetch", "Load failed"). A service that's busy or down
// says so in plain words, with no status code; anything else gives the service's own words.
async function reach(url, signal, what) {
  let res;
  try {
    res = await fetch(url, { signal });
  } catch (e) {
    if (e instanceof TypeError) throw new Error(`Couldn’t reach ${what}.`);
    throw e;
  }
  if (!res.ok) {
    let reason = '';
    try { reason = (await res.json()).reason || ''; } catch { /* not JSON */ }
    const What = what[0].toUpperCase() + what.slice(1);
    // 429 is one of Open-Meteo's limits used up: a day's lookups, or an hour's or a minute's, and only the first is
    // "today". A trip's weather is looked up again by itself; place search, when something's typed.
    const many = /daily/i.test(reason) ? 'too many lookups today' : 'too many lookups just now';
    const msg = res.status === 429 ? `${What} has had ${many}. ${what === 'place search' ? 'Try again later.' : 'It tries again later.'}`
      : res.status >= 500 ? `${What} isn’t answering right now.`
        : `${What} said no (${res.status}${reason ? `: ${String(reason).replace(/\.$/, '')}` : ''}).`;
    throw Object.assign(new Error(msg), { status: res.status, reason });
  }
  return res.json();
}

export async function searchPlaces(query, { signal } = {}) {
  const q = query.trim();
  if (q.length < 2) return [];
  const go = extra => reach(`${API.geocode}?${new URLSearchParams({ name: q, count: 8, language: 'en', format: 'json', ...extra })}`, signal, 'place search');
  let results = (await go({})).results || [];
  // A bare 5-digit number is most likely a US ZIP code.
  if (!results.length && /^\d{5}$/.test(q)) results = (await go({ countryCode: 'US' })).results || [];
  return results.map(r => ({
    name: r.name, admin: r.admin1 || '', country: r.country || '', cc: r.country_code || '',
    lat: r.latitude, lon: r.longitude,
  }));
}

export function placeLabel(p) {
  if (!p) return '';
  const parts = [p.name];
  if (p.admin && p.admin !== p.name && (p.cc === 'US' || p.cc === 'CA' || p.cc === 'AU')) parts.push(p.admin);
  if (p.country && p.country !== p.name && p.cc !== 'US') parts.push(p.country);
  return parts.join(', ');
}

const loc = p => ({ latitude: p.lat.toFixed(4), longitude: p.lon.toFixed(4), timezone: 'auto' });

export function forecastUrl(p, start, end) {
  return `${API.forecast}?${new URLSearchParams({
    ...loc(p), start_date: start, end_date: end,
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,rain_sum,showers_sum,snowfall_sum,uv_index_max,weather_code',
  })}`;
}
export function archiveUrl(p, start, end) {
  return `${API.archive}?${new URLSearchParams({
    ...loc(p), start_date: start, end_date: end,
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,rain_sum,snowfall_sum,shortwave_radiation_sum',
  })}`;
}

// About how strong the sun is at noon on a day too far off for the forecast's own UV index: the UV under a clear sky
// for how high the sun gets there that day, less what that day's clouds usually take off. lat in degrees, day a
// date ('2027-01-14'), elev the ground's height in metres, rad the day's sunshine (shortwave radiation, MJ/m²).
//   Clear sky: 12.5 × μ^2.42, μ the cosine of the sun's angle from overhead at noon (Madronich, "Analytic formula
//   for the clear-sky UV index", Photochemistry and Photobiology 83, 2007), from the latitude and the sun's
//   declination (FAO Irrigation and Drainage Paper 56, Allen et al. 1998, eq. 24). About 10% more for each 1000 m up
//   (WHO, "Global Solar UV Index: A Practical Guide", 2002).
//   Clouds: the day's sunshine over a clear day's there (FAO-56 eqs. 21 and 37), at most 1.
export function uvEstimate(lat, day, elev, rad) {
  const y = +day.slice(0, 4), j = (Date.UTC(y, +day.slice(5, 7) - 1, +day.slice(8, 10)) - Date.UTC(y, 0, 1)) / 864e5 + 1;
  const phi = lat * Math.PI / 180, dec = 0.409 * Math.sin(2 * Math.PI * j / 365 - 1.39), dr = 1 + 0.033 * Math.cos(2 * Math.PI * j / 365);
  const ws = Math.acos(Math.max(-1, Math.min(1, -Math.tan(phi) * Math.tan(dec))));
  const ra = 24 * 60 / Math.PI * 0.082 * dr * (ws * Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.sin(ws));
  const clearDay = (0.75 + 2e-5 * elev) * ra;
  const cloud = clearDay > 0 ? Math.max(0, Math.min(1, rad / clearDay)) : 0;
  const mu = Math.max(0, Math.cos(phi - dec));
  return 12.5 * mu ** 2.42 * (1 + 0.1 * Math.max(0, elev) / 1000) * cloud;
}

// Typical weather for some days (in order): each day's week, the same date and three days either side, in each of the
// last three years, averaged. One date in three years can only have rained in none, one, two or all three of them, so
// a weekend planned far ahead would get the umbrella or not by which years happened to rain on those dates; its week, 21
// days, says how often it rains then. Each year is read by its own dates, so 29 February, which most years don't have,
// reads 1 March. A year that fails adds its error to errors, and the days are made from the others. Each day has an
// estimate of its UV (uvEstimate), from the place's height as the archive gives it, which goes in found.elev.
const WEEK = 3;
async function typical(place, keys, today, signal, errors, found = {}) {
  // The archive runs about a week behind, so only years whose weeks are already in it.
  const years = YEARS.filter(n => add(yearsBack(keys.at(-1), n), WEEK) <= add(today, -7));
  const got = await Promise.allSettled(years.map(n => reach(archiveUrl(place, add(yearsBack(keys[0], n), -WEEK), add(yearsBack(keys.at(-1), n), WEEK)), signal, 'the weather service')));
  const sets = [];
  let elev = 0;
  got.forEach((g, i) => {
    if (g.status === 'rejected') { errors.push(g.reason); return; }
    const s = g.value.daily || {};
    if (Number.isFinite(g.value.elevation)) found.elev = elev = g.value.elevation;
    sets.push({ n: years[i], s, row: new Map((s.time || []).map((k, j) => [k, j])) });
  });
  const out = {};
  for (const k of keys) {
    const rows = sets.flatMap(({ n, s, row }) => range(add(yearsBack(k, n), -WEEK), add(yearsBack(k, n), WEEK)).map(day => {
      const j = row.get(day);
      return j === undefined ? null : { hi: s.temperature_2m_max?.[j], lo: s.temperature_2m_min?.[j], mm: s.precipitation_sum?.[j], rain: s.rain_sum?.[j], sn: s.snowfall_sum?.[j], rad: s.shortwave_radiation_sum?.[j] };
    })).filter(r => r && r.hi != null && r.lo != null);
    if (!rows.length) continue;
    const mean = f => rows.reduce((a, r) => a + (r[f] ?? 0), 0) / rows.length;
    out[k] = {
      d: k, typ: 1, hi: mean('hi'), lo: mean('lo'), mm: mean('mm'), rad: mean('rad'), uv: uvEstimate(place.lat, k, elev, mean('rad')),
      wet: rows.filter(r => rainOf({ mm: r.mm, snow: r.sn, rain: r.rain }) >= 1).length / rows.length,
      sn: rows.filter(r => (r.sn ?? 0) >= 0.5).length / rows.length,
    };
  }
  return out;
}

// What a lookup that didn't all come back says, under the weather (its err).
export const SHORT = {
  missing: 'Couldn’t get the weather for every day.',
  forecast: 'Couldn’t get the forecast, so these days show typical weather.',
  gaps: 'The forecast left out some days, so they show typical weather.',
  years: 'Couldn’t get every past year, so typical weather comes from fewer of them.',
  // The last forecast kept, from when it was: "this one is from 9:40 AM", or "from yesterday, 9:40 PM".
  kept: (at, now) => {
    const day = t => new Date(t).toDateString(), time = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return `Couldn’t update the forecast; this one is from ${day(at) === day(now) ? '' : 'yesterday, '}${time}.`;
  },
  keptGaps: ' Days it didn’t reach show typical weather.',
};
const KEPT = /^Couldn’t update the forecast;/;
// A forecast is kept for a day at most: past that, typical weather is closer.
const KEEP_MS = 86400e3;
// When a saved lookup's forecast is from: when it was looked up, or for one that kept an earlier forecast, that
// one's time. One that kept an earlier forecast without saying when (a copy of Carry On from before forecasts were
// kept saved it) is too old to keep again.
const forecastAt = wx => wx.fcAt || (KEPT.test(wx.err || '') ? 0 : wx.at || 0);

// The weather for each day of a trip: the forecast for the days it reaches, and for the rest the average of
// the same weeks in the last three years (typical). Days long gone get nothing (a past trip keeps what it had).
// Days the forecast should have had but didn't (it failed, or left a day out) get typical weather instead, and a
// lookup that didn't all come back says so in err. Its last day or two often come back empty, though (Open-Meteo's
// European model reaches 15 days, not 16, and the others fill the 16th later in the day): days missing at the very end
// of what was asked, in the window's last three days, are past the forecast, like the days after its edge, and say
// nothing. When the forecast fails, the last lookup (prev) keeps the days its forecast had, if that forecast is less
// than a day old, and fcAt says when it's from. With no connection and nothing new to go with them, it fails as a
// whole. elev: the place's height in metres, as the forecast or the archive gives it (the last lookup's, when neither
// came back), for snow on high ground (rules.js conditions).
export async function tripWeather(place, start, end, today, { signal, now = Date.now(), prev = null } = {}) {
  if (!place || place.lat === undefined) throw new Error('This trip has no place to look up.');
  const days = range(start, end);
  const last = forecastEdge(today, now), first = add(today, -60);
  const fc = days.filter(d => d >= first && d <= last), ty = days.filter(d => d > last);
  const out = {}, errors = [], found = {};
  let fcErr = null;
  const forecast = !fc.length ? null : reach(forecastUrl(place, fc[0], fc.at(-1)), signal, 'the weather service').then(raw => {
    const d = raw.daily || {};
    if (Number.isFinite(raw.elevation)) found.elev = raw.elevation;
    (d.time || []).forEach((k, i) => {
      if (d.temperature_2m_max?.[i] == null || d.temperature_2m_min?.[i] == null) return;
      const rain = d.rain_sum?.[i], showers = d.showers_sum?.[i];
      out[k] = {
        d: k, hi: d.temperature_2m_max[i], lo: d.temperature_2m_min[i], mm: d.precipitation_sum?.[i] ?? 0,
        pop: d.precipitation_probability_max?.[i] ?? undefined, snow: d.snowfall_sum?.[i] ?? 0,
        rain: rain == null && showers == null ? undefined : (rain ?? 0) + (showers ?? 0),
        uv: d.uv_index_max?.[i] ?? undefined, code: d.weather_code?.[i] ?? undefined,
      };
    });
  }).catch(e => {
    // Open-Meteo's own words for a day past its edge, should one still be asked for.
    fcErr = e.status === 400 && /out of allowed range/.test(e.reason) ? new Error('The forecast doesn’t reach that far yet.') : e;
  });
  if (ty.length) Object.assign(out, await typical(place, ty, today, signal, errors, found));
  await forecast;
  // The forecast failed: the last one's days, while it's fresh enough.
  let kept = 0;
  const was = fcErr && prev && forPlace(prev, place) ? forecastAt(prev) : 0;
  if (was && now - was < KEEP_MS) {
    const old = new Map((prev.days || []).filter(d => !d.typ).map(d => [d.d, d]));
    for (const k of fc) if (!out[k] && old.has(k)) { out[k] = old.get(k); kept++; }
  }
  const gaps = fc.filter(k => !out[k]);
  // Where a forecast that came back stops: the days after its last full one, to the end of what was asked, are its
  // tail when they're all in the window's last three days. Only the rest (holes) are days it left out.
  const upTo = fcErr ? null : fc.filter(k => out[k]).at(-1) || '';
  const after = upTo === null ? [] : fc.filter(k => k > upTo);
  const tail = after.length && after[0] >= add(last, -2) ? after : [];
  const holes = gaps.filter(k => !tail.includes(k));
  if (gaps.length && !signal?.aborted) Object.assign(out, await typical(place, gaps, today, signal, errors, found));
  if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
  const list = days.map(k => out[k]).filter(Boolean), missing = days.some(k => k >= first && !out[k]);
  // Nothing new, and the weather service couldn't be reached at all (no connection, say), or what's kept doesn't
  // cover the trip (typical weather past the forecast couldn't come either): the last lookup stays as it is, and the
  // page says why. One that answered with an error (busy, or a day's lookups used up) keeps its days.
  if (!list.length || (list.length === kept && (!fcErr.status || missing))) throw fcErr || errors[0] || new Error('No weather came back for those days.');
  const wx = { at: now, for: placeKey(place), days: list, v: WX_V };
  const elev = found.elev ?? (prev && forPlace(prev, place) && Number.isFinite(prev.elev) ? prev.elev : null);
  if (elev !== null) wx.elev = Math.round(elev);
  if (kept) wx.fcAt = was;
  const err = missing ? SHORT.missing
    : kept ? SHORT.kept(was, now) + (gaps.length ? SHORT.keptGaps : '')
      : fcErr ? SHORT.forecast : holes.length ? SHORT.gaps : errors.length ? SHORT.years : '';
  if (err) wx.err = err;
  return wx;
}

// The place a lookup was for, as "lat,lon" the way a trip keeps them (model.js cleanPlace, to 4 decimals), and ''
// for a place that wasn't looked up (typed by hand).
const r4 = x => Math.round(x * 1e4) / 1e4;
export const placeKey = p => (typeof p?.lat === 'number' && typeof p?.lon === 'number' ? `${r4(p.lat)},${r4(p.lon)}` : '');
// Whether saved weather is for the trip's place. A lookup saved before lookups said where they were for counts.
const forPlace = (wx, place) => !wx?.for || wx.for === placeKey(place);

// The saved days that belong to a trip. A lookup from before its place or dates changed can come back from
// another device's copy, with days that aren't the trip's: another place's days don't count at all.
export const tripDays = (wx, start, end, place) => (forPlace(wx, place) ? (wx?.days || []).filter(d => d.d >= start && d.d <= end) : []);

// Old enough to look up again: a forecast after three hours. Typical weather doesn't change, so only once the
// forecast reaches it (or after a week). A lookup that didn't all come back, after half an hour, and one that
// isn't for these days (the dates changed) or this place, at once.
// The forecast's last three days are often still empty (see tripWeather), so a typical day there waits for the next
// three-hourly look, which picks up a later run that reaches it; a typical day before them is looked up at once.
export function stale(wx, start, end, today, now = Date.now(), place) {
  if (end < add(today, -1)) return false;
  if (!wx || !wx.days.length || !forPlace(wx, place)) return true;
  if (wx.err) return now - wx.at > 30 * 60e3;
  const have = new Set(wx.days.map(d => d.d)), first = add(today, -60);
  if (range(start > first ? start : first, end).some(k => !have.has(k))) return true;
  const forecast = wx.days.some(d => !d.typ);
  if (now - wx.at > (forecast ? 3 * 3600e3 : 7 * 86400e3)) return true;
  const edge = forecastEdge(today, now), typ = wx.days.filter(d => d.typ && d.d <= edge);
  return typ.some(d => d.d <= add(edge, -3)) || (typ.length > 0 && now - wx.at > 3 * 3600e3);
}

// What the weather means for packing. Thresholds in °C. On a trip of longDays or more, cool comes along with cold when
// mildDays of its days have a low between cold and cool (rules.js conditions).
// Some sun is a UV index of someUv or more (the WHO: protection from UV 3), strong sun uv or more, or snow likely at a
// place snowSun metres up or higher.
export const LIMITS = { hot: 28, cool: 13, cold: 4, coldDay: 10, rainPop: 50, rainMm: 3, rainShare: 0.3, snowCm: 0.5, snowShare: 0.15, uv: 6, someUv: 3, snowSun: 1500, rad: 20, longDays: 8, mildDays: 3 };

// The rain on a day, in mm. Open-Meteo's precipitation total and its chance of precipitation take in snow as well,
// so a snow day would otherwise bring an umbrella. Days saved before the rain was asked for take the snow off the
// total, at Open-Meteo's own rate: 7 cm of snow is about 10 mm of water.
export const rainOf = d => d.rain ?? Math.max(0, (d.mm ?? 0) - (d.snow ?? 0) * 10 / 7);
// WMO weather codes for snow: snowfall, snow grains and snow showers.
export const snowCode = c => (c >= 71 && c <= 77) || c === 85 || c === 86;
// A rain day in the forecast: 3 mm of rain, or a 50% chance, unless the day is snow with hardly any rain.
const rainy = d => rainOf(d) >= LIMITS.rainMm || ((d.pop ?? 0) >= LIMITS.rainPop && !(snowCode(d.code) && rainOf(d) < 1));

export function summarize(wx) {
  const days = wx?.days || [];
  if (!days.length) return null;
  const fc = days.filter(d => !d.typ), ty = days.filter(d => d.typ);
  const mean = (list, f) => (list.length ? list.reduce((a, d) => a + (d[f] ?? 0), 0) / list.length : 0);
  const maxHi = Math.max(...days.map(d => d.hi)), minLo = Math.min(...days.map(d => d.lo));
  const meanHi = mean(days, 'hi');
  const rainDays = fc.filter(rainy).map(d => d.d);
  // Likely when each of them had a 50% chance; otherwise some came from the millimetres alone.
  const rainLikely = fc.filter(rainy).every(d => (d.pop ?? 0) >= LIMITS.rainPop);
  const snowDays = fc.filter(d => (d.snow ?? 0) >= LIMITS.snowCm).map(d => d.d);
  const wet = mean(ty, 'wet'), sn = mean(ty, 'sn');
  // Strong sun: the forecast's UV index, or for typical weather its estimate (tuv). Typical days saved before there
  // was an estimate go by how much sunshine they had (rad), until they're looked up again.
  const est = ty.filter(d => d.uv !== undefined), unrated = ty.filter(d => d.uv === undefined);
  const uv = fc.length ? Math.max(...fc.map(d => d.uv ?? 0)) : 0, tuv = est.length ? Math.max(...est.map(d => d.uv)) : 0;
  const rad = mean(unrated, 'rad');
  const cold = minLo <= LIMITS.cold || meanHi <= LIMITS.coldDay;
  return {
    maxHi, minLo, meanHi, rainDays, rainLikely, snowDays, wet, sn, uv, tuv, rad,
    typical: ty.length > 0, forecast: fc.length > 0, estimated: est.length > 0,
    hot: maxHi >= LIMITS.hot,
    cold,
    cool: !cold && minLo <= LIMITS.cool,
    rain: rainDays.length > 0 || (ty.length > 0 && wet >= LIMITS.rainShare),
    snow: snowDays.length > 0 || (ty.length > 0 && sn >= LIMITS.snowShare),
    sun: uv >= LIMITS.uv || tuv >= LIMITS.uv || (unrated.length > 0 && rad >= LIMITS.rad),
    // Some sun, UV 3 or more: by the forecast's UV or typical weather's estimate (rules.js).
    some: uv >= LIMITS.someUv || tuv >= LIMITS.someUv,
  };
}

// A picture for a day: the forecast's own weather code, or a guess from the typical numbers.
export function dayIcon(d) {
  if (d.typ) return d.sn >= 0.3 ? '🌨️' : d.wet >= 0.5 ? '🌧️' : d.wet >= 0.3 ? '🌦️' : d.rad >= 18 ? '☀️' : '⛅';
  const c = d.code;
  if (c === undefined) return '·';
  if (c === 0) return '☀️';
  if (c <= 2) return '🌤️';
  if (c === 3) return '☁️';
  if (c <= 48) return '🌫️';
  if (c <= 57) return '🌦️';
  if (c <= 67) return '🌧️';
  if (c <= 77) return '🌨️';
  if (c <= 82) return '🌦️';
  if (c <= 86) return '🌨️';
  return '⛈️';
}

// The same, in words, for a screen reader: the picture is hidden from it.
export function dayWords(d) {
  if (d.typ) return d.sn >= 0.3 ? 'snowy' : d.wet >= 0.5 ? 'often wet' : d.wet >= 0.3 ? 'sometimes wet' : d.rad >= 18 ? 'usually sunny' : 'usually dry';
  const c = d.code;
  if (c === undefined) return '';
  if (c === 0) return 'sunny';
  if (c <= 2) return 'partly cloudy';
  if (c === 3) return 'cloudy';
  if (c <= 48) return 'fog';
  if (c <= 57) return 'drizzle';
  if (c <= 67) return 'rain';
  if (c <= 77) return 'snow';
  if (c <= 82) return 'showers';
  if (c <= 86) return 'snow showers';
  return 'thunderstorms';
}

export const toF = c => c * 9 / 5 + 32;
export const temp = (c, units) => `${Math.round(units === 'C' ? c : toF(c))}°`;

