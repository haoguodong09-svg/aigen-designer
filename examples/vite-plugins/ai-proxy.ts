import type { Plugin } from 'vite';

import { Buffer } from 'node:buffer';
import process from 'node:process';

import { loadEnv } from 'vite';

const ALLOWED_PATH_SUFFIXES = [
  '/chat/completions',
  '/responses',
  '/messages',
  '/models',
  '/api/chat',
  '/api/tags',
];

function isAllowedTargetUrl(rawUrl: string, protocol: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (protocol === 'mcp') {
      return true;
    }
    if (parsed.pathname.includes(':streamGenerateContent')) {
      return true;
    }
    return ALLOWED_PATH_SUFFIXES.some((suffix) =>
      parsed.pathname.endsWith(suffix),
    );
  } catch {
    return false;
  }
}

function readRequestBody(req: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let ended = false;
    let settled = false;
    const listeners: Array<[string, (...args: any[]) => void]> = [];
    const cleanup = () => {
      for (const [evt, fn] of listeners) {
        req.off(evt, fn);
      }
      listeners.length = 0;
    };
    const attach = (evt: string, fn: (...args: any[]) => void) => {
      listeners.push([evt, fn]);
      req.on(evt, fn);
    };
    attach('data', (chunk: Buffer | string) => {
      chunks.push(Buffer.from(chunk));
    });
    attach('end', () => {
      ended = true;
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    attach('error', (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });
    const rejectAbort = () => {
      if (settled || ended) return;
      settled = true;
      cleanup();
      const abortErr = new Error('Client aborted request');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };
    attach('aborted', rejectAbort);
    attach('close', rejectAbort);
  });
}

const HOST_ENV_KEY_MAP: Record<string, string> = {
  'api.anthropic.com': 'AI_ANTHROPIC_API_KEY',
  'api.deepseek.com': 'AI_DEEPSEEK_API_KEY',
  'api.moonshot.cn': 'AI_MOONSHOT_API_KEY',
  'api.openai.com': 'AI_OPENAI_API_KEY',
  'api.scnet.cn': 'AI_SCNET_API_KEY',
  'api.siliconflow.cn': 'AI_SILICONFLOW_API_KEY',
  'ark.cn-beijing.volces.com': 'AI_VOLCENGINE_API_KEY',
  'dashscope.aliyuncs.com': 'AI_DASHSCOPE_API_KEY',
  'generativelanguage.googleapis.com': 'AI_GEMINI_API_KEY',
  'open.bigmodel.cn': 'AI_ZHIPU_API_KEY',
  'openrouter.ai': 'AI_OPENROUTER_API_KEY',
};

