'use client';

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, inputCls } from '@/components/ui';
import { typeHelpCls, typeLabelCls } from '@/components/ui/section-card';
import type { EmployeeSearchFieldLabels } from '@/components/employee-search-field';
import type { ApprovalLevel } from '@/lib/leave-approval-kinds';
import type { LeaveCcSource } from '@/lib/leave-approval-cc';
import type { LeaveWorkflowValue } from '@/core/leave-workflow-values';
import { LEAVE_WORKFLOW_CODE_MAX, leaveWorkflowCodeFits, type LeaveWorkflowEligibility } from '@/lib/leave-workflow-order';
import type { SaveTemplateResult } from '../../leave-approval/template-manager';
import { TemplateCcEditor } from './cc-editor';
import { ApprovalLevelCards } from './level-cards';
import { draftsFromLevels, levelIssue, levelsFromDrafts, tooManySteps, type LevelDraft } from './level-draft';
import { TemplatePreviewPanel, previewChecks, type PreviewAction } from './template-preview';
import { usePeople, type ChosenPerson, type SearchPeople } from './people';
import type { ApprovalCcLabels, ApprovalLevelLabels, ApprovalPreviewLabels } from './labels';
import type { saveLeaveWorkflowAction } from './actions';
import { approvalTemplatesRoot } from './navigation';
import { WhoItAppliesTo, reachDraftOf, reachOf, useReach, type ReachActions, type ReachDraft } from './who-it-applies-to';

/**
 * d2736b4c — Add / Edit / Copy approval template, as a full page with the numbered sections of the
 * Attendance workflow form (app/admin/attendance/approval-workflow/workflow-form.tsx), minus "Who it applies
 * to" (that belongs to the leave type's rules). Saving goes through the ONE template save action the old
 * drawer used, so a refusal reads the same and authorization is unchanged.
 *
 * 86f2a191 — in an account whose ordered list decides (`ordered`), the same form also has the workflow's code and Who it applies to,
 * the preview and the save notes are one section, and it is saved by the list's own action.
 */
export type TemplateFormLabels = {
  sections: string;
  details: string;
  detailsHelp: string;
  name: string;
  namePlaceholder: string;
  description: string;
  levels: string;
  levelsHelp: string;
  cc: string;
  ccHelp: string;
  preview: string;
  save: string;
  saveHelp: string;
  saveButton: string;
  saving: string;
  cancel: string;
  unsaved: string;
  discard: string;
  saved: string;
  requestFailed: string;
  copyBanner: string | null;
  affected: string | null;
  defaultNote: string | null;
};

/** What the page hands in: a stored template, or the starting point of a new one. */
type InitialTemplate = { name: string; description: string; levels: ApprovalLevel[]; cc: LeaveCcSource[] };
/** 86f2a191 — what a workflow of the ordered list has besides. */
export type OrderedWorkflowForm = {
  code: string;
  reach: { allCompanies: boolean; companyIds: string[]; eligibility: LeaveWorkflowEligibility };
  /** The names of its companies and of its eligibility values, by `field:value`. */
  companies: { id: string; name: string }[];
  names: Record<string, LeaveWorkflowValue>;
  /** This administrator looks after every company, so All companies may be chosen. */
  everyCompany: boolean;
  /** A copy can open with other companies than the values were chosen for. */
  checkFirst: boolean;
  labels: { code: string; codeHelp: string; codeWrong: string; who: string; whoHelp: string };
  save: typeof saveLeaveWorkflowAction;
  actions: ReachActions;
};
const EVERYBODY = { allCompanies: true, companyIds: [], eligibility: {} };
const NO_NAMES: OrderedWorkflowForm['names'] = {};
const NO_COMPANIES: OrderedWorkflowForm['companies'] = [];
const nothingToCheck: ReachActions['check'] = async () => ({ ok: true, value: [] });
/** fda51b37 — the levels are edited as cards (level-draft.ts), which may be incomplete until they are saved. */
type FormState = { name: string; description: string; drafts: LevelDraft[]; cc: LeaveCcSource[]; code: string; reach: ReachDraft };

function FormSection({ id, number, title, help, children }: { id: string; number: number; title: string; help?: ReactNode; children: ReactNode }) {
  return (
    // Not a list page's card: the theme takes the border off a `data-ui-card` that holds a table and turns its main button
    // black, and here a table comes and goes with what is open.
    <Card data-ui-card={undefined} id={id} aria-labelledby={`${id}-title`} role="region" className="scroll-mt-4 space-y-4 p-3 atelier:rounded-xl sm:p-5">
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="flex items-center gap-3 text-base font-semibold">
          <span aria-hidden="true" className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm text-primary-foreground">{number}</span>
          {title}
        </h2>
        {help && <p className={`${typeHelpCls} pl-10`}>{help}</p>}
      </div>
      {children}
    </Card>
  );
}

