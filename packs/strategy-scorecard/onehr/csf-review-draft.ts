// OneHR CSF port, C4b piece 4-ii: the review's story claims and drafting. Source: OneHR @ rev-a, source_module_review 897-1040 (claim_draft, release_claim, _draft_job,
// _report_state_now, start_auto_draft, auto_draft, start_draft_after_approval, draft_story, draft_story_claimed, save_story, RUN_DRAFT_IN_THREAD, AUTO_DRAFTS_PER_TICK, _DRAFT_THREADS).
// Rules kept from S: a month's story is drafted in the background once its figures are approved (never inside a request, never replacing a person's words); ONE claim row ('drafting')
// stops a second drafter and a claim older than DRAFTING_STALE_MIN is taken over; a draft that does not land releases the claim (an empty placeholder goes, an earlier AI draft goes back to
// 'ai', a person's text to 'manual'); the worker's auto_draft is the backstop (at most AUTO_DRAFTS_PER_TICK a tick); a failure is logged and the approval stands.
// Seams (each the same in the oracle, logged): the model call (draftReport = source_module_final.draft_report), the thread start, the app context and logger, the connection, the clock, the
// flags (csfOn, aiReady, tablesOk), month_state, ensure_report_open and digest_facts (ported earlier; the caller wires them).
import { Refuse } from "./csf-checkin-pure";
import { rowKey, truthy } from "./csf-py";
import type { Row } from "./csf-checkin-view";
import { factsFingerprint, aiOnly, draftingNow } from "./csf-review-digest";
import { needReportOpen, reportIsApproved } from "./csf-review-state";
import type { ReviewRv } from "./csf-review-layout";

export const AUTO_DRAFTS_PER_TICK = 3;

/** The statements S runs on its connection. `now` in the SQL is datetime('now') (UTC, as the database stores it). */
export interface DraftStore {
  /** SELECT * FROM csf_digests WHERE plan_id=? AND month=? */
  digestRow(planId: unknown, month: number): Row | null;
  /** INSERT OR IGNORE INTO csf_digests(plan_id, month, source, drafted_at) VALUES (?,?, 'drafting', datetime('now')): the row count */
  insertDraftingClaim(planId: unknown, month: number): number;
  /** UPDATE csf_digests SET drafted_at=datetime('now') WHERE id=? AND source='drafting' AND approved_text IS NULL AND COALESCE(drafted_at,'')=COALESCE(?, ''): the row count */
  retakeStaleClaim(id: unknown, draftedAt: unknown): number;
  /** UPDATE csf_digests SET source='drafting', drafted_at=datetime('now') WHERE id=? AND source='ai' AND edited_text IS NULL AND report_edited_json IS NULL AND approved_text IS NULL: the row count */
  markAiDrafting(id: unknown): number;
  /** DELETE FROM csf_digests WHERE plan_id=? AND month=? AND source='drafting' AND ai_draft IS NULL AND edited_text IS NULL AND report_edited_json IS NULL AND approved_text IS NULL */
  deletePlaceholder(planId: unknown, month: number): void;
  /** UPDATE csf_digests SET source=CASE WHEN ai_draft IS NOT NULL AND edited_text IS NULL AND report_edited_json IS NULL AND approved_text IS NULL THEN 'ai' ELSE 'manual' END
   * WHERE plan_id=? AND month=? AND source='drafting' */
  settleDrafting(planId: unknown, month: number): void;
  /** SELECT * FROM csf_plans WHERE id=? */
  planById(id: unknown): Row | null;
  /** SELECT p.* FROM csf_plans p WHERE <CUR_PLAN> ORDER BY p.fy, p.id */
  currentPlans(): Row[];
  /** SELECT month FROM csf_plan_months pm WHERE plan_id=? AND status='approved' AND NOT EXISTS (SELECT 1 FROM csf_digests d WHERE d.plan_id=pm.plan_id AND d.month=pm.month AND
   * (d.approved_text IS NOT NULL OR d.report_approved_json IS NOT NULL OR d.approved_at IS NOT NULL)) ORDER BY month */
  unstoriedApprovedMonths(planId: unknown): number[];
  /** INSERT INTO csf_digests(plan_id, month, source, edited_text, edited_by, edited_at, facts_hash) VALUES (?,?, 'manual', ?, ?, datetime('now'), ?) ON CONFLICT(plan_id, month) DO UPDATE SET
   * edited_text=excluded.edited_text, edited_by=excluded.edited_by, edited_at=excluded.edited_at, facts_hash=excluded.facts_hash WHERE csf_digests.approved_text IS NULL */
  upsertEditedStory(planId: unknown, month: number, text: string, userId: unknown, factsHash: string): void;
  commit(): void;
  rollback(): void;
}

