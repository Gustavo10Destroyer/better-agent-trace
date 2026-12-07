import { automationTool } from "./automation.js";
import { boardTool } from "./board.js";
import { cardTool } from "./card.js";
import { contextTool } from "./context.js";
import { knowledgeTool } from "./knowledge.js";
import { listTool } from "./list.js";
import { messageTool } from "./message.js";
import { resourceTool } from "./resource.js";
import { taskTool } from "./task.js";
import { templateTool } from "./template.js";
import { workspaceTool } from "./workspace.js";
import type { AnyToolDefinition } from "./shared.js";

export const tools: readonly AnyToolDefinition[] = [
  contextTool,
  workspaceTool,
  boardTool,
  listTool,
  cardTool,
  knowledgeTool,
  messageTool,
  taskTool,
  resourceTool,
  templateTool,
  automationTool,
];

export type { AnyToolDefinition, ToolCallContext } from "./shared.js";
