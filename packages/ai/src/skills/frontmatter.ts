import type {
  SkillDefinition,
  SkillManifest,
  SkillResource,
} from '@aigen-designer/types';

import type { FrontmatterParseResult, SkillValidationError } from './types';

import { MAX_SKILL_BODY_CHARS } from './types';

const SKILL_ID_RE = /^[a-z0-9][\w-]{0,63}$/i;

const KEY_ALIAS_MAP: Record<string, string> = {
  'allowed-tools': 'allowedTools',
  allowed_tools: 'allowedTools',
  allowedTools: 'allowedTools',
  compatibility: 'compatibility',
  description: 'description',
  'disable-model-invocation': 'disableModelInvocation',
  disable_model_invocation: 'disableModelInvocation',
  disableModelInvocation: 'disableModelInvocation',
  id: 'id',
  keywords: 'keywords',
  license: 'license',
  metadata: 'metadata',
  name: 'name',
  summary: 'summary',
  'user-invocable': 'userInvocable',
  user_invocable: 'userInvocable',
  userInvocable: 'userInvocable',
  'when-to-use': 'whenToUse',
  when_to_use: 'whenToUse',
  whenToUse: 'whenToUse',
};

const YAML_SPECIAL_VALUE_RE =
  /^(?:true|false|null|~|-?\d+(?:\.\d+)?)$|[:#[\]{}&*!|>'"%@`]|^\s|\s$/i;

function makeError(
  code: SkillValidationError['code'],
  message: string,
): SkillValidationError {
  return { code, message };
}

export function isValidSkillId(id: string): boolean {
  return SKILL_ID_RE.test(id.trim());
}

export function normalizeSkillId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9_-]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || '';
}

function unquoteScalar(raw: string): {
  error?: string;
  value: string;
} {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { value: '' };
  const quote = trimmed[0];
  if (quote === '"' || quote === "'") {
    if (trimmed.length < 2 || trimmed.at(-1) !== quote) {
      return { error: `引号未闭合：${trimmed}`, value: '' };
    }
    const inner = trimmed.slice(1, -1);
    if (quote === "'") {
      return { value: inner.replaceAll("''", "'") };
    }
    return {
      value: inner
        .replaceAll(String.raw`\n`, '\n')
        .replaceAll(String.raw`\t`, '\t')
        .replaceAll(String.raw`\"`, '"')
        .replaceAll(String.raw`\\`, '\\'),
    };
  }
  // 去掉未加引号时的行内注释（仅支持空白 + #）
  const commentIdx = trimmed.search(/\s+#/);
  const withoutComment =
    commentIdx >= 0 ? trimmed.slice(0, commentIdx).trim() : trimmed;
  return { value: withoutComment };
}

function parseScalarValue(raw: string): {
  error?: string;
  value: boolean | string;
} {
  const trimmed = raw.trim();
  if (trimmed === 'true' || trimmed === 'TRUE' || trimmed === 'True') {
    return { value: true };
  }
  if (trimmed === 'false' || trimmed === 'FALSE' || trimmed === 'False') {
    return { value: false };
  }
  return unquoteScalar(trimmed);
}

function parseInlineArray(raw: string): {
  error?: string;
  value: string[];
} {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return { error: `行内数组语法非法：${trimmed}`, value: [] };
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return { value: [] };

  const items: string[] = [];
  let current = '';
  let quote: "'" | '"' | '' = '';
  let escaped = false;

  for (const ch of inner) {
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (quote === '"' && ch === '\\') {
      current += ch;
      escaped = true;
      continue;
    }
    if (quote) {
      current += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ',') {
      const parsed = unquoteScalar(current);
      if (parsed.error) return { error: parsed.error, value: [] };
      if (!parsed.value.trim()) {
        return { error: `行内数组包含空元素：${trimmed}`, value: [] };
      }
      items.push(parsed.value);
      current = '';
      continue;
    }
    current += ch;
  }

  if (quote) {
    return { error: `行内数组引号未闭合：${trimmed}`, value: [] };
  }
  const last = unquoteScalar(current);
  if (last.error) return { error: last.error, value: [] };
  if (!last.value.trim()) {
    return { error: `行内数组包含尾随逗号：${trimmed}`, value: [] };
  }
  items.push(last.value);
  return { value: items };
}

function countLeadingSpaces(line: string): number {
  let count = 0;
  while (count < line.length && line[count] === ' ') count += 1;
  return count;
}

function splitFrontmatter(raw: string): {
  body: string;
  error?: SkillValidationError;
  yaml: string;
} {
  const normalized = raw.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const lines = normalized.split('\n');
  if (lines[0]?.trim() !== '---') {
    return {
      body: '',
      error: makeError(
        'invalid_frontmatter',
        '缺少 YAML frontmatter 起始分隔符 `---`（首行必须为 ---）',
      ),
      yaml: '',
    };
  }
  let endIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') {
      endIndex = i;
      break;
    }
  }
  if (endIndex === -1) {
    return {
      body: '',
      error: makeError(
        'invalid_frontmatter',
        '缺少 YAML frontmatter 结束分隔符 `---`',
      ),
      yaml: '',
    };
  }
  const yaml = lines.slice(1, endIndex).join('\n');
  const body = lines
    .slice(endIndex + 1)
    .join('\n')
    .trim();
  return { body, yaml };
}

