import type {
  ActivatedRule,
  AppliedDecisionRules,
  DecisionRuleCondition,
  DecisionRules,
} from './types';

export const CONDITION_SIGNALS: Record<
  Exclude<DecisionRuleCondition, 'must_have'>,
  readonly string[]
> = {
  if_booking: ['booking', 'appointment', 'calendar'],
  if_boutique: ['boutique'],
  if_casual: ['casual', 'playful'],
  if_checkout: ['checkout', 'payment', 'purchase'],
  if_collaboration: ['collaboration', 'multiplayer', 'co-edit'],
  if_competitive: ['competitive', 'leaderboard'],
  if_content_focused: ['content', 'article', 'reading', 'documentation'],
  if_conversion_focused: ['conversion', 'sales', 'signup', 'purchase'],
  if_creative_field: ['creative', 'artist', 'portfolio'],
  if_crop_focused: ['crop', 'farm', 'agriculture'],
  if_dashboard: ['dashboard', 'operations', 'monitoring'],
  if_data_heavy: ['data heavy', 'data-heavy', 'analytics', 'large dataset'],
  if_delivery: ['delivery', 'courier', 'shipping'],
  if_discovery_focused: ['discover', 'discovery', 'browse', 'directory'],
  if_engagement_metric: ['engagement', 'retention', 'contribution'],
  if_experience_focused: ['experience', 'immersive', 'journey'],
  if_gamification: ['gamification', 'badges', 'streak'],
  if_health: ['health', 'medical', 'patient'],
  if_hero_needed: ['hero', 'showcase', 'launch'],
  if_large_dataset: ['large dataset', 'thousands', 'millions'],
  if_light_mode_needed: ['light mode', 'light theme'],
  if_low_performance: ['low performance', 'low-end', 'slow device'],
  if_luxury: ['luxury', 'premium', 'high-end'],
  if_medication: ['medication', 'medicine', 'prescription'],
  if_meditation: ['meditation', 'breathing', 'mindfulness'],
  if_minimal_portfolio: ['minimal portfolio', 'simple portfolio'],
  if_mobile: ['mobile', 'phone', 'tablet', 'ios', 'android'],
  if_personalized: ['personalized', 'personalised', 'recommendation'],
  if_pre_launch: ['pre-launch', 'prelaunch', 'coming soon', 'waitlist'],
  if_salary_focused: ['salary', 'compensation', 'pay range'],
  if_team_collaboration: ['team collaboration', 'team workspace'],
  if_trust_needed: ['trust', 'secure', 'verified', 'authority'],
  if_ux_focused: ['ux', 'usability', 'accessibility', 'accessible'],
  if_video_ready: ['video ready', 'product video', 'demo video'],
  if_children: ['child', 'children', 'kids'],
};

export const ALLOWED_CONDITIONS: ReadonlySet<string> = new Set<string>([
  'must_have',
  ...Object.keys(CONDITION_SIGNALS),
]);

export const ACTION_PREFIXES: ReadonlySet<string> = new Set<string>([
  'constraint',
  'mode',
  'pattern',
  'style',
]);

export const TOKEN_ACTION_PREFIXES: ReadonlySet<string> = new Set<string>([
  'constraint',
  'style',
]);

const TOKEN_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function escapeRegExp(value: string): string {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
}

const CONDITION_PATTERNS = new Map<
  Exclude<DecisionRuleCondition, 'must_have'>,
  RegExp[]
>(
  (
    Object.entries(CONDITION_SIGNALS) as Array<
      [Exclude<DecisionRuleCondition, 'must_have'>, readonly string[]]
    >
  ).map(([condition, signals]) => [
    condition,
    signals.map(
      (signal) =>
        new RegExp(
          `(?<![\\p{L}\\p{N}_])${escapeRegExp(signal)}(?![\\p{L}\\p{N}_])`,
          'u',
        ),
    ),
  ]),
);

/**
 * Detect duplicate keys inside any JSON object before JSON.parse overwrites them.
 * Mirrors Python's `json.loads(..., object_pairs_hook=_object_without_duplicates)`.
 */
