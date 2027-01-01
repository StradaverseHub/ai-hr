'use client';

/**
 * 1472380d: AN ENTITLEMENT TABLE CREATED ON ONE PAGE. Its name and first day, its tiers, its employees, then one review and one
 * write: the table is saved with its employees and with HR's choice for the ones another table has too, all of it or nothing.
 * Before, a table was saved without employees first, and an overlap only showed afterwards.
 *
 * NOTHING HERE DECIDES. The figures are the server's answer to the draft on screen (core/entitlement-table-create.ts): the page
 * sends the draft with every read, and the creation sends the `basis` of the answer HR confirmed. What is wrong with a tier comes
 * from the rules the save has (`tierProblems`). The employees are chosen in the panel every table uses, and an overlap is settled in
 * the panel the Overlapped Tables label opens (./overlap-panel.tsx).
 *
 * WHAT HR TYPED STAYS until the table is created or HR cancels: a refusal changes nothing on the page but the sentence that says why.
 * 10581fd1: the draft is no part of the leave type's one Save, which neither sends, empties nor closes it, and it is still here after
 * going to another step and back. HR is asked about it before leaving the leave type.
 *
 * IT HOLDS STILL: every sentence and figure that changes has its room from the start. One that needs more than that (several long table
 * names) is still read whole: its place grows, and only what stands below it makes room. The section for Carry Forward and Maximum
 * Balance is the one part that opens, and only when HR opens it.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { checkNewEntitlementTableAction, createEntitlementTableAction, type CreatedTable } from '@/app/admin/leave/entitlements/templates/create-actions';
import { EntitlementSelectionDrawer, type EmployeeChoice } from '@/app/admin/leave/entitlements/templates/entitlement-selection-drawer';
import { KeptLimits, SelectionSentence } from '@/app/admin/leave/entitlements/templates/entitlement-selection-sentence';
import { tierProblems, type LeaveTypeOwnTierRules, type TableCarry } from '@/app/admin/leave/entitlements/templates/entitlement-tier-display';
import { selectionBtn, selectionPrimaryBtn, type SelectionFilterField } from '@/components/employee-selection-drawer';
import { EntitlementBandsEditor, EntitlementRangeCarry, EntitlementRangeMaximum, EntitlementTiers, toStoredBands, useEntitlementRanges } from '@/components/leave/entitlement-bands-editor';
import { TableCarryFields } from '@/components/leave/table-carry-fields';
import { inputCls } from '@/components/ui';
import { DateField } from '@/components/ui/date-field';
import { useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import { NEW_TABLE_DRAFT, useInLeaveTypeGuard, useReportLeaveTypeUnsaved } from '@/components/leave-type-unsaved';
import { sameTableCarry, tableCarryExpirySummary, tableCarryFromForm, tableCarrySummary, validateTableCarry } from '@/core/leave-table-carry';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import { NEW_TABLE_ID, SETTLED_MAX, type NewTableCheck, type SettledOverlap, type TableDraft } from '@/lib/entitlement-table-draft';
import { leaveBusyWork } from '@/lib/leave-settings-busy';
import { splitGroupLimits } from '@/lib/selection-limits';
import { cn } from '@/lib/utils';
import type { SelectionOp } from '@/packs/leave/service';
import { StepShown, useSaveFirst } from '../types/tab-save';
import { CreateReview } from './create-review';
import { OverlapDrawer, useSaveOf, type DraftOverlap } from './overlap-panel';

/** A table without employees reaches nobody: everyone stays in the default table, or the leave type's only table stops being
 *  everybody's, or there is nothing else. `full` is the whole explanation, for the review. */
export type NewTableReach = { kind: 'default' | 'ends' | 'none'; table: string; full: string };

type CreateTableProps = {
  leaveType: { id: string; name: string };
  today: string;
  /** `MAX_SERVICE_BANDS`, from the server, so the ceiling has one definition. */
  maxTiers: number;
  ownTierRules: LeaveTypeOwnTierRules | null;
  /** The carry forward a new table starts with: its leave type's own, as the page was last drawn. */
  seedCarry: TableCarry;
  carryFromYear: number | null;
  filterFields: SelectionFilterField[];
  limitFields: SelectionFilterField[];
  /** The leave type's tables as the list on the page words them. `until`: the last day. */
  tables: { lineageId: string; validFrom: string; until: string | null; eligibility: ReactNode }[];
  /** What a table without employees does on this leave type, when it reaches nobody. */
  reach: NewTableReach | null;
};