function parseYamlSubset(yaml: string): {
  data: Record<string, unknown>;
  errors: SkillValidationError[];
} {
  const data: Record<string, unknown> = {};
  const errors: SkillValidationError[] = [];
  const lines = yaml.split('\n');

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const lineNo = i + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      i += 1;
      continue;
    }
    if (line.startsWith('\t') || countLeadingSpaces(line) > 0) {
      errors.push(
        makeError(
          'invalid_yaml',
          `第 ${lineNo} 行缩进异常：顶级字段不能包含前导空格或制表符`,
        ),
      );
      i += 1;
      continue;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) {
      errors.push(
        makeError(
          'invalid_yaml',
          `第 ${lineNo} 行格式错误：期望 "key: value"，实际为 "${trimmed}"`,
        ),
      );
      i += 1;
      continue;
    }
    const rawKey = line.slice(0, colonIdx).trim();
    const rawValue = line.slice(colonIdx + 1).trim();
    const canonicalKey = KEY_ALIAS_MAP[rawKey] ?? rawKey;

    // 块级多行标量 | / > / |- / >-
    if (/^[|>]-?$/.test(rawValue)) {
      const folded = rawValue.startsWith('>');
      const blockLines: string[] = [];
      let baseIndent = -1;
      i += 1;
      while (i < lines.length) {
        const sub = lines[i];
        const subTrimmed = sub.trim();
        if (!subTrimmed) {
          blockLines.push('');
          i += 1;
          continue;
        }
        const indent = countLeadingSpaces(sub);
        if (indent === 0) break;
        if (baseIndent === -1) baseIndent = indent;
        blockLines.push(sub.slice(Math.min(baseIndent, indent)));
        i += 1;
      }
      while (blockLines.length > 0 && blockLines.at(-1) === '') {
        blockLines.pop();
      }
      data[canonicalKey] = folded
        ? blockLines.join(' ').replaceAll(/\s+/g, ' ').trim()
        : blockLines.join('\n').trim();
      continue;
    }

    // 空值：可能跟随着块级列表（- item）或键值映射（metadata）
    if (rawValue === '') {
      const listItems: string[] = [];
      const mapItems: Record<string, string> = {};
      let mode: 'list' | 'map' | 'none' = 'none';
      i += 1;
      while (i < lines.length) {
        const sub = lines[i];
        const subLineNo = i + 1;
        const subTrimmed = sub.trim();
        if (!subTrimmed || subTrimmed.startsWith('#')) {
          i += 1;
          continue;
        }
        const indent = countLeadingSpaces(sub);
        if (indent === 0) break;
        if (subTrimmed.startsWith('- ')) {
          if (mode === 'map') {
            errors.push(
              makeError(
                'invalid_yaml',
                `第 ${subLineNo} 行混合了列表项与键值映射`,
              ),
            );
            i += 1;
            continue;
          }
          mode = 'list';
          const parsedItem = unquoteScalar(subTrimmed.slice(2));
          if (parsedItem.error) {
            errors.push(
              makeError(
                'invalid_yaml',
                `第 ${subLineNo} 行数组项错误：${parsedItem.error}`,
              ),
            );
          } else {
            listItems.push(parsedItem.value);
          }
          i += 1;
          continue;
        }
        const subColon = subTrimmed.indexOf(':');
        if (subColon > 0) {
          if (mode === 'list') {
            errors.push(
              makeError(
                'invalid_yaml',
                `第 ${subLineNo} 行混合了键值映射与列表项`,
              ),
            );
            i += 1;
            continue;
          }
          mode = 'map';
          const mKey = subTrimmed.slice(0, subColon).trim();
          const mVal = unquoteScalar(subTrimmed.slice(subColon + 1));
          if (mVal.error) {
            errors.push(
              makeError(
                'invalid_yaml',
                `第 ${subLineNo} 行映射值错误：${mVal.error}`,
              ),
            );
          } else {
            mapItems[mKey] = mVal.value;
          }
          i += 1;
          continue;
        }
        errors.push(
          makeError(
            'invalid_yaml',
            `第 ${subLineNo} 行嵌套语法非法："${subTrimmed}"`,
          ),
        );
        i += 1;
      }
      if (mode === 'list') {
        data[canonicalKey] = listItems;
      } else if (mode === 'map') {
        data[canonicalKey] = mapItems;
      } else {
        data[canonicalKey] = canonicalKey === 'metadata' ? {} : '';
      }
      continue;
    }

    // 行内数组
    if (rawValue.startsWith('[')) {
      const arr = parseInlineArray(rawValue);
      if (arr.error) {
        errors.push(
          makeError('invalid_yaml', `第 ${lineNo} 行错误：${arr.error}`),
        );
      } else {
        data[canonicalKey] = arr.value;
      }
      i += 1;
      continue;
    }

    // 行内空对象 {}
    if (rawValue === '{}') {
      data[canonicalKey] = {};
      i += 1;
      continue;
    }

    // 普通标量 / 布尔
    const scalar = parseScalarValue(rawValue);
    if (scalar.error) {
      errors.push(
        makeError('invalid_yaml', `第 ${lineNo} 行错误：${scalar.error}`),
      );
    } else {
      data[canonicalKey] = scalar.value;
    }
    i += 1;
  }

  return { data, errors };
}

