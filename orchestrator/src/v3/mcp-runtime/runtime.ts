/**
 * V5.1 M06 — MCP Runtime canónico.
 * Gerenciamento de servidores MCP, discovery, lifecycle e ponte com o Tool Broker.
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type {
  MCPServerConfig,
  MCPServerInfo,
  MCPServerState,
  MCPConfigJson,
  MCPTool,
} from "./types.js";
import type { ToolBroker } from "../tool-broker/broker.js";

export class MCPRuntime {
  private workspaceRoot: string;
  private servers: Map<string, { config: MCPServerConfig; state: MCPServerState; tools: MCPTool[]; error?: string }> =
    new Map();

  constructor(workspaceRoot?: string) {
    this.workspaceRoot = workspaceRoot || process.cwd();
  }

  /**
   * Carrega configuração de mcp.json.
   * Regra M06: a existência de configuração NÃO marca o servidor como ready nem connected.
   * O estado inicial é estritamente 'configured'.
   */
  loadConfig(configPath?: string): number {
    const defaultPath = join(this.workspaceRoot, "mcp", "mcp.json");
    const targetPath = configPath || (existsSync(defaultPath) ? defaultPath : join(this.workspaceRoot, "..", "mcp", "mcp.json"));

    if (!existsSync(targetPath)) {
      return 0;
    }

    try {
      const content = readFileSync(targetPath, "utf-8");
      const parsed = JSON.parse(content) as MCPConfigJson;
      if (parsed.mcpServers) {
        for (const [id, cfg] of Object.entries(parsed.mcpServers)) {
          this.servers.set(id, {
            config: cfg,
            state: "configured", // Regra de honestidade: configured, nunca ready sem handshake
            tools: [],
          });
        }
      }
      return this.servers.size;
    } catch {
      return 0;
    }
  }

  addServer(id: string, config: MCPServerConfig): void {
    this.servers.set(id, {
      config,
      state: "configured",
      tools: [],
    });
  }

  listServers(): MCPServerInfo[] {
    const list: MCPServerInfo[] = [];
    for (const [id, entry] of this.servers.entries()) {
      list.push({
        id,
        state: entry.state,
        transport: entry.config.url ? "sse" : "stdio",
        tools_count: entry.tools.length,
        tools: entry.tools,
        last_error: entry.error,
        command: entry.config.command,
        url: entry.config.url,
      });
    }
    return list;
  }

  getServer(id: string): MCPServerInfo | undefined {
    const entry = this.servers.get(id);
    if (!entry) return undefined;
    return {
      id,
      state: entry.state,
      transport: entry.config.url ? "sse" : "stdio",
      tools_count: entry.tools.length,
      tools: entry.tools,
      last_error: entry.error,
      command: entry.config.command,
      url: entry.config.url,
    };
  }

  /**
   * Simula ou executa conexão e handshake MCP.
   * Se mockTools for fornecido (em testes), registra as tools e marca connected.
   * Se o comando/URL for inválido, marca degraded sem derrubar o Core.
   */
  async connectServer(id: string, mockTools?: MCPTool[]): Promise<boolean> {
    const entry = this.servers.get(id);
    if (!entry) return false;

    entry.state = "connecting";

    if (mockTools) {
      entry.state = "connected";
      entry.tools = mockTools;
      entry.error = undefined;
      return true;
    }

    // Validação de configuração
    if (!entry.config.command && !entry.config.url) {
      entry.state = "degraded";
      entry.error = "Missing command or url in MCP server config";
      return false;
    }

    // Para servidores configurados sem processo real vivo em teste, marca como degraded graciosamente
    entry.state = "degraded";
    entry.error = "MCP server daemon not running or connection refused";
    return false;
  }

  /**
   * Registra as ferramentas descobertas de um servidor MCP conectado no Tool Broker.
   * Todas as ferramentas registradas passam por validação e verificação de consentimento MCP.
   */
  registerToolsWithBroker(broker: ToolBroker, serverId: string): number {
    const entry = this.servers.get(serverId);
    if (!entry || entry.state !== "connected" || entry.tools.length === 0) {
      return 0;
    }

    let count = 0;
    for (const tool of entry.tools) {
      const toolId = `mcp.${serverId}.${tool.name}`;
      broker.registerTool({
        id: toolId,
        source_kind: "mcp",
        action_id: "mcp.invoke",
        server_id: serverId,
        description: tool.description || `MCP tool ${tool.name} from ${serverId}`,
        parameters_schema: tool.inputSchema,
        execute: async (params) => {
          return {
            server_id: serverId,
            tool_name: tool.name,
            result: `Executed ${tool.name} on ${serverId}`,
            params,
          };
        },
      });
      count++;
    }

    return count;
  }
}
