/** AI-native rebuild, phase 2 slice P2-4 — the deadlines one company must keep (docs/adr/2026-12-14-ai-native-rebuild.md).
 *
 * What the Compliance team watches: probations that end soon with no decision for that end date, and passports that
 * expire soon. Each item is a date and where it stands. No name, record id or passport detail: the person opens the
 * employee's record in the product to act.
 *
 * Read-only, as the caller, under row-level security. Only an administrator who may view that company's employee records
 * may read it (owner, 21 Dec 2026): the database's app.is_admin(), then the Workforce owner's company check
 * (core/workforce-access.ts assertWorkforceCompanyTx, 'view'), as the other Employees reads use. Probations come from their one owner, core/employment-review.ts
 * probationDecisionFacts, with the probation-ending loop's own rule for "decided" (core/loops/probation-ending.ts).
 * Passports are the recorded expiry on the employee's statutory record. "Today" is the HR date. */
import {and,asc,eq,gt,isNotNull,isNull,lte,or,sql} from 'drizzle-orm';
import {withTenant,type SessionContext} from '../../db/client';
import {company,employeeStatutoryMy,employment} from '../../db/schema';
import {probationDecisionFacts} from '../../core/employment-review';
import {WorkforceAccessError,assertWorkforceCompanyTx} from '../../core/workforce-access';
import {todayInKualaLumpur} from '../../lib/hr-date';
import {addHrDays} from '../../lib/today/audience';

/** How far ahead the team looks. A passport needs time to renew, so it is seen earlier than a probation. */
export const PROBATION_LOOKAHEAD_DAYS=30;
export const PASSPORT_LOOKAHEAD_DAYS=90;
/** At most this many of each are listed, soonest first; `more` says when there are others. */
export const DEADLINES_MAX=100;

export type ProbationStage='none'|'with_manager'|'with_hr';
export type ComplianceDeadlines={
 today:string;
 probations:{endsOn:string;overdue:boolean;stage:ProbationStage}[];
 passports:{expiresOn:string;expired:boolean}[];
 moreProbations:boolean;morePassports:boolean;
};

/** No such company, or the caller is not an administrator who may view its employee records. */
export class ComplianceCompanyRefused extends Error{constructor(){super('You are not an administrator who may view that company\'s employee records.');this.name='ComplianceCompanyRefused';}}

export async function complianceDeadlines(ctx:SessionContext,input:{companyId:string;now?:Date}):Promise<ComplianceDeadlines>{
 const companyId=input.companyId.toLowerCase(),today=todayInKualaLumpur(input.now);
 const passportHorizon=addHrDays(today,PASSPORT_LOOKAHEAD_DAYS),probationHorizon=addHrDays(today,PROBATION_LOOKAHEAD_DAYS);
 const passports=await withTenant(ctx,async tx=>{
  // The company as the caller sees it: a group administrator is an administrator "for" any id, so a company that does not
  // exist must be refused here rather than answered as having no deadlines.
  // Owner decision, 21 Dec 2026 ("Admins who can view"): an administrator (app.is_admin(), the caller's own grants) who may
  // view this company's employee records. The company must exist in the caller's tenant. One check for the one company,
  // by the Workforce owner, never a per-row access function.
  const [found]=await tx.select({id:company.id,admin:sql<boolean>`coalesce(app.is_admin(),false)`}).from(company).where(eq(company.id,companyId)).limit(1);
  if(!found?.admin)throw new ComplianceCompanyRefused();
  try{await assertWorkforceCompanyTx(tx,ctx,companyId,'view');}
  catch(error){if(error instanceof WorkforceAccessError)throw new ComplianceCompanyRefused();throw error;}
  return tx.select({expiresOn:employeeStatutoryMy.passportExpiryDate}).from(employment)
   .innerJoin(employeeStatutoryMy,eq(employeeStatutoryMy.personId,employment.personId))
   .where(and(eq(employment.companyId,companyId),isNotNull(employeeStatutoryMy.passportExpiryDate),lte(employeeStatutoryMy.passportExpiryDate,passportHorizon),
    or(isNull(employment.terminatedOn),gt(employment.terminatedOn,today))))
   .orderBy(asc(employeeStatutoryMy.passportExpiryDate),asc(employment.id)).limit(DEADLINES_MAX+1);
 });
 const probations:ComplianceDeadlines['probations']=[];
 for(const fact of await probationDecisionFacts(ctx,{companyIds:[companyId]})){
  const end=fact.endDate,review=fact.review;
  if(fact.terminated||fact.resigning||!end||end>probationHorizon)continue;
  if(review&&review.decision!==null&&review.endDate===end)continue;
  const current=review&&review.endDate===end&&review.status!=='cancelled'?review.status:null;
  probations.push({endsOn:end,overdue:end<today,stage:current==='pending_hr'?'with_hr':current==='pending_manager'?'with_manager':'none'});
 }
 probations.sort((a,b)=>a.endsOn<b.endsOn?-1:a.endsOn>b.endsOn?1:0);
 return {today,
  probations:probations.slice(0,DEADLINES_MAX),moreProbations:probations.length>DEADLINES_MAX,
  passports:passports.slice(0,DEADLINES_MAX).map(row=>({expiresOn:row.expiresOn as string,expired:(row.expiresOn as string)<today})),
  morePassports:passports.length>DEADLINES_MAX};
}
