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
  toCamelCase,
  toSingleQuotedJsString,
} from '../core/naming';
import { createVirtualFile } from '../core/virtualFs';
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

function indent(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line ? `${pad}${line}` : line))
    .join('\n');
}

function resolveOptionsExpr(
  node: ComponentSchema,
  ctx: InternalAdapterRenderContext,
  derivedOptionsVar?: string,
): string {
  const rawOptions = node.props?.options;
  let staticExpr: string | undefined;
  if (rawOptions !== undefined) {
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
        `${toCamelCase(node.field || node.id || 'select')}Options`,
        rawOptions,
        'Array<Record<string, any>>',
      );
    }
  }
  const dynamicAttrVar = node.id
    ? ctx.sfcCtx.getDynamicAttrVar(node.id)
    : undefined;
  const chain: string[] = [];
  if (dynamicAttrVar) chain.push(`${dynamicAttrVar}.options`);
  if (derivedOptionsVar) chain.push(derivedOptionsVar);
  if (staticExpr) {
    chain.push(
      /^[a-z_$][\w$.]*$/i.test(staticExpr) ? staticExpr : `(${staticExpr})`,
    );
  }
  if (chain.length === 0) return '[]';
  if (chain.length === 1) {
    if (dynamicAttrVar || derivedOptionsVar) return `(${chain[0]} ?? [])`;
    return staticExpr ?? '[]';
  }
  if (!staticExpr) chain.push('[]');
  return `(${chain.join(' ?? ')})`;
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

