export const SCHOOL_TIMEZONE = 'Africa/Lagos';

function getLagosDateParts(date: Date = new Date()): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
} {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: SCHOOL_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  return {
    year: map.year || '2026',
    month: map.month || '01',
    day: map.day || '01',
    hour: map.hour === '24' ? '00' : map.hour || '00',
    minute: map.minute || '00',
    second: map.second || '00',
  };
}

/** Returns YYYY-MM-DD in Africa/Lagos timezone. */
export function getLagosDateString(date: Date = new Date()): string {
  const p = getLagosDateParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

/** Returns previous YYYY-MM-DD calendar date relative to a Lagos date string. */
export function getPreviousLagosDateString(date: Date = new Date()): string {
  const prevInstant = new Date(date.getTime() - 24 * 60 * 60 * 1000);
  return getLagosDateString(prevInstant);
}

/** Returns YYYY-MM in Africa/Lagos timezone. */
export function getLagosMonthString(date: Date = new Date()): string {
  const p = getLagosDateParts(date);
  return `${p.year}-${p.month}`;
}

/** Returns unambiguous 24-hour HH:MM in Africa/Lagos timezone. */
export function getLagosTimeHHMM(date: Date = new Date()): string {
  const p = getLagosDateParts(date);
  return `${p.hour}:${p.minute}`;
}

/** Returns English weekday name (e.g. "Monday") in Africa/Lagos timezone. */
export function getLagosWeekdayName(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: SCHOOL_TIMEZONE,
    weekday: 'long',
  }).format(date);
}

/** Parses 24h HH:MM string into validated hour/minute or null. */
export function parse24HourTime(hhmm: string | null | undefined): {
  hour24: number;
  minute: number;
} | null {
  const cleaned = String(hhmm || '').trim();
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(cleaned);
  if (!match) return null;
  return {
    hour24: Number(match[1]),
    minute: Number(match[2]),
  };
}

/** Formats 24-hour HH:MM string (or falls back safely) into readable "7:30 AM" / "3:45 PM". */
export function formatHHMMTo12h(hhmm: string | null | undefined): string {
  const parsed = parse24HourTime(hhmm);
  if (!parsed) return String(hhmm || '—');
  const meridiem = parsed.hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = parsed.hour24 % 12 === 0 ? 12 : parsed.hour24 % 12;
  const minStr = String(parsed.minute).padStart(2, '0');
  return `${hour12}:${minStr} ${meridiem}`;
}

/** Converts explicit 12-hour parts (1..12, 0..59, AM|PM) to unambiguous 24-hour HH:MM. */
export function convert12hTo24h(
  hour12: number,
  minute: number,
  meridiem: 'AM' | 'PM'
): string {
  const clampedH = Math.max(1, Math.min(12, Math.floor(hour12)));
  const clampedM = Math.max(0, Math.min(59, Math.floor(minute)));
  let hour24 = clampedH;
  if (meridiem === 'AM') {
    hour24 = clampedH === 12 ? 0 : clampedH;
  } else {
    hour24 = clampedH === 12 ? 12 : clampedH + 12;
  }
  return `${String(hour24).padStart(2, '0')}:${String(clampedM).padStart(2, '0')}`;
}

/** Parses 24-hour HH:MM into 12-hour picker parts. */
export function parse24hTo12hParts(hhmm: string | null | undefined): {
  hour12: number;
  minute: number;
  meridiem: 'AM' | 'PM';
} {
  const parsed = parse24HourTime(hhmm);
  if (!parsed) return { hour12: 8, minute: 0, meridiem: 'AM' };
  const meridiem: 'AM' | 'PM' = parsed.hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = parsed.hour24 % 12 === 0 ? 12 : parsed.hour24 % 12;
  return { hour12, minute: parsed.minute, meridiem };
}

/** Formats a UTC ISO string or Date in Africa/Lagos readable time, e.g., "7:38 AM". */
export function formatUtcToLagosTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: SCHOOL_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

/** Formats a UTC ISO string or Date in Africa/Lagos readable date + time. */
export function formatUtcToLagosDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: SCHOOL_TIMEZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

/** Formats a pair of check-in/check-out records cleanly, marking overnight check-outs. */
export function formatAttendanceDurationLabel(
  checkInAt: string | Date | null | undefined,
  checkOutAt: string | Date | null | undefined,
  fallbackInHHMM?: string | null,
  fallbackOutHHMM?: string | null
): { crossedMidnight: boolean; durationLabel: string } {
  if (checkInAt && checkOutAt) {
    const start = checkInAt instanceof Date ? checkInAt : new Date(checkInAt);
    const end = checkOutAt instanceof Date ? checkOutAt : new Date(checkOutAt);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end >= start) {
      const crossedMidnight = getLagosDateString(start) !== getLagosDateString(end);
      const totalMins = Math.round((end.getTime() - start.getTime()) / 60000);
      const hrs = Math.floor(totalMins / 60);
      const mins = totalMins % 60;
      const durationLabel = hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
      return { crossedMidnight, durationLabel };
    }
  }
  const inP = parse24HourTime(fallbackInHHMM);
  const outP = parse24HourTime(fallbackOutHHMM);
  if (!inP || !outP) return { crossedMidnight: false, durationLabel: '' };
  const inM = inP.hour24 * 60 + inP.minute;
  const outM = outP.hour24 * 60 + outP.minute;
  const crossedMidnight = outM < inM;
  const totalMins = crossedMidnight ? 24 * 60 - inM + outM : outM - inM;
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return {
    crossedMidnight,
    durationLabel: hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`,
  };
}
