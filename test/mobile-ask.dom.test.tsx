/**
 * AI-native P2-8, Ask on mobile — the shipped Ask screen (mobile/lib/ask.tsx) with only native views, transport,
 * navigation and identity injected. The server's turn is tested in test/mobile-ask-db.test.ts; this file pins what the
 * screen does with its answers: one question at a time, sent with the Ask timeout (past the server's deadline, short of
 * the proxy's); the reply as plain text; a question cut at the deadline answered in plain words, not as an error;
 * "Open … ›" only for a screen the app knows; the continuation carried to the next question and dropped by New chat; a
 * Leave card as its summary that says to confirm on the web (no confirm control); a refusal in its own words; and a
 * failed send keeps the question.
 */
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { JsxEmit, ModuleKind, transpileModule } from 'typescript';
import * as React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MOBILE_DESIGN, mobilePalette } from '../lib/mobile-design';
import * as errors from '../mobile/lib/errors';
import * as v2ask from '../lib/mobile-api/v2/ask';

type Ports = Record<string, unknown>;
type Loaded = Record<string, any>;
function load(path: string, ports: Ports): Loaded {
  const module = { exports: {} as Loaded };
  runInNewContext(transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ModuleKind.CommonJS, jsx: JsxEmit.ReactJSX } }).outputText,
    { module, exports: module.exports, Error, Promise, require: (id: string) => { if (id in ports) return ports[id]; throw new Error('Missing port ' + id + ' for ' + path); } });
  return module.exports;
}
const answer = (over: Record<string, unknown> = {}) => ({
  outcome: 'answered', reply: 'You have 12 days of annual leave.', links: [] as { screen: string }[], cards: [] as unknown[],
  privacyNotice: null as string | null, continuation: 'signed.continuation.one', ...over,
});
const card = (over: Record<string, unknown> = {}) => ({
  kind: 'apply', answer: 'confirm', leaveType: 'Annual Leave', startDate: '2027-01-05', endDate: '2027-01-05', days: 1,
  cancelDates: [] as string[], applicant: null as string | null, destination: null as { screen: string } | null, ...over,
});

function fixture() {
  const apiPostV2 = vi.fn<(...a: unknown[]) => Promise<unknown>>();
  const push = vi.fn(), signOut = vi.fn();
  const View = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  const Text = ({ children, accessibilityRole }: { children?: React.ReactNode; accessibilityRole?: string }) => <span role={accessibilityRole === 'alert' ? 'alert' : undefined}>{children}</span>;
  const native = {
    View, Text,
    TextInput: (p: { accessibilityLabel?: string; value: string; onChangeText: (v: string) => void; editable?: boolean; maxLength?: number }) =>
      <textarea aria-label={p.accessibilityLabel} value={p.value} disabled={p.editable === false} maxLength={p.maxLength} onChange={(e) => p.onChangeText(e.target.value)} />,
  };
  const ui = {
    Button: (p: { disabled?: boolean; busy?: boolean; onPress: () => void; title: string }) => <button disabled={p.disabled || p.busy} onClick={p.onPress}>{p.title}</button>,
    Card: View, Muted: Text, Title: Text, SectionLabel: Text, Screen: View, fmtDays: (n: number | null) => (n === null ? '—' : String(n)),
  };
  const t = (k: string, v?: Record<string, unknown>) => (v ? `${k} ${Object.values(v).join('|')}` : k);
  const screens = load('mobile/lib/ask.tsx', {
    react: React, 'react/jsx-runtime': jsx, 'react-native': native, './ui': ui, './errors': errors, './i18n': { t },
    './api': { apiPostV2 }, '../../lib/mobile-api/v2/ask': v2ask, 'expo-router': { router: { push } },
    './design': { DesignText: Text, useTenantDesign: () => ({ design: DEFAULT_MOBILE_DESIGN, palette: mobilePalette(DEFAULT_MOBILE_DESIGN, 'dark') }) },
    './session': { useSession: () => ({ signOut }) },
  });
  const posted = (n = 0) => apiPostV2.mock.calls[n] as [string, unknown, Record<string, unknown>, Record<string, unknown>, unknown, Record<string, unknown>];
  return Object.assign({} as Loaded, screens, { apiPostV2, push, signOut, posted });
}
const type = (text: string) => fireEvent.change(screen.getByLabelText('askPlaceholder'), { target: { value: text } });
const send = () => fireEvent.click(screen.getByText('askSend'));
afterEach(cleanup);