export interface DraftThread {
  name: string;
  start(): void;
}

export interface DraftDeps {
  now(): Date;
  csfOn(): boolean;
  aiReady(): boolean;
  /** CK._tables_ok(db) */
  tablesOk(): boolean;
  monthState(plan: Row, month: number, iso: string): [string, Row | null];
  /** RUN_DRAFT_IN_THREAD: false runs the draft on the spot (a suite) */
  runDraftInThread(): boolean;
  /** threading.Thread(target=_draft_job, args=(app, plan id, month), name=..., daemon=True), not yet started */
  newThread(name: string, planId: unknown, month: number): DraftThread;
  /** _DRAFT_THREADS */
  threads: Record<string, DraftThread>;
  /** A.get_db(): the connection of the current context (the worker's own in a thread) */
  getStore(): DraftStore;
  /** A._today_myt().isoformat() */
  todayIso(): string;
  /** flask_app.app_context(): runs `fn` inside it */
  withAppContext<T>(fn: () => T): T;
  /** source_module_final.draft_report(db, plan, month, iso, actor, claimed=...): [payload, http status] */
  draftReport(store: DraftStore, plan: Row, month: number, iso: string, actor: unknown, claimed: boolean): [Row | null, number];
  /** app.logger.exception(msg) */
  logException(msg: string): void;
}

/** claim_draft: true when this caller may write the month's draft; false when one is being written, the BU CEO has put their own words in, the month is approved or the story is the seeder's. Commits. */
export function claimDraft(store: DraftStore, now: Date, planId: unknown, month: number): boolean {
  const dg = store.digestRow(planId, month);
  let got = 0;
  if (dg === null) {
    got = store.insertDraftingClaim(planId, month);
  } else if (rowKey(dg, "source") === "drafting") {
    if (!draftingNow(now, dg) && rowKey(dg, "approved_text") === null) got = store.retakeStaleClaim(dg.id, dg.drafted_at);
  } else if (aiOnly(dg)) {
    got = store.markAiDrafting(dg.id);
  }
  store.commit();
  return Boolean(got);
}

/** release_claim: the draft did not land. Never deletes anything a person wrote. Commits. */
export function releaseClaim(store: DraftStore, planId: unknown, month: number): void {
  store.deletePlaceholder(planId, month);
  store.settleDrafting(planId, month);
  store.commit();
}

/** _draft_job: the thread's work (or a suite's, inline): its own app context and connection, the claim already made. A draft that does not land releases the claim. */
export function draftJob(deps: DraftDeps, planId: unknown, month: number): void {
  try {
    deps.withAppContext(() => {
      const store = deps.getStore();
      let payload: Row | null = null;
      try {
        const plan = store.planById(planId);
        if (plan !== null) [payload] = deps.draftReport(store, plan, month, deps.todayIso(), null, true);
      } finally {
        if (!(truthy(payload) && truthy((payload as Row).ok))) {
          store.rollback();
          releaseClaim(store, planId, month);
        }
      }
    });
  } catch {
    try {
      deps.logException("csf auto draft");
    } catch {
      /* S swallows a failing logger */
    }
  }
}

/** _report_state_now: ensure_report_open without the sync or the commit. */
export function reportStateNow(store: DraftStore, deps: Pick<DraftDeps, "monthState">, plan: Row, month: number, iso: string): string {
  const state = deps.monthState(plan, month, iso)[0];
  if (state !== "approved") return state;
  return reportIsApproved(store.digestRow(plan.id, month)) ? "report_approved" : "report_open";
}

