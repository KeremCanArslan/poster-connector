import type { CallToolResult } from "@modelcontextprotocol/server";
import type { RenderOutput } from "../src/mcp/schemas";
import { RETRYABLE } from "../src/mcp/tool-error";

export type Reading =
  | { kind: "render"; render: RenderOutput }
  /** The connector said no and gave a reason. Asking again does not help. */
  | { kind: "refusal"; text: string }
  /** The connector had a problem of its own. */
  | { kind: "retry" };

/** `canAskAgain` is false for the result that opened the view, because it carried no render id to ask about. */
export function readResult(result: CallToolResult, canAskAgain: boolean): Reading {
  if (!result.isError && result.structuredContent) {
    // The connector declares this shape as the output schema of both tools that open this view.
    return { kind: "render", render: result.structuredContent as RenderOutput };
  }
  if (canAskAgain && (!result.isError || result._meta?.[RETRYABLE] === true)) return { kind: "retry" };
  const text = result.content.find((part) => part.type === "text");
  return { kind: "refusal", text: text?.text ?? "The connector did not say what went wrong." };
}
