import type {
  CodegenDiagnostic,
  CodegenLang,
  CodegenMode,
  CodegenTargetUi,
  ComponentSchema,
  VirtualFile,
} from '@aigen-designer/types';

import type { NormalizedPageIR } from './irNormalizer';

import {
  isFormulaExpressionModel,
  isJSExpressionBinding,
} from '@aigen-designer/utils';

import { compileBoundExpression } from '../compilers/expressionCompiler';
import {
  sanitizeIdentifier,
  toCamelCase,
  toJsLiteral,
  toKebabCase,
  UniqueNameAllocator,
} from './naming';

interface ImportEntry {
  defaultName?: string;
  named: Set<string>;
  typeOnlyNamed: Set<string>;
}

export interface ExtractedStyleEntry {
  className: string;
  declarations: string[];
}

function schemaUsesSelectedRows(ir: NormalizedPageIR): boolean {
  const fragments: string[] = [];
  const methods = ir.schema?.methods;
  if (methods && typeof methods === 'object') {
    for (const def of Object.values(methods)) {
      if (def && typeof def === 'object') {
        const rawValue = (def as { value?: unknown }).value;
        if (typeof rawValue === 'string') fragments.push(rawValue);
      }
    }
  }
  if (ir.nodeById) {
    for (const meta of ir.nodeById.values()) {
      const nodeOn = meta.node?.on;
      if (!nodeOn || typeof nodeOn !== 'object') continue;
      for (const actions of Object.values(nodeOn)) {
        if (Array.isArray(actions)) {
          fragments.push(JSON.stringify(actions));
        }
      }
    }
  }
  return fragments.some(
    (code) => /\bgetSelectedRows\b/.test(code) || /\bSelectedRows\b/.test(code),
  );
}

export interface TableSelectionMeta {
  childrenKey?: string;
  clearForwardCall?: string;
  dataExpr?: string;
  rowKey: string;
  selectionType?: 'checkbox' | 'radio';
}

export interface NodeFacadeSpec {
  alias?: string;
  field?: string;
  formDataVar?: string;
  id: string;
  isForm?: boolean;
  isModal?: boolean;
  isTable?: boolean;
  modalOpenVar?: string;
  refVar: string;
  type: string;
}

/**
 * 模板驱动的反向脚本依赖收集器：
 * 先编译 <template>，在遍历节点和属性时按需登记 import / state / hoisted / computed / watch / handlers / localComponents，
 * 最后有序组装 <script setup>，天然杜绝未使用的 import 与冗余代码，且绝不显式导入 Vue 3.5 编译宏。
 */
export class SfcBuildContext {
  public readonly computedVarNames = new Set<string>();
  public currentNodeHint?: string;
  public currentNodeId?: string;
  public currentNodeType?: string;
  public deabstractionTier: 1 | 2 = 1;
  public readonly diagnostics: CodegenDiagnostic[] = [];
  public readonly extractedStyles = new Map<string, ExtractedStyleEntry>();
  public facadeNodeIds = new Set<string>();
  public readonly ir: NormalizedPageIR;
  public readonly lang: CodegenLang;
  public readonly localComponents = new Map<string, VirtualFile>();
  public readonly mode: CodegenMode;
  public readonly nameAllocator: UniqueNameAllocator;
  public needsDefaultFormData = false;
  public needsFormsMap = false;
  public readonly needsSelectedRowsTracking: boolean;
  public readonly nodeFacades = new Map<string, NodeFacadeSpec>();
  public readonly packages = new Map<string, string>();
  public requiredRefNodeIds = new Set<string>();
  public readonly scopedCss: boolean;
  public readonly targetUi: CodegenTargetUi;
  public readonly topLevelMethodNames = new Set<string>();
  public usedContextBindings = new Set<string>();
  public usedFormScopeNames = new Set<string>();
  public readonly usedIconNames = new Set<string>();
  public usesAigenAlias = false;
  public readonly usesConditionHelpers = new Set<string>();
  public usesDollarFormsAlias = false;
  public readonly usesFormulaHelpers = new Set<string>();
  public usesUploadHelpers = false;

