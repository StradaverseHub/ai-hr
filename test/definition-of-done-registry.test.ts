/** ADR-0170 §3.12, step 5c — the definition of done, as a test (not a workflow change).
 *
 * Every registry action and linkable page needs a semantic entry, a guide link, a readiness check where its
 * module has a setup stage, and at least one corpus turn (core/improvement/definition-of-done.ts). Today's gaps
 * are a shrink-only allowlist (core/improvement/definition-of-done-gaps.ts): a new gap fails, a closed gap left
 * on the list fails, and the list's size is pinned. No database. */
import {describe,expect,it} from 'vitest';
import {readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DONE_REQUIREMENTS,PRIVATE_BY_DESIGN,definitionOfDoneGaps,guideReferences,routeOfScreen,type DoneInputs} from '../core/improvement/definition-of-done';
import {SEMANTIC_ACTIONS,SEMANTIC_READS} from '../core/semantic-model/entities';
import {TERAS_READS,contextToolSpecs,referencedPages,terasEntities,terasEntity,terasToolSpecs} from '../core/semantic-model/generate';
import {ASSISTANT_TOOL_CATALOGUE} from '../lib/ai/assistant-tool-catalogue';
import {LINKABLE_PAGES} from '../lib/product-context/destinations';
import {DEFINITION_OF_DONE_GAPS} from '../core/improvement/definition-of-done-gaps';
import {definitionOfDoneInputs} from './definition-of-done-inputs';

