import {
  GuardianError, REQUIREMENT_STATUSES, TASK_STATUSES, type GuardianState,
} from './types.js'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== ''

const isTimestamp = (value: unknown): value is string =>
  isNonEmptyString(value) && Number.isFinite(Date.parse(value))

/**
 * Validates a persisted manifest before it is used. Only the fields the plugin relies on are
 * checked; unknown fields are preserved for forward compatibility.
 */
export function validateState(raw: unknown, label: string): GuardianState {
  const fail = (detail: string): never => {
    throw new GuardianError('STATE_CORRUPT', `State file has an unexpected shape: ${label} (${detail}). It was not overwritten.`)
  }

  if (!isRecord(raw)) return fail('root must be an object')
  if (raw.version !== 1) return fail('version must be 1')
  if (!Number.isInteger(raw.revision) || (raw.revision as number) < 0) return fail('revision must be a non-negative integer')
  if (!isNonEmptyString(raw.sourceText)) return fail('sourceText must be a non-empty string')
  if (!isTimestamp(raw.createdAt)) return fail('createdAt must be an ISO timestamp')
  if (!isTimestamp(raw.updatedAt)) return fail('updatedAt must be an ISO timestamp')
  if (!Array.isArray(raw.requirements)) return fail('requirements must be an array')
  if (!Array.isArray(raw.tasks)) return fail('tasks must be an array')

  const requirementIds = new Set<string>()
  raw.requirements.forEach((item, index) => {
    if (!isRecord(item)) return fail(`requirements[${index}] must be an object`)
    if (typeof item.id !== 'string' || !/^R\d+$/.test(item.id)) return fail(`requirements[${index}].id must look like R01`)
    if (requirementIds.has(item.id)) return fail(`duplicate requirement id ${item.id}`)
    if (!isNonEmptyString(item.text)) return fail(`requirements[${index}].text must be a non-empty string`)
    if (typeof item.status !== 'string' || !(REQUIREMENT_STATUSES as readonly string[]).includes(item.status))
      return fail(`requirements[${index}].status is invalid`)
    if (item.note !== undefined && typeof item.note !== 'string') return fail(`requirements[${index}].note must be a string`)
    if (!isTimestamp(item.updatedAt)) return fail(`requirements[${index}].updatedAt must be an ISO timestamp`)
    requirementIds.add(item.id)
  })

  const taskIds = new Set<string>()
  raw.tasks.forEach((item, index) => {
    if (!isRecord(item)) return fail(`tasks[${index}] must be an object`)
    if (typeof item.id !== 'string' || !/^T\d+$/.test(item.id)) return fail(`tasks[${index}].id must look like T01`)
    if (taskIds.has(item.id)) return fail(`duplicate task id ${item.id}`)
    if (!isNonEmptyString(item.title)) return fail(`tasks[${index}].title must be a non-empty string`)
    if (!isNonEmptyString(item.description)) return fail(`tasks[${index}].description must be a non-empty string`)
    if (typeof item.status !== 'string' || !(TASK_STATUSES as readonly string[]).includes(item.status))
      return fail(`tasks[${index}].status is invalid`)
    if (!Array.isArray(item.requirementIds) || item.requirementIds.length === 0)
      return fail(`tasks[${index}].requirementIds must be a non-empty array`)
    const refs = new Set<string>()
    for (const ref of item.requirementIds) {
      if (typeof ref !== 'string' || !requirementIds.has(ref))
        return fail(`tasks[${index}].requirementIds references unknown requirement ${String(ref)}`)
      if (refs.has(ref)) return fail(`tasks[${index}].requirementIds contains duplicate ${ref}`)
      refs.add(ref)
    }
    for (const field of ['childId', 'summary', 'error'] as const) {
      if (item[field] !== undefined && typeof item[field] !== 'string')
        return fail(`tasks[${index}].${field} must be a string`)
    }
    if (!isTimestamp(item.createdAt)) return fail(`tasks[${index}].createdAt must be an ISO timestamp`)
    if (!isTimestamp(item.updatedAt)) return fail(`tasks[${index}].updatedAt must be an ISO timestamp`)
    taskIds.add(item.id)
  })

  if (raw.acceptance !== undefined) {
    if (!isRecord(raw.acceptance)) return fail('acceptance must be an object')
    if (!isTimestamp(raw.acceptance.at)) return fail('acceptance.at must be an ISO timestamp')
    if (typeof raw.acceptance.report !== 'string') return fail('acceptance.report must be a string')
    if (raw.acceptance.childId !== undefined && typeof raw.acceptance.childId !== 'string')
      return fail('acceptance.childId must be a string')
  }

  return raw as unknown as GuardianState
}
