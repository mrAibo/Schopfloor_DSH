import type { AgentOptions } from './dsh.js'
import { DEFAULT_SSE_CONNECTIONS_PER_SESSION, parseAuthority } from './http.js'
import { AUDITOR_PRESET } from './auditor.js'

/** Per-role route: the primary DSH agent options plus optional fallback routes and effort ladder. */
export interface RoleModelConfig extends AgentOptions {
  /** Ordered fallback routes. Omitted fields inherit from the primary route. */
  fallbacks?: AgentOptions[]
  /** Ordered reasoning-effort steps from higher to lower effort; no duplicates. */
  effortLadder?: string[]
}

export interface RoleModels {
  task?: RoleModelConfig
  auditor?: RoleModelConfig
}

export interface HttpOptions {
  /** Extra trusted `host[:port]` authorities besides loopback hosts. */
  trustedHosts?: string[]
  /** Concurrent SSE connections per session; may only be decreased from the safe default 8. */
  maxConnectionsPerSession?: number
}

export interface TaskToolPolicy {
  /** Tools a task subagent may call; omitting means all tools. May only narrow a base allowlist. */
  allow?: string[]
  /** Tools a task subagent must not call. May only expand a base denylist. */
  deny?: string[]
}

export interface TaskLimits {
  /** Absolute delegation-depth cap for task subagents; default 1, only 1 is accepted. */
  maxTaskDepth?: number
  /** Maximum number of independent task subagents started in parallel by guardian_add_tasks; default 4, only 1..4 are accepted. */
  maxConcurrentTasks?: number
  /** Agent preset for task subagents only; the auditor preset is forbidden here. */
  taskAgentPreset?: string
  /** Tool allow/deny policy enforced for active task subagent children. */
  taskTools?: TaskToolPolicy
}

/**
 * Advisory request/token budget. These limits are informational only and are
 * never enforced; DSH does not expose exact token usage, so token accounting is
 * reported as unknown rather than invented. A `hard` budget is rejected.
 */
export interface BudgetOptions {
  mode?: 'advisory'
  maxRequests?: number
  maxTokens?: number
}

export interface GuardianConfig extends RoleModels {
  http?: HttpOptions
  limits?: TaskLimits
  budget?: BudgetOptions
}

/** Default absolute depth cap for task subagents: the root is 0, a task child is 1. */
export const DEFAULT_MAX_TASK_DEPTH = 1

/** Safe default for parallel task starts in one guardian_add_tasks batch. */
export const DEFAULT_MAX_CONCURRENT_TASKS = 4

/** Stable error codes for configuration validation. */
export type ConfigErrorCode = 'CONFIG_INVALID' | 'CONFIG_POLICY_WEAKENING'

/**
 * Configuration validation error with a stable `code` and the offending
 * configuration `path` (dot/bracket notation, when it applies).
 */
export class ConfigError extends Error {
  readonly code: ConfigErrorCode
  readonly path?: string

  constructor(code: ConfigErrorCode, message: string, path?: string) {
    super(message)
    this.name = 'ConfigError'
    this.code = code
    this.path = path
  }
}

const TOP_LEVEL_FIELDS = ['models', 'http', 'limits', 'budget'] as const
const ROLES = ['task', 'auditor'] as const
const MODEL_FIELDS = ['provider', 'model', 'reasoningEffort', 'maxTokens'] as const
const ROLE_FIELDS = [...MODEL_FIELDS, 'fallbacks', 'effortLadder'] as const
const HTTP_FIELDS = ['trustedHosts', 'maxConnectionsPerSession'] as const
const LIMITS_FIELDS = ['maxTaskDepth', 'maxConcurrentTasks', 'taskAgentPreset', 'taskTools'] as const
const TASK_TOOL_FIELDS = ['allow', 'deny'] as const
const BUDGET_FIELDS = ['mode', 'maxRequests', 'maxTokens'] as const
const TOOL_NAME_PATTERN = /^[A-Za-z0-9._:-]+$/
const HTTP_MAX_CONNECTIONS_MIN = 1
/** Inclusive upper bounds for advisory budget limits; anything larger is rejected. */
export const BUDGET_MAX_REQUESTS = 1_000_000
export const BUDGET_MAX_TOKENS = 1_000_000_000
export const ADVISORY_BUDGET_MODE = 'advisory'
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export interface StrictKeysOptions {
  /** What an unexpected key is called in the error message (default `field`). */
  keyKind?: string
  /** Label for the list of allowed keys in the error message (default `Fields`). */
  keysLabel?: string
}

