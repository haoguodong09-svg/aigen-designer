export type DataRow = Record<string, string>;

export type CoreDatasetName =
  | 'app-interface'
  | 'charts'
  | 'colors'
  | 'google-fonts'
  | 'icons'
  | 'landing'
  | 'motion'
  | 'products'
  | 'react-performance'
  | 'styles'
  | 'typography'
  | 'ui-reasoning'
  | 'ux-guidelines';

export type DomainName =
  | 'chart'
  | 'color'
  | 'google-fonts'
  | 'gsap'
  | 'icons'
  | 'landing'
  | 'product'
  | 'react'
  | 'style'
  | 'typography'
  | 'ux'
  | 'web';

export type StackName =
  | 'angular'
  | 'astro'
  | 'avalonia'
  | 'flutter'
  | 'html-tailwind'
  | 'javafx'
  | 'jetpack-compose'
  | 'laravel'
  | 'nextjs'
  | 'nuxt-ui'
  | 'nuxtjs'
  | 'pyside6-qss'
  | 'react'
  | 'react-native'
  | 'shadcn'
  | 'svelte'
  | 'swiftui'
  | 'threejs'
  | 'uno'
  | 'uwp'
  | 'vue'
  | 'winui'
  | 'wpf';

export type RtlLevel = 'caveats' | 'full' | 'partial';
export type RtlLevelChoice = 'all' | RtlLevel;

export type DesignSystemFormat = 'ascii' | 'css' | 'dtcg' | 'markdown';

export interface DomainConfig {
  dataset: CoreDatasetName;
  file: string;
  outputCols: readonly string[];
  searchCols: readonly string[];
}

export interface SearchThreshold {
  minCoverage: number;
  minMargin: number;
  minScore: number;
}

export interface SearchDiagnostics {
  abstained: boolean;
  calibrationVersion: string;
  error?: string;
  margin?: number;
  normalizedQuery: string;
  queryRewrites: string[];
  reason: string;
  runnerUpScore?: number;
  searchQuery: string;
  tokenCoverage?: number;
  topScore?: number;
}

export interface SearchRedirect {
  domain: string;
  id: string;
}

export interface SearchResult {
  autoDetected?: boolean;
  count: number;
  diagnostics?: SearchDiagnostics;
  domain: string;
  error?: string;
  file?: string;
  query: string;
  redirect?: SearchRedirect;
  results: DataRow[];
  runnerUpDomain?: string;
  stack?: string;
  suggestions?: string[];
}

export type DecisionRuleCondition =
  | 'if_booking'
  | 'if_boutique'
  | 'if_casual'
  | 'if_checkout'
  | 'if_children'
  | 'if_collaboration'
  | 'if_competitive'
  | 'if_content_focused'
  | 'if_conversion_focused'
  | 'if_creative_field'
  | 'if_crop_focused'
  | 'if_dashboard'
  | 'if_data_heavy'
  | 'if_delivery'
  | 'if_discovery_focused'
  | 'if_engagement_metric'
  | 'if_experience_focused'
  | 'if_gamification'
  | 'if_health'
  | 'if_hero_needed'
  | 'if_large_dataset'
  | 'if_light_mode_needed'
  | 'if_low_performance'
  | 'if_luxury'
  | 'if_medication'
  | 'if_meditation'
  | 'if_minimal_portfolio'
  | 'if_mobile'
  | 'if_personalized'
  | 'if_pre_launch'
  | 'if_salary_focused'
  | 'if_team_collaboration'
  | 'if_trust_needed'
  | 'if_ux_focused'
  | 'if_video_ready'
  | 'must_have';

export type DecisionRules = Partial<Record<DecisionRuleCondition, string[]>>;

export interface ActivatedRule {
  actions: string[];
  condition: DecisionRuleCondition;
}

export interface AppliedDecisionRules {
  activated: ActivatedRule[];
  constraints: string[];
  mode: 'dark' | 'light' | null;
  pattern: null | string;
  styleIds: string[];
}

export interface DialInfo {
  label: string;
  spacing?: Record<string, string>;
  styleKeywords?: string[];
  tier?: string;
  value: number;
}

