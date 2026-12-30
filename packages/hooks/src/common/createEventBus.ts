import {
  getCurrentInstance,
  getCurrentScope,
  onScopeDispose,
  onUnmounted,
  provide,
} from 'vue';

import { EVENT_BUS_KEY } from '../logic/useEventBus';

type EventCallback<T extends unknown[] = never[]> = (...args: T) => void;
type StoredEventCallback = (...args: unknown[]) => void;

interface CachedEvent {
  args: unknown[];
  timestamp: number;
}

interface EventChannel {
  clear(): void;
  emit(event: string, ...args: unknown[]): void;
  eventCache: Map<string, CachedEvent[]>;
  listeners: Map<string, Set<StoredEventCallback>>;
  off<T extends unknown[]>(event: string, callback: EventCallback<T>): void;
  on<T extends unknown[]>(
    event: string,
    callback: EventCallback<T>,
  ): () => void;
}

// 创建全局的通道管理器
const channelMap = new Map<string, EventChannel>();

export function createEventBus(channelId: string = 'root') {
  // 获取或创建指定通道的事件总线
  const getOrCreateChannel = (id: string): EventChannel => {
    if (!channelMap.has(id)) {
      // 创建独立的事件总线
      const listeners = new Map<string, Set<StoredEventCallback>>();
      const eventCache = new Map<string, CachedEvent[]>(); // 缓存最近的事件
      const MAX_CACHE_SIZE = 10; // 最多缓存10个事件

      const channel: EventChannel = {
        // 清空通道
        clear() {
          listeners.clear();
          eventCache.clear();
        },
        // 触发事件
        emit(event: string, ...args: unknown[]) {
          // 缓存事件
          let cache = eventCache.get(event);
          if (!cache) {
            cache = [];
            eventCache.set(event, cache);
          }
          cache.push({ args, timestamp: Date.now() });

          // 限制缓存大小
          if (cache.length > MAX_CACHE_SIZE) {
            cache.shift();
          }

          // 触发监听器
          const eventListeners = listeners.get(event);
          if (eventListeners) {
            eventListeners.forEach((callback) => {
              try {
                callback(...args);
              } catch (error) {
                console.error(`事件 "${event}" 处理错误:`, error);
              }
            });
          }
        },

        eventCache,

        // 取消监听
        off<T extends unknown[]>(event: string, callback: EventCallback<T>) {
          const eventListeners = listeners.get(event);
          if (eventListeners) {
            eventListeners.delete(callback as unknown as StoredEventCallback);
          }
        },

        // 监听事件
        on<T extends unknown[]>(event: string, callback: EventCallback<T>) {
          const storedCallback = callback as unknown as StoredEventCallback;
          let eventListeners = listeners.get(event);
          if (!eventListeners) {
            eventListeners = new Set();
            listeners.set(event, eventListeners);
          }
          eventListeners.add(storedCallback);

          // 处理缓存的事件（立即触发最近的事件）
          const cachedEvents = eventCache.get(event);
          if (cachedEvents && cachedEvents.length > 0) {
            const recentEvent = cachedEvents[cachedEvents.length - 1];
            try {
              storedCallback(...recentEvent.args);
            } catch (error) {
              console.error(`缓存事件 "${event}" 处理错误:`, error);
            }
          }

          // 返回取消监听函数
          return () => {
            this.off(event, callback);
          };
        },

        // 监听器集合与事件缓存挂到通道对象上，供自动清理逻辑检查
        // （原实现只挂在闭包里，外部读取恒为 undefined，导致卸载时误判「无监听器」清空整个通道）
        listeners,
      };

      channelMap.set(id, channel);
    }

    // has() 守卫保证此处必然存在（上面已创建），非空断言避免二次 get
    return channelMap.get(id) as EventChannel;
  };

  // 获取当前通道的事件总线
  const scopedBus = getOrCreateChannel(channelId);
  const rootBus = getOrCreateChannel('root');

  // 触发事件（A组件使用）
  const emit = (event: string, ...args: unknown[]) => {
    scopedBus.emit(event, ...args);
  };

  const emitRoot = (event: string, ...args: unknown[]) => {
    rootBus.emit(event, ...args);
  };

  // 取消监听
  const off = <T extends unknown[]>(
    event: string,
    callback: EventCallback<T>,
  ) => {
    scopedBus.off(event, callback);
  };
  const offRoot = <T extends unknown[]>(
    event: string,
    callback: EventCallback<T>,
  ) => {
    rootBus.off(event, callback);
  };

  const clear = () => {
    scopedBus.clear();
    channelMap.delete(channelId);
  };

  // 清空 root 通道
  const clearRoot = () => {
    rootBus.clear();
    channelMap.delete('root');
  };

  // 判断通道是否还存在监听器
  const hasChannelListeners = (bus: EventChannel) =>
    [...bus.listeners.values()].some((set) => set.size > 0);

  // 判断通道是否存在事件缓存
  const hasChannelCachedEvents = (bus: EventChannel) =>
    [...bus.eventCache.values()].some((cache) => cache.length > 0);

  // 仅在活跃组件实例或 effectScope 内注册自动卸载清理，避免在非 setup 上下文触发 Vue warn
  const registerAutoCleanup = (cleanup: () => void) => {
    if (getCurrentInstance()) {
      onUnmounted(cleanup);
    } else if (getCurrentScope()) {
      onScopeDispose(cleanup);
    }
  };

  // 自动清理的监听函数
  const useAutoCleanupListener = <T extends unknown[]>(
    event: string,
    callback: EventCallback<T>,
  ) => {
    const unsubscribe = scopedBus.on(event, callback);

    // 组件卸载或 scope 销毁时自动取消监听
    registerAutoCleanup(() => {
      unsubscribe();

      // 仅当本通道已无任何监听器时清理通道，避免一个组件卸载清掉整个通道
      if (channelMap.has(channelId) && !hasChannelListeners(scopedBus)) {
        clear();
      }
    });

    return unsubscribe;
  };

  const onRoot = <T extends unknown[]>(
    event: string,
    callback: EventCallback<T>,
  ) => {
    const unsubscribe = rootBus.on(event, callback);

    // 组件卸载或 scope 销毁时自动取消监听
    registerAutoCleanup(() => {
      unsubscribe();

      // 清理 root 通道（原实现误调 clear() 清掉了当前作用域通道）
      if (channelMap.has('root') && !hasChannelListeners(rootBus)) {
        clearRoot();
      }
    });

    return unsubscribe;
  };

  const eventBus = {
    clear,
    emit,
    emitRoot,
    hasActivity: () =>
      hasChannelListeners(scopedBus) || hasChannelCachedEvents(scopedBus),
    off,
    offRoot,
    on: useAutoCleanupListener,
    onRoot,
  };

  // 仅在组件 setup 上下文中执行 provide，避免在纯函数/单测环境中触发 Vue warn
  if (getCurrentInstance()) {
    provide(EVENT_BUS_KEY, eventBus);
  }
  return eventBus;
}

export type EventBus = ReturnType<typeof createEventBus>;
