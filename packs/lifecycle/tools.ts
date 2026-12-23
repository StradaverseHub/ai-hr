/**
 * The Lifecycle pack's tool contracts (AI-native rebuild, phase 3 slice P3-1 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * One read of the live On/Off Boarding system (the V9 workflow and the native onboarding cases it shows), through the
 * owner the person's own page uses: `v9OwnWork`, which My onboarding & offboarding (/me/lifecycle) renders. The owner
 * answers as the caller, under the database's own rule (app.lc_v9_work and app.onboarding_v9_work): the caller's own
 * cases, and the work assigned to the caller on other people's cases. The older hub (/lifecycle) and its worklist read
 * the retired lc_case records, whose menu rows the V9 hierarchy replaced, so they are not offered.
 *
 * lifecycle.my_work gives both parts of that page, as one contract wraps one owner:
 *  - ownCases: the caller's own onboarding or offboarding, as where it stands, the join date or last working day, the
 *    caller's tasks and documents, the company items to return and the equipment handed over;
 *  - assigned: the tasks and item returns assigned to the caller on other employees' cases, with who each case is about.
 * Because part of it is about other people, its audience is theirs (`visible_scope`): every `minimum` field, the
 * caller's own dates included, leaves as a placeholder the person sees restored.
 *
 * It sends no employee number, case number, supervisor, company, typed reason or note, or document's
 * contents. Names of tasks, documents and items are company wording, held for the sensitive-label screen; every date and
 * every person's name is held (`minimum`).
 *
 * P3-5: lifecycle.open_cases, the open cases on HR's registers (New Joiners and Leavers, /lifecycle/v9), through
 * `openLifecycleCases`, a bounded read of its own: the registers' page loaders (v9Workspace, onboardingList) read every case,
 * the configuration and the staff list, and check signers company by company, so they stay pending. It sits on the
 * registers' staff row (`module_staff`, LIFECYCLE_STAFF_ROW), which the menu shows only to a login On/Off Boarding gives
 * one of the registers; the session's one statement asks that. Per case it sends whether it is a joiner or a leaver,
 * where it stands and three counts; the date and the person's name are held (`minimum`), and the company's name is held
 * and screened. No identity number, contact detail, pay, bank, reason, document, note, case number or record id.
 *
 * Server-only, like `./service`; packs/register-tools.ts is the one importer.
 */
import {z} from 'zod';
import {defineTool,registerPackTools,type ToolContract,type ToolField,type ToolInternalRule} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {LIFECYCLE_OPEN_CASES_MAX,LIFECYCLE_STAFF_ROW,openLifecycleCases,v9OwnWork,type LifecycleOpenCases,type LifecycleV9OwnCase} from './service';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'|'screen'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});

export const LIFECYCLE_MODULES=Object.freeze(['onboarding','offboarding'] as const);
export const CASE_STATES=Object.freeze(['pending','submitted','cleared','cancelled'] as const);
export const TASK_STATUSES=Object.freeze(['todo','progress','done','notNeeded'] as const);
export const RETURN_STATUSES=Object.freeze(['todo','progress','done','notReturned','notNeeded'] as const);
export const DOCUMENT_STATUSES=Object.freeze(['draft','sent','opened','completed','hrsigned','countersign','signed','acknowledged','superseded','withdrawn'] as const);
export const ITEM_KINDS=Object.freeze(['system','device'] as const);
export const RECEIPTS=Object.freeze(['none','received','problem'] as const);
/** The most assigned cases lifecycle.my_work lists. */
export const ASSIGNED_CASES_MAX=25;

const ISO_DATE=/^\d{4}-\d{2}-\d{2}$/;
const dateOf=(value:unknown):string|null=>typeof value==='string'&&ISO_DATE.test(value)?value:null;
const textOf=(value:unknown):string=>typeof value==='string'?value:'';
const RESOLVED=new Set(['done','notNeeded','notReturned']);
/** Work that is still open and whose due date has passed, by the HR date. */
const overdue=(status:string,dueOn:string|null,today:string)=>!RESOLVED.has(status)&&dueOn!==null&&dueOn<today;
const moduleOf=(module:string)=>module==='off'?'offboarding':'onboarding';

