import type { Edits, Mutant, PyOnly } from './yearend-4c-mutant-list';

// Year-End 4d part 3, list A: the twins of scripts/onehr-parity/tests/test_yearend_4d.py rows 43-236 (EQUIVALENT in full, MUTANTS up to the calib_pool / others / box rows).
// A row edits the RULE the TS holds: SQL text has no text twin, so a dropped clause is a dropped condition in the unit model.
const P = 'packs/performance/onehr/';
const U = `${P}yearend-calibration-unit-model.ts`;
const R = `${P}yearend-calibration-resolve-service.ts`;
const PM = `${P}yearend-permissions.ts`;
const MV = `${P}yearend-talent-move-service.ts`;
const SG = `${P}source-guards.ts`;
const GS = `${P}yearend-calibration-group-service.ts`;
const m = (tags: string | string[], file: string, from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });
const mm = (tags: string | string[], edits: Edits): Mutant => ({ tags: ([] as string[]).concat(tags), edits });

const UNIT_KEY = "const scopeKey = calibScopeKey(tier === 'buceo' ? 'buceo' : 'bg', { company: join ? join.lead : company, bg }) as string;";
const GRP_KEY = 'const scopeKey = tier === \'hod\' ? hodScopeKey(kw.hod_id as HodId) : tier === \'buceo\' ? groupScopeKey(grp!.id) : String(kw.group_id);';
const UNIT_SESSION = 's.base.session(\'perf\', period.id, asGiven, scopeKey)';
const GATE = 'if (!(units.some((c) => isBuceoOf(env, me, bg, c, hasCtx)) || isSuper(u))) throw new Abort(403);';
const SEATS = 'units.some((c) => isBuceoOf(env, me, bg, c, hasCtx)) || isSuper(u)';
const WHERE = 'pool(u) && !buGrouped(i, u) && buceoBox(i, u)';
const LABEL = 'label = join ? join.label : (displayCompany(dm, bg, company) as string);';
const READONLY = 'isBuceoOf(env, me, bg, join.lead, s.hasAppContext?.() !== false) || isSuper(u)';
const UNIT_OUT_HEAD = 'period, population, session, overalls,\n    scopeKey,';
const BYNAME = 'byteCompare(a.full_name, b.full_name) || a.id - b.id';
const CURVE = 'curve_of: cof !== undefined && mem.includes(cof) ? cof : (r.lead as string)';
const OTH_POOL = 'if (!units.length || !i.active.length) return [];\n  const pool = calibPool(env, bg, units);';
const OTH_RET = 'pool(u) && buGrouped(i, u)), pop);';

