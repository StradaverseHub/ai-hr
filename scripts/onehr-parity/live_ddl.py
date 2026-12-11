"""OneHR's LIVE schema for the oracles: the real `SCHEMA` literal and the real `_ensure_runtime_schema()` of app.py at the pinned
commit, run on an empty file database exactly as OneHR's boot does (init_db then the migration), then handed out as a fresh in-memory
copy per case with PRAGMA foreign_keys=ON (as get_db sets it). Nothing here is hand-written DDL: the top-level names the migration
reads (its seed constants and helper defs) are picked from app.py by their own dependency closure and run as written.
Slices 2, 3b-1 and 3b-2 still use their hand-written subsets; only 3b-3 part 2a onward uses this (checked before the merge).
"""
import ast
import builtins
import os
import sqlite3
import tempfile
import types

_STATE = {"src": None, "bytes": None}


def set_source(app_text):
    if _STATE["src"] != app_text:
        _STATE["src"], _STATE["bytes"] = app_text, None


def _closure(tree, roots):
    """Every top-level statement that binds a name the migration reads, however many times the name is rebound (the KB bodies are
    built up by `X = X_BEFORE + (...)` chains), taken together with the names those statements read."""
    top = {}
    for n in tree.body:
        if isinstance(n, ast.FunctionDef):
            top.setdefault(n.name, []).append(n)
        elif isinstance(n, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
            ts = n.targets if isinstance(n, ast.Assign) else [n.target]
            for t in ts:
                if isinstance(t, ast.Name):
                    top.setdefault(t.id, []).append(n)
    need, i = list(roots), 0
    while i < len(need):
        for node in top[need[i]]:
            for x in ast.walk(node):
                if isinstance(x, ast.Name) and x.id in top and x.id not in need:
                    need.append(x.id)
        i += 1
    return top, need


def _build_bytes():
    src = _STATE["src"]
    if src is None:
        raise RuntimeError("live_ddl.set_source(app.py text) first")
    tree = ast.parse(src)
    top, need = _closure(tree, ["SCHEMA", "_ensure_runtime_schema"])
    need = [n for n in need if n != "app"]
    nodes = sorted({id(x): x for n in need for x in top[n]}.values(), key=lambda n: n.lineno)
    lines = src.split("\n")
    code = "\n".join("\n".join(lines[n.lineno - 1:n.end_lineno]) for n in nodes)
    d = tempfile.mkdtemp(prefix="live-ddl-")
    path = os.path.join(d, "live.db")
    log = types.SimpleNamespace(**{k: (lambda *a, **kw: None) for k in ("info", "warning", "error", "exception", "debug")})
    ns = {"__builtins__": builtins, "__file__": os.path.join(d, "app.py"), "sqlite3": sqlite3, "os": os, "app": types.SimpleNamespace(logger=log)}
    exec(compile(code, "app.py@live", "exec"), ns)
    ns["DB_PATH"] = path
    c = sqlite3.connect(path)
    c.executescript(ns["SCHEMA"])      # init_db
    c.commit()
    c.close()
    ns["_ensure_runtime_schema"]()     # the boot migration
    if ns.get("SCHEMA_ERROR"):
        raise RuntimeError("live migration failed: %s" % ns["SCHEMA_ERROR"])
    c = sqlite3.connect(path)
    c.execute("PRAGMA journal_mode=DELETE")
    data = c.serialize()
    c.close()
    for f in os.listdir(d):
        os.remove(os.path.join(d, f))
    os.rmdir(d)
    return data


def connect():
    """A fresh in-memory copy of the live schema (and the migration's own seed rows), foreign keys ON."""
    if _STATE["bytes"] is None:
        _STATE["bytes"] = _build_bytes()
    db = sqlite3.connect(":memory:")
    db.deserialize(_STATE["bytes"])
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    return db
