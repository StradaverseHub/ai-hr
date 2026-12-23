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
 * always written under it and only change colour when they are broken; a refusal is written on a note over the bar, which
 * takes no room; the bar stands at the foot of the window however short the sections are, so opening one never moves Save.
 * After a save the page below the frame is drawn again and this component keeps its state. Measured in a real browser:
 * test/cc6006e7-replacement-credit-rendered.test.ts.
 *
 * The page passes plain data and gives this a `key` per company, so nothing typed for one company can reach another.
 */
import { useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ChevronDown, X } from 'lucide-react';
import { Card, PageHeader, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { FLOATING_BAR_ATTR } from '@/components/ui/fit-to-view';
import { useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import { CompanyFilterSelect } from '@/components/company-filter-select';
import type { SelectionFilterField } from '@/components/employee-selection-drawer';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import {
  REPLACEMENT_CREDIT_NUMBERS,
  REPLACEMENT_CREDIT_SECTIONS,
  REPLACEMENT_CREDIT_SETTING_NAMES,
  hoursAndMinutes,
  readReplacementCreditDraft,
  rebaseReplacementCreditDraft,
  replacementCreditDraft,
  replacementCreditSectionOf,
  sameReplacementCreditValue,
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

/** The count of the unit HR did not choose is not on screen, so it is sent as stored and is never an unsaved change. */
const effective = (draft: ReplacementCreditDraft, saved: ReplacementCreditDraft): ReplacementCreditDraft =>
  draft.expiryUnit === 'days' ? { ...draft, expiryMonths: saved.expiryMonths } : { ...draft, expiryDays: saved.expiryDays };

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
  const router = useRouter();
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const choice = useChoiceText(filterFields);

  const drawn = useMemo(() => replacementCreditDraft(settings), [settings]);
  const [saved, setSaved] = useState({ version, draft: drawn });
  const [draft, setDraft] = useState(drawn);
  const [seen, setSeen] = useState(version);
  const [open, setOpen] = useState<Record<ReplacementCreditSection, boolean>>({ conversion: false, expiry: false, carryForward: false, requests: true });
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
      setSaved({ version, draft: drawn });
    }
  }

  const now = effective(draft, saved.draft);
  const changed = REPLACEMENT_CREDIT_SETTING_NAMES.filter((name) => !sameReplacementCreditValue(name, now[name], saved.draft[name])).length;
  // The heading's company list asks before it leaves unsaved changes behind.
  useEffect(() => onUnsaved(changed), [changed, onUnsaved]);

  const set = <K extends ReplacementCreditSettingName>(name: K, value: ReplacementCreditDraft[K]) => {
    setDraft((d) => ({ ...d, [name]: value }));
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
    const first = list[0];
    if (!first) return;
    setOpen((o) => list.reduce((acc, p) => ({ ...acc, [replacementCreditSectionOf(p.field)]: true }), o));
    window.setTimeout(() => {
      const box = form.current?.elements.namedItem(first.field) as HTMLElement | null;
      box?.focus({ preventScroll: true });
      // Its scroll margin keeps it clear of the bar; a box already in view does not move the page.
      box?.scrollIntoView({ block: 'nearest' });
    }, 0);
  };

  const save = async () => {
    if (phase === 'saving' || changed === 0) return;
    const read = readReplacementCreditDraft(now);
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
    setSaved({ version: res.version, draft: stored });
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
    if (!/^\d+$/.test(typed.trim())) return '—';
    const { hours, minutes } = hoursAndMinutes(Number(typed));
    return hours === 0 ? t('durationMinutes', { minutes }) : minutes === 0 ? t('durationHours', { hours }) : t('durationBoth', { hours, minutes });
  };
  const basisName = { approval_date: tf('expiryBasisApproval'), worked_date: tf('expiryBasisWorked'), applied_date: tf('expiryBasisApplied') }[draft.expiryBasis];
  const count = Number(draft.expiryUnit === 'days' ? draft.expiryDays : draft.expiryMonths) || 0;
  const mayAsk = requests?.mayAsk ?? 0;
  const summaries: Record<ReplacementCreditSection, string> = {
    conversion: t('summaryConversion', { half: duration(draft.extendedHalfDayMinutes), full: duration(draft.extendedFullDayMinutes) }),
    expiry:
      draft.expiryUnit === 'days'
        ? draft.onExpiry === 'lapse'
          ? t('summaryExpiryDaysLapse', { count, basis: basisName })
          : t('summaryExpiryDaysPaid', { count, basis: basisName })
        : draft.onExpiry === 'lapse'
          ? t('summaryExpiryMonthsLapse', { count, basis: basisName })
          : t('summaryExpiryMonthsPaid', { count, basis: basisName }),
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
          {problem?.code === 'order' ? t('limitsOrder') : t('limits', { min, max })}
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
          ])}
          {draft.expiryUnit === 'days' ? numberBox('expiryDays', tf('expiryDays')) : numberBox('expiryMonths', tf('expiryMonths'))}
          {select('onExpiry', tf('onExpiry'), [
            ['convert_to_pay', tf('expiryConvertToPay')],
            ['lapse', tf('expiryLapse')],
          ])}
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
      : phase === 'saved' && changed === 0
        ? t('saved')
        : changed > 0
          ? t('unsaved', { count: changed })
          : t('noChanges');
  const pending = requests?.pendingRequests ?? 0;
  const refusal = message ?? use.error;
  const note = refusal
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
        <Card key={section} data-testid={`replacement-credit-section-${section}`}>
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
            role={note.refusal ? 'alert' : 'status'}
            className="absolute inset-x-0 bottom-full mb-2 flex items-start gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm shadow-[var(--shadow-card)]"
            data-testid="replacement-credit-note"
          >
            <p className={cn('min-w-0 flex-1', note.refusal ? 'text-destructive' : 'text-amber-700 dark:text-amber-300')}>{note.text}</p>
            <button type="button" aria-label={t('closeNote')} className="shrink-0 text-muted-foreground hover:text-foreground" onClick={note.close}>
              <X aria-hidden className="size-4" />
            </button>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
            {/* A fixed width: the links beside it stay where they are whatever it says. */}
            <span role="status" title={status} className="w-44 truncate text-sm text-muted-foreground" data-testid="replacement-credit-status">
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
            <button type="submit" className={btnPrimary} disabled={changed === 0 || phase === 'saving'}>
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
