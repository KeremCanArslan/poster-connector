import { createScheduledController, runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import worker from "../src/index";
import type { RenderOutput } from "../src/mcp/schemas";
import { createAccount } from "../src/store/accounts";
import { createBrief as storeBrief } from "../src/store/briefs";
import { createRender } from "../src/store/renders";
import { Browser, call, connect, createBrief, finishRender, postMcp, requestToken, signIn } from "./helpers";

const DAY = 24 * 60 * 60 * 1000;

async function accountWithPoster() {
  const { browser, clientId, tokens } = await signIn(new Browser());
  const client = await connect(tokens.access_token);
  const { data } = await call<RenderOutput>(client, "start_render", {
    brief_id: await createBrief(client),
    formats: ["square"],
  });
  await finishRender(client, data.render_id);
  const id = await env.DB.prepare("SELECT account_id FROM renders WHERE id = ?")
    .bind(data.render_id)
    .first<string>("account_id");
  return { id: id ?? "", browser, clientId, tokens, client };
}

async function rowsOf(accountId: string): Promise<number[]> {
  const queries = [
    "SELECT COUNT(*) AS n FROM accounts WHERE id = ?",
    "SELECT COUNT(*) AS n FROM briefs WHERE account_id = ?",
    "SELECT COUNT(*) AS n FROM renders WHERE account_id = ?",
    "SELECT COUNT(*) AS n FROM credit_ledger WHERE account_id = ?",
  ];
  return Promise.all(queries.map(async (sql) => (await env.DB.prepare(sql).bind(accountId).first<number>("n")) ?? -1));
}

const runCron = (now: number) =>
  worker.scheduled(createScheduledController({ scheduledTime: new Date(now), cron: "17 3 * * *" }), env);

it("deletes accounts after seven days with everything they own, and no others", async () => {
  const old = await accountWithPoster();
  const young = await accountWithPoster();
  const now = Date.now();
  const setAge = (id: string, age: number) =>
    env.DB.prepare("UPDATE accounts SET created_at = ? WHERE id = ?")
      .bind(now - age, id)
      .run();
  await setAge(old.id, 7 * DAY);
  await setAge(young.id, 7 * DAY - 1000);

  await runCron(now);

  expect(await rowsOf(old.id)).toEqual([0, 0, 0, 0]);
  expect(await rowsOf(young.id)).toEqual([1, 1, 1, 2]);
  expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM render_files").first<number>("n")).toBe(1);

  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  expect((await postMcp(old.tokens.access_token, list)).status).toBe(401);
  const refreshed = await requestToken(old.browser, {
    grant_type: "refresh_token",
    client_id: old.clientId,
    refresh_token: old.tokens.refresh_token,
  });
  expect(refreshed.status).toBe(400);
  expect((await call(young.client, "get_credits")).data).toMatchObject({ balance: 4 });
});

it("ends the connection of a deleted account even when its token is still alive", async () => {
  const { id, tokens } = await accountWithPoster();
  await env.DB.prepare("DELETE FROM accounts WHERE id = ?").bind(id).run();
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const response = await postMcp(tokens.access_token, list);
  expect(response.status).toBe(401);
  expect(response.headers.get("WWW-Authenticate")).toContain("resource_metadata=");
  expect((await env.OAUTH_KV.list({ prefix: `grant:${id}` })).keys).toEqual([]);
});

it("continues late jobs once a day, also when nobody asks about them", async () => {
  const now = Date.now();
  const accountId = await createAccount(env.DB, now);
  const brief = { title: "Harbour Swim", subtitle: "", dateLine: "", place: "", language: "en", accent: null };
  const briefId = await storeBrief(env.DB, accountId, { ...brief, style: "signal" }, now);
  const renderAt = async (time: number) =>
    (await createRender(env.DB, accountId, { briefId, formats: ["square"], requestKey: null }, time)) ?? "";
  const late = await renderAt(now - 16_000);
  const recent = await renderAt(now - 14_000);
  const statusOf = (id: string) =>
    env.DB.prepare("SELECT status FROM renders WHERE id = ?").bind(id).first<string>("status");

  await runCron(now);

  // The alarm is due at once, so it may have run by itself already.
  await runDurableObjectAlarm(env.RENDER_JOB.getByName(late));
  await vi.waitFor(async () => expect(await statusOf(late)).toBe("done"));
  expect(await runDurableObjectAlarm(env.RENDER_JOB.getByName(recent))).toBe(false);
  expect(await statusOf(recent)).toBe("queued");
});
