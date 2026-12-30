"""Record what OneHR's own KPI scoring and scale check answer, on invented numbers. The functions are read out of
app.py and run as they are; nothing else of OneHR runs.
Usage: python3 scripts/onehr-parity/kpi_scoring.py <OneHR checkout> [commit] > test/fixtures/onehr/kpi-scoring.json"""
import itertools
import json
import math
import re
import subprocess
import sys

root = sys.argv[1]
commit = sys.argv[2] if len(sys.argv) > 2 else "e5074ef7"
lines = subprocess.run(["git", "-C", root, "show", commit + ":app.py"], check=True, capture_output=True,
                       text=True).stdout.split("\n")


def source(name):
    start = next(i for i, l in enumerate(lines) if re.match(r"def %s\(" % name, l))
    end = start + 1
    while end < len(lines) and (not lines[end] or lines[end][0] in " )}]"):
        end += 1
    return "\n".join(lines[start:end])


ns = {"pm_scale_in_force": lambda t: t, "_row_get": lambda row, key, default=None: row.get(key, default)}
for name in ("pm_rating_mechanism_a", "pm_pct_b_transform", "pm_apply_multiple", "pm_pct_mechanism_b_base",
             "pm_pct_mechanism_b_excellence", "pm_score_kpi_line", "pm_scale_error"):
    exec(source(name), ns)


def line(actual, s):
    cfg = {"mechanism": s["mechanism"], "variant": s.get("variant")}
    target = dict(s, rating_line=0)
    for i, rate in enumerate(s.get("rates", []), 1):
        target["rate%d" % i] = rate
    got = ns["pm_score_kpi_line"](cfg, target, actual)
    return {"actual": actual, "scoring": s, "expected": None if got is None else got["value"]}


scoring = []
# Mechanism A: rising and falling ladders, negative figures, equal figures (scored, though no longer accepted).
for method, rates in (("more", [10, 20, 30, 40, 50]), ("less", [50, 40, 30, 20, 10]), ("more", [-50, -40, -30, -20, -10]),
                      ("less", [-10, -20, -30, -40, -50]), ("more", [1.5, 2.5, 2.5, 4, 5])):
    s = {"mechanism": "A", "method": method, "rates": rates}
    for actual in sorted({None, -1000, 0, 1000, *rates, *[r - 0.5 for r in rates], *[r + 0.5 for r in rates]},
                         key=lambda v: float("-inf") if v is None else v):
        scoring.append(line(actual, s))
# Mechanism B: both directions, profit and loss targets, with and without a multiple, excellence near and far.
for method, target, side in itertools.product(("more", "less"), (200, -200), (1, -1)):
    good = (1 if method == "more" else -1)
    threshold = target - good * 100
    probes = [threshold + good * n for n in (-50, 0, 1, 50, 100, 130, 200, 400)] + [None, 0]
    if side == 1:
        for multiple in (None, 0, 50, 150):
            s = {"mechanism": "B", "method": method, "variant": "base", "threshold": threshold, "target": target,
                 "multiple": multiple, "excellence": None}
            scoring += [line(a, s) for a in probes]
    else:
        for excellence in (target, target + good * 60):
            s = {"mechanism": "B", "method": method, "variant": "excellence", "threshold": threshold, "target": target,
                 "multiple": None, "excellence": excellence}
            scoring += [line(a, s) for a in probes]
# A threshold on the wrong side of a loss target, and figures past it: the clamps at 0.
for variant in ("base", "excellence"):
    for method, threshold, target, excellence in (("more", -400, -100, -500), ("less", 400, 100, 300),
                                                  ("more", 0, 100, -50)):
        s = {"mechanism": "B", "method": method, "variant": variant, "threshold": threshold, "target": target,
             "multiple": 120 if variant == "base" else None, "excellence": excellence if variant == "excellence" else None}
        scoring += [line(a, s) for a in (-900, -399, -250, -1, 1, 250, 399, 900)]

scales = []


def scale(s):
    vals = {"target": s.get("target"), "threshold": s.get("threshold"), "excellence": s.get("excellence")}
    for i, rate in enumerate(s.get("rates", [None] * 5), 1):
        vals["rate%d" % i] = rate
    cfg = {"mechanism": s["mechanism"], "variant": s.get("variant")}
    scales.append({"scoring": s, "error": ns["pm_scale_error"](cfg, s["method"], vals, "Line one")})


for method in ("more", "less"):
    for rates in ([1, 2, 3, 4, 5], [5, 4, 3, 2, 1], [1, 2, 2, 4, 5], [5, 4, 4, 2, 1], [1, 2, 3, 4, 4], [-5, -4, -3, -2, -1]):
        scale({"mechanism": "A", "method": method, "rates": rates})
    for target, threshold, variant, excellence in itertools.product((100, -100, 0), (-200, -100, 0, 50, 100, 200),
                                                                    ("base", "excellence"), (None, -150, -100, -50, 50, 100, 150)):
        if variant == "base" and excellence is not None:
            continue
        scale({"mechanism": "B", "method": method, "variant": variant, "threshold": threshold, "target": target,
               "multiple": None, "excellence": excellence})

# The overall of a whole card and its band: pm_overall_for_targets' own steps, the bands handed in instead of read from tables.
bands = []
ns.update({"_pm_cycle_band_table": lambda *a, **k: bands, "pm_bands_for": lambda *a, **k: bands,
           "_pm_subject_who": lambda *a, **k: None, "_pm_band_rules_exist": lambda *a, **k: False})
for name in ("pm_overall_mechanism_a", "pm_overall_mechanism_b", "_kpi_lines_held", "_band_score_floor", "pm_label_for_value",
             "_pm_overall_lines"):
    exec(source(name), ns)
