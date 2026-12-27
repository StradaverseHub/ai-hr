import { getTranslations } from 'next-intl/server';
import { isGroupAdmin } from '@/lib/authz';
import type { AgentFeature } from '@/core/agent-principal';
import type { SessionContext } from '@/db/client';
import { SWITCHES_ON_SETTINGS, workerSwitchesOn } from '@/core/agent-registry/controls';
import { operatorChatAvailable } from '@/core/ai-provider-snapshot';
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

/** The assistant people talk to comes first. The order also keeps the two columns about as long as each other. */
const PLACE:Readonly<Record<typeof WORKER_FAMILIES[number],number>> = {platform:0,chaser:1,watcher:2,preparer:3,explainer:4,decider:5};
const ORDER = [...WORKER_FAMILIES].sort((a,b)=>PLACE[a]-PLACE[b]);
/** The group's three registry switches, each under the heading a person would look for it. */
const SHOWN_WITH = {conversation:'platform',explainers:'explainer',approver_recommendation:'explainer'} as const satisfies Record<typeof SWITCHES_ON_SETTINGS[number],typeof WORKER_FAMILIES[number]>;
/** Name, state and switch on one line; a long state or name (Tamil on a phone) takes a line of its own instead of running off the side. */
const SWITCH_LINE = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1', SWITCH_NAME = 'min-w-0 flex-1 basis-40 break-words font-medium', SWITCH_STATE = 'ml-auto flex min-w-0 items-center justify-end gap-3 text-right';

/** AI settings › What is on. Every AI feature with its switch, one line each, by what it does; what a feature reads and does
 * waits behind "What it does". The few settings of Ask itself, and recurring work, wait behind headings below. A group
 * administrator changes them; a company administrator sees what is on. */
export async function OnPart({session:s,view,search,words}:PartInput) {
  const {t,ts,f,numbers,use} = words, groupAdmin = isGroupAdmin(s);
  const [tc,switches] = await Promise.all([getTranslations('aiCentre'),groupAdmin?workerSwitchesOn(s).catch(()=>null):null]);
  // A feature the platform switches is in the full technical list: nobody here can change it.
  const byFamily = groupByFamily(view.features.filter(feature=>feature.kind!=='platform'), feature=>FEATURE_PLACEMENT[feature.id].family);
  const row = (feature:typeof view.features[number]) => {
    const name = t(`features.${feature.id}`), activity = view.usage.find(u=>u.feature_id===feature.id);
    // ADR-0151 §4.5: the HR agent account runs a switched-on agent only under a named administrator's switch-on.
    const by = view.agentSwitches[feature.id as AgentFeature];
    return <li key={feature.id} id={`ai-feature-${feature.id}`} data-feature-state={feature.state} className="scroll-mt-24 py-2 text-sm">
      <div className={SWITCH_LINE}>
        <p className={SWITCH_NAME}>{name}</p>
        <div className={SWITCH_STATE}>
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
  // The live chat, its explanations and the approver's recommendation are switched for the group in the worker registry, not
  // as features; they are rows here too, so "What is on" is the whole answer. A failed read says so and offers no switch.
  const workersOf = (family:typeof WORKER_FAMILIES[number]) => groupAdmin?SWITCHES_ON_SETTINGS.filter(id=>SHOWN_WITH[id]===family):[];
  const workerRow = (id:typeof SWITCHES_ON_SETTINGS[number]) => {
    const name = tc(`registry.workers.${id}`), on = switches?.has(id)??null, held = on===true&&id==='conversation'&&!operatorChatAvailable();
    return <li key={id} id={`ai-worker-${id}`} data-worker-state={on===null?'unknown':on?'on':'off'} className="scroll-mt-24 py-2 text-sm">
      <div className={SWITCH_LINE}>
        <p className={SWITCH_NAME}>{name}</p>
        {on===null?<span role="status" className="text-xs text-muted-foreground">{tc('controls.unknown')}</span>:<div className={SWITCH_STATE}>
          <span className={on&&!held?'text-emerald-700 dark:text-emerald-300':'text-muted-foreground'}>{held?ts('on.states.provider'):ts(on?'on.on':'on.off')}</span>
          <form action={setAiFeatureAction}><input type="hidden" name="worker" value={id}/><input type="hidden" name="from" value="on"/><input type="hidden" name="enabled" value={String(!on)}/>
            <ActionButton type="submit" className={btnGhost} aria-label={`${ts(on?'on.turnOff':'on.turnOn')} · ${name}`}>{ts(on?'on.turnOff':'on.turnOn')}</ActionButton></form>
        </div>}
      </div>
    </li>;
  };
  // The headings below read separately, together.
  const [askButton,keepChats,noNames,recurring,helpers] = await Promise.all([
    AskButton({groupAdmin,session:s,open:foldOpen(search,'ai-launcher'),words}),
    KeepChats({groupAdmin,session:s,open:foldOpen(search,'ai-chat-retention')}),
    groupAdmin?AiStrictDisclosureControl({session:s,open:foldOpen(search,'ai-strict-disclosure')}):null,
    groupAdmin?AiRecurringWork({session:s}):null,
    groupAdmin?AiHelpersAdminCards({session:s}):null,
  ]);
  return <div className="space-y-4" data-settings-part="on">
    <p className="text-sm text-muted-foreground">{ts('on.advice')}{!groupAdmin&&<> {t('launcherReadOnly')}</>}</p>
    <div id="ai-features" className="scroll-mt-24 columns-1 gap-4 xl:columns-2">{ORDER.filter(family=>byFamily[family].length+workersOf(family).length>0).map(family=><Card key={family} className="mb-4 break-inside-avoid p-4">
      <h2 id={`ai-family-${family}`} className="text-sm font-semibold">{tc(`workers.families.${family}`)}</h2>
      <ul aria-labelledby={`ai-family-${family}`} className="mt-1 divide-y divide-border">{byFamily[family].map(row)}{workersOf(family).map(workerRow)}</ul>
    </Card>)}</div>
    {askButton}
    {keepChats}
    {noNames}
    {groupAdmin&&<Fold id="ai-centre-jobs" className="scroll-mt-24" heading={ts('on.recurring')} open={foldOpen(search,'ai-centre-jobs')}><div className="space-y-4 p-4">
      {recurring}
      {helpers}
    </div></Fold>}
  </div>;
}

/** The floating Ask button: on or off, its corner, and the areas it stays out of. */
async function AskButton({groupAdmin,session,open,words}:Readonly<{groupAdmin:boolean;session:SessionContext;open:boolean;words:PartInput['words']}>) {
  const {t,ts} = words, areas = await getTranslations('assistant.launcher.areas');
  // An unreadable settings snapshot shows the switch as off; saving still goes through the owner's checks.
  let launcher: ReturnType<typeof readLauncherSettings> = { enabled: false, position: 'bottom-right', hiddenAreas: [] };
  try { launcher = readLauncherSettings(session); } catch { /* shown as off */ }
  return <Fold id="ai-launcher" className="scroll-mt-24" heading={ts('on.launcher')} note={ts(launcher.enabled?'on.on':'on.off')} open={open}><div className="p-4">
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
  return <Fold id="ai-chat-retention" className="scroll-mt-24" heading={chats('title')} note={keepDays===null?undefined:chats('option',{days:keepDays})} open={open}>
    <div className="p-4"><ChatRetentionControl keepDays={keepDays} mayChange={groupAdmin}/></div>
  </Fold>;
}
