import { DurableObject } from "cloudflare:workers";
import { type Brief, type Format, renderPoster, type Style } from "./posters";

export type Renderer = (brief: Brief, format: Format) => string;

const MAX_ATTEMPTS = 3;
/** Wait after the first and second failed attempt. */
const RETRY_WAITS = [2_000, 8_000];

interface PendingFile {
  format: Format;
  attempts: number;
  next_at: number;
  title: string;
  subtitle: string;
  date_line: string;
  place: string;
  language: string;
  style: Style;
  accent: string | null;
}

const nextPending = (db: D1Database, renderId: string) =>
  db
    .prepare(
      `SELECT f.format, f.attempts, f.next_at, b.title, b.subtitle, b.date_line, b.place, b.language, b.style, b.accent
       FROM render_files f JOIN renders r ON r.id = f.render_id JOIN briefs b ON b.id = r.brief_id
       WHERE f.render_id = ? AND f.status = 'pending' AND r.status IN ('queued', 'working')
       ORDER BY f.next_at, f.position LIMIT 1`,
    )
    .bind(renderId)
    .first<PendingFile>();

/** Fails the whole render and gives the credit back. Running it again changes nothing. */
async function giveUp(db: D1Database, renderId: string, format: Format, now: number): Promise<void> {
  await db.batch([
    db
      .prepare("UPDATE render_files SET status = 'failed' WHERE render_id = ? AND format = ? AND status = 'pending'")
      .bind(renderId, format),
    db
      .prepare("UPDATE renders SET status = 'failed', error = ?2 WHERE id = ?1 AND status IN ('queued', 'working')")
      .bind(renderId, `The ${format} poster could not be rendered after ${MAX_ATTEMPTS} tries.`),
    db
      .prepare(
        `INSERT INTO credit_ledger (account_id, delta, reason, ref, created_at)
         SELECT account_id, 1, 'refund', id, ?2 FROM renders WHERE id = ?1 AND status = 'failed'
         ON CONFLICT (reason, ref) DO NOTHING`,
      )
      .bind(renderId, now),
  ]);
}

/**
 * Renders at most one format and returns when to continue, or null when the job is over.
 * Everything it knows is in the database, so a repeated or interrupted step is harmless.
 */
export async function runStep(db: D1Database, renderId: string, render: Renderer, now: number): Promise<number | null> {
  const file = await nextPending(db, renderId);
  if (!file) return null;
  if (file.next_at > now) return file.next_at;
  if (file.attempts >= MAX_ATTEMPTS) {
    await giveUp(db, renderId, file.format, now);
    return null;
  }

  // The attempt is counted before the work, so a crash in the renderer uses it up as well.
  const attempt = file.attempts + 1;
  const retryAt = now + (RETRY_WAITS[file.attempts] ?? 0);
  await db.batch([
    db
      .prepare("UPDATE render_files SET attempts = ?3, next_at = ?4 WHERE render_id = ?1 AND format = ?2")
      .bind(renderId, file.format, attempt, retryAt),
    db.prepare("UPDATE renders SET status = 'working' WHERE id = ? AND status = 'queued'").bind(renderId),
  ]);

  let svg: string;
  try {
    svg = render({ ...file, dateLine: file.date_line }, file.format);
  } catch (error) {
    console.error(`Render ${renderId}, ${file.format}, attempt ${attempt} failed`, error);
    if (attempt >= MAX_ATTEMPTS) await giveUp(db, renderId, file.format, now);
    return (await nextPending(db, renderId))?.next_at ?? null;
  }

  await db.batch([
    db
      .prepare(
        "UPDATE render_files SET status = 'done', svg = ?3 WHERE render_id = ?1 AND format = ?2 AND status = 'pending'",
      )
      .bind(renderId, file.format, svg),
    db
      .prepare(
        `UPDATE renders SET status = 'done' WHERE id = ?1 AND status = 'working'
         AND NOT EXISTS (SELECT 1 FROM render_files WHERE render_id = ?1 AND status <> 'done')`,
      )
      .bind(renderId),
  ]);
  return (await nextPending(db, renderId))?.next_at ?? null;
}

/** One object per render. It only keeps time, the state of the job is in D1. */
export class RenderJob extends DurableObject<Env> {
  async start(renderId: string): Promise<void> {
    await this.ctx.storage.put("renderId", renderId);
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now());
  }

  async alarm(): Promise<void> {
    const renderId = await this.ctx.storage.get<string>("renderId");
    if (!renderId) return;
    const next = await runStep(this.env.DB, renderId, renderPoster, Date.now());
    if (next === null) await this.ctx.storage.deleteAll();
    else await this.ctx.storage.setAlarm(next);
  }
}
