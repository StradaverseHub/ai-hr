export const TAX_BASIS_PREVIEW_CHUNK_SIZE=20;

/** Serializable contract for explicit historical income-tax basis corrections. */
export type TaxBasisSelection={companyId:string;year:number;upToMonth:number;employmentIds:string[]|null};
export type TaxBasisItem={code:string;name:string;amount:number;previousTreatment:string|null;latestTreatment:string;taxable:number;exempt:number};
export type TaxBasisMonth={payslipId:string;period:string;sourceHash:string;payrollInputsChanged?:boolean;beforeTaxable:number|null;difference:number|null;taxable:number;beforeExempt:number|null;exempt:number;ytdTaxable:number;ytdExempt:number;
 /** Board d9ded29c — the taxable BIK/VOLA this record owns, already inside `taxable` / `beforeTaxable` / `ytdTaxable`
  * (display split only; never a second addition). Absent on previews saved before the split existed. */
 benefits?:number;beforeBenefits?:number|null;ytdBenefits?:number;items:TaxBasisItem[];basis:TaxBasisValue;
 /** Board 2431c098 — how the month's figures were obtained. Absent: recalculated from its Pay Item lines (every month
  * of a preview saved before this existed). zero_month: no Pay Item lines and nothing paid (saved gross and other
  * deductions 0.00), recalculated as zero. kept_as_processed: no Pay Item lines but money paid, so the month keeps its saved
  * basis unchanged (`basis`, from `keptSource`) and no correction is written for it. */
 provenance?:TaxBasisMonthProvenance;keptSource?:TaxBasisKeptSource};
/** Board 2431c098 — see TaxBasisMonth.provenance. */
export type TaxBasisMonthProvenance='zero_month'|'kept_as_processed';
/** Board 2431c098 — where a kept month's saved basis came from: its current Income Tax Correction, its accepted import
 * projection, or the payslip's own processing stamps. */
export type TaxBasisKeptSource='correction'|'import'|'payslip';
/** Board 2431c098 — the months of an employee's result kept as processed (a warning), in period order. */
export function taxBasisKeptMonths(employee:Pick<TaxBasisEmployee,'months'>):TaxBasisMonth[]{
 return employee.months.filter(month=>month.provenance==='kept_as_processed');
}
/** Board 2431c098 — one month kept as processed in a confirmed recalculation, as Recalculation history shows it: the
 * employee, the month, the figures used and where they came from, and when the confirmation recorded it (who confirmed
 * is the batch's actor). Read from the employee's completed event, which records the reviewed result. */
export type TaxBasisKeptRecord={employmentId:string;employeeNo:string;name:string;period:string;taxable:number;exempt:number;source:TaxBasisKeptSource|null;confirmedAt:string};
export type TaxBasisValue={version:1;pcb:number;exemptionUsed:Record<string,number>;lp?:number;items:TaxBasisItem[];rulesHash:string;[key:string]:unknown};
export type TaxBasisMissingEvidence={field:string;affects:string[];reason:string};
export type TaxBasisPartialMonth={payslipId:string;period:string;items:{code:string;name:string;amount:number;direction:'earning'|'deduction'|'noncash';includedInPcb:boolean;remunerationType:string|null;exemptionCode:string|null}[]};
/** Where the prior-employer annual exemption opening came from (ADR-0167, 23 November 2026 decision, board item 0af23331).
 * saved_payslip: year-bound opening saved with the original payslips; accepted_tp3: the employee's accepted TP3 for the year
 * (canonical employee_tp3, else the employee_statutory_my projection for that year); no_accepted_tp3: RM0 because neither exists.
 * no_tp3_default_zero is the 20 November label kept only so earlier saved results still read. */
