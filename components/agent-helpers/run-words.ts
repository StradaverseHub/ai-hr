/** AI-native S7: how an AI helper's run reads, in plain words (ADR 2026-12-14, S7 addendum section 6).
 *
 * Client-safe and dependency-free: the AI helpers page, Today and AI Centre use it in the browser and on the server. It
 * maps the runner's states and stored codes to message keys under `agentHelpers`; it never shows a code itself. A code
 * it does not know reads as "for a reason we cannot show", so a new code never leaks onto a screen. */

/** The runner's run states (core/agent-run/today.ts AGENT_RUN_STATES), restated so a browser module imports no service. */
export const RUN_STATES=['proposed','running','awaiting_human','completed','refused','failed','cancelled','uncertain'] as const;
export type RunState=(typeof RUN_STATES)[number];
/** Runs that have not ended: Cancel is offered for them. */
export const OPEN_RUN_STATES:readonly RunState[]=['proposed','running','awaiting_human'];
export const isOpenRun=(state:string):boolean=>(OPEN_RUN_STATES as readonly string[]).includes(state);

/** A run's status line, as a key under agentHelpers.state. */
export type RunStatusKey='working'|'waiting'|'done'|'declined'|'expired'|'stopped'|'failed'|'cancelled'|'uncertain';
export function runStatusKey(state:string,reason:string|null):RunStatusKey{
 switch(state){
  case 'proposed':case 'running':return 'working';
  case 'awaiting_human':return 'waiting';
  // After the card it waited on: confirmed (no reason), declined by the person, or expired unanswered.
  case 'completed':return reason==='declined'?'declined':reason==='expired'?'expired':'done';
  case 'refused':return 'stopped';
  // Cancelled by the person, or ended because the helper itself was stopped or retired.
  case 'cancelled':return reason&&reason!=='cancelled'?'stopped':'cancelled';
  case 'uncertain':return 'uncertain';
  default:return 'failed';
 }
}

/** Why a run stopped, as a key under agentHelpers.reason. */
export type RunReasonKey='helperEnded'|'aiStopped'|'limit'|'changed'|'leaveRefused'|'dates'|'request'|'leavePage'|'unsafe'|'unavailable'|'other';
const REASONS:Readonly<Record<string,RunReasonKey>>=Object.freeze({
 // The helper or the person's access ended (the card's closed reasons access_changed and mandate_ended among them).
 mandate_ended:'helperEnded',agent_retired:'helperEnded',grantor_unavailable:'helperEnded',no_authority:'helperEnded',access_changed:'helperEnded',
 retired:'helperEnded',
 ai_stopped:'aiStopped',
 change_limit:'limit',step_limit:'limit',run_limit:'limit',spend_limit:'limit',
 // The card's facts changed after it was prepared (closed reasons stale, version_changed, answer_changed).
 stale:'changed',version_changed:'changed',answer_changed:'changed',changed:'changed',
 owner_refused:'leaveRefused',not_enough_balance:'leaveRefused',
 date_invalid:'dates',no_days_in_range:'dates',too_close:'dates',too_late:'dates',
 request_not_found:'request',not_pending:'request',not_own_request:'request',not_approved:'request',cancellation_not_allowed:'request',unchanged:'request',
 use_leave_page:'leavePage',own_leave_only:'leavePage',leave_type_unavailable:'leavePage',
 outside_skill:'unsafe',not_in_catalogue:'unsafe',raw_id:'unsafe',invalid_plan:'unsafe',subject_outside:'unsafe',planner_input_refused:'unsafe',
 off_goal:'unsafe',refused:'unsafe',
 planner_unavailable:'unavailable',interrupted:'unavailable',lease_lost:'unavailable',goal_missing:'unavailable',goal_invalid:'unavailable',
 erased:'unavailable',unavailable:'unavailable',busy:'unavailable',try_later:'unavailable',
});
export function runReasonKey(code:string|null):RunReasonKey{
 return code!==null&&Object.hasOwn(REASONS,code)?REASONS[code]:'other';
}

/** What a confirm, a discard or an open card can be refused for (core/agent-run/today.ts AgentRunCardRefusal), each with
 * its own words under agentHelpers.card.refused. */
export const CARD_REFUSALS=['expired','retired','changed','access','aiStopped','ownerRefused','busy','tryLater','invalid','unavailable'] as const;
export type CardRefusal=(typeof CARD_REFUSALS)[number];
export const isCardRefusal=(value:unknown):value is CardRefusal=>typeof value==='string'&&(CARD_REFUSALS as readonly string[]).includes(value);

/** The leave durations Run now offers (core/agent-run/planner-contract.ts DURATION_TYPES). */
export const RUN_DURATIONS=['full_day','half_day_am','half_day_pm'] as const;
export type RunDuration=(typeof RUN_DURATIONS)[number];

/** A run as the browser draws it: ids and codes only, never a name the reader did not return. */
export type RunView=Readonly<{runId:string;state:string;reason:string|null;companyName:string|null;createdAt:string;finishedAt:string|null;
 cancelRequested:boolean}>;