/** Ceilings at the allowlist's creation (claude/teras-integration a2a39018). Lower them as gaps close; never raise. */
// Re-baselined at integration against released main 50ea2471: +1 entry (page:/admin/settings/entra, semantic+guide+corpus).
// AI Centre restructure (4 Nov 2026): lowered to the counts after it (356/344/236/4/339 before, 352/341/233/4/335 after).
// 50d9b809: lowered to the counts after it (352/341/233/4/335 before, 351/340/232/4/334 after): the leave admin guide now
// links Leave Settings, closing its guide gap, and the new Shared Leave Groups page shipped with no gap of its own.
// 90377f8ca and 6781b901f made /admin/claims/forms and /admin/locations route-handler redirects, so they left the
// linkable pages and their entries closed: lowered to the counts after it (351/340/232/4/334 before, 349/338/231/4/332 after).
// Re-baselined at integration of the Irwin combined release (82748f92, 2026-11-12): +1 entry (page:/admin/settings/people,
// semantic+corpus; its guide gap is closed). The card hub needs a registered People Settings read (a migration) before it closes.
// 96a54ed2 (owner decision, 12 November 2026, "Close it properly"): /attendance/on-behalf/request and /approve ship with their
// semantic reads, guide links and corpus turns, so they add no gap and the ceilings are unchanged.
// The former Rewards Shared page is now a guarded route forwarder, outside LINKABLE_PAGES.
// Board 038c304b (owner decision, 26 November 2026, "List it like its siblings"): one recorded exception, +1 entry
// (page:/payroll/transactions/cp38, semantic+corpus; its guide gap is closed), beside Zakat, Fixed, TP1 and TP3. Its semantic
// read would be a new AI guidance purpose, which the standing staging approval does not cover.
// Board 0735d1b7 (owner decision, 28 November 2026, "List like siblings"): four recorded exceptions, +4 entries
// (page:/admin/users/duplicates/email, /identity, /merge and page:/admin/users/invitations/batch, semantic+guide+corpus each),
// beside /admin/users/access, create, function-access and invite under the same group-administrator guard. Their semantic
// reads would be a new AI guidance purpose, which the standing staging approval does not cover.
// Board 6bffcfc9 (owner decision, 1 December 2026, "List like siblings"): two recorded exceptions, +2 entries
// (page:/payroll/borang-a/listing and /payroll/borang-bbcd/listing, semantic+corpus; their guide gaps are closed), beside the
// Borang A and BBCD previews. Their semantic reads would be a new AI guidance purpose, which the standing staging approval does
// not cover.
// Board b8b9972e (owner decision, 1 December 2026, "List like siblings"): six recorded exceptions, +6 entries
// (page:/payroll/sip-2/preview, /payroll/sip-2a/preview, /payroll/borang-8a/listing, /payroll/sip-contribution/listing,
// /payroll/sip-2/listing and /payroll/sip-2a/listing, semantic+corpus; their guide gaps are closed), beside the PERKESO
// previews. Their semantic reads would be a new AI guidance purpose, which the standing staging approval does not cover.
// Board ab2ec873 + efe64e48 (Reward Desk menu and the v42 Approvals page, option C, 2 December 2026): the Rewards reviews
// guidance names Approvals (/rewards/reviews only redirects) and the admin Rewards guide links Approvals › List, so
// page:/rewards/approvals closed (semantic, guide, corpus) and rewards.cancel_review keeps its guide link: lowered to the
// counts after it (ceilings 362/351/235/4/345 before, counts 361/350/232/4/344 after).
// Board 6c833a14 (owner exception, 4 Dec 2026, "List like siblings"): page:/payroll/exclusion, +1 entry,
// semantic+corpus (its guide gap is closed by admin-payroll-statutory), beside CP38 Deduction.
// Board bdaae643 revision 2 (owner exception, 7 Dec 2026, "Restore as-is"): the Group structure page is restored, so
// page:/admin/organization (semantic, corpus) is listed again and the ceilings return to the values before the 4 December
// change (361/350/232/4/344 then). See docs/adr/2026-12-04-business-unit-owned-by-organization-page.md, "Reversed".
// Board a9cfdca9 (Role / User Groups page, pending owner decision): page:/admin/security-center/roles, +1 entry
// (semantic, corpus; its guide gap is closed by admin-users-roles-audit) beside the other Security Center pages.
// Board 7288d2cc: the Security Center overview is a guarded forward stub, outside LINKABLE_PAGES, so its entry
// (semantic, guide, corpus) closed: lowered to the counts after it (363/352/232/4/346 before, 362/351/231/4/345 after).
// Owner standing staging approval 2 Dec 2026 (routine sibling-style exemption), applied 14 Dec 2026 for board d2736b4c: a new
// AI guidance purpose is outside this change. page:/admin/leave-config/approval-chains/new, +1 entry (semantic, corpus; its
// guide gap is closed by admin-leave-attendance) beside its parent and the sibling /new pages.
// Combined 14 Dec staging release: 7288d2cc closes one entry, d2736b4c adds one, so the counts are 363/352/231/4/346.
// Board a8305c22 (Search Error ID, owner decision 14 Dec 2026, "List like siblings"): +1 entry, page:/admin/security-center/errors
// (semantic, corpus; its guide gap is closed by admin-users-roles-audit) beside Role / User Groups. Board 0364a272 (owner decision
// 14 Dec 2026, "List like siblings"): +1 entry, page:/admin/settings/organisation-names (semantic, guide, corpus), beside the other
// System Settings pages. Recounted from the merged gap list: 365/354/232/4/348.
// Board 73772a36 (Leave Management, owner decision 17 Dec 2026, "List beside siblings"): +1 entry,
// page:/admin/leave-config/leave-management (semantic, guide, corpus), beside the other Leave Settings pages: 366/355/233/4/349.
// Board 773bab8f (Support Tickets, owner decision "List like siblings"): +3 entries, page:/support/tickets,
// page:/support/tickets/new and page:/support/desk (semantic, corpus; their guide gap is closed by support-tickets), beside
// the other self-service pages. No AI reads, tools or corpus turns name support tickets in stage 1: 369/358/233/4/352.
// Board 60c7dca0 (Leave Request on Behalf / Approve on Behalf): +2 entries, page:/leave/on-behalf/approve and
// page:/leave/on-behalf/request (semantic, guide, corpus), beside the other Leave pages.
// Board 2b4ef17c (Payroll Policies Create page): +1 entry, page:/admin/payroll-policy/new (semantic, guide, corpus),
// beside its list and Pay Items /new. All three approved by the owner on 18 December 2026 ("Approve all three").
// Staging batch10c combines both owner decisions (773bab8f "List like siblings"; 60c7dca0 + 2b4ef17c "Approve all three"):
// the merged gap list adds exactly those six pages over main d5a2b04351 and nothing else. 366 base, +3 Support Tickets
// (semantic, corpus), +3 batch10a (semantic, guide, corpus): 372/361/236/4/355.
// f03e1456 (owner decision, 18 Dec 2026): Leave Reasons listed beside its siblings, missing its semantic read and corpus turn.
// +1 entry, page:/admin/leave-config/reasons (semantic, corpus; its guide gap is closed by admin-leave-attendance), beside
// the other Leave Settings pages.
// Board 9fc1a7ab Stage 1 (Leave Configuration, owner decision 18 Dec 2026, "Yes, list them"): +2 entries,
// page:/admin/leave-config/policy and page:/admin/leave-config/assignment (semantic, guide, corpus), beside the other Leave
// Settings pages.
// Staging batch12 carries exactly those three owner-approved entries over main a11cfba011 (re-approved for batch12 by the
// owner, "Approve all three"): 372/361/236/4/355 + Leave Reasons (1/1/0/0/1) + the two tabs (2/2/2/0/2) = 375/364/238/4/358.
// Board a7d320fa (owner decision, 20 Dec 2026, "yes approve"): page:/payroll/configuration/ot (semantic, guide, corpus) is listed
// beside its six Statutory Configuration siblings; page:/admin/attendance/settings/work-schedule-overtime, removed in the same
// change, leaves the list with the same three. The counts are unchanged.
// AI-native P1-4, Teams (owner decision, 21 Dec 2026, "List like siblings"): +1 entry, page:/control-tower/teams (semantic,
// corpus; its guide gap is closed by admin-ai-payroll-loops), beside the other AI Centre pages: 376/365/238/4/359.
// AI-native P1-7, Efficiency (owner decision, 21 Dec 2026, "List like siblings"): +1 entry, page:/control-tower/teams/efficiency
// (semantic, corpus; its guide gap is closed by admin-ai-payroll-loops), beside Teams: 377/366/238/4/360.
// Board 94b2edd0 part 3 closes one guide gap: admin-attendance-engine links page:/admin/attendance/schedule: 377/366/237/4/360.
// Board 6e7d2d2f (owner standing staging approval 2 Dec 2026, a new page listed beside its siblings): +2 entries,
// page:/payroll/setup/transaction-submission and page:/payroll/transaction-submission (semantic, corpus; both guide gaps are closed
// by admin-payroll-statutory). HR's review list was exempt while a named reviewer opened it; every payroll administrator does now:
// 379/368/237/4/362.
// Board 07fa93d7 (23 Dec 2026): admin-payroll-statutory now links page:/payroll/configuration/pcb, so its guide gap closed: 379/368/236/4/362.
// Board 0fad018e (owner's standing "List like siblings", applied 23 Dec 2026): +1 entry, page:/admin/leave-config/shared-groups/new
// (semantic, corpus; its guide gap is closed by admin-leave-attendance), beside the other /new pages: 380/369/237/4/363.
// Combined in batch31 (23 Dec 2026): 07fa93d7 closes one guide gap (236) and 0fad018e adds one entry with no guide gap: 380/369/236/4/363.
// Its second stage links page:/payroll/transactions/tp1 and page:/payroll/transactions/tp3 as well: 379/368/234/4/362.
// Combined in batch32 (23 Dec 2026): 07fa93d7 stage 2 closes two more guide gaps on top of batch31: 380/369/234/4/363.
// Board cc6006e7 stage 3 closes one guide gap: admin-leave-attendance links page:/admin/leave-config/leave-credit/rules:
// 379/368/236/4/362.
// Combined in batch32 with cc6006e7 stage 3 (one more guide gap closed): 380/369/233/4/363.
// Board 864b2f2d (owner's standing "List like siblings", applied 23 Dec 2026): +2 entries, page:/admin/leave-config/adjustments/new
// and page:/admin/leave-config/adjustments/history (semantic, corpus; their guide gaps are closed by admin-leave-attendance),
// beside Leave Adjustments, whose form and older rows they carry: 382/371/233/4/365.
// Board 85115f2d (owner's standing "List like siblings", applied 23 Dec 2026): +1 entry,
// page:/admin/settings/hiring-defaults/templates/new (semantic, corpus; its guide gap is closed by admin-people-org):
// 381/370/233/4/364.
// Combined in batch 33 (24 Dec 2026): both boards' entries kept, +3 on batch 32: 383/372/233/4/366.
// Board 4972accf: the API Builder guide links page:/admin/users/access, closing its guide gap: 383/372/232/4/366.
// Board 3f49a779 (owner's standing "List like siblings"): +1 entry, page:/admin/leave-config/leave-credit/new (semantic, corpus; its
// guide gap is closed by admin-leave-attendance), beside the credits list it is opened from: 384/373/233/4/367.
// Combined in batch 35 (25 Dec 2026), both boards' changes kept: 384/373/232/4/367.
// Board ef42c78b: Employee Assignment is part of Entitlement Table, so page:/admin/leave-config/assignment is gone, and the leave
// guide links page:/admin/leave-config/entitlement-tables, closing its guide gap: 383/372/230/4/366.
// Owner, 27 Dec 2026 (Loops, Payroll cycle and Salary payroll are part of Teams and Exceptions): the loops' existing reads and
// corpus turns now describe page:/control-tower/teams and page:/control-tower/exceptions, so both entries close:
// 381/370/230/4/364.
// Owner, 27 Dec 2026 (AI settings is one page): the six former settings pages forward to page:/control-tower/agents, which stays
// listed as it was, so their entries and the inventory page's go: 373/362/223/4/356. page:/admin/ai only forwards there
// too, so it is no longer a page a reply links: 372/361/223/4/355.
// Owner's standing approval for staging, 2 Dec 2026 ("List like siblings"), applied 28 Dec 2026 to board b0cdd1da: OT Claimable
// Condition (page:/admin/attendance/settings/ot-claimable) is listed beside the other Attendance settings pages, with its guide
// link in place; a semantic read of it would be a new AI guidance purpose: 373/362/223/4/356.
// Board c3d7050f (28 Dec 2026): admin-leave-attendance now links page:/admin/leave-config/special-setting, so its guide gap closed:
// 373/362/222/4/356.
// Board c7655244 (the owner's standing "List like siblings"): +1 entry, page:/leave/approval-status (semantic, corpus; its guide
// gap is closed by employee-leave), beside Replacement Credit Request and Leave Details: 374/363/223/4/357.
// Board 40efe4ea (the owner's standing "List like siblings"): +1 entry, page:/leave/application-status (semantic, corpus; its
// guide gap is closed by admin-leave-attendance), beside Employee Leave Inquiry: 375/364/223/4/358.
// Board 07c1e459, 28 Dec 2026: the payslips guide opens page:/me/payslip and page:/me/ea themselves instead of My Profile, so both
// guide gaps close and My Payslip has none left: 374/364/221/4/358.
// Board c3d7050f, 28 Dec 2026, closes one more guide gap: 374/364/220/4/358.
// Board a708233b (28 Dec 2026): Company Rules and Special Setting are gone, and so are their two entries (semantic, corpus):
// 372/362/220/4/356.
// Board ff39792c (the owner's standing "List like siblings"): +1 entry, page:/leave/calendar (semantic, corpus; its guide gap is
// closed by employee-leave), beside Leave Details: 373/363/220/4/357.
// Board acb42d8f (29 Dec 2026): admin-leave-attendance links and explains page:/admin/leave-config/leave-management, so its guide
// gap closed; semantic and corpus stay listed: 373/363/219/4/357.
// Board 59c30760 (the owner's standing "List like siblings"): +1 entry, page:/admin/settings/work-email (semantic, corpus; its
// guide gap is closed by admin-people-org), beside Employee ID numbering: 374/364/219/4/358 with the line above.
// Board db45b286 (31 Dec 2026): admin-payroll-statutory links page:/admin/pay-components and page:/payroll/formula-builder, closing
// both guide gaps; semantic and corpus stay listed: 374/364/217/4/358.
// Board fed8129b revision 2 (the owner's standing "List like siblings"): +1 entry, page:/admin/leave-config/generate/history
// (semantic, corpus; its guide gap is closed by admin-leave-attendance), beside Generate Entitlement, whose list it carries:
// 375/365/217/4/359 with the line above.
// Board 274894d1: admin-attendance-engine links page:/admin/holidays/replacements, closing its guide gap: 375/365/216/4/359.
// Board 77cc26d7 (the owner's standing "List like siblings"): +1 entry, page:/attendance/payroll-results (semantic, corpus; its
// guide gap is closed by admin-attendance-engine), beside Attendance Breakdown: 376/366/216/4/360.
const CEILING={entries:376,semantic:366,guide:216,readiness:4,corpus:360} as const;

