import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { sign, verify } from "../signing";
import { ACCOUNT_LIFETIME_MS, accountCreatedAt, createAccount } from "../store/accounts";

const COOKIE = "__Host-account";

/** The demo account this browser used before, if it still exists. */
export async function knownAccount(request: Request, env: Env): Promise<string | null> {
  const cookies = request.headers.get("Cookie") ?? "";
  const value = cookies
    .split(/;\s*/)
    .find((cookie) => cookie.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  const [id, signature] = value?.split(".") ?? [];
  if (!id || !signature || !(await verify(env.SIGNING_SECRET, "account", id, signature))) return null;
  return (await accountCreatedAt(env.DB, id)) === null ? null : id;
}

/**
 * Decides whose account the assistant gets. This demo has no login: the browser keeps its random
 * account in a signed cookie. A real product replaces this function with its own login.
 */
export async function identify(
  request: Request,
  env: Env,
  now: number,
): Promise<{ accountId: string; cookie: string }> {
  const accountId = (await knownAccount(request, env)) ?? (await createAccount(env.DB, now));
  const signature = await sign(env.SIGNING_SECRET, "account", accountId);
  const cookie = [
    `${COOKIE}=${accountId}.${signature}`,
    "Path=/",
    `Max-Age=${ACCOUNT_LIFETIME_MS / 1000}`,
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ].join("; ");
  return { accountId, cookie };
}

/** Ends every connection of an account. */
export async function revokeAccess(oauth: OAuthHelpers, accountId: string): Promise<void> {
  const { items } = await oauth.listUserGrants(accountId);
  await Promise.all(items.map((grant) => oauth.revokeGrant(grant.id, accountId)));
}
