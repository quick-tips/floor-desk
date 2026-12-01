// Names of the app's MCP server, in a module of their own: agy.ts needs them at load time, and
// server.ts imports the tools, which import agent.ts, which imports agy.ts.

/** The name the tools arrive under in Claude Code: `mcp__rla__vos_errors`. */
export const MCP_SERVER = 'rla'

/** The agy plugin (in the workspace's .agents/plugins) that hands agy the app's MCP server. */
export const AGY_MCP_PLUGIN = 'rla'

/** agy names a plugin's server `<plugin>_<server>`, in its rules and in call_mcp_tool. */
export const AGY_MCP_SERVER = `${AGY_MCP_PLUGIN}_${MCP_SERVER}`
