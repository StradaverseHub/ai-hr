'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { inputCls } from './ui';
import { useTemplateForm } from './personnel-field';
import { PERSONNEL_PAY_MODES,PERSONNEL_PAYMENT_TERMS } from '@/lib/personnel-choice-vocabulary';
import { personnelControl,personnelInput,personnelFormLabel,personnelFormChoices } from '@/lib/personnel-form-contract';

/** Client-safe mirrors of the service unions (core/comp.ts PAY_MODES / PAYROLL_FREQUENCIES) — no DB import
 *  from a 'use client' module. The service re-validates, so a drift fails loudly server-side. */
export const PAY_MODE_OPTIONS = PERSONNEL_PAY_MODES;
export const PAYMENT_TERM_OPTIONS = PERSONNEL_PAYMENT_TERMS;
export type PayModeOption = (typeof PAY_MODE_OPTIONS)[number];
export type PaymentTermOption = (typeof PAYMENT_TERM_OPTIONS)[number];

/**
 * ADR-0078 (642ecc55) — the employee-specific salary-structure fields (Pay Mode, Payment Term and a
 * conditional Rate box). The Rate field shows only when the selected pay mode is not monthly, labelled
 * per day / per hour, and is required for daily/hourly (the service enforces the same rule).
 *
 * 35b7af0a GROUP 2 — the Create New Employee wizard now renders this too, instead of its own three
 * fields. It had drifted in wording (its Payment Term said "Fortnightly" where every other screen says
 * "Bi-Weekly") and, more usefully, it had never had the conditional rule at all: it showed a bare "Rate
 * amount" box on every hire, including monthly ones where a rate means nothing.
 *
 * THE MODE PROP EXISTS BECAUSE THE CALLERS COLLECT INPUT DIFFERENTLY, not for decoration. The two
 * Personnel surfaces are server-rendered `<form action={serverAction}>` blocks whose values are read out
 * of FormData, so their inputs must carry `name` and stay uncontrolled. The wizard never submits a form
 * — it holds a draft object in React state — so its inputs must be controlled. `mode` is OPTIONAL and
 * defaults to the form behaviour, so the two existing call sites are unchanged, down to the markup.
 */
/**
 * r374 (item 7dbaf677) — MARK PAY MODE AND PAYMENT TERM AS REQUIRED, ON SCREEN ONLY.
 *
 * The reporter asked for both to be mandatory when there is no basic salary amount. They cannot be made
 * mandatory by PRESENCE — both are `<select>`s that always carry a value, and the Create New Employee
 * Payroll tab displays "Monthly" for a draft that stores neither (CLAUDE.md §8: a field that is always
 * submitted cannot be read by presence). What the requirement actually asks for, and all it can mean
 * here, is that HR is TOLD they are part of the answer. So this is a red asterisk and nothing else: no
 * validation changes with it.
 *
 * DEFAULTS TO FALSE, so the two Personnel callers are rendered exactly as before, down to the markup.
 */
type RequiredMarkProps = {
  /** Render a red asterisk beside Pay Mode and Payment Term. Presentation only. */
  markRequired?: boolean;
  /** Localised "required", for the asterisk's accessible name. Only read when `markRequired`. */
  requiredAriaLabel?: string;
};

export type PayStructureFieldsProps = RequiredMarkProps &
  (
    | {
        mode?: 'form';
        defaultPayMode: PayModeOption;
        defaultPaymentTerm: string;
        defaultRateAmount: string | null;
        disabled?: boolean;
      }
    | {
        mode: 'controlled';
        payMode: PayModeOption;
        paymentTerm: string;
        rateAmount: string;
        /** Board 85115f2d, read only on a Hiring Default Template: what is stored, so an unset choice shows "Not set". */
        stored?: { payMode?: string; paymentTerm?: string };
        /** Called with the whole patch, so a caller can clear the rate in the SAME state update that
         *  switches the mode to monthly — see the wizard's note on why that matters there and not here. */
        onChange: (patch: { payMode?: PayModeOption; paymentTerm?: string; rateAmount?: string }) => void;
        disabled?: boolean;
      }
  );

