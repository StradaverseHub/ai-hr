/**
 * SHARED LEAVE GROUPS (r88, feedback 1ef1cf95) — several leave types drawing on ONE pooled allowance.
 *
 * A group is its own thing: a name, a shared annual limit, an optional maximum per application, and a list
 * of the leave types that belong to it. It is TENANT-LEVEL. It is not owned by a benefit scheme, it is not
 * created from inside one, and it does not have to be repeated for every scheme it applies to.
 *
 * WHAT THIS REPLACES. Until r88 the group lived on `scheme_leave_combined_limit` / `_member`, hung off a
 * benefit scheme (0220 / R44 4c48fd1f, extended by r82a 0327). The reporter rejected that shape outright —
 * "I don't want to improve the existing Benefit Scheme selector" — and asked for this one. Migration 0342
 * created the new tables, archived the old configuration into `leave_shared_group_reset_archive` and dropped
 * the old tables; the reset was part of the request, not a side effect.
 *
 * WHAT MOVING IT COSTS, stated plainly because it is not recoverable from the columns: dropping the
 * benefit-scheme dimension removes a PER-EMPLOYEE dimension. Before, two employees on different schemes
 * could have different shared limits over the same leave types. Now they cannot — one group, one rule,
 * tenant-wide. The reporter's description ("Special Leave, 10 days shared, maximum 3 per application, tick
 * the types it covers") is a single global rule, and that is what is built.
 *
 * WHAT DID NOT CHANGE. The two rules the group enforces, and both places they are enforced — at APPLY and
 * again at APPROVAL (`enforceSharedLeaveGroupLimit`, core/leave.ts). That half is proven and was re-pointed
 * at the new tables, not rewritten. Entitlement is untouched: a group caps what may be TAKEN and never says
 * how many days are GRANTED.
 *
 * A LEAVE TYPE BELONGS TO AT MOST ONE GROUP. Enforced by a unique index on (tenant, leave_type) — the
 * deduction path has no defined behaviour for a type in two pools — and surfaced BY NAME here, so the admin
 * is told "Marriage Leave is already in Special Leave" rather than being silently moved or shown a
 * constraint violation.
 *
 * WHAT 0fad018e ADDED. A description (migration 10530), a page of groups for the list (`leaveSharedGroupsPage`), what the
 * Create / Edit page opens with (`leaveSharedGroupForm`), and a rule for deleting: a group that pending or approved leave of
 * this calendar year or later counts towards is kept, because deleting it would end the limit that leave was checked
 * against. The two rules a group enforces did not move, and neither did where they are enforced.
 *
 * WHO. Every write, and each read added for the settings pages, is an administrator's (`isAdmin`, the same check as the
 * pages' requireAdmin); row security refuses a non-administrator's write as well.
 *
 * Every state-changing function runs under withTenant and appends a DomainEvent (substrate discipline).
 */
import { and, asc, eq, inArray, isNull, gte, lte, or, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { appendEvent, actorOf } from '../db/events';
import { company, leaveRequest, leaveSharedGroup, leaveSharedGroupMember, leaveType } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import {
  SHARED_GROUPS_PAGE_SIZE,
  sharedGroupIssues,
  type SharedGroupField,
  type SharedGroupIssueReason,
} from '../lib/leave-shared-group-rules';
import {
  resolveSharedGroupPlacement,
  sharedGroupAvailableDays,
  sharedGroupCycleWindow,
  type EssPlacement,
} from '../lib/leave-groups';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCompaniesTx, leaveBalancesTx, pickName } from './read';
import { stagedHomeReads } from './calendar-window-inputs';
import { sharedOwnLeaveInputsTx } from './own-leave-inputs';

/** A shared group as the config surfaces read it. `leaveTypeIds` is the tick list. */
export type LeaveSharedGroupRow = {
  id: string;
  name: string;
  totalLimitDays: number;
  /** null = no per-application cap. */
  maxDaysPerApplication: number | null;
  /** 46afcc48 — WHERE this group is drawn on the employee Leave tab. 'hidden' ⇒ drawn nowhere, which is
   *  what every existing group reads (the column's DEFAULT, migration 0438). Display only. */
  essPlacement: EssPlacement;
  leaveTypeIds: string[];
};

/**
 * A chosen leave type is already in another group. Carries BOTH names so the caller can say which type and
 * which group without a second query — the plan's "we will tell you which one rather than silently moving
 * it". A named class (not a bare Error) so the action layer can localize it; `message` stays readable for
 * anything that only logs.
 */
export class LeaveTypeAlreadyGroupedError extends Error {
  readonly leaveTypeName: string;
  readonly groupName: string;
  constructor(leaveTypeName: string, groupName: string) {
    super(`${leaveTypeName} already belongs to the shared leave group "${groupName}".`);
    this.name = 'LeaveTypeAlreadyGroupedError';
    this.leaveTypeName = leaveTypeName;
    this.groupName = groupName;
  }
}

/** Two groups with the same name are indistinguishable in every error message and every picker. */
export class LeaveSharedGroupNameTakenError extends Error {
  readonly groupName: string;
  constructor(groupName: string) {
    super(`A shared leave group named "${groupName}" already exists.`);
    this.name = 'LeaveSharedGroupNameTakenError';
    this.groupName = groupName;
  }
}

