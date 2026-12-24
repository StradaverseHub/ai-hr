/** Board eb01800b — the Employment History line for a dated record that is not a career movement, and the New Event
 * refusal that names it and links to that line. Actual components, fictional data; the database owners are proven in
 * movement-record-change.test.ts. */
vi.mock('../components/derived-organisation-fields',()=>({useDerivedOrganisation:()=>({data:{status:'legacy'},loading:false,failed:false}),DerivedOrganisationFields:()=>null}));
const actions=vi.hoisted(()=>({context:vi.fn(),preview:vi.fn(),save:vi.fn(),upload:vi.fn(),confirm:vi.fn()}));
vi.mock('../app/admin/personnel/information-correction-actions',()=>({informationContextAction:actions.context,previewInformationAction:actions.preview,saveInformationAction:actions.save,previewInformationUploadAction:actions.upload,confirmInformationUploadAction:actions.confirm}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn(),push:vi.fn()})}));
import {afterEach,describe,expect,it,vi} from 'vitest';
import type {ReactNode} from 'react';
import {cleanup,render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {NextIntlClientProvider} from 'next-intl';
import en from '../messages/en.json';
import type {AssignmentRecordSource} from '../core/assignment-record-source';
import {MovementRecordChangeActions,MovementRecordChangeSummary,type MovementRecordChangeLabels} from '../app/admin/personnel/[employmentId]/movement-record-change';
import {MovementRefusalText} from '../app/admin/personnel/[employmentId]/movement-refusal-text';
import {withMovementRecordMarker} from '../lib/assignment-blocked-message';

const r=en.people.detail.movement.recordChange,fieldNames=en.people.informationCorrection.fields;
const fieldLabels={companyId:fieldNames.companyId,employmentType:fieldNames.employmentType,businessUnitId:fieldNames.businessUnitId,departmentId:fieldNames.departmentId,positionId:fieldNames.positionId};
const record:AssignmentRecordSource={versionId:'0b7c6f2e-8d3a-4c51-9a8e-1f2d3c4b5a69',kind:'correction',effectiveDate:'2026-11-12',fields:['departmentId','positionId'],
 values:[{field:'departmentId',before:'DP0007',after:'DP0009'},{field:'positionId',before:'J0854',after:'J0860'}],changesValues:true,eventId:'fictional-event',sequence:7,
 actorId:'fictional-user',actorName:'SAMPLE HR USER',recordedAt:'2026-11-12T02:00:00.000Z',movementType:null};
const labels=(kind:AssignmentRecordSource['kind']):MovementRecordChangeLabels=>({title:r.kind[kind==='movement'?'untagged':kind],badge:r.badge,recorded:'by SAMPLE HR USER on 12-Nov-2026',noFields:r.noFields,
 view:en.people.detail.movement.view,changed:r.changed,before:en.people.detail.movement.detail.beforeChanges,after:en.people.detail.movement.detail.afterChanges,
 effectiveDate:en.people.informationCorrection.effectiveDate,correct:r.correct,hint:kind==='mapping'?r.mappingHint:kind==='correction'?r.editHint:r.correctHint,
 edit:en.people.detail.movement.edit,delete:en.people.detail.movement.delete,earlierVersions:r.earlierVersions,earlierRecorded:{'fictional-earlier-event':'by SAMPLE HR USER on 10-Nov-2026'},
 deletedBadge:r.deletedBadge,deleted:'',reason:r.reason,whyNoActions:'',unavailable:'',correctedValues:r.correctedValues,showBefore:r.showBefore});
const wrap=(node:ReactNode)=>render(<NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>);
afterEach(()=>{cleanup();vi.clearAllMocks();});

describe('an Employment History record line',()=>{
 it('says what the record is, marks it as a correction and names the fields and who recorded it',()=>{
  const {container}=wrap(<MovementRecordChangeSummary record={record} fieldLabels={fieldLabels} labels={labels('correction')}/>);
  expect(screen.getByText(r.kind.correction)).toBeInTheDocument();
  expect(screen.getByText(r.badge)).toBeInTheDocument();
  expect(container.querySelector('[data-record-fields]')?.textContent).toBe('Department, Position · by SAMPLE HR USER on 12-Nov-2026');
 });
 it('offers View with the recorded values, and Edit opens Information-Only Correction on the correction’s Effective Date (f3d30999)',async()=>{
  actions.context.mockResolvedValue({correctionError:'Fictional context unavailable'});
  const user=userEvent.setup();
  const {container}=wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={record} fieldLabels={fieldLabels} labels={labels('correction')} effectiveDateText="12-Nov-2026" canCorrect canEdit/>);
  await user.click(screen.getByText(en.people.detail.movement.view));
  expect(container.querySelector('[data-record-value="departmentId"]')?.textContent).toContain('DP0007 → After Changes DP0009');
  expect(screen.getByText(r.editHint)).toBeInTheDocument();
  // An Information corrected line says Edit, not Correct.
  expect(screen.queryByRole('button',{name:r.correct})).toBeNull();
  const edit=screen.getByRole('button',{name:en.people.detail.movement.edit});
  expect(edit).toHaveAttribute('data-record-edit','fictional-event');
  await user.click(edit);
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  await waitFor(()=>expect(actions.context).toHaveBeenCalledWith('fictional-subject','2026-11-12'));
 });
 it('keeps Correct for an untagged assignment change',async()=>{
  wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={{...record,kind:'untagged',eventId:null,values:[]}} fieldLabels={fieldLabels} labels={labels('untagged')} effectiveDateText="12-Nov-2026" canCorrect/>);
  expect(screen.getByRole('button',{name:r.correct})).toBeInTheDocument();
  expect(screen.queryByRole('link',{name:en.people.detail.movement.delete})).toBeNull();
 });
 it('shows Delete only with the movement delete permission and a deletable correction, linking to its review (f3d30999)',()=>{
  const href='/admin/personnel/fictional-subject/movement/delete-correction/fictional-event';
  wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={record} fieldLabels={fieldLabels} labels={labels('correction')} effectiveDateText="12-Nov-2026" canCorrect canEdit deleteHref={href}/>);
  expect(screen.getByRole('link',{name:en.people.detail.movement.delete})).toHaveAttribute('href',href);
  cleanup();
  // No permission (the page passes no address) or no maintain authority: no Delete, no Edit.
  wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={record} fieldLabels={fieldLabels} labels={labels('correction')} effectiveDateText="12-Nov-2026" canCorrect canEdit/>);
  expect(screen.queryByRole('link',{name:en.people.detail.movement.delete})).toBeNull();
  cleanup();
  wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={record} fieldLabels={fieldLabels} labels={labels('correction')} effectiveDateText="12-Nov-2026" canCorrect={false} canEdit deleteHref={href}/>);
  expect(screen.queryByRole('link',{name:en.people.detail.movement.delete})).toBeNull();
  expect(screen.queryByRole('button',{name:en.people.detail.movement.edit})).toBeNull();
 });
 it('lists an edited correction’s earlier versions under View (f3d30999)',async()=>{
  const user=userEvent.setup();
  const edited:AssignmentRecordSource={...record,earlier:[{eventId:'fictional-earlier-event',sequence:5,recordedAt:'2026-11-10T02:00:00.000Z',actorId:'fictional-user',actorName:'SAMPLE HR USER',values:[{field:'departmentId',before:'DP0007',after:'DP0008'}]}]};
  const {container}=wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={edited} fieldLabels={fieldLabels} labels={labels('correction')} effectiveDateText="12-Nov-2026" canCorrect canEdit/>);
  await user.click(screen.getByText(en.people.detail.movement.view));
  expect(screen.getByText(r.earlierVersions)).toBeInTheDocument();
  const version=container.querySelector('[data-record-earlier-version="5"]');
  expect(version?.textContent).toContain('DP0007 → After Changes DP0008');
  expect(version?.textContent).toContain('by SAMPLE HR USER on 10-Nov-2026');
 });
 it('marks a deleted correction Deleted with who, when and why, and offers no Edit or Delete (f3d30999)',()=>{
  const deleted:AssignmentRecordSource={...record,versionId:'withdrawn-fictional-event',withdrawn:{at:'2026-12-02T02:00:00.000Z',actorId:'fictional-user',actorName:'SAMPLE HR USER',reason:'Created by mistake for the wrong employee'}};
  const deletedLabels={...labels('correction'),deleted:'Deleted by SAMPLE HR USER on 02-Dec-2026 · Created by mistake for the wrong employee'};
  const {container}=wrap(<><MovementRecordChangeSummary record={deleted} fieldLabels={fieldLabels} labels={deletedLabels}/>
   <MovementRecordChangeActions employmentId="fictional-subject" record={deleted} fieldLabels={fieldLabels} labels={deletedLabels} effectiveDateText="12-Nov-2026" canCorrect canEdit deleteHref="/x"/></>);
  expect(container.querySelector('[data-record-deleted]')?.textContent).toBe(r.deletedBadge);
  expect(screen.getByText(r.kind.correction)).toHaveClass('line-through');
  expect(container.querySelector('[data-record-fields]')?.textContent).toBe('Deleted by SAMPLE HR USER on 02-Dec-2026 · Created by mistake for the wrong employee');
  expect(screen.queryByRole('button',{name:en.people.detail.movement.edit})).toBeNull();
  expect(screen.queryByRole('link',{name:en.people.detail.movement.delete})).toBeNull();
 });
 it('offers no Correct without maintain authority, and never for an organisation-structure update',()=>{
  wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={record} fieldLabels={fieldLabels} labels={labels('correction')} effectiveDateText="12-Nov-2026" canCorrect={false}/>);
  expect(screen.queryByRole('button',{name:r.correct})).toBeNull();
  cleanup();
  wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={{...record,kind:'mapping',fields:['businessUnitId'],values:[]}} fieldLabels={fieldLabels} labels={labels('mapping')} effectiveDateText="12-Nov-2026" canCorrect/>);
  expect(screen.queryByRole('button',{name:r.correct})).toBeNull();
  expect(screen.getByText(en.people.detail.movement.view)).toBeInTheDocument();
 });
});

