import type {
  ComponentSchema,
  JSExpressionBinding,
  TableMeta,
} from '@aigen-designer/types';

import type { ComputedRef, InjectionKey } from 'vue';

export interface VariableBindModalOptions {
  fieldLabel?: string;
  fieldName?: string;
  modelValue?: unknown;
  onConfirm: (binding: JSExpressionBinding) => void;
  onRemove: () => void;
}

export interface AttributePanelContext {
  componentAttributes: ComputedRef<ComponentSchema[]>;
  openVariableBindModal: (options: VariableBindModalOptions) => void;
  tableMeta: ComputedRef<TableMeta | undefined>;
  targetNode: ComputedRef<ComponentSchema | null | undefined>;
}

export const ATTR_PANEL_CONTEXT_KEY: InjectionKey<AttributePanelContext> =
  Symbol('aigen-attr-panel-context');
