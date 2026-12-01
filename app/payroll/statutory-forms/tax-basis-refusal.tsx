import { getTranslations } from 'next-intl/server';
import { Card, PageHeader, pageWideCls } from '@/components/ui';
import { PayrollTaxBasisError } from '@/lib/payroll-tax-basis';

/**
 * 2026-12-01 ADR (EA corrected income, totals-only originals) — A SAVED INCOME-TAX CORRECTION THAT CANNOT BE
 * READ IS A REASON, NOT A CRASH.
 *
 * The statutory readers refuse with `PayrollTaxBasisError` rather than print a tax figure they cannot stand
 * behind. A refusal tied to one employee is now that employee's (CP8D flags them and lists the rest). What
 * still reaches a screen is a refusal for the whole read — for example a malformed saved correction — and that
 * used to surface as the generic "This page could not be displayed" with nothing to act on. These two helpers
 * show its plain message instead. Any other error still throws to the error boundary.
 */
export async function readOrTaxBasisRefusal<T>(
  read: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; message: string }> {
  try {
    return { ok: true, value: await read() };
  } catch (error) {
    if (error instanceof PayrollTaxBasisError) return { ok: false, message: error.message };
    throw error;
  }
}

export async function TaxBasisRefusal({ message, backHref }: { message: string; backHref: string }) {
  const t = await getTranslations('payroll.statutoryForms');
  return (
    <div className={pageWideCls}>
      <PageHeader back={{ href: backHref, label: t('criteria_back') }} title={t('taxBasisRefusedTitle')} />
      <Card className="space-y-2 p-4">
        <p role="alert" className="text-sm font-medium text-destructive">
          {t('taxBasisRefusedLead')}
        </p>
        <p className="text-sm text-muted-foreground">{message}</p>
      </Card>
    </div>
  );
}
