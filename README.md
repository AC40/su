# su

My machine setup. Clone it and run:

```sh
./setup.sh
```

Works on macOS and Debian/Ubuntu. Re-running is safe: anything it replaces gets moved to `~/.setup-backup/<timestamp>/`.

| Step | What it does | Skip with |
| --- | --- | --- |
| cli | gh, zoxide, bat, nvim, t3, tailscale, spf, rex, plus zsh, oh-my-zsh, direnv (Homebrew on macOS, apt and install scripts on Linux). On Linux it also turns on the Rex server, see [Rex](#rex) | `--skip-cli` |
| apps | macOS only: the casks in `lib/mac-apps.sh`; apps already in `/Applications` are skipped | `--skip-apps` |
| dotfiles | symlinks `config/zsh/zshrc`, `config/bash/bashrc`, `config/shell/common.sh` and `config/nvim` into `$HOME` | `--skip-dotfiles` |
| agents | copies `agents/skills/*` to `~/.agents/skills`, symlinks each into `~/.claude/skills`, and links `agents/AGENTS.md` to `~/.agents/AGENTS.md`, `~/.claude/CLAUDE.md` and `~/.gemini/GEMINI.md` (Gemini CLI reads skills from `~/.agents/skills` itself) | `--skip-agents` |
| impeccable | installs the [Impeccable](https://impeccable.style) design skill and its design-check hooks for Claude Code and Codex, at the user level, with `npx impeccable install`. Needs Node.js. Skipped when the version in `lib/impeccable.sh` is already installed | `--skip-impeccable` |

## Layout

```
setup.sh              entry point
lib/                  one file per step
config/shell/common.sh  PATH, functions, aliases shared by zsh and bash
config/zsh/zshrc      zsh-only bits (oh-my-zsh, hooks)
config/bash/bashrc    bash-only bits
config/nvim/          nvim config
agents/AGENTS.md      global agent instructions
agents/skills/        agent skills
config/machines       machines that su-sync updates over SSH
scripts/sync.sh       the su-sync command
scripts/update.sh     pull the repo and re-apply dotfiles and skills on this machine
scripts/pull-skills.sh  copy ~/.agents/skills on this machine back into the repo
scripts/heavy.sh      the heavy command: a queue for tests and builds
scripts/burst.sh      the burst command: a rented server that exists only while you use it
scripts/wake.sh       the wake command: start al (Wake-on-LAN through bp), ubuntubook or burst
scripts/grant.sh      the grant command: SSH access between two machines for a limited time
scripts/rzed.sh       the rzed command: open a folder of this machine in Zed on acc
burst/                image build and server-side scripts for burst, see burst/README.md
```

## Syncing machines

`setup.sh` adds a `su-sync` shell function. Every machine listed in `config/machines` needs the repo at `~/dev/su` and must accept SSH from the machine you run `su-sync` on.

| Command | What it does |
| --- | --- |
| `su-sync push` | Copies this machine's skills into the repo, commits them, and pushes. Then it uses SSH to run `scripts/update.sh` on every machine in `config/machines`, all at once. Offline machines are skipped. |
| `su-sync push --all` | Same, but also commits every other change in the repo. |
| `su-sync pull` | Updates this machine only. |
| `su-sync status` | Shows the commit that each machine is on. |
| `su-sync autoupdate` | Linux only. Installs a systemd user timer that runs `scripts/update.sh` 1 minute after boot and then every hour. A machine that was off catches up when it starts. `su-sync autoupdate off` removes the timer. To see the log, run `journalctl --user -u su-update`. |

`al` uses `autoupdate`, because it is sometimes switched off.

## Rex

[Rex](https://www.superlogical.com/rex) is the terminal multiplexer (one app that holds many terminals, on many machines). The Mac and the phone run the Rex app. Each Linux machine runs a Rex server, and the apps connect to it.

On a Mac, `setup.sh` installs the app. On Linux, it installs the `rex` package and turns on the Rex server of your account:

- The server starts at boot and keeps running after you log out.
- It listens on port 7297 on the Tailscale addresses of the machine. Tailscale tells Rex who calls, and only the Tailscale user who owns the machine gets in.
- `setup.sh` prints the address, for example `http://al.<tailnet>.ts.net:7297`. Add it once in each Rex app with "Add Remote Host", or on the command line with `rex hosts add <label> <address>`.

The server needs Tailscale. If Tailscale is not logged in when `setup.sh` runs, the server listens for SSH only. Run `sudo tailscale up` and then `./setup.sh` again.

A change of the server settings needs a restart, and a restart ends every Rex session on that machine. So `setup.sh` restarts a running server only when it has no sessions. It also leaves a hand-made `~/.config/systemd/user/rex.service` alone and tells you how to move to the unit of the package.

## heavy

Each agent uses little memory, because the model runs in the cloud. Tests, builds and browsers use a lot. `heavy <command>` runs the command in one of a few slots and waits when all slots are busy. Many agents can then work on one machine while only a few heavy commands run at once.

A machine gets 1 slot per 2 cores, but no more than 1 slot per 6 GB of RAM. Slot 1 is always open. Slot 2 is open while at least 6 GB of memory is free (`SU_HEAVY_MIN_FREE_GB`). A further slot also needs the CPU to be less than 80% busy (`SU_HEAVY_MAX_CPU`), and these slots open at least 10 seconds apart, because a new job needs some time to show what it uses. The command that has waited longest goes first. A `heavy` inside a `heavy` runs at once, because it already has a slot. To change the number of slots, put a number into `~/.config/su/heavy-slots`. A change also applies to commands that already wait.

Each command gets a time limit of 30 minutes, so a hung browser cannot hold a slot for hours. A command that needs longer sets `SU_HEAVY_TIMEOUT=2h`, or `0` for no limit. When the limit stops a command, the exit code is 124.

Some commands do not wait in the normal slots. Commands that run on another machine (`ssh`, `scp`, `rsync`, `remote.sh`, `burst`), `sleep`, and `--help` or `--version` run at once, without a slot. Small commands get one of 2 quick slots (`SU_HEAVY_QUICK_SLOTS`). These are `prettier`, and `eslint`, `vitest`, `tsc`, `go test`, `go build` or `go vet` with named files or packages (not `./...`). Quick slots ignore the CPU and check only the memory, so a formatter does not wait behind a long browser run. When the quick slots are busy, a small command takes a normal slot. `heavy --classify <command>` shows which group a command is in.

`heavy --status` shows the slots, the free memory, the CPU use and the waiting commands. `agents/AGENTS.md` tells agents to use it.

## burst

`burst up` rents a Hetzner server by the hour, and `burst down` deletes it. Logins, repos and T3 threads are on a volume that stays, so no login is needed after the first setup. See [burst/README.md](burst/README.md).

## grant

`grant` lets one machine SSH into another for a limited time. Run it on a machine that can SSH into both, normally the MacBook.

```sh
grant aaron@hub acc 24h        # hub can now run `ssh acc.grant`, for 24 hours
grant list                     # open grants and the time that is left
grant revoke aaron@hub acc     # end it early
grant request acc 3d "why"     # on hub: print (and push) the command to approve
```

A grant is one line in `~/.ssh/authorized_keys` on the target. It holds the public key of the other machine, the Tailscale IP that it must come from, and an expiry time. The SSH server on the target checks all three at each login, so access ends on time even when nothing cleans up. The next `grant` or `grant revoke` for that target removes expired lines.

The other machine gets its own key for this in `~/.ssh/su-grant/`, and a host entry `<target>.grant`. Its other keys and host entries do not change.

- The end time stops new logins only. A session that is already open keeps running.
- During a grant, the other machine has the full rights of your account. It could add a permanent key for itself, so grant access only to machines that you trust.
- `grant` adds access, it does not take any away. A permanent key in `authorized_keys`, or a password login, still works next to it.
- A target with Tailscale SSH turned on is refused. There, the tailnet policy decides who gets in, and `authorized_keys` is not read.
- `grant request` cannot approve anything. It sends a push only on machines that have `notify-me`.

## Notes

- A skill file or skill deleted from `agents/skills` is also deleted on each machine at its next update. Other files in `~/.agents/skills` are left alone.
- Impeccable is not in `agents/skills`. Its installer writes a different build to `~/.claude/skills/impeccable` and `~/.agents/skills/impeccable`, and its hooks use paths on that machine, so every machine runs the installer itself. `su-sync push` does not copy it into the repo. To update it everywhere, change `IMPECCABLE_VERSION` in `lib/impeccable.sh` and run `su-sync push --all`.
- Impeccable's Codex hooks only run after you trust them once in Codex: Settings, then Hooks.
- Skill secrets (`.env` files, e.g. for `r2-images`) are gitignored. Recreate them by hand on a new machine.
- After setup: `gh auth login`, then `sudo tailscale up` on Linux or open the Tailscale app on macOS.
