import React,{useState} from 'react';
import {beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import viMessages from '../messages/vi.json';
import zh from '../messages/zh.json';
import type {OvertimePattern,OvertimeCondition,OvertimeExpression} from '../lib/overtime-pattern-model';
import type {OvertimePatternDetail,OvertimePatternSetup} from '../packs/attendance/service';

const mocks=vi.hoisted(()=>({preview:vi.fn(),activate:vi.fn(),edit:vi.fn(),cancel:vi.fn(),save:vi.fn(),assign:vi.fn(),close:vi.fn(),choices:vi.fn(),previewEmployee:vi.fn(),previewSample:vi.fn(),readTransfer:vi.fn(),calculate:vi.fn(),transfer:vi.fn(),push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}));
vi.mock('next/navigation',()=>({usePathname:()=>'/admin/attendance/settings/overtime-patterns',useRouter:()=>({push:mocks.push,replace:mocks.replace,refresh:mocks.refresh})}));
vi.mock('../app/admin/attendance/settings/overtime-patterns/actions',()=>({previewOvertimeEligibilityAction:mocks.preview,activateOvertimePatternAction:mocks.activate,editOvertimePatternAction:mocks.edit,cancelOvertimeAssignmentAction:mocks.cancel,saveOvertimeDraftAction:mocks.save,saveOvertimeAssignmentAction:mocks.assign,closeOvertimeAssignmentAction:mocks.close,overtimeChoicesAction:mocks.choices,previewOvertimeEmployeeAction:mocks.previewEmployee,previewOvertimeSampleAction:mocks.previewSample,readOvertimeTransferAction:mocks.readTransfer,calculateOvertimeDayAction:mocks.calculate,transferOvertimePayrollAction:mocks.transfer}));
import {OVERTIME_WORKSPACE_SECTIONS,OvertimeWorkspace} from '../components/overtime-patterns/workspace';
import {ConditionControl,ExpressionControl} from '../components/overtime-patterns/rule-controls';
import {overtimeMoneyText,OvertimeCalculationResult} from '../components/overtime-patterns/calculation-result';
import {todayInKualaLumpur} from '../lib/hr-date';
import {__resetUnsavedGuards} from '../lib/unsaved-changes';

const companyId='00000000-0000-4000-8000-000000000001';
const patternId='00000000-0000-4000-8000-000000000002';
const versionId='00000000-0000-4000-8000-000000000003';
const employeeId='00000000-0000-4000-8000-000000000004';
const pattern:OvertimePattern={v:1,currency:{code:'MYR',minorScale:2},eligibilityBasis:'day',durationAllocation:'earliest',definitions:[],eligibility:{id:'eligibility',type:'constant',value:true},eligibleMinutes:null,durationCap:null,durationRounding:null,deductions:[],rates:[{id:'fixture_rate',name:'Configured rate',description:'',priority:0,when:{id:'fixture_when',type:'constant',value:true},timeBand:null,accumulation:'day',tierMode:'marginal',tiers:[{id:'fixture_tier',from:'0',to:null,payment:{method:'hourly',rate:{id:'fixture_hourly',type:'literal',unit:'moneyPerHour',value:'12',currency:'MYR'},multiplier:{id:'fixture_mult',type:'literal',unit:'scalar',value:'1.5'}},mapping:{earningItemId:'00000000-0000-4000-8000-000000000099',currency:'MYR'}}]}],paymentCap:null,moneyRounding:{stage:'line',mode:'halfUp'}};
const setup:OvertimePatternSetup={companies:[{id:companyId,name:'Fictional Company',currency:'MYR',minorScale:2}],employees:[{id:employeeId,companyId,name:'Fictional Employee',employeeCode:'SYNTH-01'}],employeeNextCursor:null,earningItems:[],payItems:[],choices:{companyId:[{id:companyId,label:'Fictional Company'}]},readerLimitations:[]};
function detail(activated=false):OvertimePatternDetail {
 const createdAt=new Date();
 return {pattern:{id:patternId,tenantId:companyId,kind:'formula',code:'SYNTH-OT',creationCompanyId:companyId,legacyRuleRef:null,legacyRuleId:null,revision:3,archivedAt:null,createdAt},versions:[{id:versionId,tenantId:companyId,patternId,kind:'formula',creationCompanyId:companyId,ordinal:1,revision:7,name:'Fictional Overtime',description:'',definition:{...pattern},digest:'fixture-digest',activatedAt:activated?createdAt:null,activatedBy:null,createdAt,companyIds:[companyId],status:activated?'active':'draft',effectiveFrom:null,states:[]}],assignments:[],writable:true};
}
const catalogues={en,ms,ta,th,vi:viMessages,zh};
function wrap(node:React.ReactNode,locale:keyof typeof catalogues='en') {return render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]}>{node}</NextIntlClientProvider>);}
function editor(activated=false) {const item=detail(activated);return wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={setup}/>);}
const words=en.overtimePatterns;
function tab(key:typeof OVERTIME_WORKSPACE_SECTIONS[number]) {const label=words.guided[key==='basic'?'general':key];fireEvent.click(screen.getByRole('tab',{name:new RegExp(label)}));return screen.getByRole('tabpanel',{name:new RegExp(label)});}

const single={id:companyId,currency:'MYR'};
/** The page asks before leaving once this hidden field differs from what the page opened with. */
const draftText=()=>(document.querySelector('input[name="overtimeDraft"]') as HTMLInputElement).value;
const posted=()=>JSON.parse(draftText());
beforeEach(()=>{cleanup();__resetUnsavedGuards();vi.clearAllMocks();mocks.preview.mockResolvedValue(readyPreview());mocks.save.mockResolvedValue({ok:true,value:{patternId,versionId,revision:8}});mocks.assign.mockResolvedValue({ok:true,value:{assignmentId:'assignment'}});mocks.choices.mockResolvedValue({ok:true,value:setup});});

