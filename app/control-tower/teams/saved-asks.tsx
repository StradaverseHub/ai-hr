'use client';

import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui';
import { Button } from '@/components/ui/button';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { MAX_SAVED_ASKS, MAX_SAVED_ASK_INSTRUCTION, SAVED_ASK_TOOLS, parseSavedAskInput, type SavedAskTool } from '@/core/teams/saved-ask-rules';
import { createSavedAskAction, editSavedAskAction, removeSavedAskAction, runSavedAskAction, type OwnTeamRefusal, type OwnTeamResult, type SavedAskRunResult } from './actions';

const TARGET = 'pointer-coarse:min-h-11';
const AREA = 'w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
/** The packs the read tools belong to, in the tools' order. */
const PACKS = [...new Set(SAVED_ASK_TOOLS.map(name => name.split('.')[0]))];
/** The refusals a saved ask's write can give; anything else reads as "try again". */
const REFUSALS: readonly OwnTeamRefusal[] = ['access', 'off', 'full', 'notFound', 'instruction', 'tools', 'unavailable'];
const refusalOf = (reason: OwnTeamRefusal): OwnTeamRefusal => (REFUSALS.includes(reason) ? reason : 'unavailable');

export type SavedAskView = Readonly<{ id: string; instruction: string; tools: readonly SavedAskTool[] }>;
type Draft = Readonly<{ id?: string; instruction: string; tools: readonly SavedAskTool[] }>;

/** AI-native P4-4 — a saved ask, as a group administrator writes it: an instruction and the read tools AI Centre may use to
 * answer it (core/teams/saved-ask-rules.ts). The form checks the same rules the service does; the service checks them
 * again, with the administrator's authority, and says why it refused inline. */
