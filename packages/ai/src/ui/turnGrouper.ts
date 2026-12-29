import type { CanonicalMessage } from '@aigen-designer/types';

export const TOOL_LABELS: Record<string, string> = {
  add_node: '新增组件节点',
  ask_user: '等待用户决策',
  batch_add_nodes: '批量新增组件',
  batch_delete_nodes: '批量删除节点',
  batch_update_node_props: '批量更新节点属性',
  batch_upsert_methods: '批量保存页面方法',
  batch_upsert_reactive_rules: '批量保存联动规则',
  batch_upsert_vars: '批量保存状态变量',
  delete_method: '删除页面方法',
  delete_node: '删除组件节点',
  delete_reactive_rule: '删除联动规则',
  delete_var: '删除状态变量',
  designer_command: '执行设计器指令',
  get_component_detail: '读取组件详情',
  get_methods: '读取页面方法',
  get_node_schema: '读取节点结构',
  get_page_overview: '读取页面概览',
  get_reactive_rules: '读取联动规则',
  get_selected_node: '读取选中节点',
  get_vars: '读取状态变量',
  load_skill: '加载技能',
  move_node: '移动组件位置',
  read_skill_resource: '读取技能资源',
  reset_canvas_content: '重置画布内容',
  select_node: '选中画布节点',
  ui_ux_design_system: '生成设计系统',
  ui_ux_search: '检索 UI/UX 规范',
  update_node_props: '更新节点属性',
  update_page_meta: '更新页面设置',
  update_plan: '更新任务规划',
  upsert_method: '保存页面方法',
  upsert_reactive_rule: '保存联动规则',
  upsert_var: '保存状态变量',
  get_component_list: '查询可用组件',
};

export function getToolLabel(name?: string): string {
  if (!name) return '执行工具';
  return TOOL_LABELS[name] ?? name;
}

export type TurnStep =
  | {
      content: string;
      id: string;
      implicit: boolean;
      type: 'reasoning';
    }
  | {
      content: string;
      id: string;
      type: 'narration';
    }
  | {
      id: string;
      message: CanonicalMessage;
      rejected?: boolean;
      rejectedWithNote?: boolean;
      type: 'tool';
    };

export interface TurnStepStats {
  hasError: boolean;
  hasReasoning: boolean;
  latestLabel: string;
  narrationCount: number;
  reasoningCount: number;
  reasoningImplicit: boolean;
  rejectedCount: number;
  rejectedWithNoteCount: number;
  toolCount: number;
  totalMs: number;
}

function parseRejectedToolMeta(msg: CanonicalMessage): {
  rejected: boolean;
  rejectedWithNote: boolean;
} {
  if (msg.role !== 'tool' || !msg.toolError) {
    return { rejected: false, rejectedWithNote: false };
  }
  try {
    const parsed = JSON.parse(msg.content) as Record<string, unknown>;
    if (parsed?.rejected === true) {
      const hasNote =
        typeof parsed.note === 'string' && parsed.note.trim().length > 0;
      return { rejected: true, rejectedWithNote: hasNote };
    }
  } catch {
    // 非 JSON 错误文本按真实报错处理
  }
  return { rejected: false, rejectedWithNote: false };
}

export type DisplayTurn =
  | {
      checkpointId?: string;
      finalMessage: CanonicalMessage | null;
      id: string;
      inlineCards: CanonicalMessage[];
      isActive: boolean;
      steps: TurnStep[];
      stepStats: TurnStepStats;
      type: 'assistant-turn';
    }
  | {
      id: string;
      message: CanonicalMessage;
      type: 'user';
    };

