/**
 * r288 (8521e160) — THE TERMINAL STATES ON NOTICE BOARD, RENDERED AND DRIVEN.
 *
 * 864b2f2d MOVED THE LEAVE ADJUSTMENTS HALF OUT: that screen picks people with the server-searched picker now
 * (components/employee-picker.tsx). The same claims are made about it in test/employee-picker.dom.test.tsx (what a
 * search offers and says, both doors, one person once) and test/leave-adjustment-step-flow.dom.test.tsx (nobody
 * chosen stops Next; a failed count shows no earlier number and does not go on saying it is working).
 *
 * ── WHY THIS FILE IS A RENDER AND NOT A SOURCE SCAN ───────────────────────────────────────────────────
 * Every claim here is about what an operator SEES after typing and clicking: which rows are offered, what
 * is said when none are, and whether the button that saves is reachable. A scan can assert the strings exist; only a render can
 * assert they appear at the right moment. Six vacuous guards were found in this session, and the ones that
 * mattered were scans matching code the defect had left intact.
 *
 * ── THE HALF THAT WAS MISSING LAST ROUND ──────────────────────────────────────────────────────────────
 * §A ① a search WITH matches · ② a search with NO matches that NAMES what was searched · ③ zero selected
 * refused before Save. §B the two doors producing ONE posted list.
 *
 * Scope note (inherited from client-pager.dom.test.tsx): jsdom applies no CSS and computes no layout, so a
 * row the popover is FILTERING OUT is asserted as the `hidden` class the component sets, not as computed
 * visibility. `offered()` below encodes that once.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import messages from '../messages/en.json';
import { NoticeForm, type NoticeFormLabels } from '../components/notice/notice-form';
import { mergeEmploymentSelection } from '../lib/employment-selection';

const N = messages.notices as unknown as Record<string, string>;

/** Real-shaped employment ids: the field holds uuids, and a fixture that pretends otherwise proves less. */
const IRWIN = '11111111-1111-4111-8111-111111111111';
const NADIA = '22222222-2222-4222-8222-222222222222';
const DANIEL = '33333333-3333-4333-8333-333333333333';

const employees = [
  // Ordered by full name, as `listEmployees` returns them — neither picker may re-sort.
  { id: DANIEL, name: 'Daniel Tan', employeeCode: 'EMP-0005' },
  { id: IRWIN, name: 'Irwin Tan', employeeCode: 'EMP-0008' },
  // No Employee ID: the column is nullable, and a chip must read "Nadia Rahim", never "Nadia Rahim · null".
  { id: NADIA, name: 'Nadia Rahim', employeeCode: null },
];

// ── the mount ────────────────────────────────────────────────────────────────────────────────────────

/**
 * The copy object built EXACTLY as app/admin/notice-board/{new,[id]}/page.tsx build it — one `t()` call per
 * label, so a key this component needs but no page passes shows up here as `undefined`, not as a plausible
 * placeholder. (`test/r288-employee-pickers.test.ts` §C pins that the pages themselves pass them.)
 */
