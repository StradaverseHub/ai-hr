/**
 * Performance Core slice F — HR-master line changes follow through to Core.
 *
 * Mirrors OneHR's one hook for "a line moved" (app.py at cc994df2):
 *  - `_line_norm` (app.py:197767)      -> `normaliseLineChanges`
 *  - `_line_changed` (app.py:197808)   -> `lineChanged` (every follower's apply over the batch, in the caller's transaction)
 *  - `_line_change_plan` (197822)      -> `lineChangePlan` (the dry run a preview shows)
 *  - `LINE_FOLLOWERS` (198114)         -> `CORE_LINE_FOLLOWERS`
 *  - `LINE_COPY_COLUMNS` (198132)      -> `CORE_LINE_COPY_COLUMNS`, linted by test/onehr-core-slice-f-line-follow.test.ts
 *    (OneHR's tests/test_line_follow.py): a new Core column that holds an employment or user id fails until registered.
 *
 * Core stores no relationship: its tables hold the SUBJECT's own employment (whose KPI line, plan or result it is) and,
 * on a correction, who acted. Line manager, HOD and leader seats are read LIVE from the HR master on every request
 * (core-intake-store.ts), so `CORE_LINE_FOLLOWERS` is empty today and a line change moves nothing stored. The hook exists
 * so a future Core module that copies a relationship registers a follower here and its column in the copy register.
 *
 * ai-hr has no event subscriber (no handler registry, no cursor, no after-commit dispatch: `appendEvent`, db/events.ts:65,
 * only inserts). So this file is the port: `lineChangesOfEvent` maps ai-hr's HR-master events to OneHR's change rows,
 * and `followLineEvents` runs them through the hook once per event (idempotent through a `LineFollowStore`). The
 * in-memory store is here for tests. With no follower there is nothing to run, so no Drizzle marker table is added yet:
 * the first follower that copies a relationship brings its store (a marker written in the follow's own transaction,
 * the unfollowed events read in one query) with it.
 */

/** OneHR LINE_KINDS (app.py:197756): uid is the PERSON whose line moves; old / new are employment ids. */
export const LINE_KINDS = ['lm', 'hod'] as const;
/** OneHR LINE_SEAT_KINDS (app.py:197757): uid is the HOLDER gaining or losing the seat; old / new are the seat's scope. */
export const LINE_SEAT_KINDS = ['buceo', 'bgceo', 'gc', 'bucal'] as const;
export type LineKind = (typeof LINE_KINDS)[number];
export type LineSeatKind = (typeof LINE_SEAT_KINDS)[number];
const KINDS: ReadonlySet<string> = new Set<string>([...LINE_KINDS, ...LINE_SEAT_KINDS]);
const PERSON_KINDS: ReadonlySet<string> = new Set<string>(LINE_KINDS);

/**
 * One change. `old` / `new` are ids (or a seat's scope); null = none. `undefined` = NOT KNOWN: some ai-hr events do not
 * carry the line they end (reporting-line.ended has no manager id), and an unknown side is never equal to anything, so
 * such a change is never dropped as a no-op (OneHR always knows both sides; this is the one difference).
 */
export interface LineChange { uid: string | null | undefined; kind: string; old?: string | null; new?: string | null }
export interface NormalLineChange { uid: string; kind: LineKind | LineSeatKind; old: string | null | undefined; new: string | null | undefined }
/** OneHR `_LineBatch`: the changes as followers read them, and `bulk` (a whole file's changes). */
export interface LineBatch { readonly changes: readonly NormalLineChange[]; readonly bulk: boolean }

/**
 * OneHR `_line_norm`: unknown kinds and no person dropped; a person's repeated lm / hod change keeps the FIRST old and the
 * LAST new; a seat change is one row each (a seat can move twice in a call); then old == new dropped.
 */
export function normaliseLineChanges(changes: readonly LineChange[] | null | undefined, bulk = false): LineBatch {
  const out: NormalLineChange[] = [];
  const seen = new Map<string, NormalLineChange>();
  for (const c of changes ?? []) {
    if (!KINDS.has(c.kind) || !c.uid) continue;
    const row: NormalLineChange = { uid: c.uid, kind: c.kind as NormalLineChange['kind'], old: c.old, new: c.new };
    if (PERSON_KINDS.has(c.kind)) {
      const key = `${row.uid}\u0000${row.kind}`;
      const prev = seen.get(key);
      if (prev) { prev.new = row.new; continue; }
      seen.set(key, row);
    }
    out.push(row);
  }
  const known = (v: string | null | undefined) => v !== undefined;
  return { changes: out.filter((r) => !(known(r.old) && known(r.new) && r.old === r.new)), bulk };
}

/** What a follower's dry run shows (OneHR plan_fn): what also moves, and what stays and why. */
export interface LineFollowPlan { lines: string[]; stays: string[] }
/** One follower (OneHR LINE_FOLLOWERS entry): a plan and an apply that call ONE decision function. */
export interface LineFollower<Ctx> {
  readonly name: string;
  plan(batch: LineBatch): LineFollowPlan;
  apply(ctx: Ctx, batch: LineBatch): Promise<string[]>;
}