/** start_auto_draft: start the story and the report's key highlights in the background once a send has put the month with the BU CEO. True when a draft was started. */
export function startAutoDraft(store: DraftStore, deps: DraftDeps, plan: Row, month: number, iso: string): boolean {
  if (!deps.csfOn() || !deps.aiReady()) return false;
  if (reportStateNow(store, deps, plan, month, iso) !== "report_open") return false;
  if (!claimDraft(store, deps.now(), plan.id, month)) return false;
  if (!deps.runDraftInThread()) {
    draftJob(deps, plan.id, month);
    return true;
  }
  const t = deps.newThread(`onehr-csf-draft-${String(plan.id)}-${month}`, plan.id, month);
  deps.threads.last = t;
  t.start();
  return true;
}

/** draft_story_claimed: draft_story for a row the worker has claimed as 'drafting'. */
export function draftStoryClaimed(store: DraftStore, deps: Pick<DraftDeps, "draftReport">, plan: Row, month: number, iso: string): [Row | null, number] {
  return deps.draftReport(store, plan, month, iso, null, true);
}

/** draft_story: hands over to the report's one model call (source_module_final.draft_report). */
export function draftStory(store: DraftStore, deps: Pick<DraftDeps, "draftReport">, plan: Row, month: number, iso: string, actorId: unknown): [Row | null, number] {
  return deps.draftReport(store, plan, month, iso, actorId, false);
}

/** auto_draft: the worker's pass, the backstop for a month whose figures are approved and whose report has no story yet. Returns how many it drafted. */
export function autoDraft(store: DraftStore, deps: DraftDeps, iso: string, limit: number = AUTO_DRAFTS_PER_TICK): number {
  if (!deps.tablesOk() || !deps.aiReady()) return 0;
  let done = 0;
  for (const plan of store.currentPlans()) {
    for (const m of store.unstoriedApprovedMonths(plan.id)) {
      if (done >= limit) return done;
      const dg = store.digestRow(plan.id, m);
      if (dg !== null && !(rowKey(dg, "source") === "drafting" && !draftingNow(deps.now(), dg) && rowKey(dg, "approved_text") === null)) continue;
      if (!claimDraft(store, deps.now(), plan.id, m)) continue;
      let payload: Row | null = null;
      try {
        [payload] = draftStoryClaimed(store, deps, plan, m, iso);
      } finally {
        if (!(truthy(payload) && truthy((payload as Row).ok))) {
          store.rollback();
          releaseClaim(store, plan.id, m);
        }
      }
      done += truthy(payload) && truthy((payload as Row).ok) ? 1 : 0;
    }
  }
  return done;
}

/** start_draft_after_approval: after the figures are approved and COMMITTED: start the report draft in the background. Never approves; a failure is logged and the approval stands. */
export function startDraftAfterApproval(deps: DraftDeps, plan: Row | null, month: number): void {
  try {
    const store = deps.getStore();
    const fresh = store.planById((plan as Row).id);
    startAutoDraft(store, deps, fresh as Row, month, deps.todayIso());
  } catch {
    deps.logException("csf draft start after approval");
  }
}

export interface SaveStoryDeps {
  /** ensure_report_open(db, plan, month, iso) */
  ensureReportOpen(plan: Row, month: number, iso: string): string;
  /** digest_facts(db, plan, month, iso): [facts, review lines] */
  digestFacts(plan: Row, month: number, iso: string): [string, ReviewRv & Row];
  /** CK._long_text(form, "story", "The story"): the screened, stripped text or null */
  longText(form: Row, name: string, label: string): string | null;
}

/** save_story: save the BU CEO's own words for the month's story. Screened, over the ceiling refused, never trimmed, never empty; needs the figures approved and the report not. */
export function saveStory(store: DraftStore, deps: SaveStoryDeps, u: Row, plan: Row, month: number, form: Row, iso: string): string {
  const state = deps.ensureReportOpen(plan, month, iso);
  needReportOpen(state, "the story");
  const text = deps.longText(form, "story", "The story");
  if (!truthy(text)) throw new Refuse("The story is empty: write it, or draft it with AI+.");
  const [, rv] = deps.digestFacts(plan, month, iso);
  store.upsertEditedStory(plan.id, month, text as string, u.id, factsFingerprint(rv as never));
  return "saved the story";
}