function assertNoDuplicateJsonKeys(raw: string): void {
  let i = 0;
  const len = raw.length;

  const skipWhitespace = (): void => {
    while (i < len && /\s/.test(raw[i])) i += 1;
  };

  const readString = (): string => {
    const start = i;
    i += 1; // skip opening quote
    while (i < len) {
      const ch = raw[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"') {
        i += 1;
        return JSON.parse(raw.slice(start, i)) as string;
      }
      i += 1;
    }
    throw new SyntaxError('Unterminated JSON string');
  };

  const scanValue = (): void => {
    skipWhitespace();
    if (i >= len) return;
    const ch = raw[i];
    if (ch === '{') {
      i += 1;
      const seen = new Set<string>();
      skipWhitespace();
      if (raw[i] === '}') {
        i += 1;
        return;
      }
      while (i < len) {
        skipWhitespace();
        if (raw[i] !== '"') break;
        const key = readString();
        if (seen.has(key)) {
          throw new Error(`duplicate decision-rule key: ${key}`);
        }
        seen.add(key);
        skipWhitespace();
        if (raw[i] === ':') i += 1;
        scanValue();
        skipWhitespace();
        if (raw[i] === ',') {
          i += 1;
          continue;
        }
        if (raw[i] === '}') {
          i += 1;
        }
        break;
      }
      return;
    }
    if (ch === '[') {
      i += 1;
      skipWhitespace();
      if (raw[i] === ']') {
        i += 1;
        return;
      }
      while (i < len) {
        scanValue();
        skipWhitespace();
        if (raw[i] === ',') {
          i += 1;
          continue;
        }
        if (raw[i] === ']') {
          i += 1;
        }
        break;
      }
      return;
    }
    if (ch === '"') {
      readString();
      return;
    }
    while (i < len && !/[\s,}\]]/.test(raw[i])) {
      i += 1;
    }
  };

  scanValue();
}

function validateAction(action: unknown): void {
  if (typeof action !== 'string' || !action.includes(':')) {
    throw new Error(`action must use a known prefix: ${String(action)}`);
  }
  const colonIdx = action.indexOf(':');
  const prefix = action.slice(0, colonIdx);
  const value = action.slice(colonIdx + 1);
  if (!ACTION_PREFIXES.has(prefix)) {
    throw new Error(`unknown decision-rule action: ${action}`);
  }
  if (TOKEN_ACTION_PREFIXES.has(prefix) && !TOKEN_RE.test(value)) {
    throw new Error(`invalid ${prefix} action value: ${value}`);
  }
  if (prefix === 'pattern' && !value.trim()) {
    throw new Error('pattern action must name a pattern');
  }
  if (prefix === 'mode' && value !== 'dark' && value !== 'light') {
    throw new Error('mode action must be dark or light');
  }
}

/**
 * Parse and strictly validate the canonical `condition -> action[]` rule JSON.
 */
export function parseDecisionRules(raw = '{}'): DecisionRules {
  const source = raw;
  let parsed: unknown;
  try {
    // Parse syntax first to preserve clean JSON error messages.
    parsed = JSON.parse(source);
    assertNoDuplicateJsonKeys(source);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.startsWith('duplicate decision-rule key:')
    ) {
      throw error;
    }
    throw new Error(
      `invalid decision-rule JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('decision rules must be a JSON object');
  }

  const record = parsed as Record<string, unknown>;
  const result: DecisionRules = {};
  for (const [condition, actions] of Object.entries(record)) {
    if (!ALLOWED_CONDITIONS.has(condition)) {
      throw new Error(`unknown decision-rule condition: ${condition}`);
    }
    if (!Array.isArray(actions) || actions.length === 0) {
      throw new Error(`${condition} must map to a non-empty action array`);
    }
    for (const action of actions) {
      validateAction(action);
    }
    const typedActions = actions as string[];
    if (typedActions.length !== new Set(typedActions).size) {
      throw new Error(`${condition} contains duplicate actions`);
    }
    result[condition as DecisionRuleCondition] = [...typedActions];
  }
  return result;
}

/**
 * Apply validated decision rules deterministically and return mutations + audit trail.
 */
export function applyDecisionRules(
  rules: DecisionRules,
  query: string,
): AppliedDecisionRules {
  const normalized = String(query ?? '').toLowerCase();
  const activated: ActivatedRule[] = [];
  const styleIds: string[] = [];
  const constraints: string[] = [];
  let pattern: null | string = null;
  let mode: 'dark' | 'light' | null = null;

  for (const [rawCondition, actions] of Object.entries(rules)) {
    if (!actions) continue;
    const condition = rawCondition as DecisionRuleCondition;
    const isActive =
      condition === 'must_have' ||
      (CONDITION_PATTERNS.get(condition)?.some((re) => re.test(normalized)) ??
        false);
    if (!isActive) continue;

    activated.push({ actions: [...actions], condition });
    for (const action of actions) {
      const colonIdx = action.indexOf(':');
      const prefix = action.slice(0, colonIdx);
      const value = action.slice(colonIdx + 1);
      if (prefix === 'style' && !styleIds.includes(value)) {
        styleIds.push(value);
      } else if (prefix === 'constraint' && !constraints.includes(value)) {
        constraints.push(value);
      } else if (prefix === 'pattern') {
        pattern = value;
      } else if (prefix === 'mode') {
        mode = value as 'dark' | 'light';
      }
    }
  }

  return {
    activated,
    constraints,
    mode,
    pattern,
    styleIds,
  };
}
