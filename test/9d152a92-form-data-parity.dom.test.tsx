vi.mock('../components/derived-organisation-fields',()=>({useDerivedOrganisation:()=>({data:{status:'legacy',managed:false},loading:false,failed:false}),DerivedOrganisationFields:()=>null}));
/**
 * 9d152a92 — FORM-DATA PARITY. The 5-choice rule changes how a list LOOKS (fewer than 5 choices: the plain
 * <select>, markup unchanged; 5 or more: the search box), never what the form SENDS. Proved here by rendering:
 * each screen is filled twice with the same picks, once from lists of 4 choices (every list a native select,
 * the markup these forms had before this item) and once from lists of 5 (every list the search box), and what
 * the server receives must be identical, entry for entry and in order. The picked ids are also written out by
 * hand under the names the server reads, so the comparison can never pass by both sides posting nothing.
 *
 *  - Movement New Event and Edit Event: the FormData the movement actions receive.
 *  - Correct Hire Details: the FormData of the form (only changed fields are carried).
 *  - Rehire: the FormData of the form, after a company change re-scopes the lists.
 *  - Draft Employee, Employment step: the draft JSON Save sends (a draft posts no FormData).
 *
 * Each list's fifth choice is an extra row nobody picks. Fictional data only.
 */
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider} from 'next-intl';
import type {ReactNode} from 'react';
import messages from '../messages/en.json';
import {PERSONNEL_FIELDS} from '../lib/personnel-field-registry';
import {todayInKualaLumpur} from '../lib/hr-date';
import type {EmployeeDraftData} from '../lib/employee-draft-schema';
import {isSearchableChoice,pickOption} from './helpers/choice-select';

const actions=vi.hoisted(()=>({
  createMovementEventAction:vi.fn(async (_data:FormData)=>{}),
  editMovementEventAction:vi.fn(async (_data:FormData)=>{}),
  saveMovementPageAction:vi.fn(async (_previous:string|null,_data:FormData)=>null),
  correctHireDetailsAction:vi.fn(async (_data:FormData)=>{}),
}));
vi.mock('../app/admin/personnel/[employmentId]/actions',()=>actions);
vi.mock('../app/admin/personnel/[employmentId]/rehire-actions',()=>({rehireEmploymentAction:vi.fn(async ()=>null)}));
vi.mock('next/navigation',()=>({useRouter:()=>({push:vi.fn(),replace:vi.fn(),refresh:vi.fn()}),useSearchParams:()=>new URLSearchParams('')}));
const draftActions=vi.hoisted(()=>({saveDraftAction:vi.fn(async (_id:string,_data:unknown,_step:number)=>({id:'draft-1'}))}));
vi.mock('../app/admin/personnel/new/actions',()=>({
  saveDraftAction:draftActions.saveDraftAction,
  discardDraftAction:vi.fn(async ()=>({ok:true as const})),
  createEmployeeAction:vi.fn(async ()=>({ok:true as const,employmentId:'emp-1'})),
}));
import {MovementNewEvent,type MovementCurrentValues} from '../app/admin/personnel/[employmentId]/movement-new-event';
import {HistoryMovementEditForm} from '../app/admin/personnel/[employmentId]/history-movement-edit-form';
import {HireCorrectionForm} from '../app/admin/personnel/[employmentId]/hire-correction-form';
import {RehireEventForm,type RehireFormProps} from '../app/admin/personnel/[employmentId]/rehire-form';
import {EmployeeWizard} from '../app/admin/personnel/new/wizard';

afterEach(()=>{cleanup();vi.clearAllMocks();});
const wrap=(ui:ReactNode)=>render(<NextIntlClientProvider locale="en" messages={messages}>{ui}</NextIntlClientProvider>);
type Size=4|5;
const SIZES:Size[]=[4,5];
/** What the server receives, in order. A file would be compared by name (none of these forms has one filled). */
const posted=(data:FormData)=>[...data.entries()].map(([name,value])=>[name,typeof value==='string'?value:`file:${value.name}`]);
/** Each picked name is posted exactly once, with the id written out here. */
function expectPicked(entries:string[][],expected:Record<string,string>){
  for(const [name,value] of Object.entries(expected))expect(entries.filter(([key])=>key===name),name).toEqual([[name,value]]);
}

