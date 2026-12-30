import type {
  AiMode,
  AiToolResult,
  AiToolRiskLevel,
  HarnessPlanStep,
  PageSchema,
  ToolImpactSummary,
  UserDecisionRequest,
  UserDecisionResponse,
} from '@aigen-designer/types';

import type { CanonicalToolDefinition } from '../providers/types';
import type { SkillRegistry } from '../skills/skillRegistry';

export interface AiToolExecutionContext {
  /** 当由 Harness 执行单轮多写工具时注入，将多次 pushHistory 合并为本轮结束一次性提交 */
  deferHistoryPush?: (label: string) => void;
  getOverview: () => import('@aigen-designer/types').PageContextOverview;
  getPageSchema: () => PageSchema;
  getPlan?: () => HarnessPlanStep[];
  getSelectedNode: () => import('@aigen-designer/types').ComponentSchema | null;
  isResume?: boolean;
  knowledgeBase: import('../context/componentKnowledge').ComponentKnowledgeBase;
  mode: AiMode;
  onSkillLoaded?: (skillId: string) => void;
  onUpdatePlan: (steps: HarnessPlanStep[]) => void;
  requestUserInput?: (
    request: UserDecisionRequest,
  ) => Promise<UserDecisionResponse>;
  signal: AbortSignal;
  skillRegistry?: SkillRegistry;
}

export interface AiToolDefinition {
  description: string;
  domain:
    | 'canvas'
    | 'designer'
    | 'interaction'
    | 'knowledge'
    | 'linkage'
    | 'methods'
    | 'overview'
    | 'plan'
    | 'skill'
    | 'vars';
  execute: (
    args: Record<string, unknown>,
    ctx: AiToolExecutionContext,
  ) => AiToolResult | Promise<AiToolResult>;
  name: string;
  /** 若为某领域技能专属工具，声明所属 Skill ID；技能禁用时自动隐藏并阻止调用 */
  ownerSkillId?: string;
  parameters: Record<string, unknown>;
  riskLevel: AiToolRiskLevel;
  summarizeImpact?: (
    args: Record<string, unknown>,
    ctx: AiToolExecutionContext,
  ) => ToolImpactSummary;
}

export interface ToolRegistryOptions {
  /** 可选技能启用状态判定函数；未设置时默认 ownerSkillId 均视为可用 */
  isSkillEnabled?: (skillId: string) => boolean;
}

/**
 * 统一工具注册表（兼容内置工具与外部 MCP 工具动态挂载）
 */
export class ToolRegistry {
  private readonly disabledTools = new Set<string>();
  private skillEnabledResolver?: (skillId: string) => boolean;
  private readonly tools = new Map<string, AiToolDefinition>();

  constructor(options: ToolRegistryOptions = {}) {
    this.skillEnabledResolver = options.isSkillEnabled;
  }

  get(name: string): AiToolDefinition | undefined {
    return this.tools.get(name);
  }

  getDisabledNames(): string[] {
    return Array.from(this.disabledTools);
  }

  /**
   * 获取当前可用工具列表（可选按模式与当前激活技能过滤：ask 仅 read，schema-patch 为空；
   * 当提供 `activeSkillIds` 时，声明了 `ownerSkillId` 的技能专属工具仅在对应技能激活/置顶后暴露给模型）
   */
  getEnabledTools(
    mode?: AiMode,
    options?: { activeSkillIds?: ReadonlySet<string> },
  ): AiToolDefinition[] {
    if (mode === 'schema-patch') return [];
    const activeSkills = options?.activeSkillIds;
    return this.list()
      .filter((tool) => this.isEnabled(tool.name))
      .filter((tool) => (mode === 'ask' ? tool.riskLevel === 'read' : true))
      .filter((tool) =>
        activeSkills && tool.ownerSkillId
          ? activeSkills.has(tool.ownerSkillId)
          : true,
      );
  }

  has(name: string): boolean {
    return this.isEnabled(name);
  }

  isEnabled(name: string): boolean {
    const tool = this.tools.get(name);
    if (!tool || this.disabledTools.has(name)) return false;
    return this.isOwnerSkillEnabled(tool);
  }

  isToolAvailable(name: string): boolean {
    return this.isEnabled(name);
  }

  list(): AiToolDefinition[] {
    return Array.from(this.tools.values());
  }

  register(tool: AiToolDefinition): void {
    this.tools.set(tool.name, tool);
  }

  registerAll(tools: AiToolDefinition[]): void {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  setDisabledNames(names: string[]): void {
    this.disabledTools.clear();
    for (const name of names) {
      this.disabledTools.add(name);
    }
  }

  setEnabled(name: string, enabled: boolean): void {
    if (enabled) {
      this.disabledTools.delete(name);
    } else {
      this.disabledTools.add(name);
    }
  }

  setSkillEnabledResolver(
    fn: ((skillId: string) => boolean) | undefined,
  ): void {
    this.skillEnabledResolver = fn;
  }

  /**
   * 导出当前模式下可提供给模型的工具定义（ask 模式仅暴露 read 工具；支持按激活技能门控专属工具）
   */
  toProviderTools(
    mode: AiMode,
    options?: { activeSkillIds?: ReadonlySet<string> },
  ): CanonicalToolDefinition[] {
    return this.getEnabledTools(mode, options).map((tool) => ({
      description: tool.description,
      name: tool.name,
      parameters: tool.parameters,
    }));
  }

  unregister(name: string): void {
    this.tools.delete(name);
    this.disabledTools.delete(name);
  }

  /**
   * 基础 JSON Schema 参数校验（必填与主类型）
   */
  validateArgs(
    tool: AiToolDefinition,
    args: Record<string, unknown>,
  ): null | string {
    const schema = tool.parameters as {
      properties?: Record<string, { type?: string }>;
      required?: string[];
    };
    if (Array.isArray(schema?.required)) {
      for (const reqKey of schema.required) {
        if (args[reqKey] === undefined || args[reqKey] === null) {
          return `缺少必填参数: ${reqKey}`;
        }
      }
    }
    if (schema?.properties) {
      for (const [key, propDef] of Object.entries(schema.properties)) {
        if (args[key] === undefined || args[key] === null || !propDef?.type) {
          continue;
        }
        const val = args[key];
        const expected = propDef.type;
        const ok =
          (expected === 'string' && typeof val === 'string') ||
          (expected === 'number' && typeof val === 'number') ||
          (expected === 'boolean' && typeof val === 'boolean') ||
          (expected === 'array' && Array.isArray(val)) ||
          (expected === 'object' &&
            typeof val === 'object' &&
            !Array.isArray(val)) ||
          expected === 'any';
        if (!ok) {
          return `参数 ${key} 类型错误，期望 ${expected}`;
        }
      }
    }
    return null;
  }

  private isOwnerSkillEnabled(tool: AiToolDefinition): boolean {
    if (!tool.ownerSkillId || !this.skillEnabledResolver) return true;
    return this.skillEnabledResolver(tool.ownerSkillId);
  }
}
