/** Board 9f7e15ef, stage 2 — the application form for several dates as the page draws it, for the jsdom and the real-browser
 * suites. The panel itself (app/attendance/plan-ot/apply/apply-panel.tsx) is a server component that reads the database, so its
 * markup around the form's own components is repeated here; test/overtime-application-form-9f7e15ef.dom.test.tsx fails when a
 * className below is not in the panel. The server is a stand-in that answers router.replace the way the page does: the same
 * tree with the rows of the new range. All names are invented. */
import React, { useEffect, useMemo, useState } from 'react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { ApplyDatesProvider, ApplySubmitButton, type ApplyMonth } from '../../app/attendance/plan-ot/apply/apply-dates';
import { ApplyDateField, ApplyDateScope, ApplyDateToField, OvertimeApplyForm } from '../../app/attendance/plan-ot/apply/apply-form';
import { ApplyClaimMessage } from '../../app/attendance/plan-ot/apply/claim-message';
import { OvertimeDatesTable } from '../../app/attendance/plan-ot/apply/dates-table';
import { PlanOtFields } from '../../app/attendance/plan-ot/apply/plan-ot-fields';
import { AttendanceSubmissionError, type AttendanceSubmissionAction } from '../../components/attendance-submission-form';
import { Button, Card, Field, inputCls } from '../../components/ui';
import { overtimeApplicationDates, overtimeDateCheck, overtimeDateSeen, type OvertimeApplicationRow, type OvertimeDateFacts } from '../../lib/overtime-application';

export const PREFIX = '/attendance/plan-ot?apply=1&date=';
/** 19 January 2027 is a Tuesday. Two shifts, one of each day a person can be asked about, and one of each refusal. */
export const FROM = '2027-01-19', TO = '2027-02-01';
const FREE: OvertimeDateFacts = { kind: 'workday', onLeave: false, waiting: null, approved: false, counted: false, creditRequested: false, creditGiven: false, tooLate: false, claim: null };
const DAY = { shiftCode: 'DAY-HQ-0830', shiftName: 'Fictional day shift', shiftStart: '08:30', shiftEnd: '17:30' };
const LATE = { shiftCode: 'LATE-WAREHOUSE', shiftName: 'Fictional late shift', shiftStart: '10:30', shiftEnd: '19:30' };
const NONE = { shiftCode: null, shiftName: null, shiftStart: null, shiftEnd: null };
const SPECIAL: Record<string, Partial<OvertimeDateFacts> & { shift?: Partial<OvertimeApplicationRow>; row?: Partial<OvertimeApplicationRow> }> = {
  '2027-01-20': { shift: LATE },
  '2027-01-21': { onLeave: true },
  '2027-01-22': { waiting: 'overtime', row: { existing: { start: '18:00', end: '20:00' } } },
  '2027-01-23': { kind: 'off_day', shift: NONE },
  '2027-01-24': { kind: 'rest_day', shift: NONE },
  '2027-01-25': { kind: 'holiday' },
  '2027-01-26': { creditRequested: true },
  '2027-01-27': { creditGiven: true, row: { payrollClosed: true } },
  '2027-01-28': { tooLate: true, row: { backdate: { limitDays: 3, earliestDate: '2027-01-29' } } },
};
export function rowOf(date: string, over: Partial<OvertimeApplicationRow> = {}): OvertimeApplicationRow {
  const { shift = DAY, row: more = {}, ...facts } = SPECIAL[date] ?? {};
  const f = { ...FREE, ...facts };
  const row = { date, kind: f.kind, ...DAY, ...shift, onLeave: f.onLeave, check: overtimeDateCheck(f), existing: null, backdate: null, payrollClosed: false,
    nextShiftStart: 1440 + 8 * 60 + 30, nextPlanStart: null, ...more, ...over };
  return { ...row, seen: overtimeDateSeen(row) };
}
export const rowsOf = (from: string, to: string) => (overtimeApplicationDates(from, to) ?? [from]).map((date) => rowOf(date));

