"""Compares the hand-written schema subsets of Year-End slices 2, 3b-1 and 3b-2 with OneHR's LIVE schema (live_ddl.py, the real SCHEMA +
_ensure_runtime_schema at the pinned commit). Reports, per table: missing table, missing column, a column whose declared type, NOT NULL,
default or primary-key flag differs, and live NOT NULL columns without a default that the subset omits (a row the subset takes and the
live database refuses). Read-only: no fixture is written. Run on Python 3.11:  python3.11 scripts/onehr-parity/check_schema_subsets.py
"""
import os
import sqlite3
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import live_ddl  # noqa: E402
import slice_a  # noqa: E402
import yearend_2  # noqa: E402
import yearend_3b1  # noqa: E402
import yearend_3b2  # noqa: E402

SUBSETS = (("yearend_2 (slice 2)", yearend_2.SCHEMA), ("yearend_3b1", yearend_3b1.EXTRA_SCHEMA), ("yearend_3b2", yearend_3b2.EXTRA_SCHEMA))


def cols(db, table):
    return {r[1]: {"type": (r[2] or "").upper(), "notnull": r[3], "dflt": r[4], "pk": r[5]} for r in db.execute("PRAGMA table_info(%s)" % table)}


def main():
    repo = os.environ.get("ONEHR_REPO", slice_a.DEFAULT_REPO)
    slice_a.require_python_pin("check_schema_subsets")
    live_ddl.set_source(slice_a.git_show(repo, yearend_3b1.SHA, "app.py"))
    live = live_ddl.connect()
    bad = 0
    for name, schema in SUBSETS:
        own = sqlite3.connect(":memory:")
        own.executescript(schema.replace("REFERENCES", "-- REFERENCES") if False else schema) if name != "yearend_3b2" else None
        sub = sqlite3.connect(":memory:")
        if name == "yearend_3b2":   # 3b-2's tables read 3b-1's: load them first, check only 3b-2's own
            sub.executescript(yearend_3b1.EXTRA_SCHEMA)
        before = {r[0] for r in sub.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        sub.executescript(schema)
        for (t,) in sub.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").fetchall():
            if t in before:
                continue
            c, l = cols(sub, t), cols(live, t)
            if not l:
                print("%s: table %s is NOT in the live schema" % (name, t)); bad += 1; continue
            for k, v in c.items():
                if k not in l:
                    print("%s: %s.%s is NOT a live column" % (name, t, k)); bad += 1; continue
                lv = l[k]
                if v["type"] != lv["type"]:
                    print("%s: %s.%s type %r, live %r" % (name, t, k, v["type"], lv["type"])); bad += 1
                if v["pk"] != lv["pk"]:
                    print("%s: %s.%s pk %s, live %s" % (name, t, k, v["pk"], lv["pk"])); bad += 1
                if v["notnull"] != lv["notnull"]:
                    print("%s: %s.%s notnull %s, live %s" % (name, t, k, v["notnull"], lv["notnull"])); bad += 1
                if (v["dflt"] or None) != (lv["dflt"] or None):
                    print("%s: %s.%s default %r, live %r" % (name, t, k, v["dflt"], lv["dflt"])); bad += 1
            for k, lv in l.items():
                if k not in c and lv["notnull"] and lv["dflt"] is None and not lv["pk"]:
                    print("%s: live %s.%s is NOT NULL with no default; the subset omits it" % (name, t, k)); bad += 1
            # unique constraints / indexes on the live table the subset lacks
            li = {tuple(r2[2] for r2 in live.execute("PRAGMA index_info(%s)" % r[1])) for r in live.execute("PRAGMA index_list(%s)" % t) if r[2]}
            si = {tuple(r2[2] for r2 in sub.execute("PRAGMA index_info(%s)" % r[1])) for r in sub.execute("PRAGMA index_list(%s)" % t) if r[2]}
            if li != si:
                print("%s: %s unique sets: subset %s, live %s" % (name, t, sorted(si), sorted(li))); bad += 1
    print("%d difference(s)" % bad)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
