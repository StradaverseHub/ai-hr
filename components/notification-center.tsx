'use client';

import { ActionButton } from '@/components/ui/action-button';
import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import Link from '@/components/intent-link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { rewardDue, rewardDueDay, REWARD_DUE_TONE_CLASS } from '@/packs/rewards/index';
import { todayInKualaLumpur } from '@/lib/hr-date';
import {parseBulkJobNoticeKey} from '@/lib/bulk-job';
import {parseSubmissionNotice} from '@/lib/payroll-txn-submission-model';
import { useIsMonolith } from '@/components/ui-theme-context';
import {useShellApprovalFacts} from '@/components/shell-approval-facts';
import { Bell, Search } from 'lucide-react';
import { markAllNotificationsReadAction, markNotificationReadAction } from '@/app/notification-actions';
import type { NotificationRow as StoredNotificationRow } from '@/core/notifications';
import type { BellNotifications } from '@/lib/bell-notifications';
type NotificationRow=Pick<StoredNotificationRow,'id'|'title'|'body'|'severity'|'linkPath'|'createdAt'|'readAt'>&Partial<Pick<StoredNotificationRow,'kind'>>;
import type { PendingTaskItem as ApprovalTaskItem } from '@/core/approvals-inbox';
export type NotificationTaskQueueLink={href:string;label:string;count:number};
export type NotificationTaskItem=ApprovalTaskItem | (Omit<ApprovalTaskItem,'kind'|'createdAt'>&{kind:'onboarding'|'probation'|'contract_staff'|'lifecycle_email';createdAt?:undefined;actionLabel?:string});
import type { ApprovalHistoryItem } from '@/lib/approval-history';

/**
 * Topbar notification center (ADR-0034 34-3; 3-tab redesign, feedback 1514d366). One bell for every
 * role, opening a segmented 3-tab panel:
 *   • Notification — informational updates (unread, non-action), with the unread badge + mark-as-read.
 *   • Task — everything awaiting the viewer's action: the live approvals queue (leave, claims,
 *     corrections, travel, profile changes, resignations, reviews — RLS/role-scoped server-side) plus
 *     severity-'action' notifications; clicking deep-links to the page where the user acts. A decided
 *     approval drops off the queue and surfaces in History via the approval-history read.
 *   • History — read notifications merged with recent approval decisions (canApprove viewers),
 *     searchable, never affecting the unread count.
 * Same framework for Employee / Manager / HR Admin — only the data each role's reads return differs.
 */
const sevDot: Record<string, string> = { info: 'bg-sky-500', action: 'bg-indigo-500', warning: 'bg-rose-500' };

const actionBadge: Record<string, string> = {
  rejected: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
  terminated: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
};

type TabKey = 'notifications' | 'tasks' | 'history';

/** Subtle light selected-tab colours per the spec: blue / orange-amber / grey. */
const selectedTabCls: Record<TabKey, string> = {
  notifications: 'bg-sky-100 text-sky-900 dark:bg-sky-500/15 dark:text-sky-300',
  tasks: 'bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300',
  history: 'bg-zinc-200/80 text-zinc-900 dark:bg-zinc-500/20 dark:text-zinc-200',
};

function relTime(d: Date): string {
  // A task dated in the future (an agency contract's end date) has no "time ago": show nothing rather than "now".
  if (d.getTime() > Date.now() + 60_000) return '';
  const s = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (s < 60) return 'now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const days = Math.floor(h / 24);
  if (days < 7) return `${days}d`;
  return `${Math.floor(days / 7)}w`;
}

/** Support Tickets notice kinds (core/notification-registry.ts supportTicketRecipes) → their message keys. */
const SUPPORT_TICKET_NOTICE_KEYS={
  'support.desk-new':'deskNew','support.desk-reply':'deskReply','support.desk-reopened':'deskReopened',
  'support.ticket-replied':'replied','support.ticket-info-requested':'infoRequested','support.ticket-resolved':'resolved',
  'support.ticket-closed':'closed','support.ticket-reopened':'reopened',
} as const;

