import type { ComponentSchema } from '@aigen-designer/types';

import type {
  InternalAdapterRenderContext,
  InternalComponentAdapter,
} from './builtin';

import {
  isFormulaExpressionModel,
  isJSExpressionBinding,
} from '@aigen-designer/utils';

import {
  compileBoundExpression,
  compileDeepValueToExpression,
} from '../compilers/expressionCompiler';
import { normalizeValidatorFunction } from '../compilers/varsAndMethodsCompiler';
import {
  buildMemberAccess,
  escapeAttr,
  escapeExprAttr,
  escapeTemplateText,
  isValidJsIdentifier,
  toCamelCase,
  toJsLiteral,
  toSingleQuotedJsString,
} from '../core/naming';
import { createVirtualFile } from '../core/virtualFs';
import { buildColorPickerComponent } from './components/colorPickerTemplate';
import { buildUploadFieldComponent } from './components/uploadFieldTemplate';
import {
  buildTag,
  compileInitialTabValue,
  getActiveNamedSlots,
  hasNestedExpr,
  isNonEmptyPrimitive,
  renderTextContent,
  resolveTabPaneKey,
  sanitizeLinkItems,
  serializePropsObject,
  serializeTemplateProp,
} from './helpers';

function indent(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line ? `${pad}${line}` : line))
    .join('\n');
}

function renderNamedSlots(
  node: ComponentSchema,
  ctx: InternalAdapterRenderContext,
  excludeNames: Set<string> = new Set(),
): string[] {
  const blocks: string[] = [];
  for (const [slotName, children] of getActiveNamedSlots(node, excludeNames)) {
    const content = ctx.renderChildren(children);
    if (!content) continue;
    blocks.push(`<template #${slotName}>\n${indent(content, 2)}\n</template>`);
  }
  return blocks;
}

