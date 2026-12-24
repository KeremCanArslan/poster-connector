import { ACCOUNT_LIFETIME_DAYS } from "../store/accounts";
import { html, page } from "./layout";
import { SAMPLES, sampleSize } from "./samples";

const SOURCE = "https://github.com/KeremCanArslan/poster-connector";

const STYLE = `
.line { display: inline-block; padding: 0.6rem 0; margin: -0.6rem 0; }
.wrap { padding: 0 clamp(1rem, 4vw, 4rem); }
header.wrap { padding-top: clamp(1.25rem, 3vw, 2.5rem); }
.name { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 2rem; padding-top: 0.75rem; border-top: 3px solid var(--ink); }
h1 { max-width: 11em; font-size: clamp(2.375rem, 1.1rem + 5.4vw, 6rem); margin: clamp(2rem, 5vw, 4.5rem) 0 clamp(1.25rem, 2.5vw, 2rem) -0.01em; }
.lead { max-width: 36em; font-size: clamp(1.125rem, 1rem + 0.5vw, 1.375rem); line-height: 1.45; }
.address { display: flex; flex-wrap: wrap; align-items: stretch; width: fit-content; max-width: 100%; margin-top: clamp(1.5rem, 3vw, 2.25rem); background: #fff; }
.address code { font: inherit; padding: 0.7rem 1.1rem; overflow-wrap: anywhere; flex: 1 1 auto; min-width: 0; align-self: center; }
.address button { flex: 0 0 auto; min-width: 11rem; }
.posters { display: grid; grid-template-columns: 0.7072fr 1fr 0.7072fr; gap: clamp(1rem, 2.2vw, 2.25rem); margin-top: clamp(2.5rem, 6vw, 5.5rem); }
.posters img { display: block; width: 100%; height: auto; }
figcaption { margin-top: 0.9rem; max-width: 30em; color: var(--soft); }
.how { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2.5rem clamp(1.5rem, 4vw, 4rem); margin-top: 1.75rem; }
section { margin-top: clamp(4rem, 9vw, 8rem); }
h2 { font-size: clamp(1.75rem, 1.3rem + 1.8vw, 2.75rem); letter-spacing: -0.025em; line-height: 1.1; }
h3 { font-size: 1.25rem; padding-top: 0.75rem; border-top: 3px solid var(--ink); }
ol { padding-left: 1.3rem; margin: 0.75rem 0 1rem; }
li + li { margin-top: 0.4rem; }
.after { margin-top: 2.5rem; max-width: 34em; }
.kept { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2rem clamp(1.5rem, 4vw, 4rem); }
.kept h2 { grid-column: 1; }
.kept div { grid-column: 2 / 4; max-width: 34em; }
.kept p + p { margin-top: 1rem; }
footer { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.5rem 2rem; margin-top: clamp(4rem, 9vw, 8rem); padding-bottom: 2rem; }
footer p { border-top: 3px solid var(--ink); padding-top: 0.75rem; flex: 1 1 100%; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.25rem 2rem; }
@media (max-width: 48rem) {
  .posters, .how, .kept { grid-template-columns: 1fr; }
  .posters { gap: 2.5rem; }
  .kept h2, .kept div { grid-column: 1; }
  .address button { flex: 1 1 100%; }
}
`;

const SCRIPT = `
const button = document.getElementById("copy");
const address = document.getElementById("address");
const status = document.getElementById("copy-status");
let timer;
button.hidden = false;
button.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(address.textContent);
    status.textContent = button.textContent = "Copied";
  } catch {
    getSelection().selectAllChildren(address);
    status.textContent = button.textContent = "Address selected";
  }
  clearTimeout(timer);
  timer = setTimeout(() => { button.textContent = "Copy address"; status.textContent = ""; }, 2500);
});
`;

