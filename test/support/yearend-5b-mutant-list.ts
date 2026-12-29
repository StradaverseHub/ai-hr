import type { Mutant } from './yearend-4c-mutant-list';

// Year-End 5b: TS twins of the Python rows of scripts/onehr-parity/tests/test_yearend_5b.py, one text edit per row on the release service.
// A kill must land in a case tagged with one of the row's guards.
const S = 'packs/performance/onehr/yearend-result-release-service.ts';
const m = (tags: string | string[], from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [S]: [[from, to]] } });

const TOP = 'if (!superGate(me)) return LOGIN;\n  const meId = me.id;\n';
const NOGATE = 'const meId = me?.id ?? 1;\n';
const two = (tags: string[], ...edits: [string, string][]): Mutant => ({ tags, edits: { [S]: edits } });

export const MUTANTS_5B: Mutant[] = [
  // ---- @super_required on both routes
  m(['gate-login', 'gate-403', 'gate-first'], `${TOP}  let pid`, `${NOGATE}  let pid`),   // dropped from the two-step route only
  m(['gate-login', 'gate-403', 'gate-first'], `${TOP}  const action`, `${NOGATE}  const action`),   // dropped from the one-step route only
  m('gate-bg-admin', 'if (!isReleaseSuper(me)) throw', "if (me.role !== 'admin') throw"),
  m('gate-empty-bg', 'me.admin_bg !== undefined && isSuper(me);', "me.admin_bg !== undefined && me.admin_bg !== '' && isSuper(me);"),
  // the acting user's id, hard-coded on one route at a time
  m('actor-id', `${TOP}  let pid`, 'if (!superGate(me)) return LOGIN;\n  const meId = 1;\n  let pid'),
  m('actor-id', `${TOP}  const action`, 'if (!superGate(me)) return LOGIN;\n  const meId = 1;\n  const action'),
  m('gate-login', 'if (!me) return false;', 'if (!me) throw new ReleaseAbort(403);'),
  m('gate-403', 'if (!isReleaseSuper(me)) throw new ReleaseAbort(403);', 'if (!isReleaseSuper(me)) return false;'),
  m('gate-login', "const LOGIN: ReleaseRedirect = { next: '/login' };", "const LOGIN: ReleaseRedirect = { next: '/next' };"),
  // the gate moved after the validation and the reads
  two(['gate-first'], [`${TOP}  let pid`, `${NOGATE}  let pid`], ['  let kinds', '  if (!superGate(me)) return LOGIN;\n  let kinds']),
  two(['gate-first'], [`${TOP}  const action`, `${NOGATE}  const action`], ['  if (!cyc) {', '  if (!superGate(me)) return LOGIN;\n  if (!cyc) {']),
  // ---- the request
  m('period-parse', '} catch { pid = null; }', '} catch { pid = 7; }'),
  m('no-period-before-validation', 'if (!(period && cyc)) { p.flash', 'if (false) { p.flash'),
  m('to-default-both', "const action = 'action' in req.form ? str(req.form.action) : 'release';\n  const what", "const action = 'action' in req.form ? str(req.form.action) : 'revoke';\n  const what"),
  m('result-default', "'result' in req.form ? str(req.form.result) : 'talent';", "'result' in req.form ? str(req.form.result) : 'pm';"),
  m('to-default-both', "str(req.form.to) : 'both') as RelTo;", "str(req.form.to) : 'leaders') as RelTo;"),
  m('abort-action', "if (!['release', 'revoke'].includes(action) || ", 'if ('),
  m('abort-result', "|| !['report', 'pm', 'pot', 'talent', 'all', 'three'].includes(what) ", ''),
  m('abort-to', " || !['leaders', 'employees', 'both'].includes(to)) throw new ReleaseAbort(400);", ') throw new ReleaseAbort(400);'),
  m(['abort-ids', 'one-abort-400'], '} catch { throw new ReleaseAbort(400); }', '} catch { return []; }'),
  m('ids-parse', "const raw = [...req.formIds]; if (truthy(req.form.id)) raw.push(req.form.id);\n  const ids = parseIds(raw);\n  if (!ids.length) { p.flash('Select at least one person.'", "const raw = [...req.formIds];\n  const ids = parseIds(raw);\n  if (!ids.length) { p.flash('Select at least one person.'"),
  m(['ids-parse', 'one-ids-parse'], "raw.filter((x) => str(x).trim() !== '')", 'raw'),
  m(['ids-parse', 'one-ids-parse'], '.sort((a, b) => a - b);', ';'),
  m('no-ids-warn', "if (!ids.length) { p.flash('Select at least one person.', 'warn'); return back(); }", ''),
  m(['abort-404', 'abort-admin'], 'if (subs.length !== ids.length) throw new ReleaseAbort(404);\n  let kinds', 'let kinds'),
  // ---- kinds, the Round 2 hold, key
  m('kinds-all', "what === 'all' ? RESULT_KINDS.map(([k]) => k)", "what === 'xall' ? RESULT_KINDS.map(([k]) => k)"),
  m('kinds-three', "what === 'three' ? ['pm', 'pot', 'talent'] : [what]", "what === 'three' ? ['pm', 'pot'] : [what]"),
  m('report-skips-hold', "if (action === 'release' && what !== 'report') {", "if (action === 'release') {"),
  m('hold-release-only', "if (action === 'release' && what !== 'report') {", "if (what !== 'report') {"),
  m('round-hold-period', 'await p.roundHold(period.id, subs);', 'await p.roundHold(cyc.id, subs);'),
  m('round-hold', 'if (held.length) {', 'if (false) {'),
  m('round-hold-unit', 'if (held.length) {', 'if (held.length > 1) {'),
  m('to-leaders-drops-report', "if (to === 'leaders') kinds = kinds.filter", "if (false) kinds = kinds.filter"),
  m('key-cycle', "const key = kind === 'pot' || kind === 'report' ? cyc.id : period.id;", 'const key = period.id;'),
  m('key-period', "const key = kind === 'pot' || kind === 'report' ? cyc.id : period.id;", 'const key = cyc.id;'),
  m('kind-talent', "const key = kind === 'pot' || kind === 'report' ? cyc.id : period.id;", "const key = kind === 'pot' || kind === 'report' || kind === 'talent' ? cyc.id : period.id;"),
  m('report-key-cycle', "const key = kind === 'pot' || kind === 'report' ? cyc.id : period.id;", "const key = kind === 'pot' ? cyc.id : period.id;"),
  // ---- the report kind
  m('revoke-report', "if (action === 'revoke') { await s.deleteReportReleases(key, ids); done.set", "if (false) { await s.deleteReportReleases(key, ids); done.set"),
  m('revoke-report', 'await s.deleteReportReleases(key, ids); done.set', 'await s.deleteReportReleases(key, []); done.set'),
  m('report-cycle', 'await s.submittedCounts(key, ids);', 'await s.submittedCounts(period.id, ids);'),
  m('report-grade-h', "(typeof asStoredGrade(r.job_grade) === 'string' ? 1 : p.minValid())", 'p.minValid()'),
  m('report-text-grade', "(typeof asStoredGrade(r.job_grade) === 'string' ? 1 : p.minValid())", "(typeof r.job_grade === 'string' ? 1 : p.minValid())"),
  m('report-min-valid', "(typeof asStoredGrade(r.job_grade) === 'string' ? 1 : p.minValid())", "(typeof asStoredGrade(r.job_grade) === 'string' ? 1 : 1)"),
  // text SQLite keeps as text counts as a string grade even where Python's int() would read it
  m('grade-kept-text', "(typeof asStoredGrade(r.job_grade) === 'string' ? 1 : p.minValid())", "(isLetterGrade(asStoredGrade(r.job_grade)) ? 1 : p.minValid())"),
  m('grade-kept-text', String.raw`/^[ \t\n\v\f\r]*[+-]?`, String.raw`/^\s*[+-]?`),
  m('grade-real-number', "(typeof asStoredGrade(r.job_grade) === 'string' ? 1 : p.minValid())", "(typeof r.job_grade === 'string' && !/^\\d+$/.test(r.job_grade) ? 1 : p.minValid())"),
  m('report-min-valid', '(nIn.get(r.id) ?? 0) >= ', '(nIn.get(r.id) ?? 0) > '),
  m('report-writes', 'for (const sid of ok) await s.upsertReportRelease(key, sid, meId);', ''),
  m('skipped-report', 'skipped.set(kind, ids.length - ok.length);\n      continue;', 'skipped.set(kind, 0);\n      continue;'),
  // ---- revoke
  m('revoke-default-both', "if (to === 'employees' || to === 'both') await s.deleteEmployeeReleases", "if (to === 'employees') await s.deleteEmployeeReleases"),
  m('revoke-employees', "if (to === 'employees' || to === 'both') await s.deleteEmployeeReleases", 'if (false) await s.deleteEmployeeReleases'),
  m('revoke-kind', 'await s.deleteEmployeeReleases(kind, key, ids);', "await s.deleteEmployeeReleases(kind === 'talent' ? kind : 'pm', key, ids);"),
  m('revoke-both', "if (to === 'leaders' || to === 'both') {\n        if (to === 'leaders') {", "if (to === 'leaders') {\n        if (to === 'leaders') {"),
  m('revoke-leaders-still', "if (to === 'leaders') {   // release 2 rests", 'if (false) {   // release 2 rests'),
  m('revoke-leaders-still', 'ok = ok.filter((i) => !out.has(i));', ''),
  m('flash-still', 'if (out.size) still.set(kind, out.size);', ''),
  m('revoke-leaders', 'if (ok.length) await s.deleteLeaderReleases(key, kind, ok);', ''),
  m('revoke-leaders-still', 'await s.deleteLeaderReleases(key, kind, ok);', 'await s.deleteLeaderReleases(key, kind, ids);'),
  m('revoke-kind', 'await s.deleteLeaderReleases(key, kind, ok);', "await s.deleteLeaderReleases(key, 'pm', ok);"),
  m('unpin-called', 'await resultUnpinIfUnreleased(s, key, subIds, kind);', ''),
  m('unpin-all-subjects', 'await resultUnpinIfUnreleased(s, key, subIds, kind);', 'await resultUnpinIfUnreleased(s, key, ok, kind);'),
  m('revoke-key-cycle', 'await resultUnpinIfUnreleased(s, key, subIds, kind);', 'await resultUnpinIfUnreleased(s, period.id, subIds, kind);'),
  m('revoke-employees', 'done.set(kind, ok);\n      continue;\n    }\n    // only', 'done.set(kind, []);\n      continue;\n    }\n    // only'),
  // ---- release: resolving, pinning, inserting
  m('skipped-talent', 'if (st && Object.keys(st).length) ok.push(r.id);', 'ok.push(r.id);'),
  m('talent-resolves', 'await p.talentStatus(r, cyc.id);', 'await p.talentStatus(r, period.id);'),
  m('pm-overalls', "ovMap = kind === 'pm' ? await p.pmFinalOveralls(key, ids) : undefined;", 'ovMap = await p.pmFinalOveralls(key, ids);'),
  m('pm-overalls', "kind as 'pm' | 'pot', true, ovMap);", "kind as 'pm' | 'pot', true, undefined);"),
  m('skipped', 'if (fr && Object.keys(fr).length) ok.push(r.id);', 'ok.push(r.id);'),
  m('employees-filter', 'done.set(kind, ok); skipped.set(kind, ids.length - nRes);', 'done.set(kind, ok); skipped.set(kind, ids.length - ok.length);'),
  m('to-both', "if (to === 'leaders' || to === 'both') {\n      for (const sid of ok)", "if (to === 'leaders') {\n      for (const sid of ok)"),
  m('to-leaders', "if (to === 'leaders' || to === 'both') {\n      for (const sid of ok)", 'if (false) {\n      for (const sid of ok)'),
  m('pin-leader', 'await resultPin(s, p, key, byId.get(sid) as RelUser, kind, pinOv); await s.insertLeaderRelease', 'await s.insertLeaderRelease'),
  m('employees-need-leaders', "if (to === 'employees') {   // release 2 only after release 1", 'if (false) {   // release 2 only after release 1'),
  m('leader-set-kind', 'await s.leaderReleasedIds(kind, key);', 'await s.leaderReleasedIds(kind, period.id);'),
  m('leader-set-kind', 'await s.leaderReleasedIds(kind, key);', "await s.leaderReleasedIds('pm', key);"),
  m('flash-first', 'first.set(kind, ok.filter((i) => !lead.has(i)).length);', 'first.set(kind, 0);'),
  m('to-employees', 'ok = ok.filter((i) => lead.has(i));', ''),
  m('to-both', "if (to === 'employees' || to === 'both') {\n      for (const sid of ok)", "if (to === 'employees') {\n      for (const sid of ok)"),
  m('pin-employee', 'await resultPin(s, p, key, byId.get(sid) as RelUser, kind, pinOv); await s.insertEmployeeRelease', 'await s.insertEmployeeRelease'),
  m('talent-releases', 'await s.insertEmployeeRelease(kind, key, sid, meId);', "await s.insertEmployeeRelease('pm', key, sid, meId);"),
  // ---- audit and flashes
  m('audit-talent', "({ talent: 'talent_release', report: 'release' } as", "({ talent: 'result_release', report: 'release' } as"),
  m('audit-leader', "const code = to === 'leaders' && kind !== 'report' ? 'leader_release'", "const code = false ? 'leader_release'"),
  m('audit-report', "${kind === 'report' ? '' : aud}", '${aud}'),
  m('audit-result', '${verb}${kind === \'report\' ? \'\' : aud} for ${period.name}`, sid);', '${verb}${kind === \'report\' ? \'\' : aud} for ${period.name}`, null);'),
  m('flash-done', '[...done].filter(([, v]) => v.length).map', '[...done].map'),
  m('flash-skipped', "const miss = words(skipped); if (miss.length)", 'const miss = words(skipped); if (false)'),
  m('flash-first', "const need = words(first); if (need.length)", 'const need = words(first); if (false)'),
  m('revoke-no-email', "if (action === 'release') {   // the release sends", 'if (true) {   // the release sends'),
  m('email-args', 'await p.emailQueue(period, cyc, done, to);', 'await p.emailQueue(cyc, period, done, to);'),
  m('email-none', "if (em === null) p.flash('No email went: this server sends none.', 'warn');\n    else if", "if (false) p.flash('No email went: this server sends none.', 'warn');\n    else if"),
  m('email-silent', 'else if (em.leaders || em.people || em.no_email) {', 'else if (em) {'),
  m('email-singular', "leader${em.leaders === 1 ? '' : 's'}", "leader${em.leaders === 2 ? '' : 's'}"),
  m('email-singular', "em.people === 1 ? 'person' : 'people'", "em.people === 2 ? 'person' : 'people'"),
  m('email-waves', '(em.waves ?? 0) > 1', '(em.waves ?? 0) > 2'),
  m('email-waves', 'thousands(wr.size)', 'String(wr.size)'),
  m('email-nobody-new', ": 'Nobody new to email.';", ": '';"),
  m('email-no-email-have', "em.no_email === 1 ? 'has' : 'have'", "em.no_email === 2 ? 'has' : 'have'"),
  m('email-no-email-plural', "(em.no_email ? ` ${em.no_email}", "(false ? ` ${em.no_email}"),
  // ---- back link
  m('back-params', "const fbg = str(req.values.bg ?? '').trim();", "const fbg = str(req.values.bg ?? '');"),
  m('back-none', 'bg: fbg || null,', 'bg: fbg,'),
  m('back-none', 'status: fstatus || null }', 'status: fstatus }'),
  m('back-params', 'dept: fdept || null,', 'dept: null,'),
  m('back-params', '{ back: { period: period ? period.id : null,', '{ back: { period: null,'),
  // ---- talentPeriodCycle
  m('no-period', 'const period = cycleId ? await s.cycleById(cycleId) : await s.activePeriod();', 'const period = await s.activePeriod();'),
  m('active-period', ': await s.activePeriod();', ': null;'),
  m('no-period', 'if (!period) return [null, null];', ''),
  m('key-cycle', 'return [period, await s.cycleByName(period.name)];', "return [period, await s.cycleByName('Syn Early')];"),
  // ---- adminRelease
  m('one-bulk-flash', "const raw = [...req.formIds]; if (truthy(req.form.id)) raw.push(req.form.id);\n  const ids = parseIds(raw);\n  const nxt", 'const raw = [...req.formIds];\n  const ids = parseIds(raw);\n  const nxt'),
  m('one-no-ids', "if (!ids.length) { p.flash('Select at least one person to release.', 'warn'); return nxt; }", ''),
  m('one-no-cycle', "if (!cyc) { p.flash('No review cycle to release for.', 'error'); return nxt; }", ''),
  m('one-abort-404', 'if (subs.length !== ids.length) throw new ReleaseAbort(404);\n  for (const r', 'for (const r'),
  m('one-abort-403', 'if (!p.canAccess(r.business_group, r.company)) throw new ReleaseAbort(403);', 'void r;'),
  m('one-revoke', "if (action === 'revoke') { await s.deleteReportReleases(cyc.id, ids); verb", "if (action !== 'revoke') { await s.deleteReportReleases(cyc.id, ids); verb"),
  m('one-revoke', 'await s.deleteReportReleases(cyc.id, ids); verb', 'await s.deleteReportReleases(cyc.id, []); verb'),
  m('one-release', 'for (const sid of ids) await s.upsertReportRelease(cyc.id, sid, meId);', 'for (const sid of ids.slice(0, 1)) await s.upsertReportRelease(cyc.id, sid, meId);'),
  m('one-release', 'await s.upsertReportRelease(cyc.id, sid, meId);', 'await s.upsertReportRelease(cyc.id, sid, 0);'),
  m('one-audit', 'subject(s) (${cyc.name})`, null);', 'subject(s)`, null);'),
  m('one-flash-name', 'ids.length === 1 ? subs[0].full_name', 'ids.length < 3 ? subs[0].full_name'),
];

