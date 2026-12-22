import type { AiToolDefinition } from '../tools/toolRegistry';

/**
 * 创建内置 Skills 只读工具（ask / agent 模式均免审批并可并行执行）
 */
export function createSkillTools(): AiToolDefinition[] {
  const loadSkillTool: AiToolDefinition = {
    description:
      '按 ID 按需加载指定领域 Skill 的完整规范正文、可用虚拟资源清单及推荐工具提示。在构建复杂表单、表格分页、页面方法/变量、联动规则或弹窗详情前调用。',
    domain: 'skill',
    execute: (args, ctx) => {
      const registry = ctx.skillRegistry;
      if (!registry) {
        return { error: '技能注册表未初始化', ok: false };
      }
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name) {
        return { error: '参数 name 不能为空', ok: false };
      }
      const skill = registry.get(name);
      if (!skill) {
        const available = registry
          .list({ enabledOnly: true, modelInvocableOnly: true })
          .map((s) => s.id);
        return {
          error: `未找到技能 "${name}"。当前可加载技能：${available.join(', ') || '无'}`,
          ok: false,
        };
      }
      if (!registry.isEnabled(skill.id)) {
        return {
          error: `技能 "${skill.id}" 已被禁用`,
          ok: false,
        };
      }
      if (!registry.isModelInvocable(skill)) {
        return {
          error: `技能 "${skill.id}" 已限制为仅支持用户手动通过 / 或 @ 调用，禁止模型自动加载`,
          ok: false,
        };
      }

      ctx.onSkillLoaded?.(skill.id);

      return {
        data: {
          allowedTools: skill.manifest.allowedTools ?? [],
          body: skill.body,
          description: skill.manifest.description,
          id: skill.id,
          name: skill.manifest.name,
          resources: Object.keys(skill.resources ?? {}),
          source: skill.source,
          summary: skill.summary,
        },
        ok: true,
      };
    },
    name: 'load_skill',
    parameters: {
      properties: {
        name: {
          description: '目标 Skill ID（来自可用领域技能目录）',
          type: 'string',
        },
      },
      required: ['name'],
      type: 'object',
    },
    riskLevel: 'read',
  };

  const readSkillResourceTool: AiToolDefinition = {
    description:
      '按需读取指定 Skill 内联的虚拟参考分片或代码模板资源（reference / template）。',
    domain: 'skill',
    execute: (args, ctx) => {
      const registry = ctx.skillRegistry;
      if (!registry) {
        return { error: '技能注册表未初始化', ok: false };
      }
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      const resourceKey =
        typeof args.resource === 'string' ? args.resource.trim() : '';
      if (!name || !resourceKey) {
        return { error: '参数 name 与 resource 均不能为空', ok: false };
      }
      const skill = registry.get(name);
      if (!skill) {
        return { error: `未找到技能 "${name}"`, ok: false };
      }
      if (!registry.isEnabled(skill.id)) {
        return { error: `技能 "${skill.id}" 已被禁用`, ok: false };
      }
      if (!registry.isModelInvocable(skill)) {
        return {
          error: `技能 "${skill.id}" 已限制为仅支持用户手动调用，禁止模型读取其资源`,
          ok: false,
        };
      }

      const resources = skill.resources ?? {};
      const resource = resources[resourceKey];
      if (!resource) {
        const availableKeys = Object.keys(resources);
        return {
          error: `技能 "${skill.id}" 不存在资源 "${resourceKey}"。可用资源：${availableKeys.join(', ') || '无'}`,
          ok: false,
        };
      }

      ctx.onSkillLoaded?.(skill.id);

      return {
        data: {
          content: resource.content,
          kind: resource.kind,
          resource: resourceKey,
          skillId: skill.id,
          title: resource.title,
        },
        ok: true,
      };
    },
    name: 'read_skill_resource',
    parameters: {
      properties: {
        name: {
          description: '目标 Skill ID',
          type: 'string',
        },
        resource: {
          description: '目标资源键名（由 load_skill 的 resources 字段返回）',
          type: 'string',
        },
      },
      required: ['name', 'resource'],
      type: 'object',
    },
    riskLevel: 'read',
  };

  return [loadSkillTool, readSkillResourceTool];
}
