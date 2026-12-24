import { runDurableObjectAlarm } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import { signedLinks } from "../src/files";
import type { RenderOutput } from "../src/mcp/schemas";
import { type Format, renderPoster } from "../src/posters";
import { type Renderer, runStep } from "../src/render-job";
import { createAccount } from "../src/store/accounts";
import { createBrief } from "../src/store/briefs";
import { getBalance, listLedger } from "../src/store/credits";
import { createRender, getRender } from "../src/store/renders";
import { call, createBrief as createBriefWithTool, finishRender, newClient } from "./helpers";

const START = Date.UTC(2027, 0, 9);

async function newRender(formats: Format[]) {
  const accountId = await createAccount(env.DB, START);
  const brief = {
    title: "Harbour Swim",
    subtitle: "",
    dateLine: "",
    place: "",
    language: "en",
    style: "signal",
    accent: null,
  } as const;
  const briefId = await createBrief(env.DB, accountId, brief, START);
  const renderId = await createRender(env.DB, accountId, { briefId, formats, requestKey: null }, START);
  if (!renderId) throw new Error("No render was created");
  const state = async () => ({
    render: await getRender(env.DB, accountId, renderId),
    balance: await getBalance(env.DB, accountId),
  });
  return { accountId, renderId, state };
}

/** Plays the alarms: waits exactly as long as each step asks for. */
async function runToEnd(renderId: string, render: Renderer): Promise<number[]> {
  const times: number[] = [];
  let next: number | null = START;
  while (next !== null) {
    if (times.length > 20) throw new Error("The job does not end");
    times.push(next);
    next = await runStep(env.DB, renderId, render, next);
  }
  return times;
}

it("renders one format per step until all are done", async () => {
  const { renderId, state } = await newRender(["square", "story", "landscape", "a3"]);
  const render = vi.fn(renderPoster);
  for (let step = 1; step <= 4; step++) {
    await runStep(env.DB, renderId, render, START);
    expect(render).toHaveBeenCalledTimes(step);
    const { render: current } = await state();
    expect(current?.files.filter((file) => file.status === "done")).toHaveLength(step);
    expect(current?.status).toBe(step < 4 ? "working" : "done");
  }
  expect((await state()).balance).toBe(4);
});

it("retries a failing format alone, waits longer each time, then fails and refunds once", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { accountId, renderId, state } = await newRender(["square", "story"]);
  const render = vi.fn<Renderer>((brief, format) => {
    if (format === "square") throw new Error("secret detail");
    return renderPoster(brief, format);
  });
  const times = await runToEnd(renderId, render);

  expect(render.mock.calls.map(([, format]) => format)).toEqual(["square", "story", "square", "square"]);
  expect(times.map((time) => time - START)).toEqual([0, 0, 2_000, 10_000]);
  const { render: failed, balance } = await state();
  expect(failed?.status).toBe("failed");
  expect(failed?.error).toBe("The square poster could not be rendered after 3 tries.");
  expect(balance).toBe(5);

  // Late alarms find nothing to do and do not refund again.
  expect(await runStep(env.DB, renderId, render, START + 60_000)).toBeNull();
  expect(render).toHaveBeenCalledTimes(4);
  const ledger = await listLedger(env.DB, accountId);
  expect(ledger.map((line) => line.reason)).toEqual(["refund", "render", "welcome"]);
  expect(error).toHaveBeenCalledTimes(3);
  error.mockRestore();
});

it("closes the links of a render that failed later", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { renderId, state } = await newRender(["story", "square"]);
  const render: Renderer = (brief, format) => {
    if (format === "square") throw new Error("always");
    return renderPoster(brief, format);
  };
  await runStep(env.DB, renderId, render, START);
  const { url } = await signedLinks(env, renderId, "story", Date.now());
  const early = await exports.default.fetch(url);
  expect(early.status).toBe(200);
  await early.body?.cancel();

  await runToEnd(renderId, render);
  expect((await state()).render?.status).toBe("failed");
  expect((await exports.default.fetch(url)).status).toBe(404);
  error.mockRestore();
});

it("recovers when a format fails once", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { renderId, state } = await newRender(["square"]);
  const render = vi.fn(renderPoster).mockImplementationOnce(() => {
    throw new Error("once");
  });
  await runToEnd(renderId, render);
  expect((await state()).render?.status).toBe("done");
  expect((await state()).balance).toBe(4);
  error.mockRestore();
});

it("ends a job that was interrupted during its last try", async () => {
  const { renderId, state } = await newRender(["square"]);
  await env.DB.prepare("UPDATE render_files SET attempts = 3 WHERE render_id = ?").bind(renderId).run();
  await runToEnd(renderId, renderPoster);
  expect((await state()).render?.status).toBe("failed");
  expect((await state()).balance).toBe(5);
});

it("is not disturbed by two steps at the same time", async () => {
  const { renderId, state } = await newRender(["square"]);
  await Promise.all([runStep(env.DB, renderId, renderPoster, START), runStep(env.DB, renderId, renderPoster, START)]);
  await runToEnd(renderId, renderPoster);
  const { render, balance } = await state();
  expect(render).toMatchObject({ status: "done", files: [{ format: "square", status: "done" }] });
  expect(balance).toBe(4);
});

it("ignores an alarm that arrives after the job is over", async () => {
  const client = await newClient();
  const { data } = await call<RenderOutput>(client, "start_render", {
    brief_id: await createBriefWithTool(client),
    formats: ["square", "story"],
  });
  const done = await finishRender(client, data.render_id);
  expect(done.status).toBe("done");
  const job = env.RENDER_JOB.getByName(data.render_id);
  await job.start(data.render_id);
  await runDurableObjectAlarm(job);
  const after = await call<RenderOutput>(client, "get_render", { render_id: data.render_id });
  expect(after.data).toMatchObject({ status: "done", finished: 2, total: 2 });
  expect((await call(client, "get_credits")).data).toMatchObject({ balance: 4 });
});

it("wakes a job whose alarm was lost", async () => {
  const client = await newClient();
  const accountId = await env.DB.prepare("SELECT id FROM accounts ORDER BY rowid DESC LIMIT 1").first<string>("id");
  const briefId = await createBriefWithTool(client);
  const past = Date.now() - 60_000;
  const renderId = await createRender(
    env.DB,
    accountId ?? "",
    { briefId, formats: ["square"], requestKey: null },
    past,
  );
  expect((await finishRender(client, renderId ?? "")).status).toBe("done");
});
