/**
 * Board 2f9404ea — the refusal sentence for a termination that a later reporting line blocks, in the viewer's
 * language (people.detail.reportingLineBlocked.*), and the link marker for the first blocking record. The twin of
 * lib/assignment-blocked-message.ts. Pure: the caller passes its translator and date format.
 *
 * Another employee is named (Employee ID and name) only when the service returned them, which it does only for an
 * employee the actor may view; otherwise the sentence says "an employee in a company you do not manage" and the date.
 */
import { withMovementRefusalLink, type MovementRefusalLink } from './assignment-blocked-message';

export type BlockedReportingLine = {
  role: 'own' | 'reports';
  kind: 'hire' | 'directSuperiorChange' | 'correction';
  effectiveDate: string;
  otherEmploymentId: string | null;
  otherCode: string | null;
  otherName: string | null;
  otherVisible: boolean;
  movementId: string | null;
};

/** How many blocking records the sentence names; the rest are counted ("and 3 more"). */
export const REPORTING_LINE_BLOCKERS_NAMED = 5;

type Translate = (key: string, values?: Record<string, string>) => string;

const RECORD_KEY = { hire: 'reportsHire', directSuperiorChange: 'reportsChange', correction: 'reportsCorrection' } as const;

/** What the record is, without its date: whose line, and what created it. */
function recordClause(b: BlockedReportingLine, t: Translate): string {
  if (b.role === 'own') return t('reportingLineBlocked.own', { source: t(`reportingLineBlocked.source.${b.kind}`) });
  if (!b.otherVisible) return t('reportingLineBlocked.reportsHidden');
  const employee = [b.otherCode, b.otherName].filter(Boolean).join(' ');
  return t(`reportingLineBlocked.${RECORD_KEY[b.kind]}`, { employee });
}

export function reportingLineBlockedMessage(
  blockers: readonly BlockedReportingLine[],
  date: string,
  t: Translate,
  formatDate: (date: string) => string,
  total: number = blockers.length,
): string {
  const [first] = blockers;
  if (!first) return '';
  const all = Math.max(total, blockers.length);
  if (all === 1) {
    return `${t('reportingLineBlocked.lead', { date: formatDate(date), recordDate: formatDate(first.effectiveDate), record: recordClause(first, t) })} ${t('reportingLineBlocked.fix', { recordDate: formatDate(first.effectiveDate) })}`;
  }
  const named = blockers.slice(0, REPORTING_LINE_BLOCKERS_NAMED)
    .map((b) => t('reportingLineBlocked.item', { recordDate: formatDate(b.effectiveDate), record: recordClause(b, t) }));
  const rest = all - named.length;
  const records = named.join(t('reportingLineBlocked.separator')) + (rest > 0 ? t('reportingLineBlocked.more', { count: String(rest) }) : '');
  return `${t('reportingLineBlocked.leadMany', { date: formatDate(date), count: String(all), records })} ${t('reportingLineBlocked.fixMany')}`;
}

/** Where the first blocking record opens: the employee's own Changed Direct Superior row, their Direct Superior card
 *  (a correction or a hire line), or the other employee's Employment History. None for an employee the actor may not view. */
export function reportingLineBlockedLink(blockers: readonly BlockedReportingLine[]): MovementRefusalLink | null {
  const [first] = blockers;
  if (!first) return null;
  if (first.role === 'own') return first.kind === 'directSuperiorChange' && first.movementId ? { kind: 'row', id: first.movementId } : { kind: 'superior' };
  return first.otherVisible && first.otherEmploymentId ? { kind: 'employee', id: first.otherEmploymentId } : null;
}

/** The translated message plus the first record's link marker (inline New Event / Edit refusal only). */
export function withReportingLineBlockedLink(message: string, blockers: readonly BlockedReportingLine[]): string {
  const link = reportingLineBlockedLink(blockers);
  return link ? withMovementRefusalLink(message, link) : message;
}
