#!/usr/bin/env python3.11
"""AST-only extractor for OneHR's pure scoring and rule functions (ai-hr rewrite, P1 slice 1).

It reads OneHR's source as TEXT (from a file, or `git show <sha>:<file>` read-only), parses it with `ast` and records,
for each target in targets.json: name, file, line, end line, signature, the SHA256 of its normalised AST (docstring
removed, positions dropped), the SHA256 of its exact source segment, the free names it reads, and the segment itself.

It never imports, compiles or runs OneHR. Purity is checked statically: a target may read only its own arguments and
locals, other targets, and ALLOWED_BUILTINS; anything else (a db handle, request, open, a module) is refused.

Usage:
  parity_extract.py --repo <OneHR checkout> --sha <commit> [--out parity-manifest.json]
  parity_extract.py --source <path to app.py> --sha <label> [--out ...]
"""
import argparse
import ast
import builtins
import datetime
import hashlib
import json
import os
import subprocess
import sys

EXTRACTOR_VERSION = "1.3.0"
HERE = os.path.dirname(os.path.abspath(__file__))
TARGETS_PATH = os.path.join(HERE, "targets.json")

# The only builtins an extracted function may read. Anything that can reach the outside world (open, exec, eval,
# __import__, input, print, compile, globals) is absent on purpose.
ALLOWED_BUILTINS = frozenset({
    "abs", "all", "any", "bool", "dict", "enumerate", "float", "format", "frozenset", "int", "isinstance", "len",
    "list", "max", "min", "next", "range", "reversed", "round", "set", "sorted", "str", "sum", "tuple", "zip",
    "ValueError", "TypeError", "KeyError", "IndexError", "ZeroDivisionError", "Exception", "None", "True", "False",
})


def declared_modules(targets):
    """targets.json "modules": {module: [attribute, ...]}. A target may read only those attributes of those modules
    (math.floor, json.loads: pure, no I/O); the sandbox binds a namespace holding exactly them."""
    return {m: list(a) for m, a in (targets.get("modules") or {}).items()}


def declared_aliases(targets):
    """targets.json "aliases": {name: module}: a module-level `import re as _re_screen` in OneHR. The alias is read
    exactly like the module (only its declared attributes) and the sandbox binds the same restricted namespace."""
    out = dict(targets.get("aliases") or {})
    mods = declared_modules(targets)
    for a, m in out.items():
        if m not in mods:
            raise ExtractError("alias %s names %s, which is not a declared module" % (a, m))
    return out


def module_map(targets):
    """{name a target may read as a module: the declared module}: each declared module and each alias."""
    out = {m: m for m in declared_modules(targets)}
    out.update(declared_aliases(targets))
    return out


def declared_stubs(targets):
    """targets.json "stubs": app functions a target may NAME but never run (e.g. get_thresholds, which reads the
    database). The sandbox binds each to a stub that raises, so a case reaching one fails loudly."""
    return list(targets.get("stubs") or [])


def declared_names(targets):
    """targets.json "names": {name: "module.attribute"}: a bare name a target reads that OneHR imported from a pure
    module (`from datetime import timedelta`). The sandbox binds exactly that attribute."""
    return dict(targets.get("names") or {})


def file_of(targets, name):
    """The source file a target lives in: targets.json "fileOf" {name: file}, else the default "file"."""
    return (targets.get("fileOf") or {}).get(name, targets["file"])


def source_files(targets):
    """Every source file the targets come from, the default file first."""
    out = [targets["file"]]
    for f in (targets.get("fileOf") or {}).values():
        if f not in out:
            out.append(f)
    return out


# The calls a constant may make: building a frozen table from literals, never reading anything.
_CONST_BUILTIN_CALLS = frozenset({"frozenset", "set", "tuple"})


