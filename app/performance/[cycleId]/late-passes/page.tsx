import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { isOnehrOnlyPerformanceAdmin, requireOnehrAdminAccess } from '@/lib/authz';
import { getOnehrCycle, isOnehrAdminCycle } from '@/packs/performance/service';
import { Button, Card, ErrorBanner, Field, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { teamPlan, TEAM_PARTS, PART_NAME } from '@/packs/performance/onehr/late-pass-service';
import { lateScreen } from '@/packs/performance/onehr/late-pass-screen';
import { PerformanceAdminShell } from '../../onehr/admin-shell';
import { endLatePassAction } from '../../onehr/late-pass-actions';
import { LatePassBoxes } from '../../onehr/late-pass-boxes';
import { LatePassTeam } from '../../onehr/late-pass-team';
import Link from 'next/link';

const when = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', dateStyle: 'medium', timeStyle: 'short', hour12: false }).format(d);

export default async function LatePassesPage({ params, searchParams }: { params: Promise<{ cycleId: string }>; searchParams: Promise<{ person?: string; team?: string; error?: string }> }) {
  const s = await requireOnehrAdminAccess(), { cycleId } = await params, q = await searchParams;
  if (isOnehrOnlyPerformanceAdmin(s) && !await isOnehrAdminCycle(s, cycleId)) notFound();
  const v = await getOnehrCycle(s, cycleId);
  if (!v) notFound();
  const [screen, t] = await Promise.all([lateScreen(s, cycleId, q.person), getTranslations('onehr.latePass')]);
  if (!screen) notFound();
  const person = screen.people.find((p) => p.id === q.person);
  const team = person ? await teamPlan(s, cycleId, person.id) : null;
  return (
    <PerformanceAdminShell cycleId={cycleId} cycleName={v.cycle.name} section="cycle" tab="latePasses" page="latePasses">
      <div className="max-w-5xl space-y-6">
        <ErrorBanner message={q.error} />
        <Card className="p-5">
          <form className="flex flex-wrap items-end justify-end gap-3">
            <div className="min-w-64 flex-1">
              <Field label={t('person')}>
                <select className={inputCls} name="person" defaultValue={person?.id ?? ''} required>
                  <option value="" disabled>{t('pick')}</option>
                  {screen.people.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.employeeNo})</option>)}
                </select>
              </Field>
            </div>
            <Button type="submit" variant="outline">{t('open')}</Button>
          </form>
        </Card>
        {person && team && (
          <div className="flex justify-end">
            <Link href={`?person=${person.id}${q.team ? '' : '&team=1'}`} aria-current={q.team ? 'true' : undefined}
              className="whitespace-nowrap rounded-full border border-border px-3 py-1 text-sm">{t('lmOf', { count: team.people.length })}</Link>
          </div>
        )}
        {team && q.team && <LatePassTeam key={team.manager.id} cycleId={cycleId} plan={team} parts={TEAM_PARTS.map((key) => ({ key, name: PART_NAME[key] }))} />}
        {person && !!(screen.lateParts.length || screen.reopenParts.length) && <LatePassBoxes key={person.id} cycleId={cycleId} person={person} lateParts={screen.lateParts} reopenParts={screen.reopenParts} forms={screen.forms} />}
        {!!screen.lateParts.length && (
          <Card className="overflow-x-auto p-5">
            <h2 className="mb-3 font-semibold">{t('openList')}</h2>
            {!screen.open.length ? <p className="text-sm text-muted-foreground">{t('none')}</p> : (
              <table className="w-full text-left text-sm">
                <thead><tr>{['person', 'part', 'until', 'reason'].map((k) => <th key={k} className="whitespace-nowrap p-3">{t(k)}</th>)}<th /></tr></thead>
                <tbody className="divide-y divide-border">
                  {screen.open.map((p) => (
                    <tr key={p.id}>
                      <td className="p-3">{p.name}</td><td className="p-3">{p.part}</td><td className="whitespace-nowrap p-3">{when(p.until)}</td><td className="p-3">{p.reason}</td>
                      <td className="p-3 text-right">
                        <form action={endLatePassAction}>
                          <input type="hidden" name="cycleId" value={cycleId} /><input type="hidden" name="passId" value={p.id} />
                          <ConfirmSubmit size="sm" confirmLabel={t('end')} title={t('endConfirm', { name: p.name, part: p.part })}>{t('end')}</ConfirmSubmit>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        )}
      </div>
    </PerformanceAdminShell>
  );
}
