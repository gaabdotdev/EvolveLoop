/**
 * V5.1 M06 — MCP Runtime Types.
 */

export type MCPTransportType = "stdio" | "sse" | "http";
export type MCPServerState = "configured" | "connecting" | "connected" | "degraded" | "disconnected";

export interface MCPServerConfig {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

export interface MCPServerInfo {
  id: string;
  state: MCPServerState;
  transport: MCPTransportType;
  tools_count: number;
  tools?: MCPTool[];
  last_error?: string;
  command?: string;
  url?: string;
}

export interface MCPTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface MCPConfigJson {
  mcpServers?: Record<string, MCPServerConfig>;
}
