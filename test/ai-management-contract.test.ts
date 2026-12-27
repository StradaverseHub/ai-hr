import {aiBoundaryViolations,parseAiSource} from '../scripts/ai-caller-drift';
import {guardFiles} from '../scripts/gate-affected-plan';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname,join,normalize } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { AI_FEATURES, TEMPLATE_ONLY_AI_FEATURES, isTemplateOnlyAiFeature } from '../lib/ai/features';
import { MODULE_CATALOG, SETTING_CATALOG } from '../packs/catalog';
const read=(p:string)=>readFileSync(p,'utf8');
const walk=(p:string):string[]=>readdirSync(p,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(join(p,e.name)):/\.(?:[cm]?[jt]sx?)$/.test(e.name)?[join(p,e.name)]:[]);
const coreCallers:Record<string,string>={'core/assistant.ts':'hr_assistant','core/feedback.ts':'feedback_planning','core/handbook/provider-model.ts':'hr_assistant','core/input-triage.ts':'claims_triage','core/pay-rule-ai.ts':'pay_rule_draft','core/pay-formula-ai.ts':'pay_rule_draft','core/payroll-anomaly-narrate.ts':'payroll_explanation','core/payroll-hypothesis.ts':'payroll_hypotheses','core/performance.ts':'performance_pm','core/readiness-nudge.ts':'readiness_reminders','core/report-ai.ts':'report_insight'};
// Callers whose provider configuration is issued for ONE named workload by a governed seam other than a
// literal resolveActiveAiConfig: the snapshot-governed module agent flows (governedAiConfig in the release
// owner, handed only to the two synthetic harnesses, which admit every call under that same feature) and the
// personnel import header assistant (resolveActiveAiConfig through its FEATURE constant). Every entry names
// registered features and must show each listed seam; an unregistered caller still fails above. `refusals` are seams
// in the owners that refuse part of a path (AI-native S8); `uncalled` names an entry point that nothing scanned may call,
// for a helper whose issuer was retired; wiring one again means registering its issuer and seams here.
const governedCallers:Record<string,{features:readonly string[];seams:readonly RegExp[];issuedBy?:string;issuerImport?:string;issuerSeams?:readonly RegExp[];refusals?:readonly {file:string;seam:RegExp}[];uncalled?:string}>={
 // Shared closed analysis entrypoint: config feature stays server-issued; projection and native replay bind exact bytes.
 'core/ai-payroll-comparison-analysis.ts':{features:['payroll_explanation'],seams:[/resolveActiveAiConfig\(tx,ctx,'payroll_explanation'\)/,/executePayrollComparisonTx\(tx,current,/,/generatePrivateAiAnalysis\(configuration,/]},
 'core/ai-domain-analysis.ts':{features:['report_insight'],seams:[/resolveActiveAiConfig\(tx,await authorizeSourceTx\(tx,ctx,selected\),'report_insight'\)/,/generatePrivateAiTaskAnalysis\(configuration,'aggregate_snapshot_analysis_v1',/,/await authorizeSourceTx\(tx,current,selected\)/,/return domainAnalysisProjection\(selected.domain,source\)/]},
 'core/ai-workforce-analysis.ts':{features:['report_insight'],seams:[/resolveActiveAiConfig\(tx,fresh,'report_insight'\)/,/authorizeSourceTx\(tx,current,selected\)/,/generatePrivateAiAnalysis\(configuration,/]},
 'core/ai-governance.ts':{features:AI_FEATURES.map(feature=>feature.id),seams:[/const issued=issuedConfigurations.get\(configuration\)/,/prepareProviderAnalysis\(binding,source\)/,/bindProviderPrivacyRequest\(next,/,/generateDraft\(prepared.configuration,prepared.args\)/]},
 // Native proposal-only flows admit the exact source through the shared private-task gateway.
 'packs/job-architecture/owner.ts':{features:['module_agent_planning'],seams:[
  /resolveActiveAiConfig\(tx,ctx,'module_agent_planning'\)/,
  /preparePrivateAiTask\(initial\.configuration,policy\.JOB_ARCHITECTURE_AI_CONTRACT,async\(tx,current\)=>\{const d=await adviceSourceTx\(tx,current,p\);return d\.source;\}\)/,
  /prepared\.operation!=='draft'/,/generateDraft\(prepared\.configuration,prepared\.args\)/,/prepared\.dispose\(\)/,
 ]},
 'packs/rewards/advisor.ts':{features:['report_insight'],seams:[
  /resolveActiveAiConfig\(tx,ctx,'report_insight'\)/,
  /preparePrivateAiTask\(configuration,'rewards_advisor_outline_v1',async tx=>/,
  /advisorFingerprintTx\(tx,id\)!==before\.sourceDigest/,
  /return\{sourceFingerprint:before\.sourceDigest,reasonRefs:before\.candidate\.reasons\}/,
  /task\.operation!=='draft'/,/generateDraft\(task\.configuration,task\.args\)/,/task\?\.dispose\(\)/,
 ]},
 // Recruitment slice 24: locked until the owner records the recruitment_match_summary_v1 provider-data approval.
 'packs/recruitment/match-summary.ts':{features:['report_insight'],seams:[
  /resolveActiveAiConfig\(tx, s, 'report_insight'\)/,
  /preparePrivateAiTask\(configuration, RECRUITMENT_MATCH_CONTRACT, async \(tx\) => \(await matchSourceTx\(tx, s, applicationId\)\)\.source\)/,
  /task\.operation !== 'draft'/,/generateDraft\(task\.configuration, task\.args\)/,/task\?\.dispose\(\)/,
 ]},
 'core/assistant-import.ts':{features:['hr_assistant'],seams:[/const FEATURE\s*=\s*'hr_assistant'/,/resolveActiveAiConfig\(tx,\s*ctx,\s*FEATURE\)/,/withAiAdmissionCheck\(cfg,FEATURE/]},
 // AI-native S8 (ADR-0023 addendum, 14 December 2026): a company's candidate key is never used for a model call, so
 // nothing issues this fixed synthetic protocol a configuration any more. It keeps its own fail-closed seams; the
 // candidate evaluation owner checks the consent and refuses on the server (and refuses activation), importing this
 // module for its summary type only; the candidate snapshot owner refuses too; and nothing scanned calls the protocol.
 'lib/ai/provider-protocol.ts':{features:['provider_evaluation'],seams:[/if \(configuration\.provider !== 'openrouter' \|\| !configuration\.governance\) return unavailable\(\);/,/import \{preparePrivateAiTask,withAiRunObserver\} from '\.\.\/\.\.\/core\/ai-governance';/,/const cfg=withAiRunObserver\(configuration,\{/,/return preparePrivateAiTask\(cfg,id,async\(\)=>source\)/,/preparedCall\('synthetic_protocol_echo_v1',\{marker\}\)/,/preparedCall\('synthetic_protocol_tools_v1',\{marker,stage:'first',callId:null\}\)/,/preparedCall\('synthetic_protocol_tools_v1',\{marker,stage:'final',callId:call.id\}\)/],
  uncalled:'runProviderProtocolEvaluation',refusals:[
   {file:'core/ai-provider-readiness.ts',seam:/^import type \{ ProviderProtocolSummary \} from '\.\.\/lib\/ai\/provider-protocol';$/m},
   {file:'core/ai-provider-readiness.ts',seam:/const unavailable = \(\): never => \{ throw new AiProviderReadinessError\('unavailable'\); \};/},
   {file:'core/ai-provider-readiness.ts',seam:/async function evaluateProviderCandidateActivity\(_ctx: SessionContext, input: ProviderEvaluationConsent\): Promise<ProviderEvaluationResult> \{\s*if \(!Consent\.safeParse\(input\)\.success\) throw new AiProviderReadinessError\('consent_required'\);\s*return unavailable\(\);\s*\}/},
   {file:'core/ai-provider-readiness.ts',seam:/export async function activateOpenRouterCandidateTx\([^)]*\): Promise<\{ rowId: string; evaluationId: string \}> \{\s*return unavailable\(\);\s*\}/},
   {file:'core/ai-provider-snapshot.ts',seam:/export async function resolveAiProviderCandidateSnapshotTx\([^)]*\): Promise<AiProviderSnapshot> \{\s*return refuse\(\);\s*\}/},
  ]},
 'core/assistant-conversation-harness.ts':{features:['module_agent_evaluation'],seams:[/withAiAdmissionLifecycle\(cfg,\s*'module_agent_evaluation'/],issuedBy:'core/module-agent-releases.ts'},
 'core/module-agent-prompt-harness.ts':{features:['module_agent_evaluation'],seams:[/withAiAdmissionLifecycle\(cfg,\s*'module_agent_evaluation'/],issuedBy:'core/module-agent-releases.ts'},
 'core/module-agent-releases.ts':{features:['module_agent_evaluation','module_agent_planning'],seams:[/governedAiConfig\([^()]*'module_agent_evaluation'\)/,/governedAiConfig\([^()]*'module_agent_planning'\)/,/withAiAdmissionLifecycle\([^,()]*,\s*'module_agent_planning'/]},
 // Dormant WP14 helper remains source-scanned; no mounted acceptance/activation authority is restored. AI-native S8:
 // its snapshot owner evaluates only AI HR's operator account (the environment target) and refuses a company's pending
 // key or saved candidate, so the provider_evaluation configuration this helper issues is always the operator's.
 'core/ai-provider-baseline.ts':{features:['provider_evaluation'],seams:[/snapshot = await resolveAiProviderBaselineSnapshotTx\(tx, ctx, target\)/,/governedAiConfig\(ctx,\s*snapshot,\s*'provider_evaluation'\)/,/bindStrictAiSpendRoot\(governedAiConfig/],
  refusals:[
   {file:'core/ai-provider-snapshot.ts',seam:/export async function resolveAiProviderBaselineSnapshotTx\(tx: Tx, ctx: SessionContext, target: AiProviderBaselineTarget\): Promise<AiProviderSnapshot> \{\s*if \(!target \|\| typeof target !== 'object'\) return refuse\(\);\s*if \(target\.kind !== 'environment'\) return refuse\(\);/},
   {file:'core/ai-provider-snapshot.ts',seam:/const binding = readOperatorProviderBinding\(ctx\);\s*if \(!binding\) return refuse\(\);\s*const configuration = binding\.configuration, fingerprint = digest\(\['environment-baseline-v1'/},
  ]},
 'core/personnel-import-assistance.ts':{features:['personnel_import_mapping'],seams:[/const FEATURE\s*=\s*'personnel_import_mapping'/,/resolveActiveAiConfig\(tx,\s*ctx,\s*FEATURE\)/]},
 // Noveri conversation turns (ADR-0169 §5.1): the turn owner resolves the hr_assistant configuration, binds it to the
 // Assistant question root and hands it only to the gateway model client, which prepares every call under the reviewed
 // teras_harness_turn_v1 contract before the shared converse gateway. issuerSeams replaces the governedAiConfig default.
 'core/teras-wiring/model-client.ts':{features:['hr_assistant'],issuedBy:'core/teras-wiring/turn.ts',issuerImport:"from './model-client'",
  seams:[/preparePrivateAiTask\(observed,TERAS_HARNESS_CONTRACT,/,/if\(prepared\.operation!=='conversation'\)throw/,/converse\(prepared\.configuration,prepared\.args\)/,/converseStream\(prepared\.configuration,prepared\.args,/],
  issuerSeams:[/const cfg=await resolveActiveAiConfig\(tx,ctx,'hr_assistant'\)/,/bindAiSpendTaskTx\(tx,ctx,cfg,\{kind:'assistant_question'\}\)/,/model:gatewayModelClient\(admitted\.configuration,totals\)/]},
 // AI-native S7: the agent planner's gateway client resolves agent_skill_planning under the run's narrowed grantor
 // session, binds the strict agent root at the run id, checks the run per admission and prepares every call under the
 // agent_planner_step_v1 contract (declared only: refused as unreviewed until an approval exists).
 'core/agent-run/planner-gateway.ts':{features:['agent_skill_planning'],seams:[/const FEATURE:AiFeatureId='agent_skill_planning'/,/resolveActiveAiConfig\(tx,scope\.ctx,FEATURE\)/,
  /bindStrictAiSpendRoot\(resolved,\{rootTaskId:scope\.runId,kind:'agent'\}\)/,/withAiAdmissionCheck\(rooted,FEATURE,/,/preparePrivateAiTask\(checked,AGENT_PLANNER_CONTRACT,async\(\)=>source\)/,
  /prepared\.operation!=='conversation'/,/converse\(prepared\.configuration,prepared\.args\)/,/finally\{prepared\.dispose\(\);\}/]},
};
// Shared Performance provider seam: it resolves no configuration of its own and admits every call under the
// calling Performance feature. Its call sites ARE provider call sites, so each is held to the same rule as a
// direct call (a Performance pack file that resolves through assessmentAiConfigTx); the seam shows its admission.
const performanceSeam={file:'packs/performance/onehr/provider-source-draft.ts',calls:['generatePerformanceSourceDraft','generatePerformanceNativeOutline'],admission:/withAiAdmissionCheck\(cfg,\s*`performance_\$\{feature\}`/};
// Explicit workload ownership, not a lower-bound substitute. Shared/native wrappers still count
// at their actual callers; the native owner has two distinct protected transport call sites.
const performanceCallers:Record<string,number>={
 'packs/performance/onehr/admin-agent-service.ts':1,
 'packs/performance/onehr/ai.ts':1,
 'packs/performance/onehr/calibration-conversation.ts':1,
 'packs/performance/onehr/career-draft-service.ts':1,
 'packs/performance/onehr/competency-insight-service.ts':1,
 'packs/performance/onehr/development-suggestion-service.ts':1,
 'packs/performance/onehr/evidence-reading.ts':1,
 'packs/performance/onehr/feedback-conversation.ts':1,
 'packs/performance/onehr/guide-service.ts':1,
 'packs/performance/onehr/idp-fit-service.ts':1,
 'packs/performance/onehr/insight-service.ts':1,
 'packs/performance/onehr/potential-insight-service.ts':1,
 'packs/performance/onehr/provider-source-draft.ts':2,
 'packs/performance/onehr/record-insight-service.ts':1,
 'packs/performance/onehr/review-command-ai.ts':2,
 'packs/performance/onehr/rewrite-service.ts':1,
 'packs/performance/onehr/talent-insight-service.ts':1,
 'packs/performance/onehr/written-remarks-service.ts':1,
};
// Closed native owners, including BOTH governed Performance wrappers. Explicit source owners
// detect lost paths without treating textual call count as a measure of business coverage.
const performanceOwners:Record<string,Record<string,string>>={
  "packs/performance/onehr/admin-agent-service.ts": {
    "askAssessmentAdmin": "generateDraft"
  },
  "packs/performance/onehr/ai.ts": {
    "draftOnehrNarrative": "generateDraft"
  },
  "packs/performance/onehr/calibration-conversation.ts": {
    "sendCalibrationMessage": "generatePerformanceSourceDraft"
  },
  "packs/performance/onehr/career-draft-service.ts": {
    "suggestAssessmentCareerPlan": "generateDraft"
  },
  "packs/performance/onehr/competency-insight-service.ts": {
    "getAssessmentCompetencyInsight": "generateDraft"
  },
  "packs/performance/onehr/development-suggestion-service.ts": {
    "suggestAssessmentDevelopmentGoals": "generateDraft"
  },
  "packs/performance/onehr/evidence-reading.ts": {
    "readAssessmentFileTexts": "readImage"
  },
  "packs/performance/onehr/feedback-conversation.ts": {
    "sendFeedbackMessage": "generatePerformanceSourceDraft"
  },
  "packs/performance/onehr/guide-service.ts": {
    "askPerformanceGuide": "generateDraft"
  },
  "packs/performance/onehr/idp-fit-service.ts": {
    "getAssessmentIdpFit": "generatePerformanceNativeOutline"
  },
  "packs/performance/onehr/insight-service.ts": {
    "getAssessmentPerformanceInsight": "generateDraft"
  },
  "packs/performance/onehr/potential-insight-service.ts": {
    "getAssessmentPotentialInsight": "generatePerformanceNativeOutline"
  },
  "packs/performance/onehr/provider-source-draft.ts": {
    "generatePerformanceNativeOutline": "generateDraft",
    "generatePerformanceSourceDraft": "generateDraft"
  },
  "packs/performance/onehr/record-insight-service.ts": {
    "getAssessmentRecordInsight": "generatePerformanceNativeOutline"
  },
  "packs/performance/onehr/review-command-ai.ts": {
    "confirmLiteral": "generateDraft",
    "proposeSettingSuggestion": "generateDraft"
  },
  "packs/performance/onehr/rewrite-service.ts": {
    "rewriteAssessmentField": "generateDraft"
  },
  "packs/performance/onehr/talent-insight-service.ts": {
    "getAssessmentTalentInsight": "generatePerformanceNativeOutline"
  },
  "packs/performance/onehr/written-remarks-service.ts": {
    "getAssessmentWrittenRemarks": "generatePerformanceNativeOutline"
  }
};
// The public owner narrows execution through its explicit child switch before its private
// implementation reaches the provider. Keep both the public entry and concrete dispatch checked.
const controlledPerformanceOwners:Record<string,{implementation:string;keys:readonly string[]}>= {
 askAssessmentAdmin:{implementation:'askAssessmentAdminActivity',keys:['read:operation_performance_admin']},
 suggestAssessmentCareerPlan:{implementation:'suggestAssessmentCareerPlanActivity',keys:['read:operation_career_plan']},
 getAssessmentCompetencyInsight:{implementation:'getAssessmentCompetencyInsightActivity',keys:['read:operation_competency_insight']},
 suggestAssessmentDevelopmentGoals:{implementation:'suggestAssessmentDevelopmentGoalsActivity',keys:['read:operation_development_goals']},
 askPerformanceGuide:{implementation:'askPerformanceGuideActivity',keys:['read:operation_performance_guide']},
 getAssessmentPerformanceInsight:{implementation:'getAssessmentPerformanceInsightActivity',keys:['read:operation_performance_insight']},
 rewriteAssessmentField:{implementation:'rewriteAssessmentFieldActivity',keys:['read:operation_performance_rewrite']},
 draftOnehrNarrative:{implementation:'draftOnehrNarrativeActivity',keys:['read:operation_performance_narrative']},
 sendCalibrationMessage:{implementation:'sendCalibrationMessageActivity',keys:['read:operation_performance_calibration']},
 sendFeedbackMessage:{implementation:'sendFeedbackMessageActivity',keys:['read:operation_performance_feedback']},
 readAssessmentFileTexts:{implementation:'readAssessmentFileTextsActivity',keys:['read:operation_performance_evidence_vision']},
 getAssessmentIdpFit:{implementation:'getAssessmentIdpFitActivity',keys:['read:operation_idp_fit']},
 getAssessmentPotentialInsight:{implementation:'getAssessmentPotentialInsightActivity',keys:['read:operation_potential_insight']},
 getAssessmentTalentInsight:{implementation:'getAssessmentTalentInsightActivity',keys:['read:operation_talent_insight']},
 proposeSettingSuggestion:{implementation:'proposeSettingSuggestionActivity',keys:['read:operation_performance_setting_suggestion']},
 generateRewardAdvisor:{implementation:'generateRewardAdvisorActivity',keys:['read:operation_rewards_advice']},
 suggestMatchSummary:{implementation:'suggestMatchSummaryActivity',keys:['read:operation_recruitment_match_summary']},
 getAssessmentRecordInsight:{implementation:'getAssessmentRecordInsightActivity',keys:['read:operation_record_present','read:operation_record_cycle','read:operation_record_trend']},
 getAssessmentWrittenRemarks:{implementation:'getAssessmentWrittenRemarksActivity',keys:['read:operation_written_performance','read:operation_written_potential']},
 generateArchitectureAdvice:{implementation:'generateArchitectureAdviceActivity',keys:['read:operation_architecture_advice','read:operation_architecture_position','read:operation_architecture_description','read:operation_architecture_outlier']},
};
const protectedOwners:Record<string,Record<string,string>>={
 'packs/job-architecture/owner.ts':{generateArchitectureAdvice:'generateDraft'},
 'packs/rewards/advisor.ts':{generateRewardAdvisor:'generateDraft'},
 'packs/recruitment/match-summary.ts':{suggestMatchSummary:'generateDraft'},
};
const analysisCalls=['generatePrivateAiAnalysis','generatePrivateAiTaskAnalysis'];
const workloadCalls=['generateDraft','readImage','converse','converseStream',...analysisCalls,...performanceSeam.calls];
const importOwner=(file:string,specifier:string)=>{
 const path=normalize(specifier.startsWith('@/')?specifier.slice(2):specifier.startsWith('.')?join(dirname(file),specifier):specifier);
 return path==='lib/ai'||path==='lib/ai/index'?'lib/ai/index.ts':/\.[cm]?[jt]sx?$/.test(path)?path:path+'.ts';
};
function workloadSource(file:string,src:string){
 const tree=parseAiSource(file,src),aliases=new Map<string,{name:string;owner:string}>(),namespaces=new Map<string,string>();
 for(const statement of tree.statements)if(ts.isImportDeclaration(statement)&&ts.isStringLiteral(statement.moduleSpecifier)&&statement.importClause?.namedBindings){
  const owner=importOwner(file,statement.moduleSpecifier.text),bindings=statement.importClause.namedBindings;
  if(ts.isNamedImports(bindings))for(const name of bindings.elements)aliases.set(name.name.text,{name:(name.propertyName??name.name).text,owner});
  else if(ts.isNamespaceImport(bindings))namespaces.set(bindings.name.text,owner);
 }
 // A literal lazy import retains canonical ownership inside its own lexical block. Do not
 // attribute the same local name elsewhere in the file to that import.
 const lazy=new Map<ts.Node,Map<string,{name:string;owner:string}>>();
 const bindLazy=(node:ts.Node)=>{
  if(ts.isVariableDeclaration(node)&&ts.isObjectBindingPattern(node.name)&&node.initializer&&ts.isAwaitExpression(node.initializer)){
   const load=node.initializer.expression;
   if(ts.isCallExpression(load)&&load.expression.kind===ts.SyntaxKind.ImportKeyword&&load.arguments.length===1&&ts.isStringLiteral(load.arguments[0])){
    let scope:ts.Node=node.parent;
    while(!ts.isBlock(scope)&&!ts.isSourceFile(scope))scope=scope.parent;
    const bindings=lazy.get(scope)??new Map<string,{name:string;owner:string}>();
    for(const element of node.name.elements){
     const imported=element.propertyName??element.name;
     if(ts.isIdentifier(element.name)&&!element.dotDotDotToken&&!element.initializer&&(ts.isIdentifier(imported)||ts.isStringLiteral(imported)))
      bindings.set(element.name.text,{name:imported.text,owner:importOwner(file,load.arguments[0].text)});
    }
    lazy.set(scope,bindings);
   }
  }
  ts.forEachChild(node,bindLazy);
 };
 bindLazy(tree);
 const identifierOwner=(node:ts.Identifier)=>{
  for(let scope:ts.Node|undefined=node.parent;scope;scope=scope.parent){
   const imported=lazy.get(scope)?.get(node.text);
   if(imported)return imported;
  }
  return aliases.get(node.text)??{name:node.text};
 };
 const calls:{name:string;owner?:string}[]=[];let admission=false,shared=false,privatePreparation=false;
 const visit=(node:ts.Node)=>{if(ts.isCallExpression(node)){
  const call:{name:string;owner?:string}|undefined=ts.isIdentifier(node.expression)?identifierOwner(node.expression):
   ts.isPropertyAccessExpression(node.expression)&&ts.isIdentifier(node.expression.expression)&&namespaces.has(node.expression.expression.text)?{name:node.expression.name.text,owner:namespaces.get(node.expression.expression.text)}:undefined;
  if(call){
   if(workloadCalls.includes(call.name))calls.push(call);
   if(call.name==='preparePrivateAiTask'&&call.owner==='core/ai-governance.ts')privatePreparation=true;
   if(call.name==='withAiAdmissionCheck'&&call.owner==='core/ai-governance.ts')admission=true;
   if(performanceSeam.calls.includes(call.name)&&call.owner===performanceSeam.file)shared=true;
  }
 }ts.forEachChild(node,visit);};visit(tree);
 return {calls,admission,shared,privatePreparation};
}
function assertWorkloadOwner(file:string,src:string){
 const {calls,admission,shared,privatePreparation}=workloadSource(file,src);
 expect(aiBoundaryViolations(file,src),file).toEqual([]);
 if(!calls.length)return {kind:null,count:0};
 for(const call of calls){
  const owner=performanceSeam.calls.includes(call.name)?performanceSeam.file:analysisCalls.includes(call.name)?'core/ai-governance.ts':'lib/ai/index.ts';
  expect(call.owner,`${file}:${call.name} must use its canonical imported owner`).toBe(owner);
 }
 if(file.startsWith('core/')||governedCallers[file]){
  const governed=governedCallers[file];
  if(governed){
   if(protectedOwners[file]){
    expect(calls,`${file} has one protected native dispatch per owner`).toHaveLength(Object.keys(protectedOwners[file]).length);
    expect(privatePreparation,`${file} must use the canonical private-task preparation owner`).toBe(true);
   }
   for(const feature of governed.features)expect(AI_FEATURES.some(f=>f.id===feature),`${file}:${feature}`).toBe(true);
   for(const seam of governed.seams)expect(src,`${file} ${seam}`).toMatch(seam);
   for(const {file:owner,seam} of governed.refusals??[])expect(read(owner),`${owner} refuses for ${file}: ${seam}`).toMatch(seam);
   if(governed.uncalled){
    expect(src,`${file} still defines ${governed.uncalled}`).toMatch(new RegExp(`export async function ${governed.uncalled}\\(`));
    expect(governed.issuedBy,`${file} names no issuer while ${governed.uncalled} has no caller`).toBeUndefined();
   }
   if(governed.issuedBy){const issuer=read(governed.issuedBy);expect(issuer,`${governed.issuedBy} issues ${file}`).toContain(governed.issuerImport??`from './${file.slice('core/'.length,-'.ts'.length)}'`);
    if(governed.issuerSeams)for(const seam of governed.issuerSeams)expect(issuer,`${governed.issuedBy} ${seam}`).toMatch(seam);
    else for(const feature of governed.features)expect(issuer).toMatch(new RegExp(`governedAiConfig\\([^()]*'${feature}'\\)`));}
  }else{expect(coreCallers[file],`${file} needs a registered capability`).toBeTruthy();expect(src,`${file} resolves ${coreCallers[file]}`).toMatch(new RegExp(`resolveActiveAiConfig\\(tx,\\s*ctx,\\s*'${coreCallers[file]}'\\)`));}
  return {kind:'core',count:calls.length};
 }
 expect(file.startsWith('packs/performance/onehr/'),`${file} needs a governed configuration seam`).toBe(true);
 expect(performanceCallers[file],`${file} needs a registered Performance caller`).toBe(calls.length);
 if(file===performanceSeam.file)expect(src).toMatch(performanceSeam.admission);
 else{
  expect(src,`${file} must resolve the actual Performance configuration`).toContain('assessmentAiConfigTx');
  expect(admission||shared,`${file} must call an imported admission owner or governed Performance wrapper`).toBe(true);
 }
 return {kind:'pack',count:calls.length};
}
describe('complete AI management inventory and boundary',()=>{
 // Explicit timeout: measured 22.2 s against the global 30 s in gate 42958137526.
 it('registers every production AI workload caller and keeps providers behind the shared gateway',()=>{
  const coreFound:string[]=[],packFound:Record<string,number>={};let packCalls=0;
  const uncalled=Object.entries(governedCallers).flatMap(([file,g])=>g.uncalled?[{file,entry:g.uncalled,pattern:new RegExp(`\\b${g.uncalled}\\b`)}]:[]),callers:string[]=[];
  expect(uncalled.map(u=>u.entry)).toEqual(['runProviderProtocolEvaluation']);
  for(const file of [...walk('core'),...walk('packs'),...walk('app'),...walk('lib'),...walk('scripts')]){
   const src=read(file),found=assertWorkloadOwner(file,src);
   for(const u of uncalled)if(file!==u.file&&u.pattern.test(src))callers.push(`${file} names ${u.entry}`);
   if(found.kind==='core')coreFound.push(file);
   if(found.kind==='pack'){packFound[file]=found.count;packCalls+=found.count;}
  }
  // AI-native S8: a helper whose issuer was retired stays uncalled until its issuer and seams are registered again.
  expect(callers).toEqual([]);
  expect(coreFound.sort()).toEqual([...Object.keys(coreCallers),...Object.keys(governedCallers)].sort());expect(packCalls).toBeGreaterThan(15);
  expect(packFound).toEqual(performanceCallers);expect(Object.keys(packFound)).toHaveLength(18);expect(packCalls).toBe(20);
  // Check the concrete named caller body too, so keeping a file/import while dropping its supported
  // operation cannot satisfy the inventory. Nested functions remain inside their real native owner.
  for(const [file,owners] of Object.entries({...performanceOwners,...protectedOwners})){
   const src=read(file),tree=parseAiSource(file,src);
   const declarations=new Map<string,ts.FunctionDeclaration>();
   const collect=(node:ts.Node)=>{if(ts.isFunctionDeclaration(node)&&node.name)declarations.set(node.name.text,node);ts.forEachChild(node,collect);};collect(tree);
   for(const [owner,call] of Object.entries(owners)){
    const declaration=declarations.get(owner);expect(declaration,`${file} retains native owner ${owner}`).toBeDefined();
    const controlled=controlledPerformanceOwners[owner];
    if(controlled){
     expect(declaration?.modifiers?.some(modifier=>modifier.kind===ts.SyntaxKind.ExportKeyword),owner+' stays public').toBe(true);
     const body=declaration!.body!,callbacks:ts.CallExpression[]=[];
     const findBoundary=(node:ts.Node)=>{if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='withAiCentreFunction')callbacks.push(node);ts.forEachChild(node,findBoundary);};findBoundary(body);
     expect(callbacks.some(call=>{const callback=call.arguments[2];return callback&&ts.isArrowFunction(callback)&&ts.isCallExpression(callback.body)&&ts.isIdentifier(callback.body.expression)&&callback.body.expression.text===controlled.implementation;}),owner+' delegates through its actual control callback').toBe(true);
     for(const key of controlled.keys)expect(body.getText(tree),owner+' names its registered child').toContain("'"+key+"'");
     const implementation=declarations.get(controlled.implementation);
     expect(implementation,owner+' retains its private implementation').toBeDefined();
     expect(implementation?.modifiers?.some(modifier=>modifier.kind===ts.SyntaxKind.ExportKeyword)??false).toBe(false);
     expect(implementation?.body?.getText(tree),`${file}#${owner} dispatches through its controlled implementation`).toMatch(new RegExp(`\\b${call}\\s*\\(`));
    }else expect(declaration?.body?.getText(tree),`${file}#${owner} invokes ${call}`).toMatch(new RegExp(`\\b${call}\\s*\\(`));
   }
  }
  // Since the provider snapshot owner (ADR-0131, 64651f101) the tenant row and platform fallback are one
  // snapshot, so the active resolver issues exactly one governed configuration and nothing ungoverned.
  const config=read('core/ai-config.ts');expect(config.match(/governedAiConfig\(/g)?.length).toBe(1);
  expect(config).toMatch(/const snapshot\s*=\s*await resolveAiProviderSnapshotTx\(tx,\s*ctx\);\s*return snapshot\s*\?\s*governedAiConfig\(ctx,\s*snapshot,\s*feature\)\s*:\s*null;/);
 },90_000);
 it('sees calls after TypeScript generics and preserves canonical aliased and namespace wrapper ownership',()=>{
  const generic='const run=<T>(fn:()=>T):T=>fn();';
  const admin=workloadSource('packs/performance/onehr/admin-agent-service.ts',read('packs/performance/onehr/admin-agent-service.ts'));
  expect(admin.calls).toEqual([{name:'generateDraft',owner:'lib/ai/index.ts'}]);expect(admin.admission).toBe(true);
  expect(workloadSource('core/fixture.ts',`import {generateDraft as draft} from '../lib/ai'; ${generic} draft(cfg,args);`).calls).toEqual([{name:'generateDraft',owner:'lib/ai/index.ts'}]);
  const lazyDraft="async function scoped(){const {generateDraft:draft}=await import('../lib/ai'); draft(cfg,args);} function outside(){generateDraft(cfg,args);}";
  expect(workloadSource('core/fixture.ts',lazyDraft).calls).toEqual([{name:'generateDraft',owner:'lib/ai/index.ts'},{name:'generateDraft'}]);
  expect(workloadSource('core/fixture.ts',lazyDraft.replace('../lib/ai','./rogue')).calls[0]).toEqual({name:'generateDraft',owner:'core/rogue.ts'});
  expect(workloadSource('core/fixture.tsx',`import * as ai from '../lib/ai'; const view=<div/>; ai.converse(cfg,args);`).calls).toEqual([{name:'converse',owner:'lib/ai/index.ts'}]);
  expect(workloadSource('core/fixture.ts',"import {generatePrivateAiTaskAnalysis as analyse} from './ai-governance'; analyse(cfg,id,read);").calls).toEqual([{name:'generatePrivateAiTaskAnalysis',owner:'core/ai-governance.ts'}]);
  const file='packs/performance/onehr/idp-fit-service.ts';
  for(const call of performanceSeam.calls){
   const aliased=`import {${call} as draft} from './provider-source-draft'; import {assessmentAiConfigTx} from './ai-settings'; ${generic} draft(cfg,ctx,'idp',args,replay);`;
   expect(workloadSource(file,aliased).shared).toBe(true);expect(()=>assertWorkloadOwner(file,aliased)).not.toThrow();
   const namespaced=`import * as provider from './provider-source-draft'; import {assessmentAiConfigTx} from './ai-settings'; provider.${call}(cfg,ctx,'idp',args,replay);`;
   expect(workloadSource(file,namespaced).shared).toBe(true);expect(()=>assertWorkloadOwner(file,namespaced)).not.toThrow();
   expect(()=>assertWorkloadOwner(file,aliased.replace("from './provider-source-draft'","from './rogue'"))).toThrow();
   expect(()=>assertWorkloadOwner('packs/performance/onehr/unregistered.ts',aliased)).toThrow();
  }
  expect(()=>assertWorkloadOwner('core/unregistered.ts',"import {generatePrivateAiTaskAnalysis} from './ai-governance'; generatePrivateAiTaskAnalysis(cfg,id,read);")).toThrow();
  expect(()=>assertWorkloadOwner('app/unregistered.ts',"import {generateDraft} from '../lib/ai'; generateDraft(cfg,args);")).toThrow();
 });
 it('fails closed on malformed syntax and detects provider bypasses after a valid TypeScript generic',()=>{
  const generic='const run=<T>(fn:()=>T):T=>fn();';
  for(const [source,error] of [
   ["fetch('https://api.openai.com/v1/chat/completions',{method:'POST'});",'raw provider fetch outside gateway transport'],
   ["import OpenAI from 'openai';",'provider SDK outside adapter'],
   ["import {openaiAdapter} from '../lib/ai/providers/openai';",'provider adapter outside gateway'],
   ["import {createUngovernedProbe as bypass} from '../lib/ai/governance'; bypass(cfg,run);",'probe capability outside connection test'],
   ["import {withProviderEgressDispatch as bypass} from '../lib/ai/provider-egress'; bypass(cfg,request,send);",'provider egress issuer outside gateway'],
   ["import {bindProviderPrivacyRequest as bypass} from '../lib/ai/provider-privacy-request'; bypass(cfg,args);",'provider privacy issuer outside owner'],
  ])expect(aiBoundaryViolations('core/rogue.ts',generic+source)).toContain(error);
  for(const [file,source] of [['core/broken.ts','const broken=;'],['app/broken.tsx','const view=<div>']]){
   expect(()=>workloadSource(file,source)).toThrow('Unparseable AI source');expect(aiBoundaryViolations(file,source)).toEqual(['unparseable AI source']);
  }
 });
 it('rejects injected raw provider fetches and SDK imports in lib and scripts',()=>{
  for(const file of ['lib/rogue.ts','scripts/rogue.ts']){
   expect(aiBoundaryViolations(file,"const endpoint='https://api.openai.com/v1/chat/completions'; fetch(endpoint,{method:'POST'});" )).toContain('raw provider fetch outside gateway transport');
   expect(aiBoundaryViolations(file,"import OpenAI from 'openai';")).toContain('provider SDK outside adapter');
   expect(aiBoundaryViolations(file,"import {openaiAdapter} from '../lib/ai/providers/openai';")).toContain('provider adapter outside gateway');
   expect(aiBoundaryViolations(file,"const endpoint='https://'+'api.openai.com'+'/v1/chat/completions'; const f=fetch; f(endpoint,{body:JSON.stringify({model,messages}),headers:{Authorization:key}});")).toContain('raw provider fetch outside gateway transport');
   expect(aiBoundaryViolations(file,"const endpoint='https://'+'api.openai.com'+'/v1/chat/completions'; fetch(endpoint,{body:JSON.stringify({model,messages}),headers:{Authorization:key}});")).toContain('raw provider fetch outside gateway transport');
   expect(aiBoundaryViolations(file,"import {createUngovernedProbe as bypass} from './governance'; bypass(cfg,run);")).toContain('probe capability outside connection test');
   expect(aiBoundaryViolations(file,"globalThis.fetch(url,{headers:{Authorization:'Bearer '+apiKey},body:JSON.stringify({model:model,messages:messages})});")).toContain('raw provider fetch outside gateway transport');
  }
  expect(guardFiles(['test/ai-management-contract.test.ts','test/unrelated.test.ts'])).toEqual(['test/ai-management-contract.test.ts']);
 });
 it('keeps the SQL inventory, module catalogue and canonical switches consistent',()=>{
  // The live definition of a function is its LAST redefinition in journal (apply) order; 0568, 0621 and 0648 replaced ai_admit.
  const journal:string[]=JSON.parse(read('db/migrations/meta/_journal.json')).entries.map((e:{tag:string})=>`db/migrations/${e.tag}.sql`);
  const live=(marker:string)=>{const files=journal.filter(f=>read(f).includes(marker));expect(files.length,marker).toBeGreaterThan(0);return read(files.at(-1)!);};
  const guard=live('FUNCTION app.ai_control_policy_guard()'),admit=live('FUNCTION app.ai_admit('),wrapper=live('FUNCTION app._ai_control_context(');
  const installedWrapper=read('db/migrations/3200_ai_centre_controls.sql');
  expect(installedWrapper).toContain('ALTER FUNCTION app._ai_control_context(text,boolean) RENAME TO _ai_control_context_before_centre;');
  const installedAt=installedWrapper.indexOf('CREATE FUNCTION app._ai_control_context(');
  const finalAt=wrapper.indexOf('CREATE OR REPLACE FUNCTION app._ai_control_context(');
  expect(installedAt).toBeGreaterThanOrEqual(0);expect(finalAt).toBeGreaterThanOrEqual(0);
  const installedEnd=installedWrapper.indexOf('END $$;',installedAt),finalEnd=wrapper.indexOf('END $$;',finalAt);
  expect(installedEnd).toBeGreaterThan(installedAt);expect(finalEnd).toBeGreaterThan(finalAt);
  expect(wrapper.slice(finalAt+'CREATE OR REPLACE '.length,finalEnd+'END $$;'.length))
    .toBe(installedWrapper.slice(installedAt+'CREATE '.length,installedEnd+'END $$;'.length));
  expect(wrapper).toContain('p.oid IS NULL OR md5(p.prosrc) IS DISTINCT FROM expected.body_hash');
  expect(wrapper).toContain('p.proowner<>control_owner');
  expect(wrapper).toContain("has_function_privilege('ai_hr_app',p.oid,'EXECUTE') IS DISTINCT FROM expected.app_execute");
  expect(wrapper).toContain('a.grantor<>p.proowner OR a.is_grantable');
  expect(wrapper).toContain("p.oid IS DISTINCT FROM before_row.oid OR (to_jsonb(p)-'prosrc'-'proconfig') IS DISTINCT FROM before_row.attributes");
  expect(wrapper).toContain('FROM app._ai_control_context_before_centre(wanted_feature,forced_pause) c');
  expect(wrapper).toContain('c.feature_paused OR EXISTS(SELECT 1 FROM public.teras_mandate_control t WHERE t.tenant_id=app.current_tenant_id() AND t.stopped)');
  // The feature list lives in the live purpose context (3500, 4338, then 9540 for agent_skill_planning), not 0812's first copy.
  const context=live('FUNCTION app._ai_control_context_for_purpose(');
  expect(journal.filter(f=>read(f).includes('FUNCTION app.ai_admit(')).length).toBeGreaterThanOrEqual(2);
  // 0648 replaced ai_admit again; the live admission owns no feature list of its own and resolves the
  // feature through the live control context (0621), which refuses every unlisted feature.
  const admitAt=admit.lastIndexOf('FUNCTION app.ai_admit('),admitBody=admit.slice(admitAt,admit.indexOf('END $$',admitAt));
  expect(admitAt).toBeGreaterThanOrEqual(0);expect(admitBody.length).toBeGreaterThan(500);expect(admitBody).toContain('app._ai_control_context(wanted_feature,');
  // WP13: template-only scheduled agents (no model call) are deliberately absent from model admission.
  for(const feature of TEMPLATE_ONLY_AI_FEATURES)expect(context).not.toContain(`'${feature}'`);
  const admitted=AI_FEATURES.filter(f=>!isTemplateOnlyAiFeature(f.id));
  for(const feature of admitted){expect(context).toContain(`'${feature.id}'`);if(feature.module)expect(MODULE_CATALOG.some(m=>m.code===feature.module)).toBe(true);if(feature.setting)expect(SETTING_CATALOG.some(s=>s.key===feature.setting)).toBe(true);}
  for(const [source,marker,expected] of [[guard,'NEW.feature_id',AI_FEATURES.filter(f=>f.setting===null)],[context,'wanted_feature',admitted]] as const){
   const lists=[...source.matchAll(new RegExp(`${marker.replace('.','\\.')} NOT IN \\(([^)]+)\\)`,'g'))];expect(lists,marker).toHaveLength(1);
   expect([...lists[0][1].matchAll(/'([^']+)'/g)].map(m=>m[1]).sort()).toEqual(expected.map(f=>f.id).sort());
  }
 });
 it('has every dynamic key in all six locales and describes reservations and shared attribution',()=>{
  for(const locale of ['en','ms','zh','vi','th','ta']){
   const data=JSON.parse(read(`messages/${locale}.json`)).aiManagement;
   for(const feature of AI_FEATURES)expect(data.features[feature.id],`${locale}:${feature.id}`).toBeTruthy();
   // The features screen prints each feature's privacy line; a missing one renders the raw key on staging.
   for(const feature of AI_FEATURES)expect(data.privateFeatures[feature.id],`${locale}:privateFeatures.${feature.id}`).toBeTruthy();
   for(const [section,keys] of Object.entries({states:['ready','paused','module','provider','restricted'],runStates:['pending','completed','failed','blocked'],kinds:['assistant','agent','feature','platform'],operations:['draft','conversation','image'],reasons:['paused','daily_limit','monthly_limit'],levels:['near','at']}))for(const key of keys)expect(data[section][key],`${locale}:${section}.${key}`).toBeTruthy();
   // AI settings says, with the company limits, that a shared question counts for every company, and what reserved tokens are.
   const people=JSON.parse(read(`messages/ai-centre/${locale}.json`)).aiCentre.settings.people;
   expect(people.shared,locale).toContain('[[legalEntity.otherLower]]');expect(people.shared.length,locale).toBeGreaterThan(30);
   expect(people.reserved.length,locale).toBeGreaterThan(15);
  }
  expect(read('app/control-tower/agents/people-part.tsx')).toContain("{ts('people.shared')} {ts('people.reserved')}");
 });
});