/** A field of the group is refused. `field` and `reason` let the form say so beside the field; `message` is for logs. */
export class LeaveSharedGroupInputError extends Error {
  readonly field: SharedGroupField;
  readonly reason: SharedGroupIssueReason | 'typeUnavailable' | 'typeJustTaken';
  constructor(field: SharedGroupField, reason: LeaveSharedGroupInputError['reason'], message: string) {
    super(message);
    this.name = 'LeaveSharedGroupInputError';
    this.field = field;
    this.reason = reason;
  }
}

/** The group is not one of the caller's tenant: an unknown id, another tenant's, or deleted since the page opened. */
export class LeaveSharedGroupNotFoundError extends Error {
  constructor() {
    super('Shared leave group not found.');
    this.name = 'LeaveSharedGroupNotFoundError';
  }
}

/** Only an administrator manages the groups. */
export class LeaveSharedGroupAdminRequiredError extends Error {
  constructor() {
    super('Only an HR administrator can manage shared leave groups.');
    this.name = 'LeaveSharedGroupAdminRequiredError';
  }
}

/** Leave counts towards the group, so it is not deleted. Carries the number for the message. */
export class LeaveSharedGroupInUseError extends Error {
  readonly groupName: string;
  readonly applications: number;
  constructor(groupName: string, applications: number) {
    super(`${applications} pending or approved leave applications count towards "${groupName}".`);
    this.name = 'LeaveSharedGroupInUseError';
    this.groupName = groupName;
    this.applications = applications;
  }
}

/**
 * The caller administers some companies, not all, and none of the leave they can see counts towards the group. A group
 * covers every company, so whether leave elsewhere counts is not known to them, and the group is kept.
 */
export class LeaveSharedGroupOtherCompaniesError extends Error {
  readonly groupName: string;
  constructor(groupName: string) {
    super(`"${groupName}" covers every company; an administrator of all companies has to delete it.`);
    this.name = 'LeaveSharedGroupOtherCompaniesError';
    this.groupName = groupName;
  }
}

function assertAdmin(ctx: SessionContext): void {
  if (!isAdmin(ctx)) throw new LeaveSharedGroupAdminRequiredError();
}

/**
 * Whether the caller administers every company of the tenant, archived ones included, so a count of leave they can read is
 * the whole count. The database's own answer (a role for the whole group, for its top company or for each company).
 */
async function administersEveryCompany(tx: Tx): Promise<boolean> {
  const administered = await adminCompaniesTx(tx);
  const [all] = await tx.select({ companies: sql<number>`count(*)::int` }).from(company);
  return administered.length === Number(all.companies);
}

const ISSUE_MESSAGE: Record<SharedGroupIssueReason, string> = {
  nameRequired: 'Shared leave group name is required.',
  nameTooLong: 'Shared leave group name must be 120 characters or fewer.',
  descriptionTooLong: 'Shared leave group description must be 500 characters or fewer.',
  limitRequired: 'Shared leave group: the shared annual limit must be greater than zero.',
  // Zero or negative would refuse every application of every member type, which is a mistake rather than a policy.
  limitNotPositive: 'Shared leave group: the shared annual limit must be greater than zero.',
  limitTooLarge: 'Shared leave group: the shared annual limit is too large.',
  maxNotPositive:
    'Shared leave group: maximum days per application must be greater than zero (leave it blank for no cap).',
  maxTooLarge: 'Shared leave group: maximum days per application is too large.',
  tooFewTypes: 'Shared leave group: pick at least two leave types to share the allowance.',
};

/** What a Create or an Edit saves. Both send every field: the form is the group as it should be, not a patch. */
export type LeaveSharedGroupInput = {
  name: string;
  /** 0fad018e — what the group is for. Omitted, null or blank stores none. */
  description?: string | null;
  totalLimitDays: number | null;
  /** Omit or null for no limit per application. */
  maxDaysPerApplication?: number | null;
  /** 46afcc48 — where the group is drawn on the employee Leave tab. Unlike a leave TYPE, 'hidden' is a legitimate
   *  STORED value here (a group has no visible_to_employee twin to express it with). Anything unrecognised, an omitted
   *  field or a tampered post, resolves to Hidden: a group is never revealed to every employee by accident. */
  essPlacement?: string | null;
  leaveTypeIds: string[];
};

