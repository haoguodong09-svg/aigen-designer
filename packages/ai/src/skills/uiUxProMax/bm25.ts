import type {
  DataRow,
  DomainConfig,
  DomainName,
  RtlLevel,
  RtlLevelChoice,
  SearchDiagnostics,
  SearchRedirect,
  SearchResult,
  SearchThreshold,
  StackName,
} from './types';

import { loadDataset, loadStackDataset } from './dataLoader';

// ============ CONFIGURATION ============
export const MAX_RESULTS = 3;
export const RTL_LEVELS: readonly RtlLevel[] = ['full', 'partial', 'caveats'];
export const RTL_LEVEL_CHOICES: readonly RtlLevelChoice[] = [
  'all',
  ...RTL_LEVELS,
];
export const RTL_DOMAINS: ReadonlySet<string> = new Set<string>([
  'product',
  'style',
]);

export const CSV_CONFIG: Record<DomainName, DomainConfig> = {
  chart: {
    dataset: 'charts',
    file: 'charts.csv',
    outputCols: [
      'Data Type',
      'Keywords',
      'Best Chart Type',
      'Secondary Options',
      'When to Use',
      'When NOT to Use',
      'Data Volume Threshold',
      'Color Guidance',
      'Accessibility Grade',
      'Accessibility Risk',
      'Accessibility Notes',
      'A11y Fallback',
      'Library Recommendation',
      'Interactive Level',
    ],
    searchCols: [
      'Data Type',
      'Keywords',
      'Best Chart Type',
      'When to Use',
      'When NOT to Use',
      'Accessibility Notes',
    ],
  },
  color: {
    dataset: 'colors',
    file: 'colors.csv',
    outputCols: [
      'Product Type',
      'Primary',
      'On Primary',
      'Secondary',
      'On Secondary',
      'Accent',
      'On Accent',
      'Background',
      'Foreground',
      'Card',
      'Card Foreground',
      'Muted',
      'Muted Foreground',
      'Border',
      'Destructive',
      'On Destructive',
      'Ring',
      'Notes',
    ],
    searchCols: ['Product Type', 'Notes'],
  },
  'google-fonts': {
    dataset: 'google-fonts',
    file: 'google-fonts.csv',
    outputCols: [
      'Family',
      'Category',
      'Stroke',
      'Classifications',
      'Styles',
      'Variable Axes',
      'Subsets',
      'Designers',
      'Popularity Rank',
      'Google Fonts URL',
    ],
    searchCols: [
      'Family',
      'Category',
      'Stroke',
      'Classifications',
      'Keywords',
      'Subsets',
      'Designers',
    ],
  },
  gsap: {
    dataset: 'motion',
    file: 'motion.csv',
    outputCols: [
      'Category',
      'Intensity Tier',
      'Trigger',
      'Duration',
      'Easing',
      'GSAP Snippet',
      'Framework Notes',
      'Do',
      "Don't",
      'Performance Notes',
    ],
    searchCols: ['Category', 'Intensity Tier', 'Keywords', 'Trigger'],
  },
  icons: {
    dataset: 'icons',
    file: 'icons.csv',
    outputCols: [
      'Category',
      'Icon Name',
      'Keywords',
      'Library',
      'Import Code',
      'Usage',
      'Best For',
      'Style',
      'Semantic Role',
      'Allowed Contexts',
    ],
    searchCols: ['Category', 'Icon Name', 'Keywords', 'Best For', 'Library'],
  },
  landing: {
    dataset: 'landing',
    file: 'landing.csv',
    outputCols: [
      'Pattern ID',
      'Pattern Name',
      'Aliases',
      'Keywords',
      'Section Order',
      'Primary CTA Placement',
      'Color Strategy',
      'Conversion Optimization',
    ],
    searchCols: [
      'Pattern ID',
      'Pattern Name',
      'Aliases',
      'Keywords',
      'Conversion Optimization',
      'Section Order',
    ],
  },
  product: {
    dataset: 'products',
    file: 'products.csv',
    outputCols: [
      'Product Type',
      'Keywords',
      'Primary Style Recommendation',
      'Secondary Styles',
      'Landing Page Pattern',
      'Dashboard Style (if applicable)',
      'Color Palette Focus',
      'rtl_level',
    ],
    searchCols: [
      'Product Type',
      'Keywords',
      'Primary Style Recommendation',
      'Key Considerations',
    ],
  },
  react: {
    dataset: 'react-performance',
    file: 'react-performance.csv',
    outputCols: [
      'Category',
      'Issue',
      'Platform',
      'Description',
      'Do',
      "Don't",
      'Code Example Good',
      'Code Example Bad',
      'Severity',
    ],
    searchCols: ['Category', 'Issue', 'Keywords', 'Description'],
  },
  style: {
    dataset: 'styles',
    file: 'styles.csv',
    outputCols: [
      'Style ID',
      'Style Category',
      'Aliases',
      'Status',
      'Parent Style ID',
      'Preferred Mode',
      'Type',
      'Keywords',
      'Primary Colors',
      'Effects & Animation',
      'Best For',
      'Light Mode ✓',
      'Dark Mode ✓',
      'Performance',
      'Accessibility',
      'Framework Compatibility',
      'Complexity',
      'AI Prompt Keywords',
      'CSS/Technical Keywords',
      'Implementation Checklist',
      'Design System Variables',
      'rtl_level',
    ],
    searchCols: [
      'Style ID',
      'Style Category',
      'Aliases',
      'Keywords',
      'Best For',
      'Type',
      'AI Prompt Keywords',
    ],
  },
  typography: {
    dataset: 'typography',
    file: 'typography.csv',
    outputCols: [
      'Font Pairing Name',
      'Category',
      'Heading Font',
      'Body Font',
      'Mood/Style Keywords',
      'Best For',
      'Google Fonts URL',
      'CSS Import',
      'Tailwind Config',
      'Notes',
    ],
    searchCols: [
      'Font Pairing Name',
      'Category',
      'Mood/Style Keywords',
      'Best For',
      'Heading Font',
      'Body Font',
    ],
  },
  ux: {
    dataset: 'ux-guidelines',
    file: 'ux-guidelines.csv',
    outputCols: [
      'Category',
      'Issue',
      'Platform',
      'Description',
      'Do',
      "Don't",
      'Code Example Good',
      'Code Example Bad',
      'Severity',
    ],
    searchCols: ['Category', 'Issue', 'Description', 'Platform'],
  },
  web: {
    dataset: 'app-interface',
    file: 'app-interface.csv',
    outputCols: [
      'Category',
      'Issue',
      'Platform',
      'Description',
      'Do',
      "Don't",
      'Code Example Good',
      'Code Example Bad',
      'Severity',
    ],
    searchCols: ['Category', 'Issue', 'Keywords', 'Description'],
  },
};

export const UNTRUNCATED_COLS: ReadonlySet<string> = new Set<string>([
  'Code Bad',
  'Code Example Bad',
  'Code Example Good',
  'Code Good',
  'CSS Import',
  'Design System Variables',
  'GSAP Snippet',
  'Implementation Checklist',
  'Tailwind Config',
]);

export const STACK_CONFIG: Record<StackName, { file: string }> = {
  angular: { file: 'stacks/angular.csv' },
  astro: { file: 'stacks/astro.csv' },
  avalonia: { file: 'stacks/avalonia.csv' },
  flutter: { file: 'stacks/flutter.csv' },
  'html-tailwind': { file: 'stacks/html-tailwind.csv' },
  javafx: { file: 'stacks/javafx.csv' },
  'jetpack-compose': { file: 'stacks/jetpack-compose.csv' },
  laravel: { file: 'stacks/laravel.csv' },
  nextjs: { file: 'stacks/nextjs.csv' },
  'nuxt-ui': { file: 'stacks/nuxt-ui.csv' },
  nuxtjs: { file: 'stacks/nuxtjs.csv' },
  'pyside6-qss': { file: 'stacks/pyside6-qss.csv' },
  react: { file: 'stacks/react.csv' },
  'react-native': { file: 'stacks/react-native.csv' },
  shadcn: { file: 'stacks/shadcn.csv' },
  svelte: { file: 'stacks/svelte.csv' },
  swiftui: { file: 'stacks/swiftui.csv' },
  threejs: { file: 'stacks/threejs.csv' },
  uno: { file: 'stacks/uno.csv' },
  uwp: { file: 'stacks/uwp.csv' },
  vue: { file: 'stacks/vue.csv' },
  winui: { file: 'stacks/winui.csv' },
  wpf: { file: 'stacks/wpf.csv' },
};

