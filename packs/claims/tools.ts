/**
 * The Claims pack's tool contracts (AI-native rebuild, phase 1 slice P1-1 — docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * Three reads and three changes, declared with core/tool-contract's defineTool exactly as packs/leave/tools.ts is. A
 * contract DESCRIBES a function; it changes nothing about it. Every adapter ends in one call to the facade's own export
 * as the caller, so the owner's guards and row-level security decide as they do for a page. A change has no adapter: it
 * runs only through the checkpoint, by its steps in ./changes.ts.
 *
 * Amounts are the claims service's: a read gives them held (a range at most), and no contract takes one as input.
 *
 * Not offered, each still on the pending list: paying reimbursements, the claim types, limits and mileage rates (pay
 * rules stay with a person), and the reimbursements list, which carries bank accounts and has no page.
 *
 * Server-only, like `./service`; packs/register-tools.ts is the one importer. Coverage:
 * test/tool-contract-pack-drift.test.ts with test/tool-contract-coverage/claims-*.json.
 */
import {z} from 'zod';
import {HomeAccessError,requireSelectedOwnHomeEmploymentId} from '../../core/employee-home';
import {defineTool,registerPackTools,type ToolContract,type ToolField,type ToolInternalRule} from '../../core/tool-contract';
import type {DisclosureClass,FieldType} from '../../core/semantic-model/types';
import {CANCEL_OWN_CLAIM_STEPS,DECIDE_CLAIM_STEPS,SUBMIT_OWN_DRAFT_STEPS} from './changes';
import {CLAIM_STATUSES,cancelClaim,decideClaim,getEmployeeClaimTypes,listPendingClaimsPage,ownClaimStatuses,submitDraftClaims} from './service';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<ToolField,'values'|'of'|'screen'>>={}):ToolField=>
 ({name,type,disclosure,meaning,...extra});
/** A claim type's or item's name can point at health or family (the harness's sensitive-label screen decides). */
const claimLabel=(name:string,meaning:string)=>f(name,'label','full',meaning,{screen:'sensitive_label'});
const id=z.guid();
const TEXT_MAX=500;
/** The most of the caller's own claims one read answers: the owner's own limit. */
const OWN_CLAIMS_MAX=25;

// ── Reads ────────────────────────────────────────────────────────────────────────

const ownStatuses=defineTool({
 name:'claims.own_statuses',pack:'claims',effect:'read',
 purpose:'The caller\'s own '+OWN_CLAIMS_MAX+' newest claims, each with its type, date and where it stands. No amounts.',
 owner:'packs/claims/service.ts#ownClaimStatuses',ownerFunction:ownClaimStatuses,
 input:z.strictObject({}),
 call:(owner,ctx)=>owner(ctx,OWN_CLAIMS_MAX),
 output:{shape:'object',audience:'self',fields:[
  f('hasEmployment','boolean','full','Whether the caller has an employment that can claim.'),
  f('claims','list','minimum','The claims, newest first.',{of:[f('id','id','never','Record id of the claim.'),f('employmentId','id','never','Record id of the employment.'),
   claimLabel('claimType','Claim type name.'),f('status','enum','full','Where the claim stands.',{values:CLAIM_STATUSES}),
   f('incurredOn','date','minimum','The date of the expense.'),f('createdAt','datetime','minimum','When the claim was first saved; not proof that it was submitted.'),
   f('decidedAt','datetime','minimum','When it was decided.'),f('paidAt','datetime','minimum','When it was paid.')]}),
  f('truncated','boolean','full','Whether the person has more claims than these.')]},
});

