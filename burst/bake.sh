#!/usr/bin/env bash
# Build the burst image. `burst bake` copies this folder to a fresh Ubuntu
# server and runs this script there as root, then takes a snapshot.
#
# The image holds the operating system and system packages only. Everything
# personal (logins, repos, tools installed by setup.sh) lives in /home, and
# /home is the volume. So the image has no secrets and can be rebuilt any time.
set -euo pipefail

BURST_USER="${BURST_USER:-aaron}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export DEBIAN_FRONTEND=noninteractive

echo "==> packages"
apt-get update -y
apt-get -y -o Dpkg::Options::=--force-confold upgrade
apt-get install -y \
  curl git zsh unzip rsync ca-certificates jq build-essential pkg-config \
  docker.io docker-compose-v2 docker-buildx \
  bat direnv fzf ripgrep tmux htop fio python3-venv

"$here"/system-tools.sh

# Extra packages, added with `burst apt`.
extra="$(grep -v -E '^[[:space:]]*(#|$)' "$here/packages" 2>/dev/null | tr '\n' ' ' || true)"
if [ -n "$extra" ]; then
  echo "==> extra packages: $extra"
  apt-get update -y -q
  # shellcheck disable=SC2086
  apt-get install -y -q $extra
fi

echo "==> tailscale"
command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh

echo "==> user $BURST_USER"
# The stock image can ship a user with uid 1000. The volume expects ours there.
other="$(getent passwd 1000 | cut -d: -f1 || true)"
if [ -n "$other" ] && [ "$other" != "$BURST_USER" ]; then userdel -r "$other" 2>/dev/null || userdel "$other"; fi
id "$BURST_USER" >/dev/null 2>&1 || useradd -M -d "/home/$BURST_USER" -u 1000 -s /bin/zsh "$BURST_USER"
usermod -aG sudo,docker "$BURST_USER"
echo "$BURST_USER ALL=(ALL) NOPASSWD:ALL" >/etc/sudoers.d/90-burst
chmod 440 /etc/sudoers.d/90-burst
# The user's own services (T3) start at boot, without a login.
mkdir -p /var/lib/systemd/linger && : >"/var/lib/systemd/linger/$BURST_USER"

echo "==> state on the volume"
mkdir -p /etc/burst /usr/local/lib/burst
echo "$BURST_USER" >/etc/burst/user
# Tailscale and Docker keep their state on the volume: burst-prepare mounts
# folders of the volume over the first two. Tailscale then comes back as the
# same machine after each boot, and Docker keeps its named volumes. Docker's
# images live in containerd, which burst-prepare puts on the server's own disk
# (/scratch), so they download again on each new server.
systemctl disable --now tailscaled docker docker.socket containerd 2>/dev/null || true
rm -rf /var/lib/tailscale /var/lib/docker /var/lib/containerd
mkdir -p /var/lib/tailscale /var/lib/docker /var/lib/containerd

# The SSH host key is on the volume as well, so the key stays the same from
# boot to boot. The key in /etc is the fallback for a boot without the volume.
cat >/etc/ssh/sshd_config.d/10-burst.conf <<'EOF'
HostKey /home/.burst/ssh/ssh_host_ed25519_key
HostKey /etc/ssh/ssh_host_ed25519_key
PasswordAuthentication no
EOF

echo "==> units"
install -m 755 "$here"/box/burst-prepare "$here"/box/burst-watchdog "$here"/box/burst-poweroff /usr/local/lib/burst/
install -m 644 "$here"/box/burst-prepare.service "$here"/box/burst-watchdog.service "$here"/box/burst-watchdog.timer /etc/systemd/system/
# Nothing that needs the volume starts before burst-prepare mounted it.
for unit in tailscaled.service containerd.service docker.service ssh.service "user@1000.service"; do
  mkdir -p "/etc/systemd/system/$unit.d"
  cat >"/etc/systemd/system/$unit.d/10-burst.conf" <<'EOF'
[Unit]
After=burst-prepare.service
Wants=burst-prepare.service
EOF
done
for unit in tailscaled.service containerd.service docker.service "user@1000.service"; do
  cat >>"/etc/systemd/system/$unit.d/10-burst.conf" <<'EOF'
Requires=burst-prepare.service
EOF
done
systemctl daemon-reload
systemctl enable burst-prepare.service burst-watchdog.timer tailscaled.service containerd.service docker.service

echo "==> clean up for the snapshot"
apt-get clean
rm -rf /var/lib/apt/lists/* /root/burst /tmp/* /var/tmp/*
cloud-init clean --logs
truncate -s 0 /etc/machine-id
rm -f /root/.bash_history
journalctl --rotate >/dev/null 2>&1 || true
journalctl --vacuum-time=1s >/dev/null 2>&1 || true
date -u +%Y-%m-%dT%H:%MZ >/etc/burst/baked
sync
echo "==> baked"
