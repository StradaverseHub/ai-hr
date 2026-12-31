'use client';

/**
 * 1472380d: THE LAST STEP BEFORE AN ENTITLEMENT TABLE IS CREATED (./create-table.tsx). It shows once, in one place, everything the
 * creation will write: the table with its tiers, who is in it, who follows which table and what the other tables lose, its Carry
 * Forward and Maximum Balance, and what HR has to know before the first day. This is the only confirmation of the whole page: the
 * overlap panel asks no second one.
 *
 * The figures are the server's answer to the draft (`NewTableCheck`), and Create is off until they are the figures of the draft on
 * screen. A refusal is said here, with the same button to try again, or on the page when its figures are out of date.
 *
 * IT HOLDS STILL: the one line that changes while the panel is open is in the footer and has its height from the start; what waits
 * for the figures keeps its room.
 */
import type { ReactNode } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { serviceDurationMessage } from '@/app/admin/leave/entitlements/templates/entitlement-tier-display';
import { selectionBtn, selectionPrimaryBtn } from '@/components/employee-selection-drawer';
import { toStoredBands, type EditableBand } from '@/components/leave/entitlement-bands-editor';
import { Drawer } from '@/components/ui/drawer';
import { SameSpace } from '@/components/ui/same-space';
import { formatDmy } from '@/lib/date-display';
import { NEW_TABLE_ID, type NewTableCheck } from '@/lib/entitlement-table-draft';
import { cn } from '@/lib/utils';

const bold = (chunks: ReactNode) => <b className="font-semibold">{chunks}</b>;

export type CreateReviewProps = {
  name: string;
  leaveTypeName: string;
  validFrom: string;
  tiers: readonly EditableBand[];
  /** Who is chosen, in words; null when HR chose nobody. */
  employees: ReactNode | null;
  /** Carry Forward and Maximum Balance in one line. */
  carry: string;
  /** Null until the first answer. */
  check: NewTableCheck | null;
  /** How many employees follow which table, by HR's choices. */
  follow: readonly { lineageId: string; name: string; employees: number }[];
  /** `check` is the answer to the draft on screen. */
  current: boolean;
  readError: string | null;
  /** Why the table cannot be created any more, when something changed while the review was open. */
  off: string | null;
  /** What a table without employees does on this leave type, when it reaches nobody. */
  reach: string | null;
  refusal: { busy: boolean; text: string } | null;
  creating: boolean;
  onRetry: () => void;
  onBack: () => void;
  onCreate: () => void;
};

