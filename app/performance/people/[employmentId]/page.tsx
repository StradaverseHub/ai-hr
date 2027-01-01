/** The admin's page for one person: who they are, the roles they hold and what they still need. The service decides who
 * may read it; anyone else gets "not found". Parts other screens own are linked, never redrawn. */
import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { getSession } from '@/lib/session';
import { Badge, Card, PageHeader, btnGhost, inputCls } from '@/components/ui';
import * as perf from '@/packs/performance/service';
import { adminPageHref } from '@/packs/performance/onehr/admin-sections';
import type { NeedPlace, PersonPart } from '@/packs/performance/onehr/person-admin-model';
import { AdminListButton } from '../admin-list-button';
import { CompetencyAddButton } from '../competency-add-button';
import { PersonKpiButton } from '../person-kpi-button';
import { EmailOptOutCard } from '../email-optout-card';
import { todayInKualaLumpur } from '@/lib/hr-date';

const link = 'shrink-0 text-sm font-medium text-primary transition-colors hover:text-foreground';
const head = 'border-b border-border px-4 py-3 text-sm font-medium';

export default async function PersonPage({ params, searchParams }: {
  params: Promise<{ employmentId: string }>; searchParams: Promise<{ cycle?: string }>;
}) {
  await requireOnehrAdminAccess();
  const [{ employmentId }, { cycle: wanted }, session, t, format] = await Promise.all([
    params, searchParams, getSession(), getTranslations('onehr.personPage'), getFormatter(),
  ]);
  const p = await perf.readPersonAdmin(session, employmentId, wanted);
  if (!p) notFound();
  // Counts only, and only for the super admin; the words open on a page of their own, which logs each open.
  const chats = p.isSuper ? await perf.listPersonConversations(session, employmentId) : null;

  const { person, cycle, leaders } = p;
  const optOuts = p.isSuper ? await perf.readOptOuts(session, person.id) : null;
  const day = (iso: string) => format.dateTime(new Date(iso.length === 10 ? `${iso}T00:00:00+08:00` : iso), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur' });
  const time = (iso: string) => format.dateTime(new Date(iso), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kuala_Lumpur' });
  /** Where each line is fixed. Null = that screen is not here yet, so the line shows without a link. */
  const at = (section: string, tab: string, page?: string) => (cycle ? adminPageHref(cycle.id, section, tab, page) : null);
  const places: Record<NeedPlace, string | null> = {
    participants: at('cycle', 'participants'), lines: '/performance/leaders?tab=lines', hod: '/performance/leaders?tab=hod',
    buSeat: '/performance/leaders?tab=bu', bgSeat: '/performance/leaders?tab=bg', jobDetails: `/admin/personnel/${person.id}`,
    kpis: at('performance', 'run', 'progress'), panel: at('feedback', 'run', 'panels'),
    competency: at('competency', 'run', 'progress'), plan: at('career', 'run', 'progress'),
  };
  const partPlace: Record<PersonPart, string | null> = { performance: places.kpis, competency: places.competency, feedback: places.panel, plan: places.plan, gradeh: null };
  const na = t('notAvailable');

  const partLines = (part: PersonPart): string[] => {
    if (part === 'gradeh') return [na];
    if (!p.modules[part]) return [t('part.off')];
    if (part === 'performance') {
      if (!p.kpis?.n) return [t('part.noKpis')];
      return [t('part.kpis', { n: p.kpis.n, weight: p.kpis.weight }), p.kpis.moderated === null ? t('part.held') : t('part.moderated', { n: p.kpis.moderated, total: p.kpis.n })];
    }
    if (part === 'competency') return p.competency.n ? [t('part.competencies', { n: p.competency.n }), t(`competency.${p.competency.state}`)] : [t('competency.none')];
    if (part === 'feedback') return [
      p.panel.target === null ? t('part.panelNoTarget', { n: p.panel.n }) : t('part.panel', { n: p.panel.n, target: p.panel.target }),
      p.panel.submitted === null ? t('part.held') : t('part.submitted', { n: p.panel.submitted }),
    ];
    if (!p.plan) return [t('part.noPlan')];
    return [
      p.plan.roleChosen === null ? t('part.roleHeld') : p.plan.roleChosen ? t('part.roleChosen') : t('part.noRole'),
      p.plan.status ? t('part.plan', { year: String(p.plan.year), status: t(`planStatus.${p.plan.status}`), n: p.plan.actions }) : t('part.noPlan'),
    ];
  };

  const who = (l: { name: string | null; left: boolean } | null): ReactNode =>
    !l ? <span className="text-muted-foreground">{t('noneYet')}</span>
      : <>{l.name ?? t('outOfScope')}{l.left && <Badge variant="warning" className="ml-2 normal-case">{t('left')}</Badge>}</>;
  const row = (label: string, value: ReactNode, href?: string | null, go?: string) => (
    <div key={label} className="flex items-baseline gap-4 py-2 text-sm">
      <dt className="w-32 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 [overflow-wrap:anywhere]">{value}</dd>
      {href && go && <Link href={href} className={link}>{go}</Link>}
    </div>
  );
  const status = person.left ? (person.leftOn ? t('leftOn', { date: day(person.leftOn) }) : t('left'))
    : !cycle ? null : t(p.takingPart ? 'takingPart' : 'notTakingPart', { cycle: cycle.name });
  const facts = [person.code, person.title, person.grade && t('grade', { grade: person.grade }), person.unit ?? person.group].filter(Boolean).join(' · ');

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader back={{ href: '/performance/people', label: t('people') }} title={person.name} description={facts} actions={
        <div className="flex flex-wrap items-end justify-end gap-3">
          {cycle && p.cycles.length > 1 && <form className="flex items-end gap-2">
            <select name="cycle" defaultValue={cycle.id} aria-label={t('cycle')} className={inputCls}>
              {p.cycles.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button type="submit" className={btnGhost}>{t('view')}</button>
          </form>}
          {cycle?.active && !person.left && places.participants && <Link href={places.participants} className={btnGhost}>{t('participants')}</Link>}
        </div>} />

      <div className="flex flex-wrap items-center gap-2">
        <Badge className="normal-case">{t('role.employee')}</Badge>
        {p.roles.map((r, i) => {
          const label = 'n' in r ? t(`role.${r.key}`, { n: r.n }) : t(`role.${r.key}`, { name: r.name });
          return <Badge key={i} variant="info" className="normal-case">
            {r.key === 'lm' && (p.isSuper || p.mayOpenReports)
              ? <AdminListButton listKey="lm-reports" args={{ id: person.id }} label={label}>{label}</AdminListButton> : label}
          </Badge>;
        })}
        {p.calibrates.status === 'unavailable' && <span className="text-xs text-muted-foreground">{t('calibratorUnknown')}</span>}
        {status && <span className="ml-auto text-sm text-muted-foreground">{status}</span>}
      </div>
      {cycle && !cycle.active && <p role="status" className="text-sm text-muted-foreground">{t('pastCycle', { cycle: cycle.name })}</p>}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-4">
          {p.parts.length > 0 && <div className="grid gap-4 sm:grid-cols-2">
            {p.parts.map((part) => {
              const href = partPlace[part];
              return <Card key={part} className="flex flex-col p-4">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 className="text-sm font-medium">{t(`parts.${part}`)}</h2>
                  {href && part !== 'gradeh' && p.modules[part] && <Link href={href} className={link}>{t('go.open')}</Link>}
                </div>
                {partLines(part).map((line, i) => <p key={i} className={i ? 'mt-1 text-sm text-muted-foreground' : 'mt-2 text-sm'}>{line}</p>)}
                {part === 'performance' && p.kpiEdit && <PersonKpiButton reviewId={p.kpiEdit} person={person.name} />}
                {part === 'competency' && p.competency.addTo && <CompetencyAddButton reviewId={p.competency.addTo} person={person.name} />}
              </Card>;
            })}
          </div>}

          {cycle?.active && <Card>
            <h2 className={head}>{t('needs.title', { n: p.needs.length })}</h2>
            {p.needs.length > 0 && <ul className="divide-y divide-border">
              {p.needs.map((n, i) => {
                const href = places[n.place];
                const values = { ...n.values, ...(n.key === 'notTaking' ? { why: t(`why.${n.values.why}`) } : {}) };
                return <li key={i} className="flex items-baseline gap-4 px-4 py-3 text-sm">
                  <span className="w-24 shrink-0 text-muted-foreground">{t(`area.${n.area}`)}</span>
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t(`needs.${n.key}`, values)}</span>
                  {href && <Link href={href} className={link}>{t(`go.${n.go}`)}</Link>}
                </li>;
              })}
            </ul>}
            {p.needs.length === 0 && p.unchecked.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">{t('needs.nothing')}</p>}
            {p.unchecked.length > 0 && <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
              {t('needs.unchecked', { list: format.list(p.unchecked.map((u) => t(`unchecked.${u}`))) })}</p>}
          </Card>}

          {chats && <Card>
            <h2 className={head}>{t('chats.title')}</h2>
            {chats.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">{t('chats.none')}</p>
              : <ul className="divide-y divide-border">
                {chats.map((c) => <li key={c.id} className="flex items-baseline gap-4 px-4 py-3 text-sm">
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{c.name}</span>
                  <span className="text-right text-muted-foreground">{t('chats.messages', { n: c.own.n + c.lead.n })}</span>
                  {/* Never fetched ahead: fetching the page is an open, and every open is logged. */}
                  <Link prefetch={false} href={`/performance/people/${employmentId}/conversations?cycle=${c.id}`} className={link}>{t('go.open')}</Link>
                </li>)}
              </ul>}
          </Card>}

          <Card>
            <h2 className={head}>{t('log.title', { name: person.name })}</h2>
            {p.log.status === 'unavailable' ? <p className="px-4 py-3 text-sm text-muted-foreground">{na}</p>
              : p.log.value.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">{t('log.none')}</p>
                : <ul className="divide-y divide-border">
                  {p.log.value.map((l) => <li key={l.id} className="flex items-baseline gap-4 px-4 py-3 text-sm">
                    <time dateTime={l.at} className="w-28 shrink-0 text-muted-foreground">{time(l.at)}</time>
                    <span className="min-w-0 flex-1">{t(`change.${l.change}`)}</span>
                    <span className="text-right text-muted-foreground">{l.who ?? t('log.system')}</span>
                  </li>)}
                </ul>}
          </Card>
        </div>

        <div className="space-y-4">
        <Card>
          <h2 className={head}>{t('profile.title')}</h2>
          <dl className="divide-y divide-border px-4">
            {row(t('profile.unit'), person.unit ?? t('noneYet'), places.jobDetails, t('go.open'))}
            {row(t('profile.group'), person.group ?? t('noneYet'))}
            {row(t('profile.dept'), person.dept ?? t('noneYet'))}
            {row(t('profile.title2'), person.title ?? t('noneYet'))}
            {row(t('profile.grade'), person.grade ?? t('noneYet'))}
            {row(t('profile.joined'), day(person.joinedOn))}
            {row(t('profile.email'), person.email.status === 'unavailable' ? na : person.email.value || t('profile.noEmail'))}
            {row(t('profile.lm'), who(leaders.lm), places.lines, t(leaders.lm ? 'go.change' : 'go.set'))}
            {leaders.matrix.map((m, i) => <div key={i} className="flex items-baseline gap-4 py-2 text-sm">
              <dt className="w-32 shrink-0 text-muted-foreground">{t('profile.matrix')}</dt>
              <dd className="min-w-0 flex-1 [overflow-wrap:anywhere]">{who(m)}<span className="block text-xs text-muted-foreground">{m.kpi}</span></dd>
            </div>)}
            {row(t('profile.hod'), who(leaders.hod), places.hod, t(leaders.hod ? 'go.change' : 'go.set'))}
            {row(t('profile.buCeo'), who(leaders.buCeo), places.buSeat, t('go.leaders'))}
            {row(t('profile.bgCeo'), who(leaders.bgCeo), places.bgSeat, t('go.leaders'))}
          </dl>
        </Card>
        {optOuts && <EmailOptOutCard employmentId={person.id} person={person.name} left={person.left} rows={optOuts} today={todayInKualaLumpur()} />}
        </div>
      </div>
    </div>
  );
}