  private readonly dynamicAttrVars = new Map<string, string>();
  private readonly extractedStyleClassNames = new Set<string>();
  private readonly hoisted = new Map<string, string>();
  private readonly hoistedCache = new Map<string, string>();
  private readonly imports = new Map<string, ImportEntry>();
  private readonly modalOpenVars = new Map<string, string>();
  private readonly nodeRefVars = new Map<string, string>();
  private readonly sections = new Map<string, Map<string, string>>();
  private readonly states = new Map<string, string>();
  private readonly tableSelectedKeysVars = new Map<string, string>();
  private readonly tableSelectedRowsVars = new Map<string, string>();
  private readonly tableSelectionMetas = new Map<string, TableSelectionMeta>();
  private readonly tableSortStateVars = new Map<string, string>();

  constructor(options: {
    ir: NormalizedPageIR;
    lang: CodegenLang;
    mode: CodegenMode;
    scopedCss: boolean;
    targetUi: CodegenTargetUi;
  }) {
    this.ir = options.ir;
    this.lang = options.lang;
    this.mode = options.mode;
    this.needsSelectedRowsTracking = schemaUsesSelectedRows(options.ir);
    this.scopedCss = options.scopedCss;
    this.targetUi = options.targetUi;

    const reserved = [
      'ctx',
      'vars',
      'forms',
      'formData',
      'funcs',
      'state',
      'props',
      'emit',
      'usePageContext',
    ];
    for (const scope of options.ir.formScopes.values()) {
      reserved.push(scope.dataVarName);
      if (scope.formRefName) reserved.push(scope.formRefName);
    }
    this.nameAllocator = new UniqueNameAllocator(reserved);
  }

  public addDiagnostic(diagnostic: CodegenDiagnostic): void {
    // 按 code + nodeId + message 去重
    const exists = this.diagnostics.some(
      (d) =>
        d.code === diagnostic.code &&
        d.nodeId === diagnostic.nodeId &&
        d.message === diagnostic.message,
    );
    if (!exists) {
      this.diagnostics.push(diagnostic);
    }
  }

  public addImport(
    source: string,
    specifier:
      | string
      | { default?: string; named?: string[]; typeOnly?: boolean },
  ): void {
    let entry = this.imports.get(source);
    if (!entry) {
      entry = { named: new Set(), typeOnlyNamed: new Set() };
      this.imports.set(source, entry);
    }
    if (typeof specifier === 'string') {
      entry.named.add(specifier);
      return;
    }
    if (specifier.default) {
      entry.defaultName = specifier.default;
    }
    if (specifier.named) {
      for (const name of specifier.named) {
        if (specifier.typeOnly) {
          if (!entry.named.has(name)) {
            entry.typeOnlyNamed.add(name);
          }
        } else {
          entry.typeOnlyNamed.delete(name);
          entry.named.add(name);
        }
      }
    }
  }

  public addLocalComponent(componentName: string, file: VirtualFile): void {
    if (!this.localComponents.has(componentName)) {
      this.localComponents.set(componentName, file);
    }
    this.addImport(`../components/${file.fileName}`, {
      default: componentName,
    });
  }

  public addPackage(pkgName: string, version: string): void {
    if (!this.packages.has(pkgName)) {
      this.packages.set(pkgName, version);
    }
  }

  public addState(key: string, code: string): void {
    if (!this.states.has(key)) {
      this.states.set(key, code);
    }
  }

  public addStatement(key: string, code: string, section = 'main'): void {
    let bucket = this.sections.get(section);
    if (!bucket) {
      bucket = new Map();
      this.sections.set(section, bucket);
    }
    if (!bucket.has(key)) {
      bucket.set(key, code);
    }
  }

