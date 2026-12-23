import type {
  SkillActivation,
  SkillDefinition,
  SkillSource,
} from '@aigen-designer/types';

import type {
  SkillListFilter,
  SkillRegistryListener,
  SkillSnapshot,
  SkillStoreOperationResult,
  SkillValidationError,
} from './types';

import { estimateTextTokens } from '../context/tokenBudget';
import {
  normalizeSkillId,
  parseSkillMarkdown,
  serializeSkillMarkdown,
} from './frontmatter';
import { SkillStore } from './skillStore';
import {
  DEFAULT_ACTIVE_SKILLS_BUDGET_TOKENS,
  MAX_CATALOG_ENTRY_CHARS,
} from './types';

export interface SkillRegistryOptions {
  builtinSkills?: SkillDefinition[];
  hostSkills?: SkillDefinition[];
  maxCatalogEntryChars?: number;
  store?: SkillStore;
}

export interface SkillImportResult {
  error?: SkillValidationError;
  ok: boolean;
  persisted?: boolean;
  skill?: SkillDefinition;
}

export interface BuildActiveSkillsSectionOptions {
  /** 压缩后仅保留 pinned 技能全文，loaded 技能降级为轻量摘要 + load_skill 重载提示 */
  afterCompaction?: boolean;
  /** 最大预算 token 数（默认 DEFAULT_ACTIVE_SKILLS_BUDGET_TOKENS） */
  budgetTokens?: number;
}

/**
 * 过滤掉未注册或已禁用的 Skill ID（去重并保持首次出现顺序）
 */