/**
 * Rejects any key of `raw` that is not listed in `allowedKeys`.
 * Shared strict-keys check for every configuration section and for future
 * tool-policy / guard settings.
 */
export function assertStrictKeys(
  raw: Record<string, unknown>,
  path: string,
  allowedKeys: readonly string[],
  options: StrictKeysOptions = {},
): void {
  for (const key of Object.keys(raw)) {
    if (allowedKeys.includes(key)) continue
    const kind = options.keyKind ?? 'field'
    const label = options.keysLabel ?? 'Fields'
    const where = path === '' ? ' at top level' : ` in ${path}`
    throw new ConfigError(
      'CONFIG_INVALID',
      `guardian config: unknown ${kind} "${key}"${where}. ${label}: ${allowedKeys.join(', ')}.`,
      path === '' ? undefined : path,
    )
  }
}

/**
 * Requires `raw` to be a plain object whose keys are all in `allowedKeys`.
 * Rejects wrong types (null, arrays, primitives) and unknown keys.
 */
export function assertStrictObject(
  raw: unknown,
  path: string,
  allowedKeys: readonly string[],
  options: StrictKeysOptions = {},
): Record<string, unknown> {
  if (!isObject(raw)) {
    const where = path === '' ? '' : `: ${path}`
    throw new ConfigError('CONFIG_INVALID', `guardian config${where} must be an object.`, path === '' ? undefined : path)
  }
  assertStrictKeys(raw, path, allowedKeys, options)
  return raw
}

function parseStringList(raw: unknown, path: string): string[] {
  if (!Array.isArray(raw)) {
    throw new ConfigError(
      'CONFIG_INVALID',
      `guardian config: ${path} must be an array of non-empty strings.`,
      path,
    )
  }
  const result: string[] = []
  const seen = new Set<string>()
  for (let index = 0; index < raw.length; index++) {
    const entry: unknown = raw[index]
    const entryPath = `${path}[${index}]`
    if (typeof entry !== 'string' || entry.trim() === '') {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: ${entryPath} must be a non-empty string.`,
        entryPath,
      )
    }
    if (seen.has(entry)) {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: ${entryPath} duplicates "${entry}".`,
        entryPath,
      )
    }
    seen.add(entry)
    result.push(entry)
  }
  return result
}

/**
 * Monotonic `allowed` policy: the configured list may only narrow the safe
 * default allowlist (every entry must be a subset member). Duplicates,
 * non-strings and empty strings are rejected; widening is a policy weakening.
 */
export function parseAllowedPolicy(
  raw: unknown,
  baseAllowed: readonly string[],
  path: string,
): string[] {
  const allowed = parseStringList(raw, path)
  const base = new Set(baseAllowed)
  for (let index = 0; index < allowed.length; index++) {
    const entry = allowed[index]!
    if (!base.has(entry)) {
      throw new ConfigError(
        'CONFIG_POLICY_WEAKENING',
        `guardian config: ${path}[${index}] "${entry}" is not in the safe default allowed list; allowed can only be narrowed.`,
        `${path}[${index}]`,
      )
    }
  }
  return allowed
}

/**
 * Monotonic `denied` policy: the configured list may only expand the safe
 * default denylist (every base entry must remain). Duplicates, non-strings and
 * empty strings are rejected; dropping a base entry is a policy weakening.
 */
