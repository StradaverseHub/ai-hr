/**
 * The Employees pack's tool contracts (AI-native rebuild, phase 2 slice P2-1 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * One read: the documents kept on one employee's record, as Personnel › an employee › Documents lists them. Titles and
 * categories can point at health or family, so each goes through the harness's sensitive-label screen; what a person
 * typed as a description, the file name and the file itself are never offered. Opening a file is a person's: it is
 * audited as a download (PDPA) and stays on the Documents tab.
 *
 * Row security would answer "no documents" for an employee the caller cannot see, so the contract first reads the
 * employment as the caller and refuses when it is not there.
 *
 * P2-2 adds the profile, without one personal value leaving the product: the caller's own profile as which details are
 * filled in and which are missing, the caller's own change requests as which fields each one names and where it stands,
 * and the requests that wait for the caller's decision as who asked and when. Two changes run through the checkpoint by
 * their steps in ./changes.ts, each with the person's own words typed on the card: rejecting a profile change request
 * (approving one writes the new values into the record, and stays in Personnel), and changing an ordinary document's
 * title, category or description.
 *
 * P2-5 adds deleting an ordinary document (./changes.ts): the person confirms it on the card, and nothing is typed.
 *
 * P2-6 adds the caller's own profile change request, bank details included: the model names the details, and the person
 * types every new value on the card.
 *
 * Upload and replace of a document (a person chooses the file, which a card cannot carry) stay on the pending list.
 *
 * P2-4 adds what the Compliance team watches for one company (./compliance.ts): probations that end soon with no decision,
 * and passports that expire soon, as dates and where each stands. No name, record id or passport detail is offered.
 *
 * Server-only, like `./service`; packs/register-tools.ts is the one importer.
 */
import {eq} from 'drizzle-orm';
import {z} from 'zod';
import {withTenant,type SessionContext} from '../../db/client';
import {employment} from '../../db/schema';
import {defineTool,registerPackTools,type ToolContract,type ToolField,type ToolInternalRule} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import {DELETE_DOCUMENT_STEPS,PROFILE_REQUEST_FIELDS_MAX,REJECT_PROFILE_REQUEST_STEPS,REQUEST_PROFILE_CHANGE_STEPS,UPDATE_DOCUMENT_DETAILS_STEPS} from './changes';
import {ComplianceCompanyRefused} from './compliance';
import {complianceDeadlines,decideProfileChange,deleteEmployeeDocument,listEmployeeDocuments,myProfile,myProfileChangeRequests,pendingProfileTaskMetadata,requestProfileChange,updateEmployeeDocumentMeta} from './service';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'|'screen'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});

/** The caller cannot see the employment: the read would otherwise answer "no documents". */
export class EmployeeNotVisible extends Error{constructor(){super('Employee not found (or not visible).');this.name='EmployeeNotVisible';}}
async function visibleEmployment(ctx:SessionContext,employmentId:string):Promise<string>{
 const id=employmentId.toLowerCase();
 const [row]=await withTenant(ctx,tx=>tx.select({id:employment.id}).from(employment).where(eq(employment.id,id)).limit(1));
 if(!row)throw new EmployeeNotVisible();
 return row.id;
}

const documents=defineTool({
 name:'employees.documents',pack:'employees',effect:'read',
 purpose:'The documents kept on one employee\'s record, newest first: each one\'s title, category, type, size and who added or last changed it. No file contents.',
 owner:'packs/employees/service.ts#listEmployeeDocuments',ownerFunction:listEmployeeDocuments,
 input:z.strictObject({employmentId:z.guid()}),
 call:async(owner,ctx,input)=>owner(ctx,await visibleEmployment(ctx,input.employmentId)),
 output:{shape:'list',audience:'visible_scope',fields:[
  f('id','id','never','Record id of the document.'),f('employmentId','id','never','Record id of the employment.'),
  f('title','label','minimum','The document\'s title.',{screen:'sensitive_label'}),
  f('category','label','minimum','The category an administrator gave it.',{screen:'sensitive_label'}),
  f('description','text','never','Free text an administrator typed.'),f('fileName','text','never','The uploaded file\'s name.'),
  f('mimeType','code','full','The file type.'),f('sizeBytes','integer','full','The file size in bytes.'),
  f('uploadedBy','name','minimum','Who added it.'),f('uploadedAt','datetime','minimum','When it was added.'),
  f('updatedBy','name','minimum','Who last changed it.'),f('updatedAt','datetime','minimum','When it was last changed.')]},
 refusals:[{code:'subject_not_authorised',when:error=>error instanceof EmployeeNotVisible}],
});

