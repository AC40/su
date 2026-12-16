// What the editor reads and writes in a project: a message in a JSON
// catalogue under its key, or a text written in the code. Every function takes
// a project ({ root, config }), so a test runs on a folder of its own.
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { flatMessages, keyId, withoutMarks } from "./marks.mjs";

const run = promisify(execFile);
const BIG = { maxBuffer: 256 * 1024 * 1024 };

export const squash = (text) => withoutMarks(text).replace(/\s+/g, " ").trim();

// ---- The project's files ----

const SKIP = /(^|\/)(node_modules|\.git|\.next|dist|build|out|coverage|vendor)\//;

async function walk(root, dir = "") {
  const out = [];
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP.test(`${path}/`)) out.push(...(await walk(root, path)));
    } else out.push(path);
  }
  return out;
}

/** Every file git knows or would add; without git, every file outside the
 *  usual build folders. */
async function listFiles(project) {
  try {
    const { stdout } = await run(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard"],
      { cwd: project.root, ...BIG },
    );
    return stdout.split("\n").filter(Boolean);
  } catch {
    return walk(project.root);
  }
}

const glob = (pattern) =>
  new RegExp(
    `^${pattern
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join("[^/]*")}$`,
  );

const CATALOGUE_DIR = /(^|\/)(messages|locales?|i18n|lang|langs|translations)\//;

/** The JSON catalogues: `config.catalogs` (paths, `*` for a name), or every
 *  JSON file in a folder named like one. */
export async function catalogues(project) {
  const files = await listFiles(project);
  const wanted = project.config.catalogs?.map(glob);
  return files.filter((file) =>
    wanted
      ? wanted.some((re) => re.test(file))
      : file.endsWith(".json") && CATALOGUE_DIR.test(file),
  );
}

const TEXT_FILE =
  /\.(tsx?|jsx?|mjs|cjs|vue|svelte|astro|html?|erb|ejs|hbs|php|py|rb|go|twig|liquid|ya?ml|po|properties|json)$/;
const NOT_SOURCE =
  /(\.(test|spec)\.|(^|\/)(__tests__|e2e|tests?|cypress|playwright)\/|(^|\/)(package(-lock)?|tsconfig[\w.]*)\.json$|-lock\.)/;

async function sourceFiles(project) {
  const [files, skip] = await Promise.all([
    listFiles(project),
    catalogues(project),
  ]);
  const inside = project.config.source;
  const { dir, out } = project.config;
  return files.filter(
    (file) =>
      TEXT_FILE.test(file) &&
      !NOT_SOURCE.test(file) &&
      !skip.includes(file) &&
      !file.startsWith(`${dir}/`) &&
      !file.startsWith(`${out}/`) &&
      (!inside || inside.some((dir) => file.startsWith(`${dir}/`))),
  );
}

async function readCatalogue(project, file) {
  const text = await readFile(join(project.root, file), "utf8");
  return { text, data: JSON.parse(text) };
}

/** The catalogues that hold the same keys in another language: beside the
 *  file (messages/de.json, messages/en.json) or under a sibling folder
 *  (locales/de/common.json, locales/en/common.json). */
const siblings = (file, all) =>
  all.filter(
    (other) =>
      other !== file &&
      (dirname(other) === dirname(file) ||
        (basename(other) === basename(file) &&
          dirname(dirname(other)) === dirname(dirname(file)))),
  );

/** Whether a catalogue's path names a language ("de": de.json, /de/, .de.). */
const speaks = (file, lang) =>
  !!lang && new RegExp(`(^|[/._-])${lang}([/._-]|$)`, "i").test(file);

// ---- Messages ----

/** The names a message takes and its tags, sorted: an edit must keep them,
 *  because the code that renders the message passes exactly these. */
export function messageParts(message) {
  const parts = new Set();
  // Inside `{name, plural, …}` a brace opens a branch's text, not a name.
  const inArgument = [];
  for (let i = 0; i < message.length; i++) {
    const char = message[i];
    if (char === "}") inArgument.pop();
    else if (char === "{") {
      const opensName = !inArgument.at(-1);
      if (opensName) {
        const name = /^\{?\s*([\w.-]+)\s*[,}]/.exec(message.slice(i + 1))?.[1];
        if (name) parts.add(`{${name}}`);
      }
      inArgument.push(opensName);
    }
  }
  for (const [token] of message.matchAll(/%\{[\w.-]+\}|%\d*\$?[sd]|<\w+>/g))
    parts.add(token);
  return [...parts].sort();
}

