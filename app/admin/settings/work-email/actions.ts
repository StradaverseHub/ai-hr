'use server';

/**
 * Board 59c30760: the Auto Email Address Generator page, the server actions.
 *
 * Every action answers with a value and never redirects, so the app frame is not drawn again (lib/action-navigation.ts) and a
 * refusal stands beside what was typed. Nothing here is trusted: core/work-email-generator.ts checks the administrator, every
 * company and every value again.
 */
import { getTranslations } from 'next-intl/server';
import {
  createWorkEmailTemplate, deleteWorkEmailTemplate, setWorkEmailGeneratorEnabled, setWorkEmailTemplateActive, updateWorkEmailTemplate,
  WorkEmailTemplateError, type WorkEmailTemplateInput, type WorkEmailTemplateProblem,
} from '@/core/work-email-generator';
import { WorkforceAccessError } from '@/core/workforce-access';
import { requireAdmin } from '@/lib/authz';
import { publicUnexpectedErrorMessage } from '@/lib/public-error';

export type WorkEmailActionResult = { ok: true } | {
  ok: false;
  /** What was refused, or null for a failure nobody can put right on the form. */
  problem: WorkEmailTemplateProblem | null;
  message: string;
};

async function refusal(e: unknown): Promise<WorkEmailActionResult> {
  const t = await getTranslations('workEmailSettings');
  if (e instanceof WorkforceAccessError) return { ok: false, problem: 'other_company', message: t('problem.other_company') };
  if (!(e instanceof WorkEmailTemplateError)) return { ok: false, problem: null, message: publicUnexpectedErrorMessage(e, 'work email template') };
  const { problem, conflict } = e;
  if (conflict && problem === 'company_has_template') return { ok: false, problem, message: t('conflictCompany', { company: conflict.company ?? '', template: conflict.template }) };
  if (conflict && problem === 'all_companies_has_template') return { ok: false, problem, message: t('conflictAll', { template: conflict.template }) };
  return { ok: false, problem, message: t(`problem.${problem}`) };
}
async function answer(work: () => Promise<unknown>): Promise<WorkEmailActionResult> {
  try { await work(); return { ok: true }; } catch (e) { return refusal(e); }
}

/** Turn the generator on or off for the whole system. Templates and every existing address stay as they are. */
export async function setWorkEmailGeneratorAction(on: boolean): Promise<WorkEmailActionResult> {
  const s = await requireAdmin();
  return answer(() => setWorkEmailGeneratorEnabled(s, { enabled: on === true }));
}

/** Create a template (`id` null), or save the whole form over the version it was opened with. */
export async function saveWorkEmailTemplateAction(p: { id: string | null; version: number } & WorkEmailTemplateInput): Promise<WorkEmailActionResult> {
  const s = await requireAdmin();
  const input: WorkEmailTemplateInput = { name: p.name, allCompanies: p.allCompanies, companyIds: p.companyIds, rule: p.rule, whenTaken: p.whenTaken, domain: p.domain, active: p.active };
  return answer(() => (p.id === null ? createWorkEmailTemplate(s, input) : updateWorkEmailTemplate(s, { id: String(p.id), version: Number(p.version), ...input })));
}

export async function setWorkEmailTemplateActiveAction(p: { id: string; active: boolean }): Promise<WorkEmailActionResult> {
  const s = await requireAdmin();
  return answer(() => setWorkEmailTemplateActive(s, { id: String(p.id), active: p.active === true }));
}

export async function deleteWorkEmailTemplateAction(p: { id: string }): Promise<WorkEmailActionResult> {
  const s = await requireAdmin();
  return answer(() => deleteWorkEmailTemplate(s, { id: String(p.id) }));
}
