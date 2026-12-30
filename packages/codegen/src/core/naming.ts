/**
 * 标识符命名与字面量序列化工具（纯函数，零外部依赖）
 */

const RESERVED_JS_WORDS = new Set([
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'import',
  'in',
  'instanceof',
  'let',
  'new',
  'null',
  'return',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

export function toCamelCase(input: string, fallback = 'item'): string {
  const cleaned = String(input || '')
    .replaceAll(/[^a-z0-9$]+/gi, ' ')
    .trim();
  if (!cleaned) return fallback;
  const parts = cleaned.split(/\s+/).filter(Boolean);
  const joined = parts
    .map((part, idx) => {
      if (idx === 0) {
        return part.charAt(0).toLowerCase() + part.slice(1);
      }
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join('');
  return sanitizeIdentifier(joined, fallback);
}

export function toPascalCase(
  input: string,
  fallback = 'GeneratedPage',
): string {
  const camel = toCamelCase(input, fallback);
  const pascal = camel.charAt(0).toUpperCase() + camel.slice(1);
  return sanitizeIdentifier(pascal, fallback);
}

export function toKebabCase(input: string): string {
  return String(input || '')
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replaceAll(/[_\s]+/g, '-')
    .toLowerCase();
}

export function sanitizeIdentifier(input: string, fallback = 'val'): string {
  let id = String(input || '').replaceAll(/[^\w$]/g, '_');
  if (!id) id = fallback;
  if (/^\d/.test(id)) id = `_${id}`;
  if (RESERVED_JS_WORDS.has(id)) id = `${id}Val`;
  return id;
}

export function isValidJsIdentifier(key: string): boolean {
  return /^[A-Z_$][\w$]*$/i.test(key) && !RESERVED_JS_WORDS.has(key);
}

function parsePathSegments(path: string): string[] {
  const segments: string[] = [];
  let i = 0;
  const len = path.length;
  let current = '';
  const flush = () => {
    if (current) {
      segments.push(current);
      current = '';
    }
  };
  while (i < len) {
    const ch = path[i];
    if (ch === '.') {
      flush();
      i += 1;
      continue;
    }
    if (ch === '[') {
      const next = path[i + 1];
      if (next === "'" || next === '"') {
        const quote = next;
        let j = i + 2;
        let key = '';
        let closed = false;
        while (j < len) {
          if (path[j] === '\\' && j + 1 < len) {
            key += path[j + 1];
            j += 2;
            continue;
          }
          if (path[j] === quote) {
            if (path[j + 1] === ']') {
              closed = true;
              i = j + 2;
              break;
            }
            break;
          }
          key += path[j];
          j += 1;
        }
        if (closed) {
          flush();
          segments.push(key);
          continue;
        }
      } else {
        const closeIdx = path.indexOf(']', i + 1);
        if (closeIdx !== -1) {
          const inner = path.slice(i + 1, closeIdx);
          if (/^\d+$/.test(inner)) {
            flush();
            segments.push(inner);
            i = closeIdx + 1;
            continue;
          }
        }
      }
    }
    current += ch;
    i += 1;
  }
  flush();
  return segments;
}

/**
 * 构建对象属性访问路径表达式：
 * `buildMemberAccess('formData', 'user.address.city')` -> `formData.user.address.city`
 * `buildMemberAccess('formData', 'user.0.name')` -> `formData.user[0].name`
 */
export function buildMemberAccess(rootExpr: string, path: string): string {
  const trimmed = String(path || '').trim();
  if (!trimmed) return rootExpr;
  const segments = parsePathSegments(trimmed);
  let expr = rootExpr;
  for (const seg of segments) {
    if (/^\d+$/.test(seg)) {
      expr += `[${seg}]`;
    } else if (/^[A-Z_$][\w$]*$/i.test(seg)) {
      expr += `.${seg}`;
    } else {
      expr += `[${toSingleQuotedJsString(seg)}]`;
    }
  }
  return expr;
}

/**
 * 构建可选链属性访问路径表达式（用于只读求值防空指针）
 */
export function buildOptionalMemberAccess(
  rootExpr: string,
  path: string,
): string {
  const trimmed = String(path || '').trim();
  if (!trimmed) return rootExpr;
  const segments = parsePathSegments(trimmed);
  let expr = rootExpr;
  for (const seg of segments) {
    if (/^\d+$/.test(seg)) {
      expr += `?.[${seg}]`;
    } else if (/^[A-Z_$][\w$]*$/i.test(seg)) {
      expr += `?.${seg}`;
    } else {
      expr += `?.[${toSingleQuotedJsString(seg)}]`;
    }
  }
  return expr;
}

/**
 * 安全 JSON 字符串字面量序列化：转义 `</script` 与 `<!--`，防止内嵌 `<script>` 被提前闭合
 */
function safeJsonString(value: string): string {
  return JSON.stringify(value)
    .replaceAll(/<\/(script)/gi, String.raw`\u003c/$1`)
    .replaceAll('<!--', String.raw`\u003c!--`);
}

function escapeScriptClose(source: string): string {
  return source
    .replaceAll(/<\/(script)/gi, String.raw`\x3c/$1`)
    .replaceAll('<!--', String.raw`\x3c!--`);
}

/**
 * 将任意可序列化 JS 值转换为合法的 JS/TS 源码字面量
 */
export function toJsLiteral(value: unknown, indent = 0): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NaN';
    if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : '-Infinity';
    return String(value);
  }
  if (typeof value === 'string') return safeJsonString(value);
  if (value instanceof RegExp) return escapeScriptClose(value.toString());
  if (value instanceof Date) {
    return `new Date(${safeJsonString(value.toISOString())})`;
  }
  if (typeof value === 'function') {
    return escapeScriptClose(value.toString());
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const pad = ' '.repeat(indent + 2);
    const closePad = ' '.repeat(indent);
    const items = value.map((item) => `${pad}${toJsLiteral(item, indent + 2)}`);
    return `[\n${items.join(',\n')},\n${closePad}]`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).filter(
      ([, v]) => v !== undefined,
    );
    if (entries.length === 0) return '{}';
    const pad = ' '.repeat(indent + 2);
    const closePad = ' '.repeat(indent);
    const lines = entries.map(([k, v]) => {
      const keyCode = /^[A-Z_$][\w$]*$/i.test(k) ? k : safeJsonString(k);
      return `${pad}${keyCode}: ${toJsLiteral(v, indent + 2)}`;
    });
    return `{\n${lines.join(',\n')},\n${closePad}}`;
  }
  return safeJsonString(String(value));
}

/**
 * HTML 属性值转义（用于双引号包裹的模板属性）
 */
export function escapeAttr(value: string): string {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'object' ||
    typeof value === 'function' ||
    typeof value === 'symbol'
  ) {
    return '';
  }
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function findTemplateInterpolationEndSimple(
  src: string,
  startIdx: number,
): number {
  let depth = 1;
  let i = startIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '`') {
      i += 1;
      while (i < src.length) {
        if (src[i] === '\\') {
          i += 2;
          continue;
        }
        if (src[i] === '`') {
          i += 1;
          break;
        }
        if (src[i] === '$' && src[i + 1] === '{') {
          const innerEnd = findTemplateInterpolationEndSimple(src, i + 2);
          if (innerEnd === -1) return -1;
          i = innerEnd + 1;
          continue;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return -1;
}

const REGEX_PREV_KEYWORDS = new Set([
  'case',
  'delete',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

function canStartRegex(prevNonWsChar: string, prevWord: string): boolean {
  if (!prevNonWsChar) return true;
  if ('([{:;,=!&|?+-*%^~'.includes(prevNonWsChar)) return true;
  return REGEX_PREV_KEYWORDS.has(prevWord);
}

/**
 * 将 JS 表达式源码中的双引号字符串字面量转为单引号（并转义单引号/模板字符串内裸双引号），
 * 避免在 `format: false` 时双引号包裹的 Vue 指令属性产生 `&quot;` 导致 vue-tsc 解析报错。
 */
export function convertDoubleToSingleQuotes(expr: string): string {
  let out = '';
  let i = 0;
  let prevNonWsChar = '';
  let prevWord = '';

  const recordToken = (ch: string, word = '') => {
    if (!/\s/.test(ch)) {
      prevNonWsChar = ch;
      prevWord = word;
    }
  };

  while (i < expr.length) {
    const ch = expr[i];

    // 保留单引号字符串（将双引号转为 \x22 防止 escapeAttr 产出 &quot;）
    if (ch === "'") {
      out += "'";
      i += 1;
      while (i < expr.length) {
        const c = expr[i];
        if (c === '\\' && i + 1 < expr.length) {
          const next = expr[i + 1];
          out += next === '"' ? String.raw`\x22` : expr.slice(i, i + 2);
          i += 2;
          continue;
        }
        if (c === '"') {
          out += String.raw`\x22`;
          i += 1;
          continue;
        }
        out += c;
        i += 1;
        if (c === "'") break;
      }
      recordToken("'");
      continue;
    }

    // 将双引号字符串转为单引号字符串（内部 \" 转为 \x22 避免重新产出 &quot;）
    if (ch === '"') {
      out += "'";
      i += 1;
      while (i < expr.length) {
        const c = expr[i];
        if (c === '\\' && i + 1 < expr.length) {
          const next = expr[i + 1];
          out += next === '"' ? String.raw`\x22` : expr.slice(i, i + 2);
          i += 2;
          continue;
        }
        if (c === '"') {
          out += "'";
          i += 1;
          break;
        }
        switch (c) {
          case '\n': {
            out += String.raw`\n`;
            break;
          }
          case '\r': {
            out += String.raw`\r`;
            break;
          }
          case "'": {
            out += String.raw`\'`;
            break;
          }
          default: {
            out += c;
            break;
          }
        }
        i += 1;
      }
      recordToken("'");
      continue;
    }

    // 模板字符串：保留静态段（双引号转为 \x22），递归处理 ${...}
    if (ch === '`') {
      out += '`';
      i += 1;
      while (i < expr.length) {
        const c = expr[i];
        if (c === '\\' && i + 1 < expr.length) {
          const next = expr[i + 1];
          out += next === '"' ? String.raw`\x22` : expr.slice(i, i + 2);
          i += 2;
          continue;
        }
        if (c === '`') {
          out += '`';
          i += 1;
          break;
        }
        if (c === '$' && expr[i + 1] === '{') {
          const closeIdx = findTemplateInterpolationEndSimple(expr, i + 2);
          if (closeIdx === -1) {
            out += expr.slice(i).replaceAll('"', String.raw`\x22`);
            i = expr.length;
            break;
          }
          const inner = expr.slice(i + 2, closeIdx);
          out += `\${${convertDoubleToSingleQuotes(inner)}}`;
          i = closeIdx + 1;
          continue;
        }
        out += c === '"' ? String.raw`\x22` : c;
        i += 1;
      }
      recordToken('`');
      continue;
    }

    // 注释保留（双引号替换为空安全单引号，避免内联属性产出 &quot;）
    if (ch === '/' && expr[i + 1] === '/') {
      const nl = expr.indexOf('\n', i + 2);
      const end = nl === -1 ? expr.length : nl;
      out += expr.slice(i, end).replaceAll('"', "'");
      i = end;
      continue;
    }
    if (ch === '/' && expr[i + 1] === '*') {
      const end = expr.indexOf('*/', i + 2);
      const next = end === -1 ? expr.length : end + 2;
      out += expr.slice(i, next).replaceAll('"', "'");
      i = next;
      continue;
    }

    // 正则字面量原样跳过（并将 " / \" 转为 \x22，兼容 /u 模式且避免产出 &quot;）
    if (ch === '/' && canStartRegex(prevNonWsChar, prevWord)) {
      let j = i + 1;
      let inCharClass = false;
      let closed = false;
      let regexOut = '/';
      while (j < expr.length) {
        const c = expr[j];
        if (c === '\\' && j + 1 < expr.length) {
          const next = expr[j + 1];
          regexOut += next === '"' ? String.raw`\x22` : expr.slice(j, j + 2);
          j += 2;
          continue;
        }
        if (c === '"') {
          regexOut += String.raw`\x22`;
          j += 1;
          continue;
        }
        if (c === '[') inCharClass = true;
        else if (c === ']') inCharClass = false;
        else if (c === '/' && !inCharClass) {
          regexOut += '/';
          j += 1;
          while (j < expr.length && /[a-z]/i.test(expr[j])) {
            regexOut += expr[j];
            j += 1;
          }
          closed = true;
          break;
        } else if (c === '\n') {
          break;
        }
        regexOut += c;
        j += 1;
      }
      if (closed) {
        out += regexOut;
        i = j;
        recordToken('/');
        continue;
      }
    }

    // 跟踪标识符以辅助判断正则上下文
    if (/[a-z_$]/i.test(ch)) {
      let j = i + 1;
      while (j < expr.length && /[\w$]/.test(expr[j])) j += 1;
      const word = expr.slice(i, j);
      out += word;
      recordToken(word[word.length - 1], word);
      i = j;
      continue;
    }

    out += ch;
    recordToken(ch);
    i += 1;
  }
  return out;
}

/**
 * Vue 模板动态指令表达式专用转义（先将内联双引号字面量转为单引号，再执行 HTML 属性转义）
 */
export function escapeExprAttr(value: string): string {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'object' ||
    typeof value === 'function' ||
    typeof value === 'symbol'
  ) {
    return '';
  }
  return escapeAttr(convertDoubleToSingleQuotes(String(value)));
}

/**
 * 将字符串转为单引号 JS 字符串字面量（安全嵌入双引号包裹的 Vue 模板指令表达式内，避免嵌套双引号）
 */
export function toSingleQuotedJsString(value: string): string {
  const escaped = String(value)
    .replaceAll('\\', '\\\\')
    .replaceAll("'", String.raw`\'`)
    .replaceAll('"', String.raw`\x22`)
    .replaceAll('\n', String.raw`\n`)
    .replaceAll('\r', String.raw`\r`)
    .replaceAll(/<\/(script)/gi, String.raw`\x3c/$1`)
    .replaceAll('<!--', String.raw`\x3c!--`);
  return `'${escaped}'`;
}

/**
 * HTML 文本插值安全转义（避免文本中包含 `{{` / `<` 破坏模板语法）
 */
export function escapeTemplateText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('{{', '&#123;&#123;')
    .replaceAll('}}', '&#125;&#125;');
}

/**
 * 唯一标识符分配器
 */
export class UniqueNameAllocator {
  private used = new Set<string>();

  constructor(reserved: Iterable<string> = []) {
    for (const name of reserved) {
      this.used.add(name);
    }
  }

  public allocate(hint: string, fallback = 'item'): string {
    const base = toCamelCase(hint, fallback);
    if (!this.used.has(base)) {
      this.used.add(base);
      return base;
    }
    let idx = 2;
    while (this.used.has(`${base}${idx}`)) {
      idx += 1;
    }
    const next = `${base}${idx}`;
    this.used.add(next);
    return next;
  }

  public allocateExact(name: string, fallback = 'item'): string {
    const base = sanitizeIdentifier(name, fallback);
    if (!this.used.has(base)) {
      this.used.add(base);
      return base;
    }
    let idx = 2;
    while (this.used.has(`${base}${idx}`)) {
      idx += 1;
    }
    const next = `${base}${idx}`;
    this.used.add(next);
    return next;
  }

  public has(name: string): boolean {
    return this.used.has(name);
  }

  public reserve(name: string): void {
    this.used.add(name);
  }
}
