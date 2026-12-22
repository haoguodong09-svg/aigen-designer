import type {
  DataRow,
  DesignDialsState,
  DesignSystemColors,
  DesignSystemFormat,
  DesignSystemPersistenceResult,
  DesignSystemResult,
  DesignTokensDocument,
  DialInfo,
  GenerateDesignSystemOptions,
  GenerateDesignSystemOutput,
  PersistedDesignSystemStore,
  PersistedProjectDesignSystem,
  SyncStorageLike,
} from './types';

import { searchDomain } from './bm25';
import { loadDataset } from './dataLoader';
import { applyDecisionRules, parseDecisionRules } from './reasoningContract';

// ============ CONFIGURATION ============
export const DESIGN_SYSTEM_STORAGE_KEY = 'aigen-ui-ux-design-system-v1';
const DESIGN_SYSTEM_STORAGE_VERSION = 1;
const MAX_SLUG_LENGTH = 80;
const BOX_WIDTH = 90;

export const SEARCH_CONFIG = {
  color: { maxResults: 5 },
  landing: { maxResults: 2 },
  product: { maxResults: 1 },
  style: { maxResults: 3 },
  typography: { maxResults: 2 },
} as const;

export const SEMANTIC_COLOR_ENTRIES: ReadonlyArray<
  readonly [label: string, key: keyof DesignSystemColors, cssVar: string]
> = [
  ['Primary', 'primary', '--color-primary'],
  ['On Primary', 'onPrimary', '--color-on-primary'],
  ['Secondary', 'secondary', '--color-secondary'],
  ['On Secondary', 'onSecondary', '--color-on-secondary'],
  ['Accent/CTA', 'accent', '--color-accent'],
  ['On Accent/CTA', 'onAccent', '--color-on-accent'],
  ['Background', 'background', '--color-background'],
  ['Foreground', 'foreground', '--color-foreground'],
  ['Card', 'card', '--color-card'],
  ['Card Foreground', 'cardForeground', '--color-card-foreground'],
  ['Muted', 'muted', '--color-muted'],
  ['Muted Foreground', 'mutedForeground', '--color-muted-foreground'],
  ['Border', 'border', '--color-border'],
  ['Destructive', 'destructive', '--color-destructive'],
  ['On Destructive', 'onDestructive', '--color-on-destructive'],
  ['Ring', 'ring', '--color-ring'],
];

export const DIAL_TIERS = {
  density: [
    {
      hi: 3,
      label: 'Spacious',
      lo: 1,
      spacing: {
        '2xl': '64px',
        '3xl': '96px',
        lg: '32px',
        md: '24px',
        sm: '8px',
        xl: '48px',
        xs: '4px',
      },
    },
    {
      hi: 7,
      label: 'Standard',
      lo: 4,
      spacing: {
        '2xl': '48px',
        '3xl': '64px',
        lg: '24px',
        md: '16px',
        sm: '8px',
        xl: '32px',
        xs: '4px',
      },
    },
    {
      hi: 10,
      label: 'Dense / Dashboard',
      lo: 8,
      spacing: {
        '2xl': '24px',
        '3xl': '32px',
        lg: '12px',
        md: '8px',
        sm: '4px',
        xl: '16px',
        xs: '2px',
      },
    },
  ],
  motion: [
    { hi: 3, label: 'Subtle', lo: 1, tier: 'Subtle' },
    { hi: 7, label: 'Standard', lo: 4, tier: 'Standard' },
    { hi: 10, label: 'Complex', lo: 8, tier: 'Complex' },
  ],
  variance: [
    {
      hi: 3,
      label: 'Centered / Minimal',
      lo: 1,
      styleKeywords: [
        'Minimalism',
        'Exaggerated Minimalism',
        'centered',
        'symmetric',
        'grid-based',
      ],
    },
    {
      hi: 7,
      label: 'Balanced / Modern',
      lo: 4,
      styleKeywords: ['modern', 'structured', 'balanced'],
    },
    {
      hi: 10,
      label: 'Bold / Asymmetric',
      lo: 8,
      styleKeywords: ['Brutalism', 'Bento Grids', 'asymmetric', 'experimental'],
    },
  ],
} as const;

// ============ LOCALE INFERENCE ============
const RTL_LANGUAGES = new Set(['ar', 'fa', 'he', 'ps', 'ur', 'yi']);
const HAN_RE = /[\u3400-\u4DBF\u4E00-\u9FFF]/;
const KANA_HANGUL_RE = /[\u3040-\u30FF\uAC00-\uD7AF]/;
const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const HEBREW_CHAR_RE = /[\u0590-\u05FF]/;

const HANS_RAW =
  '们这个网页设计数据医疗电务应开关员级东车门问间时会对说经济产业实现发动学习书语读写图标颜体买卖货购单订预约银统视频戏乐爱导仪盘录户册码钱价报赛运农资讯号线络机构际联简为与么从进选择项题头显状态览浏链层类别处认证权隐护账结馆饭宾剧场画风洁质专职区块历诊费广亲';
const HANT_RAW =
  '們這個網頁設計數據醫療電務應開關員級東車門問間時會對說經濟產業實現發動學習書語讀寫圖標顏體買賣貨購單訂預約銀統視頻戲樂愛導儀盤錄戶冊碼錢價報賽運農資訊號線絡機構際聯簡為與麼從進選擇項題頭顯狀態覽瀏鏈層類別處認證權隱護賬結館飯賓劇場畫風潔質專職區塊歷診費廣親';

const HANS_ONLY_CHARS = new Set(
  [...HANS_RAW].filter((ch) => !HANT_RAW.includes(ch)),
);
const HANT_ONLY_CHARS = new Set(
  [...HANT_RAW].filter((ch) => !HANS_RAW.includes(ch)),
);

const CHINESE_TYPOGRAPHY: Record<'hans' | 'hant', string> = {
  hans: 'Chinese Simplified',
  hant: 'Chinese Traditional',
};

function inferChineseLang(text: string): null | string {
  const source = String(text ?? '');
  if (!HAN_RE.test(source) || KANA_HANGUL_RE.test(source)) return null;
  let hant = 0;
  let hans = 0;
  for (const ch of source) {
    if (HANT_ONLY_CHARS.has(ch)) hant += 1;
    else if (HANS_ONLY_CHARS.has(ch)) hans += 1;
  }
  if (hant > hans) return 'zh-Hant';
  if (hans > hant) return 'zh-Hans';
  return 'zh';
}

function chineseScript(lang: string): 'hans' | 'hant' | null {
  const parts = String(lang ?? '')
    .replaceAll('_', '-')
    .split('-')
    .map((p) => p.toLowerCase())
    .filter(Boolean);
  if (parts.length === 0 || parts[0] !== 'zh') return null;
  const rest = parts.slice(1);
  if (
    rest.includes('hant') ||
    rest.some((p) => p === 'tw' || p === 'hk' || p === 'mo')
  ) {
    return 'hant';
  }
  if (
    rest.includes('hans') ||
    rest.some((p) => p === 'cn' || p === 'sg' || p === 'my')
  ) {
    return 'hans';
  }
  return null;
}

export function resolvePreviewLocale(
  text: string,
  lang?: string,
  direction?: 'ltr' | 'rtl',
): { direction: 'ltr' | 'rtl'; lang: string } {
  const normalizedLang =
    lang === undefined ? '' : String(lang).trim().replaceAll('_', '-');
  if (normalizedLang) {
    const primarySubtag = normalizedLang.split('-')[0].toLowerCase();
    const defaultDir: 'ltr' | 'rtl' = RTL_LANGUAGES.has(primarySubtag)
      ? 'rtl'
      : 'ltr';
    return { direction: direction ?? defaultDir, lang: normalizedLang };
  }
  if (ARABIC_CHAR_RE.test(text)) {
    return { direction: direction ?? 'rtl', lang: 'ar' };
  }
  if (HEBREW_CHAR_RE.test(text)) {
    return { direction: direction ?? 'rtl', lang: 'he' };
  }
  const zh = inferChineseLang(text);
  if (zh) return { direction: direction ?? 'ltr', lang: zh };
  return { direction: direction ?? 'ltr', lang: 'en' };
}

