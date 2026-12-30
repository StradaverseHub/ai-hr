// OneHR CSF port, C5a-i: the coordinator chat's words and rules (source_module_chat lines 58-160 and the small pure helpers 111-119, 304-325). Source: OneHR @ rev-a.
// Pure: no database, no model. The typed words reach an intent by the plain keyword rules here (`ruleIntent`); the model never decides an intent.
// Parity oracle: scripts/onehr-parity/csf/csf_c5a1.py.
import { apIsLevelRow, apIsMeasured, apFig } from "./csf-action-status";
import { type Dict, isDict, truthy } from "./csf-py";
import { pyHead, pyLen, pyStrip, B, END, S, W } from "./csf-pytext";

const NW = "[^\\p{L}\\p{N}_]";
const NS = S.replace("[", "[^");
const NWORD = `${W}`;

/** Python `re` source on str -> a JS RegExp with the same Unicode meaning: \b \w \W \s \d, `.` (not \n), `$` (end or before a final \n). Flags: "i" is the only one the chat source uses. */
export function pyRe(src: string, ci: boolean): RegExp {
  let out = "";
  let inClass = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] as string;
    if (ch === "\\") {
      const n = src[i + 1] as string;
      i++;
      if (n === "b" && !inClass) out += B;
      else if (n === "B" && !inClass) out += `(?:(?<=${W})(?=${W})|(?<!${W})(?!${W}))`;   // Python \B, the Unicode non-boundary
      else if (n === "w") out += inClass ? "\\p{L}\\p{N}_" : W;
      else if (n === "W") { if (inClass) throw new Error("pyRe: \\W inside a class is not supported (S never uses it)"); out += NW; }
      else if (n === "s") out += inClass ? "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000" : S;
      else if (n === "S") { if (inClass) throw new Error("pyRe: \\S inside a class is not supported (S never uses it)"); out += NS; }
      else if (n === "d") out += inClass ? "\\p{Nd}" : "\\p{Nd}";
      else out += `\\${n}`;
      continue;
    }
    if (inClass) {
      if (ch === "]") inClass = false;
      out += ch;
      continue;
    }
    if (ch === "[") {
      inClass = true;
      out += ch;
      if (src[i + 1] === "^") {
        out += "^";
        i++;
      }
      if (src[i + 1] === "]") {
        out += "\\]";
        i++;
      }
      continue;
    }
    if (ch === ".") out += "[^\\n]";
    else if (ch === "$") out += END;
    else out += ch;
  }
  return new RegExp(out, ci ? "iu" : "u");
}

export const ASK_MAX_CHARS = 600;
export const ASK_MAX_WORDS = 100;
export const ASK_PER_MINUTE = 30;
export const FACTS_MAX = 12000;
export const RETRY_MIN_SECONDS = 8;
export const WHY_MAX_QUOTES = 6;
export const LIST_MAX = 12;
export const INTENTS: readonly string[] = ["greet", "open", "next", "ready", "offplan", "where", "send", "draft_why", "picked", "files", "after_read", "after_confirm",
  "after_confirm_all", "skip_report", "what_read", "after_row", "row_typed", "ev_result", "ev_keep", "ev_done", "remark_pick", "read_play"];
export const VALS_MAX_CHARS = 20000;
export const VAL_MAX = 3100;
export const FILL_MAX_WORDS = 40;
export const SILENT_INTENTS: readonly string[] = ["row_typed", "read_play"];
export const FIXED_ASK = "I can only answer from this month's table. Try one of these:";
export const OFF_WORDS: readonly string[] = ["amber", "red"];
export const OWNER_INTENTS: readonly string[] = ["greet", "open", "next", "offplan", "send", "draft_why", "after_row", "row_typed", "ev_result", "ev_keep", "ev_done", "remark_pick"];
export const OWNER_REFUSED = "That one isn't part of your check-in. I can take you to the next card, tell you what is off plan, or get the month ready to send.";
export const OWNER_FILE_READ = true;
export const OWNER_GREET_FILE = " Attach a file on a card and I'll check your figure and remark against it.";

/** what a measured action plan's figure is called. */
export function apFigNoun(it: unknown): string {
  return apIsLevelRow(it) ? "this month's rate" : "figure to date";
}

/** the owner's panel foot note. */
export function ownerFoot(mname: string, fileRead: boolean = OWNER_FILE_READ): string {
  return (fileRead ? "AI+ reads your files and suggests. Nothing changes until you say yes; only you send %s." : "AI+ suggests. Nothing changes until you say yes; only you send %s.").replace("%s", mname);
}

const ASK_LEAD = String.raw`^\W*(?:(?:please|pls|plz|kindly|ok|okay|hi|hey|max|ai\+?|yes|and|then|now)\W+)*` +
  String.raw`(?:(?:can|could|would|will) you\W+(?:(?:please|pls|kindly)\W+)?)?(?:i (?:need|want)(?: you to| to)?\W+)?`;
