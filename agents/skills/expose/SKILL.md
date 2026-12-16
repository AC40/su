---
name: expose
description: >
  Run Collatio on this machine and open it to the user's other devices over
  Tailscale (`tailscale serve`), with hot reload working. Use when the user
  asks to start the dev server, host, share, expose or tunnel the app, or
  mentions Tailscale, a tailnet or a ts.net address.
---

# Host the app and expose it over Tailscale

Only on request. Several agents and the user share one machine, so ports
are not fixed: you pick free ones each time and change nothing that is not
yours.

## Steps

1. **Check the ground.**
   - `tailscale status --self --peers=false`: the machine is signed in.
   - `ss -ltnp`: the local ports in use. To see whose a dev server is,
     read its working directory: `readlink /proc/<pid>/cwd`.
   - `tailscale serve status`: the tailnet addresses in use and where each
     one points.

   Every server and every serve entry you did not start belongs to the
   user, to T3 Code or to another agent. Never stop, move or replace one,
   not even to "fix" it. If one seems wrong, ask the user.

2. **Pick two free ports**, and say in your answer which ones you took:
   - a local port for the app that nothing listens on (`ss -ltn`);
   - a tailnet HTTPS port that `tailscale serve status` does not list.
     Never take an address that is listed. The bare address (443) often
     belongs to T3 Code; a serve without `--https=<port>` takes 443 and
     replaces whatever was there.

3. **Start the app** from this worktree's root, in the background, so that
   it keeps running after your turn. Give it a log of its own:

   ```bash
   setsid nohup pnpm dev -p <local> > /tmp/collatio-dev-<worktree>.log 2>&1 < /dev/null &
   # or a production build: pnpm build && setsid nohup pnpm start -p <local> > … &
   ```

   Wait for `Ready in` in the log. Check that `<local>` is held by a process
   whose working directory is this worktree.

4. **Expose it on the tailnet**, on your port only:

   ```bash
   tailscale serve --bg --https=<tailnet> <local>
   ```

   The address is `https://<machine>.<tailnet>.ts.net:<tailnet>/`, with a
   trusted certificate, reachable from devices on the tailnet only.
   `tailscale funnel` would publish to the whole internet: never use it
   unless the user asks for exactly that. Run `tailscale serve status`
   again: every entry from step 1 must be unchanged.

5. **Prove it**, then give the user the address:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -L https://<addr>/          # 200 (the login page)
   curl -s -i -N --http1.1 -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
     -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
     -H 'Origin: https://<addr>' https://<addr>/_next/hmr | head -n 1   # 101 Switching Protocols
   ```

   The hot-reload socket is `/_next/hmr` in Next 16 (`/_next/webpack-hmr`
   before). The first page takes a while: Turbopack compiles each route on
   its first visit. `--http1.1` matters: HTTP/2 has no Upgrade, so curl over
   it gets a 404 that means nothing.

## The WebSocket problem, solved

Next's dev server blocks its own `/_next/*` resources and the hot-reload
socket for any host but localhost: the page loads through the tunnel, but
styles, chunks and the hot-reload socket get `403 Unauthorized`, and the
log prints `Blocked cross-origin request to Next.js dev resource`.
`next.config.ts` allows every tailnet host:

```ts
allowedDevOrigins: ["*.*.ts.net"],
```

Two stars on purpose: a `*` matches one DNS label, and a tailnet address is
`<machine>.<tailnet>.ts.net`. A config change needs a dev server restart.
A production build (`next start`) has no such check, and Tailscale itself
proxies WebSockets fine.

## Stop

Stop only what you started, by the ports you took:

```bash
tailscale serve --https=<tailnet> off
kill $(ps -o ppid= -p $(ss -ltnp | grep ":<local>\b" | grep -oE 'pid=[0-9]+' | cut -d= -f2))
```

The kill goes to the port holder's parent, the `next dev` process: killing
`next-server` itself only makes `next dev` spawn a new one on the port.

## Gotchas

- Sign-in uses the Supabase project in `.env` and `.env.local`. A local
  Supabase (`127.0.0.1:54321`) is shared by every worktree on the machine:
  never `supabase db reset`, reseed or restore it without asking the user,
  since other agents may be working on it.
- A magic link or confirm flow that lands on localhost instead of the
  ts.net address is that Supabase project's redirect allow-list, not the
  server.
