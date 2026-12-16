// Click a text on a captured page, change it where it stands, and it is saved
// to where it comes from: a message under its key, or the code. Plain DOM: the
// page is a document without scripts in a frame, and this runs from outside.
import { copyMark, idOfMark, keyId, withoutMarks } from "/lib/marks.mjs";

const UI = "data-copy-edit";
const WISH = "data-copy-wish";

export async function ask(body) {
  const response = await fetch("/api/text", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Der Server antwortet ${response.status}.`);
  return response.json();
}

const squash = (text) => withoutMarks(text).replace(/\s+/g, " ").trim();

/** A message a text node shows as it is written: no name to fill, no tag. */
const plain = (message) => !/[{<%]/.test(message);

const langOf = (doc) => doc.documentElement.lang.slice(0, 2).toLowerCase();

function textNodes(root) {
  const doc = root.ownerDocument ?? document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || parent.closest(`[${UI}], script, style, noscript, title`)) continue;
    if (squash(node.data)) nodes.push(node);
  }
  return nodes;
}

/** The words of a node, with the white space around them and its mark kept. */
function setWords(node, words) {
  const [, lead = "", trail = ""] = /^(\s*)[\s\S]*?(\s*)$/.exec(node.data) ?? [];
  const mark = node.data.match(copyMark())?.at(-1) ?? "";
  node.data = `${lead}${words}${mark}${trail}`;
}

/** The one message a node shows whole, by its mark. */
function wholeMark(node) {
  const marks = node.data.match(copyMark());
  return marks?.length === 1 && node.data.trimEnd().endsWith(marks[0]) ? marks[0] : null;
}

/** Shows a wish on the page: "gone" strikes the text through, "here" marks a
 *  wording meant for this place only. `was` keeps what the files say, so the
 *  text is found by it again. */
function dress(node, kind, was) {
  const wrap = node.parentElement?.hasAttribute(WISH) ? node.parentElement : null;
  if ((wrap?.getAttribute(WISH) ?? null) === kind && (!wrap || wrap.dataset.was === was)) return;
  if (wrap) wrap.replaceWith(node);
  if (!kind) return;
  const holder = node.ownerDocument.createElement(kind === "gone" ? "s" : "span");
  holder.setAttribute(WISH, kind);
  holder.dataset.was = was;
  holder.style.cssText =
    kind === "gone"
      ? "text-decoration: line-through; opacity: 0.5"
      : "text-decoration: underline dotted; text-underline-offset: 3px";
  node.replaceWith(holder);
  holder.append(node);
}

/** The words the files give a node, whatever a wish shows in their place. */
const filed = (node) =>
  node.parentElement?.hasAttribute(WISH) ? node.parentElement.dataset.was : squash(node.data);

/**
 * Brings a captured state up to the files: a marked message reads as its file
 * has it now, and any other text as the edits since the capture left it. A
 * message with a name to fill stays as captured. The to-do list shows too: a
 * text to remove is struck through (without marks: every text with its
 * words), and a wish for one place of this state (`where`) shows there.
 */
export async function refreshTexts(doc, capturedAt, where) {
  const nodes = textNodes(doc.body);
  const ids = new Set();
  for (const node of nodes)
    for (const [mark] of node.data.matchAll(copyMark())) ids.add(idOfMark(mark));
  const { texts, edits, todo = [] } = await ask({ op: "lookup", ids: [...ids], lang: langOf(doc) });
  const everywhere = todo.filter((entry) => !entry.here);
  const goneIds = new Set(everywhere.filter((entry) => entry.key !== undefined).map((entry) => keyId(entry.key)));
  const goneWords = new Set(everywhere.map((entry) => entry.text));
  const wishes = todo.filter(
    (entry) => entry.here?.deck === where?.deck && entry.here?.file === where?.file,
  );
  for (const node of nodes) {
    const mark = wholeMark(node);
    if (!mark && copyMark().test(node.data)) continue; // parts of several messages
    const id = mark ? idOfMark(mark) : null;
    let words = filed(node);
    if (mark) {
      const value = texts[id];
      if (value !== undefined && plain(value)) words = squash(value);
    } else
      for (const edit of edits) if (edit.at > capturedAt && edit.was === words) words = edit.value;
    const wish = wishes.find((entry) =>
      mark && entry.key !== undefined ? keyId(entry.key) === id : entry.text === words,
    );
    const show = wish?.value ?? words;
    if (squash(node.data) !== squash(show)) setWords(node, show);
    const gone = mark ? goneIds.has(id) : goneWords.has(words);
    dress(node, wish?.value !== undefined ? "here" : wish || gone ? "gone" : null, words);
  }
}

/** The text at a point: the nearest one inside the element there, so a
 *  button's padding and icon lead to its label. */
function pick(doc, x, y) {
  let element = doc.elementFromPoint(x, y);
  if (!element || element.closest(`[${UI}]`)) return null;
  for (let up = 0; element && up < 4; up++, element = element.parentElement) {
    const nodes = textNodes(element);
    if (!nodes.length) continue;
    if (nodes.length > 200) return null; // a whole page under the pointer is no text
    let best = null;
    for (const node of nodes) {
      const range = doc.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (!rect.width || !rect.height) continue;
        const far = Math.hypot(
          Math.max(rect.left - x, 0, x - rect.right),
          Math.max(rect.top - y, 0, y - rect.bottom),
        );
        if (!best || far < best.far) best = { node, rect: range.getBoundingClientRect(), far };
      }
    }
    return best && best.far <= 24 ? best : null;
  }
  return null;
}

// System colours: the captured page brings its own styles, and the panel must
// read on any of them.
const STYLE = `
[${UI}="box"] {
  position: fixed; z-index: 2147483646; pointer-events: none; border-radius: 3px;
  outline: 2px solid Highlight; outline-offset: 2px; background: color-mix(in srgb, Highlight 12%, transparent);
}
[${UI}="panel"] {
  position: fixed; inset: auto; margin: 0; z-index: 2147483647; box-sizing: border-box;
  width: min(440px, calc(100vw - 16px)); padding: 10px; border: 1px solid color-mix(in srgb, CanvasText 25%, Canvas);
  border-radius: 8px; background: Canvas; color: CanvasText; color-scheme: light dark;
  box-shadow: 0 10px 30px color-mix(in srgb, CanvasText 22%, transparent);
  font: 12.5px/18px system-ui, -apple-system, "Segoe UI", sans-serif;
  letter-spacing: 0; text-transform: none; text-align: left; white-space: normal;
}
[${UI}="panel"] * { box-sizing: border-box; font-family: inherit; letter-spacing: 0; text-transform: none; }
[${UI}="panel"] [data-part="head"], [${UI}="panel"] [data-part="note"], [${UI}="panel"] [data-part="foot"] {
  color: color-mix(in srgb, CanvasText 62%, Canvas); font-size: 11.5px; line-height: 16px;
}
[${UI}="panel"] [data-part="head"] {
  display: flex; gap: 8px; justify-content: space-between; margin-bottom: 6px;
  font-family: ui-monospace, monospace; overflow-wrap: anywhere;
}
[${UI}="panel"] textarea {
  display: block; width: 100%; min-height: 34px; max-height: 40vh; resize: none; margin: 0; padding: 7px 9px;
  border: 1px solid color-mix(in srgb, CanvasText 35%, Canvas); border-radius: 6px;
  background: Field; color: FieldText; font-size: 13.5px; line-height: 21px;
}
[${UI}="panel"] textarea:focus-visible, [${UI}="panel"] button:focus-visible, [${UI}="panel"] input:focus-visible {
  outline: 2px solid Highlight; outline-offset: 1px;
}
[${UI}="panel"] [data-part="note"] { margin-top: 6px; overflow-wrap: anywhere; }
[${UI}="panel"] ul { margin: 8px 0 0; padding: 0; list-style: none; max-height: 30vh; overflow: auto; }
[${UI}="panel"] label { display: flex; gap: 8px; align-items: flex-start; padding: 3px 0; cursor: pointer; }
[${UI}="panel"] code {
  display: block; font: 10.5px/14px ui-monospace, monospace; color: color-mix(in srgb, CanvasText 62%, Canvas); overflow-wrap: anywhere;
}
[${UI}="panel"] [data-part="foot"] { display: flex; gap: 8px; align-items: center; justify-content: space-between; margin-top: 8px; }
[${UI}="panel"] [data-part="foot"][data-tone="error"] { color: color-mix(in srgb, red 70%, CanvasText); }
[${UI}="panel"] [data-part="actions"] { display: flex; gap: 6px; flex: none; }
[${UI}="panel"] [data-part="scope"] {
  display: flex; gap: 2px; margin-bottom: 8px; padding: 2px; border-radius: 7px;
  background: color-mix(in srgb, CanvasText 8%, Canvas);
}
[${UI}="panel"] [data-part="scope"] button {
  flex: 1; padding: 3px 8px; border: 0; border-radius: 5px; background: transparent; color: CanvasText; font-weight: 400;
}
[${UI}="panel"] [data-part="scope"] button[aria-pressed="true"] {
  background: Canvas; font-weight: 500; box-shadow: 0 1px 2px color-mix(in srgb, CanvasText 20%, transparent);
}
[${UI}="panel"] [data-part="scope"] button:disabled { opacity: 0.45; cursor: default; }
[${UI}="panel"] button {
  flex: none; padding: 4px 10px; border: 1px solid CanvasText; border-radius: 6px; cursor: pointer;
  background: CanvasText; color: Canvas; font-size: 12.5px; font-weight: 500;
}
[${UI}="panel"] button[data-part="remove"] {
  background: transparent; color: CanvasText; border-color: color-mix(in srgb, CanvasText 35%, Canvas);
}
`;

/**
 * Makes a captured document's texts editable: a click on one opens a field at
 * it. Returns what takes the editor off again.
 */
export function attachCopyEditor(doc, { capturedAt, where, onSaved }) {
  const view = doc.defaultView;
  if (!view) return () => {};
  let session = null;

  const style = doc.createElement("style");
  style.setAttribute(UI, "style");
  style.textContent = STYLE;
  doc.head.append(style);
  const box = doc.createElement("div");
  box.setAttribute(UI, "box");
  box.hidden = true;
  doc.body.append(box);

  const el = (tag, part, text = "") => {
    const node = doc.createElement(tag);
    node.dataset.part = part;
    node.textContent = text;
    return node;
  };
  const frame = (rect) => {
    box.hidden = !rect;
    if (!rect) return;
    Object.assign(box.style, {
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
  };
  const close = (revert) => {
    const open = session;
    if (!open) return;
    // First: taking the panel out blurs its field, and a blur saves.
    session = null;
    if (revert) open.node.data = open.displayed;
    open.panel.remove();
    frame(null);
  };
  const status = (text, tone = "hint") => {
    if (!session) return;
    session.note.textContent = text;
    session.foot.dataset.tone = tone;
  };
  const place = (panel, rect) => {
    const below = rect.bottom + 8;
    const top =
      below + panel.offsetHeight > view.innerHeight - 8
        ? Math.max(8, rect.top - 8 - panel.offsetHeight)
        : below;
    panel.style.top = `${top}px`;
    panel.style.left = `${Math.min(Math.max(8, rect.left), Math.max(8, view.innerWidth - panel.offsetWidth - 8))}px`;
  };
  const grow = (field) => {
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight + 2}px`;
  };

  const chosenOf = (open) =>
    open.places.filter((_place, index) => open.checks[index]?.checked ?? true);

  /** Marks the chosen places as to remove, or takes the mark off again. */
  const setGone = async (on) => {
    const open = session;
    if (!open || open.busy) return;
    const chosen = chosenOf(open);
    if (!chosen.length) return status("Wähle die Stellen, um die es geht.", "error");
    open.busy = true;
    status("Speichert …");
    try {
      const outcome = await ask({
        op: "remove",
        text: open.shown,
        on,
        places: chosen.map((found) => ({ id: found.id })),
      });
      if (session !== open) return;
      open.busy = false;
      if (!outcome.ok) return status(outcome.error, "error");
      close(true);
      await refreshTexts(doc, capturedAt, where).catch(() => {});
      onSaved?.();
    } catch (error) {
      open.busy = false;
      status(error.message ?? String(error), "error");
    }
  };

  /** A wording for this place only, or with no value: remove it here. The
   *  files stay; the wish goes on the to-do list for an agent. */
  const setHere = async (value) => {
    const open = session;
    if (!open || open.busy) return;
    const exact = open.places.filter((found) => !found.template);
    const key =
      exact.length === 1 && exact[0].kind === "message" ? exact[0].key : undefined;
    open.busy = true;
    status("Speichert …");
    try {
      const outcome = await ask({
        op: "here",
        text: open.shown,
        value,
        key,
        sources: open.places.map((found) =>
          found.kind === "message" ? `${found.file}#${found.key}` : `${found.file}:${found.line}`,
        ),
        here: where,
      });
      if (session !== open) return;
      open.busy = false;
      if (!outcome.ok) return status(outcome.error, "error");
      close(true);
      await refreshTexts(doc, capturedAt, where).catch(() => {});
      onSaved?.();
    } catch (error) {
      open.busy = false;
      status(error.message ?? String(error), "error");
    }
  };

  /** `asked`: Enter or the button, where an emptied field means "remove";
   *  leaving the field with nothing in it changes nothing. */
  const commit = async (asked = false) => {
    const open = session;
    if (!open || open.busy) return;
    const value = open.field.value.trim();
    if (open.scope === "here") {
      if (!value) return asked ? setHere(undefined) : close(true);
      return value === open.shown ? close(true) : setHere(value);
    }
    if (!value) return asked ? setGone(true) : close(true);
    if (value === open.start) return close(true);
    const chosen = chosenOf(open);
    if (!chosen.length) return status("Wähle die Stellen, die sich ändern sollen.", "error");
    open.busy = true;
    status("Speichert …");
    try {
      const outcome = await ask({
        op: "save",
        was: open.start,
        value,
        places: chosen.map((found) => ({
          id: found.id,
          seen: found.kind === "message" ? found.value : undefined,
        })),
      });
      if (session !== open) return;
      open.busy = false;
      if (!outcome.ok) return status(outcome.error, "error");
      // Every other place of the page that shows this text.
      if (plain(value))
        for (const other of textNodes(doc.body))
          if (
            other !== open.node &&
            (open.mark ? wholeMark(other) === open.mark : squash(other.data) === open.shown)
          )
            setWords(other, value);
      close(false);
      onSaved?.();
    } catch (error) {
      open.busy = false;
      status(error.message ?? String(error), "error");
    }
  };

  const open = async ({ node, rect }) => {
    close(true);
    frame(rect);
    const panel = doc.createElement("div");
    panel.setAttribute(UI, "panel");
    panel.setAttribute("popover", "manual");
    // Inside an open dialog, or the dialog keeps the panel inert.
    (node.parentElement?.closest("dialog[open]") ?? doc.body).append(panel);
    panel.showPopover?.();
    const head = el("div", "head", "Sucht …");
    panel.append(head);
    place(panel, rect);

    const mark = node.data.match(copyMark())?.at(-1) ?? null;
    const shown = filed(node);
    const displayed = node.data;
    let places;
    try {
      ({ places } = await ask({
        op: "find",
        text: shown,
        id: mark ? idOfMark(mark) : undefined,
        lang: langOf(doc),
      }));
    } catch (error) {
      head.textContent = error.message ?? String(error);
      return;
    }
    if (!panel.isConnected) return;
    const one = places.length === 1 ? places[0] : null;
    const placeName = (found) =>
      (found.kind === "message" ? `${found.key} · ${found.file}` : `${found.file}:${found.line}`) +
      (found.removing ? " · wird entfernt" : "");
    head.textContent = !places.length
      ? "Nicht im Code gefunden"
      : one
        ? placeName(one) + (one.template ? " · Vorlage" : "")
        : places[0].template
          ? `${places.length} Vorlagen mit Platzhaltern`
          : `Gleicher Wortlaut an ${places.length} Stellen`;

    // Überall: the text itself changes, at every place that uses it.
    // Nur hier: this place alone, as a wish an agent carries out in the code.
    const scope = el("div", "scope");
    const everywhere = el("button", "everywhere", "Überall");
    const onlyHere = el("button", "here", "Nur hier");
    everywhere.disabled = !places.length;
    scope.append(everywhere, onlyHere);
    panel.append(scope);

    // The message as it is written, when every place agrees; else the words on the page.
    const start =
      places.length && places.every((found) => found.value === places[0].value)
        ? places[0].value
        : shown;
    const field = el("textarea", "field");
    field.value = start;
    field.rows = 1;
    field.spellcheck = true;
    field.lang = langOf(doc);
    panel.append(field);

    const checks = [];
    const wide = []; // what only "Überall" shows
    if (places.length > 1) {
      const list = doc.createElement("ul");
      for (const found of places) {
        const check = doc.createElement("input");
        check.type = "checkbox";
        // A string in the code may be a type or a value the program compares.
        check.checked = !found.template && found.kind === "message";
        checks.push(check);
        const words = doc.createElement("span");
        words.append(placeName(found), el("code", "preview", found.kind === "message" ? found.value : found.preview));
        const row = doc.createElement("label");
        row.append(check, words);
        const item = doc.createElement("li");
        item.append(row);
        list.append(item);
      }
      wide.push(
        el(
          "div",
          "note",
          places[0].template
            ? "Kein Text lautet genau so. Diese Vorlagen könnten ihn bilden, wenn das Programm die Platzhalter füllt. Hake nur eine an, von der du weißt, dass sie es ist."
            : "Derselbe Wortlaut steht unter mehreren Schlüsseln. Die abgehakten ändern sich mit, jeder überall, wo die App ihn zeigt. Stellen im Code hake nur an, wenn sie Text für den Bildschirm sind.",
        ),
        list,
      );
    } else if (one) {
      if (one.template)
        wide.push(el("div", "note", "Kein Text lautet genau so; diese Vorlage könnte ihn mit gefüllten Platzhaltern bilden."));
      for (const other of one.also ?? [])
        wide.push(el("div", "note", `${other.file}: ${other.value}`));
    }
    const narrow = el(
      "div",
      "note",
      places.length
        ? "Hier gilt die neue Fassung, an allen anderen Stellen bleibt der Text. Ein Agent ändert dafür den Code dieser Stelle."
        : "Der Text kommt aus den Daten oder ist aus Teilen zusammengesetzt. Ein Agent sucht ihn und ändert diese Stelle.",
    );
    panel.append(...wide, narrow);

    const HINT = "Enter speichert · Esc verwirft";
    const foot = el("div", "foot");
    const note = el("span", "status", HINT);
    const allGone = () => {
      const chosen = places.filter((_place, index) => checks[index]?.checked ?? true);
      return chosen.length > 0 && chosen.every((found) => found.removing);
    };
    const gone = el("button", "remove");
    const button = el("button", "save");
    const label = () => {
      const isHere = session?.scope === "here";
      gone.textContent = isHere ? "Hier entfernen" : allGone() ? "Doch behalten" : "Entfernen";
      button.textContent = isHere ? "Hier ändern" : "Speichern";
    };
    gone.addEventListener("click", () =>
      void (session?.scope === "here" ? setHere(undefined) : setGone(!allGone())),
    );
    for (const check of checks) check.addEventListener("change", label);
    button.addEventListener("click", () => void commit(true));
    for (const each of [gone, button, everywhere, onlyHere]) {
      each.type = "button";
      // The field keeps the focus: leaving it would close the panel before the click.
      each.addEventListener("mousedown", (event) => event.preventDefault());
    }
    const actions = el("span", "actions");
    actions.append(gone, button);
    foot.append(note, actions);
    panel.append(foot);

    const previews = plain(start) && squash(start) === shown;
    session = { node, mark, panel, field, foot, note, shown, displayed, previews, places, checks, start, scope: "", busy: false };
    const mine = session;
    const setScope = (next) => {
      // A wish for here starts from the words on the screen, not the template.
      const [from, to] = next === "here" ? [start, shown] : [shown, start];
      if (field.value === from) field.value = to;
      mine.scope = next;
      everywhere.setAttribute("aria-pressed", String(next === "everywhere"));
      onlyHere.setAttribute("aria-pressed", String(next === "here"));
      for (const part of wide) part.hidden = next === "here";
      narrow.hidden = next !== "here";
      label();
      place(panel, rect);
    };
    everywhere.addEventListener("click", () => setScope("everywhere"));
    onlyHere.addEventListener("click", () => setScope("here"));
    setScope(places.length ? "everywhere" : "here");
    field.addEventListener("input", () => {
      grow(field);
      if (previews) setWords(node, field.value.trim() || shown);
      status(
        field.value.trim()
          ? HINT
          : mine.scope === "here"
            ? "Leer: Enter nimmt den Text nur hier heraus"
            : "Leer: Enter merkt den Text zum Entfernen vor",
      );
      const range = doc.createRange();
      range.selectNodeContents(node);
      frame(range.getBoundingClientRect());
    });
    // Leaving the field saves, unless the click stays in the panel.
    field.addEventListener("blur", (event) => {
      if (event.relatedTarget && panel.contains(event.relatedTarget)) return;
      if (session === mine && (one || mine.scope === "here")) void commit();
    });
    grow(field);
    place(panel, rect);
    field.focus();
    field.select();
  };

  const inUi = (event) => !!event.target.closest?.(`[${UI}]`);
  let moved = 0;
  const onMove = (event) => {
    if (session) return;
    view.cancelAnimationFrame(moved);
    moved = view.requestAnimationFrame(() =>
      frame(pick(doc, event.clientX, event.clientY)?.rect ?? null),
    );
  };
  const onClick = async (event) => {
    if (inUi(event)) return;
    // A captured state has nothing to follow or send.
    event.preventDefault();
    event.stopImmediatePropagation();
    const target = pick(doc, event.clientX, event.clientY);
    if (session) await commit();
    if (!session && target) await open(target);
  };
  const onKey = (event) => {
    if (!session?.panel.contains(event.target)) return;
    event.stopImmediatePropagation(); // the viewer's arrow keys stay out of the field
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void commit(true);
    }
  };
  const onSubmit = (event) => event.preventDefault();
  const onScroll = () => {
    if (!session) frame(null);
  };

  view.addEventListener("mousemove", onMove, true);
  view.addEventListener("click", onClick, true);
  view.addEventListener("keydown", onKey, true);
  view.addEventListener("submit", onSubmit, true);
  view.addEventListener("scroll", onScroll, true);
  void refreshTexts(doc, capturedAt).catch(() => {});

  return () => {
    close(true);
    view.cancelAnimationFrame(moved);
    view.removeEventListener("mousemove", onMove, true);
    view.removeEventListener("click", onClick, true);
    view.removeEventListener("keydown", onKey, true);
    view.removeEventListener("submit", onSubmit, true);
    view.removeEventListener("scroll", onScroll, true);
    style.remove();
    box.remove();
  };
}
