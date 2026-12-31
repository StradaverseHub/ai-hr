/**
 * Everyone taken off an email, as live's list shows it: who, which email, until when, by whom, why, and for an ended
 * one how it ended. The super admin's. Reads only; the writer is email-optout.ts, on the person page.
 */
import { sql } from 'drizzle-orm';
import * as XLSX from 'xlsx';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import type { OptOutKind } from './email-optout';
import { ratingRecordCell } from './rating-record-model';
import { requireYearendSuper } from './yearend-super-gate';

export type OptOutNote = '' | 'changed' | 'turnedBackOn' | 'endedOnDate' | 'left';
export type OptOutRow = {
  key: string; name: string; eid: string; unit: string; dept: string; title: string; grade: string; email: string;
  kinds: OptOutKind[]; until: string | null; reason: string; by: string | null; setAt: string;
  state: 'now' | 'ended'; note: OptOutNote; endedAt: string | null; endBy: string | null;
};

type Line = Omit<OptOutRow, 'key' | 'kinds' | 'state' | 'note'> & {
  personId: string; kind: OptOutKind; endReason: string | null; left: boolean;
};

const UTC = (column: string) => sql.raw(`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);

/** One row a person: two emails stopped together share it. */
export async function readOptOutList(ctx: SessionContext): Promise<OptOutRow[]> {
  const today = todayInKualaLumpur();
  const lines = await withPerformanceTenant(ctx, async (tx) => {
    await requireYearendSuper(tx, ctx.tenantId, 'the email opt-outs');
    return [...await tx.execute<Line>(sql`SELECT o.person_id AS "personId", o.kind, o.until::text AS until, o.reason,
        o.end_reason AS "endReason", ${UTC('o.set_at')} AS "setAt", ${UTC('o.ended_at')} AS "endedAt",
        sn.full_name AS by, en.full_name AS "endBy", p.full_name AS name, coalesce(p.primary_email, '') AS email,
        coalesce(e.employee_code, '') AS eid, coalesce(c.legal_name, '') AS unit, coalesce(g.code, '') AS grade,
        coalesce(a.department, '') AS dept, coalesce(a.title, '') AS title,
        coalesce(e.terminated_on <= ${today}::date, false) AS left
      FROM public.onehr_email_optout o
      JOIN public.person p ON p.id = o.person_id AND p.tenant_id = o.tenant_id
      LEFT JOIN LATERAL (SELECT * FROM app.onehr_employment m WHERE m.person_id = o.person_id AND m.tenant_id = o.tenant_id
        ORDER BY (m.terminated_on IS NULL) DESC, m.hired_on DESC NULLS LAST, m.id LIMIT 1) e ON true
      LEFT JOIN public.company c ON c.id = e.company_id AND c.tenant_id = o.tenant_id
      LEFT JOIN public.job_grade g ON g.id = e.grade_id
      LEFT JOIN LATERAL (SELECT d.name AS department, ps.title FROM app.onehr_assignment x
        LEFT JOIN public.department d ON d.id = x.department_id LEFT JOIN public.position ps ON ps.id = x.position_id
        WHERE x.employment_id = e.id AND x.tenant_id = o.tenant_id AND x.superseded_at IS NULL
          AND x.valid_from <= ${today}::date AND (x.valid_to IS NULL OR x.valid_to > ${today}::date)
        ORDER BY x.valid_from DESC, x.id LIMIT 1) a ON true
      LEFT JOIN app.actor_display_names(ARRAY(SELECT set_by FROM public.onehr_email_optout)) sn ON sn.id = o.set_by
      LEFT JOIN app.actor_display_names(ARRAY(SELECT ended_by FROM public.onehr_email_optout WHERE ended_by IS NOT NULL)) en ON en.id = o.ended_by
      WHERE o.tenant_id = app.current_tenant_id() ORDER BY o.set_at DESC, o.kind DESC`)];
  });
  const rows = new Map<string, OptOutRow>();
  for (const { personId, kind, endReason, left, ...line } of lines) {
    const running = line.endedAt === null && (line.until === null || line.until >= today) && !left;
    // A leaver's running opt-out is shown as ended: nothing is sent to a leaver anyway.
    const note: OptOutNote = running ? '' : line.endedAt ? (endReason === 'changed' ? 'changed' : 'turnedBackOn')
      : line.until !== null && line.until < today ? 'endedOnDate' : 'left';
    const key = [personId, running, line.setAt, line.until, line.reason, line.endedAt].join(' ');
    const had = rows.get(key);
    if (had) had.kinds.push(kind);
    else rows.set(key, { ...line, key, kinds: [kind], state: running ? 'now' : 'ended', note });
  }
  return [...rows.values()]
    .map((row) => ({ ...row, kinds: row.kinds.sort((a, b) => b.localeCompare(a)) }))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.state.localeCompare(b.state));
}

const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${iso}T00:00:00Z`));
const when = (at: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kuala_Lumpur' }).format(new Date(at)).replace(' at ', ', ');

const KIND: Record<OptOutKind, string> = { reminder: "Everyone's reminder", leader_progress: 'Leader progress' };
const HEAD = ['Employee ID', 'Name', 'Business unit', 'Department', 'Stops', 'Until (MYT)', 'Set by', 'Set (MYT)', 'Why', 'Status', 'How it ended'];

function ended(row: OptOutRow): string {
  if (row.note === '') return '';
  if (row.note === 'endedOnDate') return `Ended on its date, ${day(row.until!)}`;
  if (row.note === 'left') return 'They have left';
  if (row.note === 'changed') return `Changed, ${when(row.endedAt!)}`;
  return `Turned back on, ${when(row.endedAt!)}${row.endBy ? ` by ${row.endBy}` : ''}`;
}

/** Every row, running and ended; no cell can run as a formula. */
export function optOutWorkbook(rows: readonly OptOutRow[]): Buffer {
  const sheet = XLSX.utils.aoa_to_sheet([HEAD, ...rows.map((r) => [r.eid, r.name, r.unit, r.dept,
    r.kinds.map((k) => KIND[k]).join(' + '), r.until ? day(r.until) : 'Until turned back on', r.by ?? 'Super admin',
    when(r.setAt), r.reason, r.state === 'now' ? 'Running' : 'Ended', ended(r)].map(ratingRecordCell))]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Opted out');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}
