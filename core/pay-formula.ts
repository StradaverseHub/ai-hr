import {personnelFormulaDependencyTx,personnelFormulaLibraryTx,personnelFormulaCodePageTx} from './pay-formula-personnel';
import {PAY_FORMULA_PERSONNEL_ADAPTERS} from '../lib/pay-formula-personnel';
/** Native owner of reusable saved formula identities and immutable calculation evidence. */
import {createHash,randomUUID} from 'node:crypto';
import {sql} from 'drizzle-orm';
import {withTenant,type SessionContext,type Tx} from '../db/client';
import {appendEvent,actorOf} from '../db/events';
import {assertModuleGate} from './module-gate';
import {assertModuleEnabled,resolveEntitlementsTx} from './entitlements';
import {companySegmentsForPeriodBulk,employedByCompanyDuring} from './employment-company';
import {isCalendarDate} from '../lib/calendar-date';
import {workforceEmploymentSetPredicate} from './workforce-access';
import {lockPayrollHistoryReadTx} from './payroll-history-lock';
import {lockAccessConfigurationReadTx,lockAccessConfigurationWriteTx} from './access-configuration-lock';
import {lockPayComponentCatalogTx} from './pay-component-catalog-lock';
import {assertPayFormulaCompleteSource,parsePayFormula,printPayFormula,analyzePayFormula,PAY_FORMULA_EVALUATOR_VERSION,type FormulaProgram} from '../lib/pay-formula-language';
import {PAY_FORMULA_REGISTRY_VERSION,PAY_FORMULA_PROVIDER_VERSION} from '../lib/pay-formula-registry';
import {PayFormulaError,type ActiveFormula,type PayFormulaContext,type PayFormulaView,type PayFormulaRevision,type PayFormulaTest,type FormulaReadRequirements,type PayFormulaEvaluationDetail,type PayFormulaEvaluationSummary,type PayFormulaMissingItem} from '../lib/pay-formula-model';
import {planResolutionOrder,isStatutoryComponent,payRuleDependencies,payRuleReadsFixedAllowanceTotal,payItemFeedsOvertimeOrp,payRuleOrpTotals,planOrpTotals,orpTotalClosure,ORP_TOTAL_MARKERS,ORP_TOTAL_REFS,type OrpTotalRef,type PayRule,type PayRuleCatalogNode} from './pay-rule';
import {payCatalogNodesTx} from './pay-components';
import {ORP_TOTAL_FUNCTIONS} from '../lib/pay-formula-registry';
import {markRunsAffectedByPayComponentTx} from './payroll';
import {simulatePayFormulaTx,formulaReadRequirementsAllowedTx} from './pay-formula-runtime';
import {runPayFormulaSample,type PayFormulaSampleResult,type PayFormulaSampleValues} from '../lib/pay-formula-sample';
import {diagnosePayFormula} from '../lib/pay-formula-diagnostics';
const uuid=/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
const code=(v:string)=>{const n=v?.trim().toUpperCase();if(!n||!/^[A-Z][A-Z0-9_]{0,63}$/.test(n))throw new PayFormulaError('Enter an ID starting with a letter, using up to 64 letters, digits or underscores.');return n;};
const itemCode=(v:string)=>{const n=v?.trim().toUpperCase();if(!n||!/^[A-Z0-9][A-Z0-9_.-]{0,79}$/.test(n))throw new PayFormulaError('Choose an exact configured Pay Item code.');return n;};
const canonical=(v:unknown)=>JSON.stringify(v,(_k,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))):item);
const digest=(v:unknown)=>createHash('sha256').update(canonical(v)).digest('hex');
async function authority(tx:Tx,ctx:SessionContext,companyId?:string){
 assertModuleGate(ctx,'payroll');if(!ctx.userId)throw new PayFormulaError('Formula access is unavailable.');
 const [p]=await tx.execute<{allowed:boolean}>(sql`select app.principal_snapshot_current() and ${companyId?sql`app.can_admin_payroll_for(${companyId}::uuid)`:sql`app.pay_formula_catalog_access()`} as allowed`);
 if(!p?.allowed)throw new PayFormulaError('Formula access is unavailable.');
}
/** Authoring shares the catalogue owner; no posted role or company grants authority. */
export async function assertPayFormulaDraftAuthorTx(tx:Tx,ctx:SessionContext){
 const current={...ctx,entitlements:await resolveEntitlementsTx(tx,ctx.tenantId),entitlementsExempt:undefined,entitlementsError:undefined};
 assertModuleEnabled(current,'payroll');await authority(tx,current);
}
/** Validate a draft's catalogue references without saving a formula or reading employee records. */
export async function validatePayFormulaDraft(ctx:SessionContext,source:string){
 const program=parsePayFormula(source);
 if(diagnosePayFormula(source).some(problem=>problem.severity==='error'))throw new PayFormulaError('The proposed formula has validation errors.');
 return locked(ctx,async tx=>{await assertPayFormulaDraftAuthorTx(tx,ctx);await dependenciesTx(tx,ctx,program);await dependencySnapshotTx(tx,ctx,program);});
}
async function locked<T>(ctx:SessionContext,fn:(tx:Tx)=>Promise<T>){return withTenant(ctx,async tx=>{await lockPayrollHistoryReadTx(tx,ctx.tenantId);await lockAccessConfigurationWriteTx(tx,ctx.tenantId);await authority(tx,ctx);await lockPayComponentCatalogTx(tx,ctx);return fn(tx);});}
async function event(tx:Tx,ctx:SessionContext,p:{id:string;kind:string;revisionId?:string;testId?:string;componentId?:string;detail?:unknown}){
 await tx.execute(sql`insert into pay_formula_event(tenant_id,formula_id,revision_id,test_id,component_id,kind,detail,actor_id) values(${ctx.tenantId}::uuid,${p.id}::uuid,${p.revisionId??null}::uuid,${p.testId??null}::uuid,${p.componentId??null}::uuid,${p.kind},${JSON.stringify(p.detail??{})}::jsonb,${ctx.userId!}::uuid)`);
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'pay-formula',aggregateId:p.id,eventType:'pay-formula.'+p.kind,actor:actorOf(ctx),payload:{revisionId:p.revisionId??null,testId:p.testId??null,componentId:p.componentId??null,...(p.detail&&typeof p.detail==='object'?p.detail:{})}});
}
export async function loadFormulaAccumulationGroupsTx(tx:Tx,ctx:SessionContext){
 return tx.execute<{id:string;code:string;ordinal:number;members:string[]}>(sql`select distinct on(code) id,code,ordinal,members from pay_formula_accumulation where tenant_id=${ctx.tenantId}::uuid order by code,ordinal desc`);
}
async function dependenciesTx(tx:Tx,ctx:SessionContext,program:FormulaProgram){
 const analysis=analyzePayFormula(program),groups=await loadFormulaAccumulationGroupsTx(tx,ctx),all=await tx.execute<{code:string;kind:string;archived:boolean}>(sql`select code,kind,archived_at is not null as archived from pay_component where tenant_id=${ctx.tenantId}::uuid`);
 const output=new Set<string>();
 for(const d of analysis.dependencies){
  const names=d.kind==='accumulation'?groups.find(g=>g.code===code(d.code))?.members:[d.code];if(!names)throw new PayFormulaError('Configure the referenced accumulation group before saving this formula.');
  for(const raw of names){const n=itemCode(raw),item=all.find(r=>r.code.toUpperCase()===n);if(n!=='BASIC'&&(!item||item.archived&&d.kind!=='history'))throw new PayFormulaError('A referenced Pay Item is unavailable: '+n);if(isStatutoryComponent(n,item?.kind))throw new PayFormulaError('A formula cannot configure statutory contributions.');if(['calculated','unprorated','accumulation'].includes(d.kind))output.add(n);}
 }
 // db45b286 — a formula that reads an ORP total says WHICH total, never its items: the items follow the ticks on Pay Items, so
 // a saved revision still loads after a tick changes. The marker orders the item after them (core/pay-rule.ts).
 for(const name of analysis.functions){const total=ORP_TOTAL_FUNCTIONS[name];if(total)output.add(ORP_TOTAL_MARKERS[total]);}
 return [...output].sort();
}
async function dependencySnapshotTx(tx:Tx,ctx:SessionContext,program:FormulaProgram,selfId?:string){
 const analysis=analyzePayFormula(program),groups=await loadFormulaAccumulationGroupsTx(tx,ctx),codes=new Set(analysis.dependencies.filter(d=>d.kind!=='accumulation').map(d=>d.code.toUpperCase()));
 const selectedGroups=groups.filter(g=>analysis.dependencies.some(d=>d.kind==='accumulation'&&d.code.toUpperCase()===g.code));for(const g of selectedGroups)for(const member of g.members)codes.add(member);
 const rows=await tx.execute<{id:string;code:string;kind:string;rule:Record<string,unknown>|null;prorates:boolean;orpOvertime:boolean;roundingMode:string;archivedAt:unknown}>(sql`select id,code,kind,rule as rule,prorates,orp_overtime as "orpOvertime",formula_context as "formulaContext",rounding_method as "roundingMode",archived_at as "archivedAt" from pay_component where tenant_id=${ctx.tenantId}::uuid order by code`);
 // 02472802 — a formula reading {#FixedAllowances} depends on the aggregate's membership POLICY (the
 // overtime-rate tick box and kind, evaluated without the rule). Rule-driven rows never count at run time,
 // and the rule is left out so linking the reader's own Pay Item is not a dependency change. Formulas
 // that do not read it get no extra key, so their snapshot and fingerprint are unchanged.
 // Non-payable rows never count at run time (countsTowardFixedAllowances), so marking a member non-payable
 // must also change this basis. Read separately: adding the column to `rows` would change every formula's
 // catalog snapshot and block existing active formulas.
 const nonPayable=analysis.functions.includes('FixedAllowances')?new Set((await tx.execute<{code:string}>(sql`select code from pay_component where tenant_id=${ctx.tenantId}::uuid and is_non_payable`)).map(r=>r.code.toUpperCase())):new Set<string>();
 const fixedAllowanceBasis=analysis.functions.includes('FixedAllowances')?rows.filter(r=>!r.archivedAt&&!nonPayable.has(r.code.toUpperCase())&&payItemFeedsOvertimeOrp(r.code,r.kind,null,r.orpOvertime)).map(r=>({code:r.code.toUpperCase(),kind:r.kind,orpOvertime:r.orpOvertime})).sort((a,b)=>a.code.localeCompare(b.code)):undefined;
 const outputCodes=new Set(analysis.dependencies.filter(d=>['calculated','unprorated'].includes(d.kind)).map(d=>d.code.toUpperCase()));for(const g of selectedGroups)for(const member of g.members)outputCodes.add(member);
 const relevantFormulas=new Set<string>(),queue=[...outputCodes];
 for(let i=0;i<queue.length;i++){
  if(i>1000)throw new PayFormulaError('Formula dependency graph is too large.');const row=rows.find(r=>r.code.toUpperCase()===queue[i]);if(!row)continue;
  const rule=row.rule as PayRule|null;if(rule?.kind==='formula_builder'&&rule.formulaId!==selfId)relevantFormulas.add(rule.formulaId);
  const dependencies=payRuleDependencies(rule);if(payRuleReadsFixedAllowanceTotal(rule))dependencies.push(...rows.filter(r=>r.code.toUpperCase()!==row.code.toUpperCase()&&!r.archivedAt&&payItemFeedsOvertimeOrp(r.code,r.kind,r.rule as PayRule|null,r.orpOvertime)).map(r=>r.code));
  for(const raw of dependencies){const dependency=raw.toUpperCase();if(!outputCodes.has(dependency)){outputCodes.add(dependency);codes.add(dependency);queue.push(dependency);}}
 }
 const catalog=rows.filter(r=>codes.has(r.code.toUpperCase())).map(r=>({...r,rule:r.rule?.kind==='formula_builder'&&r.rule.formulaId===selfId?{...r.rule,dependencies:undefined}:r.rule}));
 const active=await tx.execute<{code:string;revisionId:string;hash:string}>(sql`select a.code,a.revision_id as "revisionId",a.content_hash as hash from pay_formula f join lateral app.pay_formula_saved(f.formula_id) a on true where f.tenant_id=${ctx.tenantId}::uuid and f.formula_id<>${selfId??''} order by f.formula_id`);
 const personnel=await personnelFormulaDependencyTx(tx,program,ctx),orpTotalBasis=await orpTotalBasisTx();
 return {...(personnel?{personnel}:{}),catalog,groups:selectedGroups,active:active.filter(r=>relevantFormulas.has(r.code)),registry:PAY_FORMULA_REGISTRY_VERSION,provider:PAY_FORMULA_PROVIDER_VERSION,evaluator:PAY_FORMULA_EVALUATOR_VERSION,...(fixedAllowanceBasis?{fixedAllowanceBasis}:{}),...(orpTotalBasis?{orpTotalBasis}:{})};
 // db45b286 — the items of each ORP total this formula reads, itself or through another item, and the calculation of every
 // item in them. It is kept with a test, so a test says what the total was made of, and never with the saved formula
 // (savedDependencies). A formula that reads no total gets no extra key and no extra read, so nothing it keeps has changed.
 async function orpTotalBasisTx(){
  const direct=analysis.functions.flatMap(name=>ORP_TOTAL_FUNCTIONS[name]??[]);
  if(!direct.length&&!rows.some(r=>outputCodes.has(r.code.toUpperCase())&&payRuleOrpTotals(r.rule as PayRule|null).length))return undefined;
  const nodes=await payCatalogNodesTx(tx,ctx.tenantId),{codes:needed,totals}=orpTotalClosure(nodes,{codes:outputCodes,totals:direct}),{members}=planOrpTotals(nodes);
  const own=rows.filter(r=>r.rule?.kind==='formula_builder'&&r.rule.formulaId===selfId).map(r=>r.code.toUpperCase()),formulas=new Set<string>();
  for(const r of rows){const rule=r.rule as PayRule|null;if(needed.has(r.code.toUpperCase())&&rule?.kind==='formula_builder'&&rule.formulaId!==selfId)formulas.add(rule.formulaId);}
  return {active:active.filter(r=>formulas.has(r.code)),members:Object.fromEntries([...totals].sort().map(total=>[total,[...members[total]].filter(item=>!own.includes(item)).sort()])),
   items:rows.filter(r=>needed.has(r.code.toUpperCase())&&!own.includes(r.code.toUpperCase())).map(r=>({code:r.code.toUpperCase(),kind:r.kind,rule:r.rule,roundingMode:r.roundingMode}))};
 }
}
/** What a saved formula keeps of what it depends on. The items of an ORP total are not in it: they follow the ticks on Pay
 * Items, so a changed tick never asks HR to save a formula again. A test keeps them (its dependency fingerprint). */
