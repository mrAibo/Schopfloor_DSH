import {
  GuardianError, REQUIREMENT_STATUSES, TASK_STATUSES,
  type AcceptanceReport, type GuardianErrorCode, type GuardianState, type RequirementStatus, type TaskStatus,
} from './types.js'

export const LIMITS = {
  sourceText: 200_000,
  requirementText: 20_000,
  requirementNote: 4_000,
  taskTitle: 200,
  taskDescription: 20_000,
  taskSummary: 4_000,
  taskError: 4_000,
  acceptanceReport: 50_000,
} as const

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
function fail(code: GuardianErrorCode, message: string): never {
  throw new GuardianError(code, message)
}
const isDate = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value))
const isTaskStatus = (value: unknown): value is TaskStatus =>
  typeof value === 'string' && (TASK_STATUSES as readonly string[]).includes(value)
const isRequirementStatus = (value: unknown): value is RequirementStatus =>
  typeof value === 'string' && (REQUIREMENT_STATUSES as readonly string[]).includes(value)

export const normalizeRequirementText = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase()

export function validateSourceText(text: unknown): string {
  if (typeof text !== 'string') fail('INVALID_ARGUMENT', 'Parameter "text" must be a string.')
  if (text.length > LIMITS.sourceText) fail('TEXT_TOO_LONG', `Requirements text is too long: ${text.length} characters (limit ${LIMITS.sourceText}).`)
  return text
}

export function validateRequirementText(text: string): string {
  if (text.trim() === '') fail('EMPTY_TEXT', 'A requirement text must not be empty.')
  if (text.length > LIMITS.requirementText) {
    fail('REQUIREMENT_TOO_LONG', `Requirement text is too long: ${text.length} characters (limit ${LIMITS.requirementText}).`)
  }
  return text
}

export function validateNote(note: unknown): string | undefined {
  if (note === undefined) return undefined
  if (typeof note !== 'string') fail('INVALID_ARGUMENT', 'Parameter "note" must be a string.')
  if (note.length > LIMITS.requirementNote) fail('NOTE_TOO_LONG', `Note is too long: ${note.length} characters (limit ${LIMITS.requirementNote}).`)
  return note
}

export function validateRequirementStatus(status: unknown): RequirementStatus {
  if (!isRequirementStatus(status)) {
    fail('INVALID_ARGUMENT', `Invalid status "${String(status)}". Use: ${REQUIREMENT_STATUSES.join(', ')}.`)
  }
  return status
}

export interface ValidatedTaskInput {
  title: string
  description: string
  requirementIds: string[]
}

export function validateTaskFields(input: { title?: unknown; description?: unknown; requirementIds?: unknown }): ValidatedTaskInput {
  if (typeof input.title !== 'string') fail('INVALID_ARGUMENT', 'Parameter "title" must be a string.')
  const title = input.title.trim()
  if (title === '') fail('EMPTY_TITLE', 'Task title must not be empty.')
  if (title.length > LIMITS.taskTitle) fail('TITLE_TOO_LONG', `Task title is too long: ${title.length} characters (limit ${LIMITS.taskTitle}).`)

  if (typeof input.description !== 'string') fail('INVALID_ARGUMENT', 'Parameter "description" must be a string.')
  const description = input.description.trim()
  if (description === '') fail('EMPTY_DESCRIPTION', 'Task description must not be empty.')
  if (description.length > LIMITS.taskDescription) {
    fail('DESCRIPTION_TOO_LONG', `Task description is too long: ${description.length} characters (limit ${LIMITS.taskDescription}).`)
  }

  if (!Array.isArray(input.requirementIds) || input.requirementIds.some((id) => typeof id !== 'string')) {
    fail('INVALID_ARGUMENT', 'Parameter "requirementIds" must be an array of strings.')
  }
  return { title, description, requirementIds: [...input.requirementIds] }
}

export interface ValidatedTaskPatch {
  status?: TaskStatus
  childId?: string
  summary?: string
  error?: string
}

export function validateTaskPatch(patch: unknown): ValidatedTaskPatch {
  if (!isObject(patch)) fail('INVALID_ARGUMENT', 'Task update must be an object.')
  const allowed = new Set(['status', 'childId', 'summary', 'error'])
  for (const key of Object.keys(patch)) {
    if (!allowed.has(key)) fail('INVALID_ARGUMENT', `Unknown task field: ${key}.`)
  }
  const out: ValidatedTaskPatch = {}
  if (patch.status !== undefined) {
    if (!isTaskStatus(patch.status)) fail('INVALID_ARGUMENT', `Invalid task status "${String(patch.status)}".`)
    out.status = patch.status
  }
  if (patch.childId !== undefined) {
    if (typeof patch.childId !== 'string' || patch.childId.trim() === '') fail('INVALID_ARGUMENT', 'Parameter "childId" must be a non-empty string.')
    out.childId = patch.childId
  }
  for (const field of ['summary', 'error'] as const) {
    const value = patch[field]
    if (value === undefined) continue
    if (typeof value !== 'string') fail('INVALID_ARGUMENT', `Parameter "${field}" must be a string.`)
    const limit = field === 'summary' ? LIMITS.taskSummary : LIMITS.taskError
    if (value.length > limit) fail('INVALID_ARGUMENT', `Task ${field} is too long: ${value.length} characters (limit ${limit}).`)
    out[field] = value
  }
  return out
}