export function NotificationCenter({
  unread:shellUnread,
  items:shellItems,
  tasks:baseTasks = [],
  taskNotifications:shellTaskNotifications = [],
  notificationTaskCount:shellNotificationTaskCount,
  taskQueueLinks = [],
  taskCount:shellTaskCount = 0,
  claimTaskCount:baseClaimTaskCount=0,
  claimPreviewRevision,
  readItems:shellReadItems = [],
  canApprove = false,
}: {
  /** Unread informational (non-action) notifications — the Notification tab badge. */
  unread: number;
  /** The Notification tab list — unread, non-action. */
  items: NotificationRow[];
  /** The live approvals queue awaiting the viewer's decision. */
  tasks?: NotificationTaskItem[];
  /** Unread severity-'action' notifications — "complete this" items outside the approvals queue. */
  taskNotifications?: NotificationRow[];
  /** Exact unread severity-'action' count included in taskCount (defaults to the bounded list's length). */
  notificationTaskCount?: number;
  /** Full native owner queues, with exact counts independent of their bounded bell previews. */
  taskQueueLinks?:NotificationTaskQueueLink[];
  /** Full open-task count (queue + action notices) — the Task tab badge. */
  taskCount?: number;
  /** Exact claim total when the shell supplies a bounded preview. */
  claimTaskCount?:number;
  /** Present when the authenticated shell loads the Claims rows on demand. */
  claimPreviewRevision?:string;
  /** Read notifications — the History tab's "past notifications" half. */
  readItems?: NotificationRow[];
  canApprove?: boolean;
}) {
  // ADR 0181 decision 4: a mark-read returns the bell's fresh notification half (app/notification-actions.ts) instead
  // of redrawing the app frame. It applies until the shell renders new props (a navigation, scope change or reload).
  const shellBell=useMemo<BellNotifications>(()=>({unread:shellUnread,items:shellItems,taskNotifications:shellTaskNotifications,
    notificationTaskCount:shellNotificationTaskCount??shellTaskNotifications.length,readItems:shellReadItems}),
  [shellUnread,shellItems,shellTaskNotifications,shellNotificationTaskCount,shellReadItems]);
  const [refreshedBell,setRefreshedBell]=useState<{shell:BellNotifications;bell:BellNotifications}>();
  const bell=refreshedBell?.shell===shellBell?refreshedBell.bell:shellBell;
  const {unread,items,taskNotifications,readItems}=bell;
  // The shell's task count includes its notification share; swap in the refreshed share.
  const baseTaskCount=shellTaskCount-shellBell.notificationTaskCount+bell.notificationTaskCount;
  const approvals=useShellApprovalFacts()?.result;
  const tasksKnown=!approvals||approvals.state==='ready';
  const tasks=useMemo(()=>approvals?.state==='ready'?[...approvals.items,...baseTasks]:baseTasks,[approvals,baseTasks]);
  const taskCount=approvals?.state==='ready'?baseTaskCount+approvals.total:baseTaskCount;
  const claimTaskCount=approvals?.state==='ready'?approvals.claimTotal:baseClaimTaskCount;
  const t = useTranslations('notifications');
  const locale = useLocale();
  const tH = useTranslations('approvalHistory');
  const tCommon = useTranslations('common');
  const tLoad = useTranslations('commandBar');
  const tApprovals=useTranslations('approvals');
  const tGreeting=useTranslations('employeeHome.greetingNotification');
  const tLetter=useTranslations('letters.notifications');
  // AI v2 Phase 2 hardening: the automatic payroll cut-off reminder is stored as message keys (core/notifications.ts) and
  // read here in the reader's own language.
  const tReminder=useTranslations('payrollReadiness.reminder');
  const reminderText=useCallback((item:NotificationRow)=>{
    if(item.kind!=='teras-loop.cut-off-reminder')return null;
    const title=/^payrollReadiness\.reminder\.(title\.(?:lead5|lead2|lead1|soon))$/.exec(item.title),body=/^payrollReadiness\.reminder\.(body\.(?:own|approvals|both))$/.exec(item.body);
    return title&&body?{title:tReminder(title[1]),body:tReminder(body[1])}:null;
  },[tReminder]);
  // Shared bulk-job kernel completion notice (core/notification-registry.ts 'bulk-job.finished'): exact keys only.
  const tBulk=useTranslations('bulkJobs.notification');
  const bulkJobText=useCallback((item:NotificationRow)=>{
    if(item.kind!=='bulk-job.finished')return null;
    const title=parseBulkJobNoticeKey(item.title),body=parseBulkJobNoticeKey(item.body);
    return title&&body&&title.part==='title'&&body.part==='body'&&title.group===body.group&&title.outcome===body.outcome
      ?{title:tBulk(`${title.group}.${title.outcome}.title`),body:tBulk(`${body.group}.${body.outcome}.body`)}:null;
  },[tBulk]);
  // 6e7d2d2f plan point 7: Transaction Submission notices store a title KEY and a "reference · pay month" body.
  const tSubmission=useTranslations('payroll.transactionSubmission.notification');
  const submissionText=useCallback((item:NotificationRow)=>{
    const parsed=typeof item.kind==='string'?parseSubmissionNotice(item.kind,item.title,item.body):null;
    return parsed?{title:tSubmission(`${parsed.key}.title`),body:parsed.company?tSubmission('bodyWithCompany',{reference:parsed.reference,period:parsed.period,company:parsed.company}):parsed.period?tSubmission('body',{reference:parsed.reference,period:parsed.period}):tSubmission('bodyNoPeriod',{reference:parsed.reference})}:null;
  },[tSubmission]);
  const tReviewPlans=useTranslations('rewardsReviewPlans');
  const tRewardsConfig=useTranslations('rewardsConfig.actions');
  // Review Plans recipes store fixed message keys. Translate only the exact kind/key contract; company/year
  // identity text on the new-company notice remains the stored body, never a translation expression.
  const reviewPlanText=useCallback((item:NotificationRow)=>{
    if(item.kind==='rewards.plan-company-added'&&item.title==='rewardsReviewPlans.newCompanyTitle')return{title:tReviewPlans('newCompanyTitle'),body:item.body};
    if(item.kind==='rewards.plan-rebound'&&item.title==='rewardsReviewPlans.rebindNotificationTitle'&&item.body==='rewardsReviewPlans.rebindNotificationBody')return{title:tReviewPlans('rebindNotificationTitle'),body:tReviewPlans('rebindNotificationBody')};
    // 6ea6a6fc: "[Company] [year] review cancelled by Group Rewards". The body stores company · year · role code; the
    // company and year are passed as plain values, the role as its own label.
    const cancelled=item.kind==='rewards.review-cancelled'&&item.title==='rewardsConfig.actions.cancelNotificationTitle'?/^([^\n]*) · (\d{4}) · (gr|ctro|hr_admin)$/.exec(item.body):null;
    if(cancelled)return{title:tRewardsConfig('cancelNotificationTitle',{company:cancelled[1],year:cancelled[2],by:tRewardsConfig(`cancelledByRole.${cancelled[3] as 'gr'|'ctro'|'hr_admin'}`)}),body:tRewardsConfig('cancelNotificationBody')};
    return null;
  },[tReviewPlans,tRewardsConfig]);
  // 773bab8f Support Tickets: a fixed kind → key contract; the body is the Ticket ID (TKT-YYYY-NNNNNN), passed as a value.
  const tSupport=useTranslations('supportTickets.notifications');
  const supportTicketText=useCallback((item:NotificationRow)=>{
    const key=SUPPORT_TICKET_NOTICE_KEYS[item.kind as keyof typeof SUPPORT_TICKET_NOTICE_KEYS];
    if(!key||item.title!==`supportTickets.notifications.${key}.title`||!/^(TKT-\d{4}-\d{6,})?$/.test(item.body))return null;
    return {title:tSupport(`${key}.title`),body:tSupport(`${key}.body`,{ticketNo:item.body})};
  },[tSupport]);
  const notificationText=useCallback((item:NotificationRow)=>reminderText(item)??bulkJobText(item)??submissionText(item)??reviewPlanText(item)??supportTicketText(item)??(item.kind==='employee-home.greeting'
    &&item.title==='employeeHome.greetingNotification.title'&&item.body==='employeeHome.greetingNotification.body'
    ?{title:tGreeting('title'),body:tGreeting('body')}:typeof item.kind==='string'&&item.body==='letters.notifications.body'&&item.title==='letters.notifications.'+item.kind.slice(7)&&['letter.approval','letter.approvalReminder','letter.escalation','letter.issued','letter.acknowledgementReminder','letter.returned','letter.rejected','letter.approved','letter.acknowledged','letter.signed','letter.created'].includes(item.kind)
    ?{title:tLetter(item.kind.slice(7)),body:tLetter('body')}:{title:item.title,body:item.body}),[tGreeting,tLetter,reminderText,bulkJobText,submissionText,reviewPlanText,supportTicketText]);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<TabKey>('notifications');
  const [query, setQuery] = useState('');
  const [approvalHistory, setApprovalHistory] = useState<ApprovalHistoryItem[] | 'unavailable' | null>(null);
  const loadApprovalHistory = open && tab === 'history' && canApprove;

  useEffect(() => {
    if (!loadApprovalHistory) return;
    const controller = new AbortController();
    void fetch('/api/notifications/approval-history', {
      cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
    }).then(response => {
      if (!response.ok) throw new Error('Approval history unavailable');
      return response.json() as Promise<ApprovalHistoryItem[]>;
    }).then(items => {
      if (!controller.signal.aborted) setApprovalHistory(items);
    }).catch(() => {
      if (!controller.signal.aborted) setApprovalHistory('unavailable');
    });
    return () => controller.abort();
  }, [loadApprovalHistory]);

  const [claimPreview, setClaimPreview] = useState<{
    revision: string;
    result: { items: ApprovalTaskItem[]; total: number } | 'unavailable';
  } | null>(null);
  const loadClaimPreview = tasksKnown && open && tab === 'tasks' && Boolean(claimPreviewRevision);
  const claimPreviewResult = tasksKnown && claimPreview?.revision === claimPreviewRevision ? claimPreview?.result : undefined;

  useEffect(() => {
    if (!loadClaimPreview || !claimPreviewRevision) return;
    const controller = new AbortController();
    void fetch('/api/notifications/claim-tasks', {
      cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
    }).then(response => {
      if (!response.ok) throw new Error('Claim tasks unavailable');
      return response.json() as Promise<{ items: ApprovalTaskItem[]; total: number }>;
    }).then(result => {
      if (!controller.signal.aborted) setClaimPreview({ revision: claimPreviewRevision, result });
    }).catch(() => {
      if (!controller.signal.aborted) setClaimPreview({ revision: claimPreviewRevision, result: 'unavailable' });
    });
    return () => controller.abort();
  }, [loadClaimPreview, claimPreviewRevision]);

  const [marking, start] = useTransition();

  // A failed re-read (null) falls back to refreshing the route, as every mark-read did before.
  const applyBell = (fresh: BellNotifications | null) => { if (fresh) setRefreshedBell({ shell: shellBell, bell: fresh }); else router.refresh(); };
  const markRead = (id: string) => start(async () => { applyBell(await markNotificationReadAction(id)); });
  const markAll = () => start(async () => { applyBell(await markAllNotificationsReadAction()); });

  // ── Task tab: merge the approvals queue with the action notifications, newest first. ──
  const taskEntries = useMemo(() => {
    const claimRows = claimPreviewResult && claimPreviewResult !== 'unavailable' ? claimPreviewResult.items : [];
    const entries: ({ type: 'queue'; at: number|null; item: NotificationTaskItem } | { type: 'notif'; at: number; item: NotificationRow })[] = [
      ...[...tasks, ...claimRows].map((item) => ({ type: 'queue' as const, at: item.createdAt ? Date.parse(item.createdAt) : null, item })),
      ...taskNotifications.map((item) => ({ type: 'notif' as const, at: new Date(item.createdAt).getTime(), item })),
    ];
    // Keep genuine recorded instants newest first. Undated queue entries follow in stable ID order.
    return entries.sort((a, b) => {
      if (a.at === null) return b.at === null ? a.item.id.localeCompare(b.item.id) : 1;
      if (b.at === null) return -1;
      if (a.at !== b.at) return b.at - a.at;
      if (a.type === 'queue' && b.type === 'queue') {
        return a.item.kind.localeCompare(b.item.kind) || a.item.id.localeCompare(b.item.id);
      }
      return 0;
    });
  }, [tasks, taskNotifications, claimPreviewResult]);
  const availableClaimCount = claimPreviewResult && claimPreviewResult !== 'unavailable' ? claimPreviewResult.total : claimTaskCount;
  const shownClaimCount = claimPreviewResult && claimPreviewResult !== 'unavailable'
    ? claimPreviewResult.items.length : tasks.filter(task => task.kind === 'claim').length;

  // ── History tab: read notifications + approval decisions, merged newest first, searchable. ──
  const historyEntries = useMemo(() => {
    const entries: ({ type: 'notif'; at: number; text: string; item: NotificationRow } | { type: 'decision'; at: number; text: string; item: ApprovalHistoryItem })[] = [
      ...readItems.map((item) => ({
        type: 'notif' as const,
        at: new Date(item.createdAt).getTime(),
        text: `${notificationText(item).title} ${notificationText(item).body}`.toLowerCase(),
        item,
      })),
      ...(canApprove && Array.isArray(approvalHistory) ? approvalHistory : []).map((item) => ({
        type: 'decision' as const,
        at: Date.parse(item.occurredAt),
        text: `${item.moduleKey} ${item.subjectName ?? ''} ${item.deciderName ?? ''} ${item.actionKey}`.toLowerCase(),
        item,
      })),
    ];
    const q = query.trim().toLowerCase();
    return entries.filter((e) => (q ? e.text.includes(q) : true)).sort((a, b) => b.at - a.at);
  }, [readItems, approvalHistory, canApprove, query, notificationText]);

  const notifRow = (n: NotificationRow) => {
    const copy=notificationText(n);
    const onClick = () => {
      if (!n.readAt) markRead(n.id);
      setOpen(false);
    };
    const inner = (
      <div className="flex gap-2.5 px-4 py-2.5">
        <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : (sevDot[n.severity] ?? 'bg-sky-500')}`} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className={`truncate text-sm ${n.readAt ? 'text-muted-foreground' : 'font-medium text-foreground'}`}>{copy.title}</span>
            <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{relTime(new Date(n.createdAt))}</span>
          </div>
          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{copy.body}</p>
        </div>
      </div>
    );
    return (
      <li key={`n-${n.id}`} className={n.readAt ? '' : 'bg-primary/5'}>
        {n.linkPath ? (
          <Link prefetchOnIntentOnly href={n.linkPath} onClick={onClick} className="block hover:bg-accent">
            {inner}
          </Link>
        ) : (
          <button type="button" onClick={onClick} className="block w-full text-left hover:bg-accent">
            {inner}
          </button>
        )}
      </li>
    );
  };

  // Board f25224d0 (Reward Desk v42 bell): "Company 03 is waiting on you", the review on the second line and the due chip
  // of the step it waits at. The facts come from the Rewards task owner; nothing is computed here but the chip's days.
  const rewardTaskRow = (task: NotificationTaskItem & { reward: NonNullable<ApprovalTaskItem['reward']> }) => {
    const due = rewardDue(task.reward.due, todayInKualaLumpur());
    return <li key={`t-${task.id}`} data-reward-task>
      <Link prefetchOnIntentOnly href={task.linkPath} onClick={() => setOpen(false)} className="block hover:bg-accent">
        <div className="flex gap-2.5 px-4 py-2.5">
          <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${task.reward.returned ? 'bg-amber-500' : 'bg-red-600'}`} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-sm font-medium text-foreground">{t(task.reward.returned ? 'task.rewardReviewReturned' : 'task.rewardReviewWaiting', { company: task.reward.company })}</span>
              {task.createdAt && <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{relTime(new Date(task.createdAt))}</span>}
            </div>
            {task.subjectName && <p className="mt-0.5 truncate text-xs text-muted-foreground">{task.subjectName}</p>}
            {due && <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${REWARD_DUE_TONE_CLASS[due.tone]}`}>
              {t('rewardDue.chip', { day: rewardDueDay(due.due, locale), relative: t(`rewardDue.${due.days < 0 ? 'overdue' : due.days === 0 ? 'today' : due.days === 1 ? 'tomorrow' : 'inDays'}`, { count: Math.abs(due.days) }) })}
            </span>}
          </div>
        </div>
      </Link>
    </li>;
  };
  const taskQueueRow = (task: NotificationTaskItem) => 'reward' in task && task.reward ? rewardTaskRow(task as NotificationTaskItem & { reward: NonNullable<ApprovalTaskItem['reward']> }) : (
    <li key={`t-${task.id}`}>
      <Link prefetchOnIntentOnly href={task.linkPath} onClick={() => setOpen(false)} className="block hover:bg-accent">
        <div className="flex gap-2.5 px-4 py-2.5">
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-amber-500" />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-sm font-medium text-foreground">
                {'actionLabel' in task&&task.actionLabel?task.actionLabel:t(`task.${task.kind}` as 'task.leave')}
              </span>
              {task.createdAt && <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{relTime(new Date(task.createdAt))}</span>}
            </div>
            {task.subjectName && <p className="mt-0.5 truncate text-xs text-muted-foreground">{task.subjectName}</p>}
          </div>
        </div>
      </Link>
    </li>
  );

  const decisionRow = (h: ApprovalHistoryItem) => (
    <li key={`h-${h.id}`} className="px-4 py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-sm font-medium text-foreground">
          {tH(`module.${h.moduleKey}` as 'module.leave')}
          {h.subjectName ? ` · ${h.subjectName}` : ''}
        </span>
        <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
          {relTime(new Date(h.occurredAt))}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
        <span
          className={`inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-medium ${actionBadge[h.actionKey] ?? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'}`}
        >
          {tH(`actionLabel.${h.actionKey}` as 'actionLabel.approved')}
        </span>
        <span>{h.isAuto ? tH('systemAutomatic') : (h.deciderName ?? '—')}</span>
      </div>
      {!h.isAuto && h.onBehalfOfName && (
        <p className="mt-0.5 text-xs text-muted-foreground">
          {tH('onBehalfOf', { name: h.onBehalfOfName })}
        </p>
      )}
    </li>
  );

  // ── Bell badge (feedback f71dcafd): ONE combined count, so the old unread + task bubbles can no
  // longer collide on the same 36px button. The per-tab pills below keep the two figures separate. ──
  const total = unread + (tasksKnown?taskCount:0);
  // r398 — Monolith's top line shows the count as mono text, the number in signal-text (README §3).
  const monolith = useIsMonolith();

  const tabBtn = (key: TabKey, label: string, count?: number) => (
    <button
      type="button"
      onClick={() => {
        if (key === 'history' && key !== tab) setApprovalHistory(null);
        if (key === 'tasks' && key !== tab) setClaimPreview(null);
        setTab(key);
      }}
      aria-pressed={tab === key}
      className={`flex items-center justify-center gap-1 rounded-md px-1 py-1.5 text-xs font-semibold transition-colors ${
        tab === key ? selectedTabCls[key] : 'text-muted-foreground hover:text-foreground'
      }`}
    >
      <span className="truncate">{label}</span>
      {count != null && count > 0 && (
        <span className="inline-flex min-w-[16px] items-center justify-center rounded-full bg-foreground/10 px-1 text-[10px] font-semibold tabular-nums leading-4">
          {count > 99 ? '99+' : count}
        </span>
      )}
    </button>
  );

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          if (!open) {
            setApprovalHistory(null);
            setClaimPreview(null);
          }
          setOpen(!open);
        }}
        aria-label={tasksKnown?t('ariaBell', { total, unread, tasks: taskCount }):t('aria',{count:unread})}
        className="relative inline-flex size-9 items-center justify-center min-h-11 max-sm:min-w-11 rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground monolith:w-auto monolith:gap-1.5 monolith:rounded-none monolith:px-1 monolith:font-mono monolith:text-[11px] monolith:uppercase monolith:tracking-[0.12em] monolith:text-mid monolith:hover:bg-transparent monolith:hover:text-ink"
      >
        {monolith ? (
          // The button's aria-label carries the full count; this text is its visible form.
          <span aria-hidden className="whitespace-nowrap">
            <span className={total > 0 ? 'tabular-nums text-signal-text' : 'tabular-nums'}>{total > 99 ? '99+' : total}</span>{' '}
            {/* Below sm only the number shows: a phone's top line cannot carry the word as well. */}
            <span className="hidden sm:inline">{t('countWord', { count: total })}</span>
          </span>
        ) : (
          <>
            <Bell className="size-[18px]" />
            {total > 0 && (
              <span className="absolute right-1 top-1 inline-flex min-w-[16px] items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold leading-[15px] text-primary-foreground">
                {total > 99 ? '99+' : total}
              </span>
            )}
          </>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />
          {/* Capped to the window and laid out as a column: on a short screen the list shrinks and scrolls instead of
              running past the bottom, where the overflow-hidden body can never scroll to it. */}
          <div className="fixed right-3 z-50 mt-2 flex max-h-[calc(100dvh-6rem)] w-[22rem] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-[var(--shadow-card)] lg:absolute lg:right-0">
            {/* Segmented tab bar — one style for every role; only the data behind each tab differs. */}
            <div className="border-b border-border px-3 pb-2 pt-2.5">
              <div className="grid grid-cols-3 gap-1 rounded-lg bg-muted/60 p-1">
                {tabBtn('notifications', t('tabNotifications'), unread)}
                {tabBtn('tasks', t('tabTasks'), tasksKnown?taskCount:undefined)}
                {tabBtn('history', t('tabHistory'))}
              </div>
            </div>

            {tab === 'notifications' && (
              <>
                {unread > 0 && (
                  <div className="flex justify-end border-b border-border px-4 py-1.5">
                    <ActionButton guardNavigation type="button" onClick={markAll} aria-busy={marking} disabled={marking} className="text-xs font-medium text-primary hover:underline">
                      {t('markAllRead')}
                    </ActionButton>
                  </div>
                )}
                {items.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t('empty')}</p>
                ) : (
                  <ul className="max-h-[22rem] divide-y divide-border overflow-y-auto">{items.map(notifRow)}</ul>
                )}
              </>
            )}

            {tab==='tasks' && (approvals?.state==='pending'||(loadClaimPreview && !claimPreviewResult)) && (
              <p role="status" className="px-4 py-2 text-sm text-muted-foreground">{tCommon('loading')}</p>
            )}
            {tab==='tasks' && (approvals?.state==='unavailable'||(loadClaimPreview && claimPreviewResult === 'unavailable')) && (
              <p role="alert" className="px-4 py-2 text-sm text-muted-foreground">{tLoad('loadError')}</p>
            )}
            {tab === 'tasks' &&
              (taskEntries.length === 0 ? (
                tasksKnown && (!loadClaimPreview || (claimPreviewResult && claimPreviewResult !== 'unavailable')) &&
                <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t('tasksEmpty')}</p>
              ) : (
                <ul className="max-h-[22rem] divide-y divide-border overflow-y-auto">
                  {taskEntries.map((e) => (e.type === 'queue' ? taskQueueRow(e.item) : notifRow(e.item)))}
                </ul>
              ))}

            {tab==='tasks'&&taskQueueLinks.length>0&&<nav aria-label={t('ownerQueues')} className="border-t border-border px-4 py-3 space-y-2">{taskQueueLinks.map(queue=><Link prefetchOnIntentOnly key={queue.href} href={queue.href} onClick={()=>setOpen(false)} className="flex items-center justify-between gap-3 text-xs font-medium text-primary hover:underline"><span>{queue.label}</span><span className="tabular-nums">{queue.count}</span></Link>)}</nav>}

            {tab==='tasks'&&tasksKnown&&availableClaimCount>shownClaimCount&&(
              <div className="border-t border-border px-4 py-2.5 text-center">
                <Link prefetchOnIntentOnly href="/approvals?category=claim" onClick={()=>setOpen(false)} className="text-xs font-medium text-primary hover:underline">
                  {tApprovals('claims')} ({availableClaimCount})
                </Link>
              </div>
            )}

            {tab === 'history' && (
              <>
                <div className="border-b border-border px-3 py-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={t('historySearch')}
                      className="w-full rounded-md border border-border bg-background py-1.5 pl-8 pr-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                    />
                  </div>
                </div>
                {loadApprovalHistory && approvalHistory === null && (
                  <p role="status" className="px-4 py-2 text-sm text-muted-foreground">{tCommon('loading')}</p>
                )}
                {loadApprovalHistory && approvalHistory === 'unavailable' && (
                  <p role="alert" className="px-4 py-2 text-sm text-muted-foreground">{tLoad('loadError')}</p>
                )}
                {historyEntries.length === 0 ? (
                  (!canApprove || Array.isArray(approvalHistory)) &&
                  <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t('historyEmpty')}</p>
                ) : (
                  <ul className="max-h-[19rem] divide-y divide-border overflow-y-auto">
                    {historyEntries.map((e) => (e.type === 'notif' ? notifRow(e.item) : decisionRow(e.item)))}
                  </ul>
                )}
                {canApprove && (
                  <div className="border-t border-border px-4 py-2.5 text-center">
                    <Link prefetchOnIntentOnly
                      href="/approvals/history"
                      onClick={() => setOpen(false)}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      {tH('viewFull')}
                    </Link>
                  </div>
                )}
              </>
            )}
            <div className="border-t border-border px-4 py-2.5 text-center"><Link prefetchOnIntentOnly href="/me/notifications" onClick={()=>setOpen(false)} className="text-xs font-medium text-primary hover:underline">{t('emailPreferences')}</Link></div>
          </div>
        </>
      )}
    </div>
  );
}
