import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sign } from "../src/signing";
import { createAccount } from "../src/store/accounts";
import {
  authorizeUrl,
  Browser,
  call,
  connect,
  consent,
  createBrief,
  decide,
  exchangeCode,
  handleIn,
  ORIGIN,
  postMcp,
  READ,
  REDIRECT,
  register,
  requestToken,
  signIn,
  type Tokens,
  VERIFIER,
  WRITE,
} from "./helpers";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function newClientId(browser: Browser, metadata?: Record<string, unknown>) {
  return (await register(browser, metadata)).client_id;
}

async function codeFor(browser: Browser, clientId: string): Promise<string> {
  return (await consent(browser, await authorizeUrl(clientId))).searchParams.get("code") ?? "";
}

describe("consent page", () => {
  it("shows who asks, where the answer goes and what is asked for", async () => {
    const browser = new Browser();
    const clientId = await newClientId(browser, { client_name: '<script>alert("x")</script>' });
    const page = await browser.fetch(await authorizeUrl(clientId));
    const html = await page.text();
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("<strong>assistant.test</strong>");
    expect(html).toContain("render posters with your credits");
    expect(html).toContain("Stay connected until the demo account is deleted");
    expect(html).not.toContain("runs on your own computer");
    expect(page.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(page.headers.get("X-Frame-Options")).toBe("DENY");
    expect(page.headers.get("Cache-Control")).toContain("no-store");
  });

  it.each(["localhost", "127.0.0.1"])("warns about %s and accepts any port there", async (host) => {
    const browser = new Browser();
    const clientId = await newClientId(browser, { redirect_uris: [`http://${host}/callback`] });
    const redirect = `http://${host}:49231/callback`;
    const url = await authorizeUrl(clientId, { redirect_uri: redirect });
    expect(await (await browser.fetch(url)).text()).toContain("runs on your own computer");
    const callback = await consent(browser, url);
    expect(callback.origin + callback.pathname).toBe(redirect);
    const code = callback.searchParams.get("code") ?? "";
    expect((await exchangeCode(browser, clientId, code, { redirect_uri: redirect })).status).toBe(200);
  });

  it("gives the same account to every assistant in one browser", async () => {
    const browser = new Browser();
    const first = await connect((await signIn(browser)).tokens.access_token);
    const briefId = await createBrief(first);
    const second = await connect((await signIn(browser)).tokens.access_token);
    const started = await call(second, "start_render", { brief_id: briefId, formats: ["square"] });
    expect(started.isError).toBe(false);
  });

  it("only trusts an account cookie with its own signature", async () => {
    const url = await authorizeUrl(await newClientId(new Browser()));
    const accountId = await createAccount(env.DB, Date.now());
    const pageFor = async (signature: string) => {
      const headers = { Cookie: `__Host-account=${accountId}.${signature}` };
      return (await new Browser().fetch(url, { headers })).text();
    };
    expect(await pageFor(await sign(env.SIGNING_SECRET, "account", accountId))).toContain("already has a demo account");
    for (const wrong of ["A".repeat(43), await sign(env.SIGNING_SECRET, "file", accountId)]) {
      expect(await pageFor(wrong)).toContain("Allow creates a demo account");
    }
  });
});

describe("a client that is named by its metadata address", () => {
  const clientId = "https://assistant.test/client.json";

  it("signs in without registering and is shown with its domain", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({
        client_id: clientId,
        client_name: "Test assistant",
        redirect_uris: [REDIRECT],
        token_endpoint_auth_method: "none",
      }),
    );
    const browser = new Browser();
    const url = await authorizeUrl(clientId);
    expect(await (await browser.fetch(url)).text()).toContain("<strong>assistant.test</strong>");
    const callback = await consent(browser, url);
    const response = await exchangeCode(browser, clientId, callback.searchParams.get("code") ?? "");
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalled();
  });

  it("is refused with a readable page when the address does not answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("gone", { status: 404 }));
    const response = await new Browser().fetch(await authorizeUrl("https://missing.test/client.json"));
    expect(response.status).toBe(400);
    expect(response.headers.get("Location")).toBeNull();
    expect(await response.text()).toContain("This app could not be checked");
  });
});