type CleanGroup = {
  name: string;
  description: string | null;
  totalLimitDays: string;
  maxDaysPerApplication: string | null;
  essPlacement: EssPlacement;
  /** Sorted, so the same set always compares and records the same. */
  leaveTypeIds: string[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Apply the field rules (lib/leave-shared-group-rules.ts, the same ones the form shows) and give the values to store. */
function cleanGroup(p: LeaveSharedGroupInput): CleanGroup {
  const [issue] = sharedGroupIssues(p);
  if (issue) throw new LeaveSharedGroupInputError(issue.field, issue.reason, ISSUE_MESSAGE[issue.reason]);
  const leaveTypeIds = [...new Set(p.leaveTypeIds.filter(Boolean).map((id) => id.toLowerCase()))].sort();
  if (!leaveTypeIds.every((id) => UUID.test(id))) throw typeUnavailable();
  return {
    name: p.name.trim(),
    description: p.description?.trim() || null,
    totalLimitDays: p.totalLimitDays!.toFixed(2),
    maxDaysPerApplication: p.maxDaysPerApplication == null ? null : p.maxDaysPerApplication.toFixed(2),
    essPlacement: resolveSharedGroupPlacement(p.essPlacement),
    leaveTypeIds,
  };
}

const typeUnavailable = () =>
  new LeaveSharedGroupInputError(
    'leaveTypeIds',
    'typeUnavailable',
    'Shared leave group: one of the chosen leave types is no longer available.',
  );

/** The SQLSTATE lives on `.cause` once drizzle wraps the driver error (DrizzleQueryError) — the `.code`-only
 *  check that predates this helper never matched and let the raw query error leak through. */
const isUniqueViolation = (e: unknown): boolean => {
  const code = (e as { code?: string })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;
  return String(code) === '23505';
};

/**
 * Refuse a member set that would put a leave type in two groups, naming the type and the group it is already in, and one
 * holding a type that cannot be chosen: unknown, another tenant's, or archived. `groupId` is the group being edited: its
 * OWN members are not a clash with itself, and one of them that has been archived since stays until HR removes it.
 *
 * The DB unique index is still the authority (this read is not serialisable against a concurrent write);
 * this exists so the ordinary case produces a sentence a human can act on, and the index is the backstop.
 */
async function assertTypesAvailable(tx: Tx, leaveTypeIds: string[], groupId: string | null): Promise<void> {
  const rows = await tx
    .select({
      leaveTypeName: leaveType.name,
      archivedAt: leaveType.archivedAt,
      groupId: leaveSharedGroupMember.groupId,
      groupName: leaveSharedGroup.name,
    })
    .from(leaveType)
    .leftJoin(leaveSharedGroupMember, eq(leaveSharedGroupMember.leaveTypeId, leaveType.id))
    .leftJoin(leaveSharedGroup, eq(leaveSharedGroup.id, leaveSharedGroupMember.groupId))
    .where(inArray(leaveType.id, leaveTypeIds))
    .orderBy(asc(leaveType.name));
  for (const row of rows) {
    if (row.groupId !== null && row.groupId !== groupId) {
      throw new LeaveTypeAlreadyGroupedError(row.leaveTypeName, row.groupName ?? '');
    }
  }
  if (rows.length !== leaveTypeIds.length || rows.some((row) => row.archivedAt !== null && row.groupId === null)) {
    throw typeUnavailable();
  }
}

/**
 * Refuse a name another group already has, reading "special  leave" and "Special Leave" as the same name. The unique index
 * compares the exact text, so it stays as the backstop for two saves at the same moment. On Edit the check runs only when
 * the name changes: two groups that already differ in capitals alone can both still be saved.
 */
async function assertNameFree(tx: Tx, name: string, editing: { id: string; name: string } | null): Promise<void> {
  const key = (value: SQL) => sql`lower(regexp_replace(btrim(${value}), '\\s+', ' ', 'g'))`;
  const [taken] = await tx
    .select({ name: leaveSharedGroup.name })
    .from(leaveSharedGroup)
    .where(
      and(
        sql`${key(sql`${leaveSharedGroup.name}`)} = ${key(sql`${name}::text`)}`,
        ...(editing
          ? [
              sql`${leaveSharedGroup.id} <> ${editing.id}::uuid`,
              sql`${key(sql`${editing.name}::text`)} <> ${key(sql`${name}::text`)}`,
            ]
          : []),
      ),
    )
    .limit(1);
  if (taken) throw new LeaveSharedGroupNameTakenError(taken.name);
}

/** Add a group's new member leave types. */
async function addMembers(tx: Tx, tenantId: string, groupId: string, leaveTypeIds: string[]) {
  if (leaveTypeIds.length === 0) return;
  await tx
    .insert(leaveSharedGroupMember)
    .values(leaveTypeIds.map((leaveTypeId) => ({ tenantId, groupId, leaveTypeId })))
    .catch((e) => {
      // The named-clash path above handles the ordinary case; this is the race backstop, and it must not
      // pretend to know which type clashed (it does not).
      if (isUniqueViolation(e)) {
        throw new LeaveSharedGroupInputError(
          'leaveTypeIds',
          'typeJustTaken',
          'Shared leave group: one of the chosen leave types just joined another group.',
        );
      }
      throw e;
    });
}

/** The group as stored, with its row locked, so a save and a delete of one group never run at the same moment. */
async function lockGroup(tx: Tx, id: string): Promise<(CleanGroup & { id: string }) | null> {
  if (!UUID.test(id)) return null;
  const [row] = await tx
    .select({
      id: leaveSharedGroup.id,
      name: leaveSharedGroup.name,
      description: leaveSharedGroup.description,
      totalLimitDays: leaveSharedGroup.totalLimitDays,
      maxDaysPerApplication: leaveSharedGroup.maxDaysPerApplication,
      essPlacement: leaveSharedGroup.essPlacement,
    })
    .from(leaveSharedGroup)
    .where(eq(leaveSharedGroup.id, id))
    .for('update');
  if (!row) return null;
  const members = await tx
    .select({ leaveTypeId: leaveSharedGroupMember.leaveTypeId })
    .from(leaveSharedGroupMember)
    .where(eq(leaveSharedGroupMember.groupId, id));
  return {
    ...row,
    essPlacement: resolveSharedGroupPlacement(row.essPlacement),
    leaveTypeIds: members.map((m) => m.leaveTypeId).sort(),
  };
}

/** What an audit row records of a group. */
const auditValues = ({ name, description, totalLimitDays, maxDaysPerApplication, essPlacement, leaveTypeIds }: CleanGroup) => ({
  name,
  description,
  totalLimitDays,
  maxDaysPerApplication,
  essPlacement,
  leaveTypeIds,
});

/**
 * How many applications count towards a group from the start of this calendar year: pending or approved, of a member type,
 * starting on or after 1 January. The statuses and the calendar year are those `enforceSharedLeaveGroupLimit` measures
 * (core/leave.ts); later years are included because that leave has been checked against the limit too. One statement.
 *
 * It counts the leave the CALLER may read. A group covers every company, so an administrator of some companies gets the
 * number for theirs (see LeaveSharedGroupOtherCompaniesError).
 */
async function groupApplicationsTx(tx: Tx, groupId: string): Promise<number> {
  const [row] = await tx
    .select({ applications: sql<number>`count(*)::int` })
    .from(leaveSharedGroupMember)
    .innerJoin(leaveRequest, eq(leaveRequest.leaveTypeId, leaveSharedGroupMember.leaveTypeId))
    .where(
      and(
        eq(leaveSharedGroupMember.groupId, groupId),
        inArray(leaveRequest.status, ['pending', 'approved']),
        gte(leaveRequest.startDate, sharedGroupCycleWindow(todayInKualaLumpur()).start),
      ),
    );
  return Number(row?.applications ?? 0);
}

/** Read-only — no events (the substrate skip rule). */
export async function listLeaveSharedGroups(ctx: SessionContext): Promise<LeaveSharedGroupRow[]> {
  return withTenant(ctx, async (tx) => {
    const groups = await tx
      .select({
        id: leaveSharedGroup.id,
        name: leaveSharedGroup.name,
        totalLimitDays: leaveSharedGroup.totalLimitDays,
        maxDaysPerApplication: leaveSharedGroup.maxDaysPerApplication,
        essPlacement: leaveSharedGroup.essPlacement,
      })
      .from(leaveSharedGroup)
      .orderBy(asc(leaveSharedGroup.name));
    if (groups.length === 0) return [];
    const members = await tx
      .select({ groupId: leaveSharedGroupMember.groupId, leaveTypeId: leaveSharedGroupMember.leaveTypeId })
      .from(leaveSharedGroupMember)
      .where(
        inArray(
          leaveSharedGroupMember.groupId,
          groups.map((g) => g.id),
        ),
      );
    const byGroup = new Map<string, string[]>();
    for (const m of members) {
      const arr = byGroup.get(m.groupId);
      if (arr) arr.push(m.leaveTypeId);
      else byGroup.set(m.groupId, [m.leaveTypeId]);
    }
    return groups.map((g) => ({
      id: g.id,
      name: g.name,
      totalLimitDays: Number(g.totalLimitDays),
      maxDaysPerApplication: g.maxDaysPerApplication == null ? null : Number(g.maxDaysPerApplication),
      essPlacement: resolveSharedGroupPlacement(g.essPlacement),
      leaveTypeIds: byGroup.get(g.id) ?? [],
    }));
  });
}

/** The list's columns that can be sorted by. */
export const SHARED_GROUP_SORTS = ['name', 'allowance', 'types', 'maximum', 'display'] as const;
export type SharedGroupSort = (typeof SHARED_GROUP_SORTS)[number];

/** One group as the list shows it. */
export type LeaveSharedGroupListRow = {
  id: string;
  name: string;
  description: string | null;
  totalLimitDays: number;
  /** null = no limit per application. */
  maxDaysPerApplication: number | null;
  essPlacement: EssPlacement;
  /** The member leave types by name. `archived` ones are kept in the group until HR removes them. */
  leaveTypes: { name: string; archived: boolean }[];
};

export type LeaveSharedGroupsPage = {
  rows: LeaveSharedGroupListRow[];
  /** Groups that match the search. */
  total: number;
  /** Position of the first row shown, from 1. 0 when nothing matches. */
  from: number;
  hasPrevious: boolean;
  hasNext: boolean;
};

// "No limit" is the largest maximum there is, so it sorts after every number.
const SORT_KEY: Record<SharedGroupSort, SQL> = {
  name: sql`lower(name)`,
  allowance: sql`total_limit_days`,
  types: sql`leave_type_count`,
  maximum: sql`coalesce(max_days_per_application, 1000000)`,
  display: sql`case ess_placement when 'primary' then 1 when 'secondary' then 2 else 3 end`,
};

/**
 * One page of the Shared Leave Groups list: searched by group name or member leave type name, sorted by a column, then by
 * name. A page is addressed by the group it follows (`after`) or precedes (`before`), so a group added or deleted meanwhile
 * never makes a row appear twice. One statement whatever the number of groups; no employee or application is read.
 */
export async function leaveSharedGroupsPage(
  ctx: SessionContext,
  p: { search?: string; sort?: SharedGroupSort; descending?: boolean; after?: string; before?: string } = {},
): Promise<LeaveSharedGroupsPage> {
  assertAdmin(ctx);
  const search = (p.search ?? '').trim();
  const order = p.descending ? sql`desc` : sql`asc`;
  const cursor = (id: string | undefined) => (id && UUID.test(id) ? id : null);
  const after = cursor(p.after);
  const before = after ? null : cursor(p.before);
  const size = SHARED_GROUPS_PAGE_SIZE;
  type Row = {
    id: string;
    name: string;
    description: string | null;
    total_limit_days: string;
    max_days_per_application: string | null;
    ess_placement: string;
    place: number;
    total: number;
    leave_types: { name: string; archived: boolean }[];
  };
  const rows = (await withTenant(ctx, (tx) =>
    tx.execute(sql`
      with matching as (
        select g.id, g.name, g.description, g.total_limit_days, g.max_days_per_application, g.ess_placement,
               (select count(*) from leave_shared_group_member m where m.group_id = g.id) as leave_type_count
          from leave_shared_group g
         where ${search}::text = ''
            or strpos(lower(g.name), lower(${search}::text)) > 0
            or exists (select 1 from leave_shared_group_member m join leave_type t on t.id = m.leave_type_id
                        where m.group_id = g.id and strpos(lower(t.name), lower(${search}::text)) > 0)
      ), placed as (
        select matching.*, row_number() over (order by ${SORT_KEY[p.sort ?? 'name']} ${order}, lower(name), id)::int as place,
               count(*) over ()::int as total
          from matching
      ), page as (
        select coalesce(max(place) filter (where id = ${after}::uuid) + 1,
                        greatest(max(place) filter (where id = ${before}::uuid) - ${size}::int, 1)) as wanted,
               (greatest(max(total), 1) - 1) / ${size}::int * ${size}::int + 1 as last_page
          from placed
      )
      select placed.id, placed.name, placed.description, placed.total_limit_days, placed.max_days_per_application,
             placed.ess_placement, placed.place, placed.total,
             (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'archived', t.archived_at is not null)
                                        order by lower(t.name), t.id), '[]'::jsonb)
                from leave_shared_group_member m join leave_type t on t.id = m.leave_type_id
               where m.group_id = placed.id) as leave_types
        from placed, page
       where placed.place >= least(page.wanted, page.last_page)
         and placed.place < least(page.wanted, page.last_page) + ${size}::int
       order by placed.place`),
  )) as unknown as Row[];
  const from = rows[0]?.place ?? 0;
  const total = rows[0]?.total ?? 0;
  return {
    rows: rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      totalLimitDays: Number(r.total_limit_days),
      maxDaysPerApplication: r.max_days_per_application == null ? null : Number(r.max_days_per_application),
      essPlacement: resolveSharedGroupPlacement(r.ess_placement),
      leaveTypes: r.leave_types,
    })),
    total,
    from,
    hasPrevious: from > 1,
    hasNext: rows.length > 0 && from + rows.length - 1 < total,
  };
}

