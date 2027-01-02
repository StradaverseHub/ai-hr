/**
 * Board 10581fd1 (part 2) — THE SCREEN OF ONE LEAVE TYPE WITH ALL ITS STEPS, for the DOM and the browser tests: the shipping screen, guard,
 * cards and entitlement table form, drawn by a stand-in for the server and moved through by a stand-in for Next's router. Fictional
 * values only.
 *
 * WHAT THE STAND-INS KEEP TO, because the screen depends on it:
 *   · the server keeps what is stored. A drawing carries the settings it was made from (`drawn`) and when it was begun (`at`, the server's
 *     clock); the Save compares what a card was drawn with, by the lists the real one uses (lib/leave-type-card-fields.ts), and
 *     writes every card or none;
 *   · the router. `push` and `replace` ask the server and change the address when the answer is drawn, and a later move drops an answer
 *     that is still on its way. `history.pushState` changes the address and draws nothing. The browser's Back shows the drawing that
 *     entry had, which can be an older one.
 *
 * Test files that use it start with
 *   vi.mock('next/navigation', async () => (await import('./helpers/address-store')).navigation);
 * The step Entitlement Table is a server drawing (entitlement-tables-block.tsx); its parts that hold something are the real ones here,
 * put together as that file does: the default table, and the drawer that edits a table or makes a new one, opened by its links.
 */
import Link from 'next/link';
import { act } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import type { LeaveTypeTabCard } from '../../app/admin/actions';
import type { LeaveTypeProrationView } from '../../core/leave-type-proration';
import type { LeaveTypeScheduleView } from '../../core/leave-type-schedule';
import { CoverageCards } from '../../app/admin/leave-config/entitlement-tables/coverage-cards';
import { DefaultTableRow } from '../../app/admin/leave-config/entitlement-tables/default-table-row';
import { OpenTable } from '../../app/admin/leave-config/entitlement-tables/open-table';
import { OpenTableFromHash } from '../../app/admin/leave-config/entitlement-tables/open-table-from-hash';
import { TableDrawer, type DrawerTable } from '../../app/admin/leave-config/entitlement-tables/table-drawer';
import { LeaveTypeScreen, type SettingsDraw, type TablesDraw } from '../../app/admin/leave-config/types/leave-type-screen';
import type { LeaveTypeStepProps, LeaveTypeTabsData } from '../../app/admin/leave-config/types/leave-type-tabs';
import type { LeaveTypeScreenStep } from '../../app/admin/leave-config/types/leave-type-step-bar';
import { LEAVE_TYPE_WORKSPACE_ATTR, WORKSPACE_CLS, WORKSPACE_FOOT_CLS } from '../../app/admin/leave-config/types/leave-type-workspace';
import { HoldWhileUnsaved, SaveFirst, type SaveLeaveTypeTab } from '../../app/admin/leave-config/types/tab-save';
import { LeaveTypeUnsavedGuard } from '../../components/leave-type-unsaved-guard';
import { LEAVE_TYPE_SCREEN_VIEWS, NEW_TABLE, leaveTypeScreenHref, leaveTypeViewFrom, type LeaveTypeScreenView } from '../../lib/leave-configuration-tabs';
import { cardStillAsDrawn, DRAWN_COLUMNS, DRAWN_MESSAGE_KEYS, leaveTypeCardFields, tableField, type LeaveTypeDrawn } from '../../lib/leave-type-card-fields';
import { openAddress, router } from './address-store';
import { nothingChanges, workflowField } from './approval-workflow-field';
import { SCHEDULED_TYPE, prorationView, scheduleView } from './automatic-scheduler-screens';
import { drawerProps, TYPE_CARRY } from './entitlement-create-screens';
import { replacementLeaveType } from './follow-rl-credit-screens';
import { payItems } from './leave-pay-item-screens';

export const LEAVE_ID = SCHEDULED_TYPE;
export const NAME = 'Annual Leave';
export const STANDARD_TABLE = '0bbbbbbb-0000-4000-8000-000000000001';
export const OFFICE_TABLE = '0bbbbbbb-0000-4000-8000-000000000002';
export const at = (view: LeaveTypeScreenView, extra?: Record<string, string>) => leaveTypeScreenHref(LEAVE_ID, view, extra);

