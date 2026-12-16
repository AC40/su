// The viewer: the decks at the left, a deck's states side by side, one state
// large with every text editable (editor.js).
import { ask, attachCopyEditor, refreshTexts } from "/web/editor.js";

const main = document.getElementById("main");
let data = { project: "", decks: [], changed: [], edits: [], todo: [] };
const query = new URLSearchParams(location.search);
let deckName = query.get("deck");
let at = query.has("state") ? Number(query.get("state")) - 1 : null;
/** The frames on screen, to bring up to the files after a save. */
let frames = [];
let detach = () => {};

const h = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
};

/** What a captured page's markup could not hold: its open dialogs and
 *  popovers and where it was scrolled to (lib/snapshot.mjs). */
function restoreState(doc) {
  for (const dialog of doc.querySelectorAll("dialog[data-copy-modal]")) {
    dialog.removeAttribute("data-copy-modal");
    dialog.removeAttribute("open");
    dialog.showModal();
  }
  for (const popover of doc.querySelectorAll("[data-copy-popover]")) {
    popover.removeAttribute("data-copy-popover");
    popover.showPopover();
  }
  for (const element of doc.querySelectorAll("[data-copy-scroll]")) {
    const [left, top] = (element.dataset.copyScroll ?? "").split(",").map(Number);
    element.scrollTo(left || 0, top || 0);
  }
}

/** One captured state in a frame, scaled down to the width it is given. */
function stateFrame(deck, state, editable) {
  const iframe = h("iframe", { title: state.title, tabIndex: editable ? 0 : -1 });
  iframe.style.width = `${state.width}px`;
  iframe.style.height = `${state.height}px`;
  const holder = h("div", { className: "frame" }, iframe);
  holder.style.maxWidth = `${state.width}px`;
  holder.style.aspectRatio = `${state.width} / ${state.height}`;
  new ResizeObserver(([entry]) => {
    iframe.style.transform = `scale(${Math.min(1, entry.contentRect.width / state.width)})`;
  }).observe(holder);
  const where = { deck: deck.name, state: state.title, file: state.file, url: state.url };
  iframe.addEventListener("load", () => {
    const doc = iframe.contentDocument;
    if (!doc || doc.location.href === "about:blank") return;
    restoreState(doc);
    frames.push({ doc, capturedAt: deck.capturedAt, where });
    if (!editable) return void refreshTexts(doc, deck.capturedAt, where).catch(() => {});
    doc.addEventListener("keydown", onKey);
    detach = attachCopyEditor(doc, { capturedAt: deck.capturedAt, where, onSaved });
  });
  iframe.src = `/snap/${deck.name}/${state.file}`;
  return holder;
}

async function onSaved() {
  await load();
  renderSide();
  for (const { doc, capturedAt, where } of frames)
    if (doc.defaultView) void refreshTexts(doc, capturedAt, where).catch(() => {});
}

function go(name, index) {
  deckName = name;
  at = index;
  const next = new URLSearchParams();
  if (name) next.set("deck", name);
  if (index !== null) next.set("state", String(index + 1));
  history.replaceState(null, "", `?${next}`);
  render();
}

function onKey(event) {
  const deck = data.decks.find((candidate) => candidate.name === deckName);
  if (at === null || !deck || event.target.closest?.("input, textarea, [data-copy-edit]")) return;
  const count = deck.states.length;
  if (event.key === "Escape") go(deck.name, null);
  else if (event.key === "ArrowRight") go(deck.name, (at + 1) % count);
  else if (event.key === "ArrowLeft") go(deck.name, (at - 1 + count) % count);
}
window.addEventListener("keydown", onKey);

