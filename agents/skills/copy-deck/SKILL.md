---
name: copy-deck
description: A deck is a part of an app captured state by state as live HTML, where the user reads every text in its place and edits it by a click; the edit is saved to the message file or the code. Use when the user wants to review or improve wording in an app, asks for screenshots to check texts, or asks to translate texts they edited.
---

# Copy decks

A **deck** is one part of an app, captured as **states**: the page as it stood, as HTML without scripts. In the viewer the user sees a deck's states side by side, clicks a text and changes it there. **Überall** changes the text itself: the message catalogue under its key, or the code where it is written, so every place that uses it changes. Git shows what changed. **Nur hier** keeps the text and asks for a change at that one place; the editor cannot make it, so it goes on a to-do list for you.

`copydeck` below is `node <this skill's folder>/scripts/copydeck.mjs`, run from the project's root. It needs Playwright in the project and nothing else.

## Make a deck

1. **The app, running.** Use the address the user gives; otherwise start the project's dev server on a free port and stop it when the user is done.
2. **`copy-decks/config.mjs`, once per project**, from [config.example.mjs](config.example.mjs): the app's address, how to sign in, where the catalogues are. Everything in it is optional.
3. **Write `copy-decks/<name>.deck.mjs`:**

   ```js
   export default {
     title: "Anmeldung", // in the language of the texts
     signedIn: false, // default true: config.signIn runs first
     async run({ page, state, cookie }) {
       await page.goto("/login");
       await state("Anmelden");
       await page.locator('button[type="submit"]').click();
       await state("Anmelden, leeres Formular");
     },
   };
   ```

   `page` is Playwright's. Call `state("<title>")` wherever the page shows a text no earlier state shows.
4. **Capture:** `copydeck capture <name> --missing`. It prints, per catalogue and namespace, how many messages the deck shows and which are missing.
5. **The deck is whole** when every message of the part's namespaces stands in some state: each page and tab, each open menu and dialog, the empty state, each validation and error message, each toast, what another role or setting shows. Add states and capture again until `--missing` lists only messages you can name a reason for (a state that needs data you may not create, another part's key). Without marks the count goes by the words on the page and is rough: then walk the part's screens and its component files instead.
6. **Show it:** run `copydeck serve` in the background and give the user `http://localhost:4770/?deck=<name>`, with the states you left out and why. The server answers this machine only and restarts itself when the skill's code changes. For another device on a tailnet: `tailscale serve --bg --https=<free port> http://127.0.0.1:4770` (see `tailscale serve status` for ports in use) and give the user that `https://<machine>.<tailnet>.ts.net:<port>/?deck=<name>` address; otherwise use the project's way to share a local port.

Drive, and leave the data as it is: a deck exists to be read.

## After the user edited

`copydeck changed` lists the messages that differ from HEAD, each with the same key in the other languages. Write the translation for every line it marks `not changed yet`, in the tone of the new wording. A text changed in the code shows in `git diff` and has no translation.

Under `To do in the code` it lists what the user asked for in `copy-decks/todo.json` (in git; the app still shows these texts):

- **remove everywhere**: delete the key from every catalogue, or the text from the code, with the element that shows it and what only that element needed.
- **remove only at** a state: find where that state's page (`url`) renders the text, from `from`, and take it out there alone.
- **change only at** a state: give that place a key of its own with the new wording (and its translations), and leave the old key for the other places.

Delete each entry once it is done; the viewer has "Zurücknehmen" for the user.

## Marks

Without help from the app, a text is found by its words: "Speichern" may stand under twenty keys, and the user then ticks the right ones. A project that ends each message in an invisible **mark** gets the exact key on every click, also for a sentence with a name in it. When the capture prints `No marks` and the project has catalogues, offer the user to add them: [marks.md](marks.md), about twenty lines in the place that loads the catalogue.

## What the editor cannot do

- A text built from data or from parts: it says "Nicht gefunden". Find the parts in the code yourself.
- A text in an attribute (a placeholder, a tooltip).
- A message with a name to fill keeps its captured wording on the page until the deck is captured again; the file has the new one.
