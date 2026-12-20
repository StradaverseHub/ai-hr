'use client';

/**
 * 16282297 — THE EMPLOYEES INSIDE MORE THAN ONE TABLE OF A LEAVE TYPE, by name, ID and table, each table with an
 * "Edit selection" link that opens that table's selection panel (`#select-<lineage>`, which
 * `EntitlementTableSelection` listens for). Reusable: the Entitlement tab above its cards, the selection panel after
 * a refused save, and the set-up flow's Review step (phase B). It only displays what the server decided
 * (`checkEntitlementTableOverlap`); nothing here moves anybody between tables.
 */
import { useTranslations } from 'next-intl';
import type { OverlapConflict } from '@/packs/leave/service';

export function EntitlementConflictList({ conflicts, conflictCount }: { conflicts: OverlapConflict[]; conflictCount: number }) {
  const t = useTranslations('admin.entitlementSelection');
  if (conflictCount === 0) return null;
  const tables = new Map<string, string>();
  for (const c of conflicts) for (const x of c.tables) tables.set(x.lineageId, x.name);
  return (
    <div
      role="alert"
      data-testid="entitlement-conflicts"
      className="space-y-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-200"
    >
      <p className="font-medium">{t('conflictsTitle', { count: conflictCount })}</p>
      <p className="text-xs">{t('conflictsIntro')}</p>
      <ul className="space-y-0.5">
        {conflicts.map((c) => (
          <li key={`${c.leaveTypeId}:${c.employmentId}`}>
            {t('conflictRow', {
              name: c.name,
              code: c.employeeCode ?? '—',
              tables: c.tables.map((x) => x.name).join(', '),
            })}
          </li>
        ))}
      </ul>
      {conflictCount > conflicts.length ? <p className="text-xs">{t('conflictMore', { count: conflictCount - conflicts.length })}</p> : null}
      <div className="flex flex-wrap gap-2">
        {[...tables].map(([lineageId, name]) => (
          <a key={lineageId} href={`#select-${lineageId}`} className="underline">
            {t('editSelection', { table: name })}
          </a>
        ))}
      </div>
    </div>
  );
}
