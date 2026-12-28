/**
 * r219 (7966ee35) — THE RENDER CHECK for "why Replacement Leave in Lieu is not available", in all six
 * locales and for both audiences.
 *
 * WHY A RENDER AND NOT A KEY CHECK. Every sentence this component prints is resolved through a map indexed
 * by the REASON (`REPLACEMENT_NOTICE_COPY`), and its placeholders are pulled from OTHER
 * namespaces — the settings screen's own switch captions and the sidebar's own menu path, so a sentence
 * telling an administrator to switch something on cannot call that switch a name the screen does not use.
 * A dynamic key and a cross-namespace interpolation are exactly the two shapes every static check in this
 * repo is blind to: a missing one paints `MISSING_MESSAGE` in the browser and still returns 200, passes
 * tsc, passes the suite and passes `next build` (AGENTS rule 6). Only a render sees it.
 *
 * ALSO PINNED HERE, and not statically assertable anywhere:
 *   · the ALLOWED path renders NOTHING unless the First Schedule consent is in play — so a page may mount
 *     this on the availability alone and the ordinary employee's screen is unchanged;
 *   · 2af612d5: an employee reads one plain sentence per cause and whom to ask, with no settings path, no name of a
 *     setting and nothing about pay; the same person, when they may change the setting, reads which control to use and gets
 *     a link; HR looking at somebody else reads the cause and where it is put right;
 *   · the wording that states a legal position is the reviewed one, letter for letter;
 *   · the control captions reach the sentence VERBATIM from the config screen's own catalogue entries, so
 *     a renamed switch renames itself inside every sentence that points at it.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi from '../messages/vi.json';
import zh from '../messages/zh.json';

import { ReplacementAvailabilityNotice } from '../components/leave/replacement-availability-notice';
import { REPLACEMENT_NOTICE_COPY, type ReplacementNoticeReason } from '../lib/replacement-availability';

const CATALOGUES = { en, ms, ta, th, vi, zh } as const;
type Locale = keyof typeof CATALOGUES;
const LOCALES = Object.keys(CATALOGUES) as Locale[];

/** Every reason the union can hold — from the map itself, so a sixth added without copy fails at the RENDER. */
const ALL_REASONS = Object.keys(REPLACEMENT_NOTICE_COPY) as ReplacementNoticeReason[];

/** next-intl paints the key path when a key does not resolve; a bare key leaking into the DOM is the same
 *  defect wearing a different hat, and so is a raw reason enum reaching a customer's screen. */
const looksUnresolved = (text: string) =>
  /MISSING_MESSAGE/.test(text) ||
  /replacementRequest\./.test(text) ||
  /\bunavailable\.[a-zA-Z]/.test(text) ||
  /\bconsentNotice\.[a-zA-Z]/.test(text) ||
  ALL_REASONS.some((r) => text.includes(r));

function renderNotice(
  locale: Locale,
  availability: { allowed: boolean; reason?: ReplacementNoticeReason; requiresFirstScheduleConsent?: boolean },
  audience: 'self' | 'admin',
  more: { setting?: { href: string; company: string } | null; refused?: boolean } = {},
) {
  return render(
    <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale]}>
      <ReplacementAvailabilityNotice availability={availability} audience={audience} {...more} />
    </NextIntlClientProvider>,
  );
}

type Words = { admin: { replacementCreditConfig: Record<string, string> }; replacementRequest: { unavailable: Record<string, string>; consentNotice: Record<string, string> } };
const configCopy = (locale: Locale) => (CATALOGUES[locale] as unknown as Words).admin.replacementCreditConfig;
const noticeCopy = (locale: Locale) => (CATALOGUES[locale] as unknown as Words).replacementRequest;
const policyCopy = (locale: Locale) =>
  (CATALOGUES[locale] as unknown as { admin: { replacementLeave: Record<string, string> } }).admin.replacementLeave;
const navCopy = (locale: Locale) => (CATALOGUES[locale] as unknown as { nav: Record<string, string> }).nav;

