import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
  type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { consentPage } from "../pages/consent";
import { messagePage } from "../pages/message";
import { identify, knownAccount } from "./account";
import { ALL_SCOPES, TOOL_SCOPES } from "./scopes";

type AuthorizeEnv = Env & { OAUTH_PROVIDER: OAuthHelpers };

const redirect = (location: string, headers = new Headers()) => {
  headers.set("Location", location);
  return new Response(null, { status: 302, headers });
};

async function showConsent(request: Request, env: AuthorizeEnv): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const authRequest = await oauth.parseAuthRequest(request);
  // The library only insists on a challenge for clients without a secret. OAuth 2.1 wants it from everyone.
  if (!authRequest.codeChallenge || authRequest.codeChallengeMethod !== "S256") {
    return redirect(authorizationErrorRedirect(authRequest, "invalid_request", "PKCE with S256 is required"));
  }
  const requested = authRequest.scope.filter((scope) => ALL_SCOPES.includes(scope));
  if (authRequest.scope.length > 0 && !requested.some((scope) => TOOL_SCOPES.includes(scope))) {
    return redirect(authorizationErrorRedirect(authRequest, "invalid_scope", "None of these scopes is known here"));
  }
  authRequest.scope = requested.length > 0 ? requested : TOOL_SCOPES;

  const details = await oauth.describeConsent(authRequest);
  const returning = (await knownAccount(request, env)) !== null;
  const consent = await oauth.beginConsent(authRequest);
  return consentPage(details, { handle: consent.handle, returning, headers: consent.headers });
}

async function decide(request: Request, env: AuthorizeEnv, now: number): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData().catch(() => null);
  if (!form) return messagePage(400, "This sign-in cannot continue", ["The form arrived damaged. Nothing was shared."]);
  const handle = String(form.get("handle") ?? "");
  if (form.get("decision") !== "allow") {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const approved = await oauth.approveConsent(request, handle);
  const { accountId, cookie } = await identify(request, env, now);
  const { redirectTo } = await oauth.completeAuthorization({
    request: approved.request,
    userId: accountId,
    metadata: {},
    scope: approved.request.scope,
    props: { accountId },
  });
  approved.headers.append("Set-Cookie", cookie);
  return redirect(redirectTo, approved.headers);
}

export async function authorize(request: Request, env: AuthorizeEnv, now: number): Promise<Response> {
  try {
    if (request.method === "GET") return await showConsent(request, env);
    if (request.method === "POST") return await decide(request, env, now);
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
  } catch (error) {
    // redirectTo is only set once the client and its redirect address are known to be genuine.
    if (error instanceof AuthorizationError && error.redirectTo) return redirect(error.redirectTo);
    if (error instanceof AuthorizationError) {
      return messagePage(400, "This sign-in cannot continue", [
        `${error.description.replace(/\.$/, "")}.`,
        "Nothing was shared. Go back to your assistant and connect again.",
      ]);
    }
    if (error instanceof CimdFetchError) {
      console.warn(`Client metadata at ${error.metadataUrl} could not be read: ${error.detail}`);
      return messagePage(400, "This app could not be checked", [
        "Its description could not be read from the address it gave. Nothing was shared.",
        "Try again in a few minutes.",
      ]);
    }
    throw error;
  }
}