/**
 * Core's followers. EMPTY: Core reads line manager, HOD and seats live from the HR master, and holds no copy of a
 * relationship (CORE_LINE_COPY_COLUMNS). OneHR's four (Grade H's HOD and appraiser, the rating record, the scope move) and
 * the KPI moderator move inside `_apply_line_manager_change` have no Core counterpart yet; see CORE-DEF.md slice F.
 */
export function coreLineFollowers<Ctx>(): readonly LineFollower<Ctx>[] {
  return [];
}

/** OneHR `_line_changed`: normalise, then every follower's apply in order; never commits; the notes for a done message. */
export async function lineChanged<Ctx>(ctx: Ctx, changes: readonly LineChange[], followers: readonly LineFollower<Ctx>[], bulk = false): Promise<string[]> {
  const batch = normaliseLineChanges(changes, bulk);
  if (!batch.changes.length) return [];
  const notes: string[] = [];
  for (const f of followers) notes.push(...await f.apply(ctx, batch));
  return notes;
}

/** OneHR `_line_change_plan`: the followers' dry run, for a preview or a confirm box. Writes nothing. */
export function lineChangePlan<Ctx>(changes: readonly LineChange[], followers: readonly LineFollower<Ctx>[]): LineFollowPlan {
  const batch = normaliseLineChanges(changes);
  const out: LineFollowPlan = { lines: [], stays: [] };
  if (!batch.changes.length) return out;
  for (const f of followers) {
    const r = f.plan(batch);
    out.lines.push(...r.lines);
    out.stays.push(...r.stays);
  }
  return out;
}

/**
 * OneHR LINE_COPY_COLUMNS for Core: every column of db/onehr-core-schema.ts that holds an employment or user id, and what it
 * does when a line moves. `subject` = whose record it is (never a relationship: it never moves with a line); `record` =
 * who acted (stays); `live` = read through the HR master, nothing stored; `follower:<name>` = moved by that follower;
 * `as_filed` = kept as filed.
 */
export type LineCopyMode = 'subject' | 'record' | 'live' | 'as_filed' | `follower:${string}`;
export const CORE_LINE_COPY_COLUMNS: Readonly<Record<string, { mode: LineCopyMode; why: string }>> = {
  'onehr_kpi_line.employment_id': { mode: 'subject', why: 'Whose KPI line it is; the line manager and HOD are read live.' },
  'onehr_kpi_plan.employment_id': { mode: 'subject', why: 'Whose development plan it is.' },
  'onehr_kpi_correction.employment_id': { mode: 'subject', why: 'Whose record the super admin corrected.' },
  'onehr_kpi_correction.actor_user_id': { mode: 'record', why: 'Who made the correction: an audit fact, it stays.' },
  'onehr_result_history.employment_id': { mode: 'subject', why: 'Whose released result it is; who released it is not stored.' },
  'reporting_line.manager_employment_id': { mode: 'live', why: 'The line manager: read on every request (core-intake-store.ts).' },
  'hod_assignment.hod_employment_id': { mode: 'live', why: 'The HOD: read on every request.' },
  'leader_seat.holder_employment_id': { mode: 'live', why: 'BU CEO, BG CEO and Group Chief seats: read on every request.' },
  'calibration_group_member.employment_id': { mode: 'live', why: 'Who a calibrator reaches: read on every request.' },
};

/** An HR-master event as Core reads it (a domain_event row's fields). */
export interface LineEvent {
  id: string;
  tenantId: string;
  eventType: string;
  subjectEmploymentId: string | null;
  payload: unknown;
}

/** The ai-hr event types that move a line. Calibration group membership is not a line in OneHR: it reaches Core live. */
export const LINE_EVENT_TYPES = [
  'reporting-line.set', 'reporting-line.ended', 'reporting-line.superseded', 'reporting-line.reverted',
  'performance.hod.assigned', 'performance.hod.ended',
  'performance.leader-seat.appointed', 'performance.leader-seat.ended',
] as const;

const SEAT_KIND_OF: Readonly<Record<string, LineSeatKind>> = { bu_ceo: 'buceo', bg_ceo: 'bgceo', group_chief: 'gc' };

function str(o: Record<string, unknown>, k: string): string | null | undefined {
  const v = o[k];
  if (v === null) return null;
  return typeof v === 'string' ? v : undefined;
}

