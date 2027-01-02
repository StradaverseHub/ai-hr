import { internalSelected } from './internal-auth/config';
import { keycloakSelected } from './identity/config';
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { sql } from 'drizzle-orm';
import { client, withPoolWork, withTenant, type Grant, type SessionContext } from '../db/client';
import { TENANT_STATUS_UNRESOLVED, resolveEntitlementsInTenantTx } from '../core/entitlements';
import { AuthRequiredError } from './auth-errors';
import { noteErrorSubject } from './error-record-context';
import { demoSwitcherEnabled, isDemoDeployment } from './demo-mode';
import { parseBearer, verifyAccessToken, workosJwks, type JwksSource } from './mobile-api/jwt';

/**
 * Session resolution (ADR-0072). Two paths, gated by NODE_ENV:
 *
 *  • DEV (NODE_ENV !== 'production'): the dev identity switcher — the active principal is the `dev_user`
 *    cookie (or DEV_USER_ID), resolved via app.principal(). Kept so `pnpm dev` and the test harness are
 *    never forced through WorkOS. This is the ONLY path that reads app.principal() by internal id.
 *
 *  • PRODUCTION: verify the WorkOS session, take its subject, resolve it to an app_user via the
 *    SECURITY DEFINER app.principal_by_subject(). SessionContext.userId is the returned INTERNAL
 *    app_user.id uuid (NOT the WorkOS subject — app.current_user_id() casts it to uuid, so a subject
 *    string would break every self-scoped RLS predicate). No/expired session, or a subject that maps to
 *    no app_user (offboarded user with a still-valid cookie) → AuthRequiredError, which the app layout
 *    catches and redirects to /login (never a 500, never a stale resolve).
 *
 * Every page/action keeps calling getSession() unchanged; only this function knows about WorkOS.
 */
const DEV_COOKIE = 'dev_user';

/** A row from `app.principal()` — `grants` may be null (defensively typed). */
type PrincipalRow = { tenant_id: string; person_id: string | null; grants: Grant[] | null };
/** A row from `app.principal_by_subject()` — additionally carries the internal app_user id. */
type SubjectPrincipalRow = PrincipalRow & { app_user_id: string };

/** Shape a principal row + a known userId into a SessionContext (shared by both paths). */
function toSession(userId: string, principal: PrincipalRow): SessionContext {
  // Copied: one request's carriers may build their sessions from the same principal row (see perRequest below).
  const grants = ((principal.grants ?? []) as Grant[]).map((grant) => ({ ...grant }));
  return {
    tenantId: principal.tenant_id,
    userId,
    personId: principal.person_id,
    grants,
    roles: Array.from(new Set(grants.map((g) => g.role))),
  };
}

/**
 * Resolve a dev principal id to a SessionContext, tolerant of stale/unknown ids. Tries the cookie
 * user first, then the configured fallback (DEV_USER_ID), and returns the FIRST that resolves — so a
 * stale `dev_user` cookie (a previous seed's id, or a since-deleted user) self-heals to the default
 * identity instead of throwing an uncaught `TypeError: ... reading 'grants'` on every request. Only
 * when no candidate id resolves at all (e.g. the DB isn't seeded) does it throw a CLEAR, typed error.
 *
 * BLOCKED ids fail CLOSED and must NOT use that fall-through (0279). An archived login, or one whose
 * person has left, still RESOLVES here — app.principal() is deliberately left unfiltered — so if the
 * filter lived in the SQL instead, an archived cookie identity would fall through to DEV_USER_ID, i.e.
 * normally the seeded GROUP ADMIN. Archiving a user would then ESCALATE their privileges rather than
 * block them. And this path is not dev-only: demoSwitcherEnabled() is true in a real build whenever
 * ALLOW_DEMO_SESSION is set. So: an id that resolves AND is blocked throws AuthRequiredError
 * immediately (→ /login via app/layout.tsx); an id that does not resolve at all still self-heals.
 *
 * Pure + injectable (`lookup`, `blocked`) so both paths are unit-testable without a request context.
 * `blocked` defaults to never-blocked so existing 3-arg callers keep their pinned behaviour.
 */
