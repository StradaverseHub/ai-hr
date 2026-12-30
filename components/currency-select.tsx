'use client';

import { useTranslations } from 'next-intl';
import { ChoiceSelect } from './ui/choice-select';
import { legacyChoice } from './ui/choice-options';
import { CURRENCY_OPTIONS } from '@/lib/currencies';

/**
 * 297ae65a — the searchable salary Currency select (ISO 4217, lib/currencies.ts master). A thin wrapper
 * so the Basic Salary add + edit forms and the company default-currency picker all offer the identical
 * catalog with identical labels ("MYR – Malaysian Ringgit"). Form-compatible: the field posts a hidden
 * <input name={name}> carrying the selected ISO code; the services re-validate against the same master
 * server-side. Labels come from the shared `currencySelect` i18n namespace so the component works on any
 * screen; currency NAMES themselves are English-only master data (see lib/currencies.ts), like the country
 * master.
 *
 * 9d152a92 — a ChoiceSelect like every other Personnel dropdown. The catalog is far above the 5-choice
 * threshold, so it is the same searchable picker as before: the "Select currency" row first, a stored code
 * that left the master kept as a suffixed row under it, the same search copy.
 */
export function CurrencySelect({ name, value, onChange }: { name: string; value: string | null | undefined; onChange?: (value: string) => void }) {
  const t = useTranslations('currencySelect');
  return (
    <ChoiceSelect
      name={name}
      defaultValue={value ?? ''}
      onChange={onChange}
      blank={t('placeholder')}
      legacy={legacyChoice(value, CURRENCY_OPTIONS, (code) => `${code} ${t('legacySuffix')}`)}
      options={CURRENCY_OPTIONS}
      searchPlaceholder={t('searchPlaceholder')}
      noResultsLabel={t('noResults')}
    />
  );
}
