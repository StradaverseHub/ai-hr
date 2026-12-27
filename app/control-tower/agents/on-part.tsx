import { getTranslations } from 'next-intl/server';
import { isGroupAdmin } from '@/lib/authz';
import type { AgentFeature } from '@/core/agent-principal';
import type { SessionContext } from '@/db/client';
import { readLauncherSettings, LAUNCHER_POSITIONS } from '@/core/assistant-launcher';
import { readChatRetention } from '@/core/teras-chats';
import { PAGE_AREAS } from '@/lib/ai/page-context';
import { FEATURE_PLACEMENT, WORKER_FAMILIES, groupByFamily } from '@/lib/ai-centre/worker-families';
import { ActionButton } from '@/components/ui/action-button';
import { Card, btnGhost, btnPrimary } from '@/components/ui';
import { ChatRetentionControl } from '@/components/ai-centre/chat-retention-control';
import { Fold } from '@/components/ai-centre/fold';
import { setAiFeatureAction } from './actions';
import { AiRecurringWork } from './centre-controls';
import { AiStrictDisclosureControl } from './disclosure-control';
import { AiHelpersAdminCards } from './helpers-section';
import { setAssistantLauncherAction } from './launcher-actions';
import { foldOpen, type PartInput } from './parts';

/** AI settings › What is on. Every AI feature with its switch, one line each, by what it does; what a feature reads and does
 * waits behind "What it does". The few settings of Ask itself, and recurring work, wait behind headings below. A group
 * administrator changes them; a company administrator sees what is on. */
export async function OnPart({session:s,view,search,words}:PartInput) {
  const {t,ts,f,numbers,use} = words, groupAdmin = isGroupAdmin(s);
  const tc = await getTranslations('aiCentre');
  // A feature the platform switches is in the full technical list: nobody here can change it.
  const byFamily = groupByFamily(view.features.filter(feature=>feature.kind!=='platform'), feature=>FEATURE_PLACEMENT[feature.id].family);
  const row = (feature:typeof view.features[number]) => {
    const name = t(`features.${feature.id}`), activity = view.usage.find(u=>u.feature_id===feature.id);
    // ADR-0151 §4.5: the HR agent account runs a switched-on agent only under a named administrator's switch-on.
    const by = view.agentSwitches[feature.id as AgentFeature];
    return <li key={feature.id} id={`ai-feature-${feature.id}`} data-feature-state={feature.state} className="scroll-mt-4 py-2 text-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 break-words font-medium">{name}</p>
        <div className="flex shrink-0 items-center gap-3">
          <span className={feature.state==='ready'?'text-emerald-700 dark:text-emerald-300':'text-muted-foreground'}>{feature.state==='ready'?ts('on.on'):feature.state==='paused'?ts('on.off'):ts(`on.states.${feature.state}`)}</span>
          {feature.mayWrite&&<form action={setAiFeatureAction}><input type="hidden" name="feature" value={feature.id}/><input type="hidden" name="enabled" value={String(!feature.enabled)}/>
            <ActionButton type="submit" className={btnGhost} aria-label={`${ts(feature.enabled?'on.turnOff':'on.turnOn')} · ${name}`}>{ts(feature.enabled?'on.turnOff':'on.turnOn')}</ActionButton></form>}
        </div>
      </div>
      {by?.state==='unattributed'&&<p className="text-xs text-amber-700 dark:text-amber-300">{t('agentUnattributed')}</p>}
      {feature.staleOverride&&<p className="text-xs text-amber-700 dark:text-amber-300">{t(feature.staleOverride.enabled?'staleOverrideOn':'staleOverrideOff')}</p>}
      <details><summary className="w-fit cursor-pointer text-xs text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:py-3">{ts('on.what')}</summary>
        <p className="mt-1 max-w-prose text-xs text-muted-foreground">{t(`privateFeatures.${feature.id}`)}</p>
        {by?.state==='attributed'&&<p className="mt-1 text-xs text-muted-foreground">{t('agentRunsAs',{by:by.by??t('agentUnknownAdmin'),date:f.dateTime(by.at,{dateStyle:'medium',timeZone:'Asia/Kuala_Lumpur'})})}</p>}
        <p className="mt-1">{use(activity)}{activity&&<span className="text-xs text-muted-foreground"> · {t('exceptions',{blocked:numbers(activity.blocked),failed:numbers(activity.failed)})}</span>}</p>
      </details>
    </li>;
  };
  return <div className="space-y-4" data-settings-part="on">
    {!groupAdmin&&<p className="text-sm text-muted-foreground">{t('launcherReadOnly')}</p>}
    <div id="ai-features" className="scroll-mt-4 columns-1 gap-4 xl:columns-2">{WORKER_FAMILIES.filter(family=>byFamily[family].length>0).map(family=><Card key={family} className="mb-4 break-inside-avoid p-4">
      <h2 id={`ai-family-${family}`} className="text-sm font-semibold">{tc(`workers.families.${family}`)}</h2>
      <ul aria-labelledby={`ai-family-${family}`} className="mt-1 divide-y divide-border">{byFamily[family].map(row)}</ul>
    </Card>)}</div>
    <AskButton groupAdmin={groupAdmin} session={s} open={foldOpen(search,'ai-launcher')} words={words}/>
    <KeepChats groupAdmin={groupAdmin} session={s} open={foldOpen(search,'ai-chat-retention')}/>
    {groupAdmin&&await AiStrictDisclosureControl({session:s,open:foldOpen(search,'ai-strict-disclosure')})}
    {groupAdmin&&<Fold id="ai-centre-jobs" className="scroll-mt-4" heading={ts('on.recurring')} open={foldOpen(search,'ai-centre-jobs')}><div className="space-y-4 p-4">
      {await AiRecurringWork({session:s})}
      {await AiHelpersAdminCards({session:s})}
    </div></Fold>}
  </div>;
}

