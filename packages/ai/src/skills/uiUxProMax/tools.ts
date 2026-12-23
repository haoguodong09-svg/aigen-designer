import type { AiToolDefinition } from '../../tools/toolRegistry';
import type {
  DesignSystemFormat,
  DomainName,
  RtlLevel,
  SearchResult,
  StackName,
} from './types';

import {
  AVAILABLE_DOMAINS,
  AVAILABLE_STACKS,
  searchDomain,
  searchStack,
  UNTRUNCATED_COLS,
} from './bm25';
import { generateDesignSystem } from './designSystem';

const DEFAULT_MAX_RESULTS = 3;
const MAX_TOOL_RESULTS = 10;
const MAX_FIELD_CHARS = 300;
const MAX_TOOL_OUTPUT_CHARS = 9500;

const VALID_DOMAINS = new Set<string>(AVAILABLE_DOMAINS);
const VALID_STACKS = new Set<string>(AVAILABLE_STACKS);
const VALID_RTL_LEVELS = new Set<string>(['caveats', 'full', 'partial']);
const VALID_FORMATS = new Set<string>(['ascii', 'css', 'dtcg', 'markdown']);

function clipValue(
  key: string,
  value: string,
  maxChars = MAX_FIELD_CHARS,
): string {
  if (UNTRUNCATED_COLS.has(key) || value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}...`;
}

function formatSearchResultMarkdown(result: SearchResult): string {
  const lines: string[] = [];
  if (result.stack) {
    lines.push(
      '## UI/UX Pro Max Stack Guidelines',
      `**Stack:** ${result.stack} | **Query:** ${result.query}`,
    );
  } else {
    lines.push('## UI/UX Pro Max Search Results');
    let domainLabel = result.domain;
    if (result.autoDetected) {
      domainLabel += result.runnerUpDomain
        ? ` (auto-detected, runner-up: ${result.runnerUpDomain})`
        : ' (auto-detected)';
    }
    lines.push(`**Domain:** ${domainLabel} | **Query:** ${result.query}`);
  }
  lines.push(
    `**Source:** ${result.file ?? '-'} | **Found:** ${result.count} results\n`,
  );

  if (result.count === 0) {
    if (result.redirect) {
      lines.push(
        `This legacy style label maps to \`${result.redirect.domain}\` id \`${result.redirect.id}\`.`,
      );
      return lines.join('\n');
    }
    lines.push(
      'No database matches. Retry with broader/different keywords before falling back to defaults.',
    );
    if (result.suggestions && result.suggestions.length > 0) {
      lines.push(`**Closest terms:** ${result.suggestions.join(', ')}`);
    }
    return lines.join('\n');
  }

  result.results.forEach((row, idx) => {
    lines.push(`### Result ${idx + 1}`);
    for (const [key, rawValue] of Object.entries(row)) {
      const val = String(rawValue ?? '');
      if (!val) continue;
      lines.push(`- **${key}:** ${clipValue(key, val)}`);
    }
    lines.push('');
  });

  const combined = lines.join('\n');
  if (combined.length <= MAX_TOOL_OUTPUT_CHARS) return combined;
  return `${combined.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n\n... [output trimmed for context budget]`;
}

const UI_UX_SKILL_ID = 'ui-ux-pro-max';
const READ_ONLY_PERSIST_NOTICE =
  '只读工具 ui_ux_design_system 不会写入 localStorage；已按纯生成模式返回结果。如需持久化，请将设计系统输出交由用户在面板中确认保存。';

/**
 * Create the 2 pure-browser, read-only UI/UX Pro Max tools (`ui_ux_search`, `ui_ux_design_system`).
 * Both use `domain: 'skill'`, `ownerSkillId: 'ui-ux-pro-max'`, and `riskLevel: 'read'`
 * so `ask` and `agent` modes run them without approval and never mutate storage.
 */