describe('why an Information corrected line has no Edit or Delete, and its reason (board 63a82cd0)',()=>{
 it('shows the reason HR gave in View, for the line and for each earlier version',async()=>{
  const user=userEvent.setup();
  const reasoned:AssignmentRecordSource={...record,reason:'Company keyed wrongly at hire',earlier:[{eventId:'fictional-earlier-event',sequence:5,recordedAt:'2026-11-10T02:00:00.000Z',actorId:'fictional-user',actorName:'SAMPLE HR USER',values:[{field:'departmentId',before:'DP0007',after:'DP0008'}],reason:'Fictional first attempt'}]};
  const {container}=wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={reasoned} fieldLabels={fieldLabels} labels={labels('correction')} effectiveDateText="12-Nov-2026" canCorrect canEdit/>);
  await user.click(screen.getByText(en.people.detail.movement.view));
  expect(container.querySelector('[data-record-reason]')?.textContent).toBe(`${r.reason}: Company keyed wrongly at hire`);
  expect(container.querySelector('[data-record-earlier-reason]')?.textContent).toBe(`${r.reason}: Fictional first attempt`);
  // No disclosure when every action is offered.
  expect(container.querySelector('[data-record-unavailable]')).toBeNull();
 });
 it('explains a Correct hire details correction in plain words and names where to change it',async()=>{
  const user=userEvent.setup();
  const hire:AssignmentRecordSource={...record,unavailable:{reason:'otherOwner',owner:'hire'}};
  const blocked={...labels('correction'),whyNoActions:r.why.both,unavailable:r.unavailable.otherOwnerHire};
  const {container}=wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={hire} fieldLabels={fieldLabels} labels={blocked} effectiveDateText="12-Nov-2026" canCorrect canEdit={false}/>);
  expect(screen.queryByRole('button',{name:en.people.detail.movement.edit})).toBeNull();
  expect(screen.queryByRole('link',{name:en.people.detail.movement.delete})).toBeNull();
  const note=container.querySelector('[data-record-unavailable]');
  expect(note).toHaveAttribute('data-record-unavailable','otherOwner');
  await user.click(screen.getByText(r.why.both));
  expect(note?.textContent).toBe(r.why.both+r.unavailable.otherOwnerHire);
  expect(note?.textContent).not.toMatch(/otherOwner|movement_|permission/);
 });
 it('explains a missing Delete for a role without the delete permission, beside Edit',()=>{
  const {container}=wrap(<MovementRecordChangeActions employmentId="fictional-subject" record={record} fieldLabels={fieldLabels}
   labels={{...labels('correction'),whyNoActions:r.why.delete,unavailable:r.unavailable.permissionDelete}} effectiveDateText="12-Nov-2026" canCorrect canEdit/>);
  expect(screen.getByRole('button',{name:en.people.detail.movement.edit})).toBeInTheDocument();
  expect(container.querySelector('[data-record-unavailable="permission"]')?.textContent).toBe(r.why.delete+r.unavailable.permissionDelete);
 });
 it('never shows the disclosure on a deleted line or on a record that is not a correction',()=>{
  const blocked={...labels('correction'),whyNoActions:r.why.both,unavailable:r.unavailable.left};
  const {container}=wrap(<><MovementRecordChangeActions employmentId="fictional-subject" record={{...record,withdrawn:{at:'2026-12-02T02:00:00.000Z',actorId:null,actorName:null,reason:'Fictional'}}} fieldLabels={fieldLabels} labels={blocked} effectiveDateText="12-Nov-2026" canCorrect/>
   <MovementRecordChangeActions employmentId="fictional-subject" record={{...record,kind:'untagged',eventId:null,values:[]}} fieldLabels={fieldLabels} labels={blocked} effectiveDateText="12-Nov-2026" canCorrect/></>);
  expect(container.querySelector('[data-record-unavailable]')).toBeNull();
 });
});

