/** AI-native rebuild, slice S4 — the named agents, their skills and what each skill may touch
 * (docs/adr/2026-12-14-ai-native-rebuild.md, S4 addendum, sections 1 and 2, with its build adjustments).
 *
 * A closed list. An agent's skill names the tool contracts its runs may use, by effect, and whose records they may
 * concern (`subject`). A mandate freezes the skill's change contracts at their revisions when it is granted
 * (`name@revision`); the database checks each change against that frozen list (app.ai_agent_mandate_covers, 9520), and
 * the runner refuses any tool a skill does not declare before anything runs. Phase 0 (owner decision 4): no skill names
 * a decision contract, so "send to approver" stays unreachable.
 *
 * `subject: 'self'`: every record a step names or a read returns (an employment, a leave request or a cancellation, by
 * the contract's declared subjects in ./subjects.ts) must be the grantor's own, in the run's company. The runner checks
 * the input before a step and a read's output after it, and fails closed: a contract with no subject declaration is
 * never offered. `leave.own_credit_history` is not a read of this skill: it answers for every employment of the person
 * and names no field that ties a row to a company (runner review of 15 December 2026, blocker 1).
 *
 * Dormant twice (build adjustment 4): AGENT_DO_IT_ENABLED is false, and the database release gate
 * (app.ai_agent_release_gate) is off. Turning either on is an owner decision with its own change. */
import {subjectDeclaration} from './subjects';

export const AGENT_DO_IT_ENABLED=false as const;

export type AgentSkillSubject='self';
export type AgentSkill=Readonly<{
 /** `<agent>.<skill>`, as app.ai_agent_run.skill_key. */
 key:string;
 reads:readonly string[];
 previews:readonly string[];
 changes:readonly string[];
 subject:AgentSkillSubject;
 /** The roles whose grant covers a company for this skill's mandate (never super_admin). */
 grantRoles:readonly ('hr_admin'|'manager'|'employee')[];
}>;
export type AgentDefinition=Readonly<{key:string;skills:readonly AgentSkill[]}>;

export const AGENTS:readonly AgentDefinition[]=Object.freeze([
 Object.freeze({key:'leave',skills:Object.freeze([Object.freeze({
  key:'leave.apply_for_me',
  reads:Object.freeze(['leave.balance']),
  previews:Object.freeze(['leave.preview_application']),
  changes:Object.freeze(['leave.apply','leave.cancel_own_request','leave.edit_own_request','leave.request_cancellation']),
  subject:'self' as const,
  grantRoles:Object.freeze(['employee','manager','hr_admin'] as const),
 })])}),
]);
/** Contracts no agent skill may ever name in phase 0: they decide for someone else or change a team's controls. */
export const NEVER_AN_AGENT_SKILL:readonly string[]=Object.freeze(['leave.decide_request','leave.set_team_minimum']);

export function agentByKey(key:string):AgentDefinition|undefined{return AGENTS.find(agent=>agent.key===key);}
export function agentSkill(skillKey:string):AgentSkill|undefined{
 for(const agent of AGENTS)for(const skill of agent.skills)if(skill.key===skillKey)return skill;
 return undefined;
}
/** What a skill lets a run do with a contract: the fixed tool it is used through, or null (refused before it runs). */
export function skillUse(skill:AgentSkill,contract:string):'read'|'preview'|'run'|null{
 if(NEVER_AN_AGENT_SKILL.includes(contract)||!subjectDeclaration(contract))return null;
 if(skill.reads.includes(contract))return 'read';
 if(skill.previews.includes(contract))return 'preview';
 if(skill.changes.includes(contract))return 'run';
 return null;
}