function resolveDial(
  dialName: keyof typeof DIAL_TIERS,
  value: number | undefined,
): DialInfo | null {
  if (value === undefined || value === null || !Number.isFinite(value)) {
    return null;
  }
  const clamped = Math.max(1, Math.min(10, Math.round(value)));
  for (const tier of DIAL_TIERS[dialName]) {
    if (clamped >= tier.lo && clamped <= tier.hi) {
      return {
        label: tier.label,
        spacing: 'spacing' in tier ? { ...tier.spacing } : undefined,
        styleKeywords:
          'styleKeywords' in tier ? [...tier.styleKeywords] : undefined,
        tier: 'tier' in tier ? tier.tier : undefined,
        value: clamped,
      };
    }
  }
  return null;
}

// ============ DENSE / INTERNAL APP-SHELL COHERENCE ============
const HIGH_DENSITY_THRESHOLD = 7;

const INTERNAL_TOOL_QUERY_MARKERS = [
  'admin',
  'back-office',
  'back office',
  'backoffice',
  'operations',
  'dispatch',
  'erp',
  'internal tool',
  'console',
  'workbench',
  'control panel',
] as const;

const LANDING_QUERY_MARKERS = [
  'landing',
  'landing page',
  'marketing',
  'homepage',
  'home page',
  'waitlist',
  'coming soon',
] as const;

const BLUR_HEAVY_STYLE_MARKERS = [
  'glassmorphism',
  'liquid glass',
  'spatial ui',
  'frosted glass',
  'backdrop blur',
  'backdrop-blur',
  'optical glass',
] as const;

const DENSE_APP_STYLE_PRIORITY = [
  'Data-Dense Dashboard',
  'Flat Design',
  'Minimalism & Swiss Style',
  'Real-Time Monitoring',
] as const;

const LANDING_PATTERN_MARKERS = [
  'landing',
  'hero',
  'cta',
  'conversion',
  'funnel',
  'waitlist',
  'lead magnet',
  'webinar',
  'pricing',
] as const;

const APP_SHELL_PATTERN: DataRow = {
  'Color Strategy':
    'High-contrast neutral surfaces, crisp 1px borders, semantic status badges',
  'Conversion Optimization':
    'Internal application workflow — optimize for scan speed, keyboard navigation, and data density rather than marketing conversion.',
  'Pattern Name': 'App Shell (Sidebar + Filterable Data Table + Detail Panel)',
  'Primary CTA Placement':
    'Toolbar action buttons (no marketing hero or trial CTA)',
  'Section Order':
    'Sidebar / Top Navigation > Filter & Search Bar > KPI / Status Strip > Primary Data Table > Detail Panel',
};

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

function matchesPhrase(text: string, markers: readonly string[]): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  return markers.some((marker) =>
    new RegExp(`\\b${escapeRegExp(marker)}\\b`).test(lower),
  );
}

function queryWantsAppShell(query: string, density: null | number): boolean {
  if (density !== null && density >= HIGH_DENSITY_THRESHOLD) return true;
  if (matchesPhrase(query, LANDING_QUERY_MARKERS)) return false;
  return matchesPhrase(query, INTERNAL_TOOL_QUERY_MARKERS);
}