// The lists, five choices each, supplied out of order. Slicing to 4 drops the last row, which nobody picks.
const departments=[{id:'dept-wh',name:'Warehouse'},{id:'dept-acc',name:'Accounts'},{id:'dept-log',name:'Logistics'},{id:'dept-cc',name:'Customer Care'},{id:'dept-hr',name:'Human Resources'}];
const positions=[{id:'pos-t',name:'Technician'},{id:'pos-a',name:'Analyst'},{id:'pos-m',name:'Merchandiser'},{id:'pos-d',name:'Driver'},{id:'pos-s',name:'Supervisor'}];
const businessUnits=[{id:'bu-r',name:'Retail'},{id:'bu-c',name:'Corporate'},{id:'bu-w',name:'Wholesale'},{id:'bu-o',name:'Online'},{id:'bu-e',name:'Export'}];
const locations=[{id:'loc-p',name:'Penang Fictional'},{id:'loc-i',name:'Ipoh Fictional'},{id:'loc-k',name:'Kuantan Fictional'},{id:'loc-m',name:'Melaka Fictional'},{id:'loc-j',name:'Johor Fictional'}];
const grades=[{id:'grade-c',name:'Grade C'},{id:'grade-a',name:'Grade A'},{id:'grade-b',name:'Grade B'},{id:'grade-d',name:'Grade D'},{id:'grade-e',name:'Grade E'}];
const managers=[{id:'mgr-y',name:'Fictional Yusof'},{id:'mgr-b',name:'Fictional Bala'},{id:'mgr-w',name:'Fictional Wong'},{id:'mgr-k',name:'Fictional Kumar'},{id:'mgr-o',name:'Fictional Ong'}];
const regions=[{value:'reg-s',label:'Southern'},{value:'reg-c',label:'Central'},{value:'reg-n',label:'Northern'},{value:'reg-e',label:'Eastern'},{value:'reg-b',label:'Borneo'}];
const companies=[{id:'north',name:'Fictional North'},{id:'south',name:'Fictional South'},{id:'west',name:'Fictional West'},{id:'east',name:'Fictional East'},{id:'central',name:'Fictional Central'}];
// The four Employee Types every tenant has: below the threshold in every size, so it is never varied here.
const employmentTypes=[{value:'full_time',label:'Full time'},{value:'part_time',label:'Part time'},{value:'contract',label:'Contract'},{value:'intern',label:'Intern'}];
const org=(size:Size)=>({departments:departments.slice(0,size),positions:positions.slice(0,size),businessUnits:businessUnits.slice(0,size),locations:locations.slice(0,size)});

