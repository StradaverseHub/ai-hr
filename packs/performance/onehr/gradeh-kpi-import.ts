/**
 * Import of the Grade H KPI lines: every line a person ends with, one row a line. The write is app.onehr_gradeh_kpi_lines_set,
 * which locks the person and holds every rule again. The same lines with another target or multiplier are changed in place and
 * keep what was entered; other lines replace the old ones, asked first once the person has started. Someone whose appraisal is
 * already submitted or agreed is refused by name and the rest of the file goes on. Nothing is emailed.
 */
import { asc, eq, sql } from 'drizzle-orm';
import { appendEvent, actorOf } from '../../../db/events';
import { onehrGradehKpiEntry as KE, onehrGradehKpiLine as KL, onehrGradehPerson as P } from '../../../db/onehr-gradeh-schema';
import { gradehScales } from './form-text-service';
import { gradehLineInput } from './gradeh-appraisal-model';
import { gradehImportCycle, gradehStarted } from './gradeh-list-import';
import { GRADEH_BU_RATED_SCALES, GRADEH_MULT_MAX, gradehComputed, gradehMultipleParse, type GradehLine, type GradehScales } from './gradeh-model';
import type { GradehRoute } from './gradeh-people-model';
import { offlineIds } from './gradeh-people-service';
import { ImportRefusal, registerImport, type Finding, type PlannedWrite, type RowError } from './imports-model';
import { kpiKey } from './midyear-kpi-import-model';
import { offlinePeople } from './offline-result-service';

const TARGET_MAX = 80;
const rated = (scale: string) => GRADEH_BU_RATED_SCALES.includes(scale);
interface Line { name: string; weight: number; scale: string; target: string | null; multiple: number | null }
interface Given extends Line { targetWas: string | null; multipleWas: number | null; bu: boolean }
interface Entry {
  eid: string; name: string; employmentId: string; lines: Given[]; before: Line[]; route: GradehRoute;
  same: boolean; started: boolean; moves: boolean; refused: boolean;
}
interface Data { cycle: { cycleId: string; name: string }; entries: Entry[]; blank: number }
type Look = 'refused' | 'to_kpi' | 'has_lines' | 'bu_tm';

const weightOf = (raw: string): number | null => {
  const text = raw.trim().replace(/[%,]/g, '');
  const n = Number(text);
  return text !== '' && Number.isFinite(n) && n > 0 && n <= 100 ? n : null;
};
const fmt = (n: number) => String(Number(n.toFixed(2)));
const total = (lines: Line[]) => lines.reduce((sum, l) => sum + l.weight, 0);
/** The lines written, the lines that only take a target or multiplier, or both. */
const linesWords = (written: number, only: number, kept = '') => [
  written || !only ? count(written, 'KPI line') : '', only ? `a target or multiplier on ${count(only, 'line')}${kept}` : '',
].filter(Boolean).join(' and ');
const TITLE = 'Each person’s lines for ';
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The lines whatever their order: name, weight and scale. */
const shape = (lines: Line[]) => lines.map((l) => JSON.stringify([kpiKey(l.name), fmt(l.weight), l.scale])).sort().join();
const touched = (e: Entry) => e.lines.filter((l) => l.target !== l.targetWas || l.multiple !== l.multipleWas);
const unchanged = (e: Entry) => e.same && e.route === 'A' && !touched(e).length;
const asks = (e: Entry) => !e.refused && e.started && !e.same && (e.before.length > 0 || e.route !== 'A');
const left = (e: Entry, decisions: Record<string, string>) => asks(e) && decisions[`kpi:${e.eid}`] === 'leave';
const goes = (e: Entry, decisions: Record<string, string>) => !e.refused && !unchanged(e) && !left(e, decisions);
const tmWords = (e: Entry): string => {
  const lines = touched(e);
  const targets = lines.filter((l) => l.target !== l.targetWas).length;
  const multiples = lines.filter((l) => l.multiple !== l.multipleWas).length;
  const parts = [targets ? `target on ${count(targets, 'line')}` : '', multiples ? `multiplier on ${count(multiples, 'line')}` : ''].filter(Boolean).join(', ');
  return `${parts}; entries kept${e.moves ? '; the rating moves' : ''}`;
};
const says = (e: Entry, decisions: Record<string, string>): string => {
  if (unchanged(e)) return 'No change';
  if (e.refused) return 'Refused: already submitted or agreed';
  if (left(e, decisions)) return 'Left as it is';
  if (e.same) {
    const tm = touched(e).length ? tmWords(e) : '';
    return e.route === 'A' ? tm.charAt(0).toUpperCase() + tm.slice(1) : `Route becomes KPI; lines the same${tm ? `; ${tm}` : ''}`;
  }
  return `${count(e.lines.length, 'line')} ${e.before.length ? `${e.lines.length === 1 ? 'replaces' : 'replace'} ${e.before.length}` : 'added'}${e.route === 'A' ? '' : '; route becomes KPI'}`;
};
/** The rating these lines give: null while a figure is missing, and on the 1 to 5 scale, which takes no multiplier. */
const ratingOf = (lines: GradehLine[], scales: GradehScales): number | null => (rated(lines[0]?.groupScale ?? '') ? null
  : gradehComputed({ route: 'A', lines, attributeRatings: {}, answers: {} }, { scales }).perfRating);