type Row=Pick<LifecycleV9OwnCase,'module'|'state'|'facts'|'tasks'|'items'>;
/** What both parts say about a case: its kind, where it stands and its one date. */
function caseFacts(c:Row){
 const module=moduleOf(c.module);
 return {module,state:c.state,joinDate:module==='onboarding'?dateOf(c.facts?.joinDate):null,lastDay:module==='offboarding'?dateOf(c.facts?.lastDay):null};
}
function tasksOf(c:Row,today:string){
 return (Array.isArray(c.tasks)?c.tasks:[]).map(task=>{
  const dueOn=dateOf(task.dueOn);
  return {name:textOf(task.name),status:task.status,dueOn,overdue:overdue(task.status,dueOn,today),required:task.required!==false};
 });
}
function returnsOf(c:Row,today:string){
 return (Array.isArray(c.items)?c.items:[]).map(item=>{
  const dueOn=dateOf(item.dueOn);
  return {name:textOf(item.name),kind:item.kind,status:item.status,dueOn,overdue:overdue(item.status,dueOn,today),reported:!!item.returnReported};
 });
}

/** The caller's own cases (`own`), as lifecycle.my_work describes them. */
export function ownCases(cases:readonly LifecycleV9OwnCase[],today:string){
 return cases.filter(c=>c.own===true).map(c=>({
  ...caseFacts(c),
  tasks:tasksOf(c,today),
  documents:(Array.isArray(c.documents)?c.documents:[]).map(document=>({name:textOf(document.name),status:document.status})),
  returns:returnsOf(c,today),
  equipment:(Array.isArray(c.equipment)?c.equipment:[]).map(item=>({name:textOf(item.name),kind:item.kind,handedOver:!!item.handedAt,
   receipt:item.receipt?.status??'none'})),
 }));
}

/** The work assigned to the caller on other people's cases, soonest due first, then by case. */
export function assignedWork(cases:readonly LifecycleV9OwnCase[],today:string){
 const rows=cases.filter(c=>c.own!==true).map(c=>{
  const tasks=tasksOf(c,today).map(task=>({name:task.name,status:task.status,dueOn:task.dueOn,overdue:task.overdue}));
  const returns=returnsOf(c,today).map(item=>({name:item.name,kind:item.kind,status:item.status,dueOn:item.dueOn,overdue:item.overdue}));
  const due=[...tasks,...returns].filter(work=>!RESOLVED.has(work.status)&&work.dueOn!==null).map(work=>work.dueOn as string).sort()[0]??'9999-12-31';
  return {order:due+'|'+c.id,row:{...caseFacts(c),employee:textOf(c.facts?.name),tasks,returns}};
 }).sort((a,b)=>a.order<b.order?-1:a.order>b.order?1:0);
 return {cases:rows.slice(0,ASSIGNED_CASES_MAX).map(entry=>entry.row),more:rows.length>ASSIGNED_CASES_MAX};
}

const CASE_KIND=()=>[
 f('module','enum','full','Whether the case is an onboarding or an offboarding.',{values:LIFECYCLE_MODULES}),
 f('state','enum','full','Where the case stands: being prepared, open, closed or cancelled.',{values:CASE_STATES})];
