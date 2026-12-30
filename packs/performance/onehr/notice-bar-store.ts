import { sql } from 'drizzle-orm';
import type { SessionContext, Tx } from '@/db/client';
import { actorOf, appendEvent } from '@/db/events';
import { NOTICE_KINDS, type Announcement, type BarPlace, type BarRole, type ClosureNotice, type NoticeKind } from './notice-bar';

export type StoredNotice = ClosureNotice & { version: number; hidden: boolean };
export type StoredAnnouncement = Announcement & { version: number };

interface Row {
  id: string; bar: 'work' | 'announce'; headline: string; message: string; starts_at: string; ends_at: string;
  work_kind: NoticeKind | null; closes: boolean | null; everyone: boolean | null; roles: BarRole[] | null;
  places: BarPlace[] | null; version: number; hidden: boolean;
}

/** `all` is the super admin's list page; the database refuses it to anyone else. */
export async function loadBar(tx: Tx, all = false): Promise<{ notices: StoredNotice[]; announcements: StoredAnnouncement[] }> {
  const rows = (await tx.execute(sql`select * from app.onehr_bar(${all})`)) as unknown as Row[];
  const notices: StoredNotice[] = [];
  const announcements: StoredAnnouncement[] = [];
  for (const r of rows) {
    const startsAt = new Date(r.starts_at);
    const endsAt = new Date(r.ends_at);
    if (r.bar === 'work')
      notices.push({
        id: r.id, kind: r.work_kind!, startsAt, downtimeMinutes: Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000),
        closes: r.closes === true, cancelledAt: null, version: r.version, hidden: r.hidden,
      });
    else
      announcements.push({
        id: r.id, headline: r.headline, message: r.message, startsAt, endsAt, everyone: r.everyone === true,
        roles: r.roles ?? [], places: r.places ?? [], endedAt: null, version: r.version,
      });
  }
  return { notices, announcements };
}

/** The next planned work not yet over, within seven days: what Ask OneHR may say to anyone signed in. */
export async function nextWork(tx: Tx): Promise<{ kind: NoticeKind; startsAt: Date; endsAt: Date; closes: boolean } | null> {
  const [r] = (await tx.execute(sql`select * from app.onehr_bar_next()`)) as unknown as { work_kind: NoticeKind; starts_at: string; ends_at: string; closes: boolean }[];
  return r ? { kind: r.work_kind, startsAt: new Date(r.starts_at), endsAt: new Date(r.ends_at), closes: r.closes } : null;
}

export type BarWrite =
  | { bar: 'work'; notice: Omit<ClosureNotice, 'id' | 'cancelledAt'> }
  | { bar: 'announce'; announcement: Omit<Announcement, 'id' | 'endedAt'> };

const list = (values: readonly string[]) => sql`array(select jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;

async function audit(tx: Tx, ctx: SessionContext, id: string, eventType: string, payload: Record<string, unknown>) {
  await appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'notice', aggregateId: id, eventType, actor: actorOf(ctx), payload });
}

/** Posts (id null) or changes. Null back: the page was out of date. */
export async function saveBar(tx: Tx, ctx: SessionContext, id: string | null, seen: number, write: BarWrite): Promise<string | null> {
  const w = write.bar === 'work';
  const n = write.bar === 'work' ? write.notice : null;
  const a = write.bar === 'announce' ? write.announcement : null;
  const starts = (n ?? a!).startsAt;
  const ends = n ? new Date(starts.getTime() + n.downtimeMinutes * 60_000) : a!.endsAt;
  const headline = n ? NOTICE_KINDS[n.kind].label : a!.headline;
  const message = n ? NOTICE_KINDS[n.kind].under : a!.message;
  const [row] = (await tx.execute(sql`select app.onehr_bar_save(
    ${id}::uuid, ${seen}::integer, ${write.bar}::text, ${headline}::text, ${message}::text,
    ${starts.toISOString()}::timestamptz, ${ends.toISOString()}::timestamptz, ${n?.kind ?? null}::text,
    ${n ? n.closes : null}::boolean, ${w ? null : a!.everyone}::boolean, ${list(a?.roles ?? [])}, ${list(a?.places ?? [])}) as id`)) as unknown as { id: string | null }[];
  if (!row?.id) return null;
  await audit(tx, ctx, row.id, id ? 'onehr.bar.changed' : 'onehr.bar.posted', {
    bar: write.bar, headline, message, startsAt: starts.toISOString(), endsAt: ends.toISOString(),
    everyone: a?.everyone, roles: a?.roles, places: a?.places, closes: n?.closes,
  });
  return row.id;
}

export async function endBar(tx: Tx, ctx: SessionContext, id: string, seen: number): Promise<boolean> {
  const [row] = (await tx.execute(sql`select app.onehr_bar_end(${id}::uuid, ${seen}::integer) as done`)) as unknown as { done: boolean }[];
  if (!row?.done) return false;
  await audit(tx, ctx, id, 'onehr.bar.ended', {});
  return true;
}

export async function hideBar(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`select app.onehr_bar_hide(${id}::uuid)`);
}
