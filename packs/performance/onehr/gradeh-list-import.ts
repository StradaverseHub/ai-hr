/**
 * Import of the Grade H people list. Adding goes through the same writer as Add a person (addGradehPersonTx). Someone already
 * listed changes only where the super admin answers so. A missing email is normal for an operator: no email is read here.
 * A person the confirmation cut-off holds out is listed and held. Nothing is emailed.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { appendEvent, actorOf } from '../../../db/events';
import type { SessionContext, Tx } from '../../../db/client';
import { onehrGradehPerson as P, onehrGradehKpiLine as KL } from '../../../db/onehr-gradeh-schema';
import { employment } from '../../../db/schema';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { syncGradehCutoff } from './gradeh-confirm-service';
import { heldByCutoff, isGradeH, type GradehRoute } from './gradeh-people-model';
import { setTx as setHodsTx } from './gradeh-hods-service';
import { guarded } from './leader-seat-service';
import { addGradehPersonTx, offlineIds, open, yearEnd } from './gradeh-people-service';
import { ImportRefusal, registerImport, type Finding, type PlannedWrite, type RowError } from './imports-model';
import { policySchema } from './model';
import { offlinePeople, offlineRaters } from './offline-result-service';

const ROUTES: Record<GradehRoute, readonly string[]> = {
  A: ['kpi', 'a', 'route a', 'kpi route', 'kpi form', 'kpis'],
  B: ['line manager', 'lm', 'b', 'route b', 'line manager route', 'manager', 'standard form'],
};
const WORD: Record<GradehRoute, string> = { A: 'KPI', B: 'Line manager' };
/** `split` is the first HOD's share, held only beside a second HOD. */
interface Stored { route: GradehRoute; appraiserId: string | null; hodId: string | null; hod2Id: string | null; split: number | null }
interface Entry {
  eid: string; name: string; employmentId: string; next: Stored; was: Stored | null;
  appraiser: string; hod: string; wasAppraiser: string; wasHod: string; hod2: string; wasHod2: string; started: boolean; held: boolean;
}
interface Data { cycle: { cycleId: string; name: string }; entries: Entry[]; skipped: string[]; blank: number }
type Look = 'cutoff' | 'no_appraiser' | 'company' | 'no_lines' | 'has_lines' | 'hod2_norole' | 'hod2_bg';

/** Who of these holds a BU CEO or BG CEO seat today, under any of their employments: they have no Grade H HOD role. */
const seatHolders = async (tx: Tx, ids: string[]): Promise<Set<string>> => new Set(!ids.length ? [] : [...await tx.execute<{ id: string }>(sql`
  SELECT e.id::text AS id FROM employment e WHERE e.id::text IN ${ids} AND EXISTS (SELECT 1 FROM employment j
    JOIN performance_leader_seat s ON s.tenant_id = j.tenant_id AND s.holder_employment_id = j.id
    WHERE j.tenant_id = e.tenant_id AND j.person_id = e.person_id AND s.seat_type::text IN ('bu_ceo', 'bg_ceo') AND s.ended_at IS NULL
      AND s.valid_from <= ${todayInKualaLumpur()}::date AND (s.valid_to IS NULL OR s.valid_to > ${todayInKualaLumpur()}::date))`)].map((r) => r.id));

/** The person's HODs as stored now, in the shape the second HOD's writer checks the page against. */
const hodsNow = async (tx: Tx, cycleId: string, employmentId: string) => [...await tx.execute<{ hod: string | null; hod2: string | null; split: number | null }>(sql`
  SELECT COALESCE(p.hod_employment_id, (SELECT h.hod_employment_id FROM performance_hod_assignment h
      WHERE h.subject_employment_id = p.employment_id AND h.valid_from <= ${todayInKualaLumpur()}::date
        AND (h.valid_to IS NULL OR h.valid_to > ${todayInKualaLumpur()}::date) ORDER BY h.valid_from DESC LIMIT 1))::text AS hod,
    p.hod2_employment_id::text AS hod2, p.hod_split::integer AS split
  FROM onehr_gradeh_person p WHERE p.cycle_id = ${cycleId}::uuid AND p.employment_id = ${employmentId}::uuid`)][0]!;

