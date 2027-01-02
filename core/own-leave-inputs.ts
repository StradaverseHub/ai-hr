/** One employment's own leave inputs, read in ONE statement, for the current-cycle leave calculators.
 *
 * The leave calculators (leaveBalancesTx, the My Leave dashboard, leaveEntitlementBreakdowns and
 * leaveTypeApplySummaries) read their inputs in stages: the catalogue, then the ledger and request aggregates,
 * then the per-cycle windows that depend on dates computed in between. This statement reads every row those stages
 * would aggregate, under the same transaction, snapshot and row-level security, so each staged statement can be
 * answered from it. Each answer below names the statement it replaces and computes exactly its result:
 *   · the same rows (the same predicates and inner/left joins over rows this login may read),
 *   · the same `numeric` text (lib/pg-numeric.ts: exact sums at the widest input scale, `coalesce(..., 0)` as `0`),
 *   · the same order: every statement whose row order reaches a result orders deterministically (by id where it
 *     had no ORDER BY), and its answer here sorts the same way.
 * The calculators keep every line of their arithmetic. They use these answers only for the employment and the
 * transaction this was read for (`answers`); any other request, and any branch not answered here, reads live.
 *
 * Nothing here decides authority. Employee Home has already proved the own subject and principal. My Leave and Request on
 * Behalf (8c6b510b) read in a transaction opened for the signed-in person, whose employment it need not be: there the
 * page has decided whose leave may be asked for. In both, RLS applies to every row as that person, table by table, so this
 * can never return a row the staged statements could not. */
import {Column,is,sql,type SQL,type Table} from 'drizzle-orm';
import type {Tx} from '../db/client';
import {company,employment,employmentLeaveBenefitDate,entitlementEligibilityExclusion,entitlementEligibilityRule,entitlementTemplate,leaveLedger,leaveRequest,leaveSharedGroup,leaveSharedGroupMember,leaveType,person} from '../db/schema';
import {columnRefSql,decodeJsonColumns,decodeJsonRow,jsonColumnsSql,jsonRowSql,projectFields} from '../db/json-row';
import {amongMany,anyUuid,uuidArrayParam} from '../db/sql-arrays';
import {sharedSnapshotValue} from '../db/shared-read';
import {stagedHomeReads} from './calendar-window-inputs';
import type {LeaveBenefitDate} from './leave-benefit-date-row';
import {leaveProrationRulesSql} from './leave-proration-rules';
import {approvedDaysSql,paidWithoutBalanceSql} from './leave-recorded-days';
import type {LeaveProrationRule} from '../lib/leave-proration';
import {payrollLeavingDate} from '../lib/payroll-leaving-date';
import {leaveRecordedPaidWithoutBalance} from '../lib/leave-recorded-days';
import type {EligibilityExplanationInputs,RuleSelect,TakenOutRow,TemplateCatalogueInputs,TemplateResolverInputs,TemplateSelect} from '../packs/leave/service';
import {coalescedNegatedSumText,coalescedSumText,compareNumeric,NUMERIC_ZERO,numericText,parseNumeric,sqlLike,subtractNumeric,
 sumNumeric,type PgNumeric} from '../lib/pg-numeric';
import {A2C_RECALC_REASON_PREFIX,AGED_FORFEIT_REASON,POLICY_RECALC_REASON_PREFIX,PROFILE_RECALC_REASON_PREFIX,
 nextApprovedLeavePresenceSql} from '../packs/leave/service';

/** The employment, person and company columns the calculators' own employment selects read. */
const EMPLOYMENT_COLUMNS=[employment.hiredOn,employment.terminatedOn,employment.gradeId,employment.companyId,employment.confirmationDate,
 employment.finalConfirmationDate,employment.orgDivision,employment.orgBranch,employment.orgRegion,employment.orgLine,employment.orgSection,
 employment.orgTeam,employment.orgBase,employment.employmentCategory,employment.resignationDate,employment.lastWorkingDate,employment.endRecordedAt];
const PERSON_COLUMNS=[person.gender,person.maritalStatus];
const COMPANY_COLUMNS=[company.leaveCycle,company.country];
const LEDGER_COLUMNS=[leaveLedger.id,leaveLedger.employmentId,leaveLedger.leaveTypeId,leaveLedger.entryType,leaveLedger.days,
 leaveLedger.sourceRequestId,leaveLedger.effectiveOn,leaveLedger.reason];
/** countingLeaveBenefitDatesTx's columns (core/leave-benefit-date-row.ts). */
const BENEFIT_DATE_COLUMNS=[employmentLeaveBenefitDate.id,employmentLeaveBenefitDate.employmentId,employmentLeaveBenefitDate.gradeId,
 employmentLeaveBenefitDate.keptGradeId,employmentLeaveBenefitDate.gradeStartedOn,employmentLeaveBenefitDate.benefitOn];
const REQUEST_COLUMNS=[leaveRequest.id,leaveRequest.employmentId,leaveRequest.leaveTypeId,leaveRequest.status,leaveRequest.startDate,
 leaveRequest.endDate,leaveRequest.days,leaveRequest.unpaidDays,leaveRequest.durationType];

