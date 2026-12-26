"""Staging-only passwordless worker upgrade (ADR-0185, deploy/systemd/BANK-IMPORT.md).

Installed once by the owner as a root-owned, hash-pinned self-contained bundle at
/usr/local/sbin/aihr-worker-upgrade (scripts/aihr-worker-upgrade-bundle.py). One sudoers line lets the deploy
user run exactly `aihr-worker-upgrade check` and `aihr-worker-upgrade upgrade`, nothing else.

The caller chooses only the mode. Everything else is either:
- root-owned configuration the owner installed (installation pins, the workflow's public key), or
- untrusted inbox bytes in /var/tmp/aihr-worker-upgrade, admitted only through the workflow signature.

It never accepts a caller-supplied hash, path, unit, environment or command. It installs a package only when
the signing key of the protected `staging-worker-signing` Actions environment signed a statement that the
reviewed workflow on main or alpha built exactly these bytes from exactly the web source staging runs now,
and the caller holds the shared staging lease for that source. The update itself is the unchanged reviewed
staging flow in bank_import_worker_upgrade_v1.py: observed-unit and receipt checks, graceful drain (no SIGKILL),
activation, three stable observations and the worker-install-v2 receipt. /etc/aihr/import-worker.env is only
read (hashed), never written. No executable from deploy-user-writable state runs as root: the lease check runs
the native coordinator as the deploy user, the signature check runs the root-owned /usr/bin/ssh-keygen.
Production refuses: the installation must match the root-pinned staging machine identity and layout.
"The web source staging runs now" is last-ok, or, only in the exact resume-after-activation state (web_release), the
signed source's own deploy that activated its build and failed only at the final worker check.
No entry point or source imports here; the bundle supplies fmt, base, update and stmt.
"""
from datetime import datetime
import fcntl
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import selectors
import shutil
import stat
import subprocess
import sys
import tempfile
import time

MODES = ('check', 'upgrade')
HELPER = Path('/usr/local/sbin/aihr-worker-upgrade')
RUNNING_DESCRIPTOR = re.compile('/dev/fd/([0-9]{1,4})')
CONFIG = Path('/etc/aihr/worker-upgrade')
INSTALLATION = CONFIG / 'installation.json'
ALLOWED_SIGNERS = CONFIG / 'allowed_signers'
INSTALLATION_KIND = 'aihr-staging-worker-upgrade-installation/v1'
INSTALLATION_FIELDS = {'format', 'kind', 'target', 'machineId', 'deployUser', 'deployUid'}
MACHINE_ID = Path('/etc/machine-id')
# The customer production layout (bank_import_worker_production_v1.py) keeps the web environment here.
PRODUCTION_MARKERS = (Path('/etc/aihr/runtime.env'),)
STATE = Path('/var/tmp/aihr-deploy')
QUEUE = STATE / 'staging-release-queue'
COORDINATOR = QUEUE / 'coordinator.py'
OPERATIONS_LOCK = QUEUE / 'operations.lock'
INBOX = Path('/var/tmp/aihr-worker-upgrade')
INBOX_FILES = {'archive': 'worker-package.zip', 'statement': 'worker-statement.json',
               'signature': 'worker-statement.json.sig', 'lease': 'lease.json'}
SSH_KEYGEN = Path('/usr/bin/ssh-keygen')
PYTHON = Path('/usr/bin/python3')
QUEUE_PROTOCOL = 'aihr-staging-queue/v1'
# Lease phases in which a worker change belongs to the held window. accepting/capturing would invalidate
# acceptance evidence already being collected, so they refuse.
LEASE_PHASES = ('claimed', 'installing', 'arrived')
RESUMABLE_DRAIN = {'authenticated-worker.zip', 'release', 'drained.json'}
# ADR-0185 amendment (2 December 2026): the one failed deploy record the helper may treat as the running web. deploy.sh
# activated the exact CI build and failed only at its final import-worker check, because the release adds a bulk-job kind
# the old worker cannot serve (docs/CI-STAGING-VERIFICATION-POLICY.md "Resume after activation"). resume-arrival then needs
# a live matching worker, and only this helper can provide one without the owner's sudo.
RESUME_PHASE = 'ci-build-health'
RESUME_LEASE_PHASE = 'installing'
# deploy.sh sets phase ci-build-health BEFORE staging-build-install.mjs confirm-runtime, so the phase alone cannot tell a
# worker-check failure from a failed runtime/ledger proof. The installer's own persisted proof can: confirm-runtime
# writes ~/.aihr-ci-builds/<installId>/runtime.json only after the runtime contract, byte inventory, boot, PID, health
# and full migration ledger verified, and deploy.sh reaches the worker check only after that.
CI_INSTALL_STORE = '.aihr-ci-builds'
RUNTIME_KIND = 'CI_BUILD_ACTIVE_SERVICE_VERIFIED_NOT_FULL_ARRIVAL'
INSTALL_ID = re.compile('[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')
MAX_CI_INSTALLS = 512
MAX_RUNTIME_RECORD = 1024 * 1024
# Release retention (owner, 19 December 2026): after a verified activation keep only the new release and the worker source
# it replaced. Only direct children of /opt/aihr-import/releases named as a source SHA are ever candidates.
RELEASE_NAME = re.compile('[a-f0-9]{40}')
PRUNE_PREFIX = 'pruned-release-'
MAX_PRUNE_MESSAGE = 300
# Attempt leftovers (owner, 26 December 2026): a finished attempt keeps its records, not its 1.4 GB of bytes. The package
# and the drain's unpacked copy are never read again once activated.json exists: activate extracts a fresh release.
ATTEMPT_PREFIX = 'cleared-attempt-'
ATTEMPT_PACKAGE = 'authenticated-worker.zip'
ATTEMPT_COPY = 'release'
ATTEMPT_RECORDS = {'drained.json', 'activated.json', 'signed-upgrade.json', 'ci-runtime-started.json', 'prior-unit.service',
                   'stopped-prior.json'}
