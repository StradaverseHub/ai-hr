/** One person's AI conversations in a cycle, word for word, read only. The super admin's alone: the service answers
 * anyone else with "not found", and logs each open before it returns a word. */
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { getSession } from '@/lib/session';
import { Badge, Card, PageHeader, btnGhost, inputCls } from '@/components/ui';
import * as perf from '@/packs/performance/service';

export const dynamic = 'force-dynamic';

export default async function PersonConversationsPage({ params, searchParams }: {
  params: Promise<{ employmentId: string }>; searchParams: Promise<{ cycle?: string }>;
}) {
  await requireOnehrAdminAccess();
  const [{ employmentId }, { cycle: wanted }, session, t, format] = await Promise.all([
    params, searchParams, getSession(), getTranslations('onehr.personPage.chats'), getFormatter(),
  ]);
  const c = await perf.openPersonConversation(session, employmentId, wanted);
  if (!c) notFound();
  const time = (iso: string) => format.dateTime(new Date(iso), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kuala_Lumpur' });
  const sides = [{ key: 'own' as const, threads: c.own }, { key: 'lead' as const, threads: c.lead }].filter((s) => s.threads.length > 0);

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader back={{ href: `/performance/people/${employmentId}`, label: c.name }} title={t('title')} description={t('note')} actions={
        c.cycles.length > (c.cycle ? 1 : 0) ? <form className="flex items-end gap-2">
          <select name="cycle" defaultValue={c.cycle?.id} aria-label={t('cycle')} className={inputCls}>
            {c.cycles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <button type="submit" className={btnGhost}>{t('open')}</button>
        </form> : undefined} />
      {!c.cycle && <Card><p className="px-4 py-3 text-sm text-muted-foreground">{t(wanted ? 'noneInCycle' : 'none')}</p></Card>}
      {c.cycle && sides.map(({ key, threads }) => (
        <section key={key} className="space-y-4">
          <h2 className="text-sm font-medium">{t(`${key}Count`, { cycle: c.cycle!.name, n: c.cycle![key].n, theirs: c.cycle![key].theirs })}</h2>
          {threads.map((thread, i) => (
            <Card key={i}>
              <h3 className="border-b border-border px-4 py-3 text-sm font-medium">
                {t(`part.${key === 'lead' && thread.part === 'journey' ? 'team' : thread.part}`)}{thread.about && ` · ${thread.about}`}</h3>
              <ul className="divide-y divide-border">
                {thread.messages.map((m, j) => (
                  <li key={j} className="px-4 py-3 text-sm">
                    <p className="flex items-baseline gap-4 text-xs text-muted-foreground">
                      <span className="font-medium">{m.role === 'assistant' ? t('ai') : t(key === 'lead' ? 'leader' : 'employee')}</span>
                      {m.drafted && <Badge className="normal-case">{t('drafted')}</Badge>}
                      <time dateTime={m.at} className="ml-auto">{time(m.at)}</time>
                    </p>
                    <p className="mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{m.text}</p>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </section>
      ))}
    </div>
  );
}
