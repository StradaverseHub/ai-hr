/**
 * Grade H results: the list, its file and one person's bands. Who sees whom is the shared access rule's answer; the database gives an
 * admin other than the super admin released units only in the list and the file, and is the second door for one person.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { actorOf, appendEvent } from '../../../db/events';
import { onehrGradehPerson as T, onehrGradehSetting as S } from '../../../db/onehr-gradeh-schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import type { Access } from './access';
import { gradehSetting, gradehTalentLabel, type GradehDeemedSettings } from './gradeh-model';
import { buildGradehListWorkbook, LIST_ACK_WORDS, whereItIs, type GradehListRow, type GradehProgress } from './gradeh-list-xlsx';
import { filterRows, PERSON_NOT_FOUND, type GradehFilter, type GradehRow } from './gradeh-people-model';
import { offlineIds, offlinePeopleTx, offlineRow, onList, open, pastTx, rowOf, yearEnd } from './gradeh-people-service';
import { ackOf, filterResults, mytStamp, personLevels, resultRow, resultTotals, type GradehFacts, type GradehOfflineResultRow, type GradehResultFilter, type GradehResultRow } from './gradeh-results-model';
import { buildGradehResultsWorkbook, gradehResultsFileName } from './gradeh-results-xlsx';

type Item = 'gradeh.read' | 'gradeh.download';

async function factsTx(tx: Tx, cycleId: string, item: Item, employmentId: string | null): Promise<Map<string, GradehFacts>> {
  const rows = [...await tx.execute<{ employment_id: string; facts: GradehFacts }>(
    sql`SELECT employment_id, facts FROM app.onehr_gradeh_results(${cycleId}::uuid, ${item}, ${employmentId}::uuid)`)];
  return new Map(rows.map((r) => [r.employment_id, r.facts]));
}

async function deemedTx(tx: Tx, cycleId: string): Promise<GradehDeemedSettings> {
  const stored = new Map((await tx.select({ key: S.key, value: S.value }).from(S)).map((r) => [r.key, r.value]));
  return {
    gradeh_deemed_on: gradehSetting('gradeh_deemed_on', stored, cycleId),
    gradeh_deemed_mode: gradehSetting('gradeh_deemed_mode', stored, cycleId),
    gradeh_deemed_at: gradehSetting('gradeh_deemed_at', stored, cycleId),
    gradeh_deemed_days: gradehSetting('gradeh_deemed_days', stored, cycleId),
  };
}

const listOf = (rows: readonly GradehRow[], key: 'businessGroup' | 'company') =>
  [...new Set(rows.flatMap((r) => (r[key] ? [r[key]] : [])))].sort((x, y) => x.localeCompare(y));

const byUnit = (x: GradehRow, y: GradehRow) => (x.businessGroup ?? '').localeCompare(y.businessGroup ?? '') || (x.company ?? '').localeCompare(y.company ?? '')
  || x.name.localeCompare(y.name) || x.employeeNo.localeCompare(y.employeeNo);

/** Those rated on paper, for the file, the super admin's alone. A closed year holds the released ones only. */
async function offlineResultsTx(tx: Tx, a: Access, cycleId: string, released: ReadonlySet<string> | null): Promise<GradehOfflineResultRow[]> {
  return (await offlinePeopleTx(tx, cycleId)).flatMap((r) => {
    const id = r.employment_id, row = released && !released.has(id) ? null : offlineRow(a, id);
    if (!row) return [];
    const manager = a.link.managerOf(id), raterNo = r.rater ? a.link.person(r.rater)?.employeeNo : null;
    return [{ ...row, jobGrade: a.link.person(id)?.jobGrade ?? null, title: r.title, manager: manager ? { name: manager.name, employeeNo: manager.employeeNo } : null,
      final: { perf: r.perf, pot: r.pot }, talent: gradehTalentLabel(r.perf, r.pot), remark: r.remark,
      ratedBy: r.rater_name ? `${r.rater_name}${raterNo ? ` (${raterNo})` : ''}` : null, ratedOn: r.rated_on }];
  }).sort(byUnit);
}

/** The one read behind the page and the file: rows, totals and what may be picked. A pick the list doesn't offer is dropped. */
export async function resultsTx(tx: Tx, a: Access, item: Item, want: GradehResultFilter, now = new Date()) {
  const running = await yearEnd(tx), past = running ? null : await pastTx(tx, a);
  const cycle = running ? { id: running.cycleId, name: running.name } : past?.cycle ?? null;
  if (!cycle) return { cycle, past: false, filter: {}, rows: [], offline: [] as GradehOfflineResultRow[], totals: resultTotals([]), groups: [], companies: [] };
  const facts = await factsTx(tx, cycle.id, item, null), deemed = await deemedTx(tx, cycle.id);
  const stored = await tx.select().from(T).where(eq(T.cycleId, cycle.id));
  const paper = await offlineResultsTx(tx, a, cycle.id, past ? new Set(past.people.flatMap((p) => (p.row.route ? [] : [p.row.employmentId]))) : null);
  const onPaper = new Set(paper.map((r) => r.employmentId));
  const all = stored.filter((r) => !onPaper.has(r.employmentId)).flatMap((r) => {
    const f = facts.get(r.employmentId), row = f ? rowOf(a, r, item) : null;
    if (!f || !row) return [];
    const manager = a.link.managerOf(r.employmentId);
    const appraiser = r.appraiserEmploymentId ? a.link.person(r.appraiserEmploymentId) : manager;
    return [resultRow({ ...row, jobGrade: a.link.person(r.employmentId)?.jobGrade ?? null,
      manager: manager ? { name: manager.name, employeeNo: manager.employeeNo } : null, appraiserNo: appraiser?.employeeNo ?? null }, f, deemed, now)];
  }).sort(byUnit);
  const everyone = [...all, ...paper], groups = listOf(everyone, 'businessGroup');
  const group = groups.find((g) => g === want.group), companies = listOf(filterResults(everyone, { group }), 'company');
  const filter: GradehResultFilter = { group, company: companies.find((c) => c === want.company) };
  const rows = filterResults(all, filter);
  return { cycle, past: !running, filter, rows, offline: filterResults(paper, filter), totals: resultTotals(rows), groups, companies };
}

