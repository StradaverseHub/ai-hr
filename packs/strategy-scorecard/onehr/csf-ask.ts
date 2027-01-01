// OneHR CSF port: "Ask to remove". The coordinator (a KPI's primary owner in set-up too) asks the super admin to remove an action plan.
// Source: OneHR, source_module_plan_edit (ASKS, open_ask, ask_day, ask_super, can_ask_remove, ask_remove_ap). The plan never changes here.
//
// WIRE HERE: `CsfAskStore.openAsk` is the one place the ask leaves the scorecard. Behind it goes the ticket desk's `submitSupportTicket`
// with `onehr_topic` = ASK_TOPICS.ap_remove: the super admin's tickets only, and nobody is emailed.
import { MONTH_ABBR } from "./csf-periods";
import { PyDate } from "./csf-py";

/** The ticket topic of each thing that can be asked for. A later "Ask to ..." adds its own here and on the desk. */
export const ASK_TOPICS = { ap_remove: "csf_remove_ap" } as const;
export type AskTopic = (typeof ASK_TOPICS)[keyof typeof ASK_TOPICS];
export const ASK_REASON_MAX = 300;
export const ASK_ACTIVITY = "csf_ask_remove";
export const ASK_ACTIVITY_WORDS = "Asked the super admin to remove a CSF action plan";
const LOG_MAX = 900;
const LABEL_MAX = 70;

/** What an open ask is known by, with its topic: the action plan's place on the plan page. */
export const askPage = (planId: number, actionId: number): string => `/admin/csf/plan/${planId}?open=a${actionId}#a${actionId}`;

/** can_ask_remove: whoever may move the action plan but not remove it, and never a KPI's last one. */
export function canAskRemove(can: { apMove: boolean; apRemove: boolean }, actionPlansOnKpi: number): boolean {
  return actionPlansOnKpi > 1 && can.apMove && !can.apRemove;
}

export interface AskRequest {
  topic: AskTopic;
  page: string;
  where: string;
  detail: string;
  askedBy: number;
  log: { action: typeof ASK_ACTIVITY; text: string };
}

export interface CsfAskStore {
  /** The MYT day (YYYY-MM-DD) of the open ask for this topic and page, null when none is waiting. */
  openAskDay(topic: AskTopic, page: string): string | null;
  /** Opens one ticket and writes `log` as its activity row, in one transaction. When an ask for the topic and page is already open it writes
   *  neither: two people asking together leave one ticket. */
  openAsk(ask: AskRequest): void;
  /** The stored-text screen every kept remark goes through. */
  storedTextRefusal(text: string): unknown;
}

export interface AskRemoveFacts {
  planInUse: boolean;
  can: { apMove: boolean; apRemove: boolean };
  actionPlansOnKpi: number;
  me: { id: number; fullName: string };
  plan: { id: number; unitLabel: string; fy: number; version: number };
  action: { id: number; label: string; ownerName: string | null; /** Its owner holds an individual KPI line cascaded from it. */ onIndividualKpi: boolean };
  kpiNumber: string | null;
}

function shortLabel(text: string): string {
  const chars = [...text.split(/\s+/).filter(Boolean).join(" ")];
  return chars.length <= LABEL_MAX ? chars.join("") : `${chars.slice(0, LABEL_MAX - 1).join("").trimEnd()}…`;
}

function dayWords(day: string): string {
  const d = PyDate.fromIso(day);
  return `${d.d} ${MONTH_ABBR[d.m - 1]}`;
}

/** ask_remove_ap: the refusal to show, or null once the ask is with the super admin. */
export function askRemoveActionPlan(store: CsfAskStore, f: AskRemoveFacts, postedReason: string | null | undefined): string | null {
  if (!f.planInUse || !canAskRemove(f.can, f.actionPlansOnKpi)) return "You can't ask to remove this action plan.";
  const topic = ASK_TOPICS.ap_remove;
  const page = askPage(f.plan.id, f.action.id);
  const asked = store.openAskDay(topic, page);
  if (asked !== null) return `Removal was already asked on ${dayWords(asked)}. It is waiting for the super admin.`;
  const reason = (postedReason ?? "").trim();
  if (!reason) return "Say why it should be removed.";
  const n = [...reason].length;
  if (n > ASK_REASON_MAX) return `The reason is ${n} characters: keep it to ${ASK_REASON_MAX}.`;
  if (store.storedTextRefusal(reason)) return "The reason can't be saved as written: say it plainly.";
  const label = shortLabel(f.action.label);
  const kpi = f.kpiNumber ?? "";
  const unit = `${f.plan.unitLabel} FY${f.plan.fy}`;
  const held = f.action.onIndividualKpi
    ? `${f.action.ownerName ?? "Someone"} has this on their individual KPI; removing it takes that line off.`
    : "No one has this on their individual KPI.";
  store.openAsk({
    topic,
    page,
    where: `CSF plan: ${unit}`,
    detail: `${f.me.fullName} asks to remove ${label} under KPI ${kpi}, ${unit}. Reason: ${reason.replace(/\.+$/, "")}. ${held}`,
    askedBy: f.me.id,
    log: { action: ASK_ACTIVITY, text: [...`${unit} v${f.plan.version}: asked to remove ${label} under KPI ${kpi}. Reason: ${reason}`].slice(0, LOG_MAX).join("") },
  });
  return null;
}