export function createUiUxProMaxTools(): AiToolDefinition[] {
  const searchTool: AiToolDefinition = {
    description:
      '检索内置 UI/UX Pro Max 真实设计知识库（BM25 检索引擎，支持 12 个域：style/color/chart/landing/product/ux/typography/icons/gsap/react/web/google-fonts，以及 23 个技术栈规范如 vue/html-tailwind/nuxt-ui/shadcn/react）。不指定 domain/stack 时自动识别域。',
    domain: 'skill',
    execute: async (args, ctx) => {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) {
        return { error: '参数 query 不能为空', ok: false };
      }

      const rawMax = args.maxResults;
      let maxResults = DEFAULT_MAX_RESULTS;
      if (rawMax !== undefined) {
        if (typeof rawMax !== 'number' || !Number.isFinite(rawMax)) {
          return { error: '参数 maxResults 必须为 1–10 的整数', ok: false };
        }
        maxResults = Math.max(
          1,
          Math.min(MAX_TOOL_RESULTS, Math.round(rawMax)),
        );
      }

      const stack =
        typeof args.stack === 'string' && args.stack.trim()
          ? args.stack.trim()
          : undefined;
      const domain =
        typeof args.domain === 'string' && args.domain.trim()
          ? args.domain.trim()
          : undefined;
      const rtlLevel =
        typeof args.rtlLevel === 'string' && args.rtlLevel.trim()
          ? args.rtlLevel.trim()
          : undefined;

      if (stack && domain) {
        return {
          error: '参数 domain 与 stack 不能同时指定，请分开调用',
          ok: false,
        };
      }

      if (stack) {
        if (!VALID_STACKS.has(stack)) {
          return {
            error: `不支持的 stack "${stack}"。可选：${AVAILABLE_STACKS.join(', ')}`,
            ok: false,
          };
        }
        if (rtlLevel) {
          return {
            error: '参数 rtlLevel 仅适用于 domain 为 style 或 product 的查询',
            ok: false,
          };
        }
        const res = await searchStack(query, stack as StackName, maxResults);
        if (res.error) return { error: res.error, ok: false };
        ctx.onSkillLoaded?.(UI_UX_SKILL_ID);
        return {
          data: {
            count: res.count,
            markdown: formatSearchResultMarkdown(res),
            stack: res.stack,
          },
          ok: true,
        };
      }

      if (domain && !VALID_DOMAINS.has(domain)) {
        return {
          error: `不支持的 domain "${domain}"。可选：${AVAILABLE_DOMAINS.join(', ')}`,
          ok: false,
        };
      }
      if (rtlLevel && !VALID_RTL_LEVELS.has(rtlLevel)) {
        return {
          error: `不支持的 rtlLevel "${rtlLevel}"。可选：full, partial, caveats`,
          ok: false,
        };
      }

      try {
        const res = await searchDomain(query, {
          domain: domain as DomainName | undefined,
          maxResults,
          rtlLevel: rtlLevel as RtlLevel | undefined,
        });
        if (res.error) return { error: res.error, ok: false };
        ctx.onSkillLoaded?.(UI_UX_SKILL_ID);
        return {
          data: {
            autoDetected: Boolean(res.autoDetected),
            count: res.count,
            domain: res.domain,
            markdown: formatSearchResultMarkdown(res),
          },
          ok: true,
        };
      } catch (error) {
        return {
          error: error instanceof Error ? error.message : String(error),
          ok: false,
        };
      }
    },
    name: 'ui_ux_search',
    ownerSkillId: UI_UX_SKILL_ID,
    parameters: {
      properties: {
        domain: {
          description:
            '可选搜索域（style/color/chart/landing/product/ux/typography/icons/gsap/react/web/google-fonts）；省略时自动识别',
          enum: [...AVAILABLE_DOMAINS],
          type: 'string',
        },
        maxResults: {
          description: '返回条数（1–10，默认 3）',
          type: 'number',
        },
        query: {
          description:
            '检索关键词（支持英文、中文、日文、阿拉伯语、葡语及 #RRGGBB 色值）',
          type: 'string',
        },
        rtlLevel: {
          description:
            '可选 RTL 兼容级别过滤（仅支持 domain=style 或 product）',
          enum: ['full', 'partial', 'caveats'],
          type: 'string',
        },
        stack: {
          description:
            '可选技术栈规范检索（如 vue/html-tailwind/nuxt-ui/shadcn/react）；不能与 domain 同时指定',
          enum: [...AVAILABLE_STACKS],
          type: 'string',
        },
      },
      required: ['query'],
      type: 'object',
    },
    riskLevel: 'read',
  };

  const designSystemTool: AiToolDefinition = {
    description:
      '运行 UI/UX Pro Max 只读设计系统生成器：聚合产品、视觉风格、配色、版式、排版、推理规则与动效建议，输出完整设计系统（markdown/css/dtcg/ascii），支持 variance/motion/density 1–10 调节旋钮。该工具为纯只读，不会静默写入浏览器 localStorage。',
    domain: 'skill',
    execute: async (args, ctx) => {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) {
        return { error: '参数 query 不能为空', ok: false };
      }

      const rawFormat =
        typeof args.format === 'string' ? args.format.trim() : 'markdown';
      if (!VALID_FORMATS.has(rawFormat)) {
        return {
          error: `不支持的 format "${rawFormat}"。可选：markdown, css, dtcg, ascii`,
          ok: false,
        };
      }

      const projectName =
        typeof args.projectName === 'string' && args.projectName.trim()
          ? args.projectName.trim()
          : undefined;
      const page =
        typeof args.page === 'string' && args.page.trim()
          ? args.page.trim()
          : undefined;
      const requestedPersist = args.persist === true;
      const variance =
        typeof args.variance === 'number' ? args.variance : undefined;
      const motion = typeof args.motion === 'number' ? args.motion : undefined;
      const density =
        typeof args.density === 'number' ? args.density : undefined;

      try {
        // 安全保障：riskLevel='read' 工具禁止静默写入 localStorage
        const result = await generateDesignSystem(query, {
          density,
          format: rawFormat as DesignSystemFormat,
          motion,
          page,
          persist: false,
          projectName,
          variance,
        });

        ctx.onSkillLoaded?.(UI_UX_SKILL_ID);

        const outputText =
          result.text.length <= MAX_TOOL_OUTPUT_CHARS
            ? result.text
            : `${result.text.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n\n... [output trimmed for context budget]`;

        return {
          data: {
            category: result.designSystem.category,
            colorMode: result.designSystem.colorMode,
            format: rawFormat,
            output: outputText,
            persistence: null,
            ...(requestedPersist
              ? { persistenceNotice: READ_ONLY_PERSIST_NOTICE }
              : {}),
            projectName: result.designSystem.projectName,
            style: result.designSystem.style.name,
          },
          ok: true,
        };
      } catch (error) {
        return {
          error: error instanceof Error ? error.message : String(error),
          ok: false,
        };
      }
    },
    name: 'ui_ux_design_system',
    ownerSkillId: UI_UX_SKILL_ID,
    parameters: {
      properties: {
        density: {
          description: '视觉密度旋钮（1=宽松留白，10=高密度后台）',
          type: 'number',
        },
        format: {
          description: '输出格式（默认 markdown）',
          enum: ['markdown', 'css', 'dtcg', 'ascii'],
          type: 'string',
        },
        motion: {
          description: '动效强度旋钮（1=克制微动效，10=复杂 GSAP 编排）',
          type: 'number',
        },
        page: {
          description: '可选页面名（仅用于生成参考上下文，只读工具不执行写入）',
          type: 'string',
        },
        persist: {
          description:
            '只读工具已禁用静默写入 localStorage；传入 true 仅返回提示并保持只读生成',
          type: 'boolean',
        },
        projectName: {
          description: '可选项目名称',
          type: 'string',
        },
        query: {
          description:
            '产品/页面描述（如 "SaaS analytics dashboard" 或 "电商运营后台"）',
          type: 'string',
        },
        variance: {
          description: '设计变化度旋钮（1=居中极简，10=大胆非对称）',
          type: 'number',
        },
      },
      required: ['query'],
      type: 'object',
    },
    riskLevel: 'read',
  };

  return [searchTool, designSystemTool];
}
