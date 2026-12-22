import type {
  AiConfirmPolicy,
  AiMode,
  AiToolRiskLevel,
  PermissionDecision,
} from '@aigen-designer/types';

import type { PermissionRule } from './types';

/**
 * 权限策略引擎：
 * - ask 模式物理封锁一切非 read 工具（禁止写入/删除）
 * - destructive 默认始终需要用户确认（除非用户显式为该工具配置了会话允许）
 * - write 遵循 confirmPolicy 与自定义规则
 */
export class PermissionEngine {
  private policy: AiConfirmPolicy;
  private rules: PermissionRule[] = [];
  private readonly sessionAllowedRisks = new Set<AiToolRiskLevel>();
  private readonly sessionAllowedTools = new Set<string>();

  constructor(policy: AiConfirmPolicy = 'ask-destructive') {
    this.policy = policy;
  }

  allowForSession(toolName: string): void {
    this.sessionAllowedTools.add(toolName);
  }

  allowRiskForSession(riskLevel: AiToolRiskLevel): void {
    this.sessionAllowedRisks.add(riskLevel);
  }

  clearSessionApprovals(): void {
    this.sessionAllowedTools.clear();
    this.sessionAllowedRisks.clear();
  }

  evaluate(
    mode: AiMode,
    toolName: string,
    riskLevel: AiToolRiskLevel,
  ): PermissionDecision {
    // 只读模式强制封锁任何非只读工具
    if (mode === 'ask' && riskLevel !== 'read') {
      return 'deny';
    }

    // 显式规则优先级：具体工具名 > 风险等级 > 通配符
    const exactRule = this.rules.find((r) => r.target === toolName);
    if (exactRule) {
      if (exactRule.decision === 'deny') return 'deny';
      if (exactRule.decision === 'allow') return 'allow';
      return this.sessionAllowedTools.has(toolName) ||
        this.sessionAllowedRisks.has(riskLevel)
        ? 'allow'
        : 'ask';
    }

    const tierRule = this.rules.find((r) => r.target === riskLevel);
    if (tierRule) {
      if (tierRule.decision === 'deny') return 'deny';
      if (tierRule.decision === 'allow') return 'allow';
      return this.sessionAllowedTools.has(toolName) ||
        this.sessionAllowedRisks.has(riskLevel)
        ? 'allow'
        : 'ask';
    }

    if (riskLevel === 'read') return 'allow';
    if (
      this.sessionAllowedTools.has(toolName) ||
      this.sessionAllowedRisks.has(riskLevel)
    ) {
      return 'allow';
    }

    if (this.policy === 'auto-session') {
      // auto-session 下仍保留 destructive 强制确认，避免误删事故
      return riskLevel === 'destructive' ? 'ask' : 'allow';
    }
    if (this.policy === 'ask-writes') {
      return 'ask';
    }
    // 默认 ask-destructive
    return riskLevel === 'destructive' ? 'ask' : 'allow';
  }

  getPolicy(): AiConfirmPolicy {
    return this.policy;
  }

  getRules(): PermissionRule[] {
    return [...this.rules];
  }

  setPolicy(policy: AiConfirmPolicy): void {
    this.policy = policy;
  }

  setRules(rules: PermissionRule[]): void {
    this.rules = [...rules];
  }
}
