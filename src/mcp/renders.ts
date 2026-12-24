import type { CallToolResult } from "@modelcontextprotocol/server";
import { signedLinks } from "../files";
import { SIZES } from "../posters";
import type { Render } from "../store/renders";
import type { RenderOutput } from "./schemas";

/** An unfinished file this late means its alarm was lost. */
export const STALLED_AFTER_MS = 15_000;

/** Starting a job that already runs is harmless. A failure here is repaired by the next get_render or the daily cron. */
export async function wakeJob(env: Env, renderId: string): Promise<void> {
  try {
    await env.RENDER_JOB.getByName(renderId).start(renderId);
  } catch (error) {
    console.error(`Render job ${renderId} could not be started`, error);
  }
}

export function isStalled(render: Render, now: number): boolean {
  if (render.status === "done" || render.status === "failed") return false;
  const due = render.files.filter((file) => file.status === "pending").map((file) => file.next_at);
  return Math.min(...due) < now - STALLED_AFTER_MS;
}

export async function describeRender(env: Env, render: Render, now: number): Promise<RenderOutput> {
  // A failed render was refunded, so its finished files are not handed out.
  const finished = render.status === "failed" ? [] : render.files.filter((file) => file.status === "done");
  const files = await Promise.all(
    finished.map(async ({ format }) => {
      const { width, height, label } = SIZES[format];
      const { url, downloadUrl, expiresAt } = await signedLinks(env, render.id, format, now);
      return { format, label, width, height, url, download_url: downloadUrl, expires_at: expiresAt };
    }),
  );
  return {
    render_id: render.id,
    title: render.title,
    style: render.style,
    status: render.status,
    finished: render.files.filter((file) => file.status === "done").length,
    total: render.files.length,
    formats: render.files.map(({ format, status }) => ({ format, status })),
    files,
    error: render.error,
  };
}

function describeInWords(render: RenderOutput): string {
  const heading = `"${render.title}" (render ${render.render_id})`;
  if (render.status === "failed") return `${heading} failed. ${render.error} The credit was returned.`;
  if (render.status === "done") {
    const links = render.files.map((file) => `${file.label}\nView: ${file.url}\nDownload: ${file.download_url}`);
    return [`${heading} is ready. The links work for one hour, get_render makes fresh ones.`, ...links].join("\n\n");
  }
  return (
    `${heading} is ${render.status}, ${render.finished} of ${render.total} formats finished. ` +
    "Call get_render in a few seconds for the links."
  );
}

export const renderResult = (render: RenderOutput, note = ""): CallToolResult => ({
  content: [{ type: "text", text: describeInWords(render) + note }],
  structuredContent: { ...render },
});
