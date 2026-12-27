import { describe, expect, it } from 'vitest';
import * as m from '../packs/performance/onehr/midyear-outbox-model';
import { MIDYEAR_PERMISSIONS, midyearCan, midyearScopesFor } from '../packs/performance/onehr/midyear-permissions';
import casesDoc from '../scripts/onehr-parity/cases-midyear-6.json';
import fixture from '../scripts/onehr-parity/fixtures/midyear-6-cc994df2.json';

// Mid-Year slice 6: the email outbox. The parity block's expected values come from scripts/onehr-parity/slice_midyear_6.py
// running OneHR's own code at cc994df2 (and, for the closed-admin rule, at 8f104590, which production runs) on these
// synthetic rows; never hand-edited. No email is sent: every send is a recorded hook.
type Obj = Record<string, unknown>;
type Case = Obj & { id: string; kind: string; guards: string[]; world?: Obj };
const doc = casesDoc as unknown as { defaults: { world: Obj }; cases: Case[] };
const fx = fixture as unknown as { emailTplKinds: m.TplKind[]; results: { id: string; expected: unknown }[] };
const expected = new Map(fx.results.map((r) => [r.id, r.expected]));
const NOW = new Date(Date.UTC(2026, 11, 8, 2, 0, 0)); // slice_midyear_6.NOW_UTC, 10:00 MYT

type Env = { w: m.OutboxWorld; h: m.OutboxHooks; raw: Obj; calls: string[] };
const n = (v: unknown) => (v === undefined ? null : v) as never;

