/** ADR-0170 step 4 — the go-live setup co-pilot, declared in the semantic model.
 *
 * One administrator capability over the existing readiness owners (core/product-context/setup-readiness.ts,
 * module-readiness.ts and coverage-readiness.ts), ordered by core/setup-copilot/copilot.ts from an empty
 * company to its first payroll. It returns stage keys, statuses, check keys, configuration names, counts and
 * product pages: never a person. Counts are `bands`: the administrator may read every row behind them, but
 * what leaves to the provider is never an exact small group (principle 4); the person sees the exact count.
 * Claims setup has no readiness owner, so it is returned as a gap, never inferred. */
import {provenanceField} from './entities-explain';
import type {DisclosureClass,FieldType,SemanticEntity,SemanticField,SemanticRead} from './types';

const f=(name:string,type:FieldType,disclosure:DisclosureClass,meaning:string,extra:Partial<Pick<SemanticField,'values'|'of'|'screen'>>={}):SemanticField=>({name,type,disclosure,meaning,...extra});
const freeze=<T>(value:T):T=>{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;};

/** AI-native S6b part B review (blocker 1): the context tools have no entity (their product vocabulary passes, swept for
 * identifiers), but two of them return type names, and these paths are screened as type names in the harness disclosure
 * step exactly like a field marked `screen`. `[]` is any list index. A path a context tool adds that names a type must be
 * listed here (test/harness-type-name-catalogue.test.ts pins the paths against the owners; test/harness-type-marks.test.ts
 * discloses both tools over a marked fictional type). */
export const CONTEXT_TYPE_NAME_PATHS:Readonly<Record<string,readonly string[]>>=freeze({
 // core/product-context/company-setup.ts: every active leave type's code and name.
 company_setup:['leaveTypes[].code','leaveTypes[].name'],
 // core/product-context/module-readiness.ts: each leave type's entitlement health, by name.
 setup_readiness:['modules.leave.types[].name']});

/** From an empty company to the first payroll, in the order an administrator works through them. */
export const SETUP_STAGES=['company_payroll_setup','employee_records','employee_logins','leave_setup','attendance_setup','onboarding_setup','letters_setup','claims_setup','first_payroll'] as const;
export type SetupStage=(typeof SETUP_STAGES)[number];
export const SETUP_STATUSES=['done','blocked','attention','off','unknown','no_owner'] as const;
export type SetupStatus=(typeof SETUP_STATUSES)[number];

