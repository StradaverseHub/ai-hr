/** AI-native rebuild, slice S3 — the checkpoint rule (docs/adr/2026-12-14-ai-native-rebuild.md, "Addendum: S3 checkpoint
 * and the one change path", section 1).
 *
 * One pure function decides what happens to a change an agent wants to make: do it, ask me, send to approver, or
 * refuse. No model, clock, database or session takes part. The path (core/checkpoint/path.ts) gathers every input
 * first; the model supplies none of them. The first matching row of the table below wins.
 *
 *  1. It changes controls, or its always-a-person key is access and roles or a production release → refuse.
 *  2. A mandate run whose mandate has ended or was revoked → refuse.
 *  3. A mandate run, and the change is outside the mandate → refuse.
 *  4. The dial is Suggest → refuse (the card links to the screen).
 *  5. The starter holds authority and every low-risk condition holds → do it.
 *  6. The starter holds authority → ask me (the reason is the first low-risk condition that failed).
 *  7. A mandate run, a decision, and another person decides it natively → send to approver.
 *  8. Anything else → refuse.
 *
 * Any change to what this returns for any input is a new rule version: raise CHECKPOINT_RULE_VERSION and record it in
 * the ADR. test/checkpoint-rule.test.ts enumerates every input and pins the digest of the whole result list.
 *
 * Plain values only. This module does not import the tool-contract types (core/tool-contract); part 2 maps a
 * contract's facts onto CheckpointFacts. */

export const CHECKPOINT_RULE_VERSION='checkpoint-rule:v1' as const;

/** The always-a-person keys, in the order of core/tool-contract/types.ts ALWAYS_A_PERSON (a test pins the parity). */
export const CHECKPOINT_ALWAYS_A_PERSON=Object.freeze(['payroll_close_and_bank_file','statutory_submission','leaver_final_pay',
 'hiring_termination_review_outcome','access_and_roles','pay_or_tax_rules','production_release'] as const);
export type CheckpointAlwaysAPerson=(typeof CHECKPOINT_ALWAYS_A_PERSON)[number];
/** The two keys no agent may ever act on, whatever else holds (row 1). */
const NEVER_BY_AN_AGENT:ReadonlySet<CheckpointAlwaysAPerson>=new Set(['access_and_roles','production_release']);

export const CHECKPOINT_DIALS=Object.freeze(['suggest','ask_first','do_and_tell'] as const);
export type CheckpointDial=(typeof CHECKPOINT_DIALS)[number];
/** Person: someone asked in chat. Mandate: a scheduled agent under a named mandate that covers the change, does not
 * cover it, or has ended (expired or revoked). */
export const CHECKPOINT_RUNS=Object.freeze(['person','mandate_covers','mandate_outside','mandate_ended'] as const);
export type CheckpointRun=(typeof CHECKPOINT_RUNS)[number];
export const CHECKPOINT_AFFECTS=Object.freeze(['self','others','many'] as const);
export type CheckpointAffects=(typeof CHECKPOINT_AFFECTS)[number];

export type CheckpointFacts=Readonly<{
 /** Can it be undone, after live facts (which may only turn it to false). */
 undo:boolean;
 /** Does it move money, after live facts (which may only turn it to true). */
 movesMoney:boolean;
 /** Who is affected: the contract's ceiling, raised (never lowered) by live facts. */
 affects:CheckpointAffects;
 regulated:boolean;
 /** Is it unusual for this company. Null: not read. The pack reads it only when "do it" is otherwise possible; a
  * null where it matters counts as unusual (fail closed). */
 unusual:boolean|null;
 alwaysAPerson:CheckpointAlwaysAPerson|null;
 /** It changes roles, approvers, delegates, or any AI switch, dial, mandate or spend limit. */
 changesControls:boolean;
 /** It records a decision on another person's request. */
 decision:boolean;
 run:CheckpointRun;
 dial:CheckpointDial;
 /** The run has read an uploaded file, email or other outside text. */
 outsideText:boolean;
 /** The owner's preview passed as the starter (the person, or the mandate's grantor). */
 holdsAuthority:boolean;
 /** Another person decides it natively (the contract's approver resolver found one). */
 otherDecider:boolean;
}>;

export const CHECKPOINT_ANSWERS=Object.freeze(['do_it','ask_me','send_to_approver','refuse'] as const);
export type CheckpointAnswer=(typeof CHECKPOINT_ANSWERS)[number];
/** The row-5 conditions in the order the ADR writes them; "ask me" names the first that failed. */
export const CHECKPOINT_ASK_REASONS=Object.freeze(['dial_ask_first','always_a_person','decision','cannot_undo','moves_money',
 'regulated','affects_many','unusual','outside_text'] as const);
export const CHECKPOINT_REASONS=Object.freeze(['ai_may_not_change','mandate_ended','outside_mandate','suggest_only','low_risk',
 ...CHECKPOINT_ASK_REASONS,'other_decider','no_authority'] as const);
export type CheckpointReason=(typeof CHECKPOINT_REASONS)[number];
export type CheckpointDecision=Readonly<{answer:CheckpointAnswer;reason:CheckpointReason}>;

/** The first row-5 condition that fails, or null when every one holds. `unusual` null (not read) counts as unusual
 * but is named only when it decides: the path reads "unusual" only when every other condition holds, so an unread
 * value never hides a condition that did fail (outside text, for one). */
function firstLowRiskFailure(f:CheckpointFacts):(typeof CHECKPOINT_ASK_REASONS)[number]|null{
 if(f.dial!=='do_and_tell')return 'dial_ask_first';
 if(f.alwaysAPerson!==null)return 'always_a_person';
 if(f.decision)return 'decision';
 if(!f.undo)return 'cannot_undo';
 if(f.movesMoney)return 'moves_money';
 if(f.regulated)return 'regulated';
 if(f.affects==='many')return 'affects_many';
 if(f.unusual===true)return 'unusual';
 if(f.outsideText)return 'outside_text';
 if(f.unusual===null)return 'unusual';
 return null;
}

