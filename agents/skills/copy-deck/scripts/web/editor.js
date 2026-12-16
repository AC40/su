// Click a text on a captured page, change it where it stands, and it is saved
// to where it comes from: a message under its key, or the code. Plain DOM: the
// page is a document without scripts in a frame, and this runs from outside.
import { copyMark, idOfMark, withoutMarks } from "/lib/marks.mjs";

const UI = "data-copy-edit";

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

/**
 * Brings a captured state up to the files: a marked message reads as its file
 * has it now, and any other text as the edits since the capture left it. A
 * message with a name to fill stays as captured.
 */
export async function refreshTexts(doc, capturedAt) {
  const nodes = textNodes(doc.body);
  const ids = new Set();
  for (const node of nodes)
    for (const [mark] of node.data.matchAll(copyMark())) ids.add(idOfMark(mark));
  const { texts, edits } = await ask({ op: "lookup", ids: [...ids], lang: langOf(doc) });
  for (const node of nodes) {
    const mark = wholeMark(node);
    if (mark) {
      const value = texts[idOfMark(mark)];
      if (value !== undefined && plain(value) && squash(node.data) !== squash(value))
        setWords(node, value);
    } else if (!copyMark().test(node.data)) {
      let words = squash(node.data);
      for (const edit of edits)
        if (edit.at > capturedAt && edit.was === words) words = edit.value;
      if (words !== squash(node.data)) setWords(node, words);
    }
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
[${UI}="panel"] button {
  flex: none; padding: 4px 10px; border: 0; border-radius: 6px; cursor: pointer;
  background: CanvasText; color: Canvas; font-size: 12.5px; font-weight: 500;
}
`;

/**
 * Makes a captured document's texts editable: a click on one opens a field at
 * it. Returns what takes the editor off again.
 */
export function attachCopyEditor(doc, { capturedAt, onSaved }) {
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
    if (!session) return;
    if (revert && session.previews) setWords(session.node, session.shown);
    session.panel.remove();
    session = null;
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

  const commit = async () => {
    const open = session;
    if (!open || open.busy) return;
    const value = open.field.value.trim();
    if (value === open.start) return close(true);
    const chosen = open.places.filter((_place, index) => open.checks[index]?.checked ?? true);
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
    const shown = squash(node.data);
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
    if (!places.length) {
      head.textContent = "Nicht gefunden";
      panel.append(
        el(
          "div",
          "note",
          "Der Text kommt aus den Daten oder ist aus Teilen zusammengesetzt, die einzeln im Code stehen.",
        ),
      );
      return place(panel, rect);
    }
    const one = places.length === 1 ? places[0] : null;
    const where = (found) =>
      found.kind === "message" ? `${found.key} · ${found.file}` : `${found.file}:${found.line}`;
    head.textContent = one ? where(one) : `An ${places.length} Stellen`;

    // The message as it is written, when every place agrees; else the words on the page.
    const start = places.every((found) => found.value === places[0].value) ? places[0].value : shown;
    const field = el("textarea", "field");
    field.value = start;
    field.rows = 1;
    field.spellcheck = true;
    field.lang = langOf(doc);
    panel.append(field);

    const checks = [];
    if (!one) {
      const list = doc.createElement("ul");
      for (const found of places) {
        const check = doc.createElement("input");
        check.type = "checkbox";
        checks.push(check);
        const words = doc.createElement("span");
        words.append(where(found), el("code", "preview", found.kind === "message" ? found.value : found.preview));
        const row = doc.createElement("label");
        row.append(check, words);
        const item = doc.createElement("li");
        item.append(row);
        list.append(item);
      }
      panel.append(list);
    } else
      for (const other of one.also ?? [])
        panel.append(el("div", "note", `${other.file}: ${other.value}`));

    const foot = el("div", "foot");
    const note = el("span", "status", "Enter speichert · Esc verwirft");
    const button = el("button", "save", "Speichern");
    button.type = "button";
    button.addEventListener("click", () => void commit());
    foot.append(note, button);
    panel.append(foot);

    const previews = plain(start) && squash(start) === shown;
    session = { node, mark, panel, field, foot, note, shown, previews, places, checks, start, busy: false };
    const mine = session;
    field.addEventListener("input", () => {
      grow(field);
      if (previews) setWords(node, field.value.trim() || shown);
      const range = doc.createRange();
      range.selectNodeContents(node);
      frame(range.getBoundingClientRect());
    });
    // Leaving the field saves, unless the click stays in the panel.
    field.addEventListener("blur", (event) => {
      if (event.relatedTarget && panel.contains(event.relatedTarget)) return;
      if (session === mine && one) void commit();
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
      void commit();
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
