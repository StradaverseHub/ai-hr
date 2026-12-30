// Admin access › Admins, in OneHR's words. Super admin only: the service answers null to anyone else.
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { requireModule } from '@/lib/authz';
import { Button, Card, ErrorBanner, Field, PageHeader, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { listAdminHolders } from '@/packs/performance/onehr/admin-holder-service';
import { listNotifyAccounts, NOTIFY_MAX } from '@/packs/performance/onehr/admin-notify-service';
import { removeNotifyEmailAction, takeAdminRoleAction } from './actions';
import { GiveForm } from './give-form';
import { NotifyForm } from './notify-form';

const PATH = '/performance/onehr/admins';

export default async function AdminsPage({ searchParams }: {
  searchParams: Promise<{ q?: string; person?: string; done?: string; error?: string }>;
}) {
  await requireModule('performance');
  const session = await getSession();
  if (!session) redirect('/login');
  const sp = await searchParams;
  const q = sp.q ?? '';
  const data = await listAdminHolders(session, q);
  const accounts = await listNotifyAccounts(session);
  if (!data || !accounts) notFound();
  const { admins, people, more, roles, groups } = data;
  const open = admins.find((a) => a.userId === sp.person) ?? null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="Admins" description="A role says what an admin may do. They need both a role and a business group or unit." />
      <ErrorBanner message={sp.error} />
      {sp.done && <p role="status" className="rounded-lg border border-border bg-muted px-4 py-2 text-sm">{sp.done}</p>}
      <form method="get" className="flex flex-wrap items-end justify-end gap-2">
        <Field label="Search"><input className={inputCls} type="search" name="q" defaultValue={q} placeholder="Name, ID, role or unit" /></Field>
        <Button type="submit" variant="secondary">Search</Button>
      </form>
      <Card className="overflow-x-auto p-4">
        <p className="mb-2 text-sm text-muted-foreground">{admins.length} admin{admins.length === 1 ? '' : 's'}</p>
        <table className="w-full text-left text-sm">
          <thead><tr><th className="py-1 pr-4">Admin</th><th className="py-1 pr-4">Role</th><th className="py-1 pr-4">Acts in</th><th className="py-1"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {admins.map((a) => (
              <tr key={a.userId} className="border-t border-border" aria-current={a.userId === open?.userId ? 'true' : undefined}>
                <td className="py-2 pr-4">{a.name}<span className="block text-xs text-muted-foreground">{a.code}</span></td>
                <td className="py-2 pr-4">{a.roleName}</td>
                <td className="py-2 pr-4">{a.where}</td>
                <td className="py-2">
                  <div className="flex items-center justify-end gap-3">
                    <Link className="text-primary" href={`${PATH}?${new URLSearchParams({ person: a.userId, ...(q ? { q } : {}) }).toString()}`}>Change</Link>
                    <form action={takeAdminRoleAction}>
                      <input type="hidden" name="userId" value={a.userId} />
                      <input type="hidden" name="stamp" value={a.stamp} />
                      <ConfirmSubmit disableWhilePending title={`Take ${a.roleName} away from ${a.name}?`}
                        description={`${a.name}${a.code ? ` (${a.code})` : ''}. Role: ${a.roleName}. Acts in: ${a.where}. It stops at once.`}
                        confirmLabel="Take away">Take away</ConfirmSubmit>
                    </form>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!admins.length && <p className="text-sm text-muted-foreground">{q ? 'No admin matches.' : 'No one holds a role yet.'}</p>}
      </Card>
      <Card className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">{open ? `Change ${open.name}` : 'Give a role'}</h2>
        {open ? <GiveForm key={open.stamp} change people={[open]} roles={roles} groups={groups} />
          : !q ? <p className="text-sm text-muted-foreground">Search for the person first.</p>
          : !people.length ? <p className="text-sm text-muted-foreground">No one without a role matches.</p>
          : <GiveForm key={q} change={false} people={people} roles={roles} groups={groups} />}
        {!open && more && <p className="text-sm text-muted-foreground">More people match. Search for fewer.</p>}
      </Card>
      <Card className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">Notification emails</h2>
        <p className="text-sm text-muted-foreground">Their pending tasks go to every address here; with none, they get no email. Up to {NOTIFY_MAX}.</p>
        {accounts.some((a) => a.emails.length) && (
          <table className="w-full text-left text-sm">
            <thead><tr><th className="py-1 pr-4">Admin</th><th className="py-1">Addresses</th></tr></thead>
            <tbody>
              {accounts.filter((a) => a.emails.length).map((a) => (
                <tr key={a.userId} className="border-t border-border">
                  <td className="py-2 pr-4 align-top">{a.name}<span className="block text-xs text-muted-foreground">{a.code}</span></td>
                  <td className="py-2">
                    {a.emails.map((email) => (
                      <form key={email} action={removeNotifyEmailAction} className="flex items-center justify-end gap-3 py-1">
                        <input type="hidden" name="userId" value={a.userId} />
                        <input type="hidden" name="email" value={email} />
                        <input type="hidden" name="stamp" value={a.stamp} />
                        <span className="mr-auto break-all">{email}</span>
                        <ConfirmSubmit disableWhilePending title="Remove this notification email?"
                          description={`Stop sending ${a.name}'s pending tasks to ${email}? It goes in the trail.`}
                          confirmLabel="Remove">Remove</ConfirmSubmit>
                      </form>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <NotifyForm key={accounts.map((a) => a.stamp).join('|')} accounts={accounts} />
      </Card>
    </div>
  );
}
