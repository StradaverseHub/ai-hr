/** ADR-0170 §11.3 change 2, step 0b — the vocabulary of the declared semantic model.
 *
 * Pure types only: no session, read, provider or effect. An entity declares what one subject of the
 * Assistant is, which native owner function reads it, who may see it under which row-level scope, and how
 * each field may be disclosed. Capabilities (reads and review-confirmed actions) are declared over
 * entities. Everything the Assistant, a future harness or Connect is offered is GENERATED from these
 * declarations (core/semantic-model/generate.ts); drift tests pin them to the live registries.
 *
 * Disclosure classes (ADR-0170 §2 principle 4), strictest first:
 *  - never    stays in the product: identifiers, codes, free text a person typed, private bindings.
 *  - bands    a figure that leaves only as a band or placeholder and is restored locally.
 *  - minimum  the narrowest form of a personal fact. Exact only for the caller's own records and for
 *             configuration an administrator owns. About anyone else (an entity whose audience is another
 *             person: manager, visible_scope, assigned_approver) and for every `name` field, it leaves as an
 *             opaque text placeholder the harness restores locally for the person (the Teras harness disclosure step).
 *  - full     product vocabulary and calendar facts with no personal weight (a status, a holiday name).
 * A field marked `screen` (it may carry a leave type, claim type, claim item or pay item name) sends a value only when
 * the turn's marks release it: a name that no type marked sensitive shows, on a turn that is not strict. Any other value
 * leaves as a placeholder whatever its class (the harness disclosure step, S6b). */
import type {AiJsonSchema} from '../../lib/ai/types';

export type DisclosureClass='never'|'bands'|'minimum'|'full';
export const DISCLOSURE_CLASSES:readonly DisclosureClass[]=Object.freeze(['never','bands','minimum','full']);
export type FieldType='id'|'code'|'text'|'name'|'label'|'date'|'datetime'|'time'|'period'|'number'|'integer'|'boolean'|'enum'|'list'|'object'
 /** AI v2 Phase 2 P2-5: an organisation's own APPROVED wording, published to the people it applies to (an approved Living
  * Handbook paragraph). Not `text`, which is free text a person typed about themselves or someone else and is always
  * `never`: this is company content its readers already see, disclosed by its class like any other field. Like every
  * string the harness sends, it is screened for identifiers first (the conversation harness's disclosure and reply checks,
  * screenIdentifiers): an email address, IC, phone, bank account or other identifier written in the policy becomes
  * `[<kind> removed]` before the model sees it (test/handbook-policies.test.ts). Accepted by the AI v2 coordinator on that
  * condition; it goes into the owner's next provider-data binding packet for review. */
 |'published_text';
export type SemanticField=Readonly<{name:string;type:FieldType;disclosure:DisclosureClass;meaning:string;
 /** Closed vocabulary for `enum` fields. */values?:readonly string[];
 /** Row shape for `list`/`object` fields; each nested field carries its own class. An undeclared child is
  * removed (fail closed), however deep. */of?:readonly SemanticField[];
 /** The value names a leave type, claim type, claim item or pay item, whose name may be health-, religion- or similar-
  * indicative. In an AI turn it leaves only when no type marked sensitive shows that name (the harness disclosure step, S6b). */
 screen?:'sensitive_label'}>;
export type Sensitivity='ordinary'|'pay'|'identity';
/** Who the entity is about, relative to the caller. Never a grant: the owner's own guard decides. */
export type Audience='self'|'manager'|'visible_scope'|'assigned_approver'|'admin';
/** Audiences whose rows are about another person: their `minimum` fields leave as placeholders. */
export const OTHER_PERSON_AUDIENCES:readonly Audience[]=Object.freeze(['manager','visible_scope','assigned_approver']);
/** Which row-level scope the native owner applies (as the caller, under tenant RLS). */
export type RlsScope='own_employment'|'own_person'|'reporting_subordinates'|'visible_employments'|'own_holiday_calendar'|'assigned_request'|'own_module_scope'
 /** An administrator's own companies, as each readiness owner scopes them (step 4 setup co-pilot). */
 |'administered_scope';
