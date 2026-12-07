#!/usr/bin/env bash
# Run a heavy command (tests, builds, browser checks) in one of a few slots,
# so that many agents on one machine do not all do it at once.
#
#   heavy pnpm test            # waits for a free slot, then runs
#   heavy --status             # show the slots
#   SU_HEAVY_SLOTS=3 heavy …   # more slots (default: 1 per 12 GB of RAM)
#
# The exit code is the exit code of the command.
set -euo pipefail

dir="${SU_HEAVY_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/su/heavy}"
mkdir -p "$dir"

default_slots() {
  local gb=16
  case "$(uname -s)" in
    Darwin) gb=$(($(sysctl -n hw.memsize) / 1073741824)) ;;
    Linux) gb=$(($(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1048576)) ;;
  esac
  local n=$(((gb + 2) / 12))
  [ "$n" -lt 1 ] && n=1
  echo "$n"
}

slots="${SU_HEAVY_SLOTS:-}"
[ -z "$slots" ] && [ -f "$HOME/.config/su/heavy-slots" ] && slots="$(tr -dc '0-9' <"$HOME/.config/su/heavy-slots")"
[ -z "$slots" ] && slots="$(default_slots)"

# try_lock FILE CMD…: run CMD while holding FILE. Exit 75 when FILE is taken.
if command -v flock >/dev/null 2>&1; then
  try_lock() { local f="$1"; shift; flock -n -E 75 "$f" "$@"; }
elif command -v lockf >/dev/null 2>&1; then
  try_lock() { local f="$1"; shift; lockf -k -s -t 0 "$f" "$@"; }
else
  echo "heavy: needs flock or lockf; running without a slot" >&2
  exec "$@"
fi

if [ "${1:-}" = "--status" ]; then
  i=1
  while [ "$i" -le "$slots" ]; do
    if try_lock "$dir/slot-$i" true 2>/dev/null; then
      echo "slot $i: free"
    else
      echo "slot $i: busy  $(cat "$dir/slot-$i.who" 2>/dev/null || true)"
    fi
    i=$((i + 1))
  done
  exit 0
fi

[ "$#" -gt 0 ] || { sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

# A command that itself exits 75 looks like a taken slot. The marker file
# tells the two apart: it exists only when the command started.
marker="$dir/started.$$"
trap 'rm -f "$marker"' EXIT
told=0
while :; do
  i=1
  while [ "$i" -le "$slots" ]; do
    rc=0
    try_lock "$dir/slot-$i" sh -c '
      : >"$1"; echo "pid $$ since $(date +%H:%M:%S) in $PWD: $3" >"$2"; shift 3; exec "$@"
    ' sh "$marker" "$dir/slot-$i.who" "$*" "$@" || rc=$?
    if [ -e "$marker" ]; then exit "$rc"; fi
    [ "$rc" -eq 75 ] || exit "$rc"
    i=$((i + 1))
  done
  if [ "$told" = 0 ]; then
    echo "heavy: all $slots slot(s) busy, waiting: $*" >&2
    told=1
  fi
  sleep 0.5
done