/** A group's name, for the message after it was saved. null for an id that is not one of the tenant's. */
export async function leaveSharedGroupName(ctx: SessionContext, id: string): Promise<string | null> {
  assertAdmin(ctx);
  if (!UUID.test(id)) return null;
  const [row] = await withTenant(ctx, (tx) =>
    tx.select({ name: leaveSharedGroup.name }).from(leaveSharedGroup).where(eq(leaveSharedGroup.id, id)).limit(1),
  );
  return row?.name ?? null;
}

/** A leave type as the Create / Edit page's checklist offers it. */
export type SharedGroupTypeOption = {
  id: string;
  name: string;
  /** Only ever true of the edited group's own member: an archived type cannot be added to a group. */
  archived: boolean;
  /** The other group that already holds it, by name. null = can be chosen. */
  heldBy: string | null;
};

export type LeaveSharedGroupFormData = {
  /** null on Create. */
  group: (LeaveSharedGroupRow & { description: string | null }) | null;
  leaveTypes: SharedGroupTypeOption[];
  /** Pending or approved applications, this year or later, that count towards the group now (groupApplicationsTx). */
  applications: number;
};

/**
 * What the Create page (`id` null) or the Edit page opens with, or null when the group is not one of the tenant's. Three
 * statements at most, whatever the number of leave types, employees or groups. The checklist holds every active leave type
 * and the group's own members, archived ones included, each with the group that already holds it.
 */