describe('the New Event refusal',()=>{
 it('names the record and links to its line in Employment History',()=>{
  const message='An Information-Only Correction (Department, Position) dated 12-Nov-2026 starts after 02-Nov-2026. Move its Effective Date to on or before 02-Nov-2026, or check what it changed, then record this movement again.';
  const {container}=wrap(<MovementRefusalText message={withMovementRecordMarker(message,record.versionId)} employmentId="fictional-subject"/>);
  expect(container.textContent).toBe(message+' '+en.people.detail.assignmentBlocked.goToRecord);
  expect(screen.getByRole('link',{name:en.people.detail.assignmentBlocked.goToRecord})).toHaveAttribute('href','/admin/personnel/fictional-subject/movement/history#movement-record-'+record.versionId);
 });
 it('names an active correction that records another company before its date, with a link to its line (board 43b22d5e)',()=>{
  const c=en.people.detail.correctionCompanyConflict;
  const message=c.named.replace('{event}','Entity Transfer').replace('{date}','01-Apr-2026').replace('{fields}',' (Department)').replaceAll('{recordDate}','12-Nov-2026').replace('{company}','SAMPLE DEVELOPMENT SDN BHD');
  const {container}=wrap(<MovementRefusalText message={withMovementRecordMarker(message,record.versionId)} employmentId="fictional-subject"/>);
  expect(container.textContent).toBe(message+' '+en.people.detail.assignmentBlocked.goToRecord);
  expect(container.textContent).not.toContain('movement_correction_');
  expect(screen.getByRole('link',{name:en.people.detail.assignmentBlocked.goToRecord})).toHaveAttribute('href','/admin/personnel/fictional-subject/movement/history#movement-record-'+record.versionId);
 });
 it('shows any other refusal unchanged, with no link',()=>{
  const {container}=wrap(<MovementRefusalText message="A valid termination date (YYYY-MM-DD) is required." employmentId="fictional-subject"/>);
  expect(container.textContent).toBe('A valid termination date (YYYY-MM-DD) is required.');
  expect(screen.queryByRole('link')).toBeNull();
 });
});
