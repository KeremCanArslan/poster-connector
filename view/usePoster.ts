import type { App } from "@modelcontextprotocol/ext-apps";
import { useApp, useHostStyles } from "@modelcontextprotocol/ext-apps/react";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { RenderOutput } from "../src/mcp/schemas";
import { readResult } from "./result";

const POLL_INTERVAL_MS = 2000;

function subscribeToVisibility(notify: () => void) {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}

const useIsVisible = () => useSyncExternalStore(subscribeToVisibility, () => document.visibilityState === "visible");

export interface Poster {
  app: App | null;
  render: RenderOutput | null;
  /** A sentence from the connector that ends the job, such as "no credits left". */
  refusal: string | null;
  /** The last request did not get through or the server had a problem. Polling goes on. */
  offline: boolean;
  refresh: () => Promise<void>;
}

/** Holds the latest state of the render and asks for news every two seconds until it is over. */
export function usePoster(): Poster {
  const [render, setRender] = useState<RenderOutput | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const visible = useIsVisible();

  const accept = useCallback((result: CallToolResult, canAskAgain: boolean) => {
    const reading = readResult(result, canAskAgain);
    setOffline(reading.kind === "retry");
    setRefusal(reading.kind === "refusal" ? reading.text : null);
    if (reading.kind === "render") setRender(reading.render);
  }, []);

  const { app, error } = useApp({
    appInfo: { name: "poster-view", version: "1.0.0" },
    capabilities: {},
    onAppCreated: (created) => {
      created.ontoolresult = (result) => accept(result, false);
      created.ontoolcancelled = () => setRefusal("The request was cancelled.");
    },
  });
  useHostStyles(app, app?.getHostContext());

  const renderId = render?.render_id;
  const refresh = useCallback(async () => {
    if (!app || !renderId) return;
    try {
      accept(await app.callServerTool({ name: "get_render", arguments: { render_id: renderId } }), true);
    } catch (cause) {
      console.warn("get_render did not get through", cause);
      setOffline(true);
    }
  }, [app, renderId, accept]);

  const running = render?.status === "queued" || render?.status === "working";
  const polling = running && visible && refusal === null;
  useEffect(() => {
    if (!polling) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const wait = () => {
      timer = setTimeout(async () => {
        await refresh();
        if (!stopped) wait();
      }, POLL_INTERVAL_MS);
    };
    wait();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [polling, refresh]);

  return { app, render, refusal: error ? "The view could not connect to this chat." : refusal, offline, refresh };
}
