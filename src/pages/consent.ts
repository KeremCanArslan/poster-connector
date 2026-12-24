import type { ConsentDescription } from "@cloudflare/workers-oauth-provider";
import { READ, WRITE } from "../auth/scopes";
import { ACCOUNT_LIFETIME_DAYS } from "../store/accounts";
import { html, page } from "./layout";

const PERMISSIONS = {
  [READ]: "See your posters, their download links and your credits",
  [WRITE]: "Write briefs, render posters with your credits and prepare credit purchases for you to pay",
};

const STYLE = `
main { max-width: 44rem; margin: 0 auto; background: #fff; min-height: 100vh; min-height: 100dvh; padding: clamp(1.75rem, 6vw, 4rem) clamp(1.25rem, 6vw, 4rem); }
h1 { font-size: clamp(2rem, 1.4rem + 2.8vw, 3.25rem); overflow-wrap: anywhere; }
h2 { font-size: 1.125rem; margin: 2.25rem 0 0.75rem; }
dl { display: grid; grid-template-columns: 8.5rem 1fr; gap: 0.5rem 1rem; margin-top: 2rem; padding-top: 1rem; border-top: 3px solid var(--ink); }
dt { color: var(--soft); }
dd { overflow-wrap: anywhere; }
ul { padding-left: 1.2rem; }
li + li { margin-top: 0.35rem; }
.warning { margin-top: 1.5rem; padding: 1rem 1.25rem; background: var(--signal); }
.warning strong { display: block; }
.note { margin-top: 2rem; color: var(--soft); }
form { display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 2rem; }
form button { flex: 1 1 10rem; }
button.deny { background: #fff; color: var(--ink); }
button.deny:hover { background: #eee; border-color: var(--ink); }
@media (max-width: 26rem) { dl { grid-template-columns: 1fr; gap: 0; } dd + dt { margin-top: 0.75rem; } }
`;

interface ConsentOptions {
  handle: string;
  /** Whether this browser already has a demo account. */
  returning: boolean;
  headers: Headers;
}

/** Everything in `client` was chosen by whoever is asking, so it is shown as plain text only. */
export function consentPage(client: ConsentDescription, { handle, returning, headers }: ConsentOptions): Response {
  const asked = ([READ, WRITE] as const).filter((scope) => client.scope.includes(scope));
  return page({
    title: "Allow access? | Poster connector",
    style: STYLE,
    headers,
    body: html`<main>
<h1>Let ${client.clientName} make posters for you?</h1>
<dl>
<dt>App</dt>
<dd><strong>${client.clientName}</strong></dd>
<dt>Published by</dt>
<dd>${client.clientDomain ? html`<strong>${client.clientDomain}</strong>` : "Not verified. The app chose its own name."}</dd>
<dt>Sends you to</dt>
<dd><strong>${client.redirectHost}</strong></dd>
</dl>
${
  client.redirectIsLoopback
    ? html`<p class="warning"><strong>This app runs on your own computer.</strong> Any program there could be asking. Continue only if you started this a moment ago.</p>`
    : ""
}
<h2>It will be able to</h2>
<ul>${asked.map((scope) => html`<li>${PERMISSIONS[scope]}</li>`)}
<li>Stay connected until the demo account is deleted</li></ul>
<p class="note">${
      returning
        ? "This browser already has a demo account, and the app will use it."
        : "There is no password. Allow creates a demo account with five credits and remembers it in this browser."
    } The account and its posters are deleted in the first nightly clean-up after ${ACCOUNT_LIFETIME_DAYS}\u00a0days.</p>
<form method="post" action="/authorize">
<input type="hidden" name="handle" value="${handle}">
<button name="decision" value="allow">Allow</button>
<button class="deny" name="decision" value="deny">Deny</button>
</form>
</main>`,
  });
}
