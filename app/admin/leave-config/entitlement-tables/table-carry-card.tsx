import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import type { SessionContext } from '@/db/client';
import { Card, btnGhost } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { compareTableCarry } from '@/core/table-carry';
import { tableCarryExpirySummary, tableCarrySummary, type TableCarry } from '@/core/leave-table-carry';
import { cancelTableCarryAction, confirmTableCarryAction } from '@/app/admin/leave-config/types/carry-and-payroll-actions';
import { leaveConfigScreenHref } from '@/components/leave-config-map';
import { BELOW_LEAVE_TYPE_HEADER } from '@/lib/leave-configuration-tabs';

/**
 * a32e894e Stage 2 — CARRY FORWARD BY ENTITLEMENT TABLE, on the Entitlement tables tab when it is filtered to one leave
 * type (`?leaveType=<id>`). Server component: plain forms, no client state.
 *
 * It says which carry forward the leave type uses today (its own, or its tables' from a named leave year), lists each
 * running table's own setting, and — only when asked (`?carryCompare=1`, so an ordinary visit reads nothing more) —
 * shows the read-only comparison (core/table-carry.ts) and the confirmation that switches the leave type from the next
 * leave year that has not opened. The comparison shows counts, day totals and at most three anonymised examples per
 * table; never a name.
 */
/** Where this card sits for one leave type: its Entitlement tables, at the comparison. The one owner of the
 * `#table-carry-compare` anchor, resolved through the screen map; the leave type's Step 1 carry note links here. */
export function tableCarryCardHref(leaveTypeId: string): string {
  return `${leaveConfigScreenHref('entitlementTables')}?leaveType=${encodeURIComponent(leaveTypeId)}#table-carry-compare`;
}

/** The summary keys are flat in the catalogue (admin.entitlementTemplates is a flat string map): `carryNone` reads
 * `tableCarrySummaryCarryNone`. Typed, so the template literal names only keys that exist. */
const capitalize = <K extends string>(k: K) => (k.charAt(0).toUpperCase() + k.slice(1)) as Capitalize<K>;

