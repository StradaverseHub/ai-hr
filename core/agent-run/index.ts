/** AI-native rebuild, slice S4 — named agents, agent mandates and the multi-step runner
 * (docs/adr/2026-12-14-ai-native-rebuild.md, S4 addendum and build adjustments). Dormant: the kind is not registered
 * (S7), AGENT_DO_IT_ENABLED is false and the database release gate for "do it" is off.
 *
 *  - ./agents.ts   the closed list of agents, skills and what each skill may touch;
 *  - ./grant.ts    create and retire an agent; grant an agent mandate;
 *  - ./subjects.ts whose records each agent-offered contract names (the runner's subject checks);
 *  - ./admit.ts    admit a run with its job; the resume tick; the grantor's stop;
 *  - ./runner.ts   one unit of a run: claim, plan, run, record; outcome records;
 *  - ./handler.ts  the `ai_agent_run` bulk-job kind. */
export {AGENTS,AGENT_DO_IT_ENABLED,NEVER_AN_AGENT_SKILL,agentByKey,agentSkill,skillUse,type AgentDefinition,type AgentSkill} from './agents';
export {AgentGrantError,createAgent,grantAgentMandate,retireAgent,type AgentMandateGrant} from './grant';
export {AgentRunAdmissionError,admitAgentRun,cancelAgentRun,runAgentResumeTick,type AgentResumeDue,type AgentResumeTick,type AgentRunAdmission,type AgentRunAdmitted,
 type AgentRunCancelled} from './admit';
export {AGENT_SUBJECTS,SUBJECT_KINDS,subjectDeclaration,type SubjectDeclaration,type SubjectField,type SubjectKind} from './subjects';
export {AgentRunFault,AgentStepRefused,agentCommitKey,inputSubjects,narrowedContext,outputSubjectsOf,runAgentUnit,writeRunOutcome,type AgentPlanner,type AgentRunOptions,
 type AgentRunResult,type AgentRunUnit,type PlannerDecision,type PlannerInput,type PlannerResumed} from './runner';
export {AGENT_RUN_JOB_KIND,agentRunHandler} from './handler';
