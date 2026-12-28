/**
 * Board 14ea8ebd — what the Employment tab's Save covers, drawn with the actual component in all six languages: which
 * fields can be typed in, the one line for an extended probation, the resignation summary in each of its states, and where
 * "Changed through Movement" leads HR who may change the employee and HR who may only view. The real page, the links
 * opened and the stored values are test/employment-tab-14ea8ebd.test.ts and test/personnel-tab-save-tabs.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';

vi.mock('next/link', () => ({
  __esModule: true,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  default: ({ href, children, ...rest }: any) => <a href={String(href)} {...rest}>{children}</a>,
}));

import en from '../messages/en.json'; import ms from '../messages/ms.json'; import zh from '../messages/zh.json';
import ta from '../messages/ta.json'; import th from '../messages/th.json'; import viMessages from '../messages/vi.json';
import { EmploymentDatesSections, resignationSummary, type EmploymentDatesValues } from '../app/admin/personnel/[employmentId]/employment-dates-sections';
import type { ResignationInformation } from '../core/movement';
import { movementHistoryHref, movementPageHref, movementPointer } from '../lib/personnel-movement-navigation';
import { EMPLOYEE, RESIGNATION } from './helpers/employment-dates-sections';

const LOCALES = { en, ms, zh, ta, th, vi: viMessages };
const ID = 'fictional-employment';
const RECORD = movementPointer(ID, { canCorrectMovement: true, canRehire: false });
const VIEW_ONLY = movementPointer(ID, { canCorrectMovement: false, canRehire: false });
afterEach(cleanup);

function draw({ locale = 'en', emp = {}, type = 'full_time', resignation = RESIGNATION.none, pointer = RECORD }: {
  locale?: keyof typeof LOCALES; emp?: Partial<EmploymentDatesValues>; type?: string; resignation?: ResignationInformation; pointer?: typeof RECORD;
} = {}) {
  const missing: string[] = [];
  const view = render(
    <NextIntlClientProvider locale={locale} messages={LOCALES[locale] as never} onError={(error) => missing.push(error.message)}>
      <form data-testid="form">
        <EmploymentDatesSections emp={{ ...EMPLOYEE, ...emp }} employmentType={type} groupServiceLabel="3 Months" currentServiceLabel="2 Months"
          resignation={resignation} pointer={pointer} historyHref={movementHistoryHref(ID)} viewHref={(id) => movementPageHref(ID, 'view', id)} />
      </form>
    </NextIntlClientProvider>,
  );
  expect(missing).toEqual([]);
  return view;
}
const posted = () => [...screen.getByTestId<HTMLFormElement>('form').elements].flatMap((el) => (el.getAttribute('name') ? [el.getAttribute('name')!] : []));
const headings = () => screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
const words = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
const section = (name: string) => screen.getByRole('region', { name });

describe('the sections', () => {
  it('are three, with four editable fields and nothing else that can be posted', () => {
    draw();
    expect(headings()).toEqual(['Employment Dates', 'Probation & Notice Period', 'Resignation']);
    expect(posted()).toEqual(['probationValue', 'probationUnit', 'confirmationDate', 'noticeBeforeConfirmationValue', 'noticeBeforeConfirmationUnit',
      'noticeAfterConfirmationValue', 'noticeAfterConfirmationUnit']);
    expect(screen.queryByText('Extended Probation Period')).toBeNull();
    // The join dates are text with their service under them, not boxes.
    const dates = section('Employment Dates');
    expect(dates.querySelectorAll('input, select, textarea')).toHaveLength(0);
    expect(words(dates.querySelector('dl'))).toBe('Group Join Date01-Sep-2026Group Service: 3 MonthsJoin Date01-Sep-2026Current Company Service: 2 Months');
  });

  it('keep the older month counts as the starting value of a period saved before units existed', () => {
    draw({ emp: { probationValue: null, probationUnit: null, probationMonths: 6, noticeBeforeConfirmationValue: null, resignationNoticeMonths: 4, noticeAfterConfirmationValue: null, shortNoticeMonths: 5 } });
    const value = (name: string) => document.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value;
    expect(['probationValue', 'probationUnit', 'noticeBeforeConfirmationValue', 'noticeAfterConfirmationValue'].map(value)).toEqual(['6', 'month', '4', '5']);
  });

  it('keep Contract for a contract employee and Internship for an intern, editable, after Probation & Notice Period', () => {
    const contract = draw({ type: 'contract' });
    expect(headings()).toEqual(['Employment Dates', 'Probation & Notice Period', 'Contract Information', 'Resignation']);
    expect(posted().slice(-4)).toEqual(['contractNumber', 'contractStartDate', 'contractEndDate', 'contractRemark']);
    // The start date falls back to the Group Join Date, for display.
    expect(document.querySelector<HTMLInputElement>('[name="contractStartDate"]')!.value).toBe('2026-09-01');
    expect(section('Contract Information')).toHaveTextContent('The contract expiry review uses this end date.');
    contract.unmount();
    draw({ type: 'intern' });
    expect(headings()).toEqual(['Employment Dates', 'Probation & Notice Period', 'Internship Information', 'Resignation']);
    expect(posted().at(-1)).toBe('internshipEndDate');
    expect(document.querySelector<HTMLInputElement>('[name="internshipEndDate"]')!.value).toBe('2027-02-28');
  });
});

describe('an extended probation', () => {
  it('is one read-only line under Confirmation Date, only when Movement recorded an extended date', () => {
    const plain = draw();
    expect(screen.queryByTestId('probation-extended-to')).toBeNull();
    plain.unmount();
    draw({ emp: { extendedConfirmationDate: '2027-02-28' } });
    const line = screen.getByTestId('probation-extended-to');
    expect(words(line)).toBe('Extended to 28-Feb-2027. View in Movement');
    expect(within(line).getByRole('link')).toHaveAttribute('href', movementHistoryHref(ID));
    expect(line.previousElementSibling!.querySelector('[name="confirmationDate"]')).not.toBeNull();
    expect(posted().filter((name) => name.startsWith('extended'))).toEqual([]);
  });
});

describe('the resignation summary', () => {
  const body = () => {
    const el = section('Resignation');
    return { text: [...el.children].slice(1).map(words), links: within(el).getAllByRole('link').map((link) => [link.textContent, link.getAttribute('href')]) };
  };
  const view = (id: string) => movementPageHref(ID, 'view', id);

  it('says there is none, with where to record one', () => {
    draw();
    expect(body()).toEqual({ text: ['No resignation recorded. Record in Movement'], links: [['Record in Movement', movementPageHref(ID, 'new')]] });
  });

  it.each([
    ['scheduled', RESIGNATION.scheduled, ['10-Dec-2026', '09-Jan-2027', '09-Jan-2027'], 'Scheduled in Movement, takes effect 09-Jan-2027. View in Movement'],
    ['applied', RESIGNATION.applied, ['20-Oct-2026', '20-Nov-2026', '13-Nov-2026'], 'Recorded in Movement, effective 20-Nov-2026. View in Movement'],
    ['applied, no tender date', RESIGNATION.appliedWithoutTender, ['Not set', '20-Nov-2026', '20-Nov-2026'], 'Recorded in Movement, effective 20-Nov-2026. View in Movement'],
  ])('%s: three dates as text and one line for their one origin', (_name, resignation, dates, line) => {
    draw({ resignation });
    expect(body()).toEqual({
      text: [`Tender Resignation Date${dates[0]}Resignation Date${dates[1]}Last Working Date${dates[2]}`, line],
      links: [['View in Movement', view('exit')]],
    });
    expect(section('Resignation').querySelectorAll('input')).toHaveLength(0);
  });

  it('keeps the word for a legacy record, and where to change it', () => {
    draw({ resignation: RESIGNATION.legacy });
    expect(body()).toEqual({
      text: ['Tender Resignation DateNot setResignation Date30-Jun-2024Last Working Date30-Jun-2024', 'Legacy record — no originating movement', 'Changed through Movement. Record in Movement'],
      links: [['Record in Movement', movementPageHref(ID, 'new')]],
    });
  });

  it('names the origin under each date when they differ', () => {
    draw({ resignation: RESIGNATION.mixed });
    expect(body()).toEqual({
      text: ['Tender Resignation Date20-Oct-2026Legacy record — no originating movementResignation Date20-Nov-2026Movement · 20-Nov-2026Last Working DateNot setNo recorded date', 'Changed through Movement. Record in Movement'],
      links: [['Movement · 20-Nov-2026', view('exit')], ['Record in Movement', movementPageHref(ID, 'new')]],
    });
  });

  it('two movements are two origins, even when both are applied', () => {
    const applied = RESIGNATION.applied;
    const source = { ...applied.resignationDate.source, movementId: 'another' } as (typeof applied.resignationDate)['source'];
    expect(resignationSummary({ ...applied, resignationDate: { ...applied.resignationDate, source } })).toEqual({ kind: 'dates', source: null });
    expect(resignationSummary(applied)).toEqual({ kind: 'dates', source: applied.tenderResignationDate.source });
    expect(resignationSummary(null)).toEqual({ kind: 'none' });
  });
});

describe('where "Changed through Movement" leads', () => {
  it('the new event for HR who may correct or rehire, the history for HR who may only view', () => {
    const record = { kind: 'record', href: `/admin/personnel/${ID}/movement/new` };
    expect(movementPointer(ID, { canCorrectMovement: true, canRehire: false })).toEqual(record);
    expect(movementPointer(ID, { canCorrectMovement: false, canRehire: true })).toEqual(record);
    expect(movementPointer(ID, { canCorrectMovement: false, canRehire: false })).toEqual({ kind: 'history', href: `/admin/personnel/${ID}?tab=careerMovement#section-assignment-history` });
  });

  it('HR who may only view are never shown a link to the new event', () => {
    for (const resignation of Object.values(RESIGNATION)) {
      const { unmount } = draw({ pointer: VIEW_ONLY, resignation, emp: { extendedConfirmationDate: '2027-02-28' } });
      const links = screen.getAllByRole('link');
      expect(links.map((link) => link.getAttribute('href')).filter((href) => href!.includes('/movement/new'))).toEqual([]);
      expect(screen.getAllByRole('link', { name: 'View movement history' }).every((link) => link.getAttribute('href') === movementHistoryHref(ID))).toBe(true);
      unmount();
    }
  });
});

describe('six languages', () => {
  it('say every new line in their own words, with no missing message', () => {
    const seen = new Map<string, string>();
    for (const locale of Object.keys(LOCALES) as (keyof typeof LOCALES)[]) {
      const info = LOCALES[locale].people.detail.employmentInfo, sources = LOCALES[locale].people.detail.resignationInformation;
      for (const [resignation, line] of [[RESIGNATION.none, info.noResignation], [RESIGNATION.scheduled, sources.scheduledLine.replace('{date}', '09-Jan-2027')],
        [RESIGNATION.applied, sources.recordedLine.replace('{date}', '20-Nov-2026')], [RESIGNATION.legacy, sources.legacySource]] as const) {
        const { unmount } = draw({ locale, resignation, type: 'contract', emp: { extendedConfirmationDate: '2027-02-28' } });
        expect(headings(), locale).toEqual([info.datesGroup, info.probationNoticeGroup, info.contractGroup, info.resignationGroup]);
        expect(words(section(info.resignationGroup)), locale).toContain(line);
        expect(words(screen.getByTestId('probation-extended-to')), locale).toBe(`${info.extendedTo.replace('{date}', '28-Feb-2027')} ${info.viewInMovement}`);
        unmount();
      }
      for (const key of ['probationNoticeGroup', 'resignationGroup', 'assignmentViewOnlyNote', 'movementHistoryLink', 'viewInMovement', 'extendedTo', 'noResignation', 'resignationMovementLink', 'contractNote', 'companyLockedNote'] as const) {
        if (locale === 'en') seen.set(key, info[key]);
        else expect(info[key], `${locale} ${key}`).not.toBe(seen.get(key));
      }
    }
  });

  it('the three cards after it have their name and one line, and the new employee form uses the same name', () => {
    for (const [locale, messages] of Object.entries(LOCALES)) {
      const { detail, wizard } = messages.people;
      expect(wizard.sections.directSuperior, locale).toBe(detail.directSuperiorTitle);
      for (const text of [detail.directSuperiorCaption, detail.delegationsTitle, detail.delegationsCaption, messages.costAllocations.description]) expect(text.trim(), locale).not.toBe('');
      expect(detail.employmentInfo, locale).not.toHaveProperty('superiorNote');
    }
    expect([en.people.detail.directSuperiorTitle, en.people.detail.delegationsTitle, en.costAllocations.title]).toEqual(['Reporting Relationship', 'Delegation Management', 'Cost Center Allocation']);
    // The field itself, and My Profile, still say Direct Superior.
    expect(en.people.detail.directSuperiorLabel).toBe('Direct Superior');
    expect(en.people.detail.benefitEffective.history.title).toBe('Job Grade & Leave Entitlement History');
    // Also shown as an error when a transaction lands between opening the page and saving, so it names the way out.
    expect(en.people.detail.employmentInfo.companyLockedNote).toContain('Transfer');
  });
});