export async function gradehResults(ctx: SessionContext, want: GradehResultFilter = {}) {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    if (!a.admin('gradeh.read')) throw new Error('Not found.');
    return { ...await resultsTx(tx, a, 'gradeh.read', want), isSuper: a.isSuper, canDownload: a.admin('gradeh.download') };
  });
}

/** One person's bands on the running year-end, released or not. */
export async function gradehPersonLevels(ctx: SessionContext, employmentId: string) {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx), cycle = await yearEnd(tx);
    if (!cycle) throw new Error(PERSON_NOT_FOUND);
    const [stored] = await tx.select().from(T).where(and(eq(T.cycleId, cycle.cycleId), eq(T.employmentId, employmentId)));
    if (!stored || !rowOf(a, stored)) throw new Error(PERSON_NOT_FOUND);
    const f = (await factsTx(tx, cycle.cycleId, 'gradeh.read', employmentId)).get(employmentId);
    return f ? personLevels(f) : null;
  });
}

/** The file: the page's own read under the download item, one audit line for each. */
export async function downloadGradehResults(ctx: SessionContext, want: GradehResultFilter = {}, now = new Date()) {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    if (!a.admin('gradeh.download')) throw new Error('Not found.');
    const v = await resultsTx(tx, a, 'gradeh.download', want, now);
    if (!v.cycle) throw new Error('Not found.');
    const file = { cycle: v.cycle.name, isSuper: a.isSuper, filter: v.filter, rows: v.rows, offline: v.offline, people: v.totals.people + v.offline.length, generatedAt: now };
    const fileName = gradehResultsFileName(file);
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: v.cycle.id, eventType: 'onehr.gradeh_results_downloaded', actor: actorOf(ctx),
      payload: { cycleId: v.cycle.id, fileName, rows: file.people },
    });
    return { fileName, body: buildGradehResultsWorkbook(file) };
  });
}

/** The people list as a file: the page's own rows and filters under the read item, as OneHR has it. Running year-end only. */
export async function downloadGradehList(ctx: SessionContext, want: GradehFilter = {}, now = new Date()) {
  return withPerformanceTenant(ctx, async (tx) => {
    const a = await open(tx, ctx);
    if (!a.admin('gradeh.read')) throw new Error('Not found.');
    const cycle = await yearEnd(tx);
    if (!cycle) throw new Error('Not found.');
    const facts = new Map([...await tx.execute<{ employment_id: string; facts: GradehProgress }>(
      sql`SELECT employment_id, facts FROM app.onehr_gradeh_list_progress(${cycle.cycleId}::uuid)`)].map((r) => [r.employment_id, r.facts]));
    // Those rated on paper are not in this file, as in OneHR: their rows are in the results file.
    const onPaper = await offlineIds(tx, cycle.cycleId);
    const stored = (await tx.select().from(T).where(onList(cycle.cycleId))).filter((r) => !onPaper.has(r.employmentId));
    const deemed = await deemedTx(tx, cycle.cycleId);
    const rows = stored.flatMap((r): GradehListRow[] => {
      const f = facts.get(r.employmentId), row = f ? rowOf(a, r) : null;
      if (!f || !row) return [];
      const [first, second] = f.hods, ack = ackOf(f, deemed, now);
      return [{
        ...row, appraiserWords: f.appraiser || 'Needs an appraiser',
        hodWords: first ? first.who : 'No HOD (BU CEO covers)', hod2Words: second ? second.who : '', share: second ? first!.share : null,
        buCeoWords: f.buCeo || 'No BU CEO seated', where: whereItIs(r.route, f),
        ackWords: ack ? `${LIST_ACK_WORDS[ack.state]}${ack.on ? ` · ${ack.on}` : ''}` : '',
        signIn: f.hasEmail ? 'Yes' : 'No work email',
      }];
    });
    // The page's own filters and order. Offline is no filter here, as in OneHR: the file is the whole list then.
    const picked = filterRows(rows, { ...want, route: want.route === 'offline' ? undefined : want.route }) as GradehListRow[];
    const fileName = `AI+OneHR_${a.isSuper ? 'AllBGs_AllBUs' : 'MyScope'}_GradeH_People_${mytStamp(now)!.slice(0, 10)}.xlsx`;
    await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'onehr', aggregateId: cycle.cycleId, eventType: 'onehr.gradeh_list_downloaded', actor: actorOf(ctx),
      payload: { cycleId: cycle.cycleId, fileName, rows: picked.length },
    });
    return { fileName, body: await buildGradehListWorkbook({ cycle: cycle.name, isSuper: a.isSuper, filter: want, rows: picked, at: now }) };
  });
}
