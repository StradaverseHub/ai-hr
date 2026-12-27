// Year-End 4c part 3: the TS mutant rows. One row per DISTINCT mutant of scripts/onehr-parity/tests/test_yearend_4c.py (160; a mutant with several guards is one row with
// all its tags, 168 tags in all), one text edit per row on the source it names. No vitest import. Test: test/onehr-yearend-4c-mutants.test.ts.
export type Edits = Record<string, [string, string][]>;
export interface Mutant { tags: string[]; edits: Edits }
export interface PyOnly { tags: string[]; why: string }
const P = 'packs/performance/onehr/';
export const H = `${P}yearend-calibration-hod-model.ts`; export const R = `${P}yearend-calibration-resolve-service.ts`; export const RD = `${P}yearend-tbox-round2-read-service.ts`;
export const CS = `${P}core-seats.ts`; export const PM = `${P}yearend-permissions.ts`; export const MV = `${P}yearend-talent-move-service.ts`; export const W = 'test/support/yearend-4c-world.ts';
const m = (tags: string | string[], file: string, from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });
const mm = (tags: string | string[], edits: Edits): Mutant => ({ tags: ([] as string[]).concat(tags), edits });

const ISHOD = '(await isHodOf(u, hodId, s.hasAppContext?.() === false ? null : () => s.seatWorld())) || isSuper(u)';
const GATE = 'if (!(' + ISHOD + ')) throw new Abort(403);';
const ORDER = '.sort((a, b) => byteCompare(a.full_name, b.full_name) || a.id - b.id)';
const nocase = (x: string): string => `byteCompare(${x}?.replace(/[A-Z]/g, (c: string) => c.toLowerCase()), `;
const POPLINE = 'if (!gradeAtLeast(u.job_grade, f)) return false; // min_grade_sql';
const UNITLINE = 'if (f.exclusions.some((x) => sqlEq(x.business_group, u.business_group) && sqlEq(x.company, u.company) && (x.department === \'\' || x.department === dept))) return false; // unit_out_sql';
const OFFLINE = 'if (f.offline.has(u.id)) return false; // offline_part_sql';
const NO360 = "if (spaceTrim(String(u.job_grade ?? '')).toUpperCase() === 'H') return false; // no360_sql";
const ADDED = '!f.added.has(u.id) && ';

