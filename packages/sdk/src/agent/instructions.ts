/** One-line summary used when a host registers the Agent Trace tool namespace. */
export const toolNamespaceDescription =
  "Agent Trace workspaces, Kanban, cards, checklists, comments, attachments, timeline, checkpoints, artifacts, templates, automations, search and session history.";

/** Server-wide guidance for hosts that expose the tools through MCP instructions. */
export const agentInstructions = [
  toolNamespaceDescription,
  "Start with context.status to learn the actor, capabilities, workspace and bound session.",
  "Read a resource before a revisioned write and retry conflicts with the revision from the latest read.",
  "Every write runs in the Agent Trace session bound to this agent session; use context to inspect or end it.",
  "Writes require an agent or host credential in AGENT_TRACE_TOKEN or the integration options.",
].join("\n");