/** Whether every brace and tag a message opens is closed again. */
export function messageBalanced(message) {
  let depth = 0;
  for (const char of message) {
    if (char === "{") depth++;
    else if (char === "}" && --depth < 0) return false;
  }
  const count = (re) => message.match(re)?.length ?? 0;
  return depth === 0 && count(/<\w+>/g) === count(/<\/\w+>/g);
}

/** A message with names to fill, as a pattern for the text it renders to. */
function rendersTo(message) {
  if (!/\{|%[sd{]/.test(message) || /,\s*(plural|select)/.test(message))
    return null;
  const pattern = squash(message)
    .split(/\{\{?[^{}]*\}?\}|%\{[\w.-]+\}|%[sd]/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("(.+?)");
  return pattern.replace(/\(\.\+\?\)/g, "").length < 4
    ? null
    : new RegExp(`^${pattern}$`);
}

/** Whether a message with names to fill renders to the text, each name
 *  standing for a short value (a date, a name, a number): "{first} und
 *  {second}" fits any sentence with "und", but not by filling in half of it. */
function fills(message, words) {
  const match = rendersTo(message)?.exec(words);
  return !!match && match.slice(1).every((value) => value.length <= 40);
}

/**
 * Where a text on the screen comes from.
 * With a mark: the one message of that key, in the page's language.
 * Without: every message that reads like it, and every place in the code.
 * Each place has an id that `save` takes back.
 */
export async function find(project, query) {
  const places = await findPlaces(project, query);
  const marked = new Set((await readTodo(project)).map(entryId));
  for (const place of places) if (marked.has(place.id)) place.removing = true;
  return places;
}

async function findPlaces(project, { text, id, lang }) {
  const words = squash(text);
  const all = await catalogues(project);
  const places = [];
  const read = new Map();
  for (const file of all)
    try {
      read.set(file, flatMessages((await readCatalogue(project, file)).data));
    } catch {
      // Not JSON after all: the code search below still reads it.
    }
  const also = (file, key) =>
    siblings(file, all)
      .filter((other) => read.get(other)?.has(key))
      .map((other) => ({ file: other, value: read.get(other).get(key) }));

  if (id !== undefined) {
    const hits = [];
    for (const [file, messages] of read)
      for (const [key, value] of messages)
        if (keyId(key) === id) hits.push({ file, key, value });
    const mine =
      hits.find((hit) => speaks(hit.file, lang)) ??
      hits.find((hit) => squash(hit.value) === words) ??
      (hits.length === 1 ? hits[0] : undefined);
    for (const hit of mine ? [mine] : hits)
      places.push({
        id: `m:${hit.file}#${hit.key}`,
        kind: "message",
        ...hit,
        also: mine ? also(hit.file, hit.key) : [],
      });
    return places;
  }

  // A message that reads exactly like the text, else those with names to
  // fill that could render to it: "{a} und {b}" fits any sentence with "und".
  const loose = [];
  for (const [file, messages] of read)
    for (const [key, value] of messages) {
      const place = { id: `m:${file}#${key}`, kind: "message", file, key, value };
      if (squash(value) === words) places.push(place);
      else if (fills(value, words)) loose.push({ ...place, template: true });
    }
  if (!places.length) places.push(...loose);
  // One language shows on the screen: of the same key in several files, the
  // page's own, else all of them.
  const spoken = places.filter((place) => speaks(place.file, lang));
  const messages = spoken.length ? spoken : places;
  for (const place of messages) place.also = also(place.file, place.key);

  const code = [];
  if (/\p{L}{2}/u.test(words)) {
    const pattern = literalPattern(words);
    for (const file of await sourceFiles(project)) {
      const source = await readFile(join(project.root, file), "utf8").catch(
        () => "",
      );
      for (const match of source.matchAll(pattern)) {
        const line = lineAt(source, match.index);
        code.push({
          id: `s:${file}:${line}`,
          kind: "code",
          file,
          line,
          value: words,
          preview: (source.split("\n")[line - 1] ?? "").trim().slice(0, 140),
        });
      }
    }
  }
  return [...messages, ...code];
}

/** The messages behind the marks a page shows, in its language: id to text. */
export async function lookup(project, { ids, lang }) {
  const wanted = new Set(ids);
  const all = await catalogues(project);
  const spoken = all.filter((file) => speaks(file, lang));
  const out = {};
  for (const file of spoken.length ? spoken : all) {
    let messages;
    try {
      messages = flatMessages((await readCatalogue(project, file)).data);
    } catch {
      continue;
    }
    for (const [key, value] of messages) {
      const id = keyId(key);
      if (wanted.has(id)) out[id] ??= value;
    }
  }
  return out;
}

function setAt(data, key, value) {
  const path = key.split(".");
  let holder = data;
  for (const name of path.slice(0, -1)) holder = holder?.[name];
  if (!holder || typeof holder[path.at(-1)] !== "string") return false;
  holder[path.at(-1)] = value;
  return true;
}

/** The catalogue with one value changed and every other byte as it was. */
function rewritten(text, data, key, was, value) {
  for (const indent of [2, 4, "\t"]) {
    const end = text.endsWith("\n") ? "\n" : "";
    if (JSON.stringify(data, null, indent) + end !== text) continue;
    setAt(data, key, value);
    return JSON.stringify(data, null, indent) + end;
  }
  // A file formatted by hand: change the one string where it stands. Which
  // one, when several keys hold the same text: count them in file order.
  let nth = 0;
  for (const [other, held] of flatMessages(data)) {
    if (other === key) break;
    if (held === was) nth++;
  }
  const literal = JSON.stringify(was);
  let from = -1;
  const isValue = (at) => /:\s*$/.test(text.slice(0, at));
  for (let seen = -1; seen < nth; ) {
    from = text.indexOf(literal, from + 1);
    if (from < 0) return null;
    if (isValue(from)) seen++;
  }
  return text.slice(0, from) + JSON.stringify(value) + text.slice(from + literal.length);
}

async function saveMessage(project, file, key, value, seen) {
  if (!(await catalogues(project)).includes(file))
    return `${file} ist keine Sprachdatei.`;
  const { text, data } = await readCatalogue(project, file);
  const current = flatMessages(data).get(key);
  if (current === undefined) return `Den Schlüssel ${key} gibt es nicht mehr.`;
  if (seen !== undefined && current !== seen)
    return "Der Text wurde inzwischen an anderer Stelle geändert. Bitte neu laden.";
  const needed = messageParts(current);
  if (needed.join() !== messageParts(value).join())
    return needed.length
      ? `Diese Teile müssen bleiben, wie sie sind: ${needed.join(" ")}`
      : "Dieser Text hat keine Platzhalter oder Tags; neue kennt der Code nicht.";
  if (messageBalanced(current) && !messageBalanced(value))
    return "Eine Klammer oder ein Tag ist nicht geschlossen.";
  const next = rewritten(text, data, key, current, value);
  if (next === null) return `${file} ließ sich nicht sicher ändern.`;
  await writeFile(join(project.root, file), next);
  return null;
}

// ---- A text written in the code ----

/** Characters that would end the string or the markup a new wording goes
 *  into. Typographic quotes („ “ ’) pass. */
const UNSAFE = /[{}<>\\"'`\n]/;

/** A text as the whole of a markup text or of a string literal, with any
 *  white space between its words: a formatter wraps a long text over lines. */
function literalPattern(text) {
  const words = text
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
  return new RegExp(
    [
      `(?<=[>}]\\s*)${words}(?=\\s*[<{])`,
      ...['"', "'", "`"].map((quote) => `(?<=${quote})${words}(?=${quote})`),
      // YAML and properties: the whole value after the key.
      `(?<=^[ \\t]*[\\w.-]+[:=][ \\t]*)${words}(?=[ \\t]*$)`,
    ].join("|"),
    "gm",
  );
}

const lineAt = (source, index) => source.slice(0, index).split("\n").length;

async function saveCode(project, file, lines, was, value) {
  if (!(await sourceFiles(project)).includes(file))
    return `${file} gehört nicht zum Code des Projekts.`;
  const source = await readFile(join(project.root, file), "utf8");
  let next = source;
  // From the end, so an earlier match keeps its place.
  for (const match of [...source.matchAll(literalPattern(was))].reverse())
    if (lines.has(lineAt(source, match.index)))
      next =
        next.slice(0, match.index) +
        value +
        next.slice(match.index + match[0].length);
  if (next === source)
    return "Der Text steht dort nicht mehr. Bitte die Seite neu laden.";
  await writeFile(join(project.root, file), next);
  return null;
}

/**
 * Writes a new wording to the chosen places (ids from `find`; `seen` is the
 * message each showed then). Stops at the first place that refuses.
 */
export async function save(project, { was, value: typed, places }) {
  const value = withoutMarks(typed).trim();
  if (!value) return { ok: false, error: "Ein leerer Text geht nicht." };
  const code = new Map();
  for (const place of places) {
    if (place.id.startsWith("m:")) {
      const cut = place.id.indexOf("#");
      const error = await saveMessage(
        project,
        place.id.slice(2, cut),
        place.id.slice(cut + 1),
        value,
        place.seen,
      );
      if (error) return { ok: false, error };
    } else {
      const cut = place.id.lastIndexOf(":");
      const file = place.id.slice(2, cut);
      code.set(file, (code.get(file) ?? new Set()).add(Number(place.id.slice(cut + 1))));
    }
  }
  if (code.size) {
    const flat = value.replace(/\s+/g, " ");
    if (UNSAFE.test(flat))
      return {
        ok: false,
        error:
          "Im Code gehen diese Zeichen nicht: { } < > \\ \" ' `. Typografische Anführungszeichen („ “ ’) gehen.",
      };
    for (const [file, lines] of code) {
      const error = await saveCode(project, file, lines, squash(was), flat);
      if (error) return { ok: false, error };
    }
    const [command, ...args] = project.config.format ?? [];
    if (command)
      await run(command, [...args, ...code.keys()], { cwd: project.root }).catch(
        () => {},
      );
  }
  await logEdit(project, { was: squash(was), value });
  // A new wording is a text that stays.
  await remove(project, { places, on: false });
  return { ok: true };
}

// ---- What the user wants an agent to do ----

const todoFile = (project) => join(project.root, project.config.dir, "todo.json");

/** A text to remove everywhere names its place (`file` and `key` or `line`);
 *  a wish for one place only names the captured state it was made on. */
const entryId = (entry) =>
  entry.here
    ? `h:${entry.here.deck}/${entry.here.file}#${entry.key ?? entry.text}`
    : entry.key !== undefined
      ? `m:${entry.file}#${entry.key}`
      : `s:${entry.file}:${entry.line}`;

/** What the user asked for that the editor does not write itself: a text to
 *  remove, or a text to change or remove at one place only. The list lives
 *  beside the decks, in git; the app stays whole until an agent changes the
 *  code and deletes the entry. */
export async function readTodo(project) {
  try {
    return JSON.parse(await readFile(todoFile(project), "utf8"));
  } catch {
    return [];
  }
}

async function writeTodo(project, list) {
  if (!list.length) return rm(todoFile(project), { force: true });
  await mkdir(dirname(todoFile(project)), { recursive: true });
  await writeFile(todoFile(project), `${JSON.stringify(list, null, 2)}\n`);
}

/** Marks the chosen places (ids from `find`) as to remove everywhere, or with
 *  `on: false` takes the mark off. `text` is what the screen showed. */
export async function remove(project, { text = "", places, on = true }) {
  const ids = new Set(places.map((place) => place.id));
  const before = await readTodo(project);
  const list = before.filter((entry) => !ids.has(entryId(entry)));
  if (on) {
    const [messages, sources] = [await catalogues(project), await sourceFiles(project)];
    for (const id of ids) {
      const message = /^m:(.+?)#(.+)$/.exec(id);
      const code = /^s:(.+):(\d+)$/.exec(id);
      if (message && messages.includes(message[1]))
        list.push({ file: message[1], key: message[2], text: squash(text) });
      else if (code && sources.includes(code[1]))
        list.push({ file: code[1], line: Number(code[2]), text: squash(text) });
      else return { ok: false, error: "Diese Stelle gibt es nicht mehr. Bitte neu laden." };
    }
  } else if (list.length === before.length) return { ok: true };
  await writeTodo(project, list);
  return { ok: true };
}

const short = (value, max) => typeof value === "string" && value.trim() && value.length <= max;

/**
 * A wish for one place: the text stays everywhere else, and at the place the
 * user clicked (`here`: the deck, the state's file and title, the page) it
 * reads `value`, or with no value it goes. `sources` are where the text may
 * come from, for the agent. `on: false` takes the wish back.
 */
export async function here(project, { text, value, key, sources = [], here: where, on = true }) {
  if (
    !short(text, 2000) ||
    !(value === undefined || short(value, 5000)) ||
    !(key === undefined || short(key, 300)) ||
    !Array.isArray(sources) ||
    sources.length > 50 ||
    !sources.every((source) => short(source, 400)) ||
    !DECK_NAME.test(where?.deck ?? "") ||
    !STATE_FILE.test(where?.file ?? "") ||
    !short(where?.state, 300) ||
    !(where?.url === undefined || short(where.url, 2000))
  )
    return { ok: false, error: "Diese Angabe passt nicht." };
  const entry = {
    text: squash(text),
    ...(value === undefined ? {} : { value: withoutMarks(value).trim() }),
    ...(key === undefined ? {} : { key }),
    sources,
    here: { deck: where.deck, state: where.state, file: where.file, url: where.url },
  };
  const list = (await readTodo(project)).filter((other) => entryId(other) !== entryId(entry));
  if (on) list.push(entry);
  await writeTodo(project, list);
  return { ok: true };
}

/** Takes one entry off the list, as the list gave it. */
export async function drop(project, { entry }) {
  const id = entryId(entry ?? {});
  const before = await readTodo(project);
  await writeTodo(project, before.filter((other) => entryId(other) !== id));
  return { ok: true };
}

// ---- What changed ----

async function committed(project, file, ref) {
  try {
    const { stdout } = await run("git", ["show", `${ref}:${file}`], {
      cwd: project.root,
      ...BIG,
    });
    return flatMessages(JSON.parse(stdout));
  } catch {
    return new Map();
  }
}

/** The messages that differ from a commit, each with the same key in the
 *  other languages and whether that one changed too: what is left to
 *  translate after a round of edits. */
export async function changed(project, ref = "HEAD") {
  const all = await catalogues(project);
  const now = new Map();
  const then = new Map();
  for (const file of all) {
    try {
      now.set(file, flatMessages((await readCatalogue(project, file)).data));
    } catch {
      continue;
    }
    then.set(file, await committed(project, file, ref));
  }
  const out = [];
  for (const [file, messages] of now)
    for (const [key, value] of messages) {
      const before = then.get(file).get(key) ?? null;
      if (before === value || (before === null && !then.get(file).size)) continue;
      out.push({
        file,
        key,
        before,
        value,
        also: siblings(file, all)
          .filter((other) => now.get(other)?.has(key))
          .map((other) => ({
            file: other,
            value: now.get(other).get(key),
            changed: now.get(other).get(key) !== then.get(other).get(key),
          })),
      });
    }
  return out;
}

// ---- Captured states ----

const editsFile = (project) => join(project.root, project.config.out, "edits.json");

/** The edits made so far: a captured state shows a text as it was captured,
 *  and a text without a mark has no key to read the new wording by. */
export async function readEdits(project) {
  try {
    return JSON.parse(await readFile(editsFile(project), "utf8"));
  } catch {
    return [];
  }
}

async function logEdit(project, edit) {
  const edits = await readEdits(project);
  edits.push({ ...edit, at: new Date().toISOString() });
  await mkdir(dirname(editsFile(project)), { recursive: true });
  await writeFile(editsFile(project), `${JSON.stringify(edits, null, 2)}\n`);
}

export const DECK_NAME = /^[a-z0-9][a-z0-9-]*$/;
export const STATE_FILE = /^\d{2}-[a-z0-9-]+\.html$/;
export const ASSET_FILE = /^[a-f0-9]{16}\.[a-z0-9]{1,5}$/;

export async function listDecks(project) {
  const dir = join(project.root, project.config.out);
  const names = await readdir(dir).catch(() => []);
  const decks = [];
  for (const name of names.filter((entry) => DECK_NAME.test(entry)).sort())
    try {
      decks.push(JSON.parse(await readFile(join(dir, name, "deck.json"), "utf8")));
    } catch {
      // A folder without its deck.json is a capture that did not finish.
    }
  return decks;
}
