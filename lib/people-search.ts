/**
 * Finding people in the admin pages: the "Search in" menu, its words and its matching. Pure, so the list
 * panel, the people page and the server search use one rule.
 */
export const peopleSearchFields = ['all', 'name', 'eid', 'title', 'grade', 'email', 'unit', 'dept'] as const;
export type PeopleSearchField = (typeof peopleSearchFields)[number];
export const coreSearchFields: readonly PeopleSearchField[] = ['all', 'name', 'eid', 'title', 'grade', 'email'];

export function readSearchField(value: string | undefined, fields: readonly PeopleSearchField[]): PeopleSearchField {
  return fields.find((f) => f === value) ?? 'all';
}

export type SearchablePerson = Readonly<{
  name: string; code?: string | null; title?: string | null; grade?: string | null; email?: string | null;
  unit?: string | null; dept?: string | null;
}>;

/** A job grade is matched whole; everything else as typed text, ignoring case. */
export function matchesPerson(
  person: SearchablePerson, query: string, field: PeopleSearchField, fields: readonly PeopleSearchField[],
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const grade = () => {
    const wanted = q.replace(/^jg\s*/, '');
    return wanted !== '' && (person.grade ?? '').trim().toLowerCase().replace(/^jg\s*/, '') === wanted;
  };
  const text = (value: string | null | undefined) => (value ?? '').toLowerCase().includes(q);
  const one = (f: Exclude<PeopleSearchField, 'all'>) => f === 'grade' ? grade()
    : text(f === 'eid' ? person.code : person[f]);
  if (field !== 'all') return one(field);
  return fields.some((f) => f !== 'all' && one(f));
}