describe('r219: every reason says something, in every locale, to both audiences', () => {
  for (const locale of LOCALES) {
    for (const audience of ['self', 'admin'] as const) {
      it(`[${locale}/${audience}] every reason renders a resolved title and body`, () => {
        for (const reason of ALL_REASONS) {
          const { unmount } = renderNotice(locale, { allowed: false, reason }, audience);
          const box = screen.getByRole('status');
          const text = box.textContent ?? '';
          expect(looksUnresolved(text), `${locale}/${audience}/${reason} unresolved: ${text.slice(0, 120)}`).toBe(false);
          // Two lines, not one: the title names the cause and the body says what to do about it (or, for
          // the account-level ones, that there is nothing on this screen to do).
          expect(box.querySelectorAll('p').length, `${locale}/${audience}/${reason} shape`).toBe(2);
          expect(text.length, `${locale}/${audience}/${reason} empty`).toBeGreaterThan(20);
          unmount();
        }
      });
    }

    it(`[${locale}] the switches an administrator is sent to are named from the settings screen's own words`, () => {
      // A sentence that names a control is only worth reading when the screen it sends HR to calls the control that. Since
      // cc6006e7 the screen is Replacement Credit Configuration, with its own captions (2af612d5 took the last old ones out).
      const p = policyCopy(locale), config = configCopy(locale);
      const nav = navCopy(locale);
      // 75bdb706 — the settings are on Leave › Settings › Replacement Credit Configuration, named by the rail's and the
      // Settings card's own labels (it was Leave config › Replacement Credit, then its Rules tab).
      const path = `${nav.moduleLeave} › ${nav.leaveSettings} › ${nav.replacementCreditConfig}`;
      const notEnabled = renderNotice(locale, { allowed: false, reason: 'not_enabled' }, 'admin');
      const offText = screen.getByRole('status').textContent ?? '';
      expect(offText, `${locale} the button that starts it`).toContain(config.start);
      expect(offText, `${locale} menu path and screen name`).toContain(path);
      // …and NOT the other switch. r219 split these two states apart precisely so each sentence points at
      // ONE control; naming both again would restore the "one of these is off" guess it replaced.
      expect(offText, `${locale} not_enabled names the wrong switch too`).not.toContain(config.requestsSwitch);
      notEnabled.unmount();

      const requestsOff = renderNotice(locale, { allowed: false, reason: 'employee_requests_off' }, 'admin');
      const requestsOffText = screen.getByRole('status').textContent ?? '';
      expect(requestsOffText, `${locale} employee-request switch`).toContain(config.requestsSwitch);
      expect(requestsOffText, `${locale} menu path`).toContain(path);
      requestsOff.unmount();

      const fs = renderNotice(locale, { allowed: false, reason: 'first_schedule_protected' }, 'admin');
      const fsText = screen.getByRole('status').textContent ?? '';
      expect(fsText, `${locale} First Schedule switch`).toContain(p.allowEligibleLabel);
      expect(fsText, `${locale} First Schedule path`).toContain(path);
      fs.unmount();

      const elig = renderNotice(locale, { allowed: false, reason: 'not_eligible' }, 'admin');
      const eligText = screen.getByRole('status').textContent ?? '';
      expect(eligText, `${locale} eligibility section`).toContain(config.requestsTitle);
      expect(eligText, `${locale} menu path`).toContain(path);
      elig.unmount();
    });

    it(`[${locale}] the First Schedule consent note renders on the ALLOWED path`, () => {
      const { unmount } = renderNotice(locale, { allowed: true, requiresFirstScheduleConsent: true }, 'self');
      const text = screen.getByRole('status').textContent ?? '';
      expect(looksUnresolved(text), `${locale} consent unresolved`).toBe(false);
      expect(text.length).toBeGreaterThan(20);
      unmount();
    });
  }

  it('the two person-shaped reasons say something DIFFERENT to HR than to the employee', () => {
    // Same cause, different subject. If these two ever came back identical it would mean the admin key had
    // silently fallen back to the employee's second-person wording, which is the sentence HR must not read
    // on a screen that is about somebody else.
    for (const reason of ['not_eligible', 'first_schedule_protected'] as const) {
      const self = renderNotice('en', { allowed: false, reason }, 'self');
      const selfText = screen.getByRole('status').textContent ?? '';
      self.unmount();
      const admin = renderNotice('en', { allowed: false, reason }, 'admin');
      const adminText = screen.getByRole('status').textContent ?? '';
      admin.unmount();
      expect(selfText, `${reason} subject`).not.toEqual(adminText);
      // Case-folded: one of the two admin sentences opens with the subject, the other carries it mid-clause.
      expect(adminText.toLowerCase(), `${reason} admin wording`).toContain('this employee');
    }
  });

  it('cc6006e7: a credit held because no salary is on record says so to HR only', () => {
    const self = renderNotice('en', { allowed: false, reason: 'hr_check_needed' }, 'self');
    expect(Array.from(screen.getByRole('status').querySelectorAll('p'), (line) => line.textContent)).toEqual(['Credit is not available.', 'Please contact HR.']);
    self.unmount();
    const admin = renderNotice('en', { allowed: false, reason: 'hr_check_needed' }, 'admin');
    expect(screen.getByRole('status').textContent).toContain('No current salary on record. Add it, then try again.');
    admin.unmount();
    for (const locale of LOCALES) {
      const { unmount } = renderNotice(locale, { allowed: false, reason: 'hr_check_needed' }, 'self');
      const adminText = (CATALOGUES[locale] as unknown as { replacementRequest: { unavailable: Record<string, string> } }).replacementRequest.unavailable.hrCheckBodyAdmin;
      expect(screen.getByRole('status').textContent, locale).not.toContain(adminText);
      unmount();
    }
  });

  it('module_off does not send the employee anywhere either', () => {
    const { unmount } = renderNotice('en', { allowed: false, reason: 'module_off' }, 'self');
    expect(screen.getByRole('status').textContent).toBe('You cannot apply for credit yet.This system does not include Replacement Credit for your company. Please ask HR.');
    unmount();
  });

  it('module_off does not promise a date and does not send anyone to a setting', () => {
    // The plan tells the reporter the add-on is being provisioned; the SCREEN must not repeat a promise it
    // cannot keep or point at a switch that could never have changed the answer (AGENTS rule 28's spirit:
    // a caption asserting something that is not always true is worse than the gap it filled).
    const { unmount } = renderNotice('en', { allowed: false, reason: 'module_off' }, 'admin');
    const text = (screen.getByRole('status').textContent ?? '').toLowerCase();
    for (const forbidden of ['contact support', 'shortly', 'within', 'will be enabled', 'coming soon']) {
      expect(text, `module_off promises "${forbidden}"`).not.toContain(forbidden);
    }
    unmount();
  });

  it('an ALLOWED employee with nothing to warn about is shown nothing at all', () => {
    // The ordinary case, and the reason a page may mount this unconditionally: before this item the screen
    // rendered nothing here, and for everyone who can actually submit it still does.
    const { container, unmount } = renderNotice('en', { allowed: true }, 'self');
    expect(container.innerHTML).toBe('');
    unmount();
    const admin = renderNotice('en', { allowed: true, requiresFirstScheduleConsent: false }, 'admin');
    expect(admin.container.innerHTML).toBe('');
    admin.unmount();
  });

  it('a refusal with no reason renders nothing rather than an unexplained box', () => {
    // An empty "unavailable" box is the defect this whole item exists to end — it would be the silence the
    // reporter already lived through, wearing a border.
    const { container, unmount } = renderNotice('en', { allowed: false }, 'self');
    expect(container.innerHTML).toBe('');
    unmount();
  });
});