overall = []
A_BANDS = [1, 1.51, 2.51, 3.51, 4.51]
B_BANDS = [0, 60, 90, 110, 130]


def card(case, minima, *rows):
    """rows: (scoring, weight in hundredths of a percent, actual)."""
    bands[:] = list(zip(("UA", "BE", "ME", "AE", "OU"), minima or []))
    targets = []
    for i, (s, weight, actual) in enumerate(rows):
        value = line(actual, s)["expected"]
        targets.append({"id": i + 1, "mechanism": s["mechanism"], "weightage": weight / 100, "locked": 1, "rating_line": 0,
                        "bg_pending": 0, "business_group": "Example Group", "cycle_id": 1,
                        "score": None if value is None else {"mechanism": s["mechanism"], "value": value}})
    got = {}
    for key, locked in (("official", True), ("provisional", False)):
        o = ns["_pm_overall_lines"](None, targets, require_locked=locked)
        got[key] = o and {"value": o["value"], "band": o["label"]}
    overall.append(dict(got, case=case, minima=minima,
                        lines=[{"scoring": s, "weightBp": w, "actual": a} for s, w, a in rows]))


def rate(method="more"):
    return {"mechanism": "A", "method": method, "rates": [1, 2, 3, 4, 5] if method == "more" else [5, 4, 3, 2, 1]}


def pct(target, method="more", multiple=100, threshold=None):
    return {"mechanism": "B", "method": method, "variant": "base", "threshold": 0 if threshold is None else threshold,
            "target": target, "multiple": multiple, "excellence": None}


def exc(target, excellence, method="more", threshold=0):
    return {"mechanism": "B", "method": method, "variant": "excellence", "threshold": threshold, "target": target,
            "multiple": None, "excellence": excellence}


LESS = pct(100, "less", threshold=200)
LESS10 = pct(10, "less", threshold=20)
card("A, every line scored", A_BANDS, (rate(), 3000, 2), (rate("less"), 2500, 2), (rate(), 4500, 5))
card("B base, every line scored", B_BANDS, (pct(200), 3000, 170), (pct(300, multiple=150), 2500, 390), (LESS, 4500, 95))
card("B excellence, every line scored", B_BANDS, (exc(200, 260), 5500, 250), (exc(100, 70, "less", 200), 4500, 80))
card("B, both variants", B_BANDS, (pct(200, multiple=50), 5500, 250), (exc(200, 260), 4500, 400))
for name, s in (("A", rate()), ("B", pct(200))):
    minima = A_BANDS if name == "A" else B_BANDS
    card(name + ", one line with no actual", minima, (s, 3325, 3), (s, 3325, None), (s, 3350, 4))
    card(name + ", no actual at all", minima, (s, 5000, None), (s, 5000, None))
    card(name + ", total weight zero", minima, (s, 0, 3), (s, 0, 4))
    card(name + ", only the unscored line has weight", minima, (s, 0, 3), (s, 10000, None))
    card(name + ", decimal weights", minima, (s, 3325, 3), (s, 3325, 4), (s, 3350, 5))
    card(name + ", uneven decimal weights", minima, (s, 1234, 2), (s, 2345, 4), (s, 5607, 1), (s, 814, 5))
    card(name + ", no bands for the company", None, (s, 10000, 3))
card("no lines", A_BANDS)
card("two frameworks", A_BANDS, (rate(), 5000, 3), (pct(200), 5000, 150))
card("two frameworks, one not scored", A_BANDS, (rate(), 5000, 3), (pct(200), 5000, None))
# A averages on and just below each band start: a share of the higher rating, one hundredth of a percent apart.
for low in (1, 2, 3, 4):
    for share in (5101, 5100, 5099):
        card("A, %d and %d with %d on the higher" % (low, low + 1, share), A_BANDS, (rate(), 10000 - share, low), (rate(), share, low + 1))
        card("A, %d and %d, higher first, %d" % (low, low + 1, share), A_BANDS, (rate(), share, low + 1), (rate(), 10000 - share, low))
# B on a band start, and the figures where decimal arithmetic would answer differently.
card("B, lower is better, 110 against 100", B_BANDS, (LESS, 10000, 110))
card("B, 15% and 85%", B_BANDS, (pct(10), 1500, 9), (LESS10, 8500, 11))
for start in (60, 90, 110, 130):
    for actual in (start - 0.01, start, start + 0.01):
        card("B, %s on a target of 100" % actual, B_BANDS, (pct(100), 10000, actual))
card("B, below the first band", [50, 60, 90, 110, 130], (pct(100), 10000, 49))
card("A, below the first band", [2, 2.51, 3, 3.51, 4.51], (rate(), 10000, 1))

# The band lookup on its own, at every start of both frameworks: on it, the computer's last digit either side, just inside
# and just outside 9 decimals, and truly below.
starts = []
for minima in (A_BANDS, B_BANDS):
    named = list(zip(("UA", "BE", "ME", "AE", "OU"), minima))
    for low in minima:
        for value in (low, math.nextafter(low, -math.inf), math.nextafter(low, math.inf),
                      *(low + side * gap for gap in (1e-10, 4e-10, 6e-10, 1e-9, 1e-8, 1e-6, 0.01) for side in (-1, 1)),
                      *([89.99999999949997] if low == 90 else [])):  # just under a tie: a direct numeric cast rounds it up
            starts.append({"minima": minima, "start": low, "value": value, "band": ns["_band_score_floor"](named, value)})

json.dump({"commit": commit, "scoring": scoring, "scales": scales, "overall": overall, "bands": starts}, sys.stdout,
          separators=(",", ":"))
