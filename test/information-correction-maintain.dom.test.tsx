/** Board 87938611 — HR maintains every Information corrected event from the Movement tab: a refusal that names a
 * correction links straight to its Edit and Delete (only where the correction and the viewer allow each), a line
 * another screen recorded links to that screen, Edit opens on arrival from such a link, and the Delete review of a
 * Group Join Date correction shows the dates and history start now and after, or names the record that keeps it.
 * Actual components, fictional data; the database owners are proven in information-correction-gjd-withdrawal.test.ts. */
vi.mock('../components/derived-organisation-fields',()=>({useDerivedOrganisation:()=>({data:{status:'legacy'},loading:false,failed:false}),DerivedOrganisationFields:()=>null}));
const actions=vi.hoisted(()=>({context:vi.fn(),preview:vi.fn(),save:vi.fn(),upload:vi.fn(),confirm:vi.fn()}));
vi.mock('../app/admin/personnel/information-correction-actions',()=>({informationContextAction:actions.context,previewInformationAction:actions.preview,saveInformationAction:actions.save,previewInformationUploadAction:actions.upload,confirmInformationUploadAction:actions.confirm}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn(),push:vi.fn()})}));
import {afterEach,describe,expect,it,vi} from 'vitest';
import type {ReactNode} from 'react';
import {cleanup,render,screen,waitFor} from '@testing-library/react';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import type {AssignmentRecordSource} from '../core/assignment-record-source';
import {MovementRecordChangeActions,type MovementRecordChangeLabels} from '../app/admin/personnel/[employmentId]/movement-record-change';
import {MovementRefusalText} from '../app/admin/personnel/[employmentId]/movement-refusal-text';
import {InformationCorrectionDeleteCard,type InformationCorrectionDeleteLabels} from '../app/admin/personnel/[employmentId]/information-correction-delete';
import {splitMovementRefusalLink,withMovementRefusalLink} from '../lib/assignment-blocked-message';
import {correctionEditHref} from '../lib/personnel-movement-navigation';
import type {InformationWithdrawalPreview} from '../lib/information-correction-withdrawal';