const stage=f('stage','enum','full','Setup stage.',{values:SETUP_STAGES}),status=f('status','enum','full','done, blocked, attention (warnings only), off (module not used), unknown (its owner could not be read) or no_owner (nothing checks it yet).',{values:SETUP_STATUSES});
export const SETUP_ENTITIES:readonly SemanticEntity[]=freeze([
 {id:'setup_copilot',label:'Go-live setup',meaning:'Which setup stages are done, which block the next one and the page to fix each, for the administrator\'s current company.',
  module:null,sensitivity:'ordinary',audience:'admin',rls:'administered_scope',
  owners:['core/product-context/setup-readiness.ts#setupReadiness','core/product-context/coverage-readiness.ts#coverageReadiness','core/setup-copilot/copilot.ts#setupCopilot'],
  ruleVersion:null,relations:[],page:'/payroll/setup',
  fields:[f('payPeriod','period','full','Pay period payroll readiness was checked for.'),f('complete','boolean','full','Every stage in use is done.'),
   f('next','object','full','The first stage still to do, and its page.',{of:[stage,status,f('page','label','full','Where to fix it.')]}),
   f('stages','list','full','Every stage in order.',{of:[stage,status,f('page','label','full','Where the stage is set up.'),
    f('blockers','list','minimum','What holds the stage back.',{of:[f('check','label','full','The owner\'s check or finding key.'),f('severity','enum','full','Blocks the stage, or a warning.',{values:['blocker','warning']}),
     f('subject','label','minimum','A configuration name (a leave type, a year or a stage), never a person. Screened as a type name: anything the turn\'s marks do not release, a year or a stage included, leaves as a placeholder.',{screen:'sensitive_label'}),f('count','integer','bands','How many records are affected, when the owner counts them.'),
     f('page','label','full','Where to fix it.')]})]}),
   f('gaps','list','full','Setup areas no readiness owner checks yet.',{of:[f('area','label','full','The area.'),f('note','label','full','What is missing.')]}),
   provenanceField]},
 {id:'password_policy_guidance',label:'Password Policy guidance',meaning:'Public page purpose and navigation for embedded HR login password controls; no tenant policy or account state.',
  module:null,sensitivity:'ordinary',audience:'admin',rls:'administered_scope',owners:['core/explainers/capabilities.ts#passwordPolicyGuidance'],ruleVersion:null,relations:[],page:'/admin/security-center/password-policy',
  fields:[f('page','label','full','The public Password Policy page.'),f('purpose','label','full','The code-owned purpose of the page.'),f('navigation','label','full','How to find the page.'),f('humanBoundary','label','full','The native group administrator and internal-auth requirements; human decisions stay in their native screens.'),provenanceField]},
 {id:'correction_controls_guidance',label:'Payroll Correction Controls guidance',meaning:'Public page purpose and navigation for payroll correction controls; no setting, batch, person or pay values.',
  module:'payroll',sensitivity:'ordinary',audience:'admin',rls:'administered_scope',owners:['core/explainers/capabilities.ts#correctionControlsGuidance'],ruleVersion:null,relations:[],page:'/payroll/setup/correction-controls',
  fields:[f('page','label','full','The public Correction Controls page.'),f('purpose','label','full','The code-owned purpose of the page.'),f('navigation','label','full','How to find the page.'),f('humanBoundary','label','full','The native group administrator save boundary and separate human payroll decisions.'),provenanceField]},
 {id:'organisation_tagging_guidance',label:'Reviewed organisation tagging guidance',meaning:'Literal public navigation and independent human decision boundaries for dated Group structure and all-record re-tagging; no private workflow data.',
  module:null,sensitivity:'ordinary',audience:'admin',rls:'administered_scope',owners:['core/explainers/capabilities.ts#organisationTaggingGuidance'],ruleVersion:null,relations:[],page:'/admin/organization/organisation-tagging',
  fields:[f('page','label','full','The static native exact-run review route; a real run link must come from the native preview.'),f('purpose','label','full','The public page purpose.'),f('navigation','label','full','Start in Organization and use the exact native review link.'),f('humanBoundary','label','full','Current scoped HR doer, independent HR or eligible Group Rewards checker, stale-preview and separate human publication requirements.'),provenanceField]},
 {id:'reward_reviews_guidance',label:'Rewards reviews guidance',meaning:'Literal public navigation and human decision boundaries only; no saved business data.',module:'rewards',sensitivity:'ordinary',audience:'admin',rls:'administered_scope',owners:['core/explainers/capabilities.ts#rewardReviewsGuidance'],ruleVersion:null,relations:[],page:'/rewards/approvals',fields:[f('page','label','full','The static native page.'),f('purpose','label','full','The public page purpose.'),f('navigation','label','full','How to open the native page.'),f('humanBoundary','label','full','The native human decision and permission boundaries.'),provenanceField]},
 {id:'offboarding_requisitions_guidance',label:"Offboarding requisitions guidance",meaning:'Literal public page navigation and human decision boundaries only; no business records or actions.',module:'lifecycle',sensitivity:'ordinary',audience:'admin',rls:'administered_scope',owners:['core/explainers/capabilities.ts#offboardingRequisitionGuidance'],ruleVersion:null,relations:[],page:'/lifecycle/requisitions/offboarding',fields:[f('page','label','full','The static native page.'),f('purpose','label','full','The public page purpose.'),f('navigation','label','full','How to open the native page.'),f('humanBoundary','label','full','The native permission and human decision boundaries.'),provenanceField]},
 {id:'document_signing_guidance',label:"My document signing guidance",meaning:'Literal public page navigation and human decision boundaries only; no business records or actions.',module:'lifecycle',sensitivity:'ordinary',audience:'admin',rls:'administered_scope',owners:['core/explainers/capabilities.ts#documentSigningGuidance'],ruleVersion:null,relations:[],page:'/me/document-signing',fields:[f('page','label','full','The static native page.'),f('purpose','label','full','The public page purpose.'),f('navigation','label','full','How to open the native page.'),f('humanBoundary','label','full','The native permission and human decision boundaries.'),provenanceField]},
 {id:'payroll_history_records_guidance',label:"Imported payroll history records guidance",meaning:'Literal public page navigation and human decision boundaries only; no business records or actions.',module:'payroll',sensitivity:'ordinary',audience:'admin',rls:'administered_scope',owners:['core/explainers/capabilities.ts#payrollHistoryRecordsGuidance'],ruleVersion:null,relations:[],page:'/payroll/history-import/records',fields:[f('page','label','full','The static native page.'),f('purpose','label','full','The public page purpose.'),f('navigation','label','full','How to open the native page.'),f('humanBoundary','label','full','The native permission and human decision boundaries.'),provenanceField]},
] satisfies SemanticEntity[]);

export const SETUP_READS:readonly SemanticRead[]=freeze([
 {name:'setup_copilot',entity:'setup_copilot',purpose:'Administrators only: the guided go-live sequence from an empty company to its first payroll. Each stage says whether it is done, what blocks it and the page to fix it. Use it for "what do I set up next" and "are we ready to run payroll" questions.',input:[]},
 {name:'password_policy_guidance',entity:'password_policy_guidance',purpose:'Administrators only: where to find Password Policy, what the page is for, and the group administrator and internal embedded login requirements. Public guidance only; no policy values, account state or changes.',input:[]},
 {name:'correction_controls_guidance',entity:'correction_controls_guidance',purpose:'Payroll-enabled administrators only: where to find Correction Controls, what the page is for, and which decisions remain with an authorized human on the native pages. Public guidance only; no settings, batches, pay values or changes.',input:[]},
 {name:'organisation_tagging_guidance',entity:'organisation_tagging_guidance',purpose:'Administrators only: public navigation to Group structure and the exact-run review page, and the independent human approval/publication boundaries. No run IDs, mappings, employees, counts, decisions or effects.',input:[]},
 {name:'reward_reviews_guidance',entity:'reward_reviews_guidance',purpose:'Rewards reviews: public navigation and native human decision boundaries for enabled-module administrators; no private records or effects.',input:[]},
 {name:'offboarding_requisitions_guidance',entity:'offboarding_requisitions_guidance',purpose:"Administrators with Lifecycle enabled only: Find the item-scoped Return and Revoke work for offboarding. Public navigation only; no case, document answer, person, recipient or pay values are read, and no change is made.",input:[]},
 {name:'document_signing_guidance',entity:'document_signing_guidance',purpose:"Administrators with Lifecycle enabled only: Find routed Onboarding and Offboarding documents awaiting your own review, approval, signature or acknowledgement. Public navigation only; no case, document answer, person, recipient or pay values are read, and no change is made.",input:[]},
 {name:'payroll_history_records_guidance',entity:'payroll_history_records_guidance',purpose:"Administrators with Payroll enabled only: Find imported payroll history records, their retained item breakdown, corrections and audit history. Public navigation only; no case, document answer, person, recipient or pay values are read, and no change is made.",input:[]},
] satisfies SemanticRead[]);