/** What an employee may not read here, in each language: the way to a setting, the name of one, and anything about pay. The
 *  legal wording is the exception, and it is pinned letter for letter instead. */
const PAY = {
  en: /salary|wage|\bpay\b|ceiling/i, ms: /gaji|upah|siling/i, ta: /சம்பள|ஊதிய|கூலி/, th: /เงินเดือน|ค่าจ้าง|ค่าล่วงเวลา/, vi: /lương|tiền công/i, zh: /薪|工资/,
} as const;
const LEGAL = ['firstScheduleTitle', 'firstScheduleBody', 'firstScheduleBodyAdmin'] as const;
const forbiddenNames = (locale: Locale) => {
  const nav = navCopy(locale), config = configCopy(locale), policy = policyCopy(locale);
  return ['›', nav.leaveSettings, nav.replacementCreditConfig, config.requestsSwitch, config.requestsTitle, config.selectButton, config.start,
    policy.enabledLabel, policy.employeeRequestLabel, policy.eligibilityTitle, policy.allowEligibleLabel];
};

describe('2af612d5: an employee who may not apply reads one plain sentence', () => {
  it('in English, word for word', () => {
    const said = Object.fromEntries(ALL_REASONS.filter((r) => r !== 'first_schedule_protected').map((reason) => {
      const { unmount } = renderNotice('en', { allowed: false, reason }, 'self');
      const lines = Array.from(screen.getByRole('status').querySelectorAll('p'), (line) => line.textContent);
      unmount();
      return [reason, lines];
    }));
    const TITLE = 'You cannot apply for credit yet.';
    expect(said).toEqual({
      module_off: [TITLE, 'This system does not include Replacement Credit for your company. Please ask HR.'],
      no_employment: [TITLE, 'No current employment record was found for you. Please ask HR.'],
      not_enabled: [TITLE, 'Your company does not use Replacement Credit. Please ask HR.'],
      employee_requests_off: [TITLE, 'Your company has not switched this on for employees. Please ask HR.'],
      not_eligible: [TITLE, 'HR has not included you among the employees who may apply. Please ask HR.'],
      not_claimable: [TITLE, 'Replacement Credit is not open to you today. Please ask HR.'],
      hr_check_needed: ['Credit is not available.', 'Please contact HR.'],
      no_leave_type: [TITLE, 'Your company has no Replacement Leave type for the credit to go to. Please ask HR.'],
    });
  });

  it.each(LOCALES)('[%s] with no settings path, no name of a setting and nothing about pay, and each cause has its own', (locale) => {
    const bodies = new Set<string>();
    for (const reason of ALL_REASONS) {
      if (reason === 'first_schedule_protected') continue;
      const { unmount, container } = renderNotice(locale, { allowed: false, reason }, 'self');
      const html = container.innerHTML;
      for (const name of forbiddenNames(locale)) expect(html, `${locale}/${reason} names ${name}`).not.toContain(name);
      expect(html, `${locale}/${reason} speaks of pay`).not.toMatch(PAY[locale]);
      expect(container.querySelector('a'), `${locale}/${reason} offers a link`).toBeNull();
      bodies.add(container.querySelectorAll('p')[1]!.textContent!);
      unmount();
    }
    expect(bodies.size).toBe(ALL_REASONS.length - 1);
  });

  it.each([
    ['en', '16faade4cc742fcfe67b62e110b1c61ef91f7fe3aaa96a9d1ecae7c36aacd3ac'],
    ['ms', 'd1db7a45cdadacd46300526f091d1e2b5f40b6d8bcf499269f53c93c08ed8137'],
    ['ta', '698abae2aad2a35440eadc701fcf6a9a49e9372b8832520198eba8b70d889af0'],
    ['th', '4c3eceab03164d296c7384678bec9c65e5e91680ff40e22cf7d0d0d90b576304'],
    ['vi', '882179ba12a69ae5efff64558fed4e28330bd97095699c125dd7534d410ccec9'],
    ['zh', 'df9081f17e9e84d2129da11e436ea0bb5c3df609dbb9664b895022019258fdfc'],
  ] as const)('[%s] the First Schedule notice and the agreement notice are the reviewed wording, unchanged', (locale, digest) => {
    // They state a legal position. Whoever changes one has it reviewed, and then changes this line.
    // Read from the file: an import has the group's own words for company and the like already filled in.
    const { unavailable, consentNotice } = (JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')) as Words).replacementRequest;
    const words = [...LEGAL.map((k) => unavailable[k]), consentNotice.title, consentNotice.body, consentNotice.bodyAdmin];
    expect(createHash('sha256').update(JSON.stringify(words)).digest('hex')).toBe(digest);
  });
});

describe('2af612d5: somebody who can change the setting reads which one, with a link to it', () => {
  const setting = { href: '/admin/leave-config/leave-credit/rules?company=c-1#employee-request-permission', company: 'Cendana Retail' };

  it('says what the approved picture says', () => {
    const { unmount } = renderNotice('en', { allowed: false, reason: 'employee_requests_off' }, 'self', { setting });
    expect(screen.getByRole('status').textContent).toBe('You cannot apply for credit yet.Employees of Cendana Retail may not ask for a credit. Switch on “Employees may ask for a credit” under Employee Request Permission.Open the setting');
    unmount();
  });

  it.each(LOCALES)('[%s] names the company and the control as the settings page writes them', (locale) => {
    const config = configCopy(locale);
    for (const [reason, names] of [['employee_requests_off', [config.requestsSwitch, config.requestsTitle]], ['not_eligible', [config.selectButton, config.requestsTitle]], ['not_enabled', [config.start]]] as const) {
      const { unmount } = renderNotice(locale, { allowed: false, reason }, 'self', { setting });
      const text = screen.getByRole('status').textContent ?? '';
      expect(looksUnresolved(text), text).toBe(false);
      for (const name of [setting.company, ...names]) expect(text, `${locale}/${reason}`).toContain(name);
      const link = screen.getByRole('link');
      expect(link.getAttribute('href')).toBe(setting.href);
      expect(link.textContent).toBe(noticeCopy(locale).unavailable.openSetting);
      unmount();
    }
  });

  it('a cause that page does not decide keeps the employee’s sentence, and offers no link', () => {
    for (const reason of ALL_REASONS.filter((r) => !REPLACEMENT_NOTICE_COPY[r].bodyManage)) {
      const plain = renderNotice('en', { allowed: false, reason }, 'self');
      const text = plain.container.textContent;
      plain.unmount();
      const { container, unmount } = renderNotice('en', { allowed: false, reason }, 'self', { setting });
      expect(container.textContent, reason).toBe(text);
      expect(container.querySelector('a'), reason).toBeNull();
      unmount();
    }
  });
});

it('2af612d5: when it is why a request was just refused, a screen reader says it at once', () => {
  renderNotice('en', { allowed: false, reason: 'employee_requests_off' }, 'self', { refused: true });
  expect(screen.getByRole('alert').textContent).toContain('Your company has not switched this on for employees. Please ask HR.');
});