const allowed=():Map<string,string[]>=>{const map=new Map<string,string[]>();
 for(const [signature,keys] of Object.entries(DEFINITION_OF_DONE_GAPS))for(const key of keys){
  expect(map.has(key),key+' is listed twice').toBe(false);map.set(key,signature.split(','));}
 return map;};
/** Gaps present but not allowed, and allowed gaps that have closed. */
function compare(gaps:Readonly<Record<string,readonly string[]>>,list:ReadonlyMap<string,readonly string[]>){
 const fresh:string[]=[],closed:string[]=[];
 for(const [key,missing] of Object.entries(gaps)){const ok=list.get(key)??[];for(const requirement of missing)if(!ok.includes(requirement))fresh.push(key+' '+requirement);}
 for(const [key,ok] of list)for(const requirement of ok)if(!(gaps[key]??[]).includes(requirement))closed.push(key+' '+requirement);
 return{fresh,closed};
}

describe('definition of done',()=>{
 const inputs=definitionOfDoneInputs(),gaps=definitionOfDoneGaps(inputs),list=allowed();
 it('covers organisation review with its literal semantic owner, guide and corpus without a new gap',()=>{expect(inputs.pages.some(page=>page.path==='/admin/organization/organisation-tagging')).toBe(true);expect(gaps['page:/admin/organization/organisation-tagging']).toBeUndefined();});
 it('ships all three board pages with semantic, bundled guide, existing readiness and corpus coverage',()=>{
  for(const page of ['/lifecycle/requisitions/offboarding','/me/document-signing','/payroll/history-import/records']){expect(inputs.pages.some(row=>row.path===page),page).toBe(true);expect(gaps['page:'+page],page).toBeUndefined();}
  expect(inputs.moduleStages.get('payroll')).toBe('company_payroll_setup');expect(inputs.stagesWithoutOwner.has('company_payroll_setup')).toBe(false);
 });
 it('reads the live registries',()=>{
  expect(inputs.actions.length).toBeGreaterThanOrEqual(71);expect(inputs.pages.length).toBeGreaterThanOrEqual(293);
  expect(inputs.guideBodies.length).toBeGreaterThan(40);expect(inputs.corpus.length).toBeGreaterThan(150);
  expect(inputs.semanticActions).toEqual(new Set(['leave.apply','leave.cancel','approvals.leave.decide','attendance.correction.request','attendance.overtime.request','claims.submit','claims.cancel','ess.profile.request','toil.replacement.request','approvals.claim.decide','approvals.attendance.decide']));
  expect([...inputs.moduleStages.keys()].sort()).toEqual(['attendance','claims','leave','payroll']);
 });
 it('has no gap outside the allowlist',()=>{
  const {fresh}=compare(gaps,list);
  expect(fresh,'Ship these with their semantic entry, guide link, readiness check and corpus turn; the allowlist only shrinks').toEqual([]);
 });
 it('lists no gap that has closed (remove it in the same change)',()=>{
  expect(compare(gaps,list).closed).toEqual([]);
 });
 it('only shrinks: counts stay at or below the recorded ceilings',()=>{
  const counts=Object.fromEntries(DONE_REQUIREMENTS.map(requirement=>[requirement,[...list.values()].filter(missing=>missing.includes(requirement)).length]));
  expect(list.size).toBeLessThanOrEqual(CEILING.entries);
  for(const requirement of DONE_REQUIREMENTS)expect(counts[requirement],requirement).toBeLessThanOrEqual(CEILING[requirement]);
  for(const signature of Object.keys(DEFINITION_OF_DONE_GAPS))expect(signature.split(',').every(part=>(DONE_REQUIREMENTS as readonly string[]).includes(part)),signature).toBe(true);
 });
 it('counts what is already done',()=>{
  const done=[...inputs.actions.map(action=>'action:'+action.id),...inputs.pages.map(page=>'page:'+page.path)].filter(key=>!(key in gaps));
  // AI Centre restructure: the setup co-pilot's page is /payroll/setup (its stages), and a person's payroll readiness is
  // its own page; Record readiness lost the co-pilot's mistaken pointer and is listed (no read describes it yet).
  expect(done).toEqual(expect.arrayContaining(['action:leave.apply','action:leave.cancel','page:/leave','page:/attendance/my-records','page:/payroll/setup','page:/me/payroll-readiness']));
 });
});