const gradeA='00000000-0000-4000-8000-0000000000c1',gradeB='00000000-0000-4000-8000-0000000000c2',earning='00000000-0000-4000-8000-0000000000e1';
const dayEarning='00000000-0000-4000-8000-0000000000e2',noRateEarning='00000000-0000-4000-8000-0000000000e3',allowanceEarning='00000000-0000-4000-8000-0000000000e4';
const richSetup:OvertimePatternSetup={...setup,earningItems:[{id:earning,label:'Overtime Pay'}],payItems:[{id:earning,label:'OT15 · Overtime 1.5',pricedBy:'hours',overtimeCategory:true,appliedCompanyIds:null},{id:dayEarning,label:'OTD · Overtime by day',pricedBy:'days',overtimeCategory:true,appliedCompanyIds:[companyId]},{id:noRateEarning,label:'OVERTIME · Overtime',pricedBy:null,overtimeCategory:true,appliedCompanyIds:null},{id:allowanceEarning,label:'ALW · Hourly allowance',pricedBy:'hours',overtimeCategory:false,appliedCompanyIds:null}],choices:{...setup.choices,dayType:[{id:'workday',label:'Workday'}],gradeId:[{id:gradeA,label:'Executive'},{id:gradeB,label:'Non-Executive'}]}};
const futureDate='2099-12-01';
function readyPreview(overrides:Record<string,unknown>={}) {return {ok:true,value:{asOf:todayInKualaLumpur(),matched:{count:2,capped:false},unmatched:{count:5,capped:false},scheduleGroup:{employees:{count:0,capped:false},groups:[]},conflicts:[],mayOverlap:[],rows:[{employmentId:employeeId,employeeCode:'SYNTH-01',name:'Fictional Employee',companyId,companyName:'Fictional Company',gradeName:'Executive',employmentType:'permanent'}],nextCursor:null,issues:[],ready:true,...overrides}};}
function draftDetail(planned:unknown=null) {const item=detail();item.versions[0]={...item.versions[0],definition:{...pattern,rates:[]},plannedEligibility:planned};return item;}
/** The same draft with Calculation Rules already saved (67038202: a draft without them cannot be switched on before it is saved once). */
const SAVED_RULES={beforeShift:false,afterShift:true,splitAtMidnight:false,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'down',step:15}} as const;
function rulesDraft(planned:unknown=null,more:Record<string,unknown>={}) {const item=draftDetail(planned);item.versions[0]={...item.versions[0],definition:{...pattern,rates:[],calculationRules:{...SAVED_RULES,...more}} as never};return item;}

