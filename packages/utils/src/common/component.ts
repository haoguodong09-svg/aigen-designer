import type { AsyncComponentLoader, Component } from 'vue';

import { defineAsyncComponent } from 'vue';

import {
  AigenBaseLoader,
  AigenControlSkeleton,
  AigenPanelSkeleton,
} from '@aigen-designer/base-ui';

export type AsyncLoadingVariant = 'control' | 'panel' | 'spinner';

function resolveLoadingComponent(
  loading?: AsyncLoadingVariant | Component,
): Component {
  if (loading === 'control') return AigenControlSkeleton;
  if (loading === 'panel') return AigenPanelSkeleton;
  if (!loading || loading === 'spinner') return AigenBaseLoader;
  return loading;
}

/**
 * 异步加载组件
 * @param loader
 * @param loading 加载占位组件或预设骨架类型
 * @param suspensible 是否接入外层 Suspense
 */
export const loadAsyncComponent = (
  loader: AsyncComponentLoader,
  loading: AsyncLoadingVariant | Component = AigenBaseLoader,
  suspensible = true,
) =>
  defineAsyncComponent({
    delay: 80,
    loader,
    loadingComponent: resolveLoadingComponent(loading),
    suspensible,
  });
