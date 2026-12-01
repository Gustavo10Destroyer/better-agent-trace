import { describeError } from "./errors.js";
import type { AnyToolDefinition, ToolCallContext } from "./tools/shared.js";

export interface ToolOutput {
  content: string;
  metadata: { tool: string };
}

export async function executeTool(
  tool: AnyToolDefinition,
  input: unknown,
  context: ToolCallContext,
  baseUrl: string,
): Promise<ToolOutput> {
  try {
    const result = await tool.run(tool.input.parse(input), context);
    return {
      content: JSON.stringify(result, null, 2),
      metadata: { tool: tool.name },
    };
  } catch (error) {
    throw describeError(error, baseUrl);
  }
}
