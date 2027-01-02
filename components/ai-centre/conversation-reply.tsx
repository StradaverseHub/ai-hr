import Link from 'next/link';
import { getFormatter, getTranslations } from 'next-intl/server';
import { CalendarDays, ShieldCheck } from 'lucide-react';
import type { ConversationTurn } from '@/core/teras-wiring/turn';
import { ruleVersionLabel } from '@/lib/ai-centre/rule-version';
import { leaveApplyCardTitle, LEAVE_APPLY_TITLE_DATE, OTHER_DATE_PROMPT_DATE } from '@/lib/ai-centre/leave-apply-title';
import { attendanceRequestCardTitle, ATTENDANCE_TITLE_DATE, ATTENDANCE_TITLE_TIME } from '@/lib/ai-centre/attendance-request-title';
import { ownChangeCardTitle, OWN_CHANGE_TITLE_DATE } from '@/lib/ai-centre/own-change-title';
import { toilRequestCardTitle } from '@/lib/ai-centre/toil-request-title';
import { assignedDecisionCardTitle } from '@/lib/ai-centre/assigned-decision-title';
import { letterRequestCardTitle } from '@/lib/ai-centre/letter-request-title';
import { ProposalCard, type ProposalCheck } from './proposal-card';
import { InlineProposalCard } from './proposal-card-actions';
import { AnswerFeedback } from './answer-feedback';
import { inlineProposalKind, type InlineProposalCopy } from '@/lib/ai-centre/inline-proposal';
import { RecommendationPanel } from './leave-recommendation';
import { ConversationSuggestions } from '@/components/assistant/chat-reply-boundary';
import { ReplyMarkdown, type ReplyLinks } from './reply-markdown';
import { ImportProposalCard } from './import-proposal-card';
import { CHAT_IMPORT_ACTION } from '@/lib/chat-import';
import { ChangeCardActions, type ChangeCardCopy, type ChangeCardFields } from './change-card-actions';
import type { ChatChangeCard } from '@/core/change-cards/card';
import { sealChangeCard } from '@/core/change-cards/token';

/** AI-native S6b review: the privacy notices a turn may record (the harness runner's privacyNotice, kept in its trace),
 * each a messages key under aiCentre.conversation.privacy. Read as a key only, never as text the turn made: from the
 * turn's own flag, which a streamed turn's sealed card carries (AI-native S5), or else from its trace. */
const PRIVACY_NOTICES = ['strict', 'unavailable'] as const;
function privacyNoticeOf(turn: ReplyTurn): (typeof PRIVACY_NOTICES)[number] | null {
  const notice = turn.privacyNotice !== undefined ? turn.privacyNotice : (turn.trace as { privacy?: { notice?: unknown } } | null | undefined)?.privacy?.notice;
  return PRIVACY_NOTICES.find(key => key === notice) ?? null;
}
/** What the reply shows of a turn: the turn itself, or (AI-native S5) the sealed card of a streamed turn, which carries
 * the same fields and no trace. */
type ReplyTurn = Pick<ConversationTurn, 'turnId' | 'reply' | 'proposals' | 'suggestion' | 'reads' | 'sensitive' | 'refused' | 'crisis' | 'caseRoute'>
  & { privacyNotice?: unknown; askPage?: unknown; trace?: unknown; changes?: readonly ChatChangeCard[] };

/** AI-native S3b: each checkpoint card's Confirm label, its outcome and refusal sentences, and the line a card that only its
 * page can take shows (aiCentre.conversation.change). */
const CONFIRM_KEY: Readonly<Record<ChatChangeCard['contract'], string>> = { 'leave.apply': 'apply', 'leave.cancel_own_request': 'withdraw',
  'leave.request_cancellation': 'giveBack', 'leave.decide_request': 'decide' };
const PAGE_ONLY_KEY: Readonly<Record<ChatChangeCard['contract'], string>> = { 'leave.apply': 'apply', 'leave.cancel_own_request': 'other',
  'leave.request_cancellation': 'giveBack', 'leave.decide_request': 'decide' };
