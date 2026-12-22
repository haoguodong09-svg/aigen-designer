import type { CanonicalMessage } from '@aigen-designer/types';

const VALID_ROLES = new Set(['assistant', 'system', 'tool', 'user']);

/**
 * 确保工具调用 arguments 始终是合法的 JSON 对象字符串，
 * 防止截断/畸形历史参数永久毒化整段会话导致后续每轮 HTTP 400
 */
function ensureValidJsonObjectString(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '{}';
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return trimmed;
    }
    return JSON.stringify({ _value: parsed });
  } catch {
    return JSON.stringify({ _rawInvalid: trimmed.slice(0, 200) });
  }
}

/**
 * 根治 TinyEngine BUG-001 & BUG-002 及长工具链 HTTP 400：
 * 1. 过滤任何 role 非法或损坏的历史消息
 * 2. 全局唯一化 tool_call_id（避免跨轮次重复/空 ID），并修复截断/非法 arguments JSON
 * 3. 确保每条 assistant.toolCalls 的每个 tool_call_id 都有紧随的 role='tool' 结果消息
 * 4. 移除孤立无主的 role='tool' 消息，合并连续相邻的 user 消息
 * 5. 确保 system 提示词始终位于 messages[0]
 */
export function sanitizeMessagesForRequest(
  messages: CanonicalMessage[],
  systemPrompt: string,
): CanonicalMessage[] {
  const cleaned: CanonicalMessage[] = [];
  const globalUsedCallIds = new Set<string>();
  let callSeq = 0;

  const allocUniqueCallId = (rawId?: string): string => {
    const base = (rawId ?? '').trim() || `call_auto_${++callSeq}`;
    if (!globalUsedCallIds.has(base)) {
      globalUsedCallIds.add(base);
      return base;
    }
    let next = `${base}_u${++callSeq}`;
    while (globalUsedCallIds.has(next)) {
      next = `${base}_u${++callSeq}`;
    }
    globalUsedCallIds.add(next);
    return next;
  };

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
      // 单条消息内先按原始 id 去重，再做全局唯一化映射与合法 JSON 修复
      const seenLocalIds = new Set<string>();
      const localDeduplicated = msg.toolCalls.filter((tc) => {
        if (!tc?.name) return false;
        const localKey = (tc.id ?? '').trim();
        if (localKey) {
          if (seenLocalIds.has(localKey)) return false;
          seenLocalIds.add(localKey);
        }
        return true;
      });
      const expectedLocalIds = new Set(
        localDeduplicated.map((tc) => (tc.id ?? '').trim()).filter(Boolean),
      );
      const matchedTools = new Map<string, CanonicalMessage>();
      let j = i + 1;
      while (j < messages.length && messages[j]?.role === 'tool') {
        const t = messages[j];
        const tid = (t.toolCallId ?? '').trim();
        if (tid && expectedLocalIds.has(tid)) {
          matchedTools.set(tid, t);
        }
        j += 1;
      }

      const normalizedCalls = localDeduplicated.map((tc) => {
        const rawId = (tc.id ?? '').trim();
        const uniqueId = allocUniqueCallId(rawId);
        return {
          rawId,
          toolCall: {
            ...tc,
            arguments: ensureValidJsonObjectString(tc.arguments),
            id: uniqueId,
          },
        };
      });

      cleaned.push({
        ...msg,
        content: msg.content ?? '',
        toolCalls: normalizedCalls.map((item) => item.toolCall),
      });

      for (const { rawId, toolCall } of normalizedCalls) {
        const existingToolMsg = rawId ? matchedTools.get(rawId) : undefined;
        if (existingToolMsg) {
          cleaned.push({
            ...existingToolMsg,
            toolCallId: toolCall.id,
          });
        } else {
          // 补齐缺失的 tool_result，杜绝 OpenAI / Anthropic / Gemini 400
          cleaned.push({
            content: JSON.stringify({
              error: '该工具调用已中断或未记录返回结果',
              ok: false,
            }),
            createdAt: msg.createdAt,
            id: `synthetic_tool_${toolCall.id}`,
            role: 'tool',
            toolCallId: toolCall.id,
            toolError: true,
            toolName: toolCall.name,
          });
        }
      }

      i = j;
      continue;
    }

    // 合并相邻的 user 消息，避免压缩或异常恢复后出现连续 user -> user 触发网关 400
    if (
      msg.role === 'user' &&
      cleaned.length > 0 &&
      cleaned[cleaned.length - 1].role === 'user'
    ) {
      const prev = cleaned[cleaned.length - 1];
      const nextText = msg.content ?? '';
      cleaned[cleaned.length - 1] = {
        ...prev,
        content: [prev.content, nextText].filter(Boolean).join('\n\n'),
      };
      i += 1;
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