export type TaxOpeningSource='saved_payslip'|'accepted_tp3'|'no_accepted_tp3';
export type TaxBasisOpening={source:TaxOpeningSource;used:Record<string,number>;tp3?:{kind:'form'|'statutory_projection';id:string|null;revision:string};previousEmployerDeclared?:boolean};
export type TaxBasisHoldReason='saved_evidence_conflict'|'access_insufficient'|'group_history_unavailable';
/** One Pay Item's draw on one annual exemption limit, in replay order. Calculated by the country pack; display only. */
export type TaxBasisLedgerEntry={payslipId:string;period:string;itemCode:string;itemName:string;code:string;cap:number;usedBefore:number;remainingBefore:number;eligible:number;exempt:number;excess:number;usedAfter:number;remainingAfter:number};
export type TaxBasisLedgerCode={code:string;cap:number;openingUsed:number;openingSource:TaxOpeningSource|null;eligible:number;exempt:number;excess:number;usedAfter:number;remaining:number;items:{code:string;name:string}[]};
/** Review-only ranges for an employee whose opening is still held. Never persisted and never confirmable. */
export type TaxBasisBounds={codes:{code:string;cap:number;eligible:number;exemptMax:number;certainExcess:number}[];months:{payslipId:string;period:string;taxableMin:number;exemptMax:number;items:{code:string;name:string;amount:number;exemptionCode:string|null;exact:boolean;exemptMax:number;taxableMin:number}[]}[]};
/** Board 4ce2c481 — read-only "Year to date from other group companies": the same person's earlier months this assessment
 * year at the group's other companies, as live payroll now takes them (totals per company only, never payslip lines).
 * Display only: it is outside the preview hash and changes no correction (ADR-0167 authority is per original employer). */
export type TaxBasisGroupOpening={/** Board d5dca0c1 — one fingerprint per counted month (display only), so a confirmation that finds the group history
 * changed can name the company and month. Absent on previews saved before it existed. */
 months?:{companyId:string;companyName:string;period:string;fingerprint:string}[];companies:{companyId:string;companyName:string;periods:string[];sources:('imported'|'processed'|'mixed')[];taxable:number;pcb:number;epf:number;zakat:number;exemptionUsed:{code:string;used:number}[]}[];limits:{code:string;cap:number|null;used:number;remaining:number|null}[];missing:{companyName:string;period:string}[];tp3:'apply'|'replaced'|'conflict'};
/** Board d5dca0c1 — what changed between the reviewed preview and the confirmation, for an employee whose preview is out of
 * date. Areas name the decision input that moved; group changes also name the other group company and month. */
export type TaxBasisDriftArea='history'|'opening'|'group'|'rules'|'settings';
export type TaxBasisDrift={area:TaxBasisDriftArea;period?:string;companyName?:string};
export type TaxBasisEmployee={groupOpening?:TaxBasisGroupOpening;outcome?:'preview_outdated';changes?:TaxBasisDrift[];openingExemptionSource?:'no_tp3_default_zero'|TaxOpeningSource;openingExemption?:TaxBasisOpening;holdReason?:TaxBasisHoldReason;exemptionLedger?:TaxBasisLedgerCode[];bounds?:TaxBasisBounds;id:string;employeeNo:string;name:string;companyName?:string;companyId?:string;status:'ready'|'unchanged'|'skipped'|'blocked'|'completed'|'failed'|'outdated';reason:string|null;recordCount:number;beforeTaxable:number|null;difference:number|null;taxable:number|null;beforeExempt:number|null;exempt:number|null;
 /** Board d9ded29c — the benefit-in-kind part already inside `taxable` / `beforeTaxable` (display split only). */
 benefits?:number;beforeBenefits?:number|null;months:TaxBasisMonth[];pcbComparison?:{state:'unavailable';originalPaid:number|null;missingInputs:string[]};partialMonths?:TaxBasisPartialMonth[];missingEvidence?:TaxBasisMissingEvidence[]};
