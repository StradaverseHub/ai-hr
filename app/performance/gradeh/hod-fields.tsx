'use client';
/** The HOD pickers and the split, shared by one person's card and the list's form. */
import { useTranslations } from 'next-intl';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';

const field = 'ui-field h-9 w-full rounded-md border border-input bg-card px-3 text-sm';
const SPLITS = [90, 80, 70, 60, 50, 40, 30, 20, 10];

export interface HodPicks { hod: string; second: string; split: string; clear: boolean }

export function HodFields({ value, onChange, options, hasSecond, clearLabel }: {
  value: HodPicks; onChange: (next: HodPicks) => void; options: ComboboxOption[]; hasSecond: boolean; clearLabel: string | null;
}) {
  const t = useTranslations('gradehHods');
  const picker = (name: string, label: string, chosen: string, set: (v: string) => void) => (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      <Combobox name={name} controlled value={chosen} onValueChange={set} options={options} searchValue={false}
        ariaLabel={label} placeholder={t('pick')} searchPlaceholder={t('search')} noResultsLabel={t('none')} legacySuffix="" />
    </label>
  );
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {picker('hodId', t('hod'), value.hod, (hod) => onChange({ ...value, hod }))}
        {picker('hod2Id', t('second'), value.second, (second) => onChange({ ...value, second, clear: false }))}
        <label className="block space-y-1 text-sm">
          <span className="font-medium">{t('split')}</span>
          <select name="split" className={field} value={value.split} disabled={value.clear || !(value.second || hasSecond)}
            onChange={(e) => onChange({ ...value, split: e.target.value })}>
            <option value="">{t('keepSecond')}</option>
            {SPLITS.map((n) => <option key={n} value={n}>{n} : {100 - n}</option>)}
          </select>
        </label>
      </div>
      {clearLabel && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="clearSecond" value="1" checked={value.clear}
            onChange={(e) => onChange({ ...value, clear: e.target.checked, second: '', split: '' })} />
          {clearLabel}
        </label>
      )}
    </div>
  );
}
