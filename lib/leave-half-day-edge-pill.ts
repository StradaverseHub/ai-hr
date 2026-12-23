/** b19e17cd Stage 2 — a leave calendar pill whose run holds a half day of a half-day-edge request is drawn in up to three
 * pieces: the half day on the start date (the afternoon off, 'pm'), the full days between, and the half day on the end
 * date (the morning off, 'am'). A run that holds no edge date, and every other request, is one piece, unchanged. Pure. */
export type HalfDayEdgeDay = { date: string; half: 'am' | 'pm' };
export type HalfDayEdgePillPiece = { startDate: string; endDate: string; half: 'am' | 'pm' | null };

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export function halfDayEdgePillPieces(pill: { startDate: string; endDate: string; halfDayEdgeDays?: readonly HalfDayEdgeDay[] | null }): HalfDayEdgePillPiece[] {
  const { startDate, endDate } = pill, days = pill.halfDayEdgeDays ?? [];
  // An edge date is the request's first or last date, so within one of its runs it is the run's start or its end.
  const start = days.find((d) => d.date === startDate);
  const end = startDate === endDate ? undefined : days.find((d) => d.date === endDate);
  const pieces: HalfDayEdgePillPiece[] = [];
  if (start) pieces.push({ startDate, endDate: startDate, half: start.half });
  const from = start ? addDays(startDate, 1) : startDate, to = end ? addDays(endDate, -1) : endDate;
  if (from <= to) pieces.push({ startDate: from, endDate: to, half: null });
  if (end) pieces.push({ startDate: endDate, endDate, half: end.half });
  return pieces;
}