describe('Overtime Pattern editor (board 4197534a)',()=>{
 it('moves freely between General Settings, Eligibility and Preview without a Code or Name and keeps what was typed',()=>{
  wrap(<OvertimeWorkspace detail={null} setup={richSetup} newPatternCompany={single}/>);
  expect(screen.getAllByRole('tab')).toHaveLength(4);
  fireEvent.change(screen.getByLabelText(words.guided.patternName),{target:{value:'Kept name'}});
  fireEvent.click(screen.getByRole('tab',{name:new RegExp(words.guided.preview)}));
  expect(screen.getByRole('tabpanel',{name:new RegExp(words.guided.preview)})).toBeVisible();
  fireEvent.click(screen.getByRole('tab',{name:new RegExp(words.guided.eligibility)}));
  expect(screen.getByRole('tabpanel',{name:new RegExp(words.guided.eligibility)})).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:words.guided.back}));
  expect(screen.getByLabelText(words.guided.patternName)).toHaveValue('Kept name');
  expect(screen.queryByText(words.guided.completeGeneral)).toBeNull();
 });
 it('labels the code field Overtime Pattern Code and saves a draft with only the Code and Name',async()=>{
  wrap(<OvertimeWorkspace detail={null} setup={richSetup} newPatternCompany={null}/>);
  expect(screen.getByLabelText(words.guided.patternLabel)).toBeInTheDocument();expect(words.guided.patternLabel).toMatch(/Overtime Pattern Code/);
  // The browser asks for the required Code and Name before submitting; nothing is posted without them.
  expect(screen.getByLabelText(words.guided.patternLabel)).toBeRequired();expect(screen.getByLabelText(words.guided.patternName)).toBeRequired();
  fireEvent.click(screen.getByRole('button',{name:words.saveDraft}));
  await new Promise(resolve=>setTimeout(resolve,0));expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(words.guided.patternLabel),{target:{value:'OT001'}});
  fireEvent.change(screen.getByLabelText(words.guided.patternName),{target:{value:'Standard Overtime'}});
  fireEvent.click(screen.getByRole('button',{name:words.saveDraft}));
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce());
  const input=mocks.save.mock.calls[0][0];
  expect(input.draft).toMatchObject({code:'OT001',name:'Standard Overtime',companyIds:[],plannedEligibility:{v:1,criteria:{},employmentIds:[],priority:100,from:null}});
  expect(input.draft.settings.rows).toHaveLength(1);
 });
 it('shows a starting template as one editable minute range and offers every Overtime Pay Item whatever the unit (948d1662, b6acf424)',()=>{
  wrap(<OvertimeWorkspace detail={null} setup={richSetup} starterKey="ot20" newPatternCompany={single}/>);
  const table=words.settingsTable,row=(key:keyof typeof table.aria,n:number)=>screen.getByLabelText(table.aria[key].replace('{row}',String(n)));
  expect(screen.getByRole('heading',{name:table.title})).toBeVisible();
  expect(screen.getByLabelText(words.guided.patternName)).toHaveValue('OT 2.0');
  for(const column of Object.values(table.columns).filter(text=>text!==table.columns.remove))expect(screen.getByRole('columnheader',{name:column})).toBeInTheDocument();
  for(const removed of ['OT Rate','PH rate','Hourly rate','Paid in Payroll as'])expect(screen.queryByText(removed)).toBeNull();
  expect(row('from',1)).toHaveValue('0');expect(row('unit',1)).toHaveValue('');
  fireEvent.change(row('unit',1),{target:{value:'hours'}});
  // b6acf424: chosen by Payroll Category, never by unit; each option says how Payroll prices it.
  const hourOptions=within(row('payItem',1) as HTMLElement).getAllByRole('option').map(option=>option.textContent);
  expect(hourOptions).toEqual([table.choosePayItem,'OT15 · Overtime 1.5 (per hour)','OTD · Overtime by day (per day)','OVERTIME · Overtime (no rate set)']);
  fireEvent.change(row('payItem',1),{target:{value:earning}});
  // A unit change keeps the chosen item and says how it is converted.
  fireEvent.change(row('unit',1),{target:{value:'days'}});
  expect(row('payItem',1)).toHaveValue(earning);
  expect(screen.getByText(table.dayHours)).toBeVisible();
  expect(screen.getByText(table.rowNotice.convertNeedsDayHours.replace('{item}','OT15 · Overtime 1.5').replace('{unit}',table.units.hours))).toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText('8'),{target:{value:'8'}});
  expect(screen.getByText('Posted to OT15 · Overtime 1.5 as hours: 1 day = 8 hours.')).toBeInTheDocument();
  fireEvent.change(row('unit',1),{target:{value:'hours'}});fireEvent.change(row('payItem',1),{target:{value:dayEarning}});
  expect(screen.getByText('Posted to OTD · Overtime by day as days: 8 hours = 1 day.')).toBeInTheDocument();
  fireEvent.change(screen.getByPlaceholderText('8'),{target:{value:''}});
  expect(screen.getByText(table.problems.dayHours)).toBeInTheDocument();
  // An item with no rate can be chosen but is flagged.
  fireEvent.change(row('payItem',1),{target:{value:noRateEarning}});
  expect(screen.getByText(table.rowNotice.noRate.replace('{item}','OVERTIME · Overtime'))).toBeInTheDocument();
  fireEvent.change(row('unit',1),{target:{value:'days'}});
  fireEvent.change(row('to',1),{target:{value:'59'}});
  fireEvent.click(screen.getByRole('button',{name:table.addRow}));
  expect(row('from',2)).toHaveValue('60');expect(row('to',2)).toHaveValue('');
  fireEvent.change(row('remark',2),{target:{value:'Paid in hours'}});
  const draft=posted();
  expect(draft.settings.rows[1]).toEqual({from:'60',to:'',rounding:'none',roundTo:'',unit:'',earningItemId:'',remark:'Paid in hours'});
  expect(screen.getByText(table.problems.dayHours)).toBeInTheDocument();
 });
 it('keeps a saved Pay Item outside the Overtime category, flagged (b6acf424)',()=>{
  const item=detail();
  item.versions[0]={...item.versions[0],definition:{...pattern,rates:[{id:'ot_ranges',name:'Overtime Settings',description:'',priority:0,when:{id:'ot_ranges_all',type:'constant',value:true},timeBand:null,accumulation:'day',tierMode:'whole',tiers:[
   {id:'ot_ranges_0',from:'0',to:null,payment:{method:'quantity',unit:'hours'},mapping:{earningItemId:allowanceEarning,currency:'MYR'}},
  ]}]}};
  wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  const select=screen.getByLabelText(words.settingsTable.aria.payItem.replace('{row}','1'));
  expect(select).toHaveValue(allowanceEarning);
  expect(within(select as HTMLElement).getByRole('option',{name:'ALW · Hourly allowance (per hour) (not in the Overtime category)'})).toBeInTheDocument();
 });
 it('leaves Round To blank and disabled with No Rounding, clears a typed interval and saves none (b6acf424)',()=>{
  wrap(<OvertimeWorkspace detail={null} setup={richSetup} starterKey="ot20" newPatternCompany={single}/>);
  const table=words.settingsTable,row=(key:keyof typeof table.aria)=>screen.getByLabelText(table.aria[key].replace('{row}','1'));
  expect(row('roundTo')).toBeDisabled();expect(row('roundTo')).toHaveValue('');expect(row('roundTo')).not.toHaveAttribute('placeholder');
  fireEvent.change(row('rounding'),{target:{value:'up'}});
  expect(row('roundTo')).toBeEnabled();
  expect(screen.getByText(table.problems.roundTo)).toBeInTheDocument();
  fireEvent.change(row('roundTo'),{target:{value:'15'}});
  expect(posted().settings.rows[0]).toMatchObject({rounding:'up',roundTo:'15'});
  fireEvent.change(row('rounding'),{target:{value:'none'}});
  expect(row('roundTo')).toBeDisabled();expect(row('roundTo')).toHaveValue('');
  expect(posted().settings.rows[0]).toMatchObject({rounding:'none',roundTo:''});
 });
 it('previews how one day of overtime is posted: range, rounded minutes, quantity and Pay Item (948d1662)',async()=>{
  const item=detail();
  item.versions[0]={...item.versions[0],definition:{...pattern,eligibility:{id:'days',type:'group',logic:'and',children:[{id:'day_type',type:'selection',field:'dayType',operator:'in',values:['workday']}]},rates:[{id:'ot_ranges',name:'Overtime Settings',description:'',priority:0,when:{id:'ot_ranges_all',type:'constant',value:true},timeBand:null,accumulation:'day',tierMode:'whole',tiers:[
   {id:'ot_ranges_0',from:'0',to:'60',payment:{method:'quantity',unit:'hours'},mapping:{earningItemId:earning,currency:'MYR'},rounding:{step:'60',mode:'down'}},
   {id:'ot_ranges_1',from:'60',to:null,payment:{method:'quantity',unit:'hours'},mapping:{earningItemId:earning,currency:'MYR'},rounding:{step:'30',mode:'down'}},
  ]}]}};
  wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  const panel=tab('preview'),posting=words.settingsTable.posting;
  await waitFor(()=>expect(mocks.preview).toHaveBeenCalled());
  const section=within(panel).getByRole('region',{name:posting.title});
  // 45 minutes falls into 0 to 59 and rounds down to nothing.
  expect(within(section).getByText(posting.nothingPosted)).toBeInTheDocument();
  fireEvent.change(within(section).getByLabelText(posting.minutes),{target:{value:'119'}});
  expect(within(section).getByText('60 to '+posting.noLimit)).toBeInTheDocument();
  expect(within(section).getByText('90 minutes')).toBeInTheDocument();
  expect(within(section).getByText('1.50 '+words.settingsTable.units.hours)).toBeInTheDocument();
  expect(within(section).getByText('OT15 · Overtime 1.5')).toBeInTheDocument();
 });
 it('shows a saved definition the table cannot express read-only instead of rewriting it',()=>{
  const item=detail();wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  expect(screen.getByText(words.settingsTable.custom)).toBeVisible();
  expect(screen.queryByLabelText(words.settingsTable.aria.from.replace('{row}','1'))).toBeNull();
 });
 it('summarises Eligibility in plain words and posts the chosen companies and criteria',async()=>{
  const item=draftDetail({v:1,criteria:{gradeId:[gradeA,gradeB]},employmentIds:[],priority:100,from:futureDate});
  wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  const panel=tab('eligibility');
  expect(within(panel).getByText(/SYNTH-OT applies to employees of Fictional Company whose Job grade is Executive or Non-Executive/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:words.saveDraft}));
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0][0]).toMatchObject({patternId,versionId,expectedRevision:7,draft:{companyIds:[companyId],plannedEligibility:{criteria:{gradeId:[gradeA,gradeB]},from:futureDate}}});
 });
 it('previews who matches and activates from the Applies from date only when every check passes',async()=>{
  mocks.preview.mockResolvedValue(readyPreview());mocks.activate.mockResolvedValue({ok:true,value:{versionId,effectiveFrom:futureDate,assignmentIds:[],navigate:'/next'}});
  const item=rulesDraft({v:1,criteria:{},employmentIds:[],priority:100,from:futureDate});
  wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  const panel=tab('preview');
  await waitFor(()=>expect(mocks.preview).toHaveBeenCalledOnce());
  expect(mocks.preview.mock.calls[0][0]).toMatchObject({patternId,versionId,expectedRevision:7,companyIds:[companyId]});
  expect(await within(panel).findByText('Fictional Employee',{exact:false})).toBeInTheDocument();
  const activate=within(panel).getByRole('button',{name:words.editor.activateFrom.replace('{date}',futureDate)});
  await waitFor(()=>expect(activate).toBeEnabled());
  fireEvent.click(activate);
  await waitFor(()=>expect(mocks.activate).toHaveBeenCalledExactlyOnceWith({patternId,versionId,expectedRevision:7}));
  expect(mocks.push).toHaveBeenCalledWith('/next');
 });
 it('keeps Activate unavailable while a conflict is shown',async()=>{
  mocks.preview.mockResolvedValue(readyPreview({ready:false,conflicts:[{code:'OT002',name:'Special Overtime',employees:2}]}));
  const item=rulesDraft({v:1,criteria:{},employmentIds:[],priority:100,from:futureDate});
  wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  const panel=tab('preview');
  expect(await within(panel).findByText(/OT002 - Special Overtime/)).toBeVisible();
  expect(within(panel).getByRole('button',{name:words.editor.activateFrom.replace('{date}',futureDate)})).toBeDisabled();
  expect(mocks.activate).not.toHaveBeenCalled();
 });
 it('opens an activated version read-only and edits it through a new draft',async()=>{
  mocks.edit.mockResolvedValue({ok:true,value:{patternId,versionId:'00000000-0000-4000-8000-0000000000f1',revision:1,navigate:'/draft'}});
  const item=detail(true);wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  expect(screen.queryByRole('button',{name:words.saveDraft})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:words.editor.editActive}));
  await waitFor(()=>expect(mocks.edit).toHaveBeenCalledExactlyOnceWith({versionId,expectedPatternRevision:3}));
  expect(mocks.push).toHaveBeenCalledWith('/draft');
 });
 it('shows View read-only without Edit or Save',()=>{
  const item=draftDetail();wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup} readOnly/>);
  expect(screen.queryByRole('button',{name:words.saveDraft})).toBeNull();expect(screen.getByText(words.editor.viewOnly)).toBeVisible();
 });
 it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('renders all four steps with no missing message in %s',locale=>{
  const errors:unknown[]=[];
  render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]} onError={error=>errors.push(error)}><OvertimeWorkspace detail={null} setup={richSetup} starterKey="ot15" newPatternCompany={single}/></NextIntlClientProvider>);
  for(const key of ['general','eligibility','calculation','preview'] as const)expect(screen.getByRole('tab',{name:new RegExp(catalogues[locale].overtimePatterns.guided[key])})).toBeTruthy();
  expect(errors).toEqual([]);
 });
 it('refuses malformed saved drafts instead of replacing them with a new policy',()=>{
  const item=detail();item.versions[0].definition={rates:null};wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={setup}/>);
  expect(screen.getByText(words.malformedDraft)).toBeVisible();expect(mocks.save).not.toHaveBeenCalled();
 });
});

