import type { CodegenPlugin } from '@aigen-designer/types';

import { createVirtualFile } from '../core/virtualFs';

const CODE_FILE_EXT_RE = /\.(?:cjs|js|mjs|mts|ts|vue)$/i;
const VUE_SCRIPT_BLOCK_RE = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;

function extractScriptCode(fileName: string, content: string): string {
  if (!CODE_FILE_EXT_RE.test(fileName)) return '';
  if (!fileName.toLowerCase().endsWith('.vue')) return content;
  const parts: string[] = [];
  VUE_SCRIPT_BLOCK_RE.lastIndex = 0;
  let match = VUE_SCRIPT_BLOCK_RE.exec(content);
  while (match !== null) {
    parts.push(match[1]);
    match = VUE_SCRIPT_BLOCK_RE.exec(content);
  }
  return parts.join('\n');
}

function unquoteStringLiteral(raw: string): string {
  return raw.slice(1, -1).replaceAll(/\\([\s\S])/g, '$1');
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'await',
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

const REGEX_PRECEDING_PUNCT = new Set([
  '',
  '!',
  '${',
  '%',
  '&',
  '(',
  '*',
  '+',
  ',',
  '-',
  ':',
  ';',
  '<',
  '=',
  '>',
  '?',
  '[',
  '^',
  '{',
  '|',
  '}',
  '~',
]);

function canStartRegex(prevToken: string): boolean {
  return (
    REGEX_PRECEDING_PUNCT.has(prevToken) ||
    REGEX_PRECEDING_KEYWORDS.has(prevToken)
  );
}

function skipRegexLiteral(code: string, slashIdx: number): number {
  let inCharClass = false;
  for (let i = slashIdx + 1; i < code.length; i++) {
    const ch = code[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      return -1;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      continue;
    }
    if (ch === '/') {
      let end = i;
      while (end + 1 < code.length && /[dgimsuvy]/.test(code[end + 1])) {
        end += 1;
      }
      return end;
    }
  }
  return -1;
}

function scanScriptDependencies(code: string): {
  codeWithoutCommentsAndStrings: string;
  importSources: Set<string>;
} {
  const importSources = new Set<string>();
  const strippedChars: string[] = [];
  const delims: string[] = [];
  const len = code.length;
  let i = 0;
  let inTemplate = false;
  let prevToken = '';
  let prevPrevToken = '';

  const pushToken = (tok: string) => {
    prevPrevToken = prevToken;
    prevToken = tok;
  };

  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];

    // 模板字符串文本区：跳过普通字符，仅下钻 `${...}` 插值表达式
    if (inTemplate) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        inTemplate = false;
        pushToken('<str>');
        strippedChars.push(' ');
        i += 1;
        continue;
      }
      if (ch === '$' && next === '{') {
        delims.push('${');
        inTemplate = false;
        pushToken('${');
        strippedChars.push(' ');
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    // 行注释
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && code[i] !== '\n') i++;
      strippedChars.push(' ');
      continue;
    }
    // 块注释
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      strippedChars.push(' ');
      continue;
    }
    // 正则字面量（防止 /['"]/ 或 /\/\*/ 破坏字符串/注释状态，并过滤 /dayjs()/ 误报）
    if (ch === '/' && canStartRegex(prevToken)) {
      const regexEnd = skipRegexLiteral(code, i);
      if (regexEnd !== -1) {
        pushToken('<regex>');
        strippedChars.push(' ');
        i = regexEnd + 1;
        continue;
      }
    }
    // 模板字符串起始
    if (ch === '`') {
      inTemplate = true;
      strippedChars.push(' ');
      i += 1;
      continue;
    }
    // 单/双引号字符串字面量
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i += 1;
      while (i < len) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      const rawLiteral = code.slice(start, i);
      const isStaticImport =
        prevToken === 'from' ||
        prevToken === 'import' ||
        (prevToken === '(' &&
          (prevPrevToken === 'import' || prevPrevToken === 'require'));
      if (isStaticImport) {
        importSources.add(unquoteStringLiteral(rawLiteral));
      }
      pushToken('<str>');
      strippedChars.push(' ');
      continue;
    }
    // 数字字面量（确保 `1 / 2` 被识别为除法而非正则）
    if (/\d/.test(ch)) {
      i += 1;
      while (i < len && /[\d.eExXbBoO_n]/.test(code[i])) i++;
      pushToken('<num>');
      strippedChars.push(' ');
      continue;
    }
    // 标识符 / 关键字
    if (/[A-Z_$]/i.test(ch)) {
      const start = i;
      i += 1;
      while (i < len && /[\w$]/.test(code[i])) i++;
      const word = code.slice(start, i);
      strippedChars.push(word);
      pushToken(word);
      continue;
    }
    if (ch === '{') {
      delims.push('{');
      pushToken('{');
      strippedChars.push(ch);
      i += 1;
      continue;
    }
    if (ch === '}') {
      const top = delims.pop();
      if (top === '${') {
        inTemplate = true;
        strippedChars.push(' ');
        i += 1;
        continue;
      }
      pushToken('}');
      strippedChars.push(ch);
      i += 1;
      continue;
    }
    // 识别 ++ / -- 防止后置自增后的 `/` 被误判为正则
    if ((ch === '+' && next === '+') || (ch === '-' && next === '-')) {
      pushToken(ch + next);
      strippedChars.push(ch, next);
      i += 2;
      continue;
    }
    if (!/\s/.test(ch)) {
      pushToken(ch);
    }
    strippedChars.push(ch);
    i += 1;
  }

  return {
    codeWithoutCommentsAndStrings: strippedChars.join(''),
    importSources,
  };
}

