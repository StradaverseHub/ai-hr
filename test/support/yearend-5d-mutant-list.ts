import type { Mutant } from './yearend-4c-mutant-list';

// Year-End 5c-2 (a): TS twins of the Python rows of scripts/onehr-parity/tests/test_yearend_5d.py, one text edit per row on the release board service.
// A kill must land in a case tagged with one of the row's guards.
const S = 'packs/performance/onehr/yearend-release-board-service.ts';
const m = (tags: string | string[], from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [S]: [[from, to]] } });

const REL = 'Object.assign(x, { released_at: released.get(u.id) ?? null,';
const LEAD = 'leaders_at: leadAt[kind].get(u.id) ?? null });';
const KEY = "store.leaderReleases(k === 'pot' ? cyc.id : period.id, k)";
const TF = 'const final = pmR.final && potR.final;';
const EMPTY = 'if (!(pmR || potR || tal || report)) continue;';
const TAL = 'if (cat) {';

export const MUTANTS_5D: Mutant[] = [
  // ---- scope and seams
  m('no-ids', 'const ovMap = ids.length ?', 'const ovMap = true ?'),
  m('skip-empty', EMPTY, ''),
  m('keep-report', EMPTY, 'if (!(pmR || potR || tal)) continue;'),
  m('overalls-period', 'ports.pmFinalOveralls(period.id, ids)', 'ports.pmFinalOveralls(cyc.id, ids)'),
  m('final-pm-period', "ports.finalResult(u, period.id, 'pm', true, ovMap)", "ports.finalResult(u, cyc.id, 'pm', true, ovMap)"),
  m('final-pot-cycle', "ports.finalResult(u, cyc.id, 'pot', true, undefined)", "ports.finalResult(u, period.id, 'pot', true, undefined)"),
  m('overalls-passed', "ports.finalResult(u, period.id, 'pm', true, ovMap)", "ports.finalResult(u, period.id, 'pm', true, undefined)"),
  m('use-pin', "period.id, 'pm', true, ovMap)", "period.id, 'pm', false, ovMap)"),
  m('use-pin', "cyc.id, 'pot', true, undefined)", "cyc.id, 'pot', false, undefined)"),
  m('order', 'for (const u of users) {', 'for (const u of [...users].sort((a, b) => a.id - b.id)) {'),
  // ---- release stamps
  m('rel-pm', "stamp(pmR, relPm, 'pm')", "stamp(pmR, new Map(), 'pm')"),
  m('rel-pot', "stamp(potR, relPot, 'pot')", "stamp(potR, new Map(), 'pot')"),
  m('rel-talent', "stamp(tal, relTal, 'talent')", "stamp(tal, new Map(), 'talent')"),
  m('rel-report', 'released_at: relRep.get(u.id) ?? null,', 'released_at: null,'),
  m('released-attached', REL, 'Object.assign(x, { released_to: released.get(u.id) ?? null,'),
  m('rel-pm-cycle', "store.resultReleases(period.id, 'pm')", "store.resultReleases(cyc.id, 'pm')"),
  m('rel-pot-cycle', "store.resultReleases(cyc.id, 'pot')", "store.resultReleases(period.id, 'pot')"),
  m('rel-talent-cycle', 'store.talentReleases(period.id)', 'store.talentReleases(cyc.id)'),
  m('rel-report-cycle', 'store.reportReleases(cyc.id)', 'store.reportReleases(period.id)'),
  m('rel-kind', "store.resultReleases(cyc.id, 'pot'))", "[...(await store.resultReleases(cyc.id, 'pot')), ...(await store.resultReleases(cyc.id, 'pm'))])"),
  m('rel-subject', 'released.get(u.id) ?? null,', 'released.values().next().value ?? null,'),
  m('lead-pm', LEAD, "leaders_at: kind !== 'pm' ? leadAt[kind].get(u.id) ?? null : null });"),
  m('lead-pot', LEAD, "leaders_at: kind !== 'pot' ? leadAt[kind].get(u.id) ?? null : null });"),
  m('lead-talent', LEAD, "leaders_at: kind !== 'talent' ? leadAt[kind].get(u.id) ?? null : null });"),
  m('lead-attached', LEAD, "leaders_at: leadAt.pm.get(u.id) ?? null });"),
  m('lead-pm-cycle', KEY, "store.leaderReleases(k === 'pot' || k === 'pm' ? cyc.id : period.id, k)"),
  m('lead-pot-cycle', KEY, 'store.leaderReleases(period.id, k)'),
  m('lead-talent-cycle', KEY, "store.leaderReleases(k === 'pot' || k === 'talent' ? cyc.id : period.id, k)"),
  m('lead-kind', KEY, "store.leaderReleases(k === 'pot' ? cyc.id : period.id, 'pm')"),
  // ---- the report cell (the status, archived, cycle and grouping filters are the store's)
  m('report-fields', '{ n, need, final: n >= need,', '{ n, need: n, final: n >= need,'),
  m('need-boundary', 'final: n >= need,', 'final: n > need,'),
  m('stage-final', 'stage: n >= need ?', 'stage: n > need ?'),
  m('stage-short', '`${n} of ${need} ratings in`', '`${need} of ${n} ratings in`'),
  m('need-min-valid', '? 1 : mv;', '? 1 : 3;'),
  m('grade-kept-text', "typeof asStoredGrade(u.job_grade) === 'string' ? 1 : mv", "isLetterGrade(asStoredGrade(u.job_grade)) ? 1 : mv"),
  { tags: ['grade-kept-text'], edits: { 'packs/performance/onehr/yearend-result-release-service.ts': [[String.raw`/^[ \t\n\v\f\r]*[+-]?`, String.raw`/^\s*[+-]?`]] } },
  m('grade-real-number', "typeof asStoredGrade(u.job_grade) === 'string' ? 1 : mv", "typeof u.job_grade === 'string' && !/^\\d+$/.test(u.job_grade) ? 1 : mv"),
  m('need-letter', "const need = typeof asStoredGrade(u.job_grade) === 'string' ? 1 : mv;", 'const need = mv;'),
  m('need-min-valid', 'typeof asStoredGrade(u.job_grade)', 'typeof u.job_grade'),
  // ---- the talent cell
  m('talent-made', TAL, 'if (cat && !cat) {'),
  m('talent-category', TAL, 'if (true) {'),
  m('talent-slug', "slug: SLUG[cat] ?? ''", "slug: ''"),
  m('talent-stage', "stage: final ? 'Final'", "stage: final ? 'Done'"),
  m('talent-final-pm', TF, 'const final = potR.final;'),
  m('talent-final-pot', TF, 'const final = pmR.final;'),
  m('talent-needs-pm', 'let tal: TalentCell | null = null;', 'let tal: TalentCell | null = potR && !pmR ? ({ final: true } as TalentCell) : null;'),
  m('talent-needs-pot', 'let tal: TalentCell | null = null;', 'let tal: TalentCell | null = pmR && !potR ? ({ final: true } as TalentCell) : null;'),
  // ---- names
  m('name-manager', 'lm: (u.manager_id !== null ? names.get(u.manager_id)', 'lm: (u.hod_id !== null ? names.get(u.hod_id)'),
  m('name-hod', 'hod: (u.hod_id !== null ? names.get(u.hod_id)', 'hod: (u.manager_id !== null ? names.get(u.manager_id)'),
  m('name-absent', 'names.get(u.manager_id) : null) ?? null,', "names.get(u.manager_id) : null) ?? '?',"),
  m('seat-left', 'if (!r.left_at) buceos.set(k, r.full_name);', 'buceos.set(k, r.full_name);'),
  m('seat-scope', 'buceos.get(seatKey(u.business_group, u.company))', "buceos.get(seatKey(u.business_group, 'CoA'))"),
  // ---- the row's state
  m('state-ready', 'ready: ks.some((x) => x.final && !x.leaders_at)', 'ready: ks.some((x) => x.final && !!x.leaders_at)'),
  m('state-ready-final', 'ready: ks.some((x) => x.final && !x.leaders_at)', 'ready: ks.some((x) => !x.leaders_at)'),
  m('state-lead-open', 'lead_open: ks.some((x) => !x.leaders_at)', 'lead_open: ks.some((x) => !!x.leaders_at)'),
  m('state-with-leaders', '!!x.leaders_at && !x.released_at', '!!x.released_at && !x.released_at'),
  m('state-with-leaders-released', '!!x.leaders_at && !x.released_at', '!!x.leaders_at'),
  m('state-to-emp', 'to_emp: ks.length > 0 &&', 'to_emp: ks.length < 0 &&'),
  m('state-lead-all', 'lead_all: ks.length > 0 &&', 'lead_all: ks.length < 0 &&'),
  m('state-empty', 'to_emp: ks.length > 0 &&', 'to_emp:'),
  m('state-not-final', 'notfinal: ks.some((x) => !x.final)', 'notfinal: ks.some((x) => x.final)'),
  m('state-any', 'ready: ks.some(', 'ready: ks.every('),
  m('state-all', 'ks.every((x) => !!x.released_at)', 'ks.some((x) => !!x.released_at)'),
  m('state-report-excluded', '...rrRowState(cells),', '...rrRowState({ ...cells, pot: cells.pot ?? (report ? { final: true, leaders_at: null, released_at: null } : null) } as never),'),
  m('state-blank-band', '.filter((x): x is Released & { final: boolean } => x !== null);', ".filter((x): x is Released & { final: boolean } => x !== null && (x as { band?: unknown }).band !== null);"),
];

const eq = (from: string, to: string, why: string): Mutant & { why: string } => ({ tags: [], edits: { [S]: [[from, to]] }, why });
export const EQUIVALENT_5D: (Mutant & { why: string })[] = [
  eq('seats.set(seatKey(r.business_group, r.company), r);', 'if (!seats.has(seatKey(r.business_group, r.company))) seats.set(seatKey(r.business_group, r.company), r);',
    'buceo_seats is keyed on (business_group, company), both NOT NULL, so no two holder rows share a seat and first or later wins is the same.'),
  eq('if (pmR && potR && pmR.band && potR.band) {\n      const cat = talentCategory(pmR.band, potR.band);', 'if (pmR && potR) {\n      const cat = talentCategory(pmR.band as string, potR.band as string);',
    'talentCategory returns no category when either band is falsy, so the two band tests only skip a call that would give none.'),
  eq('.filter((x): x is number => !!x))]', '.filter((x): x is number => x !== null))]', 'user ids are positive rowids, so dropping falsy ids and dropping null ids give the same set.'),
];