const noticeLabels: NoticeFormLabels = {
  popupUntilRevisionAcknowledged:'Until the current version is acknowledged or expires',
  attachmentLocale:'en',
  attachments:{title:'Attachments',help:'Up to5files,10MiB each',choose:'Choose file',add:'Add file',pending:'Uploading',remove:'Remove',saveFirst:'Save a draft first',saveHint:'Save to include files',file:'Check file',tooLarge:'Too large',changed:'Reload changed notice',limit:'Five files maximum',unavailable:'Unavailable',failed:'Upload failed'},
  category:'Category',summary:'Summary',pinned:'Pin notice',requiresAcknowledgement:'Require acknowledgement',acknowledgementHelp:'Each changed content version needs its own explicit acknowledgement.',
  authoringCompany:N.authoringCompany,chooseAuthoringCompany:N.chooseAuthoringCompany,groupAuthoring:N.groupAuthoring,authoringCompanyHelp:N.authoringCompanyHelp,noAuthoringScope:N.noAuthoringScope,
  sectionBasics: N.sectionBasics,
  sectionContent: N.sectionContent,
  sectionAudience: N.sectionAudience,
  sectionDelivery: N.sectionDelivery,
  fTitle: N.fTitle,
  fStartOn: N.fStartOn,
  fEndOn: N.fEndOn,
  fShowEndDate: N.fShowEndDate,
  fBody: N.fBody,
  fBodyHelp: N.fBodyHelp,
  write: N.write,
  preview: N.preview,
  previewEmpty: N.previewEmpty,
  byCriteria: N.byCriteria,
  byIndividual: N.byIndividual,
  companies: N.fCompanies,
  departments: N.fDepartments,
  employmentTypes: N.fEmploymentTypes,
  employeePicker: N.fEmployeePicker,
  employeeNoneChosen: N.fEmployeeNoneChosen,
  employeeSearch: N.fEmployeeSearch,
  employeeNoMatchTemplate: N.fEmployeeNoMatch,
  employeeNonePicked: N.fEmployeeNonePicked,
  employeeSelectedCountTemplate: N.fEmployeeSelectedCount,
  employeeSelectAll: N.fEmployeeSelectAll,
  employeeClearAll: N.fEmployeeClearAll,
  employeeRemoveTemplate: N.fEmployeeRemove,
  pasteAlternative: N.fPasteAlternative,
  pasteAlternativeHelp: N.fPasteAlternativeHelp,
  pasteUnmatchedTemplate: N.fPasteUnmatched,
  everyoneWarning: N.everyoneWarning,
  targetingFrozen: N.targetingFrozen,
  fNotify: N.fNotify,
  fNotifyHelp: N.fNotifyHelp,
  fPopup: N.fPopup,
  fPopupFrequency: N.fPopupFrequency,
  popupOnce: N.popupOnce,
  popupUntilAcknowledged: N.popupUntilAcknowledged,
  submit: N.saveDraft,
};

function mountNotice(over: { employmentIds?: string[]; targetMode?: 'criteria' | 'individual';authoring?:Parameters<typeof NoticeForm>[0]['authoring'];idField?:string } = {}) {
  return render(
    <NoticeForm
      authoring={over.authoring??{groupAllowed:true,companies:[{value:'c1',label:'Acme'}],owner:null}}
      idField={over.idField}
      action={() => {}}
      values={{
        title: 'Town hall',
        body: 'Body',
        startOn: '2026-08-01',
        endOn: '2026-08-31',
        showEndDate: false,
        targetMode: over.targetMode ?? 'criteria',
        criteria: {},
        employmentIds: over.employmentIds ?? [],
        notifyOnPublish: false,
        popupEnabled: false,
        popupFrequency: 'once',
      }}
      companies={[{ value: 'c1', label: 'Acme' }]}
      departments={[]}
      employmentTypes={[]}
      orgCriteria={[]}
      employees={employees}
      targetingFrozen={false}
      labels={noticeLabels}
    />
  );
}

// ── shared probes ────────────────────────────────────────────────────────────────────────────────────

const searchBox = (placeholder: string) => screen.getByPlaceholderText(placeholder) as HTMLInputElement;
const panelOf = (placeholder: string) => searchBox(placeholder).parentElement!;

