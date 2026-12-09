#!/usr/bin/env bash
# burst: a rented Hetzner server that exists only while you use it.
#
#   burst up [s|m|l|xl|<type>]  start the server (m: 16 GB, l: 32 GB, xl: 64 GB)
#   burst down [--force]        stop it and delete the server
#   burst status                state, cost so far, last sessions
#   burst ssh [command]         shell on the server as the user
#   burst keep <hours>          do not auto-delete for this long (0 to clear)
#   burst stock                 which server types Hetzner has right now
#   burst init                  first time only: tools on the volume
#   burst login                 first time only: Tailscale, GitHub, Claude, Codex, T3
#   burst apt <package>...      install system packages now and in each future image
#   burst bake                  rebuild the image
#
# Three parts: the image (a snapshot with the OS, no secrets), the volume
# (/home: logins, repos, state; it stays), and the server (paid per hour,
# deleted after use). See burst/README.md.
set -euo pipefail

src="${BASH_SOURCE[0]}"
while [ -L "$src" ]; do
  t="$(readlink "$src")"
  case "$t" in /*) src="$t" ;; *) src="$(dirname "$src")/$t" ;; esac
done
REPO="$(cd "$(dirname "$src")/.." && pwd)"

NAME=burst
LOCATION=hel1
VOLUME_GB=40
BURST_USER=aaron
BASE_IMAGE=ubuntu-24.04
BAKE_TYPE=cpx22
DEFAULT_SIZE=m
SIZE_s="cx33 cpx32 ccx13"
SIZE_m="cx43 cpx42 ccx23"
SIZE_l="cx53 cpx62 ccx33"
SIZE_xl="ccx43"
SSH_KEY="$HOME/.ssh/id_ed25519"
VAT=1.19
CONF_DIR="$HOME/.config/su"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/su"
# shellcheck disable=SC1091
[ -f "$CONF_DIR/burst.conf" ] && . "$CONF_DIR/burst.conf"
VOLUME="$NAME-home"
mkdir -p "$CONF_DIR" "$STATE_DIR"

info() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
ok() { printf '\033[1;32m ok\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m !!\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31merr\033[0m %s\n' "$*" >&2; exit 1; }
has() { command -v "$1" >/dev/null 2>&1; }

load_token() {
  [ -n "${HCLOUD_TOKEN:-}" ] && return 0
  if has security; then
    HCLOUD_TOKEN="$(security find-generic-password -s su-burst-hcloud -w 2>/dev/null || true)"
  fi
  if [ -z "${HCLOUD_TOKEN:-}" ] && [ -f "$CONF_DIR/burst-token" ]; then
    HCLOUD_TOKEN="$(tr -d '\n' <"$CONF_DIR/burst-token")"
  fi
  [ -n "${HCLOUD_TOKEN:-}" ] || die "No Hetzner token. macOS: security add-generic-password -a \"\$USER\" -s su-burst-hcloud -w. Linux: put it in $CONF_DIR/burst-token (chmod 600)."
  export HCLOUD_TOKEN
}

need() {
  has hcloud || die "hcloud is missing. macOS: brew install hcloud"
  has jq || die "jq is missing"
  load_token
}

server_json() { hcloud server describe "$NAME" -o json 2>/dev/null || true; }
server_ip() { server_json | jq -r '.public_net.ipv4.ip // empty'; }

SSH_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=6 -o LogLevel=ERROR
  -o HostKeyAlias="$NAME" -o UserKnownHostsFile="$CONF_DIR/burst_known_hosts" -o StrictHostKeyChecking=accept-new)
# The base image has a throwaway host key, so the bake does not record it.
BAKE_OPTS=(-i "$SSH_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=6 -o LogLevel=ERROR
  -o UserKnownHostsFile=/dev/null -o StrictHostKeyChecking=no)

# Management goes over the public address, so it does not depend on Tailscale.
rsh() { local ip="$1"; shift; ssh "${SSH_OPTS[@]}" "root@$ip" "$@"; }

types_json() { hcloud server-type list -o json; }

# pick_type "cx43 cpx42": the first type that has stock in LOCATION.
pick_type() {
  local json="$1" t; shift
  for t in "$@"; do
    if jq -e --arg t "$t" --arg l "$LOCATION" \
      '.[] | select(.name == $t) | .locations[] | select(.name == $l and .available)' <<<"$json" >/dev/null; then
      echo "$t"
      return 0
    fi
  done
  return 1
}

# Hourly price with VAT.
price_of() {
  jq -r --arg t "$2" --arg l "$LOCATION" --argjson vat "$VAT" \
    '.[] | select(.name == $t) | .prices[] | select(.location == $l) | (.price_hourly.net | tonumber) * $vat' <<<"$1"
}

ensure_key() {
  local name
  name="$NAME-$(hostname -s | tr '[:upper:]' '[:lower:]')"
  [ -f "$SSH_KEY.pub" ] || die "No SSH key at $SSH_KEY.pub (set SSH_KEY in $CONF_DIR/burst.conf)"
  hcloud ssh-key describe "$name" >/dev/null 2>&1 ||
    hcloud ssh-key create --name "$name" --public-key-from-file "$SSH_KEY.pub" >/dev/null
}

key_args() { hcloud ssh-key list -o noheader -o columns=name | sed 's/^/--ssh-key=/'; }

ensure_firewall() {
  hcloud firewall describe "$NAME" >/dev/null 2>&1 && return 0
  local rules
  rules="$(mktemp)"
  cat >"$rules" <<'EOF'
[
  {"direction": "in", "protocol": "tcp", "port": "22", "source_ips": ["0.0.0.0/0", "::/0"], "description": "ssh, keys only"},
  {"direction": "in", "protocol": "udp", "port": "41641", "source_ips": ["0.0.0.0/0", "::/0"], "description": "tailscale direct"},
  {"direction": "in", "protocol": "icmp", "source_ips": ["0.0.0.0/0", "::/0"]}
]
EOF
  hcloud firewall create --name "$NAME" --rules-file "$rules" >/dev/null
  rm -f "$rules"
}

ensure_volume() {
  if hcloud volume describe "$VOLUME" >/dev/null 2>&1; then return 0; fi
  info "Creating the volume $VOLUME ($VOLUME_GB GB in $LOCATION). It holds /home and it stays."
  hcloud --quiet volume create --name "$VOLUME" --size "$VOLUME_GB" --location "$LOCATION" --format ext4 --label burst=home >/dev/null
  # Guard against a mistaken delete: the volume holds every login and repo.
  hcloud --quiet volume enable-protection "$VOLUME" delete >/dev/null
}

latest_image() {
  hcloud image list -t snapshot -l burst=image -o json | jq -r 'sort_by(.created) | last | .id // empty'
}

wait_ssh() {
  local ip="$1" i; shift
  for i in $(seq 1 60); do
    ssh "$@" "root@$ip" true 2>/dev/null && return 0
    sleep 2
  done
  return 1
}

# Copy the server-side scripts. A fix in burst/box then needs no new image.
push_box() {
  local ip="$1"
  COPYFILE_DISABLE=1 tar --no-xattrs -C "$REPO/burst/box" -cf - . | rsh "$ip" '
    set -e
    tmp=$(mktemp -d); tar -C "$tmp" -xf -
    install -m 755 "$tmp"/burst-prepare "$tmp"/burst-watchdog "$tmp"/burst-poweroff "$tmp"/burst-login /usr/local/lib/burst/
    changed=0
    for u in "$tmp"/*.service "$tmp"/*.timer; do
      cmp -s "$u" "/etc/systemd/system/$(basename "$u")" || { install -m 644 "$u" /etc/systemd/system/; changed=1; }
    done
    [ "$changed" = 1 ] && systemctl daemon-reload
    rm -rf "$tmp"'
}

cmd_stock() {
  need
  local json s t list
  json="$(types_json)"
  for s in s m l xl; do
    list="SIZE_$s"
    for t in ${!list}; do
      if pick_type "$json" "$t" >/dev/null; then
        printf '%-3s %-7s in stock   € %.3f per hour\n' "$s" "$t" "$(price_of "$json" "$t")"
      else
        printf '%-3s %-7s sold out\n' "$s" "$t"
      fi
    done
  done
}

cmd_up() {
  need
  local size="${1:-$DEFAULT_SIZE}" json chain type price image ip t0 secs state created
  if [ -n "$(server_json)" ]; then
    ok "$NAME is already up"
    cmd_status
    return 0
  fi
  image="$(latest_image)"
  [ -n "$image" ] || die "No image yet. Run: burst bake"
  json="$(types_json)"
  case "$size" in
    s | m | l | xl) chain="SIZE_$size"; chain="${!chain}" ;;
    *) chain="$size" ;;
  esac
  # shellcheck disable=SC2086
  type="$(pick_type "$json" $chain)" || die "None of these has stock in $LOCATION: $chain. Try: burst stock"
  price="$(price_of "$json" "$type")"
  ensure_key
  ensure_firewall
  ensure_volume

  info "Starting $NAME on $type in $LOCATION (€ $(printf '%.3f' "$price") per hour with VAT)"
  t0="$(date +%s)"
  # shellcheck disable=SC2046
  hcloud --quiet server create --name "$NAME" --type "$type" --image "$image" --location "$LOCATION" \
    --volume "$VOLUME" --firewall "$NAME" --label burst=box $(key_args) >/dev/null
  ip="$(server_ip)"
  wait_ssh "$ip" "${SSH_OPTS[@]}" || die "The server at $ip does not answer SSH. Look at: hcloud server describe $NAME"

  push_box "$ip"
  # The paid hours count from this moment. The watchdog deletes an idle server
  # only at the end of a paid hour.
  created="$(server_json | jq -r '.created | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601')"
  # The watchdog deletes the server through the API, so it needs the token.
  # It goes over stdin, not as an argument, and lives on the volume for root only.
  printf '%s' "$HCLOUD_TOKEN" | rsh "$ip" "
    set -e
    systemctl is-active -q burst-prepare || { journalctl -u burst-prepare -n 20 --no-pager; exit 1; }
    umask 077; cat >/home/.burst/hcloud-token
    echo '$type' >/run/burst/type; echo '$price' >/run/burst/price; echo '$NAME' >/etc/burst/name
    case '$created' in '' | *[!0-9]*) ;; *) echo '$created' >/run/burst/created ;; esac
    systemctl start burst-watchdog.timer" || die "The volume did not mount. The server is up at $ip, look at it or run: burst down --force"
  rsh "$ip" 'cat /home/.burst/log/sessions.tsv 2>/dev/null' >"$STATE_DIR/burst-sessions.tsv" || true

  secs=$(($(date +%s) - t0))
  ok "Ready after $secs s at $ip"
  state="$(rsh "$ip" 'tailscale status --json 2>/dev/null | jq -r "if .BackendState == \"Running\" then .Self.DNSName else empty end"' | sed 's/\.$//')"
  if ! rsh "$ip" "test -d /home/$BURST_USER/dev/su"; then
    warn "This volume is new. Run: burst init, then: burst login"
    return 0
  fi
  # The volume keeps the repo of the last session. Bring it and the skills up
  # to date now, so they are current before you start. The hourly timer of
  # `su-sync autoupdate` keeps them current after that.
  if ssh "${SSH_OPTS[@]}" "$BURST_USER@$ip" '
      cd ~/dev/su || exit 1
      out="$(SU_UPDATE_WAIT=1 ./scripts/update.sh 2>&1)"; rc=$?
      printf "%s\n" "$out" | grep -E "^repo |^removed " | sed "s/^/  /"
      [ "$rc" = 0 ] || { printf "%s\n" "$out" | tail -n 5 >&2; exit "$rc"; }' </dev/null; then
    ok "Skills and config are up to date"
  else
    warn "Could not update the su repo on $NAME. Run there: su-sync pull"
  fi
  if [ -z "$state" ]; then
    warn "Tailscale is not logged in. Run: burst login"
  else
    ok "Tailnet name: $state"
  fi
}

cmd_down() {
  need
  local force=0 ip why
  [ "${1:-}" = "--force" ] && force=1
  [ -n "$(server_json)" ] || { ok "$NAME is not running"; return 0; }
  ip="$(server_ip)"
  if [ "$force" = 0 ]; then
    why="$(rsh "$ip" /usr/local/lib/burst/burst-watchdog --why 2>/dev/null || true)"
    case "$why" in
      *"agent wrote"* | *load*) die "Work is running ($why). Wait, or run: burst down --force" ;;
    esac
  fi
  info "Stopping services and unmounting the volume"
  rsh "$ip" /usr/local/lib/burst/burst-poweroff --stop-only --reason burst-down ||
    warn "Clean stop failed. Deleting the server anyway."
  rsh "$ip" 'true' 2>/dev/null || true
  hcloud --quiet server delete "$NAME"
  ok "Server deleted. The volume and the image stay."
}

cmd_status() {
  need
  local s ip type created secs hours price json vol img
  json="$(types_json)"
  s="$(server_json)"
  if [ -n "$s" ]; then
    ip="$(jq -r '.public_net.ipv4.ip' <<<"$s")"
    type="$(jq -r '.server_type.name' <<<"$s")"
    created="$(jq -r '.created' <<<"$s")"
    secs=$(($(date +%s) - $(jq -r '.created | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601' <<<"$s")))
    hours=$(((secs + 3599) / 3600))
    price="$(price_of "$json" "$type")"
    printf 'server   up on %s at %s since %s (%d min)\n' "$type" "$ip" "$created" $((secs / 60))
    printf 'cost     %d started hour(s) x € %.3f = € %.2f\n' "$hours" "$price" "$(awk -v h="$hours" -v p="$price" 'BEGIN { print h * p }')"
    printf 'idle     %s\n' "$(rsh "$ip" /usr/local/lib/burst/burst-watchdog --why 2>/dev/null || echo unknown)"
  else
    echo "server   off"
  fi
  vol="$(hcloud volume describe "$VOLUME" -o json 2>/dev/null || true)"
  if [ -n "$vol" ]; then
    printf 'volume   %s GB in %s\n' "$(jq -r '.size' <<<"$vol")" "$(jq -r '.location.name' <<<"$vol")"
  else
    echo "volume   none yet"
  fi
  img="$(hcloud image list -t snapshot -l burst=image -o json | jq -r 'sort_by(.created) | last | select(. != null) | "\(.id) from \(.created[0:10]), \(.image_size | . * 100 | round / 100) GB"')"
  echo "image    ${img:-none yet, run: burst bake}"
  if [ -s "$STATE_DIR/burst-sessions.tsv" ]; then
    echo "last sessions (start, end, type, hours, euro, reason):"
    tail -n 5 "$STATE_DIR/burst-sessions.tsv" | sed 's/^/  /'
  fi
}

cmd_ssh() {
  need
  local ip
  ip="$(server_ip)"
  [ -n "$ip" ] || die "$NAME is not running. Run: burst up"
  if [ "$#" -eq 0 ]; then
    exec ssh "${SSH_OPTS[@]}" -o BatchMode=no -t "$BURST_USER@$ip"
  fi
  exec ssh "${SSH_OPTS[@]}" "$BURST_USER@$ip" "$@"
}

cmd_keep() {
  need
  local hours="${1:-}" ip
  case "$hours" in '' | *[!0-9]*) die "usage: burst keep <hours>   (whole hours, 0 to clear)" ;; esac
  ip="$(server_ip)"
  [ -n "$ip" ] || die "$NAME is not running"
  rsh "$ip" "echo \$((\$(date +%s) + $hours * 3600)) >/home/.burst/keep-until"
  ok "No auto-delete for the next $hours h"
}

cmd_init() {
  need
  local ip
  ip="$(server_ip)"
  [ -n "$ip" ] || die "$NAME is not running. Run: burst up"
  info "Installing the user tools on the volume (su setup, Claude Code, Codex). Takes a few minutes."
  ssh "${SSH_OPTS[@]}" "$BURST_USER@$ip" 'bash -s' <<'EOF'
set -euo pipefail
mkdir -p "$HOME/dev" "$HOME/.local/bin"
if [ ! -d "$HOME/dev/su/.git" ]; then
  git clone --quiet https://github.com/AC40/su.git "$HOME/dev/su"
fi
cd "$HOME/dev/su"
./setup.sh --skip-apps --quiet
export PATH="$HOME/.local/bin:$PATH" NVM_DIR="$HOME/.nvm"
set +eu; . "$NVM_DIR/nvm.sh"; nvm use --silent default; set -eu
command -v claude >/dev/null || curl -fsSL https://claude.ai/install.sh | bash
command -v codex >/dev/null || npm install -g --silent @openai/codex
command -v pnpm >/dev/null || npm install -g --silent pnpm
./scripts/sync.sh autoupdate || true
echo "claude: $(claude --version 2>/dev/null || echo missing)"
echo "codex:  $(codex --version 2>/dev/null || echo missing)"
echo "t3:     $(t3 --version 2>/dev/null || echo missing)"
echo "rex:    $(rex version 2>/dev/null | head -n1 || echo missing)"
EOF
  ok "Tools are on the volume. Next: burst login"
}

cmd_login() {
  need
  local ip
  ip="$(server_ip)"
  [ -n "$ip" ] || die "$NAME is not running. Run: burst up"
  [ -t 0 ] || die "burst login needs a terminal, because you type codes and open links."
  exec ssh "${SSH_OPTS[@]}" -o BatchMode=no -t "$BURST_USER@$ip" /usr/local/lib/burst/burst-login
}

# Only /home is the volume. A package from apt lands on the server disk and is
# gone with the server. So: install it now, and write it into burst/packages,
# which `burst bake` installs into each new image.
cmd_apt() {
  need
  [ "$#" -gt 0 ] || die "usage: burst apt <package>..."
  local list="$REPO/burst/packages" pkg ip
  touch "$list"
  for pkg in "$@"; do
    case "$pkg" in *[!a-z0-9.+:-]*) die "not a package name: $pkg" ;; esac
    grep -qx "$pkg" "$list" || echo "$pkg" >>"$list"
  done
  ok "Added to burst/packages: $*"
  ip="$(server_ip)"
  if [ -n "$ip" ]; then
    info "Installing on the running server"
    rsh "$ip" "export DEBIAN_FRONTEND=noninteractive NEEDRESTART_SUSPEND=1; apt-get update -q -y >/dev/null && apt-get install -q -y $* >/dev/null" &&
      ok "Installed. It is in the image after the next: burst bake"
  else
    warn "The server is off. The packages come with the next: burst bake"
  fi
}

cmd_bake() {
  need
  local tmp=bake-$NAME json type ip id old
  hcloud server describe "$tmp" >/dev/null 2>&1 && die "A server named $tmp exists. Delete it first: hcloud server delete $tmp"
  json="$(types_json)"
  type="$(pick_type "$json" "$BAKE_TYPE" cpx32 ccx13)" || die "No small type in stock for the bake"
  ensure_key
  ensure_firewall
  info "Baking on $type from $BASE_IMAGE (about 10 minutes)"
  # shellcheck disable=SC2046
  hcloud --quiet server create --name "$tmp" --type "$type" --image "$BASE_IMAGE" --location "$LOCATION" \
    --firewall "$NAME" --label burst=bake $(key_args) >/dev/null
  trap 'hcloud server delete "'"$tmp"'" >/dev/null 2>&1 || true' EXIT
  ip="$(hcloud server ip "$tmp")"
  wait_ssh "$ip" "${BAKE_OPTS[@]}" || die "The bake server does not answer SSH"
  ssh "${BAKE_OPTS[@]}" "root@$ip" 'cloud-init status --wait >/dev/null 2>&1 || true; mkdir -p /root/burst'
  COPYFILE_DISABLE=1 tar --no-xattrs -C "$REPO/burst" -cf - bake.sh system-tools.sh packages box | ssh "${BAKE_OPTS[@]}" "root@$ip" 'tar -C /root/burst -xf -'
  if ! ssh "${BAKE_OPTS[@]}" "root@$ip" "BURST_USER='$BURST_USER' bash /root/burst/bake.sh" 2>&1 | sed 's/^/  /'; then
    die "bake.sh failed"
  fi
  hcloud server shutdown "$tmp" >/dev/null 2>&1 || hcloud server poweroff "$tmp" >/dev/null
  for _ in $(seq 1 30); do
    [ "$(hcloud server describe "$tmp" -o json | jq -r .status)" = off ] && break
    sleep 2
  done
  old="$(hcloud image list -t snapshot -l burst=image -o json | jq -r '.[].id')"
  info "Taking the snapshot"
  hcloud --quiet server create-image --type snapshot --label burst=image \
    --description "burst $(date +%Y-%m-%d) $BASE_IMAGE" "$tmp" >/dev/null
  id="$(latest_image)"
  hcloud --quiet server delete "$tmp"
  trap - EXIT
  for o in $old; do
    [ "$o" = "$id" ] || hcloud image delete "$o" >/dev/null
  done
  ok "Image $id is ready. Next: burst up"
}

cmd="${1:-help}"
[ "$#" -gt 0 ] && shift
case "$cmd" in
  up) cmd_up "$@" ;;
  down) cmd_down "$@" ;;
  status) cmd_status ;;
  ssh) cmd_ssh "$@" ;;
  keep) cmd_keep "$@" ;;
  stock) cmd_stock ;;
  init) cmd_init ;;
  login) cmd_login ;;
  apt) cmd_apt "$@" ;;
  bake) cmd_bake ;;
  help | -h | --help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) die "unknown command: $cmd (try: burst help)" ;;
esac
