import {
  ATTEMPT_CLASSIFICATIONS, ATTEMPT_ROLES, EVIDENCE_ERROR_CODES, GuardianError, REQUIREMENT_STATUSES, TASK_STATUSES,
  type AcceptanceReport, type AttemptRecord, type EvidenceReport, type GuardianErrorCode, type GuardianState,
  type RequirementStatus, type TaskStatus,
} from './types.js'

export const LIMITS = {
  sourceText: 200_000,
  requirementText: 20_000,
  requirementNote: 4_000,
  taskTitle: 200,
  taskDescription: 20_000,
  taskArtifacts: 50,
  taskArtifactPath: 500,
  taskAcceptance: 50,
  taskAcceptanceItem: 2_000,
  taskSummary: 4_000,
  taskError: 4_000,
  acceptanceReport: 50_000,
  attempts: 50,
  attemptSlot: 40,
  attemptFallbackReason: 240,
  attemptRouteField: 200,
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
const isIsoDate = (value: unknown): value is string =>
  typeof value === 'string'
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value))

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
  artifacts?: string[]
  acceptance?: string[]
}

/** Validates a single project-relative artifact path (safe, relative, no `.dsh`). */
export function artifactPathProblem(item: unknown): string | undefined {
  if (typeof item !== 'string') return 'Each artifact must be a string.'
  if (item.trim() === '') return 'Each artifact must be a non-empty string.'
  if (item.length > LIMITS.taskArtifactPath) {
    return `Artifact path is too long: ${item.length} characters (limit ${LIMITS.taskArtifactPath}).`
  }
  if (item.includes('\0')) return `Artifact path must not contain NUL characters: ${JSON.stringify(item)}.`
  if (item.startsWith('/') || item.startsWith('\\')) {
    return `Artifact path must be project-relative, not absolute or UNC: ${JSON.stringify(item)}.`
  }
  if (/^[A-Za-z]:/.test(item)) return `Artifact path must not contain a drive letter: ${JSON.stringify(item)}.`
  const segments = item.split(/[\\/]/)
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      return `Artifact path must not contain empty, "." or ".." segments: ${JSON.stringify(item)}.`
    }
    // Case-insensitive on Windows, and tolerate trailing dots/spaces that Win32 strips.
    const normalized = segment.replace(/[. ]+$/g, '').toLowerCase()
    if (normalized === '.dsh') return `Artifact path must not contain a ".dsh" segment: ${JSON.stringify(item)}.`
  }
  return undefined
}

function artifactsProblem(value: unknown): string | undefined {
  if (!Array.isArray(value)) return 'Parameter "artifacts" must be an array of strings.'
  if (value.length === 0) return 'Parameter "artifacts" must not be empty when provided.'
  if (value.length > LIMITS.taskArtifacts) return `Too many artifacts: ${value.length} (limit ${LIMITS.taskArtifacts}).`
  const seen = new Set<string>()
  for (const item of value) {
    const problem = artifactPathProblem(item)
    if (problem) return problem
    const canonical = (item as string).split(/[\\/]/).join('/')
    if (seen.has(canonical)) return `Duplicate artifact path: ${JSON.stringify(item)}.`
    seen.add(canonical)
  }
  return undefined
}

function acceptanceProblem(value: unknown): string | undefined {
  if (!Array.isArray(value)) return 'Parameter "acceptance" must be an array of strings.'
  if (value.length === 0) return 'Parameter "acceptance" must not be empty when provided.'
  if (value.length > LIMITS.taskAcceptance) {
    return `Too many acceptance criteria: ${value.length} (limit ${LIMITS.taskAcceptance}).`
  }
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') return 'Each acceptance criterion must be a string.'
    const trimmed = item.trim()
    if (trimmed === '') return 'Each acceptance criterion must be a non-empty string.'
    if (trimmed.length > LIMITS.taskAcceptanceItem) {
      return `Acceptance criterion is too long: ${trimmed.length} characters (limit ${LIMITS.taskAcceptanceItem}).`
    }
    if (seen.has(trimmed)) return `Duplicate acceptance criterion: ${JSON.stringify(trimmed)}.`
    seen.add(trimmed)
  }
  return undefined
}

