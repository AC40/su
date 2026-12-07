#!/usr/bin/env bash
# The tools that su's setup.sh installs outside /home: gh, nvim, spf, rex (see
# lib/cli.sh). On a burst server only /home survives, because /home is the
# volume. So these go into the image. `burst bake` runs this script as root.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

case "$(uname -m)" in
  x86_64) arch=x86_64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

if ! command -v gh >/dev/null; then
  echo "==> gh"
  mkdir -p -m 755 /etc/apt/keyrings
  curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli-archive-keyring.gpg
  chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" \
    >/etc/apt/sources.list.d/github-cli.list
  apt-get update -y -q
  apt-get install -y -q gh
fi

if ! command -v nvim >/dev/null; then
  echo "==> nvim"
  tmp="$(mktemp -d)"
  curl -fsSL -o "$tmp/nvim.tar.gz" "https://github.com/neovim/neovim/releases/latest/download/nvim-linux-$arch.tar.gz"
  rm -rf "/opt/nvim-linux-$arch"
  tar -C /opt -xzf "$tmp/nvim.tar.gz"
  ln -sf "/opt/nvim-linux-$arch/bin/nvim" /usr/local/bin/nvim
  rm -rf "$tmp"
fi

if ! command -v spf >/dev/null; then
  echo "==> spf"
  bash -c "$(curl -sLo- https://superfile.dev/install.sh)" >/dev/null
fi

# Rex: the package with the `rex` command and its systemd user units. The
# server itself is turned on per user, on the volume (setup_rex_server in
# lib/cli.sh). Ubuntu has an unrelated package with the same name.
if ! rex version 2>/dev/null | grep -q '^rex '; then
  echo "==> rex"
  curl -fsSL https://pkgs.superlogical.com/rex/install.sh | sh >/dev/null
fi

echo "gh $(gh --version | head -1 | cut -d' ' -f3), $(nvim --version | head -1), spf $(command -v spf), $(rex version | head -1)"
