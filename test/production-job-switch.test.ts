/** deploy/systemd/production-job.sh, the one way a scheduled job is switched on or off on a production installation. The
 * REAL script runs against a fake systemctl, systemd-run and runuser that keep their state in files. Pinned: a unit that
 * names an old code copy is pointed at the installed release BEFORE its timer is enabled; nothing is enabled when a check
 * fails; no setting's value is ever printed; "off" leaves the unit in place. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const REPO = path.resolve(__dirname, '..');
const OLD_COPY = '/opt/aihr-maintenance/releases/fictional-old-copy';
const SECRET = 'fictional-connection-value';

/** Reads the unit file and its drop-ins as systemd does: a later setting wins and an empty ExecStart= clears the list. */
const FAKE_SYSTEMCTL = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_DIR/calls"
last() { cat "$AIHR_UNITS/$1" "$AIHR_UNITS/$1.d/"*.conf 2>/dev/null | sed -n "s/^$2=//p" | tail -1; }
case "$1" in
  daemon-reload) ;;
  show) last "$5" "$3" ;;
  is-enabled) cat "$FAKE_DIR/$2.enabled" 2>/dev/null || { echo disabled; exit 1; } ;;
  is-active) cat "$FAKE_DIR/$2.active" 2>/dev/null || { echo inactive; exit 3; } ;;
  enable) echo enabled > "$FAKE_DIR/$3.enabled"; echo active > "$FAKE_DIR/$3.active" ;;
  disable) rm -f "$FAKE_DIR/$3.enabled" "$FAKE_DIR/$3.active" ;;
  *) exit 2 ;;
