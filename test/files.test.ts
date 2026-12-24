import { exports } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import type { RenderOutput } from "../src/mcp/schemas";
import { STYLES } from "../src/posters";
import { call, createBrief, finishRender, newClient, ORIGIN } from "./helpers";

afterEach(() => {
  vi.useRealTimers();
});

async function renderedFile(brief: Record<string, unknown> = {}) {
  const client = await newClient();
  const { data } = await call<RenderOutput>(client, "start_render", {
    brief_id: await createBrief(client, brief),
    formats: ["square"],
  });
  const [file] = (await finishRender(client, data.render_id)).files;
  if (!file) throw new Error("The render has no file");
  return file;
}

it.each(STYLES)("escapes markup in every field of a %s poster", async (style) => {
  const hostile = `<script>"'&</script>`;
  const file = await renderedFile({ title: hostile, subtitle: hostile, date_line: hostile, place: hostile, style });
  const svg = await (await exports.default.fetch(file.url)).text();
  expect(svg.toLowerCase()).not.toContain("<script");
  expect(svg.toLowerCase()).toContain("&lt;script&gt;&quot;&#39;&amp;&lt;/script&gt;");
  // Every & starts an entity and every < starts one of our own elements.
  expect(svg.replace(/&(amp|lt|gt|quot|#39);/g, "")).not.toContain("&");
  const elements = new Set([...svg.matchAll(/<\/?(\w+)/g)].map(([, name]) => name));
  for (const name of elements) {
    expect(["svg", "style", "g", "rect", "path", "circle", "text", "clipPath"]).toContain(name);
  }
});

it("serves a poster that stands alone and can do nothing else", async () => {
  const file = await renderedFile({ title: "Żółw & Çay" });
  const response = await exports.default.fetch(file.url);
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toBe("image/svg+xml; charset=utf-8");
  expect(response.headers.get("Content-Security-Policy")).toBe(
    "default-src 'none'; style-src 'unsafe-inline'; font-src data:",
  );
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Content-Disposition")).toBeNull();
  const svg = await response.text();
  expect(svg.match(/@font-face/g)).toHaveLength(2);
  expect(svg).toContain("url(data:font/woff2;base64,d09GMg");

  const download = await exports.default.fetch(file.download_url);
  expect(download.headers.get("Content-Disposition")).toBe('attachment; filename="zow-cay-square.svg"');
  await download.body?.cancel();
});

it("refuses altered links", async () => {
  const file = await renderedFile();
  const altered = [
    (url: URL) => url.searchParams.set("exp", String(Number(url.searchParams.get("exp")) + 1)),
    (url: URL) => url.searchParams.set("sig", "A".repeat(43)),
    (url: URL) => url.searchParams.set("sig", "short"),
    (url: URL) => url.searchParams.delete("sig"),
    (url: URL) => url.searchParams.delete("exp"),
    (url: URL) => {
      url.pathname = url.pathname.replace("square", "story");
    },
    (url: URL) => {
      url.pathname = `/files/${crypto.randomUUID()}/square.svg`;
    },
  ];
  for (const alter of altered) {
    const url = new URL(file.url);
    alter(url);
    expect((await exports.default.fetch(url)).status).toBe(403);
  }
  expect((await exports.default.fetch(`${ORIGIN}/files/nothing`)).status).toBe(404);
});

it("refuses a link after one hour", async () => {
  const file = await renderedFile();
  const now = Date.now();
  expect(Date.parse(file.expires_at) - now).toBeGreaterThan(59 * 60 * 1000);
  vi.useFakeTimers({ toFake: ["Date"], now: now + 58 * 60 * 1000 });
  expect((await exports.default.fetch(file.url)).status).toBe(200);
  vi.setSystemTime(now + 60 * 60 * 1000 + 1000);
  const expired = await exports.default.fetch(file.url);
  expect(expired.status).toBe(403);
  expect(await expired.text()).toContain("expired");
});
