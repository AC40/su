#!/usr/bin/env node
// Copy decks: a part of an app captured state by state, every text editable
// where it stands. Run from the project's root.
//
//   copydeck.mjs capture <deck> [--url <app>] [--missing]   run <dir>/<deck>.deck.mjs, write its states
//   copydeck.mjs serve [--port <n>]                          the viewer, where the user reads and edits
//   copydeck.mjs changed [ref]                               messages that differ from a commit (HEAD), and what is left to do in the code
//
//   --dir <folder>   where the decks are (default copy-decks); its config.mjs is optional
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, watch } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ASSET_FILE,
  catalogues,
  changed,
  DECK_NAME,
  find,
  listDecks,
  lookup,
  readEdits,
  drop,
  here,
  readTodo,
  remove,
  save,
  squash,
  STATE_FILE,
} from "./lib/files.mjs";
import { copyMark, flatMessages, idOfMark, keyId } from "./lib/marks.mjs";
import { snapshot } from "./lib/snapshot.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

function fail(message) {
  console.error(message);
  process.exit(1);
}

const argv = process.argv.slice(2);
const flag = (name) => {
  const at = argv.indexOf(`--${name}`);
  return at < 0 ? undefined : argv[at + 1];
};
const VALUED = ["url", "dir", "port"];
const positional = argv.filter(
  (arg, index) =>
    !arg.startsWith("--") &&
    !(VALUED.includes(argv[index - 1]?.slice(2)) && argv[index - 1].startsWith("--")),
);

async function loadProject() {
  const root = process.cwd();
  const dir = flag("dir") ?? "copy-decks";
  const file = resolve(root, dir, "config.mjs");
  const own = existsSync(file)
    ? (await import(pathToFileURL(file).href)).default
    : {};
  return { root, config: { ...own, dir, out: `${dir}/out` } };
}

/** The states are a build product: the folder keeps itself out of git. */
async function outDir(project, ...parts) {
  const out = resolve(project.root, project.config.out);
  await mkdir(out, { recursive: true });
  if (!existsSync(join(out, ".gitignore")))
    await writeFile(join(out, ".gitignore"), "*\n");
  return join(out, ...parts);
}

function playwright(root) {
  const require = createRequire(join(root, "package.json"));
  for (const name of ["@playwright/test", "playwright", "playwright-core"])
    try {
      return require(name);
    } catch {
      // the next name
    }
  fail(
    "Playwright is not installed in this project. Add it (for example `npm i -D playwright && npx playwright install chromium`) and run again.",
  );
}

const EXTENSION = {
  "font/woff2": "woff2",
  "font/woff": "woff",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/svg+xml": "svg",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
  "image/x-icon": "ico",
};

/** Copies the files a state shows beside it and points the state at them. A
 *  file that cannot be fetched keeps its address on the app. */
