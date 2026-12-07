#!/usr/bin/env bash
# Copy skills from this machine's ~/.agents/skills back into the repo,
# e.g. after installing new ones with `npx skills add`. Secrets stay out.
# Impeccable is left out: its own installer manages it (see lib/impeccable.sh).
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

rsync -a \
  --include='.env.example' \
  --exclude='.env' --exclude='.env.*' \
  --exclude='.DS_Store' --exclude='.trash/' --exclude='*.zip' --exclude='.legacy-talentbot/' --exclude='node_modules/' \
  --exclude='/impeccable/' \
  "$HOME/.agents/skills/" "$REPO/agents/skills/"

git -C "$REPO" status --short agents/skills