const STACK_COLS = {
  outputCols: [
    'Category',
    'Guideline',
    'Description',
    'Do',
    "Don't",
    'Code Good',
    'Code Bad',
    'Severity',
    'Docs URL',
    'Applies To',
    'Status',
    'Verified At',
  ],
  searchCols: [
    'Category',
    'Guideline',
    'Description',
    'Do',
    "Don't",
    'Code Good',
    'Code Bad',
  ],
} as const;

export const AVAILABLE_STACKS: readonly StackName[] = Object.keys(
  STACK_CONFIG,
) as StackName[];

export const AVAILABLE_DOMAINS: readonly DomainName[] = Object.keys(
  CSV_CONFIG,
) as DomainName[];

const WEB_STACK_CURRENT_MAJORS: Record<string, number> = {
  angular: 22,
  astro: 7,
  'html-tailwind': 4,
  nextjs: 16,
  'nuxt-ui': 4,
  nuxtjs: 4,
  react: 19,
  svelte: 5,
  vue: 3,
};

const STACK_CURRENT_VERSIONS: Record<string, readonly number[]> = {
  ...Object.fromEntries(
    Object.entries(WEB_STACK_CURRENT_MAJORS).map(([k, v]) => [k, [v]]),
  ),
  avalonia: [12],
  flutter: [3, 44],
  javafx: [26],
  'jetpack-compose': [1, 11],
  laravel: [13],
  'pyside6-qss': [6, 12],
  'react-native': [0, 86],
  swiftui: [16],
  threejs: [0, 185],
  winui: [3],
};

const LEGACY_ONLY_STACKS: ReadonlySet<string> = new Set<string>(['uwp']);

const STACK_QUERY_NAMES: Record<string, string> = {
  angular: 'angular',
  astro: 'astro',
  avalonia: 'avalonia',
  flutter: 'flutter',
  'html-tailwind': String.raw`tailwind(?:\s*css)?`,
  javafx: 'javafx',
  'jetpack-compose': String.raw`(?:jetpack\s*)?compose`,
  laravel: 'laravel',
  nextjs: String.raw`next(?:\.js|js)?`,
  'nuxt-ui': String.raw`nuxt\s*ui`,
  nuxtjs: String.raw`nuxt(?:\.js|js)?`,
  'pyside6-qss': String.raw`(?:pyside6|pyqt6|qfluentwidgets|qt\s*qml)`,
  react: 'react',
  'react-native': String.raw`react[\s-]*native`,
  svelte: 'svelte',
  swiftui: String.raw`(?:ios|swiftui\s+ios)`,
  threejs: String.raw`three(?:\.js|js)?`,
  vue: 'vue',
  winui: 'winui',
};

const INDEX_VERSION = 2;
const SEARCH_CALIBRATION_VERSION = '2026-08-12-v1';

export const DOMAIN_SCORE_FLOORS: Partial<Record<DomainName, number>> = {
  icons: 5.8,
  landing: 4,
  product: 6,
  react: 3.3,
  style: 4.3,
};

const SEARCH_THRESHOLDS: Record<DomainName, SearchThreshold> =
  Object.fromEntries(
    AVAILABLE_DOMAINS.map((domain) => [
      domain,
      {
        minCoverage: domain === 'landing' ? 0.5 : 0,
        minMargin: 0,
        minScore: DOMAIN_SCORE_FLOORS[domain] ?? 0,
      },
    ]),
  ) as Record<DomainName, SearchThreshold>;

export const STACK_THRESHOLD: SearchThreshold = {
  minCoverage: 1 / 3,
  minMargin: 0,
  minScore: 3.6,
};

const NO_THRESHOLD: SearchThreshold = {
  minCoverage: 0,
  minMargin: 0,
  minScore: 0,
};

const STYLE_IDENTITY_FIELDS = [
  'Style ID',
  'Style Category',
  'Aliases',
] as const;
const LANDING_IDENTITY_FIELDS = [
  'Pattern ID',
  'Pattern Name',
  'Aliases',
] as const;

export const DOMAIN_QUERY_REWRITES: Partial<
  Record<DomainName, Record<string, null | string>>
> = {
  color: {
    color: null,
    destructive: null,
    foreground: null,
    hex: null,
    muted: null,
    palette: null,
    rgb: null,
    semantic: null,
    token: null,
  },
  'google-fonts': {
    typography: 'font',
  },
  gsap: {
    'flip plugin': null,
    gsap: 'animation',
    quickto: null,
    scrolltrigger: 'scroll',
    splittext: null,
  },
  icons: {
    glyph: null,
    lucide: null,
    pictogram: null,
    symbol: null,
  },
  landing: {
    testimonial: 'testimonials',
  },
  react: {
    nextjs: 'react',
    usecallback: 'memoization',
    useeffect: 'effects',
  },
  style: {
    css: null,
    implementation: null,
    tailwind: null,
    variable: null,
    checklist: null,
  },
  ux: {
    usability: 'accessibility',
    ux: 'accessibility',
    wcag: 'accessibility',
  },
  web: {
    aria: 'accessibility',
    autocomplete: 'input',
    outline: 'focus',
    preconnect: null,
    semantic: null,
  },
};

// ============ TOKENIZATION & NORMALIZATION ============
export const STOPWORDS: ReadonlySet<string> = new Set<string>([
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'do',
  'for',
  'if',
  'in',
  'is',
  'it',
  'no',
  'of',
  'on',
  'or',
  'so',
  'the',
  'to',
  'was',
  'we',
]);