const r=en.people.detail.movement.recordChange;
const EVENT='5d0c7a1e-2b3f-4c6d-8e9f-0a1b2c3d4e5f',VERSION='0b7c6f2e-8d3a-4c51-9a8e-1f2d3c4b5a69';
const wrap=(node:ReactNode)=>render(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>);
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('a refusal that names an Information corrected event',()=>{
 const message='This Transfer on 10-Jan-2026 conflicts with the Information corrected event (Business Unit) dated 15-Jan-2026.';
 const marked=(edit:boolean,del:boolean,versionId:string|null=VERSION)=>withMovementRefusalLink(message,{kind:'correction',id:EVENT,effectiveOn:'2026-01-15',edit,delete:del,versionId});
 it('round-trips the marker and never shows it',()=>{
  expect(splitMovementRefusalLink(marked(true,true))).toEqual({text:message,link:{kind:'correction',id:EVENT,effectiveOn:'2026-01-15',edit:true,delete:true,versionId:VERSION}});
  expect(splitMovementRefusalLink(marked(false,true,null))).toEqual({text:message,link:{kind:'correction',id:EVENT,effectiveOn:'2026-01-15',edit:false,delete:true,versionId:null}});
  // A malformed marker stays plain text.
  expect(splitMovementRefusalLink(message+' [[information-correction:not-an-id:2026-01-15:ed]]').link).toBeNull();
 });
 it('links straight to Edit and Delete when the viewer may use both',()=>{
  const {container}=wrap(<MovementRefusalText message={marked(true,true)} employmentId="fictional-subject" correctionAccess={{canCorrect:true,canDelete:true}}/>);
  expect(container.textContent).not.toContain('[[');
  expect(screen.getByRole('link',{name:r.conflictEdit})).toHaveAttribute('href',`/admin/personnel/fictional-subject/movement/history?editCorrection=${EVENT}#movement-record-${VERSION}`);
  expect(screen.getByRole('link',{name:r.conflictDelete})).toHaveAttribute('href',`/admin/personnel/fictional-subject/movement/delete-correction/${EVENT}`);
 });
 it('offers each action only with its permission and only when the correction allows it',()=>{
  wrap(<MovementRefusalText message={marked(true,true)} employmentId="fictional-subject" correctionAccess={{canCorrect:true,canDelete:false}}/>);
  expect(screen.getByRole('link',{name:r.conflictEdit})).toBeInTheDocument();
  expect(screen.queryByRole('link',{name:r.conflictDelete})).toBeNull();
  cleanup();
  // An Excel-only correction: Delete only.
  wrap(<MovementRefusalText message={marked(false,true)} employmentId="fictional-subject" correctionAccess={{canCorrect:true,canDelete:true}}/>);
  expect(screen.queryByRole('link',{name:r.conflictEdit})).toBeNull();
  expect(screen.getByRole('link',{name:r.conflictDelete})).toBeInTheDocument();
  cleanup();
  // No maintain access: neither; the line link remains.
  wrap(<MovementRefusalText message={marked(true,true)} employmentId="fictional-subject" correctionAccess={{canCorrect:false,canDelete:true}}/>);
  expect(screen.queryByRole('link',{name:r.conflictEdit})).toBeNull();
  expect(screen.queryByRole('link',{name:r.conflictDelete})).toBeNull();
  expect(screen.getByRole('link',{name:en.people.detail.assignmentBlocked.goToRecord})).toHaveAttribute('href',`/admin/personnel/fictional-subject/movement/history#movement-record-${VERSION}`);
 });
 it('keeps the context of the page in both links',()=>{
  expect(correctionEditHref('p',EVENT,{showCorrected:'1',from:'org'})).toBe(`/admin/personnel/p/movement/history?showCorrected=1&from=org&editCorrection=${EVENT}`);
  wrap(<MovementRefusalText message={marked(true,true,null)} employmentId="p" context={{showCorrected:'1'}} correctionAccess={{canCorrect:true,canDelete:true}}/>);
  expect(screen.getByRole('link',{name:r.conflictEdit})).toHaveAttribute('href',`/admin/personnel/p/movement/history?showCorrected=1&editCorrection=${EVENT}`);
  expect(screen.getByRole('link',{name:r.conflictDelete})).toHaveAttribute('href',`/admin/personnel/p/movement/delete-correction/${EVENT}?showCorrected=1`);
 });
});

describe('an Information corrected line',()=>{
 const record:AssignmentRecordSource={versionId:VERSION,kind:'correction',effectiveDate:'2026-01-15',fields:['businessUnitId'],values:[{field:'businessUnitId',before:'Infra',after:'Building'}],
  changesValues:true,eventId:EVENT,sequence:7,actorId:null,actorName:'SAMPLE HR USER',recordedAt:'2026-01-15T02:00:00.000Z',movementType:null};
 const labels:MovementRecordChangeLabels={title:r.kind.correction,badge:r.badge,recorded:'',noFields:r.noFields,view:en.people.detail.movement.view,changed:r.changed,
  before:en.people.detail.movement.detail.beforeChanges,after:en.people.detail.movement.detail.afterChanges,effectiveDate:en.people.informationCorrection.effectiveDate,correct:r.correct,hint:r.editHint,
  edit:en.people.detail.movement.edit,delete:en.people.detail.movement.delete,earlierVersions:r.earlierVersions,earlierRecorded:{},deletedBadge:r.deletedBadge,deleted:'',reason:r.reason,whyNoActions:'',unavailable:'',correctedValues:r.correctedValues,showBefore:r.showBefore};
 it('opens Edit on arrival from a refusal link',async()=>{
  actions.context.mockResolvedValue({correctionError:'Fictional context unavailable'});
  wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={record} fieldLabels={{businessUnitId:'Business Unit'}} labels={labels} effectiveDateText="15-Jan-2026" canCorrect canEdit editOpen/>);
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  await waitFor(()=>expect(actions.context).toHaveBeenCalledWith('fictional-subject','2026-01-15'));
  cleanup();
  wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={record} fieldLabels={{businessUnitId:'Business Unit'}} labels={labels} effectiveDateText="15-Jan-2026" canCorrect canEdit/>);
  expect(screen.queryByRole('dialog')).toBeNull();
 });
 it('links a Correct hire details correction to that screen',()=>{
  const href='/admin/personnel/fictional-subject/movement/correct-hire';
  const {container}=wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={{...record,unavailable:{reason:'otherOwner',owner:'hire'}}} fieldLabels={{}}
   labels={{...labels,whyNoActions:r.why.both,unavailable:r.unavailable.otherOwnerHire,unavailableLink:{href,label:r.unavailableLink.hire}}} effectiveDateText="15-Jan-2026" canCorrect canEdit={false}/>);
  expect(container.querySelector('[data-record-unavailable-link]')).toHaveAttribute('href',href);
  expect(container.querySelector('[data-record-unavailable-link]')?.textContent).toBe(r.unavailableLink.hire);
 });
});

