'use client';
import { useEffect, useState, useTransition } from 'react';
import { Button, ErrorBanner, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import {
  CHECKIN_CAPS, REMARK_PROMPTS, STATUSES, day, type Answer, type CheckinItem,
} from '@/packs/performance/onehr/idp27-checkin-model';
import { KIND_LABEL } from '@/packs/performance/onehr/idp27-plan-model';
import { suggestIdp27RemarkAction, writeIdp27CheckinAction } from '@/app/performance/idp27-checkin-actions';

interface Now {
  q: number; dueLabel: string; revision: number; shut: string | null;
  asked: CheckinItem[]; answers: Record<string, Answer>;
}

const BLANK: Answer = { status: null, remark: '', measure: '' };
const isPerson = (it: CheckinItem) => it.kind === 'shadowing' || it.kind === 'mentor' || it.kind === 'coach';

export function Idp27CheckinForm({ cycleId, now, ai }: { cycleId: string; now: Now; ai: boolean }) {
  const [work, setWork] = useState<Record<string, Answer>>(
    () => Object.fromEntries(now.asked.map((it) => [it.id, now.answers[it.id] ?? BLANK])));
  const [revision, setRevision] = useState(now.revision);
  const [kept, setKept] = useState(() => JSON.stringify(work));
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, start] = useTransition();
  // The words each remark held before AI+ wrote over them.
  const [undo, setUndo] = useState<Record<string, string>>({});
  const [wording, startWording] = useTransition();
  const dirty = JSON.stringify(work) !== kept;
  const off = !!now.shut || busy;

  useEffect(() => {
    if (!dirty) return;
    const hold = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', hold);
    return () => window.removeEventListener('beforeunload', hold);
  }, [dirty]);

  const change = (id: string, patch: Partial<Answer>) => {
    setWork((w) => ({ ...w, [id]: { ...w[id], ...patch } }));
    setNote('');
  };

  const wordIt = (id: string) => startWording(async () => {
    setError(''); setNote('AI+ is wording it…');
    const notes = work[id].remark;
    try {
      const reply = await suggestIdp27RemarkAction(cycleId, now.q, id, notes);
      if ('error' in reply) { setNote(''); setError(reply.error); return; }
      setUndo((u) => ({ ...u, [id]: notes }));
      change(id, { remark: reply.remark });
      setNote('AI+ worded it from your notes. Read it and change what you like; nothing is saved until you save.');
    } catch { setNote(''); setError("AI+ couldn't word that. Write it yourself, or try again."); }
  });
  const takeBack = (id: string) => {
    change(id, { remark: undo[id] });
    setUndo((u) => Object.fromEntries(Object.entries(u).filter(([key]) => key !== id)));
  };

  const send = (submit: boolean) => start(async () => {
    setError('');
    const sent = JSON.stringify(work);
    const reply = await writeIdp27CheckinAction(cycleId, now.q, revision, work, submit);
    if (reply.error) { setError(reply.error); return; }
    setRevision(reply.revision);
    setKept(sent);
    if (!submit) setNote(`Saved. Come back to it any time before ${now.dueLabel}.`);
  });

  // What is missing is said before the box asks; the server checks the same again.
  const ask = () => {
    for (const it of now.asked) {
      const a = work[it.id];
      if (a.status && a.remark.trim()) continue;
      setError(`${KIND_LABEL[it.kind]} · ${it.personName || it.title || ''}${a.status ? ': write a remark.' : ': pick Behind, In progress or Done.'}`);
      return;
    }
    setError('');
    setConfirming(true);
  };

  return (
    <section className="flex flex-col gap-3" aria-label={`Your Q${now.q} check-in`}>
      <h2 className="font-semibold">Q{now.q} check-in · until {now.dueLabel}</h2>
      <p className="text-sm text-muted-foreground">For each item running this quarter: how it stands, then a remark. Once you submit, it&apos;s final and your line manager sees it.</p>
      {now.shut && <p className="text-sm text-muted-foreground">{now.shut}</p>}
      {now.asked.map((it) => {
        const a = work[it.id];
        const words = a.remark.split(/\s+/).filter(Boolean).length;
        const dates = [it.fromOn, it.toOn].filter((d): d is string => !!d).map(day).join(' – ');
        return (
          <div key={it.id} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3 text-sm">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-muted-foreground">{KIND_LABEL[it.kind]}</span>
              <b className="min-w-0 break-words">{isPerson(it) ? [it.personName, it.personRole].filter(Boolean).join(', ') : it.title}</b>
            </div>
            <span className="text-muted-foreground">{[dates, it.metric ? `Success: ${it.metric}` : ''].filter(Boolean).join(' · ')}</span>
            <span className="text-muted-foreground">How it stands</span>
            <div role="radiogroup" aria-label={`How ${KIND_LABEL[it.kind].toLowerCase()} stands`} className="flex flex-wrap gap-2">
              {STATUSES.map(([key, label]) => (
                <Button key={key} type="button" role="radio" aria-checked={a.status === key} size="sm"
                  variant={a.status === key ? 'default' : 'outline'} disabled={off} onClick={() => change(it.id, { status: key })}>{label}</Button>
              ))}
            </div>
            {it.kind === 'project' && (
              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Its KPI now</span>
                <input className={inputCls} maxLength={CHECKIN_CAPS.measure} value={a.measure} disabled={!!now.shut}
                  placeholder="Where the project's KPI stands today" onChange={(e) => change(it.id, { measure: e.target.value })} />
              </label>
            )}
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">
                Remark <span className={words > CHECKIN_CAPS.words ? 'text-destructive' : ''}>· {words} of {CHECKIN_CAPS.words} words</span>
              </span>
              <textarea className={`${inputCls} h-auto`} rows={5} value={a.remark} disabled={!!now.shut || wording}
                placeholder={REMARK_PROMPTS.join('\n')} onChange={(e) => change(it.id, { remark: e.target.value })} />
            </label>
            {!now.shut && (ai || it.id in undo) && (
              <div className="flex flex-wrap justify-end gap-2">
                {it.id in undo && <Button type="button" variant="outline" size="sm" disabled={off || wording} onClick={() => takeBack(it.id)}>Undo AI+ words</Button>}
                {ai && <Button type="button" variant="outline" size="sm" disabled={off || wording} onClick={() => wordIt(it.id)}>Word it with AI+</Button>}
              </div>
            )}
          </div>
        );
      })}
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <span role="status" className="text-sm text-muted-foreground">{note}</span>
        <Button type="button" variant="outline" disabled={off || wording} onClick={() => send(false)}>Save for later</Button>
        <Button type="button" disabled={off || wording} onClick={ask}>Submit check-in</Button>
      </div>
      {confirming && <ConfirmDialog variant="default" title={`Submit your Q${now.q} check-in?`}
        description="Once it's in, it's final: your line manager sees it and may add feedback." confirmLabel="Submit check-in"
        onConfirm={() => { setConfirming(false); send(true); }} onCancel={() => setConfirming(false)} />}
    </section>
  );
}
