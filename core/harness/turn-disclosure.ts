/** AI-native S6b part B (spec v33; ADR-0169 addendum of 14 December 2026, amended by the follow-up of 15 December 2026)
 * — the facts one harness turn reads before anything it returns is disclosed (./disclosure.ts TurnDisclosure):
 *  - which type names may be sent: the tenant's leave type, claim type, claim item and pay item names and codes with
 *    their `ai_sensitive` marks (core/ai-sensitivity.ts readAiTypeNameMarksTx), read by name because a tool result
 *    names a type by what the person sees, mostly without its id;
 *  - whether the turn is strict, and whether any company of the tenant is (core/ai-sensitivity.ts readTurnStrictnessTx,
 *    one statement). Strict: the chat's company is strict, or a strict company is one the caller administers by
 *    app.is_admin_for, the predicate that decides whose names an administrator's turn may send (review M15). A parent
 *    company's administrator is strict for a strict subsidiary; an employee's or a manager's grant, which releases no
 *    name, widens nothing. While ANY company of the tenant is strict, the turn releases no type name at all, strict or
 *    not: who is away, a delegated decision and a person's own other employments read records of companies other than
 *    the chat's, and a type's name says the same about a person whichever company they work for. People's names keep
 *    the strict rule.
 *
 * Read budget, per turn: ONE tenant transaction holding at most TWO statements besides the session's own: the strict
 * answer first, then the type names, which are not read at all while a company of the tenant is strict (none would be
 * released). No read per tool call, per record or per company, and no Access lock. Fail closed: any failure, from
 * the connection to a malformed answer, a chat company id that is not well formed (an empty one included) or more type
 * names than a turn reads, makes the turn strict and releases no type name (TURN_DISCLOSURE_CLOSED, `failed` true, so
 * the person is told the settings could not be checked, never that the setting is on). */
import {withTenant,type SessionContext} from '../../db/client';
import {readAiTypeNameMarksTx,readTurnStrictnessTx} from '../ai-sensitivity';
import {releasedTypeNamesFrom,TURN_DISCLOSURE_CLOSED,type TurnDisclosure} from './disclosure';

const NO_TYPE_NAMES:ReadonlySet<string>=Object.freeze(new Set<string>());

/** The turn's disclosure policy, from one transaction; the closed policy when anything fails. */
export async function readTurnDisclosure(ctx:SessionContext,scope:Readonly<{companyId:string}>):Promise<TurnDisclosure>{
 try{
  return await withTenant(ctx,async tx=>{
   // A chat company id that is not well formed is refused here, before any statement.
   const strictness=await readTurnStrictnessTx(tx,scope.companyId);
   if(typeof strictness?.strict!=='boolean'||typeof strictness.anyStrict!=='boolean')return TURN_DISCLOSURE_CLOSED;
   if(strictness.anyStrict)return Object.freeze({releasedTypeNames:NO_TYPE_NAMES,strict:strictness.strict,failed:false});
   const names=await readAiTypeNameMarksTx(tx,ctx.tenantId);
   if(!Array.isArray(names))return TURN_DISCLOSURE_CLOSED;
   return Object.freeze({releasedTypeNames:releasedTypeNamesFrom(names),strict:strictness.strict,failed:false});
  });
 }catch{return TURN_DISCLOSURE_CLOSED;}
}
