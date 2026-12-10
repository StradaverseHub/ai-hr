"""Writes cases-yearend-3a2.json: synthetic worlds for yearend_3a2.py (the Talent Box limits ENFORCEMENT: the status ratio, the lock
refusal, the move refusal, the unit key), each tagged with the guard it pins. Run once after an edit. Synthetic names only."""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
CASES = []

CAT = {"p": ("UA", "Low"), "c": ("ME", "Low"), "s": ("ME", "High"), "x": ("AE", "High")}   # PIP, Solid Core, Star, Super Star
GRP = {"allow_rules": [[1, None, 1]],
       "pct": {"negative": {"pip": 30, "core": 50, "star": 10, "super": 10}, "normal": {"pip": 10, "core": 60, "star": 20, "super": 10},
               "positive": {"pip": 10, "core": 50, "star": 30, "super": 10}}}
CTX = {"business_group": "BGA", "period": {"id": 7}, "cycle_id": 5, "scope_label": "All of BGA"}
ADMIN = {"role": "admin", "admin_bg": "BGA"}
SUPER = {"role": "admin", "admin_bg": None}
USER = {"role": "user", "admin_bg": None}


def call(fn, *args, **kw):
    return {"fn": fn, "args": list(args), "kw": kw}


def S(**kv):
    return {"app_settings": [{"key": k, "value": v if isinstance(v, str) else json.dumps(v)} for k, v in kv.items()]}


def rows(co, spec, start=1):
    """spec "p1 c5 s2 x2": that many people of each status in company `co`."""
    out = []
    for tok in spec.split():
        for i in range(int(tok[1:])):
            perf, pot = CAT[tok[0]]
            out.append({"id": "%s-%s%d%s" % (co or "none", tok[0], i + 1, "" if start == 1 else "_%d" % start), "co": co, "perf": perf, "pot": pot})
    return out


def stubs(rs=(), **kv):
    d = {"ctx": dict(CTX), "rows": list(rs), "u": dict(ADMIN), "bg_names": {"BGA": "Group A"}, "co_names": {"BGA|CoA": "Company A", "BGA|CoB": "Company B"},
         "short": {}, "joins": {}, "pct": {}, "passes": {}, "locks": {}, "resolve": dict(CTX, tier="bgceo")}
    d.update(kv)
    return d


def case(cid, guards, calls, rs=(), world=None, **kv):
    CASES.append({"id": cid, "guards": guards, "world": world if world is not None else S(tb_ratio=GRP), "stubs": stubs(rs, **kv), "calls": calls})


def lock(cid, guards, rs, tier="bgceo", world=None, extra=None, **kv):
    kw = dict(extra or {})
    case(cid, guards, [call("tb_limit_lock_refusal", {"$db": 0}, tier, {"$ctx": 0}, **kw)], rs, world, **kv)


FIT = "p1 c6 s2 x1"          # headcount 10 on the normal curve: every status on target
# ---- the lock refusal: hard when on
lock("lock-fits", ["lock-fit"], rows("CoA", FIT))
lock("lock-at-max", ["lock-hi"], rows("CoA", "p1 c5 s2 x2"))              # Super Star at target + 1: Full, still fits
lock("lock-over-by-one", ["lock-hi"], rows("CoA", "p1 c4 s2 x3"))         # one past the hard line
lock("lock-under-by-one", ["lock-lo"], rows("CoA", "p2 c7 s0 x1"))        # Star one below its minimum
lock("lock-core-low", ["lock-lo"], rows("CoA", "p2 c4 s3 x1"))
lock("lock-master-off", ["lock-master"], rows("CoA", "p0 x10"), world=S(tb_ratio_on="0", tb_ratio=GRP))
lock("lock-unit-off", ["lock-scope"], rows("CoA", "x10"), world=S(tb_ratio=GRP, **{"tb_ratio_scope:BGA|CoA": {"on": False, "ticks": {"pip": True}, "allow_rules": [[1, None, 1]]}}))
lock("lock-unit-own", ["lock-scope"], rows("CoA", "x10"), world=S(tb_ratio=GRP, **{"tb_ratio_scope:BGA|CoA": {"on": True, "ticks": {"core": True}, "allow_rules": [[1, None, 9]]}}))
lock("lock-no-ticks", ["lock-ticks"], rows("CoA", "x10"), world=S(tb_ratio=dict(GRP, ticks={"pip": False, "core": False, "star": False, "super": False})))
lock("lock-default-setting", ["lock-default"], rows("CoA", "x10"), world={})
for t in ("super", "chair"):
    lock("lock-exempt-" + t, ["lock-exempt"], rows("CoA", "x10"), tier=t)
