#!/usr/bin/env python3.11
"""Re-derive the scorer fixtures from the parity manifest (ai-hr rewrite, P1 slice 1).

Reads parity-manifest.json (the extracted source) and cases.json (inputs only), runs every case through the extracted
function inside the sandbox's outside-world guard, and writes fixtures/scorers-<sha>.json with the manifest's
provenance. Expected values come only from this run; never edit them by hand.

It also re-runs the 156 a644fd6 golden scoring cases (test/fixtures/onehr/source-golden.json) at the new baseline and
records which still hold, as the regression subset.

Usage: derive.py [--manifest parity-manifest.json] [--out fixtures/scorers-<sha>.json]
"""
import argparse
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import parity_sandbox  # noqa: E402

REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
GOLDEN_A644 = os.path.join(REPO, "test", "fixtures", "onehr", "source-golden.json")


def load_json(path):
    with open(path) as fh:
        return json.load(fh)


def run_cases(ns, cases):
    out = []
    for c in cases:
        out.append({"id": c["id"], "fn": c["fn"], "expected": parity_sandbox.call(ns, c["fn"], c["args"])})
    return out


def golden_args(case):
    s = case["scoring"]
    if s["mechanism"] == "A":
        return "pm_rating_mechanism_a", [case["actual"], s["method"]] + list(s["rates"])
    if s["variant"] == "base":
        return "pm_pct_mechanism_b_base", [case["actual"], s["method"], s["threshold"], s["target"], s["multiple"]]
    return "pm_pct_mechanism_b_excellence", [case["actual"], s["method"], s["threshold"], s["target"],
                                             s["excellence"]]


def regression(ns):
    """The a644fd6 golden cases, re-run at this baseline. Their inputs and expected values are a644fd6's own."""
    if not os.path.exists(GOLDEN_A644):
        return None
    golden = load_json(GOLDEN_A644)
    rows, same = [], 0
    for i, case in enumerate(golden["scoring"]):
        fn, args = golden_args(case)
        got = parity_sandbox.call(ns, fn, args)
        ok = got == case["expected"]
        same += ok
        if not ok:
            rows.append({"index": i, "fn": fn, "args": args, "a644fd6": case["expected"], "now": got})
    for i, case in enumerate(golden["talent"]):
        got = parity_sandbox.call(ns, "talent_category", [case["performance"], case["potential"]])
        ok = got == case["expected"]
        same += ok
        if not ok:
            rows.append({"index": "talent-%d" % i, "fn": "talent_category", "a644fd6": case["expected"], "now": got})
    return {"source": "test/fixtures/onehr/source-golden.json (a644fd6)",
            "cases": len(golden["scoring"]) + len(golden["talent"]), "unchanged": same, "changed": rows}


def derive(manifest, cases_doc):
    ns = parity_sandbox.load(manifest)
    results = run_cases(ns, cases_doc["cases"])
    by_fn = {}
    for r in results:
        by_fn[r["fn"]] = by_fn.get(r["fn"], 0) + 1
    prov = dict(manifest["provenance"])
    prov["functions"] = {e["name"]: e["astSha256"] for e in manifest["entries"]}
    prov["casesFile"] = "scripts/onehr-parity/cases.json"
    return {"provenance": prov, "caseCounts": by_fn, "results": results, "regressionA644fd6": regression(ns)}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--manifest", default=os.path.join(HERE, "parity-manifest.json"))
    ap.add_argument("--cases", default=os.path.join(HERE, "cases.json"))
    ap.add_argument("--out")
    args = ap.parse_args(argv)
    manifest = load_json(args.manifest)
    fixture = derive(manifest, load_json(args.cases))
    out = args.out or os.path.join(HERE, "fixtures", "scorers-%s.json" % manifest["provenance"]["onehrCommit"])
    with open(out, "w") as fh:
        json.dump(fixture, fh, indent=1)
        fh.write("\n")
    print("case counts:", fixture["caseCounts"])
    reg = fixture["regressionA644fd6"]
    if reg:
        print("a644fd6 regression: %d of %d unchanged, %d changed" % (reg["unchanged"], reg["cases"],
                                                                    len(reg["changed"])))
    print("fixture ->", out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