export interface DesignDialsState {
  density: null | number;
  densityLabel: null | string;
  motion: null | number;
  motionLabel: null | string;
  variance: null | number;
  varianceLabel: null | string;
}

export interface DesignSystemPattern {
  colorStrategy: string;
  conversion: string;
  ctaPlacement: string;
  name: string;
  sections: string;
}

export interface DesignSystemStyle {
  accessibility: string;
  bestFor: string;
  darkMode: string;
  effects: string;
  id: string;
  keywords: string;
  lightMode: string;
  name: string;
  performance: string;
  type: string;
}

export interface DesignSystemColors {
  accent: string;
  background: string;
  border: string;
  card: string;
  cardForeground: string;
  cta: string;
  destructive: string;
  foreground: string;
  muted: string;
  mutedForeground: string;
  notes: string;
  onAccent: string;
  onCta: string;
  onDestructive: string;
  onPrimary: string;
  onSecondary: string;
  primary: string;
  ring: string;
  secondary: string;
  text: string;
}

export interface DesignSystemTypography {
  bestFor: string;
  body: string;
  category: string;
  cssImport: string;
  googleFontsUrl: string;
  heading: string;
  mood: string;
  tailwindConfig: string;
}

export interface DesignSystemResult {
  activatedRules: ActivatedRule[];
  antiPatterns: string;
  category: string;
  colorMode: 'dark' | 'light';
  colors: DesignSystemColors;
  constraints: string[];
  decisionRules: DecisionRules;
  dialConflicts: string[];
  dials: DesignDialsState;
  direction: 'ltr' | 'rtl';
  keyEffects: string;
  lang: string;
  motionSnippet: DataRow;
  pattern: DesignSystemPattern;
  projectName: string;
  reasoningDefault: boolean;
  severity: string;
  sourceDerivations: {
    colorMode: null | string;
    pattern: null | string;
  };
  sourceIdentities: {
    color: null | string;
    landing: null | string;
    product: null | string;
    reasoning: null | string;
    style: null | string;
    typography: null | string;
  };
  spacingScale: null | Record<string, string>;
  style: DesignSystemStyle;
  typography: DesignSystemTypography;
  uiDirection: 'ltr' | 'rtl';
}

export interface DesignTokenLeaf {
  $type: string;
  $value: string;
}

export interface DesignTokensDocument {
  $description: string;
  $schema: string;
  color: Record<string, DesignTokenLeaf>;
  font: Record<string, DesignTokenLeaf>;
  semantic: {
    color?: Record<string, DesignTokenLeaf>;
    font?: Record<string, DesignTokenLeaf>;
    space?: Record<string, DesignTokenLeaf>;
  };
  space?: Record<string, DesignTokenLeaf>;
}

export interface DesignSystemPersistenceResult {
  masterKey: string;
  message?: string;
  pageKey?: string;
  persistedKeys: string[];
  projectSlug: string;
  status: 'skipped_exists' | 'success';
  storageMode: 'localStorage' | 'memory';
}

export interface PersistedProjectDesignSystem {
  master: string;
  pages: Record<string, string>;
  projectName: string;
  tokens?: DesignTokensDocument;
  updatedAt: string;
}

export interface PersistedDesignSystemStore {
  projects: Record<string, PersistedProjectDesignSystem>;
  version: number;
}

export interface GenerateDesignSystemOptions {
  density?: number;
  direction?: 'ltr' | 'rtl';
  force?: boolean;
  format?: DesignSystemFormat;
  lang?: string;
  motion?: number;
  page?: string;
  persist?: boolean;
  projectName?: string;
  storage?: null | SyncStorageLike;
  uiDirection?: 'ltr' | 'rtl';
  variance?: number;
}

export interface GenerateDesignSystemOutput {
  designSystem: DesignSystemResult;
  persistence: DesignSystemPersistenceResult | null;
  text: string;
  tokens: DesignTokensDocument | null;
}

export interface SyncStorageLike {
  getItem: (key: string) => null | string;
  removeItem?: (key: string) => void;
  setItem: (key: string, value: string) => void;
}
