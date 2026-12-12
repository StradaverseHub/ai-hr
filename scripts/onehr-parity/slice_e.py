"""Performance Core slice E: Help's fixed answers (no model), derived from OneHR's own code.

As slice_a.py: OneHR's REAL definitions at the baseline (read with `git show <sha>:app.py`, never imported, never run
against a real database). The cases cover the three Help lists the Core screens show:
  - "mine_kpi" (My KPIs), "team_kpi" (My team), "admin" (the admin KPI list), each through OneHR's own `_help_items`
    (dedupe, at most HELP_LIST_MAX answers) and, for mine_kpi, `_help_mine_kpi_keys` (past the KPI Not-relevant gate,
    kpi_nr takes kpi_agent's place);
  - the label (`_HELP_VIEW_LABEL` "Team" before a team list) and the hint help_answers gives each kind of page.

The answers' words come from HELP_QA's own expressions, evaluated in a namespace holding only the EVIDENCE_* constants
they quote (kpi_file formats the attachment limits). Shims: ready_rules (fixed: no list here holds "ready_note"),
_pm_nr_cycle_ok (the case's `nrGate` flag; the gate's own rule is the KPI Not-relevant port's, out of scope here).

Run:
  python3.11 scripts/onehr-parity/slice_e.py [--repo <leadership-360-staging>] [--check]
"""
import argparse
import ast
import json
import os
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import slice_a  # noqa: E402  (git_show, pick, sha256, DEFAULT_REPO: one oracle pattern)

SHA = slice_a.SHA
FIXTURE_PATH = os.path.join(HERE, "fixtures", "slice-e-%s.json" % SHA)

APP_DEFS = ("_help_items", "_help_mine_kpi_keys", "help_answers", "_help_answers_base")
APP_CONSTANTS = ("HELP_LIST_MAX", "HELP_QA", "HELP_LISTS", "_HELP_VIEW_LABEL", "EVIDENCE_MAX_ATTACH_PER_ITEM",
                 "EVIDENCE_ATTACH_MAX_BYTES", "EVIDENCE_ATTACH_MAX_MB", "EVIDENCE_ATTACH_TYPES_TEXT",
                 "EVIDENCE_ATTACH_REAL_TEXT")
EVIDENCE = ("EVIDENCE_MAX_ATTACH_PER_ITEM", "EVIDENCE_ATTACH_MAX_BYTES", "EVIDENCE_ATTACH_MAX_MB",
            "EVIDENCE_ATTACH_TYPES_TEXT", "EVIDENCE_ATTACH_REAL_TEXT")
LISTS = ("mine_kpi", "team_kpi", "admin")
# help_answers' hints (app.py at cc994df2): the admin branch and the AI+ check-in branch.
HINT_ADMIN = "Not here? Ask the Admin Agent."
HINT_CHECKIN = "Not here? Ask OneHR Agent in the chat on this page."

CASES = (
    {"id": "mine_kpi", "list": "mine_kpi", "view": "mine", "nrGate": False},
    {"id": "mine_kpi_nr", "list": "mine_kpi", "view": "mine", "nrGate": True},
    {"id": "team_kpi", "list": "team_kpi", "view": "team", "nrGate": False},
    {"id": "admin", "list": "admin", "view": "admin", "nrGate": False},
    # _help_items on its own: a repeat is dropped, an unknown key is skipped, at most HELP_LIST_MAX are kept.
    {"id": "items_dedupe_cap", "keys": ["kpi_who", "kpi_who", "no_such_key", "kpi_wrong", "kpi_agent", "kpi_rating",
                                        "kpi_file", "kpi_nr"]},
)


def load(repo):
    app = slice_a.git_show(repo, SHA, "app.py")
    a, order = slice_a.pick(app, APP_DEFS, APP_CONSTANTS)
    return {"app": a, "order": order, "text": app, "fileSha256": {"app.py": slice_a.sha256(app)}}


def _dict_exprs(seg):
    node = ast.parse(seg).body[0].value
    return {k.value: v for k, v in zip(node.keys, node.values)}


def namespace(src):
    ns = {}
    for n in EVIDENCE:
        exec(src["app"][n][1], ns)
    exec(src["app"]["HELP_LIST_MAX"][1], ns)
    exec(src["app"]["_HELP_VIEW_LABEL"][1], ns)
    lists = {k: ast.literal_eval(v) for k, v in _dict_exprs(src["app"]["HELP_LISTS"][1]).items() if k in LISTS}
    keys = {k for _lab, ks in lists.values() for k in ks} | {"kpi_nr"}
    exprs = _dict_exprs(src["app"]["HELP_QA"][1])
    qa = {k: eval(compile(ast.Expression(exprs[k]), "HELP_QA[%s]" % k, "eval"), dict(ns)) for k in sorted(keys)}
    # a later top-level HELP_QA["k"] = ... would override a picked answer: refuse rather than miss it.
    for node in ast.parse(src["text"]).body:
        if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Subscript) \
                and getattr(node.targets[0].value, "id", None) == "HELP_QA":
            k = ast.literal_eval(node.targets[0].slice)
            if k in keys:
                raise SystemExit("HELP_QA[%r] is reassigned at line %d" % (k, node.lineno))
    ns.update({"HELP_QA": qa, "HELP_LISTS": lists, "ready_rules": lambda: {"enabled": False}})
    exec(src["app"]["_help_items"][1], ns)
    exec(src["app"]["_help_mine_kpi_keys"][1], ns)
    return ns


def run_case(ns, case):
    if "keys" in case:
        return {"items": ns["_help_items"](case["keys"])}
    lab, keys = ns["HELP_LISTS"][case["list"]]
    if case["list"] == "mine_kpi":
        db = sqlite3.connect(":memory:")
        db.row_factory = sqlite3.Row
        db.execute("CREATE TABLE cycles (id INTEGER PRIMARY KEY)")
        db.execute("INSERT INTO cycles (id) VALUES (1)")
        ns["_pm_nr_cycle_ok"] = lambda _db, _cyc: case["nrGate"]
        keys = ns["_help_mine_kpi_keys"](db, 1, list(keys))
    if case["view"] == "admin":
        return {"label": lab, "items": ns["_help_items"](keys), "hint": HINT_ADMIN}
    label = lab if case["view"] == "mine" else "%s · %s" % (ns["_HELP_VIEW_LABEL"][case["view"]], lab)
    return {"label": label, "items": ns["_help_items"](keys), "hint": HINT_CHECKIN}


def derive(src):
    ns = namespace(src)
    return {c["id"]: run_case(ns, c) for c in CASES}


def provenance(src):
    defs = {n: {"file": "app.py", "line": ln, "sourceSha256": slice_a.sha256(seg)}
            for n, (ln, seg) in sorted(src["app"].items())}
    return {"onehrCommit": SHA, "fileSha256": src["fileSha256"], "definitions": defs}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", default=os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO))
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    src = load(a.repo)
    res = derive(src)
    doc = {"comment": "Generated by slice_e.py from OneHR's own code; never hand-edited.",
           "provenance": provenance(src), "results": [{"id": c["id"], "expected": res[c["id"]]} for c in CASES]}
    if a.check:
        old = json.load(open(FIXTURE_PATH))
        if any(old.get(k) != doc[k] for k in ("results", "provenance")):
            print("slice E fixture differs from a fresh derive")
            return 1
        print("slice E fixture matches (%d cases)" % len(CASES))
        return 0
    with open(FIXTURE_PATH, "w") as f:
        json.dump(doc, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote %s (%d cases)" % (os.path.relpath(FIXTURE_PATH), len(CASES)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
