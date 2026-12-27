"""Year-End slice 2c-3: the calibration resolver (group, BU calibration group) and the Group Chief lock-people route gates
re-derive exactly from OneHR's own code, and every guard is falsified.

Run: python3 -m unittest scripts/onehr-parity/tests/test_yearend_2c3.py -v
Needs the OneHR checkout (ONEHR_REPO, default the sibling leadership-360-staging); skipped when it is absent.
"""
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

import yearend_2c3  # noqa: E402

REPO = os.environ.get("ONEHR_REPO", yearend_2c3.slice_a.DEFAULT_REPO)
HAVE = os.path.exists(os.path.join(REPO, ".git"))
CASES = json.load(open(yearend_2c3.CASES_PATH))["cases"]
FIXTURE = json.load(open(yearend_2c3.FIXTURE_PATH))
EXPECTED = {r["id"]: r["expected"] for r in FIXTURE["results"]}

R = "_pm_calib_resolve"
RT = "pm_calibration_group_lock_people"
CP = "_leader_classic_post"
RK = "_leader_req_kind"
SK = "_pm_calib_scope_key"
LP = "group_lock_people"
LTA = "leader_tier_ability"


# Equivalent mutants: the guard is shadowed in OneHR itself, so the edit must change NOTHING (proved in the test). The `request.method
# == "POST"` test before `_leader_classic_post()` never decides: on a GET `_leader_req_kind()` answers "view", already checked.
EQUIVALENT = (("_pm_calib_resolve", 'request.method == "POST" and _leader_classic_post()', "_leader_classic_post()", ("rs-post-only", "rb-post-only")),)


def many(name, old, new, *guards):
    return tuple((name, old, new, g) for g in guards)


_VIEW = 'if not leader_can(u, leader_tier_ability(tier, "view", kw), db) or ('
_POSTK = 'and not leader_can(u, leader_tier_ability(tier, _leader_req_kind(), kw), db)):'
_SESS = "WHERE cycle_id=? AND tier=? AND scope_key=?"
_WIN = 'window_closed_tier(db, "group", "both", scope=[str(group_id)])'
_DEPT = '(p["department"] or "").strip() == dept.strip()'