function resolveItemsArrayExpr(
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

function renderUploadComponent(
  node: ComponentSchema,
  ctx: InternalAdapterRenderContext,
  uploadMode: 'file' | 'image',
): string {
  const p = node.props ?? {};
  const excludeKeys =
    ctx.sfcCtx.mode === 'project'
      ? new Set(['action', 'limit', 'maxCount'])
      : new Set([
          'action',
          'fileList',
          'limit',
          'listType',
          'maxCount',
          'onRemove',
          'onSuccess',
        ]);
  const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
    exclude: excludeKeys,
    formDataVar: ctx.formDataVar,
    inTableCell: ctx.inTableCell,
  });
  const limitVal = p.limit ?? p.maxCount;
  if (limitVal !== undefined) {
    extraAttrs.push(
      serializeTemplateProp('limit', limitVal, ctx.sfcCtx, {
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

  if (ctx.sfcCtx.mode === 'project') {
    const file = createVirtualFile(
      'src/components/UploadField.vue',
      buildUploadFieldComponent('element-plus', ctx.sfcCtx.lang),
      { category: 'component' },
    );
    ctx.sfcCtx.addLocalComponent('UploadField', file);
    return buildTag(
      'UploadField',
      [
        ctx.refAttr ?? '',
        ctx.vModelBinding ?? '',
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

  // 单页 SFC 模式：内联 fileList 双向同步逻辑并输出诊断 warning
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
        ? `function _parseUploadUrls(raw: unknown): Array<{ name: string; url: string; status: string }> {\n  return String(raw || '')\n    .split(',')\n    .map((u) => u.trim())\n    .filter(Boolean)\n    .map((url) => ({ name: url.split('/').pop() || url, url, status: 'success' }));\n}\nfunction _serializeUploadFiles(list: Array<{ url?: string; response?: any }>): string {\n  return (list || [])\n    .map((item) => item.url || item.response?.data?.url || item.response?.url)\n    .filter(Boolean)\n    .join(',');\n}`
        : `function _parseUploadUrls(raw) {\n  return String(raw || '')\n    .split(',')\n    .map((u) => u.trim())\n    .filter(Boolean)\n    .map((url) => ({ name: url.split('/').pop() || url, url, status: 'success' }));\n}\nfunction _serializeUploadFiles(list) {\n  return (list || [])\n    .map((item) => item.url || item.response?.data?.url || item.response?.url)\n    .filter(Boolean)\n    .join(',');\n}`,
      'helpers',
    );
  }

  const listVar = ctx.sfcCtx.nameAllocator.allocate(
    `${toCamelCase(node.field || node.id || 'upload')}FileList`,
    'uploadFileList',
  );
  const syncFn = ctx.sfcCtx.nameAllocator.allocate(
    `sync${toCamelCase(node.field || node.id || 'upload').replace(/^./, (c) => c.toUpperCase())}Files`,
    'syncUploadFiles',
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
  ctx.sfcCtx.addStatement(
    `uploadSync:${syncFn}`,
    `function ${syncFn}(_a${isTs ? ': any' : ''}, _b${isTs ? ': any' : ''}, nextList${isTs ? '?: any[]' : ''}) {\n  const list = Array.isArray(nextList) ? nextList : Array.isArray(_b) ? _b : [];\n  ${listVar}.value = list;${fieldExpr ? `\n  ${fieldExpr} = _serializeUploadFiles(list);` : ''}\n}`,
    'handlers',
  );

  const listType = uploadMode === 'image' ? 'list-type="picture-card"' : '';
  const inner =
    uploadMode === 'image'
      ? '<span>+</span>'
      : '<el-button type="primary">上传文件</el-button>';

  return buildTag(
    'el-upload',
    [
      ctx.refAttr ?? '',
      `v-model:file-list="${listVar}"`,
      listType,
      `:on-success="${syncFn}"`,
      `:on-remove="${syncFn}"`,
      ...ctx.directiveAttrs,
      ...ctx.styleAttrs,
      ...extraAttrs,
      ...ctx.events,
    ],
    inner,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function renderElTable(
  node: ComponentSchema,
  ctx: InternalAdapterRenderContext,
  isTree: boolean,
): string {
  const p = node.props ?? {};
  const columns = Array.isArray(p.columns) ? p.columns.filter(isRecord) : [];
  const rowKey = p.rowKey || 'id';

  const dataAttr =
    p.dataSource === undefined
      ? ':data="[]"'
      : serializeTemplateProp('data', p.dataSource, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          hoistHint: `${toCamelCase(node.field || node.id || 'table')}Data`,
          hoistThreshold: 1,
        });
  const dataExpr = dataAttr.startsWith(':data="')
    ? dataAttr
        .slice(':data="'.length, -1)
        .replaceAll('&quot;', '"')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&')
    : undefined;

  const tableAttrs: string[] = [
    ctx.refAttr ?? '',
    dataAttr,
    `row-key="${escapeAttr(String(rowKey))}"`,
    ...ctx.directiveAttrs,
    ...ctx.styleAttrs,
  ];

  if (p.bordered) tableAttrs.push('border');
  if (p.stripe) tableAttrs.push('stripe');
  if (p.size && p.size !== 'middle') {
    const sizeMap: Record<string, string> = {
      large: 'large',
      middle: 'default',
      small: 'small',
    };
    tableAttrs.push(`size="${sizeMap[String(p.size)] ?? String(p.size)}"`);
  }
  if (p.showHeader === false) tableAttrs.push(':show-header="false"');
  if (
    (!Array.isArray(node.slots?.emptyText) ||
      node.slots.emptyText.length === 0) &&
    p.emptyText !== undefined &&
    p.emptyText !== null &&
    p.emptyText !== ''
  ) {
    tableAttrs.push(
      serializeTemplateProp('emptyText', p.emptyText, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
      }),
    );
  }
  const childrenKey =
    isTree || p.childrenColumnName
      ? String(p.childrenColumnName || 'children')
      : undefined;
  if (childrenKey) {
    tableAttrs.push(
      `:tree-props="{ children: ${toSingleQuotedJsString(childrenKey)} }"`,
    );
    if (p.defaultExpandAllRows) tableAttrs.push('default-expand-all');
    if (p.indentSize !== undefined)
      tableAttrs.push(`:indent="${Number(p.indentSize)}"`);
  }
  const hasSelectionCol = Boolean(p.rowSelectionEnabled || p.rowSelection);
  const rawSelCfg: Record<string, unknown> = hasSelectionCol
    ? typeof p.rowSelection === 'object' && p.rowSelection !== null
      ? { ...p.rowSelectionConfig, ...p.rowSelection }
      : { ...p.rowSelectionConfig }
    : {};
  const selectionType: 'checkbox' | 'radio' =
    rawSelCfg.type === 'radio' ? 'radio' : 'checkbox';
  const rawSelectedKeys = rawSelCfg.selectedRowKeys;
  const isDynamicSelectedKeys =
    isJSExpressionBinding(rawSelectedKeys) ||
    isFormulaExpressionModel(rawSelectedKeys);
  const initialSelectedKeys = Array.isArray(rawSelectedKeys)
    ? (rawSelectedKeys as Array<number | string>)
    : undefined;
  const hasControlledSelection =
    hasSelectionCol && (Boolean(initialSelectedKeys) || isDynamicSelectedKeys);

  const trackSelection = Boolean(
    hasSelectionCol || (node.id && ctx.sfcCtx.needsNodeRef(node)),
  );
  let selectedKeysVar: string | undefined;
  let selectionColBlock = '';
  if (trackSelection) {
    const isTs = ctx.sfcCtx.lang === 'ts';
    const baseName = toCamelCase(node.field || node.id || 'table');
    const pascalBase = baseName.charAt(0).toUpperCase() + baseName.slice(1);
    const selectedRowsVar = ctx.sfcCtx.needsSelectedRowsTracking
      ? ctx.sfcCtx.ensureTableSelectedRowsVar(node)
      : undefined;
    selectedKeysVar = ctx.sfcCtx.ensureTableSelectedKeysVar(
      node,
      initialSelectedKeys,
    );
    const userSelectionAttr = ctx.events.find((e) =>
      e.startsWith('@selection-change='),
    );
    const filteredEvents = ctx.events.filter(
      (e) => !e.startsWith('@selection-change='),
    );
    let forwardCall = '';
    let clearForwardCall: string | undefined;
    if (userSelectionAttr) {
      const rawExpr = userSelectionAttr
        .slice('@selection-change="'.length, -1)
        .replaceAll('&quot;', '"')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&');
      forwardCall = /^[A-Z_$][\w$]*$/i.test(rawExpr)
        ? `\n  ${rawExpr}(rows);`
        : `\n  (${rawExpr})(rows);`;
      clearForwardCall = /^[A-Z_$][\w$]*$/i.test(rawExpr)
        ? `${rawExpr}([]);`
        : `(${rawExpr})([]);`;
    }
    const rowKeyLiteral = JSON.stringify(String(rowKey));
    const hasCheckboxSync =
      hasControlledSelection &&
      selectionType === 'checkbox' &&
      Boolean(selectedRowsVar);
    const syncGuardVar = hasCheckboxSync
      ? ctx.sfcCtx.nameAllocator.allocate(`syncing${pascalBase}Selection`)
      : undefined;
    const syncFnName = hasCheckboxSync
      ? ctx.sfcCtx.nameAllocator.allocate(`sync${pascalBase}Selection`)
      : undefined;

    if (hasCheckboxSync && syncGuardVar && syncFnName && selectedRowsVar) {
      ctx.sfcCtx.addImport('vue', 'nextTick');
      ctx.sfcCtx.addImport('vue', 'watch');
      const tableRefVar = ctx.sfcCtx.ensureNodeRef(node);
      if (!tableAttrs[0]) {
        tableAttrs[0] = `ref="${tableRefVar}"`;
      }
      const helperName = ctx.sfcCtx.ensureCollectRowsByKeysHelper();
      const childrenArg = childrenKey ? `, ${JSON.stringify(childrenKey)}` : '';
      const collectExpr = dataExpr
        ? `${helperName}(${dataExpr}, keys, ${rowKeyLiteral}${childrenArg})`
        : '[]';
      ctx.sfcCtx.addStatement(
        `tableSelectionSync:${syncFnName}`,
        `let ${syncGuardVar} = false;\nfunction ${syncFnName}(keys${isTs ? ': Array<string | number>' : ''}) {\n  const matched = ${collectExpr};\n  ${selectedRowsVar}.value = matched;\n  const table = ${tableRefVar}.value;\n  if (!table || typeof table.clearSelection !== 'function' || typeof table.toggleRowSelection !== 'function') return;\n  ${syncGuardVar} = true;\n  try {\n    table.clearSelection();\n    for (const row of matched) {\n      table.toggleRowSelection(row, true);\n    }\n  } finally {\n    ${syncGuardVar} = false;\n  }\n}`,
        'handlers',
      );
      if (isDynamicSelectedKeys) {
        const boundKeysExpr = compileBoundExpression(
          rawSelectedKeys,
          ctx.sfcCtx,
          {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
            inTemplate: false,
          },
        );
        ctx.sfcCtx.addStatement(
          `tableSelectedKeysWatch:${selectedKeysVar}`,
          `watch(\n  () => [${boundKeysExpr}${dataExpr ? `, ${dataExpr}` : ''}],\n  ([nextKeys]) => {\n    if (Array.isArray(nextKeys)) {\n      ${selectedKeysVar}.value = [...nextKeys];\n    }\n    nextTick(() => ${syncFnName}(${selectedKeysVar}.value));\n  },\n  { immediate: true },\n);`,
          'watchers',
        );
      } else {
        ctx.sfcCtx.addStatement(
          `tableSelectedKeysWatch:${selectedKeysVar}`,
          `watch(\n  () => [${selectedKeysVar}.value${dataExpr ? `, ${dataExpr}` : ''}],\n  () => {\n    nextTick(() => ${syncFnName}(${selectedKeysVar}.value));\n  },\n  { immediate: true },\n);`,
          'watchers',
        );
      }
    } else if (isDynamicSelectedKeys && selectionType === 'radio') {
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
          syncRowsLine = `\n      ${selectedRowsVar}.value = ${helperName}(${dataExpr}, ${selectedKeysVar}.value, ${rowKeyLiteral}${childrenArg});`;
        }
      }
      ctx.sfcCtx.addStatement(
        `tableSelectedKeysWatch:${selectedKeysVar}`,
        `watch(\n  () => ${boundKeysExpr},\n  (next) => {\n    if (Array.isArray(next)) {\n      ${selectedKeysVar}.value = [...next];${syncRowsLine}\n    }\n  },\n  { immediate: true },\n);`,
        'watchers',
      );
    } else if (
      hasControlledSelection &&
      selectionType === 'checkbox' &&
      isDynamicSelectedKeys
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
      ctx.sfcCtx.addStatement(
        `tableSelectedKeysWatch:${selectedKeysVar}`,
        `watch(\n  () => ${boundKeysExpr},\n  (next) => {\n    if (Array.isArray(next)) {\n      ${selectedKeysVar}.value = [...next];\n    }\n  },\n  { immediate: true },\n);`,
        'watchers',
      );
    }

    if (hasSelectionCol && selectionType === 'radio') {
      const radioHandlerName = ctx.sfcCtx.nameAllocator.allocate(
        `on${pascalBase}RadioSelect`,
        'handleTableRadioSelect',
      );
      ctx.sfcCtx.addStatement(
        `tableRadioSelection:${radioHandlerName}`,
        `function ${radioHandlerName}(row${isTs ? ': any' : ''}) {\n  const key = row?.[${rowKeyLiteral}];\n  const rows = row ? [row] : [];\n  ${selectedKeysVar}.value = key !== undefined && key !== null ? [key] : [];${selectedRowsVar ? `\n  ${selectedRowsVar}.value = rows;` : ''}${forwardCall}\n}`,
        'handlers',
      );
      const radioColAttrs: string[] = ['align="center"'];
      radioColAttrs.push(
        `width="${escapeAttr(String(rawSelCfg.width || 50))}"`,
      );
      if (rawSelCfg.fixed) {
        radioColAttrs.push(`fixed="${escapeAttr(String(rawSelCfg.fixed))}"`);
      }
      if (rawSelCfg.columnTitle) {
        radioColAttrs.push(
          `label="${escapeAttr(String(rawSelCfg.columnTitle))}"`,
        );
      }
      const keyAccess = buildMemberAccess('row', String(rowKey));
      selectionColBlock = buildTag(
        'el-table-column',
        radioColAttrs,
        `<template #default="{ row }">\n  <el-radio :model-value="${selectedKeysVar}[0]" :value="${keyAccess}" @change="() => ${radioHandlerName}(row)"><span /></el-radio>\n</template>`,
      );
      tableAttrs.push(...filteredEvents);
    } else {
      const handlerName = ctx.sfcCtx.nameAllocator.allocate(
        `on${pascalBase}SelectionChange`,
        'handleTableSelectionChange',
      );
      const guardLine = syncGuardVar ? `\n  if (${syncGuardVar}) return;` : '';
      ctx.sfcCtx.addStatement(
        `tableSelection:${handlerName}`,
        `function ${handlerName}(rows${isTs ? ': any[]' : ''}) {${guardLine}\n  const list = Array.isArray(rows) ? rows : [];${selectedRowsVar ? `\n  ${selectedRowsVar}.value = list;` : ''}\n  ${selectedKeysVar}.value = list.map((r${isTs ? ': any' : ''}) => r?.[${rowKeyLiteral}]).filter((k${isTs ? ': any): k is string | number' : ')'} => k !== undefined && k !== null);${forwardCall}\n}`,
        'handlers',
      );
      tableAttrs.push(`@selection-change="${handlerName}"`, ...filteredEvents);
      if (hasSelectionCol) {
        const selColAttrs: string[] = ['type="selection"', 'align="center"'];
        selColAttrs.push(
          `width="${escapeAttr(String(rawSelCfg.width || 50))}"`,
        );
        if (rawSelCfg.fixed) {
          selColAttrs.push(`fixed="${escapeAttr(String(rawSelCfg.fixed))}"`);
        }
        if (rawSelCfg.columnTitle) {
          selColAttrs.push(
            `label="${escapeAttr(String(rawSelCfg.columnTitle))}"`,
          );
        }
        if (rawSelCfg.preserveSelectedRowKeys) {
          selColAttrs.push('reserve-selection');
        }
        selectionColBlock = `<el-table-column ${selColAttrs.join(' ')} />`;
      }
    }

    if (node.id) {
      ctx.sfcCtx.setTableSelectionMeta(node.id, {
        clearForwardCall,
        dataExpr,
        rowKey: String(rowKey),
        selectionType,
        childrenKey,
      });
    }
  } else {
    tableAttrs.push(...ctx.events);
  }

  const colBlocks: string[] = [];

  const emptySlotChildren = node.slots?.emptyText;
  if (Array.isArray(emptySlotChildren) && emptySlotChildren.length > 0) {
    const innerEmpty = ctx.renderChildren(emptySlotChildren);
    if (innerEmpty) {
      colBlocks.push(
        `<template #empty>\n${indent(innerEmpty, 2)}\n</template>`,
      );
    }
  }

  const expandedChildren = node.slots?.expandedRowRender;
  if (Array.isArray(expandedChildren) && expandedChildren.length > 0) {
    const innerExpanded = ctx.renderChildren(expandedChildren, {
      inTableCell: true,
    });
    if (innerExpanded) {
      const expandAttrs: string[] = ['type="expand"'];
      if (p.expandFixed) {
        expandAttrs.push(
          serializeTemplateProp('fixed', p.expandFixed, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
          }),
        );
      }
      expandAttrs.push(
        p.expandColumnWidth === undefined
          ? ':width="48"'
          : serializeTemplateProp('width', p.expandColumnWidth, ctx.sfcCtx, {
              formDataVar: ctx.formDataVar,
            }),
      );
      colBlocks.push(
        buildTag(
          'el-table-column',
          expandAttrs,
          `<template #default="{ row, record = row, $index: rowIndex }">\n${indent(innerExpanded, 2)}\n</template>`,
        ),
      );
    }
  }

  if (selectionColBlock) {
    colBlocks.push(selectionColBlock);
  }

  for (const col of columns) {
    if (col.columnType === 'index') {
      colBlocks.push(
        `<el-table-column type="index" label="${escapeAttr(String(col.title || '序号'))}" width="${escapeAttr(String(col.width || 60))}" />`,
      );
      continue;
    }

    const colAttrs: string[] = [];
    if (col.dataIndex)
      colAttrs.push(`prop="${escapeAttr(String(col.dataIndex))}"`);
    if (col.title) colAttrs.push(`label="${escapeAttr(String(col.title))}"`);
    if (col.width) colAttrs.push(`width="${escapeAttr(String(col.width))}"`);
    if (col.minWidth)
      colAttrs.push(`min-width="${escapeAttr(String(col.minWidth))}"`);
    if (col.align) colAttrs.push(`align="${escapeAttr(String(col.align))}"`);
    if (col.fixed) colAttrs.push(`fixed="${escapeAttr(String(col.fixed))}"`);
    if (col.ellipsis) colAttrs.push('show-overflow-tooltip');
    if (col.sorter) {
      colAttrs.push('sortable');
      const sorterFnRaw = isJSFunctionBinding(col.sorter)
        ? col.sorter.value
        : col.sorter &&
            typeof col.sorter === 'object' &&
            'compare' in col.sorter &&
            isJSFunctionBinding((col.sorter as Record<string, unknown>).compare)
          ? (
              (col.sorter as Record<string, unknown>).compare as {
                value: string;
              }
            ).value
          : undefined;
      if (sorterFnRaw) {
        const fnExpr = normalizeValidatorFunction(sorterFnRaw);
        if (fnExpr) {
          const hoistedFn = ctx.sfcCtx.hoistRawExpression(
            `${toCamelCase(String(col.key || col.dataIndex || 'col'))}Sort`,
            fnExpr,
            '(a: any, b: any) => number',
          );
          colAttrs.push(`:sort-method="${hoistedFn}"`);
        } else {
          ctx.sfcCtx.addDiagnostic({
            code: 'INVALID_TABLE_SORTER',
            level: 'warning',
            message: `表格列 "${String(col.key || col.dataIndex || 'unknown')}" 的 sorter JSFunction 语法非法，已忽略`,
            nodeId: node.id,
          });
        }
      }
    }

    const fallbackSlotKey = col.key || col.dataIndex;
    const slotName = col.slotName
      ? String(col.slotName)
      : col.customSlot && fallbackSlotKey
        ? `cell_${String(fallbackSlotKey)}`
        : '';
    const slotChildren = slotName ? node.slots?.[slotName] : undefined;
    if (
      (col.customSlot || col.slotName) &&
      Array.isArray(slotChildren) &&
      slotChildren.length > 0
    ) {
      const innerCell = ctx.renderChildren(slotChildren, { inTableCell: true });
      const dataProp = col.dataIndex
        ? `row?.[${toSingleQuotedJsString(String(col.dataIndex))}]`
        : 'undefined';
      colBlocks.push(
        buildTag(
          'el-table-column',
          colAttrs,
          `<template #default="{ row, record = row, $index: rowIndex, text = ${dataProp} }">\n${indent(innerCell, 2)}\n</template>`,
        ),
      );
    } else {
      colBlocks.push(buildTag('el-table-column', colAttrs, '', true));
    }
  }

  const tableEl = buildTag('el-table', tableAttrs, colBlocks.join('\n'));

  const titleSlotChildren = node.slots?.title;
  const titleBlock =
    Array.isArray(titleSlotChildren) && titleSlotChildren.length > 0
      ? (() => {
          const inner = ctx.renderChildren(titleSlotChildren);
          return inner
            ? buildTag('div', ['class="aigen-table-title"'], inner)
            : '';
        })()
      : '';

  const footerSlotChildren = node.slots?.footer;
  const footerBlock =
    Array.isArray(footerSlotChildren) && footerSlotChildren.length > 0
      ? (() => {
          const inner = ctx.renderChildren(footerSlotChildren);
          return inner
            ? buildTag('div', ['class="aigen-table-footer"'], inner)
            : '';
        })()
      : '';

  // 附带分页器（若未显式禁用分页）
  let paginationBlock = '';
  if (p.pagination !== false && isRecord(p.paginationConfig)) {
    const pg = p.paginationConfig;
    const isTs = ctx.sfcCtx.lang === 'ts';
    const baseName = toCamelCase(node.field || node.id || 'table');
    const pascalBase = baseName.charAt(0).toUpperCase() + baseName.slice(1);
    const pgCurrentVar = ctx.sfcCtx.nameAllocator.allocate(
      `${baseName}CurrentPage`,
      'tableCurrentPage',
    );
    const pgSizeVar = ctx.sfcCtx.nameAllocator.allocate(
      `${baseName}PageSize`,
      'tablePageSize',
    );
    ctx.sfcCtx.addImport('vue', 'ref');

    let initCurrent = 1;
    if (
      isJSExpressionBinding(pg.current) ||
      isFormulaExpressionModel(pg.current)
    ) {
      ctx.sfcCtx.addImport('vue', 'watch');
      const expr = compileBoundExpression(pg.current, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTemplate: false,
      });
      ctx.sfcCtx.addStatement(
        `tablePageWatch:${pgCurrentVar}`,
        `watch(\n  () => ${expr},\n  (next) => {\n    const n = Number(next);\n    if (Number.isFinite(n) && n >= 1) ${pgCurrentVar}.value = n;\n  },\n  { immediate: true },\n);`,
        'watchers',
      );
    } else if (
      typeof pg.current === 'number' ||
      (typeof pg.current === 'string' && pg.current.trim() !== '')
    ) {
      const n = Number(pg.current);
      if (Number.isFinite(n) && n >= 1) initCurrent = n;
    }
    ctx.sfcCtx.addState(
      `tablePage:${pgCurrentVar}`,
      `const ${pgCurrentVar} = ref(${initCurrent});`,
    );

    let initPageSize = 10;
    if (
      isJSExpressionBinding(pg.pageSize) ||
      isFormulaExpressionModel(pg.pageSize)
    ) {
      ctx.sfcCtx.addImport('vue', 'watch');
      const expr = compileBoundExpression(pg.pageSize, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTemplate: false,
      });
      ctx.sfcCtx.addStatement(
        `tablePageSizeWatch:${pgSizeVar}`,
        `watch(\n  () => ${expr},\n  (next) => {\n    const n = Number(next);\n    if (Number.isFinite(n) && n >= 1) ${pgSizeVar}.value = n;\n  },\n  { immediate: true },\n);`,
        'watchers',
      );
    } else if (
      typeof pg.pageSize === 'number' ||
      (typeof pg.pageSize === 'string' && pg.pageSize.trim() !== '')
    ) {
      const pageSizeNum = Number(pg.pageSize);
      if (Number.isFinite(pageSizeNum) && pageSizeNum >= 1) {
        initPageSize = pageSizeNum;
      }
    }
    ctx.sfcCtx.addState(
      `tablePageSize:${pgSizeVar}`,
      `const ${pgSizeVar} = ref(${initPageSize});`,
    );

    const userChangeAttr = ctx.events.find((e) => e.startsWith('@change='));
    let forwardPageChange = '';
    if (userChangeAttr) {
      const rawExpr = userChangeAttr
        .slice('@change="'.length, -1)
        .replaceAll('&quot;', '"')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&');
      const totalPayload =
        pg.total === undefined
          ? 'undefined'
          : isJSExpressionBinding(pg.total) ||
              isFormulaExpressionModel(pg.total)
            ? compileBoundExpression(pg.total, ctx.sfcCtx, {
                formDataVar: ctx.formDataVar,
                inTemplate: false,
              })
            : String(Number.isFinite(Number(pg.total)) ? Number(pg.total) : 0);
      const callArgs = `{ current: ${pgCurrentVar}.value, pageSize: ${pgSizeVar}.value, total: ${totalPayload} }, undefined, undefined, { action: 'paginate' }`;
      forwardPageChange = /^[A-Z_$][\w$]*$/i.test(rawExpr)
        ? `\n  ${rawExpr}(${callArgs});`
        : `\n  (${rawExpr})(${callArgs});`;
    }

    const onCurrentChangeFn = ctx.sfcCtx.nameAllocator.allocate(
      `on${pascalBase}CurrentChange`,
      'handleTableCurrentChange',
    );
    const onSizeChangeFn = ctx.sfcCtx.nameAllocator.allocate(
      `on${pascalBase}SizeChange`,
      'handleTableSizeChange',
    );
    ctx.sfcCtx.addStatement(
      `tableCurrentChange:${onCurrentChangeFn}`,
      `function ${onCurrentChangeFn}(page${isTs ? ': number' : ''}) {\n  ${pgCurrentVar}.value = page;${forwardPageChange}\n}`,
      'handlers',
    );
    ctx.sfcCtx.addStatement(
      `tableSizeChange:${onSizeChangeFn}`,
      `function ${onSizeChangeFn}(size${isTs ? ': number' : ''}) {\n  ${pgSizeVar}.value = size;\n  ${pgCurrentVar}.value = 1;${forwardPageChange}\n}`,
      'handlers',
    );

    const layoutStr =
      typeof pg.layout === 'string' && pg.layout.trim()
        ? pg.layout.trim()
        : 'total, sizes, prev, pager, next';
    const pgAttrs: string[] = [
      `layout="${escapeAttr(layoutStr)}"`,
      `:current-page="${pgCurrentVar}"`,
      `:page-size="${pgSizeVar}"`,
    ];
    if (pg.total !== undefined) {
      pgAttrs.push(
        serializeTemplateProp('total', pg.total, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
        }),
      );
    }
    if (pg.hideOnSinglePage !== undefined) {
      pgAttrs.push(
        serializeTemplateProp(
          'hideOnSinglePage',
          pg.hideOnSinglePage,
          ctx.sfcCtx,
          {
            formDataVar: ctx.formDataVar,
          },
        ),
      );
    }
    if (pg.size !== undefined) {
      pgAttrs.push(
        serializeTemplateProp('size', pg.size, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
        }),
      );
    }
    if (Array.isArray(pg.pageSizeOptions) && pg.pageSizeOptions.length > 0) {
      pgAttrs.push(
        serializeTemplateProp(
          'pageSizes',
          pg.pageSizeOptions.map(Number).filter(Number.isFinite),
          ctx.sfcCtx,
          {
            formDataVar: ctx.formDataVar,
          },
        ),
      );
    }
    pgAttrs.push(
      `@current-change="${onCurrentChangeFn}"`,
      `@size-change="${onSizeChangeFn}"`,
    );
    const pgEl = buildTag('el-pagination', pgAttrs, '', true);
    paginationBlock = `<div style="display: flex; justify-content: flex-end; margin-top: 12px">\n  ${pgEl}\n</div>`;
  }

  if (titleBlock || footerBlock || paginationBlock) {
    const parts = [titleBlock, tableEl, footerBlock, paginationBlock].filter(
      Boolean,
    );
    return buildTag('div', ['class="aigen-table-wrapper"'], parts.join('\n'));
  }

  return tableEl;
}