def _literal_ok(node, modules, mmap=None):
    """A constant's value may be literals, other target constants, `frozenset(...)` / `set` / `tuple` of literals,
    `"words".split()`, and `re.compile(<literal pattern>, <re flags>)` when `re` declares compile and the flags. No
    comprehension, lambda, subscript or any other call or attribute."""
    mmap = mmap if mmap is not None else {m: m for m in modules}
    if isinstance(node, (ast.Constant, ast.Name)):
        return True
    if isinstance(node, ast.ListComp):
        # `[re.compile(p_, <flags>) for p_ in A + B]`: a pattern list compiled from literal pattern constants. One
        # generator, no condition, the element is re.compile of the loop name and literal flags, nothing else.
        if len(node.generators) != 1:
            return False
        g = node.generators[0]
        e = node.elt
        return not g.ifs and not g.is_async and isinstance(g.target, ast.Name) \
            and _names_sum(g.iter) and isinstance(e, ast.Call) and not e.keywords and _is_re_compile(e.func, modules, mmap) \
            and e.args and isinstance(e.args[0], ast.Name) and e.args[0].id == g.target.id \
            and all(_literal_ok(a, modules, mmap) for a in e.args[1:])
    if isinstance(node, (ast.Tuple, ast.List, ast.Set)):
        return all(_literal_ok(e, modules, mmap) for e in node.elts)
    if isinstance(node, ast.Dict):
        return all(k is not None and _literal_ok(k, modules, mmap) for k in node.keys) and \
            all(_literal_ok(v, modules, mmap) for v in node.values)
    if isinstance(node, ast.UnaryOp):
        return _literal_ok(node.operand, modules, mmap)
    if isinstance(node, ast.BinOp):
        return _literal_ok(node.left, modules, mmap) and _literal_ok(node.right, modules, mmap)
    if isinstance(node, ast.Attribute):
        # re.I, re.S: a declared attribute of a declared module.
        return isinstance(node.value, ast.Name) and node.attr in modules.get(mmap.get(node.value.id), ())
    if isinstance(node, ast.Call):
        if node.keywords:
            return False
        f = node.func
        if isinstance(f, ast.Name) and f.id in _CONST_BUILTIN_CALLS:
            return all(_literal_ok(a, modules, mmap) for a in node.args)
        if isinstance(f, ast.Attribute) and f.attr == "split" and isinstance(f.value, ast.Constant) \
                and isinstance(f.value.value, str):
            return all(isinstance(a, ast.Constant) for a in node.args)
        if isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) and f.value.id == "str" \
                and f.attr == "maketrans" and len(node.args) == 1 and isinstance(node.args[0], ast.Dict):
            # str.maketrans({literal: literal}): a translate table, built from literals only.
            return _literal_ok(node.args[0], modules, mmap)
        if _is_re_compile(f, modules, mmap) and node.args \
                and isinstance(node.args[0], ast.Constant) and isinstance(node.args[0].value, str):
            return all(_literal_ok(a, modules, mmap) for a in node.args[1:])
    return False


def _is_re_compile(f, modules, mmap):
    return isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) and mmap.get(f.value.id) == "re" \
        and f.attr == "compile" and "compile" in modules.get("re", ())


def _names_sum(node):
    """A Name, or Names joined with +: the iterable of a compiled pattern list."""
    if isinstance(node, ast.Name):
        return True
    return isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add) and _names_sum(node.left) \
        and _names_sum(node.right)


class ExtractError(Exception):
    pass


def read_sources(repo=None, sha=None, targets=None, sources=None):
    """{file: bytes} for every file the targets come from. `sources` maps a file to a local path to read instead."""
    targets = targets or load_targets()
    return {f: read_source(repo, sha, (sources or {}).get(f), f) for f in source_files(targets)}


def read_source(repo=None, sha=None, source=None, file="app.py"):
    """Source bytes, read-only. With --repo, `git show` (never checkout, never switch a branch)."""
    if source:
        with open(source, "rb") as fh:
            return fh.read()
    out = subprocess.run(["git", "-C", repo, "show", "%s:%s" % (sha, file)], check=True, capture_output=True)
    return out.stdout


def _strip_docstring(node):
    body = list(node.body)
    if body and isinstance(body[0], ast.Expr) and isinstance(getattr(body[0], "value", None), ast.Constant) \
            and isinstance(body[0].value.value, str):
        body = body[1:]
    clone = ast.FunctionDef(name=node.name, args=node.args, body=body, decorator_list=node.decorator_list,
                            returns=node.returns, type_comment=None, type_params=getattr(node, "type_params", []))
    return clone


def ast_sha256(node):
    """Hash of the normalised AST: docstring removed, line / column positions dropped. Comments and formatting do
    not change it; any change to logic does."""
    if isinstance(node, ast.FunctionDef):
        node = _strip_docstring(node)
    return hashlib.sha256(ast.dump(node, include_attributes=False).encode("utf-8")).hexdigest()


