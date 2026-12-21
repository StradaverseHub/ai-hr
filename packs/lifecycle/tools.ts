/**
 * The Lifecycle pack's tool contracts (AI-native rebuild, phase 3 slice P3-1 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * Two reads, both of the live On/Off Boarding system (the V9 workflow and the native onboarding cases it shows), through
 * the one owner the person's own page uses: `v9OwnWork`, which My onboarding & offboarding (/me/lifecycle) renders. The
 * owner answers as the caller, under the database's own rule (app.lc_v9_work and app.onboarding_v9_work): the caller's
 * own cases, and the work assigned to the caller on other people's cases. The older hub (/lifecycle) and its worklist
 * read the retired lc_case records, whose menu rows the V9 hierarchy replaced, so they are not offered.
 *
 *  - lifecycle.own_case: the caller's own onboarding or offboarding, as where it stands, the join date or last working
 *    day, the caller's tasks and documents, the company items to return and the equipment handed over.
 *  - lifecycle.assigned_work: the tasks and item returns assigned to the caller on other employees' cases, with who each
 *    case is about, held.
 *
 * Neither sends an employee number, a case number, a supervisor, a company, a typed reason or note, or a document's
 * contents. Names of tasks, documents and items are company wording, held for the sensitive-label screen; every date and
 * every person's name is held (`minimum`).
 *
 * The HR registers (New Joiners, Leavers: v9Workspace, onboardingList) stay pending: their menu rows are shown by
 * module access, which no menu area here can express yet, and the workspace read loads the whole configuration.
 *
 * Server-only, like `./service`; packs/register-tools.ts is the one importer.
 */
import {z} from 'zod';
import {defineTool,registerPackTools,type ToolContract,type ToolField,type ToolInternalRule} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {v9OwnWork,type LifecycleV9OwnCase} from './service';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'|'screen'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});

export const LIFECYCLE_MODULES=Object.freeze(['onboarding','offboarding'] as const);
export const CASE_STATES=Object.freeze(['pending','submitted','cleared','cancelled'] as const);
export const TASK_STATUSES=Object.freeze(['todo','progress','done','notNeeded'] as const);
export const RETURN_STATUSES=Object.freeze(['todo','progress','done','notReturned','notNeeded'] as const);
export const DOCUMENT_STATUSES=Object.freeze(['draft','sent','opened','completed','hrsigned','countersign','signed','acknowledged','superseded','withdrawn'] as const);
export const ITEM_KINDS=Object.freeze(['system','device'] as const);
export const RECEIPTS=Object.freeze(['none','received','problem'] as const);
/** The most cases lifecycle.assigned_work lists. */
export const ASSIGNED_CASES_MAX=25;

const ISO_DATE=/^\d{4}-\d{2}-\d{2}$/;
const dateOf=(value:unknown):string|null=>typeof value==='string'&&ISO_DATE.test(value)?value:null;
const textOf=(value:unknown):string=>typeof value==='string'?value:'';
const RESOLVED=new Set(['done','notNeeded','notReturned']);
/** Work that is still open and whose due date has passed, by the HR date. */
const overdue=(status:string,dueOn:string|null,today:string)=>!RESOLVED.has(status)&&dueOn!==null&&dueOn<today;
const moduleOf=(module:string)=>module==='off'?'offboarding':'onboarding';

type Row=Pick<LifecycleV9OwnCase,'module'|'state'|'facts'|'tasks'|'items'>;
/** What both reads say about a case: its kind, where it stands and its one date. */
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

/** The caller's own cases (`own`), as the contract describes them. Exported for the DB proof. */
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

/** The work assigned to the caller on other people's cases, soonest first. Exported for the DB proof. */
export function assignedWork(cases:readonly LifecycleV9OwnCase[],today:string){
 const rows=cases.filter(c=>c.own!==true).map(c=>{
  const tasks=tasksOf(c,today).map(task=>({name:task.name,status:task.status,dueOn:task.dueOn,overdue:task.overdue}));
  const returns=returnsOf(c,today).map(item=>({name:item.name,kind:item.kind,status:item.status,dueOn:item.dueOn,overdue:item.overdue}));
  const due=[...tasks,...returns].filter(work=>!RESOLVED.has(work.status)&&work.dueOn!==null).map(work=>work.dueOn as string).sort()[0]??'9999-12-31';
  return {order:due+'|'+c.id,row:{...caseFacts(c),employee:textOf(c.facts?.name),tasks,returns}};
 }).sort((a,b)=>a.order<b.order?-1:a.order>b.order?1:0);
 return {cases:rows.slice(0,ASSIGNED_CASES_MAX).map(entry=>entry.row),more:rows.length>ASSIGNED_CASES_MAX};
}

const ownCase=defineTool({
 name:'lifecycle.own_case',pack:'lifecycle',effect:'read',
 purpose:'The caller\'s own onboarding or offboarding: where each case stands, the join date or last working day, the caller\'s tasks and documents, the company items to return and the equipment handed over. No employee number, case number or supervisor.',
 owner:'packs/lifecycle/service.ts#v9OwnWork',ownerFunction:v9OwnWork,
 input:z.strictObject({}),
 call:async(owner,ctx)=>ownCases(await owner(ctx),todayInKualaLumpur()),
 output:{shape:'list',audience:'self',fields:[
  f('module','enum','full','Whether the case is the caller\'s onboarding or offboarding.',{values:LIFECYCLE_MODULES}),
  f('state','enum','full','Where the case stands: being prepared, open, closed or cancelled.',{values:CASE_STATES}),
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
   f('receipt','enum','full','Whether the caller confirmed receiving it or reported a problem.',{values:RECEIPTS})]})]},
});

const assigned=defineTool({
 name:'lifecycle.assigned_work',pack:'lifecycle',effect:'read',
 purpose:'The onboarding and offboarding tasks and item returns assigned to the caller on other employees\' cases, soonest due first, at most twenty-five cases: who each case is about, its join date or last working day, and each piece of work with where it stands and whether it is overdue.',
 owner:'packs/lifecycle/service.ts#v9OwnWork',ownerFunction:v9OwnWork,
 input:z.strictObject({}),
 call:async(owner,ctx)=>assignedWork(await owner(ctx),todayInKualaLumpur()),
 output:{shape:'object',audience:'visible_scope',fields:[
  f('cases','list','full','The cases with work assigned to the caller, at most twenty-five.',{of:[
   f('module','enum','full','Whether the case is an onboarding or an offboarding.',{values:LIFECYCLE_MODULES}),
   f('state','enum','full','Where the case stands.',{values:CASE_STATES}),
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
  f('more','boolean','full','Whether more cases have work assigned to the caller than are listed.')]},
});

export const LIFECYCLE_TOOLS:readonly ToolContract[]=Object.freeze([ownCase,assigned]);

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
]);

registerPackTools({pack:'lifecycle',contracts:LIFECYCLE_TOOLS,internal:LIFECYCLE_TOOL_INTERNAL});
