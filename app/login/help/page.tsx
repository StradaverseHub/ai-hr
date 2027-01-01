// Help signing in, for someone who cannot sign in. Nothing here reads an account.
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ActionButton } from '@/components/ui/action-button';
import { internalSelected, internalConfig } from '@/lib/internal-auth/config';
import { loginOrganization } from '@/lib/internal-auth/login-navigation';
import { signinHelpStamp } from '@/lib/internal-auth/signin-help';
import { publicLoginPresentation } from '@/lib/login-presentation-server';
import { SIGNIN_HELP_ISSUES, SIGNIN_HELP_MAX_TEXT } from '@/lib/onehr-signin-help';
import { LoginShell } from '../login-shell';
import { sendSigninHelpAction } from './actions';

const field = 'block w-full min-h-11 rounded-md border border-input bg-card px-3 py-2 text-sm';
const PROBLEMS = ['name', 'employeeId', 'email', 'detail', 'organization'] as const;

export default async function SigninHelpPage({ searchParams }: {
  searchParams: Promise<{ organization?: string; sent?: string; problem?: string }>;
}) {
  if (!internalSelected()) notFound();
  const query = await searchParams;
  const t = await getTranslations('signinHelp');
  const organization = loginOrganization(query.organization) || internalConfig().organization;
  const problem = PROBLEMS.find((p) => p === query.problem);
  const label = (text: string, control: React.ReactNode) => (
    <label className="block space-y-1.5"><span className="text-sm font-medium">{text}</span>{control}</label>
  );

  return (
    <LoginShell presentation={await publicLoginPresentation()}>
      <div className="space-y-5">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold text-foreground">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        {query.sent ? (
          <p role="status" className="rounded-md border border-border bg-muted px-4 py-3 text-sm">{t('sent')}</p>
        ) : (
          <form action={sendSigninHelpAction} className="space-y-3">
            {problem && <p role="alert" className="text-sm text-destructive">{t(`problem.${problem}`)}</p>}
            <input type="hidden" name="stamp" value={signinHelpStamp()} />
            <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="hidden" />
            {internalConfig().organization && organization === internalConfig().organization
              ? <input type="hidden" name="organization" value={organization} />
              : label(t('organization'), <input className={field} name="organization" defaultValue={organization} required maxLength={64} />)}
            {label(t('issueLabel'), (
              <select className={field} name="issue">
                {SIGNIN_HELP_ISSUES.map((issue) => <option key={issue} value={issue}>{t(`issue.${issue}`)}</option>)}
              </select>
            ))}
            {label(t('name'), <input className={field} name="name" required maxLength={120} autoComplete="name" />)}
            {label(t('employeeId'), <input className={field} name="employeeId" required maxLength={40} autoCapitalize="off" />)}
            {label(t('email'), <input className={field} type="email" name="email" required maxLength={200} autoComplete="email" />)}
            {label(t('detail'), <textarea className={field} name="detail" rows={3} maxLength={SIGNIN_HELP_MAX_TEXT} />)}
            <div className="flex justify-end">
              <ActionButton type="submit" className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">{t('send')}</ActionButton>
            </div>
          </form>
        )}
        <a href="/login" className="block text-center text-sm underline">{t('back')}</a>
      </div>
    </LoginShell>
  );
}
