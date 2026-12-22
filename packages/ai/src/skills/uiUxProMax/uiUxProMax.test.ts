import type { PageSchema } from '@aigen-designer/types';

import type { AiToolExecutionContext } from '../../tools/toolRegistry';
import type { SyncStorageLike } from './types';

import { beforeEach, describe, expect, it } from 'vitest';

import { ComponentKnowledgeBase } from '../../context/componentKnowledge';
import { ToolRegistry } from '../../tools/toolRegistry';
import {
  AVAILABLE_DOMAINS,
  AVAILABLE_STACKS,
  BM25,
  clearBm25Cache,
  detectDomain,
  normalizeText,
  searchDomain,
  searchStack,
  tokenizeText,
} from './bm25';
import {
  clearDataCache,
  CORE_DATASET_NAMES,
  loadCatalogSummary,
  STACK_NAMES,
} from './dataLoader';
import {
  clearPersistedDesignSystems,
  contrastRatio,
  DARK_BACKGROUND_MAX_LUMINANCE,
  DESIGN_SYSTEM_STORAGE_KEY,
  DesignSystemGenerator,
  generateDesignSystem,
  loadPersistedDesignSystem,
  relativeLuminance,
  resolvePreviewLocale,
} from './designSystem';
import {
  ACTION_PREFIXES,
  ALLOWED_CONDITIONS,
  applyDecisionRules,
  CONDITION_SIGNALS,
  parseDecisionRules,
} from './reasoningContract';
import { createUiUxProMaxTools } from './tools';

function createMemoryStorage(): {
  data: Map<string, string>;
  storage: SyncStorageLike;
} {
  const data = new Map<string, string>();
  return {
    data,
    storage: {
      getItem: (key) => data.get(key) ?? null,
      removeItem: (key) => {
        data.delete(key);
      },
      setItem: (key, value) => {
        data.set(key, value);
      },
    },
  };
}

function createMockContext(): AiToolExecutionContext {
  const emptySchema: PageSchema = {
    canvas: { mode: 'desktop' },
    css: '',
    methods: {},
    reactiveRules: [],
    schemas: [],
    vars: {},
  };
  return {
    getOverview: () => ({
      canvasMode: 'edit',
      cssLength: 0,
      methodNames: [],
      nodeCount: 1,
      reactiveRuleCount: 0,
      rootId: 'root',
      selectedNode: null,
      varNames: [],
    }),
    getPageSchema: () => emptySchema,
    getSelectedNode: () => null,
    knowledgeBase: new ComponentKnowledgeBase(() => ({})),
    mode: 'ask',
    onUpdatePlan: () => undefined,
    signal: new AbortController().signal,
  };
}