// EQUIVALENT: each edit changes no answer (the proof is the comment); every case replays unchanged.
export const EQUIVALENT_A: Mutant[] = [
  m('cj-direct', U, 'if (!(py(cid) && py(bg) && py(company))) return null;', 'if (!(py(bg) && py(company))) return null;'), // a falsy cycle id matches no calib_unit_joins row, so the find returns null on its own
  m('rv-others-empty', U, 'if (!units.length || !i.active.length) return [];', 'if (!i.active.length) return [];'), // no units: the pool matches nobody
  m('rv-others-empty', U, 'if (!units.length || !i.active.length) return [];', 'if (!units.length) return [];'), // no group: buGrouped is false for everyone
  m('rv-others-empty', U, 'if (!units.length || !i.active.length) return [];', 'if (false) return [];'), // both of the above
  mm('rvg-pop', { [R]: [['bg : population[0].business_group;', 'bg : population[population.length - 1].business_group;']] }), // every row of the population shares one business_group
  m('cu-bgceo', R, 'tier === \'buceo\' && bg && env.calibu ? bg', 'bg && env.calibu ? bg'), // the bgceo tier: kw bg equals every row's business_group
  m('cu-bg', R, 'tier === \'buceo\' && bg && env.calibu ? bg', 'tier === \'buceo\' && bg ? bg'), // Calibration BU off: every pool row has the unit's group, so bg and population[0] agree
  m('disp-blank', U, 'm.co.get(`${bg}\\u0000${company}`) || properName(company)', 'm.co.get(`${bg}\\u0000${company}`) ?? properName(company)'), // the display map keeps only non-blank names: a stored name is never falsy
  m('disp-blank', U, 'm.bg.get(bg as string) || properName(bg)', 'm.bg.get(bg as string) ?? properName(bg)'), // the same, for the business group
  m('disp-proper', SG, ' || !/\\p{L}/u.test(s)) return s;', ') return s;'), // a text with no letter holds digits and punctuation: the split path gives the same text back
  m('disp-proper', SG, ' || properRoman.has(w) || w.length === 1) out = w;', ' || properRoman.has(w)) out = w;'), // a one-letter word: properSmall holds none, and the title path returns one capital unchanged
  m('cu-pool', U, '&& inUnits(u.calib_company))', '&& inUnits(u.calib_company)) || false'), // `|| false` adds nothing
  m('kept-both', GS, 's.locked_at != null && s.locked_at < BU_KEEP_SELF_LOCKED_BEFORE', 's.locked_at < BU_KEEP_SELF_LOCKED_BEFORE'), // null < 'text' is false in JS as NULL < 'x' is NULL in SQL: an unlocked row is out either way
  m('x-x16', R, 'for (const m of join.members) ms[m]', 'for (const m of [...join.members].sort()) ms[m]'), // member_sessions key order: the answer is read by key
  m('x-x17', R, READONLY, `${READONLY} || u.role === 'admin'`), // an admin who is not the super admin is refused before the key is built
  m('x-x20', U, '.sort((a, b) => byteCompare(a.company, b.company));', '.sort((a, b) => (a.company < b.company ? -1 : a.company > b.company ? 1 : 0));'), // byte order and UTF-16 order agree on these strings
  m('x-x22', U, 'members.map((x) => displayCompany(m, bg, x) || x)', 'members.map((x) => displayCompany(m, bg, x) as string)'), // displayCompany returns a non-empty name for every member
  m('x-x23', U, 'us.map((c) => displayCompany(m, bg, c) || c)', 'us.map((c) => displayCompany(m, bg, c) as string)'), // the same, for a group's units
  m('x-x26', U, '!py(company) ? company : m.co.get', 'company === null || company === undefined ? company : m.co.get'), // '' differs only here, and the next line returns '' as well
  m('x-x27', U, '!py(bg) ? bg : m.bg.get', 'bg === null || bg === undefined ? bg : m.bg.get'), // the same for the business group
  m('x-x29', R, 'tier === \'buceo\' && bg && env.calibu ? bg : population[0].business_group;', 'bg || population[0].business_group;'), // every population row shares the unit's bg (only Calibration BU on differs, and there kw bg is taken)
];

