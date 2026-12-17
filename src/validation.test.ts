import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateState } from './validation.js'
import type { GuardianState } from './types.js'

const AT = '2026-01-01T00:00:00.000Z'
const valid = (): GuardianState => ({
  version: 1, revision: 0, sourceText: '1. A',
  requirements: [{ id: 'R01', text: 'A', status: 'open', updatedAt: AT }],
  tasks: [{ id: 'T01', title: 't', description: 'd', requirementIds: ['R01'], status: 'running', createdAt: AT, updatedAt: AT }],
  acceptance: { at: AT, report: 'No mismatches' },
  createdAt: AT, updatedAt: AT,
})
const broken = (mutate: (state: Record<string, any>) => void): unknown => {
  const state = valid() as unknown as Record<string, any>
  mutate(state)
  return state
}

test('validateState accepts a complete state and returns the same object', () => {
  const state = valid()
  assert.equal(validateState(state, 'test'), state)
})

test('validateState rejects missing or invalid top-level fields', () => {
  assert.throws(() => validateState(broken((s) => delete s.createdAt), 'test'), { code: 'STATE_CORRUPT' })
  assert.throws(() => validateState(broken((s) => { s.updatedAt = 'x' }), 'test'), { code: 'STATE_CORRUPT' })
  assert.throws(() => validateState(broken((s) => { s.revision = 1.5 }), 'test'), { code: 'STATE_CORRUPT' })
  assert.throws(() => validateState(broken((s) => { s.version = 2 }), 'test'), { code: 'STATE_CORRUPT' })
})

test('validateState rejects malformed requirements', () => {
  assert.throws(() => validateState(broken((s) => { s.requirements[0].status = 'bogus' }), 'test'), { code: 'STATE_CORRUPT' })
  assert.throws(() => validateState(broken((s) => { s.requirements[0].updatedAt = 'x' }), 'test'), { code: 'STATE_CORRUPT' })
  assert.throws(() => validateState(broken((s) => s.requirements.push({ ...s.requirements[0] })), 'test'), { code: 'STATE_CORRUPT' })
})

test('validateState rejects malformed tasks and unknown requirement references', () => {
  assert.throws(() => validateState(broken((s) => { s.tasks[0].requirementIds = ['R99'] }), 'test'), { code: 'STATE_CORRUPT' })
  assert.throws(() => validateState(broken((s) => delete s.tasks[0].createdAt), 'test'), { code: 'STATE_CORRUPT' })
  assert.throws(() => validateState(broken((s) => { s.tasks[0].status = 'bogus' }), 'test'), { code: 'STATE_CORRUPT' })
  assert.throws(() => validateState(broken((s) => { s.tasks.push({ ...s.tasks[0] }) }), 'test'), { code: 'STATE_CORRUPT' })
})

test('validateState rejects malformed acceptance reports', () => {
  assert.throws(() => validateState(broken((s) => { s.acceptance.at = 'x' }), 'test'), { code: 'STATE_CORRUPT' })
  assert.throws(() => validateState(broken((s) => { s.acceptance.report = 42 }), 'test'), { code: 'STATE_CORRUPT' })
})