describe('Notice authoring company is separate from audience filters',()=>{
 it('explains the actual popup stop condition when explicit acknowledgement is enabled',async()=>{
  const user=userEvent.setup();const view=mountNotice();
  expect(screen.getByRole('option',{name:noticeLabels.popupUntilAcknowledged})).toBeInTheDocument();
  await user.click(screen.getByRole('checkbox',{name:noticeLabels.requiresAcknowledgement}));
  expect(screen.getByRole('option',{name:noticeLabels.popupUntilRevisionAcknowledged})).toBeInTheDocument();
  expect(new FormData(view.container.querySelector('form')!).get('requiresAcknowledgement')).toBe('on');
  await user.click(screen.getByRole('checkbox',{name:noticeLabels.requiresAcknowledgement}));
  expect(screen.getByRole('option',{name:noticeLabels.popupUntilAcknowledged})).toBeInTheDocument();
 });

 it('offers only the actual scoped company and posts it as the authoring boundary',()=>{
  const view=mountNotice({authoring:{groupAllowed:false,companies:[{value:'c1',label:'Acme'}],owner:null}});
  const select=screen.getByRole('combobox',{name:N.authoringCompany});expect(select).toHaveValue('c1');
  expect(screen.queryByRole('option',{name:N.groupAuthoring})).toBeNull();
  expect(new FormData(view.container.querySelector('form')!).get('authoringCompany')).toBe('c1');
 });
 it('requires a deliberate group selection and freezes the saved owner independently of audience editing',async()=>{
  const user=userEvent.setup(),view=mountNotice();
  const select=screen.getByRole('combobox',{name:N.authoringCompany});expect(select).toBeRequired();expect(select).toHaveValue('');
  await user.selectOptions(select,'group');expect(new FormData(view.container.querySelector('form')!).get('authoringCompany')).toBe('group');view.unmount();
  const saved=mountNotice({idField:IRWIN,authoring:{groupAllowed:true,companies:[{value:'c1',label:'Acme'}],owner:{companyId:'c1',label:'Acme'}}});
  expect(screen.queryByRole('combobox',{name:N.authoringCompany})).toBeNull();
  expect(new FormData(saved.container.querySelector('form')!).get('authoringCompany')).toBe('c1');
 });
 it('explains unavailable authoring scope and disables saving',()=>{
  mountNotice({authoring:{groupAllowed:false,companies:[],owner:null}});
  expect(screen.getByRole('alert')).toHaveTextContent(N.noAuthoringScope);
  expect(screen.getByRole('button',{name:N.saveDraft})).toBeDisabled();
 });
});

/**
 * The option rows the popover is currently OFFERING. Every option stays mounted; the component narrows by
 * putting `hidden` on the rows it filters out (see the scope note in this file's header), so "offered"
 * means "mounted without that class".
 */
const offered = (placeholder: string): string[] =>
  [...panelOf(placeholder).querySelectorAll('label')]
    .filter((el) => !el.className.includes('hidden'))
    .map((el) => el.textContent?.trim() ?? '');

/**
 * The paste box, by its POSTED NAME rather than its accessible name.
 *
 * REASON, so a later reader does not read this as laziness: <Field> renders a <label> wrapping the caption,
 * the control AND the help paragraph, so this textarea's computed accessible name is the caption plus the
 * whole of the help sentence. Matching on that would be a test of the help text's wording. That the field
 * is LABELLED is asserted separately, once per screen, in §B.
 */
const pasteBox = (root: HTMLElement) =>
  root.querySelector('textarea[name="employmentIdsRaw"]') as HTMLTextAreaElement;

/**
 * What the form would actually POST, run through the SAME merge the two server actions run. This is the
 * seam the whole round turns on: the popover's hidden-input contract plus the paste box, read the way
 * `idsFrom` / `inputFrom` read them.
 */
const postedIds = (root: HTMLElement): string[] => {
  const form = root.querySelector('form') ?? (root.closest('form') as HTMLFormElement);
  const fd = new FormData(form as HTMLFormElement);
  // r289 — an empty population: every reference this file pastes is an internal employment uuid, which is
  // the arm that must keep working untouched. Resolution by Employee ID is pinned in
  // test/r289-paste-employee-code.dom.test.tsx, which mounts this same form.
  return mergeEmploymentSelection(
    fd.getAll('employmentIds').map(String),
    String(fd.get('employmentIdsRaw') ?? ''),
    [],
  );
};

