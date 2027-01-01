/** The Grade H results workbook: the page's rows, every column, and a sheet that says what it is. */
import * as XLSX from 'xlsx';
import { ROUTE_LABEL, routeWords } from './gradeh-people-model';
import { ACK_LABEL, mytStamp, type GradehOfflineResultRow, type GradehResultFilter, type GradehResultRow } from './gradeh-results-model';
import { ratingRecordCell } from './rating-record-model';

type Cell = string | number | null;
/** Columns with nothing kept behind them yet stay, blank, so the file keeps its shape. */
const COLUMNS: [string, (r: GradehResultRow) => Cell][] = [
  ['Business group', (r) => r.businessGroup], ['Business unit', (r) => r.company], ['Employee name', (r) => r.name], ['Employee ID', (r) => r.employeeNo],
  ['Job grade', (r) => r.jobGrade], ['Job title', (r) => r.title], ['Department', (r) => r.department],
  ['Line manager', (r) => r.manager?.name ?? null], ['Line manager employee ID', (r) => r.manager?.employeeNo ?? null],
  ['Route', (r) => ROUTE_LABEL[r.route]],
  ['Appraiser', (r) => (r.appraiser ? `${r.appraiser}${r.appraiserNo ? ` (${r.appraiserNo})` : ''}` : null)], ['Source', () => 'Line manager'],
  ['Line manager performance rating', (r) => r.perfRating], ['Line manager performance band', (r) => r.lm.perf], ['Confirmation score', () => null],
  ['Line manager potential score', (r) => r.potScore], ['Line manager potential band', (r) => r.lm.pot],
  ['HOD performance band', (r) => r.hodBand.perf], ['HOD potential band', (r) => r.hodBand.pot],
  ['BU CEO performance band', (r) => r.bu.perf], ['BU CEO potential band', (r) => r.bu.pot],
  ['Final performance band', (r) => r.final.perf], ['Final potential band', (r) => r.final.pot], ['Talent label', (r) => r.talent],
  ['Line manager comments', (r) => r.comments], ['Moves and remarks', (r) => r.moves], ["HOD's note for the department", () => null],
  ['Acknowledgement', (r) => (r.ack ? ACK_LABEL[r.ack.state] : null)], ['Acknowledgement date', (r) => r.ack?.on ?? null], ['Disagrees', () => null],
  ['Promotion nomination', (r) => r.promo], ['Promotion reason', (r) => r.promoReason],
  ['Unit signed off by the BU CEO (MYT)', (r) => r.signed], ['Released (MYT)', (r) => r.released],
  ['Participation', () => 'Taking part'], ['Rated by', () => null], ['Rating date', () => null],
];

/** What a row rated on paper fills; every other column stays blank. */
const OFFLINE: Record<string, (r: GradehOfflineResultRow) => Cell> = {
  'Business group': (r) => r.businessGroup, 'Business unit': (r) => r.company, 'Employee name': (r) => r.name, 'Employee ID': (r) => r.employeeNo,
  'Job grade': (r) => r.jobGrade, 'Job title': (r) => r.title, Department: (r) => r.department,
  'Line manager': (r) => r.manager?.name ?? null, 'Line manager employee ID': (r) => r.manager?.employeeNo ?? null,
  Route: (r) => routeWords(r.route), Appraiser: () => 'Not needed', Source: () => 'Offline result (rated outside OneHR)',
  'Final performance band': (r) => r.final.perf, 'Final potential band': (r) => r.final.pot, 'Talent label': (r) => r.talent,
  'Moves and remarks': (r) => (r.remark ? `Offline remark: ${r.remark}` : null), Participation: () => 'Offline rating',
  'Rated by': (r) => r.ratedBy, 'Rating date': (r) => r.ratedOn,
};

export interface GradehResultsFile {
  cycle: string; isSuper: boolean; filter: GradehResultFilter; rows: readonly GradehResultRow[]; offline: readonly GradehOfflineResultRow[]; people: number; generatedAt: Date;
}
const only = (values: (string | null)[]) => (new Set(values).size === 1 ? values[0] ?? null : null);

export function gradehResultsFileName(f: GradehResultsFile): string {
  const part = (v: string | null | undefined, all: string) => (v ?? '').normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '') || all;
  const group = f.filter.group ?? only([...f.rows, ...f.offline].map((r) => r.businessGroup));
  return `AI+OneHR_${part(group, 'AllBGs')}_${part(f.filter.company, 'AllBUs')}_GradeH_Results_${mytStamp(f.generatedAt)!.slice(0, 10)}.xlsx`;
}

export function buildGradehResultsWorkbook(f: GradehResultsFile): Buffer {
  const book = XLSX.utils.book_new(), sheet = (rows: Cell[][]) => XLSX.utils.aoa_to_sheet(rows.map((r) => r.map(ratingRecordCell)));
  XLSX.utils.book_append_sheet(book, sheet([COLUMNS.map(([head]) => head), ...f.rows.map((r) => COLUMNS.map(([, value]) => value(r))),
    ...f.offline.map((r) => COLUMNS.map(([head]) => OFFLINE[head]?.(r) ?? null))]), 'Grade H results');
  XLSX.utils.book_append_sheet(book, sheet([
    ['Item', 'Detail'], ['Report', 'Grade H Appraisal results'], ['Cycle', f.cycle],
    ['Scope', f.isSuper ? 'Every unit with Grade H people' : 'Your scope, released units only'],
    ['Business group', f.filter.group ?? 'All'], ['Business units', f.filter.company ?? 'All'],
    ['Generated (MYT)', mytStamp(f.generatedAt)], ['Rows', f.people],
    ['What this is', 'One row a person on the Grade H list: what each level set, the band that stands and where the release is.'],
    ['Talent label', "OneHR's 9-box until Group P&R's own grid is set."], ['Participation', `Taking part: on the Grade H list.${f.isSuper ? " Offline rating: rated outside OneHR and imported, after the list's rows: the imported band with any later move on top. Rated by and Rating date are filled for these rows only." : ''}`],
  ]), 'About');
  return XLSX.write(book, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
}
