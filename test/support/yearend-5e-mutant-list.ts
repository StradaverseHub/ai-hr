import type { Mutant } from './yearend-4c-mutant-list';

// Year-End 5c-2 (b): TS twins of the Python rows of scripts/onehr-parity/tests/test_yearend_5e.py, one text edit per row on the board view.
// A kill must land in a case tagged with one of the row's guards.
const S = 'packs/performance/onehr/yearend-release-board-service.ts';
const m = (tags: string | string[], from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [S]: [[from, to]] } });

const PID = 'pid = pyInt(values.period || 0) || null; } catch { pid = null; }';
const PEND = 'RESULT_KINDS.some(([k]) => r[k] && !r[k].released_at)';
const SHOW = "else if (fstatus === 'ready' || fstatus === 'with_leaders' || fstatus === 'to_emp' || fstatus === 'notfinal') rows = rows.filter((r) => r[fstatus]);";
const KEYS = "['ready', 'with_leaders', 'to_emp', 'lead_all', 'notfinal', 'lead_open'] as const";
const SORT = 'u[key] || []))].sort(code);';

export const MUTANTS_5E: Mutant[] = [
  // ---- @super_required and the actor
  m('gate-login', "if (!me) return { redirect: '/login' as const };", "if (!me) return { aborted: 403 as const };"),
  m(['gate-403', 'gate-bg-admin'], 'if (!isReleaseSuper(me)) return', 'if (false) return'),
  m('gate-bg-admin', 'if (!isReleaseSuper(me)) return', "if (me.role !== 'admin') return"),
  { tags: ['gate-empty-bg'], edits: { 'packs/performance/onehr/yearend-result-release-service.ts': [['me.admin_bg !== undefined && isSuper(me);', "me.admin_bg !== undefined && me.admin_bg !== '' && isSuper(me);"]] } },
  m('actor-id', 'ports.filterRows(me.id,', 'ports.filterRows(1,'),
  // ---- periods and the pick
  m('period-default', PID, PID.replace('values.period || 0', 'values.period || 8')),
  m('period-junk', PID, PID.replace('pid = null; }', 'pid = 8; }')),
  m(['period-pick', 'no-cyc-name'], 'talentPeriodCycle(store, pid)', 'talentPeriodCycle(store, null)'),
  m('period-missing', 'midYear: period ? await ports.midYear(period.id) : false', 'midYear: await ports.midYear(period ? period.id : 0)'),
  // ---- the filters as given
  m('bg-strip', "let fbg = (values.bg ?? '').trim();", "let fbg = values.bg ?? '';"),
  m('bu-strip', "let fbu = (values.bu ?? '').trim();", "let fbu = values.bu ?? '';"),
  m('dept-strip', "const fdept = (values.dept ?? '').trim();", "const fdept = values.dept ?? '';"),
  m('status-strip', "const fstatus = (values.status ?? '').trim();", "const fstatus = values.status ?? '';"),
  // ---- population
  m('chair', 'releasePopulation(cyc.id, ports.chairOn())', 'releasePopulation(cyc.id, false)'),
  m('chair-off', 'releasePopulation(cyc.id, ports.chairOn())', 'releasePopulation(cyc.id, true)'),
  m('chair-cycle', 'releasePopulation(cyc.id, ports.chairOn())', 'releasePopulation(period.id, ports.chairOn())'),
  m('bgs', "bgs = distinct(pop, 'business_group');", "bgs = distinct(pop, 'business_group').reverse();"),
  m('bus', "bus = distinct(pop, 'company');", "bus = distinct(pop, 'company').reverse();"),
  m(['bgs', 'bus'], SORT, 'u[key] ?? []))].sort(code);'),
  m('bg-unknown', "if (fbg && !bgs.includes(fbg)) fbg = '';", ''),
  m('bg-filter', 'if (fbg) pop = pop.filter((u) => u.business_group === fbg);', ''),
  m('bu-unknown', "if (fbu && !bus.includes(fbu)) fbu = '';", ''),
  m('bu-filter', 'if (fbu) pop = pop.filter((u) => u.company === fbu);', ''),
  m('bus-after-bg', "    if (fbg) pop = pop.filter((u) => u.business_group === fbg);\n    bus = distinct(pop, 'company');", "    bus = distinct(pop, 'company');\n    if (fbg) pop = pop.filter((u) => u.business_group === fbg);"),
  m('dept-filter', 'if (fdept) pop', 'if (false) pop'),
  m('dept-unknown', 'if (fdept) pop', "if (fdept && pop.some((u) => (u.department ?? '').trim() === fdept)) pop"),
  m('dept-row-strip', "(u.department ?? '').trim() === fdept", "(u.department ?? '') === fdept"),
  // ---- counts
  m('counts', 'n: have.length,', 'n: rows.length,'),
  m('released-count', 'released: have.filter((x) => x.released_at).length', 'released: have.length'),
  m('counts', 'final: have.filter((x) => x.final).length', 'final: have.length'),
  m('counts', 'counts.all = rows.length;', 'counts.all = pop.length;'),
  m('counts', KEYS, "['ready', 'with_leaders', 'to_emp', 'lead_all', 'notfinal'] as const"),
  m('counts', 'rows.filter((r) => r[key]).length', 'rows.length'),
  // ---- Show
  m('status-none', "if (fstatus === 'pending') rows", "if (fstatus === 'pending' || fstatus === '') rows"),
  m('status-pending', "if (fstatus === 'pending') rows", "if (fstatus === 'x') rows"),
  m('status-pending', PEND, PEND.replace('.some(', '.every(')),
  m('pending-report', PEND, PEND.replace(' && !r[k].released_at', '')),
  m('pending-report', PEND, PEND.replace('RESULT_KINDS.', 'RESULT_KINDS.slice(1).')),
  m('status-released', 'rows = rows.filter((r) => !pending(r));', 'rows = rows;'),
  m('status-ready', SHOW, SHOW.replace("fstatus === 'ready' || ", '')),
  m('status-with_leaders', SHOW, SHOW.replace("fstatus === 'with_leaders' || ", '')),
  m('status-to_emp', SHOW, SHOW.replace("fstatus === 'to_emp' || ", '')),
  m('status-notfinal', SHOW, SHOW.replace(" || fstatus === 'notfinal'", '')),
  m('status-lead_all', SHOW, SHOW.replace("fstatus === 'notfinal'", "fstatus === 'notfinal' || fstatus === 'lead_all'")),
  m('status-lead_open', SHOW, SHOW.replace("fstatus === 'notfinal'", "fstatus === 'notfinal' || fstatus === 'lead_open'")),
  m(['status-bogus', 'status-lead_all', 'status-lead_open'], SHOW, 'else if (fstatus) rows = rows.filter((r) => r[fstatus as keyof RowState]);'),
  // ---- the filter bar, emails and the page's flags
  m('sorted-names', "['bg', 'bu', 'dept']);", "['bg', 'bu'] as unknown as readonly ['bg', 'bu', 'dept']);"),
  m('no-rows', 'rows.length ? await ports.releaseEmailWho(rows)', 'true ? await ports.releaseEmailWho(rows)'),
  m('default-pop', 'await ports.outboxKick();', ''),
  m('default-pop', 'await ports.outboxKick();', 'void ports.outboxKick();'),
  m('no-pot', '!(await ports.hasPotential(cyc.id))', '(await ports.hasPotential(cyc.id))'),
  m('no-pot', 'ports.hasPotential(cyc.id)', 'ports.hasPotential(period!.id)'),
  m('mid', 'ports.midYear(period.id)', 'ports.midYear(cyc!.id)'),
  m('show-band', 'showBand: await ports.showPotentialBand()', 'showBand: false'),
  m('mail-on', 'mailOn: ports.mailerConfigured()', 'mailOn: true'),
  m('top-cyc', 'topCyc: await ports.viewedCycle()', 'topCyc: cyc'),
  m('default-pop', 'leadReach: lead.reach', 'leadReach: new Map()'),
  m('default-pop', 'leadWho: lead.who', 'leadWho: new Map()'),
  m('default-pop', 'outbox: await ports.outboxStatus()', 'outbox: {}'),
  m('default-pop', 'ghRelease: await ports.ghReleaseCtx()', 'ghRelease: {}'),
];

export const EQUIVALENT_5E: (Mutant & { why: string })[] = [
  { ...m([], 'if (period && cyc) {', 'if (period) {'), why: 'periods and cycles are one table, so a period that was found always finds a cycle by its own name' },
  { ...m([], '|| null; } catch', '; } catch'), why: 'talentPeriodCycle reads its id only through `cycleId ? ...`, and 0 is as false as null' },
];