export function CreateReview({ name, leaveTypeName, validFrom, tiers, employees, carry, check, follow, current, readError, off, reach, refusal, creating, onRetry, onBack, onCreate }: CreateReviewProps) {
  const t = useTranslations('admin.entitlementSelection.create');
  const tOverlap = useTranslations('admin.entitlementSelection.overlap');
  const tPanel = useTranslations('admin.entitlementSelection');
  const tTable = useTranslations('admin.entitlementTemplates');
  const format = useFormatter();
  const bands = toStoredBands([...tiers]);
  const chosen = employees !== null;
  const has = (column: 'carryForwardDays' | 'maxBalanceDays') => bands.some((b) => b[column] !== undefined);
  const columns = [
    { key: 'days', heading: tTable('entitledDays') },
    ...(has('carryForwardDays') ? [{ key: 'carryForwardDays', heading: tTable('bandCarry') }] : []),
    ...(has('maxBalanceDays') ? [{ key: 'maxBalanceDays', heading: tTable('bandMaxBalance') }] : []),
  ];
  return (
    <Drawer
      open
      onOpenChange={(open) => (open || creating ? null : onBack())}
      title={t('review.title')}
      description={leaveTypeName}
      className="lg:w-[44rem]"
      footer={
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div
            aria-live="polite"
            data-testid="entitlement-create-review-message"
            className={cn('min-h-25 min-w-0 text-sm leading-5 [overflow-wrap:anywhere] sm:min-h-20 sm:flex-1', refusal?.busy ? 'text-amber-900 dark:text-amber-200' : refusal || readError || off ? 'text-destructive' : 'text-muted-foreground')}
          >
            {readError ? (
              <>
                {readError}{' '}
                <button type="button" className="font-medium underline underline-offset-2" onClick={onRetry}>
                  {tPanel('panel.tryAgain')}
                </button>
              </>
            ) : (
              <>
                {refusal?.text} {current ? off : tPanel('panel.off.checking')}
              </>
            )}
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <button type="button" className={selectionBtn} onClick={onBack} disabled={creating} data-testid="entitlement-create-back">
              {tOverlap('confirm.back')}
            </button>
            {/* A double click on Review and Create must not answer the review it opened. */}
            <button type="button" className={selectionPrimaryBtn} onClick={(e) => (e.detail > 1 ? undefined : onCreate())} disabled={!current || off !== null || creating} data-testid="entitlement-create-confirm">
              <SameSpace
                center
                show={creating ? 'creating' : 'create'}
                options={[
                  { key: 'create', text: t('review.create') },
                  { key: 'creating', text: t('review.creating') },
                ]}
              />
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5 text-sm [overflow-wrap:anywhere]" inert={creating} data-testid="entitlement-create-review-step">
        <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
          <Fact label={t('name')}>{name}</Fact>
          <Fact label={t('from')}>{formatDmy(validFrom)}</Fact>
        </dl>

        <Part title={t('tiers')}>
          <Table>
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-2 font-medium">{t('review.colService')}</th>
                {columns.map((c) => (
                  <th key={c.key} className="p-2 text-right font-medium">
                    {c.heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {bands.map((b, i) => {
                const { key, values } = serviceDurationMessage({ fromYears: b.fromYears ?? 0, toYears: b.toYears });
                return (
                  <tr key={i} className="border-t border-border/50">
                    <td className="p-2">{tTable(key, values)}</td>
                    {columns.map((c) => (
                      <td key={c.key} className="p-2 text-right font-semibold tabular-nums">
                        {b[c.key] == null ? '–' : format.number(b[c.key]!)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <p className="text-muted-foreground">
            {t('carry')}: {carry}
          </p>
        </Part>

        <Part title={t('employees')}>
          {chosen ? <p>{employees}</p> : null}
          <div className="min-h-5" data-testid="entitlement-create-review-count">
            {chosen ? check ? <p>{t.rich('review.inTable', { count: check.employees, b: bold })}</p> : null : <p>{t('review.nobody')}</p>}
          </div>
          {follow.length ? (
            <ul className="list-disc space-y-1 pl-5">
              {follow.map((x) => (
                <li key={x.lineageId}>{x.lineageId === NEW_TABLE_ID ? t('settledHere', { count: x.employees }) : t('settledOther', { count: x.employees, table: x.name })}</li>
              ))}
            </ul>
          ) : null}
          {check?.byEarlierGrade ? <p>{t('review.byEarlierGrade', { count: check.byEarlierGrade })}</p> : null}
          {check?.leaving.length ? (
            <Table>
              <thead className="bg-muted text-left text-xs text-muted-foreground [overflow-wrap:normal]">
                <tr>
                  <th className="w-[36%] p-2 font-medium sm:w-1/2">{t('review.colOther')}</th>
                  <th className="p-2 text-right font-medium">{tOverlap('confirm.colNow')}</th>
                  <th className="p-2 text-right font-medium">{tOverlap('confirm.colAfter')}</th>
                </tr>
              </thead>
              <tbody>
                {check.leaving.map((x) => (
                  <tr key={x.lineageId} className="border-t border-border/50 align-top">
                    <td className="p-2">{x.name}</td>
                    <td className="p-2 text-right tabular-nums">{format.number(x.before)}</td>
                    <td className="p-2 text-right font-semibold tabular-nums">{format.number(x.after)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : null}
        </Part>

        {reach || check?.losing ? (
          <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100" data-testid="entitlement-create-review-warning">
            {reach ? <p>{reach}</p> : null}
            {check?.losing ? <p>{t('losing', { count: check.losing })}</p> : null}
          </div>
        ) : null}
        <p className="text-muted-foreground">
          {check?.startsLater ? `${t('review.later', { date: formatDmy(check.asOf) })}${chosen ? ` ${tOverlap('notByItself')}` : ''}` : check ? t('review.balances') : null}
        </p>
      </div>
    </Drawer>
  );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="min-w-0">
    <dt className="text-xs text-muted-foreground">{label}</dt>
    <dd className="font-semibold">{children}</dd>
  </div>
);

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-2">
    <h3 className="font-semibold">{title}</h3>
    {children}
  </section>
);

const Table = ({ children }: { children: ReactNode }) => (
  <div className="overflow-hidden rounded-md border border-border">
    <table className="w-full table-fixed text-sm" data-wrap-headings="">
      {children}
    </table>
  </div>
);
