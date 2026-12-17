import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LIMITS, validateGuardianState, validateTaskFields, validateTaskPatch,
} from './validation.js'
import type { GuardianState } from './types.js'

const at = '2026-01-01T00:00:00.000Z'
const valid = (): GuardianState => ({
  version: 1,
  revision: 1,
  sourceText: '1. A',
  requirements: [{ id: 'R01', text: 'A', status: 'open', updatedAt: at }],
  tasks: [],
  createdAt: at,
  updatedAt: at,
})
const isCorrupt = (e: unknown) => (e as { code?: string }).code === 'STATE_CORRUPT'

test('validateGuardianState accepts a valid state and rejects broken shapes', () => {
  assert.equal(validateGuardianState(valid()).revision, 1)

  const badDate = structuredClone(valid())
  badDate.createdAt = 'yesterday'
  assert.throws(() => validateGuardianState(badDate), isCorrupt)

  const duplicate = structuredClone(valid())
  duplicate.requirements.push({ ...duplicate.requirements[0]! })
  assert.throws(() => validateGuardianState(duplicate), isCorrupt)

  const badTask = structuredClone(valid())
  badTask.tasks.push({
    id: 'T01', title: 't', description: 'd', requirementIds: ['R99'], status: 'running', createdAt: at, updatedAt: at,
  })
  assert.throws(() => validateGuardianState(badTask), isCorrupt)
})

test('validateTaskFields trims fields and enforces limits', () => {
  assert.deepEqual(validateTaskFields({ title: '  Task  ', description: '  Do it  ', requirementIds: ['R01'] }), {
    title: 'Task',
    description: 'Do it',
    requirementIds: ['R01'],
  })
  assert.throws(() => validateTaskFields({ title: '  ', description: 'd', requirementIds: ['R01'] }), { code: 'EMPTY_TITLE' })
  assert.throws(
    () => validateTaskFields({ title: 'x'.repeat(LIMITS.taskTitle + 1), description: 'd', requirementIds: ['R01'] }),
    { code: 'TITLE_TOO_LONG' },
  )
  assert.throws(
    () => validateTaskFields({ title: 't', description: 'x'.repeat(LIMITS.taskDescription + 1), requirementIds: ['R01'] }),
    { code: 'DESCRIPTION_TOO_LONG' },
  )
})

test('validateTaskPatch rejects unknown fields and invalid statuses', () => {
  assert.deepEqual(validateTaskPatch({ summary: 'ok' }), { summary: 'ok' })
  assert.throws(() => validateTaskPatch({ title: 'nope' }), { code: 'INVALID_ARGUMENT' })
  assert.throws(() => validateTaskPatch({ status: 'waiting' }), { code: 'INVALID_ARGUMENT' })
})