const savedDependencies=(snapshot:Awaited<ReturnType<typeof dependencySnapshotTx>>)=>{const {orpTotalBasis:_totals,...saved}=snapshot;return saved;};
export async function formulaDependencyFingerprintTx(tx:Tx,ctx:SessionContext,program:FormulaProgram,selfId?:string){return digest(await dependencySnapshotTx(tx,ctx,program,selfId));}
async function graph(tx:Tx,ctx:SessionContext,formulaId:string,dependencies:string[]){
 const rows=await tx.execute<{id:string;code:string;kind:string;rule:PayRuleCatalogNode['rule'];archived:boolean;orpOvertime:boolean;orpUnpaidLeave:boolean;nonPayable:boolean}>(sql`select id,code,kind,rule as rule,archived_at is not null as archived,orp_overtime as "orpOvertime",orp_unpaid_leave as "orpUnpaidLeave",is_non_payable as "nonPayable" from pay_component where tenant_id=${ctx.tenantId}::uuid order by code`);
 const nodes=rows.map(r=>({...r,rule:r.rule?.kind==='formula_builder'&&r.rule.formulaId===formulaId?{...r.rule,dependencies}:r.rule}));
 const planned=planResolutionOrder(nodes);if(!planned.ok)throw new PayFormulaError('The formula creates a circular or invalid Pay Item dependency'+(planned.path?.length?': '+planned.path.join(', '):'')+'.');return {nodes,planned};
}
/** The latest successfully saved non-deleted revision is the calculation authority.
 * The caller holds the catalogue lock; private source permissions are checked at actual use. */
