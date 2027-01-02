/** AI-native rebuild, slice S3b — the chat's change card (docs/adr/2026-12-14-ai-native-rebuild.md, S3 addendum, "S3b:
 * protected wiring").
 *
 * When the person asks the chat for a converted Leave change, the suggest binding prepares it through the checkpoint
 * (./prepare.ts) instead of issuing a signed proposal. What it prepares is one of these cards:
 *  - `ask_me`: the checkpoint's record (its id), the digest of the owner's preview the card shows (`shownDigest`), a
 *    random confirm key and the owner's own review, turned into what the card shows (`view`). The person confirms it
 *    through confirmChange (./confirm.ts) with that digest; a later preview on other facts refuses as stale;
 *  - `refuse`: the owner said no and named its page (for a leave application a card cannot show, the Request Leave form
 *    filled in; for give-back leave approved without an approver, /leave). Nothing waits to be confirmed.
 *
 * Server-side only. The card travels in the turn (core/teras-wiring/turn.ts) and, for a streamed turn, inside S5's
 * sealed card (core/teras-wiring/turn-card.ts). It never reaches the model: the model sees the suggest binding's
 * content, the same shape as before S3b, which holds no record id, digest or key. The browser gets only what the reply
 * renders and, per `ask_me` card, a sealed confirm token (./token.ts), never the record id in the clear.
 *
 * Pure: no database, no clock, no secret. Shared by the turn card's check on the way in. */

import {RECOMMENDATION_CHECKS} from '../semantic-model/entities-recommend';

/** The recommender's own checks (core/recommenders/leave-decision.ts); a card names no other. */
export type RecommendationCheck=(typeof RECOMMENDATION_CHECKS)[number];
export const isRecommendationCheck=(value:unknown):value is RecommendationCheck=>typeof value==='string'&&(RECOMMENDATION_CHECKS as readonly string[]).includes(value);

/** The chat actions converted in S3b, and the contracts they prepare. `leave.cancel` is one action with two contracts:
 * a pending request is withdrawn, an approved one asks for its dates back. `leave.edit` stays on its old store: the chat
 * never prepared it (it points to the review page), so converting it would give the model new details to send, which is
 * the owner's call (S3b build notes). */
export const CHAT_CHANGE_CONTRACTS=Object.freeze({
 'leave.apply':Object.freeze(['leave.apply'] as const),
 'leave.cancel':Object.freeze(['leave.cancel_own_request','leave.request_cancellation'] as const),
 'approvals.leave.decide':Object.freeze(['leave.decide_request'] as const),
});
export type ChatChangeAction=keyof typeof CHAT_CHANGE_CONTRACTS;
export type ChatChangeContract=(typeof CHAT_CHANGE_CONTRACTS)[ChatChangeAction][number];
export const isChatChangeAction=(value:unknown):value is ChatChangeAction=>typeof value==='string'&&Object.hasOwn(CHAT_CHANGE_CONTRACTS,value);
const CONTRACTS:readonly string[]=Object.values(CHAT_CHANGE_CONTRACTS).flat();

/** What the person types or chooses on the card, never the model (each contract's humanInputs). */
export const CHANGE_CARD_HUMAN_INPUTS=Object.freeze(['reason','employeeRemark','decision','rejectReason'] as const);
export type ChangeCardHumanInput=(typeof CHANGE_CARD_HUMAN_INPUTS)[number];

/** The approver recommendation: only "recommend approve" or "needs review" (owner rule, 2 November 2026). */
export type ChangeCardRecommendation=Readonly<{verdict:'recommend_approve'|'needs_review';
 failedRules:readonly Readonly<{check:RecommendationCheck;blocking:boolean;ruleVersion:string|null}>[]}>;
