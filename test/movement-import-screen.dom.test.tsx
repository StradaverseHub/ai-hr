import {fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider,createTranslator} from 'next-intl';
import * as XLSX from 'xlsx';
import {importProblemSheetRows} from '../lib/import-problem-workbook';
import {movementPreviewProblemLines,movementResultProblemLines} from '../lib/movement-import-problems';
import {movementImportFieldLabel} from '../lib/movement-import-issues';
import {beforeEach,afterEach,describe,it,expect,vi} from 'vitest';
import en from '../messages/en.json';
import {MovementImport} from '../app/admin/personnel/import/movement-import';
import {ImportWorkbench} from '../app/admin/personnel/import/import-workbench';
import {overwritePreview,overwritePreviewWithoutPay,overwriteResult} from './helpers/movement-overwrite-screen-fixture';
const mocks=vi.hoisted(()=>({fetch:vi.fn(),jobs:vi.fn()}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}));
vi.mock('../app/admin/personnel/import/movement-actions',()=>({movementCatalogAction:vi.fn()}));
vi.mock('../app/admin/personnel/import/actions',()=>({validateImportAction:vi.fn(),commitImportAction:vi.fn()}));
vi.mock('../app/admin/personnel/import/section-actions',()=>({validateSectionAction:vi.fn(),commitSectionAction:vi.fn(),registerRecordsAction:vi.fn()}));
const companies=[{id:'a',name:'Fictional A'},{id:'b',name:'Fictional B'}];
const row=(row:number,employeeCode:string,status:'valid'|'invalid',errors:string[]=[])=>({row,employeeCode,eventType:'transfer',effectiveDate:'2026-11-01',status,errors,source:{sheet:'Movements',row},sourceRows:[row],companyCode:'EXT'});
const preview={inputHash:'file-bound',selection:[2,3,4],fileErrors:[],valid:1,excluded:2,employees:[
 {key:'company-a|BAD',companyId:'company-a',companyName:'EXT · Fictional A',employeeCode:'BAD',employmentId:'bad',name:'Fictional invalid',fingerprint:null,rows:[row(2,'BAD','invalid',['before_mismatch:departmentId']),row(3,'BAD','invalid',['employee_sequence_invalid'])]},
 {key:'company-a|GOOD',companyId:'company-a',companyName:'EXT · Fictional A',employeeCode:'GOOD',employmentId:'good',name:'Fictional valid',fingerprint:'good-fingerprint',rows:[row(4,'GOOD','valid')]},
]};
const reference={departments:[],positions:[],costCenters:[],states:[],countries:[],nationalities:[],relationships:[],familyRelationships:[]};
const response=(data:unknown)=>({ok:true,headers:new Headers({'content-type':'application/json'}),json:async()=>data});
function mount(workbench=false){render(<NextIntlClientProvider locale="en" messages={en}>{workbench?<ImportWorkbench companies={companies} defaultCompanyId="a" reference={reference}/>:<MovementImport/>}</NextIntlClientProvider>);if(workbench)fireEvent.click(screen.getByRole('radio',{name:/^Movement /}));}
const choose=()=>fireEvent.change(screen.getByLabelText(en.people.import.movement.file),{target:{files:[new File(['fictional bytes'],'movements.xlsx')]}});
beforeEach(()=>{vi.resetAllMocks();mocks.fetch.mockResolvedValue(response({ok:true,attemptId:'attempt-1',previewHash:'hash-1',preview}));vi.stubGlobal('fetch',(url:string,init?:RequestInit)=>url==='/admin/personnel/import/movement/jobs'||url==='/admin/personnel/import/movement/checks'?mocks.jobs(url,init):mocks.fetch(url,init));mocks.jobs.mockResolvedValue(response({jobs:[]}));vi.stubGlobal('requestAnimationFrame',(fn:()=>void)=>{fn();return 1;});Object.defineProperty(URL,'createObjectURL',{configurable:true,value:vi.fn(()=> 'blob:fixture')});Object.defineProperty(URL,'revokeObjectURL',{configurable:true,value:vi.fn()});vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});});afterEach(()=>vi.unstubAllGlobals());
describe('single-template Movement import screen (ac6645ec)',()=>{
 it('offers the template and import history with no company or movement type selection',()=>{
  mount(true);
  expect(screen.queryByLabelText(en.people.import.movement.company)).toBeNull();expect(screen.queryByLabelText('Movement type')).toBeNull();
  expect(screen.getByRole('button',{name:'Download template'})).toBeEnabled();expect(screen.getByRole('link',{name:'Import history'})).toHaveAttribute('href','/admin/personnel/import/history?kind=movement');
 });
 it('sends the file, keeps an invalid employee out, and confirms only the attempt and chosen employee keys',async()=>{
  mount();choose();fireEvent.click(screen.getByRole('button',{name:'Check file'}));await screen.findByRole('heading',{name:'Review movements before importing'});
  const first=mocks.fetch.mock.calls[0][1].body as FormData;expect(first.get('operation')).toBe('preview');expect((first.get('file') as File).name).toBe('movements.xlsx');expect(first.get('companyId')).toBeNull();
  const checks=screen.getAllByRole('checkbox',{name:'Include employee'});expect(checks[0]).toBeDisabled();expect(checks[1]).toBeChecked();
  expect(screen.getByText(en.people.import.movement.issues.before_mismatch+' · Department')).toBeInTheDocument();
  // d9e33556 — each movement names its worksheet and original Excel rows.
  expect(screen.getByText(/Movements · Rows 2 · Invalid/)).toBeInTheDocument();expect(screen.getByText(/Movements · Rows 4 · Valid/)).toBeInTheDocument();expect(screen.getByText('BAD · Fictional invalid · EXT · Fictional A')).toBeInTheDocument();
  const save=screen.getByRole('button',{name:'Confirm and import selected movements'});expect(save).toBeDisabled();fireEvent.click(screen.getByRole('checkbox',{name:/I confirm that 2/}));expect(save).toBeEnabled();
  mocks.fetch.mockResolvedValueOnce(response({ok:true,result:{...preview,attemptId:'attempt-1',imported:1,failed:0,excluded:2,byEventType:[],employees:preview.employees.map(e=>({...e,rows:e.rows.map(r=>({...r,status:e.employeeCode==='GOOD'?'imported':'excluded'}))}))}}));fireEvent.click(save);
  await screen.findByRole('heading',{name:'Import result'});const body=mocks.fetch.mock.calls[1][1].body as FormData;
  expect(body.get('attemptId')).toBe('attempt-1');expect(body.get('previewHash')).toBe('hash-1');expect(JSON.parse(String(body.get('employees')))).toEqual(['company-a|GOOD']);expect(body.get('fingerprints')).toBeNull();expect(body.get('selection')).toBeNull();
  expect(screen.getAllByRole('link',{name:en.people.import.movement.viewHistory}).map(link=>link.getAttribute('href'))).toContain('/admin/personnel/good/movement/history');
  expect(screen.getByRole('link',{name:'View this import in Import History'})).toHaveAttribute('href','/admin/personnel/import/history/attempt-1');
 });
 it('lists file-level issues distinctly: an unchanged template has no entries, not an unsupported structure (d9e33556)',async()=>{
  mocks.fetch.mockResolvedValueOnce(response({ok:true,attemptId:'attempt-2',previewHash:'hash-2',preview:{inputHash:'',selection:[],fileErrors:['no_movement_entries'],employees:[],excluded:0,valid:0}}));mount();choose();fireEvent.click(screen.getByRole('button',{name:'Check file'}));
  const alert=await screen.findByRole('alert');expect(alert).toHaveTextContent(en.people.import.movement.issues.no_movement_entries);expect(alert).not.toHaveTextContent(en.people.import.movement.issues.workbook_structure_invalid);
  // d3ba1e9f — a file problem is a whole-file line of the problem table and the Error Log.
  expect(within(screen.getByRole('table')).getByText(en.importProblems.wholeFile)).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Confirm and import selected movements'})).toBeNull();
 });
 it('646355e5 slice C — names Delete and its closed months, retains the preservation notice and posts no acknowledgement',async()=>{
  const correction={...row(2,'GOOD','valid'),action:'delete',movementId:'7d1c2e4a-5b6f-4a8b-9c0d-1e2f3a4b5c6d',closedPayrollPeriods:['2026-09']};
  const closed={inputHash:'file-bound',selection:[2],fileErrors:[],valid:1,excluded:0,employees:[{key:'company-a|GOOD',companyId:'company-a',companyName:'EXT · Fictional A',employeeCode:'GOOD',employmentId:'good',name:'Fictional valid',fingerprint:'good-fingerprint',rows:[correction]}]};
  mocks.fetch.mockResolvedValueOnce(response({ok:true,attemptId:'attempt-3',previewHash:'hash-3',preview:closed}));mount();choose();fireEvent.click(screen.getByRole('button',{name:'Check file'}));
  await screen.findByRole('heading',{name:'Review movements before importing'});
  expect(screen.getByText(/^Delete · /)).toBeInTheDocument();expect(screen.getByText('Payroll for 2026-09 is already closed.')).toBeInTheDocument();
  expect(screen.queryByRole('checkbox',{name:en.people.import.movement.sheet.closedPayrollAcknowledge})).toBeNull();
  expect(screen.getByText(en.people.import.movement.sheet.closedPayrollBody)).toBeInTheDocument();
  const save=screen.getByRole('button',{name:'Confirm and import selected movements'});expect(save).toBeEnabled();
  mocks.fetch.mockResolvedValueOnce(response({ok:false,message:'stop here'}));fireEvent.click(save);await screen.findByText('stop here');
  expect((mocks.fetch.mock.calls[1][1].body as FormData).has('acknowledgeClosedPayroll')).toBe(false);
 });
 // Board d3ba1e9f — the check and result screens list the problems in the standard table, and "Download Error Log"
 // builds the .xlsx in the browser from the SAME lines (the client CSV is gone).
 const root=createTranslator({locale:'en',messages:en}) as unknown as {(k:string):string;has(k:string):boolean};
 const resolve=(k:string,f:string)=>root.has(k)?root(k):f;
 const shared=createTranslator({locale:'en',messages:en,namespace:'importProblems'}) as unknown as (k:string)=>string;
 const tableCells=()=>within(screen.getByRole('table')).getAllByRole('row').map(r=>within(r).queryAllByRole(r.querySelector('th')?'columnheader':'cell').map(c=>c.textContent??''));
 it('lists the check problems with Excel rows and fields, and downloads the same lines as the Error Log (d3ba1e9f)',async()=>{
  mount();choose();fireEvent.click(screen.getByRole('button',{name:'Check file'}));await screen.findByRole('heading',{name:'Review movements before importing'});
  const expected=importProblemSheetRows({lines:movementPreviewProblemLines(preview as never,resolve),t:shared});
  expect(tableCells()).toEqual(expected);
  expect(expected.slice(1).map(r=>[r[0],r[1]])).toEqual([['Movements','2'],['Movements','3']]);
  expect(expected[1]).toContain('Department');expect(expected[1]).toContain(en.people.import.movement.issues.before_mismatch);
  expect(expected[2]).toContain(en.importProblems.result.cancelled);
  expect(screen.queryByRole('button',{name:en.people.import.movement.downloadErrors})).toBeNull();
  const create=URL.createObjectURL as unknown as ReturnType<typeof vi.fn>;
  fireEvent.click(screen.getByRole('button',{name:en.importProblems.downloadLog}));
  const click=HTMLAnchorElement.prototype.click as unknown as ReturnType<typeof vi.fn>;
  await waitFor(()=>expect(click).toHaveBeenCalledTimes(1));
  const blob=create.mock.calls.at(-1)![0] as Blob;
  const bytes=await new Promise<ArrayBuffer>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result as ArrayBuffer);reader.onerror=reject;reader.readAsArrayBuffer(blob);});
  const wb=XLSX.read(new Uint8Array(bytes),{type:'array'});
  expect(XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Errors,{header:1,raw:false,defval:''})).toEqual(expected);
  expect((click.mock.instances[0] as unknown as HTMLAnchorElement).download).toBe('movements-error-log.xlsx');
 });
 it('lists a refused save on the result screen as stopping that employee (d3ba1e9f)',async()=>{
  mount();choose();fireEvent.click(screen.getByRole('button',{name:'Check file'}));await screen.findByRole('heading',{name:'Review movements before importing'});
  fireEvent.click(screen.getByRole('checkbox',{name:/I confirm that 2/}));
  const result={...preview,attemptId:'attempt-1',imported:0,failed:1,excluded:2,byEventType:[],employees:preview.employees.map(e=>({...e,rows:e.rows.map(r=>e.employeeCode==='GOOD'?{...r,status:'failed',errors:['change_refused']}:{...r,status:'excluded',errors:[]})}))};
  mocks.fetch.mockResolvedValueOnce(response({ok:true,result}));fireEvent.click(screen.getByRole('button',{name:'Confirm and import selected movements'}));
  await screen.findByRole('heading',{name:'Import result'});
  const expected=importProblemSheetRows({lines:movementResultProblemLines(result as never,preview as never,resolve),t:shared});
  expect(tableCells()).toEqual(expected);
  expect(expected.slice(1).map(r=>[r[1],r.at(-1)])).toEqual([['2',en.importProblems.result.refused],['3',en.importProblems.result.cancelled],['4',en.importProblems.result.stopped]]);
 });
 it('says that an unchanged movement is recorded only, without the save’s own instruction among the details (af21d85f)',async()=>{
  const unchanged={...row(4,'GOOD','valid'),warnings:['movement_record_only'],before:{departmentId:'Finance'},proposed:{departmentId:'Finance',recordOnly:'true'}};
  mocks.fetch.mockResolvedValueOnce(response({ok:true,attemptId:'attempt-1',previewHash:'hash-1',preview:{...preview,employees:[{...preview.employees[1],rows:[unchanged]}]}}));
  mount();choose();fireEvent.click(screen.getByRole('button',{name:'Check file'}));
  await waitFor(()=>expect(document.body.textContent).toContain(en.people.import.movement.issues.movement_record_only));
  expect(document.body.textContent).not.toContain('recordOnly');
 });
 it('shows the import history refusal message as returned',async()=>{
  mocks.fetch.mockResolvedValueOnce(response({ok:false,error:'workbook_old_layout'}));mount();choose();fireEvent.click(screen.getByRole('button',{name:'Check file'}));
  expect(await screen.findByRole('alert')).toHaveTextContent(en.people.import.movement.issues.workbook_old_layout);
 });
});