export async function loadSavedFormulaProgramTx(tx:Tx,ctx:SessionContext,formulaId:string,companyId?:string):Promise<ActiveFormula>{
 await authority(tx,ctx,companyId);const n=code(formulaId);
 const [r]=await tx.execute<{id:string;code:string;revision_id:string;ordinal:number;program:FormulaProgram;content_hash:string;dependencies:string[];evaluator_version:string;registry_version:string}>(sql`select * from app.pay_formula_saved(${n})`);
 if(!r||r.evaluator_version!==PAY_FORMULA_EVALUATOR_VERSION||r.registry_version!==PAY_FORMULA_REGISTRY_VERSION)throw new PayFormulaError('The linked saved formula is unavailable or requires a compatible evaluator.');
 const [retained]=await tx.execute<{source:string}>(sql`select source from pay_formula_revision where id=${r.revision_id}::uuid and tenant_id=${ctx.tenantId}::uuid`);if(!retained)throw new PayFormulaError('The saved formula revision is unavailable.');assertPayFormulaCompleteSource(retained.source);
 const dependencies=await dependenciesTx(tx,ctx,r.program);
 if(canonical(dependencies)!==canonical(r.dependencies))throw new PayFormulaError('Formula dependency membership changed. Save a new formula revision before calculating payroll.');
 await graph(tx,ctx,n,dependencies);
 const dependencyFingerprint=await formulaDependencyFingerprintTx(tx,ctx,r.program,n);
 return {id:r.id,formulaId:n,revisionId:r.revision_id,ordinal:r.ordinal,program:r.program,contentHash:r.content_hash,dependencies,evaluatorVersion:r.evaluator_version,registryVersion:r.registry_version,dependencyFingerprint};
}
/** Compatibility export for existing consumers. Availability no longer depends on activation. */
export const loadActiveFormulaProgramTx=loadSavedFormulaProgramTx;

