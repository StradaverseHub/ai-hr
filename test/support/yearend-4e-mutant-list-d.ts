import type { Mutant, PyOnly } from './yearend-4c-mutant-list';

// Year-End 4e step 3b: TS twins of the Python rows added with the 3b cases (period vs cycle id in the higher-rank read, the group's population, an absent session, an unknown axis,
// the move order, `_tb_unit_key`). Python rows in test_yearend_4e.py under "3b". A kill must land in a case tagged with one of the row's guards (list A/B's rule).
const WORLD = 'test/support/yearend-4e-world.ts';
const P = 'packs/performance/onehr/';
const R1 = `${P}yearend-tbox-r1-undo-service.ts`; const UL = `${P}yearend-calibration-unlock-service.ts`; const RS = `${P}yearend-tbox-round2-read-service.ts`;
const m = (tags: string | string[], file: string, from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });

export const MUTANTS_D: Mutant[] = [
  // LOW-2: the TS store keeps moves in insertion order, so the sort IS the ORDER BY id; rv-two-moves lists id 9 before id 2
  m('rv-two-moves-order', WORLD, '.sort((a, b) => a.id - b.id)\n        .map((r) => ({ id: r.id, axis', '\n        .map((r) => ({ id: r.id, axis'),
  m(['higher-both-axes-at-pid', 'higher-period-or-cycle'], UL, 'h.bgClosedBoth(periodId, keyBg, gk)', 'h.bgClosedBoth(cycleId, keyBg, gk)'),
  m('rv-axis-unknown', R1, "if (!Object.hasOwn(sessions, m.axis)) throw", "if (false) throw"),
  m('rv-join-key', RS, 'return j ? j.lead : company;\n}\n/** _tb_companies', 'return company;\n}\n/** _tb_companies'),
  m('rv-join-key', RS, 'calibJoin(p, ctx.cycle_id || ctx.period!.id, ctx.business_group, company);\n  return j ? j.lead : company;\n}\n/** _tb_companies', 'calibJoin(p, ctx.period!.id, ctx.business_group, company);\n  return j ? j.lead : company;\n}\n/** _tb_companies'),
];

/** Python rows with no TS rule to edit, or whose twin the world's store port answers the same. */
export const PYTHON_ONLY_D: PyOnly[] = [
  { tags: ['higher-period-or-cycle'], why: 'the lock-row clause `(period_id=? OR cycle_id=?)` is the SQL of `_bg_closed`; the TS holds it in the world store port (`buLock`), a Postgres store carries it, and the oracle cases u-ref-lock-period-id / -cycle-as-pid / u-lock-cycle-id-only pin it through the replay' },
  { tags: ['higher-bg-session-pm', 'higher-bg-session-pot'], why: 'which session table each axis reads is the SQL of `_bg_closed`; the TS twin is `reads-closed-pm` / `reads-closed-pot` in list C' },
  { tags: ['pop-admin', 'pop-participant', 'pop-bg', 'pop-calibrator-self', 'pop-calibrator-kept', 'pop-named', 'pop-out', 'pop-dept-named-elsewhere', 'pop-named-self', 'pop-left-tier', 'pop-left-held', 'pop-left-held-bg', 'pop-left-named'], why: 'SQL text of `_pot_scope_population` / `_bu_group_member_on` / `_bu_left_tier_sql`; the TS twins are the reads module rows of list C (reads-pop-*, reads-member-*)' },
];

/** EQUIVALENT in the world: no case may change. */
export const EQUIVALENT_D: Mutant[] = [
  m('rv-no-session-pot', R1, 'const row = sid == null ? null : await store.adjustment(m.axis, sid, m.subject_id);', 'const row = await store.adjustment(m.axis, sid as number, m.subject_id);'),   // R1Store contract: a null session id answers null (LOW-1 of the 4e review); the world's `session_id === null` finds nothing. A store that cannot take null needs this guard: it is the Python `if ses else None`
];
