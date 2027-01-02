'use client';

/**
 * 45febbb2 — ONE ENTITLEMENT TABLE IS MADE AND EDITED IN A DRAWER over the Entitlement Table step. The address says what it holds
 * (`openTableOf`), so Back closes it and a link opens it; the list stays as it is behind it, because nothing is read from the server.
 *
 * EDITING IS A PART OF THE LEAVE TYPE'S ONE SAVE (../types/tab-save.tsx), and the Save in the drawer's foot asks that Save. Three things
 * hold it together, and each loses what HR typed when it is missing:
 *   · the drawer is drawn at the end of the page, outside the step's box, so its body says itself which step its cards belong to
 *     (`LEAVE_STEP_ATTR`). Without that a change here is on no step, and Save stays grey;
 *   · the fields belong to one table: `key={lineageId}` on `EntitlementBandsEditor` and on the date's provider. Going from one table to
 *     another is no new page, and without the key the first table's days would be saved under the second one's name (4a1abc4a);
 *   · the fields stay as they were drawn while something in them is not saved (`HoldWhileUnsaved`), also when the page behind is drawn
 *     again.
 *
 * CLOSING (X, Escape, a click beside it, Cancel) asks the screen's question while something is not saved
 * (components/leave-type-unsaved-guard.tsx), and so does Back. A Save that went through closes it. Opened again before the page after
 * that Save is there, it waits for it: the fields would show what was stored before.
 *
 * OPENING asks HR to save first while another change of the leave type is not saved (D5): the two would be saved together, and HR
 * would not see the other one from here.
 *
 * ITS EMPLOYEES ARE A SECOND CARD OF THAT SAVE, sent only when HR changed who is chosen. Before a change that moves somebody, the Save
 * asks, and what changes for each table stands in the place of the form (./drawer-view.tsx) until HR goes on or back.
 */
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { updateEntitlementTemplateAction } from '@/app/admin/leave/entitlements/templates/actions';
import type { CreatedTable } from '@/app/admin/leave/entitlements/templates/create-actions';
import { SelectionConfirm } from '@/app/admin/leave/entitlements/templates/entitlement-selection-confirm';
import { ChosenInWords, SelectionChoice, SelectionPreview } from '@/app/admin/leave/entitlements/templates/entitlement-selection-section';
import { useEmployeeSelection } from '@/app/admin/leave/entitlements/templates/entitlement-selection-state';
import type { LeaveTypeOwnTierRules, TableCarry } from '@/app/admin/leave/entitlements/templates/entitlement-tier-display';
import type { SavedTableEmployees } from '@/app/admin/actions';
import { selectionBtn, selectionPrimaryBtn, type SelectionFilterField } from '@/components/employee-selection-drawer';
import { OPEN_TABLE, useAskBeforeGoingTo } from '@/components/leave-type-unsaved';
import { EntitlementBandsEditor, EntitlementRangeCarry, EntitlementRangeDays, EntitlementRangeMaximum, type EditableBand } from '@/components/leave/entitlement-bands-editor';
import { EntitlementEffectiveFromField, EntitlementSaveModeNote, EntitlementSaveModeProvider } from '@/components/leave/entitlement-save-mode';
import { TableCarryFields } from '@/components/leave/table-carry-fields';
import { inputCls } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { SameSpace } from '@/components/ui/same-space';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import { tableField } from '@/lib/leave-type-card-fields';
import { EDIT_TABLE_PARAM, NEW_TABLE, NEW_TABLE_PARAM, openTableOf } from '@/lib/leave-configuration-tabs';
import { cn } from '@/lib/utils';
import type { EntitlementSelectionCheck } from '@/packs/leave/service';
import { HoldWhileUnsaved, LEAVE_STEP_ATTR, TabCardForm, useAfterSave, useDrawnBeforeSave, useOneSave, useSaveFirst, type TabCardAnswer } from '../types/tab-save';
import { addressWith } from './coverage-address';
import { CreateTable, TableCreated, type NewTableReach } from './create-table';
import { DrawerSection } from './drawer-section';
import { DrawerView, STEADY_BODY, useDrawerView } from './drawer-view';
import { OPENS_TABLE_ATTR } from './open-table';
import { useTablesSearchParams, writeTablesAddress } from './tables-address';

