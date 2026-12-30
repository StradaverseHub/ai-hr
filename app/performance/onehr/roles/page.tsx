// Admin access › Roles & access, in OneHR's words. Super admin only: the service answers null to anyone else.
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { requireModule } from '@/lib/authz';
import { Button, Card, ErrorBanner, Field, PageHeader, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { listAdminRoles } from '@/packs/performance/onehr/role-admin-service';
import { NEW_ROLE_SCOPES, SCOPE_WORDS, summaryWords } from '@/packs/performance/onehr/role-admin-model';
import { addAdminRoleAction, renameAdminRoleAction, retireAdminRoleAction } from './actions';
import { RoleTicks } from './role-ticks';

export default async function RolesPage({ searchParams }: {
  searchParams: Promise<{ role?: string; done?: string; error?: string }>;
}) {
  await requireModule('performance');
  const session = await getSession();
  if (!session) redirect('/login');
  const roles = await listAdminRoles(session);
  if (!roles) notFound();
  const sp = await searchParams;
  const open = roles.find((r) => r.id === sp.role) ?? null;
  const noRetire = !open ? null : open.builtin ? 'A built-in role stays.' : open.holders ? `${open.holders} still has it.` : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="Roles & access" description="Give a role to an admin on Admins." />
      <p className="text-right text-sm"><Link className="text-primary" href="/performance/onehr/admins">Admins</Link></p>
      <ErrorBanner message={sp.error} />
      {sp.done && <p role="status" className="rounded-lg border border-border bg-muted px-4 py-2 text-sm">{sp.done}</p>}
      <Card className="overflow-x-auto p-4">
        <p className="mb-2 text-sm text-muted-foreground">{roles.length} role{roles.length === 1 ? '' : 's'}</p>
        <table className="w-full text-left text-sm">
          <thead><tr><th className="py-1 pr-4">Role</th><th className="py-1 pr-4">People</th><th className="py-1 pr-4">Acts in</th><th className="py-1">Can do</th></tr></thead>
          <tbody>
            {roles.map((r) => (
              <tr key={r.id} className="border-t border-border" aria-current={r.id === open?.id ? 'true' : undefined}>
                <td className="py-2 pr-4">
                  <Link className="font-medium text-primary" href={`/performance/onehr/roles?role=${r.id}`}>{r.name}</Link>
                  <span className="block text-xs text-muted-foreground">{r.builtin ? 'Built in' : 'Added here'}</span>
                </td>
                <td className="py-2 pr-4">{r.holders}</td>
                <td className="py-2 pr-4">{SCOPE_WORDS[r.scope]}</td>
                <td className="py-2">{summaryWords(r.items)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {open && (
        <Card className="space-y-4 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">{open.name}</h2>
            <Link className="text-sm text-primary" href="/performance/onehr/roles">Close</Link>
          </div>
          <div>
            <h3 className="font-semibold">Who has it</h3>
            <p className="text-sm">{open.holders ? open.holders : 'No one yet. Give it on Admins.'}</p>
          </div>
          {/* The key starts the ticks afresh after a save and when another role is opened. */}
          <RoleTicks key={`${open.id}${open.stamp}`} roleId={open.id} name={open.name} scope={open.scope}
            stamp={open.stamp} holders={open.holders} items={open.items} />
          {open.builtin ? <p className="text-sm text-muted-foreground">A built-in role keeps its name.</p> : (
            <form key={open.stamp} action={renameAdminRoleAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="roleId" value={open.id} />
              <input type="hidden" name="stamp" value={open.stamp} />
              <Field label="Name"><input className={inputCls} name="name" defaultValue={open.name} maxLength={60} required /></Field>
              <ConfirmSubmit variant="default" disableWhilePending title={`Rename ${open.name}?`}
                description={`${open.holders === 1 ? '1 admin holds it' : `${open.holders} admins hold it`}. The people who hold it keep it, and what it can do.`}
                confirmLabel="Rename">Rename</ConfirmSubmit>
            </form>
          )}
          {noRetire ? <p className="text-sm text-muted-foreground">{noRetire}</p> : (
            <form action={retireAdminRoleAction}>
              <input type="hidden" name="roleId" value={open.id} />
              <input type="hidden" name="stamp" value={open.stamp} />
              <ConfirmSubmit disableWhilePending title={`Retire ${open.name}?`}
                description="Nobody holds it now, and it can't be given to anyone after this. It goes in the audit log."
                confirmLabel="Retire">Retire</ConfirmSubmit>
            </form>
          )}
        </Card>
      )}

      <Card className="space-y-3 p-4">
        <h2 className="font-semibold">Add a role</h2>
        <form action={addAdminRoleAction} className="flex flex-wrap items-end gap-2">
          <Field label="Name"><input className={inputCls} name="name" maxLength={60} placeholder="e.g. Payroll admin" required /></Field>
          <Field label="Acts in">
            <select className={inputCls} name="scope" defaultValue={NEW_ROLE_SCOPES[0]}>
              {NEW_ROLE_SCOPES.map((s) => <option key={s} value={s}>{SCOPE_WORDS[s]}</option>)}
            </select>
          </Field>
          <ConfirmSubmit variant="default" disableWhilePending title="Add this role?"
            description="Nobody holds it until you give it to them. It goes in the audit log." confirmLabel="Add">Add</ConfirmSubmit>
        </form>
      </Card>
    </div>
  );
}
