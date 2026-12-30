/** OneHR's ticket overview, worked out from the rows of app.onehr_ticket_report (19405): counts only. */

export type OnehrTicketRow = {
  ticket_no: string | null; status: string; subject: string; raised_at: string; closed_at: string | null;
  onehr_done: string | null; resolution_summary: string | null; writer: string | null; employee_code: string | null;
  group_id: string | null; group_name: string | null; closer: string | null;
};
export type OnehrTicketData = { tickets: OnehrTicketRow[]; heads: Record<string, number>; cycleStart: string | null };

export const ONEHR_TICKET_PERIODS = ['7', '30', '90', 'cycle'] as const;
export type OnehrTicketPeriod = (typeof ONEHR_TICKET_PERIODS)[number];
export type OnehrTicketFilter = { period: OnehrTicketPeriod; by: 'rate' | 'count'; group: string };

export function onehrTicketFilter(raw: { d?: string; by?: string; bg?: string }): OnehrTicketFilter {
  const period = ONEHR_TICKET_PERIODS.find((p) => p === raw.d) ?? '30';
  return { period, by: raw.by === 'count' ? 'count' : 'rate', group: raw.bg ?? '' };
}

export type OnehrTicketState = 'open' | 'progress' | 'closed';
export const onehrTicketState = (status: string): OnehrTicketState =>
  status === 'closed' ? 'closed' : status === 'new' || status === 'open' ? 'open' : 'progress';

const DAY = 86_400_000;
const at = (value: string) => new Date(value).getTime();

/** The rows of one business group; a group no ticket belongs to means every group. */
export function onehrTicketsOfGroup(data: OnehrTicketData, group: string) {
  const known = data.tickets.some((t) => t.group_id === group);
  return { group: known ? group : '', rows: known ? data.tickets.filter((t) => t.group_id === group) : data.tickets };
}

export function onehrTicketGroups(data: OnehrTicketData): { id: string; name: string }[] {
  const out = new Map<string, string>();
  for (const t of data.tickets) if (t.group_id) out.set(t.group_id, t.group_name ?? '');
  return [...out].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export function onehrTicketOverview(data: OnehrTicketData, filter: OnehrTicketFilter, now: number) {
  const { group, rows } = onehrTicketsOfGroup(data, filter.group);
  const since = filter.period === 'cycle'
    ? (data.cycleStart ? at(`${data.cycleStart}T00:00:00+08:00`) : null)
    : now - Number(filter.period) * DAY;
  const inPeriod = (value: string | null) => since === null || (value !== null && at(value) >= since);
  const received = rows.filter((t) => inPeriod(t.raised_at));
  const closed = rows.filter((t) => t.status === 'closed' && inPeriod(t.closed_at));

  const spans = closed.filter((t) => t.closed_at).map((t) => (at(t.closed_at!) - at(t.raised_at)) / 1000).sort((a, b) => a - b);
  let median: { days: number; hours: number } | null = null;
  if (spans.length) {
    const half = Math.floor(spans.length / 2);
    const seconds = Math.floor(spans.length % 2 ? spans[half] : (spans[half - 1] + spans[half]) / 2);
    median = { days: Math.floor(seconds / 86_400), hours: Math.floor((seconds % 86_400) / 3600) };
  }
  const oldest = rows.filter((t) => t.status !== 'closed').sort((a, b) => at(a.raised_at) - at(b.raised_at))[0];

  const topics = new Map<string, number>();
  for (const t of received) topics.set(t.subject, (topics.get(t.subject) ?? 0) + 1);
  const ranked = [...topics].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const issues = ranked.map(([label, n]) => ({
    label, n, share: Math.round((100 * n) / received.length), width: Math.round((100 * n) / ranked[0][1]),
  }));

  const per = new Map<string, { name: string; n: number }>();
  for (const t of received) {
    if (!t.group_id) continue;
    const row = per.get(t.group_id) ?? { name: t.group_name ?? '', n: 0 };
    row.n += 1;
    per.set(t.group_id, row);
  }
  const list = [...per].map(([id, { name, n }]) => {
    const people = data.heads[id] ?? 0;
    return { id, name, n, people, rate: people ? Math.round((1000 * n) / people) / 10 : null };
  });
  list.sort((a, b) => filter.by === 'rate' ? (b.rate ?? 0) - (a.rate ?? 0) || b.n - a.n : b.n - a.n || (b.rate ?? 0) - (a.rate ?? 0));
  const value = (g: { rate: number | null; n: number }) => (filter.by === 'rate' ? g.rate ?? 0 : g.n);
  const top = Math.max(0, ...list.map(value));

  return {
    group,
    tiles: {
      open: rows.filter((t) => onehrTicketState(t.status) === 'open').length,
      progress: rows.filter((t) => onehrTicketState(t.status) === 'progress').length,
      closed: closed.length, received: received.length, median,
      oldest: oldest ? { ticketNo: oldest.ticket_no ?? '', days: Math.max(0, Math.floor((now - at(oldest.raised_at)) / DAY)) } : null,
    },
    issues,
    groups: list.map((g) => ({ ...g, width: top ? Math.round((100 * value(g)) / top) : 0 })),
    unmatched: received.filter((t) => !t.group_id).length,
  };
}
