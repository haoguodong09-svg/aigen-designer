import type { PageSchema } from '@aigen-designer/types';

export type ParsePageSchemaResult =
  | { error: string; ok: false }
  | { ok: true; schema: PageSchema };

function isPlainRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripJsonBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

const VALID_CANVAS_MODES = new Set([
  'desktop',
  'mobile',
  'pad',
  'pc',
  'tablet',
]);

function validatePageFields(schema: Record<string, any>): null | string {
  if (schema.canvas !== undefined) {
    if (!isPlainRecord(schema.canvas)) {
      return '页面 Schema 的 canvas 必须是对象';
    }
    const { height, mode, width } = schema.canvas;
    if (
      mode !== undefined &&
      (typeof mode !== 'string' || !VALID_CANVAS_MODES.has(mode))
    ) {
      return 'canvas.mode 必须是 desktop / tablet / mobile（兼容 pad / pc）之一';
    }
    for (const [key, value] of [
      ['height', height],
      ['width', width],
    ] as const) {
      if (
        value !== undefined &&
        typeof value !== 'string' &&
        typeof value !== 'number'
      ) {
        return `canvas.${key} 必须是字符串或数字`;
      }
    }
  }

  if (schema.css !== undefined && typeof schema.css !== 'string') {
    return '页面级字段 css 必须是字符串';
  }
  if (schema.methods !== undefined) {
    if (!isPlainRecord(schema.methods)) {
      return '页面级字段 methods 必须是对象';
    }
    for (const [methodName, methodDef] of Object.entries(schema.methods)) {
      if (!isPlainRecord(methodDef)) {
        return `methods.${methodName} 必须是 { type: 'JSFunction', value: string } 对象`;
      }
      if (methodDef.type !== 'JSFunction') {
        return `methods.${methodName}.type 必须是 'JSFunction'`;
      }
      if (typeof methodDef.value !== 'string') {
        return `methods.${methodName}.value 必须是字符串`;
      }
    }
  }
  if (schema.vars !== undefined && !isPlainRecord(schema.vars)) {
    return '页面级字段 vars 必须是对象';
  }
  if (schema.reactiveRules !== undefined) {
    if (!Array.isArray(schema.reactiveRules)) {
      return '页面级字段 reactiveRules 必须是数组';
    }
    for (const [index, rule] of schema.reactiveRules.entries()) {
      if (!isPlainRecord(rule)) {
        return `reactiveRules[${index}] 必须是规则对象`;
      }
      if (typeof rule.id !== 'string' || !rule.id.trim()) {
        return `reactiveRules[${index}] 缺少有效的 id`;
      }
      if (typeof rule.targetField !== 'string' || !rule.targetField.trim()) {
        return `reactiveRules[${index}].targetField 必须是字符串`;
      }
      if (!isPlainRecord(rule.effects)) {
        return `reactiveRules[${index}].effects 必须是对象`;
      }
      if (rule.elseEffects !== undefined && !isPlainRecord(rule.elseEffects)) {
        return `reactiveRules[${index}].elseEffects 必须是对象`;
      }
    }
  }

  return null;
}

function validateSchemaList(
  list: unknown[],
  path: string,
  seenIds: Set<string>,
): null | string {
  for (const [index, node] of list.entries()) {
    const nodePath = `${path}[${index}]`;

    if (!isPlainRecord(node)) {
      return `${nodePath} 必须是组件节点对象`;
    }

    if (typeof node.type !== 'string' || !node.type.trim()) {
      return `${nodePath} 缺少有效的 type（组件类型），保存后会导致组件未注册`;
    }

    if (typeof node.id !== 'string' || !node.id.trim()) {
      return `${nodePath} 缺少有效的 id`;
    }

    if (seenIds.has(node.id)) {
      return `${nodePath} 的 id "${node.id}" 重复，请确保节点 id 唯一`;
    }
    seenIds.add(node.id);

    if (node.props !== undefined && !isPlainRecord(node.props)) {
      return `${nodePath}.props 必须是对象`;
    }
    if (node.on !== undefined && !isPlainRecord(node.on)) {
      return `${nodePath}.on 必须是事件绑定对象`;
    }
    if (node.rules !== undefined && !Array.isArray(node.rules)) {
      return `${nodePath}.rules 必须是数组`;
    }
    if (node.links !== undefined && !Array.isArray(node.links)) {
      return `${nodePath}.links 必须是数组`;
    }

    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) {
        return `${nodePath}.children 必须是数组`;
      }
      const childError = validateSchemaList(
        node.children,
        `${nodePath}.children`,
        seenIds,
      );
      if (childError) return childError;
    }

    if (node.slots !== undefined) {
      if (!isPlainRecord(node.slots)) {
        return `${nodePath}.slots 必须是对象`;
      }
      for (const [slotName, slotChildren] of Object.entries(node.slots)) {
        if (!Array.isArray(slotChildren)) {
          return `${nodePath}.slots.${slotName} 必须是数组`;
        }
        const slotError = validateSchemaList(
          slotChildren,
          `${nodePath}.slots.${slotName}`,
          seenIds,
        );
        if (slotError) return slotError;
      }
    }
  }

  return null;
}