esac
`;
const FAKE_RUN = `#!/usr/bin/env bash
echo "systemd-run $*" >> "$FAKE_DIR/calls"
[ -z "\${FAKE_BROKEN_CODE:-}" ] && echo "review:sweep requires MIGRATION_DATABASE_URL (the owner role)." || echo "Cannot find module"
exit 1
`;
const FAKE_RUNUSER = `#!/usr/bin/env bash
[ -z "\${FAKE_UNREADABLE:-}" ] || exit 1
shift 3; exec "$@"
`;

let dir: string, root: string, units: string, settings: string;
const bin = (name: string, text: string) => { const file = path.join(dir, name); fs.writeFileSync(file, text, { mode: 0o755 }); return file; };
const oldUnit = (job: string) => `[Service]\nUser=aihr-sweeps\nWorkingDirectory=${OLD_COPY}\nEnvironmentFile=${settings}\nExecStart=/opt/node24/bin/node --conditions=react-server --import tsx ${OLD_COPY}/scripts/${job}.ts\n`;
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aihr-production-job-')));
  root = path.join(dir, 'opt-ai-hr'); units = path.join(dir, 'units'); settings = path.join(dir, 'sweeps.env');
  fs.mkdirSync(path.join(root, 'scripts'), { recursive: true }); fs.mkdirSync(units);
  fs.cpSync(path.join(REPO, 'deploy', 'systemd'), path.join(root, 'deploy', 'systemd'), { recursive: true });
  for (const job of ['review-sweep', 'payroll-loop-tick']) fs.writeFileSync(path.join(root, 'scripts', `${job}.ts`), '');
  fs.writeFileSync(settings, `DATABASE_URL=${SECRET}\nMIGRATION_DATABASE_URL=${SECRET}\n`);
  fs.writeFileSync(path.join(units, 'aihr-review-sweep.service'), oldUnit('review-sweep'));
  fs.writeFileSync(path.join(units, 'aihr-review-sweep.timer'), '[Timer]\nOnCalendar=*-*-* 03:00:00 Asia/Kuala_Lumpur\n');
  // The production template names the real settings file; point the fixture's copy at the fictional one.
  const template = path.join(root, 'deploy', 'systemd', 'production', 'aihr-payroll-loop-tick.service');
  fs.writeFileSync(template, fs.readFileSync(template, 'utf8').replace(/^EnvironmentFile=.*$/m, `EnvironmentFile=${settings}`).replace(/^WorkingDirectory=.*$/m, `WorkingDirectory=${root}`));
});
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

function run(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync('bash', [path.join(root, 'deploy', 'systemd', 'production-job.sh'), ...args], { encoding: 'utf8', env: {
    NODE_ENV: 'test', PATH: process.env.PATH!, FAKE_DIR: dir, AIHR_ROOT: root, AIHR_UNITS: units, AIHR_NODE: '/opt/node24/bin/node',
    AIHR_SYSTEMCTL: bin('systemctl', FAKE_SYSTEMCTL), AIHR_SYSTEMD_RUN: bin('systemd-run', FAKE_RUN), AIHR_RUNUSER: bin('runuser', FAKE_RUNUSER), ...env } });
  expect(r.stdout + r.stderr).not.toContain(SECRET);
  return { status: r.status, out: r.stdout, err: r.stderr };
}
const enabled = (job: string) => fs.existsSync(path.join(dir, `aihr-${job}.timer.enabled`));
const dropIn = (job: string) => path.join(units, `aihr-${job}.service.d`, '10-installed-release.conf');
const calls = () => fs.readFileSync(path.join(dir, 'calls'), 'utf8');

it('check changes nothing', () => {
  const r = run(['check', 'review-sweep']);
  expect(r.status, r.err).toBe(0);
  expect(r.out).toContain('aihr-review-sweep.timer: disabled, inactive');
  expect(fs.existsSync(dropIn('review-sweep'))).toBe(false);
  expect(calls()).not.toMatch(/enable --now|daemon-reload/);
});

it('on points the unit at the installed release first, then enables the timer; off disables only the timer', () => {
  const r = run(['on', 'review-sweep']);
  expect(r.status, r.err).toBe(0);
  expect(enabled('review-sweep')).toBe(true);
  const text = fs.readFileSync(dropIn('review-sweep'), 'utf8');
  expect(text).toContain(`WorkingDirectory=${root}\nExecStart=\nExecStart=/usr/bin/env AIHR_DB_PROCESS_ROLE=worker AIHR_DB_POOL_MAX=2 /opt/node24/bin/node --import tsx scripts/review-sweep.ts\n`);
  expect(text).not.toContain('react-server');
  const order = calls();
  expect(order.indexOf('daemon-reload')).toBeLessThan(order.indexOf('enable --now aihr-review-sweep.timer'));
  // The load check gives the job no database to reach.
  expect(order).toMatch(/systemd-run .*MIGRATION_DATABASE_URL= DATABASE_URL=postgres:\/\/nobody:nothing@127\.0\.0\.1:1\/no_database/);

  expect(run(['off', 'review-sweep']).status).toBe(0);
  expect(enabled('review-sweep')).toBe(false);
  expect(fs.existsSync(dropIn('review-sweep'))).toBe(true);
});

it('refuses, with the timer still off, when a setting is missing, the code is unreadable or it does not load', () => {
  fs.writeFileSync(settings, `DATABASE_URL=${SECRET}\n`);
  expect(run(['on', 'review-sweep'])).toMatchObject({ status: 1, err: expect.stringContaining('no MIGRATION_DATABASE_URL') });
  fs.writeFileSync(settings, `DATABASE_URL=${SECRET}\nMIGRATION_DATABASE_URL=${SECRET}\n`);
  expect(run(['on', 'review-sweep'], { FAKE_UNREADABLE: '1' })).toMatchObject({ status: 1, err: expect.stringContaining('cannot read') });
  expect(run(['on', 'review-sweep'], { FAKE_BROKEN_CODE: '1' })).toMatchObject({ status: 1, err: expect.stringContaining('does not load') });
  expect(run(['on', 'usage-capture'])).toMatchObject({ status: 1, err: expect.stringContaining('not installed on this server') });
  expect(enabled('review-sweep')).toBe(false);
  expect(fs.existsSync(dropIn('review-sweep'))).toBe(false);
});

it('refuses when another drop-in still sends the unit to the old copy', () => {
  fs.mkdirSync(path.join(units, 'aihr-review-sweep.service.d'));
  fs.writeFileSync(path.join(units, 'aihr-review-sweep.service.d', '90-pinned.conf'), `[Service]\nExecStart=\nExecStart=/opt/node24/bin/node ${OLD_COPY}/scripts/review-sweep.ts\n`);
  expect(run(['on', 'review-sweep'])).toMatchObject({ status: 1, err: expect.stringContaining('the timer was not switched on') });
  expect(enabled('review-sweep')).toBe(false);
});

it('installs the payroll tick from the production template, which carries the hardened account and no secret', () => {
  const r = run(['on', 'payroll-loop-tick']);
  expect(r.status, r.err).toBe(0);
  expect(enabled('payroll-loop-tick')).toBe(true);
  expect(fs.readFileSync(path.join(units, 'aihr-payroll-loop-tick.service'), 'utf8')).toMatch(/^User=aihr-sweeps$/m);
  expect(fs.readFileSync(path.join(units, 'aihr-payroll-loop-tick.timer'), 'utf8')).toContain('OnUnitInactiveSec=15min');
});

it('manages no other job: the deleting and suspending ones keep their own procedures', () => {
  for (const job of ['ai-retention', 'apply-dunning', '../aihr', '']) expect(run(['on', job]).status, job).toBe(2);
});
