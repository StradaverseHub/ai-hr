/** AI-native S6b part B (spec v33; ADR-0169 addendum of 14 December 2026) — the two facts one harness turn reads before
 * anything it returns is disclosed (./disclosure.ts TurnDisclosure):
 *  - which type names may be sent: the tenant's leave type, claim type, claim item and pay item names with their
 *    `ai_sensitive` marks (core/ai-sensitivity.ts readAiTypeNameMarksTx), read by name because a tool result names a
 *    type by what the person sees, mostly without its id;
 *  - whether the turn is strict: a company in its scope sends no names (strictDisclosureForTurnTx).
 *
 * The turn's scope is every company it may read or name: the chat's own company and each company the caller's grants
 * name. A group-wide grant, or no grant at all, reaches any company of the tenant, so the scope is unknown (null) and
 * the turn is strict when any company of the tenant is.
 *
 * Read budget, per turn: ONE tenant transaction holding TWO statements (the type names, the strict companies) besides
 * the session's own; no read per tool call, per record or per company, and no Access lock. Fail closed: any failure,
 * from the connection to a malformed answer or more type names than a turn reads, makes the turn strict and releases no
 * type name (TURN_DISCLOSURE_CLOSED, `failed` true). */
import {withTenant,type SessionContext} from '../../db/client';
import {readAiTypeNameMarksTx,strictDisclosureForTurnTx} from '../ai-sensitivity';
import {releasedTypeNamesFrom,TURN_DISCLOSURE_CLOSED,type TurnDisclosure} from './disclosure';

/** The companies a turn may read or name; null when a grant is group-wide or the caller holds none. */
export function turnCompanyScope(ctx:SessionContext,companyId:string):string[]|null{
 const grants=ctx.grants??[];
 if(!grants.length||grants.some(grant=>!grant.companyId))return null;
 return [...new Set([companyId,...grants.map(grant=>grant.companyId as string)])];
}

/** The turn's disclosure policy, from one transaction; the closed policy when anything fails. */
export async function readTurnDisclosure(ctx:SessionContext,scope:Readonly<{companyId:string}>):Promise<TurnDisclosure>{
 try{
  return await withTenant(ctx,async tx=>{
   const names=await readAiTypeNameMarksTx(tx);
   if(!Array.isArray(names))return TURN_DISCLOSURE_CLOSED;
   const strict=await strictDisclosureForTurnTx(tx,turnCompanyScope(ctx,scope.companyId));
   if(typeof strict!=='boolean')return TURN_DISCLOSURE_CLOSED;
   return Object.freeze({releasedTypeNames:releasedTypeNamesFrom(names),strict,failed:false});
  });
 }catch{return TURN_DISCLOSURE_CLOSED;}
}
