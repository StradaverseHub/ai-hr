import {Suspense} from 'react';
import {getTranslations} from 'next-intl/server';
import type {SessionContext} from '@/db/client';
import {readTodayAgentRuns,type TodayAgentRun} from '@/core/agent-run';
import {isOpenRun} from '@/components/agent-helpers/run-words';
import {PanelBoundary} from './employee/panel-boundary';
import {PanelNote} from './employee/panel';
import {TodayAgentRuns,type TodayRunItem} from './agent-runs';

/** AI-native S7: "Your AI helpers" on every Today (ADR 2026-12-14, S7 addendum section 6). One statement
 * (`ai_agent_run_today`, the caller's own runs only), beside the other panels in its own error and Suspense boundary, so
 * it never holds back or breaks the rest of the page. Nothing is drawn when the reader returns no run. */
export function TodayAgentRunsSlot({session}:{session:SessionContext}){
 if(!session.userId||session.agent)return null;
 return <PanelBoundary fallback={<AgentRunsUnavailable/>}><Suspense fallback={null}><AgentRunsSection session={session}/></Suspense></PanelBoundary>;
}

async function AgentRunsUnavailable(){
 const t=await getTranslations('agentHelpers');
 return <PanelNote>{t('today.unavailable')}</PanelNote>;
}

export const todayRunItem=(run:TodayAgentRun):TodayRunItem=>Object.freeze({runId:run.runId,state:run.state,reason:run.reason,
 waiting:run.state==='awaiting_human'&&!!run.waitingReviewId&&!!run.card,
 goal:run.goal?Object.freeze({intent:run.goal.intent,startDate:run.goal.startDate,endDate:run.goal.endDate,leaveTypeName:run.goal.leaveTypeName}):null});

/** Open runs first, each group in the reader's own order (open ones newest first, finished ones most recently finished
 * first: core/agent-run/today.ts). */
export function orderedTodayRuns(runs:readonly TodayAgentRun[]):readonly TodayRunItem[]{
 return [...runs.filter(run=>isOpenRun(run.state)),...runs.filter(run=>!isOpenRun(run.state))].map(todayRunItem);
}

async function AgentRunsSection({session}:{session:SessionContext}){
 let runs:readonly TodayAgentRun[];
 try{runs=await readTodayAgentRuns(session);}
 catch{return <AgentRunsUnavailable/>;}
 if(!runs.length)return null;
 return <TodayAgentRuns runs={orderedTodayRuns(runs)}/>;
}
