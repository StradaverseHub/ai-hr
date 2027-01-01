'use client';

import { useState } from 'react';
import { Button, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { feedbackLockedMessage, remarkReason, remarkTooLong, remarkWords } from '@/packs/performance/onehr/rater-model';
import { REVIEW_REMARK_MAX_WORDS } from '@/packs/performance/onehr/midyear-competency-model';
import type { Statement } from '@/packs/performance/onehr/model';
import { onehrFeedbackAction } from '../onehr-actions';
import { AssessmentDraftForm } from './draft-form';

type Answer = 'yes' | 'no';
export type RaterCardData = {
  requestId: string; reviewId: string; name: string; relationship: string; statements: Statement[];
  answers: Record<string, Answer>; remark: string; midMaxPct: number; submitted: boolean; locked: boolean;
  /** Something has been saved before, so what is still blank is marked. */
  touched: boolean; draftRevision: number | null;
  labels: { saving: string; saved: string; privateDraft: string; failed: string; confirm: string };
};

const PER_PAGE = 2;

export function RaterCard({ data }: { data: RaterCardData }) {
  const { statements, locked, name } = data;
  const principles = [...new Set(statements.map((s) => s.principle))];
  const pages = Math.max(1, Math.ceil(principles.length / PER_PAGE));
  const onPage = (page: number) => statements.filter((s) => Math.floor(principles.indexOf(s.principle) / PER_PAGE) === page);

  const [answers, setAnswers] = useState(data.answers);
  const [remark, setRemark] = useState(data.remark);
  // After a Save the card opens again on the first page still to do.
  const [page, setPage] = useState(() => {
    if (locked || !data.touched) return 0;
    const open = statements.find((s) => !data.answers[s.id]);
    return open ? Math.floor(principles.indexOf(open.principle) / PER_PAGE) : pages - 1;
  });
  const [marked, setMarked] = useState(data.touched);
  const [changed, setChanged] = useState(false);

  const answered = statements.filter((s) => answers[s.id]).length;
  const blank = statements.length - answered;
  const blankHere = onPage(page).filter((s) => !answers[s.id]).length;
  const reason = remarkReason(statements, answers, data.midMaxPct);
  const words = remarkWords(remark);
  const last = page === pages - 1;
  const first = name.split(/\s+/u)[0] ?? name;
  const placeholder = reason === 'all_developing'
    ? `You've rated ${first} as developing on all our leadership principles. Would you mind giving feedback so they can improve? (about 50–100 words)`
    : reason === 'high'
      ? `You've rated ${first} as mostly demonstrating our leadership principles. Would you mind explaining why, with specific examples? (about 50–100 words)`
      : `Anything you'd like to add about how ${first} works (optional, about 50–100 words)`;

  function choose(id: string, value: Answer) {
    const wasIncomplete = onPage(page).some((s) => !answers[s.id]);
    const next = { ...answers, [id]: value };
    setAnswers(next);
    setChanged(true);
    // Move on once a page that still had blanks is complete.
    if (wasIncomplete && !last && onPage(page).every((s) => next[s.id])) setPage(page + 1);
  }

  const body = (
    <>
      <input type="hidden" name="requestId" value={data.requestId} />
      <input type="hidden" name="reviewId" value={data.reviewId} />
      <input type="hidden" name="draftKind" value="feedback" />
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-base">
          Rating <strong>{name}</strong>{' '}
          <span className="text-sm text-muted-foreground" title={`Your relationship: ${data.relationship}`}>{data.relationship}</span>
        </h2>
        <p className="text-sm text-muted-foreground">{answered} of {statements.length} · page {page + 1} of {pages}</p>
      </header>

      {principles.map((principle, index) => {
        const rows = statements.filter((s) => s.principle === principle);
        const description = rows[0]?.principleDescription;
        return (
          <section key={principle} hidden={Math.floor(index / PER_PAGE) !== page} className="space-y-3 rounded-lg border border-border bg-card p-4">
            <p className="text-xs uppercase text-muted-foreground">{description ? `${principle} · ` : ''}{index + 1} of {principles.length}</p>
            <h3 className="font-semibold">{description || principle}</h3>
            {rows.map((s) => {
              const missing = marked && !locked && !answers[s.id];
              return (
                <fieldset key={s.id} className="flex flex-wrap items-center justify-between gap-3">
                  <legend className="sr-only">{s.text}</legend>
                  <input type="hidden" name="statementId" value={s.id} />
                  <span className={`flex-1 text-sm ${missing ? 'text-destructive' : ''}`}>{s.text}</span>
                  <span className="flex gap-2">
                    {([['yes', 'Demonstrate'], ['no', 'Developing']] as const).map(([value, label]) => (
                      <label key={value} className={`cursor-pointer rounded-md border px-3 py-1 text-sm ${answers[s.id] === value ? 'border-primary bg-muted font-semibold' : missing ? 'border-destructive' : 'border-border'}`}>
                        <input type="radio" className="sr-only" name={`answer.${s.id}`} value={value} checked={answers[s.id] === value} disabled={locked} onChange={() => choose(s.id, value)} />
                        {label}
                      </label>
                    ))}
                  </span>
                </fieldset>
              );
            })}
          </section>
        );
      })}

      {pages > 1 && (
        <div className="flex justify-between">
          <Button type="button" variant="outline" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}>‹</Button>
          <Button type="button" variant="outline" aria-label="Next page" disabled={last} onClick={() => setPage(page + 1)}>›</Button>
        </div>
      )}

      <div hidden={!last} className="space-y-1">
        <label className="block text-sm font-medium" htmlFor={`remark-${data.requestId}`}>Your remark on {name}</label>
        {!locked && (
          <p className="text-xs text-muted-foreground">
            {reason === 'all_developing' ? 'Required: feedback they can act on, since every behaviour is Developing'
              : reason === 'high' ? 'Required: specific examples of what earned this rating' : "Optional — add one if you'd like"}
          </p>
        )}
        <textarea id={`remark-${data.requestId}`} name="remark" rows={4} value={remark} readOnly={locked}
          placeholder={locked ? undefined : placeholder} className={inputCls}
          onChange={(e) => { setRemark(e.target.value); setChanged(true); }} />
        {words > REVIEW_REMARK_MAX_WORDS && <p role="alert" className="text-sm text-destructive">{remarkTooLong(words)}</p>}
      </div>

      {marked && !locked && blank > 0 && (
        <p className="text-sm text-destructive">
          {blank} behaviour(s) still to answer — marked in red below. {blankHere ? `${blankHere} on this page, marked in red.` : 'none on this page; use the arrows.'}
        </p>
      )}
      {changed && !last && !locked && <p className="text-sm text-muted-foreground">Save and Save &amp; submit are on the last page, under your remark.</p>}
      {data.submitted && <p role="status" className="text-sm">{feedbackLockedMessage(name)}</p>}
    </>
  );

  if (locked) {
    return (
      <div className="space-y-4">
        {body}
        {last && <div className="flex justify-end gap-3"><Button disabled>Save</Button><Button disabled>Save &amp; submit</Button></div>}
      </div>
    );
  }
  return (
    <AssessmentDraftForm action={onehrFeedbackAction} revision={data.draftRevision} labels={data.labels}>
      {body}
      {last && (
        <div className="flex justify-end gap-3">
          <Button type="submit" name="intent" value="draft" variant="outline" onClick={() => setMarked(true)}>Save</Button>
          <ConfirmSubmit data-journey-confirm title={`Submit your feedback on ${name}?`} description={data.labels.confirm} confirmLabel="Save & submit">Save &amp; submit</ConfirmSubmit>
        </div>
      )}
    </AssessmentDraftForm>
  );
}
