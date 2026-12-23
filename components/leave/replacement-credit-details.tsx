'use client';

/**
 * cc6006e7 (plan point 7) · "Details" on a line of HR > Replacement Credit: one panel with the counted hours, the rule used,
 * where the credit came from and what the approver wrote. Read when it is opened (core/replacement-credit-details.ts); every
 * figure is the one kept on the credit, and what an older credit did not record is said to be not recorded.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Drawer } from '@/components/ui/drawer';
import { formatDmy } from '@/lib/date-display';
import { formatDays } from '@/lib/day-format';
import { formatDayAndMonth } from '@/lib/hr-date';
import { hoursAndMinutes } from '@/lib/replacement-credit-settings';
import type { ReplacementCreditDetails, ReplacementCreditExpiry, ReplacementCreditRule } from '@/packs/leave/service';

export type ReadReplacementCreditDetails = (input: { accrualId: string }) => Promise<{ ok: true; value: ReplacementCreditDetails } | { ok: false; error: string }>;

export function ReplacementCreditDetailsButton({ accrualId, read }: { accrualId: string; read: ReadReplacementCreditDetails }) {
  const t = useTranslations('admin.leaveCredit.details');
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="text-sm font-medium text-primary hover:underline" onClick={() => setOpen(true)} data-testid="replacement-credit-details">
        {t('button')}
      </button>
      {open ? <DetailsDrawer accrualId={accrualId} read={read} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function DetailsDrawer({ accrualId, read, onClose }: { accrualId: string; read: ReadReplacementCreditDetails; onClose: () => void }) {
  const t = useTranslations('admin.leaveCredit.details');
  const [answer, setAnswer] = useState<Awaited<ReturnType<ReadReplacementCreditDetails>> | null>(null);
  useEffect(() => {
    let current = true;
    void read({ accrualId }).then((res) => {
      if (current) setAnswer(res);
    });
    return () => {
      current = false;
    };
  }, [accrualId, read]);
  return (
    <Drawer open onOpenChange={(o) => (o ? null : onClose())} title={t('title')} width="narrow">
      {!answer ? (
        <p className="text-sm text-muted-foreground">{t('loading')}</p>
      ) : !answer.ok ? (
        <p role="alert" className="text-sm text-destructive">
          {answer.error}
        </p>
      ) : (
        <Details credit={answer.value} />
      )}
    </Drawer>
  );
}

function useDuration() {
  const t = useTranslations('admin.leaveCredit.details');
  return (total: number) => {
    const { hours, minutes } = hoursAndMinutes(total);
    return hours === 0 ? t('durationMinutes', { minutes }) : minutes === 0 ? t('durationHours', { hours }) : t('durationBoth', { hours, minutes });
  };
}

function Details({ credit }: { credit: ReplacementCreditDetails }) {
  const t = useTranslations('admin.leaveCredit.details');
  const duration = useDuration();
  const kinds: Record<string, string> = { workday: t('kindWorkday'), rest_day: t('kindRestDay'), off_day: t('kindOffDay'), holiday: t('kindHoliday') };
  const sources: Record<string, string> = {
    roster: t('sourceRoster'),
    auto_approval: t('sourceAutomatic'),
    employee_request: t('sourceRequest'),
    hr_manual_grant: t('sourceHr'),
  };
  const { request } = credit;
  const kind = credit.workedDayKind ? kinds[credit.workedDayKind] : undefined;
  return (
    <dl className="space-y-3 text-sm" data-testid="replacement-credit-details-panel">
      <Row label={t('employee')}>
        {credit.employeeName}
        {credit.employeeCode ? <span className="text-muted-foreground"> ({credit.employeeCode})</span> : null}
      </Row>
      <Row label={t('dateWorked')}>
        {formatDmy(credit.workedDate)}
        {kind ? <span className="text-muted-foreground"> · {kind}</span> : null}
      </Row>
      <Row label={t('countedHours')}>{duration(credit.countedMinutes)}</Row>
      <Row label={t('credit')}>{t('days', { days: formatDays(credit.daysCredited) })}</Row>
      <Row label={t('rule')}>
        <RuleUsed rule={credit.rule} />
      </Row>
      <Row label={t('source')}>{(credit.source && sources[credit.source]) || t('notRecorded')}</Row>
      <Row label={t('grantedBy')}>
        {credit.grantedOn ? t('grantedByOn', { name: credit.grantedBy ?? t('system'), date: formatDmy(credit.grantedOn) }) : (credit.grantedBy ?? t('notRecorded'))}
      </Row>
      <Row label={t('expires')}>{formatDmy(credit.expiresOn)}</Row>
      <Row label={t('expiryRule')}>
        <ExpiryRule expiry={credit.expiry} />
      </Row>
      {request ? (
        <>
          <Row label={t('submitted')}>
            {formatDmy(request.submittedOn)}
            {request.fromTime && request.toTime ? (
              <span className="text-muted-foreground"> · {t('times', { from: request.fromTime.slice(0, 5), to: request.toTime.slice(0, 5) })}</span>
            ) : null}
          </Row>
          <Row label={t('employeeReason')}>{request.reason ?? t('noneWritten')}</Row>
          <Row label={t('approverRemarks')}>{request.approverRemarks ?? t('noneWritten')}</Row>
        </>
      ) : null}
      {!request || credit.hrReason ? <Row label={t('reason')}>{credit.hrReason ?? t('noneWritten')}</Row> : null}
      {!request || credit.hrRemarks ? <Row label={t('remarks')}>{credit.hrRemarks ?? t('noneWritten')}</Row> : null}
    </dl>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line text-foreground [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** cc6006e7 stage 3 · why the credit expires on that day: the company's rule when it was granted, never today's settings. */