  public ensureCollectRowsByKeysHelper(): string {
    const isTs = this.lang === 'ts';
    this.addStatement(
      'helpers:collectRowsByKeys',
      isTs
        ? `function _collectRowsByKeys(list: unknown, keys: Array<string | number>, rowKey: string, childrenKey?: string): any[] {\n  if (!Array.isArray(list) || !Array.isArray(keys) || keys.length === 0) return [];\n  const keySet = new Set(keys);\n  const result: any[] = [];\n  const walk = (items: any[]) => {\n    for (const item of items) {\n      if (!item || typeof item !== 'object') continue;\n      if (keySet.has(item[rowKey])) result.push(item);\n      if (childrenKey && Array.isArray(item[childrenKey])) walk(item[childrenKey]);\n    }\n  };\n  walk(list);\n  return result;\n}`
        : `function _collectRowsByKeys(list, keys, rowKey, childrenKey) {\n  if (!Array.isArray(list) || !Array.isArray(keys) || keys.length === 0) return [];\n  const keySet = new Set(keys);\n  const result = [];\n  const walk = (items) => {\n    for (const item of items) {\n      if (!item || typeof item !== 'object') continue;\n      if (keySet.has(item[rowKey])) result.push(item);\n      if (childrenKey && Array.isArray(item[childrenKey])) walk(item[childrenKey]);\n    }\n  };\n  walk(list);\n  return result;\n}`,
      'helpers',
    );
    return '_collectRowsByKeys';
  }

  public ensureControlAttrsHelper(): string {
    const isTs = this.lang === 'ts';
    this.addStatement(
      'helpers:controlAttrs',
      isTs
        ? `function _controlAttrs(attrs: Record<string, any>, omitOptions?: boolean): Record<string, any> {\n  const rest: Record<string, any> = { ...attrs };\n  delete rest.label;\n  delete rest.hidden;\n  if (omitOptions) delete rest.options;\n  return rest;\n}`
        : `function _controlAttrs(attrs, omitOptions) {\n  const rest = { ...attrs };\n  delete rest.label;\n  delete rest.hidden;\n  if (omitOptions) delete rest.options;\n  return rest;\n}`,
      'helpers',
    );
    return '_controlAttrs';
  }

  /**
   * 当节点被动作/方法通过 setAttr() 操作时，为其分配响应式覆盖对象
   */
  public ensureDynamicAttrVar(nodeId: string): string {
    const existing = this.dynamicAttrVars.get(nodeId);
    if (existing) return existing;
    const varName = this.nameAllocator.allocate(
      `${sanitizeIdentifier(nodeId)}Attrs`,
      'nodeAttrs',
    );
    this.dynamicAttrVars.set(nodeId, varName);
    this.addImport('vue', 'reactive');
    const typeAnn = this.lang === 'ts' ? '<Record<string, any>>' : '';
    this.addState(
      `attrs:${nodeId}`,
      `const ${varName} = reactive${typeAnn}({});`,
    );
    return varName;
  }

  public ensureModalOpenVar(node: ComponentSchema): string {
    const id = node.id || 'modal';
    const existing = this.modalOpenVars.get(id);
    if (existing) return existing;
    const varName = this.nameAllocator.allocate(
      `${toCamelCase(node.field || node.id || node.type || 'modal')}Open`,
      'modalOpen',
    );
    this.modalOpenVars.set(id, varName);
    this.addImport('vue', 'ref');
    const rawOpen =
      node.props?.open === undefined
        ? node.props?.visible === undefined
          ? node.props?.defaultOpen
          : node.props.visible
        : node.props.open;
    if (isJSExpressionBinding(rawOpen) || isFormulaExpressionModel(rawOpen)) {
      const scopeName = this.ir.nodeById.get(id)?.scopeName ?? 'default';
      const formDataVar =
        this.ir.formScopes.get(scopeName)?.dataVarName ?? 'formData';
      const compiledExpr = compileBoundExpression(rawOpen, this, {
        formDataVar,
        inTemplate: false,
      });
      this.addImport('vue', 'watch');
      this.addState(`modalOpen:${id}`, `const ${varName} = ref(false);`);
      this.addStatement(
        `modalOpenWatch:${id}`,
        `watch(\n  () => Boolean(${compiledExpr}),\n  (next) => {\n    ${varName}.value = next;\n  },\n  { immediate: true },\n);`,
        'watchers',
      );
      return varName;
    }
    const initVal = Boolean(rawOpen ?? false);
    this.addState(`modalOpen:${id}`, `const ${varName} = ref(${initVal});`);
    return varName;
  }