describe('the Delete review of a Group Join Date correction',()=>{
 const d=r.deleteReview;
 const labels:InformationCorrectionDeleteLabels={title:d.title,intro:'',saved:'',savedReason:d.savedReason,field:d.field,now:d.now,after:d.after,kept:d.kept,restoredTitle:d.restoredTitle,restored:{},
  closedPayroll:'',reason:d.reason,reasonPlaceholder:d.reasonPlaceholder,confirm:d.confirm,cancel:d.cancel};
 const preview:InformationWithdrawalPreview={eventId:EVENT,sequence:9,employmentId:'fictional-subject',employeeCode:'EMP-0412',name:'Fictional Employee',effectiveOn:'2024-01-02',reason:'Imported',savedAt:'2026-12-01T02:00:00.000Z',actor:null,
  rows:[{field:'hiredOn',now:'02-Jan-2024',after:'02-Jan-2023',kept:false,date:true},{field:'joinDate',now:'02-Jan-2024',after:'02-Jan-2023',kept:false,date:true},{field:'gradeId',now:'G5',after:'G4',kept:false},{field:'historyStart',now:'02-Jan-2024',after:'02-Jan-2023',kept:false,date:true}],
  restoredCorrections:[],closedPayrollPeriods:[],chain:[9]};
 const fieldLabels={hiredOn:'Group Join Date',joinDate:'Join Date',gradeId:'Job Grade',historyStart:d.historyStart};
 it('shows Group Join Date, Join Date, Grade and History starts now and after',()=>{
  const {container}=wrap(<InformationCorrectionDeleteCard employmentId="fictional-subject" preview={preview} error={null} labels={labels} fieldLabels={fieldLabels} cancelHref="/back" context={{}} action={async()=>{}}/>);
  expect([...container.querySelectorAll('[data-delete-field]')].map(row=>row.textContent)).toEqual([
   'Group Join Date02-Jan-202402-Jan-2023','Join Date02-Jan-202402-Jan-2023','Job GradeG5G4',d.historyStart+'02-Jan-202402-Jan-2023']);
  expect(screen.getByRole('button',{name:d.confirm})).toBeInTheDocument();
 });
 it('names the record that keeps it and links to it, with no Delete button',()=>{
  const text='Deleting this correction puts back the Group Join Date 02-Jan-2024 and starts the employee’s history on 02-Jan-2024. The Transfer on 10-Jun-2023 is before that date. Roll back or re-date that movement first.';
  const {container}=wrap(<InformationCorrectionDeleteCard employmentId="fictional-subject" preview={null} error={text} errorLink={{href:'/admin/personnel/fictional-subject/movement/view/fictional-movement',label:d.dependent.openMovement}}
   labels={labels} fieldLabels={{}} cancelHref="/back" context={{}} action={async()=>{}}/>);
  expect(screen.getByRole('alert').textContent).toBe(text+d.dependent.openMovement);
  expect(container.querySelector('[data-delete-dependent-link]')).toHaveAttribute('href','/admin/personnel/fictional-subject/movement/view/fictional-movement');
  expect(screen.queryByRole('button',{name:d.confirm})).toBeNull();
 });
});
