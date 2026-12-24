/**
 * Board 8753bcbc — the Movement import's question "What are you importing?", the check and result of historical records,
 * and the Employment History actions of one. The words are checked in all six languages. Fictional data only.
 */
import {fireEvent,render,screen,within} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import {beforeEach,describe,expect,it,vi} from 'vitest';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viLocale from '../messages/vi.json';
import zh from '../messages/zh.json';
import {MovementImport} from '../app/admin/personnel/import/movement-import';
import {MovementHistoricalReview} from '../app/admin/personnel/import/movement-historical-review';
import {HistoricalRecordPanel} from '../app/admin/personnel/[employmentId]/movement-historical-record';
import {MovementHistoryActions,type MovementActionLabels} from '../app/admin/personnel/[employmentId]/movement-history-actions';
import {formatDmy} from '../lib/date-display';
import {historicalPreview,historicalResult} from './helpers/movement-historical-screen-fixture';

const mocks=vi.hoisted(()=>({fetch:vi.fn(),jobs:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}));
const LOCALES={en,ms,ta,th,vi:viLocale,zh} as const;
const h=en.people.import.movement.historical,m=en.people.import.movement;
const response=(data:unknown)=>({ok:true,headers:new Headers({'content-type':'application/json'}),json:async()=>data});
beforeEach(()=>{vi.resetAllMocks();mocks.jobs.mockResolvedValue(response({jobs:[]}));
 vi.stubGlobal('fetch',(url:string,init?:RequestInit)=>/\/movement\/(?:jobs|checks)$/.test(url)?mocks.jobs(url,init):mocks.fetch(url,init));});
const mount=()=>render(<NextIntlClientProvider locale="en" messages={en}><MovementImport/></NextIntlClientProvider>);
const choose=(name='old-system.xlsx')=>fireEvent.change(screen.getByLabelText(m.file),{target:{files:[new File(['fictional bytes'],name)]}});
const records=()=>screen.getByRole('radio',{name:new RegExp('^'+h.choiceRecords)});
const movements=()=>screen.getByRole('radio',{name:new RegExp('^'+h.choiceMovements+'(?! )')});
const check=()=>fireEvent.click(screen.getByRole('button',{name:'Check file'}));
const body=(call:number)=>mocks.fetch.mock.calls[call][1].body as FormData;

describe('the question',()=>{
 it('starts on Movements, which sends what it sent before and keeps the option to remove existing movements',async()=>{
  mount();const purpose=screen.getByTestId('movement-import-purpose');
  expect(within(purpose).getAllByRole('radio')).toHaveLength(2);expect(movements()).toBeChecked();expect(records()).not.toBeChecked();
  expect(purpose).toHaveTextContent(h.question);
  const replace=within(screen.getByTestId('movement-replace-option')).getByRole('checkbox');expect(replace).toBeEnabled();
  mocks.fetch.mockResolvedValue(response({ok:false,message:'stop here'}));choose();check();await screen.findByText('stop here');
  expect(body(0).has('historicalRecords')).toBe(false);expect(body(0).has('replaceHistory')).toBe(false);
 });
 it('Historical records only turns the removal option and the correction template off, and asks the check for it',async()=>{
  mount();
  const replace=screen.getByTestId('movement-replace-option').querySelector('input')!;fireEvent.click(replace);expect(replace).toBeChecked();
  fireEvent.click(records());
  expect(replace).not.toBeChecked();expect(replace).toBeDisabled();
  expect(screen.getByTestId('movement-historical-info')).toHaveTextContent(h.infoTitle);expect(screen.getByTestId('movement-historical-info')).toHaveAttribute('aria-hidden','false');
  expect(document.querySelector<HTMLInputElement>('input[name="movement-template"]:checked')).toBe(document.querySelectorAll('input[name="movement-template"]')[0]);
  expect(document.querySelectorAll<HTMLInputElement>('input[name="movement-template"]')[1]).toBeDisabled();
  mocks.fetch.mockResolvedValue(response({ok:false,message:'stop here'}));choose();check();await screen.findByText('stop here');
  expect(body(0).get('historicalRecords')).toBe('true');expect(body(0).has('replaceHistory')).toBe(false);
  fireEvent.click(movements());expect(replace).toBeEnabled();expect(replace).not.toBeChecked();
 });
});

/** Opens the rows of every employee that is folded. */
const openAll=()=>{for(const button of document.querySelectorAll('[data-testid="movement-historical-employee"] button[aria-expanded="false"]'))fireEvent.click(button);};

