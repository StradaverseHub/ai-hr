'use client';

/**
 * 1472380d, 45febbb2: AN ENTITLEMENT TABLE CREATED IN ONE DRAWER. Its name and first day, its tiers, its carry forward, its employees,
 * then one review and one write: the table is saved with its employees and with HR's choice for the ones another table has too, all of it
 * or nothing. Before, a table was saved without employees first, and an overlap only showed afterwards.
 *
 * NOTHING HERE DECIDES. The figures are the server's answer to the draft on screen (core/entitlement-table-create.ts): the drawer
 * sends the draft with every read, and the creation sends the `basis` of the answer HR confirmed. What is wrong with a tier comes
 * from the rules the save has (`tierProblems`). The employees are chosen in the section every table has, an overlap is settled in the list
 * the Overlapped Tables label opens (./overlap-panel.tsx), and that list and the review stand in the place of the form
 * (./drawer-view.tsx).
 *
 * WHAT HR TYPED STAYS until the table is created or the drawer is closed: a refusal changes nothing but the sentence that says why.
 * 10581fd1: the draft is no part of the leave type's one Save, which neither sends nor empties it. HR is asked about it before the drawer
 * closes over it.
 *
 * IT HOLDS STILL: every sentence and number that changes has its room from the start. One that needs more than that (several long table
 * names) is still read whole: its place grows, and only what stands below it makes room. The section for Carry Forward and Maximum
 * Balance opens only when HR opens it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { checkNewEntitlementTableAction, createEntitlementTableAction, type CreatedTable } from '@/app/admin/leave/entitlements/templates/create-actions';
import { ChosenInWords, SelectionChoice, SelectionPreview } from '@/app/admin/leave/entitlements/templates/entitlement-selection-section';
import { useEmployeeSelection } from '@/app/admin/leave/entitlements/templates/entitlement-selection-state';
import { tierProblems, type TableCarry } from '@/app/admin/leave/entitlements/templates/entitlement-tier-display';
import { selectionBtn, selectionPrimaryBtn } from '@/components/employee-selection-drawer';
import { EntitlementBandsEditor, EntitlementRangeCarry, EntitlementRangeMaximum, EntitlementTiers, toStoredBands, useEntitlementRanges } from '@/components/leave/entitlement-bands-editor';
import { TableCarryFields } from '@/components/leave/table-carry-fields';
import { inputCls } from '@/components/ui';
import { DateField } from '@/components/ui/date-field';
import { Drawer } from '@/components/ui/drawer';
import { NEW_TABLE_DRAFT, useReportLeaveTypeUnsaved } from '@/components/leave-type-unsaved';
import { sameTableCarry, tableCarryExpirySummary, tableCarryFromForm, tableCarrySummary, validateTableCarry } from '@/core/leave-table-carry';
import { formatDmy } from '@/lib/date-display';
import { NEW_TABLE_ID, SETTLED_MAX, type NewTableCheck, type SettledOverlap, type TableDraft } from '@/lib/entitlement-table-draft';
import { leaveBusyWork } from '@/lib/leave-settings-busy';
import { cn } from '@/lib/utils';
import type { SelectionOp } from '@/packs/leave/service';
import { CreateReview } from './create-review';
import { DrawerSection } from './drawer-section';
import { DrawerView, STEADY_BODY, useDrawerView } from './drawer-view';
import { OverlapList, useSaveOf, type DraftOverlap } from './overlap-panel';
import type { DrawerDoor, TableDrawerProps } from './table-drawer';

/** A table without employees reaches nobody: everyone stays in the default table, or the leave type's only table stops being
 *  everybody's, or there is nothing else. `full` is the whole explanation, for the review. */
export type NewTableReach = { kind: 'default' | 'ends' | 'none'; table: string; full: string };

type CreateTableProps = Omit<TableDrawerProps, 'tables' | 'create'> & DrawerDoor & {
  /** What a table without employees does on this leave type, when it reaches nobody. */
  reach: NewTableReach | null;
  onCreated: (table: CreatedTable) => void;
};

export function CreateTable(props: CreateTableProps) {
  return (
    <EntitlementBandsEditor initial={[]} maxBands={props.maxTiers} ownTierRules={props.ownTierRules}>
      <CreateForm {...props} />
    </EntitlementBandsEditor>
  );
}