/** The same merge as slice_midyear_6.world_of / build_db. */
function envOf(c: Case): Env {
  const raw = { ...doc.defaults.world, ...(c.world ?? {}) } as Obj;
  const act = raw.activeCycle as number;
  const rows = (k: string) => (raw[k] as Obj[]);
  const w: m.OutboxWorld = {
    settings: { ...(raw.settings as Obj) },
    cycles: rows('cycles').map((x) => ({ id: x.id as number, name: x.name as string })),
    activeCycle: act,
    users: rows('users').map((u) => ({ id: u.id as number, role: (u.role ?? 'user') as string, leftAt: n(u.left_at), email: n(u.email),
      fullName: (u.name ?? `Person ${String(u.id)}`) as string })),
    outbox: rows('outbox').map((r) => ({ id: r.id as number, kind: r.kind as string, cycleId: (r.cycle_id === undefined ? act : r.cycle_id) as number | null,
      userId: n(r.user_id), toEmail: (r.to ?? 'x@example.test') as string, subject: (r.subject ?? 'S') as string, body: (r.body ?? 'B') as string,
      detail: n(r.detail), createdBy: null, sendAfter: n(r.send_after), batch: n(r.batch), attach: (r.attach as unknown[] | undefined) ?? null,
      ccEmail: n(r.cc), status: (r.status ?? 'queued') as string, error: null, claim: null, sentAt: null,
      createdAt: (r.created_at ?? '2026-12-08 01:00:00') as string })),
    notifications: [],
    templates: rows('templates').map((t) => ({ id: t.id as number, email: t.email as string, name: (t.name ?? 'T') as string,
      words: (t.words !== null && typeof t.words === 'object' && !Array.isArray(t.words) ? JSON.stringify(t.words) : n(t.words)) as string | null,
      usual: (t.usual ?? 0) as number, dateFrom: n(t.from), dateTo: n(t.to), retiredAt: n(t.retired) })),
    copies: rows('copies').map((x) => ({ id: x.id as number, active: x.active as number })),
    targets: rows('targets').map((t) => ({ id: t.id as number, cycleId: (t.cycle_id ?? act) as number, subjectId: t.subject as number,
      kpiName: (t.name === undefined ? 'Sales' : t.name) as string | null, status: (t.status === undefined ? 'approved' : t.status) as string | null })),
    results: rows('results').map((r, i) => ({ id: i + 1, kpiTargetId: r.target as number, adminFilled: (r.admin_filled ?? 0) as number, draft: n(r.draft) })),
    sessions: rows('sessions').map((s) => ({ cycleId: (s.cycle_id ?? act) as number, subjectId: s.subject as number, lockedAt: n(s.locked_at) })),
    tcAssignments: rows('tcAssignments').map((a) => ({ id: a.id as number, cycleId: (a.cycle_id ?? act) as number, subjectId: a.subject as number,
      addedOpen: (a.added_open ?? 0) as number })),
    tcAssessments: rows('tcAssessments').map((a) => ({ id: a.id as number, cycleId: (a.cycle_id ?? act) as number, subjectId: a.subject as number,
      status: (a.status === undefined ? 'pending' : a.status) as string | null })),
    tcScores: rows('tcScores').map((s, i) => ({ id: i + 1, assessmentId: s.assessment as number, assignmentId: s.assignment as number, answer: n(s.answer) })),
    notifyEmails: rows('notifyEmails').map((e, i) => ({ id: i + 1, userId: e.user as number, email: e.email as string })),
    optouts: raw.optoutBroken ? null : rows('optouts').map((o) => ({ userId: o.user as number, kind: o.kind as string, endedAt: n(o.ended), until: n(o.until) })),
    redoPending: new Map(),
    tokens: 0,
  };
  const calls: string[] = [];
  const fails = { ...(raw.fail as Record<string, number>) };
  let tokens = 0;
  const send = (kind: string) => (to: string, opts: { token?: string; cc?: string[] }) => {
    if ((fails[to] ?? 0) > 0) { fails[to]! -= 1; calls.push(`fail:${to}`); throw new Error(`Graph refused ${to}`); }
    calls.push(`${kind}:${to}:${opts.token || '-'}${opts.cc?.length ? `:cc=${opts.cc.join(',')}` : ''}`);
  };
  const items = raw.items as Record<string, unknown[]>, cc = raw.cc as Record<string, string>, out = raw.out as Record<string, number[]>;
  const bu = raw.bu as Record<string, string[]>;
  const h: m.OutboxHooks = {
    now: () => NOW,
    mailConfigured: () => !!raw.mail,
    sendMail: (to, _s, _b, opts) => send('mail')(to, opts),
    sendMeeting: (to, _s, _b, _c, _m, opts) => send('meeting')(to, opts),
    getToken: () => `tok${++tokens}`,
    reminderItems: (u, _cyc, honour) => (honour && (raw.skipped as number[]).includes(u.id) ? [] : [...(items[String(u.id)] ?? [])]),
    reminderMail: (_u, its, _cyc, tpl) => [`${tpl.heading!} (${its.length})`, its.join('|')],
    lmCc: (u) => { if (raw.ccBroken) throw new Error('database is locked'); return cc[String(u.id)] ?? null; },
    otherCheck: (name, row) => {
      calls.push(name);
      if (raw.raiseRecheck) throw new Error('check failed');
      return (raw.dropKinds as string[]).includes(row.kind) ? null : row;
    },
    takesPart: (uid, mod) => !(out[mod] ?? []).includes(uid),
    reviewLocked: (uid) => (raw.locked as number[]).includes(uid),
    buNames: (u) => new Set(bu[String(u.id)] ?? []),
    resultsOut: (uid) => ((raw.released as number[]).includes(uid) ? '2026-12-01' : null),
    redoMail: (_p, changes, cyc) => [`Redo: ${cyc.name}`, changes.map(m.redoChangeText).join('; ')],
    adminBody: (who, heading, paras) => `${heading}|Hi ${who.fullName},${paras.join('')}`,
    logged: () => calls.push('logged'),
    kick: () => calls.push('kick'),
  };
  return { w, h, raw, calls };
}

const outboxState = (w: m.OutboxWorld) => [...w.outbox].sort((a, b) => a.id - b.id).map((r) => [r.id, r.kind, r.userId, r.toEmail, r.subject,
  r.body, r.detail, r.sendAfter, r.batch, r.ccEmail, r.status, r.error]);
const notesState = (w: m.OutboxWorld) => w.notifications.map((r) => [r.cycleId, r.userId, r.toEmail, r.kind, r.status, r.pendingCount, r.detail]);
const ADD_POS = ['kind', 'toEmail', 'subject', 'body', 'userId', 'cycleId', 'detail', 'actorId', 'sendAfter', 'batch', 'attach', 'ccEmail'] as const;
const ADD_KW: Record<string, string> = { user_id: 'userId', cycle_id: 'cycleId', detail: 'detail', actor_id: 'actorId', send_after: 'sendAfter',
  batch: 'batch', attach: 'attach', cc_email: 'ccEmail', to_email: 'toEmail' };

