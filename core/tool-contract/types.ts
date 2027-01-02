/** AI-native rebuild, slice S1 — the vocabulary of a tool contract (docs/adr/2026-12-14-ai-native-rebuild.md,
 * "The tool contract").
 *
 * A contract DESCRIBES one function a module pack already exports through its service facade. It grants nothing:
 * the function still runs as the caller, under the caller's SessionContext and row-level security, and its own guards
 * still decide. What the contract adds is what the layers above need to know before they may offer the function:
 *
 *  - a stable name and the pack that owns it;
 *  - its effect: `read`, `preview` (works out what a change would do, writes nothing) or `change`;
 *  - a run-time schema for its input (zod), so nothing unchecked reaches the owner;
 *  - for a change, the facts the checkpoint decides on (slice S3): can it be undone and how, does it move money, who
 *    is affected, is it regulated, is it on the always-a-person list, does it change controls, is it a decision on
 *    someone else's request; and its terms: a revision, the inputs only a person may give, and the steps the
 *    checkpoint runs (lock, preview, commit, reconcile), bound to a transaction and sealed in ./contract.ts;
 *  - a disclosure class for every output field. The classes are the semantic model's (`DisclosureClass`: never, bands,
 *    minimum, full — the ADR's never, range, placeholder, open) and the field shape is the semantic model's
 *    `SemanticField`, so there is one vocabulary. A field with no class is removed (fail closed).
 *
 * Types and frozen constants only: no session, read or effect. Nothing at run time uses this module yet. */
import type {SQL} from 'drizzle-orm';
import type {z} from 'zod';
import type {SessionContext,Tx} from '../../db/client';
import type {Audience,OwnerAnchor} from '../semantic-model/types';
import type {ToolField} from './field';
import type {HeldValue} from './output';

export type ToolEffect='read'|'preview'|'change';
export const TOOL_EFFECTS:readonly ToolEffect[]=Object.freeze(['read','preview','change']);

/** Whose records a change touches: the caller's own, other people's one at a time, or many people at once. */
export type ToolAffects='self'|'others'|'many';
export const TOOL_AFFECTS:readonly ToolAffects[]=Object.freeze(['self','others','many']);

/** The always-a-person list (the ADR, "Always a person, whatever the dial"). A change on it is never carried out by an
 * agent, whatever the team's dial says. The keys are stable; the sentences are the ADR's. */
export const ALWAYS_A_PERSON=Object.freeze({
 payroll_close_and_bank_file:'Approving the payroll close and bank file.',
 statutory_submission:'Submitting statutory files.',
 leaver_final_pay:'Final pay for a leaver.',
 hiring_termination_review_outcome:'Hiring, termination and review outcomes.',
 access_and_roles:'Access and roles.',
 pay_or_tax_rules:'Changing pay or tax rules.',
 production_release:'Any production release.',
} as const);
export type AlwaysAPerson=keyof typeof ALWAYS_A_PERSON;

/** Who an output is about, relative to the caller: the semantic model's `Audience`, listed once so a contract can be
 * checked at run time. The record type makes a change to that union a compile error here. */
const AUDIENCE_SET:Readonly<Record<Audience,true>>={self:true,manager:true,visible_scope:true,assigned_approver:true,admin:true};
export const TOOL_AUDIENCES:readonly Audience[]=Object.freeze(Object.keys(AUDIENCE_SET) as Audience[]);

/** The most record ids one input may list (employments, requests). A caller-supplied list is otherwise unbounded, and
 * several owners do work per id. The number is a product choice, open to review; it is one constant so every pack's
 * contracts share it. */
export const TOOL_ID_LIST_MAX=50;

/** Can the change be undone, and how. `with` names the contracts that undo it, when they exist. `onlyBy` is set when
 * the person who made the change may not be the one who can undo it: `affected_person` means only the person the
 * change is about can, so someone who acted on their behalf cannot undo it through these contracts. */
export type ToolUndo=
 |Readonly<{possible:true;how:string;with?:readonly string[];onlyBy?:'affected_person'}>
 |Readonly<{possible:false;why:string}>;

/** What the checkpoint decides on. Declared for every `change`; a `read` or `preview` changes nothing and has none.
 * Each declared fact is the contract's ceiling for every input: the owner's preview may only tighten it for one change
 * (ToolLiveFacts), never loosen it. */
