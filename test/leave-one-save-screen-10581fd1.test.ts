/**
 * Board 10581fd1 (part 2) — WHICH DRAWING A STEP OF A LEAVE TYPE'S SCREEN SHOWS (`advance`, types/leave-type-screen.tsx). The server draws
 * the page again after a Save, after Discard Changes and when a step is read; each step takes the newest drawing where nothing is
 * unsaved, and its fields start again only where a stored value differs from what they hold. The same rules on the shipping screen:
 * test/leave-one-save-10581fd1.dom.test.tsx. Fictional values.
 */
import { describe, expect, it } from 'vitest';
import { advance, type SettingsDraw, type TablesDraw } from '../app/admin/leave-config/types/leave-type-screen';
import type { LeaveTypeStepProps } from '../app/admin/leave-config/types/leave-type-tabs';
import type { LeaveTypeScreenStep } from '../app/admin/leave-config/types/leave-type-step-bar';
import type { LeaveTypeScreenView } from '../lib/leave-configuration-tabs';

type Held = Parameters<typeof advance>[0];
type Now = Parameters<typeof advance>[1];
const DEFAULT_TABLE = 'default_entitlement_template_lineage_id';
const bar = (...views: LeaveTypeScreenView[]): LeaveTypeScreenStep[] => views.map((view) => ({ id: view, view, label: view, description: '', href: `/${view}`, done: true }));
const ALL = bar('type', 'policy', 'application', 'tables');
const NOTHING: Held = { steps: [], stepsAt: -1, newest: null, settings: {}, tables: null, opened: [] };
const settings = (at: number, drawn: Record<string, string> = { min_advance_days: '3' }): SettingsDraw => ({ at, drawn, props: {} as LeaveTypeStepProps });
const tables = (at: number, drawn: Record<string, string> = {}): TablesDraw => ({ at, drawn, node: `drawn at ${at}` });
const now = (over: Partial<Now>): Now => ({ steps: ALL, settings: null, tables: null, shown: 'application', unsaved: [], writes: [], ...over });
/** The screen on Application Rules, drawn at 10 with a notice of 3 days. */
const open = (shown: LeaveTypeScreenView = 'application') => advance(NOTHING, now({ settings: settings(10), shown }));

describe('the step on the screen', () => {
  it('is drawn once; the same drawing again changes nothing', () => {
    const first = settings(10);
    const held = advance(NOTHING, now({ settings: first }));
    expect(held).toEqual({ steps: ALL, stepsAt: 10, newest: first, settings: { application: { draw: first, key: 0 } }, tables: null, opened: ['application'] });
    expect(advance(held, now({ settings: first }))).toBe(held);
  });

  it('a newer drawing with the same values takes its place under the same fields; with other values the fields start again', () => {
    const held = open();
    const same = settings(20);
    expect(advance(held, now({ settings: same })).settings.application).toEqual({ draw: same, key: 0 });
    const other = settings(20, { min_advance_days: '7' });
    expect(advance(held, now({ settings: other })).settings.application).toEqual({ draw: other, key: 1 });
  });

  it('with something unsaved it stays on the drawing its fields were built from, and takes the newer one once that is gone', () => {
    const held = open();
    const newer = settings(20, { min_advance_days: '7' });
    const kept = advance(held, now({ settings: newer, unsaved: ['application'] }));
    expect([kept.newest, kept.settings.application]).toEqual([newer, held.settings.application]);
    // Another step that is opened now starts from the newest, and is not held back by this one.
    const other = advance(kept, now({ settings: newer, shown: 'policy', unsaved: ['application'] }));
    expect([other.opened, other.settings.policy, other.settings.application]).toEqual([['policy', 'application'], { draw: newer, key: 0 }, held.settings.application]);
    expect(advance(other, now({ settings: newer, shown: 'policy' })).settings.application).toEqual({ draw: newer, key: 1 });
  });
});

describe('after a Save', () => {
  it('a drawing begun before it is not used; the one begun after it, with what was saved, restarts nothing', () => {
    const held = open();
    const writes = [{ at: 30, values: { min_advance_days: '7' } }];
    expect(advance(held, now({ settings: settings(25), writes }))).toMatchObject({ newest: { at: 10 }, settings: { application: { key: 0 } } });
    const after = settings(40, { min_advance_days: '7' });
    expect(advance(held, now({ settings: after, writes })).settings.application).toEqual({ draw: after, key: 0 });
    // Somebody else changed it again in between: that is not what the fields hold.
    const changed = settings(40, { min_advance_days: '9' });
    expect(advance(held, now({ settings: changed, writes })).settings.application).toEqual({ draw: changed, key: 1 });
  });

  it('Entitlement Table is shown as the address asks for it even when it was drawn before, marked as without what was saved', () => {
    const writes = [{ at: 30, values: { [DEFAULT_TABLE]: '"a"' } }];
    const older = tables(20);
    const held = advance(NOTHING, now({ tables: older, shown: 'tables', writes }));
    expect(held.tables).toEqual({ from: older, draw: { ...older, at: 31 } });
    expect(advance(held, now({ tables: older, shown: 'tables', writes })), 'and not again and again').toBe(held);
    const after = tables(40);
    expect(advance(held, now({ tables: after, shown: 'tables', writes })).tables).toEqual({ from: after, draw: after });
  });
});

describe('the steps', () => {
  it('a hidden step takes the newest drawing; a change of the tables alone restarts no field of the settings', () => {
    const held = advance(open('type'), now({ settings: settings(20), shown: 'policy' }));
    const moved = settings(30, { min_advance_days: '3', [DEFAULT_TABLE]: '"a"', 'table:a': '{}' });
    const next = advance(held, now({ settings: moved, shown: 'policy' }));
    expect(next.settings).toEqual({ type: { draw: moved, key: 0 }, policy: { draw: moved, key: 0 } });
  });

  it('the browser\'s Back can bring an older page: the bar and the settings stay the newest', () => {
    const three = bar('type', 'policy', 'application');
    const held = advance(open(), now({ steps: three, settings: settings(20) }));
    const back = advance(held, now({ steps: ALL, settings: settings(10) }));
    expect([back.steps, back.newest?.at]).toEqual([three, 20]);
  });

  it('a leave type that became No Balance has no Entitlement Table any more', () => {
    const held = advance(open('type'), now({ tables: tables(20), shown: 'tables' }));
    expect(held.opened).toEqual(['type', 'tables']);
    const next = advance(held, now({ steps: bar('type', 'policy', 'application'), settings: settings(30), shown: 'type' }));
    expect(next.opened).toEqual(['type']);
  });
});
