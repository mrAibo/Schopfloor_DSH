import { spawnSync } from 'node:child_process'
import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { GuardianError } from './types.js'
import {
  defaultLockFileSystem, lockPathFor, releaseProjectLock, withProjectLock,
  type LockFileSystem,
} from './lock.js'

const WINDOWS_CODES = ['EPERM', 'EBUSY', 'EACCES', 'ETXTBSY'] as const

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolveFn: () => void = () => undefined
  const promise = new Promise<void>((resolve) => { resolveFn = resolve })
  return { promise, resolve: () => resolveFn() }
}

async function setup(t: TestContext): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'schopfloor-lock-'))
  t.after(async () => { await rm(root, { recursive: true, force: true }) })
  return root
}

function errorCodeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

async function expectGuardianError(operation: Promise<unknown>, code: string): Promise<GuardianError> {
  let caught: unknown
  try {
    await operation
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof GuardianError, `expected GuardianError ${code}, got ${String(caught)}`)
  assert.equal(caught.code, code)
  return caught
}

function expectGuardianErrorSync(operation: () => unknown, code: string): GuardianError {
  let caught: unknown
  try {
    operation()
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof GuardianError, `expected GuardianError ${code}, got ${String(caught)}`)
  assert.equal(caught.code, code)
  return caught
}

async function assertMissing(path: string): Promise<void> {
  await assert.rejects(access(path), (error: unknown) => errorCodeOf(error) === 'ENOENT')
}

async function assertNoTempFiles(root: string): Promise<void> {
  const entries = await readdir(join(root, '.dsh'))
  assert.deepEqual(entries.filter((name) => name.endsWith('.tmp')), [])
}

function freshRecord(token: string, fence: number, pid: number = process.pid): Record<string, unknown> {
  return { version: 1, pid, token, fence, at: new Date().toISOString() }
}

async function writeLockRecord(root: string, record: unknown): Promise<void> {
  await mkdir(join(root, '.dsh'), { recursive: true })
  const payload = typeof record === 'string' ? record : JSON.stringify(record)
  await writeFile(lockPathFor(root), payload)
}

async function readLockRecord(root: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(lockPathFor(root), 'utf8')) as Record<string, unknown>
}

async function readFenceCounter(root: string): Promise<number> {
  const parsed = JSON.parse(await readFile(`${lockPathFor(root)}.fence`, 'utf8')) as { fence: number }
  return parsed.fence
}

async function writeTicketRecord(root: string, ticket: unknown): Promise<string> {
  await mkdir(join(root, '.dsh'), { recursive: true })
  const ticketPath = `${lockPathFor(root)}.reclaim`
  await writeFile(ticketPath, typeof ticket === 'string' ? ticket : JSON.stringify(ticket))
  return ticketPath
}

function lockTempFor(lockPath: string, path: string): boolean {
  return path.startsWith(`${lockPath}.`)
    && !path.startsWith(`${lockPath}.fence.`)
    && path.endsWith('.tmp')
}

test('withProjectLock serializes concurrent writers and keeps a unique token with monotonic fence', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  const firstEntered = deferred()
  const releaseFirst = deferred()
  const order: string[] = []
  const seen: Array<{ token: string; fence: number }> = []

  const first = withProjectLock(root, async () => {
    const record = await readLockRecord(root)
    assert.equal(typeof record.token, 'string')
    assert.equal(record.fence, 1)
    assert.match(String(record.token), /^[0-9a-f-]{36}$/)
    seen.push({ token: String(record.token), fence: Number(record.fence) })
    order.push('first:in')
    firstEntered.resolve()
    await releaseFirst.promise
    order.push('first:out')
  })
  await firstEntered.promise
  const second = withProjectLock(root, async () => {
    const record = await readLockRecord(root)
    seen.push({ token: String(record.token), fence: Number(record.fence) })
    order.push('second:in')
  })
  await delay(30)
  assert.deepEqual(order, ['first:in'])
  releaseFirst.resolve()
  await Promise.all([first, second])

  assert.deepEqual(order, ['first:in', 'first:out', 'second:in'])
  const [firstLock, secondLock] = seen
  assert.ok(firstLock && secondLock)
  assert.equal(secondLock.fence, 2)
  assert.notEqual(secondLock.token, firstLock.token)
  await assertMissing(lockPath)
  await assertMissing(`${lockPath}.reclaim`)
  await assertNoTempFiles(root)
})