export async function resolveDevPrincipal(
  lookup: (id: string) => Promise<PrincipalRow[]>,
  cookieUser: string | undefined,
  fallback: string | undefined,
  blocked: (id: string) => Promise<boolean> = async () => false,
): Promise<SessionContext> {
  const ids = [...new Set([cookieUser, fallback].filter((v): v is string => Boolean(v)))];
  if (ids.length === 0) {
    // ⚠️ AuthRequiredError, NOT a plain Error. With no cookie and no fallback the caller is simply not
    // signed in yet — the demo's normal starting state — and app/layout.tsx turns this into a redirect
    // to /login. A plain Error would surface as a 500 on the front door. Local dev still passes a
    // fallback, so it reaches this branch only when the database is genuinely unseeded, and the message
    // says so.
    throw new AuthRequiredError('No identity selected. Run `pnpm db:seed`, then choose one at /login.');
  }
  for (const id of ids) {
    const [principal] = await lookup(id);
    // Unknown id → try the next candidate (the self-heal). Known-but-blocked → stop here, never
    // continue to the fallback identity: continuing is the privilege escalation described above.
    if (!principal) continue;
    if (await blocked(id)) {
      throw new AuthRequiredError('This login has been archived or its employment has ended.');
    }
    return toSession(id, principal);
  }
  throw new Error(
    `No valid dev principal (tried ${ids.join(', ')}) — run \`pnpm db:seed\`, then pick an identity.`,
  );
}

/** Explicit dev/demo selection for a human effect command. Unknown/missing selections do NOT
 * self-heal to DEV_USER_ID; blocked users do not fall through. All outward failures are bounded.
 * The selected ID is resolved and checked by the same canonical principal owner as ordinary pages.
 */
export async function resolveCommandDevPrincipal(
  lookup: (id: string) => Promise<PrincipalRow[]>, cookieUser: string | undefined,
  blocked: (id: string) => Promise<boolean>,
): Promise<SessionContext> {
  try {
    if (!cookieUser || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(cookieUser)) throw Error();
    const session = await resolveDevPrincipal(lookup, cookieUser, undefined, blocked);
    if (session.userId !== cookieUser) throw Error();
    return session;
  } catch { throw new AuthRequiredError('No selected browser session.'); }
}

/**
 * Resolve a verified WorkOS subject to a SessionContext via app.principal_by_subject(). Pure +
 * injectable (`lookup`) so the offboarded-subject path is unit-testable without a live WorkOS. Puts
 * the returned INTERNAL app_user.id into userId. Throws AuthRequiredError when the subject maps to no
 * app_user (deleted/offboarded user, still-valid cookie) — fail closed, never a stale resolve.
 */
export async function resolveWorkosPrincipal(
  lookup: (subject: string) => Promise<SubjectPrincipalRow[]>,
  subject: string,
): Promise<SessionContext> {
  const [principal] = await lookup(subject);
  if (!principal) throw new AuthRequiredError('No account is linked to this login.');
  return toSession(principal.app_user_id, principal);
}

/**
 * AI Centre navigation speed (4 Nov 2026): ONE IDENTITY READ PER REQUEST, WHICHEVER CARRIER ASKS.
 *
 * getSession and getBrowserCommandSession are two cached carriers, and a page, its layout and a server action called
 * during the render each resolve one of them, so one request resolved the same signed-in person twice: the identity
 * cookie's session, the principal and the login block, twice each. Those reads are now shared by every resolution in
 * the request. Each carrier still applies its own rules to what they return: the command carrier still requires an
 * explicitly selected dev identity, refuses an unknown or blocked one and never falls back to DEV_USER_ID; getSession
 * still self-heals to the fallback. Nothing a carrier decides is cached across carriers, only the reads.
 *
 * A FAILED READ IS NOT KEPT: it is dropped from the request's memo, so the next caller reads again, exactly as an
 * unshared read would have. Outside a React request scope `cache` is a passthrough (see getSession below), so every
 * call in a script, a job or a test reads afresh, as before.
 */
function perRequest<A extends readonly string[], R>(read: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  const memo = cache((): Map<string, Promise<R>> => new Map());
  return (...args: A) => {
    const store = memo();
    const key = JSON.stringify(args);
    const known = store.get(key);
    if (known) return known;
    const pending = read(...args);
    store.set(key, pending);
    pending.catch(() => { if (store.get(key) === pending) store.delete(key); });
    return pending;
  };
}
/** AI Centre navigation speed (4 Nov 2026): the tenant's entitlement snapshot, read ONCE PER REQUEST for every session
 * resolved in it (perRequest above; one Ask render resolved two: the page's and the launcher actions'). The same
 * transaction, GUC and statement as before; a failed read is not kept, so the next resolution tries again and degrades
 * on its own exactly as before. Outside a request every call reads afresh. The owners' own in-transaction re-reads
 * (resolveEntitlementsTx inside their withTenant) are untouched: they are each owner's current check in its own
 * transaction, not this request snapshot. */