const eq = (from: string, to: string, why: string): Mutant & { why: string } => ({ tags: [], edits: { [S]: [[from, to]] }, why });
export const EQUIVALENT_5B: (Mutant & { why: string })[] = [
  eq("const code = to === 'leaders' && kind !== 'report' ? 'leader_release'", "const code = to === 'leaders' ? 'leader_release'",
    'to === leaders already dropped the report from kinds (LEADER_RELEASE_KINDS has no report), so kind !== report never decides the audit code.'),
  eq("if (em === null) p.flash('No email went", "if (!em) p.flash('No email went",
    'release_email_queue returns null (no mailer) or a summary that always carries leaders / people / no_email: never another falsy value.'),
  eq('`Report ${verb} for ${ids.length} subject(s)', '`Report ${verb} for ${subs.length} subject(s)',
    'the 404 check above makes subs.length === ids.length on every path that reaches the audit line.'),
  eq('pyInt(truthy(req.values.period) ? req.values.period : 0) || null; } catch', 'pyInt(truthy(req.values.period) ? req.values.period : 0); } catch',
    'pid 0 and pid null both take the active-period branch of talentPeriodCycle (cycleId ? ... : activePeriod), the only reader of pid.'),
  eq('if (!(period && cyc)) { p.flash', 'if (!(period || cyc)) { p.flash',
    'cycles.name is NOT NULL, so a found period always matches itself by name: cyc is null exactly when period is null.'),
];
