// Year-End slice 5c-2(c): the request handlers of the release board (GET /admin/talent-release) and the two release POSTs
// (POST /admin/talent-release, POST /admin/release) over an injected `withTx`. Each handler runs in ONE transaction: it builds the store, resolves
// the viewed cycle and the minimum once, runs the ported service and maps what it says. An abort (400 / 403 / 404) rolls the transaction back.
// The two POSTs take the tenant's release lock (`lockYearendReleaseWrites`) first, so releases and revokes run one at a time. Work that must only
// happen once the release is real (the outbox kick) is registered with `afterCommit`.
//
// NOT MOUNTED under app/ on purpose: `final_result` and the other `ReleaseExternals` have no TypeScript port yet, so nothing could answer. They are
// required, with no default.
//
// One difference from OneHR: it commits inside the POST, before the audit rows and the e-mail queue. Here `commit()` does nothing, so a failure after
// that point undoes the release instead of leaving it half reported.
import type { Tx } from '../../../db/client';
import { chairOn } from './core-live-result';
import { isMidYear } from './midyear-checkin-model';
import { cycleHasPotential, type CloseEnv, type CloseStore } from './yearend-late-close-model';
import { talentReleaseView, type ReleaseViewPorts, type ViewCycle } from './yearend-release-board-service';
import { releaseEmailWho, type EmailStore, type EmailUser } from './yearend-release-email-service';
import { createYearendReleaseStore, lockYearendReleaseWrites, type YearendReleaseStore, type YearendStoreOptions } from './yearend-release-store';
import { keepReleaseFacts } from './yearend-release-facts';
import {
  adminRelease, adminTalentRelease, isReleaseSuper, ReleaseAbort, type BackParams, type ReleaseActor, type ReleasePorts, type ReleaseRedirect, type ReleaseRequest,
} from './yearend-result-release-service';
import { requireYearendSuper } from './yearend-super-gate';
import { tbRoundReleaseHold, type FinalBand, type PinHooks, type PinSubject } from './yearend-result-pin-service';
import type { R2Ports } from './yearend-tbox-round2-model';
import { minValid, viewedCycle, type CycleRec } from './yearend-viewed-cycle';

export type FinalRead = FinalBand & { final: boolean; [k: string]: unknown };

/** Run `work` once the request's transaction has committed. Never runs after a rollback or an abort. */
export type AfterCommit = (work: () => void | Promise<void>) => void;

/** What has no TypeScript home yet. All required. Built per request over the request's transaction. */
export interface ReleaseExternals<O, F, X> {
  /** `final_result`: see `ReleaseBoardPorts.finalResult` (batched reads, a fresh object each call). */
  /** Read these people in one batch before `finalResult` is called for each of them. */
  primeFinalResults(cycleId: number, ids: number[]): Promise<void>;
  finalResult(subject: PinSubject, cycleId: number, kind: 'pm' | 'pot', usePin: boolean, ovMap: O | undefined): Promise<FinalRead | null>;
  pmFinalOveralls(cycleId: number, ids: number[]): Promise<O>;
  talentStatus: PinHooks['talentStatus'];
  /** Gets its own savepoint: write through `sp`, so a failure is contained and only warned about. Never write through `store` here: its
   *  once-per-transaction maps would keep a row the savepoint rolled back. */
  ratingRefresh(sp: Tx, cycleId: number, ids: number[], event: string): Promise<void>;
  /** `createYearendFinalResults(...).invalidate` with no ids. Called when a rating refresh fails: what was read inside its savepoint,
   *  the release gate included, may describe rows that were rolled back. */
  forgetFinalResults(cycleId: number): void;
  warn(message: string): void;
  /** `release_email_queue`. It runs INSIDE the transaction, so its `_outbox_kick` must go through `afterCommit` (OneHR commits, then kicks). */
  emailQueue: ReleasePorts['emailQueue'];
  waveRules: ReleasePorts['waveRules'];
  outboxPerMin: number;
  canAccess: ReleasePorts['canAccess'];
  displayCompany(bg: string, company: string): string;
  companyShort(company: string): string | null;
  /** `admin_filter_rows`: MUST apply the participant rule `releasePopulation` applies. */
  filterRows: ReleaseViewPorts<O, F, X>['filterRows'];
  mailerConfigured(): boolean;
  /** The GET's kick, run at once (before `outboxStatus`, as OneHR's board does). */
  outboxKick(): Promise<void>;
  outboxStatus(): Promise<X>;
  ghReleaseCtx(): Promise<X>; // Grade H
}