/** The year-end cycle Grade H runs on now, or the refusal. */
export const gradehCycle = async (tx: Tx) => {
  const cycle = await yearEnd(tx);
  if (!cycle) throw new ImportRefusal('There’s no active Year-End cycle to load Grade H Appraisal people into.');
  const policy = policySchema.parse(cycle.policy);
  if (!policy.modules.gradeh) throw new ImportRefusal('Grade H Appraisal is not running on the active cycle.');
  return { ...cycle, cutoff: policy.confirmCutoff ?? null };
};
export const gradehImportCycle = async (tx: Tx, ctx: SessionContext) => {
  const a = await open(tx, ctx);
  if (!a.isSuper) throw new ImportRefusal('Only the super admin imports Grade H lists.');
  const { cutoff, ...cycle } = await gradehCycle(tx);
  return { a, cycle, cutoff };
};
/** Who has started: a KPI figure, a rating or a saved appraisal. */
export const gradehStarted = async (tx: Tx, cycleId: string): Promise<Set<string>> => new Set((await tx.execute<{ id: string }>(sql`
  SELECT employment_id AS id FROM onehr_gradeh_kpi_entry WHERE cycle_id = ${cycleId} AND (staff_pct IS NOT NULL OR lm_pct IS NOT NULL OR lm_rating IS NOT NULL)
  UNION SELECT employment_id FROM onehr_gradeh_rating WHERE cycle_id = ${cycleId}
  UNION SELECT employment_id FROM onehr_gradeh_record WHERE cycle_id = ${cycleId}`)).map((r) => r.id));

const same = (x: Stored, y: Stored) => x.route === y.route && x.appraiserId === y.appraiserId && x.hodId === y.hodId && x.hod2Id === y.hod2Id && x.split === y.split;
const ASKS = [['route', 'route'], ['appr', 'appraiserId'], ['hod', 'hodId'], ['hod2', 'hod2Id']] as const;
const LABEL = { route: 'Route', appr: 'Appraiser', hod: 'HOD', hod2: 'Second HOD' } as const;
/** The questions a listed person needs: a route change once they have started, or a different appraiser, HOD or second HOD. */
const asks = (e: Entry) => ASKS.filter(([k, f]) => e.was && e.was[f] !== e.next[f] && (k === 'route' ? e.started : e.was[f] !== null));
const ending = (e: Entry, decisions: Record<string, string>): Stored => {
  const out = { ...e.next };
  for (const [k, f] of asks(e)) if (decisions[`${k}:${e.eid}`] !== 'file') Object.assign(out, { [f]: e.was![f] }, k === 'hod2' ? { split: e.was!.split } : {});
  // A second HOD who is now the HOD stops being second, as the list's writer does.
  if (out.hod2Id && out.hod2Id === out.hodId && out.hod2Id === e.was?.hod2Id) Object.assign(out, { hod2Id: null, split: null });
  return out;
};
const hod2Words = (name: string, s: Stored): string => (s.hod2Id ? `${name}, ${s.split ?? 50} : ${100 - (s.split ?? 50)}` : '-');
const words = (e: Entry, s: Stored): string => `${WORD[s.route]} route, appraiser ${s.appraiserId === e.next.appraiserId ? e.appraiser : e.wasAppraiser}, HOD ${s.hodId === e.next.hodId ? e.hod : e.wasHod}`
  + (s.hod2Id ? `, second HOD ${hod2Words(s.hod2Id === e.next.hod2Id ? e.hod2 : e.wasHod2, s)}` : e.was?.hod2Id ? ', no second HOD' : '');
/** A question of this row that has no keep or use-file answer yet. */
const waiting = (e: Entry, decisions: Record<string, string>) => asks(e).filter(([k]) => !['keep', 'file'].includes(decisions[`${k}:${e.eid}`] ?? ''));
const says = (e: Entry, decisions: Record<string, string>): string => {
  if (waiting(e, decisions).length) return `Waiting for your answer: ${waiting(e, decisions).map(([k]) => LABEL[k]).join(', ')}`;
  const s = ending(e, decisions);
  if (!e.was) return `Added: ${words(e, s)}${e.held ? '; held out by the cut-off' : ''}`;
  return same(e.was, s) ? 'No change' : `Changed: ${words(e, s)}`;
};

