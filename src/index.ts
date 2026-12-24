import { env } from "cloudflare:workers";
import {
  getOAuthApi,
  type OAuthHelpers,
  OAuthProvider,
  type OAuthProviderOptions,
} from "@cloudflare/workers-oauth-provider";
import { authorize } from "./auth/authorize";
import { ALL_SCOPES, TOOL_SCOPES } from "./auth/scopes";
import { deleteOldAccounts, purgeSignIns, wakeLateJobs } from "./cleanup";
import { FONT_FILES, serveFile, svgResponse } from "./files";
import { handleMcp, type McpContext } from "./mcp/handler";
import { landingPage } from "./pages/landing";
import { messagePage } from "./pages/message";
import { sampleSvg } from "./pages/samples";
import type { FontName } from "./posters/text";
import { ACCOUNT_LIFETIME_MS } from "./store/accounts";
import { handleStripeWebhook } from "./stripe";

export { RenderJob } from "./render-job";

type AppEnv = Env & { OAUTH_PROVIDER: OAuthHelpers };

const ONE_DAY = "public, max-age=86400";

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#fff" d="M4 0h24v32H4z"/><path fill="#ff3d14" d="M10 5h18v2H10zm0 4h18v4H10zm0 6h18v8H10z"/><path d="M7 26h14v3H7z"/></svg>`;

function serveAsset(kind: string, name: string): Response | null {
  if (kind === "posters" && name.endsWith(".svg")) {
    const sample = sampleSvg(name.slice(0, -4));
    return sample && svgResponse(sample.svg, sample.brief.style, { "Cache-Control": ONE_DAY });
  }
  const font = name.replace(/\.woff2$/, "");
  if (kind === "fonts" && Object.hasOwn(FONT_FILES, font)) {
    return new Response(FONT_FILES[font as FontName], {
      headers: { "Content-Type": "font/woff2", "Cache-Control": ONE_DAY },
    });
  }
  return null;
}

/** Everything except /mcp, /token, /register and the metadata documents, which the OAuth library owns. */
async function handlePages(request: Request, env: AppEnv): Promise<Response> {
  const url = new URL(request.url);
  const now = Date.now();
  if (url.pathname === "/authorize") return authorize(request, env, now);
  if (url.pathname === "/stripe/webhook") return handleStripeWebhook(request, env, now);

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  if (url.pathname === "/") return landingPage(env.PUBLIC_URL);
  if (url.pathname.startsWith("/files/")) return serveFile(url, env, now);
  if (url.pathname === "/icon.svg") {
    return new Response(ICON, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": ONE_DAY } });
  }
  if (url.pathname === "/paid") {
    return messagePage(200, "Payment received", [
      "The credits arrive within a few seconds. Go back to your assistant and carry on.",
    ]);
  }
  const [, kind = "", name = ""] = url.pathname.split("/");
  return (
    serveAsset(kind, name) ??
    messagePage(404, "There is nothing here", ["The poster connector starts at the address /."])
  );
}

const options: OAuthProviderOptions<Env> = {
  apiRoute: "/mcp",
  apiHandler: { fetch: (request, env, ctx) => handleMcp(request, env as AppEnv, ctx as McpContext) },
  defaultHandler: { fetch: (request, env) => handlePages(request, env as AppEnv) },
  authorizeEndpoint: "/authorize",
  tokenEndpoint: "/token",
  clientRegistrationEndpoint: "/register",
  clientIdMetadataDocumentEnabled: true,
  scopesSupported: ALL_SCOPES,
  // Both, because a connection that cannot render is of no use. A client may still ask for less.
  requiredScopes: TOOL_SCOPES,
  refreshTokenTTL: ACCOUNT_LIFETIME_MS / 1000,
  resourceMetadata: {
    resource: `${env.PUBLIC_URL}/mcp`,
    authorization_servers: [env.PUBLIC_URL],
    resource_name: "Poster connector",
  },
};

const provider = new OAuthProvider<Env>(options);

/** The sign-in endpoints work without an account, so they are limited by address. */
async function isLimited(request: Request, env: Env): Promise<boolean> {
  const { pathname } = new URL(request.url);
  if (pathname !== "/register" && pathname !== "/authorize") return false;
  const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
  const { success } = await env.SIGN_IN_LIMIT.limit({ key: `${pathname} ${address}` });
  return !success;
}

export default {
  async fetch(request, env, ctx) {
    if (await isLimited(request, env)) {
      return new Response("Too many requests. Wait a minute.", { status: 429, headers: { "Retry-After": "60" } });
    }
    return provider.fetch(request, env, ctx);
  },

  async scheduled(controller, env) {
    await wakeLateJobs(env, controller.scheduledTime);
    const oauth = getOAuthApi(options, env);
    const deleted = await deleteOldAccounts(env.DB, oauth, controller.scheduledTime);
    await purgeSignIns(oauth);
    console.log(`Deleted ${deleted} old demo accounts`);
  },
} satisfies ExportedHandler<Env>;
