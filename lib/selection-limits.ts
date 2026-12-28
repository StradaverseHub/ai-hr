/**
 * 4a310717 — A SAVED GROUP'S LIMITS, split into the ones the panel offers as filters and the ones it does not.
 *
 * The panel offers ten filters; a group made in the older rule editor or by an import can also be limited by hire date, years of
 * service, gender and more. Those used to be dropped when the panel saved, and more employees joined the table with nobody told.
 * The panel now keeps them, says them, and sends them back with every search and save until HR removes them. Pure.
 */
export type GroupLimits = Record<string, unknown>;

const narrows = (v: unknown): boolean => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== '');

export function splitGroupLimits(
  criteria: GroupLimits | null | undefined,
  offered: ReadonlySet<string>,
): { filters: Record<string, string[]>; kept: GroupLimits } {
  const filters: Record<string, string[]> = {};
  const kept: GroupLimits = {};
  for (const [name, value] of Object.entries(criteria ?? {})) {
    if (!narrows(value)) continue;
    if (offered.has(name) && Array.isArray(value)) filters[name] = value.filter((v): v is string => typeof v === 'string');
    else kept[name] = value;
  }
  return { filters, kept };
}
