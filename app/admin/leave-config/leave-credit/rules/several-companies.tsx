'use client';

/**
 * 29246f3d stage 2 · REPLACEMENT CREDIT CONFIGURATION FOR SEVERAL COMPANIES at once. One company ticked is configuration.tsx.
 *
 * Every setting shows the one value all the companies have, or "Different" with what each of them has. ONLY WHAT HR CHANGES IS
 * SAVED, in all of them or in none (lib/replacement-credit-companies.ts): `touched` holds the changes apart from the settings
 * the page was drawn with, so nothing HR left alone can be sent. Before it saves, the page lists the companies with the old
 * value and the new one.
 *
 * The companies that do not use Replacement Credit are named in a card of their own, where they start together. Stop, Change
 * history and who may ask stay with one company at a time.
 *
 * THE PAGE HOLDS STILL, by the parts it shares with the page of one company (setting-fields.tsx). A switch is a list with On
 * and Off here, because a tick box has no way to say "Different".
 */
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Card, btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { companiesQuery } from '@/lib/company-filter';
import { formatDayAndMonth } from '@/lib/hr-date';
import { isRealMonthDay } from '@/lib/replacement-credit-expiry';
import {
  commonReplacementCreditValue,
  countReplacementCreditTouched,
  effectiveReplacementCreditTouched,
  readReplacementCreditTouched,
  withReplacementCreditChanges,
  type ReplacementCreditChanges,
  type ReplacementCreditCompanySettings,
  type ReplacementCreditPlanLine,
  type ReplacementCreditTouched,
} from '@/lib/replacement-credit-companies';
import {
  REPLACEMENT_CREDIT_SECTIONS,
  hoursText,
  isReplacementCreditHours,
  minutesFromHours,
  sameReplacementCreditValue,
  type ReplacementCreditDraft,
  type ReplacementCreditNumberName,
  type ReplacementCreditProblem,
  type ReplacementCreditSection,
  type ReplacementCreditSettingName,
  type ReplacementCreditSettings,
} from '@/lib/replacement-credit-settings';
import { useCreditHours } from '@/components/leave/credit-hours';
import { cn } from '@/lib/utils';
import { saveReplacementCreditCompaniesAction, setReplacementCreditInUseAction } from './actions';
import { useFieldLabel, useFieldValue } from './change-history';
import {
  ChangedDot,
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

/** `requestsOn`: its employees could ask before it stopped, so they may ask again as soon as it starts. */
export type CompanyNotInUse = { id: string; name: string; requestsOn: boolean };

export type ReplacementCreditSeveralCompaniesProps = {
  title: string;
  description: ReactNode;
  map: ReactNode;
  /** Every company the list offers. */
  companies: CompanyChoice[];
  /** The ones ticked that use Replacement Credit: a save is for these. */
  inUse: ReplacementCreditCompanySettings[];
  /** The ones ticked that do not. */
  notInUse: CompanyNotInUse[];
};

export function ReplacementCreditSeveralCompanies({ title, description, map, companies, inUse, notInUse }: ReplacementCreditSeveralCompaniesProps) {
  const t = useTranslations('admin.replacementCreditConfig');
  const [unsaved, setUnsaved] = useState(0);
  const chosen = new Set([...inUse, ...notInUse].map((c) => c.id));
  const saves = inUse.length === 0 ? description : notInUse.length ? t('severalBodyInUse', { count: inUse.length }) : t('severalBody', { count: inUse.length });
  return (
    <ConfigurationFrame title={title} description={saves} map={map} companies={companies} chosen={companies.filter((c) => chosen.has(c.id)).map((c) => c.id)} unsaved={unsaved}>
      {notInUse.length ? <NotInUseTogether companies={notInUse} /> : null}
      {inUse.length ? <Sections companies={inUse} onUnsaved={setUnsaved} /> : null}
    </ConfigurationFrame>
  );
}

// ── The ones that do not use it ────────────────────────────────────────────────────────────────────────────────────

function NotInUseTogether({ companies }: { companies: CompanyNotInUse[] }) {
  const t = useTranslations('admin.replacementCreditConfig');
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, startTransition] = useTransition();
  const asked = companies.filter((c) => c.requestsOn);
  const names = (list: CompanyNotInUse[]) => list.map((c) => c.name).join(', ');
  const start = () => {
    setAsking(false);
    setError(null);
    startTransition(async () => {
      const res = await setReplacementCreditInUseAction({ companyIds: companies.map((c) => c.id), inUse: true });
      if (!res.ok) setError(res.error);
      else redrawPageKeepingFrame(router);
    });
  };
  return (
    <Card className="p-4" data-testid="replacement-credit-not-in-use">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{t('severalOffTitle', { companies: names(companies) })}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('severalOffBody', { count: companies.length })}</p>
        </div>
        <button type="button" className={btnPrimary} onClick={() => setAsking(true)} disabled={busy} data-testid="replacement-credit-start">
          {t('start')}
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {asking ? (
        <ConfirmDialog
          title={t('severalStartTitle', { count: companies.length })}
          description={t('startBody')}
          confirmLabel={t('start')}
          variant="default"
          onConfirm={start}
          onCancel={() => setAsking(false)}
        >
          <ul className="mt-3 max-h-[30dvh] list-disc space-y-0.5 overflow-y-auto pl-5 text-sm" data-testid="replacement-credit-starting">
            {companies.map((c) => (
              <li key={c.id}>{c.name}</li>
            ))}
          </ul>
          {asked.length ? <p className="mt-3 text-sm text-muted-foreground">{t('severalStartRequestsOn', { companies: names(asked) })}</p> : null}
        </ConfirmDialog>
      ) : null}
    </Card>
  );
}

