/** Модель состояния манифеста (хранится в `.dsh/guardian-state.json`). */
export type RequirementStatus = 'open' | 'in-progress' | 'done' | 'cancelled'
export type TaskStatus = 'running' | 'done' | 'failed' | 'interrupted'
export const REQUIREMENT_STATUSES: readonly RequirementStatus[] = ['open', 'in-progress', 'done', 'cancelled']
export const TASK_STATUSES: readonly TaskStatus[] = ['running', 'done', 'failed', 'interrupted']

export interface Requirement { id: string; text: string; status: RequirementStatus; note?: string; updatedAt: string }
export interface Task {
  id: string; title: string; description: string; requirementIds: string[]; status: TaskStatus
  childId?: string; summary?: string; error?: string; createdAt: string; updatedAt: string
}
export interface AcceptanceReport { at: string; report: string; childId?: string }
export interface GuardianState {
  version: 1; revision: number; sourceText: string; requirements: Requirement[]; tasks: Task[]
  acceptance?: AcceptanceReport; createdAt: string; updatedAt: string
}

export type GuardianErrorCode =
  | 'NO_MANIFEST' | 'MANIFEST_EXISTS' | 'EMPTY_TEXT' | 'UNKNOWN_REQUIREMENT' | 'UNKNOWN_TASK' | 'STATE_CORRUPT'

/** Ошибка домена; `code` — один из кодов из interfaces.md. */
export class GuardianError extends Error {
  constructor(readonly code: GuardianErrorCode, message: string) {
    super(message)
    this.name = 'GuardianError'
  }
}
