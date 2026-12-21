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
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * 开发态 AI 通用流式代理中间件（/api/ai/proxy）
 * - 支持透传 SSE / NDJSON 流与 GET 模型列表
 * - 密钥由服务端环境变量 AI_API_KEY / AI_ANTHROPIC_API_KEY / AI_GEMINI_API_KEY 注入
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

        const getCleanEnv = (name: string): string | undefined => {
          const raw = getEnv(name)?.trim();
          if (!raw) return undefined;
          return raw.replace(/^Bearer\s+/i, '').trim() || undefined;
        };

        const headers: Record<string, string> = {};
        if (req.headers['content-type']) {
          headers['Content-Type'] = String(req.headers['content-type']);
        }
        const readHeader = (name: string): string | undefined => {
          const val = req.headers[name];
          const str = Array.isArray(val) ? val[0] : val;
          return str?.trim() || undefined;
        };

        if (protocol === 'anthropic-messages') {
          headers['anthropic-version'] = String(
            req.headers['anthropic-version'] ?? '2023-06-01',
          );
          const key =
            readHeader('x-api-key') ||
            getCleanEnv('AI_ANTHROPIC_API_KEY') ||
            getCleanEnv('AI_API_KEY');
          if (!key) {
            res.statusCode = 401;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                error: {
                  message:
                    '未检测到 API Key：请在「设置 → 模型服务」为当前服务商保存 API Key，或在 examples/.env.local 配置 AI_ANTHROPIC_API_KEY / AI_API_KEY。',
                },
              }),
            );
            return;
          }
          headers['x-api-key'] = key;
        } else if (protocol === 'google-gemini') {
          const key =
            readHeader('x-goog-api-key') ||
            getCleanEnv('AI_GEMINI_API_KEY') ||
            getCleanEnv('AI_API_KEY');
          if (!key) {
            res.statusCode = 401;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                error: {
                  message:
                    '未检测到 API Key：请在「设置 → 模型服务」为当前服务商保存 API Key，或在 examples/.env.local 配置 AI_GEMINI_API_KEY / AI_API_KEY。',
                },
              }),
            );
            return;
          }
          headers['x-goog-api-key'] = key;
        } else if (protocol !== 'ollama-native' && protocol !== 'mcp') {
          const rawAuth = readHeader('authorization');
          const bearerFromReq = rawAuth
            ? rawAuth.replace(/^Bearer\s+/i, '').trim()
            : '';
          const key = bearerFromReq || getCleanEnv('AI_API_KEY');
          if (!key) {
            res.statusCode = 401;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                error: {
                  message:
                    '未检测到 API Key：请在「设置 → 模型服务」为当前服务商保存 API Key，或在 examples/.env.local 配置 AI_API_KEY。',
                },
              }),
            );
            return;
          }
          headers.Authorization = `Bearer ${key}`;
        }

        try {
          const method = req.method === 'GET' ? 'GET' : 'POST';
          const body =
            method === 'POST' ? await readRequestBody(req) : undefined;
          const upstream = await fetch(targetUrl, {
            body,
            headers,
            method,
          });

          res.statusCode = upstream.status;
          const ct = upstream.headers.get('content-type');
          if (ct) res.setHeader('Content-Type', ct);

          if (!upstream.body) {
            res.end();
            return;
          }

          const reader = upstream.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(Buffer.from(value));
          }
          res.end();
        } catch (error) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: {
                message: `代理请求失败: ${error instanceof Error ? error.message : String(error)}`,
              },
            }),
          );
        }
      });
    },
    name: 'aigen:ai-dev-proxy',
  };
}
