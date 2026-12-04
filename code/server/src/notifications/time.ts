/** Time zone helpers for the day reminder (all on the standard `Intl`, no date library). */

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The time zone of the server (`TZ`), the fallback for users whose app has not reported one. */
export const serverTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** `timeZone` when it is a valid IANA name, else the server's. */
export function zoneOrServer(timeZone: string | null | undefined): string {
  if (!timeZone) return serverTimeZone();
  try {
    formatter(timeZone);
    return timeZone;
  } catch {
    return serverTimeZone();
  }
}

/** Calendar day (`YYYY-MM-DD`) and minutes since midnight of an instant in a time zone. */
export function localParts(date: Date, timeZone: string): { day: string; minutes: number } {
  const p: Record<string, string> = {};
  for (const part of formatter(timeZone).formatToParts(date)) p[part.type] = part.value;
  return {
    day: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

/** `HH:mm` → minutes since midnight. */
export const minutesOf = (time: string): number => {
  const [h = '0', m = '0'] = time.split(':');
  return Number(h) * 60 + Number(m);
};

/** Day number within a travel: the start date is day 1. */
export function dayNumberOf(startDate: string, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 864e5) + 1;
}
