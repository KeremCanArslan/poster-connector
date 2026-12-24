import type { Client } from "@modelcontextprotocol/client";
import { expect, it } from "vitest";
import type { RenderOutput } from "../src/mcp/schemas";
import { call, createBrief, finishRender, newClient } from "./helpers";

/** Ids are random, so the answers may only differ in nothing at all. */
async function answersFor(client: Client, id: string) {
  return [
    await call(client, "get_render", { render_id: id }),
    await call(client, "start_render", { brief_id: id, formats: ["square"] }),
  ];
}

it("treats the ids of another account like ids that do not exist", async () => {
  const [a, b] = [await newClient(), await newClient()];
  const briefId = await createBrief(a);
  const { data } = await call<RenderOutput>(a, "start_render", {
    brief_id: briefId,
    formats: ["square"],
    request_key: "shared-key",
  });
  await finishRender(a, data.render_id);

  const unknown = await answersFor(b, crypto.randomUUID());
  expect(unknown.every((answer) => answer.isError)).toBe(true);
  expect(await answersFor(b, data.render_id)).toEqual(unknown);
  expect(await answersFor(b, briefId)).toEqual(unknown);

  expect((await call(b, "list_renders")).data).toEqual({ renders: [] });
  expect((await call(b, "get_credits")).data).toMatchObject({ balance: 5 });
});

it("keeps request keys apart between accounts", async () => {
  const [a, b] = [await newClient(), await newClient()];
  const start = async (client: Client) =>
    call<RenderOutput>(client, "start_render", {
      brief_id: await createBrief(client),
      formats: ["square"],
      request_key: "same",
    });
  const [first, second] = [await start(a), await start(b)];
  expect(second.isError).toBe(false);
  expect(second.data.render_id).not.toBe(first.data.render_id);
  await Promise.all([finishRender(a, first.data.render_id), finishRender(b, second.data.render_id)]);
});
