import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Card, ErrorBanner, PageHeader, SectionHeader, inputCls } from '@/components/ui';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { DateField } from '@/components/ui/date-field';
import { withTenant } from '@/db/client';
import { requireAdmin } from '@/lib/authz';
import { loadAccess } from '@/packs/performance/onehr/access-store';
import {
  BAR_PLACES, BAR_ROLES, HEADLINE_MAX, MESSAGE_MAX, NOTICE_DOWNTIMES, NOTICE_KINDS, mytDate, mytTime, noticeTimes,
  type BarPlace, type BarRole,
} from '@/packs/performance/onehr/notice-bar';
import { loadBar } from '@/packs/performance/onehr/notice-bar-store';
import { endOneHrBar, saveOneHrBar } from './actions';

const ROLE_LABEL: Record<BarRole, string> = {
  employee: 'Employees', lm: 'Line managers', hod: 'Heads of department', buceo: 'BU CEOs', bgceo: 'BG CEOs', admin: 'Admins',
};
// The signed-out sign-in page does not show the bar yet, so it cannot be picked.
const PLACE_LABEL: Record<Exclude<BarPlace, 'signin'>, string> = {
  dashboard: 'Dashboard', checkin: 'Check-in', admin: 'Admin pages', other: 'Other pages',
};
const places = BAR_PLACES.filter((p): p is Exclude<BarPlace, 'signin'> => p !== 'signin');
const when = (d: Date) => `${mytDate(d)} ${mytTime(d)}`;

