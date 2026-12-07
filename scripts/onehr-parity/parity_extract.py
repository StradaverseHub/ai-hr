#!/usr/bin/env python3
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

EXTRACTOR_VERSION = "1.1.0"
HERE = os.path.dirname(os.path.abspath(__file__))
TARGETS_PATH = os.path.join(HERE, "targets.json")

# The only builtins an extracted function may read. Anything that can reach the outside world (open, exec, eval,
# __import__, input, print, compile, globals) is absent on purpose.
ALLOWED_BUILTINS = frozenset({
    "abs", "all", "any", "bool", "dict", "enumerate", "float", "frozenset", "int", "isinstance", "len", "list",
    "max", "min", "range", "reversed", "round", "set", "sorted", "str", "sum", "tuple", "zip",
    "ValueError", "TypeError", "KeyError", "IndexError", "ZeroDivisionError", "None", "True", "False",
})


def declared_modules(targets):
    """targets.json "modules": {module: [attribute, ...]}. A target may read only those attributes of those modules
    (math.floor, json.loads: pure, no I/O); the sandbox binds a namespace holding exactly them."""
    return {m: list(a) for m, a in (targets.get("modules") or {}).items()}


def declared_stubs(targets):
    """targets.json "stubs": app functions a target may NAME but never run (e.g. get_thresholds, which reads the
    database). The sandbox binds each to a stub that raises, so a case reaching one fails loudly."""
    return list(targets.get("stubs") or [])


class ExtractError(Exception):
    pass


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


def free_names(node):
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
        if isinstance(sub, (ast.Import, ast.ImportFrom)):
            raise ExtractError("import inside a target: not pure")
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
        _PARSED.clear()  # hold one source only
        _PARSED[key] = ast.parse(text, filename=file)
    return _PARSED[key]


def extract(src_bytes, sha, file="app.py", targets=None, only=None):
    """Pure: source bytes in, manifest dict out. Raises ExtractError on a missing, duplicate or impure target.
    `only` limits which targets are recorded (all targets stay known names); drift.py uses it per target."""
    targets = targets or load_targets()
    text = src_bytes.decode("utf-8")
    tree = _parse(text, file)
    funcs, consts = {}, {}
    for node in tree.body:
        if isinstance(node, ast.FunctionDef):
            funcs.setdefault(node.name, []).append(node)
        elif isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            consts.setdefault(node.targets[0].id, []).append(node)
        elif isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Tuple) \
                and all(isinstance(e, ast.Name) for e in node.targets[0].elts):
            # `TC_LADDER_BOTTOM, TC_LADDER_TOP = 12, 20`: each name maps to the whole statement.
            for e in node.targets[0].elts:
                consts.setdefault(e.id, []).append(node)

    fn_names = targets["scorers"] + targets["helpers"]
    modules, stubs = declared_modules(targets), declared_stubs(targets)
    known = set(fn_names) | set(targets["constants"]) | set(modules) | set(stubs)
    entries = []

    def record(kind, name, node, role):
        names = free_names(node)
        unknown = [n for n in names if n not in known and n not in ALLOWED_BUILTINS]
        if unknown:
            raise ExtractError("%s reads %s, which is neither a target nor an allowed builtin" % (name, unknown))
        for sub in ast.walk(node):
            if isinstance(sub, ast.Name) and sub.id in modules:
                # A module may only be read as module.<declared attribute>; never passed around whole.
                parent_ok = any(isinstance(p, ast.Attribute) and p.value is sub and p.attr in modules[sub.id]
                                for p in ast.walk(node))
                if not parent_ok:
                    raise ExtractError("%s reads %s other than through its declared attributes %s"
                                       % (name, sub.id, modules[sub.id]))
        entries.append({
            "name": name, "kind": kind, "role": role, "file": file,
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
        found = funcs.get(name, [])
        if len(found) != 1:
            # A later `def` silently wins in Python, so two definitions is an error, not a choice.
            raise ExtractError("%s: expected exactly one top-level def, found %d" % (name, len(found)))
        record("function", name, found[0], "scorer" if name in targets["scorers"] else "helper")
    for name in targets["constants"]:
        if only is not None and name not in only:
            continue
        found = consts.get(name, [])
        if len(found) != 1:
            raise ExtractError("%s: expected exactly one top-level assignment, found %d" % (name, len(found)))
        node = found[0]
        # A constant must be a literal (names of other target constants allowed): no calls, no comprehensions.
        for sub in ast.walk(node.value):
            if isinstance(sub, (ast.Call, ast.Lambda, ast.ListComp, ast.DictComp, ast.SetComp, ast.GeneratorExp,
                                ast.Attribute, ast.Subscript)):
                raise ExtractError("%s: not a literal table (%s)" % (name, type(sub).__name__))
        record("constant", name, node, "constant")

    # Constants first (source order), then functions (source order): the order the sandbox executes them in.
    entries.sort(key=lambda e: (e["kind"] != "constant", e["line"]))
    now_myt = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8)))
    return {
        "provenance": {
            "onehrCommit": sha,
            "file": file,
            "fileSha256": hashlib.sha256(src_bytes).hexdigest(),
            "extractorVersion": EXTRACTOR_VERSION,
            "extractedAtMYT": now_myt.replace(microsecond=0).isoformat(),
            "method": "Python ast.parse of the source text only; OneHR is never imported, compiled whole or run.",
        },
        "declared": {"modules": modules, "stubs": stubs},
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
    manifest = extract(read_source(args.repo, args.sha, args.source, targets["file"]), args.sha, targets["file"],
                       targets)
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
