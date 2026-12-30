// The Rater extremes file, the super admin's alone: every rater whose whole submitted panel of the cycle is one answer,
// a row for each person they rated, both named (live: _extreme_assessor_agg, admin_export_assessor_extremes).
import { eq, inArray, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '@/db/client';
import { onehrPanel, person } from '@/db/schema';
import { IDENT } from './career-plans-export';
import { onehrEmployment } from './employment-projection';
import type { Sheet } from './lock-status-export';
import { panelMembers } from './panel-membership';
import { onehrLabel } from './person-labels';
import { assessorProgressTx } from './progress-service';

export async function raterExtremeSheets(tx: Tx, ctx: SessionContext, cycleId: string): Promise<Sheet[]> {
  const [reader] = await tx.execute<{ ok: boolean }>(sql`select app.onehr_super_panel_all() as ok`);
  if (!reader?.ok) throw Error('This file is not available to you.');
  const members = panelMembers(tx, { cycleId });
  const found = await tx.select({ rater: members.peerEmploymentId, subject: members.subjectEmploymentId, answers: onehrPanel.answers,
    submittedAt: members.submittedAt, archivedAt: members.archivedAt })
    .from(members).innerJoin(onehrPanel, eq(onehrPanel.requestId, members.requestId));
  const byRater = new Map<string, { answers: unknown[]; subjects: string[] }>();
  for (const row of found) {
    if (!row.submittedAt || row.archivedAt) continue;
    const mine = byRater.get(row.rater) ?? { answers: [], subjects: [] };
    mine.answers.push(...Object.values((row.answers ?? {}) as Record<string, unknown>));
    mine.subjects.push(row.subject);
    byRater.set(row.rater, mine);
  }
  const flagged = (['no', 'yes'] as const).map((answer) => ({ answer,
    ids: [...byRater].filter(([, r]) => r.answers.length && r.answers.every((a) => a === answer)).map(([id]) => id) }));
  const subjects = [...new Set(flagged.flatMap((f) => f.ids.flatMap((id) => byRater.get(id)!.subjects)))];
  const names = new Map((subjects.length ? await tx.select({ id: onehrEmployment.id, name: onehrLabel.labelOrPerson(person.fullName, onehrEmployment.id) })
    .from(onehrEmployment).leftJoin(person, eq(person.id, onehrEmployment.personId)).where(inArray(onehrEmployment.id, subjects)) : [])
    .map((p) => [p.id, p.name]));
  const raters = new Map((await assessorProgressTx(tx, cycleId)).map((r) => [r.employmentId, r]));
  const rows = flagged.flatMap(({ answer, ids }) => ids.map((id) => raters.get(id)!)
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((r) => byRater.get(r.employmentId)!.subjects.map((subject) => names.get(subject) ?? '').sort((a, b) => a.localeCompare(b))
      .map((subject) => [r.group, r.company, r.name, r.code ?? '', r.grade, r.jobTitle, r.department, r.manager, r.managerNo,
        answer === 'no' ? 'Always says No' : 'Always says Yes', subject])));
  return [{ name: 'Rater extremes', head: [...IDENT, 'Type', 'Subject'], rows }];
}
