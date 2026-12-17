import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StateStore, findProjectRoot } from './store.js'
import type { GuardianState } from './types.js'

const AT = '2026-01-01T00:00:00.000Z'
const blank = (): GuardianState => ({ version: 1, revision: 0, sourceText: 's', requirements: [], tasks: [], createdAt: AT, updatedAt: AT })
const tmp = () => mkdtemp(join(tmpdir(), 'guardian-store-'))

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
test('invalid shape (missing numeric revision) -> STATE_CORRUPT', async () => {
  const root = await tmp()
  const store = new StateStore(root)
  await mkdir(join(root, '.dsh'))
  await writeFile(store.path, JSON.stringify({ version: 1, sourceText: 's', requirements: [], tasks: [] }), 'utf8')
  await assert.rejects(store.load(), { code: 'STATE_CORRUPT' })
})