// ── The profile (P2-2): which details, never their values ───────────────────────

/** The details the caller's own profile shows on My Profile, by the name a reply may use. */
export const PROFILE_DETAILS=Object.freeze(['workEmail','personalEmail','phone','homeAddress','dateOfBirth','gender','maritalStatus','emergencyContact',
 'bankAccount','children'] as const);
type ProfileDetail=typeof PROFILE_DETAILS[number];
const present=(value:unknown)=>value!==null&&value!==undefined&&!(typeof value==='string'&&value.trim()==='');
/** myProfile's answer, reduced to whether each detail is there. The values themselves stay on My Profile. */
export function profileGaps(profile:Awaited<ReturnType<typeof myProfile>>):{detail:ProfileDetail;filled:boolean}[]|null{
 if(!profile?.person)return null;
 const p=profile.person,s=profile.statutory;
 const filled:Record<ProfileDetail,boolean>={
  workEmail:present(p.primaryEmail),personalEmail:present(p.personalEmail),phone:present(p.phone),
  homeAddress:present(p.addressLine1)||present(p.address),dateOfBirth:present(p.dateOfBirth),gender:present(p.gender),
  maritalStatus:present(p.maritalStatus),emergencyContact:present(p.emergencyContactName)&&(present(p.emergencyContactPhone)||present(p.emergencyContactPhone2)),
  bankAccount:present(s?.bankName)&&present(s?.bankAccountNo),children:s?.numChildren!==null&&s?.numChildren!==undefined,
 };
 return PROFILE_DETAILS.map(detail=>({detail,filled:filled[detail]}));
}
/** The caller has no profile of their own (a login linked to no person). */
export class OwnProfileUnavailable extends Error{constructor(){super('There is no profile of your own to read.');this.name='OwnProfileUnavailable';}}

const ownProfileGaps=defineTool({
 name:'employees.own_profile_gaps',pack:'employees',effect:'read',
 purpose:'Which details of the caller\'s own profile are filled in and which are missing. No value is given: the caller reads and changes them on My Profile.',
 owner:'packs/employees/service.ts#myProfile',ownerFunction:myProfile,
 input:z.strictObject({}),
 call:async(owner,ctx)=>{const gaps=profileGaps(await owner(ctx));if(!gaps)throw new OwnProfileUnavailable();return gaps;},
 output:{shape:'list',audience:'self',fields:[
  f('detail','enum','full','Which detail of the profile.',{values:PROFILE_DETAILS}),f('filled','boolean','full','Whether it is filled in.')]},
 refusals:[{code:'subject_not_authorised',when:error=>error instanceof OwnProfileUnavailable}],
});

/** The fields one request names, from its proposal as myProfileChangeRequests projects it (fields the caller may no
 * longer see are already gone). Field ids only: the values stay in the product. */
export function requestedFields(proposed:unknown):string[]{
 if(!proposed||typeof proposed!=='object'||Array.isArray(proposed))return [];
 const p=proposed as {v?:unknown;fields?:unknown;registers?:unknown};
 const ids=p.v===2
  ?[...(Array.isArray(p.fields)?p.fields:[]),...(Array.isArray(p.registers)?p.registers.flatMap(row=>Array.isArray((row as {fields?:unknown}).fields)?(row as {fields:unknown[]}).fields:[]):[])]
    .map(field=>(field as {fieldId?:unknown}).fieldId)
  :Object.keys(p);
 return [...new Set(ids.filter((id):id is string=>typeof id==='string'&&id.length>0&&id.length<=160))].sort();
}
const PROFILE_REQUEST_STATUSES=['pending','approved','rejected'] as const;
const OWN_REQUESTS_MAX=25;

const ownProfileRequests=defineTool({
 name:'employees.own_profile_requests',pack:'employees',effect:'read',
 purpose:'The caller\'s own profile change requests, newest first: which fields each one asks to change and whether it waits, was approved or was rejected. No value or reason is given: both are on My Profile.',
 owner:'packs/employees/service.ts#myProfileChangeRequests',ownerFunction:myProfileChangeRequests,
 input:z.strictObject({}),
 call:async(owner,ctx)=>(await owner(ctx,OWN_REQUESTS_MAX)).map(row=>({id:row.id,status:row.status,
  fields:requestedFields(row.proposed).map(field=>({field})),requestedAt:row.createdAt,decidedAt:row.decidedAt})),
 output:{shape:'list',audience:'self',fields:[
  f('id','id','never','Record id of the request.'),f('status','enum','full','Where the request stands.',{values:PROFILE_REQUEST_STATUSES}),
  f('fields','list','full','The fields it asks to change.',{of:[f('field','code','full','The field\'s name in the profile.')]}),
  f('requestedAt','datetime','minimum','When it was sent.'),f('decidedAt','datetime','minimum','When it was decided.')]},
});