describe("refusals", () => {
  it("refuses a wrong code verifier", async () => {
    const browser = new Browser();
    const clientId = await newClientId(browser);
    const response = await exchangeCode(browser, clientId, await codeFor(browser, clientId), {
      code_verifier: `${VERIFIER}-wrong`,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_grant" });
  });

  it("refuses a code that was used before", async () => {
    const browser = new Browser();
    const clientId = await newClientId(browser);
    const code = await codeFor(browser, clientId);
    expect((await exchangeCode(browser, clientId, code)).status).toBe(200);
    const again = await exchangeCode(browser, clientId, code);
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ error: "invalid_grant" });
  });

  it.each([
    ["missing challenge, public client", "none", { code_challenge: null, code_challenge_method: null }],
    ["plain challenge, public client", "none", { code_challenge: VERIFIER, code_challenge_method: "plain" }],
    [
      "missing challenge, client with a secret",
      "client_secret_post",
      { code_challenge: null, code_challenge_method: null },
    ],
    [
      "plain challenge, client with a secret",
      "client_secret_post",
      { code_challenge: VERIFIER, code_challenge_method: "plain" },
    ],
  ])("refuses a %s", async (_name, method, changes) => {
    const browser = new Browser();
    const clientId = await newClientId(browser, { token_endpoint_auth_method: method });
    const response = await browser.fetch(await authorizeUrl(clientId, changes));
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("Location") ?? "");
    expect(location.origin + location.pathname).toBe(REDIRECT);
    expect(location.searchParams.get("error")).toBe("invalid_request");
    expect(location.searchParams.get("state")).toBe("some-state");
    expect(location.searchParams.get("code")).toBeNull();
  });

  it("does not redirect to an address that was not registered", async () => {
    const browser = new Browser();
    const clientId = await newClientId(browser);
    const response = await browser.fetch(await authorizeUrl(clientId, { redirect_uri: "https://evil.test/callback" }));
    expect(response.status).toBe(400);
    expect(response.headers.get("Location")).toBeNull();
  });

  it("refuses a decision with an altered or missing form value, or from another browser", async () => {
    const browser = new Browser();
    const url = await authorizeUrl(await newClientId(browser));
    const handle = handleIn(await (await browser.fetch(url)).text());
    for (const [who, value] of [
      [browser, `${handle}x`],
      [browser, ""],
      [new Browser(), handle],
    ] as const) {
      const response = await decide(who, value, "allow");
      expect(response.status).toBe(400);
      expect(response.headers.get("Location")).toBeNull();
    }
  });

  it("returns access_denied after Deny", async () => {
    const browser = new Browser();
    const callback = await consent(browser, await authorizeUrl(await newClientId(browser)), "deny");
    expect(callback.searchParams.get("error")).toBe("access_denied");
    expect(callback.searchParams.get("state")).toBe("some-state");
    expect(callback.searchParams.get("iss")).toBe(ORIGIN);
    expect(callback.searchParams.get("code")).toBeNull();
  });

  it("refuses scopes it does not know", async () => {
    const browser = new Browser();
    const response = await browser.fetch(await authorizeUrl(await newClientId(browser), { scope: "admin" }));
    expect(new URL(response.headers.get("Location") ?? "").searchParams.get("error")).toBe("invalid_scope");
  });

  it("does not issue a token for another resource", async () => {
    const browser = new Browser();
    const clientId = await newClientId(browser);
    const other = await browser.fetch(await authorizeUrl(clientId, { resource: "https://other.test/mcp" }));
    expect(new URL(other.headers.get("Location") ?? "").searchParams.get("error")).toBe("invalid_target");
    const swapped = await exchangeCode(browser, clientId, await codeFor(browser, clientId), {
      resource: "https://other.test/mcp",
    });
    expect(swapped.status).toBe(400);
    expect(await swapped.json()).toMatchObject({ error: "invalid_target" });
  });

  it("does not accept a token at an address it was not issued for", async () => {
    const { tokens } = await signIn();
    const response = await exports.default.fetch("https://other.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    expect(response.status).toBe(401);
  });

  it("refuses an expired token", async () => {
    const { tokens } = await signIn();
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    expect((await postMcp(tokens.access_token, list)).status).toBe(200);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61 * 60 * 1000 });
    const response = await postMcp(tokens.access_token, list);
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');
  });

  it.each([
    ["read-only", READ, WRITE, ["create_brief", "start_render", "buy_credits"], "get_credits"],
    ["write-only", WRITE, READ, ["get_render", "list_renders", "get_credits"], "create_brief"],
  ])("stops a %s token before any other tool runs", async (_name, granted, missing, refused, allowed) => {
    const { tokens } = await signIn(new Browser(), granted);
    const callTool = (name: string) => ({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: {} },
    });
    for (const name of refused) {
      for (const body of [callTool(name), [callTool(allowed), callTool(name)]]) {
        const response = await postMcp(tokens.access_token, body);
        expect(response.status).toBe(403);
        const challenge = response.headers.get("WWW-Authenticate");
        expect(challenge).toContain('error="insufficient_scope"');
        expect(challenge).toContain(`This tool needs the ${missing} permission.`);
      }
    }
    expect((await postMcp(tokens.access_token, callTool(allowed))).status).toBe(200);
    expect((await postMcp(tokens.access_token, callTool("constructor"))).status).toBe(200);
  });

  it("refuses requests from unknown websites, damaged and oversized bodies", async () => {
    const { tokens } = await signIn();
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    expect((await postMcp(tokens.access_token, list, { Origin: "https://evil.test" })).status).toBe(403);
    expect((await postMcp(tokens.access_token, list, { Origin: "https://claude.ai" })).status).toBe(200);
    expect((await postMcp(tokens.access_token, { ...list, padding: "x".repeat(70_000) })).status).toBe(413);
    const damaged = await exports.default.fetch(`${ORIGIN}/mcp`, {
      method: "POST",
      headers: { Authorization: `Bearer ${tokens.access_token}`, "Content-Type": "application/json" },
      body: "{",
    });
    expect(damaged.status).toBe(400);
  });
});

