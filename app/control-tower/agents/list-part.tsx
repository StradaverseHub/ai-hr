import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { isAdmin, isGroupAdmin } from '@/lib/authz';
import { listWorkers, workerDetail } from '@/core/agent-registry/views';
import { outcomeSummary } from '@/core/agent-registry/export';
import { aiInventoryView } from '@/core/ai-inventory';
import { getAiConfigView } from '@/core/ai-config';
import { operatorChatAvailable } from '@/core/ai-provider-snapshot';
import { loadAiGovernance } from '@/core/ai-workspace';
import { agentStatuses } from '@/core/control-domains';
import { isModuleEnabledOrFalse } from '@/core/entitlements';
import { BUILT_IN_PLACEMENT } from '@/lib/ai-centre/worker-families';
import { MODULE_JOBS } from '@/lib/ai/module-jobs';
import { ModuleAgentReview } from '@/components/assistant/module-agent-review';
import { ModuleSpecialistReview } from '@/components/assistant/module-specialist-review';
import { HumanPlannerEvaluation } from '@/components/assistant/module-plan';
import { Card, SectionHeader } from '@/components/ui';
import { Fold } from '@/components/ai-centre/fold';
import { AiCentreFunctions } from './centre-controls';
import { AiInventorySection } from './inventory-section';
import { WorkerRegistry } from './worker-registry';
import { aiSettingsHref } from './sections';
import { foldOpen, type PartInput } from './parts';

/** AI settings › the full technical list, for audit. Not in the list beside the page: History links here. The worker
 * registry, the built-in checks, every function with its control, the inventory with its audit columns and the pause of one
 * action, what Ask can do in each module, and the candidate reviews. State is read from the system, never declared; a
 * failed read leaves its part out with one sentence. A company administrator gets the read-only registry view. */
export async function ListPart({session:s,view,search:sp,words}:PartInput) {
  const {t,ts} = words, groupAdmin = isGroupAdmin(s);
  const [tc,tTower,provider,config,jobs,assistant,checks,registry,inventory,governance] = await Promise.all([getTranslations('aiCentre'),getTranslations('controlTower'),getTranslations('admin.ai'),groupAdmin?getAiConfigView(s).catch(()=>null):null,getTranslations('assistant.workspace.jobs'),getTranslations('assistant'),
    agentStatuses(s).catch(()=>null),
    groupAdmin?Promise.all([listWorkers(s),outcomeSummary(s).catch(()=>null),typeof sp.worker==='string'&&/^[a-z_]{1,64}$/.test(sp.worker)?workerDetail(s,sp.worker).catch(()=>null):null])
      .then(([rows,summary,detail])=>({rows,summary,detail,chatHeld:!operatorChatAvailable()})).catch(()=>null):null,
    aiInventoryView(s,view).catch(()=>null),loadAiGovernance(s).catch(()=>null)]);
  const builtIn = checks?.filter(row=>row.id in BUILT_IN_PLACEMENT)??null;
  const available = (code:string) => isModuleEnabledOrFalse(s,code)&&(code!=='system_explorer'||isAdmin(s));
  const unread = <p role="status" className="p-4 text-sm text-muted-foreground">{t('inv.alerts.unavailable')}</p>;
  return <div className="space-y-4" data-settings-part="list">
    <div><h2 className="text-base font-semibold">{ts('list.title')}</h2><p className="mt-1 text-sm text-muted-foreground">{ts('list.description')} <Link href={aiSettingsHref('history')} className="font-medium text-primary hover:underline">{ts('list.back')}</Link></p></div>
    {registry&&<WorkerRegistry {...registry}/>}
    <Fold id="ai-built-in" className="scroll-mt-24" heading={tc('workers.builtInTitle')}>{builtIn===null?unread:<ul className="divide-y divide-border px-4">{builtIn.map(row=>{const placement=BUILT_IN_PLACEMENT[row.id];return <li key={row.id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
      <div className="min-w-0"><p className="font-medium">{tTower(`agent.${row.id}`)}</p><p className="text-xs text-muted-foreground">{tc(`workers.triggers.${placement.trigger}`)} · {tc(`workers.effects.${placement.effect}`)} · {tTower(`why.${row.reasonKey}`)}</p></div>
      <span className={row.active?'text-emerald-700 dark:text-emerald-300':'text-muted-foreground'}>{row.active?tc('workers.on'):row.offByDesign?tc('workers.byDesign'):tc('workers.off')}</span>
    </li>;})}</ul>}</Fold>
    {groupAdmin&&<Fold id="ai-centre-functions" className="scroll-mt-24" heading={tc('controls.inventoryTitle')} open={foldOpen(sp,'ai-centre-functions')}>{await AiCentreFunctions({session:s})}</Fold>}
    <Fold id="ai-specialists" className="scroll-mt-24" heading={t('specialistsTitle')} note={t('mapSpecialists',{available:MODULE_JOBS.filter(([code])=>available(code)).length,total:MODULE_JOBS.length})}>
      <ul className="grid gap-x-6 px-4 pb-3 sm:grid-cols-2">{MODULE_JOBS.map(([code])=><li key={code} className="flex items-center justify-between gap-3 border-b border-border py-2 text-sm"><span className="min-w-0 break-words">{jobs(`module_${code}`)}</span>
        <span className={available(code)?'text-emerald-700 dark:text-emerald-300':'text-muted-foreground'}>{t(available(code)?'specialistAvailable':'specialistUnavailable')}</span></li>)}</ul></Fold>
    {inventory ? await AiInventorySection({inventory,mayPause:groupAdmin}) : <Card data-inventory-unavailable>{unread}</Card>}
    {config&&<Fold id="ai-provider" className="scroll-mt-24" heading={ts('list.provider')} note={config.operator?provider('providedBy'):undefined}><div className="max-w-prose space-y-2 p-4 text-sm">
      <p>{provider(config.operator?'subtitle':'unavailable')}</p>
      {config.legacyKeyStored&&<p>{provider('legacyKey')}</p>}
      <p className="text-xs text-muted-foreground">{provider('privacyNote')}</p>
    </div></Fold>}
    <Fold id="ai-reviews" className="scroll-mt-24" heading={t('reviewsTitle')} open={foldOpen(sp,'ai-reviews')}><div className="space-y-4 p-4">
      {governance===null ? <p role="status" className="text-sm text-muted-foreground">{t('inv.alerts.unavailable')}</p>
        : !governance.access.allowed ? <p className="text-sm text-muted-foreground">{assistant(`denied_${governance.access.reason}`)}</p>
        : !governance.agentReview&&!governance.specialistReview ? <p className="text-sm text-muted-foreground">{t('reviewsGroupOnly')}</p>
        : <>
          {governance.agentReview&&<HumanPlannerEvaluation candidates={governance.agentReview.candidates}/>}
          {governance.agentReview&&<ModuleAgentReview view={governance.agentReview}/>}
          {governance.specialistReview&&<ModuleSpecialistReview view={governance.specialistReview}/>}
        </>}
    </div></Fold>
    {groupAdmin&&<Card className="p-4"><SectionHeader title={ts('list.more')}/><ul className="mt-1 text-sm">
      <li><Link href="/admin/scheduled-actions" className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">{tc('workers.systemJobsTitle')}</Link></li>
      <li><Link href="/control-tower/agents/build-list" className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">{tc('titles.buildList')}</Link></li></ul></Card>}
  </div>;
}
