/**
 * EXPLAIN (ANALYZE, BUFFERS) of one captured statement as its own user, measured warm and undisturbed. Shared by the
 * policy timing tests; the method was proven in test/payroll-closed-run-change-8300-policy-timing.test.ts.
 *
 * A warm-up, then the measured run, in one transaction (so on one connection); each run is rolled back to its own
 * savepoint. A run during which the session refilled a cache from pg_catalog is measured again, at most MAX_ATTEMPTS times
 * in all: the gate's other files share this server, and enough of their catalog changes make every session drop its caches,
 * whose refill EXPLAIN counts as the statement's own. Gate 52192680750 read 2,995 buffers where every other run read about
 * 570; gate 52226097273 read 3,189 for 1,052 (10540) and 5,261 for about 1,750 (10630), with the same code and data.
 * A run that fetches the same catalog blocks as the one before is the statement's steady work and is kept; if every run was
 * disturbed the least disturbed one is kept. No run is chosen or repeated because of its own count or time, every attempt is
 * printed when there was more than one, and each test keeps its own ceilings.
 */
import {client} from '../../db/client';
import type {Captured} from './statement-observer';

type Blocks={'Shared Hit Blocks'?:number;'Shared Read Blocks'?:number};
export type SteadyExplained<P>={plan:P;executionMs:number;planningMs:number;profile:{role:string;bypass:boolean;rowSecurity:string;jit:string}};
const ROLLBACK=new Error('rolled back on purpose');
const MAX_ATTEMPTS=5;
/** Blocks this transaction has fetched so far from each pg_catalog relation (pg_class, which the probe reads itself, left out). */
const CATALOG_BLOCKS=`select c.oid::regclass::text as rel,pg_stat_get_xact_blocks_fetched(c.oid)::int as blocks from pg_class c
 where c.relnamespace in ('pg_catalog'::regnamespace,'pg_toast'::regnamespace) and c.relname not like 'pg_class%' and pg_stat_get_xact_blocks_fetched(c.oid)>0`;

/** `before` is a statement the request runs first in the same transaction (a lock or a setting), run once. */
export async function explainSteady<P extends Blocks>(identity:Captured,statement:Captured,before?:Captured):Promise<SteadyExplained<P>>{
 let out:SteadyExplained<P>|undefined;
 await client.begin(async tx=>{
  await tx.unsafe(identity.sql,identity.params as never[]);
  if(before)await tx.unsafe(before.sql,before.params as never[]);
  const [profile]=await tx.unsafe(`select current_user as role,(select rolbypassrls from pg_roles where rolname=current_user) as bypass,
   current_setting('row_security') as "rowSecurity",current_setting('jit') as jit`) as unknown as SteadyExplained<P>['profile'][];
  const catalogBlocks=async()=>new Map((await tx.unsafe(CATALOG_BLOCKS) as unknown as {rel:string;blocks:number}[]).map(r=>[r.rel,r.blocks]));
  const once=async():Promise<SteadyExplained<P>>=>{
   let measured:SteadyExplained<P>|undefined;
   await tx.savepoint(async nested=>{
    const rows=await nested.unsafe(`explain (analyze, buffers, format json) ${statement.sql}`,statement.params as never[]);
    const plan=(rows[0] as Record<string,unknown>)['QUERY PLAN'] as [{Plan:P;'Execution Time':number;'Planning Time':number}];
    measured={plan:plan[0].Plan,executionMs:plan[0]['Execution Time'],planningMs:plan[0]['Planning Time'],profile};
    throw ROLLBACK;
   }).catch(error=>{if(error!==ROLLBACK)throw error;});
   return measured!;
  };
  await once();
  const attempts:{explained:SteadyExplained<P>;catalog:string;total:number}[]=[];
  for(let kept=false;!kept&&attempts.length<MAX_ATTEMPTS;){
   const start=await catalogBlocks(),explained=await once();
   const read=[...await catalogBlocks()].map(([rel,blocks])=>[rel,blocks-(start.get(rel)??0)] as const).filter(([,blocks])=>blocks>0).sort(([x],[y])=>x<y?-1:1);
   attempts.push({explained,catalog:JSON.stringify(read),total:read.reduce((n,[,blocks])=>n+blocks,0)});
   kept=read.length===0||attempts.at(-2)?.catalog===attempts.at(-1)!.catalog;
   if(kept)out=explained;
  }
  out??=attempts.reduce((best,a)=>a.total<best.total?a:best).explained;
  if(attempts.length>1)console.log('STEADY_EXPLAIN_ATTEMPTS '+JSON.stringify(attempts.map(a=>({buffers:(a.explained.plan['Shared Hit Blocks']??0)+(a.explained.plan['Shared Read Blocks']??0),
   executionMs:a.explained.executionMs,catalogBlocks:a.total,...(a.explained===out?{kept:true}:{})}))));
  throw ROLLBACK;
 }).catch(error=>{if(error!==ROLLBACK)throw error;});
 return out!;
}