function toStringArray(
  value: unknown,
  fieldLabel: string,
): {
  error?: SkillValidationError;
  value?: string[];
} {
  if (value === undefined) return { value: undefined };
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      if (typeof item !== 'string' || !item.trim()) {
        return {
          error: makeError(
            'invalid_manifest',
            `字段 ${fieldLabel} 必须是非空字符串数组`,
          ),
        };
      }
      out.push(item.trim());
    }
    return { value: out };
  }
  if (typeof value === 'string') {
    const parts = value
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return { value: parts };
  }
  return {
    error: makeError('invalid_manifest', `字段 ${fieldLabel} 必须是字符串数组`),
  };
}

function toOptionalBoolean(
  value: unknown,
  fieldLabel: string,
): { error?: SkillValidationError; value?: boolean } {
  if (value === undefined) return { value: undefined };
  if (typeof value === 'boolean') return { value };
  return {
    error: makeError(
      'invalid_manifest',
      `字段 ${fieldLabel} 必须是布尔值（true/false）`,
    ),
  };
}

const RESOURCES_MARKER = '<!-- aigen-skill-resources -->';
const VALID_RESOURCE_KINDS = new Set(['reference', 'template']);

function splitTrailingResources(body: string): {
  body: string;
  error?: SkillValidationError;
  resources?: Record<string, SkillResource>;
} {
  const markerIdx = body.lastIndexOf(RESOURCES_MARKER);
  if (markerIdx === -1) return { body };

  // 仅识别独立成行的尾随资源标记，避免正文代码示例中的引用被误截取
  const beforeChar = markerIdx > 0 ? body[markerIdx - 1] : '\n';
  if (beforeChar !== '\n') return { body };

  const afterMarker = body.slice(markerIdx + RESOURCES_MARKER.length).trim();
  const fenceMatch = afterMarker.match(/^```json\n([\s\S]*)\n```$/);
  if (!fenceMatch) {
    return {
      body: body.slice(0, markerIdx).trim(),
      error: makeError(
        'invalid_manifest',
        '资源段格式错误：期望 <!-- aigen-skill-resources --> 后紧跟 ```json 代码块',
      ),
    };
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(fenceMatch[1]);
  } catch (error) {
    return {
      body: body.slice(0, markerIdx).trim(),
      error: makeError(
        'invalid_manifest',
        `资源段 JSON 解析失败：${error instanceof Error ? error.message : String(error)}`,
      ),
    };
  }

  if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
    return {
      body: body.slice(0, markerIdx).trim(),
      error: makeError('invalid_manifest', '资源段必须是键值映射对象'),
    };
  }

  const resources: Record<string, SkillResource> = {};
  for (const [key, value] of Object.entries(
    parsedRaw as Record<string, unknown>,
  )) {
    if (
      !key.trim() ||
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value)
    ) {
      return {
        body: body.slice(0, markerIdx).trim(),
        error: makeError('invalid_manifest', `资源项 "${key}" 格式非法`),
      };
    }
    const obj = value as Record<string, unknown>;
    if (typeof obj.content !== 'string') {
      return {
        body: body.slice(0, markerIdx).trim(),
        error: makeError(
          'invalid_manifest',
          `资源项 "${key}" 缺少字符串 content`,
        ),
      };
    }
    if (typeof obj.kind !== 'string' || !VALID_RESOURCE_KINDS.has(obj.kind)) {
      return {
        body: body.slice(0, markerIdx).trim(),
        error: makeError(
          'invalid_manifest',
          `资源项 "${key}" 的 kind 必须是 "reference" 或 "template"`,
        ),
      };
    }
    const item: SkillResource = {
      content: obj.content,
      kind: obj.kind as SkillResource['kind'],
    };
    if (obj.title !== undefined) {
      if (typeof obj.title !== 'string') {
        return {
          body: body.slice(0, markerIdx).trim(),
          error: makeError(
            'invalid_manifest',
            `资源项 "${key}" 的 title 必须是字符串`,
          ),
        };
      }
      item.title = obj.title;
    }
    resources[key] = item;
  }

  return {
    body: body.slice(0, markerIdx).trim(),
    resources: Object.keys(resources).length > 0 ? resources : undefined,
  };
}

