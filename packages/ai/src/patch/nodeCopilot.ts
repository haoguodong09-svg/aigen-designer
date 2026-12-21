import type { ComponentSchema, PageSchema } from '@aigen-designer/types';

import {
  deepClone,
  findSchemaById,
  findSchemaInfoById,
} from '@aigen-designer/utils';

export interface NodeCopilotProposal {
  instruction: string;
  nextNode: ComponentSchema;
  nodeId: string;
  originalNode: ComponentSchema;
  status: 'applied' | 'pending' | 'previewing' | 'rejected';
}

/**
 * 构造节点级局部 AI 修改系统提示词（仅携带目标节点子树 + 父容器摘要）
 */
export function buildNodeCopilotPrompt(
  pageSchema: PageSchema,
  nodeId: string,
): { node: ComponentSchema; systemPrompt: string } {
  const node = findSchemaById(pageSchema.schemas, nodeId);
  if (!node) {
    throw new Error(`未找到目标节点: ${nodeId}`);
  }
  let parentSummary = '根容器';
  try {
    const info = findSchemaInfoById(pageSchema.schemas, nodeId);
    if (info?.parentSchema) {
      parentSummary = `${info.parentSchema.type}#${info.parentSchema.id ?? 'unknown'}`;
    }
  } catch {
    // ignore
  }

  const systemPrompt = [
    '你是 aigen-designer 的节点级 Copilot（Node Copilot）。',
    '请仅修改用户指定的单个组件节点 Schema，并严格返回一个合法的 JSON 对象（该节点修改后的完整 ComponentSchema，禁止返回数组或 markdown 说明）。',
    '硬性约束：',
    '- 必须保留原节点的 `id` 和 `type`（除非用户明确要求替换组件类型）。',
    '- 禁止添加已废弃的 `script` 字段。',
    `- 父容器信息: ${parentSummary}`,
    `- 当前节点 Schema:\n${JSON.stringify(node, null, 2)}`,
  ].join('\n\n');

  return { node: deepClone(node), systemPrompt };
}

/**
 * 从模型输出中解析修改后的节点 ComponentSchema（兼容 markdown 代码块）
 */
export function parseNodeCopilotOutput(
  rawText: string,
  originalNode: ComponentSchema,
): ComponentSchema {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('模型未返回任何节点配置');
  }
  const fenceStart = trimmed.indexOf('```');
  let candidate = trimmed;
  if (fenceStart !== -1) {
    const contentStart = trimmed.indexOf('\n', fenceStart + 3);
    const fenceEnd =
      contentStart === -1 ? -1 : trimmed.indexOf('```', contentStart + 1);
    if (contentStart !== -1 && fenceEnd !== -1) {
      candidate = trimmed.slice(contentStart + 1, fenceEnd).trim();
    }
  }

  const parsed = JSON.parse(candidate) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('节点 Copilot 必须返回单个 ComponentSchema JSON 对象');
  }
  const nextNode = deepClone(parsed as ComponentSchema);
  if (!nextNode.type) {
    nextNode.type = originalNode.type;
  }
  // 强制保持节点 ID 一致，避免破坏选中态/大纲/联动引用
  nextNode.id = originalNode.id;
  return nextNode;
}

/**
 * 原地替换页面 Schema 中的目标节点（保持引用稳定以触发响应式预览）
 */
export function replaceNodeInPageSchema(
  pageSchema: PageSchema,
  nodeId: string,
  replacement: ComponentSchema,
): boolean {
  try {
    const info = findSchemaInfoById(pageSchema.schemas, nodeId);
    if (!info || info.index === -1) return false;
    info.list.splice(info.index, 1, deepClone(replacement));
    return true;
  } catch {
    return false;
  }
}
