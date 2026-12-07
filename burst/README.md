# burst

A rented Hetzner server that exists only while you use it. You pay per hour. All logins and all work stay between sessions.

## How it works

burst has three parts:

| Part | What it holds | Lifetime |
| --- | --- | --- |
| Image | A snapshot (a saved disk image) with Ubuntu, Docker, Tailscale and the burst scripts. No secrets. | Rebuilt with `burst bake`, about once a month |
| Volume | A network disk that is mounted as `/home`. It holds the logins for Claude, Codex, GitHub and T3, the Tailscale identity, the repos, and the Docker images. | Permanent |
| Server | Nothing of its own. | Hours. Deleted after each session. |

The logins for Claude and Codex renew themselves. A login that is stored in the image goes stale after the first renewal. A login on the volume does not, because the renewed login is saved there.

The Tailscale identity and the SSH host key are on the volume too. The server then comes back with the same name and the same key at each boot. T3 Code on the Mac and on the phone sees the same environment each time.

## Daily use

```sh
burst up          # 16 GB server; `burst up l` for 32 GB, `burst up xl` for 64 GB
burst status      # state, cost so far, last sessions
burst ssh         # shell on the server
burst keep 3      # no auto-delete for the next 3 hours
burst down        # stop and delete the server
```

`burst up` tries the cheapest server type of the size first and takes the next one when Hetzner has no stock. `burst stock` shows what is in stock.

A watchdog on the server deletes the server after 30 idle minutes. The server is idle when all of these are true:

- No agent wrote to a transcript in `~/.claude/projects` or `~/.codex/sessions` for 5 minutes.
- The load is below 0.7.
- Nobody is logged in over SSH.
- No `burst keep` time is set.

To change the 30 minutes, put `BURST_IDLE_MIN=60` into `/home/.burst/config` on the server.

Do not switch the server off to save money. Hetzner bills a server that is switched off. Only a deleted server costs nothing, and `burst down` deletes it.

## First setup

Do these steps once. They are not needed at each boot.

1. Create a Hetzner Cloud project that is only for burst. Create an API token with Read and Write in that project. A token works only inside its project, so the token on the server cannot touch other projects.
2. Save the token on the Mac: `security add-generic-password -a "$USER" -s su-burst-hcloud -w`. On Linux, put the token in `~/.config/su/burst-token` and run `chmod 600` on that file.
3. Run `brew install hcloud`.
4. Run `burst bake`. It builds the image in about 10 minutes.
5. Run `burst up`. It creates the volume at the first run.
6. Run `burst init`. It installs the user tools on the volume: this repo, Node, T3 Code, Claude Code and Codex.
7. Run `burst login` in a terminal. It walks you through Tailscale, GitHub, Claude Code, Codex and T3 Code.
8. In the Tailscale admin page, select the machine and select "Disable key expiry". If you skip this step, the Tailscale login ends after 180 days.
9. On the Mac, run the `t3 environment link` command that `burst login` prints. A link ends after 30 days. To renew it, run `burst login` again and answer `y` at the last step.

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
burst/system-tools.sh     gh, nvim and spf for the image (setup.sh puts them outside /home)
burst/box/burst-prepare   at each boot: mounts the volume as /home
burst/box/burst-watchdog  deletes the server when it is idle
burst/box/burst-poweroff  stops services, unmounts the volume, deletes the server
burst/box/burst-login     the one-time logins
```

`burst up` copies `burst/box` to the server at each start. A change there needs no new image. A change in `burst/bake.sh` needs `burst bake`.

## When something goes wrong

- If `burst up` reports that the volume did not mount, run `burst ssh` and then `journalctl -u burst-prepare`. Tailscale, Docker and the user services stay off without the volume, so nothing writes to the server disk by mistake.
- If the server is gone and work was running, run `burst up` again. Threads and repos are on the volume.
- To remove everything, delete the server, the image and the volume in the Hetzner console. The volume has delete protection. Switch the protection off first.
