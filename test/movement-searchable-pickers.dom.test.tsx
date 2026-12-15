vi.mock('../components/derived-organisation-fields',()=>({useDerivedOrganisation:()=>({data:{status:'legacy',managed:false},loading:false,failed:false}),DerivedOrganisationFields:()=>null}));
/**
 * de4294b2 — the long pickers of Movement New Event and Edit Event are searchable and A to Z, PROVED BY RENDERING.
 *
 * Every list is supplied out of order, and the expected order is written out by hand rather than recomputed with the
 * code's own sort. What must hold: rows read A to Z by the visible name; typing filters; a non-matching search shows
 * "No results found"; the posted value is the id, never the label; Department keeps "Select…" and the optional pickers
 * keep "None"; an Entity Transfer re-scopes to the destination's list and never posts the leaving company's id; the
 * Edit Event form keeps "Leave unchanged" (empty) and "None" (__clear__, first) and still shows an off-catalog value.
 * Employment Type and every Company selector stay native selects. Fictional data only.
 */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import type {ReactNode} from 'react';
import messages from '../messages/en.json';
import {PERSONNEL_FIELDS} from '../lib/personnel-field-registry';
import {todayInKualaLumpur} from '../lib/hr-date';
const actions=vi.hoisted(()=>({createMovementEventAction:vi.fn(async (_data:FormData)=>{}),editMovementEventAction:vi.fn(async (_data:FormData)=>{}),saveMovementPageAction:vi.fn(async ()=>null)}));
vi.mock('../app/admin/personnel/[employmentId]/actions',()=>actions);
vi.mock('../app/admin/personnel/[employmentId]/rehire-actions',()=>({rehireEmploymentAction:vi.fn(async ()=>null)}));
import {MovementNewEvent,type MovementCurrentValues} from '../app/admin/personnel/[employmentId]/movement-new-event';
import {HistoryMovementEditForm} from '../app/admin/personnel/[employmentId]/history-movement-edit-form';
import type {HistoryValues} from '../core/movement-history';

afterEach(()=>{cleanup();vi.clearAllMocks();});
const form=messages.people.detail.movement.form;
const wrap=(ui:ReactNode)=>render(<NextIntlClientProvider locale="en" messages={messages} onError={e=>{throw e;}}>{ui}</NextIntlClientProvider>);
const north={
  departments:[{id:'dept-wh',name:'Warehouse'},{id:'dept-acc',name:'Accounts'},{id:'dept-log',name:'Logistics'},{id:'dept-cc',name:'Customer Care'}],
  positions:[{id:'pos-t',name:'Technician'},{id:'pos-a',name:'Analyst'},{id:'pos-m',name:'Merchandiser'}],
  businessUnits:[{id:'bu-r',name:'Retail'},{id:'bu-c',name:'Corporate'}],
  locations:[{id:'loc-p',name:'Penang Fictional'},{id:'loc-i',name:'Ipoh Fictional'}],
};
const south={departments:[{id:'dept-s-z',name:'Zeta Yard'},{id:'dept-s-b',name:'Bay Office'}],positions:[],businessUnits:[],locations:[]};
const companies=[{id:'north',name:'Fictional North'},{id:'south',name:'Fictional South'}];
const current:MovementCurrentValues={companyId:'north',companyName:'Fictional North',departmentId:'dept-acc',positionId:null,businessUnitId:null,locationId:null,
  employmentType:'full_time',gradeId:null,managerEmploymentId:null,basicSalary:'3000.00',currency:'MYR',payMode:'monthly',paymentTerm:'monthly',
  orgDivision:null,employmentCategory:null,orgRegion:null,orgBranch:null,orgTeam:null,orgSection:null,orgLine:null,orgBase:null};
const profileOptions:Record<string,{value:string;label:string}[]>={};
for(const field of PERSONNEL_FIELDS)if(field.allowedValuesOwner?.startsWith('profile_option:'))profileOptions[field.allowedValuesOwner.slice(15)]=[];
profileOptions.division=[{value:'div-w',label:'West'},{value:'div-e',label:'East'},{value:'div-n',label:'North'}];
const base={employmentId:'fictional-subject',today:todayInKualaLumpur(),isBlacklisted:false,current,...north,
  grades:[{id:'grade-c',name:'Grade C'},{id:'grade-a',name:'Grade A'}],
  managers:[{id:'mgr-y',name:'Fictional Yusof',companyId:'north'},{id:'mgr-b',name:'Fictional Bala',companyId:'north'},{id:'mgr-s',name:'Fictional Siti',companyId:'south'}],
  employmentTypes:[{value:'full_time',label:'Full time'},{value:'contract',label:'Contract'}],profileOptions,terminationReasons:[],cancelHref:'/fictional-cancel',
  companies,orgByCompany:{north,south}};
const transfer=[{code:'transfer',label:null,behaviourKind:'transfer'}];

