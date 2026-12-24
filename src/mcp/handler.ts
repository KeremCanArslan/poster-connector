import { insufficientScope, type OAuthHelpers, type OAuthResourceContext } from "@cloudflare/workers-oauth-provider";
import {
  bearerAuthChallengeResponse,
  createMcpHandler,
  localhostAllowedOrigins,
  OAuthError,
  OAuthErrorCode,
  originValidationResponse,
  readRequestBody,
} from "@modelcontextprotocol/server";
import { revokeAccess } from "../auth/account";
import { isToolName, SCOPE_OF_TOOL, TOOL_SCOPES } from "../auth/scopes";
import { accountCreatedAt } from "../store/accounts";
import { buildServer } from "./server";

export type McpContext = OAuthResourceContext<{ accountId: string }>;

const MAX_BODY_BYTES = 64 * 1024;

// Assistants call from their servers and usually send no Origin. These are the ones they may send.
const ASSISTANT_HOSTS = [
  "chatgpt.com",
  "openai.com",
  "claude.ai",
  "claude.com",
  "anthropic.com",
  "api.anthropic.com",
  "grok.com",
  "x.ai",
  "api.x.ai",
];

const rpcError = (status: number, code: number, message: string, headers?: Record<string, string>) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers });

/** The first permission that a tool call in the body needs and the token lacks. Older clients may send a batch. */
function missingScope(body: unknown, granted: string[]): string | undefined {
  const messages: unknown[] = Array.isArray(body) ? body : [body];
  return messages
    .map((message) => (message ?? {}) as { method?: unknown; params?: { name?: unknown } })
    .filter(({ method }) => method === "tools/call")
    .map(({ params }) => params?.name)
    .filter(isToolName)
    .map((name) => SCOPE_OF_TOOL[name])
    .find((scope) => !granted.includes(scope));
}

/** Runs after the OAuth library accepted the access token. */
export async function handleMcp(
  request: Request,
  env: Env & { OAUTH_PROVIDER: OAuthHelpers },
  ctx: McpContext,
): Promise<Response> {
  const origins = [new URL(env.PUBLIC_URL).hostname, ...localhostAllowedOrigins(), ...ASSISTANT_HOSTS];
  const badOrigin = originValidationResponse(request, origins);
  if (badOrigin) {
    console.warn(`Refused a request from origin ${request.headers.get("Origin")}`);
    return badOrigin;
  }

  const { accountId } = ctx.props;
  const { success } = await env.MCP_LIMIT.limit({ key: accountId });
  if (!success) return rpcError(429, -32000, "Too many requests. Wait a minute.", { "Retry-After": "60" });

  if ((await accountCreatedAt(env.DB, accountId)) === null) {
    await revokeAccess(env.OAUTH_PROVIDER, accountId);
    return bearerAuthChallengeResponse(
      new OAuthError(OAuthErrorCode.InvalidToken, "This demo account was deleted. Connect again to get a new one."),
      {
        requiredScopes: TOOL_SCOPES,
        resourceMetadataUrl: `${env.PUBLIC_URL}/.well-known/oauth-protected-resource/mcp`,
      },
    );
  }

  let parsedBody: unknown;
  if (request.method === "POST") {
    const body = await readRequestBody(request, MAX_BODY_BYTES);
    if (body.tooLarge) return rpcError(413, -32600, "The request is too large.");
    try {
      parsedBody = JSON.parse(body.text);
    } catch {
      return rpcError(400, -32700, "The request is not valid JSON.");
    }
    const missing = missingScope(parsedBody, ctx.auth.scope);
    if (missing) return insufficientScope(ctx.auth, TOOL_SCOPES, `This tool needs the ${missing} permission.`);
  }

  const handler = createMcpHandler(() => buildServer(env, accountId));
  return handler.fetch(request, { parsedBody });
}
