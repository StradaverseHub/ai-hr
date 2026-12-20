"""Signing-job side of ADR-0185. Runs from the reviewed main/alpha workflow checkout, never candidate code.

Authenticates the worker-package-v1 bytes this run's package job uploaded, with the controller's own closed
format reader, and writes the canonical statement that the workflow then signs. Refuses outside the reviewed
route (repository, workflow, main/alpha ref, workflow_dispatch).

Usage: python3 -I -B scripts/bank-import-worker-statement.py PACKAGE_DIRECTORY CANDIDATE_SHA OUTPUT
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import time

root = Path(__file__).resolve().parents[1]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, root / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


fmt = load('worker_format', 'deploy/systemd/bank_import_worker_format.py')
stmt = load('worker_statement', 'deploy/systemd/bank_import_worker_statement_v1.py')


def main(argv, context):
    stmt.require(len(argv) == 3, 'usage: PACKAGE_DIRECTORY CANDIDATE_SHA OUTPUT')
    package, source, output = Path(argv[0]), argv[1], Path(argv[2])
    stmt.require(stmt.SHA1.fullmatch(source or '') is not None, 'exact candidate SHA required')
    names = sorted(item.name for item in package.iterdir())
    stmt.require(names == ['worker-manifest.json', 'worker-package.zip', 'worker-provenance.json'], 'closed artifact members required')
    archive = package / 'worker-package.zip'
    h = hashlib.sha256()
    with archive.open('rb') as stream:
        while block := stream.read(1024**2):
            h.update(block)
    manifest = fmt.inspect_archive(archive, source)
    raw_manifest = fmt.canonical(manifest)
    stmt.require((package / 'worker-manifest.json').read_bytes() == raw_manifest, 'artifact manifest differs from the archive')
    provenance = json.loads((package / 'worker-provenance.json').read_bytes())
    stmt.require(provenance.get('source') == source and provenance.get('archiveSha256') == h.hexdigest() and
                 provenance.get('manifestSha256') == fmt.digest(raw_manifest), 'artifact provenance differs from the archive')
    issued = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    raw = stmt.build(context, source=source, archive_sha256=h.hexdigest(), manifest_sha256=fmt.digest(raw_manifest),
                     lock_sha256=manifest['lockSha256'], package_sha256=manifest['packageSha256'], issued_at=issued)
    with output.open('xb') as stream:
        stream.write(raw)
    print(raw.decode().strip())


if __name__ == '__main__':
    try:
        main(sys.argv[1:], os.environ)
    except (ValueError, OSError) as error:
        print('Worker statement refused: ' + str(error), file=sys.stderr)
        sys.exit(1)
