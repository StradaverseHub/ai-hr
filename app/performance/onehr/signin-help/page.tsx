// Sign-in help requests, in OneHR's words. Super admin only: the service answers null to anyone else.
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { requireModule } from '@/lib/authz';
import { Card, ErrorBanner, Field, PageHeader, inputCls } from '@/components/ui';
import { Pager } from '@/components/pager';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { parsePageQuery } from '@/lib/pagination';
import { listSigninHelp } from '@/packs/performance/onehr/signin-help-service';
import { closeSigninHelpAction } from './actions';

export default async function SigninHelpAdminPage({ searchParams }: {
  searchParams: Promise<{ done?: string; error?: string; page?: string; size?: string }>;
}) {
  await requireModule('performance');
  const session = await getSession();
  if (!session) redirect('/login');
  const sp = await searchParams;
  const list = await listSigninHelp(session, parsePageQuery(sp));
  if (!list) notFound();
  const t = await getTranslations('signinHelp');

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={t('admin.title')} description={t('admin.subtitle')} />
      <ErrorBanner message={sp.error} />
      {sp.done && <p role="status" className="rounded-lg border border-border bg-muted px-4 py-2 text-sm">{sp.done}</p>}
      {!list.state.total && <p className="text-sm text-muted-foreground">{t('admin.none')}</p>}
      {list.rows.map((r) => (
        <Card key={r.id} className="space-y-3 p-4 text-sm">
          <p className="font-medium">{r.ref} · {t(`issue.${r.issue}`)}</p>
          <p className="text-muted-foreground">{r.name} · {r.employeeId} · {r.email} · {r.sent}</p>
          {r.detail && <p className="whitespace-pre-wrap">{r.detail}</p>}
          {r.done ? (
            <>
              <p className="text-muted-foreground">{t('admin.closed', { when: r.done })} {r.emailed ? t('admin.emailed') : t('admin.notEmailed')}</p>
              {r.didNote && <p className="whitespace-pre-wrap">{t('admin.did')}: {r.didNote}</p>}
              <p className="whitespace-pre-wrap">{t('admin.reply')}: {r.reply}</p>
            </>
          ) : (
            <form action={closeSigninHelpAction} className="space-y-3">
              <input type="hidden" name="id" value={r.id} />
              <p className="text-muted-foreground">{r.canReply ? t('admin.canReply') : t('admin.cannotReply')}</p>
              <Field label={t('admin.did')}><textarea className={inputCls} name="didNote" rows={2} maxLength={1000} /></Field>
              <Field label={t('admin.reply')}><textarea className={inputCls} name="reply" rows={3} required maxLength={1000} /></Field>
              <div className="flex justify-end">
                <ConfirmSubmit disableWhilePending title={t('admin.confirmTitle', { ref: r.ref, name: r.name, code: r.employeeId })}
                  description={r.canReply ? t('admin.confirmEmail', { email: r.email }) : t('admin.confirmNoEmail')}
                  confirmLabel={t('admin.close')}>{t('admin.close')}</ConfirmSubmit>
              </div>
            </form>
          )}
        </Card>
      ))}
      <Pager state={list.state} basePath="/performance/onehr/signin-help" />
    </div>
  );
}
