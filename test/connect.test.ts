import { env, exports } from "cloudflare:workers";
import {
  Client,
  type OAuthClientProvider,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import type { RenderOutput } from "../src/mcp/schemas";
import { readResult } from "../view/result";
import {
  Browser,
  call,
  connect,
  consent,
  createBrief,
  finishRender,
  ORIGIN,
  READ,
  REDIRECT,
  signIn,
  WRITE,
} from "./helpers";

const TOOL_SCOPES = {
  create_brief: WRITE,
  start_render: WRITE,
  get_render: READ,
  list_renders: READ,
  get_credits: READ,
  buy_credits: WRITE,
};

/** What an assistant keeps between the steps of the sign-in. */
class Memory implements OAuthClientProvider {
  readonly redirectUrl = REDIRECT;
  readonly clientMetadata = {
    client_name: "Test assistant",
    redirect_uris: [REDIRECT],
    token_endpoint_auth_method: "none",
  };
  authorizationUrl?: URL;
  private client?: StoredOAuthClientInformation;
  private saved?: StoredOAuthTokens;
  private verifier = "";

  clientInformation = () => this.client;
  saveClientInformation = (client: StoredOAuthClientInformation) => {
    this.client = client;
  };
  tokens = () => this.saved;
  saveTokens = (tokens: StoredOAuthTokens) => {
    this.saved = tokens;
  };
  redirectToAuthorization = (url: URL) => {
    this.authorizationUrl = url;
  };
  saveCodeVerifier = (verifier: string) => {
    this.verifier = verifier;
  };
  codeVerifier = () => this.verifier;
}

it("takes a real client from the bare address to a downloaded poster", async () => {
  const browser = new Browser();
  const memory = new Memory();
  const transport = () =>
    new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), {
      authProvider: memory,
      fetch: (input, init) => browser.fetch(new Request(input, init)),
    });

  const first = transport();
  await expect(new Client({ name: "test", version: "1.0.0" }).connect(first)).rejects.toThrow(UnauthorizedError);
  if (!memory.authorizationUrl) throw new Error("The client was not sent to the consent page");
  const callback = await consent(browser, memory.authorizationUrl);
  expect(callback.origin + callback.pathname).toBe(REDIRECT);
  expect(callback.searchParams.get("iss")).toBe(ORIGIN);
  await first.finishAuth(callback.searchParams);

  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(transport());

  const { tools } = await client.listTools();
  expect(tools.map((tool) => tool.name).sort()).toEqual(Object.keys(TOOL_SCOPES).sort());
  for (const tool of tools) {
    expect(tool.title).toBeTruthy();
    expect(tool.description).toBeTruthy();
    expect(tool.outputSchema).toBeTruthy();
    expect(tool.annotations).toMatchObject({
      readOnlyHint: TOOL_SCOPES[tool.name as keyof typeof TOOL_SCOPES] === READ,
      destructiveHint: false,
      openWorldHint: tool.name === "buy_credits",
    });
    expect(tool._meta?.securitySchemes).toEqual([
      { type: "oauth2", scopes: [TOOL_SCOPES[tool.name as keyof typeof TOOL_SCOPES]] },
    ]);
  }

  const briefId = await createBrief(client, { title: "Saturday Jazz Night", style: "nocturne", place: "Kadıköy" });
  const started = await call<RenderOutput>(client, "start_render", { brief_id: briefId, formats: ["square", "a3"] });
  expect(started.data).toMatchObject({ status: "queued", finished: 0, total: 2, files: [] });
  expect(started.text).toContain("4 left");

  const done = await finishRender(client, started.data.render_id);
  expect(done).toMatchObject({ status: "done", finished: 2, total: 2, error: null });
  expect(done.files.map((file) => file.format)).toEqual(["square", "a3"]);
  for (const file of done.files) {
    const poster = await exports.default.fetch(file.url);
    expect(poster.status).toBe(200);
    expect(await poster.text()).toContain("Kadıköy");
  }
  const words = await call(client, "get_render", { render_id: started.data.render_id });
  expect(words.text).toContain("/files/");

  const list = await call<{ renders: { render_id: string }[] }>(client, "list_renders");
  expect(list.data.renders.map((render) => render.render_id)).toEqual([started.data.render_id]);
});

