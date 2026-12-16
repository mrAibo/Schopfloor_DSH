import { GuardianError, type GuardianState } from './types.js'

export type GateAction = { type: 'addTask'; requirementIds: string[] }
/** Строка = причина отказа. Сюда позже добавляются гейты G1–G4. */
export type Gate = (state: GuardianState, action: GateAction) => string | undefined

export const gates: Gate[] = [
  (state, action) => {
    if (action.requirementIds.length === 0) return 'A task must reference at least one requirement ID.'
    const known = new Set(state.requirements.map((r) => r.id))
    const unknown = action.requirementIds.filter((id) => !known.has(id))
    return unknown.length ? `Unknown requirement ID(s): ${unknown.join(', ')}.` : undefined
  },
]

export function checkGates(state: GuardianState, action: GateAction): void {
  for (const gate of gates) {
    const reason = gate(state, action)
    if (reason) throw new GuardianError('UNKNOWN_REQUIREMENT', reason)
  }
}
