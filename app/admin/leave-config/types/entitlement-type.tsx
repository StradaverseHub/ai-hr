'use client';
/**
 * ea12f4c1 — ENTITLEMENT TYPE, on Basic Information: Balance-Based (employees are given days) or No Balance (no days are given and
 * no balance is checked). Whether the days are paid is not decided here: that is Allow Unpaid Leave, on Leave Policy (d5444f97).
 *
 * It is part of the details card, so the tab's one Save sends it with the name and the code. A change keeps Allow Unpaid Leave as
 * it is, and the Save says what the two mean together, paid or unpaid, and asks (`useUnpaidResult`, `onChoice`). The value
 * travels in one hidden field, `entitlementType`; a form without it leaves the setting as stored.
 *
 * CHOOSING NO BALANCE ASKS THE SERVER FIRST (`checkNoBalanceAction`): refused, the reason is said and the choice goes back;
 * employees who still have a balance are counted, and HR confirms the number, which is sent with the save. Nothing here
 * decides: the save asks every condition again (core/leave-no-balance.ts).
 *
 * 10581fd1 (D6) — A NO BALANCE LEAVE TYPE HAS NO ENTITLEMENT TABLE AND ONLY PART OF LEAVE POLICY. What HR changed there and has not
 * saved is named in the same question, and is not sent while No Balance is chosen: those cards are out of use (`needsBalance` of
 * tab-save.tsx) and keep what was typed, so choosing Balance-Based again before the Save brings it back. With no balance to report the
 * question is asked only when there is such a change. The draft of a new table is no change the Save sends, but it goes with the
 * step, so it is named too.
 *
 * THE PAGE HOLDS STILL. The two choices and the line under them are drawn from what is stored, so choosing moves nothing.
 * The steps above follow what is stored too: they change once the save has.
 */
import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { NEW_TABLE_DRAFT, useLeaveTypeHolds } from '@/components/leave-type-unsaved';
import { ConfirmDialog, NoticeDialog } from '@/components/ui/confirm-submit';
import { LEAVE_ENTITLEMENT_TYPES, type LeaveEntitlementType } from '@/lib/leave-entitlement-type';
import { cn } from '@/lib/utils';
import type { NoBalanceCheck } from './leave-type-check-actions';
import { useChangesOfABalance } from './tab-save';

/** d5444f97 — what an Entitlement Type and Allow Unpaid Leave mean together, in one sentence: said before either is saved. */
export function useUnpaidResult(name: string): (type: LeaveEntitlementType, allowsUnpaid: boolean) => string {
  const t = useTranslations('admin.leaveConfigTypes.entitlementType.result');
  return (type, allowsUnpaid) => t(`${type}.${allowsUnpaid ? 'ticked' : 'notTicked'}`, { name });
}

export type CheckNoBalance = (leaveTypeId: string) => Promise<NoBalanceCheck>;

type Prompt = { kind: 'confirm'; employees: number; notSaved: string[] } | { kind: 'refused'; reason: string };

const WORDS: Record<LeaveEntitlementType, { label: 'balance' | 'none'; help: 'balanceHelp' | 'noneHelp' }> = {
  balance: { label: 'balance', help: 'balanceHelp' },
  none: { label: 'none', help: 'noneHelp' },
};

