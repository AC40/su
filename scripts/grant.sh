#!/usr/bin/env bash
# grant: let one machine SSH into another for a limited time.
#
#   grant <from> <to> [time]        approve: <from> can run `ssh <to>.grant`
#                                   time: 30m, 24h, 3d or 2w (default 24h, at most 30d)
#   grant list [machine...]         show the open grants
#   grant revoke <from> <to>        end a grant early
#   grant request <to> [time] [why] run on <from>: ask for access. It only
#                                   prints the command to approve, and pushes it
#                                   with notify-me where that is installed
#
# Run it on a machine that can SSH into both. <from> and <to> are names from
# ~/.ssh/config or Tailscale names, with user@ in front if the user differs.
# See "grant" in README.md for how it works.
set -euo pipefail

. "$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)/lib/common.sh"

SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=8)
TARGETS="${XDG_STATE_HOME:-$HOME/.local/state}/su/grant-targets" # where `list` looks
MAX_SECONDS=$((30 * 86400))

usage() { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; }

# --- Scripts that run on the other machines ---------------------------------

# On <from>: create the key for grants once, print the public half.
KEY_SCRIPT='
set -eu
umask 077
dir=$HOME/.ssh/su-grant
mkdir -p "$dir"
[ -f "$dir/key" ] || ssh-keygen -q -t ed25519 -N "" -C su-grant -f "$dir/key"
echo "key $(cut -d" " -f2 "$dir/key.pub")"
'