for t in ("buceo", "hod", "group", ""):
    lock("lock-tier-" + (t or "blank"), ["lock-tier"], rows("CoA", "x10"), tier=t)
lock("lock-uncounted", ["lock-counted"], rows("CoA", FIT) + [dict(r, uncounted=True) for r in rows("CoA", "x5", 50)])
lock("lock-unbanded", ["lock-banded"], rows("CoA", FIT) + [{"id": "nb1", "co": "CoA", "perf": "ME", "pot": None}, {"id": "nb2", "co": "CoA", "perf": None, "pot": None}])
lock("lock-empty", ["lock-empty"], [])
lock("lock-no-company", ["lock-nocompany"], rows(None, "x10"))
lock("lock-small-fits", ["lock-small"], rows("CoA", "p2 c2 s1 x0"))        # headcount 5: only Star and Super Star are held
lock("lock-small-over", ["lock-small"], rows("CoA", "p0 c2 s3 x0"))
lock("lock-small-core-free", ["lock-small"], rows("CoA", "p0 c5"))
lock("lock-ten-not-small", ["lock-small"], rows("CoA", "p0 c10"))           # headcount 10 is not small: Solid Core is held
lock("lock-star-floor", ["lock-floor"], rows("CoA", "p5 c5"), world=S(tb_ratio=dict(GRP, pct=dict(GRP["pct"], normal={"pip": 40, "core": 59.5, "star": 0.2, "super": 0.3}))))   # target 0 -> at least 1
lock("lock-star-floor-small", ["lock-floor"], rows("CoA", "p2 c2"), world=S(tb_ratio=dict(GRP, pct=dict(GRP["pct"], normal={"pip": 40, "core": 59.5, "star": 0.2, "super": 0.3}))))
HALF = S(tb_ratio=dict(GRP, allow_rules=[[1, None, 0]], pct=dict(GRP["pct"], normal={"pip": 5, "core": 60, "star": 25, "super": 10})))
lock("lock-half-up-fits", ["lock-round"], rows("CoA", "p1 c5 s3 x1"), world=HALF)    # 25% of 10 = 2.5 -> 3, 5% = 0.5 -> 1
lock("lock-half-up-over", ["lock-round"], rows("CoA", "p1 c4 s4 x1"), world=HALF)
lock("lock-zero-allow", ["lock-round"], rows("CoA", "p1 c6 s3 x0"), world=HALF)
# the curve of the unit
OFFNEG = rows("CoA", "p3 c5 s1 x1")      # fits the negative curve, not the normal one
lock("curve-normal-default", ["curve-key"], OFFNEG)
lock("curve-negative", ["curve-key"], OFFNEG, pct={"BGA|CoA": 50})
lock("curve-negative-edge", ["curve-key"], OFFNEG, pct={"BGA|CoA": 69.9})
lock("curve-normal-edge", ["curve-key"], OFFNEG, pct={"BGA|CoA": 70})
lock("curve-normal-upper", ["curve-key"], rows("CoA", "p1 c6 s2 x1"), pct={"BGA|CoA": 130})
lock("curve-positive", ["curve-key"], rows("CoA", "p1 c5 s3 x1"), pct={"BGA|CoA": 131})
lock("curve-positive-off", ["curve-key"], rows("CoA", "p1 c5 s3 x1"), pct={"BGA|CoA": 100})
# calibrated together (calib_join): one unit under the lead, the curve of curve_of
J = {"BGA|CoA": {"lead": "CoA", "members": ["CoA", "CoB"], "curve_of": "CoB"}, "BGA|CoB": {"lead": "CoA", "members": ["CoA", "CoB"], "curve_of": "CoB"}}
JOIN_ROWS = rows("CoA", "p1 c2 s1") + rows("CoB", "c4 s1 x1", 20)
lock("join-one-unit", ["join-unit"], JOIN_ROWS, joins=J, pct={"BGA|CoB": 50, "BGA|CoA": 150})
lock("join-curve-of-member", ["join-curve"], rows("CoA", "p3 c2") + rows("CoB", "c3 s1 x1", 20), joins=J, pct={"BGA|CoB": 50, "BGA|CoA": 150})
J2 = {k: dict(v, curve_of="CoZ") for k, v in J.items()}
lock("join-curve-of-stranger", ["join-curve"], rows("CoA", "p3 c2") + rows("CoB", "c3 s1 x1", 20), joins=J2, pct={"BGA|CoB": 50, "BGA|CoA": 150})
J3 = {k: {kk: vv for kk, vv in v.items() if kk != "curve_of"} for k, v in J.items()}
lock("join-curve-of-none", ["join-curve"], rows("CoA", "p3 c2") + rows("CoB", "c3 s1 x1", 20), joins=J3, pct={"BGA|CoB": 50, "BGA|CoA": 150})
lock("join-lead-other", ["join-unit"], rows("CoA", "p1 c3") + rows("CoB", "c3 s2 x1", 20), joins={"BGA|CoA": {"lead": "CoB", "members": ["CoA", "CoB"]}, "BGA|CoB": {"lead": "CoB", "members": ["CoA", "CoB"]}})
lock("join-memo-calls", ["join-memo"], rows("CoA", "p3 c3") + rows("CoA", "x3", 30), joins=J)
lock("join-no-cycle-uses-period", ["join-cycle"], JOIN_ROWS, joins=J, ctx=dict(CTX, cycle_id=None))
lock("join-none-for-unit", ["join-unit"], rows("CoA", "x10"), joins={})
# the late pass and the words
lock("pass-lifts", ["pass-lift"], rows("CoA", "p1 c4 s2 x3"), passes={"BGA|CoA": [{"id": 1, "who": "pa"}]}, extra={"lifted": {"$lifted": 0}})
lock("pass-no-lifted-list", ["pass-lift"], rows("CoA", "p1 c4 s2 x3"), passes={"BGA|CoA": [{"id": 1, "who": "pa"}]})
lock("pass-two-rows", ["pass-lift"], rows("CoA", "p1 c4 s2 x3"), passes={"BGA|CoA": [{"id": 1}, {"id": 2}]}, extra={"lifted": {"$lifted": 0}})
lock("pass-none", ["pass-lift"], rows("CoA", "p1 c4 s2 x3"), extra={"lifted": {"$lifted": 0}})
lock("pass-other-unit", ["pass-lift"], rows("CoA", "p1 c4 s2 x3"), passes={"BGA|CoB": [{"id": 1}]}, extra={"lifted": {"$lifted": 0}})
lock("pass-tier-buceo-lock-skip", ["pass-lift", "lock-tier"], rows("CoA", "x10"), tier="buceo", passes={"BGA|CoA": [{"id": 1}]}, extra={"lifted": {"$lifted": 0}})
THREE = rows("CoA", "x10") + rows("CoB", "x10", 20) + rows("CoC", "x10", 40)
lock("units-three-bad", ["more-units"], THREE)
lock("units-two-bad", ["more-units"], rows("CoA", "x10") + rows("CoB", "x10", 20) + rows("CoC", FIT, 40))
lock("units-one-bad", ["more-units"], rows("CoA", "x10") + rows("CoB", FIT, 20))
lock("units-listed-only", ["units-arg"], THREE, extra={"units": ["CoC", "CoA"]})
lock("units-listed-missing", ["units-arg"], THREE, extra={"units": ["CoZ"]})
lock("units-empty-list", ["units-arg"], THREE, extra={"units": []})
lock("units-locked-skipped", ["units-locked"], rows("CoA", "x10") + rows("CoB", "x10", 20), locks={"7|BGA": ["CoA"]})
lock("units-locked-all", ["units-locked"], rows("CoA", "x10"), locks={"7|BGA": ["CoA"]})
lock("units-locked-ignored-with-units", ["units-locked"], rows("CoA", "x10") + rows("CoB", "x10", 20), locks={"7|BGA": ["CoA"]}, extra={"units": ["CoA", "CoB"]})
lock("units-no-period", ["units-locked"], rows("CoA", "x10") + rows("CoB", "x10", 20), ctx=dict(CTX, period=None), locks={"7|BGA": ["CoA"]})
lock("words-all-statuses", ["words"], rows("CoA", "p5 c0 s0 x5"))
lock("words-needs-and-over", ["words"], rows("CoA", "p0 c2 s2 x6"))
lock("words-one-status", ["words"], rows("CoA", "p1 c6 s1 x2"))
lock("words-moves", ["words"], rows("CoA", "p4 c6"))
lock("words-labels-short", ["label"], rows("CoA", "x10"), short={"CoA": "Co A short"})
lock("words-labels-name", ["label"], rows("CoA", "x10"))
lock("words-labels-raw", ["label"], rows("CoQ", "x10"))
lock("words-label-blank", ["label"], rows(None, "x10"), co_names={})
lock("words-offline", ["offline"], [dict(r, offline=True) for r in rows("CoA", "x2")] + rows("CoA", "p1 c6 s0 x6", 20))
lock("words-offline-alone", ["offline"], [dict(r, offline=True) for r in rows("CoA", "x5")] + rows("CoA", "p1 c4", 20))
lock("words-offline-fits", ["offline"], [dict(r, offline=True) for r in rows("CoA", "c1")] + rows("CoA", "p1 c5 s2 x1", 20))