export const MUTANTS_A: Mutant[] = [
  // ---- E3 / E4 / E10
  mm(['rv-grp-others', 'rv-others'], { [R]: [['if (tier === \'buceo\') { out.grp = grp!;', 'if (tier === \'buceo\' && false) { out.grp = grp!;'], ['if (tier !== \'buceo\') return out;', 'return out;']] }),
  m('rv-join', R, 'if (join) {', 'if (join && false) {'),
  m('cu-bg', R, 'tier === \'buceo\' && bg && env.calibu ? bg', 'tier !== \'buceo\' && bg && env.calibu ? bg'),
  // ---- the gates
  m('rv-period', R, 'if (!period) throw new Abort(404);', 'if (false) throw new Abort(404);'),
  m(['ab-cg-view', 'ab-cg-move', 'ab-cg-lock'], PM, 'scopeIsGroup(scope) ? \'cg\' : \'bu\'', '\'bu\''),
  m(['ab-bu-view', 'ab-cg-view'], PM, 'scopeIsGroup(scope) ? \'cg\' : \'bu\'', 'scopeIsGroup(scope) ? \'bu\' : \'cg\''),
  m(['ab-bg-lock', 'ab-direct'], PM, 'if (role === \'hod\' && kind === \'lock\') return \'hod.move\';', 'if (kind === \'lock\') return `${role}.move`;'),
  m(['ab-bu-lock', 'ab-cg-lock'], PM, ": 'bu'}.${kind}`;", ": 'bu'}.${kind === 'lock' ? 'move' : kind}`;"),
  m('ab-direct', PM, 'startsWith(BU_GROUP_PREFIX)', 'includes(BU_GROUP_PREFIX)'),
  m('ab-direct', PM, '!!(scope as Record<string, unknown>).grp', '\'grp\' in (scope as Record<string, unknown>)'),
  m('ab-direct', PM, 'return scope.length > 2;', 'return scope.length >= 2;'),
  m('ab-bg-view', PM, 'return `${role}.${kind}`;', 'return `${kind}.${role}`;'),
  m('ab-bg-view', PM, 'bgceo: \'bg\'', 'bgceo: \'bu\''),
  m('ab-bu-view', PM, 'buceo: \'bu\'', 'buceo: \'bg\''),
  m(['ab-bu-view', 'ab-bg-view'], R, 'leaderTierAbility(tier, \'view\', kw)', 'leaderTierAbility(tier, \'move\', kw)'),
  m(['ab-bu-move', 'ab-bg-move'], R, 'leaderTierAbility(tier, leaderReqKind(method, endpoint), kw)', 'leaderTierAbility(tier, \'view\', kw)'),
  m(['ab-bu-kind', 'ab-bg-kind'], R, 'method === \'POST\' && leaderClassicPost(endpoint)', 'method === \'POST\' && !leaderClassicPost(endpoint)'),
  m('ab-bu-move', R, '&& !(await leaderCan(s.base, h, u, leaderTierAbility(tier, leaderReqKind(method, endpoint), kw)))', '&& (await leaderCan(s.base, h, u, leaderTierAbility(tier, leaderReqKind(method, endpoint), kw)))'),
  m(['ab-bu-view', 'ab-bu-move'], R, '|| (method === \'POST\'', '&& (method === \'POST\''),
  m('ab-unit-out', MV, 'if (!ability.startsWith(\'ec.\') && (await h.unitOut(u))) return false;', 'if (!ability.startsWith(\'ec.\') && false && (await h.unitOut(u))) return false;'),
  // ---- the plain buceo branch
  m('rv-join-cycle', R, 'calibJoin(env, period.id, bg, company)', 'calibJoin(env, period.id + 1, bg, company)'),
  m('rv-join-pool', R, 'units = join ? join.members : [company];', 'units = [company];'),
  m('rv-join-pool', R, 'units = join ? join.members : [company];', 'units = join ? join.members.slice(0, 1) : [company];'),
  m('rv-join-any-seat', R, 'units.some((c) => isBuceoOf(env, me, bg, c, hasCtx))', 'units.every((c) => isBuceoOf(env, me, bg, c, hasCtx))'),
  m('rv-join-any-seat', R, 'units.some((c) => isBuceoOf(env, me, bg, c, hasCtx))', 'isBuceoOf(env, me, bg, company, hasCtx)'),
  m('rv-join-any-seat', R, 'units.some((c) => isBuceoOf(env, me, bg, c, hasCtx))', 'isBuceoOf(env, me, bg, units[0], hasCtx)'),
  m('rv-buceo-super', R, SEATS, 'units.some((c) => isBuceoOf(env, me, bg, c, hasCtx))'),
  m('rv-buceo-who', R, SEATS, 'units.some((c) => isBuceoOf(env, me, bg, c, hasCtx)) && isSuper(u)'),
  m('rv-buceo-who', R, GATE, 'if (false) throw new Abort(403);'),
  m('rv-buceo-grouped-out', U, WHERE, 'pool(u) && buceoBox(i, u)'),
  m('rv-buceo-grouped-out', U, WHERE, 'pool(u) && buGrouped(i, u) && buceoBox(i, u)'),
  m(['rv-buceo-seat-out', 'rv-buceo-bgcfo-out'], U, WHERE, 'pool(u) && !buGrouped(i, u)'),
  m('rv-buceo-pop', U, WHERE, 'pool(u) && !buGrouped(i, u) && !buceoBox(i, u)'),
  m('rv-buceo-grouped-out', U, WHERE, 'pool(u) && !buceoBox(i, u)'),
  m('rv-buceo-label', R, LABEL, 'label = displayCompany(dm, bg, company) as string;'),
  m('rv-buceo-label', R, LABEL, 'label = join ? join.label : company;'),
  m('rv-buceo-label', R, LABEL, 'label = join ? join.label : (displayBg(dm, bg) as string);'),
  // ---- the grouped calibrator branch
  m('rv-grp-falsy', R, 'if ((tier === \'buceo\' && !kw.grp) ||', 'if ((tier === \'buceo\' && !(\'grp\' in kw)) ||'),
  m('rv-grp-404', R, 'if (!grp || grp.business_group !== bg || grp.company !== company) throw new Abort(404);', 'if (!grp) throw new Abort(404);'),
  m('rv-grp-404', R, 'if (!grp || grp.business_group !== bg || grp.company !== company) throw new Abort(404);', 'if (!grp || grp.company !== company) throw new Abort(404);'),
  m('rv-grp-404', R, 'if (!grp || grp.business_group !== bg || grp.company !== company) throw new Abort(404);', 'if (!grp || grp.business_group !== bg) throw new Abort(404);'),
  m('rv-grp-who', R, 'if (!(u.id === grp.calibrator_id || isSuper(u))) throw new Abort(403);', 'if (!(u.id === grp.calibrator_id)) throw new Abort(403);'),
  m('rv-grp-who', R, 'if (!(u.id === grp.calibrator_id || isSuper(u))) throw new Abort(403);', 'if (!isSuper(u)) throw new Abort(403);'),
  m('rv-grp-who', R, 'if (!(u.id === grp.calibrator_id || isSuper(u))) throw new Abort(403);', 'if (!(isBuceoOf((await s.unit!()).env, (await s.unit!()).env.w.users.find((x) => x.id === u.id) ?? null, bg, company) || isSuper(u))) throw new Abort(403);'),
  m('rv-grp-label', R, 'if (s.groupLabel) label = s.groupLabel(bg, grp);', 'if (s.groupLabel) label = grp.name as string;'),
  // ---- the bgceo (else) branch
  m('ab-else-branch', R, '} else {\n    if (!(isBgceoOf(me, bg) || isSuper(u))) throw', '} else if (tier === \'bgceo\') {\n    if (!(isBgceoOf(me, bg) || isSuper(u))) throw'),
  m('rvg-super', R, 'isBgceoOf(me, bg) || isSuper(u)', 'isBgceoOf(me, bg)'),
  m('rvg-who', R, 'isBgceoOf(me, bg) || isSuper(u)', 'isBgceoOf(me, bg) && isSuper(u)'),
  m('rvg-who', R, 'if (!(isBgceoOf(me, bg) || isSuper(u))) throw new Abort(403);', 'if (false) throw new Abort(403);'),
  m('rvg-box', U, 'eq(u.business_group, bg) && bgceoBox(u)', 'eq(u.business_group, bg)'),
  m('rvg-pop', U, 'eq(u.business_group, bg) && bgceoBox(u)', 'eq(u.business_group, bg) && !bgceoBox(u)'),
  m('rvg-label', R, 'label = displayBg(dm, bg) as string;', 'label = bg;'),
  // ---- the population read and what comes back
  m('ord-case', U, BYNAME, 'byteCompare(String(a.full_name).toLowerCase(), String(b.full_name).toLowerCase()) || a.id - b.id'),
  m('ord-tie', U, BYNAME, 'byteCompare(a.full_name, b.full_name) || b.id - a.id'),
  mm(['rv-buceo-empty', 'rvg-empty'], { [R]: [['if (population.length === 0) throw new Abort(403);', 'if (population.length === 0) throw new Abort(404);'], ['if (!population.length) throw new Abort(403);', 'if (!population.length) throw new Abort(404);']] }),
  m(['rv-scope-key', 'rvg-key'], R, UNIT_KEY, 'const scopeKey = String(u.id);'),
  m('rv-scope-key', R, GRP_KEY, GRP_KEY.replace('groupScopeKey(grp!.id)', 'String(u.id)')),
  m('rv-buceo-join-key', R, UNIT_KEY, 'const scopeKey = tier === \'buceo\' ? (join ? join.members[join.members.length - 1] : company) : bg;'),
  m('rv-buceo-join-key', R, UNIT_KEY, 'const scopeKey = tier === \'buceo\' ? (false ? join!.lead : company) : bg;'),
  m('rv-grp-key', R, 'if ((tier === \'buceo\' && !kw.grp) ||', 'if ((tier === \'buceo\') ||'),
  m('rv-session', R, UNIT_SESSION, 's.base.session(\'perf\', period.id + 1, asGiven, scopeKey)'),
  m('rv-session', R, UNIT_SESSION, 's.base.session(\'perf\', period.id, \'group\', scopeKey)'),
  m('rv-session', R, UNIT_SESSION, 's.base.session(\'perf\', period.id, asGiven, scopeKey + \'x\')'),
  mm('rv-hooks', { [R]: [['readFinal(population.map((x) => x.id))', 'readFinal(population.map((x) => x.id).reverse())'], ['s.overalls(period.id, population.map((p) => p.id))', 's.overalls(period.id, population.map((p) => p.id).reverse())']] }),
  mm('rv-hooks', { [R]: [['const readFinal = (ids: number[]) => s.overalls(period.id, ids);', 'const readFinal = (ids: number[]) => s.overalls(0, ids);'], ['s.overalls(period.id, population.map((p) => p.id))', 's.overalls(0, population.map((p) => p.id))']] }),
  mm('rv-hooks', { [R]: [['readFinal(population.map((x) => x.id))', 'readFinal([u.id])'], ['s.overalls(period.id, population.map((p) => p.id))', 's.overalls(period.id, [u.id])']] }),
  m('bg-direct', U, 'typeof gid === \'string\' && /^\\s*[+-]?[0-9]+\\s*$/.test(gid) ? Number(gid.trim()) : NaN', 'NaN'),
  m('bg-direct', U, 'return Number.isNaN(n) ? null :', 'return Number.isNaN(n) ? (() => { throw new TypeError(\'gid\'); })() :'),
  m('bg-direct', U, 'return Number.isNaN(n) ? null :', 'return Number.isNaN(n) ? {} :'),
  mm(['rv-buceo-keys', 'rv-grp-keys', 'rvg-keys'], { [R]: [['actorId: Number(u.id),', 'actorId: 0,'], ['actorId: u.id,', 'actorId: 0,']] }),
  mm(['rv-buceo-keys', 'rv-grp-keys', 'rvg-keys'], { [R]: [['scopeLabel: label };', 'scopeLabel: \'\' };'], ['scopeLabel: label, businessGroup', 'scopeLabel: \'\', businessGroup']] }),
  mm(['rv-buceo-keys', 'rv-grp-keys', 'rvg-keys'], { [R]: [[UNIT_OUT_HEAD, 'period, population, session, overalls: new Map<number, string>(),\n    scopeKey,'], ['session, overalls, scopeKey, scopeLabel: label', 'session, overalls: new Map<number, string>(), scopeKey, scopeLabel: label']] }),
  mm(['rv-buceo-keys', 'rv-grp-keys', 'rvg-keys'], { [R]: [[UNIT_OUT_HEAD, 'period, population, session, overalls,\n    scopeKey: \'\','], ['overalls, scopeKey, scopeLabel: label', 'overalls, scopeKey: \'\', scopeLabel: label']] }),
  mm(['rv-buceo-keys', 'rv-grp-keys', 'rvg-keys'], { [R]: [['scopeWhere: [kind, [bg, ...units]],', 'scopeWhere: [kind, []],'], ['scopeWhere: [where, [...params]] };', 'scopeWhere: [where, []] };']] }),
  mm(['rv-buceo-keys', 'rv-grp-keys', 'rvg-keys'], { [R]: [[UNIT_OUT_HEAD, 'period: null as never, population, session, overalls,\n    scopeKey,'], ['{ period, population, session, overalls, scopeKey, scopeLabel: label', '{ period: null as never, population, session, overalls, scopeKey, scopeLabel: label']] }),
  // the _pm_calib_scope_key rows
  m('rv-scope-key', R, UNIT_KEY, 'const scopeKey = tier === \'buceo\' ? (join ? join.lead : company).toUpperCase() : bg;'),
  m('rv-grp-keys', R, 'groupScopeKey(grp!.id)', 'String(grp!.id)'),
  m('rvg-key', R, UNIT_KEY, 'const scopeKey = tier === \'buceo\' ? (join ? join.lead : company) : bg.toLowerCase();'),
  // ---- the extra keys
  m('rv-grp-members', R, 'out.grp = grp!;', 'out.grp = null;'),
  m('rv-others', R, 'out.grp = null;', 'out.grp = { id: 0, business_group: bg, company } as never;'),
  m('rv-grp-others', R, 'out.others = [];', 'out.others = buUnitOthers((await s.unit!()).env, kw.bg as string, [kw.company as string], (await s.unit!()).pop);'),
  m('rv-others-units', R, 'buUnitOthers(env, bg, units, ur.pop)', 'buUnitOthers(env, bg, [company], ur.pop)'),
  m('rv-others', R, 'buUnitOthers(env, bg, units, ur.pop)', 'buUnitOthers(env, \'BGB\', units, ur.pop)'),
  m('rv-join', R, 'if (join) {', 'if (join || true) {'),
  m('rv-join', R, 'out.join = join;', 'out.join = null as never;'),
  m('rv-members-sessions', R, 'await s.base.session(\'perf\', period.id, \'buceo\', m)', 'await s.base.session(\'perf\', period.id + 1, \'buceo\', m)'),
  m('rv-members-sessions', R, 'await s.base.session(\'perf\', period.id, \'buceo\', m)', 'await s.base.session(\'perf\', period.id, \'hod\', m)'),
  m('rv-members-sessions', R, 'for (const m of join.members) ms[m]', 'for (const m of join.members.slice(1)) ms[m]'),
  m('rv-read-only', R, READONLY, 'isBuceoOf(env, me, bg, company, s.hasAppContext?.() !== false) || isSuper(u)'),
  m('rv-read-only', R, READONLY, 'isBuceoOf(env, me, bg, join.lead, s.hasAppContext?.() !== false)'),
  m('rv-read-only', R, READONLY, 'join.members.some((c) => isBuceoOf(env, me, bg, c, s.hasAppContext?.() !== false)) || isSuper(u)'),
  m('rv-read-only', R, 'out.readOnly = !(', 'out.readOnly = ('),
  // ---- calib_join
  m('cj-direct', U, 'if (!(py(cid) && py(bg) && py(company))) return null;', 'if (!(py(cid) && py(company))) return null;'),
  m('cj-direct', U, 'if (!(py(cid) && py(bg) && py(company))) return null;', 'if (!(py(cid) && py(bg))) return null;'),
  m('cj-cache', U, '`_cj_${cid}_${bg}_${company}`', '`_cj_${cid}_${bg}`'),
  m('cj-cache', U, '`_cj_${cid}_${bg}_${company}`', '`_cj_${bg}_${company}`'),
  m('cj-cycle', U, 'x.cycle_id === cid && x.business_group === bg && x.company === company', 'x.cycle_id === (cid as number) + 1 && x.business_group === bg && x.company === company'),
  m('cj-order', U, '.sort((a, b) => byteCompare(a.company, b.company));', '.sort((a, b) => byteCompare(String(a.company).toLowerCase(), String(b.company).toLowerCase()));'),
  m('cj-order', U, '.sort((a, b) => byteCompare(a.company, b.company));', '.sort((a, b) => byteCompare(b.company, a.company));'),
  m('cj-order', U, '.sort((a, b) => byteCompare(a.company, b.company));', ';'),
  m('cj-lead-first', U, 'x.business_group === bg && x.lead === r.lead', 'x.business_group === bg && x.company === r.company'),
  m('cj-lead-first', U, 'const mem = [r.lead as string, ...rows.map((x) => x.company as string).filter((m) => m !== r.lead)];', 'const mem = rows.map((x) => x.company as string);'),
  m('cj-lead-first', U, 'const mem = [r.lead as string, ...rows.map((x) => x.company as string).filter((m) => m !== r.lead)];', 'const mem = [r.lead as string, ...rows.map((x) => x.company as string)];'),
  m('cj-one-row', U, 'if (mem.length <= 1) return null;', 'if (mem.length < 1) return null;'),
  m('cj-one-row', U, 'if (mem.length <= 1) return null;', 'if (mem.length <= 2) return null;'),
  m(['cj-curve', 'rv-join-curve'], U, 'rows.find((x) => py(x.curve_of))?.curve_of', '[...rows].reverse().find((x) => py(x.curve_of))?.curve_of'),
  m(['cj-curve', 'rv-join-curve'], U, 'rows.find((x) => py(x.curve_of))?.curve_of', 'rows[0]?.curve_of'),
  m(['cj-curve', 'rv-join-curve'], U, CURVE, 'curve_of: cof as string'),
  m(['cj-curve', 'rv-join-curve'], U, CURVE, 'curve_of: (cof || (r.lead as string))'),
  m(['cj-curve', 'rv-join-curve'], U, CURVE, 'curve_of: (r.lead as string)'),
  m('rv-join', U, 'joinLabel(displayMapOf(env), bg as string, mem)', 'joinLabel(displayMapOf(env), bg as string, [...mem].reverse())'),
  m('cj-cache', U, 'cached(env.cache, `_cj_', 'cached(new Map(), `_cj_'),
  m('cj-label', U, 'members.map((x) => displayCompany(m, bg, x) || x)', 'members.map((x) => x)'),
  m('cj-label', U, 'names.length === 1 ? names[0] : ', ''),
  m('cj-label', U, 'names.slice(0, -1).join(\', \')', 'names.join(\', \')'),
  m('cj-label', U, '`${names.slice(0, -1).join(\', \')} and ${names[names.length - 1]}`', 'names.join(\' and \')'),
  // ---- calib_pool_sql
  m(['cu-sql', 'cu-pool', 'cu-others'], U, ' && !py(u.calib_company)) ||', ') ||'),
  m(['cu-sql', 'cu-pool', 'cu-empty'], U, '!py(u.calib_company)', 'u.calib_company === null || u.calib_company === undefined'),
  m(['cu-sql', 'cu-pool'], U, 'eq(u.calib_business_group, bg) && inUnits(u.calib_company)', 'eq(u.calib_business_group, bg) && u.calib_company === units[0]'),
  m(['cu-sql', 'cu-pool'], U, 'eq(u.calib_business_group, bg) && inUnits(u.calib_company)', 'eq(u.calib_business_group, bg) && inUnits(u.company)'),
  m('cu-pool', U, 'return env.calibu\n', 'return true\n'),
  m('pool-sql', U, 'return env.calibu\n', 'return false\n'),
  // ---- bu_unit_others
  m('rv-others-units', U, OTH_POOL, OTH_POOL.replace('calibPool(env, bg, units)', 'calibPool(env, bg, units.slice(0, 1))')),
  m('rv-others-admin', U, `return populationOf(env.w.users.filter((u) => ${OTH_RET}`, `return pop(env.w.users.filter((u) => pool(u) && buGrouped(i, u))).sort(byName);`),
  m('rv-others', U, OTH_RET, 'pool(u) && !buGrouped(i, u)), pop);'),
  m('ord-case', U, OTH_RET, 'pool(u) && buGrouped(i, u)), pop).sort((a, b) => byteCompare(String(a.full_name).toLowerCase(), String(b.full_name).toLowerCase()) || a.id - b.id);'),
  m('ord-tie', U, OTH_RET, 'pool(u) && buGrouped(i, u)), pop).sort((a, b) => byteCompare(a.full_name, b.full_name) || b.id - a.id);'),
  // ---- buceo_box_sql, bgcfo_to_bgceo_sql
  m('rv-buceo-seat-out', U, 's.user_id === u.id && eq(s.business_group, bg) && eq(s.company, co)', 's.user_id === u.id && eq(s.business_group, bg)'),
  m(['rv-buceo-seat-out', 'box-seat-bg'], U, 's.user_id === u.id && eq(s.business_group, bg) && eq(s.company, co)', 's.user_id === u.id && eq(s.company, co)'),
  m('rv-buceo-seat-out', U, 's.user_id === u.id && eq(s.business_group, bg) && eq(s.company, co)', 's.user_id !== u.id && eq(s.business_group, bg) && eq(s.company, co)'),
  m('rv-buceo-bgcfo-out', U, '&& !bgcfoToBgceo(i, u);', '&& bgcfoToBgceo(i, u);'),
  m('rv-buceo-seat-out', U, 'return !rows(i.env.w.buceo_seats)', 'return rows(i.env.w.buceo_seats)'),
  m('rv-buceo-bgcfo-out', U, '&& !bgcfoToBgceo(i, u);', '&& true;'),
  m('rv-buceo-bgcfo-out', U, 'return i.active.some((g) => g.calibrator_id === u.id', 'return (i.env.w.calib_bu_groups ?? []).some((g) => g.calibrator_id === u.id'),
  m('rv-buceo-bgcfo-out', U, '.filter((p) => p.active === 1)', ''),
  m('rv-buceo-bgcfo-out', U, 'g.calibrator_id === u.id && eq(g.business_group, bg) && i.tags', 'g.calibrator_id === u.id && i.tags'),
  m('rv-buceo-bgcfo-out', U, '=== \'BGCFO\') && !buGrouped', '!== \'BGCFO\') && !buGrouped'),
];