function styleIsBlurHeavy(style: DataRow | undefined): boolean {
  if (!style) return false;
  const haystack = [
    style['Style Category'],
    style['Style ID'],
    style.Keywords,
    style['Effects & Animation'],
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return BLUR_HEAVY_STYLE_MARKERS.some((marker) => haystack.includes(marker));
}

function patternIsLanding(patternRow: DataRow, fallbackName = ''): boolean {
  const haystack =
    `${patternRow['Pattern Name'] ?? fallbackName} ${patternRow['Section Order'] ?? ''}`.toLowerCase();
  return LANDING_PATTERN_MARKERS.some((marker) => haystack.includes(marker));
}

function collectDialConflicts(
  densityInfo: DialInfo | null,
  style: DataRow,
): string[] {
  const conflicts: string[] = [];
  if (
    densityInfo &&
    densityInfo.value >= HIGH_DENSITY_THRESHOLD &&
    styleIsBlurHeavy(style)
  ) {
    const styleName = style['Style Category'] || 'selected style';
    conflicts.push(
      `Density ${densityInfo.value}/10 (${densityInfo.label}) conflicts with blur-heavy style '${styleName}'; prefer opaque surfaces and crisp 1px borders on dense tables.`,
    );
  }
  return conflicts;
}

// ============ COLOR MODE & WCAG CONTRAST ============
const DARK_PRIMARY_MARKERS = [
  'dark mode primary',
  'dark primary',
  'dark-only',
  'dark only',
  'dark preferred',
  'dark focused',
  'dark-first',
  'dark rich',
  'light mode only as exception',
] as const;

const DARK_QUERY_MARKERS = [
  'dark mode',
  'dark theme',
  'dark ui',
  'dark-mode',
  'darkmode',
  'night mode',
  'midnight',
  'oled',
  'amoled',
] as const;

const THEME_QUERY_RE =
  /\b(?:(?<negated>no|not|without|avoid)\s+(?:(?:use|using|a)\s+)?)?(?:(?<light>light[\s-]+(?:modes?|themes?|ui))|dark[\s-]*(?:modes?|themes?|ui)|night[\s-]+mode)\b/gi;

const DARK_ANTI_PATTERN_MARKERS = ['dark mode', 'dark modes', 'dark theme'];
const LIGHT_DEFAULT_ANTI_PATTERNS = new Set([
  'light mode',
  'light mode by default',
  'light mode default',
]);

export const DARK_BACKGROUND_MAX_LUMINANCE = 0.18;

/**
 * WCAG relative luminance of a `#RGB` or `#RRGGBB` hex string, or `null` if invalid.
 */
export function relativeLuminance(hexColor: string): null | number {
  if (!hexColor) return null;
  let value = hexColor.trim().replace(/^#/, '');
  if (value.length === 3) {
    value = [...value].map((c) => c + c).join('');
  }
  if (!/^[0-9a-f]{6}$/i.test(value)) return null;
  const channels = [0, 2, 4].map(
    (idx) => Number.parseInt(value.slice(idx, idx + 2), 16) / 255,
  );
  const linear = channels.map((c) =>
    c <= 0.040_45 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

/**
 * WCAG contrast ratio between two hex colors, or `null` if either is invalid.
 */
export function contrastRatio(first: string, second: string): null | number {
  const firstLum = relativeLuminance(first);
  const secondLum = relativeLuminance(second);
  if (firstLum === null || secondLum === null) return null;
  const lighter = Math.max(firstLum, secondLum);
  const darker = Math.min(firstLum, secondLum);
  return (lighter + 0.05) / (darker + 0.05);
}

function paletteIsDark(palette: DataRow | undefined): boolean {
  const lum = relativeLuminance(palette?.Background ?? '');
  return lum !== null && lum < DARK_BACKGROUND_MAX_LUMINANCE;
}

function styleIsDarkPrimary(style: DataRow | undefined): boolean {
  if (!style) return false;
  const preferredMode = (style['Preferred Mode'] ?? '').trim().toLowerCase();
  if (preferredMode === 'dark' || preferredMode === 'light') {
    return preferredMode === 'dark';
  }
  if (
    style['Light Mode ✓'] === 'not-recommended' &&
    style['Dark Mode ✓'] === 'supported'
  ) {
    return true;
  }
  const declared =
    `${style['Light Mode ✓'] ?? ''} ${style['Dark Mode ✓'] ?? ''}`.toLowerCase();
  return DARK_PRIMARY_MARKERS.some((marker) => declared.includes(marker));
}

function stripNegatedDark(query: string): string {
  if (!query) return query;
  const replaced = query.replaceAll(
    THEME_QUERY_RE,
    (match, negated: string | undefined, light: string | undefined) =>
      negated && !light ? ' ' : match,
  );
  return replaced.replaceAll(/\s+/g, ' ').trim();
}

function queryWantsDark(query: string): boolean {
  const lowered = stripNegatedDark(query ?? '').toLowerCase();
  return DARK_QUERY_MARKERS.some((marker) =>
    new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(marker)}`, 'u').test(
      lowered,
    ),
  );
}

function lightModeSearchQuery(query = ''): null | string {
  const source = query;
  const requests: Array<{ isLight: boolean }> = [];
  for (const match of source.matchAll(THEME_QUERY_RE)) {
    const groups = match.groups;
    if (!groups?.negated) {
      requests.push({ isLight: Boolean(groups?.light) });
    }
  }
  if (requests.length === 0 || requests.some((r) => !r.isLight)) {
    return null;
  }
  return source.replaceAll(THEME_QUERY_RE, ' ').replaceAll(/\s+/g, ' ').trim();
}

function styleSuitsLightMode(style: DataRow): boolean {
  return (
    !styleIsDarkPrimary(style) && style['Light Mode ✓'] !== 'not-recommended'
  );
}

function resolveColorMode(query: string, style: DataRow): 'dark' | 'light' {
  return queryWantsDark(query) || styleIsDarkPrimary(style) ? 'dark' : 'light';
}

function deriveDarkPalette(palette: DataRow): DataRow {
  const background = '#0F172A';
  const ringCandidates = [
    palette.Ring,
    palette.Accent,
    palette.Primary,
    '#60A5FA',
  ];
  const ring =
    ringCandidates.find(
      (candidate) =>
        candidate && (contrastRatio(candidate, background) ?? 0) >= 3,
    ) ?? '#60A5FA';
  return {
    ...palette,
    _modeDerivation: 'derived-dark',
    Background: background,
    Border: '#334155',
    Card: '#111827',
    'Card Foreground': '#F8FAFC',
    Foreground: '#F8FAFC',
    Muted: '#1E293B',
    'Muted Foreground': '#CBD5E1',
    Ring: ring,
  };
}

function deriveLightPalette(palette: DataRow): DataRow {
  return {
    ...palette,
    _modeDerivation: 'derived-light',
    Background: '#F8FAFC',
    Border: '#CBD5E1',
    Card: '#FFFFFF',
    'Card Foreground': '#0F172A',
    Foreground: '#0F172A',
    Muted: '#E2E8F0',
    'Muted Foreground': '#334155',
    Notes: "Light surfaces with the product palette's accent colors",
    Ring: '#2563EB',
  };
}

function selectPaletteForMode(
  palettes: DataRow[],
  mode: 'dark' | 'light',
  category: string,
  explicitLight: boolean,
): DataRow {
  if (palettes.length === 0) return {};
  const categoryPalette = palettes.find((p) => p['Product Type'] === category);
  if (explicitLight) {
    const palette =
      categoryPalette ?? palettes.find((p) => !paletteIsDark(p)) ?? palettes[0];
    return paletteIsDark(palette) ? deriveLightPalette(palette) : palette;
  }
  if (categoryPalette) {
    if (mode === 'dark' && !paletteIsDark(categoryPalette)) {
      return deriveDarkPalette(categoryPalette);
    }
    return categoryPalette;
  }
  if (mode === 'dark') {
    const dark = palettes.find((p) => paletteIsDark(p));
    if (dark) return dark;
  }
  return palettes[0];
}

function filterAntiPatternsForMode(
  antiPatterns: string,
  mode: 'dark' | 'light',
  explicitLight: boolean,
): string {
  if (!antiPatterns) return '';
  if (explicitLight) {
    return antiPatterns
      .split('+')
      .map((clause) => clause.trim())
      .filter(
        (clause) =>
          clause && !LIGHT_DEFAULT_ANTI_PATTERNS.has(clause.toLowerCase()),
      )
      .join(' + ');
  }
  if (mode !== 'dark') return antiPatterns;
  return antiPatterns
    .split('+')
    .map((clause) => clause.trim())
    .filter(
      (clause) =>
        clause &&
        !DARK_ANTI_PATTERN_MARKERS.some((marker) =>
          clause.toLowerCase().includes(marker),
        ),
    )
    .join(' + ');
}

function modeSupportLabels(
  style: DesignSystemResult['style'],
  antiPatterns: string,
): { dark: string; light: string } {
  const light = style.lightMode;
  let dark = style.darkMode;
  const avoidsDark = DARK_ANTI_PATTERN_MARKERS.some((marker) =>
    antiPatterns.toLowerCase().includes(marker),
  );
  if (dark && dark !== 'not-recommended' && avoidsDark) {
    dark = `${dark}, but avoid for this product`;
  }
  return { dark, light };
}

// ============ DESIGN SYSTEM GENERATOR ============
interface ReasoningState {
  activatedRules: DesignSystemResult['activatedRules'];
  antiPatterns: string;
  colorMood: string;
  constraints: string[];
  decisionRules: DesignSystemResult['decisionRules'];
  isDefault: boolean;
  keyEffects: string;
  pattern: string;
  preferredMode: 'dark' | 'light' | null;
  severity: string;
  stylePriority: string[];
  typographyMood: string;
}

export class DesignSystemGenerator {
  private initialized = false;
  private landingLookup = new Map<string, DataRow>();
  private reasoningData: DataRow[] = [];
  private styleData: DataRow[] = [];
  private styleLookup = new Map<string, DataRow>();
  private typographyData: DataRow[] = [];

  async generate(
    query: string,
    options: Omit<
      GenerateDesignSystemOptions,
      'force' | 'format' | 'page' | 'persist' | 'storage'
    > = {},
  ): Promise<DesignSystemResult> {
    await this.ensureInitialized();

    const varianceInfo = resolveDial('variance', options.variance);
    const motionInfo = resolveDial('motion', options.motion);
    const densityInfo = resolveDial('density', options.density);
    const lightQuery = lightModeSearchQuery(query);
    const explicitLight = lightQuery !== null;
    const effectiveQuery = explicitLight ? lightQuery : stripNegatedDark(query);

    const productResult = await searchDomain(effectiveQuery, {
      domain: 'product',
      maxResults: SEARCH_CONFIG.product.maxResults,
    });
    const category = productResult.results[0]?.['Product Type'] ?? 'General';

    const reasoning = this.applyReasoning(category, query);
    let effectiveStylePriority = [...reasoning.stylePriority];
    if (varianceInfo?.styleKeywords) {
      effectiveStylePriority = [
        ...varianceInfo.styleKeywords,
        ...effectiveStylePriority,
      ];
    }

    const densityValue = densityInfo?.value ?? null;
    const denseAppMode = queryWantsAppShell(query, densityValue);
    if (denseAppMode) {
      const filteredPriority = effectiveStylePriority.filter((kw) => {
        const resolved = this.resolveStyle(kw);
        return !styleIsBlurHeavy(
          Object.keys(resolved).length > 0
            ? resolved
            : { 'Style Category': kw },
        );
      });
      effectiveStylePriority = [
        ...filteredPriority,
        ...DENSE_APP_STYLE_PRIORITY,
      ];
    }
    if (explicitLight) {
      effectiveStylePriority = effectiveStylePriority.filter((kw) =>
        styleSuitsLightMode(this.resolveStyle(kw)),
      );
    }

    const multi = await this.multiDomainSearch(
      effectiveQuery,
      category,
      reasoning,
      effectiveStylePriority,
    );

    let styleResults = multi.style;
    if (explicitLight) {
      styleResults = styleResults.filter((s) => styleSuitsLightMode(s));
      if (styleResults.length === 0) {
        const fallback = this.resolveStyle('minimalism-and-swiss-style');
        if (Object.keys(fallback).length > 0) styleResults = [fallback];
      }
    }

    const bestStyle = this.selectBestMatch(
      styleResults,
      effectiveStylePriority,
      denseAppMode,
    );

    const colorMode: 'dark' | 'light' = explicitLight
      ? 'light'
      : (reasoning.preferredMode ?? resolveColorMode(query, bestStyle));
    const bestColor = selectPaletteForMode(
      multi.color,
      colorMode,
      category,
      explicitLight,
    );

    let bestTypography = multi.typography[0] ?? {};
    let locale = resolvePreviewLocale(query, options.lang);
    if (
      !options.lang?.trim() &&
      !options.uiDirection &&
      locale.lang === 'en' &&
      options.projectName
    ) {
      locale = resolvePreviewLocale(options.projectName);
    }
    const zhScript = chineseScript(locale.lang);
    if (zhScript) {
      const cjkRow = this.typographyRow(CHINESE_TYPOGRAPHY[zhScript]);
      if (Object.keys(cjkRow).length > 0) {
        bestTypography = cjkRow;
      }
    }

    const bestLanding =
      multi.landing.find((row) => row['Pattern Name'] === reasoning.pattern) ??
      multi.landing[0] ??
      {};
    let resolvedPattern = bestLanding;
    let patternDerivation: null | string = null;
    if (denseAppMode && patternIsLanding(bestLanding, reasoning.pattern)) {
      resolvedPattern = APP_SHELL_PATTERN;
      patternDerivation = 'app_shell';
    }

    const dialConflicts = collectDialConflicts(densityInfo, bestStyle);

    let motionSnippet: DataRow = {};
    if (motionInfo?.tier) {
      const motionRes = await searchDomain(`${query} ${motionInfo.tier}`, {
        domain: 'gsap',
        maxResults: 5,
      });
      const tiered = motionRes.results.find(
        (m) => m['Intensity Tier'] === motionInfo.tier,
      );
      motionSnippet = tiered ?? motionRes.results[0] ?? {};
    }

    const styleEffects = bestStyle['Effects & Animation'] ?? '';
    const combinedEffects = styleEffects || reasoning.keyEffects;
    const effectiveDirection = options.direction ?? locale.direction;
    const effectiveUiDirection = options.uiDirection ?? effectiveDirection;

    const dials: DesignDialsState = {
      density: densityInfo?.value ?? null,
      densityLabel: densityInfo?.label ?? null,
      motion: motionInfo?.value ?? null,
      motionLabel: motionInfo?.label ?? null,
      variance: varianceInfo?.value ?? null,
      varianceLabel: varianceInfo?.label ?? null,
    };

    return {
      activatedRules: reasoning.activatedRules,
      antiPatterns: filterAntiPatternsForMode(
        reasoning.antiPatterns,
        colorMode,
        explicitLight,
      ),
      category,
      colorMode,
      colors: {
        accent: bestColor.Accent || '#F97316',
        background: bestColor.Background || '#F8FAFC',
        border: bestColor.Border ?? '',
        card: bestColor.Card ?? '',
        cardForeground: bestColor['Card Foreground'] ?? '',
        cta: bestColor.Accent || '#F97316',
        destructive: bestColor.Destructive ?? '',
        foreground: bestColor.Foreground || '#1E293B',
        muted: bestColor.Muted ?? '',
        mutedForeground: bestColor['Muted Foreground'] ?? '',
        notes: bestColor.Notes ?? '',
        onAccent: bestColor['On Accent'] ?? '',
        onCta: bestColor['On Accent'] ?? '',
        onDestructive: bestColor['On Destructive'] ?? '',
        onPrimary: bestColor['On Primary'] ?? '',
        onSecondary: bestColor['On Secondary'] ?? '',
        primary: bestColor.Primary || '#2563EB',
        ring: bestColor.Ring ?? '',
        secondary: bestColor.Secondary || '#3B82F6',
        text: bestColor.Foreground || '#1E293B',
      },
      constraints: reasoning.constraints,
      decisionRules: reasoning.decisionRules,
      dialConflicts,
      dials,
      direction: effectiveDirection,
      keyEffects: combinedEffects,
      lang: locale.lang,
      motionSnippet,
      pattern: {
        colorStrategy: resolvedPattern['Color Strategy'] ?? '',
        conversion: resolvedPattern['Conversion Optimization'] ?? '',
        ctaPlacement: resolvedPattern['Primary CTA Placement'] || 'Above fold',
        name:
          resolvedPattern['Pattern Name'] ||
          reasoning.pattern ||
          'Hero + Features + CTA',
        sections: resolvedPattern['Section Order'] || 'Hero > Features > CTA',
      },
      projectName: options.projectName || query.toUpperCase(),
      reasoningDefault: reasoning.isDefault,
      severity: reasoning.severity,
      sourceDerivations: {
        colorMode: bestColor._modeDerivation ?? null,
        pattern: patternDerivation,
      },
      sourceIdentities: {
        color: bestColor['Product Type'] ?? null,
        landing: bestLanding['Pattern Name'] ?? null,
        product: productResult.results.length > 0 ? category : null,
        reasoning: reasoning.isDefault ? null : category,
        style: bestStyle['Style ID'] || bestStyle['Style Category'] || null,
        typography: bestTypography['Font Pairing Name'] ?? null,
      },
      spacingScale: densityInfo?.spacing ?? null,
      style: {
        accessibility: bestStyle.Accessibility ?? '',
        bestFor: bestStyle['Best For'] ?? '',
        darkMode: bestStyle['Dark Mode ✓'] ?? '',
        effects: styleEffects,
        id: bestStyle['Style ID'] || 'minimalism-and-swiss-style',
        keywords: bestStyle.Keywords ?? '',
        lightMode: bestStyle['Light Mode ✓'] ?? '',
        name: bestStyle['Style Category'] || 'Minimalism',
        performance: bestStyle.Performance ?? '',
        type: bestStyle.Type || 'General',
      },
      typography: {
        bestFor: bestTypography['Best For'] ?? '',
        body: bestTypography['Body Font'] || 'Inter',
        category: bestTypography.Category ?? '',
        cssImport: bestTypography['CSS Import'] ?? '',
        googleFontsUrl: bestTypography['Google Fonts URL'] ?? '',
        heading: bestTypography['Heading Font'] || 'Inter',
        mood: bestTypography['Mood/Style Keywords'] || reasoning.typographyMood,
        tailwindConfig: bestTypography['Tailwind Config'] ?? '',
      },
      uiDirection: effectiveUiDirection,
    };
  }

  private applyReasoning(category: string, query: string): ReasoningState {
    const rule = this.findReasoningRule(category);
    if (!rule) {
      return {
        activatedRules: [],
        antiPatterns: '',
        colorMood: 'Professional',
        constraints: [],
        decisionRules: {},
        isDefault: true,
        keyEffects: 'Subtle hover transitions',
        pattern: 'Hero + Features + CTA',
        preferredMode: null,
        severity: 'MEDIUM',
        stylePriority: ['Minimalism', 'Flat Design'],
        typographyMood: 'Clean',
      };
    }

    const decisionRules = parseDecisionRules(rule.Decision_Rules || '{}');
    const applied = applyDecisionRules(decisionRules, query);
    const stylePriority = (rule.Style_Priority ?? '')
      .split('+')
      .map((s) => s.trim())
      .filter(Boolean);
    const appliedStyleNames = applied.styleIds.map(
      (styleId) => this.resolveStyle(styleId)['Style Category'] || styleId,
    );

    return {
      activatedRules: applied.activated,
      antiPatterns: rule.Anti_Patterns ?? '',
      colorMood: rule.Color_Mood ?? '',
      constraints: applied.constraints,
      decisionRules,
      isDefault: false,
      keyEffects: rule.Key_Effects ?? '',
      pattern: applied.pattern ?? (rule.Recommended_Pattern || ''),
      preferredMode: applied.mode,
      severity: rule.Severity || 'MEDIUM',
      stylePriority: [...appliedStyleNames, ...stylePriority],
      typographyMood: rule.Typography_Mood ?? '',
    };
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    const [reasoning, styles, landing, typography] = await Promise.all([
      loadDataset('ui-reasoning'),
      loadDataset('styles'),
      loadDataset('landing'),
      loadDataset('typography'),
    ]);
    this.reasoningData = reasoning;
    this.styleData = styles;
    this.typographyData = typography;

    this.styleLookup.clear();
    for (const style of styles) {
      const keys = [
        style['Style ID'] ?? '',
        style['Style Category'] ?? '',
        ...(style.Aliases ?? '').split('|'),
      ];
      for (const key of keys) {
        const trimmed = key.trim().toLowerCase();
        if (trimmed) this.styleLookup.set(trimmed, style);
      }
    }

    this.landingLookup.clear();
    for (const row of landing) {
      const keys = [
        row['Pattern ID'] ?? '',
        row['Pattern Name'] ?? '',
        ...(row.Aliases ?? '').split('|'),
      ];
      for (const key of keys) {
        const trimmed = key.trim().toLowerCase();
        if (trimmed) this.landingLookup.set(trimmed, row);
      }
    }
    this.initialized = true;
  }

  private findReasoningRule(category: string): DataRow | undefined {
    const target = category.trim().toLowerCase();
    return this.reasoningData.find(
      (rule) => (rule.UI_Category ?? '').trim().toLowerCase() === target,
    );
  }

  private async multiDomainSearch(
    query: string,
    category: string,
    reasoning: ReasoningState,
    stylePriority: string[],
  ): Promise<{
    color: DataRow[];
    landing: DataRow[];
    style: DataRow[];
    typography: DataRow[];
  }> {
    const constraints = reasoning.constraints
      .map((item) => item.replaceAll('-', ' '))
      .join(' ');
    const resolvedQuery = [query, category, constraints]
      .filter(Boolean)
      .join(' ');

    const styleQuery =
      stylePriority.length > 0
        ? `${resolvedQuery} ${stylePriority.slice(0, 2).join(' ')}`
        : resolvedQuery;
    const colorQuery = `${reasoning.colorMood} ${resolvedQuery}`.trim();
    const pattern = reasoning.pattern;
    const landingQuery = this.landingLookup.has(pattern.toLowerCase())
      ? pattern
      : `${pattern} ${resolvedQuery}`.trim();
    const typographyQuery =
      `${reasoning.typographyMood} ${resolvedQuery}`.trim();

    const [styleRes, colorRes, landingRes, typographyRes] = await Promise.all([
      searchDomain(styleQuery, {
        domain: 'style',
        maxResults: SEARCH_CONFIG.style.maxResults,
      }),
      searchDomain(colorQuery, {
        domain: 'color',
        maxResults: SEARCH_CONFIG.color.maxResults,
      }),
      searchDomain(landingQuery || query, {
        domain: 'landing',
        maxResults: SEARCH_CONFIG.landing.maxResults,
      }),
      searchDomain(typographyQuery, {
        domain: 'typography',
        maxResults: SEARCH_CONFIG.typography.maxResults,
      }),
    ]);

    return {
      color: colorRes.results,
      landing: landingRes.results,
      style: styleRes.results,
      typography: typographyRes.results,
    };
  }

  private resolveStyle(reference: string): DataRow {
    let style = this.styleLookup.get(
      String(reference ?? '')
        .trim()
        .toLowerCase(),
    );
    const seen = new Set<string>();
    while (style && (style.Status || 'active') === 'deprecated') {
      const styleId = style['Style ID'] ?? '';
      const parentId = style['Parent Style ID'] ?? '';
      if (!parentId || seen.has(styleId)) return {};
      seen.add(styleId);
      style = this.styleLookup.get(parentId.toLowerCase());
    }
    return style ?? {};
  }

  private selectBestMatch(
    results: DataRow[],
    priorityKeywords: string[],
    excludeBlur = false,
  ): DataRow {
    if (results.length === 0) return {};

    const filtered = excludeBlur
      ? results.filter((r) => !styleIsBlurHeavy(r))
      : results;
    const candidates = filtered.length > 0 ? filtered : results;

    if (priorityKeywords.length === 0) return candidates[0];

    for (const priority of priorityKeywords) {
      const resolved = this.resolveStyle(priority);
      if (
        Object.keys(resolved).length > 0 &&
        (resolved.Status || 'active') !== 'deprecated'
      ) {
        if (excludeBlur && styleIsBlurHeavy(resolved)) continue;
        return { ...resolved };
      }
    }

    const scored = candidates.map((result) => {
      const serialized = JSON.stringify(result).toLowerCase();
      const nameTokens = new Set(
        (result['Style Category'] ?? '').toLowerCase().match(/[a-z0-9]+/g) ??
          [],
      );
      const kwFieldTokens = new Set(
        (result.Keywords ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? [],
      );
      let score = 0;
      for (const kw of priorityKeywords) {
        const kwTokens = kw.toLowerCase().match(/[a-z0-9]+/g) ?? [];
        if (kwTokens.length === 0) continue;
        if (kwTokens.every((t) => nameTokens.has(t))) {
          score += 10;
        } else if (kwTokens.some((t) => kwFieldTokens.has(t))) {
          score += 3;
        } else if (kwTokens.some((t) => serialized.includes(t))) {
          score += 1;
        }
      }
      return { result, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored[0] && scored[0].score > 0 ? scored[0].result : candidates[0];
  }

  private typographyRow(pairingName: string): DataRow {
    const target = pairingName.trim().toLowerCase();
    return (
      this.typographyData.find(
        (row) =>
          (row['Font Pairing Name'] ?? '').trim().toLowerCase() === target,
      ) ?? {}
    );
  }
}

// ============ DESIGN TOKENS (DTCG / CSS) ============
const TOKEN_SCHEMA = 'https://design-tokens.org/schema.json';
const HEX6_RE = /^#[0-9A-F]{6}$/i;
const TW_FONT_PAIR_RE = /\['([^']+)',\s*'([^']+)'\]/g;

function cssFontFamily(fontName: string, tailwindConfig = ''): string {
  const name = fontName.trim();
  if (!name) return '';
  let generic = 'sans-serif';
  for (const match of tailwindConfig.matchAll(TW_FONT_PAIR_RE)) {
    if (match[1] === name && match[2]) {
      generic = match[2];
      break;
    }
  }
  const quoted = name.includes(' ') || name.includes(',') ? `"${name}"` : name;
  return `${quoted}, ${generic}`;
}

export function buildDesignTokens(
  designSystem: DesignSystemResult,
): DesignTokensDocument {
  const mode = designSystem.colorMode || 'light';
  const project = designSystem.projectName || 'PROJECT';
  let description = `Design tokens for ${project} (${mode} mode).`;
  if (designSystem.sourceDerivations.colorMode === 'derived-dark') {
    description +=
      ' Surface colors were derived for dark mode from the product palette.';
  }

  const color: Record<string, { $type: string; $value: string }> = {};
  const semanticColor: Record<string, { $type: string; $value: string }> = {};
  for (const [, key] of SEMANTIC_COLOR_ENTRIES) {
    const val = (designSystem.colors[key] ?? '').trim();
    if (!HEX6_RE.test(val)) continue;
    const kebab = key.replaceAll(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
    color[kebab] = { $type: 'color', $value: val };
    semanticColor[kebab] = { $type: 'color', $value: `{color.${kebab}}` };
  }

  const font: Record<string, { $type: string; $value: string }> = {};
  const semanticFont: Record<string, { $type: string; $value: string }> = {};
  for (const role of ['heading', 'body'] as const) {
    const stack = cssFontFamily(
      designSystem.typography[role],
      designSystem.typography.tailwindConfig,
    );
    if (!stack) continue;
    font[role] = { $type: 'fontFamily', $value: stack };
    semanticFont[role] = { $type: 'fontFamily', $value: `{font.${role}}` };
  }

  const tokens: DesignTokensDocument = {
    $description: description,
    $schema: TOKEN_SCHEMA,
    color,
    font,
    semantic: {},
  };
  if (Object.keys(semanticColor).length > 0) {
    tokens.semantic.color = semanticColor;
  }
  if (Object.keys(semanticFont).length > 0) {
    tokens.semantic.font = semanticFont;
  }

  if (designSystem.spacingScale) {
    const space: Record<string, { $type: string; $value: string }> = {};
    const semanticSpace: Record<string, { $type: string; $value: string }> = {};
    for (const [token, pxValue] of Object.entries(designSystem.spacingScale)) {
      if (!pxValue) continue;
      space[token] = { $type: 'dimension', $value: pxValue };
      semanticSpace[token] = {
        $type: 'dimension',
        $value: `{space.${token}}`,
      };
    }
    if (Object.keys(space).length > 0) {
      tokens.space = space;
      tokens.semantic.space = semanticSpace;
    }
  }

  return tokens;
}

export function formatTokensDtcg(tokens: DesignTokensDocument): string {
  return `${JSON.stringify(tokens, null, 2)}\n`;
}

function resolveTokenReference(
  value: string,
  tokens: Record<string, unknown>,
): string {
  if (!value.startsWith('{') || !value.endsWith('}')) return value;
  let node: unknown = tokens;
  for (const key of value.slice(1, -1).split('.')) {
    if (!node || typeof node !== 'object') return value;
    node = (node as Record<string, unknown>)[key];
  }
  if (
    node &&
    typeof node === 'object' &&
    '$value' in node &&
    typeof (node as { $value: unknown }).$value === 'string'
  ) {
    return resolveTokenReference((node as { $value: string }).$value, tokens);
  }
  return typeof node === 'string' ? node : value;
}

function flattenTokens(
  obj: Record<string, unknown>,
  tokens: Record<string, unknown>,
  prefix: string[] = [],
  result: Record<string, string> = {},
): Record<string, string> {
  for (const [key, value] of Object.entries(obj)) {
    if (!value || typeof value !== 'object') continue;
    const current = [...prefix, key];
    if (
      '$value' in value &&
      typeof (value as { $value: unknown }).$value === 'string'
    ) {
      const cssVar = `--${current.join('-').replaceAll('.', '-')}`;
      result[cssVar] = resolveTokenReference(
        (value as { $value: string }).$value,
        tokens,
      );
    } else {
      flattenTokens(value as Record<string, unknown>, tokens, current, result);
    }
  }
  return result;
}

function rootBlock(mapping: Record<string, string>): string {
  const body = Object.entries(mapping)
    .map(([name, value]) => `  ${name}: ${value};`)
    .join('\n');
  return `:root {\n${body}\n}`;
}

export function formatTokensCss(tokens: DesignTokensDocument): string {
  const doc = tokens as unknown as Record<string, unknown>;
  const semantic = flattenTokens(
    (tokens.semantic ?? {}) as unknown as Record<string, unknown>,
    doc,
  );
  return [
    '/* Design Tokens - Auto-generated */',
    '/* Do not edit directly - modify tokens.json instead */',
    '',
    '/* === PRIMITIVES === */',
    rootBlock({}),
    '',
    '/* === SEMANTIC === */',
    rootBlock(semantic),
    '',
    '/* === COMPONENTS === */',
    rootBlock({}),
    '',
  ].join('\n');
}

// ============ MARKDOWN & ASCII FORMATTERS ============
const CHECKLIST_ITEMS = [
  '[ ] No emojis as icons (use SVG: Heroicons/Lucide)',
  '[ ] cursor-pointer on all clickable elements',
  '[ ] Hover states with smooth transitions (150-300ms)',
  '[ ] Light mode: text contrast 4.5:1 minimum',
  '[ ] Focus states visible for keyboard nav',
  '[ ] prefers-reduced-motion respected',
  '[ ] Responsive: 375px, 768px, 1024px, 1440px',
] as const;

export function formatMarkdown(designSystem: DesignSystemResult): string {
  const {
    antiPatterns,
    colors,
    dialConflicts,
    dials,
    keyEffects,
    motionSnippet,
    pattern,
    projectName,
    style,
    typography,
  } = designSystem;
  const lines: string[] = [`## Design System: ${projectName}`, ''];

  if (
    dials.variance !== null ||
    dials.motion !== null ||
    dials.density !== null
  ) {
    lines.push('### Design Dials');
    if (dials.variance !== null) {
      lines.push(
        `- **Variance:** ${dials.variance}/10 — ${dials.varianceLabel}`,
      );
    }
    if (dials.motion !== null) {
      lines.push(`- **Motion:** ${dials.motion}/10 — ${dials.motionLabel}`);
    }
    if (dials.density !== null) {
      lines.push(`- **Density:** ${dials.density}/10 — ${dials.densityLabel}`);
    }
    for (const conflict of dialConflicts) {
      lines.push(`- **Dial Note:** ${conflict}`);
    }
    lines.push('');
  }

  lines.push('### Pattern', `- **Name:** ${pattern.name}`);
  if (pattern.conversion)
    lines.push(`- **Conversion Focus:** ${pattern.conversion}`);
  if (pattern.ctaPlacement)
    lines.push(`- **CTA Placement:** ${pattern.ctaPlacement}`);
  if (pattern.colorStrategy)
    lines.push(`- **Color Strategy:** ${pattern.colorStrategy}`);
  lines.push(
    `- **Sections:** ${pattern.sections}`,
    '',
    '### Style',
    `- **Name:** ${style.name}`,
  );
  const modeLabels = modeSupportLabels(style, antiPatterns);
  if (modeLabels.light || modeLabels.dark) {
    lines.push(
      `- **Mode Support:** Light ${modeLabels.light} | Dark ${modeLabels.dark}`,
    );
  }
  if (style.keywords) lines.push(`- **Keywords:** ${style.keywords}`);
  if (style.bestFor) lines.push(`- **Best For:** ${style.bestFor}`);
  if (style.performance || style.accessibility) {
    lines.push(
      `- **Performance:** ${style.performance} | **Accessibility:** ${style.accessibility}`,
    );
  }
  lines.push(
    '',
    '### Colors',
    '| Role | Hex | CSS Variable |',
    '|------|-----|--------------|',
  );
  for (const [label, key, cssVar] of SEMANTIC_COLOR_ENTRIES) {
    const hex = colors[key];
    if (hex) lines.push(`| ${label} | \`${hex}\` | \`${cssVar}\` |`);
  }
  if (colors.notes) lines.push(`\n*Notes: ${colors.notes}*`);
  lines.push(
    '',
    '### Typography',
    `- **Heading:** ${typography.heading}`,
    `- **Body:** ${typography.body}`,
  );
  if (typography.mood) lines.push(`- **Mood:** ${typography.mood}`);
  if (typography.bestFor) lines.push(`- **Best For:** ${typography.bestFor}`);
  if (typography.googleFontsUrl) {
    lines.push(`- **Google Fonts:** ${typography.googleFontsUrl}`);
  }
  if (typography.cssImport) {
    lines.push('- **CSS Import:**', '```css', typography.cssImport, '```');
  }
  lines.push('');

  if (keyEffects) {
    lines.push('### Key Effects', keyEffects, '');
  }

  if (Object.keys(motionSnippet).length > 0) {
    lines.push(
      '### Motion',
      `**${motionSnippet.Category ?? ''}** (${motionSnippet['Intensity Tier'] ?? ''}) — Trigger: ${motionSnippet.Trigger ?? ''} | Duration: ${motionSnippet.Duration ?? ''} | Easing: \`${motionSnippet.Easing ?? ''}\``,
    );
    if (motionSnippet['GSAP Snippet']) {
      lines.push('```js', motionSnippet['GSAP Snippet'], '```');
    }
    if (motionSnippet['Framework Notes']) {
      lines.push(`*Framework notes: ${motionSnippet['Framework Notes']}*`);
    }
    if (motionSnippet.Do) lines.push(`- Do: ${motionSnippet.Do}`);
    if (motionSnippet["Don't"])
      lines.push(`- Don't: ${motionSnippet["Don't"]}`);
    lines.push('');
  }

  if (antiPatterns) {
    lines.push('### Avoid (Anti-patterns)');
    for (const item of antiPatterns.split('+')) {
      const trimmed = item.trim();
      if (trimmed) lines.push(`- ${trimmed}`);
    }
    lines.push('');
  }

  lines.push('### Pre-Delivery Checklist');
  for (const item of CHECKLIST_ITEMS) {
    lines.push(`- ${item}`);
  }
  lines.push('');
  return lines.join('\n');
}

function padLine(content: string, width = BOX_WIDTH): string {
  const pad = Math.max(0, width - content.length);
  return `${content}${' '.repeat(pad)}│`;
}

function wrapBoxText(
  text: string,
  prefix = '│     ',
  width = BOX_WIDTH,
): string[] {
  if (!text) return [];
  const room = Math.max(12, width - 2 - prefix.length);
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = prefix;
  for (const word of words) {
    const sep = current === prefix ? '' : ' ';
    if (current.length + sep.length + word.length <= prefix.length + room) {
      current += sep + word;
    } else {
      if (current !== prefix) lines.push(padLine(current, width));
      current = prefix + word;
    }
  }
  if (current !== prefix) lines.push(padLine(current, width));
  return lines;
}

function boxSectionHeader(name: string, width = BOX_WIDTH): string {
  const label = `─── ${name} `;
  const fill = '─'.repeat(Math.max(0, width - label.length - 1));
  return `├${label}${fill}┤`;
}

export function formatAsciiBox(designSystem: DesignSystemResult): string {
  const {
    antiPatterns,
    colors,
    dialConflicts,
    dials,
    keyEffects,
    motionSnippet,
    pattern,
    projectName,
    style,
    typography,
  } = designSystem;
  const w = BOX_WIDTH - 1;
  const lines: string[] = [
    `╔${'═'.repeat(w)}╗`,
    `${`║  TARGET: ${projectName} - RECOMMENDED DESIGN SYSTEM`.padEnd(BOX_WIDTH, ' ')}║`,
    `╚${'═'.repeat(w)}╝`,
    `┌${'─'.repeat(w)}┐`,
  ];

  if (
    dials.variance !== null ||
    dials.motion !== null ||
    dials.density !== null
  ) {
    lines.push(boxSectionHeader('DESIGN DIALS'));
    if (dials.variance !== null) {
      lines.push(
        padLine(`│  Variance: ${dials.variance}/10 — ${dials.varianceLabel}`),
      );
    }
    if (dials.motion !== null) {
      lines.push(
        padLine(`│  Motion:   ${dials.motion}/10 — ${dials.motionLabel}`),
      );
    }
    if (dials.density !== null) {
      lines.push(
        padLine(`│  Density:  ${dials.density}/10 — ${dials.densityLabel}`),
      );
    }
    for (const conflict of dialConflicts) {
      lines.push(...wrapBoxText(`Dial Note: ${conflict}`, '│  '));
    }
  }

  lines.push(
    boxSectionHeader('PATTERN'),
    ...wrapBoxText(`Name: ${pattern.name}`, '│  '),
  );
  if (pattern.conversion)
    lines.push(...wrapBoxText(`Conversion: ${pattern.conversion}`));
  if (pattern.ctaPlacement)
    lines.push(...wrapBoxText(`CTA: ${pattern.ctaPlacement}`));
  lines.push(padLine('│     Sections:'));
  const sections = pattern.sections
    .split(' > ')
    .map((s) => s.trim())
    .filter(Boolean);
  sections.forEach((sec, idx) => {
    lines.push(...wrapBoxText(`${idx + 1}. ${sec}`, '│       '));
  });

  lines.push(
    boxSectionHeader('STYLE'),
    ...wrapBoxText(`Name: ${style.name}`, '│  '),
  );
  const modeLabels = modeSupportLabels(style, antiPatterns);
  if (modeLabels.light || modeLabels.dark) {
    lines.push(
      ...wrapBoxText(
        `Mode Support: Light ${modeLabels.light} | Dark ${modeLabels.dark}`,
      ),
    );
  }
  if (style.keywords) lines.push(...wrapBoxText(`Keywords: ${style.keywords}`));
  if (style.bestFor) lines.push(...wrapBoxText(`Best For: ${style.bestFor}`));

  lines.push(boxSectionHeader('COLORS'));
  for (const [label, key, cssVar] of SEMANTIC_COLOR_ENTRIES) {
    const hex = colors[key];
    if (!hex) continue;
    lines.push(
      padLine(
        `│     ${`${label}:`.padEnd(18, ' ')} ${hex.padEnd(10, ' ')} (${cssVar})`,
      ),
    );
  }
  if (colors.notes) lines.push(...wrapBoxText(`Notes: ${colors.notes}`));

  lines.push(
    boxSectionHeader('TYPOGRAPHY'),
    ...wrapBoxText(`${typography.heading} / ${typography.body}`, '│  '),
  );
  if (typography.mood) lines.push(...wrapBoxText(`Mood: ${typography.mood}`));
  if (typography.googleFontsUrl) {
    lines.push(...wrapBoxText(`Google Fonts: ${typography.googleFontsUrl}`));
  }

  if (keyEffects) {
    lines.push(boxSectionHeader('KEY EFFECTS'), ...wrapBoxText(keyEffects));
  }

  if (Object.keys(motionSnippet).length > 0) {
    lines.push(
      boxSectionHeader('MOTION'),
      ...wrapBoxText(
        `${motionSnippet.Category ?? ''} (${motionSnippet['Intensity Tier'] ?? ''})`,
        '│  ',
      ),
      ...wrapBoxText(
        `Trigger: ${motionSnippet.Trigger ?? ''} | Duration: ${motionSnippet.Duration ?? ''} | Easing: ${motionSnippet.Easing ?? ''}`,
      ),
    );
  }

  if (antiPatterns) {
    lines.push(boxSectionHeader('AVOID'), ...wrapBoxText(antiPatterns));
  }

  lines.push(boxSectionHeader('PRE-DELIVERY CHECKLIST'));
  for (const item of CHECKLIST_ITEMS) {
    lines.push(padLine(`│     ${item}`));
  }
  lines.push(`└${'─'.repeat(w)}┘`);
  return lines.join('\n');
}

// ============ PURE-BROWSER PERSISTENCE (localStorage + memory fallback) ============
let memoryStore: PersistedDesignSystemStore = {
  projects: {},
  version: DESIGN_SYSTEM_STORAGE_VERSION,
};

export function safeSlug(name: string, fallback = 'default'): string {
  const normalized = String(name ?? '')
    .normalize('NFC')
    .toLowerCase();
  const kept = normalized.replaceAll(/[^\p{L}\p{N}\p{M}_-]/gu, '-');
  let slug = kept.replaceAll(/-+/g, '-').replaceAll(/^-+|-+$/g, '');
  if (slug.length > MAX_SLUG_LENGTH) {
    slug = slug.slice(0, MAX_SLUG_LENGTH).replace(/-+$/, '');
  }
  return slug || fallback;
}

function detectLocalStorage(): null | SyncStorageLike {
  try {
    if (globalThis.localStorage === undefined) return null;
    const probeKey = `${DESIGN_SYSTEM_STORAGE_KEY}:probe`;
    globalThis.localStorage.setItem(probeKey, '1');
    globalThis.localStorage.removeItem(probeKey);
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function resolveStorage(explicit?: null | SyncStorageLike): {
  mode: 'localStorage' | 'memory';
  storage: null | SyncStorageLike;
} {
  if (explicit === null) return { mode: 'memory', storage: null };
  if (explicit) return { mode: 'localStorage', storage: explicit };
  const detected = detectLocalStorage();
  return detected
    ? { mode: 'localStorage', storage: detected }
    : { mode: 'memory', storage: null };
}

function readStore(
  storage: null | SyncStorageLike,
): PersistedDesignSystemStore {
  if (!storage) return memoryStore;
  try {
    const raw = storage.getItem(DESIGN_SYSTEM_STORAGE_KEY);
    if (!raw) return { projects: {}, version: DESIGN_SYSTEM_STORAGE_VERSION };
    const parsed = JSON.parse(raw) as Partial<PersistedDesignSystemStore>;
    if (
      parsed?.version !== DESIGN_SYSTEM_STORAGE_VERSION ||
      !parsed.projects ||
      typeof parsed.projects !== 'object'
    ) {
      return { projects: {}, version: DESIGN_SYSTEM_STORAGE_VERSION };
    }
    return {
      projects: parsed.projects,
      version: DESIGN_SYSTEM_STORAGE_VERSION,
    };
  } catch {
    return memoryStore;
  }
}

function writeStore(
  storage: null | SyncStorageLike,
  store: PersistedDesignSystemStore,
): 'localStorage' | 'memory' {
  memoryStore = store;
  if (!storage) return 'memory';
  try {
    storage.setItem(DESIGN_SYSTEM_STORAGE_KEY, JSON.stringify(store));
    return 'localStorage';
  } catch {
    return 'memory';
  }
}

export function clearPersistedDesignSystems(
  storage?: null | SyncStorageLike,
): void {
  memoryStore = { projects: {}, version: DESIGN_SYSTEM_STORAGE_VERSION };
  const resolved = resolveStorage(storage);
  if (resolved.storage?.removeItem) {
    try {
      resolved.storage.removeItem(DESIGN_SYSTEM_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }
}

export function loadPersistedDesignSystem(
  projectName: string,
  storage?: null | SyncStorageLike,
): null | PersistedProjectDesignSystem {
  const slug = safeSlug(projectName);
  const resolved = resolveStorage(storage);
  const store = readStore(resolved.storage);
  return store.projects[slug] ?? null;
}

export function formatMasterMarkdown(
  designSystem: DesignSystemResult,
  format: DesignSystemFormat = 'markdown',
): string {
  const header = [
    '# Design System Master File',
    '',
    `> **Project:** ${designSystem.projectName}`,
    `> **Category:** ${designSystem.category}`,
    `> **Updated:** ${new Date().toISOString()}`,
    `> **Format:** ${format}`,
    '',
    '---',
    '',
  ].join('\n');
  return `${header}${formatMarkdown(designSystem)}`;
}

export function formatPageOverrideMarkdown(
  designSystem: DesignSystemResult,
  page: string,
): string {
  const title = page.replaceAll(/[-_]/g, ' ').trim();
  const sections = [
    `# ${title || 'Page'} Overrides`,
    '',
    `> **Project:** ${designSystem.projectName}`,
    `> **Style:** ${designSystem.style.name}`,
    `> **Pattern:** ${designSystem.pattern.name}`,
    '',
    `- **Layout Sections:** ${designSystem.pattern.sections}`,
    `- **CTA Placement:** ${designSystem.pattern.ctaPlacement}`,
  ];
  if (designSystem.spacingScale) {
    sections.push(
      `- **Density Override:** ${designSystem.dials.density}/10 (${designSystem.dials.densityLabel})`,
    );
  }
  return sections.join('\n');
}

export function persistDesignSystem(
  designSystem: DesignSystemResult,
  options: {
    force?: boolean;
    format?: DesignSystemFormat;
    page?: string;
    storage?: null | SyncStorageLike;
    tokens?: DesignTokensDocument | null;
  } = {},
): DesignSystemPersistenceResult {
  const projectSlug = safeSlug(designSystem.projectName);
  const resolved = resolveStorage(options.storage);
  const store = readStore(resolved.storage);
  const existing = store.projects[projectSlug];
  const masterKey = `${DESIGN_SYSTEM_STORAGE_KEY}:${projectSlug}:master`;
  const pageSlug = options.page ? safeSlug(options.page, 'page') : undefined;
  const pageKey = pageSlug
    ? `${DESIGN_SYSTEM_STORAGE_KEY}:${projectSlug}:pages:${pageSlug}`
    : undefined;

  const persistedKeys: string[] = [];
  const nextEntry: PersistedProjectDesignSystem = existing
    ? { ...existing, pages: { ...existing.pages } }
    : {
        master: '',
        pages: {},
        projectName: designSystem.projectName,
        updatedAt: new Date().toISOString(),
      };

  if (!existing?.master || options.force) {
    nextEntry.master = formatMasterMarkdown(designSystem, options.format);
    nextEntry.projectName = designSystem.projectName;
    nextEntry.updatedAt = new Date().toISOString();
    if (options.tokens) nextEntry.tokens = options.tokens;
    persistedKeys.push(masterKey);
  }

  if (pageSlug && pageKey && (!nextEntry.pages[pageSlug] || options.force)) {
    nextEntry.pages[pageSlug] = formatPageOverrideMarkdown(
      designSystem,
      options.page ?? pageSlug,
    );
    nextEntry.updatedAt = new Date().toISOString();
    persistedKeys.push(pageKey);
  }

  if (persistedKeys.length === 0) {
    return {
      masterKey,
      message: `Design system "${projectSlug}" already exists; pass force=true to overwrite.`,
      pageKey,
      persistedKeys: [],
      projectSlug,
      status: 'skipped_exists',
      storageMode: resolved.mode,
    };
  }

  store.projects[projectSlug] = nextEntry;
  const actualMode = writeStore(resolved.storage, store);

  return {
    masterKey,
    pageKey,
    persistedKeys,
    projectSlug,
    status: 'success',
    storageMode: actualMode,
  };
}

// ============ MAIN ENTRY POINT ============
export async function generateDesignSystem(
  query: string,
  options: GenerateDesignSystemOptions = {},
): Promise<GenerateDesignSystemOutput> {
  const generator = new DesignSystemGenerator();
  const designSystem = await generator.generate(query, options);
  const format: DesignSystemFormat = options.format ?? 'markdown';
  const tokens =
    format === 'dtcg' || format === 'css'
      ? buildDesignTokens(designSystem)
      : null;

  let persistence: DesignSystemPersistenceResult | null = null;
  if (options.persist) {
    persistence = persistDesignSystem(designSystem, {
      force: options.force,
      format,
      page: options.page,
      storage: options.storage,
      tokens,
    });
  }

  let text: string;
  switch (format) {
    case 'ascii': {
      text = formatAsciiBox(designSystem);

      break;
    }
    case 'css': {
      text = formatTokensCss(tokens ?? buildDesignTokens(designSystem));

      break;
    }
    case 'dtcg': {
      text = formatTokensDtcg(tokens ?? buildDesignTokens(designSystem));

      break;
    }
    default: {
      text = formatMarkdown(designSystem);
    }
  }

  return { designSystem, persistence, text, tokens };
}