export const SYNONYMS: Record<string, string> = {
  a11y: 'accessibility',
  academia: 'education learning academy',
  'academia de ginastica': 'fitness gym workout',
  'academia de ginástica': 'fitness gym workout',
  acessibilidade: 'accessibility',
  advocacia: 'legal law firm attorney',
  advogado: 'legal law firm attorney',
  'agencia de viagens': 'travel tourism vacation',
  'agência de viagens': 'travel tourism vacation',
  agendamento: 'booking appointment schedule',
  'analise de dados': 'analytics dashboard data metric',
  'análise de dados': 'analytics dashboard data metric',
  banco: 'banking fintech finance',
  'banco de dados': 'database',
  'banco digital': 'banking fintech finance',
  barbearia: 'beauty spa salon wellness',
  'base de conhecimento': 'knowledge base documentation',
  behaviour: 'behavior',
  casamento: 'wedding event planning',
  ciberseguranca: 'cybersecurity security',
  cibersegurança: 'cybersecurity security',
  clinica: 'healthcare medical clinic',
  clínica: 'healthcare medical clinic',
  'clinica medica': 'medical clinic',
  'clínica médica': 'medical clinic',
  'clinica veterinaria': 'veterinary clinic pet',
  'clínica veterinária': 'veterinary clinic pet',
  colour: 'color',
  colours: 'colors',
  'comercio eletronico': 'ecommerce store shopping retail',
  'comércio eletrônico': 'ecommerce store shopping retail',
  concessionaria: 'automotive car dealership',
  concessionária: 'automotive car dealership',
  confeitaria: 'bakery cafe',
  'consultorio odontologico': 'dental practice dentist clinic',
  'consultório odontológico': 'dental practice dentist clinic',
  contabilidade: 'accounting invoice billing finance',
  'controle de estoque': 'inventory stock management',
  'curso online': 'online course learning education',
  'cursos online': 'online course learning education',
  customisation: 'customization',
  'dark-mode': 'dark',
  darkmode: 'dark',
  dentista: 'dental practice dentist clinic',
  drogaria: 'pharmacy drug store',
  'e-commerce': 'ecommerce',
  ecサイト: 'ecommerce store shopping retail',
  educacao: 'education learning school',
  educação: 'education learning school',
  'ensino a distancia': 'online course learning education',
  'ensino a distância': 'online course learning education',
  'entrega de comida': 'food delivery order takeout',
  escola: 'education learning school',
  estetica: 'beauty spa salon wellness',
  estética: 'beauty spa salon wellness',
  estoque: 'inventory stock management',
  'estudio de fotografia': 'photography studio',
  'estúdio de fotografia': 'photography studio',
  farmacia: 'pharmacy drug store',
  farmácia: 'pharmacy drug store',
  faturamento: 'invoice billing payment',
  financas: 'finance fintech banking',
  finanças: 'finance fintech banking',
  'financas pessoais': 'personal finance tracker budget expense',
  'finanças pessoais': 'personal finance tracker budget expense',
  fotografia: 'photography studio',
  'gerenciamento de projetos': 'productivity project task workflow',
  'gestao de projetos': 'productivity project task workflow',
  'gestão de projetos': 'productivity project task workflow',
  hospedagem: 'hotel hospitality booking',
  igreja: 'church religious organization',
  imobiliaria: 'real estate property housing',
  imobiliária: 'real estate property housing',
  imoveis: 'real estate property housing',
  imóveis: 'real estate property housing',
  'inteligencia artificial': 'ai artificial intelligence chatbot',
  'inteligência artificial': 'ai artificial intelligence chatbot',
  jogo: 'gaming game',
  jogos: 'gaming game',
  lanchonete: 'restaurant food dining menu',
  'light-mode': 'light',
  lightmode: 'light',
  'log-in': 'login',
  'loja online': 'ecommerce store shopping retail',
  'loja virtual': 'ecommerce store shopping retail',
  'modo claro': 'light mode',
  'modo escuro': 'dark mode',
  nav: 'navigation',
  'nota fiscal': 'invoice billing receipt',
  'notas fiscais': 'invoice billing receipt',
  odontologia: 'dental practice dentist clinic',
  ong: 'non profit charity',
  organisation: 'organization',
  'organizacao sem fins lucrativos': 'non profit charity',
  'organização sem fins lucrativos': 'non profit charity',
  padaria: 'bakery cafe',
  'painel administrativo': 'admin dashboard panel saas',
  'painel de controle': 'dashboard analytics saas',
  portfólio: 'portfolio personal showcase creative',
  pousada: 'hotel hospitality booking',
  'q&a': 'question answer',
  recrutamento: 'job board recruitment',
  'rede social': 'social media community app',
  'redes sociais': 'social media community app',
  restaurante: 'restaurant food dining menu',
  'salao de beleza': 'beauty spa salon wellness',
  'salão de beleza': 'beauty spa salon wellness',
  saude: 'healthcare health medical app',
  saúde: 'healthcare health medical app',
  'saude mental': 'mental health therapy',
  'saúde mental': 'mental health therapy',
  seguradora: 'insurance policy',
  'seguranca da informacao': 'cybersecurity security',
  'segurança da informação': 'cybersecurity security',
  seguros: 'insurance policy',
  'sign-up': 'signup',
  telemedicina: 'telemedicine telehealth',
  'tema claro': 'light mode',
  'tema escuro': 'dark mode',
  turismo: 'travel tourism vacation',
  'ux/ui': 'ux ui',
  'vagas de emprego': 'job board recruitment',
  veterinaria: 'veterinary clinic pet',
  veterinária: 'veterinary clinic pet',
  veterinario: 'veterinary clinic pet',
  veterinário: 'veterinary clinic pet',
  viagem: 'travel tourism vacation',
  viagens: 'travel tourism vacation',
  // Arabic & MENA bilingual domain/style/product synonyms
  أكاديمية: 'education learning academy',
  ألعاب: 'gaming game',
  'أمن سيبراني': 'cybersecurity security',
  بسيط: 'minimalism clean',
  بنك: 'banking fintech finance',
  'تجارة إلكترونية': 'ecommerce shopping retail',
  تحليلات: 'analytics dashboard data',
  تداول: 'trading crypto fintech',
  تدريب: 'education learning training',
  تعليم: 'education learning course',
  داكن: 'dark mode',
  'ذكاء اصطناعي': 'ai artificial intelligence',
  زجاجي: 'glassmorphism glass',
  سياحة: 'travel hospitality booking',
  طبي: 'healthcare medical clinic',
  طبية: 'healthcare medical clinic',
  عقارات: 'real estate property',
  عيادة: 'healthcare medical clinic',
  فندق: 'hotel hospitality booking',
  'لوحة تحكم': 'dashboard analytics saas',
  مالي: 'fintech finance banking',
  مالية: 'fintech finance banking',
  متجر: 'ecommerce store shopping',
  مستشفى: 'healthcare hospital medical',
  مصرف: 'banking fintech finance',
  مطعم: 'restaurant food delivery',
  مظلم: 'dark mode',
  'معرض أعمال': 'portfolio agency creative',
  // Japanese
  クリニック: 'healthcare medical clinic',
  ゲーム: 'gaming esports game',
  ソーシャルメディア: 'social media community app',
  ダッシュボード: 'dashboard analytics saas',
  チャットボット: 'ai chatbot automation',
  ネットショップ: 'ecommerce store shopping retail',
  フィットネス: 'fitness gym workout health',
  フィンテック: 'fintech finance banking',
  プロジェクト管理: 'productivity project task workflow',
  ヘルスケア: 'healthcare health medical app',
  ポートフォリオ: 'portfolio personal showcase creative',
  ホテル: 'hotel hospitality booking',
  レストラン: 'restaurant food delivery menu',
  不動産: 'real estate property housing',
  // Chinese (Traditional)
  人工智慧: 'ai artificial intelligence chatbot',
  // Chinese (Simplified)
  人工智能: 'ai artificial intelligence chatbot',
  仪表盘: 'dashboard analytics saas',
  作品集: 'portfolio personal showcase creative',
  健身: 'fitness gym workout health',
  儀表板: 'dashboard analytics saas',
  儀表盤: 'dashboard analytics saas',
  分析ダッシュボード: 'analytics dashboard kpi metric',
  分析仪表盘: 'analytics dashboard kpi metric',
  分析儀表板: 'analytics dashboard kpi metric',
  医疗: 'healthcare medical clinic',
  医院: 'healthcare hospital medical',
  后台管理: 'admin dashboard panel saas',
  商城: 'ecommerce store shopping retail',
  在线教育: 'education learning course',
  外卖: 'restaurant food delivery order',
  外送: 'restaurant food delivery order',
  專案管理: 'productivity project task workflow',
  後台管理: 'admin dashboard panel saas',
  房产: 'real estate property housing',
  房地产: 'real estate property housing',
  房地產: 'real estate property housing',
  房產: 'real estate property housing',
  教育: 'education learning course',
  数据分析: 'analytics dashboard data metric',
  數據分析: 'analytics dashboard data metric',
  旅游: 'travel tourism booking hotel',
  旅行: 'travel tourism booking hotel',
  旅遊: 'travel tourism booking hotel',
  正體中文: 'chinese traditional',
  游戏: 'gaming esports game',
  电商: 'ecommerce store shopping retail',
  电子商务: 'ecommerce store shopping retail',
  知识库: 'knowledge base documentation',
  知識庫: 'knowledge base documentation',
  社交媒体: 'social media community app',
  社交媒體: 'social media community app',
  社群媒體: 'social media community app',
  简体中文: 'chinese simplified',
  管理后台: 'admin dashboard panel saas',
  管理後台: 'admin dashboard panel saas',
  管理画面: 'admin dashboard panel saas',
  簡體中文: 'chinese simplified',
  網店: 'ecommerce store shopping retail',
  網購: 'ecommerce store shopping retail',
  網路安全: 'cybersecurity security',
  線上教育: 'education learning course',
  線上課程: 'education learning course',
  繁体中文: 'chinese traditional',
  繁體中文: 'chinese traditional',
  网络安全: 'cybersecurity security',
  美容: 'beauty spa salon wellness',
  聊天机器人: 'ai chatbot automation',
  聊天機器人: 'ai chatbot automation',
  診所: 'healthcare medical clinic',
  诊所: 'healthcare medical clinic',
  資安: 'cybersecurity security',
  資料分析: 'analytics dashboard data metric',
  資訊安全: 'cybersecurity security',
  購物網站: 'ecommerce store shopping retail',
  通販: 'ecommerce store shopping retail',
  遊戲: 'gaming esports game',
  酒店: 'hotel hospitality booking',
  醫療: 'healthcare medical clinic',
  醫院: 'healthcare hospital medical',
  金融: 'fintech finance banking',
  金融科技: 'fintech finance banking',
  銀行: 'banking fintech finance',
  银行: 'banking fintech finance',
  電商: 'ecommerce store shopping retail',
  電子商務: 'ecommerce store shopping retail',
  项目管理: 'productivity project task workflow',
  飯店: 'hotel hospitality booking',
  飲食店: 'restaurant food delivery menu',
  餐厅: 'restaurant food delivery menu',
  餐廳: 'restaurant food delivery menu',
  餐饮: 'restaurant food delivery menu',
  minimalista: 'minimalism clean',
};

