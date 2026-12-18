import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  LIMITS, validateAcceptanceCriteria, validateAcceptanceReport, validateArtifacts, validateAttempts,
  validateGuardianState, validateTaskFields, validateTaskPatch,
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

test('validateTaskFields accepts artifacts and acceptance, trims acceptance, omits absent fields', () => {
  const clean = validateTaskFields({
    title: 't', description: 'd', requirementIds: ['R01'],
    artifacts: ['src/a.ts', 'docs\\guide.md'], acceptance: ['  works on Windows  ', 'tests pass'],
  })
  assert.deepEqual(clean, {
    title: 't', description: 'd', requirementIds: ['R01'],
    artifacts: ['src/a.ts', 'docs\\guide.md'], acceptance: ['works on Windows', 'tests pass'],
  })
  const bare = validateTaskFields({ title: 't', description: 'd', requirementIds: ['R01'] })
  assert.equal('artifacts' in bare, false)
  assert.equal('acceptance' in bare, false)
  assert.deepEqual(validateTaskFields({
    title: 't', description: 'd', requirementIds: ['R01'], artifacts: undefined, acceptance: undefined,
  }), { title: 't', description: 'd', requirementIds: ['R01'] })
  assert.throws(
    () => validateTaskFields({ title: 't', description: 'd', requirementIds: ['R01'], extra: true } as never),
    { code: 'INVALID_ARGUMENT' },
  )
})

test('validateArtifacts accepts safe project-relative paths with either separator', () => {
  assert.deepEqual(validateArtifacts(['src/a.ts', 'src\\b.ts', 'docs/v1/file.md']), ['src/a.ts', 'src\\b.ts', 'docs/v1/file.md'])
  assert.deepEqual(validateArtifacts(['.dshrc', 'src/.dsh-notes.md', 'a/b.dsh']), ['.dshrc', 'src/.dsh-notes.md', 'a/b.dsh'])
})

test('validateArtifacts rejects unsafe paths and shape/limit violations', () => {
  const bad: unknown[] = [
    'not-an-array', null,
    [], [''],
    ['   '],
    ['.'],
    ['..'],
    ['/etc/passwd'],
    ['\\server\\share\\file'],
    ['C:\\temp\\file.txt'],
    ['c:/temp/file.txt'],
    ['C:relative.txt'],
    ['a//b'],
    ['a/b/'],
    ['a\\b\\'],
    ['a/./b'],
    ['a/../b'],
    ['.dsh/guardian-state.json'],
    ['a/..\\b'],
    ['.DSH/x'],
    ['.Dsh/x'],
    ['a/.dsh'],
    ['a/.dsh./x'],
    ['a/b\0c'],
    ['a/b', 'a/b'],
    ['a/b', 'a\\b'],
    [123],
    ['x'.repeat(LIMITS.taskArtifactPath + 1)],
    Array.from({ length: LIMITS.taskArtifacts + 1 }, (_, i) => `f${i}.txt`),
  ]
  for (const value of bad) {
    assert.throws(() => validateArtifacts(value), { code: 'INVALID_ARGUMENT' }, `expected rejection for ${JSON.stringify(value)}`)
  }
})

test('validateArtifacts rejects empty string alone and non-array separately', () => {
  assert.throws(() => validateArtifacts('src/a.ts'), { code: 'INVALID_ARGUMENT' })
  assert.throws(() => validateArtifacts(['']), { code: 'INVALID_ARGUMENT' })
})

test('validateAcceptanceCriteria trims, rejects blanks/duplicates and enforces limits', () => {
  assert.deepEqual(validateAcceptanceCriteria(['  build passes ', 'tests pass']), ['build passes', 'tests pass'])
  for (const value of [
    null, 'x', [], [''], ['   '], ['a', ' a '], [1],
    ['x'.repeat(LIMITS.taskAcceptanceItem + 1)],
    Array.from({ length: LIMITS.taskAcceptance + 1 }, (_, i) => `c${i}`),
  ] as unknown[]) {
    assert.throws(() => validateAcceptanceCriteria(value), { code: 'INVALID_ARGUMENT' }, `expected rejection for ${JSON.stringify(value)}`)
  }
})

test('validateTaskPatch rejects immutable artifacts/acceptance fields', () => {
  for (const patch of [{ artifacts: ['src/a.ts'] }, { acceptance: ['done'] }]) {
    assert.throws(() => validateTaskPatch(patch), { code: 'INVALID_ARGUMENT' })
  }
})

