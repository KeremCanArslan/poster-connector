export const READ = "posters:read";
export const WRITE = "posters:write";
export const TOOL_SCOPES = [READ, WRITE];
export const ALL_SCOPES = [...TOOL_SCOPES, "offline_access"];

/** The permission each tool needs. It is announced with the tool and enforced before the tool runs. */
export const SCOPE_OF_TOOL = {
  create_brief: WRITE,
  start_render: WRITE,
  get_render: READ,
  list_renders: READ,
  get_credits: READ,
  buy_credits: WRITE,
} as const;

export type ToolName = keyof typeof SCOPE_OF_TOOL;

export const isToolName = (name: unknown): name is ToolName =>
  typeof name === "string" && Object.hasOwn(SCOPE_OF_TOOL, name);