type Table = { name: string; days: string; validFrom: string; selection?: DrawerTable['selection'] };
export type Stored = {
  type: LeaveTypeTabsData;
  defaultTable: string | null;
  tables: Record<string, Table>;
  carry: typeof TYPE_CARRY;
  /** Leave Policy's scheduler, and Allow proration under it. */
  schedule: LeaveTypeScheduleView;
  proration: LeaveTypeProrationView;
};
/** Annual Leave with a balance: every setting the tests change, as it is stored at first. */
export const storedAnnual = (over: Partial<LeaveTypeTabsData> = {}): Stored => ({
  type: replacementLeaveType({
    id: LEAVE_ID, name: NAME, code: 'ANNUAL_FIC', role: null, entitlementType: 'balance', yearCycleOverride: 'c2c', offersEmergencyLeave: false,
    allowNegativeBalance: false, maxNegativeBalance: null, minAdvanceDays: 3, minAdvanceDayType: 'calendar_days', rules: { accrualMethod: 'grant_on_hire_prorated' }, ...over,
  }),
  defaultTable: null,
  tables: { [STANDARD_TABLE]: { name: 'Standard Table', days: '18.00', validFrom: '2026-01-01' }, [OFFICE_TABLE]: { name: 'Office Table', days: '20.00', validFrom: '2026-01-01' } },
  carry: TYPE_CARRY,
  schedule: scheduleView(),
  proration: prorationView(),
});

/** The words of the application, which the test gives in the language it draws. */
type Words = { admin: { leaveConfigMap: { item: Record<string, string>; stepDescription: Record<string, string> } } };
const STEPS = [['leaveTypes', 'type'], ['leavePolicy', 'policy'], ['leaveApplicationRules', 'application'], ['entitlementTables', 'tables']] as const;
type Drawing = { settings: SettingsDraw | null; tables: TablesDraw | null; steps: LeaveTypeScreenStep[]; view: LeaveTypeScreenView; notice: string | null };

const text = (value: unknown) => JSON.stringify(value ?? null);
function drawnOf(stored: Stored): LeaveTypeDrawn {
  const { type } = stored;
  return {
    ...Object.fromEntries([...DRAWN_COLUMNS, 'reasons', ...DRAWN_MESSAGE_KEYS.map((key) => `message:${key}`)].map((setting) => [setting, 'null'])),
    name: text(type.name), code: text(type.code), description: text(type.description), entitlement_type: text(type.entitlementType), paid: text(type.paid), allow_unpaid_leave: text(type.allowUnpaidLeave),
    allow_negative_balance: text(type.allowNegativeBalance), max_negative_balance: text(type.maxNegativeBalance), min_advance_days: text(type.minAdvanceDays), year_cycle: text(type.yearCycleOverride),
    carry_forward_max: text(stored.carry.days), default_entitlement_template_lineage_id: text(stored.defaultTable),
    schedule: text([stored.schedule.enabled, stored.schedule.hour, stored.schedule.existing, stored.schedule.newJoiners]), proration: text([stored.proration.joiners, stored.proration.leavers]),
    ...Object.fromEntries(Object.entries(stored.tables).map(([lineageId, table]) => [tableField(lineageId), text(table)])),
  };
}

