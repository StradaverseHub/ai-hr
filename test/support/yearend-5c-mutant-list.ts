import type { Mutant } from './yearend-4c-mutant-list';

// Year-End 5c-1: TS twins of the Python rows of scripts/onehr-parity/tests/test_yearend_5c.py, one text edit per row on the release e-mail service
// (the two wave rows edit source-guards.ts, which owns emailWaveAt). A kill must land in a case tagged with one of the row's guards.
const S = 'packs/performance/onehr/yearend-release-email-service.ts';
const G = 'packs/performance/onehr/source-guards.ts';
const m = (tags: string | string[], from: string, to: string, file = S): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [file]: [[from, to]] } });

export const MUTANTS_5C: Mutant[] = [
  // both mid-year guards at once (each alone is redundant with the other: see EQUIVALENT_5C)
  { tags: ['moved-mid-year-skipped'], edits: { [S]: [
    ["const buMoved = [...d.bu].filter((s) => (moved.get(s) ?? []).length);\n      if (d.bu.size && !midYear && buMoved.length) mv = { n: buMoved.length };",
     "const movedAll = await bgMovedIds(store, pid, cyc.id, leadIds);\n      const buMoved = [...d.bu].filter((s) => (movedAll.get(s) ?? []).length);\n      if (d.bu.size && buMoved.length) mv = { n: buMoved.length };"]] } },
  m('mailer-off', 'if (!ports.mailerConfigured()) return null;', 'if (false) return null;'),
  m('tpl-before-empty', "const leadTpl = ports.tplWords('release_lead'); const personTpl = ports.tplWords('release_person');", 'const leadTpl = null; const personTpl = null;'),
  m('batch-token', '`release-${ports.newBatchToken()}`', '`release-${ports.newBatchToken().slice(0, 8)}`'),
  m('to-leaders', "if (to === 'leaders' || to === 'both') {", "if (to === 'both') {"),
  m('to-both', "if (to === 'leaders' || to === 'both') {", "if (to === 'leaders') {"),
  m('to-employees', "if (to === 'employees' || to === 'both') {", "if (to === 'both') {"),
  m('to-neither', "if (to === 'employees' || to === 'both') {", "if (to !== 'leaders') {"),
  // ---- who release 1 reaches
  m(['lead-self-lm', 'lead-self-hod'], 'if (lid && lid !== s.id) {', 'if (lid) {'),
  m('roles-merge', 'const set = lead.get(lid) ?? new Set<string>(); set.add(role);', 'const set = new Set<string>(); set.add(role);'),
  m('lead-left-dropped', 'for (const i of await store.activeNonAdminIds(c)) ok.add(i);', 'for (const i of c) ok.add(i);'),
  m('lead-admin-dropped', 'for (const i of await store.activeNonAdminIds(c)) ok.add(i);', 'for (const i of c) ok.add(i);'),
  m('bu-subject', "if (roles.includes('buceo')) d.bu.add(sid);", 'if (roles.length) d.bu.add(sid);'),
  m('leaders-reach', 'for (const [lid, roles] of reach.get(sid) ?? []) {', 'for (const [lid, roles] of new Map<number, string[]>()) {'),
  m('lead-kinds-filtered', 'LEADER_RELEASE_KINDS.includes(k) && v.length);', 'v.length > 0);'),
  m('lead-subs-set', 'ports.leadMail(lead, d.subs.size,', 'ports.leadMail(lead, d.rows.length,'),
  m('lead-detail', '`${d.subs.size} people`', '`${d.subs.size}`'),
  m('lead-both-flag-off', "period, midYear, to === 'both', leadTpl", 'period, midYear, true, leadTpl'),
  m('lead-both-flag-on', "period, midYear, to === 'both', leadTpl", 'period, midYear, false, leadTpl'),
  m('lead-no-email', 'if (!lead || !stripped(lead.email)) {', 'if (!lead || !(lead.email ?? "")) {'),
  m('lead-no-email', 'if (!lead || !stripped(lead.email)) {', 'if (!lead) {'),
  m('lead-email-strip', 'RELEASE_LEAD_KIND, stripped(lead.email),', 'RELEASE_LEAD_KIND, lead.email as string,'),
  // ---- the BG CEO moves
  m('moved-bu-only', 'const buMoved = [...d.bu].filter(', 'const buMoved = [...d.subs].filter('),
  m('moved-count-distinct', 'mv = { n: buMoved.length };', 'mv = { n: buMoved.reduce((a, s) => a + (moved.get(s) ?? []).length, 0) };'),
  m('moved-pm-period-key', "[['pm', periodId], ['pot', cycleId]] as const", "[['pm', cycleId], ['pot', cycleId]] as const"),
  m('moved-pot-cycle-key', "[['pm', periodId], ['pot', cycleId]] as const", "[['pm', periodId], ['pot', periodId]] as const"),
  // ---- the units a BU CEO is told
  m('units-bu-only', '[...new Set([...d.bu].filter((s) => subs.get(s)?.company)', '[...new Set([...d.subs].filter((s) => subs.get(s)?.company)'),
  m('units-display-name', 'ports.displayCompany((subs.get(s) as EmailUser).business_group, (subs.get(s) as EmailUser).company)', '(subs.get(s) as EmailUser).company as string'),
  m('units-sorted', '(subs.get(s) as EmailUser).company)))].sort(strAsc);', '(subs.get(s) as EmailUser).company)))].sort(strAsc).reverse();'),
  m('units-distinct', 'const units = [...new Set(', 'const units = [...('),
  m('units-no-company', '.filter((s) => subs.get(s)?.company)', '.filter((s) => subs.get(s))'),
  // ---- the waves and the queue
  m('wave-index-leaders-then-people', 'me, emailWaveAt(out.leaders, rules, start), batch);', 'me, emailWaveAt(0, rules, start), batch);'),
  m('wave-index-leaders-then-people', 'emailWaveAt(out.leaders + out.people, rules, start)', 'emailWaveAt(out.people, rules, start)'),
  m('waves-count', 'const n = out.leaders + out.people;', 'const n = out.leaders;'),
  m('waves-off-no-send-after', 'if (!rules.on) return null;', 'if (false) return null;', G),
  m('wave-gap', 'Math.floor(i / rules.size) * rules.gap * 60_000', 'Math.floor(i / rules.size) * 60_000', G),
  m('wave-size', 'Math.floor(i / rules.size) * rules.gap * 60_000', 'Math.floor(i / 200) * rules.gap * 60_000', G),
  m('waves-off-one-wave', ': n ? 1 : 0;', ': n ? 2 : 0;'),
  m('waves-off-zero-waves', ': n ? 1 : 0;', ': 1;'),
  m('no-kick-when-none', 'if (out.leaders || out.people) ports.outboxKick();', 'ports.outboxKick();'),
  m('outbox-kick', 'if (out.leaders || out.people) ports.outboxKick();', 'void 0;'),
  // ---- dedupe
  m('dedupe-leaders', 'if (seen.has(`${lid}|${sid}|${kind}`)) continue;', 'if (false) continue;'),
  m('dedupe-by-kind', 'if (seen.has(`${lid}|${sid}|${kind}`)) continue;', 'if ([...seen].some((x) => x.startsWith(`${lid}|${sid}|`))) continue;'),
  m('dedupe-by-subject', 'if (seen.has(`${lid}|${sid}|${kind}`)) continue;', 'if ([...seen].some((x) => x.startsWith(`${lid}|`) && x.endsWith(`|${kind}`))) continue;'),
  m('dedupe-people', 'if (!seen.has(`${sid}|${sid}|${kind}`)) {', 'if (true) {'),
  m('dedupe-person-recipient', 'if (!seen.has(`${sid}|${sid}|${kind}`)) {', 'if (![...seen].some((x) => x.endsWith(`|${sid}|${kind}`))) {'),
  m('dedupe-person-step', "const seen = await releaseEmailed(store, pid, 'person');", "const seen = await releaseEmailed(store, pid, 'leaders');"),
  // ---- the person's e-mail
  m('person-step', "insertReleaseEmail(pid, 'person', sid, sid, kind, oid)", "insertReleaseEmail(pid, 'leaders', sid, sid, kind, oid)"),
  m('person-detail', 'ks.join(\',\')', 'String(ks.length)'),
  m('person-detail-sorted', 'const ks = [...kinds].sort(strAsc);', 'const ks = [...kinds].sort(strAsc).reverse();'),
  m('person-kinds-all', "const s = mine.get(sid) ?? new Set<string>(); s.add(kind); mine.set(sid, s);", "const s = new Set<string>(); s.add(kind); mine.set(sid, s);"),
  m('person-left', 'if (!p || p.left_at) continue;', 'if (!p) continue;'),
  m('subject-missing', 'if (!p || p.left_at) continue;', 'if (p!.left_at) continue;'),
  m('person-urole-before-email', "if (!(await ports.uroleAllowsResults(p))) continue;\n      if (!stripped(p.email)) { out.no_email += 1; continue; }", "if (!stripped(p.email)) { out.no_email += 1; continue; }\n      if (!(await ports.uroleAllowsResults(p))) continue;"),
  m('leaders-not-urole-gated', 'if (!lead || !stripped(lead.email)) { out.no_email += 1; continue; }', 'if (!lead || !(await ports.uroleAllowsResults(lead)) || !stripped(lead.email)) { out.no_email += 1; continue; }'),
  m('subject-missing', 'leadIds.filter((i) => subs.has(i)).map(', 'leadIds.map('),
  m('integration-route', 'await p.emailQueue(period, cyc, done, to);', 'await p.emailQueue(cyc, period, done, to);', 'packs/performance/onehr/yearend-result-release-service.ts'),
  m('person-urole-denied', 'if (!(await ports.uroleAllowsResults(p))) continue;', ''),
  m('person-no-email', 'if (!stripped(p.email)) { out.no_email += 1; continue; }', ''),
  m('person-email-strip', 'if (!stripped(p.email)) {', 'if (!(p.email ?? "")) {'),
  m('person-email-strip', 'RELEASE_PERSON_KIND, stripped(p.email),', 'RELEASE_PERSON_KIND, p.email as string,'),
  // ---- the confirm boxes
  m('who-reach', 'const reach = await releaseLeadersOf(store, rows.map((r) => r.u));', 'const reach = await releaseLeadersOf(store, rows.slice(0, 1).map((r) => r.u));'),
  m('who-name-email-flag', '[r.full_name, !!stripped(r.email)]', '[r.full_name, !!r.email]'),
  m('who-name-email-flag', '[r.full_name, !!stripped(r.email)]', '[r.email, !!stripped(r.email)] as unknown as [string | null, boolean]'),
];

