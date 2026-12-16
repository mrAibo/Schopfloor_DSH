import type { AgentOptions } from './dsh.js'

export interface RoleModels {
  task?: AgentOptions
  auditor?: AgentOptions
}

const ROLES = ['task', 'auditor'] as const
const MODEL_FIELDS = ['provider', 'model', 'reasoningEffort', 'maxTokens'] as const
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function parseRoleModels(raw: unknown, path: string): AgentOptions | undefined {
  if (!isObject(raw)) throw new Error(`guardian config: ${path} must be an object.`)
  for (const key of Object.keys(raw)) {
    if (!(MODEL_FIELDS as readonly string[]).includes(key)) {
      throw new Error(`guardian config: unknown field "${key}" in ${path}. Fields: ${MODEL_FIELDS.join(', ')}.`)
    }
  }
  const options: AgentOptions = {}
  for (const field of ['provider', 'model', 'reasoningEffort'] as const) {
    const value = raw[field]
    if (value === undefined) continue
    if (typeof value !== 'string' || value.trim() === '') {
      throw new Error(`guardian config: ${path}.${field} must be a non-empty string.`)
    }
    options[field] = value
  }
  if (raw.maxTokens !== undefined) {
    if (typeof raw.maxTokens !== 'number' || !Number.isSafeInteger(raw.maxTokens) || raw.maxTokens < 1) {
      throw new Error(`guardian config: ${path}.maxTokens must be a positive integer.`)
    }
    options.maxTokens = raw.maxTokens
  }
  return Object.keys(options).length > 0 ? options : undefined
}

/**
 * Per-role subagent model selection from the plugin config:
 * `{ models: { task?: AgentOptions, auditor?: AgentOptions } }`.
 * Options are passed to DSH as `agentOptions` on the corresponding subagent start.
 */
export function parseGuardianConfig(raw: unknown): RoleModels {
  if (raw === undefined || raw === null) return {}
  if (!isObject(raw)) throw new Error('guardian config must be an object.')
  const modelsRaw = raw.models
  if (modelsRaw === undefined || modelsRaw === null) return {}
  if (!isObject(modelsRaw)) throw new Error('guardian config: models must be an object.')
  for (const key of Object.keys(modelsRaw)) {
    if (!(ROLES as readonly string[]).includes(key)) {
      throw new Error(`guardian config: unknown role "${key}" in models. Supported roles: ${ROLES.join(', ')}.`)
    }
  }
  const models: RoleModels = {}
  for (const role of ROLES) {
    const value = modelsRaw[role]
    if (value === undefined || value === null) continue
    const options = parseRoleModels(value, `models.${role}`)
    if (options) models[role] = options
  }
  return models
}
