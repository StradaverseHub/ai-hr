// OneHR CSF port, C5a-ii-2b-2: the chat's `dispatch` and the two routes of `register(app, app_module)` in source_module_chat (rev-a, lines 1802-1969): csf_coord_chat and csf_owner_chat, with S's
// _me, _serve and _history_ask, as framework-free handlers in the 10j shape: `(deps, user, params, req) => outcome-as-data`, writers injected, route specs
// carrying `csf` and the history `panel`. Parity oracle: scripts/onehr-parity/csf/csf_c5a5.py runs S's REAL register / dispatch over the fake Flask (csf_route_shim.py).
// NOT here, by design (adapter duties): the sign-in redirect (`@A.login_required`: `user` is the signed-in person), CSRF, the HTTP parse (`req.form` = Flask's request.form, the FIRST value of each field),
// the chat HISTORY wrapper `A.ai_chat_panel` (the spec's `panel` is its kind, key and ask, pinned against what S registers), `csfRouteGate` before the handler (`csf: true`, csf-coord-routes.ts),
// and the HTML. The model, the screen, the model's clock and the evidence-read entries (source_module_evread, C5c) are injected seams.
// RULE: EVERY turn that carries a typed message calls `ai.screenMessage` BEFORE `tryFill`, `matchText` and `doFree` (those trust their caller); a refusal there is deterministic and
// no model is ever called. The route test pins the order against S's own log.
import type { CsfScope } from "./csf-access";
import { words } from "./csf-checkin-pure";
import { doRemarkPick, doAfterRow, loadJson, matchText } from "./csf-chat-fill";
import { type ChatAi, doDraftWhy, doFree } from "./csf-chat-model";
import { ASK_MAX_CHARS, ASK_MAX_WORDS, ASK_PER_MINUTE, INTENTS, OWNER_FILE_READ, OWNER_INTENTS, OWNER_REFUSED, SILENT_INTENTS, VAL_MAX } from "./csf-chat-text";
import { tryFill, doRowTyped } from "./csf-chat-typed";
import {
  type ChatCtx, type ChatDeps, type ChatStore, baseChips, describe, doAfterConfirm, doAfterConfirmAll, doAfterRead, doDraftOwner, doFiles, doGreet, doGreetOwner, doNext, doOffplan, doPicked, doReadPlay, doReady,
  doSend, doSkipReport, doWhatRead, doWhere, isOwner, makeCtx, makeOwnerCtx, reply,
} from "./csf-chat-view";
import type { User } from "./csf-checkin-work";
import { type Dict, type PyDate, isDict, truthy } from "./csf-py";
import { pyHead, pyLen, pyStrip } from "./csf-pytext";

type Row = Dict;
const T = truthy;

/** What a chat route answers, as data: the route's JSON (the reply shape, or {ok:false, say}) with the status, or an abort. A success carries `Cache-Control: no-store`. */
export type ChatOutcome =
  | { kind: "abort"; status: 404 }
  | { kind: "json"; status: 200 | 400; body: Dict; headers?: Readonly<Record<string, string>> };

/** The evidence-read entries of the owner's panel (source_module_evread do_result / do_keep / do_done: C5c ports them). Each may set `outcome[0]`. */
export interface EvSeams {
  doResult(c: ChatCtx, key: string, read: string, vals: string, outcome: string[]): Dict | Promise<Dict>;
  doKeep(c: ChatCtx, key: string, read: string, outcome: string[]): Dict | Promise<Dict>;
  doDone(c: ChatCtx, key: string, read: string, vals: string, outcome: string[]): Dict | Promise<Dict>;
}

export interface DispatchDeps {
  ai: ChatAi;
  ev: EvSeams;
  /** OWNER_FILE_READ: the owner's evidence-file turns are on (csf-chat-text.ts holds S's constant; a test may switch it off) */
  ownerFileRead?: boolean;
}