describe('9d152a92 — Movement posts the same FormData with 4 choices (plain) and 5 (search box)',()=>{
  const current:MovementCurrentValues={companyId:'north',companyName:'Fictional North',departmentId:'dept-acc',positionId:null,businessUnitId:null,locationId:null,
    employmentType:'full_time',gradeId:null,managerEmploymentId:null,basicSalary:'3000.00',currency:'MYR',payMode:'monthly',paymentTerm:'monthly',
    orgDivision:null,employmentCategory:null,orgRegion:null,orgBranch:null,orgTeam:null,orgSection:null,orgLine:null,orgBase:null};
  const profileOptions=(size:Size)=>{
    const options:Record<string,{value:string;label:string}[]>={};
    for(const field of PERSONNEL_FIELDS)if(field.allowedValuesOwner?.startsWith('profile_option:'))options[field.allowedValuesOwner.slice(15)]=[];
    options.region=regions.slice(0,size);
    return options;
  };
  const newEventPicks:[string,string][]=[['businessUnitId','Corporate'],['departmentId','Logistics'],['positionId','Analyst'],['gradeId','Grade A'],
    ['orgRegion','Central'],['locationId','Ipoh Fictional'],['managerEmploymentId','Fictional Bala']];

  async function newEvent(size:Size){
    const {container,unmount}=wrap(<MovementNewEvent employmentId="fictional-subject" today={todayInKualaLumpur()} isBlacklisted={false} current={current}
      {...org(size)} grades={grades.slice(0,size)} managers={managers.slice(0,size).map(m=>({...m,companyId:'north'}))} employmentTypes={employmentTypes}
      profileOptions={profileOptions(size)} terminationReasons={[]} cancelHref="/fictional-cancel" types={[{code:'transfer',label:null,behaviourKind:'transfer'}]}/>);
    for(const [name] of newEventPicks)expect(isSearchableChoice(name,container),`${name} with ${size} choices`).toBe(size===5);
    for(const [name,label] of newEventPicks)pickOption(name,label,container);
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(()=>expect(actions.createMovementEventAction).toHaveBeenCalledTimes(1));
    const entries=posted(actions.createMovementEventAction.mock.calls[0][0]);
    unmount();actions.createMovementEventAction.mockClear();
    return entries;
  }

  it('New Event (Transfer): seven lists picked the same way post the same entries',async()=>{
    const [four,five]=[await newEvent(4),await newEvent(5)];
    expect(five).toEqual(four);
    expectPicked(four,{businessUnitId:'bu-c',departmentId:'dept-log',positionId:'pos-a',gradeId:'grade-a',orgRegion:'reg-c',locationId:'loc-i',managerEmploymentId:'mgr-b'});
  });

  it('Edit Event: Company, Department, Position, Business Unit and Location post the same entries',()=>{
    const edit=(size:Size)=>{
      const {container,unmount}=wrap(<HistoryMovementEditForm employmentId="fictional-subject" movementId="fictional-movement" revisionId="fictional-revision"
        before={{companyId:'north'}} effectiveDate="2026-06-01" companies={companies.slice(0,size)} selectedCompanyId="north"
        orgByCompany={{north:org(size)}} fallbackOrganisation={org(size)} historyPayAllowed={false} cancelHref="/fictional-cancel" context={{}}/>);
      const names=['history.companyId','history.departmentId','history.positionId','history.businessUnitId','history.locationId'];
      for(const name of names)expect(isSearchableChoice(name,container),`${name} with ${size} choices`).toBe(size===5);
      pickOption('history.departmentId','Logistics',container);
      pickOption('history.positionId','Analyst',container);
      pickOption('history.businessUnitId','Corporate',container);
      pickOption('history.locationId','Ipoh Fictional',container);
      const entries=posted(new FormData(container.querySelector('form')!));
      unmount();
      return entries;
    };
    const [four,five]=SIZES.map(edit);
    expect(five).toEqual(four);
    expectPicked(four,{'history.companyId':'north','history.departmentId':'dept-log','history.positionId':'pos-a','history.businessUnitId':'bu-c','history.locationId':'loc-i'});
  });
});

describe('9d152a92 — Correct Hire Details carries the same changed fields in both modes',()=>{
  it('Company and Grade (Employment Information) and Department, Position and Direct Superior (assignment)',()=>{
    const control=(container:HTMLElement,fieldId:string)=>container.querySelector(
      `select[data-personnel-field="${fieldId}"], button[aria-haspopup="listbox"][data-personnel-field="${fieldId}"]`) as HTMLElement;
    const assignment=(field:'departmentId'|'positionId'|'managerEmploymentId',label:string,options:{id:string;name:string}[],current:{id:string;name:string}|null)=>({
      field,label,required:field==='departmentId',currentId:current?.id??null,currentLabel:current?.name??null,originalLabel:current?.name??null,options,
      carriesInto:[],stoppedBy:null,reachesCurrent:true});
    const correct=(size:Size)=>{
      const {container,unmount}=wrap(<HireCorrectionForm employmentId="fictional-subject" heading="Hired · 1 January 2026" cancelHref="/fictional-cancel"
        information={[
          {field:'companyId',label:'Company',value:'north',display:'Fictional North',type:'select',required:true,options:companies.slice(0,size)},
          {field:'gradeId',label:'Grade',value:'grade-c',display:'Grade C',type:'select',options:grades.slice(0,size)},
        ]}
        fields={[
          assignment('departmentId','Department',departments.slice(0,size),departments[1]),
          assignment('positionId','Position',positions.slice(0,size),null),
          assignment('managerEmploymentId','Direct Superior',managers.slice(0,size),null),
        ]}/>);
      const targets:[string,string][]=[['employment.organisation_assignment.companyname','Fictional South'],['employment.organisation_assignment.gradename','Grade A'],
        ['employment.organisation_assignment.departmentname','Logistics'],['employment.organisation_assignment.positionname','Analyst'],
        ['employment.direct_superior_and_history.superioremploymentid','Fictional Bala']];
      for(const [fieldId] of targets)expect(isSearchableChoice(control(container,fieldId)),`${fieldId} with ${size} choices`).toBe(size===5);
      for(const [fieldId,label] of targets)pickOption(control(container,fieldId),label);
      const entries=posted(new FormData(container.querySelector('form')!));
      unmount();
      return entries;
    };
    const [four,five]=SIZES.map(correct);
    expect(five).toEqual(four);
    expectPicked(four,{hireInformation_companyId:'south',hireInformation_gradeId:'grade-a',departmentId:'dept-log',positionId:'pos-a',managerEmploymentId:'mgr-b'});
  });
});