export default async function OneHrBarPage({ searchParams }: { searchParams: Promise<{ edit?: string; error?: string }> }) {
  const session = await requireAdmin();
  const data = await withTenant(session, async (tx) =>
    (await loadAccess(tx, session)).isSuper ? loadBar(tx, true) : null);
  if (!data) notFound();
  const { edit, error } = await searchParams;
  const now = new Date();
  const work = data.notices.find((n) => n.id === edit && n.startsAt > now);
  const news = data.announcements.find((a) => a.id === edit);
  const rows = [
    ...data.notices.map((n) => ({
      id: n.id, version: n.version, title: NOTICE_KINDS[n.kind].label, detail: n.closes ? 'OneHR closes' : 'OneHR stays open',
      from: n.startsAt, to: new Date(noticeTimes(n).end), editable: n.startsAt > now, stop: 'Cancel notice',
    })),
    ...data.announcements.map((a) => ({
      id: a.id, version: a.version, title: a.headline, detail: a.message,
      from: a.startsAt, to: a.endsAt, editable: true, stop: 'End',
    })),
  ];

  return (
    <div className="space-y-4">
      <PageHeader title="Banner and notices" />
      <ErrorBanner message={error} />
      <Card>
        <SectionHeader title="Posted" />
        {rows.length === 0 ? <p className="text-sm">Nothing posted.</p> : (
          <ul className="space-y-2">
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="min-w-0 break-words">
                  <strong>{row.title}</strong> {row.detail} ({when(row.from)} to {when(row.to)})
                </span>
                <span className="ml-auto flex items-center gap-3">
                  {row.editable ? <Link href={`/admin/notice-board/bar?edit=${row.id}`}>Change</Link> : null}
                  <form action={endOneHrBar}>
                    <input type="hidden" name="id" value={row.id} />
                    <input type="hidden" name="seen" value={row.version} />
                    <ConfirmSubmit title={`${row.stop}: ${row.title}?`} description={`It stops showing to everyone who sees it (${when(row.from)} to ${when(row.to)}).`} confirmLabel={row.stop}>
                      {row.stop}
                    </ConfirmSubmit>
                  </form>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {!news ? (
        <Card>
          <SectionHeader title={work ? 'Change planned work' : 'Post planned work'} />
          <form action={saveOneHrBar} key={work?.id ?? 'work'} className="space-y-3 text-sm">
            <input type="hidden" name="bar" value="work" />
            <input type="hidden" name="id" value={work?.id ?? ''} />
            <input type="hidden" name="seen" value={work?.version ?? 0} />
            <label className="block">Kind
              <select name="kind" defaultValue={work?.kind} className={inputCls}>
                {Object.entries(NOTICE_KINDS).map(([value, kind]) => <option key={value} value={value}>{kind.label}</option>)}
              </select></label>
            <label className="block">Day
              <DateField name="date" label="Day" required defaultValue={work ? mytDate(work.startsAt) : ''} className={inputCls} /></label>
            <label className="block">Start time (Malaysia)
              <input type="time" name="time" step={300} required defaultValue={work ? mytTime(work.startsAt) : ''} className={inputCls} /></label>
            <label className="block">How long
              <select name="downtime" defaultValue={work?.downtimeMinutes} className={inputCls}>
                {NOTICE_DOWNTIMES.map((m) => <option key={m} value={m}>{m} minutes</option>)}
              </select></label>
            <label className="flex items-center gap-2"><input type="checkbox" name="closes" value="1" defaultChecked={work?.closes} /> OneHR closes for it</label>
            <div className="flex justify-end">
              <ConfirmSubmit variant="default" title={work ? 'Save this notice?' : 'Post this notice?'} description="Everyone who is signed in sees it before the start time, until the work ends." confirmLabel={work ? 'Save' : 'Post'}>
                {work ? 'Save' : 'Post'}
              </ConfirmSubmit>
            </div>
          </form>
        </Card>
      ) : null}

      {!work ? (
        <Card>
          <SectionHeader title={news ? 'Change announcement' : 'Post announcement'} />
          <form action={saveOneHrBar} key={news?.id ?? 'news'} className="space-y-3 text-sm">
            <input type="hidden" name="bar" value="announce" />
            <input type="hidden" name="id" value={news?.id ?? ''} />
            <input type="hidden" name="seen" value={news?.version ?? 0} />
            <label className="block">Headline
              <input name="headline" required maxLength={HEADLINE_MAX} defaultValue={news?.headline} className={inputCls} /></label>
            <label className="block">Message
              <input name="message" required maxLength={MESSAGE_MAX} defaultValue={news?.message} className={inputCls} /></label>
            <label className="block">Start day
              <DateField name="startDate" label="Start day" required defaultValue={news ? mytDate(news.startsAt) : ''} className={inputCls} /></label>
            <label className="block">Start time (Malaysia)
              <input type="time" name="startTime" required defaultValue={news ? mytTime(news.startsAt) : ''} className={inputCls} /></label>
            <label className="block">End day
              <DateField name="endDate" label="End day" required defaultValue={news ? mytDate(news.endsAt) : ''} className={inputCls} /></label>
            <label className="block">End time (Malaysia)
              <input type="time" name="endTime" required defaultValue={news ? mytTime(news.endsAt) : ''} className={inputCls} /></label>
            <fieldset className="space-y-1">
              <legend>Who sees it</legend>
              <label className="flex items-center gap-2"><input type="radio" name="audience" value="everyone" defaultChecked={news?.everyone} required /> Everyone</label>
              <label className="flex items-center gap-2"><input type="radio" name="audience" value="roles" defaultChecked={news ? !news.everyone : false} /> Only these roles</label>
              <div className="flex flex-wrap gap-3">
                {BAR_ROLES.map((role) => (
                  <label key={role} className="flex items-center gap-2"><input type="checkbox" name="roles" value={role} defaultChecked={news?.roles.includes(role)} /> {ROLE_LABEL[role]}</label>
                ))}
              </div>
            </fieldset>
            <fieldset className="flex flex-wrap gap-3">
              <legend>Where it shows</legend>
              {places.map((place) => (
                <label key={place} className="flex items-center gap-2"><input type="checkbox" name="places" value={place} defaultChecked={news?.places.includes(place)} /> {PLACE_LABEL[place]}</label>
              ))}
            </fieldset>
            <div className="flex justify-end">
              <ConfirmSubmit variant="default" title={news ? 'Save this announcement?' : 'Post this announcement?'} description="It shows to the people and pages ticked, from the start time to the end time." confirmLabel={news ? 'Save' : 'Post'}>
                {news ? 'Save' : 'Post'}
              </ConfirmSubmit>
            </div>
          </form>
        </Card>
      ) : null}
    </div>
  );
}
