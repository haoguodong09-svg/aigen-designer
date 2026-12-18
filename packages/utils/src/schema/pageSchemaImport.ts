import type { PageSchema } from '@aigen-designer/types';

import {
  convertKFormData,
  deepClone,
  migrateComponentProps,
} from '../common/data';

const LEGACY_CANVAS_MODE_MAP = {
  mobile: 'mobile',
  pad: 'tablet',
  pc: 'desktop',
} as const;

/**
 * 规范化外部导入/页面 Schema 编辑器保存的页面数据：
 * - 兼容旧版 k-form-design 数据
 * - 迁移旧版 canvas.mode 枚举
 * - 迁移历史 componentProps 字段到 props
 */
export function normalizeImportedPageSchema(input: unknown): PageSchema {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('页面 Schema 必须是对象');
  }

  // 克隆后再做迁移，避免迁移逻辑回写调用方传入的对象
  let schema = deepClone(input) as Record<string, any>;

  if (!Array.isArray(schema.schemas)) {
    schema = convertKFormData(schema) as unknown as Record<string, any>;
  }

  const legacyMode = schema.canvas?.mode;
  if (
    typeof legacyMode === 'string' &&
    legacyMode in LEGACY_CANVAS_MODE_MAP &&
    legacyMode !==
      LEGACY_CANVAS_MODE_MAP[legacyMode as keyof typeof LEGACY_CANVAS_MODE_MAP]
  ) {
    schema = {
      ...schema,
      canvas: {
        ...schema.canvas,
        mode: LEGACY_CANVAS_MODE_MAP[
          legacyMode as keyof typeof LEGACY_CANVAS_MODE_MAP
        ],
      },
    };
  }

  migrateComponentProps(schema as unknown as PageSchema);

  return schema as unknown as PageSchema;
}
