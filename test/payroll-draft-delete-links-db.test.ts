/**
 * 82a98bda — EVERY RECORD THAT CAN POINT AT A PAYROLL RUN IS ACCOUNTED FOR BY DRAFT DELETE.
 *
 * The reported failure was a Draft that could not be deleted because some other record still referred to it
 * and Delete neither cleared that record nor said what it was. This inventory reads the live constraint
 * catalogue of the migrated test database and fails when a foreign key to payroll_batch that would refuse the
 * delete (ON DELETE NO ACTION or RESTRICT) is in neither list in core/payroll.ts:
 *
 *   DRAFT_DELETE_CLEARED_LINKS   — cleared or detached by teardownDraftChildren before the run is removed;
 *   DRAFT_DELETE_BLOCKING_LINKS  — deliberately NOT cleared; the delete is refused with a named reason.
 *
 * A new link therefore cannot quietly bring the general "could not be deleted" message back: whoever adds it
 * decides which list it belongs to. Both lists must also name only constraints that exist, so a removed
 * link takes its entry with it (the lists only shrink or move, never carry dead names).
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DRAFT_DELETE_BLOCKING_LINKS, DRAFT_DELETE_CLEARED_LINKS } from '../core/payroll';
import { closeAll, migrateTestDb, owner } from './harness';

beforeAll(migrateTestDb);
afterAll(closeAll);

type Link = { conname: string; child: string; action: string };

async function linksToPayrollBatch(): Promise<Link[]> {
  const rows = await owner.db.execute<Link>(sql`
    select c.conname, c.conrelid::regclass::text as child, c.confdeltype::text as action
      from pg_constraint c
     where c.contype = 'f' and c.confrelid = 'public.payroll_batch'::regclass
     order by c.conname`);
  return [...rows];
}

describe('draft delete — links to payroll_batch (82a98bda)', () => {
  it('reads a non-empty set of links, including the ones the teardown already clears', async () => {
    const links = await linksToPayrollBatch();
    expect(links.length).toBeGreaterThan(10);
    expect(links.map((l) => l.conname)).toContain('payroll_input_batch_id_payroll_batch_id_fk');
  });

  it('every link that would refuse the delete is either cleared by the teardown or named as a blocker', async () => {
    const refusing = (await linksToPayrollBatch()).filter((l) => l.action === 'a' || l.action === 'r');
    const blocking = new Set(Object.keys(DRAFT_DELETE_BLOCKING_LINKS));
    const unaccounted = refusing
      .filter((l) => !blocking.has(l.conname) && !DRAFT_DELETE_CLEARED_LINKS.has(l.conname))
      .map((l) => `${l.conname} (${l.child})`);
    expect(unaccounted).toEqual([]);
  });

  it('both lists name only links that exist, and no link is in both', async () => {
    const names = new Set((await linksToPayrollBatch()).map((l) => l.conname));
    const listed = [...Object.keys(DRAFT_DELETE_BLOCKING_LINKS), ...DRAFT_DELETE_CLEARED_LINKS];
    expect(listed.filter((n) => !names.has(n))).toEqual([]);
    expect(Object.keys(DRAFT_DELETE_BLOCKING_LINKS).filter((n) => DRAFT_DELETE_CLEARED_LINKS.has(n))).toEqual([]);
  });
});