/** `path#export` of a native owner, relative to the repository root. Drift tests import and check it. */
export type OwnerAnchor=`${string}#${string}`;

export type EntityId='leave_balance'|'leave_request'|'leave_entitlement'|'public_holiday'|'absence'|'team_leave_balance'
 |'employment_profile'|'reporting_line'|'payslip'|'pay_change'|'claim_status'|'module_work'|'leave_approval_step'
 /** Step 4 explainers and setup co-pilot (./entities-explain.ts, ./entities-setup.ts). */
 |'statutory_explanation'|'entitlement_explanation'|'attendance_day_explanation'|'setup_copilot'|'password_policy_guidance'|'correction_controls_guidance'|'organisation_tagging_guidance'|'reward_reviews_guidance'|'offboarding_requisitions_guidance'|'document_signing_guidance'|'payroll_history_records_guidance'
 /** Step 5 recommendations, digest, agent registry and existing worker inputs (./entities-recommend.ts). */
 |'leave_decision_recommendation'|'daily_digest'|'agent_worker'|'payroll_anomaly'|'readiness_gap'|'pending_approval'|'followup_item'
 /** The harness's suggest_action result, including the pending leave requests an approver chooses between. */
 |'suggested_action'
 /** AI Centre issue 13b: governed pay averages for callers with payroll access (./entities-metrics.ts). */
 |'pay_aggregate'
 /** AI v2 W2: the caller's own attendance correction or overtime request (./entities.ts). */
 |'attendance_request'
 /** AI v2 W2: an own claim and an own profile change request prepared in chat (./entities-own-changes.ts). */
 |'claim_request'|'profile_change_request'
 /** AI v2 W2 (slice 2): the own Leave Credit request (time off in lieu) prepared in chat (./entities-toil.ts). */
 |'leave_credit_request'
 /** AI v2 W1: what the caller can do, import, report on or open (./entities-catalogue.ts). */
 |'product_capability'
 /** AI v2 W7: governed workforce metrics for administrators and, for their own team, managers (./entities-metrics.ts). */
 |'workforce_metric'
 /** AI v2 W5: "Why?" on the caller's own pay difference and claim limits (./entities-why.ts). */
 |'pay_difference_explanation'|'claim_limit_explanation'
 /** AI v2 W2 (slice 3): an assigned claim or attendance request the caller decides in chat (./entities-decisions.ts). */
 |'claim_approval_item'|'attendance_approval_item'
 /** AI v2 slice 3 (issue 16b): an import prepared in chat from an attached file (./entities-imports.ts). */
 |'chat_import'
 /** AI v2 W8: the loops overview, for administrators (./entities-loops.ts). */
 |'loop_overview'
 /** The harness's approval_queue result, with the leave requests waiting for the approver (./entities-recommend.ts). */
 |'approval_queue'
 /** AI v2 Phase 2 P2-3: the caller's own "Before payroll" checklist (./entities-payroll-readiness.ts). */
 |'payroll_readiness'
 /** AI v2 Phase 2 (wave 1 integration): the payroll-cycle loop pages, for administrators (./entities-payroll-loops.ts). */
 |'payroll_cycle'|'salary_payroll_run'|'payroll_loop_setting'|'payroll_audit_status'
 /** Spec v23 addendum: declared as text only (./entities-payroll-loops.ts PAYROLL_CHECK_ACKNOWLEDGEMENT_ENTITY), not yet offered. */
 |'payroll_check_acknowledgement'
 /** AI v2 Phase 2 P2-5: the approved company policies in force for the caller (./entities-handbook.ts). */
 |'policy_handbook'
 /** AI v2 Phase 2 P2-6: the AI quality page's figures, for administrators (./entities-quality.ts). */
 |'ai_quality'
 /** Payroll history learning (P2): "Learned this cycle", counts only, for payroll administrators (./entities-payroll-learning.ts). */
 |'payroll_learning'
 /** 50d9b809: the shared leave groups on Leave Settings › Shared Leave Groups, configuration only, for administrators (./entities-leave-settings.ts). */
 |'shared_leave_group'
 /** 96a54ed2: the Request On Behalf employees and Approve On Behalf approvers lists (./entities-attendance-on-behalf.ts). */
 |'attendance_on_behalf_subject'|'attendance_on_behalf_approver';
