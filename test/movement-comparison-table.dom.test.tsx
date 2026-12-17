import {captureAiReviewScreenshots,aiReviewDomHtml} from './helpers/ai-review-screenshots';
import {afterEach,describe,expect,it} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
import {MovementComparisonTable} from '../app/admin/personnel/[employmentId]/movement-comparison-table';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
afterEach(cleanup);
const rows=[{key:'department',label:'Department',before:'DP0005',after:'DP0005'},{key:'position',label:'Position',before:'EQUIPMENT CONTROLLER',after:'EQUIPMENT CONTROLLER'}];
const labels={field:'Field',before:'Before',after:'After',initialDetails:'Initial details'};
describe('retained exit employment information',()=>{
 it.each([['light',390],['dark',390],['light',1280],['dark',1280]])('renders historical context in %s theme at %ipx', (theme,width)=>{
  const copy=en.people.detail.movement.detail;
  render(<div className={String(theme)} style={{width:Number(width)}}><MovementComparisonTable rows={rows} hasBefore labels={labels} exit={{title:copy.exitInformation,note:copy.exitInformationNote.replace('{date}','13/10/2026'),column:copy.atExit}}/></div>);
  const table=screen.getByRole('table',{name:/Employment information at exit/});
  expect(table).toHaveTextContent('not a current assignment');
  expect(screen.getByRole('columnheader',{name:'At exit'})).toBeInTheDocument();
  const department=screen.getByRole('rowheader',{name:'Department'}).closest('tr')!;
  expect(within(department).getAllByRole('cell').map(cell=>cell.textContent)).toEqual(['DP0005','DP0005']);
  const position=screen.getByRole('rowheader',{name:'Position'}).closest('tr')!;
  expect(within(position).getAllByRole('cell').map(cell=>cell.textContent)).toEqual(['EQUIPMENT CONTROLLER','EQUIPMENT CONTROLLER']);
 });
 it('retains ordinary Before/After without an exit claim',()=>{
  render(<MovementComparisonTable rows={rows} hasBefore labels={labels}/>);
  expect(screen.getAllByRole('columnheader').map(cell=>cell.textContent)).toEqual(['Field','Before','After']);
  expect(screen.queryByText('Employment information at exit')).toBeNull();
 });
 // Board ba3d0460 — the First Hired detail: Field | Initial details, with no Before column and no "First record" filler.
 it('shows a first record as two columns, Field and Initial details',()=>{
  const copy=en.people.detail.movement.detail;
  render(<MovementComparisonTable rows={rows} hasBefore={false} labels={{field:copy.field,before:copy.beforeChanges,after:copy.afterChanges,initialDetails:copy.initialDetails}}/>);
  expect(screen.getAllByRole('columnheader').map(cell=>cell.textContent)).toEqual([copy.field,'Initial details']);
  const department=screen.getByRole('rowheader',{name:'Department'}).closest('tr')!;
  expect(within(department).getAllByRole('cell').map(cell=>cell.textContent)).toEqual(['DP0005']);
  expect(screen.queryByText(/First record/i)).toBeNull();
  expect(screen.queryByText(copy.beforeChanges)).toBeNull();
 });
 it('leads a Group Join Date Correction with the corrected values and folds the comparison',()=>{
  const r=en.people.detail.movement.recordChange;
  const corrected=[{key:'groupJoinDate',label:'Group Join Date',before:'01/01/2020',after:'01/01/2019'},...rows];
  const {container}=render(<MovementComparisonTable rows={corrected} hasBefore labels={labels} corrected={{title:r.correctedValues,showBefore:r.showBefore}}/>);
  const panel=screen.getByRole('region',{name:'Corrected values'});
  // Only the corrected field, with its final value; unchanged fields are not repeated.
  expect(within(panel).getAllByRole('term').map(term=>term.textContent)).toEqual(['Group Join Date']);
  expect(within(panel).getAllByRole('definition').map(value=>value.textContent)).toEqual(['01/01/2019']);
  const fold=container.querySelector('details')!;
  expect(fold.open).toBe(false);
  expect(fold.querySelector('summary')?.textContent).toBe('Show values before this correction');
  const before=within(fold).getByRole('rowheader',{name:'Group Join Date'}).closest('tr')!;
  expect(within(before).getAllByRole('cell').map(cell=>cell.textContent)).toEqual(['01/01/2020','01/01/2019']);
 });
 it('has historical context and the date placeholder in every supported locale',()=>{
  for(const messages of [en,ms,zh,ta,th,vi]){
   const copy=messages.people.detail.movement.detail;
   expect(copy.exitInformation.trim()).not.toBe('');expect(copy.atExit.trim()).not.toBe('');
   expect(copy.exitInformationNote).toContain('{date}');
   expect(copy.initialDetails.trim()).not.toBe('');
   expect('firstRecord' in copy).toBe(false);
  }
 });
 it.each(['light','dark'] as const)('captures the real retained-exit table on phone and desktop (%s)',async mode=>{
  const copy=en.people.detail.movement.detail;
  const {container}=render(<main className="mx-auto max-w-5xl space-y-5 p-4"><h1 className="text-2xl font-semibold">Fictional resignation event</h1><div className="overflow-hidden rounded-xl border border-border bg-card"><MovementComparisonTable rows={rows} hasBefore labels={labels} exit={{title:copy.exitInformation,note:copy.exitInformationNote.replace('{date}','13/10/2026'),column:copy.atExit}}/></div></main>);
  await captureAiReviewScreenshots(aiReviewDomHtml(container),'en',`feedback-movement-exit-${mode}`,'Real Personnel comparison table with retained fictional exit facts; no current assignment or live data','classic',mode);
 },120000);

});
