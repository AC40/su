# About me

I'm Aaron Richter.

## Tailscale

All my machines are on one tailnet (MagicDNS: `<host>.tail22639f.ts.net`):

- `acc`, `acp`: Macs
- `acs-ubuntubook`, `al`, `bp`, `hubuntulab`: Linux machines
- `burst`: a rented Linux server that is online only at times (`burst status` on a Mac shows it)
- `iphone-12-mini`: phone

## Heavy commands

Run test suites, builds, type checks and browser checks through `heavy`, for example `heavy pnpm test`. It waits for a free slot, so that several agents on one machine do not use up its memory at the same time. Do not use it for quick commands.
