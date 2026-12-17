import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StateStore, findProjectRoot } from './store.js'
import type { GuardianState } from './types.js'

const now = () => new Date().toISOString()
const blank = (): GuardianState => ({ version: 1, revision: 0, sourceText: 's', requirements: [], tasks: [], createdAt: now(), updatedAt: now() })
const tmp = () => mkdtemp(join(tmpdir(), 'guardian-store-'))
const fsError = (code: string): NodeJS.ErrnoException => Object.assign(new Error(`${code}: simulated`), { code })

test('no file -> undefined', async () => {
  assert.equal(await new StateStore(await tmp()).load(), undefined)
})
test('save is atomic, bumps revision and round-trips', async () => {
  const root = await tmp()
  const store = new StateStore(root)
  const s = blank()
  await store.save(s)
  await store.save(s)
  assert.equal(s.revision, 2)
  assert.equal((await store.load())?.revision, 2)
  assert.deepEqual((await readdir(join(root, '.dsh'))).filter((f) => f.endsWith('.tmp')), [])
})
test('corrupt JSON -> error with path, file untouched', async () => {
  const root = await tmp()
  const store = new StateStore(root)
  await mkdir(join(root, '.dsh'))
  await writeFile(store.path, '{broken', 'utf8')
  await assert.rejects(store.load(), (e: Error) => (e as { code?: string }).code === 'STATE_CORRUPT' && e.message.includes(store.path))
  assert.equal(await readFile(store.path, 'utf8'), '{broken')
})
test('findProjectRoot: nearest .git ancestor, else cwd', async () => {
  const root = await tmp()
  await mkdir(join(root, '.git'))
  await mkdir(join(root, 'a', 'b'), { recursive: true })
  assert.equal(findProjectRoot(join(root, 'a', 'b')), root)
})
test('findProjectRoot falls back to the working directory when no .git exists', async () => {
  const root = await tmp()
  await mkdir(join(root, 'a', 'b'), { recursive: true })
  assert.equal(findProjectRoot(join(root, 'a', 'b')), join(root, 'a', 'b'))
})
test('save retries rename on EPERM and succeeds', async () => {
  const root = await tmp()
  let calls = 0
  const store = new StateStore(root, {
    renameDelayMs: 1,
    rename: async (from, to) => {
      calls += 1
      if (calls <= 2) throw fsError('EPERM')
      await rename(from, to)
    },
  })
  const s = blank()
  await store.save(s)
  assert.equal(calls, 3)
  assert.equal(s.revision, 1)
  const loaded = await store.load()
  assert.equal(loaded?.revision, 1)
  assert.equal(loaded?.sourceText, 's')
  assert.equal(loaded?.updatedAt, s.updatedAt)
  assert.deepEqual((await readdir(join(root, '.dsh'))).filter((f) => f.endsWith('.tmp')), [])
})
test('save does not retry non-retryable rename errors', async () => {
  const root = await tmp()
  let calls = 0
  const store = new StateStore(root, {
    renameDelayMs: 1,
    rename: async () => {
      calls += 1
      throw fsError('EIO')
    },
  })
  await assert.rejects(store.save(blank()), (e: NodeJS.ErrnoException) => e.code === 'EIO')
  assert.equal(calls, 1)
})
test('save throws the last rename error after exhausting attempts', async () => {
  const root = await tmp()
  let calls = 0
  const store = new StateStore(root, {
    renameAttempts: 3,
    renameDelayMs: 0,
    rename: async () => {
      calls += 1
      throw fsError('EBUSY')
    },
  })
  await assert.rejects(store.save(blank()), (e: NodeJS.ErrnoException) => e.code === 'EBUSY')
  assert.equal(calls, 3)
})
test('save rejects a stale revision and leaves the file untouched', async () => {
  const root = await tmp()
  const first = new StateStore(root)
  const second = new StateStore(root)
  const current = blank()
  await first.save(current)
  const before = await readFile(first.path, 'utf8')
  const stale = blank()
  await assert.rejects(second.save(stale), { code: 'REVISION_CONFLICT' })
  assert.equal(await readFile(first.path, 'utf8'), before)
  assert.equal(stale.revision, 0)
  assert.equal((await first.load())?.revision, 1)
})
test('concurrent saves have exactly one winner', async () => {
  const root = await tmp()
  const left = new StateStore(root)
  const right = new StateStore(root)
  const results = await Promise.allSettled([left.save(blank()), right.save(blank())])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  const rejected = results.find((r) => r.status === 'rejected')
  assert.ok(rejected && rejected.status === 'rejected')
  assert.equal((rejected.reason as { code?: string }).code, 'REVISION_CONFLICT')
  assert.equal((await left.load())?.revision, 1)
})
test('schema-invalid state is rejected and the file stays untouched', async () => {
  const root = await tmp()
  const store = new StateStore(root)
  await mkdir(join(root, '.dsh'))
  const state = {
    ...blank(),
    requirements: [{ id: 'R01', text: 'A', status: 'waiting', updatedAt: now() }],
  }
  const broken = JSON.stringify(state)
  await writeFile(store.path, broken, 'utf8')
  await assert.rejects(store.load(), (e: Error) => (e as { code?: string }).code === 'STATE_CORRUPT' && e.message.includes(store.path))
  assert.equal(await readFile(store.path, 'utf8'), broken)
})

