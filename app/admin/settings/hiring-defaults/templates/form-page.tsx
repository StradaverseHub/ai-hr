import 'server-only';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { settingEnabledOrDefault } from '@/core/entitlements';
import { getHiringTemplate, hiringTemplateOwners } from '@/core/hiring-templates';
import { listCompanies } from '@/core/read';
import type { SessionContext } from '@/db/client';
import { todayInKualaLumpur } from '@/lib/hr-date';
import { hiringTemplateCatalogsAction, saveHiringTemplateAction } from './actions';
import { hiringTemplateCatalogs } from './catalogs';
import { hiringDefaultsHref } from './navigation';
import { HiringTemplateForm } from './template-form';

/**
 * Board 85115f2d: one server renderer for Create, View and Edit a Hiring Default Template.
 *
 * With the switch Off there is nothing to open, so every one of them goes back to Hiring Defaults. A template the caller may
 * not read is a page that does not exist, and so is the Edit page of one they may only use.
 */
export async function HiringTemplatePage({ s, scopeIds, mode, id }: { s: SessionContext; scopeIds: string[]; mode: 'new' | 'view' | 'edit'; id: string | null }) {
  if (!settingEnabledOrDefault(s, 'people.hiring_templates_enabled')) redirect(hiringDefaultsHref);
  const t = await getTranslations('hiringDefaults');
  const header = (
    <PageHeader
      title={t(mode === 'new' ? 'templateForm.createTitle' : mode === 'edit' ? 'templateForm.editTitle' : 'templateForm.viewTitle')}
      description={t(mode === 'view' ? 'templateForm.viewSubtitle' : 'templateForm.subtitle')}
      back={{ href: hiringDefaultsHref, label: t('title') }}
    />
  );
  const common = { today: todayInKualaLumpur(), saveAction: saveHiringTemplateAction, catalogsAction: hiringTemplateCatalogsAction };

  if (mode === 'new') {
    const [owners, companies] = await Promise.all([hiringTemplateOwners(s), listCompanies(s)]);
    const mine = new Set(owners.companyIds);
    const offered = companies.filter((c) => mine.has(c.id)).map((c) => ({ id: c.id, label: c.name }));
    if (!owners.allCompanies && offered.length === 0) notFound();
    // For all companies to begin with, or for the one company the administrator looks after.
    const companyId = owners.allCompanies ? null : offered[0].id;
    return (
      <div className="mx-auto max-w-[100rem] space-y-6">
        {header}
        <HiringTemplateForm {...common}
          initial={{ id: null, version: 0, name: '', companyId, companyName: null, data: {}, attention: [] }}
          owners={{ allCompanies: owners.allCompanies, companies: offered }}
          catalogs={await hiringTemplateCatalogs(s, companyId, scopeIds)} />
      </div>
    );
  }

  const template = await getHiringTemplate(s, id ?? '');
  if (!template || (mode === 'edit' && !template.editable)) notFound();
  return (
    <div className="mx-auto max-w-[100rem] space-y-6">
      {header}
      <HiringTemplateForm {...common}
        initial={{ id: template.id, version: template.version, name: template.name, companyId: template.companyId, companyName: template.company, data: template.data, attention: template.attention }}
        owners={{ allCompanies: template.companyId === null, companies: [] }}
        catalogs={await hiringTemplateCatalogs(s, template.companyId, scopeIds)}
        readOnly={mode === 'view'} editable={template.editable} />
    </div>
  );
}
