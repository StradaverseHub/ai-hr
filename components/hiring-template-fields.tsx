'use client';

/**
 * Board 85115f2d: around the shared draft form on a Hiring Default Template page. It tells every shared Personnel field
 * whether a template may fill it in, from the same classes the server drops values by (lib/hiring-template-schema.ts), so a
 * field that is grey here and a value that is dropped there can never be two different lists.
 */
import { useMemo, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { TemplateFormContext } from '@/components/personnel-field';
import { hiringTemplateAllows, hiringTemplateClassOfControl, type HiringTemplateScope } from '@/lib/hiring-template-schema';

export function TemplateFields({ scope, children }: { scope: HiringTemplateScope; children: ReactNode }) {
  const t = useTranslations('hiringDefaults.templateForm');
  const perPerson = t('perPerson');
  const companyOnly = t('companyOnly');
  const value = useMemo(() => ({
    lockNote: (fieldId: string) => {
      const cls = hiringTemplateClassOfControl(fieldId);
      // A control nobody classed is locked: what it holds would be dropped on save.
      if (cls === null || !hiringTemplateAllows(cls, scope)) return cls === 'company_only' ? companyOnly : perPerson;
      return null;
    },
  }), [scope, perPerson, companyOnly]);
  return <TemplateFormContext.Provider value={value}>{children}</TemplateFormContext.Provider>;
}