# (definition, old text, new text, guard): each removes or weakens one rule; a case tagged with the guard must change.
MUTANTS = (
    *many(R, "if not period:\n        abort(404)", "if False:\n        abort(404)", "rs-period", "rb-period", "rt-period"),
    *many(R, _VIEW, "if False or (", "rs-view", "rb-view", "rt-view-gate"),
    *many(R, _VIEW, "if True or (", "rs-view-ok"),
    *many(R, 'leader_tier_ability(tier, "view", kw)', 'leader_tier_ability(tier, "move", kw)', "rs-view-key"),
    *many(R, 'leader_tier_ability(tier, "view", kw)', 'leader_tier_ability(tier, "view")', "rb-view-scope"),
    *many("leader_can", 'or _row_get(u, "role") == "admin":', "or False:", "rs-leader-admin", "rb-leader-admin"),
    *many(R, _POSTK, "and False):", "rs-post-kind", "rb-post-kind", "rt-lock-gate"),
    *many(R, _VIEW, 'if (request.method == "GET" and not leader_can(u, leader_tier_ability(tier, "view", kw), db)) or (',
          "rs-post-view"),
    *many(R, 'request.method == "POST" and _leader_classic_post()', 'request.method == "POST"', "rs-classic-prefix"),
    *many(CP, '("pm_calibration_", "calibration_", "talent_box_")', '("",)', "rs-classic-prefix"),
    *many(CP, '("pm_calibration_", "calibration_", "talent_box_")', '("pm_calibration_", "talent_box_")', "rs-classic-prefix"),
    *many(CP, '("pm_calibration_", "calibration_", "talent_box_")', '("pm_calibration_", "calibration_")', "rs-classic-prefix"),
    *many(CP, 'and "chat" not in ep', "and True", "rs-chat-skip", "rb-chat-skip"),
    # a GET never asks _leader_req_kind (the resolver calls it for a POST only): its "view" branch is dead in OneHR, ported as-is.
    *many(RK, 'or ep.endswith("_lock_people")', "or False", "rs-kind-lock-people", "rt-lock-kind"),
    *many(RK, 'if ep.endswith("_lock") or', "if False or", "rs-kind-lock"),
    *many(RK, 'return "lock"\n    return "move"', 'return "lock"\n    return "lock"', "rs-kind-move"),
    *many(RK, 'return "lock"\n    return "move"', 'return "move"\n    return "move"', "rs-kind-lock-key"),
    *many(LTA, '"%s.%s" % (role, kind)', '"%s.%s" % (role, "move")', "rs-kind-move-key"),
    # the group branch
    *many(R, "if not group:\n            abort(404)", "if False:\n            abort(404)", "rs-group-404", "rt-404"),
    *many(R, 'if not (u["id"] == group["calibrator_id"] or is_super(u)):', "if False:", "rs-group-403", "rt-403"),
    *many(R, 'u["id"] == group["calibrator_id"] or is_super(u)', 'u["id"] == group["calibrator_id"]', "rs-group-super", "rt-super"),
    *many(R, 'params = [kw["group_id"]]', "params = [0]", "rs-where"),
    *many(R, 'label = group["name"]', 'label = ""', "rs-label"),
    # the BU calibration group branch
    *many(R, 'if not grp or (grp["business_group"], grp["company"]) != (bg, company):\n            abort(404)',
          'if not grp:\n            abort(403)\n        if (grp["business_group"], grp["company"]) != (bg, company):\n            abort(404)', "rb-404"),
    *many(R, 'grp["company"]) != (bg, company)', 'grp["company"]) != (bg, grp["company"])', "rb-unit"),
    *many(R, '(grp["business_group"], grp["company"]) != (bg, company)',
          '(grp["business_group"], grp["company"]) != (grp["business_group"], company)', "rb-bg-match"),
    *many(R, 'if not (u["id"] == grp["calibrator_id"] or is_super(u)):', "if False:", "rb-403"),
    *many(R, 'u["id"] == grp["calibrator_id"] or is_super(u)', 'u["id"] == grp["calibrator_id"]', "rb-super"),
    *many(R, 'label = bu_group_label(bg, grp)', 'label = ""', "rb-label"),
    *many(R, 'params = [bg, grp["id"]]', 'params = ["", grp["id"]]', "rb-where-bg"),
    *many(R, 'params = [bg, grp["id"]]', 'params = [bg, 0]', "rb-where-group"),
    *many(R, 'out["grp"] = bu_group(db, kw["grp"]) if kw.get("grp") else None', 'out["grp"] = None', "rb-grp"),
    *many(R, '[] if kw.get("grp") else bu_unit_others', '[1] if kw.get("grp") else bu_unit_others', "rb-others"),
    *many(R, 'else population[0]["business_group"])', 'else "")', "rs-bg", "rb-bg"),
    # the shared tail
    *many(R, "AND role!='admin' AND ", "AND ", "rs-admin-out", "rb-admin-out"),
    *many(R, "ORDER BY full_name", "ORDER BY id", "rs-pop", "rb-pop"),
    *many(R, "if not population:\n        abort(403)", "if not population:\n        abort(404)", "rs-empty", "rb-empty", "rt-empty"),
    *many(R, "scope_key = _pm_calib_scope_key(tier, **kw)", 'scope_key = "x"', "rs-key", "rb-key"),
    *many(SK, 'return str(kw["group_id"])', 'return "0"', "rs-key"),
    *many(SK, 'BU_GROUP_PREFIX + str(kw["grp"]) if', 'str(kw["grp"]) if', "rb-key"),
    *many(R, '"session": session_row', '"session": None', "rs-session", "rb-session"),
    *many(R, _SESS, "WHERE cycle_id=? AND tier=? AND ?<>'x'", "rs-session-key", "rb-session-key"),
    *many(R, _SESS, "WHERE cycle_id=? AND ?<>'x' AND scope_key=?", "rs-session-tier"),
    *many(R, _SESS, "WHERE ?<>'x' AND tier=? AND scope_key=?", "rs-session-cycle"),
    *many(R, 'pm_final_overalls(db, period["id"], [p["id"] for p in population])',
          'pm_final_overalls(db, period["id"], [p["id"] for p in population[:1]])', "rs-overalls", "rb-overalls"),
    *many(R, '"actor_id": u["id"]', '"actor_id": 0', "rs-actor", "rb-actor"),
    *many(R, '"scope_where": (where, list(params))', '"scope_where": (where, [])', "rs-where", "rb-where"),
    # the route
    *many(RT, 'request.headers.get("X-Requested-With") == "XMLHttpRequest"', 'request.headers.get("X-Requested-With") == "x"',
          "rt-xhr-header", "rt-xhr-ok"),
    *many(RT, 'request.headers.get("X-Requested-With") == "XMLHttpRequest"', 'request.headers.get("X-Requested-With") is not None',
          "rt-xhr-header"),
    *many(RT, 'request.form.get("ajax") == "1")', 'request.form.get("ajax") is not None)', "rt-xhr-form"),
    *many(RT, 'or request.form.get("ajax") == "1")', ")", "rt-xhr-form"),
    *many(RT, _WIN, 'window_closed_tier(db, "group", "pm", scope=[str(group_id)])', "rt-window-args"),
    *many(RT, _WIN, 'window_closed_tier(db, "group", "both", scope=[])', "rt-window-args"),
    *many(RT, "if _w:\n        if xhr:", 'if _w and request.form.getlist("sid"):\n        if xhr:', "rt-window-first"),
    *many(RT, "if _w:\n        if xhr:", "if False:\n        if xhr:", "rt-window-form", "rt-window-xhr"),
    *many(RT, 'flash(_w, "error")', 'flash(_w, "ok")', "rt-window-form"),
    *many(RT, '"error": _w, "window_closed": True', '"error": _w, "window_closed": False', "rt-window-xhr"),
    *many(RT, "if dept is not None:", "if False:", "rt-dept-first"),
    *many(RT, "if dept is not None:", "if dept:", "rt-dept-empty"),
    *many(RT, "if %s and" % _DEPT, "if True and", "rt-dept"),
    *many(RT, _DEPT, '(p["department"] or "") == dept.strip()', "rt-dept-strip"),
    *many(RT, _DEPT, '(p["department"] or "").strip() == dept', "rt-dept-strip"),
    *many(RT, _DEPT, '(p["department"] or "").strip().lower() == dept.strip().lower()', "rt-dept-case"),
    *many(RT, '(p["business_group"] or "") == dbg', "True", "rt-dept-bg"),
    *many(RT, 'dbg = request.form.get("dept_bg") or ""', 'dbg = request.form.get("dept_bg")', "rt-dept-bg-default"),
    *many(RT, '(p["company"] or "") == dbu', "True", "rt-dept-bu"),
    *many(RT, "dbu is None or", "False or", "rt-dept-bu-none"),
    *many(RT, "dbu is None or", "not dbu or", "rt-dept-bu-empty"),
    *many(RT, 'for p in ctx["population"]', 'for p in db.execute("SELECT * FROM users").fetchall()', "rt-dept-pop"),
    *many(RT, 'request.form.getlist("sid")', 'request.form.getlist("sid")[:1]', "rt-sid-list"),
    *many(RT, 'if (x or "").isdigit()', 'if (x or "").strip()', "rt-sid-digit"),
    *many(RT, "if not sids:", "if False:", "rt-nosids"),
    *many(RT, '"Tick the people to lock, or choose a department."', '"Tick people."', "rt-nosids"),
    *many(RT, 'return jsonify({"ok": False, "error": msg})', 'return jsonify({"ok": True, "error": msg})', "rt-nosids-xhr"),
    *many(RT, "locked: their calls go to the super admin for the final band.", "locked.", "rt-msg", "rt-ok"),
    *many(RT, '"Nobody was locked."', '"No one locked."', "rt-nobody"),
    *many(RT, '"error": None if done else msg', '"error": None', "rt-nobody-xhr"),
    *many(RT, '" Skipped: "', '" Skip: "', "rt-skipped"),
    *many(RT, '"locked": len(done)', '"locked": 0', "rt-skipped-xhr"),
    *many(RT, '"ok": bool(done)', '"ok": True', "rt-xhr-ok"),
    *many(RT, "skipped[:5]", "skipped[:6]", "rt-skip5"),
    *many(RT, 'flash(msg, "ok" if done else "error")', 'flash(msg, "ok")', "rt-ok"),
    *many(RT, 'redirect(url_for("pm_calibration_group_view", group_id=group_id))',
          'redirect(url_for("pm_calibration_group_view", group_id=0))', "rt-back"),
    *many(LP, 'if sid == u["id"]:', "if False:", "rt-skipped-self"),
)


