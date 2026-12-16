// node --test scripts/test
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, test } from "node:test";
import { existsSync } from "node:fs";
import { changed, drop, find, here, lookup, readEdits, readTodo, remove, save } from "../lib/files.mjs";
import { idOfMark, keyId, markMessages, markOf, withoutMarks } from "../lib/marks.mjs";

const DE = {
  Auth: { signIn: "Anmelden", again: "Anmelden", hello: "Hallo {name}, willkommen", count: "{n, plural, one {# Konto} other {# Konten}}" },
};
const EN = { Auth: { signIn: "Sign in", again: "Sign in", hello: "Hello {name}", count: "{n} accounts" } };
const PAGE = `export function Page({ name }) {
  return (
    <main title="Start">
      <h1>Start</h1>
      <p>
        Ein langer Satz, den Prettier
        über zwei Zeilen bricht, für {name}
      </p>
    </main>
  );
}
`;
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
let project;
const text = (file) => readFileSync(join(project.root, file), "utf8");

beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "copydeck-"));
  project = { root, config: { dir: "copy-decks", out: "copy-decks/out" } };
  mkdirSync(join(root, "messages"));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "messages/de.json"), json(DE));
  writeFileSync(join(root, "messages/en.json"), json(EN));
  writeFileSync(join(root, "src/Page.jsx"), PAGE);
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "start", "--no-verify");
});

test("a mark reads back as its key's id and leaves the text as it was", () => {
  const mark = markOf("Auth.signIn");
  assert.equal(idOfMark(mark), keyId("Auth.signIn"));
  assert.equal(withoutMarks(`Anmelden${mark}`), "Anmelden");
  assert.equal(markMessages(DE).Auth.signIn, `Anmelden${mark}`);
});

test("a marked text is the one message of its key, in the page's language", async () => {
  const places = await find(project, { text: "Anmelden", id: keyId("Auth.again"), lang: "de" });
  assert.deepEqual(places, [
    {
      id: "m:messages/de.json#Auth.again",
      kind: "message",
      file: "messages/de.json",
      key: "Auth.again",
      value: "Anmelden",
      also: [{ file: "messages/en.json", value: "Sign in" }],
    },
  ]);
  assert.deepEqual(await lookup(project, { ids: [keyId("Auth.again")], lang: "en" }), {
    [keyId("Auth.again")]: "Sign in",
  });
});

test("a text without a mark is every message that reads like it, and the code", async () => {
  const start = await find(project, { text: "Start", lang: "de" });
  assert.deepEqual(start.map((place) => place.id), ["s:src/Page.jsx:3", "s:src/Page.jsx:4"]);
  const signIn = await find(project, { text: " Anmelden ", lang: "de" });
  assert.deepEqual(signIn.map((place) => place.id), [
    "m:messages/de.json#Auth.signIn",
    "m:messages/de.json#Auth.again",
  ]);
  const hello = await find(project, { text: "Hallo Ada, willkommen", lang: "de" });
  assert.deepEqual(hello.map((place) => [place.id, place.value]), [
    ["m:messages/de.json#Auth.hello", "Hallo {name}, willkommen"],
  ]);
  const wrapped = await find(project, {
    text: "Ein langer Satz, den Prettier über zwei Zeilen bricht, für",
  });
  assert.deepEqual(wrapped.map((place) => place.id), ["s:src/Page.jsx:6"]);
  assert.deepEqual(await find(project, { text: "langer Satz" }), []);
});

test("a message is saved under its key, the file keeps its shape, and it reads as changed", async () => {
  const outcome = await save(project, {
    was: "Anmelden",
    value: " Einloggen ",
    places: [{ id: "m:messages/de.json#Auth.again", seen: "Anmelden" }],
  });
  assert.deepEqual(outcome, { ok: true });
  assert.equal(text("messages/de.json"), json({ Auth: { ...DE.Auth, again: "Einloggen" } }));
  assert.deepEqual(await changed(project), [
    {
      file: "messages/de.json",
      key: "Auth.again",
      before: "Anmelden",
      value: "Einloggen",
      also: [{ file: "messages/en.json", value: "Sign in", changed: false }],
    },
  ]);
  assert.equal((await readEdits(project))[0].value, "Einloggen");
});

test("a catalogue formatted by hand changes in the one string only", async () => {
  const byHand = `{ "Auth": { "signIn": "Anmelden",   "again": "Anmelden" } }`;
  writeFileSync(join(project.root, "messages/de.json"), byHand);
  await save(project, { was: "Anmelden", value: "Weiter", places: [{ id: "m:messages/de.json#Auth.again" }] });
  assert.equal(text("messages/de.json"), byHand.replace(`"again": "Anmelden"`, `"again": "Weiter"`));
});