const row=(container:HTMLElement,field:string)=>container.querySelector(`[data-field="${field}"]`) as HTMLElement;
const hidden=(container:HTMLElement,name:string)=>container.querySelector(`input[type="hidden"][name="${name}"]`) as HTMLInputElement|null;
// Scoped to the open listbox: the native selects on the same form (event type, Pay Mode, …) carry option roles too.
const listbox=()=>within(screen.getByRole('listbox'));
const rows=()=>listbox().queryAllByRole('option').map(option=>option.textContent);
function open(scope:HTMLElement){fireEvent.click(within(scope).getByRole('button',{expanded:false}));return screen.getByRole('listbox');}
const search=(text:string)=>fireEvent.change(screen.getByRole('combobox',{expanded:true}),{target:{value:text}});
const choose=(name:string)=>fireEvent.mouseDown(listbox().getByRole('option',{name}));

describe('de4294b2 — New Event: searchable, A to Z pickers',()=>{
  it('Department reads A to Z, filters as typed, says No results found and posts the id',async()=>{
    const departments=[...base.departments];
    const {container}=wrap(<MovementNewEvent {...base} departments={departments} types={transfer}/>);
    expect(hidden(container,'departmentId')).toHaveValue('dept-acc');
    open(row(container,'departmentId'));
    expect(rows()).toEqual([form.selectPlaceholder,'Accounts','Customer Care','Logistics','Warehouse']);
    expect(departments.map(d=>d.id),'the supplied list is never mutated').toEqual(['dept-wh','dept-acc','dept-log','dept-cc']);
    search('cus');
    expect(rows()).toEqual(['Customer Care']);
    search('zzz');
    expect(rows()).toEqual([]);
    expect(screen.getByRole('listbox')).toHaveTextContent(form.noResults);
    search('log');
    choose('Logistics');
    expect(hidden(container,'departmentId'),'the id is posted, not the label').toHaveValue('dept-log');
    expect(row(container,'departmentId').querySelector('button')).toHaveTextContent('Logistics');
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(()=>expect(actions.createMovementEventAction).toHaveBeenCalledTimes(1));
    expect(actions.createMovementEventAction.mock.calls[0][0].get('departmentId')).toBe('dept-log');
  });

  it('the optional pickers keep None first, then A to Z by name',()=>{
    const {container}=wrap(<MovementNewEvent {...base} types={transfer}/>);
    const expected:Record<string,string[]>={
      positionId:['Analyst','Merchandiser','Technician'],
      businessUnitId:['Corporate','Retail'],
      gradeId:['Grade A','Grade C'],
      locationId:['Ipoh Fictional','Penang Fictional'],
      managerEmploymentId:['Fictional Bala','Fictional Siti','Fictional Yusof'],
    };
    for(const [field,names] of Object.entries(expected)){
      open(row(container,field));
      expect(rows(),field).toEqual([form.none,...names]);
      fireEvent.keyDown(screen.getByRole('combobox',{expanded:true}),{key:'Escape'});
    }
  });

  it('the organisation labels read A to Z, post the stored value and keep "Not set"',()=>{
    const {container}=wrap(<MovementNewEvent {...base} types={transfer}/>);
    open(row(container,'orgDivision'));
    expect(rows()).toEqual([messages.people.detail.optionNotSet,'East','North','West']);
    choose('North');
    expect(hidden(container,'orgDivision')).toHaveValue('div-n');
  });

  it('an Entity Transfer re-scopes Department to the destination, re-sorted, and never posts the leaving company id',async()=>{
    const {container}=wrap(<MovementNewEvent {...base} types={[{code:'entityTransfer',label:null,behaviourKind:'entityTransfer'}]}/>);
    expect(container.querySelector('select[name="companyId"]'),'Company stays a native select').not.toBeNull();
    expect(hidden(container,'departmentId')).toHaveValue('dept-acc');
    fireEvent.change(container.querySelector('select[name="companyId"]')!,{target:{value:'south'}});
    expect(hidden(container,'departmentId'),'the leaving company department is blanked').toHaveValue('');
    open(row(container,'departmentId'));
    expect(rows()).toEqual([form.selectPlaceholder,'Bay Office','Zeta Yard']);
    search('acc');
    expect(listbox().queryByRole('option',{name:'Accounts'})).toBeNull();
    search('');
    choose('Zeta Yard');
    expect(hidden(container,'departmentId')).toHaveValue('dept-s-z');
    // Back to the home company: its own list again, never the destination pick.
    fireEvent.change(container.querySelector('select[name="companyId"]')!,{target:{value:'north'}});
    expect(hidden(container,'departmentId')).toHaveValue('dept-acc');
    fireEvent.change(container.querySelector('select[name="companyId"]')!,{target:{value:'south'}});
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(()=>expect(actions.createMovementEventAction).toHaveBeenCalledTimes(1));
    const posted=actions.createMovementEventAction.mock.calls[0][0];
    expect(posted.get('companyId')).toBe('south');
    expect(posted.get('departmentId'),'the destination pick, never the leaving company id').toBe('dept-s-z');
  });

  it('Employment Type stays the native select in its curated order',()=>{
    const {container}=wrap(<MovementNewEvent {...base} types={transfer}/>);
    const type=container.querySelector('select[name="employmentType"]') as HTMLSelectElement;
    expect(Array.from(type.options).map(option=>option.value)).toEqual(['full_time','contract']);
  });

  it('Record history: the Before placement pickers are searchable and A to Z, and re-scope with the history company',()=>{
    const {container}=wrap(<MovementNewEvent {...base} types={transfer}/>);
    fireEvent.click(container.querySelector('input[name="recordHistory"]')!);
    const department=hidden(container,'history.departmentId')!.parentElement!;
    expect(hidden(container,'history.departmentId')).toHaveValue('');
    open(department);
    expect(rows()).toEqual([form.historyUnchanged,'Accounts','Customer Care','Logistics','Warehouse']);
    choose('Warehouse');
    expect(hidden(container,'history.departmentId')).toHaveValue('dept-wh');
    expect(container.querySelector('select[name="history.companyId"]'),'the history company stays native').not.toBeNull();
    expect(container.querySelector('select[name="history.employmentType"]'),'history Employment Type stays native').not.toBeNull();
    fireEvent.change(container.querySelector('select[name="history.companyId"]')!,{target:{value:'south'}});
    expect(hidden(container,'history.departmentId'),'a company change clears the pick').toHaveValue('');
    open(hidden(container,'history.departmentId')!.parentElement!);
    expect(rows()).toEqual([form.historyUnchanged,'Bay Office','Zeta Yard']);
  });
});

