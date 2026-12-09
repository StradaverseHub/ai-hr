'use client';
import { Check, Circle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { passwordRuleResults, type PasswordRulesView } from '@/lib/password-policy';

/** Board 9a318f96: the organisation's password rules, ticked off as the person types. The same rule owner as the
 * server check (lib/password-policy.ts), which still decides; history is listed but only the server can check it. */
export function passwordChecklistMet(rules: PasswordRulesView, password: string, confirmation: string, username = '') {
  return passwordRuleResults(password, rules.requirements, username || rules.username, rules.email).every(r => r.met) && !!password && password === confirmation;
}

export function PasswordChecklist({ rules, password, confirmation, username = '' }: { rules: PasswordRulesView; password: string; confirmation: string; username?: string }) {
  const t = useTranslations('internalAuth.rules');
  const r = rules.requirements;
  const results = passwordRuleResults(password, r, username || rules.username, rules.email);
  const label = (rule: string) => rule === 'minLength' ? t('minLength', { count: r.minLength }) : rule === 'maxLength' ? t('maxLength', { count: r.maxLength }) : t(rule);
  const rows: { key: string; text: string; met: boolean }[] = results
    // "Supported characters" is listed only when it fails: control characters or an over-long value.
    .filter(result => result.rule !== 'characters' || !result.met)
    .map(result => ({ key: result.rule, text: label(result.rule), met: result.met }));
  rows.push({ key: 'match', text: t('match'), met: !!password && password === confirmation });
  return <div className="space-y-2" data-password-checklist>
    <p className="text-xs font-medium">{t('title')}</p>
    <ul className="space-y-1.5 text-xs" aria-live="polite">
      {rows.map(row => <li key={row.key} data-rule={row.key} data-met={row.met} className={`flex items-start gap-2 ${row.met ? 'text-foreground' : 'text-muted-foreground'}`}>
        {row.met ? <Check aria-hidden size={14} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"/> : <Circle aria-hidden size={14} className="mt-0.5 shrink-0"/>}
        <span>{row.text} <span className="sr-only">— </span><span className={row.met ? 'font-medium' : ''}>({t(row.met ? 'met' : 'notMet')})</span></span>
      </li>)}
    </ul>
    {(rules.history !== null || rules.expiry) && <ul className="space-y-1 text-xs text-muted-foreground">
      {rules.history !== null && <li>{rules.history === 'all' ? t('historyAll') : t('history', { count: rules.history })}</li>}
      {rules.expiry && <li>{t(rules.expiry.unit === 'months' ? 'expiryMonths' : 'expiryDays', { count: rules.expiry.interval })}</li>}
    </ul>}
  </div>;
}