export function filterEnabledSkillIds(
  ids: string[],
  isEnabled: ((id: string) => boolean) | Pick<SkillRegistry, 'isEnabled'>,
): string[] {
  if (!ids || ids.length === 0) return [];
  const check =
    typeof isEnabled === 'function'
      ? isEnabled
      : (id: string) => isEnabled.isEnabled(id);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const rawId of ids) {
    const id = rawId?.trim();
    if (!id || seen.has(id) || !check(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function cloneSkill(
  skill: SkillDefinition,
  sourceOverride?: SkillSource,
): SkillDefinition {
  return {
    ...skill,
    keywords: skill.keywords ? [...skill.keywords] : undefined,
    manifest: {
      ...skill.manifest,
      allowedTools: skill.manifest.allowedTools
        ? [...skill.manifest.allowedTools]
        : undefined,
      metadata: skill.manifest.metadata
        ? { ...skill.manifest.metadata }
        : undefined,
    },
    resources: skill.resources
      ? Object.fromEntries(
          Object.entries(skill.resources).map(([k, v]) => [k, { ...v }]),
        )
      : undefined,
    source: sourceOverride ?? skill.source,
  };
}

function truncateSingleLine(text: string, maxChars: number): string {
  const singleLine = text.replaceAll(/\s+/g, ' ').trim();
  if (singleLine.length <= maxChars) return singleLine;
  return `${singleLine.slice(0, Math.max(1, maxChars - 1))}…`;
}

function formatFallbackSummary(skill: SkillDefinition): string {
  if (skill.summary?.trim()) return skill.summary.trim();
  return truncateSingleLine(
    skill.manifest.whenToUse ?? skill.manifest.description,
    180,
  );
}

/**
 * 三层合并 Skills 注册表：builtin < host < user
 * - 支持同名覆盖，并在高优先级覆盖未显式声明 disableModelInvocation 时继承低优先级安全限制
 * - 提供目录索引、预算内重注入（pinned 优先 + loaded LRU 降级）、订阅通知及 SKILL.md 导入/导出
 */
export class SkillRegistry {
  private readonly builtinMap = new Map<string, SkillDefinition>();
  private readonly disabledIds = new Set<string>();
  private effectiveMap = new Map<string, SkillDefinition>();
  private readonly hostMap = new Map<string, SkillDefinition>();
  private readonly listeners = new Set<SkillRegistryListener>();
  private readonly maxCatalogEntryChars: number;
  private readonly store: SkillStore;
  private updatedAt = Date.now();
  private readonly userMap = new Map<string, SkillDefinition>();

  constructor(options: SkillRegistryOptions = {}) {
    this.store = options.store ?? new SkillStore();
    this.maxCatalogEntryChars =
      options.maxCatalogEntryChars ?? MAX_CATALOG_ENTRY_CHARS;

    for (const skill of options.builtinSkills ?? []) {
      this.builtinMap.set(skill.id, cloneSkill(skill, 'builtin'));
    }
    for (const skill of options.hostSkills ?? []) {
      this.hostMap.set(skill.id, cloneSkill(skill, 'host'));
    }

    const persisted = this.store.load();
    for (const id of persisted.disabledSkillIds) {
      this.disabledIds.add(id);
    }
    for (const skill of persisted.userSkills) {
      this.userMap.set(skill.id, cloneSkill(skill, 'user'));
    }

    this.recomputeEffective();
  }

  /**
   * 构造压缩后 / 每轮 System Prompt 的「已激活技能规范」段落
   * 策略：
   * - pinned 优先保留完整正文（预算内）
   * - 当 afterCompaction=true 时，模型自动 loaded 的技能直接降级为轻量摘要 + load_skill 重载提示
   * - 常规轮次（afterCompaction=false）下，超出预算的 loaded 技能按 LRU 降级为摘要 + load_skill 提示
   */
  buildActiveSkillsSection(
    activations: SkillActivation[],
    options:
      | BuildActiveSkillsSectionOptions
      | number = DEFAULT_ACTIVE_SKILLS_BUDGET_TOKENS,
  ): string {
    if (!activations || activations.length === 0) return '';

    const budgetTokens =
      typeof options === 'number'
        ? options
        : (options.budgetTokens ?? DEFAULT_ACTIVE_SKILLS_BUDGET_TOKENS);
    const afterCompaction =
      typeof options === 'number' ? false : Boolean(options.afterCompaction);

    const dedup = new Map<string, SkillActivation>();
    for (const act of activations) {
      if (!act?.skillId) continue;
      const skill = this.get(act.skillId);
      if (!skill || !this.isEnabled(act.skillId)) continue;
      const existing = dedup.get(act.skillId);
      if (!existing) {
        dedup.set(act.skillId, { ...act });
        continue;
      }
      const nextMode =
        existing.mode === 'pinned' || act.mode === 'pinned'
          ? 'pinned'
          : 'loaded';
      dedup.set(act.skillId, {
        loadedAt: Math.max(existing.loadedAt, act.loadedAt),
        mode: nextMode,
        skillId: act.skillId,
      });
    }

    if (dedup.size === 0) return '';

    const entries = Array.from(dedup.values());
    const pinned = entries
      .filter((e) => e.mode === 'pinned')
      .sort((a, b) => b.loadedAt - a.loadedAt);
    const loaded = entries
      .filter((e) => e.mode === 'loaded')
      .sort((a, b) => b.loadedAt - a.loadedAt);

    let remainingTokens = Math.max(0, budgetTokens);
    const blocks: string[] = [];

    const formatCompactEntry = (
      skill: SkillDefinition,
      modeTag: string,
      compacted: boolean,
    ): void => {
      const summaryText = formatFallbackSummary(skill);
      let hint: string;
      if (this.isModelInvocable(skill)) {
        hint = compacted
          ? `（上下文已压缩，仅保留摘要；如仍需完整规范请调用 \`load_skill("${skill.id}")\`）`
          : `（因上下文预算已降级为摘要；仅在确实需要完整细节时调用 \`load_skill("${skill.id}")\`，勿连续重复调用）`;
      } else {
        hint = compacted
          ? '（上下文已压缩，仅保留摘要；该技能仅支持手动 `/` 或 `@` 引用）'
          : '（因上下文预算已降级为摘要；该技能仅支持手动 `/` 或 `@` 引用）';
      }
      const compactBlock = `### Skill: ${skill.manifest.name} (\`${skill.id}\`, ${modeTag}·摘要)\n${summaryText}\n${hint}`;
      const compactTokens = estimateTextTokens(compactBlock);
      remainingTokens = Math.max(0, remainingTokens - compactTokens);
      blocks.push(compactBlock);
    };

    const tryFormatEntry = (act: SkillActivation): void => {
      const skill = this.get(act.skillId);
      if (!skill) return;
      const modeTag = act.mode === 'pinned' ? '已固定' : '已加载';

      if (afterCompaction && act.mode === 'loaded') {
        formatCompactEntry(skill, modeTag, true);
        return;
      }

      const resourceKeys = Object.keys(skill.resources ?? {});
      const resourceNote =
        resourceKeys.length > 0
          ? `\n> 可用分片资源（通过 \`read_skill_resource\` 读取）：${resourceKeys.join(', ')}`
          : '';
      const fullBlock = `### Skill: ${skill.manifest.name} (\`${skill.id}\`, ${modeTag})\n${skill.body.trim()}${resourceNote}`;
      const fullTokens = estimateTextTokens(fullBlock);

      if (fullTokens <= remainingTokens) {
        remainingTokens -= fullTokens;
        blocks.push(fullBlock);
        return;
      }

      formatCompactEntry(skill, modeTag, false);
    };

    for (const act of pinned) tryFormatEntry(act);
    for (const act of loaded) tryFormatEntry(act);

    if (blocks.length === 0) return '';
    return `## 已激活技能规范\n\n${blocks.join('\n\n')}`;
  }

  exportMarkdown(id: string): null | string {
    const skill = this.get(id);
    if (!skill) return null;
    return serializeSkillMarkdown(skill);
  }

  filterEnabledSkillIds(ids: string[]): string[] {
    return filterEnabledSkillIds(ids, (id) => this.isEnabled(id));
  }

  /**
   * 仅输出已启用且允许模型自动触发的轻量目录索引（每条单行描述 <= 120 字符）
   */
  formatCatalogForPrompt(): string {
    const candidates = this.list({
      enabledOnly: true,
      modelInvocableOnly: true,
    });
    if (candidates.length === 0) return '';

    const lines = candidates.map((skill) => {
      const descSource = skill.manifest.whenToUse ?? skill.manifest.description;
      const prefix = `- \`${skill.id}\`: `;
      const budget = Math.max(
        16,
        Math.min(
          this.maxCatalogEntryChars,
          this.maxCatalogEntryChars - prefix.length,
        ),
      );
      const shortDesc = truncateSingleLine(descSource, budget);
      return `${prefix}${shortDesc}`;
    });

    return [
      '## 可用领域技能目录（按需调用 `load_skill` 加载完整规范）',
      ...lines,
    ].join('\n');
  }

  get(id: string): SkillDefinition | undefined {
    const found = this.effectiveMap.get(id);
    return found ? cloneSkill(found) : undefined;
  }

  importMarkdown(raw: string, overrideId?: string): SkillImportResult {
    const parsed = parseSkillMarkdown(raw);
    if (!parsed.ok || !parsed.manifest) {
      return {
        error: parsed.errors[0] ?? {
          code: 'invalid_frontmatter',
          message: 'SKILL.md 解析失败',
        },
        ok: false,
      };
    }

    const id =
      overrideId?.trim() || parsed.id || normalizeSkillId(parsed.manifest.name);
    if (!id) {
      return {
        error: {
          code: 'invalid_id',
          message:
            '无法从 name 推导合法的 Skill ID，请在 frontmatter 中显式指定 id（英文/数字/-/_）',
        },
        ok: false,
      };
    }

    const skill: SkillDefinition = {
      body: parsed.body,
      id,
      keywords: parsed.keywords,
      manifest: parsed.manifest,
      resources: parsed.resources,
      source: 'user',
      summary: parsed.summary,
    };

    const res = this.upsertUserSkill(skill);
    if (!res.ok) {
      return { error: res.error, ok: false, persisted: res.persisted };
    }
    return {
      ok: true,
      persisted: res.persisted,
      skill: this.get(id),
    };
  }

  isEnabled(id: string): boolean {
    return this.effectiveMap.has(id) && !this.disabledIds.has(id);
  }

  isModelInvocable(skill: SkillDefinition): boolean {
    return skill.manifest.disableModelInvocation !== true;
  }

  isUserInvocable(skill: SkillDefinition): boolean {
    return skill.manifest.userInvocable !== false;
  }

  list(filter: SkillListFilter = {}): SkillDefinition[] {
    const q = filter.query?.trim().toLowerCase();
    const out: SkillDefinition[] = [];
    for (const skill of this.effectiveMap.values()) {
      if (filter.source && skill.source !== filter.source) continue;
      if (filter.enabledOnly && !this.isEnabled(skill.id)) continue;
      if (filter.modelInvocableOnly && !this.isModelInvocable(skill)) continue;
      if (filter.userInvocableOnly && !this.isUserInvocable(skill)) continue;
      if (q) {
        const haystack = [
          skill.id,
          skill.manifest.name,
          skill.manifest.description,
          skill.manifest.whenToUse ?? '',
          ...(skill.keywords ?? []),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      out.push(cloneSkill(skill));
    }
    return out;
  }

  registerHostSkills(skills: SkillDefinition[]): void {
    this.hostMap.clear();
    for (const skill of skills) {
      if (!skill?.id) continue;
      this.hostMap.set(skill.id, cloneSkill(skill, 'host'));
    }
    this.recomputeEffective();
    this.notify();
  }

  removeUserSkill(id: string): SkillStoreOperationResult {
    if (!this.userMap.has(id)) {
      return { ok: true, persisted: !this.store.isUsingMemoryFallback() };
    }
    const prevUser = this.userMap.get(id);
    const shouldClearDisabled =
      !this.builtinMap.has(id) && !this.hostMap.has(id);
    const hadDisabled = this.disabledIds.has(id);
    this.userMap.delete(id);
    if (shouldClearDisabled) {
      this.disabledIds.delete(id);
    }
    const res = this.persistCurrentState();
    if (!res.ok) {
      if (prevUser) this.userMap.set(id, prevUser);
      if (shouldClearDisabled && hadDisabled) this.disabledIds.add(id);
      return res;
    }
    this.recomputeEffective();
    this.notify();
    return res;
  }

  setEnabled(id: string, enabled: boolean): SkillStoreOperationResult {
    const hadDisabled = this.disabledIds.has(id);
    if (enabled) {
      this.disabledIds.delete(id);
    } else {
      this.disabledIds.add(id);
    }
    const res = this.persistCurrentState();
    if (!res.ok) {
      if (hadDisabled) {
        this.disabledIds.add(id);
      } else {
        this.disabledIds.delete(id);
      }
      return res;
    }
    this.updatedAt = Date.now();
    this.notify();
    return res;
  }

  snapshot(): SkillSnapshot {
    return {
      disabledSkillIds: Array.from(this.disabledIds),
      effectiveSkills: Array.from(this.effectiveMap.values()).map((s) =>
        cloneSkill(s),
      ),
      updatedAt: this.updatedAt,
    };
  }

  subscribe(listener: SkillRegistryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  upsertUserSkill(skill: SkillDefinition): SkillStoreOperationResult {
    const normalized = cloneSkill(skill, 'user');
    const validationErr = this.store.validateSkill(normalized);
    if (validationErr) {
      return { error: validationErr, ok: false, persisted: false };
    }

    const prev = this.userMap.get(normalized.id);
    this.userMap.set(normalized.id, normalized);
    const res = this.persistCurrentState();
    if (!res.ok) {
      if (prev) {
        this.userMap.set(normalized.id, prev);
      } else {
        this.userMap.delete(normalized.id);
      }
      return res;
    }
    this.recomputeEffective();
    this.notify();
    return res;
  }

  private notify(): void {
    const snap = this.snapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private persistCurrentState(): SkillStoreOperationResult {
    return this.store.save({
      disabledSkillIds: Array.from(this.disabledIds),
      userSkills: Array.from(this.userMap.values()),
      version: 1,
    });
  }

  private recomputeEffective(): void {
    const next = new Map<string, SkillDefinition>();
    const allIds = new Set<string>([
      ...this.builtinMap.keys(),
      ...this.hostMap.keys(),
      ...this.userMap.keys(),
    ]);

    for (const id of allIds) {
      const builtin = this.builtinMap.get(id);
      const host = this.hostMap.get(id);
      const user = this.userMap.get(id);

      const winner = user ?? host ?? builtin;
      if (!winner) continue;

      const resolved = cloneSkill(winner);

      // 安全保护：若低优先级同名 Skill 禁用了模型自动调用，且高优先级覆盖未显式声明该标志，
      // 自动继承 disableModelInvocation: true，防止静默打开隐式自动触发
      const lowerLayers: SkillDefinition[] = [];
      if (winner === user) {
        if (builtin) lowerLayers.push(builtin);
        if (host) lowerLayers.push(host);
      } else if (winner === host && builtin) {
        lowerLayers.push(builtin);
      }

      if (
        resolved.manifest.disableModelInvocation === undefined &&
        lowerLayers.some((l) => l.manifest.disableModelInvocation === true)
      ) {
        resolved.manifest.disableModelInvocation = true;
      }

      next.set(id, resolved);
    }

    this.effectiveMap = next;
    this.updatedAt = Date.now();
  }
}
