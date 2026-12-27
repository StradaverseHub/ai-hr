"""Passwordless staging worker upgrade (ADR-0185) controls. No root, live services, credentials or databases.

Real Ed25519 keys and the real ssh-keygen verifier; the reviewed format, installer and update modules run with
their paths redirected into a private temporary root. systemd and the managed drain/activate calls are fixtures:
the update flow itself has its own controls in bank-import-worker-upgrade-tests.py.
"""
import sys
sys.dont_write_bytecode = True
import contextlib
import getpass
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import shutil
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[2]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


fmt = load('fixture_fmt', 'deploy/systemd/bank_import_worker_format.py')
stmt = load('fixture_stmt', 'deploy/systemd/bank_import_worker_statement_v1.py')
update = load('fixture_update', 'deploy/systemd/bank_import_worker_upgrade_v1.py')
signed = load('fixture_signed', 'deploy/systemd/bank_import_worker_signed_upgrade_v1.py')
SSH_KEYGEN = Path('/usr/bin/ssh-keygen')
NEW = 'a' * 40
OLD = 'b' * 40
BUILD = 'fictionalBuild1'


def flags(argv):
    """Managed arguments are '--name=value' words (a build ID may start with '-')."""
    assert all(a.startswith('--') and '=' in a for a in argv), argv
    return dict(a.split('=', 1) for a in argv)
OLD_BUILD = 'fictionalBuild0'
INSTALL = '6d0118ef-0000-4000-8000-000000000001'
MACHINE = '0123456789abcdef0123456789abcdef'


def package(source, extra=b''):
    files = {'package.json': b'{"name":"fixture"}\n', 'pnpm-lock.yaml': b'lockfileVersion: 9\n', 'tsconfig.json': b'{}\n',
             'scripts/bank-import-runner.ts': b'export {};\n' + extra, 'node_modules/tsx/package.json': b'{}\n',
             'i18n/config.ts': b'export {};\n', 'localization/registry.ts': b'export {};\n'}
    directories = set()
    for path in files:
        parts = path.split('/')[:-1]
        for index in range(1, len(parts) + 1):
            directories.add('/'.join(parts[:index]))
    entries = [{'path': d, 'type': 'directory'} for d in directories]
    entries += [{'path': p, 'type': 'file', 'size': len(b), 'sha256': hashlib.sha256(b).hexdigest(), 'mode': 0o644} for p, b in files.items()]
    entries.sort(key=lambda row: row['path'])
    manifest = {'format': 1, 'kind': 'bank-import-worker-package-v1', 'source': source, 'runtime': fmt.RUNTIME,
                'lockSha256': hashlib.sha256(files['pnpm-lock.yaml']).hexdigest(),
                'packageSha256': hashlib.sha256(files['package.json']).hexdigest(), 'entries': entries}
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, 'w') as archive:
        archive.writestr('worker-manifest.json', fmt.canonical(manifest))
        for path, body in files.items():
            archive.writestr('payload/' + path, body)
    return buffer.getvalue(), manifest


def context(ref='refs/heads/alpha', **overrides):
    value = {'GITHUB_REPOSITORY': stmt.REPOSITORY, 'GITHUB_REPOSITORY_ID': str(stmt.REPOSITORY_ID),
             'GITHUB_WORKFLOW_REF': stmt.REPOSITORY + '/' + stmt.WORKFLOW + '@' + ref, 'GITHUB_REF': ref,
             'GITHUB_WORKFLOW_SHA': 'c' * 40, 'GITHUB_EVENT_NAME': 'workflow_dispatch', 'GITHUB_RUN_ID': '46500000001',
             'GITHUB_RUN_ATTEMPT': '1'}
    value.update(overrides)
    return value


def ssh(*argv, input=None):
    return subprocess.run([str(SSH_KEYGEN), *argv], input=input, capture_output=True, check=True)


class Host:
    """A private temporary staging layout. Every root-owned path of the helper is redirected into it."""

    def __init__(self, tmp):
        self.tmp = Path(tmp).resolve()  # Real staging paths have no symlinked ancestors (macOS /var is one).
        self.uid = os.getuid()
        self.user = getpass.getuser()
        t = self.tmp
        for d in ('etc/worker-upgrade', 'state/queue', 'inbox', 'opt/releases', 'opt/upgrades', 'app/.next', 'keys'):
            (t / d).mkdir(parents=True, exist_ok=True)
        for d in ('state/queue', 'inbox', 'keys'):
            os.chmod(t / d, 0o700)
        os.chmod(t / 'state', 0o755)
        self.key = t / 'keys/signer'
        ssh('-q', '-t', 'ed25519', '-N', '', '-C', 'fixture signer', '-f', str(self.key))
        public = (t / 'keys/signer.pub').read_text().split()
        (t / 'etc/worker-upgrade/allowed_signers').write_text(
            stmt.PRINCIPAL + ' namespaces="' + stmt.NAMESPACE + '" ' + public[0] + ' ' + public[1] + '\n')
        self.pins = {'format': 1, 'kind': signed.INSTALLATION_KIND, 'target': 'alpha-staging', 'machineId': MACHINE,
                     'deployUser': self.user, 'deployUid': self.uid}
        self.write_pins()
        (t / 'etc/machine-id').write_text(MACHINE + '\n')
        (t / 'state/queue/operations.lock').write_bytes(b'')
        os.chmod(t / 'state/queue/operations.lock', 0o600)
        (t / 'state/queue/coordinator.py').write_text(
            'import json,sys\n'
            'r=json.loads(sys.stdin.read());held=json.load(open(sys.argv[0][:-14]+"held.json"))\n'
            'if r.get("action")!="assert" or r.get("token")!=held["token"] or r.get("batch")!=held["batch"] or r.get("epoch")!=held["epoch"]:sys.exit(1)\n'
            'print(json.dumps({"protocol":"aihr-staging-queue/v1","releaseAuthorized":False,"batch":held["batch"],"epoch":held["epoch"],"candidate":held["candidate"],"phase":held["phase"]}))\n')
        self.held = {'token': 'fictional-token', 'batch': 'fictional-batch', 'epoch': 7, 'candidate': NEW, 'phase': 'arrived'}
        self.write_held()
        self.web(NEW, BUILD)
        self.archive, self.manifest = package(NEW)
        self.write_inbox()
        self.unit = t / 'etc/aihr-bank-import.service'
        self.env = t / 'etc/import-worker.env'
        self.env.write_text('DATABASE_URL="fictional"\n')
        self.installer = load('fixture_installer', 'deploy/systemd/bank_import_worker_installer_v2.py')
        self.base = self.installer
        b = self.base
        b.ROOT, b.UNIT, b.ENV, b.SOURCE = t / 'opt', self.unit, self.env, t / 'app'
        b.root_protected = self.owned
        b.command = self.command
        self.unit.write_text(b.service_unit(OLD))
        self.service_release = OLD  # the release systemd's loaded aihr-bank-import.service runs
        release = t / 'opt/releases' / OLD
        release.mkdir()
        (release / 'worker-install-v2.json').write_text(json.dumps(
            {'source': OLD, 'unitSha256': hashlib.sha256(self.unit.read_bytes()).hexdigest(),
             'selectedEnvironmentSha256': hashlib.sha256(self.env.read_bytes()).hexdigest(), 'serviceStable': True}))
        self.web_user = self.user
        self.calls = []
        self.helper = t / 'sbin/aihr-worker-upgrade'
        self.helper.parent.mkdir()
        self.helper.write_text('#!/usr/bin/python3 -IB\n')
        self.argv0 = str(self.helper)

    def receipted_release(self, source, pid=123):
        release = self.tmp / 'opt/releases' / source
        release.mkdir(exist_ok=True)
        (release / 'worker-install-v2.json').write_text(json.dumps(
            {'source': source, 'unitSha256': hashlib.sha256(self.base.service_unit(source).encode()).hexdigest(),
             'selectedEnvironmentSha256': hashlib.sha256(self.env.read_bytes()).hexdigest(), 'serviceStable': True,
             'workerPid': pid}))
        return release

    def activated(self):
        """Fixture of the reviewed activate's effect only: new unit, live service on the new release, receipt."""
        self.unit.write_text(self.base.service_unit(NEW))
        self.service_release = NEW
        self.receipted_release(NEW)

    def write_pins(self):
        (self.tmp / 'etc/worker-upgrade/installation.json').write_text(json.dumps(self.pins))

    def write_held(self):
        (self.tmp / 'state/queue/held.json').write_text(json.dumps(self.held))

    def web(self, source, build):
        for name in ('current', 'last-ok'):
            (self.tmp / 'state' / name).write_text('result=ok\nref=' + source + '\nbuild_id=' + build + '\n')

    def sign(self, statement_raw):
        path = self.tmp / 'inbox/worker-statement.json'
        path.write_bytes(statement_raw)
        sig = Path(str(path) + '.sig')
        if sig.exists():
            sig.unlink()
        ssh('-Y', 'sign', '-q', '-f', str(self.key), '-n', stmt.NAMESPACE, str(path))

    def statement(self, ref='refs/heads/alpha', source=NEW, archive=None, **overrides):
        archive = self.archive if archive is None else archive
        return stmt.build(context(ref, **overrides), source=source, archive_sha256=hashlib.sha256(archive).hexdigest(),
                          manifest_sha256=fmt.digest(fmt.canonical(self.manifest)), lock_sha256=self.manifest['lockSha256'],
                          package_sha256=self.manifest['packageSha256'],
                          issued_at=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()))

    def write_inbox(self, statement_raw=None):
        (self.tmp / 'inbox/worker-package.zip').write_bytes(self.archive)
        (self.tmp / 'inbox/lease.json').write_text(json.dumps(
            {'protocol': 'aihr-staging-queue/v1', 'batch': 'fictional-batch', 'epoch': 7, 'candidate': NEW,
             'token': 'fictional-token', 'releaseAuthorized': False}))
        self.sign(self.statement() if statement_raw is None else statement_raw)

    def owned(self, path, regular=False):
        info = Path(path).lstat()
        if info.st_uid != self.uid and not str(path).startswith('/usr/'):
            raise ValueError('fixture: unprotected ' + str(path))

    def command(self, argv, *, input=None, env=None, allow_failure=False):
        if argv[:2] == ['/usr/bin/systemctl', 'show'] and argv[2] == 'aihr.service':
            return SimpleNamespace(returncode=0, stdout='User=' + self.web_user + '\nWorkingDirectory=' + str(self.base.SOURCE) + '\n')
        if argv[:2] == ['/usr/bin/systemctl', 'show'] and argv[2] == 'aihr-bank-import.service':
            release = self.base.ROOT / 'releases' / self.service_release
            return SimpleNamespace(returncode=0, stdout='\n'.join([
                'User=' + self.base.USER, 'Group=' + self.base.USER, 'WorkingDirectory=' + str(release),
                'FragmentPath=' + str(self.unit), 'Environment=NODE_ENV=production AIHR_DB_PROCESS_ROLE=worker AIHR_DB_POOL_MAX=2',
                'EnvironmentFiles=' + str(self.env) + ' (ignore_errors=no)', 'Restart=on-failure', 'NeedDaemonReload=no',
                'MainPID=123', 'ActiveState=active', 'SubState=running', 'NRestarts=0']) + '\n')
        if argv[0] == str(SSH_KEYGEN):
            result = subprocess.run(argv, input=input, capture_output=True, text=True, cwd='/')
            if not allow_failure and result.returncode:
                raise ValueError('fixture verifier failed')
            return result
        raise AssertionError('unexpected command ' + repr(argv))

    @contextlib.contextmanager
    def patched(self):
        t = self.tmp
        names = {'CONFIG': t / 'etc/worker-upgrade', 'INSTALLATION': t / 'etc/worker-upgrade/installation.json',
                 'ALLOWED_SIGNERS': t / 'etc/worker-upgrade/allowed_signers', 'MACHINE_ID': t / 'etc/machine-id',
                 'PRODUCTION_MARKERS': (t / 'etc/runtime.env',), 'STATE': t / 'state', 'QUEUE': t / 'state/queue',
                 'COORDINATOR': t / 'state/queue/coordinator.py', 'OPERATIONS_LOCK': t / 'state/queue/operations.lock',
                 'INBOX': t / 'inbox', 'PYTHON': Path(sys.executable), 'CI_INSTALL_STORE': t / 'ci-builds'}
        def upgrade(argv, fmt_module, base, ci=None):
            self.calls.append(list(argv))
            if argv[0] == 'drain':  # The reviewed drain creates the attempt directory (fixture of its effect only).
                (base.ROOT / 'upgrades' / NEW).mkdir()
            if argv[0] == 'activate':
                self.activated()
        def healthy(base, source, build):
            records = [(t / 'state' / name).read_bytes() for name in ('current', 'last-ok')]
            return records
        with contextlib.ExitStack() as stack:
            for name, value in names.items():
                stack.enter_context(patch.object(signed, name, value))
            stack.enter_context(patch.object(signed.os, 'geteuid', return_value=0))
            stack.enter_context(patch.object(signed, 'HELPER', self.helper))
            stack.enter_context(patch.object(signed.sys, 'argv', [self.argv0]))
            stack.enter_context(patch.object(update, 'upgrade', side_effect=upgrade))
            stack.enter_context(patch.object(update, 'healthy_web_state', side_effect=healthy))
            yield

    def run(self, mode='upgrade'):
        with self.patched(), contextlib.redirect_stdout(io.StringIO()) as out:
            summary = signed.run([mode], fmt, self.base, update, stmt)
        return summary, out.getvalue()