# ---- the BG CEO's lock refusal (resolves its own context)
def bg(cid, guards, **kw):
    case(cid, guards, [call("tb_ratio_bg_lock_refusal", {"$db": 0}, {"$u": 0}, "BGA", **kw.pop("extra", {}))], **kw)


bg("bglock-refuses", ["bg-lock"], rs=rows("CoA", "x10"))
bg("bglock-fits", ["bg-lock"], rs=rows("CoA", FIT))
bg("bglock-master-off", ["bg-master"], rs=rows("CoA", "x10"), world=S(tb_ratio_on="0"))
bg("bglock-abort", ["bg-abort"], rs=rows("CoA", "x10"), resolve="abort")
bg("bglock-lifted", ["bg-lifted"], rs=rows("CoA", "x10"), passes={"BGA|CoA": [{"id": 1}]}, extra={"lifted": {"$lifted": 0}})
bg("bglock-blank-bg", ["bg-lock"], rs=rows("CoA", "x10"))

# ---- the box's move refusal: a person moved into a full status
def axis(cid, guards, subject, perf=None, pot=None, u=None, **kw):
    case(cid, guards, [call("_tb_full_axis_refusal", {"$db": 0}, {"$u": 0}, "BGA", subject, perf=perf, pot=pot)], u=u if u is not None else dict(ADMIN), **kw)


