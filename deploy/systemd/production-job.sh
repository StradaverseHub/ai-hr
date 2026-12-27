#!/usr/bin/env bash
# Switch ONE scheduled job on or off on a customer-managed (production) installation. Run by root, one approved job at a
# time (deploy/systemd/README.md "Production: one job at a time"):
#
#   sudo bash /opt/ai-hr/deploy/systemd/production-job.sh check review-sweep    changes nothing
#   sudo bash /opt/ai-hr/deploy/systemd/production-job.sh on    review-sweep
#   sudo bash /opt/ai-hr/deploy/systemd/production-job.sh off   review-sweep
#
# WHY IT EXISTS. The production units were written on 1 November 2026 against a copy of that day's code and stayed off.
# Enabling a timer as it stands would run months-old code against today's database. "on" first points the unit at the
# release installed in /opt/ai-hr (so every later release is followed too), proves the code loads under the job's own
# account with no database connection, and only then enables the timer. It never starts a job itself: the job runs at its
# next scheduled time. The two interval jobs (notification-email, payroll-loop-tick) run within minutes of "on".
# No setting is printed: the environment file is checked for the NAMES of the settings only.
set -euo pipefail

ROOT="${AIHR_ROOT:-/opt/ai-hr}"
UNITS="${AIHR_UNITS:-/etc/systemd/system}"
NODE="${AIHR_NODE:-/opt/node24/bin/node}"
SYSTEMCTL="${AIHR_SYSTEMCTL:-systemctl}"
RUNUSER="${AIHR_RUNUSER:-runuser}"
SYSTEMD_RUN="${AIHR_SYSTEMD_RUN:-systemd-run}"

usage() { echo "usage: production-job.sh check|on|off <job>" >&2; exit 2; }
[ $# -eq 2 ] || usage
MODE="$1"; JOB="$2"
case "$JOB" in
  usage-capture) SCRIPT=capture-usage.ts ;;
  entitlement-alarm|anomaly-sweep|review-sweep|payroll-loop-tick|accrue-earned|expire-carry) SCRIPT="$JOB.ts" ;;
  child-relief) SCRIPT=resync-child-relief-grid.ts ;;
  notification-email) SCRIPT=notification-email-sweep.ts ;;
  # ai-retention deletes; it keeps its own protected bundle and runbook (deploy/systemd/AI-RETENTION.md).
  *) echo "Not a job this script manages: $JOB" >&2; exit 2 ;;
esac
SERVICE="aihr-$JOB.service"; TIMER="aihr-$JOB.timer"
DROPIN="$UNITS/$SERVICE.d/10-installed-release.conf"

property() { "$SYSTEMCTL" show -p "$2" --value "$1"; }
state() { echo "$TIMER: $("$SYSTEMCTL" is-enabled "$TIMER" 2>/dev/null || true), $("$SYSTEMCTL" is-active "$TIMER" 2>/dev/null || true)"; }
fail() { echo "STOP  $1" >&2; exit 1; }
pass() { echo "ok    $1"; }

# The installed unit, or the reviewed production template for a job this server does not have yet.
source_unit() {
  if [ -f "$UNITS/$SERVICE" ] && [ -f "$UNITS/$TIMER" ]; then echo "$UNITS/$SERVICE"
  elif [ -f "$ROOT/deploy/systemd/production/$SERVICE" ]; then echo "$ROOT/deploy/systemd/production/$SERVICE"
  else fail "$SERVICE is not installed on this server"; fi
}

# $1 = a unit file to read the account and the environment file from.
check() {
  local user env name out
  user="$(sed -n 's/^User=//p' "$1" | tail -1)"
  env="$(sed -n 's/^EnvironmentFile=//p' "$1" | tail -1)"
  [ -n "$user" ] && [ "$user" != root ] || fail "$SERVICE must run as its own account, not root"
  [ -f "$ROOT/scripts/$SCRIPT" ] || fail "the installed release has no scripts/$SCRIPT"
  "$RUNUSER" -u "$user" -- test -r "$ROOT/scripts/$SCRIPT" || fail "$user cannot read the installed release"
  pass "the installed release has this job and $user can read it"
  [ -f "$env" ] || fail "the settings file for $SERVICE is missing"
  for name in DATABASE_URL MIGRATION_DATABASE_URL; do
    grep -qE "^(export )?$name=.+" "$env" || fail "the settings file has no $name"
  done
  pass "the settings file has both database settings (values not shown)"
  # The job's own account, settings file and limits, with both connections blanked on the command itself: it loads all its
  # code and stops before it can reach any database.
  out="$("$SYSTEMD_RUN" --quiet --wait --pipe --collect -p User="$user" -p WorkingDirectory="$ROOT" -p EnvironmentFile="$env" \
    -p Environment=TZ=Asia/Kuala_Lumpur -p NoNewPrivileges=true -p PrivateTmp=true -p ProtectSystem=strict -p ProtectHome=true -p MemoryMax=2G \
    /usr/bin/env MIGRATION_DATABASE_URL= DATABASE_URL=postgres://nobody:nothing@127.0.0.1:1/no_database \
    AIHR_DB_PROCESS_ROLE=worker AIHR_DB_POOL_MAX=2 "$NODE" --import tsx "scripts/$SCRIPT" 2>&1 || true)"
  case "$out" in
    *"requires MIGRATION_DATABASE_URL"*|*"MIGRATION_DATABASE_URL is not set"*|*"Workflow email sweep failed."*) pass "the job's code loads under $user (no database was reached)" ;;
    *) fail "the job's code does not load under $user" ;;
  esac
}

case "$MODE" in
  check)
    unit="$(source_unit)"
    check "$unit"
    state
    ;;
  on)
    unit="$(source_unit)"
    check "$unit"
    if [ "$unit" != "$UNITS/$SERVICE" ]; then
      install -m 0644 "$unit" "$UNITS/$SERVICE"
      install -m 0644 "$ROOT/deploy/systemd/$TIMER" "$UNITS/$TIMER"
    fi
    mkdir -p "$UNITS/$SERVICE.d"
    # Set on the command itself: EnvironmentFile wins over Environment=, and it may carry the web pool size.
    cat > "$DROPIN" <<UNIT
# Written by deploy/systemd/production-job.sh: this job runs the release installed in $ROOT.
[Service]
WorkingDirectory=$ROOT
ExecStart=
ExecStart=/usr/bin/env AIHR_DB_PROCESS_ROLE=worker AIHR_DB_POOL_MAX=2 $NODE --import tsx scripts/$SCRIPT
UNIT
    chmod 0644 "$DROPIN"
    "$SYSTEMCTL" daemon-reload
    [ "$(property "$SERVICE" WorkingDirectory)" = "$ROOT" ] || fail "$SERVICE does not run from $ROOT; the timer was not switched on"
    case "$(property "$SERVICE" ExecStart)" in
      *aihr-maintenance*) fail "$SERVICE still names the old code copy; the timer was not switched on" ;;
      *"--import tsx scripts/$SCRIPT"*) pass "$SERVICE runs the installed release" ;;
      *) fail "$SERVICE does not run scripts/$SCRIPT; the timer was not switched on" ;;
    esac
    "$SYSTEMCTL" enable --now "$TIMER"
    [ "$("$SYSTEMCTL" is-active "$TIMER")" = active ] || fail "$TIMER did not start"
    state
    echo "next run: $(property "$TIMER" NextElapseUSecRealtime)"
    ;;
  off)
    "$SYSTEMCTL" disable --now "$TIMER"
    state
    echo "A run already in progress finishes on its own. Nothing it has already done is undone."
    ;;
  *) usage ;;
esac