function hasPackageImport(
  importSources: Set<string>,
  pkgName: string,
): boolean {
  for (const src of importSources) {
    if (src === pkgName || src.startsWith(`${pkgName}/`)) {
      return true;
    }
  }
  return false;
}

/**
 * 按需依赖扫描插件：遍历所有已生成虚拟文件与自定义适配器声明，精确写入 package.json 依赖
 */
export function createGenDependenciesPlugin(): CodegenPlugin {
  return {
    name: 'gen-dependencies',
    transform(ctx) {
      if (ctx.options.mode !== 'project') return;

      const { lang, projectName, targetUi } = ctx.options;
      const isTs = lang === 'ts';

      const dependencies: Record<string, string> = {
        vue: '^3.5.13',
      };

      if (targetUi === 'antd') {
        dependencies['ant-design-vue'] = '^4.2.6';
      } else {
        dependencies['element-plus'] = '^2.9.0';
      }

      // 仅扫描代码文件及 .vue 的 <script> 块，剔除注释与字符串字面量，避免 /* dayjs */ 等误报
      const importSources = new Set<string>();
      const codeChunks: string[] = [];
      for (const file of ctx.getFiles()) {
        const scriptCode = extractScriptCode(file.fileName, file.fileContent);
        if (!scriptCode) continue;
        const scanned = scanScriptDependencies(scriptCode);
        for (const src of scanned.importSources) {
          importSources.add(src);
        }
        codeChunks.push(scanned.codeWithoutCommentsAndStrings);
      }
      const cleanCode = codeChunks.join('\n');

      if (
        hasPackageImport(importSources, 'dayjs') ||
        /(?<![.\w$])dayjs(?:\s*\(|\.(?:extend|locale|unix|utc|tz|isDayjs)\b)/.test(
          cleanCode,
        )
      ) {
        dependencies.dayjs = '^1.11.13';
      }
      if (hasPackageImport(importSources, '@ant-design/icons-vue')) {
        dependencies['@ant-design/icons-vue'] = '^7.0.1';
      }
      if (hasPackageImport(importSources, '@element-plus/icons-vue')) {
        dependencies['@element-plus/icons-vue'] = '^2.3.1';
      }

      // 合并自定义组件适配器声明的 npm 依赖
      const adapterPackages =
        (ctx.shared.adapterPackages as Record<string, string> | undefined) ??
        {};
      for (const [pkg, ver] of Object.entries(adapterPackages)) {
        if (!dependencies[pkg]) {
          dependencies[pkg] = ver;
        }
      }

      const devDependencies: Record<string, string> = {
        '@vitejs/plugin-vue': '^5.2.1',
        vite: '^6.0.0',
      };
      if (isTs) {
        devDependencies.typescript = '^5.7.3';
        devDependencies['vue-tsc'] = '^2.2.0';
      }

      const sortedDeps = Object.fromEntries(
        Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b)),
      );
      const sortedDevDeps = Object.fromEntries(
        Object.entries(devDependencies).sort(([a], [b]) => a.localeCompare(b)),
      );

      const pkgJson = {
        dependencies: sortedDeps,
        devDependencies: sortedDevDeps,
        name: projectName,
        private: true,
        scripts: {
          build: isTs ? 'vue-tsc --noEmit && vite build' : 'vite build',
          dev: 'vite',
          preview: 'vite preview',
        },
        type: 'module',
        version: '0.1.0',
      };

      ctx.addFile(
        createVirtualFile(
          'package.json',
          `${JSON.stringify(pkgJson, null, 2)}\n`,
          { category: 'config', language: 'json' },
        ),
      );
    },
  };
}