export function EntitlementTypeChoice({
  id,
  name,
  stored,
  refused,
  check,
  onChoice,
}: {
  id: string;
  /** The leave type's saved name, for the question about balances. */
  name: string;
  stored: LeaveEntitlementType;
  /** Why No Balance cannot be chosen for this leave type, in words, or null. Decided on the server. */
  refused: string | null;
  check: CheckNoBalance;
  /** Told of every change of the choice, so the card's question is about what is chosen now. */
  onChoice: (choice: LeaveEntitlementType) => void;
}) {
  const t = useTranslations('admin.leaveConfigTypes.entitlementType');
  const changesOfABalance = useChangesOfABalance();
  const holds = useLeaveTypeHolds();
  const [choice, setChoiceHere] = useState<LeaveEntitlementType>(stored);
  const setChoice = (next: LeaveEntitlementType) => {
    setChoiceHere(next);
    onChoice(next);
  };
  /** The number of employees with a balance HR has confirmed, sent with the save. */
  const [confirmed, setConfirmed] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const radios = useRef<Partial<Record<LeaveEntitlementType, HTMLInputElement | null>>>({});
  /** Counts the choices made, so the answer to one that was changed meanwhile is dropped. */
  const turn = useRef(0);
  /** The confirmation closes itself after its button: closing is only a "no" when the button was not the reason. */
  const accepted = useRef(false);
  const refusedId = `entitlement-type-refused-${id}`;

  const choose = async (next: LeaveEntitlementType) => {
    const asked = ++turn.current;
    // Before the choice puts them out of use.
    const notSaved = next === 'none' && stored !== 'none' ? [...changesOfABalance(), ...(holds(NEW_TABLE_DRAFT) ? [t('newTableDraft')] : [])] : [];
    setChoice(next);
    setConfirmed(null);
    setAsking(false);
    // Going back to what is stored, or to Balance-Based, asks nothing.
    if (next === stored || next === 'balance') return;
    setAsking(true);
    let answer: NoBalanceCheck;
    try {
      answer = await check(id);
    } catch {
      answer = { ok: false, error: t('checkFailed') };
    }
    if (asked !== turn.current) return;
    setAsking(false);
    if (!answer.ok) {
      setChoice(stored);
      setPrompt({ kind: 'refused', reason: answer.error });
    } else if (answer.employees > 0 || notSaved.length > 0) {
      accepted.current = false;
      setPrompt({ kind: 'confirm', employees: answer.employees, notSaved });
    }
  };
  const backToTheChoice = (event: Event) => {
    event.preventDefault();
    (radios.current.none?.checked ? radios.current.none : radios.current.balance)?.focus();
  };

  return (
    <fieldset data-testid="entitlement-type" className="min-w-0" aria-describedby={refused ? refusedId : undefined}>
      <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{t('title')}</legend>
      {/* The value and the confirmed number. Hidden fields, because a dialog's answer sets them after the click. */}
      <input type="hidden" name="entitlementType" value={choice} />
      <input type="hidden" name="noBalanceEmployees" value={confirmed ?? ''} />
      {/* Side by side from `lg`: beside the menu at 768 px, half the page is narrower than one Tamil word of the label. */}
      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-2">
        {LEAVE_ENTITLEMENT_TYPES.map((option) => {
          const disabled = option === 'none' && refused !== null;
          return (
            <label
              key={option}
              className={cn(
                'flex min-w-0 items-start gap-3 rounded-lg border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50',
                choice === option ? 'border-primary bg-primary/5' : 'border-border',
                disabled ? 'cursor-not-allowed' : 'cursor-pointer',
              )}
            >
              <input
                ref={(element) => {
                  radios.current[option] = element;
                }}
                type="radio"
                name={`entitlement-type-${id}`}
                value={option}
                checked={choice === option}
                disabled={disabled}
                aria-busy={(option === 'none' && asking) || undefined}
                aria-labelledby={`entitlement-type-${option}-label-${id}`}
                aria-describedby={`entitlement-type-${option}-${id}`}
                onChange={() => void choose(option)}
                className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
              />
              <span className="min-w-0 break-words">
                <span id={`entitlement-type-${option}-label-${id}`} className={cn('block text-sm font-medium', disabled ? 'text-muted-foreground' : 'text-foreground')}>
                  {t(WORDS[option].label)}
                </span>
                <span id={`entitlement-type-${option}-${id}`} className="mt-0.5 block text-xs text-muted-foreground">
                  {t(WORDS[option].help)}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {refused ? (
        <p id={refusedId} data-testid="entitlement-type-refused" className="mt-1.5 text-xs text-muted-foreground">
          {refused}
        </p>
      ) : null}
      {prompt?.kind === 'confirm' ? (
        <ConfirmDialog
          variant="default"
          title={t('confirmTitle')}
          description={prompt.employees > 0 ? t('confirmBody', { count: prompt.employees, name }) : undefined}
          confirmLabel={t('confirmButton')}
          onConfirm={() => {
            accepted.current = true;
            // Nobody had a balance: the save is told no number, as before.
            if (prompt.employees > 0) setConfirmed(prompt.employees);
            setPrompt(null);
          }}
          onCancel={() => {
            if (accepted.current) return;
            setChoice(stored);
            setPrompt(null);
          }}
          onCloseAutoFocus={backToTheChoice}
          bodyIsWords={prompt.notSaved.length > 0}
        >
          {prompt.notSaved.length > 0 ? (
            <div data-testid="no-balance-not-saved" className="mt-3 space-y-1.5 text-sm text-muted-foreground">
              <p>{t('notSavedTitle')}</p>
              <ul className="list-disc space-y-1 pl-5 text-foreground">
                {prompt.notSaved.map((change) => (
                  <li key={change}>{change}</li>
                ))}
              </ul>
              <p>{t('notSavedBack')}</p>
            </div>
          ) : null}
        </ConfirmDialog>
      ) : null}
      {prompt?.kind === 'refused' ? (
        <NoticeDialog
          title={t('refusedTitle')}
          description={prompt.reason}
          closeLabel={t('close')}
          onClose={() => setPrompt(null)}
          onCloseAutoFocus={backToTheChoice}
        />
      ) : null}
    </fieldset>
  );
}