function buildAssistantTurn(
  bucket: CanonicalMessage[],
  isActive: boolean,
): DisplayTurn | null {
  if (bucket.length === 0) return null;

  // 找到最后一个带正文 content 的 assistant 消息作为最终回答 candidates
  let finalIdx = -1;
  for (let i = bucket.length - 1; i >= 0; i -= 1) {
    const msg = bucket[i];
    if (msg.role === 'assistant' && msg.content.trim().length > 0) {
      // 如果该消息后面跟着 tool 执行，说明它其实是工具调用前的过渡叙述；
      // 只有当它之后不再有 tool 消息时，才视作真正的最终回答（流式输出中也稳定）
      const hasSubsequentTool = bucket
        .slice(i + 1)
        .some((m) => m.role === 'tool');
      if (!hasSubsequentTool) {
        finalIdx = i;
        break;
      }
    }
  }

  const steps: TurnStep[] = [];
  const inlineCards: CanonicalMessage[] = [];
  let checkpointId: string | undefined;
  let totalMs = 0;
  let hasError = false;
  let hasReasoning = false;
  let reasoningImplicit = false;
  let reasoningCount = 0;
  let rejectedCount = 0;
  let rejectedWithNoteCount = 0;
  let narrationCount = 0;
  let toolCount = 0;
  let latestLabel = '';

  for (const [i, msg] of bucket.entries()) {
    // 记录该轮最早的 checkpointId（整轮修改前的回滚快照）
    if (!checkpointId && msg.checkpointId) {
      checkpointId = msg.checkpointId;
    }

    if (msg.role === 'tool') {
      toolCount += 1;
      totalMs += msg.toolDurationMs ?? 0;
      const rejectedMeta = parseRejectedToolMeta(msg);
      if (rejectedMeta.rejected) {
        rejectedCount += 1;
        if (rejectedMeta.rejectedWithNote) rejectedWithNoteCount += 1;
      } else if (msg.toolError) {
        hasError = true;
      }
      if (msg.userDecision) {
        inlineCards.push(msg);
      }
      latestLabel = getToolLabel(msg.toolName);
      steps.push({
        id: `step_tool_${msg.id}`,
        message: msg,
        ...(rejectedMeta.rejected
          ? {
              rejected: true,
              rejectedWithNote: rejectedMeta.rejectedWithNote,
            }
          : {}),
        type: 'tool',
      });
      continue;
    }

    if (msg.role !== 'assistant') continue;

    // 思考过程始终归入执行轨迹（即使是最终回答那条消息上的 reasoningContent）
    if (msg.reasoningContent) {
      hasReasoning = true;
      reasoningCount += 1;
      if (msg.reasoningImplicit) reasoningImplicit = true;
      latestLabel = '思考中';
      steps.push({
        content: msg.reasoningContent,
        id: `step_reason_${msg.id}`,
        implicit: Boolean(msg.reasoningImplicit),
        type: 'reasoning',
      });
    }

    // 中间态过渡叙述归入执行轨迹
    if (i !== finalIdx && msg.content.trim().length > 0) {
      narrationCount += 1;
      latestLabel = '正在分析…';
      steps.push({
        content: msg.content.trim(),
        id: `step_note_${msg.id}`,
        type: 'narration',
      });
    }

    // 独立可见的错误卡 / Patch 预览卡
    if (msg.error || msg.patch) {
      inlineCards.push(msg);
    }
  }

  const finalMessage = finalIdx === -1 ? null : bucket[finalIdx];

  // 完全空白的占位轮次不渲染
  if (
    steps.length === 0 &&
    !finalMessage &&
    inlineCards.length === 0 &&
    !checkpointId
  ) {
    return null;
  }

  return {
    checkpointId,
    finalMessage,
    id: `turn_${bucket[0].id}`,
    inlineCards,
    isActive,
    steps,
    stepStats: {
      hasError,
      hasReasoning,
      latestLabel,
      narrationCount,
      reasoningCount,
      reasoningImplicit,
      rejectedCount,
      rejectedWithNoteCount,
      toolCount,
      totalMs,
    },
    type: 'assistant-turn',
  };
}

/**
 * 将平铺消息按 User Turn 聚合成标准 Harness 对话流：
 * 每个 user 消息后直到下一条 user 之前的全部 assistant / tool 收拢为 1 个回合。
 */
export function groupMessagesIntoTurns(
  messages: CanonicalMessage[],
  isBusy = false,
): DisplayTurn[] {
  const turns: DisplayTurn[] = [];
  let bucket: CanonicalMessage[] = [];

  const flushBucket = (isActive: boolean) => {
    const turn = buildAssistantTurn(bucket, isActive);
    if (turn) turns.push(turn);
    bucket = [];
  };

  for (const msg of messages) {
    if (msg.role === 'user') {
      flushBucket(false);
      turns.push({ id: msg.id, message: msg, type: 'user' });
      continue;
    }
    bucket.push(msg);
  }

  flushBucket(isBusy);
  return turns;
}
