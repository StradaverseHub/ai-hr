/** AI-native rebuild, phase 4 slice P4-4 — a saved ask on a customer's own team, as a group administrator writes it
 * (migration 10510; docs/adr/2026-12-14-ai-native-rebuild.md, "P4-4 Saved asks").
 *
 * Owner, 22 December 2026 (D2, "Build as recommended"): a saved ask is a short written instruction and a chosen set of
 * the catalogue's READ tools, kept on an own team, at most MAX_SAVED_ASKS per team. Running one is one Ask turn with the
 * instruction as the question, whose tool session holds only the chosen tools the person's own catalogue also offers
 * (core/teras-wiring/turn.ts). A preview, a change and a name the catalogue does not have are never a choice.
 *
 * The rules, with no database and no imports beyond the own-team rules, so the form and the service read the same ones
 * and a unit test proves them (test/saved-ask-rules.test.ts). SAVED_ASK_TOOLS is the catalogue's read tools by name,
 * written out here because the form runs in the browser and may not load the tool catalogue; the same test keeps it
 * equal to the registered read contracts, so a new read tool fails it until it is listed (and titled in every language,
 * aiCentre.teams.asks.tool). */
import {ownTeamText} from './own-team-rules';

/** The most saved asks one team keeps. */
export const MAX_SAVED_ASKS=10;
/** The longest instruction, in characters as the database counts them. */
export const MAX_SAVED_ASK_INSTRUCTION=500;
/** The most tools one saved ask may choose. */
export const MAX_SAVED_ASK_TOOLS=10;

/** Every read tool of the catalogue, by name, in name order: the only tools a saved ask may choose. */
export const SAVED_ASK_TOOLS=Object.freeze([
 'attendance.applications','attendance.month_summary','attendance.own_requests','attendance.team_today',
 'claims.own_limits','claims.own_statuses','claims.requests_to_decide',
 'employees.compliance_deadlines','employees.documents','employees.own_profile_gaps','employees.own_profile_requests','employees.profile_requests_to_decide',
 'leave.balance','leave.own_credit_history','leave.requests_to_decide','leave.team_away','leave.team_minimums','leave.team_presence_for_request',
 'lifecycle.my_work','lifecycle.open_cases',
 'payroll.draft_checks','payroll.own_next_payday','payroll.readiness','payroll.run_gaps','payroll.runs','payroll.skipped_employees','payroll.tax_holds',
 'payroll.unpaid_transactions',
 'performance.own_check_ins','performance.own_goals',
 'recruitment.my_approvals','recruitment.own_referrals','recruitment.referral_jobs',
 'rewards.reviews_waiting',
] as const);
export type SavedAskTool=(typeof SAVED_ASK_TOOLS)[number];
const KNOWN:ReadonlySet<string>=new Set(SAVED_ASK_TOOLS);
export const isSavedAskTool=(name:unknown):name is SavedAskTool=>typeof name==='string'&&KNOWN.has(name);

export type SavedAskInput=Readonly<{instruction:string;tools:readonly SavedAskTool[]}>;
/** What is wrong with an input, by field. */
export type SavedAskProblem='instruction'|'tools';

/** The input as the service stores it, or the first field that is wrong. The instruction is one line (spaces collapsed
 * and trimmed, as a team's job is); the tools come back in SAVED_ASK_TOOLS order, each once. */
export function parseSavedAskInput(raw:unknown):Readonly<{ok:true;value:SavedAskInput}>|Readonly<{ok:false;problem:SavedAskProblem}>{
 const input=(raw!==null&&typeof raw==='object'?raw:{}) as Record<string,unknown>;
 const instruction=ownTeamText(input.instruction,MAX_SAVED_ASK_INSTRUCTION);
 if(instruction===null)return {ok:false,problem:'instruction'};
 const tools=input.tools;
 if(!Array.isArray(tools)||tools.length===0||tools.length>MAX_SAVED_ASK_TOOLS||new Set(tools).size!==tools.length||!tools.every(isSavedAskTool))
  return {ok:false,problem:'tools'};
 const chosen=new Set<string>(tools);
 return {ok:true,value:Object.freeze({instruction,tools:Object.freeze(SAVED_ASK_TOOLS.filter(name=>chosen.has(name)))})};
}