const tenantSnapshotOnce = perRequest((tenantId: string) =>
  withPoolWork(tenantId, () => client.begin((tx) => resolveEntitlementsInTenantTx((q, params) => tx.unsafe(q, params as never[]), tenantId)), undefined, {idempotent:true}));

/**
 * Attach the tenant's entitlement snapshot to a resolved session (ADR-0077 slice 2).
 *
 * Applied HERE rather than inside resolveDevPrincipal / resolveWorkosPrincipal because F19 is exactly
 * that those are two different code paths — the gated demo runs the dev switcher in production — and
 * an enforcement primitive wired into only one of them would be silently absent on the deployment we
 * actually ship. One seam, both paths, no way to add a third without passing through it.
 *
 * INSIDE A TRANSACTION, AND THAT IS THE WHOLE POINT (round 1's critical finding). This used to run
 * `client.unsafe(...)` straight on the pool. `client` is the non-privileged `ai_hr_app` role, and the
 * three tables the snapshot reads are all gated by `USING (… = app.current_tenant_id())` — which is
 * NULL outside a `withTenant`-style transaction, so the comparison is NULL, so the app role saw zero
 * rows. Every production session silently resolved to an empty snapshot: no modules, no settings, and
 * a suspended tenant reading as active. `client.begin` opens the transaction; the set_config is issued
 * inside `resolveEntitlementsInTenantTx` next to the SELECT that depends on it.
 *
 * NOT free, and the old comment saying otherwise was wrong: this is BEGIN + set_config + SELECT +
 * COMMIT on a connection getSession already holds, on every getSession call. See core/entitlements.ts.
 *
 * DEGRADES, DOES NOT 500. getSession is the entry point for every page, so an exception here — the
 * 0313 tables not yet applied on a code-ahead-of-migration deploy, a revoked grant, a connection blip
 * — would take down authentication itself, including /login, since app/layout.tsx only converts
 * AuthRequiredError into a redirect. Instead the session is returned WITHOUT a snapshot, which makes
 * every entitlement gate refuse at the point of use (fail-closed, and core modules still answer true)
 * rather than making the whole app unreachable.
 *
 * IT RECORDS THE CAUSE (round 2). Returning a bare session made a genuine outage indistinguishable
 * from a hand-built synthetic context: both produced EntitlementsUnresolvedError, whose message sends
 * the reader after a nonexistent wiring bug while the real fault goes unnamed. `entitlementsError`
 * carries the underlying message onto the session, so the gate raises
 * EntitlementsResolutionFailedError naming the tenant and the cause instead.
 *
 * LOGGED ONCE PER FAULT PER INTERVAL, not once per request. A per-request console.error during an
 * outage is one line per page render across every user — the signal that matters (something broke, for
 * this tenant, with this message) drowns in it, which is the opposite of "logged loudly".
 *
 * Exported so the test can assert the composed behaviour — transaction, GUC, RLS and all — through the
 * exact function production calls, rather than through a re-implementation of it.
 */
const FAILURE_LOG_INTERVAL_MS = 60_000;
// Bounded: the key includes the driver's message, which can vary per failure, and an unbounded map on
// the auth path would turn a database outage into a memory leak. Dropped wholesale rather than by LRU —
// the cost of forgetting is at most one extra log line.
const FAILURE_LOG_MAX_KEYS = 200;
const lastLoggedFailure = new Map<string, number>();

/** One throttled line per distinct fault, so an outage does not produce one log per page render. */
function logThrottled(key: string, message: string, detail?: unknown): void {
  const now = Date.now();
  if ((lastLoggedFailure.get(key) ?? 0) + FAILURE_LOG_INTERVAL_MS > now) return;
  if (lastLoggedFailure.size >= FAILURE_LOG_MAX_KEYS) lastLoggedFailure.clear();
  lastLoggedFailure.set(key, now);
  if (detail === undefined) console.error(message);
  else console.error(message, detail);
}