test('concurrent fresh contenders publish one lock at a time and only winners advance the fence counter', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  const fences: number[] = []
  const tokens = new Set<string>()
  const contenders = Array.from({ length: 8 }, () => withProjectLock(root, async () => {
    const record = await readLockRecord(root)
    assert.equal(typeof record.token, 'string')
    tokens.add(String(record.token))
    fences.push(Number(record.fence))
  }, { retryMs: 2, timeoutMs: 5_000 }))

  await Promise.all(contenders)
  assert.equal(fences.length, 8)
  assert.equal(tokens.size, 8)
  assert.deepEqual([...fences].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(await readFenceCounter(root), 8)
  await assertMissing(lockPath)
  await assertNoTempFiles(root)
})

test('withProjectLock removes the lock when the callback throws', async (t) => {
  const root = await setup(t)
  await assert.rejects(withProjectLock(root, async () => { throw new Error('boom') }), /boom/)
  await assertMissing(lockPathFor(root))
})

test('old live lock is never reclaimed by mtime age', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  await writeLockRecord(root, freshRecord('live-owner', 3, process.pid))
  const old = new Date(Date.now() - 24 * 60 * 60 * 1000)
  await utimes(lockPath, old, old)

  let ran = false
  const error = await expectGuardianError(
    withProjectLock(root, async () => { ran = true }, { timeoutMs: 80, retryMs: 10 }),
    'STATE_LOCKED',
  )
  assert.match(error.message, /only when its owner process on this machine is gone, never by file age/)
  assert.equal(ran, false)
  const record = await readLockRecord(root)
  assert.equal(record.token, 'live-owner')
  assert.equal(record.fence, 3)
  await assertMissing(`${lockPath}.reclaim`)
})

test('a lock with a dead PID but no matching host is not reclaimed', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  await writeLockRecord(root, freshRecord('dead-owner', 2, 2_147_483_647))

  let ran = false
  await expectGuardianError(
    withProjectLock(root, async () => { ran = true }, { timeoutMs: 50, retryMs: 10 }),
    'STATE_LOCKED',
  )
  assert.equal(ran, false)
  const record = await readLockRecord(root)
  assert.equal(record.token, 'dead-owner')
  assert.equal(record.fence, 2)
})

test('a lock left by a crashed process on this machine is recovered, also by concurrent writers', async (t) => {
  const root = await setup(t)
  const lockModule = new URL('./lock.js', import.meta.url).href
  // A real crash: the child exits while holding the lock.
  const child = spawnSync(process.execPath, ['--input-type=module', '-e',
    `const { withProjectLock } = await import(${JSON.stringify(lockModule)}); await withProjectLock(${JSON.stringify(root)}, () => process.exit(7))`])
  assert.equal(child.status, 7)
  const orphan = await readLockRecord(root)
  assert.equal(orphan.pid, child.pid)

  const fences: number[] = []
  await Promise.all(Array.from({ length: 4 }, () => withProjectLock(root, async () => {
    fences.push(Number((await readLockRecord(root)).fence))
  }, { retryMs: 2, timeoutMs: 5_000 })))
  assert.equal(new Set(fences).size, 4)
  assert.ok(Math.min(...fences) > Number(orphan.fence))
  await assertMissing(lockPathFor(root))
  await assertMissing(`${lockPathFor(root)}.reclaim`)
})

test('explicit takeover replaces a foreign lock with fence + 1', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  await writeLockRecord(root, freshRecord('foreign-owner', 4, 2_147_483_647))
  const old = new Date(Date.now() - 60 * 60 * 1000)
  await utimes(lockPath, old, old)

  let taken: Record<string, unknown> | undefined
  await withProjectLock(root, async () => {
    taken = await readLockRecord(root)
    assert.equal(taken.fence, 5)
    assert.notEqual(taken.token, 'foreign-owner')
    assert.equal(taken.pid, process.pid)
    assert.match(String(taken.token), /^[0-9a-f-]{36}$/)
  }, { takeover: true })

  assert.ok(taken)
  assert.equal(taken.fence, 5)
  await assertMissing(lockPath)
  await assertMissing(`${lockPath}.reclaim`)
  await assertNoTempFiles(root)

  let next: Record<string, unknown> | undefined
  await withProjectLock(root, async () => {
    next = await readLockRecord(root)
  })
  assert.ok(next)
  assert.equal(next.fence, 6)
  assert.notEqual(next.token, taken.token)
  await assertMissing(lockPath)
})