/** The longest table name a figure has room for on a narrow screen. */
const NAME_FITS = 40;

export function CreateTable(props: CreateTableProps) {
  const router = useRouter();
  /** Counts the forms: another one is a blank one. */
  const [round, setRound] = useState(0);
  const [created, setCreated] = useState<CreatedTable | null>(null);
  const start = () => setRound((n) => n + 1);
  return (
    <div className="mt-4 space-y-4">
      {created ? <Created table={created} /> : null}
      <EntitlementBandsEditor key={round} initial={[]} maxBands={props.maxTiers} ownTierRules={props.ownTierRules}>
        <CreateForm
          {...props}
          onTyping={() => setCreated(null)}
          onCancel={start}
          onCreated={(table) => {
            setCreated(table);
            start();
            redrawPageKeepingFrame(router);
          }}
        />
      </EntitlementBandsEditor>
    </div>
  );
}

/** What was created, where HR looks next: it is brought into view and read out. */
function Created({ table }: { table: CreatedTable }) {
  const t = useTranslations('admin.entitlementSelection.create.done');
  const tOverlap = useTranslations('admin.entitlementSelection.overlap');
  const saveOf = useSaveOf();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: 'center' });
  }, [table]);
  const { name, employees, startsOn, recalculating, lineageId } = table;
  // Only a table with employees can be saved as it stands, which is what works their balances out.
  const saves = employees === null ? null : name;
  const words =
    employees === null
      ? t(startsOn ? 'laterEmpty' : 'nowEmpty', { table: name, date: startsOn ? formatDmy(startsOn) : '' })
      : t(startsOn ? 'later' : 'now', { table: name, count: employees, date: startsOn ? formatDmy(startsOn) : '' });
  return (
    <div ref={box} tabIndex={-1} role="status" className="space-y-3 outline-none" data-testid="entitlement-table-created">
      <div className="rounded-lg border border-emerald-500/30 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 [overflow-wrap:anywhere] dark:bg-emerald-500/10 dark:text-emerald-300">
        <p className="font-semibold">{words}</p>
        <p>
          {startsOn ? (employees === null ? null : <>{tOverlap('notByItself')} {saveOf('bringUpToDate', saves)} </>) : recalculating ? <>{tOverlap('done.balances')} </> : null}
          <a href={`#table-${lineageId}`} className="font-medium underline underline-offset-4">
            {t('see')}
          </a>
        </p>
      </div>
      {recalculating === false ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 [overflow-wrap:anywhere] dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100" data-testid="entitlement-table-not-started">
          {t('notStarted')} {saveOf('done.startAgain', saves)}
        </div>
      ) : null}
    </div>
  );
}

type Refusal = Extract<Awaited<ReturnType<typeof createEntitlementTableAction>>, { ok: false }>;
type Carry = { fields: Record<string, string>; value: TableCarry | null; wrong: boolean };

