import { GuardianError, type GuardianErrorCode, type GuardianState } from './types.js'

export type GateAction = { type: 'addTask'; requirementIds: string[] }
export interface GateFailure { code: GuardianErrorCode; message: string }
/** Точка расширения для гейтов G1–G4; сейчас проверяет ссылки, дубли и закрытые требования. */
export type Gate = (state: GuardianState, action: GateAction) => GateFailure | undefined

export const gates: Gate[] = [
  (state, action) => {
    if (action.requirementIds.length === 0) {
      return { code: 'NO_REQUIREMENT_IDS', message: 'A task must reference at least one requirement ID.' }
    }
    const seen = new Set<string>()
    const duplicates = action.requirementIds.filter((id) => (seen.has(id) ? true : (seen.add(id), false)))
    if (duplicates.length) {
      return { code: 'DUPLICATE_REQUIREMENT_ID', message: `Duplicate requirement ID(s) in the task: ${duplicates.join(', ')}.` }
    }
    const known = new Set(state.requirements.map((r) => r.id))
    const unknown = action.requirementIds.filter((id) => !known.has(id))
    if (unknown.length) return { code: 'UNKNOWN_REQUIREMENT', message: `Unknown requirement ID(s): ${unknown.join(', ')}.` }
    const closed = state.requirements.filter((r) => action.requirementIds.includes(r.id) && (r.status === 'done' || r.status === 'cancelled'))
    return closed.length
      ? { code: 'REQUIREMENT_NOT_OPEN', message: `Requirement(s) ${closed.map((r) => r.id).join(', ')} are already ${closed.map((r) => r.status).join('/')}; a task can only cover open or in-progress requirements.` }
      : undefined
  },
]

export function checkGates(state: GuardianState, action: GateAction): void {
  for (const gate of gates) {
    const failure = gate(state, action)
    if (failure) throw new GuardianError(failure.code, failure.message)
  }
}
