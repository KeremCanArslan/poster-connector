const WELCOME_CREDITS = 5;
export const ACCOUNT_LIFETIME_DAYS = 7;
export const ACCOUNT_LIFETIME_MS = ACCOUNT_LIFETIME_DAYS * 24 * 60 * 60 * 1000;

export async function createAccount(db: D1Database, now: number): Promise<string> {
  const id = crypto.randomUUID();
  await db.batch([
    db.prepare("INSERT INTO accounts (id, created_at) VALUES (?, ?)").bind(id, now),
    db
      .prepare("INSERT INTO credit_ledger (account_id, delta, reason, ref, created_at) VALUES (?, ?, 'welcome', ?, ?)")
      .bind(id, WELCOME_CREDITS, id, now),
  ]);
  return id;
}

/** When the account was created, or null when it does not exist (any more). */
export const accountCreatedAt = (db: D1Database, id: string) =>
  db.prepare("SELECT created_at FROM accounts WHERE id = ?").bind(id).first<number>("created_at");
