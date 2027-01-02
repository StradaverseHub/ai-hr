'use client';
/**
 * d5444f97 — THE PAY ITEMS ON LEAVE POLICY, each on the card of the setting it belongs to (three cards of the tab's one Save):
 *
 *   · Unpaid Leave: "Allow Unpaid Leave", with the deduction pay item payslips show those days under. It is needed while the box is
 *     ticked, and asked for when the card is saved. A leave type that has none yet says so and holds no other setting back.
 *   · Negative Balance: whether a balance may drop below zero, how far, and the Negative Leave pay item, which is optional.
 *   · When an employee resigns, on Annual Leave only: Leave Encashment and Overtaken Leave. Each is optional (2bea4d8e).
 *
 * What belongs to a choice that is off is not on the page (`DependentSettings`), posts nothing and stays as saved.
 *
 * Every list is searched by name and code and offers only what the server accepts for that use
 * (core/leave-unpaid-pay-item.ts, which checks again). A saved pay item that was switched off since is named and marked, and
 * has to be replaced (or, where it is optional, cleared) when its card is next saved. Nothing is filled in for HR, and nothing here changes an amount.
 *
 * The page holds still: a message is drawn under its field, and its line stays until the tab is saved or discarded.
 */
import { useEffect, useId, useState } from 'react';
import { useTranslations } from 'next-intl';

import { inputCls } from '@/components/ui';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { RequiredMark } from '@/components/ui/section-card';
import type { LeavePayItemChoice, LeavePayItemUse, LeaveTypePayItems, ResignationPayItem, SavedLeavePayItem } from '@/core/leave-unpaid-pay-item';
import { formatDayInput, normalizeDayFieldOnBlur } from '@/lib/day-format';
import { allowsUnpaidAfterEntitlementChange, leaveTypeAllowsUnpaid, leaveTypeUnpaidWithBalance, type LeaveEntitlementType } from '@/lib/leave-entitlement-type';
import { cn } from '@/lib/utils';
import { OfLeaveType, type LeaveTypeName } from './application-fields';
import { useUnpaidResult } from './entitlement-type';
import { DependentSettings, SettingField, TICK_CLS, TICK_ROW_CLS } from './dependent-settings';
import { useChosenEntitlementType } from './leave-type-choices';
import type { Action } from './leave-type-sub-forms';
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
  missing = false,
  optional = false,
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
  /** What is saved needs a pay item and has none: the field says so from the start. A reminder, not a refusal. */
  missing?: boolean;
  /** It may be left empty: no asterisk, and an empty choice is no problem. */
  optional?: boolean;
}) {
  const t = useTranslations('admin.leaveConfigTypes.payrollItems');
  const tChoice = useTranslations('common.choiceSelect');
  const options: ComboboxOption[] = choices.map((item) => ({ value: item.id, label: labelOf(item) }));
  if (saved && !choices.some((item) => item.id === saved.id)) {
    options.unshift({ value: saved.id, label: saved.active ? labelOf(saved) : t('inactiveOption', { item: labelOf(saved) }), disabled: true });
  }
  const problem = optional && value === '' ? null : problemOf(value, saved);
  const switchedOff = saved !== null && !saved.active;
  const said = problem === 'inactive' || ((asked || missing) && problem === 'required') ? problem : null;
  // 2bea4d8e — one that was switched off and is replaced or taken away leaves the room of its own sentence, as long and as bold as it
  // was: nothing below it moves.
  const ofInactive = said === 'inactive' || (said === null && switchedOff);
  const message = ofInactive && saved ? t('inactive', { item: labelOf(saved), use: t(`use.${use}`) }) : t('chooseFor', { use: t(`use.${use}`) });
  const refused = asked && said !== null;
  return (
    <div className="min-w-0" data-testid={`pay-item-${use}`}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-foreground">
        {label}
        {optional ? null : <RequiredMark />}
      </label>
      <Combobox
        id={id}
        name={name}
        controlled
        value={value}
        options={options}
        placeholder={t('choose')}
        searchPlaceholder={t('search')}
        noResultsLabel={tChoice('noResults')}
        legacySuffix=""
        className={cn(inputCls, 'w-full', refused && 'border-destructive')}
        onValueChange={onChange}
        aria-invalid={refused || undefined}
        aria-describedby={said ? `${id}-problem ${id}-hint` : `${id}-hint`}
      />
      {asked || missing || switchedOff ? (
        <p
          id={`${id}-problem`}
          role={refused ? 'alert' : undefined}
          aria-hidden={said === null || undefined}
          className={cn('mt-1 text-xs', asked && 'font-medium', refused ? 'text-destructive' : 'text-amber-800 dark:text-amber-300', said === null && 'invisible')}
        >
          {message}
        </p>
      ) : null}
      <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">
        {choices.length === 0 ? noChoices : hint}
      </p>
    </div>
  );
}

/** The box is for the type chosen on Basic Information: a change of that alone is no change of this card. */
const FOLLOWS_THE_TYPE = ['allowUnpaidUnder'];

