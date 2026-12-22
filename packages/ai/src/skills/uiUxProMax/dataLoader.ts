export type DataRow = Record<string, string>;

export const CORE_DATASET_NAMES = [
  'app-interface',
  'charts',
  'colors',
  'google-fonts',
  'icons',
  'landing',
  'motion',
  'products',
  'react-performance',
  'styles',
  'typography',
  'ui-reasoning',
  'ux-guidelines',
] as const;

export type CoreDatasetName = (typeof CORE_DATASET_NAMES)[number];

export const STACK_NAMES = [
  'angular',
  'astro',
  'avalonia',
  'flutter',
  'html-tailwind',
  'javafx',
  'jetpack-compose',
  'laravel',
  'nextjs',
  'nuxt-ui',
  'nuxtjs',
  'pyside6-qss',
  'react-native',
  'react',
  'shadcn',
  'svelte',
  'swiftui',
  'threejs',
  'uno',
  'uwp',
  'vue',
  'winui',
  'wpf',
] as const;

export type StackName = (typeof STACK_NAMES)[number];

const coreCache = new Map<CoreDatasetName, Promise<DataRow[]>>();
const stackCache = new Map<StackName, Promise<DataRow[]>>();
let catalogSummaryCache: null | Promise<Record<string, unknown>> = null;

function unwrapRows(mod: unknown): DataRow[] {
  if (Array.isArray(mod)) {
    return mod as DataRow[];
  }
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const def = (mod as { default: unknown }).default;
    if (Array.isArray(def)) {
      return def as DataRow[];
    }
  }
  return [];
}

function unwrapObject(mod: unknown): Record<string, unknown> {
  if (mod && typeof mod === 'object') {
    if ('default' in mod) {
      const def = (mod as { default: unknown }).default;
      if (def && typeof def === 'object' && !Array.isArray(def)) {
        return def as Record<string, unknown>;
      }
    }
    if (!Array.isArray(mod)) {
      return mod as Record<string, unknown>;
    }
  }
  return {};
}

function importCoreDataset(name: CoreDatasetName): Promise<unknown> {
  switch (name) {
    case 'app-interface': {
      return import('./data/app-interface.json');
    }
    case 'charts': {
      return import('./data/charts.json');
    }
    case 'colors': {
      return import('./data/colors.json');
    }
    case 'google-fonts': {
      return import('./data/google-fonts.json');
    }
    case 'icons': {
      return import('./data/icons.json');
    }
    case 'landing': {
      return import('./data/landing.json');
    }
    case 'motion': {
      return import('./data/motion.json');
    }
    case 'products': {
      return import('./data/products.json');
    }
    case 'react-performance': {
      return import('./data/react-performance.json');
    }
    case 'styles': {
      return import('./data/styles.json');
    }
    case 'typography': {
      return import('./data/typography.json');
    }
    case 'ui-reasoning': {
      return import('./data/ui-reasoning.json');
    }
    case 'ux-guidelines': {
      return import('./data/ux-guidelines.json');
    }
    default: {
      const exhaustive: never = name;
      return Promise.reject(
        new Error(`Unknown core dataset: ${String(exhaustive)}`),
      );
    }
  }
}

function importStackDataset(stack: StackName): Promise<unknown> {
  switch (stack) {
    case 'angular': {
      return import('./data/stacks/angular.json');
    }
    case 'astro': {
      return import('./data/stacks/astro.json');
    }
    case 'avalonia': {
      return import('./data/stacks/avalonia.json');
    }
    case 'flutter': {
      return import('./data/stacks/flutter.json');
    }
    case 'html-tailwind': {
      return import('./data/stacks/html-tailwind.json');
    }
    case 'javafx': {
      return import('./data/stacks/javafx.json');
    }
    case 'jetpack-compose': {
      return import('./data/stacks/jetpack-compose.json');
    }
    case 'laravel': {
      return import('./data/stacks/laravel.json');
    }
    case 'nextjs': {
      return import('./data/stacks/nextjs.json');
    }
    case 'nuxt-ui': {
      return import('./data/stacks/nuxt-ui.json');
    }
    case 'nuxtjs': {
      return import('./data/stacks/nuxtjs.json');
    }
    case 'pyside6-qss': {
      return import('./data/stacks/pyside6-qss.json');
    }
    case 'react': {
      return import('./data/stacks/react.json');
    }
    case 'react-native': {
      return import('./data/stacks/react-native.json');
    }
    case 'shadcn': {
      return import('./data/stacks/shadcn.json');
    }
    case 'svelte': {
      return import('./data/stacks/svelte.json');
    }
    case 'swiftui': {
      return import('./data/stacks/swiftui.json');
    }
    case 'threejs': {
      return import('./data/stacks/threejs.json');
    }
    case 'uno': {
      return import('./data/stacks/uno.json');
    }
    case 'uwp': {
      return import('./data/stacks/uwp.json');
    }
    case 'vue': {
      return import('./data/stacks/vue.json');
    }
    case 'winui': {
      return import('./data/stacks/winui.json');
    }
    case 'wpf': {
      return import('./data/stacks/wpf.json');
    }
    default: {
      const exhaustive: never = stack;
      return Promise.reject(
        new Error(`Unknown stack dataset: ${String(exhaustive)}`),
      );
    }
  }
}

export function loadDataset(name: CoreDatasetName): Promise<DataRow[]> {
  const cached = coreCache.get(name);
  if (cached) {
    return cached;
  }
  const promise = importCoreDataset(name).then(unwrapRows);
  coreCache.set(name, promise);
  promise.catch(() => {
    if (coreCache.get(name) === promise) {
      coreCache.delete(name);
    }
  });
  return promise;
}

export function loadStackDataset(stack: StackName): Promise<DataRow[]> {
  const cached = stackCache.get(stack);
  if (cached) {
    return cached;
  }
  const promise = importStackDataset(stack).then(unwrapRows);
  stackCache.set(stack, promise);
  promise.catch(() => {
    if (stackCache.get(stack) === promise) {
      stackCache.delete(stack);
    }
  });
  return promise;
}

export function loadCatalogSummary(): Promise<Record<string, unknown>> {
  if (catalogSummaryCache) {
    return catalogSummaryCache;
  }
  const promise = import('./data/catalog-summary.json').then(unwrapObject);
  catalogSummaryCache = promise;
  promise.catch(() => {
    if (catalogSummaryCache === promise) {
      catalogSummaryCache = null;
    }
  });
  return promise;
}

export function clearDataCache(): void {
  coreCache.clear();
  stackCache.clear();
  catalogSummaryCache = null;
}
