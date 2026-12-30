/**
 * Import of confirmation dates. The date's one home is the employment record, so every change goes through Personnel's
 * correction writer, with Personnel's own access and date checks. The OneHR follow-up (Automatic user role, taking part)
 * is read from that date, so nothing else is stored. A blank cell clears nobody's date. Nothing is emailed or queued.
 */
import { sql } from 'drizzle-orm';
import {
  correctInformationTx, InformationCorrectionError, previewInformationCorrectionTx,
} from '../../../core/information-correction';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import type { Tx } from '../../../db/client';
import { automaticUserRole } from './access-user-role';
import { ImportRefusal, registerImport, type Finding, type PlannedWrite, type RowError } from './imports-model';
import { assessmentParticipantsTx } from './participation-service';
import { serviceCounts } from './person-user-role-service';

const REASON = 'OneHR confirmation date import';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const many = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const PEOPLE = (n: number): string => `${n} ${n === 1 ? 'person' : 'people'}`;

/** An ISO day from 2026-10-20 (with or without a time), 20/10/2026, 20-10-2026 or 20 Oct 2026; null otherwise. */
export function confirmationDay(raw: string): string | null {
  const t = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})([ T].*)?$/.exec(t);
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t);
  const named = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ -](\d{4})$/.exec(t);
  const [y, m, d] = iso ? [+iso[1]!, +iso[2]!, +iso[3]!]
    : dmy ? [+dmy[3]!, +dmy[2]!, +dmy[1]!]
    : named ? [+named[3]!, MONTHS.indexOf(named[2]!.slice(0, 3).toLowerCase()) + 1, +named[1]!]
    : [0, 0, 0];
  if (y < 1900) return null;
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d ? at.toISOString().slice(0, 10) : null;
}

interface PersonRow {
  eid: string; name: string; employment_id: string | null; user_role_id: number | null; years_of_service: number | null;
  left_at: string | null; confirmation: string | null; later: string | null;
}
interface Change {
  eid: string; name: string; employmentId: string; old: string | null; day: string; seen: string;
  /** The Automatic role before and after; null when a role is given by hand. */
  role: { before: string; after: string } | null;
}
interface Data { changes: Change[]; same: number; blank: number }

const people = async (tx: Tx, tenant: string, eids: string[]): Promise<PersonRow[]> => eids.length ? [...await tx.execute<PersonRow & Record<string, unknown>>(sql`
  SELECT p.employee_id AS eid, p.full_name AS name, p.employment_id::text AS employment_id, p.user_role_id, p.years_of_service,
    p.left_at::text AS left_at, e.confirmation_date::text AS confirmation,
    COALESCE(e.final_confirmation_date, e.extended_confirmation_date)::text AS later
  FROM public.onehr_ye_person p
  LEFT JOIN public.employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL
  WHERE p.tenant_id = ${tenant}::uuid AND COALESCE(p.role, '') <> 'admin' AND p.employee_id IN ${eids}`)] : [];

/** Each open cycle's people who take part with these dates and did not before. */
async function joiners(tx: Tx, tenant: string, dates: ReadonlyMap<string, string>): Promise<{ cycle: string; name: string; employmentId: string }[]> {
  if (!dates.size) return [];
  const cycles = [...await tx.execute<{ id: string; name: string }>(sql`SELECT c.id::text AS id, c.name FROM public.review_cycle c
    JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id
    WHERE c.tenant_id = ${tenant}::uuid AND c.status IN ('open', 'calibration') ORDER BY c.name, c.id`)];
  const out: { cycle: string; name: string; employmentId: string }[] = [];
  for (const cycle of cycles) {
    const before = new Set((await assessmentParticipantsTx(tx, cycle.id)).filter((p) => p.takingPart).map((p) => p.employmentId));
    for (const p of await assessmentParticipantsTx(tx, cycle.id, dates)) {
      if (p.takingPart && !before.has(p.employmentId)) out.push({ cycle: cycle.name, name: String(p.name), employmentId: p.employmentId });
    }
  }
  return out;
}

