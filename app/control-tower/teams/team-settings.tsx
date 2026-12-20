'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { Segmented } from '@/components/ui/segmented';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { TEAM_DIALS, TEAM_DUTIES, type TeamDial, type TeamDuty, type TeamKey } from '@/core/teams/definitions';
import type { TeamLogin, TeamMember } from '@/core/teams/settings';
import { addTeamMemberAction, removeTeamMemberAction, searchTeamLoginsAction, setTeamDialAction, type TeamSettingRefusal, type TeamSettingResult } from './actions';

const TARGET = 'pointer-coarse:min-h-11';
const FIELD = 'min-h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11 sm:w-64';

/** AI-native rebuild P1-6 — a team's autonomy choice and its people. Everyone who may open the page reads them; only a
 * group administrator (`editable`) gets the controls, and the service checks that again. */
export function TeamSettings({ team, dial, members, editable }: { team: TeamKey; dial: TeamDial; members: readonly TeamMember[]; editable: boolean }) {
  const t = useTranslations('aiCentre.teams.settings'), router = useRouter();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<TeamSettingRefusal | null>(null);
  const [saved, setSaved] = useState(false);
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<readonly TeamLogin[] | null>(null);
  const [person, setPerson] = useState('');
  const [duty, setDuty] = useState<TeamDuty>('approves');

  async function run(work: () => Promise<TeamSettingResult>, after?: () => void) {
    if (busy) return;
    setBusy(true); setRefusal(null); setSaved(false);
    try {
      const result = await work();
      if (result.kind === 'refused') setRefusal(result.reason);
      else { setSaved(true); after?.(); redrawPageKeepingFrame(router); }
    } catch { setRefusal('unavailable'); } finally { setBusy(false); }
  }
  async function search() {
    if (busy) return;
    setBusy(true); setRefusal(null); setSaved(false);
    try {
      const result = await searchTeamLoginsAction({ term });
      if (result.kind === 'refused') setRefusal(result.reason);
      else { setFound(result.logins); setPerson(result.logins[0]?.appUserId ?? ''); }
    } catch { setRefusal('unavailable'); } finally { setBusy(false); }
  }
  const nameOf = (member: TeamMember) => member.name ?? t('hiddenPerson');

  return (
    <Card data-team-settings={team} className="space-y-5 p-4">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('dial.title')}</h3>
        {editable
          ? <Segmented<TeamDial> value={dial} disabled={busy} label={t('dial.title')} options={TEAM_DIALS.map(value => ({ value, label: t(`dial.${value}.name`) }))}
              onChange={value => { if (value !== dial) void run(() => setTeamDialAction({ team, dial: value })); }} />
          : <p className="text-sm font-medium">{t(`dial.${dial}.name`)}</p>}
        <p className="text-sm text-muted-foreground">{t(`dial.${dial}.help`)}</p>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('members.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('members.help')}</p>
        {members.length === 0 ? <p className="text-sm">{t('members.none')}</p> : (
          <ul aria-label={t('members.title')} className="list-none divide-y divide-border p-0">
            {members.map(member => (
              <li key={`${member.appUserId}:${member.duty}`} data-team-member className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
                <span><span className="font-medium">{nameOf(member)}</span> <span className="text-muted-foreground">{t(`duty.${member.duty}`)}</span>
                  {!member.active && <span className="ml-2 text-destructive">{t('members.noLogin')}</span>}</span>
                {editable && <Button type="button" variant="outline" className={TARGET} disabled={busy} aria-label={t('members.removeNamed', { name: nameOf(member), duty: t(`duty.${member.duty}`) })}
                  onClick={() => run(() => removeTeamMemberAction({ team, appUserId: member.appUserId, duty: member.duty }))}>{t('members.remove')}</Button>}
              </li>
            ))}
          </ul>
        )}
        {editable && (
          <div className="space-y-2 pt-1">
            <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void search(); }}>
              <input type="search" className={FIELD} value={term} maxLength={100} aria-label={t('members.search')} placeholder={t('members.search')} onChange={event => setTerm(event.target.value)} />
              <Button type="submit" variant="secondary" className={TARGET} disabled={busy || term.trim().length < 2}>{t('members.find')}</Button>
            </form>
            {found && (found.length === 0 ? <p role="status" className="text-sm">{t('members.notFound')}</p> : (
              <div className="flex flex-wrap items-center gap-2">
                <ChoiceSelect aria-label={t('members.person')} value={person} onChange={setPerson} disabled={busy} className="min-w-56"
                  options={found.map(login => ({ value: login.appUserId, label: login.employeeCode ? `${login.name} (${login.employeeCode})` : login.name }))} />
                <ChoiceSelect aria-label={t('members.duty')} value={duty} onChange={value => setDuty(value as TeamDuty)} disabled={busy}
                  options={TEAM_DUTIES.map(value => ({ value, label: t(`duty.${value}`) }))} />
                <Button type="button" className={TARGET} disabled={busy || !person}
                  onClick={() => run(() => addTeamMemberAction({ team, appUserId: person, duty }), () => { setFound(null); setTerm(''); })}>{t('members.add')}</Button>
              </div>
            ))}
          </div>
        )}
      </div>
      {saved && <p role="status" className="text-sm">{t('saved')}</p>}
      {refusal && <p role="alert" className="text-sm text-destructive">{t(`refused.${refusal}`)}</p>}
    </Card>
  );
}