# On <to>: drop expired grants and the old grant of <from>, then add the new
# one. Args: label, expiry (- to only remove), source IP, public key.
# Every other line of authorized_keys stays as it is.
AUTH_SCRIPT='
set -eu
umask 077
label=$1 expiry=$2 ip=$3 key=$4
mkdir -p "$HOME/.ssh"
file=$HOME/.ssh/authorized_keys
[ -e "$file" ] || : >"$file"
file=$(readlink -f "$file")
tmp=$(mktemp "$file.XXXXXX")
trap "rm -f \"\$tmp\"" EXIT
awk -v tag="su-grant:$label" -v now="$(date -u +%Y%m%d%H%M%SZ)" "
  \$NF ~ /^su-grant:/ {
    e = \$0; sub(/.*expiry-time=\"/, \"\", e); sub(/\".*/, \"\", e)
    if (\$NF == tag) { found = 1; next }
    if (e < now) next
  }
  { print }
  END { print (found ? \"removed\" : \"none\") >\"/dev/stderr\" }
" "$file" >"$tmp" 2>"$tmp.state" || { cat "$tmp.state" >&2; rm -f "$tmp.state"; exit 1; }
state=$(cat "$tmp.state"); rm -f "$tmp.state"
[ "$expiry" = - ] || printf "from=\"%s\",expiry-time=\"%s\" ssh-ed25519 %s su-grant:%s\n" \
  "$ip" "$expiry" "$key" "$label" >>"$tmp"
mv "$tmp" "$file"
echo "state $state"
[ ! -r /etc/ssh/ssh_host_ed25519_key.pub ] ||
  echo "hostkey $(cut -d" " -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)"
'

# On <from>: make `ssh <to>.grant` work. Args: label, user, IP, host key type, host key.
CONF_SCRIPT='
set -eu
umask 077
label=$1 user=$2 ip=$3 hosttype=$4 hostkey=$5
dir=$HOME/.ssh/su-grant
printf "%s.grant %s %s\n" "$label" "$hosttype" "$hostkey" >"$dir/$label.known_hosts"
cat >"$dir/$label.conf" <<END
Host $label.grant
    HostName $ip
    User $user
    HostKeyAlias $label.grant
    UserKnownHostsFile $dir/$label.known_hosts
    IdentityFile $dir/key
    IdentityAgent none
    IdentitiesOnly yes
END
config=$HOME/.ssh/config
[ -e "$config" ] || : >"$config"
if ! grep -qxF "Include ~/.ssh/su-grant/*.conf" "$config"; then
  # An Include below a Host line belongs to that host only, so it goes on top.
  config=$(readlink -f "$config")
  tmp=$(mktemp "$config.XXXXXX")
  { echo "# Temporary access, written by the grant command of the su repo."
    echo "Include ~/.ssh/su-grant/*.conf"
    echo
    cat "$config"
  } >"$tmp"
  mv "$tmp" "$config"
fi
'

UNCONF_SCRIPT='rm -f "$HOME/.ssh/su-grant/$1.conf" "$HOME/.ssh/su-grant/$1.known_hosts"'

TEST_SCRIPT='ssh -n -o BatchMode=yes -o ConnectTimeout=8 "$1.grant" true'

LIST_SCRIPT='
[ -r "$HOME/.ssh/authorized_keys" ] || exit 0
awk "\$NF ~ /^su-grant:/ {
  e = \$0; sub(/.*expiry-time=\"/, \"\", e); sub(/\".*/, \"\", e)
  sub(/^su-grant:/, \"\", \$NF); print \"grant\", \$NF, e
}" "$HOME/.ssh/authorized_keys"
'

# --- Helpers ----------------------------------------------------------------

# lookup NAME: find the machine on the tailnet. Sets L_LABEL, L_IP, L_SELF,
# L_TSSSH (Tailscale SSH is on), L_USER and L_SSH (what to pass to ssh).
lookup() {
  local arg="$1" conf host row
  [[ "$arg" =~ ^([A-Za-z0-9._-]+@)?[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "not a machine name: $arg"
  conf="$(ssh -G "$arg" 2>/dev/null </dev/null)" || die "ssh does not accept the name $arg"
  host="$(awk '$1 == "hostname" { print $2; exit }' <<<"$conf")"
  row="$(tailscale status --json | jq -r --arg a "${arg#*@}" --arg b "$host" '
    [(.Self + {me: true}), (.Peer // {} | .[])]
    | map(. + {dns: ((.DNSName // "") | rtrimstr("."))} | . + {label: (.dns | split(".")[0] // "")})
    | map(select(.label == $a or .label == $b or .dns == $a or .dns == $b
        or ((.TailscaleIPs // []) | any(. == $a or . == $b))))
    | .[0] // empty
    | [.label, (.TailscaleIPs | map(select(contains(":") | not))[0]), (.me // false),
       ((.sshHostKeys // []) | length > 0)] | @tsv')"
  [ -n "$row" ] || die "$arg is not on your tailnet"
  IFS=$'\t' read -r L_LABEL L_IP L_SELF L_TSSSH <<<"$row"
  L_SSH="$arg"
  L_USER="$(awk '$1 == "user" { print $2; exit }' <<<"$conf")"
  if [ "$L_SELF" = true ]; then L_USER="$(id -un)"; fi
}

# run_on SELF SSH_NAME SCRIPT [ARG...]: run SCRIPT there, or here if SELF is
# true. The args must not contain spaces.
run_on() {
  local self="$1" name="$2" script="$3"
  shift 3
  if [ "$self" = true ]; then
    bash -s -- "$@" <<<"$script"
  else
    ssh "${SSH_OPTS[@]}" "$name" bash -s -- "$@" <<<"$script"
  fi
}

# seconds TIME: turn 30m, 24h, 3d or 2w into seconds.
seconds() {
  [[ "$1" =~ ^([1-9][0-9]{0,4})([mhdw])$ ]] || die "not a time: $1 (use 30m, 24h, 3d or 2w)"
  local n="${BASH_REMATCH[1]}" s
  case "${BASH_REMATCH[2]}" in
    m) s=$((n * 60)) ;;
    h) s=$((n * 3600)) ;;
    d) s=$((n * 86400)) ;;
    w) s=$((n * 604800)) ;;
  esac
  [ "$s" -le "$MAX_SECONDS" ] || die "$1 is too long, the limit is 30d"
  echo "$s"
}

# epoch_fmt EPOCH FORMAT: BSD date first, then GNU date. Uses TZ.
epoch_fmt() { date -r "$1" "+$2" 2>/dev/null || date -d "@$1" "+$2"; }

# expiry_epoch 20261224093000Z: seconds since 1970.
expiry_epoch() {
  local t="$1"
  date -ju -f %Y%m%d%H%M%SZ "$t" +%s 2>/dev/null ||
    date -u -d "${t:0:4}-${t:4:2}-${t:6:2} ${t:8:2}:${t:10:2}:${t:12:2}" +%s
}

# --- Commands ---------------------------------------------------------------

cmd_grant() {
  { [ $# -ge 2 ] && [ $# -le 3 ]; } || { usage >&2; exit 2; }
  local secs until expiry out key hostkey
  secs="$(seconds "${3:-24h}")"

  lookup "$1"
  local from="$L_LABEL" from_ip="$L_IP" from_self="$L_SELF" from_ssh="$L_SSH"
  lookup "$2"
  local to="$L_LABEL" to_ip="$L_IP" to_self="$L_SELF" to_ssh="$L_SSH" to_user="$L_USER"
  [ "$from" != "$to" ] || die "$from and $to are the same machine"
  # Tailscale SSH answers port 22 itself and never reads authorized_keys.
  [ "$L_TSSSH" = false ] ||
    die "$to uses Tailscale SSH, so the tailnet policy decides who gets in, not grant"

  out="$(run_on "$from_self" "$from_ssh" "$KEY_SCRIPT")" || die "could not reach $from as $from_ssh"
  key="$(awk '$1 == "key" { print $2 }' <<<"$out")"
  [[ "$key" =~ ^AAAA[A-Za-z0-9+/=]+$ ]] || die "$from sent no usable public key"

  until=$(($(date +%s) + secs))
  expiry="$(TZ=UTC epoch_fmt "$until" %Y%m%d%H%M%SZ)"
  out="$(run_on "$to_self" "$to_ssh" "$AUTH_SCRIPT" "$from" "$expiry" "$from_ip" "$key")" ||
    die "could not add the grant on $to as $to_ssh"
  mkdir -p "$(dirname "$TARGETS")"
  grep -qxF "$to_ssh" "$TARGETS" 2>/dev/null || echo "$to_ssh" >>"$TARGETS"

  hostkey="$(awk '$1 == "hostkey" { print $2, $3 }' <<<"$out")"
  [ -n "$hostkey" ] || die "granted, but $to has no ed25519 host key, so $from cannot verify it"
  # Unquoted on purpose: key type and key are two arguments.
  # shellcheck disable=SC2086
  run_on "$from_self" "$from_ssh" "$CONF_SCRIPT" "$to" "$to_user" "$to_ip" $hostkey ||
    die "granted, but could not write the SSH config on $from"

  run_on "$from_self" "$from_ssh" "$TEST_SCRIPT" "$to" ||
    die "granted, but the test login from $from to $to failed. To undo: grant revoke $1 $2"
  ok "$from can SSH into $to until $(epoch_fmt "$until" '%a %d %b %H:%M'). On $from: ssh $to.grant"
}

cmd_revoke() {
  [ $# -eq 2 ] || { usage >&2; exit 2; }
  local out
  lookup "$1"
  local from="$L_LABEL" from_self="$L_SELF" from_ssh="$L_SSH"
  lookup "$2"
  # The target decides, so this comes first and must work.
  out="$(run_on "$L_SELF" "$L_SSH" "$AUTH_SCRIPT" "$from" - - -)" ||
    die "could not reach $L_LABEL, the grant is still open"
  if grep -qx 'state removed' <<<"$out"; then
    ok "$from can no longer log in to $L_LABEL. Sessions that are already open keep running"
  else
    ok "$from had no grant for $L_LABEL"
  fi
  run_on "$from_self" "$from_ssh" "$UNCONF_SCRIPT" "$L_LABEL" 2>/dev/null ||
    warn "$from is offline, so its $L_LABEL.grant entry stays there. It no longer works"
}

cmd_list() {
  local targets=() t tmp i=0 now left who expiry found=0 failed=0
  if [ $# -gt 0 ]; then
    targets=("$@")
  elif [ -r "$TARGETS" ]; then
    while IFS= read -r t; do targets+=("$t"); done <"$TARGETS"
  fi
  [ "${#targets[@]}" -gt 0 ] || { ok "no grants made from this machine"; return 0; }

  tmp="$(mktemp -d)"
  for t in "${targets[@]}"; do
    (
      lookup "$t"
      echo "to $L_LABEL"
      run_on "$L_SELF" "$L_SSH" "$LIST_SCRIPT"
    ) >"$tmp/$i" 2>/dev/null || touch "$tmp/$i.failed" &
    i=$((i + 1))
  done
  wait

  now="$(date +%s)"
  i=0
  for t in "${targets[@]}"; do
    if [ -e "$tmp/$i.failed" ]; then
      warn "$t: could not check"
      failed=1
    fi
    while read -r _ who expiry; do
      left=$(($(expiry_epoch "$expiry") - now))
      [ "$left" -gt 0 ] || continue
      found=1
      printf '%s -> %s   until %s (%dh %02dm left)\n' "$who" "$(awk '$1 == "to" { print $2 }' "$tmp/$i")" \
        "$(epoch_fmt $((now + left)) '%a %d %b %H:%M')" $((left / 3600)) $((left % 3600 / 60))
    done < <(grep '^grant ' "$tmp/$i" || true)
    i=$((i + 1))
  done
  rm -rf "$tmp"
  if [ "$found" = 0 ] && [ "$failed" = 0 ]; then ok "no open grants"; fi
  return "$failed"
}

cmd_request() {
  [ $# -ge 1 ] || { usage >&2; exit 2; }
  local to="$1" time="${2:-24h}" self cmd
  shift
  [ $# -eq 0 ] || shift
  [[ "$to" =~ ^([A-Za-z0-9._-]+@)?[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || die "not a machine name: $to"
  seconds "$time" >/dev/null
  self="$(tailscale status --json | jq -r '.Self.DNSName | split(".")[0]')"
  cmd="grant $(id -un)@$self $to $time"
  if has notify-me && notify-me -t "$self asks for SSH access to $to ($time)" "${*:+Reason: $*. }To approve, run: $cmd"; then
    ok "asked. To approve, run this on your main machine:"
  else
    ok "no push sent. To approve, run this on your main machine:"
  fi
  echo "$cmd"
}

case "${1:-}" in
  '' | -h | --help | help) usage; exit 0 ;;
esac
has jq || die "grant needs jq"
has tailscale || die "grant needs tailscale"
case "$1" in
  list) shift; cmd_list "$@" ;;
  revoke) shift; cmd_revoke "$@" ;;
  request) shift; cmd_request "$@" ;;
  *) cmd_grant "$@" ;;
esac
