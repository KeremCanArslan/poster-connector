import { expect, it } from "vitest";
import { RETRYABLE } from "../src/mcp/tool-error";
import { readResult } from "../view/result";

const content = [{ type: "text" as const, text: "What happened" }];

it("shows a render", () => {
  const render = { render_id: "1", status: "working" };
  expect(readResult({ content, structuredContent: render }, true)).toEqual({ kind: "render", render });
});

it("ends with the reason when the connector refuses", () => {
  expect(readResult({ content, isError: true }, true)).toEqual({ kind: "refusal", text: "What happened" });
  expect(readResult({ content: [], isError: true }, true)).toMatchObject({ kind: "refusal" });
});

it("asks again after a problem on the server or an answer without data", () => {
  expect(readResult({ content, isError: true, _meta: { [RETRYABLE]: true } }, true)).toEqual({ kind: "retry" });
  expect(readResult({ content }, true)).toEqual({ kind: "retry" });
});

it("shows the problem when there is no render to ask about", () => {
  const result = { content, isError: true, _meta: { [RETRYABLE]: true } };
  expect(readResult(result, false)).toEqual({ kind: "refusal", text: "What happened" });
});