export type OwnLeaveLedgerRow={id:string;employmentId:string;leaveTypeId:string;entryType:(typeof leaveLedger.$inferSelect)['entryType'];
 days:string;sourceRequestId:string|null;effectiveOn:string;reason:string|null};
export type OwnLeaveRequestRow={id:string;employmentId:string;leaveTypeId:string;status:(typeof leaveRequest.$inferSelect)['status'];
 startDate:string;endDate:string;days:string;unpaidDays:string|null;durationType:string;
 /** d5444f97 — the approved days of a paid No Balance request, which no balance paid for; null for every other one. */
 approvedWithoutBalance:string|null};
type LeaveTypeRow=typeof leaveType.$inferSelect;
type Raw={types:Record<string,unknown>[];prorationRules:Record<string,LeaveProrationRule[]>;employment:Record<string,unknown>|null;person:Record<string,unknown>|null;
 company:Record<string,unknown>|null;ledger:Record<string,unknown>[];requests:Record<string,unknown>[];
 groupMembers:{leaveTypeId:string;placement:string}[];templates:Record<string,unknown>[];rules:Record<string,unknown>[];
 takenOutOf:{ruleId:string;validFrom:string}[];benefitDates:Record<string,unknown>[];nextApproved:{requestId:string;date:string;duration:'full_day'|'part_day'}|null};
/** The part that is the same for every employee, and the part that is decoded before an employee's answers are built. */
type RawCatalogue=Pick<Raw,'types'|'prorationRules'|'groupMembers'|'templates'|'rules'>;
type RawRows=Pick<Raw,'types'|'templates'|'rules'|'ledger'|'requests'>;
type OwnRows={catalogue:LeaveCatalogueInputs;ledger:readonly OwnLeaveLedgerRow[];requests:readonly OwnLeaveRequestRow[];
 /** Only for rows read for one day (readManyOwnLeaveInputsTx): none is later, and a debit's request can be of a leave type that was not read. */
 dated?:{through:string;filedElsewhere:ReadonlyMap<string,string>}};

const a=(alias:string,column:Column)=>columnRefSql(alias,column);
const dec=(text:string)=>parseNumeric(text);
/** PostgreSQL's uuid order: unsigned bytes, which is the order of their lowercase hex text. */
const byText=(x:string,y:string)=>x<y?-1:x>y?1:0;
const sumText=(rows:readonly {days:string}[])=>coalescedSumText(rows.map(row=>dec(row.days)));
const negatedSumText=(rows:readonly {days:string}[])=>coalescedNegatedSumText(rows.map(row=>dec(row.days)));
/** Insertion-ordered grouping; callers order the groups the way their statement orders them. */
function groupBy<T>(rows:readonly T[],key:(row:T)=>string){
 const groups=new Map<string,T[]>();
 for(const row of rows){const k=key(row),group=groups.get(k);if(group)group.push(row);else groups.set(k,[row]);}
 return groups;
}

/** One selected row: its plain columns from the bundled rows, and what the statement works out beside them from `answers`, under the
 *  name it selects it as. Anything else fails, as a column that was not loaded does. */
function selectedRow(fields:Record<string,Column|SQL>,sources:Parameters<typeof projectFields>[1],answers:Record<string,unknown>){
 const columns:Record<string,Column>={},worked:Record<string,unknown>={};
 for(const [name,field] of Object.entries(fields)){
  if(is(field,Column))columns[name]=field;
  else if(name in answers)worked[name]=answers[name];
  else throw new Error(`Bundled ${name} was not loaded.`);
 }
 const row=projectFields(columns,sources);
 return row&&{...row,...worked};
}

/** What is the same for every employee: every leave type, entitlement table version and eligibility rule this login may read, the rules in
 *  (created_at, id) order, and the answers of buildTemplateEntitlementResolver's statements that ask for nobody in particular. */
