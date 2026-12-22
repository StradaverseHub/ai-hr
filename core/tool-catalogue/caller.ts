/** AI-native rebuild, slice S2 — the catalogue one person may see, for one turn.
 *
 * openToolSession(ctx,{companyId}) returns the session the five fixed tools (./fixed-tools.ts) work in. A contract is
 * in it only when all three hold, each decided by a check the product already makes. The model must never learn of
 * a tool the person's own menu would not offer, so every step can only hide, never add:
 *
 *  1. Its pack is active for the company, and the menu shows it. isModuleEnabled (core/entitlements.ts) is asked
 *     with the company (is the pack active there) and without it (the rule lib/nav-entitlements.ts applies to the
 *     menu: a module bought for one company only is not in the menu). An entitlement error (no snapshot, another
 *     tenant's snapshot, a suspended tenant's paid module) hides the pack: fail closed. MODULE_KILL hides it too.
 *  2. The caller's menu offers the area the tool belongs to (./menu.ts): their own pages, My Team, Approvals or the
 *     administration menus, each by the role rule the menu itself applies. A contract placed in no area is never
 *     offered. Where the tool's menu row also needs a module beyond the pack (My Leave › Leave Credit History needs
 *     the paid `toil` add-on), that module is asked exactly as the pack is in step 1. The owner's guard and row-level
 *     security still decide every call; this only keeps a tool out of sight of someone whose menu does not lead to it.
 *     A module's staff row (`module_staff`, P3-4: Recruitment's /recruitment) is shown by its pack's session rule or,
 *     failing that, by its pack's presence expression (a job team, an interview, an approval step), which step 3 asks.
 *  3. The calling login is current, and the company belongs to its tenant (membership only: not the caller's company
 *     scope, which this never checks; see ToolSession). ONE statement, in one read-only snapshot,
 *     answers both: the company row under the caller's tenant isolation, and the calling-login proof the AI's
 *     presentation reads use (core/ai-principal.ts: the login is not archived or blocked, and its person, roles and
 *     grants are the ones on record). A staff-row tool that step 2 left to its presence expression adds that
 *     expression to the same statement as one more column, once per pack, never a statement of its own; the tool stays
 *     only if it answers true.
 *
 * READ BUDGET. At most one query per session, and a session is opened once per turn: never one per tool or per
 * pack. Steps 1 and 2 read only the session's own entitlement snapshot and roles; step 3 is one statement whatever
 * the number of tools. When steps 1 and 2 leave nothing, the company id is malformed, or the login cannot be proved
 * (no login, an exempt context), no query is sent at all. Of the fixed tools, find, describe and run send none; read
 * sends the statements the kernel's invokeRead sends (its calling-login check, the adapter's proofs and the owner's
 * reads) in one read-only snapshot per call, and preview is the kernel's one read-only transaction (./fixed-tools.ts,
 * READ BUDGET). test/tool-catalogue-db.test.ts counts them.
 *
 * The session is bound to the caller who opened it: the fixed tools take the session, never a context, and always
 * run as that caller. A tool outside the session answers exactly as a name that does not exist.
 *
 * AI-native P4-4 (saved asks): `only`, when given, is one more step that can only hide. After steps 1 and 2 it keeps just
 * the tools it names, so the session holds the intersection of those names and the caller's own catalogue; a name the
 * caller's menu does not offer stays out, as before. An empty or malformed list leaves nothing, and then no query is
 * sent. Without `only` nothing changes. */
import {randomUUID} from 'node:crypto';
import {sql,type SQL} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {aiPresentationPrincipalSql} from '../ai-principal';
import {EntitlementError,isModuleEnabled} from '../entitlements';
import {listTools} from '../tool-contract';
import {catalogueEntry,type CatalogueEntry} from './catalogue';
import {menuOffer,toolModule} from './menu';

/** The run a session belongs to, as the runner (slice S4) knows it: its id, the step its first change call takes (each
 * run call in the session for a change it has not asked for yet takes the next one; asking again for the same change
 * with the same input reuses its step, so the checkpoint returns the same record), and whether the run has read an
 * uploaded file or other outside text. The model supplies none of it. Without it (no runner yet) a session is a run of
 * its own, from step 0. Outside text fails closed: the run counts as having read some unless the runner says
 * `outsideText: false` for a run it names. */
export type ToolSessionRun=Readonly<{runId:string;firstStep?:number;outsideText?:boolean}>;
/** `only` (P4-4): the tool names a saved ask chose; the session keeps only those the caller's catalogue also offers. */
export type ToolSessionScope=Readonly<{companyId:string;run?:ToolSessionRun;only?:readonly string[]}>;
/** What one caller may see this turn. `companyId` is null when the company or the login could not be confirmed;
 * the session then lists nothing.
 *
 * `companyId` IS TENANT MEMBERSHIP ONLY: the company exists in the caller's tenant. It is not the caller's company
 * scope (a grant for that company, an employment in it), and nothing here checks that. Never use it to decide what
 * the caller may see or change in that company: every owner decides that itself, as the caller. */
export type ToolSession=Readonly<{companyId:string|null;tools:readonly CatalogueEntry[]}>;
/** The run, with the step the next change call takes and the step each change already asked for this turn took
 * (by contract name and canonical input). */
type BoundRun={readonly runId:string;readonly outsideText:boolean;nextStep:number;readonly asked:Map<string,number>};
type Bound=Readonly<{ctx:SessionContext;byName:ReadonlyMap<string,CatalogueEntry>;run:BoundRun}>;