export function parseDeniedPolicy(
  raw: unknown,
  baseDenied: readonly string[],
  path: string,
): string[] {
  const denied = parseStringList(raw, path)
  const provided = new Set(denied)
  for (const required of baseDenied) {
    if (!provided.has(required)) {
      throw new ConfigError(
        'CONFIG_POLICY_WEAKENING',
        `guardian config: ${path} must keep the safe default denied entry "${required}"; denied can only be expanded.`,
        path,
      )
    }
  }
  return denied
}

export interface MonotonicLimitOptions {
  /** Smallest accepted value (inclusive). */
  min: number
  /** Safe default; larger values would weaken the limit and are rejected. */
  safeDefault: number
}

/**
 * Monotonic numeric limit: a safe integer in `[min, safeDefault]`. Values above
 * `safeDefault` attempt to loosen the limit and fail with
 * `CONFIG_POLICY_WEAKENING`; non-integers (including NaN/Infinity) and values
 * below `min` fail with `CONFIG_INVALID`.
 */
export function parseMonotonicLimit(
  raw: unknown,
  path: string,
  options: MonotonicLimitOptions,
): number {
  const { min, safeDefault } = options
  if (
    !Number.isSafeInteger(min) || !Number.isSafeInteger(safeDefault) || safeDefault < min
  ) {
    throw new ConfigError(
      'CONFIG_INVALID',
      `guardian config: ${path} has invalid limit defaults (min ${min}, safeDefault ${safeDefault}).`,
      path,
    )
  }
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
    throw new ConfigError(
      'CONFIG_INVALID',
      `guardian config: ${path} must be an integer between ${min} and ${safeDefault}.`,
      path,
    )
  }
  if (raw > safeDefault) {
    throw new ConfigError(
      'CONFIG_POLICY_WEAKENING',
      `guardian config: ${path} may only decrease the safe default (${safeDefault}); got ${raw}.`,
      path,
    )
  }
  if (raw < min) {
    throw new ConfigError(
      'CONFIG_INVALID',
      `guardian config: ${path} must be an integer between ${min} and ${safeDefault}.`,
      path,
    )
  }
  return raw
}

