/**
 * r289 — THE PASTE BOX, RENDERED AND TYPED INTO, ON NOTICE BOARD.
 *
 * 864b2f2d and ae9af453: Leave Adjustments and Generate Entitlement have the shared employee picker now, whose paste box the
 * SERVER reads. What it asks, names and posts is in test/employee-picker.dom.test.tsx; what each screen does with it, in
 * test/leave-adjustment-step-flow.dom.test.tsx and test/9e2b2778-two-pane.dom.test.tsx; that every spelling reaches the same
 * person, in test/employee-pick.test.ts.
 *
 * ── WHY THIS FILE IS A RENDER AND NOT A SOURCE SCAN ───────────────────────────────────────────────────
 * `test/r289-paste-employee-code.test.ts` pins the RULE and the write paths. What it cannot see is whether
 * an operator typing `EMP-0008` into the box gets Irwin — the component has to hand its own `employees`
 * prop to the resolver, and a component that forgot to would keep every other assertion in this round
 * green. The probe is therefore the component's OWN OUTPUT.
 *
 * ── AND WHY THE SENTENCE IS READ OFF THE SCREEN ───────────────────────────────────────────────────────
 * "Name anything that did not match" is the half of this round a jsdom guard can actually judge. It is read
 * as TEXT, and asserted to contain the token, NOT to contain the key path or an unsubstituted `{list}` —
 * the two silent failures that put `notices.fEmployeeNoMatch` on a live screen behind a green 200 last
 * round (CLAUDE.md §8).
 *
 * Scope note (inherited from r288's file): jsdom applies no CSS, so nothing here asserts visibility.
 */
import { describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import messages from '../messages/en.json';
import { NoticeForm, type NoticeFormLabels } from '../components/notice/notice-form';

const N = messages.notices as unknown as Record<string, string>;

/** Real-shaped employment ids: the field holds uuids, and a fixture that pretends otherwise proves less. */
const DANIEL = '33333333-3333-4333-8333-333333333333';
const IRWIN = '11111111-1111-4111-8111-111111111111';
const NADIA = '22222222-2222-4222-8222-222222222222';

const employees = [
  // Ordered by full name, as `listEmployees` returns them.
  { id: DANIEL, name: 'Daniel Tan', employeeCode: 'EMP-0005' },
  { id: IRWIN, name: 'Irwin Tan', employeeCode: 'EMP-0008' },
  // No Employee ID: the column is nullable, and nobody may be reached by the absence of a code.
  { id: NADIA, name: 'Nadia Rahim', employeeCode: null },
];

// ── Notice Board ─────────────────────────────────────────────────────────────────────────────────────
/**
 * The copy object built EXACTLY as app/admin/notice-board/{new,[id]}/page.tsx build it — one `t()` value
 * per label, so a key this component needs but no page passes shows up as `undefined` rather than as a
 * plausible placeholder.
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
const mountNotice = () =>
  render(
    <NoticeForm
      authoring={{groupAllowed:true,companies:[{value:'c1',label:'Acme'}],owner:null}}
      action={() => {}}
      values={{
        title: 'Town hall',
        body: 'Body',
        startOn: '2026-08-01',
        endOn: '2026-08-31',
        showEndDate: false,
        targetMode: 'criteria',
        criteria: {},
        employmentIds: [],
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
    />,
  );

// ── shared probes ────────────────────────────────────────────────────────────────────────────────────
const pasteBox = (): HTMLTextAreaElement =>
  document.querySelector('textarea[name="employmentIdsRaw"]') as HTMLTextAreaElement;

/** The whole of the paste box's <Field>: caption, control, help sentence and the unmatched line. */
const pasteField = (): HTMLElement => pasteBox().closest('label') as HTMLElement;

const openNotice = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('radio', { name: N.byIndividual }));
};

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════
describe('r289 §G · NOTICE BOARD — the screen whose column accepts anything', () => {
  it('names an unrecognised reference, substituting its own placeholder on the client side', async () => {
    const user = userEvent.setup();
    mountNotice();
    await openNotice(user);
    await user.type(pasteBox(), 'EMP-0008 NOPE-1');

    const text = () => pasteField().textContent ?? '';
    await waitFor(() => expect(text()).toContain(N.fPasteUnmatched.replace('{list}', 'NOPE-1')));
    // The label crosses the server→client boundary as a STRING, so the page has to pass the placeholder
    // back in and this component has to substitute it. Both halves fail SILENTLY: a bare `t()` renders the
    // key path, and a missed `.replace` leaves `{list}` on screen.
    expect(text()).not.toContain('fPasteUnmatched');
    expect(text()).not.toContain('{list}');
    // …and `EMP-0008` is NOT among the ones it names, because it resolves. Asserted against the SENTENCE
    // rather than against the field's text: the textarea's own value is part of that text, so a bare
    // "does it mention EMP-0008" probe would be answered by the box the operator just typed into.
    expect(text()).not.toContain(N.fPasteUnmatched.replace('{list}', 'EMP-0008'));
  });

  it('a clean paste says nothing at all — the sentence is a report, not decoration', async () => {
    const user = userEvent.setup();
    mountNotice();
    await openNotice(user);
    await user.type(pasteBox(), 'EMP-0005, emp0008');
    // The Save button is the only thing this screen derives from the merged list, and it is enabled
    // because two people were named — by their Employee IDs, which is what this round is for.
    await waitFor(() =>
      expect((screen.getByRole('button', { name: N.saveDraft }) as HTMLButtonElement).disabled).toBe(false),
    );
    expect(pasteField().textContent).not.toContain(N.fPasteUnmatched.replace('{list}', ''));
  });
});
