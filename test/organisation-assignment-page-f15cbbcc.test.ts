/**
 * Board f15cbbcc — Organisation Assignment on the Employment tab of the real employee page, and the company correction on
 * its new page, Movement > First Hired > Edit. The forms are read from the drawn page and posted to the real server
 * action, for HR who may change the employee, HR who may only view, and HR of one company.
 *
 * Same harness as test/employment-tab-14ea8ebd.test.ts. Fictional fixtures only; every date is counted from the HR day.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { session } = vi.hoisted(() => ({ session: { s: null as unknown, scopeIds: [] as string[] } }));

/** One translator per namespace: building one walks the whole catalogue. */
const translators = vi.hoisted(() => new Map<string, unknown>());
async function translatorOf(namespace?: string) {
  const { createTranslator } = await vi.importActual<typeof import('next-intl')>('next-intl');
  const messages = (await import('../messages/en.json')).default;
  const key = namespace ?? '';
  if (!translators.has(key)) translators.set(key, createTranslator({ locale: 'en', messages, namespace: namespace as never, timeZone: 'Asia/Kuala_Lumpur', onError: () => undefined }));
  return translators.get(key);
}
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;${url}` }); },
  notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
  unstable_rethrow: (error: { digest?: string }) => { if (error.digest?.startsWith('NEXT_REDIRECT')) throw error; },
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/admin/personnel/x',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
  headers: async () => new Headers(),
}));
vi.mock('@/lib/scope', () => ({ scopedAdmin: async () => session, getScopeIds: async () => session.scopeIds }));
vi.mock('@/lib/session', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/session')>()), getSession: async () => session.s }));
vi.mock('next-intl/server', async () => {
  const { createFormatter } = await import('next-intl');
  return {
    getTranslations: async (ns?: string | { namespace?: string }) => translatorOf(typeof ns === 'string' ? ns : ns?.namespace),
    getLocale: async () => 'en',
    getMessages: async () => (await import('../messages/en.json')).default,
    getFormatter: async () => createFormatter({ locale: 'en', timeZone: 'Asia/Kuala_Lumpur' }),
  };
});
vi.mock('next-intl', async (importOriginal) => {
  const real = await importOriginal<typeof import('next-intl')>();
  const messages = (await import('../messages/en.json')).default;
  const cache = new Map<string, unknown>();
  return {
    ...real,
    useTranslations: (namespace?: string) => {
      const key = namespace ?? '';
      if (!cache.has(key)) cache.set(key, real.createTranslator({ locale: 'en', messages, namespace: namespace as never, timeZone: 'Asia/Kuala_Lumpur', onError: () => undefined }));
      return cache.get(key);
    },
    useLocale: () => 'en',
    useFormatter: () => real.createFormatter({ locale: 'en', timeZone: 'Asia/Kuala_Lumpur' }),
    useTimeZone: () => 'Asia/Kuala_Lumpur',
    useMessages: () => messages,
  };
});

/** Group structure, with a switch that makes its read fail. */
const group = vi.hoisted(() => ({ fails: false, reads: 0 }));
vi.mock('../core/derived-organisation-display', async (importOriginal) => {
  const real = await importOriginal<typeof import('../core/derived-organisation-display')>();
  return { ...real, derivedOrganisationForForm: (...args: Parameters<typeof real.derivedOrganisationForForm>) => {
    group.reads += 1;
    return group.fails ? Promise.reject(new Error('Fictional Group structure outage')) : real.derivedOrganisationForForm(...args);
  } };
});

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { createMovementEvent } from '../core/movement';
import { hireEmployee, setReportingLine } from '../core/org';
import { createBusinessUnit } from '../core/admin';
import { companyOrganisationRunReport, decideCompanyOrganisationRun, prepareCompanyOrganisationRun, processCompanyOrganisationRun } from '../core/company-organisation';
import { createLocation } from '../core/location';
import { setLabelGlobal } from '../core/system-labels';
import { formatDmy } from '../lib/date-display';
import { movementPageHref } from '../lib/personnel-movement-navigation';
import { closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { asViewOnlyHr, employmentTab, everyLinkOpens, open, words } from './helpers/employment-tab-page';
import { day } from './helpers/movement-historical-fixture';
import { observeStatements } from './helpers/statement-observer';

const HIRED = day(-40);
const NOTE = 'Changed through Movement. ';
let b: Base;
let ctx: SessionContext;
let id: string;
let managerId: string;
/** The company the employee really belongs to: in another country, which Correct hire details refuses. */
let harbour: string;
let harbourSales: string;

/** The page's own actions, loaded after the page: core/movement and core/hire-correction import each other, and every
 *  screen reaches core/movement first. Loaded the other way round, movement history has no name for a hire correction. */
type PageActions = typeof import('../app/admin/personnel/[employmentId]/actions');
let saveMovementPageAction: PageActions['saveMovementPageAction'];
let changeEmploymentCompanyAction: PageActions['changeEmploymentCompanyAction'];

beforeAll(async () => {
  ({ saveMovementPageAction, changeEmploymentCompanyAction } = await import('../app/admin/personnel/[employmentId]/actions'));
  await migrateTestDb();
});
beforeEach(async () => {
  group.fails = false;
  await resetDb();
  b = await seedBase();
  ctx = await entitledCtx(b);
  await owner.db.update(schema.company).set({ country: 'MY' }).where(eq(schema.company.id, b.companyId));
  session.s = ctx;
  session.scopeIds = [b.companyId];
  managerId = (await hire('MANAGER', day(-900))).employmentId;
  id = (await hire('NADIA')).employmentId;
  await setReportingLine(ctx, { subordinateEmploymentId: id, managerEmploymentId: managerId, lineType: 'administrative', validFrom: HIRED } as never);
  [{ id: harbour }] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Harbour Pte Ltd', country: 'SG' }).returning({ id: schema.company.id });
  [{ id: harbourSales }] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: harbour, name: 'Harbour Sales' }).returning({ id: schema.department.id });
}, 180_000);
afterAll(closeAll);

const hire = (code: string, hiredOn = HIRED) => hireEmployee(ctx, {
  person: { fullName: `Fictional ${code}`, primaryEmail: `${randomUUID()}@example.test` },
  companyId: b.companyId, departmentId: b.deptA, positionId: b.positionId, employmentType: 'full_time', hiredOn, employeeCode: code,
});
const correctHire = (companyChange?: string, more = '') => open(`${movementPageHref(id, 'correct-hire')}${companyChange ? `?companyChange=${companyChange}` : ''}${more}`);
const block = (doc: Document) => doc.querySelector('#section-company-correction');
const optionsOf = (form: Element, name: string) => [...form.querySelectorAll(`select[name="${name}"] option`)].map((option) => [option.getAttribute('value'), words(option)]);
/** What the browser would post: the form's own hidden fields and what HR chose. */
const post = (form: Element, chosen: Record<string, string>) => {
  const data = new FormData();
  for (const input of form.querySelectorAll('input[type="hidden"]')) data.set(input.getAttribute('name')!, input.getAttribute('value') ?? '');
  for (const [name, value] of Object.entries(chosen)) {
    expect(form.querySelector(`[name="${name}"]`), `the form asks for ${name}`).not.toBeNull();
    data.set(name, value);
  }
  return data;
};
/** The address an action sent the browser to. */
const sentTo = async (work: Promise<unknown>) => {
  const error = await work.then(() => null, (cause: { digest?: string }) => cause);
  expect(error?.digest, `went nowhere: ${error}`).toMatch(/^NEXT_REDIRECT;/);
  return error!.digest!.slice('NEXT_REDIRECT;'.length);
};
const stored = async () => {
  const [employment] = await owner.db.select({ companyId: schema.employment.companyId }).from(schema.employment).where(eq(schema.employment.id, id));
  const [open] = await owner.db.select({ departmentId: schema.assignment.departmentId, positionId: schema.assignment.positionId, businessUnitId: schema.assignment.businessUnitId, locationId: schema.assignment.locationId })
    .from(schema.assignment).where(and(eq(schema.assignment.employmentId, id), isNull(schema.assignment.validTo), isNull(schema.assignment.supersededAt)));
  const lines = await owner.db.select({ manager: schema.reportingLine.managerEmploymentId }).from(schema.reportingLine)
    .where(and(eq(schema.reportingLine.subordinateEmploymentId, id), isNull(schema.reportingLine.validTo), isNull(schema.reportingLine.supersededAt)));
  return { companyId: employment.companyId, ...open, managers: lines.map((line) => line.manager) };
};
const activity = () => owner.db.execute(sql`insert into attendance (tenant_id, employment_id, attendance_date) values (${b.tenantId}, ${id}, ${day(-1)})`);

/** Every field of the section, by its caption, in the order on screen. */
const fieldsOf = (panel: Element) => [...panel.querySelectorAll('[data-organisation-group]')].map((node) => [
  words(node.querySelector('h4')), [...node.querySelectorAll('dl > div')].map((cell) => [words(cell.querySelector('dt')), [...cell.querySelectorAll('dd')].map(words).join(' | ')]),
]);

describe('the Employment tab, for HR who may change the employee', () => {
  it('shows the assignment as text in the three groups, with its date and two links, and nothing to type or save', async () => {
    const { panel, section, links } = await employmentTab(id);
    const block = panel.querySelector('[data-organisation-assignment]')!;
    // No activity yet: this is where the company used to be a list with a Continue button.
    expect(block.querySelectorAll('input, select, textarea, button, [role="combobox"], [contenteditable]')).toHaveLength(0);
    expect(panel.querySelector('[name="companyChange"], [name="newCompanyId"]')).toBeNull();
    // This company keeps no list for any of the eight, and the employee has no value: they are not shown, and neither is an empty group.
    expect(fieldsOf(panel)).toEqual([
      ['Organisation', [['Company', 'Acme Sdn Bhd'], ['Business Group', 'Not set'], ['Department', 'Finance']]],
      ['Job Assignment', [['Position', 'Executive'], ['Job Grade', 'Not set'], ['Employment Type', 'Full-time']]],
    ]);
    expect(section('Organisation Assignment')).toMatch(new RegExp(`^Organisation AssignmentCurrent assignment from ${formatDmy(HIRED)}`));
    expect(section('Organisation Assignment')).toMatch(/Changed through Movement\. Record a movement · Correct hire details$/);
    expect(links).toEqual(expect.arrayContaining([movementPageHref(id, 'new'), movementPageHref(id, 'correct-hire')]));
    await everyLinkOpens(links);
  }, 240_000);

  it('a list the company keeps shows its field; so does a value the list no longer has', async () => {
    await owner.db.insert(schema.profileOption).values({ tenantId: b.tenantId, category: 'division', value: 'north', label: 'Fictional North' } as never);
    await owner.db.update(schema.employment).set({ orgTeam: 'Fictional old team' }).where(eq(schema.employment.id, id));
    const { panel } = await employmentTab(id);
    const shown = Object.fromEntries(fieldsOf(panel) as [string, [string, string][]][]);
    expect(shown.Organisation).toContainEqual(['Division', 'Not set']);
    expect(shown['Other Assignment Details']).toEqual([['Team', 'Fictional old team']]);
    await owner.db.update(schema.employment).set({ orgDivision: 'north' }).where(eq(schema.employment.id, id));
    expect(Object.fromEntries(fieldsOf((await employmentTab(id)).panel) as [string, [string, string][]][]).Organisation).toContainEqual(['Division', 'Fictional North']);
  }, 180_000);

  it('after a movement it shows the new assignment from the movement\'s date; a new location alone leaves the date', async () => {
    await createMovementEvent(ctx, { employmentId: id, kind: 'orgAssignmentChange', effectiveDate: day(-10), departmentId: b.deptB } as never);
    let tab = await employmentTab(id);
    expect(tab.section('Organisation Assignment')).toContain(`Current assignment from ${formatDmy(day(-10))}`);
    expect(tab.section('Organisation Assignment')).toContain('DepartmentOperations');
    const { id: locationId } = await createLocation(ctx, { companyId: b.companyId, code: 'QUAY', name: 'Fictional Quay' });
    await createMovementEvent(ctx, { employmentId: id, kind: 'orgAssignmentChange', effectiveDate: day(-5), locationId } as never);
    tab = await employmentTab(id);
    expect(tab.section('Organisation Assignment')).toContain(`Current assignment from ${formatDmy(day(-10))}`);
    // Left: the same place now reads "Last assignment".
    await createMovementEvent(ctx, { employmentId: id, kind: 'termination', effectiveDate: day(-2), endDate: day(-2), terminationReasonCode: 'redundancy' } as never);
    tab = await employmentTab(id);
    expect(tab.section('Organisation Assignment')).toContain(`Last assignment from ${formatDmy(day(-10))}`);
    // A wrong first entry can still be corrected after an exit.
    expect(tab.links).toContain(movementPageHref(id, 'correct-hire'));
  }, 240_000);

  it('an old address with a chosen company opens the tab and changes nothing', async () => {
    const plain = await employmentTab(id), old = await employmentTab(id, { companyChange: harbour });
    expect(old.section('Organisation Assignment')).toBe(plain.section('Organisation Assignment'));
    expect(old.panel.querySelector('[name="newCompanyId"]')).toBeNull();
  }, 180_000);
});

describe('the Business Group on the tab', () => {
  const publish = async () => {
    const checker: SessionContext = { ...ctx, userId: await createAppUser(b.tenantId, null, 'hr_admin') };
    const unit = await createBusinessUnit(ctx, { companyId: b.companyId, code: 'REVIEWED', name: 'Fictional Independent Group' });
    await setLabelGlobal(ctx, { kind: 'business_unit', labelId: unit.id, isGlobal: true });
    const runId = await prepareCompanyOrganisationRun(ctx, { kind: 'mapping', companyIds: [b.companyId], effectiveOn: day(0), changes: [{ companyId: b.companyId, businessUnitId: unit.id, parentCompanyId: null }] });
    const { run } = await companyOrganisationRunReport(checker, runId);
    await decideCompanyOrganisationRun(checker, { id: runId, digest: run.digest, approve: true, reason: 'Reviewed fictional mapping' });
    let result = await processCompanyOrganisationRun(ctx, runId);
    for (let i = 0; result.state === 'staging' && i < 20; i += 1) result = await processCompanyOrganisationRun(ctx, runId);
    expect(result.state).toBe('published');
  };
  const cell = (panel: Element) => (fieldsOf(panel)[0][1] as [string, string][]).find(([caption]) => caption === 'Business Group')![1];

  it('comes from Group structure once a mapping is published, in the same place, with where it is set', async () => {
    const reads = group.reads;
    await publish();
    expect(cell((await employmentTab(id)).panel)).toBe('REVIEWED | Set from Group structure');
    // One bounded read with the page; the browser asks for nothing afterwards.
    expect(group.reads).toBe(reads + 1);
    // Group structure is in use and has nothing for the other company on the hire date: the correction says so, and offers
    // no list that would be ignored.
    const step = block(await correctHire(harbour))!;
    expect(step.querySelector('select[name="businessUnitId"]')).toBeNull();
    expect(step.querySelector('[data-business-group="kept"]')).not.toBeNull();
  }, 240_000);

  it('a failed read keeps the stored value, says so, and the page still opens', async () => {
    const unit = await createBusinessUnit(ctx, { companyId: b.companyId, code: 'STORED', name: 'Fictional Stored Group' });
    await owner.db.update(schema.assignment).set({ businessUnitId: unit.id }).where(eq(schema.assignment.employmentId, id));
    const stored = cell((await employmentTab(id)).panel);
    // By its name, as the list it is chosen from says it; not by its code.
    expect(stored).toBe('Fictional Stored Group');
    group.fails = true;
    expect(cell((await employmentTab(id)).panel)).toBe(`${stored} | Group structure is unavailable. Reload before saving organisation details.`);
  }, 180_000);
});

describe('HR who may only view', () => {
  it('sees the same section, only a link to the history, and is refused by the correction and by a forged post', async () => {
    const forged = post(block(await correctHire(harbour))!.querySelector('form')!, { departmentId: harbourSales });
    const before = await stored();
    const viewerPersonId = (await hire('VIEWER')).personId;
    await asViewOnlyHr({ b, ctx, session, employmentId: id, viewerPersonId }, async () => {
      const reads = group.reads;
      const { panel, section, links } = await employmentTab(id);
      expect(panel.querySelector('[data-organisation-assignment]')!.querySelectorAll('input, select, textarea, button, [role="combobox"]')).toHaveLength(0);
      expect(fieldsOf(panel)[0]).toEqual(['Organisation', [['Company', 'Acme Sdn Bhd'], ['Business Group', 'Not set'], ['Department', 'Finance']]]);
      expect(section('Organisation Assignment').endsWith(`${NOTE}View movement history`)).toBe(true);
      expect(links).not.toContain(movementPageHref(id, 'correct-hire'));
      // Group structure needs maintenance access: it is not asked, so nothing can be refused on the page.
      expect(group.reads).toBe(reads);
      await everyLinkOpens(links);
      await expect(open(movementPageHref(id, 'correct-hire'))).rejects.toThrow('NEXT_NOT_FOUND');
      expect(await saveMovementPageAction(null, forged)).toBe('Employee record or permission is unavailable.');
    });
    expect(await stored()).toEqual(before);
  }, 300_000);
});

describe('the company correction, on Movement > First Hired > Edit', () => {
  it('step 1 posts what the page reads, step 2 moves the employee to a company in another country, and the history opens', async () => {
    // Step 1: the current company and every company this HR administers.
    const first = await correctHire();
    const choose = block(first)!.querySelector('form')!;
    expect(words(block(first))).toContain('Wrong company?Only while the employee has no activity yet. The correct company applies from the Group Join Date.');
    expect(choose.getAttribute('action')).toBe(movementPageHref(id, 'correct-hire'));
    expect(optionsOf(choose, 'companyChange').sort()).toEqual([[b.companyId, 'Acme Sdn Bhd'], [harbour, 'Fictional Harbour Pte Ltd']].sort());
    // One way to change the company: Correct hire details below has no row for it while this is shown.
    expect(first.querySelector('#hire-information-hiredOn')).not.toBeNull();
    expect(first.querySelector('#hire-information-companyId')).toBeNull();

    // Step 2: the chosen company's own lists.
    const second = await correctHire(harbour);
    const move = block(second)!.querySelector('form')!;
    expect(words(move)).toContain('Moving toFictional Harbour Pte Ltd');
    expect(optionsOf(move, 'departmentId')).toEqual([['', 'None'], [harbourSales, 'Harbour Sales']]);
    expect(second.querySelector('#hire-information-companyId')).toBeNull();
    const before = await stored();
    expect(before).toMatchObject({ companyId: b.companyId, departmentId: b.deptA, managers: [managerId] });

    const landed = await sentTo(saveMovementPageAction(null, post(move, { departmentId: harbourSales })));
    expect(landed.split('#')[0]).toContain('toast=Saved');
    expect(new URL(landed, 'https://hr.example.test').pathname).toBe(movementPageHref(id, 'history'));
    // The reporting line to the old company's manager is gone, and a position of the old company with it.
    expect(await stored()).toEqual({ companyId: harbour, departmentId: harbourSales, positionId: null, businessUnitId: null, locationId: null, managers: [] });

    session.scopeIds = [b.companyId, harbour];
    await open(landed);
    // The employee page itself reads the Malaysian tax selection for everyone and does not open for a company elsewhere,
    // before and after this change. For the tab, the same record in a Malaysian company.
    await owner.db.update(schema.company).set({ country: 'MY' }).where(eq(schema.company.id, harbour));
    const { section } = await employmentTab(id);
    expect(section('Organisation Assignment')).toContain('Fictional Harbour Pte Ltd');
    // A correction, not a movement: from the first day, though the wrong version is still on record.
    expect(section('Organisation Assignment')).toContain(`Current assignment from ${formatDmy(HIRED)}`);
  }, 300_000);

  it('a missing Department, a company that was not chosen from the list, and activity that came first: the page keeps the form and says why', async () => {
    const move = block(await correctHire(harbour))!.querySelector('form')!;
    const before = await stored();
    expect(await saveMovementPageAction(null, post(move, { departmentId: '' }))).toBe('Invalid value selected.');
    const other = post(move, { departmentId: harbourSales });
    other.set('newCompanyId', randomUUID());
    expect(await saveMovementPageAction(null, other)).toEqual(expect.stringMatching(/\S/));
    // Activity recorded after the page was drawn.
    await activity();
    expect(await saveMovementPageAction(null, post(move, { departmentId: harbourSales }))).toBe('Locked after the first activity. Record a Transfer in Movement to change the company.');
    expect(await stored()).toEqual(before);
    // A post from the page as it was before this change still lands on the record with the message.
    const old = post(move, { departmentId: harbourSales });
    old.delete('movementPage');
    expect(await sentTo(changeEmploymentCompanyAction(old))).toMatch(new RegExp(`^/admin/personnel/${id}\\?error=Locked`));
    expect(await stored()).toEqual(before);
  }, 240_000);

  it('with activity there is no correction, whatever the address says, and Correct hire details has its Company row', async () => {
    await activity();
    for (const doc of [await correctHire(), await correctHire(harbour)]) {
      expect(block(doc)).toBeNull();
      expect(doc.querySelector('#hire-information-companyId')).not.toBeNull();
    }
    expect((await employmentTab(id)).links).toContain(movementPageHref(id, 'correct-hire'));
  }, 240_000);

  it('HR of one company is offered no other, and a forged post for one is refused', async () => {
    const forged = post(block(await correctHire(harbour))!.querySelector('form')!, { departmentId: harbourSales });
    const before = await stored();
    const userId = await createAppUser(b.tenantId, null, 'hr_admin');
    await owner.db.update(schema.roleAssignment).set({ companyId: b.companyId }).where(eq(schema.roleAssignment.appUserId, userId));
    session.s = { ...ctx, userId, grants: [{ role: 'hr_admin', companyId: b.companyId }] } satisfies SessionContext;
    for (const doc of [await correctHire(), await correctHire(harbour)]) {
      const form = block(doc)!.querySelector('form')!;
      expect(optionsOf(form, 'companyChange')).toEqual([[b.companyId, 'Acme Sdn Bhd']]);
      expect(form.querySelector('[name="newCompanyId"]')).toBeNull();
    }
    expect(await saveMovementPageAction(null, forged)).toEqual(expect.stringMatching(/\S/));
    expect(await stored()).toEqual(before);
  }, 240_000);

  it('an employee who has not started yet can be corrected both ways', async () => {
    id = (await hire('FUTURE', day(30))).employmentId;
    expect((await employmentTab(id)).section('Organisation Assignment')).toContain(`Current assignment from ${formatDmy(day(30))}`);
    expect(block(await correctHire())).not.toBeNull();
    const { correctHireDetails } = await import('../core/hire-correction');
    await correctHireDetails(ctx, { employmentId: id, changes: { departmentId: b.deptB }, reason: 'Fictional wrong first entry' });
    expect((await stored()).departmentId).toBe(b.deptB);
    const move = block(await correctHire(harbour))!.querySelector('form')!;
    await sentTo(saveMovementPageAction(null, post(move, { departmentId: harbourSales })));
    expect(await stored()).toMatchObject({ companyId: harbour, departmentId: harbourSales });
  }, 300_000);
});

describe('what the profile reads', () => {
  it('one read of Group structure with the page, and none of the company correction', async () => {
    // Once before counting, so that nothing read once per process is in the count.
    await employmentTab(id);
    const reads = group.reads;
    const { statements, transactions } = await observeStatements(() => employmentTab(id, { companyChange: harbour }));
    expect(statements.length).toBeGreaterThan(50);
    expect(group.reads).toBe(reads + 1);
    const having = (pattern: RegExp) => statements.filter((statement) => pattern.test(statement.sql)).length;
    expect(having(/company_organisation_tags/)).toBe(1);
    // The gate of the company correction is the only statement that looks at all of these at once.
    expect(having(/from toil_accrual[\s\S]*from travel_request[\s\S]*from roster_assignment/)).toBe(0);
    console.log(`f15cbbcc profile read: ${statements.length} statements in ${transactions} transactions`);
  }, 180_000);
});
