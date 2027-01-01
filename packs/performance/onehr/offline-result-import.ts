/**
 * Import of offline results: Grade H results that were rated on paper. Every row goes through the one writer in
 * offline-result-service.ts. An earlier result is kept unless the super admin picks Replace. Nothing is emailed or queued.
 */
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { confirmationDay } from './confirmation-date-import';
import { ImportRefusal, registerImport, type Finding, type PlannedWrite, type RowError } from './imports-model';
import {
  OFFLINE_CHANGED, offlineBandRefusal, offlineDayRefusal, offlinePerfBand, offlinePersonRefusal, offlinePotBand, offlineRemark, offlineRemarkRefusal,
  offlineSame, offlineWords, type OfflinePerson, type OfflineValues,
} from './offline-result-model';
import { offlineCycle, offlinePeople, offlineRaters, recordOfflineResult, type OfflineRater } from './offline-result-service';

interface Entry { person: OfflinePerson; values: OfflineValues; raterName: string }
interface Data { cycle: { cycleId: string; name: string }; entries: Entry[]; same: Entry[]; blank: number }
const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
const FIELDS = ['perf', 'pot', 'talent', 'rater', 'on', 'remark'] as const;
const group = <T>(rows: T[], key: (r: T) => string): Map<string, T[]> => {
  const out = new Map<string, T[]>();
  for (const r of rows) out.set(key(r), [...(out.get(key(r)) ?? []), r]);
  return out;
};
/** The writer's and the cycle's reasons are plain sentences: the import shows them as its own refusal. */
const plainly = async <T>(run: () => Promise<T>, before = '', after = ''): Promise<T> => {
  try { return await run(); } catch (error) {
    if (error instanceof Error && error.constructor === Error) throw new ImportRefusal(`${before}${error.message}${after}`);
    throw error;
  }
};
const replaces = (e: Entry, decisions: Record<string, string>): boolean => decisions[`result:${e.person.eid}`] === 'replace';
const label = (e: Entry): string[] => [e.person.eid, e.person.name];