function run(c: Case): unknown {
  const { w, h, calls } = envOf(c);
  const s = (k: string) => c[k] as never;
  const rules = (c.rules ?? null) as m.WavePlan | null as never;
  const row = (id: number) => w.outbox.find((r) => r.id === id)!;
  const user = (id: number) => w.users.find((u) => u.id === id) ?? null;
  const act = { id: w.activeCycle };
  switch (c.kind) {
    case 'waveRules': return m.emailWaveRules(w);
    case 'waveTimes': return m.emailWaveTimes(w, h, s('n'), rules, c.start ? m.parseWhen(c.start) : null);
    case 'wavePlan': return m.emailWavePlan(w, s('n'), rules);
    case 'waveLine': return m.emailWaveLine(w, s('n'), rules);
    case 'dur': return m.emailDur(s('minutes'));
    case 'formInt': return m.waveFormInt(s('raw'));
    case 'add': {
      const a: Obj = {};
      (c.args as unknown[]).forEach((v, i) => { a[ADD_POS[i]!] = v; });
      for (const [k, v] of Object.entries((c.kw ?? {}) as Obj)) a[ADD_KW[k]!] = v;
      const id = m.outboxAdd(w, h, a as m.OutboxAdd);
      return { id, outbox: outboxState(w) };
    }
    case 'nextWait': return m.outboxNextWait(w, h);
    case 'optout': {
      const hit = m.outboxOptoutDrop(w, h, { ...row(s('row')) }, s('key'), n(c.logKind));
      return { hit, outbox: outboxState(w), notes: notesState(w) };
    }
    case 'recheck': {
      const o = m.outboxReminderRecheck(w, h, { ...row(s('row')) });
      return { out: o === null ? null : [o.subject, o.body, o.ccEmail], outbox: outboxState(w), notes: notesState(w), calls };
    }
    case 'drain': m.outboxDrain(w, h); return { outbox: outboxState(w), notes: notesState(w), calls };
    case 'redoText': return (c.changes as m.RedoChange[]).map(m.redoChangeText);
    case 'redoApplies': return (c.changes as m.RedoChange[]).map((ch) => m.redoApplies(w, h, act, user(s('user'))!, ch));
    case 'redoWaiting': return (c.changes as m.RedoChange[]).map((ch) => m.redoChangeWaiting(w, h, s('user'), w.activeCycle, ch));
    case 'redoTick': return (c.kinds as string[]).map((k) => m.redoTickShown(w, h, user(s('user')), c.noCycle ? null : act, k));
    case 'redoFlush': {
      for (const [uid, ch] of c.collect as [number, m.RedoChange][]) m.redoCollect(w, act.id, uid, ch);
      const withheld = ((c.withhold ?? []) as number[]).map((uid) => m.redoWithhold(w, h, act.id, uid));
      const queued = m.redoFlush(w, h, 9), again = m.redoFlush(w, h, 9);
      return { queued, again, withheld, outbox: outboxState(w), notes: notesState(w), calls };
    }
    case 'redoNotice': {
      const cyc = w.cycles.find((x) => x.id === w.activeCycle)!;
      const its = (c.items as [number, m.RedoChange[]][]).map(([uid, ch]) => [user(uid)!, ch] as [m.OxUser, m.RedoChange[]]);
      const tally = m.redoNotice(w, h, cyc, its, 9, n(c.bulk));
      return { tally, outbox: outboxState(w), notes: notesState(w) };
    }
    case 'tplWords': return m.emailTplWords(w, h, s('key'), n(c.day));
    case 'tplChanges': return m.emailTplChanges(m.emailTplRows(w, s('key')), s('day'), (c.horizon ?? 120) as number).map(([d, r]) => [d, r.id]);
    case 'tplForm': {
      const spec = c.key === 'reminder'
        ? [m.REMINDER_TPL_FIELDS, m.REMINDER_PLACEHOLDERS, m.REMINDER_TPL_MULTILINE] as const
        : [m.REDO_TPL_FIELDS, m.REDO_PLACEHOLDERS, m.REDO_TPL_MULTILINE] as const;
      const [words, errs] = m.tplWordsFrom(c.form as Obj, spec[0], spec[1], m.emailTplDefault(s('key')), spec[2]);
      return { words, errs };
    }
    case 'ownId': return (c.keys as unknown[]).map(m.ownIdOf);
    case 'adminTask': {
      const k = m.adminTaskEmail(w, h, s('user'), (c.subject ?? 'A task waits') as string, 'Heading', ['Para']);
      return { addrs: m.adminNotifyAddresses(w, s('user')), n: k, notes: notesState(w) };
    }
    default: throw new Error(`unknown kind ${c.kind}`);
  }
}

