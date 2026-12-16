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
export interface DesignerProps {
  canvasMode?: 'desktop' | 'mobile' | 'tablet';
  canvasPadding?: number | string;
  defaultSchema?: PageSchema;
  disabledZoom?: boolean;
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
