"""Signed worker package statement (ADR-0185). One owner for the schema used by both sides:

- the signing job of .github/workflows/bank-import-worker-package.yml builds it from GitHub's own context
  (scripts/bank-import-worker-statement.py) and signs the exact bytes with the key held only in the
  protected `staging-worker-signing` Actions environment (deployment branches main and alpha);
- the root staging helper (bank_import_worker_signed_upgrade_v1.py) verifies the signature against the
  root-pinned public key, then admits the statement only through `validate`.

The statement is evidence that the reviewed workflow on main or alpha built and authenticated these exact
bytes for one source. It is not a gate receipt, an acceptance or any production authority.
No credentials, subprocesses or source execution here.
"""
import calendar
import json
import re
import time

KIND = 'aihr-worker-package-statement/v1'
NAMESPACE = 'aihr-worker-package'
PRINCIPAL = 'aihr-worker-package-signer'
REPOSITORY = 'StradaverseHub/ai-hr'
REPOSITORY_ID = 1333414856
WORKFLOW = '.github/workflows/bank-import-worker-package.yml'
REFS = ('refs/heads/main', 'refs/heads/alpha')
ENVIRONMENT = 'staging-worker-signing'
# The package artifact is retained for 14 days; an older statement cannot be re-fetched or re-checked.
MAX_AGE_SECONDS = 14 * 86400
FUTURE_SKEW_SECONDS = 300
MAX_STATEMENT = 8192
FIELDS = {'format', 'kind', 'repository', 'repositoryId', 'workflow', 'workflowRef', 'ref', 'workflowSha', 'event',
          'runId', 'runAttempt', 'environment', 'source', 'archiveSha256', 'manifestSha256', 'lockSha256',
          'packageSha256', 'issuedAt', 'releaseAuthorized'}
SHA1 = re.compile('[a-f0-9]{40}')
SHA256 = re.compile('[a-f0-9]{64}')
TIME = re.compile('[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z')


def require(ok, message):
    if not ok:
        raise ValueError('Signed worker statement refused: ' + message)


def canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True, allow_nan=False) + '\n').encode()


def epoch(value):
    require(isinstance(value, str) and TIME.fullmatch(value), 'UTC issue time required')
    return calendar.timegm(time.strptime(value, '%Y-%m-%dT%H:%M:%SZ'))


def build(context, *, source, archive_sha256, manifest_sha256, lock_sha256, package_sha256, issued_at):
    """Signer side. `context` is GitHub's own run context; a value outside the reviewed workflow refuses."""
    statement = {
        'format': 1, 'kind': KIND, 'repository': context.get('GITHUB_REPOSITORY'),
        'repositoryId': int(context.get('GITHUB_REPOSITORY_ID') or 0), 'workflow': WORKFLOW,
        'workflowRef': context.get('GITHUB_WORKFLOW_REF'), 'ref': context.get('GITHUB_REF'),
        'workflowSha': context.get('GITHUB_WORKFLOW_SHA'), 'event': context.get('GITHUB_EVENT_NAME'),
        'runId': int(context.get('GITHUB_RUN_ID') or 0), 'runAttempt': int(context.get('GITHUB_RUN_ATTEMPT') or 0),
        'environment': ENVIRONMENT, 'source': source, 'archiveSha256': archive_sha256, 'manifestSha256': manifest_sha256,
        'lockSha256': lock_sha256, 'packageSha256': package_sha256, 'issuedAt': issued_at, 'releaseAuthorized': False,
    }
    validate(canonical(statement), now=epoch(issued_at))
    return canonical(statement)


def validate(raw, *, now):
    """Admission of exact signed bytes. Returns the parsed statement. Never trusts a caller-supplied field."""
    require(isinstance(raw, bytes) and 0 < len(raw) <= MAX_STATEMENT, 'bounded statement bytes required')
    try:
        statement = json.loads(raw)
    except ValueError:
        statement = None
    require(isinstance(statement, dict) and set(statement) == FIELDS, 'closed statement fields required')
    require(canonical(statement) == raw, 'canonical statement bytes required')
    require(statement['format'] == 1 and statement['kind'] == KIND and statement['releaseAuthorized'] is False, 'statement kind differs')
    require(statement['repository'] == REPOSITORY and statement['repositoryId'] == REPOSITORY_ID, 'repository differs')
    require(statement['workflow'] == WORKFLOW, 'workflow differs')
    require(statement['ref'] in REFS, 'workflow ref is not main or alpha')
    require(statement['workflowRef'] == REPOSITORY + '/' + WORKFLOW + '@' + statement['ref'], 'workflow ref identity differs')
    require(statement['event'] == 'workflow_dispatch' and statement['environment'] == ENVIRONMENT, 'signing route differs')
    for key in ('runId', 'runAttempt'):
        require(type(statement[key]) is int and statement[key] > 0, 'workflow run identity required')
    for key in ('workflowSha', 'source'):
        require(isinstance(statement[key], str) and SHA1.fullmatch(statement[key]), 'exact commit identities required')
    for key in ('archiveSha256', 'manifestSha256', 'lockSha256', 'packageSha256'):
        require(isinstance(statement[key], str) and SHA256.fullmatch(statement[key]), 'exact package digests required')
    issued = epoch(statement['issuedAt'])
    require(issued <= now + FUTURE_SKEW_SECONDS, 'statement issued in the future')
    require(now - issued <= MAX_AGE_SECONDS, 'statement is older than the package retention')
    return statement
