# Poster connector

A remote MCP server that lets ChatGPT, Claude and Grok make event posters. You ask your assistant for a poster, the assistant writes the words, and this server lays them out in one of three styles and up to four sizes. Progress and the finished poster appear inside the chat, with download links.

There is no AI model behind the server. The assistant writes the copy, the server does the typesetting: it measures the text with the widths of the real fonts, breaks and fits the lines, and returns SVG files with the fonts embedded.

![The in-chat view with a finished poster](docs/in-chat.png)

## Connect it

The connector address is the address of the server followed by `/mcp`. Add it as a custom connector and sign in when the assistant asks. The start page of the server shows the address and the steps for ChatGPT, Claude and Grok.

There is no password. Allowing the connection creates a demo account with five credits, and one render costs one credit. Then ask, for example: "Make a poster for our Saturday jazz night, 9 January, 21.30, Kadıköy. Something quiet and dark."

## Run it locally

You need Node 22.19 or newer. No Cloudflare account is needed.

```sh
npm ci
npm run dev
```

The server runs at http://localhost:8787. The first start creates `.dev.vars` with local values and sets up a local database. Claude Code can connect to it directly:

```sh
claude mcp add --transport http poster-connector http://localhost:8787/mcp
```

Assistants on the web cannot reach your computer. For those, put a tunnel in front of the server and set `PUBLIC_URL` in `.dev.vars` to the tunnel address.

## Run the tests

```sh
npm run check
```

This checks the types, runs the linter, builds the in-chat view and runs the tests. The tests run in the Workers runtime and go through the public HTTP address where they can, with the MCP SDK's own client and its OAuth code.

## How a request travels

```
assistant
  |  POST /mcp with an access token
  v
OAuth library        no valid token: 401 that says where to sign in
  v
src/mcp/handler.ts   origin, rate limit, account, permission for the tool
  v
src/mcp/server.ts    start_render takes one credit and saves the job in D1
  |                  the answer goes back at once with status "queued"
  v
src/render-job.ts    a Durable Object alarm renders one format, then sets the next
  v
get_render           called by the in-chat view every two seconds, or by the
                     assistant. Returns signed links that work for one hour
```

## Four decisions

**A library does the OAuth.** Registration, codes, tokens and metadata come from `@cloudflare/workers-oauth-provider`. This project owns the consent page and the step that decides who is signing in. That step is the function `identify` in `src/auth/account.ts`. A real product would put its login there.

**Credits are a ledger.** There is no balance column. Every change is a row, and the balance is the sum. Taking a credit is one conditional `INSERT`, so parallel calls cannot spend more than there is. A unique key on reason and reference means that a repeated webhook or refund adds nothing.

**Each format has its own alarm.** A format that fails is tried again alone, after 2 and then 8 seconds, and the finished ones are not rendered again. If it fails a third time, the whole render fails and the credit goes back once. The state is in the database, so an alarm that runs twice changes nothing.

**Text comes first.** Every tool result is complete as text, with the links in it. The in-chat view uses the same results and adds the preview, so a client that cannot show the view loses no function.

## Limits

- Accounts are for the demo. They are tied to a cookie in one browser and are deleted with their posters in the first nightly clean-up after 7 days. App registrations belong to no account and expire after 90 days unless the app is still in use.
- It makes files. It does not publish or send them anywhere.
- The files are SVG. Most social networks want PNG or JPEG, so export them first.
- Payments are off unless both the Stripe key and the webhook secret are set. Then `buy_credits` returns a Checkout link.
- The fonts cover Latin and Latin Extended. Text in other scripts is refused with a message that names the characters.

## What was checked

The tests cover the OAuth flow and its refusals, three protocol versions, parallel spending, retries and refunds, the webhook, file links and text fitting. The in-chat view was run against the local server in a small test host in Chrome, built with the host side of the MCP Apps SDK.

Clients that were tried against the local server on 24 December 2026:

- MCP Inspector 2.20.0: sign-in, all six tools and the resource with the view.
- Claude Code 2.1.357: sign-in with its client metadata document, and a poster from one plain sentence.

Not tried yet: ChatGPT, claude.ai and Grok, which need a public address, and a real Stripe payment.

## Licence

The code is under the [MIT licence](LICENSE). The fonts are under the SIL Open Font License, with the licence texts next to them in `fonts/`.
