import { getTranslations } from 'next-intl/server';
import { Field, inputCls } from '@/components/ui';
import { onehrEventLabel } from '@/lib/onehr-audit-events';

/** OneHR's own two filters: one of its events, and a name or employee ID. Shown to the super admin only. */
export async function OnehrAuditFields({ events, event, person }: { events: string[]; event?: string; person?: string }) {
  const t = await getTranslations('admin.audit');
  const options = events
    .map((value) => ({ value, label: onehrEventLabel(value) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en'));
  return (
    <>
      <Field label={t('onehrEvent')}>
        <select name="event" defaultValue={event ?? ''} className={inputCls}>
          <option value="">{t('all')}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('onehrPerson')}>
        <input name="person" type="search" defaultValue={person ?? ''} placeholder={t('onehrPersonPlaceholder')} className={inputCls} />
      </Field>
    </>
  );
}