FULLSTAR = rows("CoA", "p1 c5 s3 x1")   # Star 3 = target 2 + 1: full
axis("axis-into-full", ["axis-full"], "CoA-c1", pot="High", rs=FULLSTAR)
axis("axis-into-room", ["axis-full"], "CoA-c1", pot="High", rs=rows("CoA", "p1 c6 s2 x1"))
axis("axis-same-category", ["axis-same"], "CoA-s1", perf="AE", pot="Mid", rs=FULLSTAR)
axis("axis-same-cell", ["axis-same"], "CoA-s1", perf="ME", pot="High", rs=FULLSTAR)
axis("axis-super-exempt", ["axis-super"], "CoA-c1", pot="High", u=dict(SUPER), rs=FULLSTAR)
axis("axis-plain-user", ["axis-super"], "CoA-c1", pot="High", u=dict(USER), rs=FULLSTAR)
axis("axis-no-user", ["axis-super"], "CoA-c1", pot="High", u=None, rs=FULLSTAR)
axis("axis-no-subject", ["axis-subject"], "", pot="High", rs=FULLSTAR)
axis("axis-none-subject", ["axis-subject"], None, pot="High", rs=FULLSTAR)
axis("axis-no-band", ["axis-band"], "CoA-c1", rs=FULLSTAR)
axis("axis-perf-only", ["axis-band"], "CoA-c1", perf="OU", rs=FULLSTAR)
axis("axis-abort", ["axis-abort"], "CoA-c1", pot="High", rs=FULLSTAR, resolve="abort")
axis("axis-master-off", ["axis-master"], "CoA-c1", pot="High", rs=FULLSTAR, world=S(tb_ratio_on="0", tb_ratio=GRP))
axis("axis-missing-row", ["axis-row"], "nobody", pot="High", rs=FULLSTAR)
axis("axis-uncounted-subject", ["axis-row", "lock-counted"], "CoA-c1", pot="High", rs=[dict(r, uncounted=True) if r["id"] == "CoA-c1" else r for r in FULLSTAR])
axis("axis-unbanded-subject", ["axis-unbanded"], "nb", perf="ME", pot="High", rs=FULLSTAR + [{"id": "nb", "co": "CoA", "perf": None, "pot": None}])
axis("axis-unbanded-alone", ["axis-headcount"], "nb", perf="ME", pot="High", rs=[{"id": "nb", "co": "CoA", "perf": None, "pot": None}])
axis("axis-only-pot-set", ["axis-unbanded"], "nb", pot="High", rs=FULLSTAR + [{"id": "nb", "co": "CoA", "perf": "ME", "pot": None}])
axis("axis-into-pip", ["axis-full"], "CoA-c1", perf="UA", rs=rows("CoA", "p2 c5 s2 x1"))     # PIP at target + 1: full
axis("axis-small-core-free", ["axis-small"], "CoA-p1", pot="High", rs=rows("CoA", "p1 c3 s1"))   # a unit of 5: Solid Core is not held
axis("axis-small-star-full", ["axis-small"], "CoA-c1", pot="High", rs=rows("CoA", "c2 s2 p1"))
axis("axis-unit-off", ["axis-scope"], "CoA-c1", pot="High", rs=FULLSTAR, world=S(tb_ratio=GRP, **{"tb_ratio_scope:BGA|CoA": {"on": False, "ticks": {"star": True}, "allow_rules": [[1, None, 1]]}}))
axis("axis-unticked", ["axis-scope"], "CoA-c1", pot="High", rs=FULLSTAR, world=S(tb_ratio=dict(GRP, ticks={"pip": True, "core": True, "star": False, "super": True})))
axis("axis-joined-unit", ["axis-join"], "CoB-c1_20", pot="High", rs=rows("CoA", "p1 c3 s3") + rows("CoB", "c3 x1", 20), joins=J)
axis("axis-curve", ["axis-curve"], "CoA-c1", pot="High", rs=rows("CoA", "p1 c6 s1 x1 c1"), pct={"BGA|CoA": 150})