function ExpiryRule({ expiry }: { expiry: ReplacementCreditExpiry | null }) {
  const t = useTranslations('admin.leaveCredit.details');
  const tf = useTranslations('admin.replacementLeave');
  const locale = useLocale();
  if (!expiry) return t('notRecorded');
  if (expiry.unit === 'typed') return t('ruleEntered');
  const counted = {
    basis: { approval_date: tf('expiryBasisApproval'), worked_date: tf('expiryBasisWorked'), applied_date: tf('expiryBasisApplied') }[expiry.basis],
    from: formatDmy(expiry.from),
  };
  if (expiry.unit === 'fixed_date') return t('expiryRuleFixed', { ...counted, date: formatDayAndMonth(expiry.month, expiry.day, locale) });
  return expiry.unit === 'months' ? t('expiryRuleMonths', { ...counted, count: expiry.count }) : t('expiryRuleDays', { ...counted, count: expiry.count });
}

function RuleUsed({ rule }: { rule: ReplacementCreditRule | null }) {
  const t = useTranslations('admin.leaveCredit.details');
  const duration = useDuration();
  if (!rule) return t('notRecorded');
  if (rule.kind === 'entered') return t('ruleEntered');
  if (rule.kind === 'table' || rule.kind === 'tables') return <TableUsed rule={rule} />;
  const basis = (accrualBasis: string) => (accrualBasis === 'premium_equivalent' ? t('rulePremium') : t('ruleHours'));
  if (rule.kind === 'measured') return basis(rule.accrualBasis);
  const steps = t('ruleSteps', {
    half: duration(rule.halfDayMinutes),
    full: duration(rule.fullDayMinutes),
    break: rule.breakMinutes,
    grace: rule.graceMinutes,
  });
  if (rule.kind === 'steps') return steps;
  const classes: Record<string, string> = {
    normal: t('kindWorkday'),
    off: t('kindOffDay'),
    rest: t('kindRestDay'),
    publicHoliday: t('kindHoliday'),
    replacementHoliday: t('kindReplacementHoliday'),
  };
  // Each part says which rule it was granted by (lib/toil-dated-credit.ts). Both kinds together only happen on a roster
  // credit, where a working day goes by the hour steps and a rest day or holiday by the company's basis.
  const byBasis = (p: (typeof rule.parts)[number]) => p.rule === 'measuredRestDay' || p.rule === 'measuredHoliday';
  const notes = rule.parts.every(byBasis)
    ? [basis(rule.accrualBasis)]
    : rule.parts.some(byBasis)
      ? [t('ruleWorkdays', { rule: steps }), t('ruleOtherDays', { rule: basis(rule.accrualBasis) })]
      : [steps];
  return (
    <>
      {t('ruleDated')}
      <ul className="mt-1 space-y-0.5">
        {rule.parts.map((p) => (
          <li key={p.date + p.dayClass}>
            {t('ruleDatedPart', { date: formatDmy(p.date), kind: classes[p.dayClass] ?? p.dayClass, hours: duration(p.countedMinutes), days: formatDays(p.days) })}
          </li>
        ))}
      </ul>
      {notes.map((note) => (
        <span key={note} className="mt-1 block text-xs text-muted-foreground">
          {note}
        </span>
      ))}
    </>
  );
}

/** cc6006e7 stage 2 · the conversion table a credit was read from: which day's table, since when it applies, the row that matched,
 *  and what came off first. Work over several days shows it once per date. */
function TableUsed({ rule }: { rule: Extract<ReplacementCreditRule, { kind: 'table' | 'tables' }> }) {
  const t = useTranslations('admin.leaveCredit.details');
  const duration = useDuration();
  const tables = { workday: t('tableWorkday'), off_day: t('tableOffDay'), rest_day: t('tableRestDay'), holiday: t('tableHoliday') };
  const table = (p: { dayType: keyof typeof tables; startsOn: string | null }) =>
    p.startsOn ? t('ruleTableFrom', { table: tables[p.dayType], date: formatDmy(p.startsOn) }) : t('ruleTableFirst', { table: tables[p.dayType] });
  const row = (p: { fromMinutes: number | null; days: number }) =>
    p.fromMinutes === null ? t('ruleTableNothing') : t('ruleTableRow', { from: duration(p.fromMinutes), days: formatDays(p.days) });
  const note = (text: string) => <span className="mt-1 block text-xs text-muted-foreground">{text}</span>;
  const deductions = note(t('ruleTableDeductions', { break: rule.breakMinutes, grace: rule.graceMinutes }));
  if (rule.kind === 'table')
    return (
      <>
        {row(rule)}
        {note(table(rule))}
        {deductions}
      </>
    );
  return (
    <>
      {t('ruleDated')}
      <ul className="mt-1 space-y-1">
        {rule.parts.map((p) => (
          <li key={p.date + p.dayClass}>
            {t('ruleDatedPart', {
              date: formatDmy(p.date),
              kind: p.dayClass === 'replacementHoliday' ? t('kindReplacementHoliday') : { workday: t('kindWorkday'), off_day: t('kindOffDay'), rest_day: t('kindRestDay'), holiday: t('kindHoliday') }[p.dayType],
              hours: duration(p.countedMinutes),
              days: formatDays(p.days),
            })}
            <span className="block text-xs text-muted-foreground">
              {row(p)} · {table(p)}
            </span>
          </li>
        ))}
      </ul>
      {deductions}
    </>
  );
}