test('takeover without opt-in is refused for a fresh well-formed foreign lock', async (t) => {
  const root = await setup(t)
  await writeLockRecord(root, freshRecord('foreign-owner', 7, process.pid))
  let ran = false
  await expectGuardianError(
    withProjectLock(root, async () => { ran = true }, { timeoutMs: 50, retryMs: 10 }),
    'STATE_LOCKED',
  )
  assert.equal(ran, false)
  const record = await readLockRecord(root)
  assert.equal(record.token, 'foreign-owner')
  assert.equal(record.fence, 7)
})

test('two takeover contenders: exactly one winner and fence increases once', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  const ticketPath = `${lockPath}.reclaim`
  await writeLockRecord(root, freshRecord('foreign-owner', 5))

  const atPreCas = deferred()
  const resume = deferred()
  let ticketOpened = false
  let paused = false
  const winnerFs: LockFileSystem = {
    ...defaultLockFileSystem,
    open: async (path, flags) => {
      const handle = await defaultLockFileSystem.open(path, flags)
      if (path === ticketPath && flags === 'wx') ticketOpened = true
      return handle
    },
    readFile: async (path, encoding) => {
      if (ticketOpened && path === lockPath && !paused) {
        paused = true
        atPreCas.resolve()
        await resume.promise
      }
      return defaultLockFileSystem.readFile(path, encoding)
    },
  }

  const winners: Array<{ token: string; fence: number }> = []
  const winner = withProjectLock(root, async () => {
    const record = await readLockRecord(root)
    winners.push({ token: String(record.token), fence: Number(record.fence) })
    return 'winner'
  }, { takeover: true, fs: winnerFs })

  // The winner holds its O_EXCL ticket and is paused before the CAS/rename; now a second contender arrives.
  await atPreCas.promise
  let loserRan = false
  const loser = withProjectLock(root, async () => { loserRan = true; return 'loser' }, { takeover: true, timeoutMs: 0 })
  const loserError = await expectGuardianError(loser, 'STATE_LOCK_TAKEOVER_BUSY')
  assert.match(loserError.message, /Another takeover contender/)
  assert.equal(loserRan, false)

  resume.resolve()
  assert.equal(await winner, 'winner')
  const [onlyWinner] = winners
  assert.ok(onlyWinner)
  assert.equal(winners.length, 1)
  assert.equal(onlyWinner.fence, 6)
  assert.notEqual(onlyWinner.token, 'foreign-owner')
  assert.equal(await readFenceCounter(root), 6)

  await assertMissing(lockPath)
  await assertMissing(ticketPath)
  await assertNoTempFiles(root)
})

test('concurrent takeover calls without injection also produce exactly one winner', async (t) => {
  const root = await setup(t)
  await writeLockRecord(root, freshRecord('foreign-owner', 5))
  const completed: string[] = []
  const results = await Promise.allSettled([
    withProjectLock(root, async () => { completed.push('a'); return 'a' }, { takeover: true, timeoutMs: 200 }),
    withProjectLock(root, async () => { completed.push('b'); return 'b' }, { takeover: true, timeoutMs: 200 }),
  ])
  const fulfilled = results.filter((result) => result.status === 'fulfilled')
  const rejected = results.filter((result) => result.status === 'rejected')
  assert.equal(fulfilled.length, 1)
  assert.equal(rejected.length, 1)
  assert.equal(completed.length, 1)
  const failure = rejected[0] as PromiseRejectedResult
  assert.ok(failure.reason instanceof GuardianError)
  assert.match(failure.reason.code, /^STATE_LOCK_TAKEOVER_/)
  assert.equal(await readFenceCounter(root), 6)
  await assertMissing(lockPathFor(root))
})

test('active takeover ticket blocks another takeover without modifying it', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  await writeLockRecord(root, freshRecord('foreign-owner', 5))
  const ticketPath = await writeTicketRecord(root, {
    version: 1,
    pid: process.pid,
    token: 'other-contender',
    fence: 6,
    at: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  })
  const ticketRaw = await readFile(ticketPath, 'utf8')

  let ran = false
  const error = await expectGuardianError(
    withProjectLock(root, async () => { ran = true }, { takeover: true, timeoutMs: 0 }),
    'STATE_LOCK_TAKEOVER_BUSY',
  )
  assert.match(error.message, /valid ticket/)
  assert.equal(ran, false)
  const record = await readLockRecord(root)
  assert.equal(record.token, 'foreign-owner')
  assert.equal(record.fence, 5)
  assert.equal(await readFile(ticketPath, 'utf8'), ticketRaw)
  await assertMissing(`${lockPath}.fence`)
})

