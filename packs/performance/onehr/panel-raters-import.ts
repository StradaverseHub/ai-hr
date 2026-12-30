/**
 * Import of 360 panels: who rates whom. It only ADDS. A rater already on a panel (archived ones too) is left as is,
 * nothing is removed or relabelled, a panel with submitted or released feedback is left alone, and a line manager who
 * isn't in the file is never added. Ported from OneHR's `/admin/panels/build` rules and `_rater_cap_refusal`.
 * Each panel is written by the panel's normal writer (`assignOnehrPanelTx`).
 */
import { sql } from 'drizzle-orm';
import { assertModuleEnabled } from '../../../core/entitlements';
import { loadAssessmentAdminCycleTx, auditAssessmentAdminTx } from './admin-context';
import { ImportRefusal, registerImport, type Classified, type PlannedWrite, type RowError, type SpecRun } from './imports-model';
import { population, state } from './panel-admin-service';
import { panelRelationshipOf, type PanelRelationship } from './panel-build-model';
import { panelRulesTx, raterLoadsTx } from './panel-rules';
import { assignOnehrPanelTx } from './service';

const TARGET = 'onehr_panel';
const SHOWN = 200;
const ORDER: Record<PanelRelationship, number> = { line_manager: 0, matrix_manager: 2, direct_report: 1, peer: 3 };
const WORD: Record<PanelRelationship, string> = {
  line_manager: 'Line manager', matrix_manager: 'Matrix manager', peer: 'Peer', direct_report: 'Direct report',
};

interface Pair { row: number; subject: string; assessor: string; relationship: PanelRelationship }
type People = Awaited<ReturnType<typeof population>>;
type Panels = Awaited<ReturnType<typeof state>>;
interface Data {
  cycleId: string; cycle: string; size: number | null; cap: number | null;
  /** People already rated over the whole cycle, by person: the panels in view are only part of it. */
  loads: ReadonlyMap<string, number>;
  people: People; current: Panels; pairs: Pair[];
}
interface Planned extends Classified { all: string[][] }
interface Add { reviewId: string; revision: number; subject: string; employmentId: string; relationship: PanelRelationship }

async function openCycle({ tx, session }: SpecRun): Promise<{ id: string; name: string }> {
  assertModuleEnabled(session, 'performance');
  const open = [...await tx.execute<{ id: string; name: string }>(sql`SELECT c.id, c.name FROM public.review_cycle c
    JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id
    WHERE c.tenant_id = ${session.tenantId}::uuid AND c.status IN ('open', 'calibration')
      AND (o.policy -> 'modules' ->> 'tm')::boolean ORDER BY c.id`)];
  if (open.length !== 1) {
    throw new ImportRefusal(open.length ? 'More than one cycle with 360 is open: the import needs exactly one.' : 'There is no open cycle with 360.');
  }
  await loadAssessmentAdminCycleTx(tx, open[0]!.id);
  return open[0]!;
}

