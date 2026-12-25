'use client';
/**
 * b3a88b4c — REPLACEMENT LEAVE'S EMPLOYEE ASSIGNMENT WHILE IT FOLLOWS REPLACEMENT CREDIT: whom each company selects, for
 * reading only. The choice is made once, in Replacement Credit Configuration; each row opens that company there.
 *
 * The words of a choice, the number and "View list" are that page's own (choice-text.ts, `replacementCreditCompanies`,
 * `listReplacementRequestEmployeesAction`), so the two screens cannot say two things about one company.
 */
import { useCallback, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { EmployeeListDrawer, type SelectionFilterField } from '@/components/employee-selection-drawer';
import { Badge, Card } from '@/components/ui';
import type { ReplacementCreditCompany, SelectionCursor } from '@/packs/leave/service';
import { listReplacementRequestEmployeesAction } from '../leave-credit/rules/actions';
import { useChoiceText } from '../leave-credit/rules/choice-text';

export type ReplacementCreditAssignmentRow = ReplacementCreditCompany & { href: string };

export function ReplacementCreditAssignment({
  rows,
  filterFields,
}: {
  rows: ReplacementCreditAssignmentRow[];
  /** The names of the values the companies' filters use. */
  filterFields: SelectionFilterField[];
}) {
  const t = useTranslations('admin.followReplacementCredit.assignment');
  const tConfig = useTranslations('admin.replacementCreditConfig');
  const choice = useChoiceText(filterFields);
  const [listed, setListed] = useState<ReplacementCreditAssignmentRow | null>(null);
  const listedId = listed?.id;
  const fetchPage = useCallback(
    (after: SelectionCursor | null) => listReplacementRequestEmployeesAction({ companyId: listedId ?? '', after }),
    [listedId],
  );
  const link = 'whitespace-nowrap text-primary underline underline-offset-4';

  return (
    <Card data-testid="replacement-credit-assignment">
      <div className="space-y-3 p-4">
        <p role="note" className="rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm text-foreground">
          <strong className="font-semibold">{t('bannerTitle')}</strong> {t('bannerBody')}
        </p>
        <div className="relative overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-2 pr-4 font-medium">{t('colCompany')}</th>
                <th className="py-2 pr-4 font-medium">{t('colStatus')}</th>
                <th className="py-2 pr-4 font-medium">{t('colEligible')}</th>
                <th className="py-2 pr-4 font-medium">{t('colNumber')}</th>
                <th className="py-2 font-medium">
                  <span className="sr-only">{t('colActions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-border align-top" data-testid={`replacement-credit-company-${row.id}`}>
                  <th scope="row" className="py-2.5 pr-4 text-left font-medium">{row.name}</th>
                  <td className="py-2.5 pr-4">
                    <Badge variant={row.inUse ? 'success' : 'default'}>{t(row.inUse ? 'inUse' : 'notInUse')}</Badge>
                  </td>
                  <td className={`py-2.5 pr-4 ${row.inUse && row.requestsOn ? '' : 'text-muted-foreground'}`}>
                    {!row.inUse || !row.selection ? t('nothing') : row.requestsOn ? choice.view({ ...row.selection, version: '' }) : t('requestsOff')}
                  </td>
                  <td className="whitespace-nowrap py-2.5 pr-4 tabular-nums">{t('number', { count: row.eligible, total: row.active })}</td>
                  <td className="py-2.5">
                    <span className="flex justify-end gap-3">
                      {row.inUse && row.requestsOn ? (
                        <button type="button" className={link} onClick={() => setListed(row)} aria-label={t('viewListOf', { company: row.name })}>
                          {tConfig('viewList')}
                        </button>
                      ) : null}
                      <Link href={row.href} className={link} aria-label={t(row.inUse ? 'changeOf' : 'setUpOf', { company: row.name })}>
                        {t(row.inUse ? 'change' : 'setUp')}
                      </Link>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">{t('holdersKeep')}</p>
      </div>
      {listed ? (
        <EmployeeListDrawer
          title={t('viewListTitle', { company: listed.name })}
          emptyText={tConfig('viewListEmpty')}
          rows="organisation"
          fetchPage={fetchPage}
          onClose={() => setListed(null)}
        />
      ) : null}
    </Card>
  );
}
