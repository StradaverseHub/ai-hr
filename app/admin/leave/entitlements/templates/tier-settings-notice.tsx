import { useTranslations } from 'next-intl';
import { formatDays } from '@/lib/day-format';
import { ownCarryMessage, tierSettingsNotUsed, type LeaveTypeOwnTierRules } from './entitlement-tier-display';

/**
 * a4c7243d stage 1 — "NOT USED YET". The honest notice wherever a table's tier Carry Forward Days or Maximum Balance
 * is stored but not read: for a leave type with any rule of its own, `composeEntitlement` uses the leave type's single
 * carry forward setting (and its own maximum balance, if any) for everyone. It stays until stage 2 switches the leave
 * type over. No directive: rendered on the server by the table cards and on the client by the tier editor, through
 * whichever `useTranslations` that side provides.
 */
export function TierSettingsNotUsedNotice({
  own,
  bands,
  part,
  testId,
}: {
  own: LeaveTypeOwnTierRules | null | undefined;
  bands: readonly { carryForwardDays?: number | null; maxBalanceDays?: number | null }[];
  /** ef42c78b — one half only, where carry forward and maximum balance stand in two sections. Absent: both. */
  part?: 'carry' | 'maxBalance';
  testId?: string;
}) {
  const t = useTranslations('admin.entitlementTemplates');
  const notUsed = tierSettingsNotUsed(own, bands);
  const carry = notUsed?.carry && part !== 'maxBalance' ? ownCarryMessage(notUsed.carry) : null;
  const maxBalance = part !== 'carry' ? notUsed?.maxBalance : null;
  if (!carry && !maxBalance) return null;
  return (
    <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200" data-testid={testId} role="note">
      {carry ? (
        <p>
          {t('tierCarryNotUsed', {
            setting: t(carry.key, {
              days: carry.days != null ? formatDays(carry.days) : '',
              percent: carry.percent != null ? String(carry.percent) : '',
            }),
          })}
        </p>
      ) : null}
      {maxBalance ? (
        <p>
          {t('tierMaxNotUsed', {
            setting:
              maxBalance.days == null ? t('ownMaxNone') : t('ownCarryDays', { days: formatDays(maxBalance.days) }),
          })}
        </p>
      ) : null}
    </div>
  );
}
