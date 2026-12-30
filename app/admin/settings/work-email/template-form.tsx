'use client';

/**
 * Board 59c30760: New, Edit and Duplicate of one email address template, under the list on the same page.
 *
 * NOTHING MOVES while it is filled in: the place under Company Assignment is as high as its tallest content (a hint, one
 * company, or the list of several), and the line for a refusal is always there. What was typed stays when a save is refused.
 * LEAVING with unsaved changes asks first, through the check every People Settings page has (PeopleSettingsNavigation), which
 * reads this form's own named fields. The example is worked out by the rule that makes the real addresses.
 */
import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { Button, Card, Field, buttonVariants, inputCls } from '@/components/ui';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import { SameSpace } from '@/components/ui/same-space';
import {
  normalizeWorkEmailDomain, workEmailExample, WORK_EMAIL_EXAMPLE_NAME, WORK_EMAIL_USERNAME_RULES, WORK_EMAIL_WHEN_TAKEN,
  type WorkEmailUsernameRule, type WorkEmailWhenTaken,
} from '@/lib/work-email-rule';
import type { WorkEmailActionResult } from './actions';

export type WorkEmailTemplateFormValues = {
  /** null for a new template and for a copy. */
  id: string | null;
  version: number;
  name: string;
  allCompanies: boolean;
  companyIds: string[];
  rule: WorkEmailUsernameRule;
  whenTaken: WorkEmailWhenTaken;
  domain: string;
  active: boolean;
};
type Assignment = 'all' | 'one' | 'many';
type Problem = Extract<WorkEmailActionResult, { ok: false }>['problem'];
const NAME_PROBLEMS: readonly Problem[] = ['name_required', 'name_too_long'];
const COMPANY_PROBLEMS: readonly Problem[] = ['companies_required', 'other_company', 'company_has_template', 'all_companies_has_template'];

