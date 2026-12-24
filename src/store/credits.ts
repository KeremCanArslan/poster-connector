export interface LedgerLine {
  delta: number;
  reason: "welcome" | "render" | "refund" | "purchase";
  created_at: number;
}

export async function getBalance(db: D1Database, accountId: string): Promise<number> {
  const balance = await db
    .prepare("SELECT COALESCE(SUM(delta), 0) AS balance FROM credit_ledger WHERE account_id = ?")
    .bind(accountId)
    .first<number>("balance");
  return balance ?? 0;
}

export async function listLedger(db: D1Database, accountId: string): Promise<LedgerLine[]> {
  const { results } = await db
    .prepare("SELECT delta, reason, created_at FROM credit_ledger WHERE account_id = ? ORDER BY id DESC LIMIT 20")
    .bind(accountId)
    .all<LedgerLine>();
  return results;
}

/** Books a paid checkout once, however often it is reported. */
export async function addPurchase(
  db: D1Database,
  purchase: { accountId: string; credits: number; sessionId: string },
  now: number,
): Promise<"added" | "booked before" | "no account"> {
  const [insert, booking] = await db.batch([
    db
      .prepare(
        `INSERT INTO credit_ledger (account_id, delta, reason, ref, created_at)
         SELECT id, ?2, 'purchase', ?3, ?4 FROM accounts WHERE id = ?1
         ON CONFLICT (reason, ref) DO NOTHING`,
      )
      .bind(purchase.accountId, purchase.credits, purchase.sessionId, now),
    db.prepare("SELECT 1 FROM credit_ledger WHERE reason = 'purchase' AND ref = ?").bind(purchase.sessionId),
  ]);
  if (insert && insert.meta.changes > 0) return "added";
  return booking && booking.results.length > 0 ? "booked before" : "no account";
}
