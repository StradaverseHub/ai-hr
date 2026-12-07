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

import base64  # noqa: F401  (declared modules are imported here, before the guard is on)
import codecs  # noqa: F401
import datetime
import encodings.rot_13  # noqa: F401  (codecs.decode(t, "rot13") looks the codec up lazily: load it outside the guard)
import re
import time  # noqa: F401  (imported here so _cached_import can hand it to datetime.strftime)
import unicodedata  # noqa: F401

from parity_extract import ALLOWED_BUILTINS, declared_aliases, declared_modules, declared_names, load_targets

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


_CACHED_IMPORTS = frozenset({"time"})


def _import_for(declared):
    """The sandbox's __import__: `import unicodedata as _ud` inside a target gets the restricted namespace of a
    declared module (only its declared attributes); C code's lookup of `time` gets that module; nothing else."""
    def _imp(name, *_a, **_k):
        if name in declared:
            return declared[name]
        if name in _CACHED_IMPORTS and name in sys.modules:
            return sys.modules[name]
        raise OutsideWorldRefused("import of %r refused in the sandbox" % (name,))
    return _imp


_cached_import = _import_for({})


def load(manifest, overrides=None):
    """Namespace of the manifest's definitions. `overrides` maps an entry name to replacement source (used only by
    the falsification tests to run a mutated copy)."""
    overrides = overrides or {}
    safe_builtins = {n: getattr(builtins, n) for n in ALLOWED_BUILTINS if hasattr(builtins, n)}
    # datetime.strftime looks up `time` through the frame's __import__ (C code, not the extracted source): hand back
    # only that already-imported module, refuse every other name.
    ns = {"__builtins__": safe_builtins, "__name__": "onehr_extracted"}
    names = {e["name"] for e in manifest["entries"]}
    # Declared modules: a namespace holding ONLY the declared attributes of an already-imported pure module.
    modules = (manifest.get("declared") or {}).get("modules") or declared_modules(load_targets())
    spaces = {}
    for mod, attrs in modules.items():
        real = sys.modules[mod] if mod in sys.modules else __import__(mod)
        spaces[mod] = ns[mod] = types.SimpleNamespace(**{a: getattr(real, a) for a in attrs})
    # Aliases (`import re as _re_screen`): the same restricted namespace under the alias name.
    aliases = (manifest.get("declared") or {}).get("aliases")
    for alias, mod in (aliases if aliases is not None else declared_aliases(load_targets())).items():
        ns[alias] = spaces[mod]
    safe_builtins["__import__"] = _import_for(spaces)
    # Declared bare names (`timedelta` from `from datetime import timedelta`): exactly that attribute, nothing else.
    for name, dotted in ((manifest.get("declared") or {}).get("names") or {}).items():
        mod, attr = dotted.rsplit(".", 1)
        ns[name] = getattr(sys.modules[mod] if mod in sys.modules else __import__(mod), attr)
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


def decode_arg(v):
    """Case inputs are JSON. {"$datetime": "2026-12-07T08:00:00"} becomes a naive datetime (what OneHR's _utc_now gives);
    lists and dicts are decoded inside."""
    if isinstance(v, dict):
        if set(v) == {"$datetime"}:
            return datetime.datetime.fromisoformat(v["$datetime"])
        return {k: decode_arg(x) for k, x in v.items()}
    if isinstance(v, list):
        return [decode_arg(x) for x in v]
    return v


def call(ns, fn, args):
    """Run one case. A compiled-pattern constant (`_ASK_LEAK_RE`) is a case too: whether it finds a match."""
    args = [decode_arg(a) for a in args]
    with no_outside_world():
        target = ns[fn]
        if isinstance(target, re.Pattern):
            return target.search(*args) is not None
        return target(*args)