SIGNER_LINE = re.compile(r'([A-Za-z0-9._-]+) namespaces="([a-z0-9-]+)" ssh-ed25519 ([A-Za-z0-9+/]+={0,2})( [ -~]{0,200})?\n')
MAX_CHILD_OUTPUT = 65536


def refuse(base, ok, message):
    base.check(ok, 'signed staging upgrade: ' + message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def parse_mode(base, argv):
    refuse(base, len(argv) == 1 and argv[0] in MODES, 'exactly one fixed mode (check or upgrade) is accepted')
    return argv[0]


def running_helper(base):
    """The running script must be the installed root-owned helper. sudo executes a sha256-pinned command through the
    descriptor it verified (sudoers fdexec=digest_only, the default), so a script sees argv[0] = /dev/fd/N rather than its
    path. Require the fixed path to be root-protected, then the running file to be that exact inode."""
    base.root_protected(HELPER, regular=True)
    named = os.stat(HELPER)
    argv0 = sys.argv[0]
    descriptor = RUNNING_DESCRIPTOR.fullmatch(argv0)
    refuse(base, argv0 == str(HELPER) or descriptor is not None, 'runs only as ' + str(HELPER))
    # The interpreter could read /dev/fd/N only because that descriptor stays open in this process: stat it directly.
    running = os.fstat(int(descriptor.group(1))) if descriptor else os.stat(argv0)
    refuse(base, (running.st_dev, running.st_ino) == (named.st_dev, named.st_ino), 'the running helper is not the installed helper')


def load_json(base, path, limit, what):
    raw = base.read_bounded(path, limit)
    try:
        value = json.loads(raw)
    except ValueError:
        value = None
    refuse(base, isinstance(value, dict), what + ' is not a JSON object')
    return raw, value


def installation(base):
    """Root-owned pins written once by the owner. Never derived from the caller or the deploy user's files."""
    base.root_protected(INSTALLATION, regular=True)
    _, pins = load_json(base, INSTALLATION, 4096, 'installation pins')
    refuse(base, set(pins) == INSTALLATION_FIELDS and pins['format'] == 1 and pins['kind'] == INSTALLATION_KIND,
           'installation pins differ from the reviewed schema')
    refuse(base, pins['target'] == 'alpha-staging', 'this installation is not the staging target')
    refuse(base, isinstance(pins['machineId'], str) and re.fullmatch('[a-f0-9]{32}', pins['machineId']),
           'pinned machine identity required')
    refuse(base, isinstance(pins['deployUser'], str) and re.fullmatch('[a-z_][a-z0-9_-]{0,31}', pins['deployUser']) and
           type(pins['deployUid']) is int and pins['deployUid'] > 0, 'pinned deploy identity required')
    return pins


def staging_host(base, pins):
    """Refuse on production or any other host: machine identity, production layout and web identity."""
    base.root_protected(MACHINE_ID, regular=True)
    refuse(base, base.read_bounded(MACHINE_ID, 64).decode('ascii', 'replace').strip() == pins['machineId'],
           'host machine identity is not the pinned staging host (production and other hosts refuse)')
    for marker in PRODUCTION_MARKERS:
        refuse(base, not os.path.lexists(marker), 'production installation layout detected')
    try:
        account = pwd.getpwnam(pins['deployUser'])
    except KeyError:
        account = None
    refuse(base, account is not None and account.pw_uid == pins['deployUid'], 'pinned deploy identity is absent')
    web = base.command(['/usr/bin/systemctl', 'show', 'aihr.service', '--no-pager', '--property=User',
                        '--property=WorkingDirectory']).stdout
    web = dict(line.split('=', 1) for line in web.splitlines() if '=' in line)
    refuse(base, web.get('User') == pins['deployUser'] and web.get('WorkingDirectory') == str(base.SOURCE),
           'web service is not the staging layout')
    info = STATE.lstat()
    refuse(base, stat.S_ISDIR(info.st_mode) and info.st_uid == pins['deployUid'], 'staging deployment records are absent')
    return account


def trust_root(base, stmt):
    """Exactly one Ed25519 key for the one principal and namespace; no certificate authority or other option."""
    base.root_protected(ALLOWED_SIGNERS, regular=True)
    raw = base.read_bounded(ALLOWED_SIGNERS, 4096)
    try:
        text = raw.decode('ascii')
    except UnicodeDecodeError:
        text = ''
    match = SIGNER_LINE.fullmatch(text)
    refuse(base, match is not None and match.group(1) == stmt.PRINCIPAL and match.group(2) == stmt.NAMESPACE,
           'root-pinned workflow key differs from the reviewed single-key format')
    return digest(raw)


def deploy_owned_directory(base, path, uid):
    info = path.lstat()
    refuse(base, stat.S_ISDIR(info.st_mode) and not stat.S_ISLNK(info.st_mode) and info.st_uid == uid and
           stat.S_IMODE(info.st_mode) == 0o700, str(path) + ' must be a private directory of the deploy user')
    for parent in path.parents:
        p = parent.lstat()
        sticky = parent in (Path('/var/tmp'), Path('/tmp')) and p.st_uid == 0 and bool(p.st_mode & stat.S_ISVTX)
        refuse(base, stat.S_ISDIR(p.st_mode) and not stat.S_ISLNK(p.st_mode) and p.st_uid in (0, uid) and
               (not p.st_mode & 0o022 or sticky), 'unreviewed writable ancestor of ' + str(path))


class QueueLock:
    """Shared native operation lock, held for the whole run, so handback/abort/recover cannot complete mid-upgrade."""

    def __init__(self, base, uid):
        deploy_owned_directory(base, QUEUE, uid)
        self.fd = os.open(OPERATIONS_LOCK, os.O_RDWR | os.O_NOFOLLOW)  # Existing native file only; never create.
        try:
            info = os.fstat(self.fd)
            refuse(base, stat.S_ISREG(info.st_mode) and info.st_uid == uid and info.st_nlink == 1 and
                   stat.S_IMODE(info.st_mode) == 0o600, 'native operation lock identity differs')
            try:
                fcntl.flock(self.fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                refuse(base, False, 'staging queue operation in progress (exclusive lock held)')
        except BaseException:
            os.close(self.fd)
            raise

    def close(self):
        os.close(self.fd)


def bounded_child(base, argv, account, request, timeout=15):
    """Run as the deploy user with cleared groups and a fixed environment; bounded output and time."""
    environment = {'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'HOME': account.pw_dir, 'USER': account.pw_name,
                   'LOGNAME': account.pw_name, 'PYTHONNOUSERSITE': '1', 'PYTHONSAFEPATH': '1'}
    # Root drops to the deploy user with no supplementary groups before exec; never runs this file as root.
    kwargs = {} if os.getuid() == account.pw_uid else {'user': account.pw_uid, 'group': account.pw_gid, 'extra_groups': []}
    process = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               cwd='/', env=environment, start_new_session=True, close_fds=True, **kwargs)
    deadline = time.monotonic() + timeout
    chunks = []
    size = 0
    try:
        process.stdin.write(request)
        process.stdin.close()
        with selectors.DefaultSelector() as streams:
            streams.register(process.stdout, selectors.EVENT_READ)
            while streams.get_map():
                remaining = deadline - time.monotonic()
                refuse(base, remaining > 0, 'lease check timed out')
                for key, _ in streams.select(min(remaining, 0.25)):
                    block = os.read(key.fd, 65536)
                    if not block:
                        streams.unregister(key.fileobj)
                        continue
                    size += len(block)
                    refuse(base, size <= MAX_CHILD_OUTPUT, 'lease check output exceeds bound')
                    chunks.append(block)
        code = process.wait(timeout=max(0.001, deadline - time.monotonic()))
    except BaseException:
        process.kill()
        process.wait()
        raise
    finally:
        process.stdout.close()
    refuse(base, code == 0, 'the shared staging lease is not held by this caller')
    return b''.join(chunks)


def held_lease(base, lease, account, source, required_phase=None):
    """Coordination check, not a security boundary: the queue belongs to the deploy user. It stops a session
    from upgrading the worker outside its own window for the running source. The resume-after-activation state admits
    only its own installing window (required_phase)."""
    request = json.dumps({'protocol': QUEUE_PROTOCOL, 'action': 'assert', 'actor': 'root-signed-worker-upgrade',
                          **{key: lease[key] for key in ('batch', 'epoch', 'candidate', 'token')}}).encode()
    raw = bounded_child(base, [str(PYTHON), '-I', '-B', str(COORDINATOR)], account, request)
    try:
        held = json.loads(raw)
    except ValueError:
        held = None
    refuse(base, isinstance(held, dict) and held.get('protocol') == QUEUE_PROTOCOL and held.get('releaseAuthorized') is False and
           held.get('batch') == lease['batch'] and held.get('epoch') == lease['epoch'] and held.get('candidate') == source,
           'the shared staging lease is not held for the running source')
    refuse(base, held.get('phase') in LEASE_PHASES, 'the held lease phase does not admit a worker change')
    refuse(base, required_phase is None or held.get('phase') == required_phase,
           'resume after activation admits only the held ' + str(required_phase) + ' lease of that release')
    return held['phase']


def inbox(base, uid):
    deploy_owned_directory(base, INBOX, uid)
    return {key: INBOX / name for key, name in INBOX_FILES.items()}


def lease_credential(base, path):
    _, lease = load_json(base, path, 4096, 'lease credential')
    refuse(base, set(lease) == {'protocol', 'batch', 'epoch', 'candidate', 'token', 'releaseAuthorized'} and
           lease['protocol'] == QUEUE_PROTOCOL and lease['releaseAuthorized'] is False and
           isinstance(lease['batch'], str) and type(lease['epoch']) is int and isinstance(lease['token'], str) and
           isinstance(lease['candidate'], str), 'held lease credential has an unreviewed format')
    return lease


def verify_signature(base, stmt, private, statement_raw, signature_raw):
    """ssh-keygen -Y verify over the exact statement bytes, under the pinned principal and namespace only."""
    base.root_protected(SSH_KEYGEN, regular=True)
    signature = private / 'statement.sig'
    base.write_new(signature, signature_raw, 0o400)
    result = base.command([str(SSH_KEYGEN), '-Y', 'verify', '-f', str(ALLOWED_SIGNERS), '-I', stmt.PRINCIPAL,
                           '-n', stmt.NAMESPACE, '-s', str(signature)],
                          input=statement_raw.decode('ascii'), allow_failure=True)
    refuse(base, result.returncode == 0, 'package statement is not signed by the pinned workflow key')


def deployment_records(base):
    """The two staging deployment records, parsed. No pending deploy may be in flight."""
    refuse(base, not os.path.lexists(STATE / 'pending'), 'staging deployment pending')
    raws = [base.read_bounded(STATE / name, 65536) for name in ('current', 'last-ok')]
    current, last_ok = [dict(line.split('=', 1) for line in raw.decode().splitlines() if '=' in line) for raw in raws]
    return raws, current, last_ok


def exact_identity(source, build):
    return (isinstance(source, str) and re.fullmatch('[a-f0-9]{40}', source) is not None and
            isinstance(build, str) and re.fullmatch('[A-Za-z0-9_-]{1,160}', build) is not None)


def running_build(base):
    return base.read_bounded(Path(base.SOURCE) / '.next/BUILD_ID', 1024).decode('ascii', 'replace').strip()


def epoch_seconds(base, value, what):
    refuse(base, isinstance(value, str) and re.fullmatch('[0-9]{1,12}', value) is not None, what + ' required')
    return int(value)


def read_runtime(base, store, name):
    """One runtime.json, read without following links: the store is opened O_NOFOLLOW|O_DIRECTORY, then <installId> and
    runtime.json relative to it, each O_NOFOLLOW, so a swapped symlink cannot redirect root's read. runtime.json opens
    O_NONBLOCK and must be a regular file by fstat, so a FIFO cannot block root while it holds the queue lock.
    None for an entry that is not a real directory holding a regular runtime.json; otherwise its bounded bytes."""
    directory = open_store(store)
    try:
        return read_install(base, directory, name)
    finally:
        os.close(directory)


def open_store(store):
    return os.open(store, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)


def read_install(base, directory, name):
    """runtime.json of one install, relative to the already-open store descriptor (see read_runtime)."""
    try:
        install = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=directory)
    except OSError:
        return None  # A symlink (ELOOP), a non-directory (ENOTDIR) or a vanished entry.
    try:
        try:
            fd = os.open('runtime.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=install)
        except OSError:
            return None  # Absent, or a symlink.
        try:
            if not stat.S_ISREG(os.fstat(fd).st_mode):
                return None  # A FIFO, device or directory: never read.
            chunks, size = [], 0
            while True:
                block = os.read(fd, 65536)
                if not block:
                    break
                size += len(block)
                refuse(base, size <= MAX_RUNTIME_RECORD, 'a runtime proof exceeds its bound')
                chunks.append(block)
            return b''.join(chunks)
        finally:
            os.close(fd)
    finally:
        os.close(install)


def verified_runtime(base, home, source, build, started, finished):
    """Exactly one installer runtime proof for this deploy: kind CI_BUILD_ACTIVE_SERVICE_VERIFIED_NOT_FULL_ARRIVAL for the
    exact source and build, full migration ledger verified, health 200, verified within the failed deploy's own
    [started_at, finished_at]. A failed confirm-runtime leaves none, so it refuses. Returns (store, installId, raw)."""
    store = Path(home) / CI_INSTALL_STORE
    try:
        directory = open_store(store)
    except OSError:
        directory = None
    refuse(base, directory is not None, 'the CI installation store is absent or not a real directory')
    try:
        return only_runtime(base, store, directory, source, build, started, finished)
    finally:
        os.close(directory)


def only_runtime(base, store, directory, source, build, started, finished):
    found, installs = [], 0
    for name in sorted(os.listdir(directory)):
        if not INSTALL_ID.fullmatch(name):
            continue
        installs += 1
        refuse(base, installs <= MAX_CI_INSTALLS, 'the CI installation store exceeds its bound (BANK-IMPORT.md: clean up old installs)')
        raw = read_install(base, directory, name)
        if raw is None:
            continue
        try:
            record = json.loads(raw)
        except ValueError:
            record = None
        if not isinstance(record, dict) or record.get('source') != source or record.get('nextBuildId') != build:
            continue
        try:
            verified = datetime.fromisoformat(str(record.get('verifiedAt')).replace('Z', '+00:00')).timestamp()
        except ValueError:
            verified = None
        if verified is None or not started <= verified <= finished:
            continue  # Another deploy of the same build, not this one.
        refuse(base, record.get('kind') == RUNTIME_KIND and record.get('installId') == name and
               record.get('healthStatus') == 200 and record.get('fullMigrationLedgerVerified') is True and
               record.get('releaseAuthorized') is False,
               'this deploy\'s runtime proof did not verify the active service and full migration ledger')
        found.append((store, name, raw))
    refuse(base, len(found) == 1, 'exactly one verified runtime proof of this deploy is required')
    return found[0]


def web_release(base, source, home):
    """The exact web source/build this helper may treat as running, and how it was admitted.

    Normally that is the last successful deploy (`last-ok`; the reviewed staging deployment-record check runs later in
    healthy_web_state). The ONE other admitted state is "resume after activation": `current` is the signed source's own
    deploy, failed at `ci-build-health` while its exact build is the one running. The previous release stays in
    `last-ok`, exit code 1, and the installer's runtime proof of that deploy exists (verified_runtime). Every other failed
    or unfinished record refuses, as before. Returns (source, build, resumed), where resumed is None normally and
    ((previous source, build), (store, installId, raw)) when resuming.
    """
    _, current, last_ok = deployment_records(base)
    previous = (last_ok.get('ref'), last_ok.get('build_id'))
    refuse(base, exact_identity(*previous), 'exact running web identity required')
    if current.get('result') == 'ok':
        return previous[0], previous[1], None
    refuse(base, current.get('result') == 'failed' and current.get('phase') == RESUME_PHASE and current.get('exit_code') == '1',
           'the current deploy record is neither successful nor a failure at its final worker check')
    resumed = (current.get('ref'), current.get('build_id'))
    refuse(base, exact_identity(*resumed), 'exact running web identity required')
    refuse(base, resumed[0] == source, 'the signed source is not the web source staging runs now')
    refuse(base, resumed[0] != previous[0], 'resume after activation needs a previous release in last-ok')
    refuse(base, running_build(base) == resumed[1], 'the running build is not the failed deploy\'s activated build')
    started = epoch_seconds(base, current.get('started_at'), 'deploy start time')
    finished = epoch_seconds(base, current.get('finished_at'), 'deploy finish time')
    refuse(base, started <= finished, 'deploy times are inverted')
    runtime = verified_runtime(base, home, resumed[0], resumed[1], started, finished)
    return resumed[0], resumed[1], (previous, runtime)


class ResumeWeb:
    """`base` for the reviewed update flow while resuming after activation. Every attribute is the bundle's own, except
    deployment_state: it admits exactly the pinned record pair (current = the signed source's own deploy failed at
    ci-build-health with its build running; last-ok = the pinned previous release) and returns the raw records, so the
    update flow's equality brackets still refuse any change. healthy_web_state still requires `aihr` active and /health ok."""

    def __init__(self, base, source, build, resumed):
        previous, runtime = resumed
        object.__setattr__(self, '_pinned', (base, source, build, previous, runtime))

    def __getattr__(self, name):
        return getattr(object.__getattribute__(self, '_pinned')[0], name)

    def __setattr__(self, name, value):
        # The reviewed drain bounds the bundle's own commands through base.VERIFIED_OPERATION_DEADLINE: writes reach the bundle.
        setattr(object.__getattribute__(self, '_pinned')[0], name, value)

    def __delattr__(self, name):
        delattr(object.__getattribute__(self, '_pinned')[0], name)

    def deployment_state(self, source, build):
        base, pinned_source, pinned_build, previous, runtime = object.__getattribute__(self, '_pinned')
        refuse(base, (source, build) == (pinned_source, pinned_build), 'resume after activation admits only its own web identity')
        raws, current, last_ok = deployment_records(base)
        refuse(base, current.get('result') == 'failed' and current.get('phase') == RESUME_PHASE and current.get('exit_code') == '1' and
               current.get('ref') == source and current.get('build_id') == build,
               'the failed deploy record changed during resume after activation')
        refuse(base, read_runtime(base, runtime[0], runtime[1]) == runtime[2], 'the runtime proof changed during resume after activation')
        refuse(base, (last_ok.get('ref'), last_ok.get('build_id')) == previous, 'last-ok changed during resume after activation')
        refuse(base, running_build(base) == build, 'running build identity changed')
        return raws


def installed_worker(base):
    """Prior worker source, unit and environment digests are read by root from root-owned files, never supplied."""
    base.root_protected(base.UNIT, regular=True)
    base.root_protected(base.ENV, regular=True)
    unit = base.read_bounded(base.UNIT, 65536)
    found = re.findall(rb'^WorkingDirectory=/opt/aihr-import/releases/([a-f0-9]{40})$', unit, re.M)
    refuse(base, len(found) == 1, 'installed worker unit has no single managed release')
    return found[0].decode(), digest(unit), digest(base.read_bounded(base.ENV, 1024**2))


def managed_arguments(identity, phase):
    names = ('previous-web-source', 'previous-web-build', 'previous-worker-source', 'source', 'build-id', 'archive',
             'archive-sha256', 'lock-sha256', 'package-sha256', 'unit-sha256', 'worker-env-sha256')
    # One '--name=value' word each: a Next.js build ID may start with '-' (staging -zYal3feMhD_6BwlPiWqC, 23 Dec 2026),
    # which argparse reads as an option when it is passed as a separate word.
    return [phase, *[f'--{name}={identity[name]}' for name in names]]


def existing_attempt(base, source):
    """None for a fresh update; 'activate' only for this tool's own complete drain awaiting activation."""
    operation = base.ROOT / 'upgrades' / source
    if not os.path.lexists(operation):
        return None
    base.root_protected(operation)
    refuse(base, {item.name for item in operation.iterdir()} == RESUMABLE_DRAIN,
           'an existing update attempt for this source needs administrator recovery (BANK-IMPORT.md)')
    return 'activate'


def verified_new_worker(base, update, source):
    """Pruning precondition, read again after activation returned: the unit names exactly the new release, the live
    service runs it active with no restart, and its root-owned worker-install-v2.json receipt (written by activate only
    after three stable observations) names this source and the PID still running. An optional `current` link under the
    install root must point at the new release. Any difference refuses pruning; it never touches the activation."""
    releases = base.ROOT / 'releases'
    base.root_protected(releases)
    unit_source, _, _ = installed_worker(base)
    refuse(base, unit_source == source, 'the worker unit does not name the new release; nothing pruned')
    report = update.properties(base)
    base.validate_service(report, releases / source)
    refuse(base, report.get('ActiveState') == 'active' and report.get('SubState') == 'running' and
           report.get('NRestarts') == '0', 'the new worker is not active and stable; nothing pruned')
    receipt = releases / source / 'worker-install-v2.json'
    base.root_protected(receipt, regular=True)
    try:
        accepted = json.loads(base.read_bounded(receipt, 65536))
    except ValueError:
        accepted = None
    refuse(base, isinstance(accepted, dict) and accepted.get('source') == source and accepted.get('serviceStable') is True and
           str(accepted.get('workerPid')) == report.get('MainPID'),
           'the new release receipt does not match the running worker; nothing pruned')
    current = base.ROOT / 'current'
    if os.path.lexists(current):
        refuse(base, stat.S_ISLNK(os.lstat(current).st_mode), 'the current entry is not a link; nothing pruned')
        target = Path(os.readlink(current))
        target = target if target.is_absolute() else base.ROOT / target
        refuse(base, os.path.normpath(target) == str(releases / source), 'the current link is not the new release; nothing pruned')
    return releases


def prune_releases(base, update, source, previous):
    """Remove old worker releases after a verified activation; keep `source` (running) and `previous` (the worker source
    it just replaced, for rollback). Never raises: the upgrade has already succeeded, so a failure is reported.

    Candidates are direct children of releases/ whose name is a 40-hex source, that are real (not linked) root-owned
    directories, and that carry a worker-install-v2.json receipt. Anything else, including an unaccepted release left
    for administrator recovery, a symlink or an odd name, is left untouched and listed as retained. A candidate is
    first renamed into the root-private signed-upgrade-work directory, so a partial delete never leaves a damaged
    release under its own name, then deleted; leftovers of an earlier interrupted delete there are removed first."""
    result = {'kept': sorted({source, previous}), 'removed': [], 'retained': [], 'error': None}
    try:
        releases = verified_new_worker(base, update, source)
        keep = {source, previous}
        work = base.ROOT / 'signed-upgrade-work'
        base.root_protected(work)
        result['freeBytesBefore'] = free_bytes(releases)
        for name in sorted(os.listdir(work)):
            if name.startswith(PRUNE_PREFIX) and RELEASE_NAME.fullmatch(name[len(PRUNE_PREFIX):]):
                leftover = work / name
                if not os.path.islink(leftover) and os.path.isdir(leftover):
                    shutil.rmtree(leftover)
        for name in sorted(os.listdir(releases)):
            if name in keep:
                continue
            path = releases / name
            if not RELEASE_NAME.fullmatch(name):
                result['retained'].append({'name': name[:80], 'reason': 'not a release name'})
                continue
            info = os.lstat(path)
            if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
                result['retained'].append({'name': name, 'reason': 'not a real directory'})
                continue
            try:
                base.root_protected(path)
            except ValueError:
                result['retained'].append({'name': name, 'reason': 'not root-protected'})
                continue
            receipt = path / 'worker-install-v2.json'
            if not os.path.lexists(receipt) or not stat.S_ISREG(os.lstat(receipt).st_mode):
                result['retained'].append({'name': name, 'reason': 'no accepted receipt (administrator recovery)'})
                continue
            moved = work / (PRUNE_PREFIX + name)
            os.rename(path, moved)
            shutil.rmtree(moved)
            result['removed'].append(name)
        result['freeBytesAfter'] = free_bytes(releases)
    except Exception as error:  # Report, never fail or roll back the activation that already succeeded.
        result['error'] = (type(error).__name__ + ': ' + str(error))[:MAX_PRUNE_MESSAGE]
    return result


def attempt_to_keep(base, path, name):
    """Why an attempt directory stays whole, or None when its package and unpacked copy may go. Reads only."""
    if not RELEASE_NAME.fullmatch(name):
        return 'not a release name'
    info = os.lstat(path)
    if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
        return 'not a real directory'
    try:
        base.root_protected(path)
    except ValueError:
        return 'not root-protected'
    items = set(os.listdir(path))
    if 'activated.json' not in items:
        return 'did not finish (administrator recovery)'
    if items - ATTEMPT_RECORDS - {ATTEMPT_PACKAGE, ATTEMPT_COPY}:
        return 'holds something unexpected'
    try:
        base.root_protected(path / 'activated.json', regular=True)
        done = json.loads(base.read_bounded(path / 'activated.json', 65536))
    except ValueError:
        done = None
    if not isinstance(done, dict) or done.get('source') != name or done.get('serviceStable') is not True:
        return 'activation record does not match'
    for item, expected in ((ATTEMPT_PACKAGE, stat.S_ISREG), (ATTEMPT_COPY, stat.S_ISDIR)):
        if item in items:
            found = os.lstat(path / item)
            if not expected(found.st_mode) or found.st_uid != info.st_uid or found.st_dev != info.st_dev:
                return item + ' is not the expected kind'
    return None


def clear_attempts(base, update, source, previous):
    """Remove the package and unpacked copy of finished older attempts under upgrades/, after a verified activation.
    The attempt directory and its JSON records always stay, so existing_attempt still refuses to reinstall that source.
    `source` (running) and `previous` (rollback) stay whole, as does any attempt that did not finish or holds anything
    unexpected. Never raises: the upgrade has already succeeded, so a failure is reported.

    The unpacked copy is first renamed into the root-private signed-upgrade-work directory, then deleted; leftovers of an
    earlier interrupted delete there are removed first."""
    result = {'kept': sorted({source, previous}), 'cleared': [], 'alreadyClear': 0, 'retained': [], 'error': None}
    try:
        verified_new_worker(base, update, source)
        attempts = base.ROOT / 'upgrades'
        work = base.ROOT / 'signed-upgrade-work'
        base.root_protected(attempts)
        base.root_protected(work)
        result['freeBytesBefore'] = free_bytes(attempts)
        for name in sorted(os.listdir(work)):
            if name.startswith(ATTEMPT_PREFIX) and RELEASE_NAME.fullmatch(name[len(ATTEMPT_PREFIX):]):
                leftover = work / name
                if not os.path.islink(leftover) and os.path.isdir(leftover):
                    shutil.rmtree(leftover)
        for name in sorted(os.listdir(attempts)):
            if name in (source, previous):
                continue
            path = attempts / name
            reason = attempt_to_keep(base, path, name)
            if reason is not None:
                result['retained'].append({'name': name[:80], 'reason': reason})
                continue
            copy, archive = path / ATTEMPT_COPY, path / ATTEMPT_PACKAGE
            present = [item for item in (copy, archive) if os.path.lexists(item)]
            if not present:
                result['alreadyClear'] += 1
                continue
            if copy in present:
                moved = work / (ATTEMPT_PREFIX + name)
                os.rename(copy, moved)
                shutil.rmtree(moved)
            if archive in present:
                os.unlink(archive)
            result['cleared'].append(name)
        result['freeBytesAfter'] = free_bytes(attempts)
    except Exception as error:  # Report, never fail or roll back the activation that already succeeded.
        result['error'] = (type(error).__name__ + ': ' + str(error))[:MAX_PRUNE_MESSAGE]
    return result


def free_bytes(path):
    info = os.statvfs(path)
    return info.f_bavail * info.f_frsize


def run(argv, fmt, base, update, stmt, now=time.time):
    mode = parse_mode(base, argv)
    refuse(base, os.geteuid() == 0, 'runs only through the reviewed sudoers line')
    running_helper(base)
    pins = installation(base)
    account = staging_host(base, pins)
    key_sha256 = trust_root(base, stmt)
    lock = QueueLock(base, pins['deployUid'])
    private = None
    try:
        paths = inbox(base, pins['deployUid'])
        statement_raw = base.read_bounded(paths['statement'], stmt.MAX_STATEMENT)
        signature_raw = base.read_bounded(paths['signature'], 16384)
        lease = lease_credential(base, paths['lease'])
        base.root_protected(base.ROOT)
        work = base.ROOT / 'signed-upgrade-work'
        if not os.path.lexists(work):
            work.mkdir(mode=0o700)
        base.root_protected(work)
        private = Path(tempfile.mkdtemp(prefix='check-', dir=work))
        os.chmod(private, 0o700)
        verify_signature(base, stmt, private, statement_raw, signature_raw)
        statement = stmt.validate(statement_raw, now=now())
        source = statement['source']
        web_source, web_build, resumed = web_release(base, source, account.pw_dir)
        refuse(base, web_source == source, 'the signed source is not the web source staging runs now')
        web = base if resumed is None else ResumeWeb(base, web_source, web_build, resumed)
        resumed_from = None if resumed is None else resumed[0]
        required_phase = None if resumed_from is None else RESUME_LEASE_PHASE
        state = update.healthy_web_state(web, web_source, web_build)
        refuse(base, lease['candidate'] == source, 'the held lease is for a different source')
        phase = held_lease(base, lease, account, source, required_phase)
        # Untrusted archive: authenticate a root-private snapshot, then inspect its closed manifest. Equal archive
        # bytes imply an equal manifest, so the drain's own later snapshot is bound to this inspection.
        snapshot = private / 'worker-package.zip'
        base.snapshot_archive(paths['archive'], snapshot, statement['archiveSha256'], fmt.MAX_ARCHIVE)
        manifest = fmt.inspect_archive(snapshot, source, statement['lockSha256'], statement['packageSha256'])
        refuse(base, fmt.digest(fmt.canonical(manifest)) == statement['manifestSha256'], 'signed manifest differs from the package')
        previous, unit_sha256, env_sha256 = installed_worker(base)
        refuse(base, previous != source, 'the worker already runs the signed source')
        # ADR-0185 amendment, 16 December 2026: in the resume state the worker may be on last-ok's source or on any
        # earlier release, exactly as the normal arrived path already admits a worker behind the web. Its identity is
        # never assumed from last-ok: the unchanged validate_existing below binds the unit, environment and root-owned
        # receipt of the source the unit actually names, and the drain pins that source as --previous-worker-source.
        resume = existing_attempt(base, source)
        if resume is None:
            try:
                update.validate_existing(base, previous, unit_sha256, env_sha256)
            except ValueError as error:
                if 'receipt differs' in str(error):
                    refuse(base, False, 'the worker environment changed after its last activation; use the reviewed '
                           '--previous-worker-env-sha256 route with the owner (BANK-IMPORT.md)')
                raise
        identity = {'previous-web-source': source, 'previous-web-build': web_build, 'previous-worker-source': previous,
                    'source': source, 'build-id': web_build, 'archive': str(paths['archive']),
                    'archive-sha256': statement['archiveSha256'], 'lock-sha256': statement['lockSha256'],
                    'package-sha256': statement['packageSha256'], 'unit-sha256': unit_sha256, 'worker-env-sha256': env_sha256}
        summary = {'kind': 'AIHR_SIGNED_STAGING_WORKER_UPGRADE', 'mode': mode, 'source': source, 'webBuildId': web_build,
                   'previousWorkerSource': previous, 'statementSha256': digest(statement_raw),
                   'signatureSha256': digest(signature_raw), 'trustRootSha256': key_sha256, 'workflowRef': statement['workflowRef'],
                   'runId': statement['runId'], 'runAttempt': statement['runAttempt'], 'leaseBatch': lease['batch'],
                   'leaseEpoch': lease['epoch'], 'leasePhase': phase, 'resume': resume, 'journeyVerified': False,
                   'webState': 'arrived' if resumed_from is None else 'resume-after-activation',
                   'previousWebSource': None if resumed_from is None else resumed_from[0],
                   'runtimeProof': None if resumed is None else resumed[1][1],
                   'releaseAuthorized': False}
        refuse(base, update.healthy_web_state(web, web_source, web_build) == state, 'web changed during verification')
        if mode == 'check':
            print(json.dumps({**summary, 'admitted': True}, sort_keys=True))
            return summary
        shutil.rmtree(private)
        private = None
        if resume is None:
            held_lease(base, lease, account, source, required_phase)
            update.upgrade(managed_arguments(identity, 'drain'), fmt, web)
        held_lease(base, lease, account, source, required_phase)
        update.upgrade(managed_arguments(identity, 'activate'), fmt, web)
        operation = base.ROOT / 'upgrades' / source
        record = {**summary, 'statement': json.loads(statement_raw), 'signature': signature_raw.decode('ascii', 'replace')}
        base.write_new(operation / 'signed-upgrade.json', fmt.canonical(record), 0o400)
        # Only after activate returned (three stable observations and the receipt) and the run is recorded. Still under
        # the shared queue lock; reported in the output, never a reason to fail or roll back.
        summary['releasePrune'] = prune_releases(base, update, source, previous)
        summary['attemptCleanup'] = clear_attempts(base, update, source, previous)
        print(json.dumps({**summary, 'activated': True}, sort_keys=True))
        return summary
    finally:
        if private is not None:
            shutil.rmtree(private, ignore_errors=True)
        lock.close()
