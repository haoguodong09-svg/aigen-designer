import type { DiscoveredModel, ModelCapabilities } from '@aigen-designer/types';

import { inferModelLimits } from './modelLimits';

/**
 * 基于模型 ID 与返回元信息自动推断能力标签（用户后续可在 UI 覆盖）
 */
export function inferModelCapabilities(
  modelId: string,
  meta?: {
    contextWindow?: number;
    description?: string;
    maxOutputTokens?: number;
    supportsTools?: boolean;
    supportsVision?: boolean;
  },
): ModelCapabilities {
  const id = modelId.toLowerCase();
  const desc = (meta?.description ?? '').toLowerCase();

  const thinking =
    id.includes('reasoner') ||
    id.includes('thinking') ||
    id.includes('qwq') ||
    id.includes('-r1') ||
    id.includes('r1-') ||
    id.includes('deepseek-v3.2') ||
    id.includes('deepseek-v4') ||
    id.includes('glm-4.5') ||
    id.includes('glm-4.6') ||
    id.includes('glm-5') ||
    id.includes('qwen3') ||
    id.includes('kimi-k2') ||
    id.includes('doubao-seed') ||
    id.includes('gpt-5') ||
    /^o[134](?:-|$|\.)/.test(id) ||
    id.includes('claude-3-7') ||
    id.includes('claude-4') ||
    id.includes('gemini-2.5') ||
    id.includes('gemini-3');

  const vision =
    meta?.supportsVision ??
    (id.includes('vision') ||
      id.includes('-vl') ||
      id.includes('vl-') ||
      id.includes('gpt-4o') ||
      id.includes('gpt-4.1') ||
      id.includes('gpt-5') ||
      id.includes('claude-3') ||
      id.includes('claude-4') ||
      id.includes('gemini') ||
      id.includes('qwen2.5-vl') ||
      id.includes('glm-4v') ||
      desc.includes('vision') ||
      desc.includes('image'));

  const toolCalling =
    meta?.supportsTools ??
    !(
      id.includes('embedding') ||
      id.includes('embed') ||
      id.includes('rerank') ||
      id.includes('whisper') ||
      id.includes('tts') ||
      id.includes('dall-e') ||
      id.includes('moderation') ||
      id.includes('deepseek-r1') ||
      id === 'deepseek-reasoner'
    );

  const jsonOutput = !(
    id.includes('embedding') ||
    id.includes('embed') ||
    id.includes('rerank') ||
    id.includes('whisper') ||
    id.includes('tts')
  );

  const limits = inferModelLimits(modelId, {
    contextWindow: meta?.contextWindow,
    maxOutputTokens: meta?.maxOutputTokens,
  });

  return {
    contextWindow: limits.contextWindow,
    jsonOutput,
    maxOutputTokens: limits.maxOutputTokens,
    thinking,
    toolCalling,
    vision,
  };
}

/**
 * 过滤明显不可用于对话生成的模型（嵌入、语音、重排、绘图等）
 */
export function isChatCapableModelId(modelId: string): boolean {
  const id = modelId.toLowerCase();
  const excluded = [
    'embedding',
    'text-embed',
    'bge-',
    'rerank',
    'whisper',
    'tts-',
    'dall-e',
    'flux',
    'stable-diffusion',
    'moderation',
    'aqa',
    'imagen',
  ];
  return !excluded.some((token) => id.includes(token));
}

export function normalizeDiscoveredModel(
  raw: Partial<DiscoveredModel> & { id: string },
  meta?: {
    contextWindow?: number;
    description?: string;
    maxOutputTokens?: number;
    supportsTools?: boolean;
    supportsVision?: boolean;
  },
): DiscoveredModel {
  return {
    capabilities: raw.capabilities ?? inferModelCapabilities(raw.id, meta),
    description: raw.description,
    enabled: raw.enabled ?? true,
    id: raw.id,
    name: raw.name || raw.id,
    ownedBy: raw.ownedBy,
    parameterSize: raw.parameterSize,
  };
}
