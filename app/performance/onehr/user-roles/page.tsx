// Admin access › User roles: the roles on one side, what the open one can use on the other. Super admin only:
// the service answers null to anyone else.
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { requireModule } from '@/lib/authz';
import { Button, Card, ErrorBanner, Field, PageHeader, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { listRoleHolders, listUserRoles } from '@/packs/performance/onehr/user-role-admin-service';
import { holderWords } from '@/packs/performance/onehr/user-role-admin-model';
import { addUserRoleAction, renameUserRoleAction, retireUserRoleAction } from './actions';
import { RolePeople } from './role-people';
import { UserRoleTicks } from './user-role-ticks';

const PATH = '/performance/onehr/user-roles';

export default async function UserRolesPage({ searchParams }: {
  searchParams: Promise<{ role?: string; people?: string; done?: string; error?: string }>;
}) {
  await requireModule('performance');
  const session = await getSession();
  if (!session) redirect('/login');
  const roles = await listUserRoles(session);
  if (!roles) notFound();
  const sp = await searchParams;
  const open = roles.find((r) => String(r.id) === sp.role) ?? roles[0] ?? null;
  const holders = open && sp.people ? await listRoleHolders(session, open.id) : null;
  const noRetire = !open ? null : open.builtin ? 'A built-in role stays.' : open.people ? `${holderWords(open.people)} on it.` : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title="User roles" description="What each role can use." />
      <ErrorBanner message={sp.error} />
      {sp.done && <p role="status" className="rounded-lg border border-border bg-muted px-4 py-2 text-sm">{sp.done}</p>}
      <div className="grid items-start gap-4 md:grid-cols-[16rem_1fr]">
        <div className="space-y-4">
          <Card className="p-2">
            <ul>
              {roles.map((r) => (
                <li key={r.id}>
                  <Link className={`flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 ${r.id === open?.id ? 'bg-muted' : ''}`}
                    aria-current={r.id === open?.id ? 'true' : undefined} href={`${PATH}?role=${r.id}`}>
                    <span className="font-medium text-primary">{r.name}</span>
                    <span className="text-sm text-muted-foreground">{holderWords(r.people)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="space-y-3 p-4">
            <h2 className="font-semibold">Add a role</h2>
            <form action={addUserRoleAction} className="space-y-2">
              <Field label="Name"><input className={inputCls} name="name" maxLength={60} required /></Field>
              <div className="flex justify-end">
                <ConfirmSubmit variant="default" disableWhilePending title="Add this role?"
                  description="It opens what Basic does. Nobody holds it yet. It goes in the audit log." confirmLabel="Add">Add</ConfirmSubmit>
              </div>
            </form>
          </Card>
        </div>

        {open && (
          <div className="space-y-4">
          {holders && <RolePeople key={open.id} name={open.name} people={holders} closeHref={`${PATH}?role=${open.id}`} />}
          <Card className="space-y-4 p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold">{open.name}</h2>
              <Link className="text-sm text-primary" href={`${PATH}?role=${open.id}&people=1`}>{holderWords(open.people)}</Link>
            </div>
            {/* The key starts the ticks afresh after a save and when another role is opened. */}
            <UserRoleTicks key={`${open.id}${open.stamp}`} roleId={open.id} name={open.name} stamp={open.stamp}
              people={open.people} modules={open.modules} />
            {open.builtin ? <p className="text-sm text-muted-foreground">A built-in role keeps its name.</p> : (
              <form key={open.stamp} action={renameUserRoleAction} className="flex flex-wrap items-end justify-end gap-2">
                <input type="hidden" name="roleId" value={open.id} />
                <input type="hidden" name="stamp" value={open.stamp} />
                <Field label="Name"><input className={inputCls} name="name" defaultValue={open.name} maxLength={60} required /></Field>
                <ConfirmSubmit variant="default" disableWhilePending title={`Rename ${open.name}?`}
                  description={`${holderWords(open.people)} on it. What it can use stays.`}
                  confirmLabel="Rename">Rename</ConfirmSubmit>
              </form>
            )}
            {noRetire ? <p className="text-sm text-muted-foreground">{noRetire}</p> : (
              <form action={retireUserRoleAction} className="flex justify-end">
                <input type="hidden" name="roleId" value={open.id} />
                <input type="hidden" name="stamp" value={open.stamp} />
                <ConfirmSubmit disableWhilePending title={`Retire ${open.name}?`}
                  description="Nobody holds it now, and it can't be given to anyone after this. It goes in the audit log."
                  confirmLabel="Retire">Retire</ConfirmSubmit>
              </form>
            )}
          </Card>
          </div>
        )}
      </div>
    </div>
  );
}
