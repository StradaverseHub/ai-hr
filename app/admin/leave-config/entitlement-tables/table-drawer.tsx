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
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { updateEntitlementTemplateAction } from '@/app/admin/leave/entitlements/templates/actions';
import type { CreatedTable } from '@/app/admin/leave/entitlements/templates/create-actions';
import { EntitlementTableSelection } from '@/app/admin/leave/entitlements/templates/entitlement-selection-panel';
import type { LeaveTypeOwnTierRules, TableCarry } from '@/app/admin/leave/entitlements/templates/entitlement-tier-display';
import { selectionBtn, selectionPrimaryBtn, type SelectionFilterField } from '@/components/employee-selection-drawer';
import { OPEN_TABLE, useAskBeforeGoingTo } from '@/components/leave-type-unsaved';
import { EntitlementBandsEditor, EntitlementRangeCarry, EntitlementRangeDays, EntitlementRangeMaximum, type EditableBand } from '@/components/leave/entitlement-bands-editor';
import { EntitlementEffectiveFromField, EntitlementSaveModeNote, EntitlementSaveModeProvider } from '@/components/leave/entitlement-save-mode';
import { TableCarryFields } from '@/components/leave/table-carry-fields';
import { inputCls } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { SameSpace } from '@/components/ui/same-space';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { tableField } from '@/lib/leave-type-card-fields';
import { EDIT_TABLE_PARAM, NEW_TABLE, NEW_TABLE_PARAM, openTableOf } from '@/lib/leave-configuration-tabs';
import { cn } from '@/lib/utils';
import { HoldWhileUnsaved, LEAVE_STEP_ATTR, TabCardForm, useAfterSave, useDrawnBeforeSave, useOneSave, useSaveFirst } from '../types/tab-save';
import { addressWith } from './coverage-address';
import { CreateTable, TableCreated, type NewTableReach } from './create-table';
import { DrawerSection } from './drawer-section';
import { OPENS_TABLE_ATTR } from './open-table';
import { useTablesSearchParams, writeTablesAddress } from './tables-address';

/** A table whose newest version is open, as the drawer edits it. */
export type DrawerTable = {
  lineageId: string;
  name: string;
  /** The open version's first day. */
  validFrom: string;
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
    setDrawer(({ times }) => ({ open: true, holds: wanted, times: times + 1 }));
  }, [drawer.open, wanted, saveFirst]);

  // In the place of the entry that opened it, so Back then leads to where HR was before.
  const shut = useCallback(() => writeTablesAddress(CLOSED, 'replaceState'), []);
  const close = useCallback(() => {
    askFirst(addressWith(new URLSearchParams(window.location.search), CLOSED), shut);
  }, [askFirst, shut]);
  useAfterSave(({ leaving }) => {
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
      {drawer.holds === '' ? null : drawer.holds !== NEW_TABLE ? (
        table ? <EditTable key={drawer.times} {...props} {...door} table={table} /> : null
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

function EditTable({ table, open, onClose, onCloseAutoFocus, ...props }: Omit<TableDrawerProps, 'tables' | 'create' | 'listed'> & DrawerDoor & { table: DrawerTable }) {
  const t = useTranslations('admin.entitlementTemplates');
  const tLeave = useTranslations('admin.leave');
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  const tCommon = useTranslations('common');
  const save = useOneSave('tables');
  const saving = save?.saving ?? false;
  // The fields start once, from a drawing that has everything this page has saved.
  const older = useDrawnBeforeSave(tableField(table.lineageId));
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

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => (next || saving ? undefined : onClose())}
      onCloseAutoFocus={onCloseAutoFocus}
      title={`${t('editTemplateTitle')}: ${table.name}`}
      description={props.leaveType.name}
      className="lg:w-[56rem]"
      footer={
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between" data-testid="entitlement-drawer-footer">
          <div aria-live="polite" className="flex h-10 min-w-0 overflow-y-auto text-sm leading-5 [overflow-wrap:anywhere] sm:flex-1" data-testid="entitlement-drawer-says">
            <p className="my-auto text-destructive">{save?.refusal}</p>
          </div>
          <div className="flex shrink-0 justify-end gap-2">
            <button type="button" className={cn(selectionBtn, 'pointer-coarse:min-h-11')} onClick={onClose} disabled={saving} data-testid="entitlement-drawer-cancel">
              {t('cancel')}
            </button>
            <button type="button" className={cn(selectionPrimaryBtn, 'pointer-coarse:min-h-11')} onClick={save?.save} disabled={!save?.changed || saving} aria-busy={saving} data-testid="entitlement-drawer-save">
              <SameSpace
                center
                show={saving ? 'saving' : 'save'}
                options={[
                  { key: 'save', text: tLeave('save') },
                  { key: 'saving', text: tBar('saving') },
                ]}
              />
            </button>
          </div>
        </div>
      }
    >
      <div {...{ [LEAVE_STEP_ATTR]: 'tables' }} inert={saving || undefined} className="space-y-4" data-testid="entitlement-table-drawer">
        {ready ? (
          <HoldWhileUnsaved name={OPEN_TABLE} settings={[tableField(table.lineageId)]}>
            <TableSettings {...props} table={table} />
            <EmployeesOfTable {...props} table={table} />
          </HoldWhileUnsaved>
        ) : (
          <p role="status" className="route-loading text-sm text-muted-foreground">{tCommon('loading')}</p>
        )}
      </div>
    </Drawer>
  );
}

type PartProps = Omit<TableDrawerProps, 'tables' | 'create' | 'listed'> & { table: DrawerTable };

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

function EmployeesOfTable({ table, leaveType, filterFields, limitFields }: PartProps) {
  const tCreate = useTranslations('admin.entitlementSelection.create');
  return (
    <DrawerSection id="entitlement-form-employees" title={tCreate('employees')} testId="entitlement-form-employees">
      <EntitlementTableSelection
        key={table.lineageId}
        templateLineageId={table.lineageId}
        tableName={table.name}
        leaveTypeName={leaveType.name}
        mode={table.selection?.mode ?? null}
        criteria={table.selection?.criteria ?? null}
        filterFields={filterFields}
        limitFields={limitFields}
        legacyRuleCount={table.selection?.rules ?? 0}
      />
    </DrawerSection>
  );
}