export async function withEntitlements(session: SessionContext): Promise<SessionContext> {
  try {
    const snapshot = await tenantSnapshotOnce(session.tenantId);
    // THE SILENT FAILURE, WHICH IS THE ONE ROUND 1 ACTUALLY SHIPPED (round 3's finding). The catch below
    // covers the loud path — an exception. The dangerous state is the query SUCCEEDING and returning no
    // tenant row: `toSnapshot` records TENANT_STATUS_UNRESOLVED, every billable module closes, and until
    // now nothing was logged, so a database-side regression (an RLS policy edit, a partially-applied
    // migration, a tenant row invisible for any reason) was indistinguishable in monitoring from a
    // healthy resolve. That is exactly the shape of the defect round 1 found — an empty snapshot on
    // every session — and the instrumentation added for it did not cover it. This status is BY
    // DEFINITION a fault: a real tenant row always carries one of 0313's four statuses.
    if (snapshot.tenantStatus === TENANT_STATUS_UNRESOLVED) {
      logThrottled(
        `${session.tenantId}:unresolved`,
        `[entitlements] tenant ${session.tenantId} resolved with NO tenant row (status ` +
          `'${TENANT_STATUS_UNRESOLVED}'): the snapshot query succeeded but returned nothing, so every ` +
          `billable module will refuse. Check the 0313 tables, the tenant row and tenant_isolation. ` +
          `(further identical warnings suppressed for ${FAILURE_LOG_INTERVAL_MS / 1000}s)`,
      );
    }
    return { ...session, entitlements: snapshot };
  } catch (e) {
    const cause = e instanceof Error ? e.message : String(e);
    logThrottled(
      `${session.tenantId}:${cause}`,
      `[entitlements] snapshot resolution FAILED for tenant ${session.tenantId}; the session carries ` +
        `no entitlements and every gated module will refuse until this is fixed. ` +
        `(further identical failures suppressed for ${FAILURE_LOG_INTERVAL_MS / 1000}s)`,
      e,
    );
    return { ...session, entitlementsError: cause };
  }
}

/**
 * MEMOISED PER REQUEST with React `cache()` (round 2).
 *
 * Two problems, one fix. The cost: `withEntitlements` reserves a pooled connection for a full
 * BEGIN/set_config/SELECT/COMMIT, and getSession is called by the root layout, by 61 of the 105
 * `page.tsx` guards, and again by every server action — so an authenticated render paid that
 * transaction several times over. The correctness half matters more: without memoisation the
 * resolution is per-CALL, not per-request, so two components in the same render could observe
 * DIFFERENT snapshots. "Session-scoped" has to mean the snapshot is stable for the request, and only
 * memoisation makes that true.
 *
 * `cache` is a no-op passthrough outside a React request scope (react's non-`react-server` build
 * returns `fn.apply(null, arguments)` unchanged), so scripts and the test suite are unaffected — they
 * get exactly today's behaviour, one resolution per call.
 */
export const getSession = cache(resolveSession);

/** Human browser commands reuse real web authentication, but never the convenience dev fallback.
 * Production still resolves the existing internal/Keycloak/WorkOS cookie session in the same order.
 * This is authentication only; command owners must recheck current authority in their actual Tx.
 */
export const getBrowserCommandSession = cache(async () => noted(await resolveWebSession(true)));

const internalIdentityOnce = perRequest(async () => (await import('./internal-auth/web-session')).currentInternalIdentity());
const keycloakIdentityOnce = perRequest(async () => (await import('./identity/session')).currentIdentitySession());
const workosSessionOnce = perRequest(async () => (await import('./workos')).currentWorkosSession());
const readPrincipalByIdentity = (issuer:string,subject:string) => withPoolWork('authentication',()=>
  client<SubjectPrincipalRow[]>`select * from app.principal_by_identity(${issuer},${subject})`,undefined,{idempotent:true});
const readPrincipalBySubject = (subject:string) => withPoolWork('authentication',()=>
  client<SubjectPrincipalRow[]>`select app_user_id, tenant_id, person_id, grants from app.principal_by_subject(${subject})`,undefined,{idempotent:true});
const principalByIdentityOnce = perRequest(async (issuer: string, subject: string) =>
  Array.from(await readPrincipalByIdentity(issuer,subject)));
const principalBySubjectOnce = perRequest(async (subject: string) =>
  Array.from(await readPrincipalBySubject(subject)));