@unittest.skipUnless(HAVE, "the OneHR checkout is not available (set ONEHR_REPO)")
class Yearend2c3(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.src = yearend_2c3.load(REPO)

    def test_fixture_rederives_exactly(self):
        got = yearend_2c3.derive(self.src, CASES)
        self.assertEqual(got, EXPECTED)
        self.assertEqual(yearend_2c3.provenance(self.src), FIXTURE["provenance"])

    def test_every_case_is_tagged(self):
        self.assertTrue(all(c.get("guards") for c in CASES))
        self.assertEqual(len({c["id"] for c in CASES}), len(CASES))

    def test_every_guard_is_falsified(self):
        tagged = {}
        for c in CASES:
            for g in c["guards"]:
                tagged.setdefault(g, set()).add(c["id"])
        caught = set()
        bad = []
        for name, old, new, guard in MUTANTS:
            self.assertIn(guard, tagged, guard)
            self.assertEqual(self.src["app"][name][1].count(old), 1, "%s: %r must match once" % (name, old))
            got = yearend_2c3.derive(self.src, CASES, (name, old, new))
            changed = {i for i in got if got[i] != EXPECTED[i]}
            if changed & tagged[guard]:
                caught.add(guard)
            else:
                bad.append("%s %r !~ %s (changed %s)" % (name, old[:50], guard, sorted(changed)))
        for name, old, new, guards in EQUIVALENT:
            self.assertEqual(self.src["app"][name][1].count(old), 1)
            self.assertEqual(yearend_2c3.derive(self.src, CASES, (name, old, new)), EXPECTED, "equivalent mutant changed a case")
            caught.update(guards)
        self.assertEqual(bad, [])
        self.assertEqual(set(tagged) - caught, set(), "guards with no mutant")


if __name__ == "__main__":
    unittest.main()
