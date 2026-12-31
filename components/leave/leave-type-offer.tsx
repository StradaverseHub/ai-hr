'use client';

/**
 * c507f512 revision 5 — how the days beside a leave type are said, on Apply for Leave, Edit and Edit & Resubmit.
 *
 * Presentation only. The answers (`LeaveTypeOffer`, `ReplacementCreditLines`) are worked out on the server by
 * lib/leave-type-offer.ts from the figure the submission checks; nothing here counts a day.
 */
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { DescribedSelect } from '@/components/ui/described-select';
import { tableDateCls } from '@/components/ui';
import { formatDmy } from '@/lib/date-display';
import { dayPluralCategory, formatDays } from '@/lib/day-format';
import { useSayAboutEmployee } from './applying-for';
import { orderLeaveTypesByOffer, type LeaveTypeOffer, type ReplacementCreditLines } from '@/lib/leave-type-offer';

type OfferedType = { id: string; label: string; groupName?: string | null; offer?: LeaveTypeOffer | null };

/** Do these types come with their days? Without them (a failed read, an on-behalf form) the plain list stays. */
export const hasLeaveTypeOffers = (types: readonly OfferedType[]) => types.some((type) => type.offer != null);

/** "8.50 days": the figure printed one way, with the plural its two decimals ask for (lib/day-format.ts). */
const useDays = () => {
  const locale = useLocale();
  return (days: number) => ({ v: formatDays(days), cat: dayPluralCategory(days, locale) });
};

function useOfferText() {
  const offerText = useTranslations('leave.typeOffer');
  const aboutEmployee = useSayAboutEmployee();
  const days = useDays();
  return (offer: LeaveTypeOffer | null | undefined): string | undefined => {
    switch (offer?.kind) {
      // None left reads as the figure it is: "0.00 days available".
      case 'days':
      case 'none': return offerText('days', days(offer.days));
      case 'advance': return offerText('advance', days(offer.days));
      case 'unpaid': return offerText(offer.paid ? 'asUnpaid' : 'unpaid');
      case 'paid': return offerText('paid');
      case 'other_leave': return aboutEmployee ? aboutEmployee('otherLeave') : offerText('otherLeave');
      default: return undefined;
    }
  };
}

/** The leave type list with what stands beside each type, in the order it was given. `figures` off: the names only, by
 *  name, because the days are another person's to read. */
export function LeaveTypeOfferField({ types, value, onChange, placeholder, figures = true }: {
  types: readonly OfferedType[];
  value: string;
  onChange: (leaveTypeId: string) => void;
  placeholder?: string;
  figures?: boolean;
}) {
  const t = useTranslations('leave');
  const locale = useLocale();
  const text = useOfferText();
  const shown = figures ? types : orderLeaveTypesByOffer(types.map((type) => ({ ...type, offer: null })), locale);
  return (
    <DescribedSelect
      label={t('fieldLeaveType')}
      name="leaveTypeId"
      required
      value={value}
      options={shown.map((type) => ({ value: type.id, label: type.label, description: text(type.offer), group: type.groupName ?? null }))}
      onValueChange={onChange}
      placeholder={placeholder}
      showChosenDescription={false}
      className="min-w-0 max-w-none"
      testId="leave-type-field"
    />
  );
}

/** Under the dates, for a chosen type with no days left. It stops nothing: the submission's own check answers. */
export function NoLeaveDaysLine() {
  const offerText = useTranslations('leave.typeOffer');
  const aboutEmployee = useSayAboutEmployee();
  return <p data-testid="leave-no-days" className="text-xs text-foreground">{aboutEmployee ? aboutEmployee('noDays') : offerText('noDays')}</p>;
}

/** The approved credits behind Replacement Leave: what each has left, what expires first, what is not counted yet. */
export function ReplacementCreditList({ lines }: { lines: ReplacementCreditLines }) {
  const credits = useTranslations('leave.typeOffer.credits');
  const nav = useTranslations('nav');
  const aboutEmployee = useSayAboutEmployee();
  const days = useDays();
  const total = Math.round(lines.credits.reduce((sum, credit) => sum + credit.remaining, 0) * 100) / 100;
  return (
    <div data-testid="leave-credits" className="space-y-2 text-xs text-muted-foreground">
      {lines.credits.length > 0 ? (
        <>
          <div>
            <p className="font-medium text-foreground">{credits('heading', days(total))}</p>
            <p>{credits('usedFirst')}</p>
          </div>
          <div className="max-h-56 overflow-y-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th scope="col" className="pb-0.5 pr-2 text-left align-bottom font-medium">{credits('workedDate')}</th>
                  <th scope="col" className="pb-0.5 pr-2 text-right align-bottom font-medium">{credits('daysLeft')}</th>
                  <th scope="col" className="pb-0.5 text-right align-bottom font-medium">{credits('expires')}</th>
                </tr>
              </thead>
              <tbody className="text-foreground">
                {lines.credits.map((credit, i) => (
                  <tr key={`${credit.workedDate}-${credit.expiresOn}-${i}`}>
                    <td className={`py-0.5 pr-2 ${tableDateCls}`}>{formatDmy(credit.workedDate)}</td>
                    <td className="py-0.5 pr-2 text-right tabular-nums">{formatDays(credit.remaining)}</td>
                    <td className={`py-0.5 text-right ${tableDateCls}`}>{formatDmy(credit.expiresOn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p>
          {/* 8c6b510b — Replacement Credit Request is the reader's own, so somebody who applies for another is not sent there. */}
          {aboutEmployee ? aboutEmployee('credits.none') : credits.rich('none', {
            screen: nav('leaveCreditHistory'),
            link: (chunks) => <Link href="/leave/credit" className="font-medium text-primary underline-offset-2 hover:underline">{chunks}</Link>,
          })}
        </p>
      )}
      {lines.otherDays !== 0 && <p data-testid="leave-credits-other">{credits('otherDays', { days: formatDays(lines.otherDays) })}</p>}
      {lines.waitingDays > 0 && <p data-testid="leave-credits-waiting">{credits('waiting', days(lines.waitingDays))}</p>}
      {lines.credits.length > 0 && <p>{aboutEmployee ? aboutEmployee('credits.validOnApproval') : credits('validOnApproval')}</p>}
    </div>
  );
}