const amount=(name:string,meaning:string)=>f(name,'number','bands',meaning);
const ownLimits=defineTool({
 name:'claims.own_limits',pack:'claims',effect:'read',
 purpose:'What the caller may claim under their own employment: each claim type with its receipt rule, limits, and what is used and left.',
 owner:'packs/claims/service.ts#getEmployeeClaimTypes',ownerFunction:getEmployeeClaimTypes,
 input:z.strictObject({employmentId:id}),
 // Row security lets a manager read a report's limits; the product shows them to the person only. The contract holds to
 // the product: the caller's own current employment.
 call:async(owner,ctx,input)=>owner(ctx,await requireSelectedOwnHomeEmploymentId(ctx,input.employmentId.toLowerCase())),
 output:{shape:'list',audience:'self',fields:[
  f('id','id','never','Record id of the claim type.'),f('code','code','never','Claim type code.'),claimLabel('name','Claim type name.'),
  f('requiresReceipt','boolean','full','Whether a receipt is needed.'),f('isMileage','boolean','full','Whether it is priced by distance.'),
  f('maxReceiptAgeDays','integer','full','How many days back a receipt may be dated.'),
  f('rateConfig','object','never','The rate settings; not offered through this contract.'),
  f('items','list','minimum','The items under the claim type.',{of:[f('id','id','never','Record id of the item.'),f('code','code','never','Item code.'),claimLabel('name','Item name.')]}),
  f('formFields','list','never','The extra questions on the claim form; not offered through this contract.'),
  f('balance','object','minimum','Limits and use. An empty limit means no limit.',{of:[
   f('claimTypeId','id','never','Record id of the claim type.'),f('typeCode','code','never','Claim type code.'),claimLabel('typeName','Claim type name.'),
   f('items','list','minimum','The same for each item that has its own limit.',{of:[f('claimItemId','id','never','Record id of the item.'),claimLabel('itemName','Item name.'),
    amount('annualLimit','Limit for the year.'),amount('usedThisYear','Used this year.'),amount('remainingThisYear','Left this year.'),
    amount('monthlyLimit','Limit for the month.'),amount('usedThisMonth','Used this month.'),amount('remainingThisMonth','Left this month.'),
    amount('perClaimCap','The most for one claim.')]}),
   amount('annualLimit','Limit for the year.'),amount('usedThisYear','Used this year, with claims that wait for a decision.'),
   amount('reservedThisYear','The part of that which waits for a decision.'),amount('remainingThisYear','Left this year.'),
   amount('monthlyLimit','Limit for the month.'),amount('usedThisMonth','Used this month.'),amount('remainingThisMonth','Left this month.'),
   amount('perClaimCap','The most for one claim.'),amount('lifetimeLimit','Limit for the whole employment.'),amount('usedLifetime','Used in the whole employment.'),
   f('claimsUsedThisYear','integer','minimum','Claims made this year.'),f('maxClaimsPerYear','integer','full','The most claims in a year.'),
   amount('blockLimit','Limit for the current period of the rule.'),amount('usedThisBlock','Used in that period.'),amount('remainingThisBlock','Left in that period.'),
   f('blockEndsOn','date','minimum','The last day of that period.'),f('policyValidFrom','date','full','The day the limits took effect.'),
   f('policyGradeScoped','boolean','minimum','Whether the limits are the person\'s grade\'s own.')]})]},
 refusals:[{code:'subject_not_authorised',when:error=>error instanceof HomeAccessError}],
});

const requestsToDecide=defineTool({
 name:'claims.requests_to_decide',pack:'claims',effect:'read',
 purpose:'One page of the claims that wait for approval in the caller\'s Approvals inbox, newest first, without the caller\'s own.',
 owner:'packs/claims/service.ts#listPendingClaimsPage',ownerFunction:listPendingClaimsPage,
 input:z.strictObject({page:z.int().min(0).max(1000).optional()}),
 call:async(owner,ctx,input)=>{
  const read=await owner(ctx,{page:String(input.page??0)});
  // Nobody decides their own claim: the inbox shows it, this does not.
  return {claims:read.rows.filter(row=>!ctx.personId||row.personId!==ctx.personId),waiting:read.page.total,hasNext:read.page.hasNext};
 },
 output:{shape:'object',audience:'assigned_approver',fields:[
  f('claims','list','minimum','The claims on this page.',{of:[f('id','id','never','Record id of the claim.'),f('claimTypeId','id','never','Record id of the claim type.'),
   f('claimItemId','id','never','Record id of the item.'),f('typeCode','code','never','Claim type code.'),claimLabel('typeName','Claim type name.'),claimLabel('itemName','Item name.'),
   amount('amount','The amount claimed.'),f('quantityKm','number','bands','The distance claimed.'),f('incurredOn','date','minimum','The date of the expense.'),
   f('description','text','never','Free text the person typed.'),f('taxable','boolean','minimum','Whether it is paid through payroll.'),
   f('status','enum','full','Where the claim stands.',{values:CLAIM_STATUSES}),f('createdAt','datetime','minimum','When the claim was first saved.'),
   f('decidedAt','datetime','minimum','When it was decided.'),f('paidAt','datetime','minimum','When it was paid.'),
   f('claimantName','name','minimum','Whose claim it is.'),f('employeeCode','code','never','Employee code.'),f('personId','id','never','Record id of the person.'),
   f('attachments','list','never','The receipts; opened on the Approvals page.')]}),
  f('waiting','integer','minimum','How many claims the inbox holds in all.'),f('hasNext','boolean','full','Whether there is another page.')]},
});

// ── Changes: through the checkpoint only (./changes.ts) ──────────────────────────────────────────────────────

/** What each change's reconcile step reads back: the claim as it stands now. */
const standsAt=f('currentStatus','enum','full','Where the claim stands after the change.',{values:CLAIM_STATUSES});