const posters = Object.entries(SAMPLES).map(([name, sample]) => {
  const { width, height } = sampleSize(sample);
  const { title, subtitle, dateLine, place } = sample.brief;
  return html`<figure>
<img src="/posters/${name}.svg" width="${Math.round(width)}" height="${Math.round(height)}" alt="Poster: ${[title, subtitle, dateLine, place].join(". ")}.">
<figcaption>“${sample.request}”</figcaption>
</figure>`;
});

export function landingPage(publicUrl: string): Response {
  return page({
    title: "Poster connector for ChatGPT, Claude and Grok",
    description: "Ask your assistant for an event poster. It writes the words, this MCP connector sets the type.",
    style: STYLE,
    script: SCRIPT,
    body: html`<header class="wrap">
<p class="name"><strong>Poster connector</strong> <a class="line" href="${SOURCE}">Source on GitHub</a></p>
<h1>Ask your assistant for an event poster.</h1>
<p class="lead">Poster connector is a remote MCP server for ChatGPT, Claude and Grok: the assistant writes the words, the server sets the type and hands back the poster in up to four sizes.</p>
<div class="address"><code id="address" translate="no">${publicUrl}/mcp</code><button id="copy" type="button" hidden>Copy address</button></div>
<span id="copy-status" class="status" role="status"></span>
</header>
<main class="wrap">
<div class="posters">${posters}</div>
<section>
<h2>Add it to your assistant</h2>
<div class="how">
<div>
<h3>ChatGPT</h3>
<ol>
<li>Open <a href="https://chatgpt.com/plugins">Plugins</a>, select the plus button, then <strong>Add custom MCP server</strong>.</li>
<li>Give it a name and a description and paste the address.</li>
<li>Choose OAuth, read the warning and select <strong>I understand and want to continue</strong>.</li>
<li>Select <strong>Create as a plugin</strong>.</li>
</ol>
<p><a class="line" href="https://developers.openai.com/plugins/deploy/connect-chatgpt">OpenAI’s instructions</a></p>
</div>
<div>
<h3>Claude</h3>
<ol>
<li>Open <a href="https://claude.ai/customize/connectors">Connectors</a>, select <strong>Add</strong>, then <strong>Add custom connector</strong>.</li>
<li>Paste the address and select <strong>Continue</strong>.</li>
<li>Keep OAuth as the sign-in method and select <strong>Add</strong>, then <strong>Connect</strong>.</li>
</ol>
<p><a class="line" href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp">Anthropic’s instructions</a></p>
</div>
<div>
<h3>Grok</h3>
<ol>
<li>Open <a href="https://grok.com/connectors">Connectors</a> and select <strong>New Connector</strong>, then <strong>Custom</strong>.</li>
<li>Paste the address and sign in when asked.</li>
</ol>
<p><a class="line" href="https://docs.x.ai/grok/connectors">Grok’s instructions</a></p>
</div>
</div>
<p class="after">Then ask for a poster in your own words. A new account starts with five credits and every render costs one, in up to four sizes. Where the assistant cannot show the poster in the chat, it gives you links.</p>
</section>
<section class="kept">
<h2>What it keeps</h2>
<div>
<p>There is no password, no e-mail address and no tracking. Your browser keeps a random account number in a cookie. A second cookie protects the sign-in page and lasts ten minutes.</p>
<p>Under that number the server stores the words you put on posters, the posters, the list of credits and which assistants you connected. All of it is deleted in the first nightly clean-up after the account is ${ACCOUNT_LIFETIME_DAYS}\u00a0days old. Download links stop working after one hour.</p>
<p>The registration of an assistant app belongs to no account. It expires after 90\u00a0days unless the app is still in use.</p>
<p>Your conversation stays with your assistant. The server only receives what the assistant sends for a poster, and no AI model runs behind it.</p>
</div>
</section>
</main>
<footer class="wrap"><p><span>The events on this page are invented.</span> <a class="line" href="${SOURCE}">Source code, MIT licence</a></p></footer>`,
  });
}