describe('Step 3 Calculation Rules (board 24f1f0c9)',()=>{
 const rules=words.calculationRules,setting=en.scheduleOvertimeSetting;
 it('orders the steps General Settings, Eligibility, Calculation Rules, Preview',()=>{
  expect(OVERTIME_WORKSPACE_SECTIONS).toEqual(['basic','eligibility','calculation','preview']);
  wrap(<OvertimeWorkspace detail={null} setup={richSetup} newPatternCompany={single}/>);
  expect(screen.getAllByRole('tab').map(item=>item.getAttribute('aria-label'))).toEqual(['1.'+words.guided.general,'2.'+words.guided.eligibility,'3.'+words.guided.calculation,'4.'+words.guided.preview]);
 });
 it('shows the starting values from the start, asks for no Add button and saves them with the draft (67038202)',async()=>{
  const item=draftDetail();wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  const panel=tab('calculation');
  expect(within(panel).queryByText(rules.notSet)).toBeNull();
  expect(within(panel).queryAllByRole('button')).toEqual([]);
  expect(panel.querySelector('[data-ot-rules-starting]')).toHaveTextContent('These are the starting values. They are saved with Save draft.');
  // The same starting values as a new Schedule > Overtime setting, and no deduction.
  expect(posted().definition.calculationRules).toEqual({beforeShift:false,afterShift:true,splitAtMidnight:false,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'down',step:15}});
  expect(within(panel).getByRole('checkbox',{name:new RegExp('^'+setting.afterShift)})).toBeChecked();
  expect(within(panel).getByRole('checkbox',{name:new RegExp('^'+setting.beforeShift)})).not.toBeChecked();
  fireEvent.click(within(panel).getByRole('checkbox',{name:new RegExp('^'+setting.beforeShift)}));
  fireEvent.click(within(panel).getByRole('checkbox',{name:new RegExp('^'+setting.offsetLateness)}));
  fireEvent.click(within(panel).getByRole('checkbox',{name:new RegExp('^'+setting.showLatenessException)}));
  fireEvent.change(within(panel).getByLabelText(setting.roundingMethod),{target:{value:'up'}});
  fireEvent.change(within(panel).getByLabelText(new RegExp('^'+setting.roundingStep)),{target:{value:'45'}});
  const expected={beforeShift:true,afterShift:true,splitAtMidnight:false,offsetLateness:true,showLatenessExceptionAfterOffset:true,rounding:{mode:'up',step:45}};
  expect(posted().definition.calculationRules).toEqual(expected);
  // Turning the offset off clears its dependent exception; None has no step.
  fireEvent.click(within(panel).getByRole('checkbox',{name:new RegExp('^'+setting.offsetLateness)}));
  fireEvent.change(within(panel).getByLabelText(setting.roundingMethod),{target:{value:'none'}});
  expect(posted().definition.calculationRules).toEqual({...expected,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'none',step:null}});
  expect(within(panel).getByLabelText(new RegExp('^'+setting.roundingStep))).toBeDisabled();
  fireEvent.click(screen.getAllByRole('button',{name:words.saveDraft})[0]);
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0][0].draft.definition.calculationRules).toEqual({...expected,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'none',step:null}});
  // Saved: they are no longer starting values.
  await waitFor(()=>expect(panel.querySelector('[data-ot-rules-starting]')).toBeNull());
 });
 it('lets an untouched draft be left without a warning, but not be switched on before its rules are saved (67038202)',async()=>{
  const item=draftDetail({v:1,criteria:{},employmentIds:[],priority:100,from:futureDate});
  wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  const opened=draftText();
  const panel=tab('preview'),activate=within(panel).getByRole('button',{name:words.editor.activateFrom.replace('{date}',futureDate)});
  await waitFor(()=>expect(mocks.preview).toHaveBeenCalled());
  expect(await within(panel).findByText('Fictional Employee',{exact:false})).toBeInTheDocument();
  expect(activate).toBeDisabled();
  expect(within(panel).getByText(words.previewStep.unsaved)).toBeInTheDocument();
  expect(draftText()).toBe(opened);
  fireEvent.click(within(panel).getByRole('button',{name:words.saveDraft}));
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0][0].draft.definition.calculationRules).toEqual(SAVED_RULES);
  await waitFor(()=>expect(activate).toBeEnabled());
  expect(within(panel).queryByText(words.previewStep.unsaved)).toBeNull();
 });
 it('says that an activated version without rules has none, and never shows starting values there (67038202)',()=>{
  const item=detail(true);wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  const panel=tab('calculation');
  expect(within(panel).getByText(rules.notSet)).toBeVisible();
  expect(within(panel).queryAllByRole('checkbox')).toEqual([]);
  expect(panel.querySelector('[data-ot-minute-deduction]')).toBeNull();
  expect(within(tab('preview')).getByText(rules.notSet)).toBeInTheDocument();
 });
 it('shows saved rules read-only on an activated pattern and summarises them on Preview',()=>{
  const item=detail(true);item.versions[0]={...item.versions[0],definition:{...pattern,calculationRules:{beforeShift:false,afterShift:true,splitAtMidnight:true,offsetLateness:false,showLatenessExceptionAfterOffset:false,rounding:{mode:'down',step:30}}}};
  wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  const panel=tab('calculation');
  expect(within(panel).getByRole('checkbox',{name:new RegExp('^'+setting.splitAtMidnight)})).toBeChecked();
  expect(within(panel).getByRole('checkbox',{name:new RegExp('^'+setting.splitAtMidnight)})).toBeDisabled();
  expect(within(panel).queryAllByRole('button')).toEqual([]);
  expect(panel.querySelector('[data-ot-rules-starting]')).toBeNull();
  const preview=tab('preview');
  expect(within(preview).getByText(`${setting.afterShift} · ${setting.splitAtMidnight} · ${setting.roundDown} · ${setting.stepMinutes.replace('{n}','30')}`)).toBeInTheDocument();
 });
});

