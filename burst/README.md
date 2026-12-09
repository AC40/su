# burst

A rented Hetzner server that exists only while you use it. You pay per hour. All logins and all work stay between sessions.

## How it works

burst has three parts:

| Part | What it holds | Lifetime |
| --- | --- | --- |
| Image | A snapshot (a saved disk image) with Ubuntu, Docker, Tailscale, Rex and the burst scripts. No secrets. | Rebuilt with `burst bake`, about once a month |
| Volume | A network disk that is mounted as `/home`. It holds the logins for Claude, Codex, GitHub and T3, the Tailscale identity, the repos, the Docker images, and the saved Rex sessions. | Permanent |
| Server | Nothing of its own. | Hours. Deleted after each session. |

The logins for Claude and Codex renew themselves. A login that is stored in the image goes stale after the first renewal. A login on the volume does not, because the renewed login is saved there.

The Tailscale identity and the SSH host key are on the volume too. The server then comes back with the same name and the same key at each boot. T3 Code on the Mac and on the phone sees the same environment each time.

## Daily use

```sh
burst up          # 16 GB server; `burst up l` for 32 GB, `burst up xl` for 64 GB
burst status      # state, cost so far, last sessions
burst ssh         # shell on the server
burst keep 3      # no auto-delete for the next 3 hours
burst apt ffmpeg  # a system package, now and in each future image
burst down        # stop and delete the server
```

`burst up` brings the su repo on the volume up to date before it reports the server as ready, so the skills and the config are the newest from GitHub. After that, the hourly timer of `su-sync autoupdate` (set up by `burst init`) keeps them current.

`burst up` tries the cheapest server type of the size first and takes the next one when Hetzner has no stock. `burst stock` shows what is in stock.

A watchdog on the server deletes the server when it was idle for 30 minutes and a paid hour is about to end. Hetzner charges each started hour in full, counted from the creation of the server. So the watchdog deletes only in the last 9 minutes of a paid hour. Before that, an idle server costs nothing extra, and it is still there when you come back. `burst status` shows when the delete is due.

The server is idle when all of these are true:

- No agent wrote to a transcript in `~/.claude/projects` or `~/.codex/sessions` for 5 minutes.
- The load is below 0.7.
- Nobody is logged in over SSH.
- No `burst keep` time is set.

To change the 30 minutes, put `BURST_IDLE_MIN=60` into `/home/.burst/config` on the server.

The same rule applies to you: `burst down` in the middle of a paid hour saves nothing. A new `burst up` starts a new paid hour.

Do not switch the server off to save money. Hetzner bills a server that is switched off. Only a deleted server costs nothing, and `burst down` deletes it.

## What stays and what does not

Only `/home` is the volume. The rest of the disk belongs to the server and is deleted with it.

| You do this on the server | Does it stay? |
| --- | --- |
| Create or change a file in your home folder: a repo, a dotfile, an SSH key, a login | Yes |
| Install into the home folder: `npm install -g`, `pnpm add -g`, `uv tool install`, `cargo install`, a binary in `~/.local/bin` | Yes |
| Pull a Docker image, create a Docker volume | Yes |
| Add a service with `systemctl --user` | Yes |
| `sudo apt install` | No. Use `burst apt <package>` on the Mac. It installs the package now and writes it into `burst/packages`, which `burst bake` puts into each new image. |
| Change a file in `/etc`, add a system service, install to `/usr/local` | No. Put the step into `burst/bake.sh` and run `burst bake`. |

## Several GitHub accounts

`burst login` can log in more than one GitHub account. Each account gets its own SSH key on the server, and `burst login` stores the key in the account. One account is the default for `github.com`. For each other account you name an owner, for example a company org. Repos of that owner then use that account. The choice follows the remote URL of the repo, so `git@github.com:<owner>/...` stays a plain GitHub URL.

`gh` and T3 Code use the active account for pull requests. `gh auth switch` changes it.

## Rex

The Rex server starts at each boot. The Rex apps on the Mac and on the phone reach it at `http://burst.<tailnet>.ts.net:7297`. The address stays the same, so you add it once.

Rex saves its sessions on the volume. After `burst up`, the sessions, tabs and panes of the last server are back. The programs in them were stopped with the server. Rex starts a shell in the same folder, and it resumes Claude Code when its resume rules allow that.

An open Rex window does not keep the server up. The Rex app stays connected for as long as the Mac is awake, so a connection says nothing about use. An agent or a build in a Rex terminal counts, as it does anywhere on the server. If you only type in a shell for a long time, run `burst keep 3`.