const SQLTEXT = 'SQL text only: the TS holds no such text, the rule is the same condition the other twins edit';
export const PYTHON_ONLY_A: PyOnly[] = [
  { tags: ['rvg-box'], why: `${SQLTEXT} (the alias prefix qualifies a column name; bgceoBox reads one row object)` },
  { tags: ['pool-sql'], why: `${SQLTEXT} (the units bound to one IN list: calibPool tests membership with includes, so order and the single-unit form have no TS text)` },
  { tags: ['box-prefix'], why: `${SQLTEXT} (the table alias of the buceo_box_sql fragment: buceoBox reads one row object)` },
  { tags: ['ab-direct'], why: 'isinstance(scope, tuple) against list: TS has one Array type, so tuple versus list has no rule to edit' },
  { tags: ['rv-grp-members'], why: 'the SQL text of bu_group_member_sql (the NOT / <> spelling and its bound parameter list): the members rule itself is ported (groupPeople, buGroupMember) and its TS twins (X1, rv-grp-members rows) kill by value; only the SQL spelling has no TS text' },
  { tags: ['rv-grp-falsy'], why: "Python's `\"grp\" in kw` inside _pm_calib_scope_key (the KEY row): the unit tier builds its key without grp, so the KEY's grp test has no path through the resolver, and no 4d case calls _pm_calib_scope_key directly with a falsy grp (follow-up listed); the resolver's own `\"grp\" in kw` row is twinned and killed by case grp-falsy" },
  { tags: ['part-any-module'], why: 'the runner-side potPop (calibration_population_sql for a direct bu_unit_others(axis="pot") call): the port has no pot-axis consumer, it takes the period population as the pop filter its caller hands in, so there is no TS rule to edit' },
  { tags: ['cj-no-request'], why: 'globals().setdefault module cache: the TS keeps no module-level cache, a request cache is the only cache (cj-cache twin covers it)' },
  { tags: ['rv-others-axis'], why: 'axis pm versus legacy population SQL: the TS takes the period population as the pop filter its caller hands in, with no axis choice to edit' },
  { tags: ['rv-others'], why: 'the cycle id passed to the population SQL (cid + 1): TS buUnitOthers takes the pop filter already bound to the cycle, so no cid argument exists' },
];