/**
 * Element Plus 全量适配器（28 个原生组件 + 15 个跨框架 Antd 组件 = 43 个全覆盖）
 */
export function createElementPlusAdapters(
  getDerivedOptionsVar: (node: ComponentSchema) => string | undefined,
): Record<string, InternalComponentAdapter> {
  const renderDatePicker: InternalComponentAdapter = (node, ctx) => {
    const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    return buildTag(
      'el-date-picker',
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

  const renderInputNumber: InternalComponentAdapter = (node, ctx) => {
    const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
      formDataVar: ctx.formDataVar,
      inTableCell: ctx.inTableCell,
    });
    return buildTag(
      'el-input-number',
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
      'el-time-picker',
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
    // ===== 15 个跨框架组件映射（Antd 画布一键切 Element Plus 时自动无损映射） =====
    alert: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { message: 'title' },
      });
      return buildTag(
        'el-alert',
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
        propMap: { count: 'value', dot: 'isDot', overflowCount: 'max' },
      });
      return buildTag(
        'el-badge',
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
      const itemsExpr = resolveItemsArrayExpr(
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
        'el-breadcrumb',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        `<el-breadcrumb-item v-for="(item, idx) in ${itemsExpr}" :key="idx">{{ item.title }}</el-breadcrumb-item>`,
      );
    },

    // ===== 28 个 Element Plus 原生组件 =====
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
        'el-button',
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
      const rawHeader = p.header ?? p.title ?? node.label;
      const shouldFallbackHeader =
        (p.header === undefined || p.header === null) &&
        (isJSExpressionBinding(rawHeader) ||
          isFormulaExpressionModel(rawHeader) ||
          isNonEmptyPrimitive(rawHeader));
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: shouldFallbackHeader
          ? new Set(['header', 'title'])
          : new Set(['title']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      if (shouldFallbackHeader) {
        extraAttrs.unshift(
          serializeTemplateProp('header', rawHeader, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
          }),
        );
      }
      const slotBlocks = renderNamedSlots(node, ctx);
      const childrenCode = ctx.renderChildren(node.children);
      const inner = [...slotBlocks, childrenCode].filter(Boolean).join('\n');
      return buildTag(
        'el-card',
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
      const p = node.props ?? {};
      const derivedOpts = getDerivedOptionsVar(node);
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: derivedOpts ? new Set(['options']) : undefined,
        formDataVar: ctx.formDataVar,
        hoistPrefix: toCamelCase(node.field || node.id || 'cascader'),
        inTableCell: ctx.inTableCell,
      });
      if (derivedOpts) {
        const optExpr = resolveOptionsExpr(node, ctx, derivedOpts);
        extraAttrs.push(`:options="${escapeExprAttr(optExpr)}"`);
      }
      return buildTag(
        'el-cascader',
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
      const optExpr = resolveOptionsExpr(node, ctx, getDerivedOptionsVar(node));
      const itemTag = p.radioButton ? 'el-checkbox-button' : 'el-checkbox';
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['options', 'radioButton']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const optEl = `<${itemTag} v-for="opt in ${escapeExprAttr(optExpr)}" :key="opt.value" :value="opt.value" :disabled="opt.disabled">{{ opt.label }}</${itemTag}>`;
      return buildTag(
        'el-checkbox-group',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        optEl,
      );
    },

    col: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'el-col',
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
        'el-collapse',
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
      const rawTitle =
        isJSExpressionBinding(p.title) ||
        isFormulaExpressionModel(p.title) ||
        isNonEmptyPrimitive(p.title)
          ? p.title
          : isJSExpressionBinding(p.header) ||
              isFormulaExpressionModel(p.header) ||
              isNonEmptyPrimitive(p.header)
            ? p.header
            : isJSExpressionBinding(node.label) ||
                isFormulaExpressionModel(node.label) ||
                isNonEmptyPrimitive(node.label)
              ? node.label
              : '面板';
      extraAttrs.unshift(
        serializeTemplateProp('title', rawTitle, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        }),
      );
      const panelName =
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
        serializeTemplateProp('name', panelName, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        }),
      );
      return buildTag(
        'el-collapse-item',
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
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'el-color-picker',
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

    date: renderDatePicker,

    'date-picker': renderDatePicker,

    descriptions: (node, ctx) => {
      const p = node.props ?? {};
      const itemsExpr = resolveItemsArrayExpr(
        p.items,
        ctx,
        'descriptionItems',
        'Array<{ content?: any; label?: string; span?: number; value?: any }>',
      );
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['items', 'size']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { bordered: 'border' },
      });
      if (p.size) {
        const mappedSize = p.size === 'middle' ? 'default' : p.size;
        extraAttrs.push(
          serializeTemplateProp('size', mappedSize, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
          }),
        );
      }
      return buildTag(
        'el-descriptions',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        `<el-descriptions-item v-for="(item, idx) in ${itemsExpr}" :key="idx" :label="item.label" :span="item.span">{{ item.value ?? item.content }}</el-descriptions-item>`,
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
        'el-divider',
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
        'el-empty',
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
        exclude: new Set([
          'labelCol',
          'labelLayout',
          'layout',
          'name',
          'wrapperCol',
        ]),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      if (p.layout === 'inline') {
        extraAttrs.push('inline');
      } else if (p.layout === 'vertical' && !p.labelPosition) {
        extraAttrs.push('label-position="top"');
      }
      return buildTag(
        'el-form',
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
      if (node.field && !p.prop) {
        extraAttrs.unshift(`prop="${escapeAttr(node.field)}"`);
      }
      return buildTag(
        'el-form-item',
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
        propMap: { allowClear: 'clearable' },
      });
      return buildTag(
        'el-input',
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
        'el-link',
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
      const excludeSet = new Set([
        'cancel-button-props',
        'cancel-text',
        'cancelButtonProps',
        'cancelText',
        'defaultOpen',
        'footer',
        'hide-cancel',
        'hide-confirm',
        'hideCancel',
        'hideConfirm',
        'ok-button-props',
        'ok-text',
        'okButtonProps',
        'okText',
        'open',
        'show-cancel',
        'show-ok',
        'showCancel',
        'showOk',
        'visible',
      ]);
      if (shouldFallbackTitle) excludeSet.add('title');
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
      const slotBlocks = renderNamedSlots(node, ctx, new Set(['footer']));
      const customFooter = node.slots?.footer;
      const showFooter = p.footer !== false;
      const isExpr = (v: unknown) =>
        isJSExpressionBinding(v) || isFormulaExpressionModel(v);
      const isPlainObj = (v: unknown): v is Record<string, unknown> =>
        Boolean(v) && typeof v === 'object' && !Array.isArray(v);
      const isHiddenByBtnProps = (bp: unknown): boolean => {
        if (!isPlainObj(bp)) return false;
        if (bp.hidden === true) return true;
        if (isPlainObj(bp.style) && bp.style.display === 'none') return true;
        return false;
      };
      const rawHideConfirm = p.hideConfirm ?? p['hide-confirm'];
      const rawShowOk = p.showOk ?? p['show-ok'];
      const rawHideCancel = p.hideCancel ?? p['hide-cancel'];
      const rawShowCancel = p.showCancel ?? p['show-cancel'];
      const rawOkBtnProps = p.okButtonProps ?? p['ok-button-props'];
      const rawCancelBtnProps = p.cancelButtonProps ?? p['cancel-button-props'];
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

      if (Array.isArray(customFooter) && customFooter.length > 0) {
        slotBlocks.push(
          `<template #footer>\n${indent(ctx.renderChildren(customFooter), 2)}\n</template>`,
        );
      } else if (showFooter) {
        const btns: string[] = [];
        let cancelVisible = true;
        if (!cancelDynamicExpr) {
          if (rawHideCancel !== undefined) cancelVisible = !rawHideCancel;
          else if (rawShowCancel !== undefined)
            cancelVisible = Boolean(rawShowCancel);
        }
        if (cancelTextEmpty || isHiddenByBtnProps(rawCancelBtnProps)) {
          cancelVisible = false;
        }
        let okVisible = true;
        if (!okDynamicExpr) {
          if (rawHideConfirm !== undefined) okVisible = !rawHideConfirm;
          else if (rawShowOk !== undefined) okVisible = Boolean(rawShowOk);
        }
        if (okTextEmpty || isHiddenByBtnProps(rawOkBtnProps)) {
          okVisible = false;
        }
        const cancelLabelContent = cancelTextIsExpr
          ? `{{ ${compileBoundExpression(rawCancelText, ctx.sfcCtx, { formDataVar: ctx.formDataVar, inTableCell: ctx.inTableCell })} }}`
          : escapeTemplateText(
              typeof rawCancelText === 'string' && rawCancelText.trim() !== ''
                ? rawCancelText.trim()
                : '取消',
            );
        const okLabelContent = okTextIsExpr
          ? `{{ ${compileBoundExpression(rawOkText, ctx.sfcCtx, { formDataVar: ctx.formDataVar, inTableCell: ctx.inTableCell })} }}`
          : escapeTemplateText(
              typeof rawOkText === 'string' && rawOkText.trim() !== ''
                ? rawOkText.trim()
                : '确定',
            );
        const okHandler = ctx.events.find((e) => e.startsWith('@ok='));
        const cancelHandler = ctx.events.find((e) => e.startsWith('@cancel='));
        if (cancelVisible) {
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
            const invokeCancel = /^[A-Z_$][\w$]*$/i.test(rawCancelExpr)
              ? `${rawCancelExpr}($event)`
              : `(${rawCancelExpr})($event)`;
            btnAttrs.push(
              `@click="${escapeExprAttr(`($event) => { ${openVar} = false; ${invokeCancel}; }`)}"`,
            );
          } else {
            btnAttrs.push(`@click="${openVar} = false"`);
          }
          btns.push(
            `<el-button ${btnAttrs.join(' ')}>${cancelLabelContent}</el-button>`,
          );
        }
        if (okVisible) {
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
            `<el-button ${btnAttrs.join(' ')}>${okLabelContent}</el-button>`,
          );
        }
        if (btns.length > 0) {
          slotBlocks.push(
            `<template #footer>\n  ${btns.join('\n  ')}\n</template>`,
          );
        }
      }

      const filteredEvents = ctx.events.filter(
        (e) => !e.startsWith('@ok=') && !e.startsWith('@cancel='),
      );
      const inner = [bodyCode, ...slotBlocks].filter(Boolean).join('\n');
      return buildTag(
        'el-dialog',
        [
          ctx.refAttr ?? '',
          `v-model="${openVar}"`,
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...filteredEvents,
        ],
        inner,
      );
    },

    number: renderInputNumber,

    pagination: (node, ctx) => {
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['align', 'showTotalTemplate']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { current: 'currentPage' },
      });
      return buildTag(
        'el-pagination',
        [
          ctx.refAttr ?? '',
          p.layout ? '' : 'layout="total, sizes, prev, pager, next"',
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
      const p = node.props ?? {};
      const exclude = new Set<string>();
      if (p.status === 'active' || p.status === 'normal') {
        exclude.add('status');
      }
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude,
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { percent: 'percentage', showInfo: 'showText' },
      });
      return buildTag(
        'el-progress',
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
      const optExpr = resolveOptionsExpr(node, ctx, getDerivedOptionsVar(node));
      const itemTag = p.radioButton ? 'el-radio-button' : 'el-radio';
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['options', 'radioButton']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const optEl = `<${itemTag} v-for="opt in ${escapeExprAttr(optExpr)}" :key="opt.value" :value="opt.value" :disabled="opt.disabled">{{ opt.label }}</${itemTag}>`;
      return buildTag(
        'el-radio-group',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        optEl,
      );
    },

    rate: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { allowClear: 'clearable', count: 'max' },
      });
      return buildTag(
        'el-rate',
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
        'el-row',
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
      const optExpr = resolveOptionsExpr(node, ctx, getDerivedOptionsVar(node));
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['options']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { allowClear: 'clearable', showSearch: 'filterable' },
      });
      const optEl = `<el-option v-for="opt in ${escapeExprAttr(optExpr)}" :key="opt.value" :label="opt.label" :value="opt.value" :disabled="opt.disabled" />`;
      return buildTag(
        'el-select',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        optEl,
      );
    },

    slider: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'el-slider',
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
        'el-space',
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
        exclude: new Set(['prefix', 'suffix']),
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
      const slots: string[] = [];
      if (p.prefix !== undefined && p.prefix !== null && p.prefix !== '')
        slots.push(
          `<template #prefix>${renderTextContent(p.prefix, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
          })}</template>`,
        );
      if (p.suffix !== undefined && p.suffix !== null && p.suffix !== '')
        slots.push(
          `<template #suffix>${renderTextContent(p.suffix, ctx.sfcCtx, {
            formDataVar: ctx.formDataVar,
            inTableCell: ctx.inTableCell,
          })}</template>`,
        );
      return buildTag(
        'el-statistic',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        slots.join('\n'),
        slots.length === 0,
      );
    },

    steps: (node, ctx) => {
      const p = node.props ?? {};
      const itemsExpr = resolveItemsArrayExpr(
        p.items,
        ctx,
        'stepItems',
        'Array<{ title?: string; description?: string }>',
      );
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['items']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { current: 'active' },
      });
      return buildTag(
        'el-steps',
        [
          ctx.refAttr ?? '',
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        `<el-step v-for="(item, idx) in ${itemsExpr}" :key="idx" :title="item.title" :description="item.description" />`,
      );
    },

    switch: (node, ctx) => {
      const extraAttrs = serializePropsObject(node.props, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: {
          checkedChildren: 'activeText',
          unCheckedChildren: 'inactiveText',
        },
      });
      return buildTag(
        'el-switch',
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

    'tab-pane': (node, ctx) => {
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['key', 'label', 'name', 'tab']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      const tabLabel =
        isJSExpressionBinding(p.label) ||
        isFormulaExpressionModel(p.label) ||
        isNonEmptyPrimitive(p.label)
          ? p.label
          : isJSExpressionBinding(p.tab) ||
              isFormulaExpressionModel(p.tab) ||
              isNonEmptyPrimitive(p.tab)
            ? p.tab
            : isJSExpressionBinding(node.label) ||
                isFormulaExpressionModel(node.label) ||
                isNonEmptyPrimitive(node.label)
              ? node.label
              : '标签';
      extraAttrs.unshift(
        serializeTemplateProp('label', tabLabel, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        }),
      );
      const tabName = resolveTabPaneKey(node, 'tab');
      extraAttrs.push(
        serializeTemplateProp('name', tabName, ctx.sfcCtx, {
          formDataVar: ctx.formDataVar,
          inTableCell: ctx.inTableCell,
        }),
      );
      return buildTag(
        'el-tab-pane',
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

    table: (node, ctx) => renderElTable(node, ctx, false),

    tabs: (node, ctx) => {
      const p = node.props ?? {};
      let modelAttr = ctx.vModelBinding || '';
      if (!modelAttr) {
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
        modelAttr = `v-model="${tabVar}"`;
      }
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        exclude: new Set(['default-value', 'defaultValue']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
      });
      return buildTag(
        'el-tabs',
        [
          ctx.refAttr ?? '',
          modelAttr,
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
        'el-tag',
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
        exclude: new Set(['type']),
        formDataVar: ctx.formDataVar,
        inTableCell: ctx.inTableCell,
        propMap: { allowClear: 'clearable' },
      });
      return buildTag(
        'el-input',
        [
          ctx.refAttr ?? '',
          'type="textarea"',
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
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        hoistPrefix: 'tree',
        inTableCell: ctx.inTableCell,
        propMap: { checkable: 'showCheckbox', treeData: 'data' },
      });
      return buildTag(
        'el-tree',
        [
          ctx.refAttr ?? '',
          p.props ? '' : ":props=\"{ label: 'title', children: 'children' }\"",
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
      const p = node.props ?? {};
      const extraAttrs = serializePropsObject(p, ctx.sfcCtx, {
        formDataVar: ctx.formDataVar,
        hoistPrefix: 'treeSelect',
        inTableCell: ctx.inTableCell,
        propMap: {
          allowClear: 'clearable',
          showSearch: 'filterable',
          treeCheckable: 'showCheckbox',
          treeData: 'data',
          treeDefaultExpandAll: 'defaultExpandAll',
        },
      });
      return buildTag(
        'el-tree-select',
        [
          ctx.refAttr ?? '',
          ctx.vModelBinding ?? '',
          p.props
            ? ''
            : ":props=\"{ label: 'title', value: 'value', children: 'children' }\"",
          ...ctx.directiveAttrs,
          ...ctx.styleAttrs,
          ...extraAttrs,
          ...ctx.events,
        ],
        '',
        true,
      );
    },

    'tree-table': (node, ctx) => renderElTable(node, ctx, true),

    'upload-file': (node, ctx) => renderUploadComponent(node, ctx, 'file'),

    'upload-image': (node, ctx) => renderUploadComponent(node, ctx, 'image'),
  };
}

export const ELEMENT_PLUS_NATIVE_TYPES = [
  'button',
  'card',
  'cascader',
  'checkbox',
  'col',
  'collapse',
  'collapse-item',
  'color-picker',
  'date',
  'form',
  'form-item',
  'input',
  'modal',
  'number',
  'radio',
  'row',
  'select',
  'slider',
  'statistic',
  'switch',
  'tab-pane',
  'table',
  'tabs',
  'textarea',
  'time',
  'tree-table',
  'upload-file',
  'upload-image',
] as const;