function formatTrailingResources(
  resources?: Record<string, SkillResource>,
): string {
  if (!resources) return '';
  const keys = Object.keys(resources).sort((a, b) => a.localeCompare(b));
  if (keys.length === 0) return '';
  const ordered: Record<string, SkillResource> = {};
  for (const key of keys) {
    const item = resources[key];
    ordered[key] =
      item.title === undefined
        ? { content: item.content, kind: item.kind }
        : { content: item.content, kind: item.kind, title: item.title };
  }
  return `${RESOURCES_MARKER}\n\`\`\`json\n${JSON.stringify(ordered, null, 2)}\n\`\`\``;
}

/**
 * 解析标准 SKILL.md 文本（零外部依赖，绝不抛出未捕获异常）
 */
export function parseSkillMarkdown(raw: string): FrontmatterParseResult {
  try {
    if (typeof raw !== 'string' || !raw.trim()) {
      return {
        body: '',
        errors: [makeError('invalid_frontmatter', 'SKILL.md 内容为空')],
        ok: false,
      };
    }

    const split = splitFrontmatter(raw);
    if (split.error) {
      return { body: '', errors: [split.error], ok: false };
    }

    const { data, errors } = parseYamlSubset(split.yaml);

    const name = typeof data.name === 'string' ? data.name.trim() : '';
    const description =
      typeof data.description === 'string' ? data.description.trim() : '';

    if (!name) {
      errors.push(
        makeError('invalid_manifest', 'frontmatter 缺少必填字段 name'),
      );
    }
    if (!description) {
      errors.push(
        makeError('invalid_manifest', 'frontmatter 缺少必填字段 description'),
      );
    }

    const allowedToolsRes = toStringArray(data.allowedTools, 'allowed-tools');
    if (allowedToolsRes.error) errors.push(allowedToolsRes.error);

    const keywordsRes = toStringArray(data.keywords, 'keywords');
    if (keywordsRes.error) errors.push(keywordsRes.error);

    const disableModelRes = toOptionalBoolean(
      data.disableModelInvocation,
      'disable-model-invocation',
    );
    if (disableModelRes.error) errors.push(disableModelRes.error);

    const userInvocableRes = toOptionalBoolean(
      data.userInvocable,
      'user-invocable',
    );
    if (userInvocableRes.error) errors.push(userInvocableRes.error);

    let metadata: Record<string, string> | undefined;
    if (data.metadata !== undefined) {
      if (
        data.metadata &&
        typeof data.metadata === 'object' &&
        !Array.isArray(data.metadata)
      ) {
        metadata = {};
        for (const [k, v] of Object.entries(
          data.metadata as Record<string, unknown>,
        )) {
          metadata[k] = String(v);
        }
      } else {
        errors.push(
          makeError('invalid_manifest', '字段 metadata 必须是字符串键值映射'),
        );
      }
    }

    let id: string | undefined;
    if (data.id !== undefined) {
      const rawId = typeof data.id === 'string' ? data.id.trim() : '';
      if (isValidSkillId(rawId)) {
        id = rawId;
      } else {
        errors.push(
          makeError(
            'invalid_id',
            `Skill ID "${rawId}" 非法（仅允许字母、数字、-、_，且以字母或数字开头，长度 1-64）`,
          ),
        );
      }
    }

    const resourceSplit = splitTrailingResources(split.body);
    if (resourceSplit.error) {
      errors.push(resourceSplit.error);
    }
    const skillBody = resourceSplit.body;

    if (skillBody.length > MAX_SKILL_BODY_CHARS) {
      errors.push(
        makeError(
          'body_too_large',
          `Skill 正文长度 ${skillBody.length} 字符超出上限 ${MAX_SKILL_BODY_CHARS} 字符`,
        ),
      );
    }

    if (errors.length > 0) {
      return { body: skillBody, errors, ok: false };
    }

    const manifest: SkillManifest = {
      description,
      name,
    };
    if (typeof data.whenToUse === 'string' && data.whenToUse.trim()) {
      manifest.whenToUse = data.whenToUse.trim();
    }
    if (typeof data.license === 'string' && data.license.trim()) {
      manifest.license = data.license.trim();
    }
    if (typeof data.compatibility === 'string' && data.compatibility.trim()) {
      manifest.compatibility = data.compatibility.trim();
    }
    if (allowedToolsRes.value) {
      manifest.allowedTools = allowedToolsRes.value;
    }
    if (disableModelRes.value !== undefined) {
      manifest.disableModelInvocation = disableModelRes.value;
    }
    if (userInvocableRes.value !== undefined) {
      manifest.userInvocable = userInvocableRes.value;
    }
    if (metadata && Object.keys(metadata).length > 0) {
      manifest.metadata = metadata;
    }

    const result: FrontmatterParseResult = {
      body: skillBody,
      errors: [],
      manifest,
      ok: true,
    };
    if (id) result.id = id;
    if (keywordsRes.value && keywordsRes.value.length > 0) {
      result.keywords = keywordsRes.value;
    }
    if (typeof data.summary === 'string' && data.summary.trim()) {
      result.summary = data.summary.trim();
    }
    if (resourceSplit.resources) {
      result.resources = resourceSplit.resources;
    }
    return result;
  } catch (error) {
    return {
      body: '',
      errors: [
        makeError(
          'unknown',
          `解析 SKILL.md 时发生异常：${error instanceof Error ? error.message : String(error)}`,
        ),
      ],
      ok: false,
    };
  }
}