/** A table whose newest version is open, as the drawer edits it. */
export type DrawerTable = {
  lineageId: string;
  name: string;
  /** The open version's first day. */
  validFrom: string;
  /** Everybody without another table receives it. */
  isDefault: boolean;
  bands: EditableBand[];
  carry: TableCarry;
  /** Who it selects: the oldest of its open selections, which a save keeps, and how many there are. Null: nobody is chosen yet. */
  selection: { mode: 'criteria' | 'named'; criteria: Record<string, unknown>; rules: number } | null;
};

export type TableDrawerProps = {
  leaveType: { id: string; name: string };
  today: string;
  /** `MAX_SERVICE_BANDS`, from the server, so the ceiling has one definition. */
  maxTiers: number;
  ownTierRules: LeaveTypeOwnTierRules | null;
  /** The carry forward a new table starts with: its leave type's own, as the page was last drawn. */
  seedCarry: TableCarry;
  carryFromYear: number | null;
  filterFields: SelectionFilterField[];
  /** The limits a saved group may have besides the filters, for their names. */
  limitFields: SelectionFilterField[];
  /** The leave type's tables as the list on the page words them. `until`: the last day. */
  listed: { lineageId: string; validFrom: string; until: string | null; eligibility: ReactNode }[];
  /** The tables that can be edited. */
  tables: readonly DrawerTable[];
  /** Null where no table can be added (days per event). `reach`: what a table without employees does here, when it reaches nobody. */
  create: { reach: NewTableReach | null } | null;
};

/** What both drawers are told. */
export type DrawerDoor = { open: boolean; onClose: () => void; onCloseAutoFocus: (event: Event) => void };

const CLOSED = { [EDIT_TABLE_PARAM]: null, [NEW_TABLE_PARAM]: null };

/** Whether the drawer is open, for cards that are kept as they were drawn while HR has changed them: they hear it here. */
const IsOpen = createContext(true);

