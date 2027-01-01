// OneHR CSF port, slice C1b: the CSF ability table, in the shape of packs/performance/onehr/core-permissions.ts.
// Standing rule: every grant mirrors one OneHR rule, cited on its row.
// Source: OneHR @ rev-a. Rules the tests hold:
//  - Only the super admin writes the super-only items (ADMIN_ACCESS_MAP "super"); a BG or BU admin is view only.
//  - The Board (Group committee copy list) and the Approver's read get nothing to write: read scopes only.
//  - The CSF admin role is ticked with CSF_ADMIN_ITEMS only; csf.amend and csf.docs are in no preset and not in that role.
//  - plan edit is a fixed table (plan_edit_can), never a stored tick; see csf-owner-lock.ts.
export const CSF_ADMIN_ITEMS = ["csf.read", "csf.plan", "csf.freeze", "csf.chase", "csf.group", "csf.plan_kpi", "csf.plan_ap", "csf.unit_links", "csf.checkin_audit"] as const;
/** the platform ADMIN_ITEMS rows for CSF: item -> read or edit. All 11 are in no preset (ADMIN_ITEMS_EXPLICIT); hidden while csf_on() is false. */
export const CSF_ADMIN_ITEM_KIND = {
  "csf.read": "read", "csf.plan": "edit", "csf.freeze": "edit", "csf.chase": "edit", "csf.group": "edit", "csf.amend": "edit",
  "csf.plan_kpi": "edit", "csf.plan_ap": "edit", "csf.unit_links": "edit", "csf.checkin_audit": "read", "csf.docs": "read",
} as const;
export type CsfAdminItem = keyof typeof CSF_ADMIN_ITEM_KIND;
/** the platform ADMIN_ACCESS_MAP: the item each CSF write route needs; "super" = super admin only. */
export const CSF_ADMIN_ACCESS_MAP: Readonly<Record<string, CsfAdminItem | "super">> = Object.freeze({
  ...Object.fromEntries(["plan_new", "plan_save", "import_upload", "import_step", "plan_reopen_setup", "plan_setup_close", "calendar_setup", "calendar_move", "commit_window", "commit_budget", "commit_budget_figures", "coordinator_add", "coordinator_remove", "copy_add", "copy_remove", "unit_add", "unit_rename", "unit_merge", "unit_retire", "unit_restore"].map((r) => [r, "csf.plan"])),
  plan_amend: "csf.amend", plan_correct: "csf.amend",
  plan_sign: "csf.freeze", plan_unsign: "csf.freeze", plan_freeze: "csf.freeze", plan_rebaseline: "csf.freeze",
  calendar_open: "csf.chase", group_save: "csf.group", baseline_check: "csf.group", link_add: "csf.unit_links", link_remove: "csf.unit_links",
  ...Object.fromEntries(["plan_setup_open", "calendar_window", "calendar_pending_email", "plan_restore", "plan_archived", "doc_edit", "doc_edit_plan", "doc_edit_budget", "comment_addressed", "quick_check", "quick_apply", "quick_undo", "commit_reopen", "owner_confirm", "commit_reset"].map((r) => [r, "super"])),
});

export const CSF_ROLES = ["super_admin", "csf_admin", "bg_admin", "bu_admin", "coordinator", "owner", "bu_ceo", "bg_ceo", "exec_chairman", "group_exco"] as const;
export type CsfRole = (typeof CSF_ROLES)[number];
export const CSF_ROLE_SOURCE: Readonly<Record<CsfRole, "admin" | "given" | "seat" | "copy_list">> = {
  super_admin: "admin", csf_admin: "admin", bg_admin: "admin", bu_admin: "admin",
  coordinator: "given", owner: "given", bu_ceo: "seat", bg_ceo: "seat", exec_chairman: "seat", group_exco: "copy_list",
};

