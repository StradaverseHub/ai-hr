import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import Link from '@/components/intent-link';
import { AiCentreTabs } from '@/components/ai-centre/centre-tabs';
import { ScrollCurrentTabIntoView } from '@/components/ai-centre/centre-tabs-scroll';
import { ErrorBanner, PageHeader, pageWideCls } from '@/components/ui';
import { isGroupAdmin } from '@/lib/authz';
import { cn } from '@/lib/utils';
import { aiManagementPageView } from '@/core/ai-management';
import { aiManagementAlerts } from '@/core/ai-inventory';
import { operatorChatAvailable } from '@/core/ai-provider-snapshot';
import { AiStopControl } from './centre-controls';
import { HistoryPart, runFilterOf } from './history-part';
import { ListPart } from './list-part';
import { OnPart } from './on-part';
import { PeoplePart } from './people-part';
import { SpendingPart } from './spending-part';
import { settingsWords, type AiManagementSearch, type PartInput } from './parts';
import { PART_READS, aiSettingsHref, settingsPartAsked, settingsPartsFor, type AiSettingsPart } from './sections';

const LIST_ID = 'ai-settings-parts';
/** Closed result codes of the candidate reviews and the Ask button; any other refusal arrives as its owner's public sentence. */
const CODES = { agent_review: 'assistant.err_agent_review', launcher: 'aiManagement.launcherFailed' } as const;

/** AI settings (owner, 27 December 2026: one short page instead of eight). Always on top: whether AI can run and Stop all
 * AI, then anything that needs attention now. Below, one part at a time beside the list of parts, as on Teams. Only the part
 * shown is read (./sections.ts PART_READS); the guard is requireAdmin on the page, and every part and save keeps the
 * checks of the page it replaces. */
export async function AiSettingsScreen({session:s,searchParams}:{session:SessionContext;searchParams:Promise<AiManagementSearch>}) {
  const search = await searchParams, groupAdmin = isGroupAdmin(s);
  const [words, tc, tAll] = await Promise.all([settingsWords(), getTranslations('aiCentre'), getTranslations()]);
  const {t,ts} = words;
  // Whether Spending is offered depends on the read, so a part asked for by an address it is not offered at is read again.
  const wanted = settingsPartAsked(search.show,{spend:true});
  let view = await aiManagementPageView(s,PART_READS[wanted],search.q,runFilterOf(search));
  const scope = {spend:!!view.spend}, part = settingsPartAsked(search.show,scope);
  if(part!==wanted)view = await aiManagementPageView(s,PART_READS[part],search.q,runFilterOf(search));
  const banner = await aiManagementAlerts(s,view), alerts = banner.status==='ok'?banner.alerts:[];
  const input:PartInput = {session:s,view,search,words};
  const toast = search.toast==='saved'?t('saved'):search.toast==='default'?t('usesDefault'):search.toast==='bulk'?t('bulkDone'):search.planning==='evaluated'?tAll('assistant.workspace.planning.evaluated'):undefined;
  const code = CODES[search.error as keyof typeof CODES], error = code?tAll(code):search.planning==='unavailable'?tAll('assistant.workspace.planning.unavailable'):search.error;
  return <div className={pageWideCls} data-tour="ai-settings">
    <AiCentreTabs active="administration" isAdmin/>
    <PageHeader title={tc('titles.administration')} description={tc('descriptions.administration')}/>
    <ErrorBanner message={error}/>
    {/* Sticky: a save scrolls to its own row, and the outcome must stay in view there. */}
    {toast&&<p role="status" className="sticky top-2 z-10 rounded-md border border-border bg-background p-3 text-sm shadow-sm">{toast}</p>}
    <p className="text-sm" data-ai-provider={view.provider?'ready':'none'}>{view.provider?t('provider',{provider:view.provider.provider,model:view.provider.model}):ts('noProvider')}{view.provider&&!operatorChatAvailable()&&<> {ts('chatOff')}</>}</p>
    {alerts.length>0&&<section role="alert" aria-labelledby="ai-alerts-heading" className="rounded-xl border border-amber-500/50 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
      <h2 id="ai-alerts-heading" className="font-semibold">{t('inv.alerts.title')}</h2>
      <ul className="mt-1 list-disc space-y-1 pl-5">{alerts.map(a=><li key={a.kind}><span className={a.level==='critical'?'font-semibold text-red-700 dark:text-red-300':''}>{t(`inv.alerts.${a.kind}`,{count:a.count,detail:a.detail??''})}</span></li>)}</ul>
    </section>}
    {banner.status==='unavailable'&&<p role="status" className="text-sm text-muted-foreground">{t('inv.alerts.unavailable')}</p>}
    {groupAdmin&&await AiStopControl({session:s})}
    <div className="grid gap-4 lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:gap-6">
      <PartList parts={settingsPartsFor(scope)} current={part==='list'?'history':part} label={ts('parts.label')} name={key=>ts(`parts.${key}`)}/>
      <div className="min-w-0">
        {part==='people'&&await PeoplePart(input)}
        {part==='on'&&await OnPart(input)}
        {part==='spending'&&<SpendingPart {...input}/>}
        {part==='history'&&await HistoryPart(input)}
        {part==='list'&&await ListPart(input)}
      </div>
    </div>
  </div>;
}

/** The parts, as links: a column beside the content, and on a phone one row that scrolls sideways. */
function PartList({parts,current,label,name}:Readonly<{parts:readonly AiSettingsPart[];current:AiSettingsPart;label:string;name:(part:Exclude<AiSettingsPart,'list'>)=>string}>) {
  return <nav id={LIST_ID} aria-label={label} className="-mx-1 overflow-x-auto lg:mx-0 lg:overflow-x-visible">
    <ScrollCurrentTabIntoView navId={LIST_ID}/>
    <ul className="flex min-w-max list-none gap-1 p-1 lg:sticky lg:top-4 lg:min-w-0 lg:flex-col lg:p-0">{parts.flatMap(part=>part==='list'?[]:[<li key={part} className="flex lg:block">
      <Link href={aiSettingsHref(part)} aria-current={part===current?'page':undefined} data-settings-link={part}
        className={cn('flex min-h-11 min-w-0 items-center rounded-lg px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          part===current?'bg-accent font-semibold text-accent-foreground':'text-muted-foreground hover:bg-accent/60 hover:text-foreground')}>{name(part)}</Link>
    </li>])}</ul>
  </nav>;
}
