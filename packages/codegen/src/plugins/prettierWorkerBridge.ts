import type {
  PrettierWorkerFileInput,
  PrettierWorkerFileOutput,
  PrettierWorkerRequest,
  PrettierWorkerResponse,
} from './prettier.worker';

/**
 * Prettier Worker 桥接层：单例 ES Module Worker + 请求 id 匹配 + 自动降级。
 *
 * - 浏览器端将 Prettier standalone 解析与格式化移出主线程，避免 1s+ LoAF 阻塞点击/输入。
 * - Node / Vitest jsdom（无 Worker 全局）或 Worker 加载/运行异常/超时时返回 null，
 *   由 formatCodePlugin 无缝回退至主线程切片格式化，绝不悬挂 Promise。
 */

interface PendingEntry {
  reject: (err: Error) => void;
  resolve: (res: PrettierWorkerResponse) => void;
  timer: null | ReturnType<typeof setTimeout>;
}

const WORKER_REQUEST_TIMEOUT_MS = 15_000;
const MAX_CONSECUTIVE_WORKER_FAILURES = 3;

let worker: null | Worker = null;
let workerBroken = false;
let workerEverResponded = false;
let consecutiveFailures = 0;
let warmedUp = false;
let requestId = 0;
const pending = new Map<number, PendingEntry>();

function rejectAllPending(reason: string): void {
  for (const entry of pending.values()) {
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
    }
    entry.reject(new Error(reason));
  }
  pending.clear();
}

function recycleWorker(reason: string, permanent: boolean): void {
  consecutiveFailures++;
  if (permanent || consecutiveFailures >= MAX_CONSECUTIVE_WORKER_FAILURES) {
    workerBroken = true;
  }
  warmedUp = false;
  rejectAllPending(reason);
  worker?.terminate();
  worker = null;
}

function getWorker(): Worker {
  if (workerBroken) {
    throw new Error('Prettier Worker 不可用（此前加载失败），已降级');
  }
  if (typeof Worker === 'undefined') {
    throw new TypeError('当前环境不支持 Web Worker');
  }
  if (!worker) {
    let instance: Worker;
    try {
      instance = new Worker(
        // unicorn/relative-url-style：Vite 的 worker 资源解析要求相对 URL 带 ./ 前缀
        // eslint-disable-next-line unicorn/relative-url-style
        new URL('./prettier.worker.ts', import.meta.url),
        { type: 'module' },
      );
    } catch (error) {
      workerBroken = true;
      warmedUp = false;
      throw error;
    }

    instance.addEventListener('message', (event) => {
      if (worker !== instance) return;
      workerEverResponded = true;
      consecutiveFailures = 0;
      const data = (event as MessageEvent<PrettierWorkerResponse>).data;
      if (!data || typeof data.id !== 'number') return;
      const entry = pending.get(data.id);
      if (!entry) {
        // warmup 或已超时/dispose 后迟到的响应直接丢弃
        return;
      }
      if (entry.timer !== null) {
        clearTimeout(entry.timer);
      }
      pending.delete(data.id);
      if (data.type === 'error') {
        entry.reject(new Error(data.error));
      } else {
        entry.resolve(data);
      }
    });

    instance.addEventListener('error', (event) => {
      if (worker !== instance) return;
      // 尚未收到过任何响应即失败（如脚本 404 / CSP / 模块不可解析）时锁定降级，
      // 已正常运行后的偶发崩溃仅回收实例，允许后续调用重建恢复 Worker 能力。
      recycleWorker(
        `Prettier Worker 加载/运行失败: ${event?.message ?? 'unknown error'}`,
        !workerEverResponded,
      );
    });

    instance.addEventListener('messageerror', () => {
      if (worker !== instance) return;
      recycleWorker('Prettier Worker 消息反序列化失败', !workerEverResponded);
    });

    worker = instance;
  }
  return worker;
}

/**
 * 幂等预热 Prettier Worker（可在按钮 hover / focus 时触发，主线程 0 ms 阻塞）。
 */
export function prewarmPrettierWorker(): void {
  if (typeof Worker === 'undefined' || workerBroken || warmedUp) {
    return;
  }
  warmedUp = true;
  try {
    const instance = getWorker();
    const id = ++requestId;
    instance.postMessage({
      id,
      type: 'warmup',
    } satisfies PrettierWorkerRequest);
  } catch {
    recycleWorker('Prettier Worker 预热失败', true);
  }
}

/**
 * 在独立 Worker 线程批量格式化文件。
 * 返回 null 表示 Worker 不可用、超时或执行失败，调用方应无缝回退至主线程 Prettier。
 */
export async function formatFilesInWorker(
  files: PrettierWorkerFileInput[],
  timeoutMs = WORKER_REQUEST_TIMEOUT_MS,
): Promise<null | PrettierWorkerFileOutput[]> {
  if (files.length === 0) return [];
  if (typeof Worker === 'undefined' || workerBroken) {
    return null;
  }

  try {
    const response = await new Promise<PrettierWorkerResponse>(
      (resolve, reject) => {
        const id = ++requestId;
        const timer = setTimeout(() => {
          pending.delete(id);
          // 超时仅回收当前卡住的 Worker 实例，不永久锁定降级，后续仍可重建恢复
          recycleWorker('Prettier Worker 格式化超时', false);
          reject(new Error('Prettier Worker 格式化超时'));
        }, timeoutMs);

        pending.set(id, { reject, resolve, timer });
        try {
          getWorker().postMessage({
            files,
            id,
            type: 'format',
          } satisfies PrettierWorkerRequest);
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          reject(
            error instanceof Error
              ? error
              : new Error(`Prettier Worker 发送失败: ${String(error)}`),
          );
        }
      },
    );

    if (response.type !== 'formatted') {
      return null;
    }
    return response.results;
  } catch {
    return null;
  }
}

/**
 * 终止 Prettier Worker 并重置状态（测试与清理用）。
 */
export function disposePrettierWorker(): void {
  rejectAllPending('Prettier Worker 已终止');
  worker?.terminate();
  worker = null;
  workerBroken = false;
  workerEverResponded = false;
  consecutiveFailures = 0;
  warmedUp = false;
}
