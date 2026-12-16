// copy-decks/config.mjs: what `copydeck` needs to know about this project.
// Every entry is optional.

// The sign-in below reads its account from the environment.
for (const file of [".env.local", ".env"])
  try {
    process.loadEnvFile(file);
  } catch {
    // no such file
  }

export default {
  // The running app. `--url` wins.
  url: "http://localhost:3000",

  // Set in every deck's browser: the language, and the app's switch for marks.
  cookies: { NEXT_LOCALE: "de", "copy-edit": "1" },

  // Runs before every deck that is not `signedIn: false`, with the last run's
  // session loaded: return early when that one still holds.
  async signIn({ page }) {
    await page.goto("/");
    if (!new URL(page.url()).pathname.startsWith("/login")) return;
    await page.locator('input[name="email"]').fill(process.env.EMAIL_USER);
    await page.locator('input[name="password"]').fill(process.env.EMAIL_PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
  },

  // The JSON message files (`*` stands for one name). Default: every JSON file
  // in a folder named messages, locales, i18n, lang or translations.
  catalogs: ["messages/*.json"],

  // Where a text written in the code is looked for. Default: the whole project.
  source: ["src"],

  // Run on every code file an edit changed, with the files appended.
  format: ["npx", "prettier", "--write"],

  viewport: { width: 1440, height: 900 },
};