registerImport<Data>({
  kind: 'gradeh_kpi_lines',
  title: 'Grade H KPI lines',
  columns: [
    { key: 'eid', label: 'Employee ID', required: true },
    { key: 'kpi', label: 'KPI name', required: true },
    { key: 'weight', label: 'Weight %', required: true },
    { key: 'scale', label: 'Group scale', required: true },
    { key: 'target', label: 'Target' },
    { key: 'multiple', label: 'Multiplier %' },
  ],
  look: [
    { key: 'refused', one: 'person is refused: their appraisal is already submitted or agreed', many: 'people are refused: their appraisals are already submitted or agreed',
      why: 'Their lines stay exactly as they are. The rest of the file goes on.' },
    { key: 'to_kpi', one: 'person moves to the KPI route', many: 'people move to the KPI route', why: 'Loading KPI lines puts a person on the KPI route; they were on the Line manager route.' },
    { key: 'has_lines', one: 'person already has KPI lines', many: 'people already have KPI lines', why: 'Their lines are replaced by the file’s.' },
    { key: 'bu_tm', one: 'person has a line that follows a BU KPI', many: 'people have a line that follows a BU KPI',
      why: 'A line that follows a BU KPI takes its target and multiplier from the BU KPI, so the file’s are not used for it.' },
  ],
  checks: [
    'Each person is on the Grade H list, with no offline result for this cycle.',
    'Each person’s weights total 100%, on one group scale, with each KPI once.',
    `A target is at most ${TARGET_MAX} characters. A multiplier is a whole number such as 150, from 0 to ${GRADEH_MULT_MAX}, and never on a 1 to 5 line.`,
    'A blank target or multiplier keeps what the line has. A line that follows a BU KPI stays in the file.',
  ],
  fixKinds: [
    ['Weights don’t total 100%', /weights total/i], ['Not on the Grade H list', /isn’t on the Grade H list/i], ['Has an offline result', /offline result/i],
    ['Weight isn’t a number', /^The weight for/i], ['Group scale isn’t known', /^The group scale for/i], ['More than one scale', /one person has one scale/i],
    ['A KPI twice', /more than once/i], ['No Employee ID or KPI name', /has no (Employee ID|KPI name)/i], ['Multiplier', /multiplier/i], ['Target too long', /^The target for/i],
    ['Follows a BU KPI', /follows a BU KPI/i],
  ],

  async load({ tx, session }, rows) {
    const { cycle } = await gradehImportCycle(tx, session);
    const cycleId = cycle.cycleId;
    const eids = [...new Set(rows.map((r) => (r.cells.eid ?? '').trim()).filter(Boolean))];
    const found = await offlinePeople(tx, session.tenantId, cycleId, { eids });
    const listed = new Map((await tx.select({ id: P.employmentId, route: P.route }).from(P).where(eq(P.cycleId, cycleId))).map((r) => [r.id, r.route]));
    const stored = new Map<string, (typeof KL.$inferSelect)[]>();
    for (const l of await tx.select().from(KL).where(eq(KL.cycleId, cycleId)).orderBy(asc(KL.sortOrder), asc(KL.id))) stored.set(l.employmentId, [...(stored.get(l.employmentId) ?? []), l]);
    const entered = new Map((await tx.select().from(KE).where(eq(KE.cycleId, cycleId))).map((r) => [r.lineId, r]));
    const offline = await offlineIds(tx, cycleId);
    const started = await gradehStarted(tx, cycleId);
    const closed = new Set((await tx.execute<{ id: string }>(sql`SELECT employment_id AS id FROM app.onehr_gradeh_kpi_closed(${cycleId}::uuid)`)).map((r) => r.id));
    const scales = await gradehScales(tx);
    const words = [...Object.keys(scales), ...GRADEH_BU_RATED_SCALES];
    const errors: RowError[] = [];
    const look: Record<Look, Finding[]> = { refused: [], to_kpi: [], has_lines: [], bu_tm: [] };
    const byPerson = new Map<string, { row: number; lines: Line[] }>();
    let blank = 0;
    for (const { row, cells } of rows) {
      const c = (key: string) => (cells[key] ?? '').trim().replace(/\s+/g, ' ');
      const eid = c('eid');
      const name = c('kpi');
      const fail = (why: string) => { errors.push({ row, eid, why }); };
      if (!name && !c('weight') && (!eid || !c('scale'))) { blank += 1; continue; }
      if (!eid) { fail(`A KPI line (${name || 'no name'}) has no Employee ID.`); continue; }
      if (!name) { fail('A line has no KPI name.'); continue; }
      const weight = weightOf(c('weight'));
      if (weight === null) { fail(`The weight for ${name} must be a number above 0 and up to 100 (“${c('weight')}”).`); continue; }
      const scale = words.find((w) => w.toUpperCase() === c('scale').toUpperCase());
      if (!scale) { fail(`The group scale for ${name} must be one of ${words.join(', ')} (“${c('scale')}”).`); continue; }
      if (c('target').length > TARGET_MAX) { fail(`The target for ${name} is ${c('target').length} characters: at most ${TARGET_MAX}.`); continue; }
      const multiple = gradehMultipleParse(c('multiple'));
      if (c('multiple') && multiple === null) { fail(`The multiplier for ${name} must be a number from 0 to ${GRADEH_MULT_MAX} (“${c('multiple')}”).`); continue; }
      if (multiple !== null && multiple > 0 && multiple <= 5) { fail(`The multiplier for ${name} is “${c('multiple')}”. Did you mean 150 (written as a whole number)?`); continue; }
      if (multiple !== null && rated(scale)) { fail(`${name} is rated 1 to 5, so it takes no multiplier.`); continue; }
      const p = byPerson.get(eid) ?? { row, lines: [] };
      byPerson.set(eid, p);
      if (p.lines.some((l) => kpiKey(l.name) === kpiKey(name))) { fail(`The KPI ${name} is in the file more than once.`); continue; }
      p.lines.push({ name, weight, scale, target: c('target') || null, multiple });
    }

    const entries: Entry[] = [];
    for (const [eid, { row, lines }] of byPerson) {
      const fail = (why: string) => { errors.push({ row, eid, why }); };
      const here = found.filter((f) => f.eid === eid && !f.left);
      const person = here[0];
      if (here.length > 1) { fail('More than one active person has this Employee ID.'); continue; }
      if (person && offline.has(person.employmentId)) { fail('Has an offline result for this cycle, so KPI lines would never count.'); continue; }
      const route = person && listed.get(person.employmentId);
      if (!person || !route) { fail(`Isn’t on the Grade H list for ${cycle.name}: import the list first.`); continue; }
      const old = stored.get(person.employmentId) ?? [];
      const oldBy = new Map(old.map((l) => [kpiKey(l.kpiName), l]));
      const newBy = new Map(lines.map((l) => [kpiKey(l.name), l]));
      const lost = old.find((l) => l.buKpiId && !newBy.has(kpiKey(l.kpiName)));
      if (lost) { fail(`The line ${lost.kpiName} follows a BU KPI and is not in the file. Keep it in the file, or take it off the BU KPI first.`); continue; }
      const moved = old.find((l) => l.buKpiId && rated(l.groupScale) !== rated(newBy.get(kpiKey(l.kpiName))!.scale));
      if (moved) { fail(`The line ${moved.kpiName} follows a BU KPI, which can’t give it a different kind of scale. Keep its scale, or take it off the BU KPI first.`); continue; }
      if (Math.abs(Number(total(lines).toFixed(2)) - 100) > 0.01) { fail(`Their weights total ${fmt(total(lines))}%, they must total 100%.`); continue; }
      const used = [...new Set(lines.map((l) => l.scale))].sort();
      if (used.length > 1) { fail(`Their lines mix group scales (${used.join(', ')}): one person has one scale.`); continue; }

      const given = lines.map((l): Given => {
        const was = oldBy.get(kpiKey(l.name));
        const targetWas = was?.targetText || null;
        const multipleWas = was?.multiple ?? null;
        const bu = Boolean(was?.buKpiId);
        return {
          ...l, bu, targetWas, multipleWas, target: bu ? targetWas : l.target ?? targetWas,
          multiple: bu ? multipleWas : rated(l.scale) ? null : l.multiple ?? multipleWas,
        };
      });
      const before = old.map((l): Line => ({ name: l.kpiName, weight: l.weight, scale: l.groupScale, target: l.targetText || null, multiple: l.multiple }));
      const e: Entry = {
        eid, name: person.name, employmentId: person.employmentId, lines: given, before, route, same: shape(lines) === shape(before),
        started: started.has(person.employmentId), moves: false, refused: false,
      };
      if (e.same && touched(e).length) {
        const now: GradehLine[] = old.map((l) => {
          const got = entered.get(l.id);
          return gradehLineInput({ ...l, shared: l.buKpiId !== null, staffPct: got?.staffPct ?? null, lmPct: got?.lmPct ?? null, lmRating: got?.lmRating ?? null });
        });
        const next = now.map((l) => ({ ...l, multiple: given.find((g) => kpiKey(g.name) === kpiKey(l.kpiName))!.multiple }));
        e.moves = ratingOf(now, scales) !== ratingOf(next, scales);
      }
      e.refused = closed.has(person.employmentId) && !unchanged(e);
      entries.push(e);
      const note = (k: Look, detail: string) => look[k].push({ row, eid, detail });
      if (e.refused) { note('refused', person.name); continue; }
      const ignored = lines.find((l) => (l.target !== null || l.multiple !== null) && oldBy.get(kpiKey(l.name))?.buKpiId);
      if (ignored) note('bu_tm', `${person.name}: ${ignored.name}`);
      if (route !== 'A') note('to_kpi', person.name);
      if (before.length && !e.same) note('has_lines', `${person.name}: ${count(before.length, 'line')} now`);
    }
    if (!errors.length && !entries.length) errors.push({ row: null, eid: '', why: 'The file has no rows to import.' });
    return { errors, rows: rows.length, valid: rows.length - new Set(errors.map((e) => e.row)).size, look, data: { cycle, entries, blank } };
  },

  async classify(_run, { data }, decisions) {
    const { entries, cycle } = data;
    const n = (test: (e: Entry) => boolean) => entries.filter(test).length;
    const open = (e: Entry) => !e.refused;
    const writes: PlannedWrite[] = entries.filter((e) => goes(e, decisions)).map((e) => ({
      target: 'onehr_gradeh_kpi_line', id: e.employmentId, before: { route: e.route, lines: e.before },
      after: {
        eid: e.eid, cycleId: cycle.cycleId, replace: !e.same, started: e.started, touched: touched(e).length,
        lines: e.lines.map(({ name, weight, scale, target, multiple }) => ({ name, weight, scale, target, multiple })),
      },
    }));
    const targetsOnly = entries.filter((e) => open(e) && e.same && touched(e).length);
    const multipleWord = (m: number | null) => (m === null ? 'as typed' : `${fmt(m)}%`);
    const asked = entries.filter(asks);
    const refused = n((e) => e.refused);
    return {
      tiles: [
        { n: entries.length, label: 'People with KPI lines' }, { n: n((e) => open(e) && !e.before.length), label: 'First lines' },
        { n: n((e) => open(e) && e.before.length > 0 && !e.same), label: 'Lines replaced' }, { n: targetsOnly.length, label: 'Target or multiplier only' },
        { n: n((e) => open(e) && e.moves), label: 'Ratings that would move' }, { n: n(unchanged), label: 'No change' },
        ...(refused ? [{ n: refused, label: 'Refused' }] : []),
      ],
      sections: [
        {
          title: `${TITLE}${cycle.name}`, head: ['Employee ID', 'Name', 'Scale', 'Weights', 'What happens'],
          rows: entries.map((e) => [e.eid, e.name, e.lines[0]!.scale, `${e.lines.map((l) => fmt(l.weight)).join(' + ')} = ${fmt(total(e.lines))}`, says(e, decisions)]),
        },
        ...(targetsOnly.length ? [{
          title: 'Target or multiplier only: entries kept', head: ['Employee ID', 'Name', 'KPI name', 'Target', 'Multiplier %'],
          rows: targetsOnly.flatMap((e) => touched(e).map((l) => [e.eid, e.name, l.name,
            l.target === l.targetWas ? 'same' : l.target ?? '-', l.multiple === l.multipleWas ? 'same' : multipleWord(l.multiple)])),
        }] : []),
        {
          title: 'Every line in the file', head: ['Employee ID', 'Name', 'KPI name', 'Weight %', 'Group scale', 'Target', 'Multiplier %'],
          rows: entries.flatMap((e) => e.lines.map((l) => [e.eid, e.name, l.name, fmt(l.weight), l.scale, l.target ?? '', l.multiple === null ? '' : fmt(l.multiple)])),
        },
      ],
      decide: asked.length ? [{
        title: 'They have started, and their lines or route change',
        note: 'Replace: their lines and route become the file’s, and the achievement entered for the old lines is cleared. Leave: nothing about them changes.',
        options: [['replace', 'Replace their lines'], ['leave', 'Leave them']],
        items: asked.map((e) => ({ key: `kpi:${e.eid}`, short: e.name, cells: [e.eid, e.name, `${count(e.before.length, 'line')} now`, `${count(e.lines.length, 'line')} in the file`] })),
      }] : [],
      writes,
    };
  },

  final({ tiles, sections, writes }) {
    const shown = sections[0]!;
    const sum = (key: 'lines' | 'touched', replace: boolean) => writes.map((w) => w.after as { lines: Line[]; touched: number; replace: boolean })
      .filter((w) => w.replace === replace).reduce((n, w) => n + (key === 'lines' ? w.lines.length : w.touched), 0);
    const only = sum('touched', false);
    return {
      lede: writes.length ? 'These lines are written. Each person’s weights total 100% and they go on the KPI route.' : 'The file changes nothing.',
      tiles, head: shown.head, rows: shown.rows,
      confirm: `Write ${linesWords(sum('lines', true), only, ' (entries kept)')} for ${count(writes.length, 'person', 'people')} in ${shown.title.replace(TITLE, '')}?`,
    };
  },

  async apply({ tx, session }, { writes, sections }) {
    if (!writes.length) return { summary: 'Nothing to change: the file changes nothing.', lines: [] };
    const { cycle } = await gradehImportCycle(tx, session);
    let written = 0;
    let only = 0;
    for (const w of writes) {
      const v = w.after as unknown as { eid: string; cycleId: string; replace: boolean; started: boolean; touched: number; lines: Line[] };
      if (v.cycleId !== cycle.cycleId) throw new ImportRefusal(`${v.eid}: the active cycle changed since the file was checked. Nothing was applied.`);
      try {
        await tx.execute(sql`SELECT app.onehr_gradeh_kpi_lines_set(${cycle.cycleId}::uuid, ${w.id}::uuid, ${JSON.stringify(v.lines)}::jsonb, ${v.replace}, ${v.started})`);
      } catch (error) {
        const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
        if ((cause as { code?: string }).code === 'P0001') throw new ImportRefusal(`${v.eid}: ${(cause as Error).message} Nothing was applied.`);
        throw error;
      }
      await appendEvent(tx, {
        tenantId: session.tenantId, aggregateType: 'onehr', aggregateId: w.id, eventType: 'onehr.gradeh_kpi_lines_imported', actor: actorOf(session),
        payload: { cycleId: cycle.cycleId, employmentId: w.id, replaced: v.replace, before: w.before, after: { route: 'A', lines: v.lines } },
      });
      if (v.replace) written += v.lines.length; else only += v.touched;
    }
    const words = linesWords(written, only);
    const kept = (word: string) => sections[0]!.rows.filter((r) => r[4]!.startsWith(word)).length;
    const [leftAlone, refused] = [kept('Left as it is'), kept('Refused')];
    return {
      summary: `${words.charAt(0).toUpperCase()}${words.slice(1)} written for ${count(writes.length, 'person', 'people')}; every person’s weights total 100%.`,
      lines: [
        only ? 'Where only a target or multiplier changed, nothing entered was touched.' : '',
        leftAlone ? `${leftAlone} left as they were, as you answered.` : '',
        refused ? `${refused} refused: already submitted or agreed.` : '',
      ].filter(Boolean),
    };
  },

  downloads({ sections }, _decisions, what) {
    const shown = what === 'changes' ? sections[sections.length - 1]! : sections[0]!;
    return { name: `grade-h-kpi-lines-${what}`, header: shown.head, rows: shown.rows };
  },
});