describe("refresh", () => {
  const refresh = (browser: Browser, clientId: string, token: string) =>
    requestToken(browser, { grant_type: "refresh_token", client_id: clientId, refresh_token: token });

  it("hands out a working new pair and retires the old refresh token", async () => {
    const { browser, clientId, tokens: first } = await signIn();
    const response = await refresh(browser, clientId, first.refresh_token);
    expect(response.status).toBe(200);
    const second = await response.json<Tokens>();
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect((await call(await connect(second.access_token), "get_credits")).data).toMatchObject({ balance: 5 });

    // The old token survives until the new one is used, in case the answer above got lost on its way.
    expect((await refresh(browser, clientId, second.refresh_token)).status).toBe(200);
    const reused = await refresh(browser, clientId, first.refresh_token);
    expect(reused.status).toBe(400);
    expect(await reused.json()).toMatchObject({ error: "invalid_grant" });
  });
});

describe("rate limits", () => {
  /** Sends one more request than two periods allow, so that a new period in between changes nothing. */
  async function statusesOf(send: () => Promise<Response>, limit: number): Promise<number[]> {
    const statuses: number[] = [];
    while (statuses.length <= limit * 2 && statuses.at(-1) !== 429) {
      const response = await send();
      await response.body?.cancel();
      statuses.push(response.status);
    }
    return statuses;
  }

  it.each(["/authorize", "/register"])("limits %s for one address", async (path) => {
    const browser = new Browser();
    const method = path === "/register" ? "POST" : "GET";
    const statuses = await statusesOf(() => browser.fetch(ORIGIN + path, { method }), 30);
    expect(statuses.length).toBeGreaterThan(30);
    expect(statuses[0]).toBe(400);
    expect(statuses.at(-1)).toBe(429);
    expect((await new Browser().fetch(ORIGIN + path, { method })).status).toBe(400);
  });

  it("limits /mcp for one account", async () => {
    const [busy, other] = [await signIn(), await signIn()];
    const ping = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const statuses = await statusesOf(() => postMcp(busy.tokens.access_token, ping), 120);
    expect(statuses.length).toBeGreaterThan(120);
    expect(statuses[0]).toBe(200);
    expect(statuses.at(-1)).toBe(429);
    expect((await postMcp(other.tokens.access_token, ping)).status).toBe(200);
  }, 60_000);
});
