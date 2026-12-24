'use client';

/**
 * cc6006e7 stage 1 · LEAVE > SETTINGS > REPLACEMENT CREDIT CONFIGURATION for ONE company: four sections that open and
 * close, a summary on each, and one Save for all four in a bar that stays in view.
 *
 * EVERY SETTING IS SENT ON EVERY SAVE, from the draft held here, so a closed section saves exactly what it holds. Sections
 * stay mounted when closed (`hidden`). Three things are never part of Save, because each is an action or a panel of its own:
 * whether the company uses Replacement Credit, who may ask, and automatic credits on approval (no switch here any more; a
 * company that has it on keeps it).
 *
 * THE PAGE HOLDS STILL. A summary and the bar's status change their words inside a space of fixed size; a box's limits are
 * always written under it and only change colour when they are broken; what is said about the expiry unit stands in the space
 * of the longest thing it can say, so changing the unit moves nothing; a refusal is written on a note over the bar, which
 * takes no room; the bar stands at the foot of the window however short the sections are, so opening one never moves Save.
 * After a save the page below the frame is drawn again and this component keeps its state. Measured in a real browser:
 * test/cc6006e7-replacement-credit-rendered.test.ts.
 *
 * Stage 2: the four conversion tables (conversion-tables.tsx) are part of the same draft and the same Save. While a table has a
 * problem Save is off and the bar says which table; a missing start date is said when Save is pressed, like any other box.
 *
 * The page passes plain data and gives this a `key` per company, so nothing typed for one company can reach another.
 */
import { useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { ChevronDown, X } from 'lucide-react';
import { Card, PageHeader, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { FLOATING_BAR_ATTR } from '@/components/ui/fit-to-view';
import { useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import { CompanyFilterSelect } from '@/components/company-filter-select';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import { formatDayAndMonth } from '@/lib/hr-date';
import { CONVERSION_DAY_TYPES, conversionVersionOn, twoStepMinutes, type ConversionVersion } from '@/lib/replacement-credit-conversion';
import {
  conversionDraft,
  countConversionChanges,
  earliestConversionStart,
  effectiveStartsOn,
  readConversionDraft,
  rebaseConversionDraft,
  savedConversionDraft,
  type ConversionDraft,
} from '@/lib/replacement-credit-conversion-draft';
import { isRealMonthDay } from '@/lib/replacement-credit-expiry';
import {
  REPLACEMENT_CREDIT_NUMBERS,
  REPLACEMENT_CREDIT_SECTIONS,
  countReplacementCreditChanges,
  effectiveReplacementCreditDraft,
  hoursAndMinutes,
  readReplacementCreditDraft,
  rebaseReplacementCreditDraft,
  replacementCreditDraft,
  replacementCreditSectionOf,
  type ReplacementCreditDraft,
  type ReplacementCreditNumberName,
  type ReplacementCreditProblem,
  type ReplacementCreditSection,
  type ReplacementCreditSettingName,
  type ReplacementCreditSettings,
} from '@/lib/replacement-credit-settings';
import { cn } from '@/lib/utils';
import type { ReplacementRequestOverview } from '@/packs/leave/service';
import { saveReplacementCreditSettingsAction, setReplacementCreditInUseAction } from './actions';
import { ChangeHistoryDrawer } from './change-history';
import { useChoiceText } from './choice-text';
import { ConversionTablesEditor, useConversionText } from './conversion-tables';
import { RequestSelectionButtons } from './request-selection';

const linkCls = 'text-sm text-primary underline underline-offset-4 hover:no-underline disabled:opacity-50';

export type ReplacementCreditConfigurationProps = {
  title: string;
  description: ReactNode;
  /** The Leave settings map, drawn by the page between the heading and the sections. */
  map: ReactNode;
  company: { id: string; name: string };
  companyOptions: { value: string; label: string; href: string }[];
  /** The company uses Replacement Credit. */
  inUse: boolean;
  settings: ReplacementCreditSettings;
  /** Every version of the conversion tables, and the date they were read on. */
  conversion: { versions: ConversionVersion[]; today: string };
  version: string;
  /** Section 4's choice and numbers. Null only for a company that never had settings. */
  requests: ReplacementRequestOverview | null;
  filterFields: SelectionFilterField[];
};

export function ReplacementCreditConfiguration(props: ReplacementCreditConfigurationProps) {
  const { title, description, map, company, companyOptions, inUse } = props;
  const t = useTranslations('admin.replacementCreditConfig');
  const tf = useTranslations('admin.replacementLeave');
  const [unsaved, setUnsaved] = useState(0);
  useUnsavedChangesGuard(unsaved > 0, t('leaveUnsaved'));
  return (
    // At least as tall as the page area, so the bar below stands at its foot. The 8px under it is what `bottom-3` leaves
    // beyond the area's own 4px: the bar is at the same place whether the sections fit the window or not.
    <div className="flex min-h-full flex-col space-y-6 pb-2" data-testid="replacement-credit-configuration">
      <PageHeader
        title={title}
        description={description}
        actions={
          <CompanyFilterSelect
            id="replacement-credit-company"
            label={tf('companyFilterLabel')}
            value={company.id}
            options={companyOptions}
            confirmMessage={unsaved > 0 ? t('leaveUnsaved') : undefined}
          />
        }
      />
      <div>{map}</div>
      {inUse ? <Sections {...props} onUnsaved={setUnsaved} /> : <NotInUse {...props} />}
    </div>
  );
}

// ── A company that does not use it ─────────────────────────────────────────────────────────────────────────────────

function NotInUse({ company, settings, requests }: ReplacementCreditConfigurationProps) {
  const t = useTranslations('admin.replacementCreditConfig');
  const use = useInUse(company.id);
  return (
    <Card className="p-4" data-testid="replacement-credit-not-in-use">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{t('offTitle', { company: company.name })}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('offBody')}</p>
        </div>
        <button type="button" className={btnPrimary} onClick={use.ask} disabled={use.busy} data-testid="replacement-credit-start">
          {t('start')}
        </button>
      </div>
      {use.error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {use.error}
        </p>
      ) : null}
      {use.asking ? (
        <ConfirmDialog
          title={t('startTitle', { company: company.name })}
          // A company that let its employees ask before it stopped starts with that switch still on: say so.
          description={
            settings.employeeRequestEnabled && requests
              ? t('startBodyRequestsOn', { count: requests.mayAsk })
              : t('startBody')
          }
          confirmLabel={t('start')}
          variant="default"
          onConfirm={() => use.set(true)}
          onCancel={use.cancel}
        />
      ) : null}
    </Card>
  );
}

/** Start and Stop: ask, then one action, then the page draws itself again. */
function useInUse(companyId: string) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  return {
    asking,
    busy,
    error,
    ask: () => setAsking(true),
    cancel: () => setAsking(false),
    clear: () => setError(null),
    set: (inUse: boolean) => {
      setAsking(false);
      setError(null);
      startTransition(async () => {
        const res = await setReplacementCreditInUseAction({ companyId, inUse });
        if (!res.ok) setError(res.error);
        else redrawPageKeepingFrame(router);
      });
    },
  };
}

// ── The four sections ──────────────────────────────────────────────────────────────────────────────────────────────

type Phase = 'idle' | 'saving' | 'saved' | 'failed';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);
const longest = (texts: string[]) => texts.reduce((a, b) => (b.length > a.length ? b : a));