async function identity(tx:Tx,ctx:SessionContext,id:string){if(!uuid.test(id))throw new PayFormulaError('Formula is unavailable.');const [f]=await tx.execute<{id:string;formulaId:string}>(sql`select id,formula_id as "formulaId" from pay_formula where id=${id}::uuid and tenant_id=${ctx.tenantId}::uuid for update`);if(!f)throw new PayFormulaError('Formula is unavailable.');const [deleted]=await tx.execute(sql`select 1 from pay_formula_event where formula_id=${id}::uuid and kind='deleted'`);if(deleted)throw new PayFormulaError('This formula has been deleted.');return f;}
async function latest(tx:Tx,id:string){const [r]=await tx.execute<PayFormulaRevision>(sql`select id,ordinal,description,method,source,program,content_hash as "contentHash",dependencies,dependency_snapshot as "dependencySnapshot",created_at::text as "createdAt" from pay_formula_revision where formula_id=${id}::uuid order by ordinal desc limit 1`);return r;}
export async function savePayFormula(ctx:SessionContext,input:{id?:string;expectedRevisionId?:string;formulaId:string;description:string;method:'write'|'conditions';source:string;program?:FormulaProgram}){
 input=structuredClone(input);return locked(ctx,async tx=>{
 const formulaId=code(input.formulaId),description=input.description?.trim();if(!description||description.length>10000||!['write','conditions'].includes(input.method))throw new PayFormulaError('Enter a description and supported formula method.');
 const source=input.method==='conditions'&&input.program?printPayFormula(input.program):input.source,program=parsePayFormula(source),analysis=analyzePayFormula(program);
 // 02472802 — a divisor that is a plain 0 (or a constant expression equal to 0) is refused at save time
 // when the formula text is new or changed. Re-saving an existing revision's unchanged text (for example a
 // description-only edit) is not refused; existing evaluation is unchanged either way.
 const refuseConstantZeroDivisor=()=>{const blocking=diagnosePayFormula(source).find(d=>d.severity==='error');if(blocking)throw new PayFormulaError(`${blocking.message} (line ${blocking.line}, column ${blocking.column})`);};
 const dependencies=await dependenciesTx(tx,ctx,program);let id=input.id;
 if(!id)refuseConstantZeroDivisor();
 if(id){const f=await identity(tx,ctx,id),before=await latest(tx,id);if(!before||before.id!==input.expectedRevisionId)throw new PayFormulaError('The saved formula changed. Reopen it before saving.');if(before.source!==source)refuseConstantZeroDivisor();if(f.formulaId!==formulaId)await tx.execute(sql`update pay_formula set formula_id=${formulaId} where id=${id}::uuid`);}else{id=randomUUID();await tx.execute(sql`insert into pay_formula(id,tenant_id,formula_id,created_by) values(${id}::uuid,${ctx.tenantId}::uuid,${formulaId},${ctx.userId!}::uuid)`);await event(tx,ctx,{id,kind:'created'});}
 await graph(tx,ctx,formulaId,dependencies);const dependencySnapshot=savedDependencies(await dependencySnapshotTx(tx,ctx,program,formulaId)),old=await latest(tx,id),revisionId=randomUUID(),contentHash=digest({source,program,description,method:input.method,dependencySnapshot,registry:analysis.registryVersion,evaluator:analysis.evaluatorVersion});
 if(old?.contentHash===contentHash)return {id,revisionId:old.id};
 await tx.execute(sql`insert into pay_formula_revision(id,tenant_id,formula_id,ordinal,description,method,source,program,content_hash,dependencies,dependency_snapshot,created_by) values(${revisionId}::uuid,${ctx.tenantId}::uuid,${id}::uuid,${(old?.ordinal??0)+1},${description},${input.method},${source},${JSON.stringify(program)}::jsonb,${contentHash},${JSON.stringify(dependencies)}::jsonb,${JSON.stringify(dependencySnapshot)}::jsonb,${ctx.userId!}::uuid)`);await event(tx,ctx,{id,kind:'saved',revisionId});
 // The new immutable revision and every linked dependency plan become visible atomically.
 const {nodes,planned}=await graph(tx,ctx,formulaId,dependencies);
 for(const node of nodes){
  if(node.rule?.kind==='formula_builder'&&node.rule.formulaId===formulaId){await tx.execute(sql`update pay_component set rule=${JSON.stringify(node.rule)}::jsonb where id=${node.id}::uuid`);await markRunsAffectedByPayComponentTx(tx,ctx,{componentId:node.id,code:node.code});}
  await tx.execute(sql`update pay_component set resolution_order=${planned.order.get(node.code.toUpperCase())??0} where id=${node.id}::uuid`);
 }
 return {id,revisionId};
 });
}
/** 02472802 — sample-value test of unsaved source. Formula catalogue access only (the same authority as
 * opening the builder); no employee subject, no lock, no row, no event. Never activation evidence. */
export async function samplePayFormula(ctx:SessionContext,input:{source:string;values:PayFormulaSampleValues}):Promise<PayFormulaSampleResult>{
 if(typeof input?.source!=='string')throw new PayFormulaError('Enter a formula.');
 return withTenant(ctx,async tx=>{await authority(tx,ctx);return runPayFormulaSample(input.source,input.values??{});});
}
export async function testPayFormula(ctx:SessionContext,p:{id:string;revisionId:string;context:PayFormulaContext}):Promise<PayFormulaTest>{return locked(ctx,async tx=>{
 const f=await identity(tx,ctx,p.id),r=await latest(tx,p.id);if(!r||r.id!==p.revisionId)throw new PayFormulaError('Save the current formula before testing.');assertPayFormulaCompleteSource(r.source);const snapshot=await dependencySnapshotTx(tx,ctx,r.program,f.formulaId),dependencyFingerprint=digest(snapshot);if(digest(r.dependencySnapshot)!==digest(savedDependencies(snapshot)))throw new PayFormulaError('Dependencies changed. Save a new formula revision before testing.');
 const result=await simulatePayFormulaTx(tx,ctx,{...r,id:f.id,revisionId:r.id,formulaId:f.formulaId,evaluatorVersion:PAY_FORMULA_EVALUATOR_VERSION,registryVersion:PAY_FORMULA_REGISTRY_VERSION,dependencyFingerprint},p.context);
 const id=randomUUID();await tx.execute(sql`insert into pay_formula_test(id,tenant_id,revision_id,company_id,employment_id,actor_id,context,source_fingerprint,dependency_fingerprint,evaluator_version,registry_version,passed,amount,explanations,error,read_requirements) values(${id}::uuid,${ctx.tenantId}::uuid,${r.id}::uuid,${p.context.companyId}::uuid,${p.context.employmentId}::uuid,${ctx.userId!}::uuid,${JSON.stringify(p.context)}::jsonb,${result.sourceFingerprint},${dependencyFingerprint},${PAY_FORMULA_EVALUATOR_VERSION},${PAY_FORMULA_REGISTRY_VERSION},${result.passed},${result.amount},${JSON.stringify(result.explanations)}::jsonb,${result.error},${JSON.stringify(result.readRequirements)}::jsonb)`);
 // Pay Items counted as 0 (owner rule 13 Nov 2026) ride on the tested event: codes only, no amount or private value.
 const missingItems=result.missingItems;await event(tx,ctx,{id:p.id,kind:'tested',revisionId:r.id,testId:id,detail:{passed:result.passed,...(missingItems.length?{missingItems}:{})}});return {id,revisionId:r.id,passed:result.passed,amount:result.amount,error:result.error,explanations:result.explanations,missingItems,...(Object.keys(result.orpTotals).length?{orpTotals:result.orpTotals}:{}),context:p.context,sourceFingerprint:result.sourceFingerprint,dependencyFingerprint,readRequirements:result.readRequirements,createdAt:new Date().toISOString()};
 });}