// Note: remove standalone "academia" to match upstream core.py comment
// (avoid rewriting English "academia").
delete SYNONYMS.academia;

const ARABIC_DIACRITICS_RE = /[\u0617-\u061A\u064B-\u0652\u0640]/g;
const CJK_CHAR_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF]/;
const CJK_RUN_RE = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF]+/g;
const ASCII_WORD_RE = /\w/;
const NON_WORD_RE = /[^\p{L}\p{N}_\s]/gu;

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

function buildSynonymRule(
  variant: string,
  canonical: string,
): { pattern: RegExp; patternStr: string; replacement: string } {
  if (CJK_CHAR_RE.test(variant)) {
    const left = ASCII_WORD_RE.test(variant[0]) ? '(?<![A-Za-z0-9_])' : '';
    const right = ASCII_WORD_RE.test(variant[variant.length - 1])
      ? '(?![A-Za-z0-9_])'
      : '';
    const patternStr = `${left}${escapeRegExp(variant)}${right}`;
    return {
      pattern: new RegExp(patternStr, 'giu'),
      patternStr,
      replacement: ` ${canonical} `,
    };
  }
  const patternStr = `(?<![\\p{L}\\p{N}_])${escapeRegExp(variant)}(?![\\p{L}\\p{N}_])`;
  return {
    pattern: new RegExp(patternStr, 'giu'),
    patternStr,
    replacement: canonical,
  };
}

const SORTED_SYNONYMS = Object.entries(SYNONYMS).sort(
  (a, b) => b[0].length - a[0].length,
);

const SYNONYM_RULES = SORTED_SYNONYMS.map(([variant, canonical]) =>
  buildSynonymRule(variant, canonical),
);

const SYNONYM_CANDIDATE_RE = new RegExp(
  `(?:${SYNONYM_RULES.map((r) => r.patternStr).join('|')})`,
  'iu',
);

/**
 * Strip Arabic diacritics and apply longest-first boundary-aware synonym normalization.
 */
export function normalizeText(text: string): string {
  let normalized = String(text ?? '').replaceAll(ARABIC_DIACRITICS_RE, '');
  if (!SYNONYM_CANDIDATE_RE.test(normalized)) {
    return normalized;
  }
  for (const rule of SYNONYM_RULES) {
    normalized = normalized.replace(rule.pattern, rule.replacement);
  }
  return normalized;
}

/**
 * Tokenize text into ASCII/Unicode word tokens (>=2 chars, stopwords removed)
 * plus CJK unigrams and bigrams so non-synonym CJK queries still match cleanly.
 */
export function tokenizeText(text: string): string[] {
  const normalized = normalizeText(String(text ?? '').toLowerCase());
  const cleaned = normalized.replaceAll(NON_WORD_RE, ' ');
  const tokens: string[] = [];

  for (const rawWord of cleaned.split(/\s+/)) {
    if (!rawWord) continue;
    if (CJK_CHAR_RE.test(rawWord)) {
      const cjkRuns = rawWord.match(CJK_RUN_RE);
      if (cjkRuns) {
        for (const run of cjkRuns) {
          for (const ch of run) {
            tokens.push(ch);
          }
          for (let i = 0; i < run.length - 1; i += 1) {
            tokens.push(run.slice(i, i + 2));
          }
        }
      }
      const nonCjk = rawWord.replaceAll(CJK_RUN_RE, ' ').trim();
      for (const part of nonCjk.split(/\s+/)) {
        if (part.length >= 2 && !STOPWORDS.has(part)) {
          tokens.push(part);
        }
      }
      continue;
    }
    if (rawWord.length >= 2 && !STOPWORDS.has(rawWord)) {
      tokens.push(rawWord);
    }
  }
  return tokens;
}

// ============ BM25 IMPLEMENTATION ============
export class BM25 {
  public avgdl = 0;
  public readonly b: number;
  public corpus: string[][] = [];
  public docFreqs: Map<string, number> = new Map();
  public docLengths: number[] = [];
  public idf: Map<string, number> = new Map();
  public readonly k1: number;
  public N = 0;
  private termFreqs: Array<Map<string, number>> = [];

  constructor(k1 = 1.5, b = 0.75) {
    this.k1 = k1;
    this.b = b;
  }

  fit(documents: string[]): void {
    this.corpus = documents.map((doc) => this.tokenize(doc));
    this.N = this.corpus.length;
    this.docFreqs.clear();
    this.idf.clear();
    this.termFreqs = [];
    if (this.N === 0) {
      this.docLengths = [];
      this.avgdl = 0;
      return;
    }
    this.docLengths = this.corpus.map((doc) => doc.length);
    const totalLength = this.docLengths.reduce((sum, len) => sum + len, 0);
    this.avgdl = totalLength / this.N || 1;

    for (const doc of this.corpus) {
      const tf = new Map<string, number>();
      for (const word of doc) {
        tf.set(word, (tf.get(word) ?? 0) + 1);
      }
      this.termFreqs.push(tf);
      for (const word of tf.keys()) {
        this.docFreqs.set(word, (this.docFreqs.get(word) ?? 0) + 1);
      }
    }

    for (const [word, freq] of this.docFreqs.entries()) {
      this.idf.set(word, Math.log((this.N - freq + 0.5) / (freq + 0.5) + 1));
    }
  }

  score(query: string): Array<[number, number]> {
    const queryTokens = this.tokenize(query);
    const scores: Array<[number, number]> = [];

    for (let idx = 0; idx < this.N; idx += 1) {
      let docScore = 0;
      const docLen = this.docLengths[idx];
      const tfMap = this.termFreqs[idx];

      for (const token of queryTokens) {
        const idfVal = this.idf.get(token);
        if (idfVal === undefined) continue;
        const tf = tfMap.get(token) ?? 0;
        if (tf === 0) continue;
        const numerator = tf * (this.k1 + 1);
        const denominator =
          tf + this.k1 * (1 - this.b + (this.b * docLen) / this.avgdl);
        docScore += (idfVal * numerator) / denominator;
      }
      scores.push([idx, docScore]);
    }

    scores.sort((a, b) => b[1] - a[1]);
    return scores;
  }

  tokenize(text: string): string[] {
    return tokenizeText(text);
  }

  vocabulary(): string[] {
    return Array.from(this.idf.keys());
  }
}

// ============ INDEX CACHE ============
const bm25Cache = new Map<string, { index: BM25; length: number }>();

export function clearBm25Cache(): void {
  bm25Cache.clear();
}

function getBm25(
  cacheKey: string,
  searchCols: readonly string[],
  data: DataRow[],
): BM25 {
  const fullKey = `${cacheKey}|${searchCols.join(',')}|v${INDEX_VERSION}`;
  const cached = bm25Cache.get(fullKey);
  if (cached && cached.length === data.length) {
    return cached.index;
  }
  const documents = data.map((row) =>
    searchCols.map((col) => String(row[col] ?? '')).join(' '),
  );
  const index = new BM25();
  index.fit(documents);
  bm25Cache.set(fullKey, { index, length: data.length });
  return index;
}

// ============ SIMILARITY & SUGGESTIONS ============
function sequenceSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  // Longest common subsequence ratio (fast, zero-dep alternative to SequenceMatcher)
  const m = a.length;
  const n = b.length;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      curr[j] =
        a[i - 1] === b[j - 1]
          ? prev[j - 1] + 1
          : Math.max(prev[j], curr[j - 1]);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  return (2 * prev[n]) / (m + n);
}