class SignedUpgradeTests(unittest.TestCase):
    def setUp(self):
        self.scope = tempfile.TemporaryDirectory()
        self.host = Host(self.scope.name)

    def tearDown(self):
        self.scope.cleanup()

    def refused(self, pattern, mode='upgrade'):
        with self.assertRaisesRegex(ValueError, pattern):
            self.host.run(mode)
        self.assertEqual(self.host.calls, [], 'a refusal must happen before any drain or activation')

    # Positive controls: the reviewed flow, with every value derived by the helper.
    def test_signed_package_for_the_running_source_drains_then_activates_with_derived_arguments(self):
        prior_unit = hashlib.sha256(self.host.unit.read_bytes()).hexdigest()
        summary, out = self.host.run()
        self.assertEqual([call[0] for call in self.host.calls], ['drain', 'activate'])
        drain = flags(self.host.calls[0][1:])
        self.assertEqual(drain['--source'], NEW)
        self.assertEqual(drain['--previous-web-source'], NEW)
        self.assertEqual(drain['--previous-worker-source'], OLD)
        self.assertEqual(drain['--build-id'], BUILD)
        self.assertEqual(drain['--archive'], str(self.host.tmp / 'inbox/worker-package.zip'))
        self.assertEqual(drain['--archive-sha256'], hashlib.sha256(self.host.archive).hexdigest())
        self.assertEqual(drain['--unit-sha256'], prior_unit)
        self.assertEqual(drain['--worker-env-sha256'], hashlib.sha256(self.host.env.read_bytes()).hexdigest())
        self.assertEqual(self.host.calls[1][1:], self.host.calls[0][1:])
        record = json.loads((self.host.tmp / 'opt/upgrades' / NEW / 'signed-upgrade.json').read_bytes())
        self.assertEqual(record['statement']['source'], NEW)
        self.assertNotIn('fictional-token', json.dumps(record) + out)
        self.assertFalse(summary['releaseAuthorized'])
        self.assertEqual(self.host.env.read_text(), 'DATABASE_URL="fictional"\n', 'the worker environment is never written')

    def test_check_mode_admits_without_any_drain_or_activation(self):
        summary, out = self.host.run('check')
        self.assertEqual(self.host.calls, [])
        self.assertTrue(json.loads(out)['admitted'])
        self.assertFalse((self.host.tmp / 'opt/upgrades' / NEW).exists())
        self.assertEqual(list((self.host.tmp / 'opt/signed-upgrade-work').iterdir()), [], 'private snapshot removed')

    def test_main_ref_is_admitted(self):
        self.host.sign(self.host.statement('refs/heads/main', GITHUB_WORKFLOW_REF=stmt.REPOSITORY + '/' + stmt.WORKFLOW + '@refs/heads/main'))
        self.host.run('check')

    def test_resumes_only_its_own_complete_drain(self):
        operation = self.host.tmp / 'opt/upgrades' / NEW
        operation.mkdir()
        (operation / 'authenticated-worker.zip').write_bytes(self.host.archive)
        (operation / 'release').mkdir()
        (operation / 'drained.json').write_text('{}')
        self.host.run()
        self.assertEqual([call[0] for call in self.host.calls], ['activate'])

    def test_refuses_any_other_existing_attempt(self):
        operation = self.host.tmp / 'opt/upgrades' / NEW
        operation.mkdir()
        (operation / 'authenticated-worker.zip').write_bytes(self.host.archive)
        (operation / 'activation-failed.json').write_text('{}')
        self.refused('administrator recovery')

    # Caller surface.
    def test_refuses_any_caller_argument_beyond_the_fixed_mode(self):
        for argv in ([], ['upgrade', '--archive-sha256', '0' * 64], ['drain'], ['upgrade', 'check'], ['--help']):
            with self.subTest(argv=argv), self.host.patched(), self.assertRaisesRegex(ValueError, 'one fixed mode'):
                signed.run(argv, fmt, self.host.base, update, stmt)

    def test_runs_through_sudo_descriptor_of_the_installed_helper(self):
        # sudo with a sha256 digest executes the verified descriptor: the script's argv[0] is /dev/fd/N.
        fd = os.open(self.host.helper, os.O_RDONLY)
        try:
            self.host.argv0 = '/dev/fd/' + str(fd)
            self.host.run('check')
        finally:
            os.close(fd)

    def test_refuses_a_running_file_that_is_not_the_installed_helper(self):
        copy = self.host.tmp / 'sbin/copy'
        copy.write_text('#!/usr/bin/python3 -IB\n')
        for argv0, pattern in ((str(copy), 'runs only as'), ('/tmp/aihr-worker-upgrade', 'runs only as')):
            with self.subTest(argv0=argv0):
                self.host.argv0 = argv0
                self.refused(pattern, mode='check')
        fd = os.open(copy, os.O_RDONLY)
        try:
            self.host.argv0 = '/dev/fd/' + str(fd)
            self.refused('not the installed helper', mode='check')
        finally:
            os.close(fd)

    def test_refuses_without_root(self):
        with self.host.patched(), patch.object(signed.os, 'geteuid', return_value=1000), self.assertRaisesRegex(ValueError, 'sudoers'):
            signed.run(['upgrade'], fmt, self.host.base, update, stmt)

    # Signature / trust anchor.
    def test_refuses_an_unsigned_package(self):
        (self.host.tmp / 'inbox/worker-statement.json.sig').unlink()
        with self.assertRaises((ValueError, OSError)):
            self.host.run()
        self.assertEqual(self.host.calls, [])
        (self.host.tmp / 'inbox/worker-statement.json.sig').write_bytes(b'')
        self.refused('not signed by the pinned workflow key')

    def test_refuses_a_statement_signed_by_another_key(self):
        other = self.host.tmp / 'keys/other'
        ssh('-q', '-t', 'ed25519', '-N', '', '-f', str(other))
        path = self.host.tmp / 'inbox/worker-statement.json'
        Path(str(path) + '.sig').unlink()
        ssh('-Y', 'sign', '-q', '-f', str(other), '-n', stmt.NAMESPACE, str(path))
        self.refused('not signed by the pinned workflow key')

    def test_refuses_a_valid_key_under_another_namespace(self):
        path = self.host.tmp / 'inbox/worker-statement.json'
        Path(str(path) + '.sig').unlink()
        ssh('-Y', 'sign', '-q', '-f', str(self.host.key), '-n', 'git', str(path))
        self.refused('not signed by the pinned workflow key')

    def test_refuses_a_tampered_statement_after_signing(self):
        path = self.host.tmp / 'inbox/worker-statement.json'
        path.write_bytes(path.read_bytes().replace(b'"runAttempt":1', b'"runAttempt":2'))
        self.refused('not signed by the pinned workflow key')

    def test_refuses_a_package_whose_bytes_differ_from_the_signed_digest(self):
        (self.host.tmp / 'inbox/worker-package.zip').write_bytes(package(NEW, b'// injected\n')[0])
        self.refused('authenticated archive digest differs')

    def test_refuses_a_widened_trust_root(self):
        signers = self.host.tmp / 'etc/worker-upgrade/allowed_signers'
        line = signers.read_text()
        for widened in (line + line, line.replace(stmt.PRINCIPAL + ' ', stmt.PRINCIPAL + ' cert-authority,'),
                        line.replace('namespaces="' + stmt.NAMESPACE + '"', 'namespaces="*"'), '* ' + line.split(' ', 1)[1]):
            with self.subTest(widened=widened[:40]):
                signers.write_text(widened)
                self.refused('reviewed single-key format')

    # Workflow and ref.
    def test_refuses_the_wrong_workflow_or_ref(self):
        cases = [
            dict(ref='refs/heads/claude/feature', GITHUB_WORKFLOW_REF=stmt.REPOSITORY + '/' + stmt.WORKFLOW + '@refs/heads/claude/feature'),
            dict(GITHUB_WORKFLOW_REF=stmt.REPOSITORY + '/.github/workflows/other.yml@refs/heads/alpha'),
            dict(GITHUB_REPOSITORY='someone/ai-hr'),
            dict(GITHUB_EVENT_NAME='push'),
            dict(ref='refs/tags/alpha', GITHUB_WORKFLOW_REF=stmt.REPOSITORY + '/' + stmt.WORKFLOW + '@refs/tags/alpha'),
        ]
        for overrides in cases:
            with self.subTest(overrides=overrides):
                ref = overrides.pop('ref', 'refs/heads/alpha')
                statement = dict(json.loads(self.host.statement()))
                ctx = context(ref, **overrides)
                statement.update({'ref': ctx['GITHUB_REF'], 'workflowRef': ctx['GITHUB_WORKFLOW_REF'],
                                  'repository': ctx['GITHUB_REPOSITORY'], 'event': ctx['GITHUB_EVENT_NAME']})
                self.host.sign(stmt.canonical(statement))
                self.refused('workflow|ref|repository|signing route')
                with self.assertRaises(ValueError):
                    stmt.build(ctx, source=NEW, archive_sha256='0' * 64, manifest_sha256='0' * 64, lock_sha256='0' * 64,
                               package_sha256='0' * 64, issued_at=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()))

    def test_refuses_a_stale_or_future_statement(self):
        statement = json.loads(self.host.statement())
        for issued in (time.time() - stmt.MAX_AGE_SECONDS - 60, time.time() + 3600):
            with self.subTest(issued=issued):
                statement['issuedAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(issued))
                self.host.sign(stmt.canonical(statement))
                self.refused('older than|future')

    def test_refuses_non_canonical_or_extended_statements(self):
        statement = json.loads(self.host.statement())
        for raw in (json.dumps(statement, indent=1).encode(), stmt.canonical({**statement, 'releaseAuthorized': True}),
                    stmt.canonical({**statement, 'extra': 1})):
            with self.subTest(raw=raw[:30]):
                self.host.sign(raw)
                self.refused('canonical|closed|kind')

    # Source binding.
    def test_refuses_a_source_mismatch_with_the_running_web(self):
        self.host.web('d' * 40, BUILD)
        self.refused('not the web source staging runs now')

    def test_refuses_a_signed_package_for_another_source(self):
        other, manifest = package('e' * 40)
        self.host.archive, self.host.manifest = other, manifest
        self.host.write_inbox(self.host.statement(source='e' * 40, archive=other))
        self.refused('not the web source staging runs now')

    def test_refuses_when_the_worker_already_runs_the_signed_source(self):
        self.host.unit.write_text(self.host.base.service_unit(NEW))
        self.refused('already runs the signed source')

    # Lease.
    def test_refuses_without_a_held_lease(self):
        self.host.held['token'] = 'someone-else'
        self.host.write_held()
        self.refused('lease is not held by this caller')

    def test_refuses_a_lease_for_another_source_or_phase(self):
        lease = json.loads((self.host.tmp / 'inbox/lease.json').read_text())
        (self.host.tmp / 'inbox/lease.json').write_text(json.dumps({**lease, 'candidate': 'd' * 40}))
        self.refused('lease is for a different source')
        (self.host.tmp / 'inbox/lease.json').write_text(json.dumps(lease))
        for phase in ('accepting', 'capturing'):
            with self.subTest(phase=phase):
                self.host.held['phase'] = phase
                self.host.write_held()
                self.refused('phase does not admit')

    def test_refuses_while_the_queue_operation_lock_is_exclusive(self):
        import fcntl
        fd = os.open(self.host.tmp / 'state/queue/operations.lock', os.O_RDWR)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            self.refused('operation in progress')
        finally:
            os.close(fd)

    def test_refuses_a_missing_lease_file(self):
        (self.host.tmp / 'inbox/lease.json').unlink()
        with self.assertRaises((ValueError, OSError)):
            self.host.run()
        self.assertEqual(self.host.calls, [])

    def test_refuses_an_inbox_others_can_reach(self):
        os.chmod(self.host.tmp / 'inbox', 0o755)
        self.refused('private directory of the deploy user')

    # Tampered unit / receipt (the reviewed validate_existing runs unchanged).
    def test_refuses_a_tampered_unit(self):
        self.host.unit.write_text(self.host.base.service_unit(OLD).replace('Restart=on-failure', 'Restart=always'))
        self.refused('reviewed prior unit differs')

    def test_refuses_a_unit_without_one_managed_release(self):
        self.host.unit.write_text(self.host.base.service_unit(OLD).replace('WorkingDirectory=/opt/aihr-import/releases/', 'WorkingDirectory=/srv/'))
        self.refused('no single managed release')

    def test_refuses_an_environment_changed_after_activation_and_points_to_the_owner_route(self):
        self.host.env.write_text('DATABASE_URL="fictional"\nAIHR_WORKER_LANES="payroll"\n')
        self.refused('previous-worker-env-sha256')

    # ADR-0185 amendment: resume after activation. deploy.sh activated the signed source's exact build and failed only at its
    # final worker check (the release adds a bulk-job kind the old worker cannot serve). That one failed record is admitted;
    # every near miss refuses exactly as before, with no drain or activation.
    def resume(self, ref=NEW, build=BUILD, result='failed', phase='ci-build-health', running=BUILD, last_ok=(OLD, OLD_BUILD),
               lease_phase='installing', exit_code='1', runtime=True):
        t = self.host.tmp
        (t / 'state/current').write_text('result=' + result + '\nref=' + ref + '\nbuild_id=' + build + '\nphase=' + phase +
                                         '\nexit_code=' + exit_code + '\nstarted_at=1796166468\nfinished_at=1796167395\n')
        (t / 'state/last-ok').write_text('result=ok\nref=' + last_ok[0] + '\nbuild_id=' + last_ok[1] + '\n')
        (t / 'app/.next/BUILD_ID').write_text(running + '\n')
        self.host.held['phase'] = lease_phase
        self.host.write_held()
        shutil.rmtree(t / 'ci-builds', ignore_errors=True)
        (t / 'ci-builds').mkdir(mode=0o700)
        if runtime:
            self.runtime()

    def runtime(self, install=INSTALL, **overrides):
        """The installer's confirm-runtime proof (staging-build-install.mjs), written after deploy start, before finish."""
        record = {'format': 1, 'kind': signed.RUNTIME_KIND, 'source': NEW, 'installId': install, 'nextBuildId': BUILD,
                  'healthStatus': 200, 'verifiedAt': '2026-12-01T23:13:01.234Z', 'releaseAuthorized': False,
                  'fullSourceChecksumVerified': False, 'fullMigrationLedgerVerified': True, **overrides}
        directory = self.host.tmp / 'ci-builds' / install
        directory.mkdir(mode=0o700, exist_ok=True)
        (directory / 'runtime.json').write_text(json.dumps(record))
        return directory / 'runtime.json'

    def proof(self):
        store = self.host.tmp / 'ci-builds'
        return ((OLD, OLD_BUILD), (store, INSTALL, (store / INSTALL / 'runtime.json').read_bytes()))

    @contextlib.contextmanager
    def through_deployment_state(self, healthy=True):
        """The update flow's own web checks reach base.deployment_state (the helper's ResumeWeb when resuming)."""
        seen = []
        def health(base, source, build):
            state = base.deployment_state(source, build)
            if not healthy:
                raise ValueError('current web health is not confirmed')
            return state
        def upgrade(argv, fmt_module, base, ci=None):
            self.host.calls.append(list(argv))
            seen.append(base)
            arguments = flags(argv[1:])
            base.deployment_state(arguments['--source'], arguments['--build-id'])
            if argv[0] == 'drain':
                (base.ROOT / 'upgrades' / NEW).mkdir()
            if argv[0] == 'activate':
                self.host.activated()
        with patch.object(update, 'healthy_web_state', side_effect=health), patch.object(update, 'upgrade', side_effect=upgrade):
            yield seen

    def run_resume(self, mode='upgrade', healthy=True):
        with self.host.patched(), self.through_deployment_state(healthy) as seen, contextlib.redirect_stdout(io.StringIO()) as out:
            summary = signed.run([mode], fmt, self.host.base, update, stmt)
        return summary, out.getvalue(), seen

    def refused_resume(self, pattern, healthy=True):
        with self.assertRaisesRegex(ValueError, pattern):
            self.run_resume(healthy=healthy)
        self.assertEqual(self.host.calls, [], 'a refusal must happen before any drain or activation')

    def test_resume_after_activation_drains_then_activates_the_signed_source(self):
        self.resume()
        summary, out, seen = self.run_resume()
        self.assertEqual([call[0] for call in self.host.calls], ['drain', 'activate'])
        drain = flags(self.host.calls[0][1:])
        self.assertEqual((drain['--source'], drain['--build-id'], drain['--previous-web-source'], drain['--previous-web-build']),
                         (NEW, BUILD, NEW, BUILD))
        self.assertEqual(drain['--previous-worker-source'], OLD)
        self.assertTrue(all(isinstance(base, signed.ResumeWeb) for base in seen), 'the update flow ran on the pinned resume state')
        self.assertEqual((summary['webState'], summary['previousWebSource'], summary['leasePhase']), ('resume-after-activation', OLD, 'installing'))
        self.assertFalse(summary['releaseAuthorized'])
        self.assertEqual(json.loads((self.host.tmp / 'opt/upgrades' / NEW / 'signed-upgrade.json').read_bytes())['webState'],
                         'resume-after-activation')

    def test_resume_check_mode_admits_without_any_drain_or_activation(self):
        self.resume()
        summary, out, _ = self.run_resume('check')
        self.assertEqual(self.host.calls, [])
        self.assertTrue(json.loads(out)['admitted'])

    def test_normal_arrived_state_is_unchanged_and_reports_it(self):
        summary, _ = self.host.run('check')
        self.assertEqual((summary['webState'], summary['previousWebSource']), ('arrived', None))

    def test_resume_wrapper_forwards_the_drain_deadline_to_the_bundle_and_pins_its_records(self):
        self.resume()
        with self.host.patched():
            web = signed.ResumeWeb(self.host.base, NEW, BUILD, self.proof())
            web.VERIFIED_OPERATION_DEADLINE = 12.5
            self.assertEqual(self.host.base.VERIFIED_OPERATION_DEADLINE, 12.5, 'the bundle itself bounds its commands')
            web.VERIFIED_OPERATION_DEADLINE = None
            state = web.deployment_state(NEW, BUILD)
            self.assertEqual(state[1], (self.host.tmp / 'state/last-ok').read_bytes())
            for args in ((OLD, BUILD), (NEW, 'otherBuild'), (OLD, OLD_BUILD)):
                with self.subTest(args=args), self.assertRaisesRegex(ValueError, 'only its own web identity'):
                    web.deployment_state(*args)
            (self.host.tmp / 'state/last-ok').write_text('result=ok\nref=' + 'c' * 40 + '\nbuild_id=' + OLD_BUILD + '\n')
            with self.assertRaisesRegex(ValueError, 'last-ok changed'):
                web.deployment_state(NEW, BUILD)
            self.resume(result='ok')
            with self.assertRaisesRegex(ValueError, 'failed deploy record changed'):
                web.deployment_state(NEW, BUILD)
            self.resume()
            web = signed.ResumeWeb(self.host.base, NEW, BUILD, self.proof())
            web.deployment_state(NEW, BUILD)
            self.runtime(healthStatus=200, verifiedAt='2026-12-01T23:13:02.000Z')
            with self.assertRaisesRegex(ValueError, 'runtime proof changed'):
                web.deployment_state(NEW, BUILD)

    def test_resume_refuses_a_failed_deploy_of_a_different_source(self):
        self.resume(ref='c' * 40)
        self.refused_resume('not the web source staging runs now')

    def test_resume_refuses_a_different_running_build(self):
        self.resume(running='anotherBuild')
        self.refused_resume('running build is not')
        self.resume(build='anotherBuild')
        self.refused_resume('running build is not')

    def test_resume_refuses_a_failure_at_any_other_phase_or_an_unfinished_deploy(self):
        for result, phase in (('failed', 'restart'), ('failed', 'migrate'), ('failed', ''), ('running', 'ci-build-health'), ('', 'ci-build-health')):
            with self.subTest(result=result, phase=phase):
                self.resume(result=result, phase=phase)
                self.refused_resume('neither successful nor a failure at its final worker check')

    def test_resume_refuses_a_successful_record_that_names_the_wrong_release(self):
        # current ok for the signed source while last-ok still names the old release: the normal path, not a resume.
        self.resume(result='ok')
        self.refused_resume('not the web source staging runs now')

    def test_resume_refuses_without_a_previous_release_in_last_ok(self):
        self.resume(last_ok=(NEW, BUILD))
        self.refused_resume('needs a previous release in last-ok')

    def test_resume_refuses_a_pending_deploy(self):
        self.resume()
        (self.host.tmp / 'state/pending').write_text('x\n')
        self.refused_resume('deployment pending')

    def test_resume_refuses_any_lease_phase_but_installing(self):
        for phase in ('claimed', 'arrived'):
            with self.subTest(phase=phase):
                self.resume(lease_phase=phase)
                self.refused_resume('admits only the held installing lease')
        for phase in ('accepting', 'capturing'):
            with self.subTest(phase=phase):
                self.resume(lease_phase=phase)
                self.refused_resume('phase does not admit')

    def test_resume_refuses_activation_when_the_lease_left_installing_after_the_drain(self):
        self.resume()
        def moved(argv, fmt_module, base, ci=None):
            self.host.calls.append(list(argv))
            if argv[0] == 'drain':
                (base.ROOT / 'upgrades' / NEW).mkdir()
                self.host.held['phase'] = 'arrived'
                self.host.write_held()
        with self.host.patched(), self.through_deployment_state(), patch.object(update, 'upgrade', side_effect=moved), \
                contextlib.redirect_stdout(io.StringIO()), self.assertRaisesRegex(ValueError, 'admits only the held installing lease'):
            signed.run(['upgrade'], fmt, self.host.base, update, stmt)
        self.assertEqual([call[0] for call in self.host.calls], ['drain'], 'no activation outside the installing window')

    def test_resume_rerun_after_an_interrupted_resume_activates_its_own_complete_drain(self):
        self.resume()
        operation = self.host.tmp / 'opt/upgrades' / NEW
        operation.mkdir()
        (operation / 'authenticated-worker.zip').write_bytes(self.host.archive)
        (operation / 'release').mkdir()
        (operation / 'drained.json').write_text('{}')
        summary, _, seen = self.run_resume()
        self.assertEqual([call[0] for call in self.host.calls], ['activate'])
        self.assertEqual((summary['resume'], summary['webState']), ('activate', 'resume-after-activation'))
        self.assertTrue(isinstance(seen[0], signed.ResumeWeb))

    def test_resume_rerun_activates_its_own_drain_with_a_worker_behind_last_ok(self):
        self.resume(last_ok=('c' * 40, 'fictionalBuild2'))
        operation = self.host.tmp / 'opt/upgrades' / NEW
        operation.mkdir()
        (operation / 'authenticated-worker.zip').write_bytes(self.host.archive)
        (operation / 'release').mkdir()
        (operation / 'drained.json').write_text('{}')
        summary, _, seen = self.run_resume()
        self.assertEqual([call[0] for call in self.host.calls], ['activate'])
        activate = flags(self.host.calls[0][1:])
        self.assertEqual((activate['--previous-worker-source'], summary['previousWebSource']), (OLD, 'c' * 40))
        self.assertTrue(isinstance(seen[0], signed.ResumeWeb))

    def test_resume_refuses_without_this_deploys_runtime_proof(self):
        # deploy.sh sets ci-build-health before confirm-runtime: a failed runtime/ledger proof leaves no runtime.json.
        self.resume(runtime=False)
        self.refused_resume('exactly one verified runtime proof')
        self.resume(runtime=False)
        self.runtime(verifiedAt='2026-12-01T22:00:00.000Z')  # an earlier deploy of the same build
        self.refused_resume('exactly one verified runtime proof')
        self.resume(runtime=False)
        self.runtime(nextBuildId='anotherBuild')
        self.refused_resume('exactly one verified runtime proof')

    def test_resume_refuses_a_runtime_proof_that_did_not_verify(self):
        for overrides in ({'kind': 'CI_BUILD_STAGED_AND_VERIFIED_NOT_ACTIVE'}, {'fullMigrationLedgerVerified': False},
                          {'healthStatus': 503}, {'releaseAuthorized': True}, {'installId': '6d0118ef-0000-4000-8000-00000000ffff'}):
            with self.subTest(overrides=overrides):
                self.resume(runtime=False)
                self.runtime(**overrides)
                self.refused_resume('did not verify the active service and full migration ledger')

    def test_resume_refuses_a_runtime_proof_verified_after_the_deploy_finished(self):
        self.resume(runtime=False)
        self.runtime(verifiedAt='2026-12-01T23:23:16.000Z')  # one second after finished_at
        self.refused_resume('exactly one verified runtime proof')

    def test_resume_refuses_malformed_or_inverted_deploy_times(self):
        t = self.host.tmp / 'state/current'
        for started, finished, pattern in (('x', '1796167395', 'deploy start time'), ('1796166468', '', 'deploy finish time'),
                                           ('1796167395', '1796166468', 'deploy times are inverted')):
            with self.subTest(started=started, finished=finished):
                self.resume()
                t.write_text(t.read_text().replace('started_at=1796166468', 'started_at=' + started)
                             .replace('finished_at=1796167395', 'finished_at=' + finished))
                self.refused_resume(pattern)

    def test_resume_bounds_the_install_store_and_counts_only_install_directories(self):
        self.resume()
        store = self.host.tmp / 'ci-builds'
        for index in range(signed.MAX_CI_INSTALLS - 1):
            (store / ('6d0118ef-0000-4000-8000-%012d' % (index + 100))).mkdir()
        for index in range(20):  # Other names do not count toward the bound.
            (store / ('not-an-install-%d' % index)).mkdir()
        self.run_resume('check')
        (store / '6d0118ef-0000-4000-8000-999999999999').mkdir()
        self.host.calls.clear()
        self.refused_resume('exceeds its bound')

    def test_resume_skips_symlinked_and_non_regular_entries(self):
        self.resume()
        store, outside = self.host.tmp / 'ci-builds', self.host.tmp / 'outside'
        outside.mkdir()
        foreign = dict(json.loads((store / INSTALL / 'runtime.json').read_text()), installId='6d0118ef-0000-4000-8000-0000000000aa')
        (outside / 'runtime.json').write_text(json.dumps(foreign))
        (store / '6d0118ef-0000-4000-8000-0000000000aa').symlink_to(outside)  # a symlinked install directory
        linked = store / '6d0118ef-0000-4000-8000-0000000000bb'
        linked.mkdir()
        (linked / 'runtime.json').symlink_to(outside / 'runtime.json')  # a symlinked runtime.json
        fifo = store / '6d0118ef-0000-4000-8000-0000000000cc'
        fifo.mkdir()
        os.mkfifo(fifo / 'runtime.json')  # never opened for a blocking read
        (store / '6d0118ef-0000-4000-8000-0000000000dd').write_text('a file, not a directory')
        summary, _, _ = self.run_resume('check')
        self.assertEqual(summary['runtimeProof'], INSTALL, 'only the real proof counted')

    def test_resume_refuses_a_symlinked_install_store(self):
        self.resume()
        store, real = self.host.tmp / 'ci-builds', self.host.tmp / 'real-builds'
        store.rename(real)
        store.symlink_to(real)
        self.refused_resume('not a real directory')

    def test_resume_refuses_two_runtime_proofs_for_this_deploy(self):
        self.resume()
        self.runtime(install='6d0118ef-0000-4000-8000-000000000002', installId='6d0118ef-0000-4000-8000-000000000002')
        self.refused_resume('exactly one verified runtime proof')

    def test_resume_refuses_any_exit_code_but_one(self):
        for code in ('0', '2', ''):
            with self.subTest(code=code):
                self.resume(exit_code=code)
                self.refused_resume('neither successful nor a failure at its final worker check')

    def test_resume_refuses_without_a_held_lease_or_for_another_candidate(self):
        self.resume()
        self.host.held['token'] = 'someone-else'
        self.host.write_held()
        self.refused_resume('lease is not held by this caller')
        self.resume()
        self.host.held['token'] = 'fictional-token'
        self.host.held['candidate'] = 'c' * 40
        self.host.write_held()
        self.refused_resume('not held for the running source')

    def test_resume_refuses_an_unhealthy_web(self):
        self.resume()
        self.refused_resume('current web health is not confirmed', healthy=False)

    def test_resume_admits_a_worker_older_than_last_ok_and_drains_its_own_source(self):
        # 16 December 2026: two releases arrived without a worker upgrade, so the worker (OLD) is behind last-ok (THIRD).
        third, third_build = 'c' * 40, 'fictionalBuild2'
        self.resume(last_ok=(third, third_build))
        summary, _, seen = self.run_resume()
        self.assertEqual([call[0] for call in self.host.calls], ['drain', 'activate'])
        drain = flags(self.host.calls[0][1:])
        self.assertEqual((drain['--source'], drain['--previous-web-source'], drain['--previous-worker-source']), (NEW, NEW, OLD))
        self.assertEqual((summary['webState'], summary['previousWebSource']), ('resume-after-activation', third))
        self.assertTrue(all(isinstance(base, signed.ResumeWeb) for base in seen))

    def test_resume_still_refuses_a_worker_unit_naming_a_release_without_its_receipt(self):
        # Unit and live service agree on a fourth source; only its root-owned receipt is missing.
        fourth = 'd' * 40
        self.resume(last_ok=('c' * 40, 'fictionalBuild2'))
        self.host.unit.write_text(self.host.base.service_unit(fourth))
        (self.host.tmp / 'opt/releases' / fourth).mkdir()
        self.host.service_release = fourth
        with self.assertRaisesRegex(OSError, fourth + '/worker-install-v2.json'):
            self.run_resume()
        self.assertEqual(self.host.calls, [], 'a refusal must happen before any drain or activation')

    def test_resume_refuses_a_receipted_worker_unit_that_the_live_service_does_not_run(self):
        # The unit and a receipt both name a fourth source, but systemd's loaded service still runs OLD.
        self.resume(last_ok=('c' * 40, 'fictionalBuild2'))
        fourth = 'd' * 40
        self.host.unit.write_text(self.host.base.service_unit(fourth))
        release = self.host.tmp / 'opt/releases' / fourth
        release.mkdir()
        (release / 'worker-install-v2.json').write_text(json.dumps(
            {'source': fourth, 'unitSha256': hashlib.sha256(self.host.unit.read_bytes()).hexdigest(),
             'selectedEnvironmentSha256': hashlib.sha256(self.host.env.read_bytes()).hexdigest(), 'serviceStable': True}))
        self.refused_resume('actual worker service configuration differs')

    # Production and other hosts.
    # Release retention (owner, 19 December 2026): after a verified activation keep the new release and the replaced one.
    def releases(self):
        return sorted(path.name for path in (self.host.tmp / 'opt/releases').iterdir())

    def test_upgrade_keeps_the_new_and_replaced_releases_and_removes_older_accepted_ones(self):
        older = ['c' * 40, 'd' * 40]
        for source in older:
            (self.host.receipted_release(source) / 'payload.txt').write_text('fictional')
        summary, out = self.host.run()
        self.assertEqual(self.releases(), sorted([NEW, OLD]))
        prune = json.loads(out)['releasePrune']
        self.assertEqual(prune, summary['releasePrune'])
        self.assertEqual((prune['removed'], prune['kept'], prune['retained'], prune['error']), (older, sorted([NEW, OLD]), [], None))
        self.assertGreater(prune['freeBytesAfter'], 0)
        self.assertTrue(json.loads(out)['activated'])
        self.assertEqual(list((self.host.tmp / 'opt/signed-upgrade-work').iterdir()), [], 'nothing left in the work area')

    def test_upgrade_with_nothing_old_removes_nothing(self):
        summary, _ = self.host.run()
        self.assertEqual((summary['releasePrune']['removed'], summary['releasePrune']['error']), ([], None))
        self.assertEqual(self.releases(), sorted([NEW, OLD]))

    def test_prune_leaves_links_odd_names_files_and_unaccepted_releases_alone(self):
        outside = self.host.tmp / 'outside'
        outside.mkdir()
        (outside / 'worker-install-v2.json').write_text('{}')
        (outside / 'keep.txt').write_text('fictional')
        linked, plain_file, unaccepted = 'e' * 40, 'f' * 40, 'c' * 40
        releases = self.host.tmp / 'opt/releases'
        (releases / linked).symlink_to(outside, target_is_directory=True)
        (releases / plain_file).write_text('fictional')
        (releases / unaccepted).mkdir()
        (releases / 'notes').mkdir()
        (releases / ('9' * 39)).mkdir()
        (releases / ('9' * 39) / 'worker-install-v2.json').write_text('{}')
        summary, _ = self.host.run()
        prune = summary['releasePrune']
        self.assertEqual((prune['removed'], prune['error']), ([], None))
        self.assertEqual(self.releases(), sorted([NEW, OLD, linked, plain_file, unaccepted, 'notes', '9' * 39]))
        self.assertEqual({row['name']: row['reason'] for row in prune['retained']},
                         {'9' * 39: 'not a release name', 'notes': 'not a release name', unaccepted: 'no accepted receipt (administrator recovery)',
                          linked: 'not a real directory', plain_file: 'not a real directory'})
        self.assertEqual((outside / 'keep.txt').read_text(), 'fictional', 'a link target is never followed')

    def assert_prune_refused(self, summary, out, pattern, survivor):
        prune = summary['releasePrune']
        self.assertRegex(prune['error'], pattern)
        self.assertEqual(prune['removed'], [])
        self.assertIn(survivor, self.releases())
        self.assertTrue(json.loads(out)['activated'], 'the successful upgrade is still reported')
        self.assertTrue((self.host.tmp / 'opt/upgrades' / NEW / 'signed-upgrade.json').exists())

    def test_prune_refuses_when_the_unit_does_not_name_the_new_release(self):
        older = self.host.receipted_release('c' * 40).name
        self.host.activated = lambda: self.host.receipted_release(NEW)  # unit and live service stay on OLD
        summary, out = self.host.run()
        self.assert_prune_refused(summary, out, 'unit does not name the new release', older)

    def test_prune_refuses_when_the_live_service_is_not_the_new_release(self):
        older = self.host.receipted_release('c' * 40).name
        def activated():
            self.host.unit.write_text(self.host.base.service_unit(NEW))
            self.host.receipted_release(NEW)  # systemd still runs OLD
        self.host.activated = activated
        summary, out = self.host.run()
        self.assert_prune_refused(summary, out, 'service configuration differs: WorkingDirectory', older)

    def test_prune_refuses_when_the_receipt_does_not_name_the_running_worker(self):
        older = self.host.receipted_release('c' * 40).name
        def activated():
            self.host.unit.write_text(self.host.base.service_unit(NEW))
            self.host.service_release = NEW
            self.host.receipted_release(NEW, pid=999)  # not the MainPID systemd reports now
        self.host.activated = activated
        summary, out = self.host.run()
        self.assert_prune_refused(summary, out, 'receipt does not match the running worker', older)

    def test_prune_refuses_when_the_current_link_is_not_the_new_release(self):
        older = self.host.receipted_release('c' * 40).name
        (self.host.tmp / 'opt/current').symlink_to('releases/' + OLD)
        summary, out = self.host.run()
        self.assert_prune_refused(summary, out, 'current link is not the new release', older)

    def test_prune_runs_when_the_current_link_is_the_new_release(self):
        self.host.receipted_release('c' * 40)
        (self.host.tmp / 'opt/current').symlink_to(self.host.tmp / 'opt/releases' / NEW)
        summary, _ = self.host.run()
        self.assertEqual((summary['releasePrune']['removed'], summary['releasePrune']['error']), (['c' * 40], None))

    def test_a_prune_failure_is_reported_and_its_leftover_is_removed_by_the_next_prune(self):
        older = 'c' * 40
        self.host.receipted_release(older)
        real_rmtree = shutil.rmtree
        def failing(path, *args, **kwargs):
            if Path(path).name.startswith(signed.PRUNE_PREFIX):
                raise OSError('fictional delete failure')
            return real_rmtree(path, *args, **kwargs)
        with patch.object(signed.shutil, 'rmtree', side_effect=failing):
            summary, out = self.host.run()
        prune = summary['releasePrune']
        self.assertIn('fictional delete failure', prune['error'])
        self.assertTrue(json.loads(out)['activated'])
        leftover = self.host.tmp / 'opt/signed-upgrade-work' / (signed.PRUNE_PREFIX + older)
        self.assertTrue(leftover.is_dir(), 'moved out of releases/, never half-deleted under its own name')
        self.assertNotIn(older, self.releases())
        with self.host.patched():
            again = signed.prune_releases(self.host.base, update, NEW, OLD)
        self.assertEqual((again['removed'], again['error']), ([], None))
        self.assertFalse(leftover.exists())

    def test_check_mode_never_prunes(self):
        older = self.host.receipted_release('c' * 40).name
        summary, out = self.host.run('check')
        self.assertNotIn('releasePrune', json.loads(out))
        self.assertIn(older, self.releases())

    def test_a_refused_upgrade_never_prunes(self):
        older = self.host.receipted_release('c' * 40).name
        self.host.held['phase'] = 'accepting'
        self.host.write_held()
        self.refused('does not admit a worker change')
        self.assertIn(older, self.releases())

    def test_resume_after_activation_prunes_and_keeps_the_worker_it_replaced(self):
        third, third_build = 'c' * 40, 'fictionalBuild2'
        self.host.receipted_release(third)
        self.host.receipted_release('d' * 40)
        self.resume(last_ok=(third, third_build))  # the worker (OLD) is behind last-ok
        summary, out, _ = self.run_resume()
        self.assertEqual((summary['releasePrune']['removed'], summary['releasePrune']['error']), (sorted([third, 'd' * 40]), None))
        self.assertEqual(self.releases(), sorted([NEW, OLD]))

    # Attempt leftovers (owner, 26 December 2026): a finished older attempt keeps its records, not its package and copy.
    def attempt(self, name, finished=True, **record):
        path = self.host.tmp / 'opt/upgrades' / name
        (path / 'release/node_modules').mkdir(parents=True)
        (path / 'release/node_modules/payload.txt').write_text('fictional')
        (path / 'authenticated-worker.zip').write_bytes(b'fictional package')
        (path / 'drained.json').write_text('{}')
        if finished:
            (path / 'activated.json').write_text(json.dumps({'source': name, 'serviceStable': True, **record}))
            (path / 'signed-upgrade.json').write_text('{}')
        return path

    def contents(self, path):
        return sorted(item.name for item in path.iterdir())

    WHOLE = ['activated.json', 'authenticated-worker.zip', 'drained.json', 'release', 'signed-upgrade.json']
    RECORDS = ['activated.json', 'drained.json', 'signed-upgrade.json']

    def test_upgrade_clears_older_finished_attempts_and_keeps_their_records_and_the_replaced_one(self):
        older = [self.attempt('c' * 40), self.attempt('d' * 40)]
        previous = self.attempt(OLD)
        summary, out = self.host.run()
        cleanup = json.loads(out)['attemptCleanup']
        self.assertEqual(cleanup, summary['attemptCleanup'])
        self.assertEqual((cleanup['cleared'], cleanup['kept'], cleanup['retained'], cleanup['error']),
                         (['c' * 40, 'd' * 40], sorted([NEW, OLD]), [], None))
        self.assertGreater(cleanup['freeBytesAfter'], 0)
        for path in older:
            self.assertEqual(self.contents(path), self.RECORDS)
            with self.assertRaisesRegex(ValueError, 'administrator recovery'):  # still cannot be installed again
                signed.existing_attempt(self.host.base, path.name)
        self.assertEqual(self.contents(previous), self.WHOLE)
        self.assertTrue((self.host.tmp / 'opt/upgrades' / NEW / 'signed-upgrade.json').exists())
        self.assertEqual(list((self.host.tmp / 'opt/signed-upgrade-work').iterdir()), [], 'nothing left in the work area')
        with self.host.patched():
            again = signed.clear_attempts(self.host.base, update, NEW, OLD)
        self.assertEqual((again['cleared'], again['alreadyClear'], again['error']), ([], 2, None))

    def test_attempt_cleanup_leaves_unfinished_unexpected_linked_and_odd_attempts_alone(self):
        upgrades = self.host.tmp / 'opt/upgrades'
        unfinished = self.attempt('1' * 40, finished=False)
        extra = self.attempt('2' * 40)
        (extra / 'notes.txt').write_text('fictional')
        other = self.attempt('3' * 40, source='4' * 40)
        unstable = self.attempt('5' * 40, serviceStable=False)
        outside = self.host.tmp / 'outside'
        (outside / 'release').mkdir(parents=True)
        (outside / 'release/keep.txt').write_text('fictional')
        linked_copy = self.attempt('6' * 40)
        shutil.rmtree(linked_copy / 'release')
        (linked_copy / 'release').symlink_to(outside / 'release', target_is_directory=True)
        (upgrades / ('7' * 40)).symlink_to(outside, target_is_directory=True)
        (upgrades / ('8' * 40)).write_text('fictional')
        odd = self.attempt('failed-drain-audits')
        malformed = self.attempt('9' * 40)
        (malformed / 'activated.json').write_text('{')
        before = {path: self.contents(path) for path in (unfinished, extra, other, unstable, linked_copy, odd, malformed)}
        summary, _ = self.host.run()
        cleanup = summary['attemptCleanup']
        self.assertEqual((cleanup['cleared'], cleanup['error']), ([], None))
        self.assertEqual({path: self.contents(path) for path in before}, before)
        self.assertEqual({row['name']: row['reason'] for row in cleanup['retained']}, {
            '1' * 40: 'did not finish (administrator recovery)', '2' * 40: 'holds something unexpected',
            '3' * 40: 'activation record does not match', '5' * 40: 'activation record does not match',
            '6' * 40: 'release is not the expected kind', '7' * 40: 'not a real directory', '8' * 40: 'not a real directory',
            '9' * 40: 'activation record does not match', 'failed-drain-audits': 'not a release name'})
        self.assertEqual((outside / 'release/keep.txt').read_text(), 'fictional', 'a link target is never followed')

    def test_attempt_cleanup_refuses_when_the_new_worker_is_not_confirmed(self):
        older = self.attempt('c' * 40)
        self.host.activated = lambda: self.host.receipted_release(NEW)  # unit and live service stay on OLD
        summary, out = self.host.run()
        self.assertRegex(summary['attemptCleanup']['error'], 'unit does not name the new release')
        self.assertEqual(self.contents(older), self.WHOLE)
        self.assertTrue(json.loads(out)['activated'], 'the successful upgrade is still reported')

    def test_an_attempt_cleanup_failure_is_reported_and_finished_by_the_next_one(self):
        older = self.attempt('c' * 40)
        real_rmtree = shutil.rmtree
        def failing(path, *args, **kwargs):
            if Path(path).name.startswith(signed.ATTEMPT_PREFIX):
                raise OSError('fictional delete failure')
            return real_rmtree(path, *args, **kwargs)
        with patch.object(signed.shutil, 'rmtree', side_effect=failing):
            summary, out = self.host.run()
        self.assertIn('fictional delete failure', summary['attemptCleanup']['error'])
        self.assertTrue(json.loads(out)['activated'])
        leftover = self.host.tmp / 'opt/signed-upgrade-work' / (signed.ATTEMPT_PREFIX + 'c' * 40)
        self.assertTrue(leftover.is_dir())
        self.assertEqual(self.contents(older), sorted(self.RECORDS + ['authenticated-worker.zip']))
        with self.host.patched():
            again = signed.clear_attempts(self.host.base, update, NEW, OLD)
        self.assertEqual((again['cleared'], again['error']), (['c' * 40], None))
        self.assertFalse(leftover.exists())
        self.assertEqual(self.contents(older), self.RECORDS)

    def test_check_mode_and_a_refused_upgrade_never_clear_attempts(self):
        older = self.attempt('c' * 40)
        _, out = self.host.run('check')
        self.assertNotIn('attemptCleanup', json.loads(out))
        self.host.held['phase'] = 'accepting'
        self.host.write_held()
        self.refused('does not admit a worker change')
        self.assertEqual(self.contents(older), self.WHOLE)

    def test_refuses_on_a_production_host(self):
        cases = {
            'machine': lambda h: (h.tmp / 'etc/machine-id').write_text('f' * 32 + '\n'),
            'layout': lambda h: (h.tmp / 'etc/runtime.env').write_text('fictional\n'),
            'web user': lambda h: setattr(h, 'web_user', 'aihr'),
            'target': lambda h: (h.pins.update(target='production'), h.write_pins()),
            'missing pins': lambda h: (h.tmp / 'etc/worker-upgrade/installation.json').unlink(),
        }
        for name, change in cases.items():
            with self.subTest(case=name):
                self.tearDown()
                self.setUp()
                change(self.host)
                with self.assertRaisesRegex((ValueError, OSError), 'machine identity|production|staging layout|staging target|installation.json'):
                    self.host.run('check')
                self.assertEqual(self.host.calls, [])


PROBE = """import importlib.util,json,sys
from pathlib import Path
from types import SimpleNamespace
root,helper=sys.argv[1],sys.argv[2]
spec=importlib.util.spec_from_file_location('probe_signed',root+'/deploy/systemd/bank_import_worker_signed_upgrade_v1.py')
signed=importlib.util.module_from_spec(spec);spec.loader.exec_module(signed)
def check(ok,message):
    if not ok:raise ValueError(message)
signed.HELPER=Path(helper)
try:
    signed.running_helper(SimpleNamespace(check=check,root_protected=lambda path,regular=False:None))
    print(json.dumps({'argv0':sys.argv[0],'admitted':True}))
except ValueError as error:
    print(json.dumps({'argv0':sys.argv[0],'admitted':False,'error':str(error)}))
"""


class DashBuildIdTests(unittest.TestCase):
    def test_build_id_starting_with_dash_survives_argparse(self):
        # Staging batch30 (23 Dec 2026): build -zYal3feMhD_6BwlPiWqC was read as an option, so upgrade refused.
        import argparse
        names = ('previous-web-source', 'previous-web-build', 'previous-worker-source', 'source', 'build-id', 'archive',
                 'archive-sha256', 'lock-sha256', 'package-sha256', 'unit-sha256', 'worker-env-sha256')
        identity = {name: 'v-' + name for name in names}
        identity['previous-web-build'] = identity['build-id'] = '-zFictionalDash_Build1'
        argv = signed.managed_arguments(identity, 'drain')
        parser = argparse.ArgumentParser()
        parser.add_argument('phase')
        for name in names:
            parser.add_argument('--' + name)
        parsed = parser.parse_args(argv)
        self.assertEqual((parsed.phase, parsed.build_id, parsed.previous_web_build), ('drain', '-zFictionalDash_Build1', '-zFictionalDash_Build1'))


class DescriptorExecutionTests(unittest.TestCase):
    """sudo executes a sha256-pinned command through the descriptor it verified (fexecve; sudoers fdexec=digest_only).
    For a script the kernel then hands the interpreter /dev/fd/N. Exercise that real kernel path where it exists."""

    def fexecve(self, script, helper):
        fd = os.open(script, os.O_RDONLY)
        os.set_inheritable(fd, True)  # sudo keeps a script's descriptor open so the interpreter can read /dev/fd/N.
        try:
            launcher = 'import os,sys;os.execve(int(sys.argv[1]),[sys.argv[2],sys.argv[3],sys.argv[4]],{"PATH":"/usr/bin:/bin"})'
            result = subprocess.run([sys.executable, '-I', '-c', launcher, str(fd), str(script), str(ROOT), str(helper)],
                                    pass_fds=(fd,), capture_output=True, text=True, timeout=30)
        finally:
            os.close(fd)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_installed_helper_executed_through_its_descriptor_is_admitted_and_a_copy_is_not(self):
        if os.execve not in os.supports_fd:
            # macOS has no fexecve; the descriptor form is covered by the simulated case in SignedUpgradeTests.
            self.assertNotEqual(sys.platform, 'linux', 'Linux must run the real descriptor execution')
            return
        with tempfile.TemporaryDirectory() as tmp:
            helper = Path(tmp).resolve() / 'aihr-worker-upgrade'
            helper.write_text('#!' + sys.executable + ' -IB\n' + PROBE)
            helper.chmod(0o755)
            admitted = self.fexecve(helper, helper)
            self.assertRegex(admitted['argv0'], r'^/dev/fd/[0-9]+$')
            self.assertTrue(admitted['admitted'], admitted)
            copy = Path(tmp).resolve() / 'copy'
            copy.write_text(helper.read_text())
            copy.chmod(0o755)
            refused = self.fexecve(copy, helper)
            self.assertRegex(refused['argv0'], r'^/dev/fd/[0-9]+$')
            self.assertFalse(refused['admitted'])
            self.assertIn('not the installed helper', refused['error'])


class WorkflowFixtureLineTests(unittest.TestCase):
    """The package workflow runs the candidate's own fixtures; a candidate from before ADR-0185 has none."""

    def line(self):
        text = (ROOT / '.github/workflows/bank-import-worker-package.yml').read_text()
        lines = [l.strip() for l in text.splitlines() if 'aihr-worker-signed-upgrade-tests.py' in l and not l.strip().startswith('#')]
        self.assertEqual(len(lines), 1, lines)
        return lines[0]

    def run_line(self, fixture):
        with tempfile.TemporaryDirectory() as tmp:
            if fixture is not None:
                (Path(tmp) / 'test/fixtures').mkdir(parents=True)
                (Path(tmp) / 'test/fixtures/aihr-worker-signed-upgrade-tests.py').write_text(fixture)
            result = subprocess.run(['bash', '-c', 'set -o pipefail; worker_checks_rc=0\n' + self.line() + '\necho "rc=$worker_checks_rc"'],
                                    cwd=tmp, capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def test_candidate_without_the_fixture_is_not_applicable_and_does_not_fail(self):
        out = self.run_line(None)
        self.assertIn('predates the ADR-0185 signed-upgrade fixture', out)
        self.assertTrue(out.rstrip().endswith('rc=0'), out)

    def test_candidate_fixture_failure_still_fails_and_success_passes(self):
        self.assertTrue(self.run_line('raise SystemExit(1)\n').rstrip().endswith('rc=1'))
        self.assertTrue(self.run_line('pass\n').rstrip().endswith('rc=0'))


class BundleTests(unittest.TestCase):
    def test_bundle_has_the_fixed_interpreter_flags_and_exact_modules(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'aihr-worker-upgrade'
            result = subprocess.run([sys.executable, '-I', '-B', str(ROOT / 'scripts/aihr-worker-upgrade-bundle.py'), str(output)],
                                    capture_output=True, text=True, check=True)
            report = json.loads(result.stdout)
            body = output.read_bytes()
            self.assertEqual(report['helperSha256'], hashlib.sha256(body).hexdigest())
            self.assertTrue(body.startswith(b'#!/usr/bin/python3 -IB\n'))
            self.assertEqual(report['modes'], ['check', 'upgrade'])
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)
            self.assertNotIn(b'/opt/ai-hr/deploy', body)
            # Refuses as a non-root caller before reading anything, with no traceback.
            run = subprocess.run([sys.executable, '-I', '-B', str(output), 'upgrade'], capture_output=True, text=True)
            self.assertEqual(run.returncode, 1)
            self.assertIn('runs only through the reviewed sudoers line', run.stderr)
            self.assertNotIn('Traceback', run.stderr)
            again = subprocess.run([sys.executable, '-I', '-B', str(ROOT / 'scripts/aihr-worker-upgrade-bundle.py'), str(output)],
                                   capture_output=True, text=True)
            self.assertNotEqual(again.returncode, 0, 'never overwrites reviewed bytes')

    def test_sudoers_template_is_exact(self):
        lines = [line for line in (ROOT / 'deploy/systemd/aihr-worker-upgrade-sudoers').read_text().splitlines()
                 if line and not line.startswith('#')]
        self.assertEqual(lines, ['ubuntu ALL=(root) NOPASSWD: sha256:HELPER_SHA256 /usr/local/sbin/aihr-worker-upgrade check, '
                                 'sha256:HELPER_SHA256 /usr/local/sbin/aihr-worker-upgrade upgrade'])


class StatementTests(unittest.TestCase):
    def test_signer_script_authenticates_artifact_members(self):
        archive, manifest = package(NEW)
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / 'package'
            folder.mkdir()
            (folder / 'worker-package.zip').write_bytes(archive)
            raw = fmt.canonical(manifest)
            (folder / 'worker-manifest.json').write_bytes(raw)
            provenance = {'source': NEW, 'archiveSha256': hashlib.sha256(archive).hexdigest(), 'manifestSha256': fmt.digest(raw)}
            (folder / 'worker-provenance.json').write_bytes(fmt.canonical(provenance))
            env = {**context(), 'PATH': os.environ.get('PATH', '/usr/bin:/bin')}
            script = str(ROOT / 'scripts/bank-import-worker-statement.py')
            ok = subprocess.run([sys.executable, '-I', '-B', script, str(folder), NEW, str(Path(tmp) / 'statement.json')],
                                capture_output=True, text=True, env=env)
            self.assertEqual(ok.returncode, 0, ok.stderr)
            statement = stmt.validate((Path(tmp) / 'statement.json').read_bytes(), now=time.time())
            self.assertEqual(statement['archiveSha256'], hashlib.sha256(archive).hexdigest())
            self.assertEqual(statement['ref'], 'refs/heads/alpha')
            for name, refused_env in (('branch', {**env, 'GITHUB_REF': 'refs/heads/claude/x'}),
                                      ('source', env)):
                with self.subTest(case=name):
                    source = 'f' * 40 if name == 'source' else NEW
                    bad = subprocess.run([sys.executable, '-I', '-B', script, str(folder), source, str(Path(tmp) / (name + '.json'))],
                                         capture_output=True, text=True, env=refused_env)
                    self.assertNotEqual(bad.returncode, 0)
                    self.assertFalse((Path(tmp) / (name + '.json')).exists())



def fixture_check(ok, message):
    if not ok:
        raise ValueError(message)


class ResumeFlow:
    """The REAL reviewed update flow (update.upgrade drain then activate) on a signed.ResumeWeb, with the deterministic
    systemd/HTTP/process adapters of bank-import-worker-upgrade-tests.py's UpgradeFlowFixture. Deployment records, the
    running build and the installer runtime proof are real files read through ResumeWeb.deployment_state."""

    def __init__(self, root):
        self.root = root
        self.events, self.deadlines = [], []
        self.web_active, self.health_status, self.health_body = True, 200, b'{"status":"ok"}\n'
        self.previous_worker, self.source, self.old_build, self.new_build = OLD, NEW, OLD_BUILD, BUILD
        self.app = root / 'app'
        (self.app / 'releases').mkdir(parents=True)
        self.webapp = root / 'webapp'
        (self.webapp / '.next').mkdir(parents=True)
        (self.webapp / '.next/BUILD_ID').write_text(BUILD + '\n')
        self.state = root / 'state'
        self.state.mkdir()
        (self.state / 'current').write_text('result=failed\nref=' + NEW + '\nbuild_id=' + BUILD +
                                            '\nphase=ci-build-health\nexit_code=1\nstarted_at=1796166468\nfinished_at=1796167395\n')
        (self.state / 'last-ok').write_text('result=ok\nref=' + OLD + '\nbuild_id=' + OLD_BUILD + '\n')
        self.runtime = root / 'ci-builds' / INSTALL / 'runtime.json'
        self.runtime.parent.mkdir(parents=True)
        self.runtime.write_text(json.dumps({'kind': signed.RUNTIME_KIND, 'source': NEW, 'installId': INSTALL, 'nextBuildId': BUILD,
                                            'healthStatus': 200, 'verifiedAt': '2026-12-01T23:13:01.234Z',
                                            'releaseAuthorized': False, 'fullMigrationLedgerVerified': True}))
        self.unit, self.env = root / 'worker.service', root / 'worker.env'
        self.env.write_bytes(b'DATABASE_URL="fictional"\n')
        self.archive = root / 'package.zip'
        self.archive.write_bytes(b'authenticated fictional archive')
        self.node = root / 'node'
        self.node.write_text('fictional')
        self.old_release = self.app / 'releases' / OLD
        self.old_release.mkdir()
        self.report = {'MainPID': '123', 'ActiveState': 'active', 'SubState': 'running', 'NRestarts': '0', 'Result': 'success',
                       'ExecMainStatus': '0', 'Restart': 'on-failure', 'SendSIGKILL': 'yes', 'NeedDaemonReload': 'no',
                       'UnitFileState': 'enabled'}
        self.inner = SimpleNamespace(ROOT=self.app, NODE=self.node, UNIT=self.unit, ENV=self.env, USER='fictional', SOURCE=self.webapp,
                                     check=fixture_check, command=self.command, root_protected=self.protected,
                                     read_bounded=lambda path, limit: Path(path).read_bytes()[:limit + 1],
                                     service_unit=self.service_unit, validate_service=lambda *_: None, write_new=self.write_new,
                                     install_lock_directory=lambda: root, snapshot_archive=self.snapshot)
        self.unit.write_text(self.service_unit(OLD))
        self.unit_hash, self.env_hash = update.digest(self.unit.read_bytes()), update.digest(self.env.read_bytes())
        (self.old_release / 'worker-install-v2.json').write_text(json.dumps(
            {'source': OLD, 'unitSha256': self.unit_hash, 'selectedEnvironmentSha256': self.env_hash, 'serviceStable': True}))
        self.manifest = {'entries': [{'path': 'package.json', 'type': 'file', 'mode': 0o644}]}
        canonical = lambda value: json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
        self.fmt = SimpleNamespace(MAX_ARCHIVE=1024, canonical=canonical, digest=update.digest, extract_archive=self.extract,
                                   inspect_archive=lambda *_: self.manifest)
        self.web = signed.ResumeWeb(self.inner, NEW, BUILD, ((OLD, OLD_BUILD), (root / 'ci-builds', INSTALL, self.runtime.read_bytes())))

    def service_unit(self, source):
        return 'WorkingDirectory=' + str(self.app / 'releases' / source) + '\nRestart=on-failure\n'

    def protected(self, path, regular=False):
        fixture_check(Path(path).is_relative_to(self.root) and Path(path).exists() and not Path(path).is_symlink(), 'unsafe fixture path')

    def write_new(self, path, raw, mode):
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, mode)
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw)

    def snapshot(self, source, target, expected, limit):
        raw = Path(source).read_bytes()
        fixture_check(update.digest(raw) == expected, 'archive digest differs')
        Path(target).write_bytes(raw)

    def extract(self, archive, destination, *_):
        (Path(destination) / 'package.json').write_text('fictional package')
        return self.manifest

    def health(self, host, port, timeout):
        def request(method, path, headers):
            self.events.append('web-health')
        return SimpleNamespace(request=request, close=lambda: None,
                               getresponse=lambda: SimpleNamespace(status=self.health_status, read=lambda limit: self.health_body[:limit]))

    def command(self, argv):
        self.events.append(list(argv))
        self.deadlines.append(getattr(self.inner, 'VERIFIED_OPERATION_DEADLINE', None))
        if argv == [str(self.node), '--version']:
            return SimpleNamespace(stdout='v22.23.3\n')
        if argv == ['/usr/bin/systemctl', 'is-active', '--quiet', 'aihr']:
            fixture_check(self.web_active, 'web service inactive')
        if 'daemon-reload' in argv:
            quarantine = 'SendSIGKILL=no' in self.unit.read_text()
            self.report.update(Restart='no' if quarantine else 'on-failure', SendSIGKILL='no' if quarantine else 'yes', NeedDaemonReload='no')
        elif 'kill' in argv:
            self.report.update(MainPID='0', ActiveState='inactive', SubState='dead')
        elif 'start' in argv:
            self.report.update(MainPID='456', ActiveState='active', SubState='running')
        elif 'disable' in argv:
            self.report['UnitFileState'] = 'disabled'
        elif 'stop' in argv:
            self.report.update(MainPID='0', ActiveState='inactive', SubState='dead')
        return SimpleNamespace(stdout='', returncode=0)

    def properties(self, base):
        # The drain's observation loop runs under base.VERIFIED_OPERATION_DEADLINE: record what the bundle itself sees.
        self.deadlines.append(getattr(self.inner, 'VERIFIED_OPERATION_DEADLINE', None))
        return dict(self.report)

    def invoke(self, phase):
        values = {'previous-web-source': NEW, 'previous-web-build': BUILD, 'previous-worker-source': OLD, 'source': NEW,
                  'build-id': BUILD, 'archive': str(self.archive), 'archive-sha256': update.digest(self.archive.read_bytes()),
                  'lock-sha256': '1' * 64, 'package-sha256': '2' * 64, 'unit-sha256': self.unit_hash, 'worker-env-sha256': self.env_hash}
        original_fstat = os.fstat
        def root_lock(fd):
            info = original_fstat(fd)
            return SimpleNamespace(st_mode=info.st_mode, st_uid=0, st_nlink=info.st_nlink)
        with contextlib.ExitStack() as stack:
            stack.enter_context(patch.object(signed, 'STATE', self.state))
            stack.enter_context(patch.object(update.os, 'geteuid', return_value=0))
            stack.enter_context(patch.object(update.os, 'fstat', side_effect=root_lock))
            stack.enter_context(patch.object(update, 'properties', side_effect=self.properties))
            stack.enter_context(patch.object(update, 'HTTPConnection', side_effect=self.health))
            stack.enter_context(patch.object(update, 'validate_process', side_effect=lambda _, report, source: int(report['MainPID'])))
            stack.enter_context(patch.object(update.time, 'sleep'))
            stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
            stack.enter_context(contextlib.redirect_stderr(io.StringIO()))
            update.upgrade([phase, *[part for key, value in values.items() for part in ('--' + key, value)]], self.fmt, self.web)

    @property
    def operation(self):
        return self.app / 'upgrades' / NEW