test('old task manifests without artifacts/acceptance load and save without adding fields', async () => {
  const root = await tmp()
  const store = new StateStore(root)
  await mkdir(join(root, '.dsh'))
  const old = {
    ...blank(),
    requirements: [{ id: 'R01', text: 'A', status: 'open', updatedAt: now() }],
    tasks: [{
      id: 'T01', title: 't', description: 'd', requirementIds: ['R01'], status: 'running',
      createdAt: now(), updatedAt: now(),
    }],
  }
  await writeFile(store.path, JSON.stringify(old, null, 2) + '\n', 'utf8')
  const loaded = (await store.load())!
  assert.equal('artifacts' in loaded.tasks[0]!, false)
  assert.equal('acceptance' in loaded.tasks[0]!, false)
  assert.equal('evidence' in loaded.tasks[0]!, false)
  await store.save(loaded)
  const saved = JSON.parse(await readFile(store.path, 'utf8')) as { tasks: Record<string, unknown>[] }
  assert.equal('artifacts' in saved.tasks[0]!, false)
  assert.equal('acceptance' in saved.tasks[0]!, false)
  assert.equal('evidence' in saved.tasks[0]!, false)
})

test('save round-trips task artifacts and acceptance', async () => {
  const root = await tmp()
  const store = new StateStore(root)
  const s = blank()
  s.requirements.push({ id: 'R01', text: 'A', status: 'open', updatedAt: now() })
  s.tasks.push({
    id: 'T01', title: 't', description: 'd', requirementIds: ['R01'], status: 'running',
    artifacts: ['src/a.ts'], acceptance: ['tests pass'], createdAt: now(), updatedAt: now(),
  })
  await store.save(s)
  const loaded = (await new StateStore(root).load())!
  assert.deepEqual(loaded.tasks[0]?.artifacts, ['src/a.ts'])
  assert.deepEqual(loaded.tasks[0]?.acceptance, ['tests pass'])
})

test('save round-trips task and acceptance evidence', async () => {
  const root = await tmp()
  const store = new StateStore(root)
  const s = blank()
  const failure = { taskId: 'T01', artifact: 'src/a.ts', code: 'EVIDENCE_MISSING' as const, message: 'Artifact "src/a.ts" is missing.' }
  const evidenceReport = { checkedAt: now(), ok: false, failures: [failure] }
  s.requirements.push({ id: 'R01', text: 'A', status: 'open', updatedAt: now() })
  s.tasks.push({
    id: 'T01', title: 't', description: 'd', requirementIds: ['R01'], status: 'failed',
    artifacts: ['src/a.ts'], evidence: evidenceReport, error: 'Evidence gate failed', createdAt: now(), updatedAt: now(),
  })
  s.acceptance = { at: now(), report: 'Deterministic evidence check: FAILED', evidence: evidenceReport }
  await store.save(s)
  const loaded = (await new StateStore(root).load())!
  assert.deepEqual(loaded.tasks[0]?.evidence, evidenceReport)
  assert.deepEqual(loaded.acceptance?.evidence, evidenceReport)
})

test('old acceptance without evidence loads and saves without adding fields', async () => {
  const root = await tmp()
  const store = new StateStore(root)
  await mkdir(join(root, '.dsh'))
  const old = {
    ...blank(),
    requirements: [{ id: 'R01', text: 'A', status: 'open', updatedAt: now() }],
    acceptance: { at: now(), report: 'No mismatches' },
  }
  await writeFile(store.path, JSON.stringify(old, null, 2) + '\n', 'utf8')
  const loaded = (await store.load())!
  assert.equal('evidence' in loaded.acceptance!, false)
  await store.save(loaded)
  const saved = JSON.parse(await readFile(store.path, 'utf8')) as { acceptance: Record<string, unknown> }
  assert.equal('evidence' in saved.acceptance, false)
  assert.equal(saved.acceptance.report, 'No mismatches')
})