describe('the rules fail when they should',()=>{
 const base:DoneInputs={actions:[{id:'fictional.action',module:'leave',reviewRoute:'/assistant/fictional',nativeScreen:'app/fictional/page.tsx',evaluationCases:[]}],
  pages:[{path:'/fictional',module:'claims'}],semanticActions:new Set(),semanticPages:new Set(),readPages:new Map(),guideBodies:['See [Leave](/leave#apply).'],
  moduleStages:new Map([['leave','leave_setup'],['claims','claims_setup']]),stagesWithoutOwner:new Set(['claims_setup']),corpus:[]};
 it('names every missing requirement',()=>{
  expect(definitionOfDoneGaps(base)).toEqual({'action:fictional.action':['semantic','guide','corpus'],'page:/fictional':['semantic','guide','readiness','corpus']});
 });
 it('clears each requirement from its own evidence',()=>{
  const met:DoneInputs={...base,semanticActions:new Set(['fictional.action']),semanticPages:new Set(['/fictional']),readPages:new Map([['fictional_read','/fictional']]),
   guideBodies:['Open [it](/fictional) or the [review](/assistant/fictional?x=1).'],stagesWithoutOwner:new Set(),
   corpus:[{id:'t1',conversation:'c',ideal:{mode:'propose',action:'fictional.action'}},{id:'t2',conversation:'c',ideal:{mode:'answer',reads:['fictional_read']}}]};
  expect(definitionOfDoneGaps(met)).toEqual({});
  expect(definitionOfDoneGaps({...met,corpus:[],actions:[{...met.actions[0],evaluationCases:['t9']}]})['action:fictional.action']).toEqual(['corpus']);
 });
 it('matches guide links and screen routes exactly',()=>{
  expect(guideReferences('See [x](/leave/tracker).','/leave')).toBe(false);
  expect(guideReferences('See [x](/leave).','/leave')).toBe(true);
  expect(guideReferences('Go to /leave to apply.','/leave')).toBe(true);
  expect(guideReferences('Any /path at all','/')).toBe(false);
  expect(routeOfScreen('app/(employee)/leave/tracker/page.tsx')).toBe('/leave/tracker');
  expect(routeOfScreen('app/page.tsx')).toBe('/');
  expect(routeOfScreen('app/admin/x/actions.ts')).toBeNull();
 });
 it('exempts a private-by-design page from the semantic and corpus requirements only',()=>{
  const page='/me/cases';expect(PRIVATE_BY_DESIGN[page]).toBe('ADR-0173: the AI never sees case words.');
  const unguided:DoneInputs={...base,actions:[],pages:[{path:page,module:null},{path:'/fictional',module:null}],guideBodies:[]};
  expect(definitionOfDoneGaps(unguided)).toEqual({'page:/fictional':['semantic','guide','corpus'],[`page:${page}`]:['guide']});
  expect(definitionOfDoneGaps({...unguided,guideBodies:[`Open [it](${page}).`]})).toEqual({'page:/fictional':['semantic','guide','corpus']});
  expect(definitionOfDoneGaps({...unguided,pages:[{path:page,module:'claims'}],guideBodies:[`Open [it](${page}).`]})).toEqual({[`page:${page}`]:['readiness']});
 });
 it('a new action or page without its pieces fails the allowlist',()=>{
  const live=definitionOfDoneInputs();
  const grown=definitionOfDoneGaps({...live,actions:[...live.actions,base.actions[0]],pages:[...live.pages,base.pages[0]]});
  expect(compare(grown,allowed()).fresh).toEqual(expect.arrayContaining(['action:fictional.action semantic','page:/fictional readiness']));
 });
});