const eq = (from: string, to: string, why: string): Mutant & { why: string } => ({ tags: [], edits: { [S]: [[from, to]] }, why });
export const EQUIVALENT_5C: (Mutant & { why: string })[] = [
  eq('if (!ids.length) return new Map();', 'if (false) return new Map();', 'an empty id list makes every chunked loop run zero times, so the early return only skips an empty loop.'),
  eq('if (!allIds.length) return out;', 'if (allIds.length < 0) return out;', 'an empty id list leaves every loop empty and only skips the outbox kick: the same counts and zero waves fall out.'),
  eq('for (const [k, r] of all) if (!r.left_at) seats.set(k, r.id);', 'for (const [k, r] of all) seats.set(k, r.id);', 'the later query keeps only holders with left_at null, so a left holder seat entry never reaches a result.'),
  eq('LEADER_RELEASE_KINDS.includes(k) && v.length);', 'LEADER_RELEASE_KINDS.includes(k));', 'an empty kind list adds no ids, so keeping it changes nothing observable.'),
  eq('who: new Map([...who].sort((a, b) => a[0] - b[0]))', 'who: new Map([...who].sort((a, b) => b[0] - a[0]))', 'the result is a keyed map compared by key, so its build order is not observable.'),
  eq('const moved = midYear ? new Map<number, Axis[]>() : await bgMovedIds(', 'const moved = await bgMovedIds(', 'the mid-year condition below also gates the count: either guard alone changes nothing, both together are killed.'),
  eq('if (d.bu.size && !midYear && buMoved.length)', 'if (d.bu.size && buMoved.length)', 'in mid-year `moved` is empty, so buMoved is empty and the !midYear clause alone changes nothing (the Python twin of this row).'),
  eq('if (d.bu.size && !midYear && buMoved.length)', 'if (!midYear && buMoved.length)', 'buMoved is filtered from d.bu, so it is empty whenever d.bu is.'),
];
