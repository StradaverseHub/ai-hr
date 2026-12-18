/**
 * 5bd47b9c stage 1 — the leave type rail's search. Pure, so the rail and its tests share one rule.
 *
 * A type matches when its name OR its code contains what was typed, ignoring case and accents ("cuti" finds
 * "Cutí", "al" finds code "AL"). Blank or spaces-only input matches everything, so clearing the box brings the
 * whole list back.
 */
export function foldForSearch(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase().trim();
}

export function matchesLeaveTypeSearch(item: { name: string; code: string }, query: string): boolean {
  const q = foldForSearch(query);
  if (q === '') return true;
  return foldForSearch(item.name).includes(q) || foldForSearch(item.code).includes(q);
}
