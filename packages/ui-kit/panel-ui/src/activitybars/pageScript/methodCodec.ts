import type { PageMethods } from '@aigen-designer/types';

export interface ParseScriptError {
  column?: number;
  line?: number;
  message: string;
}

export interface ParseScriptResult {
  error?: ParseScriptError;
  methods?: PageMethods;
  ok: boolean;
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const IDENTIFIER_PATTERN = /^[A-Z_$][\w$]*$/i;

export function normalizeLineBreaks(text: string): string {
  return text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

export function isValidMethodName(name: string): boolean {
  return (
    typeof name === 'string' &&
    IDENTIFIER_PATTERN.test(name) &&
    !DANGEROUS_KEYS.has(name)
  );
}

/**
 * 由 PageMethods 生成编辑器展示的 JavaScript 源码文本。
 */
export function buildScriptFromMethods(methods?: PageMethods): string {
  if (!methods || typeof methods !== 'object') return '';
  const blocks: string[] = [];
  for (const [name, def] of Object.entries(methods)) {
    if (!isValidMethodName(name)) continue;
    if (!def || def.type !== 'JSFunction' || typeof def.value !== 'string') {
      continue;
    }
    const trimmed = normalizeLineBreaks(def.value).trim();
    if (trimmed) {
      blocks.push(trimmed);
    }
  }
  return blocks.join('\n\n');
}

/**
 * 确保函数声明代码使用指定的函数名。
 */
export function ensureFunctionName(code: string, name: string): string {
  const cleanName = name.trim();
  if (!isValidMethodName(cleanName)) return code;
  const trimmed = normalizeLineBreaks(code).trim();
  if (!trimmed) {
    return `function ${cleanName}() {\n  \n}`;
  }
  const fnHeaderPattern = /^(async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/;
  if (fnHeaderPattern.test(trimmed)) {
    return trimmed.replace(fnHeaderPattern, `$1function ${cleanName}(`);
  }
  return `function ${cleanName}() {\n${trimmed
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n')}\n}`;
}

/**
 * 使用 Babel AST 解析 JavaScript 源码，仅提取顶层命名 FunctionDeclaration。
 * 顶层变量、表达式、立即执行代码等不会被持久化为 methods。
 */
export async function parseScriptToMethods(
  code: string,
): Promise<ParseScriptResult> {
  const normalized = normalizeLineBreaks(code ?? '');
  if (!normalized.trim()) {
    return { methods: {}, ok: true };
  }

  let parserModule: typeof import('@babel/parser');
  let generatorModule: typeof import('@babel/generator');
  try {
    [parserModule, generatorModule] = await Promise.all([
      import('@babel/parser'),
      import('@babel/generator'),
    ]);
  } catch (error) {
    return {
      error: {
        message: `AST 解析器加载失败：${
          error instanceof Error ? error.message : String(error)
        }`,
      },
      ok: false,
    };
  }

  const parse = parserModule.parse;
  const generate =
    (generatorModule as unknown as { default?: typeof generatorModule.default })
      .default ??
    (generatorModule as unknown as typeof generatorModule.default);

  let ast: ReturnType<typeof parse>;
  try {
    ast = parse(normalized, {
      plugins: ['jsx', 'typescript'],
      sourceType: 'module',
    });
  } catch (error: unknown) {
    const err = error as {
      loc?: { column?: number; line?: number };
      message?: string;
    };
    return {
      error: {
        column:
          typeof err.loc?.column === 'number' ? err.loc.column + 1 : undefined,
        line: typeof err.loc?.line === 'number' ? err.loc.line : undefined,
        message: err.message ?? String(error),
      },
      ok: false,
    };
  }

  const methods: PageMethods = {};
  for (const node of ast.program.body) {
    if (node.type !== 'FunctionDeclaration') continue;
    const name = node.id?.name;
    if (!name) continue;
    if (!isValidMethodName(name)) {
      return {
        error: {
          line: node.loc?.start.line,
          message: `非法或危险的方法名："${name}"`,
        },
        ok: false,
      };
    }
    const generated = (
      typeof generate === 'function'
        ? generate(node, { comments: true, compact: false })
        : { code: normalized.slice(node.start ?? 0, node.end ?? 0) }
    ).code;
    methods[name] = {
      type: 'JSFunction',
      value: normalizeLineBreaks(generated).trim(),
    };
  }

  return { methods, ok: true };
}