/** What one card writes, of the settings the tests look at. Any other card is taken and changes nothing. */
function written(stored: Stored, card: LeaveTypeTabCard): Stored {
  const posted = (name: string) => card.entries.find(([field]) => field === name)?.[1];
  const on = (name: string) => posted(name) === '1';
  const type = { ...stored.type };
  if (card.kind === 'schedule') return { ...stored, schedule: { ...stored.schedule, enabled: on('scheduleEnabled'), hour: Number(posted('scheduleHour')), existing: on('scheduleExisting'), newJoiners: on('scheduleNewJoiners') } };
  if (card.kind === 'proration') return { ...stored, proration: { ...stored.proration, joiners: on('prorateJoiners'), leavers: on('prorateLeavers') } };
  if (card.kind === 'defaultTable') return { ...stored, defaultTable: posted('defaultTemplateLineageId') || null };
  if (card.kind === 'table') {
    const lineageId = posted('lineageId')!;
    const [band] = JSON.parse(posted('serviceBands')!) as { days: number }[];
    return { ...stored, tables: { ...stored.tables, [lineageId]: { ...stored.tables[lineageId]!, name: posted('name')!, days: Number(band!.days).toFixed(2) } } };
  }
  if (card.kind === 'selection') {
    const lineageId = posted('lineageId')!;
    const { mode, criteria = {} } = JSON.parse(posted('selection')!) as { mode: 'criteria' | 'named'; criteria?: Record<string, unknown> };
    return { ...stored, tables: { ...stored.tables, [lineageId]: { ...stored.tables[lineageId]!, selection: { mode, criteria, rules: 1 } } } };
  }
  if (posted('identity') === '1') Object.assign(type, { name: posted('name'), code: posted('code') ?? type.code, entitlementType: posted('entitlementType') ?? type.entitlementType });
  if (on('yearCycle')) Object.assign(type, { yearCycleOverride: posted('yearCycleValue'), eventDaysPerEvent: posted('eventDaysPerEvent') ?? null });
  if (posted('minAdvance') === '1') type.minAdvanceDays = posted('minAdvanceDays') ? Number(posted('minAdvanceDays')) : null;
  if (card.kind === 'negativeBalance') Object.assign(type, { allowNegativeBalance: posted('allowNegativeBalanceValue') === 'yes', maxNegativeBalance: posted('maxNegativeBalance') ? Number(posted('maxNegativeBalance')) : null });
  if (card.kind === 'unpaidLeave') type.allowUnpaidLeave = posted('allowUnpaid') === 'yes';
  return { ...stored, type };
}

export type Sent = Parameters<SaveLeaveTypeTab>[0];
export const CHANGED = 'Another administrator changed this section after you opened it.';

/** One leave type on the server, with the administrators who change it. */
export class OneSaveServer {
  stored: Stored;
  clock = 1_000;
  /** Every Save that reached the server. */
  saves: Sent[] = [];
  /** Every address the server drew, in order: one entry for each read of the page. */
  reads: string[] = [];
  /** Given, it answers the next Saves instead of the stand-in. */
  answer: SaveLeaveTypeTab | null = null;
  /** The next drawings wait for this. */
  hold: Promise<void> | null = null;
  /** What this test's page draws beside the stored settings. */
  props: Partial<LeaveTypeStepProps> = {};
  /** The same for the drawer of an entitlement table. */
  drawer: Partial<ComponentProps<typeof TableDrawer>> = {};
  /** What a Save answers about a table's employees: how many they are then, and the day it takes effect when that is after today. */
  employees: { employees: number | null; startsOn: string | null } = { employees: 64, startsOn: null };
  /** The steps of the bar when a test gives them itself (what is completed, a leave type with three of them). */
  steps: LeaveTypeScreenStep[] | null = null;
  show: ((drawing: Drawing) => void) | null = null;
  private words: Words;

  constructor(words: unknown, stored: Stored = storedAnnual()) {
    this.words = words as Words;
    this.stored = stored;
  }

  /** Another administrator's Save, or an action of its own: stored a moment later than everything before it. */
  change(over: Partial<Stored> | ((now: Stored) => Stored)) {
    this.clock += 10;
    this.stored = typeof over === 'function' ? over(this.stored) : { ...this.stored, ...over };
  }

  draw(url: URL): Drawing {
    this.clock += 10;
    this.reads.push(url.pathname + url.search);
    const noBalance = this.stored.type.entitlementType === 'none';
    const asked = leaveTypeViewFrom(url.searchParams.get('view'));
    const view = asked === 'tables' && noBalance ? 'type' : asked;
    const { item, stepDescription } = this.words.admin.leaveConfigMap;
    const from = { at: this.clock, drawn: drawnOf(this.stored) };
    return {
      view,
      notice: url.searchParams.get('error'),
      steps: this.steps ?? STEPS.flatMap(([id, opens]) => (opens === 'tables' && noBalance ? [] : [{ id, view: opens, label: item[id]!, description: stepDescription[id]!, href: at(opens), done: true }])),
      settings: view === 'tables' ? null : { ...from, props: { ...stepProps(this.stored), ...this.props } },
      tables: view === 'tables' ? { ...from, node: <TablesStep stored={this.stored} drawer={this.drawer} /> } : null,
    };
  }

