// A trip as a calendar file, made in the browser, to open in a phone's calendar: an all-day event for the trip's days
// with its name, an alert at 7 pm the evening before ("Pack for Lisbon"), and the trip's link, so the alert leads to
// the list. With jobs to do days ahead (stop the mail), a second alert at 9 am on the day the first of them is due. Nothing leaves the browser. And everywhere but an iPhone or iPad, the same trip as a link to Google Calendar (below).
// No page code, so the tests run it in Node.
// The format is iCalendar (RFC 5545). The event's UID is the trip's own, and its SEQUENCE goes up with every change to
// the trip, so saving the file again after the dates change updates the event rather than adding a second one.
import { add } from './days.js';

// Text values escape backslashes, semicolons, commas and line breaks (RFC 5545, 3.3.11).
const text = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const date = k => k.replace(/-/g, '');
const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
// A line longer than 75 octets goes on over the next, which starts with a space (RFC 5545, 3.1), never splitting a
// character's bytes.
const octets = ch => new TextEncoder().encode(ch).length;
function fold(line) {
  const out = [];
  let cur = '', n = 0;
  for (const ch of line) {
    if (n + octets(ch) > (out.length ? 74 : 75)) { out.push(cur); cur = ''; n = 0; }
    cur += ch;
    n += octets(ch);
  }
  out.push(cur);
  return out.join('\r\n ');
}
// Seconds since 2026 began, from the trip's last change: it only goes up, and fits the whole number a calendar keeps.
const sequence = t => Math.max(0, Math.floor(((t || 0) - Date.UTC(2026, 0, 1)) / 1000));

// trip: { id, start, end, t }. name: what the trip is called; where: its place, if it has one; url: its link. ahead:
// { days: how many days before the first day the first of the jobs to do ahead is due, jobs: their names }, or null.
export function tripCalendar(trip, { name, where = '', url, now = Date.now(), ahead = null }) {
  // 9 am that many days before the first day starts at midnight: the hours before it, as days and hours (RFC 5545,
  // 3.3.6): a day before is -PT15H, three days before -P2DT15H.
  const early = ahead?.days > 0 && ahead.jobs?.length ? { trigger: `-P${ahead.days > 1 ? ahead.days - 1 + 'D' : ''}T15H`, what: ahead.jobs.length > 3 ? `${ahead.jobs.slice(0, 2).join(', ')} and ${ahead.jobs.length - 2} more` : ahead.jobs.length > 1 ? `${ahead.jobs.slice(0, -1).join(', ')} and ${ahead.jobs.at(-1)}` : ahead.jobs[0] } : null;
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//junkdrawer.works//Carry On//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${trip.id}@carry-on.junkdrawer.works`,
    `DTSTAMP:${stamp(now)}`,
    `LAST-MODIFIED:${stamp(trip.t || now)}`,
    `SEQUENCE:${sequence(trip.t)}`,
    // All day, from the day you leave through the day you're back: the end is the day after (RFC 5545, 3.6.1).
    `DTSTART;VALUE=DATE:${date(trip.start)}`,
    `DTEND;VALUE=DATE:${date(add(trip.end, 1))}`,
    `SUMMARY:${text(name)}`,
    where ? `LOCATION:${text(where)}` : '',
    `DESCRIPTION:${text(`Your packing list: ${url}`)}`,
    `URL:${url}`,
    // Free, not busy: it's a reminder of the trip, not a meeting.
    'TRANSP:TRANSPARENT',
    // Five hours before the first day starts at midnight: 7 pm the evening before, in the phone's own time.
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(`Pack for ${name}`)}`, 'TRIGGER:-PT5H', 'END:VALARM',
    ...(early ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(`Before ${name}: ${early.what}`)}`, `TRIGGER:${early.trigger}`, 'END:VALARM'] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean).map(fold).join('\r\n') + '\r\n';
}

// The trip as a link that opens Google Calendar with the event filled in, to save with one tap: for an Android phone
// whose only calendar is Google Calendar, which imports a calendar file only on a computer, and for a computer, which
// opens the file in its own calendar app (Google Calendar takes one only from its settings), or a Chromebook, whose
// calendar is Google Calendar. An iPhone or iPad opens the file in Calendar, so it isn't offered there. Tapped, it
// sends Google the trip's name, its days and its link, and nothing else. All day, from the day you leave through the
// day you're back
// (the end is the day after, as in the file), and free rather than busy (crm=AVAILABLE). The alert is whatever the
// calendar gives all-day events. Google doesn't document this link; its form is calendar.google.com/calendar/render
// with action=TEMPLATE.
export function googleCalendarLink(trip, { name, url }) {
  const q = new URLSearchParams({ action: 'TEMPLATE', text: name, dates: `${date(trip.start)}/${date(add(trip.end, 1))}`, details: `Your packing list: ${url}`, crm: 'AVAILABLE' });
  return `https://calendar.google.com/calendar/render?${q}`;
}
