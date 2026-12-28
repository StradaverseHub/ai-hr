/**
 * Board f15cbbcc — what the Business Group cell says. Group structure owns the value once a mapping is published or
 * managed; until then the value on the assignment counts and HR may choose it. Every screen that shows or asks for the
 * Business Group reads its answer through this one function, so the cell keeps its place and says the same thing.
 */
export type BusinessGroupAnswer = {
  status: string; managed?: boolean; businessUnitId?: string | null; businessUnitName?: string | null;
};
export type BusinessGroupState =
  /** Nothing published: HR's own choice counts. */
  | { kind: 'choose' }
  /** Group structure is in use, but no mapping covers this date: the stored value is kept and nobody can choose one. */
  | { kind: 'kept' }
  | { kind: 'set'; value: string }
  /** The company is not in the published mapping yet, or has no Business Group in it. */
  | { kind: 'open'; reason: 'pending' | 'missingBusinessUnit' }
  | { kind: 'waiting' }
  | { kind: 'unavailable' };

export function businessGroupState(read: { data?: BusinessGroupAnswer | null; failed?: boolean }): BusinessGroupState {
  if (read.failed) return { kind: 'unavailable' };
  if (!read.data) return { kind: 'waiting' };
  if (read.data.status === 'legacy') return { kind: read.data.managed ? 'kept' : 'choose' };
  const value = read.data.businessUnitName ?? read.data.businessUnitId;
  if (value) return { kind: 'set', value };
  return { kind: 'open', reason: read.data.status === 'pending' ? 'pending' : 'missingBusinessUnit' };
}
