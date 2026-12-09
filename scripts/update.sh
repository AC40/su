#!/usr/bin/env bash
# Bring this machine up to date: pull the repo, then re-run the dotfiles and
# agents steps of setup.sh. Runs from `su-sync pull`, from `su-sync push` on
# every other machine, and from the autoupdate timer at boot.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO"

# The boot timer and a push from another machine can arrive together.
if command -v flock >/dev/null 2>&1; then
  exec 9>"${XDG_RUNTIME_DIR:-/tmp}/su-update.lock"
  # `burst up` sets SU_UPDATE_WAIT: it waits for the other update, then runs.
  if [ -n "${SU_UPDATE_WAIT:-}" ]; then
    flock -w 300 9 || { echo "another update is still running" >&2; exit 1; }
  else
    flock -n 9 || { echo "another update is running"; exit 0; }
  fi
fi

# Right after boot the network can need a moment.
tries=0
until git fetch --quiet origin; do
  tries=$((tries + 1))
  [ "$tries" -ge 6 ] && { echo "git fetch failed, giving up" >&2; exit 1; }
  sleep 10
done

before="$(git rev-parse --short HEAD)"
git rebase --quiet --autostash '@{u}'
after="$(git rev-parse --short HEAD)"
if [ "$before" = "$after" ]; then
  echo "repo already at $after"
else
  echo "repo $before -> $after"
fi

# Never replace files made by hand; only fill in what is missing.
SU_NO_REPLACE=1 ./setup.sh --skip-cli --skip-apps --quiet

# Skill files deleted from the repo since the last update: delete them here
# too. setup.sh only copies, so without this they would stay forever. Only
# those exact paths go; files a skill made locally (like .env) stay.
# `su-sync push` pulls before it calls this script, so it passes the old
# commit in SU_FROM.
from="${SU_FROM:-$before}"
if [ "$from" != "$after" ] && git cat-file -e "$from^{commit}" 2>/dev/null; then
  git diff --name-only --no-renames --diff-filter=D "$from" "$after" -- agents/skills |
    while IFS= read -r f; do
      rel="${f#agents/skills/}"
      name="${rel%%/*}"
      rm -f "$HOME/.agents/skills/$rel"
      [ -d "$HOME/.agents/skills/$name" ] &&
        find "$HOME/.agents/skills/$name" -depth -type d -empty -delete
      # Drop the ~/.claude link once its skill folder is gone.
      if [ -L "$HOME/.claude/skills/$name" ] && [ ! -e "$HOME/.claude/skills/$name" ]; then
        rm "$HOME/.claude/skills/$name"
      fi
      echo "removed $rel"
    done
fi