export function TableDrawer({ tables, create, ...props }: TableDrawerProps) {
  const router = useRouter();
  const asked = openTableOf(useTablesSearchParams());
  const saveFirst = useSaveFirst();
  const askFirst = useAskBeforeGoingTo();
  /** What it holds, also while it slides out. Another `times` starts it anew. */
  const [drawer, setDrawer] = useState({ open: false, holds: '', times: 0 });
  const [created, setCreated] = useState<CreatedTable | null>(null);
  /** What the last Save did to a table's employees, said until a table is opened again. */
  const [saved, setSaved] = useState<(SavedTableEmployees & { name: string }) | null>(null);
  /** When it was written: the page drawn before it still has the employees from before. */
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const counted = useRef(0);
  const found = tables.find((x) => x.lineageId === drawer.holds);
  /** The table being edited. Somebody else may have stopped it since: what HR typed stays, and the Save says so. */
  const [table, setTable] = useState(found);
  if (found && found !== table) setTable(found);

  const isHere = drawer.open && drawer.holds === asked;
  const wanted = isHere || (asked === NEW_TABLE ? create !== null : tables.some((x) => x.lineageId === asked)) ? asked : '';
  if (drawer.open && drawer.holds !== wanted) setDrawer(wanted === '' ? { ...drawer, open: false } : { open: true, holds: wanted, times: drawer.times + 1 });

  const opener = useRef<Element | null>(null);
  const isOpen = useRef(false);
  useEffect(() => {
    isOpen.current = drawer.open;
    if (drawer.open || wanted === '') return;
    if (saveFirst()) {
      writeTablesAddress(CLOSED, 'replaceState');
      return;
    }
    opener.current = document.activeElement === document.body ? null : document.activeElement;
    setCreated(null);
    setSaved(null);
    setDrawer(({ times }) => ({ open: true, holds: wanted, times: times + 1 }));
  }, [drawer.open, wanted, saveFirst]);

  // In the place of the entry that opened it, so Back then leads to where HR was before.
  const shut = useCallback(() => writeTablesAddress(CLOSED, 'replaceState'), []);
  const close = useCallback(() => {
    askFirst(addressWith(new URLSearchParams(window.location.search), CLOSED), shut);
  }, [askFirst, shut]);
  useAfterSave(({ leaving, selection, at }) => {
    if (selection) {
      // A group on the default table is not counted by the save: what the figures said before it.
      setSaved({ ...selection, employees: selection.employees ?? counted.current, name: table?.name ?? '' });
      setSavedAt(at);
    }
    // Asked for in the question before closing: that goes on by itself.
    if (isOpen.current && !leaving) shut();
  });

  const message = useRef<HTMLDivElement>(null);
  const onCloseAutoFocus = (event: Event) => {
    event.preventDefault();
    // Another table took its place, and has the focus.
    if (isOpen.current) return;
    if (message.current) {
      message.current.focus({ preventScroll: true });
      message.current.scrollIntoView?.({ block: 'center' });
      return;
    }
    const back = opener.current?.isConnected ? opener.current : document.querySelector(`[${OPENS_TABLE_ATTR}="${drawer.holds}"]`);
    if (back instanceof HTMLElement) back.focus();
  };
  const door: DrawerDoor = { open: drawer.open, onClose: close, onCloseAutoFocus };
  return (
    <IsOpen.Provider value={drawer.open}>
      {created ? <TableCreated ref={message} table={created} /> : null}
      {saved ? <EmployeesSaved saved={{ ...saved, name: tables.find((x) => x.lineageId === saved.lineageId)?.name ?? saved.name }} /> : null}
      {drawer.holds === '' ? null : drawer.holds !== NEW_TABLE ? (
        table ? <EditTable key={drawer.times} {...props} {...door} table={table} savedAt={savedAt} counted={counted} /> : null
      ) : create ? (
        <CreateTable
          key={drawer.times}
          {...props}
          {...door}
          reach={create.reach}
          onCreated={(done) => {
            setCreated(done);
            shut();
            redrawPageKeepingFrame(router);
          }}
        />
      ) : null}
    </IsOpen.Provider>
  );
}

/** Above the list, once the drawer has closed: how many employees the table has now. */
function EmployeesSaved({ saved: { name, employees, startsOn } }: { saved: SavedTableEmployees & { name: string } }) {
  const t = useTranslations('admin.entitlementSelection.panel.saved');
  const count = employees ?? 0;
  return (
    <div role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 [overflow-wrap:anywhere] dark:bg-emerald-500/10 dark:text-emerald-300" data-testid="entitlement-selection-saved">
      <p className="font-semibold">{startsOn ? t('later', { date: formatDmy(startsOn), count, table: name }) : t('now', { count, table: name })}</p>
      <p>{t('balances')}</p>
    </div>
  );
}

/** What the Save asks before employees move, and HR's answer. */
type Question = { check: EntitlementSelectionCheck; words: ReactNode; seeLosing: () => void };
type Asked = Question & { answer: (goOn: boolean) => void; /** HR went on, and it is being saved. */ going: boolean };

type EditProps = Omit<TableDrawerProps, 'tables' | 'create'> & DrawerDoor & { table: DrawerTable; savedAt: number | null; counted: { current: number } };

