import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import type {
  AgentLike, AgentOptions, AgentPresetDefinitionLike, AgentPresetsRegistryLike,
  SubagentActivationLike, SubagentsLike, ToolExec,
} from './dsh.js'
import {
  DEFAULT_MAX_CONCURRENT_TASKS, DEFAULT_MAX_TASK_DEPTH, expandRoleCandidates,
  type RoleModelConfig, type RoleModels, type TaskLimits, type TaskToolPolicy,
} from './config.js'
import { evidence } from './gates.js'
import { GuardianError, type RequirementGuardian } from './service.js'
import type {
  AcceptanceReport, AttemptClassification, AttemptRecord, EvidenceResult, NewTaskInput, Requirement, Task,
} from './types.js'
import { AUDITOR_PRESET } from './auditor.js'
import { LIMITS } from './validation.js'

export type SubagentErrorClass =
  | 'quota' | 'transient' | 'effort' | 'model-unavailable' | 'permanent' | 'cancelled' | 'unknown'

/** Route fields actually passed to DSH for a subagent start. */
export type RunRoute = AgentOptions

export interface RunResult {
  ok: boolean
  text: string
  error?: string
  route?: RunRoute
  classification?: SubagentErrorClass
  fallbackReason?: string
  attempts?: AttemptRecord[]
}

export interface RunHandle {
  childId: string
  result: Promise<RunResult>
  route?: RunRoute
  fallbackReason?: string
  attempts?: AttemptRecord[]
}

/** Единственная точка запуска субагентов: сюда позже встают волны и параллелизм. */
export interface TaskRunner {
  /** Задача: инструмент возвращается сразу, родитель получает уведомление DSH о завершении. */
  run(task: Task, prompt: string, exec: ToolExec, cwd?: string): Promise<RunHandle>
  /** Слепая приёмка: инструмент ждёт отчёт. */
  audit(prompt: string, exec: ToolExec, cwd?: string): Promise<RunHandle>
}

const SUMMARY_LIMIT = 600
export const shorten = (text: string, limit = SUMMARY_LIMIT) => (text.length > limit ? text.slice(0, limit - 1) + '…' : text)

interface ErrorDetails {
  names: string[]
  codes: string[]
  messages: string[]
  status?: number
}

function collectErrorDetails(error: unknown, details: ErrorDetails, depth = 0): void {
  if (error === undefined || error === null || depth > 4) return
  if (typeof error === 'string') {
    details.messages.push(error)
    return
  }
  if (typeof error !== 'object') {
    details.messages.push(String(error))
    return
  }
  const record = error as Record<string, unknown>
  if (typeof record.name === 'string') details.names.push(record.name)
  if (typeof record.code === 'string' || typeof record.code === 'number') details.codes.push(String(record.code))
  if (typeof record.message === 'string') details.messages.push(record.message)
  for (const key of ['status', 'statusCode']) {
    const value = record[key]
    if (details.status === undefined && typeof value === 'number'
      && Number.isInteger(value) && value >= 100 && value <= 599) {
      details.status = value
    } else if (details.status === undefined && typeof value === 'string' && /^[1-5]\d\d$/.test(value)) {
      details.status = Number(value)
    }
  }
  for (const key of ['detail', 'error_description', 'reason']) {
    const value = record[key]
    if (typeof value === 'string') details.messages.push(value)
  }
  for (const key of ['response', 'cause', 'error', 'data']) {
    const nested = record[key]
    if (nested !== undefined && nested !== null && typeof nested === 'object') {
      collectErrorDetails(nested, details, depth + 1)
    } else if (typeof nested === 'string' && (key === 'error' || key === 'data')) {
      details.messages.push(nested)
    }
  }
}

const EFFORT_MENTION = /\b(?:reasoning[\s_-]?effort|reasoning|effort)\b/i
const EFFORT_PROBLEM = /unsupported[ _-]?(?:reasoning[ _-]?)?effort|invalid[ _-]?(?:reasoning[ _-]?)?effort|unknown[ _-]?(?:reasoning[ _-]?)?effort|unsupported[ _-]?reasoning/i
const PROBLEM_WORD = /\b(?:unsupported|not support(?:ed)?|does not support|invalid|unknown|not available|out of range|must be)\b/i
const MODEL_PROBLEM = /model[_ -]?not[_ -]?found|unknown[ _-]?model|unsupported[ _-]?model|unavailable[ _-]?model|no such model|model[^\n]{0,60}(?:not found|does not exist|is unavailable|not available|is unknown|not supported|unsupported|does not support|no longer available)/i
const QUOTA_PROBLEM = /\b(?:rate[ _-]?limit(?:ed|ing)?|too many requests|quota|resource[ _-]?exhausted|insufficient[ _-]?quota)\b|(?:^|[^\d])429(?:[^\d]|$)/i
const TRANSIENT_PROBLEM = /\btimeout\b|\btimed[ _-]?out\b|\bdeadline exceeded\b|ETIMEDOUT|ECONNRESET|ECONNREFUSED|ECONNABORTED|EPIPE|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|socket hang up|connection (?:reset|refused|closed|timed out)|network error|temporar(?:il)?y unavailable|service unavailable|bad gateway|gateway timeout|overloaded(?:_error)?|internal server error|server error|try again|unexpected eof|^\s*5\d\d(?:\s|$)/i
const HTTP_5XX = /\bHTTP[^\n]{0,10}5\d\d\b|\b5\d\d\s+(?:internal server error|bad gateway|service unavailable|gateway timeout)\b/i
const CANCEL_PROBLEM = /\babort(?:ed|ing)?\b|\bcancell?(?:ed|ing|ation)\b|operation was aborted/i

