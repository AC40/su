# Impeccable (https://impeccable.style): a design skill plus design-check hooks
# for Claude Code and Codex, installed at the user level.
#
# Impeccable's own installer owns these files, so su does not keep them in
# agents/skills: ~/.claude/skills/impeccable and ~/.agents/skills/impeccable
# are different builds, and the hooks it adds to ~/.claude/settings.json and
# ~/.codex/hooks.json use this machine's absolute paths.
#
# To update every machine: change IMPECCABLE_VERSION, then `su-sync push --all`.

IMPECCABLE_VERSION=4.13.2

# Make npx findable when we run without a login shell (SSH from su-sync,
# the systemd timer).
impeccable_find_node() {
  has npx && return 0
  local dir
  for dir in "$HOME/.local/bin" /opt/homebrew/bin /usr/local/bin; do
    [ -x "$dir/npx" ] && export PATH="$dir:$PATH" && return 0
  done
  if [ -s "$HOME/.nvm/nvm.sh" ]; then
    # nvm isn't safe under `set -eu`.
    set +eu
    # shellcheck disable=SC1091
    . "$HOME/.nvm/nvm.sh"
    nvm use --silent default >/dev/null 2>&1
    set -eu
  fi
  has npx
}

# Version in the installed skill's front matter, or nothing.
impeccable_installed_version() {
  sed -n 's/^version: *//p' "$HOME/.claude/skills/impeccable/SKILL.md" 2>/dev/null | head -1
}

install_impeccable() {
  info "Installing Impeccable $IMPECCABLE_VERSION"

  if [ "$(impeccable_installed_version)" = "$IMPECCABLE_VERSION" ] &&
    [ -f "$HOME/.agents/skills/impeccable/SKILL.md" ]; then
    ok "Impeccable $IMPECCABLE_VERSION already installed"
    return 0
  fi

  if ! impeccable_find_node; then
    if [ "$(uname -s)" = Linux ] && [ "${SU_NO_REPLACE:-0}" != 1 ]; then
      ensure_node
    else
      warn "Impeccable skipped: Node.js (npx) not found"
      return 0
    fi
  fi

  # A failed install should not stop the rest of the setup or update.
  # Run from $HOME so the installer never touches the repo it is called from.
  if (cd "$HOME" && npx -y "impeccable@$IMPECCABLE_VERSION" install \
    --providers=claude,codex --scope=global --yes --force); then
    ok "Impeccable $IMPECCABLE_VERSION installed"
  else
    warn "Impeccable install failed; run ./setup.sh again later"
  fi
}
