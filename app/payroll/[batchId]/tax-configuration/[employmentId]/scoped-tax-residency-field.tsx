'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { inputCls } from '@/components/ui';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { CustomPcbValueField, useActiveTaxResidencyRows } from '@/components/tax-residency-field';

/**
 * ADR 0183 — the payroll tax set-up page's Income Tax Resident control: the same seven choices as the Active card,
 * with the custom number beside it. Holds its own selection so the number box follows the choice.
 *
 * 9d152a92 — seven choices, so under the 5-choice rule it opens with a search box; the rows (and their order)
 * are the Active card's, from one builder.
 */
export function ScopedTaxResidencyField(props: {
  none: boolean;
  defaultScheme: string;
  savedAmount: number | null;
  savedRate: number | null;
}) {
  const t = useTranslations('people.detail');
  const [scheme, setScheme] = useState(props.defaultScheme);
  const rows = useActiveTaxResidencyRows(props.none);
  return (
    <>
      {props.none && <input type="hidden" name="taxResidency" value="none" />}
      <label className="flex flex-col gap-2">
        {t('incomeTaxResident')}
        <ChoiceSelect id="income-tax-resident" name={props.none ? undefined : 'taxResidency'} value={props.none ? 'none' : scheme} onChange={setScheme} disabled={props.none} required={!props.none} className={inputCls} options={rows} />
      </label>
      {!props.none && <CustomPcbValueField scheme={scheme} savedAmount={props.savedAmount} savedRate={props.savedRate} />}
    </>
  );
}
