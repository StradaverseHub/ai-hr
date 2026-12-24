import { getTranslations } from 'next-intl/server';

import { requireAdmin } from '@/lib/authz';
import { Button, PageHeader } from '@/components/ui';
import { leaveConfigScreenHref, leaveConfigScreenTitle } from '@/components/leave-config-map';
import { LeaveLedgerImport } from '../../leave/import/leave-ledger-import';

/**
 * a6fe37fc — IMPORT LEAVE DATA (`/admin/leave-config/import`).
 *
 * ⚠️ ROUND 5 (cutover) HAS HAPPENED: this IS the screen. `/admin/leave/import` is an unguarded redirect
 * stub pointing here, and it has left lib/permissions.ts's leaveConfig `routes`. The stub is never deleted: bookmarks
 * are why it exists.
 *
 * ⚠️ THE IMPORTER IS NOT RE-IMPLEMENTED (IA §2.3). `LeaveLedgerImport` is the SAME client component the
 * old page mounts — F44's whole two-phase contract (validate, then commit) lives inside it, and a second
 * copy of an importer that writes the ledger is the last thing this item should produce.
 *
 * TRUSTED-HR-ADMIN ONLY, and the guard is the old page's verbatim `requireAdmin()`. There is deliberately
 * no company selector: the importer supports multi-company files but rejects or flags rows outside the
 * acting admin's authority at PREVIEW time (`analyze()`'s authority check), so narrowing the screen would
 * describe a restriction the engine does not apply.
 *
 * 864b2f2d — A SUB-SCREEN OF LEAVE ADJUSTMENTS, opened by its Import button. It was the row's second tab; it now has its
 * own heading (`leaveConfigScreenTitle('importLeaveData')`, "Leave Balance Import") and a back link, and no tab strip.
 * The address, the guard and the importer are unchanged, so links from chat imports and bulk-job notices keep working.
 * What it loads is balance MOVEMENTS; past leave RECORDS are loaded by Leave History Data Import.
 */
export default async function LeaveConfigImportPage() {
  const t = await getTranslations('admin.leave.import');
  await requireAdmin();
  const tNav = await getTranslations('nav');

  return (
    <div className="space-y-6">
      <PageHeader
        title={await leaveConfigScreenTitle('importLeaveData')}
        description={t('description')}
        back={{ href: leaveConfigScreenHref('adjustments'), label: tNav('leaveAdjustments') }}
        actions={
          <Button asChild>
            <a href="#leave-import-form">{t('uploadFile')}</a>
          </Button>
        }
      />
      {/* F44 — validate then commit, MOUNTED. */}
      <LeaveLedgerImport />
    </div>
  );
}
