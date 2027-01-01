// OneHR CSF port, u15: a role shown as a KPI's owner while nobody is named. Source: OneHR @ rev-e, source_module (kpi_owner_role).
import { pyStrip } from "./csf-pytext";

/** kpi_owner_role: csf_kpis.owner_role_text, read ONLY while no person owns the KPI ("" otherwise). It names nobody: no sign-in, no email, no commitment. */
export function kpiOwnerRole(k: { readonly [key: string]: unknown } | null): string {
  if (k === null || (k.owner_user_id ?? null) !== null) return "";
  const role = k.owner_role_text;
  return typeof role === "string" ? pyStrip(role) : "";
}
