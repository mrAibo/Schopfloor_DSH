import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { GuardianError } from './types.js'

export interface LockOptions {
  /** How long to wait for another writer, in milliseconds (default 10s). */
  timeoutMs?: number
  /** A lock whose owner process is dead or whose file is older than this is stale (default 30s). */
  staleMs?: number
  /** Delay between acquisition attempts, in milliseconds (default 20ms). */
  retryMs?: number
}

const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_STALE_MS = 30_000
const DEFAULT_RETRY_MS = 20

const isErrno = (error: unknown, code: string): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code

/** Path of the per-project inter-process state lock. */
export function lockPathFor(root: string): string {
  return join(root, '.dsh', 'guardian-state.lock')
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function ownerInfo(path: string): Promise<{ pid?: number; token?: string } | undefined> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return undefined
    const record = parsed as Record<string, unknown>
    return {
      pid: typeof record.pid === 'number' ? record.pid : undefined,
      token: typeof record.token === 'string' ? record.token : undefined,
    }
  } catch {
    return undefined
  }
}

async function lockIsStale(path: string, staleMs: number): Promise<boolean> {
  let info
  try {
    info = await stat(path)
  } catch (error) {
    if (isErrno(error, 'ENOENT')) return false
    throw error
  }
  if (Date.now() - info.mtimeMs > staleMs) return true
  const owner = await ownerInfo(path)
  return owner?.pid !== undefined && !pidAlive(owner.pid)
}

async function acquire(path: string, options: LockOptions): Promise<string> {
  const timeoutMs = Math.max(0, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  const staleMs = Math.max(1, options.staleMs ?? DEFAULT_STALE_MS)
  const retryMs = Math.max(1, options.retryMs ?? DEFAULT_RETRY_MS)
  const deadline = Date.now() + timeoutMs
  await mkdir(dirname(path), { recursive: true })

  for (;;) {
    const token = randomUUID()
    let handle: Awaited<ReturnType<typeof open>> | undefined
    let created = false
    try {
      handle = await open(path, 'wx')
      created = true
      await handle.writeFile(JSON.stringify({ pid: process.pid, token, at: new Date().toISOString() }), 'utf8')
      await handle.close()
      return token
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined)
      if (created) await rm(path, { force: true }).catch(() => undefined)
      if (!isErrno(error, 'EEXIST')) throw error
    }

    if (Date.now() >= deadline) {
      throw new GuardianError('STATE_LOCKED', `Timed out waiting for the state lock: ${path}. If no other process is writing, remove the lock file.`)
    }
    if (await lockIsStale(path, staleMs)) {
      // A dead owner or an old lock can be left by a crashed process. A fresh lock with
      // unreadable contents is left alone until it ages out.
      if (await reclaimStale(path, staleMs)) continue
    }
    await delay(retryMs)
  }
}

/**
 * Reclaims a stale lock under a short-lived sidecar so two waiters cannot both
 * delete the stale file and then each create (and believe they own) a new lock.
 */
async function reclaimStale(path: string, staleMs: number): Promise<boolean> {
  const guard = path + '.reclaim'
  let handle: Awaited<ReturnType<typeof open>> | undefined
  let created = false
  try {
    handle = await open(guard, 'wx')
    created = true
    await handle.close()
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined)
    if (created) await rm(guard, { force: true }).catch(() => undefined)
    if (isErrno(error, 'EEXIST')) {
      // A crashed reclaimer must not block stale-lock recovery forever.
      try {
        const info = await stat(guard)
        if (Date.now() - info.mtimeMs > staleMs) await rm(guard, { force: true })
      } catch {
        // The sidecar disappeared or raced with its owner; the next loop retries.
      }
      return false
    }
    throw error
  }
  try {
    if (!(await lockIsStale(path, staleMs))) return false
    await rm(path, { force: true })
    return true
  } finally {
    await rm(guard, { force: true }).catch(() => undefined)
  }
}

async function release(path: string, token: string): Promise<void> {
  const owner = await ownerInfo(path)
  if (owner?.token !== token) return
  await rm(path, { force: true }).catch(() => undefined)
}

/**
 * Runs `fn` while holding an exclusive per-project file lock. The lock file is created
 * atomically with `open(..., 'wx')`, contains the owner PID/token, and is removed by its
 * owner. A lock from a dead process or older than `staleMs` is reclaimed.
 */
export async function withProjectLock<T>(root: string, fn: () => Promise<T> | T, options: LockOptions = {}): Promise<T> {
  const path = lockPathFor(root)
  const token = await acquire(path, options)
  try {
    return await fn()
  } finally {
    await release(path, token)
  }
}
