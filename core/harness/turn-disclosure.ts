/** AI-native S6b part B (spec v33; ADR-0169 addendum of 14 December 2026) — the two facts one harness turn reads before
 * anything it returns is disclosed (./disclosure.ts TurnDisclosure):
 *  - which type names may be sent: the tenant's leave type, claim type, claim item and pay item names and codes with
 *    their `ai_sensitive` marks (core/ai-sensitivity.ts readAiTypeNameMarksTx), read by name because a tool result
 *    names a type by what the person sees, mostly without its id;
 *  - whether the turn is strict (core/ai-sensitivity.ts strictDisclosureForChatTx): the chat's company is strict, or a
 *    strict company is one the caller administers by app.is_admin_for, the predicate that decides whose names an
 *    administrator's turn may send (review M15). A parent company's administrator is strict for a strict subsidiary;
 *    an employee's or a manager's grant, which releases no name, widens nothing.
 *
 * Read budget, per turn: ONE tenant transaction holding TWO statements (the type names, the strict answer) besides the
 * session's own; no read per tool call, per record or per company, and no Access lock. Fail closed: any failure, from
 * the connection to a malformed answer or more type names than a turn reads, makes the turn strict and releases no
 * type name (TURN_DISCLOSURE_CLOSED, `failed` true). */
import {withTenant,type SessionContext} from '../../db/client';
import {readAiTypeNameMarksTx,strictDisclosureForChatTx} from '../ai-sensitivity';
import {releasedTypeNamesFrom,TURN_DISCLOSURE_CLOSED,type TurnDisclosure} from './disclosure';

/** The turn's disclosure policy, from one transaction; the closed policy when anything fails. */
export async function readTurnDisclosure(ctx:SessionContext,scope:Readonly<{companyId:string}>):Promise<TurnDisclosure>{
 try{
  return await withTenant(ctx,async tx=>{
   const names=await readAiTypeNameMarksTx(tx,ctx.tenantId);
   if(!Array.isArray(names))return TURN_DISCLOSURE_CLOSED;
   const strict=await strictDisclosureForChatTx(tx,scope.companyId);
   if(typeof strict!=='boolean')return TURN_DISCLOSURE_CLOSED;
   return Object.freeze({releasedTypeNames:releasedTypeNamesFrom(names),strict,failed:false});
  });
 }catch{return TURN_DISCLOSURE_CLOSED;}
}
