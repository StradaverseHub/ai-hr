vi.mock('../components/derived-organisation-fields',()=>({useDerivedOrganisation:()=>({data:{status:'legacy',managed:false},loading:false,failed:false}),DerivedOrganisationFields:()=>null}));
/**
 * 9d152a92 — the 5-choice rule on Movement New Event and Edit Event, PROVED BY RENDERING (this replaces de4294b2's
 * rule that every Company and Employment Type stayed native and every placement list was always searchable).
 *
 * The rule: fewer than 5 choices is a plain <select>; 5 or more opens with a search box. The blank row ("Select…",
 * "Leave unchanged", "Not set"), "None" (__clear__) and a stored value no longer offered are shown but never counted.
 * A list that remounts on a company change decides again.
 *
 * Fixtures are chosen to sit on both sides of the line: 5 departments, business units and companies (searchable);
 * 4 positions (plain, even with "None" making 5 rows), 2 locations, grades and the south company's 2 departments
 * (plain). Every list is supplied out of order and the expected order is written out by hand (de4294b2's A to Z),
 * never recomputed with the code's own sort. The posted value is always the id. Fictional data only.
 */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import type {ReactNode} from 'react';
import messages from '../messages/en.json';
import {PERSONNEL_FIELDS} from '../lib/personnel-field-registry';
import {todayInKualaLumpur} from '../lib/hr-date';
import {choiceLabels,choiceValue,isSearchableChoice,pickOption} from './helpers/choice-select';
const actions=vi.hoisted(()=>({createMovementEventAction:vi.fn(async (_data:FormData)=>{}),editMovementEventAction:vi.fn(async (_data:FormData)=>{}),saveMovementPageAction:vi.fn(async ()=>null)}));
vi.mock('../app/admin/personnel/[employmentId]/actions',()=>actions);
vi.mock('../app/admin/personnel/[employmentId]/rehire-actions',()=>({rehireEmploymentAction:vi.fn(async ()=>null)}));
import {MovementNewEvent,type MovementCurrentValues} from '../app/admin/personnel/[employmentId]/movement-new-event';
import {HistoryMovementEditForm} from '../app/admin/personnel/[employmentId]/history-movement-edit-form';
import type {HistoryValues} from '../core/movement-history';

afterEach(()=>{cleanup();vi.clearAllMocks();});
const form=messages.people.detail.movement.form;
const legacySuffix=messages.people.detail.optionLegacySuffix;
const wrap=(ui:ReactNode)=>render(<NextIntlClientProvider locale="en" messages={messages} onError={e=>{throw e;}}>{ui}</NextIntlClientProvider>);
const north={
  departments:[{id:'dept-wh',name:'Warehouse'},{id:'dept-acc',name:'Accounts'},{id:'dept-log',name:'Logistics'},{id:'dept-cc',name:'Customer Care'},{id:'dept-hr',name:'Human Resources'}],
  positions:[{id:'pos-t',name:'Technician'},{id:'pos-a',name:'Analyst'},{id:'pos-m',name:'Merchandiser'},{id:'pos-d',name:'Driver'}],
  businessUnits:[{id:'bu-r',name:'Retail'},{id:'bu-c',name:'Corporate'},{id:'bu-w',name:'Wholesale'},{id:'bu-o',name:'Online'},{id:'bu-e',name:'Export'}],
  locations:[{id:'loc-p',name:'Penang Fictional'},{id:'loc-i',name:'Ipoh Fictional'}],
};
const south={departments:[{id:'dept-s-z',name:'Zeta Yard'},{id:'dept-s-b',name:'Bay Office'}],positions:[],businessUnits:[],locations:[]};
const empty={departments:[],positions:[],businessUnits:[],locations:[]};
// Five companies, supplied in the order the server sends them (Company keeps that order; it is not sorted).
const companies=[{id:'north',name:'Fictional North'},{id:'south',name:'Fictional South'},{id:'west',name:'Fictional West'},{id:'east',name:'Fictional East'},{id:'central',name:'Fictional Central'}];
const orgByCompany={north,south,west:empty,east:empty,central:empty};
const current:MovementCurrentValues={companyId:'north',companyName:'Fictional North',departmentId:'dept-acc',positionId:null,businessUnitId:null,locationId:null,
  employmentType:'full_time',gradeId:null,managerEmploymentId:null,basicSalary:'3000.00',currency:'MYR',payMode:'monthly',paymentTerm:'monthly',
  orgDivision:null,employmentCategory:null,orgRegion:null,orgBranch:null,orgTeam:null,orgSection:null,orgLine:null,orgBase:null};