export type TaxBasisPreview={previewId:string;previewHash:string;companyId:string;companyName:string;year:number;upToMonth:number;selection:'all'|'selected';createdAt:string;expiresAt:string;settingsHash:string;totals:{beforeTaxable:number|null;taxable:number|null;difference:number|null;beforeExempt:number|null;exempt:number|null};eligibleCount:number;unchangedCount:number;blockedCount:number;skippedCount?:number;recordCount:number;employees:TaxBasisEmployee[]};
export type TaxBasisBatch={id:string;reference:string;companyId:string;companyName:string;year:number;upToMonth:number;selection:'all'|'selected';status:'pending'|'processing'|'completed'|'completed_with_errors'|'failed';createdAt:string;completedAt:string|null;actorName:string;recoverable?:boolean;workerManaged?:boolean;lastProgressAt?:string;keptMonths?:TaxBasisKeptRecord[];employeeCount:number;recordCount:number;completedCount:number;failedCount:number;
 /** Board d5dca0c1 — employees whose reviewed preview was out of date at confirmation (not counted in failedCount). */
 outdatedCount?:number;
 /** The status to show: needs_refresh when the batch finished with only out-of-date employees left. The stored final
  * event kind (status) is unchanged. */
 displayStatus?:TaxBasisBatch['status']|'needs_refresh';employees:TaxBasisEmployee[]};
export class PayrollTaxBasisError extends Error{constructor(message:string){super(message);this.name='PayrollTaxBasisError';}}
/** The batch-level refusal when the selection's inputs changed after the preview: nothing opens; refresh the preview. */
export const TAX_BASIS_HISTORY_CHANGED='History, settings, rules or access changed. Preview the recalculation again.';
export const TAX_BASIS_PREVIEW_OUTDATED='This employee\'s saved history, opening balances, rules or Pay Item settings changed after the preview. Refresh the preview, review the new figures and confirm again.';
/** Board d5dca0c1 — a reviewed employee whose decision inputs changed after the preview. Not a failure: nothing was saved
 * for the employee, and a refreshed preview (never applied automatically) resolves it. */
export class TaxBasisPreviewOutdatedError extends PayrollTaxBasisError{
 constructor(readonly changes:TaxBasisDrift[]){super(TAX_BASIS_PREVIEW_OUTDATED);this.name='TaxBasisPreviewOutdatedError';}
}

/**
 * Board d5dca0c1 — keys attached to a previewed employee AFTER the preview hash is taken. They are shown on screen and
 * decide nothing a confirmation applies, so the per-employee recheck at confirmation must not compare them. ANY key added
 * to a previewed employee after hashing (calculateTaxBasisPreview) must be listed here; test/payroll-tax-basis-drift.test.ts
 * pins the list.
 */
