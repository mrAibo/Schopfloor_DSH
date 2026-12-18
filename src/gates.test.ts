import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { evidence, formatEvidenceFailures } from './gates.js'
import type { GuardianState, Task } from './types.js'

const at = '2026-01-01T00:00:00.000Z'
const tmp = (prefix = 'guardian-evidence-') => mkdtemp(join(tmpdir(), prefix))
const makeTask = (over: Partial<Task> = {}): Task => ({
  id: 'T01', title: 't', description: 'd', requirementIds: ['R01'], status: 'running',
  createdAt: at, updatedAt: at, ...over,
})
const makeState = (tasks: Task[]): GuardianState => ({
  version: 1, revision: 0, sourceText: '1. A',
  requirements: [{ id: 'R01', text: 'A', status: 'in-progress', updatedAt: at }],
  tasks, createdAt: at, updatedAt: at,
})
async function put(root: string, relativePath: string, content: string): Promise<void> {
  const target = join(root, ...relativePath.split(/[\\/]/))
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, content, 'utf8')
}

test('evidence ok: existing non-empty relative artifacts pass and state is not mutated', async () => {
  const root = await tmp()
  await put(root, 'src/a.ts', 'export const a = 1')
  await put(root, 'docs/guide.md', '# guide')
  const state = makeState([makeTask({ artifacts: ['src/a.ts', 'docs\\guide.md'], acceptance: ['tests pass'] })])
  const snapshot = structuredClone(state)
  const report = await evidence(root, state)
  assert.deepEqual(report, { ok: true, failures: [] })
  assert.deepEqual(state, snapshot)
  assert.equal(formatEvidenceFailures(report.failures), 'Evidence gate passed.')
})

test('evidence reports missing, empty and non-file artifacts with stable codes', async () => {
  const root = await tmp()
  await put(root, 'empty.txt', '')
  await mkdir(join(root, 'dir'), { recursive: true })
  const state = makeState([makeTask({
    artifacts: ['missing.txt', 'empty.txt', 'dir'],
    acceptance: ['not checked as a file'],
  })])
  const report = await evidence(root, state)
  assert.equal(report.ok, false)
  assert.deepEqual(report.failures.map((f) => [f.taskId, f.artifact, f.code]), [
    ['T01', 'missing.txt', 'EVIDENCE_MISSING'],
    ['T01', 'empty.txt', 'EVIDENCE_EMPTY'],
    ['T01', 'dir', 'EVIDENCE_NOT_FILE'],
  ])
  const text = formatEvidenceFailures(report.failures)
  for (const part of ['T01', 'missing.txt', 'EVIDENCE_MISSING', 'empty.txt', 'EVIDENCE_EMPTY', 'dir', 'EVIDENCE_NOT_FILE']) {
    assert.ok(text.includes(part), `formatted failures should include ${part}`)
  }
})

test('evidence rejects path traversal, absolute, home-relative and .dsh paths as unsafe', async () => {
  const root = await tmp()
  const outside = await tmp('guardian-evidence-outside-')
  await writeFile(join(outside, 'secret.txt'), 'secret', 'utf8')
  await put(root, '.dsh/guardian-state.json', '{"x":1}')
  const unsafe = [
    '../' + 'secret.txt',
    outside + '/secret.txt',
    'C:\\Windows\\win.ini',
    '/etc/passwd',
    '~/.ssh/id_rsa',
    '.dsh/guardian-state.json',
    'a/.DSH/state.json',
    'a/.dsh./x',
  ]
  for (const artifact of unsafe) {
    const report = await evidence(root, makeState([makeTask({ artifacts: [artifact] })]))
    assert.equal(report.ok, false, `expected failure for ${artifact}`)
    assert.equal(report.failures[0]?.code, 'EVIDENCE_UNSAFE_PATH', `expected unsafe code for ${artifact}`)
    assert.equal(report.failures[0]?.artifact, artifact)
  }
})

test('evidence rejects symlink escapes and symlinks into .dsh via canonical realpath', async (t) => {
  const root = await tmp()
  const outside = await tmp('guardian-evidence-outside-')
  await writeFile(join(outside, 'secret.txt'), 'outside secret', 'utf8')
  await put(root, '.dsh/guardian-state.json', '{"inside":true}')
  const escape = join(root, 'escape')
  try {
    await symlink(outside, escape, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    t.skip(`symlinks are unavailable here: ${(error as Error).message}`)
    return
  }
  const escaped = await evidence(root, makeState([makeTask({ artifacts: ['escape/secret.txt'] })]))
  assert.equal(escaped.ok, false)
  assert.equal(escaped.failures[0]?.code, 'EVIDENCE_UNSAFE_PATH')

  const dshLink = join(root, 'dsh-link')
  try {
    await symlink(join(root, '.dsh'), dshLink, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    t.skip(`directory symlinks for .dsh are unavailable here: ${(error as Error).message}`)
    return
  }
  const viaLink = await evidence(root, makeState([makeTask({ artifacts: ['dsh-link/guardian-state.json'] })]))
  assert.equal(viaLink.ok, false)
  assert.equal(viaLink.failures[0]?.code, 'EVIDENCE_UNSAFE_PATH')
})

test('evidence accepts tasks without artifacts and acceptance-only tasks', async () => {
  const root = await tmp()
  const plain = makeTask({ id: 'T01' })
  const acceptanceOnly = makeTask({ id: 'T02', acceptance: ['build passes'] })
  assert.deepEqual(await evidence(root, makeState([plain, acceptanceOnly])), { ok: true, failures: [] })
})

test('evidence reports an unreadable file when the OS enforces permissions', async (t) => {
  if (process.platform === 'win32') {
    t.skip('chmod does not deny reads on Windows')
    return
  }
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('running as root bypasses file read permissions')
    return
  }
  const root = await tmp()
  await put(root, 'locked.txt', 'content')
  const locked = join(root, 'locked.txt')
  await chmod(locked, 0o000)
  try {
    const report = await evidence(root, makeState([makeTask({ artifacts: ['locked.txt'] })]))
    assert.equal(report.ok, false)
    assert.equal(report.failures[0]?.code, 'EVIDENCE_UNREADABLE')
  } finally {
    await chmod(locked, 0o600).catch(() => undefined)
    await rm(root, { recursive: true, force: true })
  }
})