const profileOptions:Record<string,{value:string;label:string}[]>={};
for(const field of PERSONNEL_FIELDS)if(field.allowedValuesOwner?.startsWith('profile_option:'))profileOptions[field.allowedValuesOwner.slice(15)]=[];
profileOptions.division=[{value:'div-w',label:'West'},{value:'div-e',label:'East'},{value:'div-n',label:'North'}];
profileOptions.region=[{value:'reg-s',label:'Southern'},{value:'reg-c',label:'Central'},{value:'reg-n',label:'Northern'},{value:'reg-e',label:'Eastern'},{value:'reg-b',label:'Borneo'}];
const base={employmentId:'fictional-subject',today:todayInKualaLumpur(),isBlacklisted:false,current,...north,
  grades:[{id:'grade-c',name:'Grade C'},{id:'grade-a',name:'Grade A'}],
  managers:[{id:'mgr-y',name:'Fictional Yusof',companyId:'north'},{id:'mgr-b',name:'Fictional Bala',companyId:'north'},{id:'mgr-s',name:'Fictional Siti',companyId:'south'}],
  employmentTypes:[{value:'full_time',label:'Full time'},{value:'contract',label:'Contract'}],profileOptions,terminationReasons:[],cancelHref:'/fictional-cancel',
  companies,orgByCompany};
const transfer=[{code:'transfer',label:null,behaviourKind:'transfer'}];
const entityTransfer=[{code:'entityTransfer',label:null,behaviourKind:'entityTransfer'}];

const row=(container:HTMLElement,field:string)=>container.querySelector(`[data-field="${field}"]`) as HTMLElement;
// Scoped to the open listbox: the native selects on the same form (event type, Pay Mode, …) carry option roles too.
const listbox=()=>within(screen.getByRole('listbox'));
const rows=()=>listbox().queryAllByRole('option').map(option=>option.textContent);
function open(scope:HTMLElement){fireEvent.click(within(scope).getByRole('button',{expanded:false}));return screen.getByRole('listbox');}
const search=(text:string)=>fireEvent.change(screen.getByRole('combobox',{expanded:true}),{target:{value:text}});
const choose=(name:string)=>fireEvent.mouseDown(listbox().getByRole('option',{name}));
const nativeLabels=(container:HTMLElement,name:string)=>Array.from((container.querySelector(`select[name="${name}"]`) as HTMLSelectElement).options).map(option=>option.textContent);

