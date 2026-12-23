/**
 * a32e894e revision 4 — the Leave Configuration list's order and status filter, the pure half (app/admin/leave-config/
 * types/leave-type-list.tsx). The server orders the rows: active ones A–Z, then inactive ones A–Z.
 *
 * A ROW NEVER MOVES UNDER THE POINTER. Switching a leave type off sends it to the end of that order, and out of a list
 * filtered to active ones, so the row that was just clicked would jump away and another would take its place. The list
 * therefore keeps the order and the filter's answer it had when it was drawn; the switch and the word on the row do
 * change. Choosing a filter, or opening the page again, draws it afresh.
 */
export type LeaveTypeStatusFilter = 'all' | 'active' | 'inactive';

type Row = { id: string; archived: boolean };

/** What the list keeps from the moment it was drawn: the order, and each row's status then. */
export type DrawnList = { order: readonly string[]; archived: ReadonlyMap<string, boolean> };

export function drawList(items: readonly Row[]): DrawnList {
  return { order: items.map((i) => i.id), archived: new Map(items.map((i) => [i.id, i.archived])) };
}

/**
 * The rows to show, in the order they were drawn in. A leave type that has gone is left out; one that has come since
 * (added on another screen) stands where the server puts it, after the row that comes before it there.
 */
export function rowsAsDrawn<T extends Row>(items: readonly T[], drawn: DrawnList, filter: LeaveTypeStatusFilter): T[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const order = drawn.order.filter((id) => byId.has(id));
  const placed = new Set(order);
  items.forEach((item, n) => {
    if (placed.has(item.id)) return;
    order.splice(n === 0 ? 0 : order.indexOf(items[n - 1]!.id) + 1, 0, item.id);
    placed.add(item.id);
  });
  return order
    .map((id) => byId.get(id)!)
    .filter((i) => filter === 'all' || (drawn.archived.get(i.id) ?? i.archived) === (filter === 'inactive'));
}