export function WorkEmailTemplateForm({ initial, groupAdmin, companies, listHref, nameMax, saveAction }: {
  initial: WorkEmailTemplateFormValues;
  /** Only an administrator for all companies may write a template for all of them. */
  groupAdmin: boolean;
  /** The companies this administrator may choose, A to Z. */
  companies: { id: string; name: string }[];
  listHref: string;
  nameMax: number;
  saveAction: (p: { id: string | null; version: number; name: string; allCompanies: boolean; companyIds: string[]; rule: string; whenTaken: string; domain: string; active: boolean }) => Promise<WorkEmailActionResult>;
}) {
  const t = useTranslations('workEmailSettings');
  const errorText = useDatabaseErrorText();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(initial.name);
  const [assignment, setAssignment] = useState<Assignment>(initial.allCompanies ? 'all' : initial.companyIds.length > 1 ? 'many' : 'one');
  // One company and several are two answers, so changing between them and back loses neither.
  const [one, setOne] = useState(initial.companyIds.length === 1 ? initial.companyIds[0] : '');
  const [many, setMany] = useState<Set<string>>(() => new Set(initial.companyIds));
  const [rule, setRule] = useState<WorkEmailUsernameRule>(initial.rule);
  const [whenTaken, setWhenTaken] = useState<WorkEmailWhenTaken>(initial.whenTaken);
  const [domain, setDomain] = useState(initial.domain);
  const [active, setActive] = useState(initial.active);
  const [refusal, setRefusal] = useState<{ problem: Problem; message: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  const inFlight = useRef(false);
  const busy = pending || saved;

  // Opened by a link in the list above: the form comes into view and the first box is ready to type in.
  useEffect(() => { form.current?.querySelector<HTMLInputElement>('input[name="templateName"]')?.focus(); }, []);

  const assign = (next: Assignment) => {
    setAssignment(next);
    setRefusal(null);
    if (next === 'many' && many.size === 0 && one) setMany(new Set([one]));
  };
  const changed = <T,>(set: (value: T) => void) => (value: T) => { set(value); setRefusal(null); };
  const refuse = (problem: Problem, message: string) => {
    setRefusal({ problem, message });
    const field = NAME_PROBLEMS.includes(problem) ? 'templateName' : problem === 'domain_invalid' ? 'domain' : null;
    if (field) form.current?.querySelector<HTMLInputElement>(`input[name="${field}"]`)?.focus();
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (inFlight.current || busy) return;
    setRefusal(null);
    const companyIds = assignment === 'all' ? [] : assignment === 'one' ? [one].filter(Boolean) : [...many];
    if (!name.trim()) return refuse('name_required', t('problem.name_required'));
    if (assignment !== 'all' && companyIds.length === 0) return refuse('companies_required', t('problem.companies_required'));
    if (!normalizeWorkEmailDomain(domain)) return refuse('domain_invalid', t('problem.domain_invalid'));
    inFlight.current = true;
    start(async () => {
      try {
        const result = await saveAction({ id: initial.id, version: initial.version, name, allCompanies: assignment === 'all', companyIds, rule, whenTaken, domain, active });
        if (!result.ok) { refuse(result.problem, errorText(result.message)); return; }
        toast.success(t('saved'));
        setSaved(true);
        router.replace(listHref, { scroll: false });
      } catch {
        refuse(null, t('requestFailed'));
      } finally {
        inFlight.current = false;
      }
    });
  };

  const ruleName: Record<WorkEmailUsernameRule, string> = {
    first: t('rule.first'), last: t('rule.last'), first_initial: t('rule.first_initial'), last_initial: t('rule.last_initial'),
    first_last: t('rule.first_last'), first_initial_last: t('rule.first_initial_last'), first_last_initial: t('rule.first_last_initial'), initials: t('rule.initials'),
  };
  const takenName: Record<WorkEmailWhenTaken, string> = { number: t('taken.number'), random_number: t('taken.random_number'), random_username: t('taken.random_username') };
  const example = workEmailExample({ rule, whenTaken, domain: normalizeWorkEmailDomain(domain) ?? t('domainPlaceholder') });
  const words = { name: WORK_EMAIL_EXAMPLE_NAME, address: example.address, first: example.next[0], second: example.next[1] ?? '', b: (chunks: ReactNode) => <strong className="font-semibold">{chunks}</strong> };
  const bad = (problems: readonly Problem[]) => (refusal && problems.includes(refusal.problem) ? { 'aria-invalid': true as const, 'aria-describedby': 'work-email-refusal' } : {});
  const box = (problems: readonly Problem[]) => `${inputCls} ${refusal && problems.includes(refusal.problem) ? 'border-destructive' : ''}`;

  return (
    <Card id="template-form" className="scroll-mt-20 p-5">
      <form ref={form} onSubmit={save} noValidate aria-labelledby="template-form-title" data-work-email-template-form>
        <h2 id="template-form-title" className="text-sm font-semibold">{t(initial.id === null ? 'newTitle' : 'editTitle')}</h2>
        <fieldset disabled={busy} className="mt-3 min-w-0 border-0 p-0">
          <div className="grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-3">
            <Field label={t('name')} required requiredAriaLabel={t('required')}>
              <input name="templateName" autoComplete="off" maxLength={nameMax} className={box(NAME_PROBLEMS)} {...bad(NAME_PROBLEMS)} value={name} onChange={(e) => changed(setName)(e.target.value)} />
            </Field>
            <div className="min-w-0">
              <Field label={t('assignment')} required requiredAriaLabel={t('required')}>
                <select name="assignment" className={inputCls} value={assignment} onChange={(e) => assign(e.target.value as Assignment)}>
                  {(groupAdmin || initial.allCompanies) && <option value="all">{t('allCompanies')}</option>}
                  <option value="one">{t('oneCompany')}</option>
                  <option value="many">{t('manyCompanies')}</option>
                </select>
              </Field>
              <div className="mt-2 min-h-17 sm:min-h-15" data-work-email-companies={assignment}>
                {assignment === 'all' ? (
                  <p className="max-h-15 overflow-y-auto text-xs leading-5 text-muted-foreground">{t('allCompaniesHint')}</p>
                ) : assignment === 'one' ? (
                  <Field label={t('company')}>
                    <ChoiceSelect name="companyId" className={box(COMPANY_PROBLEMS)} {...bad(COMPANY_PROBLEMS)} value={one} onChange={changed(setOne)} disabled={busy}
                      blank={t('chooseCompany')} options={companies.map((c) => ({ value: c.id, label: c.name }))} />
                  </Field>
                ) : (
                  <MultiSelectPopover label={t('companies')} allLabel={t('chooseCompanies')} name="companyIds" options={companies} selected={many} onChange={changed(setMany)}
                    searchPlaceholder={t('searchCompany')} selectAllLabel={t('selectAll')} clearAllLabel={t('clearAll')} selectedCount={(count) => t('companyCount', { count })} nameWhenOne disabled={busy}
                    triggerClassName={refusal && COMPANY_PROBLEMS.includes(refusal.problem) ? 'w-full border-destructive' : 'w-full'} />
                )}
              </div>
            </div>
            <Field label={t('status')}>
              <select name="status" className={inputCls} value={active ? 'active' : 'inactive'} onChange={(e) => changed(setActive)(e.target.value === 'active')}>
                <option value="active">{t('active')}</option>
                <option value="inactive">{t('inactive')}</option>
              </select>
            </Field>
            <Field label={t('usernameCondition')} required requiredAriaLabel={t('required')}>
              <ChoiceSelect name="rule" className={inputCls} value={rule} onChange={(value) => changed(setRule)(value as WorkEmailUsernameRule)} disabled={busy}
                options={WORK_EMAIL_USERNAME_RULES.map((value) => ({ value, label: ruleName[value] }))} />
            </Field>
            <Field label={t('duplicateHandling')} required requiredAriaLabel={t('required')}>
              <select name="whenTaken" className={inputCls} value={whenTaken} onChange={(e) => changed(setWhenTaken)(e.target.value as WorkEmailWhenTaken)}>
                {WORK_EMAIL_WHEN_TAKEN.map((value) => <option key={value} value={value}>{takenName[value]}</option>)}
              </select>
            </Field>
            <Field label={t('defaultDomain')} required requiredAriaLabel={t('required')}>
              <input name="domain" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={t('domainPlaceholder')} className={box(['domain_invalid'])} {...bad(['domain_invalid'])}
                value={domain} onChange={(e) => changed(setDomain)(e.target.value)} />
            </Field>
          </div>
        </fieldset>
        {/* The refusal and the example always have the same height, so Save stays where it is while HR chooses, types and is refused.
            A longer text (a long template name, a long domain) scrolls in place. */}
        <p id="work-email-refusal" role="alert" className="mt-2 h-20 overflow-y-auto text-xs leading-5 text-destructive [overflow-wrap:anywhere] sm:h-10">{refusal?.message}</p>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <p data-work-email-example className="flex h-30 min-w-0 grow basis-full overflow-y-auto rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-sm leading-5 text-blue-900 sm:h-15 sm:basis-80 dark:text-blue-200">
            <span className="my-auto min-w-0 [overflow-wrap:anywhere]">{whenTaken === 'number' ? t.rich('example.number', words) : t.rich('example.random', words)}</span>
          </p>
          <Link href={listHref} scroll={false} className={buttonVariants({ variant: 'outline' })}>{t('cancel')}</Link>
          {/* Always as wide as its longest word, with room for the spinner: Cancel beside it stays where it is. */}
          <Button type="submit" className="relative px-8 monolith:px-8 [&>.action-spinner]:absolute [&>.action-spinner]:left-2.5 [&>.action-spinner]:me-0!" aria-busy={pending} disabled={busy}>
            <SameSpace center show={busy ? 'saving' : 'save'} options={[{ key: 'save', text: t('save') }, { key: 'saving', text: t('saving') }]} />
          </Button>
        </div>
      </form>
    </Card>
  );
}
