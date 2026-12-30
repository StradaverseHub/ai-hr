'use client';
import { useEffect, useState, useTransition } from 'react';
import { Button, ErrorBanner, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { CHECKIN_CAPS, FEEDBACK_EMPTY } from '@/packs/performance/onehr/idp27-checkin-model';
import { writeIdp27FeedbackAction } from '@/app/performance/idp27-feedback-actions';

export function Idp27FeedbackForm({ employmentId, q, until, draft }: {
  employmentId: string; q: number; until: string; draft: { body: string; revision: number };
}) {
  const [text, setText] = useState(draft.body);
  const [kept, setKept] = useState(draft.body);
  const [revision, setRevision] = useState(draft.revision);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, start] = useTransition();
  const dirty = text !== kept;
  const words = text.split(/\s+/).filter(Boolean).length;

  useEffect(() => {
    if (!dirty) return;
    const hold = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', hold);
    return () => window.removeEventListener('beforeunload', hold);
  }, [dirty]);

  const send = (submit: boolean) => start(async () => {
    setError('');
    const sent = text;
    const reply = await writeIdp27FeedbackAction(employmentId, q, revision, sent, submit);
    if (reply.error) { setError(reply.error); return; }
    setRevision(reply.revision);
    setKept(sent);
    if (!submit) setNote('Saved.');
  });

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-2">
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground">
          Your feedback · optional, until {until}{' '}
          <span className={words > CHECKIN_CAPS.words ? 'text-destructive' : ''}>· {words} of {CHECKIN_CAPS.words} words</span>
        </span>
        <textarea className={`${inputCls} h-auto`} rows={4} value={text} disabled={busy}
          placeholder="What's going well, and what would help next quarter. Feedback only: there's no rating."
          onChange={(e) => { setText(e.target.value); setNote(''); }} />
      </label>
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <span role="status" className="text-muted-foreground">{note}</span>
        <Button type="button" variant="outline" disabled={busy} onClick={() => send(false)}>Save</Button>
        <Button type="button" disabled={busy} onClick={() => {
          if (!text.trim()) { setError(FEEDBACK_EMPTY); return; }
          setError(''); setConfirming(true);
        }}>Submit</Button>
      </div>
      {confirming && <ConfirmDialog variant="default" title={`Submit your feedback on their Q${q} check-in?`}
        description="Once it's in, it's final and they can read it." confirmLabel="Submit"
        onConfirm={() => { setConfirming(false); send(true); }} onCancel={() => setConfirming(false)} />}
    </div>
  );
}
