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
