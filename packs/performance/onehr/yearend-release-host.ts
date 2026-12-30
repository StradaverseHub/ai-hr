/**
 * The host of the super admin's result release board: gives the release services their database access.
 * The tenant-wide super admin only; anyone else gets null (the page shows not found). The release email
 * service is switched off, so a release queues nothing.
 */
import { sql } from 'drizzle-orm';
import { withTenant } from '@/db/client';
import { scopedSession } from '@/lib/scope';
import { yearendCalcDb } from '../../../db/yearend-calc';
import { loadAccess } from './access-store';
import { properName } from './source-guards';
import { createYearendFinalResults } from './yearend-final-result';
import { createPot360 } from './yearend-pot360-loader';
import type { LiveLoaderDeps } from './yearend-live-loader';
import { yearendOverallsPorts } from './yearend-overalls-ports';
import { enqueueRepin } from './yearend-repin-queue';
import {
  getTalentRelease, postTalentRelease, type ReleaseExternals, type ReleaseHttpRequest, type ReleaseRouteDeps,
} from './yearend-release-route';

type Tx = Parameters<Parameters<typeof withTenant>[1]>[0];
type Externals = ReleaseExternals<unknown, never[], null>;

/** The board's filters, as its query string carries them. */
export interface ReleaseFilters { period?: string; bg?: string; bu?: string; dept?: string; status?: string }
export type ReleaseAction = 'release' | 'revoke';
export type ReleaseKind = 'pm' | 'pot' | 'talent';
/** One press: `to` 'leaders' is release 1, 'employees' is release 2; a revoke may also take 'both'. */
export interface ReleaseCommand {
  action: ReleaseAction; kind: ReleaseKind; to: 'leaders' | 'employees' | 'both'; ids: number[]; filters: ReleaseFilters;
}

/** Who is signed in, or null unless the tenant-wide super admin. Its own transaction, so that a writer's first statement stays the lock. */
async function signedIn() {
  const { s } = await scopedSession();
  return withTenant(s, async (tx) => {
    const access = await loadAccess(tx, s);
    if (!access.isSuper) return null;
    const mine = access.link.me;
    let id = 0;
    let cycleId = 0;
    if (mine) {
      const res = await tx.execute(sql`SELECT id FROM onehr_ye_person WHERE tenant_id = ${s.tenantId} AND employee_id = ${mine.employeeNo}`);
      const rows = ((res as unknown as { rows?: { id: unknown }[] }).rows ?? (res as unknown as { id: unknown }[]));
      if (rows.length === 1) id = Number(rows[0].id);
    }
    const res = await tx.execute(sql`SELECT id FROM onehr_ye_cycle WHERE tenant_id = ${s.tenantId} AND is_active = 1 ORDER BY id LIMIT 1`);
    const rows = ((res as unknown as { rows?: { id: unknown }[] }).rows ?? (res as unknown as { id: unknown }[]));
    cycleId = Number(rows[0]?.id ?? 0);
    return { s, me: { id, role: 'admin', admin_bg: null }, cycleId };
  });
}

type Signed = NonNullable<Awaited<ReturnType<typeof signedIn>>>;

function routeDeps({ s, cycleId }: Signed): ReleaseRouteDeps<unknown, never[], null> {
  const tenantId = s.tenantId;
  const env = process.env;
  const names = {
    properName: (t: unknown) => String(properName(t as never)),
    displayCompany: (_bg: unknown, company: unknown) => String(properName(company as never)),
  };
  let calc: Tx | null = null;
  return {
    tenantId, env,
    withTx: (fn) => withTenant(s, (tx) => yearendCalcDb().withTenant({ tenantId }, async (calcTx) => {
      calc = calcTx as unknown as Tx;
      return fn(tx);
    })),
    externals: (_tx, _request, store) => {
      const calcTx = calc as Tx;
      const live = { names, env, reasons: false, pot360: createPot360(calcTx, tenantId, { env, configCycleId: cycleId }) } as unknown as LiveLoaderDeps;
      const results = createYearendFinalResults(calcTx, tenantId, live, store);
      const overalls = yearendOverallsPorts(calcTx, tenantId, live.names);
      const externals = {
        primeFinalResults: results.prime,
        finalResult: results.finalResult,
        talentStatus: results.talentStatus,
        forgetFinalResults: (c: number) => results.invalidate(c),
        pmFinalOveralls: overalls.pmFinalOveralls,
        ratingRefresh: async (sp: Tx, c: number, ids: number[], event: string) => { await enqueueRepin(sp, c, ids, event, null); },
        warn: (message: string) => console.warn(message),
        emailQueue: async () => null,
        waveRules: () => ({ size: 200, gap: 30 }),
        outboxPerMin: 30,
        canAccess: () => true,
        displayCompany: (bg: string, company: string) => names.displayCompany(bg, company),
        companyShort: (company: string) => company || null,
        filterRows: async () => [],
        mailerConfigured: () => false,
        outboxKick: async () => {},
        outboxStatus: async () => null,
        ghReleaseCtx: async () => null,
      };
      return externals as unknown as Externals;
    },
  };
}

const request = (who: Signed, over: Partial<ReleaseHttpRequest>): ReleaseHttpRequest =>
  ({ values: {}, form: {}, formIds: [], me: who.me, sessionCycleId: null, ...over }) as ReleaseHttpRequest;

const given = (f: ReleaseFilters) => Object.fromEntries(Object.entries(f).filter(([, v]) => !!v)) as Record<string, string>;

/** The board for these filters; null for anyone but the super admin. */
export async function releaseBoard(filters: ReleaseFilters) {
  const who = await signedIn();
  if (!who) return null;
  const out = await getTalentRelease(routeDeps(who), request(who, { values: given(filters) }));
  return out.status === 200 && 'context' in out ? out.context : null;
}

/** One release or revoke. Returns the messages to show. */
export async function releaseCommand(c: ReleaseCommand): Promise<{ message: string; category: string }[]> {
  const who = await signedIn();
  const refused = [{ message: 'Nothing changed: this needs the super admin.', category: 'error' }];
  if (!who) return refused;
  // checked here because a server action's arguments are not checked by its types
  if (!['release', 'revoke'].includes(c.action) || !['pm', 'pot', 'talent'].includes(c.kind)
    || !(c.action === 'revoke' ? ['leaders', 'employees', 'both'] : ['leaders', 'employees']).includes(c.to)) return refused;
  const out = await postTalentRelease(routeDeps(who), request(who, {
    values: given(c.filters),
    form: { action: c.action, result: c.kind, to: c.to },
    formIds: c.ids.filter((i) => Number.isSafeInteger(i) && i > 0).map(String),
  }));
  if (!('flashes' in out)) return [{ message: 'Nothing changed. Reload the page and try again.', category: 'error' }];
  return out.flashes;
}