  save: SaveLeaveTypeTab = async (input) => {
    this.saves.push(input);
    if (this.answer) return this.answer(input);
    return this.commit(input);
  };
  commit: SaveLeaveTypeTab = async (input) => {
    const now = drawnOf(this.stored);
    const errors = input.cards.flatMap((card, index) => {
      const posted = (name: string) => card.entries.find(([field]) => field === name)?.[1];
      const fields = leaveTypeCardFields(card.kind, posted, card.drawn);
      return card.drawn && !cardStillAsDrawn(fields, card.drawn, now) ? [{ index, error: CHANGED, code: 'changed' }] : [];
    });
    if (errors.length > 0) return { ok: false, errors };
    this.change((before) => input.cards.reduce(written, before));
    const chosen = input.cards.find((card) => card.kind === 'selection')?.entries.find(([field]) => field === 'lineageId')?.[1];
    return { ok: true, saved: input.cards.length, drawn: drawnOf(this.stored), at: this.clock, ...(chosen ? { selection: { lineageId: chosen, ...this.employees } } : {}) };
  };
}

/** What HR's fields are drawn from (leave-type-settings.tsx). */
export function stepProps({ type, schedule, proration }: Stored): LeaveTypeStepProps {
  const noop = () => {};
  return {
    type,
    sweep: { leaveTypeName: type.name, annualLeave: false, earnedMethods: ['earned_monthly', 'earned_daily'], refusal: null, needsConfirming: false, notInUse: false },
    payItems: payItems(),
    approvalWorkflow: workflowField(),
    checkWorkflowAction: nothingChanges,
    schedule,
    proration,
    checkNoBalanceAction: async () => ({ ok: true, employees: 0 }),
    updateTypeAction: noop,
    setTypeRulesAction: noop,
  };
}

/** The parts of Entitlement Table that hold something, put together as the server does. */
function TablesStep({ stored, drawer }: { stored: Stored; drawer: OneSaveServer['drawer'] }) {
  const inForce = Object.entries(stored.tables).map(([lineageId, { name }]) => ({ lineageId, name }));
  const isDefault = inForce.find((x) => x.lineageId === stored.defaultTable);
  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold">Entitlement Tables</h2>
      <OpenTable leaveTypeId={LEAVE_ID} table={NEW_TABLE}>Create a table</OpenTable>
      <CoverageCards typeId={LEAVE_ID} figures={{ covered: 4, uncovered: 1, review: 0, tables: 2 }} />
      <TableDrawer
        {...drawerProps({
          leaveType: { id: LEAVE_ID, name: stored.type.name },
          seedCarry: stored.carry,
          tables: Object.entries(stored.tables).map(([lineageId, x]) => ({
            lineageId, name: x.name, validFrom: x.validFrom, isDefault: lineageId === stored.defaultTable, carry: stored.carry, selection: x.selection ?? null,
            bands: [{ fromYears: '0', toYears: '', days: x.days, carryForwardDays: '', maxBalanceDays: '' }],
          })),
          ...drawer,
        })}
      />
      <HoldWhileUnsaved key={LEAVE_ID} name="default-table" settings={['default_entitlement_template_lineage_id']}>
        <DefaultTableRow leaveTypeId={LEAVE_ID} returnFields={null} tables={inForce} saved={isDefault ? { ...isDefault, inForce: true } : null} />
      </HoldWhileUnsaved>
      <ul>
        {inForce.map((x) => (
          <li key={x.lineageId} data-testid={`row-${x.lineageId}`}>
            {x.name} <OpenTable leaveTypeId={LEAVE_ID} table={x.lineageId}>Edit {x.name}</OpenTable>
          </li>
        ))}
      </ul>
      <SaveFirst>
        <form onSubmit={(event) => { event.preventDefault(); stopped.push('Standard Table'); }}>
          <button type="submit">Stop a table</button>
        </form>
      </SaveFirst>
      <OpenTableFromHash tables={inForce.map((x) => x.lineageId)} canCreate />
    </div>
  );
}
/** The tables an action of its own stopped. */
export const stopped: string[] = [];