/**
 * Classifies a subagent activation or runtime error into a stable category.
 * Only `quota`, `transient`, `effort` and `model-unavailable` allow trying the
 * next activation candidate; `permanent`, `cancelled` and `unknown` stop.
 */
export function classifySubagentError(error: unknown): SubagentErrorClass {
  const details: ErrorDetails = { names: [], codes: [], messages: [] }
  collectErrorDetails(error, details)
  const text = [...details.names, ...details.codes, ...details.messages].join('\n')
  const status = details.status
  const timeout = details.names.some((name) => name.toLowerCase() === 'timeouterror')
    || details.codes.some((code) => /^ETIMED?OUT$/i.test(code))
    || /\btimeout\b|\btimed[ _-]?out\b|\bdeadline exceeded\b/i.test(text)
  const cancelled = details.names.some((name) => /abort|cancel/i.test(name))
    || details.codes.some((code) => /^(?:ABORT_ERR|ERR_CANCELED)$/i.test(code))
    || CANCEL_PROBLEM.test(text)
  const effortProblem = EFFORT_PROBLEM.test(text) || (EFFORT_MENTION.test(text) && PROBLEM_WORD.test(text))
  const modelProblem = MODEL_PROBLEM.test(text)
  if (status !== undefined) {
    if (status === 401 || status === 403) return 'permanent'
    if (status === 429) return 'quota'
    if (status === 408) return 'transient'
    if (status === 499) return 'cancelled'
    if (status >= 500 && status <= 599) return 'transient'
    if (status === 400) {
      if (EFFORT_MENTION.test(text)) return 'effort'
      if (modelProblem) return 'model-unavailable'
      return 'permanent'
    }
    if (status === 404) {
      if (modelProblem) return 'model-unavailable'
      return 'permanent'
    }
    if (status >= 400 && status <= 499) {
      if (effortProblem) return 'effort'
      if (modelProblem) return 'model-unavailable'
      if (QUOTA_PROBLEM.test(text)) return 'quota'
      if (timeout) return 'transient'
      return 'permanent'
    }
  }
  if (timeout) return 'transient'
  if (cancelled) return 'cancelled'
  if (effortProblem) return 'effort'
  if (modelProblem) return 'model-unavailable'
  if (QUOTA_PROBLEM.test(text)) return 'quota'
  if (TRANSIENT_PROBLEM.test(text) || HTTP_5XX.test(text)) return 'transient'
  return 'unknown'
}

const RETRYABLE_SUBAGENT_ERRORS: ReadonlySet<SubagentErrorClass> = new Set([
  'quota', 'transient', 'effort', 'model-unavailable',
])

export function isRetryableSubagentError(classification: SubagentErrorClass): boolean {
  return RETRYABLE_SUBAGENT_ERRORS.has(classification)
}

function classifyRuntimeFailure(stopReason: string, diagnostic?: string): SubagentErrorClass {
  if (/cancel|abort/i.test(stopReason)) return 'cancelled'
  return classifySubagentError(diagnostic ?? stopReason)
}

