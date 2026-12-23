/**
 * Board a32e894e revision 4 (plan point 12) — HR's leave records filter: every leave type somebody may have records
 * under, the active ones first, then the inactive ones, marked. Pure: it takes the rows the page has already read
 * (`listLeaveTypes` with `includeArchived: true`, sorted A–Z by the name shown), so it adds no read.
 */
export function recordsLeaveTypeOptions(
  types: readonly { id: string; code: string; name: string; archivedAt: Date | string | null }[],
  inactiveLabel: (name: string) => string,
): { value: string; label: string }[] {
  const option = (lt: (typeof types)[number]) => {
    const name = lt.code ? `${lt.code} · ${lt.name}` : lt.name;
    return { value: lt.id, label: lt.archivedAt == null ? name : inactiveLabel(name) };
  };
  return [...types.filter((lt) => lt.archivedAt == null), ...types.filter((lt) => lt.archivedAt != null)].map(option);
}