type Entry = { n: number };
/** Next's router, as far as this screen meets it. */
const browser = {
  server: null as OneSaveServer | null,
  /** The drawing each entry of the history was left with. */
  entries: new Map<number, Drawing>(),
  now: null as Drawing | null,
  last: 0,
  turn: 0,
  moving: false,
};
const native = { pushState: window.history.pushState.bind(window.history), replaceState: window.history.replaceState.bind(window.history) };
for (const name of ['pushState', 'replaceState'] as const) {
  window.history[name] = (state: unknown, unused: string, url?: string | URL | null) => {
    if (!browser.server || browser.moving) return native[name](state, unused, url);
    // A change of the address by the screen itself: an answer still on its way is dropped, and the entry keeps the drawing of now.
    browser.turn++;
    const kept = (state as Entry | null)?.n ?? (name === 'replaceState' ? (window.history.state as Entry | null)?.n : undefined) ?? ++browser.last;
    if (browser.now) browser.entries.set(kept, browser.now);
    native[name]({ n: kept }, unused, url);
  };
}
window.addEventListener('popstate', (event) => {
  const drawing = browser.entries.get((event.state as Entry | null)?.n ?? -1);
  if (!browser.server || !drawing) return;
  browser.turn++;
  browser.now = drawing;
  act(() => browser.server?.show?.(drawing));
});
async function visit(href: string, how: 'pushState' | 'replaceState') {
  const { server } = browser;
  if (!server) return;
  const mine = ++browser.turn;
  const url = new URL(href, window.location.href);
  const drawing = server.draw(url);
  await (server.hold ?? new Promise<void>((done) => setTimeout(done, 0)));
  if (mine !== browser.turn || server !== browser.server) return;
  const n = how === 'pushState' ? ++browser.last : ((window.history.state as Entry | null)?.n ?? ++browser.last);
  browser.entries.set(n, drawing);
  browser.now = drawing;
  act(() => {
    browser.moving = true;
    window.history[how]({ n }, '', url);
    browser.moving = false;
    server.show?.(drawing);
  });
}

/** Opens the leave type at an address, as a link from elsewhere or a reload does. Give the result to `render`. */
export function openLeaveType(server: OneSaveServer, href: string): { drawing: Drawing } {
  browser.server = null;
  openAddress(href, { n: ++browser.last });
  browser.entries.clear();
  const drawing = server.draw(new URL(href, window.location.href));
  browser.now = drawing;
  browser.entries.set(browser.last, drawing);
  browser.server = server;
  router.push.mockImplementation((to: string) => void visit(to, 'pushState'));
  router.replace.mockImplementation((to: string) => void visit(to, 'replaceState'));
  return { drawing };
}
/** Between two tests: nothing of the last screen answers any more. */
export function leaveLeaveType() {
  browser.server = null;
  browser.turn++;
  stopped.length = 0;
}

/** The page of one leave type (types/page.tsx). `foot` is where a running recalculation is shown; the tests that leave have a link there. */
export function OneLeaveType({ server, drawing: first, header = null, foot = <Link href="/admin/leave-config/types">Leave Configuration</Link> }: { server: OneSaveServer; drawing: Drawing; header?: ReactNode; foot?: ReactNode }) {
  const [drawing, setDrawing] = useState(first);
  useEffect(() => {
    server.show = setDrawing;
    return () => {
      server.show = null;
    };
  }, [server]);
  return (
    <LeaveTypeUnsavedGuard name={server.stored.type.name}>
      <div {...{ [LEAVE_TYPE_WORKSPACE_ATTR]: '' }} className={WORKSPACE_CLS}>
        {header}
        <LeaveTypeScreen
          leaveTypeId={LEAVE_ID}
          steps={drawing.steps}
          settings={drawing.settings}
          tables={drawing.tables}
          notice={drawing.notice ? <p role="alert">{drawing.notice}</p> : null}
          noticeOn={drawing.view}
          saveTabAction={server.save}
        />
        <div className={WORKSPACE_FOOT_CLS}>{foot}</div>
      </div>
    </LeaveTypeUnsavedGuard>
  );
}
/** The same inside the application's words. */
export const inWords = (locale: string, messages: unknown, node: ReactNode, onError?: (error: unknown) => void) => (
  <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={messages as never} onError={onError}>
    {node}
  </NextIntlClientProvider>
);
/** The box of one step; null while it was never opened. */
export const stepBox = (view: LeaveTypeScreenView) => document.querySelector<HTMLElement>(`[data-leave-step="${view}"]`);
export const openedSteps = () => LEAVE_TYPE_SCREEN_VIEWS.filter((view) => stepBox(view) !== null);
export const shownStep = () => LEAVE_TYPE_SCREEN_VIEWS.filter((view) => stepBox(view) && !stepBox(view)!.hidden);
