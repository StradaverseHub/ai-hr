/**
 * The bar above every page: planned-work notices and announcements. Pure rules only.
 * Every date and time a person types or reads is Malaysian time.
 */

const MYT_MS = 8 * 3600_000;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

export type NoticeKind = "upgrade" | "maintenance" | "data";
export const NOTICE_KINDS: Record<NoticeKind, { label: string; what: string; under: string }> = {
  upgrade: { label: "Upgrade", what: "an upgrade", under: "A planned upgrade" },
  maintenance: { label: "Maintenance", what: "maintenance", under: "Planned maintenance" },
  data: { label: "Data update", what: "a data update", under: "A planned data update" },
};
export const NOTICE_DOWNTIMES = [15, 30, 45, 60, 90, 120] as const;
export const NOTICE_DAYS_AHEAD = 14;
/** How long before the start the bar shows, and when it turns into a warning. */
export const NOTICE_BAR_LEAD = 60;
export const NOTICE_WARN_LEAD = 10;
export const HEADLINE_MAX = 60;
export const MESSAGE_MAX = 160;
export const DAYS_MAX = 92;

export const BAR_ROLES = ["employee", "lm", "hod", "buceo", "bgceo", "admin"] as const;
export type BarRole = (typeof BAR_ROLES)[number];
export type BarPlace = "signin" | "dashboard" | "checkin" | "admin" | "other";
export const BAR_PLACES: readonly BarPlace[] = ["signin", "dashboard", "checkin", "admin", "other"];

export interface ClosureNotice {
  id: string;
  kind: NoticeKind;
  startsAt: Date;
  downtimeMinutes: number;
  /** false: the app stays open while the work runs. */
  closes: boolean;
  cancelledAt: Date | null;
}

export interface Announcement {
  id: string;
  headline: string;
  message: string;
  startsAt: Date;
  endsAt: Date;
  everyone: boolean;
  roles: BarRole[];
  places: BarPlace[];
  endedAt: Date | null;
}

export type NoticeState = "info" | "warn" | "closed";

/** "2026-12-31" + "19:30", as typed in Malaysia. Null when either is not a real value. */
export function mytInstant(date: string, time: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const at = new Date(`${date}T${time}:00+08:00`);
  return Number.isNaN(at.getTime()) || mytDate(at) !== date ? null : at;
}
const myt = (at: Date) => new Date(at.getTime() + MYT_MS);
export const mytDate = (at: Date) => myt(at).toISOString().slice(0, 10);
export const mytTime = (at: Date) => myt(at).toISOString().slice(11, 16);

export function noticeTimes(n: ClosureNotice) {
  const start = n.startsAt.getTime();
  return {
    start,
    end: start + n.downtimeMinutes * MIN,
    showFrom: start - NOTICE_BAR_LEAD * MIN,
    warnAt: start - NOTICE_WARN_LEAD * MIN,
  };
}

/** The one notice showing now: the earliest to start wins, then the lowest id. */
export function currentNotice<T extends ClosureNotice>(notices: readonly T[], now: Date): T | null {
  const t = now.getTime();
  return (
    [...notices]
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime() || a.id.localeCompare(b.id))
      .find((n) => !n.cancelledAt && noticeTimes(n).showFrom <= t && t < noticeTimes(n).end) ?? null
  );
}

export function noticeState(n: ClosureNotice, now: Date): NoticeState {
  const { start, warnAt } = noticeTimes(n);
  if (n.closes && now.getTime() >= start) return "closed";
  if (n.closes && now.getTime() >= warnAt) return "warn";
  return "info";
}

/** A person may close the bar until the closing warning starts. */
export const mayHideNotice = (n: ClosureNotice, now: Date) => noticeState(n, now) === "info";

/** "52 min", "1 hr", "1 hr 5 min": rounded up, never 0. */
export function noticeIn(ms: number): string {
  const mins = Math.max(1, Math.ceil(ms / MIN));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m} min`;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

export function dayLead(at: Date, now: Date): string {
  if (mytDate(at) === mytDate(now)) return myt(at).getUTCHours() >= 18 ? "Tonight" : "Today";
  if (mytDate(at) === mytDate(new Date(now.getTime() + DAY))) return "Tomorrow";
  const d = myt(at);
  const day = d.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
  const month = d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
  return `${day} ${d.getUTCDate()} ${month}`;
}

export function noticeWords(n: ClosureNotice, now: Date, signIn = false) {
  const { start, end } = noticeTimes(n);
  const kind = NOTICE_KINDS[n.kind];
  const from = mytTime(n.startsAt);
  const to = mytTime(new Date(end));
  const left = noticeIn(start - now.getTime());
  const state = noticeState(n, now);
  const lead = `${dayLead(n.startsAt, now)}, ${from} – ${to}`;
  let text: string;
  if (state === "closed") text = `OneHR is closed for ${kind.what} until ${to}. What you've typed stays on this page.`;
  else if (state === "warn")
    text = signIn
      ? `OneHR closes in ${left} for ${kind.what}, until about ${to}. If you sign in now, save before ${from}.`
      : `OneHR closes in ${left}. Save your work now. Closed ${from} – ${to} for ${kind.what}.`;
  else if (!n.closes)
    text =
      now.getTime() >= start
        ? `${kind.under} is under way. OneHR stays open; some pages may be slow.`
        : `${kind.under} starts in ${left}. OneHR stays open; some pages may be slow.`;
  else
    text = signIn
      ? `OneHR closes in ${left} for ${kind.what}. Anything you save before ${from} is kept.`
      : `OneHR closes in ${left} for ${kind.what}. Save your work before ${from}.`;
  const pill = n.closes ? `Closes in ${left} · until ${to}` : `${kind.label} in ${left} · OneHR stays open`;
  return { state, lead, text, pill };
}