describe('Overtime Minute Deduction in Step 3 (board 67038202)',()=>{
 const text=words.calculationRules.deduction;
 const box=(panel:HTMLElement,name:string)=>within(panel).getByRole('checkbox',{name});
 const open=(item=rulesDraft())=>{wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);return tab('calculation');};
 const fill=(panel:HTMLElement,minutes:string,upTo?:string)=>{
  fireEvent.change(within(panel).getByRole('textbox',{name:text.minutes}),{target:{value:minutes}});
  if(upTo!==undefined)fireEvent.change(within(panel).getByRole('textbox',{name:text.upToMinutes}),{target:{value:upTo}});
 };
 const save=()=>fireEvent.click(screen.getAllByRole('button',{name:words.saveDraft})[0]);
 it('uses the words that were approved',()=>{
  expect(text).toMatchObject({title:'Overtime Minute Deduction',enable:'Enable Overtime Minute Deduction',condition:'Deduction Condition',
   upTo:'Deduct only when overtime duration is within the specified limit',always:'Always deduct regardless of overtime duration',
   minutes:'Deduction Minutes',upToMinutes:'Maximum Applicable Overtime Duration',
   confirm:'Employees take these minutes as a break and do not work them.',
   confirmHint:'Overtime that is worked must be paid. If someone works through the break, add those minutes as overtime in Payroll.'});
 });
 it('is off by default, shows only its tick box and changes nothing that is saved',()=>{
  const panel=open();
  expect(box(panel,text.enable)).not.toBeChecked();
  expect(panel.querySelector('[data-ot-minute-deduction]')).toHaveAttribute('data-ot-minute-deduction','off');
  expect(within(panel).queryAllByRole('textbox')).toEqual([]);expect(within(panel).queryAllByRole('radio')).toEqual([]);
  expect(posted().definition.calculationRules).toEqual(SAVED_RULES);
  expect(Object.hasOwn(posted().definition.calculationRules,'minuteDeduction')).toBe(false);
  const opened=draftText();
  // Ticked and cleared again: the page holds exactly what it opened with.
  fireEvent.click(box(panel,text.enable));expect(draftText()).not.toBe(opened);
  fireEvent.click(box(panel,text.enable));expect(draftText()).toBe(opened);
 });
 it('posts the complete setting: with a limit, and without one',async()=>{
  const panel=open();
  fireEvent.click(box(panel,text.enable));
  expect(within(panel).getByRole('radio',{name:text.upTo})).toBeChecked();
  fill(panel,'30','180');fireEvent.click(box(panel,text.confirm));
  expect(posted().definition.calculationRules).toEqual({...SAVED_RULES,minuteDeduction:{condition:'upTo',minutes:30,upToMinutes:180,breakConfirmed:true}});
  // Without a limit the maximum is neither shown nor posted; it comes back when the first condition is chosen again.
  fireEvent.click(within(panel).getByRole('radio',{name:text.always}));
  expect(within(panel).queryByRole('textbox',{name:text.upToMinutes})).toBeNull();
  expect(posted().definition.calculationRules.minuteDeduction).toEqual({condition:'always',minutes:30,breakConfirmed:true});
  fireEvent.click(within(panel).getByRole('radio',{name:text.upTo}));
  expect(within(panel).getByRole('textbox',{name:text.upToMinutes})).toHaveValue('180');
  save();await waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce());
  expect(mocks.save.mock.calls[0][0].draft.definition.calculationRules.minuteDeduction).toEqual({condition:'upTo',minutes:30,upToMinutes:180,breakConfirmed:true});
 });
 it('keeps what was typed when the box is cleared, and posts none of it',()=>{
  const panel=open(rulesDraft(null,{minuteDeduction:{condition:'upTo',minutes:30,upToMinutes:180,breakConfirmed:true}})),opened=draftText();
  expect(box(panel,text.enable)).toBeChecked();expect(box(panel,text.confirm)).toBeChecked();
  expect(within(panel).getByRole('textbox',{name:text.minutes})).toHaveValue('30');
  fireEvent.click(box(panel,text.enable));
  expect(within(panel).queryAllByRole('textbox')).toEqual([]);
  expect(posted().definition.calculationRules).toEqual(SAVED_RULES);expect(draftText()).not.toBe(opened);
  fireEvent.click(box(panel,text.enable));
  expect(within(panel).getByRole('textbox',{name:text.minutes})).toHaveValue('30');expect(within(panel).getByRole('textbox',{name:text.upToMinutes})).toHaveValue('180');
  expect(posted().definition.calculationRules.minuteDeduction).toEqual({condition:'upTo',minutes:30,upToMinutes:180,breakConfirmed:true});
  expect(draftText()).toBe(opened);
 });
 it('refuses to save an unfinished deduction from any step, opens Step 3 and marks what is missing',async()=>{
  const panel=open(),opened=draftText();
  fireEvent.click(box(panel,text.enable));fill(panel,'30');
  expect(draftText()).not.toBe(opened);
  // Typed but unfinished: nothing is marked before the first save, and the posted draft has no half setting.
  expect(panel.querySelector('[aria-invalid="true"]')).toBeNull();
  expect(Object.hasOwn(posted().definition.calculationRules,'minuteDeduction')).toBe(false);
  tab('general');save();
  await waitFor(()=>expect(screen.getByRole('tabpanel',{name:new RegExp(words.guided.calculation)})).toBeVisible());
  expect(mocks.save).not.toHaveBeenCalled();
  expect(screen.getByText(text.incomplete)).toBeInTheDocument();
  const limit=within(panel).getByRole('textbox',{name:text.upToMinutes});
  expect(limit).toBeInvalid();expect(limit).toHaveFocus();expect(limit).toHaveAccessibleDescription('Enter a whole number from 1 to 1440.');
  expect(within(panel).getByRole('textbox',{name:text.minutes})).not.toBeInvalid();
  expect(box(panel,text.confirm)).toBeInvalid();expect(within(panel).getByText(text.confirmError)).toBeVisible();
  // Each mark goes as its field is completed; then the draft can be saved.
  fill(panel,'30','180');expect(limit).not.toBeInvalid();
  fireEvent.click(box(panel,text.confirm));expect(within(panel).queryByText(text.confirmError)).toBeNull();
  save();await waitFor(()=>expect(mocks.save).toHaveBeenCalledOnce());
 });
 it.each(['0','1441','12.5','-5','abc',''])('does not take %j as a number of minutes',value=>{
  const panel=open();
  fireEvent.click(box(panel,text.enable));fill(panel,value,'180');fireEvent.click(box(panel,text.confirm));
  save();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(within(panel).getByRole('textbox',{name:text.minutes})).toBeInvalid();
 });
 it('cannot be saved without the tick that the break is not worked',()=>{
  const panel=open();
  fireEvent.click(box(panel,text.enable));fill(panel,'30','180');save();
  expect(mocks.save).not.toHaveBeenCalled();
  expect(box(panel,text.confirm)).toHaveFocus();expect(box(panel,text.confirm)).toBeRequired();
  expect(box(panel,text.confirm)).toHaveAccessibleDescription(new RegExp(text.confirmError));
 });
 it('says so when a day within the limit would pay nothing',()=>{
  const panel=open();
  fireEvent.click(box(panel,text.enable));fill(panel,'60','60');
  expect(within(panel).getByText('The deduction is not below the limit, so a day with up to 60 minutes of overtime pays nothing.')).toBeVisible();
  fill(panel,'59','60');
  expect(within(panel).queryByText(/pays nothing/)).toBeNull();
 });
 it('shows a saved deduction read-only on an activated pattern and in the Preview summary',()=>{
  const item=detail(true);item.versions[0]={...item.versions[0],definition:{...pattern,calculationRules:{...SAVED_RULES,minuteDeduction:{condition:'always',minutes:30,breakConfirmed:true}}} as never};
  const panel=open(item as never);
  expect(box(panel,text.enable)).toBeChecked();expect(box(panel,text.enable)).toBeDisabled();
  expect(within(panel).getByRole('radio',{name:text.always})).toBeChecked();expect(within(panel).getByRole('radio',{name:text.always})).toBeDisabled();
  expect(within(panel).getByRole('textbox',{name:text.minutes})).toBeDisabled();expect(box(panel,text.confirm)).toBeDisabled();
  const line=en.attendance.minuteDeduction;
  expect(within(tab('preview')).getByText(new RegExp(`${line.label}: .*30 minutes`))).toBeInTheDocument();
 });
 it('previews one day after the deduction, and asks to complete it first',async()=>{
  const item=rulesDraft(null,{minuteDeduction:{condition:'upTo',minutes:30,upToMinutes:180,breakConfirmed:true}});
  item.versions[0]={...item.versions[0],definition:{...(item.versions[0].definition as object),eligibility:{id:'days',type:'group',logic:'and',children:[{id:'day_type',type:'selection',field:'dayType',operator:'in',values:['workday']}]},rates:[{id:'ot_ranges',name:'Overtime Settings',description:'',priority:0,when:{id:'ot_ranges_all',type:'constant',value:true},timeBand:null,accumulation:'day',tierMode:'whole',tiers:[
   {id:'ot_ranges_0',from:'0',to:null,payment:{method:'quantity',unit:'hours'},mapping:{earningItemId:earning,currency:'MYR'},rounding:{step:'30',mode:'down'}},
  ]}]} as never};
  wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/>);
  const panel=tab('preview'),posting=words.settingsTable.posting,section=within(panel).getByRole('region',{name:posting.title});
  const minutes=within(section).getByLabelText(posting.minutes),value=(label:string)=>within(section).getByText(label).nextElementSibling;
  // 180 pays 150 and 181 pays 181; the range then rounds 181 down to 180.
  fireEvent.change(minutes,{target:{value:'180'}});
  expect(value(posting.afterDeduction)).toHaveTextContent(/^150 minutes/);expect(value(posting.rounded)).toHaveTextContent('150 minutes');
  fireEvent.change(minutes,{target:{value:'181'}});
  expect(value(posting.afterDeduction)).toHaveTextContent(/^181 minutes/);expect(value(posting.rounded)).toHaveTextContent('180 minutes');
  fireEvent.click(box(tab('calculation'),text.confirm));
  expect(within(tab('preview')).getByText(posting.deductionIncomplete)).toBeInTheDocument();
 });
 it.each(Object.keys(catalogues) as (keyof typeof catalogues)[])('shows the open box in %s with no missing message',locale=>{
  const errors:unknown[]=[],item=rulesDraft(null,{minuteDeduction:{condition:'upTo',minutes:30,upToMinutes:30,breakConfirmed:true}});
  render(<NextIntlClientProvider locale={locale} messages={catalogues[locale]} onError={error=>errors.push(error)}><OvertimeWorkspace detail={item} version={item.versions[0]} setup={richSetup}/></NextIntlClientProvider>);
  const local=catalogues[locale].overtimePatterns.calculationRules.deduction;
  fireEvent.click(screen.getByRole('tab',{name:new RegExp(catalogues[locale].overtimePatterns.guided.calculation)}));
  for(const label of [local.enable,local.confirm])expect(screen.getByRole('checkbox',{name:label})).toBeVisible();
  for(const label of [local.upTo,local.always])expect(screen.getByRole('radio',{name:label})).toBeVisible();
  for(const label of [local.minutes,local.upToMinutes])expect(screen.getByRole('textbox',{name:label})).toBeVisible();
  fireEvent.click(screen.getByRole('tab',{name:new RegExp(catalogues[locale].overtimePatterns.guided.preview)}));
  expect(errors).toEqual([]);
 });
});