function EditTable({ table, savedAt, open, onClose, onCloseAutoFocus, ...props }: EditProps) {
  const t = useTranslations('admin.entitlementTemplates');
  const tPanel = useTranslations('admin.entitlementSelection.panel');
  const tCommon = useTranslations('common');
  const save = useOneSave('tables');
  const saving = save?.saving ?? false;
  // The fields start once, from a drawing that has everything this page has saved.
  const older = useDrawnBeforeSave(tableField(table.lineageId), savedAt);
  const [ready, setReady] = useState(!older);
  if (!ready && !older) setReady(true);

  // Nothing in it can be changed while it is being saved, and a browser takes the focus from what cannot be reached. Refused, HR goes on
  // where they were, unless the field to correct has taken it.
  const focused = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (saving) {
      focused.current = document.activeElement;
      return;
    }
    const back = focused.current;
    focused.current = null;
    if (!(back instanceof HTMLElement) || !back.isConnected) return;
    const timer = setTimeout(() => {
      if (document.activeElement === document.body) back.focus({ preventScroll: true });
    }, 0);
    return () => clearTimeout(timer);
  }, [saving]);

  const [asked, setAsked] = useState<Asked | null>(null);
  const saveButton = useRef<HTMLButtonElement>(null);
  const { box, leaveForm } = useDrawerView(asked ? 'confirm' : null, saveButton);
  const confirm = useCallback(
    (question: Question) =>
      new Promise<boolean>((answer) => {
        leaveForm();
        setAsked({ ...question, answer, going: false });
      }),
    [leaveForm],
  );
  // The Save waits for an answer. A question that is gone, by Back or with its drawer, has one: only the first answer counts.
  useEffect(() => {
    if (asked) return () => asked.answer(false);
  }, [asked]);
  const goOn = () => {
    if (!asked || asked.going) return;
    asked.answer(true);
    setAsked({ ...asked, going: true });
  };
  const goBack = () => setAsked(null);
  const failed = save?.failed ?? false;
  if (asked && (asked.going ? failed : !open)) setAsked(null);
  // The reason a Save was refused stands under the choice, which can be far down.
  useEffect(() => {
    if (failed) box.current?.querySelector('[data-tab-card="selection"] > [role="alert"]')?.scrollIntoView?.({ block: 'center' });
  }, [failed, box]);

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (next || saving || asked?.going) return;
        goBack();
        onClose();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
      onEscapeKeyDown={(event) => {
        if (!asked) return;
        // One step back, and not out of the drawer.
        event.preventDefault();
        if (!asked.going) goBack();
      }}
      title={asked ? tPanel('confirm.title', { table: table.name }) : `${t('editTemplateTitle')}: ${table.name}`}
      description={asked ? asked.words : props.leaveType.name}
      className={cn('lg:w-[56rem]', STEADY_BODY)}
      footer={asked ? (
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={cn(selectionBtn, 'pointer-coarse:min-h-11')} onClick={goBack} disabled={asked.going} data-testid="entitlement-drawer-back">
            {tPanel('confirm.back')}
          </button>
          {/* A double click on Save must not answer the question it opened. */}
          <button type="button" className={cn(selectionPrimaryBtn, 'pointer-coarse:min-h-11')} onClick={(e) => (e.detail > 1 ? undefined : goOn())} disabled={asked.going} aria-busy={asked.going} data-testid="entitlement-selection-confirm">
            <SaveWords saving={asked.going} />
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between" data-testid="entitlement-drawer-footer">
          {/* A long reason is read whole: it takes its room from the lower edge of the form, and the buttons stay where they are. */}
          <div aria-live="polite" className="flex max-h-40 min-h-10 min-w-0 overflow-y-auto text-sm leading-5 [overflow-wrap:anywhere] sm:flex-1" data-testid="entitlement-drawer-says">
            <p className="my-auto text-destructive">{save?.refusal}</p>
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <button type="button" className={cn(selectionBtn, 'pointer-coarse:min-h-11')} onClick={onClose} disabled={saving} data-testid="entitlement-drawer-cancel">
              {t('cancel')}
            </button>
            <button ref={saveButton} type="button" className={cn(selectionPrimaryBtn, 'pointer-coarse:min-h-11')} onClick={save?.save} disabled={!save?.changed || saving} aria-busy={saving} data-testid="entitlement-drawer-save">
              <SaveWords saving={saving} />
            </button>
          </div>
        </div>
      )}
    >
      <div ref={box} {...{ [LEAVE_STEP_ATTR]: 'tables' }} inert={saving || undefined} data-testid="entitlement-table-drawer">
        {ready ? (
          // Out of sight behind the question, and still there: it is what the Save sends.
          <div className={asked ? 'hidden' : 'space-y-4'}>
            <HoldWhileUnsaved name={OPEN_TABLE} settings={[tableField(table.lineageId)]}>
              <TableSettings {...props} table={table} />
              <EmployeesOfTable key={JSON.stringify([table.lineageId, table.selection])} {...props} table={table} confirm={confirm} />
            </HoldWhileUnsaved>
          </div>
        ) : (
          <p role="status" className="route-loading text-sm text-muted-foreground">{tCommon('loading')}</p>
        )}
        {asked ? (
          <DrawerView>
            <SelectionConfirm
              check={asked.check}
              tableLineageId={table.lineageId}
              saving={asked.going}
              onSeeLosing={() => {
                goBack();
                asked.seeLosing();
              }}
            />
          </DrawerView>
        ) : null}
      </div>
    </Drawer>
  );
}

