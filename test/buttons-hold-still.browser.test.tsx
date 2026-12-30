/**
 * A BUTTON THAT WORKS KEEPS ITS WIDTH, so nothing beside it moves (the shared button puts a spinner before its word). Measured in
 * a real engine, in the three themes, from a phone to a desktop, in English and in Tamil, whose words are the longest:
 *   · Generate Email beside the Work email box (59c30760);
 *   · Save beside Cancel in the form of an email address template (59c30760);
 *   · Duplicate beside Cancel in the prompt of the leave type list (a32e894e).
 * The spinner also stays off the word. Save in the Half Day Deduction dialog is in test/half-day-companies-a708233b.browser.test.tsx.
 * Fictional values only.
 */
import { useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

const edge = vi.hoisted(() => ({ duplicate: null as null | (() => Promise<unknown>) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/leave-config/types',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../app/admin/actions', () => ({ archiveLeaveTypeAction: vi.fn(), deleteLeaveTypeAction: vi.fn(), duplicateLeaveTypeAction: () => edge.duplicate!() }));
vi.mock('../app/admin/leave-config/types/leave-type-check-actions', () => ({ checkLeaveTypeInactiveAction: vi.fn(), checkLeaveTypeDeleteAction: vi.fn() }));

import '../app/globals.css';
import '../app/atelier.css';
import '../app/action-feedback.css';
import '../app/atelier-action-feedback.css';
import en from '../messages/en.json';
import ta from '../messages/ta.json';
import { LeaveTypeDuplicateButton } from '../app/admin/leave-config/types/leave-type-controls';
import { WorkEmailTemplateForm } from '../app/admin/settings/work-email/template-form';
import { WorkEmailRow, useWorkEmail } from '../components/work-email-field';
import { Field } from '../components/ui';
import type { WorkEmailSuggestion } from '../core/work-email-generator';

const RAW = { en, ta } as const;
type Locale = keyof typeof RAW;
const LOCALES = Object.keys(RAW) as Locale[];
const THEMES = ['atelier', 'classic', 'monolith'] as const;
const WIDTHS = [1360, 768, 640, 375] as const;
const cases = THEMES.flatMap((theme) => WIDTHS.map((width) => [theme, width] as const));

/** An answer that comes when the test gives it. */
const waiting = <T,>() => { let answer!: (value: T) => void; const promise = new Promise<T>((done) => { answer = done; }); return { promise, answer }; };
async function mount(theme: (typeof THEMES)[number], width: number, locale: Locale, children: ReactNode) {
  await page.viewport(width, 900);
  document.documentElement.setAttribute('data-ui-theme', theme);
  document.body.style.margin = '0';
  render(
    <NextIntlClientProvider locale={locale} timeZone="Asia/Kuala_Lumpur" messages={RAW[locale] as never}>
      <main data-testid="main" style={{ padding: 16 }}>{children}</main>
    </NextIntlClientProvider>,
  );
  await document.fonts.ready;
}
const half = (n: number) => Math.round(n * 2) / 2;
/** Where each box, button, link and line of words stands, and how large it is. */
const places = (inside: Element) => [...inside.querySelectorAll('input,button,a,label,p,h2')].filter((el) => el.getClientRects().length > 0)
  .map((el) => { const r = el.getBoundingClientRect(); return [el.tagName, ...[r.left, r.top, r.width, r.height].map(half)]; });
/** The words a button shows, without those it only keeps room for. */
const wordAt = (button: Element) => {
  const walk = document.createTreeWalker(button, NodeFilter.SHOW_TEXT), range = document.createRange();
  while (walk.nextNode()) {
    if (!walk.currentNode.textContent!.trim() || getComputedStyle(walk.currentNode.parentElement!).visibility === 'hidden') continue;
    range.selectNodeContents(walk.currentNode);
    return range.getBoundingClientRect();
  }
  throw new Error('the button shows no words');
};
/** Presses the button, and measures while it waits for its answer. */
async function holdsStill(inside: Element, button: HTMLElement, answer: () => void) {
  const before = places(inside);
  expect(before.length).toBeGreaterThan(2);
  await act(async () => { button.click(); });
  await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('true'));
  expect(places(inside), 'while it works').toEqual(before);
  const spinner = button.querySelector('.action-spinner')!.getBoundingClientRect(), around = button.getBoundingClientRect();
  expect(spinner.width).toBeGreaterThan(8);
  expect(spinner.left, 'the spinner is inside the button').toBeGreaterThanOrEqual(around.left);
  expect(spinner.right, 'the spinner is before the word, not on it').toBeLessThanOrEqual(wordAt(button).left + 0.5);
  await act(async () => { answer(); });
}

afterEach(async () => {
  cleanup();
  document.documentElement.removeAttribute('data-ui-theme');
  document.body.style.margin = '';
  await page.viewport(1280, 720);
});

function WorkEmailBox({ ask }: { ask: () => Promise<WorkEmailSuggestion> }) {
  const [email, setEmail] = useState('typed@example.net');
  const workEmail = useWorkEmail({ about: () => 'one employee', ask, fill: setEmail, typedAtFirst: true });
  return (
    <WorkEmailRow workEmail={workEmail} hint="press">
      {(input) => <Field label="Work email"><input {...input} value={email} onChange={(event) => setEmail(event.target.value)} /></Field>}
    </WorkEmailRow>
  );
}

describe('a button that works keeps its width', () => {
  it.each(cases)('%s at %i pixels: Generate Email, and the box beside it', async (theme, width) => {
    for (const locale of LOCALES) {
      const question = waiting<WorkEmailSuggestion>();
      await mount(theme, width, locale, <WorkEmailBox ask={() => question.promise} />);
      const main = screen.getByTestId('main'), button = screen.getByRole('button', { name: RAW[locale].people.workEmail.generate });
      const [boxes, word] = [places(main).slice(0, 3), half(wordAt(button).left)];
      await holdsStill(main, button, () => {
        expect(half(wordAt(button).left), 'the word stays where it is').toBe(word);
        question.answer({ ok: false, reason: 'none' });
      });
      await waitFor(() => expect(button.getAttribute('aria-busy')).toBe('false'));
      expect(places(main).slice(0, 3), 'answered').toEqual(boxes);
      cleanup();
    }
  });

  it.each(cases)('%s at %i pixels: Save in the form of a template, and Cancel beside it', async (theme, width) => {
    for (const locale of LOCALES) {
      const save = waiting<{ ok: true }>();
      await mount(theme, width, locale, (
        <WorkEmailTemplateForm
          initial={{ id: null, version: 0, name: 'Fictional Harbour rule', allCompanies: true, companyIds: [], rule: 'initials', whenTaken: 'number', domain: 'harbour.example.com', active: true }}
          groupAdmin companies={[{ id: 'c-1', name: 'Fictional Harbour' }]} listHref="/admin/settings/work-email" nameMax={120} saveAction={() => save.promise}
        />
      ));
      await holdsStill(screen.getByTestId('main'), screen.getByRole('button', { name: RAW[locale].workEmailSettings.save }), () => save.answer({ ok: true }));
      cleanup();
    }
  });

  it.each(cases)('%s at %i pixels: Duplicate in its prompt, and Cancel beside it', async (theme, width) => {
    for (const locale of LOCALES) {
      const made = waiting<{ ok: true; navigate: string }>();
      edge.duplicate = () => made.promise;
      await mount(theme, width, locale, (
        <LeaveTypeDuplicateButton openNow type={{ id: '0aaaaaaa-0000-4000-8000-000000000001', name: 'Fictional Study Leave', code: 'STUDY_FIC', archived: false, balanceSourceName: null, earnedNotCopied: false }} />
      ));
      const dialog = await screen.findByTestId('leave-type-duplicate-dialog');
      await holdsStill(dialog, within(dialog).getByTestId('duplicate-confirm'), () => made.answer({ ok: true, navigate: '/admin/leave-config/policy?leaveType=0aaaaaaa-0000-4000-8000-000000000002' }));
      await waitFor(() => expect(screen.queryByTestId('leave-type-duplicate-dialog')).toBeNull());
      cleanup();
    }
  });
});
