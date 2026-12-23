import type { PageSchema } from './aigen-designer';

export interface TableColumn {
  columnName: string;
  columnRemark: string;
}
export interface TableMeta {
  primaryKey: string;
  tableColumn: TableColumn[];
  tableName: string;
  tableRemark: string;
  tableType: string;
}
export interface DraftRecord {
  baseSchemaHash: string;
  previewSessionId?: string;
  /** 标记用户已显式恢复但尚未手动保存的检查点：下次刷新静默续接而非重复弹横幅，直至手动保存或丢弃 */
  restored?: boolean;
  schema: PageSchema;
  updatedAt: number;
  version: 1;
}

export interface DraftStorageAdapter {
  clear(key: string): void;
  load(key: string): DraftRecord | null;
  save(key: string, record: DraftRecord): boolean;
}

export interface DesignerProps {
  /** 是否在存在未保存草稿变更时触发 beforeunload 提示（启用 draftKey 时默认为 true） */
  beforeUnloadGuard?: boolean;
  canvasMode?: 'desktop' | 'mobile' | 'tablet';
  canvasPadding?: number | string;
  defaultSchema?: PageSchema;
  disabledZoom?: boolean;
  /** 本地草稿持久化作用域键；传入后启用自动保存与恢复（默认不启用） */
  draftKey?: string;
  /** 草稿恢复模式：prompt（非阻塞恢复横幅，默认）或 silent（自动静默恢复） */
  draftMode?: 'prompt' | 'silent';
  /** 自定义草稿存储适配器；默认使用带 TTL 与配额淘汰的 localStorage 适配器 */
  draftStorage?: DraftStorageAdapter;
  draggable?: boolean;
  formMode?: boolean;
  hiddenHeader?: boolean;
  hidePreviewConfirm?: boolean;
  lockDefaultSchemaEdit?: boolean;
  /** 独立预览页路由地址；配置后点击预览将在新标签页打开，不传则降级为同页全视口预览 */
  previewUrl?: string;
  showHiddenItems?: boolean;
  sourceCodeReadOnly?: boolean;
  tableJson?: TableMeta[];
  title?: string;
}
