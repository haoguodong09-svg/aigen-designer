import type { AiProviderConfig } from '@aigen-designer/types';

import { redactSecrets } from '../security/redactor';
import { ProviderHttpError } from './types';

export function trimTrailingSlash(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/**
 * 构建真实请求 URL 与 Headers（统一支持 proxyUrl 转发）
 */
export function buildProviderFetchRequest(
  provider: AiProviderConfig,
  relativePath: string,
  extraHeaders: Record<string, string> = {},
): { headers: Record<string, string>; url: string } {
  const cleanBase = trimTrailingSlash(provider.baseUrl);
  const cleanPath = relativePath.startsWith('/')
    ? relativePath
    : `/${relativePath}`;
  const targetUrl = `${cleanBase}${cleanPath}`;

  const headers: Record<string, string> = {
    ...provider.customHeaders,
    ...extraHeaders,
  };

  if (provider.useProxy && provider.proxyUrl) {
    headers['X-AI-Target-URL'] = targetUrl;
    headers['X-AI-Protocol'] = provider.protocol;
    return {
      headers,
      url: provider.proxyUrl,
    };
  }

  return { headers, url: targetUrl };
}

/**
 * 读取并脱敏 HTTP 非 2xx 响应体，保留原始状态码与错误详情（根治 BUG-002）
 */
export async function throwForBadResponse(
  response: Response,
  knownSecrets: string[] = [],
): Promise<never> {
  let detail = '';
  let code: string | undefined;
  try {
    const rawText = await response.text();
    if (rawText) {
      try {
        const parsed = JSON.parse(rawText) as Record<string, any>;
        detail =
          parsed?.error?.message ??
          parsed?.message ??
          parsed?.detail ??
          rawText;
        code =
          typeof parsed?.error?.code === 'string'
            ? parsed.error.code
            : typeof parsed?.code === 'string'
              ? parsed.code
              : undefined;
      } catch {
        detail = rawText;
      }
    }
  } catch {
    detail = response.statusText || '请求失败';
  }
  const safeDetail = redactSecrets(
    String(detail || response.statusText || '未知错误').slice(0, 600),
    knownSecrets,
  );
  throw new ProviderHttpError(
    `HTTP ${response.status}: ${safeDetail}`,
    response.status,
    code,
  );
}

/**
 * 通用 SSE 事件流解析器（处理分片、多行 data、event 字段与 [DONE]）
 */
export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<{ data: string; event?: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf8');
  let buffer = '';

  const flushBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let event: string | undefined;
    const dataLines: string[] = [];
    for (const line of lines) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return null;
    return { data: dataLines.join('\n'), event };
  };

  let streamDone = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        streamDone = true;
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      let sepIndex = buffer.search(/\r?\n\r?\n/);
      while (sepIndex !== -1) {
        const match = buffer.match(/\r?\n\r?\n/);
        const sepLen = match ? match[0].length : 2;
        const block = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + sepLen);
        const parsed = flushBlock(block);
        if (parsed) yield parsed;
        sepIndex = buffer.search(/\r?\n\r?\n/);
      }
    }
    const tail = buffer.trim();
    if (tail) {
      const parsed = flushBlock(tail);
      if (parsed) yield parsed;
    }
  } finally {
    if (!streamDone) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}

/**
 * 通用 NDJSON 流解析器（Ollama 原生 /api/chat 使用）
 */
export async function* parseNdjsonStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<Record<string, any>> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf8');
  let buffer = '';

  let streamDone = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        streamDone = true;
        break;
      }
      buffer += decoder.decode(value, { stream: true });

      let nlIndex = buffer.indexOf('\n');
      while (nlIndex !== -1) {
        const line = buffer.slice(0, nlIndex).trim();
        buffer = buffer.slice(nlIndex + 1);
        if (line) {
          yield JSON.parse(line) as Record<string, any>;
        }
        nlIndex = buffer.indexOf('\n');
      }
    }
    const tail = buffer.trim();
    if (tail) {
      yield JSON.parse(tail) as Record<string, any>;
    }
  } finally {
    if (!streamDone) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
    }
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
}