describe('9d152a92 — New Event: the 5-choice rule, lists still A to Z',()=>{
  it('Department (5 choices) is searchable: A to Z, filters as typed, says No results found and posts the id',async()=>{
    const departments=[...base.departments];
    const {container}=wrap(<MovementNewEvent {...base} departments={departments} types={transfer}/>);
    expect(isSearchableChoice('departmentId',container)).toBe(true);
    expect(choiceValue('departmentId',container)).toBe('dept-acc');
    open(row(container,'departmentId'));
    expect(rows()).toEqual([form.selectPlaceholder,'Accounts','Customer Care','Human Resources','Logistics','Warehouse']);
    expect(departments.map(d=>d.id),'the supplied list is never mutated').toEqual(['dept-wh','dept-acc','dept-log','dept-cc','dept-hr']);
    search('cus');
    expect(rows()).toEqual(['Customer Care']);
    search('zzz');
    expect(rows()).toEqual([]);
    expect(screen.getByRole('listbox')).toHaveTextContent(form.noResults);
    search('log');
    choose('Logistics');
    expect(choiceValue('departmentId',container),'the id is posted, not the label').toBe('dept-log');
    expect(row(container,'departmentId').querySelector('button')).toHaveTextContent('Logistics');
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(()=>expect(actions.createMovementEventAction).toHaveBeenCalledTimes(1));
    expect(actions.createMovementEventAction.mock.calls[0][0].get('departmentId')).toBe('dept-log');
  });

  it('lists under 5 are plain selects with None first, then A to Z; "None" does not count (4 positions + None stay plain)',()=>{
    const {container}=wrap(<MovementNewEvent {...base} types={transfer}/>);
    const plain:Record<string,string[]>={
      positionId:['Analyst','Driver','Merchandiser','Technician'],
      gradeId:['Grade A','Grade C'],
      locationId:['Ipoh Fictional','Penang Fictional'],
      managerEmploymentId:['Fictional Bala','Fictional Siti','Fictional Yusof'],
    };
    for(const [field,names] of Object.entries(plain)){
      expect(isSearchableChoice(field,container),field).toBe(false);
      expect(nativeLabels(container,field),field).toEqual([form.none,...names]);
    }
    expect(isSearchableChoice('businessUnitId',container),'5 business units').toBe(true);
    open(row(container,'businessUnitId'));
    expect(rows()).toEqual([form.none,'Corporate','Export','Online','Retail','Wholesale']);
    choose('Online');
    expect(choiceValue('businessUnitId',container)).toBe('bu-o');
    pickOption('positionId','Driver',container);
    expect(choiceValue('positionId',container)).toBe('pos-d');
  });

  it('the organisation labels follow the rule too: 3 divisions plain, 5 regions searchable, both A to Z and "Not set" first',()=>{
    const {container}=wrap(<MovementNewEvent {...base} types={transfer}/>);
    expect(isSearchableChoice('orgDivision',container)).toBe(false);
    expect(nativeLabels(container,'orgDivision')).toEqual([messages.people.detail.optionNotSet,'East','North','West']);
    pickOption('orgDivision','North',container);
    expect(choiceValue('orgDivision',container)).toBe('div-n');
    expect(isSearchableChoice('orgRegion',container)).toBe(true);
    open(row(container,'orgRegion'));
    expect(rows()).toEqual([messages.people.detail.optionNotSet,'Borneo','Central','Eastern','Northern','Southern']);
    choose('Eastern');
    expect(choiceValue('orgRegion',container)).toBe('reg-e');
  });

  it('a stored organisation label no longer offered still shows and posts, and is not counted (4 labels + it stay plain)',()=>{
    const fourRegions={...profileOptions,region:profileOptions.region.slice(0,4)};
    const {container}=wrap(<MovementNewEvent {...base} profileOptions={fourRegions} current={{...current,orgRegion:'reg-retired'}} types={transfer}/>);
    expect(isSearchableChoice('orgRegion',container)).toBe(false);
    expect(choiceValue('orgRegion',container)).toBe('reg-retired');
    expect(nativeLabels(container,'orgRegion')).toEqual([messages.people.detail.optionNotSet,`reg-retired ${legacySuffix}`,'Central','Eastern','Northern','Southern']);
  });

  it('Entity Transfer: 5 companies make Company searchable; each company\'s Department list decides again; the leaving company id is never posted',async()=>{
    const {container}=wrap(<MovementNewEvent {...base} types={entityTransfer}/>);
    expect(isSearchableChoice('companyId',container),'5 companies').toBe(true);
    expect(choiceLabels('companyId',container),'Company keeps the server order').toEqual(companies.map(c=>c.name));
    expect(isSearchableChoice('departmentId',container),'north: 5 departments').toBe(true);
    expect(choiceValue('departmentId',container)).toBe('dept-acc');
    pickOption('companyId','Fictional South',container);
    expect(choiceValue('companyId',container)).toBe('south');
    expect(isSearchableChoice('departmentId',container),'south: 2 departments, decided again on the remount').toBe(false);
    expect(choiceValue('departmentId',container),'the leaving company department is blanked').toBe('');
    expect(nativeLabels(container,'departmentId')).toEqual([form.selectPlaceholder,'Bay Office','Zeta Yard']);
    pickOption('departmentId','Zeta Yard',container);
    expect(choiceValue('departmentId',container)).toBe('dept-s-z');
    // Back to the home company: its own (searchable) list again, never the destination pick.
    pickOption('companyId','Fictional North',container);
    expect(isSearchableChoice('departmentId',container)).toBe(true);
    expect(choiceValue('departmentId',container)).toBe('dept-acc');
    open(row(container,'departmentId'));
    search('zeta');
    expect(rows()).toEqual([]);
    fireEvent.keyDown(screen.getByRole('combobox',{expanded:true}),{key:'Escape'});
    pickOption('companyId','Fictional South',container);
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(()=>expect(actions.createMovementEventAction).toHaveBeenCalledTimes(1));
    const posted=actions.createMovementEventAction.mock.calls[0][0];
    expect(posted.get('companyId')).toBe('south');
    expect(posted.get('departmentId'),'the destination pick, never the leaving company id').toBe('dept-s-z');
  });

  it('Employment Type keeps its curated order on both sides of the line, and a searchable pick still drives the end-date row',()=>{
    const {container}=wrap(<MovementNewEvent {...base} types={transfer}/>);
    expect(isSearchableChoice('employmentType',container)).toBe(false);
    expect(Array.from((container.querySelector('select[name="employmentType"]') as HTMLSelectElement).options).map(option=>option.value)).toEqual(['full_time','contract']);
    cleanup();
    const five=[{value:'full_time',label:'Full time'},{value:'part_time',label:'Part time'},{value:'contract',label:'Contract'},{value:'intern',label:'Intern'},{value:'casual',label:'Casual'}];
    const second=wrap(<MovementNewEvent {...base} employmentTypes={five} types={transfer}/>).container;
    expect(isSearchableChoice('employmentType',second)).toBe(true);
    expect(choiceLabels('employmentType',second),'curated order, not A to Z').toEqual(['Full time','Part time','Contract','Intern','Casual']);
    expect(row(second,'contractEndDate')).toBeNull();
    pickOption('employmentType','Contract',second);
    expect(choiceValue('employmentType',second)).toBe('contract');
    expect(row(second,'contractEndDate'),'setAfterType still runs on a searchable pick').not.toBeNull();
  });

  it('Record history: Company (5) and Department (5) are searchable, re-scope with the history company, and decide again',()=>{
    const {container}=wrap(<MovementNewEvent {...base} types={transfer}/>);
    fireEvent.click(container.querySelector('input[name="recordHistory"]')!);
    expect(isSearchableChoice('history.companyId',container)).toBe(true);
    expect(choiceValue('history.companyId',container)).toBe('');
    expect(isSearchableChoice('history.employmentType',container),'4 employment types').toBe(false);
    expect(isSearchableChoice('history.departmentId',container)).toBe(true);
    expect(choiceValue('history.departmentId',container)).toBe('');
    expect(choiceLabels('history.departmentId',container)).toEqual([form.historyUnchanged,'Accounts','Customer Care','Human Resources','Logistics','Warehouse']);
    pickOption('history.departmentId','Warehouse',container);
    expect(choiceValue('history.departmentId',container)).toBe('dept-wh');
    pickOption('history.companyId','Fictional South',container);
    expect(choiceValue('history.companyId',container)).toBe('south');
    expect(choiceValue('history.departmentId',container),'a company change clears the pick').toBe('');
    expect(isSearchableChoice('history.departmentId',container),'south: 2 departments').toBe(false);
    expect(nativeLabels(container,'history.departmentId')).toEqual([form.historyUnchanged,'Bay Office','Zeta Yard']);
  });
});