registerImport<Data>({
  kind: 'gradeh_list',
  title: 'Grade H people',
  columns: [
    { key: 'eid', label: 'Employee ID', required: true },
    { key: 'name', label: 'Name' },
    { key: 'route', label: 'Route', required: true },
    { key: 'appraiser', label: 'Appraiser Employee ID' },
    { key: 'hod', label: 'HOD Employee ID' },
    { key: 'company', label: 'Company' },
    { key: 'private', label: 'Private company' },
    { key: 'kind', label: 'Type of assessment' },
    { key: 'hod2', label: 'Second HOD Employee ID' },
    { key: 'split', label: 'HOD split' },
  ],
  look: [
    { key: 'cutoff', one: 'person is held out by the confirmation cut-off', many: 'people are held out by the confirmation cut-off',
      why: 'They go on the list but take no part until their confirmation date is set on or before the cut-off.' },
    { key: 'no_appraiser', one: 'person has no appraiser', many: 'people have no appraiser', why: 'Nobody can appraise them until an appraiser or line manager is set.' },
    { key: 'company', one: 'company differs from OneHR’s', many: 'companies differ from OneHR’s', why: 'The company comes from OneHR; the file’s is only checked against it.' },
    { key: 'no_lines', one: 'KPI-route person has no KPI lines yet', many: 'KPI-route people have no KPI lines yet', why: 'Import their KPI lines next, or they can’t enter achievement.' },
    { key: 'has_lines', one: 'Line-manager-route person has KPI lines', many: 'Line-manager-route people have KPI lines', why: 'The lines stay but go unused on that route.' },
    { key: 'hod2_norole', one: 'second HOD holds a BU CEO or BG CEO seat', many: 'second HODs hold a BU CEO or BG CEO seat',
      why: 'A BU CEO or BG CEO holds no Grade H HOD role: the HOD takes 100% of the person.' },
    { key: 'hod2_bg', one: 'second HOD is in a different business group', many: 'second HODs are in a different business group',
      why: 'I’ve looked at these: a second Grade H HOD from another business group is allowed, so it goes on as the file says.' },
  ],
  checks: [
    'Each Employee ID is one active person at grade H, and appears once. An email is not needed.',
    'Route is KPI or Line manager.',
    'Appraiser and HOD, when given, are active people and not the person. Blank means their line manager and HOD in OneHR.',
    'Nobody has an offline result for this cycle.',
    'Second HOD employee ID and HOD split %: only when two HODs share the person. The split is the first HOD’s share, 10 to 90 in steps of 10; blank with a second HOD means 50.',
  ],

  async load({ tx, session }, rows) {
    const { a, cycle, cutoff } = await gradehImportCycle(tx, session);
    const cell = (...keys: string[]) => [...new Set(rows.flatMap((r) => keys.map((k) => (r.cells[k] ?? '').trim())).filter(Boolean))];
    const found = await offlinePeople(tx, session.tenantId, cycle.cycleId, { eids: cell('eid') });
    const others = await offlineRaters(tx, session.tenantId, { eids: cell('appraiser', 'hod', 'hod2') });
    const stored = new Map((await tx.select().from(P).where(eq(P.cycleId, cycle.cycleId))).map((r) => [r.employmentId, r]));
    const lined = new Set((await tx.select({ id: KL.employmentId }).from(KL).where(eq(KL.cycleId, cycle.cycleId))).map((r) => r.id));
    const offline = await offlineIds(tx, cycle.cycleId);
    const started = await gradehStarted(tx, cycle.cycleId);
    const ids = found.map((f) => f.employmentId);
    const confirmed = new Map(ids.length ? (await tx.select({ id: employment.id, on: employment.confirmationDate }).from(employment).where(inArray(employment.id, ids))).map((r) => [r.id, r.on]) : []);
    const nameOf = (id: string | null, fallback: string) => (id ? a.link.person(id)?.name ?? '-' : fallback);
    const errors: RowError[] = [];
    const look: Record<Look, Finding[]> = { cutoff: [], no_appraiser: [], company: [], no_lines: [], has_lines: [], hod2_norole: [], hod2_bg: [] };
    const seats = await seatHolders(tx, others.map((o) => o.employmentId));
    const entries: Entry[] = [];
    const skipped: string[] = [];
    const seen = new Set<string>();
    let blank = 0;
    for (const { row, cells } of rows) {
      const c = (key: string) => (cells[key] ?? '').trim();
      const eid = c('eid');
      const fail = (why: string) => errors.push({ row, eid, why });
      const given = ['route', 'appraiser', 'hod', 'company', 'private', 'kind', 'hod2', 'split'].some((k) => c(k));
      if (!eid) { if (given) fail('A row has no Employee ID.'); else blank += 1; continue; }
      if (!given) { blank += 1; continue; }
      if (['yes', 'y', 'true', '1', 'private'].includes(c('private').toLowerCase()) || c('kind').toUpperCase() === 'OFFLINE') { skipped.push(eid); continue; }
      if (seen.has(eid)) { fail('This Employee ID appears more than once in the file.'); continue; }
      seen.add(eid);
      const here = found.filter((f) => f.eid === eid && !f.left);
      const person = here[0];
      if (here.length > 1) { fail('More than one active person has this Employee ID.'); continue; }
      if (!person) { fail(found.some((f) => f.eid === eid) ? 'Has left, so isn’t on the list.' : 'Not in OneHR.'); continue; }
      if (!isGradeH(person.grade)) { fail(`Isn’t Grade H in OneHR (their grade is ${person.grade || 'empty'}).`); continue; }
      if (offline.has(person.employmentId)) { fail('Already has an offline result for this cycle, so stays off the list.'); continue; }
      const route = (['A', 'B'] as const).find((k) => ROUTES[k].includes(c('route').toLowerCase().replace(/\s+/g, ' ')));
      if (!route) { fail(`Route must be KPI or Line manager${c('route') ? `, not “${c('route').slice(0, 30)}”` : ''}.`); continue; }
      const pick = (key: 'appraiser' | 'hod', label: string): string | null | undefined => {
        if (!c(key)) return null;
        const hit = others.filter((o) => o.eid === c(key));
        if (hit.length !== 1) { fail(`The ${label} ${c(key)} isn’t a current person in OneHR.`); return undefined; }
        if (hit[0]!.employmentId === person.employmentId) { fail(`Can’t be their own ${label}.`); return undefined; }
        return hit[0]!.employmentId;
      };
      const appraiserId = pick('appraiser', 'appraiser');
      if (appraiserId === undefined) continue;
      const hodId = pick('hod', 'HOD');
      if (hodId === undefined) continue;
      const was = stored.get(person.employmentId);
      const before: Stored | null = was ? { route: was.route, appraiserId: was.appraiserEmploymentId, hodId: was.hodEmploymentId,
        hod2Id: was.hod2EmploymentId, split: was.hodSplit } : null;
      let split: number | null = null;
      if (c('split')) {
        split = /^\d{2}\s*%?$/.test(c('split')) ? Number.parseInt(c('split'), 10) : null;
        if (split === null || split < 10 || split > 90 || split % 10) {
          fail(`The HOD split must be the first HOD’s share, 10 to 90 in steps of 10 (“${c('split').slice(0, 30)}”).`); continue;
        }
      }
      // A file without the second HOD column never touches the one set; with it, a blank cell takes it away.
      const has2 = 'hod2' in cells;
      let hod2Id = has2 ? null : before?.hod2Id ?? null;
      if (c('hod2')) {
        const hit = others.filter((o) => o.eid === c('hod2'));
        if (hit.length !== 1) { fail(`The second HOD ${c('hod2')} isn’t a current employee in OneHR.`); continue; }
        hod2Id = hit[0]!.employmentId;
        if (hod2Id === person.employmentId) { fail('Can’t be their own second HOD.'); continue; }
        if (hod2Id === (hodId ?? before?.hodId ?? a.link.hodOf(person.employmentId)?.employmentId)) { fail(`The second HOD ${c('hod2')} is the same person as the HOD.`); continue; }
      }
      if (split !== null && !hod2Id) { fail('A HOD split needs a second HOD (the cell is blank).'); continue; }
      // A blank in the file never wipes an appraiser or HOD set earlier.
      const next: Stored = { route, appraiserId: appraiserId ?? before?.appraiserId ?? null, hodId: hodId ?? before?.hodId ?? null,
        hod2Id, split: !hod2Id ? null : split ?? (has2 ? 50 : before?.split ?? 50) };
      const manager = a.link.managerOf(person.employmentId)?.name;
      const hod = a.link.hodOf(person.employmentId)?.name;
      const held = !was?.cutOverride && heldByCutoff(confirmed.get(person.employmentId) ?? null, cutoff);
      const e: Entry = {
        eid, name: person.name, employmentId: person.employmentId, next, was: before, held, started: started.has(person.employmentId),
        appraiser: nameOf(next.appraiserId, manager ? `line manager (${manager})` : 'none'), hod: next.hodId === person.employmentId ? 'none' : nameOf(next.hodId, hod ? `OneHR HOD (${hod})` : 'none'),
        wasAppraiser: nameOf(before?.appraiserId ?? null, 'line manager'), wasHod: before?.hodId === person.employmentId ? 'none' : nameOf(before?.hodId ?? null, 'OneHR HOD'),
        hod2: nameOf(next.hod2Id, '-'), wasHod2: nameOf(before?.hod2Id ?? null, '-'),
      };
      entries.push(e);
      const note = (k: Look, detail: string) => look[k].push({ row, eid, detail });
      if (held) note('cutoff', person.name);
      if (!next.appraiserId && !manager) note('no_appraiser', person.name);
      const company = a.link.person(person.employmentId)?.company ?? '';
      if (c('hod2')) {
        const second = a.link.person(next.hod2Id!);
        const mine = a.link.person(person.employmentId)?.businessGroup ?? '';
        if (seats.has(next.hod2Id!)) note('hod2_norole', `The second HOD ${c('hod2')} holds a BU CEO or BG CEO seat, so has no Grade H HOD role: the HOD takes 100%`);
        if (second?.businessGroup && second.businessGroup !== mine) note('hod2_bg', `The second HOD ${c('hod2')} is in ${second.businessGroup}, the person is in ${mine || 'none'}`);
      }
      if (c('company') && c('company').toUpperCase() !== company.toUpperCase()) note('company', `The file says ${c('company')}, OneHR says ${company || 'no company'}`);
      if (route === 'A' && !lined.has(person.employmentId)) note('no_lines', person.name);
      if (route === 'B' && lined.has(person.employmentId)) note('has_lines', person.name);
    }
    if (!errors.length && !entries.length && !skipped.length) errors.push({ row: null, eid: '', why: 'The file has no rows to import.' });
    return { errors, rows: rows.length, valid: entries.length + skipped.length + blank, look, data: { cycle, entries, skipped, blank } };
  },

  async classify(_run, { data }, decisions) {
    const held = data.entries.filter((e) => waiting(e, decisions).length);
    // A row waiting for an answer is planned for nothing until it has one.
    const changed = data.entries.filter((e) => e.was && !held.includes(e) && !same(e.was, ending(e, decisions)));
    const added = data.entries.filter((e) => !e.was);
    const writes: PlannedWrite[] = [...added, ...changed].map((e) => ({
      target: 'onehr_gradeh_person', id: e.employmentId, before: e.was ? { ...e.was } : null,
      after: { eid: e.eid, cycleId: data.cycle.cycleId, ...ending(e, decisions) },
    }));
    const decide = ASKS.map(([k]) => {
      const items = data.entries.filter((e) => asks(e).some(([q]) => q === k));
      const shown = (e: Entry, s: Stored, file: boolean) => (k === 'route' ? WORD[s.route] : k === 'appr' ? (file ? e.appraiser : e.wasAppraiser)
        : k === 'hod' ? (file ? e.hod : e.wasHod) : hod2Words(file ? e.hod2 : e.wasHod2, s));
      return {
        title: `${LABEL[k]} differs from what is set`, options: [['keep', 'Keep'], ['file', 'Use the file’s']] as [string, string][],
        items: items.map((e) => ({ key: `${k}:${e.eid}`, short: e.name, cells: [e.eid, e.name, shown(e, e.was!, false), shown(e, e.next, true)] })),
      };
    }).filter((g) => g.items.length);
    return {
      tiles: [
        { n: added.length, label: 'To add' }, { n: changed.length, label: 'Changed' }, { n: data.entries.length - added.length - changed.length - held.length, label: 'No change' },
        ...(held.length ? [{ n: held.length, label: 'Waiting for your answer' }] : []),
        { n: data.skipped.length, label: 'Private company, skipped' }, { n: data.blank, label: 'Blank rows' },
      ],
      sections: [{
        title: `The ${data.cycle.name} Grade H list`, head: ['Employee ID', 'Name', 'What happens'],
        rows: [...data.entries.map((e) => [e.eid, e.name, says(e, decisions)]), ...data.skipped.map((eid) => [eid, '', 'Skipped: private company'])],
      }],
      decide, writes,
    };
  },

  final({ tiles, sections, writes }) {
    const shown = sections[0]!;
    const added = writes.filter((w) => !w.before).length;
    return {
      lede: writes.length ? 'These changes go on the Grade H list.' : 'The file changes nothing.',
      tiles, head: shown.head, rows: shown.rows,
      confirm: `Add ${added} and change ${writes.length - added} on ${shown.title.replace(/^The /, 'the ')}?`,
    };
  },

  async apply({ tx, session }, { writes }) {
    if (!writes.length) return { summary: 'Nothing to change: the file changes nothing.', lines: [] };
    const { a, cycle } = await gradehImportCycle(tx, session);
    const stored = new Map((await tx.select().from(P).where(and(eq(P.cycleId, cycle.cycleId), inArray(P.employmentId, writes.map((w) => w.id))))).map((r) => [r.employmentId, r]));
    let added = 0;
    let changed = 0;
    for (const w of writes) {
      const v = w.after as unknown as Stored & { eid: string; cycleId: string };
      const was = w.before as unknown as Stored | null;
      const now = stored.get(w.id);
      const stale = v.cycleId !== cycle.cycleId || (was ? !now || !same(was, { route: now.route, appraiserId: now.appraiserEmploymentId, hodId: now.hodEmploymentId,
        hod2Id: now.hod2EmploymentId, split: now.hodSplit }) : !!now);
      if (stale) throw new ImportRefusal(`${v.eid}: their Grade H row changed since the file was checked. Nothing was applied.`);
      try {
        if (was) {
          await tx.execute(sql`SELECT app.onehr_gradeh_list_set(${cycle.cycleId}::uuid, ${w.id}::uuid, ${v.route}, ${v.appraiserId}::uuid, ${v.hodId}::uuid)`);
          await appendEvent(tx, {
            tenantId: session.tenantId, aggregateType: 'onehr', aggregateId: now!.id, eventType: 'onehr.gradeh_person_changed', actor: actorOf(session),
            payload: { cycleId: cycle.cycleId, employmentId: w.id, before: was,
              after: { route: v.route, appraiserId: v.appraiserId, hodId: v.hodId, hod2Id: v.hod2Id, split: v.split } },
          });
          changed += 1;
        } else {
          await addGradehPersonTx(tx, session, a, { cycleId: cycle.cycleId, employmentId: w.id, route: v.route, bringIn: false, reason: 'Grade H list import' },
            { appraiserId: v.appraiserId, hodId: v.hodId, holdByCutoff: true });
          added += 1;
        }
        // The second HOD and the split go through their own writer, with its refusals.
        const cur = await hodsNow(tx, cycle.cycleId, w.id);
        if (v.hod2Id !== cur.hod2 || v.split !== cur.split) {
          await guarded(() => setHodsTx(tx, session, a, { cycleId: cycle.cycleId, employmentId: w.id, hodId: null,
            hod2Id: v.hod2Id === cur.hod2 ? null : v.hod2Id, split: v.split, clearSecond: !v.hod2Id, seen: cur }));
        }
      } catch (error) {
        if (error instanceof Error && error.constructor === Error) throw new ImportRefusal(`${v.eid}: ${error.message} Nothing was applied.`);
        throw error;
      }
    }
    const { held } = await syncGradehCutoff(tx, session, session.userId!, writes.map((w) => w.id));
    return {
      summary: `${added} added and ${changed} changed on the ${cycle.name} Grade H list.`,
      lines: held.length ? [`${held.length} held out by the confirmation cut-off: kept in the record until confirmed on or before it.`] : [],
    };
  },

  downloads({ sections }, _decisions, what) {
    const shown = sections[0]!;
    return { name: `grade-h-list-${what}`, header: shown.head, rows: shown.rows };
  },
});
