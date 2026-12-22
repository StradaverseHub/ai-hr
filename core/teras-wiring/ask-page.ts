/** AI-native P2-7, Ask on every page (web) — which floating-chat turns run on the five fixed tools.
 *
 * Owner decision D1 (22 December 2026, "Build as recommended (Recommended)"): staging only, off by default, per company.
 * The switch is an operator server setting, AIHR_ASK_EVERY_PAGE_COMPANIES: the ids of the companies switched on, comma
 * separated. Unset, empty or not a list of company ids is off for every company, and a malformed entry turns the whole
 * setting off rather than guessing. It is set only on the staging installation. A setting and not a table row because
 * every AI switch held in the database (the AI Centre feature ids, the worker controls, the tenant settings) is a closed
 * list that only a migration extends, and the owner's brief admits a migration only when it cannot be avoided. Like the
 * AI_OPERATOR_ZDR_ATTESTED_PROVIDER setting (lib/ai/registry.ts), it narrows nothing and grants nothing: it only chooses
 * which of two chat paths a company's floating chat takes, and the tenant's conversation switch (./switch.ts) still
 * decides whether the harness runs at all.
 *
 * A turn takes the fixed tools only when all of these hold: it came from the floating chat (the page's menu area, or
 * null, was posted), the company is switched on, and the provider-data contract ask_page_turn_v1 is approved
 * (lib/ai/ask-page-policy.ts). Switched on but not approved, the turn takes the old path and its reply says plainly that
 * Ask on every page is not available yet ('unavailable'). The gateway would refuse every send of the unapproved contract
 * anyway; deciding it here, with the same review owner, means the person never sees an error for it. No database read. */
import {providerDataReviewStatus} from '../../lib/ai/provider-data-reviews';
import {ASK_PAGE_CONTRACT} from '../../lib/ai/ask-page-policy';

export const ASK_PAGE_COMPANIES_VAR='AIHR_ASK_EVERY_PAGE_COMPANIES';
const COMPANY_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_COMPANIES=200;

/** The companies switched on, lower-cased; empty when the setting is unset or malformed. */
export function askPageCompanies():ReadonlySet<string>{
 // Read by its literal name (test/module-catalog-drift.test.ts checks every process.env lookup by name).
 const raw=process.env.AIHR_ASK_EVERY_PAGE_COMPANIES?.trim()??'';
 if(!raw)return new Set();
 const ids=raw.split(',').map(entry=>entry.trim().toLowerCase());
 if(ids.length>MAX_COMPANIES||ids.some(id=>!COMPANY_ID.test(id)))return new Set();
 return new Set(ids);
}

/** 'off': the old path, unchanged. 'fixed': the five fixed tools. 'unavailable': switched on, contract not approved, so
 * the old path with a plain note. `floating` is whether the turn came from the floating chat. */
export type AskPageRoute='off'|'fixed'|'unavailable';
export function askPageRoute(companyId:unknown,floating:boolean):AskPageRoute{
 if(!floating||typeof companyId!=='string'||!askPageCompanies().has(companyId.toLowerCase()))return 'off';
 return providerDataReviewStatus(ASK_PAGE_CONTRACT)==='approved'?'fixed':'unavailable';
}
