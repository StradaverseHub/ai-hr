/**
 * The employee's own KPI results: read the card, save as they go, submit. Access and the writes are the shared
 * service's (getOnehrReview, saveAssessmentDraft, submitOnehrResults); this adds the card and OneHR's words for what
 * stops a submission. Only submitKpiSelf submits, only what is already saved, and only the person's Confirm calls it.
 */
import { ratedPerformance } from './model';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { partTimes } from './cycle-window-model';
import { ownKpiCard, type KpiCard } from './kpi-card-model';
import { myt, whenDisp } from './midyear-checkin-model';
import type { Policy } from './model';
import { loadReview } from './review-access';
import { getOnehrReview, saveAssessmentDraft, submitOnehrResults } from './service';

const NOT_YOURS = 'This action is not assigned to you.';

export type KpiWindow = { state: 'not_open' | 'closed' | 'locked'; note: string };
export type KpiFile = { kpiId: string; id: string; fileName: string; canRemove: boolean };
export type KpiSelf = {
  firstName: string; card: KpiCard; files: KpiFile[]; window: KpiWindow | null; closesOn: string | null;
  /** What the person last saw; a change made elsewhere since then is refused, never overwritten. */
  revision: number; draftRevision: number | null;
};
export type KpiGuard = Pick<KpiSelf, 'revision' | 'draftRevision'>;
export type KpiInput = { lines: { id: string; actual: number | null; note: string }[]; remark: string };
export type Refused = { ok: false; error: string };
export type KpiKept = { ok: true; data: KpiSelf } | Refused;

function windowOf(policy: Pick<Policy, 'windows' | 'opensByDate'>, now: Date): KpiWindow | null {
  const dates = partTimes(policy, 'pm_results', now);
  const said = (at: string) => whenDisp(myt(new Date(at).toISOString().slice(0, 16)));
  if (dates.state === 'before') return { state: 'not_open', note: dates.opensAt ? `The results check-in opens on ${said(dates.opensAt)}.` : "The results check-in isn't open yet." };
  if (dates.state === 'closed' && dates.closesAt) return { state: 'closed', note: `The results check-in closed on ${said(dates.closesAt)}.` };
  return null;
}

/** Why the results check-in on their own KPIs takes no change now; null while it is open, or when it is not there at all. */
export function ownKpiWindow(view: Pick<NonNullable<Awaited<ReturnType<typeof getOnehrReview>>>, 'policy' | 'kpis' | 'resultsSubmitted' | 'finalized'>): KpiWindow | null {
  const { policy, kpis } = view;
  if (!ratedPerformance(policy) || !kpis.length || kpis.some(k => k.setting !== 'approved')) return null;
  // A line given after they submitted stays theirs to answer past the closing date.
  const adding = view.resultsSubmitted && kpis.some(k => k.addedOpen);
  return (adding ? null : windowOf(policy, new Date()))
    ?? (view.finalized ? { state: 'locked', note: 'This assessment has been finalized.' } : null);
}

async function read(ctx: SessionContext, reviewId: string) {
  const view = await getOnehrReview(ctx, reviewId);
  if (!view?.self) throw Error(NOT_YOURS);
  const { policy, kpis } = view;
  if (!ratedPerformance(policy) || !kpis.length || kpis.some(k => k.setting !== 'approved')) return null;
  const name = await withPerformanceTenant(ctx, async tx => (await loadReview(tx, reviewId)).native.name);
  const kept = view.drafts.find(d => d.kind === 'results');
  const draft = kept?.payload.kind === 'results' ? kept.payload : null;
  const files = view.attachmentLinks.flatMap((link): KpiFile[] => {
    const file = view.attachments.find(a => a.id === link.attachmentId);
    return file ? [{ kpiId: link.kpiId, id: file.id, fileName: file.fileName, canRemove: file.canRemove }] : [];
  });
  const window = ownKpiWindow(view);
  const card = ownKpiCard({ kpis, policy, companyId: view.companyId, draft, submitted: view.resultsSubmitted, remark: view.selfRemark, filed: files.map(f => f.kpiId), evidence: policy.modules.evidence });
  const data: KpiSelf = {
    firstName: name.trim().split(/\s+/)[0] ?? '', card: { ...card, editable: card.editable && !window }, files, window,
    closesOn: policy.windows.pm_results?.closesAt ? todayInKualaLumpur(new Date(Date.parse(policy.windows.pm_results.closesAt) - 1)) : null,
    revision: view.revision, draftRevision: kept?.revision ?? null,
  };
  return { data, draft };
}

/** Null until the scorecard is approved, and on a quarterly cycle. */
export async function getKpiSelf(ctx: SessionContext, reviewId: string): Promise<KpiSelf | null> {
  return (await read(ctx, reviewId))?.data ?? null;
}

const refusal = (e: unknown): Refused => {
  if (!(e instanceof Error) || e.message === NOT_YOURS) throw e;
  return { ok: false, error: e.message };
};

async function after(ctx: SessionContext, reviewId: string): Promise<KpiKept> {
  const data = await getKpiSelf(ctx, reviewId);
  if (!data) throw Error('Assessment not found or access has been removed.');
  return { ok: true, data };
}

export async function saveKpiSelf(ctx: SessionContext, reviewId: string, guard: KpiGuard, input: KpiInput): Promise<KpiKept> {
  const now = await read(ctx, reviewId);
  if (!now) return { ok: false, error: 'An approved scorecard awaiting your results is required.' };
  if (now.data.window) return { ok: false, error: now.data.window.note };
  try {
    await saveAssessmentDraft(ctx, reviewId, guard.revision, guard.draftRevision, { kind: 'results', ...input });
  } catch (e) { return refusal(e); }
  return after(ctx, reviewId);
}

export async function submitKpiSelf(ctx: SessionContext, reviewId: string, guard: KpiGuard): Promise<KpiKept> {
  const now = await read(ctx, reviewId);
  if (!now) return { ok: false, error: 'An approved scorecard awaiting your results is required.' };
  const { data, draft } = now;
  if (data.window) return { ok: false, error: data.window.note };
  if (guard.draftRevision !== data.draftRevision) return { ok: false, error: 'This draft changed. Reload before saving.' };
  const own = data.card.lines.filter(l => data.card.editable ? !l.locked : !l.byPeople);
  const unkeyed = own.filter(l => l.actual === null);
  if (data.card.editable && unkeyed.length) return { ok: false, error: `Still to key: ${unkeyed.map(l => l.title).join(', ')}.` };
  const unfiled = own.filter(l => l.needsFile);
  if (unfiled.length) return { ok: false, error: `Attach a supporting file to every Above Expectation or Outstanding KPI before submitting: ${unfiled.map(l => l.title).join(', ')}.` };
  try {
    await submitOnehrResults(ctx, reviewId, guard.revision, own.map(l => ({ id: l.id, actual: l.actual, note: l.note })), data.card.added ? '' : draft?.remark ?? data.card.remark);
  } catch (e) { return refusal(e); }
  return after(ctx, reviewId);
}
