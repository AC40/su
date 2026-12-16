# Marks

A **mark** is eleven invisible characters at the end of a message that hold a hash of its key. They have no width and allow no line break, so the page looks the same. With marks, a click on a text gives the editor the exact key, and `capture --missing` counts exactly.

The rule for every stack: where the app loads a message catalogue, in development and only when the cookie `copy-edit=1` is set, replace the catalogue by `markMessages(catalogue)`. The functions are in [scripts/lib/marks.mjs](scripts/lib/marks.mjs); copy that file into the project. In a TypeScript project save it as `marks.ts` and give its parameters their types (strings, and a nested record of strings).

The key a mark names is the message's path inside its JSON file, joined by dots (`Auth.signIn`). The editor finds the file by the page's `<html lang>`.

## next-intl

In the request config (`i18n/request.ts`):

```ts
import { cookies } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { markMessages } from "./marks.mjs";

export default getRequestConfig(async () => {
  const locale = /* as before */;
  const messages = (await import(`../../messages/${locale}.json`)).default;
  const marks =
    process.env.NODE_ENV === "development" &&
    (await cookies()).get("copy-edit")?.value === "1";
  return { locale, messages: marks ? markMessages(messages) : messages };
});
```

The client provider takes its messages from this config, so server and client render the same marks.

## Any other library

Not tried yet; next-intl is the one stack this ran on.

Wrap the resources where they are loaded, one file at a time: `markMessages(resources.de.common)`. Where the library only offers a hook on the finished text (an i18next post-processor), return `text + markOf(key)` with the key as it stands in the file.

## What to tell the user

- Then put `"copy-edit": "1"` into `cookies` in `copy-decks/config.mjs`.
- With the cookie set, a text the app **stores** from a message (a default name) is stored with its mark. The cookie belongs in a deck's browser, not in a browser someone works in.
- A test that compares a rendered text with a string fails while the cookie is set.