export async function leaveSharedGroupForm(ctx: SessionContext, id: string | null): Promise<LeaveSharedGroupFormData | null> {
  assertAdmin(ctx);
  if (id !== null && !UUID.test(id)) return null;
  return withTenant(ctx, async (tx) => {
    let group: typeof leaveSharedGroup.$inferSelect | null = null;
    if (id !== null) {
      [group = null] = await tx.select().from(leaveSharedGroup).where(eq(leaveSharedGroup.id, id)).limit(1);
      if (!group) return null;
    }
    const types = await tx
      .select({
        id: leaveType.id,
        name: leaveType.name,
        archivedAt: leaveType.archivedAt,
        groupId: leaveSharedGroupMember.groupId,
        groupName: leaveSharedGroup.name,
      })
      .from(leaveType)
      .leftJoin(leaveSharedGroupMember, eq(leaveSharedGroupMember.leaveTypeId, leaveType.id))
      .leftJoin(leaveSharedGroup, eq(leaveSharedGroup.id, leaveSharedGroupMember.groupId))
      .where(id === null ? isNull(leaveType.archivedAt) : or(isNull(leaveType.archivedAt), eq(leaveSharedGroupMember.groupId, id)))
      .orderBy(asc(sql`lower(${leaveType.name})`), asc(leaveType.id));
    return {
      group: group && {
        id: group.id,
        name: group.name,
        description: group.description,
        totalLimitDays: Number(group.totalLimitDays),
        maxDaysPerApplication: group.maxDaysPerApplication == null ? null : Number(group.maxDaysPerApplication),
        essPlacement: resolveSharedGroupPlacement(group.essPlacement),
        leaveTypeIds: types.filter((t) => t.groupId === group.id).map((t) => t.id),
      },
      leaveTypes: types.map((t) => ({
        id: t.id,
        name: t.name,
        archived: t.archivedAt !== null,
        heldBy: t.groupId !== null && t.groupId !== id ? t.groupName : null,
      })),
      applications: id === null ? 0 : await groupApplicationsTx(tx, id),
    };
  });
}