/** Who is looking. Not signed in: `signedIn` false, no roles. */
export interface Viewer {
  signedIn: boolean;
  roles: readonly BarRole[];
}

export function announcementLive(a: Announcement, now: Date): boolean {
  const t = now.getTime();
  return !a.endedAt && a.startsAt.getTime() <= t && t < a.endsAt.getTime() + MIN;
}

/** The sign-in page shows only what is for everyone; a signed-out visitor sees nothing else. */
export function announcementShows(a: Announcement, viewer: Viewer, place: BarPlace, now: Date): boolean {
  if (!announcementLive(a, now) || !a.places.includes(place)) return false;
  if (place === "signin") return a.everyone;
  if (!viewer.signedIn) return false;
  return a.everyone || a.roles.some((r) => viewer.roles.includes(r));
}

export type BarItem<N, A> = { type: "notice"; notice: N } | { type: "announcement"; announcement: A };

/** A planned-work notice stands alone; otherwise announcements, newest start first. */
export function barItems<N extends ClosureNotice, A extends Announcement>(
  notices: readonly N[],
  announcements: readonly A[],
  viewer: Viewer,
  place: BarPlace,
  now: Date,
): BarItem<N, A>[] {
  const notice = currentNotice(notices, now);
  if (notice) return [{ type: "notice", notice }];
  return announcements
    .filter((a) => announcementShows(a, viewer, place, now))
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime() || b.id.localeCompare(a.id))
    .map((announcement) => ({ type: "announcement", announcement }));
}

const oneLine = (v: string) => v.split(/\s+/).filter(Boolean).join(" ");

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };
const refuse = (error: string) => ({ ok: false as const, error });

export function checkAnnouncement(
  input: { headline: string; message: string; startDate: string; startTime: string; endDate: string; endTime: string; everyone: boolean; roles: string[]; places: string[] },
  now: Date,
): Checked<Omit<Announcement, "id" | "endedAt">> {
  const headline = oneLine(input.headline);
  const message = oneLine(input.message);
  if (!headline) return refuse("Write a headline.");
  if (headline.length > HEADLINE_MAX) return refuse(`Keep the headline to ${HEADLINE_MAX} characters.`);
  if (!message) return refuse("Write the message.");
  if (message.length > MESSAGE_MAX) return refuse(`Keep the message to ${MESSAGE_MAX} characters.`);
  const startsAt = mytInstant(input.startDate, input.startTime);
  const endsAt = mytInstant(input.endDate, input.endTime);
  if (!startsAt || !endsAt) return refuse("Pick the dates and times.");
  if (endsAt <= startsAt || endsAt <= now) return refuse("The end must be after the start, and still to come.");
  if (endsAt.getTime() - startsAt.getTime() > DAYS_MAX * DAY) return refuse(`Keep it to ${DAYS_MAX} days at most.`);
  const places = BAR_PLACES.filter((p) => input.places.includes(p));
  if (!places.length) return refuse("Pick where it shows.");
  const roles = input.everyone ? [] : BAR_ROLES.filter((r) => input.roles.includes(r));
  if (!input.everyone && !roles.length) return refuse("Pick who sees it.");
  if (places.includes("signin") && !input.everyone) return refuse("The sign-in page takes an announcement for everyone only.");
  return { ok: true, value: { headline, message, startsAt, endsAt, everyone: input.everyone, roles, places } };
}

export function checkClosureNotice(
  input: { kind: string; date: string; time: string; downtimeMinutes: number; closes: boolean },
  others: readonly ClosureNotice[],
  now: Date,
): Checked<Omit<ClosureNotice, "id" | "cancelledAt">> {
  if (!Object.hasOwn(NOTICE_KINDS, input.kind)) return refuse("Pick upgrade, maintenance or data update.");
  const startsAt = mytInstant(input.date, input.time);
  const lastDay = mytDate(new Date(now.getTime() + NOTICE_DAYS_AHEAD * DAY));
  if (!startsAt || input.date < mytDate(now) || input.date > lastDay)
    return refuse(`Pick a day within the next ${NOTICE_DAYS_AHEAD} days.`);
  if (startsAt.getUTCMinutes() % 5) return refuse("Pick a time in 5-minute steps.");
  if (!(NOTICE_DOWNTIMES as readonly number[]).includes(input.downtimeMinutes)) return refuse("Pick how long it takes.");
  if (startsAt.getTime() < now.getTime() + NOTICE_BAR_LEAD * MIN) {
    const earliest = new Date(Math.floor((now.getTime() + (NOTICE_BAR_LEAD + 4) * MIN) / (5 * MIN)) * 5 * MIN);
    return refuse(`A planned notice needs at least ${NOTICE_BAR_LEAD} minutes' notice: start it at ${mytTime(earliest)} or later.`);
  }
  const value = { kind: input.kind as NoticeKind, startsAt, downtimeMinutes: input.downtimeMinutes, closes: input.closes };
  const mine = noticeTimes({ ...value, id: "", cancelledAt: null });
  const clash = others.find((n) => {
    const t = noticeTimes(n);
    return !n.cancelledAt && mine.start < t.end && t.start < mine.end;
  });
  if (clash)
    return refuse(`Another notice is posted for that time (${mytDate(clash.startsAt)} ${mytTime(clash.startsAt)}). Change or cancel that one first.`);
  return { ok: true, value };
}
