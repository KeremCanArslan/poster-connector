import { escapeMarkup } from "../posters/svg";

/** Marks text as finished markup. Everything else that goes into `html` is escaped. */
class Markup {
  constructor(readonly text: string) {}
}

type Part = string | number | Markup | Part[];

function render(part: Part): string {
  if (part instanceof Markup) return part.text;
  if (Array.isArray(part)) return part.map(render).join("");
  return escapeMarkup(String(part));
}

export const html = (strings: TemplateStringsArray, ...parts: Part[]) =>
  new Markup(strings.map((text, i) => text + (i < parts.length ? render(parts[i] ?? "") : "")).join(""));

const BASE_STYLE = `
@font-face { font-family: Archivo; font-weight: 500; font-display: swap; src: url(/fonts/archivo-text.woff2) format("woff2"); }
@font-face { font-family: Archivo; font-weight: 800; font-display: swap; src: url(/fonts/archivo-black.woff2) format("woff2"); }
:root { --wall: #dfe3e3; --ink: #000; --soft: #3d4545; --signal: #ff3d14; color-scheme: light; }
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
body { margin: 0; background: var(--wall); color: var(--ink); font: 500 1.0625rem/1.5 Archivo, Helvetica, Arial, sans-serif; }
h1, h2, h3, p, ol, ul, dl, dd, figure { margin: 0; }
h1, h2, h3, strong { font-weight: 800; }
h1 { letter-spacing: -0.03em; line-height: 1; text-wrap: balance; }
h2, h3 { letter-spacing: -0.015em; line-height: 1.2; text-wrap: balance; }
p, li, dd { text-wrap: pretty; }
a { color: inherit; text-underline-offset: 0.18em; text-decoration-thickness: from-font; }
a:hover { text-decoration-thickness: 0.14em; }
button { font: inherit; font-weight: 800; color: #fff; background: var(--ink); border: 2px solid var(--ink); border-radius: 0; min-height: 48px; padding: 0 1.25rem; cursor: pointer; touch-action: manipulation; }
button:hover { background: #333; border-color: #333; }
:focus-visible { outline: 3px solid var(--ink); outline-offset: 3px; }
`;

interface Page {
  title: string;
  description?: string;
  style?: string;
  script?: string;
  body: Markup;
  status?: number;
  headers?: Headers;
}

export function page({ title, description, style = "", script, body, status = 200, headers }: Page): Response {
  const nonce = crypto.randomUUID();
  const document = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${description ? html`<meta name="description" content="${description}">` : ""}
<meta name="theme-color" content="#dfe3e3">
<link rel="icon" type="image/svg+xml" href="/icon.svg">
<style nonce="${nonce}">${new Markup(BASE_STYLE + style)}</style>
</head>
<body>
${body}
${script ? html`<script nonce="${nonce}">${new Markup(script)}</script>` : ""}
</body>
</html>`;
  const all = new Headers(headers);
  all.set("Content-Type", "text/html; charset=utf-8");
  // There is no form-action here: browsers would also apply it to the redirect back to the assistant.
  all.set(
    "Content-Security-Policy",
    `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src 'self'; font-src 'self'; ` +
      "base-uri 'none'; frame-ancestors 'none'",
  );
  all.set("X-Frame-Options", "DENY");
  all.set("X-Content-Type-Options", "nosniff");
  all.set("Referrer-Policy", "no-referrer");
  if (!all.has("Cache-Control")) all.set("Cache-Control", "no-cache");
  return new Response(document.text, { status, headers: all });
}
