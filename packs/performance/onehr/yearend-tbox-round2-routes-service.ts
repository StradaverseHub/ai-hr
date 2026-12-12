import { pyTruthy } from './source-rules';
import { pyStrip } from './source-screen';
import { isSuper } from './yearend-talent-move-model';
import { isBgceoOf } from './yearend-tbox-round2-model';
import type { R2User } from './yearend-tbox-round2-model';
import { round2ActualSave, round2Lock, round2Open, round2Remind } from './yearend-tbox-round2-write-service';
import type { R2Actor, Round2WriteDeps, Round2WriteHooks } from './yearend-tbox-round2-write-service';
import { roundFit, roundFitApply } from './yearend-tbox-round2-fit-service';
import type { FitHooks, Round2FitDeps, Round2FitStore } from './yearend-tbox-round2-fit-service';
import type { Round2Env } from './yearend-tbox-round2-service';

// Year-End slice 3b-3 part 1 (OneHR cc994df2 app.py): the Talent Box Round 2 routes. admin_tb_round_actual L110400,
// admin_tb_round_open L110411, admin_tb_round_remind L110425, admin_tb_round_lock L110437, admin_tb_lock_for_bgceo L110448,
// tb_round_suggest / tb_round_apply (after L110460), tb_r1_note_dismiss, with _tb_round_reply L110384 and _tb_round_form L110393.
//
// Each handler takes the request as plain data and answers with what the Flask view returns: {json}, [{json}, status],
// {redirect}, or {aborted}. `_tb_lock_for_bgceo` is a typed HOOK (not ported); Suggest with AI stays unshippable until
// `_pm_calib_fit_moves` is ported (see yearend-tbox-round2-fit-service.ts).

export interface RouteReq {
  /** current_user(), or null when nobody is signed in. */
  me: R2Actor | null;
  method?: string;
  form?: Readonly<Record<string, string>>;
  /** The query string. */
  args?: Readonly<Record<string, string>>;
  headers?: Readonly<Record<string, string>>;
}
/**
 * HTTP BINDING NOTE: `{ json }` stands for Flask's `jsonify`, which SORTS KEYS (and never trims, 200 unless a status is
 * paired). Whatever binds these handlers to HTTP must serialise `json` with keys sorted; the replay compares parsed values,
 * so an unsorted body would pass here and still differ on the wire.
 */
export type RouteRet = { json: unknown } | [{ json: unknown }, number] | { redirect: string } | { aborted: number };

export interface RouteHooks {
  /** _tb_lock_for_bgceo(db, me, bg, company, ack=): NOT PORTED. */
  lockForBgceo(uid: number | string, bg: string, company: string, ack: string | null): Promise<[boolean, string]>;
  outboxKick(): Promise<void>;
  flash(message: string, category: string): Promise<void>;
}

export interface RoutesDeps { store: Round2FitStore; env: Round2Env; write: Round2WriteHooks; fit: FitHooks; routes: RouteHooks }

const writeDeps = (d: RoutesDeps): Round2WriteDeps => ({ store: d.store, env: d.env, hooks: d.write });
const fitDeps = (d: RoutesDeps): Round2FitDeps => ({ store: d.store, env: d.env, hooks: d.fit });

const form = (r: RouteReq): Readonly<Record<string, string>> => r.form ?? {};
const get = (o: Readonly<Record<string, string>>, k: string): string | null => (Object.hasOwn(o, k) ? o[k] : null);
const or = (...xs: (string | null)[]): string => { for (const x of xs) if (x !== null && pyTruthy(x as never)) return x; return ''; };

/** The header by name, whatever its case; the value as sent. */
function header(r: RouteReq, name: string): string | null {
  const want = name.toLowerCase();
  for (const k of Object.keys(r.headers ?? {})) if (k.toLowerCase() === want) return (r.headers as Record<string, string>)[k];
  return null;
}
const isAjax = (r: RouteReq): boolean => header(r, 'X-Requested-With') === 'XMLHttpRequest' || get(form(r), 'ajax') === '1';

/** url_for("admin_talent_box", ...): the pairs in order, no quoting. */
const boxUrl = (pairs: readonly (readonly [string, string])[]): string => {
  const kept = pairs.filter(([, v]) => v);
  return `/admin_talent_box${kept.length ? `?${kept.map(([k, v]) => `${k}=${v}`).join('&')}` : ''}`;
};

/** _tb_round_form (L110393). */
const roundForm = (r: RouteReq): [string, string] => [pyStrip(or(get(form(r), 'bg'), get(form(r), 'business_group'))), pyStrip(or(get(form(r), 'company')))];

/** _tb_round_reply (L110384): JSON for a fetch, else a flash and back to the Round 2 view. */
async function roundReply(d: RoutesDeps, r: RouteReq, ok: boolean, msg: string, bg: string, company: string): Promise<RouteRet> {
  if (isAjax(r)) return [{ json: { ok, error: ok ? null : msg, message: ok ? msg : null } }, ok ? 200 : 400];
  await d.routes.flash(msg, ok ? 'ok' : 'error');
  return { redirect: boxUrl([['bg', bg], ['company', company], ['round', '2']]) };
}

type Gate = RouteRet | null;
/** @super_required: nobody goes to sign in; a signed-in non-super gets 403. */
const superGate = (r: RouteReq): Gate => (!r.me ? { redirect: '/login' } : isSuper(r.me as R2User) ? null : { aborted: 403 });
/** @login_required. */
const loginGate = (r: RouteReq): Gate => (r.me ? null : { redirect: '/login' });