const devPrincipalOnce = perRequest(async (id: string) =>
  Array.from(await withPoolWork('authentication',()=>client<PrincipalRow[]>`
        select tenant_id, person_id, grants from app.principal(${id}::uuid)
      `,undefined,{idempotent:true})));
const loginBlockedOnce = perRequest(async (id: string) => {
  const [row] = await withPoolWork('authentication',()=>client<{ blocked: boolean }[]>`select app.login_blocked(${id}::uuid) as blocked`,undefined,{idempotent:true});
  return Boolean(row?.blocked);
});

/** One named account's context for server work outside a request, by the same loaders. No cookie or session is made. */
export async function readerSession(userId: string): Promise<SessionContext> {
  // An outside identity provider's account state cannot be read here, so no context is made under it.
  if (!internalSelected() && !demoSwitcherEnabled()) throw new AuthRequiredError('No active session.');
  const session = await withEntitlements(await resolveDevPrincipal(devPrincipalOnce, userId, undefined, loginBlockedOnce));
  if (internalSelected()) await assertReaderCredential(session);
  return session;
}

/** Refuses what signing in with the built-in login refuses, a disabled account and a pending password change included. */
async function assertReaderCredential(session: SessionContext): Promise<void> {
  const [{ internalIssuer }, { assertActiveCredential, parseCredential }, { admittedAuthSql, readRecord }] = await Promise.all([
    import('./internal-auth/config'), import('./internal-auth/credential'), import('./internal-auth/store')]);
  const bindings = await withTenant(session, (tx) => tx.execute<{ binding: { issuer: string; subject: string } }>(
    sql`select binding from app.organisation_admission_identity(${session.userId}::uuid)`));
  for (const { binding } of bindings) {
    if (binding.issuer !== internalIssuer(session.tenantId)) continue;
    const credential = parseCredential(await readRecord(admittedAuthSql, `credential:${binding.subject}`));
    if (!credential) continue;
    const principal = await assertActiveCredential(admittedAuthSql, credential);
    if (principal.app_user_id === session.userId && principal.tenant_id === session.tenantId) return;
  }
  throw new AuthRequiredError('No active session.');
}

async function resolveSession(): Promise<SessionContext> {
  return noted(await resolveWebSession(false));
}

/** Board a8305c22 — the request's account, for the Error ID record of anything that fails later in the request. */
function noted(session: SessionContext): SessionContext {
  noteErrorSubject(session);
  return session;
}

async function resolveWebSession(requireSelectedDevCookie: boolean): Promise<SessionContext> {
  if (internalSelected()) {
    const identity = await internalIdentityOnce();
    if (!identity) throw new AuthRequiredError('No active session.');
    const lookup = () => principalByIdentityOnce(identity.issuer, identity.subject);
    return withEntitlements(await resolveWorkosPrincipal(lookup, identity.subject));
  }
  if (keycloakSelected()) {
    const identity = await keycloakIdentityOnce();
    if (!identity) throw new AuthRequiredError('No active session.');
    const lookup = () => principalByIdentityOnce(identity.issuer, identity.subject);
    return withEntitlements(await resolveWorkosPrincipal(lookup, identity.subject));
  }
  // Dev switcher path: real dev, plus the gated demo (ALLOW_DEMO_SESSION — see lib/demo-mode).
  if (demoSwitcherEnabled()) {
    const cookieStore = await cookies();
    const cookieUser = cookieStore.get(DEV_COOKIE)?.value;
    /**
     * ⚠️ THE GATED DEMO HAS NO FALLBACK IDENTITY, AND THAT IS WHAT MAKES /login THE FRONT DOOR.
     *
     * `DEV_USER_ID` is why the demo signed everyone in automatically: with no cookie, resolveDevPrincipal
     * fell through to the seeded GROUP ADMIN, so a visitor arrived already authenticated as the most
     * privileged identity in the tenant and the sign-in page was unreachable in normal use. A tester
     * could not experience the product as a manager or an employee without first knowing to use the
     * header switcher.
     *
     * On the demo the fallback is therefore withheld: no cookie ⇒ resolveDevPrincipal throws ⇒
     * app/layout.tsx redirects to /login, where the tester CHOOSES which access to test with.
     *
     * ⚠️ LOCAL DEV KEEPS THE FALLBACK, deliberately. This file's header states the dev switcher exists so
     * `pnpm dev` and the test harness "are never forced through WorkOS"; removing the fallback outright
     * would send every local page to /login and break the harness. `isDemoDeployment()` is the same
     * predicate lib/demo-mode.ts already uses to separate the two audiences.
     */
    const fallback = isDemoDeployment() ? undefined : process.env.DEV_USER_ID;
    const lookup = (id: string) => devPrincipalOnce(id);
    // Separate lookup, NOT a filter inside app.principal — see resolveDevPrincipal's header.
    const blocked = (id: string) => loginBlockedOnce(id);
    // Each selected path is its own wrapped call, so test/entitlement-resolver.test.ts can count them.
    if (requireSelectedDevCookie) return withEntitlements(await resolveCommandDevPrincipal(lookup, cookieUser, blocked));
    return withEntitlements(await resolveDevPrincipal(lookup, cookieUser, fallback, blocked));
  }

  // Production: WorkOS is the auth. Imported lazily so the dev/test path never loads the WorkOS SDK.
  const session = await workosSessionOnce();
  if (!session) throw new AuthRequiredError('No active session.');
  const lookup = (subject: string) => principalBySubjectOnce(subject);
  return withEntitlements(await resolveWorkosPrincipal(lookup, session.subject));
}