/**
 * One ai-hr event as OneHR change rows. Payloads (as written today):
 *  - reporting-line.set {subordinateEmploymentId, managerEmploymentId, lineType}: an `administrative` line only (OneHR's
 *    users.manager_id); a delegate or other line type moves nothing. The previous manager is not carried: old unknown.
 *  - reporting-line.ended {endDate}: the person's line ended; neither side is carried (old unknown, new unknown).
 *  - reporting-line.superseded / .reverted: a correction; the line is re-read live, so both sides unknown.
 *  - performance.hod.assigned / .ended {subjectEmploymentId, fromHodEmploymentId, toHodEmploymentId}.
 *  - performance.leader-seat.appointed {seatType, companyId, calibrationGroupId, holderEmploymentId, previousHolderEmploymentId}:
 *    the new holder gains the seat's scope, a different previous holder loses it (OneHR `_line_seat`, app.py:197793).
 *  - performance.leader-seat.ended {seatType, ..., holderEmploymentId}: the holder loses it.
 * Anything else, or a payload missing the person, gives no change.
 */
export function lineChangesOfEvent(e: LineEvent): LineChange[] {
  const p = (e.payload && typeof e.payload === 'object' ? e.payload : {}) as Record<string, unknown>;
  switch (e.eventType) {
    case 'reporting-line.set': {
      if (p.lineType !== 'administrative') return [];
      return [{ uid: str(p, 'subordinateEmploymentId') ?? e.subjectEmploymentId, kind: 'lm', old: undefined, new: str(p, 'managerEmploymentId') }];
    }
    case 'reporting-line.ended':
    case 'reporting-line.superseded':
    case 'reporting-line.reverted':
      return [{ uid: e.subjectEmploymentId, kind: 'lm', old: undefined, new: undefined }];
    case 'performance.hod.assigned':
    case 'performance.hod.ended':
      return [{ uid: str(p, 'subjectEmploymentId') ?? e.subjectEmploymentId, kind: 'hod', old: str(p, 'fromHodEmploymentId'), new: str(p, 'toHodEmploymentId') ?? null }];
    case 'performance.leader-seat.appointed':
    case 'performance.leader-seat.ended': {
      const kind = SEAT_KIND_OF[String(p.seatType)];
      if (!kind) return [];
      const scope = str(p, 'companyId') ?? str(p, 'calibrationGroupId') ?? null;
      const holder = str(p, 'holderEmploymentId');
      if (e.eventType === 'performance.leader-seat.ended') return [{ uid: holder, kind, old: scope, new: null }];
      const out: LineChange[] = [{ uid: holder, kind, old: null, new: scope }];
      const prev = str(p, 'previousHolderEmploymentId');
      if (prev && prev !== holder) out.push({ uid: prev, kind, old: scope, new: null });
      return out;
    }
    default:
      return [];
  }
}

/** Which events the hook has already followed. A database store writes the marker in the follow's own transaction. */
export interface LineFollowStore {
  /** The ids among these already followed: ONE read for the batch. */
  followed(tenantId: string, eventIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** Mark these events followed (one write for the batch). */
  markFollowed(tenantId: string, eventIds: readonly string[]): Promise<void>;
}

export interface LineFollowResult { followed: string[]; alreadyFollowed: string[]; changes: number; notes: string[] }

/**
 * Follow a batch of HR-master events once each: events already followed (or repeated in the batch) are skipped; the rest
 * are normalised together (as one `_line_changed` call, so a person moved twice keeps the first old and the last new),
 * run through the followers, then marked, all with the caller's transaction. An event of another tenant is refused.
 */
export async function followLineEvents<Ctx>(
  ctx: Ctx, tenantId: string, events: readonly LineEvent[], store: LineFollowStore, followers: readonly LineFollower<Ctx>[],
): Promise<LineFollowResult> {
  const foreign = events.find((e) => e.tenantId !== tenantId);
  if (foreign) throw new Error('A line event of another tenant cannot be followed here.');
  const unique = [...new Map(events.map((e) => [e.id, e])).values()];
  const done = await store.followed(tenantId, unique.map((e) => e.id));
  const fresh = unique.filter((e) => !done.has(e.id));
  if (!fresh.length) return { followed: [], alreadyFollowed: unique.map((e) => e.id), changes: 0, notes: [] };
  const changes = fresh.flatMap(lineChangesOfEvent);
  const batch = normaliseLineChanges(changes);
  const notes = await lineChanged(ctx, changes, followers);
  await store.markFollowed(tenantId, fresh.map((e) => e.id));
  return { followed: fresh.map((e) => e.id), alreadyFollowed: unique.filter((e) => done.has(e.id)).map((e) => e.id), changes: batch.changes.length, notes };
}

/** The in-memory store (tests, and a dry run). Keyed by tenant, so one tenant's marks never answer for another's. */
export function createMemoryLineFollowStore(): LineFollowStore & { marks(): ReadonlyMap<string, ReadonlySet<string>> } {
  const marks = new Map<string, Set<string>>();
  return {
    async followed(tenantId, ids) {
      const t = marks.get(tenantId);
      return new Set(ids.filter((id) => t?.has(id)));
    },
    async markFollowed(tenantId, ids) {
      const t = marks.get(tenantId) ?? new Set<string>();
      for (const id of ids) t.add(id);
      marks.set(tenantId, t);
    },
    marks: () => marks,
  };
}
