'use client';

/**
 * 29246f3d revision 3 · A LENGTH OF TIME AS EVERY REPLACEMENT CREDIT SCREEN WRITES IT: "4 hours", "7.5 hours". What is stored
 * and passed around stays whole minutes; this is the edge where it becomes words. A cell whose heading already says hours
 * shows `hoursText` alone. A server component does the same with `t('hours', hoursValues(minutes))`.
 */
import { useTranslations } from 'next-intl';
import { hoursValues } from '@/lib/replacement-credit-settings';

export function useCreditHours(): (minutes: number) => string {
  const t = useTranslations('replacementRequest');
  return (minutes) => t('hours', hoursValues(minutes));
}