describe('bM25 & normalization engine', () => {
  it('computes Okapi BM25 scores matching k1=1.5, b=0.75, log((N-df+0.5)/(df+0.5)+1)', () => {
    const bm25 = new BM25();
    const docs = [
      'SaaS analytics dashboard with KPI metrics and dark mode',
      'Minimalist portfolio photography showcase gallery',
      'E-commerce checkout cart payment experience',
    ];
    bm25.fit(docs);

    const ranked = bm25.score('dashboard analytics');
    expect(ranked[0][0]).toBe(0);
    expect(ranked[0][1]).toBeGreaterThan(ranked[1][1]);
    expect(ranked[1][1]).toBe(0);

    // Exact IDF formula check for unique term in 3-doc corpus
    const expectedIdf = Math.log((3 - 1 + 0.5) / (1 + 0.5) + 1);
    expect(bm25.idf.get('dashboard')).toBeCloseTo(expectedIdf, 6);
  });

  it('supports synonym expansion, Arabic diacritic stripping, and CJK unigrams/bigrams', () => {
    expect(normalizeText('e-commerce a11y dark-mode')).toContain('ecommerce');
    expect(normalizeText('e-commerce a11y dark-mode')).toContain(
      'accessibility',
    );
    expect(normalizeText('e-commerce a11y dark-mode')).toContain('dark');

    // Arabic diacritic stripping + synonym expansion
    expect(normalizeText('تَدَاوُل')).toContain('trading');
    expect(normalizeText('لَوْحَة تَحَكُّم')).toContain('dashboard');

    // Chinese synonym expansion
    expect(normalizeText('分析仪表盘')).toContain('dashboard');
    expect(normalizeText('電子商務')).toContain('ecommerce');

    // Raw CJK unigrams + bigrams for non-synonym Chinese words
    const tokens = tokenizeText('设计系统');
    expect(tokens).toContain('设');
    expect(tokens).toContain('计');
    expect(tokens).toContain('设计');
    expect(tokens).toContain('计系');
    expect(tokens).toContain('系统');
  });

  it('auto-detects domains across all 12 core domains including hex color bonus', () => {
    expect(AVAILABLE_DOMAINS).toHaveLength(12);
    expect(AVAILABLE_STACKS).toHaveLength(23);
    expect(CORE_DATASET_NAMES).toHaveLength(13);
    expect(STACK_NAMES).toHaveLength(23);

    expect(detectDomain('#2563EB').domain).toBe('color');
    expect(detectDomain('color palette semantic tokens').domain).toBe('color');
    expect(detectDomain('time series bar chart visualization').domain).toBe(
      'chart',
    );
    expect(detectDomain('font pairing heading body').domain).toBe('typography');
    expect(detectDomain('google font variable serif').domain).toBe(
      'google-fonts',
    );
    expect(detectDomain('scrolltrigger stagger parallax').domain).toBe('gsap');
    expect(detectDomain('svg icon phosphor').domain).toBe('icons');
    expect(detectDomain('wcag accessibility keyboard navigation').domain).toBe(
      'ux',
    );
    expect(detectDomain('landing page hero cta conversion').domain).toBe(
      'landing',
    );
    expect(detectDomain('glassmorphism dark mode ui style').domain).toBe(
      'style',
    );
  });
});

describe('reasoningContract', () => {
  it('exposes exact 36 allowed conditions and 4 action prefixes', () => {
    expect(Object.keys(CONDITION_SIGNALS)).toHaveLength(35);
    expect(ALLOWED_CONDITIONS.size).toBe(36);
    expect(ALLOWED_CONDITIONS.has('must_have')).toBe(true);
    expect([...ACTION_PREFIXES].sort()).toEqual([
      'constraint',
      'mode',
      'pattern',
      'style',
    ]);
  });

  it('rejects duplicate JSON keys, unknown conditions, and malformed actions', () => {
    expect(() =>
      parseDecisionRules(
        '{"must_have":["mode:dark"],"must_have":["mode:light"]}',
      ),
    ).toThrow(/duplicate decision-rule key/);

    expect(() => parseDecisionRules('{"if_unknown":["mode:dark"]}')).toThrow(
      /unknown decision-rule condition/,
    );

    expect(() => parseDecisionRules('{"must_have":["exec:rm-rf"]}')).toThrow(
      /unknown decision-rule action/,
    );

    expect(() => parseDecisionRules('{"must_have":["mode:sepia"]}')).toThrow(
      /mode action must be dark or light/,
    );

    expect(() =>
      parseDecisionRules('{"must_have":["style:Bad Space"]}'),
    ).toThrow(/invalid style action value/);

    expect(() =>
      parseDecisionRules('{"must_have":["mode:dark","mode:dark"]}'),
    ).toThrow(/duplicate actions/);
  });

  it('applies valid decision rules deterministically with audit trail', () => {
    const rules = parseDecisionRules(
      JSON.stringify({
        if_dashboard: [
          'style:data-dense-dashboard',
          'constraint:compact-spacing',
        ],
        if_data_heavy: ['constraint:tabular-nums'],
        if_luxury: ['mode:dark'],
        must_have: ['pattern:App Shell', 'constraint:high-contrast'],
      }),
    );

    const applied = applyDecisionRules(
      rules,
      'Enterprise analytics dashboard with large dataset',
    );
    expect(applied.styleIds).toEqual(['data-dense-dashboard']);
    expect(applied.constraints).toEqual([
      'compact-spacing',
      'tabular-nums',
      'high-contrast',
    ]);
    expect(applied.pattern).toBe('App Shell');
    expect(applied.mode).toBeNull();
    expect(applied.activated.map((a) => a.condition)).toEqual([
      'if_dashboard',
      'if_data_heavy',
      'must_have',
    ]);
  });
});