export function validateAcceptanceReport(report: AcceptanceReport): AcceptanceReport {
  if (!isObject(report)) fail('INVALID_ARGUMENT', 'Acceptance report must be an object.')
  if (!isDate(report.at)) fail('INVALID_ARGUMENT', 'Acceptance report needs a valid "at" timestamp.')
  if (typeof report.report !== 'string') fail('INVALID_ARGUMENT', 'Acceptance report needs a string "report".')
  if (report.report.length > LIMITS.acceptanceReport) {
    fail('INVALID_ARGUMENT', `Acceptance report is too long: ${report.report.length} characters (limit ${LIMITS.acceptanceReport}).`)
  }
  if (report.childId !== undefined && typeof report.childId !== 'string') fail('INVALID_ARGUMENT', 'Acceptance "childId" must be a string.')
  return report
}

function corrupt(label: string, reason: string): never {
  throw new GuardianError('STATE_CORRUPT', `State file has an unexpected shape (${label}): ${reason}. It was not overwritten.`)
}

/** Validates the whole persisted state, including IDs, references, dates and size limits. */
export function validateGuardianState(raw: unknown, label = 'state'): GuardianState {
  if (!isObject(raw)) corrupt(label, 'top-level value is not an object')
  if (raw.version !== 1) corrupt(label, 'version must be 1')
  if (typeof raw.revision !== 'number' || !Number.isSafeInteger(raw.revision) || raw.revision < 0) corrupt(label, 'revision must be a non-negative integer')
  if (typeof raw.sourceText !== 'string' || raw.sourceText.trim() === '') corrupt(label, 'sourceText must be a non-empty string')
  if (raw.sourceText.length > LIMITS.sourceText) corrupt(label, `sourceText is longer than ${LIMITS.sourceText} characters`)
  if (!isDate(raw.createdAt)) corrupt(label, 'createdAt must be a valid timestamp')
  if (!isDate(raw.updatedAt)) corrupt(label, 'updatedAt must be a valid timestamp')
  if (!Array.isArray(raw.requirements)) corrupt(label, 'requirements must be an array')
  if (!Array.isArray(raw.tasks)) corrupt(label, 'tasks must be an array')

  const requirementIds = new Set<string>()
  raw.requirements.forEach((item, index) => {
    const where = `requirements[${index}]`
    if (!isObject(item)) corrupt(label, `${where} is not an object`)
    if (typeof item.id !== 'string' || !/^R\d+$/.test(item.id)) corrupt(label, `${where}.id must look like R01`)
    if (requirementIds.has(item.id)) corrupt(label, `duplicate requirement id ${item.id}`)
    requirementIds.add(item.id)
    if (typeof item.text !== 'string' || item.text.trim() === '') corrupt(label, `${where}.text must be a non-empty string`)
    if (item.text.length > LIMITS.requirementText) corrupt(label, `${where}.text is longer than ${LIMITS.requirementText} characters`)
    if (!isRequirementStatus(item.status)) corrupt(label, `${where}.status is invalid`)
    if (item.note !== undefined && (typeof item.note !== 'string' || item.note.length > LIMITS.requirementNote)) corrupt(label, `${where}.note is invalid`)
    if (!isDate(item.updatedAt)) corrupt(label, `${where}.updatedAt must be a valid timestamp`)
  })

  const taskIds = new Set<string>()
  raw.tasks.forEach((item, index) => {
    const where = `tasks[${index}]`
    if (!isObject(item)) corrupt(label, `${where} is not an object`)
    if (typeof item.id !== 'string' || !/^T\d+$/.test(item.id)) corrupt(label, `${where}.id must look like T01`)
    if (taskIds.has(item.id)) corrupt(label, `duplicate task id ${item.id}`)
    taskIds.add(item.id)
    if (typeof item.title !== 'string' || item.title.trim() === '' || item.title.length > LIMITS.taskTitle) corrupt(label, `${where}.title is invalid`)
    if (typeof item.description !== 'string' || item.description.trim() === '' || item.description.length > LIMITS.taskDescription) corrupt(label, `${where}.description is invalid`)
    if (!isTaskStatus(item.status)) corrupt(label, `${where}.status is invalid`)
    if (!Array.isArray(item.requirementIds) || item.requirementIds.length === 0) corrupt(label, `${where}.requirementIds must be a non-empty array`)
    const refs = new Set<string>()
    for (const id of item.requirementIds) {
      if (typeof id !== 'string' || !requirementIds.has(id)) corrupt(label, `${where} references an unknown requirement`)
      if (refs.has(id)) corrupt(label, `${where} contains duplicate requirement id ${id}`)
      refs.add(id)
    }
    if (item.childId !== undefined && typeof item.childId !== 'string') corrupt(label, `${where}.childId is invalid`)
    if (item.summary !== undefined && (typeof item.summary !== 'string' || item.summary.length > LIMITS.taskSummary)) corrupt(label, `${where}.summary is invalid`)
    if (item.error !== undefined && (typeof item.error !== 'string' || item.error.length > LIMITS.taskError)) corrupt(label, `${where}.error is invalid`)
    if (!isDate(item.createdAt)) corrupt(label, `${where}.createdAt must be a valid timestamp`)
    if (!isDate(item.updatedAt)) corrupt(label, `${where}.updatedAt must be a valid timestamp`)
  })

  if (raw.acceptance !== undefined) {
    if (!isObject(raw.acceptance)) corrupt(label, 'acceptance is not an object')
    if (!isDate(raw.acceptance.at)) corrupt(label, 'acceptance.at must be a valid timestamp')
    if (typeof raw.acceptance.report !== 'string' || raw.acceptance.report.length > LIMITS.acceptanceReport) corrupt(label, 'acceptance.report is invalid')
    if (raw.acceptance.childId !== undefined && typeof raw.acceptance.childId !== 'string') corrupt(label, 'acceptance.childId is invalid')
  }
  return raw as unknown as GuardianState
}