export class LeaveCatalogueInputs implements TemplateCatalogueInputs{
 protected readonly typeById:ReadonlyMap<string,LeaveTypeRow>;
 constructor(readonly types:LeaveTypeRow[],protected readonly templates:TemplateSelect[],protected readonly rules:RuleSelect[],
  typeById:ReadonlyMap<string,LeaveTypeRow>=new Map(types.map(type=>[type.id,type]))){this.typeById=typeById;}
 /** The same rows for another object of this class, without working anything out again. */
 parts(){return [this.types,this.templates,this.rules,this.typeById] as const;}
 /** These leave types alone, with their tables. A rule without one of those tables is no answer to anything asked here. */
 only(ids:ReadonlySet<string>){
  return new LeaveCatalogueInputs(this.types.filter(type=>ids.has(type.id)),this.templates.filter(row=>ids.has(row.leaveTypeId)),this.rules);
 }
 /** buildTemplateEntitlementResolver's first read: is any entitlement table version in force on `asOf`? */
 templatesInForce(asOf:string,leaveTypeIds:readonly string[]){return this.templatesAt(asOf,leaveTypeIds).length>0;}
 /** activeTemplatesAt: `select * from entitlement_template where leave_type_id in (…) and valid_from <= asOf and
  *  (valid_to is null or valid_to > asOf)`. Unordered there; its lineage map does not depend on the order. */
 templatesAt(asOf:string,leaveTypeIds:readonly string[]):TemplateSelect[]{
  const ids=new Set(leaveTypeIds);
  return this.templates.filter(row=>ids.has(row.leaveTypeId)&&row.validFrom<=asOf&&(row.validTo===null||row.validTo>asOf)).map(row=>structuredClone(row));
 }
 /** leaveTypeIdsWithEligibilityRulesAt: the distinct leave types of every table version (any date) whose lineage a rule
  *  in force on `asOf` names, among `leaveTypeIds`. */
 leaveTypeIdsWithRulesAt(asOf:string,leaveTypeIds:readonly string[]):Set<string>{
  const ids=new Set(leaveTypeIds),lineages=new Set(this.rulesAt(asOf).map(rule=>rule.templateLineageId));
  return new Set(this.templates.filter(row=>ids.has(row.leaveTypeId)&&lineages.has(row.lineageId)).map(row=>row.leaveTypeId));
 }
 /** The resolver's default-table select: `select id, default_entitlement_template_lineage_id from leave_type where id in (…)`. */
 defaultLineages(leaveTypeIds:readonly string[]){
  const ids=new Set(leaveTypeIds);
  return this.types.filter(type=>ids.has(type.id)).map(type=>({id:type.id,lineageId:type.defaultEntitlementTemplateLineageId,entitlementType:type.entitlementType}));
 }
 /** The rules in force on `asOf`, `order by created_at, id`: the statement's order is the rows' order here. */
 rulesAt(asOf:string):RuleSelect[]{
  return this.rules.filter(rule=>rule.validFrom<=asOf&&(rule.validTo===null||rule.validTo>asOf)).map(rule=>structuredClone(rule));
 }
}
const decodedCatalogue=(raw:Pick<Raw,'types'|'templates'|'rules'>)=>new LeaveCatalogueInputs(raw.types.map(row=>decodeJsonRow(leaveType,row)),
 raw.templates.map(row=>decodeJsonRow(entitlementTemplate,row)),raw.rules.map(row=>decodeJsonRow(entitlementEligibilityRule,row)));
/** One employee's rows, as the single statement below brought them. */
const decodedRows=(raw:RawRows):OwnRows=>({catalogue:decodedCatalogue(raw),ledger:raw.ledger.map(row=>decodeJsonColumns(LEDGER_COLUMNS,row) as OwnLeaveLedgerRow),
 requests:raw.requests.map(row=>({...decodeJsonColumns(REQUEST_COLUMNS,row),approvedWithoutBalance:(row.approvedWithoutBalance as string|null|undefined)??null}) as OwnLeaveRequestRow)});

/** A part of the leave taken: the leave type applied for, and the one whose balance it was deducted from (null: no balance was used). */
export type DaysTaken={filedTypeId:string;balanceTypeId:string|null;on:string;days:number};
/** The approved days of a request that no balance paid for, as text; null when it has none. */
const daysOutsideBalance=(row:OwnLeaveRequestRow)=>row.approvedWithoutBalance??row.unpaidDays;

export class OwnLeaveInputs extends LeaveCatalogueInputs implements TemplateResolverInputs,EligibilityExplanationInputs{
 readonly ledger:readonly OwnLeaveLedgerRow[];
 readonly requests:readonly OwnLeaveRequestRow[];
 readonly nextApproved:Raw['nextApproved'];
 private readonly requestById:ReadonlyMap<string,OwnLeaveRequestRow>;
 private readonly dated:OwnRows['dated'];
 private readonly sources:Map<Table,Record<string,unknown>|null>;
 constructor(private readonly tx:Tx,readonly employmentId:string,private readonly raw:Omit<Raw,keyof RawRows>,rows:OwnRows){
  super(...rows.catalogue.parts());
  this.ledger=rows.ledger;
  this.requests=rows.requests;
  // jsonb orders object keys by length; the statement's own row is (requestId, date, duration).
  const next=raw.nextApproved;
  this.nextApproved=next?{requestId:next.requestId,date:next.date,duration:next.duration}:null;
  this.requestById=new Map(this.requests.map(request=>[request.id,request]));
  this.dated=rows.dated;
  const decoded=(columns:Column[],row:Record<string,unknown>|null)=>row?decodeJsonColumns(columns,row):null;
  this.sources=new Map<Table,Record<string,unknown>|null>([[employment,decoded(EMPLOYMENT_COLUMNS,raw.employment)],
   [person,decoded(PERSON_COLUMNS,raw.person)],[company,decoded(COMPANY_COLUMNS,raw.company)]]);
 }
 /** Only the transaction and employment these inputs were read for. */
 answers(tx:Tx,employmentId:string):boolean{return tx===this.tx&&employmentId===this.employmentId;}
 /** Inputs read for one day answer for that day and earlier ones, and for nothing that has no day. */
 private covers(asOf?:string){if(this.dated&&(asOf===undefined||asOf>this.dated.through))throw new Error('These leave inputs were read for one day.');}
 private ownLedger(asOf?:string){this.covers(asOf);return this.ledger.filter(row=>row.employmentId===this.employmentId&&(asOf===undefined||row.effectiveOn<=asOf));}
 private ownRequests(status:OwnLeaveRequestRow['status'],startOnOrBefore?:string){
  this.covers(startOnOrBefore);
  return this.requests.filter(row=>row.employmentId===this.employmentId&&row.status===status&&(startOnOrBefore===undefined||row.startDate<=startOnOrBefore));
 }