async function localise(html, assets, context, dir) {
  await mkdir(dir, { recursive: true });
  const local = await Promise.all(
    assets.map(async (url) => {
      try {
        const response = await context.request.get(url, { timeout: 20_000 });
        if (!response.ok()) return url;
        const body = await response.body();
        if (body.length > 8 * 1024 * 1024) return url;
        const type = (response.headers()["content-type"] ?? "").split(";")[0];
        const extension =
          EXTENSION[type] ??
          (extname(new URL(url).pathname).slice(1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) ||
            "bin");
        const name = `${createHash("sha1").update(url).digest("hex").slice(0, 16)}.${extension}`;
        await writeFile(join(dir, name), body);
        return `assets/${name}`;
      } catch {
        return url;
      }
    }),
  );
  return html.replace(/copydeck-asset:\/\/(\d+)\//g, (_all, n) => local[Number(n)]);
}

const slugOf = (title) =>
  title
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "state";

/** How much of each catalogue the deck shows: a deck is whole when every
 *  message of its part of the app stands in some state. By mark when the app
 *  sets marks; otherwise by the message's words, which a name to fill hides. */
async function coverage(project, htmls, listMissing) {
  const seen = new Set();
  for (const html of htmls)
    for (const [mark] of html.matchAll(copyMark())) seen.add(idOfMark(mark));
  const words = new Set();
  if (!seen.size)
    for (const html of htmls)
      for (const part of html
        .replace(/<(style|head)[\s\S]*?<\/\1>/g, "")
        .split(/<[^>]+>/))
        if (squash(part)) words.add(squash(part));
  console.log(
    seen.size
      ? "  Messages shown, by their marks:"
      : "  No marks in these states (see marks.md). Messages shown, by their words (about):",
  );
  // One language is on the screen: its catalogue, or the first of each set
  // that holds the same keys.
  const lang = /<html[^>]*\slang="([a-z]{2})/i.exec(htmls[0] ?? "")?.[1];
  const all = await catalogues(project);
  const spoken = all.filter((file) =>
    new RegExp(`(^|[/._-])${lang}([/._-]|$)`, "i").test(file),
  );
  const told = new Set();
  for (const file of spoken.length ? spoken : all) {
    let messages;
    try {
      messages = flatMessages(JSON.parse(await readFile(join(project.root, file), "utf8")));
    } catch {
      continue;
    }
    const keys = [...messages.keys()].join("\n");
    if (told.has(keys)) continue;
    told.add(keys);
    const spaces = new Map();
    for (const [key, value] of messages) {
      const name = key.split(".")[0];
      const space = spaces.get(name) ?? { shown: 0, missing: [] };
      if (seen.size ? seen.has(keyId(key)) : words.has(squash(value))) space.shown++;
      else space.missing.push(key);
      spaces.set(name, space);
    }
    for (const [name, { shown, missing }] of spaces) {
      if (!shown) continue;
      console.log(`  ${file} ${name}: ${shown} of ${shown + missing.length}`);
      if (listMissing) for (const key of missing) console.log(`    - ${key}`);
    }
  }
}

async function capture(project, name) {
  const { root, config } = project;
  const url = flag("url") ?? config.url;
  if (!name || !url)
    fail("copydeck.mjs capture <deck> --url http://localhost:<port>   (or `url` in the config)");
  if (!DECK_NAME.test(name)) fail(`A deck's name is lower case, digits and dashes: ${name}`);
  const file = [".deck.mjs", ".deck.js"]
    .map((end) => resolve(root, config.dir, name + end))
    .find(existsSync);
  if (!file) fail(`No deck at ${config.dir}/${name}.deck.mjs`);
  const deck = (await import(pathToFileURL(file).href)).default;
  const out = await outDir(project, name);
  const auth = await outDir(project, ".auth.json");
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });

  const signedIn = (deck.signedIn ?? true) && !!config.signIn;
  const viewport = { width: 1440, height: 900, ...config.viewport, ...deck.viewport };
  const browser = await playwright(root).chromium.launch();
  try {
    const context = await browser.newContext({
      baseURL: url,
      viewport,
      storageState: signedIn && existsSync(auth) ? auth : undefined,
    });
    const cookie = (key, value) => context.addCookies([{ name: key, value, url }]);
    for (const [key, value] of Object.entries({ ...config.cookies, ...deck.cookies }))
      await cookie(key, value);
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(120_000);
    page.setDefaultTimeout(60_000);
    if (signedIn) {
      await config.signIn({ page, context, baseURL: url });
      await context.storageState({ path: auth });
    }

    const result = { name, title: deck.title ?? name, capturedAt: new Date().toISOString(), states: [] };
    const htmls = [];
    await deck.run({
      page,
      context,
      cookie,
      baseURL: url,
      state: async (title) => {
        await page.waitForLoadState("networkidle").catch(() => {});
        await page.evaluate(() => document.fonts.ready.then(() => null));
        await page.waitForTimeout(300);
        const taken = await page.evaluate(snapshot);
        const html = await localise(taken.html, taken.assets, context, join(out, "assets"));
        htmls.push(html);
        const stateFile = `${String(result.states.length + 1).padStart(2, "0")}-${slugOf(title)}.html`;
        await writeFile(join(out, stateFile), html);
        result.states.push({ file: stateFile, title, url: page.url(), ...viewport });
        console.log(`  ${stateFile}`);
      },
    });
    await writeFile(join(out, "deck.json"), `${JSON.stringify(result, null, 2)}\n`);
    await coverage(project, htmls, argv.includes("--missing"));
    console.log(`${result.states.length} states. Show them with: copydeck.mjs serve   (then /?deck=${name})`);
  } finally {
    await browser.close();
  }
}

// ---- The viewer's server ----

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
};

