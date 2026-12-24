import type { CallToolResult } from "@modelcontextprotocol/server";

/** A problem the assistant can act on. Its message is shown as it is. */
export class ToolError extends Error {}

/** Marks a failure that is not final, so that the in-chat view keeps asking. */
export const RETRYABLE = "poster-connector/retryable";

const failure = (text: string): CallToolResult => ({ isError: true, content: [{ type: "text", text }] });

/** Lets only ToolError messages out. The SDK would otherwise forward any error text to the client. */
export async function answer(run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ToolError) return failure(error.message);
    console.error("Tool call failed", error);
    return {
      ...failure("The server had a problem and could not finish this. Try again in a moment."),
      _meta: { [RETRYABLE]: true },
    };
  }
}