function formatYamlScalar(value: string): string {
  if (value.includes('\n')) {
    const escaped = value
      .replaceAll('\\', '\\\\')
      .replaceAll('"', String.raw`\"`)
      .replaceAll('\n', String.raw`\n`);
    return `"${escaped}"`;
  }
  if (!value || YAML_SPECIAL_VALUE_RE.test(value)) {
    const escaped = value
      .replaceAll('\\', '\\\\')
      .replaceAll('"', String.raw`\"`);
    return `"${escaped}"`;
  }
  return value;
}

/**
 * 将 SkillDefinition 序列化为标准 SKILL.md 文本（支持与 parseSkillMarkdown 无损往返）
 */
export function serializeSkillMarkdown(skill: SkillDefinition): string {
  const { body, id, keywords, manifest, summary } = skill;
  const lines: string[] = ['---'];

  if (id) lines.push(`id: ${formatYamlScalar(id)}`);
  lines.push(
    `name: ${formatYamlScalar(manifest.name)}`,
    `description: ${formatYamlScalar(manifest.description)}`,
  );

  if (manifest.whenToUse) {
    lines.push(`when-to-use: ${formatYamlScalar(manifest.whenToUse)}`);
  }
  if (manifest.license) {
    lines.push(`license: ${formatYamlScalar(manifest.license)}`);
  }
  if (manifest.compatibility) {
    lines.push(`compatibility: ${formatYamlScalar(manifest.compatibility)}`);
  }
  if (manifest.allowedTools && manifest.allowedTools.length > 0) {
    lines.push(
      `allowed-tools: [${manifest.allowedTools.map((t) => formatYamlScalar(t)).join(', ')}]`,
    );
  }
  if (manifest.disableModelInvocation !== undefined) {
    lines.push(
      `disable-model-invocation: ${String(manifest.disableModelInvocation)}`,
    );
  }
  if (manifest.userInvocable !== undefined) {
    lines.push(`user-invocable: ${String(manifest.userInvocable)}`);
  }
  if (summary) {
    lines.push(`summary: ${formatYamlScalar(summary)}`);
  }
  if (keywords && keywords.length > 0) {
    lines.push(
      `keywords: [${keywords.map((k) => formatYamlScalar(k)).join(', ')}]`,
    );
  }
  if (manifest.metadata && Object.keys(manifest.metadata).length > 0) {
    lines.push('metadata:');
    for (const [k, v] of Object.entries(manifest.metadata).sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      lines.push(`  ${k}: ${formatYamlScalar(String(v))}`);
    }
  }

  lines.push('---');
  const trimmedBody = body.trim();
  const resourcesBlock = formatTrailingResources(skill.resources);
  const sections = [lines.join('\n')];
  if (trimmedBody) sections.push(trimmedBody);
  if (resourcesBlock) sections.push(resourcesBlock);
  return `${sections.join('\n\n')}\n`;
}