describe('9d152a92 — Rehire posts the same FormData in both modes',()=>{
  it('a company change re-scopes the lists; the picks under the new company post the same entries',()=>{
    const south={
      departments:[{id:'dept-s-z',name:'Zeta Yard'},{id:'dept-s-b',name:'Bay Office'},{id:'dept-s-h',name:'Harbour Office'},{id:'dept-s-d',name:'Dry Dock'},{id:'dept-s-q',name:'Quay Store'}],
      positions:[{id:'pos-s-r',name:'Rigger'},{id:'pos-s-c',name:'Clerk'},{id:'pos-s-o',name:'Crane Operator'},{id:'pos-s-p',name:'Planner'},{id:'pos-s-v',name:'Surveyor'}],
      businessUnits:[{id:'bu-s-m',name:'Marine'},{id:'bu-s-f',name:'Freight'},{id:'bu-s-p',name:'Ports'},{id:'bu-s-h',name:'Shipping'},{id:'bu-s-t',name:'Terminals'}],
    };
    const southManagers=[{id:'mgr-s-s',name:'Fictional Siti'},{id:'mgr-s-l',name:'Fictional Lim'},{id:'mgr-s-r',name:'Fictional Raj'},{id:'mgr-s-t',name:'Fictional Tan'},{id:'mgr-s-a',name:'Fictional Aziz'}];
    const props=(size:Size):RehireFormProps=>({
      employmentId:'fictional-previous',kindCode:'rehire',personName:'Fictional Person',previousEmployeeCode:'FIC0001',
      previousStart:'2020-01-01',previousEnd:'2024-12-31',notOnOrBefore:'2024-12-31',
      defaults:{companyId:'north',departmentId:'dept-acc',positionId:null,businessUnitId:null,employmentType:'full_time',gradeId:null,basicSalary:'3000.00',currency:'MYR',managerEmploymentId:null},
      companies:companies.slice(0,size),
      orgByCompany:{
        north:{departments:departments.slice(0,size),positions:positions.slice(0,size),businessUnits:businessUnits.slice(0,size)},
        south:{departments:south.departments.slice(0,size),positions:south.positions.slice(0,size),businessUnits:south.businessUnits.slice(0,size)},
      },
      grades:grades.slice(0,size),
      managers:[...managers.slice(0,size).map(m=>({...m,companyId:'north'})),...southManagers.slice(0,size).map(m=>({...m,companyId:'south'}))],
      employmentTypes,employeeIdRules:{},cancelHref:'/fictional-cancel',
    });
    const rehire=(size:Size)=>{
      const {container,unmount}=wrap(<RehireEventForm {...props(size)}/>);
      expect(isSearchableChoice('companyId',container),`companyId with ${size} choices`).toBe(size===5);
      pickOption('companyId','Fictional South',container);
      const picks:[string,string][]=[['businessUnitId','Freight'],['departmentId','Bay Office'],['positionId','Clerk'],['gradeId','Grade A'],['managerEmploymentId','Fictional Lim']];
      for(const [name] of picks)expect(isSearchableChoice(name,container),`${name} with ${size} choices`).toBe(size===5);
      for(const [name,label] of picks)pickOption(name,label,container);
      const entries=posted(new FormData(container.querySelector('form')!));
      unmount();
      return entries;
    };
    const [four,five]=SIZES.map(rehire);
    expect(five).toEqual(four);
    expectPicked(four,{companyId:'south',businessUnitId:'bu-s-f',departmentId:'dept-s-b',positionId:'pos-s-c',gradeId:'grade-a',managerEmploymentId:'mgr-s-l',employmentType:'full_time'});
  });
});

