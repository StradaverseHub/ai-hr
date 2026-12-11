"""Mid-Year slice 11b: Ask OneHR's direct answers, part 1, run as OneHR's REAL code.

OneHR's `_ask_intent` (39328) at the baseline, with `_ASK_INTENTS` / `_ASK_GO_RE` (39056-39270), `_ask_twostep_open` (39279), the 11a
helpers it calls, `_row_get` (19065), `_parse_when` (18488) and the release-notice helpers (164672-164890), are exec'd in a sandbox. Every
database read and flag is a stub that reads the case's `w` block, so the cases drive every branch.

Keys of 11c are not ported: `PORTED_KEYS` lists the keys this oracle runs. A case flagged `"unported": true` expects the TS port's named
Error ("key not ported"); the oracle checks the flagged key is not in PORTED_KEYS. 11c extends PORTED_KEYS and drops the flags.

Run:
  python3 scripts/onehr-parity/slice_midyear_11b.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import json
import os
import re
import sys
import types
from datetime import datetime, timedelta

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402
import slice_midyear_11a as s11a  # noqa: E402

SHA = slice_a.SHA
CASES_PATH = os.path.join(HERE, "cases-midyear-11b.json")
FIXTURE_PATH = os.path.join(HERE, "fixtures", "midyear-11b-%s.json" % SHA)

PORTED_KEYS = ("subs", "own", "help", "missed", "notice", "textsize", "whatsnew", "theme", "twostep", "settings", "pending", "approve")

APP_DEFS = s11a.APP_DEFS + ("_ask_intent", "_ask_twostep_open", "_row_get", "_parse_when", "notice_times", "_notice_hm",
                            "notice_when_word")
APP_CONSTANTS = s11a.APP_CONSTANTS + ("_ASK_INTENTS", "_ASK_GO_RE", "NOTICE_KINDS", "NOTICE_KIND")


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "fileSha256": {"app.py": slice_a.sha256(app)}}


def _when(s):
    return datetime.strptime(s, "%Y-%m-%d %H:%M")


def namespace(src, c, mutate=None):
    """Exec the picked definitions with the case's hooks. `mutate` = (name, old, new): one textual change to one definition."""
    w = c.get("w") or {}
    csf_re = re.compile(w["csfRe"]) if w.get("csfRe") else None
    commit_msg = w.get("csfCommitMsg")
    csfk = types.SimpleNamespace(
        commit_answer=lambda db, u, m: w.get("csfCommit") if (not commit_msg or commit_msg in m) else None,
        ASK_CSF_RE=types.SimpleNamespace(search=lambda m: bool(csf_re and csf_re.search(m))),
        visible=lambda db, u: bool(w.get("csfVisible")),
        ask_answer=lambda db, u, m: w.get("csfAnswer"))
    csfsw = types.SimpleNamespace(ask_intent=lambda db, u, m: w.get("csfSwitch"))
    ns = {"re": re, "sqlite3": s11a._Sqlite, "url_for": s11a._url_for, "has_app_context": lambda: True,
          "s27_email_on": lambda: bool(w.get("mailOn")),
          "datetime": datetime, "timedelta": timedelta,
          "csf_on": lambda: bool(w.get("csfOn")), "lms_on": lambda: bool(w.get("lmsOn")),
          "gradeh_audiences": lambda: w.get("gradehAud"), "gradeh_held_say": lambda: w.get("gradehHeld"),
          "_mfa_security_shown": lambda db, u: bool(w.get("twostep")),
          "get_db": lambda: None, "current_user": lambda: None,
          "CSFK": csfk, "CSFSW": csfsw,
          "notice_next": lambda db: w.get("notice"), "_now_myt": lambda: _when(w["now"]),
          "release_rules": lambda: w.get("rules"),
          "_s27_flow_active": lambda db, cid: cid == w.get("flowCycle")}
    for name in src["order"]:
        seg = src["app"][name][1]
        if mutate and mutate[0] == name:
            if seg.count(mutate[1]) != 1:
                raise SystemExit("mutation target not unique in %s: %r" % (name, mutate[1]))
            seg = seg.replace(mutate[1], mutate[2])
        exec(compile(seg, "<%s>" % name, "exec"), ns)
    return ns


def derive(src, cases, mutate=None):
    out = {}
    for c in cases["cases"]:
        if c.get("unported"):
            if c["key"] in PORTED_KEYS:
                raise SystemExit("case %s is flagged unported but %s is ported" % (c["id"], c["key"]))
            out[c["id"]] = {"error": "Error"}   # the TS port's named Error for a key it does not answer yet
            continue
        ns = namespace(src, c, mutate)
        try:
            out[c["id"]] = ns["_ask_intent"](c["msg"], c["ctx"])
        except SystemExit:
            raise
        except Exception as e:  # the TS port throws a named Error for the same raise
            out[c["id"]] = {"error": type(e).__name__}
    return out


def provenance(src):
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"],
            "definitions": {"%s@%s" % (n, SHA): {"file": "app.py", "line": src["app"][n][0],
                                                 "sourceSha256": slice_a.sha256(src["app"][n][1])} for n in src["order"]}}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args(argv)
    src = load(args.repo)
    cases = json.load(open(CASES_PATH))
    res = derive(src, cases)
    doc = {"comment": "Generated by slice_midyear_11b.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in cases["cases"]]}
    if args.check:
        have = json.load(open(FIXTURE_PATH))
        if have.get("results") != doc["results"] or have.get("provenance") != doc["provenance"]:
            print("slice midyear 11b fixture differs from a fresh derive")
            return 1
        print("slice midyear 11b fixture matches (%d cases)" % len(doc["results"]))
        return 0
    os.makedirs(os.path.dirname(FIXTURE_PATH), exist_ok=True)
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    print("wrote %s (%d cases)" % (FIXTURE_PATH, len(doc["results"])))
    return 0


if __name__ == "__main__":
    sys.exit(main())