test('validateGuardianState accepts old tasks without fields and validates new task fields', () => {
  const oldState = valid()
  oldState.tasks.push({
    id: 'T01', title: 't', description: 'd', requirementIds: ['R01'], status: 'running', createdAt: at, updatedAt: at,
  })
  const old = validateGuardianState(oldState)
  assert.equal('artifacts' in old.tasks[0]!, false)
  assert.equal('acceptance' in old.tasks[0]!, false)

  const withFields = structuredClone(oldState)
  withFields.tasks[0]!.artifacts = ['src/a.ts']
  withFields.tasks[0]!.acceptance = ['tests pass']
  assert.deepEqual(validateGuardianState(withFields).tasks[0]!.artifacts, ['src/a.ts'])

  for (const mutate of [
    (t: any) => { t.artifacts = [] },
    (t: any) => { t.artifacts = ['.dsh/state.json'] },
    (t: any) => { t.artifacts = ['../x'] },
    (t: any) => { t.artifacts = ['/abs/x'] },
    (t: any) => { t.artifacts = ['C:\\x'] },
    (t: any) => { t.artifacts = ['a/b', 'a\\b'] },
    (t: any) => { t.acceptance = [] },
    (t: any) => { t.acceptance = [' '] },
    (t: any) => { t.acceptance = ['x', ' x '] },
    (t: any) => { t.extra = true },
  ]) {
    const bad = structuredClone(oldState) as any
    mutate(bad.tasks[0])
    assert.throws(() => validateGuardianState(bad), isCorrupt)
  }
})

test('validateGuardianState validates task.evidence and acceptance.evidence', () => {
  const failure = {
    taskId: 'T01', artifact: 'src/a.ts', code: 'EVIDENCE_MISSING' as const, message: 'Artifact "src/a.ts" is missing.',
  }
  const state = valid()
  state.tasks.push({
    id: 'T01', title: 't', description: 'd', requirementIds: ['R01'], status: 'done',
    artifacts: ['src/a.ts'], acceptance: ['tests pass'],
    evidence: { checkedAt: at, ok: false, failures: [failure] },
    createdAt: at, updatedAt: at,
  })
  state.acceptance = { at, report: 'report', evidence: { checkedAt: at, ok: false, failures: [failure] } }
  const loaded = validateGuardianState(state)
  assert.deepEqual(loaded.tasks[0]!.evidence?.failures, [failure])
  assert.deepEqual(loaded.acceptance?.evidence?.failures, [failure])

  const okState = structuredClone(state)
  okState.tasks[0]!.evidence = { checkedAt: at, ok: true, failures: [] }
  okState.acceptance = { at, report: 'report', evidence: { checkedAt: at, ok: true, failures: [] } }
  assert.equal(validateGuardianState(okState).tasks[0]!.evidence?.ok, true)

  for (const mutate of [
    (s: any) => { s.tasks[0].evidence = null },
    (s: any) => { s.tasks[0].evidence.checkedAt = 'yesterday' },
    (s: any) => { s.tasks[0].evidence.ok = 'yes' },
    (s: any) => { s.tasks[0].evidence.failures = {} },
    (s: any) => { s.tasks[0].evidence.extra = true },
    (s: any) => { s.tasks[0].evidence.failures[0] = 'x' },
    (s: any) => { s.tasks[0].evidence.failures[0].extra = true },
    (s: any) => { s.tasks[0].evidence.failures[0].code = 'EVIDENCE_UNKNOWN' },
    (s: any) => { s.tasks[0].evidence.failures[0].taskId = 'T02' },
    (s: any) => { s.tasks[0].evidence.failures[0].taskId = 'nope' },
    (s: any) => { s.tasks[0].evidence.failures[0].artifact = 123 },
    (s: any) => { s.tasks[0].evidence.failures[0].artifact = '   ' },
    (s: any) => { s.tasks[0].evidence.failures[0].message = 123 },
    (s: any) => { s.tasks[0].evidence.failures[0].message = '' },
    (s: any) => { s.acceptance = { at, report: 'r', evidence: null } },
    (s: any) => { s.acceptance.evidence.checkedAt = 'never' },
    (s: any) => { s.acceptance.evidence.ok = 1 },
    (s: any) => { s.acceptance.evidence.failures = 'nope' },
    (s: any) => { s.acceptance.evidence.failures[0].code = 'EVIDENCE_BAD' },
    (s: any) => { s.acceptance.evidence.failures[0].taskId = 'T99' },
    (s: any) => { s.acceptance.evidence.extra = true },
    (s: any) => { s.acceptance.extra = true },
  ]) {
    const bad = structuredClone(state) as any
    mutate(bad)
    assert.throws(() => validateGuardianState(bad), isCorrupt)
  }
})

test('task evidence is system-managed: task inputs and patches cannot set it', () => {
  assert.throws(
    () => validateTaskFields({
      title: 't', description: 'd', requirementIds: ['R01'],
      evidence: { checkedAt: at, ok: true, failures: [] },
    } as never),
    { code: 'INVALID_ARGUMENT' },
  )
  assert.throws(
    () => validateTaskPatch({ evidence: { checkedAt: at, ok: true, failures: [] } }),
    { code: 'INVALID_ARGUMENT' },
  )
})

const attempt = (overrides: Record<string, unknown> = {}) => ({
  role: 'task', at, classification: 'ok', fallback: false, ...overrides,
})

