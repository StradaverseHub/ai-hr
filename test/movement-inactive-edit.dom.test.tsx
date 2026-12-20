vi.mock('../components/derived-organisation-fields',()=>({useDerivedOrganisation:()=>({data:{status:'legacy'},loading:false,failed:false}),DerivedOrganisationFields:()=>null}));
import fs from 'node:fs';
import path from 'node:path';
import {describe,it,expect,vi} from 'vitest';
import {render,screen} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import {MovementNewEvent} from '../app/admin/personnel/[employmentId]/movement-new-event';
import type {MovementCurrentValues} from '../app/admin/personnel/[employmentId]/movement-new-event';
import {PERSONNEL_FIELDS} from '../lib/personnel-field-registry';
import {todayInKualaLumpur} from '../lib/hr-date';
import messages from '../messages/en.json';
import {choiceValue} from './helpers/choice-select';
vi.mock('../app/admin/personnel/[employmentId]/actions',()=>({createMovementEventAction:vi.fn(),editMovementEventAction:vi.fn()}));

const current:MovementCurrentValues={companyId:'company-a',companyName:'Fictional A',departmentId:'department-a',positionId:null,businessUnitId:null,locationId:null,employmentType:'full_time',gradeId:null,managerEmploymentId:null,basicSalary:'3500.00',currency:'MYR',payMode:'monthly',paymentTerm:'monthly',orgDivision:null,employmentCategory:null,orgRegion:null,orgBranch:null,orgTeam:null,orgSection:null,orgLine:null,orgBase:null};
const profileOptions:Record<string,{value:string;label:string}[]>={};
for(const field of PERSONNEL_FIELDS)if(field.allowedValuesOwner?.startsWith('profile_option:'))profileOptions[field.allowedValuesOwner.slice(15)]=[];
const base={employmentId:'fictional-employee',today:todayInKualaLumpur(),isBlacklisted:false,current,departments:[{id:'department-a',name:'Fictional department'}],positions:[],businessUnits:[],grades:[],locations:[],managers:[],employmentTypes:[{value:'full_time',label:'Full time'}],profileOptions,terminationReasons:[],cancelHref:'/fictional-cancel'};
const active={code:'transfer',label:'Active transfer',behaviourKind:'transfer'};
const inactive={code:'fictional_career_step',label:'Retired career step',behaviourKind:'promotion'};
const edit={movementId:'fictional-movement',kind:inactive.code,effectiveDate:base.today,endDate:null,remarks:null,allowedKinds:[inactive.code,active.code],payrollWarning:false};
const mount=(props:Parameters<typeof MovementNewEvent>[0])=>render(<NextIntlClientProvider locale="en" messages={messages}><MovementNewEvent {...props}/></NextIntlClientProvider>);

describe('an inactive custom Movement keeps its authorized Edit behavior metadata',()=>{
 it('renders the real comparison grid and editable retained facts for the inactive current code',()=>{
  const {container}=mount({...base,types:[active,inactive],edit});
  expect(screen.getByText(messages.people.detail.movement.detail.beforeChanges)).toBeInTheDocument();
  expect(screen.getByText(messages.people.detail.movement.detail.afterChanges)).toBeInTheDocument();
  expect(container.querySelector('select[name="kind"]')).toHaveValue(inactive.code);
  expect(screen.getByRole('option',{name:inactive.label})).toHaveValue(inactive.code);
  expect(choiceValue('departmentId',container)).toBe('department-a'); // 9d152a92 — one department: a plain select
  expect(container.querySelector('input[name="basicSalary"]')).toHaveValue(3500);
  expect(container.querySelector('select[name="companyId"]')).toBeNull();
  expect(screen.queryByRole('option',{name:'Other inactive type'})).toBeNull();
 });
 it('keeps record-only custom behavior out of the comparison grid',()=>{
  const type={...inactive,behaviourKind:'secondment'};
  const {container}=mount({...base,types:[active,type],edit});
  expect(container.querySelector('select[name="kind"]')).toHaveValue(type.code);
  expect(screen.getByText(messages.people.detail.movement.detail.beforeChanges)).toBeInTheDocument();
  expect(container.querySelector('[data-employment-information="groupJoinDate"] input')).toBeNull();
  expect(container.querySelector('input[name="basicSalary"]')).toBeNull();
 });
 it('keeps New Event limited to its active catalogue',()=>{
  const {container}=mount({...base,types:[active]});
  expect(container.querySelector('select[name="kind"]')).toHaveValue(active.code);
  expect(screen.queryByRole('option',{name:inactive.label})).toBeNull();
 });
 it('the actual parent excludes Contract posting types while retaining active New Event metadata and the inactive edited code',()=>{
  const source=fs.readFileSync(path.resolve(__dirname,'../app/admin/personnel/[employmentId]/page.tsx'),'utf8');
  const propsStart=source.indexOf('const movementFormProps'),propsEnd=source.indexOf('const newEventCard',propsStart);
  expect(propsStart).toBeGreaterThanOrEqual(0);expect(propsEnd).toBeGreaterThan(propsStart+500);
  const props=source.slice(propsStart,propsEnd);
  expect(props).toContain('types: movementTypes');expect(props).toMatch(/\.filter\(\(r\) => r\.active\s*&&\s*!isContractPostingMovementKind\(r\.behaviourKind\)\)/);
  const start=source.indexOf('const editEventCard'),end=source.indexOf('const hireCorrectionCard',start);
  expect(start).toBeGreaterThanOrEqual(0);expect(end).toBeGreaterThan(start+500);
  const parent=source.slice(start,end);
  expect(parent).toContain('.filter((r) => !isContractPostingMovementKind(r.behaviourKind)&&(r.active || r.code === (movementEditRow.correctionKind ?? movementEditRow.kind)))');
  expect(parent).toContain('behaviourKind: r.behaviourKind');
  expect(parent).toContain('kind: movementEditRow.correctionKind ?? movementEditRow.kind');
  expect(parent).toContain('allowedKinds: Array.from(new Set([movementEditRow.correctionKind ?? movementEditRow.kind, ...movementTypes.filter(r => r.active&&!isContractPostingMovementKind(r.behaviourKind)).map(r => r.code)]))');
 });
});