function queryCoverage(index: BM25, query: string): number {
  const tokens = new Set(index.tokenize(query));
  if (tokens.size === 0) return 0;
  let hits = 0;
  for (const token of tokens) {
    if (index.idf.has(token)) hits += 1;
  }
  return hits / tokens.size;
}

function passesThreshold(
  index: BM25,
  query: string,
  threshold: SearchThreshold,
): boolean {
  const ranked = index.score(query);
  const topScore = ranked[0]?.[1] ?? 0;
  const runnerUpScore = ranked[1]?.[1] ?? 0;
  return (
    topScore > threshold.minScore &&
    queryCoverage(index, query) >= threshold.minCoverage &&
    (threshold.minMargin <= 0 ||
      topScore - runnerUpScore >= threshold.minMargin)
  );
}

function suggestTerms(
  bm25: BM25 | null,
  query: string,
  limit = 6,
  threshold?: SearchThreshold,
): string[] {
  if (!bm25) return [];
  const queryTokens = new Set(bm25.tokenize(query));
  if (queryTokens.size === 0) return [];
  const candidates: Array<[number, number, string]> = [];
  for (const term of bm25.vocabulary()) {
    if (queryTokens.has(term)) continue;
    let maxSim = 0;
    for (const qToken of queryTokens) {
      const sim = sequenceSimilarity(qToken, term);
      if (sim > maxSim) maxSim = sim;
    }
    if (
      maxSim >= 0.72 &&
      (!threshold || passesThreshold(bm25, term, threshold))
    ) {
      candidates.push([-maxSim, -(bm25.docFreqs.get(term) ?? 0), term]);
    }
  }
  candidates.sort(
    (a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]),
  );
  return candidates.slice(0, limit).map((c) => c[2]);
}

function rowIdentities(row: DataRow, fields: readonly string[]): string[] {
  const identities: string[] = [];
  for (const field of fields) {
    const raw = row[field] ?? '';
    const values = field === 'Aliases' ? raw.split('|') : [raw];
    for (const val of values) {
      const trimmed = val.trim();
      if (trimmed) identities.push(trimmed);
    }
  }
  return identities;
}

function suggestIdentities(
  rows: DataRow[],
  query: string,
  fields: readonly string[],
  limit = 6,
): string[] {
  const queryTokens = new Set(tokenizeText(query));
  if (queryTokens.size === 0) return [];
  const foldedQuery = String(query ?? '')
    .trim()
    .toLowerCase();
  const seen = new Set<string>();
  const candidates: Array<[number, number, string]> = [];
  for (const row of rows) {
    for (const identity of rowIdentities(row, fields)) {
      if (identity.toLowerCase() === foldedQuery || seen.has(identity))
        continue;
      const idTokens = new Set(tokenizeText(identity));
      if (idTokens.size === 0) continue;
      let maxSim = 0;
      for (const src of queryTokens) {
        for (const tgt of idTokens) {
          const sim = sequenceSimilarity(src, tgt);
          if (sim > maxSim) maxSim = sim;
        }
      }
      if (maxSim >= 0.72) {
        seen.add(identity);
        candidates.push([-maxSim, idTokens.size, identity]);
      }
    }
  }
  candidates.sort(
    (a, b) => a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2]),
  );
  return candidates.slice(0, limit).map((c) => c[2]);
}

// ============ DOMAIN DETECTION ============
const PRODUCT_SEED_KEYWORDS = [
  'saas',
  'ecommerce',
  'fintech',
  'healthcare',
  'gaming',
  'portfolio',
  'crypto',
  'fitness',
  'marketplace',
  'banking',
  'cybersecurity',
  'education',
  'travel',
  'restaurant',
  'real estate',
  'social media',
  'beauty',
  'spa',
  'salon',
  'wellness',
  'booking',
];

let cachedDomainKeywords: null | Record<DomainName, string[]> = null;
let cachedProductCount = -1;

function buildDomainKeywords(
  productRows?: DataRow[],
): Record<DomainName, string[]> {
  const productSet = new Set<string>(PRODUCT_SEED_KEYWORDS);
  if (productRows) {
    for (const row of productRows) {
      const label = (row['Product Type'] ?? '')
        .replaceAll(/\([^)]*\)/g, '')
        .trim()
        .toLowerCase();
      if (label.length >= 4) productSet.add(label);
    }
  }
  const productKeywords = Array.from(productSet).sort(
    (a, b) => b.length - a.length,
  );
  return {
    chart: [
      'time series',
      'chart',
      'graph',
      'visualization',
      'trend',
      'bar chart',
      'pie',
      'scatter',
      'heatmap',
      'funnel',
      'forecast',
    ],
    color: [
      'color',
      'palette',
      'hex',
      'rgb',
      'token',
      'semantic',
      'accent',
      'destructive',
      'muted',
      'foreground',
    ],
    'google-fonts': [
      'google font',
      'font family',
      'font weight',
      'font style',
      'variable font',
      'noto',
      'font for',
      'find font',
      'font subset',
      'font language',
      'monospace font',
      'serif font',
      'sans serif font',
      'display font',
      'handwriting font',
      'font',
      'typography',
      'serif',
      'sans',
    ],
    gsap: [
      'gsap',
      'quickto',
      'scrolltrigger',
      'stagger',
      'magnetic cursor',
      'parallax',
      'page transition',
      'scroll reveal',
      'scroll-triggered',
      'scrollytelling',
      'flip plugin',
      'splittext',
      'shimmer',
      'skeleton loader',
    ],
    icons: [
      'icon',
      'icons',
      'lucide',
      'phosphor',
      'heroicons',
      'symbol',
      'glyph',
      'pictogram',
      'svg icon',
    ],
    landing: [
      'landing',
      'page',
      'cta',
      'conversion',
      'hero',
      'testimonial',
      'pricing',
      'section',
    ],
    product: productKeywords,
    react: [
      'react',
      'next.js',
      'nextjs',
      'suspense',
      'memo',
      'usecallback',
      'useeffect',
      'rerender',
      'bundle',
      'waterfall',
      'barrel',
      'dynamic import',
      'rsc',
      'server component',
    ],
    style: [
      'style',
      'design',
      'ui',
      'minimalism',
      'glassmorphism',
      'neumorphism',
      'brutalism',
      'dark mode',
      'flat',
      'aurora',
      'css',
      'implementation',
      'variable',
      'checklist',
      'tailwind',
    ],
    typography: [
      'font pairing',
      'typography pairing',
      'heading font',
      'body font',
    ],
    ux: [
      'ux',
      'usability',
      'accessibility',
      'wcag',
      'touch',
      'scroll',
      'animation',
      'keyboard',
      'navigation',
      'mobile',
    ],
    web: [
      'aria',
      'focus',
      'outline',
      'semantic',
      'virtualize',
      'autocomplete',
      'form',
      'input type',
      'preconnect',
      'drag reorder',
      'single pointer',
      'touch target',
      'native accessibility',
    ],
  };
}

function getDomainKeywords(
  productRows?: DataRow[],
): Record<DomainName, string[]> {
  const count = productRows?.length ?? 0;
  if (
    cachedDomainKeywords &&
    (productRows === undefined || cachedProductCount === count)
  ) {
    return cachedDomainKeywords;
  }
  const built = buildDomainKeywords(productRows);
  if (productRows !== undefined) {
    cachedDomainKeywords = built;
    cachedProductCount = count;
  }
  return built;
}

function containsPhrase(text: string, phrase: string): boolean {
  if (/[\p{L}\p{N}_]/u.test(phrase)) {
    const re = new RegExp(
      `(?<![\\p{L}\\p{N}_])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}_])`,
      'u',
    );
    return re.test(text);
  }
  return text.includes(phrase);
}

