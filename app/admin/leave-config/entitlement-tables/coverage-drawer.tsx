'use client';

/**
 * ef42c78b: ONE EMPLOYEE, one leave type: the table they receive and why, or why there is none. Opened from a row, a figure's
 * list, the look-up or a link; the address holds who and on which day. Read when it opens; "Other leave types" and "Every
 * table checked" are read when they are opened. Nothing here assigns a table: the sentences say which selection to edit.
 */
import { useId, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronDown, CircleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { EligibilityRulesTable } from '@/app/admin/leave/entitlements/templates/eligibility-explain';
import { useAddressDrawer } from '@/components/leave/address-drawer';
import { inputCls } from '@/components/ui';
import { DateField } from '@/components/ui/date-field';
import { Drawer } from '@/components/ui/drawer';
import type { CriteriaSection } from '@/core/org-criteria-form';
import { isCalendarDate } from '@/lib/calendar-date';
import { formatDmy } from '@/lib/date-display';
import type { EntitlementCoverageDetail, EntitlementCoverageRow } from '@/lib/entitlement-coverage';
import { entitlementTableHref } from '@/lib/leave-configuration-tabs';
import { cn } from '@/lib/utils';
import { explainEntitlementCoverageAction, readEmployeeTablesAction, readEntitlementCoverageAction } from './coverage-actions';
import { CoverageStatusBadge, useCoverageWords, type CoverageWords } from './coverage-words';
import { EmployeeTablesList, type FollowingTypes } from './employee-tables';
import { useAnswer } from './use-answer';

const askDetail = (question: string) => readEntitlementCoverageAction(JSON.parse(question));
const askTables = (question: string) => readEmployeeTablesAction(JSON.parse(question));
const askRules = (question: string) => explainEntitlementCoverageAction(JSON.parse(question));

/** A day an employee can be asked about. A year being typed ("0202") is not one yet. */
export const askableDay = (value: string) => isCalendarDate(value) && value >= '1950-01-01';

type Shown = { employmentId: string | null; known: EntitlementCoverageRow | null; asOf: string | null };

export function CoverageDrawer({
  leaveType,
  employmentId,
  known,
  asOf,
  today,
  sections,
  following,
  onAsOf,
  onClose,
  returnFocusTo,
}: {
  leaveType: { id: string; name: string };
  /** Who is open, from the address; null when nobody is. */
  employmentId: string | null;
  /** The list's own row of this employee, so the name shows at once. */
  known: EntitlementCoverageRow | null;
  /** The day in the address, as written; null is today. */
  asOf: string | null;
  today: string;
  sections: readonly CriteriaSection[];
  following: FollowingTypes;
  onAsOf: (asOf: string | null) => void;
  onClose: () => void;
  returnFocusTo: (employmentId: string) => HTMLElement | null;
}) {
  const t = useTranslations('admin.entitlementCoverage');
  const day = asOf && askableDay(asOf) && asOf !== today ? asOf : null;
  const drawer = useAddressDrawer<Shown>(employmentId, { employmentId, known, asOf: day });
  const shown = drawer.body;
  const id = shown?.employmentId ?? null;
  const detail = useAnswer(id ? JSON.stringify({ leaveTypeId: leaveType.id, employmentId: id, ...(shown?.asOf ? { asOf: shown.asOf } : {}) }) : null, askDetail);
  const who = detail.value ?? shown?.known ?? null;

  return (
    <Drawer
      open={drawer.open}
      onOpenChange={(open) => {
        if (open) return;
        drawer.startClosing();
        onClose();
      }}
      title={who?.employeeName ?? t('employeeDetails')}
      description={who?.employeeCode ? t('employeeIdIs', { id: who.employeeCode }) : t('employeeDetailsOf', { type: leaveType.name })}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        // The row keeps its place on the page: the keyboard goes back to it and nothing scrolls.
        if (id) returnFocusTo(id)?.focus({ preventScroll: true });
      }}
    >
      {id ? (
        // One employee's opened parts, typed date and answers never carry over to the next.
        <div key={id} className="space-y-5 text-sm" data-testid="coverage-drawer">
          <DayField asOf={shown?.asOf ?? null} today={today} onAsOf={onAsOf} />
          {detail.value === undefined ? (
            detail.error !== null ? (
              <Failed text={detail.error || t('employeeFailed')} onRetry={detail.retry} />
            ) : (
              <p role="status" className="text-muted-foreground">{t('loading')}</p>
            )
          ) : detail.value === null ? (
            <p role="status" data-testid="coverage-drawer-nobody">
              {t('notEmployed', { date: formatDmy(shown?.asOf ?? today) })}
            </p>
          ) : (
            <Answer leaveType={leaveType} detail={detail.value} asOf={shown?.asOf ?? null} today={today} sections={sections} />
          )}
          <Part title={t('otherLeaveTypes')}>
            <OtherLeaveTypes employmentId={id} asOf={shown?.asOf ?? null} following={following} except={leaveType.id} />
          </Part>
          <p>
            <Link href={`/admin/personnel/${id}`} className="font-medium text-primary underline underline-offset-4">
              {t('openProfile')}
            </Link>
          </p>
        </div>
      ) : null}
    </Drawer>
  );
}

