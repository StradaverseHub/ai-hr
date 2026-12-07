/**
 * Board eb01800b — the refusal sentence for a dated change that a later assignment record blocks, in the viewer's
 * language (people.detail.assignmentBlocked.*), and the marker that lets the New Event screen link to that record's
 * line in Employment History. Pure: the caller passes its translators and date format.
 */
export type BlockedAssignmentRecord = {
  versionId: string;
  kind: 'correction' | 'mapping' | 'movement' | 'untagged';
  effectiveDate: string;
  fields: readonly string[];
};

type Translate = (key: string, values?: Record<string, string>) => string;

export function assignmentBlockedMessage(
  record: BlockedAssignmentRecord,
  date: string,
  t: Translate,
  fieldLabel: (field: string) => string,
  formatDate: (date: string) => string,
): string {
  const fields = record.kind !== 'movement' && record.fields.length ? ` (${record.fields.map(fieldLabel).join(', ')})` : '';
  return t(`assignmentBlocked.${record.kind}`, { fields, recordDate: formatDate(record.effectiveDate), date: formatDate(date) });
}

/** Board 43b22d5e — the refusal for a movement dated before an ACTIVE Information corrected event that records another
 *  company before its date (core CorrectionCompanyConflictError). Names the event, its date, the correction's fields
 *  and date and the company it recorded, in the viewer's language (people.detail.correctionCompanyConflict). Never the
 *  internal code. Pure: the caller passes its translators, the event label and the date format. */
export type CorrectionCompanyConflictFacts = {
  movementDate: string;
  correction: { effectiveOn: string; fields: readonly string[]; companyName: string | null };
};
export function correctionCompanyConflictMessage(
  conflict: CorrectionCompanyConflictFacts,
  eventLabel: string,
  t: Translate,
  fieldLabel: (field: string) => string,
  formatDate: (date: string) => string,
): string {
  const fields = conflict.correction.fields.length ? ` (${conflict.correction.fields.map(fieldLabel).join(', ')})` : '';
  const values = { event: eventLabel, date: formatDate(conflict.movementDate), fields, recordDate: formatDate(conflict.correction.effectiveOn) };
  return conflict.correction.companyName
    ? t('correctionCompanyConflict.named', { ...values, company: conflict.correction.companyName })
    : t('correctionCompanyConflict.unnamed', values);
}

/** The marker is appended only on the inline New Event path, whose error area renders it as a link.
 *  Board 2f9404ea extends it beyond the assignment record line (`record`): a Movement row of this employee (`row`),
 *  this employee's Direct Superior card (`superior`) or another employee's Employment History (`employee`, carrying
 *  that employment id). */
export type MovementRefusalLink =
  | { kind: 'record'; id: string }
  | { kind: 'row'; id: string }
  | { kind: 'employee'; id: string }
  | { kind: 'superior' }
  /** Board 87938611 — an Information corrected event the refusal names: its latest version (`id`, which Edit and
   *  Delete act on), that version's Effective Date, whether the correction allows each action, and its Employment
   *  History line when it has one. The page adds the viewer's own permission. */
  | { kind: 'correction'; id: string; effectiveOn: string; edit: boolean; delete: boolean; versionId: string | null };
const MARKER_NAME = { record: 'movement-record', row: 'movement-row', employee: 'employee-history', superior: 'direct-superior' } as const;
const MARKER = /\s*\[\[(movement-record|movement-row|employee-history|direct-superior)(?::([0-9a-fA-F-]{36}))?\]\]\s*$/;
const CORRECTION_MARKER = /\s*\[\[information-correction:([0-9a-fA-F-]{36}):(\d{4}-\d{2}-\d{2}):(ed|e|d|-)(?::([0-9a-fA-F-]{36}))?\]\]\s*$/;
export function withMovementRefusalLink(message: string, link: MovementRefusalLink): string {
  if (link.kind === 'correction') {
    const flags = `${link.edit ? 'e' : ''}${link.delete ? 'd' : ''}` || '-';
    return `${message} [[information-correction:${link.id}:${link.effectiveOn}:${flags}${link.versionId ? `:${link.versionId}` : ''}]]`;
  }
  return `${message} [[${MARKER_NAME[link.kind]}${'id' in link ? `:${link.id}` : ''}]]`;
}
export function withMovementRecordMarker(message: string, versionId: string): string {
  return withMovementRefusalLink(message, { kind: 'record', id: versionId });
}
/** The link a refusal carries, and its text without the marker. A malformed marker stays in the text. */
export function splitMovementRefusalLink(message: string): { text: string; link: MovementRefusalLink | null } {
  const correction = CORRECTION_MARKER.exec(message);
  if (correction) {
    const [, id, effectiveOn, flags, versionId] = correction;
    return { text: message.slice(0, correction.index), link: { kind: 'correction', id, effectiveOn, edit: flags.includes('e'), delete: flags.includes('d'), versionId: versionId ?? null } };
  }
  const match = MARKER.exec(message);
  if (!match) return { text: message, link: null };
  const kind = (Object.keys(MARKER_NAME) as (keyof typeof MARKER_NAME)[]).find((k) => MARKER_NAME[k] === match[1])!;
  const link: MovementRefusalLink | null = kind === 'superior' ? (match[2] ? null : { kind }) : match[2] ? { kind, id: match[2] } : null;
  return link ? { text: message.slice(0, match.index), link } : { text: message, link: null };
}
/** The assignment record marker alone (board eb01800b). */
export function splitMovementRecordMarker(message: string): { text: string; versionId: string | null } {
  const { text, link } = splitMovementRefusalLink(message);
  return link?.kind === 'record' ? { text, versionId: link.id } : { text: message, versionId: null };
}
/** The id the record's row carries in the Movement table (the link's fragment). */
export const movementRecordAnchor = (versionId: string) => `movement-record-${versionId}`;
/** Board 2f9404ea — the id every other Movement row carries (its movement id), so a refusal can open that row. */
export const movementRowAnchor = (movementId: string) => `movement-row-${movementId}`;