function SavedAskForm({ teamId, initial, onClose }: { teamId: string; initial: Draft; onClose: (saved: boolean) => void }) {
  const t = useTranslations('aiCentre.teams.asks'), router = useRouter(), id = useId();
  const [instruction, setInstruction] = useState(initial.instruction);
  const [tools, setTools] = useState<readonly SavedAskTool[]>(initial.tools);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<OwnTeamRefusal | null>(null);
  const editing = initial.id !== undefined;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const checked = parseSavedAskInput({ instruction, tools: [...tools] });
    if (!checked.ok) { setRefusal(checked.problem); return; }
    setBusy(true); setRefusal(null);
    const post = { teamId, instruction, tools: [...tools] };
    let result: OwnTeamResult;
    try { result = editing ? await editSavedAskAction({ ...post, askId: initial.id }) : await createSavedAskAction(post); } catch { result = { kind: 'refused', reason: 'unavailable' }; }
    setBusy(false);
    if (result.kind === 'refused') { setRefusal(refusalOf(result.reason)); return; }
    onClose(true);
    redrawPageKeepingFrame(router);
  }
  const toggle = (name: SavedAskTool, on: boolean) => setTools(on ? [...tools.filter(chosen => chosen !== name), name] : tools.filter(chosen => chosen !== name));

  return (
    <form data-saved-ask-form={initial.id ?? 'new'} aria-labelledby={`${id}-title`} className="space-y-5" onSubmit={event => void save(event)}>
      <h4 id={`${id}-title`} className="text-base font-semibold">{editing ? t('editTitle') : t('newTitle')}</h4>
      <div className="space-y-1">
        <label htmlFor={`${id}-instruction`} className="block text-sm font-semibold">{t('instruction')}</label>
        <p id={`${id}-instruction-help`} className="text-sm text-muted-foreground">{t('instructionHelp')}</p>
        <textarea id={`${id}-instruction`} aria-describedby={`${id}-instruction-help`} className={AREA} rows={3} value={instruction}
          maxLength={MAX_SAVED_ASK_INSTRUCTION} disabled={busy} onChange={event => setInstruction(event.target.value)} />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('tools')}</legend>
        <p className="text-sm text-muted-foreground">{t('toolsHelp')}</p>
        {PACKS.map(pack => (
          <fieldset key={pack} data-saved-ask-pack={pack}>
            <legend className="text-sm text-muted-foreground">{t(`pack.${pack}`)}</legend>
            <div className="flex flex-wrap gap-x-6">
              {SAVED_ASK_TOOLS.filter(name => name.startsWith(pack + '.')).map(name => (
                <label key={name} className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4" value={name} checked={tools.includes(name)} disabled={busy} onChange={event => toggle(name, event.target.checked)} />
                  {t(`tool.${name}`)}
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </fieldset>
      {refusal && <p role="alert" className="text-sm text-destructive">{t(`refused.${refusal}`)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className={TARGET} disabled={busy}>{t('save')}</Button>
        <Button type="button" variant="outline" className={TARGET} disabled={busy} onClick={() => onClose(false)}>{t('cancel')}</Button>
      </div>
    </form>
  );
}

/** One saved ask: its instruction and its tools by their titles; Run for anyone the team is shown to while Run is
 * offered; Edit and Remove for a group administrator. Removing asks once more. Run's answer is drawn as the floating chat
 * draws a reply, below the ask. */
function SavedAskItem({ teamId, teamName, ask, editable, runnable }: { teamId: string; teamName: string; ask: SavedAskView; editable: boolean; runnable: boolean }) {
  const t = useTranslations('aiCentre.teams.asks'), router = useRouter();
  const [mode, setMode] = useState<'idle' | 'edit' | 'remove'>('idle');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<OwnTeamRefusal | null>(null);
  const [running, setRunning] = useState(false);
  const [answer, setAnswer] = useState<{ kind: 'answered'; node: ReactNode } | { kind: 'refused'; message: string } | null>(null);

  async function remove() {
    if (busy) return;
    setBusy(true); setRefusal(null);
    let result: OwnTeamResult;
    try { result = await removeSavedAskAction({ teamId, askId: ask.id }); } catch { result = { kind: 'refused', reason: 'unavailable' }; }
    setBusy(false);
    if (result.kind === 'refused') { setRefusal(refusalOf(result.reason)); return; }
    setMode('idle');
    redrawPageKeepingFrame(router);
  }
  async function run() {
    if (running) return;
    setRunning(true); setAnswer(null);
    let result: SavedAskRunResult;
    try { result = await runSavedAskAction({ teamId, askId: ask.id }); } catch { result = { kind: 'refused', message: t('run.failed') }; }
    setRunning(false);
    setAnswer(result.kind === 'answered' ? { kind: 'answered', node: result.answer } : result);
  }

  if (mode === 'edit') return <li data-saved-ask={ask.id} className="py-3"><SavedAskForm teamId={teamId} initial={ask} onClose={() => setMode('idle')} /></li>;
  return (
    <li data-saved-ask={ask.id} className="space-y-2 py-3">
      <p className="text-sm font-medium">{ask.instruction}</p>
      <p className="text-sm text-muted-foreground">{t('toolsList', { tools: ask.tools.map(name => t(`tool.${name}`)).join(', ') })}</p>
      {mode === 'remove' ? (
        <div className="space-y-2 rounded-lg border border-border p-3">
          <p className="text-sm">{t('removeConfirm', { team: teamName })}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" className={TARGET} disabled={busy} onClick={() => void remove()}>{t('removeYes')}</Button>
            <Button type="button" variant="outline" className={TARGET} disabled={busy} onClick={() => { setMode('idle'); setRefusal(null); }}>{t('cancel')}</Button>
          </div>
        </div>
      ) : (runnable || editable) && (
        <div className="flex flex-wrap gap-2">
          {runnable && <Button type="button" className={TARGET} disabled={running} aria-label={t('runNamed', { instruction: ask.instruction })} onClick={() => void run()}>{t('run.label')}</Button>}
          {editable && <Button type="button" variant="outline" className={TARGET} disabled={running} aria-label={t('editNamed', { instruction: ask.instruction })}
            onClick={() => { setMode('edit'); setRefusal(null); }}>{t('edit')}</Button>}
          {editable && <Button type="button" variant="outline" className={TARGET} disabled={running} aria-label={t('removeNamed', { instruction: ask.instruction })}
            onClick={() => { setMode('remove'); setRefusal(null); }}>{t('remove')}</Button>}
        </div>
      )}
      {refusal && <p role="alert" className="text-sm text-destructive">{t(`refused.${refusal}`)}</p>}
      <div data-saved-ask-answer aria-live="polite" aria-busy={running}>
        {running && <p role="status" className="text-sm text-muted-foreground">{t('run.running')}</p>}
        {answer?.kind === 'answered' && <Card className="p-3">{answer.node}</Card>}
        {answer?.kind === 'refused' && <p role="status" className="text-sm">{answer.message}</p>}
      </div>
    </li>
  );
}

/** AI-native P4-4 — an own team's saved asks on AI Centre › Operations › Teams. */
export function SavedAsks({ team, asks, editable, runnable }: { team: Readonly<{ id: string; name: string }>; asks: readonly SavedAskView[]; editable: boolean; runnable: boolean }) {
  const t = useTranslations('aiCentre.teams.asks');
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  return (
    <Card data-saved-asks={team.id} className="space-y-3 p-4">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">{t('title')}</h3>
        <p className="text-sm text-muted-foreground">{t('help')}</p>
      </div>
      {asks.length === 0 ? <p className="text-sm">{t('none')}</p> : (
        <ul aria-label={t('listOf', { name: team.name })} className="list-none divide-y divide-border p-0">
          {asks.map(ask => <SavedAskItem key={ask.id} teamId={team.id} teamName={team.name} ask={ask} editable={editable} runnable={runnable} />)}
        </ul>
      )}
      {editable && (adding
        ? <SavedAskForm teamId={team.id} initial={{ instruction: '', tools: [] }} onClose={saved => { setAdding(false); setAdded(saved); }} />
        : asks.length >= MAX_SAVED_ASKS
          ? <p className="text-sm text-muted-foreground">{t('full')}</p>
          : <Button type="button" variant="secondary" className={TARGET} onClick={() => { setAdding(true); setAdded(false); }}>{t('add')}</Button>)}
      {added && <p role="status" className="text-sm">{t('added')}</p>}
    </Card>
  );
}