function plan(data: Data): { adds: (Add & { pair: Pair })[]; rows: { pair: Pair; why: string; kind: 'cap' | 'unknown' | 'there' | 'other' }[]; fresh: number; topped: number } {
  const { people, current, size, cap } = data;
  const byId = new Map(people.map((p) => [p.id, p]));
  const personOf = (id: string) => byId.get(id)?.personId ?? id;
  const byCode = new Map<string, People>();
  for (const p of people) byCode.set(p.code, [...(byCode.get(p.code) ?? []), p]);
  // One Employee ID may name several employment periods: the one taking part, never just the first.
  const find = (code: string) => {
    const all = byCode.get(code) ?? [];
    const live = all.length > 1 ? all.filter((p) => p.participates) : all;
    return { person: live.length === 1 ? live[0]! : null, known: all.length > 0 };
  };
  const reviews = new Map(current.reviews.map((r) => [r.employmentId, r]));
  const panels = new Map<string, Panels['panels']>();
  const load = new Map(data.loads);
  for (const p of current.panels) {
    panels.set(p.reviewId, [...(panels.get(p.reviewId) ?? []), p]);
  }
  const adds: (Add & { pair: Pair })[] = [];
  const rows: ReturnType<typeof plan>['rows'] = [];
  const planned = new Map<string, (Add & { pair: Pair })[]>();
  for (const pair of [...data.pairs].sort((a, b) => ORDER[a.relationship] - ORDER[b.relationship] || a.row - b.row)) {
    const note = (kind: 'cap' | 'unknown' | 'there' | 'other', why: string) => rows.push({ pair, kind, why });
    const s = find(pair.subject);
    const a = find(pair.assessor);
    if (!s.known || !a.known) {
      note('unknown', `Unknown Employee ID: ${[s.known ? '' : pair.subject, a.known ? '' : pair.assessor].filter(Boolean).join(', ')}`);
      continue;
    }
    const subject = s.person;
    const assessor = a.person;
    if (!subject || !assessor) { note('other', 'An Employee ID names more than one employment period in this cycle.'); continue; }
    const review = reviews.get(subject.id);
    if (!review || !subject.participates) { note('other', 'The subject isn’t taking part in this cycle.'); continue; }
    const prior = panels.get(review.id) ?? [];
    // Any row counts, an archived one too: someone taken off a panel is never put back.
    if (prior.some((p) => p.employmentId === assessor.id || personOf(p.employmentId) === assessor.personId)) {
      note('there', 'Already there'); continue;
    }
    if (review.self) { note('other', 'Another administrator has to assign your own panel.'); continue; }
    if (review.finalized) { note('other', 'This assessment is finalized or closed.'); continue; }
    if (review.released) { note('other', 'Their 360 report is released.'); continue; }
    if (prior.some((p) => p.submittedAt)) { note('other', 'Feedback is already submitted on this panel.'); continue; }
    if (assessor.personId === subject.personId) { note('other', 'Nobody rates themselves.'); continue; }
    if (assessor.unitOut || !assessor.canAssess || assessor.grade === null) { note('other', 'The assessor can’t rate colleagues in this cycle.'); continue; }
    const active = prior.filter((p) => !p.archivedAt);
    const mine = planned.get(review.id) ?? [];
    // The writer checks the whole panel again: one that no longer fits its own rules is fixed on the panel page.
    const stale = active.some((p) => {
      const m = byId.get(p.employmentId);
      return !m || m.grade === null
        || (p.relationship === 'line_manager' && m.id !== subject.managerId)
        || (p.relationship === 'direct_report' && m.managerId !== subject.id);
    });
    if (stale) { note('other', 'A rater on this panel has left or moved: fix the panel first.'); continue; }
    if (mine.some((m) => personOf(m.employmentId) === assessor.personId)) { note('there', 'Already there'); continue; }
    if (pair.relationship === 'line_manager') {
      if (assessor.id !== subject.managerId) { note('other', 'Not their line manager.'); continue; }
      if (active.some((p) => p.relationship === 'line_manager')) { note('other', 'The panel already has a line manager.'); continue; }
    }
    if (pair.relationship === 'direct_report' && assessor.managerId !== subject.id) { note('other', 'Not their direct report.'); continue; }
    const letter = !/^\d+$/.test(review.grade);
    if (letter && pair.relationship !== 'line_manager') { note('other', 'A letter grade is rated by the line manager only.'); continue; }
    const limit = letter ? 1 : size;
    if (limit !== null && active.length + mine.length >= limit) { note('other', 'The panel is full.'); continue; }
    const rates = load.get(assessor.personId) ?? 0;
    if (cap !== null && rates >= cap) { note('cap', `${assessor.name} (${assessor.code}) already rates ${rates}, the most allowed.`); continue; }
    load.set(assessor.personId, rates + 1);
    const add = { reviewId: review.id, revision: review.revision, subject: pair.subject, employmentId: assessor.id, relationship: pair.relationship, pair };
    planned.set(review.id, [...mine, add]);
    adds.push(add);
  }
  const fresh = [...planned.keys()].filter((id) => !(panels.get(id) ?? []).some((p) => !p.archivedAt)).length;
  return { adds, rows, fresh, topped: planned.size - fresh };
}