export function validateArtifacts(value: unknown): string[] {
  const problem = artifactsProblem(value)
  if (problem) fail('INVALID_ARGUMENT', problem)
  return [...(value as string[])]
}

export function validateAcceptanceCriteria(value: unknown): string[] {
  const problem = acceptanceProblem(value)
  if (problem) fail('INVALID_ARGUMENT', problem)
  return (value as string[]).map((item) => item.trim())
}

export function validateTaskFields(input: {
  title?: unknown; description?: unknown; requirementIds?: unknown; artifacts?: unknown; acceptance?: unknown
}): ValidatedTaskInput {
  if (!isObject(input)) fail('INVALID_ARGUMENT', 'Task input must be an object.')
  const allowed = new Set(['title', 'description', 'requirementIds', 'artifacts', 'acceptance'])
  for (const key of Object.keys(input)) {
    if (key === 'attempts') {
      fail('INVALID_ARGUMENT', 'Task field "attempts" is managed by the system and cannot be set directly.')
    }
    if (!allowed.has(key)) fail('INVALID_ARGUMENT', `Unknown task field: ${key}.`)
  }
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
  const clean: ValidatedTaskInput = { title, description, requirementIds: [...input.requirementIds] }
  if (input.artifacts !== undefined) clean.artifacts = validateArtifacts(input.artifacts)
  if (input.acceptance !== undefined) clean.acceptance = validateAcceptanceCriteria(input.acceptance)
  return clean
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
    if (key === 'artifacts' || key === 'acceptance') {
      fail('INVALID_ARGUMENT', `Task field "${key}" is immutable after creation.`)
    }
    if (key === 'evidence') {
      fail('INVALID_ARGUMENT', 'Task field "evidence" is managed by the evidence gate and cannot be set directly.')
    }
    if (key === 'attempts') {
      fail('INVALID_ARGUMENT', 'Task field "attempts" is managed by the system and cannot be set directly.')
    }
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

function evidenceProblem(value: unknown): string | undefined {
  if (!isObject(value)) return 'evidence must be an object'
  for (const key of Object.keys(value)) {
    if (key !== 'checkedAt' && key !== 'ok' && key !== 'failures') return `evidence has unknown field ${key}`
  }
  if (!isDate(value.checkedAt)) return 'evidence.checkedAt must be a valid timestamp'
  if (typeof value.ok !== 'boolean') return 'evidence.ok must be a boolean'
  if (!Array.isArray(value.failures)) return 'evidence.failures must be an array'
  for (let index = 0; index < value.failures.length; index++) {
    const failure = value.failures[index]
    const where = `evidence.failures[${index}]`
    if (!isObject(failure)) return `${where} must be an object`
    for (const key of Object.keys(failure)) {
      if (key !== 'taskId' && key !== 'artifact' && key !== 'code' && key !== 'message') {
        return `${where} has unknown field ${key}`
      }
    }
    if (typeof failure.taskId !== 'string' || !/^T\d+$/.test(failure.taskId)) return `${where}.taskId is invalid`
    if (failure.artifact !== undefined && (typeof failure.artifact !== 'string' || failure.artifact.trim() === '')) {
      return `${where}.artifact is invalid`
    }
    if (typeof failure.code !== 'string' || !(EVIDENCE_ERROR_CODES as readonly string[]).includes(failure.code)) {
      return `${where}.code is invalid`
    }
    if (typeof failure.message !== 'string' || failure.message.trim() === '') return `${where}.message is invalid`
  }
  return undefined
}

function attemptRecordProblem(value: unknown, where: string): string | undefined {
  if (!isObject(value)) return `${where} must be an object`
  const fields = new Set([
    'role', 'at', 'classification', 'fallback', 'slot', 'fallbackReason',
    'provider', 'model', 'reasoningEffort', 'maxTokens',
  ])
  for (const key of Object.keys(value)) {
    if (!fields.has(key)) return `${where} has unknown field ${key}`
  }
  if (typeof value.role !== 'string' || !(ATTEMPT_ROLES as readonly string[]).includes(value.role)) {
    return `${where}.role is invalid`
  }
  if (!isIsoDate(value.at)) return `${where}.at must be a valid ISO timestamp`
  if (
    typeof value.classification !== 'string'
    || !(ATTEMPT_CLASSIFICATIONS as readonly string[]).includes(value.classification)
  ) {
    return `${where}.classification is invalid`
  }
  if (typeof value.fallback !== 'boolean') return `${where}.fallback must be a boolean`
  for (const [field, limit] of [
    ['slot', LIMITS.attemptSlot],
    ['fallbackReason', LIMITS.attemptFallbackReason],
    ['provider', LIMITS.attemptRouteField],
    ['model', LIMITS.attemptRouteField],
    ['reasoningEffort', LIMITS.attemptRouteField],
  ] as const) {
    const fieldValue = value[field]
    if (fieldValue === undefined) continue
    if (typeof fieldValue !== 'string' || fieldValue.trim() === '') return `${where}.${field} is invalid`
    if (fieldValue.length > limit) return `${where}.${field} is too long (limit ${limit})`
  }
  if (value.maxTokens !== undefined) {
    if (typeof value.maxTokens !== 'number' || !Number.isSafeInteger(value.maxTokens) || value.maxTokens < 1) {
      return `${where}.maxTokens must be a positive integer`
    }
  }
  return undefined
}

function attemptsProblem(value: unknown, expectedRole?: AttemptRecord['role']): string | undefined {
  if (!Array.isArray(value)) return 'attempts must be an array'
  if (value.length > LIMITS.attempts) return `too many attempts: ${value.length} (limit ${LIMITS.attempts})`
  for (let index = 0; index < value.length; index++) {
    const problem = attemptRecordProblem(value[index], `attempts[${index}]`)
    if (problem) return problem
    if (expectedRole !== undefined && (value[index] as AttemptRecord).role !== expectedRole) {
      return `attempts[${index}].role must be "${expectedRole}" for this journal`
    }
  }
  return undefined
}

/** Strictly validates a system attempt journal for a task or acceptance report. */
export function validateAttempts(value: unknown, expectedRole?: AttemptRecord['role']): AttemptRecord[] {
  const problem = attemptsProblem(value, expectedRole)
  if (problem) fail('INVALID_ARGUMENT', `Attempts are invalid: ${problem}.`)
  return (value as AttemptRecord[]).map((record) => ({ ...record }))
}

export function validateAcceptanceReport(report: AcceptanceReport): AcceptanceReport {
  if (!isObject(report)) fail('INVALID_ARGUMENT', 'Acceptance report must be an object.')
  for (const key of Object.keys(report)) {
    if (key !== 'at' && key !== 'report' && key !== 'childId' && key !== 'evidence' && key !== 'attempts') {
      fail('INVALID_ARGUMENT', `Unknown acceptance field: ${key}.`)
    }
  }
  if (!isDate(report.at)) fail('INVALID_ARGUMENT', 'Acceptance report needs a valid "at" timestamp.')
  if (typeof report.report !== 'string') fail('INVALID_ARGUMENT', 'Acceptance report needs a string "report".')
  if (report.report.length > LIMITS.acceptanceReport) {
    fail('INVALID_ARGUMENT', `Acceptance report is too long: ${report.report.length} characters (limit ${LIMITS.acceptanceReport}).`)
  }
  if (report.childId !== undefined && typeof report.childId !== 'string') fail('INVALID_ARGUMENT', 'Acceptance "childId" must be a string.')
  if (report.evidence !== undefined) {
    const problem = evidenceProblem(report.evidence)
    if (problem) fail('INVALID_ARGUMENT', `Acceptance evidence is invalid: ${problem}.`)
  }
  if (report.attempts !== undefined) {
    const problem = attemptsProblem(report.attempts, 'auditor')
    if (problem) fail('INVALID_ARGUMENT', `Acceptance attempts are invalid: ${problem}.`)
  }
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
  const taskFields = new Set([
    'id', 'title', 'description', 'requirementIds', 'status', 'artifacts', 'acceptance',
    'evidence', 'attempts', 'childId', 'summary', 'error', 'createdAt', 'updatedAt',
  ])
  raw.tasks.forEach((item, index) => {
    const where = `tasks[${index}]`
    if (!isObject(item)) corrupt(label, `${where} is not an object`)
    for (const key of Object.keys(item)) {
      if (!taskFields.has(key)) corrupt(label, `${where} has unknown field ${key}`)
    }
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
    if (item.artifacts !== undefined) {
      const problem = artifactsProblem(item.artifacts)
      if (problem) corrupt(label, `${where}.artifacts is invalid: ${problem}`)
    }
    if (item.acceptance !== undefined) {
      const problem = acceptanceProblem(item.acceptance)
      if (problem) corrupt(label, `${where}.acceptance is invalid: ${problem}`)
    }
    if (item.evidence !== undefined) {
      const problem = evidenceProblem(item.evidence)
      if (problem) corrupt(label, `${where}.evidence is invalid: ${problem}`)
      for (const failure of (item.evidence as EvidenceReport).failures) {
        if (failure.taskId !== item.id) corrupt(label, `${where}.evidence must reference its own task id`)
      }
    }
    if (item.attempts !== undefined) {
      const problem = attemptsProblem(item.attempts, 'task')
      if (problem) corrupt(label, `${where}.attempts is invalid: ${problem}`)
    }
    if (item.summary !== undefined && (typeof item.summary !== 'string' || item.summary.length > LIMITS.taskSummary)) corrupt(label, `${where}.summary is invalid`)
    if (item.error !== undefined && (typeof item.error !== 'string' || item.error.length > LIMITS.taskError)) corrupt(label, `${where}.error is invalid`)
    if (!isDate(item.createdAt)) corrupt(label, `${where}.createdAt must be a valid timestamp`)
    if (!isDate(item.updatedAt)) corrupt(label, `${where}.updatedAt must be a valid timestamp`)
  })

  if (raw.acceptance !== undefined) {
    const acceptance = raw.acceptance
    if (!isObject(acceptance)) corrupt(label, 'acceptance is not an object')
    for (const key of Object.keys(acceptance)) {
      if (key !== 'at' && key !== 'report' && key !== 'childId' && key !== 'evidence' && key !== 'attempts') {
        corrupt(label, `acceptance has unknown field ${key}`)
      }
    }
    if (!isDate(acceptance.at)) corrupt(label, 'acceptance.at must be a valid timestamp')
    if (typeof acceptance.report !== 'string' || acceptance.report.length > LIMITS.acceptanceReport) corrupt(label, 'acceptance.report is invalid')
    if (acceptance.childId !== undefined && typeof acceptance.childId !== 'string') corrupt(label, 'acceptance.childId is invalid')
    if (acceptance.evidence !== undefined) {
      const problem = evidenceProblem(acceptance.evidence)
      if (problem) corrupt(label, `acceptance.evidence is invalid: ${problem}`)
      for (const failure of (acceptance.evidence as EvidenceReport).failures) {
        if (!taskIds.has(failure.taskId)) corrupt(label, `acceptance.evidence references unknown task ${failure.taskId}`)
      }
    }
    if (acceptance.attempts !== undefined) {
      const problem = attemptsProblem(acceptance.attempts, 'auditor')
      if (problem) corrupt(label, `acceptance.attempts is invalid: ${problem}`)
    }
  }
  return raw as unknown as GuardianState
}