/** dispatch: the intent to its handler. `key` and `cur` are the form's strings ("" = none). */
export async function dispatch(c: ChatCtx, d: DispatchDeps, intent: string, key: string, cur: string, outcome: string[]): Promise<Dict> {
  const fileRead = d.ownerFileRead ?? OWNER_FILE_READ;
  const read = c.read as string, vals = c.vals as string;
  if (intent === "ev_result" || intent === "ev_keep" || intent === "ev_done") {   // AI+ reads the owner's evidence file: the owner's alone
    if (!isOwner(c) || !fileRead) {
      outcome[0] = "refused (the owner's)";
      return reply("That one is part of a KPI owner's check-in, not this table.", null, baseChips(c, 3));
    }
    if (intent === "ev_result") return await d.ev.doResult(c, key, read, vals, outcome);
    if (intent === "ev_keep") return await d.ev.doKeep(c, key, read, outcome);
    return await d.ev.doDone(c, key, read, vals, outcome);
  }
  if (isOwner(c)) {
    if (!OWNER_INTENTS.includes(intent)) {
      outcome[0] = "refused (the coordinator's)";
      return reply(OWNER_REFUSED, null, baseChips(c, 3));
    }
    if (intent === "greet") return doGreetOwner(c, fileRead);
    if (intent === "draft_why") return await doDraftOwner(c, key, cur, c.notes as string, outcome);
  }
  const here = T(key) ? key : cur;   // `key or cur`
  switch (intent) {
    case "greet": return doGreet(c);
    case "open": {
      const r = c.by_key.get(here);
      return r !== undefined ? describe(c, r) : reply("Which row? Name it, for example “open 1.1”.", null, baseChips(c, 3));
    }
    case "next": return doNext(c, here);
    case "ready": return doReady(c);
    case "offplan": return doOffplan(c);
    case "where": return doWhere(c, here);
    case "send": return doSend(c);
    case "draft_why": return await doDraftWhy(c, d.ai, key, cur, outcome);
    case "remark_pick": return doRemarkPick(c, key, c.msg as string, outcome);
    case "picked": return doPicked(c, key);
    case "files": return doFiles(c);
    case "read_play": return doReadPlay(c, c.job, c.keys_raw, outcome);
    case "after_read": return doAfterRead(c);
    case "after_confirm": return doAfterConfirm(c, key);
    case "after_confirm_all": return doAfterConfirmAll(c);
    case "skip_report": return doSkipReport(c);
    case "after_row": return doAfterRow(c, key, c.kind as string, c.opened as string, c.refused ?? false);
    case "row_typed": return doRowTyped(c, key, c.vals);
    default: return doWhatRead(c);
  }
}

// ---- the routes ----
export interface ChatRouteDeps extends DispatchDeps {
  /** the request's connection: the chat's ChatStore, and the end of its read (`db.rollback()`) */
  store: ChatStore & { rollback(): void };
  chat: ChatDeps;
  /** A.is_admin(u) */
  isAdmin(u: User): boolean;
  /** A._today_myt() */
  todayMyt(): PyDate;
  /** C.csf_scope(u, db) */
  csfScope(u: User): CsfScope;
  /** CO.coord_plan(db, scope, pid): the unit's plan row, or null */
  coordPlan(scope: CsfScope, pid: number): Row | null;
  /** SELECT COUNT(*) FROM activity_log WHERE user_id=? AND action=? AND created_at > datetime('now','-60 seconds') */
  recentAsks(userId: number, action: string): number;
  /** A.ai_draft.SCREEN_DECLINE[code] */
  screenDecline(code: string): string;
  /** A.log_activity(db, uid, action, detail, commit=True) */
  logActivity(userId: number, action: string, detail: string, commit: true): void;
}
/** `form` = Flask's request.form `.get`: the FIRST value of each posted field, a string. */
export interface ChatRequest { form: Dict }
export interface ChatParams { pid?: number; fy: number; month: number }

const fv = (form: Dict, name: string): string => (T(form[name]) ? String(form[name]) : "");   // (form.get(name) or "")
const abort404: ChatOutcome = { kind: "abort", status: 404 };
const bad = (body: Dict, status: 200 | 400): ChatOutcome => ({ kind: "json", status, body });
const cut = (text: string, n: number): string => pyHead(text, n);