function renderSide() {
  document.getElementById("project").textContent = data.project;
  document.getElementById("decks").replaceChildren(
    ...data.decks.map((deck) => {
      const button = h(
        "button",
        { type: "button", onclick: () => go(deck.name, null) },
        h("span", {}, deck.title),
        h("span", {}, String(deck.states.length)),
      );
      if (deck.name === deckName) button.setAttribute("aria-current", "page");
      return button;
    }),
  );
  // A message by its key and file; a text from the code by its words alone.
  const messages = data.changed.map((message) =>
    h(
      "li",
      {},
      h("div", { className: "key" }, `${message.key} · ${message.file}`),
      message.before === null ? null : h("div", { className: "was" }, message.before),
      h("div", {}, message.value),
      ...message.also
        .filter((other) => !other.changed)
        .map((other) => h("div", { className: "muted" }, `${other.file} noch wie vorher`)),
    ),
  );
  const known = new Set(data.changed.map((message) => message.value));
  const code = data.edits
    .filter((edit) => !known.has(edit.value))
    .map((edit) =>
      h("li", {}, h("div", { className: "was" }, edit.was), h("div", {}, edit.value)),
    );
  // What an agent still has to do in the code, each to take back.
  const todo = (data.todo ?? []).map((entry) =>
    h(
      "li",
      {},
      h(
        "div",
        { className: "key" },
        entry.here
          ? `nur hier · ${entry.here.state}`
          : entry.key === undefined
            ? `${entry.file}:${entry.line}`
            : `${entry.key} · ${entry.file}`,
      ),
      h("div", { className: "was" }, entry.text),
      entry.value === undefined
        ? h("div", { className: "muted" }, entry.here ? "wird hier entfernt" : "wird überall entfernt")
        : h("div", {}, entry.value),
      h(
        "button",
        {
          type: "button",
          className: "undo",
          onclick: async () => {
            await ask({ op: "drop", entry });
            await onSaved();
          },
        },
        "Zurücknehmen",
      ),
    ),
  );
  const count = messages.length + code.length;
  const title = [count ? `Geändert: ${count}` : "", todo.length ? `Für den Code: ${todo.length}` : ""]
    .filter(Boolean)
    .join(" · ");
  document
    .getElementById("changed")
    .replaceChildren(
      h("h2", {}, title || "Noch nichts geändert"),
      h("ul", {}, ...messages, ...code, ...todo),
    );
}

function render() {
  detach();
  detach = () => {};
  frames = [];
  renderSide();
  const deck = data.decks.find((candidate) => candidate.name === deckName);
  if (!deck)
    return main.replaceChildren(
      h(
        "div",
        { className: "empty" },
        h("h2", {}, "Noch keine Mappe"),
        h(
          "p",
          { className: "muted" },
          "Eine Mappe nimmt die Zustände eines Teils der App auf. Ein Agent schreibt sie und nimmt sie auf mit",
        ),
        h("pre", {}, "copydeck.mjs capture <name> --url http://localhost:<port>"),
      ),
    );
  const count = deck.states.length;
  const open = at === null ? undefined : deck.states[at];
  if (open)
    return main.replaceChildren(
      h(
        "div",
        { className: "head" },
        h("button", { type: "button", onclick: () => go(deck.name, null) }, "← Alle Zustände"),
        h("h2", {}, open.title, h("small", {}, `${at + 1} / ${count}`)),
        h("a", { href: open.url, target: "_blank", rel: "noreferrer" }, "In der App öffnen"),
        h("button", { type: "button", ariaLabel: "Vorheriger Zustand", onclick: () => go(deck.name, (at - 1 + count) % count) }, "‹"),
        h("button", { type: "button", ariaLabel: "Nächster Zustand", onclick: () => go(deck.name, (at + 1) % count) }, "›"),
      ),
      h("div", { className: "focus" }, stateFrame(deck, open, true)),
    );
  main.replaceChildren(
    h(
      "div",
      { className: "head" },
      h(
        "h2",
        {},
        deck.title,
        h("small", {}, `aufgenommen ${new Date(deck.capturedAt).toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" })}`),
      ),
    ),
    h(
      "ul",
      { className: "grid" },
      ...deck.states.map((state, index) =>
        h(
          "li",
          {},
          stateFrame(deck, state, false),
          h("button", { type: "button", onclick: () => go(deck.name, index) }, h("small", {}, String(index + 1)), state.title),
        ),
      ),
    ),
  );
}

async function load() {
  data = await (await fetch("/api/decks")).json();
  deckName ??= data.decks[0]?.name ?? null;
}

await load();
render();