// ── The settings of the ones that do ───────────────────────────────────────────────────────────────────────────────

type Phase = 'idle' | 'saving' | 'saved' | 'failed';
type Choice = 'accrualBasis' | 'expiryBasis' | 'expiryUnit' | 'onExpiry';
type Switch = 'extendedHoursEnabled' | 'allowFirstScheduleEligible' | 'employeeRequestEnabled';
/** Differences are written company by company up to this many of them, then as the lowest and the highest, or as counts. */
const NAMED = 3;

const drawnAs = (companies: ReplacementCreditCompanySettings[]) => companies.map((c) => `${c.id}:${c.version}`).join(',');

function Sections({ companies: given, onUnsaved }: { companies: ReplacementCreditCompanySettings[]; onUnsaved: (count: number) => void }) {
  const t = useTranslations('admin.replacementCreditConfig');
  const tf = useTranslations('admin.replacementLeave');
  const locale = useLocale();
  const format = useFormatter();
  const router = useRouter();
  const path = usePathname();
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const hours = useCreditHours();
  const labelOf = useFieldLabel();
  const valueOf = useFieldValue();
  const lines = useNumberLines();
  const expirySummary = useExpirySummary();

  const [held, setHeld] = useState({ drawn: drawnAs(given), companies: given });
  const [touched, setTouched] = useState<ReplacementCreditTouched>({});
  const [open, setOpen] = useState<OpenSections>({ conversion: true, expiry: false, requests: false });
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [problems, setProblems] = useState<ReplacementCreditProblem[]>([]);
  const [asking, setAsking] = useState<{ changes: ReplacementCreditChanges; plan: ReplacementCreditPlanLine[] } | null>(null);

  // The page was drawn again, after this form's own save or someone else's. HR's own changes are kept apart, so they stay.
  if (drawnAs(given) !== held.drawn) setHeld({ drawn: drawnAs(given), companies: given });

  const companies = held.companies;
  const sending = effectiveReplacementCreditTouched(companies, touched);
  const changed = countReplacementCreditTouched(sending);
  useEffect(() => onUnsaved(changed), [changed, onUnsaved]);

  const common = <K extends ReplacementCreditSettingName>(name: K) => commonReplacementCreditValue(companies, name);
  /** What the box shows: HR's change, else the value every company has, else nothing ("Different"). */
  const shown = <K extends ReplacementCreditSettingName>(name: K): ReplacementCreditDraft[K] | undefined => (touched[name] ?? common(name)) as ReplacementCreditDraft[K] | undefined;
  const isChanged = (...names: ReplacementCreditSettingName[]) => names.some((name) => sending[name] !== undefined);

  /** `undefined`: back to what the companies have. */
  const set = <K extends ReplacementCreditSettingName>(name: K, value: ReplacementCreditDraft[K] | undefined) => {
    setTouched((d) => {
      const next: ReplacementCreditTouched = { ...d, [name]: value };
      if (value === undefined) delete next[name];
      // No date all the companies share: start from the most usual one, on screen and unsaved like any other change.
      if (name === 'expiryUnit' && value === 'fixed_date' && [next.expiryFixedDay ?? common('expiryFixedDay'), next.expiryFixedMonth ?? common('expiryFixedMonth')].some((part) => part == null)) {
        next.expiryFixedDay = 31;
        next.expiryFixedMonth = 12;
      }
      return next;
    });
    // A save still running stays "saving": a second one on the same versions would be refused as someone else's change.
    setPhase((p) => (p === 'saving' ? p : 'idle'));
    setMessage(null);
    setProblems((list) => list.filter((p) => p.field !== name && !(p.code === 'order' && name === 'extendedHalfDayMinutes') && !(p.code === 'date' && name === 'expiryFixedMonth')));
  };

  /** Nothing was saved: open the section that holds the first problem and go to its box. */
  const refuse = (text: string, list: readonly ReplacementCreditProblem[]) => {
    setPhase('failed');
    setMessage(text);
    setProblems([...list]);
    goToProblems(form, setOpen, [...list]);
  };

  const review = () => {
    if (phase === 'saving' || changed === 0) return;
    const read = readReplacementCreditTouched(companies, touched);
    if (read.ok) setAsking(read);
    else refuse(read.companies.length ? t('errorInvalidCompanies', { companies: read.companies.join(', ') }) : t('errorCheckBoxes'), read.problems);
  };

  const save = async (changes: ReplacementCreditChanges) => {
    const sent = touched;
    setAsking(null);
    setPhase('saving');
    setMessage(null);
    setWarning(null);
    const res = await saveReplacementCreditCompaniesAction({ versions: companies.map((c) => ({ companyId: c.id, version: c.version })), changes });
    if (!res.ok) {
      refuse(res.error, res.problems ?? []);
      return;
    }
    const versions = new Map(res.versions.map((v) => [v.companyId, v.version]));
    setHeld((h) => ({ ...h, companies: h.companies.map((c) => ({ ...c, version: versions.get(c.id) ?? c.version, settings: withReplacementCreditChanges(c.settings, changes) })) }));
    // What HR changed while the save ran stays, as a new unsaved change.
    setTouched((now) => Object.fromEntries(Object.entries(now).filter(([name, value]) => !sameReplacementCreditValue(name as ReplacementCreditSettingName, value, sent[name as ReplacementCreditSettingName]))) as ReplacementCreditTouched);
    setProblems([]);
    setWarning(res.warning);
    setPhase('saved');
    redrawPageKeepingFrame(router);
  };

  const cancel = () => {
    setTouched({});
    setProblems([]);
    setPhase('idle');
    setMessage(null);
  };

  // ── What stands under a box ──

  const everyone = t('sameInAll', { count: companies.length });
  /** What the companies have now: one value, each company's own, or for many of them the range or how many have which. */
  const spread = (of: (s: ReplacementCreditSettings) => string, amount?: (s: ReplacementCreditSettings) => number): string => {
    const texts = companies.map((c) => of(c.settings));
    if (texts.every((text) => text === texts[0])) return everyone;
    if (companies.length <= NAMED) return companies.map((c, i) => (amount ? t('differentValue', { company: c.name, value: texts[i] }) : t('differentChoice', { company: c.name, value: texts[i] }))).join(', ');
    if (amount) {
      const inOrder = [...companies].sort((a, b) => amount(a.settings) - amount(b.settings));
      return t('limits', { min: of(inOrder[0].settings), max: of(inOrder[inOrder.length - 1].settings) });
    }
    return [...new Set(texts)].map((value) => t('differentCount', { value, count: texts.filter((text) => text === value).length })).join(', ');
  };
  const was = (name: ReplacementCreditSettingName) => (common(name) === undefined ? t('changedWasDifferent') : t('changedWas', { value: valueOf(name, companies[0].settings[name]) }));

  // ── The place beside the expiry unit: a number of days, one of months, a date, or nothing yet ──

  const unit = shown('expiryUnit');
  /** The companies count in another unit now, so what they store for this one is not something they have. */
  const newUnit = isChanged('expiryUnit');
  const dateOf = (s: ReplacementCreditSettings) => (s.expiryFixedMonth && s.expiryFixedDay ? formatDayAndMonth(s.expiryFixedMonth, s.expiryFixedDay, locale) : '—');
  const ends = (s: ReplacementCreditSettings) =>
    s.expiryUnit === 'days' ? t('lengthDays', { count: s.expiryDays }) : s.expiryUnit === 'months' ? t('lengthMonths', { count: s.expiryMonths }) : dateOf(s);
  const noUnitLine = `${companies.length <= NAMED ? `${spread(ends)}. ` : ''}${t('unitFirst')}`;
  const datesNow = spread(dateOf);
  const dateWas = newUnit ? t('fixedDateHint') : datesNow === everyone ? t('changedWas', { value: dateOf(companies[0].settings) }) : t('changedWasDifferent');
  /** The longest line any of the four can have: each keeps this height, so another unit moves nothing. */
  const longestEnd = longest([
    common('expiryUnit') === undefined ? noUnitLine : ends(companies[0].settings),
    common('expiryUnit') === 'fixed_date' ? datesNow : spread((s) => String(s.expiryDays), (s) => s.expiryDays),
    spread((s) => String(s.expiryMonths), (s) => s.expiryMonths),
    dateWas,
    t('changedWasDifferent'),
    was('expiryDays'),
    was('expiryMonths'),
    t('fixedDateBoth'),
    t('fixedDateBad'),
    t('fixedDateHint'),
  ]);

  const problemOf = (name: ReplacementCreditSettingName) => problems.find((p) => p.field === name);
  const numberBox = (name: ReplacementCreditNumberName, label: string) => {
    const problem = problemOf(name);
    const value = shown(name);
    const line = lines(name, value ?? '', problem);
    const inHours = isReplacementCreditHours(name);
    const now = !inHours && newUnit ? line.limits : spread((s) => (inHours ? hoursText(s[name]) : String(s[name])), (s) => s[name]);
    const edited = isChanged(name) && (inHours || !newUnit);
    return (
      <NumberBox
        id={`${formId}-${name}`}
        name={name}
        label={label}
        value={value ?? ''}
        // An empty box where the companies differ is a box nobody filled in: it says "Different" again.
        onChange={(typed) => set(name, typed === '' && common(name) === undefined ? undefined : typed)}
        refused={problem !== undefined}
        line={line.refusal ?? (edited ? [was(name), line.partOfAnHour].filter(Boolean).join(' ') : now)}
        longestLine={longest([line.longestRefusal, `${was(name)} ${line.longestPart}`, now, inHours ? '' : longestEnd])}
        changed={isChanged(name)}
        different={value === undefined ? t('different') : undefined}
      />
    );
  };

  /** The place of the number while the companies count in different units: what each has, and what to do first. */
  const noUnitBox = () => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`${formId}-no-unit`} className="text-xs font-medium text-muted-foreground">
        {t('unitFirstLabel')}
      </label>
      <input id={`${formId}-no-unit`} disabled value={t('different')} aria-describedby={`${formId}-no-unit-limits`} className={cn(inputCls, 'disabled:opacity-60')} />
      <HeldLine id={`${formId}-no-unit-limits`} longestLine={longestEnd}>
        {noUnitLine}
      </HeldLine>
    </div>
  );

  const day = shown('expiryFixedDay') ?? null;
  const month = shown('expiryFixedMonth') ?? null;
  /** Null while the two lists name a day the month does not have, or name none yet. */
  const fixedDate = isRealMonthDay(month, day) ? formatDayAndMonth(month!, day!, locale) : null;
  const fixedDateBox = () => {
    const edited = isChanged('expiryFixedDay', 'expiryFixedMonth');
    const incomplete = day === null || month === null;
    const refused = (edited && !incomplete && fixedDate === null) || problems.some((p) => p.code === 'date');
    const line = refused ? (incomplete ? t('fixedDateBoth') : t('fixedDateBad')) : edited ? dateWas : datesNow;
    const part = (name: 'expiryFixedDay' | 'expiryFixedMonth', label: string, options: [number, string][]) => (
      <select
        id={`${formId}-${name}`}
        name={name}
        aria-label={label}
        value={shown(name) ?? ''}
        onChange={(e) => set(name, e.target.value === '' ? undefined : Number(e.target.value))}
        aria-invalid={refused ? true : undefined}
        aria-describedby={`${formId}-fixed-date-limits`}
        className={cn(inputCls, 'scroll-my-40', refused && 'border-destructive')}
      >
        {common(name) === undefined ? <option value="">{t('different')}</option> : null}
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
          {edited ? <ChangedDot /> : null}
        </label>
        <div className="grid grid-cols-[2fr_3fr] gap-2">
          {part('expiryFixedDay', t('fixedDay'), DAYS.map((d) => [d, String(d)]))}
          {part('expiryFixedMonth', t('fixedMonth'), MONTHS.map((m) => [m, format.dateTime(new Date(Date.UTC(2024, m - 1, 1)), { month: 'long', timeZone: 'UTC' })]))}
        </div>
        <HeldLine id={`${formId}-fixed-date-limits`} longestLine={longestEnd} refused={refused}>
          {line}
        </HeldLine>
      </div>
    );
  };

  /** A list of choices, with "Different" first while the companies have different ones and HR chose none. */
  const list = (name: Choice | Switch, label: string, options: [string, string][], value: string | undefined, onPick: (picked: string | undefined) => void, hint?: string) => {
    const now = spread((s) => valueOf(name, s[name]));
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${formId}-${name}`} className={hint ? 'text-sm font-medium text-foreground' : 'text-xs font-medium text-muted-foreground'}>
          {label}
          {isChanged(name) ? <ChangedDot /> : null}
        </label>
        <select
          id={`${formId}-${name}`}
          name={name}
          value={value ?? ''}
          onChange={(e) => onPick(e.target.value === '' ? undefined : e.target.value)}
          aria-describedby={`${formId}-${name}-limits`}
          className={cn(inputCls, 'scroll-my-40', hint && 'sm:max-w-xs')}
        >
          {common(name) === undefined ? <option value="">{t('different')}</option> : null}
          {options.map(([v, text]) => (
            <option key={v} value={v}>
              {text}
            </option>
          ))}
        </select>
        <HeldLine id={`${formId}-${name}-limits`} longestLine={longest([was(name), now])}>
          {isChanged(name) ? was(name) : now}
        </HeldLine>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </div>
    );
  };
  const select = <K extends Choice>(name: K, label: string, options: [ReplacementCreditDraft[K], string][]) =>
    list(name, label, options as [string, string][], shown(name) as string | undefined, (picked) => set(name, picked as ReplacementCreditDraft[K] | undefined));
  const onOff = (name: Switch, label: string, hint: string) => {
    const value = shown(name);
    return list(name, label, [['on', tf('on')], ['off', tf('off')]], value === undefined ? undefined : value ? 'on' : 'off', (picked) => set(name, picked === undefined ? undefined : picked === 'on'), hint);
  };

  // ── The sections ──

  const half = shown('extendedHalfDayMinutes');
  const full = shown('extendedFullDayMinutes');
  const basis = shown('expiryBasis');
  const onExpiry = shown('onExpiry');
  const count = unit === 'days' ? shown('expiryDays') : shown('expiryMonths');
  const requestsOn = shown('employeeRequestEnabled');
  const duration = (typed: string) => {
    const minutes = minutesFromHours(typed);
    return minutes === null ? '—' : hours(minutes);
  };
  const summaries: Record<ReplacementCreditSection, string> = {
    conversion: half === undefined || full === undefined ? t('summaryDifferent') : t('summaryConversion', { half: duration(half), full: duration(full) }),
    expiry:
      unit === undefined || basis === undefined || onExpiry === undefined || (unit === 'fixed_date' ? fixedDate === null : count === undefined)
        ? t('summaryDifferent')
        : expirySummary({ unit, count: Number(count) || 0, date: fixedDate ?? '—', basis: valueOf('expiryBasis', basis), onExpiry }),
    requests: requestsOn === undefined ? t('summaryDifferent') : requestsOn ? t('summaryRequestsAllOn', { count: companies.length }) : t('summaryRequestsAllOff', { count: companies.length }),
  };
  const titles: Record<ReplacementCreditSection, [string, string]> = {
    conversion: [t('conversionTitle'), t('conversionBody')],
    expiry: [t('expiryTitle'), t('expiryBody')],
    requests: [t('requestsTitle'), t('requestsBody')],
  };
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
        {onOff('extendedHoursEnabled', tf('extendedEnabledLabel'), tf('extendedEnabledHint'))}
        {onOff('allowFirstScheduleEligible', tf('allowEligibleLabel'), tf('allowEligibleHint'))}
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
          {unit === undefined ? noUnitBox() : unit === 'days' ? numberBox('expiryDays', tf('expiryDays')) : unit === 'months' ? numberBox('expiryMonths', tf('expiryMonths')) : fixedDateBox()}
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
        <p className="text-xs text-muted-foreground">{t('expiryOwnDate', { fixed: tf('expiryUnitFixed'), date: formatDayAndMonth(12, 31, locale) })}</p>
      </div>
    ),
    requests: (
      <div className="space-y-4">
        {onOff('employeeRequestEnabled', t('requestsSwitch'), t('requestsSwitchHint'))}
        <p className="text-sm text-foreground [overflow-wrap:anywhere]" data-testid="replacement-credit-one-at-a-time">
          {t('whoOneAtATime')}{' '}
          {companies.map((c, i) => (
            <span key={c.id}>
              {i > 0 ? ', ' : ''}
              <Link href={`${path}?${companiesQuery([c.id], 0)}`} prefetch={false} className="text-primary underline underline-offset-4 hover:no-underline">
                {c.name}
              </Link>
            </span>
          ))}
        </p>
        <p className="text-xs text-muted-foreground">{t('requestsChecked')}</p>
      </div>
    ),
  };

  const status = phase === 'saving' ? t('saving') : phase === 'saved' && changed === 0 ? t('saved') : changed > 0 ? t('unsavedSeveral', { count: changed, companies: companies.length }) : t('noChanges');
  const note: BarNote = message ? { text: message, refusal: true, close: () => setMessage(null) } : warning ? { text: warning, refusal: false, close: () => setWarning(null) } : null;

  return (
    <form
      ref={form}
      noValidate
      className="flex flex-1 flex-col space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        review();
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

      <SaveBar note={note} status={status} statusWidth="w-72 max-w-full">
        <button type="button" className={cn(btnGhost, 'disabled:opacity-50')} onClick={cancel} disabled={changed === 0 || phase === 'saving'}>
          {t('cancel')}
        </button>
        <button type="submit" className={btnPrimary} disabled={changed === 0 || phase === 'saving'}>
          {t('saveSeveral', { count: companies.length })}
        </button>
      </SaveBar>

      {asking ? (
        <ConfirmDialog
          title={t('saveSeveralTitle', { count: companies.length })}
          confirmLabel={t('save')}
          variant="default"
          onConfirm={() => void save(asking.changes)}
          onCancel={() => setAsking(null)}
        >
          <div className="mt-3 max-h-[45dvh] space-y-3 overflow-y-auto text-sm" tabIndex={0} role="group" aria-label={t('saveSeveralTitle', { count: companies.length })} data-testid="replacement-credit-plan">
            {asking.plan.map((line) => (
              <div key={line.field}>
                <p className="font-medium text-foreground">{t('saveBecomes', { setting: line.field === 'employeeRequestEnabled' ? t('requestsSwitch') : labelOf(line.field), value: valueOf(line.field, line.to) })}</p>
                <ul className="mt-0.5 space-y-0.5 text-xs text-muted-foreground">
                  {line.companies.map((c) => {
                    const values = { company: c.name, value: valueOf(line.field, c.from) };
                    return <li key={c.id}>{c.from === line.to ? t('saveAlready', values) : t('saveWas', values)}</li>;
                  })}
                </ul>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">{t('saveNote')}</p>
        </ConfirmDialog>
      ) : null}
    </form>
  );
}
