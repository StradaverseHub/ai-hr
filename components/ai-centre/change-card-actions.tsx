'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { confirmChangeCardAction, discardChangeCardAction } from '@/app/assistant/change-card-actions';
import type { ChangeCardResult } from '@/core/change-cards/card';
import { ProposalCard, type ProposalCheck, type ProposalTone } from './proposal-card';

/** Coarse pointers get 44px targets (DESIGN.md); a fine pointer keeps the card's compact controls. */
const TARGET = 'pointer-coarse:min-h-11';
/** The Maker's Mark disc (app/atelier.css .atelier-mark), as on the other cards prepared in chat. */
const MARK = 'atelier-mark size-6 flex-none rounded-full bg-amber-900/10 shadow-[inset_0_0_0_2px_rgb(138_90_46)]';
const TEXT_MAX = 2000;

/** The words the card shows, resolved on the server in the person's language. */
export type ChangeCardCopy = Readonly<{
  confirm: string; confirming: string; edit: string; discard: string; actionsLabel: string; confirmedBy: string; fixIt: string; error: string;
  reasonLabel: string; remarkLabel: string; decisionLegend: string; approve: string; reject: string; rejectReasonLabel: string;
  done: Readonly<Record<string, string>>; refused: Readonly<Record<string, string>>;
}>;
/** What the person types or chooses on this card: each contract's own human inputs (core/change-cards/card.ts). */
export type ChangeCardFields = Readonly<{
  /** A reason box, starting with the person's own words from their message (or empty). */
  reason?: Readonly<{ initial: string }>;
  /** The leave type asks for the employee's remark: a required box. */
  remark?: boolean;
  /** An approver's decision: Approve or Reject, neither chosen; a rejection needs the person's own reason. */
  decision?: boolean;
}>;
type Notice = Readonly<{ text: string; href?: string }>;

/** AI-native S3b — a change prepared in chat through the checkpoint (core/change-cards), with Confirm, Edit and Discard.
 *
 * Nothing posts until a press. The card holds only a sealed token (core/change-cards/token.ts): never the record, its
 * digest or its key. Confirm posts the token and what the person typed or chose here; the server opens the token for this
 * login and the checkpoint checks everything again before the owner's write, so a card that changed since it was shown is
 * refused, never confirmed on other facts. The card never chooses for the person: an approver's decision starts with
 * neither answer chosen, and a rejection is sent only with the reason they typed. Edit opens the page where they can do it
 * themselves (for a leave application, the Request Leave form filled in). Discard closes the card: the change is not made
 * and the card cannot be confirmed later. */