  public ensureNodeRef(node: ComponentSchema): string {
    const id = node.id || 'node';
    const existing = this.nodeRefVars.get(id);
    if (existing) return existing;

    // 若为 form 节点，复用 IR 分配好的 formRefName
    if (node.type === 'form') {
      const formName =
        String(
          node.props?.name ??
            (node as Record<string, unknown>).name ??
            'default',
        ).trim() || 'default';
      const scope = this.ir.formScopes.get(formName);
      if (scope?.formRefName && scope.formNodeId === id) {
        this.nodeRefVars.set(id, scope.formRefName);
        this.addImport('vue', 'ref');
        const typeParam = this.lang === 'ts' ? '<any>' : '';
        this.addState(
          `ref:${id}`,
          `const ${scope.formRefName} = ref${typeParam}(null);`,
        );
        this.registerFacade({
          alias: formName === id ? undefined : formName,
          formDataVar: scope.dataVarName,
          id,
          isForm: true,
          refVar: scope.formRefName,
          type: 'form',
        });
        return scope.formRefName;
      }
    }

    const refVar = this.nameAllocator.allocate(
      `${toCamelCase(node.field || node.id || node.type || 'node')}Ref`,
      'nodeRef',
    );
    this.nodeRefVars.set(id, refVar);
    this.addImport('vue', 'ref');
    const typeParam = this.lang === 'ts' ? '<any>' : '';
    this.addState(`ref:${id}`, `const ${refVar} = ref${typeParam}(null);`);

    const meta = this.ir.nodeById.get(id);
    const scope = this.ir.formScopes.get(meta?.scopeName ?? 'default');
    this.registerFacade({
      field: meta?.field,
      formDataVar: scope?.dataVarName,
      id,
      isModal: node.type === 'modal',
      isTable: node.type === 'table' || node.type === 'tree-table',
      modalOpenVar:
        node.type === 'modal' ? this.ensureModalOpenVar(node) : undefined,
      refVar,
      type: node.type,
    });
    return refVar;
  }

  public ensureTableSelectedKeysVar(
    node: ComponentSchema,
    initialKeys?: Array<number | string>,
  ): string {
    const id = node.id || 'table';
    const existing = this.tableSelectedKeysVars.get(id);
    if (existing) return existing;
    const varName = this.nameAllocator.allocate(
      `${toCamelCase(node.field || id)}SelectedRowKeys`,
      'tableSelectedRowKeys',
    );
    this.tableSelectedKeysVars.set(id, varName);
    this.addImport('vue', 'ref');
    const typeParam = this.lang === 'ts' ? '<Array<string | number>>' : '';
    const initLiteral =
      Array.isArray(initialKeys) && initialKeys.length > 0
        ? toJsLiteral(initialKeys, 0)
        : '[]';
    this.addState(
      `tableSelectedKeys:${id}`,
      `const ${varName} = ref${typeParam}(${initLiteral});`,
    );
    return varName;
  }

  public ensureTableSelectedRowsVar(node: ComponentSchema): string {
    const id = node.id || 'table';
    const existing = this.tableSelectedRowsVars.get(id);
    if (existing) return existing;
    const varName = this.nameAllocator.allocate(
      `${toCamelCase(node.field || id)}SelectedRows`,
      'tableSelectedRows',
    );
    this.tableSelectedRowsVars.set(id, varName);
    this.addImport('vue', 'ref');
    const typeParam = this.lang === 'ts' ? '<any[]>' : '';
    this.addState(
      `tableSelectedRows:${id}`,
      `const ${varName} = ref${typeParam}([]);`,
    );
    return varName;
  }