/** What the card shows, from the owner's preview as the person and the selection the chat made. No ids. */
export type ChangeCardView=Readonly<{
 leaveType:string|null;startDate:string|null;endDate:string|null;days:number|null;durationType:string|null;
 /** The leave service's own figure after this change, when it gave one. */
 balanceAfter:number|null;
 /** The dates asked back (leave.request_cancellation). */
 cancelDates:readonly string[];
 /** aiCentre.conversation.outcomes key. */
 outcome:string;
 /** For an approver: who asked, as the approvals queue names them; the applicant's balance now; how many others are away. */
 applicant:string|null;balanceNow:number|null;othersAway:number|null;
 recommendation:ChangeCardRecommendation|null;
 /** The leave type asks for the employee's remark: the card asks the person for it. */
 remarkRequired:boolean;
 /** The person's own words for why, from their message this turn: the card's reason box starts with them, and they may
  * change or clear it. Never the model's words. */
 reason:string|null;
 /** Other days the person's words may mean (owner, 5 November 2026: "Fix dates first"). */
 otherDates:readonly string[];
}>;
type CardBase=Readonly<{
 /** Random, for the page: not the record's id. */
 cardId:string;action:ChatChangeAction;contract:ChatChangeContract;view:ChangeCardView;createdAt:string;
 /** The page where the person can do this themselves: for a leave application, the Request Leave form filled in with
  * the type, dates and duration (never free text); otherwise /leave or /approvals. The card's Edit, or its only link. */
 href:string}>;
export type ChatChangeAsk=CardBase&Readonly<{answer:'ask_me';
 /** The starter: the confirm token is sealed to this tenant and login. */
 tenantId:string;userId:string;
 reviewId:string;shownDigest:string;confirmKey:string;expiresAt:string;
 humanInputs:readonly ChangeCardHumanInput[]}>;
export type ChatChangeRefusal=CardBase&Readonly<{answer:'refuse';
 /** The owner's refusal code; the card says to use the page. */
 code:string;href:string}>;
export type ChatChangeCard=ChatChangeAsk|ChatChangeRefusal;

export const emptyChangeCardView=(outcome:string):ChangeCardView=>Object.freeze({leaveType:null,startDate:null,endDate:null,days:null,durationType:null,
 balanceAfter:null,cancelDates:Object.freeze([]),outcome,applicant:null,balanceNow:null,othersAway:null,recommendation:null,remarkRequired:false,
 reason:null,otherDates:Object.freeze([])});

/** What the chat asks the checkpoint for (./prepare.ts), from core/proposals/suggested.ts. */
export type ChatChangeRequest=Readonly<{action:ChatChangeAction;contract:ChatChangeContract;
 /** The contract's input, from the caller's own records. Never a human input. */
 input:Readonly<Record<string,unknown>>;
 /** What the chat knows beside the owner's review: the person's own words for why, other dates their words may mean,
  * and, for an approver, the applicant as the approvals queue names them. */
 view?:Partial<Pick<ChangeCardView,'reason'|'otherDates'|'applicant'|'leaveType'>>;
 /** The page where the person can do this themselves (for a leave application, the form filled in): the card's Edit,
  * and its link when the owner says only its page can take this (`use_leave_page`). Defaults to the contract's page. */
 pageHref?:string}>;
/** What a card shows after a press (./confirm.ts): `done` keys and refusal reasons are messages keys under
 * aiCentre.conversation.change. */
export type ChangeCardDone='leaveSubmitted'|'leaveWithdrawn'|'cancellationRequested'|'decisionRecorded'|'decisionRejected';
export type ChangeCardRefusal='expired'|'invalid'|'access'|'retired'|'changed'|'aiStopped'|'ownerRefused'|'openApprovals'|'busy'|'reasonRequired'|'decisionRequired'|'unavailable';
export type ChangeCardResult=Readonly<{kind:'done';done:ChangeCardDone}>|Readonly<{kind:'discarded'}>
 |Readonly<{kind:'refused';reason:ChangeCardRefusal;href?:string}>;