export function PayStructureFields(props: PayStructureFieldsProps) {
  const t = useTranslations('people.detail');
  const controlled = props.mode === 'controlled';
  const mode=controlled?'draft':'edit';
  const label=(id:string)=>personnelFormLabel(id,(key,fallback)=>key.startsWith('people.detail.')?t(key.slice(14)):fallback);
  // The hook runs unconditionally (rules of hooks); in controlled mode its value is simply never read —
  // the parent owns the pay mode there, because the conditional Rate box has to react to it and so does
  // the draft the parent is holding.
  const [localPayMode, setLocalPayMode] = useState<PayModeOption>(
    props.mode === 'controlled' ? props.payMode : props.defaultPayMode,
  );
  const payMode = props.mode === 'controlled' ? props.payMode : localPayMode;
  const rateRequired = payMode === 'daily' || payMode === 'hourly';
  const paymentTerm = props.mode === 'controlled' ? props.paymentTerm : props.defaultPaymentTerm;
  const safePaymentTerm = PAYMENT_TERM_OPTIONS.includes(paymentTerm as PaymentTermOption)
    ? paymentTerm
    : 'monthly';
  /** r374 — the same asterisk `components/ui.tsx` `Field` draws, for the two labels this component owns
   *  itself. Presentation only; nothing here validates. */
  const template = !!useTemplateForm();
  const unset = (value: string | undefined) => template && !(value ?? '').trim();
  const stored = props.mode === 'controlled' ? props.stored : undefined;
  const star = template ? null : props.markRequired ? (
    <span className="ml-0.5 text-destructive" aria-label={props.requiredAriaLabel}>
      *
    </span>
  ) : null;

  return (
    <>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {label('payroll.basic_salary_and_salary_history.paymode')}
          {star}
        </span>
        <select
          {...personnelControl('payroll.basic_salary_and_salary_history.paymode',mode)}
          value={unset(stored?.payMode) ? '' : payMode}
          onChange={(e) => {
            const next = e.target.value as PayModeOption;
            if (props.mode === 'controlled') props.onChange({ payMode: next });
            else setLocalPayMode(next);
          }}
          disabled={props.disabled}
          className={inputCls}

        >
          {template && <option value="">{t('optionNotSet')}</option>}
          {personnelFormChoices('payroll.basic_salary_and_salary_history.paymode').map(({value:m,labelKey}) => (
            <option key={m} value={m}>
              {t(labelKey.slice(14))}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {label('payroll.basic_salary_and_salary_history.paymentterm')}
          {star}
        </span>
        <select
          {...personnelControl('payroll.basic_salary_and_salary_history.paymentterm',mode)}
          disabled={props.disabled}
          className={inputCls}
          {...(props.mode === 'controlled'
            ? { value: unset(stored?.paymentTerm) ? '' : safePaymentTerm, onChange: (e) => props.onChange({ paymentTerm: e.target.value }) }
            : { defaultValue: safePaymentTerm })}
        >
          {template && <option value="">{t('optionNotSet')}</option>}
          {personnelFormChoices('payroll.basic_salary_and_salary_history.paymentterm').map(({value:f,labelKey}) => (
            <option key={f} value={f}>
              {t(labelKey.slice(14))}
            </option>
          ))}
        </select>
      </label>
      {payMode !== 'monthly' && (
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">
            {label('payroll.basic_salary_and_salary_history.rateamount')}
            {payMode === 'daily' && <> ({t('rateUnitDaily')})</>}
            {payMode === 'hourly' && <> ({t('rateUnitHourly')})</>}
          </span>
          <input
            {...personnelInput('payroll.basic_salary_and_salary_history.rateamount',mode,{payRate:rateRequired})}
            disabled={props.disabled}
            className={inputCls}
            {...(props.mode === 'controlled'
              ? { value: props.rateAmount, onChange: (e) => props.onChange({ rateAmount: e.target.value }) }
              : { defaultValue: props.defaultRateAmount ?? '' })}
          />
        </label>
      )}
    </>
  );
}
