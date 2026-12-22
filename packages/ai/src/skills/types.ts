import type {
  SkillDefinition,
  SkillManifest,
  SkillResource,
  SkillSource,
} from '@aigen-designer/types';

export const SKILLS_STORAGE_KEY = 'aigen-ai-skills-v1';
export const SKILLS_STORAGE_VERSION = 1 as const;
export const MAX_SKILL_BODY_CHARS = 8000;
export const MAX_TOTAL_SKILLS_CHARS = 250_000;
export const MAX_CATALOG_ENTRY_CHARS = 120;
export const DEFAULT_ACTIVE_SKILLS_BUDGET_TOKENS = 5000;

export type SkillErrorCode =
  | 'body_too_large'
  | 'invalid_frontmatter'
  | 'invalid_id'
  | 'invalid_manifest'
  | 'invalid_yaml'
  | 'quota_exceeded'
  | 'storage_unavailable'
  | 'unknown';

export interface SkillValidationError {
  code: SkillErrorCode;
  message: string;
}

export interface FrontmatterParseResult {
  body: string;
  errors: SkillValidationError[];
  id?: string;
  keywords?: string[];
  manifest?: SkillManifest;
  ok: boolean;
  resources?: Record<string, SkillResource>;
  summary?: string;
}

export interface PersistedSkillsState {
  disabledSkillIds: string[];
  userSkills: SkillDefinition[];
  version: typeof SKILLS_STORAGE_VERSION;
}

export interface SkillStoreOperationResult {
  error?: SkillValidationError;
  ok: boolean;
  persisted?: boolean;
}

export interface SkillListFilter {
  enabledOnly?: boolean;
  modelInvocableOnly?: boolean;
  query?: string;
  source?: SkillSource;
  userInvocableOnly?: boolean;
}

export interface SkillSnapshot {
  disabledSkillIds: string[];
  effectiveSkills: SkillDefinition[];
  updatedAt: number;
}

export type SkillRegistryListener = (snapshot: SkillSnapshot) => void;
