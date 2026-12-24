import type { Client } from "@modelcontextprotocol/client";
import { expect, it } from "vitest";
import type { RenderOutput } from "../src/mcp/schemas";
import { call, createBrief, finishRender, newClient } from "./helpers";

interface Credits {
  balance: number;
  ledger: { change: number; reason: string }[];
}

const start = (client: Client, briefId: string, requestKey?: string) =>
  call<RenderOutput>(client, "start_render", {
    brief_id: briefId,
    formats: ["square"],
    ...(requestKey && { request_key: requestKey }),
  });

it("never spends more credits than there are", async () => {
  const client = await newClient();
  const briefId = await createBrief(client);
  const results = await Promise.all(Array.from({ length: 20 }, () => start(client, briefId)));

  const accepted = results.filter((result) => !result.isError);
  expect(accepted).toHaveLength(5);
  for (const refused of results.filter((result) => result.isError)) {
    expect(refused.text).toBe("This render needs 1 credit and 0 are left. buy_credits adds more.");
  }
  const { data } = await call<Credits>(client, "get_credits");
  expect(data.balance).toBe(0);
  expect(data.ledger.map((line) => line.change)).toEqual([-1, -1, -1, -1, -1, 5]);
  expect((await call<{ renders: unknown[] }>(client, "list_renders")).data.renders).toHaveLength(5);
  for (const { data: render } of accepted) await finishRender(client, render.render_id);
});

it("takes one credit for one request key, also when the calls arrive together", async () => {
  const client = await newClient();
  const briefId = await createBrief(client);
  const results = await Promise.all(Array.from({ length: 10 }, () => start(client, briefId, "jazz-night")));
  const [renderId, ...others] = new Set(results.map((result) => result.data.render_id));
  expect(renderId).toBeTruthy();
  expect(others).toEqual([]);

  const { data } = await call<Credits>(client, "get_credits");
  expect(data.balance).toBe(4);
  expect(data.ledger).toHaveLength(2);
  await finishRender(client, renderId ?? "");
});

it("answers a repeated request key when no credits are left", async () => {
  const client = await newClient();
  const briefId = await createBrief(client);
  const first = await start(client, briefId, "again");
  for (let i = 0; i < 4; i++) await finishRender(client, (await start(client, briefId)).data.render_id);
  expect((await start(client, briefId)).isError).toBe(true);
  const repeated = await start(client, briefId, "again");
  expect(repeated.isError).toBe(false);
  expect(repeated.data.render_id).toBe(first.data.render_id);
});

it("says that payments are off when there is no Stripe key", async () => {
  const result = await call(await newClient(), "buy_credits", { pack: "small" });
  expect(result).toMatchObject({ isError: true, text: "Payments are switched off on this server." });
});