function resolveAntdOptionsExpr(
  node: ComponentSchema,
  ctx: InternalAdapterRenderContext,
  derivedOptionsVar: string,
  hintSuffix: string,
): string {
  const rawOptions = node.props?.options;
  if (rawOptions === undefined) {
    return `${derivedOptionsVar} ?? []`;
  }
  let staticExpr: string;
  if (
    isJSExpressionBinding(rawOptions) ||
    isFormulaExpressionModel(rawOptions)
  ) {
    staticExpr = compileBoundExpression(rawOptions, ctx.sfcCtx, {
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
  } else if (hasNestedExpr(rawOptions)) {
    staticExpr = compileDeepValueToExpression(rawOptions, ctx.sfcCtx, {
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
  } else {
    staticExpr = ctx.sfcCtx.hoistValue(
      `${toCamelCase(node.field || node.id || hintSuffix)}Options`,
      rawOptions,
      'Array<Record<string, any>>',
    );
  }
  const fallback = /^[a-z_$][\w$.]*$/i.test(staticExpr)
    ? staticExpr
    : `(${staticExpr})`;
  return `${derivedOptionsVar} ?? ${fallback}`;
}

function hoistComputedItemsExpr(
  compiledExpr: string,
  ctx: InternalAdapterRenderContext,
  hoistHint: string,
): string {
  if (ctx.inTableCell) {
    return escapeExprAttr(compiledExpr);
  }
  const isTs = ctx.sfcCtx.lang === 'ts';
  const computedVar = ctx.sfcCtx.nameAllocator.allocate(hoistHint, 'itemsData');
  ctx.sfcCtx.addImport('vue', 'computed');
  const tsType = isTs ? '<Array<Record<string, any>>>' : '';
  ctx.sfcCtx.addState(
    `items:${computedVar}`,
    `const ${computedVar} = computed${tsType}(() => (${compiledExpr}));`,
  );
  return computedVar;
}

function resolveAntdItemsExpr(
  items: unknown,
  ctx: InternalAdapterRenderContext,
  hoistHint: string,
  typeAnnotation: string,
): string {
  if (items === undefined || items === null) return '[]';
  if (isJSExpressionBinding(items) || isFormulaExpressionModel(items)) {
    const compiledExpr = compileBoundExpression(items, ctx.sfcCtx, {
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    return hoistComputedItemsExpr(compiledExpr, ctx, hoistHint);
  }
  const hasExpr = (v: unknown): boolean => {
    if (isJSExpressionBinding(v) || isFormulaExpressionModel(v)) return true;
    if (Array.isArray(v)) return v.some(hasExpr);
    if (v && typeof v === 'object') {
      return Object.values(v as Record<string, unknown>).some(hasExpr);
    }
    return false;
  };
  if (hasExpr(items)) {
    const compiledExpr = compileDeepValueToExpression(items, ctx.sfcCtx, {
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    return hoistComputedItemsExpr(compiledExpr, ctx, hoistHint);
  }
  return ctx.sfcCtx.hoistValue(hoistHint, items, typeAnnotation);
}

function renderAntdUpload(
  node: ComponentSchema,
  ctx: InternalAdapterRenderContext,
  uploadMode: 'file' | 'image',
): string {
  const p = node.props ?? {};
  const excludeKeys =
    ctx.sfcCtx.mode === 'project'
      ? new Set(['action', 'limit', 'maxCount'])
      : new Set(['action', 'fileList', 'limit', 'listType', 'maxCount']);
  const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
    exclude: excludeKeys,
    formDataVar: ctx.formDataVar,
    inTableCell: ctx.inTableCell,
  });
  const maxCount = p.maxCount ?? p.limit;
  if (maxCount !== undefined) {
    extraAttrs.push(
      serializeTemplateProp('maxCount', maxCount, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
      }),
    );
  }
  if (p.action) {
    extraAttrs.push(
      serializeTemplateProp('action', p.action, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
      }),
    );
  }

  // UploadField 统一采用 v-model (modelValue)
  const modelBinding = ctx.vModelBinding
    ? ctx.vModelBinding
        .replace(/^v-model:value=/, 'v-model=')
        .replace(/^:value=/, ':model-value=')
    : '';

  if (ctx.sfcCtx.mode === 'project') {
    const file = createVirtualFile(
      'src/components/UploadField.vue',
      buildUploadFieldComponent('antd', ctx.sfcCtx.lang),
      { category: 'component' },
    );
    ctx.sfcCtx.addLocalComponent('UploadField', file);
    return buildTag(
      'UploadField',
      [
        ctx.refAttr ?? '',
        modelBinding,
        `mode="${uploadMode}"`,
        ...ctx.directiveAttrs,
        ...ctx.styleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      '',
      true,
    );
  }

  // 单页 SFC 模式：内联 fileList 同步逻辑并输出诊断 warning
  ctx.sfcCtx.addDiagnostic({
    code: 'UPLOAD_SFC_INLINE',
    level: 'warning',
    message: `单页 SFC 模式下组件 "${node.type}"（${node.id}）已内联 fileList 与逗号 URL 同步逻辑；如需更整洁的可复用封装，建议切换为「完整 Vite 工程」模式。`,
    nodeId: node.id,
    nodeType: node.type,
  });

  const isTs = ctx.sfcCtx.lang === 'ts';
  ctx.sfcCtx.addImport('vue', 'ref');
  ctx.sfcCtx.addImport('vue', 'watch');

  if (!ctx.sfcCtx.usesUploadHelpers) {
    ctx.sfcCtx.usesUploadHelpers = true;
    ctx.sfcCtx.addStatement(
      'helpers:upload',
      isTs
        ? `function _parseUploadUrls(raw: unknown): Array<{ uid: string; name: string; url: string; status: 'done' }> {\n  return String(raw || '')\n    .split(',')\n    .map((u) => u.trim())\n    .filter(Boolean)\n    .map((url, idx) => ({ uid: \`file-\${idx}-\${url}\`, name: url.split('/').pop() || url, url, status: 'done' as const }));\n}\nfunction _serializeUploadFiles(list: Array<{ status?: string; url?: string; response?: any }>): string {\n  return (list || [])\n    .filter((item) => item.status === 'done')\n    .map((item) => item.url || item.response?.data?.url || item.response?.url)\n    .filter(Boolean)\n    .join(',');\n}`
        : `function _parseUploadUrls(raw) {\n  return String(raw || '')\n    .split(',')\n    .map((u) => u.trim())\n    .filter(Boolean)\n    .map((url, idx) => ({ uid: \`file-\${idx}-\${url}\`, name: url.split('/').pop() || url, url, status: 'done' }));\n}\nfunction _serializeUploadFiles(list) {\n  return (list || [])\n    .filter((item) => item.status === 'done')\n    .map((item) => item.url || item.response?.data?.url || item.response?.url)\n    .filter(Boolean)\n    .join(',');\n}`,
      'helpers',
    );
  }

  const listVar = ctx.sfcCtx.nameAllocator.allocate(
    `${toCamelCase(node.field || node.id || 'upload')}FileList`,
    'uploadFileList',
  );
  const changeFn = ctx.sfcCtx.nameAllocator.allocate(
    `on${toCamelCase(node.field || node.id || 'upload').replace(/^./, (c) => c.toUpperCase())}Change`,
    'handleUploadChange',
  );
  const fieldExpr = node.field
    ? buildMemberAccess(ctx.formDataVar, node.field)
    : undefined;

  ctx.sfcCtx.addState(
    `upload:${listVar}`,
    `const ${listVar} = ref${isTs ? '<any[]>' : ''}(${fieldExpr ? `_parseUploadUrls(${fieldExpr})` : '[]'});`,
  );
  if (fieldExpr) {
    ctx.sfcCtx.addStatement(
      `uploadWatch:${listVar}`,
      `watch(\n  () => ${fieldExpr},\n  (next) => {\n    if (next !== _serializeUploadFiles(${listVar}.value)) {\n      ${listVar}.value = _parseUploadUrls(next);\n    }\n  },\n);`,
      'watchers',
    );
  }
  const userChangeAttr = ctx.events.find((e) => e.startsWith('@change='));
  const filteredEvents = ctx.events.filter((e) => !e.startsWith('@change='));
  let forwardChangeCall = '';
  if (userChangeAttr) {
    const rawExpr = userChangeAttr
      .slice(9, -1)
      .replaceAll('&quot;', '"')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&');
    forwardChangeCall = /^[A-Z_$][\w$]*$/i.test(rawExpr)
      ? `\n  ${rawExpr}(info);`
      : `\n  (${rawExpr})(info);`;
  }

  ctx.sfcCtx.addStatement(
    `uploadSync:${changeFn}`,
    `function ${changeFn}(info${isTs ? ': { fileList?: any[] }' : ''}) {\n  const list = (info?.fileList || []).map((item${isTs ? ': any' : ''}) => {\n    const url = item.url || item.response?.data?.url || item.response?.url;\n    return url ? { ...item, url } : item;\n  });\n  ${listVar}.value = list;${fieldExpr ? `\n  ${fieldExpr} = _serializeUploadFiles(list);` : ''}${forwardChangeCall}\n}`,
    'handlers',
  );

  const listType = uploadMode === 'image' ? 'list-type="picture-card"' : '';
  const inner =
    uploadMode === 'image'
      ? '<div>+ 上传图片</div>'
      : '<a-button>上传文件</a-button>';

  return buildTag(
    'a-upload',
    [
      ctx.refAttr ?? '',
      `v-model:file-list="${listVar}"`,
      listType,
      `@change="${changeFn}"`,
      ...ctx.directiveAttrs,
      ...ctx.styleAttrs,
      ...extraAttrs,
      ...filteredEvents,
    ],
    inner,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isJSFunctionBinding(
  value: unknown,
): value is { type: 'JSFunction'; value: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).type === 'JSFunction' &&
    typeof (value as Record<string, unknown>).value === 'string'
  );
}

function isZeroArgDeclaredMethod(
  methodName: string,
  sfcCtx: InternalAdapterRenderContext['sfcCtx'],
): boolean {
  const entry: unknown = sfcCtx.ir.schema.methods?.[methodName];
  const raw = isJSFunctionBinding(entry)
    ? entry.value
    : typeof entry === 'string'
      ? entry
      : undefined;
  if (!raw) return false;
  const trimmed = raw.trim();
  return (
    /^(?:async\s+)?function(?:\s+[\w$]+)?\s*\(\s*\)/.test(trimmed) ||
    /^(?:async\s+)?\(\s*\)\s*=>/.test(trimmed) ||
    /^(?:async\s+)?[\w$]+\s*\(\s*\)\s*\{/.test(trimmed)
  );
}

function compileTableSorterExpr(
  rawSorter: unknown,
  sfcCtx: InternalAdapterRenderContext['sfcCtx'],
  nodeId?: string,
  colKey?: string,
): null | string {
  if (!rawSorter) return null;
  if (isJSFunctionBinding(rawSorter)) {
    const fn = normalizeValidatorFunction(rawSorter.value);
    if (!fn) {
      sfcCtx.addDiagnostic({
        code: 'INVALID_TABLE_SORTER',
        level: 'warning',
        message: `表格列 "${colKey || 'unknown'}" 的 sorter JSFunction 语法非法，已忽略`,
        nodeId,
      });
      return null;
    }
    return fn;
  }
  if (isRecord(rawSorter) && 'compare' in rawSorter && rawSorter.compare) {
    const compare = rawSorter.compare;
    if (isJSFunctionBinding(compare)) {
      const fn = normalizeValidatorFunction(compare.value);
      if (!fn) {
        sfcCtx.addDiagnostic({
          code: 'INVALID_TABLE_SORTER',
          level: 'warning',
          message: `表格列 "${colKey || 'unknown'}" 的 sorter.compare JSFunction 语法非法，已忽略`,
          nodeId,
        });
        return null;
      }
      const restParts = Object.entries(rawSorter)
        .filter(([k, v]) => k !== 'compare' && v !== undefined)
        .map(([k, v]) => {
          const keyCode = /^[A-Z_$][\w$]*$/i.test(k) ? k : JSON.stringify(k);
          return `${keyCode}: ${toJsLiteral(v, 0)}`;
        });
      return `{ compare: ${fn}${restParts.length > 0 ? `, ${restParts.join(', ')}` : ''} }`;
    }
  }
  return toJsLiteral(rawSorter, 0);
}

function serializeAntdColumnsLiteral(
  cols: Array<Record<string, unknown>>,
  sfcCtx: InternalAdapterRenderContext['sfcCtx'],
  nodeId?: string,
): { hasDynamicSorterFn: boolean; hasSorter: boolean; literal: string } {
  let hasDynamicSorterFn = false;
  let hasSorter = false;
  const serializedCols = cols.map((col) => {
    const lines: string[] = [];
    for (const [k, v] of Object.entries(col)) {
      if (v === undefined) continue;
      if (k === 'sorter') {
        const sorterCode = compileTableSorterExpr(
          v,
          sfcCtx,
          nodeId,
          String(col.key ?? col.dataIndex ?? ''),
        );
        if (!sorterCode) continue;
        hasSorter = true;
        if (
          isJSFunctionBinding(v) ||
          (isRecord(v) && isJSFunctionBinding(v.compare))
        ) {
          hasDynamicSorterFn = true;
        }
        lines.push(`    sorter: ${sorterCode}`);
        continue;
      }
      const keyCode = /^[A-Z_$][\w$]*$/i.test(k) ? k : JSON.stringify(k);
      lines.push(`    ${keyCode}: ${toJsLiteral(v, 4)}`);
    }
    return `  {\n${lines.join(',\n')},\n  }`;
  });
  return {
    hasDynamicSorterFn,
    hasSorter,
    literal:
      serializedCols.length === 0
        ? '[]'
        : `[\n${serializedCols.join(',\n')},\n]`,
  };
}

function renderAntdTable(
  node: ComponentSchema,
  ctx: InternalAdapterRenderContext,
  isTree: boolean,
): string {
  const p = node.props ?? {};
  const rawColumns: Array<Record<string, unknown>> = Array.isArray(p.columns)
    ? p.columns.filter(isRecord)
    : [];
  const normalizedCols = rawColumns.map((col, idx) => ({
    align: col.align,
    dataIndex: col.dataIndex,
    ellipsis: col.ellipsis,
    fixed: col.fixed || undefined,
    key: col.key || col.dataIndex || `col_${idx}`,
    sorter: col.sorter || undefined,
    title: col.title,
    width: col.width,
  }));

  const {
    hasDynamicSorterFn,
    hasSorter,
    literal: colsLiteral,
  } = serializeAntdColumnsLiteral(normalizedCols, ctx.sfcCtx, node.id);
  const tableHint = toCamelCase(node.field || node.id || 'table');
  const sortStateVar = hasSorter
    ? ctx.sfcCtx.ensureTableSortStateVar(node)
    : undefined;
  let colsVar: string;
  if (sortStateVar) {
    const rawColsVar = hasDynamicSorterFn
      ? ctx.sfcCtx.hoistRawExpression(
          `${tableHint}RawColumns`,
          colsLiteral,
          'Array<Record<string, any>>',
        )
      : ctx.sfcCtx.hoistValue(
          `${tableHint}RawColumns`,
          normalizedCols,
          'Array<Record<string, any>>',
        );
    colsVar = ctx.sfcCtx.nameAllocator.allocate(
      `${tableHint}Columns`,
      'tableColumns',
    );
    ctx.sfcCtx.addImport('vue', 'computed');
    const isTs = ctx.sfcCtx.lang === 'ts';
    ctx.sfcCtx.addStatement(
      `tableColumns:${colsVar}`,
      `const ${colsVar} = computed${isTs ? '<any[]>' : ''}(() =>\n  ${rawColsVar}.map((col${isTs ? ': Record<string, any>' : ''}) => {\n    if (!col.sorter) return col;\n    return {\n      ...col,\n      sortOrder: ${sortStateVar}.value[String(col.key ?? col.dataIndex ?? '')] ?? null,\n    };\n  }),\n);`,
      'computed',
    );
  } else {
    colsVar = ctx.sfcCtx.hoistValue(`${tableHint}Columns`, normalizedCols);
  }

  const dataAttr =
    p.dataSource === undefined
      ? ':data-source="[]"'
      : serializeTemplateProp('dataSource', p.dataSource, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          hoistHint: `${toCamelCase(node.field || node.id || 'table')}Data`,
          hoistThreshold: 1,
        });
  const dataExpr = dataAttr.startsWith(':data-source="')
    ? dataAttr
        .slice(':data-source="'.length, -1)
        .replaceAll('&quot;', '"')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&')
    : undefined;

  const rowKey = p.rowKey || 'id';
  const childrenKey =
    isTree || p.childrenColumnName
      ? String(p.childrenColumnName || 'children')
      : undefined;
  const attrs: string[] = [
    ctx.refAttr ?? '',
    `:columns="${colsVar}"`,
    dataAttr,
    `row-key="${escapeAttr(String(rowKey))}"`,
    ...ctx.directiveAttrs,
    ...ctx.styleAttrs,
  ];

  if (p.bordered) attrs.push('bordered');
  if (p.size) attrs.push(`size="${escapeAttr(String(p.size))}"`);
  if (p.showHeader === false) attrs.push(':show-header="false"');
  if (p.expandFixed) {
    attrs.push(
      serializeTemplateProp('expandFixed', p.expandFixed, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
      }),
    );
  }
  if (p.expandColumnWidth !== undefined) {
    attrs.push(
      serializeTemplateProp(
        'expandColumnWidth',
        p.expandColumnWidth,
        ctx.sfcCtx,
        { formDataVar: ctx.formDataVar },
      ),
    );
  }
  if (
    !Array.isArray(node.slots?.emptyText) ||
    node.slots.emptyText.length === 0
  ) {
    if (
      p.emptyText !== undefined &&
      p.emptyText !== null &&
      p.emptyText !== ''
    ) {
      const mergedLocale = isRecord(p.locale)
        ? { ...p.locale, emptyText: p.emptyText }
        : { emptyText: p.emptyText };
      attrs.push(
        serializeTemplateProp('locale', mergedLocale, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          hoistHint: `${toCamelCase(node.field || node.id || 'table')}Locale`,
        }),
      );
    } else if (p.locale !== undefined) {
      attrs.push(
        serializeTemplateProp('locale', p.locale, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          hoistHint: `${toCamelCase(node.field || node.id || 'table')}Locale`,
        }),
      );
    }
  }
  if (p.pagination === false) {
    attrs.push(':pagination="false"');
  } else if (p.paginationConfig) {
    attrs.push(
      serializeTemplateProp('pagination', p.paginationConfig, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        hoistHint: `${toCamelCase(node.field || node.id || 'table')}Pagination`,
      }),
    );
  }
  const userSelectionAttr = ctx.events.find((e) =>
    e.startsWith('@selection-change='),
  );
  let remainingEvents = ctx.events;

  if (p.rowSelectionEnabled || p.rowSelection) {
    const rawSelCfg =
      typeof p.rowSelection === 'object' && p.rowSelection !== null
        ? { ...p.rowSelectionConfig, ...p.rowSelection }
        : (p.rowSelectionConfig ?? { type: 'checkbox' });
    const {
      onChange: _ignoreOnChange,
      selectedRowKeys: rawSelectedKeys,
      ...restSelCfg
    } = rawSelCfg as Record<string, unknown>;
    if (!restSelCfg.type) restSelCfg.type = 'checkbox';

    const initialKeys = Array.isArray(rawSelectedKeys)
      ? (rawSelectedKeys as Array<number | string>)
      : undefined;
    const selectedKeysVar = ctx.sfcCtx.ensureTableSelectedKeysVar(
      node,
      initialKeys,
    );
    const selectedRowsVar = ctx.sfcCtx.needsSelectedRowsTracking
      ? ctx.sfcCtx.ensureTableSelectedRowsVar(node)
      : undefined;
    if (
      isJSExpressionBinding(rawSelectedKeys) ||
      isFormulaExpressionModel(rawSelectedKeys)
    ) {
      ctx.sfcCtx.addImport('vue', 'watch');
      const boundKeysExpr = compileBoundExpression(
        rawSelectedKeys,
        ctx.sfcCtx,
        {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
          inTemplate: false,
        },
      );
      let syncRowsLine = '';
      if (selectedRowsVar) {
        syncRowsLine = `\n      ${selectedRowsVar}.value = [];`;
        if (dataExpr) {
          const helperName = ctx.sfcCtx.ensureCollectRowsByKeysHelper();
          const childrenArg = childrenKey
            ? `, ${JSON.stringify(childrenKey)}`
            : '';
          syncRowsLine = `\n      ${selectedRowsVar}.value = ${helperName}(${dataExpr}, ${selectedKeysVar}.value, ${JSON.stringify(String(rowKey))}${childrenArg});`;
        }
      }
      ctx.sfcCtx.addStatement(
        `tableSelectedKeysWatch:${selectedKeysVar}`,
        `watch(\n  () => ${boundKeysExpr},\n  (next) => {\n    if (Array.isArray(next)) {\n      ${selectedKeysVar}.value = [...next];${syncRowsLine}\n    }\n  },\n  { immediate: true },\n);`,
        'watchers',
      );
    }
    ctx.sfcCtx.addImport('vue', 'computed');

    const isTs = ctx.sfcCtx.lang === 'ts';
    const rowSelVar = ctx.sfcCtx.nameAllocator.allocate(
      `${toCamelCase(node.field || node.id || 'table')}RowSelection`,
      'tableRowSelection',
    );
    const restEntriesCode = Object.entries(restSelCfg)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => {
        const keyCode = isValidJsIdentifier(k) ? k : JSON.stringify(k);
        const valCode = compileDeepValueToExpression(v, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
          inTemplate: false,
        });
        return `  ${keyCode}: ${valCode},`;
      })
      .join('\n');

    let forwardCall = '';
    let clearForwardCall: string | undefined;
    if (userSelectionAttr) {
      remainingEvents = ctx.events.filter(
        (e) => !e.startsWith('@selection-change='),
      );
      const rawExpr = userSelectionAttr
        .slice('@selection-change="'.length, -1)
        .replaceAll('&quot;', '"')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&');
      if (/^[A-Z_$][\w$]*$/i.test(rawExpr)) {
        forwardCall = `\n    ${rawExpr}(keys, rows);`;
        clearForwardCall = `${rawExpr}([], []);`;
      } else {
        forwardCall = `\n    (${rawExpr})(keys, rows);`;
        clearForwardCall = `(${rawExpr})([], []);`;
      }
    }

    if (node.id) {
      ctx.sfcCtx.setTableSelectionMeta(node.id, {
        clearForwardCall,
        dataExpr,
        rowKey: String(rowKey),
        childrenKey,
      });
    }

    ctx.sfcCtx.addStatement(
      `tableRowSelection:${rowSelVar}`,
      `const ${rowSelVar} = computed${isTs ? '<any>' : ''}(() => ({\n${restEntriesCode ? `${restEntriesCode}\n` : ''}  selectedRowKeys: ${selectedKeysVar}.value,\n  onChange: (keys${isTs ? ': Array<string | number>' : ''}, rows${isTs ? ': any[]' : ''}) => {\n    ${selectedKeysVar}.value = keys;${selectedRowsVar ? `\n    ${selectedRowsVar}.value = rows;` : ''}${forwardCall}\n  },\n}));`,
      'computed',
    );
    attrs.push(`:row-selection="${rowSelVar}"`);
  }
  if (isTree || p.childrenColumnName) {
    attrs.push(
      `children-column-name="${escapeAttr(String(p.childrenColumnName || 'children'))}"`,
    );
    if (p.defaultExpandAllRows) attrs.push('default-expand-all-rows');
    if (p.indentSize !== undefined) {
      attrs.push(`:indent-size="${Number(p.indentSize)}"`);
    }
  }
  if (sortStateVar) {
    const isTs = ctx.sfcCtx.lang === 'ts';
    const userChangeAttr = remainingEvents.find((e) =>
      e.startsWith('@change='),
    );
    if (userChangeAttr) {
      remainingEvents = remainingEvents.filter(
        (e) => !e.startsWith('@change='),
      );
    }
    let forwardChangeCall = '';
    if (userChangeAttr) {
      const rawExpr = userChangeAttr
        .slice('@change="'.length, -1)
        .replaceAll('&quot;', '"')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&');
      forwardChangeCall = /^[A-Z_$][\w$]*$/i.test(rawExpr)
        ? `\n  ${rawExpr}(pagination, filters, sorter, extra);`
        : `\n  (${rawExpr})(pagination, filters, sorter, extra);`;
    }
    const changeFn = ctx.sfcCtx.nameAllocator.allocate(
      `on${tableHint.replace(/^./, (c) => c.toUpperCase())}Change`,
      'handleTableChange',
    );
    const paramSig = isTs
      ? 'pagination: any, filters: any, sorter: any, extra: any'
      : 'pagination, filters, sorter, extra';
    const nextSortDecl = isTs
      ? "const nextSort: Record<string, 'ascend' | 'descend' | null> = {};"
      : 'const nextSort = {};';
    ctx.sfcCtx.addStatement(
      `tableChange:${changeFn}`,
      `function ${changeFn}(${paramSig}) {\n  if (extra?.action === 'sort') {\n    ${nextSortDecl}\n    const list = Array.isArray(sorter) ? sorter : sorter ? [sorter] : [];\n    for (const item of list) {\n      if (!item || typeof item !== 'object') continue;\n      const colKey = String(item.columnKey ?? item.column?.key ?? item.field ?? item.column?.dataIndex ?? '');\n      if (!colKey) continue;\n      if (item.order === 'ascend' || item.order === 'descend') {\n        nextSort[colKey] = item.order;\n      }\n    }\n    ${sortStateVar}.value = nextSort;\n  }${forwardChangeCall}\n}`,
      'handlers',
    );
    attrs.push(`@change="${changeFn}"`);
  }
  attrs.push(...remainingEvents);

  // 收集自定义单元格插槽 -> 聚合至 `#bodyCell="{ text, record, row = record, index: rowIndex, column }"`
  const customColCases: string[] = [];
  rawColumns.forEach((col, idx) => {
    const colKey = String(col.key || col.dataIndex || `col_${idx}`);
    const slotName = col.slotName
      ? String(col.slotName)
      : col.customSlot
        ? `cell_${colKey}`
        : '';
    const slotChildren = slotName ? node.slots?.[slotName] : undefined;
    if (
      (col.customSlot || col.slotName) &&
      Array.isArray(slotChildren) &&
      slotChildren.length > 0
    ) {
      const innerCell = ctx.renderChildren(slotChildren, { inTableCell: true });
      const condDir = customColCases.length === 0 ? 'v-if' : 'v-else-if';
      customColCases.push(
        `<template ${condDir}="column.key === ${toSingleQuotedJsString(colKey)}">\n${indent(innerCell, 2)}\n</template>`,
      );
    }
  });

  const slotBlocks: string[] = [];
  for (const slotName of ['title', 'footer', 'emptyText', 'summary'] as const) {
    const slotChildren = node.slots?.[slotName];
    if (Array.isArray(slotChildren) && slotChildren.length > 0) {
      const innerSlot = ctx.renderChildren(slotChildren);
      if (innerSlot) {
        slotBlocks.push(
          `<template #${slotName}>\n${indent(innerSlot, 2)}\n</template>`,
        );
      }
    }
  }

  const expandedChildren = node.slots?.expandedRowRender;
  if (Array.isArray(expandedChildren) && expandedChildren.length > 0) {
    const innerExpanded = ctx.renderChildren(expandedChildren, {
      inTableCell: true,
    });
    if (innerExpanded) {
      slotBlocks.push(
        `<template #expandedRowRender="{ record, row = record, index: rowIndex }">\n${indent(innerExpanded, 2)}\n</template>`,
      );
    }
  }

  if (customColCases.length > 0) {
    slotBlocks.push(
      `<template #bodyCell="{ text, record, row = record, index: rowIndex, column }">\n${indent(customColCases.join('\n'), 2)}\n</template>`,
    );
  }

  const innerContent = slotBlocks.join('\n');
  return buildTag('a-table', attrs, innerContent, !innerContent);
}