function parseTaskToolList(raw: unknown, path: string): string[] {
  if (!Array.isArray(raw)) {
    throw new ConfigError(
      'CONFIG_INVALID',
      `guardian config: ${path} must be an array of non-empty tool names.`,
      path,
    )
  }
  const result: string[] = []
  const seen = new Set<string>()
  for (let index = 0; index < raw.length; index++) {
    const entry: unknown = raw[index]
    const entryPath = `${path}[${index}]`
    if (typeof entry !== 'string' || entry.trim() === '') {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: ${entryPath} must be a non-empty tool name string.`,
        entryPath,
      )
    }
    const name = entry.trim()
    if (!TOOL_NAME_PATTERN.test(name)) {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: ${entryPath} "${name}" is not a valid tool name (letters, digits, ".", "_", ":" or "-").`,
        entryPath,
      )
    }
    if (seen.has(name)) {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: ${entryPath} duplicates "${name}".`,
        entryPath,
      )
    }
    seen.add(name)
    result.push(name)
  }
  return result
}

/**
 * Validates a task tool policy and merges it over an explicit base policy.
 * The child policy may only narrow the base `allow` list (when the base has
 * one) and only expand the base `deny` list. An attempt to widen `allow` or
 * drop a base `deny` entry fails with `CONFIG_POLICY_WEAKENING`. Unknown
 * fields, wrong types, empty entries, duplicates and invalid tool names fail
 * with `CONFIG_INVALID`. The base object and its arrays are never mutated.
 */
export function parseTaskToolPolicy(
  raw: unknown,
  base: TaskToolPolicy = {},
  path = 'limits.taskTools',
): TaskToolPolicy {
  const object = assertStrictObject(raw, path, TASK_TOOL_FIELDS)
  const result: TaskToolPolicy = {}
  if (object.allow !== undefined) {
    const allow = parseTaskToolList(object.allow, `${path}.allow`)
    if (base.allow !== undefined) {
      const baseAllowed = new Set(base.allow)
      for (let index = 0; index < allow.length; index++) {
        const name = allow[index]!
        if (!baseAllowed.has(name)) {
          throw new ConfigError(
            'CONFIG_POLICY_WEAKENING',
            `guardian config: ${path}.allow[${index}] "${name}" is not in the parent allowed list; allowed can only be narrowed.`,
            `${path}.allow[${index}]`,
          )
        }
      }
    }
    result.allow = allow
  } else if (base.allow !== undefined) {
    result.allow = [...base.allow]
  }
  if (object.deny !== undefined) {
    const deny = parseTaskToolList(object.deny, `${path}.deny`)
    const present = new Set(deny)
    for (const required of base.deny ?? []) {
      if (!present.has(required)) {
        throw new ConfigError(
          'CONFIG_POLICY_WEAKENING',
          `guardian config: ${path}.deny must keep the parent denied entry "${required}"; denied can only be expanded.`,
          `${path}.deny`,
        )
      }
    }
    result.deny = deny
  } else if (base.deny !== undefined) {
    result.deny = [...base.deny]
  }
  return result
}

function parseAgentOptionFields(object: Record<string, unknown>, path: string): AgentOptions {
  const options: AgentOptions = {}
  for (const field of ['provider', 'model', 'reasoningEffort'] as const) {
    const value = object[field]
    if (value === undefined) continue
    if (typeof value !== 'string' || value.trim() === '') {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: ${path}.${field} must be a non-empty string.`,
        `${path}.${field}`,
      )
    }
    options[field] = value
  }
  if (object.maxTokens !== undefined) {
    if (
      typeof object.maxTokens !== 'number'
      || !Number.isSafeInteger(object.maxTokens)
      || object.maxTokens < 1
    ) {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: ${path}.maxTokens must be a positive integer.`,
        `${path}.maxTokens`,
      )
    }
    options.maxTokens = object.maxTokens
  }
  return options
}

function parseRoleModels(raw: unknown, path: string): RoleModelConfig | undefined {
  const object = assertStrictObject(raw, path, ROLE_FIELDS)
  const options: RoleModelConfig = parseAgentOptionFields(object, path)
  if (object.fallbacks !== undefined) {
    const fallbacksPath = `${path}.fallbacks`
    if (!Array.isArray(object.fallbacks) || object.fallbacks.length === 0) {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: ${fallbacksPath} must be a non-empty array of fallback route objects.`,
        fallbacksPath,
      )
    }
    const fallbacks: AgentOptions[] = []
    for (let index = 0; index < object.fallbacks.length; index++) {
      const entryPath = `${fallbacksPath}[${index}]`
      const entry = assertStrictObject(object.fallbacks[index], entryPath, MODEL_FIELDS)
      const fallback = parseAgentOptionFields(entry, entryPath)
      if (Object.keys(fallback).length === 0) {
        throw new ConfigError(
          'CONFIG_INVALID',
          `guardian config: ${entryPath} must not be empty.`,
          entryPath,
        )
      }
      fallbacks.push(fallback)
    }
    options.fallbacks = fallbacks
  }
  if (object.effortLadder !== undefined) {
    const ladderPath = `${path}.effortLadder`
    const ladder = parseStringList(object.effortLadder, ladderPath)
    if (ladder.length === 0) {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: ${ladderPath} must not be empty.`,
        ladderPath,
      )
    }
    options.effortLadder = ladder
  }
  return Object.keys(options).length > 0 ? options : undefined
}

/**
 * Expands a role configuration into the deterministic sequence of DSH agent
 * options candidates: primary first, then fallbacks in order; on each route the
 * reasoning effort starts at that route's base effort and only descends the
 * ladder. Fallback fields not set on the fallback inherit from the primary.
 */
export function expandRoleCandidates(role: RoleModelConfig): AgentOptions[] {
  const ladder = role.effortLadder ?? []
  const pick = (source: AgentOptions): AgentOptions => {
    const picked: AgentOptions = {}
    if (source.provider !== undefined) picked.provider = source.provider
    if (source.model !== undefined) picked.model = source.model
    if (source.reasoningEffort !== undefined) picked.reasoningEffort = source.reasoningEffort
    if (source.maxTokens !== undefined) picked.maxTokens = source.maxTokens
    return picked
  }
  const routes: AgentOptions[] = [pick(role)]
  for (const fallback of role.fallbacks ?? []) {
    routes.push(pick({
      provider: fallback.provider ?? role.provider,
      model: fallback.model ?? role.model,
      reasoningEffort: fallback.reasoningEffort ?? role.reasoningEffort,
      maxTokens: fallback.maxTokens ?? role.maxTokens,
    }))
  }
  const candidates: AgentOptions[] = []
  for (const route of routes) {
    const base = route.reasoningEffort
    let efforts: Array<string | undefined>
    if (base === undefined) {
      efforts = ladder.length > 0 ? [...ladder] : [undefined]
    } else {
      const at = ladder.indexOf(base)
      efforts = at >= 0 ? ladder.slice(at) : [base, ...ladder]
    }
    for (const effort of efforts) {
      const candidate: AgentOptions = {}
      if (route.provider !== undefined) candidate.provider = route.provider
      if (route.model !== undefined) candidate.model = route.model
      if (effort !== undefined) candidate.reasoningEffort = effort
      if (route.maxTokens !== undefined) candidate.maxTokens = route.maxTokens
      candidates.push(candidate)
    }
  }
  return candidates
}

function parseHttp(raw: unknown): HttpOptions | undefined {
  const object = assertStrictObject(raw, 'http', HTTP_FIELDS)
  const options: HttpOptions = {}
  const trusted = object.trustedHosts
  if (trusted !== undefined) {
    if (!Array.isArray(trusted)) {
      throw new ConfigError(
        'CONFIG_INVALID',
        'guardian config: http.trustedHosts must be an array of host[:port] authorities.',
        'http.trustedHosts',
      )
    }
    const trustedHosts: string[] = []
    for (let index = 0; index < trusted.length; index++) {
      const entry: unknown = trusted[index]
      if (typeof entry !== 'string' || entry.length === 0) {
        throw new ConfigError(
          'CONFIG_INVALID',
          `guardian config: http.trustedHosts[${index}] must be a non-empty host[:port] authority string.`,
          `http.trustedHosts[${index}]`,
        )
      }
      if (!parseAuthority(entry)) {
        throw new ConfigError(
          'CONFIG_INVALID',
          `guardian config: http.trustedHosts[${index}] must be a host[:port] authority without scheme, path, userinfo or spaces.`,
          `http.trustedHosts[${index}]`,
        )
      }
      trustedHosts.push(entry)
    }
    options.trustedHosts = trustedHosts
  }
  if (object.maxConnectionsPerSession !== undefined) {
    options.maxConnectionsPerSession = parseMonotonicLimit(
      object.maxConnectionsPerSession,
      'http.maxConnectionsPerSession',
      { min: HTTP_MAX_CONNECTIONS_MIN, safeDefault: DEFAULT_SSE_CONNECTIONS_PER_SESSION },
    )
  }
  return Object.keys(options).length > 0 ? options : undefined
}

function parseLimits(raw: unknown): TaskLimits | undefined {
  const object = assertStrictObject(raw, 'limits', LIMITS_FIELDS)
  const limits: TaskLimits = {}
  if (object.maxTaskDepth !== undefined) {
    limits.maxTaskDepth = parseMonotonicLimit(object.maxTaskDepth, 'limits.maxTaskDepth', {
      min: DEFAULT_MAX_TASK_DEPTH,
      safeDefault: DEFAULT_MAX_TASK_DEPTH,
    })
  }
  if (object.maxConcurrentTasks !== undefined) {
    limits.maxConcurrentTasks = parseMonotonicLimit(object.maxConcurrentTasks, 'limits.maxConcurrentTasks', {
      min: 1,
      safeDefault: DEFAULT_MAX_CONCURRENT_TASKS,
    })
  }
  if (object.taskAgentPreset !== undefined) {
    if (typeof object.taskAgentPreset !== 'string' || object.taskAgentPreset.trim() === '') {
      throw new ConfigError(
        'CONFIG_INVALID',
        'guardian config: limits.taskAgentPreset must be a non-empty string.',
        'limits.taskAgentPreset',
      )
    }
    const preset = object.taskAgentPreset.trim()
    if (preset === AUDITOR_PRESET) {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: limits.taskAgentPreset must not use the reserved auditor preset "${AUDITOR_PRESET}".`,
        'limits.taskAgentPreset',
      )
    }
    limits.taskAgentPreset = preset
  }
  if (object.taskTools !== undefined) {
    limits.taskTools = parseTaskToolPolicy(object.taskTools, {}, 'limits.taskTools')
  }
  return Object.keys(limits).length > 0 ? limits : undefined
}