export const MUTANTS: Mutant[] = [
  // ---- is_hod_of and the gate
  m('rv-hod-id-type', H, 'u.id === hodId', 'String(u.id) === String(hodId)'),
  m(['rv-hod-role'], R, GATE, 'if (!(u.id === hodId || isSuper(u))) throw new Abort(403);'),
  m(['rv-no-context', 'ih-no-context'], H, 'if (seats === null) return true;', 'if (seats === null) return false;'),
  // ---- the gates
  m('rv-period', R, 'if (!period) throw new Abort(404);', 'if (false) throw new Abort(404);'),
  m('ab-view', R, "leaderTierAbility(tier, 'view', kw)", "leaderTierAbility(tier, 'move', kw)"),
  m('ab-post-kind', R, "method === 'POST' && leaderClassicPost(endpoint)", "method === 'POST' && !leaderClassicPost(endpoint)"),
  m('ab-post-kind', R, "method === 'POST' && leaderClassicPost(endpoint)", "method === 'GET' && leaderClassicPost(endpoint)"),
  m('ab-move', R, 'leaderTierAbility(tier, leaderReqKind(method, endpoint), kw)', "leaderTierAbility(tier, 'view', kw)"),
  m('ab-move', R, '&& !(await leaderCan(s.base, h, u, leaderTierAbility(tier, leaderReqKind', '&& (await leaderCan(s.base, h, u, leaderTierAbility(tier, leaderReqKind'),
  m(['ab-view', 'ab-move'], R, "leaderTierAbility(tier, 'view', kw)))\n    || (method", "leaderTierAbility(tier, 'view', kw)))\n    && (method"),
  m('rv-hod-self', R, "if (tier === 'hod') {", "if (tier === 'hodx') {"),
  m('ok-kw', R, "if (!('hod_id' in kw)) throw new KeyError('hod_id');", ''),
  m('rv-hod-self', R, GATE, 'if (!(isSuper(u))) throw new Abort(403);'),
  m('rv-super', R, GATE, 'if (!((await isHodOf(u, hodId, s.hasAppContext?.() === false ? null : () => s.seatWorld())))) throw new Abort(403);'),
  m('rv-hod-self', R, GATE, 'if (!((await isHodOf(u, hodId, s.hasAppContext?.() === false ? null : () => s.seatWorld())) && isSuper(u))) throw new Abort(403);'),
  m(['rv-other-user', 'rv-bg-admin'], R, GATE, 'if (false) throw new Abort(403);'),
  m('rv-other-user', R, GATE, 'if (!(' + ISHOD + ')) throw new Abort(404);'),
  // ---- the scope, the skip, the label
  m('ok-scope-where', R, 'where = `hod_id=?${skip', 'where = `id=?${skip'),
  m('rv-calibrator-skip', R, 'hodReviewSkip(() => s.seatWorld(), hodId)', 'hodReviewSkip(() => s.seatWorld(), u.id)'),
  m('rv-calibrator-skip', R, 'scope = { kind: \'hod\', hodId, skip };', 'scope = { kind: \'hod\', hodId, skip: false };'),
  m('ok-label', R, 'await s.base.user(n)', 'await s.base.user(n + 1)'),
  m('ok-label', R, "label = hod ? (hod.full_name as string) : hodId === null ? 'None' : String(hodId);", 'label = String(hodId);'),
  m('pp-role', H, "u.role !== null && u.role !== undefined && u.role !== 'admin' && ", ''),
  m('ok-order', H, ORDER, '.sort((a, b) => a.id - b.id)'),
  m('pp-cycle', R, 't.cycle_id === periodId', 't.cycle_id === periodId + 2'),
  m('pp-empty', R, 'if (!population.length) throw new Abort(403);', 'if (!population.length) throw new Abort(404);'),
  m('ok-scope-key', R, "const scopeKey = tier === 'hod' ? hodScopeKey(kw.hod_id as HodId)", "const scopeKey = tier === 'hod' ? String(u.id)"),
  m('ok-session', R, "await s.base.session('perf', period.id, tier, scopeKey)", "((s.base as unknown as { tables: { sessions: { perf: { cycle_id: number; tier: string; scope_key: string }[] } } }).tables.sessions.perf.find((x) => x.cycle_id !== period.id && x.tier === tier && x.scope_key === scopeKey) ?? null) as never"),
  m('ok-session', R, "await s.base.session('perf', period.id, tier, scopeKey)", "((s.base as unknown as { tables: { sessions: { perf: { cycle_id: number; tier: string; scope_key: string }[] } } }).tables.sessions.perf.find((x) => x.cycle_id === period.id && x.tier !== tier && x.scope_key === scopeKey) ?? null) as never"),
  m('ok-session', R, "await s.base.session('perf', period.id, tier, scopeKey)", "((s.base as unknown as { tables: { sessions: { perf: { cycle_id: number; tier: string; scope_key: string }[] } } }).tables.sessions.perf.find((x) => x.cycle_id === period.id && x.tier === tier && x.scope_key !== scopeKey) ?? null) as never"),
  m('ok-hooks', R, 'await s.overalls(period.id, population.map((p) => p.id))', 'await s.overalls(period.id, [...population].reverse().map((p) => p.id))'),
  m('ok-hooks', R, 'await s.overalls(period.id,', 'await s.overalls(0,'),
  m('ok-group', R, 'businessGroup: population[0].business_group', 'businessGroup: population[population.length - 1].business_group'),
  m('ok-actor', R, 'actorId: u.id,', 'actorId: kw.hod_id as number,'),
  m('ok-label', R, 'scopeLabel: label,', 'scopeLabel: String(kw.hod_id),'),
  m('ok-session', R, '{ period, population, session, overalls,', '{ period, population, session: null, overalls,'),
  // the join branch (the unit's calibration join) is not ported for tier hod: forcing it on a hod has no join to read
  m('ok-shape', R, 'scopeLabel: label,', 'scopeLabel: label, ...(null as unknown as { x: object }).x,'),
  m('ok-shape', R, "const scopeKey = tier === 'hod' ? hodScopeKey(kw.hod_id as HodId)", "const scopeKey = tier === 'hod' ? (null as unknown as { lead: string }).lead"),
  // ---- the scope key
  m('ok-scope-key', H, "hodId === null ? 'None' : String(hodId)", 'hodId as unknown as string'),
  m('ok-scope-key', R, "const scopeKey = tier === 'hod' ?", "const scopeKey = tier === 'hodx' ?"),
  // ---- is_hod_of
  m('ih-guard', H, '!(u && u.role !== \'admin\' && u.id === hodId)', '!(u!.role !== \'admin\' && u.id === hodId)'),
  m('ih-guard', H, "u.role !== 'admin' && u.id === hodId", 'u.id === hodId'),
  m('ih-guard', H, "u.role !== 'admin' && u.id === hodId", "u.role !== 'admin' && u.id !== hodId"),
  m('ih-role', H, 'return hodRole(seats, hodId);', 'return true;'),
  // ---- hod_has_role / gradeh_hod_has_role
  m('hr-role', H, 'return k === null ? false : hodHasRole(', 'return k === null ? true : hodHasRole('),
  m('hr-role', CS, 'return !!hodId && !blocked(w, hodId, rules.hodBlockedBy);', 'return !!hodId && blocked(w, hodId, rules.hodBlockedBy);'),
  m('hr-role', CS, "hodBlockedBy: ['ceo', 'calibrator']", "hodBlockedBy: ['ceo']"),
  m('hr-role', CS, "hodBlockedBy: ['ceo', 'calibrator']", "hodBlockedBy: ['calibrator']"),
  m('gh-role', H, 'return k === null ? false : gradeHHodHasRole(', 'return k === null ? true : gradeHHodHasRole('),
  m('gh-role', CS, 'return !!hodId && !blocked(w, hodId, rules.gradeHHodBlockedBy);', 'return !!hodId && blocked(w, hodId, rules.gradeHHodBlockedBy);'),
  m('gh-exception', CS, "gradeHHodBlockedBy: ['ceo']", "gradeHHodBlockedBy: ['ceo', 'calibrator']"),
  m('gh-role', CS, "gradeHHodBlockedBy: ['ceo']", "gradeHHodBlockedBy: ['calibrator']"),
  // ---- _hod_review_skip_sql
  m('sk-holders', H, 'return hodPresent(id) && !(await hodRole(seats, id));', 'return hodPresent(id) && (await hodRole(seats, id));'),
  m('sk-holders', H, '!(await hodRole(seats, id))', '!(await gradeHHodRole(seats, id))'),
  m(['sk-holders'], H, 'return hodPresent(id) && !(await hodRole(seats, id));', 'return false;'),
  m('sk-guard', R, "${skip ? HOD_SKIP_SQL : ''}", "${skip ? HOD_SKIP_SQL : ' '}"),
  m('sk-guard', H, 'return hodPresent(id) && !(await hodRole(seats, id));', 'return true;'),
  // ---- _hod_review_holders / _hod_seat_kinds
  m('hk-kinds', CS, 'return kinds.some((kind) => k[kind].has(id));', 'return kinds.every((kind) => k[kind].has(id));'),
  mm('hk-kinds', { [CS]: [["hodBlockedBy: ['ceo', 'calibrator']", "hodBlockedBy: ['ceo']"]] }),
  mm('hk-kinds', { [CS]: [["hodBlockedBy: ['ceo', 'calibrator']", "hodBlockedBy: ['calibrator']"]] }),
  m('hk-cache', W, 'if (req.on && req.seats) return req.seats;', 'if (false && req.on && req.seats) return req.seats;'),
  m(['gh-role', 'hk-kinds'], CS, 'return { ceo, calibrator };', 'return { ceo: calibrator, calibrator: ceo };'),
  m('hk-kinds', `${P}yearend-calibration-hod-model.ts`, 'holderId: String(s.user_id)', 'holderId: String(s.assigned_by)'),
  m('hk-kinds', CS, "(p.bgCeoOf ?? '') !== '' || (p.buCeoCompany ?? '') !== ''", "(p.bgCeoOf ?? '') !== '' && (p.buCeoCompany ?? '') !== ''"),
  m('hk-kinds', CS, "(p.buCeoCompany ?? '') !== ''", 'p.buCeoCompany !== null'),
  m('hk-kinds', CS, "(p.bgCeoOf ?? '') !== ''", 'p.bgCeoOf !== null'),
  m('hk-kinds', CS, 'for (const g of w.groupChiefGroups) if (g.calibratorId) calibrator.add(g.calibratorId);', ''),
  m('hk-kinds', CS, 'for (const g of w.buCalibrationGroups) if (g.active && g.calibratorId) calibrator.add(g.calibratorId);', ''),
  m('hk-kinds', CS, 'new Set<string>(w.buCeoSeats.map((s) => s.holderId))', 'new Set<string>()'),
  m('hk-active', CS, 'if (g.active && g.calibratorId) calibrator.add', 'if (g.calibratorId) calibrator.add'),
  // ---- the leader gates
  m('ab-lock-kind', PM, "if (role === 'hod' && kind === 'lock') return 'hod.move';", "if (role === 'hod' && kind === 'lock') return 'hod.lock';"),
  m('ab-direct', PM, "if (role === 'hod' && kind === 'lock') return", "if (kind === 'lock') return"),
  m('ab-direct', PM, 'LEADER_TIER_ROLE[tier] ?? CHAIR_TIER_ROLE[tier]', 'LEADER_TIER_ROLE[tier]'),
  m('ab-direct', PM, 'return `${role}.${kind}`;', 'return `${kind}.${role}`;'),
  m('ab-view', PM, "{ hod: 'hod', buceo: 'bu',", "{ hod: 'bu', buceo: 'bu',"),
  m('lc-direct', MV, "if (!ability || u.role === 'admin') return true;", "if (u.role === 'admin') return true;"),
  m('lc-direct', W, "ret = a[0] ? await lc(base as never, moveHooks, a[0] as never, a[1] as string | null) : true;", 'ret = await lc(base as never, moveHooks, a[0] as never, a[1] as string | null);'),
  m('lc-direct', MV, "if (!ability || u.role === 'admin') return true;", 'if (!ability) return true;'),
  m('lc-direct', MV, "if (!ability.startsWith('ec.') && (await h.unitOut(u))) return false;", "if ((await h.unitOut(u))) return false;"),
  m('ab-unit-out', MV, "if (!ability.startsWith('ec.') && (await h.unitOut(u))) return false;", 'if (false) return false;'),
  m('ab-view', MV, 'return !(await store.leaderOff()).has(ability);', 'return (await store.leaderOff()).has(ability);'),
  m('ab-view', MV, 'return !(await store.leaderOff()).has(ability);', 'return true;'),
  m('ab-unit-out', W, 'unitOut: async () => (st.unit_out ? { label: st.unit_out } : null)', 'unitOut: async () => null'),
  m('ab-view', MV, 'rows.filter((r) => !r.allowed).map((r) => r.ability)', 'rows.filter((r) => r.allowed).map((r) => r.ability)'),
  m('ab-view', MV, 'rows.filter((r) => !r.allowed).map((r) => r.ability)', 'rows.filter(() => false).map((r) => r.ability)'), // WHERE allowed=1: the disallowed rows are never read
  m('sk-holders', H, "export const HOD_SKIP_SQL = ' AND 0';", "export const HOD_SKIP_SQL = '';"),
  m('ab-cache', W, 'if (req.on && req.off) return req.off;', 'if (false && req.on && req.off) return req.off;'),
  m('ab-cache', W, 'if (req.on) req.off = o;', 'if (false) req.off = o;'),
  m('ab-no-request', W, 'if (req.on && req.off) return req.off;', 'if (req.off) return req.off;'),
  m('ab-post-kind', R, "['pm_calibration_', 'calibration_', 'talent_box_'].some", "['pm_calibration_', 'calibration_'].some"),
  m('ab-post-kind', R, " && !endpoint.includes('chat');", ';'),
  m('ab-post-kind', R, 'endpoint.startsWith(p)', 'endpoint.endsWith(p)'),
  m('ab-no-request', W, "cl.noRequest ? 'GET' : cl.method ?? 'GET'", "cl.method ?? 'GET'"),
  m('ab-move', R, "method === 'GET' ? 'view'", "method !== 'GET' ? 'view'"),
  // ---- MEDIUM-1: who wins between "added" and being out
  mm(['pp-added-grade', 'pp-added-unit', 'pp-added-offline'], { [RD]: [[POPLINE, POPLINE.replace('if (!', `if (${ADDED}!`)], [UNITLINE, UNITLINE.replace('if (f.', `if (${ADDED}f.`)], [OFFLINE, OFFLINE.replace('if (f.', `if (${ADDED}f.`)]] }),
  mm(['pp-added-grade', 'pp-added-unit'], { [RD]: [[POPLINE, POPLINE.replace('if (!', `if (${ADDED}!`)], [UNITLINE, UNITLINE.replace('if (f.', `if (${ADDED}f.`)]] }),
  m('pp-added-offline', RD, OFFLINE, OFFLINE.replace('if (f.', `if (${ADDED}f.`)),
  m('pp-added-gradeh', RD, NO360, NO360.replace('if (spaceTrim', `if (${ADDED}spaceTrim`)),
  // ---- MEDIUM-2: byte order, ties in insertion order
  m('ok-order-case', H, ORDER, `.sort((a, b) => ${nocase('a.full_name')}b.full_name?.replace(/[A-Z]/g, (c: string) => c.toLowerCase())) || a.id - b.id)`),
  m('ok-order-tie', H, ORDER, `.sort((a, b) => ${nocase('a.full_name')}b.full_name?.replace(/[A-Z]/g, (c: string) => c.toLowerCase())) || b.id - a.id)`),
  m('ok-order-tie', H, ORDER, '.sort((a, b) => byteCompare(a.full_name, b.full_name) || b.id - a.id)'),
  // ---- LOW-2 / LOW-3 / LOW-5
  m('hk-no-request', W, 'if (req.on && req.seats) return req.seats;\n    const w = await mem.resolve.seatWorld(); if (req.on) req.seats = w; return w;', 'if (req.seats) return req.seats;\n    const w = await mem.resolve.seatWorld(); req.seats = w; return w;'),
  m('hk-space-cols', CS, "(p.bgCeoOf ?? '') !== ''", "(p.bgCeoOf ?? '').trim() !== ''"),
  m('hk-space-cols', CS, "(p.buCeoCompany ?? '') !== ''", "(p.buCeoCompany ?? '').trim() !== ''"),
  m('pp-confirm-textform', RD, 'String(cd).slice(0, 10) <= f.todayMyt', '/^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(String(cd)) && String(cd).slice(0, 10) <= f.todayMyt'),
  m('ok-hod-none', H, 'col !== null && col !== undefined && n !== null && col === n', '(col ?? null) === n'),
  // ---- the population
  m('pp-module', R, "opts.hod!.nowMs(), ['pm'])", 'opts.hod!.nowMs())'),
  m('pp-module', R, "opts.hod!.nowMs(), ['pm'])", "opts.hod!.nowMs(), ['competency'])"),
  m('pp-demo', RD, 'if (u.is_demo !== 0 && u.is_demo !== undefined && u.is_demo !== null) { if (u.is_demo !== 0) return false; }', 'if ((u.is_demo ?? 0) !== 1) return false;'),
  m('pp-demo', RD, 'if (u.is_demo !== 0 && u.is_demo !== undefined && u.is_demo !== null) { if (u.is_demo !== 0) return false; }', ''),
  m('pp-cycle', R, 't.cycle_id === periodId', 't.cycle_id !== periodId'),
  m('pp-target', H, 'targetSubjects.has(u.id)', '!targetSubjects.has(u.id)'),
  m('pp-left', RD, 'if (u.left_at !== null && u.left_at !== undefined) return false;', ''),
  m('pp-offline', RD, OFFLINE, ''),
  m('pp-no360', RD, NO360, ''),
  mm(['pp-grade', 'pp-unit-out'], { [RD]: [[POPLINE, ''], [UNITLINE, '']] }),
  m('pp-added', RD, 'added: cp(\'add\')', 'added: cp(\'remove\')'),
  m('pp-removed', RD, 'removed: cp(\'remove\')', 'removed: cp(\'add\')'),
  m('pp-removed', RD, 'if (f.removed.has(u.id)) return false;', ''),
  m('pp-active-cycle', RD, '.filter((c) => c.is_active === 1).sort((a, b) => a.id - b.id)[0]', '.sort((a, b) => b.id - a.id)[0]'),
  m('pp-urole', RD, 'if (!opens) return false;', ''),
  m('pp-unit-out', RD, UNITLINE, ''),
  m('pp-grade', RD, POPLINE, ''),
  m('pp-grade', RD, 'if (!(g !== null && g >= f.minJobGrade)) return false;', 'if (g !== null && !(g >= f.minJobGrade)) return false;'),
  m('pp-min-null', RD, 'if (f.hasCycle && f.minJobGrade !== null) {', 'if (f.hasCycle) { if (f.minJobGrade === null) return false;'),
  m('pp-min-grade', RD, 'g >= f.minJobGrade', 'g > f.minJobGrade'),
  m('pp-min-grade', RD, 'g >= f.minJobGrade', 'g <= f.minJobGrade'),
  m('pp-active-cycle', RD, '.filter((c) => c.is_active === 1).sort((a, b) => a.id - b.id)[0]', '.sort((a, b) => b.id - a.id)[0]'),
  m('pp-grade', RD, "typeof g === 'number' ? g :", "typeof g === 'number' && Number.isInteger(g) ? g :"),
  m('pp-grade', RD, "g !== '' && /^[0-9]+$/.test(g) ? Number.parseInt(g, 10) : null", "g !== '' ? (Number.parseInt(g, 10) || 0) : null"),
  m('pp-grade', RD, "g !== '' && /^[0-9]+$/.test(g) ? Number.parseInt(g, 10) : null", '/^[0-9]*$/.test(g) ? Number(g) : null'),
  m('pp-grade', RD, "g !== '' && /^[0-9]+$/.test(g) ? Number.parseInt(g, 10) : null", "g !== '' && !/^[0-9]+$/.test(g) ? (Number.parseInt(g, 10) || 0) : null"),
  m('pp-unit-out', RD, 'x.cycle_id === act.id', 'x.cycle_id !== act.id'),
  m('pp-unit-out', RD, 'sqlEq(x.business_group, u.business_group) && ', ''),
  m('pp-unit-out', RD, 'sqlEq(x.company, u.company) && ', ''),
  m('pp-unit-out', RD, "(x.department === '' || x.department === dept)", '(x.department === dept)'),
  m('pp-unit-out', RD, "const dept = spaceTrim(String(u.department ?? ''));", "const dept = String(u.department ?? '');"),
  m('pp-no360', RD, ".toUpperCase() === 'H') return false; // no360_sql", " === 'H') return false; // no360_sql"),
  m('pp-no360', RD, "spaceTrim(String(u.job_grade ?? '')).toUpperCase() === 'H'", "String(u.job_grade ?? '').toUpperCase() === 'H'"),
  m('pp-no360', RD, NO360, `if (u.job_grade === null || u.job_grade === undefined) return false; ${NO360}`),
  m('pp-offline', RD, "r.scope === 'pmtm'", "r.scope === 'tm'"),
  m('pp-offline', RD, "r.status === 'current'", "r.status !== 'ended'"),
  m('pp-offline', RD, 'act && r.cycle_id === act.id && r.scope', 'r.scope'),
  m('pp-offline', RD, 'if (f.offline.has(u.id)) return false;', 'if ([...f.offline].some((x) => x !== u.id)) return false;'),
  m('pp-urole', RD, 'opens = f.roleOpens.has(u.user_role_id);', 'opens = !f.roleOpens.has(u.user_role_id);'),
  m('pp-urole', RD, 'if (u.user_role_id !== null && u.user_role_id !== undefined) opens', 'if (false) opens'),
  m('pp-confirm', RD, 'const role = confirmed ? f.fullRole : f.basicRole;', 'const role = confirmed ? f.basicRole : f.basicRole;'),
  m('pp-confirm', RD, 'const role = confirmed ? f.fullRole : f.basicRole;', 'const role = confirmed ? f.fullRole : f.fullRole;'),
  m('pp-confirm-myt', RD, 'new Date(nowMs + 8 * 3600_000)', 'new Date(nowMs)'),
  m('pp-confirm-myt', RD, 'new Date(nowMs + 8 * 3600_000)', 'new Date(nowMs - 8 * 3600_000)'),
  m('pp-confirm-edge', RD, 'String(cd).slice(0, 10) <= f.todayMyt', 'String(cd).slice(0, 10) < f.todayMyt'),
  m('pp-confirm-substr', RD, 'String(cd).slice(0, 10) <= f.todayMyt', 'String(cd) <= f.todayMyt'),
  m('pp-confirm', RD, "spaceTrim(String(cd)) !== '' && ", ''),
  m('pp-service', RD, '(u.years_of_service ?? 0) > 1', '(u.years_of_service ?? 0) >= 1'),
  m('pp-service', RD, '(u.years_of_service ?? 0) > 1', '(u.years_of_service ?? 0) > 0'),
  m('pp-service', RD, "s.value === '1'", "s.value !== '0'"),
  m('pp-service', RD, 'serviceSwitchOn: t.app_settings.some((s) => s.key === UROLE_SERVICE_KEY && s.value === \'1\')', 'serviceSwitchOn: !t.app_settings.some((s) => s.key === UROLE_SERVICE_KEY && s.value === \'1\')'),
  m('pp-service', RD, 's.key === UROLE_SERVICE_KEY', 's.key !== UROLE_SERVICE_KEY'),
  // Python's CLOSURE_ONLY (`_leader_off` on a database with no leader_role_access table reads the default-off list): the TS default-off seam applies on every read,
  // so its twin is KILLED by the replay (an empty table reads the default list), which is stronger than the Python's direct-call proof
  m('lo-no-table', MV, 'defaultOff: ReadonlySet<string> = new Set()', "defaultOff: ReadonlySet<string> = new Set(['hod.view'])"),
];