 /** `select <fields> from employment [inner join person] [inner join company] where employment.id = $1 limit 1`. */
 employmentRows<R>(fields:Record<string,Column|SQL>):R[]{
  // 80f9d462 — `leaveEmploymentEndColumns`: payroll's last day, by the same rule over the same three dates.
  const own=this.sources.get(employment) as Parameters<typeof payrollLeavingDate>[0]|null|undefined;
  const row=selectedRow(fields,this.sources,{employmentEnd:own?payrollLeavingDate(own):null});
  return (row?[row]:[]) as R[];
 }
 /** `select <fields> from leave_type [where …] [order by id]`: heap order unless the statement orders by id. */
 typeRows<R>(fields:Record<string,Column|SQL>,where:(type:LeaveTypeRow)=>boolean=()=>true,orderById=false):R[]{
  const types=this.types.filter(where);
  if(orderById)types.sort((x,y)=>byText(x.id,y.id));
  return types.map(type=>selectedRow(fields,new Map([[leaveType,type]]),{prorationRules:this.raw.prorationRules[type.id]??[]})) as R[];
 }
 /** leaveBalancesTx: `select member.leave_type_id, group.ess_placement from leave_shared_group_member join leave_shared_group`. */
 sharedGroupMembers(){return this.raw.groupMembers.map(row=>({leaveTypeId:row.leaveTypeId,placement:row.placement}));}

 /** The leave type applied for, for a ledger row with an application behind it; the ledger's own for any other. */
 private filedTypeOf(row:OwnLeaveLedgerRow):string{
  return (row.sourceRequestId?(this.requestById.get(row.sourceRequestId)?.leaveTypeId??this.dated?.filedElsewhere.get(row.sourceRequestId)):undefined)??row.leaveTypeId;
 }
 /** leaveBalancesTx `rows`: per visible leave type, accrual + in-lieu, negated debits and the signed balance. */
 ledgerTotalsByType(asOf?:string){
  const rows=this.ownLedger(asOf).filter(row=>this.typeById.has(row.leaveTypeId));
  return [...groupBy(rows,row=>row.leaveTypeId)].sort(([x],[y])=>byText(x,y)).map(([id,group])=>({leaveTypeId:id,leaveType:this.typeById.get(id)!.name,
   accrued:sumText(group.filter(row=>row.entryType==='accrual'||row.entryType==='in_lieu_accrual')),
   taken:negatedSumText(group.filter(row=>row.entryType==='debit')),balance:sumText(group)}));
 }
 /** leaveBalancesTx `pend`: pending request days per visible leave type, starting on or before `asOf` when given. */
 pendingDaysByType(asOf?:string){
  const rows=this.ownRequests('pending',asOf).filter(row=>this.typeById.has(row.leaveTypeId));
  return [...groupBy(rows,row=>row.leaveTypeId)].sort(([x],[y])=>byText(x,y)).map(([id,group])=>({leaveTypeId:id,leaveType:this.typeById.get(id)!.name,pending:sumText(group)}));
 }
 /** leaveBalancesTx `takenFiled`: negated debits per coalesce(filed request's type, ledger type). */
 debitsByFiledType(asOf?:string){
  return [...groupBy(this.ownLedger(asOf),row=>this.filedTypeOf(row))].map(([filedTypeId,group])=>({filedTypeId,taken:negatedSumText(group.filter(row=>row.entryType==='debit'))}));
 }
 /** leaveBalancesTx `unpaidFiled`: the approved days no balance paid for (daysOutsideBalanceSql), per filed type. */
 unpaidDaysByType(asOf?:string){
  return [...groupBy(this.ownRequests('approved',asOf),row=>row.leaveTypeId)].map(([leaveTypeId,group])=>({leaveTypeId,
   unpaid:coalescedSumText(group.flatMap(row=>{const days=daysOutsideBalance(row);return days==null?[]:[dec(days)];}))}));
 }
 /** The leave taken by `asOf`, each part with its date: the very rows that debitsByFiledType and unpaidDaysByType add up, so a reader that
  *  counts one leave year of them (app/leave/balance-rows/rows.ts) counts the same days. */
 daysTaken(asOf:string):DaysTaken[]{
  return [...this.ownLedger(asOf).filter(row=>row.entryType==='debit')
    .map(row=>({filedTypeId:this.filedTypeOf(row),balanceTypeId:row.leaveTypeId,on:row.effectiveOn,days:-Number(row.days)})),
   ...this.ownRequests('approved',asOf).map(row=>({filedTypeId:row.leaveTypeId,balanceTypeId:null,on:row.startDate,days:Number(daysOutsideBalance(row)??0)})),
  ].filter(part=>part.days!==0);
 }
 /** earnedRecalcDaysBy: policy, profile and Anniversary-to-Calendar recalculation rows. */
 recalculationRows(asOf?:string){
  return this.ownLedger(asOf).filter(row=>sqlLike(row.reason,`${POLICY_RECALC_REASON_PREFIX}:%`)||sqlLike(row.reason,`${PROFILE_RECALC_REASON_PREFIX}:%`)
   ||sqlLike(row.reason,`${A2C_RECALC_REASON_PREFIX}:%`)).map(({employmentId,leaveTypeId,entryType,days,effectiveOn,reason})=>
   ({employmentId,leaveTypeId,entryType,days,effectiveOn,reason}));
 }