export async function setPayFormulaActive(ctx:SessionContext,p:{id:string;revisionId?:string;testId?:string;active:boolean}){return locked(ctx,async tx=>{
 const f=await identity(tx,ctx,p.id);if(!p.active){await event(tx,ctx,{id:p.id,kind:'deactivated'});const linked=await tx.execute<{id:string;code:string}>(sql`select id,code from pay_component where tenant_id=${ctx.tenantId}::uuid and rule->>'kind'='formula_builder' and rule->>'formulaId'=${f.formulaId}`);for(const item of linked)await markRunsAffectedByPayComponentTx(tx,ctx,{componentId:item.id,code:item.code});return {id:p.id};}
 const r=await latest(tx,p.id);if(!r||r.id!==p.revisionId||!p.testId||!uuid.test(p.testId))throw new PayFormulaError('Test the current saved formula before activation.');assertPayFormulaCompleteSource(r.source);
 const [test]=await tx.execute<PayFormulaTest>(sql`select id,revision_id as "revisionId",passed,amount,explanations,error,context,source_fingerprint as "sourceFingerprint",dependency_fingerprint as "dependencyFingerprint",read_requirements as "readRequirements",created_at::text as "createdAt" from pay_formula_test where id=${p.testId}::uuid and revision_id=${r.id}::uuid`);if(!test?.passed)throw new PayFormulaError('A matching successful test is unavailable.');
 const dependencyFingerprint=await formulaDependencyFingerprintTx(tx,ctx,r.program,f.formulaId);if(dependencyFingerprint!==test.dependencyFingerprint)throw new PayFormulaError('Dependencies changed after the test. Retest before activation.');
 const fresh=await simulatePayFormulaTx(tx,ctx,{...r,id:f.id,revisionId:r.id,formulaId:f.formulaId,evaluatorVersion:PAY_FORMULA_EVALUATOR_VERSION,registryVersion:PAY_FORMULA_REGISTRY_VERSION,dependencyFingerprint},test.context);if(!fresh.passed||fresh.sourceFingerprint!==test.sourceFingerprint||fresh.amount!==test.amount)throw new PayFormulaError('Test inputs changed. Test the current saved version again.');
 const dependencies=await dependenciesTx(tx,ctx,r.program),{nodes,planned}=await graph(tx,ctx,f.formulaId,dependencies);await event(tx,ctx,{id:p.id,kind:'activated',revisionId:r.id,testId:p.testId});
 for(const n of nodes){if(n.rule?.kind==='formula_builder'&&n.rule.formulaId===f.formulaId){await tx.execute(sql`update pay_component set rule=${JSON.stringify(n.rule)}::jsonb where id=${n.id}::uuid`);await markRunsAffectedByPayComponentTx(tx,ctx,{componentId:n.id,code:n.code});}await tx.execute(sql`update pay_component set resolution_order=${planned.order.get(n.code.toUpperCase())??0} where id=${n.id}::uuid`);}
 return {id:p.id};
 });}
export async function deletePayFormula(ctx:SessionContext,p:{id:string;reason:string}){return locked(ctx,async tx=>{await identity(tx,ctx,p.id);if(!p.reason?.trim())throw new PayFormulaError('A deletion reason is required.');const used=await tx.execute(sql`select 1 from pay_formula_event where formula_id=${p.id}::uuid and kind in ('linked','activated') limit 1`);if(used.length)throw new PayFormulaError('Referenced or previously active formulas must be retained for payroll history.');await event(tx,ctx,{id:p.id,kind:'deleted',detail:{reason:p.reason.trim().slice(0,1000)}});return {id:p.id};});}
export async function saveFormulaAccumulationGroup(ctx:SessionContext,p:{code:string;members:string[]}){return locked(ctx,async tx=>{
 const n=code(p.code),members=[...new Set(p.members.map(itemCode))].sort();if(members.length>250||members.length!==p.members.length)throw new PayFormulaError('Choose up to 250 distinct Pay Items.');
 const catalog=await tx.execute<{code:string;kind:string;archived:boolean}>(sql`select code,kind,archived_at is not null as archived from pay_component where tenant_id=${ctx.tenantId}::uuid`);
 for(const member of members){const item=catalog.find(r=>r.code.toUpperCase()===member);if(!item||item.archived||isStatutoryComponent(member,item.kind))throw new PayFormulaError('An accumulation member is unavailable.');}
 const [last]=await tx.execute<{ordinal:number;members:string[];id:string}>(sql`select id,ordinal,members from pay_formula_accumulation where tenant_id=${ctx.tenantId}::uuid and code=${n} order by ordinal desc limit 1`);if(last&&canonical(last.members)===canonical(members))return {id:last.id};const id=randomUUID();
 await tx.execute(sql`insert into pay_formula_accumulation(id,tenant_id,code,ordinal,members,created_by) values(${id}::uuid,${ctx.tenantId}::uuid,${n},${(last?.ordinal??0)+1},${JSON.stringify(members)}::jsonb,${ctx.userId!}::uuid)`);
 await appendEvent(tx,{tenantId:ctx.tenantId,aggregateType:'pay-formula-accumulation',aggregateId:id,eventType:'pay-formula.accumulation.saved',actor:actorOf(ctx),payload:{code:n,members,previousVersionId:last?.id??null}});return {id};
 });}