export async function TableCarryCard({
  s,
  typeId: leaveTypeId,
  leaveTypeName,
  fromYear,
  tables,
  compare,
}: {
  s: SessionContext;
  /** The filtered leave type (named `typeId` so the page's mount spells no `leaveTypeId`: see its guards). */
  typeId: string;
  leaveTypeName: string;
  fromYear: number | null;
  /** The type's running tables, each with its own carry (null: a version with none, which uses the leave type's). */
  tables: { lineageId: string; name: string; carry: TableCarry | null }[];
  compare: boolean;
}) {
  const t = await getTranslations('admin.entitlementTemplates');
  const comparison = compare ? await compareTableCarry(s, { leaveTypeId }) : null;
  const carryText = (c: TableCarry | null) => {
    const m = tableCarrySummary(c);
    return t(`tableCarrySummary${capitalize(m.key)}`, { days: m.days ?? 0, percent: m.percent ?? 0 });
  };
  const expiryText = (c: TableCarry | null) => {
    const m = tableCarryExpirySummary(c);
    return t(`tableCarrySummary${capitalize(m.key)}`, { months: m.months ?? 0, month: m.month ?? 0, day: m.day ?? 0 });
  };
  return (
    <Card>
      <div id="table-carry-compare" data-testid="table-carry-card" className={`${BELOW_LEAVE_TYPE_HEADER} space-y-3 p-4 text-sm`}>
        <p className="font-medium text-foreground">{t('tableCarryCardTitle', { type: leaveTypeName })}</p>
        <p className="text-muted-foreground" data-testid="table-carry-status">
          {fromYear != null ? t('tableCarryStatusTables', { year: fromYear }) : t('tableCarryStatusType')}
        </p>
        {tables.length > 0 ? (
          <ul className="space-y-1" data-testid="table-carry-list">
            {tables.map((x) => (
              <li key={x.lineageId}>
                <span className="font-medium">{x.name}</span> · {carryText(x.carry)} · {expiryText(x.carry)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{t('tableCarryNoTables')}</p>
        )}
        {!comparison ? (
          <Link href={`?leaveType=${leaveTypeId}&carryCompare=1#table-carry-compare`} className={btnGhost} data-testid="table-carry-compare-link">
            {t('tableCarryCompare')}
          </Link>
        ) : (
          <div className="space-y-3" data-testid="table-carry-comparison">
            <p className="text-muted-foreground">{t('tableCarryCompareIntro', { date: comparison.asOf, employees: comparison.employees })}</p>
            {comparison.tables.length > 0 ? (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="text-muted-foreground">
                    <th className="py-1 pr-2">{t('tableCarryColTable')}</th>
                    <th className="py-1 pr-2">{t('tableCarryColEmployees')}</th>
                    <th className="py-1 pr-2">{t('tableCarryColSame')}</th>
                    <th className="py-1 pr-2">{t('tableCarryColMore')}</th>
                    <th className="py-1 pr-2">{t('tableCarryColLess')}</th>
                    <th className="py-1 pr-2">{t('tableCarryColTypeDays')}</th>
                    <th className="py-1 pr-2">{t('tableCarryColTableDays')}</th>
                    <th className="py-1 pr-2">{t('tableCarryColExpiry')}</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.tables.map((r) => (
                    <tr key={r.lineageId} className="border-t border-border align-top" data-testid={`table-carry-row-${r.lineageId}`}>
                      <td className="py-1 pr-2">
                        <div className="font-medium">{r.tableName}</div>
                        {r.examples.length > 0 ? (
                          <ul className="mt-1 space-y-0.5 text-muted-foreground">
                            {r.examples.map((x, i) => (
                              <li key={i}>
                                {t('tableCarryExample', { n: i + 1, years: x.serviceYears, balance: x.balance, typeCarry: x.typeCarry, tableCarry: x.tableCarry })}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </td>
                      <td className="py-1 pr-2">{r.employees}</td>
                      <td className="py-1 pr-2">{r.same}</td>
                      <td className="py-1 pr-2">{r.more}</td>
                      <td className="py-1 pr-2">{r.less}</td>
                      <td className="py-1 pr-2">{r.typeCarryDays.toFixed(2)}</td>
                      <td className="py-1 pr-2">{r.tableCarryDays.toFixed(2)}</td>
                      <td className="py-1 pr-2">{r.expiryDiffers}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
            {comparison.noTable > 0 ? <p className="text-muted-foreground">{t('tableCarryNoTableCount', { n: comparison.noTable })}</p> : null}
            <p className="text-xs text-muted-foreground">{t('tableCarryNeverRewritten')}</p>
            {fromYear == null ? (
              <form action={confirmTableCarryAction}>
                <input type="hidden" name="leaveTypeId" value={leaveTypeId} />
                <input type="hidden" name="fromYear" value={comparison.nextYear} />
                <ConfirmSubmit
                  variant="default"
                  title={t('tableCarryConfirmTitle')}
                  subtitle={leaveTypeName}
                  description={t('tableCarryConfirmDescription', { year: comparison.nextYear })}
                  data-testid="table-carry-confirm"
                >
                  {t('tableCarryConfirm', { year: comparison.nextYear })}
                </ConfirmSubmit>
              </form>
            ) : comparison.nextYear <= fromYear ? (
              <form action={cancelTableCarryAction}>
                <input type="hidden" name="leaveTypeId" value={leaveTypeId} />
                <ConfirmSubmit
                  variant="outline"
                  title={t('tableCarryCancelTitle')}
                  subtitle={leaveTypeName}
                  description={t('tableCarryCancelDescription', { year: fromYear })}
                  data-testid="table-carry-cancel"
                >
                  {t('tableCarryCancel')}
                </ConfirmSubmit>
              </form>
            ) : null}
          </div>
        )}
      </div>
    </Card>
  );
}