registerImport<Data>({
  kind: 'confirmation_dates',
  title: 'Confirmation dates',
  columns: [
    { key: 'eid', label: 'Employee ID', required: true },
    { key: 'date', label: 'Confirmation Date', required: true },
  ],
  look: [
    { key: 'left', one: 'person marked as left', many: 'people marked as left', why: 'Their date is not changed.', skips: true },
  ],
  checks: [
    'Each Employee ID is exactly as it is on the person’s record, and appears once.',
    'Each date is a real date, e.g. 2026-10-20 or 20/10/2026. A blank cell changes nothing.',
    'Personnel accepts each new date: you may edit that record, and the date agrees with its other dates.',
  ],

  async load({ tx, session }, rows) {
    const found = new Map<string, PersonRow[]>();
    for (const p of await people(tx, session.tenantId, [...new Set(rows.map((r) => r.cells.eid ?? '').filter(Boolean))])) {
      found.set(p.eid, [...(found.get(p.eid) ?? []), p]);
    }
    const counts = await serviceCounts(tx);
    const today = todayInKualaLumpur();
    const errors: RowError[] = [];
    const left: Finding[] = [];
    const changes: Change[] = [];
    const seen = new Set<string>();
    let same = 0;
    let blank = 0;
    for (const { row, cells } of rows) {
      const eid = cells.eid ?? '';
      const raw = cells.date ?? '';
      const fail = (why: string) => errors.push({ row, eid, why });
      if (!eid) { fail('The Employee ID is blank.'); continue; }
      if (seen.has(eid)) { fail('This Employee ID is in the file twice.'); continue; }
      seen.add(eid);
      const matches = found.get(eid) ?? [];
      const staying = matches.filter((p) => p.left_at === null || p.left_at === '');
      if (!matches.length) { fail('No person has this Employee ID.'); continue; }
      if (!staying.length) { left.push({ row, eid, detail: matches[0]!.name }); continue; }
      if (staying.length > 1) { fail('More than one person has this Employee ID.'); continue; }
      const person = staying[0]!;
      if (!raw) { blank += 1; continue; }
      const day = confirmationDay(raw);
      if (!day) { fail('The Confirmation Date isn’t a date.'); continue; }
      if (!person.employment_id) { fail('This person has no employment record to hold the date.'); continue; }
      if (person.confirmation === day) { same += 1; continue; }
      let fingerprint: string;
      try {
        // A savepoint, so one record the database refuses does not end the whole check.
        const preview = await tx.transaction((sp) => previewInformationCorrectionTx(sp as Tx, session,
          { employmentId: person.employment_id!, changes: { confirmationDate: day }, reason: REASON }));
        if (preview.conflicts?.length || preview.closedPayrollPeriods?.length) {
          fail('Personnel needs this change reviewed on the person’s own record (a later change or closed payroll).');
          continue;
        }
        fingerprint = preview.fingerprint;
      } catch (error) {
        fail(error instanceof InformationCorrectionError ? error.message : 'Personnel does not let you change this record.');
        continue;
      }
      const role = (date: string | null) => automaticUserRole(
        { confirmationDate: date, yearsOfService: person.years_of_service }, today, counts) === 'full' ? 'Full' : 'Basic';
      changes.push({
        eid, name: person.name, employmentId: person.employment_id, old: person.confirmation, day, seen: fingerprint,
        role: person.user_role_id === null
          ? { before: role(person.later ?? person.confirmation), after: role(person.later ?? day) } : null,
      });
    }
    return { errors, rows: rows.length, valid: changes.length + same + blank, look: { left }, data: { changes, same, blank } };
  },

  async classify({ tx, session }, { data }, decisions) {
    const replacing = data.changes.filter((c) => c.old !== null);
    const going = data.changes.filter((c) => c.old === null || decisions[`date:${c.eid}`] === 'use');
    const joining = await joiners(tx, session.tenantId, new Map(going.map((c) => [c.employmentId, c.day])));
    const byId = new Map(going.map((c) => [c.employmentId, c]));
    const moved = going.filter((c) => c.role && c.role.before !== c.role.after);
    const writes: PlannedWrite[] = going.map((c) => ({
      target: 'employment', id: c.employmentId,
      before: { confirmation_date: c.old },
      after: { eid: c.eid, confirmation_date: c.day, seen: c.seen },
    }));
    return {
      tiles: [
        { n: going.length, label: 'Dates to save' },
        { n: joining.length, label: 'Joining a cycle' },
        { n: moved.length, label: 'User role changing' },
        { n: data.same, label: 'Unchanged' },
        { n: data.blank, label: 'No date given' },
      ],
      sections: [
        {
          title: 'Dates', head: ['Employee ID', 'Name', 'Old', 'New'],
          rows: going.map((c) => [c.eid, c.name, c.old ?? '-', c.day]),
        },
        {
          title: 'Joining a cycle', head: ['Cycle', 'Employee ID', 'Name'],
          rows: joining.map((j) => [j.cycle, byId.get(j.employmentId)?.eid ?? '', j.name]),
        },
        {
          title: 'Automatic user role', head: ['Employee ID', 'Name', 'Now', 'After'],
          rows: moved.map((c) => [c.eid, c.name, c.role!.before, c.role!.after]),
        },
      ],
      decide: replacing.length ? [{
        title: 'These people already have another date', options: [['use', 'Use the file’s date'], ['keep', 'Keep the saved date']],
        items: replacing.map((c) => ({ key: `date:${c.eid}`, cells: [c.eid, c.name, c.old!, c.day], short: c.name })),
      }] : [],
      writes,
    };
  },

  final({ tiles, sections, writes }) {
    const joining = sections[1]!;
    return {
      lede: writes.length ? 'These dates will be saved on the employment records. The people below join a cycle.' : 'The file changes nothing.',
      tiles, head: joining.head, rows: joining.rows,
      confirm: `Apply ${many(writes.length, 'confirmation date')}? ${PEOPLE(joining.rows.length)} will join a cycle.`,
    };
  },

  async apply({ tx, session }, { writes }) {
    for (const w of writes) {
      const v = w.after as { eid: string; confirmation_date: string; seen: string };
      try {
        await correctInformationTx(tx, session, {
          employmentId: w.id, changes: { confirmationDate: v.confirmation_date }, reason: REASON, fingerprint: v.seen, method: 'excel',
        });
      } catch (error) {
        if (error instanceof InformationCorrectionError) throw new ImportRefusal(`${v.eid}: ${error.message} Nothing was applied.`);
        throw error;
      }
    }
    return { summary: `${many(writes.length, 'confirmation date')} saved.`, lines: [] };
  },

  downloads({ sections }, _decisions, what) {
    const shown = sections[what === 'final' ? 1 : 0]!;
    return { name: `confirmation-dates-${what}`, header: shown.head, rows: shown.rows };
  },
});
