import type { Mutant } from './yearend-4c-mutant-list';

// Year-End 5a: TS twins of the Python rows of scripts/onehr-parity/tests/test_yearend_5a.py, one text edit per row on the pin service.
// A kill must land in a case tagged with one of the row's guards.
const S = 'packs/performance/onehr/yearend-result-pin-service.ts';
const m = (tags: string | string[], from: string, to: string): Mutant => ({ tags: ([] as string[]).concat(tags), edits: { [S]: [[from, to]] } });

export const MUTANTS_5A: Mutant[] = [
  // ---- resultPin
  m('pin-cycle-guard', "if (!cycleId || !subject || !['pm', 'pot', 'talent'].includes(kind)) return false;", "if (!subject || !['pm', 'pot', 'talent'].includes(kind)) return false;"),
  m('pin-subject-guard', "if (!cycleId || !subject || !['pm', 'pot', 'talent'].includes(kind)) return false;", "if (!cycleId || !['pm', 'pot', 'talent'].includes(kind)) return false;"),
  m('pin-kind-guard', "if (!cycleId || !subject || !['pm', 'pot', 'talent'].includes(kind)) return false;", 'if (!cycleId || !subject) return false;'),
  m('pin-existing-true', 'if (await pinOf(s, cycleId, sid, kind as PinKind)) return true;', 'if (false) return true;'),
  m('pin-first-only', 'const first = !(await s.anyPin(cycleId, sid));', 'const first = true;'),
  m('pin-first-freezes', 'const first = !(await s.anyPin(cycleId, sid));', 'const first = false;'),
  m('pin-first-per-cycle', 'const first = !(await s.anyPin(cycleId, sid));', 'const first = !(await s.anyPin(cycleId + 1, sid));'),
  m('pin-first-per-person', 'const first = !(await s.anyPin(cycleId, sid));', 'const first = !(await s.anyPin(cycleId, 21));'),
  m('pin-talent-none-false', 'const st = await h.talentStatus(subject, cycleId);\n    if (!st) return false;', 'const st = await h.talentStatus(subject, cycleId);\n    if (false) return false;'),
  m('pin-talent-detail-sorted', 'detail = dumps(st);', 'detail = JSON.stringify(st);'),
  m('pin-talent-band', "band = (st.name ?? null) as string | null;", "band = ((st as { band?: string }).band ?? null) as string | null;"),
  m('pin-ov-map-passed', "kind as 'pm' | 'pot', true, ovMap);", "kind as 'pm' | 'pot', true, undefined);"),
  m('pin-no-final-false', 'if (!fr) return false;\n    band = fr.band;', 'if (!fr) throw new Error("x");\n    band = fr.band;'),
  m('pin-stage-get', 'stage = fr.stage ?? null; detail = dumps({ score_valid: validOf(fr) });', 'stage = fr.stage as string; detail = dumps({ score_valid: validOf(fr) });'),
  m(['pin-detail-score-valid', 'pin-stage-get'], "(fr.score_valid === undefined ? true : Boolean(fr.score_valid))", "(fr.score_valid === undefined ? false : Boolean(fr.score_valid))"),
  m('pin-group-id', 'await s.insertPin(cycleId, sid, kind as PinKind, band, stage, org, detail);', 'await s.insertPin(cycleId, sid, kind as PinKind, band, stage, { ...org, group_id: null }, detail);'),
  m('pin-org-now', 'await s.insertPin(cycleId, sid, kind as PinKind, band, stage, org, detail);', 'await s.insertPin(cycleId, sid, kind as PinKind, band, stage, { ...org, hod_id: org.group_id, group_id: org.hod_id }, detail);'),
  m('pin-first-only', 'if (first) await ratingRecordOrgFreeze(s, h, cycleId, sid);', 'await ratingRecordOrgFreeze(s, h, cycleId, sid);'),
  m('pin-first-freezes', 'if (first) await ratingRecordOrgFreeze(s, h, cycleId, sid);', ''),
  // ---- ratingRecordOrgFreeze
  m('pin-freeze-refresh-when-no-record', 'if (!(await s.recordExists(cycleId, sid))) await h.ratingRefresh', 'if (await s.recordExists(cycleId, sid)) await h.ratingRefresh'),
  m('pin-freeze-subject', 'await s.freezeRecord(cycleId, sid);', 'await s.freezeRecord(cycleId, sid + 1);'),
  m('pin-freeze-never-blocks', '  } catch (e) {\n    h.warn(', '  } catch (e) {\n    if (e) throw e;\n    h.warn('),
  // ---- resultUnpinIfUnreleased
  m('unpin-ids-falsy', 'subjectIds.filter((x) => x).map(', 'subjectIds.map('),
  m('unpin-ids-int', '.map((x) => pyInt(x))', '.map((x) => x as number)'),
  m('unpin-chunk-400', 'i += 400) {', 'i += 500) {'),
  m('unpin-chunk-400', 'ids.slice(i, i + 400)', 'ids.slice(i, i + 399)'),
  m('unpin-cycle', 'await s.deleteUnreleasedPins(cycleId, kind as PinKind, part);', 'await s.deleteUnreleasedPins(cycleId + 1, kind as PinKind, part);'),
  m('unpin-clears-freeze', 'await s.clearFreezeWithoutPins(cycleId, part);', ''),
  m(['unpin-record-subject', 'unpin-record-cycle'], 'await s.clearFreezeWithoutPins(cycleId, part);', 'await s.clearFreezeWithoutPins(cycleId + 1, part);'),
  // ---- repinAxes / pinStillPlaced
  m('repin-events', 'if (Object.hasOwn(REPIN_EVENTS, event)) return REPIN_EVENTS[event];', ''),
  m('repin-tier-prefix', 'if (REPIN_ON_TIER_LOCKS) for', 'if (false) for'),
  m('repin-unknown', 'if (event.startsWith(pre)) return axes;', 'return axes;'),
  m('repin-wide-legacy-placed', 'if (!PIN_ORG_KEYS.some((k) => pin[k] !== null && pin[k] !== undefined)) return true;', ''),
  m('repin-wide-skip-moved', 'return PIN_ORG_KEYS.every(', 'return PIN_ORG_KEYS.some('),
  m('repin-wide-placed-writes', '(pin[k] || null) === (orgNow[k] || null)', 'pin[k] === orgNow[k]'),
  // ---- resultRepin
  m('repin-wide-skip-moved', 'if (pin && moved(pin)) continue;', ''),
  m('repin-wide-talent-pin', 'if (!pin && !(tp0 && !moved(tp0))) continue;', 'if (!pin && !tp0) continue;'),
  m('repin-skip-unpinned', 'if (!pin && !(tp0 && !moved(tp0))) continue;', 'if (!pin && false) continue;'),
  m('repin-fresh-for-talent', "kind as 'pm' | 'pot', false, undefined);", "kind as 'pm' | 'pot', true, undefined);"),
  m('repin-fresh-none-talent', 'fresh[kind] = fr ? fr.band : null;', 'fresh[kind] = fr!.band;'),
  m('repin-fresh-for-talent', '    if (!pin) continue;\n    const [band, stage]', '    const [band, stage]'),
  m('repin-final-none-keeps-row', ': [null, null];', ': [pin.band, pin.stage];'),
  m('repin-final-none-detail', 'const detail = fr ? dumps({ score_valid: validOf(fr) }) : pin.detail;', 'const detail = fr ? dumps({ score_valid: validOf(fr) }) : null;'),
  m('repin-score-valid', "const detail = fr ? dumps({ score_valid: validOf(fr) })", "const detail = fr ? dumps({ score_valid: !validOf(fr) })"),
  m('repin-detail-compared', ' || detail !== pin.detail) {', ') {'),
  m('repin-stage-compared', 'band !== pin.band || stage !== pin.stage ||', 'band !== pin.band ||'),
  m('repin-no-write-same', 'if (band !== pin.band || stage !== pin.stage || detail !== pin.detail) {', 'if (true) {'),
  m('repin-wrote-map', '      wrote[kind] = band;', ''),
  m(['repin-wide-talent-pin', 'repin-empty-axes'], '!tp || !Object.keys(fresh).length || moved(tp)', '!tp || moved(tp)'),
  m('repin-wide-talent-moved', '!tp || !Object.keys(fresh).length || moved(tp)', '!tp || !Object.keys(fresh).length'),
  m('repin-talent-bad-detail', "catch { old = {}; }", "catch (e) { throw e; }"),
  m('repin-talent-imported', 'if (old.imported) return wrote;', ''),
  m('repin-talent-pin-axis', 'if (p) ax[key] = p.band;\n    else if', 'if (false) ax[key] = p.band;\n    else if'),
  m('repin-talent-fresh-axis', 'else if (kind in fresh) ax[key] = fresh[kind];', 'else if (false) ax[key] = fresh[kind];'),
  m('repin-talent-old-detail', "else ax[key] = (old[key] as string | null | undefined) ?? null;", "else ax[key] = null;"),
  m('repin-talent-no-cat', 'if (!cat) return wrote;', ''),
  m('repin-talent-write', "slug: SLUG[cat] ?? ''", "slug: ''"),
  m('repin-talent-write', '    wrote.talent = cat;', ''),
  m('repin-talent-detail-sorted', "const detail = dumps({ name: cat, slug: SLUG[cat] ?? '', perf: ax.perf, pot: ax.pot });", "const detail = JSON.stringify({ name: cat, slug: SLUG[cat] ?? '', perf: ax.perf, pot: ax.pot });"),
  m('repin-talent-same', 'if (detail !== tp.detail) {', 'if (true) {'),
  // ---- the holds
  m('hold-no-cycle', 'if (!ids.length || !cycleId) return new Set();', 'if (!ids.length) return new Set();'),
  m('hold-released-only-words', "out[i] = 'their result is released';", "out[i] = 'their result is released.';"),
  m('round-hold-due', "['waiting', 'open', 'due'].includes(roundState(p, r))", "['waiting', 'open'].includes(roundState(p, r))"),
  m('round-hold-open', "['waiting', 'open', 'due'].includes(roundState(p, r))", "['waiting', 'due'].includes(roundState(p, r))"),
  m('round-hold-waiting', "['waiting', 'open', 'due'].includes(roundState(p, r))", "['open', 'due'].includes(roundState(p, r))"),
  m('round-hold-locked', "['waiting', 'open', 'due'].includes(roundState(p, r))", "['waiting', 'open', 'due', 'locked'].includes(roundState(p, r))"),
  m('round-hold-blank-company', "const co = x.company || '';", 'const co = x.company as string;'),
  m('round-hold-label-sorted', 'return [...out].sort();', 'return [...out];'),
  m('round-hold-joined-label', 'roundGroup(p, periodId, x.business_group, co).lead', 'co'),
  m('round-hold-period', 'await s.rounds(periodId)', 'await s.rounds(periodId - 1)'),
];

const eq = (from: string, to: string, why: string): Mutant & { why: string } => ({ tags: [], edits: { [S]: [[from, to]] }, why });
export const EQUIVALENT_5A: (Mutant & { why: string })[] = [
  eq('[...new Set(subjectIds.filter((x) => x).map((x) => pyInt(x)))]', 'subjectIds.filter((x) => x).map((x) => pyInt(x))', 'dedupe only changes the id count of a chunk: the unreleased-pin delete and the freeze clear are idempotent over a repeated id.'),
  eq('if (!ids.length || !cycleId) return {};', 'if (!ids.length) return {};', 'released_only mode (the only one run) reads through pmReleaseHold, which repeats the same cycle guard before it reads anything.'),
];