  public ensureTableSortStateVar(node: ComponentSchema): string {
    const id = node.id || 'table';
    const existing = this.tableSortStateVars.get(id);
    if (existing) return existing;
    const varName = this.nameAllocator.allocate(
      `${toCamelCase(node.field || id)}SortState`,
      'tableSortState',
    );
    this.tableSortStateVars.set(id, varName);
    this.addImport('vue', 'ref');
    const typeParam =
      this.lang === 'ts' ? "<Record<string, 'ascend' | 'descend' | null>>" : '';
    this.addState(
      `tableSortState:${id}`,
      `const ${varName} = ref${typeParam}({});`,
    );
    return varName;
  }

  public extractStyleClass(
    entries: Array<[string, unknown]>,
    hint?: string,
  ): string {
    const normalizedEntries = entries.map(
      ([key, value]) => [toKebabCase(key), String(value)] as const,
    );
    const declarations = normalizedEntries.map(
      ([key, value]) => `${key}: ${value}`,
    );
    const cssKey = [...declarations].sort().join('; ');
    const existing = this.extractedStyles.get(cssKey);
    if (existing) return existing.className;
    const propMap = new Map(normalizedEntries);
    const baseClass = this.deriveStyleClassBase(propMap, hint);
    let className = baseClass;
    let idx = 2;
    while (this.extractedStyleClassNames.has(className)) {
      className = `${baseClass}-${idx}`;
      idx += 1;
    }
    this.extractedStyleClassNames.add(className);
    this.extractedStyles.set(cssKey, { className, declarations });
    return className;
  }

  public getDynamicAttrVar(nodeId: string): string | undefined {
    return this.dynamicAttrVars.get(nodeId);
  }

  public getTableSelectedKeysVar(nodeId: string): string | undefined {
    return this.tableSelectedKeysVars.get(nodeId);
  }

  public getTableSelectedRowsVar(nodeId: string): string | undefined {
    return this.tableSelectedRowsVars.get(nodeId);
  }

  public getTableSelectionMeta(nodeId: string): TableSelectionMeta | undefined {
    return this.tableSelectionMetas.get(nodeId);
  }

  public getTableSortStateVar(nodeId: string): string | undefined {
    return this.tableSortStateVars.get(nodeId);
  }

  /**
   * 复杂 prop 自动状态提升（对齐 TinyEngine 复杂 prop 提升理念），相同字面量自动去重
   */
  public hoistRawExpression(
    hint: string,
    expression: string,
    typeAnnotation?: string,
  ): string {
    const cacheKey = `raw::${typeAnnotation ?? ''}::${expression}`;
    const cached = this.hoistedCache.get(cacheKey);
    if (cached) return cached;

    const varName = this.nameAllocator.allocate(hint, 'propData');
    this.hoistedCache.set(cacheKey, varName);
    const tsAnn =
      this.lang === 'ts' && typeAnnotation ? `: ${typeAnnotation}` : '';
    this.hoisted.set(varName, `const ${varName}${tsAnn} = ${expression};`);
    return varName;
  }

  public hoistValue(
    hint: string,
    value: unknown,
    typeAnnotation?: string,
  ): string {
    const serialized = toJsLiteral(value, 0);
    const cacheKey = `${typeAnnotation ?? ''}::${serialized}`;
    const cached = this.hoistedCache.get(cacheKey);
    if (cached) return cached;

    const varName = this.nameAllocator.allocate(hint, 'propData');
    this.hoistedCache.set(cacheKey, varName);
    const tsAnn =
      this.lang === 'ts' && typeAnnotation ? `: ${typeAnnotation}` : '';
    this.hoisted.set(varName, `const ${varName}${tsAnn} = ${serialized};`);
    return varName;
  }