export async function bindPayFormulaRuleTx(tx:Tx,ctx:SessionContext,rule:{kind:'formula_builder';formulaId:string;dependencies:string[];context?:{ordinaryRate?:string;hoursPerDay?:string;rate?:string}}){
 assertModuleGate(ctx,'typed_pay_components');const active=await loadActiveFormulaProgramTx(tx,ctx,rule.formulaId);return {kind:'formula_builder' as const,formulaId:active.formulaId,dependencies:active.dependencies};
}
export async function recordPayFormulaLinkTx(tx:Tx,ctx:SessionContext,p:{formulaId:string;componentId:string}){
 const active=await loadActiveFormulaProgramTx(tx,ctx,p.formulaId);const [seen]=await tx.execute(sql`select 1 from pay_formula_event where formula_id=${active.id}::uuid and component_id=${p.componentId}::uuid and kind='linked' limit 1`);if(!seen)await event(tx,ctx,{id:active.id,kind:'linked',revisionId:active.revisionId,componentId:p.componentId});
}
export async function recordFormulaEvaluationTx(tx:Tx,ctx:SessionContext,p:{formula:ActiveFormula;employmentId:string;companyId:string;batchId:string;componentCode:string;period:string;amount:string;explanations:string[];reads:unknown;sources:unknown;readRequirements:FormulaReadRequirements;missingItems?:PayFormulaMissingItem[]}){
 await authority(tx,ctx,p.companyId);const id=randomUUID();
 await tx.execute(sql`insert into pay_formula_evaluation(id,tenant_id,formula_id,revision_id,company_id,employment_id,batch_id,component_code,period,amount,payload,read_requirements,actor_id) values(${id}::uuid,${ctx.tenantId}::uuid,${p.formula.id}::uuid,${p.formula.revisionId}::uuid,${p.companyId}::uuid,${p.employmentId}::uuid,${p.batchId}::uuid,${p.componentCode},${p.period},${p.amount},${JSON.stringify({explanations:p.explanations,reads:p.reads,sources:p.sources,contentHash:p.formula.contentHash,...(p.missingItems?.length?{missingItems:p.missingItems}:{})})}::jsonb,${JSON.stringify(p.readRequirements)}::jsonb,${ctx.userId!}::uuid)`);return id;
}
/** Header labels are optional current display facts; they never widen the retained financial record. */
async function evaluationDisplayContextTx(tx:Tx,ctx:SessionContext,companyId:string,employmentId:string){
 const [company]=await tx.execute<{name:string}>(sql`select legal_name as name from company where id=${companyId}::uuid and tenant_id=${ctx.tenantId}::uuid and app.can_admin_payroll_for(id)`);
 const codeAllowed=await formulaReadRequirementsAllowedTx(tx,ctx,companyId,employmentId,{categories:['personnel'],fieldIds:['profile.personal_details.employeecode']}),nameAllowed=await formulaReadRequirementsAllowedTx(tx,ctx,companyId,employmentId,{categories:['identity'],fieldIds:['profile.personal_details.fullname']});
 let employeeCode:string|null=null,employeeName:string|null=null;
 if(codeAllowed||nameAllowed){const [employee]=await tx.execute<{code:string|null;name:string|null}>(sql`select ${codeAllowed?sql`e.employee_code`:sql`null::text`} as code,${nameAllowed?sql`p.full_name`:sql`null::text`} as name from employment e ${nameAllowed?sql`join person p on p.id=e.person_id and p.tenant_id=e.tenant_id`:sql``} where e.id=${employmentId}::uuid and e.tenant_id=${ctx.tenantId}::uuid`);employeeCode=employee?.code??null;employeeName=employee?.name??null;}
 return {companyName:company?.name??null,employeeCode,employeeName};
}
export async function getFormulaEvaluation(ctx:SessionContext,id:string):Promise<PayFormulaEvaluationDetail|null>{assertModuleGate(ctx,'payroll');if(!uuid.test(id))return null;return withTenant(ctx,async tx=>{
 const [row]=await tx.execute<PayFormulaEvaluationDetail&{readRequirements:FormulaReadRequirements}>(sql`select e.id,f.formula_id as "formulaId",e.revision_id as "revisionId",r.ordinal,r.content_hash as "contentHash",e.batch_id as "batchId",e.company_id as "companyId",e.employment_id as "employmentId",e.read_requirements as "readRequirements",e.component_code as "componentCode",e.period,e.amount,e.created_at::text as "createdAt",e.payload from pay_formula_evaluation e join pay_formula f on f.id=e.formula_id and f.tenant_id=e.tenant_id join pay_formula_revision r on r.id=e.revision_id and r.formula_id=f.id where e.id=${id}::uuid and e.tenant_id=${ctx.tenantId}::uuid`);if(!row)return null;
 if(!await formulaReadRequirementsAllowedTx(tx,ctx,row.companyId,row.employmentId,row.readRequirements))return null;
 const {readRequirements:_requirements,...detail}=row;return {...detail,...await evaluationDisplayContextTx(tx,ctx,row.companyId,row.employmentId)};
 });}

