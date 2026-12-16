/** AI-native S5 follow-up (review of 15 December 2026) — the stop signal a streamed turn reads while its words are sent.
 *
 * One indexed read of the tenant's stop row (`teras_mandate_control`: `stopped`, `version`, by its primary key), compared
 * with the generation the turn was admitted under: a stop, or a stop and resume since then, ends the turn. No Access
 * advisory lock and no per-function reads. The read is shared: every open stream of a tenant in this process uses the
 * same read for one window, so the load is one read per tenant per window whatever the number of open chats.
 *
 * The trade-off (ADR-0169 §13): a single AI function switched off mid-answer is not seen here. The gateway's own check
 * under the Access lock after each model call (core/ai-governance.ts) stays the authority: it reads the stop row and
 * every function the turn has used, so such a turn ends as `ai_control` when its call returns and the route withdraws
 * the shown words then.
 *
 * Tenant isolation: the shared read is keyed by the tenant id alone, runs under that tenant's own session (the table's
 * row policy admits only the bound tenant's row), and a row is only ever acted on by a stream of the tenant it names. */
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {aiCentreActivity} from '../../lib/ai/centre-activity';

export type StopRow=Readonly<{tenantId:string;stopped:boolean;version:number}>;
export type StopRead=(ctx:SessionContext)=>Promise<StopRow>;
type Shared=Readonly<{tenantId:string;at:number;row:Promise<StopRow>}>;

/** The tenant's stop row as the running check reads it: no row is running at generation 0. */
export const readStopRow:StopRead=ctx=>withTenant(ctx,async tx=>{
 const [row]=await tx.execute<{tenant_id:string;stopped:boolean;version:number}>(
  sql`select tenant_id,stopped,version from teras_mandate_control where tenant_id=app.current_tenant_id()`);
 return Object.freeze({tenantId:row?.tenant_id??ctx.tenantId,stopped:row?.stopped===true,version:row?.version??0});
});

/** True only for the stream's own tenant: stopped, or a generation other than the one the turn was admitted under. */
export function stopRequested(row:StopRow,tenantId:string,generation:number|undefined):boolean{
 return row.tenantId===tenantId&&(row.stopped||(generation!==undefined&&row.version!==generation));
}

export type StopWatch=Readonly<{
 /** Call on each word sent. Does nothing in the stream's first window; afterwards uses the tenant's shared read. */
 check:()=>void;
 /** Shared reads this stream started (reads another stream started and this one used are not counted). */
 reads:()=>number;
}>;
export type StopSignals=Readonly<{
 /** The tenant's shared read if it started at or after `since` and less than one window ago; otherwise a new one. */
 consult:(ctx:SessionContext,since:number)=>Readonly<{started:boolean;row:Promise<StopRow>}>;
 /** One stream's view, opened now. `onStop` runs at most once. The generation defaults to the turn's admitted one. */
 watch:(ctx:SessionContext,onStop:()=>void,generation?:number)=>StopWatch;
}>;

/** A process's shared stop reads, one per tenant per `windowMs`. `read` and `clock` are replaceable for tests only. */
export function stopSignals(windowMs:number,read:StopRead=readStopRow,clock:()=>number=Date.now):StopSignals{
 const shared=new Map<string,Shared>();
 const consult=(ctx:SessionContext,since:number)=>{
  const now=clock(),prior=shared.get(ctx.tenantId);
  if(prior&&prior.tenantId===ctx.tenantId&&prior.at>=since&&now-prior.at<windowMs)return Object.freeze({started:false,row:prior.row});
  const entry:Shared=Object.freeze({tenantId:ctx.tenantId,at:now,row:(async()=>read(ctx))()});
  // One entry per tenant, the latest read, replaced each window: nothing grows with the number of chats.
  shared.set(ctx.tenantId,entry);entry.row.catch(()=>undefined);// each stream handles a failure itself
  return Object.freeze({started:true,row:entry.row});
 };
 const watch=(ctx:SessionContext,onStop:()=>void,generation=aiCentreActivity(ctx.tenantId)?.generation):StopWatch=>{
  // A read that started before the stream opened is never used: the first check waits one window, and `since` says so.
  const opened=clock();let seen:Promise<StopRow>|null=null,reads=0,stopped=false;
  return Object.freeze({reads:()=>reads,check(){
   if(stopped||clock()-opened<windowMs)return;
   const current=consult(ctx,opened);if(current.row===seen)return;
   seen=current.row;if(current.started)reads++;
   current.row.then(row=>{if(!stopped&&stopRequested(row,ctx.tenantId,generation)){stopped=true;onStop();}},
    // A failed read ends nothing here; the gateway's own checks around the next call decide.
    ()=>undefined);
  }});
 };
 return Object.freeze({consult,watch});
}
