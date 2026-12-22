#!/usr/bin/env bash
# Run a heavy command (tests, builds, browser checks) in one of a few slots,
# so that many agents on one machine do not all do it at once.
#
#   heavy pnpm test               # waits for a free slot, then runs
#   heavy --status                # show the slots, memory and load
#   SU_HEAVY_TIMEOUT=2h heavy …   # longer time limit (default 30m, 0 = none)
#   SU_HEAVY_SLOTS=6 heavy …      # more slots (default: cores/2, max 1 per 6 GB)
#
# Slot 1 is always open, and slot 2 while there is enough free memory. A
# further slot opens only while the CPU also has room (busy below
# SU_HEAVY_MAX_CPU percent, default 80). The command that has waited longest
# goes first. A heavy inside a heavy runs at once: it already has a slot. The
# exit code is the exit code of the command; 124 means the time limit stopped
# it.
#
# Commands that run on another machine (ssh, scp, rsync, remote.sh, burst) and
# help output run at once, without a slot. Small commands (prettier, and
# eslint, vitest, tsc, go test or go build on named files or packages) get
# their own quick slots, which do not wait for the load, so they do not
# queue behind a long build (SU_HEAVY_QUICK_SLOTS, default 2).
set -euo pipefail

dir="${SU_HEAVY_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/su/heavy}"
mkdir -p "$dir"
os="$(uname -s)"

cores() {
  case "$os" in
    Darwin) sysctl -n hw.ncpu ;;
    *) nproc 2>/dev/null || getconf _NPROCESSORS_ONLN ;;
  esac
}

mem_total_gb() {
  case "$os" in
    Darwin) echo $(($(sysctl -n hw.memsize) / 1073741824)) ;;
    *) echo $(($(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1048576)) ;;
  esac
}

# Memory that a new job can use, in MB.
mem_free_mb() {
  case "$os" in
    Darwin)
      vm_stat | awk '
        /page size of/ { ps = $8 }
        /Pages (free|inactive|speculative)/ { gsub(/\./, "", $NF); n += $NF }
        END { printf "%d\n", n * ps / 1048576 }' ;;
    *) awk '/MemAvailable/ {printf "%d\n", $2 / 1024}' /proc/meminfo ;;
  esac
}

# How busy the CPU is now, in percent, in cpu_busy (empty: not known yet).
# The load average is no use here: it stays high for minutes after a burst.
# Linux: measured between calls, over 3 seconds or more. macOS: 1 second.
cpu_busy=""
cpu_at=""
cpu_total=0
cpu_idle=0
sample_cpu() {
  if [ "$os" = Darwin ]; then
    cpu_busy="$(iostat -n 0 -c 2 -w 1 | awk 'END { print 100 - $3 }')"
    return
  fi
  [ -n "$cpu_at" ] && [ $((SECONDS - cpu_at)) -lt "${1:-3}" ] && return
  local total idle
  read -r total idle < <(awk '/^cpu / { print $2+$3+$4+$5+$6+$7+$8+$9, $5+$6 }' /proc/stat)
  if [ -n "$cpu_at" ] && [ "$total" -gt "$cpu_total" ]; then
    cpu_busy=$((100 - 100 * (idle - cpu_idle) / (total - cpu_total)))
  fi
  cpu_at=$SECONDS cpu_total=$total cpu_idle=$idle
}

# The slot count. Read again on each wait, so a change applies to jobs
# that already wait.
slot_count() {
  local n="${SU_HEAVY_SLOTS:-}"
  [ -z "$n" ] && [ -f "$HOME/.config/su/heavy-slots" ] && n="$(tr -dc '0-9' <"$HOME/.config/su/heavy-slots")"
  if [ -z "$n" ]; then
    local c m
    c=$(($(cores) / 2))
    m=$((($(mem_total_gb) + 2) / 6))
    n=$((c < m ? c : m))
  fi
  [ "$n" -lt 1 ] && n=1
  echo "$n"
}

quick_count="${SU_HEAVY_QUICK_SLOTS:-2}"
min_free_mb=$((${SU_HEAVY_MIN_FREE_GB:-6} * 1024))

mem_reason() {
  local free
  free="$(mem_free_mb)"
  [ "$free" -lt "$min_free_mb" ] && echo "only $((free / 1024)) GB memory free"
  return 0
}

max_cpu="${SU_HEAVY_MAX_CPU:-80}"
always_open=2
# A new job needs some seconds to show its CPU and memory use, so the slots
# after the first two open one at a time, this many seconds apart.
settle=10

