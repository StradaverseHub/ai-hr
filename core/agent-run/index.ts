/** AI-native rebuild, slice S4 — named agents, agent mandates and the multi-step runner
 * (docs/adr/2026-12-14-ai-native-rebuild.md, S4 addendum and build adjustments). Dormant: the kind is not registered
 * (S7), AGENT_DO_IT_ENABLED is false and the database release gate for "do it" is off.
 *
 *  - ./agents.ts   the closed list of agents, skills and what each skill may touch;
 *  - ./grant.ts    create and retire an agent; grant an agent mandate;
 *  - ./subjects.ts whose records each agent-offered contract names (the runner's subject checks);
 *  - ./admit.ts    admit a run with its job; the resume tick; the grantor's stop;
 *  - ./runner.ts   one unit of a run: claim, plan, run, record; outcome records;
 *  - ./handler.ts  the `ai_agent_run` bulk-job kind and the planner router;
 *  - slice S7: ./planner-contract.ts (the shapes the runner and the planners share), ./handles.ts (per-unit opaque
 *    handles), ./goal.ts (a run's goal and the goal fence) and ./procedure-planner.ts (the fixed procedure). */
export {AGENTS,AGENT_DO_IT_ENABLED,NEVER_AN_AGENT_SKILL,agentByKey,agentSkill,skillUse,type AgentDefinition,type AgentSkill} from './agents';
export {AgentGrantError,createAgent,grantAgentMandate,retireAgent,type AgentMandateGrant} from './grant';
export {AgentRunAdmissionError,admitAgentRun,cancelAgentRun,runAgentResumeTick,type AgentResumeDue,type AgentResumeTick,type AgentRunAdmission,type AgentRunAdmitted,
 type AgentRunCancelled} from './admit';
export {AGENT_SUBJECTS,SUBJECT_KINDS,subjectDeclaration,type SubjectDeclaration,type SubjectField,type SubjectKind} from './subjects';
export {AgentRunFault,AgentStepRefused,agentCommitKey,inputSubjects,narrowedContext,outputSubjectsOf,runAgentUnit,writeRunOutcome,type AgentPlanner,
 type AgentPlannerFactory,type AgentRunOptions,type AgentRunResult,type AgentRunUnit,type AgentStepView,type PlannerDecision,type PlannerInput,type PlannerLast,
 type PlannerResumed} from './runner';
export {AGENT_RUN_JOB_KIND,agentRunHandler,plannerRouter} from './handler';
export {AGENT_HANDLES,AGENT_HANDLE_INPUTS,AgentHandleLimitError,HANDLE_REFUSALS,HandleTable,PLACEHOLDER_PATTERN,declaredHandle,handleInputsOf,handleTag,
 holdsPlaceholder,holdsRawId,resolveDecision,type DecisionResolved,type HandleRefusal,type HandleResolved} from './handles';
export {GOAL_CHANGES,goalFence,goalProjection,goalView,storedGoalOf,type RunGoal} from './goal';
export {procedurePlanner,procedureStep} from './procedure-planner';
export {DURATION_TYPES,GOAL_INTENTS,HANDLE_KINDS,HANDLE_MAX_PER_UNIT,HANDLE_PATTERN,PLANNER_KINDS,PlannerInvalid,PlannerRefused,PlannerUnavailable,RAW_ID_PATTERN,
 type GoalDurationType,type GoalIntent,type HandleKind,type PlannerGoalView,type PlannerKind,type StoredGoal} from './planner-contract';
