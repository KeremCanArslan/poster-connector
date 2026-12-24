import type { App } from "@modelcontextprotocol/ext-apps";
import { useEffect, useState } from "react";
import type { RenderOutput } from "../src/mcp/schemas";
import { usePoster } from "./usePoster";

type File = RenderOutput["files"][number];
type Format = File["format"];

const NAMES: Record<Format, string> = { square: "Square", story: "Story", landscape: "Landscape", a3: "A3" };

export function PosterView() {
  const { app, render, refusal, offline, refresh } = usePoster();

  if (refusal) return <Notice title={render?.title ?? "No poster this time"} text={refusal} />;
  if (!render) return <Notice text="Waiting for the poster request." />;
  if (render.status === "failed") {
    return <Notice title={render.title} text={`${render.error ?? "The render failed."} Your credit was returned.`} />;
  }
  if (render.status === "done" && app)
    return <Finished app={app} render={render} offline={offline} refresh={refresh} />;
  return <Progress render={render} offline={offline} />;
}

function Notice({ title, text }: { title?: string; text: string }) {
  return (
    <main>
      {title && <h1>{title}</h1>}
      <p role="status">{text}</p>
    </main>
  );
}

function Progress({ render, offline }: { render: RenderOutput; offline: boolean }) {
  const current = render.status === "working" ? render.formats.find(({ status }) => status === "pending") : undefined;
  const summary =
    render.status === "queued"
      ? "Queued. The first size starts in a moment."
      : `${render.finished} of ${render.total} sizes finished.`;
  return (
    <main>
      <h1>{render.title}</h1>
      <ul className="progress">
        {render.formats.map((item) => {
          const state = item.status === "done" ? "finished" : item === current ? "rendering" : "waiting";
          return (
            <li key={item.format} className={state}>
              <span>{NAMES[item.format]}</span>
              <span className="state">{state}</span>
            </li>
          );
        })}
      </ul>
      <p role="status">{offline ? "The connection dropped. Trying again." : summary}</p>
    </main>
  );
}

/** Turns true at the moment the links stop working. */
function useExpired(expiresAt: string | undefined): boolean {
  const [now, setNow] = useState(Date.now);
  const deadline = expiresAt ? Date.parse(expiresAt) : Number.POSITIVE_INFINITY;
  const expired = now >= deadline;
  useEffect(() => {
    if (expired || !Number.isFinite(deadline)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, deadline - Date.now()) + 500);
    return () => clearTimeout(timer);
  }, [expired, deadline]);
  return expired;
}

interface FinishedProps {
  app: App;
  render: RenderOutput;
  /** The last request for fresh links did not get through. */
  offline: boolean;
  refresh: () => Promise<void>;
}

function Finished({ app, render, offline, refresh }: FinishedProps) {
  const [format, setFormat] = useState<Format>();
  const [brokenUrl, setBrokenUrl] = useState<string>();
  const [fetching, setFetching] = useState(false);
  const file = render.files.find((item) => item.format === format) ?? render.files[0];
  const expired = useExpired(file?.expires_at);
  if (!file) return <Notice title={render.title} text="This render has no files." />;

  const unavailable = expired || brokenUrl === file.url;
  const getFreshLinks = async () => {
    setFetching(true);
    await refresh();
    setFetching(false);
  };

  return (
    <main>
      <h1>{render.title}</h1>
      <div className="bar">
        {render.files.length > 1 && (
          <fieldset>
            <legend className="hidden">Size</legend>
            {render.files.map((item) => (
              <label key={item.format}>
                <input
                  type="radio"
                  name="format"
                  value={item.format}
                  checked={item === file}
                  onChange={() => setFormat(item.format)}
                />
                <span>{NAMES[item.format]}</span>
              </label>
            ))}
          </fieldset>
        )}
        {!unavailable && <Download key={file.format} app={app} file={file} title={render.title} />}
      </div>
      {unavailable ? (
        <div className="expired">
          <p role="status">
            {expired
              ? "The links to this poster have expired."
              : "The poster could not be loaded. Its link may have expired."}
          </p>
          <button type="button" onClick={getFreshLinks} disabled={fetching}>
            {fetching ? "Getting links…" : "Get fresh links"}
          </button>
          <p role="status">{offline && !fetching ? "The new links did not arrive. Try again in a moment." : ""}</p>
        </div>
      ) : (
        <img
          key={file.format}
          src={file.url}
          width={file.width}
          height={file.height}
          style={{ aspectRatio: file.width / file.height, width: `calc(34rem * ${file.width / file.height})` }}
          alt={`${render.title}, ${render.style} poster, ${file.label}`}
          onError={() => setBrokenUrl(file.url)}
        />
      )}
    </main>
  );
}

function Download({ app, file, title }: { app: App; file: File; title: string }) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");

  // Hosts run this page in a sandbox where a plain download link does nothing.
  const download = async () => {
    setState("busy");
    try {
      let refused: boolean | undefined;
      if (app.getHostCapabilities()?.downloadFile) {
        const response = await fetch(file.url);
        if (!response.ok) throw new Error(`The file answered ${response.status}`);
        const name = encodeURIComponent(`${title} ${file.format}.svg`);
        const resource = { uri: `file:///${name}`, mimeType: "image/svg+xml", text: await response.text() };
        // The host may wait for the person to confirm, so the usual one minute limit is too short.
        const result = await app.downloadFile({ contents: [{ type: "resource", resource }] }, { timeout: 600_000 });
        refused = result.isError;
      } else {
        refused = (await app.openLink({ url: file.download_url })).isError;
      }
      setState(refused ? "failed" : "idle");
    } catch (cause) {
      console.warn("Download failed", cause);
      setState("failed");
    }
  };

  return (
    <>
      <button type="button" onClick={download} disabled={state === "busy"}>
        {state === "busy" ? "Downloading…" : `Download ${NAMES[file.format]}`}
      </button>
      <p role="status" className="download-status">
        {state === "failed" ? "The download did not start. Ask for the link in the chat." : ""}
      </p>
    </>
  );
}