describe('selectable nested formula and condition controls',()=>{
 it('adds grouped AND/OR conditions through typed controls',()=>{
  function Harness(){const [value,setValue]=useState<OvertimeCondition>({id:'root',type:'group',logic:'and',children:[]});return <ConditionControl value={value} onChange={setValue} currency="MYR" choices={setup.choices}/>;}
  wrap(<Harness/>);fireEvent.click(screen.getByRole('button',{name:words.addGroup}));
  expect(screen.getAllByLabelText(words.match)).toHaveLength(2);
  fireEvent.change(screen.getAllByLabelText(words.match)[1],{target:{value:'or'}});expect(screen.getAllByLabelText(words.match)[1]).toHaveValue('or');
  expect(screen.queryByRole('textbox')).toBeNull();
 });
 it('offers IF/ELSE and exact decimal inputs without a code editor',()=>{
  function Harness(){const [value,setValue]=useState<OvertimeExpression>({id:'root',type:'literal',unit:'money',value:'',currency:'MYR'});return <ExpressionControl label={words.amount} value={value} onChange={setValue} currency="MYR"/>;}
  wrap(<Harness/>);fireEvent.change(screen.getByLabelText(words.operation),{target:{value:'if'}});
  expect(screen.getByRole('group',{name:words.then})).toBeTruthy();expect(screen.getByRole('group',{name:words.else})).toBeTruthy();
  fireEvent.change(screen.getAllByLabelText(words.decimalValue)[0],{target:{value:'0.100001'}});expect(screen.getAllByLabelText(words.decimalValue)[0]).toHaveValue('0.100001');
  expect(document.querySelector('textarea')).toBeNull();
 });
 it('formats recorded money without a floating point conversion',()=>{
  expect(overtimeMoneyText('12345678901234567',2,'MYR')).toBe('MYR 123456789012345.67');
  expect(overtimeMoneyText('0',2,'MYR')).toBe('MYR 0.00');expect(overtimeMoneyText('bad',2,'MYR')).toBe('—');
 });
 it('shows refused preview issues and trace without inventing a zero result',()=>{
  wrap(<OvertimeCalculationResult pattern={pattern} result={{status:'refused',source:{tenantId:companyId,employmentId:employeeId,attendanceId:patternId,date:todayInKualaLumpur(),inputDigest:'input',approvalDigest:'approval'},patternVersionId:versionId,assignmentId:'assignment',transferable:false,issues:[{code:'unknown',path:'rawMinutes',severity:'error',detail:'Synthetic missing fact'}],trace:[{kind:'field',id:'input',data:{rawMinutes:{state:'unknown',reason:'missing'}}}]}}/>);
  expect(screen.getByText(words.errors.unknown)).toBeVisible();expect(screen.queryByText('MYR 0.00')).toBeNull();
  expect(screen.getByText(words.traceKinds.field+' · 1')).toBeTruthy();
 });
});

// 2f803985 — a legacy (Schedule Group) pattern shows its relocated band editor instead of a pointer back.
describe('legacy Schedule Group pattern',()=>{
 const legacy=():OvertimePatternDetail=>{const item=detail(true);return {...item,writable:false,pattern:{...item.pattern,kind:'legacy',code:null,creationCompanyId:null,legacyRuleRef:companyId,legacyRuleId:companyId}};};
 it('renders the server band editor as its General Settings, and only the pointer without one',()=>{
  const item=legacy();
  wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={setup} legacyEditor={<section aria-label="relocated bands"><p>Band editor</p></section>}/>);
  expect(screen.getByRole('region',{name:'relocated bands'})).toBeVisible();
  expect(screen.queryByText(words.legacyLink)).toBeNull();expect(screen.queryByRole('tablist')).toBeNull();
  cleanup();
  wrap(<OvertimeWorkspace detail={item} version={item.versions[0]} setup={setup}/>);
  expect(screen.getByText(words.legacyLink)).toBeVisible();
 });
});
