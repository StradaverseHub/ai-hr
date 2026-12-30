'use client';
import { useEffect, useState, useTransition } from 'react';
import { Button, ErrorBanner, inputCls } from '@/components/ui';
import { CHECKIN_CAPS } from '@/packs/performance/onehr/idp27-checkin-model';
import { writeIdp27FeedbackAction } from '@/app/performance/idp27-feedback-actions';

export function Idp27FeedbackForm({ employmentId, q, until, saved }: {
  employmentId: string; q: number; until: string; saved: { body: string; revision: number };
}) {
  const [text, setText] = useState(saved.body);
  const [kept, setKept] = useState(saved.body);
  const [revision, setRevision] = useState(saved.revision);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, start] = useTransition();
  const dirty = text !== kept;
  const words = text.split(/\s+/).filter(Boolean).length;

  useEffect(() => {
    if (!dirty) return;
    const hold = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', hold);
    return () => window.removeEventListener('beforeunload', hold);
  }, [dirty]);

  const save = () => start(async () => {
    setError('');
    const sent = text;
    const reply = await writeIdp27FeedbackAction(employmentId, q, revision, sent);
    if (reply.error) { setError(reply.error); return; }
    setRevision(reply.revision);
    setKept(sent);
    setNote('Saved.');
  });

  return (
    <div className="flex flex-col gap-2 border-t border-border pt-2">
      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground">
          Your feedback · optional, until {until}{' '}
          <span className={words > CHECKIN_CAPS.words ? 'text-destructive' : ''}>· {words} of {CHECKIN_CAPS.words} words</span>
        </span>
        <textarea className={`${inputCls} h-auto`} rows={3} value={text} disabled={busy}
          placeholder="What's going well, and what would help next quarter. Feedback only: there's no rating."
          onChange={(e) => { setText(e.target.value); setNote(''); }} />
      </label>
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <span role="status" className="text-muted-foreground">{busy ? 'Saving…' : note}</span>
        <Button type="button" disabled={busy} onClick={save}>{kept.trim() ? 'Update feedback' : 'Save feedback'}</Button>
      </div>
    </div>
  );
}