describe('de4294b2 — Edit Event (history correction): searchable pickers keep both special rows',()=>{
  const mount=(before:HistoryValues)=>wrap(<HistoryMovementEditForm employmentId="fictional-subject" movementId="fictional-movement"
    revisionId="fictional-revision" before={{companyId:'north',...before}} effectiveDate="2026-06-01" companies={companies}
    selectedCompanyId="north" orgByCompany={{north,south}} fallbackOrganisation={north} historyPayAllowed={false} cancelHref="/fictional-history" context={{}}/>);
  const field=(container:HTMLElement,name:string)=>hidden(container,`history.${name}`)!.parentElement!;

  it('"Leave unchanged" stays the empty row and "None" sits first, ahead of the A to Z list',()=>{
    const {container}=mount({positionId:'pos-t'});
    expect(hidden(container,'history.positionId')).toHaveValue('pos-t');
    open(field(container,'positionId'));
    expect(rows()).toEqual([form.historyUnchanged,form.none,'Analyst','Merchandiser','Technician']);
    choose(form.none);
    expect(hidden(container,'history.positionId'),'None still posts the clear sentinel').toHaveValue('__clear__');
  });

  it('a non-matching search says No results found; None stays selectable while typing',()=>{
    const {container}=mount({});
    open(field(container,'locationId'));
    search('zzz');
    expect(rows()).toEqual([]);
    expect(screen.getByRole('listbox')).toHaveTextContent(form.noResults);
    search('non');
    expect(rows()).toEqual([form.none]);
    choose(form.none);
    expect(hidden(container,'history.locationId')).toHaveValue('__clear__');
  });

  it('keeps an off-catalog saved value visible and selected',()=>{
    const {container}=mount({positionId:'pos-retired'});
    expect(hidden(container,'history.positionId')).toHaveValue('pos-retired');
    const button=within(field(container,'positionId')).getByRole('button');
    expect(button).toHaveTextContent(`pos-retired ${messages.people.detail.optionLegacySuffix}`);
    open(field(container,'positionId'));
    expect(rows()).toEqual([form.historyUnchanged,`pos-retired ${messages.people.detail.optionLegacySuffix}`,form.none,'Analyst','Merchandiser','Technician']);
  });

  it('Department offers no None, and a cleared Department shows as unchanged instead of a raw sentinel',()=>{
    const {container}=mount({departmentId:null});
    expect(hidden(container,'history.departmentId')).toHaveValue('');
    expect(within(field(container,'departmentId')).getByRole('button')).toHaveTextContent(form.historyUnchanged);
    open(field(container,'departmentId'));
    expect(rows()).toEqual([form.historyUnchanged,'Accounts','Customer Care','Logistics','Warehouse']);
    expect(screen.queryByText('__clear__',{exact:false})).toBeNull();
  });

  it('a company change resets the pickers to the new company list, re-sorted; Company and Employment Type stay native',()=>{
    const {container}=mount({departmentId:'dept-acc'});
    expect(container.querySelector('select[name="history.companyId"]')).not.toBeNull();
    expect(container.querySelector('select[name="history.employmentType"]')).not.toBeNull();
    fireEvent.change(container.querySelector('select[name="history.companyId"]')!,{target:{value:'south'}});
    expect(hidden(container,'history.departmentId')).toHaveValue('');
    open(field(container,'departmentId'));
    expect(rows()).toEqual([form.historyUnchanged,'Bay Office','Zeta Yard']);
    choose('Bay Office');
    expect(hidden(container,'history.departmentId')).toHaveValue('dept-s-b');
  });
});
