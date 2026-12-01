import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { createTranslator } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';
import { EaEmployeePicker, type EaPickerStrings } from '../app/payroll/statutory-forms/ea/employee-picker';
import { typedCatalogues } from './helpers/message-catalogues';

/**
 * 2026-12-01 ADR (EA corrected income, totals-only originals) — an employee whose saved income-tax correction
 * cannot be applied stays on the EA list with the reason, and cannot be ticked or swept in by "Select all", so
 * the operator can still produce everyone else's forms.
 */
const catalogs = typedCatalogues({ en, ms, ta, th, vi, zh });
function strings(locale: keyof typeof catalogs): EaPickerStrings {
  const t = createTranslator({ locale, messages: catalogs[locale], namespace: 'payroll.statutoryForms' });
  return { searchName: t('eaSearchName'), searchNamePlaceholder: t('eaSearchNamePlaceholder'), searchCode: t('eaSearchCode'), searchCodePlaceholder: t('eaSearchCodePlaceholder'), selectAll: t('eaSelectAll'), clear: t('eaClear'), selectedTemplate: t('eaSelectedCount', { count: '{count}' }), generate: t('eaGenerate'), preview: t('eaPreview'), unavailable: t('eaTaxBasisUnavailable'), colSelect: t('eaColSelect'), colCode: t('eaColCode'), colName: t('colEmployee'), colDepartment: t('eaColDepartment'), colStatus: t('colStatus'), noMatch: t('eaNoMatch'), tooMany: t('eaTooMany', { max: 200 }) };
}
const reason = 'A corrected taxable Pay Item needs a supported EA income mapping.';
const rows = [
  { employmentId: 'synthetic-ready', name: 'Synthetic ready', code: 'EMP-1', department: 'Synthetic', status: 'active', statusLabel: 'Active' },
  { employmentId: 'synthetic-held', name: 'Synthetic held', code: 'EMP-2', department: 'Synthetic', status: 'active', statusLabel: 'Active', unavailable: reason },
];
const hidden = [{ name: 'companyId', value: 'company-a' }, { name: 'year', value: '2026' }, { name: 'lang', value: 'en' }];

describe('EA picker · an employee whose correction cannot be applied', () => {
  for (const locale of Object.keys(catalogs) as (keyof typeof catalogs)[]) {
    it(`${locale}: shows the reason, disables that tick box, and Select all takes only the others`, () => {
      const s = strings(locale);
      expect(s.unavailable).toBeTruthy();
      const { container } = render(
        <EaEmployeePicker rows={rows} strings={s} hidden={hidden} action="/payroll/statutory-forms/ea/download" />,
      );
      const held = screen.getByRole('checkbox', { name: 'Synthetic held' });
      const ready = screen.getByRole('checkbox', { name: 'Synthetic ready' });
      expect(held).toBeDisabled();
      expect(ready).not.toBeDisabled();
      expect(container.textContent).toContain(`${s.unavailable} ${reason}`);
      fireEvent.click(screen.getByRole('button', { name: s.selectAll }));
      const ids = new FormData(container.querySelector('form')!).getAll('id');
      expect(ids).toEqual(['synthetic-ready']);
      expect(container.textContent).not.toMatch(/MISSING_MESSAGE/);
    });
  }
  it('a returning selection never re-ticks the unavailable person', () => {
    const { container } = render(
      <EaEmployeePicker rows={rows} strings={strings('en')} hidden={hidden} action="/payroll/statutory-forms/ea/download"
        initialSelected={['synthetic-held', 'synthetic-ready']} />,
    );
    expect(new FormData(container.querySelector('form')!).getAll('id')).toEqual(['synthetic-ready']);
  });
});