def free_names(node, modules=None):
    """Names a definition reads that it does not bind itself (arguments, assignments, loop targets, comprehensions)."""
    bound, read = set(), set()
    if isinstance(node, ast.FunctionDef):
        a = node.args
        for arg in a.posonlyargs + a.args + a.kwonlyargs + ([a.vararg] if a.vararg else []) + \
                ([a.kwarg] if a.kwarg else []):
            bound.add(arg.arg)
    for sub in ast.walk(node):
        if isinstance(sub, (ast.Global, ast.Nonlocal)):
            raise ExtractError("global / nonlocal statement: not pure")
        if isinstance(sub, ast.ImportFrom) or (isinstance(sub, ast.Import) and any(
                a.name not in (modules or {}) for a in sub.names)):
            raise ExtractError("import inside a target: not pure (only a declared module may be imported)")
        if isinstance(sub, ast.Import):
            # `import unicodedata as _ud` of a declared module binds a local module name (checked like the module).
            for a in sub.names:
                bound.add(a.asname or a.name)
        if isinstance(sub, (ast.FunctionDef, ast.Lambda)) and sub is not node:
            # A nested def (e.g. a local clean() helper) binds its own name; its body is walked like the rest.
            if isinstance(sub, ast.FunctionDef):
                bound.add(sub.name)
        if isinstance(sub, ast.Name):
            (bound if isinstance(sub.ctx, (ast.Store, ast.Del)) else read).add(sub.id)
        elif isinstance(sub, ast.arg):
            bound.add(sub.arg)
    return sorted(read - bound)


def signature(node):
    return "%s(%s)" % (node.name, ast.unparse(node.args))


_PARSED = {}


def _parse(text, file):
    """ast.parse is the slow step on a 12 MB app.py; extract() never mutates the tree, so one parse per source."""
    key = (hashlib.sha256(text.encode("utf-8")).hexdigest(), file)
    if key not in _PARSED:
        if len(_PARSED) >= 4:  # one commit's files, base and head: a few sources at most
            _PARSED.clear()
        _PARSED[key] = ast.parse(text, filename=file)
    return _PARSED[key]