beforeEach(() => {
  window.localStorage.clear();
});

/** Switch the Notice Board audience step to "Specific people". */
async function openNoticeIndividual(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('radio', { name: N.byIndividual }));
}

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════
describe('r288 §A · NOTICE BOARD — the three terminal states', () => {
  it('① A SEARCH WITH MATCHES offers exactly the matching rows, and no empty-state line', async () => {
    const user = userEvent.setup();
    mountNotice();
    await openNoticeIndividual(user);
    await user.click(screen.getByRole('button', { name: N.fEmployeePicker }));

    expect(offered(N.fEmployeeSearch)).toHaveLength(3);
    await user.type(searchBox(N.fEmployeeSearch), 'Irwin');
    expect(offered(N.fEmployeeSearch)).toEqual(['Irwin Tan · EMP-0008']);
    expect(panelOf(N.fEmployeeSearch).textContent).not.toContain('No employee matches');

    await user.clear(searchBox(N.fEmployeeSearch));
    await user.type(searchBox(N.fEmployeeSearch), 'emp0008');
    expect(offered(N.fEmployeeSearch)).toEqual(['Irwin Tan · EMP-0008']);
  });

  it('② A SEARCH WITH NO MATCHES says so, and NAMES WHAT WAS SEARCHED', async () => {
    const user = userEvent.setup();
    mountNotice();
    await openNoticeIndividual(user);
    await user.click(screen.getByRole('button', { name: N.fEmployeePicker }));
    await user.type(searchBox(N.fEmployeeSearch), 'Zoltan');

    expect(offered(N.fEmployeeSearch)).toEqual([]);
    const text = panelOf(N.fEmployeeSearch).textContent ?? '';
    expect(text).toContain('Zoltan');
    expect(text).toContain(N.fEmployeeNoMatch.replace('{query}', 'Zoltan'));
    // This screen substitutes the placeholder ITSELF (`String.replace`, not next-intl), because its copy
    // crosses the server→client boundary as plain strings. A dropped substitution is silent, so it is
    // asserted rather than assumed.
    expect(text).not.toContain('{query}');
  });

  it('③ ZERO SELECTED refuses SAVE, and says why — checked while choosing, not at the end', async () => {
    const user = userEvent.setup();
    const { container } = mountNotice();
    const save = () => screen.getByRole('button', { name: N.saveDraft }) as HTMLButtonElement;

    // By criteria: an empty set legitimately means everyone, so Save stays live.
    expect(save().disabled).toBe(false);

    await openNoticeIndividual(user);
    // THE DEFECT: before this round nothing was checked here at all. The whole notice was written, Save was
    // pressed, and `cleanNotice` refused it on the far side of a round trip.
    expect(save().disabled, 'Specific people with nobody chosen must not be savable').toBe(true);
    expect(screen.getAllByText(N.fEmployeeNonePicked).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: N.fEmployeePicker }));
    await user.click(screen.getByRole('checkbox', { name: 'Nadia Rahim' }));
    expect(save().disabled).toBe(false);

    await user.click(screen.getByRole('checkbox', { name: 'Nadia Rahim' })); // untick
    expect(save().disabled).toBe(true);
    await user.type(pasteBox(container), IRWIN);
    expect(save().disabled).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════
describe('r288 §B · two ways in, ONE posted list', () => {
  it('NOTICE BOARD: picking two people and pasting the same two post an IDENTICAL list', async () => {
    const user = userEvent.setup();
    const picked = mountNotice();
    await openNoticeIndividual(user);
    await user.click(screen.getByRole('button', { name: N.fEmployeePicker }));
    await user.click(screen.getByRole('checkbox', { name: 'Irwin Tan · EMP-0008' }));
    await user.click(screen.getByRole('checkbox', { name: 'Nadia Rahim' }));
    const fromPicker = postedIds(picked.container);
    expect(fromPicker).toEqual([IRWIN, NADIA]);
    picked.unmount();

    const pasted = mountNotice();
    await openNoticeIndividual(user);
    await user.type(pasteBox(pasted.container), `${IRWIN}\n${NADIA}`);
    expect(postedIds(pasted.container)).toEqual(fromPicker);
  });

  it('THE SAME PERSON CANNOT BE POSTED TWICE — by either door, or by both at once', async () => {
    const user = userEvent.setup();
    const notice = mountNotice();
    await openNoticeIndividual(user);
    await user.click(screen.getByRole('button', { name: N.fEmployeePicker }));
    await user.click(screen.getByRole('checkbox', { name: 'Irwin Tan · EMP-0008' }));
    // The picker itself: a second click on a picked row un-picks, it never appends a duplicate.
    await user.click(screen.getByRole('checkbox', { name: 'Irwin Tan · EMP-0008' }));
    await user.click(screen.getByRole('checkbox', { name: 'Irwin Tan · EMP-0008' }));
    // ACROSS THE TWO DOORS, which is the case a picker-only test would miss.
    await user.type(pasteBox(notice.container), `${IRWIN} ${NADIA}`);
    expect(postedIds(notice.container)).toEqual([IRWIN, NADIA]);
  });

  it('THE PASTE PATH SURVIVES — the field, its label and its parsing are intact', async () => {
    const user = userEvent.setup();
    // Deleting this affordance would be an unrequested regression: it is how a bulk audience is set up today.
    const notice = mountNotice();
    await openNoticeIndividual(user);
    expect(pasteBox(notice.container), 'Notice Board must keep the reference-paste field').toBeTruthy();
    expect(screen.getByRole('textbox', { name: new RegExp(N.fPasteAlternative) })).toBe(pasteBox(notice.container));
    await user.type(pasteBox(notice.container), `${IRWIN}\n${NADIA} ${DANIEL}`);
    expect(postedIds(notice.container)).toEqual([IRWIN, NADIA, DANIEL]);
  });

  it('a chip per chosen employee, carrying NAME and EMPLOYEE ID, removable with one click', async () => {
    const user = userEvent.setup();
    const notice = mountNotice();
    await openNoticeIndividual(user);
    await user.click(screen.getByRole('button', { name: N.fEmployeePicker }));
    await user.click(screen.getByRole('checkbox', { name: 'Nadia Rahim' }));
    // Notice Board's remove label is substituted from a TEMPLATE that crossed the boundary as a string, so
    // a dropped `{name}` would be silent — this is the assertion that catches it.
    const remove = screen.getByRole('button', { name: N.fEmployeeRemove.replace('{name}', 'Nadia Rahim') });
    expect(remove).toBeTruthy();
    await user.click(remove);
    expect(postedIds(notice.container)).toEqual([]);
  });

  /**
   * THE EDIT SCREEN'S ROUND TRIP, rendered. A saved audience is split back across the two doors — ids this
   * administrator can see become chips, anything else stays in the box — so opening an individual notice
   * and saving without touching the audience posts exactly what was stored. Dropping the unknown half
   * would silently shrink the audience of a live notice on a plain Save, which is the r272-shaped failure
   * only a real save finds.
   */
  it('NOTICE BOARD: a saved audience reopens across BOTH doors and re-posts unchanged', async () => {
    const stray = '00000000-0000-4000-8000-0000000000ff';
    const { container } = mountNotice({ targetMode: 'individual', employmentIds: [IRWIN, stray] });

    // The known one came back as a chip…
    expect(screen.getByRole('button', { name: N.fEmployeeRemove.replace('{name}', 'Irwin Tan · EMP-0008') })).toBeTruthy();
    // …and the unknown one is visible and editable in the box rather than silently dropped.
    expect(pasteBox(container).value).toBe(stray);
    expect([...postedIds(container)].sort()).toEqual([IRWIN, stray].sort());
  });
});
