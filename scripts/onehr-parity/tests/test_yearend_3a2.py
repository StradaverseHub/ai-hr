"""Year-End slice 3a-ii: the Talent Box limits ENFORCEMENT (ratio status, moves, check, lock and move refusals) re-derive exactly from OneHR's own code, and every guard is falsified by a mutant.

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_3a2.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_3a2  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", yearend_3a2.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(yearend_3a2.CASES_PATH))["cases"]
FIXTURE = json.load(open(yearend_3a2.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}


def many(name, old, new, *guards):
    return tuple((name, old, new, g) for g in guards)


UF, FOL, LAB, CK, RT, RS_, MV = "tb_unit_fn", "_tb_follow_key", "tb_unit_label", "_tb_unit_curve_key", "_tb_ratio_target", "tb_ratio_status", "_tb_ratio_moves"
RU, RW, RR, RC, OW, SF, RE = "_tb_ratio_unit", "tb_ratio_moves_words", "tb_ratio_reason", "tb_ratio_check", "tb_offline_ratio_words", "tb_status_full", "_tb_ratio_entry"
LL, BL, AX, MR = "tb_limit_lock_refusal", "tb_ratio_bg_lock_refusal", "_tb_full_axis_refusal", "tb_ratio_move_refusal"
_T = 'tier not in TB_RATIO_LOCK_TIERS or tier in TB_LIMIT_EXEMPT_TIERS'

# Mutants that change no case: each is a duplicate of a check made elsewhere on the same path (the tier test is
# repeated in tb_ratio_check, tb_limit_lock_refusal and tb_ratio_move_refusal) or a branch no stub world reaches
# (an unbanded row never survives talent_category). They are listed here, not hidden, and are not counted as killed.
EQUIVALENT = (
    ("tb_unit_fn", "unit-blank"), ("_tb_unit_curve_key", "curve-key-fn"),
    ("tb_ratio_check", "lock-exempt"), ("tb_ratio_check", "lock-tier"), ("tb_ratio_check", "lock-banded"),
    ("tb_ratio_check", "lock-default"), ("tb_ratio_check", "pass-lift"),
    ("tb_offline_ratio_words", "off-none"), ("tb_offline_ratio_words", "off-fits"),
    ("tb_limit_lock_refusal", "lock-exempt"), ("tb_limit_lock_refusal", "lock-tier"),
    ("tb_limit_lock_refusal", "units-no-period"),
    ("tb_ratio_move_refusal", "move-tier"), ("tb_ratio_move_refusal", "axis-unbanded"),
    ("tb_ratio_move_refusal", "axis-row"),
)

MUTANTS = (
    (UF, 'if tier == "group":', 'if tier == "xgroup":', "unit-group"),
    (UF, 'if tier == "bgceo":', 'if tier == "xbgceo":', "unit-lead"),
    (UF, 'if co not in memo:', 'if True:', "unit-memo"),
    (UF, 'r["user"]["company"] or ""\n            if', 'r["user"]["company"]\n            if', "unit-blank"),
    (FOL, 'if not company:\n        return ""', 'if False:\n        return ""', "follow"),
    (FOL, 'return j["lead"] if j else company', 'return company', "follow"),
    (LAB, 'if tier == "group":', 'if tier == "xgroup":', "label"),
    (CK, 'if tier == "group":', 'if tier == "xgroup":', "curve-key-fn"),
    (CK, 'if tier == "bgceo" and unit:', 'if tier == "xbgceo" and unit:', "join-unit"),
    (CK, 'ctx.get("cycle_id") or pid', 'pid', "join-cycle"),
    (CK, '"join": j,', '"join": None,', "join-curve"),
    (RT, 'ROUND_HALF_UP', 'ROUND_DOWN', "tg-half-up"),
    (RS_, 'tg = max(tg, 1)', 'tg = tg', "st-floor"),
    (RS_, 'headcount >= TB_R1_FIT_SMALL', 'headcount > TB_R1_FIT_SMALL', "st-floor"),
    (RS_, 'not small and cat in', 'cat in', "st-floor"),
    (RS_, '0 if small else max(0, tg - allow)', 'max(0, tg - allow)', "st-small"),
    (RS_, 'n == hi - 1', 'n == hi - 2', "st-word"),
    (RS_, 'elif n == hi:', 'elif n == hi + 9:', "st-word"),
    (RS_, 'n == lo and lo > 0', 'n == lo', "st-word"),
    (RS_, '"fits": not (need or over)', '"fits": not need', "st-fits"),
    (RS_, '"fits": not (need or over)', '"fits": not over', "st-needover"),
    (RS_, '"full": n >= hi', '"full": n > hi', "st-fits"),
    (MV, 'abs(order.index(o) - order.index(c)), order.index(o)', 'order.index(o)', "moves-near"),
    (MV, 'k = min(need[c], over[o])', 'k = need[c]', "moves-pass1"),
    (MV, 'room = cnt.get(o, 0) - (sts[o]["min"] if o in sts else 0)', 'room = cnt.get(o, 0)', "moves-pass2"),
    (MV, 'room = (sts[o]["max"] - cnt.get(o, 0)) if o in sts else over[c]', 'room = over[c]', "moves-pass3"),
    (MV, 'hit[0] += k', 'hit[0] += 0', "moves-merge"),
    (RU, 'small = headcount < TB_R1_FIT_SMALL', 'small = False', "lock-small"),
    (RU, 'not lim["ticks"][k] or', 'False or', "lock-ticks"),
    (RU, 'if not lim["ticks"][k] or (small and cat not in ("Star", "Super Star")):', 'if not lim["ticks"][k]:', "lock-small"),
    (RW, '"Move %d from %s to %s."', '"Move %d from %s into %s."', "moves-words"),
    (RR, 'if not bad:\n        return ""', 'if False:\n        return ""', "reason"),
    (RR, '", ".join(offs[:-1]) + " and " + offs[-1]', '", ".join(offs)', "reason"),
    (RR, 'how[:1].upper() + how[1:]', 'how', "reason"),
    (RE, '"small": headcount < TB_R1_FIT_SMALL', '"small": False', "entry-small"),
    (RE, 'if lim.get("rules") else ""', 'if False else ""', "entry-allow"),
    (RE, 'PM_CURVE_LABELS[key][0]', 'PM_CURVE_LABELS[key][1]', "entry-curve"),
    (RC, _T, 'tier not in TB_RATIO_LOCK_TIERS', "lock-exempt"),
    (RC, _T, 'tier in TB_LIMIT_EXEMPT_TIERS', "lock-tier"),
    (RC, 'if not sc["master"]:', 'if False:', "lock-master"),
    (RC, 'if not lim["on"]:', 'if False:', "lock-scope"),
    (RC, 'if r["perf_band"] and r["pot_band"]:', 'if r["perf_band"] or r["pot_band"]:', "lock-banded"),
    (RC, 'scopes if scopes is not None else _tb_ratio_scopes(db)', '_tb_ratio_scopes(db)', "lock-default"),
    (RC, 'if _ow:', 'if False:', "offline"),
    (RC, 'out[unit]["curve_pass"] = bool(not out[unit]["fits"] and', 'out[unit]["curve_pass"] = bool(', "pass-lift"),
    (OW, 'if not off:\n        return ""', 'if False:\n        return ""', "off-none"),
    (OW, 'if st["fits"] or not n_off or not st.get("over"):', 'if not n_off or not st.get("over"):', "off-fits"),
    (OW, 'n_off > st["max"]', 'n_off >= st["max"]', "off-alone"),
    (OW, '" and ".join(alone)', '", ".join(alone)', "off-two"),
    (OW, '"%d in %s rated offline by Group People: they stay"', '"%d in %s rated offline"', "off-bit"),
    (SF, 'or headcount <= 0', '', "full-hc"),
    (SF, 'not lim or not lim.get("on")', 'not lim', "full-lim"),
    (SF, 'st["n"] < st["max"]', 'st["n"] <= st["max"]', "full"),
    (SF, 'if not st or', 'if', "full-cat"),
    (LL, _T, 'tier not in TB_RATIO_LOCK_TIERS', "lock-exempt"),
    (LL, _T, 'tier in TB_LIMIT_EXEMPT_TIERS', "lock-tier"),
    (LL, 'if units is None:', 'if True:', "units-arg"),
    (LL, 'if ctx.get("period") else set()', 'if True else set()', "units-no-period"),
    (LL, 'if u_ not in done', 'if True', "units-locked"),
    (LL, 'if st.get(u_) and not st[u_]["fits"]:', 'if not st[u_]["fits"]:', "lock-empty"),
    (LL, 'if lifted is not None:', 'if True:', "bg-lifted"),
    (LL, 'if _ps:', 'if False:', "pass-lift"),
    (LL, 'len(bad) == 2', 'len(bad) == 3', "more-units"),
    (LL, 'len(bad) - 1', 'len(bad)', "more-units"),
    (LL, 'e = bad[0]', 'e = bad[-1]', "lock-hi"),
    (LL, 'e["guide"] or "Move people until each status fits."', '"Move people until each status fits."', "words"),
    (LL, '(target %d ±%d)" % (s["cat"], s["n"], s["target"], s["allow"])', '(target %d ±%d)" % (s["cat"], s["n"], s["target"], 0)', "lock-lo"),
    (BL, 'if "bgceo" not in TB_RATIO_LOCK_TIERS or not _tb_ratio_scopes(db)["master"]:', 'if "bgceo" not in TB_RATIO_LOCK_TIERS:', "bg-master"),
    (BL, 'admin_view=True', 'admin_view=False', "bg-abort"),
    (BL, 'except HTTPException:', 'except KeyError:', "bg-abort"),
    (AX, 'is_super(u) or', '', "axis-super"),
    (AX, 'not subject_id or', '', "axis-subject"),
    (AX, 'not (perf or pot)', 'False', "axis-band"),
    (AX, 'except HTTPException:', 'except KeyError:', "axis-abort"),
    (MR, _T, 'tier not in TB_RATIO_LOCK_TIERS', "move-tier"),
    (MR, 'if row is None:', 'if False:', "move-rows"),
    (MR, 'new_perf or row["perf_band"]', 'row["perf_band"]', "axis-band"),
    (MR, 'not cat or (cat == row["category"] and row["perf_band"] and row["pot_band"])', 'not cat', "axis-same"),
    (MR, 'row["category"] and row["perf_band"] and row["pot_band"]', 'row["category"]', "axis-unbanded"),
    (MR, 'if not sc["master"]:', 'if False:', "axis-master"),
    (MR, 'if unit_of(r) == unit and r["perf_band"] and r["pot_band"]]', 'if unit_of(r) == unit]', "axis-row"),
    (MR, 'return tb_status_full_words(full) if full else ""', 'return ""', "axis-full"),
)
MUTANTS = tuple(m for m in MUTANTS if (m[0], m[3]) not in EQUIVALENT)


PY_UNMUTATED = {"unit-company", "full-small", "curve-key", "axis-headcount", "lock-nocompany", "full-ticked", "full-curve", "axis-scope",
                "axis-curve", "axis-small", "st-round", "join-memo", "axis-join", "lock-fit", "moves-none", "unit-cycle", "lock-counted",
                "bg-lock", "lock-round", "lock-floor"}


class Yearend3a2(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.src = yearend_3a2.load(REPO)

    def test_fixture_rederives_exactly(self):
        got = yearend_3a2.derive(self.src, CASES)
        self.assertEqual(got, EXPECTED)
        self.assertEqual(yearend_3a2.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        self.assertEqual([c["id"] for c in CASES if not c.get("guards")], [])

    def test_every_guard_is_falsified(self):
        tagged = {}
        for c in CASES:
            for g in c["guards"]:
                tagged.setdefault(g, set()).add(c["id"])
        caught = set()
        bad = []
        for name, old, new, guard in MUTANTS:
            if guard not in tagged:
                tagged[guard] = set()
            self.assertEqual(self.src["app"][name][1].count(old), 1, "%s: %r must match once" % (name, old))
            got = yearend_3a2.derive(self.src, CASES, (name, old, new))
            changed = {i for i in got if got[i] != EXPECTED[i]}
            if changed:
                caught.add(guard)
            else:
                bad.append("%s %r !~ %s (changed nothing)" % (name, old[:50], guard))
        self.assertEqual(bad, [])
        # PY_UNMUTATED: guards with no Python mutant here; the vitest (test/onehr-yearend-3a2.test.ts) falsifies each with a TS mutant.
        self.assertEqual(set(tagged) - caught - {g for _, g in EQUIVALENT} - PY_UNMUTATED, set(), "guards with no mutant")


if __name__ == "__main__":
    unittest.main()