describe('the check and the save',()=>{
 async function checked(){mount();fireEvent.click(records());choose();mocks.fetch.mockResolvedValueOnce(response({ok:true,attemptId:'attempt-1',previewHash:'hash-1',preview:historicalPreview}));check();return screen.findByTestId('movement-historical-review');}
 const stateOf=(row:number)=>document.querySelector(`[data-row="${row}"]`)?.getAttribute('data-state');
 it('explains every row, lets HR leave an employee out, and never offers a row that cannot be recorded',async()=>{
  const review=await checked();
  expect([...within(review).getByRole('status').querySelectorAll('dt')].map(term=>[term.textContent,term.nextElementSibling!.textContent])).toEqual([[h.readyCount,'6'],[h.onRecordCount,'2'],[h.refusedCount,'2']]);
  // The first employee and everyone with a row that cannot be recorded are open; the others open on request.
  expect(stateOf(8)).toBeUndefined();expect(within(review).getAllByRole('button',{name:h.hideRows})).toHaveLength(2);
  openAll();
  expect([2,3,4,5,6,7,8,9,10,11].map(stateOf)).toEqual(['onRecord','ready','ready','ready','refused','onRecord','ready','ready','ready','refused']);
  const cell=(row:number)=>document.querySelector(`[data-row="${row}"]`)!.textContent!;
  expect(cell(2)).toContain(h.skipped.hired);expect(cell(3)).toContain(h.confirmationKept);expect(cell(4)).toContain('Basic salary is not in the file. It stays blank.');
  expect(cell(5)).toContain('Department "Logistics - North", Position "Senior Clerk"');expect(cell(5)).toContain('Ignored: Join Date (not used by this movement type)');
  expect(cell(6)).toContain(m.issues.historical_date_invalid);expect(cell(7)).toContain(h.skipped.repeated);
  expect(cell(8)).toContain('Pay figures kept, shown only to people with payroll access: Basic salary, Pay Mode');expect(cell(9)).toContain('Not a plain amount, so left out: Basic salary');
  expect(cell(10)).toContain('This date is after the employee left on 31-Dec-2023.');expect(cell(10)).toContain('You need payroll access');expect(cell(11)).toContain('No employee with this Employee ID');
  expect(cell(5)).toContain('01-Apr-2023');
  expect(screen.getByRole('button',{name:/Error Log/})).toBeInTheDocument();
  const include=(code:string)=>within(review).getByRole('checkbox',{name:`Include ${code}`});
  expect(include('FX-0101')).toBeChecked();expect(include('FX-0102')).toBeChecked();expect(include('FX-0999')).toBeDisabled();
  const button=(count:number)=>screen.getByRole('button',{name:`Import ${count} historical record${count===1?'':'s'}`});
  expect(button(6)).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox',{name:'I confirm that 2 rows cannot be recorded and will be left out.'}));expect(button(6)).toBeEnabled();
  fireEvent.click(include('FX-0102'));
  // The box now says more, so it must be ticked again.
  const more=screen.getByRole('checkbox',{name:'I confirm that these rows will be left out: 2 that cannot be recorded and 3 of employees I did not choose.'});
  expect(button(3)).toBeDisabled();fireEvent.click(more);expect(button(3)).toBeEnabled();
 });
 it('saves by the checked attempt and chosen employees only, without repeating the choice, and shows the result',async()=>{
  await checked();fireEvent.click(screen.getByRole('checkbox',{name:/^I confirm/}));
  mocks.fetch.mockResolvedValueOnce(response({ok:true,result:historicalResult}));fireEvent.click(screen.getByRole('button',{name:'Import 6 historical records'}));
  await screen.findByRole('heading',{name:m.resultTitle});openAll();
  expect([...body(1).keys()].sort()).toEqual(['acknowledgeExcluded','attemptId','employees','operation','operationKey','previewHash']);
  expect(JSON.parse(String(body(1).get('employees')))).toEqual(['company-a|FX-0101','company-a|FX-0102']);
  expect([2,3,6,11].map(stateOf)).toEqual(['onRecord','recorded','refused','refused']);
  expect(screen.getByRole('link',{name:h.viewImport})).toHaveAttribute('href','/admin/personnel/import/history/attempt-1');
  expect(screen.getAllByRole('link',{name:h.openHistory}).map(link=>link.getAttribute('href'))).toEqual(['/admin/personnel/employment-FX-0101/movement/history','/admin/personnel/employment-FX-0102/movement/history']);
 });
 it('never saves a file that was not checked as historical records',async()=>{
  mount();fireEvent.click(records());choose();
  const {historicalRecords:_mode,...ordinary}=historicalPreview;
  mocks.fetch.mockResolvedValueOnce(response({ok:true,attemptId:'attempt-1',previewHash:'hash-1',preview:{...ordinary,employees:[{...ordinary.employees[1],rows:[{...ordinary.employees[1].rows[0],historical:undefined}]}],excluded:0,valid:1}}));check();
  expect(await screen.findByText(h.notApplied)).toBeInTheDocument();
  expect(screen.queryByTestId('movement-historical-review')).toBeNull();
  for(const button of screen.queryAllByRole('button',{name:/import/i}).filter(b=>/confirm|historical/i.test(b.textContent??'')))expect(button).toBeDisabled();
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
 });
 it('says why when an earlier worker took the check and refused the file',async()=>{
  const at=new Date().toISOString(),job={id:'job-1',sourceName:'old.csv',stepsTotal:0,stepsDone:0,error:null,result:null,updatedAt:at,createdAt:at,worker:'running'};
  mount();fireEvent.click(records());choose();
  mocks.fetch.mockResolvedValueOnce(response({ok:true,job:{...job,state:'queued',historicalRecords:true}}))
   .mockResolvedValueOnce(response({job:{...job,state:'completed',result:{attemptId:'attempt-1',previewHash:'hash-1',preview:{inputHash:'',selection:[],fileErrors:['invalid_file'],employees:[],excluded:0,valid:0}}}}));check();
  expect(await screen.findByText(h.notApplied)).toBeInTheDocument();
  // Not the wrong reason: the file is a valid one.
  expect(screen.queryByText(m.fileRefused)).toBeNull();
  expect(document.body.textContent).not.toContain(m.issues.invalid_file);
  expect(screen.queryByTestId('movement-historical-review')).toBeNull();
 });
 it.each(Object.keys(LOCALES) as (keyof typeof LOCALES)[])('has every word of the check and the result in %s',locale=>{
  const missing:string[]=[];
  for(const result of [null,historicalResult]){
   const {unmount}=render(<NextIntlClientProvider locale={locale} messages={LOCALES[locale] as never} onError={error=>void missing.push(error.message)}><MovementHistoricalReview preview={historicalPreview} result={result} selected={['company-a|FX-0101']} onSelect={()=>{}} acknowledge={false} onAcknowledge={()=>{}} busy={false} ready lines={[]} onImport={()=>{}} onStartAgain={()=>{}} focusRef={{current:null}}/></NextIntlClientProvider>);
   openAll();expect(document.querySelectorAll('[data-row]')).toHaveLength(10);
   expect(document.body.textContent).not.toMatch(/people\.import|historical_[a-z]+|\{[a-z]+\}/i);unmount();
  }
  expect(missing).toEqual([]);
 });
});