export type CsfAbility =
  | "csf.read" | "csf.plan.write" | "csf.freeze.write" | "csf.chase.write" | "csf.group.write" | "csf.amend.write" | "csf.plan_kpi.write" | "csf.plan_ap.write"
  | "csf.unit_links.write" | "csf.checkin_audit.read" | "csf.docs.read" | "csf.super_only.write"
  | "csf.month.fill" | "csf.month.approve" | "csf.month.signoff" | "csf.commit.sign_branch" | "csf.commit.sign_bu" | "csf.commit.sign_bg" | "csf.commit.sign_chair"
  | "csf.plan.edit_setup" | "csf.plan.edit_checkin" | "csf.checkin.own";

/** health_all: the CSF health views of every unit, read only (CsfScope.chairRead / reads_health); sees_unit and works_unit stay false. */
export type CsfAbilityScope = "everything" | "unit" | "business_group" | "all_groups" | "health_all" | "own_lines" | "board";

/** write = changes data; view = read only. `onehr` names the OneHR rule. */
export const CSF_ABILITIES: Readonly<Record<CsfAbility, { write: boolean; view: boolean; onehr: string }>> = {
  "csf.read": { write: false, view: true, onehr: "csf.read admin item; csf_scope everything for csf_admin" },
  "csf.plan.write": { write: true, view: false, onehr: "ADMIN_ACCESS_MAP csf.plan (plan_new .. unit_restore)" },
  "csf.freeze.write": { write: true, view: false, onehr: "ADMIN_ACCESS_MAP csf.freeze (plan_sign / unsign / freeze / rebaseline)" },
  "csf.chase.write": { write: true, view: false, onehr: "ADMIN_ACCESS_MAP csf.chase (calendar_open)" },
  "csf.group.write": { write: true, view: false, onehr: "ADMIN_ACCESS_MAP csf.group (group_save, baseline_check)" },
  "csf.amend.write": { write: true, view: false, onehr: "ADMIN_ACCESS_MAP csf.amend (plan_amend, plan_correct); in no role" },
  "csf.plan_kpi.write": { write: true, view: false, onehr: "ADMIN_ITEMS csf.plan_kpi; plan_edit_can kpi_* / csf_fields" },
  "csf.plan_ap.write": { write: true, view: false, onehr: "ADMIN_ITEMS csf.plan_ap; plan_edit_can ap_*" },
  "csf.unit_links.write": { write: true, view: false, onehr: "ADMIN_ACCESS_MAP csf.unit_links (link_add, link_remove)" },
  "csf.checkin_audit.read": { write: false, view: true, onehr: "ADMIN_ITEMS csf.checkin_audit (read)" },
  "csf.docs.read": { write: false, view: true, onehr: "ADMIN_ITEMS csf.docs (read); in no role" },
  "csf.super_only.write": { write: true, view: false, onehr: "ADMIN_ACCESS_MAP 'super' routes (plan_setup_open, doc_edit, quick_apply, commit_reopen, owner_confirm, commit_reset ...)" },
  "csf.month.fill": { write: true, view: false, onehr: "CSF_ROLE_PURPOSE coord: fills and sends their unit's month" },
  "csf.month.approve": { write: true, view: false, onehr: "CSF_LEADER_ABILITIES csf.approve (BU)" },
  "csf.month.signoff": { write: true, view: false, onehr: "CSF_LEADER_ABILITIES csf.signoff (BG)" },
  "csf.commit.sign_branch": { write: true, view: false, onehr: "CSF_ROLE_BANDS Yearly commitment: csf.commit_bm (owner, branch manager)" },
  "csf.commit.sign_bu": { write: true, view: false, onehr: "CSF_LEADER_ABILITIES csf.commit_bu (BU)" },
  "csf.commit.sign_bg": { write: true, view: false, onehr: "CSF_LEADER_ABILITIES csf.commit_bg (BG)" },
  "csf.commit.sign_chair": { write: true, view: false, onehr: "CHAIR_CSF_LEADER_ABILITIES ec.commit_sign (SCORECARD_CHAIR and SCORECARD_ON)" },
  "csf.plan.edit_setup": { write: true, view: false, onehr: "plan_edit_can: coordinator any line, owner own KPI, in set-up" },
  "csf.plan.edit_checkin": { write: true, view: false, onehr: "plan_edit_can: coordinator only, after set-up (owner locked)" },
  "csf.checkin.own": { write: true, view: false, onehr: "CSF_ROLE_PURPOSE owner: checks in on own KPIs and action plans" },
};