describe('9d152a92 — Edit Event (history correction): the 5-choice rule keeps both special rows',()=>{
  const mount=(before:HistoryValues)=>wrap(<HistoryMovementEditForm employmentId="fictional-subject" movementId="fictional-movement"
    revisionId="fictional-revision" before={{companyId:'north',...before}} effectiveDate="2026-06-01" companies={companies}
    selectedCompanyId="north" orgByCompany={orgByCompany} fallbackOrganisation={north} historyPayAllowed={false} cancelHref="/fictional-history" context={{}}/>);

  it('4 positions + "None" stay plain: "Leave unchanged" is the empty row and "None" sits first, posting the clear sentinel',()=>{
    const {container}=mount({positionId:'pos-t'});
    expect(isSearchableChoice('history.positionId',container)).toBe(false);
    expect(choiceValue('history.positionId',container)).toBe('pos-t');
    expect(nativeLabels(container,'history.positionId')).toEqual([form.historyUnchanged,form.none,'Analyst','Driver','Merchandiser','Technician']);
    pickOption('history.positionId',form.none,container);
    expect(choiceValue('history.positionId',container),'None still posts the clear sentinel').toBe('__clear__');
  });

  it('5 business units + "None" are searchable: No results found, and None stays selectable while typing',()=>{
    const {container}=mount({});
    expect(isSearchableChoice('history.businessUnitId',container)).toBe(true);
    expect(choiceLabels('history.businessUnitId',container)).toEqual([form.historyUnchanged,form.none,'Corporate','Export','Online','Retail','Wholesale']);
    open(hidden(container,'history.businessUnitId'));
    search('zzz');
    expect(rows()).toEqual([]);
    expect(screen.getByRole('listbox')).toHaveTextContent(form.noResults);
    search('non');
    expect(rows()).toEqual([form.none]);
    choose(form.none);
    expect(choiceValue('history.businessUnitId',container)).toBe('__clear__');
  });

  it('keeps an off-catalog saved value visible and selected, in either mode, without counting it',()=>{
    const {container}=mount({positionId:'pos-retired',businessUnitId:'bu-retired'});
    expect(isSearchableChoice('history.positionId',container)).toBe(false);
    expect(choiceValue('history.positionId',container)).toBe('pos-retired');
    expect(nativeLabels(container,'history.positionId')).toEqual([form.historyUnchanged,`pos-retired ${legacySuffix}`,form.none,'Analyst','Driver','Merchandiser','Technician']);
    expect(isSearchableChoice('history.businessUnitId',container)).toBe(true);
    expect(choiceValue('history.businessUnitId',container)).toBe('bu-retired');
    expect(within(hidden(container,'history.businessUnitId')).getByRole('button')).toHaveTextContent(`bu-retired ${legacySuffix}`);
    expect(choiceLabels('history.businessUnitId',container)).toEqual([form.historyUnchanged,`bu-retired ${legacySuffix}`,form.none,'Corporate','Export','Online','Retail','Wholesale']);
  });

  it('Department offers no None, and a cleared Department shows as unchanged instead of a raw sentinel',()=>{
    const {container}=mount({departmentId:null});
    expect(isSearchableChoice('history.departmentId',container)).toBe(true);
    expect(choiceValue('history.departmentId',container)).toBe('');
    expect(within(hidden(container,'history.departmentId')).getByRole('button')).toHaveTextContent(form.historyUnchanged);
    expect(choiceLabels('history.departmentId',container)).toEqual([form.historyUnchanged,'Accounts','Customer Care','Human Resources','Logistics','Warehouse']);
    expect(screen.queryByText('__clear__',{exact:false})).toBeNull();
  });

  it('Company (5) is searchable; a company change resets the pickers to the new list, which decides again; Employment Type (4) stays plain',()=>{
    const {container}=mount({departmentId:'dept-acc'});
    expect(isSearchableChoice('history.companyId',container)).toBe(true);
    expect(isSearchableChoice('history.employmentType',container)).toBe(false);
    expect(isSearchableChoice('history.departmentId',container)).toBe(true);
    pickOption('history.companyId','Fictional South',container);
    expect(choiceValue('history.companyId',container)).toBe('south');
    expect(choiceValue('history.departmentId',container)).toBe('');
    expect(isSearchableChoice('history.departmentId',container)).toBe(false);
    expect(nativeLabels(container,'history.departmentId')).toEqual([form.historyUnchanged,'Bay Office','Zeta Yard']);
    pickOption('history.departmentId','Bay Office',container);
    expect(choiceValue('history.departmentId',container)).toBe('dept-s-b');
  });
});

/** The Combobox root of a named searchable field (its hidden input's parent). */
function hidden(container:HTMLElement,name:string){
  const input=container.querySelector(`input[type="hidden"][name="${name}"]`);
  if(!input?.parentElement)throw new Error(`No searchable field named ${name}`);
  return input.parentElement;
}
