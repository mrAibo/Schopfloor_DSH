/** Модель состояния манифеста (хранится в `.dsh/guardian-state.json`). */
export type RequirementStatus = 'open' | 'in-progress' | 'done' | 'cancelled'
export type TaskStatus = 'running' | 'done' | 'failed' | 'interrupted'
export const REQUIREMENT_STATUSES: readonly RequirementStatus[] = ['open', 'in-progress', 'done', 'cancelled']
export const TASK_STATUSES: readonly TaskStatus[] = ['running', 'done', 'failed', 'interrupted']

export type EvidenceErrorCode =
  | 'EVIDENCE_MISSING' | 'EVIDENCE_EMPTY' | 'EVIDENCE_UNSAFE_PATH' | 'EVIDENCE_NOT_FILE' | 'EVIDENCE_UNREADABLE'
export const EVIDENCE_ERROR_CODES: readonly EvidenceErrorCode[] = [
  'EVIDENCE_MISSING', 'EVIDENCE_EMPTY', 'EVIDENCE_UNSAFE_PATH', 'EVIDENCE_NOT_FILE', 'EVIDENCE_UNREADABLE',
]
export interface EvidenceFailure { taskId: string; artifact?: string; code: EvidenceErrorCode; message: string }
export interface EvidenceResult { ok: boolean; failures: EvidenceFailure[] }
export interface EvidenceReport extends EvidenceResult { checkedAt: string }

/** Role that performed a recorded subagent attempt. */
export type AttemptRole = 'task' | 'auditor'
/** Final outcome classification of a subagent attempt (R07 classes plus success). */
export type AttemptClassification =
  | 'ok' | 'quota' | 'transient' | 'effort' | 'model-unavailable' | 'permanent' | 'cancelled' | 'unknown'
export const ATTEMPT_ROLES: readonly AttemptRole[] = ['task', 'auditor']
export const ATTEMPT_CLASSIFICATIONS: readonly AttemptClassification[] = [
  'ok', 'quota', 'transient', 'effort', 'model-unavailable', 'permanent', 'cancelled', 'unknown',
]
/**
 * One system-managed attempt record for a task or acceptance review. It stores
 * only the route metadata, outcome classification and fallback flag — never
 * error bodies, headers, tokens or API keys.
 */
export interface AttemptRecord {
  role: AttemptRole
  /** ISO timestamp of the attempt. */
  at: string
  /** Final outcome: `ok` on success, otherwise the classified error. */
  classification: AttemptClassification
  /** True for any candidate after the primary one. */
  fallback: boolean
  /** Candidate slot label (`primary`, `fallback 1`, ...). */
  slot?: string
  /** Short reason why this fallback candidate was tried. */
  fallbackReason?: string
  provider?: string
  model?: string
  reasoningEffort?: string
  maxTokens?: number
}

export interface Requirement { id: string; text: string; status: RequirementStatus; note?: string; updatedAt: string }
export interface Task {
  id: string; title: string; description: string; requirementIds: string[]; status: TaskStatus
  /** Project-relative artifact paths declared when the task is created (immutable afterwards). */
  artifacts?: string[]
  /** Acceptance criteria declared when the task is created (immutable afterwards). */
  acceptance?: string[]
  /** Result of the deterministic evidence gate, maintained by the system. */
  evidence?: EvidenceReport
  /** System-managed attempt journal; never settable through tools or task patches. */
  attempts?: AttemptRecord[]
  childId?: string; summary?: string; error?: string; createdAt: string; updatedAt: string
}
export interface NewTaskInput {
  title: string
  description: string
  requirementIds: string[]
  artifacts?: string[]
  acceptance?: string[]
}
export interface AcceptanceReport {
  at: string; report: string; childId?: string; evidence?: EvidenceReport
  /** System-managed attempt journal; never settable through tools. */
  attempts?: AttemptRecord[]
}
export interface GuardianState {
  version: 1; revision: number; sourceText: string; requirements: Requirement[]; tasks: Task[]
  acceptance?: AcceptanceReport; createdAt: string; updatedAt: string
}

export type GuardianErrorCode =
  | 'ACCEPTANCE_RUNNING' | 'ACCEPTANCE_STOPPED'
  | 'NO_MANIFEST' | 'MANIFEST_EXISTS' | 'EMPTY_TEXT' | 'TEXT_TOO_LONG' | 'UNKNOWN_REQUIREMENT' | 'UNKNOWN_TASK' | 'STATE_CORRUPT'
  | 'INVALID_ARGUMENT' | 'EMPTY_TITLE' | 'TITLE_TOO_LONG' | 'EMPTY_DESCRIPTION' | 'DESCRIPTION_TOO_LONG'
  | 'NOTE_TOO_LONG' | 'REQUIREMENT_TOO_LONG' | 'DUPLICATE_REQUIREMENT' | 'DUPLICATE_REQUIREMENT_ID'
  | 'NO_REQUIREMENT_IDS' | 'REQUIREMENT_NOT_OPEN' | 'REVISION_CONFLICT' | 'STATE_LOCKED'
  | 'STATE_LOCK_INVALID_PATH' | 'STATE_LOCK_UNREADABLE' | 'STATE_LOCK_IO' | 'STATE_LOCK_TOKEN_MISMATCH'
  | 'STATE_LOCK_TAKEOVER_BUSY' | 'STATE_LOCK_TAKEOVER_EXPIRED' | 'STATE_LOCK_TAKEOVER_RACE' | 'STATE_LOCK_TAKEOVER_TICKET'
  | EvidenceErrorCode

/** Ошибка домена; `code` — один из кодов из interfaces.md. */
export class GuardianError extends Error {
  constructor(readonly code: GuardianErrorCode, message: string) {
    super(message)
    this.name = 'GuardianError'
  }
}
