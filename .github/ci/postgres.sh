#!/usr/bin/env bash
# Job-owned disposable containers only: no Homebrew, shared PGDATA or production access.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${CI:-}" == true ]] || { echo 'GitHub CI only' >&2; exit 2; }
[[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ && "${GITHUB_RUN_ATTEMPT:-}" =~ ^[0-9]+$ && "${AIHR_CI_UNIT:-}" =~ ^db-([1-4]|[0-9a-f]{16})$ ]] || exit 2
[[ "${1:-}" == reset || "${1:-}" == stop || "${1:-}" == stats ]] || exit 2
# A named profile is mandatory even for historical diagnostic-only configurations.
case "${AIHR_CI_PG_PROFILE:-}" in
  2)
    [[ ! ${AIHR_CI_PG_MEMORY_GIB+x} && "${AIHR_CI_PG_CONFIGURED_CAP_BYTES:-}" == 2113929216 && "${AIHR_CI_PG_PEAK_BUDGET_BYTES:-}" == 2147483648 && "${AIHR_CI_PG_JIT:-}" == on ]] || exit 2
    memory_bytes=2113929216 ;;
  legacy-1g|legacy-2g)
    [[ ! ${AIHR_CI_PG_CONFIGURED_CAP_BYTES+x} && ! ${AIHR_CI_PG_PEAK_BUDGET_BYTES+x} ]] || exit 2
    memory_gib="${AIHR_CI_PG_MEMORY_GIB:-}"
    [[ ( "$AIHR_CI_PG_PROFILE" == legacy-1g && "$memory_gib" == 1 ) || ( "$AIHR_CI_PG_PROFILE" == legacy-2g && "$memory_gib" == 2 ) ]] || exit 2
    [[ "${AIHR_CI_PG_JIT:-}" == on || "${AIHR_CI_PG_JIT:-}" == off ]] || exit 2
    memory_bytes=$((memory_gib * 1073741824)) ;;
  *) exit 2 ;;
esac
jit_args=(-c "jit=$AIHR_CI_PG_JIT")
statement_args=()
[[ "${AIHR_CI_PG_STATEMENTS:-0}" == 0 || "${AIHR_CI_PG_STATEMENTS:-0}" == 1 ]] || exit 2
if [[ "${AIHR_CI_PG_STATEMENTS:-0}" == 1 ]]; then
  [[ "${GITHUB_EVENT_NAME:-}" == workflow_dispatch && ( "${AIHR_CI_PG_STATEMENTS_OWNER:-}" == attendance-sql-profile || "${AIHR_CI_PG_STATEMENTS_OWNER:-}" == visibility-plan-benchmark ) ]] || exit 2
  statement_args=(-c shared_preload_libraries=pg_stat_statements -c compute_query_id=on
    -c pg_stat_statements.track=all -c pg_stat_statements.track_utility=off
    -c pg_stat_statements.track_planning=on -c pg_stat_statements.max=10000 -c track_io_timing=on)
fi
# Opt-in test clock sweep (test/fake-clock.ts). Off unless AIHR_TEST_FAKE_TODAY is a calendar day, and only in a
# manual run: the release gate never sets it. The server's wall clock moves by whole days, so current_date/now()
# name the target Kuala Lumpur day while the time of day, the clock's rate, timers and timeouts stay real.
image=postgres:16@sha256:9e2cf6287f25c3151f4c9421ccce2b17f3e60061c111a29165e0d2cdd9ff0a97
clock_args=()
fake_today="${AIHR_TEST_FAKE_TODAY:-}"
if [[ -n "$fake_today" ]]; then
  [[ "$fake_today" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ && "$(date -u -d "$fake_today" +%F 2>/dev/null)" == "$fake_today" ]] || { echo 'Invalid AIHR_TEST_FAKE_TODAY' >&2; exit 2; }
  [[ "${GITHUB_EVENT_NAME:-}" == workflow_dispatch ]] || { echo 'A fake test clock is only allowed in a manual run' >&2; exit 2; }
fi
name="aihr-ci-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}-${AIHR_CI_UNIT}"
if docker container inspect "$name" >/dev/null 2>&1; then
  [[ "$(docker inspect --format '{{index .Config.Labels "aihr-owner"}}' "$name")" == "$name" ]] || { echo 'Container ownership mismatch' >&2; exit 2; }
  if [[ "${1:-}" == stats ]]; then docker stats --no-stream --format '{{json .}}' "$name"; exit 0; fi
  docker rm -fv "$name" >/dev/null