/** The titles of the two sections whose settings show only when needed: the name of those settings. */
export const UNPAID_TITLE_ID = 'leave-policy-unpaid-title';
export const NEGATIVE_TITLE_ID = 'leave-policy-negative-title';

/**
 * Unpaid Leave: ONE BOX, "Allow Unpaid Leave" (owner, 31 December 2026), and under it the pay item while a day may be unpaid.
 *
 *   · Balance-Based: ticked, the days above the balance are unpaid.
 *   · No Balance: ticked, every day is unpaid; not ticked, every day is paid. Changing it changes what payroll deducts, so the
 *     tab's Save says the result and asks first.
 *   · `everyDayUnpaid`: an older leave type that keeps a balance and is unpaid all the same (owner decision D3). It stays so: one
 *     line says it, the pay item is there, and the box decides only whether an application may go above the balance.
 *
 * `allowUnpaidUnder` is the marker and the Entitlement Type this page was drawn for, because the box means something else for each:
 * the service refuses a page that is out of date (core/admin.ts). The lines under the box are there from the start and do not
 * change with it, so nothing beside it moves.
 *
 * 10581fd1 — THE TYPE IS THE ONE CHOSEN ON BASIC INFORMATION, also before it is saved: the line under the box and
 * `allowUnpaidUnder` speak for it, and the box, until HR touches it, stands as a change of the type leaves it. When the type is
 * changed too, its card asks the one question about paid and unpaid days, with this box as it stands (`unpaidBox`).
 */
export function UnpaidLeaveCard({
  leaveType,
  payItems,
  stored,
  action,
}: {
  leaveType: LeaveTypeName;
  payItems: LeaveTypePayItems;
  /** As saved: `paid`, Allow Unpaid Leave and the Entitlement Type, which are read together (lib/leave-entitlement-type.ts). */
  stored: { paid: boolean; allowUnpaidLeave: boolean; entitlementType: LeaveEntitlementType };
  action: Action;
}) {
  const t = useTranslations('admin.leaveConfigTypes.payrollItems');
  const tLeave = useTranslations('admin.leave');
  const result = useUnpaidResult(leaveType.name);
  const id = useId();
  const field = `${id}-pay-item`;
  const saved = payItems.saved.unpaid;
  const choices = useChosenEntitlementType();
  // Without the screen around it (a test of this card alone) the type is the saved one.
  const under = choices.stored === stored.entitlementType ? choices.chosen : stored.entitlementType;
  const typeChanges = under !== stored.entitlementType;
  const everyDayUnpaid = !typeChanges && leaveTypeUnpaidWithBalance(stored);
  const savedTicked = typeChanges ? allowsUnpaidAfterEntitlementChange(stored) : leaveTypeAllowsUnpaid(stored);
  /** What HR set the box to; null while it stands as it is saved. */
  const [set, setTicked] = useState<boolean | null>(null);
  const ticked = set ?? savedTicked;
  const [chosen, setChosen] = useState(saved?.id ?? '');
  const [asked, setAsked] = useState(false);
  const needed = ticked || everyDayUnpaid;
  const { unpaidBox } = choices;
  useEffect(() => {
    unpaidBox.current = { ticked, changed: ticked !== savedTicked };
    return () => {
      unpaidBox.current = null;
    };
  }, [unpaidBox, ticked, savedTicked]);
  return (
    <TabCardForm
      kind="unpaidLeave"
      action={action}
      follows={FOLLOWS_THE_TYPE}
      ask={async () =>
        under === 'none' && !typeChanges && ticked !== savedTicked
          ? { title: tLeave('saveConfirmTitle'), description: `${result(under, ticked)} ${t('unpaidSentStay')}`, confirmLabel: tLeave('saveConfirmConfirm') }
          : null
      }
      check={(changed) => {
        // Only a change here asks for the pay item. What was saved without one holds nothing else on the tab back.
        if (!changed || !needed || problemOf(chosen, saved) === null) return null;
        setAsked(true);
        return field;
      }}
      className="space-y-3 rounded-lg"
    >
      <OfLeaveType leaveType={leaveType} />
      <input type="hidden" name="allowUnpaidUnder" value={under} />
      <input type="hidden" name="allowUnpaid" value={ticked ? 'yes' : 'no'} />
      <div className="space-y-1.5">
        <label className={TICK_ROW_CLS}>
          <input
            type="checkbox"
            checked={ticked}
            aria-describedby={`${id}-help`}
            aria-controls={`${id}-settings`}
            onChange={(event) => setTicked(event.target.checked === savedTicked ? null : event.target.checked)}
            className={TICK_CLS}
          />
          {t('unpaidAllowLabel')}
        </label>
        <p id={`${id}-help`} data-testid="unpaid-help" className="text-xs text-muted-foreground">
          {t(everyDayUnpaid ? 'unpaidHelp.older' : `unpaidHelp.${under}`)}
        </p>
      </div>
      <DependentSettings id={`${id}-settings`} shown={needed} labelledBy={UNPAID_TITLE_ID}>
        <PayItemField
          id={field}
          use="unpaid"
          name="unpaidPayItemId"
          label={t('payItemLabel')}
          hint={t('unpaidHint')}
          choices={payItems.deductions}
          noChoices={t('noDeductions')}
          saved={saved}
          value={chosen}
          onChange={setChosen}
          asked={asked}
          missing={saved === null && (savedTicked || everyDayUnpaid)}
        />
      </DependentSettings>
    </TabCardForm>
  );
}

