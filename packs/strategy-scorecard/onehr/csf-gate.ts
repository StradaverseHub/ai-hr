// OneHR CSF port: the one reader that answers csfRouteGate (csf-coord-routes.ts) for the signed-in person. Every CSF page, action and file route asks it
// with live's own path, so live's off switches hold: CSF off, or signing only (the signing process and the admin's plan and signing pages).
// The settings are rows of onehr_ye_app_setting, off when missing: onehr_csf, onehr_csf_full (every CSF page), onehr_csf_planedit (plan edit).
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext } from "../../../db/client";
import { CSF_EDIT_ITEMS } from "./csf-access";
import { csfRouteGate } from "./csf-coord-routes";

export interface CsfState {
  on: boolean; full: boolean; planEdit: boolean; super: boolean; admin: boolean;
  /** holds a CSF role, given or from a seat, or signs in a group */
  door: boolean;
  /** door, a line of their own, or an admin holding a CSF item */
  standing: boolean;
  viewOnly: boolean;
  items: ReadonlySet<string>;
}

export async function readCsfState(session: SessionContext): Promise<CsfState> {
  return withTenant(session, async (tx) => {
    const row = [...await tx.execute<{ on: boolean; full: boolean; edit: boolean; super: boolean; scope: string | null; items: string[] | null; door: boolean; mine: boolean }>(sql`
      SELECT app.onehr_csf_flag('onehr_csf') AS "on", app.onehr_csf_flag('onehr_csf_full') AS "full", app.onehr_csf_flag('onehr_csf_planedit') AS "edit",
        coalesce(app.onehr_ye_super(), false) AS "super", a.r ->> 'scopeKind' AS scope, CASE WHEN a.r IS NOT NULL THEN a.r -> 'items' END AS items,
        coalesce(app.onehr_csf_door(), false) OR cardinality(app.onehr_csf_sign_groups() || app.onehr_csf_branch_groups()) > 0 AS door,
        cardinality(app.onehr_csf_my_plans()) > 0 AS mine
      FROM (SELECT nullif(app.onehr_my_access() -> 'adminRole', 'null'::jsonb) AS r) a`)][0]!;
    const admin = row.super || row.scope !== null;
    const items = new Set(row.items ?? []);
    const viewOnly = !row.super && (row.scope === "group" || row.scope === "units") && !CSF_EDIT_ITEMS.some((i) => items.has(i));
    return {
      on: row.on, full: row.full, planEdit: row.edit, super: row.super, admin, door: row.door, viewOnly, items,
      standing: row.door || row.mine || row.super || [...items].some((i) => i.startsWith("csf.")),
    };
  });
}

/** Whether the path is there at all for this person; false is live's 404. */
export const csfOpenFor = (state: CsfState, path: string, method: "GET" | "POST" = "GET"): boolean => csfRouteGate({
  path, method, signedIn: true, admin: state.admin, flags: { csfOn: state.on, csfFullOn: state.full },
  csfDoor: () => state.door, hasCsfDoor: () => state.standing, viewOnlyAdmin: () => state.viewOnly,
}) === null;

export const csfPathOpen = async (session: SessionContext, path: string, method: "GET" | "POST" = "GET"): Promise<boolean> =>
  csfOpenFor(await readCsfState(session), path, method);
