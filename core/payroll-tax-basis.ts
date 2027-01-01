/** Authorized, explicit historical tax-input corrections; original payslips are immutable inputs. */
import {importedTaxSettingsTx,importedTaxNeedsOpening,importedTaxRulesStatesTx,importedTaxSettingEvidence} from './payroll-import-tax-source';
import {maintenanceTaxInput} from '../lib/payroll-history-maintenance-tax-input';
import {effectiveHistoryItems} from '../lib/payroll-history-maintenance-lineage';
import type {HistoryRevisionRow} from '../lib/payroll-history-revisions';
import {importedTaxInput,SYSTEM_BASIC_TAX_SETTING,type ImportedTaxSetting} from '../lib/payroll-import-tax-input';
import {readPcbNonCash,nonCashComparisonInputs,ownedTaxableNonCash} from '../localization/noncash-benefits';
import {resolveTaxOpeningEvidence} from '../lib/payroll-tax-opening-evidence';
import {readTaxOpeningRowsTx,resolveTaxOpeningRow} from './payroll-tax-opening';
import {summarizeExemptionLedger,taxOpeningDigestRow,type TaxOpeningRow} from '../lib/payroll-tax-opening-tp3';
import {resolveImportCodes} from './payroll-history-import';
import {createHash,randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {appendEvent,actorOf} from '../db/events';
import {requirePackFor} from '../localization/registry';
import type {StatutoryRuleset} from '../localization/country-pack';
import {readHistoryField} from '../lib/payroll-history-import-schema';
import {PayrollTaxBasisError,type TaxBasisSelection,type TaxBasisPreview,type TaxBasisEmployee,type TaxBasisMonth,type TaxBasisValue,type TaxBasisBatch,type TaxBasisOpening,type TaxBasisHoldReason,type TaxBasisLedgerEntry,type TaxBasisBounds,type TaxBasisHistoryRow,type TaxBasisHistoryCursor,type TaxBasisProgressState,type TaxBasisGroupOpening,type TaxBasisDrift,type TaxBasisKeptSource,type TaxBasisKeptRecord,TAX_BASIS_HISTORY_PAGE_SIZE,TAX_BASIS_HISTORY_CHANGED,TaxBasisPreviewOutdatedError,taxBasisDecision,taxBasisKeptMonths,describeTaxBasisDrift,describeGroupOpeningDrift} from '../lib/payroll-tax-basis';
import {assertModuleGate} from './module-gate';
import {groupTaxHoldReason,groupTaxOpeningTx,summarizeGroupTaxOpening,type GroupTaxOpening} from './payroll-group-tax-opening';
import {lockAccessConfigurationWriteTx} from './access-configuration-lock';
import {lockPayrollHistoryReadTx,lockPayrollHistoryWriteTx} from './payroll-history-lock';
import {lap,reportSlowTaxBasisOpening,type TaxBasisLaps} from '../lib/payroll-tax-basis-timing';
import {resolvePayrollPermission,parsePayrollHistorySource,markBatchNeedsRecalc} from '../packs/payroll/service';
import {resolveTaxHoldsTx} from './payroll-tax-holds';
import {taxBasisSourceRowsTx,hashTaxBasisSource as importedSourceHash,createTaxBasisPreviewReadTx,readEffectiveTaxBasesTx,validatedTaxBasis,type TaxBasisSource,type EffectiveTaxBasis} from './payroll-tax-basis-read';
const uuidArray=(ids:string[])=>sql`array[${sql.join(ids.map(id=>sql`${id}::uuid`),sql`, `)}]::uuid[]`;
const uuid=/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const canonical=(v:unknown):string=>JSON.stringify(v,(_key,item)=>object(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item);
const hash=(v:unknown)=>createHash('sha256').update(canonical(v)).digest('hex');
function fail(s:string):never{throw new PayrollTaxBasisError(s);}
const nonCashInputs=nonCashComparisonInputs;
const round=(n:number)=>Math.round(n*100)/100;
const money=(v:unknown):number|null=>{if(typeof v!=='number'&&typeof v!=='string')return null;if(typeof v==='string'&&!v.trim())return null;const n=Number(v);return Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<1e-6?n:null;};
function validateSelection(v:TaxBasisSelection,allowEmptySelection=false){if(!v||!uuid.test(v.companyId)||!Number.isInteger(v.year)||v.year<1900||v.year>2999||!Number.isInteger(v.upToMonth)||v.upToMonth<1||v.upToMonth>12||v.employmentIds!==null&&(!Array.isArray(v.employmentIds)||(!allowEmptySelection&&!v.employmentIds.length)||v.employmentIds.length>1000||v.employmentIds.some(id=>!uuid.test(id))||new Set(v.employmentIds).size!==v.employmentIds.length))fail('Choose a company, assessment year, final month and valid employees.');}
async function permission(tx:Tx,ctx:SessionContext,companyId:string,write=false){
 assertModuleGate(ctx,'payroll');
 if(write&&!await resolvePayrollPermission(tx,ctx,'payroll.tax-basis.view',companyId))fail('Income-tax recalculation access is unavailable for this company.');
 if(!ctx.userId||!await resolvePayrollPermission(tx,ctx,write?'payroll.tax-basis.recalculate':'payroll.tax-basis.view',companyId))fail('Income-tax recalculation access is unavailable for this company.');
 const [authority]=await tx.execute<{ok:boolean}>(sql`select app.principal_snapshot_current() and app.can_admin_payroll_for(${companyId}::uuid) as ok`);
 if(!authority?.ok)fail('Your payroll authority changed. Sign in again.');
}
type Settings=ImportedTaxSetting;
const MONTH_NAMES=['January','February','March','April','May','June','July','August','September','October','November','December'];
/** "2026-09" as "September 2026" for messages payroll staff read. */
const monthName=(period:string)=>/^\d{4}-(0[1-9]|1[0-2])$/.test(period)?`${MONTH_NAMES[Number(period.slice(5))-1]} ${period.slice(0,4)}`:period;
async function settingsTx(tx:Tx,lock=false){
 if(lock)await tx.execute(sql`select id from pay_component order by id for share`);
 const settings=await importedTaxSettingsTx(tx);
 if(!settings.some(setting=>setting.code.toUpperCase()==='BASIC'))settings.push(SYSTEM_BASIC_TAX_SETTING);
 return settings;
}
type SourceSlip={id:string;period:string;runOrder:number;gross:string;deductions:string;basic:string;allowance:string;overtime:string;bonus:string;statutory:Record<string,unknown>;historyAttemptId:string|null;cycleId:string|null};
type InputLine={code:string;amount:number;direction:'earning'|'deduction'|'noncash';settingId?:string;rowNum?:number;nonCashSource?:{source:'recurring'|'one_off';sourceId?:string};previousTreatment?:string|null};
type SourceCache=Map<string,{retained:{name:string;sourceHash:string;rows:HistoryRevisionRow[]};rows:Awaited<ReturnType<typeof parsePayrollHistorySource>>}>&{codes?:Awaited<ReturnType<typeof resolveImportCodes>>;slips?:Map<string,SourceSlip[]>;country?:string;rules?:Map<string,Awaited<ReturnType<ReturnType<typeof requirePackFor>['payroll']['loadRulesetResolved']>>>;sourceHashes?:Map<string,string>;effective?:Awaited<ReturnType<typeof readEffectiveTaxBasesTx>>|null;superseded?:Map<string,string[]>;rulesStates?:Awaited<ReturnType<typeof importedTaxRulesStatesTx>>;openings?:Map<string,TaxOpeningRow>;withoutLedger?:boolean;group?:Map<string,RecalcGroupOpening>;
 /** Board 2431c098 — Recalculate Income Tax (preview, confirmation): a month without Pay Item lines is a zero month or is
  * kept as processed (keptTaxBasisOf). Unset for the open-run replay, which keeps refusing such a month. */
 keepUnitemised?:boolean};
/**
 * Board 2431c098 — the saved tax basis of a month that has no Pay Item lines and paid something: what payroll last
 * recorded for that payslip. In order: its current Income Tax Correction; else, for imported history, its accepted
 * import projection (state ready, bound to the saved cash base); else, for a native payslip, the processing stamps live
 * payroll's year to date already reads for it (bases.pcb, exemptionUsed, lp, pcbNonCash), with the cash base taken as
 * bases.pcb less the month's cumulative taxable benefits (d9ded29c). Processing stamps exemptionUsed only when a code was
 * used, so an absent key is that record, not a substitute. Null when the basis is missing or does not validate, or when an
 * earlier correction exists for the record but no longer applies: the month then stays on hold, as before. Never zero
 * in place of a missing value; never a rounding of its own. The pack uses the result unchanged.
 */
function keptTaxBasisOf(slip:SourceSlip,effective:ReadonlyMap<string,EffectiveTaxBasis>|null,superseded:ReadonlyMap<string,string[]>,rulesHash:string):{basis:TaxBasisValue;source:TaxBasisKeptSource}|null{
 const valid=(value:unknown):TaxBasisValue|null=>{try{const basis=validatedTaxBasis(value);return basis.period===slip.period?basis:null;}catch(error){if(error instanceof PayrollTaxBasisError)return null;throw error;}};
 const correction=effective?.get(slip.id);
 if(correction?.correction){const basis=valid(correction.basis);return basis?{basis,source:'correction'}:null;}
 if((superseded.get(slip.id)??[]).length)return null;
 const st=slip.statutory,exact=(value:unknown)=>typeof value==='number'?money(value):null;
 if(slip.historyAttemptId||object(st.importedTaxBasis)){
  const stamp=st.importedTaxBasis;
  if(!object(stamp)||stamp.version!==1||stamp.state!=='ready'||stamp.year!==Number(slip.period.slice(0,4)))return null;
  const basis=valid(stamp.basis);
  return basis&&object(st.bases)&&st.bases.pcb===basis.pcb?{basis,source:'import'}:null;
 }
 const base=object(st.bases)?exact(st.bases.pcb):null;if(base===null)return null;
 if(st.exemptionUsed!==undefined&&!object(st.exemptionUsed))return null;
 const exemptionUsed:Record<string,number>={};
 for(const [code,amount] of Object.entries(object(st.exemptionUsed)?st.exemptionUsed:{})){const value=exact(amount);if(!/^(PCB_|LP_)/.test(code)||value===null)return null;exemptionUsed[code]=value;}
 const lp=st.lp===undefined?0:exact(st.lp);if(lp===null)return null;
 const nc=st.pcbNonCash===undefined?null:readPcbNonCash(st.pcbNonCash);if(st.pcbNonCash!==undefined&&!nc)return null;
 const cash=round(base-(nc?nc.cumulative.bik+nc.cumulative.vola:0));if(cash<0)return null;
 const exempt=round(Object.entries(exemptionUsed).filter(([code])=>code.startsWith('PCB_')).reduce((n,[,value])=>n+value,0));
 return {source:'payslip',basis:{version:1,period:slip.period,pcb:cash,exempt,lp,exemptionUsed,items:[],rulesHash,...(nc?{pcbNonCash:st.pcbNonCash}:{})}};
}
/** Preview and atomic continuation share exact released ownership, including detached native origins. */
async function supersededTaxBasisRowsTx(tx:Tx,sourceIds:readonly string[]):Promise<Map<string,string[]>>{
 const ids=[...new Set(sourceIds)];if(!ids.length)return new Map();
 const old=await tx.execute<{sourceId:string;id:string}>(sql`select current_source.id as "sourceId",r.id from payslip current_source join payroll_batch b on b.id=current_source.batch_id join payroll_tax_basis_revision r on r.company_id=b.company_id and r.employment_id=current_source.employment_id and r.period=b.pay_period where current_source.id=any(${uuidArray(ids)}) and (r.payslip_id=current_source.id or r.payslip_id in(select previous.id from payroll_history_import_snapshot previous join payroll_history_import_snapshot current on current.record_id=previous.record_id where current.id=current_source.id)) order by current_source.id,r.id`);
 const detached=await tx.execute<{sourceId:string;id:string}>(sql`select * from app.payroll_history_native_tax_predecessors(${uuidArray(ids)})`);
 const grouped=new Map<string,Set<string>>();for(const row of [...old,...detached]){const values=grouped.get(row.sourceId)??new Set<string>();values.add(row.id);grouped.set(row.sourceId,values);}
 return new Map([...grouped].map(([id,values]):[string,string[]]=>[id,[...values].sort()]));
}
async function linesTx(tx:Tx,slip:SourceSlip,employmentId:string,companyId:string,settings:Settings[],cache:SourceCache,ctx:SessionContext):Promise<InputLine[]>{
 if(slip.historyAttemptId){
  let cached=cache.get(slip.historyAttemptId);
  if(!cached){const [retained]=await tx.execute<{name:string;content:Buffer;sourceHash:string;rows:HistoryRevisionRow[]}>(sql`select a.source_name as name,a.source_content as content,a.source_hash as "sourceHash",a.plan->'rows' as rows from payroll_history_import_attempt a where a.id=${slip.historyAttemptId}::uuid`);
  if(!retained||createHash('sha256').update(retained.content).digest('hex')!==retained.sourceHash)fail(`${slip.period}: retained import source is unavailable or changed.`);
  cached={retained,rows:await parsePayrollHistorySource(retained.name,retained.content)};cache.set(slip.historyAttemptId,cached);}
  const {retained,rows}=cached;
  const plans=retained.rows.filter(r=>r.companyId===companyId&&r.employmentId===employmentId&&r.period===slip.period&&r.cycleId===slip.cycleId);
  if(plans.length!==1||!Array.isArray(plans[0].rowNums)||!plans[0].rowNums.length)fail(`${slip.period}: original source row binding is unavailable.`);
  const merged=slip.statutory.historyMaintenance;
  if(object(merged)){
   const accepted=plans[0];
   if(merged.version!==1||!Array.isArray(merged.items)||!accepted.contributions||canonical(merged.items)!==canonical(effectiveHistoryItems(accepted.contributions))||!accepted.values||accepted.valueHash!==hash(accepted.values)||canonical(accepted.values.statutory)!==canonical(slip.statutory)||accepted.values.basicSalary!==slip.basic||accepted.values.allowance!==slip.allowance||accepted.values.overtimePay!==slip.overtime||accepted.values.bonus!==slip.bonus||accepted.values.grossPay!==slip.gross||accepted.values.otherDeductions!==slip.deductions)fail(`${slip.period}: accepted merged item ownership does not match its immutable source.`);
   const stamp=slip.statutory.importedTaxBasis;
   return maintenanceTaxInput(effectiveHistoryItems(accepted.contributions),settings,object(stamp)?stamp.lines:undefined);
  }
  cache.codes??=await resolveImportCodes(ctx,tx);
  const sourceRows=plans[0].rowNums.map(rowNum=>{const row=rows[rowNum-2];if(!row)fail(`${slip.period}: an original source row is missing.`);const amount=money(readHistoryField(row,'amount').replace(/[,_\s]/g,''));if(amount===null)fail(`${slip.period}: an original amount is not exact.`);return{rowNum,code:readHistoryField(row,'doe_code'),amount};});
  let lines:ReturnType<typeof importedTaxInput>;
  // d5dca0c1 — a refusal names the month it belongs to, so a failed employee says which month needs fixing.
  try{lines=importedTaxInput(sourceRows,cache.codes,settings);}catch(error){if(error instanceof Error&&error.name==='ImportedTaxSourceError')error.message=`${monthName(slip.period)}: ${error.message}`;throw error;}
  const stamp=slip.statutory.importedTaxBasis;
  if(object(stamp)&&Array.isArray(stamp.lines))for(const line of lines){const saved=stamp.lines.find((saved:unknown)=>object(saved)&&saved.rowNum===line.rowNum);if(!object(saved)||saved.settingId!==line.settingId||saved.code!==line.code||saved.amount!==line.amount)fail(`${slip.period}: original Pay Item identity changed for ${line.originalCode}. Review its import mapping.`);if(line.direction==='noncash'){if(!object(saved.nonCashSource)||saved.nonCashSource.source!=='one_off'||typeof saved.nonCashSource.sourceId!=='string'||!/^import:[a-f0-9]{64}$/.test(saved.nonCashSource.sourceId))fail(`${slip.period}: original noncash source ownership is unavailable.`);line.nonCashSource={source:'one_off',sourceId:saved.nonCashSource.sourceId};}}
  return lines;

 }
 // Ordinary results must have complete itemized cash evidence. Basic is its saved paid field,
 // not today's compensation. Noncash and unsupported statutory provenance are refused by the pack.
 const componentLines=slip.statutory.componentLines;
 if(!Array.isArray(componentLines))fail(`${slip.period}: original Pay Item detail was not saved.`);
 const out:InputLine[]=[];let basicIncluded=false;
 for(const raw of componentLines){
  if(!object(raw)||typeof raw.code!=='string'||!Array.isArray(raw.buckets))fail(`${monthName(slip.period)}: this payslip's pay item detail is incomplete, so it cannot be corrected. Reprocess the payslip in its payroll run, then preview again.`);
  const setting=settings.find(s=>s.code===raw.code);if(!setting)fail(`${monthName(slip.period)}: the Pay Item ${raw.code}${typeof raw.name==='string'&&raw.name.trim()?` (${raw.name.trim()})`:''} used on this payslip no longer exists. Restore it under Pay Items, then preview again.`);
  let amount=0,direction:'earning'|'deduction'|null=null;
  for(const b of raw.buckets){if(!object(b)||typeof b.bucket!=='string'||!['wage','ot','bonus','reimburse','deduct'].includes(b.bucket))fail('Original cash bucket is unsupported.');const n=money(b.amount);if(n===null)fail('Original cash amount is malformed.');const next=b.bucket==='deduct'?'deduction':'earning';if(direction&&direction!==next)fail('A source item mixes monetary directions.');direction=next;amount=round(amount+n);}
  if(direction===null)fail('Original Pay Item contribution is unavailable.');
  if(raw.code==='BASIC')basicIncluded=true;
  out.push({code:raw.code,amount,direction});
 }
 const nc=readPcbNonCash(slip.statutory.pcbNonCash);
 if(nc)for(const [index,entry] of nc.ownedEaEntries.entries()){const setting=settings.find(setting=>setting.code===entry.code);if(!setting)fail(`${monthName(slip.period)}: the benefit-in-kind Pay Item ${entry.code} used on this payslip no longer exists. Restore it under Pay Items, then preview again.`);out.push({code:entry.code,amount:entry.entered,direction:'noncash',settingId:setting.id,rowNum:1000000+index,nonCashSource:{source:entry.source,...(entry.sourceId?{sourceId:entry.sourceId}:{})}});}
 // c05796a3 — payroll pays basic only from the Personnel Basic Salary record (feedback 64fb5e48), never through a company's
 // BASIC Pay Item, and taxes it as normal remuneration. The saved paid basic therefore replays under the built-in basic
 // identity whether or not a legacy BASIC Pay Item exists. A legacy itemised BASIC line (above) keeps its own item.
 if(!basicIncluded&&Number(slip.basic)!==0)out.unshift({code:'BASIC',amount:Number(slip.basic),direction:'earning',settingId:SYSTEM_BASIC_TAX_SETTING.id});
 return out;
}
/** 23 November 2026 (ADR-0167, board item 0af23331): after saved payslip evidence, the accepted TP3 for the year is the
 * prior-employer opening; without one the opening is RM0 even when a previous employer was declared. A caller who cannot see
 * the person's TP3 and applied opening keeps the hold (core/payroll-tax-opening.ts). */
const savedSourceUnbound='Saved prior-employer exemption usage for this year is not bound to this employer, employee and saved history, so it cannot be used or replaced.';
const accessHeld='Prior-employer exemption use cannot be confirmed because you are not allowed to see this employee\'s TP3 and applied tax opening.';
/** Comparison normalises the 20 November label so an unchanged zero opening creates no new revision. */
const comparableOpeningSource=(value:unknown)=>value==='no_tp3_default_zero'?'no_accepted_tp3':value;

/**
 * Board 4ce2c481 (owner decision of 26 November 2026, "Automatic group TP3"): the recalculation of a company's months
 * opens the annual exemption ledger exactly where live processing opened it for that company's first month: the TP3 /
 * saved opening (dropped when the group history replaces the TP3) PLUS the exemption usage of the same person's earlier
 * months at the group's other companies, read through the same definer, dedupe and holds as processing
 * (core/payroll-group-tax-opening.ts). Only the exemption ledger depends on an opening in this replay: it reconstructs
 * taxable and exempt bases, not the PCB amount, so Y, K, X, Z and ∑LP enter later, in the calculation that consumes the
 * corrected bases. One definer read per distinct first month (at most twelve in a year) plus one at the cutoff to find a
 * group month that falls BETWEEN this company's months (a person who moved away and back), which a single opening cannot
 * represent and is therefore held rather than approximated. Read only; corrections stay per original employer.
 */
type RecalcGroupOpening={opening:GroupTaxOpening|undefined;interleaved:{companyName:string;period:string}|null};
async function recalcGroupOpeningsTx(tx:Tx,selection:TaxBasisSelection,subjects:readonly {id:string;first:string;last:string}[]):Promise<Map<string,RecalcGroupOpening>>{
 const out=new Map<string,RecalcGroupOpening>();if(!subjects.length)return out;
 const byFirst=new Map<string,string[]>();for(const subject of subjects)byFirst.set(subject.first,[...(byFirst.get(subject.first)??[]),subject.id]);
 const firstOpenings=new Map<string,GroupTaxOpening>();
 for(const [first,ids] of [...byFirst].sort(([a],[b])=>a.localeCompare(b)))for(const [id,opening] of await groupTaxOpeningTx(tx,{runCompanyId:selection.companyId,payPeriod:first,employmentIds:ids}))firstOpenings.set(id,opening);
 const cutoff=selection.year+'-'+String(selection.upToMonth).padStart(2,'0');
 const all=await groupTaxOpeningTx(tx,{runCompanyId:selection.companyId,payPeriod:cutoff,employmentIds:subjects.map(subject=>subject.id)});
 for(const subject of subjects){
  const between=(all.get(subject.id)?.months??[]).find(month=>month.period>subject.first&&month.period<=subject.last);
  out.set(subject.id,{opening:firstOpenings.get(subject.id),interleaved:between?{companyName:between.companyName,period:between.period}:null});
 }
 return out;
}
const addUsage=(...sets:Record<string,number>[])=>{const out:Record<string,number>={};for(const set of sets)for(const [code,amount] of Object.entries(set))if(Number(amount)){out[code]=round((out[code]??0)+Number(amount));}return out;};
async function employeeTx(tx:Tx,ctx:SessionContext,selection:TaxBasisSelection,who:{id:string;employeeNo:string;name:string},settings:Settings[],settingsHash:string,cache:SourceCache=new Map()):Promise<TaxBasisEmployee>{
 let pcbComparison:TaxBasisEmployee['pcbComparison'];
 const blocked=(reason:string):TaxBasisEmployee=>({...who,...(pcbComparison?{pcbComparison}:{}),status:'blocked',reason,recordCount:0,beforeTaxable:null,difference:null,taxable:null,beforeExempt:null,exempt:null,months:[]});
 try{
  const slips=cache.slips?.get(who.id)??await tx.execute<SourceSlip>(sql`select p.id,b.pay_period as period,(row_number() over(partition by b.pay_period order by b.batch_date,b.payroll_cycle_id,b.run_seq,b.id,p.id))::integer as "runOrder",p.gross_pay as gross,p.basic_salary as basic,p.allowance,p.overtime_pay as overtime,p.bonus,p.other_deductions as deductions,p.statutory,case when app.payroll_history_native_baseline(p.id) then null else b.history_import_attempt_id end as "historyAttemptId",b.payroll_cycle_id as "cycleId" from payslip p join payroll_batch b on b.id=p.batch_id where p.employment_id=${who.id}::uuid and b.company_id=${selection.companyId}::uuid and b.pay_period like ${selection.year+'-%'} and b.status in ('processed','closed') order by b.pay_period,b.batch_date,b.payroll_cycle_id,b.run_seq,b.id,p.id`);
  const cutoff=selection.year+'-'+String(selection.upToMonth).padStart(2,'0'),included=slips.filter(s=>s.period<=cutoff);
  if(included.some(slip=>slip.historyAttemptId)){const paid=included.map(slip=>money(slip.statutory.pcb));pcbComparison={state:'unavailable',originalPaid:paid.some(value=>value===null)?null:round(paid.reduce<number>((sum,value)=>sum+(value??0),0)),missingInputs:['originalStatutoryInputs','originalTaxCategoryAndReliefs','originalPriorEmployerIncome']};}
  if(!included.length)return {...blocked('No saved payroll history exists in the selected period.'),status:'skipped'};
  // A changed exemption/relief prefix cannot silently reallocate a later saved month.
  const country=cache.country??(await tx.execute<{country:string}>(sql`select country from company where id=${selection.companyId}::uuid`))[0].country;
  const pack=requirePackFor(country);if(!pack.payroll.replayTaxBasis)fail('This country pack does not support historical income-tax corrections.');
  const ruleStates=cache.rulesStates??await importedTaxRulesStatesTx(tx,[...new Set(included.map(slip=>slip.period))]);
  const rulesByPeriod:Record<string,{rules:StatutoryRuleset;hash:string}>={},rulesEvidence:Record<string,unknown>={};
  for(const period of [...new Set(included.map(s=>s.period))]){
   cache.rules??=new Map();
   const resolved=cache.rules.get(period)??await pack.payroll.loadRulesetResolved(tx,{asOf:period+'-01'});cache.rules.set(period,resolved);
   if(!resolved.version.startsWith(String(selection.year)+'.'))fail(`${period}: verified assessment-year rules are unavailable.`);
   rulesByPeriod[period]={rules:resolved.ruleset,hash:hash(resolved)};rulesEvidence[period]={version:resolved.version,source:resolved.source,effectiveFrom:resolved.effectiveFrom,packVersion:resolved.packVersion,signedKeyId:resolved.signedKeyId,pcbExemptions:resolved.ruleset.pcbExemptions};
  }
  const input:Parameters<typeof pack.payroll.replayTaxBasis>[0]['slips']=[];
  for(const slip of included)input.push({id:slip.id,period:slip.period,runOrder:slip.runOrder,sourceKind:slip.historyAttemptId?'import' as const:'native' as const,sourceLines:await linesTx(tx,slip,who.id,selection.companyId,settings,cache,ctx),statutory:slip.statutory,expectedGross:Number(slip.gross),expectedOtherDeductions:Number(slip.deductions)});
  const hashes=cache.sourceHashes??new Map((await taxBasisSourceRowsTx(tx,slips.map(slip=>slip.id))).map(source=>[source.id,importedSourceHash(source)]));
  // c05796a3 — the built-in basic identity joins the replay settings only when a native basic line names it beside a
  // company BASIC Pay Item, so every employee who replayed before keeps byte-identical settings and evidence.
  const namesSystemBasic=input.some(row=>row.sourceLines.some(line=>line.settingId===SYSTEM_BASIC_TAX_SETTING.id));
  const replaySettings=namesSystemBasic&&!settings.some(setting=>setting.id===SYSTEM_BASIC_TAX_SETTING.id)?[...settings,SYSTEM_BASIC_TAX_SETTING]:settings;
  const lineSetting=(line:InputLine)=>line.settingId!==undefined?replaySettings.find(setting=>setting.id===line.settingId):replaySettings.find(setting=>setting.code===line.code&&setting.id!==SYSTEM_BASIC_TAX_SETTING.id)??replaySettings.find(setting=>setting.code===line.code);
  const capped=input.some(row=>importedTaxNeedsOpening(row.sourceLines.map((line,index)=>({...line,originalCode:line.code,rowNum:line.rowNum??index,settingId:lineSetting(line)?.id??''})),replaySettings,rulesByPeriod[row.period].rules));
  const opening=resolveTaxOpeningEvidence({year:selection.year,employmentId:who.id,companyId:selection.companyId,required:capped,requiredSourceIds:included.map(slip=>slip.id),sources:slips.map(slip=>({id:slip.id,sourceHash:hashes.get(slip.id)!,statutory:slip.statutory}))});
  const partialMonths=()=>input.map(row=>({payslipId:row.id,period:row.period,items:row.sourceLines.map(line=>{const setting=lineSetting(line)!;return{code:line.code,name:setting.name,amount:line.amount,direction:line.direction,includedInPcb:setting.includedInPcb,remunerationType:setting.pcbRemunerationType,exemptionCode:setting.pcbExemptionCode};})}));
  const heldDetail=(reason:string,field:string,affects:string[]):TaxBasisEmployee=>({...blocked(reason),recordCount:included.length,partialMonths:partialMonths(),missingEvidence:[{field,affects,reason}]});
  const hasSavedYearUsage=slips.some(({statutory:st})=>st.taxBasisOpeningExemptionYear===selection.year
    && object(st.taxBasisOpeningExemptionUsed) && Object.values(st.taxBasisOpeningExemptionUsed).some(value=>value!==0));
  let openingInfo:TaxBasisOpening|undefined,hold:{code:TaxBasisHoldReason;reason:string;status:'blocked'|'skipped'}|undefined;
  if(!capped){/* Uncapped wage reconstruction needs no prior-employer opening and asserts none. */}
  else if(opening.state==='known')openingInfo={source:'saved_payslip',used:opening.used};
  else if(opening.state==='conflict')hold={code:'saved_evidence_conflict',reason:opening.reason,status:'blocked'};
  else if(hasSavedYearUsage)hold={code:'saved_evidence_conflict',reason:savedSourceUnbound,status:'skipped'};
  else{
   const resolved=resolveTaxOpeningRow((cache.openings??await readTaxOpeningRowsTx(tx,ctx,selection.year,[who.id])).get(who.id),selection.year);
   if(resolved.state==='access_insufficient')hold={code:'access_insufficient',reason:accessHeld,status:'skipped'};
   else if(resolved.state==='unreadable')fail(resolved.reason);
   else openingInfo=resolved.opening;
  }
  // 4ce2c481 — the group months before this company's first selected month, as processing took them.
  let groupUsed:Record<string,number>={},tp3Replaced=false;
  if(capped&&!hold){
   const periods=included.map(slip=>slip.period).sort(),subject={id:who.id,first:periods[0],last:periods[periods.length-1]};
   const group=cache.group?cache.group.get(who.id):(await recalcGroupOpeningsTx(tx,selection,[subject])).get(who.id);
   const groupHold=group?.opening?groupTaxHoldReason(group.opening,!!openingInfo&&openingInfo.source!=='no_accepted_tp3'):null;
   if(groupHold)hold={code:'group_history_unavailable',reason:groupHold.reason,status:'blocked'};
   else if(group?.interleaved)hold={code:'group_history_unavailable',reason:`Income tax history from ${group.interleaved.companyName} for ${group.interleaved.period} falls between this company's selected months. Select the months before ${group.interleaved.period} and after it separately.`,status:'blocked'};
   else if(group?.opening){tp3Replaced=group.opening.tp3==='replaced';groupUsed=addUsage(...group.opening.months.map(month=>month.exemptionUsed));}
  }
  const replayInput={year:selection.year,upToMonth:selection.upToMonth,slips:input,settings:replaySettings,rulesByPeriod};
  if(hold){
   const held=heldDetail(hold.reason,'priorEmployerExemptionUsage',['taxableWages','exemptWages','optionalDeductions','pcbComparison']);
   // Review-only ranges: never persisted (a held employee writes no revision) and never confirmable; totals stay null.
   let bounds:TaxBasisBounds|undefined;
   if(pack.payroll.boundTaxBasis){try{bounds=pack.payroll.boundTaxBasis(replayInput);}catch(error){if(!(error instanceof Error)||error.name!=='TaxBasisReplayError')throw error;}}
   return {...held,holdReason:hold.code,status:hold.status,...(bounds?{bounds}:{}),
    ...(hold.status==='skipped'?{reason:'Saved taxable and exempt values were kept because prior-employer exemption use is unknown. '+hold.reason}:{})};
  }
  // 4ce2c481 — a TP3 replaced by the group history contributes nothing; the group's usage is added, as processing adds it.
  const openingExemptionUsed=addUsage(tp3Replaced?{}:openingInfo?.used??{},groupUsed);
  const saved:{effective:Awaited<ReturnType<typeof readEffectiveTaxBasesTx>>|null;superseded:Map<string,string[]>|null}={effective:null,superseded:null};
  const readSaved=async()=>{
   if(saved.superseded)return;
   // A fresh correction may explicitly supersede a stale source. It must still be exactly reconstructible.
   try{saved.effective=cache.effective!==undefined?cache.effective:await readEffectiveTaxBasesTx(tx,ctx,included.map(s=>s.id));}catch(error){if(!(error instanceof PayrollTaxBasisError)||!error.message.startsWith('Saved payroll changed')&&!error.message.startsWith('Imported wage inputs require review'))throw error;}
   saved.superseded=cache.superseded??await supersededTaxBasisRowsTx(tx,included.map(slip=>slip.id));
  };
  // 2431c098 — a month without Pay Item lines that paid something carries its saved basis into the replay, which keeps
  // it unchanged. Without one (keptTaxBasisOf null) the pack refuses the month with its unchanged message: held as before.
  // Only such a month reads the saved bases before the replay; every other employee reads them after it, as before.
  const keptSources=new Map<string,TaxBasisKeptSource>();
  const unitemisedPaid=cache.keepUnitemised?input.filter(row=>!row.sourceLines.length&&!(row.expectedGross===0&&row.expectedOtherDeductions===0)):[];
  if(unitemisedPaid.length){
   await readSaved();
   for(const row of unitemisedPaid){
    const kept=keptTaxBasisOf(included.find(slip=>slip.id===row.id)!,saved.effective,saved.superseded!,rulesByPeriod[row.period].hash);
    if(kept){row.keptBasis=kept.basis;keptSources.set(row.id,kept.source);}
   }
  }
  let replay:ReturnType<typeof pack.payroll.replayTaxBasis>;
  try{replay=pack.payroll.replayTaxBasis({...replayInput,openingExemptionUsed,ledger:!cache.withoutLedger,...(cache.keepUnitemised?{keepUnitemised:true}:{})});}
  catch(error){
   if(!(error instanceof Error)||error.name!=='TaxBasisReplayError')throw error;
   const noncash=/noncash/i.test(error.message),deduction=/relief|deduction split/i.test(error.message);
   return heldDetail(error.message,noncash?'nonCashSourceOwnership':deduction?'optionalDeductionOwnership':'historicalTaxInputs',noncash?['noncashWages','pcbComparison']:deduction?['optionalDeductions','pcbComparison']:['taxableWages','exemptWages','pcbComparison']);
  }
  await readSaved();
  const effective=saved.effective,superseded=saved.superseded!;
  // Applied settings are the evidence each month replayed under. With both BASIC identities present, a month names only
  // the one its own lines used; otherwise the list is exactly what it was before c05796a3.
  const appliedSettingsFor=(payslipId:string,items:readonly{code:string}[])=>{
   const used=new Set((input.find(row=>row.id===payslipId)?.sourceLines??[]).map(line=>lineSetting(line)?.id));
   return replaySettings.filter(setting=>items.some(item=>item.code===setting.code)&&(replaySettings===settings||setting.code!=='BASIC'||used.has(setting.id)));
  };
  const months:TaxBasisMonth[]=[];let ytdTaxable=0,ytdExempt=0,ytdBenefits=0;
  // d9ded29c — a month's taxable income is what payroll's year-to-date fold takes for this record: its cash (normal +
  // additional) plus the taxable BIK/VOLA it owns, counted once in the month and run it belongs to. Both sides of the
  // comparison use that one meaning, whether the earlier figure is a native stamp (bases.pcb less the benefits other runs
  // of the month own), a saved Income Tax Correction or an accepted import projection (cash pcb plus owned benefits).
  const benefitsOf=(value:TaxBasisValue|null|undefined)=>ownedTaxableNonCash(value?value.pcbNonCash:undefined);
  for(const row of replay){
   const source=included.find(s=>s.id===row.payslipId)!;
   const prior=effective?.get(source.id)?.basis,st=source.statutory;
   const imported=object(st.importedTaxBasis)&&st.importedTaxBasis.state==='ready'?validatedTaxBasis(st.importedTaxBasis.basis):null;
   const previous=prior??imported;
   const nativeBase=object(st.bases)?money(st.bases.pcb):null,nativeNc=readPcbNonCash(st.pcbNonCash);
   const beforeBenefits=previous?benefitsOf(previous):nativeBase===null?null:nativeNc?round(nativeNc.owned.bik+nativeNc.owned.vola):0;
   const beforeTaxable=previous?round(previous.pcb+beforeBenefits!):nativeBase===null?null:nativeNc?round(nativeBase-(nativeNc.cumulative.bik+nativeNc.cumulative.vola-nativeNc.owned.bik-nativeNc.owned.vola)):nativeBase,beforeExempt=previous?money(previous.exempt):object(st.exemptionUsed)?round(Object.entries(st.exemptionUsed).filter(([code])=>code.startsWith('PCB_')).reduce((n,[,v])=>n+(money(v)??0),0)):null;
   const exempt=money(row.basis.exempt);if(exempt===null)fail('The country pack did not return exact exemption evidence.');
   // 2431c098 — kept as processed: the month's saved basis, unchanged, with its own taxable and exempt figures (the same
   // meaning as the earlier figure, so the difference is 0.00). It changes no payroll input and writes no revision.
   if(row.provenance==='kept_as_processed'){
    const benefits=benefitsOf(row.basis),taxable=round(row.basis.pcb+benefits);
    ytdTaxable=round(ytdTaxable+taxable);ytdExempt=round(ytdExempt+exempt);ytdBenefits=round(ytdBenefits+benefits);
    months.push({payrollInputsChanged:false,payslipId:source.id,period:source.period,sourceHash:hashes.get(source.id)!,beforeTaxable,taxable,difference:beforeTaxable===null?null:round(taxable-beforeTaxable),beforeExempt,exempt,ytdTaxable,ytdExempt,benefits,beforeBenefits,ytdBenefits,items:row.basis.items,basis:row.basis,provenance:'kept_as_processed',keptSource:keptSources.get(source.id)});
    continue;
   }
   const old=(superseded.get(source.id)??[]).map(id=>({id}));
   const items=row.basis.items.map((item,index)=>{const saved=previous?.items[index];return {...item,previousTreatment:saved?.code===item.code&&saved.amount===item.amount?saved.latestTreatment:item.previousTreatment};});
   const basis:TaxBasisValue={...validatedTaxBasis(row.basis),items,supersedes:old.map(r=>r.id),settingsHash,appliedSettings:appliedSettingsFor(row.payslipId,row.basis.items),rulesEvidence:rulesEvidence[row.period],rulesState:ruleStates.get(row.period),
     // The comparable source stays as before for a saved opening (absent); provenance and the ledger are additive keys
     // excluded from comparison(), so an unchanged employee creates no new revision.
     ...(openingInfo&&openingInfo.source!=='saved_payslip'?{openingExemptionSource:openingInfo.source}:{}),
     ...(openingInfo?{openingExemption:openingInfo}:{}),
     ...(Object.keys(groupUsed).length||tp3Replaced?{groupOpeningExemption:{used:groupUsed,tp3Replaced}}:{}),
     // 2431c098 — a verified zero month (no Pay Item lines, saved gross and other deductions 0.00). Additive, outside comparison().
     ...(row.provenance==='zero_month'?{provenance:'zero_month'}:{})};
   const benefits=benefitsOf(basis),taxable=round(basis.pcb+benefits);
   ytdTaxable=round(ytdTaxable+taxable);ytdExempt=round(ytdExempt+exempt);ytdBenefits=round(ytdBenefits+benefits);
   const beforeNormal=previous?.normal??(object(st.pcbNonCash)?money(st.pcbNonCash.cashNormal):null);
   const beforeAdditional=previous?.additional??money(source.bonus);
   const payrollInputsChanged=round(taxable-(beforeTaxable??Number(source.gross)))!==0
    ||beforeNormal!==null&&round(Number(basis.normal)-Number(beforeNormal))!==0
    ||beforeAdditional!==null&&round(Number(basis.additional)-Number(beforeAdditional))!==0
    ||hash(previous?.exemptionUsed??(object(st.exemptionUsed)?st.exemptionUsed:{}))!==hash(basis.exemptionUsed)
    ||round(Number(previous?.lp??st.lp??0))!==round(Number(basis.lp??0))
    ||hash(nonCashInputs(previous?.pcbNonCash??st.pcbNonCash))!==hash(nonCashInputs(basis.pcbNonCash));
   months.push({payrollInputsChanged,payslipId:source.id,period:source.period,sourceHash:hashes.get(source.id)!,beforeTaxable,taxable,difference:beforeTaxable===null?null:round(taxable-beforeTaxable),beforeExempt,exempt,ytdTaxable,ytdExempt,benefits,beforeBenefits,ytdBenefits,items:basis.items,basis,...(row.provenance==='zero_month'?{provenance:'zero_month' as const}:{})});
  }
  const comparison=(basis:TaxBasisValue)=>({pcb:basis.pcb,normal:basis.normal,additional:basis.additional,exempt:basis.exempt,lp:basis.lp,nonCash:nonCashInputs(basis.pcbNonCash),exemptionUsed:basis.exemptionUsed,settings:importedTaxSettingEvidence(basis.appliedSettings),rulesState:basis.rulesState,rulesEvidence:basis.rulesEvidence,openingExemptionSource:comparableOpeningSource(basis.openingExemptionSource),items:basis.items.map(({previousTreatment,name,...item})=>item)});
  // 2431c098 — a month kept as processed is unchanged by definition; only recalculated months decide.
  const changed=months.some(month=>{if(month.provenance==='kept_as_processed')return false;const source=included.find(slip=>slip.id===month.payslipId)!,stamp=source.statutory.importedTaxBasis;const previous=effective?.get(month.payslipId)?.basis??(object(stamp)&&stamp.state==='ready'?{...validatedTaxBasis(stamp.basis),appliedSettings:stamp.settings,rulesState:stamp.rulesState,rulesEvidence:stamp.rulesEvidence}:null);return !previous||hash(comparison(previous))!==hash(comparison(month.basis));});
  const beforeTaxable=months.some(m=>m.beforeTaxable===null)?null:round(months.reduce((n,m)=>n+m.beforeTaxable!,0)),taxable=round(months.reduce((n,m)=>n+m.taxable,0)),beforeExempt=months.some(m=>m.beforeExempt===null)?null:round(months.reduce((n,m)=>n+m.beforeExempt!,0)),exempt=round(months.reduce((n,m)=>n+m.exempt,0));
  // d9ded29c — the benefit part of the totals above (display split only; the totals already include it).
  const benefitTotals={benefits:round(months.reduce((n,m)=>n+(m.benefits??0),0)),beforeBenefits:months.some(m=>m.beforeBenefits==null)?null:round(months.reduce((n,m)=>n+m.beforeBenefits!,0))};
  if(changed&&slips.some(s=>s.period>cutoff)){
   const altersAllocation=months.some(m=>Object.keys(m.basis.exemptionUsed).length>0||object(included.find(s=>s.id===m.payslipId)!.statutory.exemptionUsed)&&Object.keys(included.find(s=>s.id===m.payslipId)!.statutory.exemptionUsed as object).length>0);
   if(altersAllocation)return {...blocked('Later saved months depend on annual exemption allocation. Extend the selected final month and preview again.'),recordCount:months.length,beforeTaxable,taxable,difference:beforeTaxable===null?null:round(taxable-beforeTaxable),beforeExempt,exempt,...benefitTotals,months};
  }
  const ledgerEntries=months.flatMap(month=>object(month.basis.exemptionLedger)&&Array.isArray(month.basis.exemptionLedger.entries)?month.basis.exemptionLedger.entries as TaxBasisLedgerEntry[]:[]);
  const exemptionLedger=cache.withoutLedger?undefined:summarizeExemptionLedger(ledgerEntries,openingExemptionUsed,openingInfo?.source??null);
  return {...who,...(openingInfo?{openingExemptionSource:openingInfo.source,openingExemption:openingInfo}:{}),...(exemptionLedger?{exemptionLedger}:{}),...(pcbComparison?{pcbComparison}:{}),status:changed?'ready':'unchanged',reason:null,recordCount:months.length,beforeTaxable,taxable,difference:beforeTaxable===null?null:round(taxable-beforeTaxable),beforeExempt,exempt,...benefitTotals,months};
 }catch(error){if(error instanceof PayrollTaxBasisError||error instanceof Error&&['TaxBasisReplayError','ImportedTaxSourceError','NonCashBenefitConfigurationError'].includes(error.name))return blocked(error.message);throw error;}
}
/** Read-only replay for one authorized open-run employee. Only the exact prefix selected by payroll
 * participates. The correction workflow still owns every persisted correction and preview. */
export async function replayChangedPayrollHistoryTx(
 tx:Tx,ctx:SessionContext,prefix:readonly TaxBasisSource[],changed:readonly TaxBasisSource[],
 effective:ReadonlyMap<string,EffectiveTaxBasis>,
):Promise<ReadonlyMap<string,TaxBasisValue>>{
 const first=changed[0];
 const year=Number(first.period.slice(0,4));
 if(prefix.some(source=>source.companyId!==first.companyId||source.employmentId!==first.employmentId||Number(source.period.slice(0,4))!==year))
  fail('Payroll tax replay requires a single employee, employer and assessment year.');
 const ids=prefix.map(source=>source.id);
 const slips=await tx.execute<SourceSlip>(sql`
  select p.id,b.pay_period as period,
    (row_number() over(partition by b.pay_period order by b.batch_date,b.payroll_cycle_id,b.run_seq,b.id,p.id))::integer as "runOrder",
    p.gross_pay as gross,p.basic_salary as basic,p.allowance,p.overtime_pay as overtime,p.bonus,
    p.other_deductions as deductions,p.statutory,b.payroll_cycle_id as "cycleId",
    case when app.payroll_history_native_baseline(p.id) then null else b.history_import_attempt_id end as "historyAttemptId"
  from payslip p join payroll_batch b on b.id=p.batch_id
  where p.id=any(${uuidArray(ids)}) and p.employment_id=${first.employmentId}::uuid
    and b.company_id=${first.companyId}::uuid and b.status in ('processed','closed')
  order by b.pay_period,b.batch_date,b.payroll_cycle_id,b.run_seq,b.id,p.id`);
 if(slips.length!==ids.length)fail('The original payroll tax prefix is unavailable.');
 const missingStatutory=slips.find(slip=>!object(slip.statutory));
 if(missingStatutory)fail(`${missingStatutory.period}: original statutory payroll inputs are unavailable.`);
 const settings=await settingsTx(tx);
 const cache:SourceCache=new Map();
 cache.slips=new Map([[first.employmentId,slips]]);
 cache.sourceHashes=new Map(prefix.map(source=>[source.id,importedSourceHash(source)]));
 cache.effective=new Map(effective);
 cache.superseded=new Map();
 cache.withoutLedger=true;
 const upToMonth=Number(slips.at(-1)!.period.slice(5));
 const replay=await employeeTx(tx,ctx,{companyId:first.companyId,year,upToMonth,employmentIds:[first.employmentId]},
  {id:first.employmentId,employeeNo:'',name:''},settings,hash(settings),cache);
 if(replay.status==='blocked'||replay.status==='skipped')fail(replay.reason??'The original payroll tax inputs are unavailable.');
 const changedIds=new Set(changed.map(source=>source.id));
 const firstChangedPeriod=changed.reduce((min,source)=>source.period<min?source.period:min,first.period);
 for(const month of replay.months){
  if(changedIds.has(month.payslipId)||month.period<firstChangedPeriod)continue;
  const saved=effective.get(month.payslipId),stat=slips.find(slip=>slip.id===month.payslipId)!.statutory;
  const used=saved?.basis.exemptionUsed??stat.exemptionUsed??{};
  if(canonical(used)!==canonical(month.basis.exemptionUsed))
   fail(`${month.period}: the changed payroll inputs affect a later saved exemption allocation.`);
 }
 return new Map(replay.months.map(month=>[month.payslipId,month.basis]));
}

async function taxBasisSubjectsTx(tx:Tx,selection:TaxBasisSelection,limit:number|null=1001){
 const {companyId,year,upToMonth,employmentIds}=selection;
 const current=employmentIds===null?sql``:sql`
  union select e.id,coalesce(e.employee_code,''),p.full_name from employment e
  join person p on p.id=e.person_id and p.tenant_id=e.tenant_id
  where e.company_id=${companyId}::uuid and e.id=any(${uuidArray(employmentIds)})`;
 // Selected former/transferred employees retain original-employer history access even when the selected
 // cutoff has no slips. The current employment arm adds only explicitly requested, RLS-visible employees.
 return tx.execute<{id:string;employeeNo:string;name:string}>(sql`
  select id,"employeeNo",name from app.payroll_tax_basis_subjects(${companyId}::uuid,${employmentIds===null?year:null},${upToMonth})
  ${employmentIds===null?sql``:sql`where id=any(${uuidArray(employmentIds)})`}
  ${current} order by "employeeNo",id limit ${limit}`);
}
export async function planTaxBasisPreviewTx(tx:Tx,selection:TaxBasisSelection,chunkSize:number):Promise<TaxBasisSelection[]>{
 const subjects=await taxBasisSubjectsTx(tx,selection,null);
 if(selection.employmentIds!==null&&subjects.length!==selection.employmentIds.length){
  fail('An employee is unavailable or belongs to another company.');
 }
 const chunks:TaxBasisSelection[]=[];
 for(let i=0;i<subjects.length;i+=chunkSize){
  chunks.push({...selection,employmentIds:subjects.slice(i,i+chunkSize).map(subject=>subject.id)});
 }
 return chunks.length?chunks:[{...selection,employmentIds:[]}];
}
/** Set-wise payslip reads whose speed does not depend on which payroll tables autovacuum has reached.
 * The payslip row rule asks app.payroll_history_effective once per payslip. Its body joins the one payslip to its run, then
 * to the history records, six tables in one join list. Just after an import, with the runs analyzed and the payslips and
 * records not, PostgreSQL believed the tenant had a handful of records and started there: every payslip then read every
 * record and payslip of the import (540 payslips: about 10,000 buffers and 5 ms each, 2.8 s a statement instead of 0.1 s).
 * join_collapse_limit 3 keeps the function's first three tables (the id, its payslip, its run) as one unit that is joined
 * first, and still lets the planner order the rest. It changes how a statement is planned, never its rows, and is put back
 * before any other statement. Only statements that join at most three tables themselves may run inside. */
async function steadyPayslipReadsTx<T>(tx:Tx,read:()=>Promise<T>):Promise<T>{
 const how=(globalThis as {__steady?:string}).__steady??'8';
 if(how.includes('n'))await tx.execute(sql`select set_config('enable_seqscan','off',true)`);
 const [planner]=await tx.execute<{before:string}>(sql`select current_setting('join_collapse_limit') as before`);
 await tx.execute(sql`select set_config('join_collapse_limit',${how.replace('n','')},true)`);
 // A failed statement ends the transaction, and the setting with it: only a completed read has anything to put back.
 const value=await read();
 await tx.execute(sql`select set_config('join_collapse_limit',${planner.before},true),set_config('enable_seqscan','on',true)`);
 return value;
}
async function computeTx(tx:Tx,ctx:SessionContext,selection:TaxBasisSelection):Promise<Omit<TaxBasisPreview,'previewId'|'previewHash'|'createdAt'|'expiresAt'>>{
 const diag=(globalThis as {__taxPlan?:{explain:boolean;out:(s:string)=>void;set?:[string,string][]}}).__taxPlan;
 for(const [k,v] of diag?.set??[])await tx.execute(sql`select set_config(${k},${v},true)`);
 if(diag){const real=tx;tx=new Proxy(real,{get(t,k){if(k!=='execute'){const v=Reflect.get(t,k);return typeof v==='function'?v.bind(t):v;}
  return async(q:ReturnType<typeof sql>)=>{const head=JSON.stringify((q as unknown as {queryChunks:unknown[]}).queryChunks?.map(c=>(c as {value?:unknown}).value??'').flat().join('?')).slice(0,150);
   const at=performance.now(),rows=await t.execute(q),ms=Math.round(performance.now()-at);
   if(ms>=40)diag.out('STMT '+ms+' ms '+head);
   if(diag.explain&&ms>=250&&/^"\s*select/.test(head)){const plan=await t.execute<Record<string,string>>(sql`explain (analyze,buffers,settings) ${q}`);diag.out(plan.map(r=>Object.values(r)[0].slice(0,420)).join('\n'));}
   return rows;};}}) as Tx;}
 await permission(tx,ctx,selection.companyId);
 const [company]=await tx.execute<{name:string;country:string}>(sql`select legal_name as name,country from company where id=${selection.companyId}::uuid and archived_at is null`);if(!company)fail('Company is unavailable.');
 const settings=await settingsTx(tx);const settingsHash=hash(settings);
 const employees=await taxBasisSubjectsTx(tx,selection);
 if(selection.employmentIds!==null&&employees.length!==selection.employmentIds.length)fail('An employee is unavailable or belongs to another company.');
 if(employees.length>1000)fail('Select up to 1,000 employees per preview. Split a larger company into selected employee groups.');
 const results:TaxBasisEmployee[]=[],cache:SourceCache=new Map(),started=Date.now();
 cache.country=company.country;cache.slips=new Map(employees.map(employee=>[employee.id,[]]));cache.sourceHashes=new Map();
 cache.keepUnitemised=true;
 const allSlips:SourceSlip[]=[];
 await steadyPayslipReadsTx(tx,async()=>{
 if(employees.length){const [budget]=await tx.execute<{bytes:string}>(sql`select coalesce(sum(pg_column_size(p.statutory)),0)::text as bytes from payslip p join payroll_batch b on b.id=p.batch_id where p.employment_id=any(${uuidArray(employees.map(employee=>employee.id))}) and b.company_id=${selection.companyId}::uuid and b.pay_period like ${selection.year+'-%'} and b.status in ('processed','closed')`);if(Number(budget.bytes)>64*1024*1024)fail('The saved payroll sources exceed the preview budget. Select a smaller employee group.');}
 // Page saved sources set-wise, rather than issuing an employee/month query for every subject.
 for(let offset=0;employees.length;offset+=500){
  const page=await tx.execute<SourceSlip&{employmentId:string}>(sql`select p.id,p.employment_id as "employmentId",b.pay_period as period,(row_number() over(partition by p.employment_id,b.pay_period order by b.batch_date,b.payroll_cycle_id,b.run_seq,b.id,p.id))::integer as "runOrder",p.gross_pay as gross,p.basic_salary as basic,p.allowance,p.overtime_pay as overtime,p.bonus,p.other_deductions as deductions,p.statutory,case when app.payroll_history_native_baseline(p.id) then null else b.history_import_attempt_id end as "historyAttemptId",b.payroll_cycle_id as "cycleId" from payslip p join payroll_batch b on b.id=p.batch_id where p.employment_id=any(${uuidArray(employees.map(employee=>employee.id))}) and b.company_id=${selection.companyId}::uuid and b.pay_period like ${selection.year+'-%'} and b.status in ('processed','closed') order by p.employment_id,b.pay_period,b.batch_date,b.payroll_cycle_id,b.run_seq,b.id,p.id limit 500 offset ${offset}`);
  for(const slip of page){cache.slips!.get(slip.employmentId)!.push(slip);allSlips.push(slip);}
  if(page.length<500)break;
 }
 });
 const attempts=[...new Set(allSlips.map(slip=>slip.historyAttemptId).filter((id):id is string=>!!id))];
 if(attempts.length){
  const [size]=await tx.execute<{bytes:string}>(sql`select coalesce(sum(octet_length(source_content)),0)::text as bytes from payroll_history_import_attempt where id=any(${uuidArray(attempts)})`);
  if(Number(size.bytes)>64*1024*1024)fail('The retained import sources exceed the preview budget. Select a smaller employee group.');
  for(let offset=0;offset<attempts.length;offset+=25){
   const page=await tx.execute<{id:string;name:string;content:Buffer;sourceHash:string;rows:HistoryRevisionRow[]}>(sql`select id,source_name as name,source_content as content,source_hash as "sourceHash",plan->'rows' as rows from payroll_history_import_attempt where id=any(${uuidArray(attempts.slice(offset,offset+25))}) order by id`);
   for(const retained of page){if(createHash('sha256').update(retained.content).digest('hex')!==retained.sourceHash)fail('A retained import source is unavailable or changed.');cache.set(retained.id,{retained,rows:await parsePayrollHistorySource(retained.name,retained.content)});}
  }
 }
 // One set-wise opening read for every subject with saved history in the year (SCALE rule 2).
 cache.openings=await readTaxOpeningRowsTx(tx,ctx,selection.year,employees.filter(employee=>cache.slips?.get(employee.id)?.length).map(employee=>employee.id));
 // 4ce2c481 — the group openings for every subject with saved history, set-wise (bounded statements, SCALE rule 2).
 const cutoffPeriod=selection.year+'-'+String(selection.upToMonth).padStart(2,'0');
 cache.group=await recalcGroupOpeningsTx(tx,selection,employees.flatMap(employee=>{const periods=(cache.slips?.get(employee.id)??[]).map(slip=>slip.period).filter(period=>period<=cutoffPeriod).sort();return periods.length?[{id:employee.id,first:periods[0],last:periods[periods.length-1]}]:[];}));
 cache.rulesStates=await importedTaxRulesStatesTx(tx,[...new Set(allSlips.map(slip=>slip.period))]);
 const sourceRead=await steadyPayslipReadsTx(tx,()=>createTaxBasisPreviewReadTx(tx,ctx,allSlips.map(slip=>slip.id)));
 cache.sourceHashes=sourceRead.sourceHashes;
 cache.effective=null;
 try{cache.effective=await sourceRead.readEffective();}catch(error){if(!(error instanceof PayrollTaxBasisError)||!error.message.startsWith('Saved payroll changed')&&!error.message.startsWith('Imported wage inputs require review'))throw error;}
 cache.superseded=await steadyPayslipReadsTx(tx,()=>supersededTaxBasisRowsTx(tx,allSlips.map(slip=>slip.id)));
 for(const who of employees){if(Date.now()-started>25000)fail('The preview timed out while reviewing saved payroll. Generate a fresh preview. If it happens again, contact support.');results.push(await employeeTx(tx,ctx,selection,who,settings,settingsHash,cache));}
 const ready=results.filter(r=>r.status==='ready');
 const sum=(key:'beforeTaxable'|'taxable'|'beforeExempt'|'exempt')=>ready.some(r=>r[key]===null)?null:round(ready.reduce((n,r)=>n+r[key]!,0));
 const beforeTaxable=sum('beforeTaxable'),taxable=sum('taxable');
 const skippedCount=results.filter(r=>r.status==='skipped').length;
 return {companyId:selection.companyId,companyName:company.name,year:selection.year,upToMonth:selection.upToMonth,selection:selection.employmentIds===null?'all':'selected',settingsHash,totals:{beforeTaxable,taxable,difference:beforeTaxable===null||taxable===null?null:round(taxable-beforeTaxable),beforeExempt:sum('beforeExempt'),exempt:sum('exempt')},eligibleCount:ready.length,unchangedCount:results.filter(r=>r.status==='unchanged').length,blockedCount:results.filter(r=>r.status==='blocked').length,...(skippedCount?{skippedCount}:{}),recordCount:ready.reduce((n,r)=>n+r.recordCount,0),employees:results};
}
export type TaxBasisSubject={id:string;companyId:string;employeeNo:string;name:string};
export type TaxBasisSubjectCursor={employeeNo:string;companyId:string;id:string};
const TAX_BASIS_SEARCH_LIMIT=30;
/** C-collation order of the employee search, matching both statements' ORDER BY: Employee ID, company, employment. */
const subjectOrder=(a:TaxBasisSubject,b:TaxBasisSubject)=>a.employeeNo<b.employeeNo?-1:a.employeeNo>b.employeeNo?1:a.companyId<b.companyId?-1:a.companyId>b.companyId?1:a.id<b.id?-1:a.id>b.id?1:0;
/** Board 8a648e1b — Selected Employees' search, replacing the preload of every past employee (owner approval,
 * 17 December 2026). Two set-based statements in one transaction, merged and cut to 30 lines:
 *  · current employments of the permitted companies, under row security (they may have no saved payroll yet);
 *  · the history part, app.payroll_tax_basis_subject_search (migration 10120): an employment with each permitted company
 *    that paid it an effective processed or closed payslip, so a leaver or an employee who moved company is found under
 *    the company that paid them (the historical picker stays the authority for original-employer records).
 * companyIds null searches every company the caller may view and recalculate; a list only narrows that set (each
 * statement computes the permitted companies itself, once). Each employment stays its own line with its own company:
 * the same Employee ID in two companies is two lines, never merged. Keyset paged by (Employee ID, company, employment). */
export async function searchCurrentTaxBasisEmployees(ctx:SessionContext,companyIds:string[]|null,query:string,after:TaxBasisSubjectCursor|null=null):Promise<TaxBasisSubject[]>{
 const term=query.trim().slice(0,120).toLowerCase();
 if(term.length<2||companyIds!==null&&(!Array.isArray(companyIds)||!companyIds.length||companyIds.length>500||companyIds.some(id=>!uuid.test(id))))return [];
 if(after&&(typeof after.employeeNo!=='string'||after.employeeNo.length>200||!uuid.test(after.companyId)||!uuid.test(after.id)))return [];
 assertModuleGate(ctx,'payroll');
 return withTenant(ctx,async tx=>{
  await lockPayrollHistoryReadTx(tx,ctx.tenantId);
  const current=await tx.execute<TaxBasisSubject>(sql`
   with permitted as materialized (
    select id from company where tenant_id=${ctx.tenantId}::uuid ${companyIds===null?sql``:sql`and id=any(${uuidArray(companyIds)})`} and archived_at is null
     and app.payroll_tax_basis_permission(id,'payroll.tax-basis.view')
     and app.payroll_tax_basis_permission(id,'payroll.tax-basis.recalculate')
   )
   select e.id,e.company_id as "companyId",coalesce(e.employee_code,'') as "employeeNo",p.full_name as name
    from permitted c join employment e on e.company_id=c.id
    join person p on p.id=e.person_id and p.tenant_id=e.tenant_id
    where e.tenant_id=${ctx.tenantId}::uuid
     and (position(${term} in lower(coalesce(e.employee_code,'')))>0 or position(${term} in lower(p.full_name))>0)
     ${after?sql`and (coalesce(e.employee_code,'') collate "C",e.company_id,e.id)>(${after.employeeNo} collate "C",${after.companyId}::uuid,${after.id}::uuid)`:sql``}
    order by coalesce(e.employee_code,'') collate "C",e.company_id,e.id limit ${TAX_BASIS_SEARCH_LIMIT}`);
  const historical=await tx.execute<TaxBasisSubject>(sql`
   select id,company_id as "companyId",employee_no as "employeeNo",name
    from app.payroll_tax_basis_subject_search(${companyIds===null?sql`null::uuid[]`:uuidArray(companyIds)},${term}::text,${after?.employeeNo??null}::text,${after?.companyId??null}::uuid,${after?.id??null}::uuid,${TAX_BASIS_SEARCH_LIMIT}::integer)`);
  const lines=new Map([...current,...historical].map(row=>[row.id+':'+row.companyId,{id:row.id,companyId:row.companyId,employeeNo:row.employeeNo,name:row.name}]));
  return [...lines.values()].sort(subjectOrder).slice(0,TAX_BASIS_SEARCH_LIMIT);
 });
}
/** Board 8a648e1b — the name line of an employee a link pre-selects (Draft payroll's "review income tax" link), since
 * nothing is preloaded any more: one row under row security, only for a company the caller may view and recalculate. */
export async function taxBasisLinkedEmployee(ctx:SessionContext,companyId:string,employmentId:string):Promise<TaxBasisSubject|null>{
 if(!uuid.test(companyId)||!uuid.test(employmentId))return null;
 assertModuleGate(ctx,'payroll');
 return withTenant(ctx,async tx=>{
  const [row]=await tx.execute<TaxBasisSubject>(sql`
   select e.id,c.id as "companyId",coalesce(e.employee_code,'') as "employeeNo",p.full_name as name
    from company c join employment e on e.id=${employmentId}::uuid and e.tenant_id=c.tenant_id
    join person p on p.id=e.person_id and p.tenant_id=e.tenant_id
    where c.id=${companyId}::uuid and c.tenant_id=${ctx.tenantId}::uuid and c.archived_at is null
     and app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.view')
     and app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.recalculate')`);
  return row?{id:row.id,companyId:row.companyId,employeeNo:row.employeeNo,name:row.name}:null;
 },{readOnlySnapshot:true});
}
export async function taxBasisOptions(ctx:SessionContext){return withTenant(ctx,async tx=>{
 await lockPayrollHistoryReadTx(tx,ctx.tenantId);
 assertModuleGate(ctx,'payroll');
 // Board 8a648e1b — each company's years with processed or closed payroll (never a draft, pending or failed run), so the
 // screen offers the years of the companies selected. Same statement: one row per company the caller may view.
 const companies=await tx.execute<{id:string;name:string;code:string|null;canRecalculate:boolean;years:number[]}>(sql`select c.id,c.legal_name as name,nullif(btrim(c.company_label),'') as code,app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.recalculate') as "canRecalculate",
  coalesce((select array_agg(distinct left(pb.pay_period,4)::integer order by left(pb.pay_period,4)::integer desc) from payroll_batch pb where pb.company_id=c.id and pb.status in ('processed','closed')),'{}'::integer[]) as years
  from company c where c.archived_at is null and app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.view') order by c.legal_name,c.id`);
 const canRecalculate=companies.some(company=>company.canRecalculate);if(!companies.length)fail('Income-tax recalculation access is unavailable.');
 // Board 8a648e1b — no employee is preloaded (the 500-row page loop is gone): Selected Employees searches
 // (searchCurrentTaxBasisEmployees), and the page adds only the employees a link or a retry pre-selects.
 const employees:TaxBasisSubject[]=[];
 const years=[...new Set(companies.flatMap(company=>company.years))].sort((a,b)=>b-a);return {companies:[...companies],employees,years,canRecalculate};
 });}
/** The preview computes in one read-only snapshot with no tenant-wide lock: everything it reads is committed
 * whole by its writers (a history import or revert, a correction employee), so a snapshot sees each of them all or
 * nothing, exactly as the shared history barrier made it before, and the database refuses any write in it. Only
 * the preview record is then saved, in a short transaction that rechecks the caller's authority on the primary.
 * Confirming still recomputes the selection under the history and Access write locks and refuses a preview whose
 * figures no longer match, so a change between the snapshot and the confirmation is never applied. */
export async function calculateTaxBasisPreview(ctx:SessionContext,selection:TaxBasisSelection,options:{allowEmptySelection?:boolean}={}):Promise<TaxBasisPreview>{
 validateSelection(selection,options.allowEmptySelection);
 const {computed,group}=await withTenant(ctx,async tx=>{await permission(tx,ctx,selection.companyId,true);const computed=await computeTx(tx,ctx,selection);return {computed,group:await taxBasisGroupOpeningTx(tx,selection,computed.employees)};},{readOnlySnapshot:true});
 const previewId=randomUUID(),createdAt=new Date().toISOString(),expiresAt=new Date(Date.now()+15*60000).toISOString();
 // 4ce2c481 — the group section is attached AFTER the hash: it is display only and decides nothing a confirmation applies.
 const previewHash=hash({selection,computed});
 return {...computed,employees:computed.employees.map(employee=>group.has(employee.id)?{...employee,groupOpening:group.get(employee.id)}:employee),previewId,previewHash,createdAt,expiresAt};
}
/**
 * Board 4ce2c481 — "Year to date from other group companies", per previewed employee: what live payroll now takes from
 * the group's other companies as a previous-employer opening, through the same definer (totals per company and month;
 * the caller needs payroll administration of the selected company, which `permission` has already required). The
 * months counted are those before the employee's latest month here in the selected range, so a company the person
 * moved to LATER is never shown as earlier history. Limits come from the assessment year's verified rules. One
 * statement for the preview (SCALE rule 2). Read only; corrections stay per original employer (ADR-0167).
 */
async function taxBasisGroupOpeningTx(tx:Tx,selection:TaxBasisSelection,employees:readonly TaxBasisEmployee[]):Promise<Map<string,TaxBasisGroupOpening>>{
 const out=new Map<string,TaxBasisGroupOpening>();
 if(!employees.length)return out;
 const cutoff=selection.year+'-'+String(selection.upToMonth).padStart(2,'0');
 const openings=await groupTaxOpeningTx(tx,{runCompanyId:selection.companyId,payPeriod:cutoff,employmentIds:employees.map(employee=>employee.id)});
 if(!openings.size)return out;
 const [company]=await tx.execute<{country:string}>(sql`select country from company where id=${selection.companyId}::uuid`);
 const pack=company?requirePackFor(company.country):null;
 const resolved=pack?await pack.payroll.loadRulesetResolved(tx,{asOf:cutoff+'-01'}).catch(()=>null):null;
 const tables=(resolved?.ruleset as unknown as {pcbExemptions?:{pcb?:Record<string,number>;lp?:Record<string,number>}}|undefined)?.pcbExemptions;
 const capOf=(code:string):number|null=>{const cap=tables?.pcb?.[code]??tables?.lp?.[code];return typeof cap==='number'&&cap>0&&cap<9999999?cap:null;};
 for(const employee of employees){
  const opening=openings.get(employee.id);if(!opening)continue;
  const last=employee.months.reduce<string>((latest,month)=>month.period>latest?month.period:latest,'');
  const months=opening.months.filter(month=>!last||month.period<last||month.period===cutoff&&last===cutoff);
  if(!months.length)continue;
  const used=new Map<string,number>();
  for(const month of months)for(const [code,amount] of Object.entries(month.exemptionUsed))used.set(code,round((used.get(code)??0)+amount));
  out.set(employee.id,{tp3:opening.tp3,
   companies:summarizeGroupTaxOpening(months).map(c=>({companyId:c.companyId,companyName:c.companyName,periods:c.periods,sources:c.sources,taxable:c.y,pcb:c.pcb,epf:c.epf,zakat:c.zakat,exemptionUsed:Object.entries(c.exemptionUsed).map(([code,amount])=>({code,used:amount}))})),
   months:months.map(month=>({companyId:month.companyId,companyName:month.companyName,period:month.period,fingerprint:hash(month)})),
   limits:[...used].sort(([a],[b])=>a.localeCompare(b)).map(([code,amount])=>{const cap=capOf(code);return {code,cap,used:amount,remaining:cap===null?null:round(Math.max(0,cap-amount))};}),
   missing:months.filter(month=>month.unusable).map(month=>({companyName:month.companyName,period:month.period}))});
 }
 return out;
}
export async function saveTaxBasisPreviewTx(tx:Tx,ctx:SessionContext,selection:TaxBasisSelection,preview:TaxBasisPreview){
 await permission(tx,ctx,selection.companyId,true);
 await tx.execute(sql`insert into payroll_tax_basis_preview(id,tenant_id,company_id,created_by,preview,selection,preview_hash,expires_at) values(${preview.previewId}::uuid,${ctx.tenantId}::uuid,${selection.companyId}::uuid,${ctx.userId!}::uuid,${JSON.stringify(preview)}::jsonb,${JSON.stringify(selection)}::jsonb,${preview.previewHash},${preview.expiresAt}::timestamptz)`);
 return preview;
}
export async function previewTaxBasisRecalculation(ctx:SessionContext,selection:TaxBasisSelection,options:{allowEmptySelection?:boolean}={}):Promise<TaxBasisPreview>{
 const preview=await calculateTaxBasisPreview(ctx,selection,options);
 return withTenant(ctx,tx=>saveTaxBasisPreviewTx(tx,ctx,selection,preview));
}
/** Everything a selection's recomputation reads, as one digest: the Pay Item settings, the subjects, the company,
 * the assessment year's verified rules, and every payslip and run of the company in that year (row versions), with
 * the income-tax corrections and imported history snapshots and revisions on them. Read set-wise, under the caller's
 * row security, so the batch can open after a short check instead of a full recomputation under the write locks. */
async function taxBasisInputsDigestTx(tx:Tx,ctx:SessionContext,selection:TaxBasisSelection,laps?:TaxBasisLaps){
 const settings=await lap(laps,'settings',()=>settingsTx(tx));
 const subjects=await lap(laps,'subjects',()=>tx.execute<{id:string}>(sql`select id,"employeeNo",name from app.payroll_tax_basis_subjects(${selection.companyId}::uuid,${selection.year},${selection.upToMonth}) order by id`));
 const selectedSubjects=selection.employmentIds===null?[]:await lap(laps,'selectedSubjects',()=>taxBasisSubjectsTx(tx,selection));
 const [company]=await tx.execute<{country:string;row:string}>(sql`select country,legal_name||':'||coalesce(archived_at::text,'')||':'||xmin::text as row from company where id=${selection.companyId}::uuid`);
 const pack=company?requirePackFor(company.country):null;const rules:unknown[]=[];
 if(pack?.payroll.replayTaxBasis)for(let month=1;month<=selection.upToMonth;month++){
  const period=`${selection.year}-${String(month).padStart(2,'0')}`;
  rules.push(hash(await lap(laps,'rules',()=>pack.payroll.loadRulesetResolved(tx,{asOf:period+'-01'})).catch((error:unknown)=>({unavailable:error instanceof Error?error.message:String(error)}))));
 }
 // Set-wise under the same authority (migration 7170): the reader's row security ran the payslip policy stack once per
 // tax-basis revision and held the locks for 18-37 s on production; the definer returns the same digest of the same rows.
 const [rows]=await lap(laps,'sourceRows',()=>tx.execute<{d:string}>(sql`select app.payroll_tax_basis_source_digest(${selection.companyId}::uuid,${selection.year}::integer) as d`));
 // The opening source, TP3 identity/revision, projection and declared answer invalidate a preview when any of them changes.
 const openings=[...(await lap(laps,'openingEvidence',()=>readTaxOpeningRowsTx(tx,ctx,selection.year,(selection.employmentIds===null?subjects:selectedSubjects).map(subject=>subject.id)))).values()].map(taxOpeningDigestRow);
 // 4ce2c481 — the other group companies' months up to the cutoff open the ledger too, so a change there forces a fresh preview.
 const group=[...(await lap(laps,'groupOpening',()=>groupTaxOpeningTx(tx,{runCompanyId:selection.companyId,payPeriod:selection.year+'-'+String(selection.upToMonth).padStart(2,'0'),employmentIds:(selection.employmentIds===null?subjects:selectedSubjects).map(subject=>subject.id)}))).values()].sort((a,b)=>a.employmentId.localeCompare(b.employmentId));
 return hash({settings,subjects:[...subjects],selectedSubjects:[...selectedSubjects],company:company?.row??null,rules,rows:rows?.d??null,openings,...(group.length?{group}:{})});
}
async function recordEventTx(tx:Tx,ctx:SessionContext,batchId:string,companyId:string,kind:string,detail:unknown={},employmentId:string|null=null){await tx.execute(sql`insert into payroll_tax_basis_event(tenant_id,company_id,batch_id,employment_id,actor_id,kind,detail) values(${ctx.tenantId}::uuid,${companyId}::uuid,${batchId}::uuid,${employmentId}::uuid,${ctx.userId!}::uuid,${kind},${JSON.stringify(detail)}::jsonb)`);}
/** Board 2431c098 — the months kept as processed across a batch's completed employees, summed once when the batch
 * finishes and kept on its final event, so Recalculation history can count them without reading every employee's
 * result. */
const keptMonthTotal=sql`coalesce(sum(jsonb_array_length(jsonb_path_query_array(detail,${'$.months[*] ? (@.provenance == "kept_as_processed")'}::jsonpath))),0)::integer`;
const keptMonthDetail=(kept:number)=>kept>0?{keptMonths:kept}:{};
type PreviewInput={previewId:string;previewHash:string};
type StoredPreview={preview:TaxBasisPreview;selection:TaxBasisSelection;previewHash:string;expired:boolean};
type OpenedTaxBasisBatch=StoredPreview&{id:string;existing:boolean};
const historyChanged=TAX_BASIS_HISTORY_CHANGED;

async function loadTaxBasisPreviewTx(tx:Tx,ctx:SessionContext,input:PreviewInput,lock:boolean,groupReviewed:boolean){
 const [stored]=await tx.execute<StoredPreview>(sql`select preview,selection,preview_hash as "previewHash",expires_at<now() as expired from payroll_tax_basis_preview where id=${input.previewId}::uuid and created_by=${ctx.userId??null}::uuid ${lock?sql`for update`:sql``}`);
 if(!stored||stored.previewHash!==input.previewHash)fail('The recalculation preview is unavailable.');
 await permission(tx,ctx,stored.selection.companyId,true);
 const [existing]=await tx.execute<{id:string}>(sql`select id from payroll_tax_basis_batch where preview_id=${input.previewId}::uuid`);
 if(!existing&&stored.expired&&!groupReviewed)fail('The preview expired. Preview the recalculation again.');
 return {stored,existing:existing?.id??null};
}

async function calculateTaxBasisConfirmation(ctx:SessionContext,input:PreviewInput,groupReviewed:boolean){
 if(!uuid.test(input.previewId)||!/^[a-f0-9]{64}$/.test(input.previewHash))fail('Choose a valid recalculation preview.');
 return withTenant(ctx,async tx=>{
  const {stored,existing}=await loadTaxBasisPreviewTx(tx,ctx,input,false,groupReviewed);
  if(existing)return {stored,existing,digest:''};
  const fresh=await computeTx(tx,ctx,stored.selection);
  if(hash({selection:stored.selection,computed:fresh})!==stored.previewHash)fail(historyChanged);
  if(!stored.preview.eligibleCount){
   if(groupReviewed)return {stored,existing:null,digest:null};
   fail('There are no eligible changed employees to recalculate.');
  }
  return {stored,existing:null,digest:await taxBasisInputsDigestTx(tx,ctx,stored.selection)};
 },{readOnlySnapshot:true});
}

async function openTaxBasisBatchTx(tx:Tx,ctx:SessionContext,input:PreviewInput,digest:string,groupReviewed:boolean,runId:string|null=null):Promise<OpenedTaxBasisBatch|null>{
 const laps:TaxBasisLaps={},started=performance.now();let lockedAt=started,outcome='opened';
 try{
  await lap(laps,'historyLockWait',()=>lockPayrollHistoryWriteTx(tx,ctx.tenantId));
  lockedAt=performance.now(); // every payroll page waits from here: the module gate reads payroll history shared
  await lap(laps,'accessLockWait',()=>lockAccessConfigurationWriteTx(tx,ctx.tenantId));
  const {stored,existing}=await lap(laps,'loadPreview',()=>loadTaxBasisPreviewTx(tx,ctx,input,true,groupReviewed));
  if(existing){outcome='existing';return {...stored,id:existing,existing:true};}
  if(await taxBasisInputsDigestTx(tx,ctx,stored.selection,laps)!==digest){outcome='changed';return null;}
  const id=randomUUID();
  await tx.execute(sql`insert into payroll_tax_basis_batch(id,tenant_id,company_id,preview_id,created_by,run_id) values(${id}::uuid,${ctx.tenantId}::uuid,${stored.selection.companyId}::uuid,${input.previewId}::uuid,${ctx.userId!}::uuid,${runId}::uuid)`);
  await recordEventTx(tx,ctx,id,stored.selection.companyId,'pending');
  return {...stored,id,existing:false};
 }catch(error){outcome='refused';throw error;}
 finally{reportSlowTaxBasisOpening(input.previewId,outcome,Math.round(performance.now()-lockedAt),Math.round(performance.now()-started),laps);}
}

/** `runId` is the grouped confirmation bulk job: it only groups this run's employee-group batches per company on the
 * Recalculation history page (a16382b4, migration 7120). It grants nothing and is never read for authority. */
export async function prepareReviewedTaxBasisConfirmation(ctx:SessionContext,input:PreviewInput,runId:string|null=null){
 if(runId!==null&&!uuid.test(runId))fail('Choose a valid recalculation batch.');
 const {digest}=await calculateTaxBasisConfirmation(ctx,input,true);
 return async (tx:Tx):Promise<{id:string|null}>=>{
  if(digest===null){
   await loadTaxBasisPreviewTx(tx,ctx,input,false,true);
   return {id:null};
  }
  const opened=await openTaxBasisBatchTx(tx,ctx,input,digest,true,runId);
  if(!opened)fail(historyChanged);
  return {id:opened.id};
 };
}

/** Board d5dca0c1 — what changed for an out-of-date employee. Group changes name the other company and month: only on a
 * mismatch, one bounded group read for this one employee, inside its already-locked transaction (SCALE rule 2). */
async function describeOutdatedTx(tx:Tx,selection:TaxBasisSelection,reviewed:TaxBasisEmployee,fresh:TaxBasisEmployee):Promise<TaxBasisDrift[]>{
 const changes=describeTaxBasisDrift(reviewed,fresh);
 if(!changes.some(change=>change.area==='group'))return changes;
 const group=describeGroupOpeningDrift(reviewed.groupOpening,(await taxBasisGroupOpeningTx(tx,selection,[fresh])).get(fresh.id));
 return [...group.length?group:[{area:'group' as const}],...changes.filter(change=>change.area!=='group')];
}
async function executeTaxBasisRecalculation(ctx:SessionContext,input:PreviewInput,options:{resume?:boolean;budgetMs?:number}={}):Promise<{id:string}>{
 const {resume=false,budgetMs=40000}=options;
 // Recompute in a read-only snapshot. Under the writer locks, use the digest to check that its inputs still match.
 let opened:OpenedTaxBasisBatch|null=null;
 for(let round=0;!opened;round++){
  const snapshot=await calculateTaxBasisConfirmation(ctx,input,false);
  if(snapshot.existing){opened={...snapshot.stored,id:snapshot.existing,existing:true};break;}
  if(snapshot.digest===null)fail('There are no eligible changed employees to recalculate.');
  const digest=snapshot.digest;
  opened=await withTenant(ctx,tx=>openTaxBasisBatchTx(tx,ctx,input,digest,false));
  if(!opened&&round>=2)fail(historyChanged);
 }
 if(opened.existing&&!resume)return {id:opened.id};
 const processed=await withTenant(ctx,async tx=>{await permission(tx,ctx,opened.selection.companyId,true);return tx.execute<{kind:string;employmentId:string|null}>(sql`select kind,employment_id as "employmentId" from payroll_tax_basis_event where batch_id=${opened.id}::uuid`);});
 if(processed.some(e=>['completed','completed_with_errors','failed'].includes(e.kind)))return {id:opened.id};
 const done=new Set(processed.filter(e=>e.employmentId).map(e=>e.employmentId));
 const chunk=opened.preview.employees.filter(e=>e.status==='ready'&&!done.has(e.id)).slice(0,50),started=Date.now(),cache:SourceCache=new Map();
 cache.keepUnitemised=true;
 // Each employee/year commits with all correction rows and its audit event, or none of them.
 for(const reviewed of chunk){if(Date.now()-started>budgetMs)break;
  try{await withTenant(ctx,async tx=>{
   await lockPayrollHistoryWriteTx(tx,ctx.tenantId);await lockAccessConfigurationWriteTx(tx,ctx.tenantId);await permission(tx,ctx,opened.selection.companyId,true);
   await tx.execute(sql`select id from payroll_tax_basis_batch where id=${opened.id}::uuid for update`);
   const prior=await tx.execute(sql`select id from payroll_tax_basis_event where batch_id=${opened.id}::uuid and ((employment_id=${reviewed.id}::uuid and kind in ('employee_completed','employee_failed')) or kind in ('completed','completed_with_errors','failed'))`);if(prior.length)return;
   const settings=await settingsTx(tx,true);
   cache.rules=new Map();cache.codes=undefined;cache.rulesStates=undefined;
   const fresh=await employeeTx(tx,ctx,opened.selection,{id:reviewed.id,name:reviewed.name,employeeNo:reviewed.employeeNo},settings,opened.preview.settingsHash,cache);
   // d5dca0c1 — a genuine problem that stops the calculation stays a failure, with the employee's own named reason (a
   // refreshed preview would only hold the employee again until it is fixed).
   if(fresh.status==='blocked'||fresh.status==='skipped')fail(fresh.reason??'The employee could not be recalculated. Review the source before retrying.');
   if(hash(settings)!==opened.preview.settingsHash)throw new TaxBasisPreviewOutdatedError([{area:'settings'}]);
   // d5dca0c1 — compare only the decision figures. The reviewed employee comes from the SAVED preview, which also carries
   // the display-only sections attached after the preview hash (groupOpening); the fresh recomputation never has them.
   if(hash(taxBasisDecision(fresh))!==hash(taxBasisDecision(reviewed)))throw new TaxBasisPreviewOutdatedError(await describeOutdatedTx(tx,opened.selection,reviewed,fresh));
   await recordEventTx(tx,ctx,opened.id,opened.selection.companyId,'processing');
   // 2431c098 — a month kept as processed keeps its saved basis: no revision is written for it. The audit event below
   // records it (month, figures used and where they came from) with the confirming user and time.
   const written=reviewed.months.filter(month=>month.provenance!=='kept_as_processed');
   const ordinals=written.length?await tx.execute<{id:string;ordinal:number}>(sql`select payslip_id as id,max(ordinal)::integer as ordinal from payroll_tax_basis_revision where payslip_id=any(${uuidArray(written.map(month=>month.payslipId))}) group by payslip_id`):[];
   const next=new Map(ordinals.map(row=>[row.id,row.ordinal+1]));
   if(written.length)await tx.execute(sql`insert into payroll_tax_basis_revision(tenant_id,company_id,employment_id,payslip_id,period,source_hash,ordinal,batch_id,basis,supersedes) values ${sql.join(written.map(month=>sql`(${ctx.tenantId}::uuid,${opened.selection.companyId}::uuid,${reviewed.id}::uuid,${month.payslipId}::uuid,${month.period},${month.sourceHash},${next.get(month.payslipId)??1},${opened.id}::uuid,${JSON.stringify(month.basis)}::jsonb,${uuidArray(month.basis.supersedes as string[])})`),sql`, `)}`);
   const firstChanged=reviewed.months.filter(m=>m.payrollInputsChanged).map(m=>m.period).sort()[0];
   if(firstChanged){
    const impacted=await tx.execute<{id:string}>(sql`select distinct b.id from payroll_batch b join payslip p on p.batch_id=b.id join pay_period period on period.id=b.pay_period_id
     where b.tenant_id=${ctx.tenantId}::uuid and b.company_id=${opened.selection.companyId}::uuid and p.employment_id=${reviewed.id}::uuid
      and b.status in ('processed','processing') and period.status='open' and b.pay_period>=${firstChanged} and b.pay_period like ${opened.selection.year+'-%'} and b.history_import_attempt_id is null order by b.id`);
    for(const target of impacted){await markBatchNeedsRecalc(tx,ctx,{batchId:target.id,employmentIds:[reviewed.id],category:'statutory'});await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'payroll-batch',aggregateId:target.id,eventType:'payroll-batch.tax-basis-recalc-required',actor:actorOf(ctx),subjectEmploymentId:reviewed.id,payload:{taxBasisBatchId:opened.id,employmentId:reviewed.id,sourcePeriod:firstChanged}});}
   }
   // 02e2e6f6 — the runs that held this employee for income tax review (no payslip, so not marked above) are told, where
   // nothing else holds them now: the employee moves from "held for income tax review" to Reprocess Required.
   await resolveTaxHoldsTx(tx,ctx,{companyId:opened.selection.companyId,year:opened.selection.year,employmentId:reviewed.id,taxBasisBatchId:opened.id});
   const kept=taxBasisKeptMonths(reviewed).map(month=>({payslipId:month.payslipId,period:month.period,taxable:month.taxable,exempt:month.exempt,source:month.keptSource??null}));
   await recordEventTx(tx,ctx,opened.id,opened.selection.companyId,'employee_completed',reviewed,reviewed.id);await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'payroll-tax-basis',aggregateId:opened.id,eventType:'payroll.tax-basis.corrected',actor:actorOf(ctx),subjectEmploymentId:reviewed.id,payload:{companyId:opened.selection.companyId,year:opened.selection.year,upToMonth:opened.selection.upToMonth,recordCount:reviewed.recordCount,previewHash:input.previewHash,...(kept.length?{keptAsProcessed:kept}:{})}});
  });}catch(error){
   // Failed employee transactions are rolled back; the failure remains a separate durable outcome. d5dca0c1 — an
   // out-of-date preview is recorded under the same event kind (CHECK in migration 0874) with outcome 'preview_outdated'
   // and what changed; readers show it as "Preview out of date", never as Failed.
   const outdated=error instanceof TaxBasisPreviewOutdatedError?{outcome:'preview_outdated' as const,changes:error.changes}:{};
   await withTenant(ctx,async tx=>{await lockPayrollHistoryWriteTx(tx,ctx.tenantId);await lockAccessConfigurationWriteTx(tx,ctx.tenantId);await permission(tx,ctx,opened.selection.companyId,true);const already=await tx.execute(sql`select id from payroll_tax_basis_event where batch_id=${opened.id}::uuid and ((employment_id=${reviewed.id}::uuid and kind in ('employee_completed','employee_failed')) or kind in ('completed','completed_with_errors','failed'))`);if(already.length)return;await recordEventTx(tx,ctx,opened.id,opened.selection.companyId,'employee_failed',{...reviewed,status:'failed',reason:error instanceof PayrollTaxBasisError?error.message:'The employee could not be recalculated. Review the source before retrying.',...outdated},reviewed.id);});
  }
 }
 await withTenant(ctx,async tx=>{await lockPayrollHistoryWriteTx(tx,ctx.tenantId);await lockAccessConfigurationWriteTx(tx,ctx.tenantId);await permission(tx,ctx,opened.selection.companyId,true);const terminal=await tx.execute(sql`select id from payroll_tax_basis_event where batch_id=${opened.id}::uuid and kind in ('completed','completed_with_errors','failed')`);if(terminal.length)return;const [counts]=await tx.execute<{ok:number;kept:number}>(sql`select count(distinct employment_id)::integer as ok,${keptMonthTotal} as kept from payroll_tax_basis_event where batch_id=${opened.id}::uuid and kind='employee_completed'`);const total=opened.preview.eligibleCount;const [processed]=await tx.execute<{count:number}>(sql`select count(distinct employment_id)::integer as count from payroll_tax_basis_event where batch_id=${opened.id}::uuid and kind in ('employee_completed','employee_failed')`);if(processed.count<total)return;await recordEventTx(tx,ctx,opened.id,opened.selection.companyId,counts.ok===total?'completed':counts.ok?'completed_with_errors':'failed',keptMonthDetail(counts.kept));});return {id:opened.id};
}
export async function listTaxBasisBatches(ctx:SessionContext,requestedId?:string):Promise<TaxBasisBatch[]>{
 return withTenant(ctx,async tx=>{
  const rows=await tx.execute<{id:string;companyId:string;preview:TaxBasisPreview;createdAt:string;actorName:string}>(sql`
   with listed as (
    select b.id,b.company_id,p.preview,b.created_at,b.created_by
    from payroll_tax_basis_batch b join payroll_tax_basis_preview p on p.id=b.preview_id
    ${requestedId?sql`where b.id=${requestedId}::uuid`:sql``} order by b.created_at desc,b.id desc limit 100
   )
   select l.id,l.company_id as "companyId",l.preview,l.created_at::text as "createdAt",
    coalesce(actor.full_name,l.created_by::text) as "actorName"
   from listed l
   -- 0bf0b3f9 D3 option A: actors named through app.actor_display_names, once for the list.
   left join app.actor_display_names((select array_agg(distinct l2.created_by) from listed l2)) actor on actor.id=l.created_by
   order by l.created_at desc,l.id desc`);
  const result:TaxBasisBatch[]=[];
  for(const row of rows){
   if(!await resolvePayrollPermission(tx,ctx,'payroll.tax-basis.view',row.companyId))continue;
   await permission(tx,ctx,row.companyId);
   const events=await tx.execute<{kind:string;employmentId:string|null;detail:TaxBasisEmployee;createdAt:string}>(sql`
    select kind,employment_id as "employmentId",detail,created_at::text as "createdAt"
    from payroll_tax_basis_event where batch_id=${row.id}::uuid order by created_at,id`);
   const outcomes=new Map<string,TaxBasisEmployee>();
   for(const event of events)if(event.employmentId)outcomes.set(event.employmentId,{
    ...event.detail,status:event.kind==='employee_completed'?'completed':event.detail?.outcome==='preview_outdated'?'outdated':'failed',
   });
   const employees=row.preview.employees.map(employee=>outcomes.get(employee.id)??employee);
   // 2431c098 — each month kept as processed, from the completed employee's recorded result and the time it was recorded.
   const keptMonths:TaxBasisKeptRecord[]=events.filter(event=>event.kind==='employee_completed'&&event.employmentId&&Array.isArray(event.detail?.months))
    .flatMap(event=>taxBasisKeptMonths(event.detail).map(month=>({employmentId:event.employmentId!,employeeNo:event.detail.employeeNo,name:event.detail.name,
     period:month.period,taxable:month.taxable,exempt:month.exempt,source:month.keptSource??null,confirmedAt:event.createdAt})));
   const completedCount=employees.filter(employee=>employee.status==='completed').length;
   const failedCount=employees.filter(employee=>employee.status==='failed').length;
   const outdatedCount=employees.filter(employee=>employee.status==='outdated').length;
   const final=events.findLast(event=>['completed','completed_with_errors','failed'].includes(event.kind));
   const status:TaxBasisBatch['status']=final?final.kind as TaxBasisBatch['status']:events.some(event=>event.kind==='processing')?'processing':'pending';
   const lastProgressAt=events.at(-1)?.createdAt??row.createdAt;
   const workerManaged=!final&&await taxBasisWorkerManagedTx(tx,row.id);
   result.push({
    id:row.id,reference:'TAX-'+row.id.toUpperCase(),companyId:row.companyId,companyName:row.preview.companyName,
    year:row.preview.year,upToMonth:row.preview.upToMonth,selection:row.preview.selection,
    status,displayStatus:final&&!failedCount&&outdatedCount?'needs_refresh':status,
    createdAt:row.createdAt,completedAt:final?.createdAt??null,actorName:row.actorName,employeeCount:row.preview.eligibleCount,
    recordCount:row.preview.recordCount,completedCount,failedCount,outdatedCount,employees,keptMonths,lastProgressAt,workerManaged,
    recoverable:!final&&!workerManaged&&Date.now()-new Date(lastProgressAt).getTime()>300000,
   });
  }
  return result;
 });
}
/** a16382b4 — the Recalculation history page. One row per company per recalculation run: batches stamped with the
 * same run_id (7120) are one run; an older or single-preview batch (run_id null) is its own run. Visibility,
 * grouping, ordering, keyset paging and every count are one set-based statement — no per-row permission or event
 * reads (docs/SCALE-AND-RELEASE-RULES.md §2). Authority is the same database owner the per-batch reader and the
 * company picker use (app.payroll_tax_basis_permission, which also requires can_admin_payroll_for). */