describe('Ask screen', () => {
  it('sends one question with the long command timeout and shows the reply as plain text with its known screens', async () => {
    const f = fixture();
    f.apiPostV2.mockResolvedValueOnce(answer({ reply: 'See it on My Leave.', links: [{ screen: 'leave' }, { screen: 'admin' }], privacyNotice: 'strict' }));
    render(<f.AskScreen />);
    expect(screen.getByText('askSend')).toBeDisabled();
    type('  How much leave do I have?  ');
    send();
    // The question shows at once with the answering line; the box is cleared and locked while one is in flight.
    expect(screen.getByText('How much leave do I have?')).toBeTruthy();
    await screen.findByText('See it on My Leave.');
    const [path, schema, body, query, signal, options] = f.posted();
    expect(path).toBe('v2/ask');
    expect(schema).toBe(v2ask.AskResultV2);
    expect(body).toEqual({ question: 'How much leave do I have?' });
    expect(query).toEqual({});expect(signal).toBeUndefined();
    expect(options).toEqual({ timeoutMs: f.ASK_TIMEOUT_MS });
    // Past the server's deadline, short of the proxy's read timeout: the app gets the closed answer, never a 504.
    expect(f.ASK_TIMEOUT_MS).toBe(v2ask.ASK_CLIENT_TIMEOUT_MS);
    expect(f.ASK_TIMEOUT_MS).toBeGreaterThan(v2ask.ASK_DEADLINE_MS);
    expect(f.ASK_TIMEOUT_MS).toBeLessThan(v2ask.MOBILE_PROXY_READ_TIMEOUT_MS);
    // A screen the app knows opens it; one it does not know offers nothing.
    expect(screen.getAllByText(/^inboxOpen|^askOpen/)).toHaveLength(1);
    fireEvent.click(screen.getByText('inboxOpenLeave'));
    expect(f.push).toHaveBeenCalledWith('/leave');
    expect(screen.getByText('askPrivacyStrict')).toBeTruthy();
    expect(screen.queryByText('askAnswering')).toBeNull();
    expect(f.askHref({ screen: 'constructor' })).toBeNull();
    expect(f.askHref(null)).toBeNull();
    expect(f.askHref({ screen: 'profile' })).toBe('/profile');
    expect(f.askHref({ screen: 'attendanceRequests' })).toBe('/attendance/requests');
  });

  it('carries the continuation to the next question, and New chat starts over without it', async () => {
    const f = fixture();
    f.apiPostV2.mockResolvedValueOnce(answer({ reply: 'First answer.', continuation: 'signed.one' }))
      .mockResolvedValueOnce(answer({ reply: 'Second answer.', continuation: 'signed.two' }))
      .mockResolvedValueOnce(answer({ reply: 'Fresh answer.', continuation: 'signed.three' }));
    render(<f.AskScreen />);
    expect(screen.queryByText('askNewChat')).toBeNull();
    type('First?');send();
    await screen.findByText('First answer.');
    type('Second?');send();
    await screen.findByText('Second answer.');
    expect(f.posted(1)[2]).toEqual({ question: 'Second?', continuation: 'signed.one' });
    fireEvent.click(screen.getByText('askNewChat'));
    expect(screen.queryByText('First answer.')).toBeNull();
    type('Fresh?');send();
    await screen.findByText('Fresh answer.');
    expect(f.posted(2)[2]).toEqual({ question: 'Fresh?' });
  });

  it('sends one question at a time: a second tap while one is in flight sends nothing', async () => {
    const f = fixture();
    let finish: (value: unknown) => void = () => {};
    f.apiPostV2.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    render(<f.AskScreen />);
    type('Once?');
    act(() => { send(); send(); });
    expect(f.apiPostV2).toHaveBeenCalledTimes(1);
    expect(screen.getByText('askAnswering')).toBeTruthy();
    expect(screen.getByLabelText('askPlaceholder')).toBeDisabled();
    await act(async () => { finish(answer({ reply: 'Only once.' })); });
    expect(screen.getByText('Only once.')).toBeTruthy();
    expect(screen.getByLabelText('askPlaceholder')).not.toBeDisabled();
  });

  it('shows a Leave card as its summary: a prepared one says to confirm on the web, and nothing on the phone confirms it', async () => {
    const f = fixture();
    f.apiPostV2.mockResolvedValueOnce(answer({ reply: 'A card is ready.', cards: [
      card(),
      card({ kind: 'decide', answer: 'page', startDate: '2027-01-05', endDate: '2027-01-07', days: 3, applicant: 'Fictional Applicant', destination: { screen: 'approvals' } }),
      card({ kind: 'giveBack', answer: 'page', cancelDates: ['2027-01-06', '2027-01-07'], destination: { screen: 'admin' } }),
    ] }));
    render(<f.AskScreen />);
    type('Apply annual leave on 5 January.');send();
    await screen.findByText('A card is ready.');
    expect(screen.getByText('task_leave')).toBeTruthy();
    expect(screen.getByText('approvalLeaveSummary Annual Leave|2027-01-05|1')).toBeTruthy();
    expect(screen.getAllByText('askCardConfirmOnWeb')).toHaveLength(1);
    expect(screen.getByText('askCardDecide')).toBeTruthy();
    expect(screen.getByText('approvalLeaveSummary Annual Leave|leaveDateSpan 2027-01-05|2027-01-07|3')).toBeTruthy();
    expect(screen.getByText('askCardApplicant Fictional Applicant')).toBeTruthy();
    expect(screen.getByText('task_leaveCancellation')).toBeTruthy();
    expect(screen.getByText('Annual Leave · leaveCancellationDates 2027-01-06, 2027-01-07')).toBeTruthy();
    expect(screen.getAllByText('askCardOnPage')).toHaveLength(2);
    // Only the card whose page the app has offers it; no button confirms, approves or applies anything.
    expect(screen.getAllByText(/^inboxOpen|^askOpen/)).toHaveLength(1);
    fireEvent.click(screen.getByText('inboxOpenApprovals'));
    expect(f.push).toHaveBeenCalledWith('/approvals');
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['inboxOpenApprovals', 'askSend', 'askNewChat']);
  });

  it('shows a refusal in its own words; a code this build does not know reads as the generic failure', async () => {
    const f = fixture();
    f.apiPostV2.mockResolvedValueOnce({ outcome: 'refused', code: 'not_available' });
    render(<f.AskScreen />);
    type('Hello?');send();
    expect((await screen.findByRole('alert')).textContent).toBe('askNotAvailable');
    expect(f.askRefusalText('budget_daily')).toBe('askBudgetDaily');
    expect(f.askRefusalText('something_newer')).toBe('askProviderError');
    expect(f.askRefusalText('constructor')).toBe('askProviderError');
  });

  it('answers a question the server cut at its deadline in plain words, not as an error, and keeps the question', async () => {
    const f = fixture();
    f.apiPostV2.mockResolvedValueOnce({ outcome: 'refused', code: 'took_too_long' })
      .mockResolvedValueOnce(answer({ reply: 'Shorter answer.' }));
    render(<f.AskScreen />);
    type('Summarise everything about my leave, pay and claims this year.');send();
    expect(await screen.findByText('askTookTooLong')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('askAnswering')).toBeNull();
    expect(screen.queryByText('unavailable')).toBeNull();expect(screen.queryByText('genericError')).toBeNull();
    // The words stay in the box, to shorten or send again; the conversation goes on (no continuation was given).
    expect((screen.getByLabelText('askPlaceholder') as HTMLTextAreaElement).value).toBe('Summarise everything about my leave, pay and claims this year.');
    expect(screen.getByLabelText('askPlaceholder')).not.toBeDisabled();
    type('My leave this year?');send();
    await screen.findByText('Shorter answer.');
    expect(f.posted(1)[2]).toEqual({ question: 'My leave this year?' });
    expect(f.askRefusalText('took_too_long')).toBe('askTookTooLong');
  });

  it('keeps the question when the send fails, and signs out when the session has ended', async () => {
    const f = fixture();
    f.apiPostV2.mockRejectedValueOnce(new errors.UnavailableError()).mockRejectedValueOnce(new errors.SignInRequiredError());
    render(<f.AskScreen />);
    type('Will this fail?');send();
    expect((await screen.findByRole('alert')).textContent).toBe('unavailable');
    expect((screen.getByLabelText('askPlaceholder') as HTMLTextAreaElement).value).toBe('Will this fail?');
    send();
    await waitFor(() => expect(f.signOut).toHaveBeenCalledTimes(1));
  });
});