 /** explainEntitlementEligibility: `select * from entitlement_template where leave_type_id = $1`, any date. */
 templateVersions(leaveTypeId:string):TemplateSelect[]{
  return this.templates.filter(row=>row.leaveTypeId===leaveTypeId).map(row=>structuredClone(row));
 }
 /** explainEntitlementEligibility: every version of these table lineages' rules, `order by created_at, id`. */
 ruleVersions(templateLineageIds:readonly string[]):RuleSelect[]{
  const lineages=new Set(templateLineageIds);
  return this.rules.filter(rule=>lineages.has(rule.templateLineageId)).map(rule=>structuredClone(rule));
 }
 /** takenOutIn (core/entitlement-rule-people.ts): the rule versions HR took this employment out of by `asOf`. */
 takenOut(employmentIds:readonly string[],asOf:string):TakenOutRow[]{
  this.covers();
  if(!employmentIds.includes(this.employmentId))return [];
  return this.raw.takenOutOf.filter(row=>row.validFrom<=asOf).map(({ruleId})=>({ruleId,employmentId:this.employmentId}));
 }
 /** countingLeaveBenefitDatesTx: the live leave benefit date of this employment while its Job Grade is the date's own and an
  *  earlier grade's tables are kept for it (7ee0135e revision 3, 52307561), so My Leave and HR's screens work the leave out from
  *  the same row. */
 countingBenefitDates(employmentIds:readonly string[]):LeaveBenefitDate[]{
  this.covers();
  return employmentIds.includes(this.employmentId)?this.raw.benefitDates.map(row=>decodeJsonColumns(BENEFIT_DATE_COLUMNS,row) as LeaveBenefitDate):[];
 }
 /** leaveEntitlementBreakdownTx `agg`: one type's ledger to `asOf`, split at the cycle start. */
 breakdownTotals(leaveTypeId:string,asOf:string,cycleStart:string){
  const rows=this.ownLedger(asOf).filter(row=>row.leaveTypeId===leaveTypeId),inCycle=rows.filter(row=>row.effectiveOn>=cycleStart);
  return {
   otherAdjustments:sumText(inCycle.filter(row=>row.entryType==='adjustment'&&(compareNumeric(dec(row.days),NUMERIC_ZERO)>0
    ||sqlLike(row.reason,`${POLICY_RECALC_REASON_PREFIX}:%`)))),
   agedForfeited:negatedSumText(inCycle.filter(row=>row.entryType==='adjustment'&&row.reason===AGED_FORFEIT_REASON)),
   balance:sumText(rows),priorBalance:sumText(rows.filter(row=>row.effectiveOn<cycleStart)),
  };
 }
 /** leaveEntitlementBreakdownTx `debitAgg`: negated debits of one type in [from, to]. */
 breakdownDebits(leaveTypeId:string,from:string,to:string){
  return {taken:negatedSumText(this.ownLedger(to).filter(row=>row.leaveTypeId===leaveTypeId&&row.entryType==='debit'&&row.effectiveOn>=from))};
 }
 /** leaveEntitlementBreakdownTx `pendingRows`: `order by start_date, id`. */
 breakdownPending(leaveTypeId:string,asOf:string){
  return this.ownRequests('pending',asOf).filter(row=>row.leaveTypeId===leaveTypeId)
   .sort((x,y)=>x.startDate<y.startDate?-1:x.startDate>y.startDate?1:x.id<y.id?-1:x.id>y.id?1:0)
   .map(({startDate,endDate,days})=>({startDate,endDate,days}));
 }
 /** leaveEntitlementBreakdownTx `rows`: one type's ledger in [from, to], `order by effective_on, id`. */
 breakdownLedger(leaveTypeId:string,from:string,to:string){
  return this.ownLedger(to).filter(row=>row.leaveTypeId===leaveTypeId&&row.effectiveOn>=from)
   .sort((x,y)=>byText(x.effectiveOn,y.effectiveOn)||byText(x.id,y.id))
   .map(({id,effectiveOn,entryType,days,sourceRequestId,reason})=>({id,effectiveOn,entryType,days,sourceRequestId,reason}));
 }

 /** leaveTypeApplySummaries `balanceRows`: `coalesce(sum(days), 0)` per source type. */
 ledgerBalanceBySourceType(sources:readonly string[]){
  const wanted=new Set(sources);
  return [...groupBy(this.ownLedger().filter(row=>wanted.has(row.leaveTypeId)),row=>row.leaveTypeId)].map(([typeId,group])=>({typeId,bal:sumText(group)}));
 }
 /** leaveTypeApplySummaries `takenRows`: negated debits per source type. */
 ledgerTakenBySourceType(sources:readonly string[]){
  const wanted=new Set(sources);
  return [...groupBy(this.ownLedger().filter(row=>wanted.has(row.leaveTypeId)),row=>row.leaveTypeId)]
   .map(([typeId,group])=>({typeId,taken:negatedSumText(group.filter(row=>row.entryType==='debit'))}));
 }
 /** leaveTypeApplySummaries `pendingRows`: pending days held back from a balance (daysFromBalanceSql) over each source's spender pairs. */
 pendingBySource(pairSource:readonly string[],pairType:readonly string[]){
  const pending=this.ownRequests('pending'),out=new Map<string,PgNumeric[]>();
  pairSource.forEach((source,index)=>{
   for(const row of pending)if(row.leaveTypeId===pairType[index]){
    const value=leaveRecordedPaidWithoutBalance(row.unpaidDays)?NUMERIC_ZERO:subtractNumeric(dec(row.days),row.unpaidDays==null?NUMERIC_ZERO:dec(row.unpaidDays));
    const values=out.get(source);if(values)values.push(value);else out.set(source,[value]);
   }
  });
  return [...out].map(([src,values])=>({src,pending:numericText(sumNumeric(values)!)}));
 }