const CHANGE_DONE = ['leaveSubmitted', 'leaveWithdrawn', 'cancellationRequested', 'decisionRecorded', 'decisionRejected'] as const;
const CHANGE_REFUSED = ['expired', 'invalid', 'access', 'retired', 'changed', 'aiStopped', 'ownerRefused', 'openApprovals', 'busy', 'reasonRequired', 'decisionRequired', 'unavailable'] as const;

/** Reads that have a "Why?" explainer the person can ask for next (ADR-0170 step 4). */
const WHY: Readonly<Record<string, string>> = { my_leave_balances: 'leave', my_payslip_summary: 'payslip' };
const words = (value: string) => value.replace(/[._]+/g, ' ').trim();

/** A live-chat reply from a Noveri conversation turn, rendered like the AI centre's Ask (ADR-0170 §11.3 change 1).
 *
 * Every value comes from the turn the harness ran as this person: the reply with names and figures already
 * restored for them alone, the cards the native preparers signed this turn (each verified for this caller), the
 * reads it used and the sensitive-topic route. A card for the person's own leave application, attendance request,
 * claim or profile change carries Confirm, Edit and Discard (AI v2 Phase 1, ./proposal-card-actions.tsx): Confirm
 * posts the signed card to its owner, which verifies it for this caller and checks everything again; nothing posts
 * without a press. Every other card only links to its review page, where the person confirms. The approver recommendation
 * shows only "recommend approve" or "needs your review", never a rejection. Awaited by the chat command, like the
 * closed grammar's ExchangeReply.
 *
 * AI-native S3b: Leave changes asked for in chat come as checkpoint cards (`changes`, core/change-cards), each with
 * Confirm, Edit and Discard (./change-card-actions.tsx) and a confirm token sealed here for this login. An approver's
 * decision card starts with neither Approve nor Reject chosen. A card only its page can take links there. */
/** `applicants` (AI v2 W2 slice 3): the applicant's name for an approver's decision card, by proposal id, read by the chat
 * command from the card's review for this approver when it renders the reply. It is never in the proposal. */