const decided=(answer:CheckpointAnswer,reason:CheckpointReason):CheckpointDecision=>Object.freeze({answer,reason});

/** The rule, version CHECKPOINT_RULE_VERSION. Throws on anything that is not a CheckpointFacts value. */
export function decideCheckpoint(value:CheckpointFacts):CheckpointDecision{
 const f=parseCheckpointFacts(value);
 if(f.changesControls||(f.alwaysAPerson!==null&&NEVER_BY_AN_AGENT.has(f.alwaysAPerson)))return decided('refuse','ai_may_not_change');
 if(f.run==='mandate_ended')return decided('refuse','mandate_ended');
 if(f.run==='mandate_outside')return decided('refuse','outside_mandate');
 if(f.dial==='suggest')return decided('refuse','suggest_only');
 const failed=firstLowRiskFailure(f);
 if(f.holdsAuthority&&failed===null)return decided('do_it','low_risk');
 if(f.holdsAuthority)return decided('ask_me',failed as CheckpointReason);
 if(f.run==='mandate_covers'&&f.decision&&f.otherDecider)return decided('send_to_approver','other_decider');
 return decided('refuse','no_authority');
}

/** True when the answer could still be "do it" if the change is not unusual: the only case in which the path asks the
 * pack to read "unusual" (one bounded statement). Every other row decides without it. */
export function checkpointNeedsUnusual(value:CheckpointFacts):boolean{
 const f=parseCheckpointFacts({...value,unusual:false});
 return decideCheckpoint(f).answer==='do_it';
}

const BOOLEAN_KEYS=['undo','movesMoney','regulated','changesControls','decision','outsideText','holdsAuthority','otherDecider'] as const;
const FACT_KEYS=[...BOOLEAN_KEYS,'affects','unusual','alwaysAPerson','run','dial'].sort();
const has=<T extends string>(list:readonly T[],value:unknown):value is T=>typeof value==='string'&&(list as readonly string[]).includes(value);

/** Closed-value check: exactly the declared keys, each with a declared value. Anything else throws, so a caller that
 * builds facts from loose data cannot reach an answer by accident. */
export function parseCheckpointFacts(value:unknown):CheckpointFacts{
 if(typeof value!=='object'||value===null||Array.isArray(value))throw new TypeError('Checkpoint facts must be an object.');
 const record=value as Record<string,unknown>,keys=Object.keys(record).sort();
 if(keys.length!==FACT_KEYS.length||keys.some((key,i)=>key!==FACT_KEYS[i]))throw new TypeError('Checkpoint facts must have exactly the declared keys.');
 for(const key of BOOLEAN_KEYS)if(typeof record[key]!=='boolean')throw new TypeError(`Checkpoint fact ${key} must be true or false.`);
 if(!has(CHECKPOINT_AFFECTS,record.affects))throw new TypeError('Checkpoint fact affects is not a declared value.');
 if(record.unusual!==null&&typeof record.unusual!=='boolean')throw new TypeError('Checkpoint fact unusual must be true, false or null.');
 if(record.alwaysAPerson!==null&&!has(CHECKPOINT_ALWAYS_A_PERSON,record.alwaysAPerson))throw new TypeError('Checkpoint fact alwaysAPerson is not a declared key.');
 if(!has(CHECKPOINT_RUNS,record.run))throw new TypeError('Checkpoint fact run is not a declared value.');
 if(!has(CHECKPOINT_DIALS,record.dial))throw new TypeError('Checkpoint fact dial is not a declared value.');
 return Object.freeze({...(record as CheckpointFacts)});
}

/** The closed input domains, in the canonical enumeration order (outermost first). `unusual` is enumerated as false
 * and true only: null gives the answer true gives, and the reason true gives exactly when "unusual" decides (otherwise
 * the reason false gives), which the test proves separately. 147,456 combinations. */
export const CHECKPOINT_INPUT_DOMAINS=Object.freeze({
 alwaysAPerson:Object.freeze([null,...CHECKPOINT_ALWAYS_A_PERSON] as const),
 changesControls:Object.freeze([false,true] as const),
 dial:CHECKPOINT_DIALS,
 run:CHECKPOINT_RUNS,
 undo:Object.freeze([true,false] as const),
 movesMoney:Object.freeze([false,true] as const),
 regulated:Object.freeze([false,true] as const),
 affects:CHECKPOINT_AFFECTS,
 unusual:Object.freeze([false,true] as const),
 outsideText:Object.freeze([false,true] as const),
 holdsAuthority:Object.freeze([true,false] as const),
 decision:Object.freeze([false,true] as const),
 otherDecider:Object.freeze([false,true] as const),
});

/** Every combination of the closed domains, in canonical order. */
export function* enumerateCheckpointFacts():Generator<CheckpointFacts>{
 const D=CHECKPOINT_INPUT_DOMAINS;
 for(const alwaysAPerson of D.alwaysAPerson)for(const changesControls of D.changesControls)for(const dial of D.dial)
 for(const run of D.run)for(const undo of D.undo)for(const movesMoney of D.movesMoney)for(const regulated of D.regulated)
 for(const affects of D.affects)for(const unusual of D.unusual)for(const outsideText of D.outsideText)
 for(const holdsAuthority of D.holdsAuthority)for(const decision of D.decision)for(const otherDecider of D.otherDecider)
  yield Object.freeze({alwaysAPerson,changesControls,dial,run,undo,movesMoney,regulated,affects,unusual,outsideText,holdsAuthority,decision,otherDecider});
}