# Empty when the CPU has room for one more job, else the reason it has not.
cpu_reason() {
  local last
  if [ -z "$cpu_busy" ]; then
    echo "measuring the CPU"
  elif [ "$cpu_busy" -ge "$max_cpu" ]; then
    echo "CPU $cpu_busy% busy"
  else
    last="$(cat "$dir/last-start" 2>/dev/null || true)"
    [ $(($(date +%s) - ${last:-0})) -lt "$settle" ] && echo "a job has just started"
  fi
  return 0
}

# classify CMD…: prints "remote", "quick" or "heavy".
classify() {
  local -a w=("$@")
  # `bash -c '…'` and `sh -c '…'`: look at the script.
  if [ "${#w[@]}" -ge 3 ] && [[ "${w[0]##*/}" =~ ^(ba)?sh$ ]] && [ "${w[1]}" = -c ]; then
    read -r -a w <<<"${w[2]}"
  fi
  # Skip wrappers: env, VAR=value, timeout N, nice.
  while [ "${#w[@]}" -gt 0 ]; do
    case "${w[0]}" in
      env | nice | command) w=("${w[@]:1}") ;;
      timeout | gtimeout) w=("${w[@]:2}") ;;
      [A-Za-z_]*=*) w=("${w[@]:1}") ;;
      *) break ;;
    esac
  done
  [ "${#w[@]}" -eq 0 ] && { echo heavy; return; }
  local a
  for a in "${w[@]}"; do
    case "$a" in --help | --version) echo remote; return ;; esac
  done
  case "${w[0]##*/}" in
    ssh | scp | rsync | mosh | remote.sh | burst | sleep) echo remote; return ;;
  esac
  # The tool behind pnpm exec / pnpm / npx / go.
  local tool rest
  case "${w[0]}" in
    pnpm | npx | yarn | bunx)
      if [ "${w[1]:-}" = exec ]; then tool="${w[2]:-}"; rest=("${w[@]:3}"); else tool="${w[1]:-}"; rest=("${w[@]:2}"); fi ;;
    go) tool="go-${w[1]:-}"; rest=("${w[@]:2}") ;;
    *) tool="${w[0]##*/}"; rest=("${w[@]:1}") ;;
  esac
  [ "$tool" = prettier ] && { echo quick; return; }
  case "$tool" in
    eslint | vitest | tsc | go-test | go-build | go-vet) ;;
    *) echo heavy; return ;;
  esac
  # Quick only when it names files, folders or packages, and not ./... .
  local named=0
  for a in "${rest[@]+"${rest[@]}"}"; do
    case "$a" in
      *...*) echo heavy; return ;;
      -*) ;;
      */* | *.ts | *.tsx | *.js | *.mjs | *.go) named=1 ;;
    esac
  done
  [ "$named" = 1 ] && echo quick || echo heavy
}

# try_lock FILE CMD…: run CMD while holding FILE. Exit 75 when FILE is taken.
if command -v flock >/dev/null 2>&1; then
  try_lock() { local f="$1"; shift; flock -n -E 75 "$f" "$@"; }
elif command -v lockf >/dev/null 2>&1; then
  try_lock() { local f="$1"; shift; lockf -k -s -t 0 "$f" "$@"; }
else
  echo "heavy: needs flock or lockf; running without a slot" >&2
  exec "$@"
fi

# The queue: one ticket file per waiting command, named by start time and pid,
# so that the first name is the one that has waited longest.
queue="$dir/queue"
mkdir -p "$queue"

# Remove the tickets of commands that are gone. A waiting command touches its
# ticket each second; one that stopped doing so (suspended, or its pid now
# belongs to another process) loses its place until it runs again.
clean_queue() {
  local t
  find "$queue" -type f -mmin +1 -exec rm -f {} + 2>/dev/null || true
  for t in "$queue"/*; do
    [ -f "$t" ] || continue
    kill -0 "$((10#${t##*.}))" 2>/dev/null || rm -f "$t"
  done
}

first_in_queue() {
  local t
  clean_queue
  for t in "$queue"/*; do
    [ -f "$t" ] || continue
    [ "$t" = "$ticket" ]
    return
  done
}

# True when a parent process already runs in a slot. Waiting for a second slot
# could then block both for ever.
in_slot() {
  local p=$$ f holders=" "
  for f in "$dir"/slot-*.who "$dir"/quick-*.who; do
    [ -f "$f" ] || continue
    try_lock "${f%.who}" true 2>/dev/null && continue
    holders="$holders$(awk '{print $2; exit}' "$f") "
  done
  while [ "${p:-0}" -gt 1 ]; do
    case "$holders" in *" $p "*) return 0 ;; esac
    p="$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')" || return 1
  done
  return 1
}

show_slot() {
  if try_lock "$dir/$1" true 2>/dev/null; then
    echo "$1: free"
  else
    echo "$1: busy  $(cat "$dir/$1.who" 2>/dev/null || true)"
  fi
}

if [ "${1:-}" = "--status" ]; then
  slots="$(slot_count)"
  sample_cpu
  [ "$os" = Darwin ] || { sleep 1; sample_cpu 0; }
  reason="$(mem_reason)"
  open=1
  if [ -z "$reason" ]; then
    open=$always_open
    reason="$(cpu_reason)"
    [ -z "$reason" ] && open=$slots
  fi
  [ "$open" -gt "$slots" ] && open=$slots
  echo "$slots slots + $quick_count quick, $(($(mem_free_mb) / 1024)) GB memory free, CPU ${cpu_busy:-?}% busy on $(cores) cores"
  [ "$open" -lt "$slots" ] && echo "only slots 1-$open can start a job now: $reason"
  i=1
  while [ "$i" -le "$slots" ]; do show_slot "slot-$i"; i=$((i + 1)); done
  i=1
  while [ "$i" -le "$quick_count" ]; do show_slot "quick-$i"; i=$((i + 1)); done
  clean_queue
  for t in "$queue"/*; do
    [ -f "$t" ] && echo "waiting: $(cat "$t" 2>/dev/null || true)"
  done
  exit 0
fi

if [ "${1:-}" = "--classify" ]; then
  shift
  classify "$@"
  exit 0
fi

[ "$#" -gt 0 ] || { sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

limit="${SU_HEAVY_TIMEOUT:-30m}"
run=("$@")
if [ "$limit" != 0 ]; then
  if command -v timeout >/dev/null 2>&1; then
    run=(timeout -k 30s "$limit" "$@")
  elif command -v gtimeout >/dev/null 2>&1; then
    run=(gtimeout -k 30s "$limit" "$@")
  fi
fi

cmdline="$*"
cmd0="$1"
kind="$(classify "$@")"
[ "$kind" = remote ] && exec "${run[@]}"
in_slot && exec "$@"

# A command that itself exits 75 looks like a taken slot. The marker file
# tells the two apart: it exists only when the command started.
marker="$dir/started.$$"
ticket="$queue/$(date +%s).$(printf '%010d' $$)"
trap 'rm -f "$marker" "$ticket"' EXIT
echo "pid $$ since $(date +%H:%M:%S) in $PWD: $cmdline" >"$ticket"

# attempt SLOT: run the command in SLOT and exit with its code. Returns
# only when SLOT is taken.
attempt() {
  local rc=0 started="$dir/last-start"
  case "$1" in quick-*) started=/dev/null ;; esac
  try_lock "$dir/$1" sh -c '
    : >"$1"; echo "pid $$ since $(date +%H:%M:%S) in $PWD: $3" >"$2"
    date +%s >"$4"; rm -f "$5"; shift 5; exec "$@"
  ' sh "$marker" "$dir/$1.who" "$cmdline" "$started" "$ticket" "${run[@]}" || rc=$?
  if [ -e "$marker" ]; then
    if [ "$rc" -eq 124 ] && [ "${run[0]}" != "$cmd0" ]; then
      echo "heavy: stopped after $limit. If the command needs longer, run it again with SU_HEAVY_TIMEOUT=2h (or 0 for no limit)." >&2
    fi
    exit "$rc"
  fi
  [ "$rc" -eq 75 ] || exit "$rc"
}

told=0
while :; do
  touch "$ticket"
  [ -s "$ticket" ] || echo "pid $$ in $PWD: $cmdline" >"$ticket"
  slots="$(slot_count)"
  reason="$(mem_reason)"
  if [ "$kind" = quick ] && [ -z "$reason" ]; then
    i=1
    while [ "$i" -le "$quick_count" ]; do attempt "quick-$i"; i=$((i + 1)); done
  fi
  if first_in_queue; then
    # Slot 1 always opens, so that one job runs even on a full machine.
    attempt slot-1
    i=2
    while [ "$i" -le "$slots" ] && [ -z "$reason" ]; do
      if [ "$i" -gt "$always_open" ]; then
        [ "$i" -eq $((always_open + 1)) ] && sample_cpu
        reason="$(cpu_reason)"
        [ -n "$reason" ] && break
      fi
      attempt "slot-$i"
      i=$((i + 1))
    done
    : "${reason:=all $slots slots busy}"
  else
    reason="older commands go first"
  fi
  if [ "$told" = 0 ]; then
    echo "heavy: no free slot ($reason), waiting: $cmdline" >&2
    told=1
  fi
  sleep 1
done