/** Create a group. Returns its id. Refuses with the typed errors above; nothing is written then. */
export async function createLeaveSharedGroup(ctx: SessionContext, p: LeaveSharedGroupInput): Promise<{ id: string }> {
  assertAdmin(ctx);
  const next = cleanGroup(p);
  return withTenant(ctx, async (tx) => {
    await assertNameFree(tx, next.name, null);
    await assertTypesAvailable(tx, next.leaveTypeIds, null);
    const { leaveTypeIds, ...columns } = next;
    const [row] = await tx
      .insert(leaveSharedGroup)
      .values({ tenantId: ctx.tenantId, ...columns })
      .returning({ id: leaveSharedGroup.id })
      .catch((e) => {
        if (isUniqueViolation(e)) throw new LeaveSharedGroupNameTakenError(next.name);
        throw e;
      });
    await addMembers(tx, ctx.tenantId, row.id, leaveTypeIds);
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-shared-group',
      aggregateId: row.id,
      eventType: 'leave-shared-group.created',
      actor: actorOf(ctx),
      payload: auditValues(next),
    });
    return row;
  });
}

/**
 * Save a group as the form has it. ABSOLUTE, not a patch: a blank maximum clears the cap, a blank description clears it,
 * and the leave types are the whole set, so any form posting this carries every field. The group keeps its id, and a member
 * that stays keeps its row. Saving a group nothing was changed on writes nothing and records nothing.
 *
 * It never touches leave: approved applications stay as they are, and a pending one is checked against the group's limits
 * when it is approved (enforceSharedLeaveGroupLimit, core/leave.ts), as before.
 */
export async function updateLeaveSharedGroup(ctx: SessionContext, p: LeaveSharedGroupInput & { id: string }): Promise<void> {
  assertAdmin(ctx);
  const next = cleanGroup(p);
  return withTenant(ctx, async (tx) => {
    const current = await lockGroup(tx, p.id);
    if (!current) throw new LeaveSharedGroupNotFoundError();
    const before = auditValues(current);
    const after = auditValues(next);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    await assertNameFree(tx, next.name, current);
    await assertTypesAvailable(tx, next.leaveTypeIds, current.id);
    const { leaveTypeIds, ...columns } = next;
    await tx
      .update(leaveSharedGroup)
      .set(columns)
      .where(eq(leaveSharedGroup.id, current.id))
      .catch((e) => {
        if (isUniqueViolation(e)) throw new LeaveSharedGroupNameTakenError(next.name);
        throw e;
      });
    const removed = current.leaveTypeIds.filter((id) => !leaveTypeIds.includes(id));
    if (removed.length > 0) {
      await tx
        .delete(leaveSharedGroupMember)
        .where(and(eq(leaveSharedGroupMember.groupId, current.id), inArray(leaveSharedGroupMember.leaveTypeId, removed)));
    }
    await addMembers(tx, ctx.tenantId, current.id, leaveTypeIds.filter((id) => !current.leaveTypeIds.includes(id)));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-shared-group',
      aggregateId: current.id,
      eventType: 'leave-shared-group.updated',
      actor: actorOf(ctx),
      payload: { name: next.name, before, after },
    });
  });
}

/**
 * Delete a group. Refused while leave of this year or later counts towards it (LeaveSharedGroupInUseError, with the number),
 * because its limit would end for leave already checked against it. The count and the delete are one transaction with the
 * group's row locked. The leave types, their settings and every application stay; the members go with the group (foreign key).
 *
 * An application submitted at the same moment may still land: it is then under no group, as before 0fad018e.
 */
export async function deleteLeaveSharedGroup(ctx: SessionContext, p: { id: string }): Promise<{ name: string }> {
  assertAdmin(ctx);
  return withTenant(ctx, async (tx) => {
    const current = await lockGroup(tx, p.id);
    if (!current) throw new LeaveSharedGroupNotFoundError();
    const applications = await groupApplicationsTx(tx, current.id);
    if (applications > 0) throw new LeaveSharedGroupInUseError(current.name, applications);
    if (!(await administersEveryCompany(tx))) throw new LeaveSharedGroupOtherCompaniesError(current.name);
    await tx.delete(leaveSharedGroup).where(eq(leaveSharedGroup.id, current.id));
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'leave-shared-group',
      aggregateId: current.id,
      eventType: 'leave-shared-group.deleted',
      actor: actorOf(ctx),
      payload: { name: current.name, before: auditValues(current), after: null },
    });
    return { name: current.name };
  });
}