async function serve(project) {
  const out = resolve(project.root, project.config.out);
  const send = (response, status, body, headers = {}) => {
    response.writeHead(status, { "cache-control": "no-store", ...headers });
    response.end(body);
  };
  const sendFile = async (response, path, headers) => {
    try {
      send(response, 200, await readFile(path), {
        "content-type": TYPES[extname(path)] ?? "application/octet-stream",
        ...headers,
      });
    } catch {
      send(response, 404, "");
    }
  };
  const json = (response, value) =>
    send(response, 200, JSON.stringify(value), { "content-type": TYPES[".json"] });

  const server = createServer(async (request, response) => {
    try {
      const { pathname } = new URL(request.url, "http://localhost");
      if (request.method === "POST" && pathname === "/api/text") {
        // The route writes source files: it answers this page only. A browser
        // names the site a request comes from; a script has no such header.
        const site = request.headers["sec-fetch-site"];
        if (site && site !== "same-origin") return send(response, 403, "");
        if (!/^application\/json/.test(request.headers["content-type"] ?? ""))
          return send(response, 415, "");
        let raw = "";
        for await (const chunk of request) {
          raw += chunk;
          if (raw.length > 1_000_000) return send(response, 413, "");
        }
        const body = JSON.parse(raw);
        if (body.op === "find") return json(response, { places: await find(project, body) });
        if (body.op === "lookup")
          return json(response, {
            texts: await lookup(project, body),
            edits: await readEdits(project),
            todo: await readTodo(project),
          });
        if (body.op === "save") return json(response, await save(project, body));
        if (body.op === "remove") return json(response, await remove(project, body));
        if (body.op === "here") return json(response, await here(project, body));
        if (body.op === "drop") return json(response, await drop(project, body));
        return send(response, 400, "");
      }
      if (request.method !== "GET") return send(response, 405, "");
      if (pathname === "/") return sendFile(response, join(HERE, "web/index.html"));
      if (/^\/web\/[\w.-]+$/.test(pathname)) return sendFile(response, join(HERE, pathname));
      if (pathname === "/lib/marks.mjs") return sendFile(response, join(HERE, pathname));
      if (pathname === "/api/decks")
        return json(response, {
          project: basename(project.root),
          decks: await listDecks(project),
          changed: await changed(project),
          edits: await readEdits(project),
          todo: await readTodo(project),
        });
      const snap = /^\/snap\/([^/]+)\/(?:(assets)\/)?([^/]+)$/.exec(pathname);
      if (snap && DECK_NAME.test(snap[1])) {
        if (snap[2] && ASSET_FILE.test(snap[3]))
          return sendFile(response, join(out, snap[1], "assets", snap[3]), {
            "cache-control": "max-age=3600",
          });
        if (!snap[2] && STATE_FILE.test(snap[3]))
          return sendFile(response, join(out, snap[1], snap[3]), {
            "content-security-policy": "script-src 'none'",
          });
      }
      send(response, 404, "");
    } catch (error) {
      send(response, 500, String(error?.message ?? error));
    }
  });
  const port = Number(flag("port") ?? project.config.port ?? 4770);
  server.on("error", (error) =>
    fail(error.code === "EADDRINUSE" ? `Port ${port} is taken: --port <n>` : String(error)),
  );
  // This machine only: the route writes files.
  server.listen(port, "127.0.0.1", () =>
    console.log(`Copy decks of ${basename(project.root)}: http://localhost:${port}/`),
  );
}

async function printChanged(project, ref = "HEAD") {
  const messages = await changed(project, ref);
  const todo = await readTodo(project);
  if (!messages.length) console.log(`No message differs from ${ref}.`);
  for (const message of messages) {
    console.log(`${message.file}  ${message.key}`);
    console.log(`  was: ${message.before ?? "(new)"}`);
    console.log(`  now: ${message.value}`);
    for (const other of message.also)
      console.log(`  ${other.file}: ${other.value}${other.changed ? "" : "   <- not changed yet"}`);
  }
  if (!todo.length) return;
  console.log(`\nTo do in the code (${project.config.dir}/todo.json):`);
  for (const entry of todo) {
    if (!entry.here) {
      console.log(`remove everywhere: ${entry.key === undefined ? `${entry.file}:${entry.line}` : `${entry.file}  ${entry.key}`}`);
      console.log(`  ${entry.text}`);
      continue;
    }
    const at = `${entry.here.deck} / ${entry.here.state}${entry.here.url ? ` (${entry.here.url})` : ""}`;
    console.log(`${entry.value === undefined ? "remove" : "change"} only at ${at}`);
    console.log(`  ${entry.value === undefined ? "" : "was: "}${entry.text}`);
    if (entry.value !== undefined) console.log(`  now: ${entry.value}`);
    if (entry.sources.length) console.log(`  from: ${entry.sources.join(", ")}`);
  }
}

/**
 * `serve` runs the server in a child and starts a new one when the skill's own
 * code changes (an update, a sync from another machine): a server left on old
 * code answers the new editor with 400s. The page itself is read per request.
 */
function supervise() {
  let child = null;
  let restarting = false;
  const start = () => {
    child = spawn(process.execPath, process.argv.slice(1), {
      stdio: "inherit",
      env: { ...process.env, COPYDECK_WORKER: "1" },
    });
    child.on("exit", (code, signal) => {
      if (restarting) {
        restarting = false;
        return start();
      }
      process.exit(code ?? (signal ? 1 : 0));
    });
  };
  let timer;
  watch(HERE, { recursive: true }, (_event, file) => {
    if (!/\.mjs$/.test(file ?? "") || file.startsWith("web/")) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      console.log(`copydeck changed (${file}): restarting the server`);
      restarting = true;
      child?.kill();
    }, 300);
  });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, () => {
      restarting = false;
      child?.kill(signal);
    });
  start();
}

const project = await loadProject();
const [command, first] = positional;
if (command === "capture") await capture(project, first);
else if (command === "serve" && !process.env.COPYDECK_WORKER) supervise();
else if (command === "serve") await serve(project);
else if (command === "changed") await printChanged(project, first);
else
  fail(
    "copydeck.mjs capture <deck> [--url <app>] [--missing]\ncopydeck.mjs serve [--port <n>]\ncopydeck.mjs changed [ref]",
  );
