#!/usr/bin/env python3.11
"""Source drift between two OneHR commits for the parity targets (ai-hr rewrite, P1 slice 3).

Read-only and non-blocking: it reads both commits' source with `git show` (never checkout), extracts the targets with
parity_extract (AST only), compares each target's normalised-AST hash, re-runs cases.json through BOTH extractions in
the sandbox, and writes fixtures/source-drift-<head>.json:

  functions    every target: unchanged / changed / missing at head, with both hashes
  caseChanges  cases whose result differs between base and head
  decisions    one row per changed or missing target: decision port | defer | reject, and a reason.
               Rows start empty; a person fills them. A re-run keeps the rows already filled.

It prints the changed-function list (to paste into `ai-hr parity change list.md`) and exits 0. With --check it exits 1
while a changed target has no decision; tests/test_drift.py and test/onehr-parity-drift.test.ts enforce the same rule.

Usage:
  drift.py --repo <OneHR checkout> --head <sha> [--base <sha>] [--check]
  drift.py --base-source <file> --base <label> --head-source <file> --head <label> --out <file>
"""
import argparse
import datetime
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import parity_extract  # noqa: E402
import parity_sandbox  # noqa: E402

DRIFT_VERSION = "1.0.0"
DECISIONS = ("port", "defer", "reject")


def _entries(src, sha, targets):
    """Entries by name, one target at a time, so a target missing or impure on one side is reported on its own
    without hiding the others. Returns (entries by name, problems by name)."""
    by, problems = {}, {}
    for name in targets["scorers"] + targets["helpers"] + targets["constants"]:
        try:
            by[name] = parity_extract.extract(src, sha, targets["file"], targets, only=[name])["entries"][0]
        except parity_extract.ExtractError as exc:
            problems[name] = str(exc)
    return by, problems


def _side(sha, src, targets):
    return {"onehrCommit": sha, "fileSha256": hashlib.sha256(src.get(targets["file"], b"")).hexdigest(),
            "files": {f: hashlib.sha256(b).hexdigest() for f, b in src.items()}}


def _ordered(by):
    return sorted(by.values(), key=lambda e: (e["kind"] != "constant", e["line"]))


def _run(ns, c):
    try:
        return parity_sandbox.call(ns, c["fn"], c["args"])
    except Exception as exc:  # a side that raises is a change, not a crash of the tool
        return "raised %s" % type(exc).__name__


def drift(base_src, base_sha, head_src, head_sha, cases, targets=None, previous=None):
    targets = targets or parity_extract.load_targets()
    # A source is {file: bytes} (targets in several files), or one file's bytes holding every target (a local file).
    base_src, head_src = (s if isinstance(s, dict) else {f: s for f in parity_extract.source_files(targets)}
                          for s in (base_src, head_src))
    base_by, base_problems = _entries(base_src, base_sha, targets)
    head_by, head_problems = _entries(head_src, head_sha, targets)

    functions = []
    for name in targets["scorers"] + targets["helpers"] + targets["constants"]:
        b, h = base_by.get(name), head_by.get(name)
        if b is None and h is None:
            status = "absent"
        elif b is None:
            status = "added"
        elif h is None:
            status = "missing"
        else:
            status = "unchanged" if h["astSha256"] == b["astSha256"] else "changed"
        any_ = h or b or {}
        functions.append({"name": name, "kind": any_.get("kind"), "role": any_.get("role"), "status": status,
                          "baseAstSha256": b["astSha256"] if b else None,
                          "headAstSha256": h["astSha256"] if h else None,
                          "headLine": h["line"] if h else None})

    # Case results: each case runs on both sides whenever its scorer extracts on both sides. A helper missing on one
    # side is a stub that raises, so a scorer that still needs it shows up as "raised", never as a silent pass.
    case_changes, skipped = [], []
    ns_base = parity_sandbox.load({"entries": _ordered(base_by)})
    ns_head = parity_sandbox.load({"entries": _ordered(head_by)})
    for c in cases:
        if c["fn"] not in base_by or c["fn"] not in head_by:
            skipped.append(c["id"])
            continue
        x, y = _run(ns_base, c), _run(ns_head, c)
        if x != y:
            case_changes.append({"id": c["id"], "fn": c["fn"], "base": x, "head": y})

    prev = (previous or {}).get("decisions", {})
    decisions = {f["name"]: prev.get(f["name"], {"decision": None, "reason": None})
                 for f in functions if f["status"] != "unchanged"}
    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    return {
        "provenance": {
            "driftVersion": DRIFT_VERSION, "extractorVersion": parity_extract.EXTRACTOR_VERSION,
            "base": _side(base_sha, base_src, targets), "head": _side(head_sha, head_src, targets),
            "extractedAtMYT": now.replace(microsecond=0).isoformat(),
        },
        "problems": {"base": base_problems, "head": head_problems},
        "functions": functions,
        "casesCompared": len(cases) - len(skipped),
        "casesSkipped": skipped,
        "caseChanges": case_changes,
        "decisions": decisions,
    }