const committed = (minutes: number) => ({ knownMinutes: { unit: 'minutes' as const, numerator: String(minutes), denominator: '1' }, unknownDays: 0, formulaDays: 0, legacyDays: 0, complete: true });
export type Server = {
  /** What the page answers for a range; replaced to stand for a day that changed meanwhile. */
  rows: (from: string, to: string) => OvertimeApplicationRow[];
  /** Minutes already recorded in each month, of the 6,240 the limit allows. */
  recorded: number;
  /** Every address the form asked for. */
  asked: string[];
  open: (href: string) => void;
};
export const createServer = (over: Partial<Server> = {}): Server => ({ rows: rowsOf, recorded: 0, asked: [], open: () => {}, ...over });

export function OvertimeApplicationFormPage({ server, action, messages, locale = 'en', from = FROM, to = TO, onBehalf = false }: {
  server: Server; action: AttendanceSubmissionAction; messages: Record<string, unknown>; locale?: string; from?: string; to?: string; onBehalf?: boolean;
}) {
  const [range, setRange] = useState({ from, to });
  useEffect(() => {
    server.open = (href) => {
      server.asked.push(href);
      const asked = new URLSearchParams(href.split('?')[1]), date = asked.get('date')!;
      setRange({ from: date, to: asked.get('dateTo') ?? date });
    };
  }, [server]);
  return (
    <NextIntlClientProvider locale={locale} messages={messages as never} timeZone="Asia/Kuala_Lumpur">
      <Panel server={server} action={action} from={range.from} to={range.to} locale={locale} onBehalf={onBehalf} />
    </NextIntlClientProvider>
  );
}

function Panel({ server, action, from, to, locale, onBehalf }: { server: Server; action: AttendanceSubmissionAction; from: string; to: string; locale: string; onBehalf: boolean }) {
  const t = useTranslations('me');
  const rows = useMemo(() => server.rows(from, to), [server, from, to]);
  const months = useMemo((): ApplyMonth[] => [...new Set(rows.map((row) => row.date.slice(0, 7)))].map((month) => ({
    month, label: new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`)), committed: committed(server.recorded), capMinutes: 6240,
  })), [rows, server, locale]);
  const oneDate = from === to;
  return (
    <Card className="p-4" id="ot-apply">
      <div className="mb-3">
        <h2 className="text-sm font-semibold">{t('maApplyOvertime')}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{t('overtimeRequestHelp')}</p>
      </div>
      <OvertimeApplyForm action={action}>
        <ApplyDatesProvider rows={rows} months={months}>
          <ApplyDateScope date={from} dateTo={to} hrefBeforeDate={PREFIX}>
            <PlanOtFields dateField={<ApplyDateField />} dateToField={<ApplyDateToField />} />
            <OvertimeDatesTable onBehalf={onBehalf} />
          </ApplyDateScope>
          <div className="grid items-start gap-3 lg:grid-cols-2">
            <Field label={t('reasonRequired')} required requiredAriaLabel={t('reasonRequired')}>
              <input name="reason" required placeholder={t('otReasonPlaceholder')} className={inputCls} />
            </Field>
            <Field label={t('maRemarkLabel')}>
              <input name="remark" placeholder={t('maRemarkPlaceholder')} className={inputCls} />
            </Field>
          </div>
          <div className="contents lg:flex lg:items-center lg:justify-between lg:gap-3 lg:pt-3">
            <div className="min-h-20 pb-3 text-[11px] text-muted-foreground sm:min-h-14 lg:min-h-[3.25rem] lg:flex-1 lg:pb-0" data-apply-message>
              <AttendanceSubmissionError>
                <ApplyClaimMessage onBehalf={onBehalf}>
                  <p>{oneDate ? t('otApplySubmitHelp') : t('otRangeSubmitHelp')}{onBehalf ? '' : ` ${t('otApplyThenList')}`}</p>
                </ApplyClaimMessage>
              </AttendanceSubmissionError>
            </div>
            <div className="sticky bottom-0 -mx-4 -mb-4 flex shrink-0 items-center justify-end gap-2 rounded-b-[1.25rem] border-t border-border bg-card px-4 py-3 lg:static lg:m-0 lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0" data-apply-bar>
              <Button asChild size="sm" variant="outline"><a href="#cancel" data-apply-cancel>{t('otApplyCancel')}</a></Button>
              <ApplySubmitButton available />
            </div>
          </div>
        </ApplyDatesProvider>
      </OvertimeApplyForm>
    </Card>
  );
}