class ResumeFlowTests(unittest.TestCase):
    def test_real_drain_and_activation_run_on_the_pinned_resume_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            f = ResumeFlow(Path(tmp).resolve())
            f.invoke('drain')
            drained = json.loads((f.operation / 'drained.json').read_text())
            self.assertEqual((drained['identity']['previous_web_source'], drained['identity']['previous_web_build'],
                              drained['identity']['previous_worker_source'], drained['identity']['build_id']), (NEW, BUILD, OLD, BUILD))
            self.assertTrue(any(isinstance(value, float) for value in f.deadlines), 'the drain deadline reached the bundle')
            self.assertIsNone(getattr(f.inner, 'VERIFIED_OPERATION_DEADLINE', None), 'and was restored after the drain')
            self.assertEqual(f.unit.read_text(), f.service_unit(OLD))
            f.invoke('activate')
            accepted = json.loads((f.operation / 'activated.json').read_text())
            self.assertEqual((accepted['source'], accepted['webBuildId'], accepted['previousWorkerSource'], accepted['workerPid']),
                             (NEW, BUILD, OLD, 456))
            self.assertFalse(accepted['journeyVerified'])
            self.assertEqual(f.unit.read_text(), f.service_unit(NEW))
            self.assertGreaterEqual(f.events.count('web-health'), 4, 'health brackets before drain and around activation')
            self.assertTrue(f.old_release.is_dir())

    def test_real_drain_and_activation_with_the_worker_behind_last_ok(self):
        # 16 December 2026: last-ok is a third release; the worker (OLD) never moved to it.
        with tempfile.TemporaryDirectory() as tmp:
            f = ResumeFlow(Path(tmp).resolve())
            third = ('c' * 40, 'fictionalBuild2')
            (f.state / 'last-ok').write_text('result=ok\nref=' + third[0] + '\nbuild_id=' + third[1] + '\n')
            f.web = signed.ResumeWeb(f.inner, NEW, BUILD, (third, (f.root / 'ci-builds', INSTALL, f.runtime.read_bytes())))
            f.invoke('drain')
            drained = json.loads((f.operation / 'drained.json').read_text())
            self.assertEqual(drained['identity']['previous_worker_source'], OLD)
            f.invoke('activate')
            accepted = json.loads((f.operation / 'activated.json').read_text())
            self.assertEqual((accepted['source'], accepted['previousWorkerSource']), (NEW, OLD))
            self.assertEqual(f.unit.read_text(), f.service_unit(NEW))

    def test_real_activation_refuses_when_the_resume_records_change_after_the_drain(self):
        for defect in ('current', 'last-ok', 'runtime', 'build', 'health'):
            with self.subTest(defect=defect), tempfile.TemporaryDirectory() as tmp:
                f = ResumeFlow(Path(tmp).resolve())
                f.invoke('drain')
                if defect == 'current':
                    (f.state / 'current').write_text((f.state / 'current').read_text().replace('result=failed', 'result=ok'))
                elif defect == 'last-ok':
                    (f.state / 'last-ok').write_text('result=ok\nref=' + 'c' * 40 + '\nbuild_id=' + OLD_BUILD + '\n')
                elif defect == 'runtime':
                    f.runtime.write_text(f.runtime.read_text().replace('"healthStatus": 200', '"healthStatus": 200 '))
                elif defect == 'build':
                    (f.webapp / '.next/BUILD_ID').write_text('anotherBuild\n')
                else:
                    f.health_status = 503
                with self.assertRaises(ValueError):
                    f.invoke('activate')
                self.assertEqual(f.unit.read_text(), f.service_unit(OLD), 'no unit change')
                self.assertFalse((f.operation / 'activated.json').exists())

if __name__ == '__main__':
    unittest.main()
