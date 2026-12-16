// A mark names a message's key in characters nobody sees: eleven variation
// selectors (U+FE00 to U+FE07) that hold a 32-bit hash of the key. They have no
// width and allow no line break, so a page looks the same with and without
// them. A project that ends each message in `markOf(key)` (see marks.md) lets
// the editor find the exact key of any text on the screen. Runs in Node and in
// the browser; copy this file into a project that wants marks.

const FIRST = 0xfe00;
const DIGITS = 11; // 32 bits, three to a character

/** A new matcher each call: a global RegExp keeps its place between uses. */
export const copyMark = () => /[︀-︇]{11}/g;

/** A key's id: FNV-1a over its path ("Auth.signIn"), 32 bits. */
export function keyId(key) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++)
    hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  return hash >>> 0;
}

export function markOf(key) {
  let id = keyId(key);
  let mark = "";
  for (let i = 0; i < DIGITS; i++) {
    mark += String.fromCharCode(FIRST + (id % 8));
    id = Math.floor(id / 8);
  }
  return mark;
}

export function idOfMark(mark) {
  let id = 0;
  for (let i = DIGITS - 1; i >= 0; i--)
    id = id * 8 + (mark.charCodeAt(i) - FIRST);
  return id;
}

export const withoutMarks = (text) => text.replace(copyMark(), "");

/** Every message of a nested catalogue by its key path, in file order. */
export function flatMessages(messages, path = "", into = new Map()) {
  if (typeof messages === "string") into.set(path, messages);
  else if (messages && typeof messages === "object")
    for (const [name, value] of Object.entries(messages))
      flatMessages(value, path ? `${path}.${name}` : name, into);
  return into;
}

/** The same catalogue with each message's mark at its end. */
export function markMessages(messages, path = "") {
  if (typeof messages === "string") return messages + markOf(path);
  if (!messages || typeof messages !== "object") return messages;
  return Object.fromEntries(
    Object.entries(messages).map(([name, value]) => [
      name,
      markMessages(value, path ? `${path}.${name}` : name),
    ]),
  );
}
