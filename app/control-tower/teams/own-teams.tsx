'use client';

import { useId, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { Segmented } from '@/components/ui/segmented';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { MAX_TEAM_MEMBERS, TEAM_DIALS, TEAM_DUTIES, type TeamDial, type TeamDuty } from '@/core/teams/definitions';
import { MAX_OWN_TEAM_JOB, MAX_OWN_TEAM_NAME, OWN_TEAM_LOOPS, TEAM_WORDS, parseOwnTeamInput, type OwnTeamSource } from '@/core/teams/own-team-rules';
import type { TeamLogin } from '@/core/teams/settings';
import { archiveOwnTeamAction, createOwnTeamAction, editOwnTeamAction, searchTeamLoginsAction, type OwnTeamRefusal, type OwnTeamResult } from './actions';

const TARGET = 'pointer-coarse:min-h-11';
const FIELD = 'min-h-9 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11';
const SOURCES = [...new Set(OWN_TEAM_LOOPS.map(loop => loop.team))] as OwnTeamSource[];

export type OwnTeamDraftMember = Readonly<{ appUserId: string; duty: TeamDuty; name: string | null }>;
export type OwnTeamDraft = Readonly<{ id?: string; name: string; job: string; loops: readonly string[]; dial: TeamDial; members: readonly OwnTeamDraftMember[] }>;
const EMPTY: OwnTeamDraft = { name: '', job: '', loops: [], dial: 'ask_first', members: [] };

/** AI-native rebuild P4-3 — a customer's own team, as a group administrator writes it: its name, its job, the loops it is
 * made of (ours only, core/teams/own-team-rules.ts), its people and its autonomy choice. The form checks the same rules
 * the service does; the service checks them again, with the people's logins and the administrator's authority, and says
 * why it refused inline. Being on a team grants nothing. */
function OwnTeamForm({ initial, onClose }: { initial: OwnTeamDraft; onClose: (saved: boolean) => void }) {
  const t = useTranslations('aiCentre.teams'), router = useRouter(), id = useId();
  const [name, setName] = useState(initial.name);
  const [job, setJob] = useState(initial.job);
  const [loops, setLoops] = useState<readonly string[]>(initial.loops);
  const [dial, setDial] = useState<TeamDial>(initial.dial);
  const [members, setMembers] = useState<readonly OwnTeamDraftMember[]>(initial.members);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<OwnTeamRefusal | null>(null);
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<readonly TeamLogin[] | null>(null);
  const [person, setPerson] = useState('');
  const [duty, setDuty] = useState<TeamDuty>('approves');
  const editing = initial.id !== undefined;
  const nameOf = (member: OwnTeamDraftMember) => member.name ?? t('settings.hiddenPerson');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const input = { name, job, loops: [...loops], dial, members: members.map(member => ({ appUserId: member.appUserId, duty: member.duty })) };
    const checked = parseOwnTeamInput(input);
    if (!checked.ok) { setRefusal(checked.problem); return; }
    setBusy(true); setRefusal(null);
    let result: OwnTeamResult;
    try { result = editing ? await editOwnTeamAction({ ...input, id: initial.id }) : await createOwnTeamAction(input); } catch { result = { kind: 'refused', reason: 'unavailable' }; }
    setBusy(false);
    if (result.kind === 'refused') { setRefusal(result.reason); return; }
    onClose(true);
    redrawPageKeepingFrame(router);
  }
  async function search() {
    if (busy || term.trim().length < 2) return;
    setBusy(true); setRefusal(null);
    try {
      const result = await searchTeamLoginsAction({ term });
      if (result.kind === 'refused') setRefusal('access');
      else { setFound(result.logins); setPerson(result.logins[0]?.appUserId ?? ''); }
    } catch { setRefusal('unavailable'); } finally { setBusy(false); }
  }
  function add() {
    const login = found?.find(candidate => candidate.appUserId === person);
    if (!login) return;
    if (!members.some(member => member.appUserId === login.appUserId && member.duty === duty)) {
      if (members.length >= MAX_TEAM_MEMBERS) { setRefusal('members'); return; }
      setMembers([...members, { appUserId: login.appUserId, duty, name: login.name }]);
    }
    setFound(null); setTerm(''); setRefusal(null);
  }
  const toggle = (key: string, on: boolean) => setLoops(on ? [...loops.filter(chosen => chosen !== key), key] : loops.filter(chosen => chosen !== key));

  return (
    <form data-own-team-form={initial.id ?? 'new'} aria-labelledby={`${id}-title`} className="space-y-5" onSubmit={event => void save(event)}>
      <h2 id={`${id}-title`} className="text-lg font-semibold">{editing ? t('own.editTitle', { name: initial.name }) : t('own.new')}</h2>
      <div className="space-y-1">
        <label htmlFor={`${id}-name`} className="block text-sm font-semibold">{t('own.name')}</label>
        <input id={`${id}-name`} className={`${FIELD} sm:w-80`} value={name} maxLength={MAX_OWN_TEAM_NAME} disabled={busy} onChange={event => setName(event.target.value)} />
      </div>
      <div className="space-y-1">
        <label htmlFor={`${id}-job`} className="block text-sm font-semibold">{t('own.job')}</label>
        <p id={`${id}-job-help`} className="text-sm text-muted-foreground">{t('own.jobHelp')}</p>
        <input id={`${id}-job`} aria-describedby={`${id}-job-help`} className={FIELD} value={job} maxLength={MAX_OWN_TEAM_JOB} disabled={busy} onChange={event => setJob(event.target.value)} />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('own.loops')}</legend>
        <p className="text-sm text-muted-foreground">{t('own.loopsHelp')}</p>
        {SOURCES.map(source => (
          <fieldset key={source} data-own-team-source={source}>
            <legend className="text-sm text-muted-foreground">{t(`${TEAM_WORDS[source]}.name`)}</legend>
            <div className="flex flex-wrap gap-x-6">
              {OWN_TEAM_LOOPS.filter(loop => loop.team === source).map(loop => (
                <label key={loop.key} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4" value={loop.key} checked={loops.includes(loop.key)} disabled={busy} onChange={event => toggle(loop.key, event.target.checked)} />
                  {t(`loop.${loop.loop}`)}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </fieldset>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('settings.members.title')}</h3>
        <p className="text-sm text-muted-foreground">{t('settings.members.help')}</p>
        {members.length === 0 ? <p className="text-sm">{t('settings.members.none')}</p> : (
          <ul aria-label={t('settings.members.title')} className="list-none divide-y divide-border p-0">
            {members.map(member => (
              <li key={`${member.appUserId}:${member.duty}`} data-own-team-member className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm">
                <span><span className="font-medium">{nameOf(member)}</span> <span className="text-muted-foreground">{t(`settings.duty.${member.duty}`)}</span></span>
                <Button type="button" variant="outline" className={TARGET} disabled={busy} aria-label={t('settings.members.removeNamed', { name: nameOf(member), duty: t(`settings.duty.${member.duty}`) })}
                  onClick={() => setMembers(members.filter(other => other !== member))}>{t('settings.members.remove')}</Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" className={`${FIELD} sm:w-64`} value={term} maxLength={100} disabled={busy} aria-label={t('settings.members.search')} placeholder={t('settings.members.search')}
            onChange={event => setTerm(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void search(); } }} />
          <Button type="button" variant="secondary" className={TARGET} disabled={busy || term.trim().length < 2} onClick={() => void search()}>{t('settings.members.find')}</Button>
        </div>
        {found && (found.length === 0 ? <p role="status" className="text-sm">{t('settings.members.notFound')}</p> : (
          <div className="flex flex-wrap items-center gap-2">
            <ChoiceSelect aria-label={t('settings.members.person')} value={person} onChange={setPerson} disabled={busy} className="min-w-56"
              options={found.map(login => ({ value: login.appUserId, label: login.employeeCode ? `${login.name} (${login.employeeCode})` : login.name }))} />
            <ChoiceSelect aria-label={t('settings.members.duty')} value={duty} onChange={value => setDuty(value as TeamDuty)} disabled={busy}
              options={TEAM_DUTIES.map(value => ({ value, label: t(`settings.duty.${value}`) }))} />
            <Button type="button" variant="secondary" className={TARGET} disabled={busy || !person} onClick={add}>{t('settings.members.add')}</Button>
          </div>
        ))}
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('settings.dial.title')}</h3>
        <Segmented<TeamDial> value={dial} disabled={busy} label={t('settings.dial.title')} options={TEAM_DIALS.map(value => ({ value, label: t(`settings.dial.${value}.name`) }))} onChange={setDial} />
        <p className="text-sm text-muted-foreground">{t('own.dialHelp')}</p>
      </div>
      {refusal && <p role="alert" className="text-sm text-destructive">{t(`own.refused.${refusal}`)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className={TARGET} disabled={busy}>{t('own.save')}</Button>
        <Button type="button" variant="outline" className={TARGET} disabled={busy} onClick={() => onClose(false)}>{t('own.cancel')}</Button>
      </div>
    </form>
  );
}

/** The New team form, for a group administrator while own teams are switched on. Its place in the list of teams opens it,
 * so it starts open; New team opens it again after a team is created or the form is cancelled. */
export function NewOwnTeam() {
  const t = useTranslations('aiCentre.teams');
  const [open, setOpen] = useState(true);
  const [created, setCreated] = useState(false);
  return (
    <div data-own-team-new className="space-y-3">
      {open
        ? <Card className="p-4"><OwnTeamForm initial={EMPTY} onClose={saved => { setOpen(false); setCreated(saved); }} /></Card>
        : <Button type="button" className={TARGET} onClick={() => { setOpen(true); setCreated(false); }}>{t('own.new')}</Button>}
      {created && <p role="status" className="text-sm">{t('own.created')}</p>}
    </div>
  );
}

/** Edit and Archive for one own team, a group administrator's. Archiving asks once more. */
export function OwnTeamControls({ team }: { team: OwnTeamDraft & { id: string } }) {
  const t = useTranslations('aiCentre.teams'), router = useRouter();
  const [mode, setMode] = useState<'idle' | 'edit' | 'archive'>('idle');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<OwnTeamRefusal | null>(null);
  const [saved, setSaved] = useState(false);

  async function archive() {
    if (busy) return;
    setBusy(true); setRefusal(null);
    let result: OwnTeamResult;
    try { result = await archiveOwnTeamAction({ id: team.id }); } catch { result = { kind: 'refused', reason: 'unavailable' }; }
    setBusy(false);
    if (result.kind === 'refused') { setRefusal(result.reason); return; }
    setMode('idle');
    redrawPageKeepingFrame(router);
  }

  if (mode === 'edit') return <OwnTeamForm initial={team} onClose={done => { setMode('idle'); setSaved(done); }} />;
  return (
    <div data-own-team-controls className="space-y-2">
      {mode === 'archive' ? (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <p className="text-sm">{t('own.archiveConfirm', { name: team.name })}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" className={TARGET} disabled={busy} onClick={() => void archive()}>{t('own.archiveYes')}</Button>
            <Button type="button" variant="outline" className={TARGET} disabled={busy} onClick={() => { setMode('idle'); setRefusal(null); }}>{t('own.cancel')}</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className={TARGET} aria-label={t('own.editNamed', { name: team.name })} onClick={() => { setMode('edit'); setSaved(false); setRefusal(null); }}>{t('own.edit')}</Button>
          <Button type="button" variant="outline" className={TARGET} aria-label={t('own.archiveNamed', { name: team.name })} onClick={() => { setMode('archive'); setSaved(false); setRefusal(null); }}>{t('own.archive')}</Button>
        </div>
      )}
      {saved && <p role="status" className="text-sm">{t('settings.saved')}</p>}
      {refusal && <p role="alert" className="text-sm text-destructive">{t(`own.refused.${refusal}`)}</p>}
    </div>
  );
}