/** What was created, above the list: the drawer gives it the focus when it has closed, so it is read out and in view. */
export function TableCreated({ table, ref }: { table: CreatedTable; ref?: Ref<HTMLDivElement> }) {
  const t = useTranslations('admin.entitlementSelection.create.done');
  const tOverlap = useTranslations('admin.entitlementSelection.overlap');
  const saveOf = useSaveOf();
  const { name, employees, startsOn, recalculating, lineageId } = table;
  // Only a table with employees can be saved as it stands, which is what works their balances out.
  const saves = employees === null ? null : name;
  const words =
    employees === null
      ? t(startsOn ? 'laterEmpty' : 'nowEmpty', { table: name, date: startsOn ? formatDmy(startsOn) : '' })
      : t(startsOn ? 'later' : 'now', { table: name, count: employees, date: startsOn ? formatDmy(startsOn) : '' });
  return (
    <div ref={ref} tabIndex={-1} role="status" className="space-y-3 outline-none" data-testid="entitlement-table-created">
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

function CreateForm({
  leaveType,
  today,
  ownTierRules,
  seedCarry,
  carryFromYear,
  filterFields,
  limitFields,
  listed,
  reach,
  open,
  onClose,
  onCloseAutoFocus,
  onCreated,
}: CreateTableProps) {
  const t = useTranslations('admin.entitlementSelection.create');
  const tPanel = useTranslations('admin.entitlementSelection');
  const tOverlap = useTranslations('admin.entitlementSelection.overlap');
  const tTable = useTranslations('admin.entitlementTemplates');
  const tBusy = useTranslations('admin.leaveSettingsBusy');
  const locale = useLocale();
  const form = useRef<HTMLFormElement>(null);
  /** The Carry Forward fields: they are there a moment after the drawer opens, and then read. */
  const [carryFields, setCarryFields] = useState<HTMLDivElement | null>(null);

  // ── The draft ──
  const tiers = useEntitlementRanges();
  const [name, setName] = useState('');
  /** What the panels and the review call it, before it has a name as well. */
  const tableName = name.trim() || t('newTable');
  const [validFrom, setValidFrom] = useState(today);
  const selection = useEmployeeSelection({
    table: { lineageId: NEW_TABLE_ID, name: tableName, isDefault: false },
    saved: null,
    filterFields,
    newTable: { leaveTypeId: leaveType.id, validFrom },
    on: open,
  });
  /** Null while nobody is chosen: a table can be created without employees. */
  const choice = selection.nobody ? null : selection.choice;
  const [settled, setSettled] = useState<SettledOverlap<SelectionOp>[]>([]);
  /** HR's choices were for an overlap that is not there any more. */
  const [changed, setChanged] = useState(false);
  const settledFor = JSON.stringify([validFrom, selection.text]);
  const [settles, setSettles] = useState(settledFor);
  if (settles !== settledFor) {
    setSettles(settledFor);
    setChanged((before) => (choice !== null && before) || settled.length > 0);
    setSettled([]);
  }
  const [carry, setCarry] = useState<Carry | null>(null);
  const [carryEdits, setCarryEdits] = useState(0);
  const [carryOpen, setCarryOpen] = useState(false);
  const [panel, setPanel] = useState<'overlap' | 'review' | null>(null);
  const { box, leaveForm } = useDrawerView(panel);
  const openPanel = (next: 'overlap' | 'review' | null) => {
    if (next !== null) leaveForm();
    setPanel(next);
  };
  /** The foot of what stands in the form's place. */
  const [foot, setFoot] = useState<HTMLDivElement | null>(null);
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
    if (form.current && carryFields) setCarry(carryIn(form.current, carryFields));
  }, [carryEdits, tiers, carryFrom.round, carryFields]);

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
  const asks = validFrom !== '' && (choice !== null || panel === 'review' || attempt > Number(answer?.to.split(' ', 1)[0] ?? 0));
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
  const check = choice || panel === 'review' ? (answer?.check ?? null) : null;
  const current = answer?.to === wanted && !answer.check.settledChanged;
  const readError = selection.failed ?? (asks && failed?.to === wanted ? failed.error : null);
  const readAgain = () => {
    if (selection.failed) selection.retry();
    setAttempt((n) => n + 1);
  };
  const waiting = asks && !current && !readError;

  // ── Changing it ──
  const [refused, setRefused] = useState<{ draft: string; refusal: Refusal } | null>(null);
  const typedKey = JSON.stringify([name, validFrom, choice, tiers, ownCarry ? carry?.fields : null]);
  const dirty = name !== '' || validFrom !== today || choice !== null || JSON.stringify(tiers) !== tiersAtFirst || ownCarry;
  // 10581fd1 — the screen's guard asks before the drawer closes over it. The draft is a part of its own in it, since no Save writes it.
  useReportLeaveTypeUnsaved(NEW_TABLE_DRAFT, open && dirty ? 1 : 0);
  if (!open && panel !== null) setPanel(null);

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
    if (creating || !current || !check || !carry || reasons.length) return;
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
    if (!res.stale) return;
    // Its figures are out of date: HR sees the new ones on the form and reviews them again.
    selection.readAgain();
    openPanel(null);
  };
  const review = () => {
    if (ready) openPanel('review');
  };
  const refusalText = refusal ? (refusal.busy ? `${t('refused.busy')} ${leaveBusyWork(tBusy, refusal.busy)} ${t('refused.again')}` : refusal.error) : null;

  // ── The employees in words ──
  const sentence = choice ? <ChosenInWords selection={selection} limitFields={limitFields} /> : null;
  const eligibilityOf = (lineageId: string, asOf: string) =>
    lineageId === NEW_TABLE_ID ? sentence : (listed.find((x) => x.lineageId === lineageId && x.validFrom <= asOf && (x.until === null || x.until >= asOf))?.eligibility ?? null);
  /** How many employees follow which table, by HR's choices so far. */
  const follow = useMemo(() => {
    const byTable = new Map<string, { name: string; employees: number }>();
    for (const { table, employees } of check?.settled ?? []) byTable.set(table.lineageId, { name: table.name, employees: (byTable.get(table.lineageId)?.employees ?? 0) + employees });
    return [...byTable].map(([lineageId, x]) => ({ lineageId, ...x }));
  }, [check]);
  const overlapDraft: Omit<DraftOverlap, 'foot'> = {
    key: draftKey,
    read: readDraft,
    full: settled.length >= SETTLED_MAX,
    onFollow: (one) => {
      setChanged(false);
      setSettled((prev) => [...prev, one]);
    },
  };

  /** The one thing HR has to know or do about the employees. */
  const bold = (chunks: ReactNode) => <b className="font-semibold">{chunks}</b>;
  const notice = ((): { look: 'fault' | 'warn' | 'plain'; text: ReactNode; button?: { label: string; on: () => void; testId: string } } | null => {
    if (readError) return { look: 'fault', text: readError, button: { label: tPanel('panel.tryAgain'), on: readAgain, testId: 'entitlement-create-retry' } };
    if (selection.note) return { look: 'fault', text: selection.note };
    if (!choice) return reach ? { look: 'warn', text: t(`reach.${reach.kind}`, { table: reach.table }) } : null;
    if (!check) return null;
    const again = settled.length ? { label: t('chooseAgain'), on: () => { setSettled([]); setChanged(false); }, testId: 'entitlement-create-choose-again' } : undefined;
    // First what no choice of a table can put right.
    if (check.refusal) return { look: 'fault', text: refusalWords(check), button: again };
    if (check.overlapping.employees > 0) {
      const { employees: count, tables } = check.overlapping;
      return {
        look: 'warn',
        text: (
          <>
            {tables.length === 1
              ? tPanel.rich('panel.conflictOne', { count, table: tables[0]!.name, b: bold })
              : tPanel.rich('panel.conflictMany', { count, tables: tables.map((x) => `${x.name} (${x.employees})`).join(', '), b: bold })}{' '}
            {changed ? t('overlapChanged') : tPanel('panel.draft.conflict')}
          </>
        ),
        button: settled.length >= SETTLED_MAX ? again : { label: t('resolve'), on: () => openPanel('overlap'), testId: 'entitlement-create-resolve' },
      };
    }
    const words = follow.map((x) => (x.lineageId === NEW_TABLE_ID ? t('settledHere', { count: x.employees }) : t('settledOther', { count: x.employees, table: x.name }))).join(' ');
    if (check.losing > 0) return { look: 'warn', text: [words, t('losing', { count: check.losing })].filter(Boolean).join(' '), button: again };
    if (words) return { look: 'plain', text: words, button: again };
    const { later = null, someCompaniesOnly = false } = selection.check ?? {};
    if (later) return { look: 'warn', text: tPanel.rich('panel.later', { table: later.name, date: formatDmy(later.startsOn), count: later.employees, b: bold }) };
    return someCompaniesOnly ? { look: 'plain', text: tPanel('panel.scope') } : null;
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

  const overlaps = check?.overlapping.employees;
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => (next || creating ? undefined : onClose())}
      onCloseAutoFocus={onCloseAutoFocus}
      onEscapeKeyDown={(event) => {
        if (panel === null) return;
        // One step back, and not out of the drawer.
        event.preventDefault();
        if (!creating) openPanel(null);
      }}
      title={panel === 'overlap' ? tOverlap('title') : t(panel === 'review' ? 'review.title' : 'title')}
      description={panel === 'overlap' && overlaps ? `${leaveType.name}. ${tOverlap('draft.intro', { count: overlaps })}` : leaveType.name}
      className={cn('lg:w-[56rem]', STEADY_BODY)}
      footer={
        <>
          <div ref={setFoot} className={panel === null ? 'hidden' : undefined} />
          <div className={cn('flex-col gap-2 sm:flex-row sm:items-center sm:justify-between', panel === null ? 'flex' : 'hidden')}>
            <p
              id="entitlement-create-off"
              aria-live="polite"
              data-testid="entitlement-create-off"
              className={cn('h-20 min-w-0 overflow-y-auto text-sm leading-5 [overflow-wrap:anywhere] sm:h-15 sm:flex-1', refusalText || faults.length ? 'text-destructive' : 'text-muted-foreground')}
            >
              {refusalText ? `${refusalText} ` : null}
              {offWords ?? (waiting && choice !== null ? tPanel('panel.off.checking') : null)}
            </p>
            <div className="flex shrink-0 justify-end gap-2">
              <button type="button" className={cn(selectionBtn, 'pointer-coarse:min-h-11')} onClick={onClose} data-testid="entitlement-create-cancel">
                {tPanel('cancel')}
              </button>
              <button type="button" onClick={review} className={cn(selectionPrimaryBtn, 'pointer-coarse:min-h-11')} disabled={!ready} aria-describedby="entitlement-create-off" data-testid="entitlement-create-review">
                {t('review.open')}
              </button>
            </div>
          </div>
        </>
      }
    >
      <div ref={box} className="contents">
        {/* D5 — Enter in a field never starts creating a table. */}
        <form ref={form} onSubmit={(e) => e.preventDefault()} noValidate className={panel === null ? 'space-y-4' : 'hidden'} data-testid="entitlement-table-create">
          <Section name="basic" title={t('basic')}>
            <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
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
                  onChange={(e) => setValidFrom(e.target.value)}
                />
              </label>
            </div>
          </Section>

          <Section name="tiers" title={t('tiers')}>
            <EntitlementTiers />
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
              ref={setCarryFields}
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

          <Section name="employees" title={t('employees')}>
            <SelectionChoice
              selection={selection}
              limitFields={limitFields}
              leaveTypeId={leaveType.id}
              message={
                <div
                  aria-live="polite"
                  data-block="notice"
                  data-testid="entitlement-create-notice"
                  className={cn(
                    'flex min-h-51 flex-col justify-between gap-2 rounded-md border px-3 py-2 text-sm leading-5 sm:min-h-20 sm:flex-row sm:items-center sm:gap-4',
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
              }
            />
            <SelectionPreview selection={selection} />
          </Section>
        </form>

        {panel === 'overlap' ? (
          <DrawerView className="flex min-h-full flex-col">
            <OverlapList leaveTypeId={leaveType.id} leaveTypeName={leaveType.name} day={validFrom} eligibilityOf={eligibilityOf} draft={{ ...overlapDraft, foot }} onClose={() => openPanel(null)} />
          </DrawerView>
        ) : null}
        {panel === 'review' ? (
          <DrawerView>
            <CreateReview
              name={tableName}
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
              foot={foot}
              onRetry={readAgain}
              onBack={() => openPanel(null)}
              onCreate={() => void create()}
            />
          </DrawerView>
        ) : null}
      </div>
    </Drawer>
  );
}

const Section = ({ name, title, children }: { name: string; title: string; children: ReactNode }) => (
  <DrawerSection id={`entitlement-create-${name}-title`} title={title} testId={`entitlement-create-${name}`}>
    {children}
  </DrawerSection>
);