 /** offeredLeaveYears: `select distinct leave_type_id, effective_on … where leave_type_id in (…) and effective_on < before`. */
 ledgerDatesBefore(leaveTypeIds:readonly string[],before:string){
  const wanted=new Set(leaveTypeIds),rows=this.ownLedger().filter(row=>wanted.has(row.leaveTypeId)&&row.effectiveOn<before);
  return [...new Map(rows.map(row=>[row.leaveTypeId+'|'+row.effectiveOn,{typeId:row.leaveTypeId,d:row.effectiveOn}])).values()];
 }
 /** ledgerAfterCycles: each type's rows dated after its own date, summed as granted, other and debits, and the last date. */
 ledgerAfterByType(after:ReadonlyMap<string,string>){
  const rows=this.ownLedger().filter(row=>{const date=after.get(row.leaveTypeId);return date!==undefined&&row.effectiveOn>date;});
  return [...groupBy(rows,row=>row.leaveTypeId)].map(([leaveTypeId,group])=>{
   const given=group.filter(row=>row.entryType!=='debit'),sign=(row:OwnLeaveLedgerRow)=>compareNumeric(dec(row.days),NUMERIC_ZERO);
   return {leaveTypeId,granted:sumText(given.filter(row=>sign(row)>0)),other:sumText(given.filter(row=>sign(row)<0)),
    debits:sumText(group.filter(row=>row.entryType==='debit')),last:group.reduce((last,row)=>row.effectiveOn>last?row.effectiveOn:last,'')};
  });
 }
}

/** The single statement. Every subselect is the owner's own predicate; RLS applies to each table it reads. */
export async function readOwnLeaveInputsTx(tx:Tx,employmentId:string,today:string):Promise<OwnLeaveInputs>{
 const raw=await readRawOwnLeaveInputsTx(tx,employmentId,today);
 return new OwnLeaveInputs(tx,employmentId,raw,decodedRows(raw));
}
/** One response's own leave inputs, shared by its cards (Employee Home) or by the figures of My Leave and Request on
 *  Behalf: inside a shared read carrier (db/shared-read.ts) the statement is read once per employment and date and each
 *  reader receives its own copy, so all of them answer from the same rows of the same snapshot. Outside a carrier (any other request), and under
 *  `withStagedHomeReads`, every call reads its own. */
export async function sharedOwnLeaveInputsTx(tx:Tx,employmentId:string,today:string):Promise<OwnLeaveInputs>{
 if(stagedHomeReads())return readOwnLeaveInputsTx(tx,employmentId,today);
 const raw=await sharedSnapshotValue(tx,'ownLeaveInputs|'+employmentId+'|'+today,()=>readRawOwnLeaveInputsTx(tx,employmentId,today));
 const copy=structuredClone(raw);
 return new OwnLeaveInputs(tx,employmentId,copy,decodedRows(copy));
}
/** Only on a request that recorded 0 unpaid days, so no other row costs a read of its dates. A number as text, like the columns. */
const approvedWithoutBalanceJson=sql`case when ${paidWithoutBalanceSql(a('r',leaveRequest.unpaidDays))}
  then jsonb_build_object('approvedWithoutBalance',(${approvedDaysSql(a('r',leaveRequest.id),a('r',leaveRequest.days))})::text) else '{}'::jsonb end`;
/** The pairs of `jsonb_build_object` that are the same for every employee (RawCatalogue). */
const catalogueSql=()=>sql`'types',(select coalesce(jsonb_agg(${jsonRowSql(leaveType,'t')} order by t.ctid),'[]'::jsonb) from ${leaveType} t),
  'prorationRules',(select coalesce(jsonb_object_agg(${leaveType.id},${leaveProrationRulesSql}),'{}'::jsonb) from ${leaveType}),
  'groupMembers',(select coalesce(jsonb_agg(jsonb_build_object('leaveTypeId',${a('m',leaveSharedGroupMember.leaveTypeId)},
   'placement',${a('g',leaveSharedGroup.essPlacement)}) order by m.ctid),'[]'::jsonb)
   from ${leaveSharedGroupMember} m join ${leaveSharedGroup} g on ${a('g',leaveSharedGroup.id)}=${a('m',leaveSharedGroupMember.groupId)}),
  'templates',(select coalesce(jsonb_agg(${jsonRowSql(entitlementTemplate,'x')} order by x.ctid),'[]'::jsonb) from ${entitlementTemplate} x),
  'rules',(select coalesce(jsonb_agg(${jsonRowSql(entitlementEligibilityRule,'y')} order by ${a('y',entitlementEligibilityRule.createdAt)},${a('y',entitlementEligibilityRule.id)}),'[]'::jsonb)
   from ${entitlementEligibilityRule} y)`;