/**
 * Ant Design Vue 全量 43 个组件适配器（与 packages/ui/antd/src/index.ts 一一对应）
 */
export function createAntdAdapters(
  getDerivedOptionsVar: (node: ComponentSchema) => string | undefined,
): Record<string, InternalComponentAdapter> {
  const renderDatePicker: InternalComponentAdapter = (node, ctx) => {
    const p = node.props ?? {};
    const normalizedType = String(p.type || 'date').toLowerCase();
    const isRange = normalizedType.includes('range');
    const baseType = normalizedType.replace(/range$/, '');
    const picker = baseType === 'datetime' ? 'date' : baseType || 'date';
    const showTime =
      p.showTime === undefined ? normalizedType.includes('time') : p.showTime;

    const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
      exclude: new Set(['showTime', 'type']),
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    if (picker !== 'date') {
      extraAttrs.push(`picker="${escapeAttr(picker)}"`);
    }
    if (showTime) {
      extraAttrs.push('show-time');
    }

    const valueBinding = ctx.vModelBinding
      ? ctx.vModelBinding
          .replace(/^v-model=/, 'v-model:value=')
          .replace(/^:model-value=/, ':value=')
      : '';

    return buildTag(
      isRange ? 'a-range-picker' : 'a-date-picker',
      [
        ctx.refAttr ?? '',
        valueBinding,
        ...ctx.directiveAttrs,
        ...ctx.styleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      '',
      true,
    );
  };

  const renderInputNumber: InternalComponentAdapter = (node, ctx) => {
    const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    return buildTag(
      'a-input-number',
      [
        ctx.refAttr ?? '',
        ctx.vModelBinding ?? '',
        ...ctx.directiveAttrs,
        ...ctx.styleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      '',
      true,
    );
  };

  const renderTimePicker: InternalComponentAdapter = (node, ctx) => {
    const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    return buildTag(
      'a-time-picker',
      [
        ctx.refAttr ?? '',
        ctx.vModelBinding ?? '',
        ...ctx.directiveAttrs,
        ...ctx.styleAttrs,
        ...extraAttrs,
        ...ctx.events,
      ],
      '',
      true,
    );
  };

  return {
    alert: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-alert',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    badge: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-badge',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        ctx.renderChildren(node.children),
      );
    },

    breadcrumb: (node, ctx) => {
      const p = node.props ?? {};
      const itemsExpr = resolveAntdItemsExpr(
        sanitizeLinkItems(p.items, ctx.sfcCtx, node.id),
        ctx,
        'breadcrumbItems',
        'Array<{ title?: string; href?: string }>',
      );
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['items']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-breadcrumb',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        `<a-breadcrumb-item v-for="(item, idx) in ${itemsExpr}" :key="idx">\n  <a v-if="item.href" :href="item.href">{{ item.title }}</a>\n  <span v-else>{{ item.title }}</span>\n</a-breadcrumb-item>`,
      );
    },

    button: (node, ctx) => {
      const p = node.props ?? {};
      const text = renderTextContent(p.text ?? node.label, ctx.sfcCtx, {
        fallback: '按钮',
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const exclude = new Set(['text']);
      if (p.type === 'default') exclude.add('type');
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude,
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const inner = node.children?.length
        ? ctx.renderChildren(node.children)
        : text;
      return buildTag(
        'a-button',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        inner,
      );
    },

    card: (node, ctx) => {
      const p = node.props ?? {};
      const shouldFallbackTitle =
        (p.title === undefined || p.title === null) &&
        (isJSExpressionBinding(node.label) ||
          isFormulaExpressionModel(node.label) ||
          isNonEmptyPrimitive(node.label));
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: shouldFallbackTitle ? new Set(['title']) : undefined,
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      if (shouldFallbackTitle) {
        extraAttrs.unshift(
          serializeTemplateProp('title', node.label, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
          }),
        );
      }
      const slotBlocks = renderNamedSlots(node, ctx);
      const childrenCode = ctx.renderChildren(node.children);
      const inner = [...slotBlocks, childrenCode].filter(Boolean).join('\n');
      return buildTag(
        'a-card',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        inner,
      );
    },

    cascader: (node, ctx) => {
      const derivedOpts = getDerivedOptionsVar(node);
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        exclude: derivedOpts ? new Set(['options']) : undefined,
        formDataVar: ctx.formDataVar,
        hoistPrefix: toCamelCase(node.field || node.id || 'cascader'),
        inTableCell: ctx.inTableCell,
      });
      if (derivedOpts) {
        const optExpr = resolveAntdOptionsExpr(
          node,
          ctx,
          derivedOpts,
          'cascader',
        );
        extraAttrs.push(`:options="${escapeExprAttr(optExpr)}"`);
      }
      return buildTag(
        'a-cascader',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    checkbox: (node, ctx) => {
      const p = node.props ?? {};
      const derivedOpts = getDerivedOptionsVar(node);
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['options', 'radioButton']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      if (derivedOpts) {
        const optExpr = resolveAntdOptionsExpr(
          node,
          ctx,
          derivedOpts,
          'checkbox',
        );
        extraAttrs.push(`:options="${escapeExprAttr(optExpr)}"`);
      } else if (p.options !== undefined) {
        extraAttrs.push(
          serializeTemplateProp('options', p.options, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            hoistHint: `${toCamelCase(node.field || node.id || 'checkbox')}Options`,
            inTableCell: ctx.inTableCell,
          }),
        );
      }
      return buildTag(
        'a-checkbox-group',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    col: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-col',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        ctx.renderChildren(node.children),
      );
    },

    collapse: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-collapse',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        ctx.renderChildren(node.children),
      );
    },

    'collapse-item': (node, ctx) => {
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['header', 'key', 'name', 'title']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const rawHeader =
        isJSExpressionBinding(p.header) ||
        isFormulaExpressionModel(p.header) ||
        isNonEmptyPrimitive(p.header)
          ? p.header
          : isJSExpressionBinding(p.title) ||
              isFormulaExpressionModel(p.title) ||
              isNonEmptyPrimitive(p.title)
            ? p.title
            : isJSExpressionBinding(node.label) ||
                isFormulaExpressionModel(node.label) ||
                isNonEmptyPrimitive(node.label)
              ? node.label
              : '面板';
      extraAttrs.unshift(
        serializeTemplateProp('header', rawHeader, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        }),
      );
      const panelKey =
        isJSExpressionBinding(p.key) ||
        isFormulaExpressionModel(p.key) ||
        isNonEmptyPrimitive(p.key)
          ? p.key
          : isJSExpressionBinding(p.name) ||
              isFormulaExpressionModel(p.name) ||
              isNonEmptyPrimitive(p.name)
            ? p.name
            : node.id || 'panel';
      extraAttrs.push(
        serializeTemplateProp('key', panelKey, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        }),
      );
      return buildTag(
        'a-collapse-panel',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        ctx.renderChildren(node.children),
      );
    },

    'color-picker': (node, ctx) => {
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });

      if (ctx.sfcCtx.mode === 'project') {
        // 工程模式：按需抽离零外部依赖可编辑 ColorPicker.vue
        const file = createVirtualFile(
          'src/components/ColorPicker.vue',
          buildColorPickerComponent(ctx.sfcCtx.lang),
          { category: 'component' },
        );
        ctx.sfcCtx.addLocalComponent('ColorPicker', file);
        return buildTag(
          'ColorPicker',
          [
            ctx.refAttr ?? '',
            ctx.vModelBinding ?? '',
            ...ctx.directiveAttrs,
            ...ctx.styleAttrs,
            ...extraAttrs,
            ...ctx.events,
          ],
          '',
          true,
        );
      }

      // 单页 SFC 模式：降级为原生 <input type="color"> 并输出明确诊断 warning
      ctx.sfcCtx.addDiagnostic({
        code: 'ANTD_COLOR_PICKER_SFC_DOWNGRADE',
        level: 'warning',
        message: `Ant Design Vue 4 无原生 ColorPicker，单页 SFC 模式下节点 "${node.id}" 已降级为原生 <input type="color">；切换为「完整 Vite 工程」模式将自动抽离可编辑的 ColorPicker.vue 子组件。`,
        nodeId: node.id,
        nodeType: node.type,
      });

      const nativeModel = ctx.vModelBinding
        ? ctx.vModelBinding.replace(/^v-model:value=/, 'v-model=')
        : '';
      return buildTag(
        'input',
        [
          ctx.refAttr ?? '',
          'type="color"',
          nativeModel,
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    date: renderDatePicker,

    'date-picker': renderDatePicker,

    descriptions: (node, ctx) => {
      const p = node.props ?? {};
      const itemsExpr = resolveAntdItemsExpr(
        p.items,
        ctx,
        'descriptionItems',
        'Array<{ content?: any; label?: string; span?: number; value?: any }>',
      );
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['items']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-descriptions',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        `<a-descriptions-item v-for="(item, idx) in ${itemsExpr}" :key="idx" :label="item.label" :span="item.span">{{ item.value ?? item.content }}</a-descriptions-item>`,
      );
    },

    divider: (node, ctx) => {
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['text']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const text =
        p.text !== undefined && p.text !== null && p.text !== ''
          ? renderTextContent(p.text, ctx.sfcCtx, {
              formDataVar: ctx.formDataVar,
              inTableCell: ctx.inTableCell,
            })
          : '';
      return buildTag(
        'a-divider',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        text,
        !text,
      );
    },

    empty: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        exclude: new Set(['imageStyleType']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-empty',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    form: (node, ctx) => {
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['labelLayout', 'labelWidth', 'name']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-form',
        [
          ctx.refAttr ?? '',
          `:model="${ctx.formDataVar}"`,
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        ctx.renderChildren(node.children),
      );
    },

    'form-item': (node, ctx) => {
      const p = node.props ?? {};
      const dynamicAttrVar = node.id
        ? ctx.sfcCtx.getDynamicAttrVar(node.id)
        : undefined;
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: dynamicAttrVar ? new Set(['label']) : undefined,
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const rawLabel = p.label ?? node.label;
      if (dynamicAttrVar) {
        if (
          isJSExpressionBinding(rawLabel) ||
          isFormulaExpressionModel(rawLabel)
        ) {
          const expr = compileBoundExpression(rawLabel, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
          });
          extraAttrs.unshift(
            `:label="${escapeExprAttr(`${dynamicAttrVar}.label ?? (${expr})`)}"`,
          );
        } else if (isNonEmptyPrimitive(rawLabel)) {
          extraAttrs.unshift(
            `:label="${escapeExprAttr(`${dynamicAttrVar}.label ?? ${toSingleQuotedJsString(String(rawLabel))}`)}"`,
          );
        } else {
          extraAttrs.unshift(`:label="${dynamicAttrVar}.label"`);
        }
      } else if (
        p.label === undefined &&
        (isJSExpressionBinding(node.label) ||
          isFormulaExpressionModel(node.label) ||
          isNonEmptyPrimitive(node.label))
      ) {
        extraAttrs.unshift(
          serializeTemplateProp('label', node.label, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
          }),
        );
      }
      if (node.field && !p.name) {
        extraAttrs.unshift(`name="${escapeAttr(node.field)}"`);
      }
      return buildTag(
        'a-form-item',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        ctx.renderChildren(node.children),
      );
    },

    input: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { clearable: 'allowClear' },
      });
      return buildTag(
        'a-input',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    'input-number': renderInputNumber,

    link: (node, ctx) => {
      const p = node.props ?? {};
      const text = renderTextContent(p.text ?? node.label, ctx.sfcCtx, {
        fallback: '链接',
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['text']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-typography-link',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        text,
      );
    },

    modal: (node, ctx) => {
      const p = node.props ?? {};
      const openVar = ctx.sfcCtx.ensureModalOpenVar(node);
      const shouldFallbackTitle =
        (p.title === undefined || p.title === null) &&
        (isJSExpressionBinding(node.label) ||
          isFormulaExpressionModel(node.label) ||
          isNonEmptyPrimitive(node.label));

      const rawHideConfirm = p.hideConfirm ?? p['hide-confirm'];
      const rawShowOk = p.showOk ?? p['show-ok'];
      const rawHideCancel = p.hideCancel ?? p['hide-cancel'];
      const rawShowCancel = p.showCancel ?? p['show-cancel'];
      const rawOkBtnProps = p.okButtonProps ?? p['ok-button-props'];
      const rawCancelBtnProps = p.cancelButtonProps ?? p['cancel-button-props'];

      const isExpr = (v: unknown) =>
        isJSExpressionBinding(v) || isFormulaExpressionModel(v);
      const isHiddenByBtnProps = (bp: unknown): boolean => {
        if (!isRecord(bp)) return false;
        if (bp.hidden === true) return true;
        if (isRecord(bp.style) && bp.style.display === 'none') return true;
        return false;
      };

      const rawOkText = p.okText ?? p['ok-text'];
      const rawCancelText = p.cancelText ?? p['cancel-text'];
      const okTextIsExpr = isExpr(rawOkText);
      const cancelTextIsExpr = isExpr(rawCancelText);
      const okTextEmpty =
        rawOkText === null ||
        (typeof rawOkText === 'string' && rawOkText.trim() === '');
      const cancelTextEmpty =
        rawCancelText === null ||
        (typeof rawCancelText === 'string' && rawCancelText.trim() === '');

      const hasExplicitOk =
        rawHideConfirm !== undefined ||
        rawShowOk !== undefined ||
        okTextEmpty ||
        isHiddenByBtnProps(rawOkBtnProps);
      const hasExplicitCancel =
        rawHideCancel !== undefined ||
        rawShowCancel !== undefined ||
        cancelTextEmpty ||
        isHiddenByBtnProps(rawCancelBtnProps);

      const okDynamicExpr = isExpr(rawHideConfirm)
        ? `!(${compileBoundExpression(rawHideConfirm, ctx.sfcCtx, { formDataVar: ctx.formDataVar, inTableCell: ctx.inTableCell })})`
        : isExpr(rawShowOk)
          ? `Boolean(${compileBoundExpression(rawShowOk, ctx.sfcCtx, { formDataVar: ctx.formDataVar, inTableCell: ctx.inTableCell })})`
          : undefined;
      const cancelDynamicExpr = isExpr(rawHideCancel)
        ? `!(${compileBoundExpression(rawHideCancel, ctx.sfcCtx, { formDataVar: ctx.formDataVar, inTableCell: ctx.inTableCell })})`
        : isExpr(rawShowCancel)
          ? `Boolean(${compileBoundExpression(rawShowCancel, ctx.sfcCtx, { formDataVar: ctx.formDataVar, inTableCell: ctx.inTableCell })})`
          : undefined;

      let showOk = true;
      if (!okDynamicExpr) {
        if (rawHideConfirm !== undefined) showOk = !rawHideConfirm;
        else if (rawShowOk !== undefined) showOk = Boolean(rawShowOk);
      }
      if (okTextEmpty || isHiddenByBtnProps(rawOkBtnProps)) showOk = false;

      let showCancel = true;
      if (!cancelDynamicExpr) {
        if (rawHideCancel !== undefined) showCancel = !rawHideCancel;
        else if (rawShowCancel !== undefined)
          showCancel = Boolean(rawShowCancel);
      }
      if (cancelTextEmpty || isHiddenByBtnProps(rawCancelBtnProps))
        showCancel = false;

      const customFooter = node.slots?.footer;
      const hasCustomFooter =
        Array.isArray(customFooter) && customFooter.length > 0;
      const okHandler = ctx.events.find((e) => e.startsWith('@ok='));
      const cancelHandler = ctx.events.find((e) => e.startsWith('@cancel='));

      const okLabelStr =
        typeof rawOkText === 'string' && rawOkText.trim() !== ''
          ? rawOkText.trim()
          : '确定';
      const cancelLabelStr =
        typeof rawCancelText === 'string' && rawCancelText.trim() !== ''
          ? rawCancelText.trim()
          : '取消';
      const okLabelContent = okTextIsExpr
        ? `{{ ${compileBoundExpression(rawOkText, ctx.sfcCtx, { formDataVar: ctx.formDataVar, inTableCell: ctx.inTableCell })} }}`
        : escapeTemplateText(okLabelStr);
      const cancelLabelContent = cancelTextIsExpr
        ? `{{ ${compileBoundExpression(rawCancelText, ctx.sfcCtx, { formDataVar: ctx.formDataVar, inTableCell: ctx.inTableCell })} }}`
        : escapeTemplateText(cancelLabelStr);

      // 与 useCanvasModal.ts 对齐：无显式显隐控制且确认/取消文案完全相同（如双「关闭」）时收敛为单按钮
      const shouldDedupeButtons =
        !hasCustomFooter &&
        p.footer !== false &&
        !okDynamicExpr &&
        !cancelDynamicExpr &&
        !okTextIsExpr &&
        !cancelTextIsExpr &&
        showOk &&
        showCancel &&
        !hasExplicitOk &&
        !hasExplicitCancel &&
        okLabelStr === cancelLabelStr;
      if (shouldDedupeButtons) {
        if (okHandler) {
          showCancel = false;
        } else {
          showOk = false;
        }
      }

      const useCustomControlledFooter =
        !hasCustomFooter &&
        p.footer !== false &&
        (!showOk ||
          !showCancel ||
          Boolean(okDynamicExpr) ||
          Boolean(cancelDynamicExpr));

      const excludeSet = new Set([
        'defaultOpen',
        'fixedHeight',
        'footer',
        'hide-cancel',
        'hide-confirm',
        'hideCancel',
        'hideConfirm',
        'open',
        'show-cancel',
        'show-ok',
        'showCancel',
        'showOk',
        'visible',
      ]);
      if (shouldFallbackTitle) excludeSet.add('title');
      if (useCustomControlledFooter) {
        excludeSet.add('cancel-button-props');
        excludeSet.add('cancel-text');
        excludeSet.add('cancelButtonProps');
        excludeSet.add('cancelText');
        excludeSet.add('ok-button-props');
        excludeSet.add('ok-text');
        excludeSet.add('okButtonProps');
        excludeSet.add('okText');
      }

      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: excludeSet,
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      if (shouldFallbackTitle) {
        extraAttrs.unshift(
          serializeTemplateProp('title', node.label, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
          }),
        );
      }

      const bodyCode = ctx.renderChildren(node.children);
      const slotBlocks = renderNamedSlots(node, ctx);
      let modalEvents = ctx.events;

      if (p.footer === false) {
        extraAttrs.push(':footer="null"');
      } else if (useCustomControlledFooter) {
        if (!showOk && !showCancel && !okDynamicExpr && !cancelDynamicExpr) {
          extraAttrs.push(':footer="null"');
        } else {
          const btns: string[] = [];
          if (showCancel) {
            const btnAttrs: string[] = [];
            if (cancelDynamicExpr) {
              btnAttrs.push(`v-if="${escapeExprAttr(cancelDynamicExpr)}"`);
            }
            if (rawCancelBtnProps !== undefined) {
              btnAttrs.push(
                `v-bind="${escapeExprAttr(compileDeepValueToExpression(rawCancelBtnProps, ctx.sfcCtx, { formDataVar: ctx.formDataVar, inTableCell: ctx.inTableCell }))}"`,
              );
            }
            if (cancelHandler) {
              const rawCancelExpr = cancelHandler
                .slice('@cancel="'.length, -1)
                .replaceAll('&quot;', '"')
                .replaceAll('&lt;', '<')
                .replaceAll('&gt;', '>')
                .replaceAll('&amp;', '&');
              const isBareIdent = /^[A-Z_$][\w$]*$/i.test(rawCancelExpr);
              if (
                isBareIdent &&
                isZeroArgDeclaredMethod(rawCancelExpr, ctx.sfcCtx)
              ) {
                btnAttrs.push(
                  `@click="${escapeExprAttr(`() => { ${openVar} = false; ${rawCancelExpr}(); }`)}"`,
                );
              } else {
                const invokeCancel = isBareIdent
                  ? `${rawCancelExpr}($event)`
                  : `(${rawCancelExpr})($event)`;
                btnAttrs.push(
                  `@click="${escapeExprAttr(`($event) => { ${openVar} = false; ${invokeCancel}; }`)}"`,
                );
              }
            } else {
              btnAttrs.push(`@click="${openVar} = false"`);
            }
            btns.push(
              `<a-button ${btnAttrs.join(' ')}>${cancelLabelContent}</a-button>`,
            );
          }
          if (showOk) {
            const btnAttrs: string[] = [];
            if (okDynamicExpr) {
              btnAttrs.push(`v-if="${escapeExprAttr(okDynamicExpr)}"`);
            }
            btnAttrs.push('type="primary"');
            if (rawOkBtnProps !== undefined) {
              btnAttrs.push(
                `v-bind="${escapeExprAttr(compileDeepValueToExpression(rawOkBtnProps, ctx.sfcCtx, { formDataVar: ctx.formDataVar, inTableCell: ctx.inTableCell }))}"`,
              );
            }
            const okClick = okHandler
              ? okHandler.slice(4)
              : `"${openVar} = false"`;
            btnAttrs.push(`@click=${okClick}`);
            btns.push(
              `<a-button ${btnAttrs.join(' ')}>${okLabelContent}</a-button>`,
            );
            modalEvents = ctx.events.filter((e) => !e.startsWith('@ok='));
          }
          if (btns.length > 0) {
            slotBlocks.push(
              `<template #footer>\n  ${btns.join('\n  ')}\n</template>`,
            );
          }
        }
      }

      const inner = [bodyCode, ...slotBlocks].filter(Boolean).join('\n');
      return buildTag(
        'a-modal',
        [
          ctx.refAttr ?? '',
          `v-model:open="${openVar}"`,
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...modalEvents,
        ],
        inner,
      );
    },

    number: renderInputNumber,

    pagination: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        exclude: new Set(['align', 'showTotalTemplate']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-pagination',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    progress: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { percentage: 'percent', showText: 'showInfo' },
      });
      return buildTag(
        'a-progress',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    radio: (node, ctx) => {
      const p = node.props ?? {};
      const derivedOpts = getDerivedOptionsVar(node);
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['options', 'radioButton']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      if (p.radioButton) {
        extraAttrs.push('option-type="button"');
      }
      if (derivedOpts) {
        const optExpr = resolveAntdOptionsExpr(node, ctx, derivedOpts, 'radio');
        extraAttrs.push(`:options="${escapeExprAttr(optExpr)}"`);
      } else if (p.options !== undefined) {
        extraAttrs.push(
          serializeTemplateProp('options', p.options, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            hoistHint: `${toCamelCase(node.field || node.id || 'radio')}Options`,
            inTableCell: ctx.inTableCell,
          }),
        );
      }
      return buildTag(
        'a-radio-group',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    rate: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-rate',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    row: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-row',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        ctx.renderChildren(node.children),
      );
    },

    select: (node, ctx) => {
      const p = node.props ?? {};
      const derivedOpts = getDerivedOptionsVar(node);
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['multiple', 'options']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { clearable: 'allowClear', filterable: 'showSearch' },
      });
      if (p.multiple && !p.mode) {
        extraAttrs.push('mode="multiple"');
      }
      if (derivedOpts) {
        const optExpr = resolveAntdOptionsExpr(
          node,
          ctx,
          derivedOpts,
          'select',
        );
        extraAttrs.push(`:options="${escapeExprAttr(optExpr)}"`);
      } else if (p.options !== undefined) {
        extraAttrs.push(
          serializeTemplateProp('options', p.options, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            hoistHint: `${toCamelCase(node.field || node.id || 'select')}Options`,
            inTableCell: ctx.inTableCell,
          }),
        );
      }
      return buildTag(
        'a-select',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    slider: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-slider',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    space: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-space',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        ctx.renderChildren(node.children),
      );
    },

    statistic: (node, ctx) => {
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      if (p.value !== undefined) {
        extraAttrs.push(
          serializeTemplateProp('value', p.value, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
          }),
        );
      }
      return buildTag(
        'a-statistic',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    steps: (node, ctx) => {
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['items']),
        formDataVar: ctx.formDataVar,
        hoistPrefix: 'steps',
        inTableCell: ctx.inTableCell,
      });
      if (p.items !== undefined) {
        const itemsExpr = resolveAntdItemsExpr(
          p.items,
          ctx,
          'stepItems',
          'Array<Record<string, any>>',
        );
        extraAttrs.push(`:items="${itemsExpr}"`);
      }
      return buildTag(
        'a-steps',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    switch: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: {
          activeText: 'checkedChildren',
          inactiveText: 'unCheckedChildren',
        },
      });
      const checkedBinding = ctx.vModelBinding
        ? ctx.vModelBinding
            .replace(/^v-model(?::value)?=/, 'v-model:checked=')
            .replace(/^:(?:model-value|value)=/, ':checked=')
        : '';
      return buildTag(
        'a-switch',
        [
          ctx.refAttr ?? '',
          checkedBinding,
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    'tab-pane': (node, ctx) => {
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['key', 'label', 'name', 'tab']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const rawTitle = p.tab ?? p.label ?? node.label;
      const tabTitle =
        isJSExpressionBinding(rawTitle) ||
        isFormulaExpressionModel(rawTitle) ||
        typeof rawTitle === 'string' ||
        typeof rawTitle === 'number' ||
        typeof rawTitle === 'boolean'
          ? rawTitle
          : '标签';
      const tabKey = resolveTabPaneKey(node, 'tab');
      extraAttrs.unshift(
        serializeTemplateProp('key', tabKey, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        }),
        serializeTemplateProp('tab', tabTitle, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        }),
      );
      return buildTag(
        'a-tab-pane',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        ctx.renderChildren(node.children),
      );
    },

    table: (node, ctx) => renderAntdTable(node, ctx, false),

    tabs: (node, ctx) => {
      const p = node.props ?? {};
      let activeKeyAttr = ctx.vModelBinding
        ? ctx.vModelBinding
            .replace(/^v-model(?::value)?=/, 'v-model:active-key=')
            .replace(/^:(?:model-value|value)=/, ':active-key=')
        : '';
      if (!activeKeyAttr) {
        const tabVar = ctx.sfcCtx.nameAllocator.allocate(
          `${toCamelCase(node.field || node.id || 'tabs')}Active`,
          'activeTab',
        );
        ctx.sfcCtx.addImport('vue', 'ref');
        const initTab = compileInitialTabValue(
          p.defaultValue,
          node.children?.[0],
          ctx.sfcCtx,
          {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
          },
          node.children,
        );
        const tabStmt = `const ${tabVar} = ref(${initTab.code});`;
        if (initTab.isExpression) {
          ctx.sfcCtx.addStatement(`tabs:${tabVar}`, tabStmt, 'computed');
        } else {
          ctx.sfcCtx.addState(`tabs:${tabVar}`, tabStmt);
        }
        activeKeyAttr = `v-model:active-key="${tabVar}"`;
      }
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set([
          'active-key',
          'activeKey',
          'default-value',
          'defaultValue',
        ]),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-tabs',
        [
          ctx.refAttr ?? '',
          activeKeyAttr,
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        ctx.renderChildren(node.children),
      );
    },

    tag: (node, ctx) => {
      const p = node.props ?? {};
      const text = renderTextContent(p.text ?? node.label, ctx.sfcCtx, {
        fallback: '标签',
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['text']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-tag',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        text,
      );
    },

    textarea: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { clearable: 'allowClear' },
      });
      return buildTag(
        'a-textarea',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    time: renderTimePicker,

    'time-picker': renderTimePicker,

    tree: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        hoistPrefix: 'tree',
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-tree',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    'tree-select': (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        hoistPrefix: 'treeSelect',
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'a-tree-select',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    'tree-table': (node, ctx) => renderAntdTable(node, ctx, true),

    'upload-file': (node, ctx) => renderAntdUpload(node, ctx, 'file'),

    'upload-image': (node, ctx) => renderAntdUpload(node, ctx, 'image'),
  };
}

export const ANTD_COMPONENT_TYPES = [
  'alert',
  'badge',
  'breadcrumb',
  'button',
  'card',
  'cascader',
  'checkbox',
  'col',
  'collapse',
  'collapse-item',
  'color-picker',
  'date',
  'descriptions',
  'divider',
  'empty',
  'form',
  'form-item',
  'input',
  'link',
  'modal',
  'number',
  'pagination',
  'progress',
  'radio',
  'rate',
  'row',
  'select',
  'slider',
  'space',
  'statistic',
  'steps',
  'switch',
  'tab-pane',
  'table',
  'tabs',
  'tag',
  'textarea',
  'time',
  'tree',
  'tree-select',
  'tree-table',
  'upload-file',
  'upload-image',
] as const;