/** A value that is not a session made by openToolSession. A wiring fault, never an answer for the model. */
export class ToolSessionError extends Error{
 constructor(){super('Not a tool session made by openToolSession.');this.name='ToolSessionError';}
}

const GUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Step 1 for one pack: active for the company and in the caller's menu. Only the entitlement family is caught:
 * anything else is a fault and is thrown. */
export function packInMenu(ctx:SessionContext,pack:string,companyId:string):boolean{
 try{return isModuleEnabled(ctx,pack)&&isModuleEnabled(ctx,pack,companyId);}
 catch(error){if(error instanceof EntitlementError)return false;throw error;}
}

/** One entry steps 1 and 2 leave, and the staff-row presence expression step 3 must still ask for it (null: none). */
type Candidate=Readonly<{entry:CatalogueEntry;presence:Readonly<{pack:string;sql:SQL}>|null}>;
function candidatesOf(ctx:SessionContext,companyId:string):readonly Candidate[]{
 const open=new Map<string,boolean>();
 const inMenu=(code:string)=>{if(!open.has(code))open.set(code,packInMenu(ctx,code,companyId));return open.get(code)===true;};
 return listTools().flatMap((contract):Candidate[]=>{
  const extra=toolModule(contract.name);
  if(!inMenu(contract.pack)||(extra!==undefined&&!inMenu(extra)))return [];
  const offer=menuOffer(ctx,contract);
  if(offer.offer==='no')return [];
  return [{entry:catalogueEntry(contract),presence:offer.offer==='presence'?{pack:offer.pack,sql:offer.presence}:null}];
 });
}

/** P4-4: the candidates `only` names (all of them without it). Anything but a list of names names none. */
function restricted(candidates:readonly Candidate[],only:unknown):readonly Candidate[]{
 if(only===undefined)return candidates;
 const names=new Set(Array.isArray(only)?only.filter((name):name is string=>typeof name==='string'):[]);
 return candidates.filter(candidate=>names.has(candidate.entry.name));
}

/** Steps 1 and 2 only: the entries this caller's entitlements and roles leave in sight, with no query. A session
 * (openToolSession) adds step 3; nothing may offer these to a model without it. A staff-row tool that only its presence
 * expression would show is not here: that needs step 3's answer (fail closed). */
export function callerToolCandidates(ctx:SessionContext,companyId:string):readonly CatalogueEntry[]{
 return Object.freeze(candidatesOf(ctx,companyId).flatMap(candidate=>candidate.presence===null?[candidate.entry]:[]));
}

const SESSIONS=new WeakMap<ToolSession,Bound>();
const RUN_STEP_MAX=100_000;
function runOf(run:ToolSessionRun|undefined):BoundRun{
 const valid=typeof run?.runId==='string'&&GUID.test(run.runId);
 const first=valid&&Number.isInteger(run?.firstStep)&&(run?.firstStep as number)>=0&&(run?.firstStep as number)<=RUN_STEP_MAX?run?.firstStep as number:0;
 return {runId:valid?(run?.runId as string).toLowerCase():randomUUID(),outsideText:!(valid&&run?.outsideText===false),nextStep:first,
  asked:new Map()};
}
function bind(ctx:SessionContext,companyId:string|null,tools:readonly CatalogueEntry[],run?:ToolSessionRun):ToolSession{
 const session:ToolSession=Object.freeze({companyId,tools:Object.freeze(tools.slice())});
 SESSIONS.set(session,Object.freeze({ctx,byName:new Map(tools.map(entry=>[entry.name,entry])),run:runOf(run)}));
 return session;
}

/** The catalogue this caller may use this turn, bound to them. At most one query (see the header). */
export async function openToolSession(ctx:SessionContext,scope:ToolSessionScope):Promise<ToolSession>{
 const companyId=typeof scope?.companyId==='string'&&GUID.test(scope.companyId)?scope.companyId.toLowerCase():null;
 if(companyId===null)return bind(ctx,null,[]);
 const candidates=restricted(candidatesOf(ctx,companyId),scope.only);
 const proof=aiPresentationPrincipalSql(ctx);
 if(!candidates.length||proof===null)return bind(ctx,null,[]);
 // Each pack's staff-row presence expression, once per pack, in the listing's order: one more column each.
 const asks=[...new Map<string,SQL>(candidates.flatMap((candidate):[string,SQL][]=>candidate.presence?[[candidate.presence.pack,candidate.presence.sql]]:[])).entries()];
 const staff=asks.map(([,presence],index)=>sql`,
   (${presence}) as ${sql.identifier('staff_'+index)}`);
 // Company: tenant membership only, not the caller's company scope (see ToolSession).
 const [row]=await withTenant(ctx,tx=>tx.execute<Record<string,unknown>>(sql`select
   exists(select 1 from public.company c where c.id=${companyId}::uuid and c.tenant_id=${ctx.tenantId}::uuid) as company,
   ${proof} as principal${sql.join(staff)}`),{readOnlySnapshot:true});
 const answer:Readonly<Record<string,unknown>>=row??{};
 if(answer.company!==true||answer.principal!==true)return bind(ctx,null,[]);
 const present=new Set(asks.flatMap(([pack],index)=>answer['staff_'+index]===true?[pack]:[]));
 return bind(ctx,companyId,candidates.flatMap(candidate=>candidate.presence===null||present.has(candidate.presence.pack)?[candidate.entry]:[]),scope.run);
}

/** The caller a session was opened for, its tools by name and its run. For the fixed tools only. */
export function boundSession(session:ToolSession):Bound{
 const bound=typeof session==='object'&&session!==null?SESSIONS.get(session):undefined;
 if(!bound)throw new ToolSessionError();
 return bound;
}
