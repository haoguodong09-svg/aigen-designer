const SECRET_KEY_PATTERN = /\b(sk-[\w-]{8,}|AIza[\w-]{12,}|EKEY_v1:\S+)\b/gi;

const SENSITIVE_FIELD_NAMES = new Set([
  'api_key',
  'apikey',
  'authorization',
  'cookie',
  'secret',
  'token',
  'x-api-key',
  'x-goog-api-key',
]);

/**
 * 脱敏文本中的 API Key / Token / 密文信封，绝不泄露密钥到日志或 Trace
 */
export function redactSecrets(
  input: string,
  extraSecrets: string[] = [],
): string {
  if (!input) return input;
  let result = input.replaceAll(SECRET_KEY_PATTERN, '[REDACTED_SECRET]');
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 6) {
      result = result.split(secret).join('[REDACTED_SECRET]');
    }
  }
  return result;
}

const SENSITIVE_RAW_FIELD_RE = new RegExp(
  `("(?:${[...SENSITIVE_FIELD_NAMES].join('|')})"\\s*:\\s*")([^"\\\\]*(?:\\\\.[^"\\\\]*)*)("?)`,
  'gi',
);

/**
 * 对无法 JSON.parse 的原始/截断参数串同时执行前缀与敏感字段名脱敏
 */
export function redactRawSecretFields(
  input: string,
  extraSecrets: string[] = [],
): string {
  if (!input) return input;
  return redactSecrets(input, extraSecrets).replaceAll(
    SENSITIVE_RAW_FIELD_RE,
    '$1[REDACTED]$3',
  );
}

/**
 * 脱敏对象中的敏感字段（用于审计日志与错误上报）
 */
export function redactObject(
  value: unknown,
  extraSecrets: string[] = [],
  depth = 0,
): unknown {
  if (depth > 6) return '[MAX_DEPTH]';
  if (typeof value === 'string') return redactSecrets(value, extraSecrets);
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, extraSecrets, depth + 1));
  }
  const output: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    output[key] = SENSITIVE_FIELD_NAMES.has(key.toLowerCase())
      ? '[REDACTED]'
      : redactObject(val, extraSecrets, depth + 1);
  }
  return output;
}

/**
 * 将工具参数压缩为可读且脱敏的单行摘要
 */
export function summarizeRedactedArgs(
  args: unknown,
  maxLength = 180,
  extraSecrets: string[] = [],
): string {
  try {
    const serialized = JSON.stringify(redactObject(args, extraSecrets));
    if (!serialized) return '';
    return serialized.length > maxLength
      ? `${serialized.slice(0, maxLength - 3)}...`
      : serialized;
  } catch {
    return '[Unserializable]';
  }
}