## First setup

Do these steps once. They are not needed at each boot.

1. Create a Hetzner Cloud project that is only for burst. Create an API token with Read and Write in that project. A token works only inside its project, so the token on the server cannot touch other projects.
2. Save the token on the Mac: `security add-generic-password -a "$USER" -s su-burst-hcloud -w`. On Linux, put the token in `~/.config/su/burst-token` and run `chmod 600` on that file.
3. Run `brew install hcloud`.
4. Run `burst bake`. It builds the image in about 10 minutes.
5. Run `burst up`. It creates the volume at the first run.
6. Run `burst init`. It installs the user tools on the volume: this repo, Node, T3 Code, Claude Code and Codex.
7. Run `burst login` in a terminal. It walks you through Tailscale, GitHub, Claude Code, Codex, T3 Code and Rex.
8. In the Tailscale admin page, select the machine and select "Disable key expiry". If you skip this step, the Tailscale login ends after 180 days.
9. At the last step of `burst login`, answer `y` to pair the T3 Code app. Open the printed link on the Mac. The app then shows burst as an environment, next to the other machines.

10. Add the Rex address that `burst login` prints in the Rex app on the Mac and on the phone ("Add Remote Host").

A pairing and a link are different. A pairing connects the app to the server. A link lets agents on another machine start work on the server, and it ends after 30 days. `burst login` offers both.

Log in to Codex on the server itself. Do not copy `~/.codex/auth.json` from another machine. Two machines that renew the same login lock each other out.

## Cost

Prices are for Helsinki, with 19 % VAT, in December 2026. Hetzner charges each started hour in full.

| Item | Price |
| --- | --- |
| `cpx42`, 8 cores, 16 GB (size `m` when `cx43` has no stock) | € 0.112 per hour |
| `cpx62`, 16 cores, 32 GB (size `l` when `cx53` has no stock) | € 0.211 per hour |
| `cx43` and `cx53`, when they have stock | € 0.030 and € 0.056 per hour |
| Volume, 40 GB | about € 2.70 per month |
| Image | about € 0.05 per month |

## Configuration

Defaults are at the top of `scripts/burst.sh`. To change one, put it into `~/.config/su/burst.conf`, for example `LOCATION=fsn1` or `SIZE_m="cx43 cpx42"`. The volume stays in the location where it was created, and the server must be in the same location.

## Files

```
scripts/burst.sh          the burst command
burst/bake.sh             builds the image; runs on a fresh server
burst/system-tools.sh     gh, nvim, spf and rex for the image (setup.sh puts them outside /home)
burst/packages            extra apt packages for the image, written by `burst apt`
burst/box/burst-prepare   at each boot: mounts the volume as /home, sets up /scratch
burst/box/burst-watchdog  deletes the server when it is idle
burst/box/burst-poweroff  stops services, unmounts the volume, deletes the server
burst/box/burst-login     the one-time logins
```

`burst up` copies `burst/box` to the server at each start. A change there needs no new image, with one exception: `burst-prepare` runs at boot, before the copy, so a change in it works only after `burst bake`. A change in `burst/bake.sh` also needs `burst bake`.

## What is kept between sessions

The volume (`/home`) keeps the repos, worktrees, logins, threads and the Docker named volumes, such as the Supabase database. The server's own disk is large and free, but each new server starts with an empty one. burst-prepare puts the things that come back on their own there, in `/scratch`:

- Docker's images (`/var/lib/containerd`). The first `supabase start` of a session downloads them again, about 1 to 2 minutes. The old containers are removed at boot; their named volumes stay.
- The Go build cache (`GOCACHE=/scratch/<user>/go-build`, set with `go env -w`).

At each boot, burst-prepare also deletes the `.next` folders in `~/.t3/worktrees` and `~/dev`. They grow by gigabytes per checkout and rebuild on their own.

## When something goes wrong

- If `burst up` reports that the volume did not mount, run `burst ssh` and then `journalctl -u burst-prepare`. Tailscale, Docker and the user services stay off without the volume, so nothing writes to the server disk by mistake.
- If the Rex app cannot connect, run `burst ssh` and then `systemctl --user status rex` and `journalctl --user -u rex`. The Rex server waits for Tailscale and tries again every 5 seconds.
- If the server is gone and work was running, run `burst up` again. Threads and repos are on the volume.
- To remove everything, delete the server, the image and the volume in the Hetzner console. The volume has delete protection. Switch the protection off first.