export function ChangeCardActions({ token, copy, card, fields = {}, editHref, awaitingLabel }: {
  token: string; copy: ChangeCardCopy; fields?: ChangeCardFields; editHref: string; awaitingLabel?: string;
  card: Readonly<{ icon: ReactNode; tone: ProposalTone; title: string; meta: readonly string[]; checks?: readonly ProposalCheck[]; expires?: string;
    prepared?: Readonly<{ summary: string; rows: readonly (readonly [string, string])[] }> }>;
}) {
  const [busy, setBusy] = useState<'confirm' | 'discard' | null>(null);
  const [done, setDone] = useState<Notice | null>(null);
  const [refusal, setRefusal] = useState<Notice | null>(null);
  const [discarded, setDiscarded] = useState(false);
  const [reason, setReason] = useState(fields.reason?.initial ?? '');
  const [remark, setRemark] = useState('');
  // The person's own choice: neither answer is chosen until they choose one.
  const [decision, setDecision] = useState<'approved' | 'rejected' | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const status = useRef<HTMLDivElement>(null);
  const id = useId();
  // The buttons leave with the outcome, so keyboard focus moves to the outcome instead of being dropped.
  useEffect(() => { if (done) status.current?.focus(); }, [done]);
  if (discarded) return null;

  const missing = (fields.remark === true && !remark.trim()) || (fields.decision === true && (decision === null || (decision === 'rejected' && !rejectReason.trim())));
  const show = (result: ChangeCardResult) => {
    if (result.kind === 'done') return setDone({ text: copy.done[result.done] ?? copy.done.unknown ?? '' });
    if (result.kind === 'discarded') return setDiscarded(true);
    setRefusal({ text: copy.refused[result.reason] ?? copy.refused.unavailable, ...(result.href ? { href: result.href } : {}) });
  };

  async function confirm() {
    if (busy || missing) return;
    setBusy('confirm'); setRefusal(null);
    try {
      const human: Record<string, string> = {};
      if (fields.reason && reason.trim()) human.reason = reason;
      if (fields.remark && remark.trim()) human.employeeRemark = remark;
      if (fields.decision && decision) { human.decision = decision; if (decision === 'rejected') human.rejectReason = rejectReason; }
      show(await confirmChangeCardAction({ token, human }));
    } catch {
      setRefusal({ text: copy.error });
    } finally {
      setBusy(null);
    }
  }

  async function discard() {
    if (busy) return;
    setBusy('discard'); setRefusal(null);
    try { show(await discardChangeCardAction({ token })); } catch { setDiscarded(true); } finally { setBusy(null); }
  }

  const box = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';
  const actions = done ? (
    <div ref={status} role="status" tabIndex={-1} data-change-outcome
      className="flex items-start gap-2.5 rounded-lg text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span aria-hidden data-makers-mark className={MARK} />
      <p className="min-w-0 pt-0.5"><span className="font-medium">{copy.confirmedBy}</span>{' · '}{done.text}</p>
    </div>
  ) : (
    <div className="space-y-3">
      {fields.decision && (
        <fieldset data-change-decision className="space-y-2" disabled={busy !== null}>
          <legend className="text-sm font-medium">{copy.decisionLegend}</legend>
          <div className="flex flex-wrap gap-2">
            {(['approved', 'rejected'] as const).map(value => (
              <label key={value} className={`flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm ${TARGET}`}>
                <input type="radio" name={`${id}-decision`} value={value} checked={decision === value} onChange={() => setDecision(value)} className="size-4" />
                {value === 'approved' ? copy.approve : copy.reject}
              </label>
            ))}
          </div>
          {decision === 'rejected' && (
            <div className="space-y-1">
              <label htmlFor={`${id}-reject`} className="text-sm">{copy.rejectReasonLabel}</label>
              <textarea id={`${id}-reject`} name="rejectReason" required maxLength={TEXT_MAX} rows={2} value={rejectReason}
                onChange={event => setRejectReason(event.target.value)} className={box} />
            </div>
          )}
        </fieldset>
      )}
      {fields.reason && (
        <div className="space-y-1">
          <label htmlFor={`${id}-reason`} className="text-sm">{copy.reasonLabel}</label>
          <textarea id={`${id}-reason`} name="reason" maxLength={TEXT_MAX} rows={2} value={reason} disabled={busy !== null}
            onChange={event => setReason(event.target.value)} className={box} />
        </div>
      )}
      {fields.remark && (
        <div className="space-y-1">
          <label htmlFor={`${id}-remark`} className="text-sm">{copy.remarkLabel}</label>
          <textarea id={`${id}-remark`} name="employeeRemark" required maxLength={TEXT_MAX} rows={2} value={remark} disabled={busy !== null}
            onChange={event => setRemark(event.target.value)} className={box} />
        </div>
      )}
      <div role="group" aria-label={copy.actionsLabel} aria-busy={busy !== null} className="flex flex-wrap items-center gap-2">
        <Button type="button" guardNavigation aria-busy={busy === 'confirm'} onClick={confirm} disabled={busy !== null || missing} className={TARGET}>
          {busy === 'confirm' ? copy.confirming : copy.confirm}<span className="sr-only"> · {card.title}</span>
        </Button>
        <Button asChild variant="outline" className={TARGET}>
          <Link href={editHref}>{copy.edit}<span className="sr-only"> · {card.title}</span></Link>
        </Button>
        <Button type="button" variant="ghost" onClick={discard} disabled={busy !== null} className={`text-muted-foreground ${TARGET}`}>
          {copy.discard}<span className="sr-only"> · {card.title}</span>
        </Button>
      </div>
      {refusal && (
        <p role="alert" data-change-refusal className="text-sm text-destructive">
          {refusal.text}
          {refusal.href && <>{' '}<Link href={refusal.href} className="font-medium underline underline-offset-4">{copy.fixIt}</Link></>}
        </p>
      )}
    </div>
  );

  return <ProposalCard {...card} awaitingLabel={done ? undefined : awaitingLabel} actions={actions} />;
}