describe('Employment History',()=>{
 const d=en.people.detail.movement;
 const labels={view:d.view,edit:d.edit,delete:d.delete,deleteTitle:d.deleteTitle,deleteDescription:d.historicalRecord.deleteDescription,keepEvent:d.keepEvent,reason:d.correctionReasonLabel,unavailable:'Why is a correction unavailable?',unsupported:'unsupported',terminal:'terminal',viewOnly:'view only'} as MovementActionLabels;
 const row={id:'record-1',kind:'termination',status:'applied' as const,canEdit:false,canReverse:true,payrollLocked:false,payrollWarning:false,historicalImport:{attemptId:'attempt-1',row:4}};
 it('offers View and Delete, no Edit, and nothing to explain; without the right to correct, View only',async()=>{
  const view=(canCorrect:boolean)=>render(<NextIntlClientProvider locale="en" messages={en}><MovementHistoryActions employmentId="employment-1" row={row} eventLabel="Termination" canCorrect={canCorrect} canDelete labels={labels} reverseAction={async()=>{}}/></NextIntlClientProvider>);
  const {unmount}=view(true);
  expect(screen.getByRole('link',{name:d.view})).toHaveAttribute('href',expect.stringContaining('/movement/view/record-1'));expect(screen.queryByRole('link',{name:d.edit})).toBeNull();expect(screen.queryByText(labels.unavailable)).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:d.delete}));expect(await screen.findByText(d.historicalRecord.deleteDescription)).toBeInTheDocument();
  unmount();view(false);expect(screen.queryByRole('button',{name:d.delete})).toBeNull();expect(screen.getByText(labels.unavailable)).toBeInTheDocument();
 });
 it('shows the file’s details as written, dates and amounts in the screens’ format, and hides pay from a reader without access',()=>{
  const words=createTranslator({locale:'en',messages:en}) as unknown as {(k:string):string;has(k:string):boolean};
  const draw=(pay:{column:'basicSalary';value:string}[]|null,payHidden:boolean)=>render(<HistoricalRecordPanel record={{attemptId:'attempt-1',row:4,fileName:'old.csv',payHidden,pay,given:[{column:'departmentId',value:'<b>Logistics</b>'},{column:'lastWorkingDate',value:'2023-12-31'},{column:'resignationDate',value:'end of 2023'},{column:'remarks',value:'shown above'}]}}
   t={key=>words('people.detail.'+key)} resolve={(key,fallback)=>words.has(key)?words(key):fallback} formatDate={value=>formatDmy(value)}/>);
  const {unmount}=draw([{column:'basicSalary',value:'48765.4'}],false);
  const items=()=>[...document.querySelectorAll('[data-detail]')].map(item=>[item.getAttribute('data-detail'),item.querySelector('dd')!.textContent]);
  expect(items()).toEqual([['departmentId','<b>Logistics</b>'],['lastWorkingDate','31-Dec-2023'],['resignationDate','end of 2023'],['basicSalary','48,765.40']]);
  unmount();draw(null,true);expect(items().at(-1)).toEqual(['pay-hidden',expect.stringContaining('You need payroll access')]);
 });
});