const profileRequestsToDecide=defineTool({
 name:'employees.profile_requests_to_decide',pack:'employees',effect:'read',
 purpose:'The profile change requests that wait for the caller\'s decision, newest first: who asked and when. The new values are reviewed in Personnel.',
 owner:'packs/employees/service.ts#pendingProfileTaskMetadata',ownerFunction:pendingProfileTaskMetadata,
 input:z.strictObject({}),
 call:async(owner,ctx)=>{
  const rows=await owner(ctx);
  return {requests:rows.slice(0,OWN_REQUESTS_MAX).map(row=>({id:row.id,employmentId:row.employmentId,employee:row.employee,requestedAt:row.createdAt})),waiting:rows.length};
 },
 output:{shape:'object',audience:'assigned_approver',fields:[
  f('requests','list','minimum','The requests, at most twenty-five.',{of:[f('id','id','never','Record id of the request.'),
   f('employmentId','id','never','Record id of the employment.'),f('employee','name','minimum','Who asked.'),f('requestedAt','datetime','minimum','When they asked.')]}),
  f('waiting','integer','minimum','How many requests wait for the caller in all.')]},
});

// ── Changes: through the checkpoint only (./changes.ts) ──────────────────────────────────────────────────────

const id=z.guid();
const rejectProfileRequest=defineTool({
 name:'employees.reject_profile_request',pack:'employees',effect:'change',
 purpose:'Reject another person\'s profile change request that waits for the caller, with the reason the person types. Nothing in the employee\'s record changes, and they see the reason on My Profile.',
 owner:'packs/employees/service.ts#decideProfileChange',ownerFunction:decideProfileChange,
 input:z.strictObject({profileRequestId:id,reason:z.string().min(1).max(2000).optional()}),
 // ADR-0151: the reason is the person's, typed on the card.
 revision:1,humanInputs:['reason'],steps:REJECT_PROFILE_REQUEST_STEPS,
 facts:{undo:{possible:false,why:'A rejected request stays rejected. The employee can send the change again, and it is decided again.'},
  movesMoney:false,affects:'others',regulated:false,alwaysAPerson:null,changesControls:false,decision:true},
 output:{shape:'object',audience:'assigned_approver',fields:[f('currentStatus','enum','full','Where the request stands after the change.',{values:PROFILE_REQUEST_STATUSES})]},
});

const updateDocumentDetails=defineTool({
 name:'employees.update_document_details',pack:'employees',effect:'change',
 purpose:'Change the title, category or description of one ordinary document on another employee\'s record, as the person types them. The file is not touched.',
 owner:'packs/employees/service.ts#updateEmployeeDocumentMeta',ownerFunction:updateEmployeeDocumentMeta,
 input:z.strictObject({documentId:id,title:z.string().min(1).max(4000).optional(),category:z.string().max(4000).nullable().optional(),
  description:z.string().max(4000).nullable().optional()}),
 // ADR-0151: every word of the details is the person's, typed on the card.
 revision:1,humanInputs:['title','category','description'],steps:UPDATE_DOCUMENT_DETAILS_STEPS,
 facts:{undo:{possible:true,how:'Change the details again, here or on the Documents tab.',with:['employees.update_document_details']},
  movesMoney:false,affects:'others',regulated:false,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'visible_scope',fields:[f('saved','boolean','full','Whether the new details are saved.')]},
});

const deleteDocument=defineTool({
 name:'employees.delete_document',pack:'employees',effect:'change',
 purpose:'Delete one ordinary document, with its file, from another employee\'s record. The person confirms it on the card. A filed letter or contract is not offered.',
 owner:'packs/employees/service.ts#deleteEmployeeDocument',ownerFunction:deleteEmployeeDocument,
 input:z.strictObject({documentId:id}),
 // Nothing is typed: the card shows the document, and the person confirms or leaves it.
 revision:1,humanInputs:[],steps:DELETE_DOCUMENT_STEPS,
 facts:{undo:{possible:false,why:'The file is deleted. The deletion is recorded, and the document can be added again from the Documents tab.'},
  movesMoney:false,affects:'others',regulated:false,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'visible_scope',fields:[f('deleted','boolean','full','Whether the document is deleted.')]},
});

