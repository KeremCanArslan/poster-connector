import type { Format, Style } from "../posters";

export type RenderStatus = "queued" | "working" | "done" | "failed";
export type FileStatus = "pending" | "done" | "failed";

export interface RenderSummary {
  id: string;
  title: string;
  style: Style;
  status: RenderStatus;
  created_at: number;
}

export interface Render extends RenderSummary {
  brief_id: string;
  error: string | null;
  files: { format: Format; status: FileStatus; next_at: number }[];
}

interface NewRender {
  briefId: string;
  formats: Format[];
  requestKey: string | null;
}

/**
 * Takes one credit and stores the render in one transaction. Returns null when nothing was stored:
 * no credit left, an unknown brief, or a request key that was used before.
 */
export async function createRender(
  db: D1Database,
  accountId: string,
  { briefId, formats, requestKey }: NewRender,
  now: number,
): Promise<string | null> {
  const id = crypto.randomUUID();
  const [debit] = await db.batch([
    // The conditions and the debit are one statement, so parallel calls cannot spend the same credit.
    db
      .prepare(
        `INSERT INTO credit_ledger (account_id, delta, reason, ref, created_at)
         SELECT ?1, -1, 'render', ?2, ?3
         WHERE (SELECT COALESCE(SUM(delta), 0) FROM credit_ledger WHERE account_id = ?1) >= 1
           AND EXISTS (SELECT 1 FROM briefs WHERE id = ?4 AND account_id = ?1)
           AND NOT EXISTS (SELECT 1 FROM renders WHERE account_id = ?1 AND request_key = ?5)`,
      )
      .bind(accountId, id, now, briefId, requestKey),
    db
      .prepare(
        `INSERT INTO renders (id, account_id, brief_id, request_key, status, created_at)
         SELECT ref, account_id, ?2, ?3, 'queued', created_at
         FROM credit_ledger WHERE reason = 'render' AND ref = ?1`,
      )
      .bind(id, briefId, requestKey),
    ...formats.map((format, position) =>
      db
        .prepare(
          `INSERT INTO render_files (render_id, position, format, status, next_at)
           SELECT id, ?2, ?3, 'pending', created_at FROM renders WHERE id = ?1`,
        )
        .bind(id, position, format),
    ),
  ]);
  return debit && debit.meta.changes > 0 ? id : null;
}

export const findByRequestKey = (db: D1Database, accountId: string, requestKey: string) =>
  db
    .prepare("SELECT id FROM renders WHERE account_id = ? AND request_key = ?")
    .bind(accountId, requestKey)
    .first<string>("id");

export async function getRender(db: D1Database, accountId: string, id: string): Promise<Render | null> {
  const [renders, files] = await db.batch([
    db
      .prepare(
        `SELECT r.id, r.brief_id, r.status, r.error, r.created_at, b.title, b.style
         FROM renders r JOIN briefs b ON b.id = r.brief_id
         WHERE r.id = ? AND r.account_id = ?`,
      )
      .bind(id, accountId),
    db
      .prepare(
        `SELECT f.format, f.status, f.next_at
         FROM render_files f JOIN renders r ON r.id = f.render_id
         WHERE f.render_id = ? AND r.account_id = ? ORDER BY f.position`,
      )
      .bind(id, accountId),
  ]);
  const render = renders?.results[0] as Omit<Render, "files"> | undefined;
  return render ? { ...render, files: (files?.results ?? []) as Render["files"] } : null;
}

export async function listRenders(db: D1Database, accountId: string): Promise<RenderSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT r.id, r.status, r.created_at, b.title, b.style
       FROM renders r JOIN briefs b ON b.id = r.brief_id
       WHERE r.account_id = ? ORDER BY r.created_at DESC, r.rowid DESC LIMIT 20`,
    )
    .bind(accountId)
    .all<RenderSummary>();
  return results;
}

/** Unfinished renders with work that was due before `dueBefore`, oldest first. */
export async function lateRenders(db: D1Database, dueBefore: number, limit: number): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT r.id FROM renders r JOIN render_files f ON f.render_id = r.id
       WHERE r.status IN ('queued', 'working') AND f.status = 'pending'
       GROUP BY r.id HAVING MIN(f.next_at) < ? ORDER BY r.created_at LIMIT ?`,
    )
    .bind(dueBefore, limit)
    .all<{ id: string }>();
  return results.map(({ id }) => id);
}

/**
 * For signed links only. The signature stands in for the account check.
 * A failed render was refunded, so links from the time before stop working.
 */
export const getFile = (db: D1Database, renderId: string, format: string) =>
  db
    .prepare(
      `SELECT f.svg, b.title, b.style
       FROM render_files f JOIN renders r ON r.id = f.render_id JOIN briefs b ON b.id = r.brief_id
       WHERE f.render_id = ? AND f.format = ? AND f.status = 'done' AND r.status <> 'failed'`,
    )
    .bind(renderId, format)
    .first<{ svg: string; title: string; style: Style }>();