/**
 * The MOBILE session (ADR-0088 §1): the same resolver as the production web path, reached through a
 * second carrier. The WorkOS subject arrives as a verified bearer JWT instead of an AuthKit cookie; from
 * `principal_by_subject` onwards nothing differs — same SessionContext, same entitlement snapshot, same
 * RLS, same login-block filter (0279: an offboarded or archived login resolves to no row).
 *
 * BEARER ONLY, IN EVERY ENVIRONMENT. It never reads the `dev_user` cookie and never consults
 * demoSwitcherEnabled(): `/api/mobile/*` bypasses the share gate's Basic challenge (middleware.ts), so a
 * cookie fallback here would turn that bypass into a way round the gate. With no WORKOS_CLIENT_ID the
 * deployment cannot verify a token and every call is refused — the mobile API fails closed until the
 * WorkOS cutover (readiness 1.3) configures it.
 *
 * Not memoised with cache(): route handlers resolve once per request by construction.
 *
 * `authorization` and `jwks` are injectable so the tests drive the real resolver, the real
 * principal_by_subject and a locally generated signing key, without a request scope or the network.
 */
export async function getMobileSession(
  opts: { authorization?: string | null; jwks?: JwksSource } = {},
): Promise<SessionContext> {
  return noted(await resolveMobileSession(opts));
}

async function resolveMobileSession(
  opts: { authorization?: string | null; jwks?: JwksSource },
): Promise<SessionContext> {
  const header = opts.authorization !== undefined ? opts.authorization : (await headers()).get('authorization');
  if (internalSelected()) {
    const token = /^Bearer (aihr_[A-Za-z0-9_-]{43})$/i.exec(header || '')?.[1];
    const identity = await (await import('./internal-auth/service')).readSession(token, true) || await (await import('./entra/sessions')).readEntraSession(token,true);
    if (!identity) throw new AuthRequiredError('A valid mobile session is required.');
    const lookup = () => readPrincipalByIdentity(identity.issuer,identity.subject);
    return withEntitlements(await resolveWorkosPrincipal(lookup, identity.subject));
  }
  const token = parseBearer(header);
  if (!token) throw new AuthRequiredError('A bearer access token is required.');
  if (keycloakSelected()) {
    const { verifyKeycloakAccessToken } = await import('./identity/oidc');
    const identity = await verifyKeycloakAccessToken(token);
    const lookup = () => readPrincipalByIdentity(identity.issuer,identity.subject);
    return withEntitlements(await resolveWorkosPrincipal(lookup, identity.subject));
  }
  const clientId = process.env.WORKOS_CLIENT_ID;
  if (!clientId) throw new AuthRequiredError('Mobile sign-in is not configured on this deployment.');
  let jwks = opts.jwks;
  if (!jwks) {
    jwks = workosJwks(clientId);
  }
  const { subject } = await verifyAccessToken(token, {
    jwks,
    clientId,
    issuer: process.env.WORKOS_JWT_ISSUER || 'https://api.workos.com/',
    audience: process.env.WORKOS_JWT_AUDIENCE || undefined,
  });
  const lookup = (sub: string) => readPrincipalBySubject(sub);
  return withEntitlements(await resolveWorkosPrincipal(lookup, subject));
}
