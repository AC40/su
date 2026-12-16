/**
 * Runs in the page: the document as it stands, as HTML without scripts, plus
 * the files it shows (fonts, images). The styles go inline. Each file's
 * address becomes `copydeck-asset://<n>/`, which the capture replaces by a
 * local copy. What the markup does not hold (a field's value, an open dialog,
 * a scroll position) becomes an attribute that the viewer applies again.
 * Self-contained: it is sent to the browser as text.
 */
export function snapshot() {
  const assets = [];
  const asset = (url, base) => {
    let to;
    try {
      to = new URL(url, base);
    } catch {
      return url;
    }
    if (to.protocol !== "http:" && to.protocol !== "https:") return url;
    let n = assets.indexOf(to.href);
    if (n < 0) n = assets.push(to.href) - 1;
    return `copydeck-asset://${n}/`;
  };
  const cssUrls = (text, base) =>
    text.replace(
      /url\(\s*(["']?)(?!data:|#)([^"')]+)\1\s*\)/g,
      (_all, _quote, url) => `url("${asset(url, base)}")`,
    );

  let css = "";
  for (const sheet of Array.from(document.styleSheets)) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // another site's sheet
    }
    const text = cssUrls(
      Array.from(rules, (rule) => rule.cssText).join("\n"),
      sheet.href ?? location.href,
    );
    css += sheet.media.mediaText
      ? `@media ${sheet.media.mediaText} {\n${text}\n}\n`
      : `${text}\n`;
  }

  const root = document.documentElement.cloneNode(true);
  const from = document.documentElement.querySelectorAll("*");
  const to = root.querySelectorAll("*");
  from.forEach((element, index) => {
    const copy = to[index];
    if (element instanceof HTMLInputElement) {
      if (element.type === "checkbox" || element.type === "radio")
        copy.toggleAttribute("checked", element.checked);
      else if (element.type !== "password" && element.type !== "file")
        copy.setAttribute("value", element.value);
    } else if (element instanceof HTMLTextAreaElement)
      copy.textContent = element.value;
    else if (element instanceof HTMLOptionElement)
      copy.toggleAttribute("selected", element.selected);
    else if (element instanceof HTMLImageElement) {
      const src = element.currentSrc || element.src;
      if (src) copy.setAttribute("src", asset(src, location.href));
      for (const name of ["srcset", "sizes", "loading"]) copy.removeAttribute(name);
    } else if (element instanceof HTMLDialogElement && element.matches(":modal"))
      copy.setAttribute("data-copy-modal", "");
    if (element.hasAttribute("popover") && element.matches(":popover-open"))
      copy.setAttribute("data-copy-popover", "");
    if (element.hasAttribute("poster"))
      copy.setAttribute("poster", asset(element.getAttribute("poster"), location.href));
    if (element.hasAttribute("style"))
      copy.setAttribute("style", cssUrls(element.getAttribute("style"), location.href));
    if (element.scrollTop || element.scrollLeft)
      copy.setAttribute("data-copy-scroll", `${element.scrollLeft},${element.scrollTop}`);
  });
  root.setAttribute("data-copy-scroll", `${scrollX},${scrollY}`);
  root
    .querySelectorAll(
      'script, style, noscript, template, base, picture > source, link[rel="stylesheet"], link[rel="preload"], link[rel="modulepreload"], link[rel="prefetch"], nextjs-portal, next-route-announcer, [data-copy-edit]',
    )
    .forEach((element) => element.remove());
  root.querySelectorAll('link[rel~="icon"]').forEach((link) => {
    link.setAttribute("href", asset(link.getAttribute("href"), location.href));
  });
  const style = document.createElement("style");
  style.textContent = css;
  root.querySelector("head")?.append(style);
  return { html: `<!DOCTYPE html>\n${root.outerHTML}`, assets };
}