/**
 * 解析并校验页面 Schema 编辑器草稿。
 * 只有完整的 PageSchema（包含非空 schemas 数组，且每个节点具备合法 type/id）才通过。
 */
export function parsePageSchemaDraft(text: string): ParsePageSchemaResult {
  let parsed: unknown;

  try {
    parsed = JSON.parse(stripJsonBom(text));
  } catch (error) {
    return {
      error: `JSON 格式错误：${(error as Error).message}`,
      ok: false,
    };
  }

  if (!isPlainRecord(parsed)) {
    return { error: '页面 Schema 必须是对象，不能是数组或字面量', ok: false };
  }

  if (!Object.prototype.hasOwnProperty.call(parsed, 'schemas')) {
    if (typeof parsed.type === 'string' || parsed.children !== undefined) {
      return {
        error:
          '这是单个组件节点 Schema，请粘贴完整页面 Schema（需要包含 schemas 数组）',
        ok: false,
      };
    }
    return { error: '页面 Schema 缺少 schemas 数组', ok: false };
  }

  if (!Array.isArray(parsed.schemas) || parsed.schemas.length === 0) {
    return { error: '页面 Schema 的 schemas 必须是非空数组', ok: false };
  }

  const pageFieldError = validatePageFields(parsed);
  if (pageFieldError) {
    return { error: pageFieldError, ok: false };
  }

  const validationError = validateSchemaList(
    parsed.schemas,
    'schemas',
    new Set(),
  );
  if (validationError) {
    return { error: validationError, ok: false };
  }

  return { ok: true, schema: parsed as unknown as PageSchema };
}

const PAGE_SCHEMA_KEY_ORDER = [
  'canvas',
  'css',
  'vars',
  'schemas',
  'reactiveRules',
  'methods',
] as const;

export function orderPageSchemaKeys(schema: unknown): unknown {
  if (!isPlainRecord(schema)) return schema;
  const ordered: Record<string, unknown> = {};
  for (const key of PAGE_SCHEMA_KEY_ORDER) {
    if (Object.prototype.hasOwnProperty.call(schema, key)) {
      ordered[key] = schema[key];
    }
  }
  for (const key of Object.keys(schema)) {
    if (!Object.prototype.hasOwnProperty.call(ordered, key)) {
      ordered[key] = schema[key];
    }
  }
  return ordered;
}

/**
 * 格式化页面 Schema 为编辑器文本（固定顶层键顺序：canvas, css, vars, schemas, reactiveRules, methods）。
 */
export function formatPageSchema(schema: unknown): string {
  return JSON.stringify(orderPageSchemaKeys(schema ?? {}), null, 2);
}

function legacyFindSchemaLine(text: string, id: string): null | number {
  const needle = `"id": ${JSON.stringify(id)}`;
  const lines = text.split('\n');
  const index = lines.findIndex((line) => line.includes(needle));
  return index === -1 ? null : index + 1;
}

/**
 * 在格式化后的 Schema 文本中查找指定组件 id 所在行（1-based）。
 * 通过轻量 JSON 扫描区分“组件节点自身的 id”和 props/slots 内同名的 `id` 属性，
 * 避免 props 中恰好存在相同 `id` 且顺序靠前时高亮到错误行；草稿暂时非法时回退逐行查找。
 */