describe('9d152a92 — Draft Employee (Employment step) saves the same draft in both modes',()=>{
  it('Department, Position, Grade and Direct Superior picked the same way save the same employment',async()=>{
    const superiors=[{id:'mg-1',label:'E0001 – Aisha Rahman'},{id:'mg-2',label:'E0002 – Bala Krishnan'},{id:'mg-3',label:'E0013 – Aisha Tan'},{id:'mg-4',label:'E0021 – Chong Wei'},{id:'mg-5',label:'E0034 – Devi Nair'}];
    const data:EmployeeDraftData={
      profile:{fullName:'Nadia Yusof',primaryEmail:'nadia@acme.test',employeeCode:'ABC00100'},
      employment:{companyId:'co-1',employmentType:'full_time',hiredOn:todayInKualaLumpur()},
    };
    const fields:[string,string][]=[['employment.organisation_assignment.departmentname','Logistics'],['employment.organisation_assignment.positionname','Analyst'],
      ['employment.organisation_assignment.gradename','Grade A'],['employment.direct_superior_and_history.superioremploymentid','E0002 – Bala Krishnan']];
    const draft=async(size:Size)=>{
      const {unmount}=wrap(<EmployeeWizard today={todayInKualaLumpur()} draftId="draft-1" reservedEmployeeCode="ABC00100" initialData={data} initialStep={2} initialTab="job"
        companies={[{id:'co-1',label:'Acme Sdn Bhd'}]} businessUnits={[]}
        departments={departments.slice(0,size).map(d=>({id:d.id,label:d.name,companies:'co-1',businessUnitId:'',buCompanies:''}))}
        positions={positions.slice(0,size).map(p=>({id:p.id,label:p.name,companies:'co-1'}))} costCenters={[]}
        grades={grades.slice(0,size).map(g=>({id:g.id,label:g.name}))} managers={superiors.slice(0,size)}
        nationalityOptions={[]} profileOptions={{salutation:[],religion:[],race:[]}} relationshipOptions={[]} countryOptions={[]} stateOptions={[]}/>);
      const panel=([...document.querySelectorAll('[data-tabpanel]')] as HTMLElement[]).filter(p=>!p.hidden);
      expect(panel,'exactly one panel is shown').toHaveLength(1);
      const control=(fieldId:string)=>panel[0].querySelector(
        `select[data-personnel-field="${fieldId}"], button[aria-haspopup="listbox"][data-personnel-field="${fieldId}"]`) as HTMLElement;
      for(const [fieldId] of fields)expect(isSearchableChoice(control(fieldId)),`${fieldId} with ${size} choices`).toBe(size===5);
      for(const [fieldId,label] of fields)pickOption(control(fieldId),label);
      await userEvent.click(screen.getByRole('button',{name:messages.people.wizard.saveDraft}));
      await waitFor(()=>expect(draftActions.saveDraftAction).toHaveBeenCalledTimes(1));
      const saved=draftActions.saveDraftAction.mock.calls[0][1] as EmployeeDraftData;
      unmount();draftActions.saveDraftAction.mockClear();
      return saved;
    };
    const four=await draft(4),five=await draft(5);
    expect(five).toEqual(four);
    expect(four.employment).toMatchObject({departmentId:'dept-log',positionId:'pos-a',gradeId:'grade-a',reportingManagerEmploymentId:'mg-2'});
  });
});
