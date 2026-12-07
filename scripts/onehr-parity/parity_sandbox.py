"""Run extracted OneHR definitions in isolation (ai-hr rewrite, P1 slice 1).

`load(manifest)` executes ONLY the manifest's recorded source segments, one definition at a time, in a fresh namespace
whose builtins are the extractor's ALLOWED_BUILTINS. A free name that is not a manifest entry is bound to a stub that
raises, so an extracted function can never reach an app global (db, request, settings).

`no_outside_world()` is the database guard: inside it, a Python audit hook refuses any sqlite3 connection, any open of
a file, any socket and any subprocess. It is installed around every execution of extracted code, and the tests prove
it refuses (falsified in tests/test_parity.py).
"""
import ast
import builtins
import contextlib
import sys

import types

from parity_extract import ALLOWED_BUILTINS, declared_modules, load_targets

_GUARD = {"on": False}
_REFUSED_EVENTS = ("sqlite3.connect", "open", "socket.connect", "socket.__new__", "subprocess.Popen", "os.system",
                   "import")
_HOOKED = {"done": False}


class OutsideWorldRefused(RuntimeError):
    pass


def _hook(event, args):
    if not _GUARD["on"]:
        return
    if event == "import":
        # Already-imported modules are fine; a NEW import inside extracted code is not.
        name = args[0] if args else ""
        if name and name not in sys.modules:
            raise OutsideWorldRefused("import of %r refused while extracted code runs" % (name,))
        return
    if event in _REFUSED_EVENTS:
        raise OutsideWorldRefused("%s refused while extracted code runs: %r" % (event, args[:1]))


@contextlib.contextmanager
def no_outside_world():
    if not _HOOKED["done"]:
        sys.addaudithook(_hook)
        _HOOKED["done"] = True
    _GUARD["on"] = True
    try:
        yield
    finally:
        _GUARD["on"] = False


def _stub(name):
    def refuse(*_a, **_k):
        raise OutsideWorldRefused("%s is not an extracted pure definition" % name)
    return refuse


def load(manifest, overrides=None):
    """Namespace of the manifest's definitions. `overrides` maps an entry name to replacement source (used only by
    the falsification tests to run a mutated copy)."""
    overrides = overrides or {}
    safe_builtins = {n: getattr(builtins, n) for n in ALLOWED_BUILTINS if hasattr(builtins, n)}
    ns = {"__builtins__": safe_builtins, "__name__": "onehr_extracted"}
    names = {e["name"] for e in manifest["entries"]}
    # Declared modules: a namespace holding ONLY the declared attributes of an already-imported pure module.
    modules = (manifest.get("declared") or {}).get("modules") or declared_modules(load_targets())
    for mod, attrs in modules.items():
        real = sys.modules[mod] if mod in sys.modules else __import__(mod)
        ns[mod] = types.SimpleNamespace(**{a: getattr(real, a) for a in attrs})
    with no_outside_world():
        for e in manifest["entries"]:
            src = overrides.get(e["name"], e["source"])
            tree = ast.parse(src)
            if len(tree.body) != 1:
                raise ValueError("%s: one definition expected" % e["name"])
            for free in e["reads"]:
                if free not in names:
                    ns.setdefault(free, _stub(free))
            exec(compile(tree, "<onehr:%s>" % e["name"], "exec"), ns)
    # Proof the app was not pulled in along the way.
    for mod in ("flask", "app", "onehr"):
        assert mod not in sys.modules, "%s was imported while loading extracted code" % mod
    assert "DB_PATH" not in ns and "get_db" not in ns, "an app database handle reached the sandbox"
    return ns


def call(ns, fn, args):
    with no_outside_world():
        return ns[fn](*args)