/** The Carry Forward fields as they stand in the form, and whether they can be saved. */
function carryIn(form: HTMLFormElement, section: HTMLElement): Carry {
  const fields = Object.fromEntries([...new FormData(form)].flatMap(([k, v]) => (typeof v === 'string' && (k === 'tableCarry' || k.startsWith('carry')) ? [[k, v]] : [])));
  let value = tableCarryFromForm((name) => fields[name] ?? null) ?? null;
  let wrong = [...section.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')].some((field) => !field.validity.valid);
  try {
    value = value && validateTableCarry(value);
  } catch {
    wrong = true;
  }
  return { fields, value, wrong };
}

/** A link to another part of this page leaves nothing. */
const staysHere = (link: HTMLAnchorElement) => link.getAttribute('href')?.startsWith('#') === true;

function CreateForm({
  leaveType,
  today,
  ownTierRules,
  seedCarry,
  carryFromYear,
  filterFields,
  limitFields,
  tables,
  reach,
  onTyping,
  onCancel,
  onCreated,
}: CreateTableProps & { onTyping: () => void; onCancel: () => void; onCreated: (table: CreatedTable) => void }) {
  const t = useTranslations('admin.entitlementSelection.create');
  const tPanel = useTranslations('admin.entitlementSelection');
  const tTable = useTranslations('admin.entitlementTemplates');
  const tBusy = useTranslations('admin.leaveSettingsBusy');
  const locale = useLocale();
  const format = useFormatter();
  const form = useRef<HTMLFormElement>(null);
  const carrySection = useRef<HTMLDivElement>(null);

  // ── The draft ──
  const tiers = useEntitlementRanges();
  const [name, setName] = useState('');
  /** What the panels and the review call it, before it has a name as well. */
  const tableName = name.trim() || t('newTable');
  const [validFrom, setValidFrom] = useState(today);
  const [choice, setChoice] = useState<EmployeeChoice | null>(null);
  const [settled, setSettled] = useState<SettledOverlap<SelectionOp>[]>([]);
  /** HR's choices were for an overlap that is not there any more. */
  const [changed, setChanged] = useState(false);
  const [carry, setCarry] = useState<Carry | null>(null);
  const [carryEdits, setCarryEdits] = useState(0);
  const [carryOpen, setCarryOpen] = useState(false);
  const [open, setOpen] = useState<'select' | 'overlap' | 'review' | null>(null);
  const [tiersAtFirst] = useState(() => JSON.stringify(tiers));

  // 10581fd1 — THE LEAVE TYPE'S OWN CARRY FORWARD CAN CHANGE WHILE THE DRAFT IS OPEN: by the one Save of the screen, or by somebody else.
  // The page tells it when it is drawn again, and the server with every figure. A draft in which HR set none of its own follows it;
  // what HR set stays, and is compared with the new one from then on.
  const [ofPage, setOfPage] = useState(seedCarry);
  const [typeCarry, setTypeCarry] = useState(seedCarry);
  if (!sameTableCarry(ofPage, seedCarry)) {
    setOfPage(seedCarry);
    setTypeCarry(seedCarry);
  }
  /** What the fields started from. A new round starts them again. */
  const [carryFrom, setCarryFrom] = useState({ carry: seedCarry, round: 0 });
  const ownCarry = carry !== null && !sameTableCarry(carry.value, carryFrom.carry);
  if (!sameTableCarry(carryFrom.carry, typeCarry)) {
    setCarryFrom({ carry: typeCarry, round: carryFrom.round + (ownCarry ? 0 : 1) });
    if (!ownCarry) setCarry(null);
  }

  // Read once the fields show the change.
  useEffect(() => {
    if (form.current && carrySection.current) setCarry(carryIn(form.current, carrySection.current));
  }, [carryEdits, tiers, carryFrom.round]);

  // ── The figures ──
  const draft = useMemo<TableDraft>(() => ({ leaveTypeId: leaveType.id, name: '', validFrom, selection: choice, settled }), [leaveType.id, validFrom, choice, settled]);
  const [attempt, setAttempt] = useState(0);
  const draftKey = useMemo(() => JSON.stringify(draft), [draft]);
  const wanted = `${attempt} ${draftKey}`;
  const [answer, setAnswer] = useState<{ to: string; check: NewTableCheck } | null>(null);
  const [failed, setFailed] = useState<{ to: string; error: string } | null>(null);
  const request = useRef(0);
  // Without employees there is nothing to count until HR asks for the review, which needs to say who loses their table, or until a
  // creation was refused: the page then shows what is stored now.
  const asks = validFrom !== '' && (choice !== null || open === 'review' || attempt > Number(answer?.to.split(' ', 1)[0] ?? 0));
  /** One page of the employees HR has not chosen a table for, for the overlap panel. */
  const readDraft = useCallback<DraftOverlap['read']>(
    async (p) => {
      const res = await checkNewEntitlementTableAction({ draft: { ...draft, name: tableName }, ...p });
      return res.ok ? { ok: true, value: res.value.page } : res;
    },
    [draft, tableName],
  );
  useEffect(() => {
    const mine = ++request.current;
    if (!asks) return;
    const timer = window.setTimeout(async () => {
      let res: Awaited<ReturnType<typeof checkNewEntitlementTableAction>>;
      try {
        res = await checkNewEntitlementTableAction({ draft });
      } catch {
        res = { ok: false, error: tPanel('panel.readFailed') };
      }
      if (mine !== request.current) return;
      if (!res.ok) return setFailed({ to: wanted, error: res.error });
      if (!res.value.check) return;
      setFailed(null);
      setAnswer({ to: wanted, check: res.value.check });
      setTypeCarry(res.value.check.typeCarry);
      if (res.value.check.settledChanged) {
        setSettled([]);
        setChanged(true);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [asks, draft, wanted, tPanel]);
  const check = choice || open === 'review' ? (answer?.check ?? null) : null;
  const current = answer?.to === wanted && !answer.check.settledChanged;
  const readError = asks && failed?.to === wanted ? failed.error : null;
  const waiting = asks && !current && !readError;

  // ── Changing it ──
  const [refused, setRefused] = useState<{ draft: string; refusal: Refusal } | null>(null);
  const typedKey = JSON.stringify([name, validFrom, choice, tiers, ownCarry ? carry?.fields : null]);
  const unsettle = () => {
    setChanged(settled.length > 0);
    setSettled([]);
  };
  const dirty = name !== '' || validFrom !== today || choice !== null || JSON.stringify(tiers) !== tiersAtFirst || ownCarry;
  // 10581fd1 — on a leave type's screen its guard asks, one question for everything unsaved there; the draft is a part of its own in it,
  // since no Save writes it.
  const onScreen = useInLeaveTypeGuard();
  useReportLeaveTypeUnsaved(NEW_TABLE_DRAFT, dirty ? 1 : 0);
  useUnsavedChangesGuard(dirty && !onScreen, t('discard'), staysHere);
  // D2 — creating, and choosing the employees, ask HR to save first while another change of the leave type is unsaved.
  const saveFirst = useSaveFirst();
  const openPanel = (panel: 'select' | 'overlap' | 'review') => {
    if (!saveFirst()) setOpen(panel);
  };
  // A panel stands over the page, so it goes when HR leaves the step with the browser's Back.
  const shown = useContext(StepShown);
  if (!shown && open !== null) setOpen(null);
  const typing = useRef(onTyping);
  useEffect(() => {
    typing.current = onTyping;
  });
  useEffect(() => {
    if (dirty) typing.current();
  }, [dirty]);

  // ── What stands in the way ──
  const and = new Intl.ListFormat(locale === 'en' ? 'en-GB' : locale, { type: 'conjunction' });
  const problems = tierProblems(tiers);
  const tiersWith = (wrong: boolean) => problems.flatMap((p, i) => (p && (p.code !== 'missing') === wrong ? [String(i + 1)] : []));
  const [wrongTiers, openTiers] = [tiersWith(true), tiersWith(false)];
  const faults = [
    wrongTiers.length ? t('off.tiers', { count: wrongTiers.length, tiers: and.format(wrongTiers) }) : null,
    current && check?.overlapping.employees ? t('off.overlap', { count: check.overlapping.employees }) : null,
    current && check?.refusal ? t('off.employees') : null,
    carry?.wrong ? t('off.carry') : null,
    readError ? t('off.unread') : null,
  ].filter((x) => x !== null);
  const missing = [
    name.trim() === '' ? t('off.name') : null,
    validFrom === '' ? t('off.date') : null,
    openTiers.length ? t('off.tiersOpen', { count: openTiers.length, tiers: and.format(openTiers) }) : null,
  ].filter((x) => x !== null);
  const reasons = [...missing, ...faults];
  const offWords = reasons.length ? t('off.sentence', { reasons: and.format(reasons) }) : null;
  // The review reads the figures of a table without employees, so it opens before they are here.
  const ready = reasons.length === 0 && !(waiting && choice !== null);
  const refusal = refused?.draft === typedKey ? refused.refusal : null;

  // ── Creating ──
  const [creating, setCreating] = useState(false);
  const create = async () => {
    if (creating || !current || !check || !carry || reasons.length || saveFirst()) return;
    setCreating(true);
    setRefused(null);
    let res: Awaited<ReturnType<typeof createEntitlementTableAction>>;
    try {
      res = await createEntitlementTableAction({ draft: { ...draft, name }, serviceBands: toStoredBands([...tiers]), carry: carry.fields, sameCarry: !ownCarry, basis: check.basis });
    } catch {
      res = { ok: false, error: t('refused.unknown') };
    }
    setCreating(false);
    if (res.ok) return onCreated(res.value);
    setRefused({ draft: typedKey, refusal: res });
    setAttempt((n) => n + 1);
    // Its figures are out of date: HR sees the new ones on the page and reviews them again.
    if (res.stale) setOpen(null);
  };
  const review = () => {
    if (ready) openPanel('review');
  };
  // D5 — Enter in a field of a leave type's screen saves what is changed, and never starts creating a table: here it does nothing.
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!onScreen) review();
  };
  const refusalText = refusal ? (refusal.busy ? `${t('refused.busy')} ${leaveBusyWork(tBusy, refusal.busy)} ${t('refused.again')}` : refusal.error) : null;

  // ── The employees in words ──
  const limits = useMemo(() => {
    const offered = new Set(filterFields.map((f) => f.name));
    return choice?.mode === 'criteria' ? splitGroupLimits(choice.criteria, offered) : null;
  }, [choice, filterFields]);
  const keptLimits = limits && Object.keys(limits.kept).length > 0 ? limits.kept : null;
  const sentence = choice ? (
    <>
      <SelectionSentence
        choice={choice.mode === 'criteria' ? { mode: 'criteria', criteria: limits!.filters, everyone: choice.everyone, limited: keptLimits !== null } : { mode: 'named', count: check?.matching ?? null }}
        tableName={tableName}
        fields={filterFields}
        leftWords={(_, count) => tPanel('panel.noLongerInUse', { count })}
      />
      {keptLimits ? <> <KeptLimits kept={keptLimits} fields={limitFields} /></> : null}
    </>
  ) : null;
  const eligibilityOf = (lineageId: string, asOf: string) =>
    lineageId === NEW_TABLE_ID ? sentence : (tables.find((x) => x.lineageId === lineageId && x.validFrom <= asOf && (x.until === null || x.until >= asOf))?.eligibility ?? null);
  /** How many employees follow which table, by HR's choices so far. */
  const follow = useMemo(() => {
    const byTable = new Map<string, { name: string; employees: number }>();
    for (const { table, employees } of check?.settled ?? []) byTable.set(table.lineageId, { name: table.name, employees: (byTable.get(table.lineageId)?.employees ?? 0) + employees });
    return [...byTable].map(([lineageId, x]) => ({ lineageId, ...x }));
  }, [check]);
  const overlapDraft: DraftOverlap = {
    key: draftKey,
    read: readDraft,
    full: settled.length >= SETTLED_MAX,
    onFollow: (one) => {
      setChanged(false);
      setSettled((prev) => [...prev, one]);
    },
  };

  /** The one thing HR has to know or do about the employees. */
  const notice = ((): { look: 'fault' | 'warn' | 'plain'; text: ReactNode; button?: { label: string; on: () => void; testId: string } } | null => {
    if (readError) return { look: 'fault', text: readError, button: { label: tPanel('panel.tryAgain'), on: () => setAttempt((n) => n + 1), testId: 'entitlement-create-retry' } };
    if (!choice) return reach ? { look: 'warn', text: t(`reach.${reach.kind}`, { table: reach.table }) } : null;
    if (!check) return null;
    const again = settled.length ? { label: t('chooseAgain'), on: () => { setSettled([]); setChanged(false); }, testId: 'entitlement-create-choose-again' } : undefined;
    // First what no choice of a table can put right.
    if (check.refusal) return { look: 'fault', text: refusalWords(check), button: again };
    if (check.overlapping.employees > 0) {
      return {
        look: 'warn',
        text: t.rich(changed ? 'overlapChanged' : 'overlap', { count: check.overlapping.employees, b: (chunks) => <b className="font-semibold">{chunks}</b> }),
        button: settled.length >= SETTLED_MAX ? again : { label: t('resolve'), on: () => openPanel('overlap'), testId: 'entitlement-create-resolve' },
      };
    }
    const words = follow.map((x) => (x.lineageId === NEW_TABLE_ID ? t('settledHere', { count: x.employees }) : t('settledOther', { count: x.employees, table: x.name }))).join(' ');
    if (check.losing > 0) return { look: 'warn', text: [words, t('losing', { count: check.losing })].filter(Boolean).join(' '), button: again };
    return words ? { look: 'plain', text: words, button: again } : null;
  })();
  function refusalWords({ refusal: code, refusedTables }: NewTableCheck): string {
    const others = refusedTables.join(', ');
    if (code === 'nobody') return t('refusal.nobody');
    if (code === 'company_needed') return t('refusal.company');
    if (code === 'out_of_scope') return others ? t('refusal.scopeOther', { tables: others }) : t('refusal.scope');
    return others ? t('refusal.emptiedOther', { tables: others }) : t('refusal.emptied');
  }

  // ── Carry Forward and Maximum Balance in one line ──
  const carryNow = carry?.value ?? carryFrom.carry;
  const perTier = (column: 'carryForwardDays' | 'maxBalanceDays') => tiers.some((x) => x[column].trim() !== '');
  const carryWords = (() => {
    const c = tableCarrySummary(carryNow);
    const e = tableCarryExpirySummary(carryNow);
    const days = c.days ?? 0;
    const percent = c.percent ?? 0;
    const max = ownTierRules?.maxBalanceDays ?? null;
    return [
      c.key === 'carryNone' || c.key === 'carryUnset'
        ? tTable('ownCarryOff')
        : c.key === 'carryFixedRanges' || (perTier('carryForwardDays') && carryNow.method === 'fixed')
          ? t('carryPerTier')
          : c.key === 'carryFixed'
            ? t('carryUpTo', { days })
            : c.key === 'carryPercent'
              ? tTable('ownCarryPercent', { percent })
              : tTable('ownCarryPercentCapped', { percent, days }),
      carryNow.method === 'none'
        ? null
        : e.key === 'expiryMonths'
          ? tTable('tableCarrySummaryExpiryMonths', { months: e.months ?? 0 })
          : e.key === 'expiryDate'
            ? tTable('tableCarrySummaryExpiryDate', { day: e.day ?? 0, month: e.month ?? 0 })
            : tTable('tableCarrySummaryExpiryNever'),
      perTier('maxBalanceDays') ? t('maxPerTier') : max === null ? tTable('ownMaxNone') : t('maxOfType', { days: max }),
    ]
      .filter((x) => x !== null)
      .join(', ');
  })();
  const carryLine = ownCarry || perTier('carryForwardDays') || perTier('maxBalanceDays') ? carryWords : t('sameAsType', { settings: carryWords });

  // A longer name is in the panel, beside the employees who are in that table.
  const also = check?.overlapping;
  const figure = (n: number | undefined) => (n === undefined ? '–' : format.number(n));
  const dim = cn(waiting && 'opacity-50');
  return (
    <form ref={form} onSubmit={onSubmit} noValidate className="space-y-4" data-testid="entitlement-table-create">
      <Section n={1} name="basic" title={t('basic')}>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:max-w-4xl">
          <label className="block min-w-0 text-sm">
            <span className="mb-1 block text-muted-foreground">{t('name')} *</span>
            <input className={inputCls} name="name" value={name} maxLength={200} required aria-required onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block min-w-0 text-sm">
            <span className="mb-1 block text-muted-foreground">{t('from')} *</span>
            <DateField
              className={inputCls}
              label={t('from')}
              name="validFrom"
              value={validFrom}
              required
              onChange={(e) => {
                setValidFrom(e.target.value);
                unsettle();
              }}
            />
          </label>
        </div>
      </Section>

      <Section n={2} name="tiers" title={t('tiers')}>
        <EntitlementTiers />
      </Section>

      <Section n={3} name="employees" title={t('employees')}>
        {/* 10581fd1: beside each other by the room there is, not by the window (Monolith's side menu takes some of it); Carry Forward below too. */}
        <div className="@container">
          <div className="flex flex-col gap-3 @xl:flex-row @xl:items-start @xl:justify-between">
            <div className="max-h-48 min-h-24 min-w-0 overflow-y-auto text-sm leading-5 [overflow-wrap:anywhere] @xl:min-h-16 @xl:flex-1" data-block="sentence" data-testid="entitlement-create-sentence">
              {choice ? (
                <>
                  <p>{sentence}</p>
                  <p className="text-xs text-muted-foreground">{t(choice.mode === 'criteria' ? 'joinersAdded' : 'joinersNotAdded')}</p>
                </>
              ) : (
                <p className="text-muted-foreground">{t('nobodyChosen')}</p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button type="button" className={cn(selectionBtn, choice === null && 'invisible')} onClick={() => { setChoice(null); setSettled([]); setChanged(false); }}>
                {tPanel('clearSelection')}
              </button>
              <button type="button" className={cn(selectionBtn, 'font-medium')} disabled={validFrom === ''} onClick={() => openPanel('select')} data-testid="entitlement-create-select">
                {tPanel('selectButton')}
              </button>
            </div>
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-3 sm:gap-3" aria-busy={waiting} data-block="figures">
          <Figure n={figure(check?.matching)} label={t('matching')} dim={dim} testId="entitlement-create-matching">
            <button type="button" className={cn('text-xs leading-4 text-primary underline underline-offset-2', !check?.matching && 'invisible')} onClick={() => openPanel('select')} data-testid="entitlement-create-names">
              {tPanel('panel.seeTakenOut')}
            </button>
          </Figure>
          <Figure
            n={figure(also?.employees)}
            label={also?.tables.length === 1 && also.tables[0].name.length <= NAME_FITS ? t('alsoIn', { table: also.tables[0].name }) : t('alsoInOthers', { count: also?.tables.length ?? 0 })}
            dim={dim}
            warn={(also?.employees ?? 0) > 0}
            testId="entitlement-create-overlapping"
          />
          <Figure n={figure(check?.employees)} label={t('only')} dim={dim} testId="entitlement-create-only" />
        </div>
        <div
          aria-live="polite"
          data-block="notice"
          data-testid="entitlement-create-notice"
          className={cn(
            'flex min-h-43 flex-col justify-between gap-2 rounded-md border px-3 py-2 text-sm leading-5 sm:min-h-20 sm:flex-row sm:items-center sm:gap-4',
            !notice
              ? 'border-transparent'
              : notice.look === 'fault'
                ? 'border-destructive/40 text-destructive'
                : notice.look === 'warn'
                  ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100'
                  : 'border-border bg-muted/40',
          )}
        >
          {notice ? (
            <>
              <p className="min-w-0 [overflow-wrap:anywhere]">{notice.text}</p>
              {notice.button ? (
                <button type="button" className={cn(selectionBtn, 'shrink-0 self-start bg-card font-medium text-foreground sm:self-center')} onClick={notice.button.on} data-testid={notice.button.testId}>
                  {notice.button.label}
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      </Section>

      <div className="space-y-3">
        <div className="@container">
          <div className="flex flex-col gap-x-4 gap-y-1 text-sm @xl:flex-row @xl:items-baseline">
            <button
              type="button"
              className="shrink-0 self-start font-medium text-primary underline underline-offset-4 hover:no-underline"
              aria-expanded={carryOpen}
              aria-controls="entitlement-create-carry"
              onClick={() => setCarryOpen((o) => !o)}
              data-testid="entitlement-create-carry-open"
            >
              {t('carry')}
            </button>
            <p className={cn('min-h-15 min-w-0 leading-5 @xl:min-h-10', carry?.wrong ? 'text-destructive' : 'text-muted-foreground')} data-testid="entitlement-create-carry-line">
              {carry?.wrong ? t('carryWrong') : carryLine}
            </p>
          </div>
        </div>
        <div
          ref={carrySection}
          id="entitlement-create-carry"
          hidden={!carryOpen}
          onChange={() => setCarryEdits((n) => n + 1)}
          className={cn('gap-4 lg:grid-cols-2 [&_:is(input,select):invalid]:border-destructive!', carryOpen && 'grid')}
          data-testid="entitlement-create-carry-section"
        >
          <Section name="carry" title={tTable('form.carry.title')}>
            <TableCarryFields key={carryFrom.round} initial={carryFrom.carry} usedFromYear={carryFromYear}>
              <EntitlementRangeCarry />
            </TableCarryFields>
          </Section>
          <Section name="maximum" title={tTable('form.maximum.title')}>
            <EntitlementRangeMaximum />
          </Section>
        </div>
      </div>

      <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p
          id="entitlement-create-off"
          aria-live="polite"
          data-testid="entitlement-create-off"
          className={cn('min-h-30 min-w-0 text-sm leading-5 [overflow-wrap:anywhere] sm:min-h-15 sm:flex-1', refusalText || faults.length ? 'text-destructive' : 'text-muted-foreground')}
        >
          {refusalText ? `${refusalText} ` : null}
          {offWords ?? (waiting && choice !== null ? tPanel('panel.off.checking') : null)}
        </p>
        <div className="flex shrink-0 justify-end gap-2">
          <button type="button" className={selectionBtn} onClick={() => (!dirty || window.confirm(t('discard')) ? onCancel() : undefined)} data-testid="entitlement-create-cancel">
            {tPanel('cancel')}
          </button>
          <button type={onScreen ? 'button' : 'submit'} onClick={onScreen ? review : undefined} className={selectionPrimaryBtn} disabled={!ready} aria-describedby="entitlement-create-off" data-testid="entitlement-create-review">
            {t('review.open')}
          </button>
        </div>
      </div>

      {open === 'select' ? (
        <EntitlementSelectionDrawer
          templateLineageId={NEW_TABLE_ID}
          tableName={tableName}
          leaveTypeName={leaveType.name}
          savedMode={choice?.mode ?? null}
          savedCriteria={choice?.mode === 'criteria' ? choice.criteria : null}
          filterFields={filterFields}
          limitFields={limitFields}
          legacyRuleCount={0}
          newTable={{
            leaveTypeId: leaveType.id,
            validFrom,
            ops: choice?.mode === 'named' ? choice.ops : [],
            onChosen: (next) => {
              setChoice(next);
              setSettled([]);
              setChanged(false);
            },
          }}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open === 'overlap' ? (
        <OverlapDrawer leaveTypeId={leaveType.id} leaveTypeName={leaveType.name} day={validFrom} eligibilityOf={eligibilityOf} draft={overlapDraft} onClose={() => setOpen(null)} />
      ) : null}
      {open === 'review' ? (
        <CreateReview
          name={tableName}
          leaveTypeName={leaveType.name}
          validFrom={validFrom}
          tiers={tiers}
          employees={choice ? sentence : null}
          carry={carryLine}
          check={check}
          follow={follow}
          current={current}
          readError={readError}
          off={offWords}
          reach={choice ? null : (reach?.full ?? null)}
          refusal={refusal ? { busy: refusal.busy !== undefined, text: refusalText ?? '' } : null}
          creating={creating}
          onRetry={() => setAttempt((n) => n + 1)}
          onBack={() => setOpen(null)}
          onCreate={() => void create()}
        />
      ) : null}
    </form>
  );
}

function Section({ n, name, title, children }: { n?: number; name: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`entitlement-create-${name}-title`} className="min-w-0 space-y-3 rounded-lg border border-border p-3 sm:p-4" data-testid={`entitlement-create-${name}`}>
      <h4 id={`entitlement-create-${name}-title`} className="text-sm font-semibold">
        {n ? `${n}. ` : null}
        {title}
      </h4>
      {children}
    </section>
  );
}

function Figure({ n, label, dim, warn = false, testId, children }: { n: string; label: string; dim: string; warn?: boolean; testId: string; children?: ReactNode }) {
  return (
    <div
      data-testid={testId}
      className={cn(
        'flex h-18 gap-3 overflow-y-auto rounded-md border px-3 py-2 [overflow-wrap:anywhere] sm:block sm:h-24',
        warn ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100' : 'border-border',
      )}
    >
      <p className={cn('w-18 shrink-0 whitespace-nowrap text-xl font-semibold leading-7 tabular-nums sm:w-auto sm:text-2xl', dim)}>{n}</p>
      <div className="min-w-0 flex-1">
        <p className={cn('text-xs leading-4', !warn && 'text-muted-foreground')}>{label}</p>
        {children}
      </div>
    </div>
  );
}
