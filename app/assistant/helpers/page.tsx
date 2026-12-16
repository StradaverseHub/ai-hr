import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {ChevronLeft} from 'lucide-react';
import {getBrowserCommandSession} from '@/lib/session';
import {PageHeader} from '@/components/ui';
import {readAgentHelpersPage,runsCursorOf} from '@/components/agent-helpers/reads';
import {AgentHelpersScreen} from '@/components/agent-helpers/helpers-screen';

/** AI-native S7: AI Centre › AI helpers (ADR 2026-12-14, S7 addendum section 5). Guard `assistantSession`: the
 * /assistant layout admits a signed-in login (lib/permissions.ts assistantWorkspace), and every read and action decides
 * the rest from the database. The person sees and manages only their own helpers and runs. */
export default async function AgentHelpersPage({searchParams}:{searchParams:Promise<{before?:string|string[];beforeId?:string|string[]}>}){
 const session=await getBrowserCommandSession();
 const [t,query]=await Promise.all([getTranslations('agentHelpers'),searchParams]);
 const data=await readAgentHelpersPage(session,runsCursorOf(query));
 return <div className="mx-auto max-w-3xl space-y-5" data-agent-helpers-page>
  <nav aria-label={t('backLabel')}>
   <Link href="/" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
    <ChevronLeft aria-hidden className="size-4"/>{t('backToToday')}
   </Link>
  </nav>
  <PageHeader title={t('title')} description={t('description')}/>
  <AgentHelpersScreen data={data}/>
 </div>;
}