describe('Mid-Year slice 6: the outbox matches OneHR case by case', () => {
  it('has a fixture row for every case, and every case names its guards', () => {
    expect(doc.cases.length).toBeGreaterThan(150);
    for (const c of doc.cases) {
      expect(expected.has(c.id), c.id).toBe(true);
      expect(c.guards.length, c.id).toBeGreaterThan(0);
    }
  });
  for (const c of doc.cases) {
    it(`${c.id} (${c.guards.join(', ')})`, () => {
      const want = expected.get(c.id);
      // the closed-admin rule follows production (8f104590); the baseline lacked it
      expect(run(c)).toEqual(c.kind === 'adminTask' ? (want as { live: unknown }).live : want);
    });
  }
  it('the closed-admin cases differ between the baseline and production, so the rule is really new', () => {
    const diff = doc.cases.filter((c) => c.kind === 'adminTask').filter((c) => {
      const e = expected.get(c.id) as { base: unknown; live: unknown };
      return JSON.stringify(e.base) !== JSON.stringify(e.live);
    });
    expect(diff.length).toBeGreaterThan(0);
  });
  it('the renamed old defaults match production, word for word (5c004c29)', () => {
    expect(m.EMAIL_TPL_RENAMED).toEqual(fx.emailTplRenamed);
  });
  it('EMAIL_TPL_KINDS matches the source, one row per email, every key unique', () => {
    expect(m.EMAIL_TPL_KINDS).toEqual(fx.emailTplKinds);
    expect(new Set(m.EMAIL_TPL_KINDS.map((k) => k.key)).size).toBe(m.EMAIL_TPL_KINDS.length);
    for (const k of [m.REMINDER_KIND === 'pending_reminder' ? 'reminder' : '', m.REDO_KIND, 'own']) {
      expect(m.EMAIL_TPL_KINDS.some((x) => x.key === k), k).toBe(true);
    }
  });
});

describe('Mid-Year slice 6: attachments (hand-cased; the oracle has no attachment files)', () => {
  it('a meeting request goes as a meeting, any other attachment as an email carrying it (app.py 18002)', () => {
    const sent: string[] = [];
    const h = { sendMail: (to: string, _s: string, _b: string, o: { attachments?: unknown[] }) => sent.push(`mail:${to}:${o.attachments?.length ?? 0}`),
      sendMeeting: (to: string) => sent.push(`meeting:${to}`) } as unknown as m.OutboxHooks;
    const row = (attach: unknown[] | null) => ({ toEmail: 'a@example.test', subject: 'S', body: 'B', attach, ccEmail: null }) as m.OutboxRow;
    m.outboxSendRow(h, row([{ meeting: 'REQUEST', content: 'ics' }]), 't');
    m.outboxSendRow(h, row([{ name: 'pack.pdf' }]), 't');
    m.outboxSendRow(h, row(null), 't');
    expect(sent).toEqual(['meeting:a@example.test', 'mail:a@example.test:1', 'mail:a@example.test:0']);
  });
});

describe('Mid-Year slice 6: who runs the outbox (Email is the super admin\'s, every page)', () => {
  const abilities = ['performance.outbox.view', 'performance.email_settings.edit'] as const;
  it('only the super admin holds the email abilities, across the tenant', () => {
    for (const ab of abilities) {
      for (const role of Object.keys(MIDYEAR_PERMISSIONS) as (keyof typeof MIDYEAR_PERMISSIONS)[]) {
        expect(midyearCan([role], ab), `${role} ${ab}`).toBe(role === 'super_admin');
      }
      expect(midyearScopesFor(['super_admin'], ab)).toEqual(['tenant']);
    }
  });
});