test('expired takeover ticket is rejected safely, grants no ownership and is not removed', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  await writeLockRecord(root, freshRecord('foreign-owner', 5))
  const ticketPath = await writeTicketRecord(root, {
    version: 1,
    pid: process.pid,
    token: 'stale-contender',
    fence: 6,
    at: new Date(Date.now() - 10_000).toISOString(),
    expiresAt: new Date(Date.now() - 5_000).toISOString(),
  })
  const ticketRaw = await readFile(ticketPath, 'utf8')

  let ran = false
  const error = await expectGuardianError(
    withProjectLock(root, async () => { ran = true }, { takeover: true, timeoutMs: 0 }),
    'STATE_LOCK_TAKEOVER_EXPIRED',
  )
  assert.match(error.message, /expired/)
  assert.match(error.message, /Manual recovery/)
  assert.equal(ran, false)
  const preserved = await readLockRecord(root)
  assert.equal(preserved.token, 'foreign-owner')
  assert.equal(preserved.fence, 5)
  assert.equal(await readFile(ticketPath, 'utf8'), ticketRaw)
  await assertMissing(`${lockPath}.fence`)

  // Manual recovery: after the orphaned expired ticket is removed by a human, takeover works and fences once.
  await rm(ticketPath)
  let taken: Record<string, unknown> | undefined
  await withProjectLock(root, async () => { taken = await readLockRecord(root) }, { takeover: true })
  assert.ok(taken)
  assert.equal(taken.fence, 6)
  assert.notEqual(taken.token, 'foreign-owner')
})

test('unreadable takeover ticket blocks takeover and is not removed', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  await writeLockRecord(root, freshRecord('foreign-owner', 5))
  const ticketPath = await writeTicketRecord(root, '{broken-ticket')
  let ran = false
  const error = await expectGuardianError(
    withProjectLock(root, async () => { ran = true }, { takeover: true, timeoutMs: 0 }),
    'STATE_LOCK_TAKEOVER_TICKET',
  )
  assert.match(error.message, /Manual recovery/)
  assert.equal(ran, false)
  const record = await readLockRecord(root)
  assert.equal(record.token, 'foreign-owner')
  assert.equal(await readFile(ticketPath, 'utf8'), '{broken-ticket')
})

test('active ticket blocks a lock-free acquisition (fail-closed)', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  const ticketPath = await writeTicketRecord(root, {
    version: 1,
    pid: process.pid,
    token: 'contender',
    fence: 1,
    at: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  })
  let ran = false
  await expectGuardianError(
    withProjectLock(root, async () => { ran = true }, { timeoutMs: 0 }),
    'STATE_LOCKED',
  )
  assert.equal(ran, false)
  await assertMissing(lockPath)
  assert.ok((await readFile(ticketPath, 'utf8')).includes('contender'))
})

test('unreadable and legacy locks are never removed, taken over or released', async (t) => {
  const cases: Array<[string, string]> = [
    ['invalid JSON', '{broken-json'],
    ['legacy lock without fence', JSON.stringify({ pid: process.pid, token: 'legacy-owner', at: new Date().toISOString() })],
    ['lock with empty token', JSON.stringify({ version: 1, pid: process.pid, token: '', fence: 1 })],
    ['lock with non-integer fence', JSON.stringify({ version: 1, pid: process.pid, token: 'owner', fence: 1.5 })],
    ['lock with fence zero', JSON.stringify({ version: 1, pid: process.pid, token: 'owner', fence: 0 })],
  ]
  for (const [label, raw] of cases) {
    await t.test(label, async (t) => {
      const root = await setup(t)
      const lockPath = lockPathFor(root)
      await writeLockRecord(root, raw)
      let ran = false
      const error = await expectGuardianError(
        withProjectLock(root, async () => { ran = true }, { takeover: true, timeoutMs: 0 }),
        'STATE_LOCK_UNREADABLE',
      )
      assert.match(error.message, /Manual recovery/)
      assert.equal(ran, false)
      assert.equal(await readFile(lockPath, 'utf8'), raw)
      await assertMissing(`${lockPath}.reclaim`)

      const releaseError = await expectGuardianError(
        releaseProjectLock(root, 'legacy-owner'),
        'STATE_LOCK_TOKEN_MISMATCH',
      )
      assert.match(releaseError.message, /unreadable or legacy/)
      assert.equal(await readFile(lockPath, 'utf8'), raw)
    })
  }
})