/**
 * Negative Balance (`negativeBalance=1`): whether an employee may apply beyond the balance, the furthest it may drop, and the
 * pay item for it. While it is not allowed neither is on the page, and the blank posted for the maximum clears it: a floor with no
 * permission to go negative is refused by the database. The pay item is not posted then and stays as saved.
 */
export function NegativeBalanceCard({
  leaveType,
  payItems,
  allowed: savedAllowed,
  maximum,
  action,
}: {
  leaveType: LeaveTypeName;
  payItems: LeaveTypePayItems;
  allowed: boolean;
  /** Positive: 2.5 means the balance may not pass -2.5. Null: no limit. */
  maximum: number | null;
  action: Action;
}) {
  const t = useTranslations('admin.leaveConfigTypes.payrollItems');
  const tLeave = useTranslations('admin.leave');
  const id = useId();
  const field = `${id}-pay-item`;
  const saved = payItems.saved.negative;
  const [allowed, setAllowed] = useState(savedAllowed);
  const [chosen, setChosen] = useState(saved?.id ?? '');
  const [asked, setAsked] = useState(false);
  return (
    <TabCardForm
      kind="negativeBalance"
      needsBalance={tLeave('negativeBalanceSectionTitle')}
      action={action}
      check={(changed) => {
        if (!changed || !allowed || chosen === '' || problemOf(chosen, saved) === null) return null;
        setAsked(true);
        return field;
      }}
      className="space-y-3 rounded-lg"
    >
      <OfLeaveType leaveType={leaveType} />
      {/* marker: tells the action to touch the allow_negative_balance column (tri-state guard) */}
      <input type="hidden" name="negativeBalance" value="1" />
      {/* The action reads yes or no from this field; an unticked box alone would post nothing. */}
      <input type="hidden" name="allowNegativeBalanceValue" value={allowed ? 'yes' : 'no'} />
      {allowed ? null : <input type="hidden" name="maxNegativeBalance" value="" />}
      <label className={TICK_ROW_CLS}>
        <input
          type="checkbox"
          checked={allowed}
          aria-controls={`${id}-settings`}
          onChange={(event) => setAllowed(event.target.checked)}
          className={TICK_CLS}
        />
        {tLeave('negativeBalanceHelp')}
      </label>
      <DependentSettings id={`${id}-settings`} shown={allowed} labelledBy={NEGATIVE_TITLE_ID}>
        <div>
          <SettingField id={`${id}-maximum`} label={tLeave('maxNegativeBalanceLabel')}>
            <input
              id={`${id}-maximum`}
              name="maxNegativeBalance"
              type="number"
              min="0.5"
              step="0.5"
              // Required: allowed with no figure would mean "may go arbitrarily far below zero", which nobody should be able to
              // set by leaving a box empty.
              required
              defaultValue={formatDayInput(maximum)}
              onBlur={normalizeDayFieldOnBlur}
              aria-describedby={`${id}-maximum-hint`}
              className={cn(inputCls, 'w-full')}
            />
          </SettingField>
          <p id={`${id}-maximum-hint`} className="mt-1 text-xs text-muted-foreground">{tLeave('maxNegativeBalanceHelp')}</p>
        </div>
        <PayItemField
          id={field}
          use="negative"
          name="negativePayItemId"
          label={t('payItemLabel')}
          hint={t('hint.negative')}
          choices={payItems.deductions}
          noChoices={t('noDeductions')}
          saved={saved}
          value={chosen}
          onChange={setChosen}
          asked={asked}
          optional
        />
      </DependentSettings>
    </TabCardForm>
  );
}

/** "When an employee resigns": drawn on the leave type that is Annual Leave, and only there. */
export function ResignationPayItemsCard({ payItems, action }: { payItems: LeaveTypePayItems; action: Action }) {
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
    <TabCardForm
      kind="resignationPayItems"
      action={action}
      check={(changed) => {
        if (!changed) return null;
        // Neither has to be chosen. One that was switched off since is replaced or taken away.
        const refused = fields.filter(({ use }) => chosen[use] !== '' && problemOf(chosen[use], payItems.saved[use]) !== null).map(({ use }) => use);
        if (refused.length === 0) return null;
        setAsked((before) => new Set([...before, ...refused]));
        return refused.map((use) => `${id}-${use}`);
      }}
      className="grid items-start gap-x-8 gap-y-4 rounded-lg lg:grid-cols-2"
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
          optional
        />
      ))}
    </TabCardForm>
  );
}
