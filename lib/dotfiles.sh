# Symlink config files from the repo so edits on any machine show up in git.

install_dotfiles() {
  info "Linking config files"
  link "$REPO/config/shell/common.sh" "$HOME/.config/shell/common.sh"
  link "$REPO/config/zsh/zshrc" "$HOME/.zshrc"
  link "$REPO/config/bash/bashrc" "$HOME/.bashrc"
  link "$REPO/config/nvim" "$HOME/.config/nvim"
  # Commands that agents call too, so they are real files on PATH, not shell functions.
  link "$REPO/scripts/heavy.sh" "$HOME/.local/bin/heavy"
  link "$REPO/scripts/burst.sh" "$HOME/.local/bin/burst"
  link "$REPO/scripts/wake.sh" "$HOME/.local/bin/wake"
  link "$REPO/scripts/grant.sh" "$HOME/.local/bin/grant"
}
