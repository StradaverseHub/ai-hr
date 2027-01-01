'use client';
/**
 * b3a88b4c — "WHERE THE DAYS COME FROM": the first card of Replacement Leave's Leave Policy tab, with the one box
 * "Follow RL Credit".
 *
 * It is a card of the tab's one Save, like every other: its own form, its own `followRlCredit=1` marker, and a hidden value
 * that carries the box, so the box is sent only when it changed. TICKING asks first: the server counts what it means today
 * (`checkFollowReplacementCreditAction`), and the box is ticked when HR confirms the numbers. Cancelling leaves it as it was.
 * Unticking needs no question: the type's own settings and conditions come back.
 *
 * While an entitlement table still gives the type days the box is greyed out and the card names the table. Nothing here
 * decides: the save asks every condition again under the configuration lock (core/admin.ts updateLeaveType).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ConfirmDialog, NoticeDialog } from '@/components/ui/confirm-submit';
import type { FollowReplacementCreditCheck } from './leave-type-check-actions';
import type { Action } from './leave-type-sub-forms';
import { TabCardForm } from './tab-save';

/** What the leave type's page decided on the server. Plain data: it crosses into a client component. */
export type ReplacementLeaveCardData = {
  /** The box as it is stored. */
  follows: boolean;
  inUse: number;
  companies: number;
  /** Entitlement tables that still give days, each with the address that opens it. */
  tables: { lineageId: string; name: string; href: string }[];
  configurationHref: string;
  /** Which of the type's own settings still have something to show. */
  shows: { tables: boolean; earning: boolean; negativeBalance: boolean };
};

export type CheckFollowReplacementCredit = (leaveTypeId: string) => Promise<FollowReplacementCreditCheck>;

type Prompt = { kind: 'confirm'; counts: Extract<FollowReplacementCreditCheck, { ok: true }>['counts'] } | { kind: 'refused'; reason: string };

export function FollowReplacementCreditCard({
  id,
  name,
  data,
  action,
  check,
  onFollows,
}: {
  id: string;
  name: string;
  data: ReplacementLeaveCardData;
  action: Action;
  check: CheckFollowReplacementCredit;
  /** 80f9d462 — the box as it stands on the page: the Automatic Entitlement Scheduler below follows it before it is saved. */
  onFollows?: (follows: boolean) => void;
}) {
  const t = useTranslations('admin.followReplacementCredit');
  const box = useRef<HTMLInputElement | null>(null);
  const [ticked, setTicked] = useState(data.follows);
  const [asking, setAsking] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const blocked = data.tables.length > 0 && !data.follows;
  useEffect(() => onFollows?.(ticked), [onFollows, ticked]);

  const tick = async () => {
    // Ticking a box that is stored ticked only takes back an untick nobody saved.
    if (data.follows) return setTicked(true);
    if (asking) return;
    setAsking(true);
    try {
      const answer = await check(id);
      setPrompt(answer.ok ? { kind: 'confirm', counts: answer.counts } : { kind: 'refused', reason: answer.error });
    } catch {
      setPrompt({ kind: 'refused', reason: t('checkFailed') });
    } finally {
      setAsking(false);
    }
  };
  const backToTheBox = (event: Event) => {
    event.preventDefault();
    box.current?.focus();
  };
  const strong = (chunks: ReactNode) => <strong className="font-semibold text-foreground">{chunks}</strong>;

  return (
    <section data-testid="follow-replacement-credit" className="space-y-3 rounded-lg border border-border p-4">
      <h3 className="text-sm font-medium text-foreground">{t('title')}</h3>
      <TabCardForm kind="type" action={action} className="space-y-2">
        <input type="hidden" name="id" value={id} />
        {/* preserve the name — this form does not edit it */}
        <input type="hidden" name="name" value={name} />
        {/* marker: tells the action to touch follow_replacement_credit (tri-state guard) */}
        <input type="hidden" name="followRlCredit" value="1" />
        {/* The box's value. A hidden field, because a confirmed tick sets it after the dialog closes. */}
        <input type="hidden" name="followRlCreditValue" value={ticked ? '1' : '0'} />
        <label className={`flex items-start gap-3 ${blocked ? 'text-muted-foreground' : 'text-foreground'}`}>
          <input
            ref={box}
            type="checkbox"
            checked={ticked}
            disabled={blocked}
            aria-busy={asking || undefined}
            aria-describedby={`follow-rl-credit-help-${id}`}
            onChange={(event) => (event.target.checked ? void tick() : setTicked(false))}
            data-testid="follow-rl-credit-box"
            className="mt-0.5 size-4 shrink-0 rounded border-border"
          />
          <span className="min-w-0 text-sm font-medium">{t('label')}</span>
        </label>
        <p id={`follow-rl-credit-help-${id}`} className="pl-7 text-xs text-muted-foreground">
          {t('help')}
        </p>
      </TabCardForm>
      {blocked ? (
        <div className="space-y-2 pl-7">
          <div data-testid="follow-rl-credit-blocked" className="space-y-1 rounded-md border border-red-300 bg-red-50/60 px-3 py-2 text-xs text-red-900 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200">
            <p className="font-medium">{t('blockedTitle', { count: data.tables.length })}</p>
            <p>{t('blockedBody', { count: data.tables.length, tables: data.tables.map((x) => `“${x.name}”`).join(', ') })}</p>
            <p className="flex flex-wrap gap-x-3 gap-y-1">
              {data.tables.map((x) => (
                <Link key={x.lineageId} href={x.href} className="underline underline-offset-4">
                  {t('openTable', { table: x.name })}
                </Link>
              ))}
            </p>
          </div>
          <p className="text-xs text-muted-foreground">{t('blockedNote')}</p>
        </div>
      ) : (
        <p data-testid="follow-rl-credit-use" className="ml-7 flex flex-wrap gap-x-3 gap-y-1 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-foreground">
          <span>{t('usedBy', { used: data.inUse, total: data.companies })}</span>
          <Link href={data.configurationHref} className="text-primary underline underline-offset-4">
            {t('openConfiguration')}
          </Link>
        </p>
      )}
      {prompt?.kind === 'confirm' ? (
        <ConfirmDialog
          variant="default"
          title={t('confirmTitle')}
          description={t('confirmBody')}
          confirmLabel={t('label')}
          onConfirm={() => {
            setPrompt(null);
            setTicked(true);
          }}
          onCancel={() => setPrompt((p) => (p?.kind === 'confirm' ? null : p))}
          onCloseAutoFocus={backToTheBox}
        >
          <ul data-testid="follow-rl-credit-counts" className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-foreground">
            <li>{t.rich('countEligible', { count: prompt.counts.eligible, companies: prompt.counts.eligibleCompanies, b: strong })}</li>
            <li>{t.rich('countKeeping', { count: prompt.counts.keeping, b: strong })}</li>
            <li>{t.rich('countLeaving', { count: prompt.counts.leaving, b: strong })}</li>
            <li>{t.rich('countOtherDays', { count: prompt.counts.otherDays, b: strong })}</li>
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">{t('confirmConditions')}</p>
        </ConfirmDialog>
      ) : null}
      {prompt?.kind === 'refused' ? (
        <NoticeDialog
          title={t('refusedTitle')}
          description={prompt.reason}
          closeLabel={t('close')}
          onClose={() => setPrompt(null)}
          onCloseAutoFocus={backToTheBox}
        />
      ) : null}
    </section>
  );
}