export type ToolFacts=Readonly<{undo:ToolUndo;movesMoney:boolean;
 /** Who can be affected, at most. A preview may raise it for one input (others to many), never lower it. */
 affects:ToolAffects;regulated:boolean;
 /** Null, or the entry of the always-a-person list this change falls under. */
 alwaysAPerson:AlwaysAPerson|null;
 /** It changes roles, approvers, delegates, or any AI switch, dial, mandate or spend limit. No agent may ever make it. */
 changesControls:boolean;
 /** It records a decision on another person's request. */
 decision:boolean}>;

/** What a change adds to its facts (slice S3): the contract's revision, the inputs only a person may give, and whether
 * its checkpoint steps are bound yet. */
export type ToolChangeTerms=Readonly<{
 /** A whole number, raised whenever the inputs, the effect or the facts change. A review prepared under another
  * revision is refused at confirm. */
 revision:number;
 /** Optional input keys a model never supplies: a person types them on the card (a reason, a decision). The model's
  * input schema leaves them out and a model input that carries one is refused. */
 humanInputs:readonly string[];
 /** `bound`: the change runs through the checkpoint (core/checkpoint). `pending`: its steps are not built yet, so it
  * cannot be prepared at all. */
 steps:'bound'|'pending';
 /** The version of the pack's "is this unusual" reader, or null when the change has none (it then counts as unusual
  * wherever that matters: fail closed). */
 unusualVersion:string|null;
 /** Whether the contract resolves the people who decide it natively (a decision contract), for a mandate run. */
 approvers:boolean}>;

/** The record a change is about, as its owner's preview resolves it. `id` is null for a record the change creates. */
export type ToolChangeSubject=Readonly<{kind:string;id:string|null;employmentId:string|null}>;
/** What one change's preview adds to the declared facts. Each may only tighten them. */
export type ToolLiveFacts=Readonly<{cannotUndo?:true;movesMoney?:true;affects?:ToolAffects}>;
/** A change's preview under one person: what it would do, its digest and its subject, or the owner's refusal by code.
 * `review` is for the person's card; `reviewedDigest` covers everything the card shows except what only the person
 * types. */
export type ToolChangePreview=
 |Readonly<{allowed:true;review:unknown;reviewedDigest:string;companyId:string;subject:ToolChangeSubject|null;
  /** The subject is the caller's own (an undo that only the affected person may make is theirs). */
  subjectIsCaller:boolean;live?:ToolLiveFacts}>
 |Readonly<{allowed:false;code:string;companyId:string|null;subject:ToolChangeSubject|null;
  /** The owner refuses only the answer the person chose on the card: another answer is still theirs to give, so the card stays
   * open. Only for a refusal that depends on a human input. */
  answerOnly?:true}>;
/** What a committed change leaves: the record it wrote, its event when the owner returns one, and its subject. */
export type ToolChangeReceipt=Readonly<{kind:string;targetId:string;eventId:string|null;subject:ToolChangeSubject}>;
/** One person who decides a change natively, from the owner's own resolver. */
export type ToolChangeApprover=Readonly<{userId:string;source:'step_approver'|'delegate';stepId:string}>;
/** A change's steps, bound to the caller's transaction. Only core/checkpoint runs them, through invokeChangeTx
 * (./contract.ts), which checks the input and confirms the calling login first. Each step reads or writes as the
 * caller, through the owner's own functions. */
export type ToolChangeSteps<I>=Readonly<{
 /** The owner's own lock, in the owner's mode. Confirm takes it before anything else. */
 lock:(tx:Tx,ctx:SessionContext,input:I)=>Promise<void>;
 /** What the change would do, under this caller. Reads only. */
 preview:(tx:Tx,ctx:SessionContext,input:I)=>Promise<ToolChangePreview>;
 /** The owner's write, after the checkpoint compared a fresh preview with the reviewed digest in this transaction. */
 commit:(tx:Tx,ctx:SessionContext,input:I,
  reviewed:Readonly<{reviewedDigest:string;review:unknown}>)=>Promise<ToolChangeReceipt>;
 /** The outcome of a receipt now, read back through the owner, for a card whose response was lost. */
 reconcile:(tx:Tx,ctx:SessionContext,receipt:ToolChangeReceipt)=>Promise<unknown>;
 /** Is this change unusual for the company, with the reader's own version. Read only when "do it" is otherwise possible. */
 unusual?:Readonly<{version:string;read:(tx:Tx,ctx:SessionContext,input:I)=>Promise<boolean>}>;
 /** A decision contract's native deciders for this input, from the owner's resolver. */
 approvers?:(tx:Tx,ctx:SessionContext,input:I)=>Promise<readonly ToolChangeApprover[]>}>;

export type {ToolField} from './field';