fi
[[ "${1:-}" == stats ]] && { echo 'Missing owned container' >&2; exit 2; }
[[ "${1:-}" == stop ]] && exit 0
[[ "${1:-}" == reset ]] || exit 2
# Docker Hub refused or stalled GitHub-hosted runner pulls of the pinned image (focused runs 49896359236, 49901286410;
# gates 49897490285, 49901037080; 16 Dec 2026). The digest pin makes the source an availability question only: Docker
# checks every byte against it whichever registry serves them. Google's Docker Hub mirror serves the identical index
# digest, and as a daemon registry mirror it keeps the reference unchanged (docker.io/library/postgres@sha256:...), so
# Config.Image, the evidence tests and the restricted-port qualifier still see the same pinned name. dockerd tries the
# mirror first and falls back to Docker Hub by itself; registry-mirrors is reloadable, so running containers stay up.
registry_mirror=https://mirror.gcr.io
mirror_configured(){ docker info --format '{{json .RegistryConfig.Mirrors}}' 2>/dev/null | grep -qF "${registry_mirror#https://}"; }
if ! docker image inspect "$image" >/dev/null 2>&1; then
  if ! (
    flock -w 120 9 || exit 1
    mirror_configured && exit 0
    current="$(sudo -n cat /etc/docker/daemon.json 2>/dev/null || true)"; [[ -n "$current" ]] || current='{}'
    merged="$(jq -ce --arg m "$registry_mirror" '.["registry-mirrors"]=([$m]+((.["registry-mirrors"]//[])-[$m]))' <<<"$current")" || exit 1
    printf '%s\n' "$merged" | sudo -n tee /etc/docker/daemon.json.aihr-new >/dev/null || exit 1
    sudo -n mv /etc/docker/daemon.json.aihr-new /etc/docker/daemon.json && sudo -n systemctl reload docker || exit 1
    for _ in $(seq 1 20); do mirror_configured && exit 0; sleep 1; done
    exit 1
  ) 9>"${RUNNER_TEMP:-/tmp}/aihr-ci-registry-mirror.lock"; then
    echo "::warning::Docker registry mirror $registry_mirror not configured; pulling the pinned image from Docker Hub only"
  fi
  pulled=0
  for attempt in 1 2 3; do
    if timeout 120 docker pull -q "$image" >/dev/null; then pulled=1; break; fi
    [[ "$attempt" == 3 ]] || sleep $((attempt * 15))
  done
  [[ "$pulled" == 1 ]] || { echo "Pinned PostgreSQL image unavailable from $registry_mirror and Docker Hub" >&2; exit 1; }
  echo "Pinned PostgreSQL image pulled (registry mirrors: $(docker info --format '{{json .RegistryConfig.Mirrors}}' 2>/dev/null || echo unknown))"
fi
if [[ -n "$fake_today" ]]; then
  # The pinned server image plus a reviewed wall-clock shim (pg-clock-offset.c), preloaded ONLY into the final
  # server. The stock entrypoint initialises through initdb and a temporary server started by pg_ctl from its own
  # bindir, which need no fake clock; its last step execs `postgres` from PATH, so a wrapper earlier on PATH gives
  # the running server (and every backend it forks) the shifted wall clock. Timers and sleeps stay real, so
  # lock_timeout and statement_timeout behave as in every other run (libfaketime broke both).
  build_log="$(mktemp)"
  docker build --progress=plain -t aihr-ci-pg-clock:local --build-arg "BASE=$image" -f - "$(dirname "$0")" >"$build_log" 2>&1 <<'DOCKERFILE' || { tail -60 "$build_log" >&2; exit 1; }