/** _serve: the one chat turn, for the coordinator's panel and the owner's. Writes nothing of the month's (the read is rolled back; the audit line is the only write). */
async function serve(deps: ChatRouteDeps, u: User, fy: number, month: number, iso: string, action: string, build: (filt: string) => ChatCtx | null, req: ChatRequest): Promise<ChatOutcome> {
  void iso;
  const form = req.form;
  let intent = pyStrip(fv(form, "intent"));
  const msg = pyStrip(fv(form, "message"));
  let key = cut(pyStrip(fv(form, "key")), 80);
  const cur = cut(pyStrip(fv(form, "cur")), 80);
  const filt = cut(pyStrip(fv(form, "f")), 12);
  const kind = cut(pyStrip(fv(form, "kind")), 12);
  const opened = cut(pyStrip(fv(form, "opened")), 80);
  if (T(intent) && !INTENTS.includes(intent)) return bad({ ok: false, say: "I don't know that one." }, 400);
  if (!T(intent) && !T(msg)) return bad({ ok: false, say: "Ask a question about this month's table, or tap one of the chips." }, 200);
  if (!T(intent)) {
    if (pyLen(msg) > ASK_MAX_CHARS || words(msg) > ASK_MAX_WORDS) return bad({ ok: false, say: `Your question runs to ${words(msg)} words; the most is ${ASK_MAX_WORDS}. Shorten it.` }, 400);
  }
  const recent = deps.recentAsks(u.id, action);
  if (recent >= ASK_PER_MINUTE && !SILENT_INTENTS.includes(intent)) return bad({ ok: false, say: "That's a lot of questions in a minute. Give it a moment and ask again.", slowed: true }, 200);
  const c = build(filt);
  if (c === null) return abort404;
  c.kind = kind;
  c.opened = opened;
  c.msg = msg;
  c.refused = fv(form, "refused") === "1";
  c.vals = fv(form, "vals");
  c.job = cut(pyStrip(fv(form, "job")), 12);   // read_play: the read job whose finished parts the bubbles are for
  c.keys_raw = cut(fv(form, "keys"), 4000);
  c.read = cut(pyStrip(fv(form, "read")), 12);   // the evidence read a panel turn is about (the owner's ev_ turns)
  c.notes = cut(fv(form, "notes"), VAL_MAX);   // the owner's remark box, sent with a "Draft the remark" turn
  const boxes = loadJson(fv(form, "boxes"));
  const kept: Record<string, Dict> = {};
  if (boxes !== null && Object.keys(boxes).length > 0) for (const [bk, bv] of Object.entries(boxes)) if (c.by_key.has(bk) && isDict(bv)) kept[bk] = bv;
  c.boxes = kept;
  const outcome = [""];
  let d: Dict | null = null;
  if (!T(intent)) {
    const screened = deps.ai.screenMessage(msg);   // a refusal here is deterministic: no model is ever called
    if (T(screened)) {
      d = reply(deps.screenDecline(screened as string), null, baseChips(c, 3));
      outcome[0] = `declined (${screened as string})`;
      intent = "declined";
    } else {
      d = tryFill(c, msg, cur, outcome);   // "AP 1.3 is 40% done, late": his own values go in the row's boxes (unsaved), by plain rules
      if (d !== null) intent = "fill";
      else {
        const [i2, key2] = matchText(c, msg);
        key = T(key) ? key : key2;
        if (i2 === null) {
          d = await doFree(c, deps.ai, msg, outcome);
          intent = "free";
        } else intent = i2;
      }
    }
  }
  if (!["declined", "free", "fill"].includes(intent)) {
    if (T(key) && !c.by_key.has(key)) {
      d = reply(!isOwner(c) ? `That row isn't in ${c.mname}'s table.` : "That card isn't on your check-in.", null, baseChips(c, 3));
      outcome[0] = "unknown row";
    } else d = await dispatch(c, deps, intent, key, cur, outcome);
  }
  deps.store.rollback();   // nothing of the month was written; end the read
  if (!SILENT_INTENTS.includes(intent)) {
    deps.logActivity(u.id, action, cut(`${c.unit} FY${fy} ${c.mname}: ${intent}${T(outcome[0]) ? ` (${outcome[0]})` : ""}`, 900), true);
  }
  return { kind: "json", status: 200, body: d as Dict, headers: { "Cache-Control": "no-store" } };
}

