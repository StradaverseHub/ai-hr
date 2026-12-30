/**
 * Hands the Round 2 database store to the Round 2 services. Super admin only. What is not ported is refused here:
 * the PAT writer, late windows, the BG CEO email and the unit lock core. Dates come from the one part-dates reader.
 */
import { sql } from 'drizzle-orm';
import { withTenant } from '@/db/client';
import { scopedSession } from '@/lib/scope';
import { loadAccess } from './access-store';
import { properName } from './source-guards';
import { NO_LOCK } from './yearend-calib-host';
import { NO_DATES, yearendPartDates, type YearendPartDates } from './yearend-part-dates';
import type { WindowCell } from './model';
import { dbRound2Store } from './yearend-tbox-round2-db-store';
import { isSuper } from './yearend-tbox-enforce-model';
import { ValueError } from './yearend-tbox-round2-model';
import type { R2Actor, Round2WriteDeps, Round2WriteHooks } from './yearend-tbox-round2-write-service';
import type { Round2Env } from './yearend-tbox-round2-service';

type Row = Record<string, unknown>;
type Tx = Parameters<typeof dbRound2Store>[0];

const NO_PAT = "PAT can't be changed here yet.";
const NO_EMAIL = "The BG CEO email isn't available here yet.";

const refuse = (message: string) => async (): Promise<never> => { throw new ValueError(message); };

const hooks = (cycleId: number, dates: YearendPartDates): Round2WriteHooks => ({
  activeCycle: () => ({ id: cycleId }),
  patSave: async () => [null, NO_PAT],
  tbRows: refuse(NO_LOCK),
  notify: refuse(NO_EMAIL),
  writeSkips: refuse(NO_EMAIL),
  // The cycle's own dates: no reader, no answer, so the save is refused rather than guessed.
  windowState: async (cell) => {
    const w = await dates.window(cell as WindowCell);
    if (!w || w.state === 'not_dated') throw new ValueError(NO_DATES);
    return w.state;
  },
  lateHeldRows: refuse(NO_DATES),
  lateCheck: refuse(NO_DATES),
  lateInsert: refuse(NO_DATES),
  limitRefusal: async () => NO_LOCK,
  lockUnitCore: refuse(NO_LOCK),
});

async function rows(tx: Tx, query: ReturnType<typeof sql>): Promise<Row[]> {
  const res = await tx.execute(query);
  return ((res as unknown as { rows?: Row[] }).rows ?? (res as unknown as Row[])) as Row[];
}

/** `_now_myt` as stored text. */
const nowMyt = (): string => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');

/** Null for anyone but the super admin, or with no active cycle. */
export async function withRound2Deps<T>(fn: (deps: Round2WriteDeps, me: R2Actor) => Promise<T>): Promise<T | null> {
  const { s } = await scopedSession();
  return withTenant(s, async (tx) => {
    const tenantId = s.tenantId;
    const access = await loadAccess(tx, s);
    if (!access.isSuper) return null;
    const [cycle] = await rows(tx, sql`SELECT id, year, half FROM onehr_ye_cycle WHERE tenant_id = ${tenantId} AND is_active = 1 ORDER BY id LIMIT 1`);
    if (!cycle) return null;
    const cycleId = Number(cycle.id);
    const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
    const dates = yearendPartDates(tx, s, { year: num(cycle.year), half: num(cycle.half) }, null);
    const people = await rows(tx, sql`SELECT id, employee_id, business_group, company, left_at FROM onehr_ye_person WHERE tenant_id = ${tenantId}`);
    const sessions = await rows(tx, sql`SELECT axis, cycle_id, scope_key, locked_at FROM onehr_ye_calib_session
      WHERE tenant_id = ${tenantId} AND tier = 'bgceo' AND cycle_id = ${cycleId}`);
    const mine = people.filter((p) => p.employee_id === access.link.me?.employeeNo);
    // The super admin need not be on the list; 0 then stands for "no person".
    const me: R2Actor = { id: mine.length === 1 ? Number(mine[0].id) : 0, role: 'admin', admin_bg: null };

    const orgMap: Record<string, string[]> = {};
    for (const p of people) {
      const bg = String(p.business_group ?? '');
      const company = String(p.company ?? '');
      if (!bg || !company) continue;
      const list = Object.hasOwn(orgMap, bg) ? orgMap[bg] : (orgMap[bg] = []);
      if (!list.includes(company)) list.push(company);
    }
    const session = (axis: string, bg: string) => {
      const row = sessions.find((x) => x.axis === axis && x.scope_key === bg);
      return row ? { locked_at: (row.locked_at ? String(row.locked_at) : null) } : null;
    };

    const env: Round2Env = {
      nowMyt,
      activeCycleId: () => cycleId,
      activePeriod: () => ({ id: cycleId }),
      companyShort: () => null,
      displayBg: (bg) => String(properName(bg)),
      displayCompany: (_bg, company) => String(properName(company)),
      orgMap: () => orgMap,
      resolve: (u, bg) => (isSuper(u) && Object.hasOwn(orgMap, bg) ? {
        business_group: bg, period: { id: cycleId }, cycle_id: cycleId, tier: 'bgceo', scope_key: bg,
        population: people.filter((p) => p.business_group === bg && !p.left_at)
          .map((p) => ({ id: Number(p.id), company: String(p.company ?? ''), business_group: bg })),
        pm_session: session('pm', bg), pot_session: session('pot', bg),
      } : null),
      superRemark: () => null,
    };
    return fn({ store: dbRound2Store(tx, tenantId), env, hooks: hooks(cycleId, dates) }, me);
  });
}