def mv(cid, guards, tier, subject, perf=None, pot=None, **kw):
    case(cid, guards, [call("tb_ratio_move_refusal", {"$db": 0}, {"$ctx": 0}, tier, {"$rows": 0}, subject, perf, pot)], **kw)


mv("move-bgceo-full", ["move-tier"], "bgceo", "CoA-c1", None, "High", rs=FULLSTAR)
mv("move-super-tier", ["move-tier"], "super", "CoA-c1", None, "High", rs=FULLSTAR)
mv("move-chair-tier", ["move-tier"], "chair", "CoA-c1", None, "High", rs=FULLSTAR)
mv("move-buceo-tier", ["move-tier"], "buceo", "CoA-c1", None, "High", rs=FULLSTAR)
mv("move-uses-given-rows", ["move-rows"], "bgceo", "CoA-c1", None, "High", rs=rows("CoA", "p1 c6 s2 x1"))

# ---- the pure maths, called directly
def ts(cid, guards, *a):
    case(cid, guards, [call("tb_ratio_status", *a)], world={})


for cid, g, a in (("st-ok", ["st-word"], ("Solid Core", 6, 10, 60, 1, False)), ("st-full", ["st-word"], ("Solid Core", 7, 10, 60, 1, False)),
                  ("st-near", ["st-word"], ("Solid Core", 6, 10, 60, 2, False)), ("st-atmin", ["st-word"], ("Solid Core", 5, 10, 60, 1, False)),
                  ("st-over", ["st-word"], ("Solid Core", 8, 10, 60, 1, False)), ("st-short", ["st-word"], ("Solid Core", 3, 10, 60, 1, False)),
                  ("st-zero-allow-full", ["st-word"], ("Solid Core", 6, 10, 60, 0, False)), ("st-pip-min-zero", ["st-word"], ("PIP/Improvement", 0, 10, 10, 1, False)),
                  ("st-pip-zero-target", ["st-word"], ("PIP/Improvement", 0, 10, 0, 0, False)), ("st-star-floor", ["st-floor"], ("Star", 0, 10, 0, 0, False)),
                  ("st-star-floor-small-hc", ["st-floor"], ("Star", 0, 9, 0, 0, False)), ("st-super-floor", ["st-floor"], ("Super Star", 0, 20, 1, 0, False)),
                  ("st-star-floor-small-flag", ["st-floor"], ("Star", 0, 12, 0, 0, True)), ("st-pip-no-floor", ["st-floor"], ("PIP/Improvement", 0, 20, 1, 0, False)),
                  ("st-small-min-zero", ["st-small"], ("Star", 0, 5, 40, 1, True)), ("st-small-hi", ["st-small"], ("Star", 3, 5, 40, 1, True)),
                  ("st-small-full", ["st-small"], ("Star", 3, 5, 40, 1, True)), ("st-half-up", ["st-round"], ("Star", 3, 10, 25, 0, False)),
                  ("st-half-up-2", ["st-round"], ("Star", 4, 10, 25, 0, False)), ("st-half-up-7", ["st-round"], ("Solid Core", 4, 7, 50, 0, False)),
                  ("st-float-pct", ["st-round"], ("Star", 2, 10, 21.0, 1, False)), ("st-string-pct", ["st-round"], ("Star", 2, 10, "20", 1, False)),
                  ("st-hundred", ["st-round"], ("Solid Core", 10, 10, 100, 0, False)), ("st-zero-headcount", ["st-round"], ("Star", 0, 0, 20, 1, False)),
                  ("st-fits-flag", ["st-fits"], ("Star", 1, 10, 20, 1, False)), ("st-no-fit-flag", ["st-fits"], ("Star", 4, 10, 20, 1, False)),
                  ("st-need-over", ["st-needover"], ("Super Star", 5, 10, 10, 1, False)), ("st-need", ["st-needover"], ("Star", 0, 20, 30, 1, False))):
    ts(cid, g, *a)