registerImport<Data>({
  kind: 'offline_results',
  title: 'Offline results (Grade H)',
  columns: [
    { key: 'eid', label: 'Employee ID', required: true },
    { key: 'name', label: 'Name' },
    { key: 'perf', label: 'Performance band', required: true },
    { key: 'pot', label: 'Potential band', required: true },
    { key: 'talent', label: 'Talent status' },
    { key: 'rater', label: 'Rated by' },
    { key: 'on', label: 'Rating date' },
    { key: 'remark', label: 'Remark' },
  ],
  look: [
    { key: 'name', one: 'name that differs from OneHR’s', many: 'names that differ from OneHR’s', why: 'The Employee ID decides who the result is for. Check it is the right person.' },
    { key: 'already', one: 'person who already has an offline result', many: 'people who already have an offline result', why: 'You choose at the next step: keep the stored result, or replace it.' },
    { key: 'held', one: 'person held out by the confirmation cut-off', many: 'people held out by the confirmation cut-off',
      why: 'Once they have an offline result they stay off the list, even when their confirmation date is set later.' },
  ],
  checks: [
    'Each Employee ID is exactly as it is in OneHR, belongs to one active person at grade H, and appears once.',
    'Nobody in the file is on this cycle’s Grade H list, and their unit’s Grade H results are not released.',
    'The performance band is UA, BE, ME, AE or OU (or a rating of 1 to 5), and the potential band is Low, Mid or High.',
    'Talent status, when given, matches the two bands. Left blank, it is worked out.',
    'Rated by, when given, is the Employee ID of an active person. The rating date is a real date, not in the future.',
  ],

  async load({ tx, session }, rows) {
    const cycle = await plainly(() => offlineCycle(tx, session));
    const cell = (key: string) => [...new Set(rows.map((r) => (r.cells[key] ?? '').trim()).filter(Boolean))];
    const found = group(await offlinePeople(tx, session.tenantId, cycle.cycleId, { eids: cell('eid') }), (p) => p.eid);
    const raters = group<OfflineRater>(await offlineRaters(tx, session.tenantId, { eids: cell('rater') }), (r) => r.eid);
    const today = todayInKualaLumpur();
    const errors: RowError[] = [];
    const look: Record<'name' | 'already' | 'held', Finding[]> = { name: [], already: [], held: [] };
    const entries: Entry[] = [];
    const same: Entry[] = [];
    const seen = new Set<string>();
    const persons = new Map<string, string>();
    let blank = 0;
    for (const { row, cells } of rows) {
      const c = (key: string) => (cells[key] ?? '').trim();
      const eid = c('eid');
      const fail = (why: string) => errors.push({ row, eid, why });
      const empty = FIELDS.every((k) => !c(k));
      if (!eid) {
        if (empty && !c('name')) blank += 1; else fail('A row has no Employee ID.');
        continue;
      }
      if (seen.has(eid)) { fail('This Employee ID appears more than once in the file.'); continue; }
      seen.add(eid);
      const all = found.get(eid) ?? [];
      const here = all.filter((p) => !p.left);
      if (here.length > 1) { fail('More than one active person has this Employee ID.'); continue; }
      const person = here[0] ?? all[0];
      if (!person) { fail('Not in OneHR.'); continue; }
      const earlier = persons.get(person.personId);
      if (earlier) { fail(`This is the same person as ${earlier}, earlier in the file.`); continue; }
      persons.set(person.personId, eid);
      if (empty) { blank += 1; continue; }
      const on = c('on') ? confirmationDay(c('on')) : null;
      const rater = raters.get(c('rater')) ?? [];
      const why = offlinePersonRefusal(person, session.personId ?? null) ?? offlineBandRefusal(c('perf'), c('pot'), c('talent'))
        ?? (c('rater') && rater.length !== 1 ? 'Rated by isn’t an active person in OneHR.' : null)
        ?? (c('on') && !on ? `A rating date OneHR can’t read (${c('on').slice(0, 40)}).` : null)
        ?? offlineDayRefusal(on, today) ?? offlineRemarkRefusal(c('remark'));
      if (why) { fail(why); continue; }
      const entry: Entry = {
        person, raterName: rater[0]?.name ?? '-',
        values: { perf: offlinePerfBand(c('perf'))!, pot: offlinePotBand(c('pot'))!, raterId: rater[0]?.employmentId ?? null, on, remark: offlineRemark(c('remark')) },
      };
      if (c('name') && c('name').replace(/\s+/g, ' ').toLowerCase() !== person.name.trim().replace(/\s+/g, ' ').toLowerCase()) {
        look.name.push({ row, eid, detail: `${c('name')} in the file, ${person.name} in OneHR` });
      }
      if (person.held) look.held.push({ row, eid, detail: person.name });
      if (person.current && offlineSame(person.current, entry.values)) { same.push(entry); continue; }
      if (person.current) look.already.push({ row, eid, detail: `${person.name}: ${offlineWords(person.current)}` });
      entries.push(entry);
    }
    if (!errors.length && !entries.length && !same.length) errors.push({ row: null, eid: '', why: 'The file has no rows to import.' });
    return { errors, rows: rows.length, valid: entries.length + same.length + blank, look: { ...look }, data: { cycle, entries, same, blank } };
  },

  async classify(_run, { data }, decisions) {
    const fresh = data.entries.filter((e) => !e.person.current);
    const already = data.entries.filter((e) => e.person.current);
    const replacing = already.filter((e) => replaces(e, decisions));
    const kept = already.filter((e) => !replaces(e, decisions));
    const writes: PlannedWrite[] = [...fresh, ...replacing].map((e) => ({
      target: 'onehr_gradeh_offline_result', id: e.person.employmentId,
      before: e.person.current ? { ...e.person.current } : null,
      after: { eid: e.person.eid, cycleId: data.cycle.cycleId, cycle: data.cycle.name, seen: e.person.current?.id ?? null, ...e.values },
    }));
    return {
      tiles: [
        { n: fresh.length, label: 'New results' }, { n: replacing.length, label: 'Replaced' }, { n: kept.length, label: 'Left as stored' },
        { n: data.same.length, label: 'Same as stored' }, { n: data.blank, label: 'No result given' },
      ],
      sections: [
        {
          title: `New results for ${data.cycle.name}`, head: ['Employee ID', 'Name', 'Off the list because', 'Result', 'Rated by', 'Rating date'],
          rows: fresh.map((e) => [...label(e), e.person.held ? 'Held out by the confirmation cut-off' : 'Not on the Grade H list', offlineWords(e.values), e.raterName, e.values.on ?? '-']),
        },
        {
          title: 'What is stored', head: ['Employee ID', 'Name', 'What happens'],
          rows: [
            ...fresh.map((e) => [...label(e), `Stored: ${offlineWords(e.values)}`]),
            ...replacing.map((e) => [...label(e), `Replaced: ${offlineWords(e.person.current!)} → ${offlineWords(e.values)}`]),
            ...kept.map((e) => [...label(e), `Left as stored: ${offlineWords(e.person.current!)}`]),
            ...data.same.map((e) => [...label(e), 'No change: the same as stored']),
          ],
        },
      ],
      decide: already.length ? [{
        title: 'Already has an offline result', note: 'A replaced result stays in the record, marked replaced.',
        options: [['keep', 'Keep'], ['replace', 'Replace with the file’s']],
        items: already.map((e) => ({
          key: `result:${e.person.eid}`, short: e.person.name, default: 'keep',
          cells: [...label(e), offlineWords(e.person.current!), offlineWords(e.values), e.raterName, e.values.on ?? '-'],
        })),
      }] : [],
      writes,
    };
  },

  final({ tiles, sections, writes }) {
    const shown = sections[1]!;
    const replaced = writes.filter((w) => (w.after as { seen: string | null }).seen).length;
    const left = Number(tiles[2]!.n);
    const cycle = (writes[0]?.after as { cycle?: string } | undefined)?.cycle ?? 'this cycle';
    return {
      lede: writes.length ? 'These offline results will be stored. The people stay off the Grade H list.' : 'The file changes nothing.',
      tiles, head: shown.head, rows: shown.rows,
      confirm: `Store ${many(writes.length - replaced, 'offline result')} for ${cycle}, replace ${replaced}, leave ${left} as stored? A replaced result stays in the record.`,
    };
  },

  async apply({ tx, session }, { writes, tiles }) {
    if (!writes.length) return { summary: 'Nothing to store: the file changes nothing.', lines: [] };
    const cycle = await plainly(() => offlineCycle(tx, session), '', ' Nothing was applied.');
    const people = new Map((await offlinePeople(tx, session.tenantId, cycle.cycleId, { ids: writes.map((w) => w.id) })).map((p) => [p.employmentId, p]));
    const done = { added: 0, replaced: 0, same: 0 };
    for (const w of writes) {
      const v = w.after as unknown as OfflineValues & { eid: string; cycleId: string; seen: string | null };
      const person = people.get(w.id);
      if (!person || v.cycleId !== cycle.cycleId) throw new ImportRefusal(`${v.eid}: ${OFFLINE_CHANGED} Nothing was applied.`);
      if ((person.current?.id ?? null) !== v.seen) throw new ImportRefusal(`${v.eid}: their offline result changed since the file was checked. Nothing was applied.`);
      const result = await plainly(() => recordOfflineResult(tx, session, {
        cycleId: cycle.cycleId, person, how: 'import', reason: null, seen: v.seen,
        values: { perf: v.perf, pot: v.pot, raterId: v.raterId, on: v.on, remark: v.remark },
      }), `${v.eid}: `, ' Nothing was applied.');
      done[result] += 1;
    }
    const left = Number(tiles[2]!.n);
    return {
      summary: `${many(done.added, 'offline result')} stored for ${cycle.name}, ${done.replaced} replaced.`,
      lines: left ? [`${left} left as stored, as you answered.`] : [],
    };
  },

  downloads({ sections }, _decisions, what) {
    const shown = sections[what === 'final' ? 1 : 0]!;
    return { name: `offline-results-${what}`, header: shown.head, rows: shown.rows };
  },
});