/** What the owner returns: one object or a list of rows, who the rows are about relative to the caller (it decides
 * how a `minimum` field may leave), and a class for every field, however deep. */
export type ToolOutput=Readonly<{shape:'object'|'list';audience:Audience;fields:readonly ToolField[]}>;

/** One way the owner says no, as the contract names it. `when` recognises the owner's own error. */
export type ToolRefusalRule=Readonly<{code:string;when:(error:unknown)=>boolean}>;

/** A contract as the layers above see it: flat declared data and the input schema. The owner function and the
 * adapter that calls it are NOT on this object; core/tool-contract/contract.ts keeps them to itself. */
export type ToolContract=Readonly<{
 /** `<pack>.<what_it_does>`, unique across every pack. */
 name:string;
 /** The owning module pack's id (packs/registry.ts). */
 pack:string;
 effect:ToolEffect;
 /** One plain sentence: what it does, for the catalogue. */
 purpose:string;
 /** `packs/<pack>/service.ts#<export>`: the facade export this contract wraps. */
 owner:OwnerAnchor;
 /** A zod object schema that refuses unknown keys. */
 input:z.ZodType;
 facts:ToolFacts|null;
 /** A change's revision, human inputs and step status; null for a read or a preview. */
 change:ToolChangeTerms|null;
 output:ToolOutput;
 /** The codes of the owner refusals this contract recognises. */
 refusals:readonly string[]}>;

export type ToolInputIssue=Readonly<{path:string;code:string;message:string}>;
/** A "no" the caller can act on. Never a raw database error. */
export type ToolRefusal=
 /** The input did not pass the contract's schema. The owner was not called. */
 |Readonly<{kind:'invalid_input';issues:readonly ToolInputIssue[]}>
 /** The calling login could not be confirmed as current (core/ai-principal.ts): it is archived or blocked, it does
  * not hold the roles and grants the context claims, or it is not linked to the person the context names. The owner
  * was not called. */
 |Readonly<{kind:'caller_not_confirmed'}>
 /** The owner refused. `code` is the contract's name for the refusal and is all that may go further. `message` is
  * the owner's own sentence, written for the person: it can name a leave type or quote a balance, so it is sealed
  * like any other held value and only the product's reveal reads it. */
 |Readonly<{kind:'owner_refused';code:string;message:HeldValue}>
 /** The database refused the caller (insufficient privilege, a row-security check). */
 |Readonly<{kind:'access_denied'}>;

export type OutputRemovalReason='never'|'undeclared'|'unreadable';
/** A field that was dropped, by field path (`days.present`; list positions are not part of a path). */
export type OutputRemoval=Readonly<{path:string;reason:OutputRemovalReason}>;
/** An owner result after its contract's classes were applied (core/tool-contract/output.ts). */
export type ClassifiedOutput=Readonly<{
 /** Declared fields only. A `full` value that is what its field declares is plain; every other kept value is a
  * HeldValue. */
 value:unknown;
 removed:readonly OutputRemoval[];
 /** The field paths whose values are held. */
 held:readonly string[]}>;

export type ToolReadResult=
 |Readonly<{ok:true;tool:string;output:ClassifiedOutput}>
 |Readonly<{ok:false;tool:string;refusal:ToolRefusal}>;

/** How a pack marks facade functions that are not tools: the exports one by one, with the reason they share. There is
 * no pattern form on purpose: a new export whose name merely looks like the others (another `...Tx`) is not covered
 * until someone lists it. */
export type ToolInternalRule=Readonly<{reason:string;names:readonly string[]}>;

/** AI-native rebuild P3-4 — a module's staff menu row: the one row a module's own staff pages hang from (Recruitment's
 * /recruitment), with the menu's own rule for it, handed over by the pack that owns the rule (the kernel imports no pack).
 * The menu shows the row when `shown` holds for the session, or else when `presence` answers true. Both are the owners
 * the shell itself asks for that row; neither is a copy:
 *  - `href`      the row, exactly as the shell inventory spells it;
 *  - `shown`     the session-only part of the rule (grants, roles): no query;
 *  - `presence`  the rest of the rule as ONE boolean SQL expression, run as the caller under tenant isolation and row
 *                security, or null when the session cannot have it (no login). The tool catalogue joins it, as a column,
 *                to its one session statement (core/tool-catalogue/caller.ts step 3): never a query of its own.
 * Like every menu area it only hides. The owner's guard and row security still decide every call. */
export type ToolStaffRow=Readonly<{href:string;shown:(ctx:SessionContext)=>boolean;presence:(ctx:SessionContext)=>SQL|null}>;
