"""Tests for P1 slice 3: drift.py and the decision guard over every committed source-drift record.

Run: python3.11 -m unittest discover -s scripts/onehr-parity/tests -v
"""
import copy
import glob
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout

HERE = os.path.dirname(os.path.abspath(__file__))
PKG = os.path.dirname(HERE)
sys.path.insert(0, PKG)

import drift  # noqa: E402
import parity_extract  # noqa: E402

with open(os.path.join(PKG, "parity-manifest.json")) as fh:
    MANIFEST = json.load(fh)
with open(os.path.join(PKG, "cases.json")) as fh:
    CASES = json.load(fh)["cases"]
RECORDS = sorted(glob.glob(os.path.join(PKG, "fixtures", "source-drift-*.json")))
BY = {e["name"]: e for e in MANIFEST["entries"]}


def load(path):
    with open(path) as fh:
        return json.load(fh)


def write(path, data):
    with open(path, "wb" if isinstance(data, bytes) else "w") as fh:
        if isinstance(data, bytes):
            fh.write(data)
        else:
            json.dump(data, fh)


def synthetic(replace=None, drop=(), comment=False):
    """A small source built from the manifest's own segments: no OneHR checkout and no real data needed."""
    parts = []
    for e in MANIFEST["entries"]:
        if e["name"] in drop:
            continue
        src = e["source"]
        if replace and e["name"] == replace[0]:
            assert src.count(replace[1]) == 1, "mutation target must occur exactly once"
            src = src.replace(replace[1], replace[2])
        parts.append(src)
        if comment:
            parts.append("# a comment that changes no logic")
    return ("\n\n".join(parts) + "\n").encode("utf-8")


BASE = synthetic()
CLAMP_OFF = ("pm_pct_mechanism_b_excellence", "return out if out > 0 else 0.0", "return out")


class DriftTest(unittest.TestCase):
    def test_identical_sources_have_no_drift(self):
        rec = drift.drift(BASE, "b", BASE, "h", CASES)
        self.assertTrue(all(f["status"] == "unchanged" for f in rec["functions"]))
        self.assertEqual(rec["caseChanges"], [])
        self.assertEqual(rec["casesCompared"], len(CASES))
        self.assertEqual(rec["decisions"], {})
        self.assertEqual(drift.undecided(rec), [])

    def test_comments_alone_are_not_drift(self):
        rec = drift.drift(BASE, "b", synthetic(comment=True), "h", CASES)
        self.assertEqual([f["name"] for f in rec["functions"] if f["status"] != "unchanged"], [])

    def test_a_logic_change_is_found_with_its_case_changes(self):
        rec = drift.drift(BASE, "b", synthetic(replace=CLAMP_OFF), "h", CASES)
        changed = [f["name"] for f in rec["functions"] if f["status"] == "changed"]
        self.assertEqual(changed, ["pm_pct_mechanism_b_excellence"])
        hit = {c["fn"] for c in rec["caseChanges"]}
        self.assertEqual(hit, {"pm_pct_mechanism_b_excellence"})
        self.assertEqual(drift.undecided(rec), ["pm_pct_mechanism_b_excellence"])

    def test_missing_and_added_targets(self):
        rec = drift.drift(BASE, "b", synthetic(drop=("talent_category",)), "h", CASES)
        st = {f["name"]: f["status"] for f in rec["functions"]}
        self.assertEqual(st["talent_category"], "missing")
        self.assertIn("talent_category", rec["problems"]["head"])
        n_talent = sum(1 for c in CASES if c["fn"] == "talent_category")
        self.assertEqual(len(rec["casesSkipped"]), n_talent)
        rec2 = drift.drift(synthetic(drop=("pm_apply_multiple",)), "b", BASE, "h", CASES)
        self.assertEqual({f["name"]: f["status"] for f in rec2["functions"]}["pm_apply_multiple"], "added")

    def test_a_helper_gone_shows_as_raised_not_as_a_pass(self):
        rec = drift.drift(BASE, "b", synthetic(drop=("pm_pct_b_transform",)), "h", CASES)
        raised = [c for c in rec["caseChanges"] if str(c["head"]).startswith("raised")]
        self.assertTrue(raised)

    def test_decision_rules(self):
        rec = drift.drift(BASE, "b", synthetic(replace=CLAMP_OFF), "h", CASES)
        name = "pm_pct_mechanism_b_excellence"
        for bad in ({"decision": "maybe", "reason": "x"}, {"decision": "port", "reason": "  "},
                    {"decision": None, "reason": "x"}):
            rec["decisions"][name] = bad
            self.assertEqual(drift.undecided(rec), [name], bad)
        rec["decisions"][name] = {"decision": "defer", "reason": "awaits Example Group's confirmation"}
        self.assertEqual(drift.undecided(rec), [])

    def test_a_rerun_keeps_filled_decisions(self):
        first = drift.drift(BASE, "b", synthetic(replace=CLAMP_OFF), "h", CASES)
        first["decisions"]["pm_pct_mechanism_b_excellence"] = {"decision": "reject", "reason": "r"}
        again = drift.drift(BASE, "b", synthetic(replace=CLAMP_OFF), "h", CASES, previous=first)
        self.assertEqual(again["decisions"]["pm_pct_mechanism_b_excellence"], {"decision": "reject", "reason": "r"})

    def test_cli_check_exits_1_until_decided(self):
        with tempfile.TemporaryDirectory() as tmp:
            base, head, out = (os.path.join(tmp, n) for n in ("base.py", "head.py", "rec.json"))
            write(base, BASE)
            write(head, synthetic(replace=CLAMP_OFF))
            argv = ["--base-source", base, "--base", "b", "--head-source", head, "--head", "h", "--out", out]
            with redirect_stdout(io.StringIO()):
                self.assertEqual(drift.main(argv), 0)  # non-blocking by default
                self.assertEqual(drift.main(argv + ["--check"]), 1)
            rec = load(out)
            rec["decisions"]["pm_pct_mechanism_b_excellence"] = {"decision": "port", "reason": "r"}
            write(out, rec)
            with redirect_stdout(io.StringIO()):
                self.assertEqual(drift.main(argv + ["--check"]), 0)