export interface ReleaseRouteDeps<O, F, X> {
  tenantId: string;
  /** One transaction under the request's tenant scope (the app: `withTenant`). A throw must roll it back. */
  withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /** Built only for a request the gate lets through. */
  externals(tx: Tx, request: ReleaseHttpRequest, store: YearendReleaseStore, afterCommit: AfterCommit): ReleaseExternals<O, F, X>;
  /** The process environment (the Chairman's view flag). */
  env: Readonly<Record<string, string | undefined>>;
  /** Tests only. */
  store?: YearendStoreOptions;
}

export interface ReleaseHttpRequest extends ReleaseRequest {
  me: ReleaseActor | null;
  /** The session's `view_cycle_id`. */
  sessionCycleId: number | null;
}

export interface Flash { message: string; category: string }
export type Aborted = { status: 400 | 403 | 404 };
export type Redirected = { status: 302; location: string; flashes: Flash[] };

/** Werkzeug's `url_for` query encoding (space as +, the same characters left bare). */
const enc = (v: string): string => [...new TextEncoder().encode(v)]
  .map((b) => (b === 32 ? '+' : /[A-Za-z0-9_.~!$'()*,/:;?@-]/.test(String.fromCharCode(b)) && b < 128 ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`)).join('');

/** `url_for("admin_talent_release", ...)`: None values dropped, the given order kept. */
export function talentReleaseUrl(back: BackParams): string {
  const q = (['period', 'bg', 'bu', 'dept', 'status'] as const).flatMap((k) => (back[k] === null ? [] : [`${k}=${enc(String(back[k]))}`])).join('&');
  return q ? `/admin/talent-release?${q}` : '/admin/talent-release';
}

/** `_local_path`: a same-site path from a `next` field, else the default. */
export function localPath(next: unknown, fallback: string): string {
  const raw = String(next || '').replace(/\p{C}/gu, '').trim();
  if (raw[0] !== '/' || raw[1] === '/' || raw[1] === '\\') return fallback;
  if (raw.split('?', 1)[0].split('#', 1)[0].includes('\\')) return fallback;
  return raw;
}

/** Werkzeug 3.1.9 `iri_to_uri` for a same-site path, applied to every `Location` header: UTF-8 percent-encoding, a `%` left as it is, and (as
 *  `urlunsplit` on Python 3.11 does) an empty query or fragment dropped. */
export function iriToUri(path: string): string {
  const quote = (v: string, safe: RegExp): string => [...new TextEncoder().encode(v)]
    .map((b) => (b < 128 && safe.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `%${b.toString(16).toUpperCase().padStart(2, '0')}`)).join('');
  const hash = path.indexOf('#');
  const head = hash < 0 ? path : path.slice(0, hash);
  const fragment = hash < 0 ? '' : path.slice(hash + 1);
  const mark = head.indexOf('?');
  const query = mark < 0 ? '' : head.slice(mark + 1);
  let out = quote(mark < 0 ? head : head.slice(0, mark), /[A-Za-z0-9_.~%!$&'()*+,/:;=@-]/);
  if (query) out += `?${quote(query, /[A-Za-z0-9_.~%!$&'()*+,/:;=?@-]/)}`;
  if (fragment) out += `#${quote(fragment, /[A-Za-z0-9_.~%!#$&'()*+,/:;=?@-]/)}`;
  return out;
}

const location = (r: ReleaseRedirect): string => iriToUri('next' in r ? r.next : talentReleaseUrl(r.back));
const asView = (c: (CycleRec & { name: string }) | null): ViewCycle | null => (c ? { id: c.id, name: c.name, is_active: c.is_active } : null);
/** `_now_myt` as stored text, from the injected UTC clock or the machine's. */
const nowMyt = (now?: () => string): string =>
  new Date((now ? Date.parse(`${now().replace(' ', 'T')}Z`) : Date.now()) + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');

/** The request's store, and the viewed cycle and minimum, resolved once. Nothing is read or built for anyone the gate turns away. `writes` takes the
 *  release lock before the first read. */
async function open<O, F, X>(tx: Tx, deps: ReleaseRouteDeps<O, F, X>, request: ReleaseHttpRequest, afterCommit: AfterCommit, writes: boolean) {
  const store = createYearendReleaseStore(tx, deps.tenantId, deps.store);
  const allowed = !!request.me && isReleaseSuper(request.me);
  // a writer's first statement is the lock; the check stays in the same transaction
  if (allowed && writes) await lockYearendReleaseWrites(tx, deps.tenantId);
  // the claim, checked against the database: RLS would show anyone else a board with no pins
  if (allowed) await requireYearendSuper(tx, deps.tenantId, 'the release board');
  let built: ReleaseExternals<O, F, X> | undefined;
  const ext = (): ReleaseExternals<O, F, X> => (built ??= deps.externals(tx, request, store, afterCommit));
  if (allowed) ext();
  const cycles = allowed ? await store.allCycles() : [];
  const viewed = viewedCycle(cycles, request.sessionCycleId);
  const minimum = minValid(cycles, request.me, request.sessionCycleId, allowed ? await store.setting('min_valid') : null);
  return { store, ext, cycles, viewed, minimum };
}

/** One transaction, then the work it registered. A throw (the transaction's, or an abort) runs none of it; a `withTx` that retries drops what the
 *  failed try registered. A kick that throws is not caught: the release stands and the request fails, as OneHR's uncaught `_outbox_kick` does. */
async function transact<O, F, X, T>(deps: ReleaseRouteDeps<O, F, X>, fn: (tx: Tx, afterCommit: AfterCommit) => Promise<T>): Promise<T | Aborted> {
  const after: (() => void | Promise<void>)[] = [];
  let out: T;
  try {
    out = await deps.withTx((tx) => { after.length = 0; return fn(tx, (work) => { after.push(work); }); });
  } catch (e) {
    if (e instanceof ReleaseAbort) return { status: e.code as Aborted['status'] };
    throw e;
  }
  for (const work of after) await work();
  return out;
}

/** GET /admin/talent-release. */
export async function getTalentRelease<O, F, X>(deps: ReleaseRouteDeps<O, F, X>, request: ReleaseHttpRequest) {
  return transact(deps, async (tx, afterCommit) => {
    const { store, ext, cycles, viewed, minimum } = await open(tx, deps, request, afterCommit, false);
    const ports: ReleaseViewPorts<O, F, X> = {
      pmFinalOveralls: (c, ids) => ext().pmFinalOveralls(c, ids),
      primeFinalResults: (c, ids) => ext().primeFinalResults(c, ids),
      finalResult: (u, c, kind, usePin, ovMap) => ext().finalResult(u, c, kind, usePin, ovMap),
      minValid: () => minimum,
      chairOn: () => chairOn(deps.env),
      filterRows: (meId, endpoint, params) => ext().filterRows(meId, endpoint, params),
      releaseEmailWho: (rows) => releaseEmailWho(store as unknown as EmailStore, rows as unknown as readonly { u: EmailUser }[]), // makes only the three reads the store has
      outboxKick: () => ext().outboxKick(),
      midYear: async (periodId) => isMidYear(cycles.find((c) => c.id === periodId) ?? null),
      hasPotential: (cycleId) => cycleHasPotential(store as unknown as CloseStore, { cache: () => new Map() } as unknown as CloseEnv, cycleId),
      showPotentialBand: async () => (await store.setting('show_potential_band')) === '1',
      viewedCycle: async () => asView(viewed),
      mailerConfigured: () => ext().mailerConfigured(),
      outboxStatus: () => ext().outboxStatus(),
      ghReleaseCtx: () => ext().ghReleaseCtx(),
    };
    const view = await talentReleaseView(store, ports, request.me, request.values as Record<string, string | undefined>);
    if ('aborted' in view) throw new ReleaseAbort(view.aborted as number);
    if ('redirect' in view) return { status: 302 as const, location: view.redirect as string, flashes: [] as Flash[] };
    return { status: 200 as const, template: 'admin_talent_release.html' as const, context: view };
  });
}

async function post<O, F, X>(
  route: typeof adminRelease, deps: ReleaseRouteDeps<O, F, X>, request: ReleaseHttpRequest,
): Promise<Redirected | Aborted> {
  return transact(deps, async (tx, afterCommit) => {
    const { store, ext, cycles, viewed, minimum } = await open(tx, deps, request, afterCommit, true);
    const flashes: Flash[] = [];
    const joins = request.me && isReleaseSuper(request.me) ? await store.calibJoinRows() : [];
    const active = cycles.filter((c) => c.is_active === 1).sort((a, b) => a.id - b.id)[0];
    const r2 = {
      nowMyt: () => nowMyt(deps.store?.now), hasRequestContext: () => true, joinRows: () => joins, activeCycleId: () => active?.id ?? 0,
      companyShort: (c: string) => ext().companyShort(c), displayCompany: (b: string, c: string) => ext().displayCompany(b, c),
    } as unknown as R2Ports; // the Round 2 hold reads only these
    const ports: ReleasePorts = {
      primeFinalResults: (c, ids) => ext().primeFinalResults(c, ids),
      finalResult: (u, c, kind, usePin, ovMap) => ext().finalResult(u, c, kind, usePin, ovMap as O | undefined),
      talentStatus: (u, c) => ext().talentStatus(u, c),
      ratingRefresh: (c, ids, event) => tx.transaction((sp) => ext().ratingRefresh(sp, c, ids, event))
        .catch((e: unknown) => { ext().forgetFinalResults(c); throw e; }),
      warn: (m) => ext().warn(m),
      keepFacts: async (c, ids, by) => { await keepReleaseFacts(tx, deps.tenantId, c, ids, by || null); },
      flash: (message, category) => { flashes.push({ message, category }); },
      pmFinalOveralls: (c, ids) => ext().pmFinalOveralls(c, [...ids]),
      roundHold: (periodId, subs) => tbRoundReleaseHold(store, r2, periodId, subs),
      minValid: () => minimum,
      emailQueue: (period, cyc, done, to) => ext().emailQueue(period, cyc, done, to),
      waveRules: () => ext().waveRules(),
      get outboxPerMin() { return ext().outboxPerMin; },
      canAccess: (bg, co) => ext().canAccess(bg, co),
      viewedCycle: async () => asView(viewed) as { id: number; name: string } | null,
      safeNext: () => localPath(request.form.next, '/admin/subjects'),
    };
    const to = await route(store, ports, request.me, request);
    return { status: 302 as const, location: location(to), flashes };
  });
}

/** POST /admin/talent-release. */
export const postTalentRelease = <O, F, X>(deps: ReleaseRouteDeps<O, F, X>, request: ReleaseHttpRequest) => post(adminTalentRelease, deps, request);
/** POST /admin/release (the 360 report). */
export const postRelease = <O, F, X>(deps: ReleaseRouteDeps<O, F, X>, request: ReleaseHttpRequest) => post(adminRelease, deps, request);