function parseBudgetLimit(raw: unknown, path: string, maximum: number): number {
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1 || raw > maximum) {
    throw new ConfigError(
      'CONFIG_INVALID',
      `guardian config: ${path} must be an integer between 1 and ${maximum}.`,
      path,
    )
  }
  return raw
}

function parseBudget(raw: unknown): BudgetOptions | undefined {
  const object = assertStrictObject(raw, 'budget', BUDGET_FIELDS)
  const budget: BudgetOptions = {}
  if (object.mode !== undefined) {
    if (object.mode !== ADVISORY_BUDGET_MODE) {
      throw new ConfigError(
        'CONFIG_INVALID',
        `guardian config: budget.mode must be "${ADVISORY_BUDGET_MODE}"; hard budgets are not supported and are rejected rather than simulated.`,
        'budget.mode',
      )
    }
    budget.mode = ADVISORY_BUDGET_MODE
  }
  if (object.maxRequests !== undefined) {
    budget.maxRequests = parseBudgetLimit(object.maxRequests, 'budget.maxRequests', BUDGET_MAX_REQUESTS)
  }
  if (object.maxTokens !== undefined) {
    budget.maxTokens = parseBudgetLimit(object.maxTokens, 'budget.maxTokens', BUDGET_MAX_TOKENS)
  }
  return Object.keys(budget).length > 0 ? budget : undefined
}