function getHostname(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function cleanSecret(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  return trimmed.replace(/^Bearer\s+/i, '').trim() || undefined;
}

export function resolveHostEnvKeyName(targetUrl: string): string | undefined {
  return HOST_ENV_KEY_MAP[getHostname(targetUrl)];
}

/**
 * 按目标域名严格解析代理使用的 API Key，禁止把单一全局密钥透传给无关服务商
 */
export function resolveProxyApiKey(params: {
  getEnv: (name: string) => string | undefined;
  headerKey?: string;
  protocol: string;
  targetUrl: string;
}): { envHint: string; key?: string; matchedEnv?: string } {
  const host = getHostname(params.targetUrl);
  const hostEnv = HOST_ENV_KEY_MAP[host];
  const fallbackHost = params.getEnv('AI_API_KEY_HOST')?.trim().toLowerCase();
  const fallbackAllowed = Boolean(fallbackHost && host === fallbackHost);
  const fallbackEnv =
    params.protocol === 'anthropic-messages'
      ? 'AI_ANTHROPIC_API_KEY'
      : params.protocol === 'google-gemini'
        ? 'AI_GEMINI_API_KEY'
        : undefined;

  const cleanedHeader = cleanSecret(params.headerKey);
  if (cleanedHeader) {
    return {
      envHint: hostEnv ?? fallbackEnv ?? 'AI_API_KEY',
      key: cleanedHeader,
    };
  }

  if (hostEnv) {
    const val = cleanSecret(params.getEnv(hostEnv));
    if (val) {
      return { envHint: hostEnv, key: val, matchedEnv: hostEnv };
    }
  }

  if (!hostEnv && fallbackEnv) {
    const val = cleanSecret(params.getEnv(fallbackEnv));
    if (val) {
      return { envHint: fallbackEnv, key: val, matchedEnv: fallbackEnv };
    }
  }

  if (fallbackAllowed) {
    const val = cleanSecret(params.getEnv('AI_API_KEY'));
    if (val) {
      return { envHint: 'AI_API_KEY', key: val, matchedEnv: 'AI_API_KEY' };
    }
  }

  const hintName = hostEnv ?? fallbackEnv ?? 'AI_API_KEY';
  const extraHint = hostEnv
    ? `（若仍使用通用 AI_API_KEY，请同时设置 AI_API_KEY_HOST=${host}）`
    : `（若使用通用 AI_API_KEY，请同时设置 AI_API_KEY_HOST=${host || '目标域名'} 明确绑定域名，避免密钥发往其他服务商）`;
  return { envHint: `${hintName}${extraHint}` };
}

/**
 * 开发态 AI 通用流式代理中间件（/api/ai/proxy）
 * - 支持透传 SSE / NDJSON 流与 GET 模型列表
 * - 按目标域名隔离服务端环境变量密钥（如 AI_SCNET_API_KEY / AI_DEEPSEEK_API_KEY）
 * - 绝不向控制台输出任何 API Key 或 Authorization 头
 */
export function aiDevProxyPlugin(): Plugin {
  let localEnv: Record<string, string> = {};

  const getEnv = (name: string): string | undefined =>
    process.env[name] || localEnv[name];

  return {
    configResolved(config) {
      localEnv = loadEnv(config.mode, config.root, 'AI_');
    },
    configureServer(server) {
      server.middlewares.use('/api/ai/proxy', async (req, res) => {
        const targetUrl = String(req.headers['x-ai-target-url'] ?? '').trim();
        const protocol = String(req.headers['x-ai-protocol'] ?? 'openai-chat');

        if (!targetUrl || !isAllowedTargetUrl(targetUrl, protocol)) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: { message: '缺少或不允许的 X-AI-Target-URL' },
            }),
          );
          return;
        }

        const headers: Record<string, string> = {};
        if (req.headers['content-type']) {
          headers['Content-Type'] = String(req.headers['content-type']);
        }
        const readHeader = (name: string): string | undefined => {
          const val = req.headers[name];
          const str = Array.isArray(val) ? val[0] : val;
          return str?.trim() || undefined;
        };

        const sendMissingKey = (envHint: string) => {
          const host = getHostname(targetUrl) || targetUrl;
          res.statusCode = 401;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: {
                message: `未检测到 ${host} 对应的 API Key：请在「设置 → 模型服务」为当前服务商保存 API Key，或在 examples/.env.local 配置 ${envHint}。`,
              },
            }),
          );
        };

        if (protocol === 'anthropic-messages') {
          headers['anthropic-version'] = String(
            req.headers['anthropic-version'] ?? '2023-06-01',
          );
          const resolved = resolveProxyApiKey({
            getEnv,
            headerKey: readHeader('x-api-key'),
            protocol,
            targetUrl,
          });
          if (!resolved.key) {
            sendMissingKey(resolved.envHint);
            return;
          }
          headers['x-api-key'] = resolved.key;
        } else if (protocol === 'google-gemini') {
          const resolved = resolveProxyApiKey({
            getEnv,
            headerKey: readHeader('x-goog-api-key'),
            protocol,
            targetUrl,
          });
          if (!resolved.key) {
            sendMissingKey(resolved.envHint);
            return;
          }
          headers['x-goog-api-key'] = resolved.key;
        } else if (protocol !== 'ollama-native' && protocol !== 'mcp') {
          const resolved = resolveProxyApiKey({
            getEnv,
            headerKey: readHeader('authorization'),
            protocol,
            targetUrl,
          });
          if (!resolved.key) {
            sendMissingKey(resolved.envHint);
            return;
          }
          headers.Authorization = `Bearer ${resolved.key}`;
        }

        const upstreamController = new AbortController();
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
        let clientDisconnected = false;

        const handleClientDisconnect = () => {
          if (res.writableEnded) return;
          clientDisconnected = true;
          if (!upstreamController.signal.aborted) {
            upstreamController.abort();
          }
          if (reader) {
            void reader.cancel().catch(() => {});
          }
        };

        res.on('close', handleClientDisconnect);
        req.on('aborted', handleClientDisconnect);

        try {
          const method = req.method === 'GET' ? 'GET' : 'POST';
          const body =
            method === 'POST' ? await readRequestBody(req) : undefined;
          if (clientDisconnected || res.destroyed) {
            return;
          }

          const upstream = await fetch(targetUrl, {
            body,
            headers,
            method,
            signal: upstreamController.signal,
          });

          if (clientDisconnected || res.destroyed) {
            void upstream.body?.cancel().catch(() => {});
            return;
          }

          res.statusCode = upstream.status;
          const ct = upstream.headers.get('content-type');
          if (ct) res.setHeader('Content-Type', ct);
          if (
            ct &&
            (ct.includes('text/event-stream') || ct.includes('ndjson'))
          ) {
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders?.();
          }

          // 仅在开发态上游返回 4xx/5xx 时打印安全结构元数据（零密钥、零提示正文）
          if (upstream.status >= 400 && method === 'POST' && body) {
            try {
              const parsed = JSON.parse(body) as {
                max_tokens?: number;
                messages?: Array<{
                  reasoning_content?: unknown;
                  role?: string;
                  tool_calls?: Array<{ function?: { arguments?: string } }>;
                }>;
                model?: string;
                thinking?: unknown;
                tools?: unknown[];
              };
              const msgs = Array.isArray(parsed.messages)
                ? parsed.messages
                : [];
              let toolCallCount = 0;
              let hasInvalidToolArgs = false;
              let hasReasoningContent = false;
              for (const m of msgs) {
                if (m && 'reasoning_content' in m) hasReasoningContent = true;
                if (Array.isArray(m?.tool_calls)) {
                  toolCallCount += m.tool_calls.length;
                  for (const tc of m.tool_calls) {
                    const argStr = tc?.function?.arguments;
                    if (typeof argStr === 'string' && argStr.trim()) {
                      try {
                        JSON.parse(argStr);
                      } catch {
                        hasInvalidToolArgs = true;
                      }
                    }
                  }
                }
              }
              console.warn('[aigen:ai-proxy] upstream error metadata:', {
                bodyBytes: Buffer.byteLength(body, 'utf8'),
                hasInvalidToolArgs,
                hasReasoningContent,
                hasThinking: parsed.thinking !== undefined,
                maxTokens: parsed.max_tokens,
                messageCount: msgs.length,
                model: parsed.model,
                status: upstream.status,
                toolCallCount,
                toolsSchemaCount: Array.isArray(parsed.tools)
                  ? parsed.tools.length
                  : 0,
              });
            } catch {
              // 忽略非 JSON 请求体
            }
          }

          if (!upstream.body) {
            if (!res.writableEnded && !res.destroyed) {
              res.end();
            }
            return;
          }

          reader = upstream.body.getReader();
          try {
            while (true) {
              if (clientDisconnected || res.writableEnded || res.destroyed) {
                await reader.cancel().catch(() => {});
                break;
              }
              const { done, value } = await reader.read();
              if (done) break;
              if (clientDisconnected || res.writableEnded || res.destroyed) {
                await reader.cancel().catch(() => {});
                break;
              }
              res.write(Buffer.from(value));
            }
          } finally {
            try {
              reader.releaseLock();
            } catch {
              // ignore
            }
            reader = undefined;
          }
          if (!res.writableEnded && !res.destroyed) {
            res.end();
          }
        } catch (error) {
          const isAbort =
            clientDisconnected ||
            upstreamController.signal.aborted ||
            res.destroyed ||
            (error instanceof Error && error.name === 'AbortError');
          if (isAbort || res.headersSent) {
            if (!res.writableEnded && !res.destroyed) {
              res.end();
            }
            return;
          }
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: {
                message: `代理请求失败: ${error instanceof Error ? error.message : String(error)}`,
              },
            }),
          );
        } finally {
          res.off('close', handleClientDisconnect);
          req.off('aborted', handleClientDisconnect);
        }
      });
    },
    name: 'aigen:ai-dev-proxy',
  };
}