// Board 0fa3eb53 — the template choice ("New events" by default), the companies its Reference sheet lists, and the
// Payroll effect each checked movement shows, with Open Payroll after the import.
describe('New events template and Payroll effect (0fa3eb53)',()=>{
 const m=en.people.import.movement;
 it('downloads New events for every company by default (10 or fewer), and Correct existing events for the picked companies',async()=>{
  mocks.fetch.mockResolvedValue({ok:true,headers:new Headers({'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),arrayBuffer:async()=>new ArrayBuffer(2)});
  // Only the Movement form's download requests count (the workbench may read other things).
  const downloads=()=>mocks.fetch.mock.calls.filter(([url,init])=>url==='/admin/personnel/import/movement'&&(init?.body as FormData|undefined)?.get('operation')==='download').map(([,init])=>init.body as FormData);
  mount(true);
  // Board 3d0e6c77 — the default download is now Movement events (one row per event).
  expect(screen.getByRole('radio',{name:new RegExp('^'+m.sheet.templateEvents.replace(/[()]/g,'\\$&'))})).toBeChecked();
  fireEvent.click(screen.getByRole('button',{name:'Download template'}));
  await waitFor(()=>expect(downloads()).toHaveLength(1));
  // Board 7117b03e — with 10 companies or fewer every company's detailed values are ticked from the start.
  const [first]=downloads();expect(first.get('template')).toBe('new');expect(first.getAll('companyIds')).toEqual(['a','b']);
  await waitFor(()=>expect((HTMLAnchorElement.prototype.click as unknown as {mock:{instances:HTMLAnchorElement[]}}).mock.instances.at(-1)?.download).toBe('movement-import-new-events.xlsx'));
  fireEvent.click(screen.getByRole('radio',{name:new RegExp('^'+m.sheet.templateCorrect)}));
  fireEvent.click(screen.getByRole('checkbox',{name:'Fictional B'}));
  fireEvent.click(screen.getByRole('button',{name:'Download template'}));
  await waitFor(()=>expect(downloads()).toHaveLength(2));
  const second=downloads()[1];
  expect(second.get('template')).toBe('correct');expect(second.getAll('companyIds')).toEqual(['a']);
  // With no company picked there is nothing to list: the download waits for a choice.
  fireEvent.click(screen.getByRole('button',{name:m.sheet.clearCompanies}));
  expect(screen.getByRole('button',{name:'Download template'})).toBeDisabled();
 });
 it('shows each movement’s Payroll effect, history-only and none, and links Open Payroll after the import',async()=>{
  const effect=(r:number,code:string,payrollEffect:unknown)=>({...row(r,code,'valid'),payrollEffect});
  const checked={inputHash:'file-bound',selection:[2,3,4],fileErrors:[],valid:3,excluded:0,employees:[
   {key:'company-a|PAY',companyId:'company-a',companyName:'EXT · Fictional A',employeeCode:'PAY',employmentId:'pay',name:'Fictional pay',fingerprint:'f1',rows:[effect(2,'PAY',{from:'2026-11-01',basicSalary:'3500',currency:'MYR',paymentMethod:'cheque'})]},
   {key:'company-a|LINE',companyId:'company-a',companyName:'EXT · Fictional A',employeeCode:'LINE',employmentId:'line',name:'Fictional line',fingerprint:'f2',rows:[effect(3,'LINE',{from:'2026-11-01'})]},
   {key:'company-a|HIST',companyId:'company-a',companyName:'EXT · Fictional A',employeeCode:'HIST',employmentId:'hist',name:'Fictional history',fingerprint:'f3',rows:[effect(4,'HIST',{historyOnly:true})]},
  ]};
  mocks.fetch.mockResolvedValueOnce(response({ok:true,attemptId:'attempt-4',previewHash:'hash-4',preview:checked}));mount();choose();fireEvent.click(screen.getByRole('button',{name:'Check file'}));
  await screen.findByRole('heading',{name:'Review movements before importing'});
  const shown=screen.getAllByTestId('movement-payroll-effect').map(p=>p.textContent);
  expect(shown).toHaveLength(3);
  expect(shown[0]).toMatch(/^Payroll effect: Basic Salary becomes .*3,500\.00 from 01-Nov-2026; Payment Method becomes .+ from 01-Nov-2026$/);
  expect(shown[0]).not.toContain('cheque');
  expect(shown[1]).toBe(`${m.payrollEffect}: ${m.payrollEffectNone}`);expect(shown[2]).toBe(`${m.payrollEffect}: ${m.payrollEffectHistory}`);
  expect(screen.queryByRole('link',{name:m.viewPayroll})).toBeNull();
  mocks.fetch.mockResolvedValueOnce(response({ok:true,result:{...checked,attemptId:'attempt-4',imported:3,failed:0,excluded:0,byEventType:[],employees:checked.employees.map(e=>({...e,rows:e.rows.map(r=>({...r,status:'imported'}))}))}}));
  fireEvent.click(screen.getByRole('button',{name:'Confirm and import selected movements'}));
  await screen.findByRole('heading',{name:'Import result'});
  // Only the movement that reaches payroll links to the employee's Payroll tab.
  expect(screen.getAllByRole('link',{name:m.viewPayroll}).map(link=>link.getAttribute('href'))).toEqual(['/admin/personnel/pay?tab=payroll']);
 });
});

// Boards 0eb763ed and 7117b03e — each checked movement names the company and the Direct Superior on its own date.
describe('company and Direct Superior on each row’s date (0eb763ed, 7117b03e)',()=>{
 it('shows the company on the row’s date, and the superior kept with its own date or set by the row',async()=>{
  const dated=(r:number,code:string,extra:Record<string,unknown>)=>({...row(r,code,'valid'),...extra});
  const checked={inputHash:'file-bound',selection:[2,3,4],fileErrors:[],valid:3,excluded:0,employees:[
   {key:'company-a|CHAIN',companyId:'company-a',companyName:'EXT · Fictional A',employeeCode:'CHAIN',employmentId:'chain',name:'Fictional chain',fingerprint:'f1',rows:[
    dated(2,'CHAIN',{companyOnDate:'Fictional Beta',superior:{name:'SUP2 · Fictional Superior',since:'2026-07-01',fromRow:false}}),
    dated(3,'CHAIN',{companyOnDate:'Fictional Gamma',superior:{name:'SUP3 · Fictional Next',since:'2026-11-01',fromRow:true}}),
    dated(4,'CHAIN',{superior:{name:null,since:null,fromRow:false}}),
   ]},
  ]};
  mocks.fetch.mockResolvedValueOnce(response({ok:true,attemptId:'attempt-5',previewHash:'hash-5',preview:checked}));mount();choose();fireEvent.click(screen.getByRole('button',{name:'Check file'}));
  await screen.findByRole('heading',{name:'Review movements before importing'});
  const m=en.people.import.movement;
  expect(screen.getAllByTestId('movement-company-on-date').map(p=>p.textContent)).toEqual([
   m.companyOnDate.replace('{name}','Fictional Beta'),m.companyOnDate.replace('{name}','Fictional Gamma')]);
  expect(screen.getAllByTestId('movement-superior-on-date').map(p=>p.textContent)).toEqual([
   'Direct Superior on this date: SUP2 · Fictional Superior (kept, since 01-Jul-2026)',
   'Direct Superior on this date: SUP3 · Fictional Next (from this row)',
   'Direct Superior on this date: none']);
 });
});

// Board af21d85f — "Overwrite All Existing Movement Records": the check, the confirmation and the result.
describe('overwriting all existing movement records (af21d85f)',()=>{
 const m=en.people.import.movement,r=m.replace;
 const option=()=>within(screen.getByTestId('movement-replace-option')).getByRole('checkbox');
 const cards=()=>screen.getAllByTestId('movement-overwrite-employee');
 const card=(code:string)=>cards().find(node=>node.textContent?.includes(code+' · '))!;
 const included=(code:string)=>within(card(code)).getByRole<HTMLInputElement>('checkbox');
 const word=()=>screen.getByLabelText('Type REPLACE to confirm');
 const root=createTranslator({locale:'en',messages:en}) as unknown as {(k:string):string;has(k:string):boolean};
 const field=(key:string)=>movementImportFieldLabel(key,(k,f)=>root.has(k)?root(k):f);
 const texts=(table:HTMLElement)=>within(table).getAllByRole('row').slice(1).map(line=>[...line.children].map(node=>node.textContent));
 async function check(preview:typeof overwritePreview=overwritePreview){
  mocks.fetch.mockResolvedValueOnce(response({ok:true,attemptId:'attempt-1',previewHash:'hash-1',preview}));mount();choose();fireEvent.click(option());
  fireEvent.click(screen.getByRole('button',{name:'Check file'}));await screen.findByTestId('movement-overwrite-review');
  expect((mocks.fetch.mock.calls[0][1].body as FormData).get('replaceHistory')).toBe('true');
 }
 it('names the option as approved, and says what the check found for every employee',async()=>{
  await check();
  expect(r.option).toBe('Overwrite All Existing Movement Records');
  expect(screen.getByTestId('movement-replace-on')).toHaveTextContent('Overwrite All Existing Movement Records is on');
  expect(screen.getByText('1 employee ready, 1 needs your decision, 7 left out. Each employee is replaced completely or not at all.')).toBeInTheDocument();
  expect(cards().map(node=>node.getAttribute('data-state'))).toEqual(['ready','decide',...Array(7).fill('left')]);
  // Ready is ticked, the employee whose present salary would change is not, and one that is left out cannot be.
  expect(included('100233')).toBeChecked();expect(included('100241')).not.toBeChecked();expect(included('100241')).toBeEnabled();
  for(const code of ['100257','100260','100261','100262','100263','100264','100999'])expect(included(code),code).toBeDisabled();
  expect(card('100241')).toHaveTextContent('Basic Salary would change from RM 5,400.00 to RM 4,800.00, from 01-Dec-2026.');
  expect(card('100241')).toHaveTextContent('Add the later salary to the file, or tick this employee if RM 4,800.00 is right.');
  expect(card('100257')).toHaveTextContent('The file ends in Cendana Foods Sdn Bhd, but this employee is in Cendana Holdings Sdn Bhd now. Add the Entity Transfer row.');
  expect(card('100260')).toHaveTextContent('A Confirmation from Probation is waiting for approval. Decide it first, then check the file again.');
  expect(card('100261')).toHaveTextContent('A Resignation from Offboarding is approved for 31-Jan-2027 and is not in effect yet. Check the file again after that date.');
  expect(card('100262')).toHaveTextContent(m.issues.movement_replace_blocked_companies);
  expect(card('100263')).toHaveTextContent(m.issues.movement_replace_hire_required);
  expect(card('100264')).toHaveTextContent('17: '+m.issues.movement_replace_before_hire.replace('%date%','01-Jan-2018'));
  // The ordinary check's own list and its button are not on this page.
  expect(screen.queryByRole('heading',{name:'Review movements before importing'})).toBeNull();
  expect(screen.queryByRole('button',{name:'Confirm and import selected movements'})).toBeNull();
 });
 it('lists the old records with who recorded them, the new ones, and today\'s details before and after',async()=>{
  await check();
  const [now,after,today]=within(card('100233')).getAllByRole('table');
  expect(card('100233')).toHaveTextContent('Now: 3 records to replace');expect(card('100233')).toHaveTextContent('After: 3 records from your file');
  expect(texts(now)).toEqual([
   ['01-Jan-2020','First HiredCendana Holdings Sdn Bhd, RM 5,000.00','Employee import'],
   ['01-Apr-2020','Confirmation'+field('confirmationDate'),'Probation'],
   ['02-May-2023','Information corrected'+field('departmentId'),'Fictional Farid Osman']]);
  expect(texts(after)).toEqual([
   ['01-Jan-2018','First HiredCendana Foods Sdn Bhd, RM 3,500.00','5'],
   ['01-Jun-2018','Confirmation'+field('confirmationDate')+'Before the probation end, 01-Jul-2018','6'],
   ['01-Jan-2020','Entity TransferTo Cendana Holdings Sdn Bhd, RM 5,000.00','7']]);
  expect(texts(today)).toEqual([
   [field('companyId'),'Cendana Holdings Sdn Bhd','Cendana Holdings Sdn Bhd','No change'],
   [field('basicSalary'),'RM 5,000.00','RM 5,000.00','No change'],
   ['Employee Status','Active','Active','No change'],
   ['First Hired','01-Jan-2020','01-Jan-2018','Changes'],
   [field('confirmationDate'),'01-Apr-2020','01-Jun-2018','Changes'],
   ['Completed years of service','6','8This year’s leave entitlement is worked out again.','Changes']]);
  expect(card('100233')).toHaveTextContent('Payroll closed for January 2026 to November 2026 stays as issued.');
 });
 it('shows no pay figure to HR staff without access to that pay',async()=>{
  await check(overwritePreviewWithoutPay);
  expect(card('100233')).toHaveTextContent(r.payHidden);expect(card('100241')).toHaveTextContent(r.decide.payHidden);
  expect(document.body.textContent).not.toMatch(/RM\s?\d|3,500|4,800|5,000|5,400/);
 });
 it('confirms with the closed-payroll box and the word REPLACE, names whose pay changes, and closes when the choice changes',async()=>{
  await check();
  expect(screen.queryByTestId('movement-replace-dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:r.review}));
  const dialog=()=>screen.getByTestId('movement-replace-dialog');
  expect(within(dialog()).getByRole('heading')).toHaveTextContent('Replace the complete movement history of 1 employee?');
  expect(dialog()).toHaveTextContent('All 3 existing records of 100233 Aisyah Kamal, First Hired included, are replaced by 3 records from the file.');
  expect(dialog()).toHaveTextContent('8 employees are left out and do not change.');
  expect(dialog()).not.toHaveTextContent('Present pay or status changes for');
  // Ticking another employee closes the confirmation: it described the first choice only.
  fireEvent.change(word(),{target:{value:'REPLACE'}});fireEvent.click(included('100241'));
  expect(screen.queryByTestId('movement-replace-dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:r.review}));
  expect(word()).toHaveValue('');
  expect(dialog()).toHaveTextContent('All 6 existing records of 2 employees, First Hired included, are replaced by 6 records from the file.');
  expect(dialog()).toHaveTextContent('Present pay or status changes for: 100241 Daniel Lim.');
  const save=within(dialog()).getByRole('button',{name:'Replace and import'}),closed=within(dialog()).getByRole('checkbox');
  expect(save).toBeDisabled();fireEvent.change(word(),{target:{value:'replace'}});fireEvent.click(closed);expect(save).toBeDisabled();
  fireEvent.change(word(),{target:{value:'REPLACE'}});expect(save).toBeEnabled();fireEvent.click(closed);expect(save).toBeDisabled();fireEvent.click(closed);
  mocks.fetch.mockResolvedValueOnce(response({ok:true,result:overwriteResult}));fireEvent.click(save);
  await screen.findByRole('heading',{name:'Import result'});
  const body=mocks.fetch.mock.calls[1][1].body as FormData;
  expect(body.get('confirmReplace')).toBe('REPLACE');expect(body.get('acknowledgeClosedPayroll')).toBe('true');expect(body.get('acknowledgeExcluded')).toBe('true');
  expect(JSON.parse(String(body.get('employees')))).toEqual(['company-a|100233','company-a|100241']);
  // The option is sealed in the check: the save never names it.
  expect(body.has('replaceHistory')).toBe(false);
  expect(cards().map(node=>node.getAttribute('data-state'))).toEqual(['replaced',...Array(8).fill('left')]);
  expect(screen.getByRole('link',{name:m.sheet.viewImport})).toHaveAttribute('href','/admin/personnel/import/history/attempt-1');
 });
 it('an ordinary check asked with the option by an earlier worker says that nothing would be overwritten',async()=>{
  mount();choose();fireEvent.click(option());fireEvent.click(screen.getByRole('button',{name:'Check file'}));await screen.findByRole('heading',{name:'Review movements before importing'});
  expect(screen.getByText(r.notApplied)).toBeInTheDocument();expect(screen.queryByTestId('movement-overwrite-review')).toBeNull();
 });
});