export async function ConversationReply({ turn, links = new Map(), applicants = new Map() }: { turn: ReplyTurn; links?: ReplyLinks; applicants?: ReadonlyMap<string, string> }) {
  const t = await getTranslations('aiCentre.conversation');
  const tc = await getTranslations('aiCentre.card');
  const tr = await getTranslations('aiCentre.recommendation');
  // AI v2 W2 slice 2: the Leave Credit form's own First Schedule agreement sentence, reused word for word on the card.
  const tLeaveCredit = await getTranslations('replacementRequest');
  const format = await getFormatter();
  // The internal rule reference never reaches the screen: only the kind of rule and its version number.
  const version = (reference: string | null) => { const known = ruleVersionLabel(reference); return known ? tr(`version.${known.kind}`, { version: known.version }) : undefined; };
  const label = (group: string, key: string, fallback: string) => (t.has(`${group}.${key}`) ? t(`${group}.${key}`) : fallback);
  const reads = [...new Set(turn.reads)].map(name => label('reads', name, words(name)));
  const why = [...new Set(turn.reads.map(name => WHY[name]).filter((key): key is string => Boolean(key)))]
    .map(key => ({ label: t(`why.${key}`), prompt: t(`why.${key}Prompt`) }));
  const routed = turn.sensitive || turn.crisis;
  // S6b: a turn that sent no names to the AI says so under the reply, in the person's language and set apart from it.
  const privacyNotice = privacyNoticeOf(turn);
  // AI-native P2-7: Ask on every page is switched on for this company but not yet approved, so this answer came from the
  // usual tools. A messages key only (aiCentre.conversation.askPage), shown under the reply like the privacy notice.
  const askPageUnavailable = turn.askPage === 'unavailable';
  const gated = turn.sensitive || turn.refused || turn.crisis;
  const tf = await getTranslations('aiCentre.feedback');
  const feedbackCopy = { label: tf('label'), helpful: tf('helpful'), notHelpful: tf('notHelpful'), reasonsLabel: tf('reasonsLabel'), cancel: tf('cancel'),
    thanks: tf('thanks'), change: tf('change'), reasons: { wrong: tf('reasons.wrong'), not_what_asked: tf('reasons.not_what_asked'), missing_something: tf('reasons.missing_something') } };
  const inline: InlineProposalCopy = {
    confirm: t('inline.confirm'), confirming: t('inline.confirming'), edit: t('inline.edit'), opening: t('inline.opening'),
    discard: t('inline.discard'), actionsLabel: t('inline.actionsLabel'), confirmedBy: t('inline.confirmedBy'),
    openClaims: t('inline.openClaims'), fixIt: t('inline.fixIt'), error: t('inline.error'),
    done: { leaveSubmitted: t('inline.done.leaveSubmitted'), attendanceSubmitted: t('inline.done.attendanceSubmitted'),
      claimSubmitted: t('inline.done.claimSubmitted'), claimDraftSaved: t('inline.done.claimDraftSaved'),
      claimCancelled: t('inline.done.claimCancelled'), profileRequested: t('inline.done.profileRequested'),
      toilSubmitted: t('inline.done.toilSubmitted'),
      decisionApproved: t('inline.done.decisionApproved'), decisionRejected: t('inline.done.decisionRejected'),
      decisionLevelRecorded: t('inline.done.decisionLevelRecorded'), letterRequested: t('inline.done.letterRequested') },
    refused: { expired: t('inline.refused.expired'), invalid: t('inline.refused.invalid'), access: t('inline.refused.access'),
      retired: t('inline.refused.retired'), unavailable: t('inline.refused.unavailable'), consent: t('inline.refused.consent'),
      duplicate: t('inline.refused.duplicate') },
  };
  // AI-native S3b: the cards prepared through the checkpoint (core/change-cards). Each "ask me" card's confirm token is
  // sealed here, without a database read; nothing of its record reaches the page in the clear.
  const changes = turn.changes ?? [];
  const changeCopy = (card: ChatChangeCard): ChangeCardCopy => ({
    confirm: t(`change.confirm.${CONFIRM_KEY[card.contract]}`), confirming: t('change.confirming'),
    edit: t(card.contract === 'leave.apply' ? 'inline.edit' : 'change.openPage'), discard: t('inline.discard'), actionsLabel: t('inline.actionsLabel'),
    confirmedBy: t('inline.confirmedBy'), fixIt: t('inline.fixIt'), error: t('inline.error'),
    reasonLabel: t('change.reasonLabel'), remarkLabel: t('change.remarkLabel'), decisionLegend: t('change.decisionLegend'),
    approve: t('change.approve'), reject: t('change.reject'), rejectReasonLabel: t('change.rejectReasonLabel'),
    done: Object.fromEntries(CHANGE_DONE.map(key => [key, t(`change.done.${key}`)])),
    refused: Object.fromEntries(CHANGE_REFUSED.map(key => [key, t(`change.refused.${key}`)])),
  });
  const day = (date: string) => format.dateTime(new Date(date + 'T00:00:00.000Z'), LEAVE_APPLY_TITLE_DATE);
  const span = (view: ChatChangeCard['view']) => view.startDate ? (view.endDate && view.endDate !== view.startDate ? `${day(view.startDate)} – ${day(view.endDate)}` : day(view.startDate)) : '';
  const changeTitle = (card: ChatChangeCard) => {
    const view = card.view, leaveType = view.leaveType ?? t('change.titles.leave'), dates = span(view);
    if (card.contract === 'leave.apply') return leaveApplyCardTitle({ what: { action: 'leave.apply', selectors: { durationType: view.durationType ?? 'full_day' } },
      facts: { ...(view.leaveType ? { leaveType: view.leaveType } : {}), ...(view.startDate ? { startDate: view.startDate } : {}), ...(view.endDate ? { endDate: view.endDate } : {}),
        ...(view.days !== null ? { days: view.days } : {}) } }, (key, values) => t(key, values), date => format.dateTime(date, LEAVE_APPLY_TITLE_DATE))
      ?? t('change.titles.apply', { leaveType, dates });
    if (card.contract === 'leave.cancel_own_request') return t('change.titles.withdraw', { leaveType, dates });
    if (card.contract === 'leave.request_cancellation') return t('change.titles.giveBack', { leaveType, dates });
    const title = t('change.titles.decide', { leaveType, dates });
    return view.applicant ? `${title} · ${view.applicant}` : title;
  };
  const changeMeta = (card: ChatChangeCard) => {
    const view = card.view;
    return [typeof view.days === 'number' ? t('days', { count: view.days }) : undefined,
      card.contract === 'leave.request_cancellation' && view.cancelDates.length ? t('change.giveBackDays', { count: view.cancelDates.length }) : undefined,
      typeof view.balanceAfter === 'number' ? t('change.balanceAfter', { count: view.balanceAfter }) : undefined,
      typeof view.balanceNow === 'number' ? t('change.balanceNow', { count: view.balanceNow }) : undefined,
      typeof view.othersAway === 'number' ? t('change.othersAway', { count: view.othersAway }) : undefined,
      card.answer === 'ask_me' ? label('outcomes', view.outcome, words(view.outcome)) : undefined].filter((line): line is string => Boolean(line));
  };
  // AI v2 slice 3 (issue 16b): an import prepared in chat has its own card (./import-proposal-card.tsx), rendered first.
  const importCards = new Map(await Promise.all(turn.proposals.filter(proposal => proposal.body.what.action === CHAT_IMPORT_ACTION && proposal.body.import)
    .map(async proposal => [proposal.body.id, await ImportProposalCard({ proposal, turnId: turn.turnId })] as const)));
  return (
    <div data-teras-reply={turn.turnId} className="space-y-3">
      {routed && (
        <aside role="note" data-teras-route={turn.crisis ? 'crisis' : 'hr_contact'}
          className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-xs text-amber-900 dark:text-amber-200">
          <ShieldCheck aria-hidden className="mt-0.5 size-4 flex-none" />
          {/* AI v2 W11: emergency help first on a crisis turn, then the protected case route where it is set up. The
              person writes the case on its own form; nothing of this turn is passed to it. */}
          <span className="min-w-0 space-y-1">
            <span className="block">{t(turn.crisis ? 'routedCrisis' : 'routed')}</span>
            {turn.caseRoute && (
              <Link href={turn.caseRoute} data-teras-case-route
                className="inline-flex items-center font-medium text-primary underline underline-offset-2 hover:no-underline pointer-coarse:min-h-11">
                {t('startPrivateCase')}
              </Link>
            )}
          </span>
        </aside>
      )}
      {turn.reply && <ReplyMarkdown text={turn.reply} links={links} />}
      {privacyNotice && (
        <p role="note" data-teras-privacy-notice={privacyNotice} className="flex items-start gap-2 text-xs text-muted-foreground">
          <ShieldCheck aria-hidden className="mt-0.5 size-3.5 flex-none" />
          <span>{t(`privacy.${privacyNotice}`)}</span>
        </p>
      )}
      {askPageUnavailable && (
        <p role="note" data-teras-ask-page-notice="unavailable" className="text-xs text-muted-foreground">{t('askPage.unavailable')}</p>
      )}
      {turn.proposals.map(proposal => {
        if (importCards.has(proposal.body.id)) return <div key={proposal.body.id}>{importCards.get(proposal.body.id)}</div>;
        const body = proposal.body, facts = body.facts ?? {};
        const checks: ProposalCheck[] = body.checks.map(check => ({ label: label('checks', check.check, words(check.check)),
          tone: check.result === 'pass' ? 'ok' : 'warn', ruleVersion: version(check.ruleVersion) }));
        const meta = [facts.leaveType, facts.startDate && (facts.endDate && facts.endDate !== facts.startDate ? `${facts.startDate} – ${facts.endDate}` : facts.startDate),
          typeof facts.days === 'number' ? t('days', { count: facts.days }) : undefined,
          // AI v2 W2 slice 2: the leave service's own count of a Leave Credit, never a figure the model gave.
          typeof facts.creditDays === 'number' ? t('creditDays', { count: facts.creditDays }) : undefined,
          facts.outcome ? label('outcomes', facts.outcome, words(facts.outcome)) : undefined].filter((line): line is string => Boolean(line));
        const recommendation = body.recommendation;
        // Issue 10: a leave application names its own type, dates and days; every other card keeps its action title.
        const title = leaveApplyCardTitle(body, (key, values) => t(key, values), date => format.dateTime(date, LEAVE_APPLY_TITLE_DATE))
          // AI v2 W2: an attendance correction or overtime card names its day and times.
          ?? attendanceRequestCardTitle(body, (key, values) => t(key, values), date => format.dateTime(date, ATTENDANCE_TITLE_DATE), time => format.dateTime(time, ATTENDANCE_TITLE_TIME))
          // AI v2 W2: an own claim or profile change names its type, amount and date, or what changes.
          ?? ownChangeCardTitle(body, (key, values) => t(key, values), date => format.dateTime(date, OWN_CHANGE_TITLE_DATE))
          // AI v2 W2 slice 2: a Leave Credit request names its date worked and window.
          ?? toilRequestCardTitle(body, (key, values) => t(key, values), date => format.dateTime(date, ATTENDANCE_TITLE_DATE), time => format.dateTime(time, ATTENDANCE_TITLE_TIME))
          // AI v2 W2 slice 3: an assigned approver's decision names the decision and the request it decides.
          ?? assignedDecisionCardTitle(body, (key, values) => t(key, values), { claimDate: date => format.dateTime(date, OWN_CHANGE_TITLE_DATE),
            day: date => format.dateTime(date, ATTENDANCE_TITLE_DATE), time: time => format.dateTime(time, ATTENDANCE_TITLE_TIME) })
          // AI v2 Phase 1 slice 3: an own letter request names its letter type.
          ?? letterRequestCardTitle(body, (key, values) => t(key, values))
          ?? label('actions', body.what.action.replace(/\./g, '_'), t('actions.fallback'));
        const tone = body.what.effect === 'decide' ? 'decide' as const : 'prepared' as const;
        const expires = t('expires', { time: format.dateTime(new Date(body.expiresAt), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' }) });
        const kind = inlineProposalKind(body.what.action);
        // The approver sees whose request they decide, as the approvals queue names it ("· Siti Fictional").
        const applicant = kind === 'decision' ? applicants.get(body.id) : undefined;
        const shownTitle = applicant ? `${title} · ${applicant}` : title;
        // The leave service decided, when the card was prepared, that the person's own First Schedule agreement is asked for.
        const agreement = kind === 'toil' && body.what.selectors.firstScheduleAgreement === 'required' ? { label: tLeaveCredit('firstScheduleConsent') } : undefined;
        // Owner, 5 November 2026 ("Fix dates first"): the card shows the date the HR date owner chose from the person's words;
        // another date those words may mean is offered right under it. A press only fills the person's message: they send it.
        const otherDates = (kind === 'leave' || kind === 'attendance') && facts.otherDates ? facts.otherDates : [];
        const switches = otherDates.map(date => { const day = new Date(date + 'T00:00:00.000Z');
          return { label: t('otherDate', { date: format.dateTime(day, LEAVE_APPLY_TITLE_DATE) }), prompt: t('otherDatePrompt', { date: format.dateTime(day, OTHER_DATE_PROMPT_DATE) }) }; });
        return (
          <div key={body.id} className="space-y-1">
            {kind ? (
              <InlineProposalCard kind={kind} proposal={proposal} copy={inline} awaitingLabel={tc('awaiting')} agreement={agreement} turnId={turn.turnId}
                card={{ icon: <CalendarDays />, tone, title: shownTitle, meta, checks, expires,
                  prepared: { summary: t('howPrepared'), rows: [[t('preparedBy'), t('preparedByValue')], [t('confirmOn'), t('inline.confirmOnValue')]] } }} />
            ) : (
              <ProposalCard icon={<CalendarDays />} tone={tone}
                title={title} meta={meta} checks={checks}
                href={body.review.href} cta={t('review')} expires={expires}
                prepared={{ summary: t('howPrepared'), rows: [[t('preparedBy'), t('preparedByValue')], [t('confirmOn'), t('confirmOnValue')]] }} />
            )}
            {switches.length > 0 && <ConversationSuggestions suggestions={switches} label={t('otherDatesLabel')} />}
            {recommendation && <RecommendationPanel view={{ kind: 'recommendation', verdict: recommendation.verdict,
              failedRules: recommendation.failedRules.map(rule => ({ check: rule.check, blocking: rule.blocking, version: ruleVersionLabel(rule.ruleVersion) })) }} />}
          </div>
        );
      })}
      {changes.map(card => {
        const view = card.view, title = changeTitle(card);
        if (card.answer === 'refuse') return (
          <ProposalCard key={card.cardId} icon={<CalendarDays />} tone="finding" title={title}
            meta={[t(`change.pageOnly.${PAGE_ONLY_KEY[card.contract]}`)]} href={card.href} cta={t('open')} />
        );
        let token: string | null = null;
        try { token = sealChangeCard(card); } catch { /* without the secret the card only links to its page */ }
        const tone = card.contract === 'leave.decide_request' ? 'decide' as const : 'prepared' as const;
        const expires = t('expires', { time: format.dateTime(new Date(card.expiresAt), { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kuala_Lumpur' }) });
        const fields: ChangeCardFields = {
          ...(card.humanInputs.includes('reason') ? { reason: { initial: view.reason ?? '' } } : {}),
          ...(card.humanInputs.includes('employeeRemark') && view.remarkRequired ? { remark: true } : {}),
          ...(card.humanInputs.includes('decision') ? { decision: true } : {}),
        };
        // As on the other leave cards: another date the person's words may mean only fills their next message.
        const switches = view.otherDates.map(date => { const at = new Date(date + 'T00:00:00.000Z');
          return { label: t('otherDate', { date: format.dateTime(at, LEAVE_APPLY_TITLE_DATE) }), prompt: t('otherDatePrompt', { date: format.dateTime(at, OTHER_DATE_PROMPT_DATE) }) }; });
        const recommendation = view.recommendation;
        return (
          <div key={card.cardId} data-change-card={card.contract} className="space-y-1">
            {token ? (
              <ChangeCardActions token={token} copy={changeCopy(card)} fields={fields} editHref={card.href} awaitingLabel={tc('awaiting')}
                card={{ icon: <CalendarDays />, tone, title, meta: changeMeta(card), expires,
                  prepared: { summary: t('howPrepared'), rows: [[t('preparedBy'), t('preparedByValue')], [t('confirmOn'), t('change.confirmOnValue')]] } }} />
            ) : (
              <ProposalCard icon={<CalendarDays />} tone={tone} title={title} meta={changeMeta(card)} href={card.href} cta={t('open')} expires={expires} />
            )}
            {switches.length > 0 && <ConversationSuggestions suggestions={switches} label={t('otherDatesLabel')} />}
            {recommendation && <RecommendationPanel view={{ kind: 'recommendation', verdict: recommendation.verdict,
              failedRules: recommendation.failedRules.map(rule => ({ check: rule.check, blocking: rule.blocking, version: ruleVersionLabel(rule.ruleVersion) })) }} />}
          </div>
        );
      })}
      {turn.suggestion && turn.proposals.length === 0 && changes.length === 0 && (
        <ProposalCard icon={<CalendarDays />} tone="finding" title={label('actions', turn.suggestion.action.replace(/\./g, '_'), t('actions.fallback'))}
          meta={[t('suggestionMeta')]} href={turn.suggestion.reviewRoute} cta={t('open')} />
      )}
      {reads.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('readAs', { reads: format.list(reads, { type: 'conjunction' }) })}{' '}
          <Link href="/assistant?view=how" className="text-primary hover:underline">{t('howAnswers')}</Link>
        </p>
      )}
      {why.length > 0 && <ConversationSuggestions suggestions={why} label={t('whyLabel')} />}
      {/* AI v2 Phase 2 P2-6: Helpful / Not helpful, never on a routed, refused or crisis turn (it stores no words and is
          never learned from). */}
      {!gated && <AnswerFeedback turnId={turn.turnId} copy={feedbackCopy} />}
    </div>
  );
}