/** The floating Ask button: on or off, its corner, and the areas it stays out of. */
async function AskButton({groupAdmin,session,open,words}:Readonly<{groupAdmin:boolean;session:SessionContext;open:boolean;words:PartInput['words']}>) {
  const {t,ts} = words, areas = await getTranslations('assistant.launcher.areas');
  // An unreadable settings snapshot shows the switch as off; saving still goes through the owner's checks.
  let launcher: ReturnType<typeof readLauncherSettings> = { enabled: false, position: 'bottom-right', hiddenAreas: [] };
  try { launcher = readLauncherSettings(session); } catch { /* shown as off */ }
  return <Fold id="ai-launcher" className="scroll-mt-4" heading={ts('on.launcher')} note={ts(launcher.enabled?'on.on':'on.off')} open={open}><div className="p-4">
    {!groupAdmin ? <p className="text-sm">{t('launcherReadOnly')}</p>
    : <form action={setAssistantLauncherAction} className="space-y-3">
      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="enabled" value="yes" defaultChecked={launcher.enabled} className="size-4"/>{t('launcherEnabled')}</label>
      <fieldset><legend className="text-sm font-medium">{t('launcherPosition')}</legend>
        <div className="flex flex-wrap gap-4">{LAUNCHER_POSITIONS.map(position=><label key={position} className="flex min-h-11 items-center gap-2 text-sm"><input type="radio" name="position" value={position} defaultChecked={launcher.position===position} className="size-4"/>{t(position==='bottom-right'?'launcherRight':'launcherLeft')}</label>)}</div>
      </fieldset>
      <fieldset><legend className="text-sm font-medium">{t('launcherHidden')}</legend>
        <div className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">{PAGE_AREAS.map(area=><label key={area} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="hidden" value={area} defaultChecked={launcher.hiddenAreas.includes(area)} className="size-4"/>{areas(area)}</label>)}</div>
      </fieldset>
      <p className="text-xs text-muted-foreground">{t('launcherVisibility')}</p>
      <ActionButton type="submit" className={btnPrimary}>{t('save')}</ActionButton>
    </form>}
  </div></Fold>;
}

/** AI v2 W4, "Keep chats for". Unreadable shows as unavailable; saving re-proves the group administrator in its owner. */
async function KeepChats({groupAdmin,session,open}:Readonly<{groupAdmin:boolean;session:SessionContext;open:boolean}>) {
  const [chats,keepDays] = await Promise.all([getTranslations('aiAsk.retention'),readChatRetention(session).then(value=>value.keepDays).catch(()=>null)]);
  return <Fold id="ai-chat-retention" className="scroll-mt-4" heading={chats('title')} note={keepDays===null?undefined:chats('option',{days:keepDays})} open={open}>
    <div className="p-4"><ChatRetentionControl keepDays={keepDays} mayChange={groupAdmin}/></div>
  </Fold>;
}