test('release removes the lock only when the owner token matches', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  await writeLockRecord(root, freshRecord('owner-token', 1))

  const error = await expectGuardianError(releaseProjectLock(root, 'wrong-token'), 'STATE_LOCK_TOKEN_MISMATCH')
  assert.match(error.message, /not removed/)
  assert.equal((await readLockRecord(root)).token, 'owner-token')

  await releaseProjectLock(root, 'owner-token')
  await assertMissing(lockPath)
})

test('withProjectLock does not delete a foreign lock that replaced its own', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  await withProjectLock(root, async () => {
    await writeFile(lockPath, JSON.stringify(freshRecord('foreign-replacement', 9)))
  })
  const record = await readLockRecord(root)
  assert.equal(record.token, 'foreign-replacement')
  assert.equal(record.fence, 9)
})

test('Windows write errors on the lock temp are fail-closed with no lock or temp files left', async (t) => {
  for (const code of WINDOWS_CODES) {
    await t.test(code, async (t) => {
      const root = await setup(t)
      const lockPath = lockPathFor(root)
      const fs: LockFileSystem = {
        ...defaultLockFileSystem,
        open: async (path, flags) => {
          const handle = await defaultLockFileSystem.open(path, flags)
          if (!lockTempFor(lockPath, path)) return handle
          return {
            writeFile: async () => { throw Object.assign(new Error(`injected ${code}`), { code }) },
            close: () => handle.close(),
          }
        },
      }
      let ran = false
      const error = await expectGuardianError(
        withProjectLock(root, async () => { ran = true }, { fs }),
        'STATE_LOCK_IO',
      )
      assert.match(error.message, new RegExp(code))
      assert.match(error.message, /fail-closed/)
      assert.equal(ran, false)
      await assertMissing(lockPath)
      await assertMissing(`${lockPath}.reclaim`)
      await assertNoTempFiles(root)
    })
  }
})

test('Windows open errors on the lock temp are fail-closed with no lock or temp files left', async (t) => {
  for (const code of WINDOWS_CODES) {
    await t.test(code, async (t) => {
      const root = await setup(t)
      const lockPath = lockPathFor(root)
      const fs: LockFileSystem = {
        ...defaultLockFileSystem,
        open: async (path, flags) => {
          if (lockTempFor(lockPath, path)) {
            throw Object.assign(new Error(`injected ${code}`), { code })
          }
          return defaultLockFileSystem.open(path, flags)
        },
      }
      let ran = false
      const error = await expectGuardianError(
        withProjectLock(root, async () => { ran = true }, { fs }),
        'STATE_LOCK_IO',
      )
      assert.match(error.message, new RegExp(code))
      assert.equal(ran, false)
      await assertMissing(lockPath)
      await assertNoTempFiles(root)
    })
  }
})

test('Windows link errors when publishing the lock are fail-closed with no partial lock', async (t) => {
  for (const code of WINDOWS_CODES) {
    await t.test(code, async (t) => {
      const root = await setup(t)
      const lockPath = lockPathFor(root)
      const fs: LockFileSystem = {
        ...defaultLockFileSystem,
        link: async () => { throw Object.assign(new Error(`injected ${code}`), { code }) },
      }
      let ran = false
      const error = await expectGuardianError(
        withProjectLock(root, async () => { ran = true }, { fs }),
        'STATE_LOCK_IO',
      )
      assert.match(error.message, new RegExp(code))
      assert.equal(ran, false)
      await assertMissing(lockPath)
      await assertNoTempFiles(root)
    })
  }
})

