'use client';
/**
 * d5444f97 — THE PAY ITEMS ON THE PAYROLL IMPACT TAB, three cards of the tab's one Save:
 *
 *   · Unpaid Leave: the "Unpaid leave" box with the deduction pay item its deduction is shown under. Ticked, it needs
 *     one. Not ticked, the pay item is greyed out in its place, and stays as saved.
 *   · When an employee resigns, on Annual Leave only: Leave Encashment and Overtaken Leave. Once one of them is changed both
 *     are needed; a section never filled in holds nothing else on the tab back.
 *   · Negative balance: Negative Leave, optional, on a leave type that allows a negative balance. On any other it is greyed out
 *     in its place with the reason, and one saved before stays as it is.
 *
 * Every list is searched by name and code and offers only what the server accepts for that use
 * (core/leave-unpaid-pay-item.ts, which checks again). A saved pay item that was switched off since is named and marked, and
 * has to be replaced (or, where it is optional, cleared) when its card is next saved. Nothing is filled in for HR, and nothing here changes an amount.
 *
 * The page holds still: a message is drawn under its field, and its line stays until the tab is saved or discarded.
 */
import { useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

import { inputCls } from '@/components/ui';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { RequiredMark } from '@/components/ui/section-card';
import type { LeavePayItemChoice, LeavePayItemUse, LeaveTypePayItems, ResignationPayItem, SavedLeavePayItem } from '@/core/leave-unpaid-pay-item';
import { cn } from '@/lib/utils';
import { TabCardForm } from './tab-save';

const labelOf = (item: { code: string; name: string }) => `${item.name} (${item.code})`;

/** Why the pay item chosen may not be saved, as far as this page can tell; the server decides. */
const problemOf = (value: string, saved: SavedLeavePayItem | null): 'required' | 'inactive' | null =>
  value === '' ? 'required' : saved && !saved.active && value === saved.id ? 'inactive' : null;

function PayItemField({
  id,
  use,
  name,
  label,
  hint,
  choices,
  noChoices,
  saved,
  value,
  onChange,
  asked,
  disabled = false,
  optional = false,
  notNeeded = null,
}: {
  id: string;
  use: LeavePayItemUse;
  name: string;
  label: string;
  hint: string;
  choices: LeavePayItemChoice[];
  /** Said in place of the hint when Payroll has no pay item of this kind. */
  noChoices: string;
  saved: SavedLeavePayItem | null;
  value: string;
  onChange: (value: string) => void;
  /** Save asked for this field since it was last saved: its message shows while it holds, and its line stays. */
  asked: boolean;
  disabled?: boolean;
  /** It may be left empty: no asterisk, and an empty choice is no problem. */
  optional?: boolean;
  /** Why this leave type needs none. The field is greyed out and says so in place of the hint. */
  notNeeded?: ReactNode;
}) {
  const t = useTranslations('admin.leaveConfigTypes.payrollItems');
  const tChoice = useTranslations('common.choiceSelect');
  const options: ComboboxOption[] = choices.map((item) => ({ value: item.id, label: labelOf(item) }));
  if (saved && !choices.some((item) => item.id === saved.id)) {
    options.unshift({ value: saved.id, label: saved.active ? labelOf(saved) : t('inactiveOption', { item: labelOf(saved) }), disabled: true });
  }
  const greyed = disabled || notNeeded !== null;
  const problem = greyed || (optional && value === '') ? null : problemOf(value, saved);
  const switchedOff = notNeeded === null && saved !== null && !saved.active;
  const said = problem === 'inactive' || (asked && problem === 'required') ? problem : null;
  const message = said === 'inactive' && saved ? t('inactive', { item: labelOf(saved), use: t(`use.${use}`) }) : t('chooseFor', { use: t(`use.${use}`) });
  const refused = asked && said !== null;
  return (
    <div className="max-w-md" data-testid={`pay-item-${use}`}>
      <label htmlFor={id} className={cn('mb-1 block text-sm font-medium', greyed ? 'text-muted-foreground' : 'text-foreground')}>
        {label}
        {optional ? null : <RequiredMark />}
      </label>
      <Combobox
        id={id}
        name={name}
        controlled
        value={value}
        options={options}
        placeholder={notNeeded === null ? t('choose') : t('notNeeded')}
        searchPlaceholder={t('search')}
        noResultsLabel={tChoice('noResults')}
        legacySuffix=""
        disabled={greyed}
        // The scroll margin: reached with the Tab key, the field stops above the save bar that is drawn over the tab's end.
        className={cn(inputCls, 'w-full scroll-mb-36', greyed && 'opacity-60', refused && 'border-destructive')}
        onValueChange={onChange}
        aria-invalid={refused || undefined}
        aria-describedby={said ? `${id}-problem ${id}-hint` : `${id}-hint`}
      />
      {asked || switchedOff ? (
        <p
          id={`${id}-problem`}
          role={refused ? 'alert' : undefined}
          aria-hidden={said === null || undefined}
          className={cn('mt-1 text-xs', refused ? 'font-medium text-destructive' : 'text-amber-800 dark:text-amber-300', said === null && 'invisible')}
        >
          {message}
        </p>
      ) : null}
      <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
        {notNeeded ?? (choices.length === 0 ? noChoices : hint)}
      </p>
    </div>
  );
}

/** The "Unpaid leave" card. The box itself, with the Paid setting's marker, is the tab's own markup (`children`). */
export function UnpaidLeaveCard({
  payItems,
  unpaid: savedUnpaid,
  confirmFields,
  action,
  children,
}: {
  payItems: LeaveTypePayItems;
  unpaid: boolean;
  confirmFields: string[];
  action: (formData: FormData) => void | Promise<void>;
  children: (onUnpaid: (unpaid: boolean) => void) => ReactNode;
}) {
  const t = useTranslations('admin.leaveConfigTypes.payrollItems');
  const id = `${useId()}-unpaid`;
  const saved = payItems.saved.unpaid;
  const [unpaid, setUnpaid] = useState(savedUnpaid);
  const [chosen, setChosen] = useState(saved?.id ?? '');
  const [asked, setAsked] = useState(false);
  return (
    <TabCardForm
      kind="unpaidLeave"
      confirmFields={confirmFields}
      action={action}
      check={(changed) => {
        const problem = unpaid ? problemOf(chosen, saved) : null;
        // A leave type marked as unpaid without a pay item holds the tab. One switched off since waits for this card's
        // own next save.
        if (problem === null || (!changed && problem === 'inactive')) return null;
        setAsked(true);
        return id;
      }}
      className="space-y-3 rounded-lg bg-background p-3"
    >
      {children(setUnpaid)}
      <PayItemField
        id={id}
        use="unpaid"
        name="unpaidPayItemId"
        label={t('unpaidLabel')}
        hint={t('unpaidHint')}
        choices={payItems.deductions}
        noChoices={t('noDeductions')}
        saved={saved}
        value={chosen}
        onChange={setChosen}
        asked={asked}
        disabled={!unpaid}
      />
    </TabCardForm>
  );
}

/** "When an employee resigns": drawn on the leave type that is Annual Leave, and only there. */
export function ResignationPayItemsCard({
  payItems,
  action,
}: {
  payItems: LeaveTypePayItems;
  action: (formData: FormData) => void | Promise<void>;
}) {
  const t = useTranslations('admin.leaveConfigTypes.payrollItems');
  const id = useId();
  const fields: { use: ResignationPayItem; name: string; choices: LeavePayItemChoice[]; noChoices: string }[] = [
    { use: 'encashment', name: 'encashmentPayItemId', choices: payItems.earnings, noChoices: t('noEarnings') },
    { use: 'overtaken', name: 'overtakenPayItemId', choices: payItems.deductions, noChoices: t('noDeductions') },
  ];
  const [chosen, setChosen] = useState<Record<ResignationPayItem, string>>({
    encashment: payItems.saved.encashment?.id ?? '',
    overtaken: payItems.saved.overtaken?.id ?? '',
  });
  const [asked, setAsked] = useState<ReadonlySet<ResignationPayItem>>(new Set());
  return (
    <div data-testid="payroll-resignation-section" className="space-y-1.5">
      <h3 className="text-sm font-medium text-foreground">{t('resignTitle')}</h3>
      <p className="text-xs text-muted-foreground">{t('resignHelp')}</p>
      <TabCardForm
        kind="resignationPayItems"
        action={action}
        check={(changed) => {
          if (!changed) return null;
          const missing = fields.filter(({ use }) => problemOf(chosen[use], payItems.saved[use]) !== null).map(({ use }) => use);
          if (missing.length === 0) return null;
          setAsked((before) => new Set([...before, ...missing]));
          return `${id}-${missing[0]}`;
        }}
        className="space-y-4 rounded-lg bg-background p-3"
      >
        {fields.map(({ use, name, choices, noChoices }) => (
          <PayItemField
            key={use}
            id={`${id}-${use}`}
            use={use}
            name={name}
            label={t(`use.${use}`)}
            hint={t(`hint.${use}`)}
            choices={choices}
            noChoices={noChoices}
            saved={payItems.saved[use]}
            value={chosen[use]}
            onChange={(next) => setChosen((before) => ({ ...before, [use]: next }))}
            asked={asked.has(use)}
          />
        ))}
      </TabCardForm>
    </div>
  );
}

/** Why a leave type needs no pay item for a negative balance. `policyHref`: where HR allows one, when Leave Policy has that
 *  setting for this leave type. */
export type NegativeBalanceNotNeeded = { because: 'notAllowed' | 'noBalance'; policyHref: string | null };

/** "Negative balance": on every leave type, and greyed out with the reason where the balance cannot drop below zero. */
export function NegativeBalancePayItemCard({
  payItems,
  notNeeded,
  action,
}: {
  payItems: LeaveTypePayItems;
  notNeeded: NegativeBalanceNotNeeded | null;
  action: (formData: FormData) => void | Promise<void>;
}) {
  const t = useTranslations('admin.leaveConfigTypes.payrollItems');
  const id = `${useId()}-negative`;
  const saved = payItems.saved.negative;
  const [chosen, setChosen] = useState(saved?.id ?? '');
  return (
    <div data-testid="payroll-negative-section" className="space-y-1.5">
      <h3 className="text-sm font-medium text-foreground">{t('negativeTitle')}</h3>
      <TabCardForm kind="negativePayItem" action={action} className="rounded-lg bg-background p-3">
        <PayItemField
          id={id}
          use="negative"
          name="negativePayItemId"
          label={t('use.negative')}
          hint={t('hint.negative')}
          choices={payItems.deductions}
          noChoices={t('noDeductions')}
          saved={saved}
          value={chosen}
          onChange={setChosen}
          asked={false}
          optional
          notNeeded={
            notNeeded && (
              <>
                {t(notNeeded.because === 'noBalance' ? 'negativeNoBalance' : 'negativeNotAllowed')}
                {notNeeded.policyHref ? (
                  <>
                    {' '}
                    <Link href={notNeeded.policyHref} className="font-medium text-primary underline-offset-4 hover:underline">
                      {t('openLeavePolicy')}
                    </Link>
                  </>
                ) : null}
              </>
            )
          }
        />
      </TabCardForm>
    </div>
  );
}