/** The day the answer is for. Today unless changed. */
export function DayField({ asOf, today, onAsOf }: { asOf: string | null; today: string; onAsOf: (asOf: string | null) => void }) {
  const t = useTranslations('admin.entitlementCoverage');
  const current = asOf ?? today;
  const [typed, setTyped] = useState(current);
  const [last, setLast] = useState(current);
  if (current !== last) {
    setLast(current);
    setTyped(current);
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-xs text-muted-foreground" aria-hidden>
        {t('onDate')}
      </span>
      <DateField
        className={cn(inputCls, 'w-44')}
        label={t('onDate')}
        value={typed}
        onChange={(e) => {
          const next = e.target.value;
          setTyped(next);
          if (askableDay(next) && next !== current) onAsOf(next === today ? null : next);
        }}
      />
    </div>
  );
}

function Failed({ text, onRetry }: { text: string; onRetry: () => void }) {
  const t = useTranslations('admin.entitlementCoverage');
  return (
    <p role="alert" className="text-destructive">
      {text}{' '}
      <button type="button" onClick={onRetry} className="font-medium underline underline-offset-4">
        {t('tryAgain')}
      </button>
    </p>
  );
}

/** A part that is read only when it is opened. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="border-t border-border pt-3">
      <button type="button" data-disclosure aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-2 rounded-sm text-left font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
        {title}
        <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open ? (
        <div id={id} className="pt-3">
          {children}
        </div>
      ) : null}
    </div>
  );
}

function OtherLeaveTypes({ employmentId, asOf, following, except }: { employmentId: string; asOf: string | null; following: FollowingTypes; except: string }) {
  const t = useTranslations('admin.entitlementCoverage');
  const read = useAnswer(JSON.stringify({ employmentId, ...(asOf ? { asOf } : {}) }), askTables);
  if (read.error !== null) return <Failed text={read.error || t('employeeFailed')} onRetry={read.retry} />;
  if (read.value === undefined) return <p role="status" className="text-muted-foreground">{t('loading')}</p>;
  const rows = read.value?.rows.filter((r) => r.leaveTypeId !== except) ?? [];
  return rows.length ? <EmployeeTablesList rows={rows} employmentId={employmentId} asOf={asOf} following={following} /> : <p className="text-muted-foreground">{t('noOtherLeaveTypes')}</p>;
}

/** "Applicable Table" over its value. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="[overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

const link = 'font-medium text-primary underline underline-offset-4';

function Answer({
  leaveType,
  detail,
  asOf,
  today,
  sections,
}: {
  leaveType: { id: string; name: string };
  detail: EntitlementCoverageDetail;
  asOf: string | null;
  today: string;
  sections: readonly CriteriaSection[];
}) {
  const t = useTranslations('admin.entitlementCoverage');
  const words = useCoverageWords(sections);
  const { band, table } = detail;
  const range = band ? (band.toYears === null ? t('rangeOpen', { from: band.fromYears }) : t('rangeTo', { from: band.fromYears, to: band.toYears })) : null;
  return (
    <>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
        <Fact label={t('column.company')}>{detail.companyName}</Fact>
        <Fact label={t('column.jobGrade')}>{detail.gradeName ?? t('notRecorded')}</Fact>
        <Fact label={t('column.employmentType')}>{words.employmentType(detail.employmentType)}</Fact>
        <Fact label={t('hireDate')}>{formatDmy(detail.hiredOn)}</Fact>
      </dl>
      <div className="space-y-3 rounded-lg border border-border p-4" data-testid="coverage-drawer-result">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{leaveType.name}</h3>
          <CoverageStatusBadge status={detail.status} />
        </div>
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <Fact label={t('column.applicableTable')}>
            {table ? (
              <Link href={entitlementTableHref(leaveType.id, table.lineageId)} className={link}>
                {table.name}
              </Link>
            ) : (
              t('noTable')
            )}
          </Fact>
          <Fact label={t('matchingCriteria')}>{detail.matches[0] ? words.selection(detail.matches[0]) : table ? t(`via.${detail.via === 'sole' ? 'sole' : 'default'}`) : t('noTable')}</Fact>
          <Fact label={t('column.yearsOfService')}>{range ? t('yearsWithRange', { years: words.years(detail.years), range }) : words.years(detail.years)}</Fact>
          <Fact label={t('column.entitledDays')}>{detail.entitledDays === null ? t('noTable') : t('fullYear', { days: words.days(detail.entitledDays) })}</Fact>
        </dl>
        {detail.eligibleForLeaveType ? null : <p className="text-muted-foreground">{t('notEligibleLong')}</p>}
      </div>
      <Why leaveTypeId={leaveType.id} detail={detail} words={words} />
      <Part title={t('everyTableChecked')}>
        <EveryTableChecked leaveType={leaveType} detail={detail} asOf={asOf} today={today} sections={sections} />
      </Part>
    </>
  );
}

/** One or two sentences: why this table, or why none, and what to edit. */
function Why({ leaveTypeId, detail, words }: { leaveTypeId: string; detail: EntitlementCoverageDetail; words: CoverageWords }) {
  const t = useTranslations('admin.entitlementCoverage');
  const { reason, table, matches, winReason } = detail;
  if (!reason) {
    return (
      <p data-testid="coverage-drawer-why">
        {detail.via === 'rule' ? t('why.rule', { table: table?.name ?? '' }) : detail.via === 'sole' ? t('why.sole') : t('why.default')}
      </p>
    );
  }
  const others = matches.filter((m, i) => m.lineageId !== table?.lineageId && matches.findIndex((x) => x.lineageId === m.lineageId) === i);
  const byDefault = detail.defaultTable === 'in_force' ? null : <p>{t(detail.defaultTable === 'stopped' ? 'defaultStopped' : 'noDefault')}</p>;
  return (
    <div className="flex gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100" data-testid="coverage-drawer-why">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-2">
        {reason.kind === 'several_tables' ? (
          <>
            <p className="font-medium">{t('why.several')}</p>
            <p>{t(`why.won.${winReason ?? 'arbitrary'}`, { table: table?.name ?? '' })}</p>
            <ul className="list-disc space-y-1 pl-4">
              {others.map((m) => (
                <li key={m.lineageId}>
                  {t.rich('why.alsoMatches', {
                    table: () => (
                      <Link href={entitlementTableHref(leaveTypeId, m.lineageId)} className="font-medium underline underline-offset-4">
                        {m.tableName}
                      </Link>
                    ),
                    selection: words.selection(m),
                  })}
                </li>
              ))}
            </ul>
            <p>{t('why.editOne')}</p>
          </>
        ) : reason.kind === 'default_with_missing_details' ? (
          <>
            <p className="font-medium">{t('why.defaultUsed')}</p>
            <p>{t('why.notRecorded', { fields: words.fieldNames(reason.fields), count: reason.fields.length })}</p>
          </>
        ) : (
          <>
            <p className="font-medium">{t('why.none')}</p>
            <p>
              {reason.kind === 'missing_details'
                ? t('why.notRecorded', { fields: words.fieldNames(reason.fields), count: reason.fields.length })
                : t(reason.kind === 'taken_out' ? 'why.takenOut' : 'why.noMatch')}
            </p>
            {byDefault}
          </>
        )}
      </div>
    </div>
  );
}

function EveryTableChecked({
  leaveType,
  detail,
  asOf,
  today,
  sections,
}: {
  leaveType: { id: string; name: string };
  detail: EntitlementCoverageDetail;
  asOf: string | null;
  today: string;
  sections: readonly CriteriaSection[];
}) {
  const t = useTranslations('admin.entitlementCoverage');
  const read = useAnswer(JSON.stringify({ leaveTypeId: leaveType.id, employmentId: detail.employmentId, ...(asOf ? { asOf } : {}) }), askRules);
  if (read.error !== null) return <Failed text={read.error || t('employeeFailed')} onRetry={read.retry} />;
  if (read.value === undefined) return <p role="status" className="text-muted-foreground">{t('loading')}</p>;
  if (read.value === null) return null;
  return (
    <EligibilityRulesTable
      notice={read.value.notice}
      employee={detail.employeeName}
      typeName={leaveType.name}
      asOf={asOf ?? today}
      criteria={detail.matches[0]?.named === false ? detail.matches[0].criteria : null}
      sections={sections}
      winningLineageId={read.value.winningRuleId}
      winReason={read.value.winReason}
      runnerUpName={read.value.runnerUp ?? ''}
    />
  );
}
