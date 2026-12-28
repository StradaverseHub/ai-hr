/**
 * AI-native P2-8, Ask on mobile — the route half of POST /api/mobile/v2/ask and of Home's `ask` part. The turn is the
 * web's own (app/assistant/turn-stream.ts askFromMobile: same switch, permit, contract, disclosure and card rule); this
 * module only reads the command and turns the answer into what the phone shows (lib/mobile-api/v2/ask.ts): plain text,
 * screens from a closed list, and each Leave card as its summary. Nothing here reaches the provider: the reply and the
 * cards are mapped after the turn has ended.
 */
import type { SessionContext } from '@/db/client';
import type { ChatChangeCard } from '@/core/change-cards/card';
import { askFromMobile, mobileAskOffered } from '@/app/assistant/turn-stream';
import { mobileInput } from './body';
import { MobileBadRequest } from './handler';
import { mobileLocale } from './request';
import { ASK_DEADLINE_MS, ASK_REPLY_MAX, AskCommandV2, type AskDestination, type AskLeaveCard, type AskResultV2, type AskScreen } from './v2/ask';

/** The web turn's own body bound (app/assistant/turn-stream.ts): a continuation is up to 200,000 characters. */
const MAX_BODY_BYTES = 256 * 1024;
const MAX_CARDS = 8;

/**
 * The web page (a tool's menu row, core/tool-catalogue TOOL_MENU_ENTRIES) each app screen stands for. Any other page —
 * claims, payroll, personnel, settings — has no screen in the app, so its link stays plain text.
 */
const SCREEN_OF: Readonly<Record<string, AskScreen>> = Object.freeze({
  '/leave': 'leave',
  // c7655244 — the person's own applications are Leave › Approval Status on the web; /leave/history only redirects there.
  '/leave/approval-status': 'leaveHistory',
  '/leave/history': 'leaveHistory',
  '/approvals': 'approvals',
  '/me/payslip': 'pay',
  '/me': 'profile',
  '/attendance/request-status': 'attendanceRequests',
});

/** The app screen for a same-app path (its query and fragment ignored), or null. */
export function askScreenOf(href: string): AskScreen | null {
  if (!/^\/(?![/\\])/.test(href)) return null;
  const path = href.split(/[?#]/)[0].replace(/\/$/, '') || '/';
  return Object.hasOwn(SCREEN_OF, path) ? SCREEN_OF[path] : null;
}

const LINK = /\[([^\]\n]{1,300})\]\(([^()\s]{1,500})\)/g;
/**
 * The reply as the phone shows it. The model writes short Markdown (the conversation spec's reply rules): a link keeps its words and
 * gives its screen, once, in the reply's order; bold, code marks and heading marks are dropped; lines and list markers
 * stay as written. The reply checks have already refused any path that is not one of this person's destinations.
 */
export function plainReply(markdown: string): { reply: string; links: AskDestination[] } {
  const screens: AskScreen[] = [];
  const text = markdown
    .replace(LINK, (_whole: string, label: string, href: string) => {
      const screen = askScreenOf(href);
      if (screen && !screens.includes(screen)) screens.push(screen);
      return label;
    })
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/`([^`\n]*)`/g, '$1')
    .replace(/^#{1,6}[ \t]+/gm, '');
  return { reply: text.slice(0, ASK_REPLY_MAX), links: screens.map((screen) => ({ screen })) };
}

const CARD_KIND = Object.freeze({
  'leave.apply': 'apply', 'leave.cancel_own_request': 'withdraw', 'leave.request_cancellation': 'giveBack', 'leave.decide_request': 'decide',
} as const satisfies Record<ChatChangeCard['contract'], AskLeaveCard['kind']>);
/**
 * A Leave card as its summary (core/change-cards/card.ts view: the owner's preview, never the model's words). Its record
 * id, digest, confirm key and expiry stay on the server: the phone cannot confirm a checkpoint record, so a prepared card
 * is confirmed on the web. A card the leave rules send to its page names that page's screen when the app has one.
 */
export function leaveCardOf(card: ChatChangeCard): AskLeaveCard {
  const view = card.view;
  return {
    kind: CARD_KIND[card.contract],
    answer: card.answer === 'ask_me' ? 'confirm' : 'page',
    leaveType: view.leaveType, startDate: view.startDate, endDate: view.endDate, days: view.days,
    cancelDates: [...view.cancelDates], applicant: view.applicant,
    destination: card.answer === 'refuse' ? screenDestination(card.href) : null,
  };
}
const screenDestination = (href: string): AskDestination | null => {
  const screen = askScreenOf(href);
  return screen ? { screen } : null;
};

/**
 * POST /api/mobile/v2/ask. A malformed command is 400; every business answer is HTTP 200 (AskResultV2). The turn's
 * deadline counts from here (ASK_DEADLINE_MS, inside the proxy's read timeout), and the app letting go of the request
 * ends the turn as a person leaving the web's chat does. `deadlineMs` is shorter in tests only.
 */
export async function askOnMobile(s: SessionContext, req: Request, deadlineMs: number = ASK_DEADLINE_MS): Promise<AskResultV2> {
  const origin = Date.now();
  const command = AskCommandV2.safeParse(await mobileInput(req, MAX_BODY_BYTES));
  if (!command.success) throw new MobileBadRequest('Invalid command');
  const { question, continuation } = command.data;
  const turn = await askFromMobile(s, {
    question, locale: mobileLocale(req), origin, deadlineAt: origin + Math.min(deadlineMs, ASK_DEADLINE_MS), signal: req.signal,
    ...(continuation === undefined ? {} : { continuation }),
  });
  if (turn.outcome === 'refused') return { outcome: 'refused', code: turn.code };
  const { reply, links } = plainReply(turn.reply);
  return {
    outcome: 'answered', reply, links, cards: turn.changes.slice(0, MAX_CARDS).map(leaveCardOf),
    privacyNotice: turn.privacyNotice, continuation: turn.continuation,
  };
}

/** Home's `ask` part (core/mobile-notifications.ts homeSummaryV2): whether Today offers Ask. */
export function askOffered(s: SessionContext): Promise<boolean> {
  return mobileAskOffered(s);
}
