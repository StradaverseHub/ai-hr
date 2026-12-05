#!/usr/bin/env bash
# DIAGNOSTIC ONLY (PR 430 crash investigation) — remove before the final commit.
# Samples the job-owned PostgreSQL container's cgroup memory and its largest backends (anonymous RSS), names what each
# runs (pg_stat_activity), and asks a backend that grows past each 300 MB step to log its memory contexts.
set -u
out="$1"; unit="${2:-db-1}"
name="aihr-ci-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}-${unit}"
mkdir -p "$(dirname "$out")"
declare -A logged
last_full=0
while true; do
  id=$(docker inspect --format '{{.Id}}' "$name" 2>/dev/null) || { sleep 1; continue; }
  cg=/sys/fs/cgroup/system.slice/docker-${id}.scope
  [[ -r $cg/memory.current ]] || cg=$(find /sys/fs/cgroup -maxdepth 4 -type d -name "*${id}*" 2>/dev/null | head -1)
  cur=$(cat "$cg/memory.current" 2>/dev/null || echo 0)
  anon=$(awk '$1=="anon"{print $2}' "$cg/memory.stat" 2>/dev/null)
  file=$(awk '$1=="file"{print $2}' "$cg/memory.stat" 2>/dev/null)
  shmem=$(awk '$1=="shmem"{print $2}' "$cg/memory.stat" 2>/dev/null)
  now=$(date +%s)
  heavy=0; (( cur > 1200000000 )) && heavy=1
  if (( heavy == 1 || now - last_full >= 5 )); then
    last_full=$now
    {
      echo "@ $(date +%H:%M:%S.%N | cut -c1-12) current=$((cur/1048576))M anon=$(( ${anon:-0}/1048576 ))M file=$(( ${file:-0}/1048576 ))M shmem=$(( ${shmem:-0}/1048576 ))M events=$(tr '\n' ' ' < "$cg/memory.events" 2>/dev/null)"
      rows=""
      for p in $(cat "$cg/cgroup.procs" 2>/dev/null); do
        st=/proc/$p/status; [[ -r $st ]] || continue
        ra=$(awk '/^RssAnon/{print $2}' "$st"); ns=$(awk '/^NSpid/{print $NF}' "$st")
        rows+="${ra:-0} $p $ns $(tr '\0' ' ' < /proc/$p/cmdline 2>/dev/null | cut -c1-140)"$'\n'
      done
      top=$(printf '%s' "$rows" | sort -rn | head -8)
      printf '%s\n' "$top" | awk '{printf "  rssAnon=%dM host=%s ns=%s %s\n",$1/1024,$2,$3,substr($0,index($0,$4))}'
      pids=$(printf '%s\n' "$top" | awk '$1>51200{print $3}' | paste -sd, -)
      if [[ -n $pids ]]; then
        docker exec -e PGCONNECT_TIMEOUT=2 -e 'PGOPTIONS=-c statement_timeout=1500' "$name" psql -U postgres -p 5433 -d postgres -AtF ' | ' -c \
          "select pid, datname, state, coalesce(application_name,''), round(extract(epoch from now()-xact_start)::numeric,1) as xact_s, left(regexp_replace(query,'\s+',' ','g'),400) from pg_stat_activity where pid in ($pids)" 2>&1 | sed 's/^/    act: /'
        while read -r ra hp ns rest; do
          [[ -z ${ra:-} ]] && continue
          step=$(( ra / 307200 ))
          if (( step >= 1 )) && [[ "${logged[$ns]:-0}" -lt $step ]]; then
            logged[$ns]=$step
            echo "    -> pg_log_backend_memory_contexts($ns) at rssAnon=$((ra/1024))M"
            docker exec -e PGCONNECT_TIMEOUT=2 "$name" psql -U postgres -p 5433 -d postgres -Atc "select pg_log_backend_memory_contexts($ns)" >/dev/null 2>&1
          fi
        done <<< "$top"
      fi
    } >> "$out" 2>&1
  fi
  sleep 1
done
