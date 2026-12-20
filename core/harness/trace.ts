/** ADR-0170 §3.11 — the run trace of one harness turn, shaped so step 5a can persist it as the outcome record.
 *
 * It holds names, versions, counts, verdicts and argument digests: never a tool's data, a figure, a reply phrase
 * or an identifier the screen removed (only how many, and their kinds). The caller's ids are kept for the runner's
 * own checks; the outcome record stores only kinds and counts (./trace-persistence.ts storedTrace).
 * Field groups map to the outcome record: caller = authority; gate, offered, calls = basis; disclosure and
 * checks = constraints; spec and model = replay; outcome = outcome. Human decision fields arrive with 5a. */
import type {TurnGateReason} from '../../lib/product-context/request-gate';
import type {DisclosureApplied} from './disclosure';
import type {MemoryReauthorisation} from './memory';
import type {ReplyCheckResult} from './reply-checks';

/** S6b review: the privacy notice the chat shows under a reply, as a messages key (aiCentre.conversation.privacy.*):
 * strict (the turn sent no names) or unavailable (the privacy settings could not be read, so the turn sent none). */
export type PrivacyNotice='strict'|'unavailable'|null;
export type TraceCallStatus='ok'|'refused'|'not_offered'|'invalid_input'|'unknown_handle'|'repeat'|'error';
export type TraceCall=Readonly<{step:number;tool:string;status:TraceCallStatus;argumentsDigest:string;refusal?:string}>;
export type TraceRetry=Readonly<{step:number;reason:'truncated'|'blank'|ReplyCheckResult['check']}>;
export type BudgetExhausted='steps'|'tokens'|'time'|'spend';
/** AI-native S5: why a streamed turn ended early: the person left (the tab closed), or the AI Centre was stopped. */
export type TurnHalt='disconnected'|'stopped';
/** AI-native S5 (spec v34): where one turn's time went, in milliseconds from the request's arrival (the runner's own
 * start for a turn with no streamed surface). Numbers, names and booleans only.
 * - firstEventMs, doneMs: the surface's first event and its card, filled in by the wiring (null in the runner);
 * - firstTextMs, replyCompleteMs: the first and the last reply text released;
 * - disconnected, stopped: the turn ended because the person left, or because the AI Centre was stopped;
 * - retractions: each withdrawal of shown text, by attempt, with the check (or end) that caused it;
 * - stopChecks: how many shared reads of the stop row the wiring started while words were being sent (0 in the runner;
 *   a read another open chat of the same tenant started, and this turn used, is not counted);
 * - modelCalls: per call, when it started, when the provider accepted it, the first and last token, and when it ended
 *   (admission is the gap before `responseMs`, settlement the gap after `lastTokenMs`);
 * - tools: per tool run, its step, name and milliseconds. */
export type TraceTiming=Readonly<{streamed:boolean;firstEventMs:number|null;firstTextMs:number|null;replyCompleteMs:number|null;doneMs:number|null;
 disconnected:boolean;stopped:boolean;stopChecks:number;
 retractions:readonly Readonly<{attempt:number;reason:string}>[];
 modelCalls:readonly Readonly<{step:number;startMs:number;responseMs:number|null;firstTokenMs:number|null;lastTokenMs:number|null;endMs:number}>[];
 tools:readonly Readonly<{step:number;tool:string;ms:number}>[]}>;
/** Identifiers removed before sending, per part of the request; counts and kinds only, never a value. S6a: `names`
 * counts the typed names replaced by placeholders in each part (./typed-names.ts), never a name; `failed` is true when
 * that step could not vouch for its output, so the turn made no model call. */
export type TraceScreening=Readonly<{question:number;history:number;memory:number;tools:number;kinds:readonly string[];
 names:Readonly<{question:number;history:number;memory:number;tools:number;failed:boolean}>}>;
export type TurnTrace=Readonly<{
 kind:'teras.turn-trace';version:1;turnId:string;conversationId:string;startedAt:string;finishedAt:string;
 spec:Readonly<{version:number;digest:string}>;
 model:Readonly<{id:string}>;
 caller:Readonly<{tenantId:string;userId:string|null;personId:string|null;roles:readonly string[];authorityKey:string}>;
 gate:Readonly<{privateReads:boolean;actions:boolean;reason:TurnGateReason|null}>;
 offered:readonly string[];
 calls:readonly TraceCall[];
 disclosure:readonly DisclosureApplied[];
 /** S6b (spec v33): the turn's disclosure policy (./turn-disclosure.ts), booleans, a count and a key only: whether the turn
  * sent no names, whether its read failed (strict, no type name released), how many type names the marks release (a
  * strict turn sends none of them), and
  * which privacy notice the person was shown under the reply (none when no model call was made). */
 privacy:Readonly<{strict:boolean;failed:boolean;typeNames:number;notice:PrivacyNotice}>;
 checks:readonly Readonly<{attempt:number;results:readonly ReplyCheckResult[]}>[];
 retries:readonly TraceRetry[];
 screening:TraceScreening;
 budgets:Readonly<{steps:number;inputTokens:number;outputTokens:number;spendUsd:number;wallMs:number;exhausted:BudgetExhausted|null;
  /** Tool calls answered as refused beyond the spec's per-step or per-turn cap (review M7). */
  refusedCalls:number;
  /** AI-native S5: the turn's timing (TraceTiming). */
  timing:TraceTiming}>;
 restoration:Readonly<{restored:number;refused:readonly Readonly<{placeholder:string;reason:string}>[]}>;
 memory:MemoryReauthorisation;
 outcome:Readonly<{mode:string|null;slot:string|null;suggestion:string|null;openProposals:number;
  /** True when the shown reply is the spec's fixed fallback, not the model's. */
  fallback:boolean}>;
}>;
/** The trace keys step 5a's outcome record reads; test/teras-harness.test.ts asserts each is populated. */
export const TRACE_KEYS=Object.freeze(['kind','version','turnId','conversationId','startedAt','finishedAt','spec','model','caller','gate','offered','calls',
 'disclosure','checks','retries','screening','budgets','restoration','memory','outcome'] as const);