const myWork=defineTool({
 name:'lifecycle.my_work',pack:'lifecycle',effect:'read',
 purpose:'The caller\'s own onboarding or offboarding (where it stands, the date, their tasks, documents, items to return and equipment), and the tasks and item returns assigned to them on other employees\' cases, soonest due first, at most twenty-five cases. No employee or case number.',
 owner:'packs/lifecycle/service.ts#v9OwnWork',ownerFunction:v9OwnWork,
 input:z.strictObject({}),
 call:async(owner,ctx)=>{const cases=await owner(ctx),today=todayInKualaLumpur(),assigned=assignedWork(cases,today);
  return {ownCases:ownCases(cases,today),assigned:assigned.cases,moreAssigned:assigned.more};},
 output:{shape:'object',audience:'visible_scope',fields:[
  f('ownCases','list','full','The caller\'s own onboarding and offboarding cases.',{of:[...CASE_KIND(),
   f('joinDate','date','minimum','The caller\'s join date, for onboarding.'),
   f('lastDay','date','minimum','The caller\'s last working day, for offboarding.'),
   f('tasks','list','full','The tasks the caller does on the case.',{of:[
    f('name','label','minimum','The task, as the company names it.',{screen:'sensitive_label'}),
    f('status','enum','full','Where the task stands.',{values:TASK_STATUSES}),
    f('dueOn','date','minimum','When the task is due.'),
    f('overdue','boolean','full','Whether it is still open after its due date.'),
    f('required','boolean','full','Whether the case needs it done.')]}),
   f('documents','list','full','The documents HR sent the caller on the case.',{of:[
    f('name','label','minimum','The document, as the company names it.',{screen:'sensitive_label'}),
    f('status','enum','full','Where the document stands.',{values:DOCUMENT_STATUSES})]}),
   f('returns','list','full','The company items the caller returns when leaving.',{of:[
    f('name','label','minimum','The item, as the company names it.',{screen:'sensitive_label'}),
    f('kind','enum','full','A device or a system account.',{values:ITEM_KINDS}),
    f('status','enum','full','Where its return stands.',{values:RETURN_STATUSES}),
    f('dueOn','date','minimum','When it is due back.'),
    f('overdue','boolean','full','Whether it is still open after its due date.'),
    f('reported','boolean','full','Whether the caller has reported handing it back.')]}),
   f('equipment','list','full','The equipment the company provides the caller when joining.',{of:[
    f('name','label','minimum','The item, as the company names it.',{screen:'sensitive_label'}),
    f('kind','enum','full','A device or a system account.',{values:ITEM_KINDS}),
    f('handedOver','boolean','full','Whether it has been handed to the caller.'),
    f('receipt','enum','full','Whether the caller confirmed receiving it or reported a problem.',{values:RECEIPTS})]})]}),
  f('assigned','list','full','Other employees\' cases with work assigned to the caller, soonest due first, at most twenty-five.',{of:[...CASE_KIND(),
   f('employee','name','minimum','Who the case is about.'),
   f('joinDate','date','minimum','Their join date, for onboarding.'),
   f('lastDay','date','minimum','Their last working day, for offboarding.'),
   f('tasks','list','full','The tasks assigned to the caller.',{of:[
    f('name','label','minimum','The task, as the company names it.',{screen:'sensitive_label'}),
    f('status','enum','full','Where the task stands.',{values:TASK_STATUSES}),
    f('dueOn','date','minimum','When the task is due.'),
    f('overdue','boolean','full','Whether it is still open after its due date.')]}),
   f('returns','list','full','The item returns assigned to the caller.',{of:[
    f('name','label','minimum','The item, as the company names it.',{screen:'sensitive_label'}),
    f('kind','enum','full','A device or a system account.',{values:ITEM_KINDS}),
    f('status','enum','full','Where its return stands.',{values:RETURN_STATUSES}),
    f('dueOn','date','minimum','When it is due back.'),
    f('overdue','boolean','full','Whether it is still open after its due date.')]})]}),
  f('moreAssigned','boolean','full','Whether more cases have work assigned to the caller than are listed.')]},
});

export const OPEN_CASE_KINDS=Object.freeze(['joiner','leaver'] as const);
export const OPEN_CASE_STAGES=Object.freeze(['pending','submitted'] as const);

/** The owner's open cases as lifecycle.open_cases describes them, in the owner's order (soonest date first), at most
 * LIFECYCLE_OPEN_CASES_MAX, with whether there are more and how many there are in all. */
export function openCasesOf(answer:LifecycleOpenCases){
 return {cases:answer.cases.slice(0,LIFECYCLE_OPEN_CASES_MAX).map(c=>({kind:c.kind,stage:c.stage,date:dateOf(c.date),openTasks:c.openTasks,
  overdueTasks:c.overdueTasks,itemsNotReturned:c.itemsNotReturned,name:textOf(c.name),company:textOf(c.company)})),
  more:answer.cases.length>LIFECYCLE_OPEN_CASES_MAX||answer.total>LIFECYCLE_OPEN_CASES_MAX,total:answer.total};
}