/** A personnel field id as the profile registry spells it, such as profile.personal_details.preferredname. */
const FIELD_ID=/^[a-z_]+\.[a-z0-9_]+\.[a-z0-9_]+$/;
const requestOwnProfileChange=defineTool({
 name:'employees.request_profile_change',pack:'employees',effect:'change',
 purpose:'Ask HR to change details of the caller\'s own profile, bank details included where the company offers them for a request. Name the details by their personnel field ids; the person types every new value on the card. HR approves or rejects it, and nothing changes until then.',
 owner:'packs/employees/service.ts#requestProfileChange',ownerFunction:requestProfileChange,
 input:z.strictObject({employmentId:id,fieldIds:z.array(z.string().max(200).regex(FIELD_ID)).min(1).max(PROFILE_REQUEST_FIELDS_MAX),
  fieldValues:z.string().min(2).max(2000).optional()}),
 // ADR-0151: every new value is the person's, typed on the card, as a JSON object of one string per named detail.
 revision:1,humanInputs:['fieldValues'],steps:REQUEST_PROFILE_CHANGE_STEPS,
 facts:{undo:{possible:false,why:'HR approves or rejects the request. The person can send another request with other values.'},
  movesMoney:false,affects:'self',regulated:false,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'self',fields:[f('currentStatus','enum','full','Where the request stands.',{values:PROFILE_REQUEST_STATUSES})]},
});

// ── Compliance (P2-4): the deadlines one company must keep ─────────────────────

const deadlines=defineTool({
 name:'employees.compliance_deadlines',pack:'employees',effect:'read',
 purpose:'For one company the caller administers: probations that end within 30 days with no decision for that end date, and passports that expire within 90 days, soonest first. Each is a date and where it stands; no name or passport detail.',
 owner:'packs/employees/service.ts#complianceDeadlines',ownerFunction:complianceDeadlines,
 input:z.strictObject({companyId:id}),
 call:(owner,ctx,input)=>owner(ctx,{companyId:input.companyId}),
 output:{shape:'object',audience:'admin',fields:[
  f('today','date','full','The HR date the deadlines are counted from.'),
  f('probations','list','full','Each probation that ends soon with no decision.',{of:[
   f('endsOn','date','minimum','When the probation ends.'),f('overdue','boolean','full','Whether the end date has passed.'),
   f('stage','enum','full','Where its review stands.',{values:['none','with_manager','with_hr']})]}),
  f('moreProbations','boolean','full','Whether more probations end soon than are listed.'),
  f('passports','list','full','Each passport that expires soon.',{of:[
   f('expiresOn','date','minimum','When the passport expires.'),f('expired','boolean','full','Whether it has already expired.')]}),
  f('morePassports','boolean','full','Whether more passports expire soon than are listed.')]},
 refusals:[{code:'subject_not_authorised',when:error=>error instanceof ComplianceCompanyRefused}],
});

export const EMPLOYEES_TOOLS:readonly ToolContract[]=Object.freeze([documents,ownProfileGaps,ownProfileRequests,profileRequestsToDecide,
 rejectProfileRequest,updateDocumentDetails,deadlines,deleteDocument,requestOwnProfileChange]);

/** Facade functions that are not tools, by name with the reason (see LEAVE_TOOL_INTERNAL): there is no pattern form. */
export const EMPLOYEES_TOOL_INTERNAL:readonly ToolInternalRule[]=Object.freeze([
 {reason:'A composition variant: it runs only inside a transaction its caller already holds, so no tool call can run it on its own.',names:[
  'deleteEmployeeDocumentTx','employeeDocumentMetadataSubjectTx','fileAcceptedContractDocumentTx','fileLetterArtifactTx','prepareEmployeeDocumentMetadataTx']},
 {reason:'A pure check or clean-up the document forms share; it reads and changes no record.',names:['normalizeEmployeeDocumentMetadata','resolveDocumentUpload']},
 {reason:'Opens a document\'s file: a person opens it on the Documents tab, where the download is audited. No file is given to a model.',names:['getEmployeeDocument']},
]);

registerPackTools({pack:'employees',contracts:EMPLOYEES_TOOLS,internal:EMPLOYEES_TOOL_INTERNAL});