function SaveWords({ saving }: { saving: boolean }) {
  const tLeave = useTranslations('admin.leave');
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  return (
    <SameSpace
      center
      show={saving ? 'saving' : 'save'}
      options={[
        { key: 'save', text: tLeave('save') },
        { key: 'saving', text: tBar('saving') },
      ]}
    />
  );
}

type PartProps = Omit<TableDrawerProps, 'tables' | 'create'> & { table: DrawerTable };

/** Everything a table says, as one card of the leave type's Save: it posts what its own save posts (templates/table-form.ts). */
function TableSettings({ table, leaveType, today, maxTiers, ownTierRules, carryFromYear }: PartProps) {
  const t = useTranslations('admin.entitlementTemplates');
  const tCreate = useTranslations('admin.entitlementSelection.create');
  const isOpen = useContext(IsOpen);
  const { lineageId } = table;
  return (
    <EntitlementSaveModeProvider key={lineageId} openValidFrom={table.validFrom} today={today}>
      <TabCardForm kind="table" needsBalance={table.name} outOfUse={!isOpen} action={updateEntitlementTemplateAction} className="space-y-4 rounded-lg" data-testid="entitlement-table-form">
        <input type="hidden" name="tablesLeaveTypeId" value={leaveType.id} />
        <input type="hidden" name="lineageId" value={lineageId} />
        {/* ⚠️ THE `key` IS THE FIX FOR A DATA-LOSS DEFECT (4a1abc4a). The editor takes its rows from `initial` once. Without the key the
            rows of the table HR opened before stay on screen for this one, and Save stores them: an 18-day table became 0 that way. The
            ranges are one state, drawn in two sections, and posted as the one `serviceBands` field. */}
        <EntitlementBandsEditor key={lineageId} initial={table.bands} maxBands={maxTiers} ownTierRules={ownTierRules}>
          <DrawerSection id="entitlement-form-basic" title={tCreate('basic')} testId="entitlement-form-basic">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block min-w-0 text-sm">
                <span className="mb-1 block text-muted-foreground">{tCreate('name')} *</span>
                <input className={inputCls} name="name" defaultValue={table.name} required />
              </label>
              {/* Not editable on an existing table: one that selects the Executives of Annual Leave and quietly started to hand out Sick
                  Leave is not an edit anybody would spot. */}
              <label className="block min-w-0 text-sm">
                <span className="mb-1 block text-muted-foreground">{t('templateLeaveType')}</span>
                <input className={cn(inputCls, 'bg-muted text-muted-foreground')} value={leaveType.name} readOnly />
              </label>
              {/* r224 — the date opens on the version's own start, so an ordinary save changes this version and starts no other. */}
              <div className="min-w-0 space-y-2 sm:col-span-2">
                <EntitlementEffectiveFromField />
                <EntitlementSaveModeNote />
              </div>
            </div>
          </DrawerSection>
          <DrawerSection id="entitlement-form-tiers" title={tCreate('tiers')} testId="entitlement-form-tiers">
            <EntitlementRangeDays />
          </DrawerSection>
          <DrawerSection id="entitlement-form-carry" title={tCreate('carry')} testId="entitlement-form-carry">
            {/* a32e894e Stage 2 — the table's own Carry Forward. Keyed like the editor above. */}
            <div className="grid gap-x-6 gap-y-5 lg:grid-cols-2">
              <div className="min-w-0 space-y-3">
                <h4 className="text-sm font-medium">{t('form.carry.title')}</h4>
                <TableCarryFields key={`carry-${lineageId}`} initial={table.carry} usedFromYear={carryFromYear}>
                  <EntitlementRangeCarry />
                </TableCarryFields>
              </div>
              <div className="min-w-0 space-y-3">
                <h4 className="text-sm font-medium">{t('form.maximum.title')}</h4>
                <EntitlementRangeMaximum />
              </div>
            </div>
          </DrawerSection>
        </EntitlementBandsEditor>
      </TabCardForm>
    </EntitlementSaveModeProvider>
  );
}

