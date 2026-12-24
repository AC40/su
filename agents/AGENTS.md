# About me

I'm Aaron Richter.

## Tailscale

All my machines are on one tailnet (MagicDNS: `<host>.tail22639f.ts.net`):

- `acc`: My Main Machine (MacBook)
- `al`, `bp`, `hub`: Linux machines
- `burst`: a rented Linux server that is online only at times (`burst status` on a Mac shows it)
- `iphone-12-mini`: phone

## Heavy commands

Run test suites, builds, type checks and browser checks through `heavy`, for example `heavy pnpm test`. It waits for a free slot, so that several agents on one machine do not use up its memory at the same time. `heavy` stops a command after 30 minutes; for a longer run, use `SU_HEAVY_TIMEOUT=2h heavy …`.

Do not use `heavy` for:
- commands that run on another machine (`ssh`, `remote.sh`, `burst`): they use no local CPU;
- one-file commands: `prettier`, or `eslint`, `vitest` or `go test` on one file or package;
- `git`, `--help`, `sleep` and other quick commands.

If you wrap one of these anyway, `heavy` runs it at once or in a quick slot. If a command waits in `heavy`, run `heavy --status` before you wait longer.

## Tests and checks

Run tests, type checks and lint once, at the end of a batch of work, and before you hand off to me. Do not run them after every change, and do not run them in a subagent, unless I ask.

Start a long command with the background option of your harness (in Claude Code: `run_in_background`), not with `&` or `nohup`. The harness then tells you when the command ends. Do not poll it with `sleep`: each poll costs a full model request. Wait for the message, or do other work.

## More compute: Salvo

Salvo gives me cloud machines that I rent by the hour, for example `salvation` (8 CPUs, 16 GB). I sometimes forget that they exist, so think of them yourself.

Use a Salvo machine, or tell me that one would help, when the machine you work on is the limit:
- commands wait in `heavy` again and again, or `heavy --status` shows no free slot for minutes;
- a test suite, build or render needs more memory or processors than are free here;
- many agents work on this machine at the same time.

Only `acc` can start a Salvo machine. On `acc`, read the `salvo` skill, then run the job with `salvo run <machine> -- <command>`. `salvo ls` shows the machines and what each costs per hour. Tell me once which machine you started and its price. Ask me before you use size `xl`.

On every other machine, do not try to start one. Tell me in your reply that a Salvo machine would help and why, and go on with the work. On those machines `salvo` controls only the machine itself, and `salvo down` deletes its server, so never run that.