  public needsNodeRef(node: ComponentSchema): boolean {
    if (!node.id) return false;
    if (this.deabstractionTier === 1) {
      return this.requiredRefNodeIds.has(node.id);
    }
    if (this.facadeNodeIds.has(node.id)) return true;
    if (node.type === 'form') {
      const formName =
        String(
          node.props?.name ??
            (node as Record<string, unknown>).name ??
            'default',
        ).trim() || 'default';
      if (this.facadeNodeIds.has(formName)) return true;
    }
    return false;
  }

  public registerFacade(spec: NodeFacadeSpec): void {
    this.nodeFacades.set(spec.id, spec);
  }

  public renderExtractedCss(): string {
    return [...this.extractedStyles.values()]
      .map(
        (entry) =>
          `.${entry.className} {\n${entry.declarations.map((decl) => `  ${decl};`).join('\n')}\n}`,
      )
      .join('\n\n');
  }

  public renderHoisted(): string {
    return [...this.hoisted.values()].join('\n\n');
  }

  public renderImports(): string {
    const lines: string[] = [];
    const sortedSources = [...this.imports.keys()].sort((a, b) => {
      const rank = (s: string) => {
        if (s === 'vue') return 0;
        if (s.startsWith('.')) return 2;
        return 1;
      };
      const diff = rank(a) - rank(b);
      return diff === 0 ? a.localeCompare(b) : diff;
    });

    for (const source of sortedSources) {
      const entry = this.imports.get(source);
      if (!entry) continue;
      const named = [...entry.named].sort();
      const typeNamed =
        this.lang === 'ts' ? [...entry.typeOnlyNamed].sort() : [];

      if (typeNamed.length > 0) {
        lines.push(`import type { ${typeNamed.join(', ')} } from '${source}';`);
      }

      if (entry.defaultName && named.length > 0) {
        lines.push(
          `import ${entry.defaultName}, { ${named.join(', ')} } from '${source}';`,
        );
      } else if (entry.defaultName) {
        lines.push(`import ${entry.defaultName} from '${source}';`);
      } else if (named.length > 0) {
        lines.push(`import { ${named.join(', ')} } from '${source}';`);
      }
    }
    return lines.join('\n');
  }

  public renderSection(section: string): string {
    const bucket = this.sections.get(section);
    if (!bucket || bucket.size === 0) return '';
    return [...bucket.values()].join('\n\n');
  }

  public renderStates(): string {
    return [...this.states.values()].join('\n');
  }

  public setTableSelectionMeta(nodeId: string, meta: TableSelectionMeta): void {
    this.tableSelectionMetas.set(nodeId, meta);
  }

  private deriveStyleClassBase(
    props: Map<string, string>,
    hint?: string,
  ): string {
    const hintLower = (hint ?? '').toLowerCase();
    const display = props.get('display') ?? '';
    const direction = props.get('flex-direction') ?? '';
    const isFlex =
      display.includes('flex') ||
      props.has('flex-direction') ||
      props.has('flex-wrap') ||
      props.has('justify-content') ||
      props.has('align-items');
    if (isFlex) {
      const justify = props.get('justify-content') ?? '';
      if (hintLower.includes('toolbar') || justify === 'space-between') {
        return 'aigen-toolbar-bar';
      }
      if (
        (/actions?|buttons?|operate/.test(hintLower) || justify === 'center') &&
        direction !== 'column'
      ) {
        return 'aigen-action-row';
      }
      if (direction === 'column') return 'aigen-flex-column';
      return 'aigen-flex-row';
    }
    if (display.includes('grid')) return 'aigen-grid-layout';
    if (hintLower.includes('toolbar')) return 'aigen-toolbar-bar';
    if (/actions?|buttons?/.test(hintLower)) {
      return 'aigen-action-row';
    }
    if (
      (props.has('font-size') ||
        props.has('font-weight') ||
        props.has('color')) &&
      !display &&
      !props.has('padding') &&
      !props.has('width')
    ) {
      return 'aigen-text-style';
    }
    if (/box|card|container|panel|section|wrapper/.test(hintLower)) {
      return 'aigen-panel-box';
    }
    return 'aigen-style-box';
  }
}
