/**
 * The Grade H people list as a workbook, in OneHR's columns: who, route, who leads them and where it stands. Never a band, a rating,
 * a potential or a nomination (those are the results file's).
 */
import { buildXlsx } from '@/lib/spreadsheet';
import { ROUTE_LABEL, type GradehFilter, type GradehListedRow } from './gradeh-people-model';
import { ACK_LABEL, mytStamp, type AckState } from './gradeh-results-model';
import { ratingRecordCell } from './rating-record-model';

export interface GradehProgress {
  released: boolean; signed: boolean; submitted: string | null; staffAt: string | null;
  hods: { who: string; share: number }[]; hodSigned: boolean; hodStarted: boolean;
  lines: number; weight: number; keyed: number; checked: number; lmBegun: boolean;
  ackSelf: string | null; ackPerson: string | null; appraiser: string | null; buCeo: string | null; hasEmail: boolean | null;
}

export function whereItIs(route: GradehListedRow['route'], f: GradehProgress): string {
  const sent = !!f.submitted;
  const blocked = route !== 'A' || sent ? '' : !f.lines ? 'No KPI lines yet'
    : Math.abs(Number(f.weight) - 100) > 0.01 ? `KPI weights must total 100% (now ${Number(f.weight)}%)` : '';
  if (f.released) return 'Released';
  if (sent) return f.signed ? 'Signed off' : f.hodSigned ? 'With the BU CEO' : f.hodStarted ? 'With the HOD' : 'With the HOD, not started';
  if (blocked) return `Blocked: ${blocked}`;
  if (f.lmBegun || f.checked) return 'Line manager part-way';
  if (route === 'A' && f.staffAt) return 'With the line manager';
  return route === 'A' && f.keyed ? 'KPI keyed' : 'Not started';
}

export const LIST_ACK_WORDS: Record<AckState, string> = { ...ACK_LABEL, waiting: 'Waiting to acknowledge' };

export const LIST_HEAD = ['Employee ID', 'Name', 'Business group', 'Unit', 'Department', 'Route', 'Appraiser', 'HOD', 'Second HOD', 'HOD split %',
  'BU CEO', 'Where it is', 'Acknowledgement', 'Disagrees', 'Can sign in'];

export interface GradehListRow extends GradehListedRow {
  appraiserWords: string; hodWords: string; hod2Words: string; share: number | null; buCeoWords: string;
  where: string; ackWords: string; signIn: string;
}

export function buildGradehListWorkbook(v: { cycle: string; isSuper: boolean; filter: GradehFilter; rows: readonly GradehListRow[]; at: Date }) {
  const cell = (value: string) => String(ratingRecordCell(value));
  const when = mytStamp(v.at)!;
  return buildXlsx(LIST_HEAD, v.rows.map((r) => [r.employeeNo, r.name, r.businessGroup ?? '', r.company ?? '', r.department ?? '',
    ROUTE_LABEL[r.route], r.appraiserWords, r.hodWords, r.hod2Words, r.share === null ? '' : String(r.share), r.buCeoWords, r.where,
    // Disagreements aren't recorded here yet, so the column stays empty, as in the results file.
    r.ackWords, '', r.signIn].map(cell)), {
    sheetName: 'Grade H people',
    textColumns: [0],
    extraSheets: [{ name: 'About', rows: [['Item', 'Detail'], ['Report', 'Grade H Appraisal: people and progress'], ['Cycle', cell(v.cycle)],
      ['Scope', v.isSuper ? 'All business groups and units' : 'Your business group or units'],
      ['Route', v.filter.route && v.filter.route !== 'offline' ? ROUTE_LABEL[v.filter.route] : 'All'], ['Company', cell(v.filter.company ?? 'All')], ['Search', cell(v.filter.q ?? '')],
      ['Generated (MYT)', when], ['Rows', String(v.rows.length)],
      ['What this is', 'One row a person on the Grade H list: who appraises them, their HOD and BU CEO, where the appraisal is and how it was acknowledged. For people who run Grade H: never share it with staff.']] }],
  });
}