def extract(src_bytes, sha, file="app.py", targets=None, only=None):
    """Pure: source bytes in, manifest dict out. Raises ExtractError on a missing, duplicate or impure target.
    `only` limits which targets are recorded (all targets stay known names); drift.py uses it per target."""
    targets = targets or load_targets()
    # One file as bytes (the default file, or `file`), or {file: bytes} for targets spread over several files.
    sources = dict(src_bytes) if isinstance(src_bytes, dict) else {file or targets["file"]: src_bytes}
    texts, funcs, consts = {}, {}, {}
    for fname, raw in sources.items():
        text = texts[fname] = raw.decode("utf-8")
        tree = _parse(text, fname)
        for node in tree.body:
            if isinstance(node, ast.FunctionDef):
                funcs.setdefault((fname, node.name), []).append(node)
            elif isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
                consts.setdefault((fname, node.targets[0].id), []).append(node)
            elif isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Tuple) \
                    and all(isinstance(e, ast.Name) for e in node.targets[0].elts):
                # `TC_LADDER_BOTTOM, TC_LADDER_TOP = 12, 20`: each name maps to the whole statement.
                for e in node.targets[0].elts:
                    consts.setdefault((fname, e.id), []).append(node)

    fn_names = targets["scorers"] + targets["helpers"]
    modules, stubs, names = declared_modules(targets), declared_stubs(targets), declared_names(targets)
    aliases, mmap = declared_aliases(targets), module_map(targets)
    known = set(fn_names) | set(targets["constants"]) | set(mmap) | set(stubs) | set(names)
    entries = []

    def where(name):
        f = file_of(targets, name)
        if f not in sources:
            raise ExtractError("%s lives in %s, whose source was not given" % (name, f))
        return f

    def record(kind, name, node, role, fname):
        text = texts[fname]
        names = free_names(node, modules)
        local = dict(mmap)
        for sub in ast.walk(node):
            if isinstance(sub, ast.Import):
                local.update({a.asname or a.name: a.name for a in sub.names})
        unknown = [n for n in names if n not in known and n not in ALLOWED_BUILTINS]
        if unknown:
            raise ExtractError("%s reads %s, which is neither a target nor an allowed builtin" % (name, unknown))
        for sub in ast.walk(node):
            if isinstance(sub, ast.Name) and sub.id in local:
                # A module (or its alias) may only be read as module.<declared attribute>; never passed around whole.
                attrs = modules[local[sub.id]]
                parent_ok = any(isinstance(p, ast.Attribute) and p.value is sub and p.attr in attrs
                                for p in ast.walk(node))
                if not parent_ok:
                    raise ExtractError("%s reads %s other than through its declared attributes %s"
                                       % (name, sub.id, attrs))
        entries.append({
            "name": name, "kind": kind, "role": role, "file": fname,
            "line": node.lineno, "endLine": node.end_lineno,
            "signature": signature(node) if kind == "function" else None,
            "astSha256": ast_sha256(node),
            "sourceSha256": hashlib.sha256(ast.get_source_segment(text, node).encode("utf-8")).hexdigest(),
            "reads": [n for n in names if n in known],
            "source": ast.get_source_segment(text, node),
        })

    for name in fn_names:
        if only is not None and name not in only:
            continue
        fname = where(name)
        found = funcs.get((fname, name), [])
        if len(found) != 1:
            # A later `def` silently wins in Python, so two definitions is an error, not a choice.
            raise ExtractError("%s: expected exactly one top-level def, found %d" % (name, len(found)))
        record("function", name, found[0], "scorer" if name in targets["scorers"] else "helper", fname)
    for name in targets["constants"]:
        if only is not None and name not in only:
            continue
        fname = where(name)
        found = consts.get((fname, name), [])
        if len(found) != 1:
            raise ExtractError("%s: expected exactly one top-level assignment, found %d" % (name, len(found)))
        node = found[0]
        # A constant must be a literal table (other target constants allowed, plus the few pure builders
        # _literal_ok lists): no comprehension, no other call or attribute.
        if not _literal_ok(node.value, modules, mmap):
            bad = next((type(sub).__name__ for sub in ast.walk(node.value)
                        if isinstance(sub, (ast.Call, ast.Lambda, ast.ListComp, ast.DictComp, ast.SetComp,
                                            ast.GeneratorExp, ast.Attribute, ast.Subscript))), "expression")
            raise ExtractError("%s: not a literal table (%s)" % (name, bad))
        record("constant", name, node, "constant", fname)

    # Constants first (source order), then functions (source order): the order the sandbox executes them in.
    order = {f: i for i, f in enumerate(source_files(targets))}
    entries.sort(key=lambda e: (e["kind"] != "constant", order.get(e["file"], 99), e["line"]))
    now_myt = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    return {
        "provenance": {
            "onehrCommit": sha,
            "file": targets["file"],
            "fileSha256": hashlib.sha256(sources.get(targets["file"], b"")).hexdigest(),
            "files": {f: hashlib.sha256(b).hexdigest() for f, b in sources.items()},
            "extractorVersion": EXTRACTOR_VERSION,
            "extractedAtMYT": now_myt.replace(microsecond=0).isoformat(),
            "method": "Python ast.parse of the source text only; OneHR is never imported, compiled whole or run.",
        },
        "declared": {"modules": modules, "aliases": aliases, "stubs": stubs, "names": names},
        "entries": entries,
    }


def load_targets():
    with open(TARGETS_PATH) as fh:
        return json.load(fh)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--repo")
    ap.add_argument("--source")
    ap.add_argument("--sha", required=True)
    ap.add_argument("--out", default=os.path.join(HERE, "parity-manifest.json"))
    args = ap.parse_args(argv)
    if not (args.repo or args.source):
        ap.error("--repo or --source is required")
    targets = load_targets()
    srcs = read_sources(args.repo, args.sha, targets, {targets["file"]: args.source} if args.source else None)
    manifest = extract(srcs, args.sha, targets["file"], targets)
    with open(args.out, "w") as fh:
        json.dump(manifest, fh, indent=2, sort_keys=False)
        fh.write("\n")
    for e in manifest["entries"]:
        print("%-32s %-8s line %-6d ast %s" % (e["name"], e["kind"], e["line"], e["astSha256"][:12]))
    print("manifest -> %s (%d entries, file sha256 %s)" % (args.out, len(manifest["entries"]),
                                                          manifest["provenance"]["fileSha256"][:12]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