function Sections({
  company,
  settings,
  conversion,
  version,
  requests,
  filterFields,
  onUnsaved,
}: ReplacementCreditConfigurationProps & { onUnsaved: (count: number) => void }) {
  const t = useTranslations('admin.replacementCreditConfig');
  const tf = useTranslations('admin.replacementLeave');
  const locale = useLocale();
  const format = useFormatter();
  const router = useRouter();
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const choice = useChoiceText(filterFields);
  const { days: dayNames } = useConversionText();

  const drawn = useMemo(() => replacementCreditDraft(settings), [settings]);
  const drawnTables = useMemo(() => conversionDraft(conversion.versions, conversion.today), [conversion]);
  const rules = useMemo(
    () => ({ current: conversionVersionOn(conversion.versions, conversion.today).tables, earliest: earliestConversionStart(conversion.versions, conversion.today) }),
    [conversion],
  );
  const [saved, setSaved] = useState({ version, draft: drawn, tables: drawnTables });
  const [draft, setDraft] = useState(drawn);
  const [tables, setTables] = useState(drawnTables);
  const [seen, setSeen] = useState(version);
  const [open, setOpen] = useState<Record<ReplacementCreditSection, boolean>>({ conversion: false, expiry: false, carryForward: false, requests: true });
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [problems, setProblems] = useState<ReplacementCreditProblem[]>([]);
  /** What was wrong with the start date when Save was pressed. */
  const [dateProblem, setDateProblem] = useState<'missing' | 'early' | null>(null);
  const [history, setHistory] = useState(false);
  const use = useInUse(company.id);

  // The page was drawn again. After this form's own save it already holds that version; otherwise someone else saved, and
  // HR's own edits are kept on top of the newer settings.
  if (version !== seen) {
    setSeen(version);
    if (version !== saved.version) {
      setDraft(rebaseReplacementCreditDraft(draft, saved.draft, drawn));
      setTables(rebaseConversionDraft(tables, saved.tables, drawnTables));
      setSaved({ version, draft: drawn, tables: drawnTables });
    }
  }

  const now = effectiveReplacementCreditDraft(draft, saved.draft);
  const changed = countReplacementCreditChanges(draft, saved.draft) + countConversionChanges(tables, saved.tables, rules.current);
  const readTables = readConversionDraft(tables, rules);
  /** The tables that cannot be saved as they are, in the page's order. */
  const badTables = readTables.ok ? [] : CONVERSION_DAY_TYPES.filter((day) => readTables.problems[day] > 0);
  // The heading's company list asks before it leaves unsaved changes behind.
  useEffect(() => onUnsaved(changed), [changed, onUnsaved]);

  const set = <K extends ReplacementCreditSettingName>(name: K, value: ReplacementCreditDraft[K]) => {
    setDraft((d) => ({
      ...d,
      // A company that never had a fixed date starts from the most usual one, on screen and unsaved like any other edit.
      ...(name === 'expiryUnit' && value === 'fixed_date' && (d.expiryFixedMonth === null || d.expiryFixedDay === null) ? { expiryFixedMonth: 12, expiryFixedDay: 31 } : {}),
      [name]: value,
    }));
    // A save still running stays "saving": a second one on the same version would be refused as someone else's change.
    setPhase((p) => (p === 'saving' ? p : 'idle'));
    setMessage(null);
    setProblems((list) => list.filter((p) => p.field !== name));
  };
  const setConversion = (next: ConversionDraft) => {
    setTables(next);
    setDateProblem(null);
    setPhase((p) => (p === 'saving' ? p : 'idle'));
    setMessage(null);
  };

  /** Nothing was saved: open the section that holds the first problem and go to its box. The start date is the first box of all. */
  const refuse = (text: string, list: ReplacementCreditProblem[], date: 'missing' | 'early' | null = null) => {
    setPhase('failed');
    setMessage(text);
    setProblems(list);
    setDateProblem(date);
    const first = date ? 'conversionStartsOn' : list[0]?.field;
    if (!first) return;
    setOpen((o) => list.reduce((acc, p) => ({ ...acc, [replacementCreditSectionOf(p.field)]: true }), date ? { ...o, conversion: true } : o));
    window.setTimeout(() => {
      const box = form.current?.elements.namedItem(first) as HTMLElement | null;
      box?.focus({ preventScroll: true });
      // Its scroll margin keeps it clear of the bar; a box already in view does not move the page.
      box?.scrollIntoView({ block: 'nearest' });
    }, 0);
  };

  const save = async () => {
    // Enter in a box also submits: a table with a problem is as unsavable there as with the button.
    if (phase === 'saving' || changed === 0 || badTables.length > 0) return;
    const read = readReplacementCreditDraft(now);
    if (!read.ok || !readTables.ok) {
      refuse(t('errorCheckBoxes'), read.ok ? [] : read.problems, readTables.ok ? null : readTables.date);
      return;
    }
    setPhase('saving');
    setMessage(null);
    const res = await saveReplacementCreditSettingsAction({ companyId: company.id, version: saved.version, settings: read.settings, conversion: readTables.conversion });
    if (!res.ok) {
      refuse(res.error, res.problems ?? []);
      return;
    }
    const stored = replacementCreditDraft(read.settings);
    const storedTables = savedConversionDraft(tables, readTables.conversion.startsOn);
    setSaved({ version: res.version, draft: stored, tables: storedTables });
    // What HR typed while the save ran stays, as a new unsaved change.
    setDraft((d) => rebaseReplacementCreditDraft(d, now, stored));
    setTables((d) => rebaseConversionDraft(d, tables, storedTables));
    setProblems([]);
    setDateProblem(null);
    setPhase('saved');
    redrawPageKeepingFrame(router);
  };

  const cancel = () => {
    setDraft(saved.draft);
    setTables(saved.tables);
    setProblems([]);
    setDateProblem(null);
    setPhase('idle');
    setMessage(null);
  };

  const duration = (total: number) => {
    const { hours, minutes } = hoursAndMinutes(total);
    return hours === 0 ? t('durationMinutes', { minutes }) : minutes === 0 ? t('durationHours', { hours }) : t('durationBoth', { hours, minutes });
  };
  const basisNames = { approval_date: tf('expiryBasisApproval'), worked_date: tf('expiryBasisWorked'), applied_date: tf('expiryBasisApplied') };
  const basisName = basisNames[draft.expiryBasis];
  /** Null while the two lists name a day the month does not have. */
  const fixedDate = isRealMonthDay(draft.expiryFixedMonth, draft.expiryFixedDay) ? formatDayAndMonth(draft.expiryFixedMonth!, draft.expiryFixedDay!, locale) : null;
  const expirySummary = () => {
    const lapse = draft.onExpiry === 'lapse';
    switch (draft.expiryUnit) {
      case 'days': {
        const values = { count: Number(draft.expiryDays) || 0, basis: basisName };
        return lapse ? t('summaryExpiryDaysLapse', values) : t('summaryExpiryDaysPaid', values);
      }
      case 'months': {
        const values = { count: Number(draft.expiryMonths) || 0, basis: basisName };
        return lapse ? t('summaryExpiryMonthsLapse', values) : t('summaryExpiryMonthsPaid', values);
      }
      case 'fixed_date': {
        const values = { date: fixedDate ?? '—', basis: basisName };
        return lapse ? t('summaryExpiryFixedLapse', values) : t('summaryExpiryFixedPaid', values);
      }
    }
  };
  /** How short a credit's life can be under a fixed date, and what happens to one that is approved too late for it. */
  const fixedLife = (basis: ReplacementCreditDraft['expiryBasis'], date: string, leapDay: boolean) =>
    [
      t('lifeFixed', { basis: basisNames[basis], date }),
      ...(basis === 'approval_date' ? [] : [t('lifeFixedLate')]),
      ...(leapDay ? [t('lifeFixedLeap', { date, instead: formatDayAndMonth(2, 28, locale) })] : []),
    ].join(' ');
  const life =
    draft.expiryUnit !== 'fixed_date'
      ? t('lifeSame', { basis: basisName })
      : fixedDate === null
        ? ''
        : fixedLife(draft.expiryBasis, fixedDate, draft.expiryFixedMonth === 2 && draft.expiryFixedDay === 29);
  const longestLife = longest(
    (Object.keys(basisNames) as (keyof typeof basisNames)[]).map((basis) => fixedLife(basis, longest(MONTHS.map((month) => formatDayAndMonth(month, 29, locale))), true)),
  );
  const mayAsk = requests?.mayAsk ?? 0;
  /** The date a change starts on, else the rules in force: in one line when they are still two steps, else since when they apply. */
  const conversionSummary = () => {
    const startsOn = effectiveStartsOn(tables, rules.current);
    if (startsOn) return t('summaryVersionFrom', { date: formatDmy(startsOn) });
    const steps = twoStepMinutes(rules.current);
    if (steps) return t('summaryConversion', { half: duration(steps.halfDayMinutes), full: duration(steps.fullDayMinutes) });
    const since = conversionVersionOn(conversion.versions, conversion.today).startsOn;
    return since ? t('summaryVersionFrom', { date: formatDmy(since) }) : t('summaryOwnTables');
  };
  const summaries: Record<ReplacementCreditSection, string> = {
    conversion: conversionSummary(),
    expiry: expirySummary(),
    carryForward: draft.carryForwardAtYearEnd ? t('summaryCarryYes') : t('summaryCarryNo'),
    requests: draft.employeeRequestEnabled ? t('summaryRequestsOn', { count: mayAsk }) : t('summaryRequestsOff'),
  };
  const titles: Record<ReplacementCreditSection, [string, string]> = {
    conversion: [t('conversionTitle'), t('conversionBody')],
    expiry: [t('expiryTitle'), t('expiryBody')],
    carryForward: [t('carryTitle'), t('carryBody')],
    requests: [t('requestsTitle'), t('requestsBody')],
  };

  const problemOf = (name: ReplacementCreditSettingName) => problems.find((p) => p.field === name);
  const numberBox = (name: ReplacementCreditNumberName, label: string) => {
    const { min, max } = REPLACEMENT_CREDIT_NUMBERS[name];
    const problem = problemOf(name);
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${formId}-${name}`} className="text-xs font-medium text-muted-foreground">
          {label}
        </label>
        <input
          id={`${formId}-${name}`}
          name={name}
          inputMode="numeric"
          autoComplete="off"
          value={draft[name]}
          onChange={(e) => set(name, e.target.value)}
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${formId}-${name}-limits`}
          className={cn(inputCls, 'scroll-my-40', problem && 'border-destructive')}
        />
        {/* Always here, so a problem changes the words and the colour, never the height. */}
        <span id={`${formId}-${name}-limits`} className={cn('text-xs', problem ? 'text-destructive' : 'text-muted-foreground')}>
          {t('limits', { min, max })}
        </span>
      </div>
    );
  };
  /** The fixed calendar date: two lists in the place of the count box, as tall as it. A day the month does not have is said at
   *  once, since both parts are always complete; Save refuses it as well. */
  const fixedDateBox = () => {
    const part = (name: 'expiryFixedDay' | 'expiryFixedMonth', label: string, options: [number, string][]) => (
      <select
        id={`${formId}-${name}`}
        name={name}
        aria-label={label}
        value={draft[name] ?? ''}
        onChange={(e) => set(name, Number(e.target.value))}
        aria-invalid={fixedDate === null ? true : undefined}
        aria-describedby={`${formId}-fixed-date-limits`}
        className={cn(inputCls, 'scroll-my-40', fixedDate === null && 'border-destructive')}
      >
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    );
    return (
      <div role="group" aria-label={t('fixedDate')} className="flex flex-col gap-1.5">
        <label htmlFor={`${formId}-expiryFixedDay`} className="text-xs font-medium text-muted-foreground">
          {t('fixedDate')}
        </label>
        <div className="grid grid-cols-[2fr_3fr] gap-2">
          {part('expiryFixedDay', t('fixedDay'), DAYS.map((day) => [day, String(day)]))}
          {part('expiryFixedMonth', t('fixedMonth'), MONTHS.map((month) => [month, format.dateTime(new Date(Date.UTC(2024, month - 1, 1)), { month: 'long', timeZone: 'UTC' })]))}
        </div>
        <span id={`${formId}-fixed-date-limits`} className={cn('text-xs', fixedDate === null ? 'text-destructive' : 'text-muted-foreground')}>
          {fixedDate === null ? t('fixedDateBad') : t('fixedDateHint')}
        </span>
      </div>
    );
  };
  const select = <K extends 'expiryBasis' | 'expiryUnit' | 'onExpiry'>(name: K, label: string, options: [ReplacementCreditDraft[K], string][]) => (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <select name={name} value={draft[name]} onChange={(e) => set(name, e.target.value as ReplacementCreditDraft[K])} className={inputCls}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const checkbox = (
    name: 'extendedHoursEnabled' | 'allowFirstScheduleEligible' | 'carryForwardAtYearEnd' | 'employeeRequestEnabled',
    label: string,
    hint: string,
  ) => (
    <label className="flex items-start gap-2.5">
      <input type="checkbox" name={name} checked={draft[name]} onChange={(e) => set(name, e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-primary" />
      <span>
        <span className="text-sm font-medium text-foreground">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );

  const bodies: Record<ReplacementCreditSection, ReactNode> = {
    conversion: (
      <div className="space-y-4">
        <ConversionTablesEditor
          draft={tables}
          current={rules.current}
          earliest={rules.earliest}
          dateProblem={dateProblem}
          dateNeeded={!readTables.ok || readTables.conversion.startsOn !== null}
          onChange={setConversion}
        />
        <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-4">
          {numberBox('extendedBreakMinutes', tf('extendedBreak'))}
          {numberBox('extendedGraceMinutes', tf('extendedGrace'))}
        </div>
        <p className="text-xs text-muted-foreground">{t('deductionsHint')}</p>
        {checkbox('extendedHoursEnabled', tf('extendedEnabledLabel'), tf('extendedEnabledHint'))}
        {checkbox('allowFirstScheduleEligible', tf('allowEligibleLabel'), tf('allowEligibleHint'))}
      </div>
    ),
    expiry: (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {select('expiryBasis', tf('expiryBasis'), [
            ['approval_date', tf('expiryBasisApproval')],
            ['worked_date', tf('expiryBasisWorked')],
            ['applied_date', tf('expiryBasisApplied')],
          ])}
          {select('expiryUnit', tf('expiryUnit'), [
            ['days', tf('expiryUnitDays')],
            ['months', tf('expiryUnitMonths')],
            ['fixed_date', tf('expiryUnitFixed')],
          ])}
          {draft.expiryUnit === 'days'
            ? numberBox('expiryDays', tf('expiryDays'))
            : draft.expiryUnit === 'months'
              ? numberBox('expiryMonths', tf('expiryMonths'))
              : fixedDateBox()}
          {select('onExpiry', tf('onExpiry'), [
            ['convert_to_pay', tf('expiryConvertToPay')],
            ['lapse', tf('expiryLapse')],
          ])}
        </div>
        <div className="grid text-xs text-muted-foreground">
          {/* The longest sentence this place can hold, unseen: it keeps the height whatever is chosen. */}
          <span aria-hidden className="invisible [grid-area:1/1]">
            {longestLife}
          </span>
          <span className="[grid-area:1/1]" data-testid="replacement-credit-life">
            {life}
          </span>
        </div>
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          <li>{tf('expiryBasisApprovalHint')}</li>
          <li>{tf('expiryBasisWorkedHint')}</li>
          <li>{tf('expiryBasisAppliedHint')}</li>
        </ul>
        <p className="text-xs text-muted-foreground">{tf('expiryHint')}</p>
      </div>
    ),
    carryForward: checkbox('carryForwardAtYearEnd', tf('carryForwardLabel'), tf('carryForwardHint')),
    requests: (
      <div className="space-y-4">
        {checkbox('employeeRequestEnabled', t('requestsSwitch'), t('requestsSwitchHint'))}
        {requests ? (
          <div className="flex flex-wrap items-center justify-between gap-3 pl-6">
            <div className="min-w-0 flex-1 basis-64">
              <p className="text-sm text-foreground [overflow-wrap:anywhere]" data-testid="replacement-request-choice">
                {choice.view(requests.selection)}
              </p>
              <p className="text-xs text-muted-foreground" data-testid="replacement-request-number">
                {draft.employeeRequestEnabled
                  ? t('mayAskToday', { count: requests.mayAsk, total: requests.active })
                  : t('couldAsk', { count: requests.mayAsk, total: requests.active })}
              </p>
            </div>
            <RequestSelectionButtons
              companyId={company.id}
              companyName={company.name}
              selection={requests.selection}
              mayAsk={requests.mayAsk}
              filterFields={filterFields}
            />
          </div>
        ) : null}
        <p className="pl-6 text-xs text-muted-foreground">{t('requestsChecked')}</p>
      </div>
    ),
  };

  const status =
    phase === 'saving'
      ? t('saving')
      : badTables.length > 0 && !readTables.ok
        ? t('fixProblems', { count: badTables.reduce((n, day) => n + readTables.problems[day], 0), tables: badTables.map((day) => dayNames[day]).join(', ') })
        : phase === 'saved' && changed === 0
          ? t('saved')
          : changed > 0
            ? t('unsaved', { count: changed })
            : t('noChanges');
  const pending = requests?.pendingRequests ?? 0;
  const refusal = message ?? use.error;
  const note = refusal ? { text: refusal, close: () => { setMessage(null); use.clear(); } } : null;

  return (
    <form
      ref={form}
      noValidate
      className="flex flex-1 flex-col space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {(Object.keys(REPLACEMENT_CREDIT_SECTIONS) as ReplacementCreditSection[]).map((section, i) => (
        // The theme draws a card that holds a table without an outline. These four are one list, so all keep theirs.
        <Card key={section} className="atelier:rounded-xl! atelier:border-border!" data-testid={`replacement-credit-section-${section}`}>
          <h2>
            <button
              type="button"
              aria-expanded={open[section]}
              aria-controls={`${formId}-${section}`}
              onClick={() => setOpen((o) => ({ ...o, [section]: !o[section] }))}
              className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left monolith:px-0"
            >
              <span className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-4">
                <span className="block min-w-0 sm:flex-1">
                  <span className="block text-sm font-semibold text-foreground">{t('sectionTitle', { number: i + 1, title: titles[section][0] })}</span>
                  <span className="block text-xs font-normal text-muted-foreground">{titles[section][1]}</span>
                </span>
                {/* One line in a fixed space whatever it says (under the title on a phone): a longer summary is cut here and
                    read in full on hover. */}
                <span
                  className="block truncate text-xs font-normal text-muted-foreground max-sm:mt-1 sm:w-1/2 sm:shrink-0 sm:text-right"
                  title={summaries[section]}
                  data-testid={`replacement-credit-summary-${section}`}
                >
                  {summaries[section]}
                </span>
              </span>
              <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open[section] && 'rotate-180')} />
            </button>
          </h2>
          <div id={`${formId}-${section}`} hidden={!open[section]} className="border-t border-border px-4 py-4 monolith:px-0">
            {bodies[section]}
          </div>
        </Card>
      ))}
      <p className="px-1 text-xs text-muted-foreground">{tf('footnote')}</p>

      <div
        {...{ [FLOATING_BAR_ATTR]: '' }}
        className="sticky bottom-3 z-30 mt-auto rounded-[1.25rem] border border-border bg-card/95 px-4 py-3 shadow-[var(--shadow-card)] backdrop-blur"
        data-testid="replacement-credit-bar"
      >
        {note ? (
          <div
            role="alert"
            className="absolute inset-x-0 bottom-full mb-2 flex items-start gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm shadow-[var(--shadow-card)]"
            data-testid="replacement-credit-note"
          >
            <p className="min-w-0 flex-1 text-destructive">{note.text}</p>
            <button type="button" aria-label={t('closeNote')} className="shrink-0 text-muted-foreground hover:text-foreground" onClick={note.close}>
              <X aria-hidden className="size-4" />
            </button>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
            {/* A fixed width: the links beside it stay where they are whatever it says. */}
            <span
              role="status"
              title={status}
              className={cn('w-full truncate text-sm sm:w-80', badTables.length > 0 ? 'text-destructive' : 'text-muted-foreground')}
              data-testid="replacement-credit-status"
            >
              {status}
            </span>
            <button type="button" className={linkCls} onClick={() => setHistory(true)} data-testid="replacement-credit-history-open">
              {t('history')}
            </button>
            <button type="button" className={linkCls} onClick={use.ask} disabled={use.busy} data-testid="replacement-credit-stop">
              {t('stop')}
            </button>
          </div>
          <div className="flex gap-2">
            <button type="button" className={cn(btnGhost, 'disabled:opacity-50')} onClick={cancel} disabled={changed === 0 || phase === 'saving'}>
              {t('cancel')}
            </button>
            <button type="submit" className={btnPrimary} disabled={changed === 0 || badTables.length > 0 || phase === 'saving'}>
              {t('save')}
            </button>
          </div>
        </div>
      </div>

      {history ? <ChangeHistoryDrawer companyId={company.id} companyName={company.name} filterFields={filterFields} onClose={() => setHistory(false)} /> : null}
      {use.asking ? (
        <ConfirmDialog
          title={t('stopTitle', { company: company.name })}
          description={[
            t('stopBody'),
            requests?.pendingCapped ? t('stopPendingMany', { count: pending }) : pending > 0 ? t('stopPending', { count: pending }) : t('stopPendingNone'),
            ...(changed > 0 ? [t('stopUnsaved')] : []),
          ].join(' ')}
          confirmLabel={t('stop')}
          onConfirm={() => use.set(false)}
          onCancel={use.cancel}
        />
      ) : null}
    </form>
  );
}
