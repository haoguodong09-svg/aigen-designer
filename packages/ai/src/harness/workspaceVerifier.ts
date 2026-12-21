import type {
  ComponentConfigModel,
  ComponentSchema,
  PageSchema,
} from '@aigen-designer/types';

import { normalizeImportedPageSchema } from '@aigen-designer/utils';

/**
 * 写后自检钩子（Workspace Verifier）：
 * 自动检查 Schema 结构合法性、重复 ID、约束白名单、废弃 script 字段及悬挂联动规则，
 * 发现警告时反馈给 Agent 进行有限次自修复。
 */
export function verifyWorkspaceSchema(
  schema: PageSchema,
  getComponentConfig: (type: string) => ComponentConfigModel | undefined,
): string[] {
  const warnings: string[] = [];

  if ('script' in (schema as unknown as Record<string, unknown>)) {
    warnings.push('检测到已废弃的 script 字段，请迁入 methods');
  }

  try {
    normalizeImportedPageSchema(schema);
  } catch (error) {
    warnings.push(
      `Schema 规范化校验失败: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  const seenIds = new Set<string>();
  const fields = new Set<string>();

  const walk = (node: ComponentSchema, parent: ComponentSchema | null) => {
    if (!node || !node.type) {
      warnings.push('存在缺少 type 的组件节点');
      return;
    }
    if (node.type === 'form-item' || node.type === 'formItem') {
      warnings.push(
        `检测到内部封装组件 ${node.type}#${node.id ?? '?'}：它不会渲染 children，请改为将输入控件直接放入 form.children`,
      );
    }
    if (node.id) {
      if (seenIds.has(node.id)) {
        warnings.push(`存在重复节点 ID: ${node.id}`);
      }
      seenIds.add(node.id);
    }
    if (node.field) fields.add(node.field);

    if (parent) {
      const parentCfg = getComponentConfig(parent.type);
      const childCfg = getComponentConfig(node.type);
      const childWL = parentCfg?.editConstraints?.childWhitelist;
      if (childWL?.length && !childWL.includes(node.type)) {
        warnings.push(
          `组件 ${node.type}#${node.id ?? '?'} 不在父容器 ${parent.type} 的 childWhitelist 内`,
        );
      }
      const parentWL = childCfg?.editConstraints?.parentWhitelist;
      if (parentWL?.length && !parentWL.includes(parent.type)) {
        warnings.push(
          `组件 ${node.type}#${node.id ?? '?'} 不允许放置在父容器 ${parent.type} 内`,
        );
      }
    }

    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child, node);
    }
    if (node.slots) {
      for (const list of Object.values(node.slots)) {
        if (Array.isArray(list)) {
          for (const child of list) walk(child, node);
        }
      }
    }
  };

  for (const root of schema.schemas ?? []) {
    walk(root, null);
  }

  for (const rule of schema.reactiveRules ?? []) {
    if (
      rule.targetField &&
      !fields.has(rule.targetField) &&
      !seenIds.has(rule.targetField)
    ) {
      warnings.push(
        `联动规则 ${rule.id} 指向了不存在的目标字段/ID: ${rule.targetField}`,
      );
    }
  }

  return warnings.slice(0, 12);
}
