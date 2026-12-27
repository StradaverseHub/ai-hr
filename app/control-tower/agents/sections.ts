/** AI settings (owner, 27 December 2026: the AI menu goes from 23 pages to 5): the one place to manage AI. One page with
 * four parts, one shown at a time as on Teams: who can use AI, what is on, spending, and history. `list` is the full
 * technical list for audit, which only History links to. The page is behind requireAdmin (lib/permissions.ts); a part keeps
 * the reads and refusals of the page it replaces, so a part the session cannot use (spending without a spend policy) is not
 * offered, and asking for it opens the first part.
 *
 * The former pages (Workers, Assistant, Allowances, Spending, Provider, Recent runs) are guarded forward stubs. A section
 * (lib/ai/management-sections.ts) still names what the data owner reads and where each save returns. */
import {type AiManagementSection} from '@/lib/ai/management-sections';
export {AI_MANAGEMENT_SECTIONS,type AiManagementSection} from '@/lib/ai/management-sections';
export const AI_SETTINGS_PAGE = '/control-tower/agents';
export const AI_SETTINGS_PARTS = ['people','on','spending','history','list'] as const;
export type AiSettingsPart = (typeof AI_SETTINGS_PARTS)[number];
/** What core/ai-management.ts aiManagementPageView reads for each part. */
export const PART_READS: Readonly<Record<AiSettingsPart,AiManagementSection>> = {people:'allowances',on:'features',spending:'spending',history:'runs',list:'features'};
/** Where each section's content is now. Null opens the page itself, on its first part. */
export const PART_OF_SECTION: Readonly<Record<AiManagementSection,AiSettingsPart|null>> = {
  overview:null,provider:null,orchestrator:null,assistant:'on',features:'on',allowances:'people',spending:'spending',runs:'history',
};
/** The parts shown in the list beside the content, for this session. */
export const settingsPartsFor = (scope:{spend:boolean}):AiSettingsPart[] => AI_SETTINGS_PARTS.filter(part=>part!=='list'&&(part!=='spending'||scope.spend));
export function settingsPartAsked(show:unknown,scope:{spend:boolean}):AiSettingsPart{
  return show==='list' ? 'list' : settingsPartsFor(scope).find(part=>part===show) ?? 'people';
}
/** Content that waits behind a heading. A save returns to its own row, so the heading it is under is opened by the address. */
export const SETTINGS_FOLDS = ['ai-bulk','person-limits','company-limits','feature-limits','ai-launcher','ai-chat-retention','ai-strict-disclosure','ai-centre-jobs','ai-centre-functions','ai-reviews'] as const;
export type SettingsFold = (typeof SETTINGS_FOLDS)[number];
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
function foldOf(anchor:string):SettingsFold|undefined{
  const id = anchor.slice(1);
  if(id==='ai-groups'||id==='ai-user-default')return 'person-limits';
  if(id.startsWith('ai-company-'))return 'company-limits';
  if(id.startsWith('ai-feature-cap-'))return 'feature-limits';
  if(id==='ai-helpers')return 'ai-centre-jobs';
  return SETTINGS_FOLDS.find(fold=>fold===id);
}
/** Closed save outcomes; the page translates them. Free text from a query string is never displayed. */
export type AiManagementToast='saved'|'default'|'bulk';
/** `anchor` scrolls to a row and opens what it is under. `at` only opens it: a refusal stays at the top, beside its message,
 * with the form it came from still open. `person` opens that person's limits. */
type Extra={q?:string;toast?:AiManagementToast;error?:string;anchor?:string;at?:string;person?:string};
export function aiSettingsHref(part:AiSettingsPart|null,extra:Extra={}):string{
  const params=new URLSearchParams(),anchor=extra.anchor??'',row=anchor||(extra.at??''),fold=foldOf(row);
  if(part)params.set('show',part);
  if(extra.q)params.set('q',extra.q.slice(0,100));
  if(fold)params.set('open',fold);
  // The saved company's own form stays on screen, even when the save removed its last limit.
  const company=new RegExp(`^#ai-company-(${UUID})$`,'i').exec(row)?.[1];
  if(company)params.set('company',company);
  const cap=/^#ai-feature-cap-([a-z0-9_]{1,64})$/.exec(row)?.[1];
  if(cap)params.set('cap',cap);
  if(extra.person&&new RegExp(`^${UUID}$`,'i').test(extra.person))params.set('person',extra.person);
  // Not `toast` and `error`: the app-wide pop-up (components/ui/toast-trigger.tsx) shows those words as they are, here a bare
  // code, and takes them out of the address, so the page's own message would appear and vanish.
  if(extra.toast)params.set('saved',extra.toast);
  if(extra.error)params.set('refused',extra.error);
  const query=params.toString();
  return `${AI_SETTINGS_PAGE}${query?'?'+query:''}${anchor}`;
}
export const aiManagementHref = (section:AiManagementSection,extra:Extra={}):string => aiSettingsHref(PART_OF_SECTION[section],extra);
