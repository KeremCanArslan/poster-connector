import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { revokeAccess } from "./auth/account";
import { STALLED_AFTER_MS, wakeJob } from "./mcp/renders";
import { ACCOUNT_LIFETIME_MS } from "./store/accounts";
import { lateRenders } from "./store/renders";

// Each revocation lists keys, and the free plan allows a limited number of lists a day.
const MAX_REVOKED = 100;
const MAX_PURGE_ROUNDS = 5;
const MAX_WOKEN = 50;

/** Continues jobs whose alarm was lost and that nobody asked about, so that they finish or give the credit back. */
export async function wakeLateJobs(env: Env, now: number): Promise<void> {
  for (const id of await lateRenders(env.DB, now - STALLED_AFTER_MS, MAX_WOKEN)) await wakeJob(env, id);
}

/**
 * Deletes demo accounts that are seven days old. Briefs, renders, files and ledger lines go with them.
 * Connections beyond the limit are refused at /mcp all the same and expire by themselves.
 */
export async function deleteOldAccounts(db: D1Database, oauth: OAuthHelpers, now: number): Promise<number> {
  const { results } = await db
    .prepare("DELETE FROM accounts WHERE created_at <= ? RETURNING id")
    .bind(now - ACCOUNT_LIFETIME_MS)
    .all<{ id: string }>();
  for (const { id } of results.slice(0, MAX_REVOKED)) await revokeAccess(oauth, id);
  return results.length;
}

/** Removes expired sign-in records that the key-value store has not dropped by itself. */
export async function purgeSignIns(oauth: OAuthHelpers): Promise<void> {
  let cursor: string | undefined;
  for (let round = 0; round < MAX_PURGE_ROUNDS; round++) {
    const result = await oauth.purgeExpiredData({ cursor });
    if (result.done) return;
    cursor = result.cursor;
  }
}