/** admin_tb_round_actual (POST). */
export async function routeActual(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {
  const g = superGate(r); if (g) return g;
  const [bg, company] = roundForm(r);
  const remark = d.env.superRemark();
  const [ok, msg] = await round2ActualSave(writeDeps(d), r.me as R2User, bg, company, get(form(r), 'actual_pct') as string, (pyTruthy(remark as never) ? remark : get(form(r), 'remark')) as string);
  return roundReply(d, r, ok, msg, bg, company);
}

/** admin_tb_round_open (POST). */
export async function routeOpen(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {
  const g = superGate(r); if (g) return g;
  const [bg, company] = roundForm(r);
  const remark = d.env.superRemark();
  const [ok, msg] = await round2Open(writeDeps(d), r.me as R2User, bg, company, pyStrip(or(get(form(r), 'mode'))), (pyTruthy(remark as never) ? remark : get(form(r), 'remark')) as string, get(form(r), 'due_on'));
  if (ok) await d.routes.outboxKick();
  return roundReply(d, r, ok, msg, bg, company);
}

/** admin_tb_round_remind (POST). */
export async function routeRemind(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {
  const g = superGate(r); if (g) return g;
  const [bg, company] = roundForm(r);
  const [ok, msg] = await round2Remind(writeDeps(d), r.me as R2User, bg, company);
  if (ok) await d.routes.outboxKick();
  return roundReply(d, r, ok, msg, bg, company);
}

/** admin_tb_round_lock (POST). */
export async function routeLock(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {
  const g = superGate(r); if (g) return g;
  const [bg, company] = roundForm(r);
  const [ok, msg] = await round2Lock(writeDeps(d), r.me as R2User, bg, company);
  return roundReply(d, r, ok, msg, bg, company);
}

/** admin_tb_lock_for_bgceo (POST): Round 1's lock for the BG CEO; the reply has no round and no extras. */
export async function routeLockForBgceo(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {
  const g = superGate(r); if (g) return g;
  const [bg, company] = roundForm(r);
  const [ok, msg] = await d.routes.lockForBgceo((r.me as R2Actor).id, bg, company, get(form(r), 'offratio_ack'));
  if (isAjax(r)) return [{ json: { ok, error: ok ? null : msg, message: ok ? msg : null } }, ok ? 200 : 400];
  await d.routes.flash(msg, ok ? 'ok' : 'error');
  return { redirect: boxUrl([['bg', bg], ['company', company]]) };
}

/** tb_round_suggest (GET, POST): request.values is the query alone on a GET, else the form with the query over it. */
export async function routeSuggest(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {
  const g = loginGate(r); if (g) return g;
  const me = r.me as R2Actor;
  const values: Readonly<Record<string, string>> = (r.method ?? 'POST') === 'GET' ? { ...(r.args ?? {}) } : { ...form(r), ...(r.args ?? {}) };
  const bg = pyStrip(or(get(values, 'bg'), get(values, 'business_group'), isSuper(me) ? '' : (me.bgceo_bg ?? '')));
  const out = await roundFit(fitDeps(d), me, bg, pyStrip(or(get(values, 'company'))));
  return [{ json: out }, out.ok ? 200 : 400];
}

/** Python `json.loads` on str: JavaScript's parser plus the bare `NaN`, `Infinity` and `-Infinity` Python also accepts (outside strings, never as a key). */
export function pyJsonLoads(text: string): unknown {
  try { return JSON.parse(text); } catch { /* maybe a Python-only constant: retry below */ }
  const MARK = '\u0000py:';
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i] as string;
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1); i = j + 1; continue;
    }
    const tok = ['-Infinity', 'Infinity', 'NaN'].find((t) => text.startsWith(t, i));
    if (tok) {
      if (/^\s*:/.test(text.slice(i + tok.length))) throw new SyntaxError('key');
      out += `"\\u0000py:${tok}"`; i += tok.length; continue;
    }
    out += c; i += 1;
  }
  return JSON.parse(out, (_k, v) => (typeof v === 'string' && v.startsWith(MARK) ? { NaN, Infinity, '-Infinity': -Infinity }[v.slice(MARK.length) as 'NaN'] : v));
}

/** tb_round_apply (POST): the moves are a JSON list in the form. */
export async function routeApply(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {
  const g = loginGate(r); if (g) return g;
  const me = r.me as R2Actor;
  const f = form(r);
  const bg = pyStrip(or(get(f, 'bg'), get(f, 'business_group'), isSuper(me) ? '' : (me.bgceo_bg ?? '')));
  const company = pyStrip(or(get(f, 'company')));
  let wanted: unknown;
  try { wanted = pyJsonLoads(or(get(f, 'moves')) || '[]'); } catch {
    return [{ json: { ok: false, error: 'Which moves?', applied: 0, skipped: 0 } }, 400];
  }
  const out = await roundFitApply(fitDeps(d), me, bg, company, wanted);
  return [{ json: out }, out.ok ? 200 : 400];
}

/** tb_r1_note_dismiss (POST): the BG CEO closes the "AI+ placed it on the curve" note for one unit. */
export async function routeNoteDismiss(d: RoutesDeps, r: RouteReq): Promise<RouteRet> {
  const g = loginGate(r); if (g) return g;
  const me = r.me as R2User;
  const f = form(r);
  const bg = pyStrip(or(get(f, 'bg'), get(f, 'business_group')));
  const company = pyStrip(or(get(f, 'company')));
  if (!bg || !isBgceoOf(me, bg)) return [{ json: { ok: false, error: 'Only the BG CEO of this business group can dismiss this.' } }, 403];
  const pid = d.env.activePeriod();
  if (!pid || !company) return [{ json: { ok: false, error: 'Which business unit?' } }, 400];
  await d.store.dismissFitNote(pid.id, bg, company);
  await d.store.commit();
  return { json: { ok: true } };
}