/** Fixed rule: among admins only the super admin holds these writes. */
export const SUPER_ONLY_ABILITIES: readonly CsfAbility[] = ["csf.super_only.write", "csf.amend.write"];

const ALL_ADMIN_WRITES: ReadonlyArray<readonly [CsfAbility, CsfAbilityScope]> = [
  ["csf.read", "everything"], ["csf.plan.write", "everything"], ["csf.freeze.write", "everything"], ["csf.chase.write", "everything"], ["csf.group.write", "everything"],
  ["csf.plan_kpi.write", "everything"], ["csf.plan_ap.write", "everything"], ["csf.unit_links.write", "everything"], ["csf.checkin_audit.read", "everything"],
];

export const CSF_PERMISSIONS: Readonly<Record<CsfRole, ReadonlyArray<readonly [CsfAbility, CsfAbilityScope]>>> = {
  // csf_scope: super admin -> everything; every admin route unclassified or "super" is theirs alone (_admin_acts / ADMIN_ACCESS_MAP).
  super_admin: [...ALL_ADMIN_WRITES, ["csf.amend.write", "everything"], ["csf.docs.read", "everything"], ["csf.super_only.write", "everything"], ["csf.plan.edit_setup", "everything"], ["csf.plan.edit_checkin", "everything"]],
  // Built-in 'csf' admin role (admin_roles.builtin) ticked with CSF_ADMIN_ITEMS only; plan_edit_can's sup test needs is_super, so item edits stay fields-only on csf_admin.
  csf_admin: [...ALL_ADMIN_WRITES],
  // BG and BU admins are view only: csf_scope gives any admin without csf.read an empty scope.
  bg_admin: [],
  bu_admin: [],
  // csf_scope coord units; CSF_ROLE_PURPOSE; plan_edit_can _is_coordinator.
  coordinator: [["csf.month.fill", "unit"], ["csf.plan.edit_setup", "unit"], ["csf.plan.edit_checkin", "unit"]],
  // csf_scope owned/fills/actions/indicators; plan_edit_can _owns (set-up only).
  owner: [["csf.checkin.own", "own_lines"], ["csf.plan.edit_setup", "own_lines"], ["csf.commit.sign_branch", "own_lines"]],
  // CSF_LEADER_ABILITIES csf.approve / csf.plan_edit / csf.commit_bu (BU); LEADER_ABILITY_ROLE bu.
  bu_ceo: [["csf.read", "unit"], ["csf.month.approve", "unit"], ["csf.commit.sign_bu", "unit"]],
  // CSF_LEADER_ABILITIES csf.signoff / csf.commit_bg (BG).
  bg_ceo: [["csf.read", "business_group"], ["csf.month.signoff", "business_group"], ["csf.commit.sign_bg", "business_group"]],
  // CHAIR_CSF_LEADER_ABILITIES ec.commit_sign; chair_read (csf_scope): the health views of every unit, read only.
  exec_chairman: [["csf.read", "health_all"], ["csf.commit.sign_chair", "all_groups"]],
  // _exco_reads_board: the copy list reads the Board, released only (readsAsExco); never a write.
  group_exco: [["csf.read", "board"]],
};

export function scopesFor(roles: Iterable<CsfRole>, ability: CsfAbility): CsfAbilityScope[] {
  const out = new Set<CsfAbilityScope>();
  for (const r of roles) for (const [a, s] of CSF_PERMISSIONS[r]) if (a === ability) out.add(s);
  return [...out];
}
export function can(roles: Iterable<CsfRole>, ability: CsfAbility): boolean { return scopesFor(roles, ability).length > 0; }
