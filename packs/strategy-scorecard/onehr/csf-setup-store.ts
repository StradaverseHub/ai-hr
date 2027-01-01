// OneHR CSF port: setting a year up. The year row, a unit's set-up dates, its coordinators and the given CSF roles.
// Source: OneHR, onehr_csf.csf_role_set, onehr_csf_plan_edit.set_setup_open/close, onehr_csf_coord.admin_add_coordinators, admin_csf_calendar_setup.
// Migration 20030 holds every rule: each writer answers with what it does, and writes only when told to, so the confirm box and the write agree.
import { sql } from "drizzle-orm";
import { withTenant, type SessionContext } from "../../../db/client";
import type { RoleResult } from "../../performance/onehr/role-admin-service";
import { write } from "./csf-signing-store";

export interface SetupPerson { id: number; code: string; name: string }
export interface SetupView {
  year: { made: boolean } | null;
  dates: { id: string; name: string; open: string; close: string }[] | null;
  opens: boolean; // the open date is the super admin's alone
  units: { id: string; name: string; people: SetupPerson[] }[] | null;
  names: boolean; // may add and take off coordinators
  roles: { role: "coord" | "owner"; code: string; name: string }[] | null;
}

export type SetupChange =
  | { kind: "year"; fy: number }
  | { kind: "date"; fy: number; unit: string; which: "open" | "close"; day: string; seen: string }
  | { kind: "coordinator"; op: "add" | "remove"; unit: string; code: string; seen: number[] }
  | { kind: "role"; op: "add" | "remove"; role: "coord" | "owner"; code: string };

export const loadSetupPage = (session: SessionContext, fy: number): Promise<SetupView | null> =>
  withTenant(session, async (tx) => [...await tx.execute<{ v: SetupView | null }>(sql`SELECT app.onehr_csf_setup_view(${fy}::integer) AS v`)][0]?.v ?? null);

function statement(c: SetupChange, doIt: boolean) {
  if (c.kind === "year") return sql`SELECT app.onehr_csf_year_set(${c.fy}::integer, ${doIt}) AS said`;
  if (c.kind === "date") return sql`SELECT app.onehr_csf_setup_date_set(${c.unit}::uuid, ${c.fy}::integer, ${c.which}, ${c.day}, ${c.seen}, ${doIt}) AS said`;
  if (c.kind === "coordinator") {
    const seen = sql`ARRAY[${sql.join(c.seen.map((id) => sql`${id}`), sql`, `)}]::integer[]`;
    return sql`SELECT app.onehr_csf_coordinator_set(${c.op}, ${c.unit}::uuid, ${c.code}, ${seen}, ${doIt}) AS said`;
  }
  return sql`SELECT app.onehr_csf_given_role_set(${c.op}, ${c.role}, ${c.code}, ${doIt}) AS said`;
}

/** What the change does, or why it is refused (doIt false saves nothing). */
export const csfSetupChange = (session: SessionContext, change: SetupChange, doIt: boolean): Promise<RoleResult> =>
  write(session, async (tx) => [...await tx.execute<{ said: string }>(statement(change, doIt))][0]!.said, ["42501", "22023"]);