/** The private-by-design classification is a guard, not debt: none of its pages has an AI semantic surface. */
describe('private by design: no AI semantic surface',()=>{
 const pages=Object.keys(PRIVATE_BY_DESIGN);
 const root=fileURLToPath(new URL('..',import.meta.url));
 const names=(path:string)=>new RegExp('(?<![A-Za-z0-9/_-])'+path.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![A-Za-z0-9/_-])');
 it('keeps the private case pages linkable with explicit read boundaries',()=>{
  const casePages=['/admin/privacy/case-handlers','/cases','/me/cases','/me/cases/new'];
  // Board 4972accf: API Builder holds integration settings and sign-in secrets; the assistant gets no read and no action.
  const apiBuilderPages=['/admin/settings/api-builder','/admin/settings/api-builder/connections','/admin/settings/api-builder/connections/new',
   '/admin/settings/api-builder/new','/admin/settings/api-builder/runs'];
  expect([...pages].sort()).toEqual([...casePages,...apiBuilderPages].sort());
  const linkable=new Set(LINKABLE_PAGES.map(([path])=>path));
  for(const page of pages)expect(linkable.has(page),page).toBe(true);
  for(const page of casePages)expect(PRIVATE_BY_DESIGN[page]).toMatch(/^ADR-0173: /);
  for(const page of apiBuilderPages)expect(PRIVATE_BY_DESIGN[page]).toMatch(/^API Builder \(board 4972accf\): /);
 });
 it('gives none of them a semantic entity, a declared action or a read',()=>{
  const entityPages=new Set(terasEntities().map(entity=>entity.page));
  const readPages=new Set([...SEMANTIC_READS,...TERAS_READS].map(read=>terasEntity(read.entity).page));
  for(const page of pages){
   expect(entityPages.has(page),page+' is an entity page').toBe(false);expect(readPages.has(page),page+' is a read\'s page').toBe(false);
   expect(referencedPages(),page).not.toContain(page);expect(SEMANTIC_ACTIONS.some(action=>action.reviewRoute===page),page+' is a review route').toBe(false);
   expect(definitionOfDoneInputs().semanticPages.has(page),page).toBe(false);
  }
 });
 it('names none of them in any tool the model is offered',()=>{
  const specs=[...ASSISTANT_TOOL_CATALOGUE,...contextToolSpecs(),...terasToolSpecs()];expect(specs.length).toBeGreaterThan(10);
  for(const page of pages)for(const spec of specs)expect(JSON.stringify(spec),spec.name+' names '+page).not.toMatch(names(page));
 });
 it('keeps private case storage out of the harness and every protected page out of the semantic model',()=>{
  const files=(dir:string)=>readdirSync(join(root,dir)).filter(name=>/\.tsx?$/.test(name)).map(name=>join(dir,name));
  const model=files('core/semantic-model'),harness=files('core/harness');expect(model.length).toBeGreaterThan(10);expect(harness.length).toBeGreaterThan(5);
  // The harness may one day link the case form from a routed reply (ADR-0173 §3); it must never read a case.
  for(const file of [...model,...harness])expect(readFileSync(join(root,file),'utf8'),file).not.toMatch(/private-cases['"]|private_case\b|private_case_/);
  for(const file of model){const source=readFileSync(join(root,file),'utf8');for(const page of pages)expect(source,file+' names '+page).not.toMatch(names(page));}
 });
 it('still needs, and has, a guide for each page',()=>{
  const gaps=definitionOfDoneGaps(definitionOfDoneInputs());
  for(const page of pages)expect(gaps['page:'+page],page).toBeUndefined();
 });
});