/**
 * Per-role subagent model selection from the plugin config:
 * `{ models: { task?: AgentOptions, auditor?: AgentOptions } }`.
 * Options are passed to DSH as `agentOptions` on the corresponding subagent start.
 * Also parses the optional `http.trustedHosts` authority allowlist and the
 * monotonic `http.maxConnectionsPerSession` SSE limit, and the optional
 * `limits` section (`maxTaskDepth`, `taskAgentPreset`, `taskTools`) and the
 * optional advisory-only `budget` section (`mode`, `maxRequests`, `maxTokens`).
 * `budget.mode: "hard"` and any unknown mode are rejected with `CONFIG_INVALID`.
 * Unknown fields/types fail with `ConfigError` (`CONFIG_INVALID`), attempts to
 * weaken a monotonic policy fail with `CONFIG_POLICY_WEAKENING`.
 */
export function parseGuardianConfig(raw: unknown): GuardianConfig {
  if (raw === undefined || raw === null) return {}
  const root = assertStrictObject(raw, '', TOP_LEVEL_FIELDS)
  const config: GuardianConfig = {}
  const modelsRaw = root.models
  if (modelsRaw !== undefined) {
    const models = assertStrictObject(modelsRaw, 'models', ROLES, {
      keyKind: 'role',
      keysLabel: 'Supported roles',
    })
    for (const role of ROLES) {
      const value = models[role]
      if (value === undefined) continue
      const options = parseRoleModels(value, `models.${role}`)
      if (options) config[role] = options
    }
  }
  const httpRaw = root.http
  if (httpRaw !== undefined) {
    const http = parseHttp(httpRaw)
    if (http) config.http = http
  }
  const limitsRaw = root.limits
  if (limitsRaw !== undefined) {
    const limits = parseLimits(limitsRaw)
    if (limits) config.limits = limits
  }
  const budgetRaw = root.budget
  if (budgetRaw !== undefined) {
    const budget = parseBudget(budgetRaw)
    if (budget) config.budget = budget
  }
  return config
}