describe('live dataset searches (core domains + stacks)', () => {
  beforeEach(() => {
    clearBm25Cache();
    clearDataCache();
  });

  it('loads real catalog summary metadata', async () => {
    const summary = await loadCatalogSummary();
    expect(summary).toBeDefined();
    expect(typeof summary).toBe('object');
  });

  it('searches across style, color, typography, ux, chart, icons, and google-fonts', async () => {
    const styleRes = await searchDomain('minimalism swiss', {
      domain: 'style',
      maxResults: 3,
    });
    expect(styleRes.count).toBeGreaterThan(0);
    expect(
      styleRes.results.every((r) => (r.Status || 'active') === 'active'),
    ).toBe(true);

    // RTL filtering on style domain
    const rtlStyleRes = await searchDomain('minimalism dashboard', {
      domain: 'style',
      maxResults: 3,
      rtlLevel: 'full',
    });
    expect(rtlStyleRes.results.every((r) => r.rtl_level === 'full')).toBe(true);

    // Color domain + exact #RRGGBB fast path
    const colorRes = await searchDomain('fintech banking', {
      domain: 'color',
      maxResults: 3,
    });
    expect(colorRes.count).toBeGreaterThan(0);
    const sampleHex = colorRes.results[0].Primary;
    expect(sampleHex).toMatch(/^#[0-9A-F]{6}$/i);

    const hexRes = await searchDomain(sampleHex, {
      diagnostics: true,
      domain: 'color',
      maxResults: 3,
    });
    expect(hexRes.count).toBeGreaterThan(0);
    expect(hexRes.diagnostics?.reason).toBe('exact-color');

    const missHex = await searchDomain('#010203', {
      diagnostics: true,
      domain: 'color',
      maxResults: 3,
    });
    expect(missHex.diagnostics?.reason).toBe('no-exact-color');

    const typoRes = await searchDomain('editorial serif luxury', {
      domain: 'typography',
      maxResults: 2,
    });
    expect(typoRes.count).toBeGreaterThan(0);

    const uxRes = await searchDomain('accessibility keyboard focus', {
      domain: 'ux',
      maxResults: 3,
    });
    expect(uxRes.count).toBeGreaterThan(0);

    const chartRes = await searchDomain('time series trend', {
      domain: 'chart',
      maxResults: 3,
    });
    expect(chartRes.count).toBeGreaterThan(0);

    const iconRes = await searchDomain('navigation arrow menu', {
      domain: 'icons',
      maxResults: 3,
    });
    expect(iconRes.count).toBeGreaterThan(0);

    // Unsupported icon library guard (matches upstream core.py)
    const lucideRes = await searchDomain('lucide arrow', {
      diagnostics: true,
      domain: 'icons',
      maxResults: 3,
    });
    expect(lucideRes.count).toBe(0);
    expect(lucideRes.diagnostics?.reason).toBe('unsupported-library');

    const gfRes = await searchDomain('noto sans cjk', {
      domain: 'google-fonts',
      maxResults: 3,
    });
    expect(gfRes.count).toBeGreaterThan(0);
  });

  it('matches CJK queries via synonym bridging', async () => {
    const res = await searchDomain('分析仪表盘', {
      domain: 'product',
      maxResults: 3,
    });
    expect(res.count).toBeGreaterThan(0);
  });

  it('searches real stack guidelines for vue and html-tailwind', async () => {
    const vueRes = await searchStack('computed reactivity', 'vue', 3);
    expect(vueRes.stack).toBe('vue');
    expect(vueRes.count).toBeGreaterThan(0);

    const twRes = await searchStack('responsive flex grid', 'html-tailwind', 3);
    expect(twRes.stack).toBe('html-tailwind');
    expect(twRes.count).toBeGreaterThan(0);
  });
});

describe('designSystemGenerator & persistence', () => {
  beforeEach(() => {
    clearPersistedDesignSystems(null);
  });

  it('computes WCAG relative luminance and contrast ratio accurately', () => {
    expect(relativeLuminance('#FFFFFF')).toBeCloseTo(1, 4);
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 4);
    const darkLum = relativeLuminance('#0F172A');
    expect(darkLum).not.toBeNull();
    expect(darkLum ?? 1).toBeLessThan(DARK_BACKGROUND_MAX_LUMINANCE);
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 2);
    expect(contrastRatio('invalid', '#FFFFFF')).toBeNull();
  });

  it('generates design systems with dials, formats, and CJK locale detection', async () => {
    const generator = new DesignSystemGenerator();
    const ds = await generator.generate('SaaS analytics admin dashboard', {
      density: 8,
      motion: 5,
      projectName: 'OpsConsole',
      variance: 2,
    });

    expect(ds.projectName).toBe('OpsConsole');
    expect(ds.dials.density).toBe(8);
    expect(ds.dials.densityLabel).toBe('Dense / Dashboard');
    expect(ds.dials.motion).toBe(5);
    expect(ds.dials.variance).toBe(2);
    expect(ds.spacingScale).not.toBeNull();
    expect(ds.spacingScale?.md).toBe('8px');
    expect(Object.keys(ds.motionSnippet).length).toBeGreaterThan(0);
    expect(ds.sourceDerivations.pattern).toBe('app_shell');

    // Locale inference
    expect(resolvePreviewLocale('繁體中文電商網站')).toEqual({
      direction: 'ltr',
      lang: 'zh-Hant',
    });
    expect(resolvePreviewLocale('数据分析管理后台')).toEqual({
      direction: 'ltr',
      lang: 'zh-Hans',
    });
    expect(resolvePreviewLocale('لوحة تحكم')).toEqual({
      direction: 'rtl',
      lang: 'ar',
    });

    const mdOut = await generateDesignSystem('SaaS analytics dashboard', {
      density: 8,
      format: 'markdown',
      motion: 5,
      projectName: 'OpsConsole',
    });
    expect(mdOut.text).toContain('## Design System: OpsConsole');
    expect(mdOut.text).toContain('### Colors');

    const cssOut = await generateDesignSystem('SaaS analytics dashboard', {
      density: 8,
      format: 'css',
      projectName: 'OpsConsole',
    });
    expect(cssOut.text).toContain('/* === SEMANTIC === */');
    expect(cssOut.text).toContain('--color-primary:');
    expect(cssOut.text).toContain('--space-md: 8px;');

    const dtcgOut = await generateDesignSystem('SaaS analytics dashboard', {
      format: 'dtcg',
      projectName: 'OpsConsole',
    });
    const parsed = JSON.parse(dtcgOut.text) as Record<string, unknown>;
    expect(parsed.$schema).toBe('https://design-tokens.org/schema.json');
    expect(parsed.color).toBeDefined();
    expect(parsed.semantic).toBeDefined();

    const asciiOut = await generateDesignSystem('SaaS analytics dashboard', {
      format: 'ascii',
      projectName: 'OpsConsole',
    });
    expect(asciiOut.text).toContain('TARGET: OpsConsole');
  });

  it('persists Master + page overrides to localStorage and falls back to memory', async () => {
    const { data, storage } = createMemoryStorage();
    const first = await generateDesignSystem('Fintech dashboard', {
      page: 'overview',
      persist: true,
      projectName: 'FinApp',
      storage,
    });
    expect(first.persistence?.status).toBe('success');
    expect(first.persistence?.storageMode).toBe('localStorage');
    expect(data.has(DESIGN_SYSTEM_STORAGE_KEY)).toBe(true);

    const loaded = loadPersistedDesignSystem('FinApp', storage);
    expect(loaded?.master).toContain('Design System Master File');
    expect(loaded?.pages.overview).toContain('Overrides');

    // Without force, second call skips existing master & page
    const second = await generateDesignSystem('Fintech dashboard', {
      page: 'overview',
      persist: true,
      projectName: 'FinApp',
      storage,
    });
    expect(second.persistence?.status).toBe('skipped_exists');

    // Force overwrites cleanly
    const forced = await generateDesignSystem('Fintech dashboard', {
      force: true,
      page: 'overview',
      persist: true,
      projectName: 'FinApp',
      storage,
    });
    expect(forced.persistence?.status).toBe('success');

    // Graceful in-memory fallback when localStorage is absent
    const mem = await generateDesignSystem('Healthcare portal', {
      page: 'patients',
      persist: true,
      projectName: 'MedApp',
      storage: null,
    });
    expect(mem.persistence?.status).toBe('success');
    expect(mem.persistence?.storageMode).toBe('memory');
    expect(loadPersistedDesignSystem('MedApp', null)?.pages.patients).toContain(
      'Overrides',
    );
  });
});