ARG BASE
FROM $BASE
COPY pg-clock-offset.c /tmp/pg-clock-offset.c
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev \
 && gcc -O2 -shared -fPIC -Wall -Werror -o /usr/local/lib/aihr-pg-clock-offset.so /tmp/pg-clock-offset.c -ldl \
 && apt-get purge -y gcc libc6-dev && apt-get autoremove -y && rm -rf /var/lib/apt/lists/* /tmp/pg-clock-offset.c \
 && test -x /usr/lib/postgresql/16/bin/postgres \
 && printf '%s\n' '#!/bin/sh' 'LD_PRELOAD=/usr/local/lib/aihr-pg-clock-offset.so exec /usr/lib/postgresql/16/bin/postgres "$@"' > /usr/local/bin/postgres \
 && chmod 755 /usr/local/bin/postgres
DOCKERFILE
  image=aihr-ci-pg-clock:local
  offset_days=$(( ( $(date -u -d "$fake_today" +%s) - $(date -u -d "$(TZ=Asia/Kuala_Lumpur date +%F)" +%s) ) / 86400 ))
  clock_args=(-e "AIHR_PG_CLOCK_OFFSET_SECONDS=$(( offset_days * 86400 ))")
fi
# Data lives on the disposable runner disk, not a RAM disk. Removal also removes its anonymous volume.
# MALLOC_MMAP_THRESHOLD_: a fixed glibc threshold, so every malloc block of 128 KiB or more (PostgreSQL's large
# memory-context blocks) is mmap'd and handed back to the kernel when the context is freed. With glibc's default
# dynamic threshold, a backend that once planned a very large statement keeps that freed heap for life: the company
# delete-guard statement (one EXISTS per company referrer, each with its RLS policy expanded) left every pooled app
# connection that rendered a company page at 300-370 MB of anonymous memory while idle (pg_log_backend_memory_contexts:
# 20-26 MB in contexts), and two of those plus concurrent TRUNCATE commits passed the 2 GiB cap. The kernel then killed
# a backend (memory.events oom_kill 1, "terminated by signal 9") and the whole DB shard failed (gates 47484514395,
# 47488031426, 47492768680). Query results and memory limits are unchanged; only freed memory is returned.
# MALLOC_TRIM_THRESHOLD_: setting the threshold above also pins glibc's trim threshold at its 128 KiB default, so a backend
# whose heap top moves around that size gives memory back and faults it in again on every function call. A session stays
# in that state for many reads: the same payroll read took 1,022 ms instead of 327 ms (20 Dec 2026, 16,159-121,119 page
# faults per read; 0-114 with this limit, same medians for old and new policy text). At most 4 MiB of freed heap top stays
# with each backend; the large blocks above are still mmap'd and returned, so the shard OOM protection is unchanged.
docker run -d --name "$name" --label "aihr-owner=$name" --network host \
  --memory="$memory_bytes" --memory-swap="$memory_bytes" --shm-size=128m -e MALLOC_MMAP_THRESHOLD_=131072 \
  -e MALLOC_TRIM_THRESHOLD_=4194304 \
  ${clock_args[@]+"${clock_args[@]}"} \
  -e POSTGRES_HOST_AUTH_METHOD=trust -e TZ=Asia/Kuala_Lumpur "$image" \
  -c listen_addresses=127.0.0.1 -c port=5433 -c fsync=off -c synchronous_commit=off \
  -c full_page_writes=off -c wal_level=minimal -c max_wal_senders=0 \
  ${jit_args[@]+"${jit_args[@]}"} \
  ${statement_args[@]+"${statement_args[@]}"} \
  -c shared_buffers=128MB -c max_connections=100 -c max_locks_per_transaction=256 >/dev/null
ready=0
for attempt in $(seq 1 60); do
  if docker exec "$name" pg_isready -h 127.0.0.1 -U postgres -p 5433 >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[[ "$ready" == 1 ]] || { docker logs "$name"; exit 1; }
if [[ -n "$fake_today" ]]; then
  server_today="$(docker exec "$name" psql -h 127.0.0.1 -U postgres -p 5433 -tAc "SELECT to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')" || true)"
  if [[ "$server_today" != "$fake_today" ]]; then
    echo "Fake PostgreSQL clock reports ${server_today:-nothing}, not $fake_today" >&2
    docker logs --tail 80 "$name" >&2 || true
    docker exec "$name" ls -la /var/run/postgresql >&2 || true
    exit 1
  fi
  echo "Fake test clock: PostgreSQL reports $server_today (Asia/Kuala_Lumpur)"
fi
docker exec "$name" psql -U postgres -p 5433 -v ON_ERROR_STOP=1 \
  -c 'CREATE ROLE ai_hr_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;' \
  -c 'CREATE DATABASE ai_hr_dev OWNER ai_hr_app;' \
  -c 'CREATE DATABASE ai_hr_test OWNER ai_hr_app;'