class CommittedRecordsGuardTest(unittest.TestCase):
    """The guard: every committed drift record is complete. Falsified below with a blanked decision."""

    def check(self, rec):
        problems = list(drift.undecided(rec))
        changed = {f["name"] for f in rec["functions"] if f["status"] != "unchanged"}
        extra = set(rec["decisions"]) - changed
        problems += ["decision for unchanged %s" % n for n in sorted(extra)]
        names = sorted(f["name"] for f in rec["functions"])
        t = parity_extract.load_targets()
        if names != sorted(t["scorers"] + t["helpers"] + t["constants"]):
            problems.append("record does not cover the targets")
        return problems

    def test_records_exist(self):
        self.assertGreaterEqual(len(RECORDS), 2)

    def test_every_record_is_decided(self):
        for path in RECORDS:
            with self.subTest(record=os.path.basename(path)):
                self.assertEqual(self.check(load(path)), [])

    def test_the_latest_record_starts_at_the_manifest_baseline(self):
        base = MANIFEST["provenance"]["onehrCommit"]
        heads = [load(p) for p in RECORDS]
        self.assertTrue(any(r["provenance"]["base"]["onehrCommit"] == base for r in heads))
        rebase = [r for r in heads if r["provenance"]["head"]["onehrCommit"] == base]
        self.assertEqual(len(rebase), 1, "the re-baseline to the manifest commit is recorded once")
        self.assertEqual(rebase[0]["provenance"]["head"]["fileSha256"], MANIFEST["provenance"]["fileSha256"])
        for f in rebase[0]["functions"]:
            self.assertEqual(f["headAstSha256"], BY[f["name"]]["astSha256"], f["name"])

    def test_guard_is_falsified_by_a_blank_decision(self):
        decided = [r for r in map(load, RECORDS) if r["decisions"]]
        self.assertTrue(decided, "need a record with decisions to falsify")
        rec = copy.deepcopy(decided[0])
        name = next(iter(rec["decisions"]))
        rec["decisions"][name] = {"decision": None, "reason": None}
        self.assertIn(name, self.check(rec))
        rec = copy.deepcopy(decided[0])
        rec["decisions"]["talent_category"] = {"decision": "port", "reason": "r"}
        self.assertTrue(self.check(rec))


if __name__ == "__main__":
    unittest.main()