for cid, g, hc, pct in (("tg-half", ["tg-half-up"], 10, 2.5), ("tg-half-b", ["tg-half-up"], 7, 50), ("tg-down", ["tg-half-up"], 10, 2.4),
                         ("tg-zero", ["tg-half-up"], 0, 20), ("tg-float", ["tg-half-up"], 3, 16.5), ("tg-str", ["tg-half-up"], "12", 25)):
    case(cid, g, [call("_tb_ratio_target", hc, pct)], world={})

# moves, called through the unit: need (counts) with synthetic statuses
LIM = {"on": True, "ticks": {"pip": True, "core": True, "star": True, "super": True}, "allow": {"pip": 5, "core": 5, "star": 5, "super": 5},
       "rules": [[1, None, 1]], "rules_set": True, "source": "own", "source_label": "x", "pct": {c: GRP["pct"][c] for c in GRP["pct"]}}
LIM_NEXT = dict(LIM, ticks={"pip": True, "core": False, "star": True, "super": True})
LIM_STAR = dict(LIM, ticks={"pip": True, "core": True, "star": False, "super": True})
for cid, g, n, lim in (("mv-over-to-under", ["moves-pass1"], {"PIP/Improvement": 4, "Solid Core": 6, "Star": 0, "Super Star": 0}, LIM),
                       ("mv-nearest", ["moves-near"], {"PIP/Improvement": 0, "Solid Core": 3, "Star": 3, "Super Star": 4}, LIM),
                       ("mv-short-from-free", ["moves-pass2"], {"PIP/Improvement": 1, "Solid Core": 3, "Star": 3, "Super Star": 1, "x": 0}, LIM_NEXT),
                       ("mv-short-from-checked-above-min", ["moves-pass2"], {"PIP/Improvement": 1, "Solid Core": 9, "Star": 0, "Super Star": 0}, LIM),
                       ("mv-over-to-free", ["moves-pass3"], {"PIP/Improvement": 1, "Solid Core": 2, "Star": 2, "Super Star": 5}, LIM_NEXT),
                       ("mv-over-to-room", ["moves-pass3"], {"PIP/Improvement": 1, "Solid Core": 6, "Star": 2, "Super Star": 5}, LIM),
                       ("mv-fits", ["moves-none"], {"PIP/Improvement": 1, "Solid Core": 6, "Star": 2, "Super Star": 1}, LIM),
                       ("mv-merge", ["moves-merge"], {"PIP/Improvement": 0, "Solid Core": 9, "Star": 0, "Super Star": 1}, LIM),
                       ("mv-unticked-star", ["moves-pass2"], {"PIP/Improvement": 1, "Solid Core": 6, "Star": 3, "Super Star": 0}, LIM_STAR)):
    hc = sum(v for v in n.values())
    case(cid, g, [call("_tb_ratio_unit", {k: v for k, v in n.items() if k != "x"}, hc, "normal", lim)], world={})
    case(cid + "-reason", g + ["reason"], [call("_tb_ratio_entry", "CoA", "Company A", {k: v for k, v in n.items() if k != "x"}, hc, "normal", lim)], world={})
