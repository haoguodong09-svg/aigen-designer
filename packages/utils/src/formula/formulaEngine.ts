import jsep from 'jsep';

// --- 类型定义 ---

// 定义上下文数据结构
export interface FormulaContext {
  $forms?: Record<string, any>;
  event?: Record<string, any>;
  formData?: Record<string, any>;
  forms?: Record<string, any>;
  /** 上一步动作的返回值（动作管道） */
  prev?: unknown;
  /** 按动作 id 收集的各步返回值（动作管道） */
  steps?: Record<string, unknown>;
  vars?: Record<string, any>;
}

// 定义内置函数库的类型
type FormulaFunction = (...args: any[]) => any;

// --- 内置函数库 ---

const internalFunctions: Record<string, FormulaFunction> = {
  ABS: (val: number) => Math.abs(val),
  AVERAGE: (...args: any[]) =>
    internalFunctions.SUM(...args) / (args.length || 1),
  IF: (condition: any, trueVal: any, falseVal: any) =>
    condition ? trueVal : falseVal,
  MAX: (...args: number[]) => Math.max(...args),
  MIN: (...args: number[]) => Math.min(...args),
  // 你可以继续扩展，例如农业常用的：亩转平方米
  MU_TO_SQM: (mu: number) => mu * 666.67,
  SUM: (...args: any[]) =>
    args.reduce((a, b) => (Number(a) || 0) + (Number(b) || 0), 0),
};

const SAFE_ARRAY_METHODS = new Set([
  'at',
  'concat',
  'flat',
  'includes',
  'indexOf',
  'join',
  'lastIndexOf',
  'slice',
]);

const SAFE_STRING_METHODS = new Set([
  'at',
  'concat',
  'endsWith',
  'includes',
  'indexOf',
  'lastIndexOf',
  'padEnd',
  'padStart',
  'replace',
  'replaceAll',
  'slice',
  'split',
  'startsWith',
  'substring',
  'toLowerCase',
  'toUpperCase',
  'trim',
  'trimEnd',
  'trimStart',
]);

const DANGEROUS_MEMBER_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

// --- 核心引擎类 ---

export class FormulaEngine {
  /** AST 缓存上限，防止表达式无限增长导致内存膨胀 */
  private static readonly AST_CACHE_MAX = 1000;

  /** AST 缓存：相同表达式只解析一次（性能文档 P-W6），避免每次 calculate 重复调用 jsep */
  private static readonly astCache = new Map<string, jsep.Expression>();
  private context: FormulaContext;

  constructor(initialContext: FormulaContext = {}) {
    this.context = initialContext;
  }

  /**
   * 执行主入口
   * @param expression 表达式字符串
   * @param runtimeContext 运行时实时数据（合并构造函数中的 context）
   */
  public calculate(
    expression: string,
    runtimeContext: FormulaContext = {},
  ): any {
    if (!expression || typeof expression !== 'string') return null;

    // 合并初始上下文和运行时上下文
    const mergedForms = {
      ...this.context.forms,
      ...this.context.$forms,
      ...runtimeContext.forms,
      ...runtimeContext.$forms,
    };
    const mergedContext: FormulaContext = {
      $forms: mergedForms,
      event: { ...this.context.event, ...runtimeContext.event },
      formData: { ...this.context.formData, ...runtimeContext.formData },
      forms: mergedForms,
      prev: runtimeContext.prev ?? this.context.prev,
      steps: { ...this.context.steps, ...runtimeContext.steps },
      vars: { ...this.context.vars, ...runtimeContext.vars },
    };

    try {
      // 优先使用缓存中的 AST，相同表达式第二次调用不再触发 jsep 解析
      let ast = FormulaEngine.astCache.get(expression);
      if (!ast) {
        ast = jsep(expression);
        if (FormulaEngine.astCache.size >= FormulaEngine.AST_CACHE_MAX) {
          // 简单淘汰策略：达到上限时整体清空，避免缓存无限增长
          FormulaEngine.astCache.clear();
        }
        FormulaEngine.astCache.set(expression, ast);
      }
      return this._execute(ast, mergedContext);
    } catch (error) {
      console.error('[Aigen: 公式解析错误]', error);
      return null;
    }
  }

  /**
   * 运算符实现
   */
  private _applyOperator(op: string, l: any, r: any): any {
    switch (op) {
      case '!=':
      case '!==': {
        return l !== r;
      }
      // jsep 将 &&/|| 输出为 BinaryExpression（operator 为 '&&'/'||'），
      // 与 +、> 等走同一执行路径，这里保持 JS 原生语义（返回操作数本身）
      case '&&': {
        return l && r;
      }
      case '*': {
        return (l as number) * (r as number);
      }
      case '+': {
        return (Number(l) || 0) + (Number(r) || 0);
      }
      case '-': {
        return (l as number) - (r as number);
      }
      case '/': {
        return r === 0 ? 0 : (l as number) / (r as number);
      }
      case '<': {
        return l < r;
      }
      case '<=': {
        return l <= r;
      }
      case '==':
      case '===': {
        return l === r;
      }
      case '>': {
        return l > r;
      }
      case '>=': {
        return l >= r;
      }
      case '||': {
        return l || r;
      }
      default: {
        return 0;
      }
    }
  }