export const DISPLAY_ONLY_EMPLOYEE_KEYS=['groupOpening'] as const;
type DisplayOnlyKey=typeof DISPLAY_ONLY_EMPLOYEE_KEYS[number];
/** The employee's decision figures: everything the confirmation saves or relies on, without the display-only keys. */
export function taxBasisDecision(employee:TaxBasisEmployee):Omit<TaxBasisEmployee,DisplayOnlyKey>{
 const out:Record<string,unknown>={...employee};
 for(const key of DISPLAY_ONLY_EMPLOYEE_KEYS)delete out[key];
 return out as Omit<TaxBasisEmployee,DisplayOnlyKey>;
}
const isObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
/** Key-order-independent JSON, the same canonical form the preview hash uses. */
export function canonicalTaxBasisJson(value:unknown):string{
 return JSON.stringify(value,(_key,item)=>isObject(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item)??'null';
}
const same=(a:unknown,b:unknown)=>canonicalTaxBasisJson(a)===canonicalTaxBasisJson(b);
const RULE_KEYS=['rulesEvidence','rulesState','rulesHash'];
const OPENING_KEYS=['openingExemption','openingExemptionSource'];
/** What moved inside one month present in both results, most specific first. */
function monthArea(reviewed:TaxBasisMonth,fresh:TaxBasisMonth):TaxBasisDriftArea{
 const r=reviewed.basis??{},f=fresh.basis??{};
 if(!same((r as Record<string,unknown>).groupOpeningExemption,(f as Record<string,unknown>).groupOpeningExemption))return 'group';
 if(OPENING_KEYS.some(key=>!same((r as Record<string,unknown>)[key],(f as Record<string,unknown>)[key])))return 'opening';
 if(RULE_KEYS.some(key=>!same((r as Record<string,unknown>)[key],(f as Record<string,unknown>)[key])))return 'rules';
 return 'history';
}
/**
 * Board d5dca0c1 — a plain description of how an employee's decision figures differ between the reviewed preview and a
 * fresh recomputation: months added or removed (history), and per month whether the group opening, the prior-employer
 * opening, the rules or the month's own history moved. Empty when the decision figures are identical. Pure and
 * deterministic; the confirmation names the group company and month separately (describeGroupOpeningDrift).
 */
export function describeTaxBasisDrift(reviewed:TaxBasisEmployee,fresh:TaxBasisEmployee):TaxBasisDrift[]{
 const r=taxBasisDecision(reviewed),f=taxBasisDecision(fresh);
 if(same(r,f))return [];
 const out:TaxBasisDrift[]=[];
 const add=(drift:TaxBasisDrift)=>{if(!out.some(o=>o.area===drift.area&&o.period===drift.period&&o.companyName===drift.companyName))out.push(drift);};
 const freshMonths=new Map(f.months.map(month=>[month.payslipId,month])),reviewedIds=new Set(r.months.map(month=>month.payslipId));
 for(const month of r.months){
  const next=freshMonths.get(month.payslipId);
  if(!next)add({area:'history',period:month.period});
  else if(!same(month,next))add({area:monthArea(month,next),period:month.period});
 }
 for(const month of f.months)if(!reviewedIds.has(month.payslipId))add({area:'history',period:month.period});
 if(OPENING_KEYS.some(key=>!same((r as Record<string,unknown>)[key],(f as Record<string,unknown>)[key])))add({area:'opening'});
 if(!out.length)add({area:'history'});
 return out.sort((a,b)=>(a.period??'').localeCompare(b.period??'')||a.area.localeCompare(b.area));
}
/** Board d5dca0c1 — the other group companies' months that were added, removed or changed between two group sections. */
export function describeGroupOpeningDrift(reviewed:TaxBasisGroupOpening|undefined,fresh:TaxBasisGroupOpening|undefined):TaxBasisDrift[]{
 const out:TaxBasisDrift[]=[];
 const monthsOf=(group:TaxBasisGroupOpening|undefined)=>new Map((group?.months??[]).map(month=>[month.companyId+'|'+month.period,month]));
 const before=monthsOf(reviewed),after=monthsOf(fresh);
 if(reviewed?.months||fresh?.months){
  for(const [key,month] of before){const next=after.get(key);if(!next||next.fingerprint!==month.fingerprint)out.push({area:'group',companyName:month.companyName,period:month.period});}
  for(const [key,month] of after)if(!before.has(key))out.push({area:'group',companyName:month.companyName,period:month.period});
 }
 if(!out.length){
  // A section saved before per-month fingerprints: name the company whose months or totals moved.
  const companies=new Map<string,{name:string;value:string}>();
  for(const company of reviewed?.companies??[])companies.set(company.companyId,{name:company.companyName,value:canonicalTaxBasisJson(company)});
  for(const company of fresh?.companies??[]){const prior=companies.get(company.companyId);if(!prior||prior.value!==canonicalTaxBasisJson(company))out.push({area:'group',companyName:company.companyName});companies.delete(company.companyId);}
  for(const company of companies.values())out.push({area:'group',companyName:company.name});
 }
 return out.sort((a,b)=>(a.companyName??'').localeCompare(b.companyName??'')||(a.period??'').localeCompare(b.period??''));
}

/** a16382b4 — progress from recorded work only. Unfinished work never reads 100%, even when every counted employee is
 * done but the final outcome is not yet recorded (the same rule as bulkJobPercent). */
export function taxBasisProgressPercent(processed:number,total:number,finished:boolean):number{
 if(finished)return 100;
 return total>0?Math.min(99,Math.max(0,Math.floor(processed/total*100))):0;
}
export type TaxBasisProgressState='pending'|'processing'|'completed'|'completed_with_errors'|'failed';
/** One row of the Recalculation history page: a saved company batch, or (submitter only) a company still queued in a
 * multi-company run whose batch the worker has not created yet. Summary fields only — no employee detail. */
export type TaxBasisHistoryRow={
 id:string;kind:'batch'|'queued';reference:string|null;companyId:string;companyName:string;year:number|null;upToMonth:number|null;
 status:TaxBasisProgressState;createdAt:string;completedAt:string|null;actorName:string;
 employeeCount:number;processedCount:number;completedCount:number;failedCount:number;notIncludedCount:number;
 /** Board d5dca0c1 — employees whose preview was out of date at confirmation (not in failedCount). */
 outdatedCount:number;
 /** Unfinished, not worker-owned and without progress for 5 minutes: review it from a batch's detail page. */
 interrupted:boolean;
 /** Board 2431c098 — months kept as processed in this run's confirmed employees, as recorded when each batch finished;
 * present only when there is at least one (absent for batches finished before it was recorded). */
 keptMonthCount?:number;
 /** The saved employee-group batches behind this row, oldest first; each has its own detail page. Empty when queued. */
 batches:{id:string;reference:string}[];
};
export type TaxBasisHistoryCursor={createdAt:string;id:string};
export const TAX_BASIS_HISTORY_PAGE_SIZE=25;

/** Board 8a648e1b — the years offered for the selected companies: the latest year with processed or closed payroll in
 * any of them and the year before it, each only when it has processed or closed payroll there. Never today's date: no
 * processed payroll offers no year. Recomputed whenever the selected companies change. */
export function taxBasisOfferedYears(companies:readonly{id:string;years?:readonly number[]}[],selected:readonly string[]):number[]{
 const wanted=new Set(selected),years=new Set(companies.filter(company=>wanted.has(company.id)).flatMap(company=>company.years??[]));
 if(!years.size)return [];
 const latest=Math.max(...years);
 return [latest,latest-1].filter(year=>years.has(year));
}
/** Board 8a648e1b — the reference of one preview or recalculation job (bulk job id), as the Preview Recalculation Log and
 * the running job show it. */
export const taxBasisJobReference=(id:string)=>'TAXJ-'+id.slice(0,8).toUpperCase();
/** Board 8a648e1b — employee counts of one finished job, recorded once when it finishes. need attention: blocked or
 * out-of-date employees, employees with a month kept as processed (2431c098, never a clean success) and eligible
 * employees of a company that was refused; failed: employees whose work failed. done + failed + attention = total. */
export type TaxBasisJobCounts={total:number;done:number;failed:number;attention:number};
export type TaxBasisJobSummary={year:number|null;upToMonth:number|null;selection:'all'|'selected'|null;selectedCount:number|null;counts:TaxBasisJobCounts;errors:number;
 /** A preview: its employees ready to recalculate (none: nothing to confirm). */
 eligible?:number};
/** Board 8a648e1b — one row of the Preview Recalculation Log: a preview or recalculation job of the caller. */
export type TaxBasisJobRow={
 id:string;reference:string;phase:'preview'|'confirmation';status:TaxBasisProgressState;companies:{id:string;name:string}[];
 /** The caller submitted it: only then can it be opened, confirmed or refreshed (bulk jobs stay with their submitter). */
 mine:boolean;
 year:number|null;upToMonth:number|null;selection:'all'|'selected'|null;selectedCount:number|null;submittedBy:string;
 submittedAt:string;finishedAt:string|null;percent:number;counts:TaxBasisJobCounts|null;
 /** A finished preview: open (confirmable until confirmUntil), expired (refresh to confirm) or confirmed. Open and
  * expired only for the caller's own jobs. */
 review:'open'|'expired'|'confirmed'|null;confirmUntil:string|null;
};
export type TaxBasisJobCursor={createdAt:string;id:string};
export const TAX_BASIS_JOB_PAGE_SIZE=20;
/** Board 8a648e1b — the log status of a job from its stored state and recorded outcome. Completed only when every
 * employee finished cleanly; any failed or need-attention employee, failed step or refused company reads Completed
 * with errors. */
export function taxBasisJobStatus(state:string,summary:Pick<TaxBasisJobSummary,'counts'|'errors'>|null,failedSteps:number):TaxBasisProgressState{
 if(state==='queued'||state==='preparing')return 'pending';
 if(state==='failed'||state==='cancelled')return 'failed';
 if(state!=='completed')return 'processing';
 return failedSteps>0||!!summary&&(summary.errors>0||summary.counts.failed>0||summary.counts.attention>0)?'completed_with_errors':'completed';
}
