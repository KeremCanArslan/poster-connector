import type { Brief } from "../posters";

export async function createBrief(db: D1Database, accountId: string, brief: Brief, now: number): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO briefs (id, account_id, title, subtitle, date_line, place, language, style, accent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      accountId,
      brief.title,
      brief.subtitle,
      brief.dateLine,
      brief.place,
      brief.language,
      brief.style,
      brief.accent,
      now,
    )
    .run();
  return id;
}

export async function briefExists(db: D1Database, accountId: string, id: string): Promise<boolean> {
  const row = await db.prepare("SELECT 1 FROM briefs WHERE id = ? AND account_id = ?").bind(id, accountId).first();
  return row !== null;
}
