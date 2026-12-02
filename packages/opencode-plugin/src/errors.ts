import { Error as ToolFailure } from "@opencode/plugin/promise/tool";
import { describeError } from "@agent-trace/sdk";

/** Translates shared Agent Trace domain failures into OpenCode's tool error channel. */
export function toToolFailure(error: unknown, baseUrl: string): ToolFailure {
  const described = describeError(error, baseUrl);
  return new ToolFailure({
    message: described.message,
    ...(described.metadata ? { metadata: described.metadata } : {}),
  });
}
