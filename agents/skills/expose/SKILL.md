---
name: expose
description: >
  Run Collatio on this machine and open it to the user's other devices over
  Tailscale (`tailscale serve`), with hot reload working. Use when the user
  asks to start the dev server, host, share, expose or tunnel the app, or
  mentions Tailscale, a tailnet or a ts.net address.
---

# Host the app and expose it over Tailscale

Only on request: the dev server on port 3000 is the user's own (Collatio's AGENTS.md).

## Steps

1. **Check the ground.** `tailscale status --self --peers=false` shows the
   machine is signed in. `ss -ltnp | grep ':3000\b'` must print nothing; if
   it does, that server is the user's, so ask instead of killing it.
   `tailscale serve status` shows what the tailnet already reaches. Never
   change an entry that is there: the plain address
   `https://<machine>.<tailnet>.ts.net/` (port 443) is often T3 Code's remote
   access (a proxy to `127.0.0.1:3773`), and pointing it at 3000 cuts the
   user's T3 app off from this machine.
2. **Start the app**, from the Collatio repo root, in the background:

   ```bash
   pnpm dev > /tmp/collatio-dev.log 2>&1 &            # dev, hot reload
   pnpm build && pnpm start -p 3000 > /tmp/collatio-dev.log 2>&1 &   # or a production build
   ```

   Wait for `Ready in` in the log.

3. **Expose it on the tailnet.** If `tailscale serve status` already has an
   entry that proxies to `127.0.0.1:3000` (often `:8444`), use that address
   and skip this step. Otherwise add one on an HTTPS port that the status
   does not list:

   ```bash
   tailscale serve --bg --https=8444 3000
   ```

   Never run `tailscale serve --bg 3000` without `--https`: it takes port
   443, the plain address. The result is
   `https://<machine>.<tailnet>.ts.net:8444/`, with a trusted certificate,
   reachable by devices signed into the tailnet only. `tailscale funnel`
   would publish to the whole internet: never use it unless the user asks
   for exactly that.

4. **Prove it**, then give the user the address (`<addr>` includes the port):

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -L https://<addr>/          # 200 (the login page)
   curl -s -i -N --http1.1 -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
     -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
     -H 'Origin: https://<addr>' https://<addr>/_next/hmr | head -n 1   # 101 Switching Protocols
   ```

   The first page takes a while: Turbopack compiles each route on its first
   visit. `--http1.1` matters: HTTP/2 has no Upgrade, so curl over it gets a
   404 that means nothing. The socket is `/_next/hmr` since Next 16; the old
   `/_next/webpack-hmr` gets an empty reply (a 502 through the tunnel), even
   on localhost. If `/_next/hmr` fails too, find the path with
   `grep -rhoE '/_next/[a-z-]*hmr' node_modules/next/dist/client/dev | sort -u`.

## The WebSocket problem, solved

Next's dev server blocks its own `/_next/*` resources and the hot-reload
socket for any host but localhost: the page loads through the tunnel, but
styles, chunks and `wss://…/_next/hmr` get `403 Unauthorized`, and the log
prints `Blocked cross-origin request to Next.js dev resource`.
`next.config.ts` allows every tailnet host:

```ts
allowedDevOrigins: ["*.*.ts.net"],
```

Two stars on purpose: a `*` matches one DNS label, and a tailnet address is
`<machine>.<tailnet>.ts.net`. The port does not matter. A config change
needs a dev server restart. A production build (`next start`) has no such
check, and Tailscale itself proxies WebSockets fine.

## Stop

```bash
kill $(ps -o ppid= -p $(ss -ltnp | grep ':3000\b' | grep -oE 'pid=[0-9]+' | cut -d= -f2))
```

The kill goes to the port holder's parent, the `next dev` process: killing
`next-server` itself only makes `next dev` spawn a new one on the port.

Leave the serve entry in place: with nothing on port 3000 it does no harm,
and the next server uses it again. If the user wants it gone, remove only
the entry you added (`tailscale serve --https=8444 off`), never
`--https=443`.

## Gotchas

- Sign-in uses the Supabase project in `.env`. A magic link or confirm
  flow that lands on localhost instead of the ts.net address is that
  project's redirect allow-list, not the server.
- Requests in the dev log for `/.well-known/t3/…` or `/api/attachments/…`
  are the user's T3 app. They mean port 443 points at 3000 by mistake:
  point it back at once to the port `ss -ltnp | grep '"t3"'` shows (3773
  so far): `tailscale serve --bg --https=443 3773`.
