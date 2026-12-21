import type { CanonicalMessage } from '@aigen-designer/types';

const VALID_ROLES = new Set(['assistant', 'system', 'tool', 'user']);

/**
 * 根治 TinyEngine BUG-001 & BUG-002：
 * 1. 过滤任何 role 非法或损坏的历史消息
 * 2. 确保每条 assistant.toolCalls 的每个 tool_call_id 都有紧随的 role='tool' 结果消息
 *    （如因中断/崩溃缺失，则自动补齐结构化失败结果，避免上游返回 400）
 * 3. 移除孤立无主（找不到对应 assistant tool_calls）的 role='tool' 消息
 * 4. 确保 system 提示词始终位于 messages[0]
 */
export function sanitizeMessagesForRequest(
  messages: CanonicalMessage[],
  systemPrompt: string,
): CanonicalMessage[] {
  const cleaned: CanonicalMessage[] = [];
  let i = 0;

  while (i < messages.length) {
    const msg = messages[i];
    if (!msg || !VALID_ROLES.has(msg.role)) {
      i += 1;
      continue;
    }
    if (msg.role === 'system') {
      // 统一由顶部注入最新 systemPrompt，避免重复旧系统提示词
      i += 1;
      continue;
    }
    if (msg.role === 'tool') {
      // 孤立 tool 消息（无前置 assistant.toolCalls 认领）跳过
      i += 1;
      continue;
    }

    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      const expectedIds = new Set(msg.toolCalls.map((tc) => tc.id));
      const matchedTools = new Map<string, CanonicalMessage>();
      let j = i + 1;
      while (j < messages.length && messages[j]?.role === 'tool') {
        const t = messages[j];
        if (t.toolCallId && expectedIds.has(t.toolCallId)) {
          matchedTools.set(t.toolCallId, t);
        }
        j += 1;
      }

      cleaned.push({
        ...msg,
        content: msg.content ?? '',
      });

      for (const tc of msg.toolCalls) {
        const existingToolMsg = matchedTools.get(tc.id);
        if (existingToolMsg) {
          cleaned.push(existingToolMsg);
        } else {
          // 补齐缺失的 tool_result，杜绝 OpenAI / Anthropic / Gemini 400
          cleaned.push({
            content: JSON.stringify({
              error: '该工具调用已中断或未记录返回结果',
              ok: false,
            }),
            createdAt: msg.createdAt,
            id: `synthetic_tool_${tc.id}`,
            role: 'tool',
            toolCallId: tc.id,
            toolError: true,
            toolName: tc.name,
          });
        }
      }

      i = j;
      continue;
    }

    cleaned.push({
      ...msg,
      content: msg.content ?? '',
    });
    i += 1;
  }

  return [
    {
      content: systemPrompt,
      createdAt: Date.now(),
      id: 'sys_prompt_active',
      role: 'system',
    },
    ...cleaned,
  ];
}

/**
 * 安全的助手消息创建/兜底辅助函数（根治 BUG-002 undefined.push 二次异常）
 */
export function ensureSafeErrorAssistantMessage(
  id: string,
  error: unknown,
): CanonicalMessage {
  const errObj = error as null | {
    code?: string;
    message?: string;
    status?: number;
  };
  const message =
    typeof errObj?.message === 'string' && errObj.message.trim()
      ? errObj.message.trim()
      : String(error || '请求失败');
  return {
    content: '',
    createdAt: Date.now(),
    error: {
      code: typeof errObj?.code === 'string' ? errObj.code : undefined,
      message,
      status: typeof errObj?.status === 'number' ? errObj.status : undefined,
    },
    id,
    role: 'assistant',
  };
}