def undecided(record):
    """Changed or missing targets without a valid decision and a reason. Empty means the record is complete."""
    out = []
    for f in record["functions"]:
        if f["status"] == "unchanged":
            continue
        d = record["decisions"].get(f["name"]) or {}
        if d.get("decision") not in DECISIONS or not (d.get("reason") or "").strip():
            out.append(f["name"])
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo")
    ap.add_argument("--base", help="base commit (default: the manifest's baseline)")
    ap.add_argument("--head", required=True)
    ap.add_argument("--base-source")
    ap.add_argument("--head-source")
    ap.add_argument("--out")
    ap.add_argument("--check", action="store_true", help="exit 1 while a changed target has no decision")
    args = ap.parse_args(argv)
    with open(os.path.join(HERE, "parity-manifest.json")) as fh:
        base_sha = args.base or json.load(fh)["provenance"]["onehrCommit"]
    targets = parity_extract.load_targets()
    if not args.repo and not (args.base_source and args.head_source):
        ap.error("--repo, or both --base-source and --head-source")
    if args.repo:
        base_src = parity_extract.read_sources(args.repo, base_sha, targets,
                                               {targets["file"]: args.base_source} if args.base_source else None)
        head_src = parity_extract.read_sources(args.repo, args.head, targets,
                                               {targets["file"]: args.head_source} if args.head_source else None)
    else:  # one local file per side, holding every target (tests, a hand-made source)
        base_src = parity_extract.read_source(source=args.base_source)
        head_src = parity_extract.read_source(source=args.head_source)
    with open(os.path.join(HERE, "cases.json")) as fh:
        cases = json.load(fh)["cases"]
    out = args.out or os.path.join(HERE, "fixtures", "source-drift-%s.json" % args.head)
    previous = None
    if os.path.exists(out):
        with open(out) as fh:
            previous = json.load(fh)
    record = drift(base_src, base_sha, head_src, args.head, cases, targets, previous)
    with open(out, "w") as fh:
        json.dump(record, fh, indent=1)
        fh.write("\n")
    changed = [f for f in record["functions"] if f["status"] != "unchanged"]
    print("drift %s -> %s: %d of %d targets changed; %d of %d cases compared, %d differ" % (
        base_sha, args.head, len(changed), len(record["functions"]), record["casesCompared"], len(cases),
        len(record["caseChanges"])))
    for f in changed:
        d = record["decisions"][f["name"]]
        print("  %-32s %-9s decision: %s" % (f["name"], f["status"], d.get("decision") or "NONE YET"))
    for side in ("base", "head"):
        for name, why in record["problems"][side].items():
            print("  %s: %s" % (side, why))
    if record["casesSkipped"]:
        print("  %d cases skipped: their scorer is missing on one side" % len(record["casesSkipped"]))
    print("record ->", out)
    if args.check and undecided(record):
        print("UNDECIDED:", ", ".join(undecided(record)))
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
