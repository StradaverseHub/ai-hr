"""Mid-Year slice 9: midyear-kpi-import-columns.ts equals OneHR's KPI_TARGETS_IMPORT_COLUMNS (app.py at cc994df2)."""
import ast
import json
import os
import re
import subprocess
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..", "..", "..")
TS = os.path.join(ROOT, "packs", "performance", "onehr", "midyear-kpi-import-columns.ts")
ONEHR = os.environ.get("ONEHR_CHECKOUT", os.path.join(ROOT, "..", "..", "leadership-360-staging"))


def onehr_columns():
    src = subprocess.run(["git", "-C", ONEHR, "show", "cc994df2:app.py"], check=True, capture_output=True, text=True).stdout
    for node in ast.parse(src).body:
        if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == "KPI_TARGETS_IMPORT_COLUMNS" for t in node.targets):
            return list(ast.literal_eval(node.value))
    raise AssertionError("KPI_TARGETS_IMPORT_COLUMNS not found")


def ts_columns(text):
    body = re.search(r"KPI_TARGETS_IMPORT_COLUMNS = (\[.*?\]) as const", text, re.S).group(1)
    return json.loads(body.replace("'", '"'))


class Columns(unittest.TestCase):
    def test_equal(self):
        with open(TS, encoding="utf-8") as fh:
            self.assertEqual(ts_columns(fh.read()), onehr_columns())

    def test_mutation_caught(self):
        # falsify: dropping Focus (the old 17-column list) must differ from OneHR
        with open(TS, encoding="utf-8") as fh:
            cols = ts_columns(fh.read())
        self.assertNotEqual([c for c in cols if c != "Focus"], onehr_columns())


if __name__ == "__main__":
    unittest.main()