test('validateAttempts accepts valid records and omits no fields', () => {
  const records = [
    attempt({
      slot: 'primary', provider: 'p', model: 'm', reasoningEffort: 'high', maxTokens: 1024,
    }),
    attempt({
      role: 'auditor', classification: 'quota', fallback: true, slot: 'fallback 1',
      fallbackReason: 'after primary (quota)', provider: 'q', model: 'audit',
    }),
    attempt({ role: 'task', classification: 'cancelled', at: '2026-02-03T04:05:06Z' }),
  ]
  assert.deepEqual(validateAttempts(records), records)
  assert.deepEqual(validateAttempts([]), [])
})

test('validateAttempts rejects wrong shapes, unknown fields, bad dates, enums and limits', () => {
  const bad: unknown[] = [
    null, {}, 'x',
    [null], [[]],
    [attempt({ role: 'lead' })], [attempt({ role: 'task', at: 'yesterday' })],
    [attempt({ at: '2026-13-99T00:00:00Z' })],
    [attempt({ classification: 'timeout' })], [attempt({ classification: 'ok', fallback: 'no' })],
    [attempt({ slot: '' })], [attempt({ slot: '   ' })], [attempt({ slot: 'x'.repeat(LIMITS.attemptSlot + 1) })],
    [attempt({ provider: 'x'.repeat(LIMITS.attemptRouteField + 1) })],
    [attempt({ model: 123 })], [attempt({ reasoningEffort: '' })],
    [attempt({ fallbackReason: 'x'.repeat(LIMITS.attemptFallbackReason + 1) })],
    [attempt({ maxTokens: 0 })], [attempt({ maxTokens: -1 })], [attempt({ maxTokens: 1.5 })],
    [attempt({ maxTokens: '10' })],
    [attempt({ extra: true })], [attempt({ headers: { authorization: 'secret' } })],
    Array.from({ length: LIMITS.attempts + 1 }, () => attempt()),
  ]
  for (const value of bad) {
    assert.throws(() => validateAttempts(value), { code: 'INVALID_ARGUMENT' })
  }
})

test('attempt journal fields are system-managed: task inputs and patches cannot set or change them', () => {
  const records = [attempt()]
  assert.throws(
    () => validateTaskFields({ title: 't', description: 'd', requirementIds: ['R01'], attempts: records } as never),
    { code: 'INVALID_ARGUMENT' },
  )
  assert.throws(() => validateTaskPatch({ attempts: records } as never), { code: 'INVALID_ARGUMENT' })
  assert.throws(() => validateTaskPatch({ status: 'done', attempts: records } as never), { code: 'INVALID_ARGUMENT' })
})

test('validateGuardianState reads old manifests without attempts and validates new attempt journals', () => {
  const state = structuredClone(valid())
  state.tasks.push({
    id: 'T01', title: 't', description: 'd', requirementIds: ['R01'], status: 'done', createdAt: at, updatedAt: at,
  })
  state.acceptance = { at, report: 'r' }
  assert.equal(validateGuardianState(state).tasks[0]!.attempts, undefined)
  assert.equal(validateGuardianState(state).acceptance!.attempts, undefined)

  const withAttempts = structuredClone(state) as any
  withAttempts.tasks[0].attempts = [attempt({ provider: 'p', model: 'm' })]
  withAttempts.acceptance.attempts = [attempt({
    role: 'auditor', classification: 'transient', fallback: true,
  })]
  const checked = validateGuardianState(withAttempts)
  assert.equal(checked.tasks[0]!.attempts!.length, 1)
  assert.equal(checked.acceptance!.attempts![0]!.role, 'auditor')

  const bad: Array<(s: any) => void> = [
    (s) => { s.tasks[0].attempts = 'nope' },
    (s) => { s.tasks[0].attempts[0].extra = true },
    (s) => { s.tasks[0].attempts[0].fallback = 1 },
    (s) => { s.tasks[0].attempts[0].classification = 'bogus' },
    (s) => { s.tasks[0].attempts.push(attempt({ role: 'auditor' })) },
    (s) => { s.acceptance.attempts = {} },
    (s) => { s.acceptance.attempts[0].at = 'bad' },
  ]
  for (const mutate of bad) {
    const broken = structuredClone(withAttempts) as any
    mutate(broken)
    assert.throws(() => validateGuardianState(broken), isCorrupt)
  }
})

test('validateAcceptanceReport accepts attempts but keeps rejecting unknown fields', () => {
  const report = { at, report: 'r', attempts: [attempt({ role: 'auditor' })] } as never
  assert.equal(validateAcceptanceReport(report).attempts!.length, 1)
  assert.throws(
    () => validateAcceptanceReport({ at, report: 'r', attempts: [attempt({ secret: 'x' })] } as never),
    { code: 'INVALID_ARGUMENT' },
  )
  assert.throws(
    () => validateAcceptanceReport({ at, report: 'r', extra: true } as never),
    { code: 'INVALID_ARGUMENT' },
  )
})