registerImport<Data>({
  kind: 'panel_raters',
  title: '360 panels',
  columns: [
    { key: 'subject', label: 'Subject Employee ID', required: true },
    { key: 'assessor', label: 'Assessor Employee ID', required: true },
    { key: 'relationship', label: 'Relationship', required: true },
  ],
  look: [],
  checks: [
    'Every row has a subject, an assessor and a relationship: line manager, matrix manager, peer or direct report.',
    'Nobody rates themselves, and a pair has one relationship.',
    'Raters are only added: nobody is taken off a panel and submitted feedback is not touched.',
  ],

  async load(run, rows) {
    const cycle = await openCycle(run);
    const errors: RowError[] = [];
    const pairs: Pair[] = [];
    const seen = new Map<string, PanelRelationship>();
    let repeats = 0;
    for (const { row, cells } of rows) {
      const subject = cells.subject ?? '';
      const assessor = cells.assessor ?? '';
      const relationship = panelRelationshipOf(cells.relationship ?? '');
      const fail = (why: string) => errors.push({ row, eid: subject, why });
      if (!subject || !assessor || !relationship) { fail('Give a subject, an assessor and a relationship from the list.'); continue; }
      if (subject === assessor) { fail('Nobody rates themselves.'); continue; }
      const at = JSON.stringify([subject, assessor]);
      const before = seen.get(at);
      if (before) {
        if (before !== relationship) fail('This pair is in the file twice with different relationships.');
        else repeats += 1;
        continue;
      }
      seen.set(at, relationship);
      pairs.push({ row, subject, assessor, relationship });
    }
    const people = await population(run.tx, cycle.id);
    const current = await state(run.tx, cycle.id);
    const { size, cap } = await panelRulesTx(run.tx, cycle.id);
    const rates = await raterLoadsTx(run.tx, { cycleId: cycle.id, employmentIds: people.map((p) => p.id), hold: false });
    const loads = new Map(people.map((p) => [p.personId, rates.get(p.id)?.rates ?? 0]));
    return {
      errors, rows: rows.length, valid: pairs.length + repeats, look: {},
      data: { cycleId: cycle.id, cycle: cycle.name, size, cap, loads, people, current, pairs },
    };
  },

  async classify(_run, { data }) {
    const { adds, rows, fresh, topped } = plan(data);
    const of = (kind: string) => rows.filter((r) => r.kind === kind);
    const line = (p: Pair, what: string) => [p.subject, p.assessor, WORD[p.relationship], what];
    const head = ['Subject Employee ID', 'Assessor Employee ID', 'Relationship', 'What happens'];
    const section = (title: string, list: string[][]) => ({ title, head, rows: list.slice(0, SHOWN), more: Math.max(0, list.length - SHOWN) });
    const added = adds.map((a) => line(a.pair, 'Added'));
    const skipped = (kind: string) => of(kind).map((r) => line(r.pair, r.why));
    const writes: PlannedWrite[] = adds.map(({ pair: _pair, ...add }) => ({
      target: TARGET, id: JSON.stringify([add.reviewId, add.employmentId]), before: null, after: { ...add, cycleId: data.cycleId },
    }));
    const out: Planned = {
      tiles: [
        { n: fresh, label: 'Panels added' },
        { n: topped, label: 'Panels topped up' },
        { n: adds.length, label: 'Raters added' },
        { n: of('cap').length, label: 'Skipped at the cap' },
        { n: of('unknown').length, label: 'Unknown IDs' },
        { n: of('there').length, label: 'Already there' },
        { n: of('other').length, label: 'Skipped, other' },
      ],
      sections: [
        section(`Raters to add, ${data.cycle}`, added),
        section(data.cap === null ? 'Skipped at the cap (no maximum)' : `Skipped at the cap of ${data.cap}`, skipped('cap')),
        section('Unknown IDs', skipped('unknown')),
        section('Skipped, other', skipped('other')),
      ],
      decide: [],
      writes,
      all: [...added, ...rows.map((r) => line(r.pair, r.why))],
    };
    return out;
  },

  final({ tiles, sections, writes }) {
    const panels = new Set(writes.map((w) => (w.after as unknown as Add).reviewId)).size;
    const added = sections[0]!;
    return {
      lede: writes.length ? 'These raters will be added. Nothing is removed or changed.' : 'The file adds nothing.',
      tiles, head: added.head, rows: added.rows, more: added.more,
      confirm: `Add ${writes.length} rater${writes.length === 1 ? '' : 's'} to ${panels} panel${panels === 1 ? '' : 's'}?`,
    };
  },

  async apply({ tx, session }, { writes }) {
    if (!writes.length) return { summary: 'No raters added.', lines: [] };
    const adds = writes.map((w) => w.after as unknown as Add & { cycleId: string });
    const cycleId = adds[0]!.cycleId;
    // Read again in the same transaction, the cycle and reviews already locked by the load.
    const { panels } = await state(tx, cycleId);
    // Every rater locked at once, in one order; each panel's writer then asks the cap itself.
    await raterLoadsTx(tx, { cycleId, employmentIds: adds.map((a) => a.employmentId), hold: true });
    const byReview = new Map<string, typeof adds>();
    for (const a of adds) byReview.set(a.reviewId, [...(byReview.get(a.reviewId) ?? []), a]);
    for (const [reviewId, mine] of byReview) {
      const members = [
        ...panels.filter((p) => p.reviewId === reviewId && !p.archivedAt).map((p) => ({ employmentId: p.employmentId, relationship: p.relationship })),
        ...mine.map((a) => ({ employmentId: a.employmentId, relationship: a.relationship })),
      ];
      try {
        await assignOnehrPanelTx(tx, session, reviewId, mine[0]!.revision, members);
      } catch (error) {
        const why = error instanceof Error ? error.message : 'the panel was refused';
        throw new ImportRefusal(`${mine[0]!.subject}: ${why} Nothing was applied.`);
      }
    }
    await auditAssessmentAdminTx(tx, session, cycleId, 'panels-imported', { mode: 'add', subjects: byReview.size, created: adds.length });
    return { summary: `${adds.length} rater${adds.length === 1 ? '' : 's'} added to ${byReview.size} panel${byReview.size === 1 ? '' : 's'}.`, lines: [] };
  },

  downloads(classified, _decisions, what) {
    const { sections, all } = classified as Planned;
    const head = sections[0]!.head;
    return { name: `panel-raters-${what}`, header: head, rows: all };
  },
});
