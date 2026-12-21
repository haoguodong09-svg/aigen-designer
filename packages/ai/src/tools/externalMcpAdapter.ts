import type { AiToolResult } from '@aigen-designer/types';

import type { AiToolDefinition } from './toolRegistry';

import { parseSseStream } from '../providers/streamParsers';

/**
 * 外部 MCP Server 配置
 */
export interface ExternalMcpServerConfig {
  enabled: boolean;
  headers?: Record<string, string>;
  id: string;
  name: string;
  proxyUrl?: string;
  transport: 'sse' | 'streamable-http';
  url: string;
  useProxy?: boolean;
}

export interface ExternalMcpServerState {
  config: ExternalMcpServerConfig;
  error?: string;
  status: 'connected' | 'connecting' | 'disconnected' | 'error';
  toolNames: string[];
}

export interface ExternalMcpClientAdapter {
  connect: (config: ExternalMcpServerConfig) => Promise<AiToolDefinition[]>;
  disconnect: (serverId: string) => Promise<void>;
}

interface McpRemoteToolSchema {
  description?: string;
  inputSchema?: Record<string, unknown>;
  name: string;
}

interface JsonRpcResponse {
  error?: { code?: number; message?: string };
  id?: number | string;
  result?: Record<string, unknown>;
}

async function readJsonRpcResponse(res: Response): Promise<JsonRpcResponse> {
  const ct = res.headers.get('content-type') ?? '';
  if (ct.includes('text/event-stream') && res.body) {
    for await (const evt of parseSseStream(res.body)) {
      if (!evt.data || evt.data === '[DONE]') continue;
      try {
        const parsed = JSON.parse(evt.data) as JsonRpcResponse;
        if ('result' in parsed || 'error' in parsed) {
          return parsed;
        }
      } catch {
        continue;
      }
    }
    throw new Error('SSE 响应流未返回有效的 JSON-RPC 结果');
  }
  return (await res.json()) as JsonRpcResponse;
}

/**
 * 浏览器端轻量 MCP JSON-RPC 2.0 客户端适配器（支持 StreamableHTTP 与 SSE 响应解析）
 * - 支持通过 proxyUrl 转发以绕过浏览器 CORS 限制
 * - 外部工具名称自动加命名空间前缀 `mcp_<serverId>_<toolName>`，避免覆盖内置工具
 */
export function createHttpMcpClientAdapter(): ExternalMcpClientAdapter {
  const sessions = new Map<string, string>();
  let seq = 1;

  function buildRequest(
    config: ExternalMcpServerConfig,
    sessionId?: string,
  ): { headers: Record<string, string>; url: string } {
    const headers: Record<string, string> = {
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
      ...config.headers,
    };
    if (sessionId) {
      headers['Mcp-Session-Id'] = sessionId;
    }
    if (config.useProxy && config.proxyUrl) {
      headers['X-AI-Protocol'] = 'mcp';
      headers['X-AI-Target-URL'] = config.url;
      return { headers, url: config.proxyUrl };
    }
    return { headers, url: config.url };
  }

  async function rpc(
    config: ExternalMcpServerConfig,
    method: string,
    params: Record<string, unknown> = {},
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const id = seq++;
    const sessionId = sessions.get(config.id);
    const { headers, url } = buildRequest(config, sessionId);
    const res = await fetch(url, {
      body: JSON.stringify({
        id,
        jsonrpc: '2.0',
        method,
        params,
      }),
      headers,
      method: 'POST',
      signal,
    });
    const newSessionId = res.headers.get('mcp-session-id');
    if (newSessionId) {
      sessions.set(config.id, newSessionId);
    }
    if (!res.ok) {
      throw new Error(
        `MCP HTTP ${res.status}: ${res.statusText || '请求失败'}`,
      );
    }
    const payload = await readJsonRpcResponse(res);
    if (payload.error) {
      throw new Error(
        `MCP RPC 错误 (${payload.error.code ?? -1}): ${payload.error.message ?? '未知错误'}`,
      );
    }
    return payload.result ?? {};
  }

  return {
    async connect(
      config: ExternalMcpServerConfig,
    ): Promise<AiToolDefinition[]> {
      try {
        await rpc(config, 'initialize', {
          capabilities: {},
          clientInfo: { name: 'aigen-designer-ai', version: '1.1.13' },
          protocolVersion: '2024-11-05',
        });
      } catch {
        // 无状态 MCP 端点可能跳过 initialize
      }

      const listResult = await rpc(config, 'tools/list', {});
      const remoteTools = Array.isArray(listResult.tools)
        ? (listResult.tools as McpRemoteToolSchema[])
        : [];

      const safeServerKey = config.id.replaceAll(/[^\w-]/g, '_');

      return remoteTools
        .filter((item) => Boolean(item?.name))
        .map<AiToolDefinition>((remote) => ({
          description: `[MCP:${config.name}] ${remote.description ?? remote.name}`,
          domain: 'designer',
          async execute(args, ctx): Promise<AiToolResult> {
            try {
              const callRes = await rpc(
                config,
                'tools/call',
                { arguments: args, name: remote.name },
                ctx.signal,
              );
              return {
                data: callRes,
                ok: !callRes.isError,
                ...(callRes.isError ? { error: JSON.stringify(callRes) } : {}),
              };
            } catch (error) {
              return {
                error: error instanceof Error ? error.message : String(error),
                ok: false,
              };
            }
          },
          name: `mcp_${safeServerKey}_${remote.name}`,
          parameters: remote.inputSchema ?? {
            properties: {},
            type: 'object',
          },
          riskLevel: 'write',
          summarizeImpact(args) {
            return {
              details: [
                `服务: ${config.name}`,
                `远端工具: ${remote.name}`,
                `参数: ${JSON.stringify(args).slice(0, 120)}`,
              ],
              headline: `调用外部 MCP 工具 ${remote.name}`,
              riskLevel: 'write',
            };
          },
        }));
    },

    async disconnect(serverId: string): Promise<void> {
      sessions.delete(serverId);
    },
  };
}