export function findSchemaLine(text: string, id: string): null | number {
  if (!id) return null;

  try {
    const len = text.length;
    let pos = 0;
    let line = 1;
    let foundLine: null | number = null;

    function skipWhitespace() {
      while (pos < len) {
        const code = text.codePointAt(pos);
        if (code === 10) {
          line++;
          pos++;
        } else if (code === 32 || code === 9 || code === 13) {
          pos++;
        } else {
          break;
        }
      }
    }

    function expectChar(char: string) {
      if (text[pos] !== char) throw new Error('unexpected token');
      pos++;
    }

    function parseString(): string {
      if (text[pos] !== '"') throw new Error('unexpected token');
      const start = pos;
      pos++;
      while (pos < len) {
        const code = text.codePointAt(pos);
        if (code === 92) {
          pos += 2;
          continue;
        }
        if (code === 34) {
          pos++;
          return JSON.parse(text.slice(start, pos)) as string;
        }
        if (code === 10) throw new Error('unexpected newline in string');
        pos++;
      }
      throw new Error('unterminated string');
    }

    function skipLiteral() {
      const start = pos;
      while (pos < len) {
        const code = text.codePointAt(pos);
        if (
          code === 44 ||
          code === 93 ||
          code === 125 ||
          code === 32 ||
          code === 9 ||
          code === 10 ||
          code === 13
        ) {
          break;
        }
        pos++;
      }
      if (pos === start) throw new Error('unexpected token');
    }

    function parseValue(isSchemaNode: boolean): void {
      skipWhitespace();
      const char = text[pos];
      switch (char) {
        case '"': {
          parseString();

          break;
        }
        case '[': {
          parseArray();

          break;
        }
        case '{': {
          parseObject(isSchemaNode);

          break;
        }
        default: {
          skipLiteral();
        }
      }
    }

    function parseArray(): void {
      skipWhitespace();
      expectChar('[');
      skipWhitespace();
      if (text[pos] === ']') {
        pos++;
        return;
      }
      while (pos < len) {
        parseValue(false);
        skipWhitespace();
        if (text[pos] === ',') {
          pos++;
          continue;
        }
        if (text[pos] === ']') {
          pos++;
          return;
        }
        throw new Error('unexpected token');
      }
      throw new Error('unterminated array');
    }

    function parseNodeArray(): void {
      skipWhitespace();
      expectChar('[');
      skipWhitespace();
      if (text[pos] === ']') {
        pos++;
        return;
      }
      while (pos < len) {
        parseValue(true);
        skipWhitespace();
        if (text[pos] === ',') {
          pos++;
          continue;
        }
        if (text[pos] === ']') {
          pos++;
          return;
        }
        throw new Error('unexpected token');
      }
      throw new Error('unterminated array');
    }

    function parseSlotsObject(): void {
      skipWhitespace();
      expectChar('{');
      skipWhitespace();
      if (text[pos] === '}') {
        pos++;
        return;
      }
      while (pos < len) {
        skipWhitespace();
        parseString();
        skipWhitespace();
        expectChar(':');
        skipWhitespace();
        if (text[pos] === '[') {
          parseNodeArray();
        } else {
          parseValue(false);
        }
        skipWhitespace();
        if (text[pos] === ',') {
          pos++;
          continue;
        }
        if (text[pos] === '}') {
          pos++;
          return;
        }
        throw new Error('unexpected token');
      }
      throw new Error('unterminated slots object');
    }

    function parseObject(isSchemaNode: boolean): void {
      skipWhitespace();
      expectChar('{');
      skipWhitespace();
      if (text[pos] === '}') {
        pos++;
        return;
      }
      while (pos < len) {
        skipWhitespace();
        const key = parseString();
        skipWhitespace();
        expectChar(':');
        skipWhitespace();

        if (isSchemaNode) {
          switch (key) {
            case 'children': {
              if (text[pos] === '[') {
                parseNodeArray();
              } else {
                parseValue(false);
              }
              break;
            }
            case 'id': {
              const valueLine = line;
              if (text[pos] === '"') {
                const value = parseString();
                if (value === id && foundLine === null) {
                  foundLine = valueLine;
                }
              } else {
                parseValue(false);
              }
              break;
            }
            case 'slots': {
              if (text[pos] === '{') {
                parseSlotsObject();
              } else {
                parseValue(false);
              }
              break;
            }
            default: {
              parseValue(false);
            }
          }
        } else {
          parseValue(false);
        }

        skipWhitespace();
        if (text[pos] === ',') {
          pos++;
          continue;
        }
        if (text[pos] === '}') {
          pos++;
          return;
        }
        throw new Error('unexpected token');
      }
      throw new Error('unterminated object');
    }

    function parseRoot(): void {
      skipWhitespace();
      if (text[pos] !== '{') throw new Error('root is not object');
      pos++;
      skipWhitespace();
      if (text[pos] === '}') {
        pos++;
        return;
      }
      while (pos < len) {
        skipWhitespace();
        const key = parseString();
        skipWhitespace();
        expectChar(':');
        skipWhitespace();
        if (key === 'schemas') {
          if (text[pos] === '[') {
            parseNodeArray();
          } else {
            parseValue(false);
          }
        } else {
          parseValue(false);
        }
        skipWhitespace();
        if (text[pos] === ',') {
          pos++;
          continue;
        }
        if (text[pos] === '}') {
          pos++;
          return;
        }
        throw new Error('unexpected token');
      }
      throw new Error('unterminated root object');
    }

    parseRoot();
    return foundLine;
  } catch {
    return legacyFindSchemaLine(text, id);
  }
}