/**
 * Who the table is for, as a card of its own in the same Save: a change of its days alone never waits for the employees' figures, and
 * never writes them. The choice is posted as one text (lib/entitlement-employee-choice.ts), so what HR undid is no change. The day it
 * counts from is not the settings' Effective Date (D5), and the section says so.
 */
function EmployeesOfTable({ table, listed, today, filterFields, limitFields, confirm, counted }: PartProps & { confirm: (question: Question) => Promise<boolean>; counted: { current: number } }) {
  const t = useTranslations('admin.entitlementSelection');
  const isOpen = useContext(IsOpen);
  const formId = useId();
  const selection = useEmployeeSelection({ table, saved: table.selection, filterFields, on: isOpen });
  const now = useRef(selection);
  useEffect(() => {
    now.current = selection;
  });
  const ask = async (): Promise<TabCardAnswer> => {
    const { problem, check } = await selection.settled();
    if (problem !== null || !check) return { problem: problem ?? t('panel.draft.off.failed') };
    counted.current = check.chosen;
    const moves = check.withoutTable.joining + check.withoutTable.leaving > 0 || check.tables.some((x) => x.joining + x.leaving > 0);
    if (!moves) return null;
    return { confirm: () => confirm({ check, words: <ChosenInWords selection={now.current} limitFields={limitFields} />, seeLosing: () => now.current.see('losing') }) };
  };
  // A table that has not started has its employees from its first day.
  const starts = listed.reduce((first, x) => (x.lineageId === table.lineageId && x.validFrom < first ? x.validFrom : first), table.validFrom);
  const from = selection.check?.startsLater ? selection.check.asOf : starts > today ? starts : null;
  return (
    <DrawerSection id="entitlement-form-employees" title={t('create.employees')} testId="entitlement-form-employees">
      <TabCardForm
        id={formId}
        kind="selection"
        follows={['basis']}
        ask={ask}
        outOfUse={!isOpen}
        onRefused={(code) => {
          selection.readAgain();
          if (code === 'overlap') selection.see('inOther');
        }}
        className="space-y-2 rounded-lg"
        data-testid="entitlement-selection-form"
      >
        <input type="hidden" name="lineageId" value={table.lineageId} />
        <input type="hidden" name="selection" value={selection.text} />
        <input type="hidden" name="basis" value={selection.check?.basis ?? ''} />
        <SelectionChoice
          selection={selection}
          limitFields={limitFields}
          legacyRules={table.selection?.rules}
          countsFrom={from ? t('panel.countsFrom', { date: formatDmy(from) }) : t('panel.countsToday')}
        />
        {/* 1472380d — nothing works balances out on the day a table or a move for a later day starts. Saving the employees as they are
            does, and a card without a change is not sent: this tick is the change. */}
        {table.selection ? (
          <label className="flex items-start gap-2 text-xs leading-4 text-muted-foreground pointer-coarse:min-h-11 pointer-coarse:items-center">
            <input type="checkbox" name="balancesAgain" />
            {t('panel.balancesAgain')}
          </label>
        ) : null}
      </TabCardForm>
      <SelectionPreview selection={selection} formId={formId} />
    </DrawerSection>
  );
}