async function viewTx(tx:Tx,ctx:SessionContext,id:string,includeEvaluations=false):Promise<PayFormulaView|null>{
 const [f]=await tx.execute<{id:string;formulaId:string;createdAt:string}>(sql`select id,formula_id as "formulaId",created_at::text as "createdAt" from pay_formula where id=${id}::uuid and tenant_id=${ctx.tenantId}::uuid`);if(!f)return null;
 const versions=await tx.execute<PayFormulaRevision>(sql`select id,ordinal,description,method,source,program,content_hash as "contentHash",dependencies,dependency_snapshot as "dependencySnapshot",created_at::text as "createdAt" from pay_formula_revision where formula_id=${id}::uuid order by ordinal desc`);const latest=versions[0];if(!latest)return null;
 const events=await tx.execute<{kind:string;revisionId:string|null;detail:{passed?:boolean};createdAt:string}>(sql`select kind,revision_id as "revisionId",detail,created_at::text as "createdAt" from pay_formula_event where formula_id=${id}::uuid order by sequence desc`),lifecycle=events.find(e=>['activated','deactivated','deleted'].includes(e.kind)),activeRevisionId=lifecycle?.kind==='activated'?lifecycle.revisionId:null;
 const candidates=await tx.execute<PayFormulaTest>(sql`select t.id,t.revision_id as "revisionId",t.passed,t.amount,t.explanations,t.error,t.context,t.source_fingerprint as "sourceFingerprint",t.dependency_fingerprint as "dependencyFingerprint",t.read_requirements as "readRequirements",t.created_at::text as "createdAt",coalesce((select e.detail->'missingItems' from pay_formula_event e where e.tenant_id=t.tenant_id and e.formula_id=${id}::uuid and e.test_id=t.id and e.kind='tested' order by e.sequence limit 1),'[]'::jsonb) as "missingItems" from pay_formula_test t where t.revision_id=any(array[${sql.join(versions.map(r=>sql`${r.id}::uuid`),sql`, `)}]::uuid[]) order by t.created_at desc limit 100`),tests:PayFormulaTest[]=[];
 for(const t of candidates)if(await formulaReadRequirementsAllowedTx(tx,ctx,t.context.companyId,t.context.employmentId,t.readRequirements))tests.push(t);
 const usage=await tx.execute<{id:string;code:string;name:string}>(sql`select id,code,name from pay_component where tenant_id=${ctx.tenantId}::uuid and rule->>'kind'='formula_builder' and rule->>'formulaId'=${f.formulaId} order by code`),idLocked=events.some(e=>['linked','activated'].includes(e.kind))||usage.length>0;
 const recent=includeEvaluations?await tx.execute<{id:string;revisionId:string;companyId:string;employmentId:string;readRequirements:FormulaReadRequirements;componentCode:string;period:string;amount:string;createdAt:string}>(sql`select id,revision_id as "revisionId",company_id as "companyId",employment_id as "employmentId",read_requirements as "readRequirements",component_code as "componentCode",period,amount,created_at::text as "createdAt" from pay_formula_evaluation where formula_id=${id}::uuid and tenant_id=${ctx.tenantId}::uuid order by created_at desc,id desc limit 100`):[],evaluations:PayFormulaEvaluationSummary[]=[];
 for(const evaluation of recent)if(await formulaReadRequirementsAllowedTx(tx,ctx,evaluation.companyId,evaluation.employmentId,evaluation.readRequirements)){const {companyId:_company,employmentId:_employment,readRequirements:_requirements,...summary}=evaluation;evaluations.push({...summary,...await evaluationDisplayContextTx(tx,ctx,evaluation.companyId,evaluation.employmentId)});}
 const status=lifecycle?.kind==='deleted'?'deleted':activeRevisionId?'active':lifecycle?.kind==='deactivated'?'inactive':events.some(e=>e.kind==='tested'&&e.revisionId===latest.id&&e.detail.passed)?'tested':'draft';
 return {id:f.id,formulaId:f.formulaId,status,activeRevisionId,latest,versions,tests,evaluations,usage,idLocked,updatedAt:events[0]?.createdAt??f.createdAt,capabilities:{view:true,edit:status!=='deleted',test:status!=='deleted',activate:false,deactivate:false,delete:!idLocked&&status!=='deleted'}};
}
export async function getPayFormula(ctx:SessionContext,id:string){if(!uuid.test(id))return null;return withTenant(ctx,async tx=>{await authority(tx,ctx);return viewTx(tx,ctx,id,true);});}
export async function listPayFormulas(ctx:SessionContext,filters:{search?:string;status?:string;method?:string}={}){return withTenant(ctx,async tx=>{
 await authority(tx,ctx);const pattern='%'+(filters.search??'').trim().slice(0,200).replace(/[\\%_]/g,'\\$&')+'%';const ids=await tx.execute<{id:string}>(sql`select f.id from pay_formula f join lateral(select description,method from pay_formula_revision r where r.formula_id=f.id order by ordinal desc limit 1)r on true where f.tenant_id=${ctx.tenantId}::uuid and (f.formula_id ilike ${pattern} or r.description ilike ${pattern}) ${filters.method?sql`and r.method=${filters.method}`:sql``} order by f.formula_id limit 1001`);if(ids.length>1000)throw new PayFormulaError('Narrow the formula catalogue search.');const result:PayFormulaView[]=[];
 for(const row of ids){const f=await viewTx(tx,ctx,row.id);if(!f||f.status==='deleted'&&filters.status!=='deleted')continue;if(filters.search&&!(`${f.formulaId} ${f.latest.description}`).toLowerCase().includes(filters.search.toLowerCase().slice(0,200)))continue;if(filters.status&&f.status!==filters.status)continue;if(filters.method&&f.latest.method!==filters.method)continue;result.push(f);}return result;
 });}
export async function searchPayFormulaEmployees(ctx:SessionContext,query:string,companyId?:string,dated?:{period:string;asOf:string}){return withTenant(ctx,async tx=>{
 if(companyId&&!uuid.test(companyId))throw new PayFormulaError('Choose a paying company.');
 if(dated&&(!companyId||!/^\d{4}-(0[1-9]|1[0-2])$/.test(dated.period)||!isCalendarDate(dated.asOf)||dated.asOf.slice(0,7)!==dated.period))throw new PayFormulaError('Choose an effective date within the selected payroll month.');
 await authority(tx,ctx,companyId);const pattern='%'+query.trim().slice(0,100).replace(/[\\%_]/g,'\\$&')+'%';
 // The locator retains today's Workforce roster fence. Dated employer membership uses the same
 // assignment/tenure owner as payroll; a financial role alone never opens a private employee roster.
 const rows=await tx.execute<{id:string;companyId:string;code:string;name:string}>(sql`select employment.id,employment.company_id as "companyId",coalesce(employment.employee_code,'') as code,p.full_name as name from employment join person p on p.id=employment.person_id and p.tenant_id=employment.tenant_id where employment.tenant_id=${ctx.tenantId}::uuid and app.can_admin_payroll_for(employment.company_id) and ${workforceEmploymentSetPredicate({tenantId:sql`employment.tenant_id`,companyId:sql`employment.company_id`,voidedAt:sql`employment.voided_at`,importPendingAttemptId:sql`employment.import_pending_attempt_id`})} and (p.full_name ilike ${pattern} or employment.employee_code ilike ${pattern}) ${companyId?dated?sql`and ${employedByCompanyDuring(companyId,dated.asOf,dated.asOf)}`:sql`and employment.company_id=${companyId}::uuid`:sql``} order by employment.employee_code,employment.id limit ${dated?1001:50}`);
 if(!dated||!companyId)return rows;
 if(rows.length>1000)throw new PayFormulaError('Narrow the employee search before choosing a historical payroll context.');
 const segments=await companySegmentsForPeriodBulk(tx,rows.map(row=>row.id),dated.asOf,dated.asOf,new Map(rows.map(row=>[row.id,row.companyId])));
 return rows.filter(row=>segments.get(row.id)?.some(segment=>segment.companyId===companyId)).slice(0,50).map(row=>({...row,companyId}));
 });}
