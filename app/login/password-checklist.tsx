'use client';
import { Check, Circle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { passwordRuleResults, type PasswordRulesView } from '@/lib/password-policy';

/** Board 9a318f96: the organisation's password rules, ticked off as the person types. The same rule owner as the
 * server check (lib/password-policy.ts), which still decides; history is listed but only the server can check it. */
export function passwordChecklistMet(rules: PasswordRulesView, password: string, confirmation: string, username = '') {
  return passwordRuleResults(password, rules.requirements, username || rules.username, rules.email).every(r => r.met) && !!password && password === confirmation;
}

function RuleRow({ rule, text, met }: { rule: string; text: string; met: boolean }) {
  const t = useTranslations('internalAuth.rules');
  return <li data-rule={rule} data-met={met} className={`flex items-start justify-between gap-3 ${met ? 'text-foreground' : 'text-muted-foreground'}`}>
    <span className="flex items-start gap-2">
      {met ? <Check aria-hidden size={14} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400"/> : <Circle aria-hidden size={14} className="mt-0.5 shrink-0"/>}
      <span>{text}<span className="sr-only">: </span></span>
    </span>
    <span className={`shrink-0 whitespace-nowrap ${met ? 'font-medium text-emerald-700 dark:text-emerald-400' : ''}`}>{t(met ? 'met' : 'notMet')}</span>
  </li>;
}

/** The rules box, shown under the new password (approved mockup, board 9a318f96). */
export function PasswordChecklist({ rules, password, username = '' }: { rules: PasswordRulesView; password: string; username?: string }) {
  const t = useTranslations('internalAuth.rules');
  const r = rules.requirements;
  const results = passwordRuleResults(password, r, username || rules.username, rules.email);
  const label = (rule: string) => rule === 'minLength' ? t('minLength', { count: r.minLength }) : rule === 'maxLength' ? t('maxLength', { count: r.maxLength }) : t(rule);
  return <div className="space-y-2 rounded-lg border border-border p-3" data-password-checklist>
    <div>
      <p className="text-xs font-medium">{t('title')}</p>
      <p className="text-xs text-muted-foreground">{t('source')}</p>
    </div>
    <ul className="space-y-1.5 text-xs" aria-live="polite">
      {results
        // "Supported characters" is listed only when it fails: control characters or an over-long value.
        .filter(result => result.rule !== 'characters' || !result.met)
        .map(result => <RuleRow key={result.rule} rule={result.rule} text={label(result.rule)} met={result.met}/>)}
    </ul>
    {(rules.history !== null || rules.expiry) && <ul className="space-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
      {rules.history !== null && <li>{rules.history === 'all' ? t('historyAll') : t('history', { count: rules.history })}</li>}
      {rules.expiry && <li>{t(rules.expiry.unit === 'months' ? 'expiryMonths' : 'expiryDays', { count: rules.expiry.interval })}</li>}
    </ul>}
  </div>;
}

/** "Passwords match", shown under the confirmation field. */
export function PasswordMatch({ password, confirmation }: { password: string; confirmation: string }) {
  const t = useTranslations('internalAuth.rules');
  return <ul className="text-xs" aria-live="polite" data-password-match><RuleRow rule="match" text={t('match')} met={!!password && password === confirmation}/></ul>;
}