  /**
   * 递归解析 AST 节点
   */
  private _execute(node: jsep.Expression, ctx: FormulaContext): any {
    switch (node.type) {
      // 3. 基础运算符: +, -, *, /
      case 'BinaryExpression': {
        const binNode = node as jsep.BinaryExpression;
        const left = this._execute(binNode.left, ctx);
        const right = this._execute(binNode.right, ctx);
        return this._applyOperator(binNode.operator, left, right);
      }

      // 4. 函数调用: SUM(...) 或白名单数组/字符串方法链 $formData.items.slice(0, 1)
      case 'CallExpression': {
        const callNode = node as jsep.CallExpression;
        if (callNode.callee.type === 'MemberExpression') {
          const calleeMember = callNode.callee as jsep.MemberExpression;
          if (calleeMember.computed) {
            console.warn('Dynamic method call is not allowed in formula');
            return undefined;
          }
          const methodName = (calleeMember.property as jsep.Identifier).name;
          if (
            calleeMember.object.type === 'Identifier' &&
            this._resolveRoot(
              (calleeMember.object as jsep.Identifier).name,
              ctx,
            ) === undefined
          ) {
            return undefined;
          }
          const target = this._execute(calleeMember.object, ctx);
          const args = callNode.arguments.map((arg) => this._execute(arg, ctx));
          if (Array.isArray(target) && SAFE_ARRAY_METHODS.has(methodName)) {
            const protoFn = (
              Array.prototype as unknown as Record<string, unknown>
            )[methodName];
            if (typeof protoFn === 'function') {
              return protoFn.apply(target, args);
            }
          }
          if (
            typeof target === 'string' &&
            SAFE_STRING_METHODS.has(methodName)
          ) {
            const protoFn = (
              String.prototype as unknown as Record<string, unknown>
            )[methodName];
            if (typeof protoFn === 'function') {
              return protoFn.apply(target, args);
            }
          }
          console.warn(`Unsupported member method: ${methodName}`);
          return undefined;
        }
        if (callNode.callee.type !== 'Identifier') {
          console.warn(`Unsupported callee type: ${callNode.callee.type}`);
          return undefined;
        }
        const callee = callNode.callee as jsep.Identifier;
        const funcName = callee.name.toUpperCase();

        const args = callNode.arguments.map((arg) => this._execute(arg, ctx));

        const func = internalFunctions[funcName];
        if (func) {
          return func(...args);
        }
        console.warn(`Function not found: ${funcName}`);
        return 0;
      }

      // 裸根变量: $event / $formData / $prev 等（直接引用上下文对象本身）
      case 'Identifier': {
        const name = (node as jsep.Identifier).name;
        const root = this._resolveRoot(name, ctx);
        if (root !== undefined) return root;
        console.warn(`Unknown identifier: ${name}`);
        return 0;
      }

      // 常量: 123, "abc"
      case 'Literal': {
        return (node as jsep.Literal).value;
      }

      // 带前缀的变量: $formData.qty、动态下标 $formData.items[$vars.idx].price 或方法链结果
      case 'MemberExpression': {
        const memberNode = node as jsep.MemberExpression;
        if (
          memberNode.object.type === 'Identifier' &&
          this._resolveRoot(
            (memberNode.object as jsep.Identifier).name,
            ctx,
          ) === undefined
        ) {
          return undefined;
        }
        const target = this._execute(memberNode.object, ctx);
        if (target === null || target === undefined) {
          return undefined;
        }
        const key = memberNode.computed
          ? this._execute(memberNode.property, ctx)
          : (memberNode.property as jsep.Identifier).name;
        if (
          key === undefined ||
          key === null ||
          (typeof key !== 'string' &&
            typeof key !== 'number' &&
            typeof key !== 'boolean' &&
            typeof key !== 'symbol') ||
          DANGEROUS_MEMBER_KEYS.has(String(key))
        ) {
          return undefined;
        }
        const propKey: PropertyKey =
          typeof key === 'boolean' ? String(key) : key;
        return (target as Record<PropertyKey, unknown>)[propKey];
      }

      // 5. 一元运算符: -5, !true
      case 'UnaryExpression': {
        const unaryNode = node as jsep.UnaryExpression;
        const arg = this._execute(unaryNode.argument, ctx);
        if (unaryNode.operator === '-') {
          return -arg;
        }
        if (unaryNode.operator === '!') {
          return !arg;
        }
        return arg;
      }

      default: {
        console.warn(`Unsupported node type: ${node.type}`);
        return 0;
      }
    }
  }

  /**
   * 解析根变量名到上下文值：$event/$formData/$forms/$vars/$prev/$steps。
   * 未知名返回 undefined（由调用方决定回退策略）。
   */
  private _resolveRoot(name: string, ctx: FormulaContext): unknown {
    switch (name) {
      case '$event': {
        return ctx.event ?? {};
      }
      case '$formData': {
        return ctx.formData ?? {};
      }
      case '$forms': {
        return ctx.$forms ?? ctx.forms ?? {};
      }
      case '$prev': {
        return ctx.prev ?? null;
      }
      case '$steps': {
        return ctx.steps ?? {};
      }
      case '$vars': {
        return ctx.vars ?? {};
      }
      default: {
        return undefined;
      }
    }
  }
}