function SectionIndex({ label, sections }: { label: string; sections: { id: string; title: string; count?: string }[] }) {
  const [active, setActive] = useState(sections[0]?.id);
  const ids = sections.map((x) => x.id).join(',');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (visible) setActive(visible.target.id);
    }, { rootMargin: '0px 0px -60% 0px' });
    for (const id of ids.split(',')) { const el = document.getElementById(id); if (el) observer.observe(el); }
    return () => observer.disconnect();
  }, [ids]);
  return (
    <nav aria-label={label} className="min-w-0 xl:sticky xl:top-4 xl:self-start">
      <div className="flex gap-2 overflow-x-auto rounded-xl border border-border bg-card p-2 xl:flex-col xl:gap-1">
        {sections.map((section, index) => (
          <a key={section.id} href={`#${section.id}`} aria-current={active === section.id ? 'true' : undefined} onClick={() => setActive(section.id)}
            className={'flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm no-underline hover:bg-muted ' + (active === section.id ? 'bg-primary/10 font-medium text-primary' : 'text-foreground')}>
            <span aria-hidden="true" className={'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs ' + (active === section.id ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>{index + 1}</span>
            <span className="whitespace-nowrap xl:whitespace-normal">{section.title}</span>
            {section.count && <span className="ml-auto whitespace-nowrap pl-2 text-xs text-muted-foreground">{section.count}</span>}
          </a>
        ))}
      </div>
    </nav>
  );
}

const key = (f: FormState) => JSON.stringify(f);

export function ApprovalTemplateForm({
  templateId,
  initial,
  people: chosenPeople,
  labels,
  levelLabels,
  searchLabels,
  ccLabels,
  previewLabels,
  saveAction,
  previewAction,
  searchAction,
  ordered,
}: {
  templateId: string | null;
  initial: InitialTemplate;
  /** The people the template names already. Everybody else is found by `searchAction`, a page at a time. */
  people: ChosenPerson[];
  labels: TemplateFormLabels;
  levelLabels: ApprovalLevelLabels;
  searchLabels: EmployeeSearchFieldLabels;
  ccLabels: ApprovalCcLabels;
  previewLabels: ApprovalPreviewLabels;
  saveAction: (fd: FormData) => Promise<SaveTemplateResult>;
  previewAction: PreviewAction;
  searchAction: SearchPeople;
  ordered?: OrderedWorkflowForm;
}) {
  const router = useRouter();
  const people = usePeople(chosenPeople);
  const [opened] = useState<FormState>(() => ({ name: initial.name, description: initial.description, drafts: draftsFromLevels(initial.levels), cc: initial.cc, code: ordered?.code ?? '', reach: reachDraftOf(ordered?.reach ?? EVERYBODY) }));
  const [form, setForm] = useState<FormState>(opened);
  const [error, setError] = useState('');
  const [pending, start] = useTransition();
  const [savedTo, setSavedTo] = useState<string | null>(null);
  const inFlight = useRef(false);
  const dirty = key(form) !== key(opened);
  const levels = levelsFromDrafts(form.drafts);
  const reach = useReach(form.reach, ordered?.names ?? NO_NAMES, ordered?.companies ?? NO_COMPANIES, ordered?.actions.check ?? nothingToCheck, ordered?.checkFirst ?? false,
    templateId === null ? null : ordered?.reach ?? null);
  // An older source can stay in the workflow it is stored in. A new workflow, a copy too, has none to keep.
  const keepsOlder = templateId !== null;
  const codeFits = !ordered || leaveWorkflowCodeFits(form.code);
  const canSave = form.name.trim() !== '' && codeFits && reach.ready && form.drafts.length > 0 && !form.drafts.some((draft) => levelIssue(draft, keepsOlder)) && tooManySteps(form.drafts) === null;
  useEffect(() => { if (savedTo) router.push(savedTo); }, [savedTo, router]);

  const save = () => {
    if (inFlight.current || savedTo || !canSave) return;
    inFlight.current = true;
    start(async () => {
      try {
        setError('');
        if (ordered) {
          const result = await ordered.save(templateId, { code: form.code, name: form.name, description: form.description, levels, cc: form.cc, ...reachOf(form.reach) });
          if (result.ok) setSavedTo(`${approvalTemplatesRoot}/${result.id}?notice=${result.created ? 'added' : 'saved'}`);
          else {
            setError(result.error);
            if (result.foreign) reach.mark(result.foreign);
          }
          return;
        }
        const fd = new FormData();
        if (templateId) fd.set('templateId', templateId);
        fd.set('name', form.name);
        fd.set('description', form.description);
        fd.set('levels', JSON.stringify(levels));
        fd.set('cc', JSON.stringify(form.cc));
        const result = await saveAction(fd);
        if (result.ok) setSavedTo(`${approvalTemplatesRoot}/${result.id}?notice=saved`);
        else setError(result.error);
      } catch {
        setError(labels.requestFailed);
      } finally {
        inFlight.current = false;
      }
    });
  };

  const sections = [
    { id: 'template-details', title: labels.details },
    ...(ordered ? [{ id: 'template-who', title: ordered.labels.who }] : []),
    { id: 'template-levels', title: labels.levels, count: String(form.drafts.length) },
    { id: 'template-cc', title: labels.cc, count: String(form.cc.length) },
    { id: 'template-preview', title: labels.preview },
    ...(ordered ? [] : [{ id: 'template-save', title: labels.save }]),
  ];
  const number = (id: string) => sections.findIndex((x) => x.id === id) + 1;
  const saveNotes = (
    <>
      {labels.affected && <p role="note" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">{labels.affected}</p>}
      {labels.defaultNote && <p role="note" className="text-sm text-muted-foreground">{labels.defaultNote}</p>}
    </>
  );

  return (
    <form id="leave-approval-template-form" className="space-y-5" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <fieldset disabled={pending || !!savedTo} className="min-w-0 space-y-5">
        {labels.copyBanner && <p role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">{labels.copyBanner}</p>}
        <div className="grid items-start gap-5 xl:grid-cols-[15rem_minmax(0,1fr)]">
          <SectionIndex label={labels.sections} sections={sections} />
          <div className="min-w-0 space-y-5">
            <FormSection id="template-details" number={number('template-details')} title={labels.details} help={labels.detailsHelp}>
              <div className={ordered ? 'grid items-start gap-4 sm:grid-cols-2' : undefined}>
                {ordered && (
                  <div>
                    <label className="block">
                      <span className={typeLabelCls}>{ordered.labels.code}<span aria-hidden="true"> *</span></span>
                      <input name="code" required maxLength={LEAVE_WORKFLOW_CODE_MAX} autoComplete="off" spellCheck={false} className={inputCls} value={form.code}
                        aria-invalid={!codeFits || undefined} aria-describedby="template-code-help" onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} />
                    </label>
                    <p id="template-code-help" className={`mt-1 ${codeFits || !form.code.trim() ? typeHelpCls : 'text-xs text-destructive'}`}>{codeFits || !form.code.trim() ? ordered.labels.codeHelp : ordered.labels.codeWrong}</p>
                  </div>
                )}
                <label className="block">
                  <span className={typeLabelCls}>{labels.name}{ordered && <span aria-hidden="true"> *</span>}</span>
                  <input name="name" required maxLength={120} className={inputCls} value={form.name} placeholder={labels.namePlaceholder}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
                </label>
              </div>
              <label className="block">
                <span className={typeLabelCls}>{labels.description}</span>
                {ordered ? (
                  <input name="description" maxLength={1000} className={inputCls} value={form.description}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
                ) : (
                  <textarea name="description" maxLength={1000} className={inputCls} value={form.description}
                    onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
                )}
              </label>
            </FormSection>
            {ordered && (
              <FormSection id="template-who" number={number('template-who')} title={ordered.labels.who} help={ordered.labels.whoHelp}>
                <WhoItAppliesTo draft={form.reach} onChange={(next) => setForm((f) => ({ ...f, reach: next }))} reach={reach} everyCompany={ordered.everyCompany} actions={ordered.actions} />
              </FormSection>
            )}
            <FormSection id="template-levels" number={number('template-levels')} title={labels.levels} help={labels.levelsHelp}>
              <ApprovalLevelCards drafts={form.drafts} keepsOlder={keepsOlder} onChange={(drafts) => setForm((f) => ({ ...f, drafts }))} labels={levelLabels}
                people={people} search={searchAction} />
            </FormSection>
            <FormSection id="template-cc" number={number('template-cc')} title={labels.cc} help={labels.ccHelp}>
              <TemplateCcEditor value={form.cc} onChange={(cc) => setForm((f) => ({ ...f, cc }))} people={people} search={searchAction} labels={ccLabels} />
            </FormSection>
            <FormSection id="template-preview" number={number('template-preview')} title={labels.preview} help={previewLabels.help}>
              <TemplatePreviewPanel levels={levels} checks={previewChecks(form.drafts, keepsOlder)} cc={form.cc} search={searchAction} labels={previewLabels}
                searchLabels={searchLabels} action={previewAction} />
              {ordered && <><p className={typeHelpCls}>{labels.saveHelp}</p>{saveNotes}</>}
            </FormSection>
            {!ordered && <FormSection id="template-save" number={number('template-save')} title={labels.save} help={labels.saveHelp}>{saveNotes}</FormSection>}
          </div>
        </div>
        <div className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background/95 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          {error && <p role="alert" className="w-full rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
          <p className="text-sm" aria-live="polite">
            {savedTo ? <span role="status">{labels.saved}</span> : dirty ? <span className="text-amber-800 dark:text-amber-300">{labels.unsaved}</span> : null}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="min-h-11 px-2 text-sm text-primary underline-offset-4 hover:underline"
              onClick={() => { if (!dirty || window.confirm(labels.discard)) router.push(templateId ? `${approvalTemplatesRoot}/${templateId}` : approvalTemplatesRoot); }}>
              {labels.cancel}
            </button>
            <Button aria-busy={pending} type="submit" disabled={pending || !canSave}>{pending ? labels.saving : labels.saveButton}</Button>
          </div>
        </div>
      </fieldset>
    </form>
  );
}