test('Windows rename errors during takeover keep the foreign lock intact and clean the ticket', async (t) => {
  for (const code of WINDOWS_CODES) {
    await t.test(code, async (t) => {
      const root = await setup(t)
      const lockPath = lockPathFor(root)
      await writeLockRecord(root, freshRecord('foreign-owner', 5, 2_147_483_647))
      const before = await readFile(lockPath, 'utf8')
      const fs: LockFileSystem = {
        ...defaultLockFileSystem,
        rename: async (from, to) => {
          if (to === lockPath) throw Object.assign(new Error(`injected ${code}`), { code })
          return defaultLockFileSystem.rename(from, to)
        },
      }
      let ran = false
      const error = await expectGuardianError(
        withProjectLock(root, async () => { ran = true }, { takeover: true, fs, timeoutMs: 0 }),
        'STATE_LOCK_IO',
      )
      assert.match(error.message, new RegExp(code))
      assert.equal(ran, false)
      assert.equal(await readFile(lockPath, 'utf8'), before)
      await assertMissing(`${lockPath}.reclaim`)
      await assertNoTempFiles(root)
    })
  }
})

test('takeover pre-CAS aborts when the observed token/fence changed before rename', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  const ticketPath = `${lockPath}.reclaim`
  await writeLockRecord(root, freshRecord('foreign-owner', 5))
  let ticketOpened = false
  let mutated = false
  const fs: LockFileSystem = {
    ...defaultLockFileSystem,
    open: async (path, flags) => {
      const handle = await defaultLockFileSystem.open(path, flags)
      if (path === ticketPath && flags === 'wx') ticketOpened = true
      return handle
    },
    readFile: async (path, encoding) => {
      if (ticketOpened && path === lockPath && !mutated) {
        mutated = true
        await writeFile(lockPath, JSON.stringify(freshRecord('new-owner', 6)))
      }
      return defaultLockFileSystem.readFile(path, encoding)
    },
  }
  let ran = false
  const error = await expectGuardianError(
    withProjectLock(root, async () => { ran = true }, { takeover: true, fs, timeoutMs: 0 }),
    'STATE_LOCK_TAKEOVER_RACE',
  )
  assert.match(error.message, /changed during takeover/)
  assert.equal(ran, false)
  const record = await readLockRecord(root)
  assert.equal(record.token, 'new-owner')
  assert.equal(record.fence, 6)
  await assertMissing(ticketPath)
  await assertNoTempFiles(root)
})

test('takeover post-CAS fails closed when the lock changes right after the atomic rename', async (t) => {
  const root = await setup(t)
  const lockPath = lockPathFor(root)
  await writeLockRecord(root, freshRecord('foreign-owner', 5))
  const fs: LockFileSystem = {
    ...defaultLockFileSystem,
    rename: async (from, to) => {
      await defaultLockFileSystem.rename(from, to)
      if (to === lockPath) {
        await writeFile(lockPath, JSON.stringify(freshRecord('post-rename-intruder', 7)))
      }
    },
  }
  let ran = false
  const error = await expectGuardianError(
    withProjectLock(root, async () => { ran = true }, { takeover: true, fs, timeoutMs: 0 }),
    'STATE_LOCK_TAKEOVER_RACE',
  )
  assert.match(error.message, /did not contain the new token\/fence/)
  assert.equal(ran, false)
  const record = await readLockRecord(root)
  assert.equal(record.token, 'post-rename-intruder')
  assert.equal(record.fence, 7)
  await assertMissing(`${lockPath}.reclaim`)
  await assertNoTempFiles(root)
})

test('unsafe lock paths are rejected before any filesystem operation', async (t) => {
  const badRoots = [
    'some\\..\\escape',
    'some/../escape',
    'C:\\project\\..\\escape',
    'C:\\project\u0000evil',
    '',
    '   ',
  ]
  for (const root of badRoots) {
    expectGuardianErrorSync(() => lockPathFor(root), 'STATE_LOCK_INVALID_PATH')
  }

  const fsSpy: LockFileSystem = {
    mkdir: async () => { throw new Error('mkdir must not be called') },
    open: async () => { throw new Error('open must not be called') },
    readFile: async () => { throw new Error('readFile must not be called') },
    rename: async () => { throw new Error('rename must not be called') },
    link: async () => { throw new Error('link must not be called') },
    rm: async () => { throw new Error('rm must not be called') },
  }
  for (const root of ['safe\\..\\escape', 'safe/../escape', 'safe\u0000root']) {
    let ran = false
    await expectGuardianError(
      withProjectLock(root, async () => { ran = true }, { fs: fsSpy }),
      'STATE_LOCK_INVALID_PATH',
    )
    assert.equal(ran, false)
    await expectGuardianError(
      releaseProjectLock(root, 'any-token', { fs: fsSpy }),
      'STATE_LOCK_INVALID_PATH',
    )
  }
})
