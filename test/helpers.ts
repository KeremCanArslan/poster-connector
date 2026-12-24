import { runDurableObjectAlarm } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { Client, type ClientOptions, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect } from "vitest";
import type { RenderOutput } from "../src/mcp/schemas";

export const ORIGIN = "https://posters.test";
export const REDIRECT = "https://assistant.test/callback";
export const READ = "posters:read";
export const WRITE = "posters:write";

/** One browser: its own address and cookie jar. Redirects are returned, not followed. */
export class Browser {
  private readonly cookies = new Map<string, string>();
  private readonly address = crypto.randomUUID();

  async fetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const request = new Request(input, { redirect: "manual", ...init });
    request.headers.set("CF-Connecting-IP", this.address);
    if (this.cookies.size > 0) {
      request.headers.set("Cookie", [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "));
    }
    const response = await exports.default.fetch(request);
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ""] = cookie.split(";");
      const split = pair.indexOf("=");
      if (/max-age=0/i.test(cookie)) this.cookies.delete(pair.slice(0, split));
      else this.cookies.set(pair.slice(0, split), pair.slice(split + 1));
    }
    return response;
  }
}

export async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

export async function register(browser: Browser, metadata: Record<string, unknown> = {}) {
  const response = await browser.fetch(`${ORIGIN}/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Test assistant",
      redirect_uris: [REDIRECT],
      token_endpoint_auth_method: "none",
      ...metadata,
    }),
  });
  expect(response.status).toBe(201);
  return response.json<{ client_id: string; client_secret?: string }>();
}

export const VERIFIER = "a-code-verifier-that-is-long-enough-for-the-specification";

export async function authorizeUrl(clientId: string, changes: Record<string, string | null> = {}): Promise<URL> {
  const url = new URL("/authorize", ORIGIN);
  const query = {
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    scope: `${READ} ${WRITE}`,
    state: "some-state",
    code_challenge: await s256(VERIFIER),
    code_challenge_method: "S256",
    resource: `${ORIGIN}/mcp`,
    ...changes,
  };
  for (const [name, value] of Object.entries(query)) if (value !== null) url.searchParams.set(name, value);
  return url;
}

export const handleIn = (html: string) => /name="handle" value="([^"]+)"/.exec(html)?.[1] ?? "";

export const decide = (browser: Browser, handle: string, decision: "allow" | "deny") =>
  browser.fetch(`${ORIGIN}/authorize`, { method: "POST", body: new URLSearchParams({ handle, decision }) });

/** Opens the consent page, answers it and returns the address the browser is sent to. */
export async function consent(browser: Browser, url: URL, decision: "allow" | "deny" = "allow"): Promise<URL> {
  const page = await browser.fetch(url);
  expect(page.status).toBe(200);
  const response = await decide(browser, handleIn(await page.text()), decision);
  expect(response.status).toBe(302);
  return new URL(response.headers.get("Location") ?? "");
}

export const requestToken = (browser: Browser, body: Record<string, string>) =>
  browser.fetch(`${ORIGIN}/token`, { method: "POST", body: new URLSearchParams(body) });

export const exchangeCode = (browser: Browser, clientId: string, code: string, changes: Record<string, string> = {}) =>
  requestToken(browser, {
    grant_type: "authorization_code",
    client_id: clientId,
    redirect_uri: REDIRECT,
    code,
    code_verifier: VERIFIER,
    ...changes,
  });

export interface Tokens {
  access_token: string;
  refresh_token: string;
}

export async function signIn(browser = new Browser(), scope = `${READ} ${WRITE}`) {
  const { client_id: clientId } = await register(browser);
  const callback = await consent(browser, await authorizeUrl(clientId, { scope }));
  const response = await exchangeCode(browser, clientId, callback.searchParams.get("code") ?? "");
  expect(response.status).toBe(200);
  return { browser, clientId, tokens: await response.json<Tokens>() };
}

export const postMcp = (accessToken: string, body: unknown, headers: Record<string, string> = {}) =>
  exports.default.fetch(`${ORIGIN}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });

export async function connect(accessToken: string, options?: ClientOptions): Promise<Client> {
  const client = new Client({ name: "test", version: "1.0.0" }, options);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
      fetch: (input, init) => exports.default.fetch(new Request(input, init)),
      requestInit: { headers: { Authorization: `Bearer ${accessToken}` } },
    }),
  );
  return client;
}

/** A signed-in client on a new account. */
export async function newClient(): Promise<Client> {
  return connect((await signIn()).tokens.access_token);
}

export async function call<T = Record<string, unknown>>(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ data: T; text: string; isError: boolean }> {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content;
  return {
    data: result.structuredContent as T,
    text: first?.type === "text" ? first.text : "",
    isError: result.isError === true,
  };
}

export async function createBrief(client: Client, changes: Record<string, unknown> = {}): Promise<string> {
  const { data } = await call<{ brief_id: string }>(client, "create_brief", {
    title: "Harbour Swim",
    language: "en",
    style: "signal",
    ...changes,
  });
  return data.brief_id;
}

/** Runs the alarms of a job until its render is over, then returns what get_render says. */
export async function finishRender(client: Client, renderId: string): Promise<RenderOutput> {
  const job = env.RENDER_JOB.getByName(renderId);
  for (let step = 0; step < 20; step++) {
    const { data } = await call<RenderOutput>(client, "get_render", { render_id: renderId });
    if (data.status === "done" || data.status === "failed") return data;
    if (!(await runDurableObjectAlarm(job))) await scheduler.wait(20);
  }
  throw new Error(`Render ${renderId} did not finish`);
}