/** Whether the reply may say a card was prepared for the person (the reply check's `prepared`): an "ask me" card, or a
 * leave application only the Request Leave form can take (the form is filled in for them, as the old form card was). A
 * refusal elsewhere prepared nothing. */
export const changeCardPrepared=(card:ChatChangeCard)=>card.answer==='ask_me'||card.contract==='leave.apply';

/** At most this many change cards ride on one turn. */
export const MAX_CHANGE_CARDS=8;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,HEX64=/^[a-f0-9]{64}$/,DAY=/^\d{4}-\d{2}-\d{2}$/;
const text=(value:unknown,max:number):value is string=>typeof value==='string'&&value.length<=max;
const nullableText=(value:unknown,max:number)=>value===null||text(value,max);
const day=(value:unknown)=>typeof value==='string'&&DAY.test(value);
const nullableDay=(value:unknown)=>value===null||day(value);
const nullableNumber=(value:unknown)=>value===null||typeof value==='number'&&Number.isFinite(value);
const instant=(value:unknown)=>typeof value==='string'&&value.length<=40&&Number.isFinite(Date.parse(value));
const plain=(value:unknown):value is Record<string,unknown>=>typeof value==='object'&&value!==null&&!Array.isArray(value);
const hrefOk=(value:unknown)=>text(value,300)&&/^\/(?![/\\])[^\s\\]*$/.test(value);

function viewOk(value:unknown):boolean{
 if(!plain(value))return false;
 const v=value,rec=v.recommendation;
 return nullableText(v.leaveType,200)&&nullableDay(v.startDate)&&nullableDay(v.endDate)&&nullableNumber(v.days)&&nullableText(v.durationType,20)
  &&nullableNumber(v.balanceAfter)&&Array.isArray(v.cancelDates)&&v.cancelDates.length<=31&&v.cancelDates.every(day)&&text(v.outcome,60)
  &&nullableText(v.applicant,200)&&nullableNumber(v.balanceNow)&&nullableNumber(v.othersAway)&&typeof v.remarkRequired==='boolean'
  &&nullableText(v.reason,2000)&&Array.isArray(v.otherDates)&&v.otherDates.length<=2&&v.otherDates.every(day)
  &&(rec===null||plain(rec)&&(rec.verdict==='recommend_approve'||rec.verdict==='needs_review')&&Array.isArray(rec.failedRules)&&rec.failedRules.length<=32
   &&rec.failedRules.every(rule=>plain(rule)&&isRecommendationCheck(rule.check)&&typeof rule.blocking==='boolean'&&nullableText(rule.ruleVersion,120)));
}

/** Every value the renderer reads, checked on the way in (the sealed turn card calls it). */
export function isChatChangeCard(value:unknown):value is ChatChangeCard{
 if(!plain(value))return false;
 const c=value;
 if(!text(c.cardId,36)||!UUID.test(c.cardId)||!isChatChangeAction(c.action)||!text(c.contract,60)
  ||!(CHAT_CHANGE_CONTRACTS[c.action] as readonly string[]).includes(c.contract)||!CONTRACTS.includes(c.contract)||!instant(c.createdAt)||!viewOk(c.view)
  ||!hrefOk(c.href))return false;
 if(c.answer==='refuse')return text(c.code,60);
 return c.answer==='ask_me'&&text(c.tenantId,36)&&UUID.test(c.tenantId)&&text(c.userId,36)&&UUID.test(c.userId)&&text(c.reviewId,36)&&UUID.test(c.reviewId)
  &&text(c.shownDigest,64)&&HEX64.test(c.shownDigest)&&text(c.confirmKey,36)&&UUID.test(c.confirmKey)&&instant(c.expiresAt)
  &&Array.isArray(c.humanInputs)&&c.humanInputs.length<=CHANGE_CARD_HUMAN_INPUTS.length
  &&c.humanInputs.every(input=>(CHANGE_CARD_HUMAN_INPUTS as readonly unknown[]).includes(input));
}