// ── THE DISPLAY READ (feedback 46afcc48) ─────────────────────────────────────────────────────────────
//
// Until now a shared group was ENFORCEMENT ONLY: it refused applications past its ceiling and appeared on
// no employee screen. The reporter asked to see the pot itself — "Special Leave" as ONE balance — with its
// six member types still shown or hidden individually, and hiding them changing nothing about the pot.
//
// THIS FUNCTION LIVES IN THIS FILE ON PURPOSE. `test/shared-leave-group-single-mechanism.test.ts` pins
// that exactly two core modules touch `leaveSharedGroupMember`: this one, which CONFIGURES, and
// core/leave.ts, which ENFORCES. Putting a third reader in core/read.ts would have failed that guard, and
// the guard is right: the fewer modules that can read the group, the fewer can start disagreeing about it.

/** One shared group as the employee's Leave tab draws it. */
export type SharedLeaveGroupBalance = {
  id: string;
  name: string;
  /** Where to draw it. 'hidden' groups are never returned — the caller cannot forget to filter. */
  placement: Exclude<EssPlacement, 'hidden'>;
  /** The configured shared ceiling. Shown as context ("of 10.00"), never as the available figure. */
  totalLimitDays: number;
  /** null = no per-application cap. */
  maxDaysPerApplication: number | null;
  /** WHAT IS GENUINELY LEFT — see `sharedGroupAvailableDays`. NOT `totalLimitDays`. */
  available: number;
  /** Pending + approved days already committed across every member type this cycle. */
  usedDays: number;
  /** EVERY member type's name in the viewer's locale, name-ordered — including the ones HR has hidden.
   *  The pot is what it is; naming only the visible half would describe a different pot. */
  memberNames: string[];
  /**
   * 76dbcaa1 — the SAME members, with their ids, so a caller can name the pool a reason belongs to.
   *
   * ⚠️ r355 (8d3a7bff) — THE CALLER CHANGED AND THE FIELD DID NOT. This said "so a caller can offer one
   * Apply action per reason", which was /leave/shared/[groupId]'s per-reason Apply buttons; that page is
   * deleted. The surviving reader is app/leave/page.tsx, which builds `groupNameByTypeId` from exactly this
   * list to put the pool's members under one <optgroup> in the Request Leave picker. Same ids, same reason
   * for carrying them (one pass, so the picker and the card cannot disagree about who is in the pool).
   *
   * Identical set and identical order to `memberNames` (both are built from one list in one pass), and
   * hidden members are in it for the reason above: the employee may still APPLY for a member type whose
   * balance card HR has hidden — hiding a card is a presentation choice, never an entitlement one, and
   * a reason list that silently dropped half the pot would be describing a different pot again.
   *
   * `memberNames` is deliberately kept: 46afcc48's card renders a comma-joined sentence and has no use
   * for ids, and removing it would push that join into every caller.
   */
  members: { id: string; name: string }[];
};

/**
 * The shared-group balances for ONE employment, ready to render.
 *
 * ⚠️ MEMBER VISIBILITY IS NOT AN INPUT TO ANY FIGURE HERE, and that is the reporter's central requirement.
 * `leaveBalances` is called with `includeHidden: true` so the member sum covers every member type whether
 * or not HR has hidden it from the employee's screens. Summing the filtered list instead would make this
 * number shrink when a type is hidden while `enforceSharedLeaveGroupLimit` — which has never consulted
 * visibility — kept allowing the same applications. A displayed figure that disagrees with the engine's
 * verdict is the exact failure this whole area is built to avoid. No hidden type's own name or balance is
 * disclosed: they are summed into one figure and `memberNames` is the group's membership, which the
 * employee is being told about by definition.
 *
 * ⚠️ AND IT CHANGES NOTHING ABOUT ENFORCEMENT. This is a read. The ceiling, the per-application cap and
 * both refusals live in core/leave.ts and are untouched by 46afcc48.
 *
 * COST: two small queries, and the balance read only when a non-hidden group actually exists — so every
 * tenant with no groups (and every tenant whose groups are still Hidden, which is all of them on the day
 * this ships) pays two indexed lookups and nothing else. 8c6b510b — that balance read takes the employee's leave rows
 * from the one statement every figure of My Leave shares (core/own-leave-inputs.ts), so on that page it sends none.
 */