const openCases=defineTool({
 name:'lifecycle.open_cases',pack:'lifecycle',effect:'read',
 purpose:'The open cases on the New Joiners and Leavers registers, soonest start date or last working day first, at most fifty: joiner or leaver, stage, date, open and overdue tasks, items not returned, person and company. No IC, contact detail, pay, reason, note or number.',
 owner:'packs/lifecycle/service.ts#openLifecycleCases',ownerFunction:openLifecycleCases,
 input:z.strictObject({}),
 call:async(owner,ctx)=>openCasesOf(await owner(ctx)),
 output:{shape:'object',audience:'visible_scope',fields:[
  f('cases','list','full','The open joiners and leavers, soonest start date or last working day first, at most fifty.',{of:[
   f('kind','enum','full','Whether the case is a joiner (onboarding) or a leaver (offboarding).',{values:OPEN_CASE_KINDS}),
   f('stage','enum','full','Where the case stands: being prepared, or submitted and in progress.',{values:OPEN_CASE_STAGES}),
   f('date','date','minimum','The joiner\'s start date or the leaver\'s last working day.'),
   f('openTasks','integer','full','How many of the case\'s tasks are not done yet.'),
   f('overdueTasks','integer','full','How many of those open tasks are past their due date, by the HR date.'),
   f('itemsNotReturned','integer','full','For a leaver, how many company items are not back: still to be returned, or recorded as not returned.'),
   f('name','name','minimum','Who the case is about.'),
   f('company','label','minimum','The company of the case.',{screen:'sensitive_label'})]}),
  f('more','boolean','full','Whether more cases are open than are listed.'),
  f('total','integer','full','How many cases are open on the registers in all.')]},
});

export const LIFECYCLE_TOOLS:readonly ToolContract[]=Object.freeze([myWork,openCases]);

/** Facade functions that are not tools, by name with the reason (see LEAVE_TOOL_INTERNAL): there is no pattern form. */
export const LIFECYCLE_TOOL_INTERNAL:readonly ToolInternalRule[]=Object.freeze([
 {reason:'A composition variant: it runs only inside a transaction its caller already holds, so no tool call can run it on its own.',names:[
  'cancelCaseTx','cancelOpenReturnTx','createProbationOffboardingTx','createRequisitionTx','createResignationOffboardingTx','issueAssetTx','issuedToTx',
  'loadCompanyConfigTx','loadCustomFieldsTx','loadProvisionListTx','loadStepDefsTx','offboardingCaseCancellationChoiceTx','offboardingStepChoicesTx',
  'offboardingStepUndoChoicesTx','onboardingAssignmentLoadsTx','onboardingDraftActivationContextTx','onboardingDraftDiscardContextTx',
  'onboardingEnableV9OffboardingTx','onboardingFulfilmentGroupTx','onboardingHoldingsTx','onboardingRecoverHoldingTx','onboardingReturnCatalogueTx',
  'onboardingSaveGroupsTx','onboardingSetupTx','onboardingSyncDraftTx','onboardingUnavailableTx','onboardingV9DefinitionsChangedTx',
  'onboardingV9DraftEmailFieldsTx','onboardingV9ReadTx','onboardingV9StoreTx','prepareOffboardingCaseCancellationTx','prepareOffboardingStepTx',
  'prepareOffboardingStepUndoTx','prepareResignationEmailTx','pushV9PersonnelTx','recoverManagerEmailHoldTx','recoverPersonnelCompletionRunsTx',
  'resignationOffboardingTemplateScopeTx','resumeResignationPostingTx','returnAssetTx','submitReviewedMyAcknowledgementTx',
  'synchronizeResignationOffboardingLastDayTx','tickStepTx','undoStepTx','v9CreateOffboardingTx','v9LockSharedContractOffboardingTx']},
 {reason:'A query fragment or its reader for the shared task bundle (core/account-task-bundle.ts); it is not a read on its own.',names:[
  'onboardingAssignedTasksBundleSql','onboardingAssignedTasksFromBundle','onboardingMyAcknowledgementsBundleSql','onboardingMyAcknowledgementsFromBundle']},
 {reason:'The register page\'s company ids, which narrow what that page shows; lifecycle.open_cases already applies the same rule.',names:['lifecycleRegisterCompanyIds']},
]);

registerPackTools({pack:'lifecycle',contracts:LIFECYCLE_TOOLS,internal:LIFECYCLE_TOOL_INTERNAL,staffRow:LIFECYCLE_STAFF_ROW});