/** Python mutants of the SQL text itself (a table alias): the TS holds no SQL, so no rule is left to twin. The world's `sqlShape` stands in for the shape test (pp-sql). */
export const PYTHON_ONLY: PyOnly[] = [
  { tags: ['rv-calibrator-skip'], why: "the `scopeWhere` list with the skip binds no parameter: a no-op edit in the TS (the shown params are the same list), so no rule is left to twin; the Python row asserts the SQL text" },
  { tags: ['hk-cache'], why: "the Python holders cache is a per-request memo: recomputing the holders from the kinds gives the same union, so there is no TS rule to mutate and no case can tell (the 4c world's own cache row is a killed twin)" },
  { tags: ['pp-prefix'], why: "`subj_id = f\"{prefix}.id\" if prefix else \"users.id\"` -> `\"id\"`: only an ambiguous-column SQL error when no alias is given; the TS has no query and no alias" },
  { tags: ['pp-prefix'], why: "`p = f\"{prefix}.\" if prefix else \"\"` -> `p = \"\"`: drops the alias from SQL text; shape-only in the TS world (`sqlShape`), which pp-sql compares, so it is twinned below as a world edit" },
];

export const EQUIVALENT: Mutant[] = [
  // the proofs are the Python rows' comments, restated for the TS
  m('ab-move-get', R, "method === 'POST' && leaderClassicPost(endpoint)", 'leaderClassicPost(endpoint)'), // a GET reads kind "view": the same ability the first check just passed
  m('ih-role', H, 'return hodRole(seats, hodId);', 'return (await hodRole(seats, hodId + 0 as never)) || false;'), // reached only past `u.id === hodId`; `|| false` leaves a boolean as it is
  m('ok-shape', R, "if (tier === 'buceo') { out.grp = grp!; out.others = []; }", "if (tier === 'buceo' && false) { out.grp = grp!; out.others = []; }"), // E3 (tier hod ONLY: 4d re-proves it): the buceo block never runs for a hod
  m('ok-shape', R, "tier === 'buceo' ? groupScopeKey(grp!.id)", "tier !== 'buceo' ? groupScopeKey(grp!.id)"), // E4 analogue: the hod scope key is taken first (tier hod ONLY)
  m('pp-unit-out', RD, "const dept = spaceTrim(String(u.department ?? ''));", 'const dept = u.department == null ? null : spaceTrim(String(u.department));'), // NULL vs '': only matters against an exclusion whose department is '', which matches first
  m('pp-confirm', RD, 'cd !== null && cd !== undefined && spaceTrim', 'spaceTrim'), // a NULL date: 'null' text sorts after any date, so the compare is false as the IS NOT NULL leg is
  m('pp-module', RD, 'modules: readonly string[] = UROLE_REVIEW_MODULES', 'modules: readonly string[] = []'), // the 4c population always passes ['pm']: the default list is never taken
  m('ok-scope-where', R, 'scopeWhere: [where, [...params]]', 'scopeWhere: [where, params]'), // list(params) copies; the shown value is the same list
  m('ok-group', R, "if (tier === 'buceo') { out.grp = grp!; out.others = []; }", "if (tier !== 'buceo' && false) { out.grp = grp!; out.others = []; }"), // E10, no TS twin: the unit-live branch (a `bg` passed with tier hod) is not ported, so this edit only re-proves E3 for tier hod; its real twin is a 4d row (the buceo tier's unit-live read, test_yearend_4d.py)
  m('sk-guard', H, 'return hodPresent(id) && !(await hodRole(seats, id));', 'return !(await hodRole(seats, id)) && hodPresent(id) && (id === id);'), // a falsy id is in no holders set (the set drops falsy ids)
  m('ok-label', R, "hodId === null ? 'None' : String(hodId)", "hodId === null ? 'None' : (null as never)"), // the fallback is unreachable: users.hod_id has a foreign key, so the HOD row exists and `hod` is found; the replaced value is never read
  m('pp-service', RD, '(u.years_of_service ?? 0) > 1', 'u.years_of_service > 1'), // NULL > 1 is NULL, falsy exactly as 0 > 1
  m('pp-added', RD, 'if (f.removed.has(u.id)) return false;', 'if (f.removed.has(u.id) && !f.added.has(u.id)) return false;'), // P4: one person never holds an add AND a remove row (PRIMARY KEY (cycle_id, subject_id))
  m('hk-kinds', CS, 'if (g.active && g.calibratorId) calibrator.add', 'if (g.active) calibrator.add'), // calib_bu_groups.calibrator_id is NOT NULL and never 0: the guard drops nothing
  m('hk-kinds', CS, "(p.bgCeoOf ?? '') !== ''", "(p.bgCeoOf !== null && p.bgCeoOf !== '')"), // NULL != '' is NULL (false): the COALESCE changes no row
];

