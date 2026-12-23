/** Closed SOURCE-OWNED contract registry. No custom descriptor/prompt/review flag is accepted. */
import {ASSISTANT_PRIVATE_CONTRACT,capturePrivateAssistantTask,fingerprintPrivateAssistantTask} from './provider-assistant-policy';
import {SNAPSHOT_ANALYSIS_CONTRACT,SNAPSHOT_ANALYSIS_DESCRIPTOR} from './provider-snapshot-policy';
import {getProviderWorkloadDescriptor} from './provider-workload-policy';
import type {AiFeatureId} from './features';
import type {PrivateTaskDescriptor} from './provider-task-contract';
import {privatePolicyRefusal} from './provider-policy-shape';
import {TERAS_HARNESS_CONTRACT,TERAS_HARNESS_DESCRIPTOR} from './teras-harness-policy';
import {AGENT_PLANNER_CONTRACT,AGENT_PLANNER_DESCRIPTOR} from './agent-planner-policy';
import {ASK_PAGE_CONTRACT,ASK_PAGE_DESCRIPTOR} from './ask-page-policy';
export function privateTaskDescriptor(contractId:string,feature:AiFeatureId,source:unknown):PrivateTaskDescriptor{
 if(contractId===SNAPSHOT_ANALYSIS_CONTRACT){if(!SNAPSHOT_ANALYSIS_DESCRIPTOR.features.includes(feature))return privatePolicyRefusal();return SNAPSHOT_ANALYSIS_DESCRIPTOR;}
 if(contractId===ASSISTANT_PRIVATE_CONTRACT){
  const captured=capturePrivateAssistantTask(source),operation=Array.isArray(captured.args.system)?'conversation':'draft';
  if(feature!==(operation==='conversation'?'hr_assistant':'module_agent_planning'))return privatePolicyRefusal();
  return Object.freeze({features:[feature],operation,fingerprint:fingerprintPrivateAssistantTask,capture:capturePrivateAssistantTask});
 }
 // ADR-0169 §5.1 (owner sign-off 2 November 2026): one Noveri conversation turn's model request.
 if(contractId===TERAS_HARNESS_CONTRACT){if(!TERAS_HARNESS_DESCRIPTOR.features.includes(feature))return privatePolicyRefusal();return TERAS_HARNESS_DESCRIPTOR;}
 // AI-native S7: one agent planner step. Declared only: no approval record, so the gateway refuses every send as unreviewed.
 if(contractId===AGENT_PLANNER_CONTRACT){if(!AGENT_PLANNER_DESCRIPTOR.features.includes(feature))return privatePolicyRefusal();return AGENT_PLANNER_DESCRIPTOR;}
 // AI-native P2-7: one floating-chat turn on the five fixed tools. Declared only: no approval record, so the gateway refuses
 // every send as unreviewed, and the chat answers through the old path (core/teras-wiring/turn.ts).
 if(contractId===ASK_PAGE_CONTRACT){if(!ASK_PAGE_DESCRIPTOR.features.includes(feature))return privatePolicyRefusal();return ASK_PAGE_DESCRIPTOR;}
 const descriptor=getProviderWorkloadDescriptor(contractId);
 if(!descriptor||!descriptor.features.includes(feature))return privatePolicyRefusal();return descriptor;
}
