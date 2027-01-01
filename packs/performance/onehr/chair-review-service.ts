// The Executive Chairman's review page on this app's session and logins. The database answers the holder of his seat only;
// anyone else gets null, which the page shows as not found.
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '@/db/client';
import { NO_MORE, type ChairBoxMore } from './chair-box-model';
import { chairPopulation, chairReview, chairStars, chairSummary, chairView, type ChairBands, type ChairPick, type ChairRead, type ChairReview, type ChairStars, type ChairSummary, type ChairView } from './chair-review-model';
import { chairState, ownsAny } from './chair-state';
import { pmEffectiveBand } from './core-bands';
import { chairOn, liveSnapshots, potEffectiveBand, type LivePerson } from './core-live-result';
import { audit } from './review-access';
import { loadLiveRows, type LiveLoaderDeps } from './yearend-live-loader';
import { calcRun, liveDeps } from './yearend-released-host';

/** What stands for these people now, read once on the calculation login. */
export async function liveOf<T>(tenantId: string, cycleId: number, ids: readonly number[],
  use: (found: Map<string, LivePerson>, calcTx: Tx, deps: LiveLoaderDeps) => T | Promise<T>): Promise<T> {
  return calcRun(tenantId, async (calcTx) => {
    const live = liveDeps(calcTx, tenantId, cycleId);
    return use(liveSnapshots(await loadLiveRows(calcTx, tenantId, cycleId, [...ids], live), chairOn(live.env)), calcTx, live);
  });
}

/** The two bands of these people as they stand now. */
async function bandsNow(tenantId: string, cycleId: number, ids: readonly number[]): Promise<ChairBands> {
  if (!ids.length) return new Map();
  return liveOf(tenantId, cycleId, ids, (found) => new Map(ids.flatMap((id) => {
    const p = found.get(String(id));
    return p ? [[id, { pm: pmEffectiveBand(p.pm, p.pm.lmOverall), pot: potEffectiveBand(p.pot, p.potInput) }] as const] : [];
  })));
}

/** The offline people and the filters of his box page. Nothing but the page reads them. */
export async function loadChairBoxMore(s: SessionContext): Promise<ChairBoxMore> {
  return withTenant(s, async (tx) => (await tx.execute<{ r: ChairBoxMore | null }>(sql`select app.onehr_ye_chair_box_more() as r`))[0]?.r ?? NO_MORE);
}

/** Null for anyone but the holder of the seat, and while the Chairman view is off. */
export async function loadChairReview(s: SessionContext): Promise<{ read: ChairRead; review: ChairReview } | null> {
  if (!chairOn(process.env)) return null;
  const got = await withTenant(s, async (tx) => {
    const [row] = await tx.execute<{ r: ChairRead | null }>(sql`select app.onehr_ye_chair_read() as r`);
    return row?.r ? { read: row.r, seat: await chairState(tx) } : null;
  });
  if (!got) return null;
  const { read, seat } = got;
  const population = chairPopulation(read);
  const released = population.filter((p) => p.released && p.id !== read.me).map((p) => p.id);
  const bands: ChairBands = read.cycle ? await bandsNow(s.tenantId, read.cycle.id, released) : new Map();
  return { read, review: chairReview(read, population, bands, seat) };
}

export async function chairReviewFor(s: SessionContext, pick: ChairPick = {}): Promise<ChairView | null> {
  const got = await loadChairReview(s);
  return got && chairView(got.review, pick);
}

/** One person of his box. Null for anyone else, and for every viewer but the holder. */
export async function chairSummaryFor(s: SessionContext, id: number): Promise<ChairSummary | null> {
  const got = await loadChairReview(s);
  return got && chairSummary(got.read, got.review, id);
}

/** The Stars and Super Stars of the pick, for the file: one audit row a download. Null for anyone but the holder. */
export async function chairStarsFor(s: SessionContext, pick: ChairPick = {}): Promise<ChairStars | null> {
  const got = await loadChairReview(s);
  if (!got) return null;
  const stars = chairStars(got.read, got.review, pick);
  await withTenant(s, (tx) => audit(tx, s, s.tenantId, 'chair-stars-downloaded', {
    cycle: got.read.cycle?.id ?? null, rows: stars.rows.length, group: stars.group || null, unit: stars.unit || null,
  }));
  return stars;
}

/** Whether this session holds the seat: who is shown the way to the page. */
export async function holdsChairSeat(s: SessionContext): Promise<boolean> {
  if (!chairOn(process.env)) return false;
  return withTenant(s, async (tx) => {
    const { chair } = await chairState(tx);
    return !!chair && ownsAny(tx, [chair]);
  });
}