/** Redacts credential-like fragments so no secret reaches a log, journal, error or status. */
export function redactSecrets(text: string): string {
  return text
    .replace(/\b(Authorization|Proxy-Authorization)\s*[:=]\s*[^\n]+/gi, '$1: [redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
    .replace(/\b(api[_-]?key|apikey|access[_-]?token|secret|password)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return redactSecrets(error.message || error.name)
  if (typeof error === 'string') return redactSecrets(error)
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return redactSecrets(message)
  }
  return redactSecrets(String(error))
}

function formatRoute(route: AgentOptions | undefined): string {
  if (!route) return 'DSH default'
  const base = [route.provider, route.model].filter(Boolean).join('/') || 'DSH default'
  const parts = [base]
  if (route.reasoningEffort !== undefined) parts.push(`reasoningEffort=${route.reasoningEffort}`)
  if (route.maxTokens !== undefined) parts.push(`maxTokens=${route.maxTokens}`)
  return parts.join(' ')
}

function runContext(
  route: AgentOptions | undefined,
  fallbackReason?: string,
  classification?: SubagentErrorClass,
): string | undefined {
  if (!route && !fallbackReason) return undefined
  const parts: string[] = []
  if (route) {
    const routeParts = [`provider=${route.provider ?? 'default'}`, `model=${route.model ?? 'default'}`]
    if (route.reasoningEffort !== undefined) routeParts.push(`reasoningEffort=${route.reasoningEffort}`)
    if (route.maxTokens !== undefined) routeParts.push(`maxTokens=${route.maxTokens}`)
    parts.push(`route: ${routeParts.join(' ')}`)
  }
  if (fallbackReason) parts.push(`fallback: ${fallbackReason}`)
  if (classification) parts.push(`classification: ${classification}`)
  return `[${parts.join('; ')}]`
}

function attemptText(value: string | undefined, limit: number): string | undefined {
  if (value === undefined) return undefined
  const clean = redactSecrets(value).replace(/\s+/g, ' ').trim()
  if (clean === '') return undefined
  return shorten(clean, limit)
}

function applyRouteToRecord(record: AttemptRecord, route: AgentOptions | undefined): void {
  if (!route) return
  const provider = attemptText(route.provider, LIMITS.attemptRouteField)
  const model = attemptText(route.model, LIMITS.attemptRouteField)
  const effort = attemptText(route.reasoningEffort, LIMITS.attemptRouteField)
  if (provider !== undefined) record.provider = provider
  if (model !== undefined) record.model = model
  if (effort !== undefined) record.reasoningEffort = effort
  if (route.maxTokens !== undefined && Number.isSafeInteger(route.maxTokens) && route.maxTokens >= 1) {
    record.maxTokens = route.maxTokens
  }
}

/**
 * Builds one sanitized attempt record. Only route metadata, the short slot /
 * fallback reason and the classification are kept — error bodies and secrets
 * never enter the journal.
 */
export function attemptRecordFrom(
  role: 'task' | 'auditor',
  route: AgentOptions | undefined,
  classification: AttemptClassification,
  options: { at?: string; fallback?: boolean; slot?: string; fallbackReason?: string } = {},
): AttemptRecord {
  const record: AttemptRecord = {
    role,
    at: options.at ?? new Date().toISOString(),
    classification,
    fallback: options.fallback ?? false,
  }
  const slot = attemptText(options.slot, LIMITS.attemptSlot)
  if (slot !== undefined) record.slot = slot
  const reason = attemptText(options.fallbackReason, LIMITS.attemptFallbackReason)
  if (reason !== undefined) record.fallbackReason = reason
  applyRouteToRecord(record, route)
  return record
}

export interface SubagentAttemptInfo {
  slot: string
  route?: RunRoute
  classification: SubagentErrorClass
  fallback: boolean
  at: string
  fallbackReason?: string
}

/** Live task subagent children whose active runs are subject to the task tool policy. */
export interface ActiveTaskChildren {
  add(childId: string): void
  remove(childId: string): void
  has(childId: string | undefined): boolean
}

/** Tracks task child ids only after a successful activation until its result settles. */
export function createActiveTaskChildren(): ActiveTaskChildren {
  const ids = new Set<string>()
  return {
    add: (childId) => { ids.add(childId) },
    remove: (childId) => { ids.delete(childId) },
    has: (childId) => typeof childId === 'string' && ids.has(childId),
  }
}

export interface TaskGuardExec {
  name: string
  agent?: AgentLike
}

/**
 * Guard predicate for the task tool policy. Only active task subagent children
 * (matched by `exec.agent.session.id` == activation `childId`) are restricted;
 * parent agents, the auditor and any other agent are left alone. When `allow`
 * is set a tool outside it is denied; a tool in `deny` is always denied.
 */
export function checkTaskTool(
  exec: TaskGuardExec,
  policy: TaskToolPolicy,
  children: ActiveTaskChildren,
): string | undefined {
  const childId = exec.agent?.session?.id
  if (!children.has(childId)) return undefined
  if (policy.allow !== undefined && !policy.allow.includes(exec.name)) {
    return `tool "${exec.name}" is not allowed for this Shopfloor task subagent.`
  }
  if (policy.deny !== undefined && policy.deny.includes(exec.name)) {
    return `tool "${exec.name}" is denied for Shopfloor task subagents.`
  }
  return undefined
}

/** Id of the guard row injected into every dynamic task preset. */
export const TASK_GUARD_PLUGIN_ID = 'shopfloor-task-tool-guard'
/** Package export name of the task guard plugin row. */
export const TASK_GUARD_PLUGIN_NAME = '@mraibo/dsh-shopfloor/task-tool-guard'

function canonicalTaskToolPolicy(policy: TaskToolPolicy): string {
  const normalize = (tools: string[] | undefined): string[] | null =>
    tools === undefined ? null : [...tools].sort()
  return JSON.stringify({ allow: normalize(policy.allow), deny: normalize(policy.deny) })
}

/**
 * Deterministic id for a dynamic task preset derived from the base preset id
 * and the effective tool policy, so identical policies reuse one registration.
 */
export function taskGuardPresetId(basePresetId: string, policy: TaskToolPolicy): string {
  const digest = createHash('sha256')
    .update(`${basePresetId}\n${canonicalTaskToolPolicy(policy)}`)
    .digest('hex')
    .slice(0, 16)
  return `shopfloor-task-${digest}`
}

function isTaskGuardRow(plugin: unknown): boolean {
  return typeof plugin === 'object' && plugin !== null
    && (plugin as { id?: unknown }).id === TASK_GUARD_PLUGIN_ID
}

function taskGuardRow(policy: TaskToolPolicy): Record<string, unknown> {
  return {
    id: TASK_GUARD_PLUGIN_ID,
    name: TASK_GUARD_PLUGIN_NAME,
    config: {
      ...(policy.allow !== undefined ? { allow: [...policy.allow] } : {}),
      ...(policy.deny !== undefined ? { deny: [...policy.deny] } : {}),
    },
  }
}

/**
 * Resolves (and registers, once per id) a dynamic agent preset that clones the
 * base preset's plugins and appends the task tool-policy guard row. Any missing
 * prerequisite fails closed before a subagent activation is attempted.
 */
async function resolveTaskPreset(
  agentPresets: AgentPresetsRegistryLike | undefined,
  limits: TaskLimits | undefined,
  exec: ToolExec,
  registered: Map<string, Promise<string>>,
): Promise<string | undefined> {
  const policy = limits?.taskTools
  if (!policy) return undefined
  if (!agentPresets) {
    throw new Error(
      '@mraibo/dsh-shopfloor: limits.taskTools requires the DSH agentPresets service; refusing to launch a task subagent without an enforced tool policy.',
    )
  }
  let basePresetId: string | undefined = limits.taskAgentPreset
  if (basePresetId === undefined && typeof agentPresets.composedPreset === 'function') {
    try {
      basePresetId = agentPresets.composedPreset(exec.agent?.ctx)
    } catch (error) {
      throw new Error(
        `@mraibo/dsh-shopfloor: limits.taskTools could not resolve the parent agent preset: ${errorMessage(error)}; refusing to launch a task subagent.`,
        { cause: error },
      )
    }
  }
  if (typeof basePresetId !== 'string' || basePresetId.trim() === '') {
    throw new Error(
      '@mraibo/dsh-shopfloor: limits.taskTools requires limits.taskAgentPreset or a parent agent bound to a composed agent preset; refusing to launch a task subagent without a base preset.',
    )
  }
  const definitions = agentPresets.definitions
  const baseDefinition = definitions?.get(basePresetId)?.config
  if (!baseDefinition || !Array.isArray(baseDefinition.plugins)) {
    throw new Error(
      `@mraibo/dsh-shopfloor: limits.taskTools could not read the plugins of base agent preset "${basePresetId}"; refusing to launch a task subagent without an enforced tool policy.`,
    )
  }
  const id = taskGuardPresetId(basePresetId, policy)
  if (definitions?.has(id)) return id
  const pending = registered.get(id)
  if (pending) return pending
  if (typeof agentPresets.register !== 'function') {
    throw new Error(
      `@mraibo/dsh-shopfloor: limits.taskTools requires agentPresets.register to create dynamic task preset "${id}"; refusing to launch a task subagent without an enforced tool policy.`,
    )
  }
  const plugins = [...baseDefinition.plugins.filter((plugin) => !isTaskGuardRow(plugin)), taskGuardRow(policy)]
  const definition: AgentPresetDefinitionLike = {
    id,
    ...(baseDefinition.name !== undefined ? { name: baseDefinition.name } : {}),
    ...(baseDefinition.description !== undefined ? { description: baseDefinition.description } : {}),
    ...(baseDefinition.order !== undefined ? { order: baseDefinition.order } : {}),
    plugins,
  }
  const registration = (async () => {
    await agentPresets.register!(definition)
    return id
  })()
  registered.set(id, registration)
  try {
    return await registration
  } catch (error) {
    registered.delete(id)
    throw new Error(
      `@mraibo/dsh-shopfloor: failed to register dynamic task preset "${id}": ${errorMessage(error)}; refusing to launch a task subagent without an enforced tool policy.`,
      { cause: error },
    )
  }
}

/** Activation failure after trying (or refusing to try) configured candidates. */
export class SubagentLaunchError extends Error {
  readonly role: 'task' | 'auditor'
  readonly classification: SubagentErrorClass
  readonly route?: RunRoute
  readonly attempts: SubagentAttemptInfo[]
  /** Sanitized attempt journal suitable for storing on a task or acceptance report. */
  readonly journal: AttemptRecord[]

  constructor(
    role: 'task' | 'auditor',
    attempts: SubagentAttemptInfo[],
    classification: SubagentErrorClass,
    cause: unknown,
    exhausted: boolean,
  ) {
    const tried = attempts
      .map((attempt) => `${attempt.slot} ${formatRoute(attempt.route)} -> ${attempt.classification}`)
      .join('; ')
    const reason = exhausted
      ? `all ${attempts.length} candidate(s) failed; last classification ${classification}`
      : `stopped at ${classification}; not retryable`
    const last = redactSecrets(errorMessage(cause)).replace(/\s+/g, ' ').trim()
    super(
      `Subagent activation failed for ${role} role (${reason}). Attempts: ${tried}.${last ? ` Last error: ${shorten(last, 300)}` : ''}`,
      cause !== undefined ? { cause } : undefined,
    )
    this.name = 'SubagentLaunchError'
    this.role = role
    this.classification = classification
    this.route = attempts[attempts.length - 1]?.route
    this.attempts = attempts.map((attempt) => ({ ...attempt }))
    this.journal = attempts.map((attempt) => attemptRecordFrom(
      role,
      attempt.route,
      attempt.classification,
      {
        at: attempt.at,
        fallback: attempt.fallback,
        slot: attempt.slot,
        ...(attempt.fallbackReason !== undefined ? { fallbackReason: attempt.fallbackReason } : {}),
      },
    ))
  }
}

function withContext(text: string | undefined, context: string | undefined, limit: number): string | undefined {
  if (!context) return text === undefined ? undefined : shorten(text, limit)
  if (!text) return shorten(context, limit)
  const budget = limit - context.length - 1
  if (budget < 1) return shorten(context, limit)
  return `${shorten(text, budget)}\n${context}`
}

function summaryWithContext(text: string, context: string | undefined): string {
  const base = shorten(text)
  if (!context) return base
  return shorten(`${base}\n${context}`, LIMITS.taskSummary)
}

export function buildTaskPrompt(task: Task, requirements: Requirement[]): string {
  const reqs = requirements.map((r) => `${r.id}: ${r.text}`).join('\n')
  const lines = [
    `You are a subagent working on one task: ${task.title}`,
    '', 'Task description:', task.description,
    '', 'The requirements this task must satisfy, verbatim:', reqs,
  ]
  if (task.artifacts?.length) {
    lines.push('', 'Artifacts you must produce (project-relative paths):', ...task.artifacts)
  }
  if (task.acceptance?.length) {
    lines.push('', 'Acceptance criteria:', ...task.acceptance)
  }
  lines.push(
    '', 'Do the work, then reply with a short summary of what you changed and anything you could not satisfy.',
    'Do not edit the requirements manifest or its state file.',
  )
  return lines.join('\n')
}

export interface AuditEvidenceContext {
  tasks: Task[]
  report: EvidenceResult
}

function buildAuditEvidenceLines(context: AuditEvidenceContext): string[] {
  const lines = ['', 'Declared artifacts and acceptance criteria per work item:']
  if (context.tasks.length === 0) lines.push('- (none declared)')
  for (const item of context.tasks) {
    lines.push(`- Entry ${item.id}:`)
    if (item.artifacts?.length) lines.push('  Artifacts:', ...item.artifacts.map((artifact) => `    ${artifact}`))
    if (item.acceptance?.length) lines.push('  Acceptance criteria:', ...item.acceptance.map((criterion) => `    ${criterion}`))
    if (!item.artifacts?.length && !item.acceptance?.length) lines.push('  (no declared files or criteria)')
  }
  lines.push('', context.report.ok
    ? 'Deterministic evidence check result: OK (no failures).'
    : `Deterministic evidence check result: FAILED (${context.report.failures.length} failure(s)):`)
  if (!context.report.ok) {
    for (const item of context.report.failures) {
      lines.push(`- Entry ${item.taskId}${item.artifact !== undefined ? ` artifact ${JSON.stringify(item.artifact)}` : ''}: ${item.code} — ${item.message}`)
    }
  }
  lines.push(
    '',
    'The deterministic evidence check is authoritative: if it is FAILED, do not reply "No mismatches"; report those failures.',
  )
  return lines
}

/** Аудитор видит только исходный текст и путь проекта; правами его ограничивают пресет и guard. */
export function buildAuditPrompt(sourceText: string, projectRoot: string, evidenceContext?: AuditEvidenceContext, withdrawn: string[] = []): string {
  const lines = [
    'You are an independent acceptance reviewer. You know nothing about how the work was carried out.',
    `The project is at: ${projectRoot}`,
    '', 'The original requirements, verbatim:', '<<<', sourceText, '>>>',
    '', 'Inspect the project files and check each requirement against what is really there.',
    'Reply with a list of mismatches: for each, quote the requirement and say what is missing or wrong.',
    'If everything matches, reply exactly: "No mismatches".',
    'Do not modify any files.',
    'The `.dsh/` directory and `guardian_*` tools are unavailable to you.',
  ]
  if (withdrawn.length) {
    lines.push(
      '', 'The user has since withdrawn the requirements below. Do not check them and do not report them as missing:',
      ...withdrawn.map((text) => `- ${text}`),
    )
  }
  if (evidenceContext) lines.push(...buildAuditEvidenceLines(evidenceContext))
  return lines.join('\n')
}

export function createSpawnRunner(
  subagents: SubagentsLike,
  models: RoleModels = {},
  log?: (message: string) => void,
  limits?: TaskLimits,
  activeTaskChildren?: ActiveTaskChildren,
  agentPresets?: AgentPresetsRegistryLike,
): TaskRunner {
  const registeredTaskPresets = new Map<string, Promise<string>>()
  const start = async (
    role: 'task' | 'auditor',
    label: string,
    prompt: string,
    exec: ToolExec,
    delivery: 'parent' | 'caller',
    agentPreset?: string,
    roleModel?: RoleModelConfig,
    cwd?: string,
  ): Promise<RunHandle> => {
    if (!exec.agent) throw new Error('Starting a subagent requires a calling agent.')
    const taskToolPreset = role === 'task'
      ? await resolveTaskPreset(agentPresets, limits, exec, registeredTaskPresets)
      : undefined
    const expanded = roleModel ? expandRoleCandidates(roleModel) : [undefined]
    const candidates: Array<AgentOptions | undefined> = expanded.length > 0 ? expanded : [undefined]
    const effectivePreset = role === 'task'
      ? (taskToolPreset ?? agentPreset ?? limits?.taskAgentPreset)
      : agentPreset
    // DSH 0.2.3 moved the request fields to the top level of the activation spec.
    // 0.2.2 and earlier expose waitForChildren(); keep them working with the nested shape.
    const legacy = typeof (subagents as { waitForChildren?: unknown }).waitForChildren === 'function'
    const attempts: SubagentAttemptInfo[] = []
    const journal: AttemptRecord[] = []
    for (let index = 0; index < candidates.length; index++) {
      const candidate = candidates[index]
      const route = candidate && Object.keys(candidate).length > 0 ? { ...candidate } : undefined
      const slot = index === 0 ? 'primary' : `fallback ${index}`
      const fallbackReason = index === 0
        ? undefined
        : `after ${attempts.map((attempt) => `${attempt.slot} (${attempt.classification})`).join(', ')}`
      if (route) {
        log?.(
          `@mraibo/dsh-shopfloor: ${role} subagent model: ${formatRoute(route)}`
          + (fallbackReason ? ` (fallback: ${fallbackReason})` : ''),
        )
      }
      const sharedFields = {
        prompt: [{ type: 'text', text: prompt }],
        parent: exec.agent,
        ...(effectivePreset ? { agentPreset: effectivePreset } : {}),
        ...(route ? { agentOptions: route } : {}),
        ...(cwd ? { cwd } : {}),
      }
      // Flat DSH 0.2.3+ activation takes maxDepth (absolute child depth cap).
      // The legacy 0.2.2 nested request has no confirmed maxDepth field, so it is not sent there.
      const flatFields = role === 'task'
        ? { ...sharedFields, maxDepth: limits?.maxTaskDepth ?? DEFAULT_MAX_TASK_DEPTH }
        : sharedFields
      let act: SubagentActivationLike
      try {
        act = legacy
          ? await subagents.startActivation({ provider: 'spawn', label, signal: exec.signal, delivery, request: sharedFields })
          : await subagents.startActivation({ provider: 'spawn', label, signal: exec.signal, delivery, ...flatFields })
      } catch (error) {
        let classification = classifySubagentError(error)
        if (exec.signal?.aborted) classification = 'cancelled'
        const at = new Date().toISOString()
        const attempt: SubagentAttemptInfo = {
          slot,
          ...(route ? { route: { ...route } } : {}),
          classification,
          fallback: index > 0,
          at,
          ...(fallbackReason ? { fallbackReason } : {}),
        }
        attempts.push(attempt)
        journal.push(attemptRecordFrom(role, route, classification, {
          at,
          fallback: index > 0,
          slot,
          ...(fallbackReason ? { fallbackReason } : {}),
        }))
        const retry = isRetryableSubagentError(classification) && index + 1 < candidates.length
        log?.(
          `@mraibo/dsh-shopfloor: ${role} subagent activation failed: ${formatRoute(route)} classification=${classification}; `
          + (retry ? 'trying next candidate' : 'not retrying'),
        )
        if (!retry) {
          throw new SubagentLaunchError(role, attempts, classification, error, isRetryableSubagentError(classification))
        }
        continue
      }
      const routeFields = route ? { route: { ...route } } : {}
      const fallbackFields = fallbackReason ? { fallbackReason } : {}
      const activationAt = new Date().toISOString()
      journal.push(attemptRecordFrom(role, route, 'ok', {
        at: activationAt,
        fallback: index > 0,
        slot,
        ...(fallbackReason ? { fallbackReason } : {}),
      }))
      const snapshot = (): AttemptRecord[] => journal.map((record) => ({ ...record }))
      const candidateRecord = journal[journal.length - 1]!
      const handleAttempts = snapshot()
      if (role === 'task' && activeTaskChildren) activeTaskChildren.add(act.childId)
      const settled = act.result.then(
        (r): RunResult => {
          const text = r.output.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('\n').trim()
          if (r.stopReason === 'completed') {
            return { ok: true, text, ...routeFields, ...fallbackFields, attempts: snapshot() }
          }
          const classification = classifyRuntimeFailure(r.stopReason, r.diagnostic)
          candidateRecord.classification = classification
          const error = redactSecrets(r.diagnostic ?? `stopped: ${r.stopReason}`)
          log?.(
            `@mraibo/dsh-shopfloor: ${role} subagent runtime failure: ${formatRoute(route)} classification=${classification}; not retrying`,
          )
          return { ok: false, text, error, ...routeFields, ...fallbackFields, classification, attempts: snapshot() }
        },
        (error): RunResult => {
          const classification = classifySubagentError(error)
          candidateRecord.classification = classification
          log?.(
            `@mraibo/dsh-shopfloor: ${role} subagent runtime failure: ${formatRoute(route)} classification=${classification}; not retrying`,
          )
          return {
            ok: false, text: '', error: errorMessage(error),
            ...routeFields, ...fallbackFields, classification, attempts: snapshot(),
          }
        },
      )
      if (role === 'auditor') disposeOnAbort(act, settled, exec.signal, log)
      const result = role === 'task' && activeTaskChildren
        ? settled.finally(() => { activeTaskChildren.remove(act.childId) })
        : settled
      return {
        childId: act.childId,
        result,
        ...(route ? { route: { ...route } } : {}),
        ...(fallbackReason ? { fallbackReason } : {}),
        attempts: handleAttempts,
      }
    }
    // The loop always returns a handle or throws on the last candidate.
    throw new Error(`No subagent candidate could be started for ${role} role.`)
  }
  return {
    run: (task, prompt, exec, cwd) => start('task', `${task.id} ${task.title}`, prompt, exec, 'parent', undefined, models.task, cwd),
    audit: (prompt, exec, cwd) => start('auditor', 'Blind acceptance', prompt, exec, 'caller', AUDITOR_PRESET, models.auditor, cwd),
  }
}

/** DSH ignores the activation signal once the child runs, so a stopped review must dispose it or it keeps spending tokens. */
function disposeOnAbort(
  act: SubagentActivationLike, settled: Promise<unknown>, signal: AbortSignal, log?: (message: string) => void,
): void {
  const dispose = (): void => {
    act.dispose?.().catch((error) => log?.(`@mraibo/dsh-shopfloor: could not stop the auditor subagent: ${errorMessage(error)}`))
  }
  if (signal.aborted) return dispose()
  signal.addEventListener('abort', dispose, { once: true })
  void settled.then(() => signal.removeEventListener('abort', dispose))
}

/**
 * Resolves the final attempt journal for a finished run. Real runners return
 * their own records; older or custom runners get a minimal record built from
 * the route and final classification.
 */
function finalAttempts(
  role: 'task' | 'auditor',
  initial: AttemptRecord[] | undefined,
  result: Pick<RunResult, 'ok' | 'classification' | 'route' | 'fallbackReason' | 'attempts'>,
  route: AgentOptions | undefined,
  fallbackReason: string | undefined,
): AttemptRecord[] {
  if (result.attempts !== undefined && result.attempts.length > 0) {
    return result.attempts.map((record) => ({ ...record }))
  }
  const classification: AttemptClassification = result.ok ? 'ok' : (result.classification ?? 'unknown')
  const list = initial !== undefined && initial.length > 0 ? initial.map((record) => ({ ...record })) : []
  const effectiveReason = fallbackReason ?? result.fallbackReason
  if (list.length === 0) {
    return [attemptRecordFrom(role, route ?? result.route, classification, {
      fallback: Boolean(effectiveReason),
      ...(effectiveReason ? { fallbackReason: effectiveReason } : {}),
    })]
  }
  const last = list[list.length - 1]!
  last.classification = classification
  applyRouteToRecord(last, route ?? result.route)
  if (effectiveReason) {
    const reason = attemptText(effectiveReason, LIMITS.attemptFallbackReason)
    if (reason !== undefined) {
      last.fallbackReason = reason
      last.fallback = true
    }
  }
  return list
}

const SAVE_RETRY_DELAYS_MS = [250, 1000]
const TRANSIENT_SAVE_CODES: ReadonlySet<string> = new Set(['STATE_LOCK_IO', 'STATE_LOCKED', 'REVISION_CONFLICT'])

/** A finished subagent's result must survive a briefly locked state file; domain errors are not retried. */
async function saveWithRetry<T>(save: () => Promise<T>): Promise<T> {
  for (const wait of SAVE_RETRY_DELAYS_MS) {
    try {
      return await save()
    } catch (e) {
      if (e instanceof GuardianError && !TRANSIENT_SAVE_CODES.has(e.code)) throw e
      await delay(wait)
    }
  }
  return save()
}

/**
 * Создаёт задачу с требованиями и запускает субагента. По завершении ставит задаче `done`/`failed`,
 * не меняя статусы требований (G06). При сбое запуска требования возвращаются в `open`.
 */
export async function launchTask(
  guardian: RequirementGuardian, runner: TaskRunner, root: string,
  input: NewTaskInput, exec: ToolExec,
  options: { onSettled?: () => void } = {},
): Promise<Task> {
  const { task, requirements: reqs, promotedIds, manifestCreatedAt } = await guardian.addTaskWithRequirements(root, input)
  guardian.markTaskLive(root, task.id, task.createdAt)
  let handle: RunHandle
  try {
    const state = await guardian.status(root)
    if (!state || state.createdAt !== manifestCreatedAt || !state.tasks.some((t) => t.id === task.id && t.createdAt === task.createdAt))
      throw new Error(`Task ${task.id} was replaced before its subagent started; nothing was launched.`)
    handle = await runner.run(task, buildTaskPrompt(task, reqs), exec, root)
  } catch (e) {
    guardian.releaseTask(root, task.id, task.createdAt)
    const message = redactSecrets(e instanceof Error ? e.message : String(e))
    const failedAttempts = e instanceof SubagentLaunchError && e.journal.length > 0
      ? e.journal
      : [attemptRecordFrom('task', undefined, e instanceof SubagentLaunchError ? e.classification : classifySubagentError(e))]
    await guardian.failTaskStart(
      root, task.id, task.createdAt, shorten(message, LIMITS.taskError), promotedIds, { attempts: failedAttempts },
    ).catch(() => undefined) // Best effort: after replace the old task is gone; the original error must win.
    throw e
  }
  const startAttempts = handle.attempts !== undefined && handle.attempts.length > 0
    ? handle.attempts.map((record) => ({ ...record }))
    : [attemptRecordFrom('task', handle.route, 'ok', {
      fallback: Boolean(handle.fallbackReason),
      ...(handle.fallbackReason ? { fallbackReason: handle.fallbackReason } : {}),
    })]
  let taskAttempts: AttemptRecord[] = startAttempts
  let summary: string | undefined
  // Результат привязываем к createdAt и task.id, а не только к childId: даже если запись childId не прошла,
  // завершение субагента всё равно должно закрыть задачу. Поздний результат после replace отбрасывается.
  const mine = { createdAt: task.createdAt }
  const donePromise = handle.result
    // The evidence gate runs inside guardian.updateTask on every transition to done,
    // so a task whose declared artifacts are missing becomes failed with the failures in `error`.
    .then((r) => {
      const route = r.route ?? handle.route
      const fallbackReason = r.fallbackReason ?? handle.fallbackReason
      taskAttempts = finalAttempts('task', startAttempts, r, route, fallbackReason)
      if (r.ok) {
        const text = summaryWithContext(redactSecrets(r.text), runContext(route, fallbackReason))
        summary = text
        return saveWithRetry(() => guardian.updateTask(root, task.id, {
          childId: handle.childId, status: 'done', summary: text,
        }, mine, { attempts: taskAttempts }))
      }
      return saveWithRetry(() => guardian.updateTask(root, task.id, {
        childId: handle.childId,
        status: 'failed',
        error: withContext(r.error ? redactSecrets(r.error) : undefined, runContext(route, fallbackReason, r.classification), LIMITS.taskError),
        summary: shorten(redactSecrets(r.text)),
      }, mine, { attempts: taskAttempts }))
    })
    .catch((e: Error) => guardian.updateTask(root, task.id, {
      childId: handle.childId, status: 'failed',
      error: shorten(`${summary === undefined ? '' : 'The subagent finished, but its result could not be saved: '}${redactSecrets(e.message)}`, LIMITS.taskError),
      ...(summary === undefined ? {} : { summary }),
    }, mine, { attempts: taskAttempts }))
    .catch(() => undefined) // если и запись не удалась, задачу подберёт guardian_resume.
    .finally(() => {
      guardian.releaseTask(root, task.id, task.createdAt)
      options.onSettled?.()
    })
  try {
    return await guardian.updateTask(
      root, task.id, { childId: handle.childId }, { createdAt: task.createdAt }, { attempts: startAttempts },
    )
  } catch (e) {
    if (e instanceof GuardianError && e.code === 'UNKNOWN_TASK') {
      guardian.releaseTask(root, task.id, task.createdAt)
      throw new Error(
        `Task ${task.id} started subagent ${handle.childId}, but the manifest was replaced before the task could be recorded. Its result will be ignored.`,
        { cause: e },
      )
    }
    void donePromise
    throw e
  }
}

export interface TaskBatchResult {
  index: number
  ok: boolean
  task?: Task
  error?: string
  skipped?: boolean
}

/**
 * Starts several independent tasks in parallel, bounded by `limits.maxConcurrentTasks`, and waits until every
 * finished task has been written back to the manifest. Each task still has exactly one subagent at a time;
 * this only lets distinct tasks run concurrently. A failed start does not cancel the other tasks in the batch.
 */
export async function launchTasks(
  guardian: RequirementGuardian, runner: TaskRunner, root: string,
  inputs: NewTaskInput[], exec: ToolExec,
  options: { concurrency?: number } = {},
): Promise<TaskBatchResult[]> {
  if (inputs.length === 0) return []
  const requested = options.concurrency ?? DEFAULT_MAX_CONCURRENT_TASKS
  const workers = Math.max(1, Math.min(Math.floor(requested), inputs.length))
  const results: TaskBatchResult[] = new Array(inputs.length)
  let next = 0
  const worker = async () => {
    for (;;) {
      const index = next++
      if (index >= inputs.length) return
      if (exec.signal.aborted) {
        results[index] = { index, ok: false, skipped: true, error: 'Cancelled before start: the tool call was aborted.' }
        continue
      }
      let settle!: () => void
      const settled = new Promise<void>((resolve) => { settle = resolve })
      try {
        const started = await launchTask(guardian, runner, root, inputs[index]!, exec, { onSettled: settle })
        await settled
        const state = await guardian.status(root)
        const finalTask = state?.tasks.find((t) => t.id === started.id && t.createdAt === started.createdAt)
        results[index] = { index, ok: true, task: finalTask ?? started }
      } catch (e) {
        results[index] = { index, ok: false, error: redactSecrets(e instanceof Error ? e.message : String(e)) }
      }
    }
  }
  await Promise.all(Array.from({ length: workers }, () => worker()))
  return results
}

/**
 * Слепая приёмка: ждёт отчёт и сохраняет его; статусы требований не меняет (G06).
 * На проект — одна за раз (`ACCEPTANCE_RUNNING`); остановка пользователем не затирает прошлый отчёт.
 */
export function runBlindAcceptance(guardian: RequirementGuardian, runner: TaskRunner, root: string, exec: ToolExec) {
  return guardian.withAcceptance(root, (stop) => auditProject(
    guardian, runner, root, { ...exec, signal: AbortSignal.any([exec.signal, stop]) }, stop,
  ))
}

async function auditProject(
  guardian: RequirementGuardian, runner: TaskRunner, root: string, exec: ToolExec, stop: AbortSignal,
) {
  // Не ждём субагента, который игнорирует signal: иначе после «Стоп» приёмка осталась бы занятой.
  const stopped = new Promise<never>((_, reject) => {
    stop.addEventListener('abort', () => reject(new GuardianError('ACCEPTANCE_STOPPED', 'Blind acceptance was stopped by the user.')), { once: true })
  })
  stopped.catch(() => undefined)
  const state = await guardian.status(root)
  if (!state) return undefined
  const manifestCreatedAt = state.createdAt
  const withdrawn = state.requirements.filter((r) => r.status === 'cancelled')
  const withdrawnIds = new Set(withdrawn.map((r) => r.id))
  const selected = state.tasks.filter((task) =>
    (task.artifacts !== undefined || task.acceptance !== undefined || task.evidence !== undefined)
    && !task.requirementIds.every((id) => withdrawnIds.has(id)))
  let check: EvidenceResult | undefined
  let checkedAt: string | undefined
  if (selected.length) {
    check = await evidence(root, { ...state, tasks: selected })
    checkedAt = new Date().toISOString()
  }
  const prompt = buildAuditPrompt(
    state.sourceText, root, check ? { tasks: selected, report: check } : undefined, withdrawn.map((r) => r.text),
  )
  const handle = await Promise.race([runner.audit(prompt, exec, root), stopped])
  const r = await Promise.race([handle.result, stopped])
  const route = r.route ?? handle.route
  const fallbackReason = r.fallbackReason ?? handle.fallbackReason
  const attempts = finalAttempts('auditor', handle.attempts, r, route, fallbackReason)
  const failureContext = r.ok ? undefined : runContext(route, fallbackReason, r.classification)
  const reviewerReport = r.ok
    ? (redactSecrets(r.text) || 'No output returned by acceptance reviewer.')
    : `Acceptance review failed: ${r.error ? redactSecrets(r.error) : 'unknown error'}${failureContext ? ` ${failureContext}` : ''}\n${redactSecrets(r.text)}`.trim()
  let report = reviewerReport
  if (check && !check.ok) {
    const lines = [
      `Deterministic evidence check: FAILED (${check.failures.length} failure(s)).`,
      ...check.failures.map((item) =>
        `- ${item.taskId}${item.artifact !== undefined ? ` artifact ${JSON.stringify(item.artifact)}` : ''}: ${item.code} — ${item.message}`),
      '',
    ]
    if (r.ok && r.text.trim() === 'No mismatches') {
      lines.push('The reviewer replied "No mismatches", which is overridden by the deterministic evidence failure above.')
    } else if (r.ok) {
      lines.push('Reviewer report (does not override the deterministic evidence failure):', reviewerReport)
    } else {
      lines.push(reviewerReport)
    }
    report = lines.join('\n')
  }
  const entry: AcceptanceReport = {
    at: new Date().toISOString(),
    report: shorten(report, LIMITS.acceptanceReport),
    childId: handle.childId,
    attempts,
    ...(check ? { evidence: { checkedAt: checkedAt!, ok: check.ok, failures: check.failures } } : {}),
  }
  await guardian.setAcceptance(root, entry, { expectManifestCreatedAt: manifestCreatedAt })
  return { ...entry, ok: r.ok }
}
