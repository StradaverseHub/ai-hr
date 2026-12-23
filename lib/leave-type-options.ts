/**
 * Board a32e894e revision 4 (plan point 12) — which leave types two pickers offer once a type can be inactive. Pure:
 * both take rows the page has already read with inactive types included, so neither adds a read.
 */
type TypeRow = { id: string; code: string; name: string; archivedAt: Date | string | null; durations?: string[] | null };

/**
 * The My Leave edit dialog: the active types this employee may apply for (ad965821), plus the request's OWN type, which
 * stays selectable when the employee no longer qualifies for it or HR has made it inactive. Without its own type in the
 * list the dialog's select falls back to its first option, and saving would move the application to that type. No other
 * inactive type is ever offered; editLeaveRequest refuses one as well.
 */
export function editLeaveTypeOptions(types: readonly TypeRow[], eligibleTypeIds: ReadonlySet<string>, ownTypeId: string) {
  return types
    .filter((lt) => lt.id === ownTypeId || (lt.archivedAt == null && eligibleTypeIds.has(lt.id)))
    .map((lt) => ({ id: lt.id, label: lt.name, durations: lt.durations ?? null, code: lt.code }));
}

/** HR's leave records filter: every type somebody may have records under, active first, then the inactive ones, marked. */
export function recordsLeaveTypeOptions(types: readonly TypeRow[], inactiveLabel: (name: string) => string): { value: string; label: string }[] {
  const option = (lt: TypeRow) => {
    const name = lt.code ? `${lt.code} · ${lt.name}` : lt.name;
    return { value: lt.id, label: lt.archivedAt == null ? name : inactiveLabel(name) };
  };
  return [...types.filter((lt) => lt.archivedAt == null), ...types.filter((lt) => lt.archivedAt != null)].map(option);
}