async function readRawOwnLeaveInputsTx(tx:Tx,employmentId:string,today:string):Promise<Raw>{
 const id=sql`${employmentId}::uuid`;
 const [row]=await tx.execute<{inputs:Raw}>(sql`select jsonb_build_object(
  ${catalogueSql()},
  'employment',(select ${jsonColumnsSql('e',EMPLOYMENT_COLUMNS)} from ${employment} e where ${a('e',employment.id)}=${id}),
  'person',(select ${jsonColumnsSql('p',PERSON_COLUMNS)} from ${employment} e join ${person} p on ${a('p',person.id)}=${a('e',employment.personId)}
   where ${a('e',employment.id)}=${id}),
  'company',(select ${jsonColumnsSql('c',COMPANY_COLUMNS)} from ${employment} e join ${company} c on ${a('c',company.id)}=${a('e',employment.companyId)}
   where ${a('e',employment.id)}=${id}),
  'ledger',(select coalesce(jsonb_agg(${jsonColumnsSql('l',LEDGER_COLUMNS)} order by ${a('l',leaveLedger.effectiveOn)},l.ctid),'[]'::jsonb)
   from ${leaveLedger} l where ${a('l',leaveLedger.employmentId)}=${id}),
  'requests',(select coalesce(jsonb_agg(${jsonColumnsSql('r',REQUEST_COLUMNS)}||${approvedWithoutBalanceJson} order by r.ctid),'[]'::jsonb) from ${leaveRequest} r
   where ${a('r',leaveRequest.employmentId)}=${id} or ${a('r',leaveRequest.id)} in (select ${a('s',leaveLedger.sourceRequestId)} from ${leaveLedger} s
    where ${a('s',leaveLedger.employmentId)}=${id} and ${a('s',leaveLedger.sourceRequestId)} is not null)),
  'takenOutOf',(select coalesce(jsonb_agg(jsonb_build_object('ruleId',${a('o',entitlementEligibilityExclusion.ruleId)},
   'validFrom',${a('o',entitlementEligibilityExclusion.validFrom)})),'[]'::jsonb) from ${entitlementEligibilityExclusion} o
   where ${a('o',entitlementEligibilityExclusion.employmentId)}=${id}),
  'benefitDates',(select coalesce(jsonb_agg(${jsonColumnsSql('b',BENEFIT_DATE_COLUMNS)}),'[]'::jsonb) from ${employmentLeaveBenefitDate} b
   join ${employment} e on ${a('e',employment.id)}=${a('b',employmentLeaveBenefitDate.employmentId)} and ${a('e',employment.tenantId)}=${a('b',employmentLeaveBenefitDate.tenantId)}
    and ${a('e',employment.gradeId)}=${a('b',employmentLeaveBenefitDate.gradeId)}
   where ${a('b',employmentLeaveBenefitDate.employmentId)}=${id} and ${a('b',employmentLeaveBenefitDate.endedAt)} is null
    and ${a('b',employmentLeaveBenefitDate.keptGradeId)} is not null),
  'nextApproved',(select jsonb_build_object('requestId',q."requestId",'date',q.date,'duration',q.duration)
   from (${nextApprovedLeavePresenceSql(employmentId,today)}) q)
 ) as inputs`);
 if(!row?.inputs)throw new Error('Own leave inputs are unavailable.');
 return row.inputs;
}

/** 0c66303a — THE SAME INPUTS OF MANY EMPLOYEES AS AT ONE DAY, for the file of leave balances (Leave Management › Export Balances, up to
 *  10,000 rows). `of` answers leaveBalancesTx and leaveEntitlementBreakdownTx for one of them, exactly as the single statement above would
 *  for the leave types asked; `catalogue` is what buildTemplateEntitlementResolver takes for all of them at once. */
export type ManyOwnLeaveInputs={through:string;catalogue:LeaveCatalogueInputs;of(employmentId:string):OwnLeaveInputs};

/** The leave types, and every one they share a balance with by the links as they are set now. */
function withSharers(types:readonly LeaveTypeRow[],leaveTypeIds:readonly string[]):Set<string>{
 const out=new Set(leaveTypeIds);
 for(let size=-1;size!==out.size;){
  size=out.size;
  for(const {id,balanceSourceTypeId:source} of types)if(source!==null&&(out.has(id)||out.has(source)))out.add(id).add(source);
 }
 return out;
}

/** The number of statements does not grow with the employees: the catalogue, the employees, their requests and their ledger rows of the leave
 *  types asked (and of the ones sharing a balance with them), and two reads for what a changed link leaves behind: a debit of one of these
 *  requests on another leave type's ledger, and the leave type of a request behind a debit on one of these ledgers. */
