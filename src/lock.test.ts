import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { lockPathFor, withProjectLock } from './lock.js'

const tmp = () => mkdtemp(join(tmpdir(), 'guardian-lock-'))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const lockRecord = (pid: number, token: string) => JSON.stringify({ pid, token, at: new Date().toISOString() })

test('withProjectLock serialises writers and removes the lock file', async () => {
  const root = await tmp()
  const path = lockPathFor(root)
  const events: string[] = []
  const first = withProjectLock(root, async () => {
    events.push('first-start')
    await sleep(40)
    events.push('first-end')
  })
  let held = ''
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      held = await readFile(path, 'utf8')
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      await sleep(5)
    }
  }
  assert.notEqual(held, '')
  const second = withProjectLock(root, async () => { events.push('second') })
  await Promise.all([first, second])
  assert.deepEqual(events, ['first-start', 'first-end', 'second'])
  assert.equal(JSON.parse(held).pid, process.pid)
  await assert.rejects(readFile(path, 'utf8'), { code: 'ENOENT' })
})

test('withProjectLock reclaims a lock whose owner pid is dead', async () => {
  const root = await tmp()
  await mkdir(join(root, '.dsh'), { recursive: true })
  await writeFile(lockPathFor(root), lockRecord(2_147_483_647, 'dead'), 'utf8')
  let ran = false
  await withProjectLock(root, () => { ran = true }, { timeoutMs: 200, staleMs: 60_000, retryMs: 5 })
  assert.equal(ran, true)
})

test('withProjectLock reclaims an old lock even when its pid is alive', async () => {
  const root = await tmp()
  await mkdir(join(root, '.dsh'), { recursive: true })
  const path = lockPathFor(root)
  await writeFile(path, lockRecord(process.pid, 'old'), 'utf8')
  const past = new Date(Date.now() - 5_000)
  await utimes(path, past, past)
  let ran = false
  await withProjectLock(root, () => { ran = true }, { timeoutMs: 200, staleMs: 100, retryMs: 5 })
  assert.equal(ran, true)
})

test('concurrent waiters reclaim a stale lock without overlapping or leaving a sidecar', async () => {
  const root = await tmp()
  await mkdir(join(root, '.dsh'), { recursive: true })
  const path = lockPathFor(root)
  await writeFile(path, lockRecord(2_147_483_647, 'dead'), 'utf8')
  const seen: string[] = []
  let active = 0
  let maxActive = 0
  const options = { timeoutMs: 500, staleMs: 60_000, retryMs: 5 }
  const work = (name: string) => withProjectLock(root, async () => {
    active += 1
    maxActive = Math.max(maxActive, active)
    seen.push(name)
    await sleep(30)
    active -= 1
  }, options)
  await Promise.all([
    work('first'),
    work('second'),
  ])
  assert.equal(maxActive, 1)
  assert.deepEqual(seen.sort(), ['first', 'second'])
  await assert.rejects(readFile(path, 'utf8'), { code: 'ENOENT' })
  await assert.rejects(readFile(path + '.reclaim', 'utf8'), { code: 'ENOENT' })
})

test('withProjectLock times out with STATE_LOCKED for a fresh lock', async () => {
  const root = await tmp()
  await mkdir(join(root, '.dsh'), { recursive: true })
  const path = lockPathFor(root)
  await writeFile(path, lockRecord(process.pid, 'held'), 'utf8')
  await assert.rejects(
    withProjectLock(root, () => 'never', { timeoutMs: 60, staleMs: 60_000, retryMs: 5 }),
    { code: 'STATE_LOCKED' },
  )
  assert.match(await readFile(path, 'utf8'), /held/)
})

test('release does not delete a lock replaced by another owner', async () => {
  const root = await tmp()
  const path = lockPathFor(root)
  let foreign = ''
  await withProjectLock(root, async () => {
    foreign = lockRecord(process.pid, 'foreign')
    await writeFile(path, foreign, 'utf8')
  })
  assert.equal(await readFile(path, 'utf8'), foreign)
})
