// Date helpers. Everything a reader sees is in one named time zone, and all
// calendar arithmetic is done on plain "YYYY-MM-DD" day keys.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
const DAY_MS = 24 * 60 * 60 * 1000;

const pad = (number) => String(number).padStart(2, '0');

/**
 * Splits an instant into calendar and clock values in a time zone.
 *
 * @param {Date|string} instant A Date or an ISO 8601 string.
 * @param {string} timeZone IANA time zone name, such as "America/New_York".
 * @returns {{year: number, month: number, day: number, hour: number, minute: number, second: number}} Local values; month is 1-12.
 * @throws {RangeError} When the instant or time zone is invalid.
 */
export function zonedParts(instant, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(instant));
  const values = {};
  for (const { type, value } of parts) if (type !== 'literal') values[type] = Number(value);
  return values;
}

/**
 * Returns the calendar day of an instant in a time zone.
 *
 * @param {Date|string} instant A Date or an ISO 8601 string.
 * @param {string} timeZone IANA time zone name.
 * @returns {string} The day as "YYYY-MM-DD".
 */
export function dayKey(instant, timeZone) {
  const { year, month, day } = zonedParts(instant, timeZone);
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * Moves a day key by a number of days.
 *
 * @param {string} key Day as "YYYY-MM-DD".
 * @param {number} days Days to add; negative moves back.
 * @returns {string} The resulting day as "YYYY-MM-DD".
 */
export function addDays(key, days) {
  return new Date(Date.parse(`${key}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Returns the Monday of the Monday-to-Sunday week that contains a day.
 *
 * @param {string} key Day as "YYYY-MM-DD".
 * @returns {string} That week's Monday as "YYYY-MM-DD".
 */
export function mondayOf(key) {
  const weekday = new Date(`${key}T00:00:00Z`).getUTCDay(); // 0 is Sunday
  return addDays(key, -((weekday + 6) % 7));
}

/**
 * Finds the instant a day starts in a time zone, allowing for daylight saving.
 *
 * @param {string} key Day as "YYYY-MM-DD".
 * @param {string} timeZone IANA time zone name.
 * @returns {Date} Local midnight as an instant.
 */
export function startOfDay(key, timeZone) {
  const wanted = Date.parse(`${key}T00:00:00Z`);
  let instant = wanted;
  // The second pass corrects the offset when a clock change is close by.
  for (let pass = 0; pass < 2; pass += 1) {
    const p = zonedParts(new Date(instant), timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    instant += wanted - shown;
  }
  return new Date(instant);
}

/**
 * Works out the calendar month a report covers.
 *
 * @param {Date} now The current instant.
 * @param {string} timeZone IANA time zone name.
 * @param {string} [requested] Month as "YYYY-MM"; the current month when omitted.
 * @returns {{label: string, firstDay: string, lastDay: string, start: string, end: string, isCurrent: boolean}}
 *   The month's name (with the year when it is not this year), first and last
 *   covered days, and the covered instants in ISO 8601. The current month ends now.
 * @throws {Error} When the month is malformed or in the future.
 */
export function reportMonth(now, timeZone, requested) {
  const today = dayKey(now, timeZone);
  const month = requested ?? today.slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error(`Month must look like 2026-01, not "${month}".`);
  if (month > today.slice(0, 7)) throw new Error(`${month} is in the future.`);
  const isCurrent = month === today.slice(0, 7);
  const firstDay = `${month}-01`;
  const nextMonth = `${addDays(firstDay, 31).slice(0, 7)}-01`;
  const name = MONTHS[Number(month.slice(5)) - 1];
  return {
    label: month.slice(0, 4) === today.slice(0, 4) ? name : `${name} ${month.slice(0, 4)}`,
    firstDay,
    lastDay: isCurrent ? today : addDays(nextMonth, -1),
    start: startOfDay(firstDay, timeZone).toISOString(),
    end: (isCurrent ? now : new Date(startOfDay(nextMonth, timeZone).getTime() - 1000)).toISOString(),
    isCurrent,
  };
}

/**
 * Formats a day for a reader.
 *
 * @param {string} key Day as "YYYY-MM-DD".
 * @returns {string} For example "Dec 5".
 */
export function shortDay(key) {
  return `${MONTHS[Number(key.slice(5, 7)) - 1].slice(0, 3)} ${Number(key.slice(8))}`;
}

/**
 * Formats a span of days for a reader.
 *
 * @param {string} first First day as "YYYY-MM-DD".
 * @param {string} last Last day, in the same month as the first.
 * @returns {string} "Dec 7-13", or "Dec 7" when both days are the same.
 */
export function daySpan(first, last) {
  return first === last ? shortDay(first) : `${shortDay(first)}-${Number(last.slice(8))}`;
}

/**
 * Formats a clock time for a reader.
 *
 * @param {string} instant ISO 8601 instant.
 * @param {string} timeZone IANA time zone name.
 * @returns {string} For example "4:59 AM", always with an ordinary space.
 */
export function clockTime(instant, timeZone) {
  const { hour, minute } = zonedParts(instant, timeZone);
  return `${hour % 12 || 12}:${pad(minute)} ${hour < 12 ? 'AM' : 'PM'}`;
}

/**
 * Returns the short name of a time zone.
 *
 * @param {string} timeZone IANA time zone name.
 * @returns {string} For example "ET" for "America/New_York".
 * @throws {RangeError} When the time zone is unknown.
 */
export function zoneLabel(timeZone) {
  return new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortGeneric' })
    .formatToParts(new Date()).find((part) => part.type === 'timeZoneName').value;
}