const ASK_VERB = String.raw`(?:propose|suggest|draft|write|give|recommend|make|prepare|craft|create|generate|come up with|help(?: me)?|` +
  String.raw`(?:can|could|would|will) you|i (?:need|want))(?![\w'-])`;
const ASK_WORD = String.raw`\b(?:remarks?|reasons?|why|explanations?|comments?)\b`;
export const ASK_START_RE = pyRe(ASK_LEAD + ASK_VERB, true);
export const ASK_REMARK_RE = pyRe(ASK_LEAD + ASK_VERB + String.raw`[^.?!]{0,60}?` + ASK_WORD, true);
export const ASK_SHORT_RES: readonly RegExp[] = [
  pyRe(String.raw`^\W*(?:(?:a|the|my|some|one|another)\W+)?(?:remarks?|reasons?|explanations?)\b(?:\W+(?:please|pls|plz|for me|for \S+))*\W*$`, true),
  pyRe(ASK_LEAD + String.raw`(?:propose|suggest|draft|write|give|recommend|generate)(?:\W+me)?(?:\W+(?:one|something|it|that|this))?(?:\W+(?:please|pls|plz|for me|for \S+))*\W*$`, true),
];
export const OLD_DRAFT_RE = pyRe(String.raw`\b(?:draft|write)(?![\w'-])\s.*\b(?:why|remark)\b`, true);
const REMARKS_RE = pyRe(String.raw`\bremarks?\b`, true);

/** the words ASK AI+ for a remark; an instruction for draft_why, never words to put in a remark box. */
export function remarkRequest(msg: unknown): boolean {
  const t = truthy(msg) ? String(msg) : "";
  return ASK_REMARK_RE.test(t) || ASK_SHORT_RES.some((rx) => rx.test(t)) || OLD_DRAFT_RE.test(t);
}

/** belt and braces under remarkRequest for the writers that take typed words AS the remark. */
export function wordsAskNotRemark(text: unknown): boolean {
  const t = truthy(text) ? String(text) : "";
  return remarkRequest(t) || REMARKS_RE.test(t) || ASK_START_RE.test(t);
}

/** typed words -> an intent, in this order (the first that matches). `draft_why` is remarkRequest. */
export const RULES: readonly (readonly [string, (msg: string) => boolean])[] = [
  ["greet", ((rx) => (m: string) => rx.test(m))(pyRe(String.raw`^\s*(?:hi|hello|hey|good (?:morning|afternoon))\b`, true))],
  ["ready", ((rx) => (m: string) => rx.test(m))(pyRe(String.raw`\bconfirm\b.*\b(?:ready|found|all|them|these)\b|\bready (?:ones|to confirm)\b`, true))],
  ["draft_why", (m: string) => remarkRequest(m)],
  ["offplan", ((rx) => (m: string) => rx.test(m))(pyRe(String.raw`\boff[- ]?plan\b|\bwhat(?:'s| is) (?:behind|slipping|red|amber)\b|\bwatch\b`, true))],
  ["send", ((rx) => (m: string) => rx.test(m))(pyRe(String.raw`\bsend\b|\bsubmit\b|\bready to go\b`, true))],
  ["where", ((rx) => (m: string) => rx.test(m))(pyRe(String.raw`\bwhere did\b|\bcame from\b|\bcome from\b|\bsource of\b|\bwhat did you read\b|\bshow me what\b|\bthe lines\b`, true))],
  ["next", ((rx) => (m: string) => rx.test(m))(pyRe(String.raw`\bnext\b|\bstart\b|\bwhat needs (?:me|you)\b|\bneeds (?:me|you)\b|\bwhere (?:do|shall|should) (?:i|we) (?:start|begin)\b|\bbegin\b`, true))],
  ["what_read", ((rx) => (m: string) => rx.test(m))(pyRe(String.raw`\bwhat does ai\+? read\b|\bwhat do you read\b|\bwhich files\b`, true))],
];

/** The first rule whose pattern matches `msg`, or null (the loop match_text runs). */
export function ruleIntent(msg: string): string | null {
  for (const [intent, test] of RULES) if (test(msg)) return intent;
  return null;
}

/** A measured AP's set-up in a few words: "6 SKUs · stretch 8", "≤ 3 days · stretch 2"; "" for a completion plan (source_module:3076). `unitDisplay` is U.unit_display. */
export function apMeasureLine(a: Dict, unitDisplay: (u: string) => string | null): string {
  if (!apIsMeasured(a) || a.target_value === null || a.target_value === undefined) return "";
  let shown = truthy(a.target_unit) ? (unitDisplay(String(a.target_unit)) ?? "") : "";
  if (shown === "Number" || shown === "count") shown = "";
  const u = shown ? ` ${shown}` : "";
  const lo = (truthy(a.direction) ? a.direction : "higher") === "lower";
  let t = `${lo ? "≤ " : ""}${apFig(a.target_value)}${u}`;
  if (a.stretch_value !== null && a.stretch_value !== undefined) t += ` · stretch ${apFig(a.stretch_value)}${u}`;
  return t;
}

export { pyHead, pyLen, pyStrip, isDict, NWORD };