export async function readManyOwnLeaveInputsTx(tx:Tx,p:{employmentIds:readonly string[];leaveTypeIds:readonly string[];asOf:string}):Promise<ManyOwnLeaveInputs>{
 const [shared]=await tx.execute<{inputs:RawCatalogue}>(sql`select jsonb_build_object(${catalogueSql()}) as inputs`);
 if(!shared?.inputs)throw new Error('Own leave inputs are unavailable.');
 const {prorationRules,groupMembers}=shared.inputs,every=decodedCatalogue(shared.inputs);
 const sharing=withSharers(every.types,p.leaveTypeIds),catalogue=every.only(sharing),typeIds=uuidArrayParam([...sharing]);
 const people=await tx.execute<Pick<Raw,'employment'|'person'|'company'>&{employmentId:string}>(sql`select ${a('e',employment.id)} as "employmentId",
   ${jsonColumnsSql('e',EMPLOYMENT_COLUMNS)} as employment,
   case when ${a('p',person.id)} is not null then ${jsonColumnsSql('p',PERSON_COLUMNS)} end as person,
   case when ${a('c',company.id)} is not null then ${jsonColumnsSql('c',COMPANY_COLUMNS)} end as company
  from ${employment} e left join ${person} p on ${a('p',person.id)}=${a('e',employment.personId)}
   left join ${company} c on ${a('c',company.id)}=${a('e',employment.companyId)}
  where ${anyUuid(a('e',employment.id),p.employmentIds)}`);
 const requests=await tx.execute<OwnLeaveRequestRow>(sql`select ${a('r',leaveRequest.id)},${a('r',leaveRequest.employmentId)} as "employmentId",
   ${a('r',leaveRequest.leaveTypeId)} as "leaveTypeId",${a('r',leaveRequest.status)},${a('r',leaveRequest.startDate)}::text as "startDate",
   ${a('r',leaveRequest.endDate)}::text as "endDate",${a('r',leaveRequest.days)}::text as days,${a('r',leaveRequest.unpaidDays)}::text as "unpaidDays",
   ${a('r',leaveRequest.durationType)} as "durationType",case when ${paidWithoutBalanceSql(a('r',leaveRequest.unpaidDays))}
    then (${approvedDaysSql(a('r',leaveRequest.id),a('r',leaveRequest.days))})::text end as "approvedWithoutBalance"
  from ${leaveRequest} r where ${anyUuid(a('r',leaveRequest.employmentId),p.employmentIds)} and ${a('r',leaveRequest.leaveTypeId)}=any(${typeIds})
   and ${a('r',leaveRequest.startDate)}<=${p.asOf}::date order by r.ctid`);
 const ledgerOf=(employmentIds:readonly string[],which:SQL)=>tx.execute<OwnLeaveLedgerRow>(sql`select ${a('l',leaveLedger.id)},
   ${a('l',leaveLedger.employmentId)} as "employmentId",${a('l',leaveLedger.leaveTypeId)} as "leaveTypeId",${a('l',leaveLedger.entryType)} as "entryType",
   ${a('l',leaveLedger.days)}::text as days,${a('l',leaveLedger.sourceRequestId)} as "sourceRequestId",${a('l',leaveLedger.effectiveOn)}::text as "effectiveOn",
   ${a('l',leaveLedger.reason)}
  from ${leaveLedger} l where ${amongMany(a('l',leaveLedger.employmentId),employmentIds)} and ${which}
   and ${a('l',leaveLedger.effectiveOn)}<=${p.asOf}::date order by ${a('l',leaveLedger.effectiveOn)},l.ctid`);
 const here=await ledgerOf(p.employmentIds,sql`${a('l',leaveLedger.leaveTypeId)}=any(${typeIds})`);
 const sources=new Set(here.flatMap(row=>row.sourceRequestId??[])),filed=new Set(requests.map(request=>request.id));
 const undebited=requests.filter(request=>!sources.has(request.id)),unread=[...sources].filter(id=>!filed.has(id));
 const elsewhere=undebited.length?await ledgerOf([...new Set(undebited.map(request=>request.employmentId))],
  sql`${anyUuid(a('l',leaveLedger.sourceRequestId),undebited.map(request=>request.id))} and not (${a('l',leaveLedger.leaveTypeId)}=any(${typeIds}))`):[];
 const others=unread.length?await tx.select({id:leaveRequest.id,leaveTypeId:leaveRequest.leaveTypeId}).from(leaveRequest).where(anyUuid(leaveRequest.id,unread)):[];
 const who=new Map([...people].map(row=>[row.employmentId,row] as const)),dated={through:p.asOf,filedElsewhere:new Map(others.map(row=>[row.id,row.leaveTypeId]))};
 const ledgers=groupBy([...here,...elsewhere],row=>row.employmentId),filedBy=groupBy([...requests],row=>row.employmentId);
 // Who was taken out of a rule, and the leave benefit dates, are not read here, and asking one of these objects for them fails (`covers`).
 // `nextApproved` is a plain property that only Employee Home reads (core/employee-home-summary.ts), never a balance: it is empty here.
 return {through:p.asOf,catalogue,of:employmentId=>{
  const {employment=null,person=null,company=null}=who.get(employmentId)??{};
  return new OwnLeaveInputs(tx,employmentId,{prorationRules,groupMembers,employment,person,company,takenOutOf:[],benefitDates:[],nextApproved:null},
   {catalogue,ledger:ledgers.get(employmentId)??[],requests:filedBy.get(employmentId)??[],dated});
 }};
}