case("words-moves-fn", ["moves-words"], [call("tb_ratio_moves_words", []), call("tb_ratio_moves_words", [[2, "Star", "Solid Core"], [1, "Solid Core", "PIP/Improvement"]])], world={})
for k in ("negative", "normal", "positive"):
    case("entry-curve-" + k, ["entry-curve"], [call("_tb_ratio_entry", "CoA", "Company A", {"Star": 2}, 10, k, LIM)], world={})
case("entry-small", ["entry-small"], [call("_tb_ratio_entry", "CoA", "Company A", {"Star": 2}, 9, "normal", LIM)], world={})
case("entry-no-rules", ["entry-allow"], [call("_tb_ratio_entry", "CoA", "Company A", {"Star": 2}, 10, "normal", dict(LIM, rules=[]))], world={})
case("entry-rules-words", ["entry-allow"], [call("_tb_ratio_entry", "CoA", "Company A", {"Star": 2}, 10, "normal", dict(LIM, rules=[[1, 29, 1], [30, None, 2]]))], world={})
case("entry-bad-curve", ["entry-curve"], [call("_tb_ratio_entry", "CoA", "Company A", {"Star": 2}, 10, "weird", LIM)], world={})

ST = lambda cat, fits, over=0, mx=None: {"cat": cat, "fits": fits, "over": over, "max": mx}   # noqa: E731
OFF = lambda *cats: [{"category": c, "offline": True} for c in cats]   # noqa: E731
for cid, g, e, r in (("off-none", ["off-none"], {"statuses": [ST("Star", False, 2, 2)]}, [{"category": "Star"}]),
                     ("off-bit", ["off-bit"], {"statuses": [ST("Star", False, 2, 3)]}, OFF("Star")),
                     ("off-alone", ["off-alone"], {"statuses": [ST("Star", False, 5, 1)]}, OFF("Star", "Star")),
                     ("off-alone-equal", ["off-alone"], {"statuses": [ST("Star", False, 1, 2)]}, OFF("Star", "Star")),
                     ("off-fits", ["off-fits"], {"statuses": [ST("Star", True, 0, 3)]}, OFF("Star")),
                     ("off-no-over", ["off-fits"], {"statuses": [ST("Star", False, 0, 3)]}, OFF("Star")),
                     ("off-max-none", ["off-alone"], {"statuses": [ST("Star", False, 3, None)]}, OFF("Star", "Star")),
                     ("off-two", ["off-two"], {"statuses": [ST("Star", False, 2, 1), ST("Super Star", False, 3, 0)]}, OFF("Star", "Star", "Super Star")),
                     ("off-other-cat", ["off-bit"], {"statuses": [ST("Star", False, 2, 3)]}, OFF("Solid Core")),
                     ("off-no-statuses", ["off-none"], {}, OFF("Star")), ("off-empty-rows", ["off-none"], {"statuses": [ST("Star", False, 2, 3)]}, [])):
    case(cid, g, [call("tb_offline_ratio_words", e, r)], world={})
for cid, g, cat, n, hc, key, lim in (("full-yes", ["full"], "Star", {"Star": 3}, 10, "normal", {"$resolve": ["BGA", "CoA"]}),
                                     ("full-room", ["full"], "Star", {"Star": 2, "Solid Core": 6}, 10, "normal", {"$resolve": ["BGA", "CoA"]}),
                                     ("full-zero-hc", ["full-hc"], "Star", {"Star": 3}, 0, "normal", {"$resolve": ["BGA", "CoA"]}),
                                     ("full-neg-hc", ["full-hc"], "Star", {"Star": 3}, -1, "normal", {"$resolve": ["BGA", "CoA"]}),
                                     ("full-no-lim", ["full-lim"], "Star", {"Star": 3}, 10, "normal", None),
                                     ("full-lim-off", ["full-lim"], "Star", {"Star": 3}, 10, "normal", dict(LIM, on=False)),
                                     ("full-unticked", ["full-ticked"], "Star", {"Star": 9}, 10, "normal", LIM_STAR),
                                     ("full-small-core", ["full-small"], "Solid Core", {"Solid Core": 9}, 9, "normal", LIM),
                                     ("full-small-star", ["full-small"], "Star", {"Star": 4}, 9, "normal", LIM),
                                     ("full-not-in-counts", ["full-cat"], "Super Star", {"Star": 3}, 10, "normal", dict(LIM, pct={c: {"pip": 10, "core": 60, "star": 20, "super": 0} for c in GRP["pct"]})),
                                     ("full-curve", ["full-curve"], "Star", {"Star": 4}, 10, "positive", LIM)):
    case(cid, g, [call("tb_status_full", cat, n, hc, key, lim), call("tb_status_full_words", {"cat": cat, "max": 3})], world=S(tb_ratio=GRP))

