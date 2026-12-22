/**
 * AI-native P2-8, Ask on mobile — the full-screen chat Today opens (mobile/app/ask.tsx), offered only while the Home
 * summary says `ask.enabled`. Each question is one POST v2/ask (lib/mobile-api/v2/ask.ts): the server runs the web's own
 * Ask turn and answers in plain text, with the screens the answer names (a closed list) and each Leave card as a summary.
 * The app shows exactly that:
 *  - the reply as plain text; a named screen as an "Open … ›" button to the app's own screen; anything else opens nothing;
 *  - a Leave card as its summary. The app cannot confirm a card (its leave flow does not confirm a checkpoint record), so
 *    a prepared card says to confirm it on the web, and a card the leave rules send to its page offers that screen;
 *  - the privacy notice the server gives, under its answer; a refusal as its own words.
 * The conversation lives in this screen only: the signed continuation is kept in memory and sent with the next question;
 * leaving the screen or "New chat" ends it. Nothing is stored on the phone. One question at a time.
 */
import { useEffect, useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { apiPostV2 } from './api';
import { DesignText as Text, useTenantDesign } from './design';
import { SessionChangedError, SignInRequiredError, UnavailableError } from './errors';
import { t, type MessageKey } from './i18n';
import { useSession } from './session';
import { Button, Card, Muted, Screen, SectionLabel, Title, fmtDays } from './ui';
import { ASK_QUESTION_MAX, AskResultV2, type AskAnswerV2, type AskDestination, type AskLeaveCard, type AskRefusalCode, type AskScreen as AskScreenName } from '../../lib/mobile-api/v2/ask';

const ASK = 'v2/ask' as const;
/** The server's turn stops at 180 s (core/harness/spec.ts maxWallMs); the app waits a little longer, never less. */
export const ASK_TIMEOUT_MS = 190_000;

const SCREEN_HREF: Record<AskScreenName, Href> = {
  leave: '/leave', leaveHistory: '/leave/history', approvals: '/approvals', pay: '/pay', profile: '/profile', attendanceRequests: '/attendance/requests',
};
const OPEN_LABEL: Record<AskScreenName, MessageKey> = {
  leave: 'inboxOpenLeave', leaveHistory: 'inboxOpenLeaveHistory', approvals: 'inboxOpenApprovals', pay: 'inboxOpenPay',
  profile: 'askOpenProfile', attendanceRequests: 'askOpenAttendanceRequests',
};
const REFUSAL: Record<AskRefusalCode, MessageKey> = {
  not_available: 'askNotAvailable', invalid_question: 'askInvalidQuestion', continuation_invalid: 'askContinuationInvalid',
  not_configured: 'askNotConfigured', provider_not_compliant: 'askProviderNotCompliant', budget_daily: 'askBudgetDaily',
  budget_monthly: 'askBudgetMonthly', ai_control: 'askAiControl', protected_input: 'askProtectedInput', provider_error: 'askProviderError',
};
const CARD_TITLE: Record<AskLeaveCard['kind'], MessageKey> = { apply: 'task_leave', withdraw: 'askCardWithdraw', giveBack: 'task_leaveCancellation', decide: 'askCardDecide' };

/** The app's own screen for a server destination, or null. Closed: an unknown screen name opens nothing. */
export function askHref(destination: AskDestination | null | undefined): Href | null {
  const screen = destination?.screen;
  return typeof screen === 'string' && Object.hasOwn(SCREEN_HREF, screen) ? SCREEN_HREF[screen] : null;
}
const openLabel = (destination: AskDestination) => t(OPEN_LABEL[destination.screen]);
/** A refusal's words; a code this build does not know (a newer server) reads as the generic failure. */
export function askRefusalText(code: string): string {
  return t(Object.hasOwn(REFUSAL, code) ? REFUSAL[code as AskRefusalCode] : 'askProviderError');
}
const span = (from: string | null, to: string | null) => (from && to && from !== to ? t('leaveDateSpan', { from, to }) : from ?? to ?? '—');
/** A Leave card in one line, as the approvals screen writes a leave request. */
export function askCardLine(card: AskLeaveCard): string {
  const type = card.leaveType ?? '—';
  if (card.kind === 'giveBack' && card.cancelDates.length > 0) return `${type} · ${t('leaveCancellationDates', { dates: card.cancelDates.join(', ') })}`;
  return t('approvalLeaveSummary', { type, dates: span(card.startDate, card.endDate), days: fmtDays(card.days) });
}

type Exchange = { id: number; question: string; answer: AskAnswerV2 | null; error: string | null };

export function AskScreen() {
  const { palette, design } = useTenantDesign();
  const { signOut } = useSession();
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const continuation = useRef<string | undefined>(undefined);
  // Synchronous guard: two taps before a re-render send one question.
  const sending = useRef(false);
  const live = useRef(true);
  const nextId = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const radius = design.schemaVersion === 2 ? design.composition.layout.radius : design.corners === 'soft' ? 12 : 4;
  const question = draft.trim();

  const ask = async () => {
    if (sending.current || !question) return;
    sending.current = true; setBusy(true);
    const id = nextId.current++;
    setExchanges((prior) => [...prior, { id, question, answer: null, error: null }]);
    setDraft('');
    const settle = (patch: Partial<Exchange>) => { if (live.current) setExchanges((prior) => prior.map((e) => (e.id === id ? { ...e, ...patch } : e))); };
    try {
      const result = await apiPostV2(ASK, AskResultV2, { question, ...(continuation.current ? { continuation: continuation.current } : {}) }, {}, undefined, { timeoutMs: ASK_TIMEOUT_MS });
      if (result.outcome === 'answered') { continuation.current = result.continuation; settle({ answer: result }); }
      else settle({ error: askRefusalText(result.code) });
    } catch (error) {
      if (error instanceof SignInRequiredError) { signOut(); return; }
      if (error instanceof SessionChangedError) return;
      settle({ error: t(error instanceof UnavailableError ? 'unavailable' : 'genericError') });
      // The words are kept, so the person can send them again.
      if (live.current) setDraft((current) => current || question);
    } finally {
      sending.current = false;
      if (live.current) setBusy(false);
    }
  };
  const newChat = () => { continuation.current = undefined; setExchanges([]); };

  return (
    <Screen back adjustKeyboardInsets>
      <Title>{t('askTitle')}</Title>
      {exchanges.map((e) => (
        <View key={e.id} style={{ gap: 12 }}>
          <Card>
            <SectionLabel>{t('askYou')}</SectionLabel>
            <Text style={{ color: palette.text, fontSize: 16, lineHeight: 23 }}>{e.question}</Text>
          </Card>
          <Card>
            <SectionLabel>{t('askTitle')}</SectionLabel>
            {e.answer ? <Answer answer={e.answer} />
              : e.error ? <Text accessibilityRole="alert" style={{ color: palette.text, fontSize: 16, lineHeight: 23 }}>{e.error}</Text>
              : <Muted>{t('askAnswering')}</Muted>}
          </Card>
          {e.answer?.cards.map((card, index) => <LeaveCardSummary key={index} card={card} />)}
        </View>
      ))}
      <TextInput accessibilityLabel={t('askPlaceholder')} placeholder={t('askPlaceholder')} placeholderTextColor={palette.muted} value={draft} onChangeText={setDraft}
        multiline maxLength={ASK_QUESTION_MAX} editable={!busy}
        style={{ color: palette.text, minHeight: 96, borderWidth: 1, borderColor: palette.border, borderRadius: radius, padding: 12, fontSize: 16, textAlignVertical: 'top' }} />
      <Button title={t('askSend')} onPress={() => void ask()} disabled={!question} busy={busy} />
      {exchanges.length > 0 ? <Button title={t('askNewChat')} kind="quiet" onPress={newChat} disabled={busy} /> : null}
    </Screen>
  );
}

function Answer({ answer }: { answer: AskAnswerV2 }) {
  const { palette } = useTenantDesign();
  return (
    <View style={{ gap: 10 }}>
      <Text style={{ color: palette.text, fontSize: 16, lineHeight: 23 }}>{answer.reply}</Text>
      {answer.links.map((link) => {
        const href = askHref(link);
        return href ? <Button key={link.screen} kind="quiet" title={openLabel(link)} onPress={() => router.push(href)} /> : null;
      })}
      {answer.privacyNotice ? <Muted>{t(answer.privacyNotice === 'strict' ? 'askPrivacyStrict' : 'askPrivacyUnavailable')}</Muted> : null}
    </View>
  );
}

function LeaveCardSummary({ card }: { card: AskLeaveCard }) {
  const { palette } = useTenantDesign();
  const href = card.answer === 'page' ? askHref(card.destination) : null;
  return (
    <Card>
      <Text style={{ color: palette.text, fontSize: 16, fontWeight: '600' }}>{t(CARD_TITLE[card.kind])}</Text>
      <Text style={{ color: palette.text, fontSize: 16, lineHeight: 23 }}>{askCardLine(card)}</Text>
      {card.applicant ? <Muted>{t('askCardApplicant', { name: card.applicant })}</Muted> : null}
      <Muted>{t(card.answer === 'confirm' ? 'askCardConfirmOnWeb' : 'askCardOnPage')}</Muted>
      {href && card.destination ? <Button kind="quiet" title={openLabel(card.destination)} onPress={() => router.push(href)} /> : null}
    </Card>
  );
}