export async function listTaxBasisHistory(ctx:SessionContext,options:{cursor?:TaxBasisHistoryCursor|null;limit?:number}={}):Promise<{rows:TaxBasisHistoryRow[];next:TaxBasisHistoryCursor|null}>{
 const limit=Math.min(Math.max(Math.trunc(options.limit??TAX_BASIS_HISTORY_PAGE_SIZE),1),100),cursor=options.cursor??null;
 if(cursor&&(!/^\d{4}-\d{2}-\d{2}[ T][\d:.]+(?:Z|[+-]\d{2}(?::?\d{2})?)?$/.test(cursor.createdAt)||!/^[\da-f-]{36}:[\da-f-]{36}$/i.test(cursor.id)))fail('Choose a valid history page.');
 assertModuleGate(ctx,'payroll');
 if(!ctx.userId)return {rows:[],next:null};
 return withTenant(ctx,async tx=>{
  const [principal]=await tx.execute<{ok:boolean}>(sql`select app.principal_snapshot_current() as ok`);
  if(!principal?.ok)fail('Your payroll authority changed. Sign in again.');
  const rows=await tx.execute<{key:string;companyId:string;startedAt:string;batchIds:string[];createdBy:string;actorName:string;companyName:string|null;year:number|null;upToMonth:number|null;employeeCount:number;notIncluded:number;completed:number;failed:number;outdated:number;finals:number;completedFinals:number;failedFinals:number;finalAt:string|null;keptMonths:number;processing:boolean;interrupted:boolean}>(sql`
   with permitted as materialized (
    select c.id from company c where c.tenant_id=${ctx.tenantId}::uuid and app.payroll_tax_basis_permission(c.id,'payroll.tax-basis.view')
   ), runs as (
    select b.company_id,coalesce(b.run_id,b.id) as run_key,min(b.created_at) as started_at,
     array_agg(b.id order by b.created_at,b.id) as batch_ids,(array_agg(b.created_by order by b.created_at,b.id))[1] as created_by
    from payroll_tax_basis_batch b join permitted on permitted.id=b.company_id
    where b.tenant_id=${ctx.tenantId}::uuid group by b.company_id,coalesce(b.run_id,b.id)
   ), page as (
    select r.*,(r.run_key::text||':'||r.company_id::text) collate "C" as key from runs r
    ${cursor?sql`where (r.started_at,(r.run_key::text||':'||r.company_id::text) collate "C")<(${cursor.createdAt}::timestamptz,${cursor.id}::text collate "C")`:sql``}
    order by r.started_at desc,key desc limit ${limit+1}
   )
   select page.key,page.company_id as "companyId",page.started_at::text as "startedAt",page.batch_ids::text[] as "batchIds",
    coalesce(actor.full_name,page.created_by::text) as "actorName",agg.company_name as "companyName",agg.year,agg.up_to_month as "upToMonth",
    agg.employee_count::integer as "employeeCount",agg.not_included::integer as "notIncluded",
    coalesce(outcome.completed,0)::integer as completed,coalesce(outcome.failed,0)::integer as failed,coalesce(outcome.outdated,0)::integer as outdated,
    coalesce(fin.finals,0)::integer as finals,coalesce(fin.completed_finals,0)::integer as "completedFinals",coalesce(fin.failed_finals,0)::integer as "failedFinals",
    fin.final_at::text as "finalAt",coalesce(fin.kept_months,0)::integer as "keptMonths",coalesce(pr.processing,false) as processing,
    (coalesce(fin.finals,0)<cardinality(page.batch_ids) and not coalesce(wm.worker_managed,false) and pr.last_at<now()-interval '5 minutes') as interrupted
   from page
   -- 0bf0b3f9 D3 option A: actors named through app.actor_display_names, once for the page.
   left join app.actor_display_names((select array_agg(distinct p2.created_by) from page p2)) actor on actor.id=page.created_by
   cross join lateral (
    select (array_agg(pv.preview->>'companyName' order by b.created_at,b.id))[1] as company_name,
     min((pv.preview->>'year')::integer) as year,min((pv.preview->>'upToMonth')::integer) as up_to_month,
     coalesce(sum((pv.preview->>'eligibleCount')::integer),0) as employee_count,
     coalesce(sum(coalesce((pv.preview->>'skippedCount')::integer,0)+coalesce((pv.preview->>'blockedCount')::integer,0)+coalesce((pv.preview->>'unchangedCount')::integer,0)),0) as not_included
    from payroll_tax_basis_batch b join payroll_tax_basis_preview pv on pv.id=b.preview_id where b.id=any(page.batch_ids)
   ) agg
   left join lateral (
    -- d5dca0c1 — an out-of-date preview is its own outcome, not a failure.
    select count(*) filter (where o.kind='employee_completed') as completed,
     count(*) filter (where o.kind='employee_failed' and o.outcome is distinct from 'preview_outdated') as failed,
     count(*) filter (where o.kind='employee_failed' and o.outcome='preview_outdated') as outdated
    from (select distinct on (e.batch_id,e.employment_id) e.kind,e.detail->>'outcome' as outcome from payroll_tax_basis_event e
     where e.batch_id=any(page.batch_ids) and e.kind in ('employee_completed','employee_failed')
     order by e.batch_id,e.employment_id,e.created_at desc,e.id desc) o
   ) outcome on true
   left join lateral (
    select count(*) as finals,count(*) filter (where f.kind='completed') as completed_finals,count(*) filter (where f.kind='failed') as failed_finals,max(f.created_at) as final_at,
     coalesce(sum(f.kept),0) as kept_months
    from (select distinct on (e.batch_id) e.kind,e.created_at,(e.detail->>'keptMonths')::integer as kept from payroll_tax_basis_event e
     where e.batch_id=any(page.batch_ids) and e.kind in ('completed','completed_with_errors','failed')
     order by e.batch_id,e.created_at desc,e.id desc) f
   ) fin on true
   left join lateral (
    select exists(select 1 from payroll_tax_basis_event e where e.batch_id=any(page.batch_ids) and e.kind='processing') as processing,
     coalesce((select max(e.created_at) from payroll_tax_basis_event e where e.batch_id=any(page.batch_ids)),page.started_at) as last_at
   ) pr on true
   -- Interrupted, exactly as the per-batch reader decides it: unfinished, no worker owns it, no progress for 5 minutes.
   -- Evaluated only for this page's unfinished rows (at most the page size).
   left join lateral (
    select bool_or(app.payroll_tax_basis_worker_managed(x.id)) as worker_managed from unnest(page.batch_ids) x(id)
    where coalesce(fin.finals,0)<cardinality(page.batch_ids)
   ) wm on true
   order by page.started_at desc,page.key desc`);
  const more=rows.length>limit,visible=rows.slice(0,limit);
  const result=visible.map(row=>{
   const count=row.batchIds.length,finished=row.finals===count;
   const status:TaxBasisProgressState=finished
    ?(row.completedFinals===count?'completed':row.failedFinals===count?'failed':'completed_with_errors')
    :row.finals>0||row.processing?'processing':'pending';
   return {
    id:row.key,kind:'batch' as const,reference:'TAX-'+row.batchIds[0].toUpperCase(),companyId:row.companyId,companyName:row.companyName??'',
    year:row.year,upToMonth:row.upToMonth,status,createdAt:row.startedAt,completedAt:finished?row.finalAt:null,actorName:row.actorName,
    employeeCount:row.employeeCount,processedCount:row.completed+row.failed+row.outdated,completedCount:row.completed,failedCount:row.failed,outdatedCount:row.outdated,
    notIncludedCount:row.notIncluded,interrupted:row.interrupted===true,...(row.keptMonths>0?{keptMonthCount:row.keptMonths}:{}),batches:row.batchIds.map(id=>({id,reference:'TAX-'+id.toUpperCase()})),
   };
  });
  const last=visible.at(-1);
  return {rows:result,next:more&&last?{createdAt:last.startedAt,id:last.key}:null};
 },{readOnlySnapshot:true});
}
async function taxBasisWorkerManagedTx(tx:Tx,batchId:string){
 const [row]=await tx.execute<{active:boolean}>(sql`select app.payroll_tax_basis_worker_managed(${batchId}::uuid) as active`);
 return row.active;
}
export async function getTaxBasisBatch(ctx:SessionContext,id:string):Promise<TaxBasisBatch|null>{if(!uuid.test(id))return null;return (await listTaxBasisBatches(ctx,id)).find(b=>b.id===id)??null;}
/** Explicitly close an interrupted batch; every unfinished employee must get a fresh preview. */
export async function recoverTaxBasisBatch(ctx:SessionContext,id:string):Promise<{id:string}>{
 if(!uuid.test(id))fail('Choose a valid recalculation batch.');
 return withTenant(ctx,async tx=>{
  await lockPayrollHistoryWriteTx(tx,ctx.tenantId);await lockAccessConfigurationWriteTx(tx,ctx.tenantId);
  const [batch]=await tx.execute<{companyId:string;preview:TaxBasisPreview}>(sql`select b.company_id as "companyId",p.preview from payroll_tax_basis_batch b join payroll_tax_basis_preview p on p.id=b.preview_id where b.id=${id}::uuid`);if(!batch)fail('The recalculation batch is unavailable.');
  await permission(tx,ctx,batch.companyId,true);
  const events=await tx.execute<{kind:string;employmentId:string|null;recent:boolean}>(sql`select kind,employment_id as "employmentId",created_at>now()-interval '5 minutes' as recent from payroll_tax_basis_event where batch_id=${id}::uuid order by created_at,id`);
  if(events.some(e=>['completed','completed_with_errors','failed'].includes(e.kind)))return {id};
  if(events.some(e=>e.recent)||await taxBasisWorkerManagedTx(tx,id))fail('This recalculation may still be active. Refresh its progress before reviewing unfinished employees.');
  const completed=new Set(events.filter(e=>e.kind==='employee_completed').map(e=>e.employmentId));
  const finished=new Set(events.filter(e=>e.kind==='employee_completed'||e.kind==='employee_failed').map(e=>e.employmentId));
  for(const reviewed of batch.preview.employees.filter(e=>e.status==='ready'&&!finished.has(e.id)))await recordEventTx(tx,ctx,id,batch.companyId,'employee_failed',{...reviewed,status:'failed',reason:'Processing was interrupted. Review a fresh preview before retrying.'},reviewed.id);
  const [kept]=completed.size?await tx.execute<{kept:number}>(sql`select ${keptMonthTotal} as kept from payroll_tax_basis_event where batch_id=${id}::uuid and kind='employee_completed'`):[{kept:0}];
  await recordEventTx(tx,ctx,id,batch.companyId,completed.size?'completed_with_errors':'failed',keptMonthDetail(kept.kept));
  await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'payroll-tax-basis',aggregateId:id,eventType:'payroll.tax-basis.interruption-reviewed',actor:actorOf(ctx),payload:{companyId:batch.companyId,preservedEmployees:completed.size}});return {id};
 });
}

export function confirmTaxBasisRecalculation(ctx:SessionContext,input:PreviewInput){
 return executeTaxBasisRecalculation(ctx,input);
}
/** Bounded continuation keeps the reviewed configuration and rechecks each remaining employee. */
export async function continueTaxBasisBatch(ctx:SessionContext,id:string,options:{budgetMs?:number}={}):Promise<{id:string}>{
 if(!uuid.test(id))fail('Choose a valid recalculation batch.');
 const input=await withTenant(ctx,async tx=>{const [row]=await tx.execute<{companyId:string;previewId:string;previewHash:string}>(sql`select b.company_id as "companyId",p.id as "previewId",p.preview_hash as "previewHash" from payroll_tax_basis_batch b join payroll_tax_basis_preview p on p.id=b.preview_id where b.id=${id}::uuid and b.created_by=${ctx.userId??null}::uuid`);if(!row)fail('Only the initiating payroll operator can continue this batch. Another authorized operator can review an interrupted batch for a fresh preview.');await permission(tx,ctx,row.companyId,true);return row;});
 await executeTaxBasisRecalculation(ctx,input,{resume:true,budgetMs:options.budgetMs});
 return {id};
}