export async function sharedLeaveGroupBalances(
  ctx: SessionContext,
  employmentId: string,
  opts: {
    locale?: string;
    /** Point-in-time cut passed through to `leaveBalances` for the member sum, and the date whose CALENDAR
     *  YEAR is the group's cycle. Omit for today. */
    asOf?: string;
  } = {},
): Promise<SharedLeaveGroupBalance[]> {
  const onDate = opts.asOf ?? todayInKualaLumpur();
  const { start: windowStart, end: windowEnd } = sharedGroupCycleWindow(onDate);

  // Step 1 — the groups that are actually drawn, with their members and this employee's usage. All of it
  // in one withTenant so the three reads see one snapshot.
  const shown = await withTenant(ctx, async (tx) => {
    const groups = await tx
      .select({
        id: leaveSharedGroup.id,
        name: leaveSharedGroup.name,
        totalLimitDays: leaveSharedGroup.totalLimitDays,
        maxDaysPerApplication: leaveSharedGroup.maxDaysPerApplication,
        essPlacement: leaveSharedGroup.essPlacement,
      })
      .from(leaveSharedGroup)
      .orderBy(asc(leaveSharedGroup.name));
    const visible = groups.filter((g) => resolveSharedGroupPlacement(g.essPlacement) !== 'hidden');
    if (visible.length === 0) return null;
    const groupIds = visible.map((g) => g.id);

    // Members, with the name columns the tab prints. `leaveType.i18n` is resolved through the SAME
    // `pickName` every other leave surface uses — see its export note in core/read.ts.
    const members = await tx
      .select({
        groupId: leaveSharedGroupMember.groupId,
        leaveTypeId: leaveSharedGroupMember.leaveTypeId,
        name: leaveType.name,
        i18n: leaveType.i18n,
      })
      .from(leaveSharedGroupMember)
      .innerJoin(leaveType, eq(leaveType.id, leaveSharedGroupMember.leaveTypeId))
      .where(inArray(leaveSharedGroupMember.groupId, groupIds))
      .orderBy(asc(leaveType.name));

    // Usage per group — the SAME measure `enforceSharedLeaveGroupLimit` takes: pending + approved days
    // across every member type whose request STARTS inside the cycle. Deliberately NOT cut at `asOf`:
    // the guard counts the whole cycle, and a figure cut differently would announce room the guard then
    // refuses to give.
    const usage = await tx
      .select({
        groupId: leaveSharedGroupMember.groupId,
        used: sql<string>`coalesce(sum(${leaveRequest.days}), 0)`,
      })
      .from(leaveSharedGroupMember)
      .innerJoin(leaveRequest, eq(leaveRequest.leaveTypeId, leaveSharedGroupMember.leaveTypeId))
      .where(
        and(
          inArray(leaveSharedGroupMember.groupId, groupIds),
          eq(leaveRequest.employmentId, employmentId),
          inArray(leaveRequest.status, ['pending', 'approved']),
          gte(leaveRequest.startDate, windowStart),
          lte(leaveRequest.startDate, windowEnd),
        ),
      )
      .groupBy(leaveSharedGroupMember.groupId);

    return { visible, members, usage };
  });
  if (!shown) return [];

  // Step 2 — the member types' own Available figures, UNFILTERED by visibility. See the warning above.
  // ec991c2a — `includeArchived` here for the SAME reason as `includeHidden`, and it is the one
  // SELF-SERVICE caller that opts out of that gate. This sum displays no leave-type name: it produces ONE
  // pooled figure for a shared group. The group guard (`enforceSharedLeaveGroupLimit`) has never consulted
  // `archived_at` — no more than it consults `visible_to_employee` — so summing the FILTERED list would put
  // a number on screen that disagrees with the verdict the engine gives, which is the one thing that must
  // not happen. No archived type's own name or per-type figure reaches the employee through this path.
  // d272834b — `includeIneligible` for the THIRD time and the same argument: this sum must not depend on
  // which cards happen to be drawn. `enforceSharedLeaveGroupLimit` has never consulted eligibility any
  // more than it consults `visible_to_employee` or `archived_at`, so summing the FILTERED list would put
  // a number on screen that disagrees with the verdict the engine gives. No ineligible type's own name or
  // per-type figure reaches the employee through this path.
  const balances = await withTenant(ctx, async (tx) => leaveBalancesTx(tx, ctx, employmentId, opts.locale, {
    includeHidden: true,
    includeArchived: true,
    includeIneligible: true,
    ...(opts.asOf ? { asOf: opts.asOf } : {}),
  }, stagedHomeReads() ? undefined : await sharedOwnLeaveInputsTx(tx, employmentId, todayInKualaLumpur())), { readOnlySnapshot: true });
  const availableByType = new Map(balances.map((b) => [b.leaveTypeId, b.available]));
  const usedByGroup = new Map(shown.usage.map((u) => [u.groupId, Number(u.used ?? 0)]));

  const out: SharedLeaveGroupBalance[] = [];
  for (const g of shown.visible) {
    const placement = resolveSharedGroupPlacement(g.essPlacement);
    if (placement === 'hidden') continue; // unreachable (filtered above); kept so the type narrows honestly
    const mine = shown.members.filter((m) => m.groupId === g.id);
    // A member type the employee has no ledger row, no request and no eligibility for contributes 0 —
    // absent from `leaveBalances` is "nothing available from this type", not "unknown".
    const memberAvailableSum = mine.reduce((sum, m) => sum + (availableByType.get(m.leaveTypeId) ?? 0), 0);
    const totalLimitDays = Number(g.totalLimitDays);
    const usedDays = usedByGroup.get(g.id) ?? 0;
    out.push({
      id: g.id,
      name: g.name,
      placement,
      totalLimitDays,
      maxDaysPerApplication: g.maxDaysPerApplication == null ? null : Number(g.maxDaysPerApplication),
      available: sharedGroupAvailableDays({ totalLimitDays, usedDays, memberAvailableSum }),
      usedDays,
      memberNames: mine.map((m) => pickName(m.name, m.i18n as Record<string, { name: string }> | null, opts.locale)),
      // 76dbcaa1 — one pass, so the two can never describe different memberships.
      members: mine.map((m) => ({
        id: m.leaveTypeId,
        name: pickName(m.name, m.i18n as Record<string, { name: string }> | null, opts.locale),
      })),
    });
  }
  return out;
}