# ---- the unit key, the label, the follow key
def units(cid, guards, tier, rs, ctx=None, **kw):
    case(cid, guards, [call("_unit_of", ctx if ctx is not None else {"$ctx": 0}, tier, {"$rows": 0})], rs, **kw)


R3 = rows("CoA", "p1 c1") + rows("CoB", "c1", 20) + rows(None, "s1", 40) + rows("CoA", "x1", 60)
units("unit-group", ["unit-group"], "group", R3, joins=J)
units("unit-bgceo-lead", ["unit-lead"], "bgceo", R3, joins=J)
units("unit-bgceo-no-join", ["unit-lead"], "bgceo", R3)
units("unit-bgceo-memo", ["unit-memo"], "bgceo", R3, joins=J)
units("unit-bgceo-blank-company", ["unit-blank"], "bgceo", rows(None, "s2"), joins=J)
units("unit-buceo-company", ["unit-company"], "buceo", R3, joins=J)
units("unit-hod-company", ["unit-company"], "hod", R3)
units("unit-bgceo-cycle-fallback", ["unit-cycle"], "bgceo", R3, joins=J, ctx={"business_group": "BGA", "period": {"id": 7}, "scope_label": "x"})
case("label-group", ["label"], [call("tb_unit_label", {"$ctx": 0}, "group", "")], world={})
case("label-short", ["label"], [call("tb_unit_label", {"$ctx": 0}, "bgceo", "CoA")], short={"CoA": "Co A short"}, world={})
case("label-name", ["label"], [call("tb_unit_label", {"$ctx": 0}, "bgceo", "CoA")], world={})
case("label-raw", ["label"], [call("tb_unit_label", {"$ctx": 0}, "bgceo", "CoQ")], world={})
case("label-blank", ["label"], [call("tb_unit_label", {"$ctx": 0}, "bgceo", "")], co_names={}, world={})
case("follow-key", ["follow"], [call("_tb_follow_key", {"$db": 0}, 5, "BGA", "CoB"), call("_tb_follow_key", {"$db": 0}, 5, "BGA", ""), call("_tb_follow_key", {"$db": 0}, 5, "BGA", "CoQ"),
                                call("_tb_follow_key", {"$db": 0}, 0, "BGA", "CoB"), call("_tb_follow_key", {"$db": 0}, 5, "", "CoB")], joins={"BGA|CoB": {"lead": "CoA", "members": ["CoA", "CoB"]}}, world={})
case("curve-key", ["curve-key-fn"], [call("_tb_unit_curve_key", {"$db": 0}, {"$ctx": 0}, "group", "", []), call("_tb_unit_curve_key", {"$db": 0}, {"$ctx": 0}, "bgceo", "", []),
                                      call("_tb_unit_curve_key", {"$db": 0}, {"$ctx": 0}, "buceo", "CoA", [])], pct={"BGA|CoA": 150}, world={})
case("curve-key-join", ["curve-key-fn", "join-curve"], [call("_tb_unit_curve_key", {"$db": 0}, dict(CTX, join={"lead": "CoA", "members": ["CoA", "CoB"], "curve_of": "CoB"}), "bgceo", "CoA", [])],
     pct={"BGA|CoA": 150, "BGA|CoB": 50}, joins=J, world={})
case("curve-key-no-cycle", ["curve-key-fn", "join-cycle"], [call("_tb_unit_curve_key", {"$db": 0}, dict(CTX, cycle_id=None), "bgceo", "CoA", [])], pct={"BGA|CoA": 150}, joins=J, world={})

if __name__ == "__main__":
    ids = [c["id"] for c in CASES]
    assert len(ids) == len(set(ids)), "duplicate case ids: %s" % sorted({i for i in ids if ids.count(i) > 1})
    with open(os.path.join(HERE, "cases-yearend-3a2.json"), "w") as f:
        json.dump({"comment": "Generated by cases_yearend_3a2.py; synthetic names only.", "cases": CASES}, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote %d cases" % len(CASES))
