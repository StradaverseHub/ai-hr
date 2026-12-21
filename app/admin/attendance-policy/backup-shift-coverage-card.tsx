import { getTranslations } from 'next-intl/server';
import type { SessionContext } from '@/db/client';
import { employmentsWithoutBackupShift } from '@/core/roster';
import { Card } from '@/components/ui';

/** How many uncovered employees are named before the list collapses into "+N". Unchanged from b8aa3466. */
const UNCOVERED_SHOWN = 10;

/** Backup shift coverage (b8aa3466), read-only, on Company Policy Settings since board a7d320fa: the setting these
 * employees' unrostered days fall back to. Amber while anyone is still calculated from the company schedule; neutral,
 * and explicit about what that schedule is still for, once nobody is. Scope: the companies the page shows. */
export async function BackupShiftCoverageCard({ s, companyIds }: { s: SessionContext; companyIds: string[] }) {
  const t = await getTranslations('admin.attendancePolicy');
  const uncovered = await employmentsWithoutBackupShift(s, { companyIds });
  const names = uncovered
    .slice(0, UNCOVERED_SHOWN)
    .map((u) => (u.employeeCode ? `${u.employeeCode} ${u.name}` : u.name))
    .join(', ');
  return (
    <Card id="backup-shift-coverage" className="scroll-mt-6 p-4">
      <h2 className="text-sm font-semibold text-foreground">{t('coverageTitle')}</h2>
      {uncovered.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">{t('coverageAllCovered')}</p>
      ) : (
        <div className="mt-2 rounded-lg border border-amber-300/60 bg-amber-50/60 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <p>{t('coverageGap', { count: uncovered.length })}</p>
          <p className="mt-1">
            {t('coverageGapNames', { names: uncovered.length > UNCOVERED_SHOWN ? `${names}, +${uncovered.length - UNCOVERED_SHOWN}` : names })}
          </p>
        </div>
      )}
    </Card>
  );
}
