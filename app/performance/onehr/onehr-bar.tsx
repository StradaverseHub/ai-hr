import { isModuleEnabledOrFalse } from '@/core/entitlements';
import { Button } from '@/components/ui';
import { withTenant } from '@/db/client';
import type { SessionContext } from '@/db/client';
import { canAdminOnehr } from '@/lib/authz';
import { loadAccess } from '@/packs/performance/onehr/access-store';
import { barItems, mayHideNotice, noticeWords, type BarPlace, type BarRole, type Viewer } from '@/packs/performance/onehr/notice-bar';
import { loadBar } from '@/packs/performance/onehr/notice-bar-store';
import { hideOneHrNotice } from './onehr-bar-actions';

function placeOf(pathname: string): BarPlace {
  if (pathname === '/') return 'dashboard';
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin';
  if (pathname.startsWith('/performance/journey')) return 'checkin';
  return 'other';
}

async function barFor(session: SessionContext, pathname: string) {
  return withTenant(session, async (tx) => {
    const { notices, announcements } = await loadBar(tx);
    if (!notices.length && !announcements.length) return [];
    const roles = new Set<BarRole>(['employee']);
    if (canAdminOnehr(session)) roles.add('admin');
    // Worked out only when an announcement is for some roles. A role we cannot see is not shown to.
    if (announcements.some((a) => !a.everyone)) {
      const { link } = await loadAccess(tx, session);
      for (const person of link.reports())
        for (const relation of link.relationsTo(person.employmentId))
          if (relation === 'lm' || relation === 'hod' || relation === 'buceo' || relation === 'bgceo') roles.add(relation);
    }
    const viewer: Viewer = { signedIn: true, roles: [...roles] };
    const hidden = new Set(notices.filter((n) => n.hidden).map((n) => n.id));
    return barItems(notices, announcements, viewer, placeOf(pathname), new Date())
      .filter((item) => !(item.type === 'notice' && hidden.has(item.notice.id) && mayHideNotice(item.notice, new Date())));
  });
}

/** The banner and notices everyone signed in sees, above the page. It never stops the page from loading. */
export async function OneHrBar({ session, pathname }: { session: SessionContext | null; pathname: string }) {
  if (!session || !isModuleEnabledOrFalse(session, 'performance')) return null;
  const items = await barFor(session, pathname).catch(() => []);
  if (!items.length) return null;
  const now = new Date();
  return (
    <div className="space-y-1 px-4 pt-2">
      {items.map((item) =>
        item.type === 'notice' ? (
          <div key={item.notice.id} role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-current/20 px-3 py-2 text-sm">
            <p className="min-w-0 break-words">
              <strong>{noticeWords(item.notice, now).lead}.</strong> {noticeWords(item.notice, now).text}
            </p>
            {mayHideNotice(item.notice, now) ? (
              <form action={hideOneHrNotice} className="ml-auto">
                <input type="hidden" name="id" value={item.notice.id} />
                <Button type="submit" size="sm" variant="secondary">Got it</Button>
              </form>
            ) : null}
          </div>
        ) : (
          <div key={item.announcement.id} role="status" className="rounded-md border border-current/20 px-3 py-2 text-sm">
            <p className="break-words">
              <strong>{item.announcement.headline}</strong> {item.announcement.message}
            </p>
          </div>
        ),
      )}
    </div>
  );
}