test("a save is refused when the file moved on, a name is lost or a brace is open", async () => {
  const at = (value, seen) =>
    save(project, { was: "", value, places: [{ id: "m:messages/de.json#Auth.count", seen }] });
  assert.equal((await at("x {n}", "stale")).ok, false);
  assert.equal((await at("Konten", DE.Auth.count)).ok, false);
  assert.equal((await at("{n, plural, one {# Konto other {# Konten}}", DE.Auth.count)).ok, false);
  assert.equal(text("messages/de.json"), json(DE));
});

test("a text in the code is replaced at the chosen place only, and never with a character that ends its string", async () => {
  assert.deepEqual(
    await save(project, { was: "Start", value: "Übersicht", places: [{ id: "s:src/Page.jsx:4" }] }),
    { ok: true },
  );
  assert.equal(text("src/Page.jsx"), PAGE.replace("<h1>Start</h1>", "<h1>Übersicht</h1>"));
  const refused = await save(project, { was: "Start", value: 'Der "Start"', places: [{ id: "s:src/Page.jsx:3" }] });
  assert.equal(refused.ok, false);
});

test("a text marked to remove is listed and stays in its file until a new wording keeps it", async () => {
  const [, again] = await find(project, { text: "Anmelden", lang: "de" });
  const [title] = await find(project, { text: "Start", lang: "de" });
  const before = text("messages/de.json");
  assert.deepEqual(await remove(project, { text: "Anmelden", places: [again, title] }), { ok: true });
  assert.equal(text("messages/de.json"), before);
  assert.deepEqual(await readTodo(project), [
    { file: "messages/de.json", key: "Auth.again", text: "Anmelden" },
    { file: title.file, line: title.line, text: "Anmelden" },
  ]);
  const found = await find(project, { text: "Anmelden", lang: "de" });
  assert.deepEqual(found.map((place) => !!place.removing), [false, true]);

  assert.equal((await remove(project, { places: [{ id: "s:package.json:1" }] })).ok, false);
  await save(project, { was: "Anmelden", value: "Einloggen", places: [{ id: again.id, seen: "Anmelden" }] });
  await remove(project, { places: [title], on: false });
  assert.deepEqual(await readTodo(project), []);
  assert.equal(existsSync(join(project.root, "copy-decks/todo.json")), false);
});

test("a message that reads exactly like the text goes before one that only could render to it", async () => {
  writeFileSync(
    join(project.root, "messages/de.json"),
    json({ A: { both: "{first} und {second}", body: "Ich lese und schreibe" } }),
  );
  const places = await find(project, { text: "Ich lese und schreibe", lang: "de" });
  assert.deepEqual(places.map((place) => place.key), ["A.body"]);
});

test("a wish for one place is listed beside the others, replaced by the next one there, and taken back", async () => {
  const where = { deck: "konto", state: "Profil", file: "01-profil.html", url: "http://localhost:3000/konto" };
  const before = text("messages/de.json");
  assert.deepEqual(await here(project, { text: "Anmelden", key: "Auth.signIn", here: where }), { ok: true });
  assert.deepEqual(await here(project, { text: "Anmelden", key: "Auth.signIn", value: "Los", here: where }), { ok: true });
  await here(project, { text: "Start", sources: ["src/Page.jsx:4"], here: { ...where, file: "02-start.html" } });
  assert.equal(text("messages/de.json"), before);
  const list = await readTodo(project);
  assert.deepEqual(list.map((entry) => [entry.text, entry.value, entry.here.file]), [
    ["Anmelden", "Los", "01-profil.html"],
    ["Start", undefined, "02-start.html"],
  ]);
  assert.equal((await here(project, { text: "x", here: { ...where, file: "../x" } })).ok, false);
  await drop(project, { entry: list[0] });
  assert.deepEqual((await readTodo(project)).map((entry) => entry.text), ["Start"]);
});

test("a sentence that only fits a message with names to fill is offered as a template", async () => {
  const places = await find(project, { text: "Hallo Eva, willkommen", lang: "de" });
  assert.deepEqual(places.map((place) => [place.key, place.template]), [["Auth.hello", true]]);
});

test("a template whose names would have to stand for half a sentence is no match", async () => {
  writeFileSync(
    join(project.root, "messages/de.json"),
    json({ A: { both: "{first} und {second}", asOf: "Stand: {date}" } }),
  );
  const long = "Das Produkt wird recherchiert, danach wird die Position neu gelesen und bewertet. Das Dossier wird ersetzt.";
  assert.deepEqual(await find(project, { text: long, lang: "de" }), []);
  const asOf = await find(project, { text: "Stand: 16.12.2026, 16:11", lang: "de" });
  assert.deepEqual(asOf.map((place) => place.key), ["A.asOf"]);
});