function rewriteQueryForDomain(
  query: string,
  domain: DomainName | undefined,
  index: BM25,
  productRows?: DataRow[],
): { rewrites: string[]; searchQuery: string } {
  if (!domain || !(domain in CSV_CONFIG)) {
    return { rewrites: [], searchQuery: query };
  }
  const keywords = getDomainKeywords(productRows)[domain];
  const normalized = normalizeText(query.toLowerCase());
  const rewrites: string[] = [];
  const replacementTerms: string[] = [];
  const domainRewrites = DOMAIN_QUERY_REWRITES[domain];

  for (const kw of keywords) {
    if (!containsPhrase(normalized, kw)) continue;
    const kwTokens = index.tokenize(kw);
    if (kwTokens.some((tok) => index.idf.has(tok))) continue;
    const replacement = domainRewrites?.[kw];
    if (replacement) {
      rewrites.push(`${kw}->${replacement}`);
      replacementTerms.push(replacement);
    }
  }
  if (replacementTerms.length === 0) {
    return { rewrites: [], searchQuery: query };
  }
  const uniqueTerms = Array.from(new Set(replacementTerms)).sort();
  const uniqueRewrites = Array.from(new Set(rewrites)).sort();
  return {
    rewrites: uniqueRewrites,
    searchQuery: `${query} ${uniqueTerms.join(' ')}`,
  };
}

const DOMAIN_TIEBREAK_ORDER: readonly DomainName[] = [
  'ux',
  'product',
  'style',
  'color',
  'typography',
  'google-fonts',
  'chart',
  'landing',
  'icons',
  'gsap',
  'react',
  'web',
];

const DOMAIN_TIEBREAK_RANK = new Map<DomainName, number>(
  DOMAIN_TIEBREAK_ORDER.map((domain, idx) => [domain, idx]),
);

const HEX_TOKEN_RE = /(?<![\p{L}\p{N}_])#[0-9a-f]{3,8}(?![\p{L}\p{N}_])/iu;
const EXACT_HEX6_RE = /^#[0-9a-f]{6}$/i;

/**
 * Auto-detect the most relevant domain from a search query.
 */
export function detectDomain(
  query: string,
  productRows?: DataRow[],
): { domain: DomainName; runnerUp: DomainName | null } {
  const queryLower = normalizeText(String(query ?? '').toLowerCase());
  const domainKeywords = getDomainKeywords(productRows);

  const scores = {} as Record<DomainName, number>;
  for (const domain of AVAILABLE_DOMAINS) {
    let total = 0;
    for (const kw of domainKeywords[domain]) {
      if (containsPhrase(queryLower, kw)) {
        const specificity = Math.max(1, kw.split(/\s+/).length);
        total += domain === 'product' ? specificity : 2 * specificity;
      }
    }
    scores[domain] = total;
  }

  if (HEX_TOKEN_RE.test(queryLower)) {
    scores.color += 2;
  }

  const ranked = AVAILABLE_DOMAINS.map((domain) => ({
    domain,
    rank: DOMAIN_TIEBREAK_RANK.get(domain) ?? 999,
    score: scores[domain],
  })).sort((a, b) => b.score - a.score || a.rank - b.rank);

  const best = ranked[0];
  const domain: DomainName = best && best.score > 0 ? best.domain : 'style';
  const runnerUp = ranked[1] && ranked[1].score > 0 ? ranked[1].domain : null;
  return { domain, runnerUp };
}

// ============ ROW PROJECTION & IDENTITY ROUTING ============
function projectRow(row: DataRow, columns: readonly string[]): DataRow {
  const out: DataRow = {};
  for (const col of columns) {
    if (col in row) out[col] = row[col];
  }
  return out;
}

function exactMatchDiagnostic(
  query: string,
  reason: string,
): SearchDiagnostics {
  return {
    abstained: false,
    calibrationVersion: SEARCH_CALIBRATION_VERSION,
    margin: 0,
    normalizedQuery: normalizeText(query),
    queryRewrites: [],
    reason,
    runnerUpScore: 0,
    searchQuery: query,
    tokenCoverage: 1,
    topScore: 0,
  };
}

