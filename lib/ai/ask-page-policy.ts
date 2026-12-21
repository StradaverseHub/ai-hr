/** AI-native P2-7, Ask on every page (web) — the provider-data contract of one floating-chat turn on the five fixed tools,
 * `ask_page_turn_v1` (docs/adr/2026-12-14-ai-native-rebuild.md, "P2-7 Ask on every page (web)").
 *
 * Source: one model request the Teras turn harness built for the caller, exactly as for `teras_harness_turn_v1`
 * (./teras-harness-policy.ts), except that the tools it offers are the five fixed tools of the tool catalogue
 * (core/tool-catalogue/fixed-tools.ts: find, describe, read, preview, run) and final_answer, bound for the caller by
 * core/teras-wiring/fixed-tools.ts. This file adds one rule to that conversion and nothing else:
 *  - the request may declare no tool but those six, each at most once, final_answer always;
 *  - no tool result and no tool declaration may hold a record id (a uuid, dashed or as 32 hex). Every id a tool returns
 *    leaves the harness as a per-turn handle (ref-1) or not at all, so one here means a disclosure failed: the whole
 *    request is refused (AiPrivacyGateError 'unsupported'), never cleaned.
 * The conversion itself is the harness contract's (captureTerasHarnessTask): the same message shapes, strict schemas
 * and limits. The fingerprint is that contract's, under this contract's own domain.
 *
 * What a request under this contract sends, by class:
 *  - closed references: the harness spec's instructions (v35 fixedTools) and role note, the five fixed tools'
 *    definitions, and from the caller's own catalogue only what find and describe return (tool names, purposes, input
 *    schemas, output field paths and disclosure classes, checkpoint facts, each tool's menu page path); refusal codes;
 *    a run answer's kind and page path;
 *  - the person's own words: the question and the model-side transcript of earlier turns, identifiers screened and names
 *    as text placeholders (S6a), as on every chat turn;
 *  - disclosed read and preview outputs (core/tool-catalogue/disclose.ts, S6b's policy): a `full` field screened for
 *    identifiers; a `bands` figure as a placeholder and its band; a `minimum` field kept for the person's own records and
 *    a placeholder about anyone else (every name a placeholder on a strict turn); a type name released by its sensitive
 *    mark or a placeholder; a record id only as a handle, and only from a field the contract marks for one; a `never`
 *    field removed.
 * Never sent: record ids, employee or case numbers, free-text notes (every text field of a contract is `never`), the
 * page the person has open (its path, a record id in it, anything on the screen) and its menu area, which only orders
 * find's results on the server.
 *
 * Declared, not approved: no record in provider-data-approvals.ts, so the gateway refuses every send as 'unreviewed'
 * (./provider-data-reviews.ts), as for agent_planner_step_v1 and recruitment_match_summary_v1. The owner gives the
 * staging approval separately; until then the chat answers through the old path and says so (core/teras-wiring/turn.ts). */
import {createHash} from 'node:crypto';
import {privateList,privatePolicyRefusal,privateRecord} from './provider-policy-shape';
import type {PrivateTaskCapture,PrivateTaskDescriptor} from './provider-task-contract';
import {captureTerasHarnessTask,fingerprintTerasHarnessTask} from './teras-harness-policy';

export const ASK_PAGE_CONTRACT='ask_page_turn_v1' as const;
/** The fixed tools (core/tool-catalogue/fixed-tools.ts FIXED_TOOL_NAMES) and the harness's final tool
 * (core/harness/spec.ts offer.finalTool); test/ask-page.test.ts keeps them equal. */
export const ASK_PAGE_TOOLS=Object.freeze(['find','describe','read','preview','run'] as const);
export const ASK_PAGE_FINAL_TOOL='final_answer' as const;
const DECLARABLE:ReadonlySet<string>=new Set([...ASK_PAGE_TOOLS,ASK_PAGE_FINAL_TOOL]);
/** A record id anywhere in a string: dashed, or as 32 hex standing alone (a longer hex digest is not one). */
const RECORD_ID=/(?<![0-9a-f])(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})(?![0-9a-f])/i;

const holdsRecordId=(value:unknown):boolean=>{
 const visit=(node:unknown,depth:number):boolean=>{
  if(depth>64)return true;
  if(typeof node==='string')return RECORD_ID.test(node);
  if(Array.isArray(node))return node.some(item=>visit(item,depth+1));
  if(node&&typeof node==='object')return Object.entries(node).some(([key,child])=>RECORD_ID.test(key)||visit(child,depth+1));
  return false;
 };
 return visit(value,0);
};

/** This contract's own rule, before the harness contract's conversion. Refuses; never changes the source. */
function closed(value:unknown):unknown{
 const root=privateRecord(value,['version','messages','tools','maxOutputTokens','timeoutMs']);
 const names=privateList(root.tools,DECLARABLE.size).map(tool=>(tool as {name?:unknown})?.name);
 if(new Set(names).size!==names.length||!names.every(name=>typeof name==='string'&&DECLARABLE.has(name))||!names.includes(ASK_PAGE_FINAL_TOOL))return privatePolicyRefusal();
 if(holdsRecordId(root.tools))return privatePolicyRefusal();
 for(const message of privateList(root.messages,96))if((message as {role?:unknown})?.role==='tool'&&holdsRecordId((message as {content?:unknown}).content))return privatePolicyRefusal();
 return value;
}

export function fingerprintAskPageTask(value:unknown):string{
 return createHash('sha256').update('teras:ask-page-turn\n'+fingerprintTerasHarnessTask(closed(value))).digest('hex');
}
export function captureAskPageTask(value:unknown):PrivateTaskCapture{return captureTerasHarnessTask(closed(value));}
export const ASK_PAGE_DESCRIPTOR:PrivateTaskDescriptor=Object.freeze({features:Object.freeze(['hr_assistant'] as const),operation:'conversation',
 fingerprint:fingerprintAskPageTask,capture:captureAskPageTask});
