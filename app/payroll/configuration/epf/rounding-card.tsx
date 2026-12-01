import { Button, Card } from '@/components/ui';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { CompanyFilterSelect } from '@/components/company-filter-select';
import type { ActionNavigation } from '@/lib/action-navigation';
import type { CountryPack } from '@/localization/country-pack';

/** One company the administrator may set, with its saved method (NULL already read as Round by Table), exactly as
 *  the pack's reader returns it (ADR-0080: the screen names the contract, not the MY module). */
export type EpfRoundingCompany = Awaited<ReturnType<NonNullable<CountryPack['companyStatutory']['listEpfRounding']>>>[number];
type EpfRateRounding = EpfRoundingCompany['rounding'];

const ROUNDING_OPTIONS: readonly { value: EpfRateRounding; label: string; hint: string }[] = [
  { value: 'table', label: 'epfRoundingTable', hint: 'epfRoundingTableHint' },
  { value: 'next_ringgit', label: 'epfRoundingNextRinggit', hint: 'epfRoundingNextRinggitHint' },
];

/** Board e742b5d2 — one company's EPF Contribution Rounding Method: the company, the two methods, what they
 *  apply to, and Save. Server-rendered; the form keeps the frame (ActionNavigateForm). */
export function EpfRoundingCard({
  t,
  companies,
  selected,
  href,
  action,
}: {
  t: (key: string) => string;
  companies: EpfRoundingCompany[];
  selected: EpfRoundingCompany | undefined;
  /** The page address that shows one company's setting (built on the server). */
  href: (companyId: string) => string;
  /** The save: `setEpfRoundingAction` (app/payroll/configuration/actions.ts). */
  action: (formData: FormData) => Promise<ActionNavigation>;
}) {
  return (
    <Card className="p-4" data-testid="epf-rounding-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-sm font-semibold">{t('epfRoundingTitle')}</h2>
        {companies.length > 1 && selected && (
          <CompanyFilterSelect
            id="epf-rounding-company"
            label={t('epfRoundingCompany')}
            value={selected.companyId}
            options={companies.map((c) => ({ value: c.companyId, label: c.name, href: href(c.companyId) }))}
          />
        )}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t('epfRoundingIntro')}</p>
      {!selected ? (
        <p className="mt-3 text-sm text-muted-foreground">{t('epfRoundingNoCompany')}</p>
      ) : (
        <ActionNavigateForm action={action} className="mt-3 space-y-3" key={`${selected.companyId}:${selected.rounding}`}>
          <input type="hidden" name="companyId" value={selected.companyId} />
          {companies.length === 1 && (
            <p className="text-sm">
              <span className="text-muted-foreground">{t('epfRoundingCompany')}: </span>
              <span className="font-medium">{selected.name}</span>
            </p>
          )}
          <fieldset className="space-y-2" data-saved-method={selected.rounding}>
            <legend className="sr-only">{t('epfRoundingTitle')}</legend>
            {ROUNDING_OPTIONS.map((o) => (
              <label key={o.value} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-3 text-sm has-[:checked]:border-primary">
                <input
                  type="radio"
                  name="epfRateRounding"
                  value={o.value}
                  defaultChecked={selected.rounding === o.value}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-medium">{t(o.label)}</span>
                  <span className="block text-xs text-muted-foreground">{t(o.hint)}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="text-xs text-muted-foreground">{t('epfRoundingAppliesTo')}</p>
          <p className="text-xs text-muted-foreground">{t('epfRoundingNotAffected')}</p>
          <Button type="submit" size="sm">
            {t('epfRoundingSave')}
          </Button>
        </ActionNavigateForm>
      )}
    </Card>
  );
}