export async function payFormulaOptions(ctx:SessionContext){return withTenant(ctx,async tx=>{
 await authority(tx,ctx);const companies=await tx.execute<{id:string;name:string}>(sql`select id,legal_name as name from company where tenant_id=${ctx.tenantId}::uuid and archived_at is null and app.can_admin_payroll_for(id) order by legal_name`),employees=await tx.execute<{id:string;companyId:string;code:string;name:string}>(sql`select e.id,e.company_id as "companyId",coalesce(e.employee_code,'') as code,p.full_name as name from employment e join person p on p.id=e.person_id and p.tenant_id=e.tenant_id where e.tenant_id=${ctx.tenantId}::uuid and app.can_admin_payroll_for(e.company_id) and ${workforceEmploymentSetPredicate({tenantId:sql`e.tenant_id`,companyId:sql`e.company_id`,voidedAt:sql`e.voided_at`,importPendingAttemptId:sql`e.import_pending_attempt_id`})} order by e.employee_code,e.id limit 50`),cycles=await tx.execute<{id:string;companyId:string;code:string;label:string}>(sql`select id,company_id as "companyId",coalesce(code,id::text) as code,name as label from payroll_cycle where tenant_id=${ctx.tenantId}::uuid and archived_at is null and app.can_admin_payroll_for(company_id) order by code`),payItems=await tx.execute<{code:string;name:string;label:string}>(sql`select code,name,coalesce(label,name) as label from pay_component where tenant_id=${ctx.tenantId}::uuid and archived_at is null and kind<>'contribution' order by code`),formulas=await tx.execute<{formulaId:string}>(sql`select formula_id as "formulaId" from pay_formula where tenant_id=${ctx.tenantId}::uuid order by formula_id`),activeFormulas:{id:string;formulaId:string;description:string;revisionId:string;dependencies:string[]}[]=[];
 // Availability is the saved catalogue fact, independent of optional receipts or changing runtime inputs.
 // Link/save and payroll recheck the dependency graph and source readiness rather than hiding saved IDs.
 for(const f of formulas){
  const [a]=await tx.execute<{id:string;formulaId:string;description:string;revisionId:string;dependencies:string[]}>(sql`select saved.id,saved.code as "formulaId",r.description,saved.revision_id as "revisionId",saved.dependencies from app.pay_formula_saved(${f.formulaId}) saved join pay_formula_revision r on r.id=saved.revision_id and r.tenant_id=${ctx.tenantId}::uuid`);
  if(a)activeFormulas.push(a);
 }
 // db45b286 — what each ORP total counts, from the ticks and the saved calculations. An item paid by a formula that reads a
 // total is already left out of it here, so a formula in front of the reader shows the list payroll will use.
 const orpPlan=planOrpTotals((await payCatalogNodesTx(tx,ctx.tenantId)).filter(n=>!n.archived)),labels=new Map(payItems.map(p=>[p.code.trim().toUpperCase(),p.label]));
 const orpNamed=(codes:ReadonlySet<string>)=>[...codes].sort().map(itemKey=>({code:itemKey,name:labels.get(itemKey)??itemKey}));
 const orpItems=Object.fromEntries(ORP_TOTAL_REFS.map(ref=>[ref,{counted:orpNamed(orpPlan.members[ref]),leftOut:orpNamed(orpPlan.leftOut[ref])}])) as Record<OrpTotalRef,{counted:{code:string;name:string}[];leftOut:{code:string;name:string}[]}>;
 return {personnelFields:await personnelFormulaLibraryTx(tx,ctx,companies),companies,employees,cycles,payItems:payItems.filter(p=>!isStatutoryComponent(p.code)).map(({code:itemCodeText,name})=>({code:itemCodeText,name})),orpItems,activeFormulas,accumulations:await loadFormulaAccumulationGroupsTx(tx,ctx),capabilities:{view:true,edit:true,test:true,activate:false,deactivate:false,delete:true}};
 });}

export async function listPayFormulaBatches(ctx:SessionContext,p:{companyId:string;period:string;cycleId:string}){return withTenant(ctx,async tx=>{
 if(!uuid.test(p.companyId)||!uuid.test(p.cycleId)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(p.period))throw new PayFormulaError('Choose a company, period and payroll cycle.');await authority(tx,ctx,p.companyId);
 const rows=await tx.execute<{id:string;runSeq:number;status:string}>(sql`select id,run_seq as "runSeq",status from payroll_batch where tenant_id=${ctx.tenantId}::uuid and company_id=${p.companyId}::uuid and pay_period=${p.period} and (payroll_cycle_id=${p.cycleId}::uuid or (payroll_cycle_id is null and exists(select 1 from payroll_cycle c where c.id=${p.cycleId}::uuid and c.company_id=${p.companyId}::uuid and c.run_type=payroll_batch.run_type))) order by run_seq,id limit 1001`);if(rows.length>1000)throw new PayFormulaError('Too many matching payroll runs. Narrow the selected period and cycle.');return rows;
 });}

/** Metadata-only registration, under the same fresh administrator and catalogue custody as formulas. */
export async function registerPayFormulaPersonnelField(ctx:SessionContext,input:{sourceKey:string;label:string;description:string;enabled:boolean}){
 if(!PAY_FORMULA_PERSONNEL_ADAPTERS.some(adapter=>adapter.key===input.sourceKey)||typeof input.label!=='string'||!input.label.trim()||input.label.trim().length>120||typeof input.description!=='string'||!input.description.trim()||input.description.trim().length>1000||typeof input.enabled!=='boolean')throw new PayFormulaError('Choose a supported typed source and supply its label and description.');
 return locked(ctx,async tx=>{await tx.execute(sql`select app.pay_formula_personnel_register(${input.sourceKey},${input.label.trim()},${input.description.trim()},${input.enabled})`);return {saved:true};});
}

/** Page reads take shared Access; neither formula catalogue writes nor payroll locks are needed. */
export async function payFormulaCodeChoices(ctx:SessionContext,input:{key:string;search?:string;offset?:number}){
 return withTenant(ctx,async tx=>{await lockAccessConfigurationReadTx(tx,ctx.tenantId);await authority(tx,ctx);return personnelFormulaCodePageTx(tx,ctx,input);},{readOnlySnapshot:true});
}