function styleIdentity(
  rows: DataRow[],
  query: string,
  allowContained = true,
): DataRow | null {
  const folded = String(query ?? '')
    .trim()
    .toLowerCase();
  const queryTokens = new Set(
    normalizeText(folded).match(/[\p{L}\p{N}_]+/gu) ?? [],
  );
  const genericTokens = new Set([
    'app',
    'design',
    'interface',
    'style',
    'system',
    'ui',
  ]);
  const candidates: Array<[number, number, number, DataRow]> = [];

  for (const row of rows) {
    const identities = rowIdentities(row, STYLE_IDENTITY_FIELDS);
    if (identities.some((id) => id.toLowerCase() === folded)) {
      return row;
    }
    if (!allowContained) continue;
    for (const identity of identities) {
      const idTokens = new Set(
        normalizeText(identity.toLowerCase()).match(/[\p{L}\p{N}_]+/gu) ?? [],
      );
      if (idTokens.size === 0) continue;
      let subset = true;
      let hasLong = false;
      for (const tok of idTokens) {
        if (!queryTokens.has(tok)) {
          subset = false;
          break;
        }
        if (tok.length >= 4) hasLong = true;
      }
      if (subset && hasLong) {
        let distinctive = 0;
        for (const tok of idTokens) {
          if (!genericTokens.has(tok)) distinctive += 1;
        }
        candidates.push([distinctive, idTokens.size, identity.length, row]);
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  const bestDistinct = candidates[0][0];
  const bestLen = candidates[0][1];
  const bestRows = new Map<string, DataRow>();
  for (const cand of candidates) {
    if (cand[0] === bestDistinct && cand[1] === bestLen) {
      bestRows.set(cand[3]['Style ID'] ?? '', cand[3]);
    }
  }
  return bestRows.size === 1 ? (bestRows.values().next().value ?? null) : null;
}

function exactRowIdentity(
  rows: DataRow[],
  query: string,
  fields: readonly string[],
): DataRow | null {
  const folded = String(query ?? '')
    .trim()
    .toLowerCase();
  const matches = rows.filter((row) =>
    rowIdentities(row, fields).some((id) => id.toLowerCase() === folded),
  );
  return matches.length === 1 ? matches[0] : null;
}

function styleSearchDestination(
  rows: DataRow[],
  matched: DataRow | null,
): { destination: DataRow | null; redirect: null | SearchRedirect } {
  if (!matched || (matched.Status || 'active') !== 'deprecated') {
    return { destination: matched, redirect: null };
  }
  const parentId = (matched['Parent Style ID'] ?? '').trim();
  if (parentId) {
    const parent = rows.find((row) => row['Style ID'] === parentId) ?? null;
    return { destination: parent, redirect: null };
  }
  const domain = (matched['Replacement Domain'] ?? '').trim();
  const replacementId = (matched['Replacement ID'] ?? '').trim();
  if (domain === 'style' && replacementId) {
    const replacement =
      rows.find((row) => row['Style ID'] === replacementId) ?? null;
    return { destination: replacement, redirect: null };
  }
  if (domain && replacementId) {
    return { destination: null, redirect: { domain, id: replacementId } };
  }
  return { destination: null, redirect: null };
}

function validMaxResults(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 20;
}

function normalizeRtlLevel(
  rtl: RtlLevelChoice | undefined,
  domain: DomainName | undefined,
): null | RtlLevelChoice {
  if (rtl === undefined) return null;
  const level = String(rtl).trim().toLowerCase() as RtlLevelChoice;
  if (!RTL_LEVEL_CHOICES.includes(level)) {
    throw new Error(
      `unsupported rtl level "${rtl}"; expected one of ${RTL_LEVEL_CHOICES.join(', ')}`,
    );
  }
  if (!domain || !RTL_DOMAINS.has(domain)) {
    throw new Error(
      `rtlLevel is only supported with domain "style" or "product"; got "${domain ?? 'auto'}"`,
    );
  }
  return level;
}

function rtlRowFilter(level: RtlLevelChoice): (row: DataRow) => boolean {
  if (level === 'all') {
    return (row) => RTL_LEVELS.includes((row.rtl_level ?? '') as RtlLevel);
  }
  return (row) => row.rtl_level === level;
}

function searchRowsDetailed(options: {
  cacheKey: string;
  maxResults: number;
  outputCols: readonly string[];
  productRows?: DataRow[];
  query: string;
  rankedFilter?: (row: DataRow) => boolean;
  routingDomain?: DomainName;
  rowFilter?: (row: DataRow) => boolean;
  rows: DataRow[];
  searchCols: readonly string[];
  threshold?: SearchThreshold;
}): { bm25: BM25 | null; diagnostic: SearchDiagnostics; results: DataRow[] } {
  let data = options.rows;
  if (!data || data.length === 0) {
    return {
      bm25: null,
      diagnostic: {
        abstained: true,
        calibrationVersion: SEARCH_CALIBRATION_VERSION,
        normalizedQuery: normalizeText(options.query),
        queryRewrites: [],
        reason: 'empty-data',
        searchQuery: options.query,
      },
      results: [],
    };
  }

  if (options.rowFilter) {
    data = data.filter(options.rowFilter);
    if (data.length === 0) {
      return {
        bm25: null,
        diagnostic: {
          abstained: true,
          calibrationVersion: SEARCH_CALIBRATION_VERSION,
          normalizedQuery: normalizeText(options.query),
          queryRewrites: [],
          reason: 'empty-data',
          searchQuery: options.query,
        },
        results: [],
      };
    }
  }

  // Exact #RRGGBB fast-path for color domain
  if (
    options.routingDomain === 'color' &&
    EXACT_HEX6_RE.test(options.query.trim())
  ) {
    const hexValue = options.query.trim().toLowerCase();
    const colorCols = options.outputCols.filter(
      (col) => col !== 'Product Type' && col !== 'Notes',
    );
    const matches: DataRow[] = [];
    for (const row of data) {
      if (
        colorCols.some(
          (col) => (row[col] ?? '').trim().toLowerCase() === hexValue,
        )
      ) {
        matches.push(projectRow(row, options.outputCols));
        if (matches.length >= options.maxResults) break;
      }
    }
    const reason = matches.length > 0 ? 'exact-color' : 'no-exact-color';
    const diagnostic = exactMatchDiagnostic(options.query, reason);
    if (matches.length === 0) {
      diagnostic.abstained = true;
      diagnostic.tokenCoverage = 0;
    }
    return { bm25: null, diagnostic, results: matches };
  }

  const bm25 = getBm25(options.cacheKey, options.searchCols, data);
  const { rewrites, searchQuery } = rewriteQueryForDomain(
    options.query,
    options.routingDomain,
    bm25,
    options.productRows,
  );
  let ranked = bm25.score(searchQuery);
  const threshold = options.threshold ?? NO_THRESHOLD;
  const topScore = ranked[0]?.[1] ?? 0;
  const runnerUpScore = ranked[1]?.[1] ?? 0;
  const coverage = queryCoverage(bm25, searchQuery);
  const abstain =
    topScore <= threshold.minScore ||
    coverage < threshold.minCoverage ||
    (threshold.minMargin > 0 && topScore - runnerUpScore < threshold.minMargin);

  if (options.rankedFilter) {
    const predicate = options.rankedFilter;
    ranked = ranked.filter(([idx]) => predicate(data[idx]));
  }

  const results: DataRow[] = [];
  if (!abstain) {
    for (const [idx, score] of ranked.slice(0, options.maxResults)) {
      if (score <= 0) continue;
      results.push(projectRow(data[idx], options.outputCols));
    }
  }

  const diagnostic: SearchDiagnostics = {
    abstained: abstain,
    calibrationVersion: SEARCH_CALIBRATION_VERSION,
    margin: topScore - runnerUpScore,
    normalizedQuery: normalizeText(options.query),
    queryRewrites: rewrites,
    reason: abstain ? 'low-confidence' : 'matched',
    runnerUpScore,
    searchQuery,
    tokenCoverage: coverage,
    topScore,
  };

  return { bm25, diagnostic, results };
}

// ============ PUBLIC SEARCH APIS ============
export interface SearchDomainOptions {
  diagnostics?: boolean;
  domain?: DomainName;
  includeDeprecated?: boolean;
  maxResults?: number;
  rtlLevel?: RtlLevelChoice;
}

/**
 * Search any of the 12 core UI/UX Pro Max domains with optional auto-detection,
 * RTL level filtering (`style`/`product`), and exact `#RRGGBB` fast-path (`color`).
 */
export async function searchDomain(
  query: string,
  options: SearchDomainOptions = {},
): Promise<SearchResult> {
  const maxResults = options.maxResults ?? MAX_RESULTS;
  let domain = options.domain;
  if (!validMaxResults(maxResults)) {
    return {
      count: 0,
      domain: domain ?? 'style',
      error: 'maxResults must be an integer from 1 to 20',
      query,
      results: [],
    };
  }

  const rtlLevel = normalizeRtlLevel(options.rtlLevel, domain);
  const autoDetected = domain === undefined;
  let runnerUp: DomainName | null = null;
  let styleRows: DataRow[] | null = null;
  let exactStyle: DataRow | null = null;
  let redirect: null | SearchRedirect = null;
  let productRows: DataRow[] | undefined;

  if (autoDetected) {
    styleRows = await loadDataset('styles');
    const matchedStyle = styleIdentity(styleRows, query, false);
    if (matchedStyle) {
      domain = 'style';
      const dest = styleSearchDestination(styleRows, matchedStyle);
      exactStyle = dest.destination;
      redirect = dest.redirect;
    } else {
      productRows = await loadDataset('products');
      const detected = detectDomain(query, productRows);
      domain = detected.domain;
      runnerUp = detected.runnerUp;
    }
  }

  const searchDomainKey: DomainName =
    domain && domain in CSV_CONFIG ? domain : 'style';
  const config = CSV_CONFIG[searchDomainKey];
  const rows =
    searchDomainKey === 'style' && styleRows
      ? styleRows
      : searchDomainKey === 'product' && productRows
        ? productRows
        : await loadDataset(config.dataset);

  if (!productRows) {
    productRows =
      searchDomainKey === 'product' ? rows : await loadDataset('products');
  }

  if (searchDomainKey === 'style' && exactStyle === null && redirect === null) {
    const dest = styleSearchDestination(rows, styleIdentity(rows, query));
    exactStyle = dest.destination;
    redirect = dest.redirect;
  } else if (searchDomainKey === 'landing') {
    exactStyle = exactRowIdentity(rows, query, LANDING_IDENTITY_FIELDS);
  }

  if (
    rtlLevel !== null &&
    exactStyle !== null &&
    !rtlRowFilter(rtlLevel)(exactStyle)
  ) {
    exactStyle = null;
  }

  let results: DataRow[] = [];
  let bm25: BM25 | null = null;
  let diagnostic: SearchDiagnostics;

  if (exactStyle !== null) {
    results = [projectRow(exactStyle, config.outputCols)];
    diagnostic = exactMatchDiagnostic(query, 'exact-identity');
  } else if (redirect === null) {
    const queryLower = query.toLowerCase();
    const allowDeprecated =
      searchDomainKey === 'style' &&
      (Boolean(options.includeDeprecated) || /\bdeprecated\b/.test(queryLower));
    const cacheVariant =
      searchDomainKey === 'style'
        ? allowDeprecated
          ? 'all-styles'
          : 'active-only'
        : '';

    const searchOut = searchRowsDetailed({
      cacheKey: `${config.file}:${cacheVariant}`,
      maxResults,
      outputCols: config.outputCols,
      productRows,
      query,
      rankedFilter: rtlLevel === null ? undefined : rtlRowFilter(rtlLevel),
      routingDomain: searchDomainKey,
      rowFilter:
        searchDomainKey === 'style' && !allowDeprecated
          ? (row) => (row.Status || 'active') === 'active'
          : undefined,
      rows,
      searchCols: config.searchCols,
      threshold: SEARCH_THRESHOLDS[searchDomainKey],
    });
    results = searchOut.results;
    bm25 = searchOut.bm25;
    diagnostic = searchOut.diagnostic;
  } else {
    diagnostic = {
      abstained: true,
      calibrationVersion: SEARCH_CALIBRATION_VERSION,
      normalizedQuery: normalizeText(query),
      queryRewrites: [],
      reason: 'cross-domain-redirect',
      searchQuery: query,
    };
  }

  if (
    searchDomainKey === 'icons' &&
    containsPhrase(normalizeText(query.toLowerCase()), 'lucide')
  ) {
    results = [];
    diagnostic.abstained = true;
    diagnostic.reason = 'unsupported-library';
  }

  const out: SearchResult = {
    count: results.length,
    domain: domain ?? searchDomainKey,
    file: config.file,
    query,
    results,
  };
  if (autoDetected) {
    out.autoDetected = true;
    if (runnerUp) out.runnerUpDomain = runnerUp;
  }
  if (redirect) out.redirect = redirect;
  if (diagnostic.error) out.error = diagnostic.error;
  if (results.length === 0) {
    out.suggestions =
      searchDomainKey === 'landing'
        ? suggestIdentities(rows, query, LANDING_IDENTITY_FIELDS)
        : suggestTerms(bm25, query, 6, SEARCH_THRESHOLDS[searchDomainKey]);
  }
  if (options.diagnostics) {
    out.diagnostics = diagnostic;
  }
  return out;
}

// ============ STACK SEARCH ============
function compareVersions(
  requested: readonly number[],
  current: readonly number[],
): number {
  const len = Math.min(requested.length, current.length);
  for (let i = 0; i < len; i += 1) {
    if (requested[i] !== current[i]) return requested[i] - current[i];
  }
  return 0;
}

function stackQueryRequestsLegacy(query: string, stack: StackName): boolean {
  const normalized = normalizeText(String(query ?? '').toLowerCase());
  if (LEGACY_ONLY_STACKS.has(stack)) return true;

  const currentVersion = STACK_CURRENT_VERSIONS[stack];
  const stackName = STACK_QUERY_NAMES[stack];
  const migrationIntent =
    /\b(?:migrat\w*|upgrad\w*|replac\w*|instead|modern|current)\b/.test(
      normalized,
    );

  if (currentVersion && stackName) {
    const versionRe = new RegExp(
      `\\b(?:${stackName})\\s*(?:sdk|ui)?\\s*(?:[@(]\\s*)?(?:v(?:ersion)?\\s*)?(\\d+)(?:\\.(\\d+))?(?!\\w)\\s*\\)?`,
      'g',
    );
    const requestedVersions: number[][] = [];
    for (const match of normalized.matchAll(versionRe)) {
      const parts = [Number(match[1])];
      if (match[2] !== undefined) parts.push(Number(match[2]));
      requestedVersions.push(parts);
    }
    if (stack === 'threejs') {
      for (const match of normalized.matchAll(/\br(\d+)\b/g)) {
        requestedVersions.push([0, Number(match[1])]);
      }
    }
    if (requestedVersions.length > 0) {
      if (
        migrationIntent &&
        requestedVersions.some((v) => compareVersions(v, currentVersion) >= 0)
      ) {
        return false;
      }
      return requestedVersions.every(
        (v) => compareVersions(v, currentVersion) < 0,
      );
    }
  }
  if (migrationIntent) return false;
  return /\b(?:legacy|deprecated)\b/.test(normalized);
}

function stackRowFilter(
  rows: DataRow[],
  query: string,
  stack: StackName,
): { filter: (row: DataRow) => boolean; variant: string } {
  const statuses = new Set(rows.map((row) => row.Status || 'unverified'));
  const hasLegacy = statuses.has('deprecated');
  const requestsLegacy = stackQueryRequestsLegacy(query, stack);

  let statusFilter: (row: DataRow) => boolean;
  let variant: string;
  if (hasLegacy && requestsLegacy) {
    statusFilter = (row) => row.Status === 'deprecated';
    variant = 'legacy-only';
  } else if (requestsLegacy && STACK_CURRENT_VERSIONS[stack]) {
    return { filter: () => false, variant: 'legacy-unavailable' };
  } else if (statuses.has('active')) {
    statusFilter = (row) => row.Status === 'active';
    variant = 'current-only';
  } else {
    statusFilter = (row) => (row.Status || 'unverified') !== 'deprecated';
    variant = 'non-legacy';
  }

  if (stack !== 'shadcn') {
    return { filter: statusFilter, variant };
  }
  const normalized = normalizeText(String(query ?? '').toLowerCase());
  let requestedBase = '';
  if (normalized.includes('base ui')) requestedBase = 'base';
  else if (normalized.includes('react aria')) requestedBase = 'aria';
  else if (normalized.includes('radix') || normalized.includes('aschild')) {
    requestedBase = 'radix';
  } else {
    return { filter: statusFilter, variant };
  }

  const matchesBase = (row: DataRow): boolean => {
    const match = /\bbase=([^;]+)/.exec(
      (row['Applies To'] ?? '').toLowerCase(),
    );
    const bases = match ? match[1].split('|') : [];
    return statusFilter(row) && bases.includes(requestedBase);
  };
  return { filter: matchesBase, variant: `${variant};base=${requestedBase}` };
}

function exactStackIdentifier(
  rows: DataRow[],
  query: string,
  rowFilter: (row: DataRow) => boolean,
): DataRow | null {
  const identifier = String(query ?? '').trim();
  if (identifier.length < 6 || /\s/.test(identifier)) return null;
  const pattern = new RegExp(
    `(?<![A-Za-z0-9_])${escapeRegExp(identifier)}(?![A-Za-z0-9_])`,
    'i',
  );
  const fields = [
    'Guideline',
    'Description',
    'Do',
    "Don't",
    'Code Good',
    'Code Bad',
  ];
  const matches = rows.filter(
    (row) => rowFilter(row) && fields.some((f) => pattern.test(row[f] ?? '')),
  );
  return matches.length === 1 ? matches[0] : null;
}

function legacySuccessorGuidance(
  rows: DataRow[],
  query: string,
  stack: StackName,
  rowFilter: (row: DataRow) => boolean,
): DataRow | null {
  const normalized = normalizeText(String(query ?? '').toLowerCase());
  if (
    !LEGACY_ONLY_STACKS.has(stack) ||
    !/\b(?:brand new|new)\s+(?:app|application|project)\b/.test(normalized)
  ) {
    return null;
  }
  const matches = rows.filter(
    (row) =>
      rowFilter(row) &&
      /\b(?:prefer|choose|use)\b.+\bnew (?:apps?|projects?)\b/.test(
        `${row.Guideline ?? ''} ${row.Description ?? ''} ${row.Do ?? ''}`.toLowerCase(),
      ),
  );
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Search guidelines for any of the 23 supported framework stacks.
 */
export async function searchStack(
  query: string,
  stack: StackName,
  maxResults = MAX_RESULTS,
  diagnostics = false,
): Promise<SearchResult> {
  if (!validMaxResults(maxResults)) {
    return {
      count: 0,
      domain: 'stack',
      error: 'maxResults must be an integer from 1 to 20',
      query,
      results: [],
      stack,
    };
  }
  if (!(stack in STACK_CONFIG)) {
    return {
      count: 0,
      domain: 'stack',
      error: `Unknown stack: ${stack}. Available: ${AVAILABLE_STACKS.join(', ')}`,
      query,
      results: [],
      stack,
    };
  }

  const rows = await loadStackDataset(stack);
  const { filter: rowFilter, variant } = stackRowFilter(rows, query, stack);
  const threshold = variant === 'legacy-only' ? NO_THRESHOLD : STACK_THRESHOLD;
  const exact =
    legacySuccessorGuidance(rows, query, stack, rowFilter) ??
    exactStackIdentifier(rows, query, rowFilter);

  let results: DataRow[] = [];
  let bm25: BM25 | null = null;
  let diagnostic: SearchDiagnostics;

  if (exact) {
    results = [projectRow(exact, STACK_COLS.outputCols)];
    diagnostic = exactMatchDiagnostic(query, 'exact-identifier');
  } else {
    const searchOut = searchRowsDetailed({
      cacheKey: `${STACK_CONFIG[stack].file}:${variant}`,
      maxResults,
      outputCols: STACK_COLS.outputCols,
      query,
      rowFilter,
      rows,
      searchCols: STACK_COLS.searchCols,
      threshold,
    });
    results = searchOut.results;
    bm25 = searchOut.bm25;
    diagnostic = searchOut.diagnostic;
  }

  const out: SearchResult = {
    count: results.length,
    domain: 'stack',
    file: STACK_CONFIG[stack].file,
    query,
    results,
    stack,
  };
  if (diagnostic.error) out.error = diagnostic.error;
  if (results.length === 0) {
    out.suggestions = suggestTerms(bm25, query, 6, threshold);
  }
  if (diagnostics) out.diagnostics = diagnostic;
  return out;
}
