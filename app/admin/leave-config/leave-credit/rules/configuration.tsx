'use client';

/**
 * cc6006e7 stage 1 · LEAVE > SETTINGS > REPLACEMENT CREDIT CONFIGURATION for ONE company: three sections that open and
 * close, a summary on each, and one Save for all of them in a bar that stays in view.
 *
 * 29246f3d revision 3 · a length of time is typed in HOURS and sent in whole minutes; a box HR did not touch sends the stored
 * minutes (`readReplacementCreditDraft`). Carry forward left the page: a credit ends on its own expiry date.
 *
 * EVERY SETTING IS SENT ON EVERY SAVE, from the draft held here, so a closed section saves exactly what it holds. Sections
 * stay mounted when closed (`hidden`). Three things are never part of Save, because each is an action or a panel of its own:
 * whether the company uses Replacement Credit, who may ask, and automatic credits on approval (no switch here any more; a
 * company that has it on keeps it).
 *
 * THE PAGE HOLDS STILL. A summary and the bar's status change their words inside a space of fixed size; the line under a box
 * is always there, in the space of the longest thing it can say; what is said about the expiry unit stands in the space
 * of the longest thing it can say, so changing the unit moves nothing; a refusal is written on a note over the bar, which
 * takes no room; the bar stands at the foot of the window however short the sections are, so opening one never moves Save.
 * After a save the page below the frame is drawn again and this component keeps its state. Measured in a real browser:
 * test/cc6006e7-replacement-credit-rendered.test.ts.
 *
 * The page passes plain data and gives this a `key` per company, so nothing typed for one company can reach another. Several
 * companies at once are several-companies.tsx; what the two pages share is setting-fields.tsx.
 */
import { useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Card, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import { useCreditHours } from '@/components/leave/credit-hours';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDayAndMonth } from '@/lib/hr-date';
import { REPLACEMENT_REQUEST_SECTION_ID } from '@/lib/replacement-availability';
import { isRealMonthDay } from '@/lib/replacement-credit-expiry';
import {
  REPLACEMENT_CREDIT_SECTIONS,
  countReplacementCreditChanges,
  effectiveReplacementCreditDraft,
  minutesFromHours,
  readReplacementCreditDraft,
  rebaseReplacementCreditDraft,
  replacementCreditDraft,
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
import { RequestSelectionButtons } from './request-selection';
import {
  ConfigurationFrame,
  DAYS,
  HeldLine,
  MONTHS,
  NumberBox,
  SaveBar,
  SettingsSection,
  goToProblems,
  longest,
  useExpirySummary,
  useNumberLines,
  type BarNote,
  type CompanyChoice,
  type OpenSections,
} from './setting-fields';

const linkCls = 'text-sm text-primary underline underline-offset-4 hover:no-underline disabled:opacity-50';

export type ReplacementCreditConfigurationProps = {
  title: string;
  description: ReactNode;
  /** The Leave settings map, drawn by the page between the heading and the sections. */
  map: ReactNode;
  company: { id: string; name: string };
  /** Every company the list offers. */
  companies: CompanyChoice[];
  /** The company uses Replacement Credit. */
  inUse: boolean;
  settings: ReplacementCreditSettings;
  version: string;
  /** Section 4's choice and numbers. Null only for a company that never had settings. */
  requests: ReplacementRequestOverview | null;
  filterFields: SelectionFilterField[];
};

export function ReplacementCreditConfiguration(props: ReplacementCreditConfigurationProps) {
  const { title, description, map, company, companies, inUse } = props;
  const [unsaved, setUnsaved] = useState(0);
  return (
    <ConfigurationFrame title={title} description={description} map={map} companies={companies} chosen={[company.id]} unsaved={unsaved}>
      {inUse ? <Sections {...props} onUnsaved={setUnsaved} /> : <NotInUse {...props} />}
    </ConfigurationFrame>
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

// ── The three sections ──────────────────────────────────────────────────────────────────────────────────────────────

type Phase = 'idle' | 'saving' | 'saved' | 'failed';

function Sections({
  company,
  settings,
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
  const hours = useCreditHours();
  const expirySummary = useExpirySummary();
  const lines = useNumberLines();

  const drawn = useMemo(() => replacementCreditDraft(settings), [settings]);
  const [saved, setSaved] = useState({ version, settings, draft: drawn });
  const [draft, setDraft] = useState(drawn);
  const [seen, setSeen] = useState(version);
  const [open, setOpen] = useState<OpenSections>({ conversion: false, expiry: false, requests: true });
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [problems, setProblems] = useState<ReplacementCreditProblem[]>([]);
  const [history, setHistory] = useState(false);
  const use = useInUse(company.id);

  // The page was drawn again. After this form's own save it already holds that version; otherwise someone else saved, and
  // HR's own edits are kept on top of the newer settings.
  if (version !== seen) {
    setSeen(version);
    if (version !== saved.version) {
      setDraft(rebaseReplacementCreditDraft(draft, saved.draft, drawn));
      setSaved({ version, settings, draft: drawn });
    }
  }

  const now = effectiveReplacementCreditDraft(draft, saved.draft);
  const changed = countReplacementCreditChanges(draft, saved.draft);
  // The heading's company list asks before it leaves unsaved changes behind.
  useEffect(() => onUnsaved(changed), [changed, onUnsaved]);
  // 2af612d5 — a link names the section it opens. The page arrives in pieces, so the browser looks for the section before
  // it is here and stays at the top.
  useEffect(() => {
    if (window.location.hash === `#${REPLACEMENT_REQUEST_SECTION_ID}`) document.getElementById(REPLACEMENT_REQUEST_SECTION_ID)?.scrollIntoView();
  }, []);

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
    setProblems((list) => list.filter((p) => p.field !== name && !(p.code === 'order' && name === 'extendedHalfDayMinutes')));
  };

  /** Nothing was saved: open the section that holds the first problem and go to its box. */
  const refuse = (text: string, list: ReplacementCreditProblem[]) => {
    setPhase('failed');
    setMessage(text);
    setProblems(list);
    goToProblems(form, setOpen, list);
  };

  const save = async () => {
    if (phase === 'saving' || changed === 0) return;
    const read = readReplacementCreditDraft(now, saved.settings);
    if (!read.ok) {
      refuse(t('errorCheckBoxes'), read.problems);
      return;
    }
    setPhase('saving');
    setMessage(null);
    setWarning(null);
    const res = await saveReplacementCreditSettingsAction({ companyId: company.id, version: saved.version, settings: read.settings });
    if (!res.ok) {
      refuse(res.error, res.problems ?? []);
      return;
    }
    const stored = replacementCreditDraft(read.settings);
    setSaved({ version: res.version, settings: read.settings, draft: stored });
    // What HR typed while the save ran stays, as a new unsaved change.
    setDraft((d) => rebaseReplacementCreditDraft(d, now, stored));
    setProblems([]);
    setWarning(res.warning);
    setPhase('saved');
    redrawPageKeepingFrame(router);
  };

  const cancel = () => {
    setDraft(saved.draft);
    setProblems([]);
    setPhase('idle');
    setMessage(null);
  };

  const duration = (typed: string) => {
    const minutes = minutesFromHours(typed);
    return minutes === null ? '—' : hours(minutes);
  };
  const basisNames = { approval_date: tf('expiryBasisApproval'), worked_date: tf('expiryBasisWorked'), applied_date: tf('expiryBasisApplied') };
  const basisName = basisNames[draft.expiryBasis];
  /** Null while the two lists name a day the month does not have. */
  const fixedDate = isRealMonthDay(draft.expiryFixedMonth, draft.expiryFixedDay) ? formatDayAndMonth(draft.expiryFixedMonth!, draft.expiryFixedDay!, locale) : null;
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
  const summaries: Record<ReplacementCreditSection, string> = {
    conversion: t('summaryConversion', { half: duration(draft.extendedHalfDayMinutes), full: duration(draft.extendedFullDayMinutes) }),
    expiry: expirySummary({
      unit: draft.expiryUnit,
      count: Number(draft.expiryUnit === 'days' ? draft.expiryDays : draft.expiryMonths) || 0,
      date: fixedDate ?? '—',
      basis: basisName,
      onExpiry: draft.onExpiry,
    }),
    requests: draft.employeeRequestEnabled ? t('summaryRequestsOn', { count: mayAsk }) : t('summaryRequestsOff'),
  };
  const titles: Record<ReplacementCreditSection, [string, string]> = {
    conversion: [t('conversionTitle'), t('conversionBody')],
    expiry: [t('expiryTitle'), t('expiryBody')],
    requests: [t('requestsTitle'), t('requestsBody')],
  };

  const problemOf = (name: ReplacementCreditSettingName) => problems.find((p) => p.field === name);
  const numberBox = (name: ReplacementCreditNumberName, label: string) => {
    const problem = problemOf(name);
    const line = lines(name, draft[name], problem);
    return (
      <NumberBox
        id={`${formId}-${name}`}
        name={name}
        label={label}
        value={draft[name]}
        onChange={(typed) => set(name, typed)}
        refused={problem !== undefined}
        line={line.refusal ?? line.partOfAnHour ?? line.limits}
        longestLine={longest([line.longestRefusal, line.longestPart])}
      />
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
  const select = <K extends 'accrualBasis' | 'expiryBasis' | 'expiryUnit' | 'onExpiry'>(name: K, label: string, options: [ReplacementCreditDraft[K], string][]) => (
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
    name: 'extendedHoursEnabled' | 'allowFirstScheduleEligible' | 'employeeRequestEnabled',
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
        <div className="grid gap-4 sm:grid-cols-2">
          {select('accrualBasis', tf('accrualBasis'), [
            ['hours_worked', tf('basisHoursWorked')],
            ['premium_equivalent', tf('basisPremiumEquivalent')],
          ])}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {numberBox('extendedHalfDayMinutes', tf('extendedHalfDay'))}
          {numberBox('extendedFullDayMinutes', tf('extendedFullDay'))}
          {numberBox('extendedBreakMinutes', tf('extendedBreak'))}
          {numberBox('extendedGraceMinutes', tf('extendedGrace'))}
        </div>
        <p className="text-xs text-muted-foreground">{tf('extendedHint')}</p>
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
        <HeldLine longestLine={longestLife} testId="replacement-credit-life">
          {life}
        </HeldLine>
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          <li>{tf('expiryBasisApprovalHint')}</li>
          <li>{tf('expiryBasisWorkedHint')}</li>
          <li>{tf('expiryBasisAppliedHint')}</li>
        </ul>
        <p className="text-xs text-muted-foreground">{tf('expiryHint')}</p>
        <p className="text-xs text-muted-foreground" data-testid="replacement-credit-own-date">
          {t('expiryOwnDate', { fixed: tf('expiryUnitFixed'), date: formatDayAndMonth(12, 31, locale) })}
        </p>
      </div>
    ),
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
      : phase === 'saved' && changed === 0
        ? t('saved')
        : changed > 0
          ? t('unsaved', { count: changed })
          : t('noChanges');
  const pending = requests?.pendingRequests ?? 0;
  const refusal = message ?? use.error;
  const note: BarNote = refusal
    ? { text: refusal, refusal: true, close: () => { setMessage(null); use.clear(); } }
    : warning
      ? { text: warning, refusal: false, close: () => setWarning(null) }
      : null;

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
        <SettingsSection
          key={section}
          id={`${formId}-${section}`}
          section={section}
          number={i + 1}
          title={titles[section][0]}
          body={titles[section][1]}
          summary={summaries[section]}
          open={open[section]}
          onToggle={() => setOpen((o) => ({ ...o, [section]: !o[section] }))}
        >
          {bodies[section]}
        </SettingsSection>
      ))}
      <p className="px-1 text-xs text-muted-foreground">{tf('footnote')}</p>

      <SaveBar
        note={note}
        status={status}
        statusWidth="w-44"
        links={
          <>
            <button type="button" className={linkCls} onClick={() => setHistory(true)} data-testid="replacement-credit-history-open">
              {t('history')}
            </button>
            <button type="button" className={linkCls} onClick={use.ask} disabled={use.busy} data-testid="replacement-credit-stop">
              {t('stop')}
            </button>
          </>
        }
      >
        <button type="button" className={cn(btnGhost, 'disabled:opacity-50')} onClick={cancel} disabled={changed === 0 || phase === 'saving'}>
          {t('cancel')}
        </button>
        <button type="submit" className={btnPrimary} disabled={changed === 0 || phase === 'saving'}>
          {t('save')}
        </button>
      </SaveBar>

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