describe('createUiUxProMaxTools()', () => {
  it('registers 2 read-only tools visible in both ask and agent modes', () => {
    const tools = createUiUxProMaxTools();
    expect(tools.map((t) => t.name)).toEqual([
      'ui_ux_search',
      'ui_ux_design_system',
    ]);
    for (const tool of tools) {
      expect(tool.domain).toBe('skill');
      expect(tool.riskLevel).toBe('read');
    }

    const registry = new ToolRegistry();
    registry.registerAll(tools);
    expect(registry.toProviderTools('ask').map((t) => t.name)).toEqual([
      'ui_ux_search',
      'ui_ux_design_system',
    ]);
    expect(registry.toProviderTools('agent').map((t) => t.name)).toEqual([
      'ui_ux_search',
      'ui_ux_design_system',
    ]);
  });

  it('validates arguments and returns outputs strictly under 11,500 chars', async () => {
    const [searchTool, dsTool] = createUiUxProMaxTools();
    const ctx = createMockContext();

    // Validation guards
    expect((await searchTool.execute({ query: '' }, ctx)).ok).toBe(false);
    expect(
      (
        await searchTool.execute(
          { domain: 'style', query: 'grid', stack: 'vue' },
          ctx,
        )
      ).ok,
    ).toBe(false);
    expect(
      (await searchTool.execute({ query: 'grid', stack: 'unknown' }, ctx)).ok,
    ).toBe(false);
    expect(
      (await dsTool.execute({ format: 'yaml', query: 'saas' }, ctx)).ok,
    ).toBe(false);

    // Search outputs (auto, domain, stack)
    const autoSearch = await searchTool.execute(
      { maxResults: 5, query: 'minimalism dark mode dashboard' },
      ctx,
    );
    expect(autoSearch.ok).toBe(true);
    expect(JSON.stringify(autoSearch.data).length).toBeLessThan(11_500);

    const stackSearch = await searchTool.execute(
      { maxResults: 5, query: 'computed props reactive', stack: 'vue' },
      ctx,
    );
    expect(stackSearch.ok).toBe(true);
    expect(JSON.stringify(stackSearch.data).length).toBeLessThan(11_500);

    // Design system outputs across all formats
    for (const format of ['markdown', 'css', 'dtcg', 'ascii'] as const) {
      const dsRes = await dsTool.execute(
        {
          density: 7,
          format,
          motion: 6,
          projectName: 'DemoApp',
          query: 'SaaS analytics dashboard',
          variance: 5,
        },
        ctx,
      );
      expect(dsRes.ok).toBe(true);
      expect(JSON.stringify(dsRes.data).length).toBeLessThan(11_500);
    }
  });
});
