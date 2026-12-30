/**
 * The quarterly check-in on the 70-20-10: its windows, what a quarter asks and what it takes. Pure.
 * OneHR's `onehr_idp27_checkin.py`, in its words and order. Days are Malaysian ISO days (`YYYY-MM-DD`).
 */
export type Quarter = 1 | 2 | 3 | 4;
export const QUARTERS: readonly Quarter[] = [1, 2, 3, 4];

/** One quarter's window as its owner stores it. A missing day keeps the quarter shut. */
export interface QuarterDates {
  q: Quarter;
  opens: string | null;
  due: string | null;
}

export type WindowState = 'open' | 'closed' | 'not_yet' | 'no_date';

export interface QuarterWindow extends QuarterDates {
  state: WindowState;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const day = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
export const dayFull = (iso: string) => `${day(iso)} ${iso.slice(0, 4)}`;

const isDay = (s: string | null | undefined): s is string =>
  !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

/**
 * All four quarters as of `today`. The closing day counts to its end. A quarter without both days, one that opens after
 * it is due, and any two that overlap are all treated as having no date.
 */
export function quarterWindows(dates: readonly QuarterDates[], today: string): QuarterWindow[] {
  const set = QUARTERS.map((q) => {
    const rows = dates.filter((d) => d.q === q);
    const [row] = rows;
    const ok = rows.length === 1 && isDay(row.opens) && isDay(row.due) && row.opens <= row.due;
    return { q, opens: ok ? row.opens : null, due: ok ? row.due : null };
  });
  const clash = new Set<Quarter>();
  for (const a of set) {
    for (const b of set) {
      if (a.q < b.q && a.due && b.opens && b.opens <= a.due) clash.add(a.q).add(b.q);
    }
  }
  return set.map(({ q, opens, due }): QuarterWindow => {
    if (!opens || !due || clash.has(q)) return { q, opens: null, due: null, state: 'no_date' };
    return { q, opens, due, state: today < opens ? 'not_yet' : today <= due ? 'open' : 'closed' };
  });
}
