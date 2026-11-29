import type { CalendarType } from '../types/models';

/**
 * Converts a JS Date (or epoch ms) into a logical YYYY-MM-DD key
 * respecting the device's local timezone and the user's dayStartHour (0..6).
 */
export function toLogicalDateKey(dateInput: Date | number = Date.now(), dayStartHour = 0): string {
  const d = typeof dateInput === 'number' ? new Date(dateInput) : new Date(dateInput.getTime());
  if (dayStartHour > 0 && d.getHours() < dayStartHour) {
    d.setDate(d.getDate() - 1);
  }
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

export function addDays(dateKey: string, delta: number): string {
  const d = parseDateKey(dateKey);
  d.setDate(d.getDate() + delta);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function diffDays(startKey: string, endKey: string): number {
  const a = parseDateKey(startKey).getTime();
  const b = parseDateKey(endKey).getTime();
  return Math.round((b - a) / 86400000);
}

/**
 * Returns weekday index: 0=Saturday, 1=Sunday, ..., 5=Thursday, 6=Friday (Section 4.2).
 */
export function getSpecWeekday(dateKey: string): number {
  const jsDay = parseDateKey(dateKey).getDay(); // 0=Sun..6=Sat
  return (jsDay + 1) % 7;
}

export function getWeekStartDateKey(dateKey: string, weekStart = 0): string {
  const wd = getSpecWeekday(dateKey);
  const offset = (wd - weekStart + 7) % 7;
  return addDays(dateKey, -offset);
}

export function getWeekKey(dateKey: string, weekStart = 0): string {
  const start = getWeekStartDateKey(dateKey, weekStart);
  const year = start.slice(0, 4);
  const jan1 = `${year}-01-01`;
  const daysSince = diffDays(jan1, start);
  const weekNum = Math.max(1, Math.floor(daysSince / 7) + 1);
  return `${year}-W${String(weekNum).padStart(2, '0')}`;
}

export function getWeekDates(dateKey: string, weekStart = 0): string[] {
  const start = getWeekStartDateKey(dateKey, weekStart);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function getCalendarParts(dateKey: string, calendar: CalendarType): {
  year: number;
  month: number;
  day: number;
} {
  const d = parseDateKey(dateKey);
  if (calendar === 'gregorian') {
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
  }
  const fmt = new Intl.DateTimeFormat('en-US-u-ca-persian', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  });
  const parts = fmt.formatToParts(d);
  const year = Number(parts.find((p) => p.type === 'year')?.value ?? d.getFullYear());
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? 1);
  return { year, month, day };
}

export function getMonthKey(dateKey: string, calendar: CalendarType): string {
  const { year, month } = getCalendarParts(dateKey, calendar);
  const prefix = calendar === 'jalali' ? 'J' : 'G';
  return `${prefix}${year}-${String(month).padStart(2, '0')}`;
}

export function getMonthDates(anchorDateKey: string, calendar: CalendarType): string[] {
  const target = getCalendarParts(anchorDateKey, calendar);
  // Walk backwards to day 1 of the month, then forward until month changes
  let cursor = anchorDateKey;
  for (let i = 0; i < 32; i++) {
    const prev = addDays(cursor, -1);
    const p = getCalendarParts(prev, calendar);
    if (p.month !== target.month || p.year !== target.year) break;
    cursor = prev;
  }
  const result: string[] = [];
  for (let i = 0; i < 32; i++) {
    const p = getCalendarParts(cursor, calendar);
    if (p.month !== target.month || p.year !== target.year) break;
    result.push(cursor);
    cursor = addDays(cursor, 1);
  }
  return result;
}

export function formatReadableDate(
  dateKey: string,
  lang: 'fa' | 'en',
  calendar: CalendarType,
  withYear = false
): string {
  const d = parseDateKey(dateKey);
  const locale =
    lang === 'fa'
      ? calendar === 'jalali'
        ? 'fa-IR-u-ca-persian'
        : 'fa-IR-u-ca-gregory'
      : calendar === 'jalali'
        ? 'en-US-u-ca-persian'
        : 'en-US-u-ca-gregory';
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    ...(withYear ? { year: 'numeric' } : {}),
  }).format(d);
}

export function formatMonthTitle(
  dateKey: string,
  lang: 'fa' | 'en',
  calendar: CalendarType
): string {
  const d = parseDateKey(dateKey);
  const locale =
    lang === 'fa'
      ? calendar === 'jalali'
        ? 'fa-IR-u-ca-persian'
        : 'fa-IR-u-ca-gregory'
      : calendar === 'jalali'
        ? 'en-US-u-ca-persian'
        : 'en-US-u-ca-gregory';
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(d);
}

export function formatShortWeekday(specWeekday: number, lang: 'fa' | 'en'): string {
  const fa = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];
  const en = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  return (lang === 'fa' ? fa : en)[specWeekday % 7];
}

export function formatFullWeekday(specWeekday: number, lang: 'fa' | 'en'): string {
  const fa = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
  const en = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  return (lang === 'fa' ? fa : en)[specWeekday % 7];
}