const cancelOwnRequest=defineTool({
 name:'claims.cancel_own_request',pack:'claims',effect:'change',
 purpose:'Cancel the caller\'s own claim while it still waits for approval.',
 owner:'packs/claims/service.ts#cancelClaim',ownerFunction:cancelClaim,
 input:z.strictObject({claimRequestId:id}),
 revision:1,steps:CANCEL_OWN_CLAIM_STEPS,
 facts:{undo:{possible:false,why:'A cancelled claim stays cancelled. The person can make a new claim, which is checked and approved again.'},
  movesMoney:false,affects:'self',regulated:false,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'self',fields:[standsAt]},
});

const submitOwnDraft=defineTool({
 name:'claims.submit_own_draft',pack:'claims',effect:'change',
 purpose:'Send one of the caller\'s own saved draft claims for approval, as it stands. The claims service prices it and checks every limit.',
 owner:'packs/claims/service.ts#submitDraftClaims',ownerFunction:submitDraftClaims,
 input:z.strictObject({claimRequestId:id}),
 revision:1,steps:SUBMIT_OWN_DRAFT_STEPS,
 // Nothing is paid until a person approves the claim: submitting holds part of the limit, and cancelling gives it back.
 facts:{undo:{possible:true,onlyBy:'affected_person',how:'Cancel the claim while it still waits for approval.',with:['claims.cancel_own_request']},
  movesMoney:false,affects:'self',regulated:false,alwaysAPerson:null,changesControls:false,decision:false},
 output:{shape:'object',audience:'self',fields:[standsAt]},
});

const decideRequest=defineTool({
 name:'claims.decide_request',pack:'claims',effect:'change',
 purpose:'Approve or reject another person\'s claim that waits for the caller\'s decision.',
 owner:'packs/claims/service.ts#decideClaim',ownerFunction:decideClaim,
 input:z.strictObject({claimRequestId:id,decision:z.enum(['approved','rejected']).optional(),rejectReason:z.string().min(1).max(TEXT_MAX).optional()}),
 // ADR-0151: the person picks the decision, and gives the reason for a rejection, on the card.
 revision:1,humanInputs:['decision','rejectReason'],steps:DECIDE_CLAIM_STEPS,
 facts:{undo:{possible:false,why:'A decision cannot be taken back. An approved claim is paid through payroll or as a reimbursement; a rejected one needs a new claim.'},
  movesMoney:true,affects:'others',regulated:false,alwaysAPerson:null,changesControls:false,decision:true},
 output:{shape:'object',audience:'assigned_approver',fields:[standsAt]},
});

export const CLAIMS_TOOLS:readonly ToolContract[]=Object.freeze([ownStatuses,ownLimits,requestsToDecide,cancelOwnRequest,submitOwnDraft,decideRequest]);

/** Facade functions that are not tools, by name with the reason (see LEAVE_TOOL_INTERNAL): there is no pattern form. */
export const CLAIMS_TOOL_INTERNAL:readonly ToolInternalRule[]=Object.freeze([
 {reason:'A composition variant: it runs only inside a transaction its caller already holds, so no tool call can run it on its own.',names:[
  'cancelClaimTx','claimsAnalysisSourceTx','decideClaimTx','employeeClaimTypesTx','getActiveClaimPolicy','listClaimTypesTx','listMileageRateTablesTx',
  'ownClaimDraftChoicesTx','prepareOwnClaimDraftReviewTx','prepareOwnClaimSubmissionReviewTx','readOwnClaimDraftEditableTx',
  'readOwnClaimDraftSavedReferenceTx','readOwnClaimSubmissionReferenceTx','resolveMileageRateBands','saveReviewedOwnClaimDraftTx','setClaimPolicyTx',
  'setMileageRateTableTx','submitReviewedOwnClaimDraftTx','updateClaimTypeTx']},
 {reason:'Builds or decodes part of a combined page read; it reads nothing by itself.',names:[
  'claimTypeReceiptRulesBundleSql','claimTypeReceiptRulesFromBundle','openClaimsChecklistBundleSql','openClaimsChecklistFromBundle',
  'pendingClaimTaskPreviewBundleSql','pendingClaimTaskPreviewFromBundle']},
 {reason:'A pure calculation or check the claims service and its forms share; it reads and changes no record.',names:[
  'addMonthsClamped','assertValidMileageBands','claimBlockWindow','claimLimitLockKey','computeClaimAmount','dateMinusDays','priceMileage','validateClaimFieldValues']},
 {reason:'Counts or lists waiting work for the product\'s own badges and Today list, which already show it; claims.requests_to_decide is the tool.',names:[
  'actionablePendingClaimIds','countPendingClaimTasks','listPendingClaimSelection','ownClaimFormAvailable','pendingClaimTaskMetadata','pendingClaimTaskSummary']},
 {reason:'A payroll step: it runs while a payroll run is prepared, through the Payroll pack.',names:['prefillClaimsForBatch']},
]);

registerPackTools({pack:'claims',contracts:CLAIMS_TOOLS,internal:CLAIMS_TOOL_INTERNAL});
