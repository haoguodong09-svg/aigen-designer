import type { CodegenLang, CodegenTargetUi } from '@aigen-designer/types';

/**
 * 生成零 `@aigen-designer` 依赖的标准化 `usePageContext` Composable。
 * 无论页面方法是否用到 `this`/`aigen`，均按统一工程化模板产出，支持：
 * - `vars` / `getVar` / `setVar`（含可选 setter 写拦截器）
 * - `forms` / `formData`
 * - `find(id)` / `findInstance(id)` / `findAll(id)`（含通用节点门面方法：setAttr/getAttr/setValue/getValue/reset/clear/validate/resetData/getData/setData/replaceData/open/close）
 * - `state.$message` / `state.$confirm`（全局非响应式服务，与运行时 `pluginManager.global` 及 `workspaceVerifier` 契约一致；页面变量请走 `vars`/`getVar`/`setVar`，勿写入 `state`） / 顶层 `$confirm` 等价别名（直连 Element Plus 或 Ant Design Vue，零引擎依赖）
 * - `emitEvent` / `onEvent`（轻量内置事件总线）
 * - `request`（基于原生 fetch）
 * - `bindMethods`（统一绑定 `this` 上下文并挂接兄弟方法，支持 `this.xxx()` 与词法互调）
 */
export function buildUsePageContextModule(
  targetUi: CodegenTargetUi,
  lang: CodegenLang,
): string {
  const isTs = lang === 'ts';
  const uiImport =
    targetUi === 'antd'
      ? `import { message as antdMessage, Modal as AntdModal } from 'ant-design-vue';`
      : `import { ElMessage, ElMessageBox } from 'element-plus';`;

  const messageImpl =
    targetUi === 'antd'
      ? `  const $message = {
    success: (text${isTs ? ': string' : ''}) => antdMessage.success(text),
    warning: (text${isTs ? ': string' : ''}) => antdMessage.warning(text),
    info: (text${isTs ? ': string' : ''}) => antdMessage.info(text),
    error: (text${isTs ? ': string' : ''}) => antdMessage.error(text),
  };`
      : `  const $message = {
    success: (text${isTs ? ': string' : ''}) => ElMessage.success(text),
    warning: (text${isTs ? ': string' : ''}) => ElMessage.warning(text),
    info: (text${isTs ? ': string' : ''}) => ElMessage.info(text),
    error: (text${isTs ? ': string' : ''}) => ElMessage.error(text),
  };`;

  const confirmImpl =
    targetUi === 'antd'
      ? `  function $confirm(opts${isTs ? '?: string | ConfirmOptions' : ''})${isTs ? ': Promise<boolean>' : ''} {
    const options = typeof opts === 'string' ? { content: opts } : (opts ?? {});
    return new Promise((resolve) => {
      AntdModal.confirm({
        title: options.title ?? '提示',
        content: options.content ?? '',
        okText: options.okText ?? '确定',
        cancelText: options.cancelText ?? '取消',
        okType: options.danger ? 'danger' : 'primary',
        onOk: () => resolve(true),
        onCancel: () => resolve(false),
      });
    });
  }`
      : `  function $confirm(opts${isTs ? '?: string | ConfirmOptions' : ''})${isTs ? ': Promise<boolean>' : ''} {
    const options = typeof opts === 'string' ? { content: opts } : (opts ?? {});
    return ElMessageBox.confirm(options.content ?? '', options.title ?? '提示', {
      confirmButtonText: options.okText ?? '确定',
      cancelButtonText: options.cancelText ?? '取消',
      type: options.danger ? 'warning' : 'info',
    })
      .then(() => true)
      .catch(() => false);
  }`;

  const tsInterfaces = isTs
    ? `export interface ConfirmOptions {
  title?: string;
  content?: string;
  okText?: string;
  cancelText?: string;
  danger?: boolean;
}

export interface ComponentFacade {
  getRef: () => any;
  setAttr: (key: string, value: unknown) => void;
  getAttr: (key: string) => unknown;
  setValue: (value: unknown) => void;
  getValue: () => unknown;
  reset: () => void;
  clear: () => void;
  validate: () => Promise<unknown>;
  clearValidate: (props?: string | string[]) => void;
  resetFields: () => void;
  resetData: () => void;
  getData: () => Record<string, unknown>;
  setData: (data: Record<string, unknown>, opts?: { replace?: boolean }) => void;
  replaceData: (data: Record<string, unknown>) => void;
  open: () => void;
  close: () => void;
  toggle: () => void;
  getSelectedRows: () => any[];
  getSelectedRowKeys?: () => Array<string | number>;
  clearSelection: () => void;
  clearSort: () => void;
  [method: string]: any;
}

export type ComponentFacadeInput = Partial<ComponentFacade> &
  Pick<
    ComponentFacade,
    'clear' | 'getAttr' | 'getRef' | 'getValue' | 'reset' | 'setAttr' | 'setValue'
  >;

export interface PageContextOptions {
  formData?: Record<string, any>;
  forms?: Record<string, Record<string, any>>;
  vars?: Record<string, any>;
  varSetters?: Record<string, (value: unknown) => void>;
}

export interface PageContext {
  formData: Record<string, any>;
  forms: Record<string, Record<string, any>>;
  funcs: Record<string, (...args: any[]) => any>;
  vars: Record<string, any>;
  state: {
    $message: {
      success: (text: string) => unknown;
      warning: (text: string) => unknown;
      info: (text: string) => unknown;
      error: (text: string) => unknown;
    };
    $confirm: (opts?: string | ConfirmOptions) => Promise<boolean>;
  };
  $confirm: (opts?: string | ConfirmOptions) => Promise<boolean>;
  getVar: (key: string) => unknown;
  setVar: (key: string, value: unknown) => void;
  emitEvent: (eventName: string, payload?: unknown) => void;
  onEvent: (eventName: string, handler: (payload?: unknown) => void) => () => void;
  registerComponent: (
    id: string,
    facade: ComponentFacadeInput,
    alias?: string,
  ) => void;
  find: (id: string) => ComponentFacade | undefined;
  findInstance: (id: string) => any;
  findAll: (id: string) => ComponentFacade[];
  findInstanceAll: (id: string) => any[];
  getComponent: (id: string) => ComponentFacade | undefined;
  deepClone: <T>(value: T) => T;
  request: (
    url: string,
    options?: { method?: string; body?: unknown; headers?: Record<string, string> },
  ) => Promise<unknown>;
  bindMethods: <T extends Record<string, (...args: any[]) => any>>(
    rawMethods: T & ThisType<PageContext & T>,
  ) => T;
  [key: string]: any;
}

`
    : '';

  return `${uiImport}

${tsInterfaces}function _deepClone${isTs ? '<T>(value: T): T' : '(value)'} {
  if (value === null || typeof value !== 'object') return value;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // 含 Vue Proxy 或不可克隆字段时回退到 JSON 深拷贝
    }
  }
  return JSON.parse(JSON.stringify(value));
}

export function usePageContext(options${isTs ? ': PageContextOptions = {}' : ' = {}'})${isTs ? ': PageContext' : ''} {
  const formData = options.formData ?? {};
  const forms = options.forms ?? { default: formData };
  const rawVars = options.vars ?? {};
  const varSetters = options.varSetters ?? {};
  const registry = new Map${isTs ? '<string, ComponentFacade>' : ''}();
  const eventBus = new Map${isTs ? '<string, Set<(payload?: unknown) => void>>' : ''}();

${messageImpl}

${confirmImpl}

  function getVar(key${isTs ? ': string' : ''}) {
    return rawVars[key];
  }

  function setVar(key${isTs ? ': string' : ''}, value${isTs ? ': unknown' : ''}) {
    if (typeof varSetters[key] === 'function') {
      varSetters[key](value);
      return;
    }
    rawVars[key] = value;
  }

  const vars = new Proxy(rawVars, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol') return Reflect.get(target, prop, receiver);
      return getVar(String(prop));
    },
    set(_target, prop, value) {
      if (typeof prop === 'symbol') return false;
      setVar(String(prop), value);
      return true;
    },
  });

  function emitEvent(eventName${isTs ? ': string' : ''}, payload${isTs ? '?: unknown' : ''}) {
    const listeners = eventBus.get(eventName);
    if (!listeners) return;
    for (const fn of listeners) {
      fn(payload);
    }
  }

  function onEvent(eventName${isTs ? ': string' : ''}, handler${isTs ? ': (payload?: unknown) => void' : ''}) {
    let listeners = eventBus.get(eventName);
    if (!listeners) {
      listeners = new Set();
      eventBus.set(eventName, listeners);
    }
    listeners.add(handler);
    return () => {
      listeners?.delete(handler);
    };
  }

  function registerComponent(
    id${isTs ? ': string' : ''},
    facade${isTs ? ': ComponentFacadeInput' : ''},
    alias${isTs ? '?: string' : ''},
  ) {
    const normalized${isTs ? ': ComponentFacade' : ''} = {
      validate: async () => formData,
      clearValidate: () => {},
      resetFields: () => {},
      resetData: () => {},
      getData: () => ({}),
      setData: () => {},
      replaceData: () => {},
      open: () => {},
      close: () => {},
      toggle: () => {},
      getSelectedRows: () => [],
      clearSelection: () => {},
      clearSort: () => {},
      ...facade,
    };
    registry.set(id, normalized);
    if (alias && alias !== id) {
      registry.set(alias, normalized);
    }
  }

  function find(id${isTs ? ': string' : ''})${isTs ? ': ComponentFacade | undefined' : ''} {
    return registry.get(id);
  }

  function findInstance(id${isTs ? ': string' : ''}) {
    return registry.get(id)?.getRef?.();
  }

  function findAll(id${isTs ? ': string' : ''})${isTs ? ': ComponentFacade[]' : ''} {
    const hit = registry.get(id);
    return hit ? [hit] : [];
  }

  function findInstanceAll(id${isTs ? ': string' : ''}) {
    return findAll(id)
      .map((facade) => facade.getRef?.())
      .filter(Boolean);
  }

  function getComponent(id${isTs ? ': string' : ''}) {
    return find(id);
  }

  async function request(
    url${isTs ? ': string' : ''},
    opts${isTs ? ': { method?: string; body?: unknown; headers?: Record<string, string> } = {}' : ' = {}'},
  ) {
    const method = (opts.method || 'GET').toUpperCase();
    let finalUrl = url;
    if (
      (method === 'GET' || method === 'HEAD') &&
      opts.body &&
      typeof opts.body === 'object' &&
      !Array.isArray(opts.body)
    ) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(opts.body${isTs ? ' as Record<string, unknown>' : ''})) {
        if (v === undefined || v === null) continue;
        if (Array.isArray(v)) {
          v.forEach((item) => params.append(k, String(item)));
        } else {
          params.append(k, String(v));
        }
      }
      const query = params.toString();
      if (query) {
        finalUrl += (finalUrl.includes('?') ? '&' : '?') + query;
      }
    }
    const hasBody = method !== 'GET' && method !== 'HEAD' && opts.body !== undefined;
    const response = await fetch(finalUrl, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(opts.headers ?? {}),
      },
      body: hasBody ? JSON.stringify(opts.body) : undefined,
    });
    if (!response.ok) {
      throw new Error(\`API 请求失败：\${response.status} \${response.statusText}\`);
    }
    const contentType = response.headers.get('content-type') || '';
    return contentType.includes('application/json')
      ? await response.json()
      : await response.text();
  }

  const state = {
    $message,
    $confirm,
  };

  const ctx${isTs ? ': PageContext' : ''} = {
    formData,
    forms,
    funcs: {},
    vars,
    state,
    $confirm,
    getVar,
    setVar,
    emitEvent,
    onEvent,
    registerComponent,
    find,
    findInstance,
    findAll,
    findInstanceAll,
    getComponent,
    deepClone: _deepClone,
    request,
    bindMethods${isTs ? ': <T extends Record<string, (...args: any[]) => any>>(rawMethods: T & ThisType<PageContext & T>): T =>' : ': (rawMethods) =>'} {
      const bound${isTs ? ': Record<string, (...args: any[]) => any>' : ''} = {};
      for (const [name, fn] of Object.entries(rawMethods)) {
        if (typeof fn === 'function') {
          const boundFn = fn.bind(ctx);
          bound[name] = boundFn;
          ctx.funcs[name] = boundFn;
          if (!(name in ctx)) {
            ctx[name] = boundFn;
          }
        }
      }
      return bound${isTs ? ' as T' : ''};
    },
  };

  return ctx;
}
`;
}

/**
 * 为单页 SFC 模式生成内联版 `usePageContext`（零外部包依赖，直接内嵌于 `<script setup>`）
 */
export function buildInlineUsePageContext(
  targetUi: CodegenTargetUi,
  lang: CodegenLang,
): {
  code: string;
  imports: Array<{ named: string[]; source: string }>;
} {
  const full = buildUsePageContextModule(targetUi, lang);
  // 拆离顶部 UI import 语句，交给 SfcBuildContext 统一去重合并
  const lines = full.split('\n');
  const bodyLines = lines
    .slice(1)
    .join('\n')
    .replace(/\bexport function usePageContext\b/, 'function usePageContext')
    .replaceAll(/\bexport interface\b/g, 'interface')
    .replaceAll(/\bexport type\b/g, 'type');

  const imports =
    targetUi === 'antd'
      ? [
          {
            named: ['message as antdMessage', 'Modal as AntdModal'],
            source: 'ant-design-vue',
          },
        ]
      : [{ named: ['ElMessage', 'ElMessageBox'], source: 'element-plus' }];

  return {
    code: bodyLines.trim(),
    imports,
  };
}