const argsOk = (fy: number, month: number): boolean => 2020 <= fy && fy <= 2040 && 1 <= month && month <= 12;

/** csf_coord_chat: POST /csf/coordinator/<pid>/<fy>/<month>/chat */
export async function csfCoordChat(deps: ChatRouteDeps, u: User, p: ChatParams, req: ChatRequest): Promise<ChatOutcome> {
  if (deps.isAdmin(u)) return abort404;   // _me: an admin never fills (admins are not employees)
  if (!argsOk(p.fy, p.month)) return abort404;
  const plan = deps.coordPlan(deps.csfScope(u), p.pid as number);
  if (plan === null || plan.fy !== p.fy) return abort404;   // not their unit, or not the current plan of that year: the same answer as the page
  const iso = deps.todayMyt().isoformat();
  return serve(deps, u, p.fy, p.month, iso, "csf_coord_chat", (filt) => makeCtx(deps.store, deps.chat, u as unknown as Dict, plan, p.pid, p.fy, p.month, iso, filt), req);
}

/** csf_owner_chat: POST /csf/checkin/<fy>/<month>/chat: the KPI owner's twin (the signed-in owner, never an admin; this month has a check-in with work of theirs in it, else 404). */
export async function csfOwnerChat(deps: ChatRouteDeps, u: User, p: ChatParams, req: ChatRequest): Promise<ChatOutcome> {
  if (deps.isAdmin(u)) return abort404;
  if (!argsOk(p.fy, p.month)) return abort404;
  const iso = deps.todayMyt().isoformat();
  return serve(deps, u, p.fy, p.month, iso, "csf_owner_chat", () => makeOwnerCtx(deps.store, deps.chat, u as unknown as Dict, p.fy, p.month, iso), req);
}

/** _history_ask: the words kept for a turn the panel sent as a chip (an intent, no message). Only the plain asks are kept; the page's own machine turns never are. */
const HISTORY_ASK: Readonly<Record<string, string>> = { next: "Next that needs me", ready: "What is ready?", offplan: "What is off plan?", where: "Where was I?", draft_why: "Draft the remark" };
export function historyAsk(intent: unknown): string {
  const key = pyStrip(T(intent) ? String(intent) : "");
  return Object.hasOwn(HISTORY_ASK, key) ? (HISTORY_ASK[key] as string) : "";
}

/** `csf`: the rule is under CSF_PATHS, so `csfRouteGate` applies before the handler (csf-coord-routes.ts). `panel` is `A.ai_chat_panel("csf_checkin", key, ask=_history_ask)`'s arguments. */
export interface ChatRouteSpec { name: string; rule: string; methods: readonly ["POST"]; gate: "login"; csf: true; panel: { kind: "csf_checkin"; key(p: ChatParams): string; ask(intent: unknown): string } }
export const CHAT_ROUTES: readonly ChatRouteSpec[] = [
  { name: "csf_coord_chat", rule: "/csf/coordinator/<int:pid>/<int:fy>/<int:month>/chat", methods: ["POST"], gate: "login", csf: true, panel: { kind: "csf_checkin", key: (p) => `${p.pid}:${p.fy}:${p.month}`, ask: historyAsk } },
  { name: "csf_owner_chat", rule: "/csf/checkin/<int:fy>/<int:month>/chat", methods: ["POST"], gate: "login", csf: true, panel: { kind: "csf_checkin", key: (p) => `own:${p.fy}:${p.month}`, ask: historyAsk } },
];
export type ChatHandler = (deps: ChatRouteDeps, u: User, p: ChatParams, req: ChatRequest) => Promise<ChatOutcome>;
export const CHAT_HANDLERS: Readonly<Record<string, ChatHandler>> = { csf_coord_chat: csfCoordChat, csf_owner_chat: csfOwnerChat };
