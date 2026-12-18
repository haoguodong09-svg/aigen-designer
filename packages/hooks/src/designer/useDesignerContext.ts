import type { Revoke } from '@aigen-designer/manager';
import type { DesignerProps, PageSchema } from '@aigen-designer/types';

import type { InjectionKey } from 'vue';

import { inject } from 'vue';

export interface ImportSchemaOptions {
  /** 历史记录操作名称 */
  historyLabel?: string;
  /** 是否跳过防抖立即写入历史记录（显式保存场景使用） */
  immediateHistory?: boolean;
}

export interface DesignerContext {
  clearHoverNode: () => void;
  handleDelete: () => void;
  handleDuplicate: () => void;
  handleImported: (data: PageSchema) => void;
  handleToggleDeviceMode: (mode: string) => void;
  importSchema: (schema: PageSchema, options?: ImportSchemaOptions) => void;
  pageSchema: PageSchema;
  preview: () => void;
  props: DesignerProps;
  reset: () => void;
  revoke: Revoke;
  save: () => void;
  setDisabledHover: (disabledHover: boolean) => void;
  setHoverNode: (schema: any) => void;
  setSelectedNode: (schema: any) => void;
  state: {
    disabledHover: boolean;
    hoverNode: any;
    matched: any[];
    selectedNode: any;
  };
}

export const DESIGNER_CONTEXT_KEY: InjectionKey<DesignerContext> =
  Symbol('designerContext');

export function useDesignerContext() {
  const designerContext = inject<DesignerContext>(DESIGNER_CONTEXT_KEY);

  if (!designerContext) {
    throw new Error(
      'useDesignerContext must be used within a Designer component',
    );
  }
  return designerContext;
}
