/** b19e17cd Stage 2 — a leave calendar pill whose run holds the half day of a half-day-edge request is drawn as two
 * pieces: the half day itself (first → the afternoon off, 'pm'; last → the morning off, 'am') and the rest of the run as
 * full days. A run that does not hold the edge date, and every other request, is one piece, unchanged. Pure. */
export type HalfDayEdgeDay = { date: string; half: 'am' | 'pm' };
export type HalfDayEdgePillPiece = { startDate: string; endDate: string; half: 'am' | 'pm' | null };

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export function halfDayEdgePillPieces(pill: { startDate: string; endDate: string; halfDayEdgeDay?: HalfDayEdgeDay | null }): HalfDayEdgePillPiece[] {
  const { startDate, endDate } = pill, edge = pill.halfDayEdgeDay ?? null;
  if (!edge || edge.date < startDate || edge.date > endDate) return [{ startDate, endDate, half: null }];
  const half = { startDate: edge.date, endDate: edge.date, half: edge.half };
  if (startDate === endDate) return [half];
  // The edge date is the request's first or last date, so within one of its runs it is the run's start or its end.
  if (edge.date === startDate) return [half, { startDate: addDays(edge.date, 1), endDate, half: null }];
  if (edge.date === endDate) return [{ startDate, endDate: addDays(edge.date, -1), half: null }, half];
  // Not reachable for a request's own runs; drawn whole rather than guessed.
  return [{ startDate, endDate, half: null }];
}