export type SemanticRelation=Readonly<{to:EntityId;kind:'many_to_one'|'one_to_many';via:string}>;

export type SemanticEntity=Readonly<{id:EntityId;label:string;meaning:string;module:string|null;sensitivity:Sensitivity;
 audience:Audience;rls:RlsScope;
 /** Native owner functions the subject is read from (the canonical reads, not the Assistant wrappers). */
 owners:readonly OwnerAnchor[];
 /** Where the rules behind its figures publish a version, or null when the owner publishes none yet. */
 ruleVersion:OwnerAnchor|null;
 relations:readonly SemanticRelation[];fields:readonly SemanticField[];
 /** The product page where a person sees this subject themselves. */page:string}>;

/** One input parameter of a read. `identifier` marks a handle taken from an earlier result. */
export type SemanticInput=Readonly<{name:string;schema:Readonly<Record<string,unknown>>;identifier:boolean;
 /** Not required. The twelve catalogue reads require every input; step 4 capabilities may default one. */
 optional?:true;
 /** S6b follow-up (15 December 2026): the input names a leave, claim or pay item type that the owner looks up by name.
  * A type name the turn withheld comes back from the model as its placeholder, and only in an input marked here does
  * the harness hand the owner the name instead (core/harness/tools.ts typeNameInputsOf). Never on an input whose text
  * selects what the owner returns, such as a handbook topic: the owner would tie its answer to a name the model may not
  * read. Not part of the input's schema, so the model never sees it. */
 typeName?:true}>;
/** `name` is the Assistant read (core/assistant-tools.ts ASSISTANT_TOOLS) that projects the owner's rows. */
export type SemanticRead=Readonly<{name:string;entity:EntityId;purpose:string;input:readonly SemanticInput[]}>;

export type ActionEffect='create'|'withdraw'|'decide';
/** One deterministic check a native owner runs before a change can be reviewed. */
export type SemanticCheck=Readonly<{check:string;owner:OwnerAnchor;ruleVersion:OwnerAnchor|null}>;
export type SemanticAction=Readonly<{id:string;entity:EntityId;effect:ActionEffect;module:string;purpose:string;
 audience:Audience;actor:'self'|'assigned_approver';
 /** The owning service that makes the change, the guard that re-checks authority, and the native
  * preparer that runs the checks and freezes the reviewed effect. */
 service:OwnerAnchor;guard:OwnerAnchor;preparer:OwnerAnchor;checks:readonly SemanticCheck[];
 reviewRoute:string;humanInputs:readonly string[];
 /** Typed selectors a model may nominate for the person to verify (the card hint shape). Never an id,
  * a reason, a remark or a decision. `?` marks an optional selector. */
 nominable:readonly Readonly<{name:string;optional:boolean;type:'date'}>[];
 /** The proposal-object preparer (core/proposals), or null while the action is not yet migrated. */
 proposal:OwnerAnchor|null}>;

export type CapabilityRow=Readonly<{name:string;effect:'read'|'prepare_review';entity:EntityId;module:string|null;
 sensitivity:Sensitivity;audience:Audience;rls:RlsScope;purpose:string;owners:readonly OwnerAnchor[];
 disclosure:Readonly<Record<DisclosureClass,readonly string[]>>;reviewRoute?:string;requiredDetails?:readonly string[]}>;

/** MCP-style tool declaration for Teras Connect (ADR-0170 §3.9): read and prepare only. */
export type ConnectToolSpec=Readonly<{name:string;title:string;description:string;inputSchema:AiJsonSchema;
 outputSchema:AiJsonSchema;annotations:Readonly<{readOnlyHint:boolean;destructiveHint:false;idempotentHint:boolean;openWorldHint:false}>}>;