it("serves the in-chat view with a policy that names only this server", async () => {
  const client = await connect((await signIn()).tokens.access_token);
  const { tools } = await client.listTools();
  const uris = tools.filter((tool) => tool._meta?.ui).map((tool) => [tool.name, tool._meta?.ui]);
  expect(uris).toEqual([
    ["start_render", { resourceUri: "ui://poster-connector/render-v1.html" }],
    ["get_render", { resourceUri: "ui://poster-connector/render-v1.html" }],
  ]);
  const { contents } = await client.readResource({ uri: "ui://poster-connector/render-v1.html" });
  expect(contents[0]).toMatchObject({
    mimeType: "text/html;profile=mcp-app",
    _meta: { ui: { csp: { connectDomains: [ORIGIN], resourceDomains: [ORIGIN] } } },
  });
  expect(contents[0]).toHaveProperty("text", expect.stringContaining('<div id="root">'));
});

describe("protocol versions", () => {
  it.each([
    ["2025-06-18", { supportedProtocolVersions: ["2025-06-18"] }],
    ["2025-11-25", { supportedProtocolVersions: ["2025-11-25"] }],
    ["2026-07-28", { versionNegotiation: { mode: { pin: "2026-07-28" } } }],
  ])("serves a %s client", async (version, options) => {
    const client = await connect((await signIn()).tokens.access_token, options);
    expect(client.getNegotiatedProtocolVersion()).toBe(version);
    expect((await client.listTools()).tools).toHaveLength(6);
    const { data } = await call(client, "get_credits");
    expect(data).toMatchObject({ balance: 5, ledger: [{ change: 5, reason: "welcome" }] });
  });
});

describe("tool answers", () => {
  it("says what to do when an id is unknown", async () => {
    const client = await connect((await signIn()).tokens.access_token);
    const render = await call(client, "get_render", { render_id: "nope" });
    expect(render).toMatchObject({ isError: true, text: expect.stringContaining("list_renders") });
    const start = await call(client, "start_render", { brief_id: "nope", formats: ["square"] });
    expect(start).toMatchObject({ isError: true, text: expect.stringContaining("create_brief") });
  });

  it("refuses an empty title and letters the fonts do not have", async () => {
    const client = await connect((await signIn()).tokens.access_token);
    const empty = await call(client, "create_brief", { title: " \n ", language: "en", style: "signal" });
    expect(empty).toMatchObject({ isError: true, text: expect.stringContaining("title is empty") });
    const foreign = await call(client, "create_brief", { title: "Джаз", language: "ru", style: "signal" });
    expect(foreign).toMatchObject({ isError: true, text: expect.stringContaining("Д ж а з") });
  });

  it("takes any language tag and refuses what is not one", async () => {
    const client = await connect((await signIn()).tokens.access_token);
    const brief = (language: string) =>
      call(client, "create_brief", { title: "Harbour Swim", language, style: "signal" });
    expect((await brief("TR-tr")).data).toMatchObject({ language: "tr-TR" });
    for (const language of ["", "tr_TR", "turkish", "x"]) {
      expect(await brief(language)).toMatchObject({
        isError: true,
        text: `"${language}" is not a language tag. Use the BCP 47 tag of the poster text, for example en, tr or de.`,
      });
    }
  });

  it("does not show internal errors", async () => {
    const client = await connect((await signIn()).tokens.access_token);
    await env.DB.prepare("ALTER TABLE credit_ledger RENAME TO away").run();
    const result = await client.callTool({ name: "get_credits", arguments: {} });
    await env.DB.prepare("ALTER TABLE away RENAME TO credit_ledger").run();
    expect(result).toMatchObject({
      isError: true,
      content: [{ text: "The server had a problem and could not finish this. Try again in a moment." }],
    });
    expect(readResult(result, true)).toEqual({ kind: "retry" });
  });
});
